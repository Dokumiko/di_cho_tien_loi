/**
 * UI-19 Quản trị tài khoản (TKCT-BT-1.0, UC-15, ST-38, A19-A25, A29 [BT-R03]), giao diện v4
 * (mockup-v4 admin-accounts.html, T08).
 * - Tìm / lọc (A19), danh sách dạng dòng phẳng; bấm dòng mở chi tiết (A20: chỉ số phiên đang mở).
 * - Tạo (A21) trong khung chi tiết, sửa (A22) trong chi tiết; không giữ mật khẩu, không tự gửi lại.
 * - HAI HỘP RIÊNG:
 *   1) Khoá (A23): chỉ lý do, chỉ thu hồi phiên, KHÔNG xem trước nhóm.
 *   2) Vô hiệu hoá (A29 -> A25): luôn xem trước tác động tới từng nhóm, bắt buộc lý do + ô xác nhận;
 *      409 tải lại bản xem trước, giữ lý do.
 * - Không hiện lời của máy chủ, mã nội bộ, phiên bản (AC-12).
 */

import {
  ApiHttpError,
  type AccountStatusDto,
  type AdminAccountDetailViewDto,
  type AdminAccountViewDto,
  type AdminCreateAccountRequestDto,
  type ApiClient,
  type GroupImpactActionDto,
  type ImpactViewDto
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
  openReasonDialog,
  showAdminFlash
} from './admin-kit.js';
import { createPaginationBar, createSkeletonPlaceholder } from './components.js';
import {
  clearChildren,
  createEl,
  focusElement,
  openConfirmDialog,
  openModalDialog,
  utf8ByteLength,
  type ModalDialogHandle
} from './dom-safe.js';
import { createButton } from './ui-kit.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,50}$/;

