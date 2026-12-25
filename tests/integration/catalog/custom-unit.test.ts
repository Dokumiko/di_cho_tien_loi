import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED_IDS } from '../../../src/adapters/sql/seed.js';
import {
  ADMIN_PASSWORD,
  ADMIN_USERNAME,
  BlackboxHttpClient,
  createBlackboxTestEnv,
  type BlackboxTestEnv
} from '../../blackbox/helpers.js';

interface UnitOption {
  readonly id: string;
  readonly label: string;
  readonly fromUnitId: string;
  readonly isCustom?: boolean;
}

/** Người dùng tự tạo đơn vị của nhà mình; quản trị viên không quản lý các đơn vị này. */
describe('Đơn vị tự tạo theo phạm vi', () => {
  let env: BlackboxTestEnv;
  let owner: BlackboxHttpClient;
  let stranger: BlackboxHttpClient;
  let admin: BlackboxHttpClient;
  let scope: string;
  let strangerScope: string;

  const signUp = async (username: string): Promise<[BlackboxHttpClient, string]> => {
    const client = new BlackboxHttpClient(env.app);
    const { personalScopeId } = await client.registerAndLogin({
      displayName: username,
      username,
      email: `${username}@example.com`,
      password: 'User#2026!ValidPassword'
    });
    return [client, personalScopeId];
  };
  const create = (client: BlackboxHttpClient, scopeId: string, name: unknown) =>
    client.post(`/api/v1/scopes/${scopeId}/units`, { name });
  const listUnits = async (client: BlackboxHttpClient, scopeId?: string): Promise<UnitOption[]> => {
    const res = await client.get(
      `/api/v1/catalog/options?kind=CONVERSION&pageSize=100${scopeId ? `&scopeId=${scopeId}` : ''}`
    );
    expect(res.status).toBe(200);
    return res.body.items as UnitOption[];
  };
  const addLot = (client: BlackboxHttpClient, scopeId: string, conversionId: string) =>
    client.post(
      `/api/v1/scopes/${scopeId}/lots`,
      {
        foodId: SEED_IDS.foods.waterSpinach,
        enteredName: 'Rau muống',
        quantity: '2',
        conversionId,
        expiryDate: '2026-11-25',
        storageLocation: 'Ngăn mát'
      },
      { idempotencyKey: `lot-${randomUUID()}` }
    );

  beforeAll(async () => {
    env = await createBlackboxTestEnv();
    [owner, scope] = await signUp('chunha');
    [stranger, strangerScope] = await signUp('nguoila');
    admin = new BlackboxHttpClient(env.app);
    await admin.post('/api/v1/auth/login', { identifier: ADMIN_USERNAME, password: ADMIN_PASSWORD });
  });

  afterAll(async () => {
    await env.close();
  });

  it('tạo đơn vị mới, dùng được ngay để cất đồ, và hiện sau các đơn vị có sẵn', async () => {
    const res = await create(owner, scope, '  Bó   lớn ');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ isCustom: true });
    expect(res.body.label).toMatch(/^Bó lớn \(bo-lon-[0-9a-f]{12}\)$/);

    const units = await listUnits(owner, scope);
    expect(units.at(-1)!.id).toBe(res.body.id);
    expect(units.filter((u) => u.isCustom)).toHaveLength(1);

    const lot = await addLot(owner, scope, res.body.id);
    expect(lot.status).toBe(201);
  });

  it('tên đã có thì trả lại đơn vị cũ, kể cả đơn vị hệ thống', async () => {
    const again = await create(owner, scope, 'bó lớn');
    expect(again.status).toBe(200);
    const kg = await create(owner, scope, 'KG');
    expect(kg.status).toBe(200);
    expect(kg.body.id).toBe(SEED_IDS.conversions.kgToG);
    expect((await listUnits(owner, scope)).filter((u) => u.isCustom)).toHaveLength(1);
  });

  it('từ chối tên rỗng, quá dài, toàn số hoặc có ký hiệu lạ', async () => {
    for (const name of ['   ', 'a'.repeat(31), '123', 'bó@nhà', '<b>bó</b>', 5]) {
      expect((await create(owner, scope, name)).status, String(name)).toBe(422);
    }
  });

  it('nhóm khác không thấy, không dùng, không tạo hộ và không xoá được', async () => {
    const [unit] = (await listUnits(owner, scope)).filter((u) => u.isCustom);
    expect((await listUnits(stranger, strangerScope)).some((u) => u.id === unit!.id)).toBe(false);
    expect((await listUnits(stranger)).some((u) => u.isCustom)).toBe(false);
    expect((await stranger.get(`/api/v1/catalog/options?kind=CONVERSION&scopeId=${scope}`)).status).toBe(404);
    expect((await create(stranger, scope, 'mớ')).status).toBe(404);
    expect((await addLot(stranger, strangerScope, unit!.id)).status).toBe(422);
    expect((await stranger.delete(`/api/v1/scopes/${scope}/units/${unit!.fromUnitId}`)).status).toBe(404);
    expect((await stranger.delete(`/api/v1/scopes/${strangerScope}/units/${unit!.fromUnitId}`)).status).toBe(404);
  });

  it('chỉ xoá được đơn vị chưa dùng; đơn vị hệ thống không xoá được', async () => {
    const [inUse] = (await listUnits(owner, scope)).filter((u) => u.isCustom);
    const blocked = await owner.delete(`/api/v1/scopes/${scope}/units/${inUse!.fromUnitId}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('UNIT_IN_USE');

    const typo = await create(owner, scope, 'vỷ');
    expect((await owner.delete(`/api/v1/scopes/${scope}/units/${typo.body.fromUnitId}`)).status).toBe(204);
    expect((await owner.delete(`/api/v1/scopes/${scope}/units/${SEED_IDS.units.g}`)).status).toBe(404);
    expect((await listUnits(owner, scope)).filter((u) => u.isCustom).map((u) => u.id)).toEqual([inUse!.id]);
  });

  it('quản trị viên không thấy đơn vị người dùng tạo', async () => {
    const [unit] = (await listUnits(owner, scope)).filter((u) => u.isCustom);
    const list = await admin.get('/api/v1/admin/catalog/unit?pageSize=100');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(6);
    const conversions = await admin.get('/api/v1/admin/catalog/conversion?pageSize=100');
    expect(conversions.status).toBe(200);
    expect(conversions.body.items).toHaveLength(6);
    expect((await admin.get(`/api/v1/admin/catalog/unit/${unit!.fromUnitId}`)).status).toBe(404);
  });

  it('danh sách cá nhân chia sẻ vào nhóm mang theo đơn vị tự tạo', async () => {
    const [unit] = (await listUnits(owner, scope)).filter((u) => u.isCustom);
    const list = await owner.post(`/api/v1/scopes/${scope}/shopping-lists`, {
      name: 'Chợ sáng',
      periodType: 'DAY',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      items: [{ foodId: null, enteredName: 'Rau dền', categoryOverrideId: null, quantity: '3', conversionId: unit!.id }]
    });
    expect(list.status).toBe(201);
    const group = await owner.post('/api/v1/groups', { name: 'Nhà mình' });
    expect(group.status).toBe(201);
    const groupScope = group.body.groupId as string;
    expect((await listUnits(owner, groupScope)).some((u) => u.id === unit!.id)).toBe(false);

    const from = `/api/v1/scopes/${scope}/shopping-lists/${list.body.listId}`;
    const preview = await owner.post(`${from}/scope-preview`, { targetScopeId: groupScope });
    const moved = await owner.post(`${from}/scope`, {
      expectedListVersion: preview.body.version,
      targetScopeId: groupScope,
      confirmDetachPlanSources: false
    });
    expect(moved.status).toBe(200);
    const shared = (await listUnits(owner, groupScope)).find((u) => u.id === unit!.id);
    expect(shared).toBeDefined();
    expect(shared!.isCustom).toBeUndefined();

    // Cả nhóm sửa được món đang ghi bằng đơn vị đó.
    const detail = await owner.get(`/api/v1/scopes/${groupScope}/shopping-lists/${list.body.listId}`);
    const item = detail.body.items[0];
    const edited = await owner.patch(
      `/api/v1/scopes/${groupScope}/shopping-lists/${list.body.listId}/items/${item.itemId}`,
      {
        expectedListVersion: detail.body.version,
        expectedItemVersion: item.version,
        foodId: null,
        enteredName: 'Rau dền',
        categoryOverrideId: null,
        quantity: '4',
        conversionId: unit!.id
      }
    );
    expect(edited.status).toBe(200);
  });
});
