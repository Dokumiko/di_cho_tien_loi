/**
 * UI-18 Kiểm duyệt nội dung (TKCT-BT-1.0, UC-14 A5/A6/E2/E3, ST-41, M01–M03).
 * - Bố cục hàng đợi (trái) + chi tiết xử lý (phải), lọc targetType/status (mặc định PENDING).
 * - Khung hiển thị rawValue/snippet dạng hộp text-only .snippet-box an toàn (100% textContent, 0 innerHTML).
 * - Ba quyết định rõ ràng (M03):
 *   1) APPROVED — Duyệt — không công khai
 *   2) STANDARDIZED — Chuẩn hóa sang mục chuẩn ACTIVE
 *   3) REJECTED — Từ chối — bắt buộc lý do
 * - 409 tải lại chi tiết & hàng đợi (KHÔNG có nút ép ghi đè stale, KHÔNG auto-retry POST).
 * - 422 giữ form và hiển thị lỗi trường.
 */

import {
  ApiHttpError,
  type ApiClient,
  type ModerationCaseDetailDto,
  type ModerationCaseStatusDto,
  type ModerationCaseViewDto,
  type ModerationDecisionCommandDto,
  type ModerationDecisionTypeDto,
  type ModerationStandardTypeDto,
  type ModerationTargetTypeDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  createPaginationBar,
  createSkeletonPlaceholder,
  type SemanticTone
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement
} from './dom-safe.js';
import { createIcon } from './icons.js';

export function moderationTargetTypeLabel(type: ModerationTargetTypeDto): string {
  switch (type) {
    case 'SHOPPING_ITEM':
      return 'Mặt hàng danh sách';
    case 'INVENTORY_LOT':
      return 'Lô kho thực phẩm';
    case 'RECIPE_VERSION':
      return 'Phiên bản công thức';
    case 'FAMILY_GROUP':
      return 'Nhóm gia đình';
    case 'USER_CONSTRAINT':
      return 'Ràng buộc ăn uống';
  }
}

export function moderationStatusLabel(status: ModerationCaseStatusDto): string {
  switch (status) {
    case 'PENDING':
      return 'Chờ kiểm duyệt';
    case 'APPROVED':
      return 'Đã duyệt';
    case 'STANDARDIZED':
      return 'Đã chuẩn hóa';
    case 'REJECTED':
      return 'Đã từ chối';
  }
}

function moderationStatusTone(status: ModerationCaseStatusDto): SemanticTone {
  switch (status) {
    case 'PENDING':
      return 'warn';
    case 'APPROVED':
      return 'ok';
    case 'STANDARDIZED':
      return 'info';
    case 'REJECTED':
      return 'danger';
  }
}

export function validateModerationDecisionInput(input: {
  readonly decision: ModerationDecisionTypeDto;
  readonly standardType: ModerationStandardTypeDto | '';
  readonly standardId: string;
  readonly reason: string;
}): string | null {
  if (input.decision === 'STANDARDIZED') {
    if (!input.standardType || !input.standardId.trim()) {
      return 'Chuẩn hóa yêu cầu chọn đích chuẩn (loại và mã UUID).';
    }
  }
  if (input.decision === 'REJECTED') {
    if (input.reason.trim().length === 0) {
      return 'Từ chối yêu cầu nhập lý do.';
    }
  }
  return null;
}

export interface Ui18MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly onOpenCatalog?: () => void;
}

const DECISION_OPTIONS: readonly {
  readonly value: ModerationDecisionTypeDto;
  readonly title: string;
  readonly desc: string;
}[] = [
  {
    value: 'APPROVED',
    title: 'Duyệt — không công khai',
    desc: 'Chỉ ghi nhận mục hợp lệ; tuyệt đối không đăng vào thư viện công khai.'
  },
  {
    value: 'STANDARDIZED',
    title: 'Chuẩn hóa sang mục chuẩn ACTIVE',
    desc: 'Liên kết mục về bản ghi chuẩn đang hoạt động cùng loại.'
  },
  {
    value: 'REJECTED',
    title: 'Từ chối — bắt buộc lý do',
    desc: 'Từ chối nội dung bị gắn cờ và ghi rõ lý do kiểm duyệt.'
  }
];

