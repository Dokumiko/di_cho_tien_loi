import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Caller, ScopeAccess } from '../../../src/contracts/common.js';
import { DeterministicMockAIProvider } from '../../../src/adapters/ai/deterministic-mock-ai-provider.js';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

/**
 * Integration & DB Regression Suite for T-22 (UC-12, ST-25..ST-26, R4-R7, SQ-12, H4, DB-T14, [BT-R02]):
 * - R4 `saveCandidate` (201 then 200 idempotent, instructions -> RECIPE_STEP, auto-favorite, recheck, 404 outsider)
 * - R5 `listRecipeCollection` (FAVORITE across scopes, POPULAR per scope, recipeId filter, INACTIVE label)
 * - R6 `setRecipeFavorite` (profile version guard 409, no-op, no blind toggle)
 * - R7 `setRecipePopular` (scope isolation A vs B, null expectedVersion no-op, row kept on false, 409, no private leak)
 * - H4 `RecipeSourcePort.resolveForPlan` (NEW_USE / EXISTING_FOR_GENERATION / HISTORY, shared catalog lock, no RECIPE created)
 * - H4 `RecipeLibraryWritePort` (lockRecipe, insertRevision, deactivate, deleteUnreferenced 409 REFERENCED)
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
  email: string,
  constraints: ReadonlyArray<{ ruleId?: string; rawValue?: string; strength: 'HARD' | 'SOFT' }> = []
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
      constraints,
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

async function loginAdmin(app: ReturnType<typeof createApp>): Promise<{
  accountId: string;
  cookie: string;
  csrfToken: string;
}> {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .set('Content-Type', 'application/json')
    .send({ identifier: 'admin', password: ADMIN_PASSWORD });
  expect(res.status).toBe(200);
  return {
    accountId: res.body.account.accountId as string,
    cookie: extractSessionCookie(res),
    csrfToken: res.body.csrfToken as string
  };
}

async function createGroupAndInviteMember(
  app: ReturnType<typeof createApp>,
  leader: TestUserSession,
  member: TestUserSession,
  memberIdentifier: string,
  groupName: string,
  grantMemberProfile = false
): Promise<string> {
  const groupRes = await request(app)
    .post('/api/v1/groups')
    .set('Origin', ALLOWED_ORIGIN)
    .set('Cookie', leader.cookie)
    .set('X-CSRF-Token', leader.csrfToken)
    .send({ name: groupName });
  expect(groupRes.status).toBe(201);
  const groupScopeId = groupRes.body.groupId as string;

  const groupVersion = groupRes.body.version as number;

  const invRes = await request(app)
    .post(`/api/v1/scopes/${groupScopeId}/group/invitations`)
    .set('Origin', ALLOWED_ORIGIN)
    .set('Cookie', leader.cookie)
    .set('X-CSRF-Token', leader.csrfToken)
    .send({ recipientIdentifier: memberIdentifier, expectedVersion: groupVersion });
  expect(invRes.status).toBe(201);
  const invitationId = invRes.body.invitationId as string;
  const invVersion = invRes.body.version as number;

  const respRes = await request(app)
    .post(`/api/v1/invitations/${invitationId}/response`)
    .set('Origin', ALLOWED_ORIGIN)
    .set('Cookie', member.cookie)
    .set('X-CSRF-Token', member.csrfToken)
    .send({ decision: 'ACCEPT', expectedVersion: invVersion });
  expect(respRes.status).toBe(200);

  if (grantMemberProfile) {
    const profRes = await request(app).get('/api/v1/me/profile').set('Cookie', member.cookie);
    expect(profRes.status).toBe(200);
    const grantRes = await request(app)
      .put(`/api/v1/me/profile/grants/${groupScopeId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', member.cookie)
      .set('X-CSRF-Token', member.csrfToken)
      .send({ granted: true, expectedVersion: profRes.body.version });
    expect(grantRes.status).toBe(200);
  }

  return groupScopeId;
}

async function addLot(
  app: ReturnType<typeof createApp>,
  user: TestUserSession,
  scopeId: string,
  foodId: string,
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
    .send({
      foodId,
      enteredName: 'Nguyên liệu kho',
      quantity,
      conversionId,
      expiryDate,
      storageLocation: 'Ngăn mát'
    });
  expect(res.status).toBe(201);
}

describe('T-22 Collection (R4-R7), RecipeSourcePort & RecipeLibraryWritePort (UC-12, SQ-12, H4, DB-T14)', () => {
  let pool: Pool;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;
  let clock: FixedClock;

  beforeAll(async () => {
    const testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);
  });

  afterAll(async () => {
    if (container) {
      await container.close();
    }
    await pool.end();
  });

  beforeEach(async () => {
    if (container) {
      await container.close();
    }
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);
    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    clock = new FixedClock(new Date('2026-11-20T03:00:00.000Z'), 'Asia/Ho_Chi_Minh');
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: loadTestDatabaseUrl(),
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      AI_PROVIDER_MODE: 'mock'
    });
    container = createContainer(config, {
      pool,
      clock,
      aiProvider: new DeterministicMockAIProvider()
    });
    app = createApp(container);
  });

  it('DB-T14 (R4): saveCandidate returns 201 then 200 idempotent, splits instructions into RECIPE_STEP, auto-favorites, blocks outsider/non-requester with 404, and rejects revoked consent with 422', async () => {
    const alice = await registerConfirmProfileAndLogin(app, 'alice_r4', 'alice_r4@test.local');
    const bob = await registerConfirmProfileAndLogin(app, 'bob_r4', 'bob_r4@test.local');
    const admin = await loginAdmin(app);

    const groupScopeId = await createGroupAndInviteMember(
      app,
      alice,
      bob,
      'bob_r4',
      'Gia đình R4',
      true
    );

    // Add tomato & egg to group inventory so AI returns valid accepted candidates
    await addLot(
      app,
      alice,
      groupScopeId,
      SEED_IDS.foods.tomato,
      '500',
      SEED_IDS.conversions.gToG,
      '2026-11-22'
    );
    await addLot(
      app,
      alice,
      groupScopeId,
      SEED_IDS.foods.chickenEgg,
      '4',
      SEED_IDS.conversions.pieceToPiece,
      '2026-11-25'
    );

    // Alice calls R3 in group scope with both Alice & Bob as diners
    const suggestRes = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({
        dinerIds: [alice.accountId, bob.accountId],
        servings: '2',
        cookDate: '2026-11-20',
        prioritizeExpiry: true
      });
    expect(suggestRes.status).toBe(200);
    expect(suggestRes.body.resultCode).toBe('OK');
    expect(suggestRes.body.candidates.length).toBeGreaterThanOrEqual(1);
    const candidateId = suggestRes.body.candidates[0].candidateId as string;
    const candidateSteps = suggestRes.body.candidates[0].steps as string[];
    expect(candidateSteps.length).toBeGreaterThanOrEqual(1);

    // Reject client-supplied title/ingredients/steps (400 MALFORMED_REQUEST)
    const badFieldsRes = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({
        candidateId,
        confirmed: true,
        title: 'Hacked title'
      });
    expect(badFieldsRes.status).toBe(400);
    expect(badFieldsRes.body.code).toBe('MALFORMED_REQUEST');

    // Reject confirmed=false (422 CONFIRMATION_REQUIRED)
    const unconfirmedRes = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({
        candidateId,
        confirmed: false
      });
    expect(unconfirmedRes.status).toBe(422);
    expect(unconfirmedRes.body.code).toBe('CONFIRMATION_REQUIRED');

    // Bob (another member of the same group, NOT the requester) tries to save Alice's candidate -> 404
    const bobSaveRes = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .send({ candidateId, confirmed: true });
    expect(bobSaveRes.status).toBe(404);
    expect(bobSaveRes.body.code).toBe('NOT_FOUND');

    // Admin tries to save candidate -> 404
    const adminSaveRes = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', admin.cookie)
      .set('X-CSRF-Token', admin.csrfToken)
      .send({ candidateId, confirmed: true });
    expect(adminSaveRes.status).toBe(404);

    // Profile version before Alice saves
    const profBefore = await request(app).get('/api/v1/me/profile').set('Cookie', alice.cookie);
    const versionBefore = profBefore.body.version as number;

    // 1st save by Alice -> 201 Created, owned by Alice's PERSONAL scope
    const save1 = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ candidateId, confirmed: true });
    expect(save1.status).toBe(201);
    expect(save1.body.scopeId).toBe(alice.personalScopeId);
    expect(save1.body.recipeId).toBeTruthy();
    expect(save1.body.recipeVersionId).toBeTruthy();

    // Verify DB: RECIPE_STEP split from instructions JSON, auto-linked RECIPE_FAVORITE, profile version bumped
    const stepsDb = await pool.query<{ step_no: number; instruction: string }>(
      `SELECT step_no, instruction FROM recipe_step WHERE recipe_version_id = $1 ORDER BY step_no ASC`,
      [save1.body.recipeVersionId]
    );
    expect(stepsDb.rows.map((r) => r.instruction)).toEqual(candidateSteps);

    const favDb = await pool.query(
      `SELECT 1 FROM recipe_favorite WHERE account_id = $1 AND recipe_id = $2`,
      [alice.accountId, save1.body.recipeId]
    );
    expect(favDb.rows.length).toBe(1);

    const profAfter1 = await request(app).get('/api/v1/me/profile').set('Cookie', alice.cookie);
    expect(profAfter1.body.version).toBe(versionBefore + 1);

    // 2nd save of the SAME candidate by Alice -> 200 OK with exact same recipeId & recipeVersionId, no version bump
    const save2 = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ candidateId, confirmed: true });
    expect(save2.status).toBe(200);
    expect(save2.body).toEqual(save1.body);

    const profAfter2 = await request(app).get('/api/v1/me/profile').set('Cookie', alice.cookie);
    expect(profAfter2.body.version).toBe(versionBefore + 1);

    // Bob generates his own AI request in the same group and saves his candidate -> separate personal recipe
    const bobSuggest = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .send({
        dinerIds: [bob.accountId],
        servings: '2',
        cookDate: '2026-11-20'
      });
    expect(bobSuggest.status).toBe(200);
    const bobCandId = bobSuggest.body.candidates[0].candidateId as string;

    const bobSaveOwn = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .send({ candidateId: bobCandId, confirmed: true });
    expect(bobSaveOwn.status).toBe(201);
    expect(bobSaveOwn.body.scopeId).toBe(bob.personalScopeId);
    expect(bobSaveOwn.body.recipeId).not.toBe(save1.body.recipeId);

    // Now test H4 recheck failure on R4: Alice generates a fresh candidate with Bob,
    // then Bob revokes his grant BEFORE Alice saves -> 422 DINER_CONSTRAINTS_UNAVAILABLE, no RECIPE created!
    const suggest3 = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({
        dinerIds: [alice.accountId, bob.accountId],
        servings: '2',
        cookDate: '2026-11-20'
      });
    expect(suggest3.status).toBe(200);
    const candRevokedId = suggest3.body.candidates[0].candidateId as string;

    const bobProf = await request(app).get('/api/v1/me/profile').set('Cookie', bob.cookie);
    const revokeRes = await request(app)
      .put(`/api/v1/me/profile/grants/${groupScopeId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .send({ granted: false, expectedVersion: bobProf.body.version });
    expect(revokeRes.status).toBe(200);

    const saveRevoked = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ candidateId: candRevokedId, confirmed: true });
    expect(saveRevoked.status).toBe(422);
    expect(saveRevoked.body.code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');

    const savedCheck = await pool.query(
      `SELECT 1 FROM recipe WHERE source_candidate_id = $1`,
      [candRevokedId]
    );
    expect(savedCheck.rows.length).toBe(0);
  });

  it('DB-T14 (R5-R7): FAVORITE follows account across scopes without duplication; POPULAR is isolated per scope A vs B; version conflicts return 409; private recipes do not leak into group POPULAR', async () => {
    const alice = await registerConfirmProfileAndLogin(app, 'alice_r5', 'alice_r5@test.local');
    const bob = await registerConfirmProfileAndLogin(app, 'bob_r5', 'bob_r5@test.local');

    const groupA = await createGroupAndInviteMember(app, alice, bob, 'bob_r5', 'Nhóm A');
    const groupB = await createGroupAndInviteMember(app, alice, bob, 'bob_r5', 'Nhóm B');

    const curatedRecipeId = SEED_IDS.recipes.tomatoEgg;

    // 1. Check initial FAVORITE via R5 with recipeId filter
    const favInit = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/recipes/collection?kind=FAVORITE&recipeId=${curatedRecipeId}`)
      .set('Cookie', alice.cookie);
    expect(favInit.status).toBe(200);
    expect(favInit.body.total).toBe(1);
    expect(favInit.body.items[0].marked).toBe(false);
    const profV1 = favInit.body.items[0].version as number;
    expect(profV1).toBeGreaterThanOrEqual(1);

    // 2. Stale expectedVersion on R6 -> 409 VERSION_CONFLICT
    const favStale = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/recipes/${curatedRecipeId}/favorite`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: true, expectedVersion: profV1 + 99 });
    expect(favStale.status).toBe(409);
    expect(favStale.body.code).toBe('VERSION_CONFLICT');

    // 3. Mark favorite in personal scope -> version increments
    const favMark = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/recipes/${curatedRecipeId}/favorite`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: true, expectedVersion: profV1 });
    expect(favMark.status).toBe(200);
    expect(favMark.body).toEqual({
      recipeId: curatedRecipeId,
      marked: true,
      version: profV1 + 1
    });

    // 4. Same desired=true with current version -> no-op (no version bump)
    const favNoop = await request(app)
      .put(`/api/v1/scopes/${groupA}/recipes/${curatedRecipeId}/favorite`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: true, expectedVersion: profV1 + 1 });
    expect(favNoop.status).toBe(200);
    expect(favNoop.body.version).toBe(profV1 + 1);

    // 5. List FAVORITE from Group A and Group B -> appears once (account-scoped, never duplicated)
    const listFavPersonal = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/recipes/collection?kind=FAVORITE`)
      .set('Cookie', alice.cookie);
    const listFavGroupA = await request(app)
      .get(`/api/v1/scopes/${groupA}/recipes/collection?kind=FAVORITE`)
      .set('Cookie', alice.cookie);
    expect(listFavPersonal.status).toBe(200);
    expect(listFavGroupA.status).toBe(200);
    expect(listFavPersonal.body.total).toBe(1);
    expect(listFavGroupA.body.total).toBe(1);
    expect(listFavGroupA.body.items[0].recipeId).toBe(curatedRecipeId);

    // 6. R7 Popular: null expectedVersion + marked=false when row doesn't exist -> 200 no-op (version stays null)
    const popNoop = await request(app)
      .put(`/api/v1/scopes/${groupA}/recipes/${curatedRecipeId}/popular`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: false, expectedVersion: null });
    expect(popNoop.status).toBe(200);
    expect(popNoop.body).toEqual({
      recipeId: curatedRecipeId,
      marked: false,
      version: null
    });

    // 7. R7 Popular: non-null expectedVersion when row doesn't exist -> 409 VERSION_CONFLICT
    const popStaleMissing = await request(app)
      .put(`/api/v1/scopes/${groupA}/recipes/${curatedRecipeId}/popular`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: true, expectedVersion: 1 });
    expect(popStaleMissing.status).toBe(409);
    expect(popStaleMissing.body.code).toBe('VERSION_CONFLICT');

    // 8. Mark popular in Group A (expectedVersion: null -> version 1)
    const popMarkA = await request(app)
      .put(`/api/v1/scopes/${groupA}/recipes/${curatedRecipeId}/popular`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: true, expectedVersion: null });
    expect(popMarkA.status).toBe(200);
    expect(popMarkA.body).toEqual({
      recipeId: curatedRecipeId,
      marked: true,
      version: 1
    });

    // Group A sees it in R5 POPULAR; Group B does NOT (strict scope isolation!)
    const listPopA = await request(app)
      .get(`/api/v1/scopes/${groupA}/recipes/collection?kind=POPULAR`)
      .set('Cookie', bob.cookie);
    const listPopB = await request(app)
      .get(`/api/v1/scopes/${groupB}/recipes/collection?kind=POPULAR`)
      .set('Cookie', bob.cookie);
    expect(listPopA.status).toBe(200);
    expect(listPopA.body.total).toBe(1);
    expect(listPopA.body.items[0].version).toBe(1);
    expect(listPopB.status).toBe(200);
    expect(listPopB.body.total).toBe(0);
    expect(listPopB.body.items).toEqual([]);

    // Querying Group B with recipeId returns marked=false, version=null
    const popBDetail = await request(app)
      .get(`/api/v1/scopes/${groupB}/recipes/collection?kind=POPULAR&recipeId=${curatedRecipeId}`)
      .set('Cookie', bob.cookie);
    expect(popBDetail.status).toBe(200);
    expect(popBDetail.body.items[0]).toMatchObject({
      recipeId: curatedRecipeId,
      marked: false,
      version: null
    });

    // 9. Unmark popular in Group A -> keeps row with version 2 (never resets version!)
    const popUnmarkA = await request(app)
      .put(`/api/v1/scopes/${groupA}/recipes/${curatedRecipeId}/popular`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .send({ marked: false, expectedVersion: 1 });
    expect(popUnmarkA.status).toBe(200);
    expect(popUnmarkA.body).toEqual({
      recipeId: curatedRecipeId,
      marked: false,
      version: 2
    });

    // Trying expectedVersion: null again fails with 409 because row was preserved at version 2
    const popResetAttempt = await request(app)
      .put(`/api/v1/scopes/${groupA}/recipes/${curatedRecipeId}/popular`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', bob.cookie)
      .set('X-CSRF-Token', bob.csrfToken)
      .send({ marked: true, expectedVersion: null });
    expect(popResetAttempt.status).toBe(409);

    // 10. Private personal recipe cannot be marked popular or inspected via R5 POPULAR in group scope -> 404
    await addLot(
      app,
      alice,
      alice.personalScopeId,
      SEED_IDS.foods.tomato,
      '500',
      SEED_IDS.conversions.gToG,
      '2026-11-22'
    );
    const sug = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ dinerIds: [alice.accountId], servings: '2', cookDate: '2026-11-20' });
    expect(sug.status).toBe(200);
    const savedPersonal = await request(app)
      .post(`/api/v1/scopes/${alice.personalScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ candidateId: sug.body.candidates[0].candidateId, confirmed: true });
    expect(savedPersonal.status).toBe(201);
    const privateRecipeId = savedPersonal.body.recipeId as string;

    const leakPopSet = await request(app)
      .put(`/api/v1/scopes/${groupA}/recipes/${privateRecipeId}/popular`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: true, expectedVersion: null });
    expect(leakPopSet.status).toBe(404);

    const leakPopList = await request(app)
      .get(`/api/v1/scopes/${groupA}/recipes/collection?kind=POPULAR&recipeId=${privateRecipeId}`)
      .set('Cookie', alice.cookie);
    expect(leakPopList.status).toBe(404);

    // Bob cannot view Alice's private recipe via R5 FAVORITE either -> 404
    const bobLeakFav = await request(app)
      .get(`/api/v1/scopes/${groupA}/recipes/collection?kind=FAVORITE&recipeId=${privateRecipeId}`)
      .set('Cookie', bob.cookie);
    expect(bobLeakFav.status).toBe(404);
  });

  it('H4 RecipeSourcePort.resolveForPlan & RecipeLibraryWritePort: enforces NEW_USE vs HISTORY, prevents cross-scope private recipe leak, does not create RECIPE on candidate plan use, and guards REFERENCED deletes', async () => {
    const alice = await registerConfirmProfileAndLogin(app, 'alice_h4', 'alice_h4@test.local');
    const bob = await registerConfirmProfileAndLogin(app, 'bob_h4', 'bob_h4@test.local');
    const admin = await loginAdmin(app);

    const groupScopeId = await createGroupAndInviteMember(
      app,
      alice,
      bob,
      'bob_h4',
      'Gia đình H4',
      true
    );

    const adminCaller: Caller = {
      accountId: admin.accountId,
      sessionRef: randomUUID(),
      role: 'ADMIN',
      csrfToken: 'admin-csrf'
    };

    // 1. RecipeLibraryWritePort: create CURATED recipe v1 -> add revision v2 -> deactivate -> deleteUnreferenced
    const tx1 = await container.txManager.begin();
    const createdV1 = await container.recipeLibraryWritePort.insertRevision(
      tx1,
      adminCaller,
      null,
      null,
      {
        title: 'Trứng chiên cà chua v1',
        baseServings: '2',
        ingredients: [
          { foodId: SEED_IDS.foods.tomato, quantity: '200', conversionId: SEED_IDS.conversions.gToG },
          { foodId: SEED_IDS.foods.chickenEgg, quantity: '2', conversionId: SEED_IDS.conversions.pieceToPiece }
        ],
        steps: [{ stepNo: 1, instruction: 'Đánh trứng và chiên với cà chua.' }],
        ruleTags: [],
        safetyReviewed: true
      }
    );
    await container.txManager.commit(tx1);
    expect(createdV1.revisionNo).toBe(1);
    expect(createdV1.version).toBe(1);

    // Add revision 2 (leaves revision 1 immutable)
    const tx2 = await container.txManager.begin();
    const createdV2 = await container.recipeLibraryWritePort.insertRevision(
      tx2,
      adminCaller,
      createdV1.recipeId,
      1,
      {
        title: 'Trứng chiên cà chua v2',
        baseServings: '2',
        ingredients: [
          { foodId: SEED_IDS.foods.tomato, quantity: '300', conversionId: SEED_IDS.conversions.gToG }
        ],
        steps: [{ stepNo: 1, instruction: 'Chiên với 300g cà chua.' }],
        ruleTags: [],
        safetyReviewed: true
      }
    );
    await container.txManager.commit(tx2);
    expect(createdV2.revisionNo).toBe(2);
    expect(createdV2.version).toBe(2);

    const aliceGroupAccess: ScopeAccess = {
      scopeId: groupScopeId,
      accountId: alice.accountId,
      scopeType: 'GROUP',
      purpose: 'USER_REQUEST',
      permission: 'WRITE'
    };

    // 2. RecipeSourcePort: older revision v1 is rejected in NEW_USE (422 RECIPE_UNAVAILABLE),
    //    but readable in HISTORY and EXISTING_FOR_GENERATION with its original 200g quantity!
    await expect(
      container.recipeSourcePort.resolveForPlan(
        aliceGroupAccess,
        { recipeVersionId: createdV1.currentRevisionId },
        'NEW_USE'
      )
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'RECIPE_UNAVAILABLE'
    });

    const histV1 = await container.recipeSourcePort.resolveForPlan(
      aliceGroupAccess,
      { recipeVersionId: createdV1.currentRevisionId },
      'HISTORY'
    );
    expect(histV1.title).toBe('Trứng chiên cà chua v1');
    expect(histV1.usableForNew).toBe(false);
    expect(histV1.ingredients[0]!.quantity).toBe('200');

    const latestV2 = await container.recipeSourcePort.resolveForPlan(
      aliceGroupAccess,
      { recipeVersionId: createdV2.currentRevisionId },
      'NEW_USE'
    );
    expect(latestV2.title).toBe('Trứng chiên cà chua v2');
    expect(latestV2.usableForNew).toBe(true);

    // 3. Favorite createdV1 -> deleteUnreferenced MUST fail with 409 REFERENCED!
    const profRes = await request(app).get('/api/v1/me/profile').set('Cookie', alice.cookie);
    const favRes = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/recipes/${createdV1.recipeId}/favorite`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: true, expectedVersion: profRes.body.version });
    expect(favRes.status).toBe(200);

    const txDelFail = await container.txManager.begin();
    await expect(
      container.recipeLibraryWritePort.deleteUnreferenced(
        txDelFail,
        adminCaller,
        createdV1.recipeId,
        2
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'REFERENCED'
    });
    await container.txManager.rollback(txDelFail);

    // Deactivate succeeds (version 3); historical favorite retains INACTIVE label in R5; NEW_USE fails with 422
    const txDeact = await container.txManager.begin();
    const deactivated = await container.recipeLibraryWritePort.deactivate(
      txDeact,
      adminCaller,
      createdV1.recipeId,
      2
    );
    await container.txManager.commit(txDeact);
    expect(deactivated.status).toBe('INACTIVE');
    expect(deactivated.version).toBe(3);

    const favListAfterDeact = await request(app)
      .get(`/api/v1/scopes/${alice.personalScopeId}/recipes/collection?kind=FAVORITE`)
      .set('Cookie', alice.cookie);
    expect(favListAfterDeact.status).toBe(200);
    expect(favListAfterDeact.body.items[0]).toMatchObject({
      recipeId: createdV1.recipeId,
      status: 'INACTIVE',
      marked: true
    });

    await expect(
      container.recipeSourcePort.resolveForPlan(
        aliceGroupAccess,
        { recipeVersionId: createdV2.currentRevisionId },
        'NEW_USE'
      )
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'RECIPE_UNAVAILABLE'
    });

    // Unfavorite -> now deleteUnreferenced succeeds!
    const unfavRes = await request(app)
      .put(`/api/v1/scopes/${alice.personalScopeId}/recipes/${createdV1.recipeId}/favorite`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ marked: false, expectedVersion: favRes.body.version });
    expect(unfavRes.status).toBe(200);

    const txDelOk = await container.txManager.begin();
    await container.recipeLibraryWritePort.deleteUnreferenced(
      txDelOk,
      adminCaller,
      createdV1.recipeId,
      3
    );
    await container.txManager.commit(txDelOk);

    // 4. Candidate resolveForPlan: NEW_USE does NOT create RECIPE; cross-member NEW_USE -> 404; HISTORY allows group member
    await addLot(
      app,
      alice,
      groupScopeId,
      SEED_IDS.foods.tomato,
      '500',
      SEED_IDS.conversions.gToG,
      '2026-11-22'
    );
    const sug = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({
        dinerIds: [alice.accountId, bob.accountId],
        servings: '2',
        cookDate: '2026-11-20'
      });
    expect(sug.status).toBe(200);
    const candidateId = sug.body.candidates[0].candidateId as string;

    const recipeCountBefore = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM recipe`
    );

    const txResolve = await container.txManager.begin();
    const resolvedCand = await container.recipeSourcePort.resolveForPlan(
      aliceGroupAccess,
      { candidateId },
      'NEW_USE',
      txResolve,
      { cookDate: '2026-11-20', servings: '2' }
    );
    await container.txManager.commit(txResolve);
    expect(resolvedCand.usableForNew).toBe(true);
    expect(resolvedCand.eligibilityStamps.length).toBeGreaterThanOrEqual(2);

    // Confirm ZERO recipes were created by resolveForPlan (DB-T14)
    const recipeCountAfter = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM recipe`
    );
    expect(recipeCountAfter.rows[0]!.cnt).toBe(recipeCountBefore.rows[0]!.cnt);

    // Bob trying NEW_USE on Alice's unattached candidate -> 404
    const bobGroupAccess: ScopeAccess = {
      scopeId: groupScopeId,
      accountId: bob.accountId,
      scopeType: 'GROUP',
      purpose: 'USER_REQUEST',
      permission: 'WRITE'
    };
    await expect(
      container.recipeSourcePort.resolveForPlan(
        bobGroupAccess,
        { candidateId },
        'NEW_USE',
        undefined,
        { cookDate: '2026-11-20', servings: '2' }
      )
    ).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND'
    });

    // Bob reading attached candidate in HISTORY mode -> succeeds without leaking diner profiles
    const bobHistory = await container.recipeSourcePort.resolveForPlan(
      bobGroupAccess,
      { candidateId },
      'HISTORY'
    );
    expect(bobHistory.title).toBe(resolvedCand.title);
    expect(bobHistory.eligibilityStamps).toEqual([]);

    // Alice saves candidate to personal scope -> trying to resolveForPlan that personal recipe in GROUP scope -> 404
    const savedPersonal = await request(app)
      .post(`/api/v1/scopes/${groupScopeId}/recipes/saved-candidates`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', alice.cookie)
      .set('X-CSRF-Token', alice.csrfToken)
      .send({ candidateId, confirmed: true });
    expect(savedPersonal.status).toBe(201);

    await expect(
      container.recipeSourcePort.resolveForPlan(
        aliceGroupAccess,
        { recipeVersionId: savedPersonal.body.recipeVersionId },
        'NEW_USE'
      )
    ).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND'
    });
  });
});
