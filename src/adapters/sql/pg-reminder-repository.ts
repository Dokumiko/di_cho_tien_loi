import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type {
  BusinessDate,
  Clock,
  Id,
  Instant,
  PageQuery,
  Version
} from '../../contracts/common.js';
import type {
  ExpiryNotificationWriter,
  FinishReminderRunInput,
  IdPage,
  InsertExpiryNotificationInput,
  RecordedReminderFailure,
  RecordReminderFailureInput,
  ReminderRepository,
  ReminderRunReader,
  ReminderRunStatus,
  ReminderTaskRecord,
  ReminderTaskStatus,
  ReminderTriggerType,
  RunStats,
  RunSummary
} from '../../contracts/reminders.js';
import type { TxContext } from '../../contracts/tx.js';
import {
  computeRetryPlan,
  DEFAULT_RETRY_BACKOFF_SECONDS
} from '../../domain/reminders/expiry-policy.js';
import { rethrowMappedUniqueViolation } from './pg-errors.js';
import { getPgClient } from './pg-tx-manager.js';
import { upsertPendingReminderTask } from './reminder-task-sql.js';

/**
 * PostgreSQL implementation of `ReminderRepository`, H4 `ReminderRunReader`,
 * and `ExpiryNotificationWriter` (TKCT-BT-1.0, CSDL §5.6, TX-04, H4, §6.5).
 *
 * - Never writes `INVENTORY_MOVEMENT`, never mutates `inventory_lot.version_no` or `data_scope.inventory_version`.
 * - `recordFailure` executes in its own isolated transaction with CAS on `version_no`.
 * - `readRuns` returns `{ status: 'MISSING', runs: null, pendingTaskCount: null, lastCollectedAt }`
 *   on persistence outages (never fake `0` or `[]`).
 */

const MAX_ERROR_CODE_LENGTH = 64;
const MAX_CORRELATION_LENGTH = 128;

interface ReminderTaskRow {
  lot_id: string;
  requested_lot_version: number;
  status: ReminderTaskStatus;
  attempts: number;
  next_attempt_at: Date;
  last_error_code: string | null;
  correlation_id: string;
  version_no: number;
}

interface ReminderRunRow {
  run_id: string;
  trigger_type: ReminderTriggerType;
  business_date: string;
  status: ReminderRunStatus;
  started_at: Date;
  finished_at: Date | null;
  scanned_count: number;
  notified_count: number;
  failed_count: number;
  correlation_id: string;
}

function clampString(value: string, maxLength: number, fallback: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return fallback;
  }
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function mapTaskRow(row: ReminderTaskRow): ReminderTaskRecord {
  return {
    lotId: row.lot_id,
    requestedLotVersion: row.requested_lot_version,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at.toISOString(),
    lastErrorCode: row.last_error_code,
    correlationId: row.correlation_id,
    version: row.version_no
  };
}

function mapRunRow(row: ReminderRunRow): RunSummary {
  return {
    runId: row.run_id,
    triggerType: row.trigger_type,
    businessDate: row.business_date,
    status: row.status,
    startedAt: row.started_at.toISOString(),
    finishedAt: row.finished_at ? row.finished_at.toISOString() : null,
    scannedCount: row.scanned_count,
    notifiedCount: row.notified_count,
    failedCount: row.failed_count,
    correlationId: row.correlation_id
  };
}

