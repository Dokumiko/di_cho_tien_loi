import { describe, expect, it } from 'vitest';
import {
  buildExpiryNotificationCopy,
  computeRetryPlan,
  computeRunStatus,
  DEFAULT_RETRY_BACKOFF_SECONDS,
  evaluateExpiryEligibility,
  isAtOrAfterDailyTime,
  isMissedExpiryWindow,
  parseDailyCronTime
} from '../../../src/domain/reminders/expiry-policy.js';

describe('T-18 Unit: INT-01 Expiry Window, Backoff & Run Status Policy (Slide 08)', () => {
  const businessDate = '2026-11-18';

  describe('evaluateExpiryEligibility — boundary values & equivalence partitions', () => {
    it('excludes D+4 (outside 0..3 day window)', () => {
      const res = evaluateExpiryEligibility('500.000000', '2026-11-22', businessDate);
      expect(res).toEqual({
        eligible: false,
        reason: 'NOT_YET_DUE',
        daysLeft: 4
      });
    });

    it('includes upper boundary D+3 when balance > 0', () => {
      const res = evaluateExpiryEligibility('500.000000', '2026-11-21', businessDate);
      expect(res).toEqual({
        eligible: true,
        daysLeft: 3
      });
    });

    it('includes interior days D+2 and D+1 when balance > 0', () => {
      expect(evaluateExpiryEligibility('100', '2026-11-20', businessDate)).toEqual({
        eligible: true,
        daysLeft: 2
      });
      expect(evaluateExpiryEligibility('100', '2026-11-19', businessDate)).toEqual({
        eligible: true,
        daysLeft: 1
      });
    });

    it('includes lower boundary D+0 (expiryDate == businessDate) when balance > 0', () => {
      const res = evaluateExpiryEligibility('0.000001', '2026-11-18', businessDate);
      expect(res).toEqual({
        eligible: true,
        daysLeft: 0
      });
    });

    it('excludes D-1 (already expired) even when balance > 0', () => {
      const res = evaluateExpiryEligibility('250.000000', '2026-11-17', businessDate);
      expect(res).toEqual({
        eligible: false,
        reason: 'ALREADY_EXPIRED',
        daysLeft: -1
      });
    });

    it('excludes zero balance at day 3 and day 0 (slide 08 boundary)', () => {
      expect(evaluateExpiryEligibility('0', '2026-11-21', businessDate)).toEqual({
        eligible: false,
        reason: 'ZERO_BALANCE',
        daysLeft: 3
      });
      expect(evaluateExpiryEligibility('0.000000', '2026-11-18', businessDate)).toEqual({
        eligible: false,
        reason: 'ZERO_BALANCE',
        daysLeft: 0
      });
    });
  });

  describe('computeRetryPlan — 30 -> 120 -> 600 -> 1800 s backoff & >4 exhaustion', () => {
    const baseNow = new Date('2026-11-18T01:00:00.000Z');

    it('follows exact 30 -> 120 -> 600 -> 1800 s schedule for attempts 1..4', () => {
      expect(DEFAULT_RETRY_BACKOFF_SECONDS).toEqual([30, 120, 600, 1800]);

      const step1 = computeRetryPlan(0, baseNow);
      expect(step1).toEqual({
        nextAttempts: 1,
        exhausted: false,
        delaySeconds: 30,
        nextAttemptAt: '2026-11-18T01:00:30.000Z'
      });

      const step2 = computeRetryPlan(1, baseNow);
      expect(step2).toEqual({
        nextAttempts: 2,
        exhausted: false,
        delaySeconds: 120,
        nextAttemptAt: '2026-11-18T01:02:00.000Z'
      });

      const step3 = computeRetryPlan(2, baseNow);
      expect(step3).toEqual({
        nextAttempts: 3,
        exhausted: false,
        delaySeconds: 600,
        nextAttemptAt: '2026-11-18T01:10:00.000Z'
      });

      const step4 = computeRetryPlan(3, baseNow);
      expect(step4).toEqual({
        nextAttempts: 4,
        exhausted: false,
        delaySeconds: 1800,
        nextAttemptAt: '2026-11-18T01:30:00.000Z'
      });
    });

    it('marks exhausted on attempt 5 (> 4 retries)', () => {
      const step5 = computeRetryPlan(4, baseNow);
      expect(step5).toEqual({
        nextAttempts: 5,
        exhausted: true,
        delaySeconds: null,
        nextAttemptAt: null
      });
    });
  });

  describe('computeRunStatus — decision table (Hop_Dong_Noi_Bo §6.5)', () => {
    it('returns SUCCEEDED when failedCount is 0 (including 0 lots scanned)', () => {
      expect(computeRunStatus(0, 0)).toBe('SUCCEEDED');
      expect(computeRunStatus(5, 0)).toBe('SUCCEEDED');
    });

    it('returns PARTIAL when some lots failed and some were processed', () => {
      expect(computeRunStatus(4, 1)).toBe('PARTIAL');
      expect(computeRunStatus(4, 3)).toBe('PARTIAL');
    });

    it('returns FAILED when all scanned lots failed', () => {
      expect(computeRunStatus(1, 1)).toBe('FAILED');
      expect(computeRunStatus(3, 3)).toBe('FAILED');
    });
  });

  describe('isMissedExpiryWindow — late schedule detection (DB-T20)', () => {
    it('detects missed window when lot existed before expiry and passed without reminder', () => {
      expect(
        isMissedExpiryWindow({
          lotCreatedAt: '2026-11-15T01:00:00.000Z',
          expiryDate: '2026-11-17',
          businessDate: '2026-11-18',
          balance: '200.000000',
          hasExistingReminder: false,
          priorTaskAttempts: 0
        })
      ).toBe(true);
    });

    it('returns false if reminder was already recorded or balance is 0', () => {
      expect(
        isMissedExpiryWindow({
          lotCreatedAt: '2026-11-15T01:00:00.000Z',
          expiryDate: '2026-11-17',
          businessDate: '2026-11-18',
          balance: '200.000000',
          hasExistingReminder: true,
          priorTaskAttempts: 0
        })
      ).toBe(false);

      expect(
        isMissedExpiryWindow({
          lotCreatedAt: '2026-11-15T01:00:00.000Z',
          expiryDate: '2026-11-17',
          businessDate: '2026-11-18',
          balance: '0.000000',
          hasExistingReminder: false,
          priorTaskAttempts: 0
        })
      ).toBe(false);
    });

    it('does not treat a reconciliation lot manually entered already expired as missed schedule', () => {
      expect(
        isMissedExpiryWindow({
          lotCreatedAt: '2026-11-18T01:00:00.000Z',
          expiryDate: '2026-11-17',
          businessDate: '2026-11-18',
          balance: '200.000000',
          hasExistingReminder: false,
          priorTaskAttempts: 0
        })
      ).toBe(false);
    });
  });

  describe('notification copy & VN daily cron parsing', () => {
    it('formats safe notification titles/bodies within length limits', () => {
      const todayCopy = buildExpiryNotificationCopy({
        enteredName: 'Cà chua hữu cơ',
        expiryDate: '2026-11-18',
        daysLeft: 0
      });
      expect(todayCopy.title).toContain('hôm nay');
      expect(todayCopy.body).toContain('2026-11-18');
      expect(todayCopy.title.length).toBeLessThanOrEqual(200);

      const soonCopy = buildExpiryNotificationCopy({
        enteredName: 'X'.repeat(250),
        expiryDate: '2026-11-21',
        daysLeft: 3
      });
      expect(soonCopy.title.length).toBeLessThanOrEqual(200);
      expect(soonCopy.title).toContain('còn 3 ngày');
    });

    it('parses daily cron and checks Asia/Ho_Chi_Minh 08:00 boundary (01:00 UTC)', () => {
      const target = parseDailyCronTime('0 8 * * *');
      expect(target).toEqual({ hour: 8, minute: 0 });
      expect(() => parseDailyCronTime('bad')).toThrow();

      // 07:59 VN = 00:59 UTC
      expect(isAtOrAfterDailyTime(new Date('2026-11-18T00:59:59.000Z'), target)).toBe(false);
      // 08:00 VN = 01:00 UTC
      expect(isAtOrAfterDailyTime(new Date('2026-11-18T01:00:00.000Z'), target)).toBe(true);
    });
  });
});
