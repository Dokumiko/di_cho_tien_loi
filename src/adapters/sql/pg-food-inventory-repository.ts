import type { Pool, PoolClient } from 'pg';
import type {
  BusinessDate,
  Clock,
  DecimalString,
  Id,
  Instant,
  Page,
  PageQuery,
  ScopeAccess,
  Version
} from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  ChangeReceipt,
  ChangeReceiptLine,
  ChangeType,
  FoodInventoryRepository,
  InventoryReadRepository,
  InventorySnapshot,
  LockedLotRow,
  LotFilter,
  LotState,
  LotVersionExpectation,
  LotView,
  NewInventoryLotRecord,
  NewInventoryMovementRecord,
  NewStockChangeRecord,
  StoredStockChange,
  UpdateLotMetadataInput,
  UpsertReminderTaskInput
} from '../../contracts/inventory.js';
import type { TxContext } from '../../contracts/tx.js';
import { formatStandardQuantityDecimal } from '../../domain/inventory/lot.js';
import { formatCanonicalDecimal } from '../../domain/shared/decimal.js';
import { validateStockChangeMovements } from '../../domain/inventory/stock-change.js';
import { getPgClient } from './pg-tx-manager.js';
import { rethrowMappedUniqueViolation } from './pg-errors.js';
import { upsertPendingReminderTask } from './reminder-task-sql.js';
import { escapeLikePattern } from './sql-search-utils.js';

/**
 * PostgreSQL adapter implementing H2 `InventoryReadRepository` & `FoodInventoryRepository`
 * (TKCT-BT-1.0, CD-02, H2, SQ-06, SQ-07a, CSDL §5.3 & §6.1).
 *
 * - Read errors wrap into 503 `INVENTORY_SOURCE_UNAVAILABLE` (never fake `[]` or `0`).
 * - Write methods require a live `tx` owned by the caller service and never commit/rollback.
 */

type Queryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

interface StockChangeHeaderRow {
  change_id: string;
  scope_id: string;
  actor_id: string;
  change_type: ChangeType;
  idempotency_key: string;
  request_hash: string;
  reason_note: string | null;
  occurred_at: Date;
}

interface ChangeReceiptLineRow {
  change_id?: string;
  lot_id: string;
  item_id: string | null;
  quantity_delta: string;
  unit_id: string;
  lot_version_after: number;
}

interface LotStateQueryRow {
  lot_id: string;
  food_id: string | null;
  entered_name: string;
  category_at_entry_id: string;
  balance: string;
  unit_id: string;
  standard_balance: string | null;
  standard_unit_id: string | null;
  reporting_conversion_id: string;
  expiry_date: string;
  storage_location: string;
  version_no: number;
  lot_state: LotState;
  last_change_type: ChangeType | null;
  created_at: Date;
}

interface LockedLotDbRow {
  lot_id: string;
  scope_id: string;
  version_no: number;
  expiry_date: string;
  storage_location: string;
}

function resolveQueryable(pool: Pool, tx?: TxContext): Queryable {
  return tx ? getPgClient(tx) : pool;
}

function wrapInventoryReadError(error: unknown): never {
  if (error instanceof AppError) {
    throw error;
  }
  throw AppError.serviceUnavailable(
    'INVENTORY_SOURCE_UNAVAILABLE',
    'Không thể đọc dữ liệu kho hiện tại.'
  );
}

function mapLotRow(row: LotStateQueryRow): LotView {
  return {
    lotId: row.lot_id,
    foodId: row.food_id,
    enteredName: row.entered_name,
    categoryId: row.category_at_entry_id,
    quantity: formatCanonicalDecimal(row.balance),
    unitId: row.unit_id,
    standardQuantity: formatStandardQuantityDecimal(row.standard_balance),
    standardUnitId: row.standard_unit_id,
    conversionId: row.reporting_conversion_id,
    expiryDate: row.expiry_date,
    storageLocation: row.storage_location,
    version: row.version_no,
    state: row.lot_state,
    lastChangeType: row.last_change_type ?? 'MANUAL_IN',
    createdAt: row.created_at.toISOString()
  };
}

