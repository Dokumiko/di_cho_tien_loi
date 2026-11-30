import type { Pool } from 'pg';
import type {
  ActiveIdentityConversion,
  CatalogConversionInfo,
  CatalogDietaryRuleInfo,
  CatalogFoodInfo,
  CatalogLookup,
  CatalogOption,
  CatalogOptionFilter,
  CatalogOptionKind,
  CatalogStatus,
  CatalogUnitInfo,
  ConversionUseMode,
  DietaryRuleKind,
  FoodNormalizeInput,
  FoodRuleAssessment,
  NormalizedFoodInput,
  NormalizedRecipeDraftIngredient,
  RawAiCatalogIngredientRef,
  RecipeDraftInput,
  RecipeValidationResult,
  ResolvedAiCatalogIngredient,
  RuleEvidence,
  RuleEvidenceEntry,
  RuleEvidenceVerdict,
  RuleVersionInfo,
  StandardCatalogRef,
  StandardQuantity,
  StandardValidationResult,
  StorageGuide
} from '../../contracts/catalog.js';
import type {
  Clock,
  DecimalString,
  Id,
  Page,
  PageQuery
} from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type { TxContext } from '../../contracts/tx.js';
import {
  ConversionPolicy,
  type ConversionRecord
} from '../../domain/catalog/conversion-policy.js';
import { parseDecimalInput, roundHalfUp6 } from '../../domain/shared/decimal.js';
import { resolveQueryable } from './pg-tx-manager.js';
import { escapeLikePattern } from './sql-search-utils.js';

/**
 * PostgreSQL read-only adapter implementing H2 `CatalogLookup` (TKCT-BT-1.0).
 * Never mutates catalog tables and never increments catalog versions.
 */

const MAX_NAME_LENGTH = 200;
const MAX_STEP_LENGTH = 2000;
const MAX_LIST_ITEMS = 100;
const OTHER_CATEGORY_CODE = 'OTHER';

interface ConversionRow {
  conversion_id: string;
  revision_no: number;
  factor: string;
  enabled: boolean;
  from_unit_id: string;
  from_code: string;
  from_name: string;
  from_dimension_code: string;
  from_status: CatalogStatus;
  to_unit_id: string;
  to_code: string;
  to_name: string;
  to_dimension_code: string;
  to_status: CatalogStatus;
}

interface FoodRow {
  food_id: string;
  category_id: string;
  name: string;
  storage_guide: string | null;
  safety_reviewed: boolean;
  status: CatalogStatus;
  version_no: number;
}

interface CategoryRow {
  category_id: string;
  name: string;
  storage_guide: string | null;
  status: CatalogStatus;
  version_no: number;
}

interface DietaryRuleRow {
  rule_id: string;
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
  version_no: number;
}

function wrapCatalogSourceError(error: unknown): never {
  if (error instanceof AppError) {
    throw error;
  }
  throw AppError.serviceUnavailable(
    'CATALOG_SOURCE_UNAVAILABLE',
    'Nguồn dữ liệu danh mục tạm thời không khả dụng.'
  );
}

function mapConversionRow(row: ConversionRow): ConversionRecord {
  return {
    conversionId: row.conversion_id,
    revisionNo: row.revision_no,
    factor: row.factor,
    enabled: row.enabled,
    fromUnit: {
      unitId: row.from_unit_id,
      code: row.from_code,
      name: row.from_name,
      dimensionCode: row.from_dimension_code,
      status: row.from_status
    },
    toUnit: {
      unitId: row.to_unit_id,
      code: row.to_code,
      name: row.to_name,
      dimensionCode: row.to_dimension_code,
      status: row.to_status
    }
  };
}

