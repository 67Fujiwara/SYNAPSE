// Voice commands inside a drill. The learner is already talking, so "next question" beats reaching for a button.
import { normalize } from '@/lib/align';

const NEXT = /^(?:(?:ok|okay|yeah|yes|alright|um|uh)\s+)*(?:next(?:\s+(?:question|one|please|cue))?|skip(?:\s+(?:it|this|this\s+one))?|pass|give\s+up)(?:\s+please)?$/;

/**
 * True when `text` is a "move on" command rather than an attempt at `answer`.
 * Short utterances only, and never when the model answer itself contains the command word
 * (so "What's next?" can still be repeated).
 */
export function isNextCommand(text: string, answer = ''): boolean {
  const words = normalize(text);
  if (words.length === 0 || words.length > 5) return false;
  if (!NEXT.test(words.join(' '))) return false;
  const a = new Set(normalize(answer));
  return !['next', 'skip', 'pass'].some((w) => a.has(w) && words.includes(w));
}
