import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiHttpError, type ApiClient, type ListSummaryDto } from '../../../src/presentation/web/client/api-client.js';
import { mountUi05Lists } from '../../../src/presentation/web/client/ui-05-lists.js';
import { mountUi06ListDetail, tickStorageKey } from '../../../src/presentation/web/client/ui-06-list-detail.js';
import { closeOpenSheets, countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import { makeFakeShop, memoryStorage, CONVERSIONS, FOODS, type FakeShop } from './support/fake-shop.js';
import { flushAsync, installFakeDom, makeEvent, type FakeEl, type InstalledDom } from './support/fake-dom.js';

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

function buttons(root: FakeEl, text: string): FakeEl[] {
  return root.querySelectorAll('button').filter((b) => b.textContent.trim() === text);
}

function button(root: FakeEl, text: string): FakeEl {
  const found = buttons(root, text)[0];
  if (!found) throw new Error(`Không thấy nút "${text}"`);
  return found;
}

function topSheet(): FakeEl {
  const sheets = dom!.document.body.querySelectorAll('.sheet');
  const top = sheets[sheets.length - 1];
  if (!top) throw new Error('Không có bảng trượt nào đang mở');
  return top;
}

function itemNames(container: FakeEl): string[] {
  return container.querySelectorAll('li.item').map((li) => li.querySelector('.item__name')?.textContent ?? '');
}

function itemRow(container: FakeEl, name: string): FakeEl {
  const li = container.querySelectorAll('li.item').find((r) => r.querySelector('.item__name')?.textContent === name);
  if (!li) throw new Error(`Không thấy dòng "${name}"`);
  return li;
}

interface DetailHarness {
  readonly container: FakeEl;
  readonly shop: FakeShop;
  readonly storage: ReturnType<typeof memoryStorage>;
  readonly onBackToLists: ReturnType<typeof vi.fn>;
  readonly onScopeChanged: ReturnType<typeof vi.fn>;
  readonly onStowed: ReturnType<typeof vi.fn>;
}

async function mountDetail(
  options: { shop?: FakeShop; storage?: ReturnType<typeof memoryStorage>; pollIntervalMs?: number } = {}
): Promise<DetailHarness> {
  if (!dom) dom = installFakeDom('#/lists/detail?listId=L1');
  const shop = options.shop ?? makeFakeShop();
  const storage = options.storage ?? memoryStorage();
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  const onBackToLists = vi.fn();
  const onScopeChanged = vi.fn();
  const onStowed = vi.fn();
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
    pollIntervalMs: options.pollIntervalMs ?? 60_000,
    onBackToLists,
    onOpenLot: vi.fn(),
    onScopeChanged,
    onStowed
  });
  await flushAsync();
  await flushAsync();
  return { container, shop, storage, onBackToLists, onScopeChanged, onStowed };
}

