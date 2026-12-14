/**
 * "Đã nấu" (luồng L5, US-12, AC-11, GT-22) — mockup-v4 recipe.html #da-nau.
 * Bấm "Đã nấu" mở bảng "Trừ đồ trong tủ": app hỏi máy chủ phần sẽ lấy (I06 use-preview, gần hạn trước),
 * hiện từng phần trong tủ kèm ô lượng để người dùng chỉnh, rồi mới ghi đã dùng (I07 uses).
 * Không ghi gì khi chưa bấm "Trừ khỏi tủ".
 */

import {
  ApiHttpError,
  ApiNetworkError,
  generateIdempotencyKey,
  type ApiClient,
  type CatalogOptionDto,
  type IngredientCheckDto,
  type LotAllocationDto,
  type LotViewDto,
  type UseNeedItemDto,
  type UseProposalDto
} from './api-client.js';
import { UNSURE_TEXT, findConversionIdForStandardUnit, formatQtyWithUnit, unitSymbol } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { createErrBox, showErr } from './ui-05-lists.js';
import { formatDdMm, fridgeErrorText, instantDdMm, lockInputs } from './ui-09-stock-change.js';
import { createButton, openSheet, type SheetHandle } from './ui-kit.js';

const DECIMAL = /^\d+(?:[.,]\d{1,6})?$/;

export interface CookNeeds {
  readonly needs: readonly UseNeedItemDto[];
  /** Tên nguyên liệu bỏ qua: không có trong tủ, chưa rõ, hoặc không quy đổi được đơn vị. */
  readonly skipped: readonly string[];
}

/** Nhu cầu gửi I06: nguyên liệu đang có trong tủ, lượng theo công thức, đơn vị là đơn vị chuẩn của dòng. */
export function buildCookNeeds(
  ingredients: readonly IngredientCheckDto[],
  conversions: readonly CatalogOptionDto[]
): CookNeeds {
  const needs: UseNeedItemDto[] = [];
  const skipped: string[] = [];
  for (const item of ingredients) {
    const available = Number(item.availableQuantity ?? '0');
    const required = item.requiredQuantity?.trim() ?? '';
    const conversionId = conversions.some((c) => c.fromUnitId === item.standardUnitId)
      ? findConversionIdForStandardUnit(item.standardUnitId, conversions)
      : '';
    if (item.availability === 'UNKNOWN' || !(available > 0) || !required || Number(required) <= 0 || !conversionId) {
      skipped.push(item.foodName);
      continue;
    }
    needs.push({ foodId: item.foodId, quantity: formatQtyWithUnit(required), conversionId });
  }
  return { needs, skipped };
}

export interface CookedSheetOptions {
  readonly api: ApiClient;
  readonly scopeId: string;
  /** Ngày hôm nay (YYYY-MM-DD) để ghi "dd/mm" đúng năm. */
  readonly today: string;
  readonly ingredients: readonly IngredientCheckDto[];
  /** Danh mục quy đổi; `null` khi tải lỗi (khi đó báo lỗi, không đoán đơn vị). */
  readonly conversions: readonly CatalogOptionDto[] | null;
  readonly onDone: (message: string) => void;
}

interface Row {
  readonly allocation: LotAllocationDto;
  readonly lot: LotViewDto | undefined;
  readonly input: HTMLInputElement;
}

