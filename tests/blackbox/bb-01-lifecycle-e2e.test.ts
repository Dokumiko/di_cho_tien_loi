import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  BlackboxHttpClient,
  createBlackboxTestEnv,
  type BlackboxTestEnv
} from './helpers.js';

describe('Black-box Suite 01 — Chu trình nghiệp vụ liên thông đầu–cuối theo De_Bai.md', () => {
  let env: BlackboxTestEnv;

  beforeAll(async () => {
    env = await createBlackboxTestEnv('2026-11-20T02:00:00.000Z');
  });

  afterAll(async () => {
    await env?.close();
  });

  it('BB-E2E-01..06: Nhóm -> Chia sẻ danh sách -> Mua thiếu/vượt/đủ -> Kho FEFO đa lô -> AI đa người ăn & dị ứng [BT-R01] -> Kế hoạch tuần & tính thiếu MERGE -> Báo cáo F1 tách đơn vị g/ml/quả & asOf', async () => {
    const admin = new BlackboxHttpClient(env.app, '10.0.1.1');
    await admin.loginAsAdmin();

    // Admin bổ sung thực phẩm dạng lỏng (Sữa tươi - ml/l) qua HTTP C01/C04 để đủ 3 đại lượng g / ml / quả
    const unitsRes = await admin.get('/api/v1/admin/catalog/unit?pageSize=50');
    expect(unitsRes.status).toBe(200);
    const unitItems = unitsRes.body.items as Array<{
      ref: { id: string };
      code: string;
      dimensionCode: string;
    }>;
    const gUnit = unitItems.find((u) => u.code === 'G' || u.code.toLowerCase() === 'g');
    const mlUnit = unitItems.find((u) => u.code === 'ML' || u.code.toLowerCase() === 'ml');
    const pieceUnit = unitItems.find((u) => u.dimensionCode === 'COUNT_PIECE');
    expect(gUnit).toBeDefined();
    expect(mlUnit).toBeDefined();
    expect(pieceUnit).toBeDefined();

    const catsRes = await admin.get('/api/v1/admin/catalog/category?pageSize=50');
    expect(catsRes.status).toBe(200);
    const dairyCat = (catsRes.body.items as Array<{ ref: { id: string }; name: string }>).find(
      (c) => c.name.toLowerCase().includes('trứng') || c.name.toLowerCase().includes('sữa')
    ) ?? catsRes.body.items[0];

    const createMilkRes = await admin.post('/api/v1/admin/catalog/food', {
      code: 'FRESH_MILK_BB',
      name: 'Sữa tươi tiệt trùng',
      categoryId: dairyCat.ref.id,
      storageGuide: 'Bảo quản ngăn mát 2-6 độ C',
      safetyReviewed: true
    });
    expect(createMilkRes.status).toBe(201);
    const milkFoodId = createMilkRes.body.ref.id as string;

    // 1. Tạo 3 người dùng: Nội trợ A, Thành viên B, Thành viên C
    const userA = new BlackboxHttpClient(env.app, '10.0.1.10');
    const userB = new BlackboxHttpClient(env.app, '10.0.1.11');
    const userC = new BlackboxHttpClient(env.app, '10.0.1.12');

    // Kiểm tra A01 không tự mở phiên (GT-01)
    const regOnlyA = await userA.post('/api/v1/auth/register', {
      displayName: 'Nội trợ Lan',
      username: 'noitro-lan',
      email: 'lan@family.invalid',
      password: 'Password#Lan2026',
      confirmPassword: 'Password#Lan2026'
    });
    expect(regOnlyA.status).toBe(201);
    expect(regOnlyA.body.nextAction).toBe('LOGIN');
    expect(userA.cookie).toBeNull();
    const unauthSession = await userA.get('/api/v1/auth/session');
    expect(unauthSession.status).toBe(401);

    const loginA = await userA.post('/api/v1/auth/login', {
      identifier: 'noitro-lan',
      password: 'Password#Lan2026'
    });
    expect(loginA.status).toBe(200);
    expect(userA.cookie).toContain('dctl_sid=');
    expect(typeof userA.csrfToken).toBe('string');
    const personalScopeA = regOnlyA.body.personalScopeId as string;
    const accountA = regOnlyA.body.accountId as string;

    const infoB = await userB.registerAndLogin({
      displayName: 'Thành viên Minh',
      username: 'tv-minh',
      email: 'minh@family.invalid',
      password: 'Password#Minh2026'
    });
    const infoC = await userC.registerAndLogin({
      displayName: 'Thành viên Hoa',
      username: 'tv-hoa',
      email: 'hoa@family.invalid',
      password: 'Password#Hoa2026'
    });

    // Tra danh mục chuẩn qua K01 [BT-R03] như frontend thật
    const foodsOpt = await userA.get('/api/v1/catalog/options?kind=FOOD&pageSize=50');
    expect(foodsOpt.status).toBe(200);
    const foodItems = foodsOpt.body.items as Array<{ id: string; label: string }>;
    const tomato = foodItems.find((f) => f.label.toLowerCase().includes('cà chua'))!;
    const egg = foodItems.find((f) => f.label.toLowerCase().includes('trứng'))!;
    const spinach = foodItems.find((f) => f.label.toLowerCase().includes('rau muống'))!;
    expect(tomato).toBeDefined();
    expect(egg).toBeDefined();
    expect(spinach).toBeDefined();

    const convOpt = await userA.get('/api/v1/catalog/options?kind=CONVERSION&pageSize=50');
    expect(convOpt.status).toBe(200);
    const convItems = convOpt.body.items as Array<{
      id: string;
      label: string;
      fromUnitId: string;
      standardUnitId: string;
      dimensionCode: string;
    }>;
    const gToG = convItems.find((c) => c.fromUnitId === gUnit!.ref.id && c.standardUnitId === gUnit!.ref.id)!;
    const kgToG = convItems.find((c) => c.dimensionCode === 'MASS' && c.fromUnitId !== c.standardUnitId)!;
    const mlToMl = convItems.find((c) => c.fromUnitId === mlUnit!.ref.id && c.standardUnitId === mlUnit!.ref.id)!;
    const lToMl = convItems.find((c) => c.dimensionCode === 'VOLUME' && c.fromUnitId !== c.standardUnitId)!;
    const pieceConv = convItems.find((c) => c.dimensionCode === 'COUNT_PIECE')!;
    expect(gToG && kgToG && mlToMl && lToMl && pieceConv).toBeTruthy();

    // 2. Tạo nhóm gia đình & mời B, C
    const groupRes = await userA.post('/api/v1/groups', {
      name: 'Gia đình Hạnh Phúc',
      description: 'Nhóm đi chợ chung cả nhà'
    });
    expect(groupRes.status).toBe(201);
    const groupScopeId = groupRes.body.groupId as string;

    const invB = await userA.post(`/api/v1/scopes/${groupScopeId}/group/invitations`, {
      recipientIdentifier: 'minh@family.invalid',
      expectedVersion: groupRes.body.version
    });
    expect(invB.status).toBe(201);

    // Khi lời mời còn PENDING, B chưa có quyền đọc nhóm (BR-10, DB-T02)
    const sneakReadB = await userB.get(`/api/v1/scopes/${groupScopeId}/group`);
    expect(sneakReadB.status).toBe(404);

    // Lấy version nhóm mới nhất để mời tiếp C
    const gAfterInvB = await userA.get(`/api/v1/scopes/${groupScopeId}/group`);
    const invC = await userA.post(`/api/v1/scopes/${groupScopeId}/group/invitations`, {
      recipientIdentifier: 'tv-hoa',
      expectedVersion: gAfterInvB.body.version
    });
    expect(invC.status).toBe(201);

    // B và C chấp nhận lời mời
    const accB = await userB.post(`/api/v1/invitations/${invB.body.invitationId}/response`, {
      decision: 'ACCEPT',
      expectedVersion: invB.body.version
    });
    expect(accB.status).toBe(200);
    const accC = await userC.post(`/api/v1/invitations/${invC.body.invitationId}/response`, {
      decision: 'ACCEPT',
      expectedVersion: invC.body.version
    });
    expect(accC.status).toBe(200);

    // Kiểm tra [BT-R01]: Gia nhập nhóm KHÔNG tự cấp quyền dùng hồ sơ dị ứng
    const grantsB = await userB.get('/api/v1/me/profile/grants');
    expect(grantsB.status).toBe(200);
    const grantBForGroup = (grantsB.body.items as Array<{ scopeId: string; granted: boolean }>).find(
      (g) => g.scopeId === groupScopeId
    );
    expect(grantBForGroup?.granted ?? false).toBe(false);

    // 3. A tạo danh sách mua sắm cá nhân theo tuần, có mặt hàng tự do + nhiều đơn vị, rồi chia sẻ sang nhóm
    const createListRes = await userA.post(`/api/v1/scopes/${personalScopeA}/shopping-lists`, {
      name: 'Đi chợ tuần lễ 20-26/11',
      periodType: 'WEEK',
      startDate: '2026-11-20',
      endDate: '2026-11-26',
      items: [
        {
          foodId: tomato.id,
          enteredName: 'Cà chua Đà Lạt',
          categoryOverrideId: null,
          quantity: '500',
          conversionId: gToG.id
        },
        {
          foodId: milkFoodId,
          enteredName: 'Sữa tươi hộp 1 lít',
          categoryOverrideId: null,
          quantity: '1',
          conversionId: lToMl.id
        },
        {
          foodId: egg.id,
          enteredName: 'Trứng gà ta',
          categoryOverrideId: null,
          quantity: '10',
          conversionId: pieceConv.id
        },
        {
          foodId: null,
          enteredName: 'Rau dớn rừng tự hái',
          categoryOverrideId: null,
          quantity: '200',
          conversionId: gToG.id
        }
      ]
    });
    expect(createListRes.status).toBe(201);
    const sharedListId = createListRes.body.listId as string;

    // Mặt hàng tự do foodId=null phải tự tạo MODERATION_CASE PENDING cho Admin (GT-19)
    const modCasesRes = await admin.get('/api/v1/admin/moderation-cases?status=PENDING');
    expect(modCasesRes.status).toBe(200);
    expect(
      (modCasesRes.body.items as Array<{ rawValue: string }>).some((m) =>
        m.rawValue.includes('Rau dớn rừng tự hái')
      )
    ).toBe(true);

    // S00 xem trước + S09 chia sẻ danh sách sang nhóm
    const previewScopeRes = await userA.post(
      `/api/v1/scopes/${personalScopeA}/shopping-lists/${sharedListId}/scope-preview`,
      { targetScopeId: groupScopeId }
    );
    expect(previewScopeRes.status).toBe(200);
    expect(previewScopeRes.body.detachItems).toEqual([]);

    const shareListRes = await userA.post(
      `/api/v1/scopes/${personalScopeA}/shopping-lists/${sharedListId}/scope`,
      {
        expectedListVersion: previewScopeRes.body.version,
        targetScopeId: groupScopeId,
        confirmDetachPlanSources: false
      }
    );
    expect(shareListRes.status).toBe(200);
    expect(shareListRes.body.scopeId).toBe(groupScopeId);

    // Đọc danh sách trong nhóm và phân công cà chua cho B (S10)
    let listDetail = (await userA.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}`)).body;
    expect(listDetail.status).toBe('DRAFT');
    const tomatoItem = listDetail.items.find((i: { foodId: string }) => i.foodId === tomato.id);
    const milkItem = listDetail.items.find((i: { foodId: string }) => i.foodId === milkFoodId);
    const eggItem = listDetail.items.find((i: { foodId: string }) => i.foodId === egg.id);
    const freeItem = listDetail.items.find((i: { foodId: string | null }) => i.foodId === null);

    const assignRes = await userA.put(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}/items/${tomatoItem.itemId}/assignee`,
      {
        expectedListVersion: listDetail.version,
        expectedItemVersion: tomatoItem.version,
        assigneeId: infoB.accountId
      }
    );
    expect(assignRes.status).toBe(200);

    // B nhận được thông báo ASSIGNMENT trong hộp thư N01
    const inboxB = await userB.get('/api/v1/notifications?type=ASSIGNMENT&unreadOnly=true');
    expect(inboxB.status).toBe(200);
    expect(inboxB.body.total).toBeGreaterThanOrEqual(1);

    // 4. Ba chế độ mua hàng (S11):
    // 4a. Mua thiếu (300/500g cà chua) bởi C (người KHÔNG được phân công vẫn mua được theo GT-23!)
    listDetail = (await userC.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}`)).body;
    const tomatoItemBeforeBuy = listDetail.items.find((i: { itemId: string }) => i.itemId === tomatoItem.itemId);

    const partialBuyRes = await userC.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}/purchases`,
      {
        expectedListVersion: listDetail.version,
        itemId: tomatoItemBeforeBuy.itemId,
        expectedItemVersion: tomatoItemBeforeBuy.version,
        actualQuantity: '300',
        conversionId: gToG.id,
        expiryDate: '2026-11-22', // D+2 (trong cửa sổ sắp hết hạn 0..3 ngày)
        storageLocation: 'Ngăn mát',
        confirmExcess: false,
        confirmed: true
      },
      { idempotencyKey: 'bb-s11-partial-tomato-1' }
    );
    expect(partialBuyRes.status).toBe(201);
    const tomatoLot1Id = partialBuyRes.body.lines[0].lotId as string;

    // Kiểm tra tách dòng: 1 dòng PURCHASED 300g gắn lot + 1 dòng UNPURCHASED 200g còn mở, list status = SHOPPING
    listDetail = (await userB.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}`)).body;
    expect(listDetail.status).toBe('SHOPPING');
    const tomatoLines = listDetail.items.filter((i: { foodId: string }) => i.foodId === tomato.id);
    expect(tomatoLines).toHaveLength(2);
    const purchasedTomato = tomatoLines.find((i: { purchaseState: string }) => i.purchaseState === 'PURCHASED');
    const openTomato = tomatoLines.find((i: { purchaseState: string }) => i.purchaseState === 'UNPURCHASED');
    expect(Number(purchasedTomato.quantity)).toBe(300);
    expect(purchasedTomato.lotId).toBe(tomatoLot1Id);
    expect(Number(openTomato.quantity)).toBe(200);

    // Thử đổi phạm vi danh sách sau khi đã có mua -> phải bị chặn 409 PURCHASE_SCOPE_LOCKED (GT-25)
    const lockedShareRes = await userA.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}/scope`,
      {
        expectedListVersion: listDetail.version,
        targetScopeId: personalScopeA,
        confirmDetachPlanSources: true
      }
    );
    expect(lockedShareRes.status).toBe(409);
    expect(lockedShareRes.body.code).toBe('PURCHASE_SCOPE_LOCKED');

    // 4b. Mua vượt trên phần mở 200g cà chua (mua 0.35 kg = 350g > 200g):
    // Lần 1 thiếu confirmExcess -> 422 EXCESS_CONFIRMATION_REQUIRED
    const excessRejectRes = await userB.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}/purchases`,
      {
        expectedListVersion: listDetail.version,
        itemId: openTomato.itemId,
        expectedItemVersion: openTomato.version,
        actualQuantity: '0.35',
        conversionId: kgToG.id,
        expiryDate: '2026-11-26', // D+6 (VALID)
        storageLocation: 'Ngăn rau củ',
        confirmExcess: false,
        confirmed: true
      },
      { idempotencyKey: 'bb-s11-excess-reject-1' }
    );
    expect(excessRejectRes.status).toBe(422);
    expect(excessRejectRes.body.code).toBe('EXCESS_CONFIRMATION_REQUIRED');

    // Lần 2 có confirmExcess: true -> 201, tạo lô riêng thứ 2 (không gộp vào lô 1!)
    const excessOkRes = await userB.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}/purchases`,
      {
        expectedListVersion: listDetail.version,
        itemId: openTomato.itemId,
        expectedItemVersion: openTomato.version,
        actualQuantity: '0.35',
        conversionId: kgToG.id,
        expiryDate: '2026-11-26',
        storageLocation: 'Ngăn rau củ',
        confirmExcess: true,
        confirmed: true
      },
      { idempotencyKey: 'bb-s11-excess-ok-1' }
    );
    expect(excessOkRes.status).toBe(201);
    const tomatoLot2Id = excessOkRes.body.lines[0].lotId as string;
    expect(tomatoLot2Id).not.toBe(tomatoLot1Id);

    // 4c. Mua vừa đủ cho Sữa (1 L = 1000 ml), Trứng (10 quả), và ẩn mặt hàng tự do -> danh sách sang COMPLETED
    listDetail = (await userA.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}`)).body;
    const milkNow = listDetail.items.find((i: { itemId: string }) => i.itemId === milkItem.itemId);
    const buyMilkRes = await userA.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}/purchases`,
      {
        expectedListVersion: listDetail.version,
        itemId: milkNow.itemId,
        expectedItemVersion: milkNow.version,
        actualQuantity: '1',
        conversionId: lToMl.id,
        expiryDate: '2026-11-28',
        storageLocation: 'Cánh cửa tủ lạnh',
        confirmExcess: false,
        confirmed: true
      },
      { idempotencyKey: 'bb-s11-milk-exact-1' }
    );
    expect(buyMilkRes.status).toBe(201);

    listDetail = (await userA.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}`)).body;
    const eggNow = listDetail.items.find((i: { itemId: string }) => i.itemId === eggItem.itemId);
    const buyEggRes = await userA.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}/purchases`,
      {
        expectedListVersion: listDetail.version,
        itemId: eggNow.itemId,
        expectedItemVersion: eggNow.version,
        actualQuantity: '10',
        conversionId: pieceConv.id,
        expiryDate: '2026-11-25',
        storageLocation: 'Khay trứng',
        confirmExcess: false,
        confirmed: true
      },
      { idempotencyKey: 'bb-s11-egg-exact-1' }
    );
    expect(buyEggRes.status).toBe(201);

    listDetail = (await userA.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}`)).body;
    const freeNow = listDetail.items.find((i: { itemId: string }) => i.itemId === freeItem.itemId);
    const hideFreeRes = await userA.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}/items/${freeNow.itemId}/hide`,
      {
        expectedListVersion: listDetail.version,
        expectedItemVersion: freeNow.version,
        confirmed: true
      }
    );
    expect(hideFreeRes.status).toBe(200);

    listDetail = (await userA.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${sharedListId}`)).body;
    expect(listDetail.status).toBe('COMPLETED');

    // 5. Kho & FEFO nhiều lô nối tiếp (I04 lô quá hạn + I06/I07 trừ nối tiếp 2 lô còn hạn, bỏ qua lô quá hạn)
    // Nhập tay 1 lô cà chua quá hạn (2026-11-18 < 2026-11-20) để đối soát
    const addExpiredReject = await userA.post(
      `/api/v1/scopes/${groupScopeId}/lots`,
      {
        foodId: tomato.id,
        enteredName: 'Cà chua cũ tồn tủ',
        categoryOverrideId: null,
        quantity: '250',
        conversionId: gToG.id,
        expiryDate: '2026-11-18',
        storageLocation: 'Ngăn dưới',
        confirmExpired: false,
        reasonNote: null
      },
      { idempotencyKey: 'bb-i04-exp-reject' }
    );
    expect(addExpiredReject.status).toBe(422);
    expect(addExpiredReject.body.code).toBe('EXPIRED_CONFIRMATION_REQUIRED');

    const addExpiredOk = await userA.post(
      `/api/v1/scopes/${groupScopeId}/lots`,
      {
        foodId: tomato.id,
        enteredName: 'Cà chua cũ tồn tủ',
        categoryOverrideId: null,
        quantity: '250',
        conversionId: gToG.id,
        expiryDate: '2026-11-18',
        storageLocation: 'Ngăn dưới',
        confirmExpired: true,
        reasonNote: 'Nhập kiểm kê lô cũ quên trong tủ lạnh'
      },
      { idempotencyKey: 'bb-i04-exp-ok' }
    );
    expect(addExpiredOk.status).toBe(201);
    const expiredTomatoLotId = addExpiredOk.body.lines[0].lotId as string;

    // Kiểm tra trạng thái 3 lô cà chua: 1 EXPIRED (250g), 1 EXPIRING (300g hạn 22/11), 1 VALID (0.35kg=350g hạn 26/11)
    const lotsPage = await userA.get(`/api/v1/scopes/${groupScopeId}/lots?q=ca chua`);
    expect(lotsPage.status).toBe(200);
    expect(lotsPage.body.total).toBe(3);

    // Gọi I06 previewUse cần 450g cà chua -> phải bỏ qua lô EXPIRED (18/11), lấy 300g từ lô 1 (22/11) + 0.15kg (150g) từ lô 2 (26/11)!
    const previewUseRes = await userA.post(`/api/v1/scopes/${groupScopeId}/use-preview`, {
      needs: [{ foodId: tomato.id, quantity: '450', conversionId: gToG.id }]
    });
    expect(previewUseRes.status).toBe(200);
    expect(previewUseRes.body.shortages).toEqual([]);
    expect(previewUseRes.body.allocations).toHaveLength(2);
    expect(previewUseRes.body.allocations[0].lotId).toBe(tomatoLot1Id);
    expect(Number(previewUseRes.body.allocations[0].quantity)).toBeCloseTo(300, 6);
    expect(previewUseRes.body.allocations[1].lotId).toBe(tomatoLot2Id);
    // Lô 2 có đơn vị gốc là kg (0.35 kg), nên phân bổ 150g tương đương 0.15 kg trong đơn vị gốc của lô!
    expect(Number(previewUseRes.body.allocations[1].quantity)).toBeCloseTo(0.15, 6);

    const confirmUseRes = await userA.post(
      `/api/v1/scopes/${groupScopeId}/uses`,
      {
        allocations: previewUseRes.body.allocations,
        expectedInventoryVersion: previewUseRes.body.inventoryVersion,
        confirmed: true
      },
      { idempotencyKey: 'bb-i07-fefo-450g' }
    );
    expect(confirmUseRes.status).toBe(201);

    const lot1AfterUse = await userA.get(`/api/v1/scopes/${groupScopeId}/lots/${tomatoLot1Id}`);
    const lot2AfterUse = await userA.get(`/api/v1/scopes/${groupScopeId}/lots/${tomatoLot2Id}`);
    const expLotAfterUse = await userA.get(`/api/v1/scopes/${groupScopeId}/lots/${expiredTomatoLotId}`);
    expect(Number(lot1AfterUse.body.quantity)).toBe(0);
    expect(lot1AfterUse.body.state).toBe('USED_UP');
    expect(Number(lot2AfterUse.body.standardQuantity)).toBeCloseTo(200, 6);
    expect(lot2AfterUse.body.state).toBe('VALID');
    expect(Number(expLotAfterUse.body.standardQuantity)).toBeCloseTo(250, 6);
    expect(expLotAfterUse.body.state).toBe('EXPIRED');

    // 6. Gợi ý AI đa người ăn có dị ứng khác nhau & cổng đồng thuận [BT-R01]
    const rulesOpt = await userA.get('/api/v1/catalog/options?kind=DIETARY_RULE&pageSize=50');
    expect(rulesOpt.status).toBe(200);
    const rules = rulesOpt.body.items as Array<{ id: string; label: string; ruleKind: string }>;
    const shellfishRule = rules.find((r) => r.ruleKind === 'ALLERGEN' && r.label.toLowerCase().includes('hải sản')) ?? rules.find((r) => r.ruleKind === 'ALLERGEN')!;
    const peanutRule = rules.find((r) => r.ruleKind === 'ALLERGEN' && r.id !== shellfishRule.id) ?? rules[1]!;

    // A xác nhận hồ sơ không dị ứng
    const profA0 = await userA.get('/api/v1/me/profile');
    await userA.put('/api/v1/me/profile', {
      expectedVersion: profA0.body.version,
      displayName: 'Nội trợ Lan',
      constraints: [],
      confirmConstraints: true
    });

    // B khai báo dị ứng cứng 1 và cấp grant cho nhóm
    const profB0 = await userB.get('/api/v1/me/profile');
    const profB1 = await userB.put('/api/v1/me/profile', {
      expectedVersion: profB0.body.version,
      displayName: 'Thành viên Minh',
      constraints: [{ ruleId: shellfishRule.id, strength: 'HARD' }],
      confirmConstraints: true
    });
    expect(profB1.status).toBe(200);
    const grantBRes = await userB.put(`/api/v1/me/profile/grants/${groupScopeId}`, {
      granted: true,
      expectedVersion: profB1.body.version
    });
    expect(grantBRes.status).toBe(200);

    // C khai báo dị ứng cứng 2 nhưng CHƯA cấp grant cho nhóm
    const profC0 = await userC.get('/api/v1/me/profile');
    const profC1 = await userC.put('/api/v1/me/profile', {
      expectedVersion: profC0.body.version,
      displayName: 'Thành viên Hoa',
      constraints: [{ ruleId: peanutRule.id, strength: 'HARD' }],
      confirmConstraints: true
    });
    expect(profC1.status).toBe(200);

    // Kiểm tra A11 listMembers tuyệt đối không lộ trường constraints/allergies của B và C
    const membersView = await userA.get(`/api/v1/scopes/${groupScopeId}/group/members`);
    expect(membersView.status).toBe(200);
    expect(JSON.stringify(membersView.body)).not.toContain('constraints');
    expect(JSON.stringify(membersView.body)).not.toContain(shellfishRule.id);
    expect(JSON.stringify(membersView.body)).not.toContain(peanutRule.id);

    // A gọi R3 với cả [A, B, C] khi C chưa cấp grant -> phải bị chặn 422 DINER_CONSTRAINTS_UNAVAILABLE, không lộ chi tiết dị ứng
    const r3MissingGrant = await userA.post(`/api/v1/scopes/${groupScopeId}/recipes/suggestions`, {
      dinerIds: [accountA, infoB.accountId, infoC.accountId],
      servings: '3',
      cookDate: '2026-11-20',
      prioritizeExpiry: true
    });
    expect(r3MissingGrant.status).toBe(422);
    expect(r3MissingGrant.body.code).toBe('DINER_CONSTRAINTS_UNAVAILABLE');
    expect(JSON.stringify(r3MissingGrant.body)).not.toContain('đậu phộng');
    expect(JSON.stringify(r3MissingGrant.body)).not.toContain('hải sản');

    // C cấp grant A27 -> gọi lại R3 thành công 200
    const grantCRes = await userC.put(`/api/v1/me/profile/grants/${groupScopeId}`, {
      granted: true,
      expectedVersion: profC1.body.version
    });
    expect(grantCRes.status).toBe(200);

    const invBeforeAi = (await userA.get(`/api/v1/scopes/${groupScopeId}/recipes?useInventory=true`)).body.inventoryVersion;
    const r3Ok = await userA.post(`/api/v1/scopes/${groupScopeId}/recipes/suggestions`, {
      dinerIds: [accountA, infoB.accountId, infoC.accountId],
      servings: '2',
      cookDate: '2026-11-20',
      prioritizeExpiry: true
    });
    expect(r3Ok.status).toBe(200);
    expect(r3Ok.body.candidates.length).toBeGreaterThanOrEqual(1);
    const chosenCandidate = r3Ok.body.candidates[0];
    // Không tự trừ kho sau khi gọi AI (BR-05)
    const invAfterAi = (await userA.get(`/api/v1/scopes/${groupScopeId}/recipes?useInventory=true`)).body.inventoryVersion;
    expect(invAfterAi).toBe(invBeforeAi);

    // 7. Lập kế hoạch tuần (D2 -> D4 CONFIRMED) gắn cả CURATED recipe và AI candidate (không tự tạo RECIPE ngầm)
    const searchCurated = await userA.get(`/api/v1/scopes/${groupScopeId}/recipes`);
    expect(searchCurated.status).toBe(200);
    const tomatoEggRecipe = (
      searchCurated.body.items as Array<{
        recipeId: string;
        recipeVersionId: string;
        title: string;
      }>
    ).find((r) => r.title.toLowerCase().includes('cà chua')) ?? searchCurated.body.items[0];
    expect(tomatoEggRecipe).toBeDefined();

    const createPlanRes = await userA.post(`/api/v1/scopes/${groupScopeId}/meal-plans`, {
      planType: 'WEEK',
      startDate: '2026-11-20',
      endDate: '2026-11-26',
      slots: [
        {
          mealDate: '2026-11-21',
          mealType: 'LUNCH',
          dishes: [
            {
              recipeVersionId: tomatoEggRecipe.recipeVersionId,
              candidateId: null,
              servings: '4'
            }
          ]
        },
        {
          mealDate: '2026-11-23',
          mealType: 'DINNER',
          dishes: [
            {
              recipeVersionId: tomatoEggRecipe.recipeVersionId,
              candidateId: null,
              servings: '4'
            },
            {
              recipeVersionId: null,
              candidateId: chosenCandidate.candidateId,
              servings: '2'
            }
          ]
        }
      ]
    });
    expect(createPlanRes.status).toBe(201);
    expect(createPlanRes.body.status).toBe('DRAFT');
    const planId = createPlanRes.body.planId as string;

    // Kiểm tra gắn candidate vào kế hoạch KHÔNG tạo RECIPE cá nhân trong bộ sưu tập của A (GT-18)
    const favA = await userA.get(`/api/v1/scopes/${personalScopeA}/recipes/collection?kind=FAVORITE`);
    expect(favA.body.total).toBe(0);

    // Chuyển kế hoạch sang CONFIRMED (D4)
    const confirmPlanRes = await userA.put(`/api/v1/scopes/${groupScopeId}/meal-plans/${planId}`, {
      planType: 'WEEK',
      startDate: '2026-11-20',
      endDate: '2026-11-26',
      slots: createPlanRes.body.slots.map(
        (s: {
          mealDate: string;
          mealType: string;
          dishes: Array<{
            dishId: string;
            recipeVersionId: string | null;
            candidateId: string | null;
            servings: string;
          }>;
        }) => ({
          mealDate: s.mealDate,
          mealType: s.mealType,
          dishes: s.dishes.map((d) => ({
            dishId: d.dishId,
            recipeVersionId: d.recipeVersionId,
            candidateId: d.candidateId,
            servings: d.servings
          }))
        })
      ),
      status: 'CONFIRMED',
      expectedVersion: createPlanRes.body.version
    });
    expect(confirmPlanRes.status).toBe(200);
    expect(confirmPlanRes.body.status).toBe('CONFIRMED');

    // Thử lùi CONFIRMED -> DRAFT phải bị từ chối 422
    const revertDraftRes = await userA.put(`/api/v1/scopes/${groupScopeId}/meal-plans/${planId}`, {
      planType: 'WEEK',
      startDate: '2026-11-20',
      endDate: '2026-11-26',
      slots: createPlanRes.body.slots.map(
        (s: {
          mealDate: string;
          mealType: string;
          dishes: Array<{
            recipeVersionId: string | null;
            candidateId: string | null;
            servings: string;
          }>;
        }) => ({
          mealDate: s.mealDate,
          mealType: s.mealType,
          dishes: s.dishes.map((d) => ({
            recipeVersionId: d.recipeVersionId,
            candidateId: d.candidateId,
            servings: d.servings
          }))
        })
      ),
      status: 'DRAFT',
      expectedVersion: confirmPlanRes.body.version
    });
    expect(revertDraftRes.status).toBe(422);

    // 8. Chuẩn bị danh sách đích có sẵn 1 dòng tay + 1 dòng đã mua, rồi E1/E2 MERGE thiếu vào danh sách đó
    const targetListCreate = await userA.post(`/api/v1/scopes/${groupScopeId}/shopping-lists`, {
      name: 'Danh sách gom cuối tuần',
      periodType: 'WEEK',
      startDate: '2026-11-20',
      endDate: '2026-11-26',
      items: [
        {
          foodId: spinach.id,
          enteredName: 'Rau muống thêm tay',
          categoryOverrideId: null,
          quantity: '300',
          conversionId: gToG.id
        },
        {
          foodId: milkFoodId,
          enteredName: 'Sữa thêm dự phòng',
          categoryOverrideId: null,
          quantity: '500',
          conversionId: mlToMl.id
        }
      ]
    });
    expect(targetListCreate.status).toBe(201);
    const mergeListId = targetListCreate.body.listId as string;

    // Mua dòng sữa thứ 2 để danh sách có 1 dòng PURCHASED và 1 dòng UNPURCHASED thêm tay
    const mergeListBefore = (await userA.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${mergeListId}`)).body;
    const milkLineToBuy = mergeListBefore.items.find((i: { foodId: string }) => i.foodId === milkFoodId);
    const manualSpinachItemId = mergeListBefore.items.find((i: { foodId: string }) => i.foodId === spinach.id).itemId as string;

    const buyMilk2 = await userA.post(
      `/api/v1/scopes/${groupScopeId}/shopping-lists/${mergeListId}/purchases`,
      {
        expectedListVersion: mergeListBefore.version,
        itemId: milkLineToBuy.itemId,
        expectedItemVersion: milkLineToBuy.version,
        actualQuantity: '500',
        conversionId: mlToMl.id,
        expiryDate: '2026-11-29',
        storageLocation: 'Ngăn mát',
        confirmExcess: false,
        confirmed: true
      },
      { idempotencyKey: 'bb-s11-merge-list-milk' }
    );
    expect(buyMilk2.status).toBe(201);

    // Xem trước phần thiếu E1 & xác nhận E2 lần 1
    const e1First = await userA.post(
      `/api/v1/scopes/${groupScopeId}/meal-plans/${planId}/missing-preview`,
      { mode: 'MERGE', targetListId: mergeListId }
    );
    expect(e1First.status).toBe(200);
    expect(e1First.body.lines.length).toBeGreaterThan(0);

    const e2First = await userA.post(
      `/api/v1/scopes/${groupScopeId}/meal-plans/${planId}/missing-generations`,
      {
        target: { mode: 'MERGE', targetListId: mergeListId },
        snapshot: e1First.body.snapshot,
        previewFingerprint: e1First.body.previewFingerprint,
        confirmed: true
      },
      { idempotencyKey: 'bb-e2-merge-run-1' }
    );
    expect(e2First.status).toBe(201);
    expect(e2First.body.resultCode).toBe('UPDATED');

    const mergeListAfterRun1 = (await userA.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${mergeListId}`)).body;
    const planLinesRun1 = mergeListAfterRun1.items.filter(
      (i: { sourcePlanId: string | null }) => i.sourcePlanId === planId
    );
    expect(planLinesRun1.length).toBeGreaterThan(0);

    // Chạy lại E1 + E2 lần 2 (key mới) -> KHÔNG cộng dồn lượng dòng nguồn kế hoạch, giữ nguyên dòng tay & dòng đã mua (BR-11)
    const e1Second = await userA.post(
      `/api/v1/scopes/${groupScopeId}/meal-plans/${planId}/missing-preview`,
      { mode: 'MERGE', targetListId: mergeListId }
    );
    expect(e1Second.status).toBe(200);
    const e2Second = await userA.post(
      `/api/v1/scopes/${groupScopeId}/meal-plans/${planId}/missing-generations`,
      {
        target: { mode: 'MERGE', targetListId: mergeListId },
        snapshot: e1Second.body.snapshot,
        previewFingerprint: e1Second.body.previewFingerprint,
        confirmed: true
      },
      { idempotencyKey: 'bb-e2-merge-run-2' }
    );
    expect([200, 201]).toContain(e2Second.status);

    const mergeListAfterRun2 = (await userA.get(`/api/v1/scopes/${groupScopeId}/shopping-lists/${mergeListId}`)).body;
    const planLinesRun2 = mergeListAfterRun2.items.filter(
      (i: { sourcePlanId: string | null }) => i.sourcePlanId === planId
    );
    expect(planLinesRun2.length).toBe(planLinesRun1.length);
    for (const line1 of planLinesRun1) {
      const line2 = planLinesRun2.find(
        (l: { foodId: string; needDate: string }) =>
          l.foodId === line1.foodId && l.needDate === line1.needDate
      );
      expect(Number(line2.quantity)).toBeCloseTo(Number(line1.quantity), 6);
    }
    // Dòng thêm tay và dòng đã mua vẫn còn nguyên vẹn
    const manualStillThere = mergeListAfterRun2.items.find(
      (i: { itemId: string }) => i.itemId === manualSpinachItemId
    );
    expect(manualStillThere).toBeDefined();
    expect(Number(manualStillThere.quantity)).toBeCloseTo(300, 6);
    expect(manualStillThere.sourcePlanId).toBeNull();
    const purchasedStillThere = mergeListAfterRun2.items.find(
      (i: { itemId: string }) => i.itemId === milkLineToBuy.itemId
    );
    expect(purchasedStillThere.purchaseState).toBe('PURCHASED');

    // 9. Thực hiện loại bỏ quá hạn 100g (còn 150g quá hạn trong kho), OTHER_DISCARD 1 quả trứng, và CORRECTION +0.05kg (+50g) cà chua lô 2
    const expLotNow = (await userA.get(`/api/v1/scopes/${groupScopeId}/lots/${expiredTomatoLotId}`)).body;
    const discardExpRes = await userA.post(
      `/api/v1/scopes/${groupScopeId}/discards`,
      {
        allocations: [
          {
            lotId: expiredTomatoLotId,
            expectedLotVersion: expLotNow.version,
            quantity: '100'
          }
        ],
        reason: 'EXPIRED_DISCARD',
        reasonNote: 'Cà chua nhũn do quá hạn 18/11',
        confirmed: true
      },
      { idempotencyKey: 'bb-i08-expired-100g' }
    );
    expect(discardExpRes.status).toBe(201);

    const eggLotId = buyEggRes.body.lines[0].lotId as string;
    const eggLotNow = (await userA.get(`/api/v1/scopes/${groupScopeId}/lots/${eggLotId}`)).body;
    const otherDiscardEggRes = await userA.post(
      `/api/v1/scopes/${groupScopeId}/discards`,
      {
        allocations: [
          {
            lotId: eggLotId,
            expectedLotVersion: eggLotNow.version,
            quantity: '2'
          }
        ],
        reason: 'OTHER_DISCARD',
        reasonNote: 'Vỡ vỏ khi xếp tủ lạnh (chưa hết hạn)',
        confirmed: true
      },
      { idempotencyKey: 'bb-i08-other-egg-2' }
    );
    expect(otherDiscardEggRes.status).toBe(201);

    const lot2Now = (await userA.get(`/api/v1/scopes/${groupScopeId}/lots/${tomatoLot2Id}`)).body;
    // Lô 2 đang còn 0.20 kg (200g), kiểm kê thực tế có 0.25 kg (250g -> delta +0.05 kg = +50g)
    const correctLot2Res = await userA.post(
      `/api/v1/scopes/${groupScopeId}/corrections`,
      {
        lotId: tomatoLot2Id,
        expectedVersion: lot2Now.version,
        targetBalance: '0.25',
        reasonNote: 'Cân kiểm kê lại thực tế dư 50g',
        confirmed: true
      },
      { idempotencyKey: 'bb-i09-correct-plus50g' }
    );
    expect(correctLot2Res.status).toBe(201);

    // 10. Báo cáo thực phẩm F1: tách g / ml / quả, chứng từ mua bất biến, tách lãng phí vs quá hạn tại asOf
    const reportRes = await userA.get(
      `/api/v1/scopes/${groupScopeId}/reports/food?fromDate=2026-11-01&toDate=2026-11-30&bucket=MONTH`
    );
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.hasPeriodData).toBe(true);

    // Đã mua: Cà chua = 300g + 350g = 650g (không tính 250g nhập tay, không đổi vì +50g correction);
    // Sữa = 1000ml + 500ml = 1500ml; Trứng = 10 quả — ba đơn vị chuẩn khác nhau hoàn toàn tách biệt!
    const purchases = reportRes.body.purchases as Array<{
      foodId: string;
      unitId: string;
      quantity: string;
    }>;
    const pTomato = purchases.find((p) => p.foodId === tomato.id)!;
    const pMilk = purchases.find((p) => p.foodId === milkFoodId)!;
    const pEgg = purchases.find((p) => p.foodId === egg.id)!;
    expect(pTomato.unitId).toBe(gUnit!.ref.id);
    expect(Number(pTomato.quantity)).toBeCloseTo(650, 6);
    expect(pMilk.unitId).toBe(mlUnit!.ref.id);
    expect(Number(pMilk.quantity)).toBeCloseTo(1500, 6);
    expect(pEgg.unitId).toBe(pieceUnit!.ref.id);
    expect(Number(pEgg.quantity)).toBeCloseTo(10, 6);

    // Đã sử dụng: chỉ 450g cà chua
    const used = reportRes.body.used as Array<{ foodId: string; quantity: string }>;
    expect(used).toHaveLength(1);
    expect(used[0]!.foodId).toBe(tomato.id);
    expect(Number(used[0]!.quantity)).toBeCloseTo(450, 6);

    // Lãng phí do hết hạn: chỉ 100g cà chua EXPIRED_DISCARD (KHÔNG gồm 2 quả trứng OTHER_DISCARD, KHÔNG gồm 150g quá hạn còn tồn!)
    const expiredDiscard = reportRes.body.expiredDiscard as Array<{ foodId: string; quantity: string }>;
    expect(expiredDiscard).toHaveLength(1);
    expect(expiredDiscard[0]!.foodId).toBe(tomato.id);
    expect(Number(expiredDiscard[0]!.quantity)).toBeCloseTo(100, 6);

    // Quá hạn còn tồn tại asOf: đúng 150g từ lô quá hạn 18/11
    const overdue = reportRes.body.overdueStillInStock as Array<{
      lotId: string;
      remainingQuantity: string;
    }>;
    const overdueTomato = overdue.find((o) => o.lotId === expiredTomatoLotId)!;
    expect(overdueTomato).toBeDefined();
    expect(Number(overdueTomato.remainingQuantity)).toBeCloseTo(150, 6);

    // Biến động khác: có MANUAL_IN (250g cà chua), OTHER_DISCARD (2 quả trứng), CORRECTION (+50g cà chua)
    const otherMovements = reportRes.body.otherMovements as Array<{
      type: string;
      foodId: string;
      quantity: string;
    }>;
    const manualInRow = otherMovements.find((m) => m.type === 'MANUAL_IN' && m.foodId === tomato.id)!;
    const otherDiscardRow = otherMovements.find((m) => m.type === 'OTHER_DISCARD' && m.foodId === egg.id)!;
    const correctionRow = otherMovements.find((m) => m.type === 'CORRECTION' && m.foodId === tomato.id)!;
    expect(Number(manualInRow.quantity)).toBeCloseTo(250, 6);
    expect(Number(otherDiscardRow.quantity)).toBeCloseTo(2, 6);
    expect(Number(correctionRow.quantity)).toBeCloseTo(50, 6);
  });
});
