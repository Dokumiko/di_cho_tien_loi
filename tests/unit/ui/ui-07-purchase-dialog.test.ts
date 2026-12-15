/**
 * Màn "Cất vào tủ" (ui-07, thay hộp thoại xác nhận mua cũ — spec UC-06, AC-04, AC-04b, GT-04, BR-03).
 * Hai test của hộp thoại cũ được giữ ý nghĩa:
 * - 409 VERSION_CONFLICT: trước đây đóng hộp thoại và tải lại; nay màn cất tải lại danh sách rồi gửi lại món đó.
 * - 409 IDEMPOTENCY_MISMATCH: không bao giờ tự đổi khoá (PurchaseSubmissionController).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiHttpError, ApiNetworkError, type ApiClient } from '../../../src/presentation/web/client/api-client.js';
import { mountUi06ListDetail, pendingStowKey, tickStorageKey } from '../../../src/presentation/web/client/ui-06-list-detail.js';
import {
  PurchaseSubmissionController,
  suggestStowDefaults
} from '../../../src/presentation/web/client/ui-07-purchase-dialog.js';
import { UNSURE_TEXT } from '../../../src/presentation/web/client/components.js';
import { closeOpenSheets, countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, type FakeEl, type InstalledDom } from './support/fake-dom.js';
import { item, makeFakeShop, memoryStorage, sampleList, type FakeShop } from './support/fake-shop.js';

let dom: InstalledDom | null = null;
let disposeView: (() => void) | null = null;

afterEach(() => {
  disposeView?.();
  disposeView = null;
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

function button(root: FakeEl, text: string): FakeEl {
  const found = root.querySelectorAll('button').find((b) => b.textContent.trim() === text);
  if (!found) throw new Error(`Không thấy nút "${text}"`);
  return found;
}

function topSheet(): FakeEl {
  const sheets = dom!.document.body.querySelectorAll('.sheet');
  return sheets[sheets.length - 1]!;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await flushAsync();
}

interface StowHarness {
  readonly container: FakeEl;
  readonly shop: FakeShop;
  readonly storage: ReturnType<typeof memoryStorage>;
  readonly onStowed: ReturnType<typeof vi.fn>;
}

/** Mở danh sách với các món đã tích rồi bấm "Cất vào tủ (n món)". */
async function openStow(ticked: string[], shop: FakeShop = makeFakeShop(), storage = memoryStorage()): Promise<StowHarness> {
  storage.setItem(tickStorageKey('acc-me', 'L1'), JSON.stringify(ticked));
  return mountAndStow(ticked.length, shop, storage);
}

/** Mở (lại) màn danh sách như khi tải lại trang, dùng dấu tích đang lưu, rồi bấm Cất vào tủ. */
async function mountAndStow(count: number, shop: FakeShop, storage: ReturnType<typeof memoryStorage>): Promise<StowHarness> {
  disposeView?.();
  closeOpenSheets();
  dom?.cleanup();
  dom = installFakeDom('#/lists/detail?listId=L1');
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  const onStowed = vi.fn();
  disposeView = mountUi06ListDetail({
    container: container as unknown as HTMLElement,
    api: shop.api,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình Minh Anh',
    isGroupScope: true,
    availableScopes: [{ scopeId: 'scope-fam', type: 'GROUP', label: 'Gia đình Minh Anh' }],
    listId: 'L1',
    currentAccountId: 'acc-me',
    storage,
    today: '2026-12-11',
    pollIntervalMs: 60_000,
    onBackToLists: vi.fn(),
    onOpenLot: vi.fn(),
    onScopeChanged: vi.fn(),
    onStowed
  });
  await settle();
  button(container, `Cất vào tủ (${count} món)`).click();
  await settle();
  return { container, shop, storage, onStowed };
}

function stowRows(container: FakeEl): FakeEl[] {
  return container.querySelectorAll('ul.list .row');
}

