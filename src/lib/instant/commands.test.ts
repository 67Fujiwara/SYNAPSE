import { describe, expect, it } from 'vitest';
import { isNextCommand } from './commands';

describe('isNextCommand', () => {
  it('recognizes the ways people say it', () => {
    for (const t of ['next question', 'Next question.', 'next', 'okay next question', 'skip', 'skip it', 'pass', 'yeah next one please', 'give up']) expect(isNextCommand(t, 'There is a drawing on the desk.')).toBe(true);
  });
  it('ignores attempts and ordinary sentences', () => {
    for (const t of ['there is a drawing on the desk', 'drawing on the desk', 'the next meeting is on Friday', 'I will skip lunch today']) expect(isNextCommand(t, 'There is a drawing on the desk.')).toBe(false);
  });
  it('does not fire when the model answer contains the command word', () => {
    expect(isNextCommand('next', "What's next?")).toBe(false);
    expect(isNextCommand('skip', 'Skip the meeting.')).toBe(false);
  });
});
