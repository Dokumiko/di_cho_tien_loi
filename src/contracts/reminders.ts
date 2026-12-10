import type {
  BusinessDate,
  Id,
  Instant,
  Page,
  PageQuery,
  Version
} from './common.js';
import type { TxContext } from './tx.js';

/**
 * INT-01 Expiry Reminder & H4 ReminderRunReader contracts
 * (TKCT-BT-1.0, Hop_Dong_Noi_Bo H4 & §6.5 R01–R03, Sequence/TV2 SQ-INT, CSDL §5.6 & TX-04).
 *
 * Internal subsystem only — MUST NOT be exposed as a public HTTP trigger endpoint.
 */

export type ReminderTriggerType = 'SCHEDULED' | 'LOT_CHANGED' | 'RETRY';

export type ReminderRunStatus = 'RUNNING' | 'SUCCEEDED' | 'PARTIAL' | 'FAILED';

export type ReminderTaskStatus = 'PENDING' | 'DONE';

export type ReminderOutcomeResult =
  | 'NOTIFIED'
  | 'ALREADY_NOTIFIED'
  | 'NOT_ELIGIBLE'
  | 'RETRY';

export interface ReminderOutcome {
  readonly lotId: Id;
  readonly result: ReminderOutcomeResult;
  readonly errorCode?: string;
}

export interface RunSummary {
  readonly runId: Id;
  readonly triggerType: ReminderTriggerType;
  readonly businessDate: BusinessDate;
  readonly status: ReminderRunStatus;
  readonly startedAt: Instant;
  readonly finishedAt: Instant | null;
  readonly scannedCount: number;
  readonly notifiedCount: number;
  readonly failedCount: number;
  readonly correlationId: string;
}

export type RunStatsStatus = 'AVAILABLE' | 'EMPTY' | 'MISSING';

export interface RunStats {
  readonly status: RunStatsStatus;
  readonly lastCollectedAt: Instant | null;
  readonly runs: Page<RunSummary> | null;
  readonly pendingTaskCount: number | null;
}

/**
 * H4 Read-only monitoring contract consumed by MonitoringService (UC-16 O01–O03).
 * Never exposes inventory content, notification titles/bodies, or user profiles.
 */
export interface ReminderRunReader {
  readRuns(from: Instant, to: Instant, page: PageQuery): Promise<RunStats>;
}

export interface ReminderTaskRecord {
  readonly lotId: Id;
  readonly requestedLotVersion: Version;
  readonly status: ReminderTaskStatus;
  readonly attempts: number;
  readonly nextAttemptAt: Instant;
  readonly lastErrorCode: string | null;
  readonly correlationId: string;
  readonly version: Version;
}

export interface IdPage {
  readonly ids: readonly Id[];
  readonly nextCursor: Id | null;
}

export interface RecordReminderFailureInput {
  readonly lotId: Id;
  readonly observedTaskVersion: Version | null;
  readonly requestedLotVersion: Version | null;
  readonly errorCode: string;
  readonly now: Date;
  readonly correlationId: string;
  readonly backoffSeconds?: readonly number[];
}

export interface RecordedReminderFailure {
  readonly recorded: boolean;
  readonly attempts: number;
  readonly exhausted: boolean;
  readonly nextAttemptAt: Instant | null;
}

export interface FinishReminderRunInput {
  readonly status: Exclude<ReminderRunStatus, 'RUNNING'>;
  readonly finishedAt: Instant;
  readonly scannedCount: number;
  readonly notifiedCount: number;
  readonly failedCount: number;
}

export interface ReminderRepository {
  enqueue(
    tx: TxContext,
    lotId: Id,
    requestedLotVersion: Version,
    nextAttemptAt: Instant,
    correlationId: string
  ): Promise<void>;

  due(now: Instant, limit: number): Promise<readonly Id[]>;

  scanLotIds(cursor: Id | null, limit: number): Promise<IdPage>;

  scopeOfLot(lotId: Id): Promise<Id | null>;

  lockScopeAndLot(tx: TxContext, scopeId: Id, lotId: Id): Promise<boolean>;

  readTask(tx: TxContext, lotId: Id): Promise<ReminderTaskRecord | null>;

  markDone(
    tx: TxContext,
    lotId: Id,
    requestedVersion: Version,
    taskVersion: Version
  ): Promise<boolean>;

  recordFailure(input: RecordReminderFailureInput): Promise<RecordedReminderFailure>;

  startRun(
    trigger: ReminderTriggerType,
    businessDate: BusinessDate,
    startedAt: Instant,
    correlationId: string
  ): Promise<Id>;

  finishRun(runId: Id, summary: FinishReminderRunInput): Promise<RunSummary>;

  /**
   * Reclaims orphaned RUNNING rows left behind by a crashed process before this instance starts:
   * marks them PARTIAL when notified_count > 0, otherwise FAILED, with finished_at = finishedAt.
   */
  abandonStaleRunningRuns(finishedAt: Instant): Promise<number>;

  /**
   * `includeRunning: false` ignores RUNNING rows: at startup any RUNNING row belongs to a
   * process that died mid-scan, and must not block today's catch-up.
   */
  hasScheduledRunForDate(
    businessDate: BusinessDate,
    options?: { readonly includeRunning?: boolean }
  ): Promise<boolean>;

  hasMissedWindowAudit(tx: TxContext, lotId: Id, expiryDate: BusinessDate): Promise<boolean>;
}

export interface InsertExpiryNotificationInput {
  readonly lotId: Id;
  readonly expiryDate: BusinessDate;
  readonly title: string;
  readonly body: string;
  readonly recipientIds: readonly Id[];
  readonly createdAt: Instant;
}

/**
 * Atomic write port for INT-01 expiry notifications (NOTIFICATION + EXPIRY_REMINDER +
 * NOTIFICATION_RECIPIENT in the caller's TX-04 transaction).
 */
export interface ExpiryNotificationWriter {
  findReminder(tx: TxContext, lotId: Id, expiryDate: BusinessDate): Promise<Id | null>;
  insertExpiry(tx: TxContext, input: InsertExpiryNotificationInput): Promise<Id>;
}
