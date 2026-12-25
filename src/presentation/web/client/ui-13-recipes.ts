/**
 * Bữa ăn → Món ăn (#/recipes, ui-13) và Chi tiết món (#/recipes/detail, route con) — UC-10, UC-12;
 * mockup-v4 recipes.html, recipe.html.
 * - Món ăn: lối vào "Gợi ý cho tôi", ô tìm + một nút "Lọc", chip Tất cả · Có đủ đồ · Của tôi · Yêu thích ·
 *   Nhà hay nấu (bộ sưu tập cũ gộp vào đây), mỗi món một dòng "Có đủ đồ" / "Thiếu n".
 * - Chi tiết món: đủ/thiếu từng nguyên liệu, các bước, ♥ (Yêu thích), ⋯ (Thêm vào thực đơn, Đánh dấu Nhà hay nấu),
 *   nút chính "Đã nấu" mở bước xem phần sẽ trừ (AC-11).
 */

import {
  ApiHttpError,
  type ApiClient,
  type CatalogOptionDto,
  type CollectionItemDto,
  type IngredientCheckDto,
  type RecipeSummaryDto,
  type RecipeViewDto
} from './api-client.js';
import { createSkeletonPlaceholder, formatQtyWithUnit } from './components.js';
import { openCookedSheet } from './cook-use.js';
import { clearChildren, createEl } from './dom-safe.js';
import { vnBusinessDate } from './home-today.js';
import { createIcon, createSearchIcon } from './icons.js';
import { coverageBadge, createMealsHead, ingredientQty, mealErrorText, recipeCoverageText } from './meal-suggest.js';
import { ROUTES } from './router.js';
import { createErrBox, createField, createSelect, showErr } from './ui-05-lists.js';
import { lowerFirst } from './ui-09-stock-change.js';
import {
  createButton,
  createChipRow,
  createIconButton,
  createList,
  createListRow,
  createMoreButton,
  openSheet
} from './ui-kit.js';

// ---------------------------------------------------------------------------
// Hàm thuần giữ cho e2e cũ (UNKNOWN không bao giờ hiện thành 0)
// ---------------------------------------------------------------------------

export function formatIngredientAvailability(item: IngredientCheckDto): string {
  if (item.availability === 'UNKNOWN' || item.availableQuantity === null) {
    return 'Chưa xác minh';
  }
  if (item.availability === 'ENOUGH') {
    return 'Đủ';
  }
  return 'Cần bổ sung';
}

export function formatCoverageBadge(summary: Pick<RecipeSummaryDto, 'canCookNow' | 'coverageRatio'>): {
  readonly label: string;
  readonly className: string;
} {
  if (summary.canCookNow === null) {
    return { label: 'Chưa xác minh kho', className: 'badge badge--warn' };
  }
  if (summary.canCookNow) {
    return { label: 'Có thể nấu', className: 'badge badge--ok' };
  }
  return { label: 'Cần bổ sung', className: 'badge badge--warn' };
}

// ---------------------------------------------------------------------------
// Món ăn
// ---------------------------------------------------------------------------

export type RecipeFilter = 'ALL' | 'ENOUGH' | 'MINE' | 'FAVORITE' | 'POPULAR';

const FILTERS: readonly { readonly id: RecipeFilter; readonly label: string }[] = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'ENOUGH', label: 'Có đủ đồ' },
  { id: 'MINE', label: 'Của tôi' },
  { id: 'FAVORITE', label: 'Yêu thích' },
  { id: 'POPULAR', label: 'Nhà hay nấu' }
];

export interface Ui13RecipesOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly initialFilter?: RecipeFilter;
  /** Ngày hôm nay (YYYY-MM-DD); bỏ trống thì theo giờ Việt Nam. */
  readonly today?: string;
  readonly onOpenRecipe: (recipeId: string) => void;
}

function servingsText(servings: string): string {
  return `${formatQtyWithUnit(servings)} người`;
}

