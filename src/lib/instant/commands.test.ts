import { describe, expect, it } from 'vitest';
import { isNextCommand, isRetryCommand } from './commands';

describe('isRetryCommand', () => {
  it('recognizes retry phrasings', () => {
    for (const t of ['retry', 'Let me retry.', 'try again', 'okay one more time', 'start over', 'again', 'sorry, again please', 'reset']) expect(isRetryCommand(t, 'Can I get another coffee?')).toBe(true);
  });
  it('ignores attempts, and the command word when the answer has it', () => {
    for (const t of ['can I get another coffee', 'I tried again yesterday and it worked']) expect(isRetryCommand(t, 'Can I get another coffee?')).toBe(false);
    expect(isRetryCommand('say it again', 'Could you say it again?')).toBe(false);
    expect(isNextCommand('say it again', 'Could you say it again?')).toBe(false);
  });
});

describe('conversation flavour', () => {
  const conv = { conversation: true };
  it('keeps the explicit forms', () => {
    for (const t of ['next question', 'okay next one', 'skip this', 'pass']) expect(isNextCommand(t, '', conv)).toBe(true);
    for (const t of ['retry', 'let me retry', 'try again', 'start over', 'take that back']) expect(isRetryCommand(t, '', conv)).toBe(true);
  });
  it('leaves ordinary talk alone', () => {
    for (const t of ['next', 'again', 'one more time', 'say it again', 'could you say that again', 'what is next']) {
      expect(isNextCommand(t, '', conv)).toBe(false);
      expect(isRetryCommand(t, '', conv)).toBe(false);
    }
  });
});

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
  it('still fires when only part of the command appears in the answer', () => {
    expect(isNextCommand('next question', 'The customer wants the FAT next Friday.')).toBe(true);
    expect(isNextCommand('okay next question', "What's next on the list?")).toBe(true);
    expect(isRetryCommand('one more time', 'Say it one more time, please.')).toBe(false);
    expect(isRetryCommand('retry', 'Say it one more time, please.')).toBe(true);
  });
});
