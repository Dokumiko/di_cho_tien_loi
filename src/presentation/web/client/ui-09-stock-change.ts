/**
 * UI-09 · Ghi biến động kho (UC-07: I06–I10).
 * - Tab Sử dụng (FEFO): I06 previewUse (chỉ đọc, không giữ chỗ) → chỉnh lượng thực → I07 confirmUse + Idempotency-Key.
 * - Tab Loại bỏ: chọn lô, lượng, nguyên nhân (EXPIRED_DISCARD | OTHER_DISCARD), lý do bắt buộc → I08 discard + Idempotency-Key.
 * - Tab Điều chỉnh đối soát: chọn lô, số dư mục tiêu (>= 0), lý do bắt buộc → I09 correct (expectedVersion) + Idempotency-Key.
 * - Chỉ hiển thị chứng từ (ChangeReceipt) sau 201 hoặc 200 replay; hỗ trợ đối soát lại bằng I10 getStockChange.
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  generateIdempotencyKey,
  type CatalogOptionDto,
  type ChangeReceiptDto,
  type DiscardReasonDto,
  type LotAllocationDto,
  type LotStateDto,
  type LotViewDto,
  type UseProposalDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  findConversionIdForStandardUnit,
  UNSURE_TEXT,
  formatQtyWithUnit,
  plainErrorText,
  resolveFoodLabel,
  resolveUnitLabel,
  unitSymbol
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl
} from './dom-safe.js';
import { daysUntil, vnBusinessDate } from './home-today.js';
import { createIcon } from './icons.js';
import {
  createErrBox,
  createTextInput,
  createChoices,
  showErr,
  validatePositiveDecimalInput
} from './ui-05-lists.js';
import { createButton, createList, createListRow, openSheet, type SheetHandle } from './ui-kit.js';

export function lotStateLabel(state: LotStateDto): string {
  switch (state) {
    case 'VALID':
      return 'Còn hạn';
    case 'EXPIRING':
      return 'Sắp hết hạn';
    case 'EXPIRED':
      return 'Đã hết hạn';
    case 'USED_UP':
      return 'Đã dùng hết';
    case 'DISCARDED':
      return 'Đã bỏ';
  }
}

export function lotStateBadgeClass(state: LotStateDto): string {
  switch (state) {
    case 'VALID':
      return 'badge badge--ok';
    case 'EXPIRING':
      return 'badge badge--warn';
    case 'EXPIRED':
      return 'badge badge--hard';
    case 'USED_UP':
    case 'DISCARDED':
      return 'badge badge--muted';
  }
}

export type StockChangeTab = 'USE' | 'DISCARD' | 'CORRECTION';

const NON_NEGATIVE_DECIMAL_REGEX = /^\d+(?:\.\d{1,12})?$/;

export function validateNonNegativeDecimalInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'Vui lòng nhập số dư mục tiêu (>= 0).';
  }
  if (!NON_NEGATIVE_DECIMAL_REGEX.test(trimmed)) {
    return 'Số dư mục tiêu phải là số thập phân >= 0, tối đa 12 chữ số lẻ.';
  }
  return null;
}

export function validateReasonNote(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) {
    return 'Vui lòng nhập lý do (1–500 ký tự).';
  }
  return null;
}

export interface Ui09UseNeedPrefill {
  readonly foodId: string;
  readonly quantity: string;
  readonly standardUnitId?: string | null;
  readonly conversionId?: string | null;
}

export interface Ui09StockChangeOptions {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly initialLotId?: string | null;
  readonly initialFoodId?: string | null;
  readonly initialQuantity?: string | null;
  readonly initialStandardUnitId?: string | null;
  readonly initialNeeds?: readonly Ui09UseNeedPrefill[] | null;
  readonly initialTab?: StockChangeTab;
  readonly onBackToInventory: (lotId?: string) => void;
}

interface EditableUseNeedRow {
  foodId: string;
  quantity: string;
  conversionId: string;
  standardUnitId: string | null;
}

export function mountUi09StockChange(options: Ui09StockChangeOptions): () => void {
  const {
    container,
    api,
    scopeId,
    scopeLabel,
    initialLotId,
    initialFoodId,
    initialQuantity,
    initialStandardUnitId,
    initialNeeds,
    initialTab,
    onBackToInventory
  } = options;

  let disposed = false;
  const todayVn = vnBusinessDate(new Date());
  const lotName = (lotId: string): string => lots.find((l) => l.lotId === lotId)?.enteredName ?? 'Một món';
  let activeTab: StockChangeTab = initialTab ?? 'USE';
  let foods: readonly CatalogOptionDto[] = [];
  let conversions: readonly CatalogOptionDto[] = [];
  let lots: readonly LotViewDto[] = [];

  // USE tab state (I06 -> I07): supports multiple needs[] rows (F1-03)
  let useNeeds: EditableUseNeedRow[] =
    initialNeeds && initialNeeds.length > 0
      ? initialNeeds.map((n) => ({
          foodId: n.foodId,
          quantity: n.quantity,
          conversionId: n.conversionId ?? '',
          standardUnitId: n.standardUnitId ?? null
        }))
      : [
          {
            foodId: initialFoodId ?? '',
            quantity: initialQuantity ?? '',
            conversionId: '',
            standardUnitId: initialStandardUnitId ?? null
          }
        ];
  let proposal: UseProposalDto | null = null;
  let editedAllocations: { lotId: string; expectedLotVersion: number; quantity: string }[] = [];
  let useKey = generateIdempotencyKey('use');

  // DISCARD tab state (I08)
  let discardLotId = initialLotId ?? '';
  let discardQuantity = '';
  let discardReason: DiscardReasonDto = 'EXPIRED_DISCARD';
  let discardNote = '';
  let discardKey = generateIdempotencyKey('discard');

  // CORRECTION tab state (I09)
  let corrLotId = initialLotId ?? '';
  let corrTargetBalance = '';
  let corrNote = '';
  let corrKey = generateIdempotencyKey('correct');

  let busy = false;
  let banner: { readonly kind: 'info' | 'success' | 'warn' | 'error'; readonly message: string } | null =
    null;
  let lastReceipt: { readonly receipt: ChangeReceiptDto; readonly replayed: boolean } | null = null;

  const conversionLabel = (convId: string): string =>
    conversions.find((c) => c.id === convId)?.label ?? '';

  const loadBaseData = async (): Promise<void> => {
    try {
      const [foodPage, convPage, lotPage] = await Promise.all([
        api.lookupActiveOptions({ kind: 'FOOD', pageSize: 100 }),
        api.lookupActiveOptions({ kind: 'CONVERSION', scopeId, pageSize: 100 }),
        api.listLots(scopeId, { pageSize: 100 })
      ]);
      if (disposed) {
        return;
      }
      foods = foodPage.items;
      conversions = convPage.items;
      lots = lotPage.items;

      const resolveDefaultConversionForRow = (row: EditableUseNeedRow): string => {
        if (row.conversionId && conversions.some((c) => c.id === row.conversionId)) {
          return row.conversionId;
        }
        if (row.standardUnitId) {
          return findConversionIdForStandardUnit(row.standardUnitId, conversions);
        }
        if (row.foodId) {
          const matchingLot = lots.find(
            (l) => l.foodId === row.foodId && (l.state === 'VALID' || l.state === 'EXPIRING')
          );
          if (matchingLot) {
            return matchingLot.conversionId;
          }
          const anyLot = lots.find((l) => l.foodId === row.foodId);
          if (anyLot) {
            return anyLot.conversionId;
          }
        }
        return conversions[0]?.id ?? '';
      };

      if (useNeeds.length === 0) {
        useNeeds = [
          {
            foodId: foods[0]?.id ?? '',
            quantity: '',
            conversionId: conversions[0]?.id ?? '',
            standardUnitId: null
          }
        ];
      }

      if (initialLotId && (!initialNeeds || initialNeeds.length === 0)) {
        const matched = lots.find((l) => l.lotId === initialLotId);
        if (matched?.foodId && useNeeds[0]) {
          useNeeds[0].foodId = matched.foodId;
          useNeeds[0].conversionId = matched.conversionId;
        }
      }

      for (const row of useNeeds) {
        if (!row.foodId && foods[0]) {
          row.foodId = foods[0].id;
        }
        row.conversionId = resolveDefaultConversionForRow(row);
      }

      if (!discardLotId && lots[0]) {
        discardLotId = lots[0].lotId;
      }
      if (!corrLotId && lots[0]) {
        corrLotId = lots[0].lotId;
      }
      render();
    } catch (error) {
      if (!disposed && (error instanceof ApiHttpError || error instanceof ApiNetworkError)) {
        banner = { kind: 'error', message: fridgeErrorText(error, 'Chưa tải được đồ trong tủ. Thử lại sau.') };
        render();
      }
    }
  };

  const invalidateUseProposal = (): void => {
    proposal = null;
    editedAllocations = [];
  };

  const handlePreviewUse = async (event?: Event, preserveBanner = false): Promise<void> => {
    event?.preventDefault();
    if (busy) {
      return;
    }
    if (useNeeds.length === 0) {
      banner = { kind: 'error', message: 'Vui lòng thêm ít nhất một nguyên liệu cần dùng.' };
      render();
      return;
    }
    for (let i = 0; i < useNeeds.length; i += 1) {
      const row = useNeeds[i]!;
      const qtyErr = validatePositiveDecimalInput(row.quantity);
      if (!row.foodId || !row.conversionId || qtyErr) {
        const prefix = useNeeds.length > 1 ? `Dòng ${i + 1}: ` : '';
        banner = { kind: 'error', message: `${prefix}${qtyErr ?? 'Vui lòng chọn thực phẩm và đơn vị.'}` };
        render();
        return;
      }
    }

    busy = true;
    if (!preserveBanner) {
      banner = null;
    }
    render();
    try {
      const res = await api.previewUse(scopeId, {
        needs: useNeeds.map((row) => ({
          foodId: row.foodId,
          quantity: row.quantity.trim(),
          conversionId: row.conversionId
        }))
      });
      if (disposed) {
        return;
      }
      proposal = res;
      editedAllocations = res.allocations.map((a) => ({
        lotId: a.lotId,
        expectedLotVersion: a.expectedLotVersion,
        quantity: a.quantity
      }));
      useKey = generateIdempotencyKey('use');
    } catch (error) {
      if (!disposed && (error instanceof ApiHttpError || error instanceof ApiNetworkError)) {
        banner = { kind: 'error', message: fridgeErrorText(error, 'Chưa tính được phần sẽ lấy. Thử lại sau.') };
      }
    } finally {
      if (!disposed) {
        busy = false;
        render();
      }
    }
  };

  const handleConfirmUse = async (): Promise<void> => {
    if (busy || !proposal || editedAllocations.length === 0) {
      return;
    }
    for (const a of editedAllocations) {
      const err = validatePositiveDecimalInput(a.quantity);
      if (err) {
        banner = { kind: 'error', message: `${lotName(a.lotId)}: ${err}` };
        render();
        return;
      }
    }

    busy = true;
    banner = null;
    render();
    try {
      const res = await api.confirmUse(
        scopeId,
        {
          allocations: editedAllocations,
          expectedInventoryVersion: proposal.inventoryVersion,
          confirmed: true
        },
        useKey
      );
      if (disposed) {
        return;
      }
      lastReceipt = { receipt: res.data, replayed: res.replayed };
      proposal = null;
      editedAllocations = [];
      useKey = generateIdempotencyKey('use');
      banner = {
        kind: 'success',
        message: res.replayed
          ? 'Lần bấm trước đã ghi rồi, app không trừ lần hai.'
          : 'Đã trừ đồ đã dùng khỏi tủ.'
      };
      await loadBaseData();
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiNetworkError) {
        banner = {
          kind: 'warn',
          message: UNSURE_TEXT
        };
      } else if (error instanceof ApiHttpError) {
        if (error.status === 409) {
          banner = {
            kind: 'error',
            message: `${fridgeErrorText(error, 'Tủ vừa thay đổi.')} App đang tính lại phần sẽ lấy.`
          };
          busy = false;
          await handlePreviewUse(undefined, true);
          return;
        }
        banner = { kind: 'error', message: fridgeErrorText(error, 'Chưa trừ được đồ trong tủ.') };
        if (error.status === 422) {
          useKey = generateIdempotencyKey('use');
        }
      }
    } finally {
      if (!disposed) {
        busy = false;
        render();
      }
    }
  };

  const handleDiscardSubmit = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (busy) {
      return;
    }
    const lot = lots.find((l) => l.lotId === discardLotId);
    const qtyErr = validatePositiveDecimalInput(discardQuantity);
    const noteErr = validateReasonNote(discardNote);
    if (!lot || qtyErr || noteErr) {
      banner = { kind: 'error', message: qtyErr ?? noteErr ?? 'Chọn món cần bỏ.' };
      render();
      return;
    }

    busy = true;
    banner = null;
    render();
    try {
      const res = await api.discardLots(
        scopeId,
        {
          allocations: [
            {
              lotId: lot.lotId,
              expectedLotVersion: lot.version,
              quantity: discardQuantity.trim()
            }
          ],
          reason: discardReason,
          reasonNote: discardNote.trim(),
          confirmed: true
        },
        discardKey
      );
      if (disposed) {
        return;
      }
      lastReceipt = { receipt: res.data, replayed: res.replayed };
      discardQuantity = '';
      discardNote = '';
      discardKey = generateIdempotencyKey('discard');
      banner = {
        kind: 'success',
        message: res.replayed
          ? 'Lần bấm trước đã ghi rồi, app không bỏ lần hai.'
          : 'Đã bỏ khỏi tủ.'
      };
      await loadBaseData();
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiNetworkError) {
        banner = {
          kind: 'warn',
          message: UNSURE_TEXT
        };
      } else if (error instanceof ApiHttpError) {
        banner = { kind: 'error', message: fridgeErrorText(error, 'Chưa bỏ được khỏi tủ.') };
        if (error.status === 409) {
          await loadBaseData();
        } else if (error.status === 422) {
          discardKey = generateIdempotencyKey('discard');
        }
      }
    } finally {
      if (!disposed) {
        busy = false;
        render();
      }
    }
  };

  const handleCorrectionSubmit = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (busy) {
      return;
    }
    const lot = lots.find((l) => l.lotId === corrLotId);
    const balErr = validateNonNegativeDecimalInput(corrTargetBalance);
    const noteErr = validateReasonNote(corrNote);
    if (!lot || balErr || noteErr) {
      banner = { kind: 'error', message: balErr ?? noteErr ?? 'Chọn món cần sửa số lượng.' };
      render();
      return;
    }

    busy = true;
    banner = null;
    render();
    try {
      const res = await api.correctLot(
        scopeId,
        {
          lotId: lot.lotId,
          expectedVersion: lot.version,
          targetBalance: corrTargetBalance.trim(),
          reasonNote: corrNote.trim(),
          confirmed: true
        },
        corrKey
      );
      if (disposed) {
        return;
      }
      lastReceipt = { receipt: res.data, replayed: res.replayed };
      corrTargetBalance = '';
      corrNote = '';
      corrKey = generateIdempotencyKey('correct');
      banner = {
        kind: 'success',
        message: res.replayed
          ? 'Lần bấm trước đã ghi rồi, app không sửa lần hai.'
          : 'Đã sửa số lượng trong tủ.'
      };
      await loadBaseData();
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiNetworkError) {
        banner = {
          kind: 'warn',
          message: UNSURE_TEXT
        };
      } else if (error instanceof ApiHttpError) {
        banner = { kind: 'error', message: fridgeErrorText(error, 'Chưa sửa được số lượng.') };
        if (error.status === 409) {
          await loadBaseData();
        } else if (error.status === 422) {
          corrKey = generateIdempotencyKey('correct');
        }
      }
    } finally {
      if (!disposed) {
        busy = false;
        render();
      }
    }
  };

  const handleVerifyReceipt = async (changeId: string): Promise<void> => {
    try {
      const verified = await api.getStockChange(scopeId, changeId);
      if (!disposed) {
        lastReceipt = { receipt: verified, replayed: false };
        banner = { kind: 'info', message: 'Đã kiểm tra lại: máy chủ đã ghi đúng.' };
        render();
      }
    } catch (error) {
      if (!disposed && (error instanceof ApiHttpError || error instanceof ApiNetworkError)) {
        banner = { kind: 'error', message: fridgeErrorText(error, 'Chưa kiểm tra lại được. Thử lại sau.') };
        render();
      }
    }
  };

  const renderUseTab = (): HTMLElement => {
    const wrap = createEl('div', { className: 'stack-md' });
    wrap.appendChild(
      createEl(
        'p',
        { className: 'note' },
        'App lấy phần gần hết hạn trước, không lấy đồ đã quá hạn. Chưa trừ gì cho tới khi bạn bấm Trừ khỏi tủ.'
      )
    );

    const previewForm = createEl('form', {
      className: 'stack-md',
      on: { submit: (e) => void handlePreviewUse(e) }
    });
    useNeeds.forEach((row, idx) => {
      const foodSelectId = idx === 0 ? 'ui09-use-food' : `ui09-use-food-${idx}`;
      const qtyInputId = idx === 0 ? 'ui09-use-qty' : `ui09-use-qty-${idx}`;
      const convSelectId = idx === 0 ? 'ui09-use-conv' : `ui09-use-conv-${idx}`;
      previewForm.appendChild(
        createEl(
          'div',
          { className: 'fields' },
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: foodSelectId } }, `Món cần dùng${useNeeds.length > 1 ? ` ${idx + 1}` : ''}`),
            createEl(
              'select',
              {
                id: foodSelectId,
                className: 'input',
                on: {
                  change: (e) => {
                    row.foodId = (e.target as HTMLSelectElement).value;
                    row.standardUnitId = null;
                    invalidateUseProposal();
                    const matchingLot =
                      lots.find(
                        (l) => l.foodId === row.foodId && (l.state === 'VALID' || l.state === 'EXPIRING')
                      ) ?? lots.find((l) => l.foodId === row.foodId);
                    if (matchingLot) {
                      row.conversionId = matchingLot.conversionId;
                    } else if (conversions[0]) {
                      row.conversionId = conversions[0].id;
                    }
                    render();
                  }
                }
              },
              ...foods.map((f) =>
                createEl('option', { attrs: { value: f.id, selected: row.foodId === f.id } }, f.label)
              )
            )
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: qtyInputId } }, 'Lượng cần dùng'),
            createEl('input', {
              id: qtyInputId,
              className: 'input',
              attrs: { type: 'text', inputmode: 'decimal', value: row.quantity, placeholder: 'Ví dụ: 200' },
              on: {
                input: (e) => {
                  row.quantity = (e.target as HTMLInputElement).value;
                  invalidateUseProposal();
                },
                change: () => {
                  render();
                }
              }
            })
          ),
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: convSelectId } }, 'Đơn vị'),
            createEl(
              'select',
              {
                id: convSelectId,
                className: 'input',
                on: {
                  change: (e) => {
                    row.conversionId = (e.target as HTMLSelectElement).value;
                    invalidateUseProposal();
                    render();
                  }
                }
              },
              ...conversions.map((c) =>
                createEl('option', { attrs: { value: c.id, selected: row.conversionId === c.id } }, c.label)
              )
            )
          ),
          useNeeds.length > 1
            ? createEl(
                'div',
                { className: 'field-group' },
                createEl(
                  'button',
                  {
                    className: 'btn btn--sm',
                    attrs: { type: 'button', 'aria-label': `Bỏ món ${idx + 1}` },
                    on: {
                      click: () => {
                        useNeeds = useNeeds.filter((_, i) => i !== idx);
                        invalidateUseProposal();
                        render();
                      }
                    }
                  },
                  createIcon('trash', 'sm'),
                  'Bỏ món'
                )
              )
            : null
        )
      );
    });
    previewForm.appendChild(
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          {
            id: 'ui09-add-need-btn',
            className: 'btn',
            attrs: { type: 'button', disabled: busy },
            on: {
              click: () => {
                useNeeds.push({
                  foodId: foods[0]?.id ?? '',
                  quantity: '',
                  conversionId: conversions[0]?.id ?? '',
                  standardUnitId: null
                });
                invalidateUseProposal();
                render();
              }
            }
          },
          createIcon('plus', 'sm'),
          'Thêm nguyên liệu'
        ),
        createEl(
          'button',
          { className: 'btn btn--primary', attrs: { type: 'submit', disabled: busy } },
          createIcon('search', 'sm'),
          busy ? 'Đang tính…' : 'Xem phần sẽ lấy'
        )
      )
    );
    wrap.appendChild(previewForm);

    if (proposal) {
      const proposalBox = createEl('div', { className: 'subpanel' });
      proposalBox.appendChild(
        createEl(
          'div',
          { className: 'card__head' },
          createEl('h3', {}, 'Phần sẽ lấy (gần hết hạn trước)')
        )
      );

      if (proposal.shortages.length > 0) {
        const msg = proposal.shortages
          .map(
            (s) =>
              `${resolveFoodLabel(s.foodId, foods)} thiếu ${formatQtyWithUnit(s.quantity, unitSymbol(resolveUnitLabel(s.unitId, conversions)))}`
          )
          .join('; ');
        proposalBox.appendChild(createBanner('warn', `Tủ không đủ: ${msg}.`));
      }

      if (editedAllocations.length === 0) {
        proposalBox.appendChild(
          createEmptyState({
            icon: 'package',
            title: 'Không có đồ còn hạn để dùng',
            description: 'Trong tủ không còn phần nào còn hạn của các món này.'
          })
        );
      } else {
        const allocList = createEl('div', { className: 'fefo-alloc-list' });
        editedAllocations.forEach((alloc, idx) => {
          const lotInfo = proposal!.lots.find((l) => l.lotId === alloc.lotId);
          const unitTxt = lotInfo ? conversionLabel(lotInfo.conversionId) : '';
          allocList.appendChild(
            createEl(
              'div',
              { className: 'fefo-alloc-card' },
              createEl(
                'div',
                { className: 'fefo-alloc-card__info' },
                createEl(
                  'div',
                  { className: 'meta-line' },
                  createEl('strong', {}, lotInfo ? lotInfo.enteredName : 'Một món trong tủ'),
                  lotInfo
                    ? createEl('span', { className: lotStateBadgeClass(lotInfo.state) }, lotStateLabel(lotInfo.state))
                    : null,
                  lotInfo ? createBadge(`Hạn ${formatDdMm(lotInfo.expiryDate, todayVn)}`, 'warn', 'clock') : null
                ),
                createEl(
                  'div',
                  { className: 'field-hint tabular' },
                  lotInfo
                    ? `Còn ${formatQtyWithUnit(lotInfo.quantity, unitSymbol(unitTxt))}, cất ở ${lowerFirst(lotInfo.storageLocation)}`
                    : ''
                )
              ),
              createEl(
                'div',
                { className: 'field-group fefo-alloc-card__input' },
                createEl('label', { attrs: { for: `ui09-alloc-${idx}` } }, 'Lượng sẽ dùng'),
                createEl('input', {
                  id: `ui09-alloc-${idx}`,
                  className: 'input',
                  attrs: { type: 'text', inputmode: 'decimal', value: alloc.quantity },
                  on: {
                    input: (e) => {
                      editedAllocations[idx]!.quantity = (e.target as HTMLInputElement).value;
                    }
                  }
                })
              )
            )
          );
        });

        proposalBox.appendChild(allocList);
        proposalBox.appendChild(
          createEl(
            'div',
            { className: 'actions' },
            createEl(
              'button',
              {
                className: 'btn btn--primary',
                attrs: { type: 'button', disabled: busy },
                on: { click: () => void handleConfirmUse() }
              },
              createIcon('check-circle', 'sm'),
              busy ? 'Đang ghi nhận…' : 'Trừ khỏi tủ'
            )
          )
        );
      }

      wrap.appendChild(proposalBox);
    }

    return wrap;
  };

  const renderDiscardTab = (): HTMLElement => {
    const form = createEl('form', {
      className: 'stack-md',
      on: { submit: (e) => void handleDiscardSubmit(e) }
    });
    form.appendChild(
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-disc-lot' } }, 'Chọn món trong tủ'),
          createEl(
            'select',
            {
              id: 'ui09-disc-lot',
              className: 'input',
              on: { change: (e) => { discardLotId = (e.target as HTMLSelectElement).value; } }
            },
            ...lots.map((l) =>
              createEl(
                'option',
                { attrs: { value: l.lotId, selected: discardLotId === l.lotId } },
                `${l.enteredName}, còn ${formatQtyWithUnit(l.quantity, unitSymbol(conversionLabel(l.conversionId)))}, hạn ${formatDdMm(l.expiryDate, todayVn)} (${lowerFirst(lotStateLabel(l.state))})`
              )
            )
          )
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-disc-qty' } }, 'Lượng bỏ'),
          createEl('input', {
            id: 'ui09-disc-qty',
            className: 'input',
            attrs: { type: 'text', inputmode: 'decimal', value: discardQuantity, placeholder: 'Ví dụ: 100' },
            on: { input: (e) => { discardQuantity = (e.target as HTMLInputElement).value; } }
          })
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-disc-reason' } }, 'Vì sao bỏ'),
          createEl(
            'select',
            {
              id: 'ui09-disc-reason',
              className: 'input',
              on: { change: (e) => { discardReason = (e.target as HTMLSelectElement).value as DiscardReasonDto; } }
            },
            createEl('option', { attrs: { value: 'EXPIRED_DISCARD', selected: discardReason === 'EXPIRED_DISCARD' } }, 'Hết hạn'),
            createEl('option', { attrs: { value: 'OTHER_DISCARD', selected: discardReason === 'OTHER_DISCARD' } }, 'Hỏng hoặc lý do khác')
          )
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-disc-note' } }, 'Ghi vài chữ lý do'),
          createEl('input', {
            id: 'ui09-disc-note',
            className: 'input',
            attrs: { type: 'text', value: discardNote, placeholder: 'Ví dụ: Hết hạn sử dụng, có dấu hiệu hỏng' },
            on: { input: (e) => { discardNote = (e.target as HTMLInputElement).value; } }
          })
        )
      )
    );
    form.appendChild(
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          { className: 'btn btn--danger', attrs: { type: 'submit', disabled: busy } },
          createIcon('trash', 'sm'),
          busy ? 'Đang ghi nhận…' : 'Bỏ khỏi tủ'
        )
      )
    );
    return form;
  };

  const renderCorrectionTab = (): HTMLElement => {
    const form = createEl('form', {
      className: 'stack-md',
      on: { submit: (e) => void handleCorrectionSubmit(e) }
    });
    form.appendChild(
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-corr-lot' } }, 'Chọn món trong tủ'),
          createEl(
            'select',
            {
              id: 'ui09-corr-lot',
              className: 'input',
              on: { change: (e) => { corrLotId = (e.target as HTMLSelectElement).value; } }
            },
            ...lots.map((l) =>
              createEl(
                'option',
                { attrs: { value: l.lotId, selected: corrLotId === l.lotId } },
                `${l.enteredName}, đang có ${formatQtyWithUnit(l.quantity, unitSymbol(conversionLabel(l.conversionId)))}`
              )
            )
          )
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-corr-target' } }, 'Số lượng thực có trong tủ'),
          createEl('input', {
            id: 'ui09-corr-target',
            className: 'input',
            attrs: { type: 'text', inputmode: 'decimal', value: corrTargetBalance, placeholder: 'Ví dụ: 250' },
            on: { input: (e) => { corrTargetBalance = (e.target as HTMLInputElement).value; } }
          })
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-corr-note' } }, 'Ghi vài chữ lý do'),
          createEl('input', {
            id: 'ui09-corr-note',
            className: 'input',
            attrs: { type: 'text', value: corrNote, placeholder: 'Ví dụ: đếm lại thấy ít hơn' },
            on: { input: (e) => { corrNote = (e.target as HTMLInputElement).value; } }
          })
        )
      )
    );
    form.appendChild(
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          { className: 'btn btn--primary', attrs: { type: 'submit', disabled: busy } },
          createIcon('check-circle', 'sm'),
          busy ? 'Đang ghi nhận…' : 'Lưu số lượng'
        )
      )
    );
    return form;
  };

  const render = (): void => {
    clearChildren(container);
    const root = createEl('div', { className: 'stack-lg' });

    root.appendChild(
      createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          { className: 'btn btn--sm', attrs: { type: 'button' }, on: { click: () => onBackToInventory() } },
          createIcon('arrow-left', 'sm'),
          'Về tủ lạnh'
        )
      )
    );

    root.appendChild(
      createPageHeader({
        title: 'Dùng, bỏ hoặc sửa số lượng',
        subtitle: 'Chọn việc cần làm rồi nhập lượng thật.',
        scopeLabel
      })
    );

    if (banner) {
      root.appendChild(createBanner(banner.kind, banner.message));
    }

    const tabs = createEl(
      'div',
      { className: 'tabs', attrs: { role: 'tablist', 'aria-label': 'Việc cần làm với đồ trong tủ' } },
      createEl(
        'button',
        {
          className: 'tab-btn',
          attrs: { type: 'button', role: 'tab', 'aria-selected': activeTab === 'USE' ? 'true' : 'false' },
          on: { click: () => { activeTab = 'USE'; render(); } }
        },
        'Dùng'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn',
          attrs: { type: 'button', role: 'tab', 'aria-selected': activeTab === 'DISCARD' ? 'true' : 'false' },
          on: { click: () => { activeTab = 'DISCARD'; render(); } }
        },
        'Bỏ'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn',
          attrs: { type: 'button', role: 'tab', 'aria-selected': activeTab === 'CORRECTION' ? 'true' : 'false' },
          on: { click: () => { activeTab = 'CORRECTION'; render(); } }
        },
        'Sửa số lượng'
      )
    );

    const activeBody =
      activeTab === 'USE'
        ? renderUseTab()
        : activeTab === 'DISCARD'
          ? renderDiscardTab()
          : renderCorrectionTab();

    root.appendChild(
      createCard({
        body: [tabs, activeBody]
      })
    );

    if (lastReceipt) {
      const { receipt, replayed } = lastReceipt;
      root.appendChild(
        createCard({
          title: replayed ? 'Đã ghi từ lần bấm trước' : 'Đã ghi xong',
          headerRight: createBadge('Đã lưu', 'ok', 'check-circle'),
          body: [createEl('p', {}, `Đã cập nhật ${receipt.lines.length} phần đồ trong tủ.`)],
          footer: createEl(
            'div',
            { className: 'actions' },
            createEl(
              'button',
              {
                className: 'btn btn--sm',
                attrs: { type: 'button' },
                on: { click: () => void handleVerifyReceipt(receipt.changeId) }
              },
              createIcon('refresh', 'sm'),
              'Kiểm tra lại'
            ),
            receipt.lines[0]
              ? createEl(
                  'button',
                  {
                    className: 'btn btn--primary btn--sm',
                    attrs: { type: 'button' },
                    on: { click: () => onBackToInventory(receipt.lines[0]!.lotId) }
                  },
                  createIcon('package', 'sm'),
                  'Xem trong tủ lạnh'
                )
              : null
          )
        })
      );
    }

    container.appendChild(root);
  };

  render();
  void loadBaseData();

  return () => {
    disposed = true;
  };
}

// ===========================================================================
// Bảng thao tác cho một món trong tủ (mockup-v4 inventory.html #dung-*, #bo-*, #han-*, #chinh-*, #ls-*;
// clean.html #bo-*). Câu chữ đời thường: "món", "phần", "dùng", "bỏ" (spec 7 quy tắc 8).
// Không bao giờ hiện nguyên lời của máy chủ (có thể chứa chữ kỹ thuật, AC-12): dùng `fridgeErrorText`.
// ===========================================================================

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface FridgeContext {
  readonly api: ApiClient;
  readonly scopeId: string;
  /** Ngày nghiệp vụ hôm nay (YYYY-MM-DD, giờ Việt Nam). */
  readonly today: string;
  /** Tên đơn vị ngắn theo conversionId ("g", "bó"); '' khi chưa biết. */
  readonly unitOf: (conversionId: string) => string;
}

