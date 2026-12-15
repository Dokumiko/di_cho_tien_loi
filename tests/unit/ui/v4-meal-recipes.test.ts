import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  ApiClient,
  CollectionItemDto,
  RecipeSummaryDto,
  RecipeViewDto
} from '../../../src/presentation/web/client/api-client.js';
import { ROUTES, ROUTE_PARENT, USER_MAIN_TABS, parseRouteFromHash } from '../../../src/presentation/web/client/router.js';
import {
  formatCoverageBadge,
  formatIngredientAvailability,
  mountRecipeDetail,
  mountUi13Recipes
} from '../../../src/presentation/web/client/ui-13-recipes.js';
import { mountUi15Collection } from '../../../src/presentation/web/client/ui-15-collection.js';
import { closeOpenSheets, countPrimaryButtons } from '../../../src/presentation/web/client/ui-kit.js';
import { flushAsync, installFakeDom, makeEvent, type FakeEl, type InstalledDom } from './support/fake-dom.js';
import { ing } from './support/meal-fixtures.js';

const TODAY = '2026-12-12';

function recipe(
  recipeId: string,
  title: string,
  ingredients = [ing('Cá lóc', 'ENOUGH')],
  extra: Partial<RecipeSummaryDto> = {}
): RecipeSummaryDto {
  return {
    recipeId,
    recipeVersionId: `rv-${recipeId}`,
    title,
    baseServings: '4.000000',
    status: 'ACTIVE',
    sourceKind: 'CURATED',
    coverageRatio: null,
    canCookNow: null,
    ingredients,
    ...extra
  };
}

const RECIPES: RecipeSummaryDto[] = [
  recipe('r-canh', 'Canh chua cá lóc', [ing('Cá lóc', 'ENOUGH'), ing('Dứa', 'INSUFFICIENT')]),
  recipe('r-thit', 'Thịt kho trứng', [ing('Thịt ba chỉ', 'ENOUGH'), ing('Trứng vịt', 'ENOUGH')]),
  recipe('r-ga', 'Gà kho gừng của nhà', [ing('Gà', 'INSUFFICIENT'), ing('Gừng', 'INSUFFICIENT')], { sourceKind: 'PERSONAL' })
];

const DETAIL: RecipeViewDto = {
  ...recipe('r-canh', 'Canh chua cá lóc', [
    ing('Cá lóc', 'ENOUGH', { requiredQuantity: '500.000000' }),
    ing('Cà chua', 'ENOUGH', { requiredQuantity: '3', unitLabel: 'quả', standardUnitId: 'u-qua' }),
    ing('Dứa', 'INSUFFICIENT', { requiredQuantity: '0.25', missingQuantity: '0.25', unitLabel: 'qua', standardUnitId: 'u-qua' })
  ]),
  servings: '4.000000',
  steps: ['Cá lóc làm sạch.', 'Nấu canh.'],
  cookDate: TODAY,
  inventoryCheckStatus: 'COMPLETED',
  inventoryVersion: 5,
  capturedAt: '2026-12-12T03:00:00.000Z',
  warnings: []
};

function collection(items: Partial<CollectionItemDto>[]) {
  return {
    items: items.map((i) => ({
      recipeId: 'r-thit',
      recipeVersionId: 'rv-r-thit',
      title: 'Thịt kho trứng',
      status: 'ACTIVE',
      marked: true,
      version: 4,
      ...i
    })),
    page: 1,
    pageSize: 100,
    total: items.length,
    capturedAt: ''
  };
}

