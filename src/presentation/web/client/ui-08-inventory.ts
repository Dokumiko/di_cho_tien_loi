/**
 * Tủ lạnh (#/inventory, ui-08) và Dọn tủ (#/inventory/clean), luồng L5, L6 — mockup-v4 inventory.html,
 * fridge-add.html, clean.html.
 * - Tủ lạnh: ô tìm (gõ không dấu được), chip chỗ cất cuộn ngang, gom theo độ tươi (Đã quá hạn /
 *   Hôm nay – ngày mai / Trong tuần / Còn lâu), dải tóm tắt kèm link Dọn tủ, nút chính "Thêm đồ".
 *   Chạm món mở bảng chi tiết (≥ 1024px là khung phải): Dùng (xem trước FEFO), Bỏ (lý do 6c), ⋯.
 * - Dọn tủ: 3 nhóm, mỗi món "Dùng hết" / "Bỏ", "Bỏ tất cả đồ quá hạn" (một lần gọi discards, có xác nhận),
 *   nút chính "Nấu gì để dùng hết mấy món này?" (A4) mở màn gợi ý kèm các món ưu tiên.
 * Chỉ đọc đồ còn trong tủ (VALID, EXPIRING, EXPIRED). DOM dựng bằng createEl/textContent (CSP 'self').
 */

import {
  generateIdempotencyKey,
  type ApiClient,
  type CatalogOptionDto,
  type LotStateDto,
  type LotViewDto,
  type ManualLotCommandDto
} from './api-client.js';
import { createSkeletonPlaceholder, unitSymbol } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { daysUntil, vnBusinessDate } from './home-today.js';
import { createIcon, createSearchIcon } from './icons.js';
import { ROUTES, buildRouteHash } from './router.js';
import {
  createChoices,
  createErrBox,
  createTextInput,
  showErr,
  validatePositiveDecimalInput
} from './ui-05-lists.js';
import { STOW_LOCATIONS, suggestStowDefaults } from './ui-07-purchase-dialog.js';
import {
  discardReasonPayload,
  formatDdMm,
  fridgeErrorText,
  fridgeFreshText,
  fridgeWriteFailure,
  instantDdMm,
  isLotExpired,
  lockInputs,
  lotQtyText,
  lowerFirst,
  openCorrectionSheet,
  openDiscardSheet,
  openExpirySheet,
  openHistorySheet,
  openUseSheet,
  type FridgeContext
} from './ui-09-stock-change.js';
import {
  createButton,
  createChipRow,
  createDot,
  createList,
  createListRow,
  createMoreButton,
  openSheet,
  type DotTone,
  type SheetHandle
} from './ui-kit.js';
import { createUnitField } from './unit-field.js';

export { lotStateBadgeClass, lotStateLabel } from './ui-09-stock-change.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function validateManualLotDraft(input: {
  readonly foodId: string;
  readonly enteredName: string;
  readonly quantity: string;
  readonly conversionId: string;
  readonly expiryDate: string;
  readonly storageLocation: string;
}): { readonly valid: boolean; readonly fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  if (!input.foodId) {
    fieldErrors.foodId = 'Chọn tên món trong gợi ý.';
  }
  if (!input.enteredName.trim()) {
    fieldErrors.enteredName = 'Nhập tên món.';
  }
  const qtyErr = validatePositiveDecimalInput(input.quantity);
  if (qtyErr) {
    fieldErrors.quantity = qtyErr;
  }
  if (!input.conversionId) {
    fieldErrors.conversionId = 'Chọn đơn vị.';
  }
  if (!ISO_DATE_REGEX.test(input.expiryDate.trim())) {
    fieldErrors.expiryDate = 'Chọn hạn dùng.';
  }
  const loc = input.storageLocation.trim();
  if (!loc || loc.length > 200) {
    fieldErrors.storageLocation = 'Chọn chỗ cất.';
  }
  return { valid: Object.keys(fieldErrors).length === 0, fieldErrors };
}

// ---------------------------------------------------------------------------
// Phần thuần: độ tươi, tìm không dấu, liên kết gợi ý A4
// ---------------------------------------------------------------------------

export type FreshGroup = 'late' | 'soon' | 'week' | 'later';

export const FRESH_GROUPS: readonly { readonly group: FreshGroup; readonly label: string; readonly tone: DotTone }[] = [
  { group: 'late', label: 'Đã quá hạn', tone: 'late' },
  { group: 'soon', label: 'Hôm nay – ngày mai', tone: 'soon' },
  { group: 'week', label: 'Trong tuần', tone: 'week' },
  { group: 'later', label: 'Còn lâu', tone: 'later' }
];

/** Quá hạn (< 0 ngày) / hôm nay–mai (0–1) / trong tuần (2–7) / còn lâu (> 7). */
export function freshGroupOf(today: string, expiryDate: string): FreshGroup {
  const d = daysUntil(today, expiryDate);
  if (d < 0) return 'late';
  if (d <= 1) return 'soon';
  if (d <= 7) return 'week';
  return 'later';
}

