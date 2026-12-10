import type { BusinessDate, Clock, Id } from '../../contracts/common.js';
import type { ReminderWakePort } from '../../contracts/inventory.js';
import type { ReminderRepository, RunSummary } from '../../contracts/reminders.js';
import type { ExpiryReminderService } from '../../application/reminders/expiry-reminder-service.js';
import {
  isAtOrAfterDailyTime,
  parseDailyCronTime,
  type DailyCronTime
} from '../../domain/reminders/expiry-policy.js';
import { APP_TIMEZONE, toBusinessDate } from '../../domain/shared/clock.js';

/**
 * ReminderScheduler — INT-01 background scheduling adapter
 * (TKCT-BT-1.0, Hop_Dong_Noi_Bo §6.5 R01–R02, Q7 defaults).
 *
 * - Daily scan at `REMINDER_CRON` (default 17:00 Asia/Ho_Chi_Minh, before people leave work) + startup catch-up scan.
 * - Periodic drain of due `PENDING` tasks every `REMINDER_DRAIN_INTERVAL_MS` (default 10000 ms).
 * - Post-commit `wake(lotId)` optimization signal (errors never affect committed lot/purchase TX).
 */

const SCHEDULE_CHECK_INTERVAL_MS = 60_000;

export interface ReminderSchedulerOptions {
  readonly reminderCron?: string;
  readonly drainIntervalMs?: number;
  readonly scheduleCheckIntervalMs?: number;
  readonly timeZone?: string;
  readonly onBackgroundError?: (error: unknown, source: string) => void;
}

export class ReminderScheduler implements ReminderWakePort {
  private readonly dailyTime: DailyCronTime;
  private readonly drainIntervalMs: number;
  private readonly scheduleCheckIntervalMs: number;
  private readonly timeZone: string;
  private readonly onBackgroundError?: (error: unknown, source: string) => void;

  private drainTimer: ReturnType<typeof setInterval> | null = null;
  private scheduleTimer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private stopped = false;
  private draining = false;
  private scanningDaily = false;
  private lastScheduledDate: BusinessDate | null = null;
  private readonly inFlight = new Set<Promise<unknown>>();

  constructor(
    private readonly reminderService: ExpiryReminderService,
    private readonly reminderRepo: ReminderRepository,
    private readonly clock: Clock,
    options: ReminderSchedulerOptions = {}
  ) {
    this.dailyTime = parseDailyCronTime(options.reminderCron ?? '0 17 * * *');
    this.drainIntervalMs = Math.max(100, options.drainIntervalMs ?? 10_000);
    this.scheduleCheckIntervalMs = Math.max(
      100,
      options.scheduleCheckIntervalMs ?? SCHEDULE_CHECK_INTERVAL_MS
    );
    this.timeZone = options.timeZone ?? APP_TIMEZONE;
    this.onBackgroundError = options.onBackgroundError;
  }

  /**
   * R01: Daily scheduled scan of all inventory lots (Asia/Ho_Chi_Minh businessDate).
   */
  async scheduledTick(now: Date = this.clock.now()): Promise<RunSummary> {
    return this.track(async () => {
      const summary = await this.reminderService.run('SCHEDULED', now, null);
      this.lastScheduledDate = summary.businessDate;
      return summary;
    });
  }

  /**
   * R02: Drain all due PENDING tasks in batches <= 100.
   */
  async drainDueTasks(now: Date = this.clock.now()): Promise<RunSummary> {
    return this.track(async () => this.reminderService.run('RETRY', now, null));
  }

  /**
   * R02: Post-commit wake signal for a single lot (`ReminderWakePort`).
   * Never throws; wake errors never affect an already-committed purchase/lot change.
   */
  async wake(lotId: Id): Promise<void> {
    if (this.stopped) {
      return;
    }
    try {
      await this.track(async () =>
        this.reminderService.run('LOT_CHANGED', this.clock.now(), lotId)
      );
    } catch (error) {
      this.onBackgroundError?.(error, 'wake');
    }
  }

