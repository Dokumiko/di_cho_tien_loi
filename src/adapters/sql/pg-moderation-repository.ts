import type { Pool, PoolClient } from 'pg';
import type { Clock, Id, Page, PageQuery, Version } from '../../contracts/common.js';
import type { ModerationTargetType } from '../../contracts/content-flag.js';
import type {
  ModerationCaseRecord,
  ModerationCaseStatus,
  ModerationCaseView,
  ModerationDecisionUpdate,
  ModerationListFilter,
  ModerationRepository
} from '../../contracts/moderation.js';
import type { TxContext } from '../../contracts/tx.js';
import { acquireCatalogWriteLock } from './catalog-lock.js';
import { getPgClient } from './pg-tx-manager.js';

interface ModerationCaseRow {
  case_id: string;
  submitted_by: string;
  scope_id: string | null;
  target_type: ModerationTargetType;
  target_id: string;
  target_version: number;
  raw_value: string;
  status: ModerationCaseStatus;
  normalized_food_id: string | null;
  normalized_unit_id: string | null;
  normalized_rule_id: string | null;
  decision_reason: string | null;
  processed_by: string | null;
  processed_at: Date | null;
  created_at: Date;
  version_no: number;
}

function resolveQueryable(pool: Pool, tx?: TxContext): Pool | PoolClient {
  return tx ? getPgClient(tx) : pool;
}

function mapCaseRecord(row: ModerationCaseRow): ModerationCaseRecord {
  return {
    caseId: row.case_id,
    submittedBy: row.submitted_by,
    scopeId: row.scope_id,
    targetType: row.target_type,
    targetId: row.target_id,
    targetVersion: row.target_version,
    rawValue: row.raw_value,
    status: row.status,
    normalizedFoodId: row.normalized_food_id,
    normalizedUnitId: row.normalized_unit_id,
    normalizedRuleId: row.normalized_rule_id,
    decisionReason: row.decision_reason,
    processedBy: row.processed_by,
    processedAt: row.processed_at ? row.processed_at.toISOString() : null,
    submittedAt: row.created_at.toISOString(),
    version: row.version_no
  };
}

function mapCaseView(row: ModerationCaseRow): ModerationCaseView {
  return {
    caseId: row.case_id,
    targetType: row.target_type,
    rawValue: row.raw_value,
    status: row.status,
    submittedAt: row.created_at.toISOString(),
    version: row.version_no
  };
}

const CASE_SELECT_COLUMNS = `
  case_id,
  submitted_by,
  scope_id,
  target_type,
  target_id,
  target_version,
  raw_value,
  status,
  normalized_food_id,
  normalized_unit_id,
  normalized_rule_id,
  decision_reason,
  processed_by,
  processed_at,
  created_at,
  version_no
`;

export class PostgresModerationRepository implements ModerationRepository {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock
  ) {}

  async listCases(filter: ModerationListFilter, page: PageQuery): Promise<Page<ModerationCaseView>> {
    const capturedAt = this.clock.nowInstant();
    const offset = (page.page - 1) * page.pageSize;

    const params: unknown[] = [filter.status];
    const conditions: string[] = ['status = $1'];

    if (filter.targetType) {
      params.push(filter.targetType);
      conditions.push(`target_type = $${params.length}`);
    }
    if (filter.from) {
      params.push(filter.from);
      conditions.push(`created_at >= $${params.length}::timestamptz`);
    }
    if (filter.to) {
      params.push(filter.to);
      conditions.push(`created_at < $${params.length}::timestamptz`);
    }

    const whereClause = conditions.join(' AND ');

    const countRes = await this.pool.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total
       FROM moderation_case
       WHERE ${whereClause}`,
      params
    );
    const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

    const rowsRes = await this.pool.query<ModerationCaseRow>(
      `SELECT ${CASE_SELECT_COLUMNS}
       FROM moderation_case
       WHERE ${whereClause}
       ORDER BY created_at ASC, case_id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, page.pageSize, offset]
    );

    return {
      items: rowsRes.rows.map(mapCaseView),
      page: page.page,
      pageSize: page.pageSize,
      total,
      capturedAt
    };
  }

  async getCase(caseId: Id, tx?: TxContext): Promise<ModerationCaseRecord | null> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<ModerationCaseRow>(
      `SELECT ${CASE_SELECT_COLUMNS}
       FROM moderation_case
       WHERE case_id = $1`,
      [caseId]
    );
    const row = res.rows[0];
    return row ? mapCaseRecord(row) : null;
  }

  async acquireCatalogLock(tx: TxContext): Promise<void> {
    await acquireCatalogWriteLock(getPgClient(tx));
  }

  async lockScope(tx: TxContext, scopeId: Id): Promise<void> {
    const client = getPgClient(tx);
    await client.query(
      `SELECT scope_id
       FROM data_scope
       WHERE scope_id = $1
       FOR UPDATE`,
      [scopeId]
    );
  }

  async lockCase(tx: TxContext, caseId: Id): Promise<ModerationCaseRecord | null> {
    const client = getPgClient(tx);
    const res = await client.query<ModerationCaseRow>(
      `SELECT ${CASE_SELECT_COLUMNS}
       FROM moderation_case
       WHERE case_id = $1
       FOR UPDATE`,
      [caseId]
    );
    const row = res.rows[0];
    return row ? mapCaseRecord(row) : null;
  }

  async updateDecision(
    tx: TxContext,
    decision: ModerationDecisionUpdate,
    expectedVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    const res = await client.query(
      `UPDATE moderation_case
       SET status = $1,
           normalized_food_id = $2,
           normalized_unit_id = $3,
           normalized_rule_id = $4,
           decision_reason = $5,
           processed_by = $6,
           processed_at = $7::timestamptz,
           version_no = version_no + 1
       WHERE case_id = $8
         AND version_no = $9
         AND status = 'PENDING'`,
      [
        decision.status,
        decision.normalizedFoodId,
        decision.normalizedUnitId,
        decision.normalizedRuleId,
        decision.decisionReason,
        decision.processedBy,
        decision.processedAt,
        decision.caseId,
        expectedVersion
      ]
    );
    return (res.rowCount ?? 0) === 1;
  }
}
