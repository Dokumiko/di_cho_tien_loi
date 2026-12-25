import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiHttpError, type CatalogOptionDto } from '../../../src/presentation/web/client/api-client.js';
import { pickDefaultConversionId } from '../../../src/presentation/web/client/ui-05-lists.js';
import { createUnitField, type UnitField } from '../../../src/presentation/web/client/unit-field.js';
import { flushAsync, installFakeDom, makeEvent, type FakeEl, type InstalledDom } from './support/fake-dom.js';

const GRAM: CatalogOptionDto = { id: 'c-g', label: 'Gam (g)', fromUnitId: 'u-g', standardUnitId: 'u-g', dimensionCode: 'MASS' };
const PIECE: CatalogOptionDto = { id: 'c-piece', label: 'Cái/Quả (piece)', fromUnitId: 'u-p', standardUnitId: 'u-p', dimensionCode: 'COUNT_PIECE' };
const BO: CatalogOptionDto = { id: 'c-bo', label: 'Bó (bo-1a2b)', fromUnitId: 'u-bo', standardUnitId: 'u-bo', dimensionCode: 'COUNT_U1A2B', isCustom: true };

describe('Ô đơn vị: chọn có sẵn hoặc tự tạo', () => {
  let dom: InstalledDom;
  const createUnit = vi.fn();
  const deleteUnit = vi.fn();
  const onUnitsChanged = vi.fn();

  beforeEach(() => {
    dom = installFakeDom();
  });
  afterEach(() => {
    dom.cleanup();
    vi.resetAllMocks();
  });

  const mount = (units: readonly CatalogOptionDto[], value: string): UnitField =>
    createUnitField({ id: 'unit', api: { createUnit, deleteUnit }, scopeId: 's1', units, value, onUnitsChanged });
  const el = (node: HTMLElement): FakeEl => node as unknown as FakeEl;
  const labels = (field: UnitField): string[] => el(field.select).querySelectorAll('option').map((o) => o.textContent);
  const openPanel = (field: UnitField): void => {
    field.select.value = 'new-unit';
    el(field.select).dispatchEvent(makeEvent('change', field.select));
  };
  const button = (field: UnitField, text: string): FakeEl =>
    el(field.panel).querySelectorAll('button').find((b) => b.textContent === text)!;

  it('chọn "Tạo đơn vị mới…" thì mở khung nhập và giữ nguyên đơn vị đang chọn', () => {
    const field = mount([GRAM, PIECE], 'c-g');
    expect(labels(field)).toEqual(['g', 'cái/quả', 'Tạo đơn vị mới…']);
    expect(field.panel.textContent).toBe('');
    openPanel(field);
    expect(field.select.value).toBe('c-g');
    expect(field.panel.textContent).toContain('Tên đơn vị mới');
  });

  it('tạo xong thì chọn luôn đơn vị mới và báo cho màn gọi', async () => {
    createUnit.mockResolvedValue(BO);
    const field = mount([GRAM], 'c-g');
    openPanel(field);
    (el(field.panel).querySelector('input') as FakeEl).value = ' bó ';
    button(field, 'Tạo đơn vị').click();
    await flushAsync();
    expect(createUnit).toHaveBeenCalledWith('s1', 'bó');
    expect(field.select.value).toBe('c-bo');
    expect(labels(field)).toContain('bó');
    expect(onUnitsChanged).toHaveBeenCalledWith([GRAM, BO]);
    expect(field.panel.textContent).toBe('');
  });

  it('xoá đơn vị đang dùng thì báo dễ hiểu và không bỏ khỏi danh sách', async () => {
    deleteUnit.mockRejectedValue(new ApiHttpError(409, { code: 'UNIT_IN_USE', message: 'máy chủ' }));
    const field = mount([GRAM, BO], 'c-bo');
    openPanel(field);
    button(field, 'Xoá').click();
    await flushAsync();
    expect(deleteUnit).toHaveBeenCalledWith('s1', 'u-bo');
    expect(field.panel.textContent).toContain('Đơn vị này đang được dùng nên chưa xoá được.');
    expect(labels(field)).toContain('bó');
  });

  it('thêm nhanh vẫn mặc định đơn vị đếm có sẵn, không lấy đơn vị tự tạo', () => {
    expect(pickDefaultConversionId([BO, GRAM, PIECE])).toBe('c-piece');
  });
});
