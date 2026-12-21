import { describe, expect, it } from 'vitest';
import { clampPracticeSec, countWords, PRACTICE_MAX_SEC } from './daily';

describe('countWords', () => {
  it('counts whitespace-separated words', () => {
    expect(countWords("I'm not that hungry.")).toBe(4);
    expect(countWords('  ')).toBe(0);
  });
});

describe('clampPracticeSec', () => {
  it('rejects junk and caps one take', () => {
    expect(clampPracticeSec(undefined)).toBe(0);
    expect(clampPracticeSec(-3)).toBe(0);
    expect(clampPracticeSec('4.26')).toBe(4.3);
    expect(clampPracticeSec(10_000)).toBe(PRACTICE_MAX_SEC);
  });
});
