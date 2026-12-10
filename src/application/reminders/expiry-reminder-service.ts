import { randomUUID } from 'node:crypto';
import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { BusinessDate, Clock, Id, Version } from '../../contracts/common.js';
import { AppError, isUniqueConstraintError } from '../../contracts/errors.js';
import type { InventoryReadRepository } from '../../contracts/inventory.js';
import type { MonitoringSink } from '../../contracts/monitoring.js';
import type { PushNotifier } from '../../contracts/push.js';
import type {
  ExpiryNotificationWriter,
  ReminderOutcome,
  ReminderRepository,
  ReminderTaskRecord,
  ReminderTriggerType,
  RunSummary
} from '../../contracts/reminders.js';
import type { TransactionManager } from '../../contracts/tx.js';
import {
  buildExpiryDigestCopy,
  buildExpiryNotificationCopy,
  computeRunStatus,
  type ExpiryDigestItem,
  isPushQuietHour,
  DEFAULT_REMINDER_BATCH_LIMIT,
  DEFAULT_RETRY_BACKOFF_SECONDS,
  evaluateExpiryEligibility,
  isMissedExpiryWindow
} from '../../domain/reminders/expiry-policy.js';
import { APP_TIMEZONE, toBusinessDate } from '../../domain/shared/clock.js';

/**
 * ExpiryReminderService (control) — INT-01 internal background reminder engine
 * (TKCT-BT-1.0, Hop_Dong_Noi_Bo §6.5 R01–R03 & H4, Sequence/TV2 SQ-INT,
 * CSDL §5.6 & §8.2 TX-04, DB-T08, DB-T20).
 *
 * Security & invariant guarantees:
 * - No user session/Caller; acquires internal `ScopeAccess` strictly via `IAccessGuard.authorizeInternalExpiry`.
 * - Read-only inventory dependency (`InventoryReadRepository`); NEVER writes movements or bumps lot/inventory versions.
 * - Strict lock order per lot TX-04: `DATA_SCOPE` -> `INVENTORY_LOT` -> `REMINDER_TASK`.
 * - Deduplicates on `EXPIRY_REMINDER(lot_id, expiry_date)` (handles A->B->A and concurrent workers).
 * - Rolls back dedup + notification + recipients together on any error or empty active recipients,
 *   and records retry backoff (`30->120->600->1800 s`, >4 attempts -> raiseAlert) in a separate TX with CAS.
 */

export interface ExpiryReminderServiceOptions {
  readonly batchLimit?: number;
  readonly backoffSeconds?: readonly number[];
  readonly timeZone?: string;
  /** Optional Web Push of committed reminders (PWA). Null/undefined = inbox only. */
  readonly pushNotifier?: PushNotifier | null;
}

/** Một lô vừa được nhắc (đã commit), chờ gom vào push tóm tắt cuối lần chạy. */
interface PendingPush {
  readonly recipientIds: readonly Id[];
  readonly item: ExpiryDigestItem;
}

function extractErrorCode(error: unknown): string {
  if (error instanceof AppError) {
    return error.code;
  }
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const raw = (error as { code?: unknown }).code;
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim().slice(0, 64);
    }
  }
  return 'REMINDER_PROCESS_ERROR';
}

export class ExpiryReminderService {
  private readonly batchLimit: number;
  private readonly backoffSeconds: readonly number[];
  private readonly timeZone: string;
  private readonly pushNotifier: PushNotifier | null;

  constructor(
    private readonly readRepo: InventoryReadRepository,
    private readonly reminderRepo: ReminderRepository,
    private readonly notificationWriter: ExpiryNotificationWriter,
    private readonly accessGuard: IAccessGuard,
    private readonly txManager: TransactionManager,
    private readonly clock: Clock,
    private readonly auditPort: AuditPort,
    private readonly monitoringSink: MonitoringSink,
    options: ExpiryReminderServiceOptions = {}
  ) {
    this.batchLimit = Math.max(
      1,
      Math.min(options.batchLimit ?? DEFAULT_REMINDER_BATCH_LIMIT, 100)
    );
    this.backoffSeconds = options.backoffSeconds ?? DEFAULT_RETRY_BACKOFF_SECONDS;
    this.timeZone = options.timeZone ?? APP_TIMEZONE;
    this.pushNotifier = options.pushNotifier ?? null;
  }

