import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ReminderScheduler } from '../../../src/adapters/schedule/reminder-scheduler.js';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import {
  PostgresExpiryNotificationWriter,
  PostgresReminderRepository
} from '../../../src/adapters/sql/pg-reminder-repository.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { ExpiryReminderService } from '../../../src/application/reminders/expiry-reminder-service.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import type { ReminderWakePort } from '../../../src/contracts/inventory.js';
import type { ExpiryNotificationWriter } from '../../../src/contracts/reminders.js';
import type { TxContext } from '../../../src/contracts/tx.js';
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
  username: string;
  cookie: string;
  csrfToken: string;
}

describe('T-18 Integration: INT-01 ExpiryReminderService, ReminderScheduler & ReminderRunReader (TX-04, DB-T08, DB-T20)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let leaderA: AuthSessionInfo;
  let memberB: AuthSessionInfo;
  let userC: AuthSessionInfo;
  let groupId: string;
  let adminCookie: string;
  let adminCsrf: string;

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
      });
    expect(reg.status).toBe(201);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: username, password: 'ValidPassword123!' });
    expect(login.status).toBe(200);

    return {
      accountId: reg.body.accountId as string,
      personalScopeId: reg.body.personalScopeId as string,
      username,
      cookie: extractCookiePair(login.headers['set-cookie'], 'dctl_sid'),
      csrfToken: login.body.csrfToken as string
    };
  }

  async function addLotDirectViaApi(
    actor: AuthSessionInfo,
    scopeId: string,
    opts: {
      enteredName: string;
      quantity: string;
      expiryDate: string;
      confirmExpired?: boolean;
      reasonNote?: string | null;
      key?: string;
    }
  ): Promise<{ lotId: string; version: number }> {
    const res = await request(app)
      .post(`/api/v1/scopes/${scopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', actor.cookie)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Idempotency-Key', opts.key ?? `lot-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        foodId: SEED_IDS.foods.tomato,
        enteredName: opts.enteredName,
        quantity: opts.quantity,
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: opts.expiryDate,
        storageLocation: 'Ngăn mát',
        confirmExpired: opts.confirmExpired ?? false,
        reasonNote: opts.reasonNote ?? null
      });
    expect(res.status).toBe(201);
    const lotId = res.body.lines[0].lotId as string;
    const version = res.body.lines[0].lotVersionAfter as number;
    return { lotId, version };
  }

  async function resetSchemaAndSeed(): Promise<void> {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);
    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    // 2026-11-18 08:00 Asia/Ho_Chi_Minh = 2026-11-18T01:00:00Z
    clock = new FixedClock('2026-11-18T01:00:00.000Z');
    // Disable auto-wake during setup by default so tests control INT-01 timing explicitly
    const noopWake: ReminderWakePort = { wake() {} };
    const cfg = loadConfig({
      DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      // Các mốc giờ trong test này dựng quanh 08:00 VN; ghim lịch để không phụ thuộc giờ mặc định.
      REMINDER_CRON: '0 8 * * *'
    });
    if (container) {
      await container.close();
    }
    container = createContainer(cfg, {
      pool,
      clock,
      reminderWakePort: noopWake
    });
    app = createApp(container);

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'admin', password: ADMIN_PASSWORD });
    expect(adminLogin.status).toBe(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
    adminCsrf = adminLogin.body.csrfToken as string;

    leaderA = await registerAndLogin('Trưởng Nhóm A', 'leadera', 'leadera@example.com');
    memberB = await registerAndLogin('Thành Viên B', 'memberb', 'memberb@example.com');
    userC = await registerAndLogin('Người Dùng C', 'userc', 'userc@example.com');

    // Create ACTIVE family group with 2 ACTIVE members (leaderA + memberB)
    const createGroup = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Gia đình A-B', description: 'Nhóm test INT-01' });
    expect(createGroup.status).toBe(201);
    groupId = createGroup.body.groupId as string;

    const invite = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: 'memberb', expectedVersion: 1 });
    expect(invite.status).toBe(201);

    const accept = await request(app)
      .post(`/api/v1/invitations/${invite.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 });
    expect(accept.status).toBe(200);
  }

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);
  });

  beforeEach(async () => {
    await resetSchemaAndSeed();
  });

  afterAll(async () => {
    if (container) {
      await container.close();
    }
    if (pool) {
      await pool.end();
    }
  });

  it('DB-T08: notifies only D+3 and D+0 with balance>0, counts lots not recipients, never writes movements/versions, dedups concurrent workers & A->B->A', async () => {
    // Business date = 2026-11-18
    const lotDPlus4 = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Lô D+4',
      quantity: '500',
      expiryDate: '2026-11-22'
    });
    const lotDPlus3 = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Lô D+3',
      quantity: '500',
      expiryDate: '2026-11-21'
    });
    const lotD0 = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Lô D+0',
      quantity: '300',
      expiryDate: '2026-11-18'
    });
    const lotDMinus1 = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Lô D-1 đối soát',
      quantity: '200',
      expiryDate: '2026-11-17',
      confirmExpired: true,
      reasonNote: 'Nhập đối soát đã quá hạn'
    });
    const lotZeroAtD3 = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Lô tồn 0 ngày D+3',
      quantity: '100',
      expiryDate: '2026-11-21'
    });

    // Consume lotZeroAtD3 completely so balance = 0
    const useRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Idempotency-Key', `use-zero-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lotZeroAtD3.lotId, expectedLotVersion: 1, quantity: '100' }],
        confirmed: true
      });
    expect(useRes.status).toBe(201);

    // Snapshot movement count and inventory/lot versions BEFORE INT-01
    const movBefore = await pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM inventory_movement');
    const scopeBefore = await pool.query<{ inventory_version: number }>(
      'SELECT inventory_version FROM data_scope WHERE scope_id = $1',
      [groupId]
    );
    const lotD3VerBefore = await pool.query<{ version_no: number }>(
      'SELECT version_no FROM inventory_lot WHERE lot_id = $1',
      [lotDPlus3.lotId]
    );

    // Run R01 scheduledTick with batchLimit=2 to also verify cursor pagination scans all 5 lots
    const smallBatchService = new ExpiryReminderService(
      container.inventoryReadRepo,
      container.reminderRepo,
      container.expiryNotificationWriter,
      container.accessGuard,
      container.txManager,
      clock,
      container.auditPort,
      container.monitoringSink,
      { batchLimit: 2 }
    );
    const smallBatchScheduler = new ReminderScheduler(
      smallBatchService,
      container.reminderRepo,
      clock
    );

    const run1 = await smallBatchScheduler.scheduledTick(clock.now());
    expect(run1.triggerType).toBe('SCHEDULED');
    expect(run1.businessDate).toBe('2026-11-18');
    expect(run1.status).toBe('SUCCEEDED');
    expect(run1.scannedCount).toBe(5);
    // Counts lots/events (2), NOT recipients (4)!
    expect(run1.notifiedCount).toBe(2);
    expect(run1.failedCount).toBe(0);

    // Verify exact EXPIRY_REMINDER rows: only lotDPlus3 and lotD0
    const reminders = await pool.query<{ lot_id: string; expiry_date: string }>(
      `SELECT lot_id, TO_CHAR(expiry_date, 'YYYY-MM-DD') AS expiry_date
       FROM expiry_reminder
       ORDER BY lot_id ASC`
    );
    expect(reminders.rows.map((r) => `${r.lot_id}:${r.expiry_date}`).sort()).toEqual(
      [`${lotDPlus3.lotId}:2026-11-21`, `${lotD0.lotId}:2026-11-18`].sort()
    );

    // Each EXPIRY notification in the 2-member group has 2 recipients (leaderA + memberB)
    const recipientsRes = await pool.query<{ lot_id: string; cnt: string }>(
      `SELECT er.lot_id, COUNT(nr.account_id)::text AS cnt
       FROM expiry_reminder er
       JOIN notification_recipient nr ON nr.notification_id = er.notification_id
       GROUP BY er.lot_id`
    );
    expect(recipientsRes.rows).toHaveLength(2);
    for (const row of recipientsRes.rows) {
      expect(Number(row.cnt)).toBe(2);
    }

    // Verify INT-01 NEVER writes movements or increments inventory/lot versions
    const movAfter = await pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM inventory_movement');
    const scopeAfter = await pool.query<{ inventory_version: number }>(
      'SELECT inventory_version FROM data_scope WHERE scope_id = $1',
      [groupId]
    );
    const lotD3VerAfter = await pool.query<{ version_no: number }>(
      'SELECT version_no FROM inventory_lot WHERE lot_id = $1',
      [lotDPlus3.lotId]
    );
    expect(movAfter.rows[0]?.cnt).toBe(movBefore.rows[0]?.cnt);
    expect(scopeAfter.rows[0]?.inventory_version).toBe(scopeBefore.rows[0]?.inventory_version);
    expect(lotD3VerAfter.rows[0]?.version_no).toBe(lotD3VerBefore.rows[0]?.version_no);

    // Ensure D-1 manually entered expired lot did NOT raise a spurious missed-window alert
    const alertsAfterT08 = await pool.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM system_alert');
    expect(Number(alertsAfterT08.rows[0]?.cnt)).toBe(0);

    // Re-running scheduledTick does not duplicate notifications
    const run2 = await smallBatchScheduler.scheduledTick(clock.now());
    expect(run2.status).toBe('SUCCEEDED');
    expect(run2.scannedCount).toBe(5);
    expect(run2.notifiedCount).toBe(0);

    // Concurrent race: two workers processing a brand-new eligible lot simultaneously -> only 1 reminder
    const raceLot = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Lô đua worker',
      quantity: '400',
      expiryDate: '2026-11-19'
    });
    const [raceRun1, raceRun2] = await Promise.all([
      container.expiryReminderService.run('LOT_CHANGED', clock.now(), raceLot.lotId),
      container.expiryReminderService.run('LOT_CHANGED', clock.now(), raceLot.lotId)
    ]);
    expect(raceRun1.status).toBe('SUCCEEDED');
    expect(raceRun2.status).toBe('SUCCEEDED');
    expect(raceRun1.notifiedCount + raceRun2.notifiedCount).toBe(1);

    const raceReminders = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM expiry_reminder WHERE lot_id = $1`,
      [raceLot.lotId]
    );
    expect(Number(raceReminders.rows[0]?.cnt)).toBe(1);

    // A -> B -> A expiry edit test (both A=2026-11-21 and B=2026-11-20 in window)
    const editToB = await request(app)
      .patch(`/api/v1/scopes/${groupId}/lots/${lotDPlus3.lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát'
      });
    expect(editToB.status).toBe(200);

    const runB = await container.expiryReminderService.run(
      'LOT_CHANGED',
      clock.now(),
      lotDPlus3.lotId
    );
    expect(runB.notifiedCount).toBe(1); // B notified once

    const editBackToA = await request(app)
      .patch(`/api/v1/scopes/${groupId}/lots/${lotDPlus3.lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        expiryDate: '2026-11-21',
        storageLocation: 'Ngăn mát'
      });
    expect(editBackToA.status).toBe(200);

    const runBackToA = await container.expiryReminderService.run(
      'LOT_CHANGED',
      clock.now(),
      lotDPlus3.lotId
    );
    expect(runBackToA.status).toBe('SUCCEEDED');
    expect(runBackToA.notifiedCount).toBe(0); // Dedup hits A, no second notification

    const lotD3History = await pool.query<{ expiry_date: string }>(
      `SELECT TO_CHAR(expiry_date, 'YYYY-MM-DD') AS expiry_date
       FROM expiry_reminder
       WHERE lot_id = $1
       ORDER BY expiry_date ASC`,
      [lotDPlus3.lotId]
    );
    expect(lotD3History.rows.map((r) => r.expiry_date)).toEqual(['2026-11-20', '2026-11-21']);

    // Unused variable guard assertions
    expect(lotDPlus4.lotId).toBeTruthy();
    expect(lotDMinus1.lotId).toBeTruthy();
  });

  it('DB-T20 (part 1): process crash after purchase commit leaves durable REMINDER_TASK PENDING, recovered by drain/catch-up without rolling back purchase', async () => {
    // Create container with a crashing wake port to simulate crash right after commit
    const crashingWake: ReminderWakePort = {
      wake() {
        throw new Error('SIMULATED_PROCESS_CRASH_AFTER_COMMIT');
      }
    };
    const cfg = loadConfig({
      DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      // Các mốc giờ trong test này dựng quanh 08:00 VN; ghim lịch để không phụ thuộc giờ mặc định.
      REMINDER_CRON: '0 8 * * *'
    });
    const crashContainer = createContainer(cfg, {
      pool,
      clock,
      reminderWakePort: crashingWake
    });
    const crashApp = createApp(crashContainer);

    try {
      const listRes = await request(crashApp)
        .post(`/api/v1/scopes/${groupId}/shopping-lists`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', leaderA.cookie)
        .set('X-CSRF-Token', leaderA.csrfToken)
        .set('Content-Type', 'application/json')
        .send({
          name: 'Chợ sáng',
          periodType: 'DAY',
          startDate: '2026-11-18',
          endDate: '2026-11-18',
          items: [
            {
              foodId: SEED_IDS.foods.tomato,
              enteredName: 'Cà chua mua gấp',
              quantity: '300',
              conversionId: SEED_IDS.conversions.gToG
            }
          ]
        });
      expect(listRes.status).toBe(201);
      const listId = listRes.body.listId as string;

      const detailRes = await request(crashApp)
        .get(`/api/v1/scopes/${groupId}/shopping-lists/${listId}`)
        .set('Cookie', leaderA.cookie);
      const itemId = detailRes.body.items[0].itemId as string;

      // Purchase succeeds (201) despite crashing wake!
      const purchaseRes = await request(crashApp)
        .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', leaderA.cookie)
        .set('X-CSRF-Token', leaderA.csrfToken)
        .set('Idempotency-Key', `purchase-crash-${randomUUID()}`)
        .set('Content-Type', 'application/json')
        .send({
          expectedListVersion: 1,
          itemId,
          expectedItemVersion: 1,
          actualQuantity: '300',
          conversionId: SEED_IDS.conversions.gToG,
          expiryDate: '2026-11-20',
          storageLocation: 'Ngăn mát',
          confirmExcess: false,
          confirmed: true
        });
      expect(purchaseRes.status).toBe(201);
      const lotId = purchaseRes.body.lines[0].lotId as string;

      // Durable REMINDER_TASK is still PENDING after crash
      const taskBefore = await pool.query<{ status: string; attempts: number }>(
        'SELECT status, attempts FROM reminder_task WHERE lot_id = $1',
        [lotId]
      );
      expect(taskBefore.rows[0]).toEqual({ status: 'PENDING', attempts: 0 });

      // After restart, drainDueTasks recovers the task and notifies active members
      const drainSummary = await container.reminderScheduler.drainDueTasks(clock.now());
      expect(drainSummary.triggerType).toBe('RETRY');
      expect(drainSummary.status).toBe('SUCCEEDED');
      expect(drainSummary.scannedCount).toBe(1);
      expect(drainSummary.notifiedCount).toBe(1);

      const taskAfter = await pool.query<{ status: string }>(
        'SELECT status FROM reminder_task WHERE lot_id = $1',
        [lotId]
      );
      expect(taskAfter.rows[0]?.status).toBe('DONE');
    } finally {
      await crashContainer.close();
    }
  });

  it('DB-T20 (part 2): inbox write failure rolls back dedup, retries 30->120->600->1800 s, raises SYSTEM_ALERT after >4 failures', async () => {
    const lot = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Cà chua lỗi inbox',
      quantity: '500',
      expiryDate: '2026-11-20'
    });

    const realWriter = new PostgresExpiryNotificationWriter();
    let shouldFailInbox = true;

    const flakyWriter: ExpiryNotificationWriter = {
      findReminder: (tx, lotId, expiryDate) => realWriter.findReminder(tx, lotId, expiryDate),
      async insertExpiry(tx: TxContext, input) {
        // Write notification & dedup first, then throw to verify FULL rollback of dedup!
        await realWriter.insertExpiry(tx, input);
        if (shouldFailInbox) {
          const err = Object.assign(new Error('INBOX_WRITE_FAILED'), { code: 'INBOX_WRITE_FAILED' });
          throw err;
        }
        return randomUUID();
      }
    };

    const flakyService = new ExpiryReminderService(
      container.inventoryReadRepo,
      container.reminderRepo,
      flakyWriter,
      container.accessGuard,
      container.txManager,
      clock,
      container.auditPort,
      container.monitoringSink
    );

    const expectedBackoffMs = [30_000, 120_000, 600_000, 1_800_000];

    // Failure attempts 1..4
    for (let attempt = 1; attempt <= 4; attempt++) {
      const startMs = clock.now().getTime();
      const summary = await flakyService.run('RETRY', clock.now(), null);
      expect(summary.status).toBe('FAILED');
      expect(summary.scannedCount).toBe(1);
      expect(summary.notifiedCount).toBe(0);
      expect(summary.failedCount).toBe(1);

      // Dedup & notifications MUST be completely rolled back (0 rows)
      const dedupCount = await pool.query<{ cnt: string }>(
        'SELECT COUNT(*)::text AS cnt FROM expiry_reminder WHERE lot_id = $1',
        [lot.lotId]
      );
      const notifCount = await pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM notification WHERE notification_type = 'EXPIRY'`
      );
      expect(Number(dedupCount.rows[0]?.cnt)).toBe(0);
      expect(Number(notifCount.rows[0]?.cnt)).toBe(0);

      // Verify exact backoff next_attempt_at and status still PENDING
      const taskRow = await pool.query<{
        status: string;
        attempts: number;
        next_attempt_at: Date;
        last_error_code: string | null;
      }>(
        'SELECT status, attempts, next_attempt_at, last_error_code FROM reminder_task WHERE lot_id = $1',
        [lot.lotId]
      );
      expect(taskRow.rows[0]?.status).toBe('PENDING');
      expect(taskRow.rows[0]?.attempts).toBe(attempt);
      expect(taskRow.rows[0]?.last_error_code).toBe('INBOX_WRITE_FAILED');
      expect(taskRow.rows[0]?.next_attempt_at.getTime()).toBe(
        startMs + expectedBackoffMs[attempt - 1]!
      );

      // Before backoff elapses, due() returns empty
      const beforeDue = await container.reminderRepo.due(
        new Date(startMs + expectedBackoffMs[attempt - 1]! - 1000).toISOString(),
        100
      );
      expect(beforeDue).toEqual([]);

      // No terminal alert yet during retries 1..4
      const alertSoFar = await pool.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM system_alert WHERE subsystem = 'REMINDER'`
      );
      expect(Number(alertSoFar.rows[0]?.cnt)).toBe(0);

      // Advance clock to exact next_attempt_at
      clock.advanceMs(expectedBackoffMs[attempt - 1]!);
    }

    // Attempt 5 (> 4 retries) -> exhausts task & raises ERROR SYSTEM_ALERT
    const finalSummary = await flakyService.run('RETRY', clock.now(), null);
    expect(finalSummary.status).toBe('FAILED');
    expect(finalSummary.failedCount).toBe(1);

    const exhaustedTask = await pool.query<{
      status: string;
      attempts: number;
      last_error_code: string | null;
    }>('SELECT status, attempts, last_error_code FROM reminder_task WHERE lot_id = $1', [
      lot.lotId
    ]);
    expect(exhaustedTask.rows[0]).toEqual({
      status: 'DONE',
      attempts: 5,
      last_error_code: 'INBOX_WRITE_FAILED'
    });

    const alerts = await pool.query<{ subsystem: string; severity: string; status: string; summary: string }>(
      `SELECT subsystem, severity, status, summary FROM system_alert WHERE subsystem = 'REMINDER'`
    );
    expect(alerts.rows).toHaveLength(1);
    expect(alerts.rows[0]?.severity).toBe('ERROR');
    expect(alerts.rows[0]?.status).toBe('OPEN');
    expect(alerts.rows[0]?.summary).toContain(lot.lotId);

    // Confirm due() no longer loops on exhausted task
    shouldFailInbox = false;
    const dueAfterExhaust = await container.reminderRepo.due(clock.nowInstant(), 100);
    expect(dueAfterExhaust).toEqual([]);
  });

  it('DB-T20 (part 3): no active recipients rolls back dedup & yields PARTIAL when paired with healthy lot; missed expiry window raises WARNING alert without fake waste', async () => {
    // Lot 1 in userC's personal scope (eligible)
    const lotUserC = await addLotDirectViaApi(userC, userC.personalScopeId, {
      enteredName: 'Sữa của C',
      quantity: '500',
      expiryDate: '2026-11-20'
    });
    // Lot 2 in groupId (eligible)
    const lotGroup = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Cà chua nhóm A-B',
      quantity: '500',
      expiryDate: '2026-11-20'
    });

    // Lock userC via admin A23 so userC's personal scope has 0 ACTIVE recipients
    const lockRes = await request(app)
      .post(`/api/v1/admin/accounts/${userC.accountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Kiểm thử không người nhận ACTIVE' });
    expect(lockRes.status).toBe(200);

    // Scheduled run processes both lots: lotGroup -> NOTIFIED, lotUserC -> RETRY (NO_ACTIVE_RECIPIENTS) => PARTIAL
    const partialRun = await container.reminderScheduler.scheduledTick(clock.now());
    expect(partialRun.status).toBe('PARTIAL');
    expect(partialRun.scannedCount).toBe(2);
    expect(partialRun.notifiedCount).toBe(1);
    expect(partialRun.failedCount).toBe(1);

    // Zero dedup/notification rows for userC's lot; task is PENDING with NO_ACTIVE_RECIPIENTS
    const cDedup = await pool.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM expiry_reminder WHERE lot_id = $1',
      [lotUserC.lotId]
    );
    expect(Number(cDedup.rows[0]?.cnt)).toBe(0);

    const cTask = await pool.query<{ status: string; last_error_code: string | null }>(
      'SELECT status, last_error_code FROM reminder_task WHERE lot_id = $1',
      [lotUserC.lotId]
    );
    expect(cTask.rows[0]).toEqual({
      status: 'PENDING',
      last_error_code: 'NO_ACTIVE_RECIPIENTS'
    });

    // Missed expiry window test: create lot on 2026-11-18 with expiry 2026-11-19,
    // advance clock directly to 2026-11-20 (missed window completely)
    const missedLot = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Rau bị trễ lịch nhắc',
      quantity: '250',
      expiryDate: '2026-11-19'
    });

    // Unlock userC so only missedLot is under test for missed window
    const unlockRes = await request(app)
      .post(`/api/v1/admin/accounts/${userC.accountId}/unlock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2 });
    expect(unlockRes.status).toBe(200);

    const movCountBeforeMissed = await pool.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM inventory_movement WHERE lot_id = $1',
      [missedLot.lotId]
    );

    // Jump clock to 2026-11-20 08:00 VN (missedLot expired yesterday on 2026-11-19!)
    clock.setNow('2026-11-20T01:00:00.000Z');
    const lateRun = await container.reminderScheduler.scheduledTick(clock.now());
    expect(lateRun.status).toBe('SUCCEEDED');

    // missedLot MUST NOT receive an EXPIRY notification or fake EXPIRED_DISCARD movement
    const missedDedup = await pool.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM expiry_reminder WHERE lot_id = $1',
      [missedLot.lotId]
    );
    expect(Number(missedDedup.rows[0]?.cnt)).toBe(0);

    const movCountAfterMissed = await pool.query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM inventory_movement WHERE lot_id = $1',
      [missedLot.lotId]
    );
    expect(movCountAfterMissed.rows[0]?.cnt).toBe(movCountBeforeMissed.rows[0]?.cnt);

    // Must record WARNING SYSTEM_ALERT & EXPIRY_REMINDER_WINDOW_MISSED audit exactly once
    const missedAlerts = await pool.query<{ severity: string; summary: string }>(
      `SELECT severity, summary FROM system_alert WHERE subsystem = 'REMINDER' AND severity = 'WARNING'`
    );
    expect(missedAlerts.rows).toHaveLength(1);
    expect(missedAlerts.rows[0]?.summary).toContain(missedLot.lotId);

    const missedAudits = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM audit_event
       WHERE action_code = 'EXPIRY_REMINDER_WINDOW_MISSED'
         AND target_id = $1`,
      [missedLot.lotId]
    );
    expect(Number(missedAudits.rows[0]?.cnt)).toBe(1);

    // Running scheduledTick again does NOT duplicate the missed-window alert
    await container.reminderScheduler.scheduledTick(clock.now());
    const missedAlertsAfter = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM system_alert WHERE subsystem = 'REMINDER' AND severity = 'WARNING'`
    );
    expect(Number(missedAlertsAfter.rows[0]?.cnt)).toBe(1);

    expect(lotGroup.lotId).toBeTruthy();
  });

  it('CAS protection: concurrent newer REMINDER_TASK version is never clobbered by stale markDone or recordFailure', async () => {
    const lot = await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Cà chua CAS',
      quantity: '500',
      expiryDate: '2026-11-20'
    });

    // Simulate task bumped to requested_lot_version=2, version_no=2 (e.g. concurrent editLot)
    const txBump = await container.txManager.begin();
    await container.reminderRepo.enqueue(txBump, lot.lotId, 2, clock.nowInstant(), 'corr-v2');
    await container.txManager.commit(txBump);

    // Stale markDone(requestedVersion=1, taskVersion=1) returns false and leaves task PENDING v2
    const txStale = await container.txManager.begin();
    const marked = await container.reminderRepo.markDone(txStale, lot.lotId, 1, 1);
    await container.txManager.commit(txStale);
    expect(marked).toBe(false);

    // Stale recordFailure(observedTaskVersion=1) returns recorded=false and preserves PENDING v2
    const rec = await container.reminderRepo.recordFailure({
      lotId: lot.lotId,
      observedTaskVersion: 1,
      requestedLotVersion: 1,
      errorCode: 'STALE_ERR',
      now: clock.now(),
      correlationId: 'corr-stale'
    });
    expect(rec.recorded).toBe(false);

    const row = await pool.query<{
      requested_lot_version: number;
      status: string;
      attempts: number;
      version_no: number;
    }>(
      'SELECT requested_lot_version, status, attempts, version_no FROM reminder_task WHERE lot_id = $1',
      [lot.lotId]
    );
    expect(row.rows[0]).toEqual({
      requested_lot_version: 2,
      status: 'PENDING',
      attempts: 0,
      version_no: 2
    });
  });

  it('H4 ReminderRunReader.readRuns handles EMPTY, AVAILABLE ([from, to) & pendingTaskCount), and MISSING without faking 0; startup catch-up & no public HTTP trigger', async () => {
    // 1. EMPTY when no runs in range
    const emptyStats = await container.reminderRunReader.readRuns(
      '2026-11-18T00:00:00.000Z',
      '2026-11-19T00:00:00.000Z',
      { page: 1, pageSize: 10 }
    );
    expect(emptyStats.status).toBe('EMPTY');
    expect(emptyStats.runs?.items).toEqual([]);
    expect(emptyStats.runs?.total).toBe(0);
    expect(emptyStats.pendingTaskCount).toBe(0);
    expect(emptyStats.lastCollectedAt).toBeNull();

    // Create 1 eligible lot (creates 1 PENDING task)
    await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Cà chua giám sát',
      quantity: '200',
      expiryDate: '2026-11-19'
    });

    // Startup catch-up runs SCHEDULED once when no run exists for 2026-11-18
    const catchUp1 = await container.reminderScheduler.runStartupCatchUp(clock.now());
    expect(catchUp1.scheduledRun).not.toBeNull();
    expect(catchUp1.scheduledRun?.status).toBe('SUCCEEDED');
    expect(catchUp1.scheduledRun?.notifiedCount).toBe(1);
    expect(catchUp1.drainRun.triggerType).toBe('RETRY');
    expect(catchUp1.drainRun.scannedCount).toBe(0);

    // Calling startup catch-up again on the same day skips duplicate SCHEDULED scan
    const catchUp2 = await container.reminderScheduler.runStartupCatchUp(clock.now());
    expect(catchUp2.scheduledRun).toBeNull();

    // 2. AVAILABLE within [from, to)
    const availStats = await container.reminderRunReader.readRuns(
      '2026-11-18T00:00:00.000Z',
      '2026-11-18T02:00:00.000Z',
      { page: 1, pageSize: 10 }
    );
    expect(availStats.status).toBe('AVAILABLE');
    expect(availStats.runs?.total).toBe(3); // 1 SCHEDULED + 2 RETRY drains
    expect(availStats.pendingTaskCount).toBe(0);
    expect(availStats.lastCollectedAt).not.toBeNull();

    // Half-open upper boundary `to = startedAt` excludes runs starting at `to`
    const excludedUpper = await container.reminderRunReader.readRuns(
      '2026-11-17T00:00:00.000Z',
      '2026-11-18T01:00:00.000Z',
      { page: 1, pageSize: 10 }
    );
    expect(excludedUpper.status).toBe('EMPTY');

    // 3. MISSING when underlying DB query fails (never fakes 0 or [])
    const brokenPool = {
      query: async () => {
        throw new Error('DB_UNREACHABLE');
      }
    } as unknown as Pool;
    const brokenReader = new PostgresReminderRepository(brokenPool, clock);
    const missingStats = await brokenReader.readRuns(
      '2026-11-18T00:00:00.000Z',
      '2026-11-19T00:00:00.000Z',
      { page: 1, pageSize: 10 }
    );
    expect(missingStats).toEqual({
      status: 'MISSING',
      lastCollectedAt: null,
      runs: null,
      pendingTaskCount: null
    });

    // 4. INT-01 MUST NOT expose any public HTTP trigger endpoint
    const httpTriggerAttempt = await request(app)
      .post('/api/v1/reminders/run')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .send({});
    expect(httpTriggerAttempt.status).toBe(404);
  });

  it('INT-01: reclaims orphaned RUNNING reminder_run on restart at 16:50 VN so 17:00 checkScheduledWindow still runs SCHEDULED', async () => {
    // Seed a lot that entered the 0-3 day window without a pending task (typical SCHEDULED scan lot)
    await addLotDirectViaApi(leaderA, groupId, {
      enteredName: 'Sữa chua INT-01',
      quantity: '200',
      expiryDate: '2026-11-19'
    });
    await pool.query(`UPDATE reminder_task SET status = 'DONE'`);

    // Simulate a crashed process that left an orphaned RUNNING row for 2026-11-18 (notified_count = 0)
    const orphanRunId = randomUUID();
    await pool.query(
      `INSERT INTO reminder_run (
         run_id, trigger_type, business_date, status, started_at, finished_at,
         scanned_count, notified_count, failed_count, correlation_id
       ) VALUES (
         $1, 'SCHEDULED', '2026-11-18'::date, 'RUNNING', '2026-11-18T09:00:00.000Z'::timestamptz, NULL,
         0, 0, 0, 'orphan-crash-corr'
       )`,
      [orphanRunId]
    );

    // Server restarts at 16:50 VN (09:50 UTC) with default 17:00 schedule ->
    // runStartupCatchUp reclaims orphaned RUNNING -> FAILED, does not scan yet
    const scheduler17 = new ReminderScheduler(
      container.expiryReminderService,
      new PostgresReminderRepository(pool, clock),
      clock,
      { reminderCron: '0 17 * * *', timeZone: 'Asia/Ho_Chi_Minh' }
    );
    const at1650 = new Date('2026-11-18T09:50:00.000Z');
    clock.setNow(at1650);
    const catchUp = await scheduler17.runStartupCatchUp(at1650);
    expect(catchUp.scheduledRun).toBeNull();

    const orphanRow = await pool.query<{ status: string; finished_at: Date | null }>(
      `SELECT status, finished_at FROM reminder_run WHERE run_id = $1`,
      [orphanRunId]
    );
    expect(orphanRow.rows[0]?.status).toBe('FAILED');
    expect(orphanRow.rows[0]?.finished_at).not.toBeNull();

    // At 17:00 VN (10:00 UTC), checkScheduledWindow MUST run SCHEDULED normally (not blocked by old RUNNING)
    const at1700 = new Date('2026-11-18T10:00:00.000Z');
    clock.setNow(at1700);
    const scheduled = await scheduler17.checkScheduledWindow(at1700);
    expect(scheduled).not.toBeNull();
    expect(scheduled?.triggerType).toBe('SCHEDULED');
    expect(scheduled?.status).toBe('SUCCEEDED');
    expect(scheduled?.notifiedCount).toBe(1);
  });
});
