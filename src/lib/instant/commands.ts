// Voice commands inside a drill. The learner is already talking, so "next question" beats reaching for a button.
import { normalize } from '@/lib/align';

const NEXT = /^(?:(?:ok|okay|yeah|yes|alright|um|uh)\s+)*(?:next(?:\s+(?:question|one|please|cue))?|skip(?:\s+(?:it|this|this\s+one))?|pass|give\s+up)(?:\s+please)?$/;

/**
 * True when `text` is a "move on" command rather than an attempt at `answer`.
 * Short utterances only, and never when the model answer itself contains the command word
 * (so "What's next?" can still be repeated).
 */
const FILLER = new Set(['ok', 'okay', 'yeah', 'yes', 'alright', 'um', 'uh', 'sorry', 'wait', 'please']);

/** True when the command's own words (fillers stripped) occur, in order, inside the model answer:
 *  then the learner may just be repeating the answer ("What's next?" -> "next"), so it is not a command. */
function partOfAnswer(words: string[], answer: string): boolean {
  const core = words.filter((w) => !FILLER.has(w));
  const a = normalize(answer);
  if (core.length === 0 || a.length < core.length) return false;
  outer: for (let i = 0; i + core.length <= a.length; i++) {
    for (let j = 0; j < core.length; j++) if (a[i + j] !== core[j]) continue outer;
    return true;
  }
  return false;
}

export interface CommandOptions {
  /** In a free conversation "again", "one more time" or a bare "next" are ordinary talk; only the explicit forms count. */
  conversation?: boolean;
}
const NEXT_CONV = /^(?:(?:ok|okay|yeah|yes|alright|um|uh)\s+)*(?:next\s+(?:question|one|topic)|skip(?:\s+(?:it|this|that|this\s+one))?|pass)(?:\s+please)?$/;
const RETRY_CONV = /^(?:(?:ok|okay|yeah|yes|um|uh|sorry|wait)\s+)*(?:(?:let\s+me\s+|can\s+i\s+|i\s+want\s+to\s+|i'll\s+)?(?:retry|try\s+again|start\s+over|do\s+over|redo|reset|take\s+that\s+back))(?:\s+please)?$/;

const RETRY = /^(?:(?:ok|okay|yeah|yes|um|uh|sorry|wait)\s+)*(?:(?:let\s+me\s+|can\s+i\s+|i\s+want\s+to\s+|i'll\s+)?(?:retry|try\s+again|start\s+over|do\s+over|redo|say\s+(?:it|that)\s+again|one\s+more\s+time|again|reset))(?:\s+please)?$/;

/** True when `text` asks to wipe the current attempt and say it again. Same guards as isNextCommand. */
export function isRetryCommand(text: string, answer = '', opts: CommandOptions = {}): boolean {
  const words = normalize(text);
  if (words.length === 0 || words.length > 6) return false;
  if (!(opts.conversation ? RETRY_CONV : RETRY).test(words.join(' '))) return false;
  return !partOfAnswer(words, answer);
}

export function isNextCommand(text: string, answer = '', opts: CommandOptions = {}): boolean {
  const words = normalize(text);
  if (words.length === 0 || words.length > 5) return false;
  if (!(opts.conversation ? NEXT_CONV : NEXT).test(words.join(' '))) return false;
  return !partOfAnswer(words, answer);
}
