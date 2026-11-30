import type { Clock } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';

/**
 * Shared in-memory sliding-window rate limiter keyed by arbitrary string key
 * (TKCT-BT-1.0, Q7, H5, B1-06).
 *
 * Used by both LoginLimiter (record failures separately) and AiRateLimiter (check & record).
 */

export interface SlidingWindowLimiterOptions {
  readonly maxEvents: number;
  readonly windowSec: number;
  readonly maxTrackedKeys?: number;
  readonly label?: string;
}

const DEFAULT_MAX_TRACKED_KEYS = 10_000;

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private readonly windowMs: number;
  private readonly maxTrackedKeys: number;

  constructor(
    private readonly clock: Clock,
    private readonly options: SlidingWindowLimiterOptions
  ) {
    const label = options.label ?? 'SlidingWindowRateLimiter';
    if (!Number.isInteger(options.maxEvents) || options.maxEvents < 1) {
      throw new Error(`${label} maxEvents must be a positive integer.`);
    }
    if (!Number.isInteger(options.windowSec) || options.windowSec < 1) {
      throw new Error(`${label} windowSec must be a positive integer.`);
    }
    this.windowMs = options.windowSec * 1000;
    this.maxTrackedKeys = options.maxTrackedKeys ?? DEFAULT_MAX_TRACKED_KEYS;
  }

  private pruneBucket(key: string, nowMs: number): number[] {
    const existing = this.buckets.get(key);
    if (!existing || existing.length === 0) {
      return [];
    }
    const cutoff = nowMs - this.windowMs;
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      this.buckets.delete(key);
    } else if (active.length !== existing.length) {
      this.buckets.set(key, active);
    }
    return active;
  }

  private evictStaleKeysIfNeeded(nowMs: number): void {
    if (this.buckets.size < this.maxTrackedKeys) {
      return;
    }
    const cutoff = nowMs - this.windowMs;
    for (const [key, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((ts) => ts > cutoff);
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
    }
  }

  check(key: string, rateLimitMessage: string): void {
    const nowMs = this.clock.now().getTime();
    const active = this.pruneBucket(key, nowMs);
    if (active.length >= this.options.maxEvents) {
      const oldestActiveMs = active[0]!;
      const remainingMs = oldestActiveMs + this.windowMs - nowMs;
      const retryAfterSec = Math.max(1, Math.ceil(remainingMs / 1000));
      throw AppError.rateLimited(retryAfterSec, rateLimitMessage);
    }
  }

  record(key: string): void {
    const nowMs = this.clock.now().getTime();
    this.evictStaleKeysIfNeeded(nowMs);
    const active = this.pruneBucket(key, nowMs);
    active.push(nowMs);
    this.buckets.set(key, active);
  }

  checkAndRecord(key: string, rateLimitMessage: string): void {
    const nowMs = this.clock.now().getTime();
    this.evictStaleKeysIfNeeded(nowMs);
    const active = this.pruneBucket(key, nowMs);
    if (active.length >= this.options.maxEvents) {
      const oldestActiveMs = active[0]!;
      const remainingMs = oldestActiveMs + this.windowMs - nowMs;
      const retryAfterSec = Math.max(1, Math.ceil(remainingMs / 1000));
      throw AppError.rateLimited(retryAfterSec, rateLimitMessage);
    }
    active.push(nowMs);
    this.buckets.set(key, active);
  }

  getCount(key: string): number {
    const nowMs = this.clock.now().getTime();
    return this.pruneBucket(key, nowMs).length;
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}
