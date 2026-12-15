import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiHttpError, ApiNetworkError, type ApiClient, type ShortagePreviewDto } from '../../../src/presentation/web/client/api-client.js';
import { UNSURE_TEXT } from '../../../src/presentation/web/client/components.js';
import { mountUi12Shortage } from '../../../src/presentation/web/client/ui-12-shortage.js';
import { closeOpenSheets, countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, makeEvent, type FakeEl, type InstalledDom } from './support/fake-dom.js';

const TODAY = '2026-12-12';

function preview(target: ShortagePreviewDto['target'], fingerprint = 'fp-1'): ShortagePreviewDto {
  return {
    planId: 'plan-w',
    target,
    lines: [
      { foodId: 'f-thit', needDate: '2026-12-14', standardUnitId: 'u-g', requiredQuantity: '300', allocatedQuantity: '0', missingQuantity: '300', proposedPurchaseQuantity: '300' },
      { foodId: 'f-thit', needDate: '2026-12-16', standardUnitId: 'u-g', requiredQuantity: '200', allocatedQuantity: '0', missingQuantity: '200', proposedPurchaseQuantity: '200' },
      { foodId: 'f-trung', needDate: '2026-12-13', standardUnitId: 'u-qua', requiredQuantity: '6', allocatedQuantity: '0', missingQuantity: '6', proposedPurchaseQuantity: '6' },
      { foodId: 'f-muoi', needDate: '2026-12-13', standardUnitId: 'u-g', requiredQuantity: '5', allocatedQuantity: '5', missingQuantity: '0', proposedPurchaseQuantity: '0' }
    ],
    changes: [],
    warnings: [],
    snapshot: { planVersion: 3, inventoryVersion: 9, businessDate: TODAY, targetListVersion: 2, sourceListVersions: [] },
    previewFingerprint: fingerprint
  };
}

function makeApi(confirmErrors: Error[] = [], noLines = false) {
  const api = {
    getMealPlan: vi.fn(async () => ({
      planId: 'plan-w',
      scopeId: 'scope-fam',
      planType: 'WEEK',
      startDate: '2026-12-12',
      endDate: '2026-12-18',
      status: 'DRAFT',
      version: 3,
      isHidden: false,
      slots: []
    })),
    listShoppingLists: vi.fn(async () => ({
      items: [
        { listId: 'list-1', name: 'Đi chợ cuối tuần', periodType: 'DAY', startDate: '2026-12-19', endDate: '2026-12-19', status: 'DRAFT', version: 2 },
        { listId: 'list-old', name: 'Chợ tuần trước', periodType: 'DAY', startDate: '2026-12-05', endDate: '2026-12-05', status: 'COMPLETED', version: 5 }
      ],
      page: 1,
      pageSize: 50,
      total: 2,
      capturedAt: ''
    })),
    lookupActiveOptions: vi.fn(async (q: { kind: string }) => ({
      items:
        q.kind === 'FOOD'
          ? [
              { id: 'f-thit', label: 'Thịt ba chỉ' },
              { id: 'f-trung', label: 'Trứng vịt' }
            ]
          : [
              { id: 'c-g', label: 'Gram (g)', fromUnitId: 'u-g', standardUnitId: 'u-g' },
              { id: 'c-qua', label: 'Quả (qua)', fromUnitId: 'u-qua', standardUnitId: 'u-qua' }
            ],
      page: 1,
      pageSize: 100,
      total: 2,
      capturedAt: ''
    })),
    previewMissingGeneration: vi.fn(async (_s: string, _p: string, target: ShortagePreviewDto['target']) => {
      const p = preview(target, `fp-${api.previewMissingGeneration.mock.calls.length}`);
      return noLines ? { ...p, lines: [] } : p;
    }),
    confirmMissingGeneration: vi.fn(async (_s: string, _p: string, _body: unknown, _key: string) => {
      const e = confirmErrors.shift();
      if (e) throw e;
      return { generationId: 'g1', resultCode: 'UPDATED', listId: 'list-1', committedAt: '' };
    })
  };
  return { api, client: api as unknown as ApiClient };
}

