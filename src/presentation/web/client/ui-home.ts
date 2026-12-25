/**
 * Hôm nay (#/home, luồng L1): trang mặc định sau đăng nhập của USER (mockup-v4 home*.html).
 * - `.head`: lời chào, ngày, chip "Đang xem" (dưới 1024px chip trên thanh đầu ẩn đi, xem styles.css);
 * - dải Cài app; đúng một thẻ "Việc nên làm bây giờ" chọn theo bảng 6a (`chooseTodayCard`);
 * - "Sắp hết hạn" (tối đa 3 món, liên kết Dọn tủ), "Bữa hôm nay", dòng "Tháng này" đếm số lần.
 * - Thẻ trường hợp 4 gọi gợi ý món A1 (R3) một lần mỗi ngày, lưu tạm trên máy.
 * Chỉ dùng API sẵn có; DOM dựng bằng createEl/textContent (CSP 'self').
 */

import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type LotViewDto,
  type MemberViewDto,
  type ScopeSelectionDto,
  type SuggestedCandidateViewDto,
  type SuggestionViewDto
} from './api-client.js';
import { createSkeletonPlaceholder, formatQty, formatQtyWithUnit, plainErrorText, unitSymbol } from './components.js';
import { clearChildren, createEl, type ChildNodeInput } from './dom-safe.js';
import {
  CLEAN_HREF,
  addDays,
  browserLocalStorage,
  chooseTodayCard,
  daysUntil,
  defaultDinerIds,
  foodsKeyOf,
  formatMonthLine,
  freshnessText,
  readSuggestionCache,
  suggestionCacheKey,
  vnBusinessDate,
  writeSuggestionCache,
  type MealTypeKey,
  type SimpleStorage,
  type TodayCard,
  type TodayData,
  type TodayLot,
  type TodayMeal,
  type TodayShopping
} from './home-today.js';
import { createIcon } from './icons.js';
import { createInstallStrip, onInstallStateChange } from './install-app.js';
import { isDinerConsentError, suggestErrorText } from './meal-suggest.js';
import { ROUTES, buildRouteHash } from './router.js';
import { createButton, createDot, createList, createListRow, openSheet, phrases } from './ui-kit.js';

export interface HomeMountOptions {
  readonly container: HTMLElement;
  readonly displayName: string;
  readonly api: ApiClient;
  readonly accountId: string;
  /** Nhóm đang xem; null khi tài khoản chưa có nhóm nào được chọn. */
  readonly scopeId: string | null;
  readonly scopeLabel?: string;
  readonly isGroupScope?: boolean;
  readonly now?: Date;
  readonly storage?: SimpleStorage | null;
  /** Mở bảng "Đang xem của ai?" của shell. */
  readonly onOpenScope?: () => void;
  /** Nhận lời mời xong: shell cập nhật danh sách nhóm. */
  readonly onScopeSelectionUpdated?: (selection: ScopeSelectionDto) => void;
}

const WEEKDAYS = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const MEAL_LABEL: Readonly<Record<MealTypeKey, string>> = {
  BREAKFAST: 'Bữa sáng',
  LUNCH: 'Bữa trưa',
  DINNER: 'Bữa tối',
  SNACK: 'Bữa phụ'
};
const MEAL_SHORT: Readonly<Record<MealTypeKey, string>> = {
  BREAKFAST: 'Sáng',
  LUNCH: 'Trưa',
  DINNER: 'Tối',
  SNACK: 'Bữa phụ'
};
const SAFETY_TEXT = 'Gợi ý tự động theo dị ứng đã khai. Hãy xem lại nguyên liệu trước khi nấu.';
const SUGGEST_HREF = buildRouteHash('ui-14');
const MAX_SOON_ROWS = 3;
const MAX_TAGS = 4;

/** "Thứ Sáu, 11/12" theo giờ Việt Nam (khớp ngày của hạn dùng), không theo múi giờ của máy. */
export function formatHomeDate(now: Date): string {
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  return `${WEEKDAYS[vn.getUTCDay()] ?? ''}, ${dd}/${mm}`;
}