/** Chữ thường, bỏ dấu tiếng Việt (đ → d), gộp khoảng trắng: "Đậu PHỤ" → "dau phu". */
export function foldVi(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesFridgeQuery(lot: Pick<LotViewDto, 'enteredName'>, query: string, categoryLabel: string): boolean {
  const q = foldVi(query);
  return !q || foldVi(lot.enteredName).includes(q) || foldVi(categoryLabel).includes(q);
}

/** A4: mở màn gợi ý ưu tiên các món đang cần dùng (màn gợi ý đọc tham số này). */
export function buildCleanSuggestHash(foodIds: readonly string[]): string {
  return buildRouteHash('ui-14', {
    preferFoodIds: foodIds.length > 0 ? foodIds.join(',') : undefined,
    prioritizeExpiry: '1'
  });
}

// ---------------------------------------------------------------------------
// Tải dữ liệu
// ---------------------------------------------------------------------------

const ACTIVE_STATES: readonly LotStateDto[] = ['EXPIRED', 'EXPIRING', 'VALID'];
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

export interface ActiveLots {
  readonly lots: LotViewDto[];
  /** Tủ quá lớn, chưa tải hết (mỗi trạng thái tối đa MAX_PAGES trang). */
  readonly truncated: boolean;
}

/** Một trạng thái: lật trang tới khi đủ `total` hoặc chạm MAX_PAGES. */
async function loadState(api: ApiClient, scopeId: string, state: LotStateDto): Promise<ActiveLots> {
  const lots: LotViewDto[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const res = await api.listLots(scopeId, { state, page, pageSize: PAGE_SIZE });
    lots.push(...res.items);
    if (res.items.length === 0 || lots.length >= res.total) return { lots, truncated: false };
  }
  return { lots, truncated: true };
}

/**
 * Đồ còn trong tủ: I01 chỉ lọc được một trạng thái, nên gọi song song cho từng trạng thái còn hàng
 * (không tải phần đã dùng hết / đã bỏ), mỗi trạng thái tự lật trang; gộp rồi xếp theo hạn.
 */
export async function loadActiveLots(api: ApiClient, scopeId: string): Promise<ActiveLots> {
  const parts = await Promise.all(ACTIVE_STATES.map((state) => loadState(api, scopeId, state)));
  // Món đổi trạng thái giữa các lần gọi có thể về hai lần: giữ bản đầu theo lotId.
  const byId = new Map<string, LotViewDto>();
  for (const l of parts.flatMap((p) => p.lots)) if (!byId.has(l.lotId)) byId.set(l.lotId, l);
  return {
    lots: [...byId.values()]
      .sort((x, y) => x.expiryDate.localeCompare(y.expiryDate) || x.createdAt.localeCompare(y.createdAt)),
    truncated: parts.some((p) => p.truncated)
  };
}

interface Catalog {
  /** Có loại danh mục tải không được (đơn vị, nhóm, tên món): màn báo cho người dùng. */
  readonly failed: boolean;
  readonly units: ReadonlyMap<string, string>;
  readonly categories: ReadonlyMap<string, string>;
  readonly conversions: readonly CatalogOptionDto[];
  readonly foods: readonly CatalogOptionDto[];
}

const EMPTY_CATALOG: Catalog = { failed: false, units: new Map(), categories: new Map(), conversions: [], foods: [] };

function unitNames(conversions: readonly CatalogOptionDto[]): Map<string, string> {
  return new Map(conversions.map((c) => [c.id, unitSymbol(c.label)]));
}

async function loadCatalog(api: ApiClient, scopeId: string): Promise<Catalog> {
  let failed = false;
  const options = (kind: 'CONVERSION' | 'CATEGORY' | 'FOOD'): Promise<readonly CatalogOptionDto[]> =>
    api
      .lookupActiveOptions({ kind, pageSize: PAGE_SIZE, ...(kind === 'CONVERSION' ? { scopeId } : {}) })
      .then((p) => p.items)
      .catch(() => {
        failed = true;
        return [];
      });
  const [conversions, categories, foods] = await Promise.all([options('CONVERSION'), options('CATEGORY'), options('FOOD')]);
  return {
    failed,
    units: unitNames(conversions),
    categories: new Map(categories.map((c) => [c.id, c.label])),
    conversions,
    foods
  };
}

// ---------------------------------------------------------------------------
// Khung chung của hai màn: dữ liệu, báo "Đã …", tải lại sau mỗi thao tác
// ---------------------------------------------------------------------------

export interface FridgeScreenOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  /** Ngày nghiệp vụ hôm nay (YYYY-MM-DD); bỏ trống thì lấy theo giờ Việt Nam. */
  readonly today?: string;
  /** Câu báo khi vào màn (vd "Đã cất 5 món vào tủ." sau Cất vào tủ). */
  readonly initialFlash?: string | null;
  /** Tài khoản đang đăng nhập: khoá chỗ lưu yêu cầu Thêm đồ bị mất phản hồi. */
  readonly accountId?: string | null;
  /** Nơi lưu yêu cầu chờ gửi lại; bỏ trống thì dùng localStorage. */
  readonly storage?: PendingStorage | null;
}

