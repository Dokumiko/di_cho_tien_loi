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
  type LotViewDto,
  type UseProposalDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  findConversionIdForStandardUnit,
  resolveFoodLabel,
  resolveUnitLabel
} from './components.js';
import {
  clearChildren,
  createBanner,
  createEl
} from './dom-safe.js';
import { createIcon } from './icons.js';
import { validatePositiveDecimalInput } from './ui-05-lists.js';
import { lotStateBadgeClass, lotStateLabel } from './ui-08-inventory.js';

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
        api.lookupActiveOptions({ kind: 'CONVERSION', pageSize: 100 }),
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
        banner = { kind: 'error', message: error.message };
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
        banner = { kind: 'error', message: error.message };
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
        banner = { kind: 'error', message: `Lô ${a.lotId.slice(0, 6)}: ${err}` };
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
          ? 'Đã phát lại chứng từ sử dụng (không trừ lặp kho).'
          : 'Đã ghi nhận sử dụng nguyên liệu theo FEFO.'
      };
      await loadBaseData();
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiNetworkError) {
        banner = {
          kind: 'warn',
          message: 'Mất phản hồi mạng khi ghi sử dụng. Nhấn xác nhận lại để gửi cùng khóa chống lặp.'
        };
      } else if (error instanceof ApiHttpError) {
        if (error.status === 409) {
          banner = {
            kind: 'error',
            message: `${error.message} Đang tải lại đề xuất FEFO mới nhất.`
          };
          busy = false;
          await handlePreviewUse(undefined, true);
          return;
        }
        banner = { kind: 'error', message: error.message };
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
      banner = { kind: 'error', message: qtyErr ?? noteErr ?? 'Vui lòng chọn lô cần loại bỏ.' };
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
          ? 'Đã phát lại chứng từ loại bỏ (không ghi lặp).'
          : 'Đã ghi nhận loại bỏ nguyên liệu.'
      };
      await loadBaseData();
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiNetworkError) {
        banner = {
          kind: 'warn',
          message: 'Mất phản hồi mạng. Nhấn xác nhận lại để gửi cùng yêu cầu loại bỏ.'
        };
      } else if (error instanceof ApiHttpError) {
        banner = { kind: 'error', message: error.message };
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
      banner = { kind: 'error', message: balErr ?? noteErr ?? 'Vui lòng chọn lô cần điều chỉnh.' };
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
          ? 'Đã phát lại chứng từ điều chỉnh (không ghi lặp).'
          : 'Đã ghi nhận điều chỉnh đối soát.'
      };
      await loadBaseData();
    } catch (error) {
      if (disposed) {
        return;
      }
      if (error instanceof ApiNetworkError) {
        banner = {
          kind: 'warn',
          message: 'Mất phản hồi mạng. Nhấn xác nhận lại để gửi cùng yêu cầu điều chỉnh.'
        };
      } else if (error instanceof ApiHttpError) {
        banner = { kind: 'error', message: error.message };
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
        banner = { kind: 'info', message: `Đã đối soát chứng từ ${verified.changeId} từ máy chủ (I10).` };
        render();
      }
    } catch (error) {
      if (!disposed && (error instanceof ApiHttpError || error instanceof ApiNetworkError)) {
        banner = { kind: 'error', message: error.message };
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
        'Đề xuất FEFO chỉ đọc, chưa trừ kho cho đến khi Xác nhận. Lô hết hạn không bao giờ được phân bổ để sử dụng.'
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
            createEl('label', { attrs: { for: foodSelectId } }, `Thực phẩm cần dùng${useNeeds.length > 1 ? ` #${idx + 1}` : ''}`),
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
                    attrs: { type: 'button', 'aria-label': `Gỡ dòng nguyên liệu ${idx + 1}` },
                    on: {
                      click: () => {
                        useNeeds = useNeeds.filter((_, i) => i !== idx);
                        invalidateUseProposal();
                        render();
                      }
                    }
                  },
                  createIcon('trash', 'sm'),
                  'Gỡ'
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
          '+ Thêm nguyên liệu'
        ),
        createEl(
          'button',
          { className: 'btn btn--primary', attrs: { type: 'submit', disabled: busy } },
          createIcon('search', 'sm'),
          busy ? 'Đang tính FEFO…' : 'Xem đề xuất FEFO (I06)'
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
          createEl('h3', {}, 'Phân bổ đề xuất theo FEFO'),
          createBadge(`Kho v${proposal.inventoryVersion} · ${proposal.businessDate}`, 'info')
        )
      );

      if (proposal.shortages.length > 0) {
        const msg = proposal.shortages
          .map(
            (s) =>
              `${resolveFoodLabel(s.foodId, foods)}: thiếu ${s.quantity} ${resolveUnitLabel(s.unitId, conversions)}`
          )
          .join('; ');
        proposalBox.appendChild(createBanner('warn', `Kho không đủ toàn bộ nhu cầu: ${msg}.`));
      }

      if (editedAllocations.length === 0) {
        proposalBox.appendChild(
          createEmptyState({
            icon: 'package',
            title: 'Không có lô còn hạn khả dụng',
            description: 'Hiện không có lô còn hạn nào phù hợp để phân bổ theo FEFO.'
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
                  createEl('strong', {}, lotInfo ? lotInfo.enteredName : `Lô ${alloc.lotId.slice(0, 8)}`),
                  lotInfo
                    ? createEl('span', { className: lotStateBadgeClass(lotInfo.state) }, lotStateLabel(lotInfo.state))
                    : null,
                  lotInfo ? createBadge(`Hạn: ${lotInfo.expiryDate}`, 'warn', 'clock') : null
                ),
                createEl(
                  'div',
                  { className: 'field-hint tabular' },
                  lotInfo
                    ? `Tồn hiện tại: ${lotInfo.quantity} ${unitTxt} · Vị trí: ${lotInfo.storageLocation} · v${lotInfo.version}`
                    : `Mã lô: ${alloc.lotId}`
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
              busy ? 'Đang ghi nhận…' : 'Xác nhận sử dụng (I07)'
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
          createEl('label', { attrs: { for: 'ui09-disc-lot' } }, 'Chọn lô'),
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
                `${l.enteredName} · còn ${l.quantity} · hạn ${l.expiryDate} (${lotStateLabel(l.state)})`
              )
            )
          )
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-disc-qty' } }, 'Lượng loại bỏ'),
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
          createEl('label', { attrs: { for: 'ui09-disc-reason' } }, 'Phân loại nguyên nhân'),
          createEl(
            'select',
            {
              id: 'ui09-disc-reason',
              className: 'input',
              on: { change: (e) => { discardReason = (e.target as HTMLSelectElement).value as DiscardReasonDto; } }
            },
            createEl('option', { attrs: { value: 'EXPIRED_DISCARD', selected: discardReason === 'EXPIRED_DISCARD' } }, 'Bỏ do hết hạn (EXPIRED_DISCARD)'),
            createEl('option', { attrs: { value: 'OTHER_DISCARD', selected: discardReason === 'OTHER_DISCARD' } }, 'Hư hỏng / nguyên nhân khác (OTHER_DISCARD)')
          )
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-disc-note' } }, 'Ghi chú nguyên nhân (bắt buộc)'),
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
          busy ? 'Đang ghi nhận…' : 'Xác nhận loại bỏ (I08)'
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
          createEl('label', { attrs: { for: 'ui09-corr-lot' } }, 'Chọn lô'),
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
                `${l.enteredName} · hiện có ${l.quantity} · v${l.version}`
              )
            )
          )
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui09-corr-target' } }, 'Số dư mục tiêu sau kiểm kê (>= 0)'),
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
          createEl('label', { attrs: { for: 'ui09-corr-note' } }, 'Lý do điều chỉnh (bắt buộc)'),
          createEl('input', {
            id: 'ui09-corr-note',
            className: 'input',
            attrs: { type: 'text', value: corrNote, placeholder: 'Ví dụ: Kiểm kê thực tế lệch 50 g' },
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
          busy ? 'Đang ghi nhận…' : 'Xác nhận điều chỉnh (I09)'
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
          'Quay lại Kho thực phẩm'
        )
      )
    );

    root.appendChild(
      createPageHeader({
        title: 'Ghi biến động kho',
        subtitle: 'Chọn đúng loại biến động và xác nhận lượng thực tế; chỉ hiển thị chứng từ sau khi máy chủ xác nhận.',
        scopeLabel
      })
    );

    if (banner) {
      root.appendChild(createBanner(banner.kind, banner.message));
    }

    const tabs = createEl(
      'div',
      { className: 'tabs', attrs: { role: 'tablist', 'aria-label': 'Loại biến động kho' } },
      createEl(
        'button',
        {
          className: 'tab-btn',
          attrs: { type: 'button', role: 'tab', 'aria-selected': activeTab === 'USE' ? 'true' : 'false' },
          on: { click: () => { activeTab = 'USE'; render(); } }
        },
        'Sử dụng (FEFO)'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn',
          attrs: { type: 'button', role: 'tab', 'aria-selected': activeTab === 'DISCARD' ? 'true' : 'false' },
          on: { click: () => { activeTab = 'DISCARD'; render(); } }
        },
        'Loại bỏ'
      ),
      createEl(
        'button',
        {
          className: 'tab-btn',
          attrs: { type: 'button', role: 'tab', 'aria-selected': activeTab === 'CORRECTION' ? 'true' : 'false' },
          on: { click: () => { activeTab = 'CORRECTION'; render(); } }
        },
        'Điều chỉnh đối soát'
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
      const linesList = createEl('ul', { className: 'timeline' });
      for (const line of receipt.lines) {
        linesList.appendChild(
          createEl(
            'li',
            { className: 'timeline__item' },
            createEl('span', { className: 'mono' }, `Lô ${line.lotId}`),
            createEl('span', { className: 'tabular' }, `Biến động ${line.quantityDelta} (v${line.lotVersionAfter})`)
          )
        );
      }

      root.appendChild(
        createCard({
          title: 'Chứng từ biến động gần nhất',
          headerRight: createBadge(
            replayed ? 'Phát lại an toàn (200)' : 'Đã ghi nhận (201)',
            'ok',
            'check-circle'
          ),
          body: [
            createEl(
              'div',
              { className: 'detail-kv' },
              createEl(
                'div',
                { className: 'detail-kv__item' },
                createEl('span', { className: 'detail-kv__label' }, 'Mã chứng từ'),
                createEl('span', { className: 'detail-kv__val mono' }, receipt.changeId)
              ),
              createEl(
                'div',
                { className: 'detail-kv__item' },
                createEl('span', { className: 'detail-kv__label' }, 'Loại biến động'),
                createEl('span', { className: 'detail-kv__val' }, receipt.type)
              ),
              createEl(
                'div',
                { className: 'detail-kv__item' },
                createEl('span', { className: 'detail-kv__label' }, 'Thời điểm ghi nhận'),
                createEl('span', { className: 'detail-kv__val tabular' }, receipt.committedAt)
              )
            ),
            linesList
          ],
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
              'Đối soát chứng từ (I10)'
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
                  'Mở lô trong kho'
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
