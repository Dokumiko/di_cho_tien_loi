import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiHttpError, type ApiClient, type SuggestionViewDto } from '../../../src/presentation/web/client/api-client.js';
import { buildCleanSuggestHash } from '../../../src/presentation/web/client/ui-08-inventory.js';
import { mountUi14AiSuggest, parseSuggestParams } from '../../../src/presentation/web/client/ui-14-ai-suggest.js';
import { closeOpenSheets, countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, type FakeEl, type InstalledDom } from './support/fake-dom.js';
import { cand, ing, view } from './support/meal-fixtures.js';

const TODAY = '2026-12-12';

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
  for (let i = 0; i < 5; i += 1) await flushAsync();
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

const OK_VIEW = view(TODAY, [
  cand('Canh chua cá lóc', 'cand-1', [ing('Cá lóc', 'ENOUGH'), ing('Dứa', 'INSUFFICIENT')]),
  cand('Đậu phụ sốt cà chua', 'cand-2', [ing('Đậu phụ', 'ENOUGH')])
]);

function makeApi(results: Array<SuggestionViewDto | Error> = [OK_VIEW]) {
  let n = 0;
  const api = {
    listGroupMembers: vi.fn(async () => ({
      items: [
        { accountId: 'acc-me', displayName: 'Minh Anh', membershipStatus: 'ACTIVE' },
        { accountId: 'acc-lan', displayName: 'Lan', membershipStatus: 'ACTIVE' }
      ],
      page: 1,
      pageSize: 100,
      total: 2,
      capturedAt: ''
    })),
    suggestRecipes: vi.fn(async (_s: string, _body: Record<string, unknown>) => {
      const r = results[Math.min(n, results.length - 1)]!;
      n += 1;
      if (r instanceof Error) throw r;
      return r;
    }),
    lookupActiveOptions: vi.fn(async (q: { kind: string }) => ({
      items:
        q.kind === 'FOOD'
          ? [
              { id: 'food-dau', label: 'Đậu phụ' },
              { id: 'food-ca', label: 'Cá lóc' }
            ]
          : [{ id: 'conv-g', label: 'Gam (g)', fromUnitId: 'u-g', standardUnitId: 'u-g' }],
      page: 1,
      pageSize: 100,
      total: 2,
      capturedAt: ''
    })),
    saveCandidate: vi.fn(async () => ({ recipeId: 'rec-9', recipeVersionId: 'rv-9', scopeId: 's', title: 'x' })),
    previewUse: vi.fn(async () => ({ inventoryVersion: 1, capturedAt: '', businessDate: TODAY, allocations: [], lots: [], shortages: [] }))
  };
  return { api, client: api as unknown as ApiClient };
}

async function mount(extra: { preferFoodIds?: readonly string[]; prioritizeExpiry?: boolean } = {}, results?: Array<SuggestionViewDto | Error>) {
  dom = installFakeDom('#/recipes/suggestions');
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  const fake = makeApi(results);
  const onAdd = vi.fn();
  dispose = mountUi14AiSuggest({
    container: container as unknown as HTMLElement,
    api: fake.client,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình Minh Anh',
    isGroupScope: true,
    currentAccountId: 'acc-me',
    currentDisplayName: 'Minh Anh',
    today: TODAY,
    onAddCandidateToPlan: onAdd,
    onOpenProfile: () => undefined,
    ...extra
  });
  await settle();
  return { container, onAdd, ...fake };
}