export type PendingStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Yêu cầu Thêm đồ mất phản hồi (BR-03): gửi lại đúng nội dung và khoá này, kể cả sau khi tải lại trang. */
export interface PendingAdd {
  readonly key: string;
  readonly draft: ManualLotCommandDto;
}

export function pendingAddStorageKey(accountId: string | null | undefined, scopeId: string): string {
  return `${PENDING_ADD_PREFIX}${accountId ?? '-'}:${scopeId}`;
}

const PENDING_ADD_PREFIX = 'dctl:fridge-add-pending:';

/** Xoá mọi yêu cầu Thêm đồ đang chờ (chứa tên món) khi đăng xuất / hết phiên. */
export function clearPendingAdds(storage: Pick<Storage, 'length' | 'key' | 'removeItem'> | null): void {
  try {
    if (!storage) return;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key?.startsWith(PENDING_ADD_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Bị chặn truy cập: không có gì để xoá.
  }
}

function browserStorage(): PendingStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function readPendingAdd(storage: PendingStorage | null, key: string): PendingAdd | null {
  try {
    const raw: unknown = JSON.parse(storage?.getItem(key) ?? 'null');
    if (!raw || typeof raw !== 'object') return null;
    const { key: k, draft } = raw as { key?: unknown; draft?: Record<string, unknown> };
    if (typeof k !== 'string' || !draft || typeof draft !== 'object') return null;
    const fields = ['foodId', 'enteredName', 'quantity', 'conversionId', 'expiryDate', 'storageLocation'] as const;
    if (!fields.every((f) => typeof draft[f] === 'string')) return null;
    return { key: k, draft: draft as unknown as ManualLotCommandDto };
  } catch {
    return null;
  }
}

function writePendingAdd(storage: PendingStorage | null, key: string, value: PendingAdd | null): void {
  try {
    if (value) storage?.setItem(key, JSON.stringify(value));
    else storage?.removeItem(key);
  } catch {
    // Hết chỗ hoặc bị chặn: chỉ còn giữ trong bảng đang mở.
  }
}

interface FridgeData {
  /** Tính lại theo giờ Việt Nam mỗi lần tải (màn để mở qua nửa đêm vẫn đúng ngày). */
  today: string;
  lots: LotViewDto[];
  truncated: boolean;
  catalog: Catalog;
  status: 'loading' | 'ready' | 'error';
  readonly ctx: () => FridgeContext;
  readonly flashSlot: HTMLElement;
  /** Ghi chú khi dữ liệu thiếu: tủ quá lớn chưa hiện hết, danh mục tải không được. */
  readonly notesSlot: HTMLElement;
  readonly storage: PendingStorage | null;
  readonly pendingAddKey: string;
  flash(message: string): void;
  reload(): Promise<void>;
  dispose(): void;
}

function startFridgeData(options: FridgeScreenOptions, render: () => void, onFirstLoad?: () => void): FridgeData {
  const { api, scopeId } = options;
  let disposed = false;
  let seq = 0;
  const flashSlot = createEl('div', { className: 'flash-slot' });
  const notesSlot = createEl('div', { className: 'flash-slot' });
  const renderNotes = (): void => {
    clearChildren(notesSlot);
    const notes = [
      data.truncated ? `Chưa hiện hết: tủ quá nhiều món, app chỉ hiện ${MAX_PAGES * PAGE_SIZE} món đầu của mỗi nhóm hạn.` : '',
      data.catalog.failed ? 'Chưa tải được tên đơn vị và loại đồ. Số lượng vẫn đúng; tải lại trang để xem đủ.' : ''
    ].filter(Boolean);
    for (const note of notes) notesSlot.appendChild(createEl('p', { className: 'hint', attrs: { role: 'status' } }, note));
  };

  const data: FridgeData = {
    today: options.today ?? vnBusinessDate(new Date()),
    lots: [],
    truncated: false,
    catalog: EMPTY_CATALOG,
    status: 'loading',
    ctx: () => ({
      api,
      scopeId,
      today: data.today,
      unitOf: (id) => data.catalog.units.get(id) ?? ''
    }),
    flashSlot,
    notesSlot,
    storage: options.storage === undefined ? browserStorage() : options.storage,
    pendingAddKey: pendingAddStorageKey(options.accountId, scopeId),
    flash(message) {
      clearChildren(flashSlot);
      flashSlot.appendChild(createEl('div', { className: 'flash', attrs: { role: 'status' } }, createEl('p', {}, message)));
    },
    async reload() {
      const mine = ++seq;
      try {
        const loaded = await loadActiveLots(api, scopeId);
        if (disposed || mine !== seq) return;
        data.today = options.today ?? vnBusinessDate(new Date());
        data.lots = loaded.lots;
        data.truncated = loaded.truncated;
        data.status = 'ready';
      } catch {
        if (disposed || mine !== seq) return;
        data.status = 'error';
      }
      renderNotes();
      render();
    },
    dispose() {
      disposed = true;
    }
  };

  if (options.initialFlash) data.flash(options.initialFlash);
  void (async () => {
    const catalogPromise = loadCatalog(api, scopeId);
    await data.reload();
    data.catalog = await catalogPromise;
    if (disposed) return;
    renderNotes();
    render();
    onFirstLoad?.();
  })();
  return data;
}

function groupHeading(label: string, tone: DotTone, count: number): HTMLElement {
  return createEl(
    'h2',
    { className: 'group-h' },
    createDot(tone),
    label,
    ' ',
    createEl('span', { className: 'count' }, `(${count})`)
  );
}

function freshClass(today: string, expiryDate: string): string {
  const d = daysUntil(today, expiryDate);
  return d < 0 ? 'fresh--late' : d <= 1 ? 'fresh--soon' : '';
}

function loadErrorBox(retry: () => void): HTMLElement {
  return createEl(
    'div',
    { className: 'stack-md' },
    createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, 'Chưa tải được đồ trong tủ. Kiểm tra mạng rồi thử lại.'),
    createButton('Thử lại', { kind: 'secondary', onClick: retry })
  );
}

