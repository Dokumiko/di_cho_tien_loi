/**
 * Bữa ăn → Thực đơn (#/plans, ui-11; UC-08, luồng L2, AC-10, AC-07b) — mockup-v4 meal-plan.html,
 * meal-pick.html, week-suggest.html, week-suggest-review.html.
 * - Hiện thực đơn chứa ngày đang xem theo từng ngày; chưa có thì hiện tuần thứ Hai → Chủ nhật,
 *   thêm món đầu tiên sẽ tạo thực đơn tuần.
 * - "+" ở mỗi ngày mở bảng chọn món: Gợi ý (A2, cookDate = ngày của ô) · Công thức · Yêu thích.
 * - Chạm món đã có để sửa khẩu phần hoặc bỏ khỏi bữa. Mỗi thay đổi lưu ngay (D4 kèm expectedVersion);
 *   bỏ món cuối cùng thì ẩn thực đơn (D5). 409 thì tải lại và báo.
 * - "Gợi ý món cho n bữa trống" (A3): lần lượt từng ngày, xem lại rồi nhận từng món hoặc nhận tất cả.
 * - Dòng "Thiếu n nguyên liệu cho tuần này" dẫn sang ui-12. Nháp thì nút chính "Chốt thực đơn tuần".
 * Lưu thực đơn không trừ đồ trong tủ.
 */

import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type MealDishWriteDto,
  type MealPlanSummaryDto,
  type MealPlanViewDto,
  type MealSlotWriteDto,
  type MealTypeDto,
  type PlanStatusDto,
  type SuggestedCandidateViewDto,
  type SuggestionViewDto
} from './api-client.js';
import { UNSURE_RELOAD_TEXT, createSkeletonPlaceholder, formatQtyWithUnit } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { addDays, vnBusinessDate } from './home-today.js';
import { createIcon, createSearchIcon } from './icons.js';
import {
  SAFETY_TEXT,
  candidateCoverageText,
  coverageBadge,
  createDinerLine,
  createDinerSuggester,
  createMealsHead,
  initialWeekStates,
  mealErrorText,
  mondayOf,
  recipeCoverageText,
  runWeekSuggest,
  suggestErrorText,
  weekDates,
  resetForNewDiners,
  retryStates,
  type DinerSuggester,
  type WeekDayState,
  type WeekSuggestResult
} from './meal-suggest.js';
import {
  createChoices,
  createErrBox,
  createField,
  createTextInput,
  formatListWhen,
  showErr,
  validatePositiveDecimalInput
} from './ui-05-lists.js';
import { parseHashParams } from './router.js';
import { lowerFirst } from './ui-09-stock-change.js';
import { createButton, createIconButton, createList, createListRow, openSheet, type SheetHandle } from './ui-kit.js';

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
  readonly isGroupScope: boolean;
  readonly currentAccountId: string;
  readonly currentDisplayName: string;
  readonly initialPlanId?: string | null;
  /** Ngày đang xem (YYYY-MM-DD) khi mở từ màn khác; mặc định hôm nay. */
  readonly initialDate?: string | null;
  readonly prefillDish?: Ui11PrefillDish;
  readonly today?: string;
  readonly onOpenShortage: (planId: string) => void;
}

const MEAL_ORDER: readonly MealTypeDto[] = ['BREAKFAST', 'LUNCH', 'DINNER', 'SNACK'];
const MEAL_WORD: Readonly<Record<MealTypeDto, string>> = {
  BREAKFAST: 'sáng',
  LUNCH: 'trưa',
  DINNER: 'tối',
  SNACK: 'phụ'
};
const MEAL_CHOICES = [
  { value: 'BREAKFAST', label: 'Sáng' },
  { value: 'LUNCH', label: 'Trưa' },
  { value: 'DINNER', label: 'Tối' }
] as const;
const CONFLICT_TEXT = 'Thực đơn vừa được sửa ở máy khác. App đã tải lại, bạn làm lại nhé.';

interface NewDish {
  readonly title: string;
  readonly recipeVersionId?: string;
  readonly candidateId?: string;
  readonly servings: string;
}

function dayLabel(date: string): string {
  return formatListWhen('DAY', date, date);
}

function appendAll(parent: HTMLElement, ...nodes: (HTMLElement | null)[]): void {
  for (const node of nodes) if (node) parent.appendChild(node);
}

const PREFILL_KEYS = ['recipeVersionId', 'candidateId', 'title', 'servings'] as const;

/**
 * Bỏ tham số món mang sang khỏi địa chỉ sau khi đã dùng (tải lại trang không mở lại bảng thêm món).
 * Dùng `history.replaceState` với `history.state` hiện tại để giữ `dctlDepth` (nút quay lại của shell).
 */
