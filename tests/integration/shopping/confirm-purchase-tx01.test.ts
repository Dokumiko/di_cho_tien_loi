import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { PostgresShoppingRepository } from '../../../src/adapters/sql/pg-shopping-repository.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import type { ReminderWakePort } from '../../../src/contracts/inventory.js';
import type { ShoppingRepository } from '../../../src/contracts/shopping.js';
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

describe('T-14: Atomic Purchase-to-Inventory TX-01, Partial Split & Idempotency (UC-06 S11, SQ-06, DB-T04–T06)', () => {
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
  let gramUnitId: string;
  let gramConversionId: string;
  let kgConversionId: string;
  let packConversionId: string;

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

  async function createSingleItemList(
    actor: AuthSessionInfo,
    scopeId: string,
    opts: {
      name: string;
      foodId: string | null;
      enteredName: string;
      quantity: string;
      conversionId: string;
    }
  ): Promise<{ listId: string; itemId: string }> {
    const createRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', actor.cookie)
      .set('X-CSRF-Token', actor.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: opts.name,
        periodType: 'DAY',
        startDate: '2026-11-18',
        endDate: '2026-11-18',
        items: [
          {
            foodId: opts.foodId,
            enteredName: opts.enteredName,
            categoryOverrideId: null,
            quantity: opts.quantity,
            conversionId: opts.conversionId
          }
        ]
      });
    expect(createRes.status).toBe(201);
    const listId = createRes.body.listId as string;

    const getRes = await request(app)
      .get(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}`)
      .set('Cookie', actor.cookie);
    expect(getRes.status).toBe(200);
    return { listId, itemId: getRes.body.items[0].itemId as string };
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

    // Business date in Asia/Ho_Chi_Minh = 2026-11-18 (09:00 VN)
    clock = new FixedClock('2026-11-18T02:00:00.000Z');
    wokenLotIds = [];
    const wakeSpy: ReminderWakePort = {
      wake(lotId) {
        wokenLotIds.push(lotId);
      }
    };

    const config = loadConfig({
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, { pool, clock, reminderWakePort: wakeSpy });
    app = createApp(container);

    ownerA = await registerAndLogin('Nguyễn Văn A', 'buy_owner_a', 'buy_owner_a@example.com');
    memberB = await registerAndLogin('Trần Thị B', 'buy_member_b', 'buy_member_b@example.com');
    outsiderC = await registerAndLogin('Lê Văn C', 'buy_outsider_c', 'buy_outsider_c@example.com');

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'admin', password: ADMIN_PASSWORD });
    expect(adminLogin.status).toBe(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
    adminCsrf = adminLogin.body.csrfToken as string;

    // Create group with ownerA (leader) + memberB (ACTIVE member)
    const createGroup = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Gia đình Mua Hàng', description: 'Nhóm test UC-06' });
    expect(createGroup.status).toBe(201);
    groupId = createGroup.body.groupId as string;

    const inviteB = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.username, expectedVersion: 1 });
    expect(inviteB.status).toBe(201);

    const acceptB = await request(app)
      .post(`/api/v1/invitations/${inviteB.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 });
    expect(acceptB.status).toBe(200);

    // Fetch seeded catalog IDs
    const foodRes = await pool.query<{ food_id: string }>(
      `SELECT food_id FROM standard_food WHERE code = 'TOMATO' LIMIT 1`
    );
    foodTomatoId = foodRes.rows[0]!.food_id;

    const convRes = await pool.query<{
      conversion_id: string;
      from_code: string;
      from_unit_id: string;
    }>(
      `SELECT uc.conversion_id, fu.code AS from_code, fu.unit_id AS from_unit_id
       FROM unit_conversion uc
       JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
       WHERE uc.enabled = TRUE`
    );
    const gramRow = convRes.rows.find((r) => r.from_code === 'g')!;
    gramConversionId = gramRow.conversion_id;
    gramUnitId = gramRow.from_unit_id;
    kgConversionId = convRes.rows.find((r) => r.from_code === 'kg')!.conversion_id;
    packConversionId = convRes.rows.find((r) => r.from_code === 'pack')!.conversion_id;
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('DB-T04: partial purchase 300/500 g splits purchased line + 1 lot 300 g + keeps 200 g open, then finishes remaining 200 g', async () => {
    const { listId, itemId } = await createSingleItemList(ownerA, ownerA.personalScopeId, {
      name: 'Đi chợ DB-T04',
      foodId: foodTomatoId,
      enteredName: 'Cà chua',
      quantity: '500',
      conversionId: gramConversionId
    });

    const scopeVerBeforeRes = await pool.query<{ inventory_version: number }>(
      `SELECT inventory_version FROM data_scope WHERE scope_id = $1`,
      [ownerA.personalScopeId]
    );
    const invVerBefore = scopeVerBeforeRes.rows[0]!.inventory_version;
    const wakeCountBefore = wokenLotIds.length;

    const keyPartial = `db-t04-partial-${randomUUID()}`;
    const res1 = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', keyPartial)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        itemId,
        expectedItemVersion: 1,
        actualQuantity: '300',
        conversionId: gramConversionId,
        expiryDate: '2026-11-20',
        storageLocation: '  Ngăn mát  ',
        confirmExcess: false,
        confirmed: true
      });

    expect(res1.status).toBe(201);
    expect(res1.headers.location).toBe(
      `/api/v1/scopes/${ownerA.personalScopeId}/stock-changes/${res1.body.changeId}`
    );
    expect(res1.headers['idempotency-replayed']).toBeUndefined();
    expect(res1.body.scopeId).toBe(ownerA.personalScopeId);
    expect(res1.body.type).toBe('PURCHASE_IN');
    expect(res1.body.committedAt).toBe('2026-11-18T02:00:00.000Z');
    expect(res1.body.lines).toHaveLength(1);

    const line1 = res1.body.lines[0];
    expect(line1.itemId).not.toBe(itemId); // Split purchased item has new UUID
    expect(line1.quantityDelta).toBe('300.000000');
    expect(line1.unitId).toBe(gramUnitId);
    expect(line1.lotVersionAfter).toBe(1);

    // Post-commit wake was invoked for the new lot
    expect(wokenLotIds.length).toBe(wakeCountBefore + 1);
    expect(wokenLotIds[wokenLotIds.length - 1]).toBe(line1.lotId);

    // Verify S02 shows status SHOPPING, open item = 200 g (v2), purchased item = 300 g linked to lotId
    const listView = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(listView.status).toBe(200);
    expect(listView.body.status).toBe('SHOPPING');
    expect(listView.body.version).toBe(2);
    expect(listView.body.items).toHaveLength(2);

    const openItem = listView.body.items.find((i: { itemId: string }) => i.itemId === itemId);
    const purchasedItem = listView.body.items.find(
      (i: { itemId: string }) => i.itemId === line1.itemId
    );
    expect(openItem).toMatchObject({
      itemId,
      quantity: '200.000000',
      purchaseState: 'UNPURCHASED',
      version: 2,
      lotId: null
    });
    expect(purchasedItem).toMatchObject({
      itemId: line1.itemId,
      quantity: '300.000000',
      purchaseState: 'PURCHASED',
      version: 1,
      lotId: line1.lotId
    });

    // Verify DB state: exact lot balance 300 g (no phantom 500 g), inventory_version + 1, REMINDER_TASK PENDING, audit
    const lotBalance = await pool.query<{
      balance: string;
      storage_location: string;
      version_no: number;
    }>(
      `SELECT balance::text AS balance, storage_location, version_no
       FROM v_lot_balance
       WHERE lot_id = $1`,
      [line1.lotId]
    );
    expect(lotBalance.rows).toEqual([
      { balance: '300.000000', storage_location: 'Ngăn mát', version_no: 1 }
    ]);

    const taskRes = await pool.query<{ status: string; requested_lot_version: number }>(
      `SELECT status, requested_lot_version FROM reminder_task WHERE lot_id = $1`,
      [line1.lotId]
    );
    expect(taskRes.rows).toEqual([{ status: 'PENDING', requested_lot_version: 1 }]);

    const invVerAfterRes = await pool.query<{ inventory_version: number }>(
      `SELECT inventory_version FROM data_scope WHERE scope_id = $1`,
      [ownerA.personalScopeId]
    );
    expect(invVerAfterRes.rows[0]!.inventory_version).toBe(invVerBefore + 1);

    const auditRes = await pool.query<{ action_code: string }>(
      `SELECT action_code FROM audit_event WHERE target_id = $1`,
      [res1.body.changeId]
    );
    expect(auditRes.rows).toEqual([{ action_code: 'PURCHASE_CONFIRMED' }]);

    // Now finish buying the remaining 200 g -> exact full purchase, list becomes COMPLETED
    const res2 = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', `db-t04-rest-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 2,
        itemId,
        expectedItemVersion: 2,
        actualQuantity: '200',
        conversionId: gramConversionId,
        expiryDate: '2026-11-18', // Boundary: expiryDate === businessDate is valid
        storageLocation: 'Ngăn mát',
        confirmExcess: false,
        confirmed: true
      });
    expect(res2.status).toBe(201);
    expect(res2.body.lines[0].itemId).toBe(itemId); // No split on exact full purchase
    expect(res2.body.lines[0].quantityDelta).toBe('200.000000');

    const completedView = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(completedView.status).toBe(200);
    expect(completedView.body.status).toBe('COMPLETED');
    expect(completedView.body.version).toBe(3);

    // Attempting to buy the now-purchased item at current version -> 409 ALREADY_PURCHASED
    const buyAgain = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', `db-t04-already-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 3,
        itemId,
        expectedItemVersion: 3,
        actualQuantity: '100',
        conversionId: gramConversionId,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát',
        confirmed: true
      });
    expect(buyAgain.status).toBe(409);
    expect(buyAgain.body.code).toBe('ALREADY_PURCHASED');
  });

  it('DB-T04: excess purchase requires confirmExcess=true, cross-unit partial works, and invalid expiry/qty/unit/key are rejected without consuming key', async () => {
    const { listId, itemId } = await createSingleItemList(ownerA, ownerA.personalScopeId, {
      name: 'Đi chợ mua vượt & biên',
      foodId: foodTomatoId,
      enteredName: 'Cà chua',
      quantity: '500',
      conversionId: gramConversionId
    });

    // Missing Idempotency-Key -> 400 MALFORMED_REQUEST
    const noKey = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        itemId,
        expectedItemVersion: 1,
        actualQuantity: '500',
        conversionId: gramConversionId,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát',
        confirmed: true
      });
    expect(noKey.status).toBe(400);
    expect(noKey.body.code).toBe('MALFORMED_REQUEST');

    const reusableKey = `db-t04-excess-${randomUUID()}`;

    // Past expiry date -> 422 (does NOT consume reusableKey)
    const pastExpiry = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        itemId,
        expectedItemVersion: 1,
        actualQuantity: '500',
        conversionId: gramConversionId,
        expiryDate: '2026-11-17',
        storageLocation: 'Ngăn mát',
        confirmed: true
      });
    expect(pastExpiry.status).toBe(422);
    expect(pastExpiry.body.fieldErrors[0].code).toBe('PAST_EXPIRY_DATE');

    // Incompatible unit (pack vs g) -> 422 CONVERSION_UNAVAILABLE (does NOT consume reusableKey)
    const badUnit = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        itemId,
        expectedItemVersion: 1,
        actualQuantity: '1',
        conversionId: packConversionId,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát',
        confirmed: true
      });
    expect(badUnit.status).toBe(422);
    expect(badUnit.body.code).toBe('CONVERSION_UNAVAILABLE');

    // Excess 600 g > 500 g without confirmExcess -> 422 EXCESS_CONFIRMATION_REQUIRED (does NOT consume reusableKey)
    const unconfirmedExcess = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        itemId,
        expectedItemVersion: 1,
        actualQuantity: '600',
        conversionId: gramConversionId,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát',
        confirmExcess: false,
        confirmed: true
      });
    expect(unconfirmedExcess.status).toBe(422);
    expect(unconfirmedExcess.body.code).toBe('EXCESS_CONFIRMATION_REQUIRED');

    // Confirmed excess with the SAME reusableKey -> 201 OK
    const confirmedExcess = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        itemId,
        expectedItemVersion: 1,
        actualQuantity: '600',
        conversionId: gramConversionId,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát',
        confirmExcess: true,
        confirmed: true
      });
    expect(confirmedExcess.status).toBe(201);
    expect(confirmedExcess.body.lines[0].itemId).toBe(itemId);
    expect(confirmedExcess.body.lines[0].quantityDelta).toBe('600.000000');

    // Cross-unit partial purchase: list item 1 kg, buy 300 g -> remaining open 0.7 kg
    const kgList = await createSingleItemList(ownerA, ownerA.personalScopeId, {
      name: 'Mua theo kg/g',
      foodId: foodTomatoId,
      enteredName: 'Cà chua',
      quantity: '1',
      conversionId: kgConversionId
    });
    const crossUnitRes = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${kgList.listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', `db-t04-cross-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        itemId: kgList.itemId,
        expectedItemVersion: 1,
        actualQuantity: '300',
        conversionId: gramConversionId,
        expiryDate: '2026-11-22',
        storageLocation: 'Ngăn mát',
        confirmed: true
      });
    expect(crossUnitRes.status).toBe(201);
    expect(crossUnitRes.body.lines[0].quantityDelta).toBe('300.000000');

    const kgView = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${kgList.listId}`)
      .set('Cookie', ownerA.cookie);
    const remainingKgItem = kgView.body.items.find(
      (i: { itemId: string }) => i.itemId === kgList.itemId
    );
    expect(remainingKgItem.quantity).toBe('0.700000');
    expect(remainingKgItem.conversionId).toBe(kgConversionId);
    expect(remainingKgItem.purchaseState).toBe('UNPURCHASED');
  });

  it('DB-T05: idempotency replay returns 200 + Idempotency-Replayed without 2nd lot (even after list hide), mismatch returns 409, concurrent buyers resolve cleanly, revoked member gets 404 on replay', async () => {
    const { listId, itemId } = await createSingleItemList(ownerA, groupId, {
      name: 'Chợ nhóm DB-T05',
      foodId: null,
      enteredName: 'Rau nhà trồng',
      quantity: '500',
      conversionId: gramConversionId
    });

    // Outsider & ADMIN get uniform 404
    for (const intruder of [
      { cookie: outsiderC.cookie, csrf: outsiderC.csrfToken },
      { cookie: adminCookie, csrf: adminCsrf }
    ]) {
      const denied = await request(app)
        .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', intruder.cookie)
        .set('X-CSRF-Token', intruder.csrf)
        .set('Idempotency-Key', `intruder-${randomUUID()}`)
        .set('Content-Type', 'application/json')
        .send({
          expectedListVersion: 1,
          itemId,
          expectedItemVersion: 1,
          actualQuantity: '300',
          conversionId: gramConversionId,
          expiryDate: '2026-11-20',
          storageLocation: 'Ngăn mát',
          confirmed: true
        });
      expect(denied.status).toBe(404);
      expect(denied.body.code).toBe('NOT_FOUND');
    }

    // Two members race on the exact same listVersion=1 & itemVersion=1 with distinct keys
    const keyMemberB = `db-t05-race-b-${randomUUID()}`;
    const keyOwnerA = `db-t05-race-a-${randomUUID()}`;
    const raceBody = {
      expectedListVersion: 1,
      itemId,
      expectedItemVersion: 1,
      actualQuantity: '300',
      conversionId: gramConversionId,
      expiryDate: '2026-11-20',
      storageLocation: 'Ngăn mát',
      confirmExcess: false,
      confirmed: true
    };

    const [raceResA, raceResB] = await Promise.all([
      request(app)
        .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', ownerA.cookie)
        .set('X-CSRF-Token', ownerA.csrfToken)
        .set('Idempotency-Key', keyOwnerA)
        .set('Content-Type', 'application/json')
        .send(raceBody),
      request(app)
        .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', memberB.cookie)
        .set('X-CSRF-Token', memberB.csrfToken)
        .set('Idempotency-Key', keyMemberB)
        .set('Content-Type', 'application/json')
        .send(raceBody)
    ]);

    const statuses = [raceResA.status, raceResB.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = raceResA.status === 201 ? { res: raceResA, actor: ownerA, key: keyOwnerA } : { res: raceResB, actor: memberB, key: keyMemberB };
    const loser = raceResA.status === 409 ? raceResA : raceResB;
    expect(loser.body.code).toBe('VERSION_CONFLICT');

    // Verify only 1 lot created for this list
    const lotCountRes = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
       FROM purchase_transaction pt
       JOIN purchase_line pl ON pl.change_id = pt.change_id
       WHERE pt.list_id = $1`,
      [listId]
    );
    expect(Number(lotCountRes.rows[0]!.cnt)).toBe(1);

    // Replay by winner with equivalent decimal ("300.000000") -> 200 + Idempotency-Replayed: true + exact same receipt
    const wakeBeforeReplay = wokenLotIds.length;
    const replayOk = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', winner.actor.cookie)
      .set('X-CSRF-Token', winner.actor.csrfToken)
      .set('Idempotency-Key', winner.key)
      .set('Content-Type', 'application/json')
      .send({ ...raceBody, actualQuantity: '300.000000' });
    expect(replayOk.status).toBe(200);
    expect(replayOk.headers['idempotency-replayed']).toBe('true');
    expect(replayOk.body).toEqual(winner.res.body);
    expect(wokenLotIds.length).toBe(wakeBeforeReplay); // No duplicate wake on replay

    // Same key with mutated payload -> 409 IDEMPOTENCY_MISMATCH
    const mismatchRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', winner.actor.cookie)
      .set('X-CSRF-Token', winner.actor.csrfToken)
      .set('Idempotency-Key', winner.key)
      .set('Content-Type', 'application/json')
      .send({ ...raceBody, actualQuantity: '350' });
    expect(mismatchRes.status).toBe(409);
    expect(mismatchRes.body.code).toBe('IDEMPOTENCY_MISMATCH');

    // Same key reused by same actor in personal scope (cross-scope collision) -> 409 IDEMPOTENCY_MISMATCH
    const personalList = await createSingleItemList(winner.actor, winner.actor.personalScopeId, {
      name: 'Chợ cá nhân chéo scope',
      foodId: foodTomatoId,
      enteredName: 'Cà chua',
      quantity: '500',
      conversionId: gramConversionId
    });
    const crossScopeMismatch = await request(app)
      .post(
        `/api/v1/scopes/${winner.actor.personalScopeId}/shopping-lists/${personalList.listId}/purchases`
      )
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', winner.actor.cookie)
      .set('X-CSRF-Token', winner.actor.csrfToken)
      .set('Idempotency-Key', winner.key)
      .set('Content-Type', 'application/json')
      .send({ ...raceBody, itemId: personalList.itemId });
    expect(crossScopeMismatch.status).toBe(409);
    expect(crossScopeMismatch.body.code).toBe('IDEMPOTENCY_MISMATCH');

    // Have memberB perform a committed purchase on the remaining 200 g so we can test revocation before replay
    const keyBRevoke = `db-t05-revoke-b-${randomUUID()}`;
    const bodyBRevoke = {
      expectedListVersion: 2,
      itemId,
      expectedItemVersion: 2,
      actualQuantity: '200',
      conversionId: gramConversionId,
      expiryDate: '2026-11-20',
      storageLocation: 'Ngăn mát',
      confirmExcess: false,
      confirmed: true
    };
    const buyB = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Idempotency-Key', keyBRevoke)
      .set('Content-Type', 'application/json')
      .send(bodyBRevoke);
    expect(buyB.status).toBe(201);

    // Hide the list (S05): winner with active access MUST still receive 200 replay (H1/TX-01: no mutable guard before replay)
    const hideList = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/hide`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedListVersion: 3, confirmed: true });
    expect(hideList.status).toBe(200);

    const replayAfterHide = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Idempotency-Key', keyBRevoke)
      .set('Content-Type', 'application/json')
      .send(bodyBRevoke);
    expect(replayAfterHide.status).toBe(200);
    expect(replayAfterHide.headers['idempotency-replayed']).toBe('true');
    expect(replayAfterHide.body).toEqual(buyB.body);

    // Remove memberB from group (A16): memberB MUST now receive 404 on replay (never leak old receipt!)
    const groupInfo = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', ownerA.cookie);
    expect(groupInfo.status).toBe(200);

    const removeB = await request(app)
      .delete(
        `/api/v1/scopes/${groupId}/group/members/${memberB.accountId}?expectedVersion=${groupInfo.body.version}`
      )
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken);
    expect(removeB.status).toBe(200);

    const replayAfterRemove = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Idempotency-Key', keyBRevoke)
      .set('Content-Type', 'application/json')
      .send(bodyBRevoke);
    expect(replayAfterRemove.status).toBe(404);
    expect(replayAfterRemove.body.code).toBe('NOT_FOUND');
  });

  it('DB-T06: pre-commit failure rolls back all TX-01 writes without occupying Idempotency-Key, and post-commit wake failure never rolls back purchase', async () => {
    const { listId, itemId } = await createSingleItemList(ownerA, ownerA.personalScopeId, {
      name: 'Chợ rollback DB-T06',
      foodId: foodTomatoId,
      enteredName: 'Cà chua',
      quantity: '500',
      conversionId: gramConversionId
    });

    const scopeVerBeforeRes = await pool.query<{ inventory_version: number }>(
      `SELECT inventory_version FROM data_scope WHERE scope_id = $1`,
      [ownerA.personalScopeId]
    );
    const invVerBefore = scopeVerBeforeRes.rows[0]!.inventory_version;

    // Wrap PostgresShoppingRepository to throw right at insertPurchaseLine (after lot + movement + task + inventory_version were written!)
    const realShoppingRepo = new PostgresShoppingRepository(pool);
    const failingShoppingRepo: ShoppingRepository = Object.assign(
      Object.create(Object.getPrototypeOf(realShoppingRepo)),
      realShoppingRepo,
      {
        async insertPurchaseLine(_tx: TxContext, _itemId: string, _changeId: string, _lotId: string) {
          throw new Error('Injected DB-T06 pre-commit failure at insertPurchaseLine');
        }
      }
    );

    const wakeSpyFailedRun: string[] = [];
    const config = loadConfig({
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    const failingContainer = createContainer(config, {
      pool,
      clock,
      shoppingRepo: failingShoppingRepo,
      reminderWakePort: {
        wake(lotId) {
          wakeSpyFailedRun.push(lotId);
        }
      }
    });
    const failingApp = createApp(failingContainer);

    const keyRollback = `db-t06-rollback-${randomUUID()}`;
    const purchaseBody = {
      expectedListVersion: 1,
      itemId,
      expectedItemVersion: 1,
      actualQuantity: '300',
      conversionId: gramConversionId,
      expiryDate: '2026-11-21',
      storageLocation: 'Ngăn mát',
      confirmExcess: false,
      confirmed: true
    };

    const failRes = await request(failingApp)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', keyRollback)
      .set('Content-Type', 'application/json')
      .send(purchaseBody);
    expect(failRes.status).toBe(500);

    // Assert complete rollback across every table & no wake fired
    expect(wakeSpyFailedRun).toHaveLength(0);

    const changeCheck = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM stock_change WHERE actor_id = $1 AND idempotency_key = $2`,
      [ownerA.accountId, keyRollback]
    );
    expect(Number(changeCheck.rows[0]!.cnt)).toBe(0);

    const invVerAfterRollback = await pool.query<{ inventory_version: number }>(
      `SELECT inventory_version FROM data_scope WHERE scope_id = $1`,
      [ownerA.personalScopeId]
    );
    expect(invVerAfterRollback.rows[0]!.inventory_version).toBe(invVerBefore);

    const listAfterRollback = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(listAfterRollback.body.status).toBe('DRAFT');
    expect(listAfterRollback.body.version).toBe(1);
    expect(listAfterRollback.body.items).toHaveLength(1);
    expect(listAfterRollback.body.items[0].quantity).toBe('500.000000');
    expect(listAfterRollback.body.items[0].version).toBe(1);

    // Retry with the EXACT SAME keyRollback on a container whose reminderWakePort throws -> 201 STILL commits!
    const throwingWakeContainer = createContainer(config, {
      pool,
      clock,
      reminderWakePort: {
        async wake() {
          throw new Error('Injected post-commit wake error');
        }
      }
    });
    const throwingWakeApp = createApp(throwingWakeContainer);

    const retryOk = await request(throwingWakeApp)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', keyRollback)
      .set('Content-Type', 'application/json')
      .send(purchaseBody);
    expect(retryOk.status).toBe(201);
    expect(retryOk.body.lines[0].quantityDelta).toBe('300.000000');

    // Verify lot and durable REMINDER_TASK remain committed despite wake error
    const persistedLotId = retryOk.body.lines[0].lotId as string;
    const taskAfterWakeErr = await pool.query<{ status: string }>(
      `SELECT status FROM reminder_task WHERE lot_id = $1`,
      [persistedLotId]
    );
    expect(taskAfterWakeErr.rows).toEqual([{ status: 'PENDING' }]);

    // Verify InventoryService.receivePurchase rejects missing TxContext (CD-02 / SQ-06 programming guard)
    await expect(
      container.inventoryService.receivePurchase(
        undefined as unknown as TxContext,
        {
          scopeId: ownerA.personalScopeId,
          accountId: ownerA.accountId,
          scopeType: 'PERSONAL',
          purpose: 'USER_REQUEST',
          permission: 'WRITE'
        },
        {
          changeId: randomUUID(),
          itemId,
          foodId: foodTomatoId,
          enteredName: 'Cà chua',
          categoryAtEntryId: randomUUID(),
          actualQuantity: '100',
          conversionId: gramConversionId,
          unitId: gramUnitId,
          expiryDate: '2026-11-21',
          storageLocation: 'Ngăn mát',
          idempotencyKey: 'no-tx',
          requestHash: 'sha256:0',
          occurredAt: clock.nowInstant(),
          correlationId: 'test-no-tx'
        }
      )
    ).rejects.toThrow('requires an active TxContext');
  });
});
