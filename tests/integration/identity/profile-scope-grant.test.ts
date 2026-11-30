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

describe('T-07: Profile, Workspace Scope, Grants [BT-R01] & IProfileConstraintReader (DB-T03)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let userA: AuthSessionInfo;
  let userB: AuthSessionInfo;
  let userOutsider: AuthSessionInfo;
  let adminCookie: string;
  let adminCsrf: string;

  const groupId = randomUUID();
  const inactiveGroupId = randomUUID();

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
        password: 'ValidPassword123!',
        confirmPassword: 'ValidPassword123!'
      })
      .expect(201);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        identifier: username,
        password: 'ValidPassword123!'
      })
      .expect(200);

    return {
      accountId: reg.body.accountId as string,
      personalScopeId: reg.body.personalScopeId as string,
      cookie: extractCookiePair(login.headers['set-cookie'], 'dctl_sid'),
      csrfToken: login.body.csrfToken as string
    };
  }

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);

    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    clock = new FixedClock('2026-11-25T03:00:00.000Z');
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, { pool, clock });
    app = createApp(container);

    userA = await registerAndLogin('Thành viên A', 'profile_user_a', 'profile_a@example.invalid');
    userB = await registerAndLogin('Thành viên B', 'profile_user_b', 'profile_b@example.invalid');
    userOutsider = await registerAndLogin(
      'Người ngoài nhóm',
      'profile_outsider',
      'profile_out@example.invalid'
    );

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        identifier: 'admin',
        password: ADMIN_PASSWORD
      })
      .expect(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
    adminCsrf = adminLogin.body.csrfToken as string;

    // Seed an ACTIVE family group (A = leader, B = member) and an INACTIVE family group
    await pool.query(
      `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id, inventory_version, version_no)
       VALUES ($1, 'GROUP', NULL, 1, 1), ($2, 'GROUP', NULL, 1, 1)`,
      [groupId, inactiveGroupId]
    );
    await pool.query(
      `INSERT INTO family_group (group_id, name, description, status, created_by, version_no)
       VALUES ($1, 'Gia đình A', NULL, 'ACTIVE', $3, 1),
              ($2, 'Nhóm đã ngừng', NULL, 'INACTIVE', $3, 1)`,
      [groupId, inactiveGroupId, userA.accountId]
    );
    await pool.query(
      `INSERT INTO group_member (group_id, account_id, membership_status, is_leader, version_no)
       VALUES ($1, $2, 'ACTIVE', TRUE, 1),
              ($1, $3, 'ACTIVE', FALSE, 1),
              ($4, $2, 'ACTIVE', TRUE, 1)`,
      [groupId, userA.accountId, userB.accountId, inactiveGroupId]
    );
  });

  afterAll(async () => {
    await container.close();
    await pool.end();
  });

  it('A05: returns owner-only profile; rejects unauthenticated (401) and ADMIN (403)', async () => {
    await request(app).get('/api/v1/me/profile').expect(401);

    await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', adminCookie)
      .expect(403);

    const resA = await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', userA.cookie)
      .expect(200);

    expect(resA.body).toMatchObject({
      accountId: userA.accountId,
      displayName: 'Thành viên A',
      constraints: [],
      constraintsConfirmedAt: null,
      version: 1
    });
    // Only ACTIVE group appears in grants list (inactiveGroupId excluded)
    expect(resA.body.grants).toEqual([
      {
        scopeId: groupId,
        granted: false,
        grantVersion: null,
        profileVersion: 1,
        grantedAt: null,
        revokedAt: null
      }
    ]);

    // Member B calling A05 only ever sees B's own profile, never A's
    const resB = await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', userB.cookie)
      .expect(200);
    expect(resB.body.accountId).toBe(userB.accountId);
  });

  it('A06: updates constraints, enforces ALLERGEN=HARD, confirmRemoval, expectedVersion (409), and CSRF (403)', async () => {
    // Missing CSRF -> 403
    await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'Thành viên A',
        constraints: [],
        confirmConstraints: true
      })
      .expect(403);

    // ALLERGEN with SOFT -> 422
    const allergenSoft = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'Thành viên A',
        constraints: [{ ruleId: SEED_IDS.rules.allergyPeanut, strength: 'SOFT' }],
        confirmConstraints: true
      })
      .expect(422);
    expect(allergenSoft.body.code).toBe('VALIDATION_FAILED');

    // Valid update with HARD allergen + SOFT diet + confirmConstraints=true
    const updated1 = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'Thành viên A (đã sửa)',
        constraints: [
          { ruleId: SEED_IDS.rules.allergyPeanut, strength: 'HARD' },
          { ruleId: SEED_IDS.rules.dietVegetarian, strength: 'SOFT' }
        ],
        confirmConstraints: true
      })
      .expect(200);

    expect(updated1.body.version).toBe(2);
    expect(updated1.body.displayName).toBe('Thành viên A (đã sửa)');
    expect(updated1.body.constraintsConfirmedAt).toBe('2026-11-25T03:00:00.000Z');
    expect(updated1.body.constraints).toHaveLength(2);

    // Stale expectedVersion -> 409 VERSION_CONFLICT
    const staleRes = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'Stale',
        constraints: [],
        confirmConstraints: true,
        confirmRemoval: true
      })
      .expect(409);
    expect(staleRes.body.code).toBe('VERSION_CONFLICT');

    // Removing a constraint without confirmRemoval=true -> 422
    const noConfirmRemoval = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        displayName: 'Thành viên A (đã sửa)',
        constraints: [{ ruleId: SEED_IDS.rules.allergyPeanut, strength: 'HARD' }],
        confirmConstraints: true
      })
      .expect(422);
    expect(noConfirmRemoval.body.code).toBe('REMOVAL_CONFIRMATION_REQUIRED');

    // Removing with confirmRemoval=true -> 200
    const removedOk = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        displayName: 'Thành viên A (đã sửa)',
        constraints: [{ ruleId: SEED_IDS.rules.allergyPeanut, strength: 'HARD' }],
        confirmConstraints: true,
        confirmRemoval: true
      })
      .expect(200);
    expect(removedOk.body.version).toBe(3);
    expect(removedOk.body.constraints).toHaveLength(1);
  });

  it('DB-T03 (raw constraint): saves raw constraint, flags MODERATION_CASE PENDING, and blocks readForDiners with 422', async () => {
    const rawText = 'Dị ứng hải sản có vỏ (chưa chuẩn hóa)';
    const res = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .set('X-CSRF-Token', userB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'Thành viên B',
        constraints: [{ rawValue: rawText, strength: 'HARD' }],
        confirmConstraints: true
      })
      .expect(200);

    expect(res.body.version).toBe(2);
    expect(res.body.constraints).toHaveLength(1);
    const rawConstraintId = res.body.constraints[0].constraintId as string;
    expect(res.body.constraints[0].rawValue).toBe(rawText);

    // Verify MODERATION_CASE PENDING was created atomically
    const modCase = await pool.query<{
      status: string;
      target_type: string;
      target_id: string;
      raw_value: string;
    }>(
      `SELECT status, target_type, target_id, raw_value
       FROM moderation_case
       WHERE target_type = 'USER_CONSTRAINT' AND target_id = $1`,
      [rawConstraintId]
    );
    expect(modCase.rowCount).toBe(1);
    expect(modCase.rows[0]).toMatchObject({
      status: 'PENDING',
      target_type: 'USER_CONSTRAINT',
      target_id: rawConstraintId,
      raw_value: rawText
    });

    // IProfileConstraintReader.readForDiners MUST fail with 422 DINER_CONSTRAINTS_UNAVAILABLE
    const personalAccessB = {
      scopeId: userB.personalScopeId,
      accountId: userB.accountId,
      scopeType: 'PERSONAL' as const,
      purpose: 'USER_REQUEST' as const,
      permission: 'AI_SUGGEST' as const
    };

    try {
      await container.profileConstraintReader.readForDiners(personalAccessB, [userB.accountId]);
      expect.unreachable('Expected 422 DINER_CONSTRAINTS_UNAVAILABLE for raw HARD constraint');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).statusCode).toBe(422);
      expect((err as AppError).code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');
      // Must not leak raw constraint text
      expect((err as AppError).message).not.toContain('hải sản');
    }

    // Replace B's raw constraint with a standard confirmed constraint for subsequent grant tests
    await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .set('X-CSRF-Token', userB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        displayName: 'Thành viên B',
        constraints: [{ ruleId: SEED_IDS.rules.dietVegetarian, strength: 'SOFT' }],
        confirmConstraints: true,
        confirmRemoval: true
      })
      .expect(200);
  });

  it('A07 & A08 (DB-T03): switches workspace scope without moving domain data; enforces 404 & 409', async () => {
    // Insert a shopping_list in userA's personal scope to verify switchScope never moves data
    const listId = randomUUID();
    await pool.query(
      `INSERT INTO shopping_list (
         list_id, scope_id, created_by, name, period_type, start_date, end_date, status, is_hidden, version_no
       ) VALUES ($1, $2, $3, 'Danh sách cá nhân A', 'DAY', '2026-11-25', '2026-11-25', 'DRAFT', FALSE, 1)`,
      [listId, userA.personalScopeId, userA.accountId]
    );

    const scopesBefore = await request(app)
      .get('/api/v1/me/scopes')
      .set('Cookie', userA.cookie)
      .expect(200);

    expect(scopesBefore.body.currentScopeId).toBe(userA.personalScopeId);
    expect(scopesBefore.body.profileVersion).toBe(3);
    expect(scopesBefore.body.scopes).toHaveLength(2);

    // Switch to another user's personal scope -> 404 uniform NOT_FOUND
    await request(app)
      .put('/api/v1/me/current-scope')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        scopeId: userB.personalScopeId,
        expectedVersion: 3
      })
      .expect(404);

    // Switch to inactive group -> 404
    await request(app)
      .put('/api/v1/me/current-scope')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        scopeId: inactiveGroupId,
        expectedVersion: 3
      })
      .expect(404);

    // Stale expectedVersion -> 409
    await request(app)
      .put('/api/v1/me/current-scope')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        scopeId: groupId,
        expectedVersion: 1
      })
      .expect(409);

    // Valid switch to active group -> 200, profileVersion increments to 4
    const switched = await request(app)
      .put('/api/v1/me/current-scope')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userA.cookie)
      .set('X-CSRF-Token', userA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        scopeId: groupId,
        expectedVersion: 3
      })
      .expect(200);

    expect(switched.body.currentScopeId).toBe(groupId);
    expect(switched.body.profileVersion).toBe(4);

    // Verify shopping_list stayed in userA's personal scope (zero data movement)
    const listCheck = await pool.query<{ scope_id: string }>(
      `SELECT scope_id FROM shopping_list WHERE list_id = $1`,
      [listId]
    );
    expect(listCheck.rows[0]?.scope_id).toBe(userA.personalScopeId);
  });

  it('A26, A27 [BT-R01], readForDiners & revokeForScopeInTx: full grant lifecycle and version bumping', async () => {
    // Outsider cannot set grant on groupId -> 404
    await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userOutsider.cookie)
      .set('X-CSRF-Token', userOutsider.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: true, expectedVersion: 1 })
      .expect(404);

    // Personal scope UUID cannot be granted -> 404
    await request(app)
      .put(`/api/v1/me/profile/grants/${userB.personalScopeId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .set('X-CSRF-Token', userB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: true, expectedVersion: 3 })
      .expect(404);

    // A26 for userB shows no-row null grant initially (profileVersion is 3)
    const grantsInit = await request(app)
      .get('/api/v1/me/profile/grants')
      .set('Cookie', userB.cookie)
      .expect(200);
    expect(grantsInit.body).toEqual({
      items: [
        {
          scopeId: groupId,
          granted: false,
          grantVersion: null,
          profileVersion: 3,
          grantedAt: null,
          revokedAt: null
        }
      ],
      profileVersion: 3
    });

    // Before B grants, A calling readForDiners for [A, B] in groupId -> 422 DINER_CONSTRAINTS_UNAVAILABLE
    const groupAccessA = {
      scopeId: groupId,
      accountId: userA.accountId,
      scopeType: 'GROUP' as const,
      purpose: 'USER_REQUEST' as const,
      permission: 'AI_SUGGEST' as const,
      isLeader: true
    };
    await expect(
      container.profileConstraintReader.readForDiners(groupAccessA, [
        userA.accountId,
        userB.accountId
      ])
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'DINER_CONSTRAINTS_UNAVAILABLE'
    });

    // B grants permission via A27 (version 3 -> profileVersion 4, grantVersion 1)
    const grantEnable = await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .set('X-CSRF-Token', userB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: true, expectedVersion: 3 })
      .expect(200);

    expect(grantEnable.body).toEqual({
      scopeId: groupId,
      granted: true,
      grantVersion: 1,
      profileVersion: 4,
      grantedAt: '2026-11-25T03:00:00.000Z',
      revokedAt: null
    });

    // Repeating same granted=true with current expectedVersion=4 is a no-op (no version bump)
    const grantNoOp = await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .set('X-CSRF-Token', userB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: true, expectedVersion: 4 })
      .expect(200);
    expect(grantNoOp.body.grantVersion).toBe(1);
    expect(grantNoOp.body.profileVersion).toBe(4);

    // Stale expectedVersion -> 409 VERSION_CONFLICT
    await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .set('X-CSRF-Token', userB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: false, expectedVersion: 3 })
      .expect(409);

    // Now A calling readForDiners for [A, B] succeeds and returns minimal bundle with stamps
    const bundle = await container.profileConstraintReader.readForDiners(groupAccessA, [
      userA.accountId,
      userB.accountId
    ]);
    expect(bundle.hardRules).toEqual([SEED_IDS.rules.allergyPeanut]);
    expect(bundle.softRules).toEqual([SEED_IDS.rules.dietVegetarian]);
    expect(bundle.unresolvedHard).toBe(false);
    expect(bundle.stamps).toHaveLength(2);
    const stampB = bundle.stamps.find((s) => s.accountId === userB.accountId);
    expect(stampB).toEqual({
      accountId: userB.accountId,
      profileVersion: 4,
      grantVersion: 1,
      membershipVersion: 1
    });

    // B revokes via A27 -> grantVersion 2, profileVersion 5, revokedAt set
    clock.setNow('2026-11-25T03:15:00.000Z');
    const grantRevoke = await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .set('X-CSRF-Token', userB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: false, expectedVersion: 4 })
      .expect(200);
    expect(grantRevoke.body).toEqual({
      scopeId: groupId,
      granted: false,
      grantVersion: 2,
      profileVersion: 5,
      grantedAt: '2026-11-25T03:00:00.000Z',
      revokedAt: '2026-11-25T03:15:00.000Z'
    });

    // After revoke, readForDiners fails with 422 again
    await expect(
      container.profileConstraintReader.readForDiners(groupAccessA, [
        userA.accountId,
        userB.accountId
      ])
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'DINER_CONSTRAINTS_UNAVAILABLE'
    });

    // Re-grant (grantVersion 3, profileVersion 6) then verify internal revokeForScopeInTx (TX-05 hook)
    clock.setNow('2026-11-25T03:20:00.000Z');
    const reGrant = await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userB.cookie)
      .set('X-CSRF-Token', userB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: true, expectedVersion: 5 })
      .expect(200);
    expect(reGrant.body.grantVersion).toBe(3);
    expect(reGrant.body.profileVersion).toBe(6);

    const tx = await container.txManager.begin();
    try {
      const revoked = await container.profileService.revokeForScopeInTx(
        tx,
        userB.accountId,
        groupId,
        '2026-11-25T03:30:00.000Z',
        'test-tx05-revoke'
      );
      expect(revoked).toBe(true);
      await container.txManager.commit(tx);
    } catch (err) {
      await container.txManager.rollback(tx);
      throw err;
    }

    // Second revokeForScopeInTx returns false (no-op)
    const tx2 = await container.txManager.begin();
    try {
      const revokedAgain = await container.profileService.revokeForScopeInTx(
        tx2,
        userB.accountId,
        groupId,
        '2026-11-25T03:31:00.000Z'
      );
      expect(revokedAgain).toBe(false);
      await container.txManager.commit(tx2);
    } catch (err) {
      await container.txManager.rollback(tx2);
      throw err;
    }

    const grantsAfterTx05 = await request(app)
      .get('/api/v1/me/profile/grants')
      .set('Cookie', userB.cookie)
      .expect(200);
    expect(grantsAfterTx05.body.profileVersion).toBe(7);
    expect(grantsAfterTx05.body.items[0]).toMatchObject({
      scopeId: groupId,
      granted: false,
      grantVersion: 4,
      profileVersion: 7,
      revokedAt: '2026-11-25T03:30:00.000Z'
    });

    // Verify ADMIN cannot call A26/A27/A07/A08 (403)
    await request(app).get('/api/v1/me/scopes').set('Cookie', adminCookie).expect(403);
    await request(app).get('/api/v1/me/profile/grants').set('Cookie', adminCookie).expect(403);
    await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ granted: true, expectedVersion: 1 })
      .expect(403);
  });
});
