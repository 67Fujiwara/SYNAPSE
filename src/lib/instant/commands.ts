// Voice commands inside a drill. The learner is already talking, so "next question" beats reaching for a button.
import { normalize } from '@/lib/align';

const NEXT = /^(?:(?:ok|okay|yeah|yes|alright|um|uh)\s+)*(?:next(?:\s+(?:question|one|please|cue))?|skip(?:\s+(?:it|this|this\s+one))?|pass|give\s+up)(?:\s+please)?$/;

/**
 * True when `text` is a "move on" command rather than an attempt at `answer`.
 * Short utterances only, and never when the model answer itself contains the command word
 * (so "What's next?" can still be repeated).
 */
const RETRY = /^(?:(?:ok|okay|yeah|yes|um|uh|sorry|wait)\s+)*(?:(?:let\s+me\s+|can\s+i\s+|i\s+want\s+to\s+|i'll\s+)?(?:retry|try\s+again|start\s+over|do\s+over|redo|say\s+(?:it|that)\s+again|one\s+more\s+time|again|reset))(?:\s+please)?$/;

/** True when `text` asks to wipe the current attempt and say it again. Same guards as isNextCommand. */
export function isRetryCommand(text: string, answer = ''): boolean {
  const words = normalize(text);
  if (words.length === 0 || words.length > 6) return false;
  if (!RETRY.test(words.join(' '))) return false;
  const a = new Set(normalize(answer));
  return !['retry', 'again', 'reset', 'redo'].some((w) => a.has(w) && words.includes(w));
}

export function isNextCommand(text: string, answer = ''): boolean {
  const words = normalize(text);
  if (words.length === 0 || words.length > 5) return false;
  if (!NEXT.test(words.join(' '))) return false;
  const a = new Set(normalize(answer));
  return !['next', 'skip', 'pass'].some((w) => a.has(w) && words.includes(w));
}