export function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLocaleLowerCase('vi') + text.slice(1) : text;
}

/** "12/12"; khác năm hiện tại thì "12/12/2027". */
export function formatDdMm(date: string, today: string): string {
  const [y, m, d] = date.split('-');
  if (!y || !m || !d) return date;
  return y === today.slice(0, 4) ? `${d}/${m}` : `${d}/${m}/${y}`;
}

/** Ngày (giờ Việt Nam) của một mốc thời gian máy chủ, dạng dd/mm. */
export function instantDdMm(iso: string, today: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  return formatDdMm(new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10), today);
}

/** Câu độ tươi trên dòng: "quá hạn 2 ngày", "hết hạn hôm nay", "hết hạn mai", "còn 4 ngày", "đến 10/02". */
export function fridgeFreshText(today: string, expiryDate: string): string {
  const d = daysUntil(today, expiryDate);
  if (d < 0) return `quá hạn ${-d} ngày`;
  if (d === 0) return 'hết hạn hôm nay';
  if (d === 1) return 'hết hạn mai';
  if (d <= 7) return `còn ${d} ngày`;
  const [y, m] = expiryDate.split('-');
  return y === today.slice(0, 4) ? `đến ${formatDdMm(expiryDate, today)}` : `đến ${m}/${y}`;
}

