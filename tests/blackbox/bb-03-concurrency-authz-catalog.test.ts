import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BlackboxHttpClient,
  createBlackboxTestEnv,
  type BlackboxTestEnv
} from './helpers.js';

describe('Black-box Suite 03 — Tương tranh Promise.all, Replay sau thu hồi quyền & Vòng đời Danh mục tham chiếu', () => {
  let env: BlackboxTestEnv;
  let admin: BlackboxHttpClient;
  let tomatoId: string;
  let gConvId: string;
  let kgUnitId: string;
  let gUnitId: string;

  beforeAll(async () => {
    env = await createBlackboxTestEnv('2026-11-20T02:00:00.000Z');
    admin = new BlackboxHttpClient(env.app, '10.0.3.1');
    await admin.loginAsAdmin();

    const unitsRes = await admin.get('/api/v1/admin/catalog/unit?pageSize=50');
    const unitItems = unitsRes.body.items as Array<{ ref: { id: string }; code: string }>;
    gUnitId = unitItems.find((u) => u.code.toLowerCase() === 'g')!.ref.id;
    kgUnitId = unitItems.find((u) => u.code.toLowerCase() === 'kg')!.ref.id;

    const ProbeUser = new BlackboxHttpClient(env.app, '10.0.3.2');
    await ProbeUser.registerAndLogin({
      displayName: 'Probe',
      username: 'probe-cc',
      email: 'probe-cc@example.invalid',
      password: 'Valid#Password2026'
    });
    const foods = await ProbeUser.get('/api/v1/catalog/options?kind=FOOD&pageSize=50');
    tomatoId = (foods.body.items as Array<{ id: string; label: string }>).find((f) =>
      f.label.toLowerCase().includes('cà chua')
    )!.id;
    const convs = await ProbeUser.get('/api/v1/catalog/options?kind=CONVERSION&pageSize=50');
    gConvId = (
      convs.body.items as Array<{ id: string; fromUnitId: string; standardUnitId: string }>
    ).find((c) => c.fromUnitId === gUnitId && c.standardUnitId === gUnitId)!.id;
  });

  afterAll(async () => {
    await env?.close();
  });

  it('BB-CC-01: Tương tranh Promise.all tranh mua cùng 1 dòng (S11), đua cùng Idempotency-Key, và tranh trừ cùng 1 lô (I07)', async () => {
    const leader = new BlackboxHttpClient(env.app, '10.0.3.10');
    const member = new BlackboxHttpClient(env.app, '10.0.3.11');
    await leader.registerAndLogin({
      displayName: 'Trưởng nhóm CC1',
      username: 'cc1-leader',
      email: 'cc1-leader@example.invalid',
      password: 'Valid#Password2026'
    });
    const mInfo = await member.registerAndLogin({
      displayName: 'Thành viên CC1',
      username: 'cc1-member',
      email: 'cc1-member@example.invalid',
      password: 'Valid#Password2026'
    });

    const grp = await leader.post('/api/v1/groups', { name: 'Nhóm Đua Tương Tranh' });
    const groupScopeId = grp.body.groupId as string;
    const inv = await leader.post(`/api/v1/scopes/${groupScopeId}/group/invitations`, {
      recipientIdentifier: mInfo.accountId ? 'cc1-member' : 'cc1-member',
      expectedVersion: grp.body.version
    });
    await member.post(`/api/v1/invitations/${inv.body.invitationId}/response`, {
      decision: 'ACCEPT',
      expectedVersion: inv.body.version
    });

    // 1. Hai thành viên bắn Promise.all S11 mua cùng 1 dòng với cùng expectedVersion
    const listCreated = await leader.post(`/api/v1/scopes/${groupScopeId}/shopping-lists`, {
      name: 'Danh sách đua mua',
      periodType: 'DAY',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      items: [
        {
          foodId: tomatoId,
          enteredName: 'Cà chua tranh mua',
          categoryOverrideId: null,
          quantity: '300',
          conversionId: gConvId
        }
      ]
    });
    const listId = listCreated.body.listId as string;
    const listView = (await leader.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}`)).body;
    const targetItem = listView.items[0];

    const buyPayload = {
      expectedListVersion: listView.version,
      itemId: targetItem.itemId,
      expectedItemVersion: targetItem.version,
      actualQuantity: '300',
      conversionId: gConvId,
      expiryDate: '2026-11-25',
      storageLocation: 'Ngăn mát',
      confirmExcess: false,
      confirmed: true
    };

    const [buy1, buy2] = await Promise.all([
      leader.post(`/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}/purchases`, buyPayload, {
        idempotencyKey: 'race-buy-leader'
      }),
      member.post(`/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}/purchases`, buyPayload, {
        idempotencyKey: 'race-buy-member'
      })
    ]);

    const buyStatuses = [buy1.status, buy2.status].sort((a, b) => a - b);
    expect(buyStatuses).toEqual([201, 409]);

    const lotsAfterRaceBuy = await leader.get(`/api/v1/scopes/${groupScopeId}/lots`);
    expect(lotsAfterRaceBuy.body.total).toBe(1);
    const sharedLotId = lotsAfterRaceBuy.body.items[0].lotId as string;

    // 2. Hai request của CÙNG 1 actor bắn đồng thời cùng Idempotency-Key trên I04 -> không tạo 2 lô, không lỗi 500
    const manualBody = {
      foodId: tomatoId,
      enteredName: 'Cà chua trùng key đồng thời',
      categoryOverrideId: null,
      quantity: '400',
      conversionId: gConvId,
      expiryDate: '2026-11-26',
      storageLocation: 'Ngăn mát',
      confirmExpired: false,
      reasonNote: null
    };
    const [idem1, idem2] = await Promise.all([
      leader.post(`/api/v1/scopes/${groupScopeId}/lots`, manualBody, {
        idempotencyKey: 'same-actor-concurrent-key'
      }),
      leader.post(`/api/v1/scopes/${groupScopeId}/lots`, manualBody, {
        idempotencyKey: 'same-actor-concurrent-key'
      })
    ]);
    expect([200, 201]).toContain(idem1.status);
    expect([200, 201]).toContain(idem2.status);
    expect(idem1.body.changeId).toBe(idem2.body.changeId);

    // 3. Hai thành viên bắn đồng thời Promise.all I07 mỗi người đòi trừ 250g trên sharedLotId chỉ có 300g!
    const lotBeforeUse = (await leader.get(`/api/v1/scopes/${groupScopeId}/lots/${sharedLotId}`)).body;
    const usePayload = {
      allocations: [
        {
          lotId: sharedLotId,
          expectedLotVersion: lotBeforeUse.version,
          quantity: '250'
        }
      ],
      confirmed: true
    };
    const [use1, use2] = await Promise.all([
      leader.post(`/api/v1/scopes/${groupScopeId}/uses`, usePayload, {
        idempotencyKey: 'race-use-leader'
      }),
      member.post(`/api/v1/scopes/${groupScopeId}/uses`, usePayload, {
        idempotencyKey: 'race-use-member'
      })
    ]);
    const useWinners = [use1, use2].filter((r) => r.status === 201);
    const useLosers = [use1, use2].filter((r) => r.status !== 201);
    expect(useWinners).toHaveLength(1);
    expect(useLosers).toHaveLength(1);
    expect([409, 422]).toContain(useLosers[0]!.status);

    const lotAfterRaceUse = (await leader.get(`/api/v1/scopes/${groupScopeId}/lots/${sharedLotId}`)).body;
    expect(Number(lotAfterRaceUse.quantity)).toBeCloseTo(50, 6);
  });

  it('BB-CC-02: Thứ tự Quyền hiện tại -> Idempotency-Key -> Guard mutable: replay sau ẩn list vẫn 200, nhưng replay sau khi mất quyền bị chặn 404 (và đụng key chéo scope trả 409)', async () => {
    const leader = new BlackboxHttpClient(env.app, '10.0.3.20');
    const member = new BlackboxHttpClient(env.app, '10.0.3.21');
    await leader.registerAndLogin({
      displayName: 'Trưởng nhóm CC2',
      username: 'cc2-leader',
      email: 'cc2-leader@example.invalid',
      password: 'Valid#Password2026'
    });
    const mInfo = await member.registerAndLogin({
      displayName: 'Thành viên CC2',
      username: 'cc2-member',
      email: 'cc2-member@example.invalid',
      password: 'Valid#Password2026'
    });

    const grp = await leader.post('/api/v1/groups', { name: 'Nhóm Kiểm Replay Thu Hồi' });
    const groupScopeId = grp.body.groupId as string;
    const inv = await leader.post(`/api/v1/scopes/${groupScopeId}/group/invitations`, {
      recipientIdentifier: 'cc2-member',
      expectedVersion: grp.body.version
    });
    await member.post(`/api/v1/invitations/${inv.body.invitationId}/response`, {
      decision: 'ACCEPT',
      expectedVersion: inv.body.version
    });

    // Member thực hiện S11, I04, I07 và E2 trong nhóm
    const listRes = await member.post(`/api/v1/scopes/${groupScopeId}/shopping-lists`, {
      name: 'Danh sách của nhóm',
      periodType: 'DAY',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      items: [
        {
          foodId: tomatoId,
          enteredName: 'Cà chua nhóm',
          categoryOverrideId: null,
          quantity: '500',
          conversionId: gConvId
        }
      ]
    });
    const listId = listRes.body.listId as string;
    const listView = (await member.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}`)).body;

    const s11Body = {
      expectedListVersion: listView.version,
      itemId: listView.items[0].itemId,
      expectedItemVersion: listView.items[0].version,
      actualQuantity: '200',
      conversionId: gConvId,
      expiryDate: '2026-11-25',
      storageLocation: 'Ngăn mát',
      confirmExcess: false,
      confirmed: true
    };
    const s11First = await member.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}/purchases`,
      s11Body,
      { idempotencyKey: 'cc2-key-s11' }
    );
    expect(s11First.status).toBe(201);

    // Ẩn danh sách (S05), sau đó member (còn quyền) replay lại cc2-key-s11 -> PHẢI trả 200 + Idempotency-Replayed: true (key kiểm trước guard hidden/version!)
    const listBeforeHide = (await leader.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}`)).body;
    const hideRes = await leader.post(`/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}/hide`, {
      expectedListVersion: listBeforeHide.version,
      confirmed: true
    });
    expect(hideRes.status).toBe(200);

    const s11ReplayWhileMember = await member.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}/purchases`,
      s11Body,
      { idempotencyKey: 'cc2-key-s11' }
    );
    expect(s11ReplayWhileMember.status).toBe(200);
    expect(s11ReplayWhileMember.headers['idempotency-replayed']).toBe('true');
    expect(s11ReplayWhileMember.body.changeId).toBe(s11First.body.changeId);

    // Member gọi I04 và I07 trong nhóm
    const i04Body = {
      foodId: tomatoId,
      enteredName: 'Cà chua tay nhóm',
      categoryOverrideId: null,
      quantity: '300',
      conversionId: gConvId,
      expiryDate: '2026-11-25',
      storageLocation: 'Ngăn mát',
      confirmExpired: false,
      reasonNote: null
    };
    const i04First = await member.post(`/api/v1/scopes/${groupScopeId}/lots`, i04Body, {
      idempotencyKey: 'cc2-key-i04'
    });
    expect(i04First.status).toBe(201);
    const memberLotId = i04First.body.lines[0].lotId as string;

    const i07Body = {
      allocations: [{ lotId: memberLotId, expectedLotVersion: 1, quantity: '100' }],
      confirmed: true
    };
    const i07First = await member.post(`/api/v1/scopes/${groupScopeId}/uses`, i07Body, {
      idempotencyKey: 'cc2-key-i07'
    });
    expect(i07First.status).toBe(201);

    // Member tạo kế hoạch + chạy E2 trong nhóm
    const recipes = await member.get(`/api/v1/scopes/${groupScopeId}/recipes`);
    const planRes = await member.post(`/api/v1/scopes/${groupScopeId}/meal-plans`, {
      planType: 'DAY',
      startDate: '2026-11-22',
      endDate: '2026-11-22',
      slots: [
        {
          mealDate: '2026-11-22',
          mealType: 'DINNER',
          dishes: [
            {
              recipeVersionId: recipes.body.items[0].recipeVersionId,
              candidateId: null,
              servings: '6'
            }
          ]
        }
      ]
    });
    const planId = planRes.body.planId as string;
    const e1Preview = await member.post(
      `/api/v1/scopes/${groupScopeId}/meal-plans/${planId}/missing-preview`,
      {
        mode: 'NEW',
        newList: {
          name: 'Danh sách sinh từ kế hoạch',
          periodType: 'DAY',
          startDate: '2026-11-22',
          endDate: '2026-11-22'
        }
      }
    );
    expect(e1Preview.status).toBe(200);
    const e2Body = {
      target: e1Preview.body.target,
      snapshot: e1Preview.body.snapshot,
      previewFingerprint: e1Preview.body.previewFingerprint,
      confirmed: true
    };
    const e2First = await member.post(
      `/api/v1/scopes/${groupScopeId}/meal-plans/${planId}/missing-generations`,
      e2Body,
      { idempotencyKey: 'cc2-key-e2' }
    );
    expect([200, 201]).toContain(e2First.status);

    // NAY TRƯỞNG NHÓM LOẠI MEMBER KHỎI NHÓM (A16)!
    const grpNow = (await leader.get(`/api/v1/scopes/${groupScopeId}/group`)).body;
    const removeRes = await leader.delete(
      `/api/v1/scopes/${groupScopeId}/group/members/${mInfo.accountId}?expectedVersion=${grpNow.version}`
    );
    expect(removeRes.status).toBe(200);

    // Member đã bị loại thử replay lại CẢ 4 khóa Idempotency-Key cũ (S11, I04, I07, E2) -> BẮT BUỘC trả 404 hết (tuyệt đối không trả 200!)
    const s11AfterRevoke = await member.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${listId}/purchases`,
      s11Body,
      { idempotencyKey: 'cc2-key-s11' }
    );
    expect(s11AfterRevoke.status).toBe(404);

    const i04AfterRevoke = await member.post(`/api/v1/scopes/${groupScopeId}/lots`, i04Body, {
      idempotencyKey: 'cc2-key-i04'
    });
    expect(i04AfterRevoke.status).toBe(404);

    const i07AfterRevoke = await member.post(`/api/v1/scopes/${groupScopeId}/uses`, i07Body, {
      idempotencyKey: 'cc2-key-i07'
    });
    expect(i07AfterRevoke.status).toBe(404);

    const e2AfterRevoke = await member.post(
      `/api/v1/scopes/${groupScopeId}/meal-plans/${planId}/missing-generations`,
      e2Body,
      { idempotencyKey: 'cc2-key-e2' }
    );
    expect(e2AfterRevoke.status).toBe(404);

    // Member dùng lại chính khóa 'cc2-key-i04' sang scope cá nhân của mình -> 409 IDEMPOTENCY_MISMATCH (vì UQ(actor_id, key) nhưng khác scopeId trong hash!)
    const crossScopeKey = await member.post(`/api/v1/scopes/${mInfo.personalScopeId}/lots`, i04Body, {
      idempotencyKey: 'cc2-key-i04'
    });
    expect(crossScopeKey.status).toBe(409);
    expect(crossScopeKey.body.code).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('BB-CC-03: Chuyển trưởng nhóm trước khi rời (A18 -> A17), đóng nhóm thành viên cuối, và tách biệt Khóa A23 vs Vô hiệu hóa A29/A25', async () => {
    const u1 = new BlackboxHttpClient(env.app, '10.0.3.30');
    const u2 = new BlackboxHttpClient(env.app, '10.0.3.31');
    await u1.registerAndLogin({
      displayName: 'Trưởng nhóm U1',
      username: 'cc3-u1',
      email: 'cc3-u1@example.invalid',
      password: 'Valid#Password2026'
    });
    const u2Info = await u2.registerAndLogin({
      displayName: 'Thành viên U2',
      username: 'cc3-u2',
      email: 'cc3-u2@example.invalid',
      password: 'Valid#Password2026'
    });

    const grp = await u1.post('/api/v1/groups', { name: 'Nhóm Kế Nhiệm' });
    const groupId = grp.body.groupId as string;
    const inv = await u1.post(`/api/v1/scopes/${groupId}/group/invitations`, {
      recipientIdentifier: 'cc3-u2',
      expectedVersion: grp.body.version
    });
    await u2.post(`/api/v1/invitations/${inv.body.invitationId}/response`, {
      decision: 'ACCEPT',
      expectedVersion: inv.body.version
    });

    // 1. U1 là trưởng nhóm khi còn U2 -> thử rời nhóm A17 phải bị 422 LEADER_TRANSFER_REQUIRED (kể cả khi gửi confirmDeactivateGroup: true)
    const gState1 = (await u1.get(`/api/v1/scopes/${groupId}/group`)).body;
    const leavePremature = await u1.post(`/api/v1/scopes/${groupId}/group/leave`, {
      expectedVersion: gState1.version,
      confirmDeactivateGroup: true
    });
    expect(leavePremature.status).toBe(422);
    expect(leavePremature.body.code).toBe('LEADER_TRANSFER_REQUIRED');

    // 2. Admin khóa tài khoản U1 (A23) -> phiên U1 mất hiệu lực tức thì (401), NHƯNG không mất quyền trưởng nhóm khi mở khóa lại (A24)!
    const accU1 = (await admin.get(`/api/v1/admin/accounts/${u1.accountId}`)).body;
    const lockU1 = await admin.post(`/api/v1/admin/accounts/${u1.accountId}/lock`, {
      expectedVersion: accU1.version,
      reason: 'Tạm khóa xác minh bảo mật'
    });
    expect(lockU1.status).toBe(200);
    expect(lockU1.body.status).toBe('LOCKED');

    const u1AfterLock = await u1.get('/api/v1/auth/session');
    expect(u1AfterLock.status).toBe(401);

    const unlockU1 = await admin.post(`/api/v1/admin/accounts/${u1.accountId}/unlock`, {
      expectedVersion: lockU1.body.version
    });
    expect(unlockU1.status).toBe(200);
    expect(unlockU1.body.status).toBe('ACTIVE');

    const reloginU1 = await u1.post('/api/v1/auth/login', {
      identifier: 'cc3-u1',
      password: 'Valid#Password2026'
    });
    expect(reloginU1.status).toBe(200);
    const gCheckLeader = await u1.get(`/api/v1/scopes/${groupId}/group`);
    expect(gCheckLeader.status).toBe(200);
    expect(gCheckLeader.body.currentUserIsLeader).toBe(true);

    // 3. U1 chuyển quyền trưởng cho U2 (A18) rồi rời nhóm (A17)
    const transferRes = await u1.post(`/api/v1/scopes/${groupId}/group/transfer-leader`, {
      expectedVersion: gCheckLeader.body.version,
      successorAccountId: u2Info.accountId,
      confirmed: true
    });
    expect(transferRes.status).toBe(200);
    expect(transferRes.body.leaderAccountId).toBe(u2Info.accountId);

    const leaveU1 = await u1.post(`/api/v1/scopes/${groupId}/group/leave`, {
      expectedVersion: transferRes.body.version,
      confirmDeactivateGroup: false
    });
    expect(leaveU1.status).toBe(200);
    expect(leaveU1.body.memberStatus).toBe('LEFT');

    // 4. U2 giờ là trưởng nhóm duy nhất: thử rời mà chưa xác nhận đóng nhóm -> 422 CONFIRM_GROUP_CLOSE
    const gState2 = (await u2.get(`/api/v1/scopes/${groupId}/group`)).body;
    const closeNoConfirm = await u2.post(`/api/v1/scopes/${groupId}/group/leave`, {
      expectedVersion: gState2.version,
      confirmDeactivateGroup: false
    });
    expect(closeNoConfirm.status).toBe(422);
    expect(closeNoConfirm.body.code).toBe('CONFIRM_GROUP_CLOSE');

    // Tạo nhóm thứ 2 cho U2 làm trưởng cùng U1 để kiểm tra A29 + A25 vô hiệu hóa U2 (kèm 409 IMPACT_CHANGED khi tác động đổi!)
    const grp2 = await u2.post('/api/v1/groups', { name: 'Nhóm Kiểm Deactivate' });
    const groupId2 = grp2.body.groupId as string;

    // Admin xem trước A29 khi nhóm chỉ có mình U2 -> action = DEACTIVATE_GROUP
    const previewBeforeInvite = await admin.get(
      `/api/v1/admin/accounts/${u2Info.accountId}/deactivation-preview`
    );
    expect(previewBeforeInvite.status).toBe(200);
    const staleFingerprint = previewBeforeInvite.body.impactFingerprint as string;

    // U2 mời U1 vào grp2 và U1 chấp nhận -> tác động nhóm đổi thành TRANSFER_LEADER sang U1!
    const inv2 = await u2.post(`/api/v1/scopes/${groupId2}/group/invitations`, {
      recipientIdentifier: 'cc3-u1',
      expectedVersion: grp2.body.version
    });
    await u1.post(`/api/v1/invitations/${inv2.body.invitationId}/response`, {
      decision: 'ACCEPT',
      expectedVersion: inv2.body.version
    });

    // Admin gửi A25 với fingerprint cũ -> 409 IMPACT_CHANGED!
    const accU2 = (await admin.get(`/api/v1/admin/accounts/${u2Info.accountId}`)).body;
    const deactivateStale = await admin.post(
      `/api/v1/admin/accounts/${u2Info.accountId}/deactivate`,
      {
        expectedVersion: accU2.version,
        reason: 'Người dùng yêu cầu đóng tài khoản',
        confirmGroupImpact: true,
        impactFingerprint: staleFingerprint
      }
    );
    expect(deactivateStale.status).toBe(409);
    expect(deactivateStale.body.code).toBe('IMPACT_CHANGED');

    // Admin gọi lại A29 mới rồi A25 -> 200 DEACTIVATED, grp1 bị đóng INACTIVE, grp2 chuyển trưởng sang U1, và A24 không thể mở lại DEACTIVATED (409)!
    const freshPreview = await admin.get(
      `/api/v1/admin/accounts/${u2Info.accountId}/deactivation-preview`
    );
    expect(freshPreview.status).toBe(200);
    const deactivateOk = await admin.post(
      `/api/v1/admin/accounts/${u2Info.accountId}/deactivate`,
      {
        expectedVersion: accU2.version,
        reason: 'Người dùng yêu cầu đóng tài khoản',
        confirmGroupImpact: true,
        impactFingerprint: freshPreview.body.impactFingerprint
      }
    );
    expect(deactivateOk.status).toBe(200);
    expect(deactivateOk.body.status).toBe('DEACTIVATED');

    const grp2AfterDeactivate = await u1.get(`/api/v1/scopes/${groupId2}/group`);
    expect(grp2AfterDeactivate.status).toBe(200);
    expect(grp2AfterDeactivate.body.currentUserIsLeader).toBe(true);

    const tryUnlockDeactivated = await admin.post(
      `/api/v1/admin/accounts/${u2Info.accountId}/unlock`,
      { expectedVersion: deactivateOk.body.version }
    );
    expect(tryUnlockDeactivated.status).toBe(409);
  });

  it('BB-CC-04: Danh mục & công thức đang được tham chiếu (409 REFERENCED -> ngừng dùng giữ nguyên lịch sử revision) + tách biệt quyền ADMIN/USER & rate-limit', async () => {
    const houseUser = new BlackboxHttpClient(env.app, '10.0.3.40');
    const hInfo = await houseUser.registerAndLogin({
      displayName: 'Nội trợ Lịch Sử',
      username: 'cc4-history',
      email: 'cc4-history@example.invalid',
      password: 'Valid#Password2026'
    });
    const hScope = hInfo.personalScopeId;

    // 1. Admin tạo đơn vị đếm mới "Hộp" + conversion đồng nhất + thực phẩm mới + công thức mới, và 1 đơn vị chưa ai dùng để test xóa vật lý 204
    const unusedUnit = await admin.post('/api/v1/admin/catalog/unit', {
      code: 'TEMP_UNIT_DEL',
      name: 'Đơn vị nháp',
      dimensionCode: 'COUNT_PACK'
    });
    expect(unusedUnit.status).toBe(201);
    const delUnused = await admin.delete(
      `/api/v1/admin/catalog/unit/${unusedUnit.body.ref.id}?expectedVersion=${unusedUnit.body.version}`
    );
    expect(delUnused.status).toBe(204);

    // Tạo đơn vị khối lượng "Lạng" (1 lạng = 100 g ban đầu) để kiểm chứng đổi tỷ lệ revision lịch sử!
    const langUnit = await admin.post('/api/v1/admin/catalog/unit', {
      code: 'LANG_BB',
      name: 'Lạng',
      dimensionCode: 'MASS'
    });
    expect(langUnit.status).toBe(201);
    const langUnitId = langUnit.body.ref.id as string;

    const langToG = await admin.post('/api/v1/admin/catalog/conversion', {
      fromUnitId: langUnitId,
      toUnitId: gUnitId,
      factor: '100'
    });
    expect(langToG.status).toBe(201);
    const langConvRev1Id = langToG.body.ref.id as string;

    // Cấm tạo quy đổi chéo đại lượng (Lạng MASS -> đơn vị đếm hoặc ngược lại) -> 422 DIMENSION_MISMATCH
    const unitsAll = await admin.get('/api/v1/admin/catalog/unit?pageSize=50');
    const packUnit = (
      unitsAll.body.items as Array<{ ref: { id: string }; dimensionCode: string }>
    ).find((u) => u.dimensionCode === 'COUNT_PACK')!;
    const crossDimRes = await admin.post('/api/v1/admin/catalog/conversion/preview', {
      fromUnitId: packUnit.ref.id,
      toUnitId: kgUnitId,
      factor: '0.5'
    });
    expect(crossDimRes.status).toBe(422);
    expect(crossDimRes.body.code).toBe('DIMENSION_MISMATCH');

    const catsRes = await admin.get('/api/v1/admin/catalog/category?pageSize=10');
    const beefFood = await admin.post('/api/v1/admin/catalog/food', {
      code: 'BEEF_TENDER_BB',
      name: 'Thịt bò thăn nội',
      categoryId: catsRes.body.items[0].ref.id,
      storageGuide: 'Ngăn đông -18 độ C',
      safetyReviewed: true
    });
    expect(beefFood.status).toBe(201);
    const beefFoodId = beefFood.body.ref.id as string;

    const beefRecipe = await admin.post('/api/v1/admin/recipes', {
      title: 'Bò lúc lắc tiêu xanh',
      baseServings: '2',
      ingredients: [{ foodId: beefFoodId, quantity: '3', conversionId: langConvRev1Id }],
      steps: [{ stepNo: 1, instruction: 'Áp chảo lửa lớn 2 phút.' }],
      ruleTags: []
    });
    expect(beefRecipe.status).toBe(201);
    const beefRecipeId = beefRecipe.body.recipeId as string;
    const beefRev1Id = beefRecipe.body.currentRevisionId as string;

    // 2. User mua 5 lạng thịt bò (= 500g theo rev1 factor=100) và lập kế hoạch dùng beefRev1Id
    const listRes = await houseUser.post(`/api/v1/scopes/${hScope}/shopping-lists`, {
      name: 'Mua bò lúc lắc',
      periodType: 'DAY',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      items: [
        {
          foodId: beefFoodId,
          enteredName: 'Thịt bò thăn',
          categoryOverrideId: null,
          quantity: '5',
          conversionId: langConvRev1Id
        }
      ]
    });
    const listView = (await houseUser.get(`/api/v1/scopes/${hScope}/shopping-lists/${listRes.body.listId}`)).body;
    const buyBeef = await houseUser.post(
      `/api/v1/scopes/${hScope}/shopping-lists/${listRes.body.listId}/purchases`,
      {
        expectedListVersion: listView.version,
        itemId: listView.items[0].itemId,
        expectedItemVersion: listView.items[0].version,
        actualQuantity: '5',
        conversionId: langConvRev1Id,
        expiryDate: '2026-11-25',
        storageLocation: 'Ngăn đông',
        confirmExcess: false,
        confirmed: true
      },
      { idempotencyKey: 'bb-cc4-buy-beef-5lang' }
    );
    expect(buyBeef.status).toBe(201);

    const planBeef = await houseUser.post(`/api/v1/scopes/${hScope}/meal-plans`, {
      planType: 'DAY',
      startDate: '2026-11-21',
      endDate: '2026-11-21',
      slots: [
        {
          mealDate: '2026-11-21',
          mealType: 'DINNER',
          dishes: [{ recipeVersionId: beefRev1Id, candidateId: null, servings: '2' }]
        }
      ]
    });
    expect(planBeef.status).toBe(201);

    // 3. Admin thử xóa vật lý thực phẩm, conversion và công thức đang tham chiếu -> BẮT BUỘC 409 REFERENCED!
    const beefDetail = (await admin.get(`/api/v1/admin/catalog/food/${beefFoodId}`)).body;
    const delBeef = await admin.delete(
      `/api/v1/admin/catalog/food/${beefFoodId}?expectedVersion=${beefDetail.version}`
    );
    expect(delBeef.status).toBe(409);
    expect(delBeef.body.code).toBe('REFERENCED');

    const recipeDetail = (await admin.get(`/api/v1/admin/recipes/${beefRecipeId}`)).body;
    const delRecipe = await admin.delete(
      `/api/v1/admin/recipes/${beefRecipeId}?expectedVersion=${recipeDetail.version}`
    );
    expect(delRecipe.status).toBe(409);
    expect(delRecipe.body.code).toBe('REFERENCED');

    // 4. Admin đổi hệ số quy đổi Lạng -> g từ 100 sang 37.5 (tạo revision 2) VÀ ngừng dùng thực phẩm + công thức (C06, C13)
    const convDetail = (await admin.get(`/api/v1/admin/catalog/conversion/${langConvRev1Id}`)).body;
    const updateConv = await admin.put(`/api/v1/admin/catalog/conversion/${langConvRev1Id}`, {
      factor: '37.5',
      expectedVersion: convDetail.version
    });
    expect(updateConv.status).toBe(200);
    expect(updateConv.body.revisionNo).toBeGreaterThan(convDetail.revisionNo);

    const deactBeef = await admin.post(`/api/v1/admin/catalog/food/${beefFoodId}/deactivate`, {
      expectedVersion: beefDetail.version,
      reason: 'Ngừng kinh doanh mã thịt bò cũ'
    });
    expect(deactBeef.status).toBe(200);
    expect(deactBeef.body.status).toBe('INACTIVE');

    const deactRecipe = await admin.post(`/api/v1/admin/recipes/${beefRecipeId}/deactivate`, {
      expectedVersion: recipeDetail.version,
      reason: 'Ngừng công thức cũ'
    });
    expect(deactRecipe.status).toBe(200);
    expect(deactRecipe.body.status).toBe('INACTIVE');

    // 5. Kiểm chứng: Dùng mới bị chặn (I04 với beefFoodId INACTIVE -> 422; R2 getRecipe với recipe INACTIVE -> 404)
    const newLotWithInactiveFood = await houseUser.post(
      `/api/v1/scopes/${hScope}/lots`,
      {
        foodId: beefFoodId,
        enteredName: 'Bò ngừng dùng',
        categoryOverrideId: null,
        quantity: '200',
        conversionId: gConvId,
        expiryDate: '2026-11-25',
        storageLocation: 'Ngăn đông',
        confirmExpired: false,
        reasonNote: null
      },
      { idempotencyKey: 'bb-cc4-inactive-food' }
    );
    expect(newLotWithInactiveFood.status).toBe(422);

    const getInactiveRecipeR2 = await houseUser.get(`/api/v1/scopes/${hScope}/recipes/${beefRecipeId}`);
    expect(getInactiveRecipeR2.status).toBe(404);

    // NHƯNG lịch sử kế hoạch D3/D6 và báo cáo F1 VẪN đọc nguyên vẹn theo đúng hệ số revision 1 (5 lạng * 100 = 500g, công thức 3 lạng * 100 = 300g, KHÔNG bị biến thành 5 * 37.5 = 187.5g)!
    const historicPlan = await houseUser.get(
      `/api/v1/scopes/${hScope}/meal-plans/${planBeef.body.planId}`
    );
    expect(historicPlan.status).toBe(200);
    expect(historicPlan.body.slots[0].dishes[0].usableForNew).toBe(false);

    const historicReqs = await houseUser.get(
      `/api/v1/scopes/${hScope}/meal-plans/${planBeef.body.planId}/requirements`
    );
    expect(historicReqs.status).toBe(200);
    expect(Number(historicReqs.body.lines[0].requiredQuantity)).toBeCloseTo(300, 6);
    expect(Number(historicReqs.body.lines[0].allocatedQuantity)).toBeCloseTo(300, 6);
    expect(Number(historicReqs.body.lines[0].missingQuantity)).toBe(0);

    const historicReport = await houseUser.get(
      `/api/v1/scopes/${hScope}/reports/food?fromDate=2026-11-01&toDate=2026-11-30`
    );
    expect(historicReport.status).toBe(200);
    const beefPurchaseBucket = (
      historicReport.body.purchases as Array<{ foodId: string; quantity: string }>
    ).find((p) => p.foodId === beefFoodId)!;
    expect(Number(beefPurchaseBucket.quantity)).toBeCloseTo(500, 6);

    // 6. Tách biệt tuyệt đối quyền ADMIN <-> USER:
    // ADMIN gọi kho/danh sách/kế hoạch/báo cáo của USER -> 404 (hoặc 403 trên /me/profile)
    expect((await admin.get(`/api/v1/scopes/${hScope}/lots`)).status).toBe(404);
    expect((await admin.get(`/api/v1/scopes/${hScope}/shopping-lists`)).status).toBe(404);
    expect((await admin.get(`/api/v1/scopes/${hScope}/meal-plans`)).status).toBe(404);
    expect(
      (await admin.get(`/api/v1/scopes/${hScope}/reports/food?fromDate=2026-11-01&toDate=2026-11-30`))
        .status
    ).toBe(404);
    expect([403, 404]).toContain((await admin.get('/api/v1/me/profile')).status);

    // USER gọi bất kỳ route /api/v1/admin/* -> 403 FORBIDDEN
    expect((await houseUser.get('/api/v1/admin/accounts')).status).toBe(403);
    expect((await houseUser.get('/api/v1/admin/catalog/food')).status).toBe(403);
    expect((await houseUser.get('/api/v1/admin/moderation-cases')).status).toBe(403);
    expect(
      (
        await houseUser.get(
          '/api/v1/admin/monitoring/dashboard?from=2026-11-20T00:00:00Z&to=2026-11-21T00:00:00Z'
        )
      ).status
    ).toBe(403);

    // 7. Rate-limit đăng nhập (5 lần sai -> lần 6 trả 429 + Retry-After) & AI R3 (10 lần/60s -> lần 11 trả 429 + Retry-After)
    const bruteClient = new BlackboxHttpClient(env.app, '10.0.3.99');
    for (let i = 1; i <= 5; i++) {
      const failLogin = await bruteClient.post('/api/v1/auth/login', {
        identifier: 'cc4-history',
        password: `WrongPass#${i}`
      });
      expect(failLogin.status).toBe(401);
      expect(failLogin.body.code).toBe('INVALID_CREDENTIALS');
    }
    const sixthLogin = await bruteClient.post('/api/v1/auth/login', {
      identifier: 'cc4-history',
      password: 'WrongPass#6'
    });
    expect(sixthLogin.status).toBe(429);
    expect(sixthLogin.body.code).toBe('RATE_LIMITED');
    expect(Number(sixthLogin.headers['retry-after'])).toBeGreaterThan(0);

    // Chuẩn bị xác nhận hồ sơ cho houseUser rồi gọi R3 11 lần liên tiếp
    const hProf = (await houseUser.get('/api/v1/me/profile')).body;
    await houseUser.put('/api/v1/me/profile', {
      expectedVersion: hProf.version,
      displayName: 'Nội trợ Lịch Sử',
      constraints: [],
      confirmConstraints: true
    });
    for (let i = 1; i <= 10; i++) {
      const r3Res = await houseUser.post(`/api/v1/scopes/${hScope}/recipes/suggestions`, {
        dinerIds: [hInfo.accountId],
        servings: '2',
        cookDate: '2026-11-20',
        prioritizeExpiry: false
      });
      expect(r3Res.status).toBe(200);
    }
    const r3Eleventh = await houseUser.post(`/api/v1/scopes/${hScope}/recipes/suggestions`, {
      dinerIds: [hInfo.accountId],
      servings: '2',
      cookDate: '2026-11-20',
      prioritizeExpiry: false
    });
    expect(r3Eleventh.status).toBe(429);
    expect(r3Eleventh.body.code).toBe('RATE_LIMITED');
    expect(Number(r3Eleventh.headers['retry-after'])).toBeGreaterThan(0);
  });
});
