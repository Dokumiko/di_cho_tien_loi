import type { Pool, PoolClient } from 'pg';
import type { BusinessDate, Id, ScopeAccess, Version } from '../../contracts/common.js';
import type {
  MealDishRecord,
  MealPlanListQuery,
  MealPlanRecord,
  MealPlanRepository,
  MealPlanSummary,
  MealSlotRecord,
  MealType,
  PlanStatus,
  PlanType
} from '../../contracts/meal.js';
import type { TxContext } from '../../contracts/tx.js';
import { acquireCatalogSharedLock } from './catalog-lock.js';
import { getPgClient } from './pg-tx-manager.js';

/**
 * PostgreSQL implementation of `MealPlanRepository` (TKCT-BT-1.0, CD-04, CSDL §5.4).
 * Uses parameterized SQL exclusively; never commits or rolls back caller-provided `tx`.
 */

type PgQueryable = Pick<Pool | PoolClient, 'query'>;

interface MealPlanRow {
  readonly plan_id: string;
  readonly scope_id: string;
  readonly created_by: string;
  readonly plan_type: PlanType;
  readonly start_date: string | Date;
  readonly end_date: string | Date;
  readonly status: PlanStatus;
  readonly is_hidden: boolean;
  readonly version_no: number;
}

interface MealSlotRow {
  readonly slot_id: string;
  readonly plan_id: string;
  readonly meal_date: string | Date;
  readonly meal_type: MealType;
}

interface MealDishRow {
  readonly dish_id: string;
  readonly slot_id: string;
  readonly recipe_version_id: string | null;
  readonly candidate_id: string | null;
  readonly servings: string;
}

