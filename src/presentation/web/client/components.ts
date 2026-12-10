/**
 * Shared Sunlit Fresh Market UI Components (100% pure DOM API + SVG NS).
 * Zero innerHTML, zero inline style attributes, zero web-storage calls.
 */

import type { CatalogOptionDto } from './api-client.js';
import { createEl, createSvgEl, type ChildNodeInput } from './dom-safe.js';
import { createIcon, type IconName } from './icons.js';

export type SemanticTone = 'ok' | 'warn' | 'danger' | 'info' | 'culinary' | 'family' | 'muted';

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
      ? createBadge(options.scopeLabel, options.scopeTone ?? 'family')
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

export interface StatCardOptions {
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly tone?: 'ok' | 'info' | 'danger' | 'warn' | 'family' | 'muted';
  readonly icon?: IconName;
}

export function createStatCard(options: StatCardOptions): HTMLElement {
  const tone = options.tone ?? 'muted';
  const toneClass = tone === 'muted' ? '' : ` stat-card--${tone}`;
  const iconToneClass = tone === 'muted' ? 'stat-icon--info' : `stat-icon--${tone}`;

  return createEl(
    'div',
    { className: `stat-card${toneClass}` },
    createEl(
      'div',
      { className: 'stat-card__top' },
      createEl('span', {}, options.label),
      options.icon
        ? createEl('span', { className: `stat-icon ${iconToneClass}` }, createIcon(options.icon, 'sm'))
        : null
    ),
    createEl('div', { className: 'stat-card__value tabular' }, options.value),
    options.hint ? createEl('div', { className: 'stat-card__hint' }, options.hint) : null
  );
}

export function createKpiGrid(cards: readonly HTMLElement[]): HTMLElement {
  return createEl('div', { className: 'kpi-grid' }, ...cards);
}

export interface MeterBarOptions {
  readonly value?: number;
  readonly max?: number;
  readonly percent?: number;
  readonly tone?: 'ok' | 'warn' | 'danger' | 'info';
  readonly label: string;
  readonly valueText: string;
  readonly unknown?: boolean;
  readonly expired?: boolean;
}

