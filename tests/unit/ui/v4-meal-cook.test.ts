import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type CatalogOptionDto,
  type LotViewDto,
  type UseProposalDto
} from '../../../src/presentation/web/client/api-client.js';
import { buildCookNeeds, openCookedSheet } from '../../../src/presentation/web/client/cook-use.js';
import { closeOpenSheets } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, makeEvent, type FakeEl, type InstalledDom } from './support/fake-dom.js';
import { ing } from './support/meal-fixtures.js';

const TODAY = '2026-12-12';
const CONVERSIONS: CatalogOptionDto[] = [
  { id: 'conv-g', label: 'Gam (g)', fromUnitId: 'u-g', standardUnitId: 'u-g' },
  { id: 'conv-qua', label: 'Quả (qua)', fromUnitId: 'u-qua', standardUnitId: 'u-qua' }
];

function lot(partial: Partial<LotViewDto> & Pick<LotViewDto, 'lotId' | 'enteredName' | 'expiryDate'>): LotViewDto {
  return {
    foodId: 'food-x',
    categoryId: 'cat',
    quantity: '500.000000',
    unitId: 'u-g',
    standardQuantity: null,
    standardUnitId: 'u-g',
    conversionId: 'conv-g',
    storageLocation: 'Ngăn mát',
    version: 2,
    state: 'VALID',
    lastChangeType: 'PURCHASE_IN',
    createdAt: '2026-12-10T02:00:00.000Z',
    ...partial
  };
}

const PROPOSAL: UseProposalDto = {
  inventoryVersion: 9,
  capturedAt: '2026-12-12T03:00:00.000Z',
  businessDate: TODAY,
  allocations: [
    { lotId: 'lot-ca-old', expectedLotVersion: 3, quantity: '300.000000' },
    { lotId: 'lot-ca-new', expectedLotVersion: 1, quantity: '200.000000' },
    { lotId: 'lot-cachua', expectedLotVersion: 4, quantity: '3.000000' }
  ],
  lots: [
    lot({ lotId: 'lot-ca-old', enteredName: 'Cá lóc', foodId: 'food-Cá lóc', quantity: '300.000000', expiryDate: '2026-12-13', createdAt: '2026-12-08T02:00:00.000Z', version: 3 }),
    lot({ lotId: 'lot-ca-new', enteredName: 'Cá lóc', foodId: 'food-Cá lóc', quantity: '600.000000', expiryDate: '2026-12-15', version: 1 }),
    lot({ lotId: 'lot-cachua', enteredName: 'Cà chua', foodId: 'food-Cà chua', quantity: '4.000000', conversionId: 'conv-qua', unitId: 'u-qua', expiryDate: '2026-12-14', version: 4 })
  ],
  shortages: []
};

