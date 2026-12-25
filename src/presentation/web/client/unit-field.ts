/**
 * Ô "Đơn vị" dùng chung: chọn đơn vị có sẵn, hoặc tự tạo đơn vị của nhà mình (bó, vỉ, mớ…) ngay tại chỗ.
 * Đơn vị tự tạo dùng chung cho cả nhóm đang xem và xoá được khi chưa món nào dùng.
 */

import type { ApiClient, CatalogOptionDto } from './api-client.js';
import { plainErrorText, unitSymbol } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { createButton, createErrBox, showErr } from './ui-kit.js';
import { createField, createTextInput } from './ui-05-lists.js';

const NEW_UNIT_VALUE = 'new-unit';

const UNIT_ERRORS = {
  codes: {
    UNIT_IN_USE: 'Đơn vị này đang được dùng nên chưa xoá được.',
    UNIT_LIMIT_REACHED: 'Nhà mình đã có quá nhiều đơn vị. Xoá bớt đơn vị không dùng rồi thêm lại.'
  },
  status: {
    404: 'Đơn vị này không còn nữa.',
    422: 'Tên đơn vị dài 1–30 ký tự, có chữ cái và không dùng ký hiệu lạ.'
  }
} as const;

export interface UnitFieldOptions {
  readonly id: string;
  readonly api: Pick<ApiClient, 'createUnit' | 'deleteUnit'>;
  readonly scopeId: string;
  readonly units: readonly CatalogOptionDto[];
  readonly value: string;
  /** Danh sách đơn vị vừa thêm hoặc bớt: màn gọi cập nhật bản của mình. */
  readonly onUnitsChanged: (units: readonly CatalogOptionDto[]) => void;
}

export interface UnitField {
  /** Mã quy đổi đang chọn. */
  readonly select: HTMLSelectElement;
  /** Nhãn + ô chọn, đặt cạnh ô số lượng. */
  readonly field: HTMLElement;
  /** Khung tạo đơn vị, đặt ngay dưới hàng số lượng (trống tới khi cần). */
  readonly panel: HTMLElement;
}

export function createUnitField(options: UnitFieldOptions): UnitField {
  const { id, api, scopeId } = options;
  let units = [...options.units];
  let selected = options.value;
  let busy = false;

  const select = createEl('select', { id, className: 'input' });
  const name = createTextInput(`${id}-new`, '', { maxlength: '30', placeholder: 'Ví dụ: bó, vỉ, mớ', autocomplete: 'off' });
  const err = createErrBox();
  const ownSlot = createEl('div', {});

  const renderOptions = (): void => {
    clearChildren(select);
    for (const unit of units) {
      select.appendChild(createEl('option', { attrs: { value: unit.id, selected: unit.id === selected } }, unitSymbol(unit.label)));
    }
    select.appendChild(createEl('option', { attrs: { value: NEW_UNIT_VALUE } }, 'Tạo đơn vị mới…'));
    select.value = selected;
  };

  const renderOwn = (): void => {
    clearChildren(ownSlot);
    const own = units.filter((u) => u.isCustom);
    if (own.length === 0) return;
    ownSlot.appendChild(
      createEl(
        'div',
        { className: 'field' },
        createEl('p', { className: 'label' }, 'Đơn vị nhà mình đã tạo'),
        createEl(
          'ul',
          { className: 'unit-new__own' },
          ...own.map((unit) =>
            createEl(
              'li',
              {},
              createEl('span', {}, unitSymbol(unit.label)),
              createButton('Xoá', { kind: 'text', small: true, onClick: () => void remove(unit) })
            )
          )
        )
      )
    );
  };

  const apply = (next: CatalogOptionDto[], nextSelected: string): void => {
    units = next;
    selected = nextSelected;
    renderOptions();
    renderOwn();
    options.onUnitsChanged(units);
  };

  const toggle = (open: boolean): void => {
    clearChildren(panel);
    showErr(err, null);
    if (!open) return;
    for (const part of parts) panel.appendChild(part);
    name.focus();
  };

  const run = async (work: () => Promise<void>, fallback: string): Promise<void> => {
    if (busy) return;
    busy = true;
    showErr(err, null);
    try {
      await work();
    } catch (error) {
      showErr(err, plainErrorText(error, fallback, UNIT_ERRORS));
    } finally {
      busy = false;
    }
  };

  const create = (): Promise<void> => {
    if (!name.value.trim()) {
      showErr(err, 'Nhập tên đơn vị.');
      return Promise.resolve();
    }
    return run(async () => {
      const unit = await api.createUnit(scopeId, name.value.trim());
      name.value = '';
      apply(units.some((u) => u.id === unit.id) ? units : [...units, unit], unit.id);
      toggle(false);
    }, 'Chưa tạo được đơn vị. Thử lại sau.');
  };

  const remove = (unit: CatalogOptionDto): Promise<void> =>
    run(async () => {
      await api.deleteUnit(scopeId, unit.fromUnitId ?? '');
      const rest = units.filter((u) => u.id !== unit.id);
      apply(rest, selected === unit.id ? (rest[0]?.id ?? '') : selected);
    }, 'Chưa xoá được đơn vị. Thử lại sau.');

  select.addEventListener('change', () => {
    if (select.value === NEW_UNIT_VALUE) {
      select.value = selected;
      toggle(true);
    } else {
      selected = select.value;
      toggle(false);
    }
  });
  name.addEventListener('keydown', (event) => {
    if ((event as KeyboardEvent).key === 'Enter') {
      event.preventDefault();
      void create();
    }
  });

  // Khung chỉ có nội dung khi đang mở, để không lẫn với các ô của bảng.
  const panel = createEl('div', { className: 'unit-new' });
  const parts: readonly HTMLElement[] = [
    createField(`${id}-new`, 'Tên đơn vị mới', name),
    err,
    createEl(
      'div',
      { className: 'unit-new__actions' },
      createButton('Tạo đơn vị', { small: true, onClick: () => void create() }),
      createButton('Đóng', { kind: 'text', small: true, onClick: () => toggle(false) })
    ),
    ownSlot
  ];

  renderOptions();
  renderOwn();
  return { select, field: createField(id, 'Đơn vị', select), panel };
}
