/**
 * UI-04 Gia đình (UC-04, A09–A18, A28; mockup-v4 family.html).
 * - Người trong nhóm là dòng danh sách; việc trưởng nhóm (chuyển trưởng nhóm, mời ra khỏi nhóm,
 *   huỷ lời mời) nằm trong bảng trượt của từng người. Trưởng nhóm có một nút chính "Mời người nhà".
 * - Rời nhóm: trưởng nhóm còn người khác thì chọn người nhận quyền, chuyển quyền (A18) rồi mới rời (A17);
 *   người cuối cùng thì xác nhận đóng nhóm.
 * - Lời mời của tôi (A13/A14): nhận hoặc từ chối ngay ở đây; nhận xong chỉ tới Hồ sơ ăn uống để tự
 *   chọn chia sẻ dị ứng (BT-R01 — vào nhóm không tự chia sẻ).
 * - Câu chữ đời thường: không mã người nhận, không ngày ISO, không lời máy chủ.
 */

import {
  ApiHttpError,
  type AlreadyMemberResultDto,
  type ApiClient,
  type GroupViewDto,
  type InvitationStatusDto,
  type InvitationViewDto,
  type MemberViewDto,
  type ScopeOptionDto,
  type ScopeSelectionDto
} from './api-client.js';
import { getInitials, plainErrorText } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { vnBusinessDate } from './home-today.js';
import {
  createButton,
  createChipRow,
  createList,
  createListRow,
  createMoreButton,
  openConfirmSheet,
  openSheet,
  type ConfirmOutcome,
  type SheetHandle
} from './ui-kit.js';
import { createIcon } from './icons.js';
import { createErrBox, createField, createTextInput, showErr } from './ui-05-lists.js';
import { instantDdMm } from './ui-09-stock-change.js';

export type LeaveGroupMode = 'NORMAL_LEAVE' | 'TRANSFER_REQUIRED' | 'DEACTIVATE_GROUP_CONFIRM';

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

function isAlreadyMemberResult(
  value: InvitationViewDto | AlreadyMemberResultDto
): value is AlreadyMemberResultDto {
  return 'alreadyMember' in value && value.alreadyMember === true;
}

