/**
 * Shared Sunlit Fresh Market UI Components (100% pure DOM API + SVG NS).
 * Zero innerHTML, zero inline style attributes, zero web-storage calls.
 */

import { ApiHttpError, ApiNetworkError, type CatalogOptionDto } from './api-client.js';
import { createEl, type ChildNodeInput } from './dom-safe.js';
import { createIcon, type IconName } from './icons.js';

export type SemanticTone = 'ok' | 'warn' | 'danger' | 'info' | 'muted';

export function getInitials(displayName: string): string {
  const parts = displayName
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) {
    return 'ND';
  }
  if (parts.length === 1) {
    return (parts[0] ?? 'ND').slice(0, 2).toUpperCase();
  }
  const first = parts[0]?.[0] ?? '';
  const last = parts[parts.length - 1]?.[0] ?? '';
  return `${first}${last}`.toUpperCase();
}

export function createBadge(
  label: string,
  tone: SemanticTone = 'muted',
  icon?: IconName
): HTMLElement {
  return createEl(
    'span',
    { className: `badge badge--${tone}` },
    icon ? createIcon(icon, { size: 'sm' }) : null,
    label
  );
}

export interface PageHeaderOptions {
  readonly title: string;
  readonly subtitle?: string;
  readonly scopeLabel?: string;
  readonly scopeTone?: SemanticTone;
  readonly actions?: readonly ChildNodeInput[];
  readonly note?: string;
}

export function createPageHeader(options: PageHeaderOptions): HTMLElement {
  const titleRow = createEl(
    'div',
    { className: 'page-header__title-row' },
    createEl('h1', {}, options.title),
    options.scopeLabel
      ? createBadge(options.scopeLabel, options.scopeTone ?? 'muted')
      : null
  );

  const textBlock = createEl(
    'div',
    { className: 'page-header__text' },
    titleRow,
    options.subtitle
      ? createEl('p', { className: 'page-header__subtitle' }, options.subtitle)
      : null
  );

  const actionsBlock =
    options.actions && options.actions.length > 0
      ? createEl('div', { className: 'page-header__actions' }, ...options.actions)
      : null;

  const headerRow = createEl('div', { className: 'page-header' }, textBlock, actionsBlock);

  if (!options.note) {
    return headerRow;
  }

  return createEl(
    'div',
    { className: 'page-header-wrap' },
    headerRow,
    createEl('p', { className: 'note' }, options.note)
  );
}

export interface EmptyStateOptions {
  readonly icon: IconName;
  readonly title: string;
  readonly description: string;
  readonly action?: ChildNodeInput;
}

export function createEmptyState(options: EmptyStateOptions): HTMLElement {
  return createEl(
    'div',
    { className: 'empty-state-box' },
    createEl('div', { className: 'empty-state-box__icon' }, createIcon(options.icon, 'lg')),
    createEl('div', { className: 'empty-state-box__title' }, options.title),
    createEl('p', { className: 'empty-state-box__desc' }, options.description),
    options.action ? createEl('div', { className: 'empty-state-box__action' }, options.action) : null
  );
}

export function createSkeletonPlaceholder(message: string, lines = 3): HTMLElement {
  const safeCount = Math.max(1, Math.min(6, lines));
  const bars: HTMLElement[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const cls = i === 0 ? 'skeleton-bar skeleton-bar--wide' : i === safeCount - 1 ? 'skeleton-bar skeleton-bar--short' : 'skeleton-bar';
    bars.push(createEl('span', { className: cls, attrs: { 'aria-hidden': 'true' } }));
  }
  return createEl(
    'div',
    { className: 'loading-placeholder', attrs: { role: 'status', 'aria-live': 'polite' } },
    createEl('span', { className: 'loading-placeholder__text' }, message),
    createEl('div', { className: 'skeleton-lines', attrs: { 'aria-hidden': 'true' } }, ...bars)
  );
}

export interface CardOptions {
  readonly title?: string;
  readonly subtitle?: string;
  readonly headerRight?: ChildNodeInput;
  readonly body: ChildNodeInput | readonly ChildNodeInput[];
  readonly footer?: ChildNodeInput;
  readonly className?: string;
}

