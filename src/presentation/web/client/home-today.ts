/**
 * Phần thuần của trang Hôm nay (spec 6a): mô hình dữ liệu, chọn thẻ "Việc nên làm bây giờ",
 * ngày theo giờ Việt Nam, câu độ tươi, dòng "Tháng này", người ăn mặc định và lưu tạm gợi ý A1.
 * Không đụng DOM hay API để test được đủ 7 trường hợp.
 */

import type { SuggestionViewDto } from './api-client.js';

/** Đích "Dọn tủ": chế độ dọn tủ (route client `clean`). */
export const CLEAN_HREF = '#/inventory/clean';

export type MealTypeKey = 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'SNACK';

export interface TodayLot {
  readonly lotId: string;
  readonly foodId: string | null;
  readonly name: string;
  readonly quantity: string;
  readonly unitLabel: string;
  readonly location: string;
  readonly expiryDate: string;
}

export interface TodayInvitation {
  readonly invitationId: string;
  readonly groupName: string;
  readonly version: number;
}

export interface TodayShopping {
  readonly listId: string;
  readonly listName: string;
  /** Số món chưa mua được giao cho tôi hoặc chưa giao ai. */
  readonly remaining: number;
  /** Tên các món chưa mua giao riêng cho tôi. */
  readonly mineNames: readonly string[];
}

export interface TodayMeal {
  readonly planId: string;
  readonly date: string;
  readonly mealType: MealTypeKey;
  readonly confirmed: boolean;
  readonly dishTitles: readonly string[];
  /** Số nguyên liệu còn thiếu cho ngày của bữa; null khi chưa tính được. */
  readonly missing: number | null;
}

export interface TodayData {
  readonly today: string;
  readonly invitations: readonly TodayInvitation[];
  readonly shopping: readonly TodayShopping[];
  /** Đồ còn trong tủ đã quá hạn hoặc sắp hạn (≤ 3 ngày), xếp theo hạn tăng dần. */
  readonly lots: readonly TodayLot[];
  /** Tổng số món còn trong tủ (mọi độ tươi). */
  readonly stockCount: number;
  /** Các bữa hôm nay và ngày mai (cả nháp lẫn đã chốt). */
  readonly meals: readonly TodayMeal[];
  readonly hasAnyList: boolean;
  readonly hasAnyPlan: boolean;
}

export type TodayCard =
  | { readonly kind: 'invite'; readonly invitation: TodayInvitation }
  | { readonly kind: 'shopping'; readonly shopping: TodayShopping }
  | { readonly kind: 'expired'; readonly lots: readonly TodayLot[] }
  | { readonly kind: 'cook'; readonly lots: readonly TodayLot[]; readonly preferFoodIds: readonly string[] }
  | { readonly kind: 'meal'; readonly meal: TodayMeal }
  | { readonly kind: 'plan' }
  | { readonly kind: 'start' };

const DAY_MS = 24 * 60 * 60 * 1000;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const MEAL_ORDER: Readonly<Record<MealTypeKey, number>> = { BREAKFAST: 0, LUNCH: 1, DINNER: 2, SNACK: 3 };

