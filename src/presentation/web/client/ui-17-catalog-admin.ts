/**
 * UI-17 Dữ liệu nền & Thư viện công thức (TKCT-BT-1.0, UC-14, ST-39, ST-40, C01–C14).
 * - 6 tab chuẩn: Thực phẩm, Nhóm thực phẩm, Đơn vị, Quy đổi, Quy tắc dinh dưỡng, Thư viện công thức.
 * - Xem trước tác động (C03 / C10): gắn nhãn rõ "Xem trước — chưa lưu", chỉ tính tác động, không ghi.
 * - Thêm / Sửa / Xuất bản revision (C04/C05, C11/C12), Ngừng sử dụng (C06/C13), Xóa (C07/C14).
 * - Khi C07/C14 gặp 409 REFERENCED: hiển thị thông báo và nút chủ động chọn Ngừng sử dụng (C06/C13),
 *   TUYỆT ĐỐI không tự gửi POST ngầm.
 * - Mọi chuỗi hiển thị qua createEl/textContent (chống XSS, 0 innerHTML, 0 inline style).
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
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  openModalDialog,
  type ModalDialogHandle
} from './dom-safe.js';
import { createIcon } from './icons.js';

export type Ui17Tab = CatalogTypeSlugDto | 'library';

export const UI17_TABS: readonly { readonly id: Ui17Tab; readonly label: string }[] = [
  { id: 'food', label: 'Thực phẩm' },
  { id: 'category', label: 'Nhóm thực phẩm' },
  { id: 'unit', label: 'Đơn vị' },
  { id: 'conversion', label: 'Quy đổi' },
  { id: 'dietary-rule', label: 'Quy tắc dinh dưỡng' },
  { id: 'library', label: 'Thư viện công thức' }
];

const DECIMAL_RE = /^\d+(?:\.\d{1,12})?$/;

export const DIETARY_RULE_KIND_OPTIONS: readonly {
  readonly value: DietaryRuleKindDto;
  readonly label: string;
}[] = [
  { value: 'ALLERGEN', label: 'ALLERGEN (Dị ứng)' },
  { value: 'DIET', label: 'DIET (Chế độ ăn)' },
  { value: 'TASTE', label: 'TASTE (Khẩu vị)' }
];

export const FOOD_RULE_ASSESSMENT_OPTIONS: readonly {
  readonly value: FoodRuleAssessmentDto;
  readonly label: string;
}[] = [
  { value: 'CONTAINS', label: 'CONTAINS (Chứa chất gây dị ứng / thành phần)' },
  { value: 'COMPATIBLE', label: 'COMPATIBLE (Phù hợp quy tắc)' },
  { value: 'INCOMPATIBLE', label: 'INCOMPATIBLE (Không phù hợp quy tắc)' }
];

const VALID_RULE_KINDS = new Set<DietaryRuleKindDto>(['ALLERGEN', 'DIET', 'TASTE']);

export function validateDietaryRuleDraft(input: {
  readonly code: string;
  readonly name: string;
  readonly ruleKind: DietaryRuleKindDto;
  readonly allergenFoodId: string;
  readonly allergenCategoryId: string;
}): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  if (!input.code.trim()) {
    errors.code = 'Mã quy tắc không được để trống.';
  }
  if (!input.name.trim()) {
    errors.name = 'Tên quy tắc không được để trống.';
  }
  if (!VALID_RULE_KINDS.has(input.ruleKind)) {
    errors.ruleKind = 'Loại quy tắc phải thuộc ALLERGEN, DIET hoặc TASTE.';
  }
  const hasFood = input.allergenFoodId.trim().length > 0;
  const hasCategory = input.allergenCategoryId.trim().length > 0;
  if (input.ruleKind === 'ALLERGEN' && hasFood && hasCategory) {
    errors.allergenCategoryId =
      'Chỉ được gắn một mục tiêu dị ứng: allergenFoodId HOẶC allergenCategoryId (không đặt cả hai).';
  }
  if (input.ruleKind !== 'ALLERGEN' && (hasFood || hasCategory)) {
    errors.allergenFoodId = 'Chỉ quy tắc ALLERGEN mới được gắn thực phẩm hoặc nhóm dị ứng.';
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
    errors.fromUnitId = 'Vui lòng chọn đơn vị nguồn.';
  }
  if (!input.toUnitId.trim()) {
    errors.toUnitId = 'Vui lòng chọn đơn vị đích.';
  }
  if (
    input.fromUnitId.trim() &&
    input.toUnitId.trim() &&
    input.fromUnitId.trim() === input.toUnitId.trim() &&
    Number(input.factor.trim()) !== 1
  ) {
    errors.factor = 'Quy đổi đồng nhất (cùng đơn vị nguồn và đích) bắt buộc có hệ số bằng 1.';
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
    errors.title = 'Tên công thức không được để trống.';
  }
  const servingsErr = validatePositiveDecimalInput(draft.baseServings, 'Khẩu phần gốc');
  if (servingsErr) {
    errors.baseServings = servingsErr;
  }
  if (draft.ingredients.length === 0) {
    errors.ingredients = 'Công thức phải có ít nhất 1 nguyên liệu.';
  } else {
    draft.ingredients.forEach((ing, idx) => {
      if (!ing.foodId.trim()) {
        errors[`ingredients[${idx}].foodId`] = 'Thiếu mã thực phẩm.';
      }
      if (!ing.conversionId.trim()) {
        errors[`ingredients[${idx}].conversionId`] = 'Thiếu mã quy đổi đơn vị.';
      }
      const qErr = validatePositiveDecimalInput(ing.quantity, `Định lượng dòng ${idx + 1}`);
      if (qErr) {
        errors[`ingredients[${idx}].quantity`] = qErr;
      }
    });
  }
  if (draft.steps.length === 0) {
    errors.steps = 'Công thức phải có ít nhất 1 bước thực hiện.';
  } else {
    draft.steps.forEach((step, idx) => {
      if (step.instruction.trim().length === 0) {
        errors[`steps[${idx}].instruction`] = `Bước ${idx + 1} không được để trống.`;
      }
    });
  }
  return errors;
}

export interface Ui17MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly onOpenModeration?: () => void;
}

export function mountUi17CatalogAdmin(options: Ui17MountOptions): () => void {
  const { container, api, onOpenModeration } = options;
  let disposed = false;
  let activeModal: ModalDialogHandle | null = null;

  let activeTab: Ui17Tab = 'food';
  let searchQuery = '';
  let statusFilter: '' | CatalogStatusDto = '';
  let currentPage = 1;
  let pageSize = 20;
  let totalItems = 0;

  let catalogItems: readonly CatalogRecordDetailDto[] = [];
  let selectedCatalog: CatalogRecordDetailDto | null = null;
  let catalogPreview: CatalogPreviewResultDto | null = null;
  let offerDeactivateCatalog: CatalogRecordDetailDto | null = null;

  let recipeItems: readonly RecipeLibrarySummaryDto[] = [];
  let selectedRecipe: RecipeLibraryDetailDto | null = null;
  let recipePreview: RecipeLibraryPreviewResultDto | null = null;
  let offerDeactivateRecipe: RecipeLibraryDetailDto | null = null;

  // Reference options loaded from admin catalog APIs so forms use <select> instead of raw UUID inputs (F1-05)
  let refCategories: readonly CatalogRecordDetailDto[] = [];
  let refUnits: readonly CatalogRecordDetailDto[] = [];
  let refFoods: readonly CatalogRecordDetailDto[] = [];
  let refConversions: readonly CatalogRecordDetailDto[] = [];
  let refDietaryRules: readonly CatalogRecordDetailDto[] = [];
  let referenceSyncListeners: Array<() => void> = [];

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
  }

  function formatCatalogOptionLabel(rec: CatalogRecordDetailDto): string {
    const suffix = rec.status === 'INACTIVE' ? ' [Đã ngừng]' : '';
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
      createEl(
        'option',
        { attrs: { value: '', selected: currentValue === '' ? true : undefined } },
        emptyLabel
      )
    );
    let hasMatched = currentValue === '';
    for (const rec of records) {
      const val = rec.ref.id;
      const isSelected = val === currentValue;
      if (isSelected) hasMatched = true;
      sel.appendChild(
        createEl(
          'option',
          { attrs: { value: val, selected: isSelected ? true : undefined } },
          formatCatalogOptionLabel(rec)
        )
      );
    }
    if (!hasMatched && currentValue) {
      sel.appendChild(
        createEl(
          'option',
          { attrs: { value: currentValue, selected: true } },
          `Mục hiện tại (#${currentValue.slice(0, 8)})`
        )
      );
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
        ? {
            change: (e) => {
              params.onChange!((e.target as HTMLSelectElement).value);
            }
          }
        : undefined
    }) as HTMLSelectElement;
    populateCatalogRefSelect(sel, params.getRecords(), params.currentValue, params.emptyLabel);
    referenceSyncListeners.push(() => {
      populateCatalogRefSelect(sel, params.getRecords(), sel.value, params.emptyLabel);
    });
    return sel;
  }

  const statusSlot = createEl('div');
  const tabsSlot = createEl('div');
  const filterSlot = createEl('div');
  const listSlot = createEl('div');
  const detailSlot = createEl('div');

  const headerActions: HTMLElement[] = [];
  if (onOpenModeration) {
    headerActions.push(
      createEl(
        'button',
        {
          className: 'btn control',
          attrs: { type: 'button' },
          on: { click: () => onOpenModeration() }
        },
        createIcon('shield-check', 'sm'),
        'Mở Kiểm duyệt (UI-18)'
      )
    );
  }

  clearChildren(container);
  container.appendChild(
    createEl(
      'div',
      { className: 'stack-lg' },
      createPageHeader({
        title: 'Dữ liệu nền & Thư viện công thức',
        subtitle: 'Chuẩn hóa danh mục dùng chung và quản lý phiên bản công thức thư viện.',
        note: 'Mục đã được sử dụng chỉ ngừng dùng (INACTIVE); không xóa khỏi lịch sử.',
        actions: headerActions
      }),
      statusSlot,
      tabsSlot,
      filterSlot,
      createEl('div', { className: 'panel-grid' }, listSlot, detailSlot)
    )
  );

  function closeModal(): void {
    activeModal?.close(false);
    activeModal = null;
  }

  function showStatus(
    kind: 'info' | 'success' | 'warn' | 'error',
    message: string,
    extraNode?: HTMLElement
  ): void {
    clearChildren(statusSlot);
    const banner = createBanner(kind, message);
    statusSlot.appendChild(banner);
    if (extraNode) {
      statusSlot.appendChild(createEl('div', { className: 'actions' }, extraNode));
    }
    if (kind === 'error' || kind === 'warn') {
      focusElement(banner);
    }
  }

  function handleActionError(error: unknown, fallbackMessage: string): void {
    if (error instanceof ApiHttpError) {
      if (error.status === 401) {
        return;
      }
      if (error.status === 422 && error.fieldErrors.length > 0) {
        const details = error.fieldErrors.map((f) => `${f.field}: ${f.message}`).join(' | ');
        showStatus('error', `${error.message} (${details})`);
        return;
      }
      showStatus('error', error.message);
      return;
    }
    showStatus('error', error instanceof Error ? error.message : fallbackMessage);
  }

  function renderTabs(): void {
    clearChildren(tabsSlot);
    const tabBar = createEl('div', {
      className: 'tabs',
      attrs: { role: 'tablist', 'aria-label': 'Nhóm dữ liệu nền' }
    });
    for (const tab of UI17_TABS) {
      const isSelected = activeTab === tab.id;
      tabBar.appendChild(
        createEl(
          'button',
          {
            className: 'tab-btn',
            attrs: {
              type: 'button',
              role: 'tab',
              'aria-selected': isSelected ? 'true' : 'false'
            },
            on: {
              click: () => {
                if (activeTab !== tab.id) {
                  activeTab = tab.id;
                  currentPage = 1;
                  selectedCatalog = null;
                  selectedRecipe = null;
                  catalogPreview = null;
                  recipePreview = null;
                  offerDeactivateCatalog = null;
                  offerDeactivateRecipe = null;
                  clearChildren(statusSlot);
                  renderTabs();
                  renderFilters();
                  void loadList(1);
                }
              }
            }
          },
          tab.label
        )
      );
    }
    tabsSlot.appendChild(tabBar);
  }

  function renderFilters(): void {
    clearChildren(filterSlot);
    const qInput = createEl('input', {
      id: 'ui17-search-q',
      className: 'input',
      attrs: { type: 'search', value: searchQuery, placeholder: 'Tìm theo mã hoặc tên…' }
    }) as HTMLInputElement;
    const statusSelect = createEl(
      'select',
      { id: 'ui17-filter-status', className: 'input' },
      createEl('option', { attrs: { value: '' } }, 'Tất cả trạng thái'),
      createEl('option', { attrs: { value: 'ACTIVE' } }, 'Đang sử dụng'),
      createEl('option', { attrs: { value: 'INACTIVE' } }, 'Đã ngừng')
    ) as HTMLSelectElement;
    statusSelect.value = statusFilter;

    const addBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'button' },
        on: {
          click: () => {
            if (activeTab === 'library') {
              selectedRecipe = null;
              recipePreview = null;
              offerDeactivateRecipe = null;
              renderRecipeTable();
              renderRecipeEditor(null);
            } else {
              selectedCatalog = null;
              catalogPreview = null;
              offerDeactivateCatalog = null;
              renderCatalogTable(activeTab);
              renderCatalogEditor(activeTab, null);
            }
          }
        }
      },
      createIcon('plus', 'sm'),
      activeTab === 'library' ? 'Thêm công thức thư viện' : 'Thêm mới'
    );

    const form = createEl(
      'form',
      {
        className: 'fridge-toolbar',
        on: {
          submit: (e) => {
            e.preventDefault();
            searchQuery = qInput.value.trim();
            statusFilter = statusSelect.value as '' | CatalogStatusDto;
            void loadList(1);
          }
        }
      },
      createEl(
        'div',
        { className: 'search-wrap' },
        createEl('span', { className: 'search-wrap__icon' }, createIcon('search', 'sm')),
        qInput
      ),
      createEl(
        'div',
        { className: 'actions' },
        statusSelect,
        createEl(
          'button',
          { className: 'btn btn--primary control primary', attrs: { type: 'submit' } },
          'Lọc'
        ),
        addBtn
      )
    );

    filterSlot.appendChild(createCard({ body: form }));
  }

  async function loadList(page = currentPage): Promise<void> {
    currentPage = page;
    clearChildren(listSlot);
    listSlot.appendChild(createSkeletonPlaceholder('Đang tải dữ liệu nền…', 4));

    try {
      if (activeTab === 'library') {
        const res = await api.listAdminRecipes({
          q: searchQuery || undefined,
          status: statusFilter || undefined,
          page: currentPage,
          pageSize: 20
        });
        if (disposed) return;
        recipeItems = res.items;
        currentPage = res.page;
        pageSize = res.pageSize;
        totalItems = res.total;
        renderRecipeTable();
        if (!selectedRecipe) {
          renderRecipeEditor(null);
        }
      } else {
        const res = await api.listAdminCatalog(activeTab, {
          q: searchQuery || undefined,
          status: statusFilter || undefined,
          page: currentPage,
          pageSize: 20
        });
        if (disposed) return;
        catalogItems = res.items;
        currentPage = res.page;
        pageSize = res.pageSize;
        totalItems = res.total;
        renderCatalogTable(activeTab);
        if (!selectedCatalog) {
          renderCatalogEditor(activeTab, null);
        }
      }
    } catch (error) {
      if (disposed) return;
      clearChildren(listSlot);
      handleActionError(error, 'Không tải được danh sách dữ liệu nền.');
    }
  }

  function buildPagination(): HTMLElement | null {
    return createPaginationBar({
      page: currentPage,
      pageSize,
      total: totalItems,
      onPageChange: (nextPage) => {
        void loadList(nextPage);
      }
    });
  }

  function renderCatalogTable(slug: CatalogTypeSlugDto): void {
    clearChildren(listSlot);
    const tabLabel = UI17_TABS.find((t) => t.id === slug)?.label ?? slug;

    if (catalogItems.length === 0) {
      listSlot.appendChild(
        createCard({
          title: `Danh sách ${tabLabel}`,
          body: createEmptyState({
            icon: 'database',
            title: 'Chưa có bản ghi phù hợp',
            description: 'Thử nới lỏng bộ lọc tìm kiếm hoặc tạo mới bản ghi ở khung bên phải.'
          })
        })
      );
      return;
    }

    const tbody = createEl('tbody');
    for (const item of catalogItems) {
      const isSelected = selectedCatalog?.ref.id === item.ref.id;
      const primaryText =
        'factor' in item
          ? `${item.code} (x${item.factor} · Rev ${item.revisionNo})`
          : item.name;
      const secondaryText = 'factor' in item ? `Mã quy đổi: ${item.code}` : `Mã: ${item.code}`;
      tbody.appendChild(
        createEl(
          'tr',
          { className: isSelected ? 'admin-row--selected' : '' },
          createEl(
            'td',
            { attrs: { 'data-label': 'Dữ liệu' } },
            createEl('div', { className: 'list-title-cell' },
              createEl('strong', {}, primaryText),
              createEl('span', { className: 'field-hint' }, secondaryText)
            )
          ),
          createEl('td', { attrs: { 'data-label': 'Phiên bản' }, className: 'tabular' }, `v${item.version}`),
          createEl(
            'td',
            { attrs: { 'data-label': 'Trạng thái' } },
            createBadge(catalogStatusLabel(item.status), item.status === 'ACTIVE' ? 'ok' : 'muted')
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Thao tác' } },
            createEl(
              'button',
              {
                className: isSelected ? 'btn btn--primary control primary' : 'btn control',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    void openCatalogDetail(slug, item.ref.id);
                  }
                }
              },
              isSelected ? 'Đang xem' : 'Chi tiết'
            )
          )
        )
      );
    }

    const table = createEl(
      'table',
      { className: 'data-table' },
      createEl(
        'thead',
        {},
        createEl(
          'tr',
          {},
          createEl('th', { attrs: { scope: 'col' } }, 'Dữ liệu'),
          createEl('th', { attrs: { scope: 'col' } }, 'Phiên bản'),
          createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái'),
          createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
        )
      ),
      tbody
    );

    listSlot.appendChild(
      createCard({
        title: `Danh sách ${tabLabel}`,
        headerRight: createBadge(`${totalItems} mục`, 'info'),
        body: table,
        footer: buildPagination()
      })
    );
  }

  async function openCatalogDetail(slug: CatalogTypeSlugDto, id: string): Promise<void> {
    try {
      const detail = await api.getAdminCatalogRecord(slug, id);
      if (disposed) return;
      selectedCatalog = detail;
      catalogPreview = null;
      offerDeactivateCatalog = null;
      renderCatalogTable(slug);
      renderCatalogEditor(slug, detail);
    } catch (error) {
      if (disposed) return;
      handleActionError(error, 'Không tải được chi tiết bản ghi.');
    }
  }

  function openDeactivateDialog(
    title: string,
    onConfirm: (reason: string) => Promise<void>,
    triggerEl?: HTMLElement
  ): void {
    closeModal();
    const reasonInput = createEl('textarea', {
      id: 'ui17-deactivate-reason',
      className: 'input',
      attrs: { rows: '3', placeholder: 'Nhập lý do ngừng sử dụng (bắt buộc)…', required: true }
    }) as HTMLTextAreaElement;
    const errorSlot = createEl('div');
    const body = createEl(
      'div',
      { className: 'stack-md' },
      createEl(
        'p',
        { className: 'note' },
        'Mục sẽ chuyển sang trạng thái Đã ngừng (INACTIVE); dữ liệu lịch sử đã tham chiếu vẫn giữ nguyên.'
      ),
      errorSlot,
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui17-deactivate-reason' } }, 'Lý do ngừng sử dụng'),
        reasonInput
      )
    );
    const submitBtn = createEl(
      'button',
      {
        className: 'btn btn--primary control primary',
        attrs: { type: 'button' },
        on: {
          click: () => {
            const reason = reasonInput.value.trim();
            if (!reason) {
              clearChildren(errorSlot);
              errorSlot.appendChild(createBanner('error', 'Vui lòng nhập lý do ngừng sử dụng.'));
              focusElement(reasonInput);
              return;
            }
            submitBtn.disabled = true;
            cancelBtn.disabled = true;
            activeModal?.setBusy(true);
            void onConfirm(reason).finally(() => {
              activeModal?.setBusy(false);
              submitBtn.disabled = false;
              cancelBtn.disabled = false;
            });
          }
        }
      },
      'Xác nhận ngừng sử dụng'
    ) as HTMLButtonElement;
    const cancelBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'button' },
        on: { click: () => closeModal() }
      },
      'Hủy'
    ) as HTMLButtonElement;
    activeModal = openModalDialog({ title, triggerEl });
    activeModal.body.appendChild(body);
    activeModal.body.appendChild(
      createEl('div', { className: 'actions dialog__actions' }, cancelBtn, submitBtn)
    );
    focusElement(reasonInput);
  }

  function renderCatalogEditor(
    slug: CatalogTypeSlugDto,
    record: CatalogRecordDetailDto | null
  ): void {
    referenceSyncListeners = [];
    clearChildren(detailSlot);
    const isEdit = record !== null;
    const tabLabel = UI17_TABS.find((t) => t.id === slug)?.label ?? slug;
    const heading = isEdit ? `Chi tiết ${record.code}` : `Tạo mới · ${tabLabel}`;

    const codeInput = createEl('input', {
      id: 'ui17-cat-code',
      className: 'input',
      attrs: { type: 'text', value: record?.code ?? '', placeholder: 'Mã chuẩn (vd: TOMATO)' }
    }) as HTMLInputElement;
    const nameInput = createEl('input', {
      id: 'ui17-cat-name',
      className: 'input',
      attrs: { type: 'text', value: record?.name ?? '', placeholder: 'Tên hiển thị' }
    }) as HTMLInputElement;

    const initialCategoryId =
      record?.ref.type === 'FOOD' ? (record as CatalogFoodDetailDto).categoryId : '';
    const categoryIdInput = createCatalogRefSelect({
      id: 'ui17-cat-category-id',
      getRecords: () => refCategories,
      currentValue: initialCategoryId,
      emptyLabel: '— Chọn nhóm thực phẩm —'
    });
    const storageGuideInput = createEl('input', {
      id: 'ui17-cat-storage-guide',
      className: 'input',
      attrs: {
        type: 'text',
        value: record && 'storageGuide' in record ? (record.storageGuide ?? '') : '',
        placeholder: 'Hướng dẫn bảo quản (tùy chọn)'
      }
    }) as HTMLInputElement;
    const safetyReviewedInput = createEl('input', {
      id: 'ui17-cat-safety',
      attrs: { type: 'checkbox' }
    }) as HTMLInputElement;
    if (record?.ref.type === 'FOOD') {
      safetyReviewedInput.checked = (record as CatalogFoodDetailDto).safetyReviewed;
    }

    const dimensionCodeInput = createEl('input', {
      id: 'ui17-cat-dimension',
      className: 'input',
      attrs: {
        type: 'text',
        value: record?.ref.type === 'UNIT' ? (record as CatalogUnitDetailDto).dimensionCode : 'MASS',
        placeholder: 'MASS | VOLUME | COUNT_*'
      }
    }) as HTMLInputElement;

    const initialFromUnitId =
      record?.ref.type === 'CONVERSION' ? (record as CatalogConversionDetailDto).fromUnitId : '';
    const fromUnitInput = createCatalogRefSelect({
      id: 'ui17-conv-from',
      getRecords: () => refUnits,
      currentValue: initialFromUnitId,
      emptyLabel: '— Chọn đơn vị nguồn —'
    });
    const initialToUnitId =
      record?.ref.type === 'CONVERSION' ? (record as CatalogConversionDetailDto).toUnitId : '';
    const toUnitInput = createCatalogRefSelect({
      id: 'ui17-conv-to',
      getRecords: () => refUnits,
      currentValue: initialToUnitId,
      emptyLabel: '— Chọn đơn vị đích —'
    });
    const factorInput = createEl('input', {
      id: 'ui17-conv-factor',
      className: 'input',
      attrs: {
        type: 'text',
        value: record?.ref.type === 'CONVERSION' ? (record as CatalogConversionDetailDto).factor : '1',
        placeholder: 'Hệ số dương (vd: 1000)'
      }
    }) as HTMLInputElement;

    const ruleKindSelect = createEl(
      'select',
      { id: 'ui17-rule-kind', className: 'input' },
      ...DIETARY_RULE_KIND_OPTIONS.map((opt) =>
        createEl('option', { attrs: { value: opt.value } }, opt.label)
      )
    ) as HTMLSelectElement;
    if (record?.ref.type === 'DIETARY_RULE') {
      ruleKindSelect.value = (record as CatalogDietaryRuleDetailDto).ruleKind;
    } else {
      ruleKindSelect.value = 'ALLERGEN';
    }
    const initialAllergenFoodId =
      record?.ref.type === 'DIETARY_RULE'
        ? ((record as CatalogDietaryRuleDetailDto).allergenFoodId ?? '')
        : '';
    const allergenFoodIdInput = createCatalogRefSelect({
      id: 'ui17-rule-allergen-food',
      getRecords: () => refFoods,
      currentValue: initialAllergenFoodId,
      emptyLabel: '— Không chọn thực phẩm gây dị ứng —'
    });
    const initialAllergenCategoryId =
      record?.ref.type === 'DIETARY_RULE'
        ? ((record as CatalogDietaryRuleDetailDto).allergenCategoryId ?? '')
        : '';
    const allergenCategoryIdInput = createCatalogRefSelect({
      id: 'ui17-rule-allergen-category',
      getRecords: () => refCategories,
      currentValue: initialAllergenCategoryId,
      emptyLabel: '— Không chọn nhóm thực phẩm gây dị ứng —'
    });
    const evaluatorKeyInput = createEl('input', {
      id: 'ui17-rule-eval',
      className: 'input',
      attrs: {
        type: 'text',
        value:
          record?.ref.type === 'DIETARY_RULE'
            ? ((record as CatalogDietaryRuleDetailDto).evaluatorKey ?? '')
            : 'ALLERGEN_FOOD',
        placeholder: 'ALLERGEN_FOOD | ALLERGEN_CATEGORY | DIET_FOOD_RULE | TASTE_FOOD_RULE'
      }
    }) as HTMLInputElement;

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
    const ruleAssessmentsContainer = createEl('div', { className: 'stack-sm' });

    const renderFoodRuleAssessmentRows = (): void => {
      clearChildren(ruleAssessmentsContainer);
      if (draftRuleAssessments.length === 0) {
        ruleAssessmentsContainer.appendChild(
          createEl(
            'p',
            { className: 'field-hint' },
            'Chưa có đánh giá quy tắc ăn uống (CONTAINS / COMPATIBLE / INCOMPATIBLE).'
          )
        );
      } else {
        draftRuleAssessments.forEach((row, idx) => {
          const ruleIdSelect = createCatalogRefSelect({
            ariaLabel: `Quy tắc dòng ${idx + 1}`,
            getRecords: () => refDietaryRules,
            currentValue: row.ruleId,
            emptyLabel: '— Chọn quy tắc ăn uống —',
            onChange: (val) => {
              row.ruleId = val;
            }
          });
          const assessmentSelect = createEl(
            'select',
            {
              className: 'input',
              attrs: { 'aria-label': `Đánh giá quy tắc dòng ${idx + 1}` },
              on: {
                change: (e) => {
                  row.assessment = (e.target as HTMLSelectElement).value as FoodRuleAssessmentDto;
                }
              }
            },
            ...FOOD_RULE_ASSESSMENT_OPTIONS.map((opt) =>
              createEl('option', { attrs: { value: opt.value } }, opt.label)
            )
          ) as HTMLSelectElement;
          assessmentSelect.value = row.assessment;
          const noteInput = createEl('input', {
            className: 'input',
            attrs: {
              type: 'text',
              value: row.evidenceNote,
              placeholder: 'Ghi chú bằng chứng (tùy chọn)',
              'aria-label': `Ghi chú bằng chứng dòng ${idx + 1}`
            },
            on: {
              input: (e) => {
                row.evidenceNote = (e.target as HTMLInputElement).value;
              }
            }
          }) as HTMLInputElement;
          const removeRowBtn = createEl(
            'button',
            {
              className: 'btn btn--sm control',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  draftRuleAssessments.splice(idx, 1);
                  renderFoodRuleAssessmentRows();
                }
              }
            },
            'Gỡ'
          );
          ruleAssessmentsContainer.appendChild(
            createEl(
              'div',
              { className: 'fields' },
              ruleIdSelect,
              assessmentSelect,
              noteInput,
              removeRowBtn
            )
          );
        });
      }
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
          ...(cleanedAssessments.length > 0 || record?.ref.type === 'FOOD'
            ? { ruleAssessments: cleanedAssessments }
            : {})
        };
      }
      if (slug === 'unit') {
        return {
          code: codeInput.value.trim(),
          name: nameInput.value.trim(),
          dimensionCode: dimensionCodeInput.value.trim()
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
        allergenCategoryId:
          ruleKind === 'ALLERGEN' ? allergenCategoryIdInput.value.trim() || null : null,
        evaluatorKey: evaluatorKeyInput.value.trim() || null
      };
    };

    const fieldsBox = createEl('div', { className: 'stack-md' });
    if (slug !== 'conversion') {
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui17-cat-code' } }, 'Mã chuẩn'),
            codeInput
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui17-cat-name' } }, 'Tên hiển thị'),
            nameInput
          )
        )
      );
    }
    if (slug === 'category') {
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-cat-storage-guide' } }, 'Hướng dẫn bảo quản'),
          storageGuideInput
        )
      );
    } else if (slug === 'food') {
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-cat-category-id' } }, 'Nhóm thực phẩm'),
          categoryIdInput
        )
      );
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-cat-storage-guide' } }, 'Hướng dẫn bảo quản'),
          storageGuideInput
        )
      );
      fieldsBox.appendChild(
        createEl(
          'label',
          { className: 'checkbox-row', attrs: { for: 'ui17-cat-safety' } },
          safetyReviewedInput,
          createEl('span', {}, 'Đã rà soát an toàn dị ứng / quy tắc')
        )
      );
      renderFoodRuleAssessmentRows();
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'subpanel stack-sm' },
          createEl(
            'div',
            { className: 'card__head' },
            createEl('strong', {}, 'Đánh giá ma trận quy tắc (FOOD_RULE)'),
            createEl(
              'button',
              {
                className: 'btn btn--sm control',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    draftRuleAssessments.push({
                      ruleId: '',
                      assessment: 'COMPATIBLE',
                      evidenceNote: ''
                    });
                    renderFoodRuleAssessmentRows();
                  }
                }
              },
              '+ Thêm đánh giá'
            )
          ),
          ruleAssessmentsContainer
        )
      );
    } else if (slug === 'unit') {
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-cat-dimension' } }, 'Đại lượng (dimensionCode)'),
          dimensionCodeInput
        )
      );
    } else if (slug === 'conversion') {
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-conv-from' } }, 'Đơn vị nguồn (fromUnitId)'),
          fromUnitInput
        )
      );
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-conv-to' } }, 'Đơn vị đích (toUnitId)'),
          toUnitInput
        )
      );
      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-conv-factor' } }, 'Hệ số quy đổi (factor)'),
          factorInput
        )
      );
    } else if (slug === 'dietary-rule') {
      const allergenFieldsGroup = createEl(
        'div',
        {
          className:
            ruleKindSelect.value === 'ALLERGEN' ? 'fields' : 'fields is-hidden'
        },
        createEl(
          'div',
          { className: 'field-group' },
          createEl(
            'label',
            { attrs: { for: 'ui17-rule-allergen-food' } },
            'Thực phẩm dị ứng (allergenFoodId)'
          ),
          allergenFoodIdInput
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl(
            'label',
            { attrs: { for: 'ui17-rule-allergen-category' } },
            'Nhóm thực phẩm dị ứng (allergenCategoryId)'
          ),
          allergenCategoryIdInput
        )
      );

      ruleKindSelect.addEventListener('change', () => {
        if (ruleKindSelect.value === 'ALLERGEN') {
          allergenFieldsGroup.classList.remove('is-hidden');
        } else {
          allergenFieldsGroup.classList.add('is-hidden');
        }
      });

      fieldsBox.appendChild(
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui17-rule-kind' } }, 'Loại quy tắc'),
            ruleKindSelect
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui17-rule-eval' } }, 'Evaluator key'),
            evaluatorKeyInput
          )
        )
      );
      fieldsBox.appendChild(allergenFieldsGroup);
      fieldsBox.appendChild(
        createEl(
          'p',
          { className: 'field-hint' },
          'Với quy tắc ALLERGEN, chỉ chọn tối đa một trong hai trường allergenFoodId hoặc allergenCategoryId.'
        )
      );
    }

    const previewSlot = createEl('div');
    const renderCatalogPreviewSlot = (): void => {
      clearChildren(previewSlot);
      if (!catalogPreview) {
        return;
      }
      previewSlot.appendChild(
        createEl(
          'div',
          { className: 'preview-box' },
          createEl(
            'div',
            { className: 'preview-box__head' },
            createBadge('Xem trước — chưa lưu', 'info', 'info'),
            createBadge(
              catalogPreview.canDelete ? 'Chưa bị tham chiếu · Có thể xóa' : 'Đang tham chiếu · Chỉ ngừng sử dụng',
              catalogPreview.canDelete ? 'ok' : 'warn'
            )
          ),
          createEl(
            'div',
            { className: 'detail-kv' },
            createEl(
              'div',
              { className: 'detail-kv__item' },
              createEl('span', { className: 'detail-kv__label' }, 'Số tham chiếu hiện tại'),
              createEl('span', { className: 'detail-kv__val tabular' }, String(catalogPreview.referenceCount))
            ),
            createEl(
              'div',
              { className: 'detail-kv__item' },
              createEl('span', { className: 'detail-kv__label' }, 'Tạo revision mới'),
              createEl('span', { className: 'detail-kv__val' }, catalogPreview.newRevision ? 'Có' : 'Không')
            )
          ),
          ...catalogPreview.warnings.map((w) => createEl('p', { className: 'field-hint' }, `• ${w}`))
        )
      );
    };
    renderCatalogPreviewSlot();

    const validateCurrentCatalogForm = (): string | null => {
      if (slug === 'food' && !categoryIdInput.value.trim()) {
        return 'Vui lòng chọn nhóm thực phẩm.';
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
          allergenFoodId:
            ruleKindSelect.value === 'ALLERGEN' ? allergenFoodIdInput.value : '',
          allergenCategoryId:
            ruleKindSelect.value === 'ALLERGEN' ? allergenCategoryIdInput.value : ''
        });
        return Object.values(errs)[0] ?? null;
      }
      return null;
    };

    const previewBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'button' },
        on: {
          click: () => {
            void (async () => {
              const formErr = validateCurrentCatalogForm();
              if (formErr) {
                showStatus('error', formErr);
                return;
              }
              try {
                const payload = buildPayload();
                const preview = await api.previewAdminCatalogChange(
                  slug,
                  buildFlatCatalogPreviewInput(payload, record)
                );
                if (disposed) return;
                catalogPreview = preview;
                renderCatalogPreviewSlot();
              } catch (error) {
                if (disposed) return;
                handleActionError(error, 'Không xem trước được tác động.');
              }
            })();
          }
        }
      },
      createIcon('eye', 'sm'),
      'Xem trước tác động'
    );

    const saveBtn = createEl(
      'button',
      {
        className: 'btn btn--primary control primary',
        attrs: { type: 'button' },
        on: {
          click: () => {
            void (async () => {
              const formErr = validateCurrentCatalogForm();
              if (formErr) {
                showStatus('error', formErr);
                return;
              }
              try {
                const payload = buildPayload();
                if (record) {
                  const updatePayload: CatalogUpdateInputDto = {
                    ...payload,
                    expectedVersion: record.version
                  };
                  const updated = await api.updateAdminCatalogRecord(
                    slug,
                    record.ref.id,
                    updatePayload
                  );
                  if (disposed) return;
                  selectedCatalog = updated;
                  catalogPreview = null;
                  showStatus('success', `Đã cập nhật ${updated.code} (v${updated.version}).`);
                  await Promise.all([loadList(currentPage), loadReferenceOptions()]);
                  renderCatalogEditor(slug, updated);
                } else {
                  const created = await api.createAdminCatalogRecord(slug, payload);
                  if (disposed) return;
                  selectedCatalog = created;
                  catalogPreview = null;
                  showStatus('success', `Đã tạo ${created.code} (v${created.version}).`);
                  await Promise.all([loadList(1), loadReferenceOptions()]);
                  renderCatalogEditor(slug, created);
                }
              } catch (error) {
                if (disposed) return;
                handleActionError(error, 'Lưu bản ghi thất bại.');
              }
            })();
          }
        }
      },
      isEdit ? 'Lưu cập nhật' : 'Tạo mới'
    );

    const actionsBar = createEl('div', { className: 'actions' }, previewBtn, saveBtn);

    const triggerCatalogDeactivate = (targetRecord: CatalogRecordDetailDto, trigger?: HTMLElement): void => {
      openDeactivateDialog(
        `Ngừng sử dụng ${targetRecord.code}`,
        async (reason) => {
          try {
            const updated = await api.deactivateAdminCatalogRecord(slug, targetRecord.ref.id, {
              expectedVersion: targetRecord.version,
              reason
            });
            if (disposed) return;
            closeModal();
            selectedCatalog = updated;
            offerDeactivateCatalog = null;
            showStatus('success', `Đã ngừng sử dụng ${updated.code}.`);
            await Promise.all([loadList(currentPage), loadReferenceOptions()]);
            renderCatalogEditor(slug, updated);
          } catch (error) {
            if (disposed) return;
            closeModal();
            handleActionError(error, 'Không thể ngừng sử dụng.');
          }
        },
        trigger
      );
    };

    if (record && record.status === 'ACTIVE') {
      const deactivateBtn = createEl(
        'button',
        {
          className: 'btn control',
          attrs: { type: 'button' },
          on: { click: () => triggerCatalogDeactivate(record, deactivateBtn) }
        },
        createIcon('lock', 'sm'),
        'Ngừng sử dụng'
      );
      actionsBar.appendChild(deactivateBtn);
    }

    if (record) {
      actionsBar.appendChild(
        createEl(
          'button',
          {
            className: 'btn btn--danger control danger',
            attrs: { type: 'button' },
            on: {
              click: () => {
                void (async () => {
                  try {
                    await api.deleteAdminCatalogRecord(slug, record.ref.id, record.version);
                    if (disposed) return;
                    selectedCatalog = null;
                    catalogPreview = null;
                    offerDeactivateCatalog = null;
                    showStatus('success', `Đã xóa bản ghi ${record.code}.`);
                    await Promise.all([loadList(currentPage), loadReferenceOptions()]);
                    renderCatalogEditor(slug, null);
                  } catch (error) {
                    if (disposed) return;
                    if (error instanceof ApiHttpError && error.status === 409) {
                      offerDeactivateCatalog = record;
                      const offerBtn =
                        record.status === 'ACTIVE'
                          ? createEl(
                              'button',
                              {
                                className: 'btn btn--primary control primary',
                                attrs: { type: 'button' },
                                on: {
                                  click: () => triggerCatalogDeactivate(record, offerBtn)
                                }
                              },
                              'Chủ động chọn Ngừng sử dụng'
                            )
                          : undefined;
                      showStatus('warn', error.message, offerBtn);
                      renderCatalogEditor(slug, record);
                      return;
                    }
                    handleActionError(error, 'Xóa bản ghi thất bại.');
                  }
                })();
              }
            }
          },
          createIcon('trash', 'sm'),
          'Xóa'
        )
      );
    }

    const offerNote =
      offerDeactivateCatalog && offerDeactivateCatalog.ref.id === record?.ref.id
        ? createEl(
            'div',
            { className: 'diff-box' },
            createEl('strong', {}, 'Không thể xóa vì bản ghi đang được tham chiếu (409)'),
            createEl(
              'p',
              {},
              'Hệ thống không tự động chuyển sang ngừng sử dụng. Hãy chủ động bấm "Ngừng sử dụng" nếu muốn khóa dùng mới mà vẫn bảo toàn dữ liệu lịch sử.'
            )
          )
        : null;

    const headerBadges = isEdit
      ? createEl(
          'div',
          { className: 'meta-line' },
          createBadge(catalogStatusLabel(record.status), record.status === 'ACTIVE' ? 'ok' : 'muted'),
          createBadge(`v${record.version}`, 'info')
        )
      : createBadge('Tạo mới', 'info');

    detailSlot.appendChild(
      createCard({
        title: heading,
        subtitle: isEdit ? `Mã định danh: ${record.ref.id}` : `Nhập thông tin chuẩn cho ${tabLabel.toLowerCase()}.`,
        headerRight: headerBadges,
        body: [fieldsBox, previewSlot, offerNote],
        footer: actionsBar
      })
    );
  }

  function renderRecipeTable(): void {
    clearChildren(listSlot);
    if (recipeItems.length === 0) {
      listSlot.appendChild(
        createCard({
          title: 'Thư viện công thức',
          body: createEmptyState({
            icon: 'book-open',
            title: 'Chưa có công thức thư viện phù hợp',
            description: 'Thử điều chỉnh bộ lọc hoặc xuất bản công thức thư viện mới ở khung bên phải.'
          })
        })
      );
      return;
    }

    const tbody = createEl('tbody');
    for (const item of recipeItems) {
      const isSelected = selectedRecipe?.recipeId === item.recipeId;
      tbody.appendChild(
        createEl(
          'tr',
          { className: isSelected ? 'admin-row--selected' : '' },
          createEl(
            'td',
            { attrs: { 'data-label': 'Công thức' } },
            createEl(
              'div',
              { className: 'list-title-cell' },
              createEl('strong', {}, item.title),
              createEl(
                'span',
                { className: 'field-hint mono' },
                `Rev ID: ${item.currentRevisionId.slice(0, 8)}`
              )
            )
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Phiên bản' }, className: 'tabular' },
            `Rev ${item.revisionNo} (v${item.version})`
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Trạng thái' } },
            createBadge(catalogStatusLabel(item.status), item.status === 'ACTIVE' ? 'ok' : 'muted')
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Thao tác' } },
            createEl(
              'button',
              {
                className: isSelected ? 'btn btn--primary control primary' : 'btn control',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    void openRecipeDetail(item.recipeId);
                  }
                }
              },
              isSelected ? 'Đang xem' : 'Chi tiết'
            )
          )
        )
      );
    }

    const table = createEl(
      'table',
      { className: 'data-table' },
      createEl(
        'thead',
        {},
        createEl(
          'tr',
          {},
          createEl('th', { attrs: { scope: 'col' } }, 'Công thức'),
          createEl('th', { attrs: { scope: 'col' } }, 'Phiên bản'),
          createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái'),
          createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
        )
      ),
      tbody
    );

    listSlot.appendChild(
      createCard({
        title: 'Thư viện công thức',
        headerRight: createBadge(`${totalItems} công thức`, 'info'),
        body: table,
        footer: buildPagination()
      })
    );
  }

  async function openRecipeDetail(recipeId: string): Promise<void> {
    try {
      const detail = await api.getAdminRecipe(recipeId);
      if (disposed) return;
      selectedRecipe = detail;
      recipePreview = null;
      offerDeactivateRecipe = null;
      renderRecipeTable();
      renderRecipeEditor(detail);
    } catch (error) {
      if (disposed) return;
      handleActionError(error, 'Không tải được chi tiết công thức thư viện.');
    }
  }

  function renderRecipeEditor(recipe: RecipeLibraryDetailDto | null): void {
    referenceSyncListeners = [];
    clearChildren(detailSlot);
    const isEdit = recipe !== null;
    const titleInput = createEl('input', {
      id: 'ui17-rec-title',
      className: 'input',
      attrs: { type: 'text', value: recipe?.title ?? '', placeholder: 'Tên công thức thư viện (CURATED)' }
    }) as HTMLInputElement;
    const servingsInput = createEl('input', {
      id: 'ui17-rec-servings',
      className: 'input',
      attrs: { type: 'text', value: recipe?.baseServings ?? '2', placeholder: '2' }
    }) as HTMLInputElement;

    interface DraftRecipeIngredientRow {
      foodId: string;
      quantity: string;
      conversionId: string;
    }
    const draftIngredients: DraftRecipeIngredientRow[] =
      recipe && recipe.ingredients.length > 0
        ? recipe.ingredients.map((i) => ({
            foodId: i.foodId,
            quantity: i.quantity,
            conversionId: i.conversionId
          }))
        : [{ foodId: refFoods[0]?.ref.id ?? '', quantity: '', conversionId: refConversions[0]?.ref.id ?? '' }];

    const ingredientsContainer = createEl('div', { id: 'ui17-rec-ingredients-list', className: 'stack-sm' });
    const renderIngredientRows = (): void => {
      clearChildren(ingredientsContainer);
      if (draftIngredients.length === 0) {
        ingredientsContainer.appendChild(
          createEl('p', { className: 'field-hint' }, 'Chưa có nguyên liệu nào. Nhấn "+ Thêm nguyên liệu".')
        );
        return;
      }
      draftIngredients.forEach((row, idx) => {
        const foodSelect = createCatalogRefSelect({
          id: `ui17-rec-ing-food-${idx}`,
          ariaLabel: `Thực phẩm nguyên liệu ${idx + 1}`,
          getRecords: () => refFoods,
          currentValue: row.foodId,
          emptyLabel: '— Chọn thực phẩm —',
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
            placeholder: 'Định lượng (vd: 200)',
            'aria-label': `Định lượng nguyên liệu ${idx + 1}`
          },
          on: {
            input: (e) => {
              row.quantity = (e.target as HTMLInputElement).value;
            }
          }
        }) as HTMLInputElement;
        const convSelect = createCatalogRefSelect({
          id: `ui17-rec-ing-conv-${idx}`,
          ariaLabel: `Đơn vị nguyên liệu ${idx + 1}`,
          getRecords: () => refConversions,
          currentValue: row.conversionId,
          emptyLabel: '— Chọn đơn vị quy đổi —',
          onChange: (val) => {
            row.conversionId = val;
          }
        });
        const removeBtn = createEl(
          'button',
          {
            className: 'btn btn--sm control',
            attrs: { type: 'button', 'aria-label': `Gỡ nguyên liệu ${idx + 1}` },
            on: {
              click: () => {
                draftIngredients.splice(idx, 1);
                renderIngredientRows();
              }
            }
          },
          'Gỡ'
        );
        ingredientsContainer.appendChild(
          createEl('div', { className: 'fields' }, foodSelect, qtyInput, convSelect, removeBtn)
        );
      });
    };
    renderIngredientRows();

    const stepsText = createEl('textarea', {
      id: 'ui17-rec-steps',
      className: 'input',
      attrs: { rows: '4', placeholder: 'Mỗi dòng một bước thực hiện' }
    }) as HTMLTextAreaElement;
    stepsText.value = recipe ? recipe.steps.map((s) => s.instruction).join('\n') : '';

    const buildDraft = (): RecipeDraftCommandDto => {
      const ingredients = draftIngredients
        .filter((row) => row.foodId.trim() || row.quantity.trim() || row.conversionId.trim())
        .map((row) => ({
          foodId: row.foodId.trim(),
          quantity: row.quantity.trim(),
          conversionId: row.conversionId.trim()
        }));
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

    const recipePreviewSlot = createEl('div');
    const renderRecipePreviewSlot = (): void => {
      clearChildren(recipePreviewSlot);
      if (!recipePreview) {
        return;
      }
      recipePreviewSlot.appendChild(
        createEl(
          'div',
          { className: 'preview-box' },
          createEl(
            'div',
            { className: 'preview-box__head' },
            createBadge('Xem trước — chưa lưu', 'info', 'info'),
            createBadge(
              `${recipePreview.normalizedIngredients.length} nguyên liệu đã chuẩn hóa`,
              'ok'
            )
          ),
          createEl(
            'p',
            { className: 'field-hint' },
            'Bản xem trước chỉ kiểm tra hợp lệ và chuẩn hóa đơn vị; chưa lưu hoặc xuất bản revision mới.'
          ),
          ...recipePreview.warnings.map((w) => createEl('p', { className: 'field-hint' }, `• ${w}`))
        )
      );
    };
    renderRecipePreviewSlot();

    const previewBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'button' },
        on: {
          click: () => {
            void (async () => {
              const draft = buildDraft();
              const errs = validateLibraryRecipeDraft(draft);
              const firstErr = Object.values(errs)[0];
              if (firstErr) {
                showStatus('error', firstErr);
                return;
              }
              try {
                const res = await api.previewAdminRecipe({
                  ...draft,
                  targetId: recipe?.recipeId ?? null,
                  expectedVersion: recipe?.version ?? null
                });
                if (disposed) return;
                recipePreview = res;
                renderRecipePreviewSlot();
              } catch (error) {
                if (disposed) return;
                handleActionError(error, 'Xem trước công thức thất bại.');
              }
            })();
          }
        }
      },
      createIcon('eye', 'sm'),
      'Xem trước công thức'
    );

    const publishBtn = createEl(
      'button',
      {
        className: 'btn btn--primary control primary',
        attrs: { type: 'button' },
        on: {
          click: () => {
            void (async () => {
              const draft = buildDraft();
              const errs = validateLibraryRecipeDraft(draft);
              const firstErr = Object.values(errs)[0];
              if (firstErr) {
                showStatus('error', firstErr);
                return;
              }
              try {
                if (recipe) {
                  const updated = await api.publishAdminRecipeRevision(recipe.recipeId, {
                    ...draft,
                    expectedVersion: recipe.version
                  });
                  if (disposed) return;
                  selectedRecipe = updated;
                  recipePreview = null;
                  showStatus('success', `Đã xuất bản revision mới (${updated.revisionNo}) cho "${updated.title}".`);
                  await loadList(currentPage);
                  renderRecipeEditor(updated);
                } else {
                  const created = await api.publishAdminRecipe(draft);
                  if (disposed) return;
                  selectedRecipe = created;
                  recipePreview = null;
                  showStatus('success', `Đã xuất bản công thức thư viện "${created.title}".`);
                  await loadList(1);
                  renderRecipeEditor(created);
                }
              } catch (error) {
                if (disposed) return;
                handleActionError(error, 'Xuất bản công thức thất bại.');
              }
            })();
          }
        }
      },
      isEdit ? 'Xuất bản revision mới' : 'Xuất bản công thức'
    );

    const actionsBar = createEl('div', { className: 'actions' }, previewBtn, publishBtn);

    const triggerRecipeDeactivate = (targetRecipe: RecipeLibraryDetailDto, trigger?: HTMLElement): void => {
      openDeactivateDialog(
        `Ngừng công thức "${targetRecipe.title}"`,
        async (reason) => {
          try {
            await api.deactivateAdminRecipe(targetRecipe.recipeId, {
              expectedVersion: targetRecipe.version,
              reason
            });
            if (disposed) return;
            closeModal();
            const reloaded = await api.getAdminRecipe(targetRecipe.recipeId);
            selectedRecipe = reloaded;
            offerDeactivateRecipe = null;
            showStatus('success', `Đã ngừng sử dụng công thức "${reloaded.title}".`);
            await loadList(currentPage);
            renderRecipeEditor(reloaded);
          } catch (error) {
            if (disposed) return;
            closeModal();
            handleActionError(error, 'Ngừng công thức thất bại.');
          }
        },
        trigger
      );
    };

    if (recipe && recipe.status === 'ACTIVE') {
      const deactivateBtn = createEl(
        'button',
        {
          className: 'btn control',
          attrs: { type: 'button' },
          on: { click: () => triggerRecipeDeactivate(recipe, deactivateBtn) }
        },
        createIcon('lock', 'sm'),
        'Ngừng sử dụng'
      );
      actionsBar.appendChild(deactivateBtn);
    }

    if (recipe) {
      actionsBar.appendChild(
        createEl(
          'button',
          {
            className: 'btn btn--danger control danger',
            attrs: { type: 'button' },
            on: {
              click: () => {
                void (async () => {
                  try {
                    await api.deleteAdminRecipe(recipe.recipeId, recipe.version);
                    if (disposed) return;
                    selectedRecipe = null;
                    recipePreview = null;
                    offerDeactivateRecipe = null;
                    showStatus('success', `Đã xóa công thức "${recipe.title}".`);
                    await loadList(currentPage);
                    renderRecipeEditor(null);
                  } catch (error) {
                    if (disposed) return;
                    if (error instanceof ApiHttpError && error.status === 409) {
                      offerDeactivateRecipe = recipe;
                      const offerBtn =
                        recipe.status === 'ACTIVE'
                          ? createEl(
                              'button',
                              {
                                className: 'btn btn--primary control primary',
                                attrs: { type: 'button' },
                                on: {
                                  click: () => triggerRecipeDeactivate(recipe, offerBtn)
                                }
                              },
                              'Chủ động chọn Ngừng sử dụng'
                            )
                          : undefined;
                      showStatus('warn', error.message, offerBtn);
                      renderRecipeEditor(recipe);
                      return;
                    }
                    handleActionError(error, 'Xóa công thức thất bại.');
                  }
                })();
              }
            }
          },
          createIcon('trash', 'sm'),
          'Xóa'
        )
      );
    }

    const offerNote =
      offerDeactivateRecipe && offerDeactivateRecipe.recipeId === recipe?.recipeId
        ? createEl(
            'div',
            { className: 'diff-box' },
            createEl('strong', {}, 'Công thức đang được tham chiếu nên không thể xóa (409)'),
            createEl(
              'p',
              {},
              'Hãy chủ động chọn "Ngừng sử dụng" để khóa dùng mới trong khi vẫn bảo toàn các kế hoạch lịch sử.'
            )
          )
        : null;

    const fieldsStack = createEl(
      'div',
      { className: 'stack-md' },
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-rec-title' } }, 'Tên công thức'),
          titleInput
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui17-rec-servings' } }, 'Khẩu phần gốc'),
          servingsInput
        )
      ),
      createEl(
        'div',
        { className: 'subpanel stack-sm' },
        createEl(
          'div',
          { className: 'card__head' },
          createEl('strong', {}, 'Danh sách nguyên liệu'),
          createEl(
            'button',
            {
              id: 'ui17-rec-add-ing-btn',
              className: 'btn btn--sm control',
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
            '+ Thêm nguyên liệu'
          )
        ),
        ingredientsContainer
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui17-rec-steps' } }, 'Các bước thực hiện (mỗi dòng 1 bước)'),
        stepsText
      )
    );

    const headerBadges = isEdit
      ? createEl(
          'div',
          { className: 'meta-line' },
          createBadge(catalogStatusLabel(recipe.status), recipe.status === 'ACTIVE' ? 'ok' : 'muted'),
          createBadge(`Rev ${recipe.revisionNo} · v${recipe.version}`, 'info')
        )
      : createBadge('Tạo mới', 'info');

    detailSlot.appendChild(
      createCard({
        title: isEdit ? recipe.title : 'Thêm công thức thư viện',
        subtitle: isEdit ? `Mã công thức: ${recipe.recipeId}` : 'Xuất bản công thức chuẩn hóa vào thư viện dùng chung.',
        headerRight: headerBadges,
        body: [fieldsStack, recipePreviewSlot, offerNote],
        footer: actionsBar
      })
    );
  }

  renderTabs();
  renderFilters();
  void loadReferenceOptions();
  void loadList(1);

  return () => {
    disposed = true;
    closeModal();
  };
}
