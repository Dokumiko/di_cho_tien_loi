/**
 * UI-03 Hồ sơ và phạm vi (TKCT-BT-1.0, UC-03, A05-A08, A26-A27 [BT-R01], K01 [BT-R03]).
 * - Workspace scope switcher (no data movement across scopes).
 * - Profile & dietary constraints editor: allergen forced HARD, raw values flagged as unverified,
 *   deletion requires explicit confirmation, 409 shows latest server version diff without wiping edits.
 * - Group constraint grant panel [BT-R01]: owner-only Allow/Revoke with confirm dialog.
 */

import {
  ApiHttpError,
  ApiNetworkError,
  type ApiClient,
  type CatalogOptionDto,
  type ConstraintStrengthDto,
  type GrantViewDto,
  type ProfileConstraintWriteDto,
  type ProfileViewDto,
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
  createStatCard
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  openConfirmDialog
} from './dom-safe.js';
import { createIcon } from './icons.js';

interface EditableConstraint {
  readonly ruleId: string | null;
  readonly rawValue: string | null;
  readonly strength: ConstraintStrengthDto;
  readonly ruleKind?: 'ALLERGEN' | 'DIET' | 'TASTE';
  readonly label: string;
}

export interface Ui03MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly onScopeSelectionUpdated: (selection: ScopeSelectionDto) => void;
  readonly onDisplayNameUpdated: (displayName: string) => void;
}

function serializeConstraintKey(item: {
  readonly ruleId: string | null;
  readonly rawValue: string | null;
  readonly strength: ConstraintStrengthDto;
}): string {
  return `${item.ruleId ?? ''}::${(item.rawValue ?? '').trim()}::${item.strength}`;
}

export function hasRemovedSavedConstraints(
  saved: readonly {
    readonly ruleId: string | null;
    readonly rawValue: string | null;
    readonly strength: ConstraintStrengthDto;
  }[],
  next: readonly {
    readonly ruleId: string | null;
    readonly rawValue: string | null;
    readonly strength: ConstraintStrengthDto;
  }[]
): boolean {
  const nextCounts = new Map<string, number>();
  for (const item of next) {
    const k = serializeConstraintKey(item);
    nextCounts.set(k, (nextCounts.get(k) ?? 0) + 1);
  }
  for (const prev of saved) {
    const k = serializeConstraintKey(prev);
    const remaining = nextCounts.get(k) ?? 0;
    if (remaining <= 0) {
      return true;
    }
    nextCounts.set(k, remaining - 1);
  }
  return false;
}

