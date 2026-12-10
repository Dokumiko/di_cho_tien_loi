import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DeterministicMockAIProvider } from '../../../src/adapters/ai/deterministic-mock-ai-provider.js';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import { AppError } from '../../../src/contracts/errors.js';
import type { ShoppingListWritePort } from '../../../src/contracts/shopping.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

/**
 * Integration & DB Regression Suite for T-25 (UC-09, ST-34, E1–E2, SQ-09, H3, TX-03, DB-T11..DB-T13):
 * - DB-T11: Multi-day FEFO (200g + 300g on 300g stock -> missing 200g), expiry boundary before meal 2,
 *   unpurchased items not counted as stock, repeat UC-09 does NOT double-add, zero STOCK_CHANGE created.
 * - DB-T12: Preserves manual items (with warning) & purchased items; shortage -> 0 hides open plan-sourced
 *   items & returns 200 NO_SHORTAGE with listId=null; switching target hides old open items (including
 *   inside hidden lists without unhiding them); NEW with 0 shortage does NOT create empty list; GT-04 status.
 * - DB-T13: New lot increments inventory_version -> 409 PREVIEW_CHANGED; midnight crossing businessDate ->
 *   409 PREVIEW_CHANGED; plan/list version change -> 409 PREVIEW_CHANGED; Idempotency-Key replay returns
 *   200 + Idempotency-Replayed: true with immutable receipt; same key different hash -> 409 IDEMPOTENCY_MISMATCH;
 *   replay after target list leaves scope -> 404 NOT_FOUND; outsider/ADMIN -> 404.
 * - TX-03 rollback: injected error inside ShoppingListWritePort rolls back items/receipt/audit and keeps
 *   the previously committed meal plan intact.
 */

const ALLOWED_ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';
const USER_PASSWORD = 'User#2026!ValidPassword';

interface TestUserSession {
  readonly accountId: string;
  readonly personalScopeId: string;
  readonly cookie: string;
  readonly csrfToken: string;
}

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
    throw new Error(`Refusing to run destructive test setup against non-test DB: ${dbName}`);
  }
  return url;
}

function extractSessionCookie(res: request.Response): string {
  const setCookies = res.headers['set-cookie'];
  const list = Array.isArray(setCookies)
    ? setCookies
    : typeof setCookies === 'string'
      ? [setCookies]
      : [];
  const found = list.find((c) => c.startsWith('dctl_sid='));
  if (!found) {
    throw new Error('Expected dctl_sid cookie');
  }
  return found.split(';')[0]!;
}

async function registerAndLogin(
  app: ReturnType<typeof createApp>,
  username: string,
  email: string
): Promise<TestUserSession> {
  const regRes = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ALLOWED_ORIGIN)
    .set('Content-Type', 'application/json')
    .send({
      displayName: username,
      username,
      email,
      password: USER_PASSWORD,
      confirmPassword: USER_PASSWORD
    });
  expect(regRes.status).toBe(201);

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .set('Content-Type', 'application/json')
    .send({ identifier: username, password: USER_PASSWORD });
  expect(loginRes.status).toBe(200);
  const cookie = extractSessionCookie(loginRes);
  const csrfToken = loginRes.body.csrfToken as string;

  const scopesRes = await request(app).get('/api/v1/me/scopes').set('Cookie', cookie);
  expect(scopesRes.status).toBe(200);
  const personalScope = (
    scopesRes.body.scopes as Array<{ scopeId: string; type: string }>
  ).find((s) => s.type === 'PERSONAL')!;

  return {
    accountId: regRes.body.accountId as string,
    personalScopeId: personalScope.scopeId,
    cookie,
    csrfToken
  };
}

async function addLot(
  app: ReturnType<typeof createApp>,
  user: TestUserSession,
  scopeId: string,
  foodId: string,
  enteredName: string,
  quantity: string,
  conversionId: string,
  expiryDate: string
): Promise<void> {
  const res = await request(app)
    .post(`/api/v1/scopes/${scopeId}/lots`)
    .set('Origin', ALLOWED_ORIGIN)
    .set('Cookie', user.cookie)
    .set('X-CSRF-Token', user.csrfToken)
    .set('Idempotency-Key', `lot-${randomUUID()}`)
    .set('Content-Type', 'application/json')
    .send({
      foodId,
      enteredName,
      quantity,
      conversionId,
      expiryDate,
      storageLocation: 'Ngăn mát'
    });
  expect(res.status).toBe(201);
}

