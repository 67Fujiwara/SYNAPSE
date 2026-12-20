import { describe, expect, it } from 'vitest';
import { PATTERNS, PATTERN_GROUPS, comboTopic, patternOf, patternsOfTheDay, patternsOfTopic } from './patterns';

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
  it('combo topics are order-independent and resolve to their patterns', () => {
    expect(comboTopic(['b10', 'b8'])).toBe('combo:b10+b8');
    expect(comboTopic(['b8', 'b10'])).toBe('combo:b10+b8');
    expect(patternsOfTopic('combo:b10+b8').map((p) => p.id)).toEqual(['b10', 'b8']);
    expect(patternsOfTopic('pattern:a2').map((p) => p.id)).toEqual(['a2']);
    expect(patternsOfTopic('combo:b10+zzz').map((p) => p.id)).toEqual(['b10']);
    expect(patternsOfTopic('work')).toEqual([]);
  });
  it('picks three different patterns per day, deterministically', () => {
    const a = patternsOfTheDay('2026-12-20');
    expect(a.length).toBe(3);
    expect(new Set(a.map((p) => p.id)).size).toBe(3);
    expect(patternsOfTheDay('2026-12-20').map((p) => p.id)).toEqual(a.map((p) => p.id));
  });
});
