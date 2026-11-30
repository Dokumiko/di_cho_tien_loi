import type { Pool, PoolClient } from 'pg';
import type { FoodRuleAssessment } from '../../contracts/catalog.js';
import type {
  RecipeLibraryDetail,
  RecipeLibraryListFilter,
  RecipeLibraryReadRepository,
  RecipeLibraryRevisionItem
} from '../../contracts/catalog-admin.js';
import type { Id, Instant } from '../../contracts/common.js';
import type {
  RecipeLibrarySummary,
  RecipeStatus,
  ValidatedRecipeIngredient,
  ValidatedRecipeRuleTag,
  ValidatedRecipeStep
} from '../../contracts/recipes.js';
import type { TxContext } from '../../contracts/tx.js';
import { formatCanonicalDecimal } from '../../domain/shared/decimal.js';
import { getPgClient } from './pg-tx-manager.js';
import { escapeLikePattern } from './sql-search-utils.js';

/**
 * PostgreSQL read adapter for Admin Recipe Library (C08-C09, CURATED only)
 * split out from PostgresCatalogUnitRepository (TKCT-BT-1.0, CD-05, B3-07).
 */

type Queryable = Pick<Pool | PoolClient, 'query'>;

function resolveQueryable(pool: Pool, tx?: TxContext): Queryable {
  return tx ? getPgClient(tx) : pool;
}