export function createCard(options: CardOptions): HTMLElement {
  const cls = options.className ? `card ${options.className}` : 'card';
  const hasHead = Boolean(options.title || options.subtitle || options.headerRight);
  const head = hasHead
    ? createEl(
        'div',
        { className: 'card__head' },
        createEl(
          'div',
          {},
          options.title ? createEl('h2', {}, options.title) : null,
          options.subtitle ? createEl('p', { className: 'card__sub' }, options.subtitle) : null
        ),
        options.headerRight ?? null
      )
    : null;

  const bodyNodes: readonly ChildNodeInput[] = Array.isArray(options.body)
    ? options.body
    : [options.body];

  return createEl(
    'section',
    { className: cls },
    head,
    ...bodyNodes,
    options.footer ? createEl('div', { className: 'card__footer' }, options.footer) : null
  );
}

export interface PaginationBarOptions {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly disabled?: boolean;
  readonly onPageChange: (nextPage: number) => void;
}

export function computeTotalPages(total: number, pageSize: number): number {
  if (!Number.isFinite(total) || total <= 0) {
    return 1;
  }
  const safePageSize = Number.isFinite(pageSize) && pageSize > 0 ? Math.floor(pageSize) : 1;
  return Math.max(1, Math.ceil(total / safePageSize));
}

export function createPaginationBar(options: PaginationBarOptions): HTMLElement | null {
  const totalPages = computeTotalPages(options.total, options.pageSize);
  if (totalPages <= 1) {
    return null;
  }

  const safePage = Math.max(
    1,
    Math.min(totalPages, Number.isFinite(options.page) ? Math.floor(options.page) : 1)
  );
  const isDisabled = options.disabled === true;

  return createEl(
    'nav',
    { className: 'actions pagination-bar', attrs: { 'aria-label': 'Phân trang' } },
    createEl(
      'button',
      {
        className: 'btn btn--sm control',
        attrs: { type: 'button', disabled: isDisabled || safePage <= 1 },
        on: {
          click: () => {
            if (!isDisabled && safePage > 1) {
              options.onPageChange(safePage - 1);
            }
          }
        }
      },
      'Trang trước'
    ),
    createEl(
      'span',
      { className: 'field-hint tabular' },
      `Trang ${safePage} / ${totalPages} (${options.total} mục)`
    ),
    createEl(
      'button',
      {
        className: 'btn btn--sm control',
        attrs: { type: 'button', disabled: isDisabled || safePage >= totalPages },
        on: {
          click: () => {
            if (!isDisabled && safePage < totalPages) {
              options.onPageChange(safePage + 1);
            }
          }
        }
      },
      'Trang sau'
    )
  );
}

/**
 * Resolve human-readable food label from K01 FOOD options without exposing raw 36-char UUIDs.
 */
export function resolveFoodLabel(
  foodId: string | null | undefined,
  foods: readonly CatalogOptionDto[],
  fallbackName?: string | null
): string {
  if (foodId) {
    const matched = foods.find((f) => f.id === foodId);
    if (matched) {
      return matched.label;
    }
  }
  const fb = fallbackName?.trim();
  if (fb) {
    return fb;
  }
  return 'Thực phẩm chưa xác định';
}

/**
 * Resolve human-readable unit label from K01 CONVERSION options for a given standardUnitId / unitId.
 * Never returns a raw 36-char UUID.
 */
export function resolveUnitLabel(
  unitId: string | null | undefined,
  conversions: readonly CatalogOptionDto[]
): string {
  if (!unitId) {
    return 'Đơn vị chuẩn';
  }
  const identity = conversions.find(
    (c) => c.fromUnitId === unitId && c.standardUnitId === unitId
  );
  if (identity) {
    return identity.label;
  }
  const byFrom = conversions.find((c) => c.fromUnitId === unitId);
  if (byFrom) {
    const left = byFrom.label.split('->')[0]?.split('→')[0]?.trim();
    return left || byFrom.label;
  }
  const byStd = conversions.find((c) => c.standardUnitId === unitId);
  if (byStd) {
    const arrowParts = byStd.label.split(/->|→/);
    if (arrowParts.length > 1) {
      const right = arrowParts[arrowParts.length - 1]?.trim();
      if (right) {
        return right;
      }
    }
    return byStd.label;
  }
  return 'Đơn vị chuẩn';
}