// ---------------------------------------------------------------------------
// Tủ lạnh (#/inventory)
// ---------------------------------------------------------------------------

export interface Ui08InventoryOptions extends FridgeScreenOptions {
  /** Mở sẵn chi tiết món này (liên kết #/inventory?lotId=… từ Hôm nay, Thông báo). */
  readonly initialLotId?: string | null;
}

export function mountUi08Inventory(options: Ui08InventoryOptions): () => void {
  const { container, api, scopeId } = options;
  let query = '';
  let place = '';

  const summarySlot = createEl('div', { className: 'flash-slot' });
  const chipsSlot = createEl('div', {});
  const listSlot = createEl('div', { className: 'fridge__groups' });

  const render = (): void => {
    renderSummary();
    renderChips();
    renderList();
  };
  const data = startFridgeData(options, render, () => {
    if (options.initialLotId) void openInitialLot(options.initialLotId);
  });
  const after = (message: string): void => {
    data.flash(message);
    void data.reload();
  };

  const categoryOf = (lot: LotViewDto): string => data.catalog.categories.get(lot.categoryId) ?? '';

  const renderSummary = (): void => {
    clearChildren(summarySlot);
    const late = data.lots.filter((l) => freshGroupOf(data.today, l.expiryDate) === 'late').length;
    const soon = data.lots.filter((l) => freshGroupOf(data.today, l.expiryDate) === 'soon').length;
    if (late + soon === 0) return;
    const parts: (Node | string)[] = [];
    if (late > 0) parts.push(createEl('b', {}, `${late} món đã quá hạn`));
    if (soon > 0) {
      const text = `${soon} món hết hạn hôm nay hoặc mai`;
      parts.push(late > 0 ? `, ${text}` : createEl('b', {}, text));
    }
    summarySlot.appendChild(
      createEl(
        'div',
        { className: 'callout' },
        createEl('p', {}, ...parts, '.'),
        createEl(
          'a',
          { className: 'sec__link', attrs: { href: ROUTES.clean.hash } },
          'Dọn tủ',
          createIcon('chevron-right', { size: 'md', className: 'chev' })
        )
      )
    );
  };

  const renderChips = (): void => {
    clearChildren(chipsSlot);
    const known = new Set(STOW_LOCATIONS.map((l) => foldVi(l)));
    const extra = [...new Set(data.lots.map((l) => l.storageLocation.trim()))].filter(
      (l) => l && !known.has(foldVi(l))
    );
    const places = ['', ...STOW_LOCATIONS, ...extra];
    chipsSlot.appendChild(
      createChipRow(
        places.map((p) => ({
          label: p || 'Tất cả',
          current: p === place,
          onSelect: () => {
            place = p;
            renderChips();
            renderList();
          }
        })),
        'Lọc theo chỗ cất'
      )
    );
  };

  const renderList = (): void => {
    clearChildren(listSlot);
    if (data.status === 'loading') {
      listSlot.appendChild(createSkeletonPlaceholder('Đang xem trong tủ…', 4));
      return;
    }
    if (data.status === 'error') {
      listSlot.appendChild(loadErrorBox(() => void data.reload()));
      return;
    }
    if (data.lots.length === 0) {
      listSlot.appendChild(
        createEl('p', { className: 'fridge__empty' }, 'Tủ lạnh đang trống. Bấm Thêm đồ, hoặc cất đồ từ danh sách đi chợ.')
      );
      return;
    }
    const visible = data.lots.filter(
      (l) =>
        (!place || foldVi(l.storageLocation) === foldVi(place)) && matchesFridgeQuery(l, query, categoryOf(l))
    );
    if (visible.length === 0) {
      listSlot.appendChild(
        createEl('p', { className: 'fridge__empty' }, 'Không thấy món nào khớp. Thử gõ ít chữ hơn hoặc chọn Tất cả.')
      );
      return;
    }
    for (const g of FRESH_GROUPS) {
      const lots = visible.filter((l) => freshGroupOf(data.today, l.expiryDate) === g.group);
      if (lots.length === 0) continue;
      listSlot.appendChild(
        createEl(
          'section',
          { className: 'sec' },
          groupHeading(g.label, g.tone, lots.length),
          createList(
            lots.map((lot) =>
              createListRow({
                title: lot.enteredName,
                meta: lot.storageLocation,
                value: lotQtyText(data.ctx(), lot),
                valueSub: createEl('span', { className: freshClass(data.today, lot.expiryDate) }, fridgeFreshText(data.today, lot.expiryDate)),
                onClick: () => openDetail(lot)
              })
            )
          )
        )
      );
    }
  };

  const openDetail = (lot: LotViewDto): void => {
    const ctx = data.ctx();
    const expired = isLotExpired(data.today, lot);
    const d = daysUntil(data.today, lot.expiryDate);
    const expiryText = d <= 7 ? `${formatDdMm(lot.expiryDate, data.today)}, ${fridgeFreshText(data.today, lot.expiryDate)}` : formatDdMm(lot.expiryDate, data.today);
    const guide = createEl('p', {}, 'Đang tải…');
    const fact = (label: string, value: string, className = ''): HTMLElement =>
      createEl('div', {}, createEl('dt', {}, label), createEl('dd', { className }, value));

    let handle: SheetHandle | null = null;
    const done = (message: string): void => {
      handle?.close();
      after(message);
    };
    const discardBtn = createButton('Bỏ', {
      kind: expired ? 'primary' : 'secondary',
      block: true,
      onClick: () => openDiscardSheet(ctx, lot, done)
    });
    handle = openSheet({
      title: lot.enteredName,
      variant: 'pane',
      headExtra: createMoreButton(`Thao tác khác cho ${lot.enteredName}`, lot.enteredName, () => [
        { label: 'Sửa hạn dùng', onSelect: () => openExpirySheet(ctx, lot, done) },
        { label: 'Sửa số lượng do nhập sai', onSelect: () => openCorrectionSheet(ctx, lot, done) },
        { label: 'Lịch sử dùng và bỏ', onSelect: () => openHistorySheet(ctx, lot) }
      ]),
      body: [
        createEl(
          'dl',
          { className: 'facts' },
          fact('Còn', lotQtyText(ctx, lot)),
          fact('Hạn dùng', expiryText, freshClass(data.today, lot.expiryDate)),
          fact('Chỗ cất', lot.storageLocation),
          fact('Cất ngày', instantDdMm(lot.createdAt, data.today))
        ),
        expired ? createEl('p', { className: 'hint' }, 'Đồ đã quá hạn nên không ghi dùng được, chỉ bỏ được.') : null,
        createEl(
          'details',
          { className: 'more' },
          createEl('summary', {}, 'Cách bảo quản', createIcon('chevron-down', 'md')),
          guide,
          createEl('p', { className: 'hint' }, 'Chỉ để tham khảo, không tự đổi hạn dùng.')
        )
      ],
      foot: expired
        ? [discardBtn]
        : [createButton('Dùng', { kind: 'primary', block: true, onClick: () => openUseSheet(ctx, lot, done) }), discardBtn]
    });
    api
      .getStorageGuide(scopeId, lot.lotId)
      .then((g) => {
        guide.textContent = g.text ?? 'Chưa có hướng dẫn riêng cho món này.';
      })
      .catch(() => {
        guide.textContent = 'Chưa tải được cách bảo quản.';
      });
  };

  const openInitialLot = async (lotId: string): Promise<void> => {
    const known = data.lots.find((l) => l.lotId === lotId);
    if (known) return openDetail(known);
    try {
      const lot = await api.getLot(scopeId, lotId);
      if (ACTIVE_STATES.includes(lot.state)) openDetail(lot);
      else data.flash('Món này không còn trong tủ.');
    } catch {
      data.flash('Món này không còn trong tủ.');
    }
  };

  const openAdd = (): void => {
    openAddSheet(data, after);
  };

  const search = createEl('input', {
    id: 'fridge-search',
    className: 'input',
    attrs: { type: 'search', placeholder: 'Tìm theo tên hoặc loại', autocomplete: 'off' }
  });
  search.addEventListener('input', () => {
    query = search.value;
    renderList();
  });

  container.appendChild(
    createEl(
      'div',
      { className: 'fridge' },
      createEl(
        'div',
        { className: 'head' },
        createEl(
          'div',
          { className: 'head__row' },
          createEl('h1', {}, 'Tủ lạnh'),
          createButton('Thêm đồ', { kind: 'primary', small: true, onClick: openAdd })
        )
      ),
      data.flashSlot,
      data.notesSlot,
      summarySlot,
      createEl(
        'form',
        { className: 'search', attrs: { role: 'search' }, on: { submit: (e) => e.preventDefault() } },
        createEl('label', { className: 'sr-only', attrs: { for: 'fridge-search' } }, 'Tìm trong tủ'),
        createSearchIcon(),
        search
      ),
      chipsSlot,
      listSlot
    )
  );
  render();

  return () => {
    data.dispose();
  };
}

