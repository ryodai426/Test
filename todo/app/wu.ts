'use client';
// WORK UP との連携（画面側）。連携している人だけが使う。
// WORK UP のタスクとプロセス・おすすめを取り、おすすめに空き時間を当てはめて「いつ・どのくらい」を出す
import { useEffect, useState } from 'react';
import { addDays, weekday } from '@/lib/time';
import { api, fromMin, localToday, occurrences, toMin, type State } from './lib';

/** minutes：業務の時間は わすれないYO で決めるので、WORK UP は渡さない（null。前の WORK UP は数を渡す） */
export type WuStep = { id: string; label: string; minutes: number | null; wait: boolean; whole?: boolean };
/** parent_id：WORK UP の子チケットなら親の id（一覧は親 → その子の順） */
export type WuJob = { id: string; title: string; color: string; due: string | null; pct: number; steps: WuStep[]; parent_id?: string | null };
export type WuSuggest = { job_id: string; job_title: string; color: string; due: string | null; important: boolean; urgency: 'urgent' | 'near' | 'calm'; step_id: string; label: string; minutes: number | null; reason: string | null; parent_title?: string | null };
export type WuLinkInfo = { step_id: string; yo_task_id: string; label: string; done: boolean; job_title: string; job_color: string | null; pct: number };
export type WuData = { linked: boolean; name?: string; jobs: WuJob[]; suggest: WuSuggest[]; links: WuLinkInfo[]; error?: string; synced?: number };

let cache: { at: number; data: WuData } | null = null;
let inflight: Promise<WuData> | null = null;
const listeners = new Set<(d: WuData) => void>();

/** WORK UP のデータを取る（1分以内に取ったものは使い回す）。WORK UP で完了したものがあれば、こちらの予定も完了になっている */
export function loadWu(force = false): Promise<WuData> {
  if (!force && cache && Date.now() - cache.at < 60000) return Promise.resolve(cache.data);
  if (inflight) return inflight;
  inflight = api<WuData>(`wu/data?today=${localToday()}`)
    .then(d => { const data: WuData = { ...d, jobs: d.jobs || [], suggest: d.suggest || [], links: d.links || [] }; cache = { at: Date.now(), data }; listeners.forEach(f => f(data)); return data; })
    .finally(() => { inflight = null; });
  return inflight;
}
export const clearWuCache = () => { cache = null; };

/** 連携している人だけ、WORK UP のデータを使う */
export function useWu(enabled: boolean): WuData | null {
  const [d, setD] = useState<WuData | null>(enabled ? cache?.data ?? null : null);
  useEffect(() => {
    if (!enabled) return;
    listeners.add(setD);
    loadWu().then(setD).catch(() => {});
    return () => { listeners.delete(setD); };
  }, [enabled]);
  return d;
}

// ---------------------------------------------------------------- 空き時間を探す

/** 作業時間帯：平日 9:00〜18:00、昼休み 12:00〜13:00 は除く（本人の決定 Q3） */
const WORK = { start: 9 * 60, end: 18 * 60, lunch: [12 * 60, 13 * 60] as const };
const STEP = 15;

export type Slot = { s: WuSuggest; day: string; start: string; end: string };

/**
 * おすすめのプロセスに、空き時間を当てはめる。今から先の平日の作業時間帯で、予定が入っていない一番早い枠（3週間先まで）。
 * 一番早い枠なので、期限より前に入る枠があればそれになる。3つのおすすめどうしも重ならないようにする
 */
export function fitSlots(state: State, list: WuSuggest[], now = new Date(), minutes = 60): Slot[] {
  const today = localToday();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const busy = new Map<string, [number, number][]>();
  const busyOf = (day: string) => {
    if (!busy.has(day)) {
      busy.set(day, occurrences(state, day, 'all')
        .filter(o => o.task.time && !o.done)
        .map(o => { const st = toMin(o.task.time!); return [st, st + (o.task.duration_min || 60)] as [number, number]; }));
    }
    return busy.get(day)!;
  };
  const out: Slot[] = [];
  for (const s of list) {
    // 長さは、この画面で選んでいる予定の長さ（WORK UP からは時間を受け取らない）
    const need = Math.max(STEP, minutes);
    let found: Slot | null = null;
    for (let i = 0; i < 21 && !found; i++) {
      const day = addDays(today, i);
      const wd = weekday(day);
      if (wd === 0 || wd === 6) continue;
      let t = i === 0 ? Math.max(WORK.start, Math.ceil((nowMin + 5) / STEP) * STEP) : WORK.start;
      for (; t + need <= WORK.end; t += STEP) {
        const end = t + need;
        if (t < WORK.lunch[1] && end > WORK.lunch[0]) continue; // 昼休みにかからない
        if (busyOf(day).some(([a, b]) => t < b && end > a)) continue;
        found = { s, day, start: fromMin(t), end: fromMin(end) };
        break;
      }
    }
    if (found) {
      busyOf(found.day).push([toMin(found.start), toMin(found.end)]);
      out.push(found);
    }
  }
  return out;
}
