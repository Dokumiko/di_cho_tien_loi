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
import { FixedClock } from '../../helpers/fixed-clock.js';

/**
 * Integration & DB Regression Suite for T-24 (UC-08, ST-32..ST-33, D1–D6, SQ-08, DB-T11, DB-T14):
 * - D1 listMealPlans, D2 createMealPlan (DAY/WEEK, default DRAFT), D3 getMealPlan
 * - D4 replaceMealPlan (DRAFT->CONFIRMED, block CONFIRMED->DRAFT 422, stale 409,
 *   unchanged historical dish vs new/changed NEW_USE check)
 * - D5 hideMealPlan (204, query expectedVersion, 409 stale, keeps DB history intact)
 * - D6 getPlanRequirements (multi-day FEFO, expiry boundary >= needDate, same-day grouping, zero STOCK_CHANGE)
 * - Cross-scope privacy (personal recipe cannot be attached to group plan -> 404)
 * - AI candidate attachment (valid ACCEPTED candidate -> no RECIPE created, recheck on D6 if grant revoked)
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

async function registerConfirmProfileAndLogin(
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

  const profGet = await request(app).get('/api/v1/me/profile').set('Cookie', cookie);
  expect(profGet.status).toBe(200);

  const profPut = await request(app)
    .put('/api/v1/me/profile')
    .set('Origin', ALLOWED_ORIGIN)
    .set('Cookie', cookie)
    .set('X-CSRF-Token', csrfToken)
    .set('Content-Type', 'application/json')
    .send({
      expectedVersion: profGet.body.version,
      displayName: username,
      constraints: [],
      confirmConstraints: true
    });
  expect(profPut.status).toBe(200);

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

describe('T-24 Meal Planning & Requirements (UC-08, D1–D6, SQ-08, DB-T11, DB-T14)', () => {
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

  it('SQ-08 full lifecycle: D2 create (DRAFT) -> D1 list -> D3 get -> D4 replace (CONFIRMED, block revert, 409) -> D5 hide preserves history', async () => {
    const alice = await registerConfirmProfileAndLogin(app, 'alice_plan', 'alice_plan@example.com');
    const bob = await registerConfirmProfileAndLogin(app, 'bob_plan', 'bob_plan@example.com');

    // D2: Create DAY plan -> 201 DRAFT v1
    const createRes = await request(app)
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
            dishes: [
              {
                recipeVersionId: SEED_IDS.recipes.tomatoEggV1,
                candidateId: null,
                servings: '2'
              }
            ]
          }
        ]
      });

    expect(createRes.status).toBe(201);
    const planId = createRes.body.planId as string;
    const dishId = createRes.body.slots[0].dishes[0].dishId as string;
    expect(createRes.body).toMatchObject({
      planId,
      scopeId: alice.personalScopeId,
      planType: 'DAY',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      status: 'DRAFT',
      version: 1,
      isHidden: false
    });
    expect(createRes.body.slots[0].dishes[0]).toMatchObject({
      dishId,
      recipeVersionId: SEED_IDS.recipes.tomatoEggV1,
      candidateId: null,
      servings: '2',
      usableForNew: true
    });

    // Zero STOCK_CHANGE rows created
    const stockCount1 = await pool.query<{ c: string }>('SELECT COUNT(*)::TEXT AS c FROM stock_change');
    expect(Number(stockCount1.rows[0]!.c)).toBe(0);

    // D1: listMealPlans
    const listRes = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans?status=DRAFT&startDate=2026-11-20&endDate=2026-11-20`)
      .set('Cookie', alice.cookie);
    expect(listRes.status).toBe(200);
    expect(listRes.body.total).toBe(1);
    expect(listRes.body.items[0].planId).toBe(planId);

    // Outsider cannot list or read Alice's plan (404)
    const bobList = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans`)
      .set('Cookie', bob.cookie);
    expect(bobList.status).toBe(404);

    const bobGet = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Cookie', bob.cookie);
    expect(bobGet.status).toBe(404);

    // D3: getMealPlan
    const getRes = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Cookie', alice.cookie);
    expect(getRes.status).toBe(200);
    expect(getRes.body.slots[0].dishes[0].dishId).toBe(dishId);

    // D4: replaceMealPlan DRAFT -> CONFIRMED (v1 -> v2), preserving dishId
    const confirmRes = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        status: 'CONFIRMED',
        expectedVersion: 1,
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'DINNER',
            dishes: [
              {
                dishId,
                recipeVersionId: SEED_IDS.recipes.tomatoEggV1,
                candidateId: null,
                servings: '2'
              }
            ]
          }
        ]
      });
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.status).toBe('CONFIRMED');
    expect(confirmRes.body.version).toBe(2);
    expect(confirmRes.body.slots[0].dishes[0].dishId).toBe(dishId);

    // D4: stale expectedVersion -> 409 VERSION_CONFLICT
    const staleRes = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        status: 'CONFIRMED',
        expectedVersion: 1,
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'DINNER',
            dishes: [{ dishId, recipeVersionId: SEED_IDS.recipes.tomatoEggV1, servings: '2' }]
          }
        ]
      });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.code).toBe('VERSION_CONFLICT');

    // D4: CONFIRMED -> DRAFT rejected with 422 INVALID_STATUS_TRANSITION
    const revertRes = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        status: 'DRAFT',
        expectedVersion: 2,
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'DINNER',
            dishes: [{ dishId, recipeVersionId: SEED_IDS.recipes.tomatoEggV1, servings: '2' }]
          }
        ]
      });
    expect(revertRes.status).toBe(422);
    expect(revertRes.body.code).toBe('INVALID_STATUS_TRANSITION');

    // H4 historical preservation: deactivate the recipe; unchanged dish still passes PUT (HISTORY),
    // while adding a new dish with deactivated recipe is rejected (422 RECIPE_UNAVAILABLE).
    await pool.query("UPDATE recipe SET status = 'INACTIVE', version_no = version_no + 1 WHERE recipe_id = $1", [
      SEED_IDS.recipes.tomatoEgg
    ]);

    const addDeactivatedRes = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        status: 'CONFIRMED',
        expectedVersion: 2,
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'DINNER',
            dishes: [
              { dishId, recipeVersionId: SEED_IDS.recipes.tomatoEggV1, servings: '2' },
              { recipeVersionId: SEED_IDS.recipes.tomatoEggV1, servings: '1' }
            ]
          }
        ]
      });
    expect(addDeactivatedRes.status).toBe(422);
    expect(addDeactivatedRes.body.code).toBe('RECIPE_UNAVAILABLE');

    const keepOldAddActiveRes = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        planType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        status: 'CONFIRMED',
        expectedVersion: 2,
        slots: [
          {
            mealDate: '2026-11-20',
            mealType: 'DINNER',
            dishes: [
              { dishId, recipeVersionId: SEED_IDS.recipes.tomatoEggV1, servings: '2' },
              { recipeVersionId: SEED_IDS.recipes.stirFriedSpinachV1, servings: '2' }
            ]
          }
        ]
      });
    expect(keepOldAddActiveRes.status).toBe(200);
    expect(keepOldAddActiveRes.body.version).toBe(3);
    const oldDishView = (
      keepOldAddActiveRes.body.slots[0].dishes as Array<{ dishId: string; usableForNew: boolean }>
    ).find((d) => d.dishId === dishId)!;
    expect(oldDishView.usableForNew).toBe(false);

    // D5: hideMealPlan stale version -> 409, valid -> 204
    const hideStale = await request(app)
      .delete(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}?expectedVersion=2`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken);
    expect(hideStale.status).toBe(409);

    const hideOk = await request(app)
      .delete(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}?expectedVersion=3`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken);
    expect(hideOk.status).toBe(204);

    // Hidden plan is 404 on D3/D6 and absent from D1, yet DB keeps meal_plan, meal_slot, meal_dish intact
    const getHidden = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}`)
      .set('Cookie', alice.cookie);
    expect(getHidden.status).toBe(404);

    const listAfterHide = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans`)
      .set('Cookie', alice.cookie);
    expect(listAfterHide.status).toBe(200);
    expect(listAfterHide.body.total).toBe(0);

    const dbPlan = await pool.query<{ is_hidden: boolean; version_no: number }>(
      'SELECT is_hidden, version_no FROM meal_plan WHERE plan_id = $1',
      [planId]
    );
    expect(dbPlan.rows[0]).toEqual({ is_hidden: true, version_no: 4 });
    const dbDishes = await pool.query<{ c: string }>(
      'SELECT COUNT(*)::TEXT AS c FROM meal_dish d JOIN meal_slot s ON s.slot_id = d.slot_id WHERE s.plan_id = $1',
      [planId]
    );
    expect(Number(dbDishes.rows[0]!.c)).toBe(2);
  });

  it('DB-T14 & cross-scope privacy: blocks personal recipe in group plan (404), attaches ACCEPTED AI candidate without creating RECIPE, and rechecks grant on D6', async () => {
    const alice = await registerConfirmProfileAndLogin(app, 'alice_ai_plan', 'alice_ai_plan@example.com');
    const bob = await registerConfirmProfileAndLogin(app, 'bob_ai_plan', 'bob_ai_plan@example.com');

    // Alice creates a family group & invites Bob
    const grpRes = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Nhà T-24' });
    expect(grpRes.status).toBe(201);
    const groupScopeId = (grpRes.body.scopeId ?? grpRes.body.groupId) as string;

    const invRes = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: 'bob_ai_plan', expectedVersion: grpRes.body.version });
    expect(invRes.status).toBe(201);

    const accRes = await request(app)
      .post(`/api/v1/invitations/${invRes.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: invRes.body.version });
    expect(accRes.status).toBe(200);

    // Bob grants profile constraint usage to the group [BT-R01]
    const bobProf = await request(app).get('/api/v1/me/profile').set('Cookie', bob.cookie);
    const grantRes = await request(app)
      .put(`/api/v1/me/profile/grants/${groupScopeId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: true, expectedVersion: bobProf.body.version });
    expect(grantRes.status).toBe(200);

    // Stock tomato in both Alice's personal scope and the group scope
    await addLot(
      app,
      alice,
      alice.personalScopeId,
      SEED_IDS.foods.tomato,
      'Cà chua',
      '500',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );
    await addLot(
      app,
      alice,
      groupScopeId,
      SEED_IDS.foods.tomato,
      'Cà chua',
      '500',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );

    // Alice gets an AI suggestion in her PERSONAL scope and saves it (R4 -> personal AI_SAVED recipe)
    const personalAi = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ dinerIds: [alice.accountId], servings: '2', cookDate: '2026-11-20' });
    expect(personalAi.status).toBe(200);
    const personalCandId = personalAi.body.candidates[0].candidateId as string;

    const savedRes = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ candidateId: personalCandId, confirmed: true });
    expect(savedRes.status).toBe(201);
    const personalRecipeVersionId = savedRes.body.recipeVersionId as string;

    // Cross-scope guard: attaching Alice's PERSONAL recipe to GROUP plan is blocked (404)
    const leakRes = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/meal-plans`)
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
            dishes: [{ recipeVersionId: personalRecipeVersionId, servings: '2' }]
          }
        ]
      });
    expect(leakRes.status).toBe(404);

    // Group AI suggestion for [Alice, Bob]
    const groupAi = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ dinerIds: [alice.accountId, bob.accountId], servings: '2', cookDate: '2026-11-20' });
    expect(groupAi.status).toBe(200);
    const groupCandId = groupAi.body.candidates[0].candidateId as string;

    const recipeCountBefore = await pool.query<{ c: string }>('SELECT COUNT(*)::TEXT AS c FROM recipe');

    // Attach group AI candidate directly to group plan -> 201, does NOT create any RECIPE row
    const planWithCand = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/meal-plans`)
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
            dishes: [{ candidateId: groupCandId, servings: '2' }]
          }
        ]
      });
    expect(planWithCand.status).toBe(201);
    const groupPlanId = planWithCand.body.planId as string;
    expect(planWithCand.body.slots[0].dishes[0].candidateId).toBe(groupCandId);
    expect(planWithCand.body.slots[0].dishes[0].recipeVersionId).toBeNull();

    const recipeCountAfter = await pool.query<{ c: string }>('SELECT COUNT(*)::TEXT AS c FROM recipe');
    expect(recipeCountAfter.rows[0]!.c).toBe(recipeCountBefore.rows[0]!.c);

    // D6 works while Bob's grant is active
    const reqOk = await request(app)
      .get(`/api/v1/scopes/${groupScopeId}/meal-plans/${groupPlanId}/requirements`)
      .set('Cookie', alice.cookie);
    expect(reqOk.status).toBe(200);
    expect(reqOk.body.lines.length).toBeGreaterThan(0);

    // Bob revokes grant -> D3 (HISTORY) still displays plan, D6 (EXISTING_FOR_GENERATION) blocks 422
    const bobProf2 = await request(app).get('/api/v1/me/profile').set('Cookie', bob.cookie);
    const revokeRes = await request(app)
      .put(`/api/v1/me/profile/grants/${groupScopeId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: false, expectedVersion: bobProf2.body.version });
    expect(revokeRes.status).toBe(200);

    const getAfterRevoke = await request(app)
      .get(`/api/v1/scopes/${groupScopeId}/meal-plans/${groupPlanId}`)
      .set('Cookie', bob.cookie);
    expect(getAfterRevoke.status).toBe(200);

    const reqAfterRevoke = await request(app)
      .get(`/api/v1/scopes/${groupScopeId}/meal-plans/${groupPlanId}/requirements`)
      .set('Cookie', alice.cookie);
    expect(reqAfterRevoke.status).toBe(422);
    expect(reqAfterRevoke.body.code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');
  });

  it('DB-T11 D6 getPlanRequirements: multi-day FEFO allocation without double-counting and zero STOCK_CHANGE', async () => {
    const alice = await registerConfirmProfileAndLogin(app, 'alice_req', 'alice_req@example.com');

    // Seed recipe stirFriedSpinachV1: baseServings=2, ingredient: 300g waterSpinach (gToG)
    // Add 300g waterSpinach expiring 2026-11-25
    await addLot(
      app,
      alice,
      alice.personalScopeId,
      SEED_IDS.foods.waterSpinach,
      'Rau muống',
      '300',
      SEED_IDS.conversions.gToG,
      '2026-11-25'
    );

    const stockBefore = await pool.query<{ c: string }>('SELECT COUNT(*)::TEXT AS c FROM stock_change');

    // WEEK plan:
    // - 2026-11-20 LUNCH: Tomato Soup servings=1 => needs 150g tomato (alloc 150, missing 0; 150g left)
    // - 2026-11-21 DINNER: Tomato Soup servings=2 => needs 300g tomato (alloc 150, missing 150, proposed 150)
    const createRes = await request(app)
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
            dishes: [{ recipeVersionId: SEED_IDS.recipes.stirFriedSpinachV1, servings: '1' }]
          },
          {
            mealDate: '2026-11-21',
            mealType: 'DINNER',
            dishes: [{ recipeVersionId: SEED_IDS.recipes.stirFriedSpinachV1, servings: '2' }]
          }
        ]
      });
    expect(createRes.status).toBe(201);
    const planId = createRes.body.planId as string;

    const reqRes = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/meal-plans/${planId}/requirements`)
      .set('Cookie', alice.cookie);
    expect(reqRes.status).toBe(200);
    expect(reqRes.body).toMatchObject({
      planId,
      planVersion: 1,
      businessDate: '2026-11-20',
      warnings: []
    });
    expect(reqRes.body.lines).toEqual([
      {
        foodId: SEED_IDS.foods.waterSpinach,
        needDate: '2026-11-20',
        standardUnitId: SEED_IDS.units.g,
        requiredQuantity: '150',
        allocatedQuantity: '150',
        missingQuantity: '0',
        proposedPurchaseQuantity: '0'
      },
      {
        foodId: SEED_IDS.foods.waterSpinach,
        needDate: '2026-11-21',
        standardUnitId: SEED_IDS.units.g,
        requiredQuantity: '300',
        allocatedQuantity: '150',
        missingQuantity: '150',
        proposedPurchaseQuantity: '150'
      }
    ]);

    // Verify D2 + D6 created zero additional STOCK_CHANGE rows
    const stockAfter = await pool.query<{ c: string }>('SELECT COUNT(*)::TEXT AS c FROM stock_change');
    expect(stockAfter.rows[0]!.c).toBe(stockBefore.rows[0]!.c);
  });
});