  /**
   * R01 / R02 entry point invoked by ReminderScheduler.
   * Selects strictly ONE source based on `trigger`:
   * - `SCHEDULED`: cursor-scans ALL lots across batches (<= 100 per batch)
   * - `LOT_CHANGED`: processes the single provided `lotId`
   * - `RETRY`: drains due `PENDING` tasks in batches (<= 100 per batch) until exhausted
   */
  async run(
    trigger: ReminderTriggerType,
    now: Date = this.clock.now(),
    lotId: Id | null = null,
    correlationId: string = randomUUID()
  ): Promise<RunSummary> {
    const startedAt = now.toISOString();
    const runBusinessDate = toBusinessDate(now, this.timeZone);
    const runId = await this.reminderRepo.startRun(
      trigger,
      runBusinessDate,
      startedAt,
      correlationId
    );

    let scannedCount = 0;
    let notifiedCount = 0;
    let failedCount = 0;
    let fatalError = false;
    const pendingPush: PendingPush[] = [];

    const recordOutcome = (outcome: ReminderOutcome): void => {
      scannedCount += 1;
      if (outcome.result === 'NOTIFIED') {
        notifiedCount += 1;
      } else if (outcome.result === 'RETRY') {
        failedCount += 1;
      }
    };

    try {
      if (trigger === 'LOT_CHANGED') {
        if (lotId !== null) {
          const outcome = await this.processLot(
            runId,
            lotId,
            runBusinessDate,
            now,
            correlationId,
            pendingPush
          );
          recordOutcome(outcome);
        }
      } else if (trigger === 'SCHEDULED') {
        let cursor: Id | null = null;
        for (;;) {
          const page = await this.reminderRepo.scanLotIds(cursor, this.batchLimit);
          for (const candidateLotId of page.ids) {
            const outcome = await this.processLot(
              runId,
              candidateLotId,
              runBusinessDate,
              now,
              correlationId,
              pendingPush
            );
            recordOutcome(outcome);
          }
          if (page.nextCursor === null || page.ids.length === 0) {
            break;
          }
          cursor = page.nextCursor;
        }
      } else {
        // trigger === 'RETRY': drain due PENDING tasks in batches of <= 100
        const seenLotIds = new Set<Id>();
        for (;;) {
          const dueLotIds = await this.reminderRepo.due(now.toISOString(), this.batchLimit);
          const freshIds = dueLotIds.filter((id) => !seenLotIds.has(id));
          if (freshIds.length === 0) {
            break;
          }
          for (const dueLotId of freshIds) {
            seenLotIds.add(dueLotId);
            const outcome = await this.processLot(
              runId,
              dueLotId,
              runBusinessDate,
              now,
              correlationId,
              pendingPush
            );
            recordOutcome(outcome);
          }
          if (dueLotIds.length < this.batchLimit) {
            break;
          }
        }
      }
    } catch (error) {
      fatalError = true;
      failedCount += 1;
      const errorCode = extractErrorCode(error);
      await this.monitoringSink.raiseAlert({
        subsystem: 'REMINDER',
        severity: 'ERROR',
        summary: `INT-01 reminder run ${runId} (${trigger}) aborted during scan: ${errorCode}`,
        correlationId,
        occurredAt: this.clock.nowInstant()
      });
    }

    const finishedNow = this.clock.now();
    const finishedAt =
      finishedNow.getTime() >= now.getTime() ? finishedNow.toISOString() : startedAt;
    const status = fatalError
      ? scannedCount > failedCount
        ? 'PARTIAL'
        : 'FAILED'
      : computeRunStatus(scannedCount, failedCount);

    const summary = await this.reminderRepo.finishRun(runId, {
      status,
      finishedAt,
      scannedCount,
      notifiedCount,
      failedCount
    });

    // Gom push sau khi mọi lô đã commit và reminder_run đã chốt để Web Push không giữ trạng thái RUNNING.
    const tag =
      trigger === 'LOT_CHANGED' && lotId !== null
        ? lotId
        : trigger === 'RETRY'
          ? `expiry-retry-${runId}`
          : `expiry-digest-${runBusinessDate}`;
    await this.sendDigestPush(pendingPush, now, tag);

    return summary;
  }

