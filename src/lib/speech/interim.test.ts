import { describe, expect, it } from 'vitest';
import { INTERIM_EVERY_MS, INTERIM_FIRST_MS, INTERIM_SLOW_AFTER_MS, INTERIM_SLOW_EVERY_MS, interimDue } from './interim';

describe('interimDue', () => {
  it('waits for the first second of speech', () => {
    expect(interimDue(INTERIM_FIRST_MS - 1, Infinity)).toBe(false);
    expect(interimDue(INTERIM_FIRST_MS, Infinity)).toBe(true);
  });
  it('then repeats every 1.5 s', () => {
    expect(interimDue(3000, INTERIM_EVERY_MS - 1)).toBe(false);
    expect(interimDue(3000, INTERIM_EVERY_MS)).toBe(true);
  });
  it('slows down on a long clip', () => {
    expect(interimDue(INTERIM_SLOW_AFTER_MS, INTERIM_EVERY_MS)).toBe(false);
    expect(interimDue(INTERIM_SLOW_AFTER_MS, INTERIM_SLOW_EVERY_MS)).toBe(true);
  });
});