describe('Gợi ý món đầy đủ (ui-14, UC-11, AC-07)', () => {
  it('AC-07: tự gợi ý cho người ăn mặc định, hôm nay, chỉ đồ trong tủ; có câu an toàn và đủ/thiếu từng món', async () => {
    const { container, api } = await mount();
    expect(api.suggestRecipes).toHaveBeenCalledTimes(1);
    expect(api.suggestRecipes.mock.calls[0]![1]).toMatchObject({
      dinerIds: ['acc-me', 'acc-lan'],
      servings: '2',
      cookDate: TODAY,
      prioritizeExpiry: true,
      allowMissingIngredients: false
    });
    const text = container.textContent;
    expect(text).toContain('Cho Minh Anh và Lan.');
    expect(text).toContain('2 món hợp với tủ hôm nay');
    expect(container.querySelector('.safety')?.textContent).toBe(
      'Gợi ý tự động theo dị ứng đã khai. Hãy xem lại nguyên liệu trước khi nấu.'
    );
    expect(container.querySelectorAll('.row__title').map((t) => t.textContent)).toEqual([
      'Canh chua cá lóc',
      'Đậu phụ sốt cà chua'
    ]);
    expect(text).toContain('Thiếu dứa');
    expect(text).toContain('Có đủ đồ');
    expect(text).not.toMatch(/Chế độ dự phòng|cand-|\d{4}-\d{2}-\d{2}/);
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBeLessThanOrEqual(1);
  });

  it('AC-07: lùi về thư viện thì có nhãn "Chế độ dự phòng"', async () => {
    const fallback = view(TODAY, [cand('Trứng chiên hành lá')], { usedFallback: true, sourceKind: 'FALLBACK' });
    const { container } = await mount({}, [fallback]);
    expect(container.querySelector('.fallback')?.textContent).toBe('Chế độ dự phòng');
    expect(container.textContent).toContain('1 món từ thư viện');
    expect(container.querySelector('.safety')).not.toBeNull();
  });

  it('AC-07: không có món thì báo không có món phù hợp, không tự nới ràng buộc; chỉ cho mua thêm khi người dùng bấm', async () => {
    const { container, api } = await mount({}, [view(TODAY, [], { resultCode: 'NO_MATCH' }), OK_VIEW]);
    expect(container.textContent).toContain('Không có món phù hợp');
    expect(container.textContent).toContain('App không bỏ qua dị ứng để có món.');
    expect(container.querySelector('.safety')).toBeNull();
    expect(api.suggestRecipes).toHaveBeenCalledTimes(1);
    button(container, 'Cho phép mua thêm đồ').click();
    await settle();
    expect(api.suggestRecipes).toHaveBeenCalledTimes(2);
    expect(api.suggestRecipes.mock.calls[1]![1]).toMatchObject({ allowMissingIngredients: true, dinerIds: ['acc-me', 'acc-lan'] });
  });

  it('AC-07: chọn "Mua thêm cũng được" thì gợi ý lại với cho mua thêm', async () => {
    const { container, api } = await mount();
    const radios = container.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'radio');
    expect(radios).toHaveLength(2);
    radios[1]!.click();
    await settle();
    expect(api.suggestRecipes.mock.calls[1]![1]).toMatchObject({ allowMissingIngredients: true });
  });

  it('AC-07: 429 báo thử lại sau N giây', async () => {
    const { container } = await mount({}, [new ApiHttpError(429, { code: 'RATE_LIMITED', message: 'x' }, 25)]);
    expect(container.textContent).toContain('Thử lại sau 25 giây.');
  });

  it('AC-07 (A4): đọc món ưu tiên từ Dọn tủ, hiện tên món, bỏ tích một món rồi gợi ý lại chỉ gửi món còn tích', async () => {
    const params = parseSuggestParams(buildCleanSuggestHash(['food-dau', 'food-ca']));
    expect(params).toEqual({ preferFoodIds: ['food-dau', 'food-ca'], prioritizeExpiry: true });
    expect(parseSuggestParams('#/recipes/suggestions')).toEqual({ preferFoodIds: [], prioritizeExpiry: true });

    const { container, api } = await mount(params);
    expect(api.suggestRecipes.mock.calls[0]![1]).toMatchObject({ preferFoodIds: ['food-dau', 'food-ca'], prioritizeExpiry: true });
    expect(container.textContent).toContain('Ưu tiên dùng các món này');
    const boxes = container.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'checkbox');
    expect(boxes.map((b) => b.parentNode?.textContent)).toEqual(['Đậu phụ', 'Cá lóc']);
    expect(container.textContent).toContain('món dùng được nhiều nhất');
    boxes[0]!.click();
    button(container, 'Gợi ý lại').click();
    await settle();
    expect(api.suggestRecipes.mock.calls[1]![1]).toMatchObject({ preferFoodIds: ['food-ca'] });
  });

  it('UC-12: chạm món mở chi tiết; "Lưu thành món của tôi" gọi saved-candidates có xác nhận và báo đã lưu', async () => {
    const { container, api, onAdd } = await mount();
    container.querySelectorAll('.row')[0]!.click();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Canh chua cá lóc');
    expect(sheet.textContent).toContain('Gợi ý tự động theo dị ứng đã khai');
    expect(sheet.querySelectorAll('.btn--primary')).toHaveLength(1);
    button(sheet, 'Lưu thành món của tôi').click();
    await settle();
    expect(api.saveCandidate).toHaveBeenCalledWith('scope-fam', { candidateId: 'cand-1', confirmed: true });
    expect(container.querySelector('.flash')?.textContent).toContain('Đã lưu vào Món của tôi.');

    container.querySelectorAll('.row')[1]!.click();
    button(topSheet(), 'Thêm vào thực đơn hôm nay').click();
    expect(onAdd).toHaveBeenCalledWith({ candidateId: 'cand-2', title: 'Đậu phụ sốt cà chua', servings: '2', mealDate: TODAY });
  });

  it('AC-11: "Đã nấu" ở món gợi ý mở bước xem phần sẽ trừ', async () => {
    const { container, api } = await mount();
    container.querySelectorAll('.row')[0]!.click();
    button(topSheet(), 'Đã nấu').click();
    await settle();
    expect(topSheet().querySelector('h2')?.textContent).toBe('Trừ đồ trong tủ');
    expect(api.previewUse).toHaveBeenCalledTimes(1);
    // Đủ mọi nguyên liệu đang có trong tủ của món (dứa không có trong tủ nên bỏ qua), quy đổi khớp đơn vị chuẩn.
    expect((api.previewUse.mock.calls[0] as unknown[])[1]).toEqual({
      needs: [{ foodId: 'food-Cá lóc', quantity: '100', conversionId: 'conv-g' }]
    });
    expect(topSheet().textContent).toContain('Dứa không có trong tủ hoặc chưa rõ, bỏ qua.');
  });
});
