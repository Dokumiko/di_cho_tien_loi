import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../src/adapters/sql/seed.js';
import { createApp } from '../../src/bootstrap/app.js';
import { loadConfig } from '../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../src/bootstrap/container.js';
import { FixedClock } from '../helpers/fixed-clock.js';
import {
  ApiClient,
  ApiHttpError,
  type ApiClientHooks,
  type FetchLike,
  type InboxEntryDto,
  type NotificationTargetDto
} from '../../src/presentation/web/client/api-client.js';

const ALLOWED_ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';

function loadTestDatabaseUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL must be configured for DB E2E tests.');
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

function createSupertestFetchBridge(app: ReturnType<typeof createApp>): {
  readonly fetchImpl: FetchLike;
} {
  let cookieJar: string | null = null;

  const fetchImpl: FetchLike = async (input, init) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    const supertestReq =
      method === 'GET'
        ? request(app).get(input)
        : method === 'POST'
          ? request(app).post(input)
          : method === 'PUT'
            ? request(app).put(input)
            : method === 'PATCH'
              ? request(app).patch(input)
              : request(app).delete(input);

    if (method !== 'GET') {
      supertestReq.set('Origin', ALLOWED_ORIGIN);
    }
    if (cookieJar) {
      supertestReq.set('Cookie', cookieJar);
    }

    const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
    for (const [k, v] of Object.entries(rawHeaders)) {
      supertestReq.set(k, v);
    }

    if (typeof init?.body === 'string') {
      supertestReq.send(init.body);
    }

    const res = await supertestReq;

    const setCookies = res.headers['set-cookie'];
    const cookieList = Array.isArray(setCookies)
      ? setCookies
      : typeof setCookies === 'string'
        ? [setCookies]
        : [];
    for (const rawCookie of cookieList) {
      if (rawCookie.startsWith('dctl_sid=')) {
        const pair = rawCookie.split(';')[0]!;
        cookieJar = pair === 'dctl_sid=' ? null : pair;
      }
    }

    const responseHeaders = new Headers();
    for (const [k, v] of Object.entries(res.headers as Record<string, unknown>)) {
      if (typeof v === 'string') {
        responseHeaders.set(k, v);
      } else if (Array.isArray(v)) {
        responseHeaders.set(k, v.map(String).join(', '));
      }
    }

    const bodyText = res.status === 204 ? null : res.text;
    return new Response(bodyText, {
      status: res.status,
      headers: responseHeaders
    });
  };

  return { fetchImpl };
}

function createTabClient(
  app: ReturnType<typeof createApp>,
  hooks: ApiClientHooks = {}
): ApiClient {
  const bridge = createSupertestFetchBridge(app);
  return new ApiClient({ fetchImpl: bridge.fetchImpl, hooks });
}