/** Lỗi ghi của nhóm → câu đời thường (AC-12). */
function groupErrorText(error: unknown, fallback: string): string {
  if (error instanceof ApiHttpError && error.fieldErrors.some((f) => f.code === 'INVALID_RECIPIENT')) {
    return 'Không tìm thấy tài khoản này. Kiểm tra lại tên đăng nhập hoặc email.';
  }
  const gone = 'Không làm được việc này nữa: nhóm hoặc người đó đã thay đổi.';
  const invalid = 'Thông tin chưa hợp lệ. Kiểm tra lại rồi thử lại.';
  return plainErrorText(error, fallback, {
    status: {
      400: invalid,
      403: gone,
      404: gone,
      409: 'Nhóm vừa thay đổi (có người khác vừa sửa). Đã tải lại, bạn xem rồi làm lại.',
      422: invalid,
      429: 'Bạn thao tác hơi nhanh. Chờ một chút rồi thử lại.'
    }
  });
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
  let groupScopes: ScopeOptionDto[] = [];
  let selectedId: string | null = null;
  let group: GroupViewDto | null = null;
  let members: readonly MemberViewDto[] = [];
  let sentInvites: readonly InvitationViewDto[] = [];
  let myInvites: readonly InvitationViewDto[] = [];
  let loadError = false;

  const flashSlot = createEl('div', { className: 'flash-slot' });
  const body = createEl('div', { className: 'family__body' });
  clearChildren(container);
  container.appendChild(createEl('div', { className: 'family' }, flashSlot, body));

  const flash = (message: string, action?: HTMLElement): void => {
    clearChildren(flashSlot);
    flashSlot.appendChild(
      createEl('div', { className: 'flash', attrs: { role: 'status' } }, createEl('p', {}, message), action ?? null)
    );
  };
  const today = (): string => vnBusinessDate(new Date());
  const activeMembers = (): MemberViewDto[] => members.filter((m) => m.membershipStatus === 'ACTIVE');

  // -------------------------------------------------------------------------
  // Tải dữ liệu
  // -------------------------------------------------------------------------

  async function loadGroup(scopeId: string): Promise<void> {
    const [g, m] = await Promise.all([api.getGroup(scopeId), api.listGroupMembers(scopeId, { page: 1, pageSize: 100 })]);
    const inv = g.currentUserIsLeader
      ? (await api.listGroupInvitations(scopeId, { status: 'PENDING', page: 1, pageSize: 100 })).items
      : [];
    if (disposed) return;
    group = g;
    members = m.items;
    sentInvites = inv;
  }

  async function loadAll(preferred?: string | null): Promise<void> {
    try {
      const [scopes, invites] = await Promise.all([
        api.listScopes(),
        api.listMyInvitations({ status: 'PENDING', page: 1, pageSize: 50 })
      ]);
      if (disposed) return;
      options.onScopeSelectionUpdated(scopes);
      myInvites = invites.items;
      groupScopes = scopes.scopes.filter((s) => s.type === 'GROUP');
      const wanted = [preferred, selectedId, scopes.currentScopeId].find((id) => id && groupScopes.some((g) => g.scopeId === id));
      selectedId = wanted ?? groupScopes[0]?.scopeId ?? null;
      group = null;
      members = [];
      sentInvites = [];
      if (selectedId) await loadGroup(selectedId);
      loadError = false;
    } catch (error) {
      if (disposed || (error instanceof ApiHttpError && error.status === 401)) return;
      loadError = true;
    }
    render();
  }

  /** Sau một lệnh ghi lỗi 409: tải lại nhóm để bản trên màn khớp máy chủ. */
  const reloadAfter = async (error: unknown): Promise<void> => {
    if (error instanceof ApiHttpError && (error.status === 409 || error.status === 404)) {
      await loadAll(selectedId);
    }
  };

  // -------------------------------------------------------------------------
  // Bảng trượt
  // -------------------------------------------------------------------------

  /** Bảng xác nhận một việc (dùng chung `openConfirmSheet`); xong thì báo câu trả về ở đầu màn. */
  const confirmSheet = (opts: {
    readonly title: string;
    readonly lead?: string;
    readonly body?: readonly HTMLElement[];
    readonly confirm: string;
    readonly danger?: boolean;
    readonly run: () => Promise<ConfirmOutcome>;
  }): void => {
    openConfirmSheet({ ...opts, onDone: (message) => message && flash(message) });
  };

  /** Chạy một lệnh ghi: thành công đóng bảng kèm câu báo; lỗi thì giữ bảng, tải lại khi dữ liệu đã đổi. */
  const write = async (fallback: string, task: () => Promise<string>): Promise<ConfirmOutcome> => {
    try {
      return { done: true, message: await task() };
    } catch (error) {
      if (disposed) return { done: false };
      await reloadAfter(error);
      return { done: false, error: groupErrorText(error, fallback) };
    }
  };

  const openInviteSheet = (g: GroupViewDto): void => {
    const input = createTextInput('family-invite', '', { placeholder: 'Ví dụ: huong.tran', autocomplete: 'off' });
    confirmSheet({
      title: 'Mời người nhà',
      body: [
        createField('family-invite', 'Tên đăng nhập hoặc email của người được mời', input),
        createEl('p', { className: 'hint' }, 'Người nhà cần tạo tài khoản trước. Họ nhận hoặc từ chối ở Hôm nay.')
      ],
      confirm: 'Gửi lời mời',
      run: async () => {
        const invalid = validateInviteIdentifier(input.value);
        if (invalid) return { done: false, error: invalid };
        const who = input.value.trim();
        return write('Chưa gửi được lời mời. Kiểm tra tên đăng nhập rồi thử lại.', async () => {
          const known = new Set(sentInvites.map((inv) => inv.invitationId));
          const result = await api.inviteMember(g.groupId, { recipientIdentifier: who, expectedVersion: g.version });
          await loadAll(g.groupId);
          if (isAlreadyMemberResult(result)) return `${who} đã ở trong nhóm rồi.`;
          // Máy chủ trả lại lời mời còn hạn (không tạo mới) khi đã mời người này.
          return known.has(result.invitationId)
            ? `Đã mời ${who} rồi. Lời mời còn hạn tới ${instantDdMm(result.expiresAt, today())}.`
            : `Đã gửi lời mời tới ${who}. Họ sẽ thấy lời mời ở Hôm nay.`;
        });
      }
    });
  };

  const openCreateSheet = (): void => {
    const input = createTextInput('family-create', '', { placeholder: 'Ví dụ: Nhà bà ngoại' });
    confirmSheet({
      title: 'Tạo nhóm mới',
      body: [createField('family-create', 'Tên nhóm', input), createEl('p', { className: 'hint' }, 'Bạn sẽ là trưởng nhóm của nhóm mới.')],
      confirm: 'Tạo nhóm',
      run: async () => {
        const check = validateCreateGroupForm({ name: input.value });
        if (!check.valid) return { done: false, error: check.fieldErrors.name ?? 'Tên nhóm chưa hợp lệ.' };
        return write('Chưa tạo được nhóm. Thử lại sau.', async () => {
          const created = await api.createGroup({ name: input.value.trim(), description: null });
          await loadAll(created.groupId);
          return `Đã tạo nhóm ${created.name}. Mời người nhà để dùng chung.`;
        });
      }
    });
  };

  const openTransferSheet = (g: GroupViewDto, m: MemberViewDto): void => {
    confirmSheet({
      title: `Chuyển trưởng nhóm cho ${m.displayName}?`,
      lead: `${m.displayName} sẽ mời, mời ra khỏi nhóm và huỷ lời mời được. Bạn vẫn ở trong nhóm như thành viên.`,
      confirm: 'Chuyển quyền',
      run: () =>
        write('Chưa chuyển được trưởng nhóm. Thử lại sau.', async () => {
          await api.transferGroupLeader(g.groupId, { expectedVersion: g.version, successorAccountId: m.accountId, confirmed: true });
          await loadAll(g.groupId);
          return `${m.displayName} đã là trưởng nhóm.`;
        })
    });
  };

  const openRemoveSheet = (g: GroupViewDto, m: MemberViewDto): void => {
    confirmSheet({
      title: `Mời ${m.displayName} ra khỏi nhóm?`,
      lead: `${m.displayName} không xem được danh sách, tủ lạnh và thực đơn của nhóm nữa. Món đang giao cho ${m.displayName} sẽ thành chưa giao ai.`,
      confirm: 'Mời ra khỏi nhóm',
      danger: true,
      run: () =>
        write('Chưa mời ra khỏi nhóm được. Thử lại sau.', async () => {
          await api.removeGroupMember(g.groupId, m.accountId, g.version);
          await loadAll(g.groupId);
          return `Đã mời ${m.displayName} ra khỏi nhóm.`;
        })
    });
  };

  const openCancelInviteSheet = (g: GroupViewDto, inv: InvitationViewDto): void => {
    confirmSheet({
      title: 'Huỷ lời mời này?',
      lead: 'Người được mời sẽ không nhận lời được nữa.',
      confirm: 'Huỷ lời mời',
      run: () =>
        write('Chưa huỷ được lời mời. Thử lại sau.', async () => {
          await api.cancelInvitation(g.groupId, inv.invitationId, inv.version);
          await loadAll(g.groupId);
          return 'Đã huỷ lời mời.';
        })
    });
  };

  const openLeaveSheet = (g: GroupViewDto): void => {
    const mode = resolveLeaveGroupMode(g, members, currentAccountId);
    const others = activeMembers().filter((m) => m.accountId !== currentAccountId);
    let successor = others[0]?.accountId ?? '';
    const picker =
      mode === 'TRANSFER_REQUIRED'
        ? createEl(
            'fieldset',
            { className: 'field' },
            createEl('legend', { className: 'label' }, 'Ai làm trưởng nhóm sau khi bạn rời?'),
            createEl(
              'div',
              { className: 'choices choices--stack' },
              ...others.map((m) => {
                const input = createEl('input', {
                  attrs: { type: 'radio', name: 'family-successor', value: m.accountId },
                  on: { change: () => (successor = m.accountId) }
                });
                input.checked = m.accountId === successor;
                return createEl('label', { className: 'choice' }, input, createEl('span', {}, m.displayName));
              })
            )
          )
        : null;
    confirmSheet({
      title: `Rời ${g.name}?`,
      lead:
        mode === 'DEACTIVATE_GROUP_CONFIRM'
          ? 'Bạn là người cuối cùng trong nhóm. Rời nhóm thì nhóm ngừng hoạt động và các lời mời đang chờ bị huỷ.'
          : 'Sau khi rời, bạn chỉ xem được danh sách và tủ lạnh của riêng mình. Món đang giao cho bạn sẽ thành chưa giao ai.',
      body: picker ? [picker] : [],
      confirm:
        mode === 'TRANSFER_REQUIRED'
          ? 'Chuyển quyền và rời nhóm'
          : mode === 'DEACTIVATE_GROUP_CONFIRM'
            ? 'Rời và đóng nhóm'
            : 'Rời nhóm',
      danger: true,
      run: () =>
        write('Chưa rời được nhóm. Thử lại sau.', async () => {
          let version = g.version;
          if (mode === 'TRANSFER_REQUIRED') {
            const transferred = await api.transferGroupLeader(g.groupId, {
              expectedVersion: version,
              successorAccountId: successor,
              confirmed: true
            });
            version = transferred.version;
            try {
              await api.leaveGroup(g.groupId, { expectedVersion: version, confirmDeactivateGroup: false });
            } catch {
              // Quyền đã chuyển: đóng bảng, tải lại (giờ bạn là thành viên) và nói rõ việc nào chưa xong.
              await loadAll(g.groupId);
              const name = others.find((m) => m.accountId === successor)?.displayName ?? 'người đã chọn';
              return `Đã chuyển trưởng nhóm cho ${name} nhưng chưa rời được nhóm. Mở "Rời nhóm" để thử lại.`;
            }
          } else {
            await api.leaveGroup(g.groupId, {
              expectedVersion: version,
              confirmDeactivateGroup: mode === 'DEACTIVATE_GROUP_CONFIRM'
            });
          }
          selectedId = null;
          await loadAll(null);
          return `Đã rời ${g.name}.`;
        })
    });
  };

  const openMemberSheet = (g: GroupViewDto, m: MemberViewDto): void => {
    const self = m.accountId === currentAccountId;
    const leaderActions = g.currentUserIsLeader && !self && m.membershipStatus === 'ACTIVE';
    let handle: SheetHandle | null = null;
    const act = (label: string, kind: 'secondary' | 'text', fn: () => void): HTMLButtonElement => {
      const btn = createButton(label, {
        kind,
        block: true,
        onClick: () => {
          handle?.close();
          fn();
        }
      });
      if (kind === 'text') btn.classList.add('btn--danger-text');
      return btn;
    };
    const foot: HTMLElement[] = [];
    if (self) foot.push(act('Rời nhóm', 'secondary', () => openLeaveSheet(g)));
    if (leaderActions) {
      foot.push(act(`Chuyển trưởng nhóm cho ${m.displayName}`, 'secondary', () => openTransferSheet(g, m)));
      foot.push(act(`Mời ${m.displayName} ra khỏi nhóm`, 'text', () => openRemoveSheet(g, m)));
    }
    handle = openSheet({
      title: self ? `${m.displayName} (bạn)` : m.displayName,
      body: [
        self && g.currentUserIsLeader && activeMembers().length > 1
          ? createEl('p', { className: 'lead' }, 'Bạn là trưởng nhóm. Muốn rời nhóm thì chọn người nhận quyền trưởng nhóm trước.')
          : null,
        createEl(
          'dl',
          { className: 'facts' },
          createEl('div', {}, createEl('dt', {}, 'Vai trò'), createEl('dd', {}, m.isLeader ? 'Trưởng nhóm' : 'Thành viên')),
          createEl('div', {}, createEl('dt', {}, 'Vào nhóm'), createEl('dd', {}, instantDdMm(m.joinedAt, today()) || 'Chưa rõ'))
        )
      ],
      foot
    });
  };

  const openMyInviteSheet = (inv: InvitationViewDto): void => {
    const errBox = createErrBox();
    let handle: SheetHandle | null = null;
    const respond = (decision: 'ACCEPT' | 'REJECT', btn: HTMLButtonElement): void => {
      if (btn.disabled) return;
      btn.disabled = true;
      showErr(errBox, null);
      void (async () => {
        try {
          await api.respondInvitation(inv.invitationId, { decision, expectedVersion: inv.version });
          handle?.close();
          await loadAll(decision === 'ACCEPT' ? inv.groupId : selectedId);
          if (decision === 'ACCEPT') {
            flash(
              `Đã vào nhóm ${inv.groupName}. Muốn gợi ý món cho cả nhóm tránh dị ứng của bạn thì bật chia sẻ ở Hồ sơ ăn uống.`,
              createButton('Mở Hồ sơ ăn uống', { kind: 'text', small: true, onClick: () => options.onNavigateProfile() })
            );
          } else {
            flash(`Đã từ chối lời mời vào ${inv.groupName}.`);
          }
        } catch (error) {
          if (disposed) return;
          await reloadAfter(error);
          showErr(
            errBox,
            error instanceof ApiHttpError && error.status === 409
              ? 'Lời mời đã hết hạn, bị huỷ hoặc đã được trả lời trước đó.'
              : groupErrorText(error, 'Chưa trả lời được lời mời. Thử lại sau.')
          );
        } finally {
          btn.disabled = false;
        }
      })();
    };
    const accept: HTMLButtonElement = createButton('Vào nhóm', { kind: 'primary', block: true, onClick: () => respond('ACCEPT', accept) });
    const reject: HTMLButtonElement = createButton('Từ chối', { kind: 'text', block: true, onClick: () => respond('REJECT', reject) });
    handle = openSheet({
      title: `Lời mời vào ${inv.groupName}`,
      body: [
        errBox,
        createEl(
          'p',
          { className: 'lead' },
          'Vào nhóm để dùng chung danh sách đi chợ, tủ lạnh và thực đơn. Dị ứng của bạn chỉ được chia sẻ khi bạn tự bật ở Hồ sơ ăn uống.'
        ),
        createEl('p', { className: 'hint' }, `Lời mời hết hạn ngày ${instantDdMm(inv.expiresAt, today())}.`)
      ],
      foot: [accept, reject]
    });
  };

  // -------------------------------------------------------------------------
  // Vẽ màn
  // -------------------------------------------------------------------------

  const myInvitesSection = (): HTMLElement | null =>
    myInvites.length === 0
      ? null
      : createEl(
          'section',
          { className: 'sec' },
          createEl('h2', {}, 'Lời mời của bạn'),
          createList(
            myInvites.map((inv) =>
              createListRow({
                title: inv.groupName,
                meta: `Mời bạn vào nhóm. Hết hạn ${instantDdMm(inv.expiresAt, today())}`,
                onClick: () => openMyInviteSheet(inv)
              })
            )
          )
        );

  const render = (): void => {
    if (disposed) return;
    clearChildren(body);
    if (loadError) {
      body.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, 'Chưa tải được thông tin nhóm. Kiểm tra mạng rồi thử lại.'));
      body.appendChild(createButton('Thử tải lại', { kind: 'secondary', block: true, onClick: () => void loadAll(selectedId) }));
      return;
    }

    if (groupScopes.length > 1) {
      body.appendChild(
        createChipRow(
          groupScopes.map((s) => ({
            label: s.label,
            current: s.scopeId === selectedId,
            onSelect: () => {
              if (s.scopeId !== selectedId) void loadAll(s.scopeId);
            }
          })),
          'Chọn nhóm'
        )
      );
    }

    if (!group) {
      body.appendChild(
        createEl(
          'div',
          { className: 'head' },
          createEl('h2', { className: 'big' }, 'Bạn chưa ở nhóm nào'),
          createEl('p', { className: 'note' }, 'Tạo nhóm để cả nhà dùng chung danh sách đi chợ, tủ lạnh và thực đơn, hoặc nhận lời mời của người nhà.')
        )
      );
      const invites = myInvitesSection();
      if (invites) body.appendChild(invites);
      body.appendChild(createButton('Tạo nhóm mới', { kind: 'primary', block: true, onClick: openCreateSheet }));
      return;
    }

    const g = group;
    const active = activeMembers();
    body.appendChild(
      createEl(
        'div',
        { className: 'head' },
        createEl(
          'div',
          { className: 'head__row' },
          createEl('h2', { className: 'big' }, g.name),
          createMoreButton('Việc khác của nhóm', g.name, () => [
            { label: 'Tạo nhóm mới', icon: 'plus', onSelect: openCreateSheet },
            { label: 'Rời nhóm', danger: true, onSelect: () => openLeaveSheet(g) }
          ])
        ),
        createEl('p', { className: 'note' }, `${active.length} người. ${g.currentUserIsLeader ? 'Bạn là trưởng nhóm.' : 'Bạn là thành viên.'}`)
      )
    );

    const rows = active.map((m) => {
      const self = m.accountId === currentAccountId;
      return createListRow({
        title: self ? `${m.displayName} (bạn)` : m.displayName,
        meta: m.isLeader ? 'Trưởng nhóm' : `Vào nhóm ${instantDdMm(m.joinedAt, today())}`,
        lead: createEl('span', { className: 'avatar', attrs: { 'aria-hidden': 'true' } }, getInitials(m.displayName)),
        onClick: () => openMemberSheet(g, m)
      });
    });
    for (const inv of sentInvites) {
      rows.push(
        createListRow({
          title: 'Người được mời',
          lead: createEl('span', { className: 'avatar', attrs: { 'aria-hidden': 'true' } }, createIcon('mail', 'sm')),
          meta: `Chưa nhận lời mời. Hết hạn ${instantDdMm(inv.expiresAt, today())}`,
          onClick: () => openCancelInviteSheet(g, inv)
        })
      );
    }
    body.appendChild(createList(rows, 'Người trong nhóm'));
    if (g.currentUserIsLeader) {
      body.appendChild(createButton('Mời người nhà', { kind: 'primary', block: true, onClick: () => openInviteSheet(g) }));
    }
    const invites = myInvitesSection();
    if (invites) body.appendChild(invites);
  };

  body.appendChild(createEl('p', { className: 'hint', attrs: { role: 'status' } }, 'Đang tải nhóm…'));
  void loadAll(options.currentScopeId);

  return () => {
    disposed = true;
  };
}
