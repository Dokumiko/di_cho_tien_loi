/**
 * Phần dùng chung của tab Bữa ăn (luồng L2, L5; spec mục 4 A2–A4):
 * - ngày trong tuần (thứ Hai → Chủ nhật);
 * - "Gợi ý cả tuần" (A3, AC-07b): mỗi ngày trống gọi một lần, lần lượt, cookDate = ngày đó,
 *   bỏ món trùng tên trong tuần, gặp 429 thì dừng và giữ phần đã có;
 * - người ăn mặc định khi gọi gợi ý nhanh (quyết định T03: bản thân + thành viên đang trong nhóm,
 *   422 DINER_CONSTRAINTS_UNAVAILABLE thì lùi về chỉ bản thân, khẩu phần giữ theo cả nhà);
 * - chữ "Có đủ đồ / Thiếu n" và lời lỗi gợi ý bằng câu thường.
 */

import {
  ApiHttpError,
  type ApiClient,
  type CatalogOptionDto,
  type IngredientCheckDto,
  type MemberViewDto,
  type SuggestCommandDto,
  type SuggestedCandidateViewDto,
  type SuggestionViewDto
} from './api-client.js';
import { formatQtyWithUnit, plainErrorText, unitSymbol } from './components.js';
import { createEl } from './dom-safe.js';
import { addDays, defaultDinerIds } from './home-today.js';
import { ROUTES } from './router.js';
import { foldVi } from './ui-08-inventory.js';
import { lowerFirst } from './ui-09-stock-change.js';
import { createButton, openSheet } from './ui-kit.js';

export const SAFETY_TEXT = 'Gợi ý tự động theo dị ứng đã khai. Hãy xem lại nguyên liệu trước khi nấu.';

// ---------------------------------------------------------------------------
// Ngày trong tuần
// ---------------------------------------------------------------------------

/** Thứ Hai của tuần chứa `date` (YYYY-MM-DD). */
export function mondayOf(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, weekday === 0 ? -6 : 1 - weekday);
}

/** `count` ngày liên tiếp từ `start` (mặc định 7). */
export function weekDates(start: string, count = 7): string[] {
  return Array.from({ length: count }, (_, i) => addDays(start, i));
}

// ---------------------------------------------------------------------------
// Đủ / thiếu đồ
// ---------------------------------------------------------------------------

export interface CoverageText {
  readonly text: string;
  readonly tone: 'ok' | 'miss' | 'muted';
}

/** Dòng món ăn: "Có đủ đồ", "Thiếu n", hoặc "Chưa rõ trong tủ" khi app chưa đối chiếu được. */
export function recipeCoverageText(ingredients: readonly IngredientCheckDto[]): CoverageText {
  const missing = ingredients.filter((i) => i.availability === 'INSUFFICIENT').length;
  if (missing > 0) return { text: `Thiếu ${missing}`, tone: 'miss' };
  if (ingredients.length === 0 || ingredients.some((i) => i.availability === 'UNKNOWN')) {
    return { text: 'Chưa rõ trong tủ', tone: 'muted' };
  }
  return { text: 'Có đủ đồ', tone: 'ok' };
}

/** Thẻ gợi ý: thiếu đúng một món thì ghi tên món ("Thiếu dứa"). */
export function candidateCoverageText(ingredients: readonly IngredientCheckDto[]): CoverageText {
  const missing = ingredients.filter((i) => i.availability === 'INSUFFICIENT');
  if (missing.length === 1) return { text: `Thiếu ${lowerFirst(missing[0]!.foodName)}`, tone: 'miss' };
  return recipeCoverageText(ingredients);
}

/** Lượng kèm đơn vị ngắn theo quy ước T05 (ký hiệu cho đơn vị đo, tên cho đơn vị đếm). */
export function ingredientQty(
  item: Pick<IngredientCheckDto, 'standardUnitId' | 'unitLabel'>,
  quantity: string,
  conversions: readonly CatalogOptionDto[]
): string {
  const identity = conversions.find((c) => c.fromUnitId === item.standardUnitId && c.standardUnitId === item.standardUnitId);
  return formatQtyWithUnit(quantity, identity ? unitSymbol(identity.label) : item.unitLabel);
}