function dropPrefillFromAddress(): void {
  const hash = window.location.hash;
  const q = hash.indexOf('?');
  if (q < 0) return;
  const params = parseHashParams(hash);
  if (!PREFILL_KEYS.some((k) => params.has(k))) return;
  for (const k of PREFILL_KEYS) params.delete(k);
  const rest = params.toString();
  try {
    window.history.replaceState(window.history.state, '', `${hash.slice(0, q)}${rest ? `?${rest}` : ''}`);
  } catch {
    // Trình duyệt chặn replaceState: địa chỉ giữ nguyên, chỉ mất tiện ích nhỏ.
  }
}

function datesBetween(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end && out.length < 7; d = addDays(d, 1)) out.push(d);
  return out;
}

function writeDish(dish: NewDish): MealDishWriteDto {
  return dish.candidateId
    ? { candidateId: dish.candidateId, servings: dish.servings }
    : { recipeVersionId: dish.recipeVersionId ?? null, servings: dish.servings };
}

/** Slots hiện có của thực đơn ở dạng ghi lại (giữ dishId để máy chủ hiểu là món cũ). */
function currentSlots(plan: MealPlanViewDto | null): MealSlotWriteDto[] {
  return (plan?.slots ?? []).map((slot) => ({
    mealDate: slot.mealDate,
    mealType: slot.mealType,
    dishes: slot.dishes.map((d) => ({
      dishId: d.dishId,
      recipeVersionId: d.recipeVersionId,
      candidateId: d.candidateId,
      servings: d.servings
    }))
  }));
}

function addToSlots(slots: MealSlotWriteDto[], date: string, mealType: MealTypeDto, dish: NewDish): MealSlotWriteDto[] {
  const index = slots.findIndex((s) => s.mealDate === date && s.mealType === mealType);
  if (index < 0) return [...slots, { mealDate: date, mealType, dishes: [writeDish(dish)] }];
  return slots.map((s, i) => (i === index ? { ...s, dishes: [...s.dishes, writeDish(dish)] } : s));
}

function servingsError(raw: string): string | null {
  return validatePositiveDecimalInput(raw) ? 'Khẩu phần phải là số người lớn hơn 0, ví dụ 4.' : null;
}