function rowByTitle(container: FakeEl, title: string): FakeEl {
  const row = stowRows(container).find((r) => r.querySelector('.row__title')?.textContent === title);
  if (!row) throw new Error(`Không thấy dòng "${title}"`);
  return row;
}

function checkExpiryBox(container: FakeEl): void {
  container.querySelector('label.check input')!.click();
}

describe('ui-07 Cất vào tủ — màn xác nhận (AC-04)', () => {
  it('AC-04: mỗi món một dòng có lượng thực mua, hạn dùng, chỗ cất đã điền sẵn; một nút chính "Xác nhận cất n món"', async () => {
    const { container } = await openStow(['i1', 'i2', 'i3']);
    expect(container.querySelector('.head h1')?.textContent).toBe('Cất vào tủ');
    expect(container.querySelectorAll('li.item')).toHaveLength(0);
    expect(stowRows(container)).toHaveLength(3);
    const rau = rowByTitle(container, 'Rau muống');
    expect(rau.tagName).toBe('BUTTON');
    expect(rau.querySelector('.row__meta')?.textContent).toBe('Ngăn mát');
    expect(rau.querySelector('.row__value b')?.textContent).toBe('2 bó');
    expect(rau.querySelector('.row__value span')?.textContent).toBe('hạn gợi ý 15/12');
    expect(rowByTitle(container, 'Thịt ba chỉ').querySelector('.row__value span')?.textContent).toBe('hạn gợi ý 13/12');
    expect(container.querySelector('label.check')?.textContent).toBe('Tôi đã kiểm tra hạn dùng và chỗ cất');
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(1);
    expect(container.querySelector('.btn--primary')?.textContent).toBe('Xác nhận cất 3 món');
  });

  it('AC-04: chưa tích "Tôi đã kiểm tra hạn dùng" thì Xác nhận không gửi gì', async () => {
    const { container, shop } = await openStow(['i1']);
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.fns.confirmPurchase).not.toHaveBeenCalled();
    expect(container.querySelector('.errbox')?.textContent).toBe('Tích ô "Tôi đã kiểm tra hạn dùng và chỗ cất" trước khi xác nhận.');
  });

  it('AC-04: món không có gợi ý hạn (nhóm Khác) phải chọn hạn; chạm dòng mở bảng sửa lượng, đơn vị, hạn, chỗ cất', async () => {
    const shop = makeFakeShop({
      ...sampleList(),
      items: [...sampleList().items, item({ itemId: 'i5', enteredName: 'Nước mắm', categoryId: 'cat-other', conversionId: 'conv-bo' })]
    });
    const { container } = await openStow(['i5'], shop);
    expect(rowByTitle(container, 'Nước mắm').querySelector('.row__value span')?.textContent).toBe('Chọn hạn dùng');
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.fns.confirmPurchase).not.toHaveBeenCalled();
    expect(container.querySelector('.errbox')?.textContent).toBe('Chọn hạn dùng cho: Nước mắm.');

    rowByTitle(container, 'Nước mắm').click();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Nước mắm');
    expect(sheet.querySelectorAll('.label').map((l) => l.textContent)).toEqual([
      'Lượng mua thực tế',
      'Đơn vị',
      'Hạn dùng',
      'Cất ở đâu?'
    ]);
    sheet.querySelector('#stow-expiry')!.value = '2027-12-11';
    sheet.querySelectorAll('input[type="radio"]').find((r) => r.value === 'Tủ bếp')!.click();
    button(sheet, 'Lưu').click();
    await settle();
    const row = rowByTitle(container, 'Nước mắm');
    expect(row.querySelector('.row__value span')?.textContent).toBe('hạn 11/12/2027');
    expect(row.querySelector('.row__meta')?.textContent).toBe('Tủ bếp');
  });

  it('AC-04: hạn dùng trước hôm nay bị chặn ngay trong bảng sửa', async () => {
    const { container } = await openStow(['i1']);
    rowByTitle(container, 'Rau muống').click();
    const sheet = topSheet();
    sheet.querySelector('#stow-expiry')!.value = '2026-12-10';
    button(sheet, 'Lưu').click();
    expect(sheet.querySelector('.errbox')?.textContent).toBe('Hạn dùng không được trước hôm nay.');
    expect(dom!.document.body.querySelectorAll('.sheet')).toHaveLength(1);
  });

  it('suggestStowDefaults: hạn và chỗ cất gợi ý theo danh mục; không có gợi ý thì để trống', () => {
    expect(suggestStowDefaults('Rau củ quả', '2026-12-11')).toMatchObject({ expiryDate: '2026-12-15', location: 'Ngăn mát' });
    expect(suggestStowDefaults('Thịt & Hải sản', '2026-12-11')).toMatchObject({ expiryDate: '2026-12-13', location: 'Ngăn mát' });
    expect(suggestStowDefaults('Trứng & Sữa', '2026-12-11')).toMatchObject({ expiryDate: '2026-12-18', location: 'Ngăn mát' });
    expect(suggestStowDefaults('Đồ khô & Gia vị', '2026-12-11')).toMatchObject({ expiryDate: '2027-06-09', location: 'Tủ bếp' });
    expect(suggestStowDefaults('Khác', '2026-12-11')).toMatchObject({ expiryDate: '', location: 'Ngăn mát' });
    // So theo cả từ: "Các loại bánh" không khớp "cá", "Bánh trái cây" vẫn khớp "trái".
    expect(suggestStowDefaults('Các loại bánh', '2026-12-11')).toMatchObject({ expiryDate: '', location: 'Ngăn mát' });
    expect(suggestStowDefaults('Hàng đông lạnh', '2026-12-11')).toMatchObject({ location: 'Ngăn đá' });
  });
});

