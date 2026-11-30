import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  type CatalogOptionDto,
  type GenerationReceiptDto,
  type ListSummaryDto,
  type PeriodTypeDto,
  type ShortagePreviewDto,
  type TargetSelectionDto
} from './api-client.js';
import {
  createBadge,
  createCard,
  createEmptyState,
  createPageHeader,
  createSkeletonPlaceholder,
  resolveFoodLabel,
  resolveUnitLabel,
  type SemanticTone
} from './components.js';
import { clearChildren, createBanner, createEl } from './dom-safe.js';
import { createIcon } from './icons.js';

/**
 * UI-12 · Nguyên liệu còn thiếu (UC-09, ST-34, E1–E2, TX-03).
 * - Thẻ metadata mốc đối chiếu kho (inventoryVersion + businessDate) + nút Tính lại.
 * - Bộ chọn đích dạng radio card: Gộp vào danh sách có sẵn (MERGE) vs Tạo danh sách mới (NEW).
 * - Hiển thị bảng đối chiếu Cần / Đã phân bổ / Cần mua và khu vực "Thay đổi nếu xác nhận".
 * - Khi gặp 409 PREVIEW_CHANGED -> nạp lại E1, hiển thị .diff-box chênh lệch, không tự xác nhận lại.
 * - Khi đủ (NO_SHORTAGE) -> thông báo đủ rõ ràng, không tạo danh sách rỗng; giữ nguyên dòng tay & Đã mua.
 */

export interface Ui12Options {
  readonly container: HTMLElement;
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly planId: string;
  readonly onBackToPlan: (planId: string) => void;
  readonly onOpenList: (listId: string) => void;
}

const CHANGE_ACTION_META: Readonly<Record<string, { readonly label: string; readonly tone: SemanticTone }>> = {
  CREATE: { label: 'Thêm mới', tone: 'ok' },
  UPDATE: { label: 'Cập nhật lượng', tone: 'warn' },
  HIDE: { label: 'Ẩn dòng nguồn', tone: 'danger' },
  NO_CHANGE: { label: 'Giữ nguyên', tone: 'muted' }
};

function createClientIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ui12-${crypto.randomUUID()}`;
  }
  return `ui12-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function todayIsoLocal(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function mountUi12Shortage(options: Ui12Options): () => void {
  const { container, api, scopeId, scopeLabel, planId } = options;
  let disposed = false;
  let lists: readonly ListSummaryDto[] = [];
  let foodOptions: readonly CatalogOptionDto[] = [];
  let conversionOptions: readonly CatalogOptionDto[] = [];
  let mode: 'MERGE' | 'NEW' = 'MERGE';
  let selectedListId = '';
  const today = todayIsoLocal();
  let newListName = 'Danh sách từ kế hoạch';
  let newListPeriodType: PeriodTypeDto = 'DAY';
  let newListStartDate = today;
  let newListEndDate = today;

  let preview: ShortagePreviewDto | null = null;
  let previousPreviewOnConflict: ShortagePreviewDto | null = null;
  let conflictMessage: string | null = null;
  let pendingIdempotencyKey: string | null = null;
  let receipt: GenerationReceiptDto | null = null;
  let loading = true;
  let submitting = false;
  let errorMsg: string | null = null;
  let noticeMsg: string | null = null;

  function buildTargetSelection(): TargetSelectionDto | null {
    if (mode === 'MERGE') {
      if (!selectedListId) return null;
      return { mode: 'MERGE', targetListId: selectedListId };
    }
    return {
      mode: 'NEW',
      newList: {
        name: newListName.trim() || 'Danh sách từ kế hoạch',
        periodType: newListPeriodType,
        startDate: newListStartDate,
        endDate: newListPeriodType === 'DAY' ? newListStartDate : newListEndDate
      }
    };
  }

  async function loadListsAndPreview(): Promise<void> {
    loading = true;
    errorMsg = null;
    render();
    try {
      const [page, foodPage, convPage] = await Promise.all([
        api.listShoppingLists(scopeId, { page: 1, pageSize: 50 }),
        api.lookupActiveOptions({ kind: 'FOOD', page: 1, pageSize: 100 }).catch(() => null),
        api.lookupActiveOptions({ kind: 'CONVERSION', page: 1, pageSize: 100 }).catch(() => null)
      ]);
      if (disposed) return;
      lists = page.items;
      if (foodPage) {
        foodOptions = foodPage.items;
      }
      if (convPage) {
        conversionOptions = convPage.items;
      }
      if (lists.length > 0 && !selectedListId) {
        selectedListId = lists[0]!.listId;
        mode = 'MERGE';
      } else if (lists.length === 0) {
        mode = 'NEW';
      }
      await runPreview(false);
    } catch (err) {
      if (disposed) return;
      errorMsg =
        err instanceof ApiHttpError || err instanceof ApiNetworkError
          ? err.message
          : 'Không tải được danh sách đích.';
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  }

  async function runPreview(preserveConflictDiff = false): Promise<void> {
    const target = buildTargetSelection();
    if (!target) {
      errorMsg = 'Chọn danh sách đích hoặc chuyển sang tạo danh sách mới.';
      render();
      return;
    }
    loading = true;
    errorMsg = null;
    receipt = null;
    if (!preserveConflictDiff) {
      previousPreviewOnConflict = null;
      conflictMessage = null;
    }
    render();
    try {
      const result = await api.previewMissingGeneration(scopeId, planId, target);
      if (disposed) return;
      preview = result;
      pendingIdempotencyKey = createClientIdempotencyKey();
    } catch (err) {
      if (disposed) return;
      preview = null;
      pendingIdempotencyKey = null;
      errorMsg =
        err instanceof ApiHttpError || err instanceof ApiNetworkError
          ? err.message
          : 'Không tính được phần nguyên liệu còn thiếu.';
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  }

  async function handleConfirm(): Promise<void> {
    if (!preview || submitting) return;
    submitting = true;
    errorMsg = null;
    noticeMsg = null;
    render();

    const key = pendingIdempotencyKey ?? createClientIdempotencyKey();
    pendingIdempotencyKey = key;

    try {
      const res = await api.confirmMissingGeneration(
        scopeId,
        planId,
        {
          target: preview.target,
          snapshot: preview.snapshot,
          previewFingerprint: preview.previewFingerprint,
          confirmed: true
        },
        key
      );
      if (disposed) return;
      receipt = res;
      previousPreviewOnConflict = null;
      conflictMessage = null;
      noticeMsg =
        res.resultCode === 'NO_SHORTAGE'
          ? 'Kho đã đủ nguyên liệu (NO_SHORTAGE): không tạo danh sách rỗng; đã cập nhật/ẩn các dòng nguồn mở nếu có.'
          : 'Đã cập nhật danh sách mua sắm từ kế hoạch.';
    } catch (err) {
      if (disposed) return;
      if (err instanceof ApiHttpError && err.status === 409 && err.code === 'PREVIEW_CHANGED') {
        previousPreviewOnConflict = preview;
        conflictMessage =
          'Kế hoạch, kho hoặc danh sách đã thay đổi (409 PREVIEW_CHANGED). Bản xem trước mới đã được tải lại — vui lòng đối chiếu chênh lệch trước khi xác nhận lại.';
        await runPreview(true);
        return;
      }
      errorMsg =
        err instanceof ApiHttpError || err instanceof ApiNetworkError
          ? err.message
          : 'Không xác nhận được sinh danh sách thiếu.';
    } finally {
      if (!disposed) {
        submitting = false;
        render();
      }
    }
  }

  function renderConflictDiffBox(): HTMLElement | null {
    if (!conflictMessage) {
      return null;
    }

    const diffNotes: HTMLElement[] = [];
    if (previousPreviewOnConflict && preview) {
      const oldSnap = previousPreviewOnConflict.snapshot;
      const newSnap = preview.snapshot;
      diffNotes.push(
        createEl(
          'p',
          { className: 'tabular' },
          `Mốc cũ: Kế hoạch v${oldSnap.planVersion}, Kho v${oldSnap.inventoryVersion} → Mốc mới: Kế hoạch v${newSnap.planVersion}, Kho v${newSnap.inventoryVersion}.`
        )
      );
      const oldMap = new Map(
        previousPreviewOnConflict.lines.map((l) => [`${l.foodId}|${l.needDate}|${l.standardUnitId}`, l])
      );
      for (const cur of preview.lines) {
        const key = `${cur.foodId}|${cur.needDate}|${cur.standardUnitId}`;
        const prev = oldMap.get(key);
        if (!prev || prev.proposedPurchaseQuantity !== cur.proposedPurchaseQuantity) {
          const foodName = resolveFoodLabel(cur.foodId, foodOptions);
          const unitLabel = resolveUnitLabel(cur.standardUnitId, conversionOptions);
          diffNotes.push(
            createEl(
              'p',
              { className: 'tabular' },
              `${foodName} (${cur.needDate}): Cần mua thay đổi ${prev ? prev.proposedPurchaseQuantity : '0'} → ${cur.proposedPurchaseQuantity} ${unitLabel}.`
            )
          );
        }
      }
    }

    return createEl(
      'div',
      { className: 'diff-box', attrs: { role: 'alert' } },
      createEl(
        'div',
        { className: 'meta-line' },
        createIcon('alert-triangle', 'md'),
        createEl('strong', {}, 'Bản xem trước đã thay đổi (409 PREVIEW_CHANGED)')
      ),
      createEl('p', {}, conflictMessage),
      ...diffNotes
    );
  }

  function render(): void {
    clearChildren(container);

    const header = createPageHeader({
      title: 'Nguyên liệu còn thiếu',
      subtitle: 'Đối chiếu nhu cầu kế hoạch với kho thực tế và kiểm tra tác động trước khi ghi.',
      scopeLabel,
      actions: [
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button', disabled: loading || submitting ? true : undefined },
            on: { click: () => void runPreview(false) }
          },
          createIcon('refresh', 'sm'),
          'Tính lại'
        ),
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button' },
            on: { click: () => options.onBackToPlan(planId) }
          },
          createIcon('arrow-left', 'sm'),
          'Quay lại kế hoạch'
        )
      ]
    });

    // Metadata snapshot card
    const metadataCard = preview
      ? createCard({
          title: 'Mốc đối chiếu kho & kế hoạch',
          subtitle: 'Mọi số lượng bên dưới được tính theo ảnh chụp nhất quán tại mốc này.',
          headerRight: createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button', disabled: loading || submitting ? true : undefined },
              on: { click: () => void runPreview(false) }
            },
            createIcon('refresh', 'sm'),
            'Tính lại'
          ),
          body: createEl(
            'div',
            { className: 'detail-kv' },
            createEl(
              'div',
              { className: 'detail-kv__item' },
              createEl('span', { className: 'detail-kv__label' }, 'Phiên bản kho'),
              createEl('span', { className: 'detail-kv__val tabular' }, `v${preview.snapshot.inventoryVersion}`)
            ),
            createEl(
              'div',
              { className: 'detail-kv__item' },
              createEl('span', { className: 'detail-kv__label' }, 'Phiên bản kế hoạch'),
              createEl('span', { className: 'detail-kv__val tabular' }, `v${preview.snapshot.planVersion}`)
            ),
            createEl(
              'div',
              { className: 'detail-kv__item' },
              createEl('span', { className: 'detail-kv__label' }, 'Ngày đối chiếu'),
              createEl('span', { className: 'detail-kv__val tabular' }, preview.snapshot.businessDate)
            ),
            createEl(
              'div',
              { className: 'detail-kv__item' },
              createEl('span', { className: 'detail-kv__label' }, 'Đích dự kiến'),
              createEl(
                'span',
                { className: 'detail-kv__val' },
                preview.target.mode === 'MERGE' ? 'Gộp vào danh sách có sẵn' : 'Tạo danh sách mới'
              )
            )
          )
        })
      : null;

    // Target radio cards
    const mergeRadio = createEl('input', {
      id: 'ui12-mode-merge',
      attrs: {
        type: 'radio',
        name: 'ui12-mode',
        value: 'MERGE',
        checked: mode === 'MERGE' ? true : undefined,
        disabled: lists.length === 0 ? true : undefined
      },
      on: {
        change: () => {
          mode = 'MERGE';
          render();
        }
      }
    });

    const newRadio = createEl('input', {
      id: 'ui12-mode-new',
      attrs: {
        type: 'radio',
        name: 'ui12-mode',
        value: 'NEW',
        checked: mode === 'NEW' ? true : undefined
      },
      on: {
        change: () => {
          mode = 'NEW';
          render();
        }
      }
    });

    const radioGrid = createEl(
      'div',
      { className: 'radio-card-grid', attrs: { role: 'radiogroup', 'aria-label': 'Chọn đích ghi danh sách thiếu' } },
      createEl(
        'label',
        {
          className:
            mode === 'MERGE'
              ? 'radio-card radio-card--selected'
              : lists.length === 0
                ? 'radio-card radio-card--disabled'
                : 'radio-card',
          attrs: { for: 'ui12-mode-merge' }
        },
        mergeRadio,
        createEl(
          'div',
          { className: 'radio-card__body' },
          createEl('strong', {}, 'Gộp vào danh sách có sẵn'),
          createEl(
            'span',
            { className: 'field-hint' },
            lists.length === 0
              ? 'Chưa có danh sách mua sắm nào trong phạm vi này.'
              : 'Cập nhật dòng nguồn cùng kế hoạch, giữ nguyên dòng thêm tay và dòng đã mua.'
          )
        )
      ),
      createEl(
        'label',
        {
          className: mode === 'NEW' ? 'radio-card radio-card--selected' : 'radio-card',
          attrs: { for: 'ui12-mode-new' }
        },
        newRadio,
        createEl(
          'div',
          { className: 'radio-card__body' },
          createEl('strong', {}, 'Tạo danh sách mới'),
          createEl(
            'span',
            { className: 'field-hint' },
            'Chỉ tạo danh sách mới khi thực sự có nguyên liệu thiếu (không tạo danh sách rỗng).'
          )
        )
      )
    );

    const targetDetailFields = createEl('div', { className: 'fields' });
    if (mode === 'MERGE') {
      targetDetailFields.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui12-target-list' } }, 'Danh sách đích'),
          createEl(
            'select',
            {
              id: 'ui12-target-list',
              className: 'input',
              on: {
                change: (e) => {
                  selectedListId = (e.target as HTMLSelectElement).value;
                }
              }
            },
            ...lists.map((l) =>
              createEl(
                'option',
                { attrs: { value: l.listId, selected: l.listId === selectedListId ? true : undefined } },
                `${l.name} (${l.startDate})`
              )
            )
          )
        )
      );
    } else {
      targetDetailFields.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui12-new-name' } }, 'Tên danh sách mới'),
          createEl('input', {
            id: 'ui12-new-name',
            className: 'input',
            attrs: { type: 'text', value: newListName },
            on: {
              input: (e) => {
                newListName = (e.target as HTMLInputElement).value;
              }
            }
          })
        )
      );
      targetDetailFields.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui12-new-period' } }, 'Kỳ'),
          createEl(
            'select',
            {
              id: 'ui12-new-period',
              className: 'input',
              on: {
                change: (e) => {
                  newListPeriodType = (e.target as HTMLSelectElement).value as PeriodTypeDto;
                  if (newListPeriodType === 'DAY') {
                    newListEndDate = newListStartDate;
                  }
                  render();
                }
              }
            },
            createEl('option', { attrs: { value: 'DAY', selected: newListPeriodType === 'DAY' ? true : undefined } }, 'Ngày'),
            createEl('option', { attrs: { value: 'WEEK', selected: newListPeriodType === 'WEEK' ? true : undefined } }, 'Tuần')
          )
        )
      );
      targetDetailFields.appendChild(
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui12-new-start' } }, 'Ngày bắt đầu'),
          createEl('input', {
            id: 'ui12-new-start',
            className: 'input',
            attrs: { type: 'date', value: newListStartDate },
            on: {
              change: (e) => {
                newListStartDate = (e.target as HTMLInputElement).value;
                if (newListPeriodType === 'DAY') {
                  newListEndDate = newListStartDate;
                }
              }
            }
          })
        )
      );
      if (newListPeriodType === 'WEEK') {
        targetDetailFields.appendChild(
          createEl(
            'div',
            { className: 'field-group' },
            createEl('label', { attrs: { for: 'ui12-new-end' } }, 'Ngày kết thúc'),
            createEl('input', {
              id: 'ui12-new-end',
              className: 'input',
              attrs: { type: 'date', value: newListEndDate },
              on: {
                change: (e) => {
                  newListEndDate = (e.target as HTMLInputElement).value;
                }
              }
            })
          )
        );
      }
    }

    const targetCard = createCard({
      title: 'Chọn đích danh sách mua sắm',
      body: [
        radioGrid,
        targetDetailFields,
        createEl(
          'div',
          { className: 'actions' },
          createEl(
            'button',
            {
              className: 'btn',
              attrs: { type: 'button', disabled: loading || submitting ? true : undefined },
              on: { click: () => void runPreview(false) }
            },
            createIcon('refresh', 'sm'),
            'Áp dụng đích & Tính lại'
          )
        )
      ]
    });

    // Main preview content
    const previewNodes: (HTMLElement | null)[] = [];
    if (loading) {
      previewNodes.push(
        createCard({
          body: createSkeletonPlaceholder('Đang đối chiếu kho và tính toán phần nguyên liệu còn thiếu…', 4)
        })
      );
    } else if (preview) {
      // Comparison table card
      const lineBody = createEl('tbody');
      for (const l of preview.lines) {
        const foodName = resolveFoodLabel(l.foodId, foodOptions);
        const unitLabel = resolveUnitLabel(l.standardUnitId, conversionOptions);
        lineBody.appendChild(
          createEl(
            'tr',
            {},
            createEl('td', { dataset: { label: 'Thực phẩm' } }, createEl('strong', {}, foodName)),
            createEl('td', { className: 'tabular', dataset: { label: 'Ngày cần' } }, l.needDate),
            createEl('td', { dataset: { label: 'Đơn vị' } }, unitLabel),
            createEl('td', { className: 'tabular', dataset: { label: 'Cần' } }, l.requiredQuantity),
            createEl('td', { className: 'tabular', dataset: { label: 'Đã phân bổ' } }, l.allocatedQuantity),
            createEl('td', { className: 'tabular', dataset: { label: 'Cần mua' } }, createEl('strong', {}, l.proposedPurchaseQuantity))
          )
        );
      }

      previewNodes.push(
        createCard({
          title: 'Bảng đối chiếu nguyên liệu',
          subtitle: 'So sánh lượng cần theo kế hoạch, lượng đã phân bổ từ kho còn hạn và phần cần mua.',
          body:
            preview.lines.length === 0
              ? createEmptyState({
                  icon: 'check-circle',
                  title: 'Không phát sinh dòng cần mua',
                  description: 'Kho hiện tại đã đủ nguyên liệu cho các món trong kế hoạch.'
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
                      createEl('th', { attrs: { scope: 'col' } }, 'Thực phẩm'),
                      createEl('th', { attrs: { scope: 'col' } }, 'Ngày cần'),
                      createEl('th', { attrs: { scope: 'col' } }, 'Đơn vị'),
                      createEl('th', { attrs: { scope: 'col' } }, 'Cần'),
                      createEl('th', { attrs: { scope: 'col' } }, 'Đã phân bổ'),
                      createEl('th', { attrs: { scope: 'col' } }, 'Cần mua')
                    )
                  ),
                  lineBody
                )
        })
      );

      // Changes if confirmed card
      const hasHideOnly =
        preview.changes.length > 0 && preview.changes.every((c) => c.action === 'HIDE');
      const isNoShortage = preview.changes.length === 0;

      let changesBody: HTMLElement;
      if (isNoShortage) {
        changesBody = createEmptyState({
          icon: 'check-circle',
          title: 'Kho đã đủ nguyên liệu (NO_SHORTAGE)',
          description:
            'Không có dòng cần thêm, cập nhật hoặc ẩn. Xác nhận sẽ không tạo danh sách mua sắm rỗng.'
        });
      } else {
        const changeBody = createEl('tbody');
        for (const c of preview.changes) {
          const meta = CHANGE_ACTION_META[c.action] ?? { label: c.action, tone: 'muted' as SemanticTone };
          const foodName = resolveFoodLabel(c.foodId, foodOptions);
          const unitLabel = resolveUnitLabel(c.standardUnitId, conversionOptions);
          changeBody.appendChild(
            createEl(
              'tr',
              {},
              createEl('td', { dataset: { label: 'Tác động' } }, createBadge(meta.label, meta.tone)),
              createEl('td', { dataset: { label: 'Thực phẩm' } }, createEl('strong', {}, foodName)),
              createEl('td', { className: 'tabular', dataset: { label: 'Ngày cần' } }, c.needDate),
              createEl('td', { dataset: { label: 'Đơn vị' } }, unitLabel),
              createEl('td', { className: 'tabular', dataset: { label: 'Trước' } }, c.before ?? '—'),
              createEl('td', { className: 'tabular', dataset: { label: 'Sau' } }, c.after ?? 'Ẩn')
            )
          );
        }
        changesBody = createEl(
          'div',
          { className: 'stack-md' },
          createEl(
            'table',
            { className: 'data-table' },
            createEl(
              'thead',
              {},
              createEl(
                'tr',
                {},
                createEl('th', { attrs: { scope: 'col' } }, 'Tác động'),
                createEl('th', { attrs: { scope: 'col' } }, 'Thực phẩm'),
                createEl('th', { attrs: { scope: 'col' } }, 'Ngày cần'),
                createEl('th', { attrs: { scope: 'col' } }, 'Đơn vị'),
                createEl('th', { attrs: { scope: 'col' } }, 'Trước'),
                createEl('th', { attrs: { scope: 'col' } }, 'Sau')
              )
            ),
            changeBody
          ),
          createEl(
            'p',
            { className: 'note' },
            'Giữ nguyên các dòng thêm tay và các dòng Đã mua. Chỉ đồng bộ các dòng nguồn còn mở của kế hoạch này.'
          )
        );
      }

      const warningNodes = preview.warnings.map((w) => createBanner('warn', w));
      const confirmLabel = hasHideOnly
        ? 'Xác nhận ẩn dòng nguồn'
        : isNoShortage
          ? 'Xác nhận (Kho đã đủ)'
          : 'Xác nhận cập nhật danh sách';

      const confirmFooter = createEl(
        'div',
        { className: 'actions' },
        createEl(
          'button',
          {
            className: 'btn btn--primary',
            attrs: { type: 'button', disabled: submitting ? true : undefined },
            on: { click: () => void handleConfirm() }
          },
          createIcon('check-circle', 'sm'),
          submitting ? 'Đang xác nhận…' : confirmLabel
        ),
        receipt?.listId
          ? createEl(
              'button',
              {
                className: 'btn btn--culinary',
                attrs: { type: 'button' },
                on: { click: () => options.onOpenList(receipt!.listId!) }
              },
              createIcon('shopping-bag', 'sm'),
              'Mở danh sách đã cập nhật'
            )
          : null
      );

      previewNodes.push(
        createCard({
          title: 'Thay đổi nếu xác nhận',
          subtitle: 'Kiểm tra kỹ các dòng sẽ thêm mới, cập nhật hoặc ẩn trước khi ghi vào danh sách.',
          body: [changesBody, ...warningNodes],
          footer: confirmFooter
        })
      );
    }

    container.appendChild(
      createEl(
        'section',
        { className: 'stack-lg' },
        header,
        noticeMsg ? createBanner('success', noticeMsg) : null,
        errorMsg ? createBanner('error', errorMsg) : null,
        renderConflictDiffBox(),
        metadataCard,
        targetCard,
        ...previewNodes
      )
    );
  }

  void loadListsAndPreview();

  return () => {
    disposed = true;
  };
}
