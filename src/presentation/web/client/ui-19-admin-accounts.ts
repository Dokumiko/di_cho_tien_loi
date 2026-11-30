/**
 * UI-19 Quản trị tài khoản (TKCT-BT-1.0, UC-15, ST-38, A19-A25, A29 [BT-R03]).
 * - Filter/search accounts (A19), inspect safe detail (A20: activeSessionCount only).
 * - Create (A21) and update (A22) accounts (no password retention, no auto-retry POST).
 * - TWO SEPARATE DIALOGS:
 *   1) Lock (A23): reason only, revokes sessions only, NO group succession/close preview.
 *   2) Deactivate (A29 -> A25): fetches preview impact per group + impactFingerprint,
 *      requires reason + confirmGroupImpact; on 409 reloads preview & keeps reason.
 */

import {
  ApiHttpError,
  ApiNetworkError,
  type AccountStatusDto,
  type AdminAccountDetailViewDto,
  type AdminAccountViewDto,
  type AdminCreateAccountRequestDto,
  type ApiClient,
  type GroupImpactActionDto,
  type ImpactViewDto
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
  focusElement,
  openConfirmDialog,
  openModalDialog,
  utf8ByteLength,
  type ModalDialogHandle
} from './dom-safe.js';
import { createIcon } from './icons.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,50}$/;

export interface AdminCreateValidationResult {
  readonly valid: boolean;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function validateAdminCreateAccountForm(
  input: AdminCreateAccountRequestDto
): AdminCreateValidationResult {
  const fieldErrors: Record<string, string> = {};
  if (input.displayName.trim().length === 0) {
    fieldErrors.displayName = 'Tên hiển thị không được để trống.';
  }
  if (!USERNAME_PATTERN.test(input.username.trim())) {
    fieldErrors.username = 'Tên đăng nhập gồm 3–50 ký tự chữ, số hoặc dấu . _ -.';
  }
  if (!EMAIL_PATTERN.test(input.email.trim())) {
    fieldErrors.email = 'Email không đúng định dạng.';
  }
  const pwBytes = utf8ByteLength(input.initialPassword);
  if (pwBytes < 8 || pwBytes > 72) {
    fieldErrors.initialPassword = 'Mật khẩu khởi tạo phải từ 8 đến 72 byte UTF-8.';
  }
  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors
  };
}

export function validateAdminReason(reason: string): string | null {
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    return 'Vui lòng nhập lý do thực hiện.';
  }
  if (trimmed.length > 500) {
    return 'Lý do không được vượt quá 500 ký tự.';
  }
  return null;
}

export function accountStatusLabel(status: AccountStatusDto): string {
  switch (status) {
    case 'ACTIVE':
      return 'Hoạt động';
    case 'LOCKED':
      return 'Đã khóa';
    case 'DEACTIVATED':
      return 'Đã vô hiệu hóa';
  }
}

function accountStatusTone(status: AccountStatusDto): SemanticTone {
  switch (status) {
    case 'ACTIVE':
      return 'ok';
    case 'LOCKED':
      return 'warn';
    case 'DEACTIVATED':
      return 'danger';
  }
}

export function formatGroupImpactLine(
  action: GroupImpactActionDto,
  accounts?: readonly Pick<AdminAccountViewDto, 'accountId' | 'displayName' | 'username'>[]
): string {
  const groupLabel = action.groupId.length === 36 ? `#${action.groupId.slice(0, 8)}` : action.groupId;
  if (action.action === 'TRANSFER_LEADER') {
    const matched = action.successorAccountId
      ? accounts?.find((a) => a.accountId === action.successorAccountId)
      : undefined;
    const successorLabel = matched
      ? `${matched.displayName} (@${matched.username})`
      : action.successorAccountId
        ? action.successorAccountId.length === 36
          ? `Tài khoản #${action.successorAccountId.slice(0, 8)}`
          : action.successorAccountId
        : '(không xác định)';
    return `Nhóm ${groupLabel}: Chuyển quyền trưởng nhóm sang ${successorLabel}`;
  }
  return `Nhóm ${groupLabel}: Ngừng hoạt động nhóm (không còn thành viên hoạt động kế nhiệm)`;
}

export interface Ui19MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
}