export function mountUi13Recipes(options: Ui13RecipesOptions): () => void {
  const { container, api, scopeId } = options;
  const today = options.today ?? vnBusinessDate(new Date());
  let disposed = false;
  let seq = 0;
  let filter: RecipeFilter = options.initialFilter ?? 'ALL';
  let query = '';
  let foodId = '';
  let status: 'loading' | 'ready' | 'error' = 'loading';
  let recipes: readonly RecipeSummaryDto[] = [];
  const flags: Record<'FAVORITE' | 'POPULAR', readonly CollectionItemDto[] | null> = { FAVORITE: null, POPULAR: null };
  let foods: readonly CatalogOptionDto[] | null = null;

  const chipsSlot = createEl('div', {});
  const listSlot = createEl('div', {});

  const load = async (): Promise<void> => {
    const mine = ++seq;
    status = 'loading';
    renderList();
    try {
      const page = await api.searchRecipes(scopeId, {
        q: query || undefined,
        foodIds: foodId ? [foodId] : undefined,
        useInventory: true,
        cookDate: today,
        page: 1,
        pageSize: 100
      });
      if (disposed || mine !== seq) return;
      recipes = page.items;
      status = 'ready';
    } catch {
      if (disposed || mine !== seq) return;
      status = 'error';
    }
    renderList();
  };

  const loadFlags = async (kind: 'FAVORITE' | 'POPULAR'): Promise<void> => {
    if (flags[kind]) return;
    try {
      const page = await api.listRecipeCollection(scopeId, { kind, page: 1, pageSize: 100 });
      flags[kind] = page.items.filter((i) => i.marked);
    } catch {
      flags[kind] = [];
    }
    if (!disposed) renderList();
  };

  const visibleRows = (): HTMLLIElement[] => {
    const row = (recipeId: string, title: string, summary: RecipeSummaryDto | undefined): HTMLLIElement =>
      createListRow({
        title,
        meta: summary ? servingsText(summary.baseServings) : undefined,
        valueSub: summary ? coverageBadge(recipeCoverageText(summary.ingredients)) : undefined,
        onClick: () => options.onOpenRecipe(recipeId)
      });
    if (filter === 'FAVORITE' || filter === 'POPULAR') {
      return (flags[filter] ?? []).map((item) =>
        row(item.recipeId, item.title, recipes.find((r) => r.recipeId === item.recipeId))
      );
    }
    return recipes
      .filter((r) =>
        filter === 'ENOUGH'
          ? recipeCoverageText(r.ingredients).tone === 'ok'
          : filter === 'MINE'
            ? r.sourceKind === 'PERSONAL'
            : true
      )
      .map((r) => row(r.recipeId, r.title, r));
  };

  const renderChips = (): void => {
    clearChildren(chipsSlot);
    chipsSlot.appendChild(
      createChipRow(
        FILTERS.map((f) => ({
          label: f.label,
          current: f.id === filter,
          onSelect: () => {
            filter = f.id;
            renderChips();
            renderList();
            if (f.id === 'FAVORITE' || f.id === 'POPULAR') void loadFlags(f.id);
          }
        })),
        'Lọc nhanh món ăn'
      )
    );
  };

  const renderList = (): void => {
    clearChildren(listSlot);
    const waitingFlags = (filter === 'FAVORITE' || filter === 'POPULAR') && flags[filter] === null;
    if (status === 'loading' || waitingFlags) {
      listSlot.appendChild(createSkeletonPlaceholder('Đang tải món ăn…', 4));
      return;
    }
    if (status === 'error') {
      listSlot.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, 'Chưa tải được món ăn. Kiểm tra mạng rồi thử lại.'));
      listSlot.appendChild(createButton('Thử lại', { kind: 'secondary', onClick: () => void load() }));
      return;
    }
    const rows = visibleRows();
    if (rows.length === 0) {
      const empty =
        filter === 'FAVORITE'
          ? 'Chưa có món yêu thích. Mở một món rồi bấm hình trái tim.'
          : filter === 'MINE'
            ? 'Chưa có món của bạn. Lưu món từ Gợi ý để có ở đây.'
            : filter === 'POPULAR'
              ? 'Chưa có món nào được đánh dấu nhà hay nấu.'
              : 'Không thấy món nào khớp. Thử gõ ít chữ hơn hoặc bỏ lọc.';
      listSlot.appendChild(createEl('p', { className: 'fridge__empty' }, empty));
      return;
    }
    const list = createList(rows, 'Món ăn');
    list.classList.add('recipe-list');
    listSlot.appendChild(list);
  };

  const openFilter = async (): Promise<void> => {
    if (!foods) {
      try {
        foods = (await api.lookupActiveOptions({ kind: 'FOOD', pageSize: 100 })).items;
      } catch {
        foods = [];
      }
      if (disposed) return;
    }
    const select = createSelect(
      'recipe-filter-food',
      [{ value: '', label: 'Bất kỳ' }, ...foods.map((f) => ({ value: f.id, label: f.label }))],
      foodId
    );
    const handle = openSheet({
      title: 'Lọc món',
      body: [createField('recipe-filter-food', 'Có nguyên liệu', select)],
      foot: [
        createButton('Xem món', {
          kind: 'primary',
          block: true,
          onClick: () => {
            foodId = select.value;
            handle.close();
            void load();
          }
        }),
        createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
      ]
    });
  };

  const search = createEl('input', {
    id: 'recipe-search',
    className: 'input',
    attrs: { type: 'search', placeholder: 'Tìm món', autocomplete: 'off' }
  });

  container.appendChild(
    createEl(
      'div',
      { className: 'meals stack-md' },
      createMealsHead('recipes'),
      createList(
        [
          createListRow({
            title: 'Chưa biết nấu gì? Gợi ý cho tôi',
            meta: 'Ưu tiên đồ sắp hết hạn trong tủ',
            lead: createIcon('sparkles', 'md'),
            href: ROUTES['ui-14'].hash
          })
        ],
        'Gợi ý món'
      ),
      createEl(
        'div',
        { className: 'searchrow' },
        createEl(
          'form',
          {
            className: 'search',
            attrs: { role: 'search' },
            on: {
              submit: (e) => {
                e.preventDefault();
                query = search.value.trim();
                void load();
              }
            }
          },
          createEl('label', { className: 'sr-only', attrs: { for: 'recipe-search' } }, 'Tìm món'),
          createSearchIcon(),
          search
        ),
        createButton('Lọc', { kind: 'secondary', icon: 'sliders', onClick: () => void openFilter() })
      ),
      chipsSlot,
      listSlot
    )
  );
  renderChips();
  void load();
  if (filter === 'FAVORITE' || filter === 'POPULAR') void loadFlags(filter);

  return () => {
    disposed = true;
  };
}

