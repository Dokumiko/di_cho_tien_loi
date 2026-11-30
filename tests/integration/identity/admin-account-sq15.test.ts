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
import type { IOpenAssignmentPort } from '../../../src/contracts/shopping.js';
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

describe('T-11: Admin Account Management — A19-A25, A29 [BT-R03], SQ-15 & DB-T16 (TX-05)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let adminAccountId: string;
  let adminCookie: string;
  let adminCsrf: string;

  let seededFoodId: string;
  let seededCategoryId: string;
  let seededConversionId: string;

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
      })
      .expect(201);

    const login = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        identifier: username,
        password: 'ValidPassword123!'
      })
      .expect(200);

    return {
      accountId: reg.body.accountId as string,
      personalScopeId: reg.body.personalScopeId as string,
      username,
      email,
      cookie: extractCookiePair(login.headers['set-cookie'], 'dctl_sid'),
      csrfToken: login.body.csrfToken as string
    };
  }

  async function createGroupWithMembers(
    name: string,
    leader: AuthSessionInfo,
    members: AuthSessionInfo[]
  ): Promise<{ groupId: string; groupVersion: number }> {
    const createRes = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leader.cookie)
      .set('X-CSRF-Token', leader.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name })
      .expect(201);

    const groupId = createRes.body.groupId as string;
    let groupVersion = createRes.body.version as number;

    for (const member of members) {
      clock.advanceMs(10_000);
      const invRes = await request(app)
        .post(`/api/v1/scopes/${groupId}/group/invitations`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', leader.cookie)
        .set('X-CSRF-Token', leader.csrfToken)
        .set('Content-Type', 'application/json')
        .send({ recipientIdentifier: member.username, expectedVersion: groupVersion })
        .expect(201);
      groupVersion += 1;

      clock.advanceMs(10_000);
      await request(app)
        .post(`/api/v1/invitations/${invRes.body.invitationId}/response`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', member.cookie)
        .set('X-CSRF-Token', member.csrfToken)
        .set('Content-Type', 'application/json')
        .send({ decision: 'ACCEPT', expectedVersion: 1 })
        .expect(200);
      groupVersion += 1;
    }

    return { groupId, groupVersion };
  }

  async function enableGrantAndSwitchScope(user: AuthSessionInfo, groupId: string): Promise<void> {
    const profRes = await request(app)
      .get('/api/v1/me/profile')
      .set('Cookie', user.cookie)
      .expect(200);
    let profVersion = profRes.body.version as number;

    const grantRes = await request(app)
      .put(`/api/v1/me/profile/grants/${groupId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ granted: true, expectedVersion: profVersion })
      .expect(200);
    profVersion = grantRes.body.profileVersion as number;

    await request(app)
      .put('/api/v1/me/current-scope')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ scopeId: groupId, expectedVersion: profVersion })
      .expect(200);
  }

  async function seedShoppingList(scopeId: string, createdBy: string, name: string): Promise<string> {
    const listId = randomUUID();
    await pool.query(
      `INSERT INTO shopping_list (
         list_id, scope_id, created_by, name, period_type, start_date, end_date,
         status, is_hidden, created_at, version_no
       ) VALUES ($1, $2, $3, $4, 'DAY', '2026-11-20', '2026-11-20', 'SHOPPING', FALSE, $5, 1)`,
      [listId, scopeId, createdBy, name, clock.nowInstant()]
    );
    return listId;
  }

  async function seedShoppingItem(
    listId: string,
    enteredName: string,
    assignedTo: string | null
  ): Promise<string> {
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO shopping_item (
         item_id, list_id, food_id, entered_name, category_override_id,
         quantity, conversion_id, source_plan_id, need_date, assigned_to,
         is_hidden, created_at, version_no
       ) VALUES ($1, $2, $3, $4, NULL, '500.000000', $5, NULL, NULL, $6, FALSE, $7, 1)`,
      [itemId, listId, seededFoodId, enteredName, seededConversionId, assignedTo, clock.nowInstant()]
    );
    return itemId;
  }

  async function markItemPurchased(
    scopeId: string,
    listId: string,
    itemId: string,
    actorId: string
  ): Promise<void> {
    const changeId = randomUUID();
    const lotId = randomUUID();
    const now = clock.nowInstant();

    await pool.query(
      `INSERT INTO stock_change (
         change_id, scope_id, actor_id, change_type, idempotency_key, request_hash, occurred_at
       ) VALUES ($1, $2, $3, 'PURCHASE_IN', $4, $5, $6)`,
      [changeId, scopeId, actorId, `k-${changeId}`, `hash-${changeId}`, now]
    );
    await pool.query(`INSERT INTO purchase_transaction (change_id, list_id) VALUES ($1, $2)`, [
      changeId,
      listId
    ]);
    await pool.query(
      `INSERT INTO inventory_lot (
         lot_id, scope_id, food_id, entered_name, category_at_entry_id,
         reporting_conversion_id, expiry_date, storage_location, created_by, created_at, version_no
       ) VALUES ($1, $2, $3, 'Đã mua', $4, $5, '2026-11-28', 'Ngăn mát', $6, $7, 1)`,
      [lotId, scopeId, seededFoodId, seededCategoryId, seededConversionId, actorId, now]
    );
    await pool.query(
      `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
       VALUES ($1, $2, '500.000000', 1)`,
      [changeId, lotId]
    );
    await pool.query(
      `INSERT INTO purchase_line (item_id, change_id, lot_id) VALUES ($1, $2, $3)`,
      [itemId, changeId, lotId]
    );
  }

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);

    const seeded = await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });
    adminAccountId = seeded.adminAccountId;

    const foodRow = await pool.query<{ food_id: string; category_id: string }>(
      `SELECT food_id, category_id FROM standard_food WHERE status = 'ACTIVE' ORDER BY code ASC LIMIT 1`
    );
    seededFoodId = foodRow.rows[0]!.food_id;
    seededCategoryId = foodRow.rows[0]!.category_id;

    const convRow = await pool.query<{ conversion_id: string }>(
      `SELECT conversion_id FROM unit_conversion WHERE enabled = TRUE ORDER BY conversion_id ASC LIMIT 1`
    );
    seededConversionId = convRow.rows[0]!.conversion_id;

    clock = new FixedClock('2026-11-18T01:00:00.000Z');
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      INVITATION_TTL_DAYS: '7',
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, { pool, clock });
    app = createApp(container);

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'admin', password: ADMIN_PASSWORD })
      .expect(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
    adminCsrf = adminLogin.body.csrfToken as string;
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('A19/A20/A21/A22 & authorization boundaries: requireAdmin, ADMIN cannot read user scopes (404), create/list/detail/update account with separate profileVersion', async () => {
    const regularUser = await registerAndLogin(
      'Người dùng thường',
      'adm_regular_u1',
      'adm_u1@example.invalid'
    );
    const { groupId } = await createGroupWithMembers('Nhóm riêng tư', regularUser, []);

    // 1. Unauthenticated -> 401; non-ADMIN -> 403 on admin endpoints
    await request(app).get('/api/v1/admin/accounts').expect(401);
    await request(app)
      .get('/api/v1/admin/accounts')
      .set('Cookie', regularUser.cookie)
      .expect(403);
    await request(app)
      .get(`/api/v1/admin/accounts/${regularUser.accountId}/deactivation-preview`)
      .set('Cookie', regularUser.cookie)
      .expect(403);

    // 2. ADMIN attempting to read user group scope receives uniform 404 (DB-T02 / DB-T16)
    const adminReadGroup = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', adminCookie)
      .expect(404);
    expect(adminReadGroup.body.code).toBe('NOT_FOUND');

    const adminReadMembers = await request(app)
      .get(`/api/v1/scopes/${groupId}/group/members`)
      .set('Cookie', adminCookie)
      .expect(404);
    expect(adminReadMembers.body.code).toBe('NOT_FOUND');

    // 3. A21 createAccount: rejects unknown role field (400), weak password (422), duplicate (409)
    await request(app)
      .post('/api/v1/admin/accounts')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        displayName: 'Hack Admin',
        username: 'hack_admin',
        email: 'hack@example.invalid',
        initialPassword: 'ValidPassword123!',
        role: 'ADMIN'
      })
      .expect(400);

    await request(app)
      .post('/api/v1/admin/accounts')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        displayName: 'Mật khẩu ngắn',
        username: 'short_pwd_user',
        email: 'short@example.invalid',
        initialPassword: 'short'
      })
      .expect(422);

    const createdRes = await request(app)
      .post('/api/v1/admin/accounts')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        displayName: 'Trần Thị Bích',
        username: 'TranBich_01',
        email: 'TranBich@Example.Invalid',
        initialPassword: 'InitialPassword#1'
      })
      .expect(201);

    const createdId = createdRes.body.accountId as string;
    expect(createdRes.headers.location).toBe(`/api/v1/admin/accounts/${createdId}`);
    expect(createdRes.body).toEqual({
      accountId: createdId,
      displayName: 'Trần Thị Bích',
      username: 'tranbich_01',
      email: 'tranbich@example.invalid',
      role: 'USER',
      status: 'ACTIVE',
      version: 1,
      profileVersion: 1
    });

    // Duplicate username -> 409 DUPLICATE_IDENTITY with fieldErrors
    const dupRes = await request(app)
      .post('/api/v1/admin/accounts')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        displayName: 'Trùng tên',
        username: 'tranbich_01',
        email: 'other@example.invalid',
        initialPassword: 'InitialPassword#1'
      })
      .expect(409);
    expect(dupRes.body.code).toBe('DUPLICATE_IDENTITY');
    expect(dupRes.body.fieldErrors[0].field).toBe('username');

    // Newly created user can log in immediately (verifies PERSONAL scope + profile + Argon2id hash)
    const userLogin1 = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'tranbich_01', password: 'InitialPassword#1' })
      .expect(200);
    expect(userLogin1.body.currentScopeId).toBeTruthy();

    // Open a second session for the same user
    await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: 'tranbich@example.invalid', password: 'InitialPassword#1' })
      .expect(200);

    // 4. A19 listAccounts: unaccented Vietnamese search & status filter
    const listRes = await request(app)
      .get('/api/v1/admin/accounts?q=bich&status=ACTIVE&page=1&pageSize=20')
      .set('Cookie', adminCookie)
      .expect(200);
    expect(listRes.body.total).toBe(1);
    expect(listRes.body.items[0].accountId).toBe(createdId);

    // Invalid status filter -> 422
    await request(app)
      .get('/api/v1/admin/accounts?status=INVALID')
      .set('Cookie', adminCookie)
      .expect(422);

    // 5. A20 getAccount: returns activeSessionCount=2, no passwordHash/tokens/constraints/inventory
    const detailRes = await request(app)
      .get(`/api/v1/admin/accounts/${createdId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(detailRes.body).toEqual({
      accountId: createdId,
      displayName: 'Trần Thị Bích',
      username: 'tranbich_01',
      email: 'tranbich@example.invalid',
      role: 'USER',
      status: 'ACTIVE',
      version: 1,
      profileVersion: 1,
      activeSessionCount: 2
    });
    expect('passwordHash' in detailRes.body).toBe(false);
    expect('constraints' in detailRes.body).toBe(false);
    expect('sessions' in detailRes.body).toBe(false);

    // Unknown accountId -> 404
    await request(app)
      .get(`/api/v1/admin/accounts/${randomUUID()}`)
      .set('Cookie', adminCookie)
      .expect(404);

    // 6. A22 updateAccount: displayName requires expectedProfileVersion & bumps ONLY profileVersion
    await request(app)
      .patch(`/api/v1/admin/accounts/${createdId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, displayName: 'Trần Thị Bích Mới' })
      .expect(422);

    const updProfileOnly = await request(app)
      .patch(`/api/v1/admin/accounts/${createdId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'Trần Thị Bích Mới',
        expectedProfileVersion: 1
      })
      .expect(200);
    expect(updProfileOnly.body.version).toBe(1);
    expect(updProfileOnly.body.profileVersion).toBe(2);
    expect(updProfileOnly.body.displayName).toBe('Trần Thị Bích Mới');

    // Stale expectedProfileVersion -> 409 VERSION_CONFLICT
    const staleProf = await request(app)
      .patch(`/api/v1/admin/accounts/${createdId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        displayName: 'Tên khác',
        expectedProfileVersion: 1
      })
      .expect(409);
    expect(staleProf.body.code).toBe('VERSION_CONFLICT');

    // Updating email bumps ONLY account version (profileVersion stays 2)
    const updAccountOnly = await request(app)
      .patch(`/api/v1/admin/accounts/${createdId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        email: 'bich.new@example.invalid'
      })
      .expect(200);
    expect(updAccountOnly.body.version).toBe(2);
    expect(updAccountOnly.body.profileVersion).toBe(2);
    expect(updAccountOnly.body.email).toBe('bich.new@example.invalid');

    // Duplicate email on update -> 409 DUPLICATE_IDENTITY
    const dupUpd = await request(app)
      .patch(`/api/v1/admin/accounts/${createdId}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 2,
        email: regularUser.email
      })
      .expect(409);
    expect(dupUpd.body.code).toBe('DUPLICATE_IDENTITY');
    expect(dupUpd.body.fieldErrors[0].field).toBe('email');
  });

  it('Sole ADMIN protection (403) & A23 Lock / A24 Unlock (lock != deactivate, idempotent no-op without duplicate audit)', async () => {
    // 1. Sole ADMIN cannot be locked, unlocked, previewed, or deactivated -> 403 FORBIDDEN
    await request(app)
      .post(`/api/v1/admin/accounts/${adminAccountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Thử khóa admin' })
      .expect(403);

    await request(app)
      .post(`/api/v1/admin/accounts/${adminAccountId}/unlock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1 })
      .expect(403);

    await request(app)
      .get(`/api/v1/admin/accounts/${adminAccountId}/deactivation-preview`)
      .set('Cookie', adminCookie)
      .expect(403);

    await request(app)
      .post(`/api/v1/admin/accounts/${adminAccountId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        reason: 'Thử vô hiệu hóa admin',
        confirmGroupImpact: true,
        impactFingerprint: 'sha256:0000000000000000000000000000000000000000000000000000000000000000'
      })
      .expect(403);

    // 2. Setup a leader with active session, grant, and open shopping assignment
    const lockTarget = await registerAndLogin(
      'Người bị khóa',
      'adm_lock_target',
      'adm_lock@example.invalid'
    );
    const peer = await registerAndLogin('Thành viên cùng nhóm', 'adm_lock_peer', 'adm_peer@example.invalid');
    const { groupId } = await createGroupWithMembers('Nhóm kiểm khóa', lockTarget, [peer]);
    await enableGrantAndSwitchScope(lockTarget, groupId);
    const listId = await seedShoppingList(groupId, lockTarget.accountId, 'Danh sách khóa');
    const openItemId = await seedShoppingItem(listId, 'Thịt heo', lockTarget.accountId);

    // Stale version on lock -> 409
    await request(app)
      .post(`/api/v1/admin/accounts/${lockTarget.accountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 99, reason: 'Sai version' })
      .expect(409);

    // Valid A23 lockAccount
    clock.advanceMs(30_000);
    const lockRes = await request(app)
      .post(`/api/v1/admin/accounts/${lockTarget.accountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Tạm khóa theo yêu cầu' })
      .expect(200);
    expect(lockRes.body).toEqual({
      accountId: lockTarget.accountId,
      status: 'LOCKED',
      version: 2
    });

    // Session revoked immediately -> 401 on existing cookie; activeSessionCount = 0
    await request(app).get('/api/v1/auth/session').set('Cookie', lockTarget.cookie).expect(401);
    const afterLockDetail = await request(app)
      .get(`/api/v1/admin/accounts/${lockTarget.accountId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(afterLockDetail.body.activeSessionCount).toBe(0);

    // Lock MUST NOT alter leadership, membership, grant, or open shopping assignment!
    const memberRow = await pool.query<{ membership_status: string; is_leader: boolean }>(
      `SELECT membership_status, is_leader FROM group_member WHERE group_id = $1 AND account_id = $2`,
      [groupId, lockTarget.accountId]
    );
    expect(memberRow.rows[0]).toEqual({ membership_status: 'ACTIVE', is_leader: true });

    const itemRow = await pool.query<{ assigned_to: string | null }>(
      `SELECT assigned_to FROM shopping_item WHERE item_id = $1`,
      [openItemId]
    );
    expect(itemRow.rows[0]?.assigned_to).toBe(lockTarget.accountId);

    const grantRow = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM profile_scope_grant WHERE account_id = $1 AND scope_id = $2`,
      [lockTarget.accountId, groupId]
    );
    expect(grantRow.rows[0]?.revoked_at).toBeNull();

    // Repeat A23 lockAccount (same target state) -> 200 idempotent no-op, NO duplicate audit
    const lockRepeat = await request(app)
      .post(`/api/v1/admin/accounts/${lockTarget.accountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Gọi lặp sau mất mạng' })
      .expect(200);
    expect(lockRepeat.body).toEqual({
      accountId: lockTarget.accountId,
      status: 'LOCKED',
      version: 2
    });

    const lockAuditCount = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM audit_event WHERE target_id = $1 AND action_code = 'ADMIN_ACCOUNT_LOCKED'`,
      [lockTarget.accountId]
    );
    expect(Number(lockAuditCount.rows[0]?.c)).toBe(1);

    // A24 unlockAccount: stale version -> 409; valid -> 200 ACTIVE (old session still revoked!)
    await request(app)
      .post(`/api/v1/admin/accounts/${lockTarget.accountId}/unlock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1 })
      .expect(409);

    const unlockRes = await request(app)
      .post(`/api/v1/admin/accounts/${lockTarget.accountId}/unlock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2 })
      .expect(200);
    expect(unlockRes.body).toEqual({
      accountId: lockTarget.accountId,
      status: 'ACTIVE',
      version: 3
    });

    // Old revoked session MUST remain invalid (401)
    await request(app).get('/api/v1/auth/session').set('Cookie', lockTarget.cookie).expect(401);

    // Repeat A24 unlockAccount -> 200 no-op without duplicate audit
    const unlockRepeat = await request(app)
      .post(`/api/v1/admin/accounts/${lockTarget.accountId}/unlock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2 })
      .expect(200);
    expect(unlockRepeat.body).toEqual({
      accountId: lockTarget.accountId,
      status: 'ACTIVE',
      version: 3
    });

    const unlockAuditCount = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM audit_event WHERE target_id = $1 AND action_code = 'ADMIN_ACCOUNT_UNLOCKED'`,
      [lockTarget.accountId]
    );
    expect(Number(unlockAuditCount.rows[0]?.c)).toBe(1);
  });

  it('A29 previewDeactivation & A25 deactivateAccount (DB-T16, TX-05): leader succession, group deactivation when only LOCKED remains, IMPACT_CHANGED 409, regular membership cleanup, no-op repeat & permanent lock/unlock rejection', async () => {
    const target = await registerAndLogin('Trưởng nhóm T', 'deact_target_t', 'deact_t@example.invalid');
    const lockedEarly = await registerAndLogin('Thành viên bị khóa L0', 'deact_locked_l0', 'deact_l0@example.invalid');
    const memberM1 = await registerAndLogin('Thành viên M1', 'deact_member_m1', 'deact_m1@example.invalid');
    const memberM2 = await registerAndLogin('Thành viên M2', 'deact_member_m2', 'deact_m2@example.invalid');
    const otherLeader = await registerAndLogin('Trưởng nhóm khác O', 'deact_other_o', 'deact_o@example.invalid');
    const invitedOutsider = await registerAndLogin('Người được mời I', 'deact_inv_i', 'deact_i@example.invalid');

    // Group 1: target is leader; join order: lockedEarly -> memberM1 -> memberM2
    const g1 = await createGroupWithMembers('Nhóm kế nhiệm G1', target, [
      lockedEarly,
      memberM1,
      memberM2
    ]);
    await enableGrantAndSwitchScope(target, g1.groupId);
    const g1List = await seedShoppingList(g1.groupId, target.accountId, 'Chợ G1');
    const g1TargetOpenItem = await seedShoppingItem(g1List, 'G1 mở của T', target.accountId);
    const g1TargetPurchasedItem = await seedShoppingItem(g1List, 'G1 đã mua của T', target.accountId);
    await markItemPurchased(g1.groupId, g1List, g1TargetPurchasedItem, target.accountId);

    // Group 2: target is leader; only other member is lockedEarly + a PENDING invitation to invitedOutsider
    const g2 = await createGroupWithMembers('Nhóm sẽ ngừng G2', target, [lockedEarly]);
    await enableGrantAndSwitchScope(target, g2.groupId);
    await enableGrantAndSwitchScope(lockedEarly, g2.groupId);
    const g2Inv = await request(app)
      .post(`/api/v1/scopes/${g2.groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', target.cookie)
      .set('X-CSRF-Token', target.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: invitedOutsider.username, expectedVersion: g2.groupVersion })
      .expect(201);
    const g2List = await seedShoppingList(g2.groupId, target.accountId, 'Chợ G2');
    const g2TargetOpenItem = await seedShoppingItem(g2List, 'G2 mở của T', target.accountId);
    const g2LockedOpenItem = await seedShoppingItem(g2List, 'G2 mở của L0', lockedEarly.accountId);

    // Group 3: target is a regular (non-leader) member under otherLeader
    const g3 = await createGroupWithMembers('Nhóm thành viên G3', otherLeader, [target]);
    await enableGrantAndSwitchScope(target, g3.groupId);
    const g3List = await seedShoppingList(g3.groupId, otherLeader.accountId, 'Chợ G3');
    const g3TargetOpenItem = await seedShoppingItem(g3List, 'G3 mở của T', target.accountId);

    // Lock lockedEarly BEFORE preview so lockedEarly is NOT eligible as leader successor
    await request(app)
      .post(`/api/v1/admin/accounts/${lockedEarly.accountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Khóa L0' })
      .expect(200);

    // 1. A29 previewDeactivation -> G1 TRANSFER_LEADER to memberM1 (skipping lockedEarly), G2 DEACTIVATE_GROUP, G3 not in groupActions
    const preview1 = await request(app)
      .get(`/api/v1/admin/accounts/${target.accountId}/deactivation-preview`)
      .set('Cookie', adminCookie)
      .expect(200);

    expect(preview1.body.impactFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    const expectedActions1 = [
      {
        groupId: g1.groupId,
        action: 'TRANSFER_LEADER',
        successorAccountId: memberM1.accountId
      },
      {
        groupId: g2.groupId,
        action: 'DEACTIVATE_GROUP',
        successorAccountId: null
      }
    ].sort((a, b) => a.groupId.localeCompare(b.groupId));
    expect(preview1.body.groupActions).toEqual(expectedActions1);

    // 2. Concurrent impact change: lock memberM1 so successor shifts from M1 -> M2
    await request(app)
      .post(`/api/v1/admin/accounts/${memberM1.accountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 1, reason: 'Khóa M1 trước khi vô hiệu hóa T' })
      .expect(200);

    // A25 with stale fingerprint from preview1 -> 409 IMPACT_CHANGED!
    const impactChangedRes = await request(app)
      .post(`/api/v1/admin/accounts/${target.accountId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        reason: 'Vô hiệu hóa T',
        confirmGroupImpact: true,
        impactFingerprint: preview1.body.impactFingerprint
      })
      .expect(409);
    expect(impactChangedRes.body.code).toBe('IMPACT_CHANGED');

    // Verify target is still ACTIVE after IMPACT_CHANGED rollback
    const stillActive = await request(app)
      .get(`/api/v1/admin/accounts/${target.accountId}`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(stillActive.body.status).toBe('ACTIVE');

    // 3. Re-call A29 previewDeactivation -> G1 now projects successorAccountId = memberM2
    const preview2 = await request(app)
      .get(`/api/v1/admin/accounts/${target.accountId}/deactivation-preview`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(preview2.body.impactFingerprint).not.toBe(preview1.body.impactFingerprint);
    const g1Action2 = (
      preview2.body.groupActions as Array<{
        groupId: string;
        action: string;
        successorAccountId: string | null;
      }>
    ).find((a) => a.groupId === g1.groupId);
    expect(g1Action2).toEqual({
      groupId: g1.groupId,
      action: 'TRANSFER_LEADER',
      successorAccountId: memberM2.accountId
    });

    // confirmGroupImpact=false -> 422
    await request(app)
      .post(`/api/v1/admin/accounts/${target.accountId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        reason: 'Vô hiệu hóa T',
        confirmGroupImpact: false,
        impactFingerprint: preview2.body.impactFingerprint
      })
      .expect(422);

    // 4. Valid A25 deactivateAccount with fresh preview2 fingerprint
    clock.advanceMs(60_000);
    const deactRes = await request(app)
      .post(`/api/v1/admin/accounts/${target.accountId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        reason: 'Người dùng yêu cầu đóng tài khoản',
        confirmGroupImpact: true,
        impactFingerprint: preview2.body.impactFingerprint
      })
      .expect(200);
    expect(deactRes.body).toEqual({
      accountId: target.accountId,
      status: 'DEACTIVATED',
      version: 2
    });

    // Verify target's session is revoked immediately & cannot login again
    await request(app).get('/api/v1/auth/session').set('Cookie', target.cookie).expect(401);
    await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: target.username, password: 'ValidPassword123!' })
      .expect(401);

    // Verify Group 1: ACTIVE, memberM2 promoted to leader, target REMOVED, open item cleared, purchased item preserved, grant revoked
    const g1Db = await pool.query<{ status: string }>(`SELECT status FROM family_group WHERE group_id = $1`, [
      g1.groupId
    ]);
    expect(g1Db.rows[0]?.status).toBe('ACTIVE');

    const g1Members = await pool.query<{
      account_id: string;
      membership_status: string;
      is_leader: boolean;
    }>(
      `SELECT account_id, membership_status, is_leader FROM group_member WHERE group_id = $1`,
      [g1.groupId]
    );
    const g1ByAcc = new Map(g1Members.rows.map((r) => [r.account_id, r]));
    expect(g1ByAcc.get(target.accountId)).toMatchObject({
      membership_status: 'REMOVED',
      is_leader: false
    });
    expect(g1ByAcc.get(memberM2.accountId)).toMatchObject({
      membership_status: 'ACTIVE',
      is_leader: true
    });

    const g1Items = await pool.query<{ item_id: string; assigned_to: string | null }>(
      `SELECT item_id, assigned_to FROM shopping_item WHERE item_id = ANY($1::uuid[])`,
      [[g1TargetOpenItem, g1TargetPurchasedItem]]
    );
    const g1ItemsById = new Map(g1Items.rows.map((r) => [r.item_id, r.assigned_to]));
    expect(g1ItemsById.get(g1TargetOpenItem)).toBeNull();
    expect(g1ItemsById.get(g1TargetPurchasedItem)).toBe(target.accountId);

    // Verify Group 2: INACTIVE, PENDING invitation CANCELLED, BOTH T & L0 open items cleared, grants revoked, last_scope reset
    const g2Db = await pool.query<{ status: string }>(`SELECT status FROM family_group WHERE group_id = $1`, [
      g2.groupId
    ]);
    expect(g2Db.rows[0]?.status).toBe('INACTIVE');

    const g2InvRow = await pool.query<{ status: string }>(
      `SELECT status FROM group_invitation WHERE invitation_id = $1`,
      [g2Inv.body.invitationId]
    );
    expect(g2InvRow.rows[0]?.status).toBe('CANCELLED');

    const g2Items = await pool.query<{ item_id: string; assigned_to: string | null }>(
      `SELECT item_id, assigned_to FROM shopping_item WHERE item_id = ANY($1::uuid[])`,
      [[g2TargetOpenItem, g2LockedOpenItem]]
    );
    expect(g2Items.rows.every((r) => r.assigned_to === null)).toBe(true);

    const g2ActiveGrants = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM profile_scope_grant WHERE scope_id = $1 AND revoked_at IS NULL`,
      [g2.groupId]
    );
    expect(Number(g2ActiveGrants.rows[0]?.c)).toBe(0);

    const lockedProfile = await pool.query<{ last_scope_id: string | null }>(
      `SELECT last_scope_id FROM user_profile WHERE account_id = $1`,
      [lockedEarly.accountId]
    );
    expect(lockedProfile.rows[0]?.last_scope_id).toBe(lockedEarly.personalScopeId);

    // Verify Group 3: ACTIVE, target REMOVED, open item cleared, grant revoked
    const g3Db = await pool.query<{ status: string }>(`SELECT status FROM family_group WHERE group_id = $1`, [
      g3.groupId
    ]);
    expect(g3Db.rows[0]?.status).toBe('ACTIVE');
    const g3TargetItemRow = await pool.query<{ assigned_to: string | null }>(
      `SELECT assigned_to FROM shopping_item WHERE item_id = $1`,
      [g3TargetOpenItem]
    );
    expect(g3TargetItemRow.rows[0]?.assigned_to).toBeNull();
    const g3TargetGrant = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM profile_scope_grant WHERE account_id = $1 AND scope_id = $2`,
      [target.accountId, g3.groupId]
    );
    expect(g3TargetGrant.rows[0]?.revoked_at).not.toBeNull();

    // 5. Repeat A25 on already-DEACTIVATED target -> 200 idempotent no-op, NO duplicate audit
    const repeatDeact = await request(app)
      .post(`/api/v1/admin/accounts/${target.accountId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        reason: 'Gửi lặp sau timeout',
        confirmGroupImpact: true,
        impactFingerprint: preview2.body.impactFingerprint
      })
      .expect(200);
    expect(repeatDeact.body).toEqual({
      accountId: target.accountId,
      status: 'DEACTIVATED',
      version: 2
    });

    const deactAudits = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM audit_event WHERE target_id = $1 AND action_code = 'ADMIN_ACCOUNT_DEACTIVATED'`,
      [target.accountId]
    );
    expect(Number(deactAudits.rows[0]?.c)).toBe(1);

    // A29 on already-DEACTIVATED target -> empty groupActions
    const previewAfter = await request(app)
      .get(`/api/v1/admin/accounts/${target.accountId}/deactivation-preview`)
      .set('Cookie', adminCookie)
      .expect(200);
    expect(previewAfter.body.groupActions).toEqual([]);

    // 6. DEACTIVATED account CANNOT be locked (A23) or unlocked (A24) -> 409 INVALID_ACCOUNT_STATE
    const lockDeact = await request(app)
      .post(`/api/v1/admin/accounts/${target.accountId}/lock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2, reason: 'Thử khóa tài khoản đã đóng' })
      .expect(409);
    expect(lockDeact.body.code).toBe('INVALID_ACCOUNT_STATE');

    const unlockDeact = await request(app)
      .post(`/api/v1/admin/accounts/${target.accountId}/unlock`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: 2 })
      .expect(409);
    expect(unlockDeact.body.code).toBe('INVALID_ACCOUNT_STATE');
  });

  it('DB-T16 TX-05 atomicity: injected failure in IOpenAssignmentPort rolls back account status, sessions, leadership transfer, grants & audit', async () => {
    const leader = await registerAndLogin('Trưởng rollback', 'deact_rb_leader', 'deact_rb_l@example.invalid');
    const successor = await registerAndLogin('Kế nhiệm rollback', 'deact_rb_succ', 'deact_rb_s@example.invalid');
    const { groupId } = await createGroupWithMembers('Nhóm rollback TX05', leader, [successor]);
    await enableGrantAndSwitchScope(leader, groupId);
    const listId = await seedShoppingList(groupId, leader.accountId, 'Danh sách rollback');
    const itemId = await seedShoppingItem(listId, 'Cà rốt', leader.accountId);

    // Get valid preview first
    const preview = await request(app)
      .get(`/api/v1/admin/accounts/${leader.accountId}/deactivation-preview`)
      .set('Cookie', adminCookie)
      .expect(200);

    // Build faulty app where IOpenAssignmentPort fails inside TX-05
    const throwingOpenAssignmentPort: IOpenAssignmentPort = {
      async clearOpenAssignments() {
        throw new Error('INJECTED_TX05_FAILURE_IN_CLEAR_OPEN_ASSIGNMENTS');
      }
    };
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      INVITATION_TTL_DAYS: '7',
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    const faultyContainer = createContainer(config, {
      pool,
      clock,
      openAssignmentPort: throwingOpenAssignmentPort
    });
    const faultyApp = createApp(faultyContainer);

    await request(faultyApp)
      .post(`/api/v1/admin/accounts/${leader.accountId}/deactivate`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 1,
        reason: 'Kiểm tra rollback TX-05',
        confirmGroupImpact: true,
        impactFingerprint: preview.body.impactFingerprint
      })
      .expect(500);

    // Verify COMPLETE rollback: account still ACTIVE v1, session still valid, still leader, grant unrevoked, assignment intact, no audit
    const accRow = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM account WHERE account_id = $1`,
      [leader.accountId]
    );
    expect(accRow.rows[0]).toEqual({ status: 'ACTIVE', version_no: 1 });

    await request(app).get('/api/v1/auth/session').set('Cookie', leader.cookie).expect(200);

    const leaderRow = await pool.query<{ membership_status: string; is_leader: boolean }>(
      `SELECT membership_status, is_leader FROM group_member WHERE group_id = $1 AND account_id = $2`,
      [groupId, leader.accountId]
    );
    expect(leaderRow.rows[0]).toEqual({ membership_status: 'ACTIVE', is_leader: true });

    const succRow = await pool.query<{ is_leader: boolean }>(
      `SELECT is_leader FROM group_member WHERE group_id = $1 AND account_id = $2`,
      [groupId, successor.accountId]
    );
    expect(succRow.rows[0]?.is_leader).toBe(false);

    const itemRow = await pool.query<{ assigned_to: string | null; version_no: number }>(
      `SELECT assigned_to, version_no FROM shopping_item WHERE item_id = $1`,
      [itemId]
    );
    expect(itemRow.rows[0]).toEqual({ assigned_to: leader.accountId, version_no: 1 });

    const grantRow = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM profile_scope_grant WHERE account_id = $1 AND scope_id = $2`,
      [leader.accountId, groupId]
    );
    expect(grantRow.rows[0]?.revoked_at).toBeNull();

    const auditCount = await pool.query<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM audit_event WHERE target_id = $1 AND action_code = 'ADMIN_ACCOUNT_DEACTIVATED'`,
      [leader.accountId]
    );
    expect(Number(auditCount.rows[0]?.c)).toBe(0);
  });
});
