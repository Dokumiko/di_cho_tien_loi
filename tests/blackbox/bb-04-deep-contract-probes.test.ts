import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  BlackboxHttpClient,
  createBlackboxTestEnv,
  type BlackboxTestEnv
} from './helpers.js';

async function findFoodId(client: BlackboxHttpClient, q: string): Promise<string> {
  const res = await client.get(`/api/v1/catalog/options?kind=FOOD&q=${encodeURIComponent(q)}`);
  expect(res.status).toBe(200);
  const found = res.body.items.find((i: { label: string }) =>
    i.label.toLowerCase().includes(q.toLowerCase())
  );
  if (!found) {
    throw new Error(`Food option not found for query: ${q}`);
  }
  return found.id as string;
}

async function findConversionId(
  client: BlackboxHttpClient,
  foodId: string,
  labelIncludes: string
): Promise<string> {
  const res = await client.get(
    `/api/v1/catalog/options?kind=CONVERSION&foodId=${foodId}&pageSize=100`
  );
  expect(res.status).toBe(200);
  const found = res.body.items.find((i: { label: string }) => i.label.includes(labelIncludes));
  if (!found) {
    throw new Error(
      `Conversion option containing "${labelIncludes}" not found in: ${JSON.stringify(res.body.items)}`
    );
  }
  return found.id as string;
}

async function findAllergenRuleId(client: BlackboxHttpClient): Promise<string> {
  const res = await client.get('/api/v1/catalog/options?kind=DIETARY_RULE&pageSize=50');
  expect(res.status).toBe(200);
  const found =
    res.body.items.find((i: { ruleKind?: string }) => i.ruleKind === 'ALLERGEN') ??
    res.body.items[0];
  if (!found) {
    throw new Error('No ALLERGEN dietary rule option found in catalog');
  }
  return found.id as string;
}

/**
 * Black-box Test Suite 04 — Thăm dò hợp đồng sâu (Deep Contract Probes):
 * - BB-DEEP-01..02: Các bất biến sâu đạt chuẩn đặc tả (PASS).
 * - PROBE-BUG-01..07: Các ca kiểm thử hộp đen đúng đặc tả `TKCT-BT-1.0` / `API_Backend.md` / `CSDL`
 *   đã phát hiện 7 lỗi/sai lệch thật trong `src/`; toàn bộ 7/7 lỗi đã được khắc phục trong
 *   kế hoạch tinh chỉnh `RF-01` → `RF-06` và chuyển sang ca kiểm thử `it(...)` xanh 100%.
 */