// ---------------------------------------------------------------------------
// Chi tiết món
// ---------------------------------------------------------------------------

export interface RecipePlanDraft {
  readonly recipeVersionId: string;
  readonly title: string;
  readonly servings: string;
}

export interface RecipeDetailOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly recipeId: string;
  readonly today?: string;
  readonly onAddToPlan: (draft: RecipePlanDraft) => void;
}

function ingredientMeta(item: IngredientCheckDto, units: readonly CatalogOptionDto[]): HTMLElement {
  if (item.availability === 'ENOUGH') return createEl('span', {}, 'Trong tủ');
  if (item.availability === 'INSUFFICIENT') {
    return createEl(
      'span',
      { className: 'miss' },
      item.missingQuantity ? `Thiếu ${ingredientQty(item, item.missingQuantity, units)}` : 'Thiếu'
    );
  }
  return createEl('span', {}, 'Chưa rõ trong tủ');
}

/** "Nhà có đủ 5/6 nguyên liệu, thiếu dứa." */
export function recipeSummaryLine(ingredients: readonly IngredientCheckDto[]): string {
  const missing = ingredients.filter((i) => i.availability === 'INSUFFICIENT');
  const unknown = ingredients.filter((i) => i.availability === 'UNKNOWN');
  if (missing.length === 0 && unknown.length === 0) return 'Nhà có đủ nguyên liệu cho món này.';
  if (missing.length === 0) return 'App chưa đối chiếu được tủ lạnh cho món này.';
  const enough = ingredients.length - missing.length - unknown.length;
  return `Nhà có đủ ${enough}/${ingredients.length} nguyên liệu, thiếu ${missing.map((i) => lowerFirst(i.foodName)).join(', ')}.`;
}

