import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Clock, Id, Instant, Page, PageQuery, Version } from '../../contracts/common.js';
import type {
  AlertActionView,
  AlertAffectedProjection,
  AlertDetail,
  AlertRecord,
  AlertSeverity,
  AlertStatus,
  AlertSummary,
  InsertAlertActionInput,
  MetricSample,
  MetricSamplesResult,
  MonitoringFilter,
  MonitoringRepository,
  SampleOutcome
} from '../../contracts/monitoring.js';
import type { TxContext } from '../../contracts/tx.js';
import { getPgClient } from './pg-tx-manager.js';

interface SampleRow {
  response_ms: number;
  outcome: SampleOutcome;
  observed_at: Date;
}

interface AlertRow {
  alert_id: string;
  subsystem: string;
  severity: AlertSeverity;
  summary: string;
  status: AlertStatus;
  correlation_id: string;
  occurred_at: Date;
  version_no: number;
}

interface AlertActionRow {
  action_id: string;
  note: string;
  verification_evidence: string | null;
  created_at: Date;
}

function resolveQueryable(pool: Pool, tx?: TxContext): Pool | PoolClient {
  return tx ? getPgClient(tx) : pool;
}

function mapAlertSummary(row: AlertRow): AlertSummary {
  return {
    alertId: row.alert_id,
    subsystem: row.subsystem,
    severity: row.severity,
    summary: row.summary,
    status: row.status,
    version: row.version_no,
    occurredAt: row.occurred_at.toISOString()
  };
}

function mapAlertRecord(row: AlertRow): AlertRecord {
  return {
    ...mapAlertSummary(row),
    correlationId: row.correlation_id
  };
}

function mapActionView(row: AlertActionRow): AlertActionView {
  return {
    actionId: row.action_id,
    note: row.note,
    verificationEvidence: row.verification_evidence,
    createdAt: row.created_at.toISOString()
  };
}

