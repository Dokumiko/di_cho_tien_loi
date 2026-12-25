/**
 * Pha 5 — sửa sau review toàn bộ T01–T08:
 * - C1: đơn vị quy đổi "Kilogam (kg → g)", "Lít (l → ml)" hiện là "kg", "l" ở Đi chợ và Cất vào tủ (AC-12).
 * - C2/N1: Đi chợ, Danh sách, Cất vào tủ không bao giờ hiện lời của máy chủ (AC-12); một hàm dịch lỗi chung.
 * - N2/G6: một câu chung khi mất phản hồi; tạo danh sách / thêm món mất phản hồi thì tải lại trước.
 * - N7: Danh sách mới kiểm tên tối đa 120 ký tự.
 * - G1: một bảng xác nhận dùng chung.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type CatalogOptionDto
} from '../../../src/presentation/web/client/api-client.js';
import {
  NETWORK_TEXT,
  UNSURE_RELOAD_TEXT,
  UNSURE_TEXT,
  plainErrorText
} from '../../../src/presentation/web/client/components.js';
import { formatQtyFor, mountUi05Lists, unitFor } from '../../../src/presentation/web/client/ui-05-lists.js';
import { mountUi06ListDetail, tickStorageKey } from '../../../src/presentation/web/client/ui-06-list-detail.js';
import { closeOpenSheets, openConfirmSheet } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, makeEvent, type FakeEl, type InstalledDom } from './support/fake-dom.js';
import { CONVERSIONS, item, makeFakeShop, memoryStorage, sampleList, type FakeShop } from './support/fake-shop.js';

/** Câu máy chủ thật (shopping-service): không được lọt ra màn. */
const SERVER_SCOPE_MSG = 'Danh sách đã có giao dịch mua, không thể đổi phạm vi.';
const SERVER_KEY_MSG = 'Khoá đã dùng cho nội dung khác.';

const CONV_KG: CatalogOptionDto = {
  id: 'conv-kg',
  label: 'Kilogam (kg → g)',
  fromUnitId: 'u-kg',
  standardUnitId: 'u-g',
  dimensionCode: 'MASS'
};
const CONV_L: CatalogOptionDto = {
  id: 'conv-l',
  label: 'Lít (l → ml)',
  fromUnitId: 'u-l',
  standardUnitId: 'u-ml',
  dimensionCode: 'VOLUME'
};
const ALL_CONVERSIONS = [...CONVERSIONS, CONV_KG, CONV_L];

let dom: InstalledDom | null = null;
let disposeView: (() => void) | null = null;

