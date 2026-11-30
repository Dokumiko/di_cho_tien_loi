import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { InventoryReadRepository } from '../../../src/contracts/inventory.js';
import { AppError } from '../../../src/contracts/errors.js';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';
const USER_PASSWORD = 'User#2026!ValidPassword';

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
  const list = Array.isArray(setCookies) ? setCookies : typeof setCookies === 'string' ? [setCookies] : [];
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
): Promise<{
  accountId: string;
  personalScopeId: string;
  cookie: string;
  csrfToken: string;
}> {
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
  const scopesRes = await request(app)
    .get('/api/v1/me/scopes')
    .set('Cookie', cookie);
  expect(scopesRes.status).toBe(200);
  const personalScope = (
    scopesRes.body.scopes as Array<{ scopeId: string; type: string }>
  ).find((s) => s.type === 'PERSONAL');
  expect(personalScope).toBeDefined();

  return {
    accountId: regRes.body.accountId as string,
    personalScopeId: personalScope!.scopeId,
    cookie,
    csrfToken: loginRes.body.csrfToken as string
  };
}

describe('UC-10 Recipe Search & Detail (R1–R2, SQ-10)', () => {
  let pool: Pool;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;
  let clock: FixedClock;
  let adminAccountId: string;

  const bakedTomatoRecipeId = randomUUID();
  const bakedTomatoVersionId = randomUUID();
  const inactiveRecipeId = randomUUID();
  const inactiveVersionId = randomUUID();
  const privateRecipeId = randomUUID();
  const privateVersionId = randomUUID();

  let userA: Awaited<ReturnType<typeof registerAndLogin>>;
  let userB: Awaited<ReturnType<typeof registerAndLogin>>;
  let adminCookie: string;

  beforeAll(async () => {
    const testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);
    const seed = await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });
    adminAccountId = seed.adminAccountId;

    clock = new FixedClock(new Date('2026-11-20T03:00:00.000Z'), 'Asia/Ho_Chi_Minh');
    const config = loadConfig({
      ...process.env,
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      APP_BASE_URL: ALLOWED_ORIGIN
    });

    container = createContainer(config, { pool, clock });
    app = createApp(container);

    userA = await registerAndLogin(app, 'recipe_user_a', 'recipe_a@example.com');
    userB = await registerAndLogin(app, 'recipe_user_b', 'recipe_b@example.com');

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'admin', password: ADMIN_PASSWORD });
    expect(adminLogin.status).toBe(200);
    adminCookie = extractSessionCookie(adminLogin);

    // Insert fixture CURATED recipe: "Cà chua nướng" (500 g tomato, baseServings = 2)
    await pool.query(
      `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status, version_no)
       VALUES ($1, NULL, $2, 'CURATED', NULL, 'ACTIVE', 1)`,
      [bakedTomatoRecipeId, adminAccountId]
    );
    await pool.query(
      `INSERT INTO recipe_version (recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed)
       VALUES ($1, $2, 1, 'Cà chua nướng', 2.000000, TRUE)`,
      [bakedTomatoVersionId, bakedTomatoRecipeId]
    );
    await pool.query(
      `INSERT INTO recipe_ingredient (recipe_version_id, ingredient_no, food_id, quantity, conversion_id)
       VALUES ($1, 1, $2, 500.000000, $3)`,
      [bakedTomatoVersionId, SEED_IDS.foods.tomato, SEED_IDS.conversions.gToG]
    );
    await pool.query(
      `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
       VALUES ($1, 1, 'Rửa, cắt và nướng.')`,
      [bakedTomatoVersionId]
    );

    // Insert INACTIVE curated recipe (must never appear in R1 or R2)
    await pool.query(
      `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status, version_no)
       VALUES ($1, NULL, $2, 'CURATED', NULL, 'INACTIVE', 1)`,
      [inactiveRecipeId, adminAccountId]
    );
    await pool.query(
      `INSERT INTO recipe_version (recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed)
       VALUES ($1, $2, 1, 'Món đã ngừng phục vụ', 2.000000, TRUE)`,
      [inactiveVersionId, inactiveRecipeId]
    );
    await pool.query(
      `INSERT INTO recipe_ingredient (recipe_version_id, ingredient_no, food_id, quantity, conversion_id)
       VALUES ($1, 1, $2, 100.000000, $3)`,
      [inactiveVersionId, SEED_IDS.foods.tomato, SEED_IDS.conversions.gToG]
    );

    // Insert PERSONAL recipe owned by User A's personal scope
    await pool.query(
      `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status, version_no)
       VALUES ($1, $2, $3, 'PERSONAL', NULL, 'ACTIVE', 1)`,
      [privateRecipeId, userA.personalScopeId, userA.accountId]
    );
    await pool.query(
      `INSERT INTO recipe_version (recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed)
       VALUES ($1, $2, 1, 'Món bí mật nhà A', 1.000000, FALSE)`,
      [privateVersionId, privateRecipeId]
    );
    await pool.query(
      `INSERT INTO recipe_ingredient (recipe_version_id, ingredient_no, food_id, quantity, conversion_id)
       VALUES ($1, 1, $2, 100.000000, $3)`,
      [privateVersionId, SEED_IDS.foods.porkBelly, SEED_IDS.conversions.gToG]
    );
    await pool.query(
      `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
       VALUES ($1, 1, 'Ướp thịt và áp chảo.')`,
      [privateVersionId]
    );

    // Add inventory lots for User A:
    // 1) 200 g tomato expiring 2026-11-20
    // 2) 300 g water spinach expiring 2026-11-22
    const addTomato = await request(app)
      .post(`/api/v1/scopes/${userA.personalScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Idempotency-Key', 'recipe-test-lot-tomato-1')
      .set('Content-Type', 'application/json')
      .send({
        foodId: SEED_IDS.foods.tomato,
        enteredName: 'Cà chua',
        quantity: '200',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát'
      });
    expect(addTomato.status).toBe(201);

    const addSpinach = await request(app)
      .post(`/api/v1/scopes/${userA.personalScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Idempotency-Key', 'recipe-test-lot-spinach-1')
      .set('Content-Type', 'application/json')
      .send({
        foodId: SEED_IDS.foods.waterSpinach,
        enteredName: 'Rau muống',
        quantity: '300',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-22',
        storageLocation: 'Ngăn mát'
      });
    expect(addSpinach.status).toBe(201);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('R1 returns 200 empty items for unmatched search (E1) and never writes stock changes', async () => {
    const beforeChanges = await pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM stock_change');

    const res = await request(app)
      .get(`/api/v1/scopes/${userA.personalScopeId}/recipes?q=monkhongtontai123`)
      .set('Cookie', userA.cookie);

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([]);
    expect(res.body.total).toBe(0);
    expect(res.body.page).toBe(1);
    expect(res.body.pageSize).toBe(20);
    expect(res.body.warnings).toEqual([]);

    const afterChanges = await pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM stock_change');
    expect(afterChanges.rows[0]!.cnt).toBe(beforeChanges.rows[0]!.cnt);
  });

  it('R1 ranks canCookNow first, then coverageRatio DESC, supports accent-insensitive q and useInventory=true', async () => {
    const res = await request(app)
      .get(`/api/v1/scopes/${userA.personalScopeId}/recipes?useInventory=true`)
      .set('Cookie', userA.cookie);

    expect(res.status).toBe(200);
    expect(res.body.inventoryCheckStatus).toBe('COMPLETED');
    expect(typeof res.body.inventoryVersion).toBe('number');
    expect(res.body.capturedAt).toBeTruthy();

    // User A has 300 g spinach (canCookNow=true, ratio=1) and 200 g tomato:
    // - Rau muống xào tỏi: canCookNow=true, ratio=1
    // - Trứng sốt cà chua (3 eggs + 200 g tomato): 0/3 + 200/200 -> avg=0.5, canCookNow=false
    // - Cà chua nướng (500 g tomato): 200/500 -> ratio=0.4, canCookNow=false
    // - Món bí mật nhà A (pork belly): ratio=0 -> excluded when useInventory=true!
    const titles = (res.body.items as Array<{ title: string }>).map((i) => i.title);
    expect(titles).toEqual(['Rau muống xào tỏi', 'Trứng sốt cà chua', 'Cà chua nướng']);
    expect(res.body.items[0]).toMatchObject({ canCookNow: true, coverageRatio: '1' });
    expect(res.body.items[1]).toMatchObject({ canCookNow: false, coverageRatio: '0.5' });
    expect(res.body.items[2]).toMatchObject({ canCookNow: false, coverageRatio: '0.4' });

    // Accent-insensitive search + foodIds filter
    const qRes = await request(app)
      .get(
        `/api/v1/scopes/${userA.personalScopeId}/recipes?q=ca%20chua&foodIds=${SEED_IDS.foods.tomato}`
      )
      .set('Cookie', userA.cookie);
    expect(qRes.status).toBe(200);
    expect((qRes.body.items as Array<{ title: string }>).map((i) => i.title)).toEqual([
      'Trứng sốt cà chua',
      'Cà chua nướng'
    ]);
  });

  it('R2 recalculates required/available/missing dynamically by servings and cookDate without mutating inventory', async () => {
    // 1) Base servings = 2 on cookDate = 2026-11-20 -> 200/500 g, missing 300 g
    const baseRes = await request(app)
      .get(
        `/api/v1/scopes/${userA.personalScopeId}/recipes/${bakedTomatoRecipeId}?servings=2&cookDate=2026-11-20`
      )
      .set('Cookie', userA.cookie);

    expect(baseRes.status).toBe(200);
    expect(baseRes.body).toMatchObject({
      recipeId: bakedTomatoRecipeId,
      recipeVersionId: bakedTomatoVersionId,
      title: 'Cà chua nướng',
      baseServings: '2',
      servings: '2',
      status: 'ACTIVE',
      sourceKind: 'CURATED',
      coverageRatio: '0.4',
      canCookNow: false,
      cookDate: '2026-11-20',
      inventoryCheckStatus: 'COMPLETED',
      steps: ['Rửa, cắt và nướng.'],
      warnings: []
    });
    expect(baseRes.body.ingredients).toEqual([
      {
        foodId: SEED_IDS.foods.tomato,
        standardUnitId: SEED_IDS.units.g,
        foodName: 'Cà chua',
        unitLabel: 'g',
        requiredQuantity: '500',
        availableQuantity: '200',
        missingQuantity: '300',
        availability: 'INSUFFICIENT'
      }
    ]);

    // 2) Scale down to 0.8 servings -> needs 200 g -> ENOUGH, canCookNow = true
    const scaledRes = await request(app)
      .get(
        `/api/v1/scopes/${userA.personalScopeId}/recipes/${bakedTomatoRecipeId}?servings=0.8&cookDate=2026-11-20`
      )
      .set('Cookie', userA.cookie);
    expect(scaledRes.status).toBe(200);
    expect(scaledRes.body.servings).toBe('0.8');
    expect(scaledRes.body.coverageRatio).toBe('1');
    expect(scaledRes.body.canCookNow).toBe(true);
    expect(scaledRes.body.ingredients[0]).toMatchObject({
      requiredQuantity: '200',
      availableQuantity: '200',
      missingQuantity: '0',
      availability: 'ENOUGH'
    });

    // 3) Cook on 2026-11-21 (tomato lot expired 2026-11-20) -> 0 available, 500 missing
    const expiredRes = await request(app)
      .get(
        `/api/v1/scopes/${userA.personalScopeId}/recipes/${bakedTomatoRecipeId}?servings=2&cookDate=2026-11-21`
      )
      .set('Cookie', userA.cookie);
    expect(expiredRes.status).toBe(200);
    expect(expiredRes.body.coverageRatio).toBe('0');
    expect(expiredRes.body.canCookNow).toBe(false);
    expect(expiredRes.body.ingredients[0]).toMatchObject({
      requiredQuantity: '500',
      availableQuantity: '0',
      missingQuantity: '500',
      availability: 'INSUFFICIENT'
    });
  });

  it('enforces visibility and authorization: 404 for INACTIVE, other users private recipes, cross-scope, and ADMIN', async () => {
    // INACTIVE curated recipe -> 404 on R2
    const inactiveRes = await request(app)
      .get(`/api/v1/scopes/${userA.personalScopeId}/recipes/${inactiveRecipeId}`)
      .set('Cookie', userA.cookie);
    expect(inactiveRes.status).toBe(404);
    expect(inactiveRes.body.code).toBe('NOT_FOUND');

    // User A CAN read own PERSONAL recipe in own personal scope
    const ownerRes = await request(app)
      .get(`/api/v1/scopes/${userA.personalScopeId}/recipes/${privateRecipeId}`)
      .set('Cookie', userA.cookie);
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.body.sourceKind).toBe('PERSONAL');
    expect(ownerRes.body.title).toBe('Món bí mật nhà A');

    // User B CANNOT read User A's private recipe (404)
    const otherUserRes = await request(app)
      .get(`/api/v1/scopes/${userB.personalScopeId}/recipes/${privateRecipeId}`)
      .set('Cookie', userB.cookie);
    expect(otherUserRes.status).toBe(404);

    // User B CANNOT search in User A's scope (404)
    const crossScopeRes = await request(app)
      .get(`/api/v1/scopes/${userA.personalScopeId}/recipes`)
      .set('Cookie', userB.cookie);
    expect(crossScopeRes.status).toBe(404);

    // ADMIN CANNOT access user scope recipes (404)
    const adminRes = await request(app)
      .get(`/api/v1/scopes/${userA.personalScopeId}/recipes`)
      .set('Cookie', adminCookie);
    expect(adminRes.status).toBe(404);

    // Unauthenticated -> 401
    const unauthRes = await request(app).get(`/api/v1/scopes/${userA.personalScopeId}/recipes`);
    expect(unauthRes.status).toBe(401);
  });

  it('handles inventory source failure: 503 for R1 useInventory=true; 200 UNKNOWN (no fake 0) for R1 useInventory=false and R2', async () => {
    const testDbUrl = loadTestDatabaseUrl();
    const config = loadConfig({
      ...process.env,
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      APP_BASE_URL: ALLOWED_ORIGIN
    });

    const failingInventoryRepo: InventoryReadRepository = {
      async snapshot() {
        throw AppError.serviceUnavailable(
          'INVENTORY_SOURCE_UNAVAILABLE',
          'Không thể đọc dữ liệu tồn kho.'
        );
      },
      async listLots() {
        throw new Error('not used');
      },
      async getLot() {
        throw new Error('not used');
      },
      async balances() {
        throw new Error('not used');
      },
      async getChange() {
        throw new Error('not used');
      },
      async listLotChanges() {
        throw new Error('not used');
      }
    };

    const failingContainer = createContainer(config, {
      pool,
      clock,
      inventoryReadRepo: failingInventoryRepo
    });
    const failingApp = createApp(failingContainer);

    try {
      // 1) R1 with useInventory=true -> 503 SERVICE_UNAVAILABLE
      const r1FilterFail = await request(failingApp)
        .get(`/api/v1/scopes/${userA.personalScopeId}/recipes?useInventory=true`)
        .set('Cookie', userA.cookie);
      expect(r1FilterFail.status).toBe(503);
      expect(r1FilterFail.body.code).toBe('SERVICE_UNAVAILABLE');

      // 2) R1 with useInventory=false -> 200 with inventoryCheckStatus=FAILED & UNKNOWN (no fake 0)
      const r1NonFilterFail = await request(failingApp)
        .get(`/api/v1/scopes/${userA.personalScopeId}/recipes?q=Cà%20chua%20nướng`)
        .set('Cookie', userA.cookie);
      expect(r1NonFilterFail.status).toBe(200);
      expect(r1NonFilterFail.body.inventoryCheckStatus).toBe('FAILED');
      expect(r1NonFilterFail.body.inventoryVersion).toBeNull();
      expect(r1NonFilterFail.body.capturedAt).toBeNull();
      expect(r1NonFilterFail.body.warnings.length).toBeGreaterThan(0);
      expect(r1NonFilterFail.body.items).toHaveLength(1);
      expect(r1NonFilterFail.body.items[0]).toMatchObject({
        recipeId: bakedTomatoRecipeId,
        coverageRatio: null,
        canCookNow: null
      });
      expect(r1NonFilterFail.body.items[0].ingredients[0]).toMatchObject({
        requiredQuantity: '500',
        availableQuantity: null,
        missingQuantity: null,
        availability: 'UNKNOWN'
      });

      // 3) R2 -> 200 with full recipe details, inventoryCheckStatus=FAILED, availability=UNKNOWN
      const r2Fail = await request(failingApp)
        .get(`/api/v1/scopes/${userA.personalScopeId}/recipes/${bakedTomatoRecipeId}?servings=4`)
        .set('Cookie', userA.cookie);
      expect(r2Fail.status).toBe(200);
      expect(r2Fail.body).toMatchObject({
        recipeId: bakedTomatoRecipeId,
        title: 'Cà chua nướng',
        servings: '4',
        steps: ['Rửa, cắt và nướng.'],
        inventoryCheckStatus: 'FAILED',
        inventoryVersion: null,
        capturedAt: null,
        coverageRatio: null,
        canCookNow: null
      });
      expect(r2Fail.body.warnings.length).toBeGreaterThan(0);
      expect(r2Fail.body.ingredients[0]).toMatchObject({
        requiredQuantity: '1000',
        availableQuantity: null,
        missingQuantity: null,
        availability: 'UNKNOWN'
      });
    } finally {
      await failingContainer.close();
    }
  });
});
