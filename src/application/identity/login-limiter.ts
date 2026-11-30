import type { Clock } from '../../contracts/common.js';
import { normalizeIdentifier } from '../../domain/identity/account.js';
import { SlidingWindowRateLimiter } from '../../domain/shared/sliding-window-limiter.js';

/**
 * Sliding-window login rate limiter keyed by (normalized IP, normalized identifier).
 * Reference: TKCT-BT-1.0, Q7 & H5 (default: max 5 failed attempts per 300 seconds -> 429 + Retry-After).
 */

export interface LoginLimiterOptions {
  readonly maxAttempts: number;
  readonly windowSec: number;
  readonly maxTrackedKeys?: number;
}

const LOGIN_RATE_LIMITED_MESSAGE = 'Đã thử quá nhiều lần. Vui lòng chờ trước khi thử lại.';

export function normalizeClientIp(rawIp: string | undefined): string {
  const trimmed = (rawIp ?? 'unknown').trim().toLowerCase();
  if (trimmed.length === 0) {
    return 'unknown';
  }
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
}

export function buildLoginKey(clientIp: string | undefined, identifier: string): string {
  return `${normalizeClientIp(clientIp)}|${normalizeIdentifier(identifier)}`;
}

export class LoginLimiter {
  private readonly limiter: SlidingWindowRateLimiter;

  constructor(clock: Clock, options: LoginLimiterOptions) {
    this.limiter = new SlidingWindowRateLimiter(clock, {
      maxEvents: options.maxAttempts,
      windowSec: options.windowSec,
      maxTrackedKeys: options.maxTrackedKeys,
      label: 'LoginLimiter'
    });
  }

  check(loginKey: string): void {
    this.limiter.check(loginKey, LOGIN_RATE_LIMITED_MESSAGE);
  }

  recordFailure(loginKey: string): void {
    this.limiter.record(loginKey);
  }

  reset(loginKey: string): void {
    this.limiter.reset(loginKey);
  }

  getAttemptCount(loginKey: string): number {
    return this.limiter.getCount(loginKey);
  }
}