export function mountRecipeDetail(options: RecipeDetailOptions): () => void {
  const { container, api, scopeId, recipeId } = options;
  const today = options.today ?? vnBusinessDate(new Date());
  let disposed = false;
  let detail: RecipeViewDto | null = null;
  let favorite = false;
  let favoriteVersion: number | null = null;
  let popular = false;
  let popularVersion: number | null = null;
  let flagBusy = false;
  let units: readonly CatalogOptionDto[] = [];
  let unitsLoaded = false;

  const headSlot = createEl('div', {});
  const flashSlot = createEl('div', { className: 'flash-slot' });
  const body = createEl('div', { className: 'stack-md' }, createSkeletonPlaceholder('Đang tải món…', 4));

  const flash = (message: string): void => {
    clearChildren(flashSlot);
    flashSlot.appendChild(createEl('div', { className: 'flash', attrs: { role: 'status' } }, createEl('p', {}, message)));
  };

  const loadFlags = async (): Promise<void> => {
    try {
      const [fav, pop] = await Promise.all([
        api.listRecipeCollection(scopeId, { kind: 'FAVORITE', recipeId }),
        api.listRecipeCollection(scopeId, { kind: 'POPULAR', recipeId })
      ]);
      favorite = fav.items[0]?.marked ?? false;
      favoriteVersion = fav.items[0]?.version ?? null;
      popular = pop.items[0]?.marked ?? false;
      popularVersion = pop.items[0]?.version ?? null;
    } catch {
      // Không đọc được cờ: ♥ bắt đầu ở trạng thái chưa thích, bấm sẽ lấy phiên bản hồ sơ.
    }
  };

  const toggleFavorite = async (): Promise<void> => {
    if (flagBusy) return;
    flagBusy = true;
    try {
      const expectedVersion = favoriteVersion ?? (await api.getProfile()).version;
      const res = await api.setRecipeFavorite(scopeId, recipeId, { marked: !favorite, expectedVersion });
      favorite = res.marked;
      favoriteVersion = res.version;
      if (disposed) return;
      flash(favorite ? 'Đã thêm vào Yêu thích.' : 'Đã bỏ khỏi Yêu thích.');
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiHttpError && error.status === 409) {
        await loadFlags();
        flash('Yêu thích vừa thay đổi ở máy khác. Bấm lại nếu cần.');
      } else {
        flash(mealErrorText(error, 'Chưa lưu được Yêu thích.'));
      }
    } finally {
      flagBusy = false;
      if (!disposed) render();
    }
  };

  const togglePopular = async (): Promise<void> => {
    if (flagBusy) return;
    flagBusy = true;
    try {
      const res = await api.setRecipePopular(scopeId, recipeId, { marked: !popular, expectedVersion: popularVersion });
      popular = res.marked;
      popularVersion = res.version;
      if (disposed) return;
      flash(popular ? 'Đã đánh dấu là món nhà hay nấu.' : 'Đã bỏ đánh dấu món nhà hay nấu.');
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiHttpError && error.status === 409) await loadFlags();
      flash(mealErrorText(error, 'Chưa đánh dấu được món.'));
    } finally {
      flagBusy = false;
      if (!disposed) render();
    }
  };

  const cooked = (): void => {
    if (!detail) return;
    openCookedSheet({
      api,
      scopeId,
      today,
      ingredients: detail.ingredients,
      conversions: unitsLoaded ? units : null,
      onDone: (message) => {
        flash(message);
        void load();
      }
    });
  };

  const render = (): void => {
    clearChildren(headSlot);
    clearChildren(body);
    if (!detail) return;
    const d = detail;
    const heart = createIconButton({
      icon: 'heart',
      label: favorite ? 'Bỏ khỏi Yêu thích' : 'Thêm vào Yêu thích',
      className: favorite ? 'heart is-on' : 'heart',
      onClick: () => void toggleFavorite()
    });
    heart.setAttribute('aria-pressed', favorite ? 'true' : 'false');
    const more = createMoreButton(`Thao tác khác cho ${d.title}`, d.title, () => [
      {
        label: 'Thêm vào thực đơn',
        onSelect: () =>
          options.onAddToPlan({
            recipeVersionId: d.recipeVersionId,
            title: d.title,
            servings: formatQtyWithUnit(d.servings)
          })
      },
      { label: popular ? 'Bỏ đánh dấu Nhà hay nấu' : 'Đánh dấu Nhà hay nấu', onSelect: () => void togglePopular() }
    ]);
    headSlot.appendChild(
      createEl(
        'div',
        { className: 'head' },
        createEl('div', { className: 'head__row' }, createEl('h1', {}, d.title), createEl('span', { className: 'head__icons' }, heart, more))
      )
    );
    const parts: (HTMLElement | null)[] = [
      createEl(
        'dl',
        { className: 'facts' },
        createEl('div', {}, createEl('dt', {}, 'Khẩu phần'), createEl('dd', {}, servingsText(d.servings))),
        createEl('div', {}, createEl('dt', {}, 'Nguyên liệu'), createEl('dd', {}, `${d.ingredients.length} thứ`))
      ),
      createEl('div', { className: 'notice' }, createEl('p', {}, recipeSummaryLine(d.ingredients))),
      createEl(
        'section',
        { className: 'sec' },
        createEl('h2', {}, 'Nguyên liệu'),
        createList(
          d.ingredients.map((item) =>
            createListRow({
              title: item.foodName,
              meta: undefined,
              valueSub: ingredientMeta(item, units),
              value: item.requiredQuantity ? ingredientQty(item, item.requiredQuantity, units) : undefined
            })
          ),
          'Nguyên liệu'
        )
      ),
      d.steps.length > 0
        ? createEl(
            'section',
            { className: 'sec' },
            createEl('h2', {}, 'Cách nấu'),
            createEl('ol', { className: 'steps' }, ...d.steps.map((s) => createEl('li', {}, createEl('p', {}, s))))
          )
        : null,
      createEl('div', { className: 'actionbar-inline' }, createButton('Đã nấu', { kind: 'primary', block: true, onClick: cooked }))
    ];
    for (const part of parts) if (part) body.appendChild(part);
  };

  const load = async (): Promise<void> => {
    try {
      const [view, convPage] = await Promise.all([
        api.getRecipe(scopeId, recipeId, { cookDate: today }),
        unitsLoaded ? null : api.lookupActiveOptions({ kind: 'CONVERSION', scopeId, pageSize: 100 }).catch(() => null),
        loadFlags()
      ]);
      if (disposed) return;
      if (convPage) {
        units = convPage.items;
        unitsLoaded = true;
      }
      detail = view;
      render();
    } catch (error) {
      if (disposed) return;
      clearChildren(body);
      const err = createErrBox();
      showErr(
        err,
        error instanceof ApiHttpError && (error.status === 404 || error.status === 403)
          ? 'Món này không còn trong danh sách món của nhóm đang xem.'
          : mealErrorText(error, 'Chưa tải được món.')
      );
      body.appendChild(err);
    }
  };

  container.appendChild(createEl('div', { className: 'recipe-detail stack-md' }, headSlot, flashSlot, body));
  void load();
  return () => {
    disposed = true;
  };
}
