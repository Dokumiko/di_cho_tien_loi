import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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
  type FetchLike
} from '../../src/presentation/web/client/api-client.js';
import { executeUf05Recovery } from '../../src/presentation/web/client/shell.js';
import {
  invitationStatusLabel,
  resolveLeaveGroupMode,
  validateCreateGroupForm,
  validateInviteIdentifier
} from '../../src/presentation/web/client/ui-04-group.js';
import {
  accountStatusLabel,
  formatGroupImpactLine,
  validateAdminCreateAccountForm,
  validateAdminReason
} from '../../src/presentation/web/client/ui-19-admin-accounts.js';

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

/**
 * Bridges browser ApiClient (`fetch`) directly onto the live Express app via Supertest,
 * maintaining an in-memory per-tab cookie jar (HttpOnly `dctl_sid`) and same-origin Origin header.
 */
function createSupertestFetchBridge(app: ReturnType<typeof createApp>): {
  readonly fetchImpl: FetchLike;
  readonly clearCookies: () => void;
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

  return {
    fetchImpl,
    clearCookies: () => {
      cookieJar = null;
    }
  };
}

function createTabClient(
  app: ReturnType<typeof createApp>,
  hooks: ApiClientHooks = {}
): ApiClient {
  const bridge = createSupertestFetchBridge(app);
  return new ApiClient({ fetchImpl: bridge.fetchImpl, hooks });
}

