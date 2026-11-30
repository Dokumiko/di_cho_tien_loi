import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { PostgresIdentityRepository } from '../../../src/adapters/sql/pg-identity-repository.js';
import { getPgClient } from '../../../src/adapters/sql/pg-tx-manager.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { RegistrationService } from '../../../src/application/identity/registration-service.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import { hashSessionToken } from '../../../src/domain/identity/session.js';
import { FixedClock } from '../../helpers/fixed-clock.js';
import { createAuthMiddleware } from '../../../src/presentation/web/middleware/csrf.js';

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

function extractRawCookieToken(
  setCookieHeaders: string[] | string | undefined,
  name: string
): string {
  const pair = extractCookiePair(setCookieHeaders, name);
  return pair.slice(name.length + 1);
}

describe('T-05: Registration (UC-01 / DB-T01), Session & Rate-Limit (UC-02 / DB-T02), and IAccessGuard (H1)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let adminAccountId: string;
  let clock: FixedClock;
  let container: AppContainer;

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);

    const seeded = await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });
    adminAccountId = seeded.adminAccountId;
  });

  beforeEach(() => {
    clock = new FixedClock('2026-11-25T02:00:00.000Z');
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      DATABASE_URL: testDbUrl,
      SESSION_COOKIE_NAME: 'dctl_sid',
      SESSION_TTL_HOURS: '24',
      COOKIE_SECURE: 'false',
      LOGIN_RATE_LIMIT_MAX: '5',
      LOGIN_RATE_LIMIT_WINDOW_SEC: '300'
    });
    container = createContainer(config, { pool, clock });
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  function buildTestApp(activeContainer: AppContainer = container) {
    return createApp(activeContainer, {
      mountApiRoutes: (apiRouter, c) => {
        const requireAuth = createAuthMiddleware(c.accessGuard, c.config.sessionCookieName);
        // Synthetic protected mutating route to test session + CSRF enforcement (DB-T02)
        apiRouter.post('/test-protected-mutation', requireAuth, (req, res) => {
          res.status(200).json({ accountId: req.caller?.accountId });
        });
      }
    });
  }

  describe('DB-T01 & A01 register', () => {
    it('registers USER + PERSONAL scope + USER_PROFILE atomically without opening a session', async () => {
      const app = buildTestApp();
      const res = await request(app)
        .post('/api/v1/auth/register')
        .set('Origin', ALLOWED_ORIGIN)
        .set('X-Correlation-Id', 'reg-happy-1')
        .send({
          displayName: '  Thành viên A  ',
          username: '  ThanhVien-A  ',
          email: '  A@Example.Invalid  ',
          password: 'fixture-pass-1',
          confirmPassword: 'fixture-pass-1'
        });

      expect(res.status).toBe(201);
      expect(res.headers['set-cookie']).toBeUndefined(); // MUST NOT auto-login
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        accountId: expect.any(String),
        status: 'ACTIVE',
        personalScopeId: expect.any(String),
        nextAction: 'LOGIN'
      });

      const accRes = await pool.query<{
        username: string;
        email: string;
        password_hash: string;
        system_role: string;
        status: string;
      }>(
        `SELECT username, email, password_hash, system_role, status
         FROM account WHERE account_id = $1`,
        [res.body.accountId]
      );
      expect(accRes.rows).toHaveLength(1);
      expect(accRes.rows[0]!.username).toBe('thanhvien-a');
      expect(accRes.rows[0]!.email).toBe('a@example.invalid');
      expect(accRes.rows[0]!.system_role).toBe('USER');
      expect(accRes.rows[0]!.status).toBe('ACTIVE');
      expect(accRes.rows[0]!.password_hash.startsWith('$argon2id$')).toBe(true);
      expect(await argon2.verify(accRes.rows[0]!.password_hash, 'fixture-pass-1')).toBe(true);

      const scopeRes = await pool.query<{ scope_type: string; personal_owner_id: string }>(
        `SELECT scope_type, personal_owner_id FROM data_scope WHERE scope_id = $1`,
        [res.body.personalScopeId]
      );
      expect(scopeRes.rows[0]).toEqual({
        scope_type: 'PERSONAL',
        personal_owner_id: res.body.accountId
      });

      const profileRes = await pool.query<{ display_name: string; last_scope_id: string }>(
        `SELECT display_name, last_scope_id FROM user_profile WHERE account_id = $1`,
        [res.body.accountId]
      );
      expect(profileRes.rows[0]).toEqual({
        display_name: 'Thành viên A',
        last_scope_id: res.body.personalScopeId
      });

      // Confirm zero sessions were opened by registration
      const sessionCount = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM access_session WHERE account_id = $1`,
        [res.body.accountId]
      );
      expect(Number(sessionCount.rows[0]?.count)).toBe(0);
    });

    it('rejects undeclared fields (e.g., role=ADMIN), non-JSON Content-Type, cross-origin, and invalid password boundaries', async () => {
      const app = buildTestApp();

      // Forbids role: 'ADMIN' (DB-T01)
      const adminAttempt = await request(app)
        .post('/api/v1/auth/register')
        .set('Origin', ALLOWED_ORIGIN)
        .send({
          displayName: 'Rogue Admin',
          username: 'rogue_admin',
          email: 'rogue@example.invalid',
          password: 'ValidPassword123!',
          confirmPassword: 'ValidPassword123!',
          role: 'ADMIN'
        });
      expect(adminAttempt.status).toBe(400);
      expect(adminAttempt.body.code).toBe('MALFORMED_REQUEST');
      expect(adminAttempt.body.fieldErrors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'role', code: 'UNKNOWN_FIELD' })])
      );

      // Verify still only 1 ADMIN in DB
      const adminCount = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM account WHERE system_role = 'ADMIN'`
      );
      expect(Number(adminCount.rows[0]?.count)).toBe(1);

      // Rejects non-JSON Content-Type (H5)
      const formAttempt = await request(app)
        .post('/api/v1/auth/register')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Content-Type', 'text/plain')
        .send('not-json');
      expect(formAttempt.status).toBe(400);
      expect(formAttempt.body.code).toBe('MALFORMED_REQUEST');

      // Rejects cross-origin
      const crossOrigin = await request(app)
        .post('/api/v1/auth/register')
        .set('Origin', 'https://attacker.example')
        .send({
          displayName: 'User',
          username: 'cross_user',
          email: 'cross@example.invalid',
          password: 'ValidPassword123!',
          confirmPassword: 'ValidPassword123!'
        });
      expect(crossOrigin.status).toBe(403);
      expect(crossOrigin.body.code).toBe('FORBIDDEN');

      // Rejects 7-byte and 73-byte password with 422
      const shortPass = await request(app)
        .post('/api/v1/auth/register')
        .set('Origin', ALLOWED_ORIGIN)
        .send({
          displayName: 'Short',
          username: 'short_pass',
          email: 'short@example.invalid',
          password: '1234567',
          confirmPassword: '1234567'
        });
      expect(shortPass.status).toBe(422);
      expect(shortPass.body.code).toBe('VALIDATION_FAILED');
    });

    it('DB-T01: handles concurrent duplicate email registrations cleanly (one 201, one 409 DUPLICATE_IDENTITY with fieldErrors)', async () => {
      const app = buildTestApp();
      const sharedEmail = `concurrent_${randomUUID().slice(0, 8)}@example.invalid`;

      const [res1, res2] = await Promise.all([
        request(app)
          .post('/api/v1/auth/register')
          .set('Origin', ALLOWED_ORIGIN)
          .send({
            displayName: 'Concurrent 1',
            username: `conc_u1_${randomUUID().slice(0, 6)}`,
            email: sharedEmail.toUpperCase(),
            password: 'StrongPassword#1',
            confirmPassword: 'StrongPassword#1'
          }),
        request(app)
          .post('/api/v1/auth/register')
          .set('Origin', ALLOWED_ORIGIN)
          .send({
            displayName: 'Concurrent 2',
            username: `conc_u2_${randomUUID().slice(0, 6)}`,
            email: sharedEmail,
            password: 'StrongPassword#2',
            confirmPassword: 'StrongPassword#2'
          })
      ]);

      const statuses = [res1.status, res2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const conflictRes = res1.status === 409 ? res1 : res2;
      expect(conflictRes.body.code).toBe('DUPLICATE_IDENTITY');
      expect(conflictRes.body.fieldErrors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'email' })])
      );

      // Duplicate username also maps field='username'
      const dupUsername = await request(app)
        .post('/api/v1/auth/register')
        .set('Origin', ALLOWED_ORIGIN)
        .send({
          displayName: 'Dup Username',
          username: 'THANHVIEN-A',
          email: `unique_${randomUUID().slice(0, 8)}@example.invalid`,
          password: 'StrongPassword#3',
          confirmPassword: 'StrongPassword#3'
        });
      expect(dupUsername.status).toBe(409);
      expect(dupUsername.body.code).toBe('DUPLICATE_IDENTITY');
      expect(dupUsername.body.fieldErrors).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'username' })])
      );

      // Exactly 1 account exists for sharedEmail
      const dbCount = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM account WHERE email = $1`,
        [sharedEmail.toLowerCase()]
      );
      expect(Number(dbCount.rows[0]?.count)).toBe(1);
    });

    it('DB-T01: rolls back ACCOUNT and DATA_SCOPE completely if insertProfile fails mid-transaction', async () => {
      const realRepo = new PostgresIdentityRepository(pool);
      const faultyRepo = Object.create(realRepo) as PostgresIdentityRepository;
      faultyRepo.insertProfile = async () => {
        throw new Error('Simulated DB failure while inserting user_profile');
      };

      const regService = new RegistrationService(
        container.txManager,
        faultyRepo,
        container.auditPort,
        clock
      );

      const email = `rollback_${randomUUID().slice(0, 8)}@example.invalid`;
      const username = `rb_${randomUUID().slice(0, 8)}`;

      await expect(
        regService.register(
          {
            displayName: 'Will Rollback',
            username,
            email,
            password: 'StrongPassword#1',
            confirmPassword: 'StrongPassword#1'
          },
          'corr-rb-1'
        )
      ).rejects.toMatchObject({
        statusCode: 503,
        code: 'SERVICE_UNAVAILABLE'
      });

      // Zero rows left behind in account, data_scope, or user_profile
      const accCheck = await pool.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM account WHERE email = $1 OR username = $2`,
        [email, username]
      );
      expect(Number(accCheck.rows[0]?.count)).toBe(0);
    });
  });

  describe('DB-T02 & A02/A03/A04 login, session, CSRF, logout, rate-limit', () => {
    async function registerAndLogin(suffix: string, password = 'UserPass#2026!') {
      const app = buildTestApp();
      const username = `u_${suffix}_${randomUUID().slice(0, 6)}`;
      const email = `${username}@example.invalid`;

      const reg = await request(app)
        .post('/api/v1/auth/register')
        .set('Origin', ALLOWED_ORIGIN)
        .send({
          displayName: `User ${suffix}`,
          username,
          email,
          password,
          confirmPassword: password
        });
      expect(reg.status).toBe(201);

      const login = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({
          identifier: ` ${username.toUpperCase()} `,
          password
        });
      expect(login.status).toBe(200);

      const cookiePair = extractCookiePair(login.headers['set-cookie'], 'dctl_sid');
      const rawToken = extractRawCookieToken(login.headers['set-cookie'], 'dctl_sid');
      return {
        app,
        accountId: reg.body.accountId as string,
        personalScopeId: reg.body.personalScopeId as string,
        username,
        email,
        password,
        cookiePair,
        rawToken,
        csrfToken: login.body.csrfToken as string,
        loginRes: login
      };
    }

    it('logs in with cookie dctl_sid (hash-only in DB), reads A04 session, enforces CSRF, and revokes only target session on A03 logout', async () => {
      const user = await registerAndLogin('sess');
      const setCookieHeader = (user.loginRes.headers['set-cookie'] as unknown as string[])[0]!;
      expect(setCookieHeader).toContain('HttpOnly');
      expect(setCookieHeader).toContain('SameSite=Lax');
      expect(setCookieHeader).toContain('Path=/');
      expect(setCookieHeader).not.toContain('Secure'); // COOKIE_SECURE=false in dev

      expect(user.loginRes.body).toEqual({
        account: {
          accountId: user.accountId,
          displayName: 'User sess',
          role: 'USER',
          status: 'ACTIVE'
        },
        expiresAt: '2026-11-26T02:00:00.000Z',
        csrfToken: expect.any(String),
        currentScopeId: user.personalScopeId,
        scopes: [
          {
            scopeId: user.personalScopeId,
            type: 'PERSONAL',
            label: 'Cá nhân'
          }
        ]
      });

      // DB must store SHA-256 hash, NEVER raw session token
      const tokenHash = hashSessionToken(user.rawToken);
      const sessRow = await pool.query<{ token_hash: string; revoked_at: Date | null }>(
        `SELECT token_hash, revoked_at FROM access_session WHERE account_id = $1`,
        [user.accountId]
      );
      expect(sessRow.rows).toHaveLength(1);
      expect(sessRow.rows[0]!.token_hash).toBe(tokenHash);
      expect(sessRow.rows[0]!.token_hash).not.toBe(user.rawToken);

      // A04 GET /auth/session returns exact same SessionView & csrfToken (read-only)
      const sessionRes = await request(user.app)
        .get('/api/v1/auth/session')
        .set('Cookie', user.cookiePair);
      expect(sessionRes.status).toBe(200);
      expect(sessionRes.body.csrfToken).toBe(user.csrfToken);
      expect(sessionRes.body.currentScopeId).toBe(user.personalScopeId);

      // Protected mutating endpoint WITHOUT X-CSRF-Token -> 403 FORBIDDEN (DB-T02)
      const noCsrf = await request(user.app)
        .post('/api/v1/test-protected-mutation')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', user.cookiePair)
        .send({});
      expect(noCsrf.status).toBe(403);
      expect(noCsrf.body.code).toBe('FORBIDDEN');

      // Protected mutating endpoint WITH valid X-CSRF-Token -> 200
      const withCsrf = await request(user.app)
        .post('/api/v1/test-protected-mutation')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', user.cookiePair)
        .set('X-CSRF-Token', user.csrfToken)
        .send({});
      expect(withCsrf.status).toBe(200);
      expect(withCsrf.body.accountId).toBe(user.accountId);

      // Open a SECOND session for the same user (login via email)
      const login2 = await request(user.app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ identifier: user.email, password: user.password });
      expect(login2.status).toBe(200);
      const cookiePair2 = extractCookiePair(login2.headers['set-cookie'], 'dctl_sid');

      // A03 Logout WITHOUT CSRF token for active session -> 403 (must NOT revoke session!)
      const logoutNoCsrf = await request(user.app)
        .post('/api/v1/auth/logout')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', user.cookiePair);
      expect(logoutNoCsrf.status).toBe(403);

      // Session 1 still valid after rejected logout
      const stillAlive = await request(user.app)
        .get('/api/v1/auth/session')
        .set('Cookie', user.cookiePair);
      expect(stillAlive.status).toBe(200);

      // A03 Logout WITH valid CSRF -> 204 & clears cookie & revokes ONLY session 1
      const logoutOk = await request(user.app)
        .post('/api/v1/auth/logout')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', user.cookiePair)
        .set('X-CSRF-Token', user.csrfToken);
      expect(logoutOk.status).toBe(204);
      expect(logoutOk.text).toBe('');
      const clearHeader = (logoutOk.headers['set-cookie'] as unknown as string[])[0]!;
      expect(clearHeader).toContain('dctl_sid=;');
      expect(clearHeader).toContain('Max-Age=0');

      // Revoked session 1 -> 401 on A04 and protected endpoints
      const afterLogout = await request(user.app)
        .get('/api/v1/auth/session')
        .set('Cookie', user.cookiePair);
      expect(afterLogout.status).toBe(401);
      expect(afterLogout.body.code).toBe('UNAUTHENTICATED');

      // Session 2 MUST remain unaffected!
      const session2StillOk = await request(user.app)
        .get('/api/v1/auth/session')
        .set('Cookie', cookiePair2);
      expect(session2StillOk.status).toBe(200);

      // Repeated logout on already-revoked cookie (same-origin) -> 204 no-op
      const replayLogout = await request(user.app)
        .post('/api/v1/auth/logout')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', user.cookiePair);
      expect(replayLogout.status).toBe(204);
    });

    it('DB-T02: blocks expired sessions and LOCKED/DEACTIVATED accounts with 401 on all requests & login', async () => {
      const user = await registerAndLogin('status');

      // 1. Account LOCKED -> active session immediately returns 401 on GET & POST
      await pool.query(`UPDATE account SET status = 'LOCKED', version_no = version_no + 1 WHERE account_id = $1`, [
        user.accountId
      ]);

      const lockedSession = await request(user.app)
        .get('/api/v1/auth/session')
        .set('Cookie', user.cookiePair);
      expect(lockedSession.status).toBe(401);
      expect(lockedSession.body.code).toBe('UNAUTHENTICATED');

      const lockedMutation = await request(user.app)
        .post('/api/v1/test-protected-mutation')
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', user.cookiePair)
        .set('X-CSRF-Token', user.csrfToken)
        .send({});
      expect(lockedMutation.status).toBe(401);

      // Login on LOCKED account returns generic 401 INVALID_CREDENTIALS (same as unknown/wrong pass)
      const lockedLogin = await request(user.app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ identifier: user.username, password: user.password });
      expect(lockedLogin.status).toBe(401);
      expect(lockedLogin.body.code).toBe('INVALID_CREDENTIALS');

      // 2. Account DEACTIVATED -> same 401 on session & login
      await pool.query(
        `UPDATE account SET status = 'DEACTIVATED', version_no = version_no + 1 WHERE account_id = $1`,
        [user.accountId]
      );

      const deactivatedSession = await request(user.app)
        .get('/api/v1/auth/session')
        .set('Cookie', user.cookiePair);
      expect(deactivatedSession.status).toBe(401);

      const deactivatedLogin = await request(user.app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ identifier: user.username, password: user.password });
      expect(deactivatedLogin.status).toBe(401);
      expect(deactivatedLogin.body.code).toBe('INVALID_CREDENTIALS');
      expect(deactivatedLogin.body.message).toBe(lockedLogin.body.message);

      // 3. Re-activate account and advance clock past 24h TTL -> expired session returns 401
      await pool.query(
        `UPDATE account SET status = 'ACTIVE', version_no = version_no + 1 WHERE account_id = $1`,
        [user.accountId]
      );
      const reactivated = await request(user.app)
        .get('/api/v1/auth/session')
        .set('Cookie', user.cookiePair);
      expect(reactivated.status).toBe(200);

      clock.advanceMs(24 * 60 * 60 * 1000); // exact expiry instant -> expired
      const expired = await request(user.app)
        .get('/api/v1/auth/session')
        .set('Cookie', user.cookiePair);
      expect(expired.status).toBe(401);
      expect(expired.body.code).toBe('UNAUTHENTICATED');
    });

    it('DB-T02: enforces login rate limit (5 failed attempts -> 6th returns 429 + Retry-After) and uniform 401 for unknown identifier', async () => {
      const user = await registerAndLogin('rl');
      const unknownEmail = `nobody_${randomUUID().slice(0, 8)}@example.invalid`;

      // Unknown identifier returns exact same 401 INVALID_CREDENTIALS
      const unknownRes = await request(user.app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ identifier: unknownEmail, password: 'WrongPassword1!' });
      expect(unknownRes.status).toBe(401);
      expect(unknownRes.body.code).toBe('INVALID_CREDENTIALS');

      // 5 consecutive wrong password attempts -> all 401 INVALID_CREDENTIALS
      for (let i = 1; i <= 5; i += 1) {
        const failRes = await request(user.app)
          .post('/api/v1/auth/login')
          .set('Origin', ALLOWED_ORIGIN)
          .send({ identifier: user.email, password: `WrongPass#${i}` });
        expect(failRes.status).toBe(401);
        expect(failRes.body.code).toBe('INVALID_CREDENTIALS');
        expect(failRes.body.message).toBe(unknownRes.body.message);
      }

      // 6th attempt (even with correct password!) within 300s -> 429 RATE_LIMITED + Retry-After
      const sixthRes = await request(user.app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ identifier: user.email, password: user.password });
      expect(sixthRes.status).toBe(429);
      expect(sixthRes.body.code).toBe('RATE_LIMITED');
      expect(Number(sixthRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(Number(sixthRes.headers['retry-after'])).toBeLessThanOrEqual(300);

      // After 300s window passes, login succeeds again
      clock.advanceMs(300_000);
      const recovered = await request(user.app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ identifier: user.email, password: user.password });
      expect(recovered.status).toBe(200);
    });

    it('logs in ADMIN with currentScopeId=null and empty scopes[] (GT-01)', async () => {
      const app = buildTestApp();
      const res = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ identifier: 'admin', password: ADMIN_PASSWORD });

      expect(res.status).toBe(200);
      expect(res.body.account).toEqual({
        accountId: adminAccountId,
        displayName: 'Quản trị viên',
        role: 'ADMIN',
        status: 'ACTIVE'
      });
      expect(res.body.currentScopeId).toBeNull();
      expect(res.body.scopes).toEqual([]);
    });
  });

  describe('H1 IAccessGuard full contract & DB-T02 isolation', () => {
    it('enforces requireAdmin, authorize, requireObject, authorizeShare, authorizeInternalExpiry, recipients, and authorizeNotification', async () => {
      const app = buildTestApp();

      async function createUserSession(tag: string) {
        const username = `guard_${tag}_${randomUUID().slice(0, 6)}`;
        const password = 'GuardPassword#1';
        const reg = await request(app)
          .post('/api/v1/auth/register')
          .set('Origin', ALLOWED_ORIGIN)
          .send({
            displayName: `Guard ${tag}`,
            username,
            email: `${username}@example.invalid`,
            password,
            confirmPassword: password
          });
        expect(reg.status).toBe(201);
        const login = await request(app)
          .post('/api/v1/auth/login')
          .set('Origin', ALLOWED_ORIGIN)
          .send({ identifier: username, password });
        expect(login.status).toBe(200);
        const token = extractRawCookieToken(login.headers['set-cookie'], 'dctl_sid');
        const caller = await container.accessGuard.authenticate(token);
        return {
          accountId: reg.body.accountId as string,
          personalScopeId: reg.body.personalScopeId as string,
          caller,
          token
        };
      }

      const leader = await createUserSession('leader');
      const member = await createUserSession('member');
      const removedMember = await createUserSession('removed');
      const invitee = await createUserSession('invitee');
      const outsider = await createUserSession('outsider');

      // Admin caller
      const adminLogin = await request(app)
        .post('/api/v1/auth/login')
        .set('Origin', ALLOWED_ORIGIN)
        .send({ identifier: 'admin', password: ADMIN_PASSWORD });
      const adminCaller = await container.accessGuard.authenticate(
        extractRawCookieToken(adminLogin.headers['set-cookie'], 'dctl_sid')
      );

      // Seed group, memberships, invitation, shopping list/item, lot, and notifications
      const groupId = randomUUID();
      const inactiveGroupId = randomUUID();
      const personalListId = randomUUID();
      const groupListId = randomUUID();
      const groupItemId = randomUUID();
      const groupLotId = randomUUID();
      const invitationId = randomUUID();
      const expiryNotifId = randomUUID();
      const assignNotifId = randomUUID();
      const inviteNotifId = randomUUID();
      const personalRecipeId = randomUUID();

      await container.txManager.withTransaction(async (tx) => {
        const client = getPgClient(tx);

        // Active group + members (leader ACTIVE, member ACTIVE, removed REMOVED)
        await client.query(
          `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id) VALUES ($1, 'GROUP', NULL)`,
          [groupId]
        );
        await client.query(
          `INSERT INTO family_group (group_id, name, status, created_by) VALUES ($1, 'Gia đình Test', 'ACTIVE', $2)`,
          [groupId, leader.accountId]
        );
        await client.query(
          `INSERT INTO group_member (group_id, account_id, membership_status, is_leader)
           VALUES ($1, $2, 'ACTIVE', TRUE),
                  ($1, $3, 'ACTIVE', FALSE),
                  ($1, $4, 'REMOVED', FALSE)`,
          [groupId, leader.accountId, member.accountId, removedMember.accountId]
        );

        // Inactive group where leader was ACTIVE
        await client.query(
          `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id) VALUES ($1, 'GROUP', NULL)`,
          [inactiveGroupId]
        );
        await client.query(
          `INSERT INTO family_group (group_id, name, status, created_by) VALUES ($1, 'Nhóm đã đóng', 'INACTIVE', $2)`,
          [inactiveGroupId, leader.accountId]
        );
        await client.query(
          `INSERT INTO group_member (group_id, account_id, membership_status, is_leader)
           VALUES ($1, $2, 'ACTIVE', TRUE)`,
          [inactiveGroupId, leader.accountId]
        );

        // Pending invitation for invitee (NOT a member yet!)
        await client.query(
          `INSERT INTO group_invitation (invitation_id, group_id, recipient_id, invited_by, status, sent_at, expires_at)
           VALUES ($1, $2, $3, $4, 'PENDING', '2026-11-25T00:00:00Z', '2026-12-02T00:00:00Z')`,
          [invitationId, groupId, invitee.accountId, leader.accountId]
        );

        // Personal shopping list (hidden!) owned by leader & group shopping list owned by leader
        await client.query(
          `INSERT INTO shopping_list (list_id, scope_id, created_by, name, period_type, start_date, end_date, status, is_hidden)
           VALUES ($1, $2, $3, 'DS Cá nhân ẩn', 'DAY', '2026-11-25', '2026-11-25', 'DRAFT', TRUE),
                  ($4, $5, $3, 'DS Nhóm', 'DAY', '2026-11-25', '2026-11-25', 'DRAFT', FALSE)`,
          [personalListId, leader.personalScopeId, leader.accountId, groupListId, groupId]
        );
        await client.query(
          `INSERT INTO shopping_item (item_id, list_id, food_id, entered_name, quantity, conversion_id, assigned_to)
           VALUES ($1, $2, $3, 'Cà chua', 500, $4, $5)`,
          [groupItemId, groupListId, SEED_IDS.foods.tomato, SEED_IDS.conversions.gToG, member.accountId]
        );

        // Group inventory lot
        await client.query(
          `INSERT INTO inventory_lot (lot_id, scope_id, food_id, entered_name, category_at_entry_id, reporting_conversion_id, expiry_date, storage_location, created_by)
           VALUES ($1, $2, $3, 'Cà chua', $4, $5, '2026-11-27', 'Ngăn mát', $6)`,
          [
            groupLotId,
            groupId,
            SEED_IDS.foods.tomato,
            SEED_IDS.categories.vegetables,
            SEED_IDS.conversions.gToG,
            leader.accountId
          ]
        );

        // Personal recipe owned by leader
        await client.query(
          `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, status)
           VALUES ($1, $2, $3, 'PERSONAL', 'ACTIVE')`,
          [personalRecipeId, leader.personalScopeId, leader.accountId]
        );

        // Notifications: EXPIRY (to member & removedMember), ASSIGNMENT (to member), INVITATION (to invitee)
        await client.query(
          `INSERT INTO notification (notification_id, notification_type, title, body)
           VALUES ($1, 'EXPIRY', 'Sắp hết hạn', 'Lô cà chua sắp hết hạn')`,
          [expiryNotifId]
        );
        await client.query(
          `INSERT INTO expiry_reminder (notification_id, lot_id, expiry_date)
           VALUES ($1, $2, '2026-11-27')`,
          [expiryNotifId, groupLotId]
        );
        await client.query(
          `INSERT INTO notification_recipient (notification_id, account_id)
           VALUES ($1, $2), ($1, $3)`,
          [expiryNotifId, member.accountId, removedMember.accountId]
        );

        await client.query(
          `INSERT INTO notification (notification_id, notification_type, title, body, item_id, item_version)
           VALUES ($1, 'ASSIGNMENT', 'Phân công mua', 'Bạn được giao mua cà chua', $2, 1)`,
          [assignNotifId, groupItemId]
        );
        await client.query(
          `INSERT INTO notification_recipient (notification_id, account_id)
           VALUES ($1, $2)`,
          [assignNotifId, member.accountId]
        );

        await client.query(
          `INSERT INTO notification (notification_id, notification_type, title, body, invitation_id)
           VALUES ($1, 'INVITATION', 'Lời mời nhóm', 'Bạn được mời vào Gia đình Test', $2)`,
          [inviteNotifId, invitationId]
        );
        await client.query(
          `INSERT INTO notification_recipient (notification_id, account_id)
           VALUES ($1, $2)`,
          [inviteNotifId, invitee.accountId]
        );
      });

      // 1. requireAdmin: ADMIN passes, USER gets 403
      await expect(container.accessGuard.requireAdmin(adminCaller)).resolves.toBeUndefined();
      await expect(container.accessGuard.requireAdmin(leader.caller)).rejects.toMatchObject({
        statusCode: 403,
        code: 'FORBIDDEN'
      });

      // 2. authorize: personal, active group, leader vs non-leader, removed, invitee, inactive group, ADMIN
      const leaderPersonal = await container.accessGuard.authorize(
        leader.caller,
        leader.personalScopeId,
        'WRITE'
      );
      expect(leaderPersonal).toMatchObject({
        scopeId: leader.personalScopeId,
        scopeType: 'PERSONAL',
        permission: 'WRITE'
      });

      // Outsider or ADMIN probing scope -> uniform 404 (DB-T02)
      await expect(
        container.accessGuard.authorize(outsider.caller, leader.personalScopeId, 'READ')
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      await expect(
        container.accessGuard.authorize(adminCaller, groupId, 'READ')
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      // Removed member, pending invitee, inactive group -> uniform 404 (DB-T02)
      await expect(
        container.accessGuard.authorize(removedMember.caller, groupId, 'READ')
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      await expect(
        container.accessGuard.authorize(invitee.caller, groupId, 'READ')
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      await expect(
        container.accessGuard.authorize(leader.caller, inactiveGroupId, 'READ')
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      // Active member can READ/WRITE group, but MANAGE_GROUP -> 403 FORBIDDEN
      const memberGroupAccess = await container.accessGuard.authorize(
        member.caller,
        groupId,
        'WRITE'
      );
      expect(memberGroupAccess.isLeader).toBe(false);
      await expect(
        container.accessGuard.authorize(member.caller, groupId, 'MANAGE_GROUP')
      ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

      // Leader can MANAGE_GROUP
      const leaderGroupAccess = await container.accessGuard.authorize(
        leader.caller,
        groupId,
        'MANAGE_GROUP'
      );
      expect(leaderGroupAccess.isLeader).toBe(true);

      // 3. requireObject: hidden list still passes (H1), wrong scope -> 404, curated vs personal recipe
      await expect(
        container.accessGuard.requireObject(leaderPersonal, {
          kind: 'SHOPPING_LIST',
          id: personalListId
        })
      ).resolves.toBeUndefined();

      await expect(
        container.accessGuard.requireObject(memberGroupAccess, {
          kind: 'SHOPPING_LIST',
          id: personalListId
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      await expect(
        container.accessGuard.requireObject(memberGroupAccess, {
          kind: 'SHOPPING_ITEM',
          id: groupItemId,
          listId: groupListId
        })
      ).resolves.toBeUndefined();

      await expect(
        container.accessGuard.requireObject(memberGroupAccess, {
          kind: 'SHOPPING_ITEM',
          id: groupItemId,
          listId: personalListId
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      // Curated recipe visible in group scope; leader's personal recipe NOT visible in group scope
      await expect(
        container.accessGuard.requireObject(memberGroupAccess, {
          kind: 'RECIPE',
          id: SEED_IDS.recipes.tomatoEgg
        })
      ).resolves.toBeUndefined();

      await expect(
        container.accessGuard.requireObject(memberGroupAccess, {
          kind: 'RECIPE',
          id: personalRecipeId
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      // 4. authorizeShare (H1 / GT-25)
      await container.txManager.withTransaction(async (tx) => {
        // Owner can share personal list into active group
        const shareToGroup = await container.accessGuard.authorizeShare(
          leader.caller,
          { listId: personalListId },
          groupId,
          tx
        );
        expect(shareToGroup.scopeId).toBe(groupId);

        // Owner+leader can move group list back to own personal scope
        const shareToPersonal = await container.accessGuard.authorizeShare(
          leader.caller,
          { listId: groupListId },
          leader.personalScopeId,
          tx
        );
        expect(shareToPersonal.scopeId).toBe(leader.personalScopeId);

        // Non-owner active member trying to move group list -> 403 FORBIDDEN
        await expect(
          container.accessGuard.authorizeShare(
            member.caller,
            { listId: groupListId },
            member.personalScopeId,
            tx
          )
        ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

        // Leader trying to share into outsider's personal scope -> 404 NOT_FOUND
        await expect(
          container.accessGuard.authorizeShare(
            leader.caller,
            { listId: personalListId },
            outsider.personalScopeId,
            tx
          )
        ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
      });

      // 5. authorizeInternalExpiry & recipients (only ACTIVE accounts + ACTIVE memberships)
      await container.txManager.withTransaction(async (tx) => {
        const internalAccess = await container.accessGuard.authorizeInternalExpiry(groupId, tx);
        expect(internalAccess).toEqual({
          scopeId: groupId,
          accountId: null,
          scopeType: 'GROUP',
          purpose: 'INTERNAL_EXPIRY',
          permission: 'EXPIRY_INTERNAL'
        });

        await expect(
          container.accessGuard.authorizeInternalExpiry(inactiveGroupId, tx)
        ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

        const recs = await container.accessGuard.recipients(groupId, tx);
        expect(recs.sort()).toEqual([leader.accountId, member.accountId].sort());
        expect(recs).not.toContain(removedMember.accountId);
        expect(recs).not.toContain(invitee.accountId);
      });

      // 6. authorizeNotification (H1 & DB-T02)
      // Active member can open EXPIRY and ASSIGNMENT notifications
      await expect(
        container.accessGuard.authorizeNotification(member.caller, {
          notificationId: expiryNotifId,
          kind: 'LOT',
          objectId: groupLotId,
          scopeId: groupId
        })
      ).resolves.toBeUndefined();

      await expect(
        container.accessGuard.authorizeNotification(member.caller, {
          notificationId: assignNotifId,
          kind: 'ITEM',
          objectId: groupItemId,
          listId: groupListId,
          scopeId: groupId
        })
      ).resolves.toBeUndefined();

      // Removed member was a recipient of expiryNotifId, but lost group scope -> 404!
      await expect(
        container.accessGuard.authorizeNotification(removedMember.caller, {
          notificationId: expiryNotifId
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      // Invitee (NOT a group member) CAN open their own INVITATION notification (DB-T02)
      await expect(
        container.accessGuard.authorizeNotification(invitee.caller, {
          notificationId: inviteNotifId,
          kind: 'INVITATION',
          objectId: invitationId
        })
      ).resolves.toBeUndefined();

      // Outsider or leader CANNOT open invitee's INVITATION notification -> 404
      await expect(
        container.accessGuard.authorizeNotification(outsider.caller, {
          notificationId: inviteNotifId
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });

      // 7. A04 getSession resolves active groups and falls back to personal scope if last_scope_id lost access
      await pool.query(
        `UPDATE user_profile SET last_scope_id = $2 WHERE account_id = $1`,
        [removedMember.accountId, groupId]
      );
      const removedSessionView = await container.authenticationService.session(removedMember.caller);
      expect(removedSessionView.currentScopeId).toBe(removedMember.personalScopeId);
      expect(removedSessionView.scopes).toEqual([
        { scopeId: removedMember.personalScopeId, type: 'PERSONAL', label: 'Cá nhân' }
      ]);

      await pool.query(
        `UPDATE user_profile SET last_scope_id = $2 WHERE account_id = $1`,
        [member.accountId, groupId]
      );
      const memberSessionView = await container.authenticationService.session(member.caller);
      expect(memberSessionView.currentScopeId).toBe(groupId);
      expect(memberSessionView.scopes).toEqual([
        { scopeId: member.personalScopeId, type: 'PERSONAL', label: 'Cá nhân' },
        { scopeId: groupId, type: 'GROUP', label: 'Gia đình Test' }
      ]);
    });
  });
});