/**
 * Derived lot query on top of `v_lot_balance` with explicit `$1::date` businessDate
 * (mirrors `v_lot_state` CASE semantics exactly while honoring injected `Clock`).
 */
const LOT_PROJECTION_CTE = `
  WITH lot_state_rows AS (
    SELECT
      vb.lot_id,
      vb.scope_id,
      vb.food_id,
      vb.entered_name,
      sf.name AS standard_food_name,
      vb.category_at_entry_id,
      vb.reporting_conversion_id,
      vb.unit_id,
      vb.standard_unit_id,
      TO_CHAR(vb.expiry_date, 'YYYY-MM-DD') AS expiry_date,
      vb.expiry_date AS expiry_date_raw,
      vb.storage_location,
      vb.created_at,
      vb.version_no,
      vb.balance::text AS balance,
      vb.standard_balance::text AS standard_balance,
      lm.change_type AS last_change_type,
      CASE
        WHEN vb.balance > 0 AND (vb.expiry_date - $1::date) > 3 THEN 'VALID'
        WHEN vb.balance > 0 AND (vb.expiry_date - $1::date) BETWEEN 0 AND 3 THEN 'EXPIRING'
        WHEN vb.balance > 0 AND (vb.expiry_date - $1::date) < 0 THEN 'EXPIRED'
        WHEN vb.balance = 0 AND lm.change_type = 'USE' THEN 'USED_UP'
        WHEN vb.balance = 0 AND (
          lm.change_type IN ('EXPIRED_DISCARD', 'OTHER_DISCARD')
          OR (lm.change_type = 'CORRECTION' AND lm.quantity_delta < 0)
        ) THEN 'DISCARDED'
        ELSE 'DISCARDED'
      END AS lot_state
    FROM v_lot_balance vb
    LEFT JOIN standard_food sf ON sf.food_id = vb.food_id
    LEFT JOIN LATERAL (
      SELECT
        im.lot_version_after,
        im.quantity_delta,
        sc.change_type
      FROM inventory_movement im
      JOIN stock_change sc ON sc.change_id = im.change_id
      WHERE im.lot_id = vb.lot_id
      ORDER BY im.lot_version_after DESC
      LIMIT 1
    ) lm ON TRUE
    WHERE vb.scope_id = $2
  )
`;

function buildLotFilterClauses(
  filter: LotFilter | undefined,
  params: unknown[]
): string[] {
  const clauses: string[] = [];
  if (!filter) {
    return clauses;
  }

  if (filter.q !== undefined && filter.q.trim().length > 0) {
    const pattern = `%${escapeLikePattern(filter.q.trim())}%`;
    params.push(pattern);
    const idx = params.length;
    clauses.push(
      `(dctl_unaccent_lower(lsr.entered_name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\' OR (lsr.standard_food_name IS NOT NULL AND dctl_unaccent_lower(lsr.standard_food_name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\'))`
    );
  }

  if (filter.categoryId !== undefined) {
    params.push(filter.categoryId);
    clauses.push(`lsr.category_at_entry_id = $${params.length}`);
  }

  if (filter.location !== undefined && filter.location.trim().length > 0) {
    const pattern = `%${escapeLikePattern(filter.location.trim())}%`;
    params.push(pattern);
    clauses.push(
      `dctl_unaccent_lower(lsr.storage_location) LIKE dctl_unaccent_lower($${params.length}) ESCAPE '\\'`
    );
  }

  if (filter.state !== undefined) {
    params.push(filter.state);
    clauses.push(`lsr.lot_state = $${params.length}`);
  }

  if (filter.expiryFrom !== undefined) {
    params.push(filter.expiryFrom);
    clauses.push(`lsr.expiry_date_raw >= $${params.length}::date`);
  }

  if (filter.expiryTo !== undefined) {
    params.push(filter.expiryTo);
    clauses.push(`lsr.expiry_date_raw <= $${params.length}::date`);
  }

  if (filter.foodIds !== undefined) {
    if (filter.foodIds.length === 0) {
      clauses.push('FALSE');
    } else {
      params.push([...filter.foodIds]);
      clauses.push(`lsr.food_id = ANY($${params.length}::uuid[])`);
    }
  }

  if (filter.lotIds !== undefined) {
    if (filter.lotIds.length === 0) {
      clauses.push('FALSE');
    } else {
      params.push([...filter.lotIds]);
      clauses.push(`lsr.lot_id = ANY($${params.length}::uuid[])`);
    }
  }

  return clauses;
}

