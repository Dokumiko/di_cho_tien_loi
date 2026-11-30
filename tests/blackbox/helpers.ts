import fs from 'node:fs';
import type { Express } from 'express';
import type { Pool } from 'pg';
import request, { type Response as SupertestResponse } from 'supertest';
import { runMigrations } from '../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../src/adapters/sql/pool.js';
import { seedDatabase } from '../../src/adapters/sql/seed.js';
import { createApp } from '../../src/bootstrap/app.js';
import { loadConfig } from '../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../src/bootstrap/container.js';
import { FixedClock } from '../helpers/fixed-clock.js';

export const ALLOWED_ORIGIN = 'http://localhost:3000';
export const ADMIN_USERNAME = 'admin';
export const ADMIN_EMAIL = 'admin@dichotienloi.local';
export const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';

export function loadTestDatabaseUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL must be configured for black-box DB tests.');
  }
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to run destructive test setup on non-test DB: ${dbName}`);
  }
  return url;
}

export interface BlackboxTestEnv {
  readonly pool: Pool;
  readonly clock: FixedClock;
  readonly container: AppContainer;
  readonly app: Express;
  resetDbAndSeed(nowIso?: string): Promise<void>;
  close(): Promise<void>;
}

export async function createBlackboxTestEnv(
  initialIso = '2026-11-20T02:00:00.000Z',
  envOverrides: Record<string, string> = {}
): Promise<BlackboxTestEnv> {
  const testDbUrl = loadTestDatabaseUrl();
  const pool = createPgPool({ connectionString: testDbUrl });
  await verifyDatabaseUtf8(pool);

  const clock = new FixedClock(initialIso);

  const resetDbAndSeed = async (nowIso?: string): Promise<void> => {
    if (nowIso) {
      clock.setNow(nowIso);
    }
    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);
    await seedDatabase(pool, {
      username: ADMIN_USERNAME,
      email: ADMIN_EMAIL,
      password: ADMIN_PASSWORD
    });
  };

  await resetDbAndSeed(initialIso);

  const config = loadConfig({
    PORT: '3000',
    APP_BASE_URL: ALLOWED_ORIGIN,
    APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
    DATABASE_URL: testDbUrl,
    TEST_DATABASE_URL: testDbUrl,
    BOOTSTRAP_ADMIN_USERNAME: ADMIN_USERNAME,
    BOOTSTRAP_ADMIN_EMAIL: ADMIN_EMAIL,
    BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
    ...envOverrides
  });

  const container = createContainer(config, { pool, clock });
  const app = createApp(container);

  return {
    pool,
    clock,
    container,
    app,
    resetDbAndSeed,
    async close(): Promise<void> {
      await container.close();
      await pool.end();
    }
  };
}

export interface RequestOptions {
  readonly headers?: Record<string, string>;
  readonly idempotencyKey?: string;
  readonly omitCsrf?: boolean;
  readonly origin?: string | null;
}

export class BlackboxHttpClient {
  public cookie: string | null = null;
  public csrfToken: string | null = null;
  public accountId: string | null = null;
  public personalScopeId: string | null = null;

  constructor(
    private readonly app: Express,
    private readonly defaultIp?: string
  ) {}

  private applyCommon(
    req: request.Test,
    method: string,
    opts: RequestOptions = {}
  ): request.Test {
    const isMutating = method !== 'GET' && method !== 'HEAD';
    if (opts.origin !== null) {
      const originVal = opts.origin ?? (isMutating ? ALLOWED_ORIGIN : undefined);
      if (originVal !== undefined) {
        req.set('Origin', originVal);
      }
    }
    if (this.defaultIp) {
      req.set('X-Forwarded-For', this.defaultIp);
    }
    if (this.cookie) {
      req.set('Cookie', this.cookie);
    }
    if (isMutating && !opts.omitCsrf && this.csrfToken) {
      req.set('X-CSRF-Token', this.csrfToken);
    }
    if (opts.idempotencyKey !== undefined) {
      req.set('Idempotency-Key', opts.idempotencyKey);
    }
    if (opts.headers) {
      for (const [k, v] of Object.entries(opts.headers)) {
        req.set(k, v);
      }
    }
    return req;
  }

  private captureSessionFromResponse(res: SupertestResponse): void {
    const setCookies = res.headers['set-cookie'];
    const list = Array.isArray(setCookies)
      ? setCookies
      : typeof setCookies === 'string'
        ? [setCookies]
        : [];
    for (const raw of list) {
      if (raw.startsWith('dctl_sid=')) {
        const pair = raw.split(';')[0]!;
        const val = pair.slice('dctl_sid='.length);
        this.cookie = val.length > 0 ? pair : null;
      }
    }
    if (res.body && typeof res.body === 'object' && typeof res.body.csrfToken === 'string') {
      this.csrfToken = res.body.csrfToken;
    }
  }

  async get(url: string, opts?: RequestOptions): Promise<SupertestResponse> {
    const res = await this.applyCommon(request(this.app).get(url), 'GET', opts);
    this.captureSessionFromResponse(res);
    return res;
  }

  async post(url: string, body?: unknown, opts?: RequestOptions): Promise<SupertestResponse> {
    const req = this.applyCommon(request(this.app).post(url), 'POST', opts);
    const res = body !== undefined ? await req.send(body as object) : await req;
    this.captureSessionFromResponse(res);
    return res;
  }

  async put(url: string, body?: unknown, opts?: RequestOptions): Promise<SupertestResponse> {
    const req = this.applyCommon(request(this.app).put(url), 'PUT', opts);
    const res = body !== undefined ? await req.send(body as object) : await req;
    this.captureSessionFromResponse(res);
    return res;
  }

  async patch(url: string, body?: unknown, opts?: RequestOptions): Promise<SupertestResponse> {
    const req = this.applyCommon(request(this.app).patch(url), 'PATCH', opts);
    const res = body !== undefined ? await req.send(body as object) : await req;
    this.captureSessionFromResponse(res);
    return res;
  }

  async delete(url: string, opts?: RequestOptions): Promise<SupertestResponse> {
    const res = await this.applyCommon(request(this.app).delete(url), 'DELETE', opts);
    this.captureSessionFromResponse(res);
    return res;
  }

  async registerAndLogin(user: {
    displayName: string;
    username: string;
    email: string;
    password: string;
  }): Promise<{
    registerRes: SupertestResponse;
    loginRes: SupertestResponse;
    accountId: string;
    personalScopeId: string;
  }> {
    const registerRes = await this.post('/api/v1/auth/register', {
      displayName: user.displayName,
      username: user.username,
      email: user.email,
      password: user.password,
      confirmPassword: user.password
    });
    if (registerRes.status !== 201) {
      throw new Error(
        `Expected 201 on register for ${user.username}, got ${registerRes.status}: ${JSON.stringify(registerRes.body)}`
      );
    }

    const loginRes = await this.post('/api/v1/auth/login', {
      identifier: user.username,
      password: user.password
    });
    if (loginRes.status !== 200) {
      throw new Error(
        `Expected 200 on login for ${user.username}, got ${loginRes.status}: ${JSON.stringify(loginRes.body)}`
      );
    }

    this.accountId = registerRes.body.accountId;
    this.personalScopeId = registerRes.body.personalScopeId;

    return {
      registerRes,
      loginRes,
      accountId: registerRes.body.accountId as string,
      personalScopeId: registerRes.body.personalScopeId as string
    };
  }

  async loginAsAdmin(): Promise<SupertestResponse> {
    const res = await this.post('/api/v1/auth/login', {
      identifier: ADMIN_USERNAME,
      password: ADMIN_PASSWORD
    });
    if (res.status !== 200) {
      throw new Error(`Admin login failed (${res.status}): ${JSON.stringify(res.body)}`);
    }
    this.accountId = res.body.account.accountId;
    return res;
  }
}