describe('ui-07 Cất vào tủ — gửi lần lượt từng món (AC-04b, BR-03, GT-04)', () => {
  it('AC-04b: n món, món thứ k lỗi: các món khác nhập kho đúng một lần, món lỗi vẫn Chưa mua, giữ dấu tích và được báo tên; gửi lại không tạo lô trùng', async () => {
    const shop = makeFakeShop();
    shop.faults.set('i2', ['http-422']);
    const { container, storage, onStowed } = await openStow(['i1', 'i2', 'i3'], shop);
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 3 món').click();
    await settle();

    const calls = shop.purchaseCalls;
    expect(calls.map((c) => c.cmd.itemId)).toEqual(['i1', 'i2', 'i3']);
    // Phiên bản danh sách cập nhật sau mỗi món thành công; món lỗi không làm đổi phiên bản.
    expect(calls.map((c) => c.cmd.expectedListVersion)).toEqual([5, 6, 6]);
    expect(new Set(calls.map((c) => c.key)).size).toBe(3);
    expect(shop.lots).toEqual(['i1', 'i3']);
    expect(shop.list.items.find((i) => i.itemId === 'i2')?.purchaseState).toBe('UNPURCHASED');
    expect(container.querySelector('.errbox')?.textContent).toContain('Chưa cất được Thịt ba chỉ: Lượng hoặc hạn dùng chưa hợp lệ. Sửa lại rồi cất lại.');
    // Lỗi HTTP rõ ràng: máy chủ không ghi khoá, nên không giữ bản lưu khoá chờ.
    expect(storage.getItem(pendingStowKey('acc-me', 'L1'))).toBeNull();
    expect(stowRows(container).map((r) => r.querySelector('.row__title')?.textContent)).toEqual(['Thịt ba chỉ']);
    expect(JSON.parse(storage.getItem(tickStorageKey('acc-me', 'L1')) ?? '[]')).toEqual(['i2']);
    expect(onStowed).not.toHaveBeenCalled();
    expect(container.querySelector('.btn--primary')?.textContent).toBe('Xác nhận cất 1 món');

    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.purchaseCalls).toHaveLength(4);
    expect(shop.purchaseCalls[3]?.key).toBe(calls[1]?.key);
    expect(shop.purchaseCalls[3]?.cmd.expectedListVersion).toBe(7);
    expect(shop.lots).toEqual(['i1', 'i3', 'i2']);
    expect(storage.getItem(tickStorageKey('acc-me', 'L1'))).toBeNull();
    expect(onStowed).toHaveBeenCalledWith('Đã cất 3 món vào tủ.');
  });

  it('AC-04b (BR-03): mất phản hồi sau khi máy chủ đã nhập kho, gửi lại cùng khoá và cùng nội dung nên không có lô thứ hai', async () => {
    const shop = makeFakeShop();
    shop.faults.set('i1', ['network-after-commit']);
    const { container, onStowed } = await openStow(['i1'], shop);
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(container.querySelector('.errbox')?.textContent).toContain(`Chưa cất được Rau muống: ${UNSURE_TEXT}`);
    expect(shop.lots).toEqual(['i1']);

    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.purchaseCalls).toHaveLength(2);
    expect(shop.purchaseCalls[1]?.key).toBe(shop.purchaseCalls[0]?.key);
    expect(shop.purchaseCalls[1]?.cmd).toEqual(shop.purchaseCalls[0]?.cmd);
    expect(shop.lots).toEqual(['i1']);
    expect(onStowed).toHaveBeenCalledWith('Đã cất 1 món vào tủ.');
  });

  it('BR-12 (thay test 409 VERSION_CONFLICT của hộp thoại cũ): danh sách vừa bị sửa thì tải lại rồi gửi lại món đó, không tạo lô trùng', async () => {
    const shop = makeFakeShop();
    const { container, onStowed } = await openStow(['i1'], shop);
    shop.bumpVersion();
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.purchaseCalls.map((c) => c.cmd.expectedListVersion)).toEqual([5, 6]);
    expect(shop.purchaseCalls[1]?.key).toBe(shop.purchaseCalls[0]?.key);
    expect(shop.lots).toEqual(['i1']);
    expect(onStowed).toHaveBeenCalledWith('Đã cất 1 món vào tủ.');
  });

  it('GT-04: mua thiếu thì gửi lượng thực mua, phần còn lại vẫn Chưa mua và không bị tích sẵn', async () => {
    const storage = memoryStorage();
    const shop = makeFakeShop();
    const { container, onStowed } = await openStow(['i3'], shop, storage);
    rowByTitle(container, 'Cá thu').click();
    const sheet = topSheet();
    sheet.querySelector('#stow-qty')!.value = '1';
    button(sheet, 'Lưu').click();
    await settle();
    expect(rowByTitle(container, 'Cá thu').querySelector('.row__meta')?.textContent).toBe(
      'Mua 1/2 khúc. Phần còn lại vẫn ở danh sách.'
    );
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.purchaseCalls[0]?.cmd).toMatchObject({ itemId: 'i3', actualQuantity: '1', confirmExcess: false, confirmed: true });
    expect(onStowed).toHaveBeenCalledWith('Đã cất 1 món vào tủ. Cá thu còn phần chưa mua ở danh sách.');
    // Như máy chủ: món gốc giữ itemId, vẫn Chưa mua với 1 khúc còn lại; phần đã mua là món mới.
    const rest = shop.list.items.find((i) => i.itemId === 'i3');
    expect(rest).toMatchObject({ purchaseState: 'UNPURCHASED', quantity: '1' });
    expect(shop.list.items.filter((i) => i.enteredName === 'Cá thu' && i.purchaseState === 'PURCHASED')).toHaveLength(1);
    expect(storage.getItem(tickStorageKey('acc-me', 'L1'))).toBeNull();
  });

  it('BR-03: mua thiếu, mất phản hồi sau khi máy chủ đã nhập kho, tải lại trang rồi cất lại thì chỉ có 1 lô', async () => {
    const storage = memoryStorage();
    const shop = makeFakeShop();
    shop.faults.set('i3', ['network-after-commit']);
    const first = await openStow(['i3'], shop, storage);
    rowByTitle(first.container, 'Cá thu').click();
    topSheet().querySelector('#stow-qty')!.value = '1';
    button(topSheet(), 'Lưu').click();
    await settle();
    checkExpiryBox(first.container);
    button(first.container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.lots).toEqual(['i3']);
    // Món gốc vẫn Chưa mua trên server nên dấu tích còn, và khoá đã lưu trên máy.
    expect(storage.getItem(pendingStowKey('acc-me', 'L1'))).not.toBeNull();

    const second = await mountAndStow(1, shop, storage);
    expect(rowByTitle(second.container, 'Cá thu').querySelector('.row__value b')?.textContent).toBe('1 khúc');
    checkExpiryBox(second.container);
    button(second.container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.purchaseCalls).toHaveLength(2);
    expect(shop.purchaseCalls[1]?.key).toBe(shop.purchaseCalls[0]?.key);
    expect(shop.purchaseCalls[1]?.cmd).toEqual(shop.purchaseCalls[0]?.cmd);
    expect(shop.lots).toEqual(['i3']);
    expect(second.onStowed).toHaveBeenCalled();
    expect(storage.getItem(pendingStowKey('acc-me', 'L1'))).toBeNull();
  });

  it('BR-03: tải lại trang giữa lúc đang gửi món mua thiếu (chưa có trả lời) rồi cất lại thì chỉ có 1 lô', async () => {
    const storage = memoryStorage();
    const shop = makeFakeShop();
    shop.faults.set('i3', ['hang-after-commit']);
    const first = await openStow(['i3'], shop, storage);
    rowByTitle(first.container, 'Cá thu').click();
    topSheet().querySelector('#stow-qty')!.value = '1';
    button(topSheet(), 'Lưu').click();
    await settle();
    checkExpiryBox(first.container);
    button(first.container, 'Xác nhận cất 1 món').click();
    await settle();
    // Lệnh đang chờ trả lời: khoá đã được lưu trước khi gửi.
    expect(shop.lots).toEqual(['i3']);
    const saved = JSON.parse(storage.getItem(pendingStowKey('acc-me', 'L1')) ?? '[]') as Array<{ itemId: string; key: string }>;
    expect(saved.map((p) => [p.itemId, p.key])).toEqual([['i3', shop.purchaseCalls[0]?.key]]);

    const second = await mountAndStow(1, shop, storage);
    checkExpiryBox(second.container);
    button(second.container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.purchaseCalls).toHaveLength(2);
    expect(shop.purchaseCalls[1]?.key).toBe(shop.purchaseCalls[0]?.key);
    expect(shop.purchaseCalls[1]?.cmd).toEqual(shop.purchaseCalls[0]?.cmd);
    expect(shop.lots).toEqual(['i3']);
    expect(second.onStowed).toHaveBeenCalled();
    expect(storage.getItem(pendingStowKey('acc-me', 'L1'))).toBeNull();
  });

  it('AC-04b: máy chủ đòi xác nhận mua vượt (422 EXCESS_CONFIRMATION_REQUIRED) thì tự gửi lại với confirmExcess, cùng khoá', async () => {
    const shop = makeFakeShop();
    shop.faults.set('i1', ['excess-required']);
    const { container, onStowed } = await openStow(['i1'], shop);
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.purchaseCalls.map((c) => c.cmd.confirmExcess)).toEqual([false, true]);
    expect(shop.purchaseCalls[1]?.key).toBe(shop.purchaseCalls[0]?.key);
    expect(shop.lots).toEqual(['i1']);
    expect(onStowed).toHaveBeenCalledWith('Đã cất 1 món vào tủ.');
  });

  it('AC-04b: tải lại danh sách lỗi sau món đầu thành công thì món sau chưa gửi, được báo tên và giữ để gửi lại', async () => {
    const shop = makeFakeShop();
    const { container, storage, onStowed } = await openStow(['i1', 'i2'], shop);
    shop.fns.getShoppingList.mockRejectedValueOnce(new ApiNetworkError());
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 2 món').click();
    await settle();
    expect(shop.purchaseCalls.map((c) => c.cmd.itemId)).toEqual(['i1']);
    expect(container.querySelector('.errbox')?.textContent).toContain('Chưa cất được Thịt ba chỉ: Chưa gửi được do mất kết nối.');
    expect(stowRows(container).map((r) => r.querySelector('.row__title')?.textContent)).toEqual(['Thịt ba chỉ']);
    expect(JSON.parse(storage.getItem(tickStorageKey('acc-me', 'L1')) ?? '[]')).toEqual(['i2']);
    expect(onStowed).not.toHaveBeenCalled();
  });

  it('AC-04b: mất kết nối trước khi máy chủ nhận thì gửi lại cùng khoá và chỉ tạo 1 lô', async () => {
    const shop = makeFakeShop();
    shop.faults.set('i1', ['network-before-commit']);
    const { container, onStowed } = await openStow(['i1'], shop);
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.lots).toEqual([]);
    expect(container.querySelector('.errbox')?.textContent).toContain('Chưa cất được Rau muống');
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(shop.purchaseCalls[1]?.key).toBe(shop.purchaseCalls[0]?.key);
    expect(shop.lots).toEqual(['i1']);
    expect(onStowed).toHaveBeenCalledWith('Đã cất 1 món vào tủ.');
  });

  it('BR-03: 409 IDEMPOTENCY_MISMATCH thì ở lại màn cất, báo lý do theo tên món, không tạo lô', async () => {
    const shop = makeFakeShop();
    shop.faults.set('i1', ['idempotency-mismatch']);
    const { container, onStowed } = await openStow(['i1'], shop);
    checkExpiryBox(container);
    button(container, 'Xác nhận cất 1 món').click();
    await settle();
    expect(container.querySelector('.head h1')?.textContent).toBe('Cất vào tủ');
    expect(container.querySelector('.errbox')?.textContent).toContain(
      'Chưa cất được Rau muống: Món này đã được gửi với nội dung khác. Tải lại danh sách rồi xem lại.'
    );
    expect(shop.lots).toEqual([]);
    expect(onStowed).not.toHaveBeenCalled();
  });
});

