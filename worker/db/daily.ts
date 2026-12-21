/**
 * Daily practice totals (`daily_stats`).
 *
 * Conversation sessions roll in through `saveSession`; this file is for everything else that
 * is still speaking practice — instant-composition answers and repeats, shadowing attempts —
 * so the dashboard's "speaking minutes" chart and the streak see a day you only drilled on.
 */

/** Longest single contribution we accept (one answer, one shadowing take, one repeat batch). */
export const PRACTICE_MAX_SEC = 120;

export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Clamp a client-reported duration to something a single take can plausibly be. */
export function clampPracticeSec(sec: unknown, max = PRACTICE_MAX_SEC): number {
  const n = Number(sec);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(Math.min(max, n) * 10) / 10;
}

/** Add spoken seconds and words to the day's totals (no session is counted). */
export async function addPractice(db: D1Database, date: string, sec: number, words: number) {
  const s = clampPracticeSec(sec);
  const w = Math.max(0, Math.min(2000, Math.round(Number(words) || 0)));
  if (s <= 0 && w <= 0) return;
  await db
    .prepare(
      `INSERT INTO daily_stats (date, speaking_sec, words, sessions, mission_done, bonus_xp) VALUES (?, ?, ?, 0, 0, 0)
       ON CONFLICT(date) DO UPDATE SET speaking_sec = speaking_sec + excluded.speaking_sec, words = words + excluded.words`,
    )
    .bind(date, s, w)
    .run();
}
