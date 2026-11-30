import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { PostgresFoodInventoryRepository } from '../../../src/adapters/sql/pg-food-inventory-repository.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import type { ReminderWakePort } from '../../../src/contracts/inventory.js';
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

describe('T-15: Inventory Lots, Snapshot, Manual Entry, Metadata Edit, Storage Guide & History (UC-07 I01–I05, I10–I11, SQ-07a, DB-T07, DB-T10)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let wokenLotIds: string[];
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let ownerA: AuthSessionInfo;
  let memberB: AuthSessionInfo;
  let outsiderC: AuthSessionInfo;
  let adminCookie: string;
  let adminCsrf: string;

  let groupId: string;
  let foodTomatoId: string;
  let foodCategoryOnlyId: string;
  let foodNoGuideId: string;
  let foodInactiveId: string;
  let vegCategoryId: string;
  let noGuideCategoryId: string;
  let gramUnitId: string;
  let kgUnitId: string;
  let gramConversionId: string;
  let kgConversionId: string;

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

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await runMigrations(pool);
    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    // Fixed business date: 2026-11-18 (Asia/Ho_Chi_Minh, UTC+7 = 08:00 VN)
    clock = new FixedClock('2026-11-18T01:00:00.000Z');
    wokenLotIds = [];

    const wakePort: ReminderWakePort = {
      wake(lotId) {
        wokenLotIds.push(lotId);
      }
    };

    const config = loadConfig({
      ...process.env,
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });

    container = createContainer(config, {
      pool,
      clock,
      reminderWakePort: wakePort
    });
    app = createApp(container);

    // Fetch seeded catalog IDs
    const tomatoRes = await pool.query<{ food_id: string; category_id: string }>(
      `SELECT food_id, category_id FROM standard_food WHERE code = 'TOMATO' LIMIT 1`
    );
    foodTomatoId = tomatoRes.rows[0]!.food_id;
    vegCategoryId = tomatoRes.rows[0]!.category_id;

    // Ensure TOMATO has food-level storage guide and its category has category-level guide
    await pool.query(
      `UPDATE standard_food SET storage_guide = 'Bảo quản ngăn mát 5-8°C, tránh rửa trước khi cất.' WHERE food_id = $1`,
      [foodTomatoId]
    );
    await pool.query(
      `UPDATE food_category SET storage_guide = 'Giữ rau củ khô ráo trong túi thoáng khí.' WHERE category_id = $1`,
      [vegCategoryId]
    );

    // Create additional foods for storage-guide fallback tests (CATEGORY & NONE) and INACTIVE guard
    foodCategoryOnlyId = randomUUID();
    await pool.query(
      `INSERT INTO standard_food (food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no)
       VALUES ($1, $2, 'SPINACH_TEST', 'Rau chân vịt', NULL, TRUE, 'ACTIVE', 1)`,
      [foodCategoryOnlyId, vegCategoryId]
    );

    noGuideCategoryId = randomUUID();
    await pool.query(
      `INSERT INTO food_category (category_id, code, name, storage_guide, status, version_no)
       VALUES ($1, 'NOGUIDE_CAT', 'Nhóm chưa có hướng dẫn', NULL, 'ACTIVE', 1)`,
      [noGuideCategoryId]
    );

    foodNoGuideId = randomUUID();
    await pool.query(
      `INSERT INTO standard_food (food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no)
       VALUES ($1, $2, 'MYSTERY_DRY', 'Đồ khô chưa có hướng dẫn', NULL, TRUE, 'ACTIVE', 1)`,
      [foodNoGuideId, noGuideCategoryId]
    );

    foodInactiveId = randomUUID();
    await pool.query(
      `INSERT INTO standard_food (food_id, category_id, code, name, storage_guide, safety_reviewed, status, version_no)
       VALUES ($1, $2, 'INACTIVE_FOOD_T15', 'Thực phẩm đã ngừng', NULL, TRUE, 'INACTIVE', 1)`,
      [foodInactiveId, vegCategoryId]
    );

    const gramRes = await pool.query<{ conversion_id: string; from_unit_id: string }>(
      `SELECT uc.conversion_id, uc.from_unit_id
       FROM unit_conversion uc
       JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
       JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
       WHERE fu.code = 'g' AND tu.code = 'g' AND uc.enabled = TRUE
       LIMIT 1`
    );
    gramConversionId = gramRes.rows[0]!.conversion_id;
    gramUnitId = gramRes.rows[0]!.from_unit_id;

    const kgRes = await pool.query<{ conversion_id: string; from_unit_id: string }>(
      `SELECT uc.conversion_id, uc.from_unit_id
       FROM unit_conversion uc
       JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
       JOIN measurement_unit tu ON tu.unit_id = uc.to_unit_id
       WHERE fu.code = 'kg' AND tu.code = 'g' AND uc.enabled = TRUE
       LIMIT 1`
    );
    kgConversionId = kgRes.rows[0]!.conversion_id;
    kgUnitId = kgRes.rows[0]!.from_unit_id;

    // Register users & admin
    ownerA = await registerAndLogin('Owner A', 'inv_owner_a', 'inv_owner_a@example.com');
    memberB = await registerAndLogin('Member B', 'inv_member_b', 'inv_member_b@example.com');
    outsiderC = await registerAndLogin('Outsider C', 'inv_outsider_c', 'inv_outsider_c@example.com');

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'admin', password: ADMIN_PASSWORD });
    expect(adminLogin.status).toBe(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
    adminCsrf = adminLogin.body.csrfToken as string;

    // Create family group with ownerA + memberB
    const grpRes = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Gia đình Kho T15' });
    expect(grpRes.status).toBe(201);
    groupId = grpRes.body.groupId as string;

    const invRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.username, expectedVersion: 1 });
    expect(invRes.status).toBe(201);

    const accRes = await request(app)
      .post(`/api/v1/invitations/${invRes.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: invRes.body.version });
    expect(accRes.status).toBe(200);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('DB-T07: I04 manual addLot creates two distinct lots on two entries, enforces ACTIVE foodId, idempotency replay/mismatch & past-expiry reconciliation', async () => {
    wokenLotIds.length = 0;

    // Reject foodId = null (ST-16 requires ACTIVE standard food for I04)
    const nullFoodRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-null-food')
      .set('Content-Type', 'application/json')
      .send({
        foodId: null,
        enteredName: 'Rau nhà trồng',
        quantity: '200',
        conversionId: gramConversionId,
        expiryDate: '2026-11-25',
        storageLocation: 'Ngăn mát'
      });
    expect(nullFoodRes.status).toBe(422);
    expect(nullFoodRes.body.fieldErrors?.[0]?.field).toBe('foodId');

    // Reject INACTIVE standard food
    const inactiveFoodRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-inactive-food')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodInactiveId,
        enteredName: 'Thực phẩm đã ngừng',
        quantity: '200',
        conversionId: gramConversionId,
        expiryDate: '2026-11-25',
        storageLocation: 'Ngăn mát'
      });
    expect(inactiveFoodRes.status).toBe(422);

    // 1st manual entry (0.5 kg -> 500 g standard)
    const lot1Body = {
      foodId: foodTomatoId,
      enteredName: 'Cà chua bi',
      categoryOverrideId: null,
      quantity: '0.5',
      conversionId: kgConversionId,
      expiryDate: '2026-11-25', // D+7 -> VALID
      storageLocation: 'Ngăn mát',
      confirmExpired: false,
      reasonNote: null
    };
    const add1 = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-manual-1')
      .set('Content-Type', 'application/json')
      .send(lot1Body);
    expect(add1.status).toBe(201);
    expect(add1.body.type).toBe('MANUAL_IN');
    expect(add1.body.lines).toHaveLength(1);
    expect(add1.body.lines[0].itemId).toBeNull();
    expect(add1.body.lines[0].quantityDelta).toBe('0.500000');
    expect(add1.body.lines[0].unitId).toBe(kgUnitId);
    expect(add1.body.lines[0].lotVersionAfter).toBe(1);

    const lot1Id = add1.body.lines[0].lotId as string;
    const change1Id = add1.body.changeId as string;
    expect(wokenLotIds).toContain(lot1Id);

    // Verify no PURCHASE_LINE exists for manual lot & REMINDER_TASK is PENDING
    const plCount = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM purchase_line WHERE lot_id = $1`,
      [lot1Id]
    );
    expect(Number(plCount.rows[0]!.cnt)).toBe(0);

    const taskRes = await pool.query<{ status: string; requested_lot_version: number }>(
      `SELECT status, requested_lot_version FROM reminder_task WHERE lot_id = $1`,
      [lot1Id]
    );
    expect(taskRes.rows[0]).toEqual({ status: 'PENDING', requested_lot_version: 1 });

    // Idempotency replay with same key & equivalent decimal body -> 200 + Idempotency-Replayed: true
    const replay1 = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-manual-1')
      .set('Content-Type', 'application/json')
      .send({ ...lot1Body, quantity: '0.500000' });
    expect(replay1.status).toBe(200);
    expect(replay1.headers['idempotency-replayed']).toBe('true');
    expect(replay1.body).toEqual(add1.body);

    // Same key with different quantity -> 409 IDEMPOTENCY_MISMATCH
    const mismatch1 = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-manual-1')
      .set('Content-Type', 'application/json')
      .send({ ...lot1Body, quantity: '0.8' });
    expect(mismatch1.status).toBe(409);
    expect(mismatch1.body.code).toBe('IDEMPOTENCY_MISMATCH');

    // 2nd manual entry with same food/name & new key -> distinct 2nd lot (DB-T07)
    const add2 = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-manual-2')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodTomatoId,
        enteredName: 'Cà chua bi',
        quantity: '300',
        conversionId: gramConversionId,
        expiryDate: '2026-11-20', // D+2 -> EXPIRING
        storageLocation: 'Ngăn đá'
      });
    expect(add2.status).toBe(201);
    const lot2Id = add2.body.lines[0].lotId as string;
    expect(lot2Id).not.toBe(lot1Id);

    // Past expiry without confirmExpired -> 422 EXPIRED_CONFIRMATION_REQUIRED
    const expiredNoConfirm = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-expired-no-confirm')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodTomatoId,
        enteredName: 'Cà chua quá hạn',
        quantity: '150',
        conversionId: gramConversionId,
        expiryDate: '2026-11-17', // D-1
        storageLocation: 'Ngăn mát',
        confirmExpired: false,
        reasonNote: null
      });
    expect(expiredNoConfirm.status).toBe(422);
    expect(expiredNoConfirm.body.code).toBe('EXPIRED_CONFIRMATION_REQUIRED');

    // Past expiry with confirmExpired=true but missing reasonNote -> 422 EXPIRED_CONFIRMATION_REQUIRED
    const expiredNoReason = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-expired-no-reason')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodTomatoId,
        enteredName: 'Cà chua quá hạn',
        quantity: '150',
        conversionId: gramConversionId,
        expiryDate: '2026-11-17',
        storageLocation: 'Ngăn mát',
        confirmExpired: true,
        reasonNote: '   '
      });
    expect(expiredNoReason.status).toBe(422);
    expect(expiredNoReason.body.code).toBe('EXPIRED_CONFIRMATION_REQUIRED');

    // Past expiry with confirmExpired=true + reasonNote -> 201 lot in EXPIRED state (reconciliation)
    const expiredOk = await request(app)
      .post(`/api/v1/scopes/${groupId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-expired-ok')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodTomatoId,
        enteredName: 'Cà chua quá hạn',
        quantity: '150',
        conversionId: gramConversionId,
        expiryDate: '2026-11-17',
        storageLocation: 'Kệ bếp',
        confirmExpired: true,
        reasonNote: 'Kiểm kê tồn thực tế còn sót lại'
      });
    expect(expiredOk.status).toBe(201);
    const expiredLotId = expiredOk.body.lines[0].lotId as string;

    // Verify I02 getLot for lot1 (kg -> 500 g standardQuantity) and expiredLot (EXPIRED)
    const get1 = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots/${lot1Id}`)
      .set('Cookie', memberB.cookie);
    expect(get1.status).toBe(200);
    expect(get1.body).toMatchObject({
      lotId: lot1Id,
      foodId: foodTomatoId,
      enteredName: 'Cà chua bi',
      categoryId: vegCategoryId,
      quantity: '0.5',
      unitId: kgUnitId,
      standardQuantity: '500',
      standardUnitId: gramUnitId,
      conversionId: kgConversionId,
      expiryDate: '2026-11-25',
      storageLocation: 'Ngăn mát',
      version: 1,
      state: 'VALID',
      lastChangeType: 'MANUAL_IN',
      businessDate: '2026-11-18'
    });
    expect(typeof get1.body.capturedAt).toBe('string');

    const getExpired = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots/${expiredLotId}`)
      .set('Cookie', ownerA.cookie);
    expect(getExpired.status).toBe(200);
    expect(getExpired.body.state).toBe('EXPIRED');

    // Verify I10 getChange & I11 listLotChanges
    const getChg = await request(app)
      .get(`/api/v1/scopes/${groupId}/stock-changes/${change1Id}`)
      .set('Cookie', memberB.cookie);
    expect(getChg.status).toBe(200);
    expect(getChg.body).toEqual(add1.body);

    const listChgs = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots/${lot1Id}/changes?page=1&pageSize=10`)
      .set('Cookie', memberB.cookie);
    expect(listChgs.status).toBe(200);
    expect(listChgs.body.total).toBe(1);
    expect(listChgs.body.items[0]).toEqual(add1.body);
  });

  it('I01 listLots supports accent-insensitive q (ST-18), state, location, categoryId, expiryFrom/To filters & pagination', async () => {
    // Accent-insensitive search "ca chua" matches "Cà chua bi" & "Cà chua quá hạn"
    const searchRes = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots`)
      .query({ q: 'ca chua' })
      .set('Cookie', ownerA.cookie);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.total).toBe(3);
    // Ordered FEFO: 2026-11-17, 2026-11-20, 2026-11-25
    expect(searchRes.body.items.map((l: { expiryDate: string }) => l.expiryDate)).toEqual([
      '2026-11-17',
      '2026-11-20',
      '2026-11-25'
    ]);

    // Filter by state=EXPIRING
    const expiringRes = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots`)
      .query({ state: 'EXPIRING' })
      .set('Cookie', ownerA.cookie);
    expect(expiringRes.status).toBe(200);
    expect(expiringRes.body.total).toBe(1);
    expect(expiringRes.body.items[0].expiryDate).toBe('2026-11-20');

    // Filter by location accent-insensitive ("ngan da" -> "Ngăn đá")
    const locRes = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots`)
      .query({ location: 'ngan da' })
      .set('Cookie', ownerA.cookie);
    expect(locRes.status).toBe(200);
    expect(locRes.body.total).toBe(1);
    expect(locRes.body.items[0].storageLocation).toBe('Ngăn đá');

    // Filter by expiryFrom/expiryTo
    const rangeRes = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots`)
      .query({ expiryFrom: '2026-11-18', expiryTo: '2026-11-22' })
      .set('Cookie', ownerA.cookie);
    expect(rangeRes.status).toBe(200);
    expect(rangeRes.body.total).toBe(1);
    expect(rangeRes.body.items[0].expiryDate).toBe('2026-11-20');

    // Invalid date range expiryFrom > expiryTo -> 422
    const badRange = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots`)
      .query({ expiryFrom: '2026-11-25', expiryTo: '2026-11-18' })
      .set('Cookie', ownerA.cookie);
    expect(badRange.status).toBe(422);

    // Unknown query field -> 400 MALFORMED_REQUEST
    const badQuery = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots`)
      .query({ arbitraryParam: '1' })
      .set('Cookie', ownerA.cookie);
    expect(badQuery.status).toBe(400);
    expect(badQuery.body.code).toBe('MALFORMED_REQUEST');
  });

  it('I03 getStorageGuide returns referenceOnly=true with FOOD -> CATEGORY -> NONE fallback without modifying lot (ST-22)', async () => {
    // 1. FOOD-level guide (Cà chua)
    const addFoodGuide = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-guide-food')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodTomatoId,
        enteredName: 'Cà chua',
        quantity: '200',
        conversionId: gramConversionId,
        expiryDate: '2026-11-24',
        storageLocation: 'Ngăn mát'
      });
    expect(addFoodGuide.status).toBe(201);
    const lotFoodGuideId = addFoodGuide.body.lines[0].lotId as string;

    const g1 = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotFoodGuideId}/storage-guide`)
      .set('Cookie', ownerA.cookie);
    expect(g1.status).toBe(200);
    expect(g1.body).toEqual({
      text: 'Bảo quản ngăn mát 5-8°C, tránh rửa trước khi cất.',
      source: 'FOOD',
      referenceOnly: true
    });

    // 2. CATEGORY-level fallback (Rau chân vịt has null food guide, veg category has guide)
    const addCatGuide = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-guide-cat')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodCategoryOnlyId,
        enteredName: 'Rau chân vịt',
        quantity: '100',
        conversionId: gramConversionId,
        expiryDate: '2026-11-21',
        storageLocation: 'Ngăn mát'
      });
    expect(addCatGuide.status).toBe(201);
    const lotCatGuideId = addCatGuide.body.lines[0].lotId as string;

    const g2 = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotCatGuideId}/storage-guide`)
      .set('Cookie', ownerA.cookie);
    expect(g2.status).toBe(200);
    expect(g2.body).toEqual({
      text: 'Giữ rau củ khô ráo trong túi thoáng khí.',
      source: 'CATEGORY',
      referenceOnly: true
    });

    // 3. NONE fallback (neither food nor category has guide)
    const addNoGuide = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-guide-none')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodNoGuideId,
        enteredName: 'Đồ khô chưa có hướng dẫn',
        quantity: '100',
        conversionId: gramConversionId,
        expiryDate: '2026-12-01',
        storageLocation: 'Tủ khô'
      });
    expect(addNoGuide.status).toBe(201);
    const lotNoGuideId = addNoGuide.body.lines[0].lotId as string;

    const g3 = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotNoGuideId}/storage-guide`)
      .set('Cookie', ownerA.cookie);
    expect(g3.status).toBe(200);
    expect(g3.body).toEqual({
      text: null,
      source: 'NONE',
      referenceOnly: true
    });

    // Confirm lot expiry & version remained untouched by I03
    const afterGuide = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotFoodGuideId}`)
      .set('Cookie', ownerA.cookie);
    expect(afterGuide.body.version).toBe(1);
    expect(afterGuide.body.expiryDate).toBe('2026-11-24');
  });

  it('I05 editLot updates only expiryDate/storageLocation with expectedVersion, bumps inventory_version & upserts reminder task (ST-17)', async () => {
    const addRes = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', 't15-edit-target')
      .set('Content-Type', 'application/json')
      .send({
        foodId: foodTomatoId,
        enteredName: 'Cà chua sửa hạn',
        quantity: '400',
        conversionId: gramConversionId,
        expiryDate: '2026-11-25',
        storageLocation: 'Ngăn mát'
      });
    expect(addRes.status).toBe(201);
    const lotId = addRes.body.lines[0].lotId as string;

    const ownerCaller = await container.accessGuard.authenticate(ownerA.cookie.split('=')[1]);
    const access = await container.accessGuard.authorize(
      ownerCaller,
      ownerA.personalScopeId,
      'READ'
    );
    const snapBefore = await container.inventoryReadRepo.snapshot(access);

    // Reject unknown field (quantity cannot be modified via I05)
    const badField = await request(app)
      .patch(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        expiryDate: '2026-11-21',
        storageLocation: 'Ngăn mát',
        quantity: '999'
      });
    expect(badField.status).toBe(400);

    // Edit expiryDate -> 2026-11-20 (changes state VALID -> EXPIRING, wakes reminder)
    wokenLotIds.length = 0;
    const edit1 = await request(app)
      .patch(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát trên',
        confirmExpired: false,
        reasonNote: null
      });
    expect(edit1.status).toBe(200);
    expect(edit1.body).toMatchObject({
      lotId,
      expiryDate: '2026-11-20',
      storageLocation: 'Ngăn mát trên',
      version: 2,
      state: 'EXPIRING',
      businessDate: '2026-11-18'
    });
    expect(typeof edit1.body.capturedAt).toBe('string');
    expect(wokenLotIds).toEqual([lotId]);

    const taskAfter = await pool.query<{ requested_lot_version: number; status: string }>(
      `SELECT requested_lot_version, status FROM reminder_task WHERE lot_id = $1`,
      [lotId]
    );
    expect(taskAfter.rows[0]).toEqual({ requested_lot_version: 2, status: 'PENDING' });

    const snapAfter = await container.inventoryReadRepo.snapshot(access);
    expect(snapAfter.inventoryVersion).toBe(snapBefore.inventoryVersion + 1);

    // Stale expectedVersion -> 409 VERSION_CONFLICT
    const stale = await request(app)
      .patch(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        expiryDate: '2026-11-22',
        storageLocation: 'Ngăn mát'
      });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');

    // Edit expiryDate to past without confirmExpired -> 422 EXPIRED_CONFIRMATION_REQUIRED
    const editPastFail = await request(app)
      .patch(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        expiryDate: '2026-11-15',
        storageLocation: 'Ngăn mát trên'
      });
    expect(editPastFail.status).toBe(422);
    expect(editPastFail.body.code).toBe('EXPIRED_CONFIRMATION_REQUIRED');

    // Edit expiryDate to past with confirmExpired + reasonNote -> 200 EXPIRED
    const editPastOk = await request(app)
      .patch(`/api/v1/scopes/${ownerA.personalScopeId}/lots/${lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        expiryDate: '2026-11-15',
        storageLocation: 'Ngăn mát trên',
        confirmExpired: true,
        reasonNote: 'Nhập nhầm ngày hạn trên bao bì'
      });
    expect(editPastOk.status).toBe(200);
    expect(editPastOk.body.version).toBe(3);
    expect(editPastOk.body.state).toBe('EXPIRED');
  });

  it('Authorization (BOLA/IDOR) & H2 snapshot/balances/503 INVENTORY_SOURCE_UNAVAILABLE + DB-T10 historical conversion immutability', async () => {
    // Get an existing lot and change from groupId
    const listRes = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots`)
      .set('Cookie', ownerA.cookie);
    expect(listRes.status).toBe(200);
    const groupLotId = listRes.body.items[0].lotId as string;

    const chgListRes = await request(app)
      .get(`/api/v1/scopes/${groupId}/lots/${groupLotId}/changes`)
      .set('Cookie', ownerA.cookie);
    expect(chgListRes.status).toBe(200);
    const groupChangeId = chgListRes.body.items[0].changeId as string;

    // Outsider C and ADMIN knowing UUIDs must get uniform 404 across I01, I02, I03, I04, I05, I10, I11
    for (const actor of [
      { cookie: outsiderC.cookie, csrf: outsiderC.csrfToken },
      { cookie: adminCookie, csrf: adminCsrf }
    ]) {
      const r1 = await request(app)
        .get(`/api/v1/scopes/${groupId}/lots`)
        .set('Cookie', actor.cookie);
      expect(r1.status).toBe(404);

      const r2 = await request(app)
        .get(`/api/v1/scopes/${groupId}/lots/${groupLotId}`)
        .set('Cookie', actor.cookie);
      expect(r2.status).toBe(404);

      const r3 = await request(app)
        .get(`/api/v1/scopes/${groupId}/lots/${groupLotId}/storage-guide`)
        .set('Cookie', actor.cookie);
      expect(r3.status).toBe(404);

      const r4 = await request(app)
        .post(`/api/v1/scopes/${groupId}/lots`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', actor.cookie)
        .set('X-CSRF-Token', actor.csrf)
        .set('Idempotency-Key', `unauth-${randomUUID()}`)
        .set('Content-Type', 'application/json')
        .send({
          foodId: foodTomatoId,
          enteredName: 'Hack',
          quantity: '100',
          conversionId: gramConversionId,
          expiryDate: '2026-11-25',
          storageLocation: 'Ngăn mát'
        });
      expect(r4.status).toBe(404);

      const r5 = await request(app)
        .patch(`/api/v1/scopes/${groupId}/lots/${groupLotId}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', actor.cookie)
        .set('X-CSRF-Token', actor.csrf)
        .set('Content-Type', 'application/json')
        .send({
          expectedVersion: 1,
          expiryDate: '2026-11-25',
          storageLocation: 'Ngăn mát'
        });
      expect(r5.status).toBe(404);

      const r10 = await request(app)
        .get(`/api/v1/scopes/${groupId}/stock-changes/${groupChangeId}`)
        .set('Cookie', actor.cookie);
      expect(r10.status).toBe(404);

      const r11 = await request(app)
        .get(`/api/v1/scopes/${groupId}/lots/${groupLotId}/changes`)
        .set('Cookie', actor.cookie);
      expect(r11.status).toBe(404);
    }

    // H2 snapshot & balances inside TX
    const ownerCaller = await container.accessGuard.authenticate(ownerA.cookie.split('=')[1]);
    const access = await container.accessGuard.authorize(ownerCaller, groupId, 'READ');
    const snap = await container.inventoryReadRepo.snapshot(access, {
      foodIds: [foodTomatoId]
    });
    expect(snap.scopeId).toBe(groupId);
    expect(snap.businessDate).toBe('2026-11-18');
    expect(snap.lots.length).toBeGreaterThanOrEqual(3);

    const tx = await container.txManager.begin();
    try {
      const locked = await container.foodInventoryRepo.lockLots(tx, groupId, [groupLotId]);
      expect(locked).toHaveLength(1);
      const bals = await container.inventoryReadRepo.balances(tx, access, [groupLotId]);
      expect(bals).toHaveLength(1);
      expect(bals[0]!.lotId).toBe(groupLotId);
      await container.txManager.commit(tx);
    } catch (e) {
      await container.txManager.rollback(tx);
      throw e;
    }

    // H2 DB read failure MUST throw 503 INVENTORY_SOURCE_UNAVAILABLE (never fake [] or 0)
    const brokenPool = {
      connect: async () => {
        throw new Error('simulated DB disconnect');
      },
      query: async () => {
        throw new Error('simulated DB disconnect');
      }
    } as unknown as Pool;
    const brokenRepo = new PostgresFoodInventoryRepository(brokenPool, clock);

    await expect(brokenRepo.snapshot(access)).rejects.toMatchObject({
      statusCode: 503,
      code: 'INVENTORY_SOURCE_UNAVAILABLE'
    });
    await expect(brokenRepo.getLot(access, groupLotId)).rejects.toMatchObject({
      statusCode: 503,
      code: 'INVENTORY_SOURCE_UNAVAILABLE'
    });

    // DB-T10 historical conversion immutability: disabling kg->g revision must not break reading existing kg lot
    const kgLot = snap.lots.find((l) => l.conversionId === kgConversionId)!;
    expect(kgLot).toBeDefined();
    expect(kgLot.standardQuantity).toBe('500');

    await pool.query(`UPDATE unit_conversion SET enabled = FALSE WHERE conversion_id = $1`, [
      kgConversionId
    ]);
    try {
      const historicRead = await request(app)
        .get(`/api/v1/scopes/${groupId}/lots/${kgLot.lotId}`)
        .set('Cookie', ownerA.cookie);
      expect(historicRead.status).toBe(200);
      expect(historicRead.body.conversionId).toBe(kgConversionId);
      expect(historicRead.body.quantity).toBe('0.5');
      expect(historicRead.body.standardQuantity).toBe('500');
    } finally {
      await pool.query(`UPDATE unit_conversion SET enabled = TRUE WHERE conversion_id = $1`, [
        kgConversionId
      ]);
    }
  });
});