export interface AdminCreateValidationResult {
  readonly valid: boolean;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function validateAdminCreateAccountForm(input: AdminCreateAccountRequestDto): AdminCreateValidationResult {
  const fieldErrors: Record<string, string> = {};
  if (input.displayName.trim().length === 0) {
    fieldErrors.displayName = 'Nhập họ tên.';
  }
  if (!USERNAME_PATTERN.test(input.username.trim())) {
    fieldErrors.username = 'Tên đăng nhập gồm 3–50 ký tự: chữ không dấu, số hoặc dấu . _ -';
  }
  if (!EMAIL_PATTERN.test(input.email.trim())) {
    fieldErrors.email = 'Email chưa đúng dạng.';
  }
  const pwBytes = utf8ByteLength(input.initialPassword);
  if (pwBytes < 8 || pwBytes > 72) {
    fieldErrors.initialPassword = 'Mật khẩu tạm cần 8–72 ký tự (chữ có dấu tính hơn một ký tự).';
  }
  return { valid: Object.keys(fieldErrors).length === 0, fieldErrors };
}

export function validateAdminReason(reason: string): string | null {
  const trimmed = reason.trim();
  if (trimmed.length === 0) {
    return 'Nhập lý do trước đã.';
  }
  if (trimmed.length > 500) {
    return 'Lý do tối đa 500 ký tự.';
  }
  return null;
}

export function accountStatusLabel(status: AccountStatusDto): string {
  switch (status) {
    case 'ACTIVE':
      return 'Hoạt động';
    case 'LOCKED':
      return 'Đã khóa'; // e2e-05 khoá chuỗi này
    case 'DEACTIVATED':
      return 'Đã vô hiệu hóa';
  }
}

function accountStatusTone(status: AccountStatusDto): 'ok' | 'soon' | 'later' {
  if (status === 'ACTIVE') return 'ok';
  if (status === 'LOCKED') return 'soon';
  return 'later';
}

function roleLabel(role: AdminAccountViewDto['role']): string {
  return role === 'ADMIN' ? 'Quản trị viên' : 'Người dùng';
}

export function formatGroupImpactLine(
  action: GroupImpactActionDto,
  accounts?: readonly Pick<AdminAccountViewDto, 'accountId' | 'displayName' | 'username'>[]
): string {
  if (action.action === 'TRANSFER_LEADER') {
    const matched = action.successorAccountId
      ? accounts?.find((a) => a.accountId === action.successorAccountId)
      : undefined;
    const successor = matched ? `${matched.displayName} (@${matched.username})` : 'một thành viên khác của nhóm';
    return `Một nhóm gia đình người này làm trưởng nhóm: quyền trưởng nhóm chuyển sang ${successor}.`;
  }
  return 'Một nhóm gia đình người này làm trưởng nhóm: nhóm ngừng hoạt động vì không còn ai để nhận quyền trưởng nhóm.';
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

  const createBtn = createButton('Tạo tài khoản', { kind: 'secondary', icon: 'plus', onClick: () => openCreate() });
  const page = createAdminPage({
    title: 'Tài khoản',
    action: createBtn,
    emptyDetail: 'Chọn một tài khoản để xem.'
  });
  clearChildren(container);
  container.appendChild(page.root);

  function closeOverlays(): void {
    activeModal?.close(false);
    activeModal = null;
    activeConfirmClose?.();
    activeConfirmClose = null;
  }

  function renderTools(): void {
    clearChildren(page.tools);
    page.tools.appendChild(
      createAdminTools({
        search: { id: 'ui19-search-q', placeholder: 'Tìm tên, tên đăng nhập hoặc email', value: searchQuery },
        filters: [
          {
            id: 'ui19-filter-status',
            label: 'Lọc',
            value: statusFilter,
            options: [
              { value: '', label: 'Mọi trạng thái' },
              ...(['ACTIVE', 'LOCKED', 'DEACTIVATED'] as const).map((s) => ({ value: s, label: accountStatusLabel(s) }))
            ]
          }
        ],
        onApply: ({ q, filters }) => {
          searchQuery = q;
          statusFilter = (filters[0] ?? '') as '' | AccountStatusDto;
          void loadAccounts(1);
        }
      })
    );
  }

  async function loadAccounts(nextPage = currentPage): Promise<void> {
    currentPage = nextPage;
    clearChildren(page.list);
    page.list.appendChild(createSkeletonPlaceholder('Đang tải danh sách tài khoản…', 4));
    try {
      const res = await api.listAdminAccounts({
        q: searchQuery || undefined,
        status: statusFilter || undefined,
        page: currentPage,
        pageSize: 20
      });
      if (disposed) return;
      accounts = res.items;
      currentPage = res.page;
      pageSize = res.pageSize;
      totalAccounts = res.total;
      renderList();
    } catch (error) {
      if (disposed) return;
      clearChildren(page.list);
      const text = adminErrorText(error, 'Chưa tải được danh sách tài khoản.');
      if (text) {
        showAdminFlash(
          page.flash,
          'error',
          text,
          createButton('Thử lại', { kind: 'secondary', small: true, onClick: () => void loadAccounts(currentPage) })
        );
      }
    }
  }

  function renderList(): void {
    clearChildren(page.list);
    if (accounts.length === 0) {
      page.list.appendChild(createEmptyRow('Không có tài khoản nào khớp.'));
      return;
    }
    page.list.appendChild(
      createAdminTable({
        caption: 'Danh sách tài khoản',
        columns: [{ label: 'Họ tên' }, { label: 'Tên đăng nhập' }, { label: 'Vai trò' }, { label: 'Trạng thái', minor: true }],
        rows: accounts.map((acc) => ({
          key: acc.accountId,
          title: acc.displayName,
          sub: acc.email,
          cells: [acc.username, roleLabel(acc.role), createStatusCell(accountStatusTone(acc.status), accountStatusLabel(acc.status))],
          selected: acc.accountId === selectedAccountId,
          onOpen: () => void loadAccountDetail(acc.accountId)
        }))
      })
    );
    const pager = createPaginationBar({
      page: currentPage,
      pageSize,
      total: totalAccounts,
      onPageChange: (next) => void loadAccounts(next)
    });
    if (pager) page.list.appendChild(pager);
  }

  function onDetailClosed(): void {
    selectedAccountId = null;
    if (!disposed) renderList();
  }

  async function loadAccountDetail(accountId: string, notice?: string): Promise<void> {
    selectedAccountId = accountId;
    try {
      const detail = await api.getAdminAccount(accountId);
      if (disposed || selectedAccountId !== accountId) return;
      renderList();
      renderDetail(detail, notice);
    } catch (error) {
      if (disposed) return;
      if (notice) page.detail.close();
      const text = adminErrorText(error, 'Chưa mở được tài khoản này.');
      if (text) showAdminFlash(page.flash, 'error', text);
    }
  }

  // ---------------------------------------------------------------------------
  // Tạo tài khoản (trong khung chi tiết)
  // ---------------------------------------------------------------------------

  function openCreate(): void {
    closeOverlays();
    selectedAccountId = null;
    renderList();
    const formFlash = createEl('div', { className: 'adm-detail__flash' });
    const input = (id: string, type: string, autocomplete?: string): HTMLInputElement =>
      createEl('input', { id, className: 'input', attrs: { type, required: true, autocomplete } });
    const displayNameInput = input('ui19-create-display', 'text');
    const usernameInput = input('ui19-create-username', 'text', 'off');
    const emailInput = input('ui19-create-email', 'email');
    const passwordInput = input('ui19-create-password', 'password', 'new-password');
    const errEls = {
      displayName: createEl('p', { className: 'field-error' }),
      username: createEl('p', { className: 'field-error' }),
      email: createEl('p', { className: 'field-error' }),
      initialPassword: createEl('p', { className: 'field-error' })
    };
    const withError = (field: HTMLElement, err: HTMLElement): HTMLElement => {
      field.appendChild(err);
      return field;
    };

    const submitBtn: HTMLButtonElement = createButton('Tạo tài khoản', {
      kind: 'primary',
      block: true,
      onClick: () => {
        clearChildren(formFlash);
        for (const el of Object.values(errEls)) el.textContent = '';
        const payload: AdminCreateAccountRequestDto = {
          displayName: displayNameInput.value.trim(),
          username: usernameInput.value.trim(),
          email: emailInput.value.trim(),
          initialPassword: passwordInput.value
        };
        const validation = validateAdminCreateAccountForm(payload);
        if (!validation.valid) {
          passwordInput.value = '';
          for (const [k, el] of Object.entries(errEls)) el.textContent = validation.fieldErrors[k] ?? '';
          showAdminFlash(formFlash, 'error', Object.values(validation.fieldErrors)[0] ?? 'Thông tin chưa hợp lệ.');
          return;
        }
        submitBtn.disabled = true;
        void (async () => {
          try {
            const created = await api.createAdminAccount(payload);
            passwordInput.value = '';
            if (disposed) return;
            showAdminFlash(page.flash, 'success', 'Đã tạo tài khoản. Gửi mật khẩu tạm cho người dùng.');
            await loadAccounts(1);
            await loadAccountDetail(created.accountId);
          } catch (error) {
            passwordInput.value = '';
            if (disposed) return;
            const text = adminErrorText(error, 'Chưa tạo được tài khoản.');
            if (text) showAdminFlash(formFlash, 'error', text);
          } finally {
            submitBtn.disabled = false;
          }
        })();
      }
    });

    page.detail.open({
      title: 'Tạo tài khoản',
      body: [
        formFlash,
        createEl(
          'div',
          { className: 'form' },
          withError(adminField('ui19-create-display', 'Họ tên', displayNameInput), errEls.displayName),
          withError(adminField('ui19-create-username', 'Tên đăng nhập', usernameInput), errEls.username),
          withError(adminField('ui19-create-email', 'Email', emailInput), errEls.email),
          withError(
            adminField('ui19-create-password', 'Mật khẩu tạm', passwordInput, 'Từ 8 ký tự. Người dùng đổi sau khi đăng nhập.'),
            errEls.initialPassword
          )
        )
      ],
      foot: [submitBtn],
      onClose: onDetailClosed
    });
    focusElement(displayNameInput);
  }

  // ---------------------------------------------------------------------------
  // Chi tiết tài khoản
  // ---------------------------------------------------------------------------

  function renderDetail(detail: AdminAccountDetailViewDto, notice?: string): void {
    const isProtectedAdmin = detail.role === 'ADMIN';
    const formFlash = createEl('div', { className: 'adm-detail__flash' });

    const editDisplayInput = createEl('input', {
      id: 'ui19-edit-display',
      className: 'input',
      attrs: { type: 'text', value: detail.displayName, disabled: isProtectedAdmin }
    });
    const editUsernameInput = createEl('input', {
      id: 'ui19-edit-username',
      className: 'input',
      attrs: { type: 'text', value: detail.username, disabled: isProtectedAdmin }
    });
    const editEmailInput = createEl('input', {
      id: 'ui19-edit-email',
      className: 'input',
      attrs: { type: 'email', value: detail.email, disabled: isProtectedAdmin }
    });

    const foot: HTMLElement[] = [];

    if (!isProtectedAdmin && detail.status !== 'DEACTIVATED') {
      const saveBtn: HTMLButtonElement = createButton('Lưu thay đổi', {
        kind: 'primary',
        block: true,
        onClick: () => {
          saveBtn.disabled = true;
          void (async () => {
            try {
              const nextDisplay = editDisplayInput.value.trim();
              const nextUsername = editUsernameInput.value.trim();
              const nextEmail = editEmailInput.value.trim();
              const displayChanged = nextDisplay !== detail.displayName;
              await api.updateAdminAccount(detail.accountId, {
                expectedVersion: detail.version,
                username: nextUsername !== detail.username ? nextUsername : undefined,
                email: nextEmail !== detail.email ? nextEmail : undefined,
                displayName: displayChanged ? nextDisplay : undefined,
                expectedProfileVersion: displayChanged ? detail.profileVersion : undefined
              });
              if (disposed) return;
              showAdminFlash(page.flash, 'success', 'Đã lưu thay đổi.');
              await loadAccounts(currentPage);
              await loadAccountDetail(detail.accountId);
            } catch (error) {
              if (disposed) return;
              const text = adminErrorText(error, 'Chưa lưu được thay đổi.');
              if (error instanceof ApiHttpError && error.status === 409) {
                // Khung cũ bị vẽ lại: câu báo đi vào khung MỚI.
                await loadAccountDetail(detail.accountId, text ?? undefined);
                return;
              }
              if (text) showAdminFlash(formFlash, 'error', text);
            } finally {
              saveBtn.disabled = false;
            }
          })();
        }
      });
      foot.push(saveBtn);
    }

    if (!isProtectedAdmin) {
      if (detail.status === 'ACTIVE') {
        const lockBtn: HTMLButtonElement = createButton('Khoá tài khoản', {
          kind: 'secondary',
          block: true,
          onClick: () => openLockDialog(detail, lockBtn)
        });
        foot.push(lockBtn);
      }
      if (detail.status === 'LOCKED') {
        const unlockBtn: HTMLButtonElement = createButton('Mở khoá', {
          kind: 'secondary',
          block: true,
          onClick: () => {
            closeOverlays();
            activeConfirmClose = openConfirmDialog({
              title: `Mở khoá ${detail.displayName}?`,
              message: 'Người này đăng nhập lại được ngay.',
              confirmLabel: 'Mở khoá',
              cancelLabel: 'Huỷ',
              triggerEl: unlockBtn,
              onConfirm: async () => {
                try {
                  await api.unlockAdminAccount(detail.accountId, { expectedVersion: detail.version });
                  if (disposed) return;
                  showAdminFlash(page.flash, 'success', `Đã mở khoá ${detail.displayName}.`);
                  await loadAccounts(currentPage);
                  await loadAccountDetail(detail.accountId);
                } catch (error) {
                  if (disposed) return;
                  const text = adminErrorText(error, 'Chưa mở khoá được.');
                  if (error instanceof ApiHttpError && error.status === 409) {
                    await loadAccountDetail(detail.accountId, text ?? undefined);
                    return;
                  }
                  if (text) showAdminFlash(page.flash, 'error', text);
                }
              }
            });
          }
        });
        foot.push(unlockBtn);
      }
      if (detail.status !== 'DEACTIVATED') {
        const deactivateBtn: HTMLButtonElement = createButton('Vô hiệu hoá', {
          kind: 'text',
          block: true,
          onClick: () => void openDeactivateDialog(detail, deactivateBtn)
        });
        deactivateBtn.classList.add('btn--danger-text');
        foot.push(deactivateBtn);
      }
    }

    page.detail.open({
      title: detail.displayName,
      body: [
        formFlash,
        createFacts([
          ['Tên đăng nhập', detail.username],
          ['Vai trò', roleLabel(detail.role)],
          ['Trạng thái', createStatusCell(accountStatusTone(detail.status), accountStatusLabel(detail.status))],
          ['Đang đăng nhập', detail.activeSessionCount > 0 ? `trên ${detail.activeSessionCount} máy` : 'Không']
        ]),
        isProtectedAdmin
          ? createEl('p', { className: 'notice' }, 'Tài khoản quản trị được bảo vệ: không sửa, khoá hay vô hiệu hoá ở đây.')
          : null,
        createEl(
          'div',
          { className: 'form' },
          adminField('ui19-edit-display', 'Họ tên', editDisplayInput),
          adminField('ui19-edit-username', 'Tên đăng nhập', editUsernameInput),
          adminField('ui19-edit-email', 'Email', editEmailInput)
        ),
        !isProtectedAdmin && detail.status !== 'DEACTIVATED'
          ? createEl(
              'p',
              { className: 'hint' },
              'Khoá chỉ đăng xuất người này và chặn đăng nhập. Vô hiệu hoá luôn cho xem trước ảnh hưởng tới nhóm gia đình.'
            )
          : null
      ],
      foot,
      onClose: onDetailClosed
    });
    if (notice) showAdminFlash(formFlash, 'warn', notice);
  }

  /** Hộp Khoá (A23): chỉ lý do, chỉ thu hồi phiên; KHÔNG xem trước nhóm. */
  function openLockDialog(detail: AdminAccountDetailViewDto, triggerEl: HTMLElement): void {
    closeOverlays();
    let currentVersion = detail.version;
    activeModal = openReasonDialog({
      id: 'ui19-lock-reason',
      title: `Khoá ${detail.displayName}?`,
      message:
        'Người này bị đăng xuất khỏi mọi máy và không đăng nhập được cho tới khi mở khoá. Nhóm gia đình giữ nguyên.',
      label: 'Lý do khoá',
      confirmLabel: 'Khoá tài khoản',
      triggerEl,
      validate: validateAdminReason,
      onConfirm: async (reason, showError) => {
        try {
          await api.lockAdminAccount(detail.accountId, { expectedVersion: currentVersion, reason });
          if (disposed) return true;
          showAdminFlash(
            page.flash,
            'success',
            'Đã khoá tài khoản. Người này không đăng nhập được cho tới khi mở khoá.'
          );
          await loadAccounts(currentPage);
          await loadAccountDetail(detail.accountId);
          return true;
        } catch (error) {
          if (error instanceof ApiHttpError && error.status === 409) {
            try {
              const refreshed = await api.getAdminAccount(detail.accountId);
              currentVersion = refreshed.version;
              if (!disposed) renderDetail(refreshed);
              showError(
                `Tài khoản vừa thay đổi (hiện: ${accountStatusLabel(refreshed.status)}). Lý do vẫn giữ, hãy kiểm tra rồi xác nhận lại.`
              );
              return false;
            } catch {
              /* báo câu chung bên dưới */
            }
          }
          const text = adminErrorText(error, 'Chưa khoá được tài khoản.');
          if (text) showError(text);
          return false;
        }
      }
    });
  }

  /**
   * Hộp Vô hiệu hoá (A29 xem trước -> A25): hiện tác động tới từng nhóm; 409 tải lại bản xem trước,
   * giữ lý do, không tự gửi lại.
   */
  async function openDeactivateDialog(detail: AdminAccountDetailViewDto, triggerEl: HTMLElement): Promise<void> {
    let impact: ImpactViewDto;
    let currentVersion = detail.version;
    try {
      impact = await api.previewAdminAccountDeactivation(detail.accountId);
    } catch (error) {
      const text = adminErrorText(error, 'Chưa xem trước được tác động.');
      if (text) showAdminFlash(page.flash, 'error', text);
      return;
    }
    if (disposed) return;

    closeOverlays();
    const modal = openModalDialog({ title: `Vô hiệu hoá ${detail.displayName}?`, triggerEl });
    activeModal = modal;

    const errorSlot = createEl('div');
    const impactHost = createEl('div');
    const reasonInput = createEl('textarea', {
      id: 'ui19-deactivate-reason',
      className: 'input',
      attrs: { rows: '3', required: true }
    });
    const confirmImpactCheck = createEl('input', {
      id: 'ui19-deactivate-confirm-impact',
      attrs: { type: 'checkbox' }
    });
    const showError = (message: string, kind: 'errbox' | 'notice' = 'errbox'): void => {
      clearChildren(errorSlot);
      errorSlot.appendChild(createEl('p', { className: kind, attrs: { role: 'alert' } }, message));
    };

    const knownSuccessors: Pick<AdminAccountViewDto, 'accountId' | 'displayName' | 'username'>[] = accounts.map(
      (a) => ({ accountId: a.accountId, displayName: a.displayName, username: a.username })
    );

    async function hydrateMissingSuccessors(): Promise<void> {
      const missingIds = [
        ...new Set(
          impact.groupActions
            .map((act) => act.successorAccountId)
            .filter(
              (id): id is string =>
                typeof id === 'string' && id.length > 0 && !knownSuccessors.some((a) => a.accountId === id)
            )
        )
      ];
      if (missingIds.length === 0) return;
      const fetched = await Promise.all(missingIds.map((id) => api.getAdminAccount(id).catch(() => null)));
      let added = false;
      for (const acc of fetched) {
        if (acc && !knownSuccessors.some((a) => a.accountId === acc.accountId)) {
          knownSuccessors.push({ accountId: acc.accountId, displayName: acc.displayName, username: acc.username });
          added = true;
        }
      }
      if (added && !disposed) renderImpactPreview();
    }

    function renderImpactPreview(): void {
      clearChildren(impactHost);
      impactHost.appendChild(createEl('p', { className: 'lead' }, 'Xem trước điều sẽ xảy ra:'));
      impactHost.appendChild(
        createEl(
          'ul',
          { className: 'adm-impact' },
          createEl('li', {}, 'Người này bị đăng xuất khỏi mọi máy và không dùng được tài khoản nữa.'),
          ...(impact.groupActions.length === 0
            ? [createEl('li', {}, 'Người này không làm trưởng nhóm gia đình nào nên không nhóm nào bị đổi.')]
            : impact.groupActions.map((act) => createEl('li', {}, formatGroupImpactLine(act, knownSuccessors))))
        )
      );
    }

    renderImpactPreview();
    void hydrateMissingSuccessors();

    const cancelBtn = createButton('Huỷ', { kind: 'text', block: true, onClick: () => modal.close(true) });
    const confirmBtn: HTMLButtonElement = createButton('Vô hiệu hoá', {
      kind: 'danger',
      block: true,
      onClick: () => {
        void (async () => {
          clearChildren(errorSlot);
          const reasonErr = validateAdminReason(reasonInput.value);
          if (reasonErr) {
            showError(reasonErr);
            focusElement(reasonInput);
            return;
          }
          if (!confirmImpactCheck.checked) {
            showError('Tích ô xác nhận đã xem ảnh hưởng ở trên trước đã.');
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
            if (disposed) return;
            showAdminFlash(page.flash, 'success', `Đã vô hiệu hoá ${detail.displayName}.`);
            await loadAccounts(currentPage);
            await loadAccountDetail(detail.accountId);
          } catch (error) {
            if (error instanceof ApiHttpError && error.status === 409) {
              try {
                const [refreshedDetail, refreshedImpact] = await Promise.all([
                  api.getAdminAccount(detail.accountId),
                  api.previewAdminAccountDeactivation(detail.accountId)
                ]);
                currentVersion = refreshedDetail.version;
                impact = refreshedImpact;
                confirmImpactCheck.checked = false;
                if (!disposed) renderDetail(refreshedDetail);
                renderImpactPreview();
                void hydrateMissingSuccessors();
                showError(
                  'Ảnh hưởng tới nhóm vừa thay đổi. Đã tải bản xem trước mới, lý do vẫn giữ. Hãy xem lại rồi xác nhận.',
                  'notice'
                );
                return;
              } catch {
                /* báo câu chung bên dưới */
              }
            }
            const text = adminErrorText(error, 'Chưa vô hiệu hoá được tài khoản.');
            if (text) showError(text);
          } finally {
            modal.setBusy(false);
            confirmBtn.disabled = false;
            cancelBtn.disabled = false;
          }
        })();
      }
    });

    modal.body.appendChild(
      createEl(
        'div',
        { className: 'form' },
        impactHost,
        errorSlot,
        adminField('ui19-deactivate-reason', 'Lý do vô hiệu hoá', reasonInput),
        createEl(
          'label',
          { className: 'check', attrs: { for: 'ui19-deactivate-confirm-impact' } },
          confirmImpactCheck,
          createEl('span', {}, 'Tôi đã xem ảnh hưởng ở trên. Việc này không hoàn tác được.')
        ),
        createEl('div', { className: 'btns' }, confirmBtn, cancelBtn)
      )
    );
    focusElement(reasonInput);
  }

  renderTools();
  void loadAccounts(1);

  return () => {
    disposed = true;
    closeOverlays();
    page.dispose();
  };
}