export class PostgresCatalogLookup implements CatalogLookup {
  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock
  ) {}

  async toStandardQuantity(
    foodId: Id | null,
    quantity: DecimalString,
    conversionId: Id,
    use: ConversionUseMode,
    tx?: TxContext
  ): Promise<StandardQuantity> {
    try {
      const db = resolveQueryable(this.pool, tx);

      if (foodId !== null) {
        const foodRes = await db.query<{ food_id: string; status: CatalogStatus }>(
          `SELECT food_id, status
           FROM standard_food
           WHERE food_id = $1`,
          [foodId]
        );
        const food = foodRes.rows[0];
        if (!food) {
          throw AppError.validationFailed(
            'Thực phẩm chuẩn không tồn tại.',
            [
              {
                field: 'foodId',
                code: 'CONVERSION_UNAVAILABLE',
                message: 'Không tìm thấy thực phẩm chuẩn.'
              }
            ],
            'CONVERSION_UNAVAILABLE'
          );
        }
        if (use === 'NEW' && food.status !== 'ACTIVE') {
          throw AppError.validationFailed(
            'Thực phẩm chuẩn đã ngừng sử dụng cho giao dịch mới.',
            [
              {
                field: 'foodId',
                code: 'CONVERSION_UNAVAILABLE',
                message: 'Thực phẩm chuẩn hiện không còn ở trạng thái ACTIVE.'
              }
            ],
            'CONVERSION_UNAVAILABLE'
          );
        }
      }

      const convRes = await db.query<ConversionRow>(
        `SELECT
           uc.conversion_id,
           uc.revision_no,
           uc.factor::text AS factor,
           uc.enabled,
           fu.unit_id AS from_unit_id,
           fu.code AS from_code,
           fu.name AS from_name,
           fu.dimension_code AS from_dimension_code,
           fu.status AS from_status,
           tu.unit_id AS to_unit_id,
           tu.code AS to_code,
           tu.name AS to_name,
           tu.dimension_code AS to_dimension_code,
           tu.status AS to_status
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         WHERE uc.conversion_id = $1`,
        [conversionId]
      );

      const row = convRes.rows[0];
      if (!row) {
        throw AppError.validationFailed(
          'Không tìm thấy tỷ lệ quy đổi đơn vị phù hợp.',
          [
            {
              field: 'conversionId',
              code: 'CONVERSION_UNAVAILABLE',
              message: 'Tỷ lệ quy đổi đơn vị không tồn tại.'
            }
          ],
          'CONVERSION_UNAVAILABLE'
        );
      }

      return ConversionPolicy.convertQuantityToStandard(quantity, mapConversionRow(row), use);
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async getConversionsByIds(
    conversionIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, CatalogConversionInfo>> {
    try {
      const uniqueIds = [...new Set(conversionIds)];
      if (uniqueIds.length === 0) {
        return new Map();
      }
      const db = resolveQueryable(this.pool, tx);
      const res = await db.query<ConversionRow>(
        `SELECT
           uc.conversion_id,
           uc.revision_no,
           uc.factor::text AS factor,
           uc.enabled,
           fu.unit_id AS from_unit_id,
           fu.code AS from_code,
           fu.name AS from_name,
           fu.dimension_code AS from_dimension_code,
           fu.status AS from_status,
           tu.unit_id AS to_unit_id,
           tu.code AS to_code,
           tu.name AS to_name,
           tu.dimension_code AS to_dimension_code,
           tu.status AS to_status
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         WHERE uc.conversion_id = ANY($1::uuid[])`,
        [uniqueIds]
      );
      const map = new Map<Id, CatalogConversionInfo>();
      for (const row of res.rows) {
        map.set(row.conversion_id, mapConversionRow(row));
      }
      return map;
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async findActiveIdentityConversions(
    standardUnitIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, ActiveIdentityConversion>> {
    try {
      const uniqueIds = [...new Set(standardUnitIds)];
      if (uniqueIds.length === 0) {
        return new Map();
      }
      const db = resolveQueryable(this.pool, tx);
      const res = await db.query<ConversionRow>(
        `SELECT
           uc.conversion_id,
           uc.revision_no,
           uc.factor::text AS factor,
           uc.enabled,
           fu.unit_id AS from_unit_id,
           fu.code AS from_code,
           fu.name AS from_name,
           fu.dimension_code AS from_dimension_code,
           fu.status AS from_status,
           tu.unit_id AS to_unit_id,
           tu.code AS to_code,
           tu.name AS to_name,
           tu.dimension_code AS to_dimension_code,
           tu.status AS to_status
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         WHERE uc.enabled = TRUE
           AND uc.from_unit_id = uc.to_unit_id
           AND uc.factor = 1
           AND fu.status = 'ACTIVE'
           AND tu.status = 'ACTIVE'
           AND uc.to_unit_id = ANY($1::uuid[])`,
        [uniqueIds]
      );

      const map = new Map<Id, ActiveIdentityConversion>();
      for (const row of res.rows) {
        const mapped = mapConversionRow(row);
        try {
          ConversionPolicy.validateConversion(mapped, 'NEW');
          map.set(row.to_unit_id, {
            conversionId: row.conversion_id,
            standardUnitId: row.to_unit_id,
            revisionNo: row.revision_no
          });
        } catch {
          // Ignore non-standard or invalid conversion entries
        }
      }
      return map;
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async normalize(input: FoodNormalizeInput, tx?: TxContext): Promise<NormalizedFoodInput> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const enteredName = input.enteredName.trim();
      if (enteredName.length < 1 || enteredName.length > MAX_NAME_LENGTH) {
        throw AppError.validationFailed('Tên thực phẩm phải từ 1 đến 200 ký tự.', [
          {
            field: 'enteredName',
            code: 'INVALID_LENGTH',
            message: `Tên thực phẩm phải dài từ 1 đến ${MAX_NAME_LENGTH} ký tự.`
          }
        ]);
      }

      let standardFood: FoodRow | null = null;
      if (input.foodId !== null) {
        const foodRes = await db.query<FoodRow>(
          `SELECT food_id, category_id, name, storage_guide, safety_reviewed, status, version_no
           FROM standard_food
           WHERE food_id = $1`,
          [input.foodId]
        );
        const food = foodRes.rows[0];
        if (!food || food.status !== 'ACTIVE') {
          throw AppError.validationFailed('Thực phẩm chuẩn không tồn tại hoặc đã ngừng sử dụng.', [
            {
              field: 'foodId',
              code: 'CONVERSION_UNAVAILABLE',
              message: 'Thực phẩm chuẩn phải đang ở trạng thái ACTIVE.'
            }
          ], 'CONVERSION_UNAVAILABLE');
        }
        standardFood = food;
      }

      // Food already verified ACTIVE above; pass null foodId to avoid querying standard_food a second time (B2-12)
      const standardQuantity = await this.toStandardQuantity(
        null,
        input.quantity,
        input.conversionId,
        'NEW',
        tx
      );

      let overrideCategoryId: Id | null = null;
      if (input.categoryOverrideId !== undefined && input.categoryOverrideId !== null) {
        const catRes = await db.query<{ category_id: string; status: CatalogStatus }>(
          `SELECT category_id, status
           FROM food_category
           WHERE category_id = $1`,
          [input.categoryOverrideId]
        );
        const cat = catRes.rows[0];
        if (!cat || cat.status !== 'ACTIVE') {
          throw AppError.validationFailed('Nhóm thực phẩm không hợp lệ hoặc đã ngừng hoạt động.', [
            {
              field: 'categoryOverrideId',
              code: 'INVALID_CATEGORY',
              message: 'Nhóm thực phẩm chọn không tồn tại hoặc không ở trạng thái ACTIVE.'
            }
          ]);
        }
        overrideCategoryId = cat.category_id;
      }

      if (standardFood !== null) {
        return {
          foodId: standardFood.food_id,
          enteredName,
          canonicalName: standardFood.name,
          categoryId: overrideCategoryId ?? standardFood.category_id,
          standardQuantity,
          isFreeText: false,
          needsModerationFlag: false
        };
      }

      // Free-text input: never auto-map alias to standard_food; default category to "OTHER" ("Khác")
      let resolvedCategoryId = overrideCategoryId;
      if (resolvedCategoryId === null) {
        const otherRes = await db.query<{ category_id: string }>(
          `SELECT category_id
           FROM food_category
           WHERE code = $1 AND status = 'ACTIVE'
           LIMIT 1`,
          [OTHER_CATEGORY_CODE]
        );
        const other = otherRes.rows[0];
        if (!other) {
          throw AppError.serviceUnavailable(
            'CATALOG_SOURCE_UNAVAILABLE',
            'Thiếu nhóm thực phẩm mặc định "Khác" trong danh mục nền.'
          );
        }
        resolvedCategoryId = other.category_id;
      }

      return {
        foodId: null,
        enteredName,
        canonicalName: enteredName,
        categoryId: resolvedCategoryId,
        standardQuantity,
        isFreeText: true,
        needsModerationFlag: true
      };
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async storageGuide(
    foodId: Id | null,
    categoryId: Id | null,
    tx?: TxContext
  ): Promise<StorageGuide> {
    try {
      const db = resolveQueryable(this.pool, tx);
      let effectiveCategoryId = categoryId;

      if (foodId !== null) {
        const foodRes = await db.query<{ storage_guide: string | null; category_id: string }>(
          `SELECT storage_guide, category_id
           FROM standard_food
           WHERE food_id = $1`,
          [foodId]
        );
        const food = foodRes.rows[0];
        if (food) {
          const text = food.storage_guide?.trim();
          if (text) {
            return { text, source: 'FOOD', referenceOnly: true };
          }
          if (effectiveCategoryId === null) {
            effectiveCategoryId = food.category_id;
          }
        }
      }

      if (effectiveCategoryId !== null) {
        const catRes = await db.query<{ storage_guide: string | null }>(
          `SELECT storage_guide
           FROM food_category
           WHERE category_id = $1`,
          [effectiveCategoryId]
        );
        const cat = catRes.rows[0];
        const text = cat?.storage_guide?.trim();
        if (text) {
          return { text, source: 'CATEGORY', referenceOnly: true };
        }
      }

      return {
        text: null,
        source: 'NONE',
        referenceOnly: true
      };
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async listActiveOptions(
    kind: CatalogOptionKind,
    filter: CatalogOptionFilter,
    page: PageQuery,
    tx?: TxContext
  ): Promise<Page<CatalogOption>> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const offset = (page.page - 1) * page.pageSize;
      const likePattern = filter.q ? `%${escapeLikePattern(filter.q)}%` : null;
      const capturedAt = this.clock.nowInstant();

      if (kind === 'FOOD') {
        const params: unknown[] = [];
        const conditions: string[] = [`sf.status = 'ACTIVE'`];

        if (filter.categoryId) {
          params.push(filter.categoryId);
          conditions.push(`sf.category_id = $${params.length}`);
        }
        if (likePattern) {
          params.push(likePattern);
          conditions.push(
            `dctl_unaccent_lower(sf.name) LIKE dctl_unaccent_lower($${params.length}) ESCAPE '\\'`
          );
        }

        const whereClause = conditions.join(' AND ');
        const countRes = await db.query<{ total: string }>(
          `SELECT COUNT(*)::text AS total FROM standard_food sf WHERE ${whereClause}`,
          params
        );
        const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

        const dataParams = [...params, page.pageSize, offset];
        const rowsRes = await db.query<{ food_id: string; name: string; category_id: string }>(
          `SELECT sf.food_id, sf.name, sf.category_id
           FROM standard_food sf
           WHERE ${whereClause}
           ORDER BY dctl_unaccent_lower(sf.name) ASC, sf.food_id ASC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          dataParams
        );

        const items: CatalogOption[] = rowsRes.rows.map((row) => ({
          id: row.food_id,
          label: row.name,
          categoryId: row.category_id
        }));

        return { items, page: page.page, pageSize: page.pageSize, total, capturedAt };
      }

      if (kind === 'CATEGORY') {
        const params: unknown[] = [];
        const conditions: string[] = [`fc.status = 'ACTIVE'`];

        if (likePattern) {
          params.push(likePattern);
          conditions.push(
            `dctl_unaccent_lower(fc.name) LIKE dctl_unaccent_lower($${params.length}) ESCAPE '\\'`
          );
        }

        const whereClause = conditions.join(' AND ');
        const countRes = await db.query<{ total: string }>(
          `SELECT COUNT(*)::text AS total FROM food_category fc WHERE ${whereClause}`,
          params
        );
        const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

        const dataParams = [...params, page.pageSize, offset];
        const rowsRes = await db.query<{ category_id: string; name: string }>(
          `SELECT fc.category_id, fc.name
           FROM food_category fc
           WHERE ${whereClause}
           ORDER BY dctl_unaccent_lower(fc.name) ASC, fc.category_id ASC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          dataParams
        );

        const items: CatalogOption[] = rowsRes.rows.map((row) => ({
          id: row.category_id,
          label: row.name
        }));

        return { items, page: page.page, pageSize: page.pageSize, total, capturedAt };
      }

      if (kind === 'DIETARY_RULE') {
        const params: unknown[] = [];
        const conditions: string[] = [`dr.status = 'ACTIVE'`];

        if (likePattern) {
          params.push(likePattern);
          conditions.push(
            `dctl_unaccent_lower(dr.name) LIKE dctl_unaccent_lower($${params.length}) ESCAPE '\\'`
          );
        }

        const whereClause = conditions.join(' AND ');
        const countRes = await db.query<{ total: string }>(
          `SELECT COUNT(*)::text AS total FROM dietary_rule dr WHERE ${whereClause}`,
          params
        );
        const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

        const dataParams = [...params, page.pageSize, offset];
        const rowsRes = await db.query<{
          rule_id: string;
          name: string;
          rule_kind: DietaryRuleKind;
        }>(
          `SELECT dr.rule_id, dr.name, dr.rule_kind
           FROM dietary_rule dr
           WHERE ${whereClause}
           ORDER BY dctl_unaccent_lower(dr.name) ASC, dr.rule_id ASC
           LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          dataParams
        );

        const items: CatalogOption[] = rowsRes.rows.map((row) => ({
          id: row.rule_id,
          label: row.name,
          ruleKind: row.rule_kind
        }));

        return { items, page: page.page, pageSize: page.pageSize, total, capturedAt };
      }

      // kind === 'CONVERSION'
      if (filter.foodId) {
        const foodRes = await db.query<{ food_id: string; status: CatalogStatus }>(
          `SELECT food_id, status FROM standard_food WHERE food_id = $1`,
          [filter.foodId]
        );
        const food = foodRes.rows[0];
        if (!food || food.status !== 'ACTIVE') {
          throw AppError.validationFailed('Thực phẩm lọc quy đổi không tồn tại hoặc đã ngừng dùng.', [
            {
              field: 'foodId',
              code: 'INVALID',
              message: 'Thực phẩm không tồn tại hoặc không ở trạng thái ACTIVE.'
            }
          ]);
        }
      }

      const params: unknown[] = [];
      const conditions: string[] = [
        `uc.enabled = TRUE`,
        `fu.status = 'ACTIVE'`,
        `tu.status = 'ACTIVE'`,
        `fu.dimension_code = tu.dimension_code`,
        `(
          (tu.dimension_code = 'MASS' AND LOWER(tu.code) = 'g')
          OR (tu.dimension_code = 'VOLUME' AND LOWER(tu.code) = 'ml')
          OR (tu.dimension_code ~ '^COUNT_[A-Z0-9_]+$' AND uc.from_unit_id = uc.to_unit_id)
        )`
      ];

      if (likePattern) {
        params.push(likePattern);
        const idx = params.length;
        conditions.push(
          `(
            dctl_unaccent_lower(fu.name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\'
            OR dctl_unaccent_lower(fu.code) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\'
            OR dctl_unaccent_lower(tu.name) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\'
            OR dctl_unaccent_lower(tu.code) LIKE dctl_unaccent_lower($${idx}) ESCAPE '\\'
          )`
        );
      }

      const whereClause = conditions.join(' AND ');
      const countRes = await db.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         WHERE ${whereClause}`,
        params
      );
      const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

      const dataParams = [...params, page.pageSize, offset];
      const rowsRes = await db.query<{
        conversion_id: string;
        from_unit_id: string;
        from_code: string;
        from_name: string;
        to_unit_id: string;
        to_code: string;
        dimension_code: string;
      }>(
        `SELECT
           uc.conversion_id,
           fu.unit_id AS from_unit_id,
           fu.code AS from_code,
           fu.name AS from_name,
           tu.unit_id AS to_unit_id,
           tu.code AS to_code,
           fu.dimension_code
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         WHERE ${whereClause}
         ORDER BY dctl_unaccent_lower(fu.name) ASC, uc.conversion_id ASC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        dataParams
      );

      const items: CatalogOption[] = rowsRes.rows.map((row) => ({
        id: row.conversion_id,
        label:
          row.from_unit_id === row.to_unit_id
            ? `${row.from_name} (${row.from_code})`
            : `${row.from_name} (${row.from_code} → ${row.to_code})`,
        fromUnitId: row.from_unit_id,
        standardUnitId: row.to_unit_id,
        dimensionCode: row.dimension_code
      }));

      return { items, page: page.page, pageSize: page.pageSize, total, capturedAt };
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async validateRecipeDraft(
    draft: RecipeDraftInput,
    tx?: TxContext
  ): Promise<RecipeValidationResult> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const errors: FieldError[] = [];
      const normalizedIngredients: NormalizedRecipeDraftIngredient[] = [];

      const title = draft.title.trim();
      if (title.length < 1 || title.length > MAX_NAME_LENGTH) {
        errors.push({
          field: 'title',
          code: 'INVALID_LENGTH',
          message: `Tên công thức phải dài từ 1 đến ${MAX_NAME_LENGTH} ký tự.`
        });
      }

      try {
        const servings = parseDecimalInput(draft.baseServings, 'baseServings', {
          allowZero: false,
          allowNegative: false
        });
        roundHalfUp6(servings, {
          allowZero: false,
          allowNegative: false,
          fieldName: 'baseServings'
        });
      } catch (error) {
        if (error instanceof AppError && error.fieldErrors) {
          errors.push(...error.fieldErrors);
        } else {
          errors.push({
            field: 'baseServings',
            code: 'INVALID_DECIMAL',
            message: 'Khẩu phần gốc phải là số dương hợp lệ.'
          });
        }
      }

      if (draft.ingredients.length < 1 || draft.ingredients.length > MAX_LIST_ITEMS) {
        errors.push({
          field: 'ingredients',
          code: 'INVALID_COUNT',
          message: `Công thức phải có từ 1 đến ${MAX_LIST_ITEMS} nguyên liệu.`
        });
      } else {
        for (let i = 0; i < draft.ingredients.length; i += 1) {
          const item = draft.ingredients[i]!;
          try {
            const std = await this.toStandardQuantity(
              item.foodId,
              item.quantity,
              item.conversionId,
              'NEW',
              tx
            );
            normalizedIngredients.push({
              foodId: item.foodId,
              quantity: item.quantity,
              conversionId: item.conversionId,
              standardQuantity: std
            });
          } catch (error) {
            if (error instanceof AppError) {
              errors.push({
                field: `ingredients[${i}]`,
                code: error.code,
                message: error.message
              });
            } else {
              throw error;
            }
          }
        }
      }

      if (draft.steps.length < 1 || draft.steps.length > MAX_LIST_ITEMS) {
        errors.push({
          field: 'steps',
          code: 'INVALID_COUNT',
          message: `Công thức phải có từ 1 đến ${MAX_LIST_ITEMS} bước thực hiện.`
        });
      } else {
        for (let i = 0; i < draft.steps.length; i += 1) {
          const step = draft.steps[i]!.trim();
          if (step.length < 1 || step.length > MAX_STEP_LENGTH) {
            errors.push({
              field: `steps[${i}]`,
              code: 'INVALID_LENGTH',
              message: `Mỗi bước thực hiện phải dài từ 1 đến ${MAX_STEP_LENGTH} ký tự.`
            });
          }
        }
      }

      if (draft.ruleIds && draft.ruleIds.length > 0) {
        const uniqueRuleIds = [...new Set(draft.ruleIds)];
        const ruleRes = await db.query<{ rule_id: string; status: CatalogStatus }>(
          `SELECT rule_id, status
           FROM dietary_rule
           WHERE rule_id = ANY($1::uuid[])`,
          [uniqueRuleIds]
        );
        const activeRuleSet = new Set(
          ruleRes.rows.filter((r) => r.status === 'ACTIVE').map((r) => r.rule_id)
        );
        for (let i = 0; i < draft.ruleIds.length; i += 1) {
          const ruleId = draft.ruleIds[i]!;
          if (!activeRuleSet.has(ruleId)) {
            errors.push({
              field: `ruleIds[${i}]`,
              code: 'INVALID_RULE',
              message: 'Quy tắc ăn uống không tồn tại hoặc đã ngừng hoạt động.'
            });
          }
        }
      }

      return {
        valid: errors.length === 0,
        errors,
        normalizedIngredients: errors.length === 0 ? normalizedIngredients : []
      };
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async checkRuleEvidence(
    foodIds: readonly Id[],
    ruleIds: readonly Id[],
    tx?: TxContext
  ): Promise<RuleEvidence> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const uniqueFoodIds = [...new Set(foodIds)];
      const uniqueRuleIds = [...new Set(ruleIds)];

      const foodMap = new Map<Id, FoodRow>();
      if (uniqueFoodIds.length > 0) {
        const foodRes = await db.query<FoodRow>(
          `SELECT food_id, category_id, name, storage_guide, safety_reviewed, status, version_no
           FROM standard_food
           WHERE food_id = ANY($1::uuid[])`,
          [uniqueFoodIds]
        );
        for (const row of foodRes.rows) {
          foodMap.set(row.food_id, row);
        }
      }

      const ruleMap = new Map<Id, DietaryRuleRow>();
      if (uniqueRuleIds.length > 0) {
        const ruleRes = await db.query<DietaryRuleRow>(
          `SELECT
             rule_id, name, rule_kind, allergen_food_id, allergen_category_id,
             evaluator_key, status, version_no
           FROM dietary_rule
           WHERE rule_id = ANY($1::uuid[])`,
          [uniqueRuleIds]
        );
        for (const row of ruleRes.rows) {
          ruleMap.set(row.rule_id, row);
        }
      }

      const foodRuleMap = new Map<string, FoodRuleRow>();
      if (uniqueFoodIds.length > 0 && uniqueRuleIds.length > 0) {
        const frRes = await db.query<FoodRuleRow>(
          `SELECT food_id, rule_id, assessment, version_no
           FROM food_rule
           WHERE food_id = ANY($1::uuid[]) AND rule_id = ANY($2::uuid[])`,
          [uniqueFoodIds, uniqueRuleIds]
        );
        for (const row of frRes.rows) {
          foodRuleMap.set(`${row.food_id}:${row.rule_id}`, row);
        }
      }

      const missingFoodIds = uniqueFoodIds.filter((id) => !foodMap.has(id));
      const missingRuleIds = uniqueRuleIds.filter((id) => !ruleMap.has(id));

      const ruleVersions: RuleVersionInfo[] = uniqueRuleIds
        .map((id) => ruleMap.get(id))
        .filter((r): r is DietaryRuleRow => r !== undefined)
        .map((r) => ({
          ruleId: r.rule_id,
          version: r.version_no,
          status: r.status,
          ruleKind: r.rule_kind,
          hasEvaluator: Boolean(
            r.evaluator_key?.trim() || r.allergen_food_id || r.allergen_category_id
          )
        }));

      const entries: RuleEvidenceEntry[] = [];
      for (const foodId of uniqueFoodIds) {
        const food = foodMap.get(foodId);
        for (const ruleId of uniqueRuleIds) {
          const rule = ruleMap.get(ruleId);
          const evidence = foodRuleMap.get(`${foodId}:${ruleId}`);

          let verdict: RuleEvidenceVerdict = 'UNKNOWN';
          if (food && food.status === 'ACTIVE' && rule && rule.status === 'ACTIVE') {
            if (evidence) {
              verdict = evidence.assessment;
            } else if (
              rule.rule_kind === 'ALLERGEN' &&
              ((rule.allergen_food_id !== null && rule.allergen_food_id === food.food_id) ||
                (rule.allergen_category_id !== null &&
                  rule.allergen_category_id === food.category_id))
            ) {
              verdict = 'CONTAINS';
            } else {
              // Missing FOOD_RULE evidence is strictly UNKNOWN (never assumed safe)
              verdict = 'UNKNOWN';
            }
          }

          entries.push({
            foodId,
            ruleId,
            verdict,
            foodVersion: food?.version_no ?? null,
            ruleVersion: rule?.version_no ?? null,
            evidenceVersion: evidence?.version_no ?? null
          });
        }
      }

      return {
        entries,
        ruleVersions,
        missingFoodIds,
        missingRuleIds
      };
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async validateStandard(
    ref: StandardCatalogRef,
    tx?: TxContext
  ): Promise<StandardValidationResult> {
    try {
      const db = resolveQueryable(this.pool, tx);
      const use: ConversionUseMode = ref.use ?? 'NEW';

      if (ref.kind === 'FOOD') {
        const res = await db.query<{ status: CatalogStatus; version_no: number }>(
          `SELECT status, version_no FROM standard_food WHERE food_id = $1`,
          [ref.id]
        );
        const row = res.rows[0];
        if (!row) {
          return { valid: false, reasonCode: 'NOT_FOUND' };
        }
        const valid = use === 'HISTORICAL' || row.status === 'ACTIVE';
        return {
          valid,
          status: row.status,
          version: row.version_no,
          ...(valid ? {} : { reasonCode: 'INACTIVE' })
        };
      }

      if (ref.kind === 'CATEGORY') {
        const res = await db.query<{ status: CatalogStatus; version_no: number }>(
          `SELECT status, version_no FROM food_category WHERE category_id = $1`,
          [ref.id]
        );
        const row = res.rows[0];
        if (!row) {
          return { valid: false, reasonCode: 'NOT_FOUND' };
        }
        const valid = use === 'HISTORICAL' || row.status === 'ACTIVE';
        return {
          valid,
          status: row.status,
          version: row.version_no,
          ...(valid ? {} : { reasonCode: 'INACTIVE' })
        };
      }

      if (ref.kind === 'UNIT') {
        const res = await db.query<{ status: CatalogStatus; version_no: number }>(
          `SELECT status, version_no FROM measurement_unit WHERE unit_id = $1`,
          [ref.id]
        );
        const row = res.rows[0];
        if (!row) {
          return { valid: false, reasonCode: 'NOT_FOUND' };
        }
        const valid = use === 'HISTORICAL' || row.status === 'ACTIVE';
        return {
          valid,
          status: row.status,
          version: row.version_no,
          ...(valid ? {} : { reasonCode: 'INACTIVE' })
        };
      }

      if (ref.kind === 'DIETARY_RULE') {
        const res = await db.query<{ status: CatalogStatus; version_no: number }>(
          `SELECT status, version_no FROM dietary_rule WHERE rule_id = $1`,
          [ref.id]
        );
        const row = res.rows[0];
        if (!row) {
          return { valid: false, reasonCode: 'NOT_FOUND' };
        }
        const valid = use === 'HISTORICAL' || row.status === 'ACTIVE';
        return {
          valid,
          status: row.status,
          version: row.version_no,
          ...(valid ? {} : { reasonCode: 'INACTIVE' })
        };
      }

      // kind === 'CONVERSION'
      const convRes = await db.query<ConversionRow>(
        `SELECT
           uc.conversion_id,
           uc.revision_no,
           uc.factor::text AS factor,
           uc.enabled,
           fu.unit_id AS from_unit_id,
           fu.code AS from_code,
           fu.name AS from_name,
           fu.dimension_code AS from_dimension_code,
           fu.status AS from_status,
           tu.unit_id AS to_unit_id,
           tu.code AS to_code,
           tu.name AS to_name,
           tu.dimension_code AS to_dimension_code,
           tu.status AS to_status
         FROM unit_conversion uc
         JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
         JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
         WHERE uc.conversion_id = $1`,
        [ref.id]
      );
      const row = convRes.rows[0];
      if (!row) {
        return { valid: false, reasonCode: 'NOT_FOUND' };
      }

      try {
        ConversionPolicy.validateConversion(mapConversionRow(row), use);
        return {
          valid: true,
          enabled: row.enabled,
          version: row.revision_no
        };
      } catch (error) {
        if (error instanceof AppError) {
          return {
            valid: false,
            enabled: row.enabled,
            version: row.revision_no,
            reasonCode: error.code
          };
        }
        throw error;
      }
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async getFoodsByIds(
    foodIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, CatalogFoodInfo>> {
    try {
      const uniqueIds = [...new Set(foodIds)];
      if (uniqueIds.length === 0) {
        return new Map();
      }
      const db = resolveQueryable(this.pool, tx);
      const res = await db.query<{
        food_id: string;
        category_id: string;
        code: string;
        name: string;
        status: CatalogStatus;
        safety_reviewed: boolean;
        version_no: number;
      }>(
        `SELECT food_id, category_id, code, name, status, safety_reviewed, version_no
         FROM standard_food
         WHERE food_id = ANY($1::uuid[])`,
        [uniqueIds]
      );

      const map = new Map<Id, CatalogFoodInfo>();
      for (const row of res.rows) {
        map.set(row.food_id, {
          foodId: row.food_id,
          categoryId: row.category_id,
          code: row.code,
          name: row.name,
          status: row.status,
          safetyReviewed: row.safety_reviewed,
          version: row.version_no
        });
      }
      return map;
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async getUnitsByIds(
    unitIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, CatalogUnitInfo>> {
    try {
      const uniqueIds = [...new Set(unitIds)];
      if (uniqueIds.length === 0) {
        return new Map();
      }
      const db = resolveQueryable(this.pool, tx);
      const res = await db.query<{
        unit_id: string;
        code: string;
        name: string;
        dimension_code: string;
        status: CatalogStatus;
        version_no: number;
      }>(
        `SELECT unit_id, code, name, dimension_code, status, version_no
         FROM measurement_unit
         WHERE unit_id = ANY($1::uuid[])`,
        [uniqueIds]
      );

      const map = new Map<Id, CatalogUnitInfo>();
      for (const row of res.rows) {
        map.set(row.unit_id, {
          unitId: row.unit_id,
          code: row.code,
          name: row.name,
          dimensionCode: row.dimension_code,
          status: row.status,
          version: row.version_no
        });
      }
      return map;
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async getDietaryRulesByIds(
    ruleIds: readonly Id[],
    tx?: TxContext
  ): Promise<ReadonlyMap<Id, CatalogDietaryRuleInfo>> {
    try {
      const uniqueIds = [...new Set(ruleIds)];
      if (uniqueIds.length === 0) {
        return new Map();
      }
      const db = resolveQueryable(this.pool, tx);
      const res = await db.query<{
        rule_id: string;
        code: string;
        name: string;
        rule_kind: DietaryRuleKind;
        allergen_food_id: string | null;
        allergen_category_id: string | null;
        evaluator_key: string | null;
        status: CatalogStatus;
        version_no: number;
      }>(
        `SELECT
           rule_id, code, name, rule_kind, allergen_food_id, allergen_category_id,
           evaluator_key, status, version_no
         FROM dietary_rule
         WHERE rule_id = ANY($1::uuid[])`,
        [uniqueIds]
      );

      const map = new Map<Id, CatalogDietaryRuleInfo>();
      for (const row of res.rows) {
        map.set(row.rule_id, {
          ruleId: row.rule_id,
          code: row.code,
          name: row.name,
          ruleKind: row.rule_kind,
          status: row.status,
          version: row.version_no,
          hasEvaluator: Boolean(
            row.evaluator_key?.trim() || row.allergen_food_id || row.allergen_category_id
          )
        });
      }
      return map;
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }

  async resolveAiIngredients(
    items: readonly RawAiCatalogIngredientRef[],
    tx?: TxContext
  ): Promise<readonly ResolvedAiCatalogIngredient[]> {
    try {
      if (items.length === 0) {
        return [];
      }
      const db = resolveQueryable(this.pool, tx);

      const normalizedNames = [
        ...new Set(items.map((i) => i.name.trim().normalize('NFC').toLowerCase()))
      ].filter((n) => n.length > 0);

      const normalizedUnitCodes = [
        ...new Set(items.map((i) => i.unitCode.trim().toLowerCase()))
      ].filter((c) => c.length > 0);

      const foodsByNormName = new Map<string, Array<{ foodId: Id; name: string }>>();
      const foodsByUnaccentName = new Map<string, Array<{ foodId: Id; name: string }>>();
      if (normalizedNames.length > 0) {
        const foodRes = await db.query<{
          food_id: string;
          name: string;
          unaccent_name: string;
        }>(
          `SELECT food_id, name, dctl_unaccent_lower(name) AS unaccent_name
           FROM standard_food
           WHERE status = 'ACTIVE'
             AND (
               LOWER(NORMALIZE(BTRIM(name), NFC)) = ANY($1::text[])
               OR dctl_unaccent_lower(name) = ANY(
                 SELECT dctl_unaccent_lower(q) FROM UNNEST($1::text[]) AS q
               )
             )
           ORDER BY food_id ASC`,
          [normalizedNames]
        );
        for (const row of foodRes.rows) {
          const exactKey = row.name.trim().normalize('NFC').toLowerCase();
          const exactBucket = foodsByNormName.get(exactKey) ?? [];
          exactBucket.push({ foodId: row.food_id, name: row.name });
          foodsByNormName.set(exactKey, exactBucket);

          const unaccentBucket = foodsByUnaccentName.get(row.unaccent_name) ?? [];
          unaccentBucket.push({ foodId: row.food_id, name: row.name });
          foodsByUnaccentName.set(row.unaccent_name, unaccentBucket);
        }
      }

      const convByUnitCode = new Map<
        string,
        Array<{ conversionId: Id; standardUnitId: Id; unitLabel: string; factor: DecimalString }>
      >();
      if (normalizedUnitCodes.length > 0) {
        const convRes = await db.query<ConversionRow>(
          `SELECT
             uc.conversion_id,
             uc.revision_no,
             uc.factor::text AS factor,
             uc.enabled,
             fu.unit_id AS from_unit_id,
             fu.code AS from_code,
             fu.name AS from_name,
             fu.dimension_code AS from_dimension_code,
             fu.status AS from_status,
             tu.unit_id AS to_unit_id,
             tu.code AS to_code,
             tu.name AS to_name,
             tu.dimension_code AS to_dimension_code,
             tu.status AS to_status
           FROM unit_conversion uc
           JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
           JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
           WHERE uc.enabled = TRUE
             AND fu.status = 'ACTIVE'
             AND tu.status = 'ACTIVE'
             AND LOWER(BTRIM(fu.code)) = ANY($1::text[])
           ORDER BY uc.conversion_id ASC`,
          [normalizedUnitCodes]
        );

        for (const row of convRes.rows) {
          const mapped = mapConversionRow(row);
          try {
            ConversionPolicy.validateConversion(mapped, 'NEW');
            const key = row.from_code.trim().toLowerCase();
            const bucket = convByUnitCode.get(key) ?? [];
            bucket.push({
              conversionId: row.conversion_id,
              standardUnitId: row.to_unit_id,
              unitLabel: row.to_code,
              factor: row.factor
            });
            convByUnitCode.set(key, bucket);
          } catch {
            // Skip conversions whose destination is not a standard target unit
          }
        }
      }

      const unaccentJs = (raw: string): string =>
        raw
          .trim()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[đĐ]/g, 'd')
          .toLowerCase();

      return items.map((item) => {
        const nameKey = item.name.trim().normalize('NFC').toLowerCase();
        const unaccentKey = unaccentJs(item.name);
        const unitKey = item.unitCode.trim().toLowerCase();

        // Exact NFC match first; fall back to unique Vietnamese unaccented match (B2-08)
        const matchedFoods = foodsByNormName.get(nameKey) ?? foodsByUnaccentName.get(unaccentKey);
        // Never auto-disambiguate if >= 2 ACTIVE standard foods share the normalized name
        const uniqueFood =
          matchedFoods && matchedFoods.length === 1 ? matchedFoods[0]! : null;

        const matchedConvs = convByUnitCode.get(unitKey);
        const uniqueConv =
          matchedConvs && matchedConvs.length === 1 ? matchedConvs[0]! : null;

        return {
          foodId: uniqueFood ? uniqueFood.foodId : null,
          foodName: uniqueFood ? uniqueFood.name : null,
          conversionId: uniqueConv ? uniqueConv.conversionId : null,
          standardUnitId: uniqueConv ? uniqueConv.standardUnitId : null,
          unitLabel: uniqueConv ? uniqueConv.unitLabel : null,
          factor: uniqueConv ? uniqueConv.factor : null
        };
      });
    } catch (error) {
      wrapCatalogSourceError(error);
    }
  }
}
