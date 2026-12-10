import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  formatSafeWebPushError,
  WebPushGateway
} from '../../../src/adapters/push/web-push-gateway.js';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { PostgresPushSubscriptionRepository } from '../../../src/adapters/sql/pg-push-subscription-repository.js';
import { createPgPool } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import { MAX_SUBSCRIPTIONS_PER_ACCOUNT } from '../../../src/contracts/push.js';
import type { ExpiryNotificationWriter } from '../../../src/contracts/reminders.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

/**
 * PWA & Web Push ([BT-R04], INT-01): P01–P03 API, CSRF/Origin checks, SSRF allowlist,
 * reminder -> push after commit & finishRun(), TX-04 rollback sends no push,
 * 410 Gone cleanup, 500 error resilience & sanitized logging, RETRY vs SCHEDULED tags,
 * membership removal / account lock exclusion, per-account subscription cap, and push-off mode.
 * Every `it` is order-independent.
 */

const ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';
const FCM_BASE = 'https://fcm.googleapis.com/fcm/send';
const KEYS = {
  p256dh:
    'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg'
};

interface Sent {
  readonly endpoint: string;
  readonly payload: { title: string; body: string; url: string; tag?: string };
}

interface SessionUser {
  readonly accountId: string;
  readonly cookie: string;
  readonly csrf: string;
  readonly scopeId: string;
}

function testDbUrl(): string {
  if (!process.env.TEST_DATABASE_URL && fs.existsSync('.env')) {
    process.loadEnvFile('.env');
  }
  const url = process.env.TEST_DATABASE_URL;
  if (!url || !new URL(url).pathname.endsWith('_test')) {
    throw new Error('TEST_DATABASE_URL must point to a *_test database.');
  }
  return url;
}