// ---------------------------------------------------------------------------
// Thêm đồ (đồ mua ngoài danh sách, I04) — mockup fridge-add.html
// ---------------------------------------------------------------------------

function openAddSheet(data: FridgeData, after: (message: string) => void): SheetHandle {
  const { catalog, today } = data;
  const ctx = data.ctx();
  const name = createTextInput('fridge-add-name', '', { list: 'fridge-add-foods', autocomplete: 'off' });
  const qty = createTextInput('fridge-add-qty', '', { inputmode: 'decimal', placeholder: 'Ví dụ: 500' });
  const pending = readPendingAdd(data.storage, data.pendingAddKey);
  const unitField = createUnitField({
    id: 'fridge-add-unit',
    api: ctx.api,
    scopeId: ctx.scopeId,
    units: catalog.conversions,
    value: pending?.draft.conversionId ?? catalog.conversions[0]?.id ?? '',
    onUnitsChanged: (conversions) => {
      data.catalog = { ...data.catalog, conversions, units: unitNames(conversions) };
    }
  });
  const unit = unitField.select;
  const expiry = createEl('input', { id: 'fridge-add-expiry', className: 'input', attrs: { type: 'date', lang: 'vi', min: today } });
  const expiryHint = createEl('p', { className: 'hint' }, 'Xem hạn in trên bao bì.');
  const placeSlot = createEl('div', {});
  const err = createErrBox();
  let place: string = STOW_LOCATIONS[0];
  let expiryTouched = false;
  let key = pending?.key ?? generateIdempotencyKey('manual-lot');
  // Đã gửi mà mất phản hồi: bấm lại chỉ gửi đúng nội dung này với cùng khoá (BR-03).
  let sent: ManualLotCommandDto | null = pending?.draft ?? null;
  let busy = false;

  const renderPlaces = (): void => {
    clearChildren(placeSlot);
    placeSlot.appendChild(
      createChoices('fridge-add-place', 'Cất ở đâu?', STOW_LOCATIONS.map((l) => ({ value: l, label: l })), place, (v) => {
        place = v;
      })
    );
  };

  const findFood = (): CatalogOptionDto | undefined => {
    const typed = foldVi(name.value);
    return typed ? catalog.foods.find((f) => foldVi(f.label) === typed) : undefined;
  };

  name.addEventListener('input', () => {
    const food = findFood();
    if (!food) return;
    const defaults = suggestStowDefaults(catalog.categories.get(food.categoryId ?? '') ?? '', today);
    if (!expiryTouched && defaults.expiryDate) expiry.value = defaults.expiryDate;
    place = defaults.location;
    expiryHint.textContent = defaults.hint ?? 'Xem hạn in trên bao bì.';
    renderPlaces();
  });
  expiry.addEventListener('input', () => {
    expiryTouched = true;
  });

  const readDraft = (): ManualLotCommandDto | string => {
    const food = findFood();
    const draft = {
      foodId: food?.id ?? '',
      enteredName: food?.label ?? name.value.trim(),
      quantity: qty.value.trim(),
      conversionId: unit.value,
      expiryDate: expiry.value.trim(),
      storageLocation: place
    };
    const firstError = Object.values(validateManualLotDraft(draft).fieldErrors)[0];
    if (firstError) return firstError;
    return draft.expiryDate < today ? 'Hạn dùng không được trước hôm nay.' : draft;
  };

  const submit = async (): Promise<void> => {
    if (busy) return;
    const draft = sent ?? readDraft();
    if (typeof draft === 'string') return showErr(err, draft);
    busy = true;
    showErr(err, null);
    try {
      await ctx.api.addLot(ctx.scopeId, draft, key);
      writePendingAdd(data.storage, data.pendingAddKey, null);
      handle.close();
      after(`Đã cất ${lowerFirst(draft.enteredName)} vào ${draft.storageLocation.toLocaleLowerCase('vi')}.`);
    } catch (error) {
      const failure = fridgeWriteFailure(error, 'Chưa cất được món này.');
      if (failure.unsure) {
        sent = draft;
        writePendingAdd(data.storage, data.pendingAddKey, { key, draft });
        lockInputs(form);
      } else {
        sent = null;
        writePendingAdd(data.storage, data.pendingAddKey, null);
        key = generateIdempotencyKey('manual-lot');
      }
      showErr(err, failure.message);
    } finally {
      busy = false;
    }
  };

  /** Bỏ yêu cầu cũ để nhập món khác (người dùng tự xem tủ xem món cũ đã vào chưa). */
  const startOver = (): void => {
    sent = null;
    key = generateIdempotencyKey('manual-lot');
    writePendingAdd(data.storage, data.pendingAddKey, null);
    for (const el of Array.from(form.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))) {
      el.disabled = false;
    }
    resumeNote.remove();
    showErr(err, null);
  };

  if (pending) {
    name.value = pending.draft.enteredName;
    qty.value = pending.draft.quantity;
    expiry.value = pending.draft.expiryDate;
    place = pending.draft.storageLocation;
  }
  renderPlaces();
  const resumeNote = createEl(
    'div',
    { className: 'stack-sm' },
    createEl(
      'p',
      { className: 'hint', attrs: { role: 'status' } },
      `Lần trước cất ${lowerFirst(pending?.draft.enteredName ?? '')} chưa nhận được trả lời. Bấm Cất vào tủ để gửi lại, app không cất hai lần.`
    ),
    createButton('Nhập món khác', { kind: 'text', small: true, onClick: startOver })
  );
  const form = createEl(
    'div',
    { className: 'stack-md' },
    createEl('p', { className: 'hint' }, 'Dùng cho đồ mua ngoài danh sách. Đồ mua theo danh sách thì cất bằng nút Cất vào tủ ở Đi chợ.'),
    createEl(
      'div',
      { className: 'field' },
      createEl('label', { className: 'label', attrs: { for: 'fridge-add-name' } }, 'Tên món'),
      name,
      createEl(
        'datalist',
        { id: 'fridge-add-foods' },
        ...catalog.foods.map((f) => createEl('option', { attrs: { value: f.label } }))
      ),
      createEl('p', { className: 'hint' }, 'Gõ vài chữ rồi chọn trong gợi ý.')
    ),
    createEl(
      'div',
      { className: 'pair' },
      createEl('div', { className: 'field' }, createEl('label', { className: 'label', attrs: { for: 'fridge-add-qty' } }, 'Số lượng'), qty),
      unitField.field
    ),
    unitField.panel,
    createEl(
      'div',
      { className: 'field' },
      createEl('label', { className: 'label', attrs: { for: 'fridge-add-expiry' } }, 'Hạn dùng'),
      expiry,
      expiryHint
    ),
    placeSlot
  );
  const handle = openSheet({
    title: 'Thêm đồ vào tủ',
    body: [...(pending ? [resumeNote] : []), form, err],
    foot: [
      createButton('Cất vào tủ', { kind: 'primary', block: true, onClick: () => void submit() }),
      createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
    ]
  });
  return handle;
}