export class PostgresMonitoringRepository implements MonitoringRepository {
  private lastKnownSampleCollectedAt: Instant | null = null;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock
  ) {}

  async readSamples(from: Instant, to: Instant): Promise<MetricSamplesResult> {
    try {
      const [rowsRes, lastRes] = await Promise.all([
        this.pool.query<SampleRow>(
          `SELECT response_ms, outcome, observed_at
           FROM operation_sample
           WHERE observed_at >= $1::timestamptz
             AND observed_at < $2::timestamptz`,
          [from, to]
        ),
        this.pool.query<{ last_observed_at: Date | null }>(
          `SELECT MAX(observed_at) AS last_observed_at
           FROM operation_sample`
        )
      ]);

      const lastDate = lastRes.rows[0]?.last_observed_at ?? null;
      const lastCollectedAt = lastDate ? lastDate.toISOString() : null;
      if (lastCollectedAt !== null) {
        this.lastKnownSampleCollectedAt = lastCollectedAt;
      }

      const samples: MetricSample[] = rowsRes.rows.map((row) => ({
        responseMs: row.response_ms,
        outcome: row.outcome,
        observedAt: row.observed_at.toISOString()
      }));

      return {
        status: 'OK',
        samples,
        lastCollectedAt
      };
    } catch {
      return {
        status: 'MISSING',
        samples: [],
        lastCollectedAt: this.lastKnownSampleCollectedAt
      };
    }
  }

  async findAlerts(filter: MonitoringFilter, page: PageQuery): Promise<Page<AlertSummary> | null> {
    try {
      const capturedAt = this.clock.nowInstant();
      const offset = (page.page - 1) * page.pageSize;

      const params: unknown[] = [filter.from, filter.to];
      const conditions: string[] = [
        'occurred_at >= $1::timestamptz',
        'occurred_at < $2::timestamptz'
      ];

      if (filter.severity) {
        params.push(filter.severity);
        conditions.push(`severity = $${params.length}`);
      }
      if (filter.subsystem) {
        params.push(filter.subsystem);
        conditions.push(`subsystem = $${params.length}`);
      }

      const whereClause = conditions.join(' AND ');

      const countRes = await this.pool.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM system_alert
         WHERE ${whereClause}`,
        params
      );
      const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

      const rowsRes = await this.pool.query<AlertRow>(
        `SELECT
           alert_id,
           subsystem,
           severity,
           summary,
           status,
           correlation_id,
           occurred_at,
           version_no
         FROM system_alert
         WHERE ${whereClause}
         ORDER BY occurred_at DESC, alert_id ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, page.pageSize, offset]
      );

      return {
        items: rowsRes.rows.map(mapAlertSummary),
        page: page.page,
        pageSize: page.pageSize,
        total,
        capturedAt
      };
    } catch {
      return null;
    }
  }

  async getAlertDetail(alertId: Id, tx?: TxContext): Promise<AlertDetail | null> {
    const db = resolveQueryable(this.pool, tx);
    const alertRes = await db.query<AlertRow>(
      `SELECT
         alert_id,
         subsystem,
         severity,
         summary,
         status,
         correlation_id,
         occurred_at,
         version_no
       FROM system_alert
       WHERE alert_id = $1`,
      [alertId]
    );
    const alertRow = alertRes.rows[0];
    if (!alertRow) {
      return null;
    }

    const actionsRes = await db.query<AlertActionRow>(
      `SELECT action_id, note, verification_evidence, created_at
       FROM alert_action
       WHERE alert_id = $1
       ORDER BY created_at ASC, action_id ASC`,
      [alertId]
    );

    const affected = await this.loadSafeAffectedProjection(db, alertRow);

    return {
      alert: mapAlertSummary(alertRow),
      actions: actionsRes.rows.map(mapActionView),
      affected
    };
  }

  async lockAlert(tx: TxContext, alertId: Id): Promise<AlertRecord | null> {
    const client = getPgClient(tx);
    const res = await client.query<AlertRow>(
      `SELECT
         alert_id,
         subsystem,
         severity,
         summary,
         status,
         correlation_id,
         occurred_at,
         version_no
       FROM system_alert
       WHERE alert_id = $1
       FOR UPDATE`,
      [alertId]
    );
    const row = res.rows[0];
    return row ? mapAlertRecord(row) : null;
  }

  async updateStatus(
    tx: TxContext,
    alertId: Id,
    nextStatus: AlertStatus,
    expectedVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query(
      `UPDATE system_alert
       SET status = $1,
           version_no = version_no + 1
       WHERE alert_id = $2
         AND version_no = $3`,
      [nextStatus, alertId, expectedVersion]
    );
    return (res.rowCount ?? 0) === 1;
  }

  async insertAction(tx: TxContext, action: InsertAlertActionInput): Promise<Id> {
    const client = getPgClient(tx);
    const actionId = randomUUID();
    await client.query(
      `INSERT INTO alert_action (
         action_id,
         alert_id,
         actor_id,
         note,
         verification_evidence,
         created_at
       ) VALUES ($1, $2, $3, $4, $5, $6::timestamptz)`,
      [
        actionId,
        action.alertId,
        action.actorId,
        action.note,
        action.verificationEvidence,
        action.createdAt
      ]
    );
    return actionId;
  }

  /**
   * Safe operational impact projection for O02/O03 (SQ-16a):
   * Reads only reminder_run/reminder_task counts linked by correlation_id;
   * NEVER accesses inventory lots, user profiles, or shopping data.
   */
  private async loadSafeAffectedProjection(
    db: Pool | PoolClient,
    alert: AlertRow
  ): Promise<AlertAffectedProjection> {
    if (alert.subsystem !== 'REMINDER') {
      return {
        runId: null,
        lotCount: null,
        retryStatus: null
      };
    }

    try {
      const runRes = await db.query<{
        run_id: string;
        failed_count: number;
        status: string;
      }>(
        `SELECT run_id, failed_count, status
         FROM reminder_run
         WHERE correlation_id = $1
         ORDER BY started_at DESC
         LIMIT 1`,
        [alert.correlation_id]
      );
      const run = runRes.rows[0];
      if (!run) {
        return {
          runId: null,
          lotCount: null,
          retryStatus: null
        };
      }

      const pendingRes = await db.query<{ pending_count: number }>(
        `SELECT COUNT(*)::int AS pending_count
         FROM reminder_task
         WHERE status = 'PENDING'`
      );
      const pendingCount = pendingRes.rows[0]?.pending_count ?? 0;

      return {
        runId: run.run_id,
        lotCount: run.failed_count > 0 ? run.failed_count : pendingCount,
        retryStatus: pendingCount > 0 ? 'PENDING' : run.status
      };
    } catch {
      return {
        runId: null,
        lotCount: null,
        retryStatus: null
      };
    }
  }
}