describe('ui-06 Một danh sách — dòng ở chợ (AC-03, AC-03b, AC-04)', () => {
  it('AC-03b: danh sách không còn (404) thì báo "Danh sách không còn", có nút quay lại và xoá dấu tích trên máy', async () => {
    const storage = memoryStorage();
    storage.setItem(tickStorageKey('acc-me', 'L1'), JSON.stringify(['i1']));
    const shop = makeFakeShop();
    shop.fns.getShoppingList.mockRejectedValue(new ApiHttpError(404, { code: 'NOT_FOUND', message: 'Không tìm thấy.' }));
    const { container, onBackToLists } = await mountDetail({ shop, storage });
    expect(container.querySelector('.errbox')?.textContent).toContain('Danh sách không còn');
    expect(container.querySelectorAll('li.item')).toHaveLength(0);
    container.querySelectorAll('button').find((b) => b.textContent === 'Quay lại Đi chợ')!.click();
    expect(onBackToLists).toHaveBeenCalled();
    expect(storage.getItem(tickStorageKey('acc-me', 'L1'))).toBeNull();
  });

  it('AC-03b: danh sách đã xong (mọi món Đã mua) thì xoá khoá dấu tích', async () => {
    const storage = memoryStorage();
    storage.setItem(tickStorageKey('acc-me', 'L1'), JSON.stringify(['i1']));
    const shop = makeFakeShop();
    for (const i of shop.list.items) i.purchaseState = 'PURCHASED';
    shop.list.status = 'COMPLETED';
    await mountDetail({ shop, storage });
    expect(storage.getItem(tickStorageKey('acc-me', 'L1'))).toBeNull();
  });

  it('AC-03: mỗi món Chưa mua là một dòng gồm ô tích, tên, số lượng; không có nút nào khác; gom theo danh mục', async () => {
    const { container } = await mountDetail();
    expect(container.querySelector('.head h1')?.textContent).toBe('Đi chợ cuối tuần');
    expect(container.querySelectorAll('section.cat').map((s) => s.querySelector('h2')?.textContent)).toEqual([
      'Rau củ quả',
      'Thịt & Hải sản'
    ]);
    expect(itemNames(container)).toEqual(['Rau muống', 'Thịt ba chỉ', 'Cá thu']);
    for (const li of container.querySelectorAll('li.item')) {
      const inputs = li.querySelectorAll('input');
      expect(inputs).toHaveLength(1);
      expect(inputs[0]?.type).toBe('checkbox');
      expect(inputs[0]?.classList.contains('tick')).toBe(true);
      // Chỉ một vùng chạm mở chi tiết, không có nút hành động trên dòng.
      expect(li.querySelectorAll('button')).toHaveLength(1);
      expect(li.querySelector('button')?.classList.contains('item__body')).toBe(true);
      expect(li.querySelectorAll('.btn')).toHaveLength(0);
    }
    expect(itemRow(container, 'Rau muống').querySelector('.item__qty')?.textContent).toBe('2 bó');
    expect(itemRow(container, 'Thịt ba chỉ').querySelector('.item__qty')?.textContent).toBe('500 g');
    expect(itemRow(container, 'Thịt ba chỉ').querySelector('.item__meta')?.textContent).toBe('Giao cho bạn');
    expect(itemRow(container, 'Cá thu').querySelector('.item__meta')?.textContent).toBe('Giao cho Lan');
    expect(itemRow(container, 'Rau muống').querySelector('.item__meta')).toBeNull();
    expect(itemRow(container, 'Rau muống').querySelector('input')?.getAttribute('aria-label')).toBe('Đã lấy Rau muống, 2 bó');
  });

  it('AC-03 + AC-04: một chạm vào ô là tích; có món đã tích thì có đúng một nút chính "Cất vào tủ (n món)"', async () => {
    const { container, storage } = await mountDetail();
    expect(container.textContent).not.toContain('Cất vào tủ (');
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(0);

    itemRow(container, 'Rau muống').querySelector('input')!.click();
    expect(itemRow(container, 'Rau muống').querySelector('input')?.checked).toBe(true);
    expect(JSON.parse(storage.getItem(tickStorageKey('acc-me', 'L1')) ?? '[]')).toEqual(['i1']);
    const bar = container.querySelector('.actionbar')!;
    expect(bar.querySelector('.btn--primary')?.textContent).toBe('Cất vào tủ (1 món)');
    expect(bar.querySelector('.actionbar__note')?.textContent).toBe('Dấu tích lưu trên máy này cho tới khi cất vào tủ.');
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(1);
    expect(container.querySelector('.done-sum')?.textContent).toBe('Đã lấy 1/3 món.');

    itemRow(container, 'Cá thu').querySelector('input')!.click();
    expect(container.querySelector('.actionbar .btn--primary')?.textContent).toBe('Cất vào tủ (2 món)');
    itemRow(container, 'Cá thu').querySelector('input')!.click();
    expect(container.querySelector('.actionbar .btn--primary')?.textContent).toBe('Cất vào tủ (1 món)');
  });

  it('AC-03b: dấu tích lưu trên máy theo danh sách, còn nguyên khi mở lại màn (tải lại)', async () => {
    const storage = memoryStorage();
    storage.setItem(tickStorageKey('acc-me', 'L1'), JSON.stringify(['i2', 'i3']));
    storage.setItem(tickStorageKey('acc-me', 'L-khac'), JSON.stringify(['i1']));
    const { container } = await mountDetail({ storage });
    expect(itemRow(container, 'Rau muống').querySelector('input')?.checked).toBe(false);
    expect(itemRow(container, 'Thịt ba chỉ').querySelector('input')?.checked).toBe(true);
    expect(itemRow(container, 'Cá thu').querySelector('input')?.checked).toBe(true);
    expect(container.querySelector('.actionbar .btn--primary')?.textContent).toBe('Cất vào tủ (2 món)');
  });

  it('AC-03b: món đã được cất ở máy khác (server Đã mua) thì không còn hiện như chưa mua, dấu tích của nó bị xoá', async () => {
    const storage = memoryStorage();
    storage.setItem(tickStorageKey('acc-me', 'L1'), JSON.stringify(['i1', 'i2']));
    const shop = makeFakeShop();
    const { container } = await mountDetail({ shop, storage, pollIntervalMs: 5 });
    expect(container.querySelector('.actionbar .btn--primary')?.textContent).toBe('Cất vào tủ (2 món)');

    // Người nhà cất Rau muống ở máy khác; lần làm mới kế tiếp phải phản ánh trạng thái server.
    shop.list.items[0]!.purchaseState = 'PURCHASED';
    shop.list.items[0]!.lotId = 'lot-x';
    shop.list.version += 1;
    await new Promise((r) => setTimeout(r, 30));
    await flushAsync();

    expect(itemNames(container)).toEqual(['Thịt ba chỉ', 'Cá thu']);
    expect(JSON.parse(storage.getItem(tickStorageKey('acc-me', 'L1')) ?? '[]')).toEqual(['i2']);
    expect(container.querySelector('.actionbar .btn--primary')?.textContent).toBe('Cất vào tủ (1 món)');
    const done = container.querySelector('details.more')!;
    expect(done.querySelector('summary')?.textContent).toContain('Đã cất vào tủ (2)');
    expect(done.textContent).toContain('Rau muống');
  });

  it('BR-10: chip "Phần của tôi" chỉ còn món giao cho tôi và món chưa giao ai', async () => {
    const { container } = await mountDetail();
    const chips = container.querySelectorAll('.chips .chip');
    expect(chips.map((c) => c.textContent)).toEqual(['Tất cả (3)', 'Phần của tôi (2)']);
    expect(chips[0]?.getAttribute('aria-pressed')).toBe('true');
    chips[1]!.click();
    expect(itemNames(container)).toEqual(['Rau muống', 'Thịt ba chỉ']);
    expect(container.querySelectorAll('.chips .chip')[1]?.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('Phần của tôi gồm món giao cho bạn và món chưa giao ai.');
  });
});

describe('ui-06 Một danh sách — bảng chi tiết mặt hàng, thêm nhanh, menu ⋯ (AC-06, BR-12, BT-R03)', () => {
  it('AC-06: chạm tên mở bảng chi tiết có tên, số lượng + đơn vị, Ai mua, Lưu và "Ẩn món này"; lưu sửa số lượng và giao cho', async () => {
    const { container, shop } = await mountDetail();
    itemRow(container, 'Rau muống').querySelector('.item__body')!.click();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Rau muống');
    expect(sheet.querySelectorAll('label.label').map((l) => l.textContent)).toEqual([
      'Tên món',
      'Số lượng',
      'Đơn vị',
      'Ai mua'
    ]);
    expect(sheet.querySelectorAll('.btn--primary').map((b) => b.textContent)).toEqual(['Lưu']);
    expect(buttons(sheet, 'Ẩn món này')).toHaveLength(1);
    const assignee = sheet.querySelector('#item-assignee')!;
    expect(assignee.querySelectorAll('option').map((o) => o.textContent)).toEqual([
      'Chưa giao ai',
      'Bạn (Minh Anh)',
      'Lan'
    ]);

    sheet.querySelector('#item-qty')!.value = '3';
    assignee.value = 'acc-lan';
    button(sheet, 'Lưu').click();
    await flushAsync();
    await flushAsync();

    expect(shop.fns.updateShoppingItem).toHaveBeenCalledTimes(1);
    expect(shop.fns.updateShoppingItem.mock.calls[0]?.[3]).toMatchObject({
      expectedListVersion: 5,
      expectedItemVersion: 1,
      quantity: '3',
      conversionId: 'conv-bo',
      enteredName: 'Rau muống'
    });
    // Giao cho dùng phiên bản mới sau khi sửa (không dính xung đột với chính mình).
    expect(shop.fns.assignShoppingItem.mock.calls[0]?.[3]).toMatchObject({
      expectedListVersion: 6,
      expectedItemVersion: 2,
      assigneeId: 'acc-lan'
    });
    expect(dom!.document.body.querySelectorAll('.sheet')).toHaveLength(0);
    expect(itemRow(container, 'Rau muống').querySelector('.item__qty')?.textContent).toBe('3 bó');
    expect(itemRow(container, 'Rau muống').querySelector('.item__meta')?.textContent).toBe('Giao cho Lan');
    expect(container.querySelector('.flash p')?.textContent).toBe('Đã lưu.');
  });

  it('BR-12: lưu trùng lúc người nhà vừa sửa thì báo nhẹ và tải lại dòng đó, không mất dữ liệu người khác', async () => {
    const { container, shop } = await mountDetail();
    itemRow(container, 'Thịt ba chỉ').querySelector('.item__body')!.click();
    const sheet = topSheet();
    shop.list.items[1]!.quantity = '700';
    shop.list.items[1]!.version += 1;
    shop.list.version += 1;
    sheet.querySelector('#item-qty')!.value = '600';
    button(sheet, 'Lưu').click();
    await flushAsync();
    await flushAsync();

    expect(container.querySelector('.flash p')?.textContent).toBe(
      'Thịt ba chỉ vừa được người khác sửa. Dòng này đã cập nhật theo bản mới.'
    );
    expect(itemRow(container, 'Thịt ba chỉ').querySelector('.item__qty')?.textContent).toBe('700 g');
    expect(dom!.document.body.querySelectorAll('.sheet')).toHaveLength(0);
  });

  it('UC-05: "Ẩn món này" hỏi lại rồi ẩn món khỏi danh sách', async () => {
    const { container, shop } = await mountDetail();
    itemRow(container, 'Cá thu').querySelector('.item__body')!.click();
    button(topSheet(), 'Ẩn món này').click();
    const confirm = topSheet();
    expect(confirm.querySelector('h2')?.textContent).toBe('Ẩn món này?');
    button(confirm, 'Ẩn món').click();
    await flushAsync();
    await flushAsync();
    expect(shop.fns.hideShoppingItem.mock.calls[0]?.[3]).toMatchObject({ confirmed: true, expectedListVersion: 5 });
    expect(itemNames(container)).toEqual(['Rau muống', 'Thịt ba chỉ']);
    expect(container.querySelector('.flash p')?.textContent).toBe('Đã ẩn món khỏi danh sách.');
  });

  it('US-09: ô gõ thêm nhanh ở cuối danh sách: khớp tên thực phẩm chuẩn, số lượng 1 theo đơn vị đếm', async () => {
    const { container, shop } = await mountDetail();
    const form = container.querySelector('form.addrow')!;
    expect(form.querySelector('label')?.textContent).toBe('Thêm món');
    expect(form.querySelectorAll('.btn--primary')).toHaveLength(0);
    const input = form.querySelector('input')!;
    input.value = '  rau muống ';
    form.dispatchEvent(makeEvent('submit', form));
    await flushAsync();
    await flushAsync();
    expect(shop.fns.addShoppingItem.mock.calls[0]?.[2]).toMatchObject({
      expectedListVersion: 5,
      foodId: FOODS[0]!.id,
      enteredName: 'Rau muống',
      quantity: '1',
      conversionId: CONVERSIONS[1]!.id
    });

    const input2 = container.querySelector('form.addrow input')!;
    input2.value = 'Hành tím';
    container.querySelector('form.addrow')!.dispatchEvent(makeEvent('submit', container.querySelector('form.addrow')));
    await flushAsync();
    await flushAsync();
    expect(shop.fns.addShoppingItem.mock.calls[1]?.[2]).toMatchObject({ foodId: null, enteredName: 'Hành tím' });
    expect(itemNames(container)).toContain('Hành tím');
  });

  it('AC-06: menu ⋯ của danh sách có Sửa tên và ngày, Chia sẻ sang nhóm khác, Ẩn danh sách', async () => {
    const { container } = await mountDetail();
    const more = container.querySelector('.head button[aria-label="Thao tác danh sách"]')!;
    more.click();
    expect(topSheet().querySelectorAll('.menu__item').map((b) => b.textContent)).toEqual([
      'Sửa tên và ngày',
      'Chia sẻ sang nhóm khác',
      'Ẩn danh sách'
    ]);
  });

  it('UC-05: Sửa tên và ngày lưu kèm phiên bản danh sách', async () => {
    const { container, shop } = await mountDetail();
    container.querySelector('.head button[aria-label="Thao tác danh sách"]')!.click();
    button(topSheet(), 'Sửa tên và ngày').click();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Sửa danh sách');
    sheet.querySelector('#edit-name')!.value = 'Chợ Chủ nhật';
    button(sheet, 'Lưu').click();
    await flushAsync();
    await flushAsync();
    expect(shop.fns.updateShoppingList.mock.calls[0]?.[2]).toEqual({
      expectedListVersion: 5,
      name: 'Chợ Chủ nhật',
      periodType: 'DAY',
      startDate: '2026-12-19',
      endDate: '2026-12-19'
    });
  });

  it('BT-R03: Chia sẻ sang nhóm khác xem trước món sẽ tách khỏi thực đơn, phải xác nhận rồi mới chia sẻ', async () => {
    const { container, shop, onScopeChanged } = await mountDetail();
    container.querySelector('.head button[aria-label="Thao tác danh sách"]')!.click();
    button(topSheet(), 'Chia sẻ sang nhóm khác').click();
    await flushAsync();
    await flushAsync();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Chia sẻ sang nhóm khác');
    expect(sheet.querySelectorAll('input[type="radio"]').map((r) => r.value)).toEqual(['scope-me']);
    expect(shop.fns.previewShoppingListScopeChange).toHaveBeenCalledWith('scope-fam', 'L1', { targetScopeId: 'scope-me' });
    expect(sheet.textContent).toContain('Thịt ba chỉ');

    button(sheet, 'Chia sẻ').click();
    await flushAsync();
    expect(shop.fns.changeShoppingListScope).not.toHaveBeenCalled();
    expect(sheet.querySelector('.errbox')?.textContent).toContain('Tích ô xác nhận');

    sheet.querySelector('#share-detach')!.click();
    button(sheet, 'Chia sẻ').click();
    await flushAsync();
    await flushAsync();
    expect(shop.fns.changeShoppingListScope.mock.calls[0]?.[2]).toEqual({
      expectedListVersion: 5,
      targetScopeId: 'scope-me',
      confirmDetachPlanSources: true
    });
    expect(onScopeChanged).toHaveBeenCalledWith('scope-me');
  });

  it('UC-05: Ẩn danh sách hỏi lại rồi quay về Đi chợ', async () => {
    const { container, shop, onBackToLists } = await mountDetail();
    container.querySelector('.head button[aria-label="Thao tác danh sách"]')!.click();
    button(topSheet(), 'Ẩn danh sách').click();
    const confirm = topSheet();
    expect(confirm.querySelector('h2')?.textContent).toBe('Ẩn danh sách này?');
    button(confirm, 'Ẩn danh sách').click();
    await flushAsync();
    await flushAsync();
    expect(shop.fns.hideShoppingList.mock.calls[0]?.[2]).toEqual({ expectedListVersion: 5, confirmed: true });
    expect(onBackToLists).toHaveBeenCalledTimes(1);
  });
});

function summary(partial: Partial<ListSummaryDto> & { listId: string; name: string }): ListSummaryDto {
  return {
    periodType: 'DAY',
    startDate: '2026-12-19',
    endDate: '2026-12-19',
    status: 'DRAFT',
    version: 1,
    ...partial
  };
}

describe('ui-05 Các danh sách (AC-06, US-09c)', () => {
  async function mountLists(items: ListSummaryDto[]) {
    dom = installFakeDom('#/lists');
    const container = dom.document.createElement('div');
    dom.root.appendChild(container);
    const shop = makeFakeShop();
    const api = {
      ...shop.fns,
      listShoppingLists: vi.fn(async () => ({ items, page: 1, pageSize: 100, total: items.length, capturedAt: '' })),
      createShoppingList: vi.fn(async (_scopeId: string, _input: unknown) => ({ listId: 'L9', version: 1 }))
    };
    const onOpenList = vi.fn();
    disposeView = mountUi05Lists({
      container: container as unknown as HTMLElement,
      api: api as unknown as ApiClient,
      scopeId: 'scope-fam',
      scopeLabel: 'Gia đình Minh Anh',
      today: '2026-12-11',
      onOpenList
    });
    await flushAsync();
    await flushAsync();
    return { container, api, onOpenList };
  }

  it('AC-06: danh sách đang mua / đang lập là dòng, một nút chính "Danh sách mới", "Đã xong (n)" thu gọn', async () => {
    const { container, api, onOpenList } = await mountLists([
      summary({ listId: 'L2', name: 'Chợ sáng thứ Ba', startDate: '2026-12-15', endDate: '2026-12-15' }),
      summary({ listId: 'L1', name: 'Đi chợ cuối tuần', status: 'SHOPPING' }),
      summary({ listId: 'L0', name: 'Đi chợ tuần trước', status: 'COMPLETED', periodType: 'WEEK', startDate: '2026-12-05', endDate: '2026-12-11' })
    ]);
    expect(api.listShoppingLists).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.head h1')?.textContent).toBe('Đi chợ');
    const active = container.querySelectorAll('ul.list')[0]!;
    expect(active.querySelectorAll('.row__title').map((t) => t.textContent)).toEqual(['Đi chợ cuối tuần', 'Chợ sáng thứ Ba']);
    expect(active.querySelectorAll('.row__meta').map((t) => t.textContent)).toEqual([
      'Thứ Bảy, 19/12. Đang mua',
      'Thứ Ba, 15/12. Đang lập'
    ]);
    expect(active.querySelectorAll('.btn')).toHaveLength(0);
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(1);
    expect(container.querySelector('.btn--primary')?.textContent).toBe('Danh sách mới');
    const done = container.querySelector('details.more')!;
    expect(done.hasAttribute('open')).toBe(false);
    expect(done.querySelector('summary')?.textContent).toBe('Đã xong (1)');
    expect(done.querySelector('.row__meta')?.textContent).toBe('Tuần 05/12 – 11/12. Đã xong');
    active.querySelector('.row')!.click();
    expect(onOpenList).toHaveBeenCalledWith('L1');
  });

  it('US-09c: "Danh sách mới" mở bảng trượt tên, một ngày / cả tuần, ngày đi chợ, món đầu tiên; tạo xong mở danh sách', async () => {
    const { container, api, onOpenList } = await mountLists([]);
    button(container, 'Danh sách mới').click();
    await flushAsync();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Danh sách mới');
    expect(sheet.querySelectorAll('.btn--primary').map((b) => b.textContent)).toEqual(['Tạo danh sách']);

    button(sheet, 'Tạo danh sách').click();
    await flushAsync();
    expect(api.createShoppingList).not.toHaveBeenCalled();
    expect(sheet.querySelector('.errbox')?.textContent).toBe('Nhập tên danh sách.');

    sheet.querySelector('#new-name')!.value = 'Chợ tuần sau';
    sheet.querySelectorAll('input[type="radio"]').find((r) => r.value === 'WEEK')!.click();
    sheet.querySelector('#new-date')!.value = '2026-12-14';
    sheet.querySelector('#new-first')!.value = 'Rau muống';
    button(sheet, 'Tạo danh sách').click();
    await flushAsync();
    await flushAsync();
    expect(api.createShoppingList.mock.calls[0]?.[1]).toEqual({
      name: 'Chợ tuần sau',
      periodType: 'WEEK',
      startDate: '2026-12-14',
      endDate: '2026-12-20',
      items: [
        { foodId: 'food-rau', enteredName: 'Rau muống', categoryOverrideId: null, quantity: '1', conversionId: 'conv-bo' }
      ]
    });
    expect(onOpenList).toHaveBeenCalledWith('L9');
  });
});

