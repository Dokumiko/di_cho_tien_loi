import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import argon2 from 'argon2';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { PostgresAuditAdapter } from '../../../src/adapters/sql/pg-audit-adapter.js';
import { PostgresContentFlagAdapter } from '../../../src/adapters/sql/pg-content-flag-adapter.js';
import { PostgresMonitoringSinkAdapter } from '../../../src/adapters/sql/pg-monitoring-sink.js';
import { getPgClient, PostgresTransactionManager } from '../../../src/adapters/sql/pg-tx-manager.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { runTtlCleanup } from '../../../src/adapters/sql/ttl-cleanup.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer } from '../../../src/bootstrap/container.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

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

describe('T-04: Seed ADMIN (GT-01), infrastructure adapters, TTL cleanup & bootstrap', () => {
  let pool: Pool;
  let testDbUrl: string;
  let adminAccountId: string;

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
    }
  });

  it('rejects empty, <8-byte, and >72-byte UTF-8 admin passwords before seeding', async () => {
    const invalidPasswords = [
      '',
      '1234567', // 7 bytes
      'a'.repeat(73), // 73 ASCII bytes
      'á'.repeat(37) // 37 * 2 = 74 UTF-8 bytes
    ];

    for (const password of invalidPasswords) {
      await expect(
        seedDatabase(pool, {
          username: 'admin',
          email: 'admin@dichotienloi.local',
          password
        })
      ).rejects.toMatchObject({
        statusCode: 422,
        code: 'VALIDATION_FAILED'
      });
    }

    const countRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM account WHERE system_role = 'ADMIN'`
    );
    expect(Number(countRes.rows[0]?.count)).toBe(0);
  });

  it('seeds exactly 1 ADMIN (Argon2id, no data_scope) and minimal catalog idempotently', async () => {
    const adminPassword = 'Admin#2026!ValidPassword';
    const first = await seedDatabase(pool, {
      username: 'Admin',
      email: 'Admin@DiChoTienLoi.Local',
      password: adminPassword
    });
    expect(first.adminCreated).toBe(true);
    adminAccountId = first.adminAccountId;

    // Second run must be idempotent and still keep exactly 1 ADMIN
    const second = await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: adminPassword
    });
    expect(second.adminCreated).toBe(false);
    expect(second.adminAccountId).toBe(first.adminAccountId);

    const adminRows = await pool.query<{
      account_id: string;
      username: string;
      email: string;
      password_hash: string;
      system_role: string;
      status: string;
    }>(`SELECT account_id, username, email, password_hash, system_role, status FROM account WHERE system_role = 'ADMIN'`);
    expect(adminRows.rows).toHaveLength(1);
    const admin = adminRows.rows[0]!;
    expect(admin.username).toBe('admin');
    expect(admin.email).toBe('admin@dichotienloi.local');
    expect(admin.status).toBe('ACTIVE');
    expect(admin.password_hash.startsWith('$argon2id$')).toBe(true);
    expect(await argon2.verify(admin.password_hash, adminPassword)).toBe(true);

    // GT-01: Admin has NO personal inventory DATA_SCOPE
    const scopeRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM data_scope WHERE personal_owner_id = $1`,
      [admin.account_id]
    );
    expect(Number(scopeRes.rows[0]?.count)).toBe(0);

    // Minimal catalog verification ("Khác", units, identity conversions factor=1, foods, rules, curated recipes)
    const otherCat = await pool.query<{ name: string }>(
      `SELECT name FROM food_category WHERE code = 'OTHER'`
    );
    expect(otherCat.rows[0]?.name).toBe('Khác');

    const identityConv = await pool.query<{ factor: string }>(
      `SELECT factor::text AS factor FROM unit_conversion WHERE conversion_id = $1`,
      [SEED_IDS.conversions.gToG]
    );
    expect(identityConv.rows[0]?.factor).toBe('1.000000000000');

    const recipeCount = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM recipe WHERE origin = 'CURATED' AND status = 'ACTIVE'`
    );
    expect(Number(recipeCount.rows[0]?.count)).toBe(Object.keys(SEED_IDS.recipes).length / 2);
  });

  it('commits and rolls back atomically across TransactionManager, AuditPort (filtered) & ContentFlagPort', async () => {
    const clock = new FixedClock('2026-11-24T10:00:00.000Z');
    const txManager = new PostgresTransactionManager(pool);
    const auditPort = new PostgresAuditAdapter(clock);
    const contentFlagPort = new PostgresContentFlagAdapter(clock);

    const committedTargetId = randomUUID();
    const rolledBackTargetId = randomUUID();

    // 1. Successful transaction commits audit (with sensitive fields stripped) + PENDING moderation case
    const createdCaseId = await txManager.withTransaction(async (tx) => {
      await auditPort.append(tx, {
        actorAccountId: adminAccountId,
        scopeId: null,
        action: 'TEST_COMMIT',
        targetType: 'SHOPPING_ITEM',
        targetId: committedTargetId,
        targetVersion: 1,
        correlationId: 'corr-commit-1',
        metadata: {
          safeKey: 'ok',
          count: 3,
          password: 'should-be-stripped',
          csrfToken: 'should-be-stripped',
          allergyDetail: 'should-be-stripped',
          promptText: 'should-be-stripped'
        }
      });

      return contentFlagPort.flagPending(tx, {
        submittedBy: adminAccountId,
        scopeId: null,
        targetType: 'SHOPPING_ITEM',
        targetId: committedTargetId,
        targetVersion: 1,
        rawValue: '  Rau đặc sản lạ  '
      });
    });

    const auditRes = await pool.query<{ safe_details: string; correlation_id: string }>(
      `SELECT safe_details, correlation_id FROM audit_event WHERE target_id = $1`,
      [committedTargetId]
    );
    expect(auditRes.rows).toHaveLength(1);
    expect(auditRes.rows[0]!.correlation_id).toBe('corr-commit-1');
    const parsedDetails = JSON.parse(auditRes.rows[0]!.safe_details) as Record<string, unknown>;
    expect(parsedDetails).toEqual({ safeKey: 'ok', count: 3 });

    const caseRes = await pool.query<{ status: string; raw_value: string }>(
      `SELECT status, raw_value FROM moderation_case WHERE case_id = $1`,
      [createdCaseId]
    );
    expect(caseRes.rows[0]).toEqual({ status: 'PENDING', raw_value: 'Rau đặc sản lạ' });

    // 2. Failing transaction rolls back BOTH audit_event and moderation_case
    await expect(
      txManager.withTransaction(async (tx) => {
        await auditPort.append(tx, {
          actorAccountId: adminAccountId,
          scopeId: null,
          action: 'TEST_ROLLBACK',
          targetType: 'SHOPPING_ITEM',
          targetId: rolledBackTargetId,
          correlationId: 'corr-rollback-1'
        });

        await contentFlagPort.flagPending(tx, {
          submittedBy: adminAccountId,
          scopeId: null,
          targetType: 'SHOPPING_ITEM',
          targetId: rolledBackTargetId,
          targetVersion: 1,
          rawValue: 'Should rollback'
        });

        throw new Error('Simulated failure before commit');
      })
    ).rejects.toThrow('Simulated failure before commit');

    const rolledBackAudit = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM audit_event WHERE target_id = $1`,
      [rolledBackTargetId]
    );
    const rolledBackCase = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM moderation_case WHERE target_id = $1`,
      [rolledBackTargetId]
    );
    expect(Number(rolledBackAudit.rows[0]?.count)).toBe(0);
    expect(Number(rolledBackCase.rows[0]?.count)).toBe(0);
  });

  it('isolates MonitoringSink failures so telemetry errors never break a business transaction', async () => {
    const clock = new FixedClock('2026-11-24T10:05:00.000Z');
    const healthySink = new PostgresMonitoringSinkAdapter(pool, clock);

    await healthySink.recordSample({
      subsystem: 'SHOPPING',
      operationCode: 'S11',
      responseMs: 42,
      outcome: 'SUCCESS',
      correlationId: 'corr-mon-1'
    });
    const alertId = await healthySink.raiseAlert({
      subsystem: 'INT01',
      severity: 'WARNING',
      summary: 'Test alert',
      correlationId: 'corr-mon-2'
    });
    expect(alertId).toBeTruthy();

    // Faulty pool simulating telemetry outage
    const capturedErrors: string[] = [];
    const faultyPool = {
      query: async () => {
        throw new Error('Simulated telemetry DB outage');
      }
    } as unknown as Pool;
    const faultySink = new PostgresMonitoringSinkAdapter(faultyPool, clock, {
      onInternalError: (_err, op) => capturedErrors.push(op)
    });

    const txManager = new PostgresTransactionManager(pool);
    const auditPort = new PostgresAuditAdapter(clock);
    const targetId = randomUUID();

    await txManager.withTransaction(async (tx) => {
      await auditPort.append(tx, {
        actorAccountId: adminAccountId,
        scopeId: null,
        action: 'BUSINESS_TX_WITH_BROKEN_SINK',
        targetType: 'ACCOUNT',
        targetId,
        correlationId: 'corr-mon-3'
      });

      // Must NOT throw or abort TX
      await faultySink.recordSample({
        subsystem: 'SHOPPING',
        operationCode: 'S11',
        responseMs: 15,
        outcome: 'SUCCESS',
        correlationId: 'corr-mon-3'
      });
      const failedAlert = await faultySink.raiseAlert({
        subsystem: 'SHOPPING',
        severity: 'ERROR',
        summary: 'Should swallow error',
        correlationId: 'corr-mon-3'
      });
      expect(failedAlert).toBeNull();
    });

    expect(capturedErrors).toEqual(['recordSample', 'raiseAlert']);

    // Business TX still committed cleanly
    const persisted = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM audit_event WHERE target_id = $1`,
      [targetId]
    );
    expect(Number(persisted.rows[0]?.count)).toBe(1);
  });

  it('runs TTL cleanup per Q7 without deleting AI_CANDIDATE referenced by MEAL_DISH or RECIPE, nor AUDIT_EVENT', async () => {
    const now = new FixedClock('2026-11-24T12:00:00.000Z');
    const oldDate = '2026-09-01T00:00:00.000Z'; // > 30 days ago
    const oldSessionExpiry = '2026-11-01T00:00:00.000Z'; // > 7 days ago
    const recentDate = '2026-11-23T00:00:00.000Z';

    const userId = randomUUID();
    const scopeId = randomUUID();
    const txManager = new PostgresTransactionManager(pool);

    const oldSessionId = randomUUID();
    const activeSessionId = randomUUID();
    const oldSampleId = randomUUID();
    const recentSampleId = randomUUID();

    const unrefReqId = randomUUID();
    const unrefCandId = randomUUID();

    const dishRefReqId = randomUUID();
    const dishRefCandId = randomUUID();

    const recipeRefReqId = randomUUID();
    const recipeRefCandId = randomUUID();

    const oldAuditId = randomUUID();

    await txManager.withTransaction(async (tx) => {
      const client = getPgClient(tx);

      // Create a normal user + personal scope for AI/plan/recipe ownership
      await client.query(
        `INSERT INTO account (account_id, username, email, password_hash, system_role, status, version_no)
         VALUES ($1, 'ttl_user', 'ttl_user@example.com', 'hash_placeholder', 'USER', 'ACTIVE', 1)`,
        [userId]
      );
      await client.query(
        `INSERT INTO data_scope (scope_id, scope_type, personal_owner_id, inventory_version, version_no)
         VALUES ($1, 'PERSONAL', $2, 1, 1)`,
        [scopeId, userId]
      );

      // Sessions: 1 expired >7d ago, 1 active
      await client.query(
        `INSERT INTO access_session (session_id, account_id, token_hash, created_at, expires_at)
         VALUES ($1, $2, 'tok-old', '2026-10-31T00:00:00.000Z', $3)`,
        [oldSessionId, userId, oldSessionExpiry]
      );
      await client.query(
        `INSERT INTO access_session (session_id, account_id, token_hash, created_at, expires_at)
         VALUES ($1, $2, 'tok-active', $3, '2026-11-25T12:00:00.000Z')`,
        [activeSessionId, userId, recentDate]
      );

      // Operation samples: 1 old (>30d), 1 recent
      await client.query(
        `INSERT INTO operation_sample (sample_id, subsystem, operation_code, observed_at, response_ms, outcome, correlation_id)
         VALUES ($1, 'AI', 'R3', $2, 100, 'SUCCESS', 'c-old')`,
        [oldSampleId, oldDate]
      );
      await client.query(
        `INSERT INTO operation_sample (sample_id, subsystem, operation_code, observed_at, response_ms, outcome, correlation_id)
         VALUES ($1, 'AI', 'R3', $2, 100, 'SUCCESS', 'c-recent')`,
        [recentSampleId, recentDate]
      );

      // Old audit_event (>30d) — MUST NOT be deleted by TTL
      await client.query(
        `INSERT INTO audit_event (audit_id, actor_id, scope_id, action_code, target_type, target_id, correlation_id, occurred_at)
         VALUES ($1, $2, $3, 'OLD_AUDIT', 'ACCOUNT', $2, 'c-audit-old', $4)`,
        [oldAuditId, userId, scopeId, oldDate]
      );

      // 3 old AI requests (>30d):
      // (a) Unreferenced -> MUST be deleted
      await client.query(
        `INSERT INTO ai_request (request_id, requested_by, scope_id, servings, started_at, completed_at, inventory_version, status, used_fallback, correlation_id)
         VALUES ($1, $2, $3, 2, $4, $4, 1, 'SUCCEEDED', FALSE, 'c-ai-1')`,
        [unrefReqId, userId, scopeId, oldDate]
      );
      await client.query(
        `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, title, base_servings, instructions, validation_status, checked_at)
         VALUES ($1, $2, 1, 'AI', 'Unref dish', 2, '["Buoc 1"]'::jsonb, 'ACCEPTED', $3)`,
        [unrefCandId, unrefReqId, oldDate]
      );

      // (b) Referenced by MEAL_DISH -> MUST be preserved
      await client.query(
        `INSERT INTO ai_request (request_id, requested_by, scope_id, servings, started_at, completed_at, inventory_version, status, used_fallback, correlation_id)
         VALUES ($1, $2, $3, 2, $4, $4, 1, 'SUCCEEDED', FALSE, 'c-ai-2')`,
        [dishRefReqId, userId, scopeId, oldDate]
      );
      await client.query(
        `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, title, base_servings, instructions, validation_status, checked_at)
         VALUES ($1, $2, 1, 'AI', 'Plan dish', 2, '["Buoc 1"]'::jsonb, 'ACCEPTED', $3)`,
        [dishRefCandId, dishRefReqId, oldDate]
      );
      const planId = randomUUID();
      const slotId = randomUUID();
      await client.query(
        `INSERT INTO meal_plan (plan_id, scope_id, created_by, plan_type, start_date, end_date, status, version_no)
         VALUES ($1, $2, $3, 'DAY', '2026-09-02', '2026-09-02', 'CONFIRMED', 1)`,
        [planId, scopeId, userId]
      );
      await client.query(
        `INSERT INTO meal_slot (slot_id, plan_id, meal_date, meal_type)
         VALUES ($1, $2, '2026-09-02', 'LUNCH')`,
        [slotId, planId]
      );
      await client.query(
        `INSERT INTO meal_dish (dish_id, slot_id, recipe_version_id, candidate_id, servings)
         VALUES ($1, $2, NULL, $3, 2)`,
        [randomUUID(), slotId, dishRefCandId]
      );

      // (c) Referenced by RECIPE.source_candidate_id -> MUST be preserved
      await client.query(
        `INSERT INTO ai_request (request_id, requested_by, scope_id, servings, started_at, completed_at, inventory_version, status, used_fallback, correlation_id)
         VALUES ($1, $2, $3, 2, $4, $4, 1, 'SUCCEEDED', FALSE, 'c-ai-3')`,
        [recipeRefReqId, userId, scopeId, oldDate]
      );
      await client.query(
        `INSERT INTO ai_candidate (candidate_id, request_id, candidate_no, source_kind, title, base_servings, instructions, validation_status, checked_at)
         VALUES ($1, $2, 1, 'AI', 'Saved dish', 2, '["Buoc 1"]'::jsonb, 'ACCEPTED', $3)`,
        [recipeRefCandId, recipeRefReqId, oldDate]
      );
      await client.query(
        `INSERT INTO recipe (recipe_id, owner_scope_id, created_by, origin, source_candidate_id, status, version_no)
         VALUES ($1, $2, $3, 'AI_SAVED', $4, 'ACTIVE', 1)`,
        [randomUUID(), scopeId, userId, recipeRefCandId]
      );
    });

    const result = await runTtlCleanup(pool, now, {
      sessionRetentionDays: 7,
      sampleRetentionDays: 30,
      unreferencedAiRetentionDays: 30
    });

    expect(result.deletedSessions).toBe(1);
    expect(result.deletedSamples).toBe(1);
    expect(result.deletedAiRequests).toBe(1);

    // Verify preserved records
    const remainingSessions = await pool.query<{ session_id: string }>(
      `SELECT session_id FROM access_session WHERE session_id IN ($1, $2)`,
      [oldSessionId, activeSessionId]
    );
    expect(remainingSessions.rows.map((r) => r.session_id)).toEqual([activeSessionId]);

    const remainingSamples = await pool.query<{ sample_id: string }>(
      `SELECT sample_id FROM operation_sample WHERE sample_id IN ($1, $2)`,
      [oldSampleId, recentSampleId]
    );
    expect(remainingSamples.rows.map((r) => r.sample_id)).toEqual([recentSampleId]);

    const remainingCandidates = await pool.query<{ candidate_id: string }>(
      `SELECT candidate_id FROM ai_candidate WHERE candidate_id IN ($1, $2, $3)`,
      [unrefCandId, dishRefCandId, recipeRefCandId]
    );
    expect(remainingCandidates.rows.map((r) => r.candidate_id).sort()).toEqual(
      [dishRefCandId, recipeRefCandId].sort()
    );

    const remainingAudit = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM audit_event WHERE audit_id = $1`,
      [oldAuditId]
    );
    expect(Number(remainingAudit.rows[0]?.count)).toBe(1);
  });

  it('validates Q7 config and mounts same-origin Express app with security & error handling', async () => {
    expect(() =>
      loadConfig({
        AI_PROVIDER_MODE: 'http'
      })
    ).toThrow(/AI_API_URL/);

    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: 'http://localhost:3000',
      DATABASE_URL: testDbUrl
    });
    expect(config.aiProviderMode).toBe('mock');
    expect(config.sessionCookieName).toBe('dctl_sid');
    expect(config.sessionRetentionDays).toBe(7);

    const container = createContainer(config, {
      pool,
      clock: new FixedClock('2026-11-24T12:30:00.000Z')
    });
    const app = createApp(container);

    const healthRes = await request(app).get('/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body).toEqual({
      status: 'ok',
      timestamp: '2026-11-24T12:30:00.000Z'
    });
    expect(healthRes.headers['x-correlation-id']).toBeTruthy();
    expect(healthRes.headers['x-content-type-options']).toBe('nosniff');
    expect(healthRes.headers['x-frame-options']).toBe('DENY');

    const notFoundRes = await request(app).get('/api/v1/unknown-endpoint');
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers['cache-control']).toBe('no-store');
    expect(notFoundRes.body).toMatchObject({
      code: 'NOT_FOUND',
      correlationId: expect.any(String)
    });

    const crossOriginRes = await request(app)
      .post('/api/v1/unknown-endpoint')
      .set('Origin', 'https://evil.example.com')
      .send({});
    expect(crossOriginRes.status).toBe(403);
    expect(crossOriginRes.body.code).toBe('FORBIDDEN');

    await container.close();
  });
});