function toBusinessDateString(value: string | Date): BusinessDate {
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function mapSummary(row: MealPlanRow): MealPlanSummary {
  return {
    planId: row.plan_id,
    scopeId: row.scope_id,
    planType: row.plan_type,
    startDate: toBusinessDateString(row.start_date),
    endDate: toBusinessDateString(row.end_date),
    status: row.status,
    version: row.version_no
  };
}

export class PostgresMealPlanRepository implements MealPlanRepository {
  constructor(private readonly pool: Pool) {}

  private queryable(tx?: TxContext): PgQueryable {
    return tx ? getPgClient(tx) : this.pool;
  }

  async acquireCatalogSharedLock(tx: TxContext): Promise<void> {
    const client = getPgClient(tx);
    await acquireCatalogSharedLock(client);
  }

  async listInScope(
    access: ScopeAccess,
    query: MealPlanListQuery,
    tx?: TxContext
  ): Promise<{ readonly items: MealPlanSummary[]; readonly total: number }> {
    const db = this.queryable(tx);
    const conditions: string[] = ['scope_id = $1', 'is_hidden = FALSE'];
    const params: unknown[] = [access.scopeId];

    if (query.status !== undefined) {
      params.push(query.status);
      conditions.push(`status = $${params.length}`);
    }

    if (query.startDate !== undefined) {
      params.push(query.startDate);
      conditions.push(`end_date >= $${params.length}::DATE`);
    }

    if (query.endDate !== undefined) {
      params.push(query.endDate);
      conditions.push(`start_date <= $${params.length}::DATE`);
    }

    const whereClause = conditions.join(' AND ');

    const countRes = await db.query<{ readonly total: string }>(
      `SELECT COUNT(*)::TEXT AS total
       FROM meal_plan
       WHERE ${whereClause}`,
      params
    );
    const total = Number(countRes.rows[0]?.total ?? '0');

    const offset = (query.page.page - 1) * query.page.pageSize;
    const listParams = [...params, query.page.pageSize, offset];

    const listRes = await db.query<MealPlanRow>(
      `SELECT plan_id, scope_id, created_by, plan_type,
              TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
              TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
              status, is_hidden, version_no
       FROM meal_plan
       WHERE ${whereClause}
       ORDER BY start_date DESC, plan_id ASC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    return {
      items: listRes.rows.map(mapSummary),
      total
    };
  }

  async load(access: ScopeAccess, planId: Id, tx?: TxContext): Promise<MealPlanRecord | null> {
    const db = this.queryable(tx);
    const planRes = await db.query<MealPlanRow>(
      `SELECT plan_id, scope_id, created_by, plan_type,
              TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
              TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
              status, is_hidden, version_no
       FROM meal_plan
       WHERE plan_id = $1 AND scope_id = $2`,
      [planId, access.scopeId]
    );
    const planRow = planRes.rows[0];
    if (!planRow) {
      return null;
    }

    return this.hydratePlan(db, planRow);
  }

  async lock(tx: TxContext, access: ScopeAccess, planId: Id): Promise<MealPlanRecord | null> {
    const client = getPgClient(tx);
    const planRes = await client.query<MealPlanRow>(
      `SELECT plan_id, scope_id, created_by, plan_type,
              TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
              TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
              status, is_hidden, version_no
       FROM meal_plan
       WHERE plan_id = $1 AND scope_id = $2
       FOR UPDATE`,
      [planId, access.scopeId]
    );
    const planRow = planRes.rows[0];
    if (!planRow) {
      return null;
    }

    return this.hydratePlan(client, planRow);
  }

  async create(tx: TxContext, plan: MealPlanRecord): Promise<MealPlanRecord> {
    const client = getPgClient(tx);

    await client.query(
      `INSERT INTO meal_plan (
         plan_id, scope_id, created_by, plan_type,
         start_date, end_date, status, is_hidden, version_no
       ) VALUES ($1, $2, $3, $4, $5::DATE, $6::DATE, $7, $8, $9)`,
      [
        plan.planId,
        plan.scopeId,
        plan.createdBy,
        plan.planType,
        plan.startDate,
        plan.endDate,
        plan.status,
        plan.isHidden,
        plan.version
      ]
    );

    await this.insertSlotsAndDishes(client, plan.slots);
    return plan;
  }

  async replace(
    tx: TxContext,
    plan: MealPlanRecord,
    expectedVersion: Version
  ): Promise<MealPlanRecord | null> {
    const client = getPgClient(tx);

    const updateRes = await client.query<{ readonly version_no: number }>(
      `UPDATE meal_plan
       SET plan_type = $1,
           start_date = $2::DATE,
           end_date = $3::DATE,
           status = $4,
           version_no = version_no + 1
       WHERE plan_id = $5
         AND scope_id = $6
         AND is_hidden = FALSE
         AND version_no = $7
       RETURNING version_no`,
      [
        plan.planType,
        plan.startDate,
        plan.endDate,
        plan.status,
        plan.planId,
        plan.scopeId,
        expectedVersion
      ]
    );

    const updated = updateRes.rows[0];
    if (!updated) {
      return null;
    }

    await client.query(
      `DELETE FROM meal_dish
       WHERE slot_id IN (SELECT slot_id FROM meal_slot WHERE plan_id = $1)`,
      [plan.planId]
    );
    await client.query('DELETE FROM meal_slot WHERE plan_id = $1', [plan.planId]);

    await this.insertSlotsAndDishes(client, plan.slots);

    return {
      ...plan,
      version: updated.version_no
    };
  }

  async hide(
    tx: TxContext,
    access: ScopeAccess,
    planId: Id,
    expectedVersion: Version
  ): Promise<Version | null> {
    const client = getPgClient(tx);
    const res = await client.query<{ readonly version_no: number }>(
      `UPDATE meal_plan
       SET is_hidden = TRUE,
           version_no = version_no + 1
       WHERE plan_id = $1
         AND scope_id = $2
         AND is_hidden = FALSE
         AND version_no = $3
       RETURNING version_no`,
      [planId, access.scopeId, expectedVersion]
    );
    return res.rows[0]?.version_no ?? null;
  }

  private async hydratePlan(db: PgQueryable, planRow: MealPlanRow): Promise<MealPlanRecord> {
    const slotRes = await db.query<MealSlotRow>(
      `SELECT slot_id, plan_id,
              TO_CHAR(meal_date, 'YYYY-MM-DD') AS meal_date,
              meal_type
       FROM meal_slot
       WHERE plan_id = $1
       ORDER BY meal_date ASC,
                CASE meal_type
                  WHEN 'BREAKFAST' THEN 0
                  WHEN 'LUNCH' THEN 1
                  WHEN 'DINNER' THEN 2
                  WHEN 'SNACK' THEN 3
                  ELSE 4
                END ASC,
                slot_id ASC`,
      [planRow.plan_id]
    );

    const dishRes = await db.query<MealDishRow>(
      `SELECT d.dish_id, d.slot_id, d.recipe_version_id, d.candidate_id, d.servings::TEXT AS servings
       FROM meal_dish d
       INNER JOIN meal_slot s ON s.slot_id = d.slot_id
       WHERE s.plan_id = $1
       ORDER BY d.dish_id ASC`,
      [planRow.plan_id]
    );

    const dishesBySlot = new Map<Id, MealDishRecord[]>();
    for (const row of dishRes.rows) {
      const list = dishesBySlot.get(row.slot_id) ?? [];
      list.push({
        dishId: row.dish_id,
        slotId: row.slot_id,
        recipeVersionId: row.recipe_version_id,
        candidateId: row.candidate_id,
        servings: row.servings
      });
      dishesBySlot.set(row.slot_id, list);
    }

    const slots: MealSlotRecord[] = slotRes.rows.map((slotRow) => ({
      slotId: slotRow.slot_id,
      planId: slotRow.plan_id,
      mealDate: toBusinessDateString(slotRow.meal_date),
      mealType: slotRow.meal_type,
      dishes: dishesBySlot.get(slotRow.slot_id) ?? []
    }));

    return {
      planId: planRow.plan_id,
      scopeId: planRow.scope_id,
      createdBy: planRow.created_by,
      planType: planRow.plan_type,
      startDate: toBusinessDateString(planRow.start_date),
      endDate: toBusinessDateString(planRow.end_date),
      status: planRow.status,
      isHidden: planRow.is_hidden,
      version: planRow.version_no,
      slots
    };
  }

  private async insertSlotsAndDishes(
    client: PoolClient,
    slots: readonly MealSlotRecord[]
  ): Promise<void> {
    if (slots.length === 0) {
      return;
    }

    await client.query(
      `INSERT INTO meal_slot (slot_id, plan_id, meal_date, meal_type)
       SELECT u.slot_id, u.plan_id, u.meal_date, u.meal_type
       FROM UNNEST($1::uuid[], $2::uuid[], $3::date[], $4::text[])
         AS u(slot_id, plan_id, meal_date, meal_type)`,
      [
        slots.map((s) => s.slotId),
        slots.map((s) => s.planId),
        slots.map((s) => s.mealDate),
        slots.map((s) => s.mealType)
      ]
    );

    const flatDishes: {
      dishId: Id;
      slotId: Id;
      recipeVersionId: Id | null;
      candidateId: Id | null;
      servings: string;
    }[] = [];
    for (const slot of slots) {
      for (const dish of slot.dishes) {
        flatDishes.push({
          dishId: dish.dishId,
          slotId: slot.slotId,
          recipeVersionId: dish.recipeVersionId,
          candidateId: dish.candidateId,
          servings: dish.servings
        });
      }
    }

    if (flatDishes.length > 0) {
      await client.query(
        `INSERT INTO meal_dish (dish_id, slot_id, recipe_version_id, candidate_id, servings)
         SELECT u.dish_id, u.slot_id, u.recipe_version_id, u.candidate_id, u.servings
         FROM UNNEST($1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[], $5::numeric[])
           AS u(dish_id, slot_id, recipe_version_id, candidate_id, servings)`,
        [
          flatDishes.map((d) => d.dishId),
          flatDishes.map((d) => d.slotId),
          flatDishes.map((d) => d.recipeVersionId),
          flatDishes.map((d) => d.candidateId),
          flatDishes.map((d) => d.servings)
        ]
      );
    }
  }
}