export function isLotExpired(today: string, lot: Pick<LotViewDto, 'expiryDate'>): boolean {
  return daysUntil(today, lot.expiryDate) < 0;
}

export function lotQtyText(ctx: FridgeContext, lot: Pick<LotViewDto, 'quantity' | 'conversionId'>): string {
  return formatQtyWithUnit(lot.quantity, ctx.unitOf(lot.conversionId));
}

/** Lượng nhập vượt lượng đang có (số thập phân dạng chuỗi, tối đa 12 chữ số lẻ). */
export function exceedsQuantity(requested: string, available: string): boolean {
  return Number(requested) > Number(available) + 1e-9;
}

// ---------------------------------------------------------------------------
// Lời báo lỗi đời thường
// ---------------------------------------------------------------------------

const KNOWN_ERRORS: Readonly<Record<string, string>> = {
  INSUFFICIENT_STOCK: 'Tủ không còn đủ lượng này. Xem lại số đang có rồi làm lại.',
  EXPIRED_LOT: 'Đồ đã quá hạn nên không ghi dùng được, chỉ bỏ được.',
  EXPIRED_CONFIRMATION_REQUIRED: 'Ngày này đã qua. Ghi vài chữ vì sao để lưu.',
  VERSION_CONFLICT: 'Món này vừa thay đổi ở máy khác. Xem lại rồi làm lại.',
  IDEMPOTENCY_MISMATCH: 'Yêu cầu này đã gửi với nội dung khác. Xem lại rồi làm lại.'
};