  /**
   * Push tóm tắt: mỗi người nhận đúng 1 push cho mọi lô vừa được nhắc trong lần chạy.
   * Giờ yên lặng (22:00–06:00) thì bỏ push, chỉ còn hộp thư — áp cho mọi trigger
   * (LOT_CHANGED, RETRY, quét bù khi khởi động). Lỗi push không ảnh hưởng kết quả lần chạy.
   */
  private async sendDigestPush(pending: readonly PendingPush[], now: Date, tag: string): Promise<void> {
    if (!this.pushNotifier || pending.length === 0 || isPushQuietHour(now, this.timeZone)) {
      return;
    }
    const itemsByAccount = new Map<Id, ExpiryDigestItem[]>();
    for (const entry of pending) {
      for (const accountId of entry.recipientIds) {
        const items = itemsByAccount.get(accountId) ?? [];
        items.push(entry.item);
        itemsByAccount.set(accountId, items);
      }
    }
    for (const [accountId, items] of itemsByAccount) {
      const copy = buildExpiryDigestCopy(items);
      try {
        await this.pushNotifier.notifyAccounts([accountId], {
          title: copy.title,
          body: copy.body,
          url: '#/notifications',
          tag
        });
      } catch {
        // Notifier tự nuốt lỗi; chặn thêm ở đây để push không bao giờ làm hỏng lần chạy.
      }
    }
  }

