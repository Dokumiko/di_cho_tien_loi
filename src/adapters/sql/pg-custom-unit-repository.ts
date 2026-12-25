import type { CatalogOption } from '../../contracts/catalog.js';
import type { Id } from '../../contracts/common.js';
import type { CustomUnitRepository, NewCustomUnit } from '../../contracts/custom-unit.js';
import type { TxContext } from '../../contracts/tx.js';
import { getPgClient } from './pg-tx-manager.js';

const FOREIGN_KEY_VIOLATION = '23503';

/** Lưu đơn vị tự tạo cùng bảng `measurement_unit` để mọi phép tính số lượng dùng chung một đường. */
export class PostgresCustomUnitRepository implements CustomUnitRepository {
  async findUsableByName(scopeId: Id, name: string, tx: TxContext): Promise<CatalogOption | null> {
    const res = await getPgClient(tx).query<{
      conversion_id: string;
      unit_id: string;
      to_unit_id: string;
      code: string;
      name: string;
      dimension_code: string;
      is_custom: boolean;
    }>(
      `SELECT uc.conversion_id, u.unit_id, uc.to_unit_id, u.code, u.name, u.dimension_code,
              u.owner_scope_id IS NOT NULL AS is_custom
       FROM measurement_unit u
       JOIN unit_conversion uc ON uc.from_unit_id = u.unit_id AND uc.enabled = TRUE
       WHERE u.status = 'ACTIVE'
         AND (u.owner_scope_id IS NULL OR u.owner_scope_id = $1)
         AND (LOWER(u.name) = LOWER($2) OR (u.owner_scope_id IS NULL AND LOWER(u.code) = LOWER($2)))
       ORDER BY u.owner_scope_id NULLS FIRST
       LIMIT 1`,
      [scopeId, name]
    );
    const row = res.rows[0];
    return row
      ? {
          id: row.conversion_id,
          label: `${row.name} (${row.code})`,
          fromUnitId: row.unit_id,
          standardUnitId: row.to_unit_id,
          dimensionCode: row.dimension_code,
          ...(row.is_custom ? { isCustom: true } : {})
        }
      : null;
  }

  async lockAndCount(scopeId: Id, tx: TxContext): Promise<number> {
    const db = getPgClient(tx);
    await db.query('SELECT 1 FROM data_scope WHERE scope_id = $1 FOR UPDATE', [scopeId]);
    const res = await db.query<{ total: number }>(
      'SELECT COUNT(*)::int AS total FROM measurement_unit WHERE owner_scope_id = $1',
      [scopeId]
    );
    return res.rows[0]?.total ?? 0;
  }

  async insert(unit: NewCustomUnit, tx: TxContext): Promise<CatalogOption> {
    const db = getPgClient(tx);
    await db.query(
      `INSERT INTO measurement_unit (unit_id, code, name, dimension_code, status, owner_scope_id)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)`,
      [unit.unitId, unit.code, unit.name, unit.dimensionCode, unit.scopeId]
    );
    await db.query(
      `INSERT INTO unit_conversion (conversion_id, from_unit_id, to_unit_id, revision_no, factor, enabled)
       VALUES ($1, $2, $2, 1, 1, TRUE)`,
      [unit.conversionId, unit.unitId]
    );
    return {
      id: unit.conversionId,
      label: `${unit.name} (${unit.code})`,
      fromUnitId: unit.unitId,
      standardUnitId: unit.unitId,
      dimensionCode: unit.dimensionCode,
      isCustom: true
    };
  }

  async delete(scopeId: Id, unitId: Id, tx: TxContext): Promise<'DELETED' | 'NOT_FOUND' | 'IN_USE'> {
    const db = getPgClient(tx);
    const owned = await db.query(
      'SELECT 1 FROM measurement_unit WHERE unit_id = $1 AND owner_scope_id = $2 FOR UPDATE',
      [unitId, scopeId]
    );
    if (owned.rowCount === 0) {
      return 'NOT_FOUND';
    }
    // Khoá ngoại RESTRICT là nơi quyết định "đang được dùng", khỏi liệt kê lại từng bảng tham chiếu.
    await db.query('SAVEPOINT delete_custom_unit');
    try {
      await db.query('DELETE FROM unit_conversion WHERE from_unit_id = $1', [unitId]);
      await db.query('DELETE FROM measurement_unit WHERE unit_id = $1', [unitId]);
      return 'DELETED';
    } catch (error) {
      if ((error as { code?: string }).code !== FOREIGN_KEY_VIOLATION) {
        throw error;
      }
      await db.query('ROLLBACK TO SAVEPOINT delete_custom_unit');
      return 'IN_USE';
    }
  }
}