/** Câu báo lỗi cho các màn Tủ lạnh. Mã đã biết đổi sang câu đời thường; còn lại dùng `fallback`. */
export function fridgeErrorText(error: unknown, fallback: string): string {
  return plainErrorText(error, fallback, {
    codes: KNOWN_ERRORS,
    status: {
      403: 'Bạn không còn quyền sửa tủ của nhóm này.',
      404: 'Món này không còn trong tủ. Đóng bảng để xem danh sách mới.',
      409: KNOWN_ERRORS.VERSION_CONFLICT ?? fallback,
      429: 'Bạn thao tác hơi nhanh. Thử lại sau ít giây.'
    }
  });
}

/** Lỗi lệnh ghi: mất phản hồi thì giữ khoá chống lặp và khoá ô nhập để gửi lại đúng nội dung (BR-03). */
export function fridgeWriteFailure(error: unknown, fallback: string): { readonly message: string; readonly unsure: boolean } {
  if (error instanceof ApiNetworkError) return { message: UNSURE_TEXT, unsure: true };
  return { message: fridgeErrorText(error, fallback), unsure: false };
}

export function lockInputs(root: HTMLElement): void {
  for (const el of Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))) {
    el.disabled = true;
  }
}

// ---------------------------------------------------------------------------
// Lý do bỏ → mã API (spec 6c)
// ---------------------------------------------------------------------------

