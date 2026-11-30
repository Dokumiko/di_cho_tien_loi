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
import type { FoodInventoryRepository } from '../../../src/contracts/inventory.js';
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

describe('T-16: FefoAllocator & TX-02 Stock Movements — Use, Discard, Correct (UC-07 I06–I09, SQ-07b/07c, DB-T06, DB-T09)', () => {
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

  async function addManualLot(
    user: AuthSessionInfo,
    scopeId: string,
    params: {
      foodId?: string;
      enteredName?: string;
      quantity: string;
      conversionId?: string;
      expiryDate: string;
      storageLocation?: string;
      confirmExpired?: boolean;
      reasonNote?: string | null;
      key?: string;
    }
  ): Promise<{ lotId: string; changeId: string }> {
    const res = await request(app)
      .post(`/api/v1/scopes/${scopeId}/lots`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Idempotency-Key', params.key ?? `t16-add-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        foodId: params.foodId ?? foodTomatoId,
        enteredName: params.enteredName ?? 'Cà chua',
        categoryOverrideId: null,
        quantity: params.quantity,
        conversionId: params.conversionId ?? gramConversionId,
        expiryDate: params.expiryDate,
        storageLocation: params.storageLocation ?? 'Ngăn mát',
        confirmExpired: params.confirmExpired ?? false,
        reasonNote: params.reasonNote ?? null
      });
    expect(res.status).toBe(201);
    return {
      lotId: res.body.lines[0].lotId as string,
      changeId: res.body.changeId as string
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

    // Fixed business date: 2026-11-18 (Asia/Ho_Chi_Minh = 08:00 VN)
    clock = new FixedClock('2026-11-18T01:00:00.000Z');

    const config = loadConfig({
      ...process.env,
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });

    container = createContainer(config, { pool, clock });
    app = createApp(container);

    const tomatoRes = await pool.query<{ food_id: string }>(
      `SELECT food_id FROM standard_food WHERE code = 'TOMATO' LIMIT 1`
    );
    foodTomatoId = tomatoRes.rows[0]!.food_id;

    const unitsRes = await pool.query<{ unit_id: string; code: string }>(
      `SELECT unit_id, code FROM measurement_unit WHERE code IN ('g', 'kg')`
    );
    gramUnitId = unitsRes.rows.find((u) => u.code === 'g')!.unit_id;
    kgUnitId = unitsRes.rows.find((u) => u.code === 'kg')!.unit_id;

    const convRes = await pool.query<{
      conversion_id: string;
      from_unit_id: string;
      to_unit_id: string;
    }>(
      `SELECT conversion_id, from_unit_id, to_unit_id
       FROM unit_conversion
       WHERE enabled = TRUE
         AND to_unit_id = $1
         AND from_unit_id IN ($1, $2)`,
      [gramUnitId, kgUnitId]
    );
    gramConversionId = convRes.rows.find((c) => c.from_unit_id === gramUnitId)!.conversion_id;
    kgConversionId = convRes.rows.find((c) => c.from_unit_id === kgUnitId)!.conversion_id;

    ownerA = await registerAndLogin('Nguyễn Văn A', 't16_owner_a', 't16a@example.com');
    memberB = await registerAndLogin('Trần Thị B', 't16_member_b', 't16b@example.com');
    outsiderC = await registerAndLogin('Lê Văn C', 't16_outsider_c', 't16c@example.com');

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'admin', password: ADMIN_PASSWORD });
    expect(adminLogin.status).toBe(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
    adminCsrf = adminLogin.body.csrfToken as string;

    // Create family group with ownerA (leader) and memberB (member)
    const createGroup = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Nhóm Kho TX-02' });
    expect(createGroup.status).toBe(201);
    groupId = createGroup.body.groupId as string;

    const invite = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.username, expectedVersion: 1 });
    expect(invite.status).toBe(201);

    const accept = await request(app)
      .post(`/api/v1/invitations/${invite.body.invitationId as string}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 });
    expect(accept.status).toBe(200);
  });

  afterAll(async () => {
    await container.close();
    await pool.end();
  });

  // ---------------------------------------------------------------------------
  // 1. I06 previewUse (read-only FEFO, kg/g, boundary expiry, no writes)
  // ---------------------------------------------------------------------------
  it('I06 previewUse proposes FEFO in original lot units, excludes expired lots, and never mutates inventory', async () => {
    clock.setNow('2026-11-18T01:00:00.000Z');
    const scopeId = ownerA.personalScopeId;

    // Expired lot (2026-11-17) - must NOT be used by previewUse
    await addManualLot(ownerA, scopeId, {
      quantity: '500',
      conversionId: gramConversionId,
      expiryDate: '2026-11-17',
      confirmExpired: true,
      reasonNote: 'Đối soát lô hết hạn'
    });

    // Lot 1: 0.5 kg = 500 g, expiry = today (2026-11-18) -> eligible!
    const lot1 = await addManualLot(ownerA, scopeId, {
      quantity: '0.5',
      conversionId: kgConversionId,
      expiryDate: '2026-11-18'
    });

    // Lot 2: 300 g, expiry = 2026-11-22 -> eligible second
    const lot2 = await addManualLot(ownerA, scopeId, {
      quantity: '300',
      conversionId: gramConversionId,
      expiryDate: '2026-11-22'
    });

    const invBefore = await pool.query<{ inventory_version: number }>(
      `SELECT inventory_version FROM data_scope WHERE scope_id = $1`,
      [scopeId]
    );
    const changesBefore = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM stock_change WHERE scope_id = $1`,
      [scopeId]
    );

    // Preview needing 900 g -> allocates 0.5 kg (lot1) + 300 g (lot2), shortage 100 g
    const preview = await request(app)
      .post(`/api/v1/scopes/${scopeId}/use-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        needs: [
          {
            foodId: foodTomatoId,
            quantity: '0.9',
            conversionId: kgConversionId
          }
        ]
      });

    expect(preview.status).toBe(200);
    expect(preview.body.inventoryVersion).toBe(invBefore.rows[0]!.inventory_version);
    expect(preview.body.businessDate).toBe('2026-11-18');
    expect(preview.body.capturedAt).toBe('2026-11-18T01:00:00.000Z');
    expect(preview.body.allocations).toEqual([
      { lotId: lot1.lotId, expectedLotVersion: 1, quantity: '0.500000' },
      { lotId: lot2.lotId, expectedLotVersion: 1, quantity: '300.000000' }
    ]);
    expect(preview.body.lots.map((l: { lotId: string }) => l.lotId)).toEqual([
      lot1.lotId,
      lot2.lotId
    ]);
    expect(preview.body.shortages).toEqual([
      { foodId: foodTomatoId, quantity: '100.000000', unitId: gramUnitId }
    ]);

    // Verify strictly read-only: no version bump, no stock_change written
    const invAfter = await pool.query<{ inventory_version: number }>(
      `SELECT inventory_version FROM data_scope WHERE scope_id = $1`,
      [scopeId]
    );
    const changesAfter = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM stock_change WHERE scope_id = $1`,
      [scopeId]
    );
    expect(invAfter.rows[0]!.inventory_version).toBe(invBefore.rows[0]!.inventory_version);
    expect(changesAfter.rows[0]!.count).toBe(changesBefore.rows[0]!.count);

    // Invalid conversionId -> 422 CONVERSION_UNAVAILABLE with needs[0].conversionId
    const badConv = await request(app)
      .post(`/api/v1/scopes/${scopeId}/use-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        needs: [
          {
            foodId: foodTomatoId,
            quantity: '100',
            conversionId: randomUUID()
          }
        ]
      });
    expect(badConv.status).toBe(422);
    expect(badConv.body.code).toBe('CONVERSION_UNAVAILABLE');
    expect(badConv.body.fieldErrors[0].field).toBe('needs[0].conversionId');

    // Outsider and ADMIN receive uniform 404
    const outsiderRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/use-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        needs: [{ foodId: foodTomatoId, quantity: '100', conversionId: gramConversionId }]
      });
    expect(outsiderRes.status).toBe(404);

    const adminRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/use-preview`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        needs: [{ foodId: foodTomatoId, quantity: '100', conversionId: gramConversionId }]
      });
    expect(adminRes.status).toBe(404);
  });

  // ---------------------------------------------------------------------------
  // 2. DB-T06: Multi-lot TX-02 atomicity, stale version rollback, bounds, replay
  // ---------------------------------------------------------------------------
  it('DB-T06: I07 confirmUse rolls back ALL lots on stale version / insufficient stock / expired lot and supports idempotent replay', async () => {
    clock.setNow('2026-11-18T02:00:00.000Z');
    const scopeId = groupId;

    const lot1 = await addManualLot(ownerA, scopeId, {
      quantity: '400',
      expiryDate: '2026-11-20'
    });
    const lot2 = await addManualLot(ownerA, scopeId, {
      quantity: '300',
      expiryDate: '2026-11-21'
    });
    const expiredLot = await addManualLot(ownerA, scopeId, {
      quantity: '200',
      expiryDate: '2026-11-17',
      confirmExpired: true,
      reasonNote: 'Đối soát lô cũ'
    });

    // Bump lot2 version to 2 via I05 editLot so expectedLotVersion=1 is stale
    const editRes = await request(app)
      .patch(`/api/v1/scopes/${scopeId}/lots/${lot2.lotId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        expiryDate: '2026-11-22',
        storageLocation: 'Ngăn mát tầng 2'
      });
    expect(editRes.status).toBe(200);
    expect(editRes.body.version).toBe(2);

    const reusableKey = `t16-dbt06-key-${randomUUID()}`;

    // Attempt multi-lot USE: lot1 is valid (v1), lot2 is stale (sent v1, actual v2) -> 409 VERSION_CONFLICT
    const staleRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [
          { lotId: lot1.lotId, expectedLotVersion: 1, quantity: '150' },
          { lotId: lot2.lotId, expectedLotVersion: 1, quantity: '100' }
        ],
        confirmed: true
      });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.code).toBe('VERSION_CONFLICT');

    // Verify lot1 was NOT deducted (full TX-02 rollback) and reusableKey was NOT occupied
    const lot1AfterStale = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lot1.lotId}`)
      .set('Cookie', ownerA.cookie);
    expect(lot1AfterStale.status).toBe(200);
    expect(lot1AfterStale.body.quantity).toBe('400');
    expect(lot1AfterStale.body.version).toBe(1);

    // Attempt over-deduction on lot2 (350 > 300) -> 422 INSUFFICIENT_STOCK, lot1 untouched
    const overRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [
          { lotId: lot1.lotId, expectedLotVersion: 1, quantity: '150' },
          { lotId: lot2.lotId, expectedLotVersion: 2, quantity: '350' }
        ],
        confirmed: true
      });
    expect(overRes.status).toBe(422);
    expect(overRes.body.code).toBe('INSUFFICIENT_STOCK');
    expect(overRes.body.fieldErrors[0].field).toBe('allocations[1].quantity');

    // Attempt USE on expired lot -> 422 EXPIRED_LOT
    const expiredUseRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: expiredLot.lotId, expectedLotVersion: 1, quantity: '50' }],
        confirmed: true
      });
    expect(expiredUseRes.status).toBe(422);
    expect(expiredUseRes.body.code).toBe('EXPIRED_LOT');

    // Attempt USE with quantity 0 or negative -> 422 VALIDATION_FAILED
    const zeroQtyRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot1.lotId, expectedLotVersion: 1, quantity: '0' }],
        confirmed: true
      });
    expect(zeroQtyRes.status).toBe(422);

    // Attempt USE with stale expectedInventoryVersion -> 409 VERSION_CONFLICT
    const staleInvRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot1.lotId, expectedLotVersion: 1, quantity: '100' }],
        expectedInventoryVersion: 1,
        confirmed: true
      });
    expect(staleInvRes.status).toBe(409);
    expect(staleInvRes.body.code).toBe('VERSION_CONFLICT');

    // Now submit valid multi-lot USE with the SAME reusableKey (proving failed TXs did not consume the key!)
    const validUse = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [
          { lotId: lot1.lotId, expectedLotVersion: 1, quantity: '400' },
          { lotId: lot2.lotId, expectedLotVersion: 2, quantity: '100' }
        ],
        confirmed: true
      });
    expect(validUse.status).toBe(201);
    expect(validUse.headers.location).toBe(
      `/api/v1/scopes/${scopeId}/stock-changes/${validUse.body.changeId as string}`
    );
    expect(validUse.body.type).toBe('USE');
    expect(validUse.body.lines).toHaveLength(2);

    // Verify lot1 is now USED_UP (0 balance, v2) and lot2 is 200 g (v3)
    const lot1AfterUse = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lot1.lotId}`)
      .set('Cookie', ownerA.cookie);
    expect(lot1AfterUse.body.quantity).toBe('0');
    expect(lot1AfterUse.body.version).toBe(2);
    expect(lot1AfterUse.body.state).toBe('USED_UP');

    const lot2AfterUse = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lot2.lotId}`)
      .set('Cookie', ownerA.cookie);
    expect(lot2AfterUse.body.quantity).toBe('200');
    expect(lot2AfterUse.body.version).toBe(3);

    // Replay same key + canonically identical body (reordered allocations, trailing zeros) -> 200 + Idempotency-Replayed
    const replayUse = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [
          { lotId: lot2.lotId, expectedLotVersion: 2, quantity: '100.000000' },
          { lotId: lot1.lotId, expectedLotVersion: 1, quantity: '400.0' }
        ],
        confirmed: true
      });
    expect(replayUse.status).toBe(200);
    expect(replayUse.headers['idempotency-replayed']).toBe('true');
    expect(replayUse.body).toEqual(validUse.body);

    // Same key with different body -> 409 IDEMPOTENCY_MISMATCH
    const mismatchUse = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot2.lotId, expectedLotVersion: 3, quantity: '50' }],
        confirmed: true
      });
    expect(mismatchUse.status).toBe(409);
    expect(mismatchUse.body.code).toBe('IDEMPOTENCY_MISMATCH');

    // Same key reused on another stock_change operation (I08 discard) -> 409 IDEMPOTENCY_MISMATCH
    const crossOpMismatch = await request(app)
      .post(`/api/v1/scopes/${scopeId}/discards`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken)
      .set('Idempotency-Key', reusableKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot2.lotId, expectedLotVersion: 3, quantity: '50' }],
        reason: 'OTHER_DISCARD',
        reasonNote: 'Hỏng',
        confirmed: true
      });
    expect(crossOpMismatch.status).toBe(409);
    expect(crossOpMismatch.body.code).toBe('IDEMPOTENCY_MISMATCH');
  });

  // ---------------------------------------------------------------------------
  // 3. DB-T06 Fault Injection before commit -> complete rollback, key stays free
  // ---------------------------------------------------------------------------
  it('DB-T06: injected error before commit in TX-02 rolls back lot versions, movements, and does not occupy key', async () => {
    clock.setNow('2026-11-18T03:00:00.000Z');
    const scopeId = memberB.personalScopeId;
    const lot = await addManualLot(memberB, scopeId, {
      quantity: '500',
      expiryDate: '2026-11-25'
    });

    const baseRepo = new PostgresFoodInventoryRepository(pool, clock);
    let shouldFail = true;

    const faultyRepo: FoodInventoryRepository = {
      lockScope: (tx, sId) => baseRepo.lockScope(tx, sId),
      lockLots: (tx, sId, ids) => baseRepo.lockLots(tx, sId, ids),
      bumpLotVersions: (tx, sId, exps) => baseRepo.bumpLotVersions(tx, sId, exps),
      findChange: (tx, actorId, key) => baseRepo.findChange(tx, actorId, key),
      insertLot: (tx, l) => baseRepo.insertLot(tx, l),
      updateMetadata: (tx, input) => baseRepo.updateMetadata(tx, input),
      appendChange: (tx, ch, movs) => baseRepo.appendChange(tx, ch, movs),
      bumpInventoryVersion: async (tx, sId) => {
        if (shouldFail) {
          throw new Error('Injected DB failure before TX-02 commit');
        }
        return baseRepo.bumpInventoryVersion(tx, sId);
      },
      upsertReminderTask: (tx, t) => baseRepo.upsertReminderTask(tx, t)
    };

    const config = loadConfig({
      ...process.env,
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      APP_BASE_URL: ALLOWED_ORIGIN,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    const faultyContainer = createContainer(config, {
      pool,
      clock,
      foodInventoryRepo: faultyRepo,
      inventoryReadRepo: baseRepo
    });
    const faultyApp = createApp(faultyContainer);

    const key = `t16-fault-${randomUUID()}`;
    const failedRes = await request(faultyApp)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Idempotency-Key', key)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot.lotId, expectedLotVersion: 1, quantity: '200' }],
        confirmed: true
      });
    expect(failedRes.status).toBe(500);

    // Verify rollback: lot still 500 g v1 and no movement/change persisted
    const lotCheck = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lot.lotId}`)
      .set('Cookie', memberB.cookie);
    expect(lotCheck.body.quantity).toBe('500');
    expect(lotCheck.body.version).toBe(1);

    // Retry with same key now succeeds cleanly (key was not occupied)
    shouldFail = false;
    const retryRes = await request(faultyApp)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Idempotency-Key', key)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot.lotId, expectedLotVersion: 1, quantity: '200' }],
        confirmed: true
      });
    expect(retryRes.status).toBe(201);
    expect(retryRes.body.lines[0].quantityDelta).toBe('-200.000000');

    await faultyContainer.close();
  });

  // ---------------------------------------------------------------------------
  // 4. DB-T09 Ledger Scenario (500 - 200 USE - 100 EXPIRED_DISCARD + 50 CORRECTION = 250)
  //    plus PURCHASE_LINE immutability, USED_UP vs DISCARDED, EXPIRED_DISCARD guard
  // ---------------------------------------------------------------------------
  it('DB-T09: Purchase 500 g -> USE 200 g -> EXPIRED_DISCARD 100 g -> CORRECTION +50 g = 250 g; keeps purchase immutable & distinguishes USED_UP vs DISCARDED', async () => {
    clock.setNow('2026-11-18T01:00:00.000Z');
    const scopeId = outsiderC.personalScopeId;

    // Create shopping list & confirmPurchase 500 g (expiry 2026-11-20)
    const createList = await request(app)
      .post(`/api/v1/scopes/${scopeId}/shopping-lists`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        name: 'Chợ DB-T09',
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
    expect(createList.status).toBe(201);
    const listId = createList.body.listId as string;

    const listDetail = await request(app)
      .get(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}`)
      .set('Cookie', outsiderC.cookie);
    const itemId = listDetail.body.items[0].itemId as string;

    const purchase = await request(app)
      .post(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}/purchases`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-buy-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        expectedListVersion: 1,
        itemId,
        expectedItemVersion: 1,
        actualQuantity: '500',
        conversionId: gramConversionId,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát',
        confirmExcess: false,
        confirmed: true
      });
    expect(purchase.status).toBe(201);
    const lotId = purchase.body.lines[0].lotId as string;
    const purchaseChangeId = purchase.body.changeId as string;

    // Step 1: USE 200 g on 2026-11-18 (valid expiry) -> balance 300 g, v2
    const useRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-use-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId, expectedLotVersion: 1, quantity: '200' }],
        confirmed: true
      });
    expect(useRes.status).toBe(201);
    expect(useRes.body.lines[0].quantityDelta).toBe('-200.000000');
    expect(useRes.body.lines[0].lotVersionAfter).toBe(2);

    // Guard check: EXPIRED_DISCARD on 2026-11-18 (not yet expired!) -> 422 on reason
    const prematureExpiredDiscard = await request(app)
      .post(`/api/v1/scopes/${scopeId}/discards`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-premature-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId, expectedLotVersion: 2, quantity: '100' }],
        reason: 'EXPIRED_DISCARD',
        reasonNote: 'Thử loại sớm',
        confirmed: true
      });
    expect(prematureExpiredDiscard.status).toBe(422);
    expect(prematureExpiredDiscard.body.fieldErrors[0].field).toBe('reason');

    // Also verify invalid reason (e.g. 'USE') is rejected with 422 on field 'reason'
    const badReason = await request(app)
      .post(`/api/v1/scopes/${scopeId}/discards`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-badreason-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId, expectedLotVersion: 2, quantity: '100' }],
        reason: 'USE',
        reasonNote: 'Không hợp lệ',
        confirmed: true
      });
    expect(badReason.status).toBe(422);
    expect(badReason.body.fieldErrors[0].field).toBe('reason');

    // Step 2: Advance businessDate to 2026-11-22 (past expiry 2026-11-20) -> re-login since 24h session expired
    clock.setNow('2026-11-22T01:00:00.000Z');
    const relogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: outsiderC.username, password: 'ValidPassword123!' });
    expect(relogin.status).toBe(200);
    const freshCookie = extractCookiePair(relogin.headers['set-cookie'], 'dctl_sid');
    const freshCsrf = relogin.body.csrfToken as string;
    outsiderC = { ...outsiderC, cookie: freshCookie, csrfToken: freshCsrf };

    // EXPIRED_DISCARD 100 g -> balance 200 g, v3
    const discardRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/discards`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-discard-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId, expectedLotVersion: 2, quantity: '100' }],
        reason: 'EXPIRED_DISCARD',
        reasonNote: 'Đã quá hạn ghi trên lô',
        confirmed: true
      });
    expect(discardRes.status).toBe(201);
    expect(discardRes.body.type).toBe('EXPIRED_DISCARD');
    expect(discardRes.body.lines[0].quantityDelta).toBe('-100.000000');
    expect(discardRes.body.lines[0].lotVersionAfter).toBe(3);

    // Step 3: I09 CORRECTION guards:
    // - Wire contract rejects `expectedLotVersion` (must use `expectedVersion`)
    const wrongFieldRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/corrections`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-wrongfield-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        lotId,
        expectedLotVersion: 3,
        targetBalance: '250',
        reasonNote: 'Sai tên field',
        confirmed: true
      });
    expect(wrongFieldRes.status).toBe(400);
    expect(wrongFieldRes.body.code).toBe('MALFORMED_REQUEST');

    // - Missing/blank reasonNote -> 422
    const blankReasonRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/corrections`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-blankreason-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        lotId,
        expectedVersion: 3,
        targetBalance: '250',
        reasonNote: '   ',
        confirmed: true
      });
    expect(blankReasonRes.status).toBe(422);
    expect(blankReasonRes.body.fieldErrors[0].field).toBe('reasonNote');

    // - Zero delta (targetBalance === current 200) -> 422
    const zeroDeltaRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/corrections`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-zerodelta-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        lotId,
        expectedVersion: 3,
        targetBalance: '200',
        reasonNote: 'Không đổi',
        confirmed: true
      });
    expect(zeroDeltaRes.status).toBe(422);
    expect(zeroDeltaRes.body.fieldErrors[0].code).toBe('NON_ZERO_REQUIRED');

    // - Valid CORRECTION to targetBalance 250 -> delta +50.000000, v4
    const correctKey = `t16-dbt09-correct-${randomUUID()}`;
    const correctRes = await request(app)
      .post(`/api/v1/scopes/${scopeId}/corrections`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', correctKey)
      .set('Content-Type', 'application/json')
      .send({
        lotId,
        expectedVersion: 3,
        targetBalance: '250',
        reasonNote: 'Đối soát lượng nhập thiếu 50 g',
        confirmed: true
      });
    expect(correctRes.status).toBe(201);
    expect(correctRes.body.type).toBe('CORRECTION');
    expect(correctRes.body.lines[0].quantityDelta).toBe('50.000000');
    expect(correctRes.body.lines[0].lotVersionAfter).toBe(4);

    // Replay I09 with same key -> 200 + Idempotency-Replayed
    const replayCorrect = await request(app)
      .post(`/api/v1/scopes/${scopeId}/corrections`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', correctKey)
      .set('Content-Type', 'application/json')
      .send({
        lotId,
        expectedVersion: 3,
        targetBalance: '250.000',
        reasonNote: 'Đối soát lượng nhập thiếu 50 g',
        confirmed: true
      });
    expect(replayCorrect.status).toBe(200);
    expect(replayCorrect.headers['idempotency-replayed']).toBe('true');
    expect(replayCorrect.body).toEqual(correctRes.body);

    // Final lot balance = 500 - 200 - 100 + 50 = 250.000000
    const finalLot = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lotId}`)
      .set('Cookie', outsiderC.cookie);
    expect(finalLot.status).toBe(200);
    expect(finalLot.body.quantity).toBe('250');
    expect(finalLot.body.version).toBe(4);
    expect(finalLot.body.state).toBe('EXPIRED');
    expect(finalLot.body.lastChangeType).toBe('CORRECTION');

    // Verify full immutable ledger history (I11) ordered by lotVersionAfter DESC
    const history = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lotId}/changes`)
      .set('Cookie', outsiderC.cookie);
    expect(history.status).toBe(200);
    expect(history.body.total).toBe(4);
    expect(history.body.items.map((c: { type: string }) => c.type)).toEqual([
      'CORRECTION',
      'EXPIRED_DISCARD',
      'USE',
      'PURCHASE_IN'
    ]);

    // Verify PURCHASE_LINE and original purchased SHOPPING_ITEM remain 100% immutable!
    const purchaseRow = await pool.query<{
      item_id: string;
      quantity: string;
      change_id: string;
    }>(
      `SELECT pl.item_id, si.quantity::text AS quantity, pl.change_id
       FROM purchase_line pl
       JOIN shopping_item si ON si.item_id = pl.item_id
       WHERE pl.lot_id = $1`,
      [lotId]
    );
    expect(purchaseRow.rows).toHaveLength(1);
    expect(purchaseRow.rows[0]!.change_id).toBe(purchaseChangeId);
    expect(purchaseRow.rows[0]!.quantity).toBe('500.000000');

    // Verify DISCARDED vs USED_UP & positive CORRECTION reopening a 0-balance lot
    const discardToZero = await request(app)
      .post(`/api/v1/scopes/${scopeId}/discards`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-zero-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId, expectedLotVersion: 4, quantity: '250' }],
        reason: 'OTHER_DISCARD',
        reasonNote: 'Loại bỏ toàn bộ phần còn lại',
        confirmed: true
      });
    expect(discardToZero.status).toBe(201);

    const lotDiscarded = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lotId}`)
      .set('Cookie', outsiderC.cookie);
    expect(lotDiscarded.body.quantity).toBe('0');
    expect(lotDiscarded.body.state).toBe('DISCARDED');
    expect(lotDiscarded.body.version).toBe(5);

    // Positive CORRECTION from 0 -> 30 reopens the lot (state returns to expiry-based: EXPIRED here)
    const reopen = await request(app)
      .post(`/api/v1/scopes/${scopeId}/corrections`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-dbt09-reopen-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        lotId,
        expectedVersion: 5,
        targetBalance: '30',
        reasonNote: 'Phát hiện còn 30 g khi kiểm kho lại',
        confirmed: true
      });
    expect(reopen.status).toBe(201);
    expect(reopen.body.lines[0].quantityDelta).toBe('30.000000');

    const lotReopened = await request(app)
      .get(`/api/v1/scopes/${scopeId}/lots/${lotId}`)
      .set('Cookie', outsiderC.cookie);
    expect(lotReopened.body.quantity).toBe('30');
    expect(lotReopened.body.state).toBe('EXPIRED');
    expect(lotReopened.body.version).toBe(6);
  });

  // ---------------------------------------------------------------------------
  // 5. Access control: removed member cannot replay old key; outsider/ADMIN get 404
  // ---------------------------------------------------------------------------
  it('enforces current scope authorization on I07–I09 (including replay after membership removal)', async () => {
    clock.setNow('2026-11-18T05:00:00.000Z');

    const lot = await addManualLot(ownerA, groupId, {
      quantity: '300',
      expiryDate: '2026-11-25'
    });

    const memberKey = `t16-member-replay-${randomUUID()}`;
    const memberUse = await request(app)
      .post(`/api/v1/scopes/${groupId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Idempotency-Key', memberKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot.lotId, expectedLotVersion: 1, quantity: '50' }],
        confirmed: true
      });
    expect(memberUse.status).toBe(201);

    // Outsider trying to call I07/I08/I09 on groupId gets uniform 404
    const outsiderUse = await request(app)
      .post(`/api/v1/scopes/${groupId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderC.cookie)
      .set('X-CSRF-Token', outsiderC.csrfToken)
      .set('Idempotency-Key', `t16-out-${randomUUID()}`)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot.lotId, expectedLotVersion: 2, quantity: '10' }],
        confirmed: true
      });
    expect(outsiderUse.status).toBe(404);

    // Owner removes memberB from group
    const groupInfo = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', ownerA.cookie);
    const removeRes = await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/members/${memberB.accountId}?expectedVersion=${groupInfo.body.version as number}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', ownerA.cookie)
      .set('X-CSRF-Token', ownerA.csrfToken);
    expect(removeRes.status).toBe(200);

    // Removed memberB retrying committed memberKey must receive 404 (never leak old receipt!)
    const replayAfterRemoval = await request(app)
      .post(`/api/v1/scopes/${groupId}/uses`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Idempotency-Key', memberKey)
      .set('Content-Type', 'application/json')
      .send({
        allocations: [{ lotId: lot.lotId, expectedLotVersion: 1, quantity: '50' }],
        confirmed: true
      });
    expect(replayAfterRemoval.status).toBe(404);
  });
});