/** Ngày nghiệp vụ YYYY-MM-DD theo giờ Việt Nam (khớp ngày server dùng cho hạn dùng). */
export function vnBusinessDate(now: Date): string {
  return new Date(now.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

function dateMs(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`);
}

export function addDays(date: string, days: number): string {
  return new Date(dateMs(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Số ngày từ hôm nay tới hạn (âm khi đã quá hạn). */
export function daysUntil(today: string, date: string): number {
  return Math.round((dateMs(date) - dateMs(today)) / DAY_MS);
}

export function freshnessText(today: string, expiryDate: string): string {
  const d = daysUntil(today, expiryDate);
  if (d < 0) return `quá ${-d} ngày`;
  if (d === 0) return 'hết hạn hôm nay';
  if (d === 1) return 'hết hạn mai';
  return `còn ${d} ngày`;
}

export function formatMonthLine(usedCount: number, expiredCount: number): string {
  return `Tháng này: ${usedCount} lần dùng, ${expiredCount} lần bỏ do hết hạn.`;
}

/** Bảng 6a: xét từ trên xuống, lấy dòng đầu tiên thoả. */
export function chooseTodayCard(data: TodayData): TodayCard {
  const invitation = data.invitations[0];
  if (invitation) return { kind: 'invite', invitation };

  const shopping = data.shopping.find((s) => s.remaining > 0);
  if (shopping) return { kind: 'shopping', shopping };

  const expired = data.lots.filter((l) => daysUntil(data.today, l.expiryDate) < 0);
  if (expired.length > 0) return { kind: 'expired', lots: expired };

  const soon = data.lots.filter((l) => {
    const d = daysUntil(data.today, l.expiryDate);
    return d === 0 || d === 1;
  });
  if (soon.length > 0) {
    const preferFoodIds = [...new Set(soon.map((l) => l.foodId).filter((id): id is string => id !== null))];
    return { kind: 'cook', lots: soon, preferFoodIds };
  }

  const meal = data.meals
    .filter((m) => m.confirmed && m.dishTitles.length > 0)
    .filter((m) => m.date === data.today || m.date === addDays(data.today, 1))
    .sort((a, b) => a.date.localeCompare(b.date) || MEAL_ORDER[a.mealType] - MEAL_ORDER[b.mealType])[0];
  if (meal) return { kind: 'meal', meal };

  const isNew = data.stockCount === 0 && !data.hasAnyList && !data.hasAnyPlan;
  return isNew ? { kind: 'start' } : { kind: 'plan' };
}

/**
 * Người ăn mặc định khi gọi nhanh (spec 4): bản thân đứng đầu, cộng thành viên đang trong nhóm.
 * Client không đọc được ai đã cấp quyền dị ứng cho nhóm; ai chưa cấp thì server trả 422 và
 * màn Hôm nay gợi ý lại chỉ cho bản thân.
 */
export function defaultDinerIds(
  selfId: string,
  members: readonly { readonly accountId: string; readonly membershipStatus: string }[]
): string[] {
  const others = members
    .filter((m) => m.membershipStatus === 'ACTIVE' && m.accountId !== selfId)
    .map((m) => m.accountId);
  return [selfId, ...new Set(others)];
}

// ---------------------------------------------------------------------------
// Lưu tạm gợi ý A1 theo ngày (mở lại màn không gọi lại; server giới hạn 10 lượt mỗi phút)
// ---------------------------------------------------------------------------

export type SimpleStorage = Pick<Storage, 'getItem' | 'setItem'>;
export type ClearableStorage = Pick<Storage, 'length' | 'key' | 'removeItem'>;

export const SUGGEST_CACHE_PREFIX = 'dctl.home.suggest.v1:';

/** Bản lưu gợi ý chỉ dùng lại trong 60 phút: dị ứng của người ăn có thể đổi trong ngày. */
export const SUGGEST_CACHE_TTL_MS = 60 * 60 * 1000;

export type CachedSuggestion =
  | {
      readonly date: string;
      /** Mốc lưu (ms), để bỏ bản lưu quá `SUGGEST_CACHE_TTL_MS`. */
      readonly savedAt: number;
      readonly foodsKey: string;
      readonly kind: 'view';
      readonly dinerIds: readonly string[];
      /** true khi đã lùi về chỉ bản thân vì có người chưa chia sẻ dị ứng. */
      readonly narrowed: boolean;
      readonly view: SuggestionViewDto;
    }
  | {
      readonly date: string;
      readonly savedAt: number;
      readonly foodsKey: string;
      /** Hồ sơ ăn uống của chính mình chưa xác nhận: không gọi lại trong ngày (xoá khi lưu hồ sơ). */
      readonly kind: 'needsProfile';
    };

export function suggestionCacheKey(accountId: string, scopeId: string): string {
  return `${SUGGEST_CACHE_PREFIX}${accountId}:${scopeId}`;
}

export function foodsKeyOf(foodIds: readonly string[]): string {
  return [...foodIds].sort().join(',');
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

/** Kiểm hình dạng bản lưu: dữ liệu cũ, hỏng hay bị sửa tay thì bỏ qua như chưa lưu. */
function isCachedSuggestion(value: unknown): value is CachedSuggestion {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (typeof v.date !== 'string' || typeof v.foodsKey !== 'string') return false;
  if (typeof v.savedAt !== 'number' || !Number.isFinite(v.savedAt)) return false;
  if (v.kind === 'needsProfile') return true;
  if (v.kind !== 'view' || !isStringArray(v.dinerIds) || v.dinerIds.length === 0) return false;
  if (typeof v.narrowed !== 'boolean') return false;
  const view = v.view as Record<string, unknown> | null;
  return (
    !!view &&
    typeof view === 'object' &&
    typeof view.usedFallback === 'boolean' &&
    Array.isArray(view.candidates) &&
    (view.candidates as unknown[]).every((c) => {
      const cand = c as Record<string, unknown> | null;
      return (
        !!cand &&
        typeof cand.title === 'string' &&
        isStringArray(cand.steps) &&
        Array.isArray(cand.ingredients)
      );
    })
  );
}

export function readSuggestionCache(
  storage: SimpleStorage | null,
  key: string,
  today: string,
  foodsKey: string,
  nowMs: number
): CachedSuggestion | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isCachedSuggestion(parsed)) return null;
    if (parsed.date !== today || parsed.foodsKey !== foodsKey) return null;
    const age = nowMs - parsed.savedAt;
    if (age < 0 || age > SUGGEST_CACHE_TTL_MS) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSuggestionCache(storage: SimpleStorage | null, key: string, value: CachedSuggestion): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Bộ nhớ đầy hoặc bị chặn: lần sau gọi lại, không ảnh hưởng màn.
  }
}

/** Xoá mọi bản lưu gợi ý Hôm nay (đăng xuất, lưu hồ sơ ăn uống). */
export function clearSuggestionCache(storage: ClearableStorage | null): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k !== null && k.startsWith(SUGGEST_CACHE_PREFIX)) keys.push(k);
    }
    for (const k of keys) storage.removeItem(k);
  } catch {
    // Không truy cập được bộ nhớ máy: không có gì để xoá.
  }
}

/** localStorage của trình duyệt, null khi không có (Node, chế độ chặn lưu). */
export function browserLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
