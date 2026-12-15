import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type CatalogOptionDto,
  type ChangeReceiptDto,
  type LotViewDto,
  type UseProposalDto
} from '../../../src/presentation/web/client/api-client.js';
import { CLEAN_HREF } from '../../../src/presentation/web/client/home-today.js';
import {
  ROUTES,
  ROUTE_PARENT,
  USER_MAIN_TABS,
  resolveRouteForSession
} from '../../../src/presentation/web/client/router.js';
import { closeOpenSheets, countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import {
  buildCleanSuggestHash,
  foldVi,
  freshGroupOf,
  mountCleanFridge,
  clearPendingAdds,
  loadActiveLots,
  mountUi08Inventory,
  pendingAddStorageKey,
  type PendingStorage
} from '../../../src/presentation/web/client/ui-08-inventory.js';
import {
  discardReasonPayload,
  fridgeErrorText
} from '../../../src/presentation/web/client/ui-09-stock-change.js';
import { unitSymbol } from '../../../src/presentation/web/client/components.js';
import { ApiClient as RealApiClient } from '../../../src/presentation/web/client/api-client.js';
import { AppShell } from '../../../src/presentation/web/client/shell.js';
import { flushAsync, installFakeDom, jsonResponse, makeEvent, type FakeEl, type InstalledDom } from './support/fake-dom.js';

const TODAY = '2026-12-11';

const CONVERSIONS: CatalogOptionDto[] = [
  { id: 'conv-g', label: 'Gam (g)', fromUnitId: 'u-g', standardUnitId: 'u-g' },
  { id: 'conv-hop', label: 'Hộp (hop)', fromUnitId: 'u-hop', standardUnitId: 'u-hop' },
  { id: 'conv-tui', label: 'Túi (tui)', fromUnitId: 'u-tui', standardUnitId: 'u-tui' },
  { id: 'conv-bia', label: 'Bìa (bia)', fromUnitId: 'u-bia', standardUnitId: 'u-bia' }
];
const CATEGORIES: CatalogOptionDto[] = [
  { id: 'cat-milk', label: 'Trứng & Sữa' },
  { id: 'cat-meat', label: 'Thịt & Hải sản' },
  { id: 'cat-dry', label: 'Đồ khô' }
];
const FOODS: CatalogOptionDto[] = [
  { id: 'food-thit-vai', label: 'Thịt nạc vai', categoryId: 'cat-meat' },
  { id: 'food-ca', label: 'Cá lóc', categoryId: 'cat-meat' }
];

function lot(partial: Partial<LotViewDto> & Pick<LotViewDto, 'lotId' | 'enteredName' | 'expiryDate'>): LotViewDto {
  return {
    foodId: null,
    categoryId: 'cat-meat',
    quantity: '1.000000',
    unitId: 'u-g',
    standardQuantity: null,
    standardUnitId: null,
    conversionId: 'conv-g',
    storageLocation: 'Ngăn mát',
    version: 3,
    state: 'VALID',
    lastChangeType: 'PURCHASE_IN',
    createdAt: '2026-12-08T02:00:00.000Z',
    ...partial
  };
}

function sampleLots(): LotViewDto[] {
  return [
    lot({ lotId: 'lot-sua-11111111', enteredName: 'Sữa chua', foodId: 'food-sua', categoryId: 'cat-milk', quantity: '4.000000', conversionId: 'conv-hop', expiryDate: '2026-12-09', state: 'EXPIRED' }),
    lot({ lotId: 'lot-banh-22222222', enteredName: 'Bánh mì gối', foodId: 'food-banh', categoryId: 'cat-dry', quantity: '1.000000', conversionId: 'conv-tui', expiryDate: '2026-12-10', storageLocation: 'Tủ bếp', state: 'EXPIRED', version: 5 }),
    lot({ lotId: 'lot-dau-33333333', enteredName: 'Đậu phụ', foodId: 'food-dau', quantity: '2.000000', conversionId: 'conv-bia', expiryDate: '2026-12-11', state: 'EXPIRING', version: 2 }),
    lot({ lotId: 'lot-ca-44444444', enteredName: 'Cá lóc', foodId: 'food-ca', quantity: '500.000000', expiryDate: '2026-12-12', state: 'EXPIRING', version: 4 }),
    lot({ lotId: 'lot-thit-5555555', enteredName: 'Thịt ba chỉ', foodId: 'food-thit', quantity: '400.000000', expiryDate: '2026-12-14', state: 'EXPIRING' }),
    lot({ lotId: 'lot-trung-666666', enteredName: 'Trứng gà', foodId: 'food-trung', categoryId: 'cat-milk', quantity: '8.000000', expiryDate: '2026-12-17' }),
    lot({ lotId: 'lot-het-88888888', enteredName: 'Bơ đã dùng hết', quantity: '0.000000', expiryDate: '2026-12-20', state: 'USED_UP' }),
    lot({ lotId: 'lot-gao-77777777', enteredName: 'Gạo ST25', foodId: 'food-gao', categoryId: 'cat-dry', quantity: '5000.000000', expiryDate: '2027-06-01', storageLocation: 'Tủ bếp' })
  ];
}

function receipt(type: ChangeReceiptDto['type']): ChangeReceiptDto {
  return { changeId: 'chg-1', scopeId: 'scope-fam', type, committedAt: '2026-12-11T03:00:00.000Z', lines: [] };
}

function pageOf<T>(items: T[]): { items: T[]; page: number; pageSize: number; total: number; capturedAt: string } {
  return { items, page: 1, pageSize: 100, total: items.length, capturedAt: '2026-12-11T03:00:00.000Z' };
}

function makeApi(lots: LotViewDto[] = sampleLots()) {
  const proposal: UseProposalDto = {
    inventoryVersion: 7,
    capturedAt: '2026-12-11T03:00:00.000Z',
    businessDate: TODAY,
    // FEFO lấy phần cá lóc mua trước (hết hạn hôm nay) trước, rồi mới tới phần đang xem.
    allocations: [
      { lotId: 'lot-ca-cu-999999', expectedLotVersion: 2, quantity: '200.000000' },
      { lotId: 'lot-ca-44444444', expectedLotVersion: 4, quantity: '100.000000' }
    ],
    lots: [
      lot({ lotId: 'lot-ca-cu-999999', enteredName: 'Cá lóc', foodId: 'food-ca', quantity: '200.000000', expiryDate: '2026-12-11', createdAt: '2026-12-06T02:00:00.000Z', state: 'EXPIRING', version: 2 }),
      lot({ lotId: 'lot-ca-44444444', enteredName: 'Cá lóc', foodId: 'food-ca', quantity: '500.000000', expiryDate: '2026-12-12', state: 'EXPIRING', version: 4 })
    ],
    shortages: []
  };
  const api = {
    listLots: vi.fn(async (_scopeId: string, q: { state?: string }) =>
      pageOf(lots.filter((l) => !q.state || l.state === q.state))
    ),
    getLot: vi.fn(async (_s: string, lotId: string) => {
      const found = lots.find((l) => l.lotId === lotId);
      if (!found) throw new Error('not found');
      return { ...found, capturedAt: '2026-12-11T03:00:00.000Z', businessDate: TODAY };
    }),
    lookupActiveOptions: vi.fn(async (q: { kind: string }) =>
      pageOf(q.kind === 'CONVERSION' ? CONVERSIONS : q.kind === 'CATEGORY' ? CATEGORIES : FOODS)
    ),
    getStorageGuide: vi.fn(async () => ({
      text: 'Làm sạch, để hộp kín ở ngăn mát tối đa 2 ngày.',
      source: 'FOOD',
      referenceOnly: true
    })),
    listLotChanges: vi.fn(async () =>
      pageOf<ChangeReceiptDto>([
        {
          changeId: 'chg-a',
          scopeId: 'scope-fam',
          type: 'USE',
          committedAt: '2026-12-10T05:00:00.000Z',
          lines: [{ lotId: 'lot-ca-44444444', itemId: null, quantityDelta: '-200.000000', unitId: 'u-g', lotVersionAfter: 4 }]
        },
        {
          changeId: 'chg-b',
          scopeId: 'scope-fam',
          type: 'PURCHASE_IN',
          committedAt: '2026-12-08T02:00:00.000Z',
          lines: [{ lotId: 'lot-ca-44444444', itemId: 'i1', quantityDelta: '700.000000', unitId: 'u-g', lotVersionAfter: 1 }]
        }
      ])
    ),
    previewUse: vi.fn(async () => proposal),
    confirmUse: vi.fn(async (_scopeId: string, _body: unknown, _key?: string) => ({ data: receipt('USE'), status: 201, replayed: false })),
    discardLots: vi.fn(async (_scopeId: string, _body: unknown, _key?: string) => ({ data: receipt('EXPIRED_DISCARD'), status: 201, replayed: false })),
    correctLot: vi.fn(async (_scopeId: string, _body: unknown, _key?: string) => ({ data: receipt('CORRECTION'), status: 201, replayed: false })),
    editLot: vi.fn(async (_scopeId: string, _lotId: string, _body: unknown) => ({ ...lots[3]!, capturedAt: '', businessDate: TODAY })),
    addLot: vi.fn(async (_scopeId: string, _body: unknown, _key?: string) => ({ data: receipt('MANUAL_IN'), status: 201, replayed: false }))
  };
  return { api, client: api as unknown as ApiClient };
}

let dom: InstalledDom | null = null;
let dispose: (() => void) | null = null;

afterEach(() => {
  vi.useRealTimers();
  dispose?.();
  dispose = null;
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

function newContainer(): FakeEl {
  dom = installFakeDom('#/inventory');
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  return container;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await flushAsync();
}

function memStorage(): PendingStorage & { readonly map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k)
  };
}

async function mountFridge(
  options: { initialLotId?: string; initialFlash?: string; today?: string; storage?: PendingStorage } = {},
  fake = makeApi()
) {
  const container = newContainer();
  dispose = mountUi08Inventory({
    container: container as unknown as HTMLElement,
    api: fake.client,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình Minh Anh',
    today: TODAY,
    accountId: 'acc-1',
    storage: memStorage(),
    ...options
  });
  await settle();
  return { container, ...fake };
}

async function mountClean(fake = makeApi()) {
  const container = newContainer();
  dispose = mountCleanFridge({
    container: container as unknown as HTMLElement,
    api: fake.client,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình Minh Anh',
    today: TODAY,
    storage: memStorage()
  });
  await settle();
  return { container, ...fake };
}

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

function typeInto(input: FakeEl, value: string): void {
  input.value = value;
  input.dispatchEvent(makeEvent('input', input));
  input.dispatchEvent(makeEvent('change', input));
}

function groupTitles(root: FakeEl): string[] {
  return root.querySelectorAll('h2.group-h').map((h) => h.textContent.replace(/\s+/g, ' ').trim());
}

function rowTitles(root: FakeEl): string[] {
  return root.querySelectorAll('.row__title').map((t) => t.textContent);
}

function openDetail(container: FakeEl, name: string): FakeEl {
  const row = container
    .querySelectorAll('.row')
    .find((r) => r.querySelector('.row__title')?.textContent === name);
  if (!row) throw new Error(`Không thấy dòng "${name}"`);
  row.click();
  return topSheet();
}

/** Chữ kỹ thuật bị cấm trên giao diện người dùng (AC-12). */
function expectPlainWords(text: string): void {
  const words = text.toLowerCase().split(/[\s.,:;()!?·–-]+/);
  expect(words).not.toContain('lô');
  expect(words).not.toContain('kho');
  expect(text.toLowerCase()).not.toMatch(/biến động|phạm vi|loại bỏ/);
  expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  expect(text).not.toMatch(/lot-|#[0-9a-f]{6}/);
}

describe('Tủ lạnh (ui-08) — gom theo độ tươi, tìm, chip vị trí (UC-07, L5)', () => {
  it('AC-08: phân nhóm độ tươi theo số ngày còn lại tới hạn', () => {
    expect(freshGroupOf(TODAY, '2026-12-10')).toBe('late');
    expect(freshGroupOf(TODAY, '2026-12-11')).toBe('soon');
    expect(freshGroupOf(TODAY, '2026-12-12')).toBe('soon');
    expect(freshGroupOf(TODAY, '2026-12-13')).toBe('week');
    expect(freshGroupOf(TODAY, '2026-12-18')).toBe('week');
    expect(freshGroupOf(TODAY, '2026-12-19')).toBe('later');
  });

  it('AC-12: Tủ lạnh gom 4 nhóm độ tươi, dòng ghi tên, chỗ cất, lượng, hạn; không còn chữ lô/kho', async () => {
    const { container, api } = await mountFridge();
    expect(container.querySelector('h1')?.textContent).toBe('Tủ lạnh');
    expect(groupTitles(container)).toEqual([
      'Đã quá hạn (2)',
      'Hôm nay – ngày mai (2)',
      'Trong tuần (2)',
      'Còn lâu (1)'
    ]);
    expect(rowTitles(container)).toEqual([
      'Sữa chua',
      'Bánh mì gối',
      'Đậu phụ',
      'Cá lóc',
      'Thịt ba chỉ',
      'Trứng gà',
      'Gạo ST25'
    ]);
    const sua = container.querySelectorAll('.row')[0]!;
    expect(sua.querySelector('.row__meta')?.textContent).toBe('Ngăn mát');
    expect(sua.querySelector('.row__value b')?.textContent).toBe('4 hộp');
    expect(sua.textContent).toContain('quá hạn 2 ngày');
    expect(container.querySelectorAll('.row')[3]!.textContent).toContain('hết hạn mai');
    expect(container.querySelectorAll('.row')[6]!.textContent).toContain('đến 06/2027');
    // Mỗi trạng thái còn hàng một lần gọi (I01 chỉ lọc được một trạng thái); không tải đồ đã dùng hết / đã bỏ.
    expect(api.listLots.mock.calls.map((c) => c[1])).toEqual([
      { state: 'EXPIRED', page: 1, pageSize: 100 },
      { state: 'EXPIRING', page: 1, pageSize: 100 },
      { state: 'VALID', page: 1, pageSize: 100 }
    ]);
    expectPlainWords(container.textContent);
  });

  it('AC-06: dải tóm tắt có link Dọn tủ; nút chính duy nhất là "Thêm đồ"', async () => {
    const { container } = await mountFridge();
    const callout = container.querySelector('.callout')!;
    expect(callout.textContent).toContain('2 món đã quá hạn');
    expect(callout.textContent).toContain('2 món hết hạn hôm nay hoặc mai');
    expect(callout.querySelector('a')?.getAttribute('href')).toBe('#/inventory/clean');
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(1);
    expect(container.querySelector('.btn--primary')?.textContent).toBe('Thêm đồ');
  });

  it('AC-12: ô tìm gõ không dấu vẫn ra món có dấu; tìm theo loại cũng được', async () => {
    const { container } = await mountFridge();
    const input = container.querySelector('input[type="search"]')!;
    typeInto(input, 'ca loc');
    expect(rowTitles(container)).toEqual(['Cá lóc']);
    typeInto(input, 'trung & sua');
    expect(rowTitles(container)).toEqual(['Sữa chua', 'Trứng gà']);
    typeInto(input, 'khong co mon nay');
    expect(rowTitles(container)).toEqual([]);
    expect(container.textContent).toContain('Không thấy món nào');
    expect(foldVi('Đậu PHỤ')).toBe('dau phu');
    expect(['Gam (g)', 'Kilogam (kg → g)', 'Bó (bo)', 'Hộp (hop)'].map(unitSymbol)).toEqual(['g', 'kg', 'bó', 'hộp']);
  });

  it('AC-13: chip vị trí lọc theo chỗ cất, "Tất cả" bỏ lọc', async () => {
    const { container } = await mountFridge();
    const chips = container.querySelectorAll('.chips .chip');
    expect(chips.map((c) => c.textContent)).toEqual(['Tất cả', 'Ngăn mát', 'Ngăn đá', 'Tủ bếp']);
    button(container, 'Tủ bếp').click();
    expect(rowTitles(container)).toEqual(['Bánh mì gối', 'Gạo ST25']);
    expect(button(container, 'Tủ bếp').getAttribute('aria-pressed')).toBe('true');
    button(container, 'Tất cả').click();
    expect(rowTitles(container)).toHaveLength(7);
  });

  it('AC-04: vào từ Cất vào tủ thì có dòng báo "Đã cất n món…"', async () => {
    const { container } = await mountFridge({ initialFlash: 'Đã cất 5 món vào tủ.' });
    expect(container.querySelector('.flash')?.textContent).toContain('Đã cất 5 món vào tủ.');
  });
});

describe('Chi tiết món (ui-08 + ui-09) — Dùng có xem trước, Bỏ có lý do, ⋯ (UC-07, GT-22)', () => {
  it('AC-12: bảng chi tiết có còn bao nhiêu, hạn, chỗ cất, cách bảo quản; nút Dùng, Bỏ và ⋯', async () => {
    const { container, api } = await mountFridge();
    const sheet = openDetail(container, 'Cá lóc');
    await settle();
    expect(sheet.querySelector('h2')?.textContent).toBe('Cá lóc');
    const facts = sheet.querySelector('dl.facts')!.textContent;
    expect(facts).toContain('500 g');
    expect(facts).toContain('12/12, hết hạn mai');
    expect(facts).toContain('Ngăn mát');
    expect(facts).toContain('08/12');
    const more = sheet.querySelector('details.more')!;
    expect(more.querySelector('summary')?.textContent).toContain('Cách bảo quản');
    expect(more.textContent).toContain('Làm sạch, để hộp kín');
    expect(api.getStorageGuide).toHaveBeenCalledWith('scope-fam', 'lot-ca-44444444');
    expect(button(sheet, 'Dùng').classList.contains('btn--primary')).toBe(true);
    expect(button(sheet, 'Bỏ').classList.contains('btn--secondary')).toBe(true);
    expect(sheet.querySelector('button[aria-label="Thao tác khác cho Cá lóc"]')).not.toBeNull();
    expectPlainWords(sheet.textContent);
  });

  it('AC-11: "Dùng" xem trước phần sẽ lấy (hết hạn sớm trước) rồi mới trừ', async () => {
    const { container, api } = await mountFridge();
    button(openDetail(container, 'Cá lóc'), 'Dùng').click();
    const useSheet = topSheet();
    expect(useSheet.querySelector('h2')?.textContent).toBe('Dùng cá lóc');
    const qty = useSheet.querySelector('input')!;
    expect(qty.value).toBe('500');
    typeInto(qty, '300');
    button(useSheet, 'Xem phần sẽ lấy').click();
    await settle();
    expect(api.previewUse).toHaveBeenCalledWith('scope-fam', {
      needs: [{ foodId: 'food-ca', quantity: '300', conversionId: 'conv-g' }]
    });
    expect(api.confirmUse).not.toHaveBeenCalled();
    const preview = topSheet();
    expect(preview.textContent).toContain('hết hạn sớm trước');
    const rows = preview.querySelectorAll('.row');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('hết hạn 11/12');
    expect(rows[0]!.textContent).toContain('200 g');
    expect(rows[1]!.textContent).toContain('100 g');
    expectPlainWords(preview.textContent);

    button(preview, 'Ghi đã dùng').click();
    await settle();
    expect(api.confirmUse).toHaveBeenCalledTimes(1);
    const [scopeId, body, key] = api.confirmUse.mock.calls[0]!;
    expect(scopeId).toBe('scope-fam');
    expect(body).toEqual({
      allocations: [
        { lotId: 'lot-ca-cu-999999', expectedLotVersion: 2, quantity: '200.000000' },
        { lotId: 'lot-ca-44444444', expectedLotVersion: 4, quantity: '100.000000' }
      ],
      expectedInventoryVersion: 7,
      confirmed: true
    });
    expect(String(key)).not.toBe('');
    expect(container.querySelector('.flash')?.textContent).toContain('Đã ghi phần đã dùng');
    expect(dom!.document.body.querySelectorAll('.sheet')).toHaveLength(0);
  });

  it('AC-08: "Bỏ" trong chi tiết: đồ chưa quá hạn không có lựa chọn Hết hạn; Hỏng → OTHER_DISCARD "Hỏng"', async () => {
    const { container, api } = await mountFridge();
    button(openDetail(container, 'Cá lóc'), 'Bỏ').click();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Bỏ cá lóc');
    const labels = sheet.querySelectorAll('label.choice').map((l) => l.textContent);
    expect(labels).toEqual(['Hỏng, dập, có mùi', 'Lý do khác']);
    button(sheet, 'Bỏ 500 g').click();
    await settle();
    expect(api.discardLots).toHaveBeenCalledTimes(1);
    expect(api.discardLots.mock.calls[0]![1]).toEqual({
      allocations: [{ lotId: 'lot-ca-44444444', expectedLotVersion: 4, quantity: '500' }],
      reason: 'OTHER_DISCARD',
      reasonNote: 'Hỏng',
      confirmed: true
    });
  });

  it('AC-08: đồ đã quá hạn: Bỏ mặc định "Hết hạn" → EXPIRED_DISCARD; "Lý do khác" bắt gõ ghi chú', async () => {
    const { container, api } = await mountFridge();
    const detail = openDetail(container, 'Sữa chua');
    // Đồ quá hạn không ghi dùng được (máy chủ chặn): nút chính của bảng là Bỏ.
    expect(detail.querySelectorAll('button').some((b) => b.textContent.trim() === 'Dùng')).toBe(false);
    button(detail, 'Bỏ').click();
    const sheet = topSheet();
    const radios = sheet.querySelectorAll('label.choice input');
    expect(sheet.querySelectorAll('label.choice').map((l) => l.textContent)).toEqual([
      'Hết hạn',
      'Hỏng, dập, có mùi',
      'Lý do khác'
    ]);
    expect(radios[0]!.checked).toBe(true);
    radios[2]!.click();
    button(sheet, 'Bỏ 4 hộp').click();
    await settle();
    expect(api.discardLots).not.toHaveBeenCalled();
    expect(sheet.querySelector('.errbox')?.textContent).toContain('lý do');
    radios[0]!.click();
    button(sheet, 'Bỏ 4 hộp').click();
    await settle();
    expect(api.discardLots.mock.calls[0]![1]).toMatchObject({ reason: 'EXPIRED_DISCARD', reasonNote: 'Hết hạn' });
  });

  it('AC-12: ⋯ có Sửa hạn dùng, Sửa số lượng do nhập sai, Lịch sử dùng và bỏ', async () => {
    const { container, api } = await mountFridge();
    const detail = openDetail(container, 'Cá lóc');
    detail.querySelector('button[aria-label="Thao tác khác cho Cá lóc"]')!.click();
    const menu = topSheet();
    expect(menu.querySelectorAll('.menu__item').map((m) => m.textContent)).toEqual([
      'Sửa hạn dùng',
      'Sửa số lượng do nhập sai',
      'Lịch sử dùng và bỏ'
    ]);

    button(menu, 'Sửa hạn dùng').click();
    const exp = topSheet();
    const dateInput = exp.querySelector('input[type="date"]')!;
    expect(dateInput.value).toBe('2026-12-12');
    typeInto(dateInput, '2026-12-15');
    button(exp, 'Lưu hạn mới').click();
    await settle();
    expect(api.editLot).toHaveBeenCalledWith('scope-fam', 'lot-ca-44444444', {
      expectedVersion: 4,
      expiryDate: '2026-12-15',
      storageLocation: 'Ngăn mát',
      confirmExpired: false,
      reasonNote: null
    });

    openDetail(container, 'Cá lóc').querySelector('button[aria-label="Thao tác khác cho Cá lóc"]')!.click();
    button(topSheet(), 'Sửa số lượng do nhập sai').click();
    const corr = topSheet();
    const [qtyInput, noteInput] = corr.querySelectorAll('input');
    typeInto(qtyInput!, '50');
    typeInto(noteInput!, 'gõ nhầm 50 thành 500');
    button(corr, 'Lưu số lượng').click();
    await settle();
    expect(api.correctLot.mock.calls[0]![1]).toEqual({
      lotId: 'lot-ca-44444444',
      expectedVersion: 4,
      targetBalance: '50',
      reasonNote: 'gõ nhầm 50 thành 500',
      confirmed: true
    });

    openDetail(container, 'Cá lóc').querySelector('button[aria-label="Thao tác khác cho Cá lóc"]')!.click();
    button(topSheet(), 'Lịch sử dùng và bỏ').click();
    await settle();
    const history = topSheet();
    expect(history.querySelector('h2')?.textContent).toBe('Lịch sử: cá lóc');
    const items = history.querySelectorAll('.timeline li').map((li) => li.textContent);
    expect(items).toEqual(['10/12: dùng 200 g', '08/12: cất vào tủ 700 g, từ Đi chợ']);
    expectPlainWords(history.textContent);
  });

  it('AC-12: "Thêm đồ" cất đồ mua ngoài danh sách: chọn tên trong gợi ý, gợi ý hạn theo loại', async () => {
    const { container, api } = await mountFridge();
    button(container, 'Thêm đồ').click();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Thêm đồ vào tủ');
    const name = sheet.querySelector('#fridge-add-name')!;
    typeInto(name, 'thit nac vai');
    expect(sheet.querySelector('#fridge-add-expiry')!.value).toBe('2026-12-13');
    typeInto(sheet.querySelector('#fridge-add-qty')!, '500');
    button(sheet, 'Cất vào tủ').click();
    await settle();
    expect(api.addLot).toHaveBeenCalledTimes(1);
    const [scopeId, body, key] = api.addLot.mock.calls[0]!;
    expect(scopeId).toBe('scope-fam');
    expect(body).toMatchObject({
      foodId: 'food-thit-vai',
      enteredName: 'Thịt nạc vai',
      quantity: '500',
      conversionId: 'conv-g',
      expiryDate: '2026-12-13',
      storageLocation: 'Ngăn mát'
    });
    expect(String(key)).not.toBe('');
    expect(container.querySelector('.flash')?.textContent).toContain('Đã cất thịt nạc vai vào ngăn mát.');
  });

  it('mở từ liên kết #/inventory?lotId=… thì hiện ngay chi tiết món đó', async () => {
    await mountFridge({ initialLotId: 'lot-ca-44444444' });
    expect(topSheet().querySelector('h2')?.textContent).toBe('Cá lóc');
  });
});

describe('Dọn tủ (#/inventory/clean, L6, A4)', () => {
  it('AC-08: route Dọn tủ là màn con của Tủ lạnh; "Dọn tủ" ở Hôm nay trỏ về đây', () => {
    const user = { account: { role: 'USER' } } as unknown as Parameters<typeof resolveRouteForSession>[1];
    expect(ROUTES.clean.hash).toBe('#/inventory/clean');
    expect(ROUTES.clean.title).toBe('Dọn tủ');
    expect(resolveRouteForSession('#/inventory/clean', user)).toBe('clean');
    expect(ROUTE_PARENT.clean).toBe('ui-08');
    expect(USER_MAIN_TABS.find((t) => t.label === 'Tủ lạnh')?.matches).toContain('clean');
    expect(CLEAN_HREF).toBe('#/inventory/clean');
  });

  it('AC-08: gom 3 nhóm Quá hạn / Hôm nay–ngày mai / Trong tuần; mỗi món có Dùng hết và Bỏ', async () => {
    const { container } = await mountClean();
    expect(groupTitles(container)).toEqual(['Đã quá hạn (2)', 'Hôm nay – ngày mai (2)', 'Trong tuần (2)']);
    const rows = container.querySelectorAll('li.crow');
    expect(rows.map((r) => r.querySelector('.row__title')?.textContent)).toEqual([
      'Sữa chua',
      'Bánh mì gối',
      'Đậu phụ',
      'Cá lóc',
      'Thịt ba chỉ',
      'Trứng gà'
    ]);
    for (const row of rows) {
      const labels = row.querySelectorAll('button').map((b) => b.textContent);
      const expired = row.textContent.includes('quá hạn');
      // Đồ quá hạn chỉ bỏ được: máy chủ từ chối ghi dùng đồ đã quá hạn.
      expect(labels).toEqual(expired ? ['Bỏ'] : ['Dùng hết', 'Bỏ']);
    }
    expectPlainWords(container.textContent);
  });

  it('AC-08: "Bỏ tất cả đồ quá hạn" liệt kê để xác nhận, rồi một lần gọi discards lý do Hết hạn', async () => {
    const { container, api } = await mountClean();
    button(container, 'Bỏ tất cả đồ quá hạn').click();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Bỏ 2 món đã quá hạn?');
    expect(rowTitles(sheet)).toEqual(['Sữa chua', 'Bánh mì gối']);
    expect(api.discardLots).not.toHaveBeenCalled();
    const confirm = button(sheet, 'Bỏ 2 món');
    expect(confirm.classList.contains('btn--danger')).toBe(true);
    confirm.click();
    await settle();
    expect(api.discardLots).toHaveBeenCalledTimes(1);
    const [scopeId, body, key] = api.discardLots.mock.calls[0]!;
    expect(scopeId).toBe('scope-fam');
    expect(body).toEqual({
      allocations: [
        { lotId: 'lot-sua-11111111', expectedLotVersion: 3, quantity: '4.000000' },
        { lotId: 'lot-banh-22222222', expectedLotVersion: 5, quantity: '1.000000' }
      ],
      reason: 'EXPIRED_DISCARD',
      reasonNote: 'Hết hạn',
      confirmed: true
    });
    expect(String(key)).not.toBe('');
    expect(container.querySelector('.flash')?.textContent).toContain('Đã bỏ 2 món quá hạn: sữa chua, bánh mì gối.');
  });

  it('AC-08: "Huỷ" ở bước xác nhận không bỏ gì', async () => {
    const { container, api } = await mountClean();
    button(container, 'Bỏ tất cả đồ quá hạn').click();
    button(topSheet(), 'Huỷ').click();
    await settle();
    expect(api.discardLots).not.toHaveBeenCalled();
    expect(dom!.document.body.querySelectorAll('.sheet')).toHaveLength(0);
  });

  it('AC-08: "Dùng hết" ghi dùng toàn bộ phần của món đó một lần', async () => {
    const { container, api } = await mountClean();
    const row = container.querySelectorAll('li.crow').find((r) => r.textContent.includes('Đậu phụ'))!;
    button(row, 'Dùng hết').click();
    await settle();
    expect(api.confirmUse).toHaveBeenCalledTimes(1);
    expect(api.confirmUse.mock.calls[0]![1]).toEqual({
      allocations: [{ lotId: 'lot-dau-33333333', expectedLotVersion: 2, quantity: '2.000000' }],
      expectedInventoryVersion: null,
      confirmed: true
    });
    expect(container.querySelector('.flash')?.textContent).toContain('Đã ghi dùng hết đậu phụ.');
  });

  it('AC-08: lý do bỏ đổi sang mã API theo bảng 6c', () => {
    expect(discardReasonPayload('EXPIRED', '')).toEqual({ reason: 'EXPIRED_DISCARD', reasonNote: 'Hết hạn' });
    expect(discardReasonPayload('SPOILED', '')).toEqual({ reason: 'OTHER_DISCARD', reasonNote: 'Hỏng' });
    expect(discardReasonPayload('SPOILED', ' có mùi ')).toEqual({ reason: 'OTHER_DISCARD', reasonNote: 'có mùi' });
    expect(discardReasonPayload('OTHER', '  Rơi vỡ ')).toEqual({ reason: 'OTHER_DISCARD', reasonNote: 'Rơi vỡ' });
    expect(discardReasonPayload('OTHER', '   ')).toEqual({ error: 'Ghi vài chữ lý do bỏ.' });
  });

  it('AC-07: nút chính "Nấu gì để dùng hết mấy món này?" mở gợi ý ưu tiên các món còn dùng được', async () => {
    const { container } = await mountClean();
    const primary = container.querySelectorAll('.btn--primary');
    expect(primary).toHaveLength(1);
    expect(primary[0]!.textContent).toBe('Nấu gì để dùng hết mấy món này?');
    const href = primary[0]!.getAttribute('href') ?? '';
    expect(href.startsWith('#/recipes/suggestions?')).toBe(true);
    const params = new URLSearchParams(href.slice(href.indexOf('?') + 1));
    expect(params.get('preferFoodIds')?.split(',')).toEqual(['food-dau', 'food-ca', 'food-thit', 'food-trung']);
    expect(params.get('prioritizeExpiry')).toBe('1');
    expect(buildCleanSuggestHash([])).toBe('#/recipes/suggestions?prioritizeExpiry=1');
  });
});

describe('Shell — Dọn tủ là màn con của Tủ lạnh (AC-08, AC-16)', () => {
  it('AC-08: mở #/inventory/clean có nút quay lại, mục Tủ lạnh sáng, hiện các nhóm dọn tủ', async () => {
    dom = installFakeDom('#/inventory/clean');
    const lots = sampleLots();
    const api = new RealApiClient({
      fetchImpl: async (url) => {
        if (url === '/api/v1/auth/session') {
          return jsonResponse({
            account: { accountId: 'acc-1', displayName: 'Minh Anh', role: 'USER', status: 'ACTIVE' },
            expiresAt: '2026-12-31T23:59:59.000Z',
            csrfToken: 'csrf-1',
            currentScopeId: 'scope-fam',
            scopes: [{ scopeId: 'scope-fam', type: 'GROUP', label: 'Gia đình Minh Anh' }]
          });
        }
        if (url.startsWith('/api/v1/scopes/scope-fam/lots?')) {
          const state = new URL(url, 'http://x').searchParams.get('state');
          return jsonResponse(pageOf(lots.filter((l) => l.state === state)));
        }
        if (url.startsWith('/api/v1/')) return jsonResponse(pageOf([]));
        return jsonResponse({ code: 'NOT_FOUND', message: 'Không thấy.' }, 404);
      }
    });
    const shell = new AppShell(dom.root as unknown as HTMLElement, api);
    await shell.start();
    await settle();
    const root = dom.root;
    expect(root.querySelector('.topbar__title')?.textContent).toBe('Dọn tủ');
    expect(root.querySelector('.app')?.classList.contains('no-tabs')).toBe(true);
    const current = root.querySelectorAll('.tab').filter((t) => t.getAttribute('aria-current') === 'page');
    expect(current.map((t) => t.textContent)).toEqual(['Tủ lạnh']);
    expect(root.querySelectorAll('li.crow').length).toBeGreaterThan(0);
    shell.dispose();
  });
});

// ---------------------------------------------------------------------------
// Lượt sửa sau review T05: lời lỗi đời thường, gửi lại sau mất phản hồi, lật trang, ngày VN
// ---------------------------------------------------------------------------

const SERVER_LOT_TEXT = 'Số lượng loại bỏ vượt quá tồn hiện có của lô.';

function http(status: number, code: string, message = SERVER_LOT_TEXT): ApiHttpError {
  return new ApiHttpError(status, { code, message });
}

function errText(root: FakeEl): string {
  return root.querySelector('.errbox')?.textContent ?? '';
}

describe('AC-12: lời lỗi trên màn Tủ lạnh không lộ chữ của máy chủ', () => {
  it('AC-12: mã lỗi đã biết đổi sang câu đời thường; mã lạ dùng câu dự phòng, không dùng lời máy chủ', () => {
    for (const code of ['INSUFFICIENT_STOCK', 'EXPIRED_LOT', 'VERSION_CONFLICT', 'IDEMPOTENCY_MISMATCH']) {
      const text = fridgeErrorText(http(422, code), 'Chưa ghi được.');
      expect(text).not.toContain(SERVER_LOT_TEXT);
      expectPlainWords(text);
    }
    expect(fridgeErrorText(http(422, 'SOMETHING_NEW'), 'Chưa ghi được.')).toBe('Chưa ghi được.');
    expect(fridgeErrorText(new Error('lô hỏng'), 'Chưa ghi được.')).toBe('Chưa ghi được.');
  });

  it('AC-12: Bỏ nhiều hơn lượng đang có thì báo "Tủ chỉ còn …" ngay, không gọi máy chủ', async () => {
    const { container, api } = await mountFridge();
    button(openDetail(container, 'Cá lóc'), 'Bỏ').click();
    const sheet = topSheet();
    typeInto(sheet.querySelector('#discard-qty')!, '600');
    button(sheet, 'Bỏ 600 g').click();
    await settle();
    expect(api.discardLots).not.toHaveBeenCalled();
    expect(errText(sheet)).toBe('Tủ chỉ còn 500 g.');
  });

  it('AC-12: Dùng nhiều hơn lượng đang có thì báo "Tủ chỉ còn …", không xem trước', async () => {
    const { container, api } = await mountFridge();
    button(openDetail(container, 'Cá lóc'), 'Dùng').click();
    const sheet = topSheet();
    typeInto(sheet.querySelector('#use-qty')!, '501');
    button(sheet, 'Xem phần sẽ lấy').click();
    await settle();
    expect(api.previewUse).not.toHaveBeenCalled();
    expect(errText(sheet)).toBe('Tủ chỉ còn 500 g.');
  });

  it('AC-12: máy chủ trả 422 INSUFFICIENT_STOCK ở Bỏ và Dùng thì hiện câu đời thường', async () => {
    const fake = makeApi();
    fake.api.discardLots.mockRejectedValueOnce(http(422, 'INSUFFICIENT_STOCK'));
    fake.api.confirmUse.mockRejectedValueOnce(http(422, 'INSUFFICIENT_STOCK'));
    const { container } = await mountFridge({}, fake);
    button(openDetail(container, 'Cá lóc'), 'Bỏ').click();
    const discard = topSheet();
    button(discard, 'Bỏ 500 g').click();
    await settle();
    expect(errText(discard)).toContain('Tủ không còn đủ lượng này');
    expectPlainWords(errText(discard));
    closeOpenSheets();

    button(openDetail(container, 'Cá lóc'), 'Dùng').click();
    button(topSheet(), 'Xem phần sẽ lấy').click();
    await settle();
    const preview = topSheet();
    button(preview, 'Ghi đã dùng').click();
    await settle();
    expect(errText(preview)).toContain('Tủ không còn đủ lượng này');
    expectPlainWords(errText(preview));
  });

  it('AC-12: Dùng hết, Bỏ tất cả và Thêm đồ cũng không lộ lời máy chủ', async () => {
    const fake = makeApi();
    fake.api.confirmUse.mockRejectedValueOnce(http(422, 'EXPIRED_LOT', 'Lô đã hết hạn.'));
    fake.api.discardLots.mockRejectedValueOnce(http(422, 'INSUFFICIENT_STOCK'));
    const { container } = await mountClean(fake);
    const row = container.querySelectorAll('li.crow').find((r) => r.textContent.includes('Đậu phụ'))!;
    button(row, 'Dùng hết').click();
    await settle();
    const flash = container.querySelector('.flash')?.textContent ?? '';
    expect(flash).toContain('không ghi dùng được');
    expectPlainWords(flash);

    button(container, 'Bỏ tất cả đồ quá hạn').click();
    const sheet = topSheet();
    button(sheet, 'Bỏ 2 món').click();
    await settle();
    expect(errText(sheet)).toContain('Tủ không còn đủ lượng này');
    expectPlainWords(errText(sheet));
    closeOpenSheets();
    dispose?.();
    dispose = null;

    const fake2 = makeApi();
    fake2.api.addLot.mockRejectedValueOnce(http(422, 'VALIDATION_FAILED', 'Dữ liệu lô không hợp lệ.'));
    const fridge = await mountFridge({}, fake2);
    button(fridge.container, 'Thêm đồ').click();
    const add = topSheet();
    typeInto(add.querySelector('#fridge-add-name')!, 'thit nac vai');
    typeInto(add.querySelector('#fridge-add-qty')!, '500');
    button(add, 'Cất vào tủ').click();
    await settle();
    expect(errText(add)).toBe('Chưa cất được món này.');
  });
});

describe('BR-03: mất phản hồi thì gửi lại đúng yêu cầu cũ với cùng khoá', () => {
  it('AC-08: Bỏ — lần hai gửi cùng khoá, cùng nội dung; ô nhập bị khoá', async () => {
    const fake = makeApi();
    fake.api.discardLots.mockRejectedValueOnce(new ApiNetworkError());
    const { container, api } = await mountFridge({}, fake);
    button(openDetail(container, 'Cá lóc'), 'Bỏ').click();
    const sheet = topSheet();
    typeInto(sheet.querySelector('#discard-qty')!, '300');
    button(sheet, 'Bỏ 300 g').click();
    await settle();
    expect(errText(sheet)).toContain('Chưa nhận được trả lời');
    expect(sheet.querySelector('#discard-qty')!.disabled).toBe(true);
    button(sheet, 'Bỏ 300 g').click();
    await settle();
    expect(api.discardLots).toHaveBeenCalledTimes(2);
    expect(api.discardLots.mock.calls[1]![2]).toBe(api.discardLots.mock.calls[0]![2]);
    expect(api.discardLots.mock.calls[1]![1]).toEqual(api.discardLots.mock.calls[0]![1]);
  });

  it('AC-08: Bỏ tất cả đồ quá hạn — gửi lại cùng khoá', async () => {
    const fake = makeApi();
    fake.api.discardLots.mockRejectedValueOnce(new ApiNetworkError());
    const { container, api } = await mountClean(fake);
    button(container, 'Bỏ tất cả đồ quá hạn').click();
    const sheet = topSheet();
    button(sheet, 'Bỏ 2 món').click();
    await settle();
    button(sheet, 'Bỏ 2 món').click();
    await settle();
    expect(api.discardLots).toHaveBeenCalledTimes(2);
    expect(api.discardLots.mock.calls[1]![2]).toBe(api.discardLots.mock.calls[0]![2]);
  });

  it('AC-08: Dùng hết — bấm lại sau mất phản hồi gửi cùng khoá', async () => {
    const fake = makeApi();
    fake.api.confirmUse.mockRejectedValueOnce(new ApiNetworkError());
    const { container, api } = await mountClean(fake);
    const row = (): FakeEl => container.querySelectorAll('li.crow').find((r) => r.textContent.includes('Đậu phụ'))!;
    button(row(), 'Dùng hết').click();
    await settle();
    expect(container.querySelector('.flash')?.textContent).toContain('Chưa nhận được trả lời');
    button(row(), 'Dùng hết').click();
    await settle();
    expect(api.confirmUse).toHaveBeenCalledTimes(2);
    expect(api.confirmUse.mock.calls[1]![2]).toBe(api.confirmUse.mock.calls[0]![2]);
  });

  it('AC-11: Dùng — mất phản hồi thì gửi lại cùng khoá và ẩn "Sửa lượng"', async () => {
    const fake = makeApi();
    fake.api.confirmUse.mockRejectedValueOnce(new ApiNetworkError());
    const { container, api } = await mountFridge({}, fake);
    button(openDetail(container, 'Cá lóc'), 'Dùng').click();
    button(topSheet(), 'Xem phần sẽ lấy').click();
    await settle();
    const sheet = topSheet();
    button(sheet, 'Ghi đã dùng').click();
    await settle();
    expect(sheet.querySelectorAll('button').some((b) => b.textContent.trim() === 'Sửa lượng')).toBe(false);
    button(sheet, 'Ghi đã dùng').click();
    await settle();
    expect(api.confirmUse).toHaveBeenCalledTimes(2);
    expect(api.confirmUse.mock.calls[1]![2]).toBe(api.confirmUse.mock.calls[0]![2]);
  });

  it('AC-11: Dùng — tủ vừa đổi (409) thì tính lại phần sẽ lấy và gửi với khoá mới', async () => {
    const fake = makeApi();
    fake.api.confirmUse.mockRejectedValueOnce(http(409, 'VERSION_CONFLICT', 'Phiên bản lô đã thay đổi.'));
    const { container, api } = await mountFridge({}, fake);
    button(openDetail(container, 'Cá lóc'), 'Dùng').click();
    button(topSheet(), 'Xem phần sẽ lấy').click();
    await settle();
    const sheet = topSheet();
    button(sheet, 'Ghi đã dùng').click();
    await settle();
    expect(api.previewUse).toHaveBeenCalledTimes(2);
    expect(errText(sheet)).toContain('tính lại phần sẽ lấy');
    expectPlainWords(errText(sheet));
    button(sheet, 'Ghi đã dùng').click();
    await settle();
    expect(api.confirmUse).toHaveBeenCalledTimes(2);
    expect(api.confirmUse.mock.calls[1]![2]).not.toBe(api.confirmUse.mock.calls[0]![2]);
  });

  it('AC-12: Thêm đồ — mất phản hồi thì khoá ô, lưu yêu cầu theo tài khoản; mở lại gửi đúng khoá cũ', async () => {
    const storage = memStorage();
    const fake = makeApi();
    fake.api.addLot.mockRejectedValueOnce(new ApiNetworkError());
    const { container, api } = await mountFridge({ storage }, fake);
    button(container, 'Thêm đồ').click();
    const sheet = topSheet();
    typeInto(sheet.querySelector('#fridge-add-name')!, 'thit nac vai');
    typeInto(sheet.querySelector('#fridge-add-qty')!, '500');
    button(sheet, 'Cất vào tủ').click();
    await settle();
    expect(errText(sheet)).toContain('Chưa nhận được trả lời');
    expect(sheet.querySelector('#fridge-add-qty')!.disabled).toBe(true);
    expect(storage.map.has(pendingAddStorageKey('acc-1', 'scope-fam'))).toBe(true);

    // Đóng bảng (hoặc tải lại trang), mở lại: còn nguyên yêu cầu cũ.
    closeOpenSheets();
    button(container, 'Thêm đồ').click();
    const again = topSheet();
    expect(again.textContent).toContain('chưa nhận được trả lời');
    expect(again.querySelector('#fridge-add-qty')!.value).toBe('500');
    button(again, 'Cất vào tủ').click();
    await settle();
    expect(api.addLot).toHaveBeenCalledTimes(2);
    expect(api.addLot.mock.calls[1]![2]).toBe(api.addLot.mock.calls[0]![2]);
    expect(api.addLot.mock.calls[1]![1]).toEqual(api.addLot.mock.calls[0]![1]);
    expect(storage.map.size).toBe(0);
  });
});

describe('Tải tủ: lật trang, chưa hiện hết, danh mục lỗi', () => {
  it('AC-08: một nhóm hạn quá 100 món thì lật sang trang 2 của đúng trạng thái đó', async () => {
    const fake = makeApi();
    const many = Array.from({ length: 150 }, (_, i) =>
      lot({ lotId: `lot-v-${String(i).padStart(8, '0')}`, enteredName: `Món ${i}`, expiryDate: '2027-01-01' })
    );
    fake.api.listLots.mockImplementation(async (_s: string, q: { state?: string; page?: number }) => {
      if (q.state !== 'VALID') return pageOf<LotViewDto>([]);
      const page = q.page ?? 1;
      return { ...pageOf(many.slice((page - 1) * 100, page * 100)), page, total: many.length };
    });
    const { container, api } = await mountFridge({}, fake);
    expect(api.listLots.mock.calls.map((c) => c[1])).toContainEqual({ state: 'VALID', page: 2, pageSize: 100 });
    expect(container.querySelectorAll('.row')).toHaveLength(150);
    expect(container.textContent).not.toContain('Chưa hiện hết');
  });

  it('AC-08: quá 10 trang thì báo "Chưa hiện hết"', async () => {
    const fake = makeApi();
    fake.api.listLots.mockImplementation(async (_s: string, q: { state?: string; page?: number }) => {
      if (q.state !== 'VALID') return pageOf<LotViewDto>([]);
      const page = q.page ?? 1;
      const items = [lot({ lotId: `lot-p-${page}`, enteredName: `Món ${page}`, expiryDate: '2027-01-01' })];
      return { ...pageOf(items), page, total: 5000 };
    });
    const { container, api } = await mountFridge({}, fake);
    expect(api.listLots).toHaveBeenCalledTimes(12);
    expect(container.textContent).toContain('Chưa hiện hết');
  });

  it('AC-12: danh mục tải không được thì báo, không im lặng', async () => {
    const fake = makeApi();
    fake.api.lookupActiveOptions.mockRejectedValue(new ApiNetworkError());
    const { container } = await mountFridge({}, fake);
    expect(container.textContent).toContain('Chưa tải được tên đơn vị');
    expect(container.querySelectorAll('.row')).toHaveLength(7);
  });
});

describe('Ngày theo giờ Việt Nam và Sửa hạn về ngày đã qua', () => {
  it('AC-08: không truyền "hôm nay" thì lấy theo giờ Việt Nam, và tính lại sau mỗi lần tải', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 18:30 UTC ngày 11/12 = 01:30 ngày 12/12 giờ Việt Nam.
    vi.setSystemTime(new Date('2026-12-11T18:30:00.000Z'));
    const { container } = await mountFridge({ today: undefined });
    const ca = (): FakeEl => container.querySelectorAll('.row').find((r) => r.textContent.includes('Cá lóc'))!;
    expect(ca().textContent).toContain('hết hạn hôm nay');

    vi.setSystemTime(new Date('2026-12-12T18:30:00.000Z'));
    button(openDetail(container, 'Trứng gà'), 'Bỏ').click();
    button(topSheet(), 'Bỏ 8 g').click();
    await settle();
    expect(ca().textContent).toContain('quá hạn 1 ngày');
  });

  it('AC-12: Sửa hạn về ngày đã qua phải ghi lý do, rồi gửi kèm xác nhận', async () => {
    const { container, api } = await mountFridge();
    openDetail(container, 'Cá lóc').querySelector('button[aria-label="Thao tác khác cho Cá lóc"]')!.click();
    button(topSheet(), 'Sửa hạn dùng').click();
    const sheet = topSheet();
    typeInto(sheet.querySelector('#expiry-date')!, '2026-12-05');
    button(sheet, 'Lưu hạn mới').click();
    await settle();
    expect(api.editLot).not.toHaveBeenCalled();
    expect(errText(sheet)).toContain('Ngày này đã qua');
    typeInto(sheet.querySelector('#expiry-note')!, 'lúc cất ghi nhầm');
    button(sheet, 'Lưu hạn mới').click();
    await settle();
    expect(api.editLot).toHaveBeenCalledWith('scope-fam', 'lot-ca-44444444', {
      expectedVersion: 4,
      expiryDate: '2026-12-05',
      storageLocation: 'Ngăn mát',
      confirmExpired: true,
      reasonNote: 'lúc cất ghi nhầm'
    });
  });
});

describe('Dọn dữ liệu: lọc trùng khi gộp, xoá yêu cầu chờ khi đăng xuất', () => {
  it('AC-08: món đổi trạng thái giữa hai lần gọi (có ở cả EXPIRING và VALID) chỉ hiện một lần', async () => {
    const fake = makeApi();
    const ca = lot({ lotId: 'lot-ca-44444444', enteredName: 'Cá lóc', expiryDate: '2026-12-12' });
    fake.api.listLots.mockImplementation(async (_s: string, q: { state?: string }) =>
      pageOf(q.state === 'EXPIRED' ? [] : [{ ...ca, state: q.state === 'VALID' ? 'VALID' : 'EXPIRING' } as LotViewDto])
    );
    const res = await loadActiveLots(fake.client, 'scope-fam');
    expect(res.lots.map((l) => l.lotId)).toEqual(['lot-ca-44444444']);
  });

  // Đổi sau review T07: đăng xuất KHÔNG còn gọi clearPendingAdds (giữ khoá chống lặp, BR-03 — xem decisions.md);
  // test này chỉ còn kiểm hàm dọn, hành vi đăng xuất nằm ở v4-account-notifications.test.ts.
  it('AC-12: clearPendingAdds xoá mọi yêu cầu Thêm đồ đang chờ, giữ khoá khác (hàm dọn, đăng xuất không gọi)', () => {
    const map = new Map<string, string>([
      ['dctl:fridge-add-pending:acc-1:scope-fam', '{}'],
      ['dctl:fridge-add-pending:acc-2:scope-x', '{}'],
      ['dctl:stow-pending:acc-1:L1', '[]']
    ]);
    const storage = {
      get length() {
        return map.size;
      },
      key: (i: number) => [...map.keys()][i] ?? null,
      removeItem: (k: string) => void map.delete(k)
    };
    clearPendingAdds(storage);
    expect([...map.keys()]).toEqual(['dctl:stow-pending:acc-1:L1']);
    clearPendingAdds(null);
  });
});