export type DiscardChoice = 'EXPIRED' | 'SPOILED' | 'OTHER';

export const DISCARD_CHOICE_LABEL: Readonly<Record<DiscardChoice, string>> = {
  EXPIRED: 'Hết hạn',
  SPOILED: 'Hỏng, dập, có mùi',
  OTHER: 'Lý do khác'
};

export type DiscardPayload =
  | { readonly reason: DiscardReasonDto; readonly reasonNote: string }
  | { readonly error: string };

/** Bảng 6c: Hết hạn → EXPIRED_DISCARD "Hết hạn"; Hỏng → OTHER_DISCARD "Hỏng"; Lý do khác → OTHER_DISCARD + lời người dùng. */
export function discardReasonPayload(choice: DiscardChoice, note: string): DiscardPayload {
  const typed = note.trim();
  if (typed.length > 500) return { error: 'Ghi chú tối đa 500 ký tự.' };
  switch (choice) {
    case 'EXPIRED':
      return { reason: 'EXPIRED_DISCARD', reasonNote: typed || 'Hết hạn' };
    case 'SPOILED':
      return { reason: 'OTHER_DISCARD', reasonNote: typed || 'Hỏng' };
    case 'OTHER':
      return typed ? { reason: 'OTHER_DISCARD', reasonNote: typed } : { error: 'Ghi vài chữ lý do bỏ.' };
  }
}