let dom: InstalledDom | null = null;
afterEach(() => {
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

function topSheet(): FakeEl {
  const sheets = dom!.document.body.querySelectorAll('.sheet');
  const top = sheets[sheets.length - 1];
  if (!top) throw new Error('Không có bảng trượt nào đang mở');
  return top;
}

function button(root: FakeEl, text: string): FakeEl {
  const found = root.querySelectorAll('button').find((b) => b.textContent.trim() === text);
  if (!found) throw new Error(`Không thấy nút "${text}"`);
  return found;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await flushAsync();
}

function makeApi(confirmImpl?: (_s: string, _body: unknown, _key: string) => Promise<unknown>) {
  const api = {
    previewUse: vi.fn(async (_s: string, _body: unknown) => PROPOSAL),
    confirmUse: vi.fn(
      confirmImpl ??
        (async (_s: string, _body: unknown, _key: string) => ({ data: { changeId: 'c', scopeId: 's', type: 'USE', committedAt: '', lines: [] }, status: 201, replayed: false }))
    )
  };
  return { api, client: api as unknown as ApiClient };
}

const INGREDIENTS = [
  ing('Cá lóc', 'ENOUGH', { requiredQuantity: '500' }),
  ing('Cà chua', 'ENOUGH', { requiredQuantity: '3', standardUnitId: 'u-qua', unitLabel: 'quả' }),
  ing('Dứa', 'INSUFFICIENT', { availableQuantity: '0', requiredQuantity: '0.25', standardUnitId: 'u-qua', unitLabel: 'quả' }),
  ing('Muối', 'UNKNOWN')
];

describe('"Đã nấu": xem phân bổ đề xuất rồi mới trừ (AC-11, GT-22, L5)', () => {
  it('AC-11, F1-03: nhu cầu gồm mọi nguyên liệu có trong tủ, quy đổi khớp theo đơn vị chuẩn (không lấy quy đổi đầu tiên)', () => {
    const { needs, skipped } = buildCookNeeds(INGREDIENTS, CONVERSIONS);
    expect(needs).toEqual([
      { foodId: 'food-Cá lóc', quantity: '500', conversionId: 'conv-g' },
      { foodId: 'food-Cà chua', quantity: '3', conversionId: 'conv-qua' }
    ]);
    expect(skipped).toEqual(['Dứa', 'Muối']);
  });

  it('AC-11: bảng hiện phần sẽ lấy theo từng phần trong tủ (gần hạn trước), cho sửa lượng rồi mới gửi uses', async () => {
    dom = installFakeDom();
    const { api, client } = makeApi();
    const done = vi.fn();
    openCookedSheet({
      api: client,
      scopeId: 'scope-fam',
      today: TODAY,
      ingredients: INGREDIENTS,
      conversions: CONVERSIONS,
      onDone: done
    });
    await settle();
    expect(api.previewUse).toHaveBeenCalledTimes(1);
    expect(api.confirmUse).not.toHaveBeenCalled();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Trừ đồ trong tủ');
    const text = sheet.textContent;
    expect(text).toContain('App lấy phần gần hết hạn trước');
    expect(text).toContain('Phần cất 08/12, hết hạn 13/12.');
    expect(text).toContain('Dứa, Muối không có trong tủ hoặc chưa rõ, bỏ qua.');
    expect(text).not.toMatch(/lô|kho|\d{4}-\d{2}-\d{2}/i);

    const inputs = sheet.querySelectorAll('input');
    expect(inputs.map((i) => i.value)).toEqual(['300', '200', '3']);
    expect(sheet.querySelectorAll('.unit').map((u) => u.textContent)).toEqual(['g', 'g', 'quả']);
    // Người dùng chỉ dùng 100 g của phần cá mới và không dùng cà chua.
    inputs[1]!.value = '100';
    inputs[1]!.dispatchEvent(makeEvent('input', inputs[1]));
    inputs[2]!.value = '0';
    inputs[2]!.dispatchEvent(makeEvent('input', inputs[2]));
    button(sheet, 'Trừ khỏi tủ').click();
    await settle();

    expect(api.confirmUse).toHaveBeenCalledTimes(1);
    expect(api.confirmUse.mock.calls[0]![1]).toEqual({
      allocations: [
        { lotId: 'lot-ca-old', expectedLotVersion: 3, quantity: '300' },
        { lotId: 'lot-ca-new', expectedLotVersion: 1, quantity: '100' }
      ],
      expectedInventoryVersion: 9,
      confirmed: true
    });
    expect(done).toHaveBeenCalledWith('Đã trừ 1 món khỏi tủ.');
  });

  it('AC-11: lượng sai thì báo, không gửi', async () => {
    dom = installFakeDom();
    const { api, client } = makeApi();
    openCookedSheet({ api: client, scopeId: 's', today: TODAY, ingredients: INGREDIENTS, conversions: CONVERSIONS, onDone: () => undefined });
    await settle();
    const input = topSheet().querySelectorAll('input')[0]!;
    input.value = 'abc';
    input.dispatchEvent(makeEvent('input', input));
    button(topSheet(), 'Trừ khỏi tủ').click();
    await settle();
    expect(api.confirmUse).not.toHaveBeenCalled();
    expect(topSheet().querySelector('.errbox')?.textContent).toContain('Cá lóc');
  });

  it('AC-11: tủ vừa đổi (409) thì tính lại phần sẽ lấy và báo xem lại', async () => {
    dom = installFakeDom();
    const { api, client } = makeApi(async () => {
      throw new ApiHttpError(409, { code: 'VERSION_CONFLICT', message: 'x' });
    });
    openCookedSheet({ api: client, scopeId: 's', today: TODAY, ingredients: INGREDIENTS, conversions: CONVERSIONS, onDone: () => undefined });
    await settle();
    button(topSheet(), 'Trừ khỏi tủ').click();
    await settle();
    expect(api.previewUse).toHaveBeenCalledTimes(2);
    expect(topSheet().textContent).toContain('Tủ vừa thay đổi');
  });

  it('AC-11, BR-03: mất phản hồi thì khoá ô nhập, bấm lại gửi đúng nội dung cũ với cùng khoá (không trừ hai lần)', async () => {
    dom = installFakeDom();
    let calls = 0;
    const { api, client } = makeApi(async () => {
      calls += 1;
      if (calls === 1) throw new ApiNetworkError('mất mạng');
      return { data: { changeId: 'c', scopeId: 's', type: 'USE', committedAt: '', lines: [] }, status: 200, replayed: true };
    });
    const done = vi.fn();
    openCookedSheet({ api: client, scopeId: 's', today: TODAY, ingredients: INGREDIENTS, conversions: CONVERSIONS, onDone: done });
    await settle();
    const first = topSheet().querySelectorAll('input')[0]!;
    first.value = '250';
    first.dispatchEvent(makeEvent('input', first));
    button(topSheet(), 'Trừ khỏi tủ').click();
    await settle();
    expect(topSheet().textContent).toContain('Chưa nhận được trả lời');
    const inputs = topSheet().querySelectorAll('input');
    expect(inputs.every((i) => i.disabled)).toBe(true);
    // Người dùng cố sửa ô (đã khoá) — lần gửi lại vẫn đúng nội dung cũ.
    inputs[0]!.value = '999';
    button(topSheet(), 'Trừ khỏi tủ').click();
    await settle();
    expect(api.confirmUse).toHaveBeenCalledTimes(2);
    const [a, b] = api.confirmUse.mock.calls;
    expect(b![1]).toEqual(a![1]);
    expect(b![2]).toBe(a![2]);
    expect((a![1] as { allocations: { quantity: string }[] }).allocations[0]!.quantity).toBe('250');
    expect(api.previewUse).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalled();
  });

  it('AC-11: IDEMPOTENCY_MISMATCH không tự tính lại; lần sau gửi với khoá mới', async () => {
    dom = installFakeDom();
    const { api, client } = makeApi(async () => {
      throw new ApiHttpError(409, { code: 'IDEMPOTENCY_MISMATCH', message: 'x' });
    });
    openCookedSheet({ api: client, scopeId: 's', today: TODAY, ingredients: INGREDIENTS, conversions: CONVERSIONS, onDone: () => undefined });
    await settle();
    button(topSheet(), 'Trừ khỏi tủ').click();
    await settle();
    expect(api.previewUse).toHaveBeenCalledTimes(1);
    expect(topSheet().textContent).toContain('Yêu cầu này đã gửi với nội dung khác');
    expect(topSheet().textContent).not.toContain('Tủ vừa thay đổi');
    button(topSheet(), 'Trừ khỏi tủ').click();
    await settle();
    expect(api.confirmUse.mock.calls[1]![2]).not.toBe(api.confirmUse.mock.calls[0]![2]);
  });

  it('AC-11: 409 mà tính lại cũng lỗi thì không báo "đã tính lại", có nút thử lại', async () => {
    dom = installFakeDom();
    const { api, client } = makeApi(async () => {
      throw new ApiHttpError(409, { code: 'VERSION_CONFLICT', message: 'x' });
    });
    openCookedSheet({ api: client, scopeId: 's', today: TODAY, ingredients: INGREDIENTS, conversions: CONVERSIONS, onDone: () => undefined });
    await settle();
    api.previewUse.mockImplementationOnce(async () => {
      throw new ApiNetworkError('mất mạng');
    });
    button(topSheet(), 'Trừ khỏi tủ').click();
    await settle();
    expect(topSheet().textContent).not.toContain('Tủ vừa thay đổi');
    expect(topSheet().querySelector('.errbox')?.textContent).toContain('Chưa kết nối được máy chủ');
    button(topSheet(), 'Thử lại').click();
    await settle();
    expect(api.previewUse).toHaveBeenCalledTimes(3);
    expect(topSheet().querySelectorAll('input')).toHaveLength(3);
  });

  it('AC-11: danh mục đơn vị tải lỗi thì báo đúng lỗi, không gọi xem trước', async () => {
    dom = installFakeDom();
    const { api, client } = makeApi();
    openCookedSheet({ api: client, scopeId: 's', today: TODAY, ingredients: INGREDIENTS, conversions: null, onDone: () => undefined });
    await settle();
    expect(api.previewUse).not.toHaveBeenCalled();
    expect(topSheet().textContent).toContain('Chưa tải được danh mục đơn vị');
    expect(topSheet().textContent).not.toContain('Trong tủ không có');
  });

  it('AC-11: món không dùng đồ nào trong tủ thì không có nút trừ', async () => {
    dom = installFakeDom();
    const { api, client } = makeApi();
    openCookedSheet({
      api: client,
      scopeId: 's',
      today: TODAY,
      ingredients: [ing('Dứa', 'INSUFFICIENT', { availableQuantity: '0' })],
      conversions: CONVERSIONS,
      onDone: () => undefined
    });
    await settle();
    expect(api.previewUse).not.toHaveBeenCalled();
    expect(topSheet().textContent).toContain('Trong tủ không có nguyên liệu nào của món này');
    expect(topSheet().querySelectorAll('.btn--primary').filter((b) => !b.hidden)).toHaveLength(0);
  });
});
