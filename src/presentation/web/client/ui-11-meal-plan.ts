import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CatalogOptionDto,
  type MealDishWriteDto,
  type MealPlanSummaryDto,
  type MealPlanViewDto,
  type MealTypeDto,
  type PeriodTypeDto,
  type PlanStatusDto,
  type RecipeSummaryDto,
  type RequirementsViewDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder,
  resolveFoodLabel,
  resolveUnitLabel
} from './components.js';
import { clearChildren, createBanner, createEl } from './dom-safe.js';
import { createIcon } from './icons.js';

/**
 * UI-11 · Kế hoạch bữa ăn (UC-08, ST-32/33, D1–D6).
 * - Lưu bản nháp (D2), cập nhật / xác nhận (D4 PUT toàn bộ slots + expectedVersion), ẩn (D5).
 * - Không bao giờ lùi CONFIRMED -> DRAFT; lưu kế hoạch không tự trừ kho.
 * - Hỗ trợ nhận món chọn sẵn từ UI-13 (recipeVersionId) hoặc UI-14 (candidateId).
 */

export interface Ui11PrefillDish {
  readonly recipeVersionId?: string | null;
  readonly candidateId?: string | null;
  readonly title?: string | null;
  readonly servings?: string | null;
}

export interface Ui11Options {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly initialPlanId?: string | null;
  readonly prefillDish?: Ui11PrefillDish;
  readonly onOpenShortage: (planId: string) => void;
  readonly onOpenRecipes: () => void;
  readonly onOpenSuggestions: () => void;
}

interface EditableDishRow {
  dishId?: string;
  title: string;
  recipeVersionId: string | null;
  candidateId: string | null;
  servings: string;
  mealDate: string;
  mealType: MealTypeDto;
  usableForNew: boolean;
}

const MEAL_TYPE_LABELS: Readonly<Record<MealTypeDto, string>> = {
  BREAKFAST: 'Sáng',
  LUNCH: 'Trưa',
  DINNER: 'Tối',
  SNACK: 'Phụ'
};

const STATUS_LABELS: Readonly<Record<PlanStatusDto, string>> = {
  DRAFT: 'Nháp',
  CONFIRMED: 'Đã xác nhận'
};

function todayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function mountUi11MealPlan(options: Ui11Options): () => void {
  const { container, api, scopeId, scopeLabel } = options;
  let disposed = false;
  let plans: readonly MealPlanSummaryDto[] = [];
  let currentPage = 1;
  let pageSize = 50;
  let totalPlans = 0;
  let selectedPlan: MealPlanViewDto | null = null;
  let requirements: RequirementsViewDto | null = null;
  let statusFilter: '' | PlanStatusDto = '';
  let loading = true;
  let submitting = false;
  let errorMsg: string | null = null;
  let noticeMsg: string | null = null;

  const today = todayIsoLocal();
  let formPlanType: PeriodTypeDto = 'DAY';
  let formStartDate = today;
  let formEndDate = today;
  let formDishes: EditableDishRow[] = [];

  // K01 catalog lookup for D6 requirements table (F1-02)
  let foodOptions: readonly CatalogOptionDto[] = [];
  let conversionOptions: readonly CatalogOptionDto[] = [];

  // Inline library recipe picker state (F1-01)
  let pickerOpen = false;
  let pickerQuery = '';
  let pickerLoading = false;
  let pickerError: string | null = null;
  let pickerRecipes: readonly RecipeSummaryDto[] = [];
  let pickerMealType: MealTypeDto = 'DINNER';
  let pickerDate = today;

  // Keep prefillDish pending so opening an existing plan appends instead of overwriting (F1-01)
  let pendingPrefillDish: Ui11PrefillDish | null =
    options.prefillDish && (options.prefillDish.recipeVersionId || options.prefillDish.candidateId)
      ? options.prefillDish
      : null;

  function makeDishRowFromPrefill(prefill: Ui11PrefillDish, mealDate: string): EditableDishRow {
    return {
      title: prefill.title ?? 'Món đã chọn',
      recipeVersionId: prefill.recipeVersionId ?? null,
      candidateId: prefill.candidateId ?? null,
      servings: prefill.servings ?? '2',
      mealDate,
      mealType: 'DINNER',
      usableForNew: true
    };
  }

  if (pendingPrefillDish && !options.initialPlanId) {
    formDishes.push(makeDishRowFromPrefill(pendingPrefillDish, today));
  }

  async function loadCatalogOptions(): Promise<void> {
    try {
      const [foodPage, convPage] = await Promise.all([
        api.lookupActiveOptions({ kind: 'FOOD', page: 1, pageSize: 100 }),
        api.lookupActiveOptions({ kind: 'CONVERSION', page: 1, pageSize: 100 })
      ]);
      if (disposed) return;
      foodOptions = foodPage.items;
      conversionOptions = convPage.items;
      render();
    } catch {
      // Optional catalog labels must not block meal plan editing
    }
  }

  async function loadPickerRecipes(): Promise<void> {
    pickerLoading = true;
    pickerError = null;
    render();
    try {
      const res = await api.searchRecipes(scopeId, {
        q: pickerQuery.trim() || undefined,
        useInventory: true,
        page: 1,
        pageSize: 20
      });
      if (disposed) return;
      pickerRecipes = res.items;
    } catch (err) {
      if (disposed) return;
      pickerError =
        err instanceof ApiHttpError || err instanceof ApiNetworkError
          ? err.message
          : 'Không tải được thư viện công thức.';
    } finally {
      if (!disposed) {
        pickerLoading = false;
        render();
      }
    }
  }

  function syncDishesDateRange(): void {
    const effectiveEnd = formPlanType === 'DAY' ? formStartDate : formEndDate;
    if (!formStartDate) return;
    if (pickerDate < formStartDate || (effectiveEnd && pickerDate > effectiveEnd)) {
      pickerDate = formStartDate;
    }
    for (const dish of formDishes) {
      if (!dish.usableForNew) continue;
      if (dish.mealDate < formStartDate) {
        dish.mealDate = formStartDate;
      } else if (effectiveEnd && dish.mealDate > effectiveEnd) {
        dish.mealDate = effectiveEnd;
      }
    }
  }

  function addRecipeFromPicker(recipe: RecipeSummaryDto): void {
    const targetDate =
      pickerDate >= formStartDate && pickerDate <= (formPlanType === 'DAY' ? formStartDate : formEndDate)
        ? pickerDate
        : formStartDate;
    formDishes.push({
      title: recipe.title,
      recipeVersionId: recipe.recipeVersionId,
      candidateId: null,
      servings: recipe.baseServings || '2',
      mealDate: targetDate,
      mealType: pickerMealType,
      usableForNew: true
    });
    noticeMsg = `Đã thêm món "${recipe.title}" vào kế hoạch.`;
    errorMsg = null;
    render();
  }

  function syncFormFromPlan(plan: MealPlanViewDto, appendPendingPrefill = false): void {
    formPlanType = plan.planType;
    formStartDate = plan.startDate;
    formEndDate = plan.endDate;
    pickerDate = plan.startDate;
    formDishes = [];
    for (const slot of plan.slots) {
      for (const dish of slot.dishes) {
        formDishes.push({
          dishId: dish.dishId,
          title: dish.title,
          recipeVersionId: dish.recipeVersionId,
          candidateId: dish.candidateId,
          servings: dish.servings,
          mealDate: slot.mealDate,
          mealType: slot.mealType,
          usableForNew: dish.usableForNew
        });
      }
    }
    if (appendPendingPrefill && pendingPrefillDish) {
      const appended = makeDishRowFromPrefill(pendingPrefillDish, plan.startDate);
      formDishes.push(appended);
      noticeMsg = `Đã nối thêm món "${appended.title}" vào kế hoạch đang mở. Hãy kiểm tra và lưu thay đổi.`;
      pendingPrefillDish = null;
    }
  }

  async function loadPlans(
    selectId?: string | null,
    targetPage = currentPage,
    appendPrefill = false
  ): Promise<void> {
    currentPage = targetPage;
    loading = true;
    errorMsg = null;
    render();
    try {
      const page = await api.listMealPlans(scopeId, {
        status: statusFilter || undefined,
        page: currentPage,
        pageSize
      });
      if (disposed) return;
      plans = page.items;
      currentPage = page.page;
      pageSize = page.pageSize;
      totalPlans = page.total;
      const targetId = selectId ?? selectedPlan?.planId ?? null;
      if (targetId) {
        const detail = await api.getMealPlan(scopeId, targetId);
        if (disposed) return;
        selectedPlan = detail;
        syncFormFromPlan(detail, appendPrefill);
      }
    } catch (err) {
      if (disposed) return;
      errorMsg =
        err instanceof ApiHttpError || err instanceof ApiNetworkError
          ? err.message
          : 'Không tải được danh sách kế hoạch.';
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  }

  function buildSlotsPayload(): {
    mealDate: string;
    mealType: MealTypeDto;
    dishes: MealDishWriteDto[];
  }[] {
    const slotMap = new Map<
      string,
      { mealDate: string; mealType: MealTypeDto; dishes: MealDishWriteDto[] }
    >();
    for (const row of formDishes) {
      const key = `${row.mealDate}|${row.mealType}`;
      let slot = slotMap.get(key);
      if (!slot) {
        slot = { mealDate: row.mealDate, mealType: row.mealType, dishes: [] };
        slotMap.set(key, slot);
      }
      slot.dishes.push({
        ...(row.dishId ? { dishId: row.dishId } : {}),
        recipeVersionId: row.recipeVersionId,
        candidateId: row.candidateId,
        servings: row.servings.trim()
      });
    }
    return Array.from(slotMap.values());
  }

  async function handleSave(targetStatus: PlanStatusDto): Promise<void> {
    if (submitting) return;
    if (formDishes.length === 0) {
      errorMsg = 'Cần ít nhất một món ăn trong kế hoạch.';
      render();
      return;
    }
    submitting = true;
    errorMsg = null;
    noticeMsg = null;
    render();

    try {
      const slots = buildSlotsPayload();
      let saved: MealPlanViewDto;
      if (!selectedPlan) {
        saved = await api.createMealPlan(scopeId, {
          planType: formPlanType,
          startDate: formStartDate,
          endDate: formPlanType === 'DAY' ? formStartDate : formEndDate,
          slots
        });
        noticeMsg = 'Đã lưu kế hoạch nháp (Lưu kế hoạch không tự trừ kho).';
      } else {
        const nextStatus: PlanStatusDto =
          selectedPlan.status === 'CONFIRMED' ? 'CONFIRMED' : targetStatus;
        saved = await api.replaceMealPlan(scopeId, selectedPlan.planId, {
          planType: formPlanType,
          startDate: formStartDate,
          endDate: formPlanType === 'DAY' ? formStartDate : formEndDate,
          slots,
          status: nextStatus,
          expectedVersion: selectedPlan.version
        });
        noticeMsg =
          nextStatus === 'CONFIRMED'
            ? 'Đã xác nhận kế hoạch bữa ăn (Lưu kế hoạch không tự trừ kho).'
            : 'Đã cập nhật kế hoạch bữa ăn (Lưu kế hoạch không tự trừ kho).';
      }
      if (disposed) return;
      selectedPlan = saved;
      pendingPrefillDish = null;
      syncFormFromPlan(saved);
      requirements = null;
      await loadPlans(saved.planId);
    } catch (err) {
      if (disposed) return;
      if (err instanceof ApiHttpError && err.status === 409 && selectedPlan) {
        errorMsg =
          'Kế hoạch đã thay đổi ở phiên khác (409). Đã tải bản mới nhất; hãy kiểm tra lại trước khi lưu.';
        await loadPlans(selectedPlan.planId);
        return;
      }
      errorMsg =
        err instanceof ApiHttpError || err instanceof ApiNetworkError
          ? err.message
          : 'Không lưu được kế hoạch.';
    } finally {
      if (!disposed) {
        submitting = false;
        render();
      }
    }
  }

  async function handleHidePlan(): Promise<void> {
    if (!selectedPlan || submitting) return;
    submitting = true;
    errorMsg = null;
    noticeMsg = null;
    render();
    try {
      await api.hideMealPlan(scopeId, selectedPlan.planId, selectedPlan.version);
      if (disposed) return;
      selectedPlan = null;
      formDishes = [];
      requirements = null;
      noticeMsg = 'Đã ẩn kế hoạch (vẫn giữ lịch sử tham chiếu).';
      await loadPlans(null);
    } catch (err) {
      if (disposed) return;
      errorMsg =
        err instanceof ApiHttpError || err instanceof ApiNetworkError
          ? err.message
          : 'Không ẩn được kế hoạch.';
    } finally {
      if (!disposed) {
        submitting = false;
        render();
      }
    }
  }

  async function handleLoadRequirements(): Promise<void> {
    if (!selectedPlan || submitting) return;
    errorMsg = null;
    try {
      const reqs = await api.getPlanRequirements(scopeId, selectedPlan.planId);
      if (disposed) return;
      requirements = reqs;
      render();
    } catch (err) {
      if (disposed) return;
      errorMsg =
        err instanceof ApiHttpError || err instanceof ApiNetworkError
          ? err.message
          : 'Không tính được nhu cầu nguyên liệu.';
      render();
    }
  }

  function renderDishSourceBadge(dish: EditableDishRow): HTMLElement {
    if (!dish.usableForNew) {
      return createBadge('Lịch sử · Ngừng sử dụng', 'muted', 'clock');
    }
    if (dish.candidateId) {
      return createBadge('Gợi ý AI', 'culinary', 'sparkles');
    }
    return createBadge('Thư viện', 'info', 'book-open');
  }

  function render(): void {
    clearChildren(container);

    const header = createPageHeader({
      title: 'Kế hoạch bữa ăn',
      subtitle: 'Sắp xếp món ăn theo ngày và buổi, xác nhận thực đơn và đối chiếu nguyên liệu còn thiếu.',
      scopeLabel,
      note: 'Lưu kế hoạch không tự trừ kho. Kho chỉ thay đổi khi bạn chủ động ghi nhận biến động ở UI-09.',
      actions: [
        createEl(
          'button',
          {
            className: 'btn btn--primary',
            attrs: { type: 'button' },
            on: {
              click: () => {
                selectedPlan = null;
                requirements = null;
                pendingPrefillDish = null;
                formPlanType = 'DAY';
                formStartDate = today;
                formEndDate = today;
                pickerDate = today;
                formDishes = [];
                noticeMsg = null;
                errorMsg = null;
                render();
              }
            }
          },
          createIcon('plus', 'sm'),
          'Tạo kế hoạch mới'
        ),
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button' },
            on: { click: () => options.onOpenRecipes() }
          },
          createIcon('book-open', 'sm'),
          'Chọn từ Thư viện'
        ),
        createEl(
          'button',
          {
            className: 'btn btn--culinary',
            attrs: { type: 'button' },
            on: { click: () => options.onOpenSuggestions() }
          },
          createIcon('sparkles', 'sm'),
          'Gợi ý AI'
        )
      ]
    });

    const statusSelect = createEl(
      'select',
      {
        id: 'ui11-status-filter',
        className: 'input',
        attrs: { 'aria-label': 'Lọc trạng thái kế hoạch' },
        on: {
          change: (e) => {
            statusFilter = (e.target as HTMLSelectElement).value as '' | PlanStatusDto;
            void loadPlans(null, 1);
          }
        }
      },
      createEl('option', { attrs: { value: '', selected: statusFilter === '' ? true : undefined } }, 'Tất cả trạng thái'),
      createEl('option', { attrs: { value: 'DRAFT', selected: statusFilter === 'DRAFT' ? true : undefined } }, 'Nháp'),
      createEl(
        'option',
        { attrs: { value: 'CONFIRMED', selected: statusFilter === 'CONFIRMED' ? true : undefined } },
        'Đã xác nhận'
      )
    );

    let listBody: HTMLElement;
    if (loading) {
      listBody = createSkeletonPlaceholder('Đang tải danh sách kế hoạch…', 3);
    } else if (plans.length === 0) {
      listBody = createEmptyState({
        icon: 'calendar',
        title: 'Chưa có kế hoạch bữa ăn',
        description: 'Chọn món từ Thư viện công thức hoặc Gợi ý AI để lập kế hoạch cho ngày hoặc tuần.'
      });
    } else {
      const tbody = createEl('tbody');
      for (const p of plans) {
        const isCurrent = selectedPlan?.planId === p.planId;
        tbody.appendChild(
          createEl(
            'tr',
            {},
            createEl('td', { dataset: { label: 'Kỳ' } }, p.planType === 'DAY' ? 'Ngày' : 'Tuần'),
            createEl('td', { className: 'tabular', dataset: { label: 'Từ ngày' } }, p.startDate),
            createEl('td', { className: 'tabular', dataset: { label: 'Đến ngày' } }, p.endDate),
            createEl(
              'td',
              { dataset: { label: 'Trạng thái' } },
              createBadge(STATUS_LABELS[p.status], p.status === 'CONFIRMED' ? 'ok' : 'warn')
            ),
            createEl('td', { className: 'tabular', dataset: { label: 'Phiên bản' } }, `v${p.version}`),
            createEl(
              'td',
              { dataset: { label: 'Thao tác' } },
              createEl(
                'button',
                {
                  className: isCurrent ? 'btn btn--primary' : 'btn',
                  attrs: { type: 'button' },
                  on: {
                    click: () => {
                      requirements = null;
                      void loadPlans(p.planId, currentPage, true);
                    }
                  }
                },
                isCurrent ? 'Đang mở' : 'Mở'
              )
            )
          )
        );
      }
      listBody = createEl(
        'table',
        { className: 'data-table' },
        createEl(
          'thead',
          {},
          createEl(
            'tr',
            {},
            createEl('th', { attrs: { scope: 'col' } }, 'Kỳ'),
            createEl('th', { attrs: { scope: 'col' } }, 'Từ ngày'),
            createEl('th', { attrs: { scope: 'col' } }, 'Đến ngày'),
            createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái'),
            createEl('th', { attrs: { scope: 'col' } }, 'Phiên bản'),
            createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
          )
        ),
        tbody
      );
    }

    const plansCard = createCard({
      title: `Danh sách kế hoạch (${totalPlans || plans.length})`,
      subtitle: 'Mở một kế hoạch để chỉnh sửa bữa ăn, xác nhận hoặc tính nguyên liệu còn thiếu.',
      headerRight: createEl('div', { className: 'plan-filter-wrap' }, statusSelect),
      body: listBody,
      footer: createPaginationBar({
        page: currentPage,
        pageSize,
        total: totalPlans,
        disabled: loading,
        onPageChange: (nextPage) => {
          void loadPlans(undefined, nextPage);
        }
      })
    });

    // Editor Card
    const periodFields = createEl(
      'div',
      { className: 'fields' },
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui11-plan-type' } }, 'Kỳ kế hoạch'),
        createEl(
          'select',
          {
            id: 'ui11-plan-type',
            className: 'input',
            on: {
              change: (e) => {
                formPlanType = (e.target as HTMLSelectElement).value as PeriodTypeDto;
                if (formPlanType === 'DAY') {
                  formEndDate = formStartDate;
                }
                syncDishesDateRange();
                render();
              }
            }
          },
          createEl('option', { attrs: { value: 'DAY', selected: formPlanType === 'DAY' ? true : undefined } }, 'Ngày'),
          createEl('option', { attrs: { value: 'WEEK', selected: formPlanType === 'WEEK' ? true : undefined } }, 'Tuần')
        )
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui11-start-date' } }, 'Từ ngày'),
        createEl('input', {
          id: 'ui11-start-date',
          className: 'input',
          attrs: { type: 'date', value: formStartDate },
          on: {
            change: (e) => {
              formStartDate = (e.target as HTMLInputElement).value;
              if (formPlanType === 'DAY' || (formEndDate && formEndDate < formStartDate)) {
                formEndDate = formStartDate;
              }
              syncDishesDateRange();
              render();
            }
          }
        })
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui11-end-date' } }, 'Đến ngày'),
        createEl('input', {
          id: 'ui11-end-date',
          className: 'input',
          attrs: { type: 'date', value: formEndDate, disabled: formPlanType === 'DAY' ? true : undefined },
          on: {
            change: (e) => {
              formEndDate = (e.target as HTMLInputElement).value;
              syncDishesDateRange();
              render();
            }
          }
        })
      )
    );

    const togglePickerBtn = createEl(
      'button',
      {
        id: 'ui11-toggle-picker-btn',
        className: pickerOpen ? 'btn' : 'btn btn--primary',
        attrs: { type: 'button', 'aria-expanded': pickerOpen ? 'true' : 'false' },
        on: {
          click: () => {
            pickerOpen = !pickerOpen;
            if (pickerOpen && pickerRecipes.length === 0 && !pickerLoading) {
              void loadPickerRecipes();
            } else {
              render();
            }
          }
        }
      },
      createIcon(pickerOpen ? 'x' : 'plus', 'sm'),
      pickerOpen ? 'Đóng bộ chọn món' : '+ Thêm món từ thư viện'
    );

    const pickerToolbar = createEl(
      'div',
      { className: 'actions' },
      togglePickerBtn,
      createEl(
        'button',
        {
          className: 'btn',
          attrs: { type: 'button' },
          on: { click: () => options.onOpenRecipes() }
        },
        createIcon('book-open', 'sm'),
        'Mở Thư viện (UI-13)'
      ),
      createEl(
        'button',
        {
          className: 'btn btn--culinary',
          attrs: { type: 'button' },
          on: { click: () => options.onOpenSuggestions() }
        },
        createIcon('sparkles', 'sm'),
        'Gợi ý AI (UI-14)'
      )
    );

    let recipePickerPanel: HTMLElement | null = null;
    if (pickerOpen) {
      const pickerSearchInput = createEl('input', {
        id: 'ui11-picker-query',
        className: 'input',
        attrs: {
          type: 'search',
          value: pickerQuery,
          placeholder: 'Tìm công thức theo tên…'
        },
        on: {
          input: (e) => {
            pickerQuery = (e.target as HTMLInputElement).value;
          }
        }
      });
      const pickerMealSelect = createEl(
        'select',
        {
          id: 'ui11-picker-meal-type',
          className: 'input',
          attrs: { 'aria-label': 'Buổi ăn mặc định khi thêm món' },
          on: {
            change: (e) => {
              pickerMealType = (e.target as HTMLSelectElement).value as MealTypeDto;
            }
          }
        },
        ...(['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK'] as const).map((mt) =>
          createEl(
            'option',
            { attrs: { value: mt, selected: pickerMealType === mt ? true : undefined } },
            MEAL_TYPE_LABELS[mt]
          )
        )
      );
      const pickerDateInput = createEl('input', {
        id: 'ui11-picker-date',
        className: 'input',
        attrs: { type: 'date', value: pickerDate, 'aria-label': 'Ngày nấu khi thêm món' },
        on: {
          change: (e) => {
            pickerDate = (e.target as HTMLInputElement).value;
          }
        }
      });

      let pickerResultsNode: HTMLElement;
      if (pickerLoading) {
        pickerResultsNode = createSkeletonPlaceholder('Đang tải công thức thư viện…', 2);
      } else if (pickerError) {
        pickerResultsNode = createBanner('error', pickerError);
      } else if (pickerRecipes.length === 0) {
        pickerResultsNode = createEl(
          'p',
          { className: 'empty-state' },
          'Không tìm thấy công thức phù hợp trong thư viện.'
        );
      } else {
        const pickerTbody = createEl(
          'tbody',
          {},
          ...pickerRecipes.map((r) =>
            createEl(
              'tr',
              {},
              createEl('td', { dataset: { label: 'Món ăn' } }, createEl('strong', {}, r.title)),
              createEl('td', { className: 'tabular', dataset: { label: 'Khẩu phần gốc' } }, r.baseServings),
              createEl(
                'td',
                { dataset: { label: 'Thao tác' } },
                createEl(
                  'button',
                  {
                    className: 'btn btn--primary btn--sm',
                    attrs: { type: 'button', 'aria-label': `Thêm món ${r.title}` },
                    on: { click: () => addRecipeFromPicker(r) }
                  },
                  createIcon('plus', 'sm'),
                  'Thêm'
                )
              )
            )
          )
        );
        pickerResultsNode = createEl(
          'table',
          { className: 'data-table' },
          createEl(
            'thead',
            {},
            createEl(
              'tr',
              {},
              createEl('th', { attrs: { scope: 'col' } }, 'Món ăn'),
              createEl('th', { attrs: { scope: 'col' } }, 'Khẩu phần gốc'),
              createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
            )
          ),
          pickerTbody
        );
      }

      recipePickerPanel = createEl(
        'div',
        { id: 'ui11-recipe-picker', className: 'subpanel stack-md' },
        createEl(
          'form',
          {
            className: 'fields',
            on: {
              submit: (e) => {
                e.preventDefault();
                void loadPickerRecipes();
              }
            }
          },
          createEl('div', { className: 'field-group' }, createEl('label', { attrs: { for: 'ui11-picker-query' } }, 'Tìm công thức'), pickerSearchInput),
          createEl('div', { className: 'field-group' }, createEl('label', { attrs: { for: 'ui11-picker-date' } }, 'Ngày nấu'), pickerDateInput),
          createEl('div', { className: 'field-group' }, createEl('label', { attrs: { for: 'ui11-picker-meal-type' } }, 'Buổi ăn'), pickerMealSelect),
          createEl(
            'div',
            { className: 'field-group' },
            createEl(
              'button',
              { className: 'btn', attrs: { type: 'submit', disabled: pickerLoading ? true : undefined } },
              createIcon('search', 'sm'),
              'Tìm'
            )
          )
        ),
        pickerResultsNode
      );
    }

    let dishesBuilder: HTMLElement;
    if (formDishes.length === 0) {
      dishesBuilder = createEmptyState({
        icon: 'utensils',
        title: 'Chưa có món ăn trong kế hoạch này',
        description: 'Bấm "+ Thêm món từ thư viện" ngay phía trên, hoặc chọn từ UI-13 / Gợi ý AI (UI-14) để bắt đầu.'
      });
    } else {
      const dishCards = formDishes.map((dish, idx) => {
        const mealSelect = createEl(
          'select',
          {
            className: 'input',
            attrs: { 'aria-label': `Buổi ăn món ${idx + 1}` },
            on: {
              change: (e) => {
                dish.mealType = (e.target as HTMLSelectElement).value as MealTypeDto;
              }
            }
          },
          ...(['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK'] as const).map((mt) =>
            createEl(
              'option',
              { attrs: { value: mt, selected: dish.mealType === mt ? true : undefined } },
              MEAL_TYPE_LABELS[mt]
            )
          )
        );
        const dateInput = createEl('input', {
          className: 'input',
          attrs: { type: 'date', value: dish.mealDate, 'aria-label': `Ngày món ${idx + 1}` },
          on: {
            change: (e) => {
              dish.mealDate = (e.target as HTMLInputElement).value;
            }
          }
        });
        const servingsInput = createEl('input', {
          className: 'input',
          attrs: {
            type: 'text',
            inputmode: 'decimal',
            value: dish.servings,
            'aria-label': `Khẩu phần món ${idx + 1}`
          },
          on: {
            input: (e) => {
              dish.servings = (e.target as HTMLInputElement).value;
            }
          }
        });

        return createEl(
          'div',
          { className: dish.usableForNew ? 'meal-dish-card' : 'meal-dish-card meal-dish-card--history' },
          createEl(
            'div',
            { className: 'meal-dish-card__head' },
            createEl(
              'div',
              { className: 'meta-line' },
              createEl('strong', {}, dish.title),
              renderDishSourceBadge(dish)
            ),
            createEl(
              'button',
              {
                className: 'btn',
                attrs: { type: 'button', 'aria-label': `Gỡ món ${dish.title}` },
                on: {
                  click: () => {
                    formDishes = formDishes.filter((_, i) => i !== idx);
                    render();
                  }
                }
              },
              createIcon('trash', 'sm'),
              'Gỡ'
            )
          ),
          createEl(
            'div',
            { className: 'fields' },
            createEl('div', { className: 'field-group' }, createEl('label', {}, 'Ngày nấu'), dateInput),
            createEl('div', { className: 'field-group' }, createEl('label', {}, 'Buổi'), mealSelect),
            createEl('div', { className: 'field-group' }, createEl('label', {}, 'Khẩu phần'), servingsInput)
          )
        );
      });

      dishesBuilder = createEl('div', { className: 'meal-dish-list' }, ...dishCards);
    }

    const editorActions = createEl('div', { className: 'actions' });
    if (!selectedPlan || selectedPlan.status === 'DRAFT') {
      editorActions.appendChild(
        createEl(
          'button',
          {
            className: selectedPlan ? 'btn' : 'btn btn--primary',
            attrs: { type: 'button', disabled: submitting ? true : undefined },
            on: { click: () => void handleSave('DRAFT') }
          },
          selectedPlan ? 'Lưu thay đổi (Nháp)' : 'Lưu bản nháp'
        )
      );
    }
    if (selectedPlan) {
      editorActions.appendChild(
        createEl(
          'button',
          {
            className: 'btn btn--primary',
            attrs: { type: 'button', disabled: submitting ? true : undefined },
            on: { click: () => void handleSave('CONFIRMED') }
          },
          createIcon('check-circle', 'sm'),
          selectedPlan.status === 'CONFIRMED' ? 'Cập nhật kế hoạch' : 'Xác nhận kế hoạch'
        )
      );
      editorActions.appendChild(
        createEl(
          'button',
          {
            className: 'btn btn--culinary',
            attrs: { type: 'button' },
            on: { click: () => options.onOpenShortage(selectedPlan!.planId) }
          },
          createIcon('shopping-bag', 'sm'),
          'Tính nguyên liệu thiếu (UI-12)'
        )
      );
      editorActions.appendChild(
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button', disabled: submitting ? true : undefined },
            on: { click: () => void handleLoadRequirements() }
          },
          'Xem nhu cầu (D6)'
        )
      );
      editorActions.appendChild(
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button', disabled: submitting ? true : undefined },
            on: { click: () => void handleHidePlan() }
          },
          'Ẩn kế hoạch'
        )
      );
    }

    const editorCard = createCard({
      title: selectedPlan ? 'Trình dựng bữa ăn theo ngày & buổi' : 'Lập kế hoạch mới (Nháp)',
      subtitle: 'Lưu kế hoạch không tự trừ kho — bạn có thể điều chỉnh ngày, buổi và khẩu phần từng món.',
      headerRight: selectedPlan
        ? createEl(
            'div',
            { className: 'meta-line' },
            createBadge(
              STATUS_LABELS[selectedPlan.status],
              selectedPlan.status === 'CONFIRMED' ? 'ok' : 'warn'
            ),
            createBadge(`v${selectedPlan.version}`, 'muted')
          )
        : createBadge('Nháp mới', 'warn'),
      body: [periodFields, pickerToolbar, recipePickerPanel, dishesBuilder],
      footer: editorActions
    });

    // Requirements preview card (D6)
    let requirementsCard: HTMLElement | null = null;
    if (requirements) {
      const reqBody = createEl('tbody');
      for (const line of requirements.lines) {
        const foodName = resolveFoodLabel(line.foodId, foodOptions);
        const unitLabel = resolveUnitLabel(line.standardUnitId, conversionOptions);
        reqBody.appendChild(
          createEl(
            'tr',
            {},
            createEl('td', { dataset: { label: 'Thực phẩm' } }, createEl('strong', {}, foodName)),
            createEl('td', { className: 'tabular', dataset: { label: 'Ngày cần' } }, line.needDate),
            createEl('td', { dataset: { label: 'Đơn vị' } }, unitLabel),
            createEl('td', { className: 'tabular', dataset: { label: 'Cần' } }, line.requiredQuantity),
            createEl('td', { className: 'tabular', dataset: { label: 'Phân bổ kho' } }, line.allocatedQuantity),
            createEl('td', { className: 'tabular', dataset: { label: 'Đề nghị mua' } }, line.proposedPurchaseQuantity)
          )
        );
      }
      requirementsCard = createCard({
        title: 'Nhu cầu nguyên liệu tạm tính (D6)',
        subtitle: 'Đối chiếu chỉ đọc theo kho hiện tại — chưa tạo hoặc sửa danh sách mua sắm.',
        headerRight: createBadge(
          `Kế hoạch v${requirements.planVersion} · Kho v${requirements.inventoryVersion}`,
          'info'
        ),
        body: createEl(
          'table',
          { className: 'data-table' },
          createEl(
            'thead',
            {},
            createEl(
              'tr',
              {},
              createEl('th', { attrs: { scope: 'col' } }, 'Thực phẩm'),
              createEl('th', { attrs: { scope: 'col' } }, 'Ngày cần'),
              createEl('th', { attrs: { scope: 'col' } }, 'Đơn vị'),
              createEl('th', { attrs: { scope: 'col' } }, 'Cần'),
              createEl('th', { attrs: { scope: 'col' } }, 'Phân bổ kho'),
              createEl('th', { attrs: { scope: 'col' } }, 'Đề nghị mua')
            )
          ),
          reqBody
        )
      });
    }

    container.appendChild(
      createEl(
        'section',
        { className: 'stack-lg' },
        header,
        noticeMsg ? createBanner('success', noticeMsg) : null,
        errorMsg ? createBanner('error', errorMsg) : null,
        plansCard,
        editorCard,
        requirementsCard
      )
    );
  }

  void loadCatalogOptions();
  void loadPlans(options.initialPlanId ?? null, 1, Boolean(options.initialPlanId));

  return () => {
    disposed = true;
  };
}