function makeApi() {
  const api = {
    searchRecipes: vi.fn(async (_s: string, _q: Record<string, unknown>) => ({
      items: RECIPES,
      page: 1,
      pageSize: 100,
      total: RECIPES.length,
      capturedAt: '',
      inventoryCheckStatus: 'COMPLETED',
      inventoryVersion: 5,
      warnings: []
    })),
    listRecipeCollection: vi.fn(async (_s: string, q: { kind: string; recipeId?: string }) =>
      q.recipeId
        ? collection(q.kind === 'FAVORITE' ? [{ recipeId: q.recipeId, marked: false, version: 7 }] : [])
        : collection(q.kind === 'FAVORITE' ? [{}] : [{ recipeId: 'r-canh', title: 'Canh chua cá lóc' }])
    ),
    lookupActiveOptions: vi.fn(async (q: { kind: string }) => ({
      items:
        q.kind === 'FOOD'
          ? [{ id: 'food-ca', label: 'Cá lóc' }]
          : [
              { id: 'conv-g', label: 'Gam (g)', fromUnitId: 'u-g', standardUnitId: 'u-g' },
              { id: 'conv-qua', label: 'Quả (qua)', fromUnitId: 'u-qua', standardUnitId: 'u-qua' }
            ],
      page: 1,
      pageSize: 100,
      total: 1,
      capturedAt: ''
    })),
    getRecipe: vi.fn(async () => DETAIL),
    setRecipeFavorite: vi.fn(async (_s: string, recipeId: string, body: { marked: boolean }) => ({
      recipeId,
      marked: body.marked,
      version: 8
    })),
    setRecipePopular: vi.fn(async (_s: string, recipeId: string, body: { marked: boolean }) => ({
      recipeId,
      marked: body.marked,
      version: 1
    })),
    previewUse: vi.fn(async (_s: string, _body: unknown) => ({ inventoryVersion: 1, capturedAt: '', businessDate: TODAY, allocations: [], lots: [], shortages: [] }))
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
  for (let i = 0; i < 5; i += 1) await flushAsync();
}

function newContainer(hash: string): FakeEl {
  dom = installFakeDom(hash);
  const container = dom.document.createElement('div');
  dom.root.appendChild(container);
  return container;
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

function titles(root: FakeEl): string[] {
  return root.querySelectorAll('.row__title').map((t) => t.textContent);
}

async function mountList(initialFilter?: 'FAVORITE' | 'POPULAR') {
  const container = newContainer('#/recipes');
  const fake = makeApi();
  const opened: string[] = [];
  dispose = mountUi13Recipes({
    container: container as unknown as HTMLElement,
    api: fake.client,
    scopeId: 'scope-fam',
    scopeLabel: 'Gia đình',
    today: TODAY,
    initialFilter,
    onOpenRecipe: (id) => opened.push(id)
  });
  await settle();
  return { container, opened, ...fake };
}

describe('Bữa ăn → Món ăn (ui-13, UC-10, UC-12)', () => {
  it('AC-02: tab Bữa ăn có hai mục Thực đơn · Món ăn; Món ăn đang chọn', async () => {
    const { container } = await mountList();
    expect(container.querySelector('h1')?.textContent).toBe('Bữa ăn');
    const seg = container.querySelector('.seg')!;
    expect(seg.querySelectorAll('a').map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])).toEqual([
      ['Thực đơn', '#/plans', null],
      ['Món ăn', '#/recipes', 'page']
    ]);
  });

  it('AC-07: có lối vào "Gợi ý cho tôi"; mỗi món hiện "Có đủ đồ" hoặc "Thiếu n"; không có hàng nút trên dòng', async () => {
    const { container, api, opened } = await mountList();
    expect(api.searchRecipes.mock.calls[0]![1]).toMatchObject({ useInventory: true, cookDate: TODAY });
    const suggest = container.querySelectorAll('a.row').find((a) => a.getAttribute('href') === '#/recipes/suggestions');
    expect(suggest?.textContent).toContain('Chưa biết nấu gì? Gợi ý cho tôi');
    const list = container.querySelector('.recipe-list')!;
    expect(titles(list)).toEqual(['Canh chua cá lóc', 'Thịt kho trứng', 'Gà kho gừng của nhà']);
    const values = list.querySelectorAll('.row__value').map((v) => v.textContent);
    expect(values).toEqual(['Thiếu 1', 'Có đủ đồ', 'Thiếu 2']);
    expect(list.textContent).toContain('4 người');
    expect(list.querySelectorAll('.row button')).toHaveLength(0);
    list.querySelectorAll('.row')[1]!.click();
    expect(opened).toEqual(['r-thit']);
  });

  it('UC-12: chip "Có đủ đồ", "Của tôi", "Yêu thích" lọc danh sách; chip cuộn ngang một dòng', async () => {
    const { container } = await mountList();
    const chips = container.querySelector('.chips')!;
    expect(chips.querySelectorAll('button').map((b) => b.textContent)).toEqual([
      'Tất cả',
      'Có đủ đồ',
      'Của tôi',
      'Yêu thích',
      'Nhà hay nấu'
    ]);
    button(chips, 'Có đủ đồ').click();
    await settle();
    expect(titles(container.querySelector('.recipe-list')!)).toEqual(['Thịt kho trứng']);
    button(container.querySelector('.chips')!, 'Của tôi').click();
    await settle();
    expect(titles(container.querySelector('.recipe-list')!)).toEqual(['Gà kho gừng của nhà']);
    button(container.querySelector('.chips')!, 'Yêu thích').click();
    await settle();
    expect(titles(container.querySelector('.recipe-list')!)).toEqual(['Thịt kho trứng']);
    expect(container.querySelector('.recipe-list')!.textContent).toContain('Có đủ đồ');
  });

  it('UC-10: bộ lọc thu vào một nút "Lọc", chọn nguyên liệu rồi tìm theo foodIds', async () => {
    const { container, api } = await mountList();
    button(container, 'Lọc').click();
    await settle();
    const sheet = topSheet();
    expect(sheet.querySelector('h2')?.textContent).toBe('Lọc món');
    const select = sheet.querySelector('select')!;
    select.value = 'food-ca';
    select.dispatchEvent(makeEvent('change', select));
    button(sheet, 'Xem món').click();
    await settle();
    expect(api.searchRecipes.mock.calls.at(-1)![1]).toMatchObject({ foodIds: ['food-ca'] });
  });

  it('UC-12: route Bộ sưu tập cũ mở Món ăn với chip Yêu thích (POPULAR → Nhà hay nấu)', async () => {
    expect(parseRouteFromHash('#/recipes/collection?tab=POPULAR')).toBe('ui-15');
    const container = newContainer('#/recipes/collection');
    const fake = makeApi();
    dispose = mountUi15Collection({
      container: container as unknown as HTMLElement,
      api: fake.client,
      scopeId: 'scope-fam',
      scopeLabel: 'Gia đình',
      today: TODAY,
      initialTab: 'POPULAR',
      onOpenRecipe: () => undefined
    });
    await settle();
    const pressed = container.querySelectorAll('.chips button').find((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed?.textContent).toBe('Nhà hay nấu');
    expect(titles(container.querySelector('.recipe-list')!)).toEqual(['Canh chua cá lóc']);
  });

  it('e2e helper cũ vẫn giữ nghĩa: chưa đối chiếu thì không hiện số 0', () => {
    expect(formatIngredientAvailability(ing('Cà chua', 'UNKNOWN'))).toBe('Chưa xác minh');
    expect(formatCoverageBadge({ canCookNow: null, coverageRatio: null }).label).toBe('Chưa xác minh kho');
  });
});

describe('Chi tiết món (route con #/recipes/detail)', () => {
  it('route chi tiết món là màn con của Món ăn, sáng tab Bữa ăn', () => {
    expect(ROUTES.recipe.hash).toBe('#/recipes/detail');
    expect(ROUTE_PARENT.recipe).toBe('ui-13');
    expect(USER_MAIN_TABS.find((t) => t.label === 'Bữa ăn')?.matches).toContain('recipe');
  });

  async function mountDetail() {
    const container = newContainer('#/recipes/detail?recipeId=r-canh');
    const fake = makeApi();
    const added: unknown[] = [];
    dispose = mountRecipeDetail({
      container: container as unknown as HTMLElement,
      api: fake.client,
      scopeId: 'scope-fam',
      recipeId: 'r-canh',
      today: TODAY,
      onAddToPlan: (draft) => added.push(draft)
    });
    await settle();
    return { container, added, ...fake };
  }

  it('UC-10: hiện đủ/thiếu từng nguyên liệu, câu tóm tắt "đủ x/y", các bước; nút chính duy nhất "Đã nấu"', async () => {
    const { container, api } = await mountDetail();
    expect(api.getRecipe.mock.calls[0]).toEqual(['scope-fam', 'r-canh', { cookDate: TODAY }]);
    expect(container.querySelector('h1')?.textContent).toBe('Canh chua cá lóc');
    const text = container.textContent;
    expect(text).toContain('Nhà có đủ 2/3 nguyên liệu, thiếu dứa.');
    expect(text).toContain('Trong tủ');
    // Đơn vị đếm hiện bằng tên (quả), không hiện mã đơn vị của máy chủ (qua).
    expect(text).toContain('Thiếu 0.25 quả');
    expect(text).toContain('500 g');
    expect(text).toContain('Nấu canh.');
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}|r-canh|rv-/);
    expect(countPrimaryButtons(container as unknown as ParentNode)).toBe(1);
    expect(button(container, 'Đã nấu').className).toContain('btn--primary');
  });

  it('UC-12: ♥ thêm vào Yêu thích với phiên bản đang có; ⋯ có "Đánh dấu Nhà hay nấu"', async () => {
    const { container, api, added } = await mountDetail();
    const heart = container.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === 'Thêm vào Yêu thích')!;
    expect(heart.getAttribute('aria-pressed')).toBe('false');
    heart.click();
    await settle();
    expect(api.setRecipeFavorite).toHaveBeenCalledWith('scope-fam', 'r-canh', { marked: true, expectedVersion: 7 });
    expect(container.querySelector('.flash')?.textContent).toContain('Đã thêm vào Yêu thích.');
    const heartAfter = container.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === 'Bỏ khỏi Yêu thích');
    expect(heartAfter?.getAttribute('aria-pressed')).toBe('true');

    container.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === 'Thao tác khác cho Canh chua cá lóc')!.click();
    const menu = topSheet();
    expect(menu.querySelectorAll('.menu__item').map((b) => b.textContent)).toEqual([
      'Thêm vào thực đơn',
      'Đánh dấu Nhà hay nấu'
    ]);
    button(menu, 'Đánh dấu Nhà hay nấu').click();
    await settle();
    expect(api.setRecipePopular).toHaveBeenCalledWith('scope-fam', 'r-canh', { marked: true, expectedVersion: null });

    container.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === 'Thao tác khác cho Canh chua cá lóc')!.click();
    button(topSheet(), 'Thêm vào thực đơn').click();
    expect(added).toEqual([{ recipeVersionId: 'rv-r-canh', title: 'Canh chua cá lóc', servings: '4' }]);
  });

  it('AC-11: "Đã nấu" mở bước xem phần sẽ trừ trước khi trừ', async () => {
    const { container, api } = await mountDetail();
    button(container, 'Đã nấu').click();
    await settle();
    expect(topSheet().querySelector('h2')?.textContent).toBe('Trừ đồ trong tủ');
    expect(api.previewUse.mock.calls[0]![1]).toEqual({
      needs: [
        { foodId: 'food-Cá lóc', quantity: '500', conversionId: 'conv-g' },
        { foodId: 'food-Cà chua', quantity: '3', conversionId: 'conv-qua' }
      ]
    });
  });
});