// ---------------------------------------------------------------------------
// Phần dùng chung của các bảng
// ---------------------------------------------------------------------------

type Done = (message: string) => void;

function qtyField(id: string, label: string, input: HTMLInputElement, unit: string, hint?: string): HTMLElement {
  return createEl(
    'div',
    { className: 'field' },
    createEl('label', { className: 'label', attrs: { for: id } }, label),
    createEl('div', { className: 'qty' }, input, createEl('span', { className: 'unit' }, unit)),
    hint ? createEl('p', { className: 'hint' }, hint) : null
  );
}

function sheetSlot(handle: SheetHandle, selector: '.sheet__body' | '.sheet__foot'): HTMLElement {
  return handle.panel.querySelector<HTMLElement>(selector) ?? handle.panel;
}

function fill(slot: HTMLElement, ...nodes: HTMLElement[]): void {
  clearChildren(slot);
  for (const node of nodes) slot.appendChild(node);
}

/** Kiểm lượng nhập: số dương và không quá lượng đang có của món. */
function checkQuantity(ctx: FridgeContext, lot: LotViewDto, quantity: string): string | null {
  const qtyErr = validatePositiveDecimalInput(quantity);
  if (qtyErr) return qtyErr;
  return exceedsQuantity(quantity, lot.quantity) ? `Tủ chỉ còn ${lotQtyText(ctx, lot)}.` : null;
}

// ---------------------------------------------------------------------------
// Dùng: nhập lượng → xem phần sẽ lấy (FEFO, GT-22) → ghi đã dùng
// ---------------------------------------------------------------------------

interface UsePlan {
  readonly allocations: readonly LotAllocationDto[];
  readonly inventoryVersion: number | null;
  readonly lots: readonly LotViewDto[];
  readonly short: boolean;
}

export function openUseSheet(ctx: FridgeContext, lot: LotViewDto, onDone: Done): SheetHandle {
  const unit = ctx.unitOf(lot.conversionId);
  const qty = createTextInput('use-qty', formatQtyWithUnit(lot.quantity), { inputmode: 'decimal' });
  const err = createErrBox();
  let key = generateIdempotencyKey('use');
  let busy = false;
  let plan: UsePlan | null = null;
  // Lần gửi trước mất phản hồi: chỉ được gửi lại đúng phần đã xem, không cho sửa lượng.
  let unsure = false;

  const previewBtn = createButton('Xem phần sẽ lấy', { kind: 'primary', block: true, onClick: () => void preview() });
  const cancelBtn = createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() });
  const askBody = (): HTMLElement[] => [
    qtyField('use-qty', 'Dùng bao nhiêu?', qty, unit, `Tủ còn ${lotQtyText(ctx, lot)}. Để nguyên là dùng hết.`),
    err
  ];

  const handle = openSheet({
    title: `Dùng ${lowerFirst(lot.enteredName)}`,
    body: askBody(),
    foot: [previewBtn, cancelBtn]
  });

  const showAsk = (): void => {
    plan = null;
    showErr(err, null);
    fill(sheetSlot(handle, '.sheet__body'), ...askBody());
    fill(sheetSlot(handle, '.sheet__foot'), previewBtn, cancelBtn);
  };

  const showPlan = (current: UsePlan): void => {
    const rows = current.allocations.map((a) => {
      const info = current.lots.find((l) => l.lotId === a.lotId) ?? lot;
      return createListRow({
        title: info.enteredName,
        meta: `cất ngày ${instantDdMm(info.createdAt, ctx.today)}, hết hạn ${formatDdMm(info.expiryDate, ctx.today)}`,
        value: formatQtyWithUnit(a.quantity, ctx.unitOf(info.conversionId))
      });
    });
    fill(
      sheetSlot(handle, '.sheet__body'),
      createEl('p', { className: 'hint' }, 'App lấy phần hết hạn sớm trước. Xem lại rồi bấm Ghi đã dùng.'),
      ...(rows.length > 0
        ? [createList(rows, 'Phần sẽ lấy')]
        : [createEl('p', { className: 'hint' }, 'Không còn phần nào dùng được. Đồ đã quá hạn thì chỉ bỏ được.')]),
      ...(current.short ? [createEl('p', { className: 'hint' }, 'Tủ không đủ lượng này, app chỉ ghi phần đang có.')] : []),
      err
    );
    const confirmBtn = createButton('Ghi đã dùng', { kind: 'primary', block: true, onClick: () => void confirm() });
    confirmBtn.disabled = rows.length === 0;
    fill(
      sheetSlot(handle, '.sheet__foot'),
      confirmBtn,
      unsure
        ? createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
        : createButton('Sửa lượng', { kind: 'text', block: true, onClick: showAsk })
    );
  };

  const preview = async (): Promise<void> => {
    if (busy) return;
    const quantity = qty.value.trim();
    const qtyErr = checkQuantity(ctx, lot, quantity);
    if (qtyErr) return showErr(err, qtyErr);
    showErr(err, null);
    if (!lot.foodId) {
      // Đồ gõ tên tự do (không có thực phẩm chuẩn): chỉ lấy được từ chính món này.
      plan = {
        allocations: [{ lotId: lot.lotId, expectedLotVersion: lot.version, quantity }],
        inventoryVersion: null,
        lots: [lot],
        short: false
      };
      key = generateIdempotencyKey('use');
      return showPlan(plan);
    }
    busy = true;
    try {
      const res: UseProposalDto = await ctx.api.previewUse(ctx.scopeId, {
        needs: [{ foodId: lot.foodId, quantity, conversionId: lot.conversionId }]
      });
      plan = {
        allocations: res.allocations.map((a) => ({
          lotId: a.lotId,
          expectedLotVersion: a.expectedLotVersion,
          quantity: a.quantity
        })),
        inventoryVersion: res.inventoryVersion,
        lots: res.lots,
        short: res.shortages.length > 0
      };
      key = generateIdempotencyKey('use');
      showPlan(plan);
    } catch (error) {
      showErr(err, fridgeErrorText(error, 'Chưa tính được phần sẽ lấy. Thử lại sau.'));
    } finally {
      busy = false;
    }
  };

  const confirm = async (): Promise<void> => {
    if (busy || !plan) return;
    busy = true;
    try {
      await ctx.api.confirmUse(
        ctx.scopeId,
        { allocations: plan.allocations, expectedInventoryVersion: plan.inventoryVersion, confirmed: true },
        key
      );
      handle.close();
      onDone('Đã ghi phần đã dùng.');
    } catch (error) {
      if (error instanceof ApiHttpError && error.status === 409 && lot.foodId) {
        // Tủ vừa đổi (cùng khoá mà máy chủ chưa ghi): tính lại phần sẽ lấy rồi cho xem lại.
        busy = false;
        unsure = false;
        await preview();
        showErr(err, 'Tủ vừa thay đổi nên app đã tính lại phần sẽ lấy. Xem lại rồi bấm Ghi đã dùng.');
        return;
      }
      const failure = fridgeWriteFailure(error, 'Chưa ghi được phần đã dùng.');
      if (failure.unsure) {
        unsure = true;
        showPlan(plan);
      } else {
        key = generateIdempotencyKey('use');
      }
      showErr(err, failure.message);
    } finally {
      busy = false;
    }
  };

  return handle;
}

