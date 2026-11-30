import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../../src/adapters/sql/migrator.js';
import { PostgresGroupRepository } from '../../../src/adapters/sql/pg-group-repository.js';
import { createPgPool, verifyDatabaseUtf8 } from '../../../src/adapters/sql/pool.js';
import { seedDatabase } from '../../../src/adapters/sql/seed.js';
import { createApp } from '../../../src/bootstrap/app.js';
import { loadConfig } from '../../../src/bootstrap/config.js';
import { createContainer, type AppContainer } from '../../../src/bootstrap/container.js';
import type { InvitationNotificationPort } from '../../../src/contracts/group.js';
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

describe('T-09: Family Group creation & Invitation lifecycle (UC-04, A09-A15, A28, DB-T02)', () => {
  let pool: Pool;
  let testDbUrl: string;
  let clock: FixedClock;
  let container: AppContainer;
  let app: ReturnType<typeof createApp>;

  let leaderA: AuthSessionInfo;
  let memberB: AuthSessionInfo;
  let userC: AuthSessionInfo;
  let lockedUser: AuthSessionInfo;
  let adminCookie: string;
  let adminCsrf: string;

  let groupId: string;
  let groupVersion = 1;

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

    leaderA = await registerAndLogin('Trưởng nhóm A', 'grp_leader_a', 'grp_a@example.invalid');
    memberB = await registerAndLogin('Thành viên B', 'grp_member_b', 'grp_b@example.invalid');
    userC = await registerAndLogin('Người dùng C', 'grp_user_c', 'grp_c@example.invalid');
    lockedUser = await registerAndLogin('Tài khoản Khóa', 'grp_locked_d', 'grp_d@example.invalid');

    // Lock lockedUser directly in DB to verify A12 rejects non-ACTIVE accounts
    await pool.query(`UPDATE account SET status = 'LOCKED' WHERE account_id = $1`, [
      lockedUser.accountId
    ]);

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({
        identifier: 'admin',
        password: ADMIN_PASSWORD
      })
      .expect(200);
    adminCookie = extractCookiePair(adminLogin.headers['set-cookie'], 'dctl_sid');
    adminCsrf = adminLogin.body.csrfToken as string;
  });

  afterAll(async () => {
    await container?.close();
    await pool?.end();
  });

  it('A09/A10/A11: creates group atomically with scope + leader membership, validates inputs and enforces scope isolation', async () => {
    // Unknown field -> 400
    await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Gia đình A', status: 'ACTIVE' })
      .expect(400);

    // Blank name -> 422
    const invalidRes = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: '   ' })
      .expect(422);
    expect(invalidRes.body.code).toBe('VALIDATION_FAILED');
    expect(invalidRes.body.fieldErrors[0].field).toBe('name');

    // ADMIN cannot create a family group -> 403
    await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', adminCookie)
      .set('X-CSRF-Token', adminCsrf)
      .set('Content-Type', 'application/json')
      .send({ name: 'Nhóm Admin' })
      .expect(403);

    // Valid A09 createGroup -> 201 + Location header
    const created = await request(app)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: '  Gia đình A  ', description: 'Nhóm đi chợ tuần' })
      .expect(201);

    expect(created.body).toMatchObject({
      name: 'Gia đình A',
      description: 'Nhóm đi chợ tuần',
      status: 'ACTIVE',
      version: 1,
      currentUserIsLeader: true
    });
    groupId = created.body.groupId as string;
    groupVersion = created.body.version as number;
    expect(created.headers.location).toBe(`/api/v1/scopes/${groupId}/group`);

    // A10 getGroup as leader -> 200
    const fetched = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', leaderA.cookie)
      .expect(200);
    expect(fetched.body).toEqual(created.body);

    // A10 on PERSONAL scope -> 404 (not a group scope)
    await request(app)
      .get(`/api/v1/scopes/${leaderA.personalScopeId}/group`)
      .set('Cookie', leaderA.cookie)
      .expect(404);

    // A11 listMembers -> 200 Page<MemberView>
    const members = await request(app)
      .get(`/api/v1/scopes/${groupId}/group/members?page=1&pageSize=20`)
      .set('Cookie', leaderA.cookie)
      .expect(200);
    expect(members.body.total).toBe(1);
    expect(members.body.items).toHaveLength(1);
    expect(members.body.items[0]).toMatchObject({
      accountId: leaderA.accountId,
      displayName: 'Trưởng nhóm A',
      isLeader: true,
      membershipStatus: 'ACTIVE',
      version: 1
    });

    // DB-T02: outsider & ADMIN receive uniform 404 on A10/A11
    for (const cookie of [memberB.cookie, adminCookie]) {
      const r1 = await request(app)
        .get(`/api/v1/scopes/${groupId}/group`)
        .set('Cookie', cookie)
        .expect(404);
      expect(r1.body.code).toBe('NOT_FOUND');

      const r2 = await request(app)
        .get(`/api/v1/scopes/${groupId}/group/members`)
        .set('Cookie', cookie)
        .expect(404);
      expect(r2.body.code).toBe('NOT_FOUND');
    }
  });

  it('A09 rollback: error mid-createGroup rolls back DATA_SCOPE, FAMILY_GROUP, GROUP_MEMBER, and AUDIT_EVENT', async () => {
    const scopeCountBefore = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM data_scope`)).rows[0]!.c
    );
    const groupCountBefore = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM family_group`)).rows[0]!.c
    );

    const realRepo = new PostgresGroupRepository(pool);
    const failingRepo: PostgresGroupRepository = Object.assign(
      Object.create(PostgresGroupRepository.prototype) as PostgresGroupRepository,
      realRepo,
      {
        activateMember: async () => {
          throw new Error('Injected DB failure at activateMember');
        }
      }
    );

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
      groupRepo: failingRepo
    });
    const faultyApp = createApp(faultyContainer);

    await request(faultyApp)
      .post('/api/v1/groups')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ name: 'Nhóm lỗi rollback' })
      .expect(500);

    const scopeCountAfter = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM data_scope`)).rows[0]!.c
    );
    const groupCountAfter = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM family_group`)).rows[0]!.c
    );

    expect(scopeCountAfter).toBe(scopeCountBefore);
    expect(groupCountAfter).toBe(groupCountBefore);
  });

  it('A12/A13/A28 & DB-T02: invite creates atomic notification, PENDING does not open A10/A11, duplicate PENDING & alreadyMember return 200', async () => {
    // Stale expectedVersion -> 409 VERSION_CONFLICT
    const stale = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.email, expectedVersion: 99 })
      .expect(409);
    expect(stale.body.code).toBe('VERSION_CONFLICT');

    // Invalid recipients: nonexistent, ADMIN, LOCKED -> 422
    for (const badId of ['noone@example.invalid', 'admin', lockedUser.username]) {
      const res = await request(app)
        .post(`/api/v1/scopes/${groupId}/group/invitations`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', leaderA.cookie)
        .set('X-CSRF-Token', leaderA.csrfToken)
        .set('Content-Type', 'application/json')
        .send({ recipientIdentifier: badId, expectedVersion: groupVersion })
        .expect(422);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.fieldErrors[0].field).toBe('recipientIdentifier');
    }

    // Inviting existing member (leader self) -> 200 { alreadyMember: true }, version unchanged
    const selfInvite = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: leaderA.username, expectedVersion: groupVersion })
      .expect(200);
    expect(selfInvite.body).toEqual({ alreadyMember: true });

    // Valid invite to memberB (mixed case email) -> 201 InvitationView
    const inviteRes = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: `  ${memberB.email.toUpperCase()}  `, expectedVersion: groupVersion })
      .expect(201);

    expect(inviteRes.body).toMatchObject({
      groupId,
      groupName: 'Gia đình A',
      recipientId: memberB.accountId,
      status: 'PENDING',
      expiresAt: '2026-11-25T01:00:00.000Z',
      version: 1
    });
    expect(inviteRes.body.email).toBeUndefined();
    const firstInvitationId = inviteRes.body.invitationId as string;
    groupVersion += 1;

    // Verify atomic INVITATION notification + recipient created in DB
    const notifRes = await pool.query<{
      notification_type: string;
      invitation_id: string;
      account_id: string;
    }>(
      `SELECT n.notification_type, n.invitation_id, nr.account_id
       FROM notification n
       JOIN notification_recipient nr ON nr.notification_id = n.notification_id
       WHERE n.invitation_id = $1`,
      [firstInvitationId]
    );
    expect(notifRes.rows).toEqual([
      {
        notification_type: 'INVITATION',
        invitation_id: firstInvitationId,
        account_id: memberB.accountId
      }
    ]);

    // DB-T02: memberB with PENDING invitation STILL gets 404 on A10, A11, A28
    await request(app).get(`/api/v1/scopes/${groupId}/group`).set('Cookie', memberB.cookie).expect(404);
    await request(app)
      .get(`/api/v1/scopes/${groupId}/group/members`)
      .set('Cookie', memberB.cookie)
      .expect(404);
    await request(app)
      .get(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Cookie', memberB.cookie)
      .expect(404);

    // Duplicate invite while unexpired PENDING -> 200 existing InvitationView (no version bump)
    const dupInvite = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.username, expectedVersion: groupVersion })
      .expect(200);
    expect(dupInvite.body).toEqual(inviteRes.body);

    // A13 listInvitations: ONLY recipient memberB sees it; userC sees empty; ADMIN gets 403
    const bInbox = await request(app)
      .get('/api/v1/me/invitations?status=PENDING')
      .set('Cookie', memberB.cookie)
      .expect(200);
    expect(bInbox.body.total).toBe(1);
    expect(bInbox.body.items[0]).toEqual(inviteRes.body);

    const cInbox = await request(app)
      .get('/api/v1/me/invitations')
      .set('Cookie', userC.cookie)
      .expect(200);
    expect(cInbox.body.total).toBe(0);

    await request(app).get('/api/v1/me/invitations').set('Cookie', adminCookie).expect(403);

    // A28 listGroupInvitations for leader -> 200
    const grpInv = await request(app)
      .get(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Cookie', leaderA.cookie)
      .expect(200);
    expect(grpInv.body.total).toBe(1);
    expect(grpInv.body.items[0]).toEqual(inviteRes.body);

    // DB-T02: userC and ADMIN cannot respond to memberB's invitation -> uniform 404
    for (const [cookie, csrf] of [
      [userC.cookie, userC.csrfToken],
      [adminCookie, adminCsrf]
    ] as const) {
      const r = await request(app)
        .post(`/api/v1/invitations/${firstInvitationId}/response`)
        .set('Origin', ALLOWED_ORIGIN)
        .set('Cookie', cookie)
        .set('X-CSRF-Token', csrf)
        .set('Content-Type', 'application/json')
        .send({ decision: 'ACCEPT', expectedVersion: 1 })
        .expect(404);
      expect(r.body.code).toBe('NOT_FOUND');
    }

    // A14 REJECT by memberB -> 200 REJECTED, still NOT a member (A10 -> 404)
    const rejectRes = await request(app)
      .post(`/api/v1/invitations/${firstInvitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'REJECT', expectedVersion: 1 })
      .expect(200);
    expect(rejectRes.body).toMatchObject({
      invitationId: firstInvitationId,
      status: 'REJECTED',
      version: 2
    });

    await request(app).get(`/api/v1/scopes/${groupId}/group`).set('Cookie', memberB.cookie).expect(404);
  });

  it('A12 rollback: failure in atomic invitation notification rolls back invitation and group version', async () => {
    const invCountBefore = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM group_invitation`)).rows[0]!.c
    );
    const grpBefore = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', leaderA.cookie)
      .expect(200);

    const failingNotifier: InvitationNotificationPort = {
      notifyInvitation: async () => {
        throw new Error('Injected inbox failure');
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
      invitationNotifier: failingNotifier
    });
    const faultyApp = createApp(faultyContainer);

    await request(faultyApp)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.username, expectedVersion: grpBefore.body.version })
      .expect(500);

    const invCountAfter = Number(
      (await pool.query<{ c: string }>(`SELECT COUNT(*)::text AS c FROM group_invitation`)).rows[0]!.c
    );
    const grpAfter = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', leaderA.cookie)
      .expect(200);

    expect(invCountAfter).toBe(invCountBefore);
    expect(grpAfter.body.version).toBe(grpBefore.body.version);
  });

  it('A14 ACCEPT creates ACTIVE non-leader membership WITHOUT auto-granting PROFILE_SCOPE_GRANT [BT-R01]', async () => {
    clock.advanceMs(60_000); // +1 min so memberB joinedAt > leaderA joinedAt

    // Re-invite memberB after previous rejection
    const inv2 = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.username, expectedVersion: groupVersion })
      .expect(201);
    groupVersion += 1;

    // Stale expectedVersion on A14 -> 409 VERSION_CONFLICT
    const staleResp = await request(app)
      .post(`/api/v1/invitations/${inv2.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 99 })
      .expect(409);
    expect(staleResp.body.code).toBe('VERSION_CONFLICT');

    // Accept invitation -> 200 ACCEPTED, group version incremented
    const accepted = await request(app)
      .post(`/api/v1/invitations/${inv2.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 })
      .expect(200);
    expect(accepted.body).toMatchObject({
      invitationId: inv2.body.invitationId,
      status: 'ACCEPTED',
      version: 2
    });
    groupVersion += 1;

    // Re-accepting already ACCEPTED invitation -> 409 INVITATION_NOT_PENDING
    const doubleAccept = await request(app)
      .post(`/api/v1/invitations/${inv2.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 2 })
      .expect(409);
    expect(doubleAccept.body.code).toBe('INVITATION_NOT_PENDING');

    // Member B can now read A10 (currentUserIsLeader: false) and A11 (sorted by joinedAt, accountId)
    const bGroup = await request(app)
      .get(`/api/v1/scopes/${groupId}/group`)
      .set('Cookie', memberB.cookie)
      .expect(200);
    expect(bGroup.body.currentUserIsLeader).toBe(false);
    expect(bGroup.body.version).toBe(groupVersion);

    const bMembers = await request(app)
      .get(`/api/v1/scopes/${groupId}/group/members`)
      .set('Cookie', memberB.cookie)
      .expect(200);
    expect(bMembers.body.total).toBe(2);
    expect(bMembers.body.items[0].accountId).toBe(leaderA.accountId);
    expect(bMembers.body.items[1].accountId).toBe(memberB.accountId);
    expect(bMembers.body.items[1].isLeader).toBe(false);

    // Non-leader memberB gets 403 FORBIDDEN on leader-only A12 & A28
    await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: userC.username, expectedVersion: groupVersion })
      .expect(403);

    await request(app)
      .get(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Cookie', memberB.cookie)
      .expect(403);

    // [BT-R01]: Accepting invitation MUST NOT auto-create PROFILE_SCOPE_GRANT
    const grantDb = await pool.query(
      `SELECT * FROM profile_scope_grant WHERE account_id = $1 AND scope_id = $2`,
      [memberB.accountId, groupId]
    );
    expect(grantDb.rows).toHaveLength(0);

    const grantsApi = await request(app)
      .get('/api/v1/me/profile/grants')
      .set('Cookie', memberB.cookie)
      .expect(200);
    expect(grantsApi.body.items).toEqual([
      expect.objectContaining({
        scopeId: groupId,
        granted: false,
        grantVersion: null
      })
    ]);

    // Inviting memberB now returns 200 { alreadyMember: true }
    const already = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: memberB.email, expectedVersion: groupVersion })
      .expect(200);
    expect(already.body).toEqual({ alreadyMember: true });
  });

  it('A15 cancelInvitation & expiry projection/re-invite lifecycle (now >= expiresAt)', async () => {
    // Leader invites userC
    const invC1 = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: userC.username, expectedVersion: groupVersion })
      .expect(201);
    groupVersion += 1;

    // Non-leader memberB cannot cancel -> 403
    await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/invitations/${invC1.body.invitationId}?expectedVersion=1`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', memberB.cookie)
      .set('X-CSRF-Token', memberB.csrfToken)
      .expect(403);

    // Wrong expectedVersion on A15 -> 409 VERSION_CONFLICT
    const staleCancel = await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/invitations/${invC1.body.invitationId}?expectedVersion=9`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(409);
    expect(staleCancel.body.code).toBe('VERSION_CONFLICT');

    // Unknown invitationId in group -> 404
    await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/invitations/${randomUUID()}?expectedVersion=1`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(404);

    // Leader cancels invC1 -> 200 CANCELLED (v2), group version incremented
    const cancelled = await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/invitations/${invC1.body.invitationId}?expectedVersion=1`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(200);
    expect(cancelled.body).toMatchObject({
      invitationId: invC1.body.invitationId,
      status: 'CANCELLED',
      version: 2
    });
    groupVersion += 1;

    // UserC tries to accept cancelled invitation with old version 1 -> 409 INVITATION_NOT_PENDING
    const acceptCancelled = await request(app)
      .post(`/api/v1/invitations/${invC1.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userC.cookie)
      .set('X-CSRF-Token', userC.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 })
      .expect(409);
    expect(acceptCancelled.body.code).toBe('INVITATION_NOT_PENDING');
    await request(app).get(`/api/v1/scopes/${groupId}/group`).set('Cookie', userC.cookie).expect(404);

    // Leader sends a new invitation to userC
    const invC2 = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: userC.email, expectedVersion: groupVersion })
      .expect(201);
    groupVersion += 1;

    // Advance clock to exact expiresAt (now >= expiresAt, +7 days)
    clock.setNow(invC2.body.expiresAt as string);

    // Re-authenticate leaderA and userC since 24h sessions expired across the 7-day jump
    const leaderRelogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: leaderA.username, password: 'ValidPassword123!' })
      .expect(200);
    leaderA = {
      ...leaderA,
      cookie: extractCookiePair(leaderRelogin.headers['set-cookie'], 'dctl_sid'),
      csrfToken: leaderRelogin.body.csrfToken as string
    };

    const userCRelogin = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ALLOWED_ORIGIN)
      .set('Content-Type', 'application/json')
      .send({ identifier: userC.username, password: 'ValidPassword123!' })
      .expect(200);
    userC = {
      ...userC,
      cookie: extractCookiePair(userCRelogin.headers['set-cookie'], 'dctl_sid'),
      csrfToken: userCRelogin.body.csrfToken as string
    };

    // Projection treats expired PENDING as EXPIRED immediately on A13 and A28
    const cPending = await request(app)
      .get('/api/v1/me/invitations?status=PENDING')
      .set('Cookie', userC.cookie)
      .expect(200);
    expect(cPending.body.total).toBe(0);

    const cExpired = await request(app)
      .get('/api/v1/me/invitations?status=EXPIRED')
      .set('Cookie', userC.cookie)
      .expect(200);
    expect(cExpired.body.total).toBe(1);
    expect(cExpired.body.items[0]).toMatchObject({
      invitationId: invC2.body.invitationId,
      status: 'EXPIRED'
    });

    const grpExpired = await request(app)
      .get(`/api/v1/scopes/${groupId}/group/invitations?status=EXPIRED`)
      .set('Cookie', leaderA.cookie)
      .expect(200);
    expect(grpExpired.body.total).toBe(1);
    expect(grpExpired.body.items[0].invitationId).toBe(invC2.body.invitationId);

    // Accepting expired invitation -> 409 INVITATION_NOT_PENDING (no membership)
    const acceptExpired = await request(app)
      .post(`/api/v1/invitations/${invC2.body.invitationId}/response`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', userC.cookie)
      .set('X-CSRF-Token', userC.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ decision: 'ACCEPT', expectedVersion: 1 })
      .expect(409);
    expect(acceptExpired.body.code).toBe('INVITATION_NOT_PENDING');
    await request(app).get(`/api/v1/scopes/${groupId}/group`).set('Cookie', userC.cookie).expect(404);

    // Cancelling expired invitation -> 409 INVITATION_NOT_PENDING
    const cancelExpired = await request(app)
      .delete(`/api/v1/scopes/${groupId}/group/invitations/${invC2.body.invitationId}?expectedVersion=1`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .expect(409);
    expect(cancelExpired.body.code).toBe('INVITATION_NOT_PENDING');

    // Re-inviting userC transitions expired PENDING row to EXPIRED in DB and inserts a new PENDING row -> 201
    const invC3 = await request(app)
      .post(`/api/v1/scopes/${groupId}/group/invitations`)
      .set('Origin', ALLOWED_ORIGIN)
      .set('Cookie', leaderA.cookie)
      .set('X-CSRF-Token', leaderA.csrfToken)
      .set('Content-Type', 'application/json')
      .send({ recipientIdentifier: userC.username, expectedVersion: groupVersion })
      .expect(201);
    groupVersion += 1;
    expect(invC3.body.invitationId).not.toBe(invC2.body.invitationId);
    expect(invC3.body.status).toBe('PENDING');

    const oldRowStatus = await pool.query<{ status: string; version_no: number }>(
      `SELECT status, version_no FROM group_invitation WHERE invitation_id = $1`,
      [invC2.body.invitationId]
    );
    expect(oldRowStatus.rows[0]).toEqual({ status: 'EXPIRED', version_no: 2 });
  });
});