export function mountUi19AdminAccounts(options: Ui19MountOptions): () => void {
  const { container, api } = options;
  let disposed = false;
  let activeModal: ModalDialogHandle | null = null;
  let activeConfirmClose: (() => void) | null = null;

  let searchQuery = '';
  let statusFilter: '' | AccountStatusDto = '';
  let currentPage = 1;
  let pageSize = 20;
  let totalAccounts = 0;
  let accounts: readonly AdminAccountViewDto[] = [];
  let selectedAccountId: string | null = null;
  let selectedDetail: AdminAccountDetailViewDto | null = null;
  let detailLoading = false;

  const statusSlot = createEl('div');
  const filterSlot = createEl('div');
  const listSlot = createEl('div');
  const detailSlot = createEl('div');

  const headerCreateBtn = createEl(
    'button',
    {
      className: 'btn btn--primary control primary',
      attrs: { type: 'button' },
      on: { click: () => openCreateAccountDialog(headerCreateBtn) }
    },
    createIcon('plus', 'sm'),
    'Tạo tài khoản mới'
  );

  clearChildren(container);
  container.appendChild(
    createEl(
      'div',
      { className: 'stack-lg' },
      createPageHeader({
        title: 'Quản trị tài khoản',
        subtitle: 'Tạo, chỉnh sửa và quản lý trạng thái truy cập tài khoản người dùng.',
        note: 'Khóa chỉ thu hồi phiên; vô hiệu hóa mới xem tác động đến nhóm. Tài khoản quản trị duy nhất được bảo vệ.',
        actions: [headerCreateBtn]
      }),
      statusSlot,
      filterSlot,
      createEl('div', { className: 'panel-grid' }, listSlot, detailSlot)
    )
  );

  function closeOverlays(): void {
    activeModal?.close(false);
    activeModal = null;
    activeConfirmClose?.();
    activeConfirmClose = null;
  }

  function showStatus(kind: 'info' | 'success' | 'warn' | 'error', message: string): void {
    clearChildren(statusSlot);
    const banner = createBanner(kind, message);
    statusSlot.appendChild(banner);
    if (kind === 'error' || kind === 'warn') {
      focusElement(banner);
    }
  }

  async function loadAccountDetail(accountId: string): Promise<void> {
    selectedAccountId = accountId;
    detailLoading = true;
    renderListPanel();
    renderDetailPanel();
    try {
      const detail = await api.getAdminAccount(accountId);
      if (disposed || selectedAccountId !== accountId) {
        return;
      }
      selectedDetail = detail;
      detailLoading = false;
      renderDetailPanel();
    } catch (error) {
      if (disposed) {
        return;
      }
      detailLoading = false;
      selectedDetail = null;
      if (error instanceof ApiHttpError && error.status === 401) {
        return;
      }
      showStatus(
        'error',
        error instanceof Error ? error.message : 'Không tải được chi tiết tài khoản.'
      );
      renderDetailPanel();
    }
  }

  async function loadAccounts(page = currentPage): Promise<void> {
    currentPage = page;
    clearChildren(listSlot);
    listSlot.appendChild(createSkeletonPlaceholder('Đang tải danh sách tài khoản…', 4));

    try {
      const res = await api.listAdminAccounts({
        q: searchQuery || undefined,
        status: statusFilter || undefined,
        page: currentPage,
        pageSize: 20
      });
      if (disposed) {
        return;
      }
      accounts = res.items;
      currentPage = res.page;
      pageSize = res.pageSize;
      totalAccounts = res.total;
      renderListPanel();

      if (selectedAccountId && accounts.some((a) => a.accountId === selectedAccountId)) {
        await loadAccountDetail(selectedAccountId);
      } else if (accounts.length > 0 && !selectedAccountId) {
        await loadAccountDetail(accounts[0]!.accountId);
      } else {
        selectedDetail = null;
        renderDetailPanel();
      }
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError && error.status === 401) {
        return;
      }
      clearChildren(listSlot);
      showStatus(
        'error',
        error instanceof Error ? error.message : 'Không tải được danh sách tài khoản.'
      );
      listSlot.appendChild(
        createCard({
          title: 'Danh sách tài khoản',
          body: createEl(
            'div',
            { className: 'actions' },
            createEl(
              'button',
              {
                className: 'btn btn--primary control primary',
                attrs: { type: 'button' },
                on: { click: () => void loadAccounts(currentPage) }
              },
              createIcon('refresh', 'sm'),
              'Thử tải lại'
            )
          )
        })
      );
    }
  }

  function renderFilterBar(): void {
    clearChildren(filterSlot);

    const searchInput = createEl('input', {
      id: 'ui19-search-q',
      className: 'input',
      attrs: {
        type: 'search',
        value: searchQuery,
        placeholder: 'Tìm theo tên hiển thị, tên đăng nhập hoặc email…'
      }
    }) as HTMLInputElement;

    const statusSelect = createEl(
      'select',
      { id: 'ui19-filter-status', className: 'input' },
      createEl('option', { attrs: { value: '' } }, 'Tất cả tình trạng'),
      createEl('option', { attrs: { value: 'ACTIVE' } }, 'Hoạt động'),
      createEl('option', { attrs: { value: 'LOCKED' } }, 'Đã khóa'),
      createEl('option', { attrs: { value: 'DEACTIVATED' } }, 'Đã vô hiệu hóa')
    ) as HTMLSelectElement;
    statusSelect.value = statusFilter;

    const filterForm = createEl(
      'form',
      {
        className: 'fridge-toolbar',
        on: {
          submit: (event) => {
            event.preventDefault();
            searchQuery = searchInput.value.trim();
            statusFilter = statusSelect.value as '' | AccountStatusDto;
            void loadAccounts(1);
          }
        }
      },
      createEl(
        'div',
        { className: 'search-wrap' },
        createEl('span', { className: 'search-wrap__icon' }, createIcon('search', 'sm')),
        searchInput
      ),
      createEl(
        'div',
        { className: 'actions' },
        statusSelect,
        createEl(
          'button',
          { className: 'btn btn--primary control primary', attrs: { type: 'submit' } },
          'Tìm kiếm'
        )
      )
    );

    filterSlot.appendChild(createCard({ body: filterForm }));
  }

  function openCreateAccountDialog(triggerEl: HTMLElement): void {
    closeOverlays();
    const modal = openModalDialog({
      title: 'Tạo tài khoản người dùng mới',
      triggerEl
    });
    activeModal = modal;

    const modalErrorSlot = createEl('div');
    const displayNameInput = createEl('input', {
      id: 'ui19-create-display',
      className: 'input',
      attrs: { type: 'text', required: true }
    }) as HTMLInputElement;
    const usernameInput = createEl('input', {
      id: 'ui19-create-username',
      className: 'input',
      attrs: { type: 'text', required: true }
    }) as HTMLInputElement;
    const emailInput = createEl('input', {
      id: 'ui19-create-email',
      className: 'input',
      attrs: { type: 'email', required: true }
    }) as HTMLInputElement;
    const passwordInput = createEl('input', {
      id: 'ui19-create-password',
      className: 'input',
      attrs: { type: 'password', autocomplete: 'new-password', required: true }
    }) as HTMLInputElement;

    const displayErrEl = createEl('span', { className: 'field-error' });
    const usernameErrEl = createEl('span', { className: 'field-error' });
    const emailErrEl = createEl('span', { className: 'field-error' });
    const passwordErrEl = createEl('span', { className: 'field-error' });

    const cancelBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'button' },
        on: {
          click: () => {
            modal.close(true);
            activeModal = null;
          }
        }
      },
      'Hủy'
    ) as HTMLButtonElement;

    const submitBtn = createEl(
      'button',
      { className: 'btn btn--primary control primary', attrs: { type: 'submit' } },
      'Tạo tài khoản'
    ) as HTMLButtonElement;

    const form = createEl(
      'form',
      {
        className: 'stack-md',
        attrs: { novalidate: true },
        on: {
          submit: (event) => {
            event.preventDefault();
            clearChildren(modalErrorSlot);
            displayErrEl.textContent = '';
            usernameErrEl.textContent = '';
            emailErrEl.textContent = '';
            passwordErrEl.textContent = '';

            const payload: AdminCreateAccountRequestDto = {
              displayName: displayNameInput.value.trim(),
              username: usernameInput.value.trim(),
              email: emailInput.value.trim(),
              initialPassword: passwordInput.value
            };
            const validation = validateAdminCreateAccountForm(payload);
            if (!validation.valid) {
              passwordInput.value = '';
              displayErrEl.textContent = validation.fieldErrors.displayName ?? '';
              usernameErrEl.textContent = validation.fieldErrors.username ?? '';
              emailErrEl.textContent = validation.fieldErrors.email ?? '';
              passwordErrEl.textContent = validation.fieldErrors.initialPassword ?? '';
              const firstMsg = Object.values(validation.fieldErrors)[0] ?? 'Thông tin không hợp lệ.';
              modalErrorSlot.appendChild(createBanner('error', firstMsg));
              return;
            }

            void (async () => {
              modal.setBusy(true);
              submitBtn.disabled = true;
              cancelBtn.disabled = true;
              try {
                const created = await api.createAdminAccount(payload);
                passwordInput.value = '';
                modal.close(true);
                activeModal = null;
                selectedAccountId = created.accountId;
                showStatus('success', `Đã tạo tài khoản "${created.username}".`);
                await loadAccounts(1);
              } catch (error) {
                passwordInput.value = '';
                const msg =
                  error instanceof Error ? error.message : 'Không thể tạo tài khoản.';
                modalErrorSlot.appendChild(createBanner('error', msg));
              } finally {
                modal.setBusy(false);
                submitBtn.disabled = false;
                cancelBtn.disabled = false;
              }
            })();
          }
        }
      },
      modalErrorSlot,
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui19-create-display' } }, 'Tên hiển thị'),
        displayNameInput,
        displayErrEl
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui19-create-username' } }, 'Tên đăng nhập'),
        usernameInput,
        usernameErrEl
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui19-create-email' } }, 'Email'),
        emailInput,
        emailErrEl
      ),
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui19-create-password' } }, 'Mật khẩu khởi tạo (8–72 byte UTF-8)'),
        passwordInput,
        passwordErrEl
      ),
      createEl('div', { className: 'actions dialog__actions' }, cancelBtn, submitBtn)
    );

    modal.body.appendChild(form);
    focusElement(displayNameInput);
  }

  /**
   * Dedicated Lock Dialog (A23):
   * - Reason only, revokes sessions only.
   * - Explicitly does NOT show group succession or group closure preview.
   */
  function openLockDialog(detail: AdminAccountDetailViewDto, triggerEl: HTMLElement): void {
    closeOverlays();
    const modal = openModalDialog({
      title: `Khóa tài khoản · ${detail.username}`,
      triggerEl
    });
    activeModal = modal;

    let currentVersion = detail.version;
    const modalErrorSlot = createEl('div');
    const reasonInput = createEl('textarea', {
      id: 'ui19-lock-reason',
      className: 'input',
      attrs: { rows: '3', placeholder: 'Nhập lý do khóa tài khoản…', required: true }
    }) as HTMLTextAreaElement;

    const cancelBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'button' },
        on: {
          click: () => {
            modal.close(true);
            activeModal = null;
          }
        }
      },
      'Hủy'
    ) as HTMLButtonElement;

    const confirmBtn = createEl(
      'button',
      {
        className: 'btn btn--danger control danger',
        attrs: { type: 'button' },
        on: {
          click: () => {
            void (async () => {
              clearChildren(modalErrorSlot);
              const reasonErr = validateAdminReason(reasonInput.value);
              if (reasonErr) {
                modalErrorSlot.appendChild(createBanner('error', reasonErr));
                focusElement(reasonInput);
                return;
              }
              modal.setBusy(true);
              confirmBtn.disabled = true;
              cancelBtn.disabled = true;
              try {
                await api.lockAdminAccount(detail.accountId, {
                  expectedVersion: currentVersion,
                  reason: reasonInput.value.trim()
                });
                modal.close(true);
                activeModal = null;
                showStatus(
                  'success',
                  `Đã khóa tài khoản "${detail.username}" và thu hồi các phiên đang hoạt động.`
                );
                await loadAccounts(currentPage);
              } catch (error) {
                if (error instanceof ApiHttpError && error.status === 409) {
                  try {
                    const refreshed = await api.getAdminAccount(detail.accountId);
                    selectedDetail = refreshed;
                    currentVersion = refreshed.version;
                    renderDetailPanel();
                    modalErrorSlot.appendChild(
                      createBanner(
                        'warn',
                        `Tài khoản đã thay đổi (phiên bản mới ${refreshed.version}, trạng thái ${accountStatusLabel(refreshed.status)}). Lý do của bạn vẫn được giữ lại để kiểm tra trước khi xác nhận.`
                      )
                    );
                  } catch {
                    modalErrorSlot.appendChild(createBanner('error', error.message));
                  }
                } else {
                  const msg =
                    error instanceof Error ? error.message : 'Không thể khóa tài khoản.';
                  modalErrorSlot.appendChild(createBanner('error', msg));
                }
              } finally {
                modal.setBusy(false);
                confirmBtn.disabled = false;
                cancelBtn.disabled = false;
              }
            })();
          }
        }
      },
      'Xác nhận khóa'
    ) as HTMLButtonElement;

    modal.body.appendChild(
      createEl(
        'div',
        { className: 'stack-md' },
        modalErrorSlot,
        createEl(
          'div',
          { className: 'meta-line' },
          createBadge('Chỉ thu hồi phiên (A23)', 'warn', 'lock'),
          createBadge(`${detail.activeSessionCount} phiên đang mở`, 'info')
        ),
        createEl(
          'p',
          { className: 'note' },
          'Khóa tài khoản chỉ thu hồi các phiên đăng nhập hiện tại; không chuyển trưởng nhóm và không ngừng nhóm gia đình.'
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui19-lock-reason' } }, 'Lý do khóa tài khoản (bắt buộc)'),
          reasonInput
        ),
        createEl('div', { className: 'actions dialog__actions' }, cancelBtn, confirmBtn)
      )
    );
    focusElement(reasonInput);
  }

  /**
   * Dedicated Deactivation Dialog (A29 preview -> A25 deactivate):
   * - Calls A29 first, displays each affected group's succession/closure + impactFingerprint.
   * - On 409 (IMPACT_CHANGED or VERSION_CONFLICT): reloads A20 + A29, updates preview,
   *   keeps admin's reason text, never auto-retries POST.
   */
  async function openDeactivateDialog(
    detail: AdminAccountDetailViewDto,
    triggerEl: HTMLElement
  ): Promise<void> {
    clearChildren(statusSlot);
    let impact: ImpactViewDto;
    let currentVersion = detail.version;

    try {
      impact = await api.previewAdminAccountDeactivation(detail.accountId);
    } catch (error) {
      if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
        showStatus('error', error.message);
      }
      return;
    }

    if (disposed) {
      return;
    }

    closeOverlays();
    const modal = openModalDialog({
      title: `Vô hiệu hóa tài khoản · ${detail.username}`,
      triggerEl
    });
    activeModal = modal;

    const modalErrorSlot = createEl('div');
    const impactHost = createEl('div');
    const reasonInput = createEl('textarea', {
      id: 'ui19-deactivate-reason',
      className: 'input',
      attrs: { rows: '3', placeholder: 'Nhập lý do vô hiệu hóa tài khoản…', required: true }
    }) as HTMLTextAreaElement;
    const confirmImpactCheck = createEl('input', {
      id: 'ui19-deactivate-confirm-impact',
      attrs: { type: 'checkbox' }
    }) as HTMLInputElement;

    const knownSuccessors: Pick<AdminAccountViewDto, 'accountId' | 'displayName' | 'username'>[] =
      accounts.map((a) => ({
        accountId: a.accountId,
        displayName: a.displayName,
        username: a.username
      }));

    async function hydrateMissingSuccessors(): Promise<void> {
      const missingIds = [
        ...new Set(
          impact.groupActions
            .map((act) => act.successorAccountId)
            .filter(
              (id): id is string =>
                typeof id === 'string' &&
                id.length > 0 &&
                !knownSuccessors.some((a) => a.accountId === id)
            )
        )
      ];
      if (missingIds.length === 0) {
        return;
      }
      const fetched = await Promise.all(
        missingIds.map((id) => api.getAdminAccount(id).catch(() => null))
      );
      let added = false;
      for (const acc of fetched) {
        if (acc && !knownSuccessors.some((a) => a.accountId === acc.accountId)) {
          knownSuccessors.push({
            accountId: acc.accountId,
            displayName: acc.displayName,
            username: acc.username
          });
          added = true;
        }
      }
      if (added && !disposed) {
        renderImpactPreview();
      }
    }

    function renderImpactPreview(): void {
      clearChildren(impactHost);
      const listEl =
        impact.groupActions.length === 0
          ? createEl(
              'p',
              { className: 'empty-state' },
              'Tài khoản này không làm trưởng nhóm đang hoạt động nào. Các phiên, phân công mở và quyền dùng ràng buộc vẫn sẽ được thu hồi.'
            )
          : createEl(
              'ul',
              { className: 'detach-list' },
              ...impact.groupActions.map((act) =>
                createEl('li', {}, formatGroupImpactLine(act, knownSuccessors))
              )
            );

      impactHost.appendChild(
        createEl(
          'div',
          { className: 'diff-box' },
          createEl(
            'div',
            { className: 'meta-line' },
            createBadge('Xem trước tác động nhóm (A29)', 'danger', 'alert-triangle'),
            createBadge(`${impact.groupActions.length} nhóm chịu tác động`, 'warn')
          ),
          listEl,
          createEl('span', { className: 'field-hint' }, 'Dấu vết tác động (impactFingerprint):'),
          createEl('div', { className: 'snippet-box' }, impact.impactFingerprint)
        )
      );
    }

    renderImpactPreview();
    void hydrateMissingSuccessors();

    const cancelBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'button' },
        on: {
          click: () => {
            modal.close(true);
            activeModal = null;
          }
        }
      },
      'Hủy'
    ) as HTMLButtonElement;

    const confirmBtn = createEl(
      'button',
      {
        className: 'btn btn--danger control danger',
        attrs: { type: 'button' },
        on: {
          click: () => {
            void (async () => {
              clearChildren(modalErrorSlot);
              const reasonErr = validateAdminReason(reasonInput.value);
              if (reasonErr) {
                modalErrorSlot.appendChild(createBanner('error', reasonErr));
                focusElement(reasonInput);
                return;
              }
              if (!confirmImpactCheck.checked) {
                modalErrorSlot.appendChild(
                  createBanner(
                    'error',
                    'Bạn cần xác nhận đã xem tác động đến các nhóm trước khi vô hiệu hóa.'
                  )
                );
                focusElement(confirmImpactCheck);
                return;
              }

              modal.setBusy(true);
              confirmBtn.disabled = true;
              cancelBtn.disabled = true;
              try {
                await api.deactivateAdminAccount(detail.accountId, {
                  expectedVersion: currentVersion,
                  reason: reasonInput.value.trim(),
                  confirmGroupImpact: true,
                  impactFingerprint: impact.impactFingerprint
                });
                modal.close(true);
                activeModal = null;
                showStatus(
                  'success',
                  `Đã vô hiệu hóa tài khoản "${detail.username}" và áp dụng toàn bộ tác động nhóm nguyên tử.`
                );
                await loadAccounts(currentPage);
              } catch (error) {
                if (error instanceof ApiHttpError && error.status === 409) {
                  try {
                    const [refreshedDetail, refreshedImpact] = await Promise.all([
                      api.getAdminAccount(detail.accountId),
                      api.previewAdminAccountDeactivation(detail.accountId)
                    ]);
                    selectedDetail = refreshedDetail;
                    currentVersion = refreshedDetail.version;
                    impact = refreshedImpact;
                    confirmImpactCheck.checked = false;
                    renderDetailPanel();
                    renderImpactPreview();
                    void hydrateMissingSuccessors();
                    modalErrorSlot.appendChild(
                      createBanner(
                        'warn',
                        'Tác động nhóm hoặc phiên bản tài khoản đã thay đổi. Đã tải lại bản xem trước mới nhất; lý do của bạn vẫn được giữ lại. Hãy kiểm tra lại và xác nhận.'
                      )
                    );
                  } catch {
                    modalErrorSlot.appendChild(createBanner('error', error.message));
                  }
                } else {
                  const msg =
                    error instanceof Error ? error.message : 'Không thể vô hiệu hóa tài khoản.';
                  modalErrorSlot.appendChild(createBanner('error', msg));
                }
              } finally {
                modal.setBusy(false);
                confirmBtn.disabled = false;
                cancelBtn.disabled = false;
              }
            })();
          }
        }
      },
      'Xác nhận vô hiệu hóa'
    ) as HTMLButtonElement;

    modal.body.appendChild(
      createEl(
        'div',
        { className: 'stack-md' },
        modalErrorSlot,
        impactHost,
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui19-deactivate-reason' } }, 'Lý do vô hiệu hóa (bắt buộc)'),
          reasonInput
        ),
        createEl(
          'label',
          { className: 'checkbox-row', attrs: { for: 'ui19-deactivate-confirm-impact' } },
          confirmImpactCheck,
          createEl(
            'span',
            {},
            'Tôi đã kiểm tra tác động đối với các nhóm trên và xác nhận vô hiệu hóa vĩnh viễn tài khoản này.'
          )
        ),
        createEl('div', { className: 'actions dialog__actions' }, cancelBtn, confirmBtn)
      )
    );
    focusElement(reasonInput);
  }

  function renderListPanel(): void {
    clearChildren(listSlot);

    if (accounts.length === 0) {
      listSlot.appendChild(
        createCard({
          title: 'Danh sách tài khoản',
          body: createEmptyState({
            icon: 'user-cog',
            title: 'Không tìm thấy tài khoản phù hợp',
            description: 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc tình trạng tài khoản.'
          })
        })
      );
      return;
    }

    const tbody = createEl(
      'tbody',
      {},
      ...accounts.map((acc) => {
        const isSelected = acc.accountId === selectedAccountId;
        return createEl(
          'tr',
          { className: isSelected ? 'admin-row--selected' : '' },
          createEl(
            'td',
            { attrs: { 'data-label': 'Tài khoản' } },
            createEl(
              'div',
              { className: 'list-title-cell' },
              createEl('strong', {}, acc.username),
              createEl('span', { className: 'field-hint' }, `${acc.displayName} · ${acc.email}`)
            )
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Tình trạng' } },
            createBadge(accountStatusLabel(acc.status), accountStatusTone(acc.status))
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Vai trò' } },
            createBadge(
              acc.role === 'ADMIN' ? 'Quản trị viên' : 'Người dùng',
              acc.role === 'ADMIN' ? 'family' : 'muted'
            )
          ),
          createEl(
            'td',
            { attrs: { 'data-label': 'Thao tác' } },
            createEl(
              'button',
              {
                className: isSelected ? 'btn btn--primary control primary' : 'btn control',
                attrs: { type: 'button' },
                on: { click: () => void loadAccountDetail(acc.accountId) }
              },
              isSelected ? 'Đang xem' : 'Xem chi tiết'
            )
          )
        );
      })
    );

    const table = createEl(
      'table',
      { className: 'data-table' },
      createEl(
        'thead',
        {},
        createEl(
          'tr',
          {},
          createEl('th', { attrs: { scope: 'col' } }, 'Tài khoản'),
          createEl('th', { attrs: { scope: 'col' } }, 'Tình trạng'),
          createEl('th', { attrs: { scope: 'col' } }, 'Vai trò'),
          createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
        )
      ),
      tbody
    );

    const pagination = createPaginationBar({
      page: currentPage,
      pageSize,
      total: totalAccounts,
      onPageChange: (nextPage) => {
        void loadAccounts(nextPage);
      }
    });

    listSlot.appendChild(
      createCard({
        title: 'Danh sách tài khoản',
        headerRight: createBadge(`${totalAccounts} tài khoản`, 'info'),
        body: table,
        footer: pagination
      })
    );
  }

  function renderDetailPanel(): void {
    clearChildren(detailSlot);

    if (detailLoading) {
      detailSlot.appendChild(
        createCard({
          title: 'Chi tiết tài khoản',
          body: createSkeletonPlaceholder('Đang tải chi tiết tài khoản…', 4)
        })
      );
      return;
    }

    if (!selectedDetail) {
      detailSlot.appendChild(
        createCard({
          title: 'Chi tiết tài khoản',
          body: createEmptyState({
            icon: 'user-cog',
            title: 'Chưa chọn tài khoản',
            description: 'Chọn một tài khoản từ danh sách bên trái để xem số phiên đang mở và quản lý quyền truy cập.'
          })
        })
      );
      return;
    }

    const detail = selectedDetail;
    const isProtectedAdmin = detail.role === 'ADMIN';

    const editDisplayInput = createEl('input', {
      id: 'ui19-edit-display',
      className: 'input',
      attrs: { type: 'text', value: detail.displayName, disabled: isProtectedAdmin }
    }) as HTMLInputElement;
    const editUsernameInput = createEl('input', {
      id: 'ui19-edit-username',
      className: 'input',
      attrs: { type: 'text', value: detail.username, disabled: isProtectedAdmin }
    }) as HTMLInputElement;
    const editEmailInput = createEl('input', {
      id: 'ui19-edit-email',
      className: 'input',
      attrs: { type: 'email', value: detail.email, disabled: isProtectedAdmin }
    }) as HTMLInputElement;

    const saveEditBtn = createEl(
      'button',
      {
        className: 'btn control',
        attrs: { type: 'submit', disabled: isProtectedAdmin }
      },
      'Lưu thông tin sửa'
    ) as HTMLButtonElement;

    const editForm = createEl(
      'form',
      {
        className: 'subpanel',
        attrs: { novalidate: true },
        on: {
          submit: (event) => {
            event.preventDefault();
            if (isProtectedAdmin) {
              return;
            }
            void (async () => {
              saveEditBtn.disabled = true;
              try {
                const nextDisplay = editDisplayInput.value.trim();
                const nextUsername = editUsernameInput.value.trim();
                const nextEmail = editEmailInput.value.trim();
                const displayChanged = nextDisplay !== detail.displayName;
                const updated = await api.updateAdminAccount(detail.accountId, {
                  expectedVersion: detail.version,
                  username: nextUsername !== detail.username ? nextUsername : undefined,
                  email: nextEmail !== detail.email ? nextEmail : undefined,
                  displayName: displayChanged ? nextDisplay : undefined,
                  expectedProfileVersion: displayChanged ? detail.profileVersion : undefined
                });
                showStatus(
                  'success',
                  `Đã cập nhật thông tin tài khoản "${updated.username}" (phiên bản ${updated.version}).`
                );
                await loadAccounts(currentPage);
              } catch (error) {
                if (error instanceof ApiHttpError && error.status === 409) {
                  showStatus(
                    'warn',
                    'Tài khoản đã được cập nhật ở nơi khác. Đang tải lại chi tiết mới nhất…'
                  );
                  await loadAccountDetail(detail.accountId);
                } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
                  showStatus('error', error.message);
                }
              } finally {
                saveEditBtn.disabled = isProtectedAdmin;
              }
            })();
          }
        }
      },
      createEl('h3', {}, 'Sửa thông tin tài khoản (A22)'),
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui19-edit-display' } }, 'Tên hiển thị'),
          editDisplayInput
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui19-edit-username' } }, 'Tên đăng nhập'),
          editUsernameInput
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui19-edit-email' } }, 'Email'),
          editEmailInput
        )
      ),
      createEl('div', { className: 'actions' }, saveEditBtn)
    );

    const actionBar = createEl('div', { className: 'actions' });

    if (isProtectedAdmin) {
      actionBar.appendChild(
        createEl(
          'p',
          { className: 'note' },
          'Tài khoản quản trị duy nhất được bảo vệ — không hỗ trợ khóa, sửa qua trang này hoặc vô hiệu hóa.'
        )
      );
    } else {
      if (detail.status === 'ACTIVE') {
        const lockBtn = createEl(
          'button',
          {
            className: 'btn btn--primary control primary',
            attrs: { type: 'button' },
            on: { click: () => openLockDialog(detail, lockBtn) }
          },
          createIcon('lock', 'sm'),
          'Khóa tài khoản (A23)'
        );
        actionBar.appendChild(lockBtn);
      }

      if (detail.status === 'LOCKED') {
        const unlockBtn = createEl(
          'button',
          {
            className: 'btn btn--primary control primary',
            attrs: { type: 'button' },
            on: {
              click: () => {
                closeOverlays();
                activeConfirmClose = openConfirmDialog({
                  title: `Mở khóa tài khoản "${detail.username}"?`,
                  message: 'Tài khoản sẽ được chuyển về trạng thái Hoạt động và có thể đăng nhập lại.',
                  confirmLabel: 'Xác nhận mở khóa',
                  triggerEl: unlockBtn,
                  onConfirm: async () => {
                    try {
                      await api.unlockAdminAccount(detail.accountId, {
                        expectedVersion: detail.version
                      });
                      showStatus('success', `Đã mở khóa tài khoản "${detail.username}".`);
                      await loadAccounts(currentPage);
                    } catch (error) {
                      if (error instanceof ApiHttpError && error.status === 409) {
                        showStatus('warn', 'Tài khoản đã thay đổi. Đang tải lại…');
                        await loadAccountDetail(detail.accountId);
                      } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
                        showStatus('error', error.message);
                      }
                    }
                  }
                });
              }
            }
          },
          'Mở khóa tài khoản (A24)'
        );
        actionBar.appendChild(unlockBtn);
      }

      if (detail.status !== 'DEACTIVATED') {
        const previewDeactivateBtn = createEl(
          'button',
          {
            className: 'btn btn--danger control danger',
            attrs: { type: 'button' },
            on: { click: () => void openDeactivateDialog(detail, previewDeactivateBtn) }
          },
          createIcon('alert-triangle', 'sm'),
          'Xem tác động trước khi vô hiệu hóa (A29)'
        );
        actionBar.appendChild(previewDeactivateBtn);
      }
    }

    const kvGrid = createEl(
      'div',
      { className: 'detail-kv' },
      createEl(
        'div',
        { className: 'detail-kv__item' },
        createEl('span', { className: 'detail-kv__label' }, 'Trạng thái'),
        createEl('span', { className: 'detail-kv__val' }, accountStatusLabel(detail.status))
      ),
      createEl(
        'div',
        { className: 'detail-kv__item' },
        createEl('span', { className: 'detail-kv__label' }, 'Phiên đang mở'),
        createEl('span', { className: 'detail-kv__val tabular' }, `${detail.activeSessionCount} phiên`)
      ),
      createEl(
        'div',
        { className: 'detail-kv__item' },
        createEl('span', { className: 'detail-kv__label' }, 'Phiên bản tài khoản'),
        createEl('span', { className: 'detail-kv__val tabular' }, `v${detail.version}`)
      ),
      createEl(
        'div',
        { className: 'detail-kv__item' },
        createEl('span', { className: 'detail-kv__label' }, 'Phiên bản hồ sơ'),
        createEl('span', { className: 'detail-kv__val tabular' }, `v${detail.profileVersion}`)
      )
    );

    detailSlot.appendChild(
      createCard({
        title: `Quyền truy cập · ${detail.username}`,
        subtitle: `${detail.displayName} · ${detail.email}`,
        headerRight: createEl(
          'div',
          { className: 'meta-line' },
          createBadge(accountStatusLabel(detail.status), accountStatusTone(detail.status)),
          createBadge(`${detail.activeSessionCount} phiên đang mở`, detail.activeSessionCount > 0 ? 'info' : 'muted')
        ),
        body: [
          kvGrid,
          createEl(
            'p',
            { className: 'note' },
            'Khóa tài khoản chỉ thu hồi phiên đăng nhập, không chuyển trưởng và không ngừng nhóm. Vô hiệu hóa mở hộp thoại xem trước tác động nhóm riêng.'
          ),
          actionBar,
          editForm
        ]
      })
    );
  }

  renderFilterBar();
  void loadAccounts(1);

  return () => {
    disposed = true;
    closeOverlays();
  };
}
