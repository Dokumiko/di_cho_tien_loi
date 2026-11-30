import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';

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
    throw new Error(
      `Refusing to run destructive DB test setup against non-test database: ${dbName}`
    );
  }
  return url;
}

function extractCookiePair(setCookieHeaders: string[] | string | undefined, name: string): string {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  const match = list.find((header) => header.startsWith(`${name}=`));
  if (!match) {
    throw new Error(`Expected Set-Cookie header for ${name}, got: ${JSON.stringify(list)}`);
  }
  return match.split(';')[0]!;
}

interface AuthSessionInfo {
  accountId: string;
  personalScopeId: string;
  cookie: string;
  csrfToken: string;
}

describe('T-27: Admin Catalog & Recipe Library — C01-C14, SD-14A/B, SQ-14c, DB-T10 & DB-T18', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let adminCookie: string;
  let adminCsrf: string;
  let userSession: AuthSessionInfo;

  async function loginAs(identifier: string, password: string): Promise<{
    cookie: string;
    csrfToken: string;
    accountId: string;
  }> {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier, password })
      .expect(200);

    return {
      cookie: extractCookiePair(res.headers['set-cookie'], 'dctl_sid'),
      csrfToken: res.body.csrfToken as string,
      accountId: res.body.accountId as string
    };
  }

  async function registerAndLogin(
    displayName: string,
    username: string,
    email: string
  ): Promise<AuthSessionInfo> {
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        displayName,
        username,
        email,
        password: 'UserPassword123!',
        confirmPassword: 'UserPassword123!'
      })
      .expect(201);

    const login = await loginAs(username, 'UserPassword123!');
    return {
      accountId: reg.body.accountId as string,
      personalScopeId: reg.body.personalScopeId as string,
      cookie: login.cookie,
      csrfToken: login.csrfToken
    };
  }

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);
    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    clock = new FixedClock('2026-11-20T03:04:00.000Z');
    const config = loadConfig({
      NODE_ENV: 'test',
      APP_BASE_URL: ALLOWED_ORIGIN,
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, { pool, clock });
    app = createApp(container);

    const adminLogin = await loginAs('admin', ADMIN_PASSWORD);
    adminCookie = adminLogin.cookie;
    adminCsrf = adminLogin.csrfToken;

    userSession = await registerAndLogin('Người dùng T27', 'user_t27', 'user_t27@example.com');
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('enforces 401 unauthenticated, 403 non-admin (including GET), and 404 invalid catalog type', async () => {
    await request(app).get('/api/v1/admin/catalog/category').expect(401);
    await request(app).get('/api/v1/admin/recipes').expect(401);

    await request(app)
      .get('/api/v1/admin/catalog/category')
      .set('Cookie', userSession.cookie)
      .expect(403);

    await request(app)
      .get(`/api/v1/admin/catalog/category/${SEED_IDS.categories.vegetables}`)
      .set('Cookie', userSession.cookie)
      .expect(403);

    await request(app)
      .get('/api/v1/admin/recipes')
      .set('Cookie', userSession.cookie)
      .expect(403);

    await request(app)
      .get(`/api/v1/admin/recipes/${SEED_IDS.recipes.tomatoEgg}`)
      .set('Cookie', userSession.cookie)
      .expect(403);

    await request(app)
      .post('/api/v1/admin/catalog/category')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ code: 'NOPE', name: 'Nope', storageGuide: null })
      .expect(403);

    const invalidType = await request(app)
      .get('/api/v1/admin/catalog/not-a-type')
      .set('Cookie', adminCookie)
      .expect(404);
    expect(invalidType.body.code).toBe('NOT_FOUND');
  });

  it('C01-C07: supports category, food (+ food_rule), unit, dietary-rule lifecycle, version conflict, duplicate code & audit', async () => {
    // 1. Category preview (C03) -> read-only
    const previewCat = await request(app)
      .post('/api/v1/admin/catalog/category/preview')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ code: 'HERBS', name: 'Rau thơm', storageGuide: 'Giữ mát 4°C' })
      .expect(200);
    expect(previewCat.body.referenceCount).toBe(0);
    expect(previewCat.body.newRevision).toBe(false);
    expect(previewCat.body.canDelete).toBe(true);
    expect(previewCat.body.warnings.length).toBeGreaterThan(0);

    // 2. Category create (C04)
    const createCat = await request(app)
      .post('/api/v1/admin/catalog/category')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ code: 'HERBS', name: 'Rau thơm', storageGuide: 'Giữ mát 4°C' })
      .expect(201);
    const catId = createCat.body.ref.id as string;
    expect(createCat.body.ref.type).toBe('CATEGORY');
    expect(createCat.body.version).toBe(1);
    expect(createCat.body.status).toBe('ACTIVE');

    // Duplicate code -> 409 DUPLICATE_CODE
    const dupCat = await request(app)
      .post('/api/v1/admin/catalog/category')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ code: 'HERBS', name: 'Trùng mã', storageGuide: null })
      .expect(409);
    expect(dupCat.body.code).toBe('DUPLICATE_CODE');

    // List with unaccented search (C01) & get (C02)
    const listCat = await request(app)
      .get('/api/v1/admin/catalog/category?q=rau+thom&page=1&pageSize=10')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(listCat.body.items.some((x: { ref: { id: string } }) => x.ref.id === catId)).toBe(true);

    const getCat = await request(app)
      .get(`/api/v1/admin/catalog/category/${catId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(getCat.body.name).toBe('Rau thơm');

    // Update category (C05) & stale version -> 409 VERSION_CONFLICT
    const updCat = await request(app)
      .put(`/api/v1/admin/catalog/category/${catId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ code: 'HERBS', name: 'Rau thơm tươi', storageGuide: null, expectedVersion: 1 })
      .expect(200);
    expect(updCat.body.version).toBe(2);

    const staleUpd = await request(app)
      .put(`/api/v1/admin/catalog/category/${catId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ code: 'HERBS', name: 'Stale', storageGuide: null, expectedVersion: 1 })
      .expect(409);
    expect(staleUpd.body.code).toBe('VERSION_CONFLICT');

    // 3. Dietary rule with evaluatorKey allowlist validation
    await request(app)
      .post('/api/v1/admin/catalog/dietary-rule')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        code: 'BAD_EVAL',
        name: 'Bad evaluator',
        ruleKind: 'DIET',
        evaluatorKey: 'CUSTOM_SCRIPT'
      })
      .expect(422);

    const createRule = await request(app)
      .post('/api/v1/admin/catalog/dietary-rule')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        code: 'DIET_LOW_CARB',
        name: 'Ít tinh bột',
        ruleKind: 'DIET',
        evaluatorKey: 'DIET_FOOD_RULE'
      })
      .expect(201);
    const ruleId = createRule.body.ref.id as string;

    // 4. Food with FOOD_RULE assessments
    const createFood = await request(app)
      .post('/api/v1/admin/catalog/food')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        code: 'BASIL',
        name: 'Húng quế',
        categoryId: catId,
        storageGuide: 'Ngăn mát',
        safetyReviewed: true,
        ruleAssessments: [
          {
            ruleId,
            assessment: 'COMPATIBLE',
            evidenceNote: 'Rau lá xanh ít tinh bột'
          }
        ]
      })
      .expect(201);
    const foodId = createFood.body.ref.id as string;
    expect(createFood.body.ruleAssessments).toHaveLength(1);
    expect(createFood.body.ruleAssessments[0].assessment).toBe('COMPATIBLE');

    // Category now referenced by food -> C07 delete must return 409 REFERENCED and stay ACTIVE
    const refDelCat = await request(app)
      .delete(`/api/v1/admin/catalog/category/${catId}?expectedVersion=2`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .expect(409);
    expect(refDelCat.body.code).toBe('REFERENCED');

    const stillActiveCat = await request(app)
      .get(`/api/v1/admin/catalog/category/${catId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(stillActiveCat.body.status).toBe('ACTIVE');

    // Delete unreferenced food -> 204 (cleans up its owned food_rule rows)
    await request(app)
      .delete(`/api/v1/admin/catalog/food/${foodId}?expectedVersion=1`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .expect(204);

    // Deactivate rule (C06) then delete rule (C07) & category (C07)
    const deactRule = await request(app)
      .post(`/api/v1/admin/catalog/dietary-rule/${ruleId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Ngừng thử nghiệm' })
      .expect(200);
    expect(deactRule.body.status).toBe('INACTIVE');
    expect(deactRule.body.version).toBe(2);

    // Repeat deactivate with current version -> 200 no-op without version bump
    const deactRepeat = await request(app)
      .post(`/api/v1/admin/catalog/dietary-rule/${ruleId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2, reason: 'Ngừng lại' })
      .expect(200);
    expect(deactRepeat.body.version).toBe(2);

    await request(app)
      .delete(`/api/v1/admin/catalog/dietary-rule/${ruleId}?expectedVersion=2`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .expect(204);

    await request(app)
      .delete(`/api/v1/admin/catalog/category/${catId}?expectedVersion=2`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .expect(204);

    // Verify audit events were recorded
    const auditRes = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM audit_event
       WHERE target_id = $1`,
      [catId]
    );
    expect(Number.parseInt(auditRes.rows[0]?.cnt ?? '0', 10)).toBeGreaterThanOrEqual(3);
  });

  it('DB-T10: rejects cross-dimension conversion (422 DIMENSION_MISMATCH) and preserves old conversion revision & lot history after update/deactivation', async () => {
    // 1. kg -> pack (MASS -> COUNT_PACK) => 422 DIMENSION_MISMATCH
    const mismatch = await request(app)
      .post('/api/v1/admin/catalog/conversion/preview')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        fromUnitId: SEED_IDS.units.kg,
        toUnitId: SEED_IDS.units.pack,
        factor: '10'
      })
      .expect(422);
    expect(mismatch.body.code).toBe('DIMENSION_MISMATCH');

    // 2. Create custom MASS unit `lang` and conversion `lang -> g` factor 100 (rev 1)
    const unitRes = await request(app)
      .post('/api/v1/admin/catalog/unit')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ code: 'lang', name: 'Lạng', dimensionCode: 'MASS' })
      .expect(201);
    const langUnitId = unitRes.body.ref.id as string;

    const convRev1Res = await request(app)
      .post('/api/v1/admin/catalog/conversion')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        fromUnitId: langUnitId,
        toUnitId: SEED_IDS.units.g,
        factor: '100'
      })
      .expect(201);
    const convRev1Id = convRev1Res.body.ref.id as string;
    expect(convRev1Res.body.revisionNo).toBe(1);
    expect(convRev1Res.body.factor).toBe('100');

    // Unit now referenced by conversion -> cannot change dimensionCode
    await request(app)
      .put(`/api/v1/admin/catalog/unit/${langUnitId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ code: 'lang', name: 'Lạng', dimensionCode: 'VOLUME', expectedVersion: 1 })
      .expect(422);

    // 3. Create a dedicated category & food, then user purchases 2 lang (= 200 g)
    const catRes = await request(app)
      .post('/api/v1/admin/catalog/category')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ code: 'DBT10_CAT', name: 'Nhóm DB-T10', storageGuide: 'Ngăn mát' })
      .expect(201);
    const dbt10CatId = catRes.body.ref.id as string;

    const foodRes = await request(app)
      .post('/api/v1/admin/catalog/food')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        code: 'DBT10_FOOD',
        name: 'Nấm hương',
        categoryId: dbt10CatId,
        storageGuide: 'Khô ráo',
        safetyReviewed: true
      })
      .expect(201);
    const dbt10FoodId = foodRes.body.ref.id as string;

    // User adds lot via I04 with 2 lang (convRev1Id -> 200 g)
    const lotRes = await request(app)
      .post(`/api/v1/scopes/${userSession.personalScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Idempotency-Key', `t27-lot-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        foodId: dbt10FoodId,
        enteredName: 'Nấm hương',
        quantity: '2',
        conversionId: convRev1Id,
        expiryDate: '2026-11-30',
        storageLocation: 'Ngăn mát'
      })
      .expect(201);
    const lotId = lotRes.body.lines[0].lotId as string;
    const lotBefore = await request(app)
      .get(`/api/v1/scopes/${userSession.personalScopeId}/lots/${lotId}`)
      .set('Cookie', userSession.cookie)
      .expect(200);
    expect(lotBefore.body.standardQuantity).toBe('200');

    // 4. Preview conversion update (C03) -> referenceCount >= 1, newRevision: true, canDelete: false
    const previewConv = await request(app)
      .post('/api/v1/admin/catalog/conversion/preview')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        targetId: convRev1Id,
        expectedVersion: 1,
        factor: '125'
      })
      .expect(200);
    expect(previewConv.body.referenceCount).toBe(1);
    expect(previewConv.body.newRevision).toBe(true);
    expect(previewConv.body.canDelete).toBe(false);

    // 5. Update conversion (C05) -> disables rev 1, inserts rev 2 with factor 125
    const convRev2Res = await request(app)
      .put(`/api/v1/admin/catalog/conversion/${convRev1Id}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ factor: '125', expectedVersion: 1 })
      .expect(200);
    const convRev2Id = convRev2Res.body.ref.id as string;
    expect(convRev2Id).not.toBe(convRev1Id);
    expect(convRev2Res.body.revisionNo).toBe(2);
    expect(convRev2Res.body.factor).toBe('125');
    expect(convRev2Res.body.status).toBe('ACTIVE');

    // Old rev 1 must be INACTIVE with its factor STILL '100'
    const oldRevCheck = await request(app)
      .get(`/api/v1/admin/catalog/conversion/${convRev1Id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(oldRevCheck.body.status).toBe('INACTIVE');
    expect(oldRevCheck.body.factor).toBe('100');

    // 6. Updating food storageGuide & deactivating category/food MUST NOT alter existing lot expiry or standardQuantity
    await request(app)
      .put(`/api/v1/admin/catalog/food/${dbt10FoodId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        code: 'DBT10_FOOD',
        name: 'Nấm hương',
        categoryId: dbt10CatId,
        storageGuide: 'Bảo quản 1 ngày (chỉ tham khảo)',
        safetyReviewed: true,
        expectedVersion: 1
      })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/catalog/food/${dbt10FoodId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2, reason: 'Ngừng dùng thử nghiệm' })
      .expect(200);

    await request(app)
      .post(`/api/v1/admin/catalog/category/${dbt10CatId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Ngừng nhóm' })
      .expect(200);

    // Existing lot still shows standardQuantity = 200 (rev 1 factor 100) and expiryDate = 2026-11-30
    const lotAfter = await request(app)
      .get(`/api/v1/scopes/${userSession.personalScopeId}/lots/${lotId}`)
      .set('Cookie', userSession.cookie)
      .expect(200);
    expect(lotAfter.body.standardQuantity).toBe('200');
    expect(lotAfter.body.expiryDate).toBe('2026-11-30');

    // Trying to delete referenced rev 1 -> 409 REFERENCED
    const delRev1 = await request(app)
      .delete(`/api/v1/admin/catalog/conversion/${convRev1Id}?expectedVersion=2`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .expect(409);
    expect(delRev1.body.code).toBe('REFERENCED');
  });

  it('C08-C14 & DB-T18: manages CURATED recipes only, rechecks ACTIVE in TX on publish, blocks referenced delete (409), and preserves history on deactivate', async () => {
    // 1. Create a temporary food for publish race test (DB-T18)
    const tempFoodRes = await request(app)
      .post('/api/v1/admin/catalog/food')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        code: 'TEMP_DBT18',
        name: 'Cà rốt tạm',
        categoryId: SEED_IDS.categories.vegetables,
        storageGuide: null,
        safetyReviewed: true
      })
      .expect(201);
    const tempFoodId = tempFoodRes.body.ref.id as string;

    const draftWithTempFood = {
      title: 'Canh cà rốt thử nghiệm',
      baseServings: '2',
      ingredients: [
        {
          foodId: tempFoodId,
          quantity: '300',
          conversionId: SEED_IDS.conversions.gToG
        }
      ],
      steps: [{ stepNo: 1, instruction: 'Rửa sạch và nấu chín.' }],
      ruleTags: []
    };

    // Preview succeeds while food is ACTIVE (C10)
    const previewOk = await request(app)
      .post('/api/v1/admin/recipes/preview')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send(draftWithTempFood)
      .expect(200);
    expect(previewOk.body.valid).toBe(true);
    expect(previewOk.body.normalizedIngredients).toHaveLength(1);
    expect(previewOk.body.normalizedIngredients[0].standardUnitId).toBe(SEED_IDS.units.g);

    // Deactivate tempFood AFTER preview -> publish C11 MUST fail 422 and NOT insert recipe
    await request(app)
      .post(`/api/v1/admin/catalog/food/${tempFoodId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Ngừng sau preview' })
      .expect(200);

    await request(app)
      .post('/api/v1/admin/recipes')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send(draftWithTempFood)
      .expect(422);

    const notCreated = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM recipe_version WHERE title = $1`,
      ['Canh cà rốt thử nghiệm']
    );
    expect(Number.parseInt(notCreated.rows[0]?.cnt ?? '0', 10)).toBe(0);

    // 2. Publish a valid CURATED recipe (C11)
    const pub1 = await request(app)
      .post('/api/v1/admin/recipes')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        title: 'Cà chua nướng T27',
        baseServings: '2',
        ingredients: [
          {
            foodId: SEED_IDS.foods.tomato,
            quantity: '500',
            conversionId: SEED_IDS.conversions.gToG
          }
        ],
        steps: [{ stepNo: 1, instruction: 'Rửa, cắt và nướng cà chua.' }],
        ruleTags: [{ ruleId: SEED_IDS.rules.dietVegetarian, assessment: 'COMPATIBLE' }]
      })
      .expect(201);
    const recipeId = pub1.body.recipeId as string;
    const rev1Id = pub1.body.currentRevisionId as string;
    expect(pub1.body.revisionNo).toBe(1);
    expect(pub1.body.version).toBe(1);
    expect(pub1.body.status).toBe('ACTIVE');

    // 3. Publish revision 2 (C12); stale version -> 409 VERSION_CONFLICT
    const pub2 = await request(app)
      .post(`/api/v1/admin/recipes/${recipeId}/revisions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        title: 'Cà chua nướng T27 v2',
        baseServings: '4',
        ingredients: [
          {
            foodId: SEED_IDS.foods.tomato,
            quantity: '800',
            conversionId: SEED_IDS.conversions.gToG
          }
        ],
        steps: [
          { stepNo: 1, instruction: 'Rửa sạch cà chua.' },
          { stepNo: 2, instruction: 'Nướng 20 phút ở 180°C.' }
        ],
        ruleTags: [{ ruleId: SEED_IDS.rules.dietVegetarian, assessment: 'COMPATIBLE' }],
        expectedVersion: 1
      })
      .expect(201);
    expect(pub2.body.revisionNo).toBe(2);
    expect(pub2.body.version).toBe(2);

    await request(app)
      .post(`/api/v1/admin/recipes/${recipeId}/revisions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        title: 'Stale',
        baseServings: '2',
        ingredients: [
          {
            foodId: SEED_IDS.foods.tomato,
            quantity: '200',
            conversionId: SEED_IDS.conversions.gToG
          }
        ],
        steps: [{ stepNo: 1, instruction: 'Nướng.' }],
        ruleTags: [],
        expectedVersion: 1
      })
      .expect(409);

    // C08 list & C09 detail (latest + specific revisionId)
    const listRes = await request(app)
      .get('/api/v1/admin/recipes?q=ca+chua+nuong+t27&page=1&pageSize=10')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(listRes.body.items).toHaveLength(1);
    expect(listRes.body.items[0].revisionNo).toBe(2);

    const detailRev1 = await request(app)
      .get(`/api/v1/admin/recipes/${recipeId}?revisionId=${rev1Id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(detailRev1.body.revisionNo).toBe(1);
    expect(detailRev1.body.title).toBe('Cà chua nướng T27');
    expect(detailRev1.body.revisions).toHaveLength(2);

    // Non-CURATED (PERSONAL) recipe must return 404 on C09
    const personalRecipeId = randomUUID();
    const personalRevId = randomUUID();
    await pool.query(
      `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status, version_no)
       VALUES ($1, $2, $3, 'PERSONAL', NULL, 'ACTIVE', 1)`,
      [personalRecipeId, userSession.personalScopeId, userSession.accountId]
    );
    await pool.query(
      `INSERT INTO recipe_version (recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed)
       VALUES ($1, $2, 1, 'Món riêng', 2, FALSE)`,
      [personalRevId, personalRecipeId]
    );
    await request(app)
      .get(`/api/v1/admin/recipes/${personalRecipeId}`)
      .set('Cookie', adminCookie)
      .expect(404);

    // 4. User creates a meal plan referencing rev 2 of the CURATED recipe
    const planRes = await request(app)
      .post(`/api/v1/scopes/${userSession.personalScopeId}/meal-plans`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-21',
        endDate: '2026-11-21',
        slots: [
          {
            mealDate: '2026-11-21',
            mealType: 'DINNER',
            dishes: [{ recipeVersionId: pub2.body.currentRevisionId, servings: '2' }]
          }
        ]
      })
      .expect(201);
    const planId = planRes.body.planId as string;

    // C14 delete referenced recipe -> 409 REFERENCED, recipe stays ACTIVE
    const delRefRecipe = await request(app)
      .delete(`/api/v1/admin/recipes/${recipeId}?expectedVersion=2`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .expect(409);
    expect(delRefRecipe.body.code).toBe('REFERENCED');

    // C13 deactivate referenced recipe -> 200 INACTIVE (version 3)
    const deactRecipe = await request(app)
      .post(`/api/v1/admin/recipes/${recipeId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2, reason: 'Ngừng món cũ' })
      .expect(200);
    expect(deactRecipe.body.status).toBe('INACTIVE');
    expect(deactRecipe.body.version).toBe(3);

    // Existing meal plan D3 STILL reads historical revision accurately
    const planAfter = await request(app)
      .get(`/api/v1/scopes/${userSession.personalScopeId}/meal-plans/${planId}`)
      .set('Cookie', userSession.cookie)
      .expect(200);
    expect(planAfter.body.slots[0].dishes[0].title).toBe('Cà chua nướng T27 v2');

    // 5. Unreferenced CURATED recipe can be deleted (C14 -> 204), unless an open moderation_case exists
    const pubDisposable = await request(app)
      .post('/api/v1/admin/recipes')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        title: 'Món xóa được',
        baseServings: '1',
        ingredients: [
          {
            foodId: SEED_IDS.foods.tomato,
            quantity: '100',
            conversionId: SEED_IDS.conversions.gToG
          }
        ],
        steps: [{ stepNo: 1, instruction: 'Cắt đôi.' }],
        ruleTags: []
      })
      .expect(201);
    const dispRecipeId = pubDisposable.body.recipeId as string;
    const dispRevId = pubDisposable.body.currentRevisionId as string;

    // Insert PENDING moderation_case on RECIPE_VERSION -> C14 must return 409 REFERENCED
    const caseId = randomUUID();
    await pool.query(
      `INSERT INTO moderation_case (
         case_id, submitted_by, scope_id, target_type, target_id, target_version,
         raw_value, status, version_no
       ) VALUES ($1, $2, NULL, 'RECIPE_VERSION', $3, 1, 'Cần kiểm tra', 'PENDING', 1)`,
      [caseId, userSession.accountId, dispRevId]
    );

    await request(app)
      .delete(`/api/v1/admin/recipes/${dispRecipeId}?expectedVersion=1`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .expect(409);

    // Close the moderation case -> now C14 succeeds with 204
    await pool.query(`UPDATE moderation_case SET status = 'APPROVED' WHERE case_id = $1`, [caseId]);

    await request(app)
      .delete(`/api/v1/admin/recipes/${dispRecipeId}?expectedVersion=1`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .expect(204);
  });
});