export function mountUi18Moderation(options: Ui18MountOptions): () => void {
  const { container, api, onOpenCatalog } = options;
  let disposed = false;

  let statusFilter: ModerationCaseStatusDto = 'PENDING';
  let targetTypeFilter: '' | ModerationTargetTypeDto = '';
  let currentPage = 1;
  let pageSize = 20;
  let totalCases = 0;
  let cases: readonly ModerationCaseViewDto[] = [];
  let selectedDetail: ModerationCaseDetailDto | null = null;

  let draftDecision: ModerationDecisionTypeDto = 'STANDARDIZED';
  let draftStandardType: ModerationStandardTypeDto = 'FOOD';
  let draftStandardId = '';
  let draftReason = '';

  const statusSlot = createEl('div');
  const filterSlot = createEl('div');
  const listSlot = createEl('div');
  const detailSlot = createEl('div');

  const headerActions: HTMLElement[] = [];
  if (onOpenCatalog) {
    headerActions.push(
      createEl(
        'button',
        {
          className: 'btn control',
          attrs: { type: 'button' },
          on: { click: () => onOpenCatalog() }
        },
        createIcon('database', 'sm'),
        'Mở Dữ liệu nền (UI-17)'
      )
    );
  }

  clearChildren(container);
  container.appendChild(
    createEl(
      'div',
      { className: 'stack-lg' },
      createPageHeader({
        title: 'Kiểm duyệt nội dung',
        subtitle: 'Giải quyết mục bị gắn cờ mà không công khai dữ liệu riêng tư.',
        note: 'Vụ vẫn Chờ kiểm duyệt nếu chuẩn hóa không áp được. Không có nút ép ghi đè phiên bản cũ.',
        actions: headerActions
      }),
      statusSlot,
      filterSlot,
      createEl('div', { className: 'panel-grid' }, listSlot, detailSlot)
    )
  );

  function showStatus(kind: 'info' | 'success' | 'warn' | 'error', message: string): void {
    clearChildren(statusSlot);
    const banner = createBanner(kind, message);
    statusSlot.appendChild(banner);
    if (kind === 'error' || kind === 'warn') {
      focusElement(banner);
    }
  }

  function renderFilters(): void {
    clearChildren(filterSlot);
    const statusSelect = createEl(
      'select',
      { id: 'ui18-filter-status', className: 'input' },
      createEl('option', { attrs: { value: 'PENDING' } }, 'Chờ kiểm duyệt'),
      createEl('option', { attrs: { value: 'APPROVED' } }, 'Đã duyệt'),
      createEl('option', { attrs: { value: 'STANDARDIZED' } }, 'Đã chuẩn hóa'),
      createEl('option', { attrs: { value: 'REJECTED' } }, 'Đã từ chối')
    ) as HTMLSelectElement;
    statusSelect.value = statusFilter;

    const targetSelect = createEl(
      'select',
      { id: 'ui18-filter-target', className: 'input' },
      createEl('option', { attrs: { value: '' } }, 'Tất cả nguồn'),
      createEl('option', { attrs: { value: 'SHOPPING_ITEM' } }, 'Mặt hàng danh sách'),
      createEl('option', { attrs: { value: 'INVENTORY_LOT' } }, 'Lô kho thực phẩm'),
      createEl('option', { attrs: { value: 'RECIPE_VERSION' } }, 'Phiên bản công thức'),
      createEl('option', { attrs: { value: 'FAMILY_GROUP' } }, 'Nhóm gia đình'),
      createEl('option', { attrs: { value: 'USER_CONSTRAINT' } }, 'Ràng buộc ăn uống')
    ) as HTMLSelectElement;
    targetSelect.value = targetTypeFilter;

    const form = createEl(
      'form',
      {
        className: 'fields',
        on: {
          submit: (e) => {
            e.preventDefault();
            statusFilter = statusSelect.value as ModerationCaseStatusDto;
            targetTypeFilter = targetSelect.value as '' | ModerationTargetTypeDto;
            void loadQueue(1);
          }
        }
      },
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui18-filter-status' } }, 'Trạng thái vụ'),
        statusSelect
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui18-filter-target' } }, 'Nguồn phát sinh'),
        targetSelect
      ),
      createEl(
        'div',
        { className: 'actions admin-filter-actions' },
        createEl(
          'button',
          { className: 'btn btn--primary control primary', attrs: { type: 'submit' } },
          createIcon('refresh', 'sm'),
          'Tải hàng đợi'
        )
      )
    );

    filterSlot.appendChild(createCard({ body: form }));
  }

  async function loadQueue(page = currentPage): Promise<void> {
    currentPage = page;
    clearChildren(listSlot);
    listSlot.appendChild(createSkeletonPlaceholder('Đang tải hàng đợi kiểm duyệt…', 4));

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
      renderQueueTable();
      renderDetailPanel();
    } catch (error) {
      if (disposed) return;
      clearChildren(listSlot);
      if (error instanceof ApiHttpError && error.status === 401) {
        return;
      }
      showStatus('error', error instanceof Error ? error.message : 'Không tải được hàng đợi kiểm duyệt.');
    }
  }

  function renderQueueTable(): void {
    clearChildren(listSlot);
    if (cases.length === 0) {
      listSlot.appendChild(
        createCard({
          title: 'Hàng đợi kiểm duyệt',
          body: createEmptyState({
            icon: 'shield-check',
            title: 'Không có mục nào trong hàng đợi',
            description: 'Hiện không có mục nào khớp trạng thái và nguồn đã lọc.'
          })
        })
      );
      return;
    }

    const tbody = createEl('tbody');
    for (const c of cases) {
      const isSelected = selectedDetail?.caseId === c.caseId;
      tbody.appendChild(
        createEl(
          'tr',
          { className: isSelected ? 'admin-row--selected' : '' },
          createEl(
            'td',
            { attrs: { 'data-label': 'Mục chờ' } },
            createEl('div', { className: 'snippet-box snippet-box--inline' }, c.rawValue)
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Nguồn' } },
            moderationTargetTypeLabel(c.targetType)
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Trạng thái' } },
            createBadge(moderationStatusLabel(c.status), moderationStatusTone(c.status))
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
                    void openCaseDetail(c.caseId);
                  }
                }
              },
              isSelected ? 'Đang xem' : 'Mở mục'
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
          createEl('th', { attrs: { scope: 'col' } }, 'Mục chờ'),
          createEl('th', { attrs: { scope: 'col' } }, 'Nguồn'),
          createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái'),
          createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
        )
      ),
      tbody
    );

    const pagination = createPaginationBar({
      page: currentPage,
      pageSize,
      total: totalCases,
      onPageChange: (nextPage) => {
        void loadQueue(nextPage);
      }
    });

    listSlot.appendChild(
      createCard({
        title: 'Hàng đợi kiểm duyệt',
        headerRight: createBadge(`${totalCases} vụ`, moderationStatusTone(statusFilter)),
        body: table,
        footer: pagination
      })
    );
  }

  async function openCaseDetail(caseId: string): Promise<void> {
    try {
      const detail = await api.getModerationCase(caseId);
      if (disposed) return;
      selectedDetail = detail;
      draftDecision = 'STANDARDIZED';
      const firstSuggestion = detail.suggestions[0];
      draftStandardType = firstSuggestion?.type ?? 'FOOD';
      draftStandardId = firstSuggestion?.id ?? '';
      draftReason = '';
      renderQueueTable();
      renderDetailPanel();
    } catch (error) {
      if (disposed) return;
      if (error instanceof ApiHttpError && error.status === 401) {
        return;
      }
      showStatus('error', error instanceof Error ? error.message : 'Không tải được chi tiết vụ.');
    }
  }

  function renderDetailPanel(): void {
    clearChildren(detailSlot);
    if (!selectedDetail) {
      detailSlot.appendChild(
        createCard({
          title: 'Chi tiết xử lý kiểm duyệt',
          body: createEmptyState({
            icon: 'shield-check',
            title: 'Chưa chọn vụ kiểm duyệt',
            description: 'Chọn một mục từ hàng đợi bên trái để xem trích đoạn an toàn và đưa ra quyết định.'
          })
        })
      );
      return;
    }
    const detail = selectedDetail;
    const isPending = detail.status === 'PENDING';

    const standardTypeSelect = createEl(
      'select',
      { id: 'ui18-std-type', className: 'input', attrs: { disabled: !isPending } },
      createEl('option', { attrs: { value: 'FOOD' } }, 'FOOD (Thực phẩm)'),
      createEl('option', { attrs: { value: 'UNIT' } }, 'UNIT (Đơn vị)'),
      createEl('option', { attrs: { value: 'DIETARY_RULE' } }, 'DIETARY_RULE (Quy tắc dinh dưỡng)')
    ) as HTMLSelectElement;
    standardTypeSelect.value = draftStandardType;

    const standardIdInput = createEl('input', {
      id: 'ui18-std-id',
      className: 'input',
      attrs: {
        type: 'text',
        value: draftStandardId,
        placeholder: 'UUID mục chuẩn đang ACTIVE',
        disabled: !isPending
      }
    }) as HTMLInputElement;

    const reasonInput = createEl('textarea', {
      id: 'ui18-reason',
      className: 'input',
      attrs: {
        rows: '3',
        placeholder: 'Nhập lý do quyết định (bắt buộc khi Từ chối)…',
        disabled: !isPending
      }
    }) as HTMLTextAreaElement;
    reasonInput.value = draftReason;

    const standardSection = createEl(
      'div',
      { className: draftDecision === 'STANDARDIZED' ? 'subpanel' : 'subpanel is-hidden' },
      createEl('strong', {}, 'Đích chuẩn hóa (bắt buộc ACTIVE cùng loại)'),
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui18-std-type' } }, 'Loại đích chuẩn'),
          standardTypeSelect
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui18-std-id' } }, 'Mã UUID đích chuẩn'),
          standardIdInput
        )
      )
    );

    const reasonLabel = createEl(
      'label',
      { attrs: { for: 'ui18-reason' } },
      draftDecision === 'REJECTED' ? 'Lý do từ chối (bắt buộc)' : 'Ghi chú / lý do (tùy chọn)'
    );

    const decisionCards: HTMLElement[] = [];
    const syncDecisionUI = (): void => {
      if (draftDecision === 'STANDARDIZED') {
        standardSection.classList.remove('is-hidden');
      } else {
        standardSection.classList.add('is-hidden');
      }
      reasonLabel.textContent =
        draftDecision === 'REJECTED' ? 'Lý do từ chối (bắt buộc)' : 'Ghi chú / lý do (tùy chọn)';
      decisionCards.forEach((cardEl, idx) => {
        const opt = DECISION_OPTIONS[idx];
        if (!opt) return;
        if (opt.value === draftDecision) {
          cardEl.classList.add('radio-card--selected');
        } else {
          cardEl.classList.remove('radio-card--selected');
        }
      });
    };

    const radioGrid = createEl('div', { className: 'radio-card-grid' });
    for (const opt of DECISION_OPTIONS) {
      const radioId = `ui18-dec-${opt.value.toLowerCase()}`;
      const radio = createEl('input', {
        id: radioId,
        attrs: {
          type: 'radio',
          name: 'ui18-decision',
          value: opt.value,
          checked: draftDecision === opt.value,
          disabled: !isPending
        },
        on: {
          change: () => {
            if (radio.checked) {
              draftDecision = opt.value;
              syncDecisionUI();
            }
          }
        }
      }) as HTMLInputElement;
      const card = createEl(
        'label',
        {
          className: `radio-card${draftDecision === opt.value ? ' radio-card--selected' : ''}${!isPending ? ' radio-card--disabled' : ''}`,
          attrs: { for: radioId }
        },
        radio,
        createEl(
          'span',
          { className: 'radio-card__body' },
          createEl('strong', {}, opt.title),
          createEl('span', { className: 'field-hint' }, opt.desc)
        )
      );
      decisionCards.push(card);
      radioGrid.appendChild(card);
    }

    const suggestionsNode =
      detail.suggestions.length > 0
        ? createEl(
            'div',
            { className: 'subpanel' },
            createEl('span', { className: 'label' }, 'Gợi ý mục chuẩn ACTIVE'),
            createEl(
              'div',
              { className: 'chip-row' },
              ...detail.suggestions.map((s) =>
                createEl(
                  'button',
                  {
                    className: 'chip-btn',
                    attrs: { type: 'button', disabled: !isPending },
                    on: {
                      click: () => {
                        draftDecision = 'STANDARDIZED';
                        draftStandardType = s.type;
                        draftStandardId = s.id;
                        standardTypeSelect.value = s.type;
                        standardIdInput.value = s.id;
                        const stdRadio = radioGrid.querySelector(
                          'input[value="STANDARDIZED"]'
                        ) as HTMLInputElement | null;
                        if (stdRadio) stdRadio.checked = true;
                        syncDecisionUI();
                      }
                    }
                  },
                  `${s.label} (${s.type})`
                )
              )
            )
          )
        : null;

    const submitBtn = createEl(
      'button',
      {
        className: 'btn btn--primary control primary',
        attrs: { type: 'button', disabled: !isPending },
        on: {
          click: () => {
            draftStandardType = standardTypeSelect.value as ModerationStandardTypeDto;
            draftStandardId = standardIdInput.value.trim();
            draftReason = reasonInput.value;

            const validationError = validateModerationDecisionInput({
              decision: draftDecision,
              standardType: draftStandardType,
              standardId: draftStandardId,
              reason: draftReason
            });
            if (validationError) {
              showStatus('error', validationError);
              return;
            }

            const cmd: ModerationDecisionCommandDto = {
              expectedVersion: detail.version,
              decision: draftDecision,
              standard:
                draftDecision === 'STANDARDIZED'
                  ? { type: draftStandardType, id: draftStandardId }
                  : null,
              reason: draftReason.trim() || null
            };

            submitBtn.disabled = true;
            void (async () => {
              try {
                const updated = await api.decideModerationCase(detail.caseId, cmd);
                if (disposed) return;
                selectedDetail = updated;
                showStatus('success', `Đã xử lý vụ kiểm duyệt (${moderationStatusLabel(updated.status)}).`);
                await loadQueue(currentPage);
                renderDetailPanel();
              } catch (error) {
                if (disposed) return;
                if (error instanceof ApiHttpError) {
                  if (error.status === 401) {
                    return;
                  }
                  if (error.status === 409) {
                    showStatus(
                      'warn',
                      `${error.message} Đã tải lại phiên bản mới nhất; không tự ghi đè.`
                    );
                    await openCaseDetail(detail.caseId);
                    await loadQueue(currentPage);
                    return;
                  }
                  showStatus('error', error.message);
                  return;
                }
                showStatus('error', error instanceof Error ? error.message : 'Xử lý kiểm duyệt thất bại.');
              } finally {
                if (!disposed) {
                  submitBtn.disabled = selectedDetail?.status !== 'PENDING';
                }
              }
            })();
          }
        }
      },
      'Xác nhận quyết định'
    ) as HTMLButtonElement;

    const cancelBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'button' },
        on: {
          click: () => {
            selectedDetail = null;
            renderQueueTable();
            renderDetailPanel();
          }
        }
      },
      'Đóng chi tiết'
    );

    const safeContentBlock = createEl(
      'div',
      { className: 'stack-md' },
      createEl(
        'div',
        { className: 'detail-kv' },
        createEl(
          'div',
          { className: 'detail-kv__item' },
          createEl('span', { className: 'detail-kv__label' }, 'Nguồn'),
          createEl('span', { className: 'detail-kv__val' }, moderationTargetTypeLabel(detail.targetType))
        ),
        createEl(
          'div',
          { className: 'detail-kv__item' },
          createEl('span', { className: 'detail-kv__label' }, 'Phiên bản vụ / mục tiêu'),
          createEl('span', { className: 'detail-kv__val tabular' }, `Case v${detail.version} · Target v${detail.targetVersion}`)
        )
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('span', { className: 'label' }, 'Giá trị người dùng nhập (chỉ văn bản)'),
        createEl('div', { className: 'snippet-box' }, detail.rawValue)
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('span', { className: 'label' }, 'Trích đoạn ngữ cảnh an toàn (chỉ văn bản)'),
        createEl('div', { className: 'snippet-box' }, detail.snippet)
      ),
      createEl(
        'p',
        { className: 'note' },
        'Chỉ chỉnh liên kết của mục còn được phép sửa. Không công khai dữ liệu riêng của người dùng.'
      )
    );

    detailSlot.appendChild(
      createCard({
        title: 'Chi tiết vụ kiểm duyệt',
        subtitle: `Mã vụ: ${detail.caseId}`,
        headerRight: createEl(
          'div',
          { className: 'meta-line' },
          createBadge(moderationStatusLabel(detail.status), moderationStatusTone(detail.status)),
          createBadge(`v${detail.version}`, 'info')
        ),
        body: [
          safeContentBlock,
          suggestionsNode,
          createEl(
            'div',
            { className: 'field-group' },
            createEl('span', { className: 'label' }, 'Chọn quyết định kiểm duyệt (M03)'),
            radioGrid
          ),
          standardSection,
          createEl('div', { className: 'field-group' }, reasonLabel, reasonInput)
        ],
        footer: createEl('div', { className: 'actions' }, submitBtn, cancelBtn)
      })
    );
  }

  renderFilters();
  void loadQueue(1);

  return () => {
    disposed = true;
  };
}
