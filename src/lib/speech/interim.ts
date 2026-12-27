/**
 * Cadence of "interim" transcripts for the server engine.
 *
 * Browser recognition shows words while they are spoken; Whisper only answers after the clip ends.
 * To close that gap on phones (no browser recognition), the recorder snapshots the audio so far
 * every little while and has it transcribed as a preview. Each snapshot re-sends the whole clip so
 * far (earlier words get corrected, nothing is cut mid-word), so the cadence slows as the clip grows.
 */
export const INTERIM_FIRST_MS = 1000; // first preview after this much speech
export const INTERIM_EVERY_MS = 1500; // then this often …
export const INTERIM_SLOW_AFTER_MS = 12_000; // … until the clip is long, then
export const INTERIM_SLOW_EVERY_MS = 3000;
/** Give up on previews for the clip after this many failed uploads (e.g. a container the server can't decode). */
export const INTERIM_MAX_FAILS = 2;

/** True when a preview is due: `speechMs` since speech began, `sinceLastMs` since the last preview (Infinity if none). */
export function interimDue(speechMs: number, sinceLastMs: number): boolean {
  if (speechMs < INTERIM_FIRST_MS) return false;
  const every = speechMs >= INTERIM_SLOW_AFTER_MS ? INTERIM_SLOW_EVERY_MS : INTERIM_EVERY_MS;
  return sinceLastMs >= every;
}
