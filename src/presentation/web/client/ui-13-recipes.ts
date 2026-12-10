/**
 * UI-13 · Công thức (UC-10: R1–R2, K01; UC-12 cờ R5–R7; chuyển sang UI-09 I06 chỉ đọc & UI-11).
 * - Đối chiếu kho không ghi đã nấu.
 * - Đổi khẩu phần/ngày nấu chỉ gọi lại R2 (tính lại chỉ đọc).
 * - Lỗi kho hiển thị "Chưa xác minh" (UNKNOWN), tuyệt đối không hiển thị 0 giả hay thanh 0%.
 * - "Đã nấu (Ghi đã dùng…)" gọi I06 previewUse chỉ đọc rồi mở UI-09; I07 cần người dùng xác nhận lượng thực.
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CatalogOptionDto,
  type IngredientCheckDto,
  type RecipeSearchViewDto,
  type RecipeSummaryDto,
  type RecipeViewDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createMeterBar,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder,
  formatQtyWithUnit
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  type BannerKind
} from './dom-safe.js';
import { createIcon } from './icons.js';
import { ROUTES } from './router.js';
import { validatePositiveDecimalInput } from './ui-05-lists.js';
import type { Ui09UseNeedPrefill } from './ui-09-stock-change.js';

export interface Ui13RecipesOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly initialRecipeId?: string | null;
  readonly onOpenSuggestions: () => void;
  readonly onOpenCollection: () => void;
  readonly onAddToPlan: (draft: {
    readonly recipeVersionId: string;
    readonly title: string;
    readonly servings: string;
  }) => void;
  readonly onOpenStockUse: (params: {
    readonly foodId?: string;
    readonly quantity?: string;
    readonly standardUnitId?: string;
    readonly needs?: readonly Ui09UseNeedPrefill[];
  }) => void;
}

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

function getTodayVnDate(): string {
  const now = new Date();
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return vn.toISOString().slice(0, 10);
}

function formatQtyUnit(qty: string | null, unitLabel: string): string {
  if (qty === null) {
    return 'Chưa xác minh';
  }
  return formatQtyWithUnit(qty, unitLabel);
}

function parseCoveragePercent(ratio: string | null, canCookNow: boolean): number {
  if (ratio !== null && ratio.trim() !== '') {
    const parsed = Number(ratio);
    if (Number.isFinite(parsed)) {
      const scaled = parsed <= 1 ? parsed * 100 : parsed;
      return Math.max(0, Math.min(100, Math.round(scaled)));
    }
  }
  return canCookNow ? 100 : 0;
}

function availabilityTone(item: IngredientCheckDto): 'ok' | 'warn' | 'info' {
  if (item.availability === 'UNKNOWN' || item.availableQuantity === null) {
    return 'info';
  }
  return item.availability === 'ENOUGH' ? 'ok' : 'warn';
}

export function mountUi13Recipes(options: Ui13RecipesOptions): () => void {
  const {
    container,
    api,
    scopeId,
    scopeLabel,
    initialRecipeId,
    onOpenSuggestions,
    onOpenCollection,
    onAddToPlan,
    onOpenStockUse
  } = options;

  let disposed = false;
  let foodOptions: readonly CatalogOptionDto[] = [];
  let searchQuery = '';
  let selectedFoodId = '';
  let useInventory = false;
  let searchServings = '';
  let searchCookDate = getTodayVnDate();

  let loadingList = false;
  let listError: string | null = null;
  let searchResult: RecipeSearchViewDto | null = null;
  let currentPage = 1;
  const pageSize = 20;

  let selectedRecipeId: string | null = initialRecipeId ?? null;
  let detailServings = '';
  let detailCookDate = getTodayVnDate();
  let loadingDetail = false;
  let detailError: string | null = null;
  let recipeDetail: RecipeViewDto | null = null;

  let favoriteMarked = false;
  let favoriteVersion: number | null = null;
  let popularMarked = false;
  let popularVersion: number | null = null;
  let flagBusy = false;

  let banner: { readonly kind: BannerKind; readonly message: string } | null = null;

  const loadFlags = async (recipeId: string): Promise<void> => {
    try {
      const [favPage, popPage] = await Promise.all([
        api.listRecipeCollection(scopeId, { kind: 'FAVORITE', recipeId }, { skipGlobalAuthHooks: true }),
        api.listRecipeCollection(scopeId, { kind: 'POPULAR', recipeId }, { skipGlobalAuthHooks: true })
      ]);
      if (disposed || selectedRecipeId !== recipeId) {
        return;
      }
      const favItem = favPage.items[0];
      const popItem = popPage.items[0];
      favoriteMarked = favItem?.marked ?? false;
      favoriteVersion = favItem?.version ?? null;
      popularMarked = popItem?.marked ?? false;
      popularVersion = popItem?.version ?? null;
    } catch {
      // Fallback: if profile version not returned, fetch A05 on demand when toggling favorite
    }
  };

  const loadDetail = async (
    recipeId: string,
    opts?: { readonly servings?: string; readonly cookDate?: string }
  ): Promise<void> => {
    selectedRecipeId = recipeId;
    loadingDetail = true;
    detailError = null;
    render();
    try {
      const detail = await api.getRecipe(scopeId, recipeId, {
        servings: opts?.servings || undefined,
        cookDate: opts?.cookDate || undefined
      });
      if (disposed || selectedRecipeId !== recipeId) {
        return;
      }
      recipeDetail = detail;
      detailServings = detail.servings;
      detailCookDate = detail.cookDate;
      await loadFlags(recipeId);
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        detailError = error.message;
        recipeDetail = null;
      }
    } finally {
      if (!disposed) {
        loadingDetail = false;
        render();
      }
    }
  };

  const loadSearch = async (targetPage = currentPage): Promise<void> => {
    if (searchServings.trim() !== '') {
      const err = validatePositiveDecimalInput(searchServings);
      if (err) {
        banner = { kind: 'error', message: `Khẩu phần: ${err}` };
        render();
        return;
      }
    }
    currentPage = targetPage;
    loadingList = true;
    listError = null;
    banner = null;
    render();
    try {
      const result = await api.searchRecipes(scopeId, {
        q: searchQuery.trim() || undefined,
        foodIds: selectedFoodId ? [selectedFoodId] : undefined,
        useInventory,
        servings: searchServings.trim() || undefined,
        cookDate: searchCookDate || undefined,
        page: currentPage,
        pageSize
      });
      if (disposed) {
        return;
      }
      searchResult = result;
      currentPage = result.page;
      if (!selectedRecipeId && result.items[0]) {
        void loadDetail(result.items[0].recipeId, {
          servings: searchServings.trim() || undefined,
          cookDate: searchCookDate || undefined
        });
      }
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        listError = error.message;
        searchResult = null;
      }
    } finally {
      if (!disposed) {
        loadingList = false;
        render();
      }
    }
  };

  const handleToggleFavorite = async (): Promise<void> => {
    if (flagBusy || !recipeDetail) {
      return;
    }
    flagBusy = true;
    banner = null;
    render();
    try {
      let expectedVersion = favoriteVersion;
      if (expectedVersion === null) {
        const profile = await api.getProfile();
        expectedVersion = profile.version;
      }
      const nextMarked = !favoriteMarked;
      const updated = await api.setRecipeFavorite(scopeId, recipeDetail.recipeId, {
        marked: nextMarked,
        expectedVersion
      });
      if (disposed) {
        return;
      }
      favoriteMarked = updated.marked;
      favoriteVersion = updated.version;
      banner = {
        kind: 'success',
        message: updated.marked
          ? 'Đã thêm công thức vào Yêu thích của tôi.'
          : 'Đã bỏ công thức khỏi Yêu thích của tôi.'
      };
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError && error.status === 409) {
        banner = {
          kind: 'warn',
          message: 'Trạng thái yêu thích đã thay đổi. Đang tải lại phiên bản mới nhất.'
        };
        if (recipeDetail) {
          await loadFlags(recipeDetail.recipeId);
        }
      } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
      }
    } finally {
      if (!disposed) {
        flagBusy = false;
        render();
      }
    }
  };

  const handleTogglePopular = async (): Promise<void> => {
    if (flagBusy || !recipeDetail) {
      return;
    }
    flagBusy = true;
    banner = null;
    render();
    try {
      const nextMarked = !popularMarked;
      const updated = await api.setRecipePopular(scopeId, recipeDetail.recipeId, {
        marked: nextMarked,
        expectedVersion: popularVersion
      });
      if (disposed) {
        return;
      }
      popularMarked = updated.marked;
      popularVersion = updated.version;
      banner = {
        kind: 'success',
        message: updated.marked
          ? `Đã đánh dấu phổ biến trong ${scopeLabel}.`
          : `Đã bỏ cờ phổ biến trong ${scopeLabel}.`
      };
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError && error.status === 409) {
        banner = {
          kind: 'warn',
          message: 'Cờ phổ biến đã thay đổi. Đang tải lại phiên bản mới nhất.'
        };
        if (recipeDetail) {
          await loadFlags(recipeDetail.recipeId);
        }
      } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        banner = { kind: 'error', message: error.message };
      }
    } finally {
      if (!disposed) {
        flagBusy = false;
        render();
      }
    }
  };

  const handleOpenCookedUse = async (): Promise<void> => {
    if (!recipeDetail) {
      return;
    }
    const needs: Ui09UseNeedPrefill[] = recipeDetail.ingredients
      .filter((ing) => ing.requiredQuantity !== null && ing.requiredQuantity.trim() !== '')
      .map((ing) => ({
        foodId: ing.foodId,
        quantity: ing.requiredQuantity!,
        standardUnitId: ing.standardUnitId
      }));
    const first = needs[0];
    onOpenStockUse({
      foodId: first?.foodId,
      quantity: first?.quantity,
      standardUnitId: first?.standardUnitId ?? undefined,
      needs
    });
  };

  const renderSubNav = (): HTMLElement =>
    createEl(
      'nav',
      { className: 'tabs recipe-subnav', attrs: { 'aria-label': 'Cụm Công thức' } },
      createEl(
        'a',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: { href: ROUTES['ui-13'].hash, 'aria-selected': 'true', 'aria-current': 'page' }
        },
        createIcon('book-open', 'sm'),
        'Thư viện công thức'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: { type: 'button', 'aria-selected': 'false' },
          on: { click: onOpenSuggestions }
        },
        createIcon('sparkles', 'sm'),
        'Gợi ý AI'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn tab-btn--with-icon',
          attrs: { type: 'button', 'aria-selected': 'false' },
          on: { click: onOpenCollection }
        },
        createIcon('bookmark', 'sm'),
        'Bộ sưu tập'
      )
    );

  const renderCoverageMeter = (summary: Pick<RecipeSummaryDto, 'canCookNow' | 'coverageRatio'>): HTMLElement => {
    if (summary.canCookNow === null) {
      return createMeterBar({
        label: 'Độ phủ kho',
        valueText: 'Chưa xác minh kho',
        unknown: true
      });
    }
    const pct = parseCoveragePercent(summary.coverageRatio, summary.canCookNow);
    return createMeterBar({
      label: 'Độ phủ kho',
      percent: pct,
      tone: summary.canCookNow ? 'ok' : 'warn',
      valueText: `${pct}%`
    });
  };

  const renderDetailPanel = (): HTMLElement => {
    if (loadingDetail) {
      return createCard({
        body: createSkeletonPlaceholder('Đang tải chi tiết công thức…', 5)
      });
    }
    if (detailError) {
      return createCard({
        body: [
          createBanner('error', detailError),
          selectedRecipeId
            ? createEl(
                'div',
                { className: 'actions' },
                createEl(
                  'button',
                  {
                    className: 'btn',
                    attrs: { type: 'button' },
                    on: {
                      click: () => {
                        if (selectedRecipeId) {
                          void loadDetail(selectedRecipeId, {
                            servings: detailServings,
                            cookDate: detailCookDate
                          });
                        }
                      }
                    }
                  },
                  createIcon('refresh', 'sm'),
                  'Thử tải lại'
                )
              )
            : null
        ]
      });
    }
    if (!recipeDetail) {
      return createCard({
        body: createEmptyState({
          icon: 'utensils',
          title: 'Chọn một công thức để xem chi tiết',
          description:
            'Nhấn vào một món ăn trong danh sách bên trái để đối chiếu nguyên liệu Cần / Có / Thiếu theo kho thực tế và xem hướng dẫn chế biến.'
        })
      });
    }

    const detail = recipeDetail;
    const isInactive = detail.status === 'INACTIVE';
    const detailBadge = formatCoverageBadge(detail);

    const servingsInput = createEl('input', {
      id: 'ui13-detail-servings',
      className: 'input',
      attrs: { type: 'text', inputmode: 'decimal', value: detailServings }
    }) as HTMLInputElement;
    servingsInput.addEventListener('input', () => {
      detailServings = servingsInput.value;
    });

    const cookDateInput = createEl('input', {
      id: 'ui13-detail-cook-date',
      className: 'input',
      attrs: { type: 'date', value: detailCookDate }
    }) as HTMLInputElement;
    cookDateInput.addEventListener('change', () => {
      detailCookDate = cookDateInput.value;
    });

    const recalcForm = createEl(
      'form',
      {
        className: 'recipe-recalc-form',
        on: {
          submit: (e) => {
            e.preventDefault();
            const err = validatePositiveDecimalInput(detailServings);
            if (err) {
              banner = { kind: 'error', message: `Khẩu phần: ${err}` };
              render();
              return;
            }
            void loadDetail(detail.recipeId, {
              servings: detailServings.trim(),
              cookDate: detailCookDate
            });
          }
        }
      },
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui13-detail-servings' } }, 'Khẩu phần'),
          servingsInput
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui13-detail-cook-date' } }, 'Ngày nấu'),
          cookDateInput
        )
      ),
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          { className: 'btn', attrs: { type: 'submit' } },
          createIcon('refresh', 'sm'),
          'Đối chiếu lại kho'
        )
      )
    );

    const inventoryFailedBanner =
      detail.inventoryCheckStatus === 'FAILED'
        ? createEl(
            'div',
            { className: 'banner banner--warn', attrs: { role: 'alert' } },
            createEl(
              'div',
              { className: 'banner__main' },
              createIcon('alert-triangle', 'md'),
              createEl(
                'div',
                { className: 'banner__content' },
                createEl('span', { className: 'banner__title' }, 'Chưa tải được dữ liệu kho'),
                createEl(
                  'span',
                  {},
                  'Cột Có và Cần bổ sung hiển thị "Chưa xác minh" (tuyệt đối không suy thành 0).'
                )
              )
            ),
            createEl(
              'button',
              {
                className: 'btn',
                attrs: { type: 'button' },
                on: {
                  click: () =>
                    void loadDetail(detail.recipeId, {
                      servings: detailServings,
                      cookDate: detailCookDate
                    })
                }
              },
              createIcon('refresh', 'sm'),
              'Tải lại kho'
            )
          )
        : null;

    const ingRows = detail.ingredients.map((ing) =>
      createEl(
        'tr',
        {},
        createEl('td', { attrs: { 'data-label': 'Nguyên liệu' } }, createEl('strong', {}, ing.foodName)),
        createEl(
          'td',
          { className: 'tabular', attrs: { 'data-label': 'Cần' } },
          formatQtyUnit(ing.requiredQuantity, ing.unitLabel)
        ),
        createEl(
          'td',
          { className: 'tabular', attrs: { 'data-label': 'Có' } },
          ing.availability === 'UNKNOWN'
            ? 'Chưa xác minh'
            : formatQtyUnit(ing.availableQuantity, ing.unitLabel)
        ),
        createEl(
          'td',
          { className: 'tabular', attrs: { 'data-label': 'Cần bổ sung' } },
          ing.availability === 'UNKNOWN'
            ? 'Chưa xác minh'
            : formatQtyUnit(ing.missingQuantity, ing.unitLabel)
        ),
        createEl(
          'td',
          { attrs: { 'data-label': 'Tình trạng' } },
          createBadge(formatIngredientAvailability(ing), availabilityTone(ing))
        )
      )
    );

    const ingTable = createEl(
      'table',
      { className: 'data-table' },
      createEl(
        'thead',
        {},
        createEl(
          'tr',
          {},
          createEl('th', { attrs: { scope: 'col' } }, 'Nguyên liệu'),
          createEl('th', { attrs: { scope: 'col' } }, 'Cần'),
          createEl('th', { attrs: { scope: 'col' } }, 'Có'),
          createEl('th', { attrs: { scope: 'col' } }, 'Cần bổ sung'),
          createEl('th', { attrs: { scope: 'col' } }, 'Tình trạng')
        )
      ),
      createEl('tbody', {}, ...ingRows)
    );

    const stepsList = createEl(
      'ol',
      { className: 'recipe-steps' },
      ...detail.steps.map((step) => createEl('li', {}, step))
    );

    return createCard({
      title: detail.title,
      subtitle: `Khẩu phần gốc: ${detail.baseServings} · Đang đối chiếu cho ${detail.servings} khẩu phần (${detail.cookDate})`,
      headerRight: createEl('span', { className: detailBadge.className }, detailBadge.label),
      body: [
        createEl(
          'div',
          { className: 'meta-line' },
          createBadge(
            isInactive ? 'Lịch sử · Ngừng sử dụng' : 'Đang sử dụng',
            isInactive ? 'muted' : 'ok'
          ),
          createBadge(
            detail.sourceKind === 'CURATED' ? 'Thư viện chuẩn' : 'Bản cá nhân',
            detail.sourceKind === 'CURATED' ? 'info' : 'family'
          )
        ),
        renderCoverageMeter(
          detail.inventoryCheckStatus === 'FAILED'
            ? { canCookNow: null, coverageRatio: null }
            : detail
        ),
        recalcForm,
        inventoryFailedBanner,
        createEl('h3', {}, 'Nguyên liệu & Đối chiếu kho'),
        ingTable,
        createEl('h3', {}, 'Hướng dẫn chế biến'),
        stepsList
      ],
      footer: createEl(
        'div',
        { className: 'actions recipe-detail-actions' },
        createEl(
          'button',
          {
            className: 'btn btn--primary',
            attrs: {
              type: 'button',
              disabled: isInactive ? true : undefined
            },
            on: {
              click: () => {
                if (!isInactive) {
                  onAddToPlan({
                    recipeVersionId: detail.recipeVersionId,
                    title: detail.title,
                    servings: detail.servings
                  });
                }
              }
            }
          },
          createIcon('calendar', 'sm'),
          'Đưa vào kế hoạch'
        ),
        createEl(
          'button',
          {
            className: favoriteMarked ? 'btn btn--saved' : 'btn',
            attrs: { type: 'button', disabled: flagBusy ? true : undefined },
            on: { click: () => void handleToggleFavorite() }
          },
          createIcon('bookmark', 'sm'),
          favoriteMarked ? 'Bỏ yêu thích' : 'Yêu thích'
        ),
        createEl(
          'button',
          {
            className: popularMarked ? 'btn btn--saved' : 'btn',
            attrs: { type: 'button', disabled: flagBusy ? true : undefined },
            on: { click: () => void handleTogglePopular() }
          },
          createIcon('sparkles', 'sm'),
          popularMarked ? 'Bỏ phổ biến' : 'Đặt phổ biến'
        ),
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button' },
            on: { click: () => void handleOpenCookedUse() }
          },
          createIcon('utensils', 'sm'),
          'Đã nấu · Ghi đã dùng…'
        )
      )
    });
  };

  const render = (): void => {
    if (disposed) {
      return;
    }
    clearChildren(container);

    const header = createPageHeader({
      title: 'Thư viện công thức',
      subtitle: 'Tìm món ăn và đối chiếu nguyên liệu theo khẩu phần, ngày nấu và kho thực tế.',
      scopeLabel,
      note: 'Đối chiếu kho chỉ đọc — không tự ghi đã nấu. Nhấn "Đã nấu · Ghi đã dùng…" để xem trước các lô sẽ trừ (lô hết hạn sớm dùng trước).',
      actions: [
        createEl(
          'button',
          {
            className: 'btn btn--culinary',
            attrs: { type: 'button' },
            on: { click: onOpenSuggestions }
          },
          createIcon('sparkles', 'sm'),
          'Gợi ý món ăn AI'
        )
      ]
    });

    const qInput = createEl('input', {
      id: 'ui13-search-q',
      className: 'input',
      attrs: { type: 'search', placeholder: 'Tìm tên món ăn…', value: searchQuery }
    }) as HTMLInputElement;
    qInput.addEventListener('input', () => {
      searchQuery = qInput.value;
    });

    const foodSelect = createEl(
      'select',
      { id: 'ui13-search-food', className: 'input' },
      createEl('option', { attrs: { value: '' } }, 'Tất cả nguyên liệu'),
      ...foodOptions.map((f) =>
        createEl(
          'option',
          { attrs: { value: f.id, selected: f.id === selectedFoodId ? true : undefined } },
          f.label
        )
      )
    ) as HTMLSelectElement;
    foodSelect.addEventListener('change', () => {
      selectedFoodId = foodSelect.value;
    });

    const useInvCheck = createEl('input', {
      id: 'ui13-use-inventory',
      attrs: { type: 'checkbox', checked: useInventory ? true : undefined }
    }) as HTMLInputElement;
    useInvCheck.addEventListener('change', () => {
      useInventory = useInvCheck.checked;
    });

    const servingsInput = createEl('input', {
      id: 'ui13-search-servings',
      className: 'input',
      attrs: { type: 'text', inputmode: 'decimal', placeholder: 'Mặc định theo món', value: searchServings }
    }) as HTMLInputElement;
    servingsInput.addEventListener('input', () => {
      searchServings = servingsInput.value;
    });

    const cookDateInput = createEl('input', {
      id: 'ui13-search-cook-date',
      className: 'input',
      attrs: { type: 'date', value: searchCookDate }
    }) as HTMLInputElement;
    cookDateInput.addEventListener('change', () => {
      searchCookDate = cookDateInput.value;
    });

    const filterCard = createCard({
      title: 'Bộ lọc & Đối chiếu kho',
      body: createEl(
        'form',
        {
          on: {
            submit: (e) => {
              e.preventDefault();
              void loadSearch(1);
            }
          }
        },
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui13-search-q' } }, 'Tên món'),
            createEl(
              'div',
              { className: 'search-wrap' },
              createEl('span', { className: 'search-wrap__icon' }, createIcon('search', 'sm')),
              qInput
            )
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui13-search-food' } }, 'Nguyên liệu'),
            foodSelect
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui13-search-servings' } }, 'Khẩu phần'),
            servingsInput
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui13-search-cook-date' } }, 'Ngày nấu'),
            cookDateInput
          )
        ),
        createEl(
          'label',
          { className: 'checkbox-row', attrs: { for: 'ui13-use-inventory' } },
          useInvCheck,
          createEl('span', {}, 'Ưu tiên tìm theo nguyên liệu đang có trong kho')
        ),
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'submit', disabled: loadingList ? true : undefined }
            },
            createIcon('search', 'sm'),
            loadingList ? 'Đang tìm…' : 'Tìm công thức'
          ),
          createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button', disabled: loadingList ? true : undefined },
              on: {
                click: () => {
                  searchQuery = '';
                  selectedFoodId = '';
                  useInventory = false;
                  searchServings = '';
                  searchCookDate = getTodayVnDate();
                  void loadSearch(1);
                }
              }
            },
            'Đặt lại'
          )
        )
      )
    });

    let listPanel: HTMLElement;
    if (loadingList && !searchResult) {
      listPanel = createCard({
        body: createSkeletonPlaceholder('Đang tải danh sách công thức…', 4)
      });
    } else if (listError) {
      listPanel = createCard({
        body: [
          createBanner('error', listError),
          createEl(
            'div',
            { className: 'actions' },
            createEl(
              'button',
              {
                className: 'btn',
                attrs: { type: 'button' },
                on: { click: () => void loadSearch() }
              },
              createIcon('refresh', 'sm'),
              'Thử tải lại'
            )
          )
        ]
      });
    } else if (!searchResult || searchResult.items.length === 0) {
      listPanel = createCard({
        body: createEmptyState({
          icon: 'book-open',
          title: 'Không tìm thấy công thức phù hợp',
          description: 'Thử nới bộ lọc hoặc chuyển sang Gợi ý món ăn AI để đề xuất từ nguyên liệu hiện có.',
          action: createEl(
            'div',
            { className: 'actions' },
            createEl(
              'button',
              {
                className: 'btn',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    searchQuery = '';
                    selectedFoodId = '';
                    useInventory = false;
                    searchServings = '';
                    void loadSearch(1);
                  }
                }
              },
              'Đặt lại bộ lọc'
            ),
            createEl(
              'button',
              {
                className: 'btn btn--culinary',
                attrs: { type: 'button' },
                on: { click: onOpenSuggestions }
              },
              createIcon('sparkles', 'sm'),
              'Mở Gợi ý AI'
            )
          )
        })
      });
    } else {
      const cards = searchResult.items.map((item) => {
        const badge = formatCoverageBadge(item);
        const isSelected = item.recipeId === selectedRecipeId;
        const visualTone =
          item.canCookNow === null
            ? 'recipe-card__visual--muted'
            : item.canCookNow
              ? 'recipe-card__visual--ok'
              : 'recipe-card__visual--warn';
        const cardCls = isSelected
          ? 'recipe-card recipe-list-card recipe-list-card--selected'
          : 'recipe-card recipe-list-card';

        return createEl(
          'article',
          { className: cardCls },
          createEl(
            'div',
            { className: `recipe-card__visual ${visualTone}` },
            createEl(
              'div',
              { className: 'recipe-list-card__title-row' },
              createEl('span', { className: 'dish-emblem' }, createIcon('utensils', 'md')),
              createEl(
                'div',
                {},
                createEl('h3', {}, item.title),
                createEl(
                  'span',
                  { className: 'field-hint' },
                  `${item.sourceKind === 'CURATED' ? 'Thư viện chuẩn' : 'Bản cá nhân'} · ${item.baseServings} khẩu phần gốc`
                )
              )
            ),
            createEl('span', { className: badge.className }, badge.label)
          ),
          createEl(
            'div',
            { className: 'recipe-card__body' },
            renderCoverageMeter(item)
          ),
          createEl(
            'div',
            { className: 'recipe-card__actions' },
            createEl(
              'button',
              {
                className: isSelected ? 'btn btn--primary' : 'btn',
                attrs: { type: 'button', 'aria-pressed': isSelected ? 'true' : 'false' },
                on: {
                  click: () =>
                    void loadDetail(item.recipeId, {
                      servings: searchServings.trim() || undefined,
                      cookDate: searchCookDate || undefined
                    })
                }
              },
              isSelected ? 'Đang xem chi tiết' : 'Xem & đối chiếu'
            )
          )
        );
      });

      listPanel = createCard({
        title: `Kết quả theo độ phủ (${searchResult.total})`,
        subtitle:
          searchResult.inventoryCheckStatus === 'FAILED'
            ? 'Chưa xác minh được kho ở lượt tìm này — các món hiển thị nhãn Chưa xác minh kho.'
            : 'Sắp xếp ưu tiên món có độ phủ nguyên liệu cao hơn.',
        body: createEl('div', { className: 'recipe-list-stack' }, ...cards),
        footer: createPaginationBar({
          page: searchResult.page,
          pageSize: searchResult.pageSize,
          total: searchResult.total,
          disabled: loadingList,
          onPageChange: (nextPage) => {
            void loadSearch(nextPage);
          }
        })
      });
    }

    container.appendChild(
      createEl(
        'section',
        { className: 'stack-lg' },
        header,
        renderSubNav(),
        banner ? createBanner(banner.kind, banner.message) : null,
        filterCard,
        createEl('div', { className: 'panel-grid recipe-master-detail' }, listPanel, renderDetailPanel())
      )
    );
  };

  void (async () => {
    try {
      const foodPage = await api.lookupActiveOptions({ kind: 'FOOD', pageSize: 100 });
      if (!disposed) {
        foodOptions = foodPage.items;
      }
    } catch {
      // Optional filter dropdown; R1 still works without it
    }
    if (!disposed) {
      await loadSearch();
      if (initialRecipeId) {
        await loadDetail(initialRecipeId, { cookDate: searchCookDate });
      }
    }
  })();

  return () => {
    disposed = true;
  };
}