/**
 * Find the matching conversionId for a given standardUnitId (prefers identity conversion
 * where fromUnitId === standardUnitId, then any conversion targeting standardUnitId).
 */
export function findConversionIdForStandardUnit(
  standardUnitId: string | null | undefined,
  conversions: readonly CatalogOptionDto[]
): string {
  if (!standardUnitId) {
    return conversions[0]?.id ?? '';
  }
  const identity = conversions.find(
    (c) =>
      c.fromUnitId === standardUnitId &&
      (c.standardUnitId === undefined || c.standardUnitId === standardUnitId)
  );
  if (identity) {
    return identity.id;
  }
  return conversions[0]?.id ?? '';
}

/** API trả số lượng dạng lưu trữ ("500.000000"); hiển thị thì bỏ số 0 thừa. */
export function formatQtyWithUnit(quantity: string, unitLabel = ''): string {
  const trimmed = quantity.trim();
  let qty = /^[+-]?\d+\.\d+$/.test(trimmed) ? trimmed.replace(/\.?0+$/, '') : trimmed;
  if (/^-0(?:\.0+)?$/.test(qty)) {
    qty = '0';
  }
  return unitLabel ? `${qty} ${unitLabel}` : qty;
}

/** Tên hoặc mã của đơn vị đo → ký hiệu. */
const MEASURE_SYMBOLS: Readonly<Record<string, string>> = {
  g: 'g',
  gam: 'g',
  kg: 'kg',
  kilogam: 'kg',
  mg: 'mg',
  miligam: 'mg',
  ml: 'ml',
  'mililít': 'ml',
  mililit: 'ml',
  l: 'l',
  'lít': 'l',
  lit: 'l'
};

/** Mã đơn vị đếm mà máy chủ có thể trả thay cho tên. */
const COUNT_CODE_NAMES: Readonly<Record<string, string>> = { piece: 'cái', pack: 'gói' };

/**
 * Đơn vị để hiện: đơn vị đo dùng ký hiệu (g, kg, ml, l), đơn vị đếm dùng tên ("bó", "hộp").
 * Nhận nhãn quy đổi ("Gam (g)", "Kilogam (kg → g)", "Bó (bo)"), tên ("Gam") hoặc mã ("g", "piece").
 */
export function unitSymbol(label: string | null | undefined): string {
  const raw = (label ?? '').trim();
  const match = /^(.*?)\s*\(\s*([^\s)→]+)[^)]*\)$/.exec(raw);
  const name = (match ? (match[1] ?? '') : raw).trim().toLocaleLowerCase('vi');
  const code = (match?.[2] ?? '').toLowerCase();
  return MEASURE_SYMBOLS[code] ?? MEASURE_SYMBOLS[name] ?? COUNT_CODE_NAMES[name] ?? name;
}

/** "500.000000" + "Gam" → "500 g"; "2" + "Bó (bo)" → "2 bó". */
export function formatQty(quantity: string, unitLabel?: string | null): string {
  return formatQtyWithUnit(quantity, unitSymbol(unitLabel));
}

// ---------------------------------------------------------------------------
// Câu báo lỗi đời thường (AC-12): không bao giờ hiện lời của máy chủ.
// ---------------------------------------------------------------------------

export const NETWORK_TEXT = 'Chưa kết nối được máy chủ. Kiểm tra mạng rồi thử lại.';

/** Mất phản hồi khi lệnh ghi có khoá chống lặp (BR-03): bấm lại gửi đúng nội dung cũ. */
export const UNSURE_TEXT = 'Chưa nhận được trả lời. Bấm lại nút để gửi lại đúng như vừa rồi, app không ghi hai lần.';

