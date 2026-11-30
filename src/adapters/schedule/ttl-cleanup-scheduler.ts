import type { Pool } from 'pg';
import type { Clock } from '../../contracts/common.js';
import {
  runTtlCleanup,
  type TtlCleanupPolicy,
  type TtlCleanupResult
} from '../sql/ttl-cleanup.js';

/**
 * Periodic runtime scheduler for operational TTL cleanup (TKCT-BT-1.0, Q7, B2-01/B2-09).
 * Uses `unref()` timer so it never blocks graceful Node shutdown, tracks in-flight runs,
 * and relies on PostgreSQL transaction advisory lock inside `runTtlCleanup` to avoid overlap.
 */

const DEFAULT_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface TtlCleanupSchedulerOptions {
  readonly intervalMs?: number;
  readonly onBackgroundError?: (error: unknown) => void;
}

export class TtlCleanupScheduler {
  private readonly intervalMs: number;
  private readonly onBackgroundError?: (error: unknown) => void;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private stopped = false;
  private inFlight: Promise<unknown> | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock,
    private readonly policy: TtlCleanupPolicy,
    options: TtlCleanupSchedulerOptions = {}
  ) {
    this.intervalMs = Math.max(1_000, options.intervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS);
    this.onBackgroundError = options.onBackgroundError;
  }

  async runOnce(): Promise<TtlCleanupResult> {
    if (this.running) {
      return { deletedSessions: 0, deletedSamples: 0, deletedAiRequests: 0 };
    }
    this.running = true;
    const task = runTtlCleanup(this.pool, this.clock, this.policy).finally(() => {
      this.running = false;
      if (this.inFlight === task) {
        this.inFlight = null;
      }
    });
    this.inFlight = task;
    return task;
  }

  start(): void {
    if (this.timer !== null || this.stopped) {
      return;
    }
    this.timer = setInterval(() => {
      if (this.stopped || this.running) {
        return;
      }
      void this.runOnce().catch((error) => {
        this.onBackgroundError?.(error);
      });
    }, this.intervalMs);
    this.timer.unref();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.inFlight !== null) {
      await this.inFlight.catch(() => undefined);
    }
  }
}