export function coverageBadge(coverage: CoverageText): HTMLElement {
  return createEl('span', { className: coverage.tone === 'muted' ? 'hint' : coverage.tone }, coverage.text);
}

// ---------------------------------------------------------------------------
// Lỗi gợi ý
// ---------------------------------------------------------------------------

export function isTooManyRequests(error: unknown): error is ApiHttpError {
  return error instanceof ApiHttpError && error.status === 429;
}

export function isDinerConsentError(error: unknown): error is ApiHttpError {
  return error instanceof ApiHttpError && error.status === 422 && error.code === 'DINER_CONSTRAINTS_UNAVAILABLE';
}

export function retryAfterOf(error: ApiHttpError): number {
  return error.retryAfterSec ?? 60;
}

/** Lời báo khi gọi gợi ý lỗi (không lộ mã lỗi). */
export function suggestErrorText(error: unknown, isGroupScope = true): string {
  if (isTooManyRequests(error)) {
    return `Đã dùng hết lượt gợi ý trong lúc này. Thử lại sau ${retryAfterOf(error)} giây.`;
  }
  if (isDinerConsentError(error)) {
    return isGroupScope
      ? 'Có người được chọn chưa chia sẻ dị ứng với nhóm hoặc chưa xác nhận hồ sơ ăn uống, nên chưa gợi ý an toàn được. Bỏ chọn người đó hoặc nhờ họ bật chia sẻ ở Hồ sơ ăn uống.'
      : 'Bạn chưa xác nhận hồ sơ ăn uống nên chưa gợi ý an toàn được. Mở Hồ sơ ăn uống để xác nhận.';
  }
  return plainErrorText(error, 'Chưa gợi ý được món. Máy chủ đang bận, thử lại sau ít phút.', {
    network: 'Chưa gợi ý được món. Kiểm tra mạng rồi thử lại.'
  });
}

/**
 * Lời lỗi cho các màn Bữa ăn: không hiện lời máy chủ (có thể lộ chữ kỹ thuật, AC-12),
 * chỉ đổi vài trường hợp đã biết sang câu thường, còn lại dùng câu dự phòng của từng nút.
 */
export function mealErrorText(error: unknown, fallback: string): string {
  return plainErrorText(error, fallback, { status: { 403: 'Bạn không còn quyền sửa trong nhóm này.' } });
}

// ---------------------------------------------------------------------------
// A3: Gợi ý cả tuần
// ---------------------------------------------------------------------------

export type WeekDayState =
  | { readonly date: string; readonly status: 'skipped' }
  | { readonly date: string; readonly status: 'waiting' }
  | { readonly date: string; readonly status: 'running' }
  | {
      readonly date: string;
      readonly status: 'picked';
      readonly candidate: SuggestedCandidateViewDto;
      readonly fallback: boolean;
    }
  | { readonly date: string; readonly status: 'none'; readonly message: string }
  | { readonly date: string; readonly status: 'failed'; readonly message: string };

export type WeekStop =
  | { readonly reason: 'RATE_LIMIT'; readonly dayNumber: number; readonly retryAfterSec: number }
  | { readonly reason: 'DINERS'; readonly dayNumber: number };

export interface WeekSuggestResult {
  readonly days: readonly WeekDayState[];
  /**
   * Dừng giữa chừng: 429 (giới hạn lượt, kèm số giây chờ) hoặc 422 người ăn chưa chia sẻ dị ứng
   * (đã lùi về bản thân mà vẫn lỗi). `dayNumber` là ngày thứ mấy trong tuần (1–7).
   */
  readonly stopped: WeekStop | null;
  readonly cancelled: boolean;
}

export interface WeekSuggestInput {
  /** Trạng thái các ngày; chỉ ngày `waiting` được gọi (lần thử lại truyền kết quả lần trước). */
  readonly states: readonly WeekDayState[];
  /** Tên món đã có trong thực đơn tuần (không được gợi ý trùng). */
  readonly takenTitles: readonly string[];
  readonly suggest: (cookDate: string) => Promise<SuggestionViewDto>;
  /** Gọi mỗi khi bắt đầu một ngày: `dayNumber` là vị trí ngày trong tuần (1–7). */
  readonly onProgress?: (days: readonly WeekDayState[], dayNumber: number, total: number) => void;
  readonly isCancelled?: () => boolean;
}