export function createMeterBar(options: MeterBarOptions): HTMLElement {
  const unknown = options.unknown === true;
  const expired = options.expired === true;
  const computedPercent =
    typeof options.percent === 'number'
      ? options.percent
      : options.max && options.max > 0 && typeof options.value === 'number'
        ? (options.value / options.max) * 100
        : 0;
  const clamped = unknown || expired ? 0 : Math.max(0, Math.min(100, Math.round(computedPercent)));
  const tone = options.tone ?? 'ok';

  const svg = createSvgEl('svg', {
    class: 'meter-svg',
    viewBox: '0 0 100 8',
    preserveAspectRatio: 'none',
    role: 'img',
    'aria-label': `${options.label}: ${options.valueText}`
  });

  if (unknown) {
    svg.appendChild(
      createSvgEl('rect', {
        class: 'meter-track--unknown',
        x: '0.75',
        y: '0.75',
        width: '98.5',
        height: '6.5',
        rx: '3.25'
      })
    );
  } else if (expired) {
    svg.appendChild(
      createSvgEl('rect', {
        class: 'meter-track--expired',
        x: '0.75',
        y: '0.75',
        width: '98.5',
        height: '6.5',
        rx: '3.25'
      })
    );
  } else {
    svg.appendChild(
      createSvgEl('rect', {
        class: 'meter-track',
        x: '0',
        y: '0',
        width: '100',
        height: '8',
        rx: '4'
      })
    );
    if (clamped > 0) {
      svg.appendChild(
        createSvgEl('rect', {
          class: `meter-fill--${tone}`,
          x: '0',
          y: '0',
          width: String(clamped),
          height: '8',
          rx: '4'
        })
      );
    }
  }

  return createEl(
    'div',
    { className: 'meter-block' },
    createEl(
      'div',
      { className: 'meter-block__head' },
      createEl('span', {}, options.label),
      createEl('span', { className: 'meter-block__val' }, options.valueText)
    ),
    svg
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

export interface AuthSplitLayoutOptions {
  readonly headline: string;
  readonly lead: string;
  readonly formContent: ChildNodeInput | readonly ChildNodeInput[];
}

export function createAuthSplitLayout(options: AuthSplitLayoutOptions): HTMLElement {
  const left = createEl(
    'section',
    { className: 'auth-sunlit', attrs: { 'aria-label': 'Giới thiệu Đi chợ tiện lợi' } },
    createEl(
      'div',
      { className: 'auth-brand-row' },
      createEl('div', { className: 'auth-brand-badge' }, createIcon('brand-leaf', 'lg')),
      createEl('span', { className: 'auth-brand-name' }, 'Đi chợ tiện lợi')
    ),
    createEl('h1', { className: 'auth-headline' }, options.headline),
    createEl('p', { className: 'auth-lead' }, options.lead),
    createEl(
      'div',
      { className: 'auth-bento' },
      createEl(
        'div',
        { className: 'bento-tile bento-tile--warn' },
        createEl(
          'div',
          { className: 'bento-tile__top' },
          createEl('span', { className: 'bento-icon bento-icon--warn' }, createIcon('clock', 'sm')),
          'Nhắc hạn sớm'
        ),
        createEl(
          'p',
          { className: 'field-hint' },
          'Theo dõi hạn dùng từng lô riêng biệt, ưu tiên dùng trước khi hỏng.'
        )
      ),
      createEl(
        'div',
        { className: 'bento-tile bento-tile--family' },
        createEl(
          'div',
          { className: 'bento-tile__top' },
          createEl('span', { className: 'bento-icon bento-icon--family' }, createIcon('shield-check', 'sm')),
          'An toàn dị ứng'
        ),
        createEl(
          'p',
          { className: 'field-hint' },
          'Kiểm tra ràng buộc ăn uống theo quyền từng thành viên khi gợi ý món.'
        )
      ),
      createEl(
        'div',
        { className: 'bento-tile bento-tile--wide' },
        createEl(
          'div',
          { className: 'bento-tile__top' },
          createEl('span', { className: 'bento-icon bento-icon--ok' }, createIcon('shopping-bag', 'sm')),
          'Cả nhà cùng đi chợ đồng bộ'
        ),
        createBadge('Mua xong nhập thẳng vào tủ lạnh', 'ok')
      )
    )
  );

  const formNodes: readonly ChildNodeInput[] = Array.isArray(options.formContent)
    ? options.formContent
    : [options.formContent];

  const right = createEl(
    'section',
    { className: 'auth-form-side' },
    createEl('div', { className: 'auth-form-box' }, ...formNodes)
  );

  return createEl('div', { className: 'auth-fullbleed' }, left, right);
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

/**
 * Nút chỉ hiện trên điện thoại (CSS .mobile-only): bật/tắt .is-open ở khối .mobile-collapsible
 * gần nhất, để hiện các phần tử .mobile-extra vốn bị ẩn trên màn hẹp.
 * Màn nào tự vẽ lại theo chu kỳ thì truyền `open`/`onToggle` để giữ trạng thái qua mỗi lần vẽ.
 */
export function createMobileMoreToggle(
  label: string,
  ariaLabel = label,
  open = false,
  onToggle?: (open: boolean) => void
): HTMLButtonElement {
  const btn = createEl(
    'button',
    {
      className: 'btn btn--sm mobile-only',
      attrs: { type: 'button', 'aria-expanded': String(open), 'aria-label': ariaLabel },
      on: {
        click: () => {
          const box = btn.closest('.mobile-collapsible');
          const next = box?.classList.toggle('is-open') ?? false;
          btn.setAttribute('aria-expanded', String(next));
          onToggle?.(next);
        }
      }
    },
    label
  ) as HTMLButtonElement;
  return btn;
}
