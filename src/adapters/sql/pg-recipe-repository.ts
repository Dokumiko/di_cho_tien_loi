import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type {
  AdditionalRuleInput,
  AiContext,
  AiSuggestionSourceKind,
  CandidateValidationStatus,
  RawCandidate,
  RawCandidateRuleTag
} from '../../contracts/ai-recipes.js';
import type { FoodRuleAssessment } from '../../contracts/catalog.js';
import type { BusinessDate, Caller, Id, ScopeAccess, Version } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { ConstraintStrength } from '../../contracts/profile.js';
import type {
  AiCandidateRefRecord,
  DishRef,
  InsertPersonalRecipeInput,
  RecipeHeader,
  RecipeIngredientRecord,
  RecipeLibrarySummary,
  RecipeLibraryWritePort,
  RecipeOrigin,
  RecipeRecord,
  RecipeRef,
  RecipeRepoSearchFilter,
  RecipeRepository,
  RecipeStatus,
  RecipeStepRecord,
  RecipeVersionRefRecord,
  RecipeVersionView,
  RecipeVisibilityRecord,
  SavedRecipe,
  StoredCandidateIngredientRecord,
  ValidatedRecipe
} from '../../contracts/recipes.js';
import type { TxContext } from '../../contracts/tx.js';
import { formatCanonicalDecimal } from '../../domain/shared/decimal.js';
import { acquireCatalogSharedLock, type PgQueryable } from './catalog-lock.js';
import { rethrowMappedUniqueViolation } from './pg-errors.js';
import { getPgClient, resolveQueryable } from './pg-tx-manager.js';
import { buildContainsLikePattern } from './sql-search-utils.js';
import { toIsoInstant } from './sql-instant.js';

/**
 * PostgreSQL RecipeRepository & H4 RecipeLibraryWritePort adapter
 * (TKCT-BT-1.0, CD-03, CSDL §5.4, SQ-10, SQ-12, H4, [BT-R02]).
 */

type Queryable = PgQueryable;

const NOT_FOUND_MESSAGE = 'Không tìm thấy công thức hoặc bạn không còn quyền truy cập.';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.';

interface RecipeHeaderRow {
  recipe_id: string;
  recipe_version_id: string;
  revision_no: number;
  owner_scope_id: string | null;
  origin: RecipeOrigin;
  status: RecipeStatus;
  version_no: number;
  title: string;
  base_servings: string;
  safety_reviewed: boolean;
  created_at: Date | string;
}

interface RecipeIngredientRow {
  recipe_version_id: string;
  ingredient_no: number;
  food_id: string;
  food_name: string;
  quantity: string;
  conversion_id: string;
  standard_unit_id: string;
  unit_label: string;
  conversion_factor: string;
}

interface RecipeStepRow {
  recipe_version_id: string;
  step_no: number;
  instruction: string;
}