afterEach(() => {
  disposeView?.();
  disposeView = null;
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await flushAsync();
}

function button(root: FakeEl, text: string): FakeEl {
  const found = root.querySelectorAll('button').find((b) => b.textContent.trim() === text);
  if (!found) throw new Error(`Không thấy nút "${text}"`);
  return found;
}

function topSheet(): FakeEl {
  const sheets = dom!.document.body.querySelectorAll('.sheet');
  const top = sheets[sheets.length - 1];
  if (!top) throw new Error('Không có bảng trượt nào đang mở');
  return top;
}

function withUnits(shop: FakeShop): FakeShop {
  const base = shop.fns.lookupActiveOptions.getMockImplementation()!;
  shop.fns.lookupActiveOptions.mockImplementation(async (q: { kind: string }) =>
    q.kind === 'CONVERSION'
      ? { items: ALL_CONVERSIONS, page: 1, pageSize: 100, total: ALL_CONVERSIONS.length, capturedAt: '' }
      : base(q)
  );
  return shop;
}

function shopWithKgAndLitre(): FakeShop {
  const list = sampleList();
  return withUnits(
    makeFakeShop({
      ...list,
      items: [
        ...list.items,
        item({ itemId: 'i5', enteredName: 'Gạo', categoryId: 'cat-other', quantity: '1.500000', conversionId: 'conv-kg', unitId: 'u-kg' }),
        item({ itemId: 'i6', enteredName: 'Sữa tươi', categoryId: 'cat-other', quantity: '2', conversionId: 'conv-l', unitId: 'u-l' })
      ]
    })
  );
}

async function mountDetail(shop: FakeShop, storage = memoryStorage()): Promise<FakeEl> {
  if (!dom) dom = installFakeDom('#/lists/detail?listId=L1');
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  disposeView?.();
  disposeView = mountUi06ListDetail({
    container: container as unknown as HTMLElement,
    api: shop.api,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình Minh Anh',
    isGroupScope: true,
    availableScopes: [
      { scopeId: 'scope-fam', type: 'GROUP', label: 'Gia đình Minh Anh' },
      { scopeId: 'scope-me', type: 'PERSONAL', label: 'Cá nhân' }
    ],
    listId: 'L1',
    currentAccountId: 'acc-me',
    storage,
    today: '2026-12-11',
    pollIntervalMs: 60_000,
    onBackToLists: vi.fn(),
    onOpenLot: vi.fn(),
    onScopeChanged: vi.fn(),
    onStowed: vi.fn()
  });
  await settle();
  return container;
}

function qtyOf(container: FakeEl, name: string): string {
  const li = container.querySelectorAll('li.item').find((r) => r.querySelector('.item__name')?.textContent === name);
  if (!li) throw new Error(`Không thấy dòng "${name}"`);
  return li.querySelector('.item__qty')?.textContent ?? '';
}

// ---------------------------------------------------------------------------
// C1 — đơn vị
// ---------------------------------------------------------------------------

describe('C1 — đơn vị quy đổi hiện ký hiệu (AC-12)', () => {
  it('AC-12: unitFor / formatQtyFor đọc nhãn "Kilogam (kg → g)", "Lít (l → ml)" thành kg, l', () => {
    expect(unitFor('conv-kg', ALL_CONVERSIONS)).toBe('kg');
    expect(unitFor('conv-l', ALL_CONVERSIONS)).toBe('l');
    expect(unitFor('conv-bo', ALL_CONVERSIONS)).toBe('bó');
    expect(unitFor('không-có', ALL_CONVERSIONS)).toBe('');
    expect(formatQtyFor('1.500000', 'conv-kg', ALL_CONVERSIONS)).toBe('1.5 kg');
    expect(formatQtyFor('2', 'conv-l', ALL_CONVERSIONS)).toBe('2 l');
  });

  it('AC-12: dòng Đi chợ hiện "1.5 kg", "2 l"; ô chọn đơn vị không hiện nguyên nhãn máy chủ', async () => {
    const container = await mountDetail(shopWithKgAndLitre());
    expect(qtyOf(container, 'Gạo')).toBe('1.5 kg');
    expect(qtyOf(container, 'Sữa tươi')).toBe('2 l');

    const gao = container.querySelectorAll('li.item').find((r) => r.querySelector('.item__name')?.textContent === 'Gạo')!;
    gao.querySelector('button.item__body')!.click();
    const options = topSheet().querySelector('#item-conv')!.querySelectorAll('option').map((o) => o.textContent);
    expect(options).toEqual(['g', 'bó', 'khúc', 'kg', 'l', 'Tạo đơn vị mới…']);
  });

  it('AC-12: màn Cất vào tủ hiện "1.5 kg", "2 l" và ô chọn đơn vị chỉ có ký hiệu', async () => {
    const storage = memoryStorage();
    storage.setItem(tickStorageKey('acc-me', 'L1'), JSON.stringify(['i5', 'i6']));
    const container = await mountDetail(shopWithKgAndLitre(), storage);
    button(container, 'Cất vào tủ (2 món)').click();
    await settle();
    const rows = container.querySelectorAll('ul.list .row');
    const value = (title: string): string =>
      rows.find((r) => r.querySelector('.row__title')?.textContent === title)?.querySelector('.row__value')?.textContent ?? '';
    expect(value('Gạo').startsWith('1.5 kg')).toBe(true);
    expect(value('Sữa tươi').startsWith('2 l')).toBe(true);
    expect(container.textContent).not.toContain('→');

    rows.find((r) => r.querySelector('.row__title')?.textContent === 'Gạo')!.click();
    const labels = topSheet().querySelectorAll('option').map((o) => o.textContent);
    expect(labels).toContain('kg');
    expect(labels.some((l) => l.includes('(') || l.includes('→'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// N1 — một hàm dịch lỗi
// ---------------------------------------------------------------------------

describe('N1 — plainErrorText (AC-12)', () => {
  const http = (status: number, code = 'X', retryAfterSec?: number): ApiHttpError =>
    new ApiHttpError(status, { code, message: SERVER_SCOPE_MSG }, retryAfterSec);

  it('AC-12: mạng, 401, 403, 404, 409 thành câu thường, không bao giờ là lời máy chủ', () => {
    expect(plainErrorText(new ApiNetworkError(SERVER_SCOPE_MSG), 'Dự phòng.')).toBe(NETWORK_TEXT);
    for (const status of [401, 403, 404, 409]) {
      const text = plainErrorText(http(status), 'Dự phòng.');
      expect(text).not.toContain(SERVER_SCOPE_MSG);
      expect(text).not.toBe('Dự phòng.');
    }
  });

  it('AC-12: 429 nêu số giây khi máy chủ báo retryAfterSec', () => {
    expect(plainErrorText(http(429, 'RATE_LIMITED', 42), 'x')).toContain('42 giây');
    expect(plainErrorText(http(429), 'x')).not.toContain('undefined');
  });

  it('AC-12: mã riêng của màn và câu riêng theo trạng thái thắng câu chung; lỗi lạ dùng câu dự phòng', () => {
    expect(plainErrorText(http(409, 'IDEMPOTENCY_MISMATCH'), 'x', { codes: { IDEMPOTENCY_MISMATCH: 'Riêng.' } })).toBe('Riêng.');
    expect(plainErrorText(http(403), 'x', { status: { 403: 'Không còn quyền.' } })).toBe('Không còn quyền.');
    expect(plainErrorText(http(422), 'Dự phòng.')).toBe('Dự phòng.');
    expect(plainErrorText(http(500), 'Dự phòng.')).toBe('Dự phòng.');
    expect(plainErrorText(new Error(SERVER_SCOPE_MSG), 'Dự phòng.')).toBe('Dự phòng.');
    expect(plainErrorText(http(422, 'constructor'), 'Dự phòng.', { codes: {} })).toBe('Dự phòng.');
  });
});

// ---------------------------------------------------------------------------
// C2 — không hiện lời máy chủ ở Đi chợ, Danh sách, Cất vào tủ
// ---------------------------------------------------------------------------

async function mountLists(api: Record<string, unknown>): Promise<{ container: FakeEl; onOpenList: ReturnType<typeof vi.fn> }> {
  dom = installFakeDom('#/lists');
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  const onOpenList = vi.fn();
  disposeView = mountUi05Lists({
    container: container as unknown as HTMLElement,
    api: api as unknown as ApiClient,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình Minh Anh',
    today: '2026-12-11',
    onOpenList
  });
  await settle();
  return { container, onOpenList };
}

function fillNewList(sheet: FakeEl, name: string): void {
  sheet.querySelector('#new-name')!.value = name;
  sheet.querySelector('#new-date')!.value = '2026-12-14';
  sheet.querySelector('#new-first')!.value = 'Rau muống';
}

describe('C2 — màn Đi chợ (ui-05) không hiện lời máy chủ (AC-12)', () => {
  it('AC-12: tải danh sách lỗi thì báo câu thường', async () => {
    const shop = makeFakeShop();
    const { container } = await mountLists({
      ...shop.fns,
      listShoppingLists: vi.fn(async () => {
        throw new ApiHttpError(500, { code: 'INTERNAL', message: SERVER_SCOPE_MSG });
      })
    });
    expect(container.querySelector('.errbox')?.textContent).toBe('Không tải được danh sách đi chợ.');
  });

  it('AC-12: tạo danh sách bị máy chủ từ chối thì bảng báo câu thường', async () => {
    const shop = makeFakeShop();
    const { container } = await mountLists({
      ...shop.fns,
      listShoppingLists: vi.fn(async () => ({ items: [], page: 1, pageSize: 100, total: 0, capturedAt: '' })),
      createShoppingList: vi.fn(async () => {
        throw new ApiHttpError(422, { code: 'VALIDATION_FAILED', message: SERVER_SCOPE_MSG });
      })
    });
    button(container, 'Danh sách mới').click();
    const sheet = topSheet();
    fillNewList(sheet, 'Chợ tuần sau');
    button(sheet, 'Tạo danh sách').click();
    await settle();
    const err = sheet.querySelector('.errbox')?.textContent ?? '';
    expect(err).not.toContain(SERVER_SCOPE_MSG);
    expect(err).toContain('Chưa tạo được danh sách');
  });

  it('N7: tên danh sách quá 120 ký tự bị chặn trước khi gửi (validateCreateListDraft)', async () => {
    const shop = makeFakeShop();
    const createShoppingList = vi.fn();
    const { container } = await mountLists({
      ...shop.fns,
      listShoppingLists: vi.fn(async () => ({ items: [], page: 1, pageSize: 100, total: 0, capturedAt: '' })),
      createShoppingList
    });
    button(container, 'Danh sách mới').click();
    const sheet = topSheet();
    fillNewList(sheet, 'a'.repeat(121));
    button(sheet, 'Tạo danh sách').click();
    await settle();
    expect(createShoppingList).not.toHaveBeenCalled();
    expect(sheet.querySelector('.errbox')?.textContent).toBe('Tên danh sách phải từ 1 đến 120 ký tự.');
  });

  it('G6: tạo danh sách mất phản hồi thì đóng bảng, tải lại danh sách rồi mới báo', async () => {
    const shop = makeFakeShop();
    const listShoppingLists = vi.fn(async () => ({ items: [], page: 1, pageSize: 100, total: 0, capturedAt: '' }));
    const { container } = await mountLists({
      ...shop.fns,
      listShoppingLists,
      createShoppingList: vi.fn(async () => {
        throw new ApiNetworkError();
      })
    });
    button(container, 'Danh sách mới').click();
    fillNewList(topSheet(), 'Chợ tuần sau');
    button(topSheet(), 'Tạo danh sách').click();
    await settle();
    expect(dom!.document.body.querySelectorAll('.sheet')).toHaveLength(0);
    expect(listShoppingLists).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain(UNSURE_RELOAD_TEXT);
  });
});

describe('C2 — màn một danh sách (ui-06) không hiện lời máy chủ (AC-12)', () => {
  it('AC-12: chia sẻ sang nhóm khác bị máy chủ từ chối thì báo câu thường', async () => {
    const shop = makeFakeShop();
    shop.fns.changeShoppingListScope.mockRejectedValue(
      new ApiHttpError(422, { code: 'LIST_HAS_PURCHASES', message: SERVER_SCOPE_MSG })
    );
    const container = await mountDetail(shop);
    container.querySelector('.head button[aria-label="Thao tác danh sách"]')!.click();
    button(topSheet(), 'Chia sẻ sang nhóm khác').click();
    await settle();
    const sheet = topSheet();
    sheet.querySelector('#share-detach')!.click();
    button(sheet, 'Chia sẻ').click();
    await settle();
    const err = sheet.querySelector('.errbox')?.textContent ?? '';
    expect(err).not.toContain(SERVER_SCOPE_MSG);
    expect(err).toContain('Chưa chia sẻ được');
  });

  it('AC-12: xem trước chia sẻ, ẩn danh sách, thêm món, tải danh sách lỗi đều không hiện lời máy chủ', async () => {
    const shop = makeFakeShop();
    const reject = (): never => {
      throw new ApiHttpError(422, { code: 'SOMETHING', message: SERVER_SCOPE_MSG });
    };
    shop.fns.previewShoppingListScopeChange.mockImplementation(async () => reject());
    shop.fns.hideShoppingList.mockImplementation(async () => reject());
    shop.fns.addShoppingItem.mockImplementation(async () => reject());
    const container = await mountDetail(shop);

    container.querySelector('.head button[aria-label="Thao tác danh sách"]')!.click();
    button(topSheet(), 'Chia sẻ sang nhóm khác').click();
    await settle();
    expect(topSheet().textContent).not.toContain(SERVER_SCOPE_MSG);
    expect(topSheet().querySelector('.errbox')?.textContent).toContain('Chưa kiểm tra được');
    closeOpenSheets();

    container.querySelector('.head button[aria-label="Thao tác danh sách"]')!.click();
    button(topSheet(), 'Ẩn danh sách').click();
    button(topSheet(), 'Ẩn danh sách').click();
    await settle();
    expect(topSheet().textContent).not.toContain(SERVER_SCOPE_MSG);
    expect(topSheet().querySelector('.errbox')?.textContent).toContain('Chưa ẩn được danh sách');
    closeOpenSheets();

    const form = container.querySelector('form.addrow')!;
    form.querySelector('input')!.value = 'Hành tím';
    form.dispatchEvent(makeEvent('submit', form));
    await settle();
    expect(container.textContent).not.toContain(SERVER_SCOPE_MSG);
    expect(container.querySelector('.flash p')?.textContent).toContain('Chưa thêm được món');

    disposeView?.();
    const broken = makeFakeShop();
    broken.fns.getShoppingList.mockImplementation(async () => reject());
    const again = await mountDetail(broken);
    expect(again.querySelector('.errbox')?.textContent).toBe('Không tải được danh sách.');
  });

  it('G6: thêm món mất phản hồi thì tải lại danh sách rồi báo, ô gõ để trống để không thêm trùng', async () => {
    const shop = makeFakeShop();
    shop.fns.addShoppingItem.mockRejectedValue(new ApiNetworkError());
    const container = await mountDetail(shop);
    const before = shop.fns.getShoppingList.mock.calls.length;
    const form = container.querySelector('form.addrow')!;
    form.querySelector('input')!.value = 'Hành tím';
    form.dispatchEvent(makeEvent('submit', form));
    await settle();
    expect(shop.fns.getShoppingList.mock.calls.length).toBeGreaterThan(before);
    expect(container.querySelector('.flash p')?.textContent).toBe(UNSURE_RELOAD_TEXT);
    expect(container.querySelector('form.addrow input')?.value).toBe('');
  });
});

describe('C2 — màn Cất vào tủ (ui-07) không hiện lời máy chủ (AC-12, BR-03)', () => {
  async function stowOne(shop: FakeShop): Promise<FakeEl> {
    const storage = memoryStorage();
    storage.setItem(tickStorageKey('acc-me', 'L1'), JSON.stringify(['i1']));
    const container = await mountDetail(shop, storage);
    button(container, 'Cất vào tủ (1 món)').click();
    await settle();
    container.querySelector('label.check input')!.click();
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    return container;
  }

  it('AC-12: 409 IDEMPOTENCY_MISMATCH báo câu thường theo tên món, không hiện lời máy chủ', async () => {
    const shop = makeFakeShop();
    shop.faults.set('i1', ['idempotency-mismatch']);
    const container = await stowOne(shop);
    const err = container.querySelector('.errbox')?.textContent ?? '';
    expect(err).toContain('Chưa cất được Rau muống:');
    expect(err).not.toContain(SERVER_KEY_MSG);
  });

  it('AC-12: 422 của máy chủ báo câu dự phòng, không hiện lời máy chủ', async () => {
    const shop = makeFakeShop();
    shop.faults.set('i1', ['http-422']);
    const container = await stowOne(shop);
    const err = container.querySelector('.errbox')?.textContent ?? '';
    expect(err).toContain('Chưa cất được Rau muống:');
    expect(err).not.toContain('Hạn dùng không hợp lệ.');
  });

  it('N2: mất phản hồi dùng câu chung UNSURE_TEXT', async () => {
    const shop = makeFakeShop();
    shop.faults.set('i1', ['network-before-commit']);
    const container = await stowOne(shop);
    expect(container.querySelector('.errbox')?.textContent).toContain(`Chưa cất được Rau muống: ${UNSURE_TEXT}`);
  });
});

// ---------------------------------------------------------------------------
// G1 — bảng xác nhận dùng chung
// ---------------------------------------------------------------------------

describe('G1 — openConfirmSheet', () => {
  it('UC-05: lỗi thì giữ bảng và hiện lỗi trong bảng; xong thì đóng và trả câu báo', async () => {
    dom = installFakeDom('#/x');
    const results = [{ done: false as const, error: 'Chưa được.' }, { done: true as const, message: 'Đã xong.' }];
    const onDone = vi.fn();
    openConfirmSheet({
      title: 'Ẩn món này?',
      lead: 'Món sẽ không hiện nữa.',
      confirm: 'Ẩn món',
      danger: true,
      run: async () => results.shift()!,
      onDone
    });
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Ẩn món này?');
    expect(sheet.querySelector('.lead')?.textContent).toBe('Món sẽ không hiện nữa.');
    expect(sheet.querySelector('.btn--danger')?.textContent).toBe('Ẩn món');
    button(sheet, 'Ẩn món').click();
    await settle();
    expect(sheet.querySelector('.errbox')?.textContent).toBe('Chưa được.');
    expect(onDone).not.toHaveBeenCalled();
    button(sheet, 'Ẩn món').click();
    await settle();
    expect(onDone).toHaveBeenCalledWith('Đã xong.');
    expect(dom.document.body.querySelectorAll('.sheet')).toHaveLength(0);
  });
});
