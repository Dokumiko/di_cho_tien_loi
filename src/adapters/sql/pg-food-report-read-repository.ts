import type { Pool } from 'pg';
import type { BusinessDate, Instant, ScopeAccess } from '../../contracts/common.js';
import {
  ReportSourceQueryError,
  type FoodReportReadRepository,
  type NormalizedReportFilter,
  type RawMovementReportEntry,
  type RawOverdueLotEntry,
  type RawPurchaseReportEntry,
  type ReportRawRows
} from '../../contracts/reports.js';

/**
 * PostgreSQL read-only adapter for Food Reports (TKCT-BT-1.0, UC-13, SQ-13, CSDL §6.3).
 * - Uses category_at_entry_id & historical conversion revision of each line/lot.
 * - Separates confirmed purchases (PURCHASE_LINE), USE, EXPIRED_DISCARD, and other movements.
 * - Reads overdue still-in-stock lots from V_LOT_BALANCE at current asOf businessDate.
 * - Wraps any query failure into ReportSourceQueryError (QUERY_FAILED -> 503 REPORT_SOURCE_UNAVAILABLE).
 */

interface PurchaseRowDb {
  occurred_at: Date | string;
  food_id: string | null;
  display_name: string;
  category_id: string;
  from_unit_id: string;
  standard_unit_id: string | null;
  quantity: string;
  factor: string | null;
}

interface MovementRowDb {
  change_type: 'USE' | 'EXPIRED_DISCARD' | 'MANUAL_IN' | 'OTHER_DISCARD' | 'CORRECTION';
  occurred_at: Date | string;
  food_id: string | null;
  display_name: string;
  category_id: string;
  from_unit_id: string;
  standard_unit_id: string | null;
  quantity_delta: string;
  factor: string | null;
}

interface OverdueLotRowDb {
  lot_id: string;
  food_id: string | null;
  category_id: string;
  expiry_date: string;
  from_unit_id: string;
  standard_unit_id: string | null;
  balance: string;
  factor: string | null;
}

