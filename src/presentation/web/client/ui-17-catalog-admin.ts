/**
 * UI-17 Dữ liệu nền & Thư viện công thức (TKCT-BT-1.0, UC-14, ST-39, ST-40, C01–C14), giao diện v4
 * (mockup-v4 admin-catalog*.html, T08).
 * - Tab loại dữ liệu một dòng: Thực phẩm, Nhóm thực phẩm, Đơn vị, Quy đổi, Quy tắc ăn uống, Thư viện công thức.
 * - Danh sách dạng dòng phẳng; bấm dòng mở khung chi tiết (≥ 1024px là cột phải) để sửa.
 * - Xem trước tác động (C03 / C10) gắn nhãn "Xem trước — chưa lưu", chỉ tính tác động, không ghi.
 * - Ngừng dùng (C06/C13) cần lý do; Xoá (C07/C14) qua hộp xác nhận. Gặp 409 khi xoá thì báo
 *   "đang được dùng" và để người quản trị tự chọn Ngừng dùng, KHÔNG tự gửi ngầm.
 * - Không hiện lời của máy chủ (AC-12). Mọi chuỗi qua createEl/textContent.
 */

import {
  ApiHttpError,
  type ApiClient,
  type CatalogConversionDetailDto,
  type CatalogCreateInputDto,
  type CatalogDietaryRuleDetailDto,
  type CatalogFoodDetailDto,
  type CatalogPreviewInputDto,
  type CatalogPreviewResultDto,
  type CatalogRecordDetailDto,
  type CatalogStatusDto,
  type CatalogTypeSlugDto,
  type CatalogUnitDetailDto,
  type CatalogUpdateInputDto,
  type DietaryRuleKindDto,
  type FoodRuleAssessmentDto,
  type FoodRuleAssessmentInputDto,
  type RecipeDraftCommandDto,
  type RecipeLibraryDetailDto,
  type RecipeLibraryPreviewResultDto,
  type RecipeLibrarySummaryDto
} from './api-client.js';
import {
  adminErrorText,
  adminField,
  createAdminPage,
  createAdminTable,
  createAdminTabs,
  createAdminTools,
  createEmptyRow,
  createFacts,
  createStatusCell,
  openReasonDialog,
  showAdminFlash,
  type AdminRow
} from './admin-kit.js';
import { createPaginationBar, createSkeletonPlaceholder } from './components.js';
import { clearChildren, createEl, openConfirmDialog, type ModalDialogHandle } from './dom-safe.js';
import { createButton } from './ui-kit.js';

export type Ui17Tab = CatalogTypeSlugDto | 'library';

export const UI17_TABS: readonly { readonly id: Ui17Tab; readonly label: string }[] = [
  { id: 'food', label: 'Thực phẩm' },
  { id: 'category', label: 'Nhóm thực phẩm' },
  { id: 'unit', label: 'Đơn vị' },
  { id: 'conversion', label: 'Quy đổi' },
  { id: 'dietary-rule', label: 'Quy tắc ăn uống' },
  { id: 'library', label: 'Thư viện công thức' }
];

/** Tên một mục của từng tab, dùng cho nút "Thêm …". */
const TAB_NOUN: Readonly<Record<Ui17Tab, string>> = {
  food: 'thực phẩm',
  category: 'nhóm thực phẩm',
  unit: 'đơn vị',
  conversion: 'quy đổi',
  'dietary-rule': 'quy tắc',
  library: 'công thức'
};

const DECIMAL_RE = /^\d+(?:\.\d{1,12})?$/;

export const DIETARY_RULE_KIND_OPTIONS: readonly {
  readonly value: DietaryRuleKindDto;
  readonly label: string;
}[] = [
  { value: 'ALLERGEN', label: 'Dị ứng' },
  { value: 'DIET', label: 'Chế độ ăn' },
  { value: 'TASTE', label: 'Khẩu vị' }
];

export const FOOD_RULE_ASSESSMENT_OPTIONS: readonly {
  readonly value: FoodRuleAssessmentDto;
  readonly label: string;
}[] = [
  { value: 'CONTAINS', label: 'Có chứa' },
  { value: 'COMPATIBLE', label: 'Phù hợp' },
  { value: 'INCOMPATIBLE', label: 'Không phù hợp' }
];

const VALID_RULE_KINDS = new Set<DietaryRuleKindDto>(['ALLERGEN', 'DIET', 'TASTE']);

/** Loại đơn vị hiển thị; mã đại lượng (MASS, VOLUME, COUNT_*) không hiện ra màn. */
const DIMENSION_OPTIONS: readonly { readonly value: 'MASS' | 'VOLUME' | 'COUNT'; readonly label: string }[] = [
  { value: 'MASS', label: 'Khối lượng' },
  { value: 'VOLUME', label: 'Thể tích' },
  { value: 'COUNT', label: 'Đếm (cái, quả, bó…)' }
];

export function dimensionLabel(dimensionCode: string): string {
  if (dimensionCode === 'MASS') return 'Khối lượng';
  if (dimensionCode === 'VOLUME') return 'Thể tích';
  return 'Đếm';
}

/**
 * Mã đại lượng gửi máy chủ cho đơn vị đếm: giữ mã cũ nếu đã là COUNT_*, không thì COUNT_ + mã đơn vị
 * bỏ dấu viết hoa (bó → COUNT_BO).
 */
export function countDimensionCode(unitCode: string, previous: string | null): string {
  if (previous && previous.startsWith('COUNT_')) return previous;
  const norm = unitCode
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'D')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return norm ? `COUNT_${norm}` : 'COUNT_PIECE';
}

export function validateDietaryRuleDraft(input: {
  readonly code: string;
  readonly name: string;
  readonly ruleKind: DietaryRuleKindDto;
  readonly allergenFoodId: string;
  readonly allergenCategoryId: string;
}): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  if (!input.code.trim()) {
    errors.code = 'Nhập mã quy tắc.';
  }
  if (!input.name.trim()) {
    errors.name = 'Nhập tên quy tắc.';
  }
  if (!VALID_RULE_KINDS.has(input.ruleKind)) {
    errors.ruleKind = 'Chọn loại quy tắc: dị ứng, chế độ ăn hoặc khẩu vị.';
  }
  const hasFood = input.allergenFoodId.trim().length > 0;
  const hasCategory = input.allergenCategoryId.trim().length > 0;
  if (input.ruleKind === 'ALLERGEN' && hasFood && hasCategory) {
    errors.allergenCategoryId = 'Chỉ chọn một: thực phẩm gây dị ứng hoặc nhóm thực phẩm gây dị ứng.';
  }
  if (input.ruleKind !== 'ALLERGEN' && (hasFood || hasCategory)) {
    errors.allergenFoodId = 'Chỉ quy tắc dị ứng mới gắn thực phẩm hoặc nhóm gây dị ứng.';
  }
  return errors;
}

export function buildFlatCatalogPreviewInput(
  payload: CatalogCreateInputDto,
  record: Pick<CatalogRecordDetailDto, 'ref' | 'version'> | null
): CatalogPreviewInputDto {
  if (!record) {
    return payload;
  }
  return {
    ...payload,
    targetId: record.ref.id,
    expectedVersion: record.version
  };
}

export function catalogStatusLabel(status: CatalogStatusDto): string {
  return status === 'ACTIVE' ? 'Đang sử dụng' : 'Đã ngừng';
}

export function validatePositiveDecimalInput(raw: string, fieldLabel: string): string | null {
  const trimmed = raw.trim();
  if (!DECIMAL_RE.test(trimmed) || Number(trimmed) <= 0) {
    return `${fieldLabel} phải là số dương (tối đa 12 chữ số lẻ).`;
  }
  return null;
}