export function openCookedSheet(options: CookedSheetOptions): SheetHandle {
  const { api, scopeId, today } = options;
  const conversions = options.conversions ?? [];
  const { needs, skipped } = buildCookNeeds(options.ingredients, conversions);
  const unitOf = (conversionId: string): string => unitSymbol(conversions.find((c) => c.id === conversionId)?.label);
  const body = createEl('div', { className: 'cook-use stack-md' }, createEl('p', { className: 'hint' }, 'Đang tính phần sẽ lấy…'));
  const err = createErrBox();
  const confirmBtn = createButton('Trừ khỏi tủ', { kind: 'primary', block: true, onClick: () => void confirm() });
  const cancelBtn = createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() });
  const handle = openSheet({ title: 'Trừ đồ trong tủ', body: [body, err], foot: [confirmBtn, cancelBtn] });

  let key = generateIdempotencyKey('cook');
  let proposal: UseProposalDto | null = null;
  let rows: Row[] = [];
  let busy = false;
  /** Lần gửi trước mất phản hồi: chỉ cho gửi lại đúng nội dung này với cùng khoá (không trừ hai lần). */
  let pending: readonly LotAllocationDto[] | null = null;

  const skippedNote = (): HTMLElement | null =>
    skipped.length > 0
      ? createEl('p', { className: 'note' }, `${skipped.join(', ')} không có trong tủ hoặc chưa rõ, bỏ qua.`)
      : null;

  const showNothing = (message: string): void => {
    clearChildren(body);
    body.appendChild(createEl('p', {}, message));
    const note = skippedNote();
    if (note) body.appendChild(note);
    confirmBtn.hidden = true;
  };

  const showProposal = (current: UseProposalDto): void => {
    clearChildren(body);
    confirmBtn.hidden = false;
    rows = current.allocations.map((allocation, i) => {
      const lot = current.lots.find((l) => l.lotId === allocation.lotId);
      const input = createEl('input', {
        id: `cook-qty-${i}`,
        className: 'input',
        attrs: { type: 'text', inputmode: 'decimal', autocomplete: 'off' }
      });
      input.value = formatQtyWithUnit(allocation.quantity);
      return { allocation, lot, input };
    });
    body.appendChild(createEl('p', { className: 'note' }, 'App lấy phần gần hết hạn trước. Sửa lại nếu bạn dùng khác.'));
    for (const [i, row] of rows.entries()) {
      const lot = row.lot;
      body.appendChild(
        createEl(
          'div',
          { className: 'field' },
          createEl('label', { className: 'label', attrs: { for: `cook-qty-${i}` } }, lot?.enteredName ?? 'Đồ trong tủ'),
          createEl('div', { className: 'qty' }, row.input, createEl('span', { className: 'unit' }, lot ? unitOf(lot.conversionId) : '')),
          lot
            ? createEl(
                'p',
                { className: 'hint' },
                `Phần cất ${instantDdMm(lot.createdAt, today)}, hết hạn ${formatDdMm(lot.expiryDate, today)}.`
              )
            : null
        )
      );
    }
    if (current.shortages.length > 0) {
      body.appendChild(createEl('p', { className: 'note' }, 'Tủ không đủ lượng cho vài nguyên liệu, app chỉ trừ phần đang có.'));
    }
    const note = skippedNote();
    if (note) body.appendChild(note);
  };

  /** Tính phần sẽ lấy; trả về true khi tính được. */
  const preview = async (): Promise<boolean> => {
    busy = true;
    try {
      proposal = await api.previewUse(scopeId, { needs });
      key = generateIdempotencyKey('cook');
      pending = null;
      showErr(err, null);
      if (proposal.allocations.length === 0) showNothing('Trong tủ không có nguyên liệu nào của món này để trừ.');
      else showProposal(proposal);
      return true;
    } catch (error) {
      proposal = null;
      clearChildren(body);
      confirmBtn.hidden = true;
      body.appendChild(createButton('Thử lại', { kind: 'secondary', block: true, onClick: () => void preview() }));
      showErr(err, fridgeErrorText(error, 'Chưa tính được phần sẽ lấy. Thử lại sau.'));
      return false;
    } finally {
      busy = false;
    }
  };

  const readAllocations = (): LotAllocationDto[] | null => {
    const allocations: LotAllocationDto[] = [];
    for (const row of rows) {
      const raw = row.input.value.trim().replace(',', '.');
      if (!DECIMAL.test(raw)) {
        showErr(err, `Lượng của ${row.lot?.enteredName ?? 'một món'} chưa đúng. Nhập số, ví dụ 200 hoặc 1.5.`);
        return null;
      }
      if (Number(raw) > 0) allocations.push({ ...row.allocation, quantity: formatQtyWithUnit(raw) });
    }
    if (allocations.length === 0) {
      showErr(err, 'Nhập lượng cho ít nhất một món.');
      return null;
    }
    return allocations;
  };

  const confirm = async (): Promise<void> => {
    if (busy || !proposal) return;
    showErr(err, null);
    const allocations = pending ?? readAllocations();
    if (!allocations) return;
    busy = true;
    try {
      await api.confirmUse(
        scopeId,
        { allocations, expectedInventoryVersion: proposal.inventoryVersion, confirmed: true },
        key
      );
      const foods = new Set(allocations.map((a) => rows.find((r) => r.allocation.lotId === a.lotId)?.lot?.foodId ?? a.lotId));
      handle.close();
      options.onDone(`Đã trừ ${foods.size} món khỏi tủ.`);
    } catch (error) {
      busy = false;
      if (error instanceof ApiNetworkError) {
        // Giữ khoá và nội dung, khoá ô nhập: bấm lại gửi đúng như vừa rồi.
        pending = allocations;
        lockInputs(body);
        showErr(err, UNSURE_TEXT);
        return;
      }
      if (error instanceof ApiHttpError && error.status === 409 && error.code !== 'IDEMPOTENCY_MISMATCH') {
        if (await preview()) {
          showErr(err, 'Tủ vừa thay đổi nên app đã tính lại phần sẽ lấy. Xem lại rồi bấm Trừ khỏi tủ.');
        }
        return;
      }
      // IDEMPOTENCY_MISMATCH và lỗi khác: không tự tính lại, báo câu thường, lần sau gửi với khoá mới.
      showErr(err, fridgeErrorText(error, 'Chưa trừ được đồ trong tủ.'));
      key = generateIdempotencyKey('cook');
      if (pending && proposal) {
        pending = null;
        showProposal(proposal);
      }
    } finally {
      busy = false;
    }
  };

  if (options.conversions === null) {
    showNothing('Chưa tải được danh mục đơn vị nên chưa tính được phần sẽ lấy. Đóng bảng rồi thử lại sau.');
  } else if (needs.length === 0) {
    showNothing('Trong tủ không có nguyên liệu nào của món này để trừ.');
  } else {
    void preview();
  }
  return handle;
}
