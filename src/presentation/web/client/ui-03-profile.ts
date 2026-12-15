/**
 * UI-03 Hồ sơ ăn uống (UC-03, A05–A08, A26–A27 [BT-R01], K01; mockup-v4 diet.html).
 * - Dị ứng / ăn hạn chế là dòng danh sách; thêm, đổi mức, xoá qua bảng trượt, mỗi lần lưu ngay.
 *   Dị ứng trong danh mục luôn "Tránh hẳn"; xoá phải xác nhận lần hai (confirmRemoval).
 *   Món gõ tự do không có trong danh mục được ghi rõ là gợi ý món chưa kiểm được.
 * - Hồ sơ chưa xác nhận: một nút chính "Xác nhận hồ sơ này đúng" (danh sách trống không có nghĩa là không dị ứng).
 * - Chia sẻ với nhóm [BT-R01]: công tắc từng nhóm, bật hay tắt đều qua bảng đồng ý rõ ràng.
 * - 409: tải bản mới của máy chủ, giữ bảng và chữ đang nhập, bấm lại là lưu trên bản mới.
 * Đổi nhóm đang xem nằm ở chip "Đang xem" trên thanh đầu (spec 6b), không ở màn này.
 */

import {
  ApiHttpError,
  type ApiClient,
  type CatalogOptionDto,
  type ConstraintStrengthDto,
  type GrantViewDto,
  type ProfileViewDto,
  type ScopeOptionDto,
  type ScopeSelectionDto
} from './api-client.js';
import { plainErrorText } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { browserLocalStorage, clearSuggestionCache } from './home-today.js';
import { createIcon } from './icons.js';
import { createButton, createList, createListRow, openSheet, type SheetHandle } from './ui-kit.js';
import { createErrBox, createField, createTextInput, showErr } from './ui-05-lists.js';

export interface Ui03MountOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly onScopeSelectionUpdated: (selection: ScopeSelectionDto) => void;
  readonly onDisplayNameUpdated: (displayName: string) => void;
}

interface ConstraintKey {
  readonly ruleId: string | null;
  readonly rawValue: string | null;
  readonly strength: ConstraintStrengthDto;
}

function serializeConstraintKey(item: ConstraintKey): string {
  return `${item.ruleId ?? ''}::${(item.rawValue ?? '').trim()}::${item.strength}`;
}