// ---------------------------------------------------------------------------
// Dọn tủ (#/inventory/clean) — mockup clean.html
// ---------------------------------------------------------------------------

const CLEAN_GROUPS: readonly FreshGroup[] = ['late', 'soon', 'week'];

export function mountCleanFridge(options: FridgeScreenOptions): () => void {
  const { container, api, scopeId, scopeLabel } = options;
  const body = createEl('div', { className: 'fridge__groups' });
  const barSlot = createEl('div', { className: 'actionbar-slot' });
  const pending = new Set<string>();
  // Khoá "Dùng hết" bị mất phản hồi, theo món: bấm lại gửi đúng khoá đó (BR-03).
  const useKeys = new Map<string, string>();

  const render = (): void => {
    renderBody();
    renderBar();
  };
  const data = startFridgeData(options, render);
  const after = (message: string): void => {
    data.flash(message);
    void data.reload();
  };
  const cleanLots = (): LotViewDto[] => data.lots.filter((l) => CLEAN_GROUPS.includes(freshGroupOf(data.today, l.expiryDate)));
  const expiredLots = (): LotViewDto[] => data.lots.filter((l) => freshGroupOf(data.today, l.expiryDate) === 'late');

  const useAll = async (lot: LotViewDto): Promise<void> => {
    if (pending.has(lot.lotId)) return;
    pending.add(lot.lotId);
    const key = useKeys.get(lot.lotId) ?? generateIdempotencyKey('use');
    try {
      await api.confirmUse(
        scopeId,
        {
          allocations: [{ lotId: lot.lotId, expectedLotVersion: lot.version, quantity: lot.quantity }],
          expectedInventoryVersion: null,
          confirmed: true
        },
        key
      );
      useKeys.delete(lot.lotId);
      after(`Đã ghi dùng hết ${lowerFirst(lot.enteredName)}.`);
    } catch (error) {
      const failure = fridgeWriteFailure(error, `Chưa ghi được ${lowerFirst(lot.enteredName)}.`);
      if (failure.unsure) useKeys.set(lot.lotId, key);
      else useKeys.delete(lot.lotId);
      after(
        failure.unsure
          ? `Chưa nhận được trả lời khi ghi dùng hết ${lowerFirst(lot.enteredName)}. Món còn trong danh sách thì bấm Dùng hết lần nữa, app không ghi hai lần.`
          : failure.message
      );
    } finally {
      pending.delete(lot.lotId);
    }
  };

  const confirmDiscardAll = (): void => {
    const lots = expiredLots();
    if (lots.length === 0) return;
    const ctx = data.ctx();
    const err = createErrBox();
    let key = generateIdempotencyKey('discard');
    let busy = false;
    const submit = async (): Promise<void> => {
      if (busy) return;
      const payload = discardReasonPayload('EXPIRED', '');
      if ('error' in payload) return;
      busy = true;
      showErr(err, null);
      try {
        await api.discardLots(
          scopeId,
          {
            allocations: lots.map((l) => ({ lotId: l.lotId, expectedLotVersion: l.version, quantity: l.quantity })),
            reason: payload.reason,
            reasonNote: payload.reasonNote,
            confirmed: true
          },
          key
        );
        handle.close();
        after(`Đã bỏ ${lots.length} món quá hạn: ${lots.map((l) => lowerFirst(l.enteredName)).join(', ')}.`);
      } catch (error) {
        const failure = fridgeWriteFailure(error, 'Chưa bỏ được.');
        if (failure.unsure) {
          showErr(err, failure.message);
        } else {
          key = generateIdempotencyKey('discard');
          showErr(err, `${failure.message} Đóng bảng để xem lại danh sách mới.`);
          void data.reload();
        }
      } finally {
        busy = false;
      }
    };
    const handle = openSheet({
      title: `Bỏ ${lots.length} món đã quá hạn?`,
      body: [
        createList(
          lots.map((l) =>
            createListRow({ title: l.enteredName, meta: fridgeFreshText(data.today, l.expiryDate), value: lotQtyText(ctx, l) })
          ),
          'Các món sẽ bỏ'
        ),
        createEl('p', { className: 'hint' }, 'Lý do ghi là Hết hạn, tính vào thống kê bỏ do hết hạn.'),
        err
      ],
      foot: [
        createButton(`Bỏ ${lots.length} món`, { kind: 'danger', block: true, onClick: () => void submit() }),
        createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
      ]
    });
  };

  const cleanRow = (lot: LotViewDto): HTMLElement => {
    const ctx = data.ctx();
    const expired = isLotExpired(data.today, lot);
    return createEl(
      'li',
      { className: 'crow' },
      createEl(
        'div',
        { className: 'crow__main' },
        createEl('span', { className: 'row__title' }, lot.enteredName),
        createEl(
          'span',
          { className: 'row__meta' },
          `${lotQtyText(ctx, lot)} `,
          createEl('span', { className: freshClass(data.today, lot.expiryDate) }, fridgeFreshText(data.today, lot.expiryDate))
        )
      ),
      createEl(
        'div',
        { className: 'crow__btns' },
        // Đồ đã quá hạn không ghi dùng được (máy chủ chặn), chỉ còn nút Bỏ.
        expired ? null : createButton('Dùng hết', { kind: 'secondary', onClick: () => void useAll(lot) }),
        createButton('Bỏ', { kind: 'secondary', onClick: () => openDiscardSheet(ctx, lot, after) })
      )
    );
  };

  const renderBody = (): void => {
    clearChildren(body);
    if (data.status === 'loading') {
      body.appendChild(createSkeletonPlaceholder('Đang xem đồ cần dọn…', 4));
      return;
    }
    if (data.status === 'error') {
      body.appendChild(loadErrorBox(() => void data.reload()));
      return;
    }
    const lots = cleanLots();
    if (lots.length === 0) {
      body.appendChild(
        createEl('p', { className: 'fridge__empty' }, 'Tủ không có món nào cần dọn. Đồ trong tủ đều còn hạn trên một tuần.')
      );
      return;
    }
    body.appendChild(
      createEl('p', { className: 'hint' }, `${scopeLabel}, ${lots.length} món cần xem. Xử lý từng món, hoặc hỏi nấu gì để dùng hết.`)
    );
    for (const g of FRESH_GROUPS.filter((x) => CLEAN_GROUPS.includes(x.group))) {
      const inGroup = lots.filter((l) => freshGroupOf(data.today, l.expiryDate) === g.group);
      if (inGroup.length === 0) continue;
      body.appendChild(
        createEl(
          'section',
          { className: 'sec' },
          groupHeading(g.label, g.tone, inGroup.length),
          g.group === 'late'
            ? createButton('Bỏ tất cả đồ quá hạn', { kind: 'secondary', block: true, onClick: confirmDiscardAll })
            : null,
          createEl('ul', { className: 'list' }, ...inGroup.map(cleanRow))
        )
      );
    }
  };

  const renderBar = (): void => {
    clearChildren(barSlot);
    const foodIds = [
      ...new Set(
        cleanLots()
          .filter((l) => !isLotExpired(data.today, l))
          .map((l) => l.foodId)
          .filter((id): id is string => id !== null)
      )
    ];
    if (foodIds.length === 0) return;
    barSlot.appendChild(
      createEl(
        'div',
        { className: 'actionbar' },
        createEl(
          'a',
          { className: 'btn btn--primary btn--block', attrs: { href: buildCleanSuggestHash(foodIds) } },
          'Nấu gì để dùng hết mấy món này?'
        )
      )
    );
  };

  container.appendChild(createEl('div', { className: 'fridge' }, data.flashSlot, data.notesSlot, body, barSlot));
  render();

  return () => {
    data.dispose();
  };
}