// ---------------------------------------------------------------------------
// Bỏ: lượng + lý do theo bảng 6c
// ---------------------------------------------------------------------------

export function openDiscardSheet(ctx: FridgeContext, lot: LotViewDto, onDone: Done): SheetHandle {
  const unit = ctx.unitOf(lot.conversionId);
  const expired = isLotExpired(ctx.today, lot);
  // Máy chủ chỉ nhận lý do Hết hạn cho đồ đã quá hạn, nên đồ còn hạn không có lựa chọn này.
  const choices: DiscardChoice[] = expired ? ['EXPIRED', 'SPOILED', 'OTHER'] : ['SPOILED', 'OTHER'];
  let choice: DiscardChoice = choices[0]!;
  const qty = createTextInput('discard-qty', formatQtyWithUnit(lot.quantity), { inputmode: 'decimal' });
  const note = createTextInput('discard-note', '', { placeholder: 'Chỉ cần khi chọn Lý do khác' });
  const err = createErrBox();
  let key = generateIdempotencyKey('discard');
  let busy = false;
  let sent: { readonly quantity: string; readonly reason: DiscardReasonDto; readonly reasonNote: string } | null = null;

  const reasons = createChoices(
    'discard-reason',
    'Vì sao bỏ?',
    choices.map((c) => ({ value: c, label: DISCARD_CHOICE_LABEL[c] })),
    choice,
    (v) => {
      choice = v as DiscardChoice;
    }
  );
  reasons.querySelector('.choices')?.classList.add('choices--stack');

  const label = (): string => `Bỏ ${formatQtyWithUnit(qty.value.trim() || '0', unit)}`;
  const submitBtn = createButton(label(), { kind: 'danger', block: true, onClick: () => void submit() });
  qty.addEventListener('input', () => {
    submitBtn.textContent = label();
  });

  const submit = async (): Promise<void> => {
    if (busy) return;
    let body = sent;
    if (!body) {
      const quantity = qty.value.trim();
      const qtyErr = checkQuantity(ctx, lot, quantity);
      if (qtyErr) return showErr(err, qtyErr);
      const payload = discardReasonPayload(choice, note.value);
      if ('error' in payload) return showErr(err, payload.error);
      body = { quantity, ...payload };
    }
    busy = true;
    showErr(err, null);
    try {
      await ctx.api.discardLots(
        ctx.scopeId,
        {
          allocations: [{ lotId: lot.lotId, expectedLotVersion: lot.version, quantity: body.quantity }],
          reason: body.reason,
          reasonNote: body.reasonNote,
          confirmed: true
        },
        key
      );
      handle.close();
      onDone(`Đã ghi bỏ ${lowerFirst(lot.enteredName)}.`);
    } catch (error) {
      const failure = fridgeWriteFailure(error, 'Chưa ghi được phần bỏ.');
      if (failure.unsure) {
        // Giữ khoá và nội dung, khoá ô nhập: bấm lại là gửi đúng yêu cầu cũ.
        sent = body;
        lockInputs(sheetSlot(handle, '.sheet__body'));
      } else {
        sent = null;
        key = generateIdempotencyKey('discard');
      }
      showErr(err, failure.message);
    } finally {
      busy = false;
    }
  };

  const handle = openSheet({
    title: `Bỏ ${lowerFirst(lot.enteredName)}`,
    body: [
      qtyField('discard-qty', 'Bỏ bao nhiêu?', qty, unit),
      reasons,
      createEl(
        'div',
        { className: 'field' },
        createEl('label', { className: 'label', attrs: { for: 'discard-note' } }, 'Ghi chú'),
        note
      ),
      err
    ],
    foot: [submitBtn, createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })]
  });
  return handle;
}

// ---------------------------------------------------------------------------
// ⋯ Sửa hạn dùng (I05), Sửa số lượng do nhập sai (I09), Lịch sử dùng và bỏ (I11)
// ---------------------------------------------------------------------------