describe('PWA Web Push (P01–P03 + INT-01 push copy)', () => {
  let pool: Pool;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;
  let clock: FixedClock;
  let pushRepo: PostgresPushSubscriptionRepository;
  const sent: Sent[] = [];
  const gatewayErrors: unknown[] = [];
  let nextStatus = 201;
  let onBeforeSend: (() => Promise<void> | void) | null = null;
  let userSeq = 0;

  beforeAll(async () => {
    const dbUrl = testDbUrl();
    pool = createPgPool({ connectionString: dbUrl });
    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);
    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });
    clock = new FixedClock(new Date('2026-11-25T01:00:00.000Z'), 'Asia/Ho_Chi_Minh');
    const config = loadConfig({
      APP_BASE_URL: ORIGIN,
      DATABASE_URL: dbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      VAPID_PUBLIC_KEY: 'BPublicKeyForTests',
      VAPID_PRIVATE_KEY: 'private-key-for-tests',
      VAPID_SUBJECT: 'mailto:ops@example.invalid'
    });
    pushRepo = new PostgresPushSubscriptionRepository(pool);
    const gateway = new WebPushGateway(
      pushRepo,
      {
        publicKey: 'BPublicKeyForTests',
        privateKey: 'x',
        subject: 'mailto:ops@example.invalid'
      },
      {
        onError: (err) => gatewayErrors.push(err),
        send: (async (sub: { endpoint: string }, payload: string) => {
          if (onBeforeSend) {
            await onBeforeSend();
          }
          if (nextStatus >= 400) {
            throw Object.assign(new Error(`push service error for ${sub.endpoint}`), {
              name: 'WebPushError',
              statusCode: nextStatus,
              endpoint: sub.endpoint,
              headers: { authorization: 'Bearer sensitive' },
              body: 'raw provider body'
            });
          }
          sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) as Sent['payload'] });
          return { statusCode: nextStatus, body: '', headers: {} };
        }) as never
      }
    );
    container = createContainer(config, {
      pool,
      clock,
      reminderWakePort: { wake: () => {} },
      pushSubscriptionStore: pushRepo,
      pushNotifier: gateway
    });
    app = createApp(container);
  });

  beforeEach(async () => {
    sent.length = 0;
    gatewayErrors.length = 0;
    nextStatus = 201;
    onBeforeSend = null;
    clock.setNow(new Date('2026-11-25T01:00:00.000Z'));
    // Isolate subscription / reminder / lot state between every `it` for strict order independence.
    await pool.query(`
      DELETE FROM push_subscription;
      DELETE FROM notification_recipient;
      DELETE FROM expiry_reminder;
      DELETE FROM notification;
      DELETE FROM reminder_task;
      DELETE FROM reminder_run;
      DELETE FROM inventory_movement;
      DELETE FROM inventory_lot;
    `);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  async function login(prefix: string): Promise<SessionUser> {
    userSeq += 1;
    const username = `${prefix}_${userSeq}`;
    const email = `${username}@example.invalid`;
    const reg = await request(app).post('/api/v1/auth/register').set('Origin', ORIGIN).send({
      displayName: username,
      username,
      email,
      password: 'UserPass#2026!',
      confirmPassword: 'UserPass#2026!'
    });
    expect(reg.status).toBe(201);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ identifier: email, password: 'UserPass#2026!' });
    expect(res.status).toBe(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    return {
      accountId: reg.body.accountId as string,
      cookie,
      csrf: res.body.csrfToken as string,
      scopeId: reg.body.personalScopeId as string
    };
  }

  async function loginAdmin(): Promise<{ cookie: string; csrf: string }> {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ identifier: 'admin', password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    return { cookie, csrf: res.body.csrfToken as string };
  }

  const post = (
    u: { cookie: string; csrf: string },
    path: string,
    body: unknown,
    targetApp = app
  ) =>
    request(targetApp)
      .post(`/api/v1${path}`)
      .set('Origin', ORIGIN)
      .set('Cookie', u.cookie)
      .set('X-CSRF-Token', u.csrf)
      .set('Content-Type', 'application/json')
      .send(body as object);

  it('serves the PWA files with the right types and Cache-Control: no-cache on /sw.js', async () => {
    const manifest = await request(app).get('/manifest.webmanifest');
    expect(manifest.status).toBe(200);
    expect(manifest.headers['content-type']).toContain('application/manifest+json');
    expect(JSON.parse(manifest.text)).toMatchObject({
      display: 'standalone',
      start_url: '/#/notifications'
    });
    const sw = await request(app).get('/sw.js');
    expect(sw.status).toBe(200);
    expect(sw.headers['content-type']).toContain('javascript');
    expect(sw.headers['cache-control']).toBe('no-cache');
    expect((await request(app).get('/icons/icon-192.png')).status).toBe(200);
  });

  it('P01–P03: requires login, CSRF/Origin, validates input, rejects non-push hosts (SSRF)', async () => {
    expect((await request(app).get('/api/v1/push/public-key')).status).toBe(401);
    const u = await login('push_a');
    const endpoint = `${FCM_BASE}/dev-a-${randomUUID()}`;

    const key = await request(app).get('/api/v1/push/public-key').set('Cookie', u.cookie);
    expect(key.body).toEqual({ publicKey: 'BPublicKeyForTests' });

    // Missing Origin or wrong X-CSRF-Token on P02 & P03 -> 403
    const p02NoOrigin = await request(app)
      .post('/api/v1/push/subscriptions')
      .set('Cookie', u.cookie)
      .set('X-CSRF-Token', u.csrf)
      .set('Content-Type', 'application/json')
      .send({ endpoint, keys: KEYS });
    expect(p02NoOrigin.status).toBe(403);

    const p02BadCsrf = await request(app)
      .post('/api/v1/push/subscriptions')
      .set('Origin', ORIGIN)
      .set('Cookie', u.cookie)
      .set('X-CSRF-Token', 'wrong-csrf-token')
      .set('Content-Type', 'application/json')
      .send({ endpoint, keys: KEYS });
    expect(p02BadCsrf.status).toBe(403);

    const p03NoOrigin = await request(app)
      .post('/api/v1/push/subscriptions/remove')
      .set('Cookie', u.cookie)
      .set('X-CSRF-Token', u.csrf)
      .set('Content-Type', 'application/json')
      .send({ endpoint });
    expect(p03NoOrigin.status).toBe(403);

    const p03BadCsrf = await request(app)
      .post('/api/v1/push/subscriptions/remove')
      .set('Origin', ORIGIN)
      .set('Cookie', u.cookie)
      .set('X-CSRF-Token', 'wrong-csrf-token')
      .set('Content-Type', 'application/json')
      .send({ endpoint });
    expect(p03BadCsrf.status).toBe(403);

    // SSRF & schema validation
    const ssrf = await post(u, '/push/subscriptions', {
      endpoint: 'https://169.254.169.254/x',
      keys: KEYS
    });
    expect(ssrf.status).toBe(422);
    expect(ssrf.body.fieldErrors[0].field).toBe('endpoint');
    expect(
      (
        await post(u, '/push/subscriptions', {
          endpoint,
          keys: { p256dh: 'bad key!', auth: 'a' }
        })
      ).status
    ).toBe(422);
    expect(
      (await post(u, '/push/subscriptions', { endpoint, keys: KEYS, extra: 1 })).status
    ).toBe(400);

    expect(
      (await post(u, '/push/subscriptions', { endpoint, expirationTime: null, keys: KEYS })).status
    ).toBe(204);
    // Idempotent re-subscribe
    expect((await post(u, '/push/subscriptions', { endpoint, keys: KEYS })).status).toBe(204);
    const rows = await pool.query('SELECT count(*)::int AS n FROM push_subscription');
    expect(rows.rows[0].n).toBe(1);
  });

  it('a reminder is pushed after commit & finishRun; 410 Gone deletes the subscription', async () => {
    const a = await login('push_rebind_old');
    const u = await login('push_b');
    const endpoint = `${FCM_BASE}/dev-b-${randomUUID()}`;
    expect((await post(a, '/push/subscriptions', { endpoint, keys: KEYS })).status).toBe(204);
    // Re-bind same browser endpoint to account B
    expect((await post(u, '/push/subscriptions', { endpoint, keys: KEYS })).status).toBe(204);

    const lot = await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Cà chua push',
      quantity: '200',
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: '2026-11-27',
      storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', `push-lot-${randomUUID()}`);
    expect(lot.status).toBe(201);

    let runningCountDuringPush = -1;
    onBeforeSend = async () => {
      const r = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM reminder_run WHERE status = 'RUNNING'`
      );
      runningCountDuringPush = r.rows[0]!.n;
    };

    await container.expiryReminderService.run('SCHEDULED', clock.now());
    // [BT-R04]/INT-01: finishRun() already finalized reminder_run BEFORE sendDigestPush() ran
    expect(runningCountDuringPush).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.endpoint).toBe(endpoint);
    expect(sent[0]!.payload.url).toBe('#/notifications');
    expect(sent[0]!.payload.body).toContain('Cà chua push');
    const inbox = await request(app).get('/api/v1/notifications').set('Cookie', u.cookie);
    expect(inbox.body.total).toBe(1);

    // 410 Gone deletes subscription and run still succeeds
    onBeforeSend = null;
    nextStatus = 410;
    await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Cà chua push 2',
      quantity: '100',
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: '2026-11-26',
      storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', `push-lot-${randomUUID()}`);
    const run = await container.expiryReminderService.run('SCHEDULED', clock.now());
    expect(run.notifiedCount).toBe(1);
    const left = await pool.query('SELECT count(*)::int AS n FROM push_subscription');
    expect(left.rows[0].n).toBe(0);
  });

  it('[BT-R04]/INT-01 digest: nhiều lô -> 1 push tóm tắt; RETRY dùng tag khác SCHEDULED; giờ yên lặng chỉ ghi hộp thư', async () => {
    const u = await login('push_digest');
    const endpoint = `${FCM_BASE}/digest-${randomUUID()}`;
    expect((await post(u, '/push/subscriptions', { endpoint, keys: KEYS })).status).toBe(204);

    const names = ['Sữa tươi', 'Thịt bò', 'Cà rốt', 'Trứng gà', 'Đậu phụ'];
    for (const enteredName of names) {
      const lot = await post(u, `/scopes/${u.scopeId}/lots`, {
        foodId: SEED_IDS.foods.tomato,
        enteredName,
        quantity: '100',
        conversionId: SEED_IDS.conversions.gToG,
        expiryDate: '2026-11-27',
        storageLocation: 'Ngăn mát'
      }).set('Idempotency-Key', `digest-lot-${randomUUID()}`);
      expect(lot.status).toBe(201);
    }

    const run = await container.expiryReminderService.run(
      'SCHEDULED',
      new Date('2026-11-25T10:00:00.000Z') // 17:00 VN
    );
    expect(run.notifiedCount).toBe(5);
    const scheduledPush = sent.filter((s) => s.endpoint === endpoint);
    expect(scheduledPush).toHaveLength(1);
    expect(scheduledPush[0]!.payload.title).toBe('5 món sắp hết hạn');
    expect(scheduledPush[0]!.payload.body).toContain('và 2 món khác');
    expect(scheduledPush[0]!.payload.tag).toBe('expiry-digest-2026-11-25');

    // Add a new lot whose pending task is processed via RETRY on the same day -> distinct tag!
    const retryLot = await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Bơ tươi retry',
      quantity: '100',
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: '2026-11-26',
      storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', `retry-lot-${randomUUID()}`);
    expect(retryLot.status).toBe(201);

    sent.length = 0;
    const retryRun = await container.expiryReminderService.run(
      'RETRY',
      new Date('2026-11-25T10:05:00.000Z') // 17:05 VN
    );
    expect(retryRun.notifiedCount).toBe(1);
    const retryPush = sent.filter((s) => s.endpoint === endpoint);
    expect(retryPush).toHaveLength(1);
    expect(retryPush[0]!.payload.tag).toBe(`expiry-retry-${retryRun.runId}`);
    expect(retryPush[0]!.payload.tag).not.toBe('expiry-digest-2026-11-25');

    // 23:00 VN: quiet hours write inbox only, zero push
    const late = await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Nấm',
      quantity: '100',
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: '2026-11-26',
      storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', `digest-lot-late-${randomUUID()}`);
    sent.length = 0;
    const night = await container.expiryReminderService.run(
      'LOT_CHANGED',
      new Date('2026-11-25T16:00:00.000Z'),
      late.body.lines[0].lotId
    );
    expect(night.notifiedCount).toBe(1);
    expect(sent.filter((s) => s.endpoint === endpoint)).toHaveLength(0);
    const inboxAfter = await request(app).get('/api/v1/notifications').set('Cookie', u.cookie);
    expect(inboxAfter.body.total).toBe(7);
  });

  it('[BT-R04]/INT-01: push 500 error does not break reminder_run and sanitized error omits endpoint/headers/body', async () => {
    const u = await login('push_err500');
    const endpoint = `${FCM_BASE}/secret-device-token-500`;
    expect((await post(u, '/push/subscriptions', { endpoint, keys: KEYS })).status).toBe(204);

    await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Cà chua 500',
      quantity: '100',
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: '2026-11-26',
      storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', `err500-lot-${randomUUID()}`);

    nextStatus = 500;
    const run = await container.expiryReminderService.run('SCHEDULED', clock.now());
    expect(run.status).toBe('SUCCEEDED');
    expect(run.notifiedCount).toBe(1);
    expect(run.failedCount).toBe(0);
    expect(gatewayErrors).toHaveLength(1);

    const safe = formatSafeWebPushError(gatewayErrors[0]);
    expect(safe.statusCode).toBe(500);
    expect(JSON.stringify(safe)).not.toContain('secret-device-token-500');
    expect(JSON.stringify(safe)).not.toContain('sensitive');
    expect(JSON.stringify(safe)).not.toContain('raw provider body');

    // Subscription is NOT deleted on transient 500
    const left = await pool.query('SELECT count(*)::int AS n FROM push_subscription');
    expect(left.rows[0].n).toBe(1);
  });

  it('[BT-R04]/INT-01: TX-04 rollback sends zero push', async () => {
    const u = await login('push_tx04_rb');
    const endpoint = `${FCM_BASE}/rb-${randomUUID()}`;
    expect((await post(u, '/push/subscriptions', { endpoint, keys: KEYS })).status).toBe(204);

    await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Cà chua rollback',
      quantity: '100',
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: '2026-11-26',
      storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', `rb-lot-${randomUUID()}`);

    const failingWriter: ExpiryNotificationWriter = {
      findReminder: async () => null,
      insertExpiry: async () => {
        throw new Error('SIMULATED_TX04_FAILURE');
      }
    };
    const rollbackSent: Sent[] = [];
    const faultContainer = createContainer(
      loadConfig({
        APP_BASE_URL: ORIGIN,
        DATABASE_URL: testDbUrl(),
        BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
        VAPID_PUBLIC_KEY: 'BPublicKeyForTests',
        VAPID_PRIVATE_KEY: 'private-key-for-tests',
        VAPID_SUBJECT: 'mailto:ops@example.invalid'
      }),
      {
        pool,
        clock,
        reminderWakePort: { wake: () => {} },
        expiryNotificationWriter: failingWriter,
        pushSubscriptionStore: pushRepo,
        pushNotifier: new WebPushGateway(
          pushRepo,
          { publicKey: 'BPublicKeyForTests', privateKey: 'x', subject: 'mailto:ops@example.invalid' },
          {
            send: (async (sub: { endpoint: string }, payload: string) => {
              rollbackSent.push({
                endpoint: sub.endpoint,
                payload: JSON.parse(payload) as Sent['payload']
              });
              return { statusCode: 201, body: '', headers: {} };
            }) as never
          }
        )
      }
    );
    try {
      const run = await faultContainer.expiryReminderService.run('SCHEDULED', clock.now());
      expect(run.notifiedCount).toBe(0);
      expect(run.failedCount).toBe(1);
      expect(rollbackSent).toHaveLength(0);
    } finally {
      await faultContainer.close();
    }
  });

  it('[BT-R04]/E2E-05/UC-15: member removed from group and locked account do NOT receive group expiry push', async () => {
    const leader = await login('push_grp_leader');
    const removedMember = await login('push_grp_removed');
    const lockedMember = await login('push_grp_locked');
    const admin = await loginAdmin();

    const leaderEp = `${FCM_BASE}/grp-leader-${randomUUID()}`;
    const removedEp = `${FCM_BASE}/grp-removed-${randomUUID()}`;
    const lockedEp = `${FCM_BASE}/grp-locked-${randomUUID()}`;
    expect((await post(leader, '/push/subscriptions', { endpoint: leaderEp, keys: KEYS })).status).toBe(204);
    expect((await post(removedMember, '/push/subscriptions', { endpoint: removedEp, keys: KEYS })).status).toBe(204);
    expect((await post(lockedMember, '/push/subscriptions', { endpoint: lockedEp, keys: KEYS })).status).toBe(204);

    // Create group and add both members
    const grpRes = await post(leader, '/groups', { name: 'Nhóm test push' });
    expect(grpRes.status).toBe(201);
    const groupId = grpRes.body.groupId as string;
    let groupVersion = grpRes.body.version as number;

    for (const member of [removedMember, lockedMember]) {
      const uRow = await pool.query<{ email: string }>(
        'SELECT email FROM account WHERE account_id = $1',
        [member.accountId]
      );
      const inv = await post(leader, `/scopes/${groupId}/group/invitations`, {
        recipientIdentifier: uRow.rows[0]!.email,
        expectedVersion: groupVersion
      });
      expect(inv.status).toBe(201);
      groupVersion += 1;
      const invitationId = inv.body.invitationId as string;
      const invVersion = inv.body.version as number;

      const acc = await post(member, `/invitations/${invitationId}/response`, {
        decision: 'ACCEPT',
        expectedVersion: invVersion
      });
      expect(acc.status).toBe(200);
      groupVersion += 1;
    }

    // Remove removedMember from group (E2E-05 / A16)
    const rmRes = await request(app)
      .delete(
        `/api/v1/scopes/${groupId}/group/members/${removedMember.accountId}?expectedVersion=${groupVersion}`
      )
      .set('Origin', ORIGIN)
      .set('Cookie', leader.cookie)
      .set('X-CSRF-Token', leader.csrf);
    expect(rmRes.status).toBe(200);

    // Lock lockedMember via admin (UC-15 / A23)
    const lockRes = await post(admin, `/admin/accounts/${lockedMember.accountId}/lock`, {
      expectedVersion: 1,
      reason: 'Kiểm thử khóa tài khoản không nhận push'
    });
    expect(lockRes.status).toBe(200);

    // Add an expiring lot to the group scope
    const lotRes = await post(leader, `/scopes/${groupId}/lots`, {
      foodId: SEED_IDS.foods.tomato,
      enteredName: 'Cá hồi nhóm',
      quantity: '300',
      conversionId: SEED_IDS.conversions.gToG,
      expiryDate: '2026-11-26',
      storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', `grp-lot-${randomUUID()}`);
    expect(lotRes.status).toBe(201);

    const run = await container.expiryReminderService.run('SCHEDULED', clock.now());
    expect(run.notifiedCount).toBe(1);
    const deliveredEndpoints = sent.map((s) => s.endpoint);
    expect(deliveredEndpoints).toEqual([leaderEp]);
    expect(deliveredEndpoints).not.toContain(removedEp);
    expect(deliveredEndpoints).not.toContain(lockedEp);
  });

  it('[BT-R04]: caps subscriptions per account at MAX_SUBSCRIPTIONS_PER_ACCOUNT by evicting oldest', async () => {
    const u = await login('push_cap');
    const totalToCreate = MAX_SUBSCRIPTIONS_PER_ACCOUNT + 2;
    const endpoints: string[] = [];
    for (let i = 0; i < totalToCreate; i += 1) {
      const ep = `${FCM_BASE}/cap-${i}-${randomUUID()}`;
      endpoints.push(ep);
      const res = await post(u, '/push/subscriptions', { endpoint: ep, keys: KEYS });
      expect(res.status).toBe(204);
    }

    const stored = await pool.query<{ endpoint: string }>(
      `SELECT endpoint FROM push_subscription WHERE account_id = $1 ORDER BY created_at ASC`,
      [u.accountId]
    );
    expect(stored.rows).toHaveLength(MAX_SUBSCRIPTIONS_PER_ACCOUNT);
    const kept = stored.rows.map((r) => r.endpoint);
    // The 2 oldest were evicted; the newest MAX_SUBSCRIPTIONS_PER_ACCOUNT remain
    expect(kept).not.toContain(endpoints[0]);
    expect(kept).not.toContain(endpoints[1]);
    expect(kept).toEqual(endpoints.slice(2));
  });

  it('remove only deletes the caller own subscription', async () => {
    const a = await login('push_c');
    const b = await login('push_d');
    const ep = `${FCM_BASE}/owner-${randomUUID()}`;
    expect((await post(a, '/push/subscriptions', { endpoint: ep, keys: KEYS })).status).toBe(204);
    expect((await post(b, '/push/subscriptions/remove', { endpoint: ep })).status).toBe(204);
    expect((await pool.query('SELECT 1 FROM push_subscription')).rowCount).toBe(1);
    expect((await post(a, '/push/subscriptions/remove', { endpoint: ep })).status).toBe(204);
    expect((await pool.query('SELECT 1 FROM push_subscription')).rowCount).toBe(0);
  });

  it('push off (no VAPID keys): public key is null and subscribe answers 503', async () => {
    const offContainer = createContainer(
      loadConfig({
        APP_BASE_URL: ORIGIN,
        DATABASE_URL: testDbUrl(),
        BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
      }),
      { pool, clock, reminderWakePort: { wake: () => {} } }
    );
    const offApp = createApp(offContainer);
    try {
      const u = await login('push_e');
      expect(
        (await request(offApp).get('/api/v1/push/public-key').set('Cookie', u.cookie)).body
      ).toEqual({ publicKey: null });
      const res = await post(
        u,
        '/push/subscriptions',
        { endpoint: `${FCM_BASE}/off-${randomUUID()}`, keys: KEYS },
        offApp
      );
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('PUSH_NOT_CONFIGURED');
    } finally {
      await offContainer.close();
    }
  });
});
