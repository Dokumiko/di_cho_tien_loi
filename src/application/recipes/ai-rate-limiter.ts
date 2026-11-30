import type { Clock, Id } from '../../contracts/common.js';
import { SlidingWindowRateLimiter } from '../../domain/shared/sliding-window-limiter.js';

/**
 * Sliding-window AI suggestion rate limiter keyed by (accountId, scopeId).
 * Reference: TKCT-BT-1.0, Q7, H5, SQ-11 & R3
 * (default: max 10 requests per 60 seconds -> 429 RATE_LIMITED + Retry-After).
 */

export interface AiRateLimiterOptions {
  readonly maxRequests: number;
  readonly windowSec: number;
  readonly maxTrackedKeys?: number;
}

const AI_RATE_LIMITED_MESSAGE =
  'Đã gửi quá nhiều yêu cầu gợi ý món ăn. Vui lòng chờ trước khi thử lại.';

export function buildAiRateLimitKey(accountId: Id, scopeId: Id): string {
  return `${accountId.trim().toLowerCase()}|${scopeId.trim().toLowerCase()}`;
}

export class AiRateLimiter {
  private readonly limiter: SlidingWindowRateLimiter;

  constructor(clock: Clock, options: AiRateLimiterOptions) {
    this.limiter = new SlidingWindowRateLimiter(clock, {
      maxEvents: options.maxRequests,
      windowSec: options.windowSec,
      maxTrackedKeys: options.maxTrackedKeys,
      label: 'AiRateLimiter'
    });
  }

  /**
   * Checks and records a single AI request attempt for `(accountId, scopeId)` before
   * context assembly or external provider call (SQ-11).
   * Throws `429 RATE_LIMITED` with `Retry-After` if the window quota is exhausted.
   */
  check(accountId: Id, scopeId: Id): void {
    this.limiter.checkAndRecord(
      buildAiRateLimitKey(accountId, scopeId),
      AI_RATE_LIMITED_MESSAGE
    );
  }

  reset(accountId: Id, scopeId: Id): void {
    this.limiter.reset(buildAiRateLimitKey(accountId, scopeId));
  }
}