  /**
   * R03 per-lot TX-04 processor.
   * Each lot runs in its own transaction so one lot's failure never rolls back other lots.
   * A committed NOTIFIED lot is appended to `pendingPush`; `run()` sends the push afterwards.
   */
  async processLot(
    runId: Id,
    lotId: Id,
    today?: BusinessDate,
    nowOverride?: Date,
    correlationId: string = randomUUID(),
    pendingPush?: PendingPush[]
  ): Promise<ReminderOutcome> {
    const scopeId = await this.reminderRepo.scopeOfLot(lotId);
    if (scopeId === null) {
      return { lotId, result: 'NOT_ELIGIBLE' };
    }

    let observedTask: ReminderTaskRecord | null = null;
    let observedLotVersion: Version | null = null;
    let observedExpiryDate: BusinessDate | null = null;
    let committed = false;

    const tx = await this.txManager.begin();
    try {
      // Lock order: DATA_SCOPE -> INVENTORY_LOT -> REMINDER_TASK
      const locked = await this.reminderRepo.lockScopeAndLot(tx, scopeId, lotId);
      if (!locked) {
        await this.txManager.commit(tx);
        committed = true;
        return { lotId, result: 'NOT_ELIGIBLE' };
      }

      observedTask = await this.reminderRepo.readTask(tx, lotId);

      // Compute VN business date under lock (honoring explicit `today` override when supplied)
      const effectiveNow = nowOverride ?? this.clock.now();
      const businessDate = today ?? this.clock.todayBusinessDate();

      // Authorize internal EXPIRY purpose on scope (inactive group -> skip without retrying)
      let access;
      try {
        access = await this.accessGuard.authorizeInternalExpiry(scopeId, tx);
      } catch (err) {
        if (err instanceof AppError && err.statusCode === 404) {
          if (observedTask && observedTask.status === 'PENDING') {
            await this.reminderRepo.markDone(
              tx,
              lotId,
              observedTask.requestedLotVersion,
              observedTask.version
            );
          }
          await this.txManager.commit(tx);
          committed = true;
          return { lotId, result: 'NOT_ELIGIBLE' };
        }
        throw err;
      }

      const lot = await this.readRepo.getLot(access, lotId, tx);
      if (!lot) {
        if (observedTask && observedTask.status === 'PENDING') {
          await this.reminderRepo.markDone(
            tx,
            lotId,
            observedTask.requestedLotVersion,
            observedTask.version
          );
        }
        await this.txManager.commit(tx);
        committed = true;
        return { lotId, result: 'NOT_ELIGIBLE' };
      }

      observedLotVersion = lot.version;
      observedExpiryDate = lot.expiryDate;

      const eligibility = evaluateExpiryEligibility(lot.quantity, lot.expiryDate, businessDate);
      if (!eligibility.eligible) {
        let shouldRaiseMissedAlert = false;

        if (eligibility.reason === 'ALREADY_EXPIRED') {
          const existingReminderId = await this.notificationWriter.findReminder(
            tx,
            lotId,
            lot.expiryDate
          );
          const missed = isMissedExpiryWindow({
            lotCreatedAt: lot.createdAt,
            expiryDate: lot.expiryDate,
            businessDate,
            balance: lot.quantity,
            hasExistingReminder: existingReminderId !== null,
            priorTaskAttempts: observedTask?.attempts ?? 0,
            timeZone: this.timeZone
          });

          if (missed) {
            const alreadyAudited = await this.reminderRepo.hasMissedWindowAudit(
              tx,
              lotId,
              lot.expiryDate
            );
            if (!alreadyAudited) {
              await this.auditPort.append(tx, {
                actorAccountId: null,
                scopeId,
                action: 'EXPIRY_REMINDER_WINDOW_MISSED',
                targetType: 'INVENTORY_LOT',
                targetId: lotId,
                targetVersion: lot.version,
                correlationId,
                metadata: {
                  runId,
                  expiryDate: lot.expiryDate,
                  businessDate
                }
              });
              shouldRaiseMissedAlert = true;
            }
          }
        }

        if (observedTask && observedTask.status === 'PENDING') {
          await this.reminderRepo.markDone(
            tx,
            lotId,
            observedTask.requestedLotVersion,
            observedTask.version
          );
        }

        await this.txManager.commit(tx);
        committed = true;

        if (shouldRaiseMissedAlert) {
          await this.monitoringSink.raiseAlert({
            subsystem: 'REMINDER',
            severity: 'WARNING',
            summary: `Missed 0-3 day expiry reminder window for lot ${lotId} (expiry ${lot.expiryDate}, checked on ${businessDate}).`,
            correlationId,
            occurredAt: effectiveNow.toISOString()
          });
          return {
            lotId,
            result: 'NOT_ELIGIBLE',
            errorCode: 'REMINDER_WINDOW_MISSED'
          };
        }

        return { lotId, result: 'NOT_ELIGIBLE' };
      }

      // Eligible (balance > 0 and 0 <= daysLeft <= 3): check dedup UQ(lot_id, expiry_date)
      const existingReminderId = await this.notificationWriter.findReminder(
        tx,
        lotId,
        lot.expiryDate
      );
      if (existingReminderId !== null) {
        if (observedTask && observedTask.status === 'PENDING') {
          await this.reminderRepo.markDone(
            tx,
            lotId,
            observedTask.requestedLotVersion,
            observedTask.version
          );
        }
        await this.txManager.commit(tx);
        committed = true;
        return { lotId, result: 'ALREADY_NOTIFIED' };
      }

      // Fetch active recipients under scope lock; empty recipients MUST rollback & schedule retry (no dedup)
      const recipientIds = await this.accessGuard.recipients(scopeId, tx);
      if (recipientIds.length === 0) {
        await this.txManager.rollback(tx);
        return await this.handleFailureAndRetry({
          runId,
          lotId,
          observedTask,
          observedLotVersion,
          errorCode: 'NO_ACTIVE_RECIPIENTS',
          now: effectiveNow,
          correlationId
        });
      }

      const copy = buildExpiryNotificationCopy({
        enteredName: lot.enteredName,
        expiryDate: lot.expiryDate,
        daysLeft: eligibility.daysLeft
      });

      const notificationId = await this.notificationWriter.insertExpiry(tx, {
        lotId,
        expiryDate: lot.expiryDate,
        title: copy.title,
        body: copy.body,
        recipientIds,
        createdAt: effectiveNow.toISOString()
      });

      if (observedTask && observedTask.status === 'PENDING') {
        await this.reminderRepo.markDone(
          tx,
          lotId,
          observedTask.requestedLotVersion,
          observedTask.version
        );
      }

      await this.auditPort.append(tx, {
        actorAccountId: null,
        scopeId,
        action: 'EXPIRY_REMINDER_SENT',
        targetType: 'INVENTORY_LOT',
        targetId: lotId,
        targetVersion: lot.version,
        correlationId,
        metadata: {
          runId,
          notificationId,
          expiryDate: lot.expiryDate,
          daysLeft: eligibility.daysLeft,
          recipientCount: recipientIds.length
        }
      });

      await this.txManager.commit(tx);
      committed = true;
      // Chỉ đưa vào hàng chờ push SAU commit: nhắc đã rollback không bao giờ tới điện thoại.
      pendingPush?.push({
        recipientIds,
        item: { enteredName: lot.enteredName, expiryDate: lot.expiryDate, daysLeft: eligibility.daysLeft }
      });
      return { lotId, result: 'NOTIFIED' };
    } catch (error) {
      if (!committed) {
        try {
          await this.txManager.rollback(tx);
        } catch {
          // ignore secondary rollback failure
        }
      }

      // Handle concurrent unique collision on EXPIRY_REMINDER(lot_id, expiry_date)
      if (
        observedExpiryDate !== null &&
        isUniqueConstraintError(error, 'EXPIRY_REMINDER_DEDUP')
      ) {
        const reconciled = await this.reconcileExistingDedup(
          scopeId,
          lotId,
          observedExpiryDate
        );
        if (reconciled) {
          return { lotId, result: 'ALREADY_NOTIFIED' };
        }
      }

      // If commit outcome was ambiguous, reconcile dedup before scheduling a retry (SQ-INT)
      if (observedExpiryDate !== null) {
        const reconciled = await this.reconcileExistingDedup(
          scopeId,
          lotId,
          observedExpiryDate
        );
        if (reconciled) {
          return { lotId, result: 'ALREADY_NOTIFIED' };
        }
      }

      const effectiveNow = nowOverride ?? this.clock.now();
      return this.handleFailureAndRetry({
        runId,
        lotId,
        observedTask,
        observedLotVersion,
        errorCode: extractErrorCode(error),
        now: effectiveNow,
        correlationId
      });
    }
  }

