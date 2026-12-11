// WORK UP との連携（WORK UP の docs/設計案_わすれないYO連携.md）。サーバーだけで使う。
// 6桁のコードを WORK UP に送って連携トークンをもらい、以降はトークンで WORK UP の /api/link/* を呼ぶ。
// 完了の同期：こちらで完了したら WORK UP に知らせ、WORK UP で完了したものは、画面を開いたときにこちらから聞きに行く（往復しない）
import { one, q } from './db';

export type WuLink = { user_id: string; wu_url: string; token: string; wu_name: string };

export const wuLink = (userId: string) => one<WuLink>('SELECT user_id, wu_url, token, wu_name FROM wu_links WHERE user_id = $1', [userId]);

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

/** WORK UP の連携の入口を呼ぶ（8秒で諦める） */
export async function wuCall<T = any>(link: Pick<WuLink, 'wu_url' | 'token'>, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${link.wu_url}/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${link.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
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