function toIsoString(value: Date | string): Instant {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export class PostgresFoodReportReadRepository implements FoodReportReadRepository {
  constructor(private readonly pool: Pool) {}

  async read(
    access: ScopeAccess,
    filter: NormalizedReportFilter,
    _asOf: Instant,
    asOfBusinessDate: BusinessDate
  ): Promise<ReportRawRows> {
    const rt = filter.reportType;
    const needPurchases = rt === 'ALL' || rt === 'PURCHASED';
    const needMovements = rt === 'ALL' || rt === 'USED' || rt === 'EXPIRED_DISCARD';
    const needOverdue = rt === 'ALL' || rt === 'OVERDUE';

    const client = await this.pool.connect().catch((err) => {
      throw new ReportSourceQueryError('Failed to acquire DB connection for food report.', err);
    });

    try {
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

      let purchases: RawPurchaseReportEntry[] = [];
      if (needPurchases) {
        const res = await client.query<PurchaseRowDb>(
          `
          SELECT
            sc.occurred_at,
            si.food_id,
            COALESCE(sf.name, si.entered_name) AS display_name,
            l.category_at_entry_id AS category_id,
            uc.from_unit_id,
            uc.to_unit_id AS standard_unit_id,
            si.quantity::TEXT AS quantity,
            uc.factor::TEXT AS factor
          FROM purchase_transaction pt
          JOIN stock_change sc ON sc.change_id = pt.change_id
          JOIN purchase_line pl ON pl.change_id = pt.change_id
          JOIN shopping_item si ON si.item_id = pl.item_id
          JOIN inventory_lot l ON l.lot_id = pl.lot_id
          JOIN unit_conversion uc ON uc.conversion_id = si.conversion_id
          LEFT JOIN standard_food sf ON sf.food_id = si.food_id
          WHERE sc.scope_id = $1
            AND sc.change_type = 'PURCHASE_IN'
            AND sc.occurred_at >= $2
            AND sc.occurred_at < $3
            AND ($4::UUID IS NULL OR l.category_at_entry_id = $4)
          `,
          [access.scopeId, filter.fromUtc, filter.toUtcExclusive, filter.categoryId]
        );
        purchases = res.rows.map((r) => ({
          occurredAt: toIsoString(r.occurred_at),
          foodId: r.food_id,
          name: r.display_name,
          categoryId: r.category_id,
          fromUnitId: r.from_unit_id,
          standardUnitId: r.standard_unit_id,
          quantity: r.quantity,
          factor: r.factor
        }));
      }

      let movements: RawMovementReportEntry[] = [];
      if (needMovements) {
        const allowedTypes: string[] =
          rt === 'USED'
            ? ['USE']
            : rt === 'EXPIRED_DISCARD'
              ? ['EXPIRED_DISCARD']
              : ['USE', 'EXPIRED_DISCARD', 'MANUAL_IN', 'OTHER_DISCARD', 'CORRECTION'];

        const res = await client.query<MovementRowDb>(
          `
          SELECT
            sc.change_type,
            sc.occurred_at,
            l.food_id,
            COALESCE(sf.name, l.entered_name) AS display_name,
            l.category_at_entry_id AS category_id,
            uc.from_unit_id,
            uc.to_unit_id AS standard_unit_id,
            im.quantity_delta::TEXT AS quantity_delta,
            uc.factor::TEXT AS factor
          FROM inventory_movement im
          JOIN stock_change sc ON sc.change_id = im.change_id
          JOIN inventory_lot l ON l.lot_id = im.lot_id
          JOIN unit_conversion uc ON uc.conversion_id = l.reporting_conversion_id
          LEFT JOIN standard_food sf ON sf.food_id = l.food_id
          WHERE sc.scope_id = $1
            AND sc.change_type = ANY($2::VARCHAR[])
            AND sc.occurred_at >= $3
            AND sc.occurred_at < $4
            AND ($5::UUID IS NULL OR l.category_at_entry_id = $5)
          `,
          [access.scopeId, allowedTypes, filter.fromUtc, filter.toUtcExclusive, filter.categoryId]
        );
        movements = res.rows.map((r) => ({
          changeType: r.change_type,
          occurredAt: toIsoString(r.occurred_at),
          foodId: r.food_id,
          name: r.display_name,
          categoryId: r.category_id,
          fromUnitId: r.from_unit_id,
          standardUnitId: r.standard_unit_id,
          quantityDelta: r.quantity_delta,
          factor: r.factor
        }));
      }

      let overdueLots: RawOverdueLotEntry[] = [];
      if (needOverdue) {
        const res = await client.query<OverdueLotRowDb>(
          `
          SELECT
            vb.lot_id,
            vb.food_id,
            vb.category_at_entry_id AS category_id,
            TO_CHAR(vb.expiry_date, 'YYYY-MM-DD') AS expiry_date,
            vb.unit_id AS from_unit_id,
            vb.standard_unit_id,
            vb.balance::TEXT AS balance,
            vb.conversion_factor::TEXT AS factor
          FROM v_lot_balance vb
          WHERE vb.scope_id = $1
            AND vb.balance > 0
            AND vb.expiry_date < $2::DATE
            AND ($3::UUID IS NULL OR vb.category_at_entry_id = $3)
          ORDER BY vb.expiry_date ASC, vb.lot_id ASC
          `,
          [access.scopeId, asOfBusinessDate, filter.categoryId]
        );
        overdueLots = res.rows.map((r) => ({
          lotId: r.lot_id,
          foodId: r.food_id,
          categoryId: r.category_id,
          expiryDate: r.expiry_date,
          fromUnitId: r.from_unit_id,
          standardUnitId: r.standard_unit_id,
          balance: r.balance,
          factor: r.factor
        }));
      }

      await client.query('COMMIT');
      return { purchases, movements, overdueLots };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (error instanceof ReportSourceQueryError) {
        throw error;
      }
      throw new ReportSourceQueryError('Food report query failed.', error);
    } finally {
      client.release();
    }
  }
}
