import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebPushGateway } from '../../../src/adapters/push/web-push-gateway.js';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { createPgPool } from '../../../src/adapters/sql/pool.js';
import { SEED_IDS, seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

/**
 * PWA & Web Push: P01–P03 API, SSRF allowlist, reminder -> push after commit,
 * 410 Gone cleanup, account re-binding, and push-off mode. The push service is faked;
 * encryption/VAPID signing is the `web-push` library's job.
 */

const ORIGIN = 'http://localhost:3000';
const ADMIN_PASSWORD = 'Admin#2026!ValidPassword';
const FCM = 'https://fcm.googleapis.com/fcm/send/device-1';
const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

interface Sent {
  readonly endpoint: string;
  readonly payload: { title: string; body: string; url: string; tag?: string };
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
  const sent: Sent[] = [];
  let nextStatus = 201;

  beforeAll(async () => {
    const dbUrl = testDbUrl();
    pool = createPgPool({ connectionString: dbUrl });
    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);
    await seedDatabase(pool, { username: 'admin', email: 'admin@dichotienloi.local', password: ADMIN_PASSWORD });
    clock = new FixedClock(new Date('2026-11-25T01:00:00.000Z'), 'Asia/Ho_Chi_Minh');
    const config = loadConfig({
      APP_BASE_URL: ORIGIN,
      DATABASE_URL: dbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      VAPID_PUBLIC_KEY: 'BPublicKeyForTests',
      VAPID_PRIVATE_KEY: 'private-key-for-tests',
      VAPID_SUBJECT: 'mailto:ops@example.invalid'
    });
    const gateway = new WebPushGateway(
      pool,
      { publicKey: 'BPublicKeyForTests', privateKey: 'x', subject: 'mailto:ops@example.invalid' },
      {
        send: (async (sub: { endpoint: string }, payload: string) => {
          if (nextStatus >= 400) {
            throw Object.assign(new Error('push service error'), { statusCode: nextStatus });
          }
          sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) as Sent['payload'] });
          return { statusCode: nextStatus, body: '', headers: {} };
        }) as never
      }
    );
    container = createContainer(config, { pool, clock, reminderWakePort: { wake: () => {} }, pushGateway: gateway });
    app = createApp(container);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  async function login(username: string) {
    const email = `${username}@example.invalid`;
    const reg = await request(app).post('/api/v1/auth/register').set('Origin', ORIGIN).send({
      displayName: username, username, email, password: 'UserPass#2026!', confirmPassword: 'UserPass#2026!'
    });
    expect(reg.status).toBe(201);
    const res = await request(app).post('/api/v1/auth/login').set('Origin', ORIGIN)
      .send({ identifier: email, password: 'UserPass#2026!' });
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
    return { cookie, csrf: res.body.csrfToken as string, scopeId: reg.body.personalScopeId as string };
  }

  const post = (u: { cookie: string; csrf: string }, path: string, body: unknown) =>
    request(app).post(`/api/v1${path}`).set('Origin', ORIGIN).set('Cookie', u.cookie)
      .set('X-CSRF-Token', u.csrf).set('Content-Type', 'application/json').send(body as object);

  it('serves the PWA files with the right types', async () => {
    const manifest = await request(app).get('/manifest.webmanifest');
    expect(manifest.status).toBe(200);
    expect(manifest.headers['content-type']).toContain('application/manifest+json');
    expect(JSON.parse(manifest.text)).toMatchObject({ display: 'standalone', start_url: '/#/notifications' });
    const sw = await request(app).get('/sw.js');
    expect(sw.status).toBe(200);
    expect(sw.headers['content-type']).toContain('javascript');
    expect((await request(app).get('/icons/icon-192.png')).status).toBe(200);
  });

  it('P01–P03: requires login, validates input, rejects non-push hosts (SSRF)', async () => {
    expect((await request(app).get('/api/v1/push/public-key')).status).toBe(401);
    const u = await login('push_a');
    const key = await request(app).get('/api/v1/push/public-key').set('Cookie', u.cookie);
    expect(key.body).toEqual({ publicKey: 'BPublicKeyForTests' });

    const ssrf = await post(u, '/push/subscriptions', { endpoint: 'https://169.254.169.254/x', keys: KEYS });
    expect(ssrf.status).toBe(422);
    expect(ssrf.body.fieldErrors[0].field).toBe('endpoint');
    expect((await post(u, '/push/subscriptions', { endpoint: FCM, keys: { p256dh: 'bad key!', auth: 'a' } })).status).toBe(422);
    expect((await post(u, '/push/subscriptions', { endpoint: FCM, keys: KEYS, extra: 1 })).status).toBe(400);

    expect((await post(u, '/push/subscriptions', { endpoint: FCM, expirationTime: null, keys: KEYS })).status).toBe(204);
    // Idempotent re-subscribe
    expect((await post(u, '/push/subscriptions', { endpoint: FCM, keys: KEYS })).status).toBe(204);
    const rows = await pool.query('SELECT count(*)::int AS n FROM push_subscription');
    expect(rows.rows[0].n).toBe(1);
  });

  it('a reminder is pushed after commit to the lot scope recipients; 410 Gone deletes the subscription', async () => {
    const u = await login('push_b');
    expect((await post(u, '/push/subscriptions', { endpoint: FCM, keys: KEYS })).status).toBe(204); // re-bound to B
    const lot = await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato, enteredName: 'Cà chua push', quantity: '200',
      conversionId: SEED_IDS.conversions.gToG, expiryDate: '2026-11-27', storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', 'push-lot-1');
    expect(lot.status).toBe(201);

    sent.length = 0;
    await container.expiryReminderService.run('SCHEDULED', clock.now());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.endpoint).toBe(FCM);
    expect(sent[0]!.payload.url).toBe('#/notifications');
    expect(sent[0]!.payload.body).toContain('Cà chua push');
    const inbox = await request(app).get('/api/v1/notifications').set('Cookie', u.cookie);
    expect(inbox.body.total).toBe(1); // inbox is still the source of truth

    // Device uninstalled the app: push service answers 410, row is removed, run still succeeds
    nextStatus = 410;
    await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato, enteredName: 'Cà chua push 2', quantity: '100',
      conversionId: SEED_IDS.conversions.gToG, expiryDate: '2026-11-26', storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', 'push-lot-2');
    const run = await container.expiryReminderService.run('SCHEDULED', clock.now());
    expect(run.notifiedCount).toBe(1);
    const left = await pool.query('SELECT count(*)::int AS n FROM push_subscription');
    expect(left.rows[0].n).toBe(0);
    nextStatus = 201;
  });

  it('gom push: nhiều lô trong 1 lần quét -> mỗi người 1 push tóm tắt; giờ yên lặng chỉ ghi hộp thư', async () => {
    const u = await login('push_digest');
    const endpoint = FCM + '-digest';
    expect((await post(u, '/push/subscriptions', { endpoint, keys: KEYS })).status).toBe(204);
    const names = ['Sữa tươi', 'Thịt bò', 'Cà rốt', 'Trứng gà', 'Đậu phụ'];
    for (const [i, enteredName] of names.entries()) {
      const lot = await post(u, `/scopes/${u.scopeId}/lots`, {
        foodId: SEED_IDS.foods.tomato, enteredName, quantity: '100',
        conversionId: SEED_IDS.conversions.gToG, expiryDate: '2026-11-27', storageLocation: 'Ngăn mát'
      }).set('Idempotency-Key', `digest-lot-${i}`);
      expect(lot.status).toBe(201);
    }

    sent.length = 0;
    const run = await container.expiryReminderService.run('SCHEDULED', new Date('2026-11-25T10:00:00.000Z')); // 17:00 VN
    expect(run.notifiedCount).toBe(5);
    const mine = sent.filter((s) => s.endpoint === endpoint);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.payload.title).toBe('5 món sắp hết hạn');
    expect(mine[0]!.payload.body).toContain('và 2 món khác');
    expect(mine[0]!.payload.tag).toBe('expiry-digest-2026-11-25');
    const inbox = await request(app).get('/api/v1/notifications').set('Cookie', u.cookie);
    expect(inbox.body.total).toBe(5); // hộp thư vẫn mỗi lô một thông báo

    // Quét lại cùng ngày: không nhắc trùng, không push
    sent.length = 0;
    await container.expiryReminderService.run('SCHEDULED', new Date('2026-11-25T10:05:00.000Z'));
    expect(sent.filter((s) => s.endpoint === endpoint)).toHaveLength(0);

    // 23:00 VN: lô mới vẫn vào hộp thư nhưng không push
    const late = await post(u, `/scopes/${u.scopeId}/lots`, {
      foodId: SEED_IDS.foods.tomato, enteredName: 'Nấm', quantity: '100',
      conversionId: SEED_IDS.conversions.gToG, expiryDate: '2026-11-26', storageLocation: 'Ngăn mát'
    }).set('Idempotency-Key', 'digest-lot-late');
    sent.length = 0;
    const night = await container.expiryReminderService.run('LOT_CHANGED', new Date('2026-11-25T16:00:00.000Z'), late.body.lines[0].lotId);
    expect(night.notifiedCount).toBe(1);
    expect(sent.filter((s) => s.endpoint === endpoint)).toHaveLength(0);
    const inboxAfter = await request(app).get('/api/v1/notifications').set('Cookie', u.cookie);
    expect(inboxAfter.body.total).toBe(6);
    expect((await post(u, '/push/subscriptions/remove', { endpoint })).status).toBe(204);
  });

  it('remove only deletes the caller own subscription', async () => {
    const a = await login('push_c');
    const b = await login('push_d');
    expect((await post(a, '/push/subscriptions', { endpoint: FCM + '-c', keys: KEYS })).status).toBe(204);
    expect((await post(b, '/push/subscriptions/remove', { endpoint: FCM + '-c' })).status).toBe(204);
    expect((await pool.query('SELECT 1 FROM push_subscription')).rowCount).toBe(1);
    expect((await post(a, '/push/subscriptions/remove', { endpoint: FCM + '-c' })).status).toBe(204);
    expect((await pool.query('SELECT 1 FROM push_subscription')).rowCount).toBe(0);
  });

  it('push off (no VAPID keys): public key is null and subscribe answers 503', async () => {
    const offContainer = createContainer(
      loadConfig({ APP_BASE_URL: ORIGIN, DATABASE_URL: testDbUrl(), BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD }),
      { pool, clock, reminderWakePort: { wake: () => {} } }
    );
    const offApp = createApp(offContainer);
    const appBackup = app;
    app = offApp;
    try {
      const u = await login('push_e');
      expect((await request(app).get('/api/v1/push/public-key').set('Cookie', u.cookie)).body).toEqual({ publicKey: null });
      const res = await post(u, '/push/subscriptions', { endpoint: FCM, keys: KEYS });
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('PUSH_NOT_CONFIGURED');
    } finally {
      app = appBackup;
      await offContainer.close();
    }
  });
});