export function hasRemovedSavedConstraints(saved: readonly ConstraintKey[], next: readonly ConstraintKey[]): boolean {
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

function ruleLabel(c: ConstraintKey, rules: readonly CatalogOptionDto[]): string {
  return rules.find((r) => r.id === c.ruleId)?.label ?? c.rawValue ?? 'Món chưa rõ tên';
}

function lowerVi(text: string): string {
  return text.toLocaleLowerCase('vi');
}

/** Tóm tắt một dòng cho Tài khoản: "Tránh: đậu phộng. Ăn ít: đồ ngọt." */
export function describeDiet(profile: ProfileViewDto, rules: readonly CatalogOptionDto[]): string {
  if (!profile.constraintsConfirmedAt) return 'Chưa xác nhận. Chạm để xem lại.';
  const names = (strength: ConstraintStrengthDto): string =>
    profile.constraints
      .filter((c) => c.strength === strength)
      .map((c) => lowerVi(ruleLabel(c, rules)))
      .join(', ');
  const hard = names('HARD');
  const soft = names('SOFT');
  if (!hard && !soft) return 'Không dị ứng, không kiêng món nào';
  return [hard ? `Tránh: ${hard}.` : '', soft ? `Ăn ít: ${soft}.` : ''].filter(Boolean).join(' ');
}

function foldVi(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .trim()
    .toLowerCase();
}

const STRENGTH_CHOICES: readonly { readonly value: ConstraintStrengthDto; readonly label: string; readonly hint: string }[] = [
  { value: 'HARD', label: 'Tránh hẳn', hint: 'Không bao giờ gợi ý' },
  { value: 'SOFT', label: 'Ăn hạn chế', hint: 'Vẫn gợi ý nhưng ít hơn' }
];

/** Nhóm lựa chọn mức (radio phủ kín ô, có dòng giải thích). Dị ứng trong danh mục chỉ có "Tránh hẳn". */
function strengthField(name: string, value: ConstraintStrengthDto, allergen: boolean, onChange: (v: ConstraintStrengthDto) => void): HTMLElement {
  return createEl(
    'fieldset',
    { className: 'field' },
    createEl('legend', { className: 'label' }, 'Mức'),
    createEl(
      'div',
      { className: 'choices choices--stack' },
      ...STRENGTH_CHOICES.filter((c) => !allergen || c.value === 'HARD').map((c) => {
        const input = createEl('input', {
          attrs: { type: 'radio', name, value: c.value },
          on: { change: () => onChange(c.value) }
        });
        input.checked = c.value === value;
        return createEl('label', { className: 'choice' }, input, createEl('span', {}, c.label), createEl('small', {}, c.hint));
      })
    ),
    allergen ? createEl('p', { className: 'hint' }, 'Đây là dị ứng nên luôn tránh hẳn.') : null
  );
}

export function mountUi03Profile(options: Ui03MountOptions): () => void {
  const { container, api } = options;
  let disposed = false;
  let profile: ProfileViewDto | null = null;
  let scopes: readonly ScopeOptionDto[] = [];
  let grants: readonly GrantViewDto[] = [];
  let rules: readonly CatalogOptionDto[] = [];

  const flashSlot = createEl('div', { className: 'flash-slot' });
  const body = createEl('div', { className: 'diet__body' });
  clearChildren(container);
  container.appendChild(createEl('div', { className: 'diet' }, flashSlot, body));

  const flash = (message: string): void => {
    clearChildren(flashSlot);
    flashSlot.appendChild(createEl('div', { className: 'flash', attrs: { role: 'status' } }, createEl('p', {}, message)));
  };

  const findRule = (ruleId: string | null): CatalogOptionDto | undefined =>
    ruleId ? rules.find((r) => r.id === ruleId) : undefined;
  const isAllergen = (c: ConstraintKey): boolean => findRule(c.ruleId)?.ruleKind === 'ALLERGEN';
  const current = (): ConstraintKey[] =>
    (profile?.constraints ?? []).map((c) => ({ ruleId: c.ruleId, rawValue: c.rawValue, strength: c.strength }));

  // -------------------------------------------------------------------------
  // Lưu
  // -------------------------------------------------------------------------

  /**
   * Gửi hồ sơ. `build` dựng danh sách mới từ bản hồ sơ đang có (gọi lại sau 409 để dựa trên bản mới).
   * Trả true khi lưu xong; false khi lỗi (đã báo vào `errBox`).
   */
  const save = async (
    build: (list: ConstraintKey[]) => ConstraintKey[],
    errBox: HTMLElement,
    extra: { readonly displayName?: string; readonly confirmConstraints?: boolean } = {}
  ): Promise<boolean> => {
    if (!profile) return false;
    showErr(errBox, null);
    const before = current();
    const constraints: ConstraintKey[] = build(before).map((c) => ({
      ruleId: c.ruleId,
      rawValue: c.rawValue,
      strength: isAllergen(c) ? 'HARD' : c.strength
    }));
    try {
      const updated = await api.updateProfile({
        expectedVersion: profile.version,
        displayName: extra.displayName ?? profile.displayName,
        constraints,
        confirmConstraints: extra.confirmConstraints ?? true,
        // Bớt hoặc đổi mức một món đã lưu: người dùng đã bấm Xoá/Lưu trên bảng của món đó.
        confirmRemoval: hasRemovedSavedConstraints(before, constraints)
      });
      if (disposed) return true;
      // Hồ sơ đổi thì gợi ý A1 đã lưu ở Hôm nay (kể cả "chưa xác nhận hồ sơ") không còn đúng.
      clearSuggestionCache(browserLocalStorage());
      profile = updated;
      grants = updated.grants;
      if (extra.displayName) options.onDisplayNameUpdated(updated.displayName);
      render();
      return true;
    } catch (error) {
      if (disposed) return false;
      if (error instanceof ApiHttpError && error.status === 409) {
        try {
          profile = await api.getProfile();
          render();
          showErr(errBox, 'Hồ sơ vừa được sửa ở nơi khác. Đã tải bản mới, bấm lại để lưu.');
        } catch {
          showErr(errBox, 'Hồ sơ vừa được sửa ở nơi khác. Tải lại trang rồi thử lại.');
        }
        return false;
      }
      showErr(errBox, profileErrorText(error, 'Chưa lưu được hồ sơ. Thử lại sau.'));
      return false;
    }
  };

  /** Nút chân bảng chạy việc lưu: khoá nút khi đang gửi, đóng bảng khi xong. */
  const sheetAction = (
    label: string,
    kind: 'primary' | 'danger',
    getHandle: () => SheetHandle,
    run: () => Promise<boolean>,
    done: string
  ): HTMLButtonElement => {
    const btn = createButton(label, {
      kind,
      block: true,
      onClick: () => {
        if (btn.disabled) return;
        btn.disabled = true;
        void run().then((ok) => {
          btn.disabled = false;
          if (ok) {
            getHandle().close();
            flash(done);
          }
        });
      }
    });
    return btn;
  };

  // -------------------------------------------------------------------------
  // Bảng trượt
  // -------------------------------------------------------------------------

  const openAddSheet = (preset: ConstraintStrengthDto): void => {
    let strength = preset;
    const input = createTextInput('diet-add-name', '', { list: 'diet-rules', placeholder: 'Ví dụ: tôm, sữa bò', autocomplete: 'off' });
    const datalist = createEl('datalist', { id: 'diet-rules' }, ...rules.map((r) => createEl('option', { attrs: { value: r.label } })));
    const errBox = createErrBox();
    let handle: SheetHandle | null = null;
    const add = sheetAction(
      'Thêm',
      'primary',
      () => handle!,
      async () => {
        const name = input.value.trim();
        if (!name) {
          showErr(errBox, 'Nhập tên món hoặc nguyên liệu.');
          return false;
        }
        const rule = rules.find((r) => foldVi(r.label) === foldVi(name));
        const item: ConstraintKey = rule
          ? { ruleId: rule.id, rawValue: null, strength: rule.ruleKind === 'ALLERGEN' ? 'HARD' : strength }
          : { ruleId: null, rawValue: name, strength };
        const key = (c: ConstraintKey): string => (c.ruleId ? `r:${c.ruleId}` : `t:${foldVi(c.rawValue ?? '')}`);
        if (current().some((c) => key(c) === key(item))) {
          showErr(errBox, `${rule?.label ?? name} đã có trong hồ sơ.`);
          return false;
        }
        return save((list) => [...list.filter((c) => key(c) !== key(item)), item], errBox);
      },
      'Đã lưu hồ sơ ăn uống.'
    );
    handle = openSheet({
      title: preset === 'HARD' ? 'Thêm dị ứng hoặc món không ăn' : 'Thêm món ăn hạn chế',
      body: [
        errBox,
        createField('diet-add-name', 'Tên món hoặc nguyên liệu', input),
        datalist,
        strengthField('diet-add-level', strength, false, (v) => (strength = v))
      ],
      foot: [add, createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle?.close() })]
    });
  };

  const openItemSheet = (item: ConstraintKey): void => {
    const name = ruleLabel(item, rules);
    const allergen = isAllergen(item);
    let strength = item.strength;
    const errBox = createErrBox();
    const same = (c: ConstraintKey): boolean => serializeConstraintKey(c) === serializeConstraintKey(item);
    let handle: SheetHandle | null = null;
    const saveBtn = sheetAction(
      'Lưu',
      'primary',
      () => handle!,
      () => save((list) => list.map((c) => (same(c) ? { ...c, strength } : c)), errBox),
      'Đã lưu hồ sơ ăn uống.'
    );
    handle = openSheet({
      title: name,
      body: [
        errBox,
        strengthField('diet-item-level', strength, allergen, (v) => (strength = v)),
        item.ruleId === null
          ? createEl('p', { className: 'hint' }, 'Món này chưa có trong danh mục nên gợi ý món chưa kiểm được. Quản trị viên sẽ bổ sung.')
          : null
      ],
      foot: [
        saveBtn,
        createButton('Xoá khỏi danh sách', {
          kind: 'text',
          block: true,
          onClick: () => {
            handle?.close();
            openRemoveSheet(item, name);
          }
        })
      ]
    });
    handle.panel.querySelector('.sheet__foot .btn--text')?.classList.add('btn--danger-text');
  };

  const openRemoveSheet = (item: ConstraintKey, name: string): void => {
    const errBox = createErrBox();
    let handle: SheetHandle | null = null;
    let removed = false;
    const remove = sheetAction(
      'Xoá',
      'danger',
      () => handle!,
      () =>
        save((list) => {
          removed = false;
          return list.filter((c) => {
            if (!removed && serializeConstraintKey(c) === serializeConstraintKey(item)) {
              removed = true;
              return false;
            }
            return true;
          });
        }, errBox),
      `Đã xoá ${lowerVi(name)} khỏi hồ sơ.`
    );
    handle = openSheet({
      title: `Xoá ${name} khỏi hồ sơ?`,
      body: [errBox, createEl('p', { className: 'lead' }, `Gợi ý món sẽ không tránh ${lowerVi(name)} nữa.`)],
      foot: [remove, createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle?.close() })]
    });
  };

  const openGrantSheet = (grant: GrantViewDto, groupName: string): void => {
    const next = !grant.granted;
    const errBox = createErrBox();
    let handle: SheetHandle | null = null;
    const confirm = sheetAction(
      next ? 'Chia sẻ' : 'Thôi chia sẻ',
      'primary',
      () => handle!,
      async () => {
        if (!profile) return false;
        showErr(errBox, null);
        try {
          await api.setProfileGrant(grant.scopeId, { granted: next, expectedVersion: profile.version });
          const [p, g] = await Promise.all([api.getProfile(), api.listProfileGrants()]);
          if (disposed) return true;
          profile = p;
          grants = g.items;
          render();
          return true;
        } catch (error) {
          if (error instanceof ApiHttpError && error.status === 409) {
            await loadAll();
            showErr(errBox, 'Hồ sơ vừa được sửa ở nơi khác. Đã tải bản mới, bấm lại để lưu.');
            return false;
          }
          showErr(errBox, profileErrorText(error, 'Chưa đổi được chia sẻ. Thử lại sau.'));
          return false;
        }
      },
      next ? `Đã chia sẻ dị ứng với ${groupName}.` : `Đã thôi chia sẻ dị ứng với ${groupName}.`
    );
    handle = openSheet({
      title: next ? `Chia sẻ dị ứng với ${groupName}?` : `Thôi chia sẻ với ${groupName}?`,
      body: [
        errBox,
        createEl(
          'p',
          { className: 'lead' },
          next
            ? 'Gợi ý món cho cả nhóm sẽ tránh dị ứng và món bạn không ăn. Người trong nhóm không xem được hồ sơ chi tiết của bạn.'
            : 'Gợi ý món cho cả nhóm sẽ không tránh được dị ứng của bạn nữa.'
        )
      ],
      foot: [confirm, createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle?.close() })]
    });
  };

  const openNameSheet = (): void => {
    if (!profile) return;
    const input = createTextInput('diet-name', profile.displayName, { autocomplete: 'name' });
    const errBox = createErrBox();
    let handle: SheetHandle | null = null;
    const saveBtn = sheetAction(
      'Lưu',
      'primary',
      () => handle!,
      async () => {
        const name = input.value.trim();
        if (!name) {
          showErr(errBox, 'Tên hiển thị không được để trống.');
          return false;
        }
        // Đổi tên không coi là xác nhận lại danh sách món.
        return save((list) => list, errBox, { displayName: name, confirmConstraints: false });
      },
      'Đã đổi tên hiển thị.'
    );
    handle = openSheet({
      title: 'Tên hiển thị',
      body: [errBox, createField('diet-name', 'Tên người trong nhà thấy', input)],
      foot: [saveBtn, createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle?.close() })]
    });
  };

  // -------------------------------------------------------------------------
  // Vẽ màn
  // -------------------------------------------------------------------------

  const constraintSection = (title: string, strength: ConstraintStrengthDto, addLabel: string): HTMLElement => {
    const items = current().filter((c) => c.strength === strength);
    const rows = items.map((c) =>
      createListRow({
        title: ruleLabel(c, rules),
        meta:
          c.ruleId === null
            ? 'Chưa có trong danh mục, gợi ý món chưa kiểm được'
            : isAllergen(c)
              ? 'Dị ứng, luôn tránh hẳn'
              : strength === 'HARD'
                ? 'Tránh hẳn'
                : 'Ăn ít, gợi ý vẫn có thể có',
        onClick: () => openItemSheet(c)
      })
    );
    const add = createListRow({ title: addLabel, tone: 'add', lead: createIcon('plus', 'md'), onClick: () => openAddSheet(strength) });
    add.querySelector('.chev')?.remove();
    add.querySelector('.row')?.classList.add('row--nochev');
    rows.push(add);
    return createEl('section', { className: 'sec' }, createEl('h2', {}, title), createList(rows));
  };

  const grantSection = (): HTMLElement => {
    const groups = grants;
    const label = (scopeId: string): string => scopes.find((s) => s.scopeId === scopeId)?.label ?? 'Nhóm của bạn';
    return createEl(
      'section',
      { className: 'sec' },
      createEl('h2', {}, 'Chia sẻ với nhóm'),
      groups.length > 0
        ? createList(
            groups.map((g) =>
              createEl(
                'li',
                {},
                createEl(
                  'div',
                  { className: 'switchrow' },
                  createEl(
                    'span',
                    { className: 'row__main' },
                    createEl('span', { className: 'row__title' }, label(g.scopeId)),
                    createEl(
                      'span',
                      { className: 'row__meta' },
                      g.granted ? 'Gợi ý cho cả nhóm sẽ tránh dị ứng của bạn' : 'Đang không chia sẻ'
                    )
                  ),
                  createEl('button', {
                    className: 'switch',
                    attrs: {
                      type: 'button',
                      role: 'switch',
                      'aria-checked': g.granted ? 'true' : 'false',
                      'aria-label': `Chia sẻ dị ứng với ${label(g.scopeId)}`
                    },
                    on: { click: () => openGrantSheet(g, label(g.scopeId)) }
                  })
                )
              )
            )
          )
        : null,
      createEl(
        'p',
        { className: 'note' },
        groups.length > 0
          ? 'Tắt thì gợi ý món cho cả nhóm sẽ không tránh được dị ứng của bạn.'
          : 'Khi vào một nhóm, bạn tự chọn có chia sẻ dị ứng với nhóm đó không.'
      )
    );
  };

  const render = (): void => {
    if (disposed || !profile) return;
    clearChildren(body);
    body.appendChild(createEl('p', { className: 'lead' }, 'Gợi ý món dựa vào đây để tránh món bạn không ăn được.'));
    if (!profile.constraintsConfirmedAt) {
      const errBox = createErrBox();
      const confirmBtn = createButton('Xác nhận hồ sơ này đúng', {
        kind: 'primary',
        block: true,
        onClick: () => {
          confirmBtn.disabled = true;
          void save((list) => list, errBox).then((ok) => {
            confirmBtn.disabled = false;
            if (ok) flash('Đã xác nhận hồ sơ ăn uống.');
          });
        }
      });
      body.appendChild(
        createEl(
          'div',
          { className: 'notice diet__confirm' },
          createEl(
            'p',
            {},
            'Hồ sơ chưa được xác nhận. Gợi ý món chỉ tránh được dị ứng khi bạn xác nhận danh sách dưới đây là đúng (để trống không có nghĩa là không dị ứng).'
          ),
          errBox,
          confirmBtn
        )
      );
    }
    body.appendChild(constraintSection('Dị ứng, không ăn được', 'HARD', 'Thêm dị ứng'));
    body.appendChild(constraintSection('Ăn hạn chế', 'SOFT', 'Thêm món hạn chế'));
    body.appendChild(grantSection());
    body.appendChild(
      createEl(
        'section',
        { className: 'sec' },
        createEl('h2', {}, 'Tên hiển thị'),
        createList([createListRow({ title: profile.displayName, meta: 'Người trong nhóm thấy tên này', onClick: openNameSheet })])
      )
    );
  };

  async function loadAll(): Promise<void> {
    try {
      const [loadedProfile, loadedScopes, loadedGrants, loadedRules] = await Promise.all([
        api.getProfile(),
        api.listScopes(),
        api.listProfileGrants(),
        api.lookupActiveOptions({ kind: 'DIETARY_RULE', pageSize: 100 })
      ]);
      if (disposed) return;
      profile = loadedProfile;
      scopes = loadedScopes.scopes;
      grants = loadedGrants.items;
      rules = loadedRules.items;
      options.onScopeSelectionUpdated(loadedScopes);
      render();
    } catch (error) {
      if (disposed || (error instanceof ApiHttpError && error.status === 401)) return;
      clearChildren(body);
      body.appendChild(createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, 'Chưa tải được hồ sơ. Kiểm tra mạng rồi thử lại.'));
      body.appendChild(createButton('Thử tải lại', { kind: 'secondary', block: true, onClick: () => void loadAll() }));
    }
  }

  body.appendChild(createEl('p', { className: 'hint', attrs: { role: 'status' } }, 'Đang tải hồ sơ…'));
  void loadAll();

  return () => {
    disposed = true;
  };
}

/** Lỗi ghi hồ sơ → câu đời thường (không hiện lời máy chủ, AC-12). */
function profileErrorText(error: unknown, fallback: string): string {
  const gone = 'Không còn sửa được mục này. Tải lại trang rồi thử lại.';
  return plainErrorText(error, fallback, {
    codes: { REMOVAL_CONFIRMATION_REQUIRED: 'Cần xác nhận trước khi xoá món khỏi hồ sơ.' },
    status: { 403: gone, 404: gone, 429: 'Bạn thao tác hơi nhanh. Chờ một chút rồi thử lại.' }
  });
}