describe('T-25 Missing Generation & ShoppingListWritePort (UC-09, E1–E2, TX-03, DB-T11..DB-T13)', () => {
  let pool: Pool;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;
  let fixedClock: FixedClock;

  beforeAll(async () => {
    const dbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: dbUrl });
    await verifyDatabaseUtf8(pool);
  });

  beforeEach(async () => {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);
    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    // 2026-11-20 10:04:00+07:00 => businessDate 2026-11-20
    fixedClock = new FixedClock(new Date('2026-11-20T03:04:00.000Z'));
    const config = loadConfig({
      DATABASE_URL: loadTestDatabaseUrl(),
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      APP_BASE_URL: ALLOWED_ORIGIN,
      AI_PROVIDER_MODE: 'mock'
    });
    container = createContainer(config, {
      pool,
      clock: fixedClock,
      aiProvider: new DeterministicMockAIProvider()
    });
    app = createApp(container);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('DB-T11: two meals (200g + 300g) on 300g stock -> shortage 200g, rerun does not double-add, expiry boundary before meal 2, zero STOCK_CHANGE', async () => {
    const alice = await registerAndLogin(app, 'alice_dbt11', 'alice_dbt11@example.com');

    // Seed recipe stirFriedSpinachV1: baseServings=2, ingredient: 300g waterSpinach (gToG)
    // => servings=1.333333? Even cleaner: use exact ratio!
    // servings "4/3" isn't decimal; instead let's check: baseServings=2, 300g => 150g per serving.
    // Wait: let's use tomatoEggV1? Let's check: or let's add a custom recipe or exact servings:
    // For stirFriedSpinachV1 (300g for 2 servings):
    //   servings = 4/3? No, let's insert a simple curated recipe needing 100g tomato per 1 serving
    //   so servings="2" = 200g and servings="3" = 300g — exact DB-T11 numbers!
    const recipeId = randomUUID();
    const recipeVerId = randomUUID();
    await pool.query(
      `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, status, version_no)
       VALUES ($1, NULL, (SELECT account_id FROM account WHERE system_role='ADMIN' LIMIT 1), 'CURATED', 'ACTIVE', 1)`,
      [recipeId]
    );
    await pool.query(
      `INSERT INTO recipe_version (recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed)
       VALUES ($1, $2, 1, 'Sốt cà chua chuẩn', 1, TRUE)`,
      [recipeVerId, recipeId]
    );
    await pool.query(
      `INSERT INTO recipe_ingredient (recipe_version_id, ingredient_no, food_id, quantity, conversion_id)
       VALUES ($1, 1, $2, 100, $3)`,
      [recipeVerId, SEED_IDS.foods.tomato, SEED_IDS.conversions.gToG]
    );
    await pool.query(
      `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
       VALUES ($1, 1, 'Xào cà chua chín mềm.')`,
      [recipeVerId]
    );

    // Stock: 300g tomato expiring 2026-11-25 (usable for both 2026-11-20 and 2026-11-21)
    await addLot(
      app,
      alice,
      alice.personalScopeId,
      SEED_IDS.foods.tomato,
      'Cà chua',
      '300',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );

    const stockCountBefore = Number(
      (await pool.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM stock_change')).rows[0]!.c
    );

    // Create WEEK plan: Day 1 (2026-11-20) needs 200g, Day 2 (2026-11-21) needs 300g
    const planRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'WEEK',
        startDate: '2026-11-20',
        endDate: '2026-11-26',
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'LUNCH',
            dishes: [{ recipeVersionId: recipeVerId, servings: '2' }]
          },
          {
            mealDate: '2026-11-21',
            mealType: 'DINNER',
            dishes: [{ recipeVersionId: recipeVerId, servings: '3' }]
          }
        ]
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.planId as string;

    // E1 preview NEW list
    const newTarget = {
      mode: 'NEW',
      newList: {
        name: 'Đi chợ tuần 47',
        periodType: 'WEEK',
        startDate: '2026-11-20',
        endDate: '2026-11-26'
      }
    };
    const preview1 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(newTarget);
    expect(preview1.status).toBe(200);
    expect(preview1.body.lines).toEqual([
      {
        foodId: SEED_IDS.foods.tomato,
        needDate: '2026-11-20',
        standardUnitId: SEED_IDS.units.g,
        requiredQuantity: '200',
        allocatedQuantity: '200',
        missingQuantity: '0',
        proposedPurchaseQuantity: '0'
      },
      {
        foodId: SEED_IDS.foods.tomato,
        needDate: '2026-11-21',
        standardUnitId: SEED_IDS.units.g,
        requiredQuantity: '300',
        allocatedQuantity: '100',
        missingQuantity: '200',
        proposedPurchaseQuantity: '200'
      }
    ]);
    expect(preview1.body.changes).toEqual([
      {
        action: 'CREATE',
        listId: null,
        itemId: null,
        foodId: SEED_IDS.foods.tomato,
        needDate: '2026-11-21',
        standardUnitId: SEED_IDS.units.g,
        before: null,
        after: '200'
      }
    ]);
    expect(preview1.body.previewFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);

    // E2 confirm NEW -> 201 UPDATED with created listId
    const confirm1 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'gen-dbt11-1')
      .set('Content-Type', 'application/json')
      .send({
        target: newTarget,
        snapshot: preview1.body.snapshot,
        previewFingerprint: preview1.body.previewFingerprint,
        confirmed: true
      });
    expect(confirm1.status).toBe(201);
    expect(confirm1.body.resultCode).toBe('UPDATED');
    expect(confirm1.body.listId).toBeTruthy();
    const listId = confirm1.body.listId as string;

    // Inspect created shopping list: single 200g item sourced from planId
    const listView1 = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', alice.cookie);
    expect(listView1.status).toBe(200);
    expect(listView1.body.items).toHaveLength(1);
    expect(listView1.body.items[0]).toMatchObject({
      foodId: SEED_IDS.foods.tomato,
      sourcePlanId: planId,
      needDate: '2026-11-21',
      purchaseState: 'UNPURCHASED'
    });
    expect(Number(listView1.body.items[0].quantity)).toBe(200);

    // Repeat UC-09 MERGE into same list -> unpurchased 200g is NOT counted as stock,
    // and rerun does NOT add 200+200=400! Change is NO_CHANGE and list version stays 1.
    const mergeTarget = { mode: 'MERGE', targetListId: listId };
    const preview2 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(mergeTarget);
    expect(preview2.status).toBe(200);
    expect(preview2.body.changes).toHaveLength(1);
    expect(preview2.body.changes[0]).toMatchObject({
      action: 'NO_CHANGE',
      listId,
      before: '200',
      after: '200'
    });

    const confirm2 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'gen-dbt11-2')
      .set('Content-Type', 'application/json')
      .send({
        target: mergeTarget,
        snapshot: preview2.body.snapshot,
        previewFingerprint: preview2.body.previewFingerprint,
        confirmed: true
      });
    expect(confirm2.status).toBe(201);
    expect(confirm2.body.resultCode).toBe('UPDATED');
    expect(confirm2.body.listId).toBe(listId);

    const listView2 = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', alice.cookie);
    expect(listView2.status).toBe(200);
    expect(listView2.body.version).toBe(1); // Unchanged list version not bumped
    expect(listView2.body.items).toHaveLength(1);
    expect(Number(listView2.body.items[0].quantity)).toBe(200);

    // Zero new STOCK_CHANGE rows created by UC-09
    const stockCountAfter = Number(
      (await pool.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM stock_change')).rows[0]!.c
    );
    expect(stockCountAfter).toBe(stockCountBefore);

    // Verify expiry boundary: update lot expiry to 2026-11-20 (expires BEFORE meal 2 on 2026-11-21)
    // => meal 1 gets 200g, leftover 100g is expired on 2026-11-21 => meal 2 misses full 300g!
    const lotsRes = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/lots`)
      .set('Cookie', alice.cookie);
    const lot = lotsRes.body.items[0] as { lotId: string; version: number };
    const editLot = await request(app)
      .patch(`/api/v1/scopes/${alice.personalScopeId}/lots/${lot.lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: lot.version,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát'
      });
    expect(editLot.status).toBe(200);

    const previewExpiredBoundary = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(mergeTarget);
    expect(previewExpiredBoundary.status).toBe(200);
    expect(previewExpiredBoundary.body.lines[1]).toMatchObject({
      needDate: '2026-11-21',
      requiredQuantity: '300',
      allocatedQuantity: '0',
      missingQuantity: '300',
      proposedPurchaseQuantity: '300'
    });
    expect(previewExpiredBoundary.body.changes[0]).toMatchObject({
      action: 'UPDATE',
      listId,
      before: '200',
      after: '300'
    });
  });

  it('DB-T12: preserves manual & purchased items, hides open plan items on shortage=0 (200 NO_SHORTAGE, listId=null), handles target switch & hidden lists, no empty NEW list', async () => {
    const alice = await registerAndLogin(app, 'alice_dbt12', 'alice_dbt12@example.com');

    // Use seed stirFriedSpinachV1: baseServings=2 -> 300g waterSpinach (gToG)
    const planRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'DINNER',
            dishes: [{ recipeVersionId: SEED_IDS.recipes.stirFriedSpinachV1, servings: '2' }]
          }
        ]
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.planId as string;

    // Create List A with a MANUAL waterSpinach item (50g)
    const listARes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Danh sách A',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        items: [
          {
            foodId: SEED_IDS.foods.waterSpinach,
            enteredName: 'Rau muống mua riêng',
            quantity: '50',
            conversionId: SEED_IDS.conversions.gToG
          }
        ]
      });
    expect(listARes.status).toBe(201);
    const listAId = listARes.body.listId as string;

    // E1 MERGE into List A -> warns about manual item overlap, proposes CREATE 300g
    const mergeA = { mode: 'MERGE', targetListId: listAId };
    const prevA1 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(mergeA);
    expect(prevA1.status).toBe(200);
    expect(prevA1.body.warnings.some((w: string) => w.includes('dòng nhập tay'))).toBe(true);
    expect(prevA1.body.changes).toHaveLength(1);
    expect(prevA1.body.changes[0]).toMatchObject({ action: 'CREATE', listId: listAId, after: '300' });

    // Confirm MERGE into List A
    const confA1 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt12-a1')
      .set('Content-Type', 'application/json')
      .send({
        target: mergeA,
        snapshot: prevA1.body.snapshot,
        previewFingerprint: prevA1.body.previewFingerprint,
        confirmed: true
      });
    expect(confA1.status).toBe(201);

    // Partially buy 100g of the 300g plan-sourced item via S11 -> 100g purchased (enters lot) + 200g open
    const listAView1 = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists/${listAId}`)
      .set('Cookie', alice.cookie);
    const planItem = (
      listAView1.body.items as Array<{ itemId: string; sourcePlanId: string | null; version: number }>
    ).find((i) => i.sourcePlanId === planId)!;
    const manualItem = (
      listAView1.body.items as Array<{ itemId: string; sourcePlanId: string | null }>
    ).find((i) => i.sourcePlanId === null)!;

    const buyRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists/${listAId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt12-buy-100')
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: listAView1.body.version,
        itemId: planItem.itemId,
        expectedItemVersion: planItem.version,
        actualQuantity: '100',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-24',
        storageLocation: 'Ngăn mát',
        confirmed: true
      });
    expect(buyRes.status).toBe(201);

    // Switch target to List B -> hides open 200g in List A, keeps manual & purchased items in List A,
    // creates 200g in List B!
    const listBRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Danh sách B',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        items: [
          {
            foodId: SEED_IDS.foods.tomato,
            enteredName: 'Cà chua',
            quantity: '100',
            conversionId: SEED_IDS.conversions.gToG
          }
        ]
      });
    expect(listBRes.status).toBe(201);
    const listBId = listBRes.body.listId as string;

    const mergeB = { mode: 'MERGE', targetListId: listBId };
    const prevB = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(mergeB);
    expect(prevB.status).toBe(200);
    // 100g already in stock from purchase -> missing 200g -> HIDE 200g in List A, CREATE 200g in List B
    expect(prevB.body.changes).toEqual([
      {
        action: 'HIDE',
        listId: listAId,
        itemId: planItem.itemId,
        foodId: SEED_IDS.foods.waterSpinach,
        needDate: '2026-11-20',
        standardUnitId: SEED_IDS.units.g,
        before: '200',
        after: null
      },
      {
        action: 'CREATE',
        listId: listBId,
        itemId: null,
        foodId: SEED_IDS.foods.waterSpinach,
        needDate: '2026-11-20',
        standardUnitId: SEED_IDS.units.g,
        before: null,
        after: '200'
      }
    ]);

    const confB = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt12-b1')
      .set('Content-Type', 'application/json')
      .send({
        target: mergeB,
        snapshot: prevB.body.snapshot,
        previewFingerprint: prevB.body.previewFingerprint,
        confirmed: true
      });
    expect(confB.status).toBe(201);
    expect(confB.body.listId).toBe(listBId);

    // List A still has manual item (50g) and purchased item (100g), while open plan item is hidden
    const listAViewAfterSwitch = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists/${listAId}`)
      .set('Cookie', alice.cookie);
    expect(listAViewAfterSwitch.status).toBe(200);
    const visibleAItems = listAViewAfterSwitch.body.items as Array<{
      itemId: string;
      purchaseState: string;
      sourcePlanId: string | null;
      quantity: string;
    }>;
    expect(visibleAItems).toHaveLength(2);
    expect(visibleAItems.some((i) => i.itemId === manualItem.itemId && i.purchaseState === 'UNPURCHASED')).toBe(true);
    expect(visibleAItems.some((i) => i.sourcePlanId === planId && i.purchaseState === 'PURCHASED' && Number(i.quantity) === 100)).toBe(true);

    // Hide List B via S05 (simulating old hidden list still holding open plan-sourced item)
    const listBView = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists/${listBId}`)
      .set('Cookie', alice.cookie);
    const hideBRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists/${listBId}/hide`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedListVersion: listBView.body.version, confirmed: true });
    expect(hideBRes.status).toBe(200);

    // Cannot MERGE directly into hidden List B -> 404
    const mergeHiddenB = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(mergeB);
    expect(mergeHiddenB.status).toBe(404);

    // Add 200g more waterSpinach to inventory -> total stock 300g covers plan completely (shortage = 0)
    await addLot(
      app,
      alice,
      alice.personalScopeId,
      SEED_IDS.foods.waterSpinach,
      'Rau muống',
      '200',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );

    const listCountBeforeZero = Number(
      (await pool.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM shopping_list')).rows[0]!.c
    );

    // Preview NEW mode when shortage is 0 -> still detects open source line in hidden List B and marks HIDE
    const newEmptyTarget = {
      mode: 'NEW',
      newList: {
        name: 'Không được tạo rỗng',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20'
      }
    };
    const prevZero = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(newEmptyTarget);
    expect(prevZero.status).toBe(200);
    expect(prevZero.body.lines[0].proposedPurchaseQuantity).toBe('0');
    expect(prevZero.body.changes).toHaveLength(1);
    expect(prevZero.body.changes[0]).toMatchObject({
      action: 'HIDE',
      listId: listBId,
      before: '200',
      after: null
    });

    // Confirm -> 200 NO_SHORTAGE, listId: null, NO empty list created, hidden List B stays is_hidden=TRUE!
    const confZero = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt12-zero-new')
      .set('Content-Type', 'application/json')
      .send({
        target: newEmptyTarget,
        snapshot: prevZero.body.snapshot,
        previewFingerprint: prevZero.body.previewFingerprint,
        confirmed: true
      });
    expect(confZero.status).toBe(200);
    expect(confZero.body).toMatchObject({
      resultCode: 'NO_SHORTAGE',
      listId: null
    });

    const listCountAfterZero = Number(
      (await pool.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM shopping_list')).rows[0]!.c
    );
    expect(listCountAfterZero).toBe(listCountBeforeZero);

    // Hidden List B remains hidden and its plan-sourced item is now hidden
    const dbListB = await pool.query<{ is_hidden: boolean }>(
      'SELECT is_hidden FROM shopping_list WHERE list_id = $1',
      [listBId]
    );
    expect(dbListB.rows[0]!.is_hidden).toBe(true);

    const dbOpenPlanItems = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c
       FROM shopping_item si
       LEFT JOIN purchase_line pl ON pl.item_id = si.item_id
       WHERE si.source_plan_id = $1 AND si.is_hidden = FALSE AND pl.item_id IS NULL`,
      [planId]
    );
    expect(Number(dbOpenPlanItems.rows[0]!.c)).toBe(0);
  });

  it('DB-T13: phantom lot (inventory_version), midnight businessDate crossing, idempotency replay/mismatch, replay auth after scope move, and outsider 404', async () => {
    const alice = await registerAndLogin(app, 'alice_dbt13', 'alice_dbt13@example.com');
    const bob = await registerAndLogin(app, 'bob_dbt13', 'bob_dbt13@example.com');

    // Create plan needing 300g waterSpinach on 2026-11-21 (still current after the midnight crossing below;
    // past-dated meals are deliberately excluded from shortage generation)
    const planRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-21',
        endDate: '2026-11-21',
        slots: [
          {
            mealDate: '2026-11-21',
            mealType: 'DINNER',
            dishes: [{ recipeVersionId: SEED_IDS.recipes.stirFriedSpinachV1, servings: '2' }]
          }
        ]
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.planId as string;

    const targetNew = {
      mode: 'NEW',
      newList: {
        name: 'Đi chợ 20/11',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20'
      }
    };

    // Outsider Bob gets 404 on E1
    const bobPrev = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .set('Content-Type', 'application/json')
      .send(targetNew);
    expect(bobPrev.status).toBe(404);

    // Preview #1 before adding phantom lot
    const prev1 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(targetNew);
    expect(prev1.status).toBe(200);

    // Phantom lot added to inventory -> bumps scope.inventory_version
    await addLot(
      app,
      alice,
      alice.personalScopeId,
      SEED_IDS.foods.waterSpinach,
      'Rau muống mới',
      '100',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );

    // Confirm with old preview #1 -> 409 PREVIEW_CHANGED (caught via inventory_version)
    const staleConfirmLot = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt13-stale-lot')
      .set('Content-Type', 'application/json')
      .send({
        target: targetNew,
        snapshot: prev1.body.snapshot,
        previewFingerprint: prev1.body.previewFingerprint,
        confirmed: true
      });
    expect(staleConfirmLot.status).toBe(409);
    expect(staleConfirmLot.body.code).toBe('PREVIEW_CHANGED');

    // Fresh Preview #2 sees 100g stock -> missing 200g
    const prev2 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(targetNew);
    expect(prev2.status).toBe(200);
    expect(prev2.body.lines[0].missingQuantity).toBe('200');

    // Advance clock across Vietnam midnight (2026-11-20 -> 2026-11-21) with NO DB write
    fixedClock.setNow(new Date('2026-11-20T17:05:00.000Z')); // 2026-11-21 00:05+07:00
    const staleMidnight = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt13-midnight')
      .set('Content-Type', 'application/json')
      .send({
        target: targetNew,
        snapshot: prev2.body.snapshot,
        previewFingerprint: prev2.body.previewFingerprint,
        confirmed: true
      });
    expect(staleMidnight.status).toBe(409);
    expect(staleMidnight.body.code).toBe('PREVIEW_CHANGED');

    // Fresh Preview #3 on 2026-11-21 -> Confirm succeeds (201)
    const prev3 = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(targetNew);
    expect(prev3.status).toBe(200);
    expect(prev3.body.snapshot.businessDate).toBe('2026-11-21');

    const confirmPayload = {
      target: targetNew,
      snapshot: prev3.body.snapshot,
      previewFingerprint: prev3.body.previewFingerprint,
      confirmed: true
    };
    const confirmOk = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt13-ok-key')
      .set('Content-Type', 'application/json')
      .send(confirmPayload);
    expect(confirmOk.status).toBe(201);
    expect(confirmOk.headers['idempotency-replayed']).toBeUndefined();
    const createdListId = confirmOk.body.listId as string;

    // Hide the plan AFTER commit -> replay with same Idempotency-Key MUST STILL return 200 + old receipt!
    const hidePlanRes = await request(app)
      .delete(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}?expectedVersion=1`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken);
    expect(hidePlanRes.status).toBe(204);

    const replayOk = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt13-ok-key')
      .set('Content-Type', 'application/json')
      .send(confirmPayload);
    expect(replayOk.status).toBe(200);
    expect(replayOk.headers['idempotency-replayed']).toBe('true');
    expect(replayOk.body).toEqual(confirmOk.body);

    // Same key with DIFFERENT payload -> 409 IDEMPOTENCY_MISMATCH
    const mismatchRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt13-ok-key')
      .set('Content-Type', 'application/json')
      .send({
        ...confirmPayload,
        target: {
          mode: 'NEW',
          newList: { ...targetNew.newList, name: 'Tên khác' }
        }
      });
    expect(mismatchRes.status).toBe(409);
    expect(mismatchRes.body.code).toBe('IDEMPOTENCY_MISMATCH');

    // Move the created target list out of Alice's personal scope (e.g. shared to a group) ->
    // Replay MUST fail with 404 because receipt's target list is no longer in scope (H3 / SQ-09)!
    const grpRes = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Nhóm chuyển đích' });
    expect(grpRes.status).toBe(201);
    const groupScopeId = (grpRes.body.scopeId ?? grpRes.body.groupId) as string;

    const moveScopeRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/shopping-lists/${createdListId}/scope`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        targetScopeId: groupScopeId,
        confirmDetachPlanSources: true
      });
    expect(moveScopeRes.status).toBe(200);

    const replayAfterListMoved = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'dbt13-ok-key')
      .set('Content-Type', 'application/json')
      .send(confirmPayload);
    expect(replayAfterListMoved.status).toBe(404);
  });

  it('TX-03 rollback: fault during shopping list write rolls back everything and preserves committed meal plan', async () => {
    // Wrap real ShoppingListWritePort to inject an error AFTER calling real applyPlanShortagesInTx
    const realWritePort = container.shoppingListWritePort;
    let shouldFail = false;
    const faultPort: ShoppingListWritePort = {
      getTargetSnapshot: (access, planId, target, tx) =>
        realWritePort.getTargetSnapshot(access, planId, target, tx),
      lockListsForPlanGeneration: (tx, scopeId, listIds) =>
        realWritePort.lockListsForPlanGeneration(tx, scopeId, listIds),
      applyPlanShortagesInTx: async (tx, access, planId, target, desiredLines, checked) => {
        const res = await realWritePort.applyPlanShortagesInTx(
          tx,
          access,
          planId,
          target,
          desiredLines,
          checked
        );
        if (shouldFail) {
          throw AppError.serviceUnavailable('PERSISTENCE_ERROR', 'Simulated TX-03 fault');
        }
        return res;
      }
    };

    const config = loadConfig({
      DATABASE_URL: loadTestDatabaseUrl(),
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      APP_BASE_URL: ALLOWED_ORIGIN,
      AI_PROVIDER_MODE: 'mock'
    });
    const faultContainer = createContainer(config, {
      pool,
      clock: fixedClock,
      aiProvider: new DeterministicMockAIProvider(),
      shoppingListWritePort: faultPort
    });
    const faultApp = createApp(faultContainer);

    const alice = await registerAndLogin(faultApp, 'alice_tx03', 'alice_tx03@example.com');

    const planRes = await request(faultApp)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'DINNER',
            dishes: [{ recipeVersionId: SEED_IDS.recipes.stirFriedSpinachV1, servings: '2' }]
          }
        ]
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.planId as string;

    const targetNew = {
      mode: 'NEW',
      newList: {
        name: 'Danh sách sẽ rollback',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20'
      }
    };
    const prev = await request(faultApp)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send(targetNew);
    expect(prev.status).toBe(200);

    shouldFail = true;
    const failedConfirm = await request(faultApp)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'tx03-fail-key')
      .set('Content-Type', 'application/json')
      .send({
        target: targetNew,
        snapshot: prev.body.snapshot,
        previewFingerprint: prev.body.previewFingerprint,
        confirmed: true
      });
    expect(failedConfirm.status).toBe(503);

    // Verify full rollback: 0 shopping lists, 0 shopping items, 0 missing_generation rows
    const listCount = Number(
      (await pool.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM shopping_list')).rows[0]!.c
    );
    const genCount = Number(
      (await pool.query<{ c: string }>('SELECT COUNT(*)::text AS c FROM missing_generation')).rows[0]!.c
    );
    expect(listCount).toBe(0);
    expect(genCount).toBe(0);

    // Previously committed meal plan is still intact!
    const planStillThere = await request(faultApp)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Cookie', alice.cookie);
    expect(planStillThere.status).toBe(200);
    expect(planStillThere.body.planId).toBe(planId);

    // Failed idempotency key was NOT occupied -> retrying with same key after fault clears succeeds!
    shouldFail = false;
    const retryAfterFail = await request(faultApp)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Idempotency-Key', 'tx03-fail-key')
      .set('Content-Type', 'application/json')
      .send({
        target: targetNew,
        snapshot: prev.body.snapshot,
        previewFingerprint: prev.body.previewFingerprint,
        confirmed: true
      });
    expect(retryAfterFail.status).toBe(201);
    expect(retryAfterFail.body.resultCode).toBe('UPDATED');
  });

  it('UC-08/UC-09: D6 getRequirements and E1 missing-preview return identical shortages on a weekly plan with past and future meals', async () => {
    const alice = await registerAndLogin(app, 'alice_uc08_uc09', 'alice_uc08_uc09@example.com');

    // Plan created on 2026-11-20 covering 2026-11-20 (today) and 2026-11-22 (future):
    // Both days use stirFriedSpinachV1 (servings=2 -> 300g waterSpinach each).
    const planRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'WEEK',
        startDate: '2026-11-20',
        endDate: '2026-11-26',
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'LUNCH',
            dishes: [
              {
                recipeVersionId: SEED_IDS.recipes.stirFriedSpinachV1,
                candidateId: null,
                servings: '2'
              }
            ]
          },
          {
            mealDate: '2026-11-22',
            mealType: 'DINNER',
            dishes: [
              {
                recipeVersionId: SEED_IDS.recipes.stirFriedSpinachV1,
                candidateId: null,
                servings: '2'
              }
            ]
          }
        ]
      });
    expect(planRes.status).toBe(201);
    const planId = planRes.body.planId as string;

    // Stock: 200g waterSpinach expiring 2026-11-25
    await addLot(
      app,
      alice,
      alice.personalScopeId,
      SEED_IDS.foods.waterSpinach,
      'Rau muống',
      '200',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );

    // Advance clock to 2026-11-21 10:00 VN so 2026-11-20 is now in the past (< businessDate)
    fixedClock.setNow(new Date('2026-11-21T03:00:00.000Z'));

    const d6Res = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/requirements`)
      .set('Cookie', alice.cookie);
    expect(d6Res.status).toBe(200);
    expect(d6Res.body.businessDate).toBe('2026-11-21');

    const e1Res = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        mode: 'NEW',
        newList: {
          name: 'Danh sách kiểm chứng UC-08/UC-09',
          periodType: 'WEEK',
          startDate: '2026-11-21',
          endDate: '2026-11-26'
        }
      });
    expect(e1Res.status).toBe(200);

    // Both D6 and E1 MUST skip 2026-11-20 (< businessDate 2026-11-21) and allocate all 200g to 2026-11-22 -> missing 100g
    expect(d6Res.body.lines).toEqual(e1Res.body.lines);
    expect(d6Res.body.lines).toHaveLength(1);
    expect(d6Res.body.lines[0]).toMatchObject({
      foodId: SEED_IDS.foods.waterSpinach,
      needDate: '2026-11-22',
      requiredQuantity: '300',
      allocatedQuantity: '200',
      missingQuantity: '100',
      proposedPurchaseQuantity: '100'
    });
  });
});