export function mountUi11MealPlan(options: Ui11Options): () => void {
  const { container, api, scopeId } = options;
  const today = options.today ?? vnBusinessDate(new Date());
  const diners: DinerSuggester = createDinerSuggester({
    api,
    scopeId,
    accountId: options.currentAccountId,
    displayName: options.currentDisplayName,
    isGroupScope: options.isGroupScope
  });

  let disposed = false;
  let seq = 0;
  let ref = options.initialDate ?? today;
  let status: 'loading' | 'ready' | 'error' = 'loading';
  let plan: MealPlanViewDto | null = null;
  let others: readonly MealPlanSummaryDto[] = [];
  let days: string[] = weekDates(mondayOf(ref));
  let shortage: number | null | 'error' = null;
  let busy = false;
  let prefill = options.prefillDish;

  const flashSlot = createEl('div', { className: 'flash-slot' });
  const body = createEl('div', { className: 'stack-md' });

  const flash = (message: string): void => {
    clearChildren(flashSlot);
    flashSlot.appendChild(createEl('div', { className: 'flash', attrs: { role: 'status' } }, createEl('p', {}, message)));
  };

  const dinnerOn = (date: string): boolean =>
    (plan?.slots ?? []).some((s) => s.mealDate === date && s.mealType === 'DINNER' && s.dishes.length > 0);
  const emptyDinners = (): string[] => days.filter((d) => d >= today && !dinnerOn(d));
  const periodWord = (): string => (plan?.planType === 'DAY' ? 'ngày này' : 'tuần này');

  // ---- Tải ----------------------------------------------------------------

  const loadShortage = async (current: MealPlanViewDto): Promise<void> => {
    shortage = null;
    try {
      const req = await api.getPlanRequirements(scopeId, current.planId);
      if (disposed || plan !== current) return;
      shortage = new Set(req.lines.filter((l) => Number(l.missingQuantity) > 0).map((l) => l.foodId)).size;
    } catch {
      if (disposed || plan !== current) return;
      shortage = 'error';
    }
    render();
  };

  const load = async (planId: string | null = null): Promise<void> => {
    const mine = ++seq;
    status = 'loading';
    render();
    try {
      let current: MealPlanViewDto | null = null;
      if (planId) {
        try {
          current = await api.getMealPlan(scopeId, planId);
          if (current.isHidden) current = null;
          else if (ref < current.startDate || ref > current.endDate) ref = current.startDate;
        } catch (error) {
          if (!(error instanceof ApiHttpError && (error.status === 404 || error.status === 403))) throw error;
        }
      }
      const start = current ? current.startDate : mondayOf(ref);
      const end = current ? current.endDate : addDays(start, 6);
      const page = await api.listMealPlans(scopeId, { startDate: start, endDate: end, page: 1, pageSize: 50 });
      if (!current) {
        const containing = page.items.filter((p) => p.startDate <= ref && ref <= p.endDate);
        const pick = containing.find((p) => p.planType === 'WEEK') ?? containing[0];
        if (pick) current = await api.getMealPlan(scopeId, pick.planId);
      }
      if (disposed || mine !== seq) return;
      plan = current;
      others = page.items.filter((p) => p.planId !== current?.planId);
      days = current ? datesBetween(current.startDate, current.endDate) : weekDates(start);
      status = 'ready';
    } catch {
      if (disposed || mine !== seq) return;
      status = 'error';
    }
    render();
    if (plan) void loadShortage(plan);
    if (status === 'ready' && prefill) openPrefill();
  };

  // ---- Ghi ----------------------------------------------------------------

  /** Lưu toàn bộ slots; trả về true khi lưu được. */
  const save = async (slots: MealSlotWriteDto[], nextStatus?: PlanStatusDto): Promise<boolean> => {
    if (busy) {
      flash('Đang lưu thay đổi trước. Đợi một chút rồi làm lại.');
      return false;
    }
    busy = true;
    const kept = slots.filter((s) => s.dishes.length > 0);
    try {
      if (!plan) {
        plan = await api.createMealPlan(scopeId, {
          planType: 'WEEK',
          startDate: days[0]!,
          endDate: days[days.length - 1]!,
          slots: kept
        });
      } else if (kept.length === 0) {
        await api.hideMealPlan(scopeId, plan.planId, plan.version);
        plan = null;
        busy = false;
        await load();
        return true;
      } else {
        plan = await api.replaceMealPlan(scopeId, plan.planId, {
          planType: plan.planType,
          startDate: plan.startDate,
          endDate: plan.endDate,
          slots: kept,
          status: nextStatus ?? plan.status,
          expectedVersion: plan.version
        });
      }
      if (disposed) return true;
      render();
      void loadShortage(plan);
      return true;
    } catch (error) {
      if (disposed) return false;
      if (error instanceof ApiHttpError && error.status === 409) {
        busy = false;
        await load(plan?.planId ?? null);
        flash(CONFLICT_TEXT);
      } else if (error instanceof ApiNetworkError) {
        // Không biết máy chủ đã lưu chưa (nhất là khi vừa tạo thực đơn): tải lại để thấy thực đơn thật rồi mới cho làm lại.
        busy = false;
        await load(plan?.planId ?? null);
        flash(UNSURE_RELOAD_TEXT);
      } else {
        flash(mealErrorText(error, 'Chưa lưu được thực đơn. Thử lại sau.'));
      }
      return false;
    } finally {
      busy = false;
    }
  };

  // ---- Bảng thêm / sửa món --------------------------------------------------

  const openAddDish = (dish: NewDish, date: string, mealType: MealTypeDto = 'DINNER'): void => {
    let meal: MealTypeDto = mealType;
    const qty = createTextInput('dish-servings', formatQtyWithUnit(dish.servings), { inputmode: 'decimal', autocomplete: 'off' });
    const err = createErrBox();
    const handle = openSheet({
      title: dish.title,
      body: [
        createEl('p', { className: 'note' }, dayLabel(date)),
        createChoices('dish-meal', 'Bữa', MEAL_CHOICES, meal, (v) => (meal = v as MealTypeDto)),
        createField('dish-servings', 'Khẩu phần (người)', qty),
        err
      ],
      foot: [
        createButton('Lưu', {
          kind: 'primary',
          block: true,
          onClick: () => {
            const raw = qty.value.trim().replace(',', '.');
            const bad = servingsError(raw);
            if (bad) {
              showErr(err, bad);
              return;
            }
            handle.close();
            void save(addToSlots(currentSlots(plan), date, meal, { ...dish, servings: raw })).then((ok) => {
              if (ok) flash('Đã thêm món vào thực đơn.');
            });
          }
        }),
        createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
      ]
    });
  };

  const openPrefill = (): void => {
    const dish = prefill;
    prefill = undefined;
    dropPrefillFromAddress();
    if (!dish?.title || !(dish.candidateId || dish.recipeVersionId)) return;
    const date = days.includes(ref) ? ref : days[0]!;
    openAddDish(
      {
        title: dish.title,
        candidateId: dish.candidateId ?? undefined,
        recipeVersionId: dish.candidateId ? undefined : (dish.recipeVersionId ?? undefined),
        servings: dish.servings ?? diners.servings()
      },
      date
    );
  };

  /** Slots hiện có, đổi riêng món `dishId` (tìm theo id vì thực đơn có thể vừa tải lại). */
  const withDish = (dishId: string, mutate: (dish: MealDishWriteDto) => MealDishWriteDto | null): MealSlotWriteDto[] =>
    currentSlots(plan).map((s) => ({
      ...s,
      dishes: s.dishes.flatMap((d) => {
        if (d.dishId !== dishId) return [d];
        const next = mutate(d);
        return next ? [next] : [];
      })
    }));

  const removeDish = (dishId: string): void => {
    void save(withDish(dishId, () => null)).then((ok) => {
      if (ok) flash('Đã bỏ món khỏi bữa.');
    });
  };

  const confirmRemoveLast = (dishId: string, title: string): void => {
    const sheet = openSheet({
      title: 'Bỏ món cuối cùng?',
      body: [
        createEl(
          'p',
          {},
          `${title} là món duy nhất trong thực đơn này. Bỏ món thì thực đơn cũng bị xoá, danh sách đi chợ đã tạo vẫn giữ.`
        )
      ],
      foot: [
        createButton('Bỏ món và xoá thực đơn', {
          kind: 'danger',
          block: true,
          onClick: () => {
            sheet.close();
            removeDish(dishId);
          }
        }),
        createButton('Giữ lại', { kind: 'text', block: true, onClick: () => sheet.close() })
      ]
    });
  };

  const openEditDish = (dishId: string): void => {
    const slot = plan?.slots.find((s) => s.dishes.some((d) => d.dishId === dishId));
    const dish = slot?.dishes.find((d) => d.dishId === dishId);
    if (!slot || !dish) return;
    const qty = createTextInput('dish-edit-servings', formatQtyWithUnit(dish.servings), { inputmode: 'decimal', autocomplete: 'off' });
    const err = createErrBox();
    const removeBtn = createButton('Bỏ khỏi bữa', {
      kind: 'text',
      block: true,
      onClick: () => {
        handle.close();
        const total = (plan?.slots ?? []).reduce((n, s) => n + s.dishes.length, 0);
        if (total <= 1) confirmRemoveLast(dishId, dish.title);
        else removeDish(dishId);
      }
    });
    removeBtn.classList.add('btn--danger-text');
    // ≥ 1024px: khung chi tiết bên phải (AC-16), một nút đặc "Lưu" (AC-06).
    const handle = openSheet({
      title: dish.title,
      variant: 'pane',
      body: [
        createEl('p', { className: 'note' }, `${dayLabel(slot.mealDate)}, bữa ${MEAL_WORD[slot.mealType]}`),
        createField('dish-edit-servings', 'Khẩu phần (người)', qty),
        err
      ],
      foot: [
        createButton('Lưu', {
          kind: 'primary',
          block: true,
          onClick: () => {
            const raw = qty.value.trim().replace(',', '.');
            const bad = servingsError(raw);
            if (bad) {
              showErr(err, bad);
              return;
            }
            handle.close();
            void save(withDish(dishId, (d) => ({ ...d, servings: raw }))).then((ok) => {
              if (ok) flash('Đã lưu khẩu phần.');
            });
          }
        }),
        removeBtn
      ]
    });
  };

  // ---- Bảng chọn món (A2) ---------------------------------------------------

  const openPicker = (date: string): void => {
    type Tab = 'SUGGEST' | 'RECIPES' | 'FAVORITE';
    let tab: Tab = 'SUGGEST';
    let pickerSeq = 0;
    const content = createEl('div', { className: 'stack-md' });
    const segSlot = createEl('div', {});
    const pick = (dish: NewDish): void => {
      handle.close();
      openAddDish(dish, date);
    };

    const renderSeg = (): void => {
      clearChildren(segSlot);
      const item = (id: Tab, label: string): HTMLElement =>
        createEl(
          'button',
          {
            attrs: { type: 'button', 'aria-pressed': id === tab ? 'true' : 'false' },
            on: {
              click: () => {
                tab = id;
                renderSeg();
                void renderTab();
              }
            }
          },
          label
        );
      segSlot.appendChild(
        createEl(
          'div',
          { className: 'seg', attrs: { role: 'group', 'aria-label': 'Nguồn món' } },
          item('SUGGEST', 'Gợi ý'),
          item('RECIPES', 'Công thức'),
          item('FAVORITE', 'Yêu thích')
        )
      );
    };

    const show = (mine: number, ...nodes: (HTMLElement | null)[]): void => {
      if (disposed || mine !== pickerSeq) return;
      clearChildren(content);
      for (const node of nodes) if (node) content.appendChild(node);
    };

    // Kết quả R3 giữ trong bảng: đổi qua lại giữa các mục không gọi lại; đổi người ăn thì gọi lại.
    let suggestion: SuggestionViewDto | null = null;
    const resuggest = (): void => {
      suggestion = null;
      void renderTab();
    };
    const suggestTab = async (mine: number): Promise<void> => {
      try {
        suggestion ??= await diners.suggest({ cookDate: date, prioritizeExpiry: true, allowMissingIngredients: true });
        const view = suggestion;
        const rows = view.candidates.map((c) =>
          createListRow({
            title: c.title,
            meta: c.reason ?? undefined,
            valueSub: coverageBadge(candidateCoverageText(c.ingredients)),
            onClick: () => pick({ title: c.title, candidateId: c.candidateId, servings: diners.servings() })
          })
        );
        show(
          mine,
          createDinerLine(diners, resuggest),
          view.usedFallback ? createEl('p', { className: 'fallback' }, 'Chế độ dự phòng') : null,
          rows.length > 0 ? createEl('p', { className: 'safety' }, SAFETY_TEXT) : null,
          rows.length > 0
            ? createList(rows, 'Món gợi ý')
            : createEl('p', { className: 'fridge__empty' }, 'Không có món phù hợp cho ngày này. App không bỏ qua dị ứng để có món.')
        );
      } catch (error) {
        show(
          mine,
          createDinerLine(diners, resuggest),
          createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, suggestErrorText(error, options.isGroupScope)),
          createButton('Gợi ý lại', { kind: 'secondary', block: true, onClick: resuggest })
        );
      }
    };

    let query = '';
    const recipesTab = async (mine: number): Promise<void> => {
      const input = createEl('input', {
        id: 'pick-search',
        className: 'input',
        attrs: { type: 'search', placeholder: 'Tìm công thức', autocomplete: 'off' }
      });
      input.value = query;
      const form = createEl(
        'form',
        {
          className: 'search',
          attrs: { role: 'search' },
          on: {
            submit: (e) => {
              e.preventDefault();
              query = input.value.trim();
              void renderTab();
            }
          }
        },
        createEl('label', { className: 'sr-only', attrs: { for: 'pick-search' } }, 'Tìm công thức'),
        createSearchIcon(),
        input
      );
      try {
        // Liệt kê cả thư viện, không lọc theo tủ (tủ gần trống vẫn có món); cookDate chỉ để tính độ phủ.
        const page = await api.searchRecipes(scopeId, { q: query || undefined, cookDate: date, page: 1, pageSize: 50 });
        const rows = page.items.map((r) =>
          createListRow({
            title: r.title,
            meta: `${formatQtyWithUnit(r.baseServings)} người`,
            valueSub: coverageBadge(recipeCoverageText(r.ingredients)),
            onClick: () => pick({ title: r.title, recipeVersionId: r.recipeVersionId, servings: r.baseServings })
          })
        );
        show(mine, form, rows.length > 0 ? createList(rows, 'Công thức') : createEl('p', { className: 'fridge__empty' }, 'Không thấy món nào khớp.'));
      } catch (error) {
        show(mine, form, createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, mealErrorText(error, 'Chưa tải được công thức.')));
      }
    };

    const favoriteTab = async (mine: number): Promise<void> => {
      try {
        const page = await api.listRecipeCollection(scopeId, { kind: 'FAVORITE', page: 1, pageSize: 100 });
        const rows = page.items
          .filter((i) => i.marked && i.status === 'ACTIVE')
          .map((i) =>
            createListRow({
              title: i.title,
              onClick: () => pick({ title: i.title, recipeVersionId: i.recipeVersionId, servings: diners.servings() })
            })
          );
        show(
          mine,
          rows.length > 0
            ? createList(rows, 'Món yêu thích')
            : createEl('p', { className: 'fridge__empty' }, 'Chưa có món yêu thích. Mở một món rồi bấm hình trái tim.')
        );
      } catch (error) {
        show(mine, createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, mealErrorText(error, 'Chưa tải được món yêu thích.')));
      }
    };

    const renderTab = async (): Promise<void> => {
      const mine = ++pickerSeq;
      show(mine, createSkeletonPlaceholder('Đang tải món…', 3));
      if (tab === 'SUGGEST') await suggestTab(mine);
      else if (tab === 'RECIPES') await recipesTab(mine);
      else await favoriteTab(mine);
    };

    const handle: SheetHandle = openSheet({
      title: 'Chọn món',
      body: [createEl('div', { className: 'meal-pick stack-md' }, createEl('p', { className: 'note' }, `${dayLabel(date)}, bữa tối.`), segSlot, content)],
      onClose: () => {
        pickerSeq += 1;
      }
    });
    renderSeg();
    void renderTab();
  };

  // ---- Gợi ý cả tuần (A3) ---------------------------------------------------

  const openWeekSuggest = (): void => {
    let stop = false;
    let restart = false;
    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let lastResult: WeekSuggestResult | null = null;
    /** Mốc (ms) máy chủ cho hỏi lại sau 429; trước mốc này nút Thử lại khoá. */
    let retryAt = 0;
    const content = createEl('div', { className: 'week-suggest stack-md' });
    const handle = openSheet({
      title: 'Gợi ý cả tuần',
      body: [content],
      onClose: () => {
        closed = true;
        if (retryTimer) clearTimeout(retryTimer);
      }
    });
    const total = days.length;
    const fallbackTag = (): HTMLElement => createEl('span', { className: 'fallback' }, 'Chế độ dự phòng');

    /**
     * Đổi người ăn: mọi ngày chưa nhận hỏi lại với người ăn mới. Đang chạy thì dừng rồi chạy lại;
     * đang chờ hết thời gian sau 429 thì chỉ đặt lại các ngày, nút Thử lại vẫn khoá tới mốc cũ.
     */
    const onDinersChanged = (): void => {
      if (running) {
        restart = true;
        stop = true;
      } else if (lastResult && retryTimer) {
        lastResult = { ...lastResult, days: resetForNewDiners(lastResult.days) };
        renderReview(lastResult);
      } else if (lastResult) {
        void run(resetForNewDiners(lastResult.days));
      }
    };

    const dayMeta = (d: WeekDayState): string => {
      switch (d.status) {
        case 'skipped':
          return dinnerOn(d.date) ? 'Đã có món, bỏ qua' : 'Đã qua, bỏ qua';
        case 'waiting':
          return 'Chờ';
        case 'running':
          return 'Đang tìm món';
        case 'picked':
          return d.candidate.title;
        default:
          return d.message;
      }
    };

    const renderProgress = (states: readonly WeekDayState[], k: number): void => {
      if (closed) return;
      clearChildren(content);
      const bar = createEl('progress', {
        className: 'progress__bar',
        attrs: { max: String(total), value: String(k), 'aria-label': `Đang gợi ý ngày ${k} trên ${total}` }
      });
      appendAll(
        content,
        createEl(
          'div',
          { className: 'progress', attrs: { 'aria-busy': 'true' } },
          createEl('p', {}, createEl('b', {}, `Đang gợi ý ngày ${k}/${total}`)),
          bar,
          createEl('p', { className: 'note' }, 'Mỗi ngày trống hỏi một lần, theo đồ còn trong tủ vào đúng ngày đó.')
        ),
        createDinerLine(diners, onDinersChanged),
        createList(
          states.map((d) =>
            createListRow({
              title: dayLabel(d.date),
              meta: dayMeta(d),
              valueSub: d.status === 'picked' && d.fallback ? fallbackTag() : undefined
            })
          ),
          'Các ngày trong tuần'
        ),
        createButton('Dừng và xem kết quả', {
          kind: 'secondary',
          block: true,
          onClick: () => {
            stop = true;
          }
        })
      );
    };

    const accept = (picked: readonly { date: string; candidate: SuggestedCandidateViewDto }[]): void => {
      if (picked.length === 0) return;
      let slots = currentSlots(plan);
      for (const p of picked) {
        slots = addToSlots(slots, p.date, 'DINNER', { title: p.candidate.title, candidateId: p.candidate.candidateId, servings: diners.servings() });
      }
      handle.close();
      void save(slots).then((ok) => {
        if (ok) flash(`Đã thêm ${picked.length} món gợi ý vào thực đơn.`);
      });
    };

    const stopNotice = (result: WeekSuggestResult, waiting: boolean): HTMLElement | null => {
      const text = (t: string): HTMLElement =>
        createEl('div', { className: 'notice', attrs: { role: 'status' } }, createEl('span', {}, t));
      const stopped = result.stopped;
      if (stopped?.reason === 'RATE_LIMIT') {
        return text(
          `Dừng ở ngày ${stopped.dayNumber}/${total} vì máy chủ đang bận. Món đã gợi ý vẫn giữ. Thử lại sau ${stopped.retryAfterSec} giây.`
        );
      }
      if (stopped?.reason === 'DINERS') {
        return text(
          `Dừng ở ngày ${stopped.dayNumber}/${total} vì chưa gợi ý an toàn được cho người ăn đã chọn. Món đã gợi ý vẫn giữ. Đổi người ăn rồi thử lại.`
        );
      }
      return result.cancelled && waiting ? text('Đã dừng. Các ngày còn lại chưa hỏi.') : null;
    };

    const retryButton = (result: WeekSuggestResult): HTMLElement | null => {
      if (!result.days.some((d) => d.status === 'waiting' || d.status === 'failed')) return null;
      const btn = createButton('Thử lại ngày còn lại', {
        kind: 'text',
        block: true,
        onClick: () => void run(retryStates(result.days))
      });
      const waitMs = retryAt - Date.now();
      if (waitMs > 0) {
        // Chờ đủ thời gian máy chủ yêu cầu rồi mới cho bấm.
        btn.disabled = true;
        btn.textContent = `Thử lại sau ${Math.ceil(waitMs / 1000)} giây`;
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          btn.disabled = false;
          btn.textContent = 'Thử lại ngày còn lại';
        }, waitMs);
      }
      return btn;
    };

    const renderReview = (result: WeekSuggestResult): void => {
      clearChildren(content);
      const picked = result.days.flatMap((d) => (d.status === 'picked' ? [{ date: d.date, candidate: d.candidate }] : []));
      const ticks = picked.map(() => {
        const box = createEl('input', { className: 'tick', attrs: { type: 'checkbox' } });
        box.checked = true;
        box.addEventListener('change', () => updateAccept());
        return box;
      });
      const acceptBtn = createButton('', { kind: 'primary', block: true, onClick: () => accept(picked.filter((_, i) => ticks[i]!.checked)) });
      const updateAccept = (): void => {
        const n = ticks.filter((t) => t.checked).length;
        acceptBtn.textContent = `Nhận ${n} món đã chọn`;
        acceptBtn.disabled = n === 0;
      };
      updateAccept();

      const items: HTMLLIElement[] = [];
      for (const d of result.days) {
        if (d.status === 'picked') {
          const i = picked.findIndex((p) => p.date === d.date);
          const missing = d.candidate.ingredients.filter((x) => x.availability === 'INSUFFICIENT').map((x) => lowerFirst(x.foodName));
          items.push(
            createEl(
              'li',
              {},
              createEl(
                'label',
                { className: 'checkrow' },
                ticks[i]!,
                createEl(
                  'span',
                  { className: 'row__main' },
                  createEl('span', { className: 'row__title' }, d.candidate.title),
                  createEl(
                    'span',
                    { className: 'row__meta' },
                    `${dayLabel(d.date)}. ${missing.length > 0 ? `Cần mua ${missing.join(', ')}` : 'Dùng đồ trong tủ'}`
                  ),
                  d.fallback ? fallbackTag() : null
                )
              )
            )
          );
        } else if (d.status === 'none' || d.status === 'failed') {
          items.push(createListRow({ title: dayLabel(d.date), meta: d.message }));
        } else if (d.status === 'waiting') {
          items.push(createListRow({ title: dayLabel(d.date), meta: 'Chưa hỏi' }));
        }
      }
      const waiting = result.days.some((d) => d.status === 'waiting');
      appendAll(
        content,
        createEl(
          'p',
          { className: 'lead' },
          picked.length > 0 ? createEl('b', {}, `Có món cho ${picked.length} bữa tối.`) : createEl('b', {}, 'Chưa có món nào để nhận.'),
          picked.length > 0 ? ' Bỏ tích món nào không muốn nhận.' : null
        ),
        createDinerLine(diners, onDinersChanged),
        picked.length > 0 ? createEl('p', { className: 'safety' }, SAFETY_TEXT) : null,
        items.length > 0 ? createList(items, 'Kết quả gợi ý') : createEl('p', {}, 'Không còn ngày trống nào trong tuần.'),
        stopNotice(result, waiting),
        picked.length > 0 ? acceptBtn : null,
        picked.length > 1 ? createButton('Nhận tất cả', { kind: 'secondary', block: true, onClick: () => accept(picked) }) : null,
        retryButton(result)
      );
    };

    let running = false;
    const run = async (states: readonly WeekDayState[]): Promise<void> => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      stop = false;
      restart = false;
      running = true;
      renderProgress(states, 0);
      const result = await runWeekSuggest({
        states,
        takenTitles: (plan?.slots ?? []).flatMap((s) => s.dishes.map((d) => d.title)),
        suggest: (cookDate) => diners.suggest({ cookDate, prioritizeExpiry: true, allowMissingIngredients: true }),
        onProgress: (current, k) => renderProgress(current, k),
        isCancelled: () => stop || closed
      });
      running = false;
      lastResult = result;
      if (result.stopped?.reason === 'RATE_LIMIT') retryAt = Date.now() + result.stopped.retryAfterSec * 1000;
      if (closed || disposed) return;
      if (restart) {
        void run(resetForNewDiners(result.days));
        return;
      }
      renderReview(result);
    };

    void run(initialWeekStates(days.map((d) => ({ date: d, filled: d < today || dinnerOn(d) }))));
  };

  // ---- Vẽ -----------------------------------------------------------------

  const shift = (step: number): void => {
    ref = addDays(ref, step);
    void load();
  };

  const renderDay = (date: string): HTMLElement => {
    const rows: HTMLLIElement[] = [];
    const slots = (plan?.slots ?? [])
      .filter((s) => s.mealDate === date)
      .sort((a, b) => MEAL_ORDER.indexOf(a.mealType) - MEAL_ORDER.indexOf(b.mealType));
    for (const slot of slots) {
      slot.dishes.forEach((dish) => {
        rows.push(
          createListRow({
            title: dish.title,
            meta: `Bữa ${MEAL_WORD[slot.mealType]}, ${formatQtyWithUnit(dish.servings)} người`,
            onClick: () => openEditDish(dish.dishId)
          })
        );
      });
    }
    // Ngày đã qua (giờ VN): máy chủ không nhận món mới (PAST_COOK_DATE), nên không có "Thêm món".
    if (date >= today) {
      rows.push(
        createListRow({
          title: dinnerOn(date) ? 'Thêm món' : 'Thêm món cho bữa tối',
          lead: createIcon('plus', 'md'),
          onClick: () => openPicker(date)
        })
      );
    }
    const list = rows.length > 0 ? createList(rows, dayLabel(date)) : createEl('p', { className: 'note' }, 'Ngày đã qua.');
    return createEl('section', { className: 'sec day' }, createEl('h2', {}, dayLabel(date)), list);
  };

  const render = (): void => {
    if (disposed) return;
    clearChildren(body);
    if (status === 'loading') {
      body.appendChild(createSkeletonPlaceholder('Đang tải thực đơn…', 4));
      return;
    }
    if (status === 'error') {
      appendAll(
        body,
        createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, 'Chưa tải được thực đơn. Kiểm tra mạng rồi thử lại.'),
        createButton('Thử lại', { kind: 'secondary', onClick: () => void load() })
      );
      return;
    }
    const empty = emptyDinners().length;
    const title = plan?.planType === 'DAY' ? `Thực đơn ${lowerFirst(dayLabel(days[0]!))}` : formatListWhen('WEEK', days[0]!, days[days.length - 1]!);
    const note = !plan
      ? 'Chưa có thực đơn'
      : `${plan.status === 'DRAFT' ? 'Nháp' : 'Đã chốt'}${empty > 0 ? `, ${empty} bữa tối còn trống` : ''}`;
    body.appendChild(
      createEl(
        'div',
        { className: 'weeknav' },
        createIconButton({ icon: 'chevron-left', label: 'Tuần trước', onClick: () => shift(-7) }),
        createEl('p', {}, createEl('b', {}, title), createEl('span', { className: 'note' }, note)),
        createIconButton({ icon: 'chevron-right', label: 'Tuần sau', onClick: () => shift(7) })
      )
    );

    const summary: HTMLLIElement[] = [];
    if (plan) {
      const current = plan;
      if (shortage === null) {
        summary.push(createListRow({ title: 'Đang tính nguyên liệu còn thiếu…' }));
      } else if (shortage === 'error') {
        summary.push(createListRow({ title: 'Xem nguyên liệu còn thiếu', onClick: () => options.onOpenShortage(current.planId) }));
      } else if (shortage > 0) {
        summary.push(
          createListRow({
            title: `Thiếu ${shortage} nguyên liệu cho ${periodWord()}`,
            meta: 'Xem và thêm vào danh sách đi chợ',
            lead: createEl('span', { className: 'dot dot--soon', attrs: { 'aria-hidden': 'true' } }),
            onClick: () => options.onOpenShortage(current.planId)
          })
        );
      } else {
        summary.push(createListRow({ title: `Đủ nguyên liệu cho ${periodWord()}`, meta: 'Đã trừ đồ đang có trong tủ' }));
      }
    }
    for (const other of others) {
      summary.push(
        createListRow({
          title: `Thực đơn khác: ${lowerFirst(formatListWhen(other.planType, other.startDate, other.endDate))}`,
          meta: other.status === 'DRAFT' ? 'Nháp' : 'Đã chốt',
          onClick: () => void load(other.planId)
        })
      );
    }
    if (summary.length > 0) body.appendChild(createList(summary, 'Tóm tắt thực đơn'));
    if (empty > 0) {
      body.appendChild(createButton(`Gợi ý món cho ${empty} bữa trống`, { kind: 'secondary', block: true, onClick: openWeekSuggest }));
    }
    for (const date of days) body.appendChild(renderDay(date));
    if (plan?.status === 'DRAFT') {
      const current = plan;
      body.appendChild(
        createButton(current.planType === 'DAY' ? 'Chốt thực đơn' : 'Chốt thực đơn tuần', {
          kind: 'primary',
          block: true,
          onClick: () =>
            void save(currentSlots(current), 'CONFIRMED').then((ok) => {
              if (ok) flash(`Đã chốt ${current.planType === 'DAY' ? '' : 'thực đơn '}${lowerFirst(title)}. Vẫn sửa được.`);
            })
        })
      );
    }
  };

  container.appendChild(createEl('div', { className: 'meals stack-md' }, createMealsHead('plan'), flashSlot, body));
  void load(options.initialPlanId ?? null);

  return () => {
    disposed = true;
  };
}