export const NO_DISH_TEXT = 'Không có món hợp dị ứng của người ăn với đồ trong tủ. Để trống.';
const ALL_DUPLICATE_TEXT = 'Các món gợi ý đều trùng với món đã có trong tuần. Để trống.';

export function initialWeekStates(days: readonly { readonly date: string; readonly filled: boolean }[]): WeekDayState[] {
  return days.map((d) => (d.filled ? { date: d.date, status: 'skipped' } : { date: d.date, status: 'waiting' }));
}

/** Thử lại: ngày còn chờ hoặc lỗi được hỏi lại; ngày đã có món, không có món, bỏ qua thì giữ. */
export function retryStates(days: readonly WeekDayState[]): WeekDayState[] {
  return days.map((d) => (d.status === 'failed' ? { date: d.date, status: 'waiting' } : d));
}

/** Đổi người ăn: mọi ngày chưa nhận (trừ ngày bỏ qua) hỏi lại từ đầu. */
export function resetForNewDiners(days: readonly WeekDayState[]): WeekDayState[] {
  return days.map((d) => (d.status === 'skipped' ? d : { date: d.date, status: 'waiting' }));
}

/** Khoá so tên món: bỏ dấu, chữ thường, gộp khoảng trắng. */
export function dishKey(title: string): string {
  return foldVi(title);
}

export async function runWeekSuggest(input: WeekSuggestInput): Promise<WeekSuggestResult> {
  const days: WeekDayState[] = [...input.states];
  const taken = new Set(input.takenTitles.map(dishKey));
  for (const d of days) {
    if (d.status === 'picked') taken.add(dishKey(d.candidate.title));
  }

  for (let i = 0; i < days.length; i += 1) {
    const day = days[i]!;
    if (day.status !== 'waiting') continue;
    if (input.isCancelled?.()) return { days, stopped: null, cancelled: true };
    days[i] = { date: day.date, status: 'running' };
    input.onProgress?.([...days], i + 1, days.length);
    try {
      const result = await input.suggest(day.date);
      const fresh = result.candidates.find((c) => !taken.has(dishKey(c.title)));
      if (fresh) {
        taken.add(dishKey(fresh.title));
        days[i] = { date: day.date, status: 'picked', candidate: fresh, fallback: result.usedFallback };
      } else {
        days[i] = {
          date: day.date,
          status: 'none',
          message: result.candidates.length > 0 ? ALL_DUPLICATE_TEXT : NO_DISH_TEXT
        };
      }
    } catch (error) {
      if (isTooManyRequests(error)) {
        days[i] = { date: day.date, status: 'waiting' };
        return { days, stopped: { reason: 'RATE_LIMIT', dayNumber: i + 1, retryAfterSec: retryAfterOf(error) }, cancelled: false };
      }
      if (isDinerConsentError(error)) {
        // Các ngày sau cũng sẽ lỗi như vậy: dừng, giữ phần đã có, để người dùng đổi người ăn.
        days[i] = { date: day.date, status: 'waiting' };
        return { days, stopped: { reason: 'DINERS', dayNumber: i + 1 }, cancelled: false };
      }
      days[i] = { date: day.date, status: 'failed', message: suggestErrorText(error) };
    }
  }
  return { days, stopped: null, cancelled: false };
}

// ---------------------------------------------------------------------------
// Người ăn mặc định khi gọi gợi ý nhanh
// ---------------------------------------------------------------------------

export interface DinerSuggesterOptions {
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly accountId: string;
  readonly displayName: string;
  readonly isGroupScope: boolean;
}

export type SuggestRequest = Omit<SuggestCommandDto, 'dinerIds' | 'servings'> & { readonly servings?: string };

export interface DinerSuggester {
  /** Gọi R3 với người ăn hiện tại; 422 do người khác chưa chia sẻ dị ứng thì lùi về chỉ bản thân. */
  suggest(request: SuggestRequest): Promise<SuggestionViewDto>;
  /** "Cho Minh Anh, Lan và Bố Tuấn." (+ lý do nếu đã lùi về bản thân). */
  line(): string;
  /** Số khẩu phần mặc định (= số người ăn dự kiến). */
  servings(): string;
  /** Bảng "Ai sẽ ăn?"; chọn xong gọi `onChanged` để gợi ý lại. */
  openSheet(onChanged: () => void): Promise<void>;
}