/** "a", "a và b", "a, b và c". */
function joinVi(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} và ${names[names.length - 1]}`;
}

function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLocaleLowerCase('vi') + text.slice(1) : text;
}

/** Gom đồ cùng loại thực phẩm (hai lô cá lóc là một món). */
function uniqueFoods(lots: readonly TodayLot[]): TodayLot[] {
  const seen = new Set<string>();
  return lots.filter((l) => {
    const key = l.foodId ?? `name:${l.name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ---------------------------------------------------------------------------
// Tải dữ liệu (theo nhóm đang xem)
// ---------------------------------------------------------------------------

interface HomeLoad {
  readonly data: TodayData;
  /** Món còn tươi gần hạn nhất, cho dòng "Tủ lạnh" khi không có gì sắp hạn. */
  readonly nearest: TodayLot | null;
  readonly month: { readonly used: number; readonly expired: number } | null;
}

async function loadToday(api: ApiClient, scopeId: string | null, accountId: string, today: string): Promise<HomeLoad> {
  const tomorrow = addDays(today, 1);
  const reportPromise = scopeId
    ? api
        .getFoodReport(scopeId, { fromDate: `${today.slice(0, 8)}01`, toDate: today, bucket: 'DAY' })
        .then((r) =>
          Array.isArray(r.used) && Array.isArray(r.expiredDiscard)
            ? { used: r.used.length, expired: r.expiredDiscard.length }
            : null
        )
        .catch(() => null)
    : Promise.resolve(null);
  const unitsPromise = api
    .lookupActiveOptions({ kind: 'CONVERSION', ...(scopeId ? { scopeId } : {}), pageSize: 100 })
    .then((p) => new Map(p.items.map((o) => [o.id, unitSymbol(o.label)])))
    .catch(() => new Map<string, string>());

  const invitationPage = await api.listMyInvitations({ status: 'PENDING', pageSize: 20 });
  const invitations = invitationPage.items.map((i) => ({
    invitationId: i.invitationId,
    groupName: i.groupName,
    version: i.version
  }));

  if (!scopeId) {
    return {
      data: { today, invitations, shopping: [], lots: [], stockCount: 0, meals: [], hasAnyList: false, hasAnyPlan: false },
      nearest: null,
      month: null
    };
  }

  const [shoppingPage, anyListPage, expiredPage, expiringPage, validPage, planPage, units] = await Promise.all([
    api.listShoppingLists(scopeId, { status: 'SHOPPING', pageSize: 5 }),
    api.listShoppingLists(scopeId, { pageSize: 1 }),
    api.listLots(scopeId, { state: 'EXPIRED', pageSize: 50 }),
    api.listLots(scopeId, { state: 'EXPIRING', pageSize: 50 }),
    api.listLots(scopeId, { state: 'VALID', pageSize: 1 }),
    api.listMealPlans(scopeId, { startDate: today, endDate: tomorrow, pageSize: 10 }),
    unitsPromise
  ]);

  const toLot = (l: LotViewDto): TodayLot => ({
    lotId: l.lotId,
    foodId: l.foodId,
    name: l.enteredName,
    quantity: l.quantity,
    unitLabel: units.get(l.conversionId) ?? '',
    location: l.storageLocation,
    expiryDate: l.expiryDate
  });

  const shoppingLists = shoppingPage.items.filter((l) => l.status === 'SHOPPING');
  const shopping: TodayShopping[] = await Promise.all(
    shoppingLists.map(async (summary) => {
      const list = await api.getShoppingList(scopeId, summary.listId);
      const open = (list.items ?? []).filter(
        (i) => i.purchaseState === 'UNPURCHASED' && (i.assignedTo === null || i.assignedTo === accountId)
      );
      return {
        listId: summary.listId,
        listName: summary.name,
        remaining: open.length,
        mineNames: open.filter((i) => i.assignedTo === accountId).map((i) => i.enteredName)
      };
    })
  );

  const mealGroups = await Promise.all(
    planPage.items.slice(0, 5).map(async (summary): Promise<TodayMeal[]> => {
      const plan = await api.getMealPlan(scopeId, summary.planId);
      const slots = (plan.slots ?? []).filter(
        (s) => (s.mealDate === today || s.mealDate === tomorrow) && s.dishes.length > 0
      );
      if (slots.length === 0) return [];
      const lines = await api
        .getPlanRequirements(scopeId, summary.planId)
        .then((r) => r.lines)
        .catch(() => null);
      return slots.map((slot) => ({
        planId: summary.planId,
        date: slot.mealDate,
        mealType: slot.mealType,
        confirmed: summary.status === 'CONFIRMED',
        dishTitles: slot.dishes.map((d) => d.title),
        missing: lines
          ? lines.filter((l) => l.needDate === slot.mealDate && Number(l.missingQuantity) > 0).length
          : null
      }));
    })
  );
  const meals: TodayMeal[] = mealGroups.flat();

  const stockCount = expiredPage.total + expiringPage.total + validPage.total;
  const hasAnyList = anyListPage.total > 0 || shoppingPage.total > 0;
  let hasAnyPlan = planPage.total > 0;
  if (!hasAnyPlan && stockCount === 0 && !hasAnyList) {
    hasAnyPlan = (await api.listMealPlans(scopeId, { pageSize: 1 })).total > 0;
  }

  const validFirst = validPage.items[0];
  return {
    data: {
      today,
      invitations,
      shopping,
      lots: [...expiredPage.items, ...expiringPage.items].map(toLot),
      stockCount,
      meals,
      hasAnyList,
      hasAnyPlan
    },
    nearest: validFirst ? toLot(validFirst) : null,
    month: await reportPromise
  };
}

// ---------------------------------------------------------------------------
// Dựng giao diện
// ---------------------------------------------------------------------------

let nowSeq = 0;

function linkButton(label: string, href: string, kind: 'primary' | 'secondary' | 'text'): HTMLAnchorElement {
  return createEl('a', { className: `btn btn--${kind} btn--block`, attrs: { href } }, label);
}

function nowCard(title: string, ...children: ChildNodeInput[]): HTMLElement {
  nowSeq += 1;
  const titleId = `now-t-${nowSeq}`;
  return createEl(
    'section',
    { className: 'now', attrs: { 'aria-labelledby': titleId } },
    createEl('p', { className: 'now__kicker' }, 'Việc nên làm bây giờ'),
    createEl('h2', { className: 'now__title', id: titleId }, ...phrases(title)),
    ...children
  );
}

function tagList(items: readonly { readonly tone: 'late' | 'soon'; readonly text: string }[]): HTMLElement {
  const shown = items.slice(0, MAX_TAGS);
  const rest = items.length - shown.length;
  return createEl(
    'ul',
    { className: 'tags' },
    ...shown.map((t) => createEl('li', { className: 'tag' }, createDot(t.tone), t.text)),
    rest > 0 ? createEl('li', { className: 'tag' }, `và ${rest} món khác`) : null
  );
}

function soonTags(today: string, lots: readonly TodayLot[]): HTMLElement {
  return tagList(
    uniqueFoods(lots).map((l) => ({
      tone: 'soon' as const,
      text: `${l.name}, ${daysUntil(today, l.expiryDate) === 0 ? 'hôm nay' : 'mai'}`
    }))
  );
}

function lotRow(today: string, lot: TodayLot): HTMLLIElement {
  const d = daysUntil(today, lot.expiryDate);
  return createListRow({
    title: lot.name,
    meta: lot.location || undefined,
    value: formatQtyWithUnit(lot.quantity, lot.unitLabel),
    valueSub: createEl('span', { className: d <= 1 ? 'fresh--soon' : '' }, freshnessText(today, lot.expiryDate)),
    lead: createDot(d < 0 ? 'late' : d <= 1 ? 'soon' : 'week'),
    href: buildRouteHash('ui-08', { lotId: lot.lotId })
  });
}

function mealTitle(meal: TodayMeal, today: string): string {
  const when = meal.date === today ? '' : ' mai';
  return `${MEAL_LABEL[meal.mealType]}${when}: ${meal.dishTitles.join(', ')}`;
}

function mealStatus(meal: TodayMeal): HTMLElement | null {
  if (meal.missing === null) return null;
  return meal.missing === 0
    ? createEl('span', { className: 'ok' }, 'đủ đồ')
    : createEl('span', { className: 'miss' }, `thiếu ${meal.missing}`);
}

type CookState =
  | { readonly status: 'loading' }
  | {
      readonly status: 'done';
      readonly view: SuggestionViewDto;
      readonly dinerIds: readonly string[];
      readonly narrowed: boolean;
    }
  | { readonly status: 'error'; readonly message: string; readonly needsProfile: boolean };

export function mountHome(options: HomeMountOptions): () => void {
  const { container, api, accountId, scopeId } = options;
  const storage = options.storage === undefined ? browserLocalStorage() : options.storage;
  const now = options.now ?? new Date();
  const today = vnBusinessDate(now);

  let disposed = false;
  let loadSeq = 0;
  let suggestSeq = 0;
  let membersPromise: Promise<readonly MemberViewDto[]> | null = null;

  const flashSlot = createEl('div', { className: 'flash-slot' });
  const stripSlot = createEl('div', { className: 'strip-slot' });
  const body = createEl('div', { className: 'home' });

  const renderStrip = (): void => {
    clearChildren(stripSlot);
    const strip = createInstallStrip();
    if (strip) stripSlot.appendChild(strip);
  };

  const flash = (message: string): void => {
    clearChildren(flashSlot);
    flashSlot.appendChild(
      createEl('div', { className: 'flash', attrs: { role: 'status' } }, createEl('p', {}, message))
    );
  };

  const loadMembers = (): Promise<readonly MemberViewDto[]> => {
    if (!scopeId || !options.isGroupScope) return Promise.resolve([]);
    membersPromise ??= api
      .listGroupMembers(scopeId, { pageSize: 100 })
      .then((p) => p.items)
      .catch(() => []);
    return membersPromise;
  };

  const dinerNames = (ids: readonly string[], members: readonly MemberViewDto[]): string[] =>
    ids.map((id) =>
      id === accountId ? options.displayName : (members.find((m) => m.accountId === id)?.displayName ?? 'Thành viên')
    );

  // ---- Thẻ trường hợp 1: lời mời ----
  const buildInviteCard = (card: Extract<TodayCard, { kind: 'invite' }>): HTMLElement => {
    const inv = card.invitation;
    const respond = async (decision: 'ACCEPT' | 'REJECT'): Promise<void> => {
      accept.disabled = true;
      reject.disabled = true;
      try {
        await api.respondInvitation(inv.invitationId, { decision, expectedVersion: inv.version });
        if (disposed) return;
        if (decision === 'ACCEPT') {
          try {
            options.onScopeSelectionUpdated?.(await api.listScopes());
          } catch {
            // Nhóm mới vẫn hiện sau khi tải lại app.
          }
          flash(`Đã vào nhóm ${inv.groupName}. Đổi nhóm đang xem ở dòng Đang xem.`);
        } else {
          flash(`Đã từ chối lời mời vào nhóm ${inv.groupName}.`);
        }
      } catch (error) {
        if (error instanceof ApiHttpError && error.status === 409) {
          flash('Lời mời này không còn chờ trả lời nữa.');
        } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
          flash(plainErrorText(error, 'Chưa trả lời được lời mời. Thử lại sau.'));
          accept.disabled = false;
          reject.disabled = false;
          return;
        } else {
          throw error;
        }
      }
      if (!disposed) void load();
    };
    const accept = createButton('Nhận lời', { kind: 'primary', block: true, onClick: () => void respond('ACCEPT') });
    const reject = createButton('Từ chối', { kind: 'text', block: true, onClick: () => void respond('REJECT') });
    return nowCard(
      `Bạn được mời vào nhóm ${inv.groupName}`,
      createEl(
        'p',
        { className: 'now__why' },
        'Vào nhóm để dùng chung danh sách đi chợ, tủ lạnh và thực đơn với cả nhà.'
      ),
      createEl('div', { className: 'btns' }, accept, reject)
    );
  };

  // ---- Thẻ trường hợp 4: gợi ý món tối nay (A1) ----
  const openRecipeSheet = (candidate: SuggestedCandidateViewDto, fallback: boolean): void => {
    openSheet({
      title: candidate.title,
      body: [
        fallback ? createEl('span', { className: 'fallback' }, 'Chế độ dự phòng') : null,
        createEl('h3', { className: 'sheet-sub' }, 'Nguyên liệu'),
        createList(
          candidate.ingredients.map((ing) =>
            createListRow({
              title: ing.foodName,
              value: ing.requiredQuantity ? formatQty(ing.requiredQuantity, ing.unitLabel) : undefined,
              valueSub:
                ing.availability === 'ENOUGH'
                  ? createEl('span', { className: 'ok' }, 'có đủ')
                  : ing.availability === 'INSUFFICIENT'
                    ? createEl(
                        'span',
                        { className: 'miss' },
                        ing.missingQuantity
                          ? `thiếu ${formatQty(ing.missingQuantity, ing.unitLabel)}`
                          : 'thiếu'
                      )
                    : createEl('span', {}, 'chưa rõ trong tủ')
            })
          ),
          'Nguyên liệu'
        ),
        createEl('h3', { className: 'sheet-sub' }, 'Cách nấu'),
        createEl('ol', { className: 'steps' }, ...candidate.steps.map((s) => createEl('li', {}, createEl('p', {}, s)))),
        createEl('p', { className: 'safety' }, SAFETY_TEXT)
      ],
      foot: [linkButton('Món khác', SUGGEST_HREF, 'secondary')]
    });
  };

  const openDinerSheet = async (
    card: Extract<TodayCard, { kind: 'cook' }>,
    current: readonly string[],
    rerender: (state: CookState) => void
  ): Promise<void> => {
    const members = await loadMembers();
    if (disposed) return;
    const ids = defaultDinerIds(accountId, members);
    const names = dinerNames(ids, members);
    const boxes = ids.map((id) => {
      const input = createEl('input', { attrs: { type: 'checkbox', value: id } });
      input.checked = current.includes(id);
      return input;
    });
    const error = createEl('p', { className: 'errbox', attrs: { role: 'alert', hidden: true } });
    const handle = openSheet({
      title: 'Ai sẽ ăn?',
      body: [
        createEl(
          'p',
          { className: 'note' },
          'Gợi ý tránh dị ứng của những người được chọn. Người chưa chia sẻ dị ứng với nhóm thì app không biết để tránh.'
        ),
        ...boxes.map((box, i) =>
          createEl(
            'label',
            { className: 'check' },
            box,
            createEl('span', {}, ids[i] === accountId ? `${names[i]} (bạn)` : (names[i] ?? ''))
          )
        ),
        error
      ],
      foot: [
        createButton('Gợi ý lại', {
          kind: 'primary',
          block: true,
          onClick: () => {
            const chosen = boxes.filter((b) => b.checked).map((b) => b.value);
            if (chosen.length === 0) {
              error.textContent = 'Chọn ít nhất một người ăn.';
              error.removeAttribute('hidden');
              return;
            }
            handle.close();
            void runSuggest(card, rerender, chosen);
          }
        })
      ]
    });
  };

  const runSuggest = async (
    card: Extract<TodayCard, { kind: 'cook' }>,
    rerender: (state: CookState) => void,
    chosen?: readonly string[]
  ): Promise<void> => {
    if (!scopeId) return;
    const seq = ++suggestSeq;
    const current = (): boolean => !disposed && seq === suggestSeq;
    const cacheKey = suggestionCacheKey(accountId, scopeId);
    const foodsKey = foodsKeyOf(card.preferFoodIds);
    const needsProfileState: CookState = {
      status: 'error',
      message: 'Chưa gợi ý được vì hồ sơ ăn uống của bạn chưa được xác nhận.',
      needsProfile: true
    };
    if (!chosen) {
      const cached = readSuggestionCache(storage, cacheKey, today, foodsKey, now.getTime());
      if (cached) {
        await loadMembers();
        if (!current()) return;
        rerender(
          cached.kind === 'needsProfile'
            ? needsProfileState
            : { status: 'done', view: cached.view, dinerIds: cached.dinerIds, narrowed: cached.narrowed }
        );
        return;
      }
    }
    rerender({ status: 'loading' });
    const members = await loadMembers();
    if (!current()) return;
    let dinerIds = chosen ?? defaultDinerIds(accountId, members);
    // Khẩu phần theo số người ăn dự kiến; lùi về chỉ bản thân thì vẫn nấu cho cả nhà.
    const servings = String(dinerIds.length);
    let narrowed = false;
    const call = (ids: readonly string[]): Promise<SuggestionViewDto> =>
      api.suggestRecipes(scopeId, {
        dinerIds: ids,
        servings,
        cookDate: today,
        prioritizeExpiry: true,
        preferFoodIds: card.preferFoodIds.length > 0 ? card.preferFoodIds : undefined
      });
    try {
      let view: SuggestionViewDto;
      try {
        view = await call(dinerIds);
      } catch (error) {
        // Có người trong nhóm chưa chia sẻ dị ứng: gợi ý lại chỉ cho bản thân (không bỏ qua an toàn).
        if (!chosen && dinerIds.length > 1 && isDinerConsentError(error)) {
          if (!current()) return;
          dinerIds = [accountId];
          narrowed = true;
          view = await call(dinerIds);
        } else {
          throw error;
        }
      }
      if (!current()) return;
      writeSuggestionCache(storage, cacheKey, { kind: 'view', date: today, savedAt: now.getTime(), foodsKey, dinerIds, narrowed, view });
      rerender({ status: 'done', view, dinerIds, narrowed });
    } catch (error) {
      if (!current()) return;
      if (error instanceof ApiHttpError && error.status === 429) {
        rerender({
          status: 'error',
          message: `Đã dùng hết lượt gợi ý trong lúc này. Thử lại sau ${error.retryAfterSec ?? 60} giây.`,
          needsProfile: false
        });
      } else if (isDinerConsentError(error) && dinerIds.length === 1 && dinerIds[0] === accountId) {
        // Chính hồ sơ của mình chưa xác nhận: nhớ trong ngày, lưu hồ sơ ở ui-03 thì bản lưu bị xoá.
        if (!chosen) writeSuggestionCache(storage, cacheKey, { kind: 'needsProfile', date: today, savedAt: now.getTime(), foodsKey });
        rerender(needsProfileState);
      } else if (isDinerConsentError(error)) {
        rerender({
          status: 'error',
          message:
            'Có người được chọn chưa chia sẻ dị ứng với nhóm nên chưa gợi ý an toàn được. Bỏ chọn người đó hoặc nhờ họ bật chia sẻ ở Hồ sơ ăn uống.',
          needsProfile: false
        });
      } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        rerender({ status: 'error', message: suggestErrorText(error), needsProfile: false });
      } else {
        throw error;
      }
    }
  };

  const buildCookCard = (card: Extract<TodayCard, { kind: 'cook' }>): HTMLElement => {
    const slot = createEl('div', { className: 'now-slot' });
    const soonCount = uniqueFoods(card.lots).length;
    const soonTitle = `${soonCount} món hết hạn hôm nay hoặc mai`;
    let renderSeq = 0;

    const render = (state: CookState): void => {
      const token = ++renderSeq;
      clearChildren(slot);
      if (state.status === 'loading') {
        slot.appendChild(
          nowCard(
            soonTitle,
            soonTags(today, card.lots),
            createEl('p', { className: 'now__why', attrs: { role: 'status' } }, 'Đang tìm món dùng được các món này…')
          )
        );
        return;
      }

      const fallbackBtns = (): HTMLElement =>
        createEl(
          'div',
          { className: 'btns' },
          linkButton('Dọn tủ', CLEAN_HREF, 'primary'),
          linkButton('Món khác', SUGGEST_HREF, 'secondary')
        );

      if (state.status === 'error') {
        slot.appendChild(
          nowCard(
            soonTitle,
            soonTags(today, card.lots),
            createEl(
              'p',
              { className: 'now__why' },
              state.message,
              state.needsProfile ? ' ' : null,
              state.needsProfile
                ? createEl('a', { attrs: { href: buildRouteHash('ui-03') } }, 'Mở Hồ sơ ăn uống')
                : null
            ),
            fallbackBtns()
          )
        );
        return;
      }

      const view = state.view;
      const candidate = view.candidates[0];
      void loadMembers().then((members) => {
        // Bỏ qua khi màn đã đóng hoặc thẻ đã được vẽ lại bằng trạng thái mới hơn.
        if (disposed || token !== renderSeq) return;
        const fallback = view.usedFallback || view.sourceKind === 'FALLBACK';
        const names = dinerNames(state.dinerIds, members);
        const changeDiners = (kind: 'link' | 'button'): HTMLElement =>
          createEl(
            'button',
            {
              className: kind === 'link' ? 'linkbtn' : 'btn btn--secondary btn--sm now__diners',
              attrs: { type: 'button', 'aria-haspopup': 'dialog' },
              on: { click: () => void openDinerSheet(card, state.dinerIds, render) }
            },
            'Đổi người ăn'
          );
        const meta: ChildNodeInput[] = state.narrowed
          ? [
              createEl('p', { className: 'now__meta' }, `Cho: ${names.join(', ')}.`),
              createEl(
                'p',
                { className: 'now__note', attrs: { role: 'note' } },
                'Gợi ý này chỉ tính dị ứng của bạn vì có người trong nhóm chưa chia sẻ. Chạm Đổi người ăn để chọn đúng người sẽ ăn.'
              ),
              changeDiners('button')
            ]
          : [
              createEl(
                'p',
                { className: 'now__meta' },
                `Cho: ${names.join(', ')}. `,
                options.isGroupScope ? changeDiners('link') : null
              )
            ];
        clearChildren(slot);

        if (!candidate) {
          slot.appendChild(
            nowCard(
              soonTitle,
              soonTags(today, card.lots),
              createEl(
                'p',
                { className: 'now__why' },
                'Chưa tìm được món phù hợp với tủ hiện có và dị ứng của người ăn. App không bỏ qua điều kiện an toàn để gợi ý.'
              ),
              ...meta,
              fallbackBtns()
            )
          );
          return;
        }

        const used = new Set(candidate.ingredients.map((i) => i.foodId));
        const matched = uniqueFoods(card.lots).filter((l) => l.foodId !== null && used.has(l.foodId));
        slot.appendChild(
          nowCard(
            `Tối nay nấu ${lowerFirst(candidate.title)}`,
            fallback ? createEl('span', { className: 'fallback' }, 'Chế độ dự phòng') : null,
            createEl(
              'p',
              { className: 'now__why' },
              matched.length > 0
                ? `Dùng được ${matched.length} món sắp hết hạn trong tủ:`
                : 'Gợi ý theo đồ đang có trong tủ.'
            ),
            matched.length > 0 ? soonTags(today, matched) : null,
            ...meta,
            createEl(
              'div',
              { className: 'btns' },
              createButton('Xem cách nấu', {
                kind: 'primary',
                block: true,
                onClick: () => openRecipeSheet(candidate, fallback)
              }),
              linkButton('Món khác', SUGGEST_HREF, 'secondary')
            ),
            createEl('p', { className: 'safety' }, SAFETY_TEXT)
          )
        );
      });
    };

    render({ status: 'loading' });
    void runSuggest(card, render);
    return slot;
  };

  // ---- Các thẻ còn lại ----
  const buildCard = (card: TodayCard, load: HomeLoad): HTMLElement => {
    switch (card.kind) {
      case 'invite':
        return buildInviteCard(card);
      case 'shopping': {
        const mine = card.shopping.mineNames.slice(0, 3);
        return nowCard(
          `Tiếp tục đi chợ: còn ${card.shopping.remaining} món`,
          createEl(
            'p',
            { className: 'now__why' },
            `Danh sách ${card.shopping.listName}.${mine.length > 0 ? ` Phần của bạn còn ${joinVi(mine)}.` : ''}`
          ),
          createEl(
            'div',
            { className: 'btns' },
            linkButton('Mở danh sách', buildRouteHash('ui-06', { listId: card.shopping.listId }), 'primary')
          )
        );
      }
      case 'expired':
        return nowCard(
          `${uniqueFoods(card.lots).length} món đã quá hạn`,
          tagList(
            uniqueFoods(card.lots).map((l) => ({
              tone: 'late' as const,
              text: `${l.name}, ${freshnessText(load.data.today, l.expiryDate)}`
            }))
          ),
          createEl('p', { className: 'now__why' }, 'Bỏ đi cho tủ gọn. Thống kê sẽ ghi là bỏ do hết hạn.'),
          createEl('div', { className: 'btns' }, linkButton('Dọn tủ', CLEAN_HREF, 'primary'))
        );
      case 'cook':
        return buildCookCard(card);
      case 'meal': {
        const missing = card.meal.missing;
        return nowCard(
          mealTitle(card.meal, load.data.today),
          createEl(
            'p',
            { className: 'now__why' },
            missing === null
              ? 'Xem món và nguyên liệu trong thực đơn.'
              : missing === 0
                ? 'Đủ đồ trong tủ cho bữa này.'
                : `Thiếu ${missing} nguyên liệu. Xem món để thêm vào danh sách đi chợ.`
          ),
          createEl(
            'div',
            { className: 'btns' },
            linkButton('Xem món', buildRouteHash('ui-11', { planId: card.meal.planId }), 'primary')
          )
        );
      }
      case 'plan':
        return nowCard(
          'Tủ lạnh ổn. Lên thực đơn tuần này?',
          createEl(
            'p',
            { className: 'now__why' },
            'Chưa có món nào hết hạn hôm nay hay ngày mai. Gợi ý cả tuần mất khoảng một phút, bạn chỉ cần duyệt.'
          ),
          createEl('div', { className: 'btns' }, linkButton('Lên thực đơn', buildRouteHash('ui-11'), 'primary'))
        );
      case 'start':
        return nowCard(
          'Bắt đầu trong 3 bước',
          createEl(
            'ol',
            { className: 'steps' },
            createEl('li', {}, createEl('p', {}, 'Tạo danh sách đi chợ đầu tiên.')),
            createEl(
              'li',
              {},
              createEl(
                'p',
                {},
                createEl('a', { attrs: { href: buildRouteHash('ui-08') } }, 'Nhập đồ đang có trong tủ'),
                ' để app nhắc hạn.'
              )
            ),
            createEl(
              'li',
              {},
              createEl(
                'p',
                {},
                createEl('a', { attrs: { href: buildRouteHash('ui-03') } }, 'Khai dị ứng'),
                ' để gợi ý món an toàn.'
              )
            )
          ),
          createEl(
            'div',
            { className: 'btns' },
            linkButton('Tạo danh sách đầu tiên', buildRouteHash('ui-05'), 'primary')
          )
        );
    }
  };

  const section = (title: string, link: HTMLElement | null, ...children: ChildNodeInput[]): HTMLElement =>
    createEl(
      'section',
      { className: 'sec' },
      link
        ? createEl('div', { className: 'sec__head' }, createEl('h2', {}, title), link)
        : createEl('h2', {}, title),
      ...children
    );

  const renderLoaded = (load: HomeLoad): void => {
    clearChildren(body);
    const { data } = load;
    const card = chooseTodayCard(data);
    body.appendChild(buildCard(card, load));
    if (card.kind === 'start') return;

    const soon = data.lots.filter((l) => daysUntil(data.today, l.expiryDate) >= 0);
    if (soon.length > 0) {
      body.appendChild(
        section(
          'Sắp hết hạn',
          createEl(
            'a',
            { className: 'sec__link', attrs: { href: CLEAN_HREF } },
            'Dọn tủ',
            createIcon('chevron-right', { size: 'md', className: 'chev' })
          ),
          createList(soon.slice(0, MAX_SOON_ROWS).map((l) => lotRow(data.today, l)))
        )
      );
    } else if (data.lots.length === 0 && data.stockCount > 0) {
      const nearest = load.nearest;
      body.appendChild(
        section(
          'Tủ lạnh',
          null,
          createList([
            createListRow({
              title: `${data.stockCount} món, chưa món nào sắp hết hạn`,
              meta: nearest
                ? `Món gần hạn nhất: ${nearest.name}, ${freshnessText(data.today, nearest.expiryDate)}`
                : undefined,
              lead: createDot('later'),
              href: buildRouteHash('ui-08')
            })
          ])
        )
      );
    }

    const todayMeals = data.meals.filter((m) => m.date === data.today);
    if (todayMeals.length > 0) {
      body.appendChild(
        section(
          'Bữa hôm nay',
          null,
          createList(
            todayMeals.map((m) =>
              createListRow({
                title: `${MEAL_SHORT[m.mealType]}: ${m.dishTitles.join(', ')}`,
                meta: m.confirmed ? undefined : 'Nháp',
                valueSub: mealStatus(m),
                href: buildRouteHash('ui-11', { planId: m.planId })
              })
            )
          )
        )
      );
    }

    if (load.month) {
      body.appendChild(
        createEl('a', { className: 'month', attrs: { href: ROUTES['ui-16'].hash } }, formatMonthLine(load.month.used, load.month.expired))
      );
    }
  };

  const renderError = (): void => {
    clearChildren(body);
    body.appendChild(
      createEl(
        'div',
        { className: 'errbox', attrs: { role: 'alert' } },
        'Chưa tải được trang Hôm nay. Kiểm tra kết nối mạng rồi thử lại.'
      )
    );
    body.appendChild(
      createEl('div', { className: 'btns' }, createButton('Thử lại', { kind: 'primary', onClick: () => void load() }))
    );
  };

  const load = async (): Promise<void> => {
    const seq = ++loadSeq;
    clearChildren(body);
    body.appendChild(createSkeletonPlaceholder('Đang xem tủ lạnh, danh sách và thực đơn…', 4));
    try {
      const result = await loadToday(api, scopeId, accountId, today);
      if (disposed || seq !== loadSeq) return;
      renderLoaded(result);
    } catch (error) {
      if (disposed || seq !== loadSeq) return;
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        renderError();
      } else {
        throw error;
      }
    }
  };

  const scopeChip =
    options.onOpenScope && options.scopeLabel
      ? createEl(
          'button',
          {
            className: 'scope',
            attrs: { type: 'button', 'aria-haspopup': 'dialog', title: `Đang xem: ${options.scopeLabel}` },
            on: { click: () => options.onOpenScope?.() }
          },
          'Đang xem: ',
          createEl('b', { dataset: { shellScopeLabel: 'true' } }, options.scopeLabel),
          createIcon('chevron-down', 'sm')
        )
      : null;

  container.appendChild(
    createEl(
      'div',
      { className: 'head' },
      createEl('h1', {}, `Chào ${options.displayName}`),
      createEl('p', { className: 'head__date' }, formatHomeDate(now)),
      scopeChip
    )
  );
  container.appendChild(flashSlot);
  container.appendChild(stripSlot);
  container.appendChild(body);
  renderStrip();
  const stopStrip = onInstallStateChange(renderStrip);
  void load();

  return () => {
    disposed = true;
    stopStrip();
  };
}