function toIsoInstant(value: Date | string): Instant {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export class PostgresRecipeLibraryReadRepository implements RecipeLibraryReadRepository {
  constructor(private readonly pool: Pool) {}

  async listCuratedRecipes(
    filter: RecipeLibraryListFilter,
    tx?: TxContext
  ): Promise<{ readonly items: RecipeLibrarySummary[]; readonly total: number }> {
    const db = resolveQueryable(this.pool, tx);
    const offset = (filter.page.page - 1) * filter.page.pageSize;
    const params: unknown[] = [];
    const conditions: string[] = [`r.origin = 'CURATED'`, `r.owner_scope_id IS NULL`];

    if (filter.status) {
      params.push(filter.status);
      conditions.push(`r.status = $${params.length}`);
    }
    if (filter.q) {
      params.push(`%${escapeLikePattern(filter.q)}%`);
      conditions.push(
        `dctl_unaccent_lower(rv.title) LIKE dctl_unaccent_lower($${params.length}) ESCAPE '\\'`
      );
    }

    const where = `WHERE ${conditions.join(' AND ')}`;
    const baseFrom = `
      FROM recipe r
      JOIN LATERAL (
        SELECT rv_inner.recipe_version_id, rv_inner.revision_no, rv_inner.title
        FROM recipe_version rv_inner
        WHERE rv_inner.recipe_id = r.recipe_id
        ORDER BY rv_inner.revision_no DESC
        LIMIT 1
      ) rv ON TRUE
    `;

    const countRes = await db.query<{ total: string }>(
      `SELECT COUNT(*)::text AS total ${baseFrom} ${where}`,
      params
    );
    const total = Number.parseInt(countRes.rows[0]?.total ?? '0', 10);

    const rowsRes = await db.query<{
      recipe_id: string;
      title: string;
      recipe_version_id: string;
      revision_no: number;
      status: RecipeStatus;
      version_no: number;
    }>(
      `SELECT
         r.recipe_id,
         rv.title,
         rv.recipe_version_id,
         rv.revision_no,
         r.status,
         r.version_no
       ${baseFrom}
       ${where}
       ORDER BY dctl_unaccent_lower(rv.title) ASC, r.recipe_id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filter.page.pageSize, offset]
    );

    const items: RecipeLibrarySummary[] = rowsRes.rows.map((row) => ({
      recipeId: row.recipe_id,
      title: row.title,
      currentRevisionId: row.recipe_version_id,
      revisionNo: row.revision_no,
      status: row.status,
      version: row.version_no
    }));

    return { items, total };
  }

  async getCuratedRecipeDetail(
    recipeId: Id,
    revisionId?: Id | null,
    tx?: TxContext
  ): Promise<RecipeLibraryDetail | null> {
    const db = resolveQueryable(this.pool, tx);
    const headerRes = await db.query<{
      recipe_id: string;
      status: RecipeStatus;
      version_no: number;
    }>(
      `SELECT recipe_id, status, version_no
       FROM recipe
       WHERE recipe_id = $1
         AND origin = 'CURATED'
         AND owner_scope_id IS NULL`,
      [recipeId]
    );
    const header = headerRes.rows[0];
    if (!header) {
      return null;
    }

    const revisionsRes = await db.query<{
      recipe_version_id: string;
      revision_no: number;
      title: string;
      base_servings: string;
      created_at: Date | string;
    }>(
      `SELECT recipe_version_id, revision_no, title, base_servings::text AS base_servings, created_at
       FROM recipe_version
       WHERE recipe_id = $1
       ORDER BY revision_no DESC`,
      [recipeId]
    );
    if (revisionsRes.rows.length === 0) {
      return null;
    }

    const selectedRev = revisionId
      ? revisionsRes.rows.find((r) => r.recipe_version_id === revisionId)
      : revisionsRes.rows[0];
    if (!selectedRev) {
      return null;
    }

    // Execute sequentially so transactional PoolClient never runs overlapping queries.
    const ingRes = await db.query<{ food_id: string; quantity: string; conversion_id: string }>(
      `SELECT food_id, quantity::text AS quantity, conversion_id
       FROM recipe_ingredient
       WHERE recipe_version_id = $1
       ORDER BY ingredient_no ASC`,
      [selectedRev.recipe_version_id]
    );
    const stepRes = await db.query<{ step_no: number; instruction: string }>(
      `SELECT step_no, instruction
       FROM recipe_step
       WHERE recipe_version_id = $1
       ORDER BY step_no ASC`,
      [selectedRev.recipe_version_id]
    );
    const ruleRes = await db.query<{
      rule_id: string;
      assessment: FoodRuleAssessment;
      evidence_note: string | null;
    }>(
      `SELECT rule_id, assessment, evidence_note
       FROM recipe_rule
       WHERE recipe_version_id = $1
       ORDER BY rule_id ASC`,
      [selectedRev.recipe_version_id]
    );
    const refRes = await db.query<{ ref_count: string }>(
      `SELECT (
         (SELECT COUNT(*) FROM meal_dish md JOIN recipe_version rv ON rv.recipe_version_id = md.recipe_version_id WHERE rv.recipe_id = $1)
         + (SELECT COUNT(*) FROM ai_candidate ac JOIN recipe_version rv ON rv.recipe_version_id = ac.fallback_recipe_version_id WHERE rv.recipe_id = $1)
         + (SELECT COUNT(*) FROM recipe_favorite WHERE recipe_id = $1)
         + (SELECT COUNT(*) FROM recipe_popular_mark WHERE recipe_id = $1)
         + (SELECT COUNT(*) FROM moderation_case mc JOIN recipe_version rv ON rv.recipe_version_id = mc.target_id WHERE mc.target_type = 'RECIPE_VERSION' AND rv.recipe_id = $1 AND mc.status = 'PENDING')
       )::text AS ref_count`,
      [recipeId]
    );

    const ingredients: ValidatedRecipeIngredient[] = ingRes.rows.map((r) => ({
      foodId: r.food_id,
      quantity: formatCanonicalDecimal(r.quantity),
      conversionId: r.conversion_id
    }));
    const steps: ValidatedRecipeStep[] = stepRes.rows.map((r) => ({
      stepNo: r.step_no,
      instruction: r.instruction
    }));
    const ruleTags: ValidatedRecipeRuleTag[] = ruleRes.rows.map((r) => ({
      ruleId: r.rule_id,
      assessment: r.assessment,
      ...(r.evidence_note !== null ? { evidenceNote: r.evidence_note } : {})
    }));
    const revisions: RecipeLibraryRevisionItem[] = revisionsRes.rows.map((r) => ({
      recipeVersionId: r.recipe_version_id,
      revisionNo: r.revision_no,
      createdAt: toIsoInstant(r.created_at)
    }));

    return {
      recipeId: header.recipe_id,
      title: selectedRev.title,
      currentRevisionId: selectedRev.recipe_version_id,
      revisionNo: selectedRev.revision_no,
      status: header.status,
      version: header.version_no,
      createdAt: toIsoInstant(selectedRev.created_at),
      baseServings: formatCanonicalDecimal(selectedRev.base_servings),
      ingredients,
      steps,
      ruleTags,
      referenceCount: Number.parseInt(refRes.rows[0]?.ref_count ?? '0', 10),
      revisions
    };
  }
}
