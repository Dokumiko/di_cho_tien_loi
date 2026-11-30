import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const EXPECTED_23_TABLES = [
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
  'missing_generation'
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

interface SeedFixtures {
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
  listId: string;
  itemId: string;
}

async function insertBaseFixtures(client: PoolClient): Promise<SeedFixtures> {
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
  const listId = randomUUID();
  const itemId = randomUUID();

  await client.query(
    `INSERT INTO account (account_id, username, email, password_hash, system_role, status)
     VALUES
       ($1, $2, $3, 'argon2id$hash1', 'USER', 'ACTIVE'),
       ($4, $5, $6, 'argon2id$hash2', 'USER', 'ACTIVE')`,
    [
      accountId,
      `user_${accountId.slice(0, 8)}`,
      `${accountId.slice(0, 8)}@test.local`,
      secondAccountId,
      `user_${secondAccountId.slice(0, 8)}`,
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
     VALUES ($1, 'Gia dinh Test', 'ACTIVE', $2)`,
    [groupScopeId, accountId]
  );

  await client.query(
    `INSERT INTO food_category (category_id, code, name, status)
     VALUES ($1, $2, 'Rau cu', 'ACTIVE')`,
    [categoryId, `CAT_${categoryId.slice(0, 8)}`]
  );

  await client.query(
    `INSERT INTO standard_food (food_id, category_id, code, name, status)
     VALUES ($1, $2, $3, 'Ca chua', 'ACTIVE')`,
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
     VALUES ($1, $2, 'An chay', 'DIET', 'ACTIVE')`,
    [ruleId, `RULE_${ruleId.slice(0, 8)}`]
  );

  await client.query(
    `INSERT INTO shopping_list (list_id, scope_id, created_by, name, period_type, start_date, end_date, status)
     VALUES ($1, $2, $3, 'Danh sach ngay', 'DAY', '2026-11-24', '2026-11-24', 'DRAFT')`,
    [listId, personalScopeId, accountId]
  );

  await client.query(
    `INSERT INTO shopping_item (item_id, list_id, food_id, entered_name, quantity, conversion_id)
     VALUES ($1, $2, $3, 'Ca chua', '1.500000', $4)`,
    [itemId, listId, foodId, conversionId]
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
    listId,
    itemId
  };
}

describe('PostgreSQL Migration Part 1 (23 tables)', () => {
  let pool: Pool;
  let part1MigrationsDir: string;

  beforeAll(async () => {
    const testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });

    const encoding = await verifyDatabaseUtf8(pool);
    expect(encoding).toBe('UTF8');

    // Copy only 001_identity_catalog_stock.sql so Part 1 tests stay isolated from later migrations.
    part1MigrationsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dctl-mig-part1-'));
    fs.copyFileSync(
      path.resolve('src/adapters/sql/migrations/001_identity_catalog_stock.sql'),
      path.join(part1MigrationsDir, '001_identity_catalog_stock.sql')
    );

    // Start from an empty public schema so both fresh migration and idempotency are verified.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  });

  afterAll(async () => {
    fs.rmSync(part1MigrationsDir, { recursive: true, force: true });
    await pool.end();
  });

  it('applies 001_identity_catalog_stock.sql idempotently and records schema_migrations', async () => {
    const first = await runMigrations(pool, { migrationsDir: part1MigrationsDir });
    expect(first.applied).toEqual(['001_identity_catalog_stock.sql']);
    expect(first.skipped).toEqual([]);

    const second = await runMigrations(pool, { migrationsDir: part1MigrationsDir });
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(['001_identity_catalog_stock.sql']);

    const applied = await listAppliedMigrations(pool);
    expect(applied).toHaveLength(1);
    expect(applied[0]?.id).toBe('001_identity_catalog_stock.sql');
    expect(applied[0]?.checksum).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects running migrations if an applied SQL file checksum changes', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dctl-mig-'));
    try {
      fs.writeFileSync(
        path.join(tempDir, '001_identity_catalog_stock.sql'),
        '-- tampered sql\n',
        'utf8'
      );
      await expect(runMigrations(pool, { migrationsDir: tempDir })).rejects.toThrow(
        /checksum mismatch/i
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('creates all 23 expected tables with exact NUMERIC(18,6) and NUMERIC(24,12) columns', async () => {
    const tableRes = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    const actualTables = tableRes.rows.map((row) => row.table_name);

    for (const table of EXPECTED_23_TABLES) {
      expect(actualTables).toContain(table);
    }
    // 23 domain tables + schema_migrations = 24 base tables
    expect(actualTables).toHaveLength(24);

    const numRes = await pool.query<{
      table_name: string;
      column_name: string;
      numeric_precision: number;
      numeric_scale: number;
    }>(
      `SELECT table_name, column_name, numeric_precision, numeric_scale
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND (
           (table_name = 'shopping_item' AND column_name = 'quantity')
           OR (table_name = 'inventory_movement' AND column_name = 'quantity_delta')
           OR (table_name = 'unit_conversion' AND column_name = 'factor')
         )`
    );

    const byCol = new Map(
      numRes.rows.map((r) => [`${r.table_name}.${r.column_name}`, `${r.numeric_precision},${r.numeric_scale}`])
    );
    expect(byCol.get('shopping_item.quantity')).toBe('18,6');
    expect(byCol.get('inventory_movement.quantity_delta')).toBe('18,6');
    expect(byCol.get('unit_conversion.factor')).toBe('24,12');
  });

  it('enforces partial unique indexes on admin, personal scope, leader, invitation, user constraint, conversion, and idempotency', async () => {
    await withRollback(pool, async (client) => {
      const fx = await insertBaseFixtures(client);

      // 1. Single ADMIN partial UQ
      await client.query(
        `INSERT INTO account (account_id, username, email, password_hash, system_role, status)
         VALUES ($1, 'admin1', 'admin1@test.local', 'h', 'ADMIN', 'ACTIVE')`,
        [randomUUID()]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO account (account_id, username, email, password_hash, system_role, status)
             VALUES ($1, 'admin2', 'admin2@test.local', 'h', 'ADMIN', 'ACTIVE')`,
            [randomUUID()]
          ),
        '23505'
      );

      // 2. Single PERSONAL DATA_SCOPE per owner; multiple GROUP scopes allowed
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id)
             VALUES ($1, 'PERSONAL', $2)`,
            [randomUUID(), fx.accountId]
          ),
        '23505'
      );
      await client.query(
        `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id)
         VALUES ($1, 'GROUP', NULL)`,
        [randomUUID()]
      );

      // 3. Single ACTIVE leader per group; LEFT leader does not block new ACTIVE leader
      await client.query(
        `INSERT INTO group_member (group_id, account_id, membership_status, is_leader)
         VALUES ($1, $2, 'ACTIVE', TRUE)`,
        [fx.groupScopeId, fx.accountId]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO group_member (group_id, account_id, membership_status, is_leader)
             VALUES ($1, $2, 'ACTIVE', TRUE)`,
            [fx.groupScopeId, fx.secondAccountId]
          ),
        '23505'
      );
      await client.query(
        `UPDATE group_member SET membership_status = 'LEFT', left_at = NOW()
         WHERE group_id = $1 AND account_id = $2`,
        [fx.groupScopeId, fx.accountId]
      );
      await client.query(
        `INSERT INTO group_member (group_id, account_id, membership_status, is_leader)
         VALUES ($1, $2, 'ACTIVE', TRUE)`,
        [fx.groupScopeId, fx.secondAccountId]
      );

      // 4. Single PENDING invitation per (group, recipient); EXPIRED/REJECTED allowed alongside PENDING
      await client.query(
        `INSERT INTO group_invitation (invitation_id, group_id, recipient_id, invited_by, status, sent_at, expires_at)
         VALUES ($1, $2, $3, $4, 'EXPIRED', '2026-11-01T00:00:00Z', '2026-11-08T00:00:00Z')`,
        [randomUUID(), fx.groupScopeId, fx.accountId, fx.secondAccountId]
      );
      await client.query(
        `INSERT INTO group_invitation (invitation_id, group_id, recipient_id, invited_by, status, sent_at, expires_at)
         VALUES ($1, $2, $3, $4, 'PENDING', '2026-11-24T00:00:00Z', '2026-12-01T00:00:00Z')`,
        [randomUUID(), fx.groupScopeId, fx.accountId, fx.secondAccountId]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO group_invitation (invitation_id, group_id, recipient_id, invited_by, status, sent_at, expires_at)
             VALUES ($1, $2, $3, $4, 'PENDING', '2026-11-24T01:00:00Z', '2026-12-01T01:00:00Z')`,
            [randomUUID(), fx.groupScopeId, fx.accountId, fx.secondAccountId]
          ),
        '23505'
      );

      // 5. USER_CONSTRAINT unique (account_id, rule_id) when rule_id IS NOT NULL; multiple raw_text allowed
      await client.query(
        `INSERT INTO user_constraint (constraint_id, account_id, rule_id, raw_text, strength)
         VALUES
           ($1, $2, $3, NULL, 'SOFT'),
           ($4, $2, NULL, 'Khong an hanh', 'SOFT'),
           ($5, $2, NULL, 'Di ung la', 'HARD')`,
        [randomUUID(), fx.accountId, fx.ruleId, randomUUID(), randomUUID()]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO user_constraint (constraint_id, account_id, rule_id, raw_text, strength)
             VALUES ($1, $2, $3, NULL, 'HARD')`,
            [randomUUID(), fx.accountId, fx.ruleId]
          ),
        '23505'
      );

      // 6. UNIT_CONVERSION single enabled=TRUE per (from, to); disabled revision allowed
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO unit_conversion (conversion_id, from_unit_id, to_unit_id, revision_no, factor, enabled)
             VALUES ($1, $2, $3, 2, '1000.000000000000', TRUE)`,
            [randomUUID(), fx.kgUnitId, fx.gramUnitId]
          ),
        '23505'
      );
      await client.query(
        `INSERT INTO unit_conversion (conversion_id, from_unit_id, to_unit_id, revision_no, factor, enabled)
         VALUES ($1, $2, $3, 2, '1000.000000000000', FALSE)`,
        [randomUUID(), fx.kgUnitId, fx.gramUnitId]
      );

      // 7. STOCK_CHANGE(actor_id, idempotency_key) & INVENTORY_MOVEMENT(lot_id, lot_version_after)
      const changeId1 = randomUUID();
      const changeId2 = randomUUID();
      const lotId = randomUUID();
      await client.query(
        `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash)
         VALUES ($1, $2, $3, 'MANUAL_IN', 'idem-1', 'hash-1')`,
        [changeId1, fx.personalScopeId, fx.accountId]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash)
             VALUES ($1, $2, $3, 'MANUAL_IN', 'idem-1', 'hash-1')`,
            [changeId2, fx.personalScopeId, fx.accountId]
          ),
        '23505'
      );
      await client.query(
        `INSERT INTO inventory_lot (lot_id, scope_id, food_id, entered_name, category_at_entry_id, reporting_conversion_id, expiry_date, storage_location, created_by)
         VALUES ($1, $2, $3, 'Ca chua', $4, $5, '2026-12-01', 'Tu lanh', $6)`,
        [lotId, fx.personalScopeId, fx.foodId, fx.categoryId, fx.conversionId, fx.accountId]
      );
      await client.query(
        `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
         VALUES ($1, $2, '1.000000', 1)`,
        [changeId1, lotId]
      );
      await client.query(
        `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash)
         VALUES ($1, $2, $3, 'USE', 'idem-2', 'hash-2')`,
        [changeId2, fx.personalScopeId, fx.accountId]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
             VALUES ($1, $2, '-0.500000', 1)`,
            [changeId2, lotId]
          ),
        '23505'
      );

      // 8. MISSING_GENERATION(requested_by, idempotency_key)
      const planId = randomUUID();
      await client.query(
        `INSERT INTO missing_generation (generation_id, requested_by, plan_id, target_list_id, idempotency_key, request_hash, plan_version, inventory_version, result_code)
         VALUES ($1, $2, $3, NULL, 'gen-1', 'ghash-1', 1, 1, 'NO_SHORTAGE')`,
        [randomUUID(), fx.accountId, planId]
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO missing_generation (generation_id, requested_by, plan_id, target_list_id, idempotency_key, request_hash, plan_version, inventory_version, result_code)
             VALUES ($1, $2, $3, NULL, 'gen-1', 'ghash-1', 1, 1, 'NO_SHORTAGE')`,
            [randomUUID(), fx.accountId, planId]
          ),
        '23505'
      );
    });
  });

  it('enforces CHECK constraints (delta=0, version<1, enums, ranges) and composite FK PURCHASE_LINE -> INVENTORY_MOVEMENT', async () => {
    await withRollback(pool, async (client) => {
      const fx = await insertBaseFixtures(client);

      // version_no < 1 rejected
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO account (account_id, username, email, password_hash, system_role, status, version_no)
             VALUES ($1, 'badver', 'badver@test.local', 'h', 'USER', 'ACTIVE', 0)`,
            [randomUUID()]
          ),
        '23514'
      );

      // invalid enum rejected
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO account (account_id, username, email, password_hash, system_role, status)
             VALUES ($1, 'badrole', 'badrole@test.local', 'h', 'SUPERUSER', 'ACTIVE')`,
            [randomUUID()]
          ),
        '23514'
      );

      // invalid DATA_SCOPE owner/type combinations rejected
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id)
             VALUES ($1, 'PERSONAL', NULL)`,
            [randomUUID()]
          ),
        '23514'
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id)
             VALUES ($1, 'GROUP', $2)`,
            [randomUUID(), fx.secondAccountId]
          ),
        '23514'
      );

      // invalid measurement_unit.dimension_code rejected; COUNT_PACK accepted
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO measurement_unit (unit_id, code, name, dimension_code, status)
             VALUES ($1, 'OTHER_U', 'Khac', 'OTHER', 'ACTIVE')`,
            [randomUUID()]
          ),
        '23514'
      );
      await client.query(
        `INSERT INTO measurement_unit (unit_id, code, name, dimension_code, status)
         VALUES ($1, 'PACK', 'Goi', 'COUNT_PACK', 'ACTIVE')`,
        [randomUUID()]
      );

      // DIETARY_RULE cannot target both food and category
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO dietary_rule (rule_id, code, name, rule_kind, allergen_food_id, allergen_category_id, status)
             VALUES ($1, 'BOTH', 'Both', 'ALLERGEN', $2, $3, 'ACTIVE')`,
            [randomUUID(), fx.foodId, fx.categoryId]
          ),
        '23514'
      );

      // SHOPPING_LIST DAY must have start_date = end_date
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO shopping_list (list_id, scope_id, created_by, name, period_type, start_date, end_date, status)
             VALUES ($1, $2, $3, 'Bad DAY', 'DAY', '2026-11-24', '2026-11-25', 'DRAFT')`,
            [randomUUID(), fx.personalScopeId, fx.accountId]
          ),
        '23514'
      );

      // SHOPPING_ITEM quantity <= 0 rejected; source_plan_id without need_date rejected
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO shopping_item (item_id, list_id, food_id, entered_name, quantity, conversion_id)
             VALUES ($1, $2, $3, 'Zero', '0', $4)`,
            [randomUUID(), fx.listId, fx.foodId, fx.conversionId]
          ),
        '23514'
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO shopping_item (item_id, list_id, food_id, entered_name, quantity, conversion_id, source_plan_id, need_date)
             VALUES ($1, $2, $3, 'Missing date', '1', $4, $5, NULL)`,
            [randomUUID(), fx.listId, fx.foodId, fx.conversionId, randomUUID()]
          ),
        '23514'
      );

      // INVENTORY_MOVEMENT delta=0 and lot_version_after<1 rejected
      const changeId = randomUUID();
      const lotId = randomUUID();
      await client.query(
        `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash)
         VALUES ($1, $2, $3, 'PURCHASE_IN', 'buy-1', 'bhash-1')`,
        [changeId, fx.personalScopeId, fx.accountId]
      );
      await client.query(
        `INSERT INTO purchase_transaction (change_id, list_id) VALUES ($1, $2)`,
        [changeId, fx.listId]
      );
      await client.query(
        `INSERT INTO inventory_lot (lot_id, scope_id, food_id, entered_name, category_at_entry_id, reporting_conversion_id, expiry_date, storage_location, created_by)
         VALUES ($1, $2, $3, 'Ca chua', $4, $5, '2026-12-01', 'Tu mat', $6)`,
        [lotId, fx.personalScopeId, fx.foodId, fx.categoryId, fx.conversionId, fx.accountId]
      );

      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
             VALUES ($1, $2, '0', 1)`,
            [changeId, lotId]
          ),
        '23514'
      );
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
             VALUES ($1, $2, '1.500000', 0)`,
            [changeId, lotId]
          ),
        '23514'
      );

      // Composite FK PURCHASE_LINE(change_id, lot_id) -> INVENTORY_MOVEMENT(change_id, lot_id)
      await expectPgError(
        client,
        () =>
          client.query(
            `INSERT INTO purchase_line (item_id, change_id, lot_id)
             VALUES ($1, $2, $3)`,
            [fx.itemId, changeId, lotId]
          ),
        '23503'
      );

      // Insert matching movement then purchase_line succeeds
      await client.query(
        `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
         VALUES ($1, $2, '1.500000', 1)`,
        [changeId, lotId]
      );
      await client.query(
        `INSERT INTO purchase_line (item_id, change_id, lot_id)
         VALUES ($1, $2, $3)`,
        [fx.itemId, changeId, lotId]
      );

      // ON DELETE RESTRICT protects referenced records
      await expectPgError(
        client,
        () => client.query(`DELETE FROM food_category WHERE category_id = $1`, [fx.categoryId]),
        '23503'
      );

      // Verify DATE parser returns YYYY-MM-DD string and NUMERIC returns decimal string
      const lotRead = await client.query<{ expiry_date: unknown }>(
        `SELECT expiry_date FROM inventory_lot WHERE lot_id = $1`,
        [lotId]
      );
      expect(lotRead.rows[0]?.expiry_date).toBe('2026-12-01');
    });
  });
});