function toBusinessDateString(value: Date | string | null): BusinessDate | null {
  if (value === null) {
    return null;
  }
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, '0');
  const d = String(value.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export class PostgresRecipeRepository implements RecipeRepository, RecipeLibraryWritePort {
  constructor(private readonly pool: Pool) {}

  private queryable(tx?: TxContext): Queryable {
    return resolveQueryable(this.pool, tx);
  }

  async acquireCatalogSharedLock(tx: TxContext): Promise<void> {
    await acquireCatalogSharedLock(getPgClient(tx));
  }

  async searchInScope(
    access: ScopeAccess,
    filter: RecipeRepoSearchFilter,
    tx?: TxContext
  ): Promise<readonly RecipeRecord[]> {
    const db = this.queryable(tx);
    const params: unknown[] = [access.scopeId];
    const whereClauses: string[] = [
      `r.status = 'ACTIVE'`,
      `(r.origin = 'CURATED' AND r.owner_scope_id IS NULL OR r.owner_scope_id = $1)`
    ];

    const trimmedQ = filter.q?.trim();
    if (trimmedQ && trimmedQ.length > 0) {
      params.push(buildContainsLikePattern(trimmedQ));
      const qIdx = params.length;
      whereClauses.push(`(
        dctl_unaccent_lower(rv.title) LIKE dctl_unaccent_lower($${qIdx}) ESCAPE '\\'
        OR EXISTS (
          SELECT 1
          FROM recipe_ingredient ri_q
          JOIN standard_food sf_q ON sf_q.food_id = ri_q.food_id
          WHERE ri_q.recipe_version_id = rv.recipe_version_id
            AND dctl_unaccent_lower(sf_q.name) LIKE dctl_unaccent_lower($${qIdx}) ESCAPE '\\'
        )
      )`);
    }

    if (filter.foodIds && filter.foodIds.length > 0) {
      const uniqueFoodIds = [...new Set(filter.foodIds)];
      params.push(uniqueFoodIds);
      const fIdx = params.length;
      params.push(uniqueFoodIds.length);
      const countIdx = params.length;
      whereClauses.push(`(
        SELECT COUNT(DISTINCT ri_f.food_id)
        FROM recipe_ingredient ri_f
        WHERE ri_f.recipe_version_id = rv.recipe_version_id
          AND ri_f.food_id = ANY($${fIdx}::uuid[])
      ) = $${countIdx}`);
    }

    const headerResult = await db.query<RecipeHeaderRow>(
      `SELECT
         r.recipe_id,
         rv.recipe_version_id,
         rv.revision_no,
         r.owner_scope_id,
         r.origin,
         r.status,
         r.version_no,
         rv.title,
         rv.base_servings::text AS base_servings,
         rv.safety_reviewed,
         rv.created_at
       FROM recipe r
       JOIN LATERAL (
         SELECT
           rv_inner.recipe_version_id,
           rv_inner.revision_no,
           rv_inner.title,
           rv_inner.base_servings,
           rv_inner.safety_reviewed,
           rv_inner.created_at
         FROM recipe_version rv_inner
         WHERE rv_inner.recipe_id = r.recipe_id
         ORDER BY rv_inner.revision_no DESC
         LIMIT 1
       ) rv ON TRUE
       WHERE ${whereClauses.join(' AND ')}
       ORDER BY r.recipe_id ASC`,
      params
    );

    if (headerResult.rows.length === 0) {
      return [];
    }

    return this.hydrateRecipes(db, headerResult.rows, false);
  }

  async findActiveByIdInScope(
    access: ScopeAccess,
    recipeId: Id,
    tx?: TxContext
  ): Promise<RecipeRecord | null> {
    const db = this.queryable(tx);
    const headerResult = await db.query<RecipeHeaderRow>(
      `SELECT
         r.recipe_id,
         rv.recipe_version_id,
         rv.revision_no,
         r.owner_scope_id,
         r.origin,
         r.status,
         r.version_no,
         rv.title,
         rv.base_servings::text AS base_servings,
         rv.safety_reviewed,
         rv.created_at
       FROM recipe r
       JOIN LATERAL (
         SELECT
           rv_inner.recipe_version_id,
           rv_inner.revision_no,
           rv_inner.title,
           rv_inner.base_servings,
           rv_inner.safety_reviewed,
           rv_inner.created_at
         FROM recipe_version rv_inner
         WHERE rv_inner.recipe_id = r.recipe_id
         ORDER BY rv_inner.revision_no DESC
         LIMIT 1
       ) rv ON TRUE
       WHERE r.recipe_id = $1
         AND r.status = 'ACTIVE'
         AND (r.origin = 'CURATED' AND r.owner_scope_id IS NULL OR r.owner_scope_id = $2)
       LIMIT 1`,
      [recipeId, access.scopeId]
    );

    const row = headerResult.rows[0];
    if (!row) {
      return null;
    }

    const hydrated = await this.hydrateRecipes(db, [row], true);
    return hydrated[0] ?? null;
  }

  async findFallback(
    _access: ScopeAccess,
    context: AiContext,
    tx: TxContext
  ): Promise<readonly RawCandidate[]> {
    if (context.availableFoodIds.length === 0) {
      return [];
    }

    const db = this.queryable(tx);
    const headerResult = await db.query<RecipeHeaderRow>(
      `SELECT
         r.recipe_id,
         rv.recipe_version_id,
         rv.revision_no,
         r.owner_scope_id,
         r.origin,
         r.status,
         r.version_no,
         rv.title,
         rv.base_servings::text AS base_servings,
         rv.safety_reviewed,
         rv.created_at
       FROM recipe r
       JOIN LATERAL (
         SELECT
           rv_inner.recipe_version_id,
           rv_inner.revision_no,
           rv_inner.title,
           rv_inner.base_servings,
           rv_inner.safety_reviewed,
           rv_inner.created_at
         FROM recipe_version rv_inner
         WHERE rv_inner.recipe_id = r.recipe_id
         ORDER BY rv_inner.revision_no DESC
         LIMIT 1
       ) rv ON TRUE
       WHERE r.origin = 'CURATED'
         AND r.owner_scope_id IS NULL
         AND r.status = 'ACTIVE'
         AND EXISTS (
           SELECT 1
           FROM recipe_ingredient ri_match
           WHERE ri_match.recipe_version_id = rv.recipe_version_id
             AND ri_match.food_id = ANY($1::uuid[])
         )
       ORDER BY (
         SELECT COUNT(DISTINCT ri_cnt.food_id)
         FROM recipe_ingredient ri_cnt
         WHERE ri_cnt.recipe_version_id = rv.recipe_version_id
           AND ri_cnt.food_id = ANY($1::uuid[])
       ) DESC, r.recipe_id ASC
       LIMIT 10`,
      [context.availableFoodIds]
    );

    if (headerResult.rows.length === 0) {
      return [];
    }

    const versionIds = headerResult.rows.map((h) => h.recipe_version_id);

    const ingRes = await db.query<{
      recipe_version_id: string;
      ingredient_no: number;
      food_id: string;
      food_name: string;
      quantity: string;
      conversion_id: string;
      from_unit_code: string;
      standard_unit_id: string;
      unit_label: string;
    }>(
      `SELECT
         ri.recipe_version_id,
         ri.ingredient_no,
         ri.food_id,
         sf.name AS food_name,
         ri.quantity::text AS quantity,
         ri.conversion_id,
         from_u.code AS from_unit_code,
         uc.to_unit_id AS standard_unit_id,
         CASE WHEN to_u.owner_scope_id IS NULL THEN to_u.code ELSE to_u.name END AS unit_label
       FROM recipe_ingredient ri
       JOIN standard_food sf ON sf.food_id = ri.food_id
       JOIN unit_conversion uc ON uc.conversion_id = ri.conversion_id
       JOIN measurement_unit from_u ON from_u.unit_id = uc.from_unit_id
       JOIN measurement_unit to_u ON to_u.unit_id = uc.to_unit_id
       WHERE ri.recipe_version_id = ANY($1::uuid[])
       ORDER BY ri.recipe_version_id ASC, ri.ingredient_no ASC`,
      [versionIds]
    );

    const stepsRes = await db.query<RecipeStepRow>(
      `SELECT
         rs.recipe_version_id,
         rs.step_no,
         rs.instruction
       FROM recipe_step rs
       WHERE rs.recipe_version_id = ANY($1::uuid[])
       ORDER BY rs.recipe_version_id ASC, rs.step_no ASC`,
      [versionIds]
    );

    const rulesRes = await db.query<{
      recipe_version_id: string;
      rule_id: string;
      assessment: FoodRuleAssessment;
    }>(
      `SELECT
         rr.recipe_version_id,
         rr.rule_id,
         rr.assessment
       FROM recipe_rule rr
       WHERE rr.recipe_version_id = ANY($1::uuid[])
       ORDER BY rr.recipe_version_id ASC, rr.rule_id ASC`,
      [versionIds]
    );

    const ingsByVersion = new Map<string, RawCandidate['ingredients'][number][]>();
    for (const row of ingRes.rows) {
      const list = ingsByVersion.get(row.recipe_version_id) ?? [];
      list.push({
        name: row.food_name,
        quantity: formatCanonicalDecimal(row.quantity),
        unitCode: row.from_unit_code,
        foodId: row.food_id,
        conversionId: row.conversion_id,
        standardUnitId: row.standard_unit_id,
        unitLabel: row.unit_label
      });
      ingsByVersion.set(row.recipe_version_id, list);
    }

    const stepsByVersion = new Map<string, string[]>();
    for (const row of stepsRes.rows) {
      const list = stepsByVersion.get(row.recipe_version_id) ?? [];
      list.push(row.instruction);
      stepsByVersion.set(row.recipe_version_id, list);
    }

    const rulesByVersion = new Map<string, RawCandidateRuleTag[]>();
    for (const row of rulesRes.rows) {
      const list = rulesByVersion.get(row.recipe_version_id) ?? [];
      list.push({
        ruleId: row.rule_id,
        assessment: row.assessment
      });
      rulesByVersion.set(row.recipe_version_id, list);
    }

    return headerResult.rows.map((h) => ({
      sourceKind: 'FALLBACK',
      fallbackRecipeVersionId: h.recipe_version_id,
      title: h.title,
      baseServings: formatCanonicalDecimal(h.base_servings),
      ingredients: ingsByVersion.get(h.recipe_version_id) ?? [],
      steps: stepsByVersion.get(h.recipe_version_id) ?? [],
      recipeRules: rulesByVersion.get(h.recipe_version_id) ?? []
    }));
  }

  /**
   * H4 `RecipeRepository.findReference` — loads a `RECIPE_VERSION` or `AI_CANDIDATE`
   * with all metadata needed by `RecipeSourceReader.resolveForPlan`.
   */
  async findReference(
    _access: ScopeAccess,
    source: DishRef,
    tx?: TxContext
  ): Promise<RecipeRef | null> {
    const db = this.queryable(tx);

    if (source.recipeVersionId) {
      const res = await db.query<RecipeHeaderRow & { latest_revision_no: number }>(
        `SELECT
           r.recipe_id,
           rv.recipe_version_id,
           rv.revision_no,
           (
             SELECT MAX(rv_max.revision_no)
             FROM recipe_version rv_max
             WHERE rv_max.recipe_id = r.recipe_id
           ) AS latest_revision_no,
           r.owner_scope_id,
           r.origin,
           r.status,
           r.version_no,
           rv.title,
           rv.base_servings::text AS base_servings,
           rv.safety_reviewed,
           rv.created_at
         FROM recipe_version rv
         JOIN recipe r ON r.recipe_id = rv.recipe_id
         WHERE rv.recipe_version_id = $1
         LIMIT 1`,
        [source.recipeVersionId]
      );

      const row = res.rows[0];
      if (!row) {
        return null;
      }

      const [hydrated] = await this.hydrateRecipes(db, [row], true);
      if (!hydrated) {
        return null;
      }

      const rulesRes = await db.query<{ rule_id: string; assessment: FoodRuleAssessment }>(
        `SELECT rule_id, assessment
         FROM recipe_rule
         WHERE recipe_version_id = $1
         ORDER BY rule_id ASC`,
        [row.recipe_version_id]
      );

      const record: RecipeVersionRefRecord = {
        kind: 'RECIPE_VERSION',
        recipeId: hydrated.recipeId,
        recipeVersionId: hydrated.recipeVersionId,
        revisionNo: hydrated.revisionNo,
        latestRevisionNo: row.latest_revision_no,
        ownerScopeId: hydrated.ownerScopeId,
        origin: hydrated.origin,
        status: hydrated.status,
        version: hydrated.version,
        title: hydrated.title,
        baseServings: hydrated.baseServings,
        safetyReviewed: hydrated.safetyReviewed,
        createdAt: hydrated.createdAt,
        ingredients: hydrated.ingredients,
        steps: hydrated.steps,
        rules: rulesRes.rows.map((r) => ({ ruleId: r.rule_id, assessment: r.assessment }))
      };
      return record;
    }

    if (source.candidateId) {
      const candRes = await db.query<{
        candidate_id: string;
        request_id: string;
        requested_by: string;
        scope_id: string;
        request_servings: string;
        cook_date: Date | string | null;
        prioritize_expiry: boolean;
        source_kind: AiSuggestionSourceKind;
        fallback_recipe_version_id: string | null;
        fallback_recipe_status: RecipeStatus | null;
        fallback_revision_no: number | null;
        fallback_latest_revision_no: number | null;
        title: string;
        base_servings: string | null;
        instructions: unknown;
        validation_status: CandidateValidationStatus;
      }>(
        `SELECT
           c.candidate_id,
           c.request_id,
           req.requested_by,
           req.scope_id,
           req.servings::text AS request_servings,
           req.cook_date,
           req.prioritize_expiry,
           c.source_kind,
           c.fallback_recipe_version_id,
           fr.status AS fallback_recipe_status,
           frv.revision_no AS fallback_revision_no,
           CASE
             WHEN fr.recipe_id IS NOT NULL THEN (
               SELECT MAX(rv_max.revision_no)
               FROM recipe_version rv_max
               WHERE rv_max.recipe_id = fr.recipe_id
             )
             ELSE NULL
           END AS fallback_latest_revision_no,
           c.title,
           c.base_servings::text AS base_servings,
           c.instructions,
           c.validation_status
         FROM ai_candidate c
         JOIN ai_request req ON req.request_id = c.request_id
         LEFT JOIN recipe_version frv ON frv.recipe_version_id = c.fallback_recipe_version_id
         LEFT JOIN recipe fr ON fr.recipe_id = frv.recipe_id
         WHERE c.candidate_id = $1
         LIMIT 1`,
        [source.candidateId]
      );

      const row = candRes.rows[0];
      if (!row) {
        return null;
      }

      const dinersRes = await db.query<{ account_id: string }>(
        `SELECT account_id
         FROM ai_request_diner
         WHERE request_id = $1
         ORDER BY account_id ASC`,
        [row.request_id]
      );
      const rulesRes = await db.query<{ rule_id: string; strength: ConstraintStrength }>(
        `SELECT rule_id, strength
         FROM ai_request_rule
         WHERE request_id = $1
         ORDER BY rule_id ASC`,
        [row.request_id]
      );
      const excludedRes = await db.query<{ food_id: string }>(
        `SELECT food_id
         FROM ai_request_excluded_food
         WHERE request_id = $1
         ORDER BY food_id ASC`,
        [row.request_id]
      );
      const ingsRes = await db.query<{
        ingredient_no: number;
        raw_name: string;
        food_id: string | null;
        food_name: string | null;
        quantity: string | null;
        conversion_id: string | null;
        from_unit_code: string | null;
        standard_unit_id: string | null;
        unit_label: string | null;
      }>(
        `SELECT
           ci.ingredient_no,
           ci.raw_name,
           ci.food_id,
           sf.name AS food_name,
           ci.quantity::text AS quantity,
           ci.conversion_id,
           from_u.code AS from_unit_code,
           uc.to_unit_id AS standard_unit_id,
           CASE WHEN to_u.owner_scope_id IS NULL THEN to_u.code ELSE to_u.name END AS unit_label
         FROM ai_candidate_ingredient ci
         LEFT JOIN standard_food sf ON sf.food_id = ci.food_id
         LEFT JOIN unit_conversion uc ON uc.conversion_id = ci.conversion_id
         LEFT JOIN measurement_unit from_u ON from_u.unit_id = uc.from_unit_id
         LEFT JOIN measurement_unit to_u ON to_u.unit_id = uc.to_unit_id
         WHERE ci.candidate_id = $1
         ORDER BY ci.ingredient_no ASC`,
        [row.candidate_id]
      );
      const fallbackRulesRes = row.fallback_recipe_version_id
        ? await db.query<{ rule_id: string; assessment: FoodRuleAssessment }>(
            `SELECT rule_id, assessment
             FROM recipe_rule
             WHERE recipe_version_id = $1
             ORDER BY rule_id ASC`,
            [row.fallback_recipe_version_id]
          )
        : { rows: [] as Array<{ rule_id: string; assessment: FoodRuleAssessment }> };

      let instructions: string[] | null = null;
      if (Array.isArray(row.instructions) && row.instructions.every((s) => typeof s === 'string')) {
        instructions = row.instructions as string[];
      }

      const ingredients: StoredCandidateIngredientRecord[] = ingsRes.rows.map((ing) => ({
        ingredientNo: ing.ingredient_no,
        rawName: ing.raw_name,
        foodId: ing.food_id,
        foodName: ing.food_name,
        quantity: ing.quantity !== null ? formatCanonicalDecimal(ing.quantity) : null,
        conversionId: ing.conversion_id,
        fromUnitCode: ing.from_unit_code,
        standardUnitId: ing.standard_unit_id,
        unitLabel: ing.unit_label
      }));

      const additionalRules: AdditionalRuleInput[] = rulesRes.rows.map((r) => ({
        ruleId: r.rule_id,
        strength: r.strength
      }));

      const record: AiCandidateRefRecord = {
        kind: 'AI_CANDIDATE',
        candidateId: row.candidate_id,
        requestId: row.request_id,
        requestedBy: row.requested_by,
        scopeId: row.scope_id,
        requestServings: formatCanonicalDecimal(row.request_servings),
        requestCookDate: toBusinessDateString(row.cook_date),
        prioritizeExpiry: row.prioritize_expiry,
        sourceKind: row.source_kind,
        fallbackRecipeVersionId: row.fallback_recipe_version_id,
        fallbackRecipeStatus: row.fallback_recipe_status,
        fallbackRevisionNo: row.fallback_revision_no,
        fallbackLatestRevisionNo: row.fallback_latest_revision_no,
        fallbackRecipeRules: fallbackRulesRes.rows.map((r) => ({
          ruleId: r.rule_id,
          assessment: r.assessment
        })),
        title: row.title,
        baseServings: row.base_servings !== null ? formatCanonicalDecimal(row.base_servings) : null,
        instructions,
        validationStatus: row.validation_status,
        dinerIds: dinersRes.rows.map((d) => d.account_id),
        additionalRules,
        excludedFoodIds: excludedRes.rows.map((e) => e.food_id),
        ingredients
      };
      return record;
    }

    return null;
  }

  async findReferences(
    _access: ScopeAccess,
    sources: readonly DishRef[],
    tx?: TxContext
  ): Promise<ReadonlyMap<string, RecipeRef>> {
    const map = new Map<string, RecipeRef>();
    if (sources.length === 0) {
      return map;
    }

    const db = this.queryable(tx);
    const rvIds = [
      ...new Set(
        sources
          .map((s) => s.recipeVersionId)
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      )
    ];
    const candIds = [
      ...new Set(
        sources
          .map((s) => s.candidateId)
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      )
    ];

    if (rvIds.length > 0) {
      const res = await db.query<RecipeHeaderRow & { latest_revision_no: number }>(
        `SELECT
           r.recipe_id,
           rv.recipe_version_id,
           rv.revision_no,
           (
             SELECT MAX(rv_max.revision_no)
             FROM recipe_version rv_max
             WHERE rv_max.recipe_id = r.recipe_id
           ) AS latest_revision_no,
           r.owner_scope_id,
           r.origin,
           r.status,
           r.version_no,
           rv.title,
           rv.base_servings::text AS base_servings,
           rv.safety_reviewed,
           rv.created_at
         FROM recipe_version rv
         JOIN recipe r ON r.recipe_id = rv.recipe_id
         WHERE rv.recipe_version_id = ANY($1::uuid[])`,
        [rvIds]
      );

      if (res.rows.length > 0) {
        const latestRevByVersionId = new Map<string, number>();
        for (const row of res.rows) {
          latestRevByVersionId.set(row.recipe_version_id, row.latest_revision_no);
        }
        const hydratedList = await this.hydrateRecipes(db, res.rows, true);
        const rulesRes = await db.query<{
          recipe_version_id: string;
          rule_id: string;
          assessment: FoodRuleAssessment;
        }>(
          `SELECT recipe_version_id, rule_id, assessment
           FROM recipe_rule
           WHERE recipe_version_id = ANY($1::uuid[])
           ORDER BY recipe_version_id ASC, rule_id ASC`,
          [res.rows.map((r) => r.recipe_version_id)]
        );
        const rulesByVersionId = new Map<string, RawCandidateRuleTag[]>();
        for (const r of rulesRes.rows) {
          const list = rulesByVersionId.get(r.recipe_version_id) ?? [];
          list.push({ ruleId: r.rule_id, assessment: r.assessment });
          rulesByVersionId.set(r.recipe_version_id, list);
        }
        for (const hydrated of hydratedList) {
          map.set(`RV:${hydrated.recipeVersionId}`, {
            kind: 'RECIPE_VERSION',
            recipeId: hydrated.recipeId,
            recipeVersionId: hydrated.recipeVersionId,
            revisionNo: hydrated.revisionNo,
            latestRevisionNo: latestRevByVersionId.get(hydrated.recipeVersionId) ?? hydrated.revisionNo,
            ownerScopeId: hydrated.ownerScopeId,
            origin: hydrated.origin,
            status: hydrated.status,
            version: hydrated.version,
            title: hydrated.title,
            baseServings: hydrated.baseServings,
            safetyReviewed: hydrated.safetyReviewed,
            createdAt: hydrated.createdAt,
            ingredients: hydrated.ingredients,
            steps: hydrated.steps,
            rules: rulesByVersionId.get(hydrated.recipeVersionId) ?? []
          });
        }
      }
    }

    if (candIds.length > 0) {
      const candRes = await db.query<{
        candidate_id: string;
        request_id: string;
        requested_by: string;
        scope_id: string;
        request_servings: string;
        cook_date: Date | string | null;
        prioritize_expiry: boolean;
        source_kind: AiSuggestionSourceKind;
        fallback_recipe_version_id: string | null;
        fallback_recipe_status: RecipeStatus | null;
        fallback_revision_no: number | null;
        fallback_latest_revision_no: number | null;
        title: string;
        base_servings: string | null;
        instructions: unknown;
        validation_status: CandidateValidationStatus;
      }>(
        `SELECT
           c.candidate_id,
           c.request_id,
           req.requested_by,
           req.scope_id,
           req.servings::text AS request_servings,
           req.cook_date,
           req.prioritize_expiry,
           c.source_kind,
           c.fallback_recipe_version_id,
           fr.status AS fallback_recipe_status,
           frv.revision_no AS fallback_revision_no,
           CASE
             WHEN fr.recipe_id IS NOT NULL THEN (
               SELECT MAX(rv_max.revision_no)
               FROM recipe_version rv_max
               WHERE rv_max.recipe_id = fr.recipe_id
             )
             ELSE NULL
           END AS fallback_latest_revision_no,
           c.title,
           c.base_servings::text AS base_servings,
           c.instructions,
           c.validation_status
         FROM ai_candidate c
         JOIN ai_request req ON req.request_id = c.request_id
         LEFT JOIN recipe_version frv ON frv.recipe_version_id = c.fallback_recipe_version_id
         LEFT JOIN recipe fr ON fr.recipe_id = frv.recipe_id
         WHERE c.candidate_id = ANY($1::uuid[])`,
        [candIds]
      );

      if (candRes.rows.length > 0) {
        const reqIds = [...new Set(candRes.rows.map((r) => r.request_id))];
        const foundCandIds = candRes.rows.map((r) => r.candidate_id);
        const fallbackRvIds = [
          ...new Set(
            candRes.rows
              .map((r) => r.fallback_recipe_version_id)
              .filter((id): id is string => id !== null)
          )
        ];

        const dinersRes = await db.query<{ request_id: string; account_id: string }>(
          `SELECT request_id, account_id
           FROM ai_request_diner
           WHERE request_id = ANY($1::uuid[])
           ORDER BY request_id ASC, account_id ASC`,
          [reqIds]
        );
        const rulesRes = await db.query<{
          request_id: string;
          rule_id: string;
          strength: ConstraintStrength;
        }>(
          `SELECT request_id, rule_id, strength
           FROM ai_request_rule
           WHERE request_id = ANY($1::uuid[])
           ORDER BY request_id ASC, rule_id ASC`,
          [reqIds]
        );
        const excludedRes = await db.query<{ request_id: string; food_id: string }>(
          `SELECT request_id, food_id
           FROM ai_request_excluded_food
           WHERE request_id = ANY($1::uuid[])
           ORDER BY request_id ASC, food_id ASC`,
          [reqIds]
        );
        const ingsRes = await db.query<{
          candidate_id: string;
          ingredient_no: number;
          raw_name: string;
          food_id: string | null;
          food_name: string | null;
          quantity: string | null;
          conversion_id: string | null;
          from_unit_code: string | null;
          standard_unit_id: string | null;
          unit_label: string | null;
        }>(
          `SELECT
             ci.candidate_id,
             ci.ingredient_no,
             ci.raw_name,
             ci.food_id,
             sf.name AS food_name,
             ci.quantity::text AS quantity,
             ci.conversion_id,
             from_u.code AS from_unit_code,
             uc.to_unit_id AS standard_unit_id,
             CASE WHEN to_u.owner_scope_id IS NULL THEN to_u.code ELSE to_u.name END AS unit_label
           FROM ai_candidate_ingredient ci
           LEFT JOIN standard_food sf ON sf.food_id = ci.food_id
           LEFT JOIN unit_conversion uc ON uc.conversion_id = ci.conversion_id
           LEFT JOIN measurement_unit from_u ON from_u.unit_id = uc.from_unit_id
           LEFT JOIN measurement_unit to_u ON to_u.unit_id = uc.to_unit_id
           WHERE ci.candidate_id = ANY($1::uuid[])
           ORDER BY ci.candidate_id ASC, ci.ingredient_no ASC`,
          [foundCandIds]
        );
        const fallbackRulesRes =
          fallbackRvIds.length > 0
            ? await db.query<{
                recipe_version_id: string;
                rule_id: string;
                assessment: FoodRuleAssessment;
              }>(
                `SELECT recipe_version_id, rule_id, assessment
                 FROM recipe_rule
                 WHERE recipe_version_id = ANY($1::uuid[])
                 ORDER BY recipe_version_id ASC, rule_id ASC`,
                [fallbackRvIds]
              )
            : {
                rows: [] as Array<{
                  recipe_version_id: string;
                  rule_id: string;
                  assessment: FoodRuleAssessment;
                }>
              };

        const dinersByReq = new Map<string, string[]>();
        for (const d of dinersRes.rows) {
          const list = dinersByReq.get(d.request_id) ?? [];
          list.push(d.account_id);
          dinersByReq.set(d.request_id, list);
        }
        const rulesByReq = new Map<string, AdditionalRuleInput[]>();
        for (const r of rulesRes.rows) {
          const list = rulesByReq.get(r.request_id) ?? [];
          list.push({ ruleId: r.rule_id, strength: r.strength });
          rulesByReq.set(r.request_id, list);
        }
        const excludedByReq = new Map<string, string[]>();
        for (const e of excludedRes.rows) {
          const list = excludedByReq.get(e.request_id) ?? [];
          list.push(e.food_id);
          excludedByReq.set(e.request_id, list);
        }
        const ingsByCand = new Map<string, StoredCandidateIngredientRecord[]>();
        for (const ing of ingsRes.rows) {
          const list = ingsByCand.get(ing.candidate_id) ?? [];
          list.push({
            ingredientNo: ing.ingredient_no,
            rawName: ing.raw_name,
            foodId: ing.food_id,
            foodName: ing.food_name,
            quantity: ing.quantity !== null ? formatCanonicalDecimal(ing.quantity) : null,
            conversionId: ing.conversion_id,
            fromUnitCode: ing.from_unit_code,
            standardUnitId: ing.standard_unit_id,
            unitLabel: ing.unit_label
          });
          ingsByCand.set(ing.candidate_id, list);
        }
        const fallbackRulesByRv = new Map<string, RawCandidateRuleTag[]>();
        for (const r of fallbackRulesRes.rows) {
          const list = fallbackRulesByRv.get(r.recipe_version_id) ?? [];
          list.push({ ruleId: r.rule_id, assessment: r.assessment });
          fallbackRulesByRv.set(r.recipe_version_id, list);
        }

        for (const row of candRes.rows) {
          let instructions: string[] | null = null;
          if (Array.isArray(row.instructions) && row.instructions.every((s) => typeof s === 'string')) {
            instructions = row.instructions as string[];
          }
          map.set(`CAND:${row.candidate_id}`, {
            kind: 'AI_CANDIDATE',
            candidateId: row.candidate_id,
            requestId: row.request_id,
            requestedBy: row.requested_by,
            scopeId: row.scope_id,
            requestServings: formatCanonicalDecimal(row.request_servings),
            requestCookDate: toBusinessDateString(row.cook_date),
            prioritizeExpiry: row.prioritize_expiry,
            sourceKind: row.source_kind,
            fallbackRecipeVersionId: row.fallback_recipe_version_id,
            fallbackRecipeStatus: row.fallback_recipe_status,
            fallbackRevisionNo: row.fallback_revision_no,
            fallbackLatestRevisionNo: row.fallback_latest_revision_no,
            fallbackRecipeRules: row.fallback_recipe_version_id
              ? fallbackRulesByRv.get(row.fallback_recipe_version_id) ?? []
              : [],
            title: row.title,
            baseServings: row.base_servings !== null ? formatCanonicalDecimal(row.base_servings) : null,
            instructions,
            validationStatus: row.validation_status,
            dinerIds: dinersByReq.get(row.request_id) ?? [],
            additionalRules: rulesByReq.get(row.request_id) ?? [],
            excludedFoodIds: excludedByReq.get(row.request_id) ?? [],
            ingredients: ingsByCand.get(row.candidate_id) ?? []
          });
        }
      }
    }

    return map;
  }

  async findSavedByCandidate(
    ownerScopeId: Id,
    candidateId: Id,
    tx?: TxContext
  ): Promise<SavedRecipe | null> {
    const db = this.queryable(tx);
    const res = await db.query<{
      recipe_id: string;
      recipe_version_id: string;
      owner_scope_id: string;
      title: string;
    }>(
      `SELECT
         r.recipe_id,
         rv.recipe_version_id,
         r.owner_scope_id,
         rv.title
       FROM recipe r
       JOIN LATERAL (
         SELECT rv_inner.recipe_version_id, rv_inner.title
         FROM recipe_version rv_inner
         WHERE rv_inner.recipe_id = r.recipe_id
         ORDER BY rv_inner.revision_no DESC
         LIMIT 1
       ) rv ON TRUE
       WHERE r.owner_scope_id = $1
         AND r.source_candidate_id = $2
       LIMIT 1`,
      [ownerScopeId, candidateId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      recipeId: row.recipe_id,
      recipeVersionId: row.recipe_version_id,
      scopeId: row.owner_scope_id,
      title: row.title
    };
  }

  async insertPersonalRecipe(
    tx: TxContext,
    input: InsertPersonalRecipeInput
  ): Promise<SavedRecipe> {
    const client = getPgClient(tx);
    const recipeId = randomUUID();
    const recipeVersionId = randomUUID();

    try {
      await client.query(
        `INSERT INTO recipe (
           recipe_id,
           owner_scope_id,
           created_by,
           origin,
           source_candidate_id,
           status,
           created_at,
           version_no
         ) VALUES ($1, $2, $3, 'AI_SAVED', $4, 'ACTIVE', $5::timestamptz, 1)`,
        [recipeId, input.ownerScopeId, input.createdBy, input.candidateId, input.createdAt]
      );
    } catch (error) {
      rethrowMappedUniqueViolation(error, ['RECIPE_OWNER_SOURCE_CANDIDATE']);
    }

    await client.query(
      `INSERT INTO recipe_version (
         recipe_version_id,
         recipe_id,
         revision_no,
         title,
         base_servings,
         safety_reviewed,
         created_at
       ) VALUES ($1, $2, 1, $3, $4::numeric, FALSE, $5::timestamptz)`,
      [recipeVersionId, recipeId, input.title, input.baseServings, input.createdAt]
    );

    if (input.ingredients.length > 0) {
      await client.query(
        `INSERT INTO recipe_ingredient (
           recipe_version_id,
           ingredient_no,
           food_id,
           quantity,
           conversion_id
         )
         SELECT $1::uuid, u.ingredient_no, u.food_id, u.quantity, u.conversion_id
         FROM UNNEST($2::int[], $3::uuid[], $4::numeric[], $5::uuid[])
           AS u(ingredient_no, food_id, quantity, conversion_id)`,
        [
          recipeVersionId,
          input.ingredients.map((_, idx) => idx + 1),
          input.ingredients.map((ing) => ing.foodId),
          input.ingredients.map((ing) => ing.quantity),
          input.ingredients.map((ing) => ing.conversionId)
        ]
      );
    }

    if (input.steps.length > 0) {
      await client.query(
        `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
         SELECT $1::uuid, u.step_no, u.instruction
         FROM UNNEST($2::int[], $3::text[]) AS u(step_no, instruction)`,
        [
          recipeVersionId,
          input.steps.map((_, idx) => idx + 1),
          input.steps
        ]
      );
    }

    return {
      recipeId,
      recipeVersionId,
      scopeId: input.ownerScopeId,
      title: input.title
    };
  }

  async findVisibleRecipe(
    recipeId: Id,
    allowedOwnerScopeId: Id | null,
    tx?: TxContext
  ): Promise<RecipeVisibilityRecord | null> {
    const db = this.queryable(tx);
    const res = await db.query<{
      recipe_id: string;
      recipe_version_id: string;
      owner_scope_id: string | null;
      origin: RecipeOrigin;
      status: RecipeStatus;
      title: string;
    }>(
      `SELECT
         r.recipe_id,
         rv.recipe_version_id,
         r.owner_scope_id,
         r.origin,
         r.status,
         rv.title
       FROM recipe r
       JOIN LATERAL (
         SELECT rv_inner.recipe_version_id, rv_inner.title
         FROM recipe_version rv_inner
         WHERE rv_inner.recipe_id = r.recipe_id
         ORDER BY rv_inner.revision_no DESC
         LIMIT 1
       ) rv ON TRUE
       WHERE r.recipe_id = $1
         AND (
           (r.origin = 'CURATED' AND r.owner_scope_id IS NULL)
           OR ($2::uuid IS NOT NULL AND r.owner_scope_id = $2::uuid)
         )
       LIMIT 1`,
      [recipeId, allowedOwnerScopeId]
    );
    const row = res.rows[0];
    if (!row) {
      return null;
    }
    return {
      recipeId: row.recipe_id,
      recipeVersionId: row.recipe_version_id,
      ownerScopeId: row.owner_scope_id,
      origin: row.origin,
      status: row.status,
      title: row.title
    };
  }

  // ============================================================================
  // H4 RecipeLibraryWritePort implementation (TV3 -> TV5 / UC-14 C11-C14)
  // ============================================================================

  async lockRecipe(tx: TxContext, _admin: Caller, recipeId: Id): Promise<RecipeHeader> {
    const client = getPgClient(tx);
    const res = await client.query<{
      recipe_id: string;
      origin: RecipeOrigin;
      owner_scope_id: string | null;
      status: RecipeStatus;
      version_no: number;
    }>(
      `SELECT recipe_id, origin, owner_scope_id, status, version_no
       FROM recipe
       WHERE recipe_id = $1
         AND origin = 'CURATED'
         AND owner_scope_id IS NULL
       FOR UPDATE`,
      [recipeId]
    );
    const header = res.rows[0];
    if (!header) {
      throw AppError.notFound(NOT_FOUND_MESSAGE);
    }

    const revRes = await client.query<{
      recipe_version_id: string;
      revision_no: number;
      title: string;
    }>(
      `SELECT recipe_version_id, revision_no, title
       FROM recipe_version
       WHERE recipe_id = $1
       ORDER BY revision_no DESC
       LIMIT 1`,
      [recipeId]
    );
    const rev = revRes.rows[0];
    if (!rev) {
      throw AppError.notFound(NOT_FOUND_MESSAGE);
    }

    return {
      recipeId: header.recipe_id,
      origin: header.origin,
      ownerScopeId: header.owner_scope_id,
      status: header.status,
      version: header.version_no,
      currentRevisionId: rev.recipe_version_id,
      currentRevisionNo: rev.revision_no,
      title: rev.title
    };
  }

  async insertRevision(
    tx: TxContext,
    admin: Caller,
    recipeId: Id | null,
    expectedVersion: Version | null,
    validated: ValidatedRecipe,
    lockedHeader?: RecipeHeader
  ): Promise<RecipeVersionView> {
    const client = getPgClient(tx);
    const now = new Date().toISOString();
    const recipeVersionId = randomUUID();

    let targetRecipeId: Id;
    let nextRevisionNo: number;
    let nextVersion: Version;
    let status: RecipeStatus = 'ACTIVE';

    if (recipeId === null) {
      targetRecipeId = randomUUID();
      nextRevisionNo = 1;
      nextVersion = 1;

      await client.query(
        `INSERT INTO recipe (
           recipe_id,
           owner_scope_id,
           created_by,
           origin,
           source_candidate_id,
           status,
           created_at,
           version_no
         ) VALUES ($1, NULL, $2, 'CURATED', NULL, 'ACTIVE', $3::timestamptz, 1)`,
        [targetRecipeId, admin.accountId, now]
      );
    } else {
      const header =
        lockedHeader && lockedHeader.recipeId === recipeId
          ? lockedHeader
          : await this.lockRecipe(tx, admin, recipeId);
      if (expectedVersion === null || header.version !== expectedVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }
      targetRecipeId = header.recipeId;
      nextRevisionNo = header.currentRevisionNo + 1;
      nextVersion = header.version + 1;
      status = header.status;

      await client.query(
        `UPDATE recipe
         SET version_no = $2
         WHERE recipe_id = $1`,
        [targetRecipeId, nextVersion]
      );
    }

    const revRes = await client.query<{ created_at: Date | string }>(
      `INSERT INTO recipe_version (
         recipe_version_id,
         recipe_id,
         revision_no,
         title,
         base_servings,
         safety_reviewed,
         created_at
       ) VALUES ($1, $2, $3, $4, $5::numeric, $6, $7::timestamptz)
       RETURNING created_at`,
      [
        recipeVersionId,
        targetRecipeId,
        nextRevisionNo,
        validated.title,
        validated.baseServings,
        validated.safetyReviewed ?? false,
        now
      ]
    );

    if (validated.ingredients.length > 0) {
      await client.query(
        `INSERT INTO recipe_ingredient (
           recipe_version_id,
           ingredient_no,
           food_id,
           quantity,
           conversion_id
         )
         SELECT $1::uuid, u.ingredient_no, u.food_id, u.quantity, u.conversion_id
         FROM UNNEST($2::int[], $3::uuid[], $4::numeric[], $5::uuid[])
           AS u(ingredient_no, food_id, quantity, conversion_id)`,
        [
          recipeVersionId,
          validated.ingredients.map((_, idx) => idx + 1),
          validated.ingredients.map((ing) => ing.foodId),
          validated.ingredients.map((ing) => ing.quantity),
          validated.ingredients.map((ing) => ing.conversionId)
        ]
      );
    }

    if (validated.steps.length > 0) {
      await client.query(
        `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
         SELECT $1::uuid, u.step_no, u.instruction
         FROM UNNEST($2::int[], $3::text[]) AS u(step_no, instruction)`,
        [
          recipeVersionId,
          validated.steps.map((s) => s.stepNo),
          validated.steps.map((s) => s.instruction)
        ]
      );
    }

    if (validated.ruleTags.length > 0) {
      await client.query(
        `INSERT INTO recipe_rule (recipe_version_id, rule_id, assessment, evidence_note)
         SELECT $1::uuid, u.rule_id, u.assessment, u.evidence_note
         FROM UNNEST($2::uuid[], $3::text[], $4::text[])
           AS u(rule_id, assessment, evidence_note)`,
        [
          recipeVersionId,
          validated.ruleTags.map((t) => t.ruleId),
          validated.ruleTags.map((t) => t.assessment),
          validated.ruleTags.map((t) => t.evidenceNote ?? null)
        ]
      );
    }

    return {
      recipeId: targetRecipeId,
      title: validated.title,
      currentRevisionId: recipeVersionId,
      revisionNo: nextRevisionNo,
      status,
      version: nextVersion,
      createdAt: toIsoInstant(revRes.rows[0]?.created_at ?? now),
      baseServings: formatCanonicalDecimal(validated.baseServings),
      ingredients: validated.ingredients.map((i) => ({
        foodId: i.foodId,
        quantity: formatCanonicalDecimal(i.quantity),
        conversionId: i.conversionId
      })),
      steps: [...validated.steps],
      ruleTags: [...validated.ruleTags]
    };
  }

  async deactivate(
    tx: TxContext,
    admin: Caller,
    recipeId: Id,
    expectedVersion: Version,
    lockedHeader?: RecipeHeader
  ): Promise<RecipeLibrarySummary> {
    const client = getPgClient(tx);
    const header =
      lockedHeader && lockedHeader.recipeId === recipeId
        ? lockedHeader
        : await this.lockRecipe(tx, admin, recipeId);
    if (header.version !== expectedVersion) {
      throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
    }

    if (header.status === 'INACTIVE') {
      return {
        recipeId: header.recipeId,
        title: header.title,
        currentRevisionId: header.currentRevisionId,
        revisionNo: header.currentRevisionNo,
        status: 'INACTIVE',
        version: header.version
      };
    }

    const updated = await client.query<{ version_no: number }>(
      `UPDATE recipe
       SET status = 'INACTIVE',
           version_no = version_no + 1
       WHERE recipe_id = $1
       RETURNING version_no`,
      [recipeId]
    );

    return {
      recipeId: header.recipeId,
      title: header.title,
      currentRevisionId: header.currentRevisionId,
      revisionNo: header.currentRevisionNo,
      status: 'INACTIVE',
      version: updated.rows[0]?.version_no ?? header.version + 1
    };
  }

  async deleteUnreferenced(
    tx: TxContext,
    admin: Caller,
    recipeId: Id,
    expectedVersion: Version
  ): Promise<void> {
    const client = getPgClient(tx);
    const header = await this.lockRecipe(tx, admin, recipeId);
    if (header.version !== expectedVersion) {
      throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
    }

    const refCheck = await client.query<{ is_referenced: boolean }>(
      `SELECT (
         EXISTS (
           SELECT 1
           FROM meal_dish md
           JOIN recipe_version rv ON rv.recipe_version_id = md.recipe_version_id
           WHERE rv.recipe_id = $1
         )
         OR EXISTS (
           SELECT 1
           FROM ai_candidate ac
           JOIN recipe_version rv ON rv.recipe_version_id = ac.fallback_recipe_version_id
           WHERE rv.recipe_id = $1
         )
         OR EXISTS (
           SELECT 1
           FROM recipe_favorite rf
           WHERE rf.recipe_id = $1
         )
         OR EXISTS (
           SELECT 1
           FROM recipe_popular_mark rpm
           WHERE rpm.recipe_id = $1
         )
         OR EXISTS (
           SELECT 1
           FROM moderation_case mc
           JOIN recipe_version rv ON rv.recipe_version_id = mc.target_id
           WHERE mc.target_type = 'RECIPE_VERSION'
             AND rv.recipe_id = $1
             AND mc.status = 'PENDING'
         )
       ) AS is_referenced`,
      [recipeId]
    );

    if (refCheck.rows[0]?.is_referenced) {
      throw AppError.conflict(
        'REFERENCED',
        'Công thức đã được tham chiếu hoặc đang có hồ sơ kiểm duyệt mở. Vui lòng ngừng sử dụng thay vì xóa.'
      );
    }

    const versionIdsRes = await client.query<{ recipe_version_id: string }>(
      `SELECT recipe_version_id FROM recipe_version WHERE recipe_id = $1`,
      [recipeId]
    );
    const versionIds = versionIdsRes.rows.map((r) => r.recipe_version_id);

    if (versionIds.length > 0) {
      await client.query(`DELETE FROM recipe_rule WHERE recipe_version_id = ANY($1::uuid[])`, [
        versionIds
      ]);
      await client.query(`DELETE FROM recipe_step WHERE recipe_version_id = ANY($1::uuid[])`, [
        versionIds
      ]);
      await client.query(
        `DELETE FROM recipe_ingredient WHERE recipe_version_id = ANY($1::uuid[])`,
        [versionIds]
      );
      await client.query(`DELETE FROM recipe_version WHERE recipe_id = $1`, [recipeId]);
    }

    await client.query(`DELETE FROM recipe WHERE recipe_id = $1`, [recipeId]);
  }

  private async hydrateRecipes(
    db: Queryable,
    headers: readonly RecipeHeaderRow[],
    includeSteps: boolean
  ): Promise<RecipeRecord[]> {
    const versionIds = headers.map((h) => h.recipe_version_id);

    const ingredientsResult = await db.query<RecipeIngredientRow>(
      `SELECT
         ri.recipe_version_id,
         ri.ingredient_no,
         ri.food_id,
         sf.name AS food_name,
         ri.quantity::text AS quantity,
         ri.conversion_id,
         uc.to_unit_id AS standard_unit_id,
         CASE WHEN to_u.owner_scope_id IS NULL THEN to_u.code ELSE to_u.name END AS unit_label,
         uc.factor::text AS conversion_factor
       FROM recipe_ingredient ri
       JOIN standard_food sf ON sf.food_id = ri.food_id
       JOIN unit_conversion uc ON uc.conversion_id = ri.conversion_id
       JOIN measurement_unit to_u ON to_u.unit_id = uc.to_unit_id
       WHERE ri.recipe_version_id = ANY($1::uuid[])
       ORDER BY ri.recipe_version_id ASC, ri.ingredient_no ASC`,
      [versionIds]
    );

    const ingredientsByVersion = new Map<string, RecipeIngredientRecord[]>();
    for (const row of ingredientsResult.rows) {
      const list = ingredientsByVersion.get(row.recipe_version_id) ?? [];
      list.push({
        ingredientNo: row.ingredient_no,
        foodId: row.food_id,
        foodName: row.food_name,
        quantity: formatCanonicalDecimal(row.quantity),
        conversionId: row.conversion_id,
        standardUnitId: row.standard_unit_id,
        unitLabel: row.unit_label,
        conversionFactor: row.conversion_factor
      });
      ingredientsByVersion.set(row.recipe_version_id, list);
    }

    const stepsByVersion = new Map<string, RecipeStepRecord[]>();
    if (includeSteps) {
      const stepsResult = await db.query<RecipeStepRow>(
        `SELECT
           rs.recipe_version_id,
           rs.step_no,
           rs.instruction
         FROM recipe_step rs
         WHERE rs.recipe_version_id = ANY($1::uuid[])
         ORDER BY rs.recipe_version_id ASC, rs.step_no ASC`,
        [versionIds]
      );

      for (const row of stepsResult.rows) {
        const list = stepsByVersion.get(row.recipe_version_id) ?? [];
        list.push({
          stepNo: row.step_no,
          instruction: row.instruction
        });
        stepsByVersion.set(row.recipe_version_id, list);
      }
    }

    return headers.map((h) => ({
      recipeId: h.recipe_id,
      recipeVersionId: h.recipe_version_id,
      revisionNo: h.revision_no,
      ownerScopeId: h.owner_scope_id,
      origin: h.origin,
      status: h.status,
      version: h.version_no,
      title: h.title,
      baseServings: formatCanonicalDecimal(h.base_servings),
      safetyReviewed: h.safety_reviewed,
      createdAt: toIsoInstant(h.created_at),
      ingredients: ingredientsByVersion.get(h.recipe_version_id) ?? [],
      steps: stepsByVersion.get(h.recipe_version_id) ?? []
    }));
  }
}