  /**
   * Startup catch-up:
   * - If no `SCHEDULED` run exists yet for today's VN business date, executes `scheduledTick(now)`.
   * - Always drains any due `PENDING` tasks left over from before restart (DB-T20).
   */
  async runStartupCatchUp(
    now: Date = this.clock.now()
  ): Promise<{ readonly scheduledRun: RunSummary | null; readonly drainRun: RunSummary }> {
    const today = toBusinessDate(now, this.timeZone);
    let scheduledRun: RunSummary | null = null;
    // ponytail: single-instance assumption; with several instances a live peer's RUNNING row
    // would be ignored here (duplicate sends are still blocked by UQ(lot_id, expiry_date)).
    const alreadyRanToday = await this.reminderRepo.hasScheduledRunForDate(today, {
      includeRunning: false
    });
    if (alreadyRanToday) {
      this.lastScheduledDate = today;
    } else if (isAtOrAfterDailyTime(now, this.dailyTime, this.timeZone)) {
      scheduledRun = await this.scheduledTick(now);
    }
    // Before the daily time we do nothing here; checkScheduledWindow runs the scan at that time.

    const drainRun = await this.drainDueTasks(now);
    return { scheduledRun, drainRun };
  }

  /**
   * Evaluates whether the daily REMINDER_CRON (VN time) schedule is due for the current clock instant.
   */
  async checkScheduledWindow(now: Date = this.clock.now()): Promise<RunSummary | null> {
    if (this.stopped || this.scanningDaily) {
      return null;
    }

    const today = toBusinessDate(now, this.timeZone);
    if (this.lastScheduledDate === today) {
      return null;
    }
    if (!isAtOrAfterDailyTime(now, this.dailyTime, this.timeZone)) {
      return null;
    }

    this.scanningDaily = true;
    try {
      const alreadyRanToday = await this.reminderRepo.hasScheduledRunForDate(today);
      if (alreadyRanToday) {
        this.lastScheduledDate = today;
        return null;
      }
      return await this.scheduledTick(now);
    } finally {
      this.scanningDaily = false;
    }
  }

  /**
   * Starts startup catch-up and periodic drain/daily timers (for runtime server lifecycle).
   */
  start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.stopped = false;

    void this.runStartupCatchUp().catch((error: unknown) => {
      this.onBackgroundError?.(error, 'startupCatchUp');
    });

    this.drainTimer = setInterval(() => {
      if (this.stopped || this.draining) {
        return;
      }
      this.draining = true;
      void this.drainDueTasks()
        .catch((error: unknown) => {
          this.onBackgroundError?.(error, 'drainDueTasks');
        })
        .finally(() => {
          this.draining = false;
        });
    }, this.drainIntervalMs);
    this.drainTimer.unref();

    this.scheduleTimer = setInterval(() => {
      if (this.stopped || this.scanningDaily) {
        return;
      }
      void this.checkScheduledWindow().catch((error: unknown) => {
        this.onBackgroundError?.(error, 'checkScheduledWindow');
      });
    }, this.scheduleCheckIntervalMs);
    this.scheduleTimer.unref();
  }

  /**
   * Stops background timers and waits for all in-flight reminder operations to settle.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    this.started = false;
    if (this.drainTimer !== null) {
      clearInterval(this.drainTimer);
      this.drainTimer = null;
    }
    if (this.scheduleTimer !== null) {
      clearInterval(this.scheduleTimer);
      this.scheduleTimer = null;
    }
    if (this.inFlight.size > 0) {
      await Promise.allSettled([...this.inFlight]);
    }
  }

  private track<T>(fn: () => Promise<T>): Promise<T> {
    const promise = fn();
    this.inFlight.add(promise);
    const cleanup = (): void => {
      this.inFlight.delete(promise);
    };
    promise.then(cleanup, cleanup);
    return promise;
  }
}
