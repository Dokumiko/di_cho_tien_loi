import type { BusinessDate, DecimalString, Instant } from '../../contracts/common.js';
import type { ReminderRunStatus } from '../../contracts/reminders.js';
import {
  APP_TIMEZONE,
  diffBusinessDatesDays,
  toBusinessDate
} from '../shared/clock.js';
import { ExactDecimal } from '../shared/decimal.js';

/**
 * Pure domain policy for INT-01 expiry reminders (TKCT-BT-1.0, CSDL §5.6/§6.1,
 * Hop_Dong_Noi_Bo §6.5, Sequence/TV2 SQ-INT, Kiem_Chung_Thiet_Ke slide 08).
 *
 * No I/O, no floating-point arithmetic for quantities.
 */

export const EXPIRY_REMINDER_MIN_DAYS = 0;
export const EXPIRY_REMINDER_MAX_DAYS = 3;
export const DEFAULT_REMINDER_BATCH_LIMIT = 100;
export const DEFAULT_RETRY_BACKOFF_SECONDS = [30, 120, 600, 1800] as const;

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const MAX_NOTIFICATION_TITLE_LENGTH = 200;

export type ExpiryEligibilityResult =
  | {
      readonly eligible: true;
      readonly daysLeft: number;
    }
  | {
      readonly eligible: false;
      readonly reason: 'ZERO_BALANCE' | 'NOT_YET_DUE' | 'ALREADY_EXPIRED';
      readonly daysLeft: number;
    };

/**
 * Evaluates whether a lot is eligible for an "expiring soon" reminder at `businessDate`.
 * - Only positive balance (`balance > 0`, exact decimal) AND `0 <= expiryDate - businessDate <= 3`.
 * - Boundary values (slide 08):
 *   -4..−1 => ALREADY_EXPIRED (not eligible)
 *   0..3   => ELIGIBLE (when balance > 0)
 *   >= 4   => NOT_YET_DUE (not eligible)
 *   balance <= 0 => ZERO_BALANCE (not eligible, even at day 0..3)
 */
export function evaluateExpiryEligibility(
  balance: DecimalString,
  expiryDate: BusinessDate,
  businessDate: BusinessDate
): ExpiryEligibilityResult {
  const daysLeft = diffBusinessDatesDays(businessDate, expiryDate);
  const qty = new ExactDecimal(balance);

  if (!qty.isFinite() || qty.lte(0)) {
    return {
      eligible: false,
      reason: 'ZERO_BALANCE',
      daysLeft
    };
  }

  if (daysLeft > EXPIRY_REMINDER_MAX_DAYS) {
    return {
      eligible: false,
      reason: 'NOT_YET_DUE',
      daysLeft
    };
  }

  if (daysLeft < EXPIRY_REMINDER_MIN_DAYS) {
    return {
      eligible: false,
      reason: 'ALREADY_EXPIRED',
      daysLeft
    };
  }

  return {
    eligible: true,
    daysLeft
  };
}

export interface RetryPlan {
  readonly nextAttempts: number;
  readonly exhausted: boolean;
  readonly delaySeconds: number | null;
  readonly nextAttemptAt: Instant | null;
}

/**
 * Computes the next retry attempt using configured backoff delays (default: 30s -> 120s -> 600s -> 1800s).
 * After exceeding 4 retries (`nextAttempts > backoffSeconds.length`), marks as exhausted
 * so caller stops retrying and raises a SYSTEM_ALERT.
 */
export function computeRetryPlan(
  currentAttempts: number,
  now: Date,
  backoffSeconds: readonly number[] = DEFAULT_RETRY_BACKOFF_SECONDS
): RetryPlan {
  if (!Number.isInteger(currentAttempts) || currentAttempts < 0) {
    throw new Error(`Invalid currentAttempts: ${String(currentAttempts)}`);
  }
  if (Number.isNaN(now.getTime())) {
    throw new Error('Invalid Date passed to computeRetryPlan.');
  }

  const nextAttempts = currentAttempts + 1;
  if (nextAttempts > backoffSeconds.length) {
    return {
      nextAttempts,
      exhausted: true,
      delaySeconds: null,
      nextAttemptAt: null
    };
  }

  const delaySeconds = backoffSeconds[nextAttempts - 1]!;
  const nextAttemptAt = new Date(now.getTime() + delaySeconds * 1000).toISOString();
  return {
    nextAttempts,
    exhausted: false,
    delaySeconds,
    nextAttemptAt
  };
}

/**
 * Aggregates final REMINDER_RUN status per Hop_Dong_Noi_Bo §6.5:
 * - No errors (including scannedCount = 0) -> SUCCEEDED
 * - Some failures and some processed/handled -> PARTIAL
 * - All scanned lots failed -> FAILED
 */
export function computeRunStatus(
  scannedCount: number,
  failedCount: number
): Exclude<ReminderRunStatus, 'RUNNING'> {
  if (failedCount <= 0) {
    return 'SUCCEEDED';
  }
  if (scannedCount > failedCount) {
    return 'PARTIAL';
  }
  return 'FAILED';
}

/**
 * Determines whether an already-expired lot with positive balance actually missed its
 * 0-3 day reminder window (DB-T20 / SQ-INT), versus a lot entered manually already expired
 * for reconciliation (I04 with confirmExpired=true).
 */