export function validateConversionDraft(input: {
  readonly fromUnitId: string;
  readonly toUnitId: string;
  readonly factor: string;
}): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  if (!input.fromUnitId.trim()) {
    errors.fromUnitId = 'Chọn đơn vị cần quy đổi.';
  }
  if (!input.toUnitId.trim()) {
    errors.toUnitId = 'Chọn đơn vị chuẩn.';
  }
  if (
    input.fromUnitId.trim() &&
    input.toUnitId.trim() &&
    input.fromUnitId.trim() === input.toUnitId.trim() &&
    Number(input.factor.trim()) !== 1
  ) {
    errors.factor = 'Quy đổi một đơn vị sang chính nó thì hệ số phải bằng 1.';
  }
  const factorErr = validatePositiveDecimalInput(input.factor, 'Hệ số quy đổi');
  if (factorErr) {
    errors.factor = factorErr;
  }
  return errors;
}

export function validateLibraryRecipeDraft(
  draft: RecipeDraftCommandDto
): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  if (draft.title.trim().length === 0) {
    errors.title = 'Nhập tên công thức.';
  }
  const servingsErr = validatePositiveDecimalInput(draft.baseServings, 'Khẩu phần gốc');
  if (servingsErr) {
    errors.baseServings = servingsErr;
  }
  if (draft.ingredients.length === 0) {
    errors.ingredients = 'Công thức cần ít nhất 1 nguyên liệu.';
  } else {
    draft.ingredients.forEach((ing, idx) => {
      if (!ing.foodId.trim()) {
        errors[`ingredients[${idx}].foodId`] = `Chọn thực phẩm ở nguyên liệu ${idx + 1}.`;
      }
      if (!ing.conversionId.trim()) {
        errors[`ingredients[${idx}].conversionId`] = `Chọn đơn vị ở nguyên liệu ${idx + 1}.`;
      }
      const qErr = validatePositiveDecimalInput(ing.quantity, `Lượng ở nguyên liệu ${idx + 1}`);
      if (qErr) {
        errors[`ingredients[${idx}].quantity`] = qErr;
      }
    });
  }
  if (draft.steps.length === 0) {
    errors.steps = 'Công thức cần ít nhất 1 bước làm.';
  } else {
    draft.steps.forEach((step, idx) => {
      if (step.instruction.trim().length === 0) {
        errors[`steps[${idx}].instruction`] = `Bước ${idx + 1} chưa có nội dung.`;
      }
    });
  }
  return errors;
}

/** Câu báo hiện trong khung chi tiết vừa vẽ lại (sau 409 khung cũ đã bị gỡ). */
interface DetailNotice {
  readonly kind: 'error' | 'warn';
  readonly text: string;
}

function isConflict(error: unknown): boolean {
  return error instanceof ApiHttpError && error.status === 409;
}

/** 409 vì mục còn nơi dùng (máy chủ trả mã REFERENCED); 409 khác là xung đột phiên bản. */
function isReferenced(error: unknown): boolean {
  return isConflict(error) && (error as ApiHttpError).code === 'REFERENCED';
}

function conflictNotice(error: unknown, fallback: string): DetailNotice {
  return { kind: 'warn', text: adminErrorText(error, fallback) ?? fallback };
}

/**
 * Lời nhắc trong bản xem trước, dựng ở máy khách theo loại (AC-12: không hiện câu của máy chủ).
 */
export function catalogPreviewNotes(
  slug: CatalogTypeSlugDto,
  storageGuide: string,
  safetyReviewed: boolean
): string[] {
  const notes: string[] = [];
  if ((slug === 'food' || slug === 'category') && storageGuide.trim()) {
    notes.push('Cách bảo quản chỉ để tham khảo, không tự đổi hạn dùng của đồ đã có trong tủ lạnh.');
  }
  if (slug === 'food' && !safetyReviewed) {
    notes.push('Thực phẩm này chưa được đánh dấu đã kiểm tra an toàn dị ứng.');
  }
  return notes;
}

export interface Ui17MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
}