describe('T-12: UI-04 Nhóm, UI-19 Quản trị tài khoản & E2E-05 Membership Revocation', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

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

    clock = new FixedClock('2026-11-25T05:00:00.000Z');
    const config = loadConfig({
      PORT: '3000',
      APP_BASE_URL: ALLOWED_ORIGIN,
      APP_TIMEZONE: 'Asia/Ho_Chi_Minh',
      DATABASE_URL: testDbUrl,
      TEST_DATABASE_URL: testDbUrl,
      BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD
    });
    container = createContainer(config, { pool, clock });
    app = createApp(container);
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('serves compiled UI-04 and UI-19 client modules from same-origin Express', async () => {
    const distClientDir = path.resolve(process.cwd(), 'dist/presentation/web/client');
    expect(fs.existsSync(path.join(distClientDir, 'ui-04-group.js'))).toBe(true);
    expect(fs.existsSync(path.join(distClientDir, 'ui-19-admin-accounts.js'))).toBe(true);

    for (const fileName of ['ui-04-group.js', 'ui-19-admin-accounts.js', 'shell.js', 'api-client.js']) {
      const res = await request(app).get(`/client/${fileName}`).expect(200);
      expect(res.headers['content-type']).toMatch(/javascript/);
    }
  });

  it('validates UI-04 and UI-19 pure form/state helpers (slide 08 boundary & decision rules)', () => {
    // UI-04 helpers
    expect(validateCreateGroupForm({ name: '   ' }).valid).toBe(false);
    expect(validateCreateGroupForm({ name: 'a'.repeat(101) }).valid).toBe(false);
    expect(validateCreateGroupForm({ name: 'Gia đình A', description: 'Mô tả' }).valid).toBe(true);
    expect(validateInviteIdentifier('  ')).not.toBeNull();
    expect(validateInviteIdentifier('member_b')).toBeNull();
    expect(invitationStatusLabel('PENDING')).toBe('Đang chờ');
    expect(invitationStatusLabel('EXPIRED')).toBe('Đã hết hạn');

    const leaderId = randomUUID();
    const memberId = randomUUID();
    expect(
      resolveLeaveGroupMode(
        { currentUserIsLeader: false },
        [
          { accountId: leaderId, membershipStatus: 'ACTIVE' },
          { accountId: memberId, membershipStatus: 'ACTIVE' }
        ],
        memberId
      )
    ).toBe('NORMAL_LEAVE');
    expect(
      resolveLeaveGroupMode(
        { currentUserIsLeader: true },
        [
          { accountId: leaderId, membershipStatus: 'ACTIVE' },
          { accountId: memberId, membershipStatus: 'ACTIVE' }
        ],
        leaderId
      )
    ).toBe('TRANSFER_REQUIRED');
    expect(
      resolveLeaveGroupMode(
        { currentUserIsLeader: true },
        [{ accountId: leaderId, membershipStatus: 'ACTIVE' }],
        leaderId
      )
    ).toBe('DEACTIVATE_GROUP_CONFIRM');

    // UI-19 helpers
    const invalidCreate = validateAdminCreateAccountForm({
      displayName: ' ',
      username: 'ab',
      email: 'bad',
      initialPassword: '123'
    });
    expect(invalidCreate.valid).toBe(false);
    expect(Object.keys(invalidCreate.fieldErrors)).toEqual([
      'displayName',
      'username',
      'email',
      'initialPassword'
    ]);
    expect(
      validateAdminCreateAccountForm({
        displayName: 'Người dùng mới',
        username: 'new_user_19',
        email: 'new19@example.invalid',
        initialPassword: 'ValidPassword123!'
      }).valid
    ).toBe(true);
    expect(validateAdminReason('   ')).not.toBeNull();
    expect(validateAdminReason('Vi phạm quy định')).toBeNull();
    expect(accountStatusLabel('LOCKED')).toBe('Đã khóa');
    // T08 (AC-12): câu tác động không còn lộ id. Biết người nhận thì hiện 'Tên (@tên đăng nhập)',
    // không biết thì nói 'một thành viên khác' — vẫn phải báo có người nhận quyền.
    const transferLine = formatGroupImpactLine(
      { groupId: 'grp-1', action: 'TRANSFER_LEADER', successorAccountId: 'acc-2' },
      [{ accountId: 'acc-2', displayName: 'Quốc Bảo', username: 'quoc_bao' }]
    );
    expect(transferLine).toContain('quyền trưởng nhóm chuyển sang Quốc Bảo (@quoc_bao)');
    expect(transferLine).not.toContain('acc-2');
    const unknownSuccessor = formatGroupImpactLine({ groupId: 'grp-1', action: 'TRANSFER_LEADER', successorAccountId: 'acc-2' });
    expect(unknownSuccessor).toContain('quyền trưởng nhóm chuyển sang một thành viên khác');
    expect(unknownSuccessor).not.toContain('acc-2');
    const closeLine = formatGroupImpactLine({ groupId: 'grp-2', action: 'DEACTIVATE_GROUP', successorAccountId: null });
    expect(closeLine).toContain('nhóm ngừng hoạt động');
    expect(closeLine).not.toContain('grp-2');
  });

  it('E2E-05 (DB-T02/03/16/17): removed member stale tab gets uniform 404, executes UF-05 back to Personal, and ADMIN knowing UUID gets 404', async () => {
    const leaderTab = createTabClient(app);
    const rejectedEvents: { status: 403 | 404; path: string }[] = [];
    const memberTab = createTabClient(app, {
      onAccessRejected: (status, reqPath) => {
        rejectedEvents.push({ status, path: reqPath });
      }
    });
    const adminTab = createTabClient(app);

    // 1. Register Leader and Member
    const leaderReg = await leaderTab.register({
      displayName: 'Trưởng nhóm E2E05',
      username: 'leader_e2e05',
      email: 'leader.e2e05@example.invalid',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!'
    });
    const memberReg = await memberTab.register({
      displayName: 'Thành viên E2E05',
      username: 'member_e2e05',
      email: 'member.e2e05@example.invalid',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!'
    });

    await leaderTab.login({ identifier: 'leader_e2e05', password: 'ValidPassword123!' });
    const memberSessionInitial = await memberTab.login({
      identifier: 'member_e2e05',
      password: 'ValidPassword123!'
    });

    // 2. Leader creates group (A09) and invites Member (A12)
    const group = await leaderTab.createGroup({
      name: 'Gia đình E2E05',
      description: 'Kiểm thử thu hồi quyền'
    });
    const inviteRes = await leaderTab.inviteMember(group.groupId, {
      recipientIdentifier: 'member_e2e05',
      expectedVersion: group.version
    });
    expect('invitationId' in inviteRes).toBe(true);
    if (!('invitationId' in inviteRes)) {
      throw new Error('Expected InvitationViewDto');
    }

    // DB-T02: While invitation is PENDING, Member cannot read group or members (uniform 404)
    await expect(memberTab.getGroup(group.groupId)).rejects.toMatchObject({ status: 404 });
    await expect(memberTab.listGroupMembers(group.groupId)).rejects.toMatchObject({ status: 404 });
    rejectedEvents.length = 0;

    // 3. Member sees invitation (A13), accepts (A14), switches scope to group (A08), grants constraint (A27)
    const myInvPage = await memberTab.listMyInvitations({ status: 'PENDING' });
    expect(myInvPage.items.some((i) => i.invitationId === inviteRes.invitationId)).toBe(true);

    await memberTab.respondInvitation(inviteRes.invitationId, {
      decision: 'ACCEPT',
      expectedVersion: inviteRes.version
    });

    const memberScopesAfterJoin = await memberTab.listScopes();
    expect(memberScopesAfterJoin.scopes.some((s) => s.scopeId === group.groupId)).toBe(true);

    const switchedToGroup = await memberTab.switchScope({
      scopeId: group.groupId,
      expectedVersion: memberScopesAfterJoin.profileVersion
    });
    expect(switchedToGroup.currentScopeId).toBe(group.groupId);

    const grantRes = await memberTab.setProfileGrant(group.groupId, {
      granted: true,
      expectedVersion: switchedToGroup.profileVersion
    });
    expect(grantRes.granted).toBe(true);

    // Seed a group shopping list with 1 open item assigned to Member and 1 purchased item (DB-T17)
    const listId = randomUUID();
    const openItemId = randomUUID();
    const boughtItemId = randomUUID();
    await pool.query(
      `INSERT INTO shopping_list (list_id, scope_id, created_by, name, period_type, start_date, end_date, status, is_hidden, version_no)
       VALUES ($1, $2, $3, 'Chợ tuần E2E05', 'WEEK', '2026-11-25', '2026-11-30', 'SHOPPING', FALSE, 1)`,
      [listId, group.groupId, leaderReg.accountId]
    );
    await pool.query(
      `INSERT INTO shopping_item (item_id, list_id, food_id, entered_name, category_override_id, quantity, conversion_id, assigned_to, is_hidden, version_no)
       VALUES ($1, $2, $3, 'Cà chua', $4, 500.000000, $5, $6, FALSE, 1)`,
      [
        openItemId,
        listId,
        SEED_IDS.foods.tomato,
        SEED_IDS.categories.vegetables,
        SEED_IDS.conversions.gToG,
        memberReg.accountId
      ]
    );
    await pool.query(
      `INSERT INTO shopping_item (item_id, list_id, food_id, entered_name, category_override_id, quantity, conversion_id, assigned_to, is_hidden, version_no)
       VALUES ($1, $2, $3, 'Trứng gà', $4, 6.000000, $5, $6, FALSE, 1)`,
      [
        boughtItemId,
        listId,
        SEED_IDS.foods.chickenEgg,
        SEED_IDS.categories.eggsDairy,
        SEED_IDS.conversions.pieceToPiece,
        memberReg.accountId
      ]
    );
    const changeId = randomUUID();
    const lotId = randomUUID();
    await pool.query(
      `INSERT INTO stock_change (change_id, scope_id, actor_id, change_type, idempotency_key, request_hash, occurred_at)
       VALUES ($1, $2, $3, 'PURCHASE_IN', 'e2e05-purchase-1', 'sha256:e2e05', NOW())`,
      [changeId, group.groupId, memberReg.accountId]
    );
    await pool.query(
      `INSERT INTO purchase_transaction (change_id, list_id)
       VALUES ($1, $2)`,
      [changeId, listId]
    );
    await pool.query(
      `INSERT INTO inventory_lot (lot_id, scope_id, food_id, entered_name, category_at_entry_id, reporting_conversion_id, expiry_date, storage_location, created_by, version_no)
       VALUES ($1, $2, $3, 'Trứng gà', $4, $5, '2026-12-05', 'Ngăn mát', $6, 1)`,
      [
        lotId,
        group.groupId,
        SEED_IDS.foods.chickenEgg,
        SEED_IDS.categories.eggsDairy,
        SEED_IDS.conversions.pieceToPiece,
        memberReg.accountId
      ]
    );
    await pool.query(
      `INSERT INTO inventory_movement (change_id, lot_id, quantity_delta, lot_version_after)
       VALUES ($1, $2, 6.000000, 1)`,
      [changeId, lotId]
    );
    await pool.query(
      `INSERT INTO purchase_line (item_id, change_id, lot_id)
       VALUES ($1, $2, $3)`,
      [boughtItemId, changeId, lotId]
    );

    // Simulate Member's stale open tab still caching groupScopeId
    const staleMemberSession = {
      account: memberSessionInitial.account,
      currentScopeId: group.groupId
    };

    // 4. Leader removes Member (A16 -> TX-05)
    const latestGroup = await leaderTab.getGroup(group.groupId);
    const removeRes = await leaderTab.removeGroupMember(
      group.groupId,
      memberReg.accountId,
      latestGroup.version
    );
    expect(removeRes.memberStatus).toBe('REMOVED');
    expect(removeRes.affectedLists).toContain(listId);

    // Verify DB-T17 & DB-T03: open assignment cleared, purchased item kept, grant revoked
    const itemRows = await pool.query<{ item_id: string; assigned_to: string | null }>(
      `SELECT item_id, assigned_to FROM shopping_item WHERE list_id = $1`,
      [listId]
    );
    expect(itemRows.rows.find((r) => r.item_id === openItemId)?.assigned_to).toBeNull();
    expect(itemRows.rows.find((r) => r.item_id === boughtItemId)?.assigned_to).toBe(
      memberReg.accountId
    );
    const grantRows = await pool.query<{ revoked_at: Date | null }>(
      `SELECT revoked_at FROM profile_scope_grant WHERE account_id = $1 AND scope_id = $2`,
      [memberReg.accountId, group.groupId]
    );
    expect(grantRows.rows[0]?.revoked_at).not.toBeNull();

    // 5. Stale tab tries group scope endpoints -> uniform 404 + triggers onAccessRejected
    await expect(memberTab.getGroup(group.groupId)).rejects.toMatchObject({ status: 404 });
    await expect(memberTab.listGroupMembers(group.groupId)).rejects.toMatchObject({ status: 404 });
    await expect(memberTab.listGroupInvitations(group.groupId)).rejects.toMatchObject({ status: 404 });
    await expect(
      memberTab.leaveGroup(group.groupId, { expectedVersion: latestGroup.version })
    ).rejects.toMatchObject({ status: 404 });

    expect(rejectedEvents.length).toBeGreaterThanOrEqual(4);
    expect(rejectedEvents.every((e) => e.status === 404)).toBe(true);

    // 6. Client executes UF-05 recovery (A07 -> A08 back to Personal scope)
    const uf05Result = await executeUf05Recovery(memberTab, staleMemberSession);
    expect(uf05Result.outcome).toBe('SWITCHED_TO_PERSONAL');
    if (uf05Result.outcome === 'SWITCHED_TO_PERSONAL') {
      expect(uf05Result.selection.currentScopeId).toBe(memberReg.personalScopeId);
      expect(uf05Result.selection.scopes.some((s) => s.scopeId === group.groupId)).toBe(false);
      expect(uf05Result.targetRoute).toBe('ui-03');
    }

    // 7. ADMIN knowing the exact group UUID also gets uniform 404 on group scope routes
    await adminTab.login({ identifier: 'admin', password: ADMIN_PASSWORD });
    await expect(adminTab.getGroup(group.groupId)).rejects.toMatchObject({ status: 404 });
    await expect(adminTab.listGroupMembers(group.groupId)).rejects.toMatchObject({ status: 404 });
  });

  it('UI-04 leader transfer (A18) committed before leave (A17) & last-leader group deactivation confirm', async () => {
    const leaderTab = createTabClient(app);
    const memberTab = createTabClient(app);

    const leaderReg = await leaderTab.register({
      displayName: 'Trưởng A18',
      username: 'leader_a18',
      email: 'leader.a18@example.invalid',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!'
    });
    const memberReg = await memberTab.register({
      displayName: 'Kế nhiệm A18',
      username: 'member_a18',
      email: 'member.a18@example.invalid',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!'
    });

    await leaderTab.login({ identifier: 'leader_a18', password: 'ValidPassword123!' });
    await memberTab.login({ identifier: 'member_a18', password: 'ValidPassword123!' });

    const group = await leaderTab.createGroup({ name: 'Nhóm chuyển quyền' });
    const inv = await leaderTab.inviteMember(group.groupId, {
      recipientIdentifier: 'member_a18',
      expectedVersion: group.version
    });
    if (!('invitationId' in inv)) {
      throw new Error('Expected invitation');
    }
    await memberTab.respondInvitation(inv.invitationId, {
      decision: 'ACCEPT',
      expectedVersion: inv.version
    });

    const gBefore = await leaderTab.getGroup(group.groupId);
    // Leader cannot leave directly while another member is active
    await expect(
      leaderTab.leaveGroup(group.groupId, {
        expectedVersion: gBefore.version,
        confirmDeactivateGroup: false
      })
    ).rejects.toMatchObject({ status: 422, code: 'LEADER_TRANSFER_REQUIRED' });

    // Commit A18 transfer leader first
    const transferRes = await leaderTab.transferGroupLeader(group.groupId, {
      expectedVersion: gBefore.version,
      successorAccountId: memberReg.accountId,
      confirmed: true
    });
    expect(transferRes.leaderAccountId).toBe(memberReg.accountId);

    // Now former leader can leave cleanly via A17
    const leaveRes = await leaderTab.leaveGroup(group.groupId, {
      expectedVersion: transferRes.version,
      confirmDeactivateGroup: false
    });
    expect(leaveRes.memberStatus).toBe('LEFT');
    expect(leaveRes.nextScopeId).toBe(leaderReg.personalScopeId);

    // New leader is now last active member: leaving without confirm -> 422 CONFIRM_GROUP_CLOSE
    const gLast = await memberTab.getGroup(group.groupId);
    await expect(
      memberTab.leaveGroup(group.groupId, {
        expectedVersion: gLast.version,
        confirmDeactivateGroup: false
      })
    ).rejects.toMatchObject({ status: 422, code: 'CONFIRM_GROUP_CLOSE' });

    // Confirmed deactivate group -> 200 INACTIVE & return to personal scope
    const closeRes = await memberTab.leaveGroup(group.groupId, {
      expectedVersion: gLast.version,
      confirmDeactivateGroup: true
    });
    expect(closeRes.groupStatus).toBe('INACTIVE');
    expect(closeRes.nextScopeId).toBe(memberReg.personalScopeId);
  });

  it('UI-19 / UF-06: admin creates/updates account, lock (A23) revokes session without touching group, deactivation uses A29 preview + impactFingerprint -> A25', async () => {
    const adminTab = createTabClient(app);
    const targetTab = createTabClient(app);
    const successorTab = createTabClient(app);

    await adminTab.login({ identifier: 'admin', password: ADMIN_PASSWORD });

    // 1. A21 Create account + A19 list/filter + A20 detail + A22 update
    const created = await adminTab.createAdminAccount({
      displayName: 'Tài khoản UI19',
      username: 'user_ui19_target',
      email: 'user.ui19@example.invalid',
      initialPassword: 'ValidPassword123!'
    });
    expect(created.status).toBe('ACTIVE');

    const listed = await adminTab.listAdminAccounts({ q: 'user_ui19_target', status: 'ACTIVE' });
    expect(listed.items.some((a) => a.accountId === created.accountId)).toBe(true);

    const updated = await adminTab.updateAdminAccount(created.accountId, {
      expectedVersion: created.version,
      displayName: 'Tài khoản UI19 Đã Sửa',
      expectedProfileVersion: created.profileVersion
    });
    expect(updated.displayName).toBe('Tài khoản UI19 Đã Sửa');

    // Target user logs in, creates group, invites successor
    await targetTab.login({ identifier: 'user_ui19_target', password: 'ValidPassword123!' });
    const succReg = await successorTab.register({
      displayName: 'Kế nhiệm UI19',
      username: 'succ_ui19',
      email: 'succ.ui19@example.invalid',
      password: 'ValidPassword123!',
      confirmPassword: 'ValidPassword123!'
    });
    await successorTab.login({ identifier: 'succ_ui19', password: 'ValidPassword123!' });

    const grp = await targetTab.createGroup({ name: 'Nhóm UI19' });
    const inv = await targetTab.inviteMember(grp.groupId, {
      recipientIdentifier: 'succ_ui19',
      expectedVersion: grp.version
    });
    if (!('invitationId' in inv)) {
      throw new Error('Expected invitation');
    }
    await successorTab.respondInvitation(inv.invitationId, {
      decision: 'ACCEPT',
      expectedVersion: inv.version
    });

    // A20 shows activeSessionCount >= 1
    const detailBeforeLock = await adminTab.getAdminAccount(created.accountId);
    expect(detailBeforeLock.activeSessionCount).toBe(1);

    // 2. Lock dialog path (A23): revokes session ONLY, does NOT transfer leader or deactivate group
    const locked = await adminTab.lockAdminAccount(created.accountId, {
      expectedVersion: detailBeforeLock.version,
      reason: 'Tạm khóa xác minh'
    });
    expect(locked.status).toBe('LOCKED');

    // Target session is revoked (401), but successor still sees target as leader & group ACTIVE
    await expect(targetTab.getSession({ skipGlobalAuthHooks: true })).rejects.toMatchObject({
      status: 401
    });
    const membersWhileLocked = await successorTab.listGroupMembers(grp.groupId);
    expect(membersWhileLocked.items.find((m) => m.accountId === created.accountId)?.isLeader).toBe(
      true
    );

    // 3. Unlock (A24)
    const unlocked = await adminTab.unlockAdminAccount(created.accountId, {
      expectedVersion: locked.version
    });
    expect(unlocked.status).toBe('ACTIVE');

    // 4. Deactivation dialog path (A29 preview -> A25 deactivate)
    const preview = await adminTab.previewAdminAccountDeactivation(created.accountId);
    expect(preview.impactFingerprint).toMatch(/^sha256:/);
    expect(preview.groupActions).toEqual([
      {
        groupId: grp.groupId,
        action: 'TRANSFER_LEADER',
        successorAccountId: succReg.accountId
      }
    ]);

    // Wrong fingerprint -> 409 IMPACT_CHANGED (UI-19 reloads A20 + A29 and keeps reason)
    await expect(
      adminTab.deactivateAdminAccount(created.accountId, {
        expectedVersion: unlocked.version,
        reason: 'Ngừng sử dụng theo yêu cầu',
        confirmGroupImpact: true,
        impactFingerprint: 'sha256:stale-fingerprint'
      })
    ).rejects.toSatisfy((err: unknown) => err instanceof ApiHttpError && err.status === 409);

    // Correct fingerprint -> 200 DEACTIVATED + atomic leadership transfer
    const deactivated = await adminTab.deactivateAdminAccount(created.accountId, {
      expectedVersion: unlocked.version,
      reason: 'Ngừng sử dụng theo yêu cầu',
      confirmGroupImpact: true,
      impactFingerprint: preview.impactFingerprint
    });
    expect(deactivated.status).toBe('DEACTIVATED');

    const grpAfterDeactivate = await successorTab.getGroup(grp.groupId);
    expect(grpAfterDeactivate.currentUserIsLeader).toBe(true);
  });
});
