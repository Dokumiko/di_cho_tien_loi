import type { BusinessDate, Clock, Instant } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';

/**
 * Business time utilities (TKCT-BT-1.0, Q6).
 * Business dates use Asia/Ho_Chi_Minh (UTC+07:00, no DST).
 * Instants are always serialized in UTC (RFC3339 ending with Z).
 */

export const APP_TIMEZONE = 'Asia/Ho_Chi_Minh';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const BUSINESS_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function toInstantString(date: Date): Instant {
  if (Number.isNaN(date.getTime())) {
    throw AppError.malformedRequest('Thời điểm không hợp lệ.');
  }
  return date.toISOString();
}

export function toBusinessDate(date: Date, timeZone = APP_TIMEZONE): BusinessDate {
  if (Number.isNaN(date.getTime())) {
    throw AppError.malformedRequest('Thời điểm không hợp lệ.');
  }

  if (timeZone === APP_TIMEZONE) {
    const shifted = new Date(date.getTime() + VN_OFFSET_MS);
    const year = shifted.getUTCFullYear();
    const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
    const day = String(shifted.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;

  if (!year || !month || !day) {
    throw new Error(`Unable to format business date for timezone ${timeZone}`);
  }
  return `${year}-${month}-${day}`;
}

export function isValidBusinessDate(value: unknown): value is BusinessDate {
  if (typeof value !== 'string') {
    return false;
  }
  const match = BUSINESS_DATE_REGEX.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function assertValidBusinessDate(
  value: unknown,
  fieldName = 'date'
): BusinessDate {
  if (!isValidBusinessDate(value)) {
    throw AppError.validationFailed('Ngày không đúng định dạng YYYY-MM-DD.', [
      {
        field: fieldName,
        code: 'INVALID_DATE',
        message: 'Ngày phải theo định dạng YYYY-MM-DD hợp lệ.'
      }
    ]);
  }
  return value;
}

export function businessDateStartToUtc(businessDate: BusinessDate): Date {
  assertValidBusinessDate(businessDate, 'businessDate');
  const [yStr, mStr, dStr] = businessDate.split('-');
  const utcMidnightMs = Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr));
  return new Date(utcMidnightMs - VN_OFFSET_MS);
}

export function addDaysToBusinessDate(businessDate: BusinessDate, days: number): BusinessDate {
  assertValidBusinessDate(businessDate, 'businessDate');
  const [yStr, mStr, dStr] = businessDate.split('-');
  const utcMs = Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)) + days * MS_PER_DAY;
  const next = new Date(utcMs);
  const year = next.getUTCFullYear();
  const month = String(next.getUTCMonth() + 1).padStart(2, '0');
  const day = String(next.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function diffBusinessDatesDays(startDate: BusinessDate, endDate: BusinessDate): number {
  assertValidBusinessDate(startDate, 'startDate');
  assertValidBusinessDate(endDate, 'endDate');
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const startMs = Date.UTC(sy!, sm! - 1, sd!);
  const endMs = Date.UTC(ey!, em! - 1, ed!);
  return Math.round((endMs - startMs) / MS_PER_DAY);
}

export function businessDateRangeToUtc(
  fromDate: BusinessDate,
  toDate: BusinessDate
): { readonly fromUtc: Date; readonly toUtcExclusive: Date } {
  assertValidBusinessDate(fromDate, 'fromDate');
  assertValidBusinessDate(toDate, 'toDate');
  const fromUtc = businessDateStartToUtc(fromDate);
  const nextDay = addDaysToBusinessDate(toDate, 1);
  const toUtcExclusive = businessDateStartToUtc(nextDay);
  return { fromUtc, toUtcExclusive };
}

export class SystemClock implements Clock {
  constructor(private readonly timeZone: string = APP_TIMEZONE) {}

  now(): Date {
    return new Date();
  }

  nowInstant(): Instant {
    return toInstantString(this.now());
  }

  todayBusinessDate(): BusinessDate {
    return toBusinessDate(this.now(), this.timeZone);
  }
}