export class PostgresReminderRepository implements ReminderRepository, ReminderRunReader {
  private lastKnownCollectedAt: Instant | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock
  ) {}

  async enqueue(
    tx: TxContext,
    lotId: Id,
    requestedLotVersion: Version,
    nextAttemptAt: Instant,
    correlationId: string
  ): Promise<void> {
    await upsertPendingReminderTask(getPgClient(tx), {
      lotId,
      requestedLotVersion,
      nextAttemptAt,
      correlationId
    });
  }

  async due(now: Instant, limit: number): Promise<readonly Id[]> {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 100));
    const res = await this.pool.query<{ lot_id: string }>(
      `SELECT lot_id
       FROM reminder_task
       WHERE status = 'PENDING'
         AND next_attempt_at <= $1::timestamptz
       ORDER BY next_attempt_at ASC, lot_id ASC
       LIMIT $2`,
      [now, safeLimit]
    );
    return res.rows.map((r) => r.lot_id);
  }

  async scanLotIds(cursor: Id | null, limit: number): Promise<IdPage> {
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit), 100));
    const res =
      cursor === null
        ? await this.pool.query<{ lot_id: string }>(
            `SELECT lot_id
             FROM inventory_lot
             ORDER BY lot_id ASC
             LIMIT $1`,
            [safeLimit + 1]
          )
        : await this.pool.query<{ lot_id: string }>(
            `SELECT lot_id
             FROM inventory_lot
             WHERE lot_id > $1::uuid
             ORDER BY lot_id ASC
             LIMIT $2`,
            [cursor, safeLimit + 1]
          );

    const hasMore = res.rows.length > safeLimit;
    const pageRows = hasMore ? res.rows.slice(0, safeLimit) : res.rows;
    const ids = pageRows.map((r) => r.lot_id);
    const nextCursor = hasMore && ids.length > 0 ? ids[ids.length - 1]! : null;
    return { ids, nextCursor };
  }

  async scopeOfLot(lotId: Id): Promise<Id | null> {
    const res = await this.pool.query<{ scope_id: string }>(
      `SELECT scope_id
       FROM inventory_lot
       WHERE lot_id = $1
       LIMIT 1`,
      [lotId]
    );
    return res.rows[0]?.scope_id ?? null;
  }

  async lockScopeAndLot(tx: TxContext, scopeId: Id, lotId: Id): Promise<boolean> {
    const client = getPgClient(tx);

    // Mandatory lock order (CSDL §8.2, Hop_Dong_Noi_Bo §3): DATA_SCOPE -> INVENTORY_LOT
    const scopeRes = await client.query<{ scope_id: string }>(
      `SELECT scope_id
       FROM data_scope
       WHERE scope_id = $1
       FOR UPDATE`,
      [scopeId]
    );
    if (scopeRes.rows.length === 0) {
      return false;
    }

    const lotRes = await client.query<{ lot_id: string }>(
      `SELECT lot_id
       FROM inventory_lot
       WHERE lot_id = $1
         AND scope_id = $2
       FOR UPDATE`,
      [lotId, scopeId]
    );
    return lotRes.rows.length > 0;
  }

  async readTask(tx: TxContext, lotId: Id): Promise<ReminderTaskRecord | null> {
    const client = getPgClient(tx);
    const res = await client.query<ReminderTaskRow>(
      `SELECT
         lot_id,
         requested_lot_version,
         status,
         attempts,
         next_attempt_at,
         last_error_code,
         correlation_id,
         version_no
       FROM reminder_task
       WHERE lot_id = $1
       FOR UPDATE`,
      [lotId]
    );
    const row = res.rows[0];
    return row ? mapTaskRow(row) : null;
  }

  async markDone(
    tx: TxContext,
    lotId: Id,
    requestedVersion: Version,
    taskVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE reminder_task
       SET status = 'DONE',
           last_error_code = NULL,
           version_no = version_no + 1
       WHERE lot_id = $1
         AND requested_lot_version = $2
         AND version_no = $3
       RETURNING version_no`,
      [lotId, requestedVersion, taskVersion]
    );
    return res.rows.length > 0;
  }

  /**
   * Executes in its own isolated transaction after TX-04 rollback (SQ-INT / TX-04).
   * - If `observedTaskVersion !== null`, performs CAS on `version_no` so a concurrently
   *   enqueued newer task is never overwritten.
   * - If `observedTaskVersion === null` (e.g., scheduled scan encountered a lot with no task row),
   *   creates a `PENDING` task with `attempts = 1` (or updates if a DONE task exists), using CAS.
   * - When retries exceed 4 attempts (`exhausted = true`), closes the task (`status = 'DONE'`,
   *   preserving `attempts` & `last_error_code`) so `drainDueTasks` stops looping while caller
   *   raises a `SYSTEM_ALERT`.
   */
  async recordFailure(input: RecordReminderFailureInput): Promise<RecordedReminderFailure> {
    const client = await this.pool.connect();
    const errorCode = clampString(input.errorCode, MAX_ERROR_CODE_LENGTH, 'REMINDER_ERROR');
    const correlationId = clampString(input.correlationId, MAX_CORRELATION_LENGTH, randomUUID());
    const backoff = input.backoffSeconds ?? DEFAULT_RETRY_BACKOFF_SECONDS;

    try {
      await client.query('BEGIN');

      const existingRes = await client.query<ReminderTaskRow>(
        `SELECT
           lot_id,
           requested_lot_version,
           status,
           attempts,
           next_attempt_at,
           last_error_code,
           correlation_id,
           version_no
         FROM reminder_task
         WHERE lot_id = $1
         FOR UPDATE`,
        [input.lotId]
      );
      const existing = existingRes.rows[0] ?? null;

      if (input.observedTaskVersion !== null) {
        if (!existing || existing.version_no !== input.observedTaskVersion) {
          // Concurrent newer task arrived; do not overwrite it (CAS).
          await client.query('COMMIT');
          return {
            recorded: false,
            attempts: existing?.attempts ?? 0,
            exhausted: false,
            nextAttemptAt: existing ? existing.next_attempt_at.toISOString() : null
          };
        }

        const plan = computeRetryPlan(existing.attempts, input.now, backoff);
        const nextStatus: ReminderTaskStatus = plan.exhausted ? 'DONE' : 'PENDING';
        const nextAttemptAt = plan.nextAttemptAt ?? input.now.toISOString();

        const updateRes = await client.query<{ attempts: number }>(
          `UPDATE reminder_task
           SET status = $1,
               attempts = $2,
               next_attempt_at = $3::timestamptz,
               last_error_code = $4,
               correlation_id = $5,
               version_no = version_no + 1
           WHERE lot_id = $6
             AND version_no = $7
           RETURNING attempts`,
          [
            nextStatus,
            plan.nextAttempts,
            nextAttemptAt,
            errorCode,
            correlationId,
            input.lotId,
            input.observedTaskVersion
          ]
        );

        await client.query('COMMIT');
        return {
          recorded: updateRes.rows.length > 0,
          attempts: plan.nextAttempts,
          exhausted: plan.exhausted,
          nextAttemptAt: plan.nextAttemptAt
        };
      }

      // No task was observed during TX-04 (e.g. SCHEDULED scan on a lot without a task row).
      if (existing !== null) {
        if (existing.status === 'PENDING') {
          // A new pending task was created concurrently; leave it intact.
          await client.query('COMMIT');
          return {
            recorded: false,
            attempts: existing.attempts,
            exhausted: false,
            nextAttemptAt: existing.next_attempt_at.toISOString()
          };
        }

        // Existing task was DONE (e.g. from an earlier day); re-open as PENDING attempt 1.
        const plan = computeRetryPlan(0, input.now, backoff);
        const nextStatus: ReminderTaskStatus = plan.exhausted ? 'DONE' : 'PENDING';
        const nextAttemptAt = plan.nextAttemptAt ?? input.now.toISOString();

        await client.query(
          `UPDATE reminder_task
           SET requested_lot_version = COALESCE($1, requested_lot_version),
               status = $2,
               attempts = $3,
               next_attempt_at = $4::timestamptz,
               last_error_code = $5,
               correlation_id = $6,
               version_no = version_no + 1
           WHERE lot_id = $7
             AND version_no = $8`,
          [
            input.requestedLotVersion,
            nextStatus,
            plan.nextAttempts,
            nextAttemptAt,
            errorCode,
            correlationId,
            input.lotId,
            existing.version_no
          ]
        );
        await client.query('COMMIT');
        return {
          recorded: true,
          attempts: plan.nextAttempts,
          exhausted: plan.exhausted,
          nextAttemptAt: plan.nextAttemptAt
        };
      }

      // Insert brand-new task row if the lot still exists.
      let lotVersion = input.requestedLotVersion;
      if (lotVersion === null) {
        const lotRes = await client.query<{ version_no: number }>(
          `SELECT version_no FROM inventory_lot WHERE lot_id = $1 LIMIT 1`,
          [input.lotId]
        );
        lotVersion = lotRes.rows[0]?.version_no ?? null;
      }

      if (lotVersion === null) {
        await client.query('COMMIT');
        return {
          recorded: false,
          attempts: 0,
          exhausted: false,
          nextAttemptAt: null
        };
      }

      const plan = computeRetryPlan(0, input.now, backoff);
      const nextStatus: ReminderTaskStatus = plan.exhausted ? 'DONE' : 'PENDING';
      const nextAttemptAt = plan.nextAttemptAt ?? input.now.toISOString();

      await client.query(
        `INSERT INTO reminder_task (
           lot_id,
           requested_lot_version,
           status,
           attempts,
           next_attempt_at,
           last_error_code,
           correlation_id,
           version_no
         ) VALUES (
           $1, $2, $3, $4, $5::timestamptz, $6, $7, 1
         )
         ON CONFLICT (lot_id) DO NOTHING`,
        [
          input.lotId,
          lotVersion,
          nextStatus,
          plan.nextAttempts,
          nextAttemptAt,
          errorCode,
          correlationId
        ]
      );

      await client.query('COMMIT');
      return {
        recorded: true,
        attempts: plan.nextAttempts,
        exhausted: plan.exhausted,
        nextAttemptAt: plan.nextAttemptAt
      };
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore secondary rollback failure
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async startRun(
    trigger: ReminderTriggerType,
    businessDate: BusinessDate,
    startedAt: Instant,
    correlationId: string
  ): Promise<Id> {
    const runId = randomUUID();
    const safeCorrelation = clampString(correlationId, MAX_CORRELATION_LENGTH, runId);
    await this.pool.query(
      `INSERT INTO reminder_run (
         run_id,
         trigger_type,
         business_date,
         status,
         started_at,
         finished_at,
         scanned_count,
         notified_count,
         failed_count,
         correlation_id
       ) VALUES (
         $1, $2, $3::date, 'RUNNING', $4::timestamptz, NULL, 0, 0, 0, $5
       )`,
      [runId, trigger, businessDate, startedAt, safeCorrelation]
    );
    return runId;
  }

  async finishRun(runId: Id, summary: FinishReminderRunInput): Promise<RunSummary> {
    const res = await this.pool.query<ReminderRunRow>(
      `UPDATE reminder_run
       SET status = $1,
           finished_at = GREATEST(started_at, $2::timestamptz),
           scanned_count = $3,
           notified_count = $4,
           failed_count = $5
       WHERE run_id = $6
       RETURNING
         run_id,
         trigger_type,
         TO_CHAR(business_date, 'YYYY-MM-DD') AS business_date,
         status,
         started_at,
         finished_at,
         scanned_count,
         notified_count,
         failed_count,
         correlation_id`,
      [
        summary.status,
        summary.finishedAt,
        summary.scannedCount,
        summary.notifiedCount,
        summary.failedCount,
        runId
      ]
    );
    const row = res.rows[0];
    if (!row) {
      throw new Error(`REMINDER_RUN ${runId} not found during finishRun.`);
    }
    return mapRunRow(row);
  }

  async abandonStaleRunningRuns(finishedAt: Instant): Promise<number> {
    const res = await this.pool.query(
      `UPDATE reminder_run
       SET status = CASE WHEN notified_count > 0 THEN 'PARTIAL' ELSE 'FAILED' END,
           finished_at = GREATEST(started_at, $1::timestamptz)
       WHERE status = 'RUNNING'`,
      [finishedAt]
    );
    return res.rowCount ?? 0;
  }

  async hasScheduledRunForDate(
    businessDate: BusinessDate,
    options?: { readonly includeRunning?: boolean }
  ): Promise<boolean> {
    const statuses =
      options?.includeRunning === false
        ? ['SUCCEEDED', 'PARTIAL']
        : ['SUCCEEDED', 'PARTIAL', 'RUNNING'];
    const res = await this.pool.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM reminder_run
         WHERE trigger_type = 'SCHEDULED'
           AND business_date = $1::date
           AND status = ANY($2::text[])
       ) AS exists`,
      [businessDate, statuses]
    );
    return res.rows[0]?.exists === true;
  }

  async hasMissedWindowAudit(
    tx: TxContext,
    lotId: Id,
    expiryDate: BusinessDate
  ): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM audit_event
         WHERE action_code = 'EXPIRY_REMINDER_WINDOW_MISSED'
           AND target_type = 'INVENTORY_LOT'
           AND target_id = $1
           AND safe_details LIKE $2
       ) AS exists`,
      [lotId, `%"expiryDate":"${expiryDate}"%`]
    );
    return res.rows[0]?.exists === true;
  }

  // ---------------------------------------------------------------------------
  // H4 ReminderRunReader (read-only operational metrics for MonitoringService)
  // ---------------------------------------------------------------------------

  async readRuns(from: Instant, to: Instant, page: PageQuery): Promise<RunStats> {
    try {
      const capturedAt = this.clock.nowInstant();
      const offset = (page.page - 1) * page.pageSize;

      const [countRes, rowsRes, pendingRes, lastCollectedRes] = await Promise.all([
        this.pool.query<{ total: string }>(
          `SELECT COUNT(*)::text AS total
           FROM reminder_run
           WHERE started_at >= $1::timestamptz
             AND started_at < $2::timestamptz`,
          [from, to]
        ),
        this.pool.query<ReminderRunRow>(
          `SELECT
             run_id,
             trigger_type,
             TO_CHAR(business_date, 'YYYY-MM-DD') AS business_date,
             status,
             started_at,
             finished_at,
             scanned_count,
             notified_count,
             failed_count,
             correlation_id
           FROM reminder_run
           WHERE started_at >= $1::timestamptz
             AND started_at < $2::timestamptz
           ORDER BY started_at DESC, run_id ASC
           LIMIT $3 OFFSET $4`,
          [from, to, page.pageSize, offset]
        ),
        this.pool.query<{ pending_count: string }>(
          `SELECT COUNT(*)::text AS pending_count
           FROM reminder_task
           WHERE status = 'PENDING'`
        ),
        this.pool.query<{ last_collected_at: Date | null }>(
          `SELECT MAX(COALESCE(finished_at, started_at)) AS last_collected_at
           FROM reminder_run`
        )
      ]);

      const total = Number(countRes.rows[0]?.total ?? '0');
      const pendingTaskCount = Number(pendingRes.rows[0]?.pending_count ?? '0');
      const lastCollectedDate = lastCollectedRes.rows[0]?.last_collected_at ?? null;
      const lastCollectedAt = lastCollectedDate ? lastCollectedDate.toISOString() : null;

      if (lastCollectedAt !== null) {
        this.lastKnownCollectedAt = lastCollectedAt;
      }

      const items = rowsRes.rows.map(mapRunRow);
      return {
        status: total === 0 ? 'EMPTY' : 'AVAILABLE',
        lastCollectedAt,
        runs: {
          items,
          page: page.page,
          pageSize: page.pageSize,
          total,
          capturedAt
        },
        pendingTaskCount
      };
    } catch {
      // H4: missing/unreachable telemetry source MUST report MISSING + null metrics, never fake 0
      return {
        status: 'MISSING',
        lastCollectedAt: this.lastKnownCollectedAt,
        runs: null,
        pendingTaskCount: null
      };
    }
  }
}

export class PostgresExpiryNotificationWriter implements ExpiryNotificationWriter {
  async findReminder(
    tx: TxContext,
    lotId: Id,
    expiryDate: BusinessDate
  ): Promise<Id | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ notification_id: string }>(
      `SELECT notification_id
       FROM expiry_reminder
       WHERE lot_id = $1
         AND expiry_date = $2::date
       LIMIT 1`,
      [lotId, expiryDate]
    );
    return res.rows[0]?.notification_id ?? null;
  }

  async insertExpiry(tx: TxContext, input: InsertExpiryNotificationInput): Promise<Id> {
    if (input.recipientIds.length === 0) {
      throw new Error('insertExpiry requires at least one active recipient.');
    }

    const client = getPgClient(tx);
    const notificationId = randomUUID();

    await client.query(
      `INSERT INTO notification (
         notification_id,
         notification_type,
         title,
         body,
         invitation_id,
         item_id,
         item_version,
         created_at
       ) VALUES (
         $1, 'EXPIRY', $2, $3, NULL, NULL, NULL, $4::timestamptz
       )`,
      [notificationId, input.title, input.body, input.createdAt]
    );

    try {
      await client.query(
        `INSERT INTO expiry_reminder (
           notification_id,
           lot_id,
           expiry_date
         ) VALUES (
           $1, $2, $3::date
         )`,
        [notificationId, input.lotId, input.expiryDate]
      );
    } catch (error) {
      rethrowMappedUniqueViolation(error, ['EXPIRY_REMINDER_DEDUP']);
    }

    const uniqueRecipients = [...new Set(input.recipientIds)].sort();
    for (const accountId of uniqueRecipients) {
      await client.query(
        `INSERT INTO notification_recipient (
           notification_id,
           account_id,
           delivered_at,
           read_at
         ) VALUES (
           $1, $2, $3::timestamptz, NULL
         )`,
        [notificationId, accountId, input.createdAt]
      );
    }

    return notificationId;
  }
}