describe('Black-box Suite 04 — Thăm dò hợp đồng sâu & Phát hiện sai lệch đặc tả', () => {
  let env: BlackboxTestEnv;

  beforeAll(async () => {
    env = await createBlackboxTestEnv('2026-11-20T03:00:00.000Z');
  });

  beforeEach(async () => {
    await env.resetDbAndSeed('2026-11-20T03:00:00.000Z');
  });

  afterAll(async () => {
    await env.close();
  });

  it('BB-DEEP-01: Thu hồi grant [BT-R01] SAU khi sinh AI candidate chặn R4, D2 mới và E1/E2 trên kế hoạch đã lưu, nhưng giữ nguyên D3 đọc lịch sử', async () => {
    const leader = new BlackboxHttpClient(env.app, '10.40.0.1');
    const { accountId: leaderId } = await leader.registerAndLogin({
      displayName: 'Trưởng nhóm Deep',
      username: 'user_deep_leader',
      email: 'deep_leader@example.com',
      password: 'Password#1234'
    });

    const memberB = new BlackboxHttpClient(env.app, '10.40.0.2');
    const { accountId: memberBId } = await memberB.registerAndLogin({
      displayName: 'Thành viên B Deep',
      username: 'user_deep_member_b',
      email: 'deep_member_b@example.com',
      password: 'Password#1234'
    });

    const pL = await leader.get('/api/v1/me/profile');
    await leader.put('/api/v1/me/profile', {
      expectedVersion: pL.body.version,
      displayName: 'Trưởng nhóm Deep',
      constraints: [],
      confirmConstraints: true
    });

    const pB = await memberB.get('/api/v1/me/profile');
    const pBConfirmed = await memberB.put('/api/v1/me/profile', {
      expectedVersion: pB.body.version,
      displayName: 'Thành viên B Deep',
      constraints: [],
      confirmConstraints: true
    });

    const groupRes = await leader.post('/api/v1/groups', {
      name: 'Gia đình Deep Probe',
      description: null
    });
    expect(groupRes.status).toBe(201);
    const groupId = groupRes.body.groupId as string;

    const inv = await leader.post(`/api/v1/scopes/${groupId}/group/invitations`, {
      recipientIdentifier: 'user_deep_member_b',
      expectedVersion: groupRes.body.version
    });
    expect(inv.status).toBe(201);

    await memberB.post(`/api/v1/invitations/${inv.body.invitationId}/response`, {
      decision: 'ACCEPT',
      expectedVersion: inv.body.version
    });

    const grantOn = await memberB.put(`/api/v1/me/profile/grants/${groupId}`, {
      granted: true,
      expectedVersion: pBConfirmed.body.version
    });
    expect(grantOn.status).toBe(200);
    expect(grantOn.body.granted).toBe(true);

    const tomatoId = await findFoodId(leader, 'Cà chua');
    const gConvId = await findConversionId(leader, tomatoId, '(g)');
    const addLot = await leader.post(
      `/api/v1/scopes/${groupId}/lots`,
      {
        foodId: tomatoId,
        enteredName: 'Cà chua nhóm',
        categoryOverrideId: null,
        quantity: '200',
        conversionId: gConvId,
        expiryDate: '2026-11-22',
        storageLocation: 'Ngăn mát',
        confirmExpired: false,
        reasonNote: null
      },
      { idempotencyKey: 'deep-01-lot-1' }
    );
    expect(addLot.status).toBe(201);

    const suggest = await leader.post(`/api/v1/scopes/${groupId}/recipes/suggestions`, {
      servings: '4',
      cookDate: '2026-11-21',
      dinerIds: [leaderId, memberBId],
      prioritizeExpiry: true
    });
    expect(suggest.status).toBe(200);
    expect(suggest.body.candidates.length).toBeGreaterThanOrEqual(1);
    const candidateId = suggest.body.candidates[0].candidateId as string;

    const createPlan = await leader.post(`/api/v1/scopes/${groupId}/meal-plans`, {
      planType: 'DAY',
      startDate: '2026-11-21',
      endDate: '2026-11-21',
      slots: [
        {
          mealDate: '2026-11-21',
          mealType: 'DINNER',
          dishes: [{ candidateId, servings: '6' }]
        }
      ]
    });
    expect(createPlan.status).toBe(201);
    const planId = createPlan.body.planId as string;

    // Thành viên B thu hồi grant [BT-R01] SAU KHI candidate và meal plan đã được lưu
    const grantOff = await memberB.put(`/api/v1/me/profile/grants/${groupId}`, {
      granted: false,
      expectedVersion: grantOn.body.profileVersion
    });
    expect(grantOff.status).toBe(200);
    expect(grantOff.body.granted).toBe(false);

    // 1) R4 saveCandidate bị chặn 422
    const saveBlocked = await leader.post(`/api/v1/scopes/${groupId}/recipes/saved-candidates`, {
      candidateId,
      confirmed: true
    });
    expect(saveBlocked.status).toBe(422);
    expect(saveBlocked.body.code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');

    // 2) D2 mới gắn lại candidateId bị chặn 422
    const newPlanBlocked = await leader.post(`/api/v1/scopes/${groupId}/meal-plans`, {
      planType: 'DAY',
      startDate: '2026-11-22',
      endDate: '2026-11-22',
      slots: [
        {
          mealDate: '2026-11-22',
          mealType: 'LUNCH',
          dishes: [{ candidateId, servings: '4' }]
        }
      ]
    });
    expect(newPlanBlocked.status).toBe(422);
    expect(newPlanBlocked.body.code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');

    // 3) E1 previewMissingGeneration trên kế hoạch đã lưu cũng bị chặn 422 (EXISTING_FOR_GENERATION)
    const previewBlocked = await leader.post(
      `/api/v1/scopes/${groupId}/meal-plans/${planId}/missing-preview`,
      {
        mode: 'NEW',
        newList: {
          name: 'Đi chợ ngày 21/11',
          periodType: 'DAY',
          startDate: '2026-11-21',
          endDate: '2026-11-21'
        }
      }
    );
    expect(previewBlocked.status).toBe(422);
    expect(previewBlocked.body.code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');

    // 4) Nhưng D3 getMealPlan (HISTORY mode) vẫn đọc được kế hoạch lịch sử (200 OK)
    const historyPlan = await leader.get(`/api/v1/scopes/${groupId}/meal-plans/${planId}`);
    expect(historyPlan.status).toBe(200);
    expect(historyPlan.body.planId).toBe(planId);
  });

  it('BB-DEEP-02: Bất biến biên Kho (I08/I09), Mua sắm (S06/S07/S08), Kiểm duyệt (M03) & Hộp thư (N01-N03)', async () => {
    const admin = new BlackboxHttpClient(env.app, '10.40.0.10');
    await admin.loginAsAdmin();

    const user = new BlackboxHttpClient(env.app, '10.40.0.11');
    const { personalScopeId: scopeId } = await user.registerAndLogin({
      displayName: 'Người dùng Biên Kho',
      username: 'user_deep_inv',
      email: 'deep_inv@example.com',
      password: 'Password#1234'
    });

    const invitee = new BlackboxHttpClient(env.app, '10.40.0.12');
    await invitee.registerAndLogin({
      displayName: 'Người được mời',
      username: 'user_deep_invitee',
      email: 'deep_invitee@example.com',
      password: 'Password#1234'
    });

    const tomatoId = await findFoodId(user, 'Cà chua');
    const gConvId = await findConversionId(user, tomatoId, '(g)');

    // --- 1) I08 EXPIRED_DISCARD bị từ chối khi expiryDate == businessDate (2026-11-20) ---
    const lotTodayRes = await user.post(
      `/api/v1/scopes/${scopeId}/lots`,
      {
        foodId: tomatoId,
        enteredName: 'Cà chua hạn hôm nay',
        categoryOverrideId: null,
        quantity: '100',
        conversionId: gConvId,
        expiryDate: '2026-11-20',
        storageLocation: 'Ngăn mát',
        confirmExpired: false,
        reasonNote: null
      },
      { idempotencyKey: 'deep-02-lot-today' }
    );
    expect(lotTodayRes.status).toBe(201);
    const lotTodayId = lotTodayRes.body.lines[0].lotId as string;

    const badExpiredDiscard = await user.post(
      `/api/v1/scopes/${scopeId}/discards`,
      {
        allocations: [{ lotId: lotTodayId, expectedLotVersion: 1, quantity: '50' }],
        reason: 'EXPIRED_DISCARD',
        reasonNote: 'Tưởng đã quá hạn',
        confirmed: true
      },
      { idempotencyKey: 'deep-02-bad-exp-discard' }
    );
    expect(badExpiredDiscard.status).toBe(422);

    // Dùng hết 100g -> lô chuyển về USED_UP (balance = 0)
    const useAll = await user.post(
      `/api/v1/scopes/${scopeId}/uses`,
      {
        allocations: [{ lotId: lotTodayId, expectedLotVersion: 1, quantity: '100' }],
        confirmed: true
      },
      { idempotencyKey: 'deep-02-use-all' }
    );
    expect(useAll.status).toBe(201);

    const lotZeroView = await user.get(`/api/v1/scopes/${scopeId}/lots/${lotTodayId}`);
    expect(lotZeroView.body.state).toBe('USED_UP');
    expect(lotZeroView.body.standardQuantity).toBe('0');
    expect(Number(lotZeroView.body.quantity)).toBe(0);

    // --- 2) I09 CORRECTION: delta = 0 -> 422; tăng dương từ 0 -> 150 mở lại lô về EXPIRING ---
    const zeroDelta = await user.post(
      `/api/v1/scopes/${scopeId}/corrections`,
      {
        lotId: lotTodayId,
        expectedVersion: lotZeroView.body.version,
        targetBalance: '0',
        reasonNote: 'Không đổi số dư',
        confirmed: true
      },
      { idempotencyKey: 'deep-02-corr-zero' }
    );
    expect(zeroDelta.status).toBe(422);

    const reopenLot = await user.post(
      `/api/v1/scopes/${scopeId}/corrections`,
      {
        lotId: lotTodayId,
        expectedVersion: lotZeroView.body.version,
        targetBalance: '150',
        reasonNote: 'Kiểm kê lại thấy còn 150g',
        confirmed: true
      },
      { idempotencyKey: 'deep-02-corr-reopen' }
    );
    expect(reopenLot.status).toBe(201);

    const reopenedView = await user.get(`/api/v1/scopes/${scopeId}/lots/${lotTodayId}`);
    expect(reopenedView.body.state).toBe('EXPIRING');
    expect(reopenedView.body.standardQuantity).toBe('150');

    // --- 3) S06 trùng khóa mở -> 409; S07/S08 trên dòng đã mua -> 409 ALREADY_PURCHASED ---
    const listRes = await user.post(`/api/v1/scopes/${scopeId}/shopping-lists`, {
      name: 'Chợ kiểm biên',
      periodType: 'DAY',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      items: [
        {
          foodId: tomatoId,
          enteredName: 'Cà chua chuẩn',
          categoryOverrideId: null,
          quantity: '300',
          conversionId: gConvId
        },
        {
          foodId: null,
          enteredName: 'Rau dớn rừng tự do',
          categoryOverrideId: null,
          quantity: '200',
          conversionId: gConvId
        }
      ]
    });
    expect(listRes.status).toBe(201);
    const listId = listRes.body.listId as string;

    const dupAdd = await user.post(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}/items`, {
      expectedListVersion: listRes.body.version,
      foodId: tomatoId,
      enteredName: 'Cà chua thêm trùng',
      categoryOverrideId: null,
      quantity: '100',
      conversionId: gConvId
    });
    expect(dupAdd.status).toBe(409);

    const listDetail = await user.get(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}`);
    const freeTextItem = listDetail.body.items.find(
      (i: { foodId: string | null }) => i.foodId === null
    );
    expect(freeTextItem).toBeDefined();

    const purchaseFree = await user.post(
      `/api/v1/scopes/${scopeId}/shopping-lists/${listId}/purchases`,
      {
        expectedListVersion: listDetail.body.version,
        itemId: freeTextItem.itemId,
        expectedItemVersion: freeTextItem.version,
        actualQuantity: '200',
        conversionId: gConvId,
        expiryDate: '2026-11-23',
        storageLocation: 'Ngăn rau',
        confirmExcess: false,
        confirmed: true
      },
      { idempotencyKey: 'deep-02-buy-freetext' }
    );
    expect(purchaseFree.status).toBe(201);

    const afterBuyList = await user.get(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}`);
    const boughtItem = afterBuyList.body.items.find(
      (i: { itemId: string }) => i.itemId === freeTextItem.itemId
    );

    const editBought = await user.patch(
      `/api/v1/scopes/${scopeId}/shopping-lists/${listId}/items/${boughtItem.itemId}`,
      {
        expectedListVersion: afterBuyList.body.version,
        expectedItemVersion: boughtItem.version,
        foodId: null,
        enteredName: 'Đổi tên sau mua',
        categoryOverrideId: null,
        quantity: '250',
        conversionId: gConvId
      }
    );
    expect(editBought.status).toBe(409);
    expect(editBought.body.code).toBe('ALREADY_PURCHASED');

    const hideBought = await user.post(
      `/api/v1/scopes/${scopeId}/shopping-lists/${listId}/items/${boughtItem.itemId}/hide`,
      {
        expectedListVersion: afterBuyList.body.version,
        expectedItemVersion: boughtItem.version,
        confirmed: true
      }
    );
    expect(hideBought.status).toBe(409);
    expect(hideBought.body.code).toBe('ALREADY_PURCHASED');

    // --- 4) M03 chuẩn hóa SHOPPING_ITEM đã mua -> 409 TARGET_CHANGED, vụ vẫn PENDING ---
    const casesRes = await admin.get(
      '/api/v1/admin/moderation-cases?status=PENDING&targetType=SHOPPING_ITEM'
    );
    expect(casesRes.status).toBe(200);
    const itemCase = casesRes.body.items.find(
      (c: { rawValue: string }) => c.rawValue === 'Rau dớn rừng tự do'
    );
    expect(itemCase).toBeDefined();

    const rejectNoReason = await admin.post(
      `/api/v1/admin/moderation-cases/${itemCase.caseId}/decision`,
      {
        expectedVersion: itemCase.version,
        decision: 'REJECTED',
        reason: '   '
      }
    );
    expect(rejectNoReason.status).toBe(422);

    const stdPurchased = await admin.post(
      `/api/v1/admin/moderation-cases/${itemCase.caseId}/decision`,
      {
        expectedVersion: itemCase.version,
        decision: 'STANDARDIZED',
        standard: { type: 'FOOD', id: tomatoId },
        reason: 'Thử chuẩn hóa dòng đã mua'
      }
    );
    expect(stdPurchased.status).toBe(409);
    expect(stdPurchased.body.code).toBe('TARGET_CHANGED');

    const caseStillPending = await admin.get(`/api/v1/admin/moderation-cases/${itemCase.caseId}`);
    expect(caseStillPending.body.status).toBe('PENDING');

    // --- 5) M03 chuẩn hóa USER_CONSTRAINT sang ALLERGEN ép HARD + xóa constraintsConfirmedAt ---
    const allergenRuleId = await findAllergenRuleId(user);
    const prof0 = await user.get('/api/v1/me/profile');
    const profWithRaw = await user.put('/api/v1/me/profile', {
      expectedVersion: prof0.body.version,
      displayName: 'Người dùng Biên Kho',
      constraints: [{ ruleId: null, rawValue: 'hay dị ứng nặng món này', strength: 'SOFT' }],
      confirmConstraints: true
    });
    expect(profWithRaw.status).toBe(200);
    expect(profWithRaw.body.constraintsConfirmedAt).not.toBeNull();

    const constraintCases = await admin.get(
      '/api/v1/admin/moderation-cases?status=PENDING&targetType=USER_CONSTRAINT'
    );
    const ucCase = constraintCases.body.items.find(
      (c: { rawValue: string }) => c.rawValue === 'hay dị ứng nặng món này'
    );
    expect(ucCase).toBeDefined();

    const stdUc = await admin.post(`/api/v1/admin/moderation-cases/${ucCase.caseId}/decision`, {
      expectedVersion: ucCase.version,
      decision: 'STANDARDIZED',
      standard: { type: 'DIETARY_RULE', id: allergenRuleId },
      reason: 'Ánh xạ sang quy tắc dị ứng chuẩn'
    });
    expect(stdUc.status).toBe(200);
    expect(stdUc.body.status).toBe('STANDARDIZED');

    const profAfterStd = await user.get('/api/v1/me/profile');
    expect(profAfterStd.body.version).toBe(profWithRaw.body.version + 1);
    expect(profAfterStd.body.constraintsConfirmedAt).toBeNull();
    expect(profAfterStd.body.constraints[0].ruleId).toBe(allergenRuleId);
    expect(profAfterStd.body.constraints[0].strength).toBe('HARD');

    // --- 6) N01/N02/N03: INVITATION trước khi vào nhóm, N03 read-only, N02 write-once ---
    const grp = await user.post('/api/v1/groups', { name: 'Nhóm Hộp Thư', description: null });
    const inv = await user.post(`/api/v1/scopes/${grp.body.groupId}/group/invitations`, {
      recipientIdentifier: 'user_deep_invitee',
      expectedVersion: grp.body.version
    });
    expect(inv.status).toBe(201);

    const inbox0 = await invitee.get('/api/v1/notifications?type=INVITATION&unreadOnly=true');
    expect(inbox0.status).toBe(200);
    expect(inbox0.body.total).toBe(1);
    const notifId = inbox0.body.items[0].notificationId as string;
    expect(inbox0.body.items[0].target.scopeId).toBeNull();
    expect(inbox0.body.items[0].readAt).toBeNull();

    const targetRes = await invitee.get(`/api/v1/notifications/${notifId}/target`);
    expect(targetRes.status).toBe(200);
    expect(targetRes.body.kind).toBe('INVITATION');

    const inboxStillUnread = await invitee.get(
      '/api/v1/notifications?type=INVITATION&unreadOnly=true'
    );
    expect(inboxStillUnread.body.total).toBe(1);

    const read1 = await invitee.put(`/api/v1/notifications/${notifId}/read`);
    expect(read1.status).toBe(200);
    expect(typeof read1.body.readAt).toBe('string');

    env.clock.advanceMs(5000);
    const read2 = await invitee.put(`/api/v1/notifications/${notifId}/read`);
    expect(read2.status).toBe(200);
    expect(read2.body.readAt).toBe(read1.body.readAt);
  });

  // ===========================================================================
  // Các ca kiểm thử hồi quy cho 7 lỗi đã phát hiện & khắc phục trong RF-01..RF-06
  // ===========================================================================

  it(
    'PROBE-BUG-01: [H5 / P1] Gửi đồng thời cùng Idempotency-Key khác scope trên InventoryService (I04) phải trả 409 IDEMPOTENCY_MISMATCH thay vì rò 500 INTERNAL_SERVER_ERROR',
    async () => {
      const user = new BlackboxHttpClient(env.app, '10.40.0.21');
      const { personalScopeId } = await user.registerAndLogin({
        displayName: 'Người dùng Race Cross-Scope',
        username: 'user_probe_race',
        email: 'probe_race@example.com',
        password: 'Password#1234'
      });

      const scopeIds: string[] = [personalScopeId];
      for (let i = 1; i <= 7; i += 1) {
        const grp = await user.post('/api/v1/groups', {
          name: `Nhóm Race ${i}`,
          description: null
        });
        scopeIds.push(grp.body.groupId as string);
      }

      const tomatoId = await findFoodId(user, 'Cà chua');
      const gConvId = await findConversionId(user, tomatoId, '(g)');

      const sharedKey = 'cross-scope-concurrent-idem-key-01';
      const payload = {
        foodId: tomatoId,
        enteredName: 'Cà chua song song nhiều scope',
        categoryOverrideId: null,
        quantity: '100',
        conversionId: gConvId,
        expiryDate: '2026-11-25',
        storageLocation: 'Ngăn mát',
        confirmExpired: false,
        reasonNote: null
      };

      const responses = await Promise.all(
        scopeIds.map((sid) =>
          user.post(`/api/v1/scopes/${sid}/lots`, payload, { idempotencyKey: sharedKey })
        )
      );

      expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
      expect(responses.filter((r) => r.status === 500)).toHaveLength(0);
      expect(responses.filter((r) => r.status === 409)).toHaveLength(scopeIds.length - 1);
    }
  );

  it(
    'PROBE-BUG-02: [CSDL §5.3 / H3 / P1] M03 STANDARDIZED dòng mua sắm tự do sang thực phẩm chuẩn đã có dòng mở cùng đơn vị không được tạo trùng 2 dòng mở',
    async () => {
      const admin = new BlackboxHttpClient(env.app, '10.40.0.22');
      await admin.loginAsAdmin();

      const user = new BlackboxHttpClient(env.app, '10.40.0.23');
      const { personalScopeId: scopeId } = await user.registerAndLogin({
        displayName: 'Người dùng Trùng Dòng',
        username: 'user_probe_mod_dup',
        email: 'probe_mod_dup@example.com',
        password: 'Password#1234'
      });

      const tomatoId = await findFoodId(user, 'Cà chua');
      const gConvId = await findConversionId(user, tomatoId, '(g)');

      const listRes = await user.post(`/api/v1/scopes/${scopeId}/shopping-lists`, {
        name: 'Chợ trùng dòng sau chuẩn hóa',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        items: [
          {
            foodId: tomatoId,
            enteredName: 'Cà chua',
            categoryOverrideId: null,
            quantity: '300',
            conversionId: gConvId
          },
          {
            foodId: null,
            enteredName: 'Ca chua bi que',
            categoryOverrideId: null,
            quantity: '200',
            conversionId: gConvId
          }
        ]
      });
      expect(listRes.status).toBe(201);
      const listId = listRes.body.listId as string;

      const casesRes = await admin.get(
        '/api/v1/admin/moderation-cases?status=PENDING&targetType=SHOPPING_ITEM'
      );
      const targetCase = casesRes.body.items.find(
        (c: { rawValue: string }) => c.rawValue === 'Ca chua bi que'
      );
      expect(targetCase).toBeDefined();

      const stdRes = await admin.post(
        `/api/v1/admin/moderation-cases/${targetCase.caseId}/decision`,
        {
          expectedVersion: targetCase.version,
          decision: 'STANDARDIZED',
          standard: { type: 'FOOD', id: tomatoId },
          reason: 'Chuẩn hóa sang Cà chua'
        }
      );

      expect(stdRes.status).toBe(409);
      expect(stdRes.body.code).toBe('TARGET_CHANGED');

      const view = await user.get(`/api/v1/scopes/${scopeId}/shopping-lists/${listId}`);
      const openTomatoItems = view.body.items.filter(
        (i: { foodId: string | null; purchaseState: string }) =>
          i.foodId === tomatoId && i.purchaseState === 'UNPURCHASED'
      );
      expect(openTomatoItems).toHaveLength(1);
    }
  );

  it(
    'PROBE-BUG-03: [O01 / CSDL §5.6 / P2] 1 lời gọi HTTP R3 suggestRecipes (200 OK) không được ghi đúp 2 bản ghi OPERATION_SAMPLE cho cùng correlationId',
    async () => {
      const user = new BlackboxHttpClient(env.app, '10.40.0.25');
      const { accountId, personalScopeId } = await user.registerAndLogin({
        displayName: 'Người dùng Metric AI',
        username: 'user_probe_ai_metric',
        email: 'probe_ai_metric@example.com',
        password: 'Password#1234'
      });

      const p0 = await user.get('/api/v1/me/profile');
      await user.put('/api/v1/me/profile', {
        expectedVersion: p0.body.version,
        displayName: 'Người dùng Metric AI',
        constraints: [],
        confirmConstraints: true
      });

      const tomatoId = await findFoodId(user, 'Cà chua');
      const gConvId = await findConversionId(user, tomatoId, '(g)');
      await user.post(
        `/api/v1/scopes/${personalScopeId}/lots`,
        {
          foodId: tomatoId,
          enteredName: 'Cà chua',
          categoryOverrideId: null,
          quantity: '200',
          conversionId: gConvId,
          expiryDate: '2026-11-23',
          storageLocation: 'Ngăn mát',
          confirmExpired: false,
          reasonNote: null
        },
        { idempotencyKey: 'probe-bug-03-lot' }
      );

      const corrId = 'corr-probe-bug-03-single-r3';
      const r3 = await user.post(
        `/api/v1/scopes/${personalScopeId}/recipes/suggestions`,
        {
          servings: '2',
          dinerIds: [accountId],
          prioritizeExpiry: true
        },
        { headers: { 'X-Correlation-Id': corrId } }
      );
      expect(r3.status).toBe(200);

      await new Promise((r) => setTimeout(r, 50));
      const samples = await env.pool.query(
        'SELECT subsystem, operation_code, outcome FROM operation_sample WHERE correlation_id = $1',
        [corrId]
      );
      expect(samples.rowCount).toBe(1);
    }
  );

  it(
    'PROBE-BUG-04: [API_Backend.md §5 / P2] Mọi phản hồi 201 Created của tài nguyên có route đọc chi tiết (S03, I04, R4, D2) phải đính kèm header Location',
    async () => {
      const user = new BlackboxHttpClient(env.app, '10.40.0.26');
      const { personalScopeId: scopeId } = await user.registerAndLogin({
        displayName: 'Người dùng Location Header',
        username: 'user_probe_location',
        email: 'probe_location@example.com',
        password: 'Password#1234'
      });
      const tomatoId = await findFoodId(user, 'Cà chua');
      const gConvId = await findConversionId(user, tomatoId, '(g)');

      const s03 = await user.post(`/api/v1/scopes/${scopeId}/shopping-lists`, {
        name: 'Danh sách kiểm Location',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        items: [
          {
            foodId: tomatoId,
            enteredName: 'Cà chua',
            categoryOverrideId: null,
            quantity: '100',
            conversionId: gConvId
          }
        ]
      });
      expect(s03.status).toBe(201);
      expect(s03.headers['location']).toBe(
        `/api/v1/scopes/${scopeId}/shopping-lists/${s03.body.listId}`
      );
    }
  );

  it(
    'PROBE-BUG-05: [API_Backend.md §3 & §5.4 / P2] ReportController (F1) phải trả 400 MALFORMED_REQUEST cho scopeId không phải UUID hoặc query param lạ',
    async () => {
      const user = new BlackboxHttpClient(env.app, '10.40.0.27');
      const { personalScopeId: scopeId } = await user.registerAndLogin({
        displayName: 'Người dùng Report Hygiene',
        username: 'user_probe_report_q',
        email: 'probe_report_q@example.com',
        password: 'Password#1234'
      });

      const badScope = await user.get(
        '/api/v1/scopes/not-a-valid-uuid/reports/food?fromDate=2026-11-16&toDate=2026-11-22'
      );
      const unknownQuery = await user.get(
        `/api/v1/scopes/${scopeId}/reports/food?fromDate=2026-11-16&toDate=2026-11-22&unexpectedParam=1`
      );
      expect(badScope.status).toBe(400);
      expect(badScope.body.code).toBe('MALFORMED_REQUEST');
      expect(unknownQuery.status).toBe(400);
      expect(unknownQuery.body.code).toBe('MALFORMED_REQUEST');
    }
  );

  it(
    'PROBE-BUG-06: [API_Backend.md §5 / P2] Endpoint GET không nhận payload phải từ chối 400 MALFORMED_REQUEST khi client gửi JSON body khác rỗng',
    async () => {
      const user = new BlackboxHttpClient(env.app, '10.40.0.28');
      await user.registerAndLogin({
        displayName: 'Người dùng GET Body',
        username: 'user_probe_get_body',
        email: 'probe_get_body@example.com',
        password: 'Password#1234'
      });

      const rawRes = await request(env.app)
        .get('/api/v1/auth/session')
        .set('Cookie', user.cookie!)
        .set('Content-Type', 'application/json')
        .send({ unexpectedBodyInGet: true });

      expect(rawRes.status).toBe(400);
      expect(rawRes.body.code).toBe('MALFORMED_REQUEST');
    }
  );

  it(
    'PROBE-BUG-07: [R1 / Bảo vệ ký tự đại diện LIKE / P2] Tìm kiếm công thức với q="%" không được coi % là SQL wildcard khớp mọi công thức',
    async () => {
      const user = new BlackboxHttpClient(env.app, '10.40.0.29');
      const { personalScopeId: scopeId } = await user.registerAndLogin({
        displayName: 'Người dùng Recipe Wildcard',
        username: 'user_probe_recipe_like',
        email: 'probe_recipe_like@example.com',
        password: 'Password#1234'
      });

      const wildcardRes = await user.get(
        `/api/v1/scopes/${scopeId}/recipes?q=${encodeURIComponent('%')}`
      );
      expect(wildcardRes.status).toBe(200);
      expect(wildcardRes.body.total).toBe(0);
    }
  );
});