let dom: InstalledDom | null = null;
let dispose: (() => void) | null = null;
afterEach(() => {
  dispose?.();
  dispose = null;
  closeOpenSheets();
  dom?.cleanup();
  dom = null;
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await flushAsync();
}

function button(root: FakeEl, text: string): FakeEl {
  const found = root.querySelectorAll('button').find((b) => b.textContent.trim() === text);
  if (!found) throw new Error(`Không thấy nút "${text}"`);
  return found;
}

async function mount(fake = makeApi()) {
  dom = installFakeDom('#/plans/shortage?planId=plan-w');
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  const opened: string[] = [];
  dispose = mountUi12Shortage({
    container: container as unknown as HTMLElement,
    api: fake.client,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình',
    planId: 'plan-w',
    today: TODAY,
    onBackToPlan: () => undefined,
    onOpenList: (id) => opened.push(id)
  });
  await settle();
  return { container, opened, ...fake };
}

describe('Nguyên liệu còn thiếu (ui-12, UC-09, BR-06, BR-11, AC-12)', () => {
  it('AC-12, F1-02: liệt kê món thiếu bằng tên và đơn vị ngắn, gộp theo món; không có chữ kỹ thuật', async () => {
    const { container, api } = await mount();
    expect(api.previewMissingGeneration.mock.calls[0]![2]).toEqual({ mode: 'MERGE', targetListId: 'list-1' });
    expect(container.querySelector('h1')?.textContent).toBe('Nguyên liệu còn thiếu');
    expect(container.textContent).toContain('Tuần 12/12 – 18/12, đã trừ đồ đang có trong tủ.');
    const titles = container.querySelectorAll('.row__title').map((t) => t.textContent);
    expect(titles).toEqual(['Thịt ba chỉ', 'Trứng vịt']);
    const values = container.querySelectorAll('.row__value').map((v) => v.textContent);
    expect(values).toEqual(['500 g', '6 quả']);
    expect(container.textContent).toContain('Cần từ 14/12');
    expect(container.textContent).not.toMatch(/Phiên bản|phiên bản kho|PREVIEW|NO_SHORTAGE|MERGE|fp-|\d{4}-\d{2}-\d{2}|f-thit/);
    const select = container.querySelector('select')!;
    expect(select.querySelectorAll('option').map((o) => o.textContent)).toEqual(['Đi chợ cuối tuần (19/12)', 'Tạo danh sách mới']);
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(1);
    expect(button(container, 'Thêm 2 món vào danh sách').className).toContain('btn--primary');
  });

  it('BR-11: xác nhận gửi đúng bản xem trước rồi mở danh sách; chọn "Tạo danh sách mới" thì xem lại với danh sách mới theo kỳ thực đơn', async () => {
    const { container, api, opened } = await mount();
    const select = container.querySelector('select')!;
    select.value = 'NEW';
    select.dispatchEvent(makeEvent('change', select));
    await settle();
    expect(api.previewMissingGeneration.mock.calls[1]![2]).toEqual({
      mode: 'NEW',
      newList: { name: 'Đi chợ tuần 12/12 – 18/12', periodType: 'WEEK', startDate: '2026-12-12', endDate: '2026-12-18' }
    });
    button(container, 'Thêm 2 món vào danh sách').click();
    await settle();
    const [, , body, key] = api.confirmMissingGeneration.mock.calls[0]!;
    expect(body).toMatchObject({ previewFingerprint: 'fp-2', confirmed: true, target: { mode: 'NEW' } });
    expect(key).toBeTruthy();
    expect(opened).toEqual(['list-1']);
  });

  it('BR-11: kế hoạch, tủ hoặc danh sách vừa đổi (409) thì xem lại và báo, không tự xác nhận', async () => {
    const { container, api } = await mount(makeApi([new ApiHttpError(409, { code: 'PREVIEW_CHANGED', message: 'x' })]));
    button(container, 'Thêm 2 món vào danh sách').click();
    await settle();
    expect(api.previewMissingGeneration).toHaveBeenCalledTimes(2);
    expect(api.confirmMissingGeneration).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Thực đơn, tủ lạnh hoặc danh sách vừa thay đổi. App đã tính lại, bạn xem rồi bấm lại.');
  });

  it('BR-06: đủ nguyên liệu thì báo đủ, không có nút thêm', async () => {
    const { container } = await mount(makeApi([], true));
    expect(container.textContent).toContain('Nhà đã đủ nguyên liệu cho thực đơn này.');
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(0);
  });

  it('BR-11: mất phản hồi thì khoá ô chọn danh sách; bấm lại gửi đúng bản xem trước và khoá cũ', async () => {
    const { container, api, opened } = await mount(makeApi([new ApiNetworkError('mất mạng')]));
    button(container, 'Thêm 2 món vào danh sách').click();
    await settle();
    expect(container.querySelector('select')!.disabled).toBe(true);
    expect(container.textContent).toContain(UNSURE_TEXT);
    button(container, 'Thêm 2 món vào danh sách').click();
    await settle();
    const [first, second] = api.confirmMissingGeneration.mock.calls;
    expect(second![2]).toEqual(first![2]);
    expect(second![3]).toBe(first![3]);
    expect(api.previewMissingGeneration).toHaveBeenCalledTimes(1);
    expect(opened).toEqual(['list-1']);
  });

  it('BR-11: 409 mà tính lại cũng lỗi thì không báo "đã tính lại"; thử lại được thì xoá câu lỗi cũ', async () => {
    const fake = makeApi([new ApiHttpError(409, { code: 'PREVIEW_CHANGED', message: 'x' })]);
    const { container, api } = await mount(fake);
    api.previewMissingGeneration.mockImplementationOnce(async () => {
      throw new ApiNetworkError('mất mạng');
    });
    button(container, 'Thêm 2 món vào danh sách').click();
    await settle();
    expect(container.textContent).not.toContain('App đã tính lại');
    expect(container.querySelector('.errbox')?.textContent).toContain('Chưa kết nối được máy chủ');
    button(container, 'Thử lại').click();
    await settle();
    expect(container.querySelector('.errbox')?.hasAttribute('hidden')).toBe(true);
    expect(button(container, 'Thêm 2 món vào danh sách')).toBeTruthy();
  });
});
