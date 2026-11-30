import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import type { AssignmentNotificationPort } from '../../../src/contracts/shopping.js';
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
  email: string;
  cookie: string;
  csrfToken: string;
}

describe('T-13: Shopping lists, items, scope sharing (S00/S09) & assignment (S10) — UC-05, SQ-05, DB-T17', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let ownerA: AuthSessionInfo;
  let memberB: AuthSessionInfo;
  let outsiderC: AuthSessionInfo;
  let adminCookie: string;
  let adminCsrf: string;

  let groupId: string;
  let foodTomatoId: string;
  let foodPorkId: string;
  let otherCategoryId: string;
  let altCategoryId: string;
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
      email,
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

    clock = new FixedClock('2026-11-18T02:00:00.000Z');
    const config = loadConfig({
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, { pool, clock });
    app = createApp(container);

    ownerA = await registerAndLogin('Nguyễn Văn A', 'shop_owner_a', 'shop_owner_a@example.com');
    memberB = await registerAndLogin('Trần Thị B', 'shop_member_b', 'shop_member_b@example.com');
    outsiderC = await registerAndLogin('Lê Văn C', 'shop_outsider_c', 'shop_outsider_c@example.com');

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'admin', password: ADMIN_PASSWORD });
    expect(adminLogin.status).toBe(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
    adminCsrf = adminLogin.body.csrfToken as string;

    // Create family group with ownerA (leader) + memberB (ACTIVE member)
    const createGroup = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Gia đình A-B', description: 'Nhóm test UC-05' });
    expect(createGroup.status).toBe(201);
    groupId = createGroup.body.groupId as string;

    const inviteB = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.email, expectedVersion: 1 });
    expect(inviteB.status).toBe(201);

    const acceptB = await request(app)
      .post(`/api/v1/invitations/${inviteB.body.invitationId as string}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 });
    expect(acceptB.status).toBe(200);

    // Fetch seeded catalog IDs
    const foodsRes = await pool.query<{ food_id: string; name: string }>(
      `SELECT food_id, name FROM standard_food WHERE status = 'ACTIVE' ORDER BY name ASC`
    );
    expect(foodsRes.rows.length).toBeGreaterThanOrEqual(2);
    foodTomatoId = foodsRes.rows[0]!.food_id;
    foodPorkId = foodsRes.rows[1]!.food_id;

    const catsRes = await pool.query<{ category_id: string; code: string }>(
      `SELECT category_id, code FROM food_category WHERE status = 'ACTIVE' ORDER BY code ASC`
    );
    otherCategoryId = catsRes.rows.find((c) => c.code === 'OTHER')!.category_id;
    altCategoryId = catsRes.rows.find((c) => c.code !== 'OTHER')!.category_id;

    const convsRes = await pool.query<{ conversion_id: string; from_code: string }>(
      `SELECT uc.conversion_id, fu.code AS from_code
       FROM unit_conversion uc
       JOIN measurement_unit fu ON fu.unit_id = uc.from_unit_id
       WHERE uc.enabled = TRUE`
    );
    gramConversionId = convsRes.rows.find((c) => c.from_code === 'g')!.conversion_id;
    kgConversionId = convsRes.rows.find((c) => c.from_code === 'kg')!.conversion_id;
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('S03/S01/S02/S04/S05: creates list with free-text moderation flag & categoryOverrideId, validates inputs, filters, updates with version check, and hides preserving DB history', async () => {
    // Reject WEEK > 7 days (422)
    const badPeriod = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Tuần quá dài',
        periodType: 'WEEK',
        startDate: '2026-11-18',
        endDate: '2026-11-25',
        items: [
          {
            foodId: null,
            enteredName: 'Rau nhà trồng',
            categoryOverrideId: null,
            quantity: '500',
            conversionId: gramConversionId
          }
        ]
      });
    expect(badPeriod.status).toBe(422);

    // Reject quantity = 0 with items[0].quantity fieldError
    const badQty = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Lượng bằng 0',
        periodType: 'DAY',
        startDate: '2026-11-18',
        endDate: '2026-11-18',
        items: [
          {
            foodId: foodTomatoId,
            enteredName: 'Cà chua',
            categoryOverrideId: null,
            quantity: '0',
            conversionId: gramConversionId
          }
        ]
      });
    expect(badQty.status).toBe(422);
    expect(badQty.body.fieldErrors?.[0]?.field).toBe('items[0].quantity');

    // Reject duplicate open business key in same create (g and kg share standard unit g!)
    const dupCreate = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Trùng khóa mở',
        periodType: 'DAY',
        startDate: '2026-11-18',
        endDate: '2026-11-18',
        items: [
          {
            foodId: foodTomatoId,
            enteredName: 'Cà chua',
            categoryOverrideId: null,
            quantity: '500',
            conversionId: gramConversionId
          },
          {
            foodId: foodTomatoId,
            enteredName: 'Cà chua thêm',
            categoryOverrideId: null,
            quantity: '1',
            conversionId: kgConversionId
          }
        ]
      });
    expect(dupCreate.status).toBe(409);
    expect(dupCreate.body.code).toBe('DUPLICATE_OPEN_ITEM');

    // Create valid DAY list with 1 free-text item (auto "Khác" + moderation flag) and 1 standard item with categoryOverrideId
    const created = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Chợ hôm nay',
        periodType: 'DAY',
        startDate: '2026-11-18',
        endDate: '2026-11-18',
        items: [
          {
            foodId: null,
            enteredName: 'Rau nhà trồng',
            categoryOverrideId: null,
            quantity: '500',
            conversionId: gramConversionId
          },
          {
            foodId: foodTomatoId,
            enteredName: 'Cà chua bi',
            categoryOverrideId: altCategoryId,
            quantity: '1.25',
            conversionId: kgConversionId
          }
        ]
      });
    expect(created.status).toBe(201);
    const listId = created.body.listId as string;
    expect(created.body.version).toBe(1);

    // S02 getList verifies shape, category fallback & override, and purchaseState
    const detail = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.status).toBe('DRAFT');
    expect(detail.body.items).toHaveLength(2);
    const freeItem = detail.body.items.find(
      (i: { foodId: string | null }) => i.foodId === null
    );
    const stdItem = detail.body.items.find(
      (i: { foodId: string | null }) => i.foodId === foodTomatoId
    );
    expect(freeItem.categoryId).toBe(otherCategoryId);
    expect(freeItem.purchaseState).toBe('UNPURCHASED');
    expect(stdItem.categoryId).toBe(altCategoryId);

    // Verify PENDING moderation case was created for free-text item
    const modRes = await pool.query<{ status: string; raw_value: string }>(
      `SELECT status, raw_value
       FROM moderation_case
       WHERE target_type = 'SHOPPING_ITEM' AND target_id = $1`,
      [freeItem.itemId]
    );
    expect(modRes.rows).toHaveLength(1);
    expect(modRes.rows[0]?.status).toBe('PENDING');
    expect(modRes.rows[0]?.raw_value).toBe('Rau nhà trồng');

    // Outsider & ADMIN get uniform 404 on S02
    const outsiderGet = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', outsiderC.cookie);
    expect(outsiderGet.status).toBe(404);
    const adminGet = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', adminCookie);
    expect(adminGet.status).toBe(404);

    // S01 listLists with filters
    const listPage = await request(app)
      .get(
        `/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists?periodType=DAY&status=DRAFT&fromDate=2026-11-18&toDate=2026-11-18`
      )
      .set('Cookie', ownerA.cookie);
    expect(listPage.status).toBe(200);
    expect(listPage.body.total).toBe(1);
    expect(listPage.body.items[0].listId).toBe(listId);

    // S04 updateList happy path + 409 VERSION_CONFLICT on stale version
    const updated = await request(app)
      .patch(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        name: 'Chợ chiều',
        periodType: 'WEEK',
        startDate: '2026-11-18',
        endDate: '2026-11-24'
      });
    expect(updated.status).toBe(200);
    expect(updated.body.version).toBe(2);

    const staleUpdate = await request(app)
      .patch(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        name: 'Cũ',
        periodType: 'DAY',
        startDate: '2026-11-18',
        endDate: '2026-11-18'
      });
    expect(staleUpdate.status).toBe(409);
    expect(staleUpdate.body.code).toBe('VERSION_CONFLICT');

    // S05 hideList requires confirmed=true, hides list from S01/S02 while preserving DB rows
    const hideUnconfirmed = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/hide`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedListVersion: 2, confirmed: false });
    expect(hideUnconfirmed.status).toBe(422);

    const hidden = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/hide`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedListVersion: 2, confirmed: true });
    expect(hidden.status).toBe(200);
    expect(hidden.body).toEqual({ listId, version: 3, isHidden: true });

    const getHidden = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(getHidden.status).toBe(404);

    // Rows still exist in DB
    const dbCheck = await pool.query<{ is_hidden: boolean }>(
      `SELECT is_hidden FROM shopping_list WHERE list_id = $1`,
      [listId]
    );
    expect(dbCheck.rows[0]?.is_hidden).toBe(true);
  });

  it('S06/S07/S08: adds/updates/hides items, derives DRAFT/SHOPPING/COMPLETED status, and blocks editing/hiding purchased items (409 ALREADY_PURCHASED)', async () => {
    const created = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Danh sách mặt hàng',
        periodType: 'DAY',
        startDate: '2026-11-18',
        endDate: '2026-11-18',
        items: [
          {
            foodId: foodTomatoId,
            enteredName: 'Cà chua',
            categoryOverrideId: null,
            quantity: '500',
            conversionId: gramConversionId
          }
        ]
      });
    expect(created.status).toBe(201);
    const listId = created.body.listId as string;

    // S06 addItem
    const added = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        foodId: foodPorkId,
        enteredName: 'Thịt heo',
        categoryOverrideId: null,
        quantity: '300',
        conversionId: gramConversionId
      });
    expect(added.status).toBe(201);
    expect(added.body.version).toBe(2);
    const porkItemId = added.body.itemId as string;

    // Duplicate open item rejected with 409
    const dupAdd = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 2,
        foodId: foodPorkId,
        enteredName: 'Thịt heo trùng',
        categoryOverrideId: null,
        quantity: '1',
        conversionId: kgConversionId
      });
    expect(dupAdd.status).toBe(409);
    expect(dupAdd.body.code).toBe('DUPLICATE_OPEN_ITEM');

    // S07 updateItem
    const edited = await request(app)
      .patch(
        `/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/items/${porkItemId}`
      )
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 2,
        expectedItemVersion: 1,
        foodId: foodPorkId,
        enteredName: 'Thịt ba chỉ',
        categoryOverrideId: altCategoryId,
        quantity: '450',
        conversionId: gramConversionId
      });
    expect(edited.status).toBe(200);
    expect(edited.body.version).toBe(3);

    // Fetch list to get first item ID
    const detail = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    const tomatoItem = detail.body.items.find(
      (i: { foodId: string | null }) => i.foodId === foodTomatoId
    );

    // Seed a real PURCHASE_LINE for tomatoItem to test ALREADY_PURCHASED guard & SHOPPING/COMPLETED derivation
    const changeId = randomUUID();
    const lotId = randomUUID();
    await pool.query(
      `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash)
       VALUES ($1, $2, $3, 'PURCHASE_IN', $4, 'test-hash')`,
      [changeId, ownerA.personalScopeId, ownerA.accountId, `key-${changeId}`]
    );
    await pool.query(
      `INSERT INTO purchase_transaction (change_id, list_id) VALUES ($1, $2)`,
      [changeId, listId]
    );
    await pool.query(
      `INSERT INTO inventory_lot (lot_id, scope_id, food_id, entered_name, category_at_entry_id, reporting_conversion_id, expiry_date, storage_location, created_by)
       VALUES ($1, $2, $3, 'Cà chua', $4, $5, '2026-11-25', 'Ngăn mát', $6)`,
      [lotId, ownerA.personalScopeId, foodTomatoId, altCategoryId, gramConversionId, ownerA.accountId]
    );
    await pool.query(
      `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
       VALUES ($1, $2, 500, 1)`,
      [changeId, lotId]
    );
    await pool.query(
      `INSERT INTO purchase_line (item_id, change_id, lot_id) VALUES ($1, $2, $3)`,
      [tomatoItem.itemId, changeId, lotId]
    );

    // S07 & S08 on purchased item -> 409 ALREADY_PURCHASED
    const editPurchased = await request(app)
      .patch(
        `/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/items/${tomatoItem.itemId}`
      )
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 3,
        expectedItemVersion: 1,
        foodId: foodTomatoId,
        enteredName: 'Cà chua sửa',
        categoryOverrideId: null,
        quantity: '600',
        conversionId: gramConversionId
      });
    expect(editPurchased.status).toBe(409);
    expect(editPurchased.body.code).toBe('ALREADY_PURCHASED');

    const hidePurchased = await request(app)
      .post(
        `/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/items/${tomatoItem.itemId}/hide`
      )
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedListVersion: 3, expectedItemVersion: 1, confirmed: true });
    expect(hidePurchased.status).toBe(409);
    expect(hidePurchased.body.code).toBe('ALREADY_PURCHASED');

    // S08 hide remaining open item (porkItemId) -> list becomes COMPLETED
    const hidePork = await request(app)
      .post(
        `/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/items/${porkItemId}/hide`
      )
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedListVersion: 3, expectedItemVersion: 2, confirmed: true });
    expect(hidePork.status).toBe(200);
    expect(hidePork.body.version).toBe(4);

    const afterHide = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(afterHide.body.status).toBe('COMPLETED');

    // S06 add new open item to COMPLETED list that has a purchase -> status becomes SHOPPING
    const reOpen = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/items`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 4,
        foodId: null,
        enteredName: 'Hành lá',
        categoryOverrideId: null,
        quantity: '100',
        conversionId: gramConversionId
      });
    expect(reOpen.status).toBe(201);

    const afterReopen = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(afterReopen.body.status).toBe('SHOPPING');

    // DB-T17: S00 & S09 blocked with 409 PURCHASE_SCOPE_LOCKED because list has a purchase
    const previewLocked = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/scope-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ targetScopeId: groupId });
    expect(previewLocked.status).toBe(409);
    expect(previewLocked.body.code).toBe('PURCHASE_SCOPE_LOCKED');

    const changeLocked = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/scope`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 5,
        targetScopeId: groupId,
        confirmDetachPlanSources: true
      });
    expect(changeLocked.status).toBe(409);
    expect(changeLocked.body.code).toBe('PURCHASE_SCOPE_LOCKED');
  });

  it('DB-T17: S00/S09 scope sharing detaches plan sources only after confirmation, enforces owner/leader permissions, and clears invalid group assignments', async () => {
    // Create a personal list and attach a real meal_plan as source_plan_id on its item
    const created = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Danh sách từ kế hoạch',
        periodType: 'DAY',
        startDate: '2026-11-18',
        endDate: '2026-11-18',
        items: [
          {
            foodId: foodTomatoId,
            enteredName: 'Cà chua',
            categoryOverrideId: null,
            quantity: '200',
            conversionId: gramConversionId
          }
        ]
      });
    expect(created.status).toBe(201);
    const listId = created.body.listId as string;

    const detail1 = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    const itemId = detail1.body.items[0].itemId as string;

    const planId = randomUUID();
    await pool.query(
      `INSERT INTO meal_plan (plan_id, scope_id, plan_type, start_date, end_date, status, created_by)
       VALUES ($1, $2, 'DAY', '2026-11-18', '2026-11-18', 'CONFIRMED', $3)`,
      [planId, ownerA.personalScopeId, ownerA.accountId]
    );
    await pool.query(
      `UPDATE shopping_item SET source_plan_id = $1, need_date = '2026-11-18' WHERE item_id = $2`,
      [planId, itemId]
    );

    // S07 blocks changing plan-sourced item to free-text (foodId: null)
    const editPlanToFree = await request(app)
      .patch(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/items/${itemId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        expectedItemVersion: 1,
        foodId: null,
        enteredName: 'Cà chua tự do',
        categoryOverrideId: null,
        quantity: '250',
        conversionId: gramConversionId
      });
    expect(editPlanToFree.status).toBe(422);

    // S00 previewListScopeChange (read-only) returns detachItems
    const preview = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/scope-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ targetScopeId: groupId });
    expect(preview.status).toBe(200);
    expect(preview.body.listId).toBe(listId);
    expect(preview.body.version).toBe(1);
    expect(preview.body.targetScopeId).toBe(groupId);
    expect(preview.body.detachItems).toHaveLength(1);
    expect(preview.body.detachItems[0].itemId).toBe(itemId);

    // S09 without confirmation -> 422 DETACH_CONFIRMATION_REQUIRED
    const noConfirm = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/scope`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        targetScopeId: groupId,
        confirmDetachPlanSources: false
      });
    expect(noConfirm.status).toBe(422);
    expect(noConfirm.body.code).toBe('DETACH_CONFIRMATION_REQUIRED');
    expect(noConfirm.body.fieldErrors?.[0]?.field).toBe('confirmDetachPlanSources');

    // S09 with confirmation -> moves list to groupId & detaches source_plan_id / need_date
    const shared = await request(app)
      .post(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}/scope`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        targetScopeId: groupId,
        confirmDetachPlanSources: true
      });
    expect(shared.status).toBe(200);
    expect(shared.body).toEqual({
      listId,
      version: 2,
      scopeId: groupId,
      detachedItemIds: [itemId]
    });

    // Old scope returns 404; group scope returns 200 with detached sourcePlanId=null, needDate=null
    const oldScopeGet = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(oldScopeGet.status).toBe(404);

    const groupScopeGet = await request(app)
      .get(`/api/v1/scopes/${groupId}/shopping-lists/${listId}`)
      .set('Cookie', memberB.cookie);
    expect(groupScopeGet.status).toBe(200);
    expect(groupScopeGet.body.items[0].sourcePlanId).toBeNull();
    expect(groupScopeGet.body.items[0].needDate).toBeNull();
    const detachedItemVersion = groupScopeGet.body.items[0].version as number;
    expect(detachedItemVersion).toBe(2);

    // Non-owner / non-leader (memberB) cannot change list scope -> 403
    const memberShare = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/scope`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 2,
        targetScopeId: memberB.personalScopeId,
        confirmDetachPlanSources: false
      });
    expect(memberShare.status).toBe(403);

    // S10 assign item to memberB in group scope
    const assigned = await request(app)
      .put(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/items/${itemId}/assignee`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 2,
        expectedItemVersion: detachedItemVersion,
        assigneeId: memberB.accountId
      });
    expect(assigned.status).toBe(200);
    expect(assigned.body.version).toBe(3);

    // Move group list back to ownerA's personal scope -> invalid assignee (memberB) is cleared atomically!
    const movedBack = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/scope`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 3,
        targetScopeId: ownerA.personalScopeId,
        confirmDetachPlanSources: false
      });
    expect(movedBack.status).toBe(200);
    expect(movedBack.body.scopeId).toBe(ownerA.personalScopeId);

    const personalAfterMove = await request(app)
      .get(`/api/v1/scopes/${ownerA.personalScopeId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    expect(personalAfterMove.status).toBe(200);
    expect(personalAfterMove.body.items[0].assignedTo).toBeNull();
  });

  it('S10 assignItem: creates atomic ASSIGNMENT notification, no-ops on same assignee, rejects invalid assignee/personal scope, and rolls back on notification failure', async () => {
    // Create list in group scope
    const created = await request(app)
      .post(`/api/v1/scopes/${groupId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Danh sách phân công',
        periodType: 'DAY',
        startDate: '2026-11-18',
        endDate: '2026-11-18',
        items: [
          {
            foodId: foodTomatoId,
            enteredName: 'Cà chua',
            categoryOverrideId: null,
            quantity: '300',
            conversionId: gramConversionId
          }
        ]
      });
    expect(created.status).toBe(201);
    const listId = created.body.listId as string;

    const detail = await request(app)
      .get(`/api/v1/scopes/${groupId}/shopping-lists/${listId}`)
      .set('Cookie', ownerA.cookie);
    const itemId = detail.body.items[0].itemId as string;

    // Invalid assignee (outsiderC) -> 422
    const invalidAssignee = await request(app)
      .put(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/items/${itemId}/assignee`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        expectedItemVersion: 1,
        assigneeId: outsiderC.accountId
      });
    expect(invalidAssignee.status).toBe(422);
    expect(invalidAssignee.body.fieldErrors?.[0]?.field).toBe('assigneeId');

    // Valid assignee (memberB) -> 200 + atomic NOTIFICATION + NOTIFICATION_RECIPIENT
    const assignOk = await request(app)
      .put(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/items/${itemId}/assignee`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        expectedItemVersion: 1,
        assigneeId: memberB.accountId
      });
    expect(assignOk.status).toBe(200);
    expect(assignOk.body).toEqual({ listId, version: 2, itemId });

    const notifRes = await pool.query<{
      notification_type: string;
      item_id: string;
      item_version: number;
      account_id: string;
    }>(
      `SELECT n.notification_type, n.item_id, n.item_version, nr.account_id
       FROM notification n
       JOIN notification_recipient nr ON nr.notification_id = n.notification_id
       WHERE n.item_id = $1`,
      [itemId]
    );
    expect(notifRes.rows).toHaveLength(1);
    expect(notifRes.rows[0]).toEqual({
      notification_type: 'ASSIGNMENT',
      item_id: itemId,
      item_version: 2,
      account_id: memberB.accountId
    });

    // Reassigning same memberB at current version -> 200 no-op (version stays 2, no duplicate notification)
    const noopAssign = await request(app)
      .put(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/items/${itemId}/assignee`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 2,
        expectedItemVersion: 2,
        assigneeId: memberB.accountId
      });
    expect(noopAssign.status).toBe(200);
    expect(noopAssign.body.version).toBe(2);

    const notifCountAfterNoop = await pool.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM notification WHERE item_id = $1`,
      [itemId]
    );
    expect(Number(notifCountAfterNoop.rows[0]?.cnt)).toBe(1);

    // Unassign (assigneeId = null) -> clears assignee, increments versions, no new notification
    const unassign = await request(app)
      .put(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/items/${itemId}/assignee`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 2,
        expectedItemVersion: 2,
        assigneeId: null
      });
    expect(unassign.status).toBe(200);
    expect(unassign.body.version).toBe(3);

    // Atomicity rollback test: if notification adapter fails, assignment and versions roll back cleanly
    const failingNotifier: AssignmentNotificationPort = {
      async notifyAssigned() {
        throw new Error('Injected notification failure');
      }
    };
    const config = loadConfig({
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    const failingContainer = createContainer(config, {
      pool,
      clock,
      assignmentNotifier: failingNotifier
    });
    const failingApp = createApp(failingContainer);

    const failedAssign = await request(failingApp)
      .put(`/api/v1/scopes/${groupId}/shopping-lists/${listId}/items/${itemId}/assignee`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 3,
        expectedItemVersion: 3,
        assigneeId: memberB.accountId
      });
    expect(failedAssign.status).toBe(500);

    // Verify DB state rolled back completely (assigned_to still NULL, list version still 3)
    const afterRollback = await pool.query<{
      assigned_to: string | null;
      item_version: number;
      list_version: number;
    }>(
      `SELECT si.assigned_to, si.version_no AS item_version, sl.version_no AS list_version
       FROM shopping_item si
       JOIN shopping_list sl ON sl.list_id = si.list_id
       WHERE si.item_id = $1`,
      [itemId]
    );
    expect(afterRollback.rows[0]).toEqual({
      assigned_to: null,
      item_version: 3,
      list_version: 3
    });
  });
});
