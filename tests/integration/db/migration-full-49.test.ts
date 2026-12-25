import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  acquireCatalogSharedLock,
  acquireCatalogWriteLock,
  tryAcquireCatalogSharedLock,
  tryAcquireCatalogWriteLock
} from '../../../src/adapters/sql/catalog-lock.js';
import { listAppliedMigrations, runMigrations } from '../../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';

function loadTestDatabaseUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL must be configured for DB integration tests.');
  }
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run destructive DB test setup against non-test database: ${dbName}`);
  }
  return url;
}

const EXPECTED_50_TABLES = [
  // Part 1 (23 tables)
  'account',
  'user_profile',
  'access_session',
  'data_scope',
  'family_group',
  'group_member',
  'group_invitation',
  'dietary_rule',
  'user_constraint',
  'profile_scope_grant',
  'food_category',
  'standard_food',
  'measurement_unit',
  'unit_conversion',
  'food_rule',
  'shopping_list',
  'shopping_item',
  'stock_change',
  'purchase_transaction',
  'inventory_lot',
  'purchase_line',
  'inventory_movement',
  'missing_generation',
  // Part 2 (26 tables)
  'recipe',
  'recipe_version',
  'recipe_ingredient',
  'recipe_step',
  'recipe_rule',
  'recipe_favorite',
  'recipe_popular_mark',
  'meal_plan',
  'meal_slot',
  'meal_dish',
  'ai_request',
  'ai_request_diner',
  'ai_request_rule',
  'ai_request_excluded_food',
  'ai_candidate',
  'ai_candidate_ingredient',
  'notification',
  'notification_recipient',
  'expiry_reminder',
  'reminder_task',
  'reminder_run',
  'moderation_case',
  'audit_event',
  'operation_sample',
  'system_alert',
  'alert_action',
  // Migration 003 ([BT-R04] PWA Web Push — table #50)
  'push_subscription'
] as const;

const EXPECTED_SECTION_9_INDEXES = [
  'idx_group_member_account_status_group',
  'idx_shopping_list_scope_hidden_start',
  'idx_shopping_item_list_plan_food_date',
  'idx_inventory_lot_scope_food_expiry',
  'idx_inventory_movement_lot_change',
  'idx_stock_change_scope_occurred_type',
  'idx_recipe_ingredient_food_version',
  'idx_meal_plan_scope_start_hidden',
  'idx_meal_slot_plan_date',
  'idx_notification_recipient_account_read',
  'idx_reminder_task_status_next',
  'idx_moderation_case_status_created',
  'idx_system_alert_status_occurred',
  'idx_operation_sample_subsystem_observed'
] as const;

async function withRollback(pool: Pool, work: (client: PoolClient) => Promise<void>): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await work(client);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

async function expectPgError(
  client: PoolClient,
  runQuery: () => Promise<unknown>,
  expectedCode: string
): Promise<void> {
  await client.query('SAVEPOINT expect_err');
  try {
    await runQuery();
    await client.query('RELEASE SAVEPOINT expect_err');
    expect.fail(`Expected PostgreSQL error ${expectedCode}, but query succeeded.`);
  } catch (err: unknown) {
    await client.query('ROLLBACK TO SAVEPOINT expect_err');
    await client.query('RELEASE SAVEPOINT expect_err');
    const pgErr = err as { code?: string };
    expect(pgErr.code).toBe(expectedCode);
  }
}

interface FullFixtures {
  accountId: string;
  secondAccountId: string;
  personalScopeId: string;
  groupScopeId: string;
  categoryId: string;
  foodId: string;
  gramUnitId: string;
  kgUnitId: string;
  conversionId: string;
  ruleId: string;
  recipeId: string;
  recipeVersionId: string;
  planId: string;
  slotId: string;
}

async function insertFullFixtures(client: PoolClient): Promise<FullFixtures> {
  const accountId = randomUUID();
  const secondAccountId = randomUUID();
  const personalScopeId = randomUUID();
  const groupScopeId = randomUUID();
  const categoryId = randomUUID();
  const foodId = randomUUID();
  const gramUnitId = randomUUID();
  const kgUnitId = randomUUID();
  const conversionId = randomUUID();
  const ruleId = randomUUID();
  const recipeId = randomUUID();
  const recipeVersionId = randomUUID();
  const planId = randomUUID();
  const slotId = randomUUID();

  await client.query(
    `INSERT INTO account (account_id, username, email, password_hash, system_role, status)
     VALUES
       ($1, $2, $3, 'argon2id$h1', 'USER', 'ACTIVE'),
       ($4, $5, $6, 'argon2id$h2', 'USER', 'ACTIVE')`,
    [
      accountId,
      `u1_${accountId.slice(0, 8)}`,
      `${accountId.slice(0, 8)}@test.local`,
      secondAccountId,
      `u2_${secondAccountId.slice(0, 8)}`,
      `${secondAccountId.slice(0, 8)}@test.local`
    ]
  );

  await client.query(
    `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id)
     VALUES
       ($1, 'PERSONAL', $2),
       ($3, 'GROUP', NULL)`,
    [personalScopeId, accountId, groupScopeId]
  );

  await client.query(
    `INSERT INTO family_group (group_id, name, status, created_by)
     VALUES ($1, 'Nhom Test', 'ACTIVE', $2)`,
    [groupScopeId, accountId]
  );

  await client.query(
    `INSERT INTO food_category (category_id, code, name, status)
     VALUES ($1, $2, 'Rau cu', 'ACTIVE')`,
    [categoryId, `CAT_${categoryId.slice(0, 8)}`]
  );

  await client.query(
    `INSERT INTO standard_food (food_id, category_id, code, name, status)
     VALUES ($1, $2, $3, 'Cà chua', 'ACTIVE')`,
    [foodId, categoryId, `FOOD_${foodId.slice(0, 8)}`]
  );

  await client.query(
    `INSERT INTO measurement_unit (unit_id, code, name, dimension_code, status)
     VALUES
       ($1, $2, 'Gam', 'MASS', 'ACTIVE'),
       ($3, $4, 'Kilogam', 'MASS', 'ACTIVE')`,
    [gramUnitId, `G_${gramUnitId.slice(0, 8)}`, kgUnitId, `KG_${kgUnitId.slice(0, 8)}`]
  );

  await client.query(
    `INSERT INTO unit_conversion (conversion_id, from_unit_id, to_unit_id, revision_no, factor, enabled)
     VALUES ($1, $2, $3, 1, '1000.000000000000', TRUE)`,
    [conversionId, kgUnitId, gramUnitId]
  );

  await client.query(
    `INSERT INTO dietary_rule (rule_id, code, name, rule_kind, status)
     VALUES ($1, $2, 'Ăn chay', 'DIET', 'ACTIVE')`,
    [ruleId, `RULE_${ruleId.slice(0, 8)}`]
  );

  await client.query(
    `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status)
     VALUES ($1, NULL, $2, 'CURATED', NULL, 'ACTIVE')`,
    [recipeId, accountId]
  );

  await client.query(
    `INSERT INTO recipe_version (recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed)
     VALUES ($1, $2, 1, 'Canh cà chua', '2.000000', TRUE)`,
    [recipeVersionId, recipeId]
  );

  await client.query(
    `INSERT INTO meal_plan (plan_id, scope_id, created_by, plan_type, start_date, end_date, status)
     VALUES ($1, $2, $3, 'DAY', '2026-11-24', '2026-11-24', 'DRAFT')`,
    [planId, personalScopeId, accountId]
  );

  await client.query(
    `INSERT INTO meal_slot (slot_id, plan_id, meal_date, meal_type)
     VALUES ($1, $2, '2026-11-24', 'LUNCH')`,
    [slotId, planId]
  );

  return {
    accountId,
    secondAccountId,
    personalScopeId,
    groupScopeId,
    categoryId,
    foodId,
    gramUnitId,
    kgUnitId,
    conversionId,
    ruleId,
    recipeId,
    recipeVersionId,
    planId,
    slotId
  };
}

describe('PostgreSQL Full Migration 001–003 (50 domain tables: 49 + push_subscription [BT-R04], 2 views, [BT-R02], locks)', () => {
  let pool: Pool;

  beforeAll(async () => {
    const testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });

    const encoding = await verifyDatabaseUtf8(pool);
    expect(encoding).toBe('UTF8');

    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  });

  afterAll(async () => {
    await pool.end();
  });

  it('applies 001–004 idempotently, creating 50 domain tables (49 + push_subscription), 2 views, and all §9 indexes', async () => {
    const first = await runMigrations(pool);
    expect(first.applied).toEqual([
      '001_identity_catalog_stock.sql',
      '002_recipe_plan_ai_ops_views.sql',
      '003_push_subscription.sql',
      '004_custom_unit.sql'
    ]);
    expect(first.skipped).toEqual([]);

    const second = await runMigrations(pool);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual([
      '001_identity_catalog_stock.sql',
      '002_recipe_plan_ai_ops_views.sql',
      '003_push_subscription.sql',
      '004_custom_unit.sql'
    ]);

    const applied = await listAppliedMigrations(pool);
    expect(applied.map((m) => m.id)).toEqual([
      '001_identity_catalog_stock.sql',
      '002_recipe_plan_ai_ops_views.sql',
      '003_push_subscription.sql',
      '004_custom_unit.sql'
    ]);

    const tablesRes = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    const actualTables = tablesRes.rows.map((r) => r.table_name);
    for (const table of EXPECTED_50_TABLES) {
      expect(actualTables).toContain(table);
    }
    // 50 domain tables (49 + push_subscription [BT-R04]) + schema_migrations = 51 base tables
    expect(actualTables).toHaveLength(51);

    const viewsRes = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.views
       WHERE table_schema = 'public'
       ORDER BY table_name`
    );
    expect(viewsRes.rows.map((r) => r.table_name)).toEqual(['v_lot_balance', 'v_lot_state']);

    const idxRes = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`
    );
    const actualIndexes = idxRes.rows.map((r) => r.indexname);
    for (const idx of EXPECTED_SECTION_9_INDEXES) {
      expect(actualIndexes).toContain(idx);
    }
  });

  it('enforces MEAL_DISH XOR, deferred FKs to MEAL_PLAN, RECIPE origin/UQ, and NOTIFICATION UQs', async () => {
    await withRollback(pool, async (client) => {
      const fx = await insertFullFixtures(client);

      const requestId = randomUUID();
      const candidateId = randomUUID();
      await client.query(
        `INSERT INTO ai_request (request_id, requested_by, scope_id, servings, inventory_version, status, used_fallback, correlation_id)
         VALUES ($1, $2, $3, '2.000000', 1, 'SUCCEEDED', FALSE, 'corr-1')`,
        [requestId, fx.accountId, fx.personalScopeId]
      );
      await client.query(
        `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, fallback_recipe_version_id, title, base_servings, instructions, validation_status, checked_at)
         VALUES ($1, $2, 1, 'AI', NULL, 'Canh trứng', '2.000000', '["Đun nước","Thả cà chua"]'::jsonb, 'ACCEPTED', NOW())`,
        [candidateId, requestId]
      );

      // MEAL_DISH XOR: both NULL rejected
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO meal_dish (dish_id, slot_id, recipe_version_id, candidate_id, servings)
             VALUES ($1, $2, NULL, NULL, '1.000000')`,
            [randomUUID(), fx.slotId]
          ),
        '23514'
      );

      // MEAL_DISH XOR: both non-NULL rejected
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO meal_dish (dish_id, slot_id, recipe_version_id, candidate_id, servings)
             VALUES ($1, $2, $3, $4, '1.000000')`,
            [randomUUID(), fx.slotId, fx.recipeVersionId, candidateId]
          ),
        '23514'
      );

      // MEAL_DISH XOR: valid recipe_version_id only
      await client.query(
        `INSERT INTO meal_dish (dish_id, slot_id, recipe_version_id, candidate_id, servings)
         VALUES ($1, $2, $3, NULL, '1.000000')`,
        [randomUUID(), fx.slotId, fx.recipeVersionId]
      );

      // Deferred FK: shopping_item.source_plan_id & missing_generation.plan_id must reference meal_plan
      const listId = randomUUID();
      await client.query(
        `INSERT INTO shopping_list (list_id, scope_id, created_by, name, period_type, start_date, end_date, status)
         VALUES ($1, $2, $3, 'List 1', 'DAY', '2026-11-24', '2026-11-24', 'DRAFT')`,
        [listId, fx.personalScopeId, fx.accountId]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO shopping_item (item_id, list_id, food_id, entered_name, quantity, conversion_id, source_plan_id, need_date)
             VALUES ($1, $2, $3, 'Cà chua', '1.000000', $4, $5, '2026-11-24')`,
            [randomUUID(), listId, fx.foodId, fx.conversionId, randomUUID()]
          ),
        '23503'
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO missing_generation (generation_id, requested_by, plan_id, target_list_id, idempotency_key, request_hash, plan_version, inventory_version, result_code)
             VALUES ($1, $2, $3, NULL, 'mg-bad', 'h-bad', 1, 1, 'NO_SHORTAGE')`,
            [randomUUID(), fx.accountId, randomUUID()]
          ),
        '23503'
      );

      // Valid plan_id succeeds for both
      const itemId = randomUUID();
      await client.query(
        `INSERT INTO shopping_item (item_id, list_id, food_id, entered_name, quantity, conversion_id, source_plan_id, need_date)
         VALUES ($1, $2, $3, 'Cà chua', '1.000000', $4, $5, '2026-11-24')`,
        [itemId, listId, fx.foodId, fx.conversionId, fx.planId]
      );
      await client.query(
        `INSERT INTO missing_generation (generation_id, requested_by, plan_id, target_list_id, idempotency_key, request_hash, plan_version, inventory_version, result_code)
         VALUES ($1, $2, $3, $4, 'mg-ok', 'h-ok', 1, 1, 'UPDATED')`,
        [randomUUID(), fx.accountId, fx.planId, listId]
      );

      // RECIPE UQ(owner_scope_id, source_candidate_id) prevents duplicate save for same scope, allows another scope
      const secondPersonalScopeId = randomUUID();
      await client.query(
        `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id) VALUES ($1, 'PERSONAL', $2)`,
        [secondPersonalScopeId, fx.secondAccountId]
      );
      await client.query(
        `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status)
         VALUES ($1, $2, $3, 'AI_SAVED', $4, 'ACTIVE')`,
        [randomUUID(), fx.personalScopeId, fx.accountId, candidateId]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status)
             VALUES ($1, $2, $3, 'AI_SAVED', $4, 'ACTIVE')`,
            [randomUUID(), fx.personalScopeId, fx.accountId, candidateId]
          ),
        '23505'
      );
      await client.query(
        `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status)
         VALUES ($1, $2, $3, 'AI_SAVED', $4, 'ACTIVE')`,
        [randomUUID(), secondPersonalScopeId, fx.secondAccountId, candidateId]
      );

      // NOTIFICATION ASSIGNMENT partial UQ(item_id, item_version) & INVITATION UQ(invitation_id)
      await client.query(
        `INSERT INTO notification (notification_id, notification_type, title, body, item_id, item_version)
         VALUES ($1, 'ASSIGNMENT', 'Phân công', 'Mua cà chua', $2, 1)`,
        [randomUUID(), itemId]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO notification (notification_id, notification_type, title, body, item_id, item_version)
             VALUES ($1, 'ASSIGNMENT', 'Phân công', 'Trùng', $2, 1)`,
            [randomUUID(), itemId]
          ),
        '23505'
      );
    });
  });

  it('enforces [BT-R02] CASCADE/RESTRICT semantics and AI_CANDIDATE.instructions JSON string[] validation', async () => {
    await withRollback(pool, async (client) => {
      const fx = await insertFullFixtures(client);

      const reqUnrefId = randomUUID();
      await client.query(
        `INSERT INTO ai_request (request_id, requested_by, scope_id, servings, inventory_version, status, used_fallback, correlation_id)
         VALUES ($1, $2, $3, '2.000000', 1, 'SUCCEEDED', FALSE, 'corr-r02-1')`,
        [reqUnrefId, fx.accountId, fx.groupScopeId]
      );
      await client.query(
        `INSERT INTO ai_request_diner (request_id, account_id, profile_version, grant_version, membership_version)
         VALUES ($1, $2, 1, 1, 1)`,
        [reqUnrefId, fx.accountId]
      );
      await client.query(
        `INSERT INTO ai_request_rule (request_id, rule_id, strength)
         VALUES ($1, $2, 'HARD')`,
        [reqUnrefId, fx.ruleId]
      );
      await client.query(
        `INSERT INTO ai_request_excluded_food (request_id, food_id)
         VALUES ($1, $2)`,
        [reqUnrefId, fx.foodId]
      );

      // RESTRICT blocks deleting referenced dietary_rule / standard_food / account
      await expectPgError(
        client,
        () => client.query(`DELETE FROM dietary_rule WHERE rule_id = $1`, [fx.ruleId]),
        '23503'
      );
      await expectPgError(
        client,
        () => client.query(`DELETE FROM standard_food WHERE food_id = $1`, [fx.foodId]),
        '23503'
      );
      await expectPgError(
        client,
        () => client.query(`DELETE FROM account WHERE account_id = $1`, [fx.accountId]),
        '23503'
      );

      // Invalid AI instructions rejected (empty array, non-string element, >2000 chars)
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, title, base_servings, instructions, validation_status, checked_at)
             VALUES ($1, $2, 1, 'AI', 'Bad 1', '1.000000', '[]'::jsonb, 'ACCEPTED', NOW())`,
            [randomUUID(), reqUnrefId]
          ),
        '23514'
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, title, base_servings, instructions, validation_status, checked_at)
             VALUES ($1, $2, 2, 'AI', 'Bad 2', '1.000000', '[123]'::jsonb, 'ACCEPTED', NOW())`,
            [randomUUID(), reqUnrefId]
          ),
        '23514'
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, title, base_servings, instructions, validation_status, checked_at)
             VALUES ($1, $2, 3, 'AI', 'Bad 3', '1.000000', $3::jsonb, 'ACCEPTED', NOW())`,
            [randomUUID(), reqUnrefId, JSON.stringify(['x'.repeat(2001)])]
          ),
        '23514'
      );

      // Valid candidate on unreferenced request -> deleting ai_request cascades cleanly
      const candUnrefId = randomUUID();
      await client.query(
        `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, title, base_servings, instructions, validation_status, checked_at)
         VALUES ($1, $2, 1, 'AI', 'Món tạm', '2.000000', '["Bước 1","Bước 2"]'::jsonb, 'ACCEPTED', NOW())`,
        [candUnrefId, reqUnrefId]
      );
      await client.query(
        `INSERT INTO ai_candidate_ingredient (candidate_id, ingredient_no, raw_name, food_id, quantity, conversion_id, available_standard_qty, missing_standard_qty)
         VALUES ($1, 1, 'Cà chua', $2, '1.000000', $3, '0.000000', '1000.000000')`,
        [candUnrefId, fx.foodId, fx.conversionId]
      );
      await client.query(`DELETE FROM ai_request WHERE request_id = $1`, [reqUnrefId]);

      const remainingDiner = await client.query(
        `SELECT 1 FROM ai_request_diner WHERE request_id = $1`,
        [reqUnrefId]
      );
      expect(remainingDiner.rowCount).toBe(0);

      // Referenced candidate (by MEAL_DISH) blocks deleting AI_REQUEST via RESTRICT
      const reqRefId = randomUUID();
      const candRefId = randomUUID();
      await client.query(
        `INSERT INTO ai_request (request_id, requested_by, scope_id, servings, inventory_version, status, used_fallback, correlation_id)
         VALUES ($1, $2, $3, '2.000000', 1, 'SUCCEEDED', FALSE, 'corr-r02-2')`,
        [reqRefId, fx.accountId, fx.personalScopeId]
      );
      await client.query(
        `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, title, base_servings, instructions, validation_status, checked_at)
         VALUES ($1, $2, 1, 'AI', 'Món đã gắn', '2.000000', '["Bước 1"]'::jsonb, 'ACCEPTED', NOW())`,
        [candRefId, reqRefId]
      );
      await client.query(
        `INSERT INTO meal_dish (dish_id, slot_id, recipe_version_id, candidate_id, servings)
         VALUES ($1, $2, NULL, $3, '2.000000')`,
        [randomUUID(), fx.slotId, candRefId]
      );

      await expectPgError(
        client,
        () => client.query(`DELETE FROM ai_request WHERE request_id = $1`, [reqRefId]),
        '23503'
      );
    });
  });

  it('computes V_LOT_BALANCE and all 5 V_LOT_STATE states plus Vietnamese accent-insensitive search', async () => {
    await withRollback(pool, async (client) => {
      const fx = await insertFullFixtures(client);

      const bizRes = await client.query<{ biz: string }>(
        `SELECT (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE::TEXT AS biz`
      );
      const bizDate = bizRes.rows[0]!.biz;

      const addDays = async (days: number): Promise<string> => {
        const r = await client.query<{ d: string }>(`SELECT ($1::DATE + $2::INT)::TEXT AS d`, [
          bizDate,
          days
        ]);
        return r.rows[0]!.d;
      };

      const validDate = await addDays(10);
      const expiringDate = await addDays(3);
      const expiredDate = await addDays(-1);

      const createLot = async (
        expiryDate: string,
        enteredName: string,
        initialQty: string
      ): Promise<string> => {
        const lotId = randomUUID();
        const changeId = randomUUID();
        await client.query(
          `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash)
           VALUES ($1, $2, $3, 'MANUAL_IN', $4, 'hash')`,
          [changeId, fx.personalScopeId, fx.accountId, `in-${lotId}`]
        );
        await client.query(
          `INSERT INTO inventory_lot (lot_id, scope_id, food_id, entered_name, category_at_entry_id, reporting_conversion_id, expiry_date, storage_location, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'Tủ mát', $8)`,
          [lotId, fx.personalScopeId, fx.foodId, enteredName, fx.categoryId, fx.conversionId, expiryDate, fx.accountId]
        );
        await client.query(
          `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
           VALUES ($1, $2, $3, 1)`,
          [changeId, lotId, initialQty]
        );
        return lotId;
      };

      const lotValid = await createLot(validDate, 'Cà chua bi', '2.000000');
      const lotExpiring = await createLot(expiringDate, 'Đậu phụ non', '1.500000');
      const lotExpired = await createLot(expiredDate, 'Rau muống', '1.000000');
      const lotUsedUp = await createLot(validDate, 'Ớt chuông', '1.000000');
      const lotDiscarded = await createLot(expiredDate, 'Cà rốt', '1.000000');

      // Use up lotUsedUp completely via USE (version 2)
      const useChangeId = randomUUID();
      await client.query(
        `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash)
         VALUES ($1, $2, $3, 'USE', 'use-1', 'hash-use')`,
        [useChangeId, fx.personalScopeId, fx.accountId]
      );
      await client.query(
        `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
         VALUES ($1, $2, '-1.000000', 2)`,
        [useChangeId, lotUsedUp]
      );

      // Reopen lotDiscarded (+0.5 at v2), then EXPIRED_DISCARD (-1.5 at v3) with reason_note
      const corrPlusId = randomUUID();
      await client.query(
        `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash, reason_note)
         VALUES ($1, $2, $3, 'CORRECTION', 'corr-plus', 'hash-c', 'Đếm lại')`,
        [corrPlusId, fx.personalScopeId, fx.accountId]
      );
      await client.query(
        `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
         VALUES ($1, $2, '0.500000', 2)`,
        [corrPlusId, lotDiscarded]
      );

      const discardChangeId = randomUUID();
      await client.query(
        `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash, reason_note)
         VALUES ($1, $2, $3, 'EXPIRED_DISCARD', 'disc-1', 'hash-d', 'Hỏng mốc')`,
        [discardChangeId, fx.personalScopeId, fx.accountId]
      );
      await client.query(
        `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
         VALUES ($1, $2, '-1.500000', 3)`,
        [discardChangeId, lotDiscarded]
      );

      const statesRes = await client.query<{
        lot_id: string;
        lot_state: string;
        balance: string;
        standard_balance: string;
        last_reason_note: string | null;
      }>(
        `SELECT lot_id, lot_state, balance, standard_balance, last_reason_note
         FROM v_lot_state
         WHERE scope_id = $1`,
        [fx.personalScopeId]
      );

      const byLot = new Map(statesRes.rows.map((r) => [r.lot_id, r]));
      expect(byLot.get(lotValid)?.lot_state).toBe('VALID');
      expect(byLot.get(lotValid)?.balance).toBe('2.000000');
      expect(Number(byLot.get(lotValid)?.standard_balance)).toBe(2000);

      expect(byLot.get(lotExpiring)?.lot_state).toBe('EXPIRING');
      expect(byLot.get(lotExpired)?.lot_state).toBe('EXPIRED');
      expect(byLot.get(lotUsedUp)?.lot_state).toBe('USED_UP');

      expect(byLot.get(lotDiscarded)?.lot_state).toBe('DISCARDED');
      expect(byLot.get(lotDiscarded)?.last_reason_note).toBe('Hỏng mốc');

      // Accent-insensitive Vietnamese search helper (including đ/Đ and NFD combining characters)
      const searchRes = await client.query<{ entered_name: string }>(
        `SELECT entered_name
         FROM inventory_lot
         WHERE scope_id = $1
           AND dctl_unaccent_lower(entered_name) LIKE '%' || dctl_unaccent_lower($2) || '%'`,
        [fx.personalScopeId, 'dau phu']
      );
      expect(searchRes.rows.map((r) => r.entered_name)).toEqual(['Đậu phụ non']);

      const nfdRes = await client.query<{ folded: string }>(
        `SELECT dctl_unaccent_lower($1) AS folded`,
        ['Ca\u0300 chua Đỏ']
      );
      expect(nfdRes.rows[0]?.folded).toBe('ca chua do');
    });
  });

  it('enforces concurrent catalog advisory locks: shared+shared allowed, write vs shared mutually exclusive', async () => {
    const c1 = await pool.connect();
    const c2 = await pool.connect();

    try {
      // 1. Two transactions can hold shared catalog locks simultaneously
      await c1.query('BEGIN');
      await c2.query('BEGIN');
      await acquireCatalogSharedLock(c1);
      expect(await tryAcquireCatalogSharedLock(c2)).toBe(true);
      // While c1 holds shared lock, c2 cannot acquire exclusive write lock
      expect(await tryAcquireCatalogWriteLock(c2)).toBe(false);
      await c1.query('COMMIT');
      await c2.query('COMMIT');

      // 2. Exclusive write lock blocks shared lock until writer commits
      await c1.query('BEGIN');
      await acquireCatalogWriteLock(c1);

      await c2.query('BEGIN');
      expect(await tryAcquireCatalogSharedLock(c2)).toBe(false);

      // Blocking shared lock waits until c1 commits
      let sharedAcquiredAfterCommit = false;
      const waitingShared = acquireCatalogSharedLock(c2).then(() => {
        sharedAcquiredAfterCommit = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(sharedAcquiredAfterCommit).toBe(false);

      await c1.query('COMMIT');
      await waitingShared;
      expect(sharedAcquiredAfterCommit).toBe(true);
      await c2.query('COMMIT');
    } finally {
      await c1.query('ROLLBACK').catch(() => undefined);
      await c2.query('ROLLBACK').catch(() => undefined);
      c1.release();
      c2.release();
    }
  });
});