function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} và ${names[names.length - 1]}`;
}

export function createDinerSuggester(options: DinerSuggesterOptions): DinerSuggester {
  const { api, scopeId, accountId } = options;
  let members: readonly MemberViewDto[] = [];
  let loaded: Promise<void> | null = null;
  let chosen: readonly string[] | null = null;
  let narrowed = false;
  let servingCount = 1;

  const load = (): Promise<void> => {
    loaded ??= (async () => {
      if (options.isGroupScope) {
        try {
          members = (await api.listGroupMembers(scopeId, { pageSize: 100 })).items;
        } catch {
          members = [];
        }
      }
      servingCount = defaultDinerIds(accountId, members).length;
    })();
    return loaded;
  };

  const nameOf = (id: string): string =>
    id === accountId ? options.displayName : (members.find((m) => m.accountId === id)?.displayName ?? 'Thành viên');

  const current = (): readonly string[] => chosen ?? (narrowed ? [accountId] : defaultDinerIds(accountId, members));

  return {
    async suggest(request) {
      await load();
      const ids = current();
      const call = (dinerIds: readonly string[]): Promise<SuggestionViewDto> =>
        api.suggestRecipes(scopeId, { ...request, dinerIds, servings: request.servings ?? String(servingCount) });
      try {
        return await call(ids);
      } catch (error) {
        if (!chosen && !narrowed && ids.length > 1 && isDinerConsentError(error)) {
          narrowed = true;
          return call([accountId]);
        }
        throw error;
      }
    },
    line() {
      const base = `Cho ${joinNames(current().map(nameOf))}.`;
      return narrowed && !chosen ? `${base} Người khác trong nhóm chưa chia sẻ dị ứng nên chưa tính vào.` : base;
    },
    servings() {
      return String(servingCount);
    },
    async openSheet(onChanged) {
      await load();
      const ids = defaultDinerIds(accountId, members);
      const now = current();
      const boxes = ids.map((id) => {
        const box = createEl('input', { attrs: { type: 'checkbox', value: id } });
        box.checked = now.includes(id);
        return box;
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
              createEl('span', {}, ids[i] === accountId ? `${nameOf(ids[i]!)} (bạn)` : nameOf(ids[i]!))
            )
          ),
          error
        ],
        foot: [
          createButton('Gợi ý lại', {
            kind: 'primary',
            block: true,
            onClick: () => {
              const picked = boxes.filter((b) => b.checked).map((b) => b.value);
              if (picked.length === 0) {
                error.textContent = 'Chọn ít nhất một người ăn.';
                error.removeAttribute('hidden');
                return;
              }
              chosen = picked;
              servingCount = picked.length;
              handle.close();
              onChanged();
            }
          })
        ]
      });
    }
  };
}

/** Đầu tab Bữa ăn: tiêu đề và hai mục Thực đơn · Món ăn (mockup meal-plan.html, recipes.html). */
export function createMealsHead(current: 'plan' | 'recipes', extra?: HTMLElement | null): HTMLElement {
  const item = (key: 'plan' | 'recipes', href: string, label: string): HTMLElement =>
    createEl('a', { attrs: { href, 'aria-current': key === current ? 'page' : undefined } }, label);
  return createEl(
    'div',
    { className: 'stack-md' },
    createEl('div', { className: 'head' }, createEl('div', { className: 'head__row' }, createEl('h1', {}, 'Bữa ăn'), extra ?? null)),
    createEl(
      'nav',
      { className: 'seg', attrs: { 'aria-label': 'Bữa ăn' } },
      item('plan', ROUTES['ui-11'].hash, 'Thực đơn'),
      item('recipes', ROUTES['ui-13'].hash, 'Món ăn')
    )
  );
}

/** Dòng "Cho A, B và C. Đổi người ăn" (liên kết nằm trong câu). */
export function createDinerLine(diners: DinerSuggester, onChanged: () => void): HTMLElement {
  return createEl(
    'p',
    { className: 'now__meta' },
    `${diners.line()} `,
    createEl(
      'button',
      { className: 'linkbtn', attrs: { type: 'button' }, on: { click: () => void diners.openSheet(onChanged) } },
      'Đổi người ăn'
    )
  );
}