export class PostgresFoodInventoryRepository
  implements FoodInventoryRepository, InventoryReadRepository
{
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock
  ) {}

  // ---------------------------------------------------------------------------
  // InventoryReadRepository (H2 — Read-only)
  // ---------------------------------------------------------------------------

  async snapshot(
    access: ScopeAccess,
    filter?: LotFilter,
    tx?: TxContext
  ): Promise<InventorySnapshot> {
    try {
      const capturedAt = this.clock.nowInstant();
      const businessDate: BusinessDate = this.clock.todayBusinessDate();

      if (tx) {
        return await this.readSnapshotWithClient(
          getPgClient(tx),
          access.scopeId,
          businessDate,
          capturedAt,
          filter
        );
      }

      // Consistent read snapshot without holding write locks
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const result = await this.readSnapshotWithClient(
          client,
          access.scopeId,
          businessDate,
          capturedAt,
          filter
        );
        await client.query('COMMIT');
        return result;
      } catch (innerErr) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // ignore rollback error
        }
        throw innerErr;
      } finally {
        client.release();
      }
    } catch (error) {
      wrapInventoryReadError(error);
    }
  }

  private async readSnapshotWithClient(
    db: Queryable,
    scopeId: Id,
    businessDate: BusinessDate,
    capturedAt: Instant,
    filter?: LotFilter
  ): Promise<InventorySnapshot> {
    const scopeRes = await db.query<{ inventory_version: number }>(
      `SELECT inventory_version
       FROM data_scope
       WHERE scope_id = $1`,
      [scopeId]
    );
    const scopeRow = scopeRes.rows[0];
    if (!scopeRow) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }

    const params: unknown[] = [businessDate, scopeId];
    const clauses = buildLotFilterClauses(filter, params);
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

    const lotsRes = await db.query<LotStateQueryRow>(
      `${LOT_PROJECTION_CTE}
       SELECT
         lsr.lot_id,
         lsr.food_id,
         lsr.entered_name,
         lsr.category_at_entry_id,
         lsr.balance,
         lsr.unit_id,
         lsr.standard_balance,
         lsr.standard_unit_id,
         lsr.reporting_conversion_id,
         lsr.expiry_date,
         lsr.storage_location,
         lsr.version_no,
         lsr.lot_state,
         lsr.last_change_type,
         lsr.created_at
       FROM lot_state_rows lsr
       ${whereClause}
       ORDER BY lsr.expiry_date_raw ASC, lsr.created_at ASC, lsr.lot_id ASC`,
      params
    );

    return {
      scopeId,
      inventoryVersion: scopeRow.inventory_version,
      businessDate,
      capturedAt,
      lots: lotsRes.rows.map(mapLotRow)
    };
  }

  async listLots(
    access: ScopeAccess,
    filter: LotFilter,
    page: PageQuery,
    tx?: TxContext
  ): Promise<Page<LotView>> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const capturedAt = this.clock.nowInstant();
      const businessDate = this.clock.todayBusinessDate();
      const offset = (page.page - 1) * page.pageSize;

      const params: unknown[] = [businessDate, access.scopeId];
      const clauses = buildLotFilterClauses(filter, params);
      const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';

      const countRes = await db.query<{ total: string }>(
        `${LOT_PROJECTION_CTE}
         SELECT COUNT(*)::text AS total
         FROM lot_state_rows lsr
         ${whereClause}`,
        params
      );
      const total = Number(countRes.rows[0]?.total ?? '0');

      const dataParams = [...params, page.pageSize, offset];
      const limitIdx = params.length + 1;
      const offsetIdx = params.length + 2;

      const rowsRes = await db.query<LotStateQueryRow>(
        `${LOT_PROJECTION_CTE}
         SELECT
           lsr.lot_id,
           lsr.food_id,
           lsr.entered_name,
           lsr.category_at_entry_id,
           lsr.balance,
           lsr.unit_id,
           lsr.standard_balance,
           lsr.standard_unit_id,
           lsr.reporting_conversion_id,
           lsr.expiry_date,
           lsr.storage_location,
           lsr.version_no,
           lsr.lot_state,
           lsr.last_change_type,
           lsr.created_at
         FROM lot_state_rows lsr
         ${whereClause}
         ORDER BY lsr.expiry_date_raw ASC, lsr.created_at ASC, lsr.lot_id ASC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        dataParams
      );

      return {
        items: rowsRes.rows.map(mapLotRow),
        page: page.page,
        pageSize: page.pageSize,
        total,
        capturedAt
      };
    } catch (error) {
      wrapInventoryReadError(error);
    }
  }

  async getLot(
    access: ScopeAccess,
    lotId: Id,
    tx?: TxContext
  ): Promise<LotView | null> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const businessDate = this.clock.todayBusinessDate();

      const res = await db.query<LotStateQueryRow>(
        `${LOT_PROJECTION_CTE}
         SELECT
           lsr.lot_id,
           lsr.food_id,
           lsr.entered_name,
           lsr.category_at_entry_id,
           lsr.balance,
           lsr.unit_id,
           lsr.standard_balance,
           lsr.standard_unit_id,
           lsr.reporting_conversion_id,
           lsr.expiry_date,
           lsr.storage_location,
           lsr.version_no,
           lsr.lot_state,
           lsr.last_change_type,
           lsr.created_at
         FROM lot_state_rows lsr
         WHERE lsr.lot_id = $3
         LIMIT 1`,
        [businessDate, access.scopeId, lotId]
      );

      const row = res.rows[0];
      return row ? mapLotRow(row) : null;
    } catch (error) {
      wrapInventoryReadError(error);
    }
  }

  async balances(
    tx: TxContext,
    access: ScopeAccess,
    lotIds: readonly Id[]
  ): Promise<readonly LotView[]> {
    try {
      if (lotIds.length === 0) {
        return [];
      }
      const db = getPgClient(tx);
      const businessDate = this.clock.todayBusinessDate();

      const res = await db.query<LotStateQueryRow>(
        `${LOT_PROJECTION_CTE}
         SELECT
           lsr.lot_id,
           lsr.food_id,
           lsr.entered_name,
           lsr.category_at_entry_id,
           lsr.balance,
           lsr.unit_id,
           lsr.standard_balance,
           lsr.standard_unit_id,
           lsr.reporting_conversion_id,
           lsr.expiry_date,
           lsr.storage_location,
           lsr.version_no,
           lsr.lot_state,
           lsr.last_change_type,
           lsr.created_at
         FROM lot_state_rows lsr
         WHERE lsr.lot_id = ANY($3::uuid[])
         ORDER BY lsr.lot_id ASC`,
        [businessDate, access.scopeId, [...lotIds]]
      );

      return res.rows.map(mapLotRow);
    } catch (error) {
      wrapInventoryReadError(error);
    }
  }

  async getChange(
    access: ScopeAccess,
    changeId: Id,
    tx?: TxContext
  ): Promise<ChangeReceipt | null> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const headerRes = await db.query<StockChangeHeaderRow>(
        `SELECT
           sc.change_id,
           sc.scope_id,
           sc.actor_id,
           sc.change_type,
           sc.idempotency_key,
           sc.request_hash,
           sc.reason_note,
           sc.occurred_at
         FROM stock_change sc
         WHERE sc.change_id = $1
           AND sc.scope_id = $2
         LIMIT 1`,
        [changeId, access.scopeId]
      );

      const header = headerRes.rows[0];
      if (!header) {
        return null;
      }

      const lines = await this.loadReceiptLines(db, [header.change_id]);
      return {
        changeId: header.change_id,
        scopeId: header.scope_id,
        type: header.change_type,
        committedAt: header.occurred_at.toISOString(),
        lines: lines.get(header.change_id) ?? []
      };
    } catch (error) {
      wrapInventoryReadError(error);
    }
  }

  async listLotChanges(
    access: ScopeAccess,
    lotId: Id,
    page: PageQuery,
    tx?: TxContext
  ): Promise<Page<ChangeReceipt>> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const capturedAt = this.clock.nowInstant();
      const offset = (page.page - 1) * page.pageSize;

      const countRes = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM inventory_movement m
         JOIN stock_change sc ON sc.change_id = m.change_id
         JOIN inventory_lot l ON l.lot_id = m.lot_id
         WHERE m.lot_id = $1
           AND l.scope_id = $2
           AND sc.scope_id = $2`,
        [lotId, access.scopeId]
      );
      const total = Number(countRes.rows[0]?.total ?? '0');

      if (total === 0) {
        return {
          items: [],
          page: page.page,
          pageSize: page.pageSize,
          total: 0,
          capturedAt
        };
      }

      const headersRes = await db.query<{
        change_id: string;
        scope_id: string;
        change_type: ChangeType;
        occurred_at: Date;
      }>(
        `SELECT
           sc.change_id,
           sc.scope_id,
           sc.change_type,
           sc.occurred_at
         FROM inventory_movement m
         JOIN stock_change sc ON sc.change_id = m.change_id
         JOIN inventory_lot l ON l.lot_id = m.lot_id
         WHERE m.lot_id = $1
           AND l.scope_id = $2
           AND sc.scope_id = $2
         ORDER BY m.lot_version_after DESC, sc.change_id ASC
         LIMIT $3 OFFSET $4`,
        [lotId, access.scopeId, page.pageSize, offset]
      );

      const changeIds = headersRes.rows.map((r) => r.change_id);
      const linesByChange = await this.loadReceiptLines(db, changeIds);

      const items: ChangeReceipt[] = headersRes.rows.map((row) => ({
        changeId: row.change_id,
        scopeId: row.scope_id,
        type: row.change_type,
        committedAt: row.occurred_at.toISOString(),
        lines: linesByChange.get(row.change_id) ?? []
      }));

      return {
        items,
        page: page.page,
        pageSize: page.pageSize,
        total,
        capturedAt
      };
    } catch (error) {
      wrapInventoryReadError(error);
    }
  }

  private async loadReceiptLines(
    db: Queryable,
    changeIds: readonly Id[]
  ): Promise<Map<Id, ChangeReceiptLine[]>> {
    const map = new Map<Id, ChangeReceiptLine[]>();
    if (changeIds.length === 0) {
      return map;
    }

    const linesRes = await db.query<ChangeReceiptLineRow>(
      `SELECT
         m.change_id,
         m.lot_id,
         pl.item_id,
         m.quantity_delta::text AS quantity_delta,
         uc.from_unit_id AS unit_id,
         m.lot_version_after
       FROM inventory_movement m
       JOIN inventory_lot l ON l.lot_id = m.lot_id
       JOIN unit_conversion uc ON uc.conversion_id = l.reporting_conversion_id
       LEFT JOIN purchase_line pl
         ON pl.change_id = m.change_id
        AND pl.lot_id = m.lot_id
       WHERE m.change_id = ANY($1::uuid[])
       ORDER BY m.change_id ASC, m.lot_id ASC`,
      [[...changeIds]]
    );

    for (const row of linesRes.rows) {
      const cid = row.change_id!;
      let list = map.get(cid);
      if (!list) {
        list = [];
        map.set(cid, list);
      }
      list.push({
        lotId: row.lot_id,
        itemId: row.item_id,
        quantityDelta: row.quantity_delta,
        unitId: row.unit_id,
        lotVersionAfter: row.lot_version_after
      });
    }

    return map;
  }

  // ---------------------------------------------------------------------------
  // FoodInventoryRepository (H2 — Write-side)
  // ---------------------------------------------------------------------------

  async lockScope(tx: TxContext, scopeId: Id): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ inventory_version: number }>(
      `SELECT inventory_version
       FROM data_scope
       WHERE scope_id = $1
       FOR UPDATE`,
      [scopeId]
    );
    return res.rows[0]?.inventory_version ?? null;
  }

  async lockLots(
    tx: TxContext,
    scopeId: Id,
    lotIds: readonly Id[]
  ): Promise<readonly LockedLotRow[]> {
    if (lotIds.length === 0) {
      return [];
    }
    const sortedUnique = [...new Set(lotIds)].sort();
    const client = getPgClient(tx);
    const res = await client.query<LockedLotDbRow>(
      `SELECT
         lot_id,
         scope_id,
         version_no,
         TO_CHAR(expiry_date, 'YYYY-MM-DD') AS expiry_date,
         storage_location
       FROM inventory_lot
       WHERE scope_id = $1
         AND lot_id = ANY($2::uuid[])
       ORDER BY lot_id ASC
       FOR UPDATE`,
      [scopeId, sortedUnique]
    );

    return res.rows.map((row) => ({
      lotId: row.lot_id,
      scopeId: row.scope_id,
      version: row.version_no,
      expiryDate: row.expiry_date,
      storageLocation: row.storage_location
    }));
  }

  async bumpLotVersions(
    tx: TxContext,
    scopeId: Id,
    expectations: readonly LotVersionExpectation[]
  ): Promise<ReadonlyMap<Id, Version>> {
    const sorted = [...expectations].sort((a, b) =>
      a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0
    );
    const client = getPgClient(tx);
    const updated = new Map<Id, Version>();

    for (const item of sorted) {
      const res = await client.query<{ version_no: number }>(
        `UPDATE inventory_lot
         SET version_no = version_no + 1
         WHERE lot_id = $1
           AND scope_id = $2
           AND version_no = $3
         RETURNING version_no`,
        [item.lotId, scopeId, item.expectedVersion]
      );
      const nextVersion = res.rows[0]?.version_no;
      if (nextVersion === undefined) {
        throw AppError.conflict(
          'VERSION_CONFLICT',
          'Kho đã thay đổi. Tải lại đề xuất trước khi xác nhận.'
        );
      }
      updated.set(item.lotId, nextVersion);
    }

    return updated;
  }

  async findChange(
    tx: TxContext,
    actorId: Id,
    idempotencyKey: string
  ): Promise<StoredStockChange | null> {
    const client = getPgClient(tx);
    const headerRes = await client.query<StockChangeHeaderRow>(
      `SELECT
         sc.change_id,
         sc.scope_id,
         sc.actor_id,
         sc.change_type,
         sc.idempotency_key,
         sc.request_hash,
         sc.reason_note,
         sc.occurred_at
       FROM stock_change sc
       WHERE sc.actor_id = $1
         AND sc.idempotency_key = $2
       LIMIT 1`,
      [actorId, idempotencyKey]
    );

    const header = headerRes.rows[0];
    if (!header) {
      return null;
    }

    const linesMap = await this.loadReceiptLines(client, [header.change_id]);
    const committedAt: Instant = header.occurred_at.toISOString();

    return {
      changeId: header.change_id,
      scopeId: header.scope_id,
      actorId: header.actor_id,
      type: header.change_type,
      idempotencyKey: header.idempotency_key,
      requestHash: header.request_hash,
      reasonNote: header.reason_note,
      occurredAt: committedAt,
      receipt: {
        changeId: header.change_id,
        scopeId: header.scope_id,
        type: header.change_type,
        committedAt,
        lines: linesMap.get(header.change_id) ?? []
      }
    };
  }

  async insertLot(tx: TxContext, lot: NewInventoryLotRecord): Promise<Version> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `INSERT INTO inventory_lot (
         lot_id,
         scope_id,
         food_id,
         entered_name,
         category_at_entry_id,
         reporting_conversion_id,
         expiry_date,
         storage_location,
         created_by,
         created_at,
         version_no
       ) VALUES (
         $1, $2, $3, $4, $5, $6, $7::date, $8, $9, $10::timestamptz, 1
       )
       RETURNING version_no`,
      [
        lot.lotId,
        lot.scopeId,
        lot.foodId,
        lot.enteredName,
        lot.categoryAtEntryId,
        lot.reportingConversionId,
        lot.expiryDate,
        lot.storageLocation,
        lot.createdBy,
        lot.createdAt
      ]
    );
    return res.rows[0]?.version_no ?? 1;
  }

  async updateMetadata(
    tx: TxContext,
    input: UpdateLotMetadataInput
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ version_no: number }>(
      `UPDATE inventory_lot
       SET expiry_date = $1::date,
           storage_location = $2,
           version_no = version_no + 1
       WHERE lot_id = $3
         AND scope_id = $4
         AND version_no = $5
       RETURNING version_no`,
      [
        input.expiryDate,
        input.storageLocation,
        input.lotId,
        input.scopeId,
        input.expectedVersion
      ]
    );
    return res.rows[0]?.version_no ?? null;
  }

  async appendChange(
    tx: TxContext,
    change: NewStockChangeRecord,
    movements: readonly NewInventoryMovementRecord[]
  ): Promise<readonly { readonly lotId: Id; readonly quantityDelta: DecimalString }[]> {
    validateStockChangeMovements(change.type, movements);

    const client = getPgClient(tx);

    // Defensive same-scope guard across all target lots (H2)
    const lotIds = movements.map((m) => m.lotId);
    const scopeCheckRes = await client.query<{ lot_id: string; scope_id: string }>(
      `SELECT lot_id, scope_id
       FROM inventory_lot
       WHERE lot_id = ANY($1::uuid[])`,
      [lotIds]
    );
    if (
      scopeCheckRes.rows.length !== lotIds.length ||
      scopeCheckRes.rows.some((row) => row.scope_id !== change.scopeId)
    ) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }

    try {
      await client.query(
        `INSERT INTO stock_change (
           change_id,
           scope_id,
           actor_id,
           change_type,
           idempotency_key,
           request_hash,
           reason_note,
           occurred_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8::timestamptz
         )`,
        [
          change.changeId,
          change.scopeId,
          change.actorId,
          change.type,
          change.key,
          change.requestHash,
          change.reasonNote,
          change.occurredAt
        ]
      );
    } catch (error) {
      rethrowMappedUniqueViolation(error, ['STOCK_CHANGE_IDEMPOTENCY']);
    }

    if (movements.length === 0) {
      return [];
    }

    const movRes = await client.query<{ lot_id: string; quantity_delta: string }>(
      `INSERT INTO inventory_movement (
         change_id,
         lot_id,
         quantity_delta,
         lot_version_after
       )
       SELECT $1::uuid, u.lot_id, u.quantity_delta, u.lot_version_after
       FROM UNNEST($2::uuid[], $3::numeric(18,6)[], $4::int[])
         AS u(lot_id, quantity_delta, lot_version_after)
       RETURNING lot_id, quantity_delta::text AS quantity_delta`,
      [
        change.changeId,
        movements.map((m) => m.lotId),
        movements.map((m) => m.quantityDelta),
        movements.map((m) => m.lotVersionAfter)
      ]
    );

    return movRes.rows.map((row) => ({
      lotId: row.lot_id,
      quantityDelta: row.quantity_delta
    }));
  }

  async bumpInventoryVersion(tx: TxContext, scopeId: Id): Promise<Version> {
    const client = getPgClient(tx);
    const res = await client.query<{ inventory_version: number }>(
      `UPDATE data_scope
       SET inventory_version = inventory_version + 1
       WHERE scope_id = $1
       RETURNING inventory_version`,
      [scopeId]
    );
    const nextVersion = res.rows[0]?.inventory_version;
    if (nextVersion === undefined) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }
    return nextVersion;
  }

  async upsertReminderTask(tx: TxContext, task: UpsertReminderTaskInput): Promise<void> {
    await upsertPendingReminderTask(getPgClient(tx), task);
  }
}