/** Mất phản hồi khi lệnh ghi không có khoá chống lặp: app đã tải lại để người dùng tự xem. */
export const UNSURE_RELOAD_TEXT =
  'Chưa nhận được trả lời nên chưa rõ đã lưu chưa. App đã tải lại, xem rồi làm lại nếu cần.';

/** 422 PAST_COOK_DATE: ngày nấu đã qua theo giờ VN. */
export const PAST_DATE_TEXT = 'Ngày này đã qua, chọn hôm nay hoặc ngày tới.';

const STATUS_TEXT: Readonly<Record<number, string>> = {
  401: 'Phiên đăng nhập đã hết hạn. Đăng nhập lại rồi làm tiếp.',
  403: 'Bạn không có quyền làm việc này.',
  404: 'Mục này không còn nữa, có thể đã bị xoá ở nơi khác.',
  409: 'Dữ liệu vừa được sửa ở nơi khác. Tải lại rồi làm lại.'
};

export interface PlainErrorOverrides {
  /** Câu riêng theo mã lỗi máy chủ của màn (ưu tiên nhất). */
  readonly codes?: Readonly<Record<string, string>>;
  /** Câu riêng theo mã HTTP, thay câu chung. */
  readonly status?: Readonly<Record<number, string>>;
  /** Câu khi mất mạng / mất phản hồi. */
  readonly network?: string;
}

/**
 * Lỗi → câu đời thường. Mất mạng, 401/403/404/409 và 429 (nêu số giây khi máy chủ báo) có câu chung;
 * mã riêng của màn truyền qua `overrides`; còn lại dùng `fallback` theo ngữ cảnh nút vừa bấm.
 */
export function plainErrorText(error: unknown, fallback: string, overrides: PlainErrorOverrides = {}): string {
  if (error instanceof ApiNetworkError) return overrides.network ?? NETWORK_TEXT;
  if (!(error instanceof ApiHttpError)) return fallback;
  const codes = overrides.codes ?? {};
  if (Object.prototype.hasOwnProperty.call(codes, error.code)) return codes[error.code] ?? fallback;
  if (error.code === 'PAST_COOK_DATE') return PAST_DATE_TEXT;
  if (error.status === 429 && error.retryAfterSec) {
    return `Bạn thao tác hơi nhanh. Thử lại sau ${error.retryAfterSec} giây.`;
  }
  const status = overrides.status ?? {};
  if (Object.prototype.hasOwnProperty.call(status, error.status)) return status[error.status] ?? fallback;
  if (error.status === 429) return 'Bạn thao tác hơi nhanh. Thử lại sau ít phút.';
  return STATUS_TEXT[error.status] ?? fallback;
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString('vi-VN', {
    hour12: false,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

/** Icon + tone for a food category label; shared by shopping list and inventory. */
export function pickCategoryIcon(label: string): { readonly icon: IconName; readonly toneClass: string } {
  const normalized = label.toLowerCase();
  if (normalized.includes('rau') || normalized.includes('củ') || normalized.includes('quả') || normalized.includes('trái')) {
    return { icon: 'leaf', toneClass: 'produce-icon--veg' };
  }
  if (normalized.includes('thịt') || normalized.includes('cá') || normalized.includes('hải sản') || normalized.includes('đạm')) {
    return { icon: 'drumstick', toneClass: 'produce-icon--protein' };
  }
  if (normalized.includes('sữa') || normalized.includes('bơ') || normalized.includes('phô mai')) {
    return { icon: 'milk', toneClass: 'produce-icon--dairy' };
  }
  if (normalized.includes('trứng')) {
    return { icon: 'egg', toneClass: 'produce-icon--dairy' };
  }
  if (normalized.includes('gạo') || normalized.includes('ngũ cốc') || normalized.includes('bánh') || normalized.includes('bún') || normalized.includes('mì')) {
    return { icon: 'wheat', toneClass: 'produce-icon--veg' };
  }
  return { icon: 'utensils', toneClass: 'produce-icon--veg' };
}
