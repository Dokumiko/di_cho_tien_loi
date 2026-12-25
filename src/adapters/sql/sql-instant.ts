import type { Instant } from '../../contracts/common.js';

/** TIMESTAMPTZ từ driver (Date hoặc chuỗi) → chuỗi ISO-8601. */
export function toIsoInstant(value: Date | string): Instant {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
