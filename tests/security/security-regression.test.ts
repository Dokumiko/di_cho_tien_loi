import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DeterministicMockAIProvider } from '../../src/adapters/ai/deterministic-mock-ai-provider.js';
import { HttpJsonAIProvider } from '../../src/adapters/ai/http-json-ai-provider.js';
import { runMigrations } from '../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../src/adapters/sql/seed.js';
import { createApp } from '../../src/bootstrap/app.js';
import { loadConfig } from '../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../src/bootstrap/container.js';
import { hashSessionToken } from '../../src/domain/identity/session.js';
import { FixedClock } from '../helpers/fixed-clock.js';
import { escapeHtml } from '../../src/presentation/web/client/dom-safe.js';

/**
 * T-30 Security & Architecture Regression Suite (TKCT-BT-1.0, AGENTS.md §6 & §10, H1, H4, H5).
 *
 * Verifies end-to-end server-side security controls against a real PostgreSQL `_test` schema:
 * 1. IDOR / BOLA prevention (uniform 404 across user scopes/objects, strict ADMIN/USER separation,
 *    group profile/allergy privacy [BT-R01], and zero HTTP trigger endpoints for INT-01).
 * 2. Session cookie `dctl_sid` (HttpOnly, SameSite=Lax, hashed in DB) + `Origin` + `X-CSRF-Token`
 *    across every mutating HTTP verb (`POST`, `PUT`, `PATCH`, `DELETE`) + security headers.
 * 3. SQL injection immunity via parameterized queries across body, query, and path inputs.
 * 4. XSS defense across free-text fields (`enteredName`, `rawValue`, AI candidates, `note`) and
 *    static verification of client DOM modules (no unsafe HTML sinks or Web Storage tokens).
 * 5. Zero leakage of `password_hash`, raw session/CSRF tokens, `AI_API_KEY`, `BOOTSTRAP_ADMIN_PASSWORD`,
 *    raw prompts, or private allergy text in HTTP responses, `AUDIT_EVENT`, `OPERATION_SAMPLE`, or AI tables.
 * 6. Architectural DIP boundaries (`domain`/`contracts`/`application` clean of adapter/UI imports)
 *    and full 49-table + 2-view + 92-operation baseline integrity.
 */

const ALLOWED_ORIGIN = 'http://localhost:3000';
const EVIL_ORIGIN = 'https://attacker.example.org';
const ADMIN_PASSWORD = 'Admin#Sec2026!SecretPass';
const USER_A_PASSWORD = 'UserA#Sec2026!SecretPass';
const USER_B_PASSWORD = 'UserB#Sec2026!SecretPass';
const SENTINEL_AI_API_KEY = 'sk-sentinel-secret-ai-key-9876543210';
const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';

interface AuthSessionContext {
  readonly cookieHeader: string;
  readonly rawSessionToken: string;
  readonly csrfToken: string;
  readonly accountId: string;
  readonly currentScopeId: string | null;
}

function loadTestDatabaseUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL must be configured for security regression tests.');
  }
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `Refusing to run destructive security test setup against non-test database: ${dbName}`
    );
  }
  return url;
}

function extractSessionCookie(setCookieHeader: string | string[] | undefined): {
  readonly cookieHeader: string;
  readonly rawToken: string;
  readonly fullHeader: string;
} {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : typeof setCookieHeader === 'string'
      ? [setCookieHeader]
      : [];
  const match = list.find((item) => item.startsWith('dctl_sid='));
  if (!match) {
    throw new Error('Expected Set-Cookie header containing dctl_sid.');
  }
  const cookiePair = match.split(';')[0]!;
  const rawToken = decodeURIComponent(cookiePair.slice('dctl_sid='.length));
  return {
    cookieHeader: cookiePair,
    rawToken,
    fullHeader: match
  };
}

async function registerAndLoginUser(
  app: ReturnType<typeof createApp>,
  params: {
    readonly displayName: string;
    readonly username: string;
    readonly email: string;
    readonly password: string;
  }
): Promise<AuthSessionContext> {
  const regRes = await request(app)
    .post('/api/v1/auth/register')
    .set('Origin', ALLOWED_ORIGIN)
    .send({
      displayName: params.displayName,
      username: params.username,
      email: params.email,
      password: params.password,
      confirmPassword: params.password
    })
    .expect(201);

  expect(JSON.stringify(regRes.body)).not.toContain(params.password);
  expect(JSON.stringify(regRes.body)).not.toContain('argon2');

  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .send({
      identifier: params.username,
      password: params.password
    })
    .expect(200);

  const parsedCookie = extractSessionCookie(loginRes.headers['set-cookie']);
  return {
    cookieHeader: parsedCookie.cookieHeader,
    rawSessionToken: parsedCookie.rawToken,
    csrfToken: loginRes.body.csrfToken as string,
    accountId: loginRes.body.account.accountId as string,
    currentScopeId: (loginRes.body.currentScopeId as string | null) ?? null
  };
}

async function loginExistingAccount(
  app: ReturnType<typeof createApp>,
  identifier: string,
  password: string
): Promise<AuthSessionContext & { readonly fullSetCookie: string }> {
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', ALLOWED_ORIGIN)
    .send({ identifier, password })
    .expect(200);

  const parsedCookie = extractSessionCookie(loginRes.headers['set-cookie']);
  return {
    cookieHeader: parsedCookie.cookieHeader,
    rawSessionToken: parsedCookie.rawToken,
    fullSetCookie: parsedCookie.fullHeader,
    csrfToken: loginRes.body.csrfToken as string,
    accountId: loginRes.body.account.accountId as string,
    currentScopeId: (loginRes.body.currentScopeId as string | null) ?? null
  };
}

