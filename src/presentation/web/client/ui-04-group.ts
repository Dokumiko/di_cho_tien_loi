/**
 * UI-04 Nhóm gia đình (TKCT-BT-1.0, UC-04, ST-05..ST-07, A09-A18, A28).
 * - Create family group (A09)
 * - My invitations inbox (A13, A14 ACCEPT/REJECT; pending never opens group inventory)
 * - Group details, member list, leader actions (A10, A11, A12, A28, A15, A16)
 * - Leader transfer (A18) committed before leave (A17); last-leader confirm deactivate group
 */

import {
  ApiHttpError,
  ApiNetworkError,
  type AlreadyMemberResultDto,
  type ApiClient,
  type GroupViewDto,
  type InvitationStatusDto,
  type InvitationViewDto,
  type MemberViewDto,
  type ScopeOptionDto,
  type ScopeSelectionDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createKpiGrid,
  createPageHeader,
  createSkeletonPlaceholder,
  createStatCard,
  getInitials,
  type SemanticTone
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  openConfirmDialog,
  openModalDialog,
  type ModalDialogHandle
} from './dom-safe.js';
import { createIcon } from './icons.js';

export type LeaveGroupMode =
  | 'NORMAL_LEAVE'
  | 'TRANSFER_REQUIRED'
  | 'DEACTIVATE_GROUP_CONFIRM';

export interface CreateGroupValidationResult {
  readonly valid: boolean;
  readonly fieldErrors: Readonly<Record<string, string>>;
}

export function validateCreateGroupForm(input: {
  readonly name: string;
  readonly description?: string;
}): CreateGroupValidationResult {
  const fieldErrors: Record<string, string> = {};
  const trimmedName = input.name.trim();
  if (trimmedName.length === 0) {
    fieldErrors.name = 'Tên nhóm không được để trống.';
  } else if (trimmedName.length > 100) {
    fieldErrors.name = 'Tên nhóm không được vượt quá 100 ký tự.';
  }
  if (input.description && input.description.trim().length > 500) {
    fieldErrors.description = 'Mô tả nhóm không được vượt quá 500 ký tự.';
  }
  return {
    valid: Object.keys(fieldErrors).length === 0,
    fieldErrors
  };
}

export function validateInviteIdentifier(identifier: string): string | null {
  const trimmed = identifier.trim();
  if (trimmed.length === 0) {
    return 'Vui lòng nhập email hoặc tên đăng nhập của người được mời.';
  }
  return null;
}

export function resolveLeaveGroupMode(
  group: Pick<GroupViewDto, 'currentUserIsLeader'>,
  members: readonly Pick<MemberViewDto, 'accountId' | 'membershipStatus'>[],
  currentAccountId: string
): LeaveGroupMode {
  if (!group.currentUserIsLeader) {
    return 'NORMAL_LEAVE';
  }
  const otherActiveMembers = members.filter(
    (m) => m.membershipStatus === 'ACTIVE' && m.accountId !== currentAccountId
  );
  return otherActiveMembers.length > 0 ? 'TRANSFER_REQUIRED' : 'DEACTIVATE_GROUP_CONFIRM';
}

export function invitationStatusLabel(status: InvitationStatusDto): string {
  switch (status) {
    case 'PENDING':
      return 'Đang chờ';
    case 'ACCEPTED':
      return 'Đã chấp nhận';
    case 'REJECTED':
      return 'Đã từ chối';
    case 'CANCELLED':
      return 'Đã hủy';
    case 'EXPIRED':
      return 'Đã hết hạn';
  }
}

function invitationTone(status: InvitationStatusDto): SemanticTone {
  switch (status) {
    case 'PENDING':
      return 'warn';
    case 'ACCEPTED':
      return 'ok';
    case 'REJECTED':
    case 'CANCELLED':
    case 'EXPIRED':
      return 'muted';
  }
}

function isAlreadyMemberResult(
  value: InvitationViewDto | AlreadyMemberResultDto
): value is AlreadyMemberResultDto {
  return 'alreadyMember' in value && value.alreadyMember === true;
}

export interface Ui04MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly currentAccountId: string;
  readonly currentScopeId: string | null;
  readonly onScopeSelectionUpdated: (selection: ScopeSelectionDto) => void;
  readonly onNavigateProfile: () => void;
}

