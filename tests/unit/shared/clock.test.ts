import { describe, expect, it } from 'vitest';
import { AppError } from '../../../src/contracts/errors.js';
import {
  addDaysToBusinessDate,
  businessDateRangeToUtc,
  businessDateStartToUtc,
  diffBusinessDatesDays,
  isValidBusinessDate,
  toBusinessDate,
  toInstantString
} from '../../../src/domain/shared/clock.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

describe('domain/shared/clock (Q6 Asia/Ho_Chi_Minh <-> UTC)', () => {
  it('handles Vietnam midnight crossing accurately', () => {
    // 16:59:59.999Z == 23:59:59.999+07:00 (still 2026-11-20 in VN)
    const beforeMidnightVn = new Date('2026-11-20T16:59:59.999Z');
    // 17:00:00.000Z == 00:00:00.000+07:00 (2026-11-21 in VN)
    const atMidnightVn = new Date('2026-11-20T17:00:00.000Z');

    expect(toBusinessDate(beforeMidnightVn)).toBe('2026-11-20');
    expect(toBusinessDate(atMidnightVn)).toBe('2026-11-21');
  });

  it('handles Vietnam New Year crossing accurately', () => {
    expect(toBusinessDate(new Date('2026-12-31T16:59:59.000Z'))).toBe('2026-12-31');
    expect(toBusinessDate(new Date('2026-12-31T17:00:00.000Z'))).toBe('2027-01-01');
  });

  it('converts businessDate start to UTC correctly', () => {
    const startUtc = businessDateStartToUtc('2026-11-20');
    expect(toInstantString(startUtc)).toBe('2026-11-19T17:00:00.000Z');
  });

  it('computes half-open UTC range [fromDate 00:00 VN, toDate+1 00:00 VN)', () => {
    const { fromUtc, toUtcExclusive } = businessDateRangeToUtc('2026-11-01', '2026-11-30');
    expect(fromUtc.toISOString()).toBe('2026-10-31T17:00:00.000Z');
    expect(toUtcExclusive.toISOString()).toBe('2026-11-30T17:00:00.000Z');
  });

  it('validates real calendar dates and rejects impossible dates', () => {
    expect(isValidBusinessDate('2024-02-29')).toBe(true);
    expect(isValidBusinessDate('2026-11-20')).toBe(true);
    expect(isValidBusinessDate('2026-02-29')).toBe(false);
    expect(isValidBusinessDate('2026-02-30')).toBe(false);
    expect(isValidBusinessDate('2026-13-01')).toBe(false);
    expect(isValidBusinessDate('20-11-2026')).toBe(false);
    expect(isValidBusinessDate(null)).toBe(false);
    expect(() => businessDateStartToUtc('2026-02-30')).toThrowError(AppError);
  });

  it('adds and diffs business dates', () => {
    expect(addDaysToBusinessDate('2026-11-28', 3)).toBe('2026-12-01');
    expect(diffBusinessDatesDays('2026-11-20', '2026-11-26')).toBe(6);
  });

  it('supports deterministic FixedClock', () => {
    const clock = new FixedClock('2026-11-20T16:59:59.000Z');
    expect(clock.todayBusinessDate()).toBe('2026-11-20');
    expect(clock.nowInstant()).toBe('2026-11-20T16:59:59.000Z');

    clock.advanceMs(1000);
    expect(clock.todayBusinessDate()).toBe('2026-11-21');
    expect(clock.nowInstant()).toBe('2026-11-20T17:00:00.000Z');
  });
});
