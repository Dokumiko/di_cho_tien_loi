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

describe('T-10: Membership lifecycle, leader transfer, leave/remove & IOpenAssignmentPort in TX-05 (A16-A18, DB-T16, DB-T17)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let leaderA: AuthSessionInfo;
  let memberB: AuthSessionInfo;
  let memberC: AuthSessionInfo;
  let outsiderD: AuthSessionInfo;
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

    // Confirm profile constraints so IProfileConstraintReader can validate grant state cleanly
    const updRes = await request(app)
      .put('/api/v1/me/profile')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', user.cookie)
      .set('X-CSRF-Token', user.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: profVersion,
        displayName: profRes.body.displayName,
        constraints: [],
        confirmConstraints: true
      })
      .expect(200);
    profVersion = updRes.body.version as number;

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

  async function seedShoppingList(params: {
    scopeId: string;
    createdBy: string;
    name: string;
    isHidden?: boolean;
  }): Promise<string> {
    const listId = randomUUID();
    await pool.query(
      `INSERT INTO shopping_list (
         list_id, scope_id, created_by, name, period_type, start_date, end_date,
         status, is_hidden, created_at, version_no
       ) VALUES ($1, $2, $3, $4, 'DAY', '2026-11-20', '2026-11-20', 'SHOPPING', $5, $6, 1)`,
      [listId, params.scopeId, params.createdBy, params.name, params.isHidden ?? false, clock.nowInstant()]
    );
    return listId;
  }

  async function seedShoppingItem(params: {
    listId: string;
    enteredName: string;
    assignedTo: string | null;
    isHidden?: boolean;
  }): Promise<string> {
    const itemId = randomUUID();
    await pool.query(
      `INSERT INTO shopping_item (
         item_id, list_id, food_id, entered_name, category_override_id,
         quantity, conversion_id, source_plan_id, need_date, assigned_to,
         is_hidden, created_at, version_no
       ) VALUES ($1, $2, $3, $4, NULL, '500.000000', $5, NULL, NULL, $6, $7, $8, 1)`,
      [
        itemId,
        params.listId,
        seededFoodId,
        params.enteredName,
        seededConversionId,
        params.assignedTo,
        params.isHidden ?? false,
        clock.nowInstant()
      ]
    );
    return itemId;
  }

  async function markItemPurchased(params: {
    scopeId: string;
    listId: string;
    itemId: string;
    actorId: string;
  }): Promise<{ changeId: string; lotId: string }> {
    const changeId = randomUUID();
    const lotId = randomUUID();
    const now = clock.nowInstant();

    await pool.query(
      `INSERT INTO stock_change (
         change_id, scope_id, actor_id, change_type, idempotency_key, request_hash, occurred_at
       ) VALUES ($1, $2, $3, 'PURCHASE_IN', $4, $5, $6)`,
      [changeId, params.scopeId, params.actorId, `k-${changeId}`, `hash-${changeId}`, now]
    );

    await pool.query(
      `INSERT INTO purchase_transaction (change_id, list_id) VALUES ($1, $2)`,
      [changeId, params.listId]
    );

    await pool.query(
      `INSERT INTO inventory_lot (
         lot_id, scope_id, food_id, entered_name, category_at_entry_id,
         reporting_conversion_id, expiry_date, storage_location, created_by, created_at, version_no
       ) VALUES ($1, $2, $3, 'Cà chua mua rồi', $4, $5, '2026-11-28', 'Ngăn mát', $6, $7, 1)`,
      [
        lotId,
        params.scopeId,
        seededFoodId,
        seededCategoryId,
        seededConversionId,
        params.actorId,
        now
      ]
    );

    await pool.query(
      `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
       VALUES ($1, $2, '500.000000', 1)`,
      [changeId, lotId]
    );

    await pool.query(
      `INSERT INTO purchase_line (item_id, change_id, lot_id) VALUES ($1, $2, $3)`,
      [params.itemId, changeId, lotId]
    );

    return { changeId, lotId };
  }

  beforeAll(async () => {
    testDbUrl = loadTestDatabaseUrl();
    pool = createPgPool({ connectionString: testDbUrl });
    await verifyDatabaseUtf8(pool);

    await pool.query('DROP SCHEMA public CASCADE');
    await pool.query('CREATE SCHEMA public');
    await runMigrations(pool);

    await seedDatabase(pool, {
      username: 'admin',
      email: 'admin@dichotienloi.local',
      password: ADMIN_PASSWORD
    });

    // Grab seeded food, category, and active conversion IDs for shopping_item / purchase_line fixtures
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

    leaderA = await registerAndLogin('Trưởng nhóm A', 'mem_leader_a', 'mem_a@example.invalid');
    memberB = await registerAndLogin('Thành viên B', 'mem_member_b', 'mem_b@example.invalid');
    memberC = await registerAndLogin('Thành viên C', 'mem_member_c', 'mem_c@example.invalid');
    outsiderD = await registerAndLogin('Người ngoài D', 'mem_outsider_d', 'mem_d@example.invalid');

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

  it('A16 removeMember (DB-T16, DB-T17): revokes membership + grant + open assignments (including hidden lists), preserves purchased items, resets last_scope, and keeps personal session', async () => {
    const { groupId, groupVersion } = await createGroupWithMembers('Gia đình TX05-Remove', leaderA, [
      memberB,
      memberC
    ]);

    await enableGrantAndSwitchScope(memberB, groupId);

    // Seed 3 shopping lists in groupId:
    // - listVisible: open item for B, purchased item for B, open item for C
    // - listHidden: hidden open item for B (must STILL be cleared per H3!)
    // - listUntouched: open item for C only (version must NOT change)
    const listVisible = await seedShoppingList({
      scopeId: groupId,
      createdBy: leaderA.accountId,
      name: 'Đi chợ tuần'
    });
    const listHidden = await seedShoppingList({
      scopeId: groupId,
      createdBy: leaderA.accountId,
      name: 'Danh sách cũ đã ẩn',
      isHidden: true
    });
    const listUntouched = await seedShoppingList({
      scopeId: groupId,
      createdBy: leaderA.accountId,
      name: 'Danh sách của C'
    });

    const bOpenVisibleItem = await seedShoppingItem({
      listId: listVisible,
      enteredName: 'Cà chua chưa mua',
      assignedTo: memberB.accountId
    });
    const bPurchasedItem = await seedShoppingItem({
      listId: listVisible,
      enteredName: 'Cà chua đã mua',
      assignedTo: memberB.accountId
    });
    const cOpenItemOnVisible = await seedShoppingItem({
      listId: listVisible,
      enteredName: 'Rau của C',
      assignedTo: memberC.accountId
    });
    await markItemPurchased({
      scopeId: groupId,
      listId: listVisible,
      itemId: bPurchasedItem,
      actorId: memberB.accountId
    });

    const bOpenHiddenItem = await seedShoppingItem({
      listId: listHidden,
      enteredName: 'Mục ẩn của B',
      assignedTo: memberB.accountId,
      isHidden: true
    });
    const cOnlyItem = await seedShoppingItem({
      listId: listUntouched,
      enteredName: 'Mục của C',
      assignedTo: memberC.accountId
    });

    // Guard checks on A16
    // 1. Non-leader memberB cannot remove memberC -> 403
    await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/members/${memberC.accountId}?expectedVersion=${groupVersion}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .expect(403);

    // 2. Outsider and ADMIN receive uniform 404
    for (const [cookie, csrf] of [
      [outsiderD.cookie, outsiderD.csrfToken],
      [adminCookie, adminCsrf]
    ] as const) {
      const r = await request(app)
        .delete(`/api/v1/scopes/${groupId}/group/members/${memberB.accountId}?expectedVersion=${groupVersion}`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', cookie)
        .set('X-CSRF-Token', csrf)
        .expect(404);
      expect(r.body.code).toBe('NOT_FOUND');
    }

    // 3. Stale expectedVersion -> 409 VERSION_CONFLICT
    const staleRes = await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/members/${memberB.accountId}?expectedVersion=99`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(409);
    expect(staleRes.body.code).toBe('VERSION_CONFLICT');

    // 4. Leader cannot self-remove via A16 -> 422 VALIDATION_FAILED
    const selfRemove = await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/members/${leaderA.accountId}?expectedVersion=${groupVersion}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(422);
    expect(selfRemove.body.code).toBe('VALIDATION_FAILED');

    // 5. Removing non-member -> 404
    await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/members/${outsiderD.accountId}?expectedVersion=${groupVersion}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(404);

    // Valid A16 removeMember on memberB
    clock.advanceMs(60_000);
    const removeRes = await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/members/${memberB.accountId}?expectedVersion=${groupVersion}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(200);

    const expectedAffectedLists = [listVisible, listHidden].sort();
    expect(removeRes.body).toEqual({
      groupId,
      version: groupVersion + 1,
      groupStatus: 'ACTIVE',
      memberStatus: 'REMOVED',
      leaderAccountId: leaderA.accountId,
      affectedLists: expectedAffectedLists,
      nextScopeId: null
    });

    // Verify DB-T17: unpurchased items (visible + hidden) cleared & version bumped; purchased item & C's items untouched
    const itemsCheck = await pool.query<{
      item_id: string;
      assigned_to: string | null;
      version_no: number;
    }>(
      `SELECT item_id, assigned_to, version_no FROM shopping_item WHERE item_id = ANY($1::uuid[])`,
      [[bOpenVisibleItem, bPurchasedItem, cOpenItemOnVisible, bOpenHiddenItem, cOnlyItem]]
    );
    const byItemId = new Map(itemsCheck.rows.map((r) => [r.item_id, r]));

    expect(byItemId.get(bOpenVisibleItem)).toMatchObject({ assigned_to: null, version_no: 2 });
    expect(byItemId.get(bOpenHiddenItem)).toMatchObject({ assigned_to: null, version_no: 2 });
    expect(byItemId.get(bPurchasedItem)).toMatchObject({
      assigned_to: memberB.accountId,
      version_no: 1
    });
    expect(byItemId.get(cOpenItemOnVisible)).toMatchObject({
      assigned_to: memberC.accountId,
      version_no: 1
    });
    expect(byItemId.get(cOnlyItem)).toMatchObject({
      assigned_to: memberC.accountId,
      version_no: 1
    });

    // Verify shopping_list versions bumped ONLY for affected lists
    const listsCheck = await pool.query<{ list_id: string; version_no: number }>(
      `SELECT list_id, version_no FROM shopping_list WHERE list_id = ANY($1::uuid[])`,
      [[listVisible, listHidden, listUntouched]]
    );
    const byListId = new Map(listsCheck.rows.map((r) => [r.list_id, r.version_no]));
    expect(byListId.get(listVisible)).toBe(2);
    expect(byListId.get(listHidden)).toBe(2);
    expect(byListId.get(listUntouched)).toBe(1);

    // Verify grant revoked ([BT-R01]) & last_scope_id reset to personal scope
    const grantRow = await pool.query<{ revoked_at: Date | null; version_no: number }>(
      `SELECT revoked_at, version_no FROM profile_scope_grant WHERE account_id = $1 AND scope_id = $2`,
      [memberB.accountId, groupId]
    );
    expect(grantRow.rows[0]?.revoked_at).not.toBeNull();
    expect(grantRow.rows[0]?.version_no).toBe(2);

    const profileRow = await pool.query<{ last_scope_id: string | null }>(
      `SELECT last_scope_id FROM user_profile WHERE account_id = $1`,
      [memberB.accountId]
    );
    expect(profileRow.rows[0]?.last_scope_id).toBe(memberB.personalScopeId);

    // Verify memberB's session is STILL alive for personal scope, while group scope returns uniform 404
    const bScopes = await request(app)
      .get('/api/v1/me/scopes')
      .set('Cookie', memberB.cookie)
      .expect(200);
    expect(bScopes.body.currentScopeId).toBe(memberB.personalScopeId);

    await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', memberB.cookie)
      .expect(404);

    // Verify re-join updates joined_at and DOES NOT restore PROFILE_SCOPE_GRANT ([BT-R01])
    const prevMemberRow = await pool.query<{ joined_at: Date; version_no: number }>(
      `SELECT joined_at, version_no FROM group_member WHERE group_id = $1 AND account_id = $2`,
      [groupId, memberB.accountId]
    );
    const oldJoinedAtMs = prevMemberRow.rows[0]!.joined_at.getTime();
    const oldMemberVersion = prevMemberRow.rows[0]!.version_no;

    clock.advanceMs(10 * 60_000);
    const reinvite = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.username, expectedVersion: groupVersion + 1 })
      .expect(201);

    clock.advanceMs(60_000);
    await request(app)
      .post(`/api/v1/invitations/${reinvite.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 })
      .expect(200);

    const rejoinedRow = await pool.query<{
      membership_status: string;
      joined_at: Date;
      left_at: Date | null;
      version_no: number;
    }>(
      `SELECT membership_status, joined_at, left_at, version_no
       FROM group_member
       WHERE group_id = $1 AND account_id = $2`,
      [groupId, memberB.accountId]
    );
    expect(rejoinedRow.rows[0]?.membership_status).toBe('ACTIVE');
    expect(rejoinedRow.rows[0]?.left_at).toBeNull();
    expect(rejoinedRow.rows[0]!.joined_at.getTime()).toBeGreaterThan(oldJoinedAtMs);
    expect(rejoinedRow.rows[0]?.version_no).toBe(oldMemberVersion + 1);

    // Grant MUST still be revoked after re-join
    const bGrantsAfterRejoin = await request(app)
      .get('/api/v1/me/profile/grants')
      .set('Cookie', memberB.cookie)
      .expect(200);
    const gEntry = (bGrantsAfterRejoin.body.items as Array<{ scopeId: string; granted: boolean; revokedAt: string | null }>).find(
      (x) => x.scopeId === groupId
    );
    expect(gEntry).toBeDefined();
    expect(gEntry?.granted).toBe(false);
    expect(gEntry?.revokedAt).not.toBeNull();

    // And IProfileConstraintReader MUST reject reading B's constraints in groupId until B explicitly re-grants
    await expect(
      container.profileConstraintReader.readForDiners(
        {
          scopeId: groupId,
          accountId: leaderA.accountId,
          scopeType: 'GROUP',
          purpose: 'USER_REQUEST',
          permission: 'AI_SUGGEST',
          isLeader: true
        },
        [leaderA.accountId, memberB.accountId]
      )
    ).rejects.toMatchObject({
      statusCode: 422,
      code: 'DINER_CONSTRAINTS_UNAVAILABLE'
    });
  });

  it('A18 transferLeader & A17 leaveGroup (SQ-04B, DB-T16, DB-T17): leader must transfer before leaving, then leave clears assignments/grant; sole leader requires confirmDeactivateGroup and cancels PENDING invitations', async () => {
    const { groupId, groupVersion: initialVersion } = await createGroupWithMembers(
      'Gia đình SQ-04B',
      leaderA,
      [memberB]
    );
    let currentVersion = initialVersion;

    await enableGrantAndSwitchScope(leaderA, groupId);
    await enableGrantAndSwitchScope(memberB, groupId);

    const listId = await seedShoppingList({
      scopeId: groupId,
      createdBy: leaderA.accountId,
      name: 'Danh sách chung'
    });
    const aOpenItem = await seedShoppingItem({
      listId,
      enteredName: 'Thịt bò giao cho A',
      assignedTo: leaderA.accountId
    });
    const bOpenItem = await seedShoppingItem({
      listId,
      enteredName: 'Trứng giao cho B',
      assignedTo: memberB.accountId
    });

    // 1. Leader A tries to leave while B is still ACTIVE -> 422 LEADER_TRANSFER_REQUIRED
    const blockedLeave = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/leave`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: currentVersion, confirmDeactivateGroup: true })
      .expect(422);
    expect(blockedLeave.body.code).toBe('LEADER_TRANSFER_REQUIRED');

    // 2. Non-leader B tries to transfer leader -> 403 FORBIDDEN
    await request(app)
      .post(`/api/v1/scopes/${groupId}/group/transfer-leader`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: currentVersion,
        successorAccountId: leaderA.accountId,
        confirmed: true
      })
      .expect(403);

    // 3. A18 validation errors: confirmed=false (422), stale version (409), self or non-member successor (422)
    await request(app)
      .post(`/api/v1/scopes/${groupId}/group/transfer-leader`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: currentVersion,
        successorAccountId: memberB.accountId,
        confirmed: false
      })
      .expect(422);

    const staleTransfer = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/transfer-leader`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: 99,
        successorAccountId: memberB.accountId,
        confirmed: true
      })
      .expect(409);
    expect(staleTransfer.body.code).toBe('VERSION_CONFLICT');

    for (const badSuccessor of [leaderA.accountId, outsiderD.accountId]) {
      const r = await request(app)
        .post(`/api/v1/scopes/${groupId}/group/transfer-leader`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', leaderA.cookie)
        .set('X-CSRF-Token', leaderA.csrfToken)
        .set('Content-Type', 'application/json')
        .send({
          expectedVersion: currentVersion,
          successorAccountId: badSuccessor,
          confirmed: true
        })
        .expect(422);
      expect(r.body.code).toBe('VALIDATION_FAILED');
      expect(r.body.fieldErrors[0].field).toBe('successorAccountId');
    }

    // 4. Valid A18 transferLeader from A to B (committed separately before A leaves, per SQ-04B)
    const transferRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/transfer-leader`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({
        expectedVersion: currentVersion,
        successorAccountId: memberB.accountId,
        confirmed: true
      })
      .expect(200);
    currentVersion += 1;

    expect(transferRes.body).toEqual({
      groupId,
      version: currentVersion,
      groupStatus: 'ACTIVE',
      leaderAccountId: memberB.accountId,
      affectedLists: [],
      nextScopeId: null
    });
    expect('memberStatus' in transferRes.body).toBe(false);

    // Verify B is now leader and A is regular member (A's open assignment & grant unchanged by A18)
    const grpFromB = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', memberB.cookie)
      .expect(200);
    expect(grpFromB.body.currentUserIsLeader).toBe(true);

    const grpFromA = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', leaderA.cookie)
      .expect(200);
    expect(grpFromA.body.currentUserIsLeader).toBe(false);

    // 5. Former leader A now leaves via A17 (regular leave -> group stays ACTIVE)
    const aLeaveRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/leave`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: currentVersion })
      .expect(200);
    currentVersion += 1;

    expect(aLeaveRes.body).toEqual({
      groupId,
      version: currentVersion,
      groupStatus: 'ACTIVE',
      memberStatus: 'LEFT',
      leaderAccountId: memberB.accountId,
      affectedLists: [listId],
      nextScopeId: leaderA.personalScopeId
    });

    // A's open assignment cleared, B's open assignment preserved; A's grant revoked & last_scope reset
    const itemA = await pool.query<{ assigned_to: string | null; version_no: number }>(
      `SELECT assigned_to, version_no FROM shopping_item WHERE item_id = $1`,
      [aOpenItem]
    );
    expect(itemA.rows[0]).toEqual({ assigned_to: null, version_no: 2 });

    const itemBStill = await pool.query<{ assigned_to: string | null; version_no: number }>(
      `SELECT assigned_to, version_no FROM shopping_item WHERE item_id = $1`,
      [bOpenItem]
    );
    expect(itemBStill.rows[0]).toEqual({ assigned_to: memberB.accountId, version_no: 1 });

    // A loses access to group (404) but keeps personal session
    await request(app).get(`/api/v1/scopes/${groupId}/group`).set('Cookie', leaderA.cookie).expect(404);
    const aScopes = await request(app).get('/api/v1/me/scopes').set('Cookie', leaderA.cookie).expect(200);
    expect(aScopes.body.currentScopeId).toBe(leaderA.personalScopeId);

    // 6. New leader B (now sole ACTIVE member) sends a PENDING invitation to outsiderD
    const pendingInv = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: outsiderD.username, expectedVersion: currentVersion })
      .expect(201);
    currentVersion += 1;

    // 7. Sole leader B tries to leave WITHOUT confirmDeactivateGroup=true -> 422 CONFIRM_GROUP_CLOSE
    const needConfirm = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/leave`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: currentVersion })
      .expect(422);
    expect(needConfirm.body.code).toBe('CONFIRM_GROUP_CLOSE');

    // 8. Sole leader B confirms group close -> 200 INACTIVE, pending invitation CANCELLED, assignment & grant revoked
    const closeRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/leave`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: currentVersion, confirmDeactivateGroup: true })
      .expect(200);
    currentVersion += 1;

    expect(closeRes.body).toEqual({
      groupId,
      version: currentVersion,
      groupStatus: 'INACTIVE',
      memberStatus: 'LEFT',
      leaderAccountId: null,
      affectedLists: [listId],
      nextScopeId: memberB.personalScopeId
    });

    const dbGroup = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM family_group WHERE group_id = $1`,
      [groupId]
    );
    expect(dbGroup.rows[0]).toEqual({ status: 'INACTIVE', version_no: currentVersion });

    const dbInv = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM group_invitation WHERE invitation_id = $1`,
      [pendingInv.body.invitationId]
    );
    expect(dbInv.rows[0]).toEqual({ status: 'CANCELLED', version_no: 2 });

    // outsiderD cannot accept the revoked invitation -> 409 INVITATION_NOT_PENDING
    const acceptRevoked = await request(app)
      .post(`/api/v1/invitations/${pendingInv.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', outsiderD.cookie)
      .set('X-CSRF-Token', outsiderD.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 })
      .expect(409);
    expect(acceptRevoked.body.code).toBe('INVITATION_NOT_PENDING');

    // B's open assignment cleared, B's grant revoked, B's last_scope reset to personal, group 404
    const itemBCleared = await pool.query<{ assigned_to: string | null; version_no: number }>(
      `SELECT assigned_to, version_no FROM shopping_item WHERE item_id = $1`,
      [bOpenItem]
    );
    expect(itemBCleared.rows[0]).toEqual({ assigned_to: null, version_no: 2 });

    const bGrant = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM profile_scope_grant WHERE account_id = $1 AND scope_id = $2`,
      [memberB.accountId, groupId]
    );
    expect(bGrant.rows[0]?.revoked_at).not.toBeNull();

    await request(app).get(`/api/v1/scopes/${groupId}/group`).set('Cookie', memberB.cookie).expect(404);
  });

  it('TX-05 rollback (DB-T16, DB-T17): injecting failure in IOpenAssignmentPort.clearOpenAssignments rolls back membership, group status/version, grant, last_scope, invitations, and audit', async () => {
    // Part 1: rollback on A16 removeMember
    const { groupId: g1, groupVersion: g1Ver } = await createGroupWithMembers(
      'Nhóm Rollback A16',
      leaderA,
      [memberB]
    );
    await enableGrantAndSwitchScope(memberB, g1);
    const list1 = await seedShoppingList({
      scopeId: g1,
      createdBy: leaderA.accountId,
      name: 'List Rollback 1'
    });
    const item1 = await seedShoppingItem({
      listId: list1,
      enteredName: 'Mục chờ rollback',
      assignedTo: memberB.accountId
    });

    const failingOpenAssignmentPort: IOpenAssignmentPort = {
      clearOpenAssignments: async () => {
        throw new Error('Injected failure in clearOpenAssignments during TX-05');
      }
    };

    const faultyConfig = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    const faultyContainer = createContainer(faultyConfig, {
      pool,
      clock,
      openAssignmentPort: failingOpenAssignmentPort
    });
    const faultyApp = createApp(faultyContainer);

    const auditCountBefore = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM audit_event`)).rows[0]!.c
    );

    await request(faultyApp)
      .delete(`/api/v1/scopes/${g1}/group/members/${memberB.accountId}?expectedVersion=${g1Ver}`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(500);

    // Everything MUST remain intact after rollback
    const g1After = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM family_group WHERE group_id = $1`,
      [g1]
    );
    expect(g1After.rows[0]).toEqual({ status: 'ACTIVE', version_no: g1Ver });

    const m1After = await pool.query<{ membership_status: string; left_at: Date | null }>(
      `SELECT membership_status, left_at FROM group_member WHERE group_id = $1 AND account_id = $2`,
      [g1, memberB.accountId]
    );
    expect(m1After.rows[0]).toEqual({ membership_status: 'ACTIVE', left_at: null });

    const grant1After = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM profile_scope_grant WHERE account_id = $1 AND scope_id = $2`,
      [memberB.accountId, g1]
    );
    expect(grant1After.rows[0]?.revoked_at).toBeNull();

    const profile1After = await pool.query<{ last_scope_id: string | null }>(
      `SELECT last_scope_id FROM user_profile WHERE account_id = $1`,
      [memberB.accountId]
    );
    expect(profile1After.rows[0]?.last_scope_id).toBe(g1);

    const item1After = await pool.query<{ assigned_to: string | null; version_no: number }>(
      `SELECT assigned_to, version_no FROM shopping_item WHERE item_id = $1`,
      [item1]
    );
    expect(item1After.rows[0]).toEqual({ assigned_to: memberB.accountId, version_no: 1 });

    // Part 2: rollback on A17 leaveGroup (last leader deactivating group with pending invitation)
    const { groupId: g2, groupVersion: g2Ver0 } = await createGroupWithMembers(
      'Nhóm Rollback A17 Close',
      leaderA,
      []
    );
    await enableGrantAndSwitchScope(leaderA, g2);
    const inv2 = await request(app)
      .post(`/api/v1/scopes/${g2}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: outsiderD.username, expectedVersion: g2Ver0 })
      .expect(201);
    const g2Ver = g2Ver0 + 1;

    const auditCountBeforeClose = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM audit_event`)).rows[0]!.c
    );

    await request(faultyApp)
      .post(`/api/v1/scopes/${g2}/group/leave`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ expectedVersion: g2Ver, confirmDeactivateGroup: true })
      .expect(500);

    const g2After = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM family_group WHERE group_id = $1`,
      [g2]
    );
    expect(g2After.rows[0]).toEqual({ status: 'ACTIVE', version_no: g2Ver });

    const inv2After = await pool.query<{ status: string }>(
      `SELECT status FROM group_invitation WHERE invitation_id = $1`,
      [inv2.body.invitationId]
    );
    expect(inv2After.rows[0]?.status).toBe('PENDING');

    const g2LeaderAfter = await pool.query<{ membership_status: string; is_leader: boolean }>(
      `SELECT membership_status, is_leader FROM group_member WHERE group_id = $1 AND account_id = $2`,
      [g2, leaderA.accountId]
    );
    expect(g2LeaderAfter.rows[0]).toEqual({ membership_status: 'ACTIVE', is_leader: true });

    const auditCountAfter = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM audit_event`)).rows[0]!.c
    );
    expect(auditCountAfter).toBe(auditCountBeforeClose);
    expect(auditCountBeforeClose).toBeGreaterThanOrEqual(auditCountBefore);
  });
});
