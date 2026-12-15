/**
 * UI-18 Kiểm duyệt nội dung (TKCT-BT-1.0, UC-14 A5/A6/E2/E3, ST-41, M01–M03), giao diện v4
 * (mockup-v4 admin-moderation.html, T08). Màn mặc định của admin.
 * - Hàng đợi dạng dòng phẳng, lọc trạng thái (mặc định Chờ kiểm duyệt) và loại nguồn.
 * - Chi tiết: chữ người dùng gõ và đoạn ngữ cảnh hiện bằng textContent (0 innerHTML).
 * - Ba quyết định (M03): Chuẩn hoá về mục có sẵn (nút chính, chọn mục từ danh mục, không gõ mã),
 *   Giữ như người dùng gõ (APPROVED, không công khai), Từ chối (qua hộp xác nhận, bắt buộc lý do).
 * - 409 tải lại chi tiết và hàng đợi, không tự gửi lại. Không hiện lời của máy chủ (AC-12).
 */

import {
  ApiHttpError,
  type ApiClient,
  type CatalogRecordDetailDto,
  type CatalogTypeSlugDto,
  type ModerationCaseDetailDto,
  type ModerationCaseStatusDto,
  type ModerationCaseViewDto,
  type ModerationDecisionCommandDto,
  type ModerationDecisionTypeDto,
  type ModerationStandardTypeDto,
  type ModerationTargetTypeDto
} from './api-client.js';
import {
  adminErrorText,
  adminField,
  createAdminPage,
  createAdminTable,
  createAdminTools,
  createEmptyRow,
  createFacts,
  createStatusCell,
  formatAdminTime,
  openReasonDialog,
  showAdminFlash
} from './admin-kit.js';
import { createPaginationBar, createSkeletonPlaceholder } from './components.js';
import { clearChildren, createEl, type ModalDialogHandle } from './dom-safe.js';
import { createButton } from './ui-kit.js';

export function moderationTargetTypeLabel(type: ModerationTargetTypeDto): string {
  switch (type) {
    case 'SHOPPING_ITEM':
      return 'Mặt hàng danh sách';
    case 'INVENTORY_LOT':
      return 'Đồ trong tủ lạnh';
    case 'RECIPE_VERSION':
      return 'Công thức';
    case 'FAMILY_GROUP':
      return 'Nhóm gia đình';
    case 'USER_CONSTRAINT':
      return 'Hồ sơ ăn uống';
  }
}

export function moderationStatusLabel(status: ModerationCaseStatusDto): string {
  switch (status) {
    case 'PENDING':
      return 'Chờ kiểm duyệt';
    case 'APPROVED':
      return 'Đã duyệt';
    case 'STANDARDIZED':
      return 'Đã chuẩn hoá';
    case 'REJECTED':
      return 'Đã từ chối';
  }
}

function moderationStatusTone(status: ModerationCaseStatusDto): 'soon' | 'ok' | 'later' {
  if (status === 'PENDING') return 'soon';
  if (status === 'REJECTED') return 'later';
  return 'ok';
}

export function validateModerationDecisionInput(input: {
  readonly decision: ModerationDecisionTypeDto;
  readonly standardType: ModerationStandardTypeDto | '';
  readonly standardId: string;
  readonly reason: string;
}): string | null {
  if (input.decision === 'STANDARDIZED') {
    if (!input.standardType || !input.standardId.trim()) {
      return 'Chọn mục có sẵn để chuẩn hoá về.';
    }
  }
  if (input.decision === 'REJECTED') {
    if (input.reason.trim().length === 0) {
      return 'Nhập lý do từ chối.';
    }
  }
  return null;
}

const STANDARD_TYPES: readonly {
  readonly value: ModerationStandardTypeDto;
  readonly label: string;
  readonly slug: CatalogTypeSlugDto;
}[] = [
  { value: 'FOOD', label: 'Thực phẩm', slug: 'food' },
  { value: 'UNIT', label: 'Đơn vị', slug: 'unit' },
  { value: 'DIETARY_RULE', label: 'Quy tắc ăn uống', slug: 'dietary-rule' }
];

const TARGET_TYPES: readonly ModerationTargetTypeDto[] = [
  'SHOPPING_ITEM',
  'INVENTORY_LOT',
  'RECIPE_VERSION',
  'FAMILY_GROUP',
  'USER_CONSTRAINT'
];