function collectTsFilesRecursively(dirPath: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dirPath)) {
    return results;
  }
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFilesRecursively(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('T-30: Security Regression & Architecture Integrity (TKCT-BT-1.0)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let mockAiProvider: DeterministicMockAIProvider;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let adminAuth: AuthSessionContext & { readonly fullSetCookie: string };
  let userAAuth: AuthSessionContext;
  let userBAuth: AuthSessionContext;

  let userAScopeId: string;
  let userAListId: string;
  let userALotId: string;
  let userAPlanId: string;
  let userANotificationId: string;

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

    clock = new FixedClock('2026-11-26T02:00:00.000Z');
    mockAiProvider = new DeterministicMockAIProvider();
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, {
      pool,
      clock,
      aiProvider: mockAiProvider
    });
    app = createApp(container);

    adminAuth = await loginExistingAccount(app, 'admin', ADMIN_PASSWORD);

    const suffix = randomUUID().slice(0, 8);
    userAAuth = await registerAndLoginUser(app, {
      displayName: 'Người dùng A',
      username: `sec_user_a_${suffix}`,
      email: `sec_user_a_${suffix}@example.test`,
      password: USER_A_PASSWORD
    });
    userBAuth = await registerAndLoginUser(app, {
      displayName: 'Người dùng B',
      username: `sec_user_b_${suffix}`,
      email: `sec_user_b_${suffix}@example.test`,
      password: USER_B_PASSWORD
    });

    userAScopeId = userAAuth.currentScopeId!;
    expect(userAScopeId).toBeTruthy();

    // Seed private artifacts in User A's personal scope: shopping list, lot, meal plan, and expiry notification
    const listRes = await request(app)
      .post(`/api/v1/scopes/${userAScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .send({
        name: 'Danh sách riêng của A',
        periodType: 'DAY',
        startDate: '2026-11-26',
        endDate: '2026-11-26',
        items: [
          {
            foodId: SEED_IDS.foods.tomato,
            enteredName: 'Cà chua hữu cơ',
            quantity: '500',
            conversionId: SEED_IDS.conversions.gToG
          }
        ]
      })
      .expect(201);
    userAListId = listRes.body.listId as string;

    const lotRes = await request(app)
      .post(`/api/v1/scopes/${userAScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .set('Idempotency-Key', `sec-lot-a-${randomUUID()}`)
      .send({
        foodId: SEED_IDS.foods.tomato,
        enteredName: 'Cà chua Đà Lạt',
        quantity: '600',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-28',
        storageLocation: 'Ngăn mát'
      })
      .expect(201);
    userALotId = lotRes.body.lines[0].lotId as string;

    // Run INT-01 internally so User A gets an EXPIRY notification for userALotId
    await container.expiryReminderService.run('SCHEDULED', clock.now(), null);
    const inboxRes = await request(app)
      .get('/api/v1/notifications')
      .set('Cookie', userAAuth.cookieHeader)
      .expect(200);
    expect(inboxRes.body.items.length).toBeGreaterThanOrEqual(1);
    userANotificationId = inboxRes.body.items[0].notificationId as string;

    const planRes = await request(app)
      .post(`/api/v1/scopes/${userAScopeId}/meal-plans`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .send({
        planType: 'DAY',
        startDate: '2026-11-27',
        endDate: '2026-11-27',
        slots: [
          {
            mealDate: '2026-11-27',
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
      })
      .expect(201);
    userAPlanId = planRes.body.planId as string;
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('enforces IDOR/BOLA uniform 404 across user scopes/objects, blocks ADMIN from user data, and protects group allergy privacy [BT-R01]', async () => {
    const nonExistentUuid = '99999999-9999-4999-8999-999999999999';

    // 1. User B probing User A's scope & objects vs non-existent UUID -> identical 404 NOT_FOUND
    const userBGetProbes = [
      `/api/v1/scopes/${userAScopeId}/shopping-lists`,
      `/api/v1/scopes/${userAScopeId}/shopping-lists/${userAListId}`,
      `/api/v1/scopes/${nonExistentUuid}/shopping-lists/${nonExistentUuid}`,
      `/api/v1/scopes/${userAScopeId}/lots`,
      `/api/v1/scopes/${userAScopeId}/lots/${userALotId}`,
      `/api/v1/scopes/${userAScopeId}/lots/${userALotId}/storage-guide`,
      `/api/v1/scopes/${userAScopeId}/meal-plans`,
      `/api/v1/scopes/${userAScopeId}/meal-plans/${userAPlanId}`,
      `/api/v1/scopes/${userAScopeId}/reports/food?fromDate=2026-11-01&toDate=2026-11-30`,
      `/api/v1/scopes/${userAScopeId}/recipes/collection?kind=FAVORITE`,
      `/api/v1/notifications/${userANotificationId}/target`
    ];

    for (const url of userBGetProbes) {
      const res = await request(app).get(url).set('Cookie', userBAuth.cookieHeader).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(res.body.message).toBe(UNIFORM_NOT_FOUND_MESSAGE);
    }

    // Mutating BOLA probes from User B on User A's resources -> uniform 404
    const patchListBola = await request(app)
      .patch(`/api/v1/scopes/${userAScopeId}/shopping-lists/${userAListId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .send({
        expectedListVersion: 1,
        name: 'Chiếm quyền sửa list',
        periodType: 'DAY',
        startDate: '2026-11-26',
        endDate: '2026-11-26'
      })
      .expect(404);
    expect(patchListBola.body.message).toBe(UNIFORM_NOT_FOUND_MESSAGE);

    const discardLotBola = await request(app)
      .post(`/api/v1/scopes/${userAScopeId}/discards`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .set('Idempotency-Key', `bola-discard-${randomUUID()}`)
      .send({
        allocations: [{ lotId: userALotId, expectedLotVersion: 1, quantity: '100' }],
        reason: 'OTHER_DISCARD',
        reasonNote: 'Thử xóa kho người khác',
        confirmed: true
      })
      .expect(404);
    expect(discardLotBola.body.message).toBe(UNIFORM_NOT_FOUND_MESSAGE);

    const markNotifBola = await request(app)
      .put(`/api/v1/notifications/${userANotificationId}/read`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .expect(404);
    expect(markNotifBola.body.message).toBe(UNIFORM_NOT_FOUND_MESSAGE);

    // 2. Non-admin User A calling Admin endpoints -> 403 FORBIDDEN
    const adminGetPaths = [
      '/api/v1/admin/accounts',
      `/api/v1/admin/accounts/${userBAuth.accountId}`,
      `/api/v1/admin/accounts/${userBAuth.accountId}/deactivation-preview`,
      '/api/v1/admin/catalog/food',
      '/api/v1/admin/recipes',
      '/api/v1/admin/moderation-cases',
      '/api/v1/admin/monitoring/dashboard?from=2026-11-20T00:00:00.000Z&to=2026-11-26T05:00:00.000Z'
    ];
    for (const adminPath of adminGetPaths) {
      const res = await request(app)
        .get(adminPath)
        .set('Cookie', userAAuth.cookieHeader)
        .expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }

    await request(app)
      .post(`/api/v1/admin/accounts/${userBAuth.accountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .send({ expectedVersion: 1, reason: 'Thử khóa trái phép' })
      .expect(403);

    // 3. ADMIN calling user inventory/shopping/plan/recipe/report/inbox endpoints -> 404, profile/group -> 403
    const adminOnUserScopePaths = [
      `/api/v1/scopes/${userAScopeId}/lots`,
      `/api/v1/scopes/${userAScopeId}/lots/${userALotId}`,
      `/api/v1/scopes/${userAScopeId}/shopping-lists`,
      `/api/v1/scopes/${userAScopeId}/shopping-lists/${userAListId}`,
      `/api/v1/scopes/${userAScopeId}/meal-plans`,
      `/api/v1/scopes/${userAScopeId}/meal-plans/${userAPlanId}`,
      `/api/v1/scopes/${userAScopeId}/recipes`,
      `/api/v1/scopes/${userAScopeId}/reports/food?fromDate=2026-11-01&toDate=2026-11-30`,
      '/api/v1/notifications'
    ];
    for (const p of adminOnUserScopePaths) {
      const res = await request(app).get(p).set('Cookie', adminAuth.cookieHeader).expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(res.body.message).toBe(UNIFORM_NOT_FOUND_MESSAGE);
    }

    for (const p of ['/api/v1/me/profile', '/api/v1/me/scopes', '/api/v1/me/profile/grants']) {
      const res = await request(app).get(p).set('Cookie', adminAuth.cookieHeader).expect(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }

    await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminAuth.cookieHeader)
      .set('X-CSRF-Token', adminAuth.csrfToken)
      .send({
        expectedVersion: 1,
        displayName: 'Admin không có hồ sơ ăn uống',
        constraints: [],
        confirmConstraints: true,
        confirmRemoval: false
      })
      .expect(403);

    await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminAuth.cookieHeader)
      .set('X-CSRF-Token', adminAuth.csrfToken)
      .send({ name: 'Nhóm Admin' })
      .expect(403);

    // Admin A20 getAccount returns ONLY safe metadata + activeSessionCount (no scopes/lots/constraints/tokens)
    const a20Res = await request(app)
      .get(`/api/v1/admin/accounts/${userAAuth.accountId}`)
      .set('Cookie', adminAuth.cookieHeader)
      .expect(200);
    expect(Object.keys(a20Res.body).sort()).toEqual(
      [
        'accountId',
        'activeSessionCount',
        'displayName',
        'email',
        'profileVersion',
        'role',
        'status',
        'username',
        'version'
      ].sort()
    );

    // 4. [BT-R01] / GT-15: Group members cannot view each other's allergy details even when grant is enabled
    const profABefore = await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', userAAuth.cookieHeader)
      .expect(200);

    const profAUpdated = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .send({
        expectedVersion: profABefore.body.version,
        displayName: 'Người dùng A',
        constraints: [
          {
            ruleId: SEED_IDS.rules.allergyPeanut,
            rawValue: null,
            strength: 'HARD'
          }
        ],
        confirmConstraints: true,
        confirmRemoval: false
      })
      .expect(200);

    const groupRes = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .send({ name: 'Nhóm Bảo mật G1' })
      .expect(201);
    const groupId = groupRes.body.groupId as string;

    const invRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .send({
        recipientIdentifier: `sec_user_b_${userBAuth.accountId.slice(0, 0)}`
          ? (
              await pool.query<{ username: string }>(
                'SELECT username FROM account WHERE account_id = $1',
                [userBAuth.accountId]
              )
            ).rows[0]!.username
          : '',
        expectedVersion: groupRes.body.version
      })
      .expect(201);

    await request(app)
      .post(`/api/v1/invitations/${invRes.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .send({ decision: 'ACCEPT', expectedVersion: invRes.body.version })
      .expect(200);

    await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .send({ granted: true, expectedVersion: profAUpdated.body.version })
      .expect(200);

    // User B lists group members -> sees displayName/role, NEVER User A's allergy rules
    const membersRes = await request(app)
      .get(`/api/v1/scopes/${groupId}/group/members`)
      .set('Cookie', userBAuth.cookieHeader)
      .expect(200);
    const membersJson = JSON.stringify(membersRes.body);
    expect(membersJson).not.toContain(SEED_IDS.rules.allergyPeanut);
    expect(membersJson).not.toContain('constraints');

    // 5. INT-01 has zero HTTP trigger endpoints
    for (const forbiddenIntPath of [
      '/api/v1/reminders/run',
      '/api/v1/admin/reminders/run',
      '/api/v1/internal/int-01'
    ]) {
      const res = await request(app)
        .post(forbiddenIntPath)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', adminAuth.cookieHeader)
        .set('X-CSRF-Token', adminAuth.csrfToken)
        .expect(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
  });

  it('enforces dctl_sid cookie attributes, hashed DB token, security headers, and Origin + X-CSRF-Token on POST/PUT/PATCH/DELETE', async () => {
    // 1. Cookie flags & hashed token in DB
    expect(adminAuth.fullSetCookie).toContain('dctl_sid=');
    expect(adminAuth.fullSetCookie).toContain('HttpOnly');
    expect(adminAuth.fullSetCookie).toContain('SameSite=Lax');
    expect(adminAuth.fullSetCookie).toContain('Path=/');

    const dbSessions = await pool.query<{ token_hash: string }>(
      'SELECT token_hash FROM access_session WHERE session_id IS NOT NULL'
    );
    const allHashes = dbSessions.rows.map((r) => r.token_hash);
    expect(allHashes).not.toContain(adminAuth.rawSessionToken);
    expect(allHashes).toContain(hashSessionToken(adminAuth.rawSessionToken));

    // Verify COOKIE_SECURE=true emits `Secure` flag
    const secureApp = createApp(
      createContainer(
        loadConfig({
          PORT: '3000',
          APP_BASE_URL: 'https://dichotienloi.example.test',
          COOKIE_SECURE: 'true',
          DATABASE_URL: testDbUrl,
          TEST_DATABASE_URL: testDbUrl,
          BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
        }),
        { pool, clock }
      )
    );
    const secureLogin = await request(secureApp)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://dichotienloi.example.test')
      .send({ identifier: 'admin', password: ADMIN_PASSWORD })
      .expect(200);
    const secureCookie = extractSessionCookie(secureLogin.headers['set-cookie']);
    expect(secureCookie.fullHeader).toContain('Secure');

    // 2. Security headers on HTML `/` and API `/api/v1/auth/session`
    const htmlRes = await request(app).get('/').expect(200);
    expect(htmlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(htmlRes.headers['x-frame-options']).toBe('DENY');
    expect(htmlRes.headers['referrer-policy']).toBe('same-origin');
    expect(htmlRes.headers['content-security-policy']).toContain("script-src 'self'");
    expect(htmlRes.headers['x-powered-by']).toBeUndefined();

    const apiSessionRes = await request(app)
      .get('/api/v1/auth/session')
      .set('Cookie', userAAuth.cookieHeader)
      .expect(200);
    expect(apiSessionRes.headers['cache-control']).toBe('no-store');
    expect(apiSessionRes.headers['x-correlation-id']).toBeTruthy();

    // 3. Matrix across POST, PUT, PATCH, DELETE:
    //    - Missing Origin -> 403
    //    - Cross-site Origin -> 403
    //    - Missing X-CSRF-Token -> 403
    //    - Wrong X-CSRF-Token -> 403
    //    - Missing Cookie -> 401
    const mutatingTargets: ReadonlyArray<{
      readonly method: 'post' | 'put' | 'patch' | 'delete';
      readonly url: string;
      readonly body?: Record<string, unknown>;
    }> = [
      {
        method: 'post',
        url: `/api/v1/scopes/${userAScopeId}/shopping-lists`,
        body: {
          name: 'CSRF POST check',
          periodType: 'DAY',
          startDate: '2026-11-26',
          endDate: '2026-11-26',
          items: []
        }
      },
      {
        method: 'put',
        url: '/api/v1/me/current-scope',
        body: {
          scopeId: userAScopeId,
          expectedVersion: 1
        }
      },
      {
        method: 'patch',
        url: `/api/v1/scopes/${userAScopeId}/shopping-lists/${userAListId}`,
        body: {
          expectedListVersion: 1,
          name: 'CSRF PATCH check',
          periodType: 'DAY',
          startDate: '2026-11-26',
          endDate: '2026-11-26'
        }
      },
      {
        method: 'delete',
        url: `/api/v1/scopes/${userAScopeId}/meal-plans/${userAPlanId}?expectedVersion=1`
      }
    ];

    for (const target of mutatingTargets) {
      // (a) Missing Origin & Referer -> 403 FORBIDDEN
      const noOriginReq = request(app)
        [target.method](target.url)
        .set('Cookie', userAAuth.cookieHeader)
        .set('X-CSRF-Token', userAAuth.csrfToken);
      if (target.body) noOriginReq.send(target.body);
      const noOriginRes = await noOriginReq.expect(403);
      expect(noOriginRes.body.code).toBe('FORBIDDEN');

      // (b) Cross-site Origin -> 403 FORBIDDEN
      const badOriginReq = request(app)
        [target.method](target.url)
        .set('Origin', EVIL_ORIGIN)
        .set('Cookie', userAAuth.cookieHeader)
        .set('X-CSRF-Token', userAAuth.csrfToken);
      if (target.body) badOriginReq.send(target.body);
      const badOriginRes = await badOriginReq.expect(403);
      expect(badOriginRes.body.code).toBe('FORBIDDEN');

      // (c) Missing X-CSRF-Token -> 403 FORBIDDEN
      const noCsrfReq = request(app)
        [target.method](target.url)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', userAAuth.cookieHeader);
      if (target.body) noCsrfReq.send(target.body);
      const noCsrfRes = await noCsrfReq.expect(403);
      expect(noCsrfRes.body.code).toBe('FORBIDDEN');

      // (d) Tampered X-CSRF-Token -> 403 FORBIDDEN
      const badCsrfReq = request(app)
        [target.method](target.url)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', userAAuth.cookieHeader)
        .set('X-CSRF-Token', userBAuth.csrfToken);
      if (target.body) badCsrfReq.send(target.body);
      const badCsrfRes = await badCsrfReq.expect(403);
      expect(badCsrfRes.body.code).toBe('FORBIDDEN');

      // (e) Missing dctl_sid Cookie (with valid Origin) -> 401 UNAUTHENTICATED
      const noCookieReq = request(app)
        [target.method](target.url)
        .set('Origin', ALLOWED_ORIGIN)
        .set('X-CSRF-Token', userAAuth.csrfToken);
      if (target.body) noCookieReq.send(target.body);
      const noCookieRes = await noCookieReq.expect(401);
      expect(noCookieRes.body.code).toBe('UNAUTHENTICATED');
    }

    // Active logout A03 without X-CSRF-Token must also be blocked (403) and keep session alive
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .expect(403);

    await request(app)
      .get('/api/v1/auth/session')
      .set('Cookie', userAAuth.cookieHeader)
      .expect(200);
  });

  it('prevents SQL injection via parameterized queries across body, query, and path parameters', async () => {
    const sqliPayloads = [
      `' OR 1=1 --`,
      `'; DROP TABLE inventory_lot; --`,
      `" UNION SELECT password_hash FROM account --`,
      `1'; DELETE FROM shopping_list WHERE '1'='1`
    ];

    // 1. Login identifier SQLi -> 401 INVALID_CREDENTIALS (never bypasses auth or 500s)
    const loginSqli = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .send({
        identifier: `' OR '1'='1' --`,
        password: 'AnyValidLengthPassword123'
      })
      .expect(401);
    expect(loginSqli.body.code).toBe('INVALID_CREDENTIALS');

    // 2. Query parameter SQLi on K01, I01, R1, A19 -> 200 empty page, 0 leaked records, 0 500s
    for (const payload of sqliPayloads) {
      const k01Res = await request(app)
        .get(`/api/v1/catalog/options?kind=FOOD&q=${encodeURIComponent(payload)}`)
        .set('Cookie', userAAuth.cookieHeader)
        .expect(200);
      expect(k01Res.body.items).toEqual([]);

      const i01Res = await request(app)
        .get(`/api/v1/scopes/${userAScopeId}/lots?q=${encodeURIComponent(payload)}`)
        .set('Cookie', userAAuth.cookieHeader)
        .expect(200);
      expect(i01Res.body.items).toEqual([]);

      const r1Res = await request(app)
        .get(`/api/v1/scopes/${userAScopeId}/recipes?q=${encodeURIComponent(payload)}`)
        .set('Cookie', userAAuth.cookieHeader)
        .expect(200);
      expect(r1Res.body.items).toEqual([]);

      const a19Res = await request(app)
        .get(`/api/v1/admin/accounts?q=${encodeURIComponent(payload)}`)
        .set('Cookie', adminAuth.cookieHeader)
        .expect(200);
      expect(a19Res.body.items).toEqual([]);
    }

    // 3. Path parameter SQLi -> 404/400/422 cleanly, never 500
    const pathSqli = await request(app)
      .get(`/api/v1/scopes/${encodeURIComponent(`' OR 1=1 --`)}/lots`)
      .set('Cookie', userAAuth.cookieHeader);
    expect([400, 404, 422]).toContain(pathSqli.status);

    // 4. Body free-text SQLi stored verbatim as plain text without executing SQL
    const listBefore = await request(app)
      .get(`/api/v1/scopes/${userAScopeId}/shopping-lists/${userAListId}`)
      .set('Cookie', userAAuth.cookieHeader)
      .expect(200);

    const sqliItemName = `Hành lá '; DROP TABLE shopping_item; --`;
    const addRes = await request(app)
      .post(`/api/v1/scopes/${userAScopeId}/shopping-lists/${userAListId}/items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userAAuth.cookieHeader)
      .set('X-CSRF-Token', userAAuth.csrfToken)
      .send({
        expectedListVersion: listBefore.body.version,
        foodId: null,
        enteredName: sqliItemName,
        quantity: '100',
        conversionId: SEED_IDS.conversions.gToG
      })
      .expect(201);

    const listAfter = await request(app)
      .get(`/api/v1/scopes/${userAScopeId}/shopping-lists/${userAListId}`)
      .set('Cookie', userAAuth.cookieHeader)
      .expect(200);
    const createdItem = (listAfter.body.items as Array<{ itemId: string; enteredName: string }>).find(
      (i) => i.itemId === addRes.body.itemId
    );
    expect(createdItem?.enteredName).toBe(sqliItemName);

    // Verify all 50 domain tables (49 + push_subscription, + schema_migrations = 51) remain intact
    const tableCountRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_type = 'BASE TABLE'`
    );
    expect(tableCountRes.rows[0]?.cnt).toBe(51);
  });

  it('neutralizes XSS payloads across enteredName, rawValue, AI candidates, and note, and verifies safe client DOM utilities', async () => {
    const xssImgPayload = `<img src=x onerror="alert('xss')"> & 'quote'`;
    const xssScriptPayload = `<script>alert('xss-raw')</script>`;

    // 1. Client HTML-escaping & static scan of all client TypeScript files
    expect(escapeHtml(xssImgPayload)).toBe(
      `&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt; &amp; &#39;quote&#39;`
    );
    expect(escapeHtml(xssScriptPayload)).toBe(`&lt;script&gt;alert(&#39;xss-raw&#39;)&lt;/script&gt;`);

    const clientFiles = collectTsFilesRecursively(
      path.resolve(process.cwd(), 'src/presentation/web/client')
    );
    expect(clientFiles.length).toBeGreaterThanOrEqual(20);
    for (const filePath of clientFiles) {
      const code = fs.readFileSync(filePath, 'utf8');
      expect(code).not.toMatch(/\.(innerHTML|outerHTML|insertAdjacentHTML)\b/);
      expect(code).not.toMatch(/\bdocument\.write\s*\(/);
      expect(code).not.toMatch(/\beval\s*\(/);
      // Strip comments before checking Web Storage API usage
      const withoutComments = code
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      // Web Storage chỉ cho dữ liệu giao diện không nhạy cảm (.team/decisions.md, mục 'Web Storage ở client', Hiệp duyệt
      // 2026-12-12): file dùng localStorage/sessionStorage không được đụng tới dữ liệu xác thực (phiên, CSRF, token,
      // mật khẩu). Tiền tố khoá dctl kiểm ở tests/unit/ui/web-storage-policy.test.ts.
      if (/\b(localStorage|sessionStorage)\b/.test(withoutComments)) {
        expect(withoutComments).not.toMatch(/csrf|token|session|password|\bsid\b/i);
      }
    }

    // 2. `enteredName` & `reasonNote` in I04 addLot -> stored safely, returned strictly as application/json + nosniff
    const lotXssRes = await request(app)
      .post(`/api/v1/scopes/${userBAuth.currentScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .set('Idempotency-Key', `xss-lot-${randomUUID()}`)
      .send({
        foodId: SEED_IDS.foods.tomato,
        enteredName: xssImgPayload,
        quantity: '300',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-29',
        storageLocation: 'Ngăn mát <svg onload=alert(1)>',
        reasonNote: `Ghi chú ${xssImgPayload}`
      })
      .expect(201);
    expect(lotXssRes.headers['content-type']).toMatch(/application\/json/);
    expect(lotXssRes.headers['x-content-type-options']).toBe('nosniff');

    const lotDetailRes = await request(app)
      .get(`/api/v1/scopes/${userBAuth.currentScopeId}/lots/${lotXssRes.body.lines[0].lotId}`)
      .set('Cookie', userBAuth.cookieHeader)
      .expect(200);
    expect(lotDetailRes.headers['content-type']).toMatch(/application\/json/);
    expect(lotDetailRes.body.enteredName).toBe(xssImgPayload);

    // 3. `rawValue` in A06 updateProfile -> creates MODERATION_CASE read by Admin M01/M02 as JSON (never text/html)
    const profB = await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', userBAuth.cookieHeader)
      .expect(200);

    await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .send({
        expectedVersion: profB.body.version,
        displayName: 'Người dùng B',
        constraints: [
          {
            ruleId: null,
            rawValue: xssScriptPayload,
            strength: 'SOFT'
          }
        ],
        confirmConstraints: true,
        confirmRemoval: false
      })
      .expect(200);

    const modListRes = await request(app)
      .get('/api/v1/admin/moderation-cases?status=PENDING&targetType=USER_CONSTRAINT')
      .set('Cookie', adminAuth.cookieHeader)
      .expect(200);
    expect(modListRes.headers['content-type']).toMatch(/application\/json/);
    const flaggedCase = (
      modListRes.body.items as Array<{ caseId: string; rawValue: string }>
    ).find((c) => c.rawValue === xssScriptPayload);
    expect(flaggedCase).toBeDefined();

    const modDetailRes = await request(app)
      .get(`/api/v1/admin/moderation-cases/${flaggedCase!.caseId}`)
      .set('Cookie', adminAuth.cookieHeader)
      .expect(200);
    expect(modDetailRes.headers['content-type']).toMatch(/application\/json/);
    expect(modDetailRes.headers['x-content-type-options']).toBe('nosniff');
    expect(modDetailRes.body.snippet).toBe(xssScriptPayload);

    // 4. `candidate AI` in R3 suggestRecipes:
    //    (a) `<script>` directive in raw provider output is rejected -> safe CURATED fallback
    mockAiProvider.setBehavior({
      mode: 'RAW_OUTPUT',
      raw: JSON.stringify({
        candidates: [
          {
            title: `<script>alert('ai-xss')</script> Trứng chiên`,
            baseServings: '2',
            ingredients: [{ name: 'Cà chua', quantity: '200', unitCode: 'g' }],
            steps: ['Nấu chín.']
          }
        ]
      })
    });

    // Confirm User B profile with clean mapped constraints so R3 can run
    const profBAfterRaw = await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', userBAuth.cookieHeader)
      .expect(200);
    await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .send({
        expectedVersion: profBAfterRaw.body.version,
        displayName: 'Người dùng B',
        constraints: [],
        confirmConstraints: true,
        confirmRemoval: true
      })
      .expect(200);

    const r3ScriptRejected = await request(app)
      .post(`/api/v1/scopes/${userBAuth.currentScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .send({
        dinerIds: [userBAuth.accountId],
        servings: '2',
        cookDate: '2026-11-26'
      })
      .expect(200);
    expect(r3ScriptRejected.body.usedFallback).toBe(true);
    expect(JSON.stringify(r3ScriptRejected.body)).not.toContain('<script>');

    //    (b) Non-script HTML markup in AI candidate title/steps -> returned strictly as JSON + nosniff
    mockAiProvider.setBehavior({
      mode: 'RAW_OUTPUT',
      raw: {
        candidates: [
          {
            title: `Cà chua xào <img src=x onerror=alert(1)>`,
            baseServings: '2',
            ingredients: [{ name: 'Cà chua', quantity: '200', unitCode: 'g' }],
            steps: [`Đảo đều <b>2 phút</b> & tắt bếp.`]
          }
        ]
      }
    });
    const r3HtmlCandidate = await request(app)
      .post(`/api/v1/scopes/${userBAuth.currentScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .send({
        dinerIds: [userBAuth.accountId],
        servings: '2',
        cookDate: '2026-11-26'
      })
      .expect(200);
    expect(r3HtmlCandidate.headers['content-type']).toMatch(/application\/json/);
    expect(r3HtmlCandidate.headers['x-content-type-options']).toBe('nosniff');
    expect(r3HtmlCandidate.body.usedFallback).toBe(false);
    expect(r3HtmlCandidate.body.candidates[0].title).toBe(
      `Cà chua xào <img src=x onerror=alert(1)>`
    );
    mockAiProvider.setBehavior({ mode: 'DEFAULT' });

    // 5. `note` in O03 recordAlertAction -> stored safely, returned strictly as JSON, blocks secret-like evidence
    const alertId = await container.monitoringSink.raiseAlert({
      subsystem: 'AI',
      severity: 'WARNING',
      summary: 'Cảnh báo kiểm thử XSS',
      correlationId: 'sec-alert-xss'
    });
    expect(alertId).toBeTruthy();

    const o03Res = await request(app)
      .post(`/api/v1/admin/monitoring/alerts/${alertId}/actions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminAuth.cookieHeader)
      .set('X-CSRF-Token', adminAuth.csrfToken)
      .send({
        expectedVersion: 1,
        note: `Đã kiểm tra <img src=x onerror=alert('note')> & xác nhận`,
        newStatus: null
      })
      .expect(200);
    expect(o03Res.headers['content-type']).toMatch(/application\/json/);
    expect(o03Res.body.actions[0].note).toBe(
      `Đã kiểm tra <img src=x onerror=alert('note')> & xác nhận`
    );
  });

  it('never leaks password_hash, session/CSRF tokens, AI_API_KEY, or raw prompts in responses, AUDIT_EVENT, OPERATION_SAMPLE, or AI tables', async () => {
    let capturedOutboundBody = '';

    const httpAiProvider = new HttpJsonAIProvider({
      apiUrl: 'https://ai-provider.example.test/v1/suggest',
      apiKey: SENTINEL_AI_API_KEY,
      model: 'mock-culinary-v1',
      fetchFn: async (_url, init) => {
        capturedOutboundBody = typeof init?.body === 'string' ? init.body : '';
        // Simulate provider failure whose error string contains the secret API key
        throw new Error(`Upstream network rejected Authorization: Bearer ${SENTINEL_AI_API_KEY}`);
      }
    });

    const httpAiApp = createApp(
      createContainer(
        loadConfig({
          PORT: '3000',
          APP_BASE_URL: ALLOWED_ORIGIN,
          APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
          AI_PROVIDER_MODE: 'http',
          AI_API_URL: 'https://ai-provider.example.test/v1/suggest',
          AI_API_KEY: SENTINEL_AI_API_KEY,
          AI_MODEL: 'mock-culinary-v1',
          DATABASE_URL: testDbUrl,
          TEST_DATABASE_URL: testDbUrl,
          BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
        }),
        {
          pool,
          clock,
          aiProvider: httpAiProvider
        }
      )
    );

    // Trigger query with sensitive query params to verify OPERATION_SAMPLE strips query strings
    const sensitiveQuerySecret = 'QuerySecretValue_DoNotLog_777';
    await request(httpAiApp)
      .get(`/api/v1/catalog/options?kind=FOOD&q=${encodeURIComponent(sensitiveQuerySecret)}`)
      .set('Cookie', userBAuth.cookieHeader)
      .expect(200);

    // Trigger R3 through HttpJsonAIProvider
    const r3Res = await request(httpAiApp)
      .post(`/api/v1/scopes/${userBAuth.currentScopeId}/recipes/suggestions`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userBAuth.cookieHeader)
      .set('X-CSRF-Token', userBAuth.csrfToken)
      .send({
        dinerIds: [userBAuth.accountId],
        servings: '2',
        cookDate: '2026-11-26'
      })
      .expect(200);

    // Outbound AI payload must be strictly anonymized (zero UUIDs, zero emails, zero tokens)
    expect(capturedOutboundBody.length).toBeGreaterThan(0);
    expect(capturedOutboundBody).not.toContain(userBAuth.accountId);
    expect(capturedOutboundBody).not.toContain(userBAuth.currentScopeId!);
    expect(capturedOutboundBody).not.toContain('@');
    expect(capturedOutboundBody).not.toMatch(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
    );

    // Collect responses to inspect for forbidden secrets
    const sessionRes = await request(httpAiApp)
      .get('/api/v1/auth/session')
      .set('Cookie', userAAuth.cookieHeader)
      .expect(200);
    const accountsRes = await request(httpAiApp)
      .get('/api/v1/admin/accounts')
      .set('Cookie', adminAuth.cookieHeader)
      .expect(200);
    const dashboardRes = await request(httpAiApp)
      .get(
        '/api/v1/admin/monitoring/dashboard?from=2026-11-25T00:00:00.000Z&to=2026-11-27T00:00:00.000Z'
      )
      .set('Cookie', adminAuth.cookieHeader)
      .expect(200);

    const forbiddenSecrets = [
      ADMIN_PASSWORD,
      USER_A_PASSWORD,
      USER_B_PASSWORD,
      SENTINEL_AI_API_KEY,
      adminAuth.rawSessionToken,
      userAAuth.rawSessionToken,
      userBAuth.rawSessionToken,
      '$argon2id$',
      'password_hash'
    ];

    const combinedResponses = JSON.stringify({
      r3: r3Res.body,
      session: sessionRes.body,
      accounts: accountsRes.body,
      dashboard: dashboardRes.body
    });
    for (const secret of forbiddenSecrets) {
      expect(combinedResponses).not.toContain(secret);
    }

    // Wait briefly for asynchronous `res.on('finish')` OPERATION_SAMPLE writes to settle
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Inspect AUDIT_EVENT table: zero secrets, tokens, hashes, or raw allergy/constraint text
    const auditRows = await pool.query<{
      action_code: string;
      safe_details: string | null;
    }>('SELECT action_code, safe_details FROM audit_event');
    expect(auditRows.rows.length).toBeGreaterThan(0);

    const auditDump = JSON.stringify(auditRows.rows);
    for (const secret of [
      ...forbiddenSecrets,
      adminAuth.csrfToken,
      userAAuth.csrfToken,
      userBAuth.csrfToken,
      `<script>alert('xss-raw')</script>`
    ]) {
      expect(auditDump).not.toContain(secret);
    }

    // Inspect OPERATION_SAMPLE table: zero query params, zero UUIDs in operation_code, zero secrets
    const sampleRows = await pool.query<{
      subsystem: string;
      operation_code: string;
      correlation_id: string;
    }>('SELECT subsystem, operation_code, correlation_id FROM operation_sample');
    expect(sampleRows.rows.length).toBeGreaterThan(0);

    const sampleDump = JSON.stringify(sampleRows.rows);
    for (const secret of [...forbiddenSecrets, sensitiveQuerySecret]) {
      expect(sampleDump).not.toContain(secret);
    }
    for (const row of sampleRows.rows) {
      expect(row.operation_code).not.toContain('?');
      expect(row.operation_code).not.toMatch(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
      );
    }

    // Inspect AI_REQUEST & AI_CANDIDATE tables: no raw prompt column and zero leaked secrets
    const aiCols = await pool.query<{ column_name: string }>(
      `SELECT column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name IN ('ai_request', 'ai_candidate', 'ai_request_diner', 'ai_request_rule', 'ai_request_excluded_food')`
    );
    const colNames = aiCols.rows.map((c) => c.column_name);
    expect(colNames).not.toContain('prompt');
    expect(colNames).not.toContain('raw_prompt');
    expect(colNames).not.toContain('raw_response');

    const aiRequestRows = await pool.query('SELECT * FROM ai_request');
    const aiDump = JSON.stringify(aiRequestRows.rows);
    expect(aiDump).not.toContain(SENTINEL_AI_API_KEY);
  });

  it('verifies strict DIP package boundaries, 50 domain tables + 2 views, and 97 HTTP route registrations', async () => {
    // 1. Strict DIP check: `domain`, `contracts`, and `application` never import `adapters`, `presentation`, `bootstrap`, or `pg`
    for (const layer of ['domain', 'contracts', 'application']) {
      const files = collectTsFilesRecursively(path.resolve(process.cwd(), 'src', layer));
      expect(files.length).toBeGreaterThan(0);
      for (const filePath of files) {
        const content = fs.readFileSync(filePath, 'utf8');
        expect(content, `Forbidden upward/adapter import in ${filePath}`).not.toMatch(
          /from\s+['"][^'"]*(?:adapters|presentation|bootstrap)\//
        );
        expect(content, `Forbidden driver/framework import in ${filePath}`).not.toMatch(
          /from\s+['"](?:pg|express)['"]/
        );
      }
    }

    // `presentation` never imports `adapters`
    for (const filePath of collectTsFilesRecursively(path.resolve(process.cwd(), 'src/presentation'))) {
      expect(fs.readFileSync(filePath, 'utf8'), `Forbidden adapter import in ${filePath}`).not.toMatch(
        /from\s+['"][^'"]*adapters\//
      );
    }

    // `adapters` never import `presentation` or `bootstrap`; `adapters/sql` and `adapters/ai` never import `application`
    for (const adapterSubdir of ['sql', 'ai']) {
      const files = collectTsFilesRecursively(
        path.resolve(process.cwd(), 'src/adapters', adapterSubdir)
      );
      for (const filePath of files) {
        const content = fs.readFileSync(filePath, 'utf8');
        expect(content, `Forbidden import in ${filePath}`).not.toMatch(
          /from\s+['"][^'"]*(?:application|presentation|bootstrap)\//
        );
      }
    }

    // 2. Exact 97 HTTP operation registrations (92 + P01–P03 Web Push + 2 đơn vị tự tạo)
    const controllerFiles = collectTsFilesRecursively(
      path.resolve(process.cwd(), 'src/presentation/web/controllers')
    );
    let routeCount = 0;
    for (const filePath of controllerFiles) {
      const content = fs.readFileSync(filePath, 'utf8');
      const matches = content.match(/\brouter\.(?:get|post|put|patch|delete)\s*\(/g);
      routeCount += matches ? matches.length : 0;
    }
    expect(routeCount).toBe(97);

    // 3. Exact 50 domain tables (+ schema_migrations) and 2 views (`v_lot_balance`, `v_lot_state`)
    const tablesRes = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_type = 'BASE TABLE'
         AND table_name <> 'schema_migrations'
       ORDER BY table_name`
    );
    expect(tablesRes.rows.length).toBe(50);

    const viewsRes = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.views
       WHERE table_schema = 'public'
       ORDER BY table_name`
    );
    expect(viewsRes.rows.map((v) => v.table_name)).toEqual(['v_lot_balance', 'v_lot_state']);
  });
});