export function mountUi17CatalogAdmin(options: Ui17MountOptions): () => void {
  const { container, api } = options;
  let disposed = false;
  let activeModal: ModalDialogHandle | null = null;
  let closeConfirm: (() => void) | null = null;

  let activeTab: Ui17Tab = 'food';
  let searchQuery = '';
  let statusFilter: '' | CatalogStatusDto = '';
  let currentPage = 1;
  let pageSize = 20;
  let totalItems = 0;

  let catalogItems: readonly CatalogRecordDetailDto[] = [];
  let selectedCatalog: CatalogRecordDetailDto | null = null;
  let catalogPreview: CatalogPreviewResultDto | null = null;

  let recipeItems: readonly RecipeLibrarySummaryDto[] = [];
  let selectedRecipe: RecipeLibraryDetailDto | null = null;
  let recipePreview: RecipeLibraryPreviewResultDto | null = null;

  // Danh mục tham chiếu cho các ô chọn (chọn theo tên, không gõ mã) (F1-05)
  let refCategories: readonly CatalogRecordDetailDto[] = [];
  let refUnits: readonly CatalogRecordDetailDto[] = [];
  let refFoods: readonly CatalogRecordDetailDto[] = [];
  let refConversions: readonly CatalogRecordDetailDto[] = [];
  let refDietaryRules: readonly CatalogRecordDetailDto[] = [];
  let referenceSyncListeners: Array<() => void> = [];

  const addBtn = createButton('', { kind: 'secondary', icon: 'plus', onClick: () => openCreate() });
  const addLabel = createEl('span', {}, '');
  addBtn.appendChild(addLabel);

  const page = createAdminPage({
    title: 'Dữ liệu nền',
    action: addBtn,
    emptyDetail: 'Chọn một dòng để sửa.'
  });
  clearChildren(container);
  container.appendChild(page.root);

  async function loadReferenceOptions(): Promise<void> {
    const [cats, units, foods, convs, rules] = await Promise.all([
      api.listAdminCatalog('category', { page: 1, pageSize: 100 }).catch(() => null),
      api.listAdminCatalog('unit', { page: 1, pageSize: 100 }).catch(() => null),
      api.listAdminCatalog('food', { page: 1, pageSize: 100 }).catch(() => null),
      api.listAdminCatalog('conversion', { page: 1, pageSize: 100 }).catch(() => null),
      api.listAdminCatalog('dietary-rule', { page: 1, pageSize: 100 }).catch(() => null)
    ]);
    if (disposed) return;
    if (cats) refCategories = cats.items;
    if (units) refUnits = units.items;
    if (foods) refFoods = foods.items;
    if (convs) refConversions = convs.items;
    if (rules) refDietaryRules = rules.items;
    for (const listener of [...referenceSyncListeners]) {
      listener();
    }
    // Tên nhóm / đơn vị trong bảng lấy từ danh mục tham chiếu.
    if (activeTab === 'food' || activeTab === 'conversion') renderList();
  }

  function formatCatalogOptionLabel(rec: CatalogRecordDetailDto): string {
    const suffix = rec.status === 'INACTIVE' ? ' · đã ngừng' : '';
    if (rec.code && rec.code !== rec.name) {
      return `${rec.name} (${rec.code})${suffix}`;
    }
    return `${rec.name}${suffix}`;
  }

  function populateCatalogRefSelect(
    sel: HTMLSelectElement,
    records: readonly CatalogRecordDetailDto[],
    currentValue: string,
    emptyLabel: string
  ): void {
    clearChildren(sel);
    sel.appendChild(
      createEl('option', { attrs: { value: '', selected: currentValue === '' ? true : undefined } }, emptyLabel)
    );
    let hasMatched = currentValue === '';
    for (const rec of records) {
      const isSelected = rec.ref.id === currentValue;
      if (isSelected) hasMatched = true;
      sel.appendChild(
        createEl(
          'option',
          { attrs: { value: rec.ref.id, selected: isSelected ? true : undefined } },
          formatCatalogOptionLabel(rec)
        )
      );
    }
    if (!hasMatched && currentValue) {
      sel.appendChild(createEl('option', { attrs: { value: currentValue, selected: true } }, 'Mục đang chọn'));
    }
    sel.value = currentValue;
  }

  function createCatalogRefSelect(params: {
    readonly id?: string;
    readonly ariaLabel?: string;
    readonly getRecords: () => readonly CatalogRecordDetailDto[];
    readonly currentValue: string;
    readonly emptyLabel: string;
    readonly onChange?: (val: string) => void;
  }): HTMLSelectElement {
    const sel = createEl('select', {
      id: params.id,
      className: 'input',
      attrs: params.ariaLabel ? { 'aria-label': params.ariaLabel } : undefined,
      on: params.onChange
        ? { change: (e) => params.onChange!((e.target as HTMLSelectElement).value) }
        : undefined
    });
    populateCatalogRefSelect(sel, params.getRecords(), params.currentValue, params.emptyLabel);
    referenceSyncListeners.push(() => {
      populateCatalogRefSelect(sel, params.getRecords(), sel.value, params.emptyLabel);
    });
    return sel;
  }

  function closeOverlays(): void {
    activeModal?.close(false);
    activeModal = null;
    closeConfirm?.();
    closeConfirm = null;
  }

  function nameOf(records: readonly CatalogRecordDetailDto[], id: string): string {
    return records.find((r) => r.ref.id === id)?.name ?? '';
  }

  function conversionTitle(item: CatalogRecordDetailDto): string {
    if (!('factor' in item)) return item.name;
    const conv = item as CatalogConversionDetailDto;
    const from = nameOf(refUnits, conv.fromUnitId);
    const to = nameOf(refUnits, conv.toUnitId);
    return from && to ? `1 ${from} = ${conv.factor} ${to}` : item.name;
  }

  function recordTitle(item: CatalogRecordDetailDto): string {
    return item.ref.type === 'CONVERSION' ? conversionTitle(item) : item.name;
  }

  function statusCell(status: CatalogStatusDto): HTMLElement {
    return createStatusCell(status === 'ACTIVE' ? 'ok' : 'later', catalogStatusLabel(status));
  }

  // ---------------------------------------------------------------------------
  // Tab, công cụ, danh sách
  // ---------------------------------------------------------------------------

  function renderTabs(): void {
    clearChildren(page.tabs);
    page.tabs.appendChild(
      createAdminTabs(UI17_TABS, activeTab, 'Loại dữ liệu', (id) => {
        if (id === activeTab) return;
        activeTab = id;
        currentPage = 1;
        selectedCatalog = null;
        selectedRecipe = null;
        catalogPreview = null;
        recipePreview = null;
        clearChildren(page.flash);
        page.detail.close();
        renderTabs();
        renderTools();
        void loadList(1);
      })
    );
    addLabel.textContent = `Thêm ${TAB_NOUN[activeTab]}`;
  }

  function renderTools(): void {
    clearChildren(page.tools);
    page.tools.appendChild(
      createAdminTools({
        search: {
          id: 'ui17-search-q',
          placeholder: activeTab === 'library' ? 'Tìm công thức' : `Tìm ${TAB_NOUN[activeTab]}`,
          value: searchQuery
        },
        filters: [
          {
            id: 'ui17-filter-status',
            label: 'Lọc',
            value: statusFilter,
            options: [
              { value: '', label: 'Mọi trạng thái' },
              { value: 'ACTIVE', label: 'Đang sử dụng' },
              { value: 'INACTIVE', label: 'Đã ngừng' }
            ]
          }
        ],
        onApply: ({ q, filters }) => {
          searchQuery = q;
          statusFilter = (filters[0] ?? '') as '' | CatalogStatusDto;
          void loadList(1);
        }
      })
    );
  }

  async function loadList(nextPage = currentPage): Promise<void> {
    currentPage = nextPage;
    clearChildren(page.list);
    page.list.appendChild(createSkeletonPlaceholder('Đang tải…', 4));
    try {
      const query = {
        q: searchQuery || undefined,
        status: statusFilter || undefined,
        page: currentPage,
        pageSize: 20
      };
      if (activeTab === 'library') {
        const res = await api.listAdminRecipes(query);
        if (disposed || activeTab !== 'library') return;
        recipeItems = res.items;
        currentPage = res.page;
        pageSize = res.pageSize;
        totalItems = res.total;
      } else {
        const slug = activeTab;
        const res = await api.listAdminCatalog(slug, query);
        if (disposed || activeTab !== slug) return;
        catalogItems = res.items;
        currentPage = res.page;
        pageSize = res.pageSize;
        totalItems = res.total;
      }
      renderList();
    } catch (error) {
      if (disposed) return;
      clearChildren(page.list);
      const text = adminErrorText(error, 'Chưa tải được danh sách.');
      if (text) showAdminFlash(page.flash, 'error', text);
    }
  }

  function renderList(): void {
    clearChildren(page.list);
    const rows: AdminRow[] =
      activeTab === 'library' ? recipeItems.map(recipeRow) : catalogItems.map(catalogRow);
    if (rows.length === 0) {
      page.list.appendChild(
        createEmptyRow(searchQuery || statusFilter ? 'Không có mục nào khớp.' : 'Chưa có mục nào.')
      );
      return;
    }
    page.list.appendChild(
      createAdminTable({
        caption: `Danh sách ${UI17_TABS.find((t) => t.id === activeTab)?.label.toLowerCase() ?? ''}`,
        columns: columnsFor(activeTab),
        rows
      })
    );
    const pager = createPaginationBar({
      page: currentPage,
      pageSize,
      total: totalItems,
      onPageChange: (next) => void loadList(next)
    });
    if (pager) page.list.appendChild(pager);
  }

  function columnsFor(tab: Ui17Tab): { label: string; minor?: boolean }[] {
    switch (tab) {
      case 'food':
        return [{ label: 'Tên' }, { label: 'Nhóm' }, { label: 'Bảo quản', minor: true }, { label: 'Trạng thái', minor: true }];
      case 'category':
        return [{ label: 'Tên' }, { label: 'Bảo quản', minor: true }, { label: 'Trạng thái' }];
      case 'unit':
        return [{ label: 'Tên' }, { label: 'Loại' }, { label: 'Trạng thái', minor: true }];
      case 'conversion':
        return [{ label: 'Quy đổi' }, { label: 'Trạng thái' }];
      case 'dietary-rule':
        return [{ label: 'Tên' }, { label: 'Loại' }, { label: 'Trạng thái', minor: true }];
      case 'library':
        return [{ label: 'Tên món' }, { label: 'Trạng thái' }];
    }
  }

  function catalogRow(item: CatalogRecordDetailDto): AdminRow {
    let cells: (string | HTMLElement)[] = [];
    if (item.ref.type === 'FOOD') {
      const food = item as CatalogFoodDetailDto;
      cells = [nameOf(refCategories, food.categoryId), food.storageGuide ?? '', statusCell(item.status)];
    } else if (item.ref.type === 'CATEGORY') {
      cells = ['storageGuide' in item ? (item.storageGuide ?? '') : '', statusCell(item.status)];
    } else if (item.ref.type === 'UNIT') {
      cells = [dimensionLabel((item as CatalogUnitDetailDto).dimensionCode), statusCell(item.status)];
    } else if (item.ref.type === 'CONVERSION') {
      cells = [statusCell(item.status)];
    } else {
      const rule = item as CatalogDietaryRuleDetailDto;
      cells = [
        DIETARY_RULE_KIND_OPTIONS.find((o) => o.value === rule.ruleKind)?.label ?? '',
        statusCell(item.status)
      ];
    }
    return {
      key: item.ref.id,
      title: recordTitle(item),
      sub: item.ref.type === 'CONVERSION' ? undefined : `Mã ${item.code}`,
      cells,
      selected: selectedCatalog?.ref.id === item.ref.id,
      onOpen: () => void openCatalogDetail(item.ref.id)
    };
  }

  function recipeRow(item: RecipeLibrarySummaryDto): AdminRow {
    return {
      key: item.recipeId,
      title: item.title,
      sub: item.revisionNo > 1 ? `Đã sửa ${item.revisionNo - 1} lần` : undefined,
      cells: [statusCell(item.status as CatalogStatusDto)],
      selected: selectedRecipe?.recipeId === item.recipeId,
      onOpen: () => void openRecipeDetail(item.recipeId)
    };
  }

  function openCreate(): void {
    clearChildren(page.flash);
    if (activeTab === 'library') {
      selectedRecipe = null;
      recipePreview = null;
      renderList();
      renderRecipeEditor(null);
    } else {
      selectedCatalog = null;
      catalogPreview = null;
      renderList();
      renderCatalogEditor(activeTab, null);
    }
  }

  function onDetailClosed(): void {
    referenceSyncListeners = [];
    selectedCatalog = null;
    selectedRecipe = null;
    catalogPreview = null;
    recipePreview = null;
    if (!disposed) renderList();
  }

  async function openCatalogDetail(id: string): Promise<void> {
    if (activeTab === 'library') return;
    const slug = activeTab;
    try {
      const detail = await api.getAdminCatalogRecord(slug, id);
      if (disposed || activeTab !== slug) return;
      selectedCatalog = detail;
      catalogPreview = null;
      renderList();
      renderCatalogEditor(slug, detail);
    } catch (error) {
      if (disposed) return;
      const text = adminErrorText(error, 'Chưa mở được mục này.');
      if (text) showAdminFlash(page.flash, 'error', text);
    }
  }

  // ---------------------------------------------------------------------------
  // Khung sửa danh mục
  // ---------------------------------------------------------------------------

  function renderCatalogEditor(
    slug: CatalogTypeSlugDto,
    record: CatalogRecordDetailDto | null,
    notice?: DetailNotice
  ): void {
    referenceSyncListeners = [];
    const isEdit = record !== null;
    const noun = TAB_NOUN[slug];
    const formFlash = createEl('div', { className: 'adm-detail__flash' });
    const showFormError = (error: unknown, fallback: string): void => {
      const text = adminErrorText(error, fallback);
      if (text) showAdminFlash(formFlash, 'error', text);
    };

    const codeInput = createEl('input', {
      id: 'ui17-cat-code',
      className: 'input',
      attrs: { type: 'text', value: record?.code ?? '', placeholder: 'Ví dụ: RAU_MUONG' }
    });
    const nameInput = createEl('input', {
      id: 'ui17-cat-name',
      className: 'input',
      attrs: { type: 'text', value: record?.name ?? '' }
    });

    const initialCategoryId = record?.ref.type === 'FOOD' ? (record as CatalogFoodDetailDto).categoryId : '';
    const categoryIdInput = createCatalogRefSelect({
      id: 'ui17-cat-category-id',
      getRecords: () => refCategories,
      currentValue: initialCategoryId,
      emptyLabel: 'Chọn nhóm thực phẩm'
    });
    const storageGuideInput = createEl('input', {
      id: 'ui17-cat-storage-guide',
      className: 'input',
      attrs: {
        type: 'text',
        value: record && 'storageGuide' in record ? (record.storageGuide ?? '') : '',
        placeholder: 'Ví dụ: Bọc giấy ẩm, để ngăn rau'
      }
    });
    const safetyReviewedInput = createEl('input', { id: 'ui17-cat-safety', attrs: { type: 'checkbox' } });
    if (record?.ref.type === 'FOOD') {
      safetyReviewedInput.checked = (record as CatalogFoodDetailDto).safetyReviewed;
    }

    const previousDimension = record?.ref.type === 'UNIT' ? (record as CatalogUnitDetailDto).dimensionCode : null;
    const dimensionSelect = createEl(
      'select',
      { id: 'ui17-cat-dimension', className: 'input' },
      ...DIMENSION_OPTIONS.map((o) => createEl('option', { attrs: { value: o.value } }, o.label))
    );
    dimensionSelect.value =
      previousDimension === 'MASS' || previousDimension === 'VOLUME'
        ? previousDimension
        : previousDimension
          ? 'COUNT'
          : 'MASS';

    const initialFromUnitId = record?.ref.type === 'CONVERSION' ? (record as CatalogConversionDetailDto).fromUnitId : '';
    const fromUnitInput = createCatalogRefSelect({
      id: 'ui17-conv-from',
      getRecords: () => refUnits,
      currentValue: initialFromUnitId,
      emptyLabel: 'Chọn đơn vị'
    });
    const initialToUnitId = record?.ref.type === 'CONVERSION' ? (record as CatalogConversionDetailDto).toUnitId : '';
    const toUnitInput = createCatalogRefSelect({
      id: 'ui17-conv-to',
      getRecords: () => refUnits,
      currentValue: initialToUnitId,
      emptyLabel: 'Chọn đơn vị chuẩn'
    });
    const factorInput = createEl('input', {
      id: 'ui17-conv-factor',
      className: 'input',
      attrs: {
        type: 'text',
        inputmode: 'decimal',
        value: record?.ref.type === 'CONVERSION' ? (record as CatalogConversionDetailDto).factor : '1'
      }
    });

    const ruleKindSelect = createEl(
      'select',
      { id: 'ui17-rule-kind', className: 'input' },
      ...DIETARY_RULE_KIND_OPTIONS.map((opt) => createEl('option', { attrs: { value: opt.value } }, opt.label))
    );
    ruleKindSelect.value =
      record?.ref.type === 'DIETARY_RULE' ? (record as CatalogDietaryRuleDetailDto).ruleKind : 'ALLERGEN';
    const allergenFoodIdInput = createCatalogRefSelect({
      id: 'ui17-rule-allergen-food',
      getRecords: () => refFoods,
      currentValue:
        record?.ref.type === 'DIETARY_RULE' ? ((record as CatalogDietaryRuleDetailDto).allergenFoodId ?? '') : '',
      emptyLabel: 'Không chọn'
    });
    const allergenCategoryIdInput = createCatalogRefSelect({
      id: 'ui17-rule-allergen-category',
      getRecords: () => refCategories,
      currentValue:
        record?.ref.type === 'DIETARY_RULE' ? ((record as CatalogDietaryRuleDetailDto).allergenCategoryId ?? '') : '',
      emptyLabel: 'Không chọn'
    });
    const evaluatorKeyInput = createEl('input', {
      id: 'ui17-rule-eval',
      className: 'input',
      attrs: {
        type: 'text',
        value:
          record?.ref.type === 'DIETARY_RULE'
            ? ((record as CatalogDietaryRuleDetailDto).evaluatorKey ?? '')
            : 'ALLERGEN_FOOD'
      }
    });

    interface DraftRuleAssessmentRow {
      ruleId: string;
      assessment: FoodRuleAssessmentDto;
      evidenceNote: string;
    }
    const draftRuleAssessments: DraftRuleAssessmentRow[] =
      record?.ref.type === 'FOOD'
        ? (record as CatalogFoodDetailDto).ruleAssessments.map((item) => ({
            ruleId: item.ruleId,
            assessment: item.assessment,
            evidenceNote: item.evidenceNote ?? ''
          }))
        : [];
    const ruleAssessmentsContainer = createEl('div', { className: 'form' });

    const renderFoodRuleAssessmentRows = (): void => {
      clearChildren(ruleAssessmentsContainer);
      if (draftRuleAssessments.length === 0) {
        ruleAssessmentsContainer.appendChild(createEl('p', { className: 'hint' }, 'Chưa đánh giá theo quy tắc nào.'));
        return;
      }
      draftRuleAssessments.forEach((row, idx) => {
        const ruleIdSelect = createCatalogRefSelect({
          ariaLabel: `Quy tắc ${idx + 1}`,
          getRecords: () => refDietaryRules,
          currentValue: row.ruleId,
          emptyLabel: 'Chọn quy tắc',
          onChange: (val) => {
            row.ruleId = val;
          }
        });
        const assessmentSelect = createEl(
          'select',
          {
            className: 'input',
            attrs: { 'aria-label': `Đánh giá ${idx + 1}` },
            on: {
              change: (e) => {
                row.assessment = (e.target as HTMLSelectElement).value as FoodRuleAssessmentDto;
              }
            }
          },
          ...FOOD_RULE_ASSESSMENT_OPTIONS.map((opt) => createEl('option', { attrs: { value: opt.value } }, opt.label))
        );
        assessmentSelect.value = row.assessment;
        const noteInput = createEl('input', {
          className: 'input',
          attrs: {
            type: 'text',
            value: row.evidenceNote,
            placeholder: 'Ghi chú (tuỳ chọn)',
            'aria-label': `Ghi chú đánh giá ${idx + 1}`
          },
          on: {
            input: (e) => {
              row.evidenceNote = (e.target as HTMLInputElement).value;
            }
          }
        });
        ruleAssessmentsContainer.appendChild(
          createEl(
            'div',
            { className: 'adm-subrow' },
            ruleIdSelect,
            assessmentSelect,
            noteInput,
            createButton('Bỏ dòng này', {
              kind: 'text',
              small: true,
              onClick: () => {
                draftRuleAssessments.splice(idx, 1);
                renderFoodRuleAssessmentRows();
              }
            })
          )
        );
      });
    };

    const buildPayload = (): CatalogCreateInputDto => {
      if (slug === 'category') {
        return {
          code: codeInput.value.trim(),
          name: nameInput.value.trim(),
          storageGuide: storageGuideInput.value.trim() || null
        };
      }
      if (slug === 'food') {
        const cleanedAssessments: FoodRuleAssessmentInputDto[] = draftRuleAssessments
          .filter((row) => row.ruleId.trim().length > 0)
          .map((row) => ({
            ruleId: row.ruleId.trim(),
            assessment: row.assessment,
            evidenceNote: row.evidenceNote.trim() || null
          }));
        return {
          code: codeInput.value.trim(),
          name: nameInput.value.trim(),
          categoryId: categoryIdInput.value.trim(),
          storageGuide: storageGuideInput.value.trim() || null,
          safetyReviewed: safetyReviewedInput.checked,
          ...(cleanedAssessments.length > 0 || record?.ref.type === 'FOOD' ? { ruleAssessments: cleanedAssessments } : {})
        };
      }
      if (slug === 'unit') {
        const kind = dimensionSelect.value;
        return {
          code: codeInput.value.trim(),
          name: nameInput.value.trim(),
          dimensionCode: kind === 'COUNT' ? countDimensionCode(codeInput.value.trim(), previousDimension) : kind
        };
      }
      if (slug === 'conversion') {
        return {
          fromUnitId: fromUnitInput.value.trim(),
          toUnitId: toUnitInput.value.trim(),
          factor: factorInput.value.trim()
        };
      }
      const ruleKind = ruleKindSelect.value as DietaryRuleKindDto;
      return {
        code: codeInput.value.trim(),
        name: nameInput.value.trim(),
        ruleKind,
        allergenFoodId: ruleKind === 'ALLERGEN' ? allergenFoodIdInput.value.trim() || null : null,
        allergenCategoryId: ruleKind === 'ALLERGEN' ? allergenCategoryIdInput.value.trim() || null : null,
        evaluatorKey: evaluatorKeyInput.value.trim() || null
      };
    };

    const fields: HTMLElement[] = [];
    if (slug !== 'conversion') {
      fields.push(adminField('ui17-cat-name', 'Tên', nameInput));
      fields.push(adminField('ui17-cat-code', 'Mã', codeInput, 'Mã dùng để tìm và đối chiếu, viết liền không dấu.'));
    }
    if (slug === 'category') {
      fields.push(adminField('ui17-cat-storage-guide', 'Cách bảo quản', storageGuideInput));
    } else if (slug === 'food') {
      fields.push(adminField('ui17-cat-category-id', 'Nhóm thực phẩm', categoryIdInput));
      fields.push(adminField('ui17-cat-storage-guide', 'Cách bảo quản', storageGuideInput));
      fields.push(
        createEl(
          'label',
          { className: 'check', attrs: { for: 'ui17-cat-safety' } },
          safetyReviewedInput,
          createEl('span', {}, 'Đã kiểm tra an toàn dị ứng')
        )
      );
      renderFoodRuleAssessmentRows();
      fields.push(
        createEl(
          'fieldset',
          { className: 'adm-group' },
          createEl('legend', { className: 'label' }, 'Đánh giá theo quy tắc ăn uống'),
          ruleAssessmentsContainer,
          createButton('Thêm đánh giá', {
            kind: 'text',
            small: true,
            icon: 'plus',
            onClick: () => {
              draftRuleAssessments.push({ ruleId: '', assessment: 'COMPATIBLE', evidenceNote: '' });
              renderFoodRuleAssessmentRows();
            }
          })
        )
      );
    } else if (slug === 'unit') {
      fields.push(adminField('ui17-cat-dimension', 'Loại đơn vị', dimensionSelect));
    } else if (slug === 'conversion') {
      fields.push(adminField('ui17-conv-from', 'Đơn vị cần quy đổi', fromUnitInput));
      fields.push(adminField('ui17-conv-to', 'Đơn vị chuẩn', toUnitInput, 'Khối lượng đổi về g, thể tích đổi về ml.'));
      fields.push(adminField('ui17-conv-factor', 'Hệ số', factorInput, '1 đơn vị cần quy đổi bằng bao nhiêu đơn vị chuẩn.'));
    } else if (slug === 'dietary-rule') {
      const allergenGroup = createEl(
        'div',
        { className: ruleKindSelect.value === 'ALLERGEN' ? 'form' : 'form is-hidden' },
        adminField('ui17-rule-allergen-food', 'Thực phẩm gây dị ứng', allergenFoodIdInput),
        adminField(
          'ui17-rule-allergen-category',
          'Nhóm thực phẩm gây dị ứng',
          allergenCategoryIdInput,
          'Chỉ chọn một trong hai ô.'
        )
      );
      ruleKindSelect.addEventListener('change', () => {
        if (ruleKindSelect.value === 'ALLERGEN') allergenGroup.classList.remove('is-hidden');
        else allergenGroup.classList.add('is-hidden');
      });
      fields.push(adminField('ui17-rule-kind', 'Loại quy tắc', ruleKindSelect));
      fields.push(allergenGroup);
      fields.push(
        createEl(
          'details',
          { className: 'adm-more' },
          createEl('summary', {}, 'Tuỳ chọn nâng cao'),
          adminField('ui17-rule-eval', 'Khoá đánh giá', evaluatorKeyInput, 'Để trống nếu không cần.')
        )
      );
    }

    const previewSlot = createEl('div');
    const renderCatalogPreviewSlot = (): void => {
      clearChildren(previewSlot);
      if (!catalogPreview) return;
      previewSlot.appendChild(
        createEl(
          'div',
          { className: 'notice adm-preview' },
          createEl('p', { className: 'adm-preview__title' }, 'Xem trước — chưa lưu'),
          createEl(
            'p',
            {},
            catalogPreview.referenceCount > 0
              ? `Đang được dùng ở ${catalogPreview.referenceCount} chỗ. ${catalogPreview.canDelete ? '' : 'Chỉ ngừng dùng được, không xoá được.'}`
              : 'Chưa có nơi nào dùng mục này.'
          ),
          catalogPreview.newRevision
            ? createEl('p', {}, 'Lưu sẽ tạo bản sửa mới; dữ liệu cũ vẫn giữ bản trước.')
            : null,
          ...catalogPreviewNotes(slug, storageGuideInput.value, safetyReviewedInput.checked).map((w) =>
            createEl('p', {}, w)
          )
        )
      );
    };
    renderCatalogPreviewSlot();

    const validateCurrentCatalogForm = (): string | null => {
      if (slug === 'food' && !categoryIdInput.value.trim()) {
        return 'Chọn nhóm thực phẩm.';
      }
      if (slug === 'conversion') {
        const errs = validateConversionDraft({
          fromUnitId: fromUnitInput.value,
          toUnitId: toUnitInput.value,
          factor: factorInput.value
        });
        return Object.values(errs)[0] ?? null;
      }
      if (slug === 'dietary-rule') {
        const errs = validateDietaryRuleDraft({
          code: codeInput.value,
          name: nameInput.value,
          ruleKind: ruleKindSelect.value as DietaryRuleKindDto,
          allergenFoodId: ruleKindSelect.value === 'ALLERGEN' ? allergenFoodIdInput.value : '',
          allergenCategoryId: ruleKindSelect.value === 'ALLERGEN' ? allergenCategoryIdInput.value : ''
        });
        return Object.values(errs)[0] ?? null;
      }
      return null;
    };

    const previewBtn = createButton('Xem trước tác động', {
      kind: 'secondary',
      block: true,
      icon: 'eye',
      onClick: () => {
        void (async () => {
          const formErr = validateCurrentCatalogForm();
          if (formErr) {
            showAdminFlash(formFlash, 'error', formErr);
            return;
          }
          try {
            const preview = await api.previewAdminCatalogChange(slug, buildFlatCatalogPreviewInput(buildPayload(), record));
            if (disposed) return;
            clearChildren(formFlash);
            catalogPreview = preview;
            renderCatalogPreviewSlot();
          } catch (error) {
            if (disposed) return;
            showFormError(error, 'Chưa xem trước được.');
          }
        })();
      }
    });

    const saveBtn = createButton(isEdit ? 'Lưu thay đổi' : `Thêm ${noun}`, {
      kind: 'primary',
      block: true,
      onClick: () => {
        void (async () => {
          const formErr = validateCurrentCatalogForm();
          if (formErr) {
            showAdminFlash(formFlash, 'error', formErr);
            return;
          }
          saveBtn.disabled = true;
          try {
            const payload = buildPayload();
            if (record) {
              const updatePayload: CatalogUpdateInputDto = { ...payload, expectedVersion: record.version };
              const updated = await api.updateAdminCatalogRecord(slug, record.ref.id, updatePayload);
              if (disposed) return;
              selectedCatalog = updated;
              catalogPreview = null;
              showAdminFlash(page.flash, 'success', 'Đã lưu thay đổi.');
              await Promise.all([loadList(currentPage), loadReferenceOptions()]);
              if (!disposed && activeTab === slug) renderCatalogEditor(slug, updated);
            } else {
              const created = await api.createAdminCatalogRecord(slug, payload);
              if (disposed) return;
              selectedCatalog = created;
              catalogPreview = null;
              showAdminFlash(page.flash, 'success', `Đã thêm ${recordTitle(created)}.`);
              await Promise.all([loadList(1), loadReferenceOptions()]);
              if (!disposed && activeTab === slug) renderCatalogEditor(slug, created);
            }
          } catch (error) {
            if (disposed) return;
            if (isConflict(error) && record) {
              await reloadCatalog(slug, record.ref.id, conflictNotice(error, 'Chưa lưu được.'));
              return;
            }
            showFormError(error, 'Chưa lưu được.');
          } finally {
            saveBtn.disabled = false;
          }
        })();
      }
    });

    const foot: HTMLElement[] = [saveBtn, previewBtn];

    if (record && record.status === 'ACTIVE') {
      const deactivateBtn: HTMLButtonElement = createButton('Ngừng dùng', {
        kind: 'text',
        block: true,
        onClick: () => {
          closeOverlays();
          activeModal = openReasonDialog({
            id: 'ui17-deactivate-reason',
            title: `Ngừng dùng ${recordTitle(record)}?`,
            message: 'Dữ liệu cũ vẫn giữ, chỉ không chọn mới được nữa.',
            label: 'Lý do ngừng dùng',
            confirmLabel: 'Ngừng dùng',
            triggerEl: deactivateBtn,
            onConfirm: async (reason, showError) => {
              try {
                const updated = await api.deactivateAdminCatalogRecord(slug, record.ref.id, {
                  expectedVersion: record.version,
                  reason
                });
                if (disposed) return true;
                selectedCatalog = updated;
                showAdminFlash(
                  page.flash,
                  'success',
                  `Đã ngừng dùng ${recordTitle(updated)}. Dữ liệu cũ vẫn giữ, chỉ không chọn mới được.`
                );
                await Promise.all([loadList(currentPage), loadReferenceOptions()]);
                if (!disposed && activeTab === slug) renderCatalogEditor(slug, updated);
                return true;
              } catch (error) {
                if (isConflict(error)) {
                  // Đóng hộp, tải lại chi tiết rồi báo trong khung mới (giống hộp Khoá ở ui-19).
                  void reloadCatalog(slug, record.ref.id, conflictNotice(error, 'Chưa ngừng dùng được.'));
                  return true;
                }
                const text = adminErrorText(error, 'Chưa ngừng dùng được.');
                if (text) showError(text);
                return false;
              }
            }
          });
        }
      });
      deactivateBtn.classList.add('btn--danger-text');
      foot.push(deactivateBtn);
    }

    if (record) {
      const deleteBtn: HTMLButtonElement = createButton('Xoá', {
        kind: 'text',
        block: true,
        onClick: () => {
          closeOverlays();
          closeConfirm = openConfirmDialog({
            title: `Xoá ${recordTitle(record)}?`,
            message: 'Chỉ xoá được mục chưa có nơi nào dùng. Xoá rồi không lấy lại được.',
            confirmLabel: 'Xoá',
            cancelLabel: 'Huỷ',
            danger: true,
            triggerEl: deleteBtn,
            onConfirm: async () => {
              try {
                await api.deleteAdminCatalogRecord(slug, record.ref.id, record.version);
                if (disposed) return;
                showAdminFlash(page.flash, 'success', `Đã xoá ${recordTitle(record)}.`);
                page.detail.close();
                await Promise.all([loadList(currentPage), loadReferenceOptions()]);
              } catch (error) {
                if (disposed) return;
                if (isReferenced(error)) {
                  showAdminFlash(
                    formFlash,
                    'warn',
                    'Mục này đang được dùng nên không xoá được. Bạn có thể bấm Ngừng dùng: dữ liệu cũ vẫn giữ.'
                  );
                  return;
                }
                if (isConflict(error)) {
                  await reloadCatalog(slug, record.ref.id, conflictNotice(error, 'Chưa xoá được.'));
                  return;
                }
                showFormError(error, 'Chưa xoá được.');
              }
            }
          });
        }
      });
      deleteBtn.classList.add('btn--danger-text');
      foot.push(deleteBtn);
    }

    page.detail.open({
      title: isEdit ? recordTitle(record) : `Thêm ${noun}`,
      body: [
        formFlash,
        isEdit
          ? createFacts([
              ['Trạng thái', catalogStatusLabel(record.status)],
              ['Đang dùng ở', record.referenceCount > 0 ? `${record.referenceCount} chỗ` : 'Chưa có nơi nào']
            ])
          : null,
        createEl('div', { className: 'form' }, ...fields),
        previewSlot,
        isEdit ? createEl('p', { className: 'hint' }, 'Không xoá được mục đã có nơi dùng. Ngừng dùng thì dữ liệu cũ vẫn giữ.') : null
      ],
      foot,
      onClose: onDetailClosed
    });
    if (notice) showAdminFlash(formFlash, notice.kind, notice.text);
  }

  /** Tải lại mục sau 409 rồi vẽ lại khung, câu báo hiện trong khung MỚI. Mục không còn: báo ở đầu trang. */
  async function reloadCatalog(slug: CatalogTypeSlugDto, id: string, notice: DetailNotice): Promise<void> {
    try {
      const fresh = await api.getAdminCatalogRecord(slug, id);
      if (disposed || activeTab !== slug) return;
      selectedCatalog = fresh;
      catalogPreview = null;
      renderCatalogEditor(slug, fresh, notice);
    } catch (error) {
      if (disposed) return;
      page.detail.close();
      showAdminFlash(page.flash, 'error', adminErrorText(error, notice.text) ?? notice.text);
    }
    void loadList(currentPage);
  }

  // ---------------------------------------------------------------------------
  // Khung sửa công thức thư viện
  // ---------------------------------------------------------------------------

  async function openRecipeDetail(recipeId: string): Promise<void> {
    try {
      const detail = await api.getAdminRecipe(recipeId);
      if (disposed || activeTab !== 'library') return;
      selectedRecipe = detail;
      recipePreview = null;
      renderList();
      renderRecipeEditor(detail);
    } catch (error) {
      if (disposed) return;
      const text = adminErrorText(error, 'Chưa mở được công thức này.');
      if (text) showAdminFlash(page.flash, 'error', text);
    }
  }

  function renderRecipeEditor(recipe: RecipeLibraryDetailDto | null, notice?: DetailNotice): void {
    referenceSyncListeners = [];
    const isEdit = recipe !== null;
    const formFlash = createEl('div', { className: 'adm-detail__flash' });
    const showFormError = (error: unknown, fallback: string): void => {
      const text = adminErrorText(error, fallback);
      if (text) showAdminFlash(formFlash, 'error', text);
    };

    const titleInput = createEl('input', {
      id: 'ui17-rec-title',
      className: 'input',
      attrs: { type: 'text', value: recipe?.title ?? '' }
    });
    const servingsInput = createEl('input', {
      id: 'ui17-rec-servings',
      className: 'input',
      attrs: { type: 'text', inputmode: 'decimal', value: recipe?.baseServings ?? '2' }
    });

    interface DraftRecipeIngredientRow {
      foodId: string;
      quantity: string;
      conversionId: string;
    }
    const draftIngredients: DraftRecipeIngredientRow[] =
      recipe && recipe.ingredients.length > 0
        ? recipe.ingredients.map((i) => ({ foodId: i.foodId, quantity: i.quantity, conversionId: i.conversionId }))
        : [{ foodId: refFoods[0]?.ref.id ?? '', quantity: '', conversionId: refConversions[0]?.ref.id ?? '' }];

    const ingredientsContainer = createEl('div', { id: 'ui17-rec-ingredients-list', className: 'form' });
    const renderIngredientRows = (): void => {
      clearChildren(ingredientsContainer);
      if (draftIngredients.length === 0) {
        ingredientsContainer.appendChild(createEl('p', { className: 'hint' }, 'Chưa có nguyên liệu nào.'));
        return;
      }
      draftIngredients.forEach((row, idx) => {
        const foodSelect = createCatalogRefSelect({
          id: `ui17-rec-ing-food-${idx}`,
          ariaLabel: `Thực phẩm ${idx + 1}`,
          getRecords: () => refFoods,
          currentValue: row.foodId,
          emptyLabel: 'Chọn thực phẩm',
          onChange: (val) => {
            row.foodId = val;
          }
        });
        const qtyInput = createEl('input', {
          id: `ui17-rec-ing-qty-${idx}`,
          className: 'input',
          attrs: {
            type: 'text',
            inputmode: 'decimal',
            value: row.quantity,
            placeholder: 'Lượng',
            'aria-label': `Lượng nguyên liệu ${idx + 1}`
          },
          on: {
            input: (e) => {
              row.quantity = (e.target as HTMLInputElement).value;
            }
          }
        });
        const convSelect = createCatalogRefSelect({
          id: `ui17-rec-ing-conv-${idx}`,
          ariaLabel: `Đơn vị nguyên liệu ${idx + 1}`,
          getRecords: () => refConversions,
          currentValue: row.conversionId,
          emptyLabel: 'Chọn đơn vị',
          onChange: (val) => {
            row.conversionId = val;
          }
        });
        ingredientsContainer.appendChild(
          createEl(
            'div',
            { className: 'adm-subrow' },
            foodSelect,
            createEl('div', { className: 'pair' }, qtyInput, convSelect),
            createButton('Bỏ nguyên liệu này', {
              kind: 'text',
              small: true,
              onClick: () => {
                draftIngredients.splice(idx, 1);
                renderIngredientRows();
              }
            })
          )
        );
      });
    };
    renderIngredientRows();

    const stepsText = createEl('textarea', {
      id: 'ui17-rec-steps',
      className: 'input',
      attrs: { rows: '5', placeholder: 'Mỗi dòng một bước' }
    });
    stepsText.value = recipe ? recipe.steps.map((s) => s.instruction).join('\n') : '';

    const buildDraft = (): RecipeDraftCommandDto => {
      const ingredients = draftIngredients
        .filter((row) => row.foodId.trim() || row.quantity.trim() || row.conversionId.trim())
        .map((row) => ({ foodId: row.foodId.trim(), quantity: row.quantity.trim(), conversionId: row.conversionId.trim() }));
      const steps = stepsText.value
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((instruction, idx) => ({ stepNo: idx + 1, instruction }));
      const ruleTags: readonly { readonly ruleId: string; readonly assessment: FoodRuleAssessmentDto }[] =
        recipe?.ruleTags.map((t) => ({ ruleId: t.ruleId, assessment: t.assessment })) ?? [];
      return {
        title: titleInput.value.trim(),
        baseServings: servingsInput.value.trim(),
        ingredients,
        steps,
        ruleTags
      };
    };

    const previewSlot = createEl('div');
    const renderRecipePreviewSlot = (): void => {
      clearChildren(previewSlot);
      if (!recipePreview) return;
      previewSlot.appendChild(
        createEl(
          'div',
          { className: 'notice adm-preview' },
          createEl('p', { className: 'adm-preview__title' }, 'Xem trước — chưa lưu'),
          createEl('p', {}, `${recipePreview.normalizedIngredients.length} nguyên liệu đã đổi về đơn vị chuẩn.`),
        )
      );
    };
    renderRecipePreviewSlot();

    const validateDraft = (draft: RecipeDraftCommandDto): boolean => {
      const firstErr = Object.values(validateLibraryRecipeDraft(draft))[0];
      if (firstErr) {
        showAdminFlash(formFlash, 'error', firstErr);
        return false;
      }
      return true;
    };

    const previewBtn = createButton('Xem trước công thức', {
      kind: 'secondary',
      block: true,
      icon: 'eye',
      onClick: () => {
        void (async () => {
          const draft = buildDraft();
          if (!validateDraft(draft)) return;
          try {
            const res = await api.previewAdminRecipe({
              ...draft,
              targetId: recipe?.recipeId ?? null,
              expectedVersion: recipe?.version ?? null
            });
            if (disposed) return;
            clearChildren(formFlash);
            recipePreview = res;
            renderRecipePreviewSlot();
          } catch (error) {
            if (disposed) return;
            showFormError(error, 'Chưa xem trước được.');
          }
        })();
      }
    });

    const publishBtn = createButton(isEdit ? 'Lưu bản sửa' : 'Thêm công thức', {
      kind: 'primary',
      block: true,
      onClick: () => {
        void (async () => {
          const draft = buildDraft();
          if (!validateDraft(draft)) return;
          publishBtn.disabled = true;
          try {
            if (recipe) {
              const updated = await api.publishAdminRecipeRevision(recipe.recipeId, {
                ...draft,
                expectedVersion: recipe.version
              });
              if (disposed) return;
              selectedRecipe = updated;
              recipePreview = null;
              showAdminFlash(page.flash, 'success', `Đã lưu bản sửa của "${updated.title}".`);
              await loadList(currentPage);
              if (!disposed && activeTab === 'library') renderRecipeEditor(updated);
            } else {
              const created = await api.publishAdminRecipe(draft);
              if (disposed) return;
              selectedRecipe = created;
              recipePreview = null;
              showAdminFlash(page.flash, 'success', `Đã thêm công thức "${created.title}".`);
              await loadList(1);
              if (!disposed && activeTab === 'library') renderRecipeEditor(created);
            }
          } catch (error) {
            if (disposed) return;
            if (isConflict(error) && recipe) {
              await reloadRecipe(recipe.recipeId, conflictNotice(error, 'Chưa lưu được công thức.'));
              return;
            }
            showFormError(error, 'Chưa lưu được công thức.');
          } finally {
            publishBtn.disabled = false;
          }
        })();
      }
    });

    const foot: HTMLElement[] = [publishBtn, previewBtn];

    if (recipe && recipe.status === 'ACTIVE') {
      const deactivateBtn: HTMLButtonElement = createButton('Ngừng dùng', {
        kind: 'text',
        block: true,
        onClick: () => {
          closeOverlays();
          activeModal = openReasonDialog({
            id: 'ui17-deactivate-reason',
            title: `Ngừng dùng công thức "${recipe.title}"?`,
            message: 'Thực đơn cũ vẫn giữ món này, chỉ không chọn mới được nữa.',
            label: 'Lý do ngừng dùng',
            confirmLabel: 'Ngừng dùng',
            triggerEl: deactivateBtn,
            onConfirm: async (reason, showError) => {
              try {
                await api.deactivateAdminRecipe(recipe.recipeId, { expectedVersion: recipe.version, reason });
                if (disposed) return true;
                const reloaded = await api.getAdminRecipe(recipe.recipeId);
                if (disposed) return true;
                selectedRecipe = reloaded;
                showAdminFlash(page.flash, 'success', `Đã ngừng dùng công thức "${reloaded.title}".`);
                await loadList(currentPage);
                if (!disposed && activeTab === 'library') renderRecipeEditor(reloaded);
                return true;
              } catch (error) {
                if (isConflict(error)) {
                  void reloadRecipe(recipe.recipeId, conflictNotice(error, 'Chưa ngừng dùng được.'));
                  return true;
                }
                const text = adminErrorText(error, 'Chưa ngừng dùng được.');
                if (text) showError(text);
                return false;
              }
            }
          });
        }
      });
      deactivateBtn.classList.add('btn--danger-text');
      foot.push(deactivateBtn);
    }

    if (recipe) {
      const deleteBtn: HTMLButtonElement = createButton('Xoá', {
        kind: 'text',
        block: true,
        onClick: () => {
          closeOverlays();
          closeConfirm = openConfirmDialog({
            title: `Xoá công thức "${recipe.title}"?`,
            message: 'Chỉ xoá được công thức chưa có ai dùng. Xoá rồi không lấy lại được.',
            confirmLabel: 'Xoá',
            cancelLabel: 'Huỷ',
            danger: true,
            triggerEl: deleteBtn,
            onConfirm: async () => {
              try {
                await api.deleteAdminRecipe(recipe.recipeId, recipe.version);
                if (disposed) return;
                showAdminFlash(page.flash, 'success', `Đã xoá công thức "${recipe.title}".`);
                page.detail.close();
                await loadList(currentPage);
              } catch (error) {
                if (disposed) return;
                if (isReferenced(error)) {
                  showAdminFlash(
                    formFlash,
                    'warn',
                    'Công thức này đang được dùng nên không xoá được. Bạn có thể bấm Ngừng dùng: thực đơn cũ vẫn giữ.'
                  );
                  return;
                }
                if (isConflict(error)) {
                  await reloadRecipe(recipe.recipeId, conflictNotice(error, 'Chưa xoá được công thức.'));
                  return;
                }
                showFormError(error, 'Chưa xoá được công thức.');
              }
            }
          });
        }
      });
      deleteBtn.classList.add('btn--danger-text');
      foot.push(deleteBtn);
    }

    page.detail.open({
      title: isEdit ? recipe.title : 'Thêm công thức',
      body: [
        formFlash,
        isEdit ? createFacts([['Trạng thái', catalogStatusLabel(recipe.status as CatalogStatusDto)]]) : null,
        createEl(
          'div',
          { className: 'form' },
          adminField('ui17-rec-title', 'Tên món', titleInput),
          adminField('ui17-rec-servings', 'Khẩu phần gốc', servingsInput),
          createEl(
            'fieldset',
            { className: 'adm-group' },
            createEl('legend', { className: 'label' }, 'Nguyên liệu'),
            ingredientsContainer,
            createEl(
              'button',
              {
                id: 'ui17-rec-add-ing-btn',
                className: 'btn btn--text btn--sm',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    draftIngredients.push({
                      foodId: refFoods[0]?.ref.id ?? '',
                      quantity: '',
                      conversionId: refConversions[0]?.ref.id ?? ''
                    });
                    renderIngredientRows();
                  }
                }
              },
              'Thêm nguyên liệu'
            )
          ),
          adminField('ui17-rec-steps', 'Các bước làm (mỗi dòng một bước)', stepsText)
        ),
        previewSlot
      ],
      foot,
      onClose: onDetailClosed
    });
    if (notice) showAdminFlash(formFlash, notice.kind, notice.text);
  }

  async function reloadRecipe(recipeId: string, notice: DetailNotice): Promise<void> {
    try {
      const fresh = await api.getAdminRecipe(recipeId);
      if (disposed || activeTab !== 'library') return;
      selectedRecipe = fresh;
      recipePreview = null;
      renderRecipeEditor(fresh, notice);
    } catch (error) {
      if (disposed) return;
      page.detail.close();
      showAdminFlash(page.flash, 'error', adminErrorText(error, notice.text) ?? notice.text);
    }
    void loadList(currentPage);
  }

  renderTabs();
  renderTools();
  void loadReferenceOptions();
  void loadList(1);

  return () => {
    disposed = true;
    closeOverlays();
    page.dispose();
  };
}