export function mountUi03Profile(options: Ui03MountOptions): () => void {
  const { container, api } = options;
  let disposed = false;

  let profile: ProfileViewDto | null = null;
  let scopeSelection: ScopeSelectionDto | null = null;
  let grants: readonly GrantViewDto[] = [];
  let ruleOptions: readonly CatalogOptionDto[] = [];
  let workingConstraints: EditableConstraint[] = [];
  let workingDisplayName = '';
  let conflictServerProfile: ProfileViewDto | null = null;

  const headerSlot = createEl('div');
  const statusSlot = createEl('div');
  const bodySlot = createEl('div', { className: 'stack-lg' });

  clearChildren(container);
  container.appendChild(createEl('section', { className: 'stack-lg' }, headerSlot, statusSlot, bodySlot));

  function renderHeader(scopeLabel?: string): void {
    clearChildren(headerSlot);
    headerSlot.appendChild(
      createPageHeader({
        title: 'Hồ sơ và phạm vi',
        subtitle: 'Khai báo ràng buộc ăn uống an toàn dị ứng, chọn phạm vi làm việc và kiểm soát quyền theo nhóm.',
        scopeLabel,
        scopeTone: 'family',
        actions: [
          createEl(
            'button',
            {
              className: 'btn btn--sm',
              attrs: { type: 'button' },
              on: { click: () => void loadAll() }
            },
            createIcon('refresh', 'sm'),
            'Tải lại'
          )
        ]
      })
    );
  }

  renderHeader();

  function findRuleOption(ruleId: string | null): CatalogOptionDto | undefined {
    if (!ruleId) {
      return undefined;
    }
    return ruleOptions.find((r) => r.id === ruleId);
  }

  function findScopeLabel(scopeId: string): string {
    const found = scopeSelection?.scopes.find((s) => s.scopeId === scopeId);
    return found ? found.label : scopeId;
  }

  function syncWorkingFromProfile(loaded: ProfileViewDto): void {
    profile = loaded;
    workingDisplayName = loaded.displayName;
    workingConstraints = loaded.constraints.map((c) => {
      const rule = findRuleOption(c.ruleId);
      return {
        ruleId: c.ruleId,
        rawValue: c.rawValue,
        strength: rule?.ruleKind === 'ALLERGEN' ? 'HARD' : c.strength,
        ruleKind: rule?.ruleKind,
        label: rule ? rule.label : (c.rawValue ?? 'Ràng buộc chưa xác định')
      };
    });
  }

  async function loadAll(): Promise<void> {
    clearChildren(statusSlot);
    clearChildren(bodySlot);
    bodySlot.appendChild(
      createSkeletonPlaceholder('Đang tải hồ sơ, phạm vi và danh mục ràng buộc…', 4)
    );

    try {
      const [loadedProfile, loadedScopes, loadedGrants, loadedRules] = await Promise.all([
        api.getProfile(),
        api.listScopes(),
        api.listProfileGrants(),
        api.lookupActiveOptions({ kind: 'DIETARY_RULE', pageSize: 100 })
      ]);

      if (disposed) {
        return;
      }

      ruleOptions = loadedRules.items;
      scopeSelection = loadedScopes;
      grants = loadedGrants.items;
      conflictServerProfile = null;
      syncWorkingFromProfile(loadedProfile);
      options.onScopeSelectionUpdated(loadedScopes);
      renderLoaded();
    } catch (error) {
      if (disposed) {
        return;
      }
      clearChildren(bodySlot);
      const message =
        error instanceof ApiHttpError || error instanceof ApiNetworkError
          ? error.message
          : 'Không tải được dữ liệu hồ sơ.';
      statusSlot.appendChild(
        createBanner('error', message, { icon: createIcon('alert-circle', 'md') })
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

  function renderConstraintRows(listHost: HTMLElement): void {
    clearChildren(listHost);
    if (workingConstraints.length === 0) {
      listHost.appendChild(
        createEmptyState({
          icon: 'shield-check',
          title: 'Chưa khai báo ràng buộc ăn uống nào',
          description:
            'Lưu ý an toàn: danh sách trống không đồng nghĩa với không dị ứng. Hãy chọn quy tắc chuẩn hoặc ghi mô tả tự do bên dưới rồi xác nhận.'
        })
      );
      return;
    }

    const listEl = createEl('div', { className: 'constraint-list' });
    workingConstraints.forEach((item, index) => {
      const isRaw = item.ruleId === null;
      const isAllergen = item.ruleKind === 'ALLERGEN';

      const rowClass =
        item.strength === 'HARD'
          ? 'constraint-row constraint-row--hard'
          : isRaw
            ? 'constraint-row constraint-row--raw'
            : 'constraint-row';

      const row = createEl(
        'div',
        { className: rowClass },
        createEl(
          'div',
          { className: 'constraint-row__meta' },
          createEl('strong', {}, item.label),
          createBadge(
            item.strength === 'HARD' ? 'Cứng (HARD)' : 'Mềm (SOFT)',
            item.strength === 'HARD' ? 'danger' : 'family',
            item.strength === 'HARD' ? 'lock' : undefined
          ),
          isAllergen
            ? createEl('span', { className: 'field-hint' }, 'Dị ứng luôn khóa ở mức Cứng')
            : null,
          isRaw
            ? createBadge(
                'Chờ chuẩn hóa — chưa dùng để kiểm tra dị ứng',
                'warn',
                'alert-triangle'
              )
            : null
        ),
        createEl(
          'button',
          {
            className: 'btn btn--sm',
            attrs: { type: 'button' },
            on: {
              click: () => {
                workingConstraints = workingConstraints.filter((_, idx) => idx !== index);
                renderConstraintRows(listHost);
              }
            }
          },
          createIcon('trash', 'sm'),
          'Xóa dòng'
        )
      );

      listEl.appendChild(row);
    });
    listHost.appendChild(listEl);
  }

  function renderLoaded(): void {
    if (!profile || !scopeSelection) {
      return;
    }
    const currentProfile = profile;
    const currentSelection = scopeSelection;

    const currentScopeObj: ScopeOptionDto | undefined = currentSelection.scopes.find(
      (s) => s.scopeId === currentSelection.currentScopeId
    );
    renderHeader(currentScopeObj?.label ?? 'Cá nhân');

    clearChildren(bodySlot);

    const hardCount = workingConstraints.filter((c) => c.strength === 'HARD').length;
    const softCount = workingConstraints.length - hardCount;
    const grantedCount = grants.filter((g) => g.granted).length;

    const kpiRow = createKpiGrid([
      createStatCard({
        label: 'Không gian hiện tại',
        value: currentScopeObj?.label ?? 'Cá nhân',
        hint: currentScopeObj?.type === 'GROUP' ? 'Phạm vi Nhóm gia đình' : 'Phạm vi Cá nhân',
        tone: 'family',
        icon: 'users'
      }),
      createStatCard({
        label: 'Ràng buộc ăn uống',
        value: `${workingConstraints.length} mục`,
        hint: `${hardCount} Cứng (HARD) · ${softCount} Mềm (SOFT)`,
        tone: hardCount > 0 ? 'danger' : 'ok',
        icon: 'shield-check'
      }),
      createStatCard({
        label: 'Nhóm đã cấp quyền',
        value: `${grantedCount} / ${grants.length}`,
        hint: 'Chỉ hệ thống dùng kiểm tra món ăn [BT-R01]',
        tone: 'info',
        icon: 'lock'
      })
    ]);

    // 1. Scope switcher card
    const scopeSelect = createEl('select', {
      id: 'ui03-scope-select',
      className: 'input'
    });
    for (const s of currentSelection.scopes) {
      const opt = createEl(
        'option',
        { attrs: { value: s.scopeId } },
        `${s.label} (${s.type === 'PERSONAL' ? 'Cá nhân' : 'Nhóm'})`
      );
      if (s.scopeId === currentSelection.currentScopeId) {
        opt.selected = true;
      }
      scopeSelect.appendChild(opt);
    }

    const switchScopeBtn = createEl(
      'button',
      {
        className: 'btn btn--family',
        attrs: { type: 'button' },
        on: {
          click: () => {
            void (async () => {
              if (!profile) {
                return;
              }
              switchScopeBtn.disabled = true;
              clearChildren(statusSlot);
              try {
                const updated = await api.switchScope({
                  scopeId: scopeSelect.value,
                  expectedVersion: profile.version
                });
                scopeSelection = updated;
                profile = { ...profile, version: updated.profileVersion };
                options.onScopeSelectionUpdated(updated);
                statusSlot.appendChild(
                  createBanner('success', 'Đã chuyển phạm vi làm việc hiện tại.', {
                    icon: createIcon('check-circle', 'md')
                  })
                );
                renderLoaded();
              } catch (error) {
                if (error instanceof ApiHttpError && error.status === 409) {
                  statusSlot.appendChild(
                    createBanner(
                      'warn',
                      'Phiên bản hồ sơ đã thay đổi trước khi chuyển phạm vi. Đang tải lại…',
                      { icon: createIcon('alert-triangle', 'md') }
                    )
                  );
                  await loadAll();
                } else {
                  const msg = error instanceof Error ? error.message : 'Không thể chuyển phạm vi.';
                  statusSlot.appendChild(
                    createBanner('error', msg, { icon: createIcon('alert-circle', 'md') })
                  );
                }
              } finally {
                switchScopeBtn.disabled = false;
              }
            })();
          }
        }
      },
      'Chuyển phạm vi'
    );

    const scopeCard = createCard({
      title: 'Phạm vi làm việc',
      subtitle: 'Chuyển phạm vi chỉ đổi nơi làm việc, không di chuyển dữ liệu giữa Cá nhân và Nhóm.',
      headerRight: createBadge(currentScopeObj?.label ?? 'Chưa chọn', 'family'),
      body: [
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui03-scope-select' } }, 'Chọn không gian làm việc'),
          scopeSelect
        ),
        createEl('div', { className: 'actions' }, switchScopeBtn)
      ]
    });

    // 2. Profile & Constraints form card
    const displayNameInput = createEl('input', {
      id: 'ui03-display-name',
      className: 'input',
      attrs: { type: 'text', value: workingDisplayName, required: true },
      on: {
        input: () => {
          workingDisplayName = displayNameInput.value;
        }
      }
    });

    const constraintsListHost = createEl('div');
    renderConstraintRows(constraintsListHost);

    // Rule picker via K01
    const ruleSelect = createEl('select', {
      id: 'ui03-rule-select',
      className: 'input'
    });
    const ruleStrengthSelect = createEl('select', {
      id: 'ui03-rule-strength',
      className: 'input'
    });
    ruleStrengthSelect.appendChild(createEl('option', { attrs: { value: 'HARD' } }, 'Cứng (HARD)'));
    ruleStrengthSelect.appendChild(createEl('option', { attrs: { value: 'SOFT' } }, 'Mềm (SOFT)'));

    function syncRuleSelectStrength(): void {
      const selectedRule = findRuleOption(ruleSelect.value);
      if (selectedRule?.ruleKind === 'ALLERGEN') {
        ruleStrengthSelect.value = 'HARD';
        ruleStrengthSelect.disabled = true;
      } else {
        ruleStrengthSelect.disabled = false;
      }
    }

    if (ruleOptions.length === 0) {
      ruleSelect.appendChild(
        createEl('option', { attrs: { value: '' } }, 'Không có quy tắc chuẩn khả dụng')
      );
      ruleSelect.disabled = true;
    } else {
      for (const r of ruleOptions) {
        const kindLabel =
          r.ruleKind === 'ALLERGEN'
            ? 'Dị ứng'
            : r.ruleKind === 'DIET'
              ? 'Chế độ ăn'
              : 'Khẩu vị';
        ruleSelect.appendChild(
          createEl('option', { attrs: { value: r.id } }, `${r.label} (${kindLabel})`)
        );
      }
      ruleSelect.addEventListener('change', syncRuleSelectStrength);
      syncRuleSelectStrength();
    }

    const addRuleBtn = createEl(
      'button',
      {
        className: 'btn btn--sm',
        attrs: { type: 'button' },
        on: {
          click: () => {
            const rule = findRuleOption(ruleSelect.value);
            if (!rule) {
              return;
            }
            const strength: ConstraintStrengthDto =
              rule.ruleKind === 'ALLERGEN'
                ? 'HARD'
                : (ruleStrengthSelect.value as ConstraintStrengthDto);
            workingConstraints = [
              ...workingConstraints,
              {
                ruleId: rule.id,
                rawValue: null,
                strength,
                ruleKind: rule.ruleKind,
                label: rule.label
              }
            ];
            renderConstraintRows(constraintsListHost);
          }
        }
      },
      createIcon('plus', 'sm'),
      'Thêm quy tắc chuẩn'
    );
    if (ruleOptions.length === 0) {
      addRuleBtn.disabled = true;
    }

    // Raw value input
    const rawValueInput = createEl('input', {
      id: 'ui03-raw-input',
      className: 'input',
      attrs: { type: 'text', placeholder: 'Ví dụ: Không ăn mắm tôm' }
    });
    const rawStrengthSelect = createEl(
      'select',
      { id: 'ui03-raw-strength', className: 'input' },
      createEl('option', { attrs: { value: 'SOFT' } }, 'Mềm (SOFT)'),
      createEl('option', { attrs: { value: 'HARD' } }, 'Cứng (HARD)')
    );
    const addRawBtn = createEl(
      'button',
      {
        className: 'btn btn--sm',
        attrs: { type: 'button' },
        on: {
          click: () => {
            const raw = rawValueInput.value.trim();
            if (raw.length === 0) {
              focusElement(rawValueInput);
              return;
            }
            workingConstraints = [
              ...workingConstraints,
              {
                ruleId: null,
                rawValue: raw,
                strength: rawStrengthSelect.value as ConstraintStrengthDto,
                label: raw
              }
            ];
            rawValueInput.value = '';
            renderConstraintRows(constraintsListHost);
          }
        }
      },
      createIcon('plus', 'sm'),
      'Thêm mô tả tự do'
    );

    const confirmConstraintsCheck = createEl('input', {
      id: 'ui03-confirm-constraints',
      attrs: { type: 'checkbox' }
    });
    if (currentProfile.constraintsConfirmedAt !== null) {
      confirmConstraintsCheck.checked = true;
    }

    const saveProfileBtn = createEl(
      'button',
      { className: 'btn btn--primary', attrs: { type: 'submit' } },
      'Lưu hồ sơ'
    );

    let savingProfile = false;

    async function executeProfileSave(confirmRemoval: boolean): Promise<void> {
      if (!profile || savingProfile) {
        return;
      }
      clearChildren(statusSlot);
      const trimmedName = workingDisplayName.trim();
      if (trimmedName.length === 0) {
        const banner = createBanner('error', 'Tên hiển thị không được để trống.', {
          icon: createIcon('alert-circle', 'md')
        });
        statusSlot.appendChild(banner);
        focusElement(displayNameInput);
        return;
      }
      if (!confirmConstraintsCheck.checked) {
        const banner = createBanner(
          'error',
          'Bạn cần xác nhận danh sách ràng buộc hiện tại trước khi lưu.',
          { icon: createIcon('alert-circle', 'md') }
        );
        statusSlot.appendChild(banner);
        focusElement(confirmConstraintsCheck);
        return;
      }

      const payloadConstraints: ProfileConstraintWriteDto[] = workingConstraints.map((c) => ({
        ruleId: c.ruleId,
        rawValue: c.rawValue,
        strength: c.strength
      }));

      savingProfile = true;
      saveProfileBtn.disabled = true;
      saveProfileBtn.textContent = 'Đang lưu…';

      try {
        const updated = await api.updateProfile({
          expectedVersion: profile.version,
          displayName: trimmedName,
          constraints: payloadConstraints,
          confirmConstraints: true,
          confirmRemoval
        });
        conflictServerProfile = null;
        syncWorkingFromProfile(updated);
        grants = updated.grants;
        options.onDisplayNameUpdated(updated.displayName);
        statusSlot.appendChild(
          createBanner('success', `Đã lưu hồ sơ (phiên bản ${updated.version}).`, {
            icon: createIcon('check-circle', 'md')
          })
        );
        renderLoaded();
      } catch (error) {
        if (error instanceof ApiHttpError && error.status === 409) {
          try {
            const latest = await api.getProfile();
            conflictServerProfile = latest;
            profile = latest;
            grants = latest.grants;
            statusSlot.appendChild(
              createBanner(
                'warn',
                `Hồ sơ đã thay đổi ở nơi khác (phiên bản máy chủ ${latest.version}). Nội dung bạn đang sửa vẫn được giữ lại để đối chiếu.`,
                { icon: createIcon('alert-triangle', 'md') }
              )
            );
            renderLoaded();
          } catch {
            statusSlot.appendChild(
              createBanner('error', error.message, { icon: createIcon('alert-circle', 'md') })
            );
          }
        } else if (error instanceof ApiHttpError || error instanceof ApiNetworkError) {
          const banner = createBanner('error', error.message, {
            icon: createIcon('alert-circle', 'md')
          });
          statusSlot.appendChild(banner);
          focusElement(banner);
        } else {
          statusSlot.appendChild(
            createBanner('error', 'Không thể lưu hồ sơ.', {
              icon: createIcon('alert-circle', 'md')
            })
          );
        }
      } finally {
        savingProfile = false;
        saveProfileBtn.disabled = false;
        saveProfileBtn.textContent = 'Lưu hồ sơ';
      }
    }

    const diffBox = conflictServerProfile
      ? createEl(
          'div',
          { className: 'diff-box' },
          createEl(
            'strong',
            {},
            `Đối chiếu với bản trên máy chủ (phiên bản ${conflictServerProfile.version})`
          ),
          createEl(
            'p',
            {},
            `Tên hiển thị trên máy chủ: "${conflictServerProfile.displayName}" · Số ràng buộc trên máy chủ: ${conflictServerProfile.constraints.length}`
          ),
          createEl(
            'div',
            { className: 'actions' },
            createEl(
              'button',
              {
                className: 'btn btn--sm',
                attrs: { type: 'button' },
                on: {
                  click: () => {
                    if (!conflictServerProfile) {
                      return;
                    }
                    syncWorkingFromProfile(conflictServerProfile);
                    conflictServerProfile = null;
                    renderLoaded();
                  }
                }
              },
              'Nạp lại bản máy chủ (bỏ phần đang sửa)'
            )
          )
        )
      : null;

    const profileForm = createEl(
      'form',
      {
        className: 'stack-md',
        attrs: { novalidate: true },
        on: {
          submit: (event) => {
            event.preventDefault();
            if (!profile) {
              return;
            }
            const needsRemovalConfirm = hasRemovedSavedConstraints(
              profile.constraints,
              workingConstraints
            );
            if (needsRemovalConfirm) {
              openConfirmDialog({
                title: 'Xác nhận xóa ràng buộc?',
                message:
                  'Bạn đã bỏ một hoặc nhiều ràng buộc đã lưu trước đó. Hãy xác nhận việc xóa để tiếp tục lưu hồ sơ.',
                confirmLabel: 'Xác nhận lưu',
                danger: true,
                triggerEl: saveProfileBtn,
                onConfirm: () => executeProfileSave(true)
              });
              return;
            }
            void executeProfileSave(false);
          }
        }
      },
      createEl(
        'div',
        { className: 'field-group' },
        createEl('label', { attrs: { for: 'ui03-display-name' } }, 'Tên hiển thị'),
        displayNameInput
      ),
      createEl(
        'div',
        { className: 'stack-md' },
        createEl('h3', {}, 'Danh sách ràng buộc ăn uống'),
        constraintsListHost
      ),
      createEl(
        'div',
        { className: 'subpanel' },
        createEl('strong', {}, 'Thêm từ quy tắc chuẩn (K01)'),
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui03-rule-select' } }, 'Quy tắc'),
            ruleSelect
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui03-rule-strength' } }, 'Mức độ'),
            ruleStrengthSelect
          )
        ),
        createEl('div', { className: 'actions' }, addRuleBtn)
      ),
      createEl(
        'div',
        { className: 'subpanel' },
        createEl('strong', {}, 'Hoặc ghi mô tả tự do (chờ chuẩn hóa)'),
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui03-raw-input' } }, 'Mô tả'),
            rawValueInput
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui03-raw-strength' } }, 'Mức độ'),
            rawStrengthSelect
          )
        ),
        createEl('div', { className: 'actions' }, addRawBtn)
      ),
      createEl(
        'label',
        { className: 'checkbox-row', attrs: { for: 'ui03-confirm-constraints' } },
        confirmConstraintsCheck,
        createEl(
          'span',
          {},
          'Tôi xác nhận danh sách ràng buộc hiện tại là đúng (không suy trống là không dị ứng).'
        )
      ),
      createEl('div', { className: 'actions' }, saveProfileBtn)
    );

    const profileCard = createCard({
      title: 'Hồ sơ của tôi',
      subtitle: 'Dị ứng luôn ở mức Cứng (HARD). Mô tả tự do được đánh dấu chờ chuẩn hóa.',
      headerRight: createEl(
        'div',
        { className: 'chip-row' },
        createBadge(`Phiên bản ${currentProfile.version}`, 'muted'),
        currentProfile.constraintsConfirmedAt
          ? createBadge('Đã xác nhận', 'ok', 'check-circle')
          : createBadge('Chưa xác nhận', 'warn', 'alert-triangle')
      ),
      body: [diffBox, profileForm]
    });

    // 3. Group grant panel [BT-R01]
    const grantPanelContent: HTMLElement =
      grants.length === 0
        ? createEmptyState({
            icon: 'users',
            title: 'Bạn chưa tham gia nhóm',
            description: 'Khi bạn tham gia một nhóm gia đình, quyền cho phép hệ thống kiểm tra ràng buộc ăn uống của bạn trong nhóm đó sẽ hiện ở đây.'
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
                createEl('th', { attrs: { scope: 'col' } }, 'Quyền hiện tại'),
                createEl('th', { attrs: { scope: 'col' } }, 'Thao tác')
              )
            ),
            createEl(
              'tbody',
              {},
              ...grants.map((grant) => {
                const groupLabel = findScopeLabel(grant.scopeId);
                const statusBadge = createBadge(
                  grant.granted ? 'Đang cho phép' : 'Chưa cho phép',
                  grant.granted ? 'ok' : 'warn',
                  grant.granted ? 'check-circle' : 'lock'
                );

                const toggleBtn = createEl(
                  'button',
                  {
                    className: grant.granted ? 'btn btn--sm' : 'btn btn--primary btn--sm',
                    attrs: { type: 'button' },
                    on: {
                      click: () => {
                        const nextGranted = !grant.granted;
                        openConfirmDialog({
                          title: nextGranted
                            ? `Cho phép ${groupLabel}?`
                            : `Thu hồi cho ${groupLabel}?`,
                          message: nextGranted
                            ? 'Hệ thống sẽ được phép dùng ràng buộc của bạn khi kiểm tra món ăn trong nhóm này. Thành viên khác vẫn không xem được hồ sơ.'
                            : 'Các đề nghị đang chờ sẽ không dùng quyền cũ.',
                          confirmLabel: nextGranted ? 'Cho phép' : 'Thu hồi',
                          danger: !nextGranted,
                          triggerEl: toggleBtn,
                          onConfirm: async () => {
                            if (!profile) {
                              return;
                            }
                            clearChildren(statusSlot);
                            try {
                              await api.setProfileGrant(grant.scopeId, {
                                granted: nextGranted,
                                expectedVersion: profile.version
                              });
                              const [refreshedProfile, refreshedGrants] = await Promise.all([
                                api.getProfile(),
                                api.listProfileGrants()
                              ]);
                              if (disposed) {
                                return;
                              }
                              grants = refreshedGrants.items;
                              syncWorkingFromProfile(refreshedProfile);
                              statusSlot.appendChild(
                                createBanner(
                                  'success',
                                  nextGranted
                                    ? `Đã cho phép ${groupLabel} dùng ràng buộc khi kiểm tra món ăn.`
                                    : `Đã thu hồi quyền dùng ràng buộc đối với ${groupLabel}.`,
                                  { icon: createIcon('check-circle', 'md') }
                                )
                              );
                              renderLoaded();
                            } catch (error) {
                              if (error instanceof ApiHttpError && error.status === 409) {
                                statusSlot.appendChild(
                                  createBanner(
                                    'warn',
                                    'Phiên bản hồ sơ đã thay đổi. Đang tải lại trạng thái quyền.',
                                    { icon: createIcon('alert-triangle', 'md') }
                                  )
                                );
                                await loadAll();
                              } else {
                                const msg =
                                  error instanceof Error
                                    ? error.message
                                    : 'Không thể cập nhật quyền.';
                                statusSlot.appendChild(
                                  createBanner('error', msg, {
                                    icon: createIcon('alert-circle', 'md')
                                  })
                                );
                              }
                            }
                          }
                        });
                      }
                    }
                  },
                  grant.granted ? 'Thu hồi…' : 'Cho phép…'
                );

                return createEl(
                  'tr',
                  {},
                  createEl('td', { dataset: { label: 'Nhóm' } }, groupLabel),
                  createEl('td', { dataset: { label: 'Quyền hiện tại' } }, statusBadge),
                  createEl('td', { dataset: { label: 'Thao tác' } }, toggleBtn)
                );
              })
            )
          );

    const grantsCard = createCard({
      title: 'Quyền dùng ràng buộc theo nhóm',
      subtitle: 'Chính chủ tự cấp hoặc thu hồi từng nhóm [BT-R01].',
      headerRight: createBadge('Riêng tư', 'info', 'lock'),
      body: [
        createBanner(
          'info',
          'Chỉ hệ thống dùng để kiểm tra món ăn. Thành viên khác không xem được hồ sơ chi tiết của bạn.',
          { icon: createIcon('shield-check', 'md') }
        ),
        grantPanelContent
      ]
    });

    const sideCol = createEl('div', { className: 'stack-lg' }, scopeCard, grantsCard);
    const twoCol = createEl('div', { className: 'profile-grid' }, profileCard, sideCol);

    bodySlot.appendChild(kpiRow);
    bodySlot.appendChild(twoCol);
  }

  void loadAll();

  return () => {
    disposed = true;
  };
}
