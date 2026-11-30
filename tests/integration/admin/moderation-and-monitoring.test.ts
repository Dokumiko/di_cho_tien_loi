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
import { AppError } from '../../../src/contracts/errors.js';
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

describe('T-28: Moderation (M01–M03, 5 handlers) & Monitoring (O01–O03) — DB-T18 & DB-T19', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let adminCookie: string;
  let adminCsrf: string;
  let adminAccountId: string;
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
      accountId: (res.body.account?.accountId ?? res.body.accountId) as string
    };
  }

  async function registerAndLogin(
    displayName: string,
    username: string,
    email: string
  ): Promise<AuthSessionInfo> {
    const password = 'User#2026!ValidPassword';
    const reg = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ displayName, username, email, password, confirmPassword: password })
      .expect(201);

    const auth = await loginAs(username, password);
    return {
      accountId: reg.body.accountId as string,
      personalScopeId: reg.body.personalScopeId as string,
      cookie: auth.cookie,
      csrfToken: auth.csrfToken
    };
  }

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);

    clock = new FixedClock(new Date('2026-11-20T03:00:00.000Z'), 'Asia/Ho_Chi_Minh');
    const config = loadConfig({
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    await seedDatabase(pool, {
      username: config.bootstrapAdminUsername,
      email: config.bootstrapAdminEmail,
      password: ADMIN_PASSWORD
    });

    container = createContainer(config, { pool, clock });
    app = createApp(container);

    const adminAuth = await loginAs(config.bootstrapAdminUsername, ADMIN_PASSWORD);
    adminCookie = adminAuth.cookie;
    adminCsrf = adminAuth.csrfToken;
    adminAccountId = adminAuth.accountId;

    userSession = await registerAndLogin('User ModTest', 'moduser1', 'moduser1@example.com');
  });

  afterAll(async () => {
    if (container) {
      await container.close();
    }
    if (pool) {
      await pool.end();
    }
  });

  it('enforces requireAdmin (401/403) on every M01–M03 and O01–O03 endpoint', async () => {
    const fakeId = randomUUID();

    // Unauthenticated -> 401
    await request(app).get('/api/v1/admin/moderation-cases').expect(401);
    await request(app).get('/api/v1/admin/monitoring/dashboard').expect(401);

    // Non-admin USER -> 403 on all 6 endpoints
    await request(app)
      .get('/api/v1/admin/moderation-cases')
      .set('Cookie', userSession.cookie)
      .expect(403);
    await request(app)
      .get(`/api/v1/admin/moderation-cases/${fakeId}`)
      .set('Cookie', userSession.cookie)
      .expect(403);
    await request(app)
      .post(`/api/v1/admin/moderation-cases/${fakeId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, decision: 'APPROVED' })
      .expect(403);

    await request(app)
      .get('/api/v1/admin/monitoring/dashboard')
      .set('Cookie', userSession.cookie)
      .expect(403);
    await request(app)
      .get(`/api/v1/admin/monitoring/alerts/${fakeId}`)
      .set('Cookie', userSession.cookie)
      .expect(403);
    await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${fakeId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, note: 'Check', newStatus: null })
      .expect(403);
  });

  it('DB-T18: moderates all 5 target types, blocks cross-dimension/ledger/stale changes, and never publishes private content', async () => {
    // 1. SHOPPING_ITEM: create list with free-text item "Cà chau" (mass unit g)
    const listRes = await request(app)
      .post(`/api/v1/scopes/${userSession.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Chợ sáng T28',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        items: [
          {
            foodId: null,
            enteredName: 'Cà chau',
            quantity: '500',
            conversionId: SEED_IDS.conversions.gToG
          },
          {
            foodId: null,
            enteredName: 'Cà rốt tươi',
            quantity: '300',
            conversionId: SEED_IDS.conversions.gToG
          }
        ]
      })
      .expect(201);

    const listId = listRes.body.listId as string;
    const listDetailRes = await request(app)
      .get(`/api/v1/scopes/${userSession.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', userSession.cookie)
      .expect(200);
    const item1 = (listDetailRes.body.items as Array<{ itemId: string; enteredName: string }>).find(
      (i) => i.enteredName === 'Cà chau'
    )!;
    const item2 = (listDetailRes.body.items as Array<{ itemId: string; enteredName: string }>).find(
      (i) => i.enteredName === 'Cà rốt tươi'
    )!;

    // S03 automatically flags free-text shopping items via ContentFlagPort
    const autoFlagged = await pool.query<{ case_id: string; target_id: string; raw_value: string }>(
      `SELECT case_id, target_id, raw_value
       FROM moderation_case
       WHERE target_type = 'SHOPPING_ITEM'
         AND target_id IN ($1, $2)
         AND status = 'PENDING'`,
      [item1.itemId, item2.itemId]
    );
    expect(autoFlagged.rows).toHaveLength(2);
    const caseItem1Id = autoFlagged.rows.find((r) => r.target_id === item1.itemId)!.case_id;
    const caseItem2Id = autoFlagged.rows.find((r) => r.target_id === item2.itemId)!.case_id;

    // M01: list PENDING cases ordered by createdAt ASC, caseId ASC
    const m01Res = await request(app)
      .get('/api/v1/admin/moderation-cases?status=PENDING&targetType=SHOPPING_ITEM')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(m01Res.body.items.length).toBeGreaterThanOrEqual(2);
    const listedIds = (m01Res.body.items as Array<{ caseId: string }>).map((c) => c.caseId);
    expect(listedIds).toContain(caseItem1Id);
    expect(listedIds).toContain(caseItem2Id);

    // M02: get detail with safe snippet only (no raw profile/inventory)
    const m02Res = await request(app)
      .get(`/api/v1/admin/moderation-cases/${caseItem1Id}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(m02Res.body.caseId).toBe(caseItem1Id);
    expect(m02Res.body.snippet).toBe('Cà chau');
    expect(m02Res.body.submittedBy).toBe(userSession.accountId);
    expect(m02Res.body).not.toHaveProperty('constraints');
    expect(m02Res.body).not.toHaveProperty('inventory');

    // M03: STANDARDIZED with missing standard -> 422 STANDARD_REQUIRED
    const missingStdRes = await request(app)
      .post(`/api/v1/admin/moderation-cases/${caseItem1Id}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, decision: 'STANDARDIZED' })
      .expect(422);
    expect(missingStdRes.body.code).toBe('STANDARD_REQUIRED');

    // M03: STANDARDIZED with UNIT of wrong dimension (ml on MASS item) -> 422 DIMENSION_MISMATCH
    const dimMismatchRes = await request(app)
      .post(`/api/v1/admin/moderation-cases/${caseItem1Id}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        decision: 'STANDARDIZED',
        standard: { type: 'UNIT', id: SEED_IDS.units.ml }
      })
      .expect(422);
    expect(dimMismatchRes.body.code).toBe('DIMENSION_MISMATCH');

    // M03: STANDARDIZED with valid FOOD (tomato) -> 200 STANDARDIZED, version=2
    const stdOkRes = await request(app)
      .post(`/api/v1/admin/moderation-cases/${caseItem1Id}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        decision: 'STANDARDIZED',
        standard: { type: 'FOOD', id: SEED_IDS.foods.tomato }
      })
      .expect(200);
    expect(stdOkRes.body.status).toBe('STANDARDIZED');
    expect(stdOkRes.body.version).toBe(2);

    // Verify shopping_item got food_id linked while quantity & conversion_id remained intact
    const item1Db = await pool.query<{ food_id: string; quantity: string; conversion_id: string }>(
      `SELECT food_id, quantity::text AS quantity, conversion_id FROM shopping_item WHERE item_id = $1`,
      [item1.itemId]
    );
    expect(item1Db.rows[0]?.food_id).toBe(SEED_IDS.foods.tomato);
    expect(Number(item1Db.rows[0]?.quantity)).toBe(500);
    expect(item1Db.rows[0]?.conversion_id).toBe(SEED_IDS.conversions.gToG);

    // Re-deciding already processed case -> 409 CASE_ALREADY_PROCESSED
    const dupDecide = await request(app)
      .post(`/api/v1/admin/moderation-cases/${caseItem1Id}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2, decision: 'APPROVED' })
      .expect(409);
    expect(dupDecide.body.code).toBe('CASE_ALREADY_PROCESSED');

    // 2. TARGET_CHANGED: user edits item2 after it was flagged -> M03 returns 409 TARGET_CHANGED, case stays PENDING
    await request(app)
      .patch(`/api/v1/scopes/${userSession.personalScopeId}/shopping-lists/${listId}/items/${item2.itemId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 2,
        expectedItemVersion: 1,
        foodId: null,
        enteredName: 'Cà rốt Đà Lạt',
        quantity: '300',
        conversionId: SEED_IDS.conversions.gToG
      })
      .expect(200);

    const staleTargetRes = await request(app)
      .post(`/api/v1/admin/moderation-cases/${caseItem2Id}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        decision: 'STANDARDIZED',
        standard: { type: 'FOOD', id: SEED_IDS.foods.tomato }
      })
      .expect(409);
    expect(staleTargetRes.body.code).toBe('TARGET_CHANGED');

    const case2Status = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM moderation_case WHERE case_id = $1`,
      [caseItem2Id]
    );
    expect(case2Status.rows[0]).toEqual({ status: 'PENDING', version_no: 1 });

    // 3. USER_CONSTRAINT: user saves raw constraint -> automatically flagged PENDING; STANDARDIZED maps rule, bumps profile version, clears constraints_confirmed_at
    const profRes = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'User ModTest',
        confirmConstraints: true,
        constraints: [{ rawValue: 'Dị ứng đậu phộng rang', strength: 'SOFT' }]
      })
      .expect(200);
    expect(profRes.body.version).toBe(2);
    expect(profRes.body.constraintsConfirmedAt).not.toBeNull();

    const constraintCaseRes = await pool.query<{ case_id: string; target_id: string }>(
      `SELECT case_id, target_id FROM moderation_case WHERE target_type = 'USER_CONSTRAINT' AND status = 'PENDING' LIMIT 1`
    );
    const constraintCaseId = constraintCaseRes.rows[0]!.case_id;
    const constraintId = constraintCaseRes.rows[0]!.target_id;

    await request(app)
      .post(`/api/v1/admin/moderation-cases/${constraintCaseId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        decision: 'STANDARDIZED',
        standard: { type: 'DIETARY_RULE', id: SEED_IDS.rules.allergyPeanut }
      })
      .expect(200);

    const updatedConstraint = await pool.query<{ rule_id: string; strength: string }>(
      `SELECT rule_id, strength FROM user_constraint WHERE constraint_id = $1`,
      [constraintId]
    );
    expect(updatedConstraint.rows[0]?.rule_id).toBe(SEED_IDS.rules.allergyPeanut);
    // ALLERGEN forces HARD strength
    expect(updatedConstraint.rows[0]?.strength).toBe('HARD');

    const updatedProfile = await pool.query<{ version_no: number; constraints_confirmed_at: Date | null }>(
      `SELECT version_no, constraints_confirmed_at FROM user_profile WHERE account_id = $1`,
      [userSession.accountId]
    );
    expect(updatedProfile.rows[0]?.version_no).toBe(3);
    expect(updatedProfile.rows[0]?.constraints_confirmed_at).toBeNull();

    // 4. INVENTORY_LOT (with ledger): STANDARDIZED blocked (422 LOT_LEDGER_IMMUTABLE), REJECTED requires reason (422 REASON_REQUIRED)
    const lotRes = await request(app)
      .post(`/api/v1/scopes/${userSession.personalScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Idempotency-Key', 't28-manual-lot-1')
      .set('Content-Type', 'application/json')
      .send({
        foodId: SEED_IDS.foods.tomato,
        enteredName: 'Gia vị lạ',
        quantity: '200',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-28',
        storageLocation: 'PANTRY'
      })
      .expect(201);
    const lotId = (lotRes.body.lots?.[0]?.lotId ??
      lotRes.body.movements?.[0]?.lotId ??
      (
        await pool.query<{ lot_id: string }>(
          `SELECT lot_id FROM inventory_lot WHERE scope_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [userSession.personalScopeId]
        )
      ).rows[0]!.lot_id) as string;
    const lotCaseId = randomUUID();
    await pool.query(
      `INSERT INTO moderation_case (
         case_id, submitted_by, scope_id, target_type, target_id, target_version,
         raw_value, status, created_at, version_no
       ) VALUES ($1, $2, $3, 'INVENTORY_LOT', $4, 1, 'Gia vị lạ', 'PENDING', '2026-11-20T03:03:00Z', 1)`,
      [lotCaseId, userSession.accountId, userSession.personalScopeId, lotId]
    );

    const lotStdErr = await request(app)
      .post(`/api/v1/admin/moderation-cases/${lotCaseId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        decision: 'STANDARDIZED',
        standard: { type: 'FOOD', id: SEED_IDS.foods.tomato }
      })
      .expect(422);
    expect(lotStdErr.body.code).toBe('LOT_LEDGER_IMMUTABLE');

    const rejectNoReason = await request(app)
      .post(`/api/v1/admin/moderation-cases/${lotCaseId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, decision: 'REJECTED' })
      .expect(422);
    expect(rejectNoReason.body.code).toBe('REASON_REQUIRED');

    const rejectOk = await request(app)
      .post(`/api/v1/admin/moderation-cases/${lotCaseId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, decision: 'REJECTED', reason: 'Tên không hợp lệ, đề nghị đối soát.' })
      .expect(200);
    expect(rejectOk.body.status).toBe('REJECTED');

    // 5. FAMILY_GROUP: STANDARDIZED blocked (422), APPROVED succeeds without mutating group
    const grpRes = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Nhà T28' })
      .expect(201);
    const groupId = grpRes.body.groupId as string;
    const grpCaseId = randomUUID();
    await pool.query(
      `INSERT INTO moderation_case (
         case_id, submitted_by, scope_id, target_type, target_id, target_version,
         raw_value, status, created_at, version_no
       ) VALUES ($1, $2, $3, 'FAMILY_GROUP', $4, 1, 'Nhà T28', 'PENDING', '2026-11-20T03:04:00Z', 1)`,
      [grpCaseId, userSession.accountId, groupId, groupId]
    );

    await request(app)
      .post(`/api/v1/admin/moderation-cases/${grpCaseId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        decision: 'STANDARDIZED',
        standard: { type: 'FOOD', id: SEED_IDS.foods.tomato }
      })
      .expect(422);

    const grpApprove = await request(app)
      .post(`/api/v1/admin/moderation-cases/${grpCaseId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, decision: 'APPROVED' })
      .expect(200);
    expect(grpApprove.body.status).toBe('APPROVED');

    // 6. RECIPE_VERSION (private PERSONAL recipe): APPROVED & STANDARDIZED never publish to CURATED
    const privRecipeId = randomUUID();
    const privVersionId = randomUUID();
    await pool.query(
      `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, status, created_at, version_no)
       VALUES ($1, $2, $3, 'PERSONAL', 'ACTIVE', '2026-11-20T03:00:00Z', 1)`,
      [privRecipeId, userSession.personalScopeId, userSession.accountId]
    );
    await pool.query(
      `INSERT INTO recipe_version (recipe_version_id, recipe_id, revision_no, title, base_servings, safety_reviewed, created_at)
       VALUES ($1, $2, 1, 'Món riêng nhà tôi', 2, FALSE, '2026-11-20T03:00:00Z')`,
      [privVersionId, privRecipeId]
    );
    await pool.query(
      `INSERT INTO recipe_ingredient (recipe_version_id, ingredient_no, food_id, quantity, conversion_id)
       VALUES ($1, 1, $2, 200, $3)`,
      [privVersionId, SEED_IDS.foods.tomato, SEED_IDS.conversions.gToG]
    );
    await pool.query(
      `INSERT INTO recipe_step (recipe_version_id, step_no, instruction)
       VALUES ($1, 1, 'Nấu chín.')`,
      [privVersionId]
    );

    const recCaseApproveId = randomUUID();
    await pool.query(
      `INSERT INTO moderation_case (
         case_id, submitted_by, scope_id, target_type, target_id, target_version,
         raw_value, status, created_at, version_no
       ) VALUES ($1, $2, $3, 'RECIPE_VERSION', $4, 1, 'Món riêng nhà tôi', 'PENDING', '2026-11-20T03:05:00Z', 1)`,
      [recCaseApproveId, userSession.accountId, userSession.personalScopeId, privVersionId]
    );

    await request(app)
      .post(`/api/v1/admin/moderation-cases/${recCaseApproveId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, decision: 'APPROVED' })
      .expect(200);

    const recAfterApprove = await pool.query<{ origin: string; owner_scope_id: string }>(
      `SELECT origin, owner_scope_id FROM recipe WHERE recipe_id = $1`,
      [privRecipeId]
    );
    expect(recAfterApprove.rows[0]).toEqual({
      origin: 'PERSONAL',
      owner_scope_id: userSession.personalScopeId
    });

    // STANDARDIZED on private recipe creates revision 2 on SAME private recipe (still PERSONAL!)
    const recCaseStdId = randomUUID();
    await pool.query(
      `INSERT INTO moderation_case (
         case_id, submitted_by, scope_id, target_type, target_id, target_version,
         raw_value, status, created_at, version_no
       ) VALUES ($1, $2, $3, 'RECIPE_VERSION', $4, 1, 'Món riêng nhà tôi', 'PENDING', '2026-11-20T03:06:00Z', 1)`,
      [recCaseStdId, userSession.accountId, userSession.personalScopeId, privVersionId]
    );

    await request(app)
      .post(`/api/v1/admin/moderation-cases/${recCaseStdId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        decision: 'STANDARDIZED',
        standard: { type: 'DIETARY_RULE', id: SEED_IDS.rules.dietVegetarian }
      })
      .expect(200);

    const recAfterStd = await pool.query<{ origin: string; owner_scope_id: string; version_no: number }>(
      `SELECT origin, owner_scope_id, version_no FROM recipe WHERE recipe_id = $1`,
      [privRecipeId]
    );
    expect(recAfterStd.rows[0]).toEqual({
      origin: 'PERSONAL',
      owner_scope_id: userSession.personalScopeId,
      version_no: 2
    });
    const revCount = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM recipe_version WHERE recipe_id = $1`,
      [privRecipeId]
    );
    expect(revCount.rows[0]?.cnt).toBe(2);
  });

  it('DB-T18 rollback: audit failure during M03 rolls back both target standardization and moderation_case', async () => {
    // Create a fresh unpurchased item & PENDING case
    const listRes = await request(app)
      .post(`/api/v1/scopes/${userSession.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userSession.cookie)
      .set('X-CSRF-Token', userSession.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Rollback test',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        items: [
          {
            foodId: null,
            enteredName: 'Cà chua rollback',
            quantity: '250',
            conversionId: SEED_IDS.conversions.gToG
          }
        ]
      })
      .expect(201);
    const rbListDetail = await request(app)
      .get(`/api/v1/scopes/${userSession.personalScopeId}/shopping-lists/${listRes.body.listId as string}`)
      .set('Cookie', userSession.cookie)
      .expect(200);
    const itemId = rbListDetail.body.items[0].itemId as string;
    const caseId = randomUUID();
    await pool.query(
      `INSERT INTO moderation_case (
         case_id, submitted_by, scope_id, target_type, target_id, target_version,
         raw_value, status, created_at, version_no
       ) VALUES ($1, $2, $3, 'SHOPPING_ITEM', $4, 1, 'Cà chua rollback', 'PENDING', '2026-11-20T03:07:00Z', 1)`,
      [caseId, userSession.accountId, userSession.personalScopeId, itemId]
    );

    const config = loadConfig({
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    const failingAuditContainer = createContainer(config, {
      pool,
      clock,
      auditPort: {
        async append() {
          throw AppError.serviceUnavailable('AUDIT_FAILED', 'Simulated audit failure');
        }
      }
    });
    const failingApp = createApp(failingAuditContainer);

    await request(failingApp)
      .post(`/api/v1/admin/moderation-cases/${caseId}/decision`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        decision: 'STANDARDIZED',
        standard: { type: 'FOOD', id: SEED_IDS.foods.tomato }
      })
      .expect(503);

    await failingAuditContainer.close();

    // Both shopping_item.food_id (still NULL) and moderation_case (still PENDING v1) rolled back
    const itemRow = await pool.query<{ food_id: string | null; version_no: number }>(
      `SELECT food_id, version_no FROM shopping_item WHERE item_id = $1`,
      [itemId]
    );
    expect(itemRow.rows[0]).toEqual({ food_id: null, version_no: 1 });

    const caseRow = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM moderation_case WHERE case_id = $1`,
      [caseId]
    );
    expect(caseRow.rows[0]).toEqual({ status: 'PENDING', version_no: 1 });
  });

  it('DB-T19: O01–O03 dashboard EMPTY/AVAILABLE/MISSING, read-only O02, note-only version+1, evidence required, and audit rollback', async () => {
    // 1. O01 period validation (>31 days or from >= to -> 422)
    await request(app)
      .get('/api/v1/admin/monitoring/dashboard?from=2026-11-21T00:00:00Z&to=2026-11-20T00:00:00Z')
      .set('Cookie', adminCookie)
      .expect(422);

    await request(app)
      .get('/api/v1/admin/monitoring/dashboard?from=2026-10-01T00:00:00Z&to=2026-11-20T00:00:00Z')
      .set('Cookie', adminCookie)
      .expect(422);

    // 2. O01 empty future window -> EMPTY with null values (never fake 0%)
    const emptyRes = await request(app)
      .get('/api/v1/admin/monitoring/dashboard?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(emptyRes.body.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'API_P95', value: null, status: 'EMPTY' }),
        expect.objectContaining({ code: 'API_ERROR_RATE', value: null, status: 'EMPTY' })
      ])
    );
    expect(emptyRes.body.ai.status).toBe('EMPTY');
    expect(emptyRes.body.ai.rate).toBeNull();
    expect(emptyRes.body.reminder.status).toBe('EMPTY');

    // 3. Verify operation-sample middleware recorded sanitized OPERATION_SAMPLE rows (no UUIDs/query strings)
    const sampleRows = await pool.query<{ operation_code: string }>(
      `SELECT operation_code FROM operation_sample`
    );
    expect(sampleRows.rows.length).toBeGreaterThan(0);
    for (const row of sampleRows.rows) {
      expect(row.operation_code).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
      expect(row.operation_code).not.toContain('?');
    }

    // 4. O01 with available samples in window [2026-11-20T00:00:00Z, 2026-11-21T00:00:00Z)
    const availRes = await request(app)
      .get('/api/v1/admin/monitoring/dashboard?from=2026-11-20T00:00:00Z&to=2026-11-21T00:00:00Z')
      .set('Cookie', adminCookie)
      .expect(200);
    const p95Metric = (availRes.body.metrics as Array<{ code: string; status: string; value: string | null }>).find(
      (m) => m.code === 'API_P95'
    );
    expect(p95Metric?.status).toBe('AVAILABLE');
    expect(p95Metric?.value).not.toBeNull();

    // 5. Source isolation: failing AI & sample readers -> MISSING/null (never fake 0), while other sources still return 200
    const config = loadConfig({
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    const partialOutageContainer = createContainer(config, {
      pool,
      clock,
      aiUsageReader: {
        async fallbackStats() {
          throw new Error('AI metrics table unreachable');
        }
      },
      monitoringRepo: {
        readSamples: async () => ({
          status: 'MISSING',
          samples: [],
          lastCollectedAt: '2026-11-19T12:00:00.000Z'
        }),
        findAlerts: (filter, page) => container.monitoringRepo.findAlerts(filter, page),
        getAlertDetail: (id, tx) => container.monitoringRepo.getAlertDetail(id, tx),
        lockAlert: (tx, id) => container.monitoringRepo.lockAlert(tx, id),
        updateStatus: (tx, id, st, v) => container.monitoringRepo.updateStatus(tx, id, st, v),
        insertAction: (tx, a) => container.monitoringRepo.insertAction(tx, a)
      }
    });
    const partialApp = createApp(partialOutageContainer);
    const partialRes = await request(partialApp)
      .get('/api/v1/admin/monitoring/dashboard?from=2026-11-20T00:00:00Z&to=2026-11-21T00:00:00Z')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(partialRes.body.ai).toEqual({
      status: 'MISSING',
      requests: null,
      fallbackRequests: null,
      rate: null,
      lastCollectedAt: null
    });
    expect(partialRes.body.metrics[0]).toMatchObject({
      code: 'API_P95',
      value: null,
      status: 'MISSING',
      lastCollectedAt: '2026-11-19T12:00:00.000Z'
    });
    expect(partialRes.body.reminder.status).not.toBe('MISSING');
    await partialOutageContainer.close();

    // 6. Total source failure -> 503 MONITORING_UNAVAILABLE
    const totalOutageContainer = createContainer(config, {
      pool,
      clock,
      aiUsageReader: {
        async fallbackStats() {
          throw new Error('down');
        }
      },
      reminderRunReader: {
        async readRuns() {
          throw new Error('down');
        }
      },
      monitoringRepo: {
        readSamples: async () => {
          throw new Error('down');
        },
        findAlerts: async () => {
          throw new Error('down');
        },
        getAlertDetail: async () => null,
        lockAlert: async () => null,
        updateStatus: async () => false,
        insertAction: async () => randomUUID()
      }
    });
    const totalOutageApp = createApp(totalOutageContainer);
    const outageRes = await request(totalOutageApp)
      .get('/api/v1/admin/monitoring/dashboard?from=2026-11-20T00:00:00Z&to=2026-11-21T00:00:00Z')
      .set('Cookie', adminCookie)
      .expect(503);
    expect(outageRes.body.code).toBe('MONITORING_UNAVAILABLE');
    await totalOutageContainer.close();

    // 7. O02 & O03 Alert lifecycle
    const alertId = randomUUID();
    const runId = randomUUID();
    const alertCorr = 'corr-t28-reminder-partial';
    await pool.query(
      `INSERT INTO reminder_run (
         run_id, trigger_type, business_date, status, started_at, finished_at,
         scanned_count, notified_count, failed_count, correlation_id
       ) VALUES ($1, 'SCHEDULED', '2026-11-20', 'PARTIAL', '2026-11-20T01:00:00Z', '2026-11-20T01:01:00Z', 5, 4, 1, $2)`,
      [runId, alertCorr]
    );
    await pool.query(
      `INSERT INTO system_alert (
         alert_id, subsystem, severity, summary, status, correlation_id, occurred_at, version_no
       ) VALUES ($1, 'REMINDER', 'WARNING', 'Một lượt nhắc chưa xử lý hết', 'OPEN', $2, '2026-11-20T01:01:00Z', 1)`,
      [alertId, alertCorr]
    );

    // O02: read-only, returns safe affected projection, does NOT change status/version
    const o02Res = await request(app)
      .get(`/api/v1/admin/monitoring/alerts/${alertId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(o02Res.body.alert).toMatchObject({
      alertId,
      status: 'OPEN',
      version: 1
    });
    expect(o02Res.body.affected).toEqual({
      runId,
      lotCount: 1,
      retryStatus: 'PARTIAL'
    });

    // O03: note-only (newStatus: null) keeps OPEN and bumps version 1 -> 2
    const noteRes = await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${alertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        note: 'Đã đối chiếu lượt chạy, tiếp tục theo dõi.',
        newStatus: null
      })
      .expect(200);
    expect(noteRes.body.alert.status).toBe('OPEN');
    expect(noteRes.body.alert.version).toBe(2);
    expect(noteRes.body.actions).toHaveLength(1);

    // O03: RESOLVED without verificationEvidence -> 422 EVIDENCE_REQUIRED
    const noEvRes = await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${alertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        note: 'Đóng cảnh báo',
        newStatus: 'RESOLVED'
      })
      .expect(422);
    expect(noEvRes.body.code).toBe('EVIDENCE_REQUIRED');

    // O03: secret-like verificationEvidence rejected (422)
    await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${alertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        note: 'Đóng cảnh báo',
        newStatus: 'RESOLVED',
        verificationEvidence: 'Bearer eyJhbGciOiJIUzI1NiJ9.secret'
      })
      .expect(422);

    // O03: ACKNOWLEDGED from OPEN (v2 -> v3)
    const ackRes = await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${alertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        note: 'Đã tiếp nhận xử lý.',
        newStatus: 'ACKNOWLEDGED'
      })
      .expect(200);
    expect(ackRes.body.alert.status).toBe('ACKNOWLEDGED');
    expect(ackRes.body.alert.version).toBe(3);

    // O03: stale expectedVersion (2 vs 3) -> 409 VERSION_CONFLICT
    const staleAlertRes = await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${alertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        note: 'Tab cũ',
        newStatus: null
      })
      .expect(409);
    expect(staleAlertRes.body.code).toBe('VERSION_CONFLICT');

    // O03: RESOLVED with valid verificationEvidence (v3 -> v4)
    const resolveRes = await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${alertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 3,
        note: 'Lượt chạy kế tiếp đã SUCCEEDED 5/5.',
        newStatus: 'RESOLVED',
        verificationEvidence: 'Run #2 lúc 08:10 SUCCEEDED 5/5, pendingTaskCount=0.'
      })
      .expect(200);
    expect(resolveRes.body.alert.status).toBe('RESOLVED');
    expect(resolveRes.body.alert.version).toBe(4);

    // O03: post-resolution note-only allowed (v4 -> v5, stays RESOLVED, never reopens)
    const postNoteRes = await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${alertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 4,
        note: 'Ghi chú hậu kiểm sau 24h ổn định.',
        newStatus: null
      })
      .expect(200);
    expect(postNoteRes.body.alert.status).toBe('RESOLVED');
    expect(postNoteRes.body.alert.version).toBe(5);

    // 8. DB-T19 rollback: audit failure rolls back alert status/version AND alert_action
    const rollbackAlertId = randomUUID();
    await pool.query(
      `INSERT INTO system_alert (
         alert_id, subsystem, severity, summary, status, correlation_id, occurred_at, version_no
       ) VALUES ($1, 'AI', 'ERROR', 'AI fallback spike', 'OPEN', 'corr-t28-rb', '2026-11-20T02:00:00Z', 1)`,
      [rollbackAlertId]
    );

    const failingAuditContainer = createContainer(config, {
      pool,
      clock,
      auditPort: {
        async append() {
          throw AppError.serviceUnavailable('AUDIT_FAILED', 'Simulated audit failure');
        }
      }
    });
    const failingAuditApp = createApp(failingAuditContainer);

    await request(failingAuditApp)
      .post(`/api/v1/admin/monitoring/alerts/${rollbackAlertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        note: 'Thử ACK khi audit lỗi',
        newStatus: 'ACKNOWLEDGED'
      })
      .expect(503);

    await failingAuditContainer.close();

    const alertAfterRb = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM system_alert WHERE alert_id = $1`,
      [rollbackAlertId]
    );
    expect(alertAfterRb.rows[0]).toEqual({ status: 'OPEN', version_no: 1 });

    const actionsAfterRb = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM alert_action WHERE alert_id = $1`,
      [rollbackAlertId]
    );
    expect(actionsAfterRb.rows[0]?.cnt).toBe(0);

    // Sanity check audit events were recorded for admin actions
    const auditCount = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM audit_event
       WHERE actor_id = $1
         AND action_code IN ('MODERATION_CASE_DECIDED', 'SYSTEM_ALERT_ACTION_RECORDED')`,
      [adminAccountId]
    );
    expect(auditCount.rows[0]?.cnt).toBeGreaterThanOrEqual(8);
  });
});