export function mountUi04Group(options: Ui04MountOptions): () => void {
  const { container, api, currentAccountId } = options;
  let disposed = false;
  let activeModal: ModalDialogHandle | null = null;
  let activeConfirmClose: (() => void) | null = null;

  let scopeSelection: ScopeSelectionDto | null = null;
  let selectedGroupScopeId: string | null = null;
  let myInvitations: readonly InvitationViewDto[] = [];
  let myInvitationFilter: 'PENDING' | 'ALL' = 'PENDING';

  let activeGroup: GroupViewDto | null = null;
  let groupMembers: readonly MemberViewDto[] = [];
  let groupInvitations: readonly InvitationViewDto[] = [];
  let groupLoading = false;
  let groupLoadError: string | null = null;

  const statusSlot = createEl('div');
  const bodySlot = createEl('div', { className: 'stack-lg' });

  const focusCreateGroup = (): void => {
    const input = container.querySelector<HTMLElement>('#ui04-create-name');
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' });
      focusElement(input);
    }
  };

  clearChildren(container);
  container.appendChild(
    createEl(
      'section',
      { className: 'stack-lg' },
      createPageHeader({
        title: 'Nhóm gia đình',
        subtitle: 'Tạo không gian đi chợ chung, quản lý thành viên, phản hồi lời mời hoặc chuyển quyền trưởng nhóm.',
        actions: [
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: { click: focusCreateGroup }
            },
            createIcon('plus', 'sm'),
            'Tạo nhóm mới'
          ),
          createEl(
            'button',
            {
              className: 'btn btn--sm',
              attrs: { type: 'button' },
              on: { click: () => void loadAll(selectedGroupScopeId) }
            },
            createIcon('refresh', 'sm'),
            'Tải lại'
          )
        ],
        note: 'Lời mời đang chờ không cho vào kho của nhóm. Chấp nhận lời mời không tự cấp quyền dùng ràng buộc cá nhân.'
      }),
      statusSlot,
      bodySlot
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
    const icon =
      kind === 'error'
        ? createIcon('alert-circle', 'md')
        : kind === 'warn'
          ? createIcon('alert-triangle', 'md')
          : kind === 'success'
            ? createIcon('check-circle', 'md')
            : createIcon('info', 'md');
    const banner = createBanner(kind, message, { icon });
    statusSlot.appendChild(banner);
    if (kind === 'error' || kind === 'warn') {
      focusElement(banner);
    }
  }

  function getGroupScopes(): ScopeOptionDto[] {
    return (scopeSelection?.scopes ?? []).filter((s) => s.type === 'GROUP');
  }

  async function loadGroupDetails(scopeId: string): Promise<void> {
    groupLoading = true;
    groupLoadError = null;
    renderAll();

    try {
      const [group, membersPage] = await Promise.all([
        api.getGroup(scopeId),
        api.listGroupMembers(scopeId, { page: 1, pageSize: 100 })
      ]);
      if (disposed) {
        return;
      }
      activeGroup = group;
      groupMembers = membersPage.items;
      if (group.currentUserIsLeader) {
        const invPage = await api.listGroupInvitations(scopeId, {
          status: 'PENDING',
          page: 1,
          pageSize: 100
        });
        if (disposed) {
          return;
        }
        groupInvitations = invPage.items;
      } else {
        groupInvitations = [];
      }
      groupLoading = false;
      renderAll();
    } catch (error) {
      if (disposed) {
        return;
      }
      groupLoading = false;
      activeGroup = null;
      groupMembers = [];
      groupInvitations = [];
      if (error instanceof ApiHttpError && error.status === 401) {
        return;
      }
      groupLoadError =
        error instanceof Error ? error.message : 'Không tải được thông tin nhóm.';
      renderAll();
    }
  }

  async function loadAll(preferredGroupScopeId?: string | null): Promise<void> {
    clearChildren(bodySlot);
    bodySlot.appendChild(
      createSkeletonPlaceholder('Đang tải danh sách nhóm và lời mời…', 4)
    );

    try {
      const [loadedScopes, loadedMyInvitations] = await Promise.all([
        api.listScopes(),
        api.listMyInvitations({
          status: myInvitationFilter === 'PENDING' ? 'PENDING' : undefined,
          page: 1,
          pageSize: 50
        })
      ]);
      if (disposed) {
        return;
      }

      scopeSelection = loadedScopes;
      options.onScopeSelectionUpdated(loadedScopes);
      myInvitations = loadedMyInvitations.items;

      const groupScopes = getGroupScopes();
      const candidate =
        preferredGroupScopeId ??
        selectedGroupScopeId ??
        (loadedScopes.currentScopeId &&
        groupScopes.some((g) => g.scopeId === loadedScopes.currentScopeId)
          ? loadedScopes.currentScopeId
          : null);

      if (candidate && groupScopes.some((g) => g.scopeId === candidate)) {
        selectedGroupScopeId = candidate;
      } else {
        selectedGroupScopeId = groupScopes[0]?.scopeId ?? null;
      }

      if (selectedGroupScopeId) {
        await loadGroupDetails(selectedGroupScopeId);
      } else {
        activeGroup = null;
        groupMembers = [];
        groupInvitations = [];
        renderAll();
      }
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiHttpError && error.status === 401) {
        return;
      }
      clearChildren(bodySlot);
      showStatus(
        'error',
        error instanceof Error ? error.message : 'Không tải được dữ liệu nhóm gia đình.'
      );
      bodySlot.appendChild(
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: { click: () => void loadAll() }
            },
            createIcon('refresh', 'sm'),
            'Thử tải lại'
          )
        )
      );
    }
  }

  function openTransferLeaderDialog(group: GroupViewDto, triggerEl: HTMLElement): void {
    const candidates = groupMembers.filter(
      (m) => m.membershipStatus === 'ACTIVE' && m.accountId !== currentAccountId
    );
    if (candidates.length === 0) {
      showStatus(
        'warn',
        'Không có thành viên đang hoạt động nào khác để chuyển quyền trưởng nhóm.'
      );
      return;
    }

    closeOverlays();
    const modal = openModalDialog({
      title: `Chuyển trưởng nhóm · ${group.name}`,
      triggerEl
    });
    activeModal = modal;

    const modalErrorSlot = createEl('div');
    const successorSelect = createEl('select', {
      id: 'ui04-transfer-successor',
      className: 'input'
    });
    for (const member of candidates) {
      successorSelect.appendChild(
        createEl('option', { attrs: { value: member.accountId } }, member.displayName)
      );
    }

    const confirmCheck = createEl('input', {
      id: 'ui04-transfer-confirm',
      attrs: { type: 'checkbox' }
    });

    const cancelBtn = createEl(
      'button',
      {
        className: 'btn',
        attrs: { type: 'button' },
        on: {
          click: () => {
            modal.close(true);
            activeModal = null;
          }
        }
      },
      'Hủy'
    );

    const submitBtn = createEl(
      'button',
      {
        className: 'btn btn--primary',
        attrs: { type: 'button' },
        on: {
          click: () => {
            void (async () => {
              clearChildren(modalErrorSlot);
              if (!confirmCheck.checked) {
                modalErrorSlot.appendChild(
                  createBanner('error', 'Bạn cần xác nhận trước khi chuyển quyền trưởng nhóm.', {
                    icon: createIcon('alert-circle', 'md')
                  })
                );
                focusElement(confirmCheck);
                return;
              }
              modal.setBusy(true);
              submitBtn.disabled = true;
              cancelBtn.disabled = true;
              try {
                await api.transferGroupLeader(group.groupId, {
                  expectedVersion: group.version,
                  successorAccountId: successorSelect.value,
                  confirmed: true
                });
                modal.close(true);
                activeModal = null;
                showStatus(
                  'success',
                  'Đã chuyển quyền trưởng nhóm thành công. Nếu muốn rời nhóm, bạn có thể thực hiện lệnh Rời nhóm ngay bây giờ.'
                );
                await loadGroupDetails(group.groupId);
              } catch (error) {
                if (error instanceof ApiHttpError && error.status === 409) {
                  modal.close(true);
                  activeModal = null;
                  showStatus('warn', 'Thông tin nhóm đã thay đổi. Đang tải lại bản mới nhất…');
                  await loadGroupDetails(group.groupId);
                } else {
                  const msg =
                    error instanceof Error ? error.message : 'Không thể chuyển quyền trưởng nhóm.';
                  modalErrorSlot.appendChild(
                    createBanner('error', msg, { icon: createIcon('alert-circle', 'md') })
                  );
                }
              } finally {
                modal.setBusy(false);
                submitBtn.disabled = false;
                cancelBtn.disabled = false;
              }
            })();
          }
        }
      },
      'Xác nhận chuyển quyền'
    );

    modal.body.appendChild(
      createEl(
        'div',
        { className: 'stack-md' },
        modalErrorSlot,
        createEl(
          'p',
          { className: 'muted' },
          'Sau khi chuyển quyền được xác nhận trên máy chủ, bạn sẽ trở thành thành viên thường và có thể rời nhóm.'
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui04-transfer-successor' } }, 'Chọn trưởng nhóm mới'),
          successorSelect
        ),
        createEl(
          'label',
          { className: 'checkbox-row', attrs: { for: 'ui04-transfer-confirm' } },
          confirmCheck,
          createEl('span', {}, 'Tôi xác nhận chuyển vai trò trưởng nhóm cho thành viên đã chọn.')
        ),
        createEl('div', { className: 'actions dialog__actions' }, cancelBtn, submitBtn)
      )
    );
    focusElement(successorSelect);
  }

  function handleLeaveGroupClick(group: GroupViewDto, triggerEl: HTMLElement): void {
    const mode = resolveLeaveGroupMode(group, groupMembers, currentAccountId);

    if (mode === 'TRANSFER_REQUIRED') {
      closeOverlays();
      const modal = openModalDialog({
        title: 'Cần chuyển trưởng nhóm trước khi rời',
        triggerEl
      });
      activeModal = modal;

      modal.body.appendChild(
        createEl(
          'div',
          { className: 'stack-md' },
          createEl(
            'p',
            {},
            'Bạn đang là trưởng nhóm và nhóm vẫn còn thành viên khác đang hoạt động. Bạn phải chọn và xác nhận chuyển quyền trưởng nhóm trước khi rời nhóm.'
          ),
          createEl(
            'div',
            { className: 'actions dialog__actions' },
            createEl(
              'button',
              {
                className: 'btn',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    modal.close(true);
                    activeModal = null;
                  }
                }
              },
              'Đóng'
            ),
            createEl(
              'button',
              {
                className: 'btn btn--primary',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    modal.close(false);
                    activeModal = null;
                    openTransferLeaderDialog(group, triggerEl);
                  }
                }
              },
              'Mở hộp thoại chuyển trưởng nhóm'
            )
          )
        )
      );
      return;
    }

    const isDeactivate = mode === 'DEACTIVATE_GROUP_CONFIRM';
    closeOverlays();
    activeConfirmClose = openConfirmDialog({
      title: isDeactivate
        ? `Ngừng hoạt động nhóm "${group.name}" và rời nhóm?`
        : `Rời khỏi nhóm "${group.name}"?`,
      message: isDeactivate
        ? 'Bạn là thành viên cuối cùng của nhóm. Xác nhận rời sẽ ngừng hoạt động nhóm, hủy các lời mời đang chờ, thu hồi quyền dùng ràng buộc và chuyển phạm vi về Cá nhân. Hủy sẽ không gửi yêu cầu.'
        : 'Các phân công mua sắm chưa hoàn thành và quyền dùng ràng buộc trong nhóm sẽ được gỡ. Dữ liệu đã mua vẫn được giữ lại.',
      confirmLabel: isDeactivate ? 'Xác nhận ngừng nhóm & rời' : 'Xác nhận rời nhóm',
      danger: true,
      triggerEl,
      onConfirm: async () => {
        try {
          await api.leaveGroup(group.groupId, {
            expectedVersion: group.version,
            confirmDeactivateGroup: isDeactivate
          });
          showStatus(
            'success',
            isDeactivate
              ? `Đã ngừng hoạt động và rời nhóm "${group.name}".`
              : `Đã rời khỏi nhóm "${group.name}".`
          );
          selectedGroupScopeId = null;
          await loadAll(null);
        } catch (error) {
          if (error instanceof ApiHttpError && error.status === 409) {
            showStatus('warn', 'Trạng thái nhóm đã thay đổi. Đang tải lại…');
            await loadGroupDetails(group.groupId);
          } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
            showStatus('error', error.message);
          }
        }
      }
    });
  }

  function renderCreateGroupCard(): HTMLElement {
    const nameInput = createEl('input', {
      id: 'ui04-create-name',
      className: 'input',
      attrs: { type: 'text', placeholder: 'Ví dụ: Gia đình A', required: true }
    });
    const nameErr = createEl('span', { className: 'field-error' });

    const descInput = createEl('input', {
      id: 'ui04-create-desc',
      className: 'input',
      attrs: { type: 'text', placeholder: 'Mô tả ngắn (không bắt buộc)' }
    });
    const descErr = createEl('span', { className: 'field-error' });

    const submitBtn = createEl(
      'button',
      { className: 'btn btn--primary', attrs: { type: 'submit' } },
      createIcon('plus', 'sm'),
      'Tạo nhóm gia đình'
    );

    const form = createEl(
      'form',
      {
        className: 'stack-md',
        attrs: { novalidate: true },
        on: {
          submit: (event) => {
            event.preventDefault();
            nameErr.textContent = '';
            descErr.textContent = '';
            nameInput.removeAttribute('aria-invalid');
            descInput.removeAttribute('aria-invalid');

            const validation = validateCreateGroupForm({
              name: nameInput.value,
              description: descInput.value
            });
            if (!validation.valid) {
              if (validation.fieldErrors.name) {
                nameErr.textContent = validation.fieldErrors.name;
                nameInput.setAttribute('aria-invalid', 'true');
                focusElement(nameInput);
              }
              if (validation.fieldErrors.description) {
                descErr.textContent = validation.fieldErrors.description;
                descInput.setAttribute('aria-invalid', 'true');
              }
              return;
            }

            void (async () => {
              submitBtn.disabled = true;
              submitBtn.textContent = 'Đang tạo…';
              try {
                const created = await api.createGroup({
                  name: nameInput.value.trim(),
                  description: descInput.value.trim() || null
                });
                showStatus('success', `Đã tạo nhóm "${created.name}".`);
                await loadAll(created.groupId);
              } catch (error) {
                if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
                  showStatus('error', error.message);
                }
              } finally {
                submitBtn.disabled = false;
                clearChildren(submitBtn);
                submitBtn.appendChild(createIcon('plus', 'sm'));
                submitBtn.appendChild(document.createTextNode('Tạo nhóm gia đình'));
              }
            })();
          }
        }
      },
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui04-create-name' } }, 'Tên nhóm'),
          nameInput,
          nameErr
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui04-create-desc' } }, 'Mô tả'),
          descInput,
          descErr
        )
      ),
      createEl('div', { className: 'actions' }, submitBtn)
    );

    return createCard({
      title: 'Tạo nhóm mới',
      subtitle: 'Người tạo mặc định là Trưởng nhóm và có phạm vi kho dùng chung riêng cho nhóm.',
      body: form
    });
  }

  function renderMyInvitationsCard(): HTMLElement {
    const filterSelect = createEl(
      'select',
      {
        id: 'ui04-my-inv-filter',
        className: 'input',
        on: {
          change: () => {
            myInvitationFilter = filterSelect.value as 'PENDING' | 'ALL';
            void loadAll(selectedGroupScopeId);
          }
        }
      },
      createEl('option', { attrs: { value: 'PENDING' } }, 'Chỉ lời mời đang chờ'),
      createEl('option', { attrs: { value: 'ALL' } }, 'Tất cả lời mời của tôi')
    );
    filterSelect.value = myInvitationFilter;

    const pendingCount = myInvitations.filter((i) => i.status === 'PENDING').length;

    const tableOrEmpty =
      myInvitations.length === 0
        ? createEmptyState({
            icon: 'mail',
            title: 'Chưa có lời mời phù hợp',
            description: 'Khi trưởng nhóm khác mời bạn bằng email hoặc tên đăng nhập, lời mời sẽ xuất hiện tại đây.'
          })
        : createEl(
            'table',
            { className: 'data-table' },
            createEl(
              'thead',
              {},
              createEl(
                'tr',
                {},
                createEl('th', { attrs: { scope: 'col' } }, 'Nhóm'),
                createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái'),
                createEl('th', { attrs: { scope: 'col' } }, 'Hạn phản hồi'),
                createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
              )
            ),
            createEl(
              'tbody',
              {},
              ...myInvitations.map((inv) => {
                const isPending = inv.status === 'PENDING';
                const actionCell = createEl('td', { attrs: { 'data-label': 'Thao tác' } });

                if (isPending) {
                  const acceptBtn = createEl(
                    'button',
                    {
                      className: 'btn btn--primary btn--sm',
                      attrs: { type: 'button' },
                      on: {
                        click: () => {
                          void (async () => {
                            acceptBtn.disabled = true;
                            try {
                              await api.respondInvitation(inv.invitationId, {
                                decision: 'ACCEPT',
                                expectedVersion: inv.version
                              });
                              clearChildren(statusSlot);
                              const profileLink = createEl(
                                'button',
                                {
                                  className: 'btn btn--sm',
                                  attrs: { type: 'button' },
                                  on: { click: () => options.onNavigateProfile() }
                                },
                                'Mở Hồ sơ để cấp quyền (UI-03)'
                              );
                              const banner = createBanner(
                                'success',
                                `Đã tham gia nhóm "${inv.groupName}". Nếu muốn hệ thống dùng ràng buộc ăn uống của bạn cho nhóm này, hãy tự cấp quyền tại Hồ sơ (UI-03).`,
                                {
                                  icon: createIcon('check-circle', 'md'),
                                  action: profileLink
                                }
                              );
                              statusSlot.appendChild(banner);
                              await loadAll(inv.groupId);
                            } catch (error) {
                              if (error instanceof ApiHttpError && error.status === 409) {
                                showStatus(
                                  'warn',
                                  'Lời mời đã hết hạn, bị hủy hoặc đã phản hồi trước đó. Đang tải lại khay lời mời…'
                                );
                                await loadAll(selectedGroupScopeId);
                              } else if (
                                error instanceof ApiHttpError ||
                                error instanceof ApiNetworkError
                              ) {
                                showStatus('error', error.message);
                              }
                            } finally {
                              acceptBtn.disabled = false;
                            }
                          })();
                        }
                      }
                    },
                    'Chấp nhận'
                  );

                  const rejectBtn = createEl(
                    'button',
                    {
                      className: 'btn btn--sm',
                      attrs: { type: 'button' },
                      on: {
                        click: () => {
                          void (async () => {
                            rejectBtn.disabled = true;
                            try {
                              await api.respondInvitation(inv.invitationId, {
                                decision: 'REJECT',
                                expectedVersion: inv.version
                              });
                              showStatus('info', `Đã từ chối lời mời vào nhóm "${inv.groupName}".`);
                              await loadAll(selectedGroupScopeId);
                            } catch (error) {
                              if (error instanceof ApiHttpError && error.status === 409) {
                                showStatus(
                                  'warn',
                                  'Lời mời không còn ở trạng thái chờ. Đang tải lại…'
                                );
                                await loadAll(selectedGroupScopeId);
                              } else if (
                                error instanceof ApiHttpError ||
                                error instanceof ApiNetworkError
                              ) {
                                showStatus('error', error.message);
                              }
                            } finally {
                              rejectBtn.disabled = false;
                            }
                          })();
                        }
                      }
                    },
                    'Từ chối'
                  );

                  actionCell.appendChild(
                    createEl('div', { className: 'actions' }, acceptBtn, rejectBtn)
                  );
                } else {
                  actionCell.textContent = '—';
                }

                return createEl(
                  'tr',
                  {},
                  createEl('td', { attrs: { 'data-label': 'Nhóm' } }, createEl('strong', {}, inv.groupName)),
                  createEl(
                    'td',
                    { attrs: { 'data-label': 'Trạng thái' } },
                    createBadge(invitationStatusLabel(inv.status), invitationTone(inv.status))
                  ),
                  createEl('td', { attrs: { 'data-label': 'Hạn phản hồi' } }, inv.expiresAt),
                  actionCell
                );
              })
            )
          );

    return createCard({
      title: 'Khay lời mời của tôi',
      subtitle: 'Chấp nhận hoặc từ chối lời mời tham gia nhóm gia đình.',
      headerRight:
        pendingCount > 0 ? createBadge(`${pendingCount} đang chờ`, 'culinary', 'mail') : undefined,
      body: [
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui04-my-inv-filter' } }, 'Hiển thị'),
            filterSelect
          )
        ),
        tableOrEmpty
      ]
    });
  }

  function renderActiveGroupCard(): HTMLElement {
    const groupScopes = getGroupScopes();
    if (groupScopes.length === 0) {
      return createCard({
        title: 'Nhóm đang tham gia',
        body: createEmptyState({
          icon: 'users',
          title: 'Bạn chưa tham gia nhóm gia đình nào',
          description:
            'Hãy tạo nhóm mới ở bên dưới hoặc chấp nhận lời mời từ thành viên gia đình.'
        })
      });
    }

    const groupSelect = createEl('select', {
      id: 'ui04-group-select',
      className: 'input',
      on: {
        change: () => {
          selectedGroupScopeId = groupSelect.value;
          void loadGroupDetails(selectedGroupScopeId);
        }
      }
    });
    for (const g of groupScopes) {
      const opt = createEl('option', { attrs: { value: g.scopeId } }, g.label);
      if (g.scopeId === selectedGroupScopeId) {
        opt.selected = true;
      }
      groupSelect.appendChild(opt);
    }

    const contentHost = createEl('div', { className: 'stack-md' });
    if (groupLoading) {
      contentHost.appendChild(
        createSkeletonPlaceholder('Đang tải thành viên và thông tin nhóm…', 3)
      );
    } else if (groupLoadError) {
      contentHost.appendChild(
        createBanner('error', groupLoadError, { icon: createIcon('alert-circle', 'md') })
      );
      contentHost.appendChild(
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: {
                click: () => {
                  if (selectedGroupScopeId) {
                    void loadGroupDetails(selectedGroupScopeId);
                  }
                }
              }
            },
            createIcon('refresh', 'sm'),
            'Thử tải lại'
          )
        )
      );
    } else if (activeGroup) {
      const group = activeGroup;
      const isLeader = group.currentUserIsLeader;

      // Members table
      const membersTable = createEl(
        'table',
        { className: 'data-table' },
        createEl(
          'thead',
          {},
          createEl(
            'tr',
            {},
            createEl('th', { attrs: { scope: 'col' } }, 'Thành viên'),
            createEl('th', { attrs: { scope: 'col' } }, 'Vai trò'),
            createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái'),
            createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
          )
        ),
        createEl(
          'tbody',
          {},
          ...groupMembers.map((member) => {
            const isSelf = member.accountId === currentAccountId;
            const actionTd = createEl('td', { attrs: { 'data-label': 'Thao tác' } });
            if (isLeader && !isSelf && member.membershipStatus === 'ACTIVE') {
              const removeBtn = createEl(
                'button',
                {
                  className: 'btn btn--danger btn--sm',
                  attrs: { type: 'button' },
                  on: {
                    click: () => {
                      closeOverlays();
                      activeConfirmClose = openConfirmDialog({
                        title: `Loại "${member.displayName}" khỏi nhóm?`,
                        message:
                          'Thành viên bị loại sẽ mất quyền truy cập phạm vi nhóm ngay lập tức, các phân công chưa mua và quyền dùng ràng buộc trong nhóm sẽ được gỡ.',
                        confirmLabel: 'Xác nhận loại',
                        danger: true,
                        triggerEl: removeBtn,
                        onConfirm: async () => {
                          try {
                            await api.removeGroupMember(
                              group.groupId,
                              member.accountId,
                              group.version
                            );
                            showStatus('success', `Đã loại "${member.displayName}" khỏi nhóm.`);
                            await loadGroupDetails(group.groupId);
                          } catch (error) {
                            if (error instanceof ApiHttpError && error.status === 409) {
                              showStatus('warn', 'Thông tin nhóm đã thay đổi. Đang tải lại…');
                              await loadGroupDetails(group.groupId);
                            } else if (
                              error instanceof ApiHttpError ||
                              error instanceof ApiNetworkError
                            ) {
                              showStatus('error', error.message);
                            }
                          }
                        }
                      });
                    }
                  }
                },
                'Loại khỏi nhóm'
              );
              actionTd.appendChild(removeBtn);
            } else {
              actionTd.textContent = isSelf ? 'Bạn' : '—';
            }

            return createEl(
              'tr',
              {},
              createEl(
                'td',
                { attrs: { 'data-label': 'Thành viên' } },
                createEl(
                  'span',
                  { className: 'member-cell' },
                  createEl('span', { className: 'member-avatar' }, getInitials(member.displayName)),
                  createEl(
                    'strong',
                    {},
                    member.displayName + (isSelf ? ' (Bạn)' : '')
                  )
                )
              ),
              createEl(
                'td',
                { attrs: { 'data-label': 'Vai trò' } },
                member.isLeader
                  ? createBadge('Trưởng nhóm', 'family', 'crown')
                  : createBadge('Thành viên', 'muted')
              ),
              createEl(
                'td',
                { attrs: { 'data-label': 'Trạng thái' } },
                member.membershipStatus === 'ACTIVE'
                  ? createBadge('Đang tham gia', 'ok')
                  : createBadge(member.membershipStatus, 'muted')
              ),
              actionTd
            );
          })
        )
      );

      contentHost.appendChild(
        createEl(
          'div',
          { className: 'meta-line' },
          isLeader
            ? createBadge('Vai trò của bạn: Trưởng nhóm', 'family', 'crown')
            : createBadge('Vai trò của bạn: Thành viên', 'muted'),
          createBadge(`Phiên bản ${group.version}`, 'muted'),
          group.description ? createEl('span', {}, group.description) : null
        )
      );
      contentHost.appendChild(membersTable);

      // Leader invite form + pending invitations table
      if (isLeader) {
        const inviteInput = createEl('input', {
          id: 'ui04-invite-identifier',
          className: 'input',
          attrs: { type: 'text', placeholder: 'Nhập email hoặc tên đăng nhập' }
        });
        const inviteErr = createEl('span', { className: 'field-error' });
        const inviteBtn = createEl(
          'button',
          { className: 'btn btn--primary', attrs: { type: 'submit' } },
          createIcon('mail', 'sm'),
          'Gửi lời mời'
        );

        const inviteForm = createEl(
          'form',
          {
            className: 'subpanel',
            attrs: { novalidate: true },
            on: {
              submit: (event) => {
                event.preventDefault();
                inviteErr.textContent = '';
                inviteInput.removeAttribute('aria-invalid');
                const errMsg = validateInviteIdentifier(inviteInput.value);
                if (errMsg) {
                  inviteErr.textContent = errMsg;
                  inviteInput.setAttribute('aria-invalid', 'true');
                  focusElement(inviteInput);
                  return;
                }

                void (async () => {
                  inviteBtn.disabled = true;
                  inviteBtn.textContent = 'Đang gửi…';
                  try {
                    const result = await api.inviteMember(group.groupId, {
                      recipientIdentifier: inviteInput.value.trim(),
                      expectedVersion: group.version
                    });
                    inviteInput.value = '';
                    if (isAlreadyMemberResult(result)) {
                      showStatus(
                        'info',
                        'Tài khoản này đã là thành viên đang hoạt động của nhóm.'
                      );
                    } else {
                      showStatus(
                        'success',
                        `Đã ghi nhận lời mời vào nhóm "${result.groupName}" (hạn ${result.expiresAt}).`
                      );
                    }
                    await loadGroupDetails(group.groupId);
                  } catch (error) {
                    if (error instanceof ApiHttpError && error.status === 409) {
                      showStatus('warn', 'Thông tin nhóm đã thay đổi. Đang tải lại…');
                      await loadGroupDetails(group.groupId);
                    } else if (
                      error instanceof ApiHttpError ||
                      error instanceof ApiNetworkError
                    ) {
                      showStatus('error', error.message);
                    }
                  } finally {
                    inviteBtn.disabled = false;
                    clearChildren(inviteBtn);
                    inviteBtn.appendChild(createIcon('mail', 'sm'));
                    inviteBtn.appendChild(document.createTextNode('Gửi lời mời'));
                  }
                })();
              }
            }
          },
          createEl('strong', {}, 'Mời thành viên mới'),
          createEl(
            'div',
            { className: 'fields' },
            createEl(
              'div',
              { className: 'field-group' },
              createEl(
                'label',
                { attrs: { for: 'ui04-invite-identifier' } },
                'Email hoặc tên đăng nhập'
              ),
              inviteInput,
              inviteErr
            )
          ),
          createEl('div', { className: 'actions' }, inviteBtn)
        );

        contentHost.appendChild(inviteForm);

        contentHost.appendChild(createEl('h3', {}, 'Lời mời đang chờ của nhóm'));
        if (groupInvitations.length === 0) {
          contentHost.appendChild(
            createEl('p', { className: 'empty-state' }, 'Chưa có lời mời nào đang chờ phản hồi.')
          );
        } else {
          contentHost.appendChild(
            createEl(
              'table',
              { className: 'data-table' },
              createEl(
                'thead',
                {},
                createEl(
                  'tr',
                  {},
                  createEl('th', { attrs: { scope: 'col' } }, 'Mã người nhận'),
                  createEl('th', { attrs: { scope: 'col' } }, 'Trạng thái'),
                  createEl('th', { attrs: { scope: 'col' } }, 'Hạn phản hồi'),
                  createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
                )
              ),
              createEl(
                'tbody',
                {},
                ...groupInvitations.map((inv) => {
                  const cancelBtn = createEl(
                    'button',
                    {
                      className: 'btn btn--sm',
                      attrs: { type: 'button' },
                      on: {
                        click: () => {
                          closeOverlays();
                          activeConfirmClose = openConfirmDialog({
                            title: 'Hủy lời mời đang chờ?',
                            message: 'Người được mời sẽ không thể chấp nhận lời mời này nữa.',
                            confirmLabel: 'Xác nhận hủy lời mời',
                            danger: true,
                            triggerEl: cancelBtn,
                            onConfirm: async () => {
                              try {
                                await api.cancelInvitation(
                                  group.groupId,
                                  inv.invitationId,
                                  inv.version
                                );
                                showStatus('success', 'Đã hủy lời mời.');
                                await loadGroupDetails(group.groupId);
                              } catch (error) {
                                if (error instanceof ApiHttpError && error.status === 409) {
                                  showStatus(
                                    'warn',
                                    'Trạng thái lời mời đã thay đổi. Đang tải lại…'
                                  );
                                  await loadGroupDetails(group.groupId);
                                } else if (
                                  error instanceof ApiHttpError ||
                                  error instanceof ApiNetworkError
                                ) {
                                  showStatus('error', error.message);
                                }
                              }
                            }
                          });
                        }
                      }
                    },
                    'Hủy lời mời'
                  );

                  return createEl(
                    'tr',
                    {},
                    createEl(
                      'td',
                      { className: 'mono', attrs: { 'data-label': 'Mã người nhận' } },
                      inv.recipientId
                    ),
                    createEl(
                      'td',
                      { attrs: { 'data-label': 'Trạng thái' } },
                      createBadge(invitationStatusLabel(inv.status), invitationTone(inv.status))
                    ),
                    createEl('td', { attrs: { 'data-label': 'Hạn phản hồi' } }, inv.expiresAt),
                    createEl('td', { attrs: { 'data-label': 'Thao tác' } }, cancelBtn)
                  );
                })
              )
            )
          );
        }
      }

      // Leader transfer + Leave group action bar
      const footerActions = createEl('div', { className: 'actions' });
      if (isLeader) {
        const hasOtherActive = groupMembers.some(
          (m) => m.membershipStatus === 'ACTIVE' && m.accountId !== currentAccountId
        );
        const transferBtn = createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button', disabled: !hasOtherActive },
            on: { click: () => openTransferLeaderDialog(group, transferBtn) }
          },
          createIcon('crown', 'sm'),
          'Chuyển trưởng nhóm'
        );
        footerActions.appendChild(transferBtn);
      }

      const leaveBtn = createEl(
        'button',
        {
          className: 'btn btn--danger',
          attrs: { type: 'button' },
          on: { click: () => handleLeaveGroupClick(group, leaveBtn) }
        },
        createIcon('log-out', 'sm'),
        'Rời nhóm'
      );
      footerActions.appendChild(leaveBtn);
      contentHost.appendChild(footerActions);
    }

    return createCard({
      title: 'Nhóm đang tham gia',
      subtitle: 'Xem danh sách thành viên, gửi lời mời hoặc thực hiện chuyển quyền / rời nhóm.',
      headerRight: createBadge(`${groupScopes.length} nhóm`, 'family', 'users'),
      body: [
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui04-group-select' } }, 'Chọn nhóm để quản lý'),
            groupSelect
          )
        ),
        contentHost
      ]
    });
  }

  function renderAll(): void {
    clearChildren(bodySlot);
    const groupScopes = getGroupScopes();
    const pendingInvCount = myInvitations.filter((i) => i.status === 'PENDING').length;
    const activeRole = activeGroup
      ? activeGroup.currentUserIsLeader
        ? 'Trưởng nhóm'
        : 'Thành viên'
      : '—';

    bodySlot.appendChild(
      createKpiGrid([
        createStatCard({
          label: 'Nhóm đang tham gia',
          value: String(groupScopes.length),
          hint: groupScopes.length > 0 ? 'Độc lập hoàn toàn với kho Cá nhân' : 'Chưa tham gia nhóm nào',
          tone: 'family',
          icon: 'users'
        }),
        createStatCard({
          label: 'Lời mời đang chờ',
          value: String(pendingInvCount),
          hint: pendingInvCount > 0 ? 'Cần phản hồi Chấp nhận hoặc Từ chối' : 'Không có lời mời chờ xử lý',
          tone: pendingInvCount > 0 ? 'warn' : 'ok',
          icon: 'mail'
        }),
        createStatCard({
          label: 'Vai trò nhóm đang xem',
          value: activeRole,
          hint: activeGroup ? activeGroup.name : 'Chưa chọn nhóm',
          tone: activeGroup?.currentUserIsLeader ? 'info' : 'muted',
          icon: 'crown'
        })
      ])
    );

    bodySlot.appendChild(renderActiveGroupCard());
    bodySlot.appendChild(renderMyInvitationsCard());
    bodySlot.appendChild(renderCreateGroupCard());
  }

  void loadAll();

  return () => {
    disposed = true;
    closeOverlays();
  };
}