describe('E2E-02 — INT-01 Expiry Reminder -> Inbox (N01–N03) -> I02 & UI-10', () => {
  let pool: Pool;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;
  let clock: FixedClock;

  beforeAll(async () => {
    const dbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: dbUrl });
    await verifyDatabaseUtf8(pool);
    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);
    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    // Business date in Asia/Ho_Chi_Minh = 2026-11-25 (UTC 01:00 -> VN 08:00)
    clock = new FixedClock(new Date('2026-11-25T01:00:00.000Z'), 'Asia/Ho_Chi_Minh');
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: dbUrl,
      TEST_DATABASE_URL: dbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, {
      pool,
      clock,
      reminderWakePort: { wake: () => {} }
    });
    app = createApp(container);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  async function registerAndLogin(
    username: string,
    email: string,
    displayName: string
  ): Promise<{ client: ApiClient; accountId: string; personalScopeId: string }> {
    const client = createTabClient(app);
    const reg = await client.register({
      displayName,
      username,
      email,
      password: 'UserPass#2026!',
      confirmPassword: 'UserPass#2026!'
    });
    await client.login({
      identifier: email,
      password: 'UserPass#2026!'
    });
    return { client, accountId: reg.accountId, personalScopeId: reg.personalScopeId };
  }

  it('executes E2E-02: INT-01 4 lots + qty=0 + A->B->A -> N01 -> N02 -> N03 -> I02, and revokes access on member removal', async () => {
    const userA = await registerAndLogin('e2e02-a', 'e2e02-a@example.invalid', 'Thành viên A');
    const userB = await registerAndLogin('e2e02-b', 'e2e02-b@example.invalid', 'Thành viên B');
    const userC = await registerAndLogin('e2e02-c', 'e2e02-c@example.invalid', 'Người ngoài C');

    // A creates a family group and invites B; B accepts (N01/N03 also work for INVITATION)
    const group = await userA.client.createGroup({ name: 'Gia đình E2E-02' });
    const inviteRes = await userA.client.inviteMember(group.groupId, {
      recipientIdentifier: 'e2e02-b@example.invalid',
      expectedVersion: group.version
    });
    if ('alreadyMember' in inviteRes) {
      throw new Error('Expected invitation to be created');
    }

    // B sees INVITATION in N01 and opens it via N03 before joining
    const bInvInbox = await userB.client.listInbox({ type: 'INVITATION', unreadOnly: true });
    expect(bInvInbox.total).toBe(1);
    const bInvEntry = bInvInbox.items[0]!;
    const bInvTarget = await userB.client.openNotification(bInvEntry.notificationId);
    expect(bInvTarget).toEqual<NotificationTargetDto>({
      kind: 'INVITATION',
      objectId: inviteRes.invitationId,
      scopeId: null,
      listId: null
    });

    await userB.client.respondInvitation(inviteRes.invitationId, {
      decision: 'ACCEPT',
      expectedVersion: inviteRes.version
    });

    // A adds 4 lots on businessDate D = 2026-11-25: D+4 (29), D+3 (28), D (25), D-1 (24)
    // plus 1 lot at D+3 (28) then consumed to qty=0
    const addLot = async (name: string, expiryDate: string, key: string, confirmExpired = false) =>
      userA.client.addLot(
        group.groupId,
        {
          foodId: SEED_IDS.foods.tomato,
          enteredName: name,
          quantity: '200',
          conversionId: SEED_IDS.conversions.gToG,
          expiryDate,
          storageLocation: 'Ngăn mát',
          ...(confirmExpired
            ? { confirmExpired: true, reasonNote: 'Đối soát lô quá hạn thử nghiệm' }
            : {})
        },
        key
      );

    const lotD4 = await addLot('Cà chua D+4', '2026-11-29', 'e2e02-lot-d4');
    const lotD3 = await addLot('Cà chua D+3', '2026-11-28', 'e2e02-lot-d3');
    const lotD0 = await addLot('Cà chua D+0', '2026-11-25', 'e2e02-lot-d0');
    const lotDm1 = await addLot('Cà chua D-1', '2026-11-24', 'e2e02-lot-dm1', true);
    const lotZero = await addLot('Cà chua hết lượng', '2026-11-28', 'e2e02-lot-zero');

    const lotD4Id = lotD4.data.lines[0]!.lotId;
    const lotD3Id = lotD3.data.lines[0]!.lotId;
    const lotD0Id = lotD0.data.lines[0]!.lotId;
    const lotDm1Id = lotDm1.data.lines[0]!.lotId;
    const lotZeroId = lotZero.data.lines[0]!.lotId;

    // Consume lotZero completely so balance = 0
    await userA.client.confirmUse(
      group.groupId,
      {
        allocations: [{ lotId: lotZeroId, expectedLotVersion: 1, quantity: '200' }],
        confirmed: true
      },
      'e2e02-use-zero'
    );

    // Run INT-01 internally (no HTTP route exists for INT-01)
    const run1 = await container.expiryReminderService.run('SCHEDULED', clock.now());
    expect(run1.status).toBe('SUCCEEDED');
    expect(run1.notifiedCount).toBe(2); // Only D+3 and D+0

    // Edit D+3 lot expiry date: A (2026-11-28) -> B (2026-11-27) -> A (2026-11-28)
    clock.setNow(new Date('2026-11-25T01:10:00.000Z'));
    const editedB = await userA.client.editLot(group.groupId, lotD3Id, {
      expectedVersion: 1,
      expiryDate: '2026-11-27',
      storageLocation: 'Ngăn mát'
    });
    expect(editedB.version).toBe(2);
    await container.expiryReminderService.run('LOT_CHANGED', clock.now(), lotD3Id);

    clock.setNow(new Date('2026-11-25T01:20:00.000Z'));
    const editedBackA = await userA.client.editLot(group.groupId, lotD3Id, {
      expectedVersion: 2,
      expiryDate: '2026-11-28',
      storageLocation: 'Ngăn mát'
    });
    expect(editedBackA.version).toBe(3);
    const runBackA = await container.expiryReminderService.run('LOT_CHANGED', clock.now(), lotD3Id);
    expect(runBackA.notifiedCount).toBe(0); // Deduped because (lotD3Id, 2026-11-28) already notified

    // Verify N01 listInbox for A (filter type=EXPIRY, unreadOnly=true)
    const aInbox = await userA.client.listInbox({ type: 'EXPIRY', unreadOnly: true });
    expect(aInbox.total).toBe(3); // D+3(A), D+0, D+3(B)
    const notifiedLotIds = aInbox.items.map((e: InboxEntryDto) => e.target.objectId);
    expect(notifiedLotIds).toContain(lotD3Id);
    expect(notifiedLotIds).toContain(lotD0Id);
    expect(notifiedLotIds).not.toContain(lotD4Id);
    expect(notifiedLotIds).not.toContain(lotDm1Id);
    expect(notifiedLotIds).not.toContain(lotZeroId);

    // Pick the first notification for lotD3Id
    const targetEntry = aInbox.items.find((e) => e.target.objectId === lotD3Id)!;
    expect(targetEntry.readAt).toBeNull();

    // N03 openNotification does NOT mark read, returns NotificationTarget, then I02 reads current expiry (2026-11-28) & version (3)
    const openedTarget = await userA.client.openNotification(targetEntry.notificationId);
    expect(openedTarget).toEqual<NotificationTargetDto>({
      kind: 'LOT',
      objectId: lotD3Id,
      scopeId: group.groupId,
      listId: null
    });
    const currentLot = await userA.client.getLot(openedTarget.scopeId!, openedTarget.objectId);
    expect(currentLot.expiryDate).toBe('2026-11-28');
    expect(currentLot.version).toBe(3);

    // Confirm N03 did NOT mark read
    const stillUnread = await userA.client.listInbox({ type: 'EXPIRY', unreadOnly: true });
    expect(stillUnread.total).toBe(3);

    // N02 markNotificationRead is write-once and never increments lot version
    clock.setNow(new Date('2026-11-25T01:30:00.000Z'));
    const read1 = await userA.client.markNotificationRead(targetEntry.notificationId);
    expect(read1.notificationId).toBe(targetEntry.notificationId);

    clock.setNow(new Date('2026-11-25T01:45:00.000Z'));
    const read2 = await userA.client.markNotificationRead(targetEntry.notificationId);
    expect(read2.readAt).toBe(read1.readAt);

    const lotAfterRead = await userA.client.getLot(group.groupId, lotD3Id);
    expect(lotAfterRead.version).toBe(3);

    // Outsider C sees 0 items in N01 and gets 404 on N02/N03
    const cInbox = await userC.client.listInbox();
    expect(cInbox.total).toBe(0);
    await expect(userC.client.openNotification(targetEntry.notificationId)).rejects.toMatchObject({
      status: 404
    });
    await expect(
      userC.client.markNotificationRead(targetEntry.notificationId)
    ).rejects.toMatchObject({
      status: 404
    });

    // Remove B from group -> B's EXPIRY notifications are filtered out BEFORE count in N01 & 404 on N02/N03
    const bInboxBefore = await userB.client.listInbox({ type: 'EXPIRY' });
    expect(bInboxBefore.total).toBe(3);
    const bExpiryId = bInboxBefore.items[0]!.notificationId;

    const latestGroup = await userA.client.getGroup(group.groupId);
    await userA.client.removeGroupMember(group.groupId, userB.accountId, latestGroup.version);

    const bExpiryAfter = await userB.client.listInbox({ type: 'EXPIRY' });
    expect(bExpiryAfter.total).toBe(0);
    expect(bExpiryAfter.items).toEqual([]);
    await expect(userB.client.openNotification(bExpiryId)).rejects.toMatchObject({
      status: 404
    });
    await expect(userB.client.markNotificationRead(bExpiryId)).rejects.toMatchObject({
      status: 404
    });

    // Verify no HTTP route exists to trigger INT-01
    for (const candidatePath of [
      '/api/v1/reminders/run',
      '/api/v1/internal/expiry-reminders/run',
      '/api/v1/notifications/run-expiry'
    ]) {
      const postRes = await request(app).post(candidatePath).set('Origin', ALLOWED_ORIGIN);
      expect(postRes.status).toBe(404);
      const getRes = await request(app).get(candidatePath).set('Origin', ALLOWED_ORIGIN);
      expect(getRes.status).toBe(404);
    }

    // Verify ADMIN cannot access user inbox (404)
    const adminClient = createTabClient(app);
    await adminClient.login({
      identifier: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });
    await expect(adminClient.listInbox()).rejects.toBeInstanceOf(ApiHttpError);
    await expect(adminClient.listInbox()).rejects.toMatchObject({ status: 404 });
  });

  it('serves UI-10 inbox script with no INT-01 trigger button', async () => {
    const res = await request(app).get('/client/ui-10-inbox.js');
    expect(res.status).toBe(200);
    // v4 (AC-12): bỏ ghi chú kỹ thuật "Không có nút chạy nhắc hạn."; kiểm thẳng là không có nút đó.
    expect(res.text).not.toMatch(/chạy nhắc hạn/i);
  });
});
