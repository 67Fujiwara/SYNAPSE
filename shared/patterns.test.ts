import { describe, expect, it } from 'vitest';
import { PATTERNS, PATTERN_GROUPS, patternOf, patternsOfTheDay } from './patterns';

describe('patterns data', () => {
  it('has 55 unique patterns with frames and examples', () => {
    expect(PATTERNS.length).toBe(55);
    expect(new Set(PATTERNS.map((p) => p.id)).size).toBe(55);
    for (const p of PATTERNS) {
      expect(p.frame.length).toBeGreaterThan(1);
      expect(p.nameJa.length).toBeGreaterThan(0);
      expect(p.examples.length).toBeGreaterThanOrEqual(2);
      expect(PATTERN_GROUPS[p.group]).toBeTruthy();
      expect([1, 2, 3]).toContain(p.level);
    }
  });
  it('maps a topic back to its pattern', () => {
    expect(patternOf('pattern:a1')?.frame).toBe("I'm not that ~");
    expect(patternOf('work')).toBeUndefined();
    expect(patternOf(null)).toBeUndefined();
  });
  it('picks three different patterns per day, deterministically', () => {
    const a = patternsOfTheDay('2026-12-20');
    expect(a.length).toBe(3);
    expect(new Set(a.map((p) => p.id)).size).toBe(3);
    expect(patternsOfTheDay('2026-12-20').map((p) => p.id)).toEqual(a.map((p) => p.id));
  });
});
