import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type {
  CatalogStatus,
  DietaryRuleKind,
  FoodRuleAssessment
} from '../../contracts/catalog.js';
import type {
  CatalogCategoryDetail,
  CatalogConversionDetail,
  CatalogDietaryRuleDetail,
  CatalogFoodDetail,
  CatalogListFilter,
  CatalogRecordDetail,
  CatalogTypeSlug,
  CatalogUnitDetail,
  CatalogUnitRepository,
  CategoryWriteInput,
  ConversionCreateInput,
  DietaryRuleWriteInput,
  FoodRuleAssessmentInput,
  FoodRuleAssessmentView,
  FoodWriteInput,
  ReferenceCheckResult,
  UnitWriteInput
} from '../../contracts/catalog-admin.js';
import type { DecimalString, Id, Instant, Version } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { TxContext } from '../../contracts/tx.js';
import { formatCanonicalDecimal } from '../../domain/shared/decimal.js';
import { acquireCatalogWriteLock } from './catalog-lock.js';
import { getPgClient, resolveQueryable } from './pg-tx-manager.js';
import { isPgErrorCode } from './pg-errors.js';
import { escapeLikePattern } from './sql-search-utils.js';

/**
 * PostgreSQL adapter for CatalogUnitRepository
 * (TKCT-BT-1.0, CD-05, SD-14A/B, DB-T10/18).
 */

type Queryable = Pick<Pool | PoolClient, 'query'>;

function mapPgWriteError(error: unknown): never {
  if (error instanceof AppError) {
    throw error;
  }
  if (isPgErrorCode(error, '23505')) {
    throw AppError.conflict('DUPLICATE_CODE', 'Mã này đã được dùng.', [
      {
        field: 'code',
        code: 'INVALID',
        message: 'Mã này đã được dùng.'
      }
    ]);
  }
  if (isPgErrorCode(error, '23503')) {
    throw AppError.conflict(
      'REFERENCED',
      'Mục còn tham chiếu. Có thể chọn Ngừng sử dụng.'
    );
  }
  throw error;
}

interface CategoryRow {
  category_id: string;
  code: string;
  name: string;
  storage_guide: string | null;
  status: CatalogStatus;
  version_no: number;
}

interface FoodRow {
  food_id: string;
  category_id: string;
  code: string;
  name: string;
  storage_guide: string | null;
  safety_reviewed: boolean;
  status: CatalogStatus;
  version_no: number;
}

interface UnitRow {
  unit_id: string;
  code: string;
  name: string;
  dimension_code: string;
  status: CatalogStatus;
  version_no: number;
}

interface ConversionRow {
  conversion_id: string;
  from_unit_id: string;
  from_code: string;
  from_name: string;
  to_unit_id: string;
  to_code: string;
  to_name: string;
  revision_no: number;
  factor: string;
  enabled: boolean;
  version_no: number;
}

interface DietaryRuleRow {
  rule_id: string;
  code: string;
  name: string;
  rule_kind: DietaryRuleKind;
  allergen_food_id: string | null;
  allergen_category_id: string | null;
  evaluator_key: string | null;
  status: CatalogStatus;
  version_no: number;
}

interface FoodRuleRow {
  food_id: string;
  rule_id: string;
  assessment: FoodRuleAssessment;
  evidence_note: string | null;
  version_no: number;
}

function buildConversionDetail(
  row: ConversionRow,
  referenceCount: number
): CatalogConversionDetail {
  return {
    ref: { type: 'CONVERSION', id: row.conversion_id },
    code: `${row.from_code}->${row.to_code}#r${row.revision_no}`,
    name:
      row.from_unit_id === row.to_unit_id
        ? `${row.from_name} (${row.from_code})`
        : `${row.from_name} (${row.from_code}) → ${row.to_name} (${row.to_code})`,
    status: row.enabled ? 'ACTIVE' : 'INACTIVE',
    version: row.version_no,
    referenceCount,
    fromUnitId: row.from_unit_id,
    toUnitId: row.to_unit_id,
    factor: formatCanonicalDecimal(row.factor),
    revisionNo: row.revision_no
  };
}

export class PostgresCatalogUnitRepository implements CatalogUnitRepository {
  constructor(private readonly pool: Pool) {}

  async acquireWriteLock(tx: TxContext): Promise<void> {
    await acquireCatalogWriteLock(getPgClient(tx));
  }