  private async reconcileExistingDedup(
    scopeId: Id,
    lotId: Id,
    expiryDate: BusinessDate
  ): Promise<boolean> {
    const tx = await this.txManager.begin();
    try {
      const locked = await this.reminderRepo.lockScopeAndLot(tx, scopeId, lotId);
      if (!locked) {
        await this.txManager.commit(tx);
        return false;
      }

      const existing = await this.notificationWriter.findReminder(tx, lotId, expiryDate);
      if (existing === null) {
        await this.txManager.commit(tx);
        return false;
      }

      const task = await this.reminderRepo.readTask(tx, lotId);
      if (task && task.status === 'PENDING') {
        await this.reminderRepo.markDone(tx, lotId, task.requestedLotVersion, task.version);
      }
      await this.txManager.commit(tx);
      return true;
    } catch {
      try {
        await this.txManager.rollback(tx);
      } catch {
        // ignore rollback failure during reconciliation
      }
      return false;
    }
  }

  private async handleFailureAndRetry(params: {
    readonly runId: Id;
    readonly lotId: Id;
    readonly observedTask: ReminderTaskRecord | null;
    readonly observedLotVersion: Version | null;
    readonly errorCode: string;
    readonly now: Date;
    readonly correlationId: string;
  }): Promise<ReminderOutcome> {
    try {
      const recorded = await this.reminderRepo.recordFailure({
        lotId: params.lotId,
        observedTaskVersion: params.observedTask?.version ?? null,
        requestedLotVersion:
          params.observedTask?.requestedLotVersion ?? params.observedLotVersion,
        errorCode: params.errorCode,
        now: params.now,
        correlationId: params.correlationId,
        backoffSeconds: this.backoffSeconds
      });

      if (recorded.recorded && recorded.exhausted) {
        await this.monitoringSink.raiseAlert({
          subsystem: 'REMINDER',
          severity: 'ERROR',
          summary: `INT-01 reminder failed after ${recorded.attempts} attempts for lot ${params.lotId} (run ${params.runId}, code ${params.errorCode}).`,
          correlationId: params.correlationId,
          occurredAt: params.now.toISOString()
        });
      }
    } catch (recordErr) {
      await this.monitoringSink.raiseAlert({
        subsystem: 'REMINDER',
        severity: 'ERROR',
        summary: `INT-01 failed to record retry state for lot ${params.lotId}: ${extractErrorCode(recordErr)}`,
        correlationId: params.correlationId,
        occurredAt: params.now.toISOString()
      });
    }

    return {
      lotId: params.lotId,
      result: 'RETRY',
      errorCode: params.errorCode
    };
  }
}
