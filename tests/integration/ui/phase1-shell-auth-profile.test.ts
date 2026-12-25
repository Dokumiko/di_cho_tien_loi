import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type SessionViewDto
} from '../../../src/presentation/web/client/api-client.js';
import {
  DEFAULT_UI_LIST_POLL_INTERVAL_MS,
  DEFAULT_UI_MONITOR_POLL_INTERVAL_MS,
  getClientRuntimeConfig
} from '../../../src/presentation/web/client/client-config.js';
import { escapeHtml } from '../../../src/presentation/web/client/dom-safe.js';
import { resolveRouteForSession } from '../../../src/presentation/web/client/router.js';
import { validateRegisterForm } from '../../../src/presentation/web/client/ui-01-register.js';
import { hasRemovedSavedConstraints } from '../../../src/presentation/web/client/ui-03-profile.js';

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

describe('T-08: Shared Shell & UI-01/UI-02/UI-03 (same-origin Express + Phase 1 API flow)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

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

    clock = new FixedClock('2026-11-25T04:00:00.000Z');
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
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('serves same-origin HTML, CSS, compiled client JS modules, and baseline security headers', async () => {
    const htmlRes = await request(app).get('/').expect(200);
    expect(htmlRes.headers['content-type']).toMatch(/text\/html/);
    expect(htmlRes.headers['x-content-type-options']).toBe('nosniff');
    expect(htmlRes.headers['x-frame-options']).toBe('DENY');
    expect(htmlRes.headers['referrer-policy']).toBe('same-origin');
    expect(htmlRes.headers['content-security-policy']).toContain("default-src 'self'");
    expect(htmlRes.headers['content-security-policy']).toContain("script-src 'self'");

    expect(htmlRes.text).toContain('<link rel="stylesheet" href="/styles.css">');
    expect(htmlRes.text).toContain('<script defer src="/client-config.js"></script>');
    expect(htmlRes.text).toContain('<script type="module" src="/client/shell.js"></script>');
    expect(htmlRes.text).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);

    const clientConfigRes = await request(app).get('/client-config.js').expect(200);
    expect(clientConfigRes.headers['content-type']).toMatch(/javascript/);
    expect(clientConfigRes.headers['cache-control']).toBe('no-store');
    expect(clientConfigRes.headers['content-security-policy']).toContain("script-src 'self'");
    expect(clientConfigRes.text).toContain('"uiListPollIntervalMs":2000');
    expect(clientConfigRes.text).toContain('"uiMonitorPollIntervalMs":60000');

    // Verify overridden AppConfig polling intervals propagate to `/client-config.js`
    const customConfig = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      UI_LIST_POLL_INTERVAL_MS: '4500',
      UI_MONITOR_POLL_INTERVAL_MS: '15000',
      AI_PROVIDER_TIMEOUT_MS: '25000'
    });
    const customContainer = createContainer(customConfig, { pool, clock });
    const customApp = createApp(customContainer);
    try {
      const customCfgRes = await request(customApp).get('/client-config.js').expect(200);
      expect(customCfgRes.text).toContain('"uiListPollIntervalMs":4500');
      expect(customCfgRes.text).toContain('"uiMonitorPollIntervalMs":15000');
      // Trình duyệt phải chờ lâu hơn máy chủ chờ AI, nếu không sẽ báo nhầm lỗi mạng
      expect(customCfgRes.text).toContain('"aiSuggestTimeoutMs":35000');
    } finally {
      await customContainer.close();
    }

    expect(getClientRuntimeConfig(undefined)).toEqual({
      uiListPollIntervalMs: DEFAULT_UI_LIST_POLL_INTERVAL_MS,
      uiMonitorPollIntervalMs: DEFAULT_UI_MONITOR_POLL_INTERVAL_MS
    });
    expect(
      getClientRuntimeConfig({ uiListPollIntervalMs: 4500, uiMonitorPollIntervalMs: 15000 })
    ).toEqual({
      uiListPollIntervalMs: 4500,
      uiMonitorPollIntervalMs: 15000
    });
    expect(
      getClientRuntimeConfig({ uiListPollIntervalMs: -5, uiMonitorPollIntervalMs: 'bad' })
    ).toEqual({
      uiListPollIntervalMs: DEFAULT_UI_LIST_POLL_INTERVAL_MS,
      uiMonitorPollIntervalMs: DEFAULT_UI_MONITOR_POLL_INTERVAL_MS
    });

    const cssRes = await request(app).get('/styles.css').expect(200);
    expect(cssRes.headers['content-type']).toMatch(/text\/css/);
    expect(cssRes.text).toContain('@media(max-width:600px)');
    expect(cssRes.text).toContain('.dialog-backdrop');

    const distClientDir = path.resolve(process.cwd(), 'dist/presentation/web/client');
    expect(fs.existsSync(path.join(distClientDir, 'shell.js'))).toBe(true);

    const clientModules = [
      'api-client.js',
      'client-config.js',
      'dom-safe.js',
      'router.js',
      'shell.js',
      'ui-01-register.js',
      'ui-02-login.js',
      'ui-03-profile.js'
    ];
    for (const fileName of clientModules) {
      const modRes = await request(app).get(`/client/${fileName}`).expect(200);
      expect(modRes.headers['content-type']).toMatch(/javascript/);
    }
  });

  it('verifies client XSS escaping, register validation, constraint removal detection, and ST-00 role routing', () => {
    expect(escapeHtml(`<script>alert("x") & 'y'</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot;) &amp; &#39;y&#39;&lt;/script&gt;'
    );

    const invalidReg = validateRegisterForm({
      displayName: ' ',
      username: 'ab',
      email: 'not-an-email',
      password: 'short',
      confirmPassword: 'different'
    });
    expect(invalidReg.valid).toBe(false);
    expect(Object.keys(invalidReg.fieldErrors)).toEqual([
      'displayName',
      'username',
      'email',
      'password',
      'confirmPassword'
    ]);

    const tooLongPw = 'a'.repeat(73);
    const overMaxReg = validateRegisterForm({
      displayName: 'Minh Anh',
      username: 'minhanh',
      email: 'minh@example.invalid',
      password: tooLongPw,
      confirmPassword: tooLongPw
    });
    expect(overMaxReg.valid).toBe(false);
    expect(overMaxReg.fieldErrors.password).toBeDefined();

    const savedConstraints = [
      { ruleId: SEED_IDS.rules.allergyPeanut, rawValue: null, strength: 'HARD' as const }
    ];
    expect(
      hasRemovedSavedConstraints(savedConstraints, [
        { ruleId: SEED_IDS.rules.allergyPeanut, rawValue: null, strength: 'HARD' }
      ])
    ).toBe(false);
    expect(hasRemovedSavedConstraints(savedConstraints, [])).toBe(true);

    // Guest routing
    expect(resolveRouteForSession('#/profile', null)).toBe('ui-02');
    expect(resolveRouteForSession('#/register', null)).toBe('ui-01');

    const userSession: SessionViewDto = {
      account: {
        accountId: randomUUID(),
        displayName: 'Minh Anh',
        role: 'USER',
        status: 'ACTIVE'
      },
      expiresAt: '2026-11-26T04:00:00.000Z',
      csrfToken: 'csrf-user',
      currentScopeId: randomUUID(),
      scopes: [{ scopeId: randomUUID(), type: 'PERSONAL', label: 'Cá nhân' }]
    };
    expect(resolveRouteForSession('', userSession)).toBe('home');
    expect(resolveRouteForSession('#/profile', userSession)).toBe('ui-03');
    expect(resolveRouteForSession('#/admin/catalog', userSession)).toBe('home');

    const adminSession: SessionViewDto = {
      account: {
        accountId: randomUUID(),
        displayName: 'Quản trị',
        role: 'ADMIN',
        status: 'ACTIVE'
      },
      expiresAt: '2026-11-26T04:00:00.000Z',
      csrfToken: 'csrf-admin',
      currentScopeId: null,
      scopes: []
    };
    // T08: admin mặc định vào Kiểm duyệt (ui-18), spec mục 6.
    expect(resolveRouteForSession('', adminSession)).toBe('ui-18');
    expect(resolveRouteForSession('#/lists', adminSession)).toBe('ui-18');
    expect(resolveRouteForSession('#/profile', adminSession)).toBe('ui-18');
    expect(resolveRouteForSession('#/admin/accounts', adminSession)).toBe('ui-19');
  });

  it('verifies ApiClient keeps csrfToken in RAM only, handles 401/404/429, and surfaces network error on logout', async () => {
    const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] =
      [];
    let unauthTriggered = 0;
    let accessRejectedTriggered = 0;

    const client = new ApiClient({
      hooks: {
        onUnauthenticated: () => {
          unauthTriggered += 1;
        },
        onAccessRejected: () => {
          accessRejectedTriggered += 1;
        }
      },
      fetchImpl: async (input, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        calls.push({
          url: input,
          method: init?.method ?? 'GET',
          headers,
          body: typeof init?.body === 'string' ? init.body : undefined
        });

        if (input === '/api/v1/auth/login') {
          return new Response(
            JSON.stringify({
              account: {
                accountId: 'acc-1',
                displayName: 'Test',
                role: 'USER',
                status: 'ACTIVE'
              },
              expiresAt: '2026-11-26T00:00:00.000Z',
              csrfToken: 'ram-only-token',
              currentScopeId: 'scope-1',
              scopes: [{ scopeId: 'scope-1', type: 'PERSONAL', label: 'Cá nhân' }]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (input === '/api/v1/me/profile' && init?.method === 'PUT') {
          return new Response(
            JSON.stringify({ code: 'NOT_FOUND', message: 'Không thấy' }),
            { status: 404, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (input === '/api/v1/me/scopes') {
          return new Response(
            JSON.stringify({ code: 'UNAUTHENTICATED', message: 'Hết phiên' }),
            { status: 401, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (input === '/api/v1/auth/logout') {
          throw new TypeError('Failed to fetch');
        }

        return new Response(
          JSON.stringify({ code: 'RATE_LIMITED', message: 'Chờ' }),
          {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '45' }
          }
        );
      }
    });

    expect(client.hasCsrfToken()).toBe(false);
    await client.login({ identifier: 'u', password: 'Password123!' });
    expect(client.hasCsrfToken()).toBe(true);

    // 404 triggers onAccessRejected and sends X-CSRF-Token header
    await expect(
      client.updateProfile({
        expectedVersion: 1,
        displayName: 'A',
        constraints: [],
        confirmConstraints: true,
        confirmRemoval: false
      })
    ).rejects.toBeInstanceOf(ApiHttpError);
    expect(accessRejectedTriggered).toBe(1);
    expect(calls[1]?.headers['X-CSRF-Token']).toBe('ram-only-token');

    // 401 clears RAM csrfToken and triggers onUnauthenticated
    await expect(client.listScopes()).rejects.toBeInstanceOf(ApiHttpError);
    expect(unauthTriggered).toBe(1);
    expect(client.hasCsrfToken()).toBe(false);

    // Network failure on logout throws ApiNetworkError and sends no body
    await expect(client.logout()).rejects.toBeInstanceOf(ApiNetworkError);
    expect(calls[3]?.body).toBeUndefined();

    // 429 preserves Retry-After
    let rateErr: unknown;
    try {
      await client.register({
        displayName: 'A',
        username: 'aaa',
        email: 'a@b.c',
        password: 'Password123!',
        confirmPassword: 'Password123!'
      });
    } catch (e) {
      rateErr = e;
    }
    expect(rateErr).toBeInstanceOf(ApiHttpError);
    expect((rateErr as ApiHttpError).retryAfterSec).toBe(45);
  });

  it('executes full Phase 1 web scenario: A01 -> A02 -> A04 -> K01 -> A05/A06 -> A07/A08 -> A26/A27 -> A03 -> ADMIN A02', async () => {
    // 1. A01 Register (no auto-login cookie)
    const registerRes = await request(app)
      .post('/api/v1/auth/register')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        displayName: 'Minh Anh UI',
        username: 'minhanh_ui08',
        email: 'minhanh.ui08@example.invalid',
        password: 'ValidPassword123!',
        confirmPassword: 'ValidPassword123!'
      })
      .expect(201);

    expect(registerRes.body.nextAction).toBe('LOGIN');
    expect(registerRes.headers['set-cookie']).toBeUndefined();
    const accountId = registerRes.body.accountId as string;
    const personalScopeId = registerRes.body.personalScopeId as string;

    // Seed an active family group membership so UI-03 scope switch + [BT-R01] grant panel can be exercised end-to-end
    const groupId = randomUUID();
    const groupScopeId = groupId;
    await pool.query(
      `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id, inventory_version, version_no)
       VALUES ($1, 'GROUP', NULL, 1, 1)`,
      [groupScopeId]
    );
    await pool.query(
      `INSERT INTO family_group (group_id, name, description, status, created_by, version_no)
       VALUES ($1, 'Gia đình UI03', NULL, 'ACTIVE', $2, 1)`,
      [groupId, accountId]
    );
    await pool.query(
      `INSERT INTO group_member (group_id, account_id, membership_status, is_leader, version_no)
       VALUES ($1, $2, 'ACTIVE', TRUE, 1)`,
      [groupId, accountId]
    );

    // 2. A02 Login
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        identifier: 'minhanh_ui08',
        password: 'ValidPassword123!'
      })
      .expect(200);

    const cookie = extractCookiePair(loginRes.headers['set-cookie'], 'dctl_sid');
    const csrfToken = loginRes.body.csrfToken as string;
    expect(loginRes.body.account.role).toBe('USER');
    expect(loginRes.body.currentScopeId).toBe(personalScopeId);
    expect(loginRes.body.scopes).toHaveLength(2);

    // 3. A04 Get Session
    const sessionRes = await request(app)
      .get('/api/v1/auth/session')
      .set('Cookie', cookie)
      .expect(200);
    expect(sessionRes.body.account.accountId).toBe(accountId);
    expect(sessionRes.body.csrfToken).toBe(csrfToken);

    // 4. K01 Lookup dietary rules
    const k01Res = await request(app)
      .get('/api/v1/catalog/options?kind=DIETARY_RULE&page=1&pageSize=20')
      .set('Cookie', cookie)
      .expect(200);
    expect(k01Res.body.items.length).toBeGreaterThanOrEqual(1);
    const peanutRule = (k01Res.body.items as Array<{ id: string; ruleKind?: string }>).find(
      (item) => item.id === SEED_IDS.rules.allergyPeanut
    );
    expect(peanutRule?.ruleKind).toBe('ALLERGEN');

    // 5. A05 Get Profile -> A06 Update Profile
    const profileRes = await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', cookie)
      .expect(200);
    expect(profileRes.body.version).toBe(1);

    const updateProfileRes = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'Minh Anh Cập Nhật',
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
    expect(updateProfileRes.body.version).toBe(2);
    expect(updateProfileRes.body.displayName).toBe('Minh Anh Cập Nhật');
    expect(updateProfileRes.body.constraints).toHaveLength(1);

    // 6. A07 List Scopes -> A08 Switch Scope to group and back
    const scopesRes = await request(app)
      .get('/api/v1/me/scopes')
      .set('Cookie', cookie)
      .expect(200);
    expect(scopesRes.body.profileVersion).toBe(2);

    const switchToGroupRes = await request(app)
      .put('/api/v1/me/current-scope')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        scopeId: groupScopeId,
        expectedVersion: scopesRes.body.profileVersion
      })
      .expect(200);
    expect(switchToGroupRes.body.currentScopeId).toBe(groupScopeId);

    // 7. A26 List Grants -> A27 Set Grant [BT-R01]
    const grantsRes = await request(app)
      .get('/api/v1/me/profile/grants')
      .set('Cookie', cookie)
      .expect(200);
    expect(grantsRes.body.items).toHaveLength(1);
    expect(grantsRes.body.items[0].granted).toBe(false);

    const grantAllowRes = await request(app)
      .put(`/api/v1/me/profile/grants/${groupScopeId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        granted: true,
        expectedVersion: grantsRes.body.profileVersion
      })
      .expect(200);
    expect(grantAllowRes.body.granted).toBe(true);
    expect(grantAllowRes.body.grantVersion).toBe(1);

    const switchBackRes = await request(app)
      .put('/api/v1/me/current-scope')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        scopeId: personalScopeId,
        expectedVersion: grantAllowRes.body.profileVersion
      })
      .expect(200);
    expect(switchBackRes.body.currentScopeId).toBe(personalScopeId);

    // 8. A03 Logout (empty body, valid CSRF) -> session invalidated
    await request(app)
      .post('/api/v1/auth/logout')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', cookie)
      .set('X-CSRF-Token', csrfToken)
      .expect(204);

    await request(app)
      .get('/api/v1/auth/session')
      .set('Cookie', cookie)
      .expect(401);

    // 9. ADMIN login -> separate ADMIN shell (no scope bar / inventory scope)
    const adminLoginRes = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        identifier: 'admin',
        password: ADMIN_PASSWORD
      })
      .expect(200);

    expect(adminLoginRes.body.account.role).toBe('ADMIN');
    expect(adminLoginRes.body.currentScopeId).toBeNull();
    expect(adminLoginRes.body.scopes).toEqual([]);
  });
});