export function openExpirySheet(ctx: FridgeContext, lot: LotViewDto, onDone: Done): SheetHandle {
  const date = createEl('input', { id: 'expiry-date', className: 'input', attrs: { type: 'date', lang: 'vi' } });
  date.value = lot.expiryDate;
  const note = createTextInput('expiry-note', '', { placeholder: 'Ví dụ: lúc cất ghi nhầm ngày' });
  const err = createErrBox();
  let busy = false;
  let unsure = false;

  const save = async (): Promise<void> => {
    if (busy) return;
    const value = date.value.trim();
    if (!ISO_DAY.test(value)) return showErr(err, 'Chọn ngày hết hạn.');
    const past = value < ctx.today;
    const reason = note.value.trim();
    if (past && !reason) return showErr(err, 'Ngày này đã qua. Ghi vài chữ vì sao để lưu.');
    busy = true;
    showErr(err, null);
    try {
      await ctx.api.editLot(ctx.scopeId, lot.lotId, {
        expectedVersion: lot.version,
        expiryDate: value,
        storageLocation: lot.storageLocation,
        confirmExpired: past,
        reasonNote: past ? reason : null
      });
      handle.close();
      onDone('Đã lưu hạn dùng mới.');
    } catch (error) {
      if (unsure && error instanceof ApiHttpError && error.status === 409) {
        // Lần trước mất phản hồi nhưng có thể đã lưu: xem bản mới, cùng ngày thì coi như xong.
        const saved = await ctx.api.getLot(ctx.scopeId, lot.lotId).catch(() => null);
        if (saved && saved.expiryDate === value) {
          handle.close();
          onDone('Đã lưu hạn dùng mới.');
          return;
        }
      }
      const failure = fridgeWriteFailure(error, 'Chưa lưu được hạn dùng.');
      unsure = failure.unsure;
      if (failure.unsure) lockInputs(sheetSlot(handle, '.sheet__body'));
      showErr(err, failure.message);
    } finally {
      busy = false;
    }
  };

  const handle = openSheet({
    title: 'Sửa hạn dùng',
    body: [
      createEl(
        'div',
        { className: 'field' },
        createEl('label', { className: 'label', attrs: { for: 'expiry-date' } }, 'Hạn dùng mới'),
        date,
        createEl('p', { className: 'hint' }, 'Xem hạn in trên bao bì.')
      ),
      createEl(
        'div',
        { className: 'field' },
        createEl('label', { className: 'label', attrs: { for: 'expiry-note' } }, 'Ghi chú (chỉ cần khi ngày đã qua)'),
        note
      ),
      err
    ],
    foot: [
      createButton('Lưu hạn mới', { kind: 'primary', block: true, onClick: () => void save() }),
      createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
    ]
  });
  return handle;
}

export function openCorrectionSheet(ctx: FridgeContext, lot: LotViewDto, onDone: Done): SheetHandle {
  const unit = ctx.unitOf(lot.conversionId);
  const qty = createTextInput('correct-qty', formatQtyWithUnit(lot.quantity), { inputmode: 'decimal' });
  const note = createTextInput('correct-note', '', { placeholder: 'Ví dụ: gõ nhầm 5 thành 50' });
  const err = createErrBox();
  let key = generateIdempotencyKey('correct');
  let busy = false;

  const save = async (): Promise<void> => {
    if (busy) return;
    const target = qty.value.trim();
    if (validateNonNegativeDecimalInput(target)) return showErr(err, 'Nhập số lượng đúng (0 trở lên).');
    const reason = note.value.trim();
    if (validateReasonNote(reason)) return showErr(err, 'Ghi vài chữ lúc cất đã nhập sai thế nào.');
    busy = true;
    showErr(err, null);
    try {
      await ctx.api.correctLot(
        ctx.scopeId,
        { lotId: lot.lotId, expectedVersion: lot.version, targetBalance: target, reasonNote: reason, confirmed: true },
        key
      );
      handle.close();
      onDone('Đã lưu số lượng đúng.');
    } catch (error) {
      const failure = fridgeWriteFailure(error, 'Chưa lưu được số lượng.');
      if (failure.unsure) lockInputs(sheetSlot(handle, '.sheet__body'));
      else key = generateIdempotencyKey('correct');
      showErr(err, failure.message);
    } finally {
      busy = false;
    }
  };

  const handle = openSheet({
    title: 'Sửa số lượng do nhập sai',
    body: [
      qtyField('correct-qty', 'Số lượng đúng', qty, unit),
      createEl(
        'div',
        { className: 'field' },
        createEl('label', { className: 'label', attrs: { for: 'correct-note' } }, 'Nhập sai thế nào?'),
        note
      ),
      createEl(
        'p',
        { className: 'hint' },
        'Chỉ dùng khi lúc cất gõ sai. Đã ăn hay đã bỏ thì chọn Dùng hoặc Bỏ để thống kê đúng.'
      ),
      err
    ],
    foot: [
      createButton('Lưu số lượng', { kind: 'primary', block: true, onClick: () => void save() }),
      createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
    ]
  });
  return handle;
}

function historyText(ctx: FridgeContext, lot: LotViewDto, change: ChangeReceiptDto): string {
  const line = change.lines.find((l) => l.lotId === lot.lotId) ?? change.lines[0];
  const delta = line?.quantityDelta.trim() ?? '';
  const amount = formatQtyWithUnit(delta.replace(/^[+-]/, ''), ctx.unitOf(lot.conversionId));
  switch (change.type) {
    case 'PURCHASE_IN':
      return `cất vào tủ ${amount}, từ Đi chợ`;
    case 'MANUAL_IN':
      return `thêm vào tủ ${amount}`;
    case 'USE':
      return `dùng ${amount}`;
    case 'EXPIRED_DISCARD':
      return `bỏ ${amount}, hết hạn`;
    case 'OTHER_DISCARD':
      return `bỏ ${amount}`;
    case 'CORRECTION':
      return `sửa số lượng do nhập sai, ${delta.startsWith('-') ? 'bớt' : 'thêm'} ${amount}`;
  }
}

const HISTORY_PAGE_SIZE = 20;

export function openHistorySheet(ctx: FridgeContext, lot: LotViewDto): SheetHandle {
  const content = createEl('div', { className: 'stack-md' }, createEl('p', { className: 'hint', attrs: { role: 'status' } }, 'Đang tải…'));
  const handle = openSheet({
    title: `Lịch sử: ${lowerFirst(lot.enteredName)}`,
    body: [content],
    foot: [createButton('Xong', { kind: 'secondary', block: true, onClick: () => handle.close() })]
  });
  void ctx.api
    .listLotChanges(ctx.scopeId, lot.lotId, { page: 1, pageSize: HISTORY_PAGE_SIZE })
    .then((page) => {
      clearChildren(content);
      if (page.items.length === 0) {
        content.appendChild(createEl('p', { className: 'hint' }, 'Chưa có lần dùng hay bỏ nào.'));
        return;
      }
      content.appendChild(
        createEl(
          'ul',
          { className: 'timeline' },
          ...page.items.map((change) =>
            createEl(
              'li',
              {},
              createEl('b', {}, instantDdMm(change.committedAt, ctx.today)),
              `: ${historyText(ctx, lot, change)}`
            )
          )
        )
      );
      if (page.total > page.items.length) {
        content.appendChild(createEl('p', { className: 'hint' }, `Đang hiện ${page.items.length} lần gần nhất.`));
      }
    })
    .catch((error: unknown) => {
      clearChildren(content);
      content.appendChild(
        createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, fridgeErrorText(error, 'Chưa tải được lịch sử.'))
      );
    });
  return handle;
}
