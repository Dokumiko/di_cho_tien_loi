import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DeterministicMockAIProvider } from '../../src/adapters/ai/deterministic-mock-ai-provider.js';
import { runMigrations } from '../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../src/adapters/sql/seed.js';
import { createApp } from '../../src/bootstrap/app.js';
import { loadConfig } from '../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../src/bootstrap/container.js';
import { ReportSourceQueryError, type FoodReportReadRepository } from '../../src/contracts/reports.js';
import { FixedClock } from '../helpers/fixed-clock.js';

/**
 * E2E & Regression Suite for T-26 (UC-13 F1, UI-11/UI-12/UI-16, E2E-03b, E2E-04, DB-T09):
 * - E2E-03b: AI candidate -> meal plan (no RECIPE/STOCK_CHANGE) -> two meals (200g + 300g) on 300g stock
 *   -> shortage 200g -> rerun stays 200g -> add 200g -> stale fingerprint 409 PREVIEW_CHANGED -> new preview
 *   sufficient -> hides open source item, keeps manual items, 200 NO_SHORTAGE (listId=null) + replay.
 * - E2E-04 + DB-T09: multi-lot USE rollback on stale version (409) & expired lot (422) -> zero partial delta;
 *   confirmed purchase 500g, USE -200g, EXPIRED_DISCARD -100g, CORRECTION +50g -> F1 report separates
 *   purchases=500, used=200, expiredDiscard=100, correction=+50, manual_in separate, overdueStillInStock=250 at asOf;
 *   QUERY_FAILED -> 503 REPORT_SOURCE_UNAVAILABLE (never fake zeros); outsider/ADMIN -> 404.
 * - UI-11 / UI-12 / UI-16 same-origin client scripts served from Express.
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
    throw new Error('TEST_DATABASE_URL must be configured for E2E tests.');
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

async function loginAdmin(app: ReturnType<typeof createApp>): Promise<{ cookie: string; csrfToken: string }> {
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .set('Content-Type', 'application/json')
    .send({ identifier: 'admin', password: ADMIN_PASSWORD });
  expect(loginRes.status).toBe(200);
  return {
    cookie: extractSessionCookie(loginRes),
    csrfToken: loginRes.body.csrfToken as string
  };
}

async function addManualLot(
  app: ReturnType<typeof createApp>,
  user: TestUserSession,
  scopeId: string,
  foodId: string,
  enteredName: string,
  quantity: string,
  conversionId: string,
  expiryDate: string,
  extra: Record<string, unknown> = {}
): Promise<{ lotId: string; version: number }> {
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
      storageLocation: 'Ngăn mát',
      ...extra
    });
  expect(res.status).toBe(201);
  return {
    lotId: res.body.lines[0].lotId as string,
    version: res.body.lines[0].lotVersionAfter as number
  };
}

describe('E2E-03b, E2E-04, DB-T09 & UI-11/12/16 (T-26)', () => {
  let pool: Pool;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;
  let clock: FixedClock;

  beforeAll(async () => {
    const dbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: dbUrl });
    await verifyDatabaseUtf8(pool);
    await runMigrations(pool);
  });

  beforeEach(async () => {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);
    clock = new FixedClock('2026-11-20T03:00:00.000Z'); // 2026-11-20 10:00 VN
    const config = loadConfig({
      DATABASE_URL: loadTestDatabaseUrl(),
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    await seedDatabase(pool, {
      username: config.bootstrapAdminUsername,
      email: config.bootstrapAdminEmail,
      password: ADMIN_PASSWORD
    });
    container = createContainer(config, {
      pool,
      clock,
      aiProvider: new DeterministicMockAIProvider()
    });
    app = createApp(container);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('E2E-03b: candidate -> meal plan (200g + 300g on 300g stock) -> shortage 200g -> rerun -> add 200g -> 409 -> NO_SHORTAGE hides open source item', async () => {
    const user = await registerAndLogin(app, 'e2e03b_user', 'e2e03b@example.com');
    const scopeId = user.personalScopeId;

    // 1. Seed 300g valid Tomato & plenty of Egg in stock (expiry 2026-11-25)
    await addManualLot(
      app,
      user,
      scopeId,
      SEED_IDS.foods.tomato,
      'Cà chua',
      '300',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );
    await addManualLot(
      app,
      user,
      scopeId,
      SEED_IDS.foods.chickenEgg,
      'Trứng gà',
      '20',
      SEED_IDS.conversions.pieceToPiece,
      '2026-11-25'
    );

    // 2. Confirm user profile constraints so AI R3 can evaluate diner
    const profileRes = await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', user.cookie);
    expect(profileRes.status).toBe(200);
    const updateProfRes = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({
        displayName: 'E2E 03b User',
        expectedVersion: profileRes.body.version,
        constraints: [],
        confirmConstraints: true,
        confirmRemoval: false
      });
    expect(updateProfRes.status).toBe(200);

    // 3. Call R3 AI suggest -> get accepted candidate (DeterministicMockAIProvider produces Tomato dish)
    const suggestRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({
        dinerIds: [user.accountId],
        servings: '2',
        cookDate: '2026-11-20',
        prioritizeExpiry: true
      });
    expect(suggestRes.status).toBe(200);
    const candidateId = suggestRes.body.candidates[0]?.candidateId as string;
    expect(candidateId).toBeTruthy();

    // Verify no personal recipe was created yet
    const recipeCountBefore = await pool.query<{ cnt: string }>(
      "SELECT COUNT(*)::TEXT AS cnt FROM recipe WHERE owner_scope_id = $1",
      [scopeId]
    );
    expect(Number(recipeCountBefore.rows[0]!.cnt)).toBe(0);

    // 4. Create meal plan with the AI candidate (200g meal) + CURATED recipeTomatoSoup (300g meal)
    // First check exact tomato quantity of candidate vs recipeTomatoSoup so we hit 200g + 300g = 500g
    const candidateTomato = (
      suggestRes.body.candidates[0].ingredients as Array<{
        foodId: string;
        requiredQuantity: string;
      }>
    ).find((i) => i.foodId === SEED_IDS.foods.tomato);
    expect(candidateTomato).toBeTruthy();

    // Base servings of candidate = 2; scale servings so meal 1 needs 200g tomato
    const baseServings = Number(suggestRes.body.candidates[0].baseServings);
    const reqForBase = Number(candidateTomato!.requiredQuantity);
    const servingsFor200g = String((200 * baseServings) / reqForBase);

    // tomatoEggV1 uses 200g tomato for base_servings=2 -> servings=3 needs 300g tomato
    const createPlanRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({
        planType: 'WEEK',
        startDate: '2026-11-20',
        endDate: '2026-11-22',
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'LUNCH',
            dishes: [
              {
                recipeVersionId: null,
                candidateId,
                servings: servingsFor200g
              }
            ]
          },
          {
            mealDate: '2026-11-21',
            mealType: 'DINNER',
            dishes: [
              {
                recipeVersionId: SEED_IDS.recipes.tomatoEggV1,
                candidateId: null,
                servings: '3'
              }
            ]
          }
        ]
      });
    expect(createPlanRes.status).toBe(201);
    const planId = createPlanRes.body.planId as string;

    // Confirm plan (D4) -> still no personal RECIPE and no extra STOCK_CHANGE
    const confirmPlanRes = await request(app)
      .put(`/api/v1/scopes/${scopeId}/meal-plans/${planId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({
        planType: 'WEEK',
        startDate: '2026-11-20',
        endDate: '2026-11-22',
        status: 'CONFIRMED',
        expectedVersion: createPlanRes.body.version,
        slots: createPlanRes.body.slots.map((s: { mealDate: string; mealType: string; dishes: Array<{ dishId: string; recipeVersionId: string | null; candidateId: string | null; servings: string }> }) => ({
          mealDate: s.mealDate,
          mealType: s.mealType,
          dishes: s.dishes.map((d) => ({
            dishId: d.dishId,
            recipeVersionId: d.recipeVersionId,
            candidateId: d.candidateId,
            servings: d.servings
          }))
        }))
      });
    expect(confirmPlanRes.status).toBe(200);

    const recipeCountAfterPlan = await pool.query<{ cnt: string }>(
      "SELECT COUNT(*)::TEXT AS cnt FROM recipe WHERE owner_scope_id = $1",
      [scopeId]
    );
    expect(Number(recipeCountAfterPlan.rows[0]!.cnt)).toBe(0);

    const stockChangesBefore = await pool.query<{ cnt: string }>(
      'SELECT COUNT(*)::TEXT AS cnt FROM stock_change WHERE scope_id = $1',
      [scopeId]
    );
    expect(Number(stockChangesBefore.rows[0]!.cnt)).toBe(2); // Only the two initial manual lots

    // 5. Create a shopping list with a manual item so we verify manual items are preserved
    const createListRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({
        name: 'Chợ cuối tuần',
        periodType: 'WEEK',
        startDate: '2026-11-20',
        endDate: '2026-11-22',
        items: [
          {
            foodId: SEED_IDS.foods.chickenEgg,
            enteredName: 'Trứng gà (thêm tay)',
            quantity: '6',
            conversionId: SEED_IDS.conversions.pieceToPiece
          }
        ]
      });
    expect(createListRes.status).toBe(201);
    const targetListId = createListRes.body.listId as string;

    // 6. E1 preview: 200g (2026-11-20) + 300g (2026-11-21) on 300g stock -> 200g missing on 2026-11-21
    const preview1 = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({ mode: 'MERGE', targetListId });
    expect(preview1.status).toBe(200);
    const tomatoLines1 = (
      preview1.body.lines as Array<{
        foodId: string;
        needDate: string;
        requiredQuantity: string;
        allocatedQuantity: string;
        missingQuantity: string;
        proposedPurchaseQuantity: string;
      }>
    ).filter((l) => l.foodId === SEED_IDS.foods.tomato);
    expect(tomatoLines1).toHaveLength(2);
    expect(tomatoLines1[0]).toMatchObject({
      needDate: '2026-11-20',
      requiredQuantity: '200',
      allocatedQuantity: '200',
      missingQuantity: '0',
      proposedPurchaseQuantity: '0'
    });
    expect(tomatoLines1[1]).toMatchObject({
      needDate: '2026-11-21',
      requiredQuantity: '300',
      allocatedQuantity: '100',
      missingQuantity: '200',
      proposedPurchaseQuantity: '200'
    });

    // 7. E2 confirm -> 201 UPDATED
    const confirm1 = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', 'e2e03b-gen-1')
      .send({
        target: preview1.body.target,
        snapshot: preview1.body.snapshot,
        previewFingerprint: preview1.body.previewFingerprint,
        confirmed: true
      });
    expect(confirm1.status).toBe(201);
    expect(confirm1.body.resultCode).toBe('UPDATED');
    expect(confirm1.body.listId).toBe(targetListId);

    // 8. Re-run E1/E2 with same stock -> still 200g (not 400g!)
    const preview2 = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({ mode: 'MERGE', targetListId });
    expect(preview2.status).toBe(200);
    const confirm2 = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', 'e2e03b-gen-2')
      .send({
        target: preview2.body.target,
        snapshot: preview2.body.snapshot,
        previewFingerprint: preview2.body.previewFingerprint,
        confirmed: true
      });
    expect(confirm2.status).toBe(201);

    const listAfterRerun = await request(app)
      .get(`/api/v1/scopes/${scopeId}/shopping-lists/${targetListId}`)
      .set('Cookie', user.cookie);
    const tomatoItemsAfterRerun = (
      listAfterRerun.body.items as Array<{ foodId: string; quantity: string; sourcePlanId: string | null }>
    ).filter((i) => i.foodId === SEED_IDS.foods.tomato);
    expect(tomatoItemsAfterRerun).toHaveLength(1);
    expect(Number(tomatoItemsAfterRerun[0]!.quantity)).toBe(200);

    // 9. Add 200g more Tomato to stock -> inventory_version increments -> old preview2 fingerprint returns 409 PREVIEW_CHANGED
    await addManualLot(
      app,
      user,
      scopeId,
      SEED_IDS.foods.tomato,
      'Cà chua bổ sung',
      '200',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );

    const staleConfirm = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', 'e2e03b-gen-stale')
      .send({
        target: preview2.body.target,
        snapshot: preview2.body.snapshot,
        previewFingerprint: preview2.body.previewFingerprint,
        confirmed: true
      });
    expect(staleConfirm.status).toBe(409);
    expect(staleConfirm.body.code).toBe('PREVIEW_CHANGED');

    // 10. New preview shows 0 shortage + HIDE change for open 200g source item
    const preview3 = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans/${planId}/missing-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({ mode: 'MERGE', targetListId });
    expect(preview3.status).toBe(200);
    const hideChange = (
      preview3.body.changes as Array<{ action: string; foodId: string; before: string | null; after: string | null }>
    ).find((c) => c.foodId === SEED_IDS.foods.tomato && c.action === 'HIDE');
    expect(hideChange).toBeTruthy();
    expect(hideChange!.before).toBe('200');
    expect(hideChange!.after).toBeNull();

    // 11. Confirm E2 -> 200 NO_SHORTAGE, listId=null, open source item hidden, manual item kept
    const confirm3Key = 'e2e03b-gen-3';
    const confirm3 = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', confirm3Key)
      .send({
        target: preview3.body.target,
        snapshot: preview3.body.snapshot,
        previewFingerprint: preview3.body.previewFingerprint,
        confirmed: true
      });
    expect(confirm3.status).toBe(200);
    expect(confirm3.body.resultCode).toBe('NO_SHORTAGE');
    expect(confirm3.body.listId).toBeNull();

    // Replay same key -> 200 + Idempotency-Replayed: true with exact same receipt
    const replay3 = await request(app)
      .post(`/api/v1/scopes/${scopeId}/meal-plans/${planId}/missing-generations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', confirm3Key)
      .send({
        target: preview3.body.target,
        snapshot: preview3.body.snapshot,
        previewFingerprint: preview3.body.previewFingerprint,
        confirmed: true
      });
    expect(replay3.status).toBe(200);
    expect(replay3.headers['idempotency-replayed']).toBe('true');
    expect(replay3.body.generationId).toBe(confirm3.body.generationId);

    const listFinal = await request(app)
      .get(`/api/v1/scopes/${scopeId}/shopping-lists/${targetListId}`)
      .set('Cookie', user.cookie);
    const visibleItems = listFinal.body.items as Array<{ foodId: string; enteredName: string }>;
    expect(visibleItems.some((i) => i.foodId === SEED_IDS.foods.tomato)).toBe(false);
    expect(visibleItems.some((i) => i.foodId === SEED_IDS.foods.chickenEgg)).toBe(true);
  });

  it('E2E-04 & DB-T09: multi-lot USE rollback + F1 report separates purchase/use/expiredDiscard/correction/overdue + 503 on QUERY_FAILED', async () => {
    const user = await registerAndLogin(app, 'e2e04_user', 'e2e04@example.com');
    const outsider = await registerAndLogin(app, 'e2e04_other', 'e2e04other@example.com');
    const admin = await loginAdmin(app);
    const scopeId = user.personalScopeId;

    // --- Part A: Multi-lot USE rollback on stale version (409) & expired lot (422) ---
    const lotA = await addManualLot(
      app,
      user,
      scopeId,
      SEED_IDS.foods.porkBelly,
      'Thịt heo lô A',
      '200',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );
    const lotB = await addManualLot(
      app,
      user,
      scopeId,
      SEED_IDS.foods.porkBelly,
      'Thịt heo lô B',
      '200',
      SEED_IDS.conversions.gToG,
      '2026-11-26'
    );

    // Stale version on lot B -> 409 VERSION_CONFLICT, lot A untouched (still 200)
    const staleUseRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', 'e2e04-use-stale')
      .send({
        allocations: [
          { lotId: lotA.lotId, quantity: '100', expectedLotVersion: lotA.version },
          { lotId: lotB.lotId, quantity: '100', expectedLotVersion: lotB.version + 99 }
        ],
        confirmed: true
      });
    expect(staleUseRes.status).toBe(409);
    expect(staleUseRes.body.code).toBe('VERSION_CONFLICT');

    const lotAAfterStale = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lotA.lotId}`)
      .set('Cookie', user.cookie);
    expect(Number(lotAAfterStale.body.quantity)).toBe(200);

    // Add an expired lot C (reconciliation past date) and try multi-lot USE with lot A + lot C -> 422, lot A untouched
    const lotC = await addManualLot(
      app,
      user,
      scopeId,
      SEED_IDS.foods.porkBelly,
      'Thịt heo lô C hết hạn',
      '100',
      SEED_IDS.conversions.gToG,
      '2026-11-18',
      { confirmExpired: true, reasonNote: 'Nhập đối soát tồn cũ' }
    );
    const expiredUseRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', 'e2e04-use-expired')
      .send({
        allocations: [
          { lotId: lotA.lotId, quantity: '50', expectedLotVersion: lotA.version },
          { lotId: lotC.lotId, quantity: '50', expectedLotVersion: lotC.version }
        ],
        confirmed: true
      });
    expect(expiredUseRes.status).toBe(422);

    const lotAAfterExpired = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lotA.lotId}`)
      .set('Cookie', user.cookie);
    expect(Number(lotAAfterExpired.body.quantity)).toBe(200);

    // --- Part B: DB-T09 exact numbers (500g purchase, -200g USE, -100g EXPIRED_DISCARD, +50g CORRECTION -> 250g overdue at asOf) ---
    const listRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .send({
        name: 'Mua DB-T09',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        items: [
          {
            foodId: SEED_IDS.foods.tomato,
            enteredName: 'Cà chua',
            quantity: '500',
            conversionId: SEED_IDS.conversions.gToG
          }
        ]
      });
    expect(listRes.status).toBe(201);
    const listId = listRes.body.listId as string;
    const listDetailRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}`)
      .set('Cookie', user.cookie);
    expect(listDetailRes.status).toBe(200);
    const item = listDetailRes.body.items[0] as { itemId: string; version: number };

    // Confirm purchase 500g with expiry 2026-11-21
    const purchaseRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', 'dbt09-purchase-500')
      .send({
        expectedListVersion: listDetailRes.body.version,
        itemId: item.itemId,
        expectedItemVersion: item.version,
        actualQuantity: '500',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-21',
        storageLocation: 'Ngăn mát',
        confirmExcess: false,
        confirmed: true
      });
    expect(purchaseRes.status).toBe(201);
    const tomatoLotId = (purchaseRes.body.lotId ?? purchaseRes.body.lines?.[0]?.lotId) as string;

    // USE -200g on 2026-11-20
    const lotV1 = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${tomatoLotId}`)
      .set('Cookie', user.cookie);
    const useRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', 'dbt09-use-200')
      .send({
        allocations: [
          {
            lotId: tomatoLotId,
            quantity: '200',
            expectedLotVersion: lotV1.body.version
          }
        ],
        confirmed: true
      });
    expect(useRes.status).toBe(201);

    // Advance clock to 2026-11-22 10:00 VN (after expiry 2026-11-21); re-login since 24h session expired
    clock.setNow('2026-11-22T03:00:00.000Z');
    const reloginUser = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'e2e04_user', password: USER_PASSWORD });
    expect(reloginUser.status).toBe(200);
    const user2: TestUserSession = {
      ...user,
      cookie: extractSessionCookie(reloginUser),
      csrfToken: reloginUser.body.csrfToken as string
    };
    const reloginOutsider = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'e2e04_other', password: USER_PASSWORD });
    expect(reloginOutsider.status).toBe(200);
    const outsider2Cookie = extractSessionCookie(reloginOutsider);
    const admin2 = await loginAdmin(app);

    // EXPIRED_DISCARD -100g
    const lotV2 = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${tomatoLotId}`)
      .set('Cookie', user2.cookie);
    const discardRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/discards`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user2.cookie)
      .set('X-CSRF-Token', user2.csrfToken)
      .set('Idempotency-Key', 'dbt09-discard-100')
      .send({
        allocations: [
          {
            lotId: tomatoLotId,
            expectedLotVersion: lotV2.body.version,
            quantity: '100'
          }
        ],
        reason: 'EXPIRED_DISCARD',
        reasonNote: 'Hư một phần do quá hạn',
        confirmed: true
      });
    expect(discardRes.status).toBe(201);

    // CORRECTION +50g (balance 500 - 200 - 100 + 50 = 250g)
    const lotV3 = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${tomatoLotId}`)
      .set('Cookie', user2.cookie);
    const corrRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/corrections`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user2.cookie)
      .set('X-CSRF-Token', user2.csrfToken)
      .set('Idempotency-Key', 'dbt09-corr-plus50')
      .send({
        lotId: tomatoLotId,
        expectedVersion: lotV3.body.version,
        targetBalance: '250',
        reasonNote: 'Kiểm kê lại thực tế còn 250g',
        confirmed: true
      });
    expect(corrRes.status).toBe(201);

    // Query F1 food report (filter by categoryVeg to isolate Tomato cleanly)
    const reportRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/reports/food`)
      .query({
        fromDate: '2026-11-01',
        toDate: '2026-11-30',
        categoryId: SEED_IDS.categories.vegetables,
        bucket: 'MONTH'
      })
      .set('Cookie', user2.cookie);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.asOf).toBe('2026-11-22T03:00:00.000Z');
    expect(reportRes.body.hasPeriodData).toBe(true);
    expect(reportRes.body.purchases).toEqual([
      expect.objectContaining({
        foodId: SEED_IDS.foods.tomato,
        categoryId: SEED_IDS.categories.vegetables,
        standardUnitId: SEED_IDS.units.g,
        unitId: SEED_IDS.units.g,
        quantity: '500',
        periodStart: '2026-11-01'
      })
    ]);
    expect(reportRes.body.used).toEqual([
      expect.objectContaining({
        foodId: SEED_IDS.foods.tomato,
        quantity: '200',
        periodStart: '2026-11-01'
      })
    ]);
    expect(reportRes.body.expiredDiscard).toEqual([
      expect.objectContaining({
        foodId: SEED_IDS.foods.tomato,
        quantity: '100',
        periodStart: '2026-11-01'
      })
    ]);
    expect(reportRes.body.otherMovements).toEqual([
      expect.objectContaining({
        type: 'CORRECTION',
        foodId: SEED_IDS.foods.tomato,
        quantity: '50',
        periodStart: '2026-11-01'
      })
    ]);
    expect(reportRes.body.overdueStillInStock).toEqual([
      expect.objectContaining({
        lotId: tomatoLotId,
        foodId: SEED_IDS.foods.tomato,
        categoryId: SEED_IDS.categories.vegetables,
        expiryDate: '2026-11-21',
        standardUnitId: SEED_IDS.units.g,
        unitId: SEED_IDS.units.g,
        remainingQuantity: '250'
      })
    ]);

    // Verify manual-in Pork lots do NOT appear in `purchases` (only in `otherMovements` as MANUAL_IN)
    const allReportRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/reports/food`)
      .query({ fromDate: '2026-11-01', toDate: '2026-11-30', bucket: 'MONTH' })
      .set('Cookie', user2.cookie);
    expect(allReportRes.status).toBe(200);
    expect(
      (allReportRes.body.purchases as Array<{ foodId: string }>).some(
        (p) => p.foodId === SEED_IDS.foods.porkBelly
      )
    ).toBe(false);
    expect(
      (allReportRes.body.otherMovements as Array<{ type: string; foodId: string; quantity: string }>).some(
        (m) => m.type === 'MANUAL_IN' && m.foodId === SEED_IDS.foods.porkBelly && m.quantity === '500'
      )
    ).toBe(true);

    // Empty period still reports current overdue at asOf, with hasPeriodData=false
    const emptyPeriodRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/reports/food`)
      .query({
        fromDate: '2025-01-01',
        toDate: '2025-01-31',
        categoryId: SEED_IDS.categories.vegetables
      })
      .set('Cookie', user2.cookie);
    expect(emptyPeriodRes.status).toBe(200);
    expect(emptyPeriodRes.body.hasPeriodData).toBe(false);
    expect(emptyPeriodRes.body.purchases).toHaveLength(0);
    expect(emptyPeriodRes.body.overdueStillInStock).toHaveLength(1);
    expect(emptyPeriodRes.body.overdueStillInStock[0].remainingQuantity).toBe('250');

    // OVERDUE tab -> hasPeriodData=false by definition, other arrays empty
    const overdueTabRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/reports/food`)
      .query({
        fromDate: '2026-11-01',
        toDate: '2026-11-30',
        categoryId: SEED_IDS.categories.vegetables,
        reportType: 'OVERDUE'
      })
      .set('Cookie', user2.cookie);
    expect(overdueTabRes.status).toBe(200);
    expect(overdueTabRes.body.hasPeriodData).toBe(false);
    expect(overdueTabRes.body.purchases).toHaveLength(0);
    expect(overdueTabRes.body.overdueStillInStock).toHaveLength(1);

    // Invalid date range -> 422
    const badRangeRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/reports/food`)
      .query({ fromDate: '2026-11-30', toDate: '2026-11-01' })
      .set('Cookie', user2.cookie);
    expect(badRangeRes.status).toBe(422);

    // Outsider & ADMIN -> 404 NOT_FOUND (IDOR/BOLA protection)
    const outsiderRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/reports/food`)
      .query({ fromDate: '2026-11-01', toDate: '2026-11-30' })
      .set('Cookie', outsider2Cookie);
    expect(outsiderRes.status).toBe(404);

    const adminRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/reports/food`)
      .query({ fromDate: '2026-11-01', toDate: '2026-11-30' })
      .set('Cookie', admin2.cookie);
    expect(adminRes.status).toBe(404);

    // QUERY_FAILED -> 503 REPORT_SOURCE_UNAVAILABLE (never fake zeros)
    const failingRepo: FoodReportReadRepository = {
      read: async () => {
        throw new ReportSourceQueryError('Simulated DB failure');
      }
    };
    const failConfig = loadConfig({
      DATABASE_URL: loadTestDatabaseUrl(),
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    const failContainer = createContainer(failConfig, {
      pool,
      clock,
      foodReportReadRepo: failingRepo
    });
    const failApp = createApp(failContainer);

    const failRes = await request(failApp)
      .get(`/api/v1/scopes/${scopeId}/reports/food`)
      .query({ fromDate: '2026-11-01', toDate: '2026-11-30' })
      .set('Cookie', user2.cookie);
    expect(failRes.status).toBe(503);
    expect(failRes.body.code).toBe('REPORT_SOURCE_UNAVAILABLE');
  });

  it('serves UI-11, UI-12, and UI-16 client modules from Express same-origin', async () => {
    const scripts = [
      '/client/ui-11-meal-plan.js',
      '/client/ui-12-shortage.js',
      '/client/ui-16-report.js'
    ];
    for (const scriptPath of scripts) {
      const res = await request(app).get(scriptPath);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toMatch(/javascript/);
    }
  });
});