export interface Ui18MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
}

export function mountUi18Moderation(options: Ui18MountOptions): () => void {
  const { container, api } = options;
  let disposed = false;
  let activeModal: ModalDialogHandle | null = null;

  let statusFilter: ModerationCaseStatusDto = 'PENDING';
  let targetTypeFilter: '' | ModerationTargetTypeDto = '';
  let currentPage = 1;
  let pageSize = 20;
  let totalCases = 0;
  let cases: readonly ModerationCaseViewDto[] = [];
  let selectedDetail: ModerationCaseDetailDto | null = null;

  /** Mục chuẩn đang dùng (ACTIVE) theo loại, tải khi cần. */
  const standardOptions = new Map<ModerationStandardTypeDto, readonly CatalogRecordDetailDto[]>();

  const page = createAdminPage({
    title: 'Kiểm duyệt',
    note: '',
    emptyDetail: 'Chọn một mục để xử lý.'
  });
  clearChildren(container);
  container.appendChild(page.root);

  function closeModal(): void {
    activeModal?.close(false);
    activeModal = null;
  }

  function renderTools(): void {
    clearChildren(page.tools);
    page.tools.appendChild(
      createAdminTools({
        filters: [
          {
            id: 'ui18-filter-status',
            label: 'Trạng thái',
            value: statusFilter,
            options: (['PENDING', 'APPROVED', 'STANDARDIZED', 'REJECTED'] as const).map((s) => ({
              value: s,
              label: moderationStatusLabel(s)
            }))
          },
          {
            id: 'ui18-filter-target',
            label: 'Loại',
            value: targetTypeFilter,
            options: [
              { value: '', label: 'Mọi loại' },
              ...TARGET_TYPES.map((t) => ({ value: t, label: moderationTargetTypeLabel(t) }))
            ]
          }
        ],
        onApply: ({ filters }) => {
          statusFilter = (filters[0] ?? 'PENDING') as ModerationCaseStatusDto;
          targetTypeFilter = (filters[1] ?? '') as '' | ModerationTargetTypeDto;
          page.detail.close();
          void loadQueue(1);
        }
      })
    );
  }

  async function loadQueue(nextPage = currentPage): Promise<void> {
    currentPage = nextPage;
    clearChildren(page.list);
    page.list.appendChild(createSkeletonPlaceholder('Đang tải hàng đợi…', 4));
    try {
      const res = await api.listModerationCases({
        status: statusFilter,
        targetType: targetTypeFilter || undefined,
        page: currentPage,
        pageSize: 20
      });
      if (disposed) return;
      cases = res.items;
      currentPage = res.page;
      pageSize = res.pageSize;
      totalCases = res.total;
      page.setNote(
        statusFilter === 'PENDING'
          ? totalCases > 0
            ? `${totalCases} mục người dùng gõ tự do đang chờ`
            : 'Không có mục nào đang chờ'
          : ''
      );
      renderQueue();
    } catch (error) {
      if (disposed) return;
      clearChildren(page.list);
      const text = adminErrorText(error, 'Chưa tải được hàng đợi kiểm duyệt.');
      if (text) showAdminFlash(page.flash, 'error', text);
    }
  }

  function renderQueue(): void {
    clearChildren(page.list);
    if (cases.length === 0) {
      page.list.appendChild(createEmptyRow('Không có mục nào khớp bộ lọc.'));
      return;
    }
    page.list.appendChild(
      createAdminTable({
        caption: 'Hàng đợi kiểm duyệt',
        columns: [{ label: 'Nội dung' }, { label: 'Loại' }, { label: 'Gửi ngày' }, { label: 'Trạng thái', minor: true }],
        rows: cases.map((c) => ({
          key: c.caseId,
          title: c.rawValue,
          cells: [
            moderationTargetTypeLabel(c.targetType),
            formatAdminTime(c.submittedAt, false),
            createStatusCell(moderationStatusTone(c.status), moderationStatusLabel(c.status))
          ],
          selected: selectedDetail?.caseId === c.caseId,
          onOpen: () => void openCaseDetail(c.caseId)
        }))
      })
    );
    const pager = createPaginationBar({
      page: currentPage,
      pageSize,
      total: totalCases,
      onPageChange: (next) => void loadQueue(next)
    });
    if (pager) page.list.appendChild(pager);
  }

  async function loadStandardOptions(type: ModerationStandardTypeDto): Promise<readonly CatalogRecordDetailDto[]> {
    const cached = standardOptions.get(type);
    if (cached) return cached;
    const slug = STANDARD_TYPES.find((t) => t.value === type)?.slug ?? 'food';
    try {
      const res = await api.listAdminCatalog(slug, { status: 'ACTIVE', page: 1, pageSize: 100 });
      standardOptions.set(type, res.items);
      return res.items;
    } catch (error) {
      if (!disposed) {
        const text = adminErrorText(error, 'Chưa tải được danh mục để chọn mục chuẩn. Thử mở lại mục này.');
        if (text) showAdminFlash(page.flash, 'error', text);
      }
      return [];
    }
  }

  async function openCaseDetail(caseId: string, notice?: string): Promise<void> {
    try {
      const detail = await api.getModerationCase(caseId);
      if (disposed) return;
      selectedDetail = detail;
      const firstType = detail.suggestions[0]?.type ?? 'FOOD';
      await loadStandardOptions(firstType);
      if (disposed) return;
      renderQueue();
      renderDetail(notice);
    } catch (error) {
      if (disposed) return;
      if (notice) page.detail.close();
      const text = adminErrorText(error, 'Chưa mở được mục này.');
      if (text) showAdminFlash(page.flash, 'error', text);
    }
  }

  function renderDetail(notice?: string): void {
    const detail = selectedDetail;
    if (!detail) return;
    const isPending = detail.status === 'PENDING';
    const formFlash = createEl('div', { className: 'adm-detail__flash' });
    const firstSuggestion = detail.suggestions[0];

    const typeSelect = createEl(
      'select',
      { id: 'ui18-std-type', className: 'input', attrs: { disabled: !isPending } },
      ...STANDARD_TYPES.map((t) => createEl('option', { attrs: { value: t.value } }, t.label))
    );
    typeSelect.value = firstSuggestion?.type ?? 'FOOD';

    const idSelect = createEl('select', { id: 'ui18-std-id', className: 'input', attrs: { disabled: !isPending } });
    const fillIdSelect = (type: ModerationStandardTypeDto, preferId: string): void => {
      clearChildren(idSelect);
      idSelect.appendChild(createEl('option', { attrs: { value: '' } }, 'Chọn mục'));
      const records = standardOptions.get(type) ?? [];
      const seen = new Set<string>();
      for (const s of detail.suggestions.filter((x) => x.type === type)) {
        seen.add(s.id);
        idSelect.appendChild(createEl('option', { attrs: { value: s.id } }, `${s.label} (gợi ý)`));
      }
      for (const rec of records) {
        if (seen.has(rec.ref.id)) continue;
        idSelect.appendChild(createEl('option', { attrs: { value: rec.ref.id } }, rec.name));
      }
      idSelect.value = preferId;
    };
    fillIdSelect(typeSelect.value as ModerationStandardTypeDto, firstSuggestion?.id ?? '');
    typeSelect.addEventListener('change', () => {
      const type = typeSelect.value as ModerationStandardTypeDto;
      void loadStandardOptions(type).then(() => {
        if (!disposed) fillIdSelect(type, '');
      });
    });

    const noteInput = createEl('textarea', {
      id: 'ui18-reason',
      className: 'input',
      attrs: { rows: '2', disabled: !isPending, placeholder: 'Tuỳ chọn' }
    });

    const submit = async (
      decision: ModerationDecisionTypeDto,
      reason: string,
      btn: HTMLButtonElement | null
    ): Promise<string | null> => {
      const standardType = typeSelect.value as ModerationStandardTypeDto;
      const standardId = idSelect.value.trim();
      const validationError = validateModerationDecisionInput({ decision, standardType, standardId, reason });
      if (validationError) return validationError;
      const cmd: ModerationDecisionCommandDto = {
        expectedVersion: detail.version,
        decision,
        standard: decision === 'STANDARDIZED' ? { type: standardType, id: standardId } : null,
        reason: reason.trim() || null
      };
      if (btn) btn.disabled = true;
      try {
        const updated = await api.decideModerationCase(detail.caseId, cmd);
        if (disposed) return null;
        selectedDetail = null;
        page.detail.close();
        const label =
          detail.suggestions.find((s) => s.id === standardId)?.label ??
          standardOptions.get(standardType)?.find((r) => r.ref.id === standardId)?.name ??
          '';
        showAdminFlash(
          page.flash,
          'success',
          updated.status === 'STANDARDIZED'
            ? `Đã chuẩn hoá "${detail.rawValue}"${label ? ` về ${label}` : ''}.`
            : updated.status === 'REJECTED'
              ? 'Đã từ chối. Người gửi vẫn thấy chữ họ gõ trong danh sách của mình.'
              : 'Đã duyệt, giữ nguyên như người dùng gõ.'
        );
        await loadQueue(currentPage);
        return null;
      } catch (error) {
        if (disposed) return null;
        const text = adminErrorText(error, 'Chưa lưu được quyết định.');
        if (error instanceof ApiHttpError && error.status === 409) {
          // Khung cũ sẽ bị vẽ lại: câu báo đi vào khung MỚI, hộp lý do (nếu có) được đóng.
          await loadQueue(currentPage);
          await openCaseDetail(detail.caseId, text ?? undefined);
          return null;
        }
        return text;
      } finally {
        if (btn) btn.disabled = false;
      }
    };

    const standardizeBtn: HTMLButtonElement = createButton('Chuẩn hoá', {
      kind: 'primary',
      block: true,
      onClick: () => {
        void submit('STANDARDIZED', noteInput.value, standardizeBtn).then((err) => {
          if (err) showAdminFlash(formFlash, 'error', err);
        });
      }
    });
    const approveBtn: HTMLButtonElement = createButton('Giữ như người dùng gõ', {
      kind: 'secondary',
      block: true,
      onClick: () => {
        void submit('APPROVED', noteInput.value, approveBtn).then((err) => {
          if (err) showAdminFlash(formFlash, 'error', err);
        });
      }
    });
    const rejectBtn: HTMLButtonElement = createButton('Từ chối', {
      kind: 'text',
      block: true,
      onClick: () => {
        closeModal();
        activeModal = openReasonDialog({
          id: 'ui18-reject-reason',
          title: `Từ chối "${detail.rawValue}"?`,
          message: 'Người gửi vẫn thấy chữ họ gõ trong danh sách của mình; mục này không vào dữ liệu chung.',
          label: 'Lý do từ chối',
          confirmLabel: 'Từ chối',
          triggerEl: rejectBtn,
          onConfirm: async (reason, showError) => {
            const err = await submit('REJECTED', reason, null);
            if (err) {
              showError(err);
              return false;
            }
            return true;
          }
        });
      }
    });
    rejectBtn.classList.add('btn--danger-text');

    for (const b of [standardizeBtn, approveBtn, rejectBtn]) b.disabled = !isPending;

    page.detail.open({
      title: detail.rawValue,
      body: [
        formFlash,
        createFacts([
          ['Loại', moderationTargetTypeLabel(detail.targetType)],
          ['Trạng thái', moderationStatusLabel(detail.status)],
          ['Gửi ngày', formatAdminTime(detail.submittedAt)]
        ]),
        createEl(
          'div',
          { className: 'field' },
          createEl('span', { className: 'label' }, 'Ngữ cảnh'),
          createEl('p', { className: 'adm-snippet' }, detail.snippet)
        ),
        isPending
          ? createEl(
              'div',
              { className: 'form' },
              adminField('ui18-std-type', 'Loại mục có sẵn', typeSelect),
              adminField('ui18-std-id', 'Chuẩn hoá về mục có sẵn', idSelect),
              adminField('ui18-reason', 'Ghi chú', noteInput)
            )
          : createEl('p', { className: 'hint' }, 'Mục này đã được xử lý.')
      ],
      foot: isPending ? [standardizeBtn, approveBtn, rejectBtn] : [],
      onClose: () => {
        selectedDetail = null;
        if (!disposed) renderQueue();
      }
    });
    if (notice) showAdminFlash(formFlash, 'warn', notice);
  }

  renderTools();
  void loadQueue(1);

  return () => {
    disposed = true;
    closeModal();
    page.dispose();
  };
}