  async listRecords(
    type: CatalogTypeSlug,
    filter: CatalogListFilter,
    tx?: TxContext
  ): Promise<{ readonly items: CatalogRecordDetail[]; readonly total: number }> {
    const db = resolveQueryable(this.pool, tx);
    const offset = (filter.page.page - 1) * filter.page.pageSize;
    const likePattern = filter.q ? `%${escapeLikePattern(filter.q)}%` : null;

    if (type === 'category') {
      const params: unknown[] = [];
      const conditions: string[] = [];
      if (filter.status) {
        params.push(filter.status);
        conditions.push(`fc.status = $${params.length}`);
      }
      if (likePattern) {
        params.push(likePattern);
        const idx = params.length;
        conditions.push(
          `(dctl_unaccent_lower(fc.name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\' OR LOWER(fc.code) LIKE LOWER($${idx}) ESCAPE '\\')`
        );
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM food_category fc ${where}`,
        params
      );
      const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);
      const rowsRes = await db.query<CategoryRow>(
        `SELECT fc.category_id, fc.code, fc.name, fc.storage_guide, fc.status, fc.version_no
         FROM food_category fc
         ${where}
         ORDER BY dctl_unaccent_lower(fc.name) ASC, fc.category_id ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, filter.page.pageSize, offset]
      );
      const refCounts = await this.countReferencesBatch(
        'category',
        rowsRes.rows.map((r) => r.category_id),
        tx
      );
      const items: CatalogCategoryDetail[] = rowsRes.rows.map((row) => ({
        ref: { type: 'CATEGORY', id: row.category_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refCounts.get(row.category_id) ?? 0,
        storageGuide: row.storage_guide
      }));
      return { items, total };
    }

    if (type === 'food') {
      const params: unknown[] = [];
      const conditions: string[] = [];
      if (filter.status) {
        params.push(filter.status);
        conditions.push(`sf.status = $${params.length}`);
      }
      if (filter.categoryId) {
        params.push(filter.categoryId);
        conditions.push(`sf.category_id = $${params.length}`);
      }
      if (likePattern) {
        params.push(likePattern);
        const idx = params.length;
        conditions.push(
          `(dctl_unaccent_lower(sf.name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\' OR LOWER(sf.code) LIKE LOWER($${idx}) ESCAPE '\\')`
        );
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM standard_food sf ${where}`,
        params
      );
      const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);
      const rowsRes = await db.query<FoodRow>(
        `SELECT sf.food_id, sf.category_id, sf.code, sf.name, sf.storage_guide, sf.safety_reviewed, sf.status, sf.version_no
         FROM standard_food sf
         ${where}
         ORDER BY dctl_unaccent_lower(sf.name) ASC, sf.food_id ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, filter.page.pageSize, offset]
      );
      const foodIds = rowsRes.rows.map((r) => r.food_id);
      const rulesByFood = await this.loadFoodRuleAssessments(db, foodIds);
      const refCounts = await this.countReferencesBatch('food', foodIds, tx);
      const items: CatalogFoodDetail[] = rowsRes.rows.map((row) => ({
        ref: { type: 'FOOD', id: row.food_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refCounts.get(row.food_id) ?? 0,
        categoryId: row.category_id,
        storageGuide: row.storage_guide,
        safetyReviewed: row.safety_reviewed,
        ruleAssessments: rulesByFood.get(row.food_id) ?? []
      }));
      return { items, total };
    }

    if (type === 'unit') {
      const params: unknown[] = [];
      const conditions: string[] = ['mu.owner_scope_id IS NULL'];
      if (filter.status) {
        params.push(filter.status);
        conditions.push(`mu.status = $${params.length}`);
      }
      if (filter.dimensionCode) {
        params.push(filter.dimensionCode);
        conditions.push(`mu.dimension_code = $${params.length}`);
      }
      if (likePattern) {
        params.push(likePattern);
        const idx = params.length;
        conditions.push(
          `(dctl_unaccent_lower(mu.name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\' OR LOWER(mu.code) LIKE LOWER($${idx}) ESCAPE '\\')`
        );
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total FROM measurement_unit mu ${where}`,
        params
      );
      const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);
      const rowsRes = await db.query<UnitRow>(
        `SELECT mu.unit_id, mu.code, mu.name, mu.dimension_code, mu.status, mu.version_no
         FROM measurement_unit mu
         ${where}
         ORDER BY dctl_unaccent_lower(mu.name) ASC, mu.unit_id ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, filter.page.pageSize, offset]
      );
      const refCounts = await this.countReferencesBatch(
        'unit',
        rowsRes.rows.map((r) => r.unit_id),
        tx
      );
      const items: CatalogUnitDetail[] = rowsRes.rows.map((row) => ({
        ref: { type: 'UNIT', id: row.unit_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refCounts.get(row.unit_id) ?? 0,
        dimensionCode: row.dimension_code
      }));
      return { items, total };
    }

    if (type === 'conversion') {
      const params: unknown[] = [];
      const conditions: string[] = ['fu.owner_scope_id IS NULL'];
      if (filter.status) {
        params.push(filter.status === 'ACTIVE');
        conditions.push(`uc.enabled = $${params.length}`);
      }
      if (filter.dimensionCode) {
        params.push(filter.dimensionCode);
        conditions.push(`fu.dimension_code = $${params.length}`);
      }
      if (likePattern) {
        params.push(likePattern);
        const idx = params.length;
        conditions.push(
          `(
            dctl_unaccent_lower(fu.name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\'
            OR LOWER(fu.code) LIKE LOWER($${idx}) ESCAPE '\\'
            OR dctl_unaccent_lower(tu.name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\'
            OR LOWER(tu.code) LIKE LOWER($${idx}) ESCAPE '\\'
          )`
        );
      }
      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const countRes = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         ${where}`,
        params
      );
      const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);
      const rowsRes = await db.query<ConversionRow>(
        `SELECT
           uc.conversion_id,
           uc.from_unit_id,
           fu.code AS from_code,
           fu.name AS from_name,
           uc.to_unit_id,
           tu.code AS to_code,
           tu.name AS to_name,
           uc.revision_no,
           uc.factor::text AS factor,
           uc.enabled,
           uc.version_no
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         ${where}
         ORDER BY dctl_unaccent_lower(fu.name) ASC, uc.revision_no DESC, uc.conversion_id ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, filter.page.pageSize, offset]
      );
      const refCounts = await this.countReferencesBatch(
        'conversion',
        rowsRes.rows.map((r) => r.conversion_id),
        tx
      );
      const items: CatalogConversionDetail[] = rowsRes.rows.map((row) =>
        buildConversionDetail(row, refCounts.get(row.conversion_id) ?? 0)
      );
      return { items, total };
    }

    // dietary-rule
    const params: unknown[] = [];
    const conditions: string[] = [];
    if (filter.status) {
      params.push(filter.status);
      conditions.push(`dr.status = $${params.length}`);
    }
    if (likePattern) {
      params.push(likePattern);
      const idx = params.length;
      conditions.push(
        `(dctl_unaccent_lower(dr.name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\' OR LOWER(dr.code) LIKE LOWER($${idx}) ESCAPE '\\')`
      );
    }
    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total FROM dietary_rule dr ${where}`,
      params
    );
    const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);
    const rowsRes = await db.query<DietaryRuleRow>(
      `SELECT
         dr.rule_id, dr.code, dr.name, dr.rule_kind,
         dr.allergen_food_id, dr.allergen_category_id, dr.evaluator_key,
         dr.status, dr.version_no
       FROM dietary_rule dr
       ${where}
       ORDER BY dctl_unaccent_lower(dr.name) ASC, dr.rule_id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filter.page.pageSize, offset]
    );
    const refCounts = await this.countReferencesBatch(
      'dietary-rule',
      rowsRes.rows.map((r) => r.rule_id),
      tx
    );
    const items: CatalogDietaryRuleDetail[] = rowsRes.rows.map((row) => ({
      ref: { type: 'DIETARY_RULE', id: row.rule_id },
      code: row.code,
      name: row.name,
      status: row.status,
      version: row.version_no,
      referenceCount: refCounts.get(row.rule_id) ?? 0,
      ruleKind: row.rule_kind,
      allergenFoodId: row.allergen_food_id,
      allergenCategoryId: row.allergen_category_id,
      evaluatorKey: row.evaluator_key
    }));
    return { items, total };
  }

  async getRecord(
    type: CatalogTypeSlug,
    id: Id,
    tx?: TxContext,
    forUpdate = false
  ): Promise<CatalogRecordDetail | null> {
    const db = resolveQueryable(this.pool, tx);
    const lockClause = forUpdate ? ' FOR UPDATE' : '';

    if (type === 'category') {
      const res = await db.query<CategoryRow>(
        `SELECT category_id, code, name, storage_guide, status, version_no
         FROM food_category
         WHERE category_id = $1${lockClause}`,
        [id]
      );
      const row = res.rows[0];
      if (!row) return null;
      const refs = await this.countReferences('category', row.category_id, tx);
      return {
        ref: { type: 'CATEGORY', id: row.category_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refs.referenceCount,
        storageGuide: row.storage_guide
      };
    }

    if (type === 'food') {
      const res = await db.query<FoodRow>(
        `SELECT food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no
         FROM standard_food
         WHERE food_id = $1${lockClause}`,
        [id]
      );
      const row = res.rows[0];
      if (!row) return null;
      const refs = await this.countReferences('food', row.food_id, tx);
      const rulesByFood = await this.loadFoodRuleAssessments(db, [row.food_id]);
      return {
        ref: { type: 'FOOD', id: row.food_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refs.referenceCount,
        categoryId: row.category_id,
        storageGuide: row.storage_guide,
        safetyReviewed: row.safety_reviewed,
        ruleAssessments: rulesByFood.get(row.food_id) ?? []
      };
    }

    if (type === 'unit') {
      const res = await db.query<UnitRow>(
        `SELECT unit_id, code, name, dimension_code, status, version_no
         FROM measurement_unit
         WHERE unit_id = $1 AND owner_scope_id IS NULL${lockClause}`,
        [id]
      );
      const row = res.rows[0];
      if (!row) return null;
      const refs = await this.countReferences('unit', row.unit_id, tx);
      return {
        ref: { type: 'UNIT', id: row.unit_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refs.referenceCount,
        dimensionCode: row.dimension_code
      };
    }

    if (type === 'conversion') {
      const res = await db.query<ConversionRow>(
        `SELECT
           uc.conversion_id,
           uc.from_unit_id,
           fu.code AS from_code,
           fu.name AS from_name,
           uc.to_unit_id,
           tu.code AS to_code,
           tu.name AS to_name,
           uc.revision_no,
           uc.factor::text AS factor,
           uc.enabled,
           uc.version_no
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         WHERE uc.conversion_id = $1 AND fu.owner_scope_id IS NULL${forUpdate ? ' FOR UPDATE OF uc' : ''}`,
        [id]
      );
      const row = res.rows[0];
      if (!row) return null;
      const refs = await this.countReferences('conversion', row.conversion_id, tx);
      return buildConversionDetail(row, refs.referenceCount);
    }

    const res = await db.query<DietaryRuleRow>(
      `SELECT
         rule_id, code, name, rule_kind,
         allergen_food_id, allergen_category_id, evaluator_key,
         status, version_no
       FROM dietary_rule
       WHERE rule_id = $1${lockClause}`,
      [id]
    );
    const row = res.rows[0];
    if (!row) return null;
    const refs = await this.countReferences('dietary-rule', row.rule_id, tx);
    return {
      ref: { type: 'DIETARY_RULE', id: row.rule_id },
      code: row.code,
      name: row.name,
      status: row.status,
      version: row.version_no,
      referenceCount: refs.referenceCount,
      ruleKind: row.rule_kind,
      allergenFoodId: row.allergen_food_id,
      allergenCategoryId: row.allergen_category_id,
      evaluatorKey: row.evaluator_key
    };
  }

  async findActiveDietaryRuleIds(
    ruleIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlySet<Id>> {
    const uniqueIds = [...new Set(ruleIds)];
    if (uniqueIds.length === 0) {
      return new Set();
    }
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ rule_id: string }>(
      `SELECT rule_id
       FROM dietary_rule
       WHERE rule_id = ANY($1::uuid[])
         AND status = 'ACTIVE'`,
      [uniqueIds]
    );
    return new Set(res.rows.map((r) => r.rule_id));
  }

  private async countReferencesBatch(
    type: CatalogTypeSlug,
    ids: readonly Id[],
    tx?: TxContext
  ): Promise<Map<Id, number>> {
    const uniqueIds = [...new Set(ids)];
    const counts = new Map<Id, number>();
    if (uniqueIds.length === 0) {
      return counts;
    }
    const db = resolveQueryable(this.pool, tx);
    let sql: string;
    if (type === 'category') {
      sql = `
        SELECT ref_id, COUNT(*)::int AS ref_count
        FROM (
          SELECT category_id AS ref_id FROM standard_food WHERE category_id = ANY($1::uuid[])
          UNION ALL
          SELECT allergen_category_id AS ref_id FROM dietary_rule WHERE allergen_category_id = ANY($1::uuid[])
          UNION ALL
          SELECT category_override_id AS ref_id FROM shopping_item WHERE category_override_id = ANY($1::uuid[])
          UNION ALL
          SELECT category_at_entry_id AS ref_id FROM inventory_lot WHERE category_at_entry_id = ANY($1::uuid[])
        ) refs
        GROUP BY ref_id`;
    } else if (type === 'food') {
      sql = `
        SELECT ref_id, COUNT(*)::int AS ref_count
        FROM (
          SELECT allergen_food_id AS ref_id FROM dietary_rule WHERE allergen_food_id = ANY($1::uuid[])
          UNION ALL
          SELECT food_id AS ref_id FROM shopping_item WHERE food_id = ANY($1::uuid[])
          UNION ALL
          SELECT food_id AS ref_id FROM inventory_lot WHERE food_id = ANY($1::uuid[])
          UNION ALL
          SELECT food_id AS ref_id FROM recipe_ingredient WHERE food_id = ANY($1::uuid[])
          UNION ALL
          SELECT food_id AS ref_id FROM ai_request_excluded_food WHERE food_id = ANY($1::uuid[])
          UNION ALL
          SELECT food_id AS ref_id FROM ai_candidate_ingredient WHERE food_id = ANY($1::uuid[])
          UNION ALL
          SELECT normalized_food_id AS ref_id FROM moderation_case WHERE normalized_food_id = ANY($1::uuid[])
        ) refs
        GROUP BY ref_id`;
    } else if (type === 'unit') {
      sql = `
        SELECT ref_id, COUNT(*)::int AS ref_count
        FROM (
          SELECT target.ref_id
          FROM UNNEST($1::uuid[]) AS target(ref_id)
          JOIN unit_conversion uc ON uc.from_unit_id = target.ref_id OR uc.to_unit_id = target.ref_id
          UNION ALL
          SELECT normalized_unit_id AS ref_id FROM moderation_case WHERE normalized_unit_id = ANY($1::uuid[])
        ) refs
        GROUP BY ref_id`;
    } else if (type === 'conversion') {
      sql = `
        SELECT ref_id, COUNT(*)::int AS ref_count
        FROM (
          SELECT conversion_id AS ref_id FROM shopping_item WHERE conversion_id = ANY($1::uuid[])
          UNION ALL
          SELECT reporting_conversion_id AS ref_id FROM inventory_lot WHERE reporting_conversion_id = ANY($1::uuid[])
          UNION ALL
          SELECT conversion_id AS ref_id FROM recipe_ingredient WHERE conversion_id = ANY($1::uuid[])
          UNION ALL
          SELECT conversion_id AS ref_id FROM ai_candidate_ingredient WHERE conversion_id = ANY($1::uuid[])
        ) refs
        GROUP BY ref_id`;
    } else {
      sql = `
        SELECT ref_id, COUNT(*)::int AS ref_count
        FROM (
          SELECT rule_id AS ref_id FROM food_rule WHERE rule_id = ANY($1::uuid[])
          UNION ALL
          SELECT rule_id AS ref_id FROM user_constraint WHERE rule_id = ANY($1::uuid[])
          UNION ALL
          SELECT rule_id AS ref_id FROM recipe_rule WHERE rule_id = ANY($1::uuid[])
          UNION ALL
          SELECT rule_id AS ref_id FROM ai_request_rule WHERE rule_id = ANY($1::uuid[])
          UNION ALL
          SELECT normalized_rule_id AS ref_id FROM moderation_case WHERE normalized_rule_id = ANY($1::uuid[])
        ) refs
        GROUP BY ref_id`;
    }

    const res = await db.query<{ ref_id: string; ref_count: number }>(sql, [uniqueIds]);
    for (const row of res.rows) {
      counts.set(row.ref_id, row.ref_count);
    }
    return counts;
  }

  async countReferences(
    type: CatalogTypeSlug,
    id: Id,
    tx?: TxContext
  ): Promise<ReferenceCheckResult> {
    const db = resolveQueryable(this.pool, tx);

    if (type === 'category') {
      const res = await db.query<{ ref_count: string }>(
        `SELECT (
           (SELECT COUNT(*) FROM standard_food WHERE category_id = $1)
           + (SELECT COUNT(*) FROM dietary_rule WHERE allergen_category_id = $1)
           + (SELECT COUNT(*) FROM shopping_item WHERE category_override_id = $1)
           + (SELECT COUNT(*) FROM inventory_lot WHERE category_at_entry_id = $1)
         )::text AS ref_count`,
        [id]
      );
      return {
        referenceCount: Number.parseInt(res.rows[0]?.ref_count ?? '0', 10),
        openModerationCaseCount: 0
      };
    }

    if (type === 'food') {
      const res = await db.query<{ ref_count: string; open_cases: string }>(
        `SELECT
           (
             (SELECT COUNT(*) FROM dietary_rule WHERE allergen_food_id = $1)
             + (SELECT COUNT(*) FROM shopping_item WHERE food_id = $1)
             + (SELECT COUNT(*) FROM inventory_lot WHERE food_id = $1)
             + (SELECT COUNT(*) FROM recipe_ingredient WHERE food_id = $1)
             + (SELECT COUNT(*) FROM ai_request_excluded_food WHERE food_id = $1)
             + (SELECT COUNT(*) FROM ai_candidate_ingredient WHERE food_id = $1)
             + (SELECT COUNT(*) FROM moderation_case WHERE normalized_food_id = $1)
           )::text AS ref_count,
           (SELECT COUNT(*) FROM moderation_case WHERE normalized_food_id = $1 AND status = 'PENDING')::text AS open_cases`,
        [id]
      );
      return {
        referenceCount: Number.parseInt(res.rows[0]?.ref_count ?? '0', 10),
        openModerationCaseCount: Number.parseInt(res.rows[0]?.open_cases ?? '0', 10)
      };
    }

    if (type === 'unit') {
      const res = await db.query<{ ref_count: string; open_cases: string }>(
        `SELECT
           (
             (SELECT COUNT(*) FROM unit_conversion WHERE from_unit_id = $1 OR to_unit_id = $1)
             + (SELECT COUNT(*) FROM moderation_case WHERE normalized_unit_id = $1)
           )::text AS ref_count,
           (SELECT COUNT(*) FROM moderation_case WHERE normalized_unit_id = $1 AND status = 'PENDING')::text AS open_cases`,
        [id]
      );
      return {
        referenceCount: Number.parseInt(res.rows[0]?.ref_count ?? '0', 10),
        openModerationCaseCount: Number.parseInt(res.rows[0]?.open_cases ?? '0', 10)
      };
    }

    if (type === 'conversion') {
      const res = await db.query<{ ref_count: string }>(
        `SELECT (
           (SELECT COUNT(*) FROM shopping_item WHERE conversion_id = $1)
           + (SELECT COUNT(*) FROM inventory_lot WHERE reporting_conversion_id = $1)
           + (SELECT COUNT(*) FROM recipe_ingredient WHERE conversion_id = $1)
           + (SELECT COUNT(*) FROM ai_candidate_ingredient WHERE conversion_id = $1)
         )::text AS ref_count`,
        [id]
      );
      return {
        referenceCount: Number.parseInt(res.rows[0]?.ref_count ?? '0', 10),
        openModerationCaseCount: 0
      };
    }

    // dietary-rule
    const res = await db.query<{ ref_count: string; open_cases: string }>(
      `SELECT
         (
           (SELECT COUNT(*) FROM food_rule WHERE rule_id = $1)
           + (SELECT COUNT(*) FROM user_constraint WHERE rule_id = $1)
           + (SELECT COUNT(*) FROM recipe_rule WHERE rule_id = $1)
           + (SELECT COUNT(*) FROM ai_request_rule WHERE rule_id = $1)
           + (SELECT COUNT(*) FROM moderation_case WHERE normalized_rule_id = $1)
         )::text AS ref_count,
         (SELECT COUNT(*) FROM moderation_case WHERE normalized_rule_id = $1 AND status = 'PENDING')::text AS open_cases`,
      [id]
    );
    return {
      referenceCount: Number.parseInt(res.rows[0]?.ref_count ?? '0', 10),
      openModerationCaseCount: Number.parseInt(res.rows[0]?.open_cases ?? '0', 10)
    };
  }

  async countConversionPairReferences(
    fromUnitId: Id,
    toUnitId: Id,
    tx?: TxContext
  ): Promise<ReferenceCheckResult> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<{ ref_count: string }>(
      `SELECT (
         (SELECT COUNT(*) FROM shopping_item si JOIN unit_conversion uc ON uc.conversion_id = si.conversion_id WHERE uc.from_unit_id = $1 AND uc.to_unit_id = $2)
         + (SELECT COUNT(*) FROM inventory_lot il JOIN unit_conversion uc ON uc.conversion_id = il.reporting_conversion_id WHERE uc.from_unit_id = $1 AND uc.to_unit_id = $2)
         + (SELECT COUNT(*) FROM recipe_ingredient ri JOIN unit_conversion uc ON uc.conversion_id = ri.conversion_id WHERE uc.from_unit_id = $1 AND uc.to_unit_id = $2)
         + (SELECT COUNT(*) FROM ai_candidate_ingredient ci JOIN unit_conversion uc ON uc.conversion_id = ci.conversion_id WHERE uc.from_unit_id = $1 AND uc.to_unit_id = $2)
       )::text AS ref_count`,
      [fromUnitId, toUnitId]
    );
    return {
      referenceCount: Number.parseInt(res.rows[0]?.ref_count ?? '0', 10),
      openModerationCaseCount: 0
    };
  }

  async findEnabledConversionByPair(
    fromUnitId: Id,
    toUnitId: Id,
    tx?: TxContext,
    forUpdate = false
  ): Promise<CatalogConversionDetail | null> {
    const db = resolveQueryable(this.pool, tx);
    const res = await db.query<ConversionRow>(
      `SELECT
         uc.conversion_id,
         uc.from_unit_id,
         fu.code AS from_code,
         fu.name AS from_name,
         uc.to_unit_id,
         tu.code AS to_code,
         tu.name AS to_name,
         uc.revision_no,
         uc.factor::text AS factor,
         uc.enabled,
         uc.version_no
       FROM unit_conversion uc
       JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
       JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
       WHERE uc.from_unit_id = $1
         AND uc.to_unit_id = $2
         AND uc.enabled = TRUE
       LIMIT 1${forUpdate ? ' FOR UPDATE OF uc' : ''}`,
      [fromUnitId, toUnitId]
    );
    const row = res.rows[0];
    if (!row) return null;
    const refs = await this.countReferences('conversion', row.conversion_id, tx);
    return buildConversionDetail(row, refs.referenceCount);
  }

  async createCategory(
    tx: TxContext,
    input: CategoryWriteInput
  ): Promise<CatalogCategoryDetail> {
    const client = getPgClient(tx);
    const id = randomUUID();
    try {
      const res = await client.query<CategoryRow>(
        `INSERT INTO food_category (category_id, code, name, storage_guide, status, version_no)
         VALUES ($1, $2, $3, $4, 'ACTIVE', 1)
         RETURNING category_id, code, name, storage_guide, status, version_no`,
        [id, input.code, input.name, input.storageGuide ?? null]
      );
      const row = res.rows[0]!;
      return {
        ref: { type: 'CATEGORY', id: row.category_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: 0,
        storageGuide: row.storage_guide
      };
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async updateCategory(
    tx: TxContext,
    id: Id,
    expectedVersion: Version,
    input: CategoryWriteInput
  ): Promise<CatalogCategoryDetail | null> {
    const client = getPgClient(tx);
    try {
      const res = await client.query<CategoryRow>(
        `UPDATE food_category
         SET code = $2,
             name = $3,
             storage_guide = $4,
             version_no = version_no + 1
         WHERE category_id = $1 AND version_no = $5
         RETURNING category_id, code, name, storage_guide, status, version_no`,
        [id, input.code, input.name, input.storageGuide ?? null, expectedVersion]
      );
      const row = res.rows[0];
      if (!row) return null;
      const refs = await this.countReferences('category', row.category_id, tx);
      return {
        ref: { type: 'CATEGORY', id: row.category_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refs.referenceCount,
        storageGuide: row.storage_guide
      };
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async createFood(tx: TxContext, input: FoodWriteInput): Promise<CatalogFoodDetail> {
    const client = getPgClient(tx);
    const id = randomUUID();
    try {
      const res = await client.query<FoodRow>(
        `INSERT INTO standard_food (
           food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no
         ) VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', 1)
         RETURNING food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no`,
        [
          id,
          input.categoryId,
          input.code,
          input.name,
          input.storageGuide ?? null,
          input.safetyReviewed
        ]
      );
      const row = res.rows[0]!;
      if (input.ruleAssessments && input.ruleAssessments.length > 0) {
        await this.syncFoodRules(client, row.food_id, input.ruleAssessments);
      }
      const rulesByFood = await this.loadFoodRuleAssessments(client, [row.food_id]);
      return {
        ref: { type: 'FOOD', id: row.food_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: 0,
        categoryId: row.category_id,
        storageGuide: row.storage_guide,
        safetyReviewed: row.safety_reviewed,
        ruleAssessments: rulesByFood.get(row.food_id) ?? []
      };
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async updateFood(
    tx: TxContext,
    id: Id,
    expectedVersion: Version,
    input: FoodWriteInput
  ): Promise<CatalogFoodDetail | null> {
    const client = getPgClient(tx);
    try {
      const res = await client.query<FoodRow>(
        `UPDATE standard_food
         SET category_id = $2,
             code = $3,
             name = $4,
             storage_guide = $5,
             safety_reviewed = $6,
             version_no = version_no + 1
         WHERE food_id = $1 AND version_no = $7
         RETURNING food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no`,
        [
          id,
          input.categoryId,
          input.code,
          input.name,
          input.storageGuide ?? null,
          input.safetyReviewed,
          expectedVersion
        ]
      );
      const row = res.rows[0];
      if (!row) return null;
      if (input.ruleAssessments !== undefined) {
        await this.syncFoodRules(client, row.food_id, input.ruleAssessments);
      }
      const refs = await this.countReferences('food', row.food_id, tx);
      const rulesByFood = await this.loadFoodRuleAssessments(client, [row.food_id]);
      return {
        ref: { type: 'FOOD', id: row.food_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refs.referenceCount,
        categoryId: row.category_id,
        storageGuide: row.storage_guide,
        safetyReviewed: row.safety_reviewed,
        ruleAssessments: rulesByFood.get(row.food_id) ?? []
      };
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async createUnit(tx: TxContext, input: UnitWriteInput): Promise<CatalogUnitDetail> {
    const client = getPgClient(tx);
    const id = randomUUID();
    try {
      const res = await client.query<UnitRow>(
        `INSERT INTO measurement_unit (unit_id, code, name, dimension_code, status, version_no)
         VALUES ($1, $2, $3, $4, 'ACTIVE', 1)
         RETURNING unit_id, code, name, dimension_code, status, version_no`,
        [id, input.code, input.name, input.dimensionCode]
      );
      const row = res.rows[0]!;
      return {
        ref: { type: 'UNIT', id: row.unit_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: 0,
        dimensionCode: row.dimension_code
      };
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async updateUnit(
    tx: TxContext,
    id: Id,
    expectedVersion: Version,
    input: UnitWriteInput
  ): Promise<CatalogUnitDetail | null> {
    const client = getPgClient(tx);
    try {
      const res = await client.query<UnitRow>(
        `UPDATE measurement_unit
         SET code = $2,
             name = $3,
             dimension_code = $4,
             version_no = version_no + 1
         WHERE unit_id = $1 AND version_no = $5
         RETURNING unit_id, code, name, dimension_code, status, version_no`,
        [id, input.code, input.name, input.dimensionCode, expectedVersion]
      );
      const row = res.rows[0];
      if (!row) return null;
      const refs = await this.countReferences('unit', row.unit_id, tx);
      return {
        ref: { type: 'UNIT', id: row.unit_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refs.referenceCount,
        dimensionCode: row.dimension_code
      };
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async createConversion(
    tx: TxContext,
    input: ConversionCreateInput,
    createdAt: Instant
  ): Promise<CatalogConversionDetail> {
    const client = getPgClient(tx);
    const id = randomUUID();
    try {
      const maxRevRes = await client.query<{ max_rev: number }>(
        `SELECT COALESCE(MAX(revision_no), 0)::int AS max_rev
         FROM unit_conversion
         WHERE from_unit_id = $1 AND to_unit_id = $2`,
        [input.fromUnitId, input.toUnitId]
      );
      const nextRevisionNo = (maxRevRes.rows[0]?.max_rev ?? 0) + 1;

      await client.query(
        `INSERT INTO unit_conversion (
           conversion_id, from_unit_id, to_unit_id, revision_no, factor, created_at, enabled, version_no
         ) VALUES ($1, $2, $3, $4, $5::numeric, $6::timestamptz, TRUE, 1)`,
        [id, input.fromUnitId, input.toUnitId, nextRevisionNo, input.factor, createdAt]
      );

      const created = await this.getRecord('conversion', id, tx);
      return created as CatalogConversionDetail;
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async createConversionRevision(
    tx: TxContext,
    currentId: Id,
    expectedVersion: Version,
    factor: DecimalString,
    createdAt: Instant
  ): Promise<CatalogConversionDetail | null> {
    const client = getPgClient(tx);
    try {
      // Disable current enabled row without ever mutating its factor (DB-T10 immutability)
      const disabled = await client.query<{
        from_unit_id: string;
        to_unit_id: string;
      }>(
        `UPDATE unit_conversion
         SET enabled = FALSE,
             version_no = version_no + 1
         WHERE conversion_id = $1
           AND version_no = $2
           AND enabled = TRUE
         RETURNING from_unit_id, to_unit_id`,
        [currentId, expectedVersion]
      );
      const prev = disabled.rows[0];
      if (!prev) {
        return null;
      }

      const maxRevRes = await client.query<{ max_rev: number }>(
        `SELECT COALESCE(MAX(revision_no), 0)::int AS max_rev
         FROM unit_conversion
         WHERE from_unit_id = $1 AND to_unit_id = $2`,
        [prev.from_unit_id, prev.to_unit_id]
      );
      const nextRevisionNo = (maxRevRes.rows[0]?.max_rev ?? 0) + 1;
      const nextId = randomUUID();

      await client.query(
        `INSERT INTO unit_conversion (
           conversion_id, from_unit_id, to_unit_id, revision_no, factor, created_at, enabled, version_no
         ) VALUES ($1, $2, $3, $4, $5::numeric, $6::timestamptz, TRUE, 1)`,
        [nextId, prev.from_unit_id, prev.to_unit_id, nextRevisionNo, factor, createdAt]
      );

      const created = await this.getRecord('conversion', nextId, tx);
      return created as CatalogConversionDetail;
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async createDietaryRule(
    tx: TxContext,
    input: DietaryRuleWriteInput
  ): Promise<CatalogDietaryRuleDetail> {
    const client = getPgClient(tx);
    const id = randomUUID();
    try {
      const res = await client.query<DietaryRuleRow>(
        `INSERT INTO dietary_rule (
           rule_id, code, name, rule_kind,
           allergen_food_id, allergen_category_id, evaluator_key, status, version_no
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE', 1)
         RETURNING
           rule_id, code, name, rule_kind,
           allergen_food_id, allergen_category_id, evaluator_key, status, version_no`,
        [
          id,
          input.code,
          input.name,
          input.ruleKind,
          input.allergenFoodId ?? null,
          input.allergenCategoryId ?? null,
          input.evaluatorKey ?? null
        ]
      );
      const row = res.rows[0]!;
      return {
        ref: { type: 'DIETARY_RULE', id: row.rule_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: 0,
        ruleKind: row.rule_kind,
        allergenFoodId: row.allergen_food_id,
        allergenCategoryId: row.allergen_category_id,
        evaluatorKey: row.evaluator_key
      };
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async updateDietaryRule(
    tx: TxContext,
    id: Id,
    expectedVersion: Version,
    input: DietaryRuleWriteInput
  ): Promise<CatalogDietaryRuleDetail | null> {
    const client = getPgClient(tx);
    try {
      const res = await client.query<DietaryRuleRow>(
        `UPDATE dietary_rule
         SET code = $2,
             name = $3,
             rule_kind = $4,
             allergen_food_id = $5,
             allergen_category_id = $6,
             evaluator_key = $7,
             version_no = version_no + 1
         WHERE rule_id = $1 AND version_no = $8
         RETURNING
           rule_id, code, name, rule_kind,
           allergen_food_id, allergen_category_id, evaluator_key, status, version_no`,
        [
          id,
          input.code,
          input.name,
          input.ruleKind,
          input.allergenFoodId ?? null,
          input.allergenCategoryId ?? null,
          input.evaluatorKey ?? null,
          expectedVersion
        ]
      );
      const row = res.rows[0];
      if (!row) return null;
      const refs = await this.countReferences('dietary-rule', row.rule_id, tx);
      return {
        ref: { type: 'DIETARY_RULE', id: row.rule_id },
        code: row.code,
        name: row.name,
        status: row.status,
        version: row.version_no,
        referenceCount: refs.referenceCount,
        ruleKind: row.rule_kind,
        allergenFoodId: row.allergen_food_id,
        allergenCategoryId: row.allergen_category_id,
        evaluatorKey: row.evaluator_key
      };
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  async deactivateRecord(
    tx: TxContext,
    type: CatalogTypeSlug,
    id: Id,
    expectedVersion: Version
  ): Promise<{ readonly record: CatalogRecordDetail; readonly changed: boolean } | null> {
    const client = getPgClient(tx);
    const existing = await this.getRecord(type, id, tx, true);
    if (!existing) {
      return null;
    }
    if (existing.version !== expectedVersion) {
      throw AppError.conflict(
        'VERSION_CONFLICT',
        'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.'
      );
    }
    if (existing.status === 'INACTIVE') {
      return { record: existing, changed: false };
    }

    if (type === 'category') {
      await client.query(
        `UPDATE food_category
         SET status = 'INACTIVE', version_no = version_no + 1
         WHERE category_id = $1 AND version_no = $2`,
        [id, expectedVersion]
      );
    } else if (type === 'food') {
      await client.query(
        `UPDATE standard_food
         SET status = 'INACTIVE', version_no = version_no + 1
         WHERE food_id = $1 AND version_no = $2`,
        [id, expectedVersion]
      );
    } else if (type === 'unit') {
      await client.query(
        `UPDATE measurement_unit
         SET status = 'INACTIVE', version_no = version_no + 1
         WHERE unit_id = $1 AND version_no = $2`,
        [id, expectedVersion]
      );
    } else if (type === 'conversion') {
      await client.query(
        `UPDATE unit_conversion
         SET enabled = FALSE, version_no = version_no + 1
         WHERE conversion_id = $1 AND version_no = $2`,
        [id, expectedVersion]
      );
    } else {
      await client.query(
        `UPDATE dietary_rule
         SET status = 'INACTIVE', version_no = version_no + 1
         WHERE rule_id = $1 AND version_no = $2`,
        [id, expectedVersion]
      );
    }

    const updated = await this.getRecord(type, id, tx);
    return updated ? { record: updated, changed: true } : null;
  }

  async deleteRecord(
    tx: TxContext,
    type: CatalogTypeSlug,
    id: Id,
    expectedVersion: Version
  ): Promise<boolean> {
    const client = getPgClient(tx);
    try {
      let rowCount = 0;
      if (type === 'category') {
        const res = await client.query(
          `DELETE FROM food_category WHERE category_id = $1 AND version_no = $2`,
          [id, expectedVersion]
        );
        rowCount = res.rowCount ?? 0;
      } else if (type === 'food') {
        // Delete child food_rule assessments owned by this unreferenced food
        await client.query(`DELETE FROM food_rule WHERE food_id = $1`, [id]);
        const res = await client.query(
          `DELETE FROM standard_food WHERE food_id = $1 AND version_no = $2`,
          [id, expectedVersion]
        );
        rowCount = res.rowCount ?? 0;
      } else if (type === 'unit') {
        const res = await client.query(
          `DELETE FROM measurement_unit WHERE unit_id = $1 AND version_no = $2`,
          [id, expectedVersion]
        );
        rowCount = res.rowCount ?? 0;
      } else if (type === 'conversion') {
        const res = await client.query(
          `DELETE FROM unit_conversion WHERE conversion_id = $1 AND version_no = $2`,
          [id, expectedVersion]
        );
        rowCount = res.rowCount ?? 0;
      } else {
        const res = await client.query(
          `DELETE FROM dietary_rule WHERE rule_id = $1 AND version_no = $2`,
          [id, expectedVersion]
        );
        rowCount = res.rowCount ?? 0;
      }
      return rowCount > 0;
    } catch (error) {
      mapPgWriteError(error);
    }
  }

  private async loadFoodRuleAssessments(
    db: Queryable,
    foodIds: readonly Id[]
  ): Promise<Map<Id, FoodRuleAssessmentView[]>> {
    const result = new Map<Id, FoodRuleAssessmentView[]>();
    if (foodIds.length === 0) {
      return result;
    }
    const res = await db.query<FoodRuleRow>(
      `SELECT food_id, rule_id, assessment, evidence_note, version_no
       FROM food_rule
       WHERE food_id = ANY($1::uuid[])
       ORDER BY food_id ASC, rule_id ASC`,
      [foodIds]
    );
    for (const row of res.rows) {
      const list = result.get(row.food_id) ?? [];
      list.push({
        ruleId: row.rule_id,
        assessment: row.assessment,
        evidenceNote: row.evidence_note,
        version: row.version_no
      });
      result.set(row.food_id, list);
    }
    return result;
  }

  private async syncFoodRules(
    client: PoolClient,
    foodId: Id,
    assessments: readonly FoodRuleAssessmentInput[]
  ): Promise<void> {
    const desiredRuleIds = assessments.map((a) => a.ruleId);
    if (desiredRuleIds.length === 0) {
      await client.query(`DELETE FROM food_rule WHERE food_id = $1`, [foodId]);
      return;
    }

    await client.query(
      `DELETE FROM food_rule
       WHERE food_id = $1 AND NOT (rule_id = ANY($2::uuid[]))`,
      [foodId, desiredRuleIds]
    );

    for (const item of assessments) {
      await client.query(
        `INSERT INTO food_rule (food_id, rule_id, assessment, evidence_note, version_no)
         VALUES ($1, $2, $3, $4, 1)
         ON CONFLICT (food_id, rule_id) DO UPDATE
         SET assessment = EXCLUDED.assessment,
             evidence_note = EXCLUDED.evidence_note,
             version_no = CASE
               WHEN food_rule.assessment IS DISTINCT FROM EXCLUDED.assessment
                 OR food_rule.evidence_note IS DISTINCT FROM EXCLUDED.evidence_note
               THEN food_rule.version_no + 1
               ELSE food_rule.version_no
             END`,
        [foodId, item.ruleId, item.assessment, item.evidenceNote ?? null]
      );
    }
  }
}
