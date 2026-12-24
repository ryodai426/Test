// WORK UP との連携（WORK UP の docs/設計案_わすれないYO連携.md）。サーバーだけで使う。
// 6桁のコードを WORK UP に送って連携トークンをもらい、以降はトークンで WORK UP の /api/link/* を呼ぶ。
// 完了の同期：こちらで完了したら WORK UP に知らせ、WORK UP で完了したものは、画面を開いたときにこちらから聞きに行く（往復しない）
import { one, q } from './db';

export type WuLink = { user_id: string; wu_url: string; token: string; wu_name: string };

export const wuLink = (userId: string) => one<WuLink>('SELECT user_id, wu_url, token, wu_name FROM wu_links WHERE user_id = $1', [userId]);

/** Vercel のログインの画面（保護がかかった URL の転送先） */
const isVercelLogin = (u: string | null | undefined) => { try { return !!u && /(^|\.)vercel\.com$/.test(new URL(u).hostname); } catch { return false; } };
export const WU_PROTECTED = 'protected';

/** WORK UP の URL を整える：https の URL（手元の確認用に http://localhost も）。パスは捨てて、サイトの入口だけにする */
export function cleanWuUrl(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let s = v.trim();
  if (!/^https?:\/\//.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))) return null;
    return u.origin;
  } catch { return null; }
}

/**
 * 6桁を WORK UP に送って連携トークンをもらう。つながらないときは、どこで止まったかが分かる文で失敗する
 * （よくある原因：Vercel の保護がかかった URL・別のサイトの URL・打ち間違い・コードの期限切れ）
 */
export async function redeemWu(url: string, code: string): Promise<{ token: string; name: string; url: string }> {
  let res: Response;
  try {
    const post = (base: string) => fetch(`${base}/api/link/redeem`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }), signal: AbortSignal.timeout(12000), cache: 'no-store', redirect: 'manual' });
    res = await post(url);
    // 転送：ログインの画面（保護）なら止める。別の入口なら1回だけたどって、その入口を覚える
    const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (loc) {
      const to = new URL(loc, url).href;
      if (isVercelLogin(to)) throw new Error('この URL は Vercel の保護がかかっています。WORK UP の設定の「URL とコードをコピー」を貼ってください');
      const moved = cleanWuUrl(to);
      if (moved && moved !== url) { url = moved; res = await post(moved); }
    }
  } catch (e: any) {
    const c = e?.cause?.code || e?.name;
    if (e?.message?.includes('Vercel の保護')) throw e;
    if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') throw new Error(`${new URL(url).host} が見つかりません。WORK UP をブラウザで開いたときのアドレスを入れてください`);
    if (c === 'TimeoutError' || c === 'AbortError') throw new Error('WORK UP が応答しません。少し待ってからもう一度お試しください');
    throw new Error('WORK UP とつながりませんでした。URL を確かめてください');
  }
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* JSON でない＝WORK UP の入口ではない */ }
  // 転送されたら、転送先（本当の入口）を覚える。転送のたびに連携の鍵が外れるため（下の wuCall）
  if (res.ok && data?.token) return { token: String(data.token), name: String(data.name || ''), url };
  // Vercel の保護（ログインの画面）に当たった。ログインの画面（vercel.com）へ転送されたときも同じ
  if (((res.status === 401 || res.status === 403) && !data?.error)) {
    throw new Error('この URL は Vercel の保護がかかっています。WORK UP の設定にある URL（「URL とコードをコピー」）を貼ってください');
  }
  if (data?.error) throw new Error(`WORK UP：${data.error}`);
  throw new Error(`この URL に WORK UP が見つかりません（${res.status}）。WORK UP の設定にある URL を貼ってください`);
}

/**
 * WORK UP の連携の入口を呼ぶ（12秒で諦める）。
 * WORK UP の URL が別のアドレスへ転送されると、fetch は連携の鍵（Authorization）を外して送るので、WORK UP には「連携が外れている」と見える。
 * そこで転送は自分で1回だけたどり、鍵を付け直す。たどった先は覚え直す（次からは転送されない）
 */
export async function wuCall<T = any>(link: Pick<WuLink, 'wu_url' | 'token'> & { user_id?: string }, path: string, body?: unknown): Promise<T> {
  const send = (base: string) => fetch(`${base}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${link.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
    cache: 'no-store',
    redirect: 'manual',
  });
  let res = await send(link.wu_url);
  if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
    const to = new URL(res.headers.get('location')!, link.wu_url).href;
    // 保護がかかった URL：ログインの画面へ送られる。たどっても WORK UP には届かない
    if (isVercelLogin(to)) throw Object.assign(new Error('WORK UP の URL に Vercel の保護がかかっています'), { status: WU_PROTECTED });
    const moved = cleanWuUrl(to);
    if (moved && moved !== link.wu_url) {
      res = await send(moved);
      if (res.ok && link.user_id) await q('UPDATE wu_links SET wu_url = $2 WHERE user_id = $1', [link.user_id, moved]).catch(() => {});
    }
  }
  const text = await res.text();
  let data: any = {};
  try { data = JSON.parse(text); } catch { /* JSON でない */ }
  if ((res.status === 401 || res.status === 403) && !data.error) throw Object.assign(new Error('WORK UP の URL に Vercel の保護がかかっています'), { status: WU_PROTECTED });
  if (!res.ok) throw Object.assign(new Error(data.error || `WORK UP につながりませんでした（${res.status}）`), { status: res.status });
  return data as T;
}

/** プロセスの紐づけ・予定の日時・完了を WORK UP に知らせる。失敗しても予定の保存は止めない */
export async function wuStep(userId: string, body: { step_id: string; yo_task_id?: string | null; yo_at?: string | null; done?: boolean; actual_min?: number }) {
  const link = await wuLink(userId);
  if (!link) return;
  try { await wuCall(link, 'link/step', body); } catch (e) { console.error('WORK UP への同期に失敗', e); }
}

/** 予定の日付と時刻（その人のタイムゾーン）を ISO の時刻に。時刻がなければ朝9時 */
export function zonedIso(date: string, time: string | null, tz: string): string {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time || '09:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  // そのタイムゾーンでの時刻と UTC のずれを求めて、引く
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(guess)).map(p => [p.type, p.value]));
  const asTz = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return new Date(guess - (asTz - guess)).toISOString();
}

/** 日付（文字か Date）を 'YYYY-MM-DD' に */
export const dateText = (d: unknown): string | null => {
  if (!d) return null;
  if (d instanceof Date) return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return String(d).slice(0, 10);
};

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuidOrNull = (v: unknown) => (typeof v === 'string' && UUID_RE.test(v) ? v : null);

export async function clearWu(userId: string) {
  await q('UPDATE tasks SET wu_step_id = NULL, wu_job_id = NULL WHERE user_id = $1 AND wu_step_id IS NOT NULL', [userId]);
}