describe('PurchaseSubmissionController (giữ từ hộp thoại cũ)', () => {
  it('BR-03: 409 IDEMPOTENCY_MISMATCH không bao giờ tự đổi Idempotency-Key khi gửi lại', async () => {
    const usedKeys: string[] = [];
    const confirmPurchase = vi.fn(async (_s: string, _l: string, _c: unknown, key: string) => {
      usedKeys.push(key);
      throw new ApiHttpError(409, { code: 'IDEMPOTENCY_MISMATCH', message: 'Khóa đã dùng với nội dung khác.' });
    });
    let n = 0;
    const controller = new PurchaseSubmissionController({ confirmPurchase } as unknown as Pick<ApiClient, 'confirmPurchase'>, () => `k-${++n}`);
    const cmd = {
      expectedListVersion: 3,
      itemId: 'item-1',
      expectedItemVersion: 2,
      actualQuantity: '500',
      conversionId: 'conv-g',
      expiryDate: '2026-12-20',
      storageLocation: 'Ngăn mát',
      confirmExcess: false,
      confirmed: true
    };
    const first = await controller.submit('scope-1', 'list-1', cmd);
    const second = await controller.submit('scope-1', 'list-1', cmd);
    expect(first.kind).toBe('HTTP_ERROR');
    expect(second.kind).toBe('HTTP_ERROR');
    expect(usedKeys).toEqual(['k-1', 'k-1']);
  });
});