export function isMissedExpiryWindow(params: {
  readonly lotCreatedAt: Instant;
  readonly expiryDate: BusinessDate;
  readonly businessDate: BusinessDate;
  readonly balance: DecimalString;
  readonly hasExistingReminder: boolean;
  readonly priorTaskAttempts: number;
  readonly timeZone?: string;
}): boolean {
  if (params.hasExistingReminder) {
    return false;
  }

  const eligibility = evaluateExpiryEligibility(
    params.balance,
    params.expiryDate,
    params.businessDate
  );
  if (eligibility.eligible || eligibility.reason !== 'ALREADY_EXPIRED') {
    return false;
  }

  // If the lot existed on or before its expiry date, or a reminder task previously attempted
  // and failed until it passed expiry, then the reminder window was missed.
  const createdBusinessDate = toBusinessDate(
    new Date(params.lotCreatedAt),
    params.timeZone ?? APP_TIMEZONE
  );
  return createdBusinessDate <= params.expiryDate || params.priorTaskAttempts > 0;
}

export interface ExpiryNotificationCopy {
  readonly title: string;
  readonly body: string;
}

/**
 * Builds safe notification copy for an expiry reminder (no sensitive profile/SQL/account data).
 */
export function buildExpiryNotificationCopy(params: {
  readonly enteredName: string;
  readonly expiryDate: BusinessDate;
  readonly daysLeft: number;
}): ExpiryNotificationCopy {
  const cleanName = params.enteredName.trim() || 'Thực phẩm';
  const rawTitle =
    params.daysLeft === 0
      ? `Sắp hết hạn hôm nay: ${cleanName}`
      : `Sắp hết hạn (còn ${params.daysLeft} ngày): ${cleanName}`;
  const title =
    rawTitle.length > MAX_NOTIFICATION_TITLE_LENGTH
      ? `${rawTitle.slice(0, MAX_NOTIFICATION_TITLE_LENGTH - 3)}...`
      : rawTitle;

  const body =
    params.daysLeft === 0
      ? `Lô "${cleanName}" có hạn sử dụng đến ngày ${params.expiryDate} (hôm nay). Hãy kiểm tra kho để ưu tiên sử dụng.`
      : `Lô "${cleanName}" có hạn sử dụng đến ngày ${params.expiryDate} (còn ${params.daysLeft} ngày). Hãy kiểm tra kho để ưu tiên sử dụng.`;

  return { title, body };
}

export interface DailyCronTime {
  readonly hour: number;
  readonly minute: number;
}

/**
 * Parses a daily 5-field cron expression like `0 8 * * *` (minute hour * * *).
 */
export function parseDailyCronTime(cronExpression: string): DailyCronTime {
  const parts = cronExpression.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(
      `Invalid REMINDER_CRON expression "${cronExpression}": expected 5 space-separated fields.`
    );
  }
  const minute = Number(parts[0]);
  const hour = Number(parts[1]);
  if (
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59 ||
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23
  ) {
    throw new Error(
      `Invalid REMINDER_CRON time "${cronExpression}": minute must be 0..59 and hour 0..23.`
    );
  }
  return { hour, minute };
}

/**
 * Returns local hour and minute in the configured business timezone (default Asia/Ho_Chi_Minh).
 */
export function getLocalHourMinute(
  date: Date,
  timeZone: string = APP_TIMEZONE
): DailyCronTime {
  if (timeZone === APP_TIMEZONE) {
    const shifted = new Date(date.getTime() + VN_OFFSET_MS);
    return {
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes()
    };
  }

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);

  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return { hour: hour === 24 ? 0 : hour, minute };
}

export function isAtOrAfterDailyTime(
  date: Date,
  target: DailyCronTime,
  timeZone: string = APP_TIMEZONE
): boolean {
  const current = getLocalHourMinute(date, timeZone);
  return current.hour > target.hour || (current.hour === target.hour && current.minute >= target.minute);
}

/** Giờ yên lặng của push: từ 22:00 đến trước 06:00 giờ nghiệp vụ. Hộp thư trong app vẫn ghi bình thường. */
export const PUSH_QUIET_START_HOUR = 22;
export const PUSH_QUIET_END_HOUR = 6;

export function isPushQuietHour(date: Date, timeZone: string = APP_TIMEZONE): boolean {
  const { hour } = getLocalHourMinute(date, timeZone);
  return hour >= PUSH_QUIET_START_HOUR || hour < PUSH_QUIET_END_HOUR;
}

export interface ExpiryDigestItem {
  readonly enteredName: string;
  readonly expiryDate: BusinessDate;
  readonly daysLeft: number;
}

/** Push tóm tắt chỉ nêu tên vài món gần hạn nhất, phần còn lại gộp thành "và N món khác". */
export const EXPIRY_DIGEST_MAX_NAMES = 3;

/**
 * Nội dung 1 push tóm tắt cho mọi lô sắp hết hạn của một người trong một lần quét.
 * Một món thì dùng lại nội dung nhắc từng lô.
 */
export function buildExpiryDigestCopy(items: readonly ExpiryDigestItem[]): ExpiryNotificationCopy {
  if (items.length === 0) {
    throw new Error('buildExpiryDigestCopy requires at least one item.');
  }
  if (items.length === 1) {
    return buildExpiryNotificationCopy(items[0]!);
  }
  const sorted = [...items].sort((a, b) => a.daysLeft - b.daysLeft);
  const shown = sorted.slice(0, EXPIRY_DIGEST_MAX_NAMES).map((item) => {
    const name = item.enteredName.trim() || 'Thực phẩm';
    return `${name} (${item.daysLeft === 0 ? 'hôm nay' : `còn ${item.daysLeft} ngày`})`;
  });
  const rest = sorted.length - shown.length;
  return {
    title: `${sorted.length} món sắp hết hạn`,
    body: `${shown.join(', ')}${rest > 0 ? ` và ${rest} món khác` : ''}. Mở hộp thư để xem chi tiết.`
  };
}
