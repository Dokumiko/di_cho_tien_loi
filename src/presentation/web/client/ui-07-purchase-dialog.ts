/**
 * UI-07 · Cất vào tủ (UC-06: S11; mockup-v4 stow.html) — một màn thay cho hộp thoại xác nhận mua cũ.
 * - Mỗi món đã tích một dòng: lượng thực mua, hạn dùng, chỗ cất (điền sẵn theo danh mục); chạm dòng để sửa.
 * - Ô "Tôi đã kiểm tra hạn dùng trên bao bì" bắt buộc trước khi xác nhận (GT-05, ST-14).
 * - Gửi S11 lần lượt từng món, mỗi món một Idempotency-Key cố định suốt phiên (BR-03): mất phản hồi thì
 *   gửi lại đúng nội dung cũ; 409 VERSION_CONFLICT thì tải lại danh sách rồi gửi lại món đó.
 * - Món lỗi vẫn Chưa mua, giữ dấu tích và được báo tên; mua thiếu thì phần còn lại vẫn Chưa mua (GT-04).
 */

import {
  ApiClient,
  ApiHttpError,
  ApiNetworkError,
  generateIdempotencyKey,
  type CatalogOptionDto,
  type ChangeReceiptDto,
  type IdempotentResponseDto,
  type PurchaseCommandDto,
  type ShoppingListViewDto
} from './api-client.js';
import { UNSURE_TEXT, formatQtyWithUnit } from './components.js';
import { clearChildren, createEl } from './dom-safe.js';
import { addDays } from './home-today.js';
import { createButton, createList, createListRow, openSheet } from './ui-kit.js';
import { createUnitField } from './unit-field.js';
import {
  createChoices,
  createErrBox,
  createField,
  createTextInput,
  errorText,
  formatQtyFor,
  formatShortDate,
  showErr,
  unitFor,
  validatePositiveDecimalInput
} from './ui-05-lists.js';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface PurchaseDraftInput {
  readonly actualQuantity: string;
  readonly conversionId: string;
  readonly expiryDate: string;
  readonly storageLocation: string;
  readonly confirmExcess: boolean;
}

export function validatePurchaseDraft(
  draft: PurchaseDraftInput
): { readonly valid: boolean; readonly fieldErrors: Record<string, string> } {
  const fieldErrors: Record<string, string> = {};
  const qtyErr = validatePositiveDecimalInput(draft.actualQuantity);
  if (qtyErr) {
    fieldErrors.actualQuantity = qtyErr;
  }
  if (!draft.conversionId) {
    fieldErrors.conversionId = 'Vui lòng chọn đơn vị quy đổi.';
  }
  if (!ISO_DATE_REGEX.test(draft.expiryDate.trim())) {
    fieldErrors.expiryDate = 'Vui lòng nhập hạn sử dụng (YYYY-MM-DD).';
  }
  const loc = draft.storageLocation.trim();
  if (!loc || loc.length > 200) {
    fieldErrors.storageLocation = 'Vui lòng nhập vị trí lưu trữ (1–200 ký tự).';
  }
  return { valid: Object.keys(fieldErrors).length === 0, fieldErrors };
}

export type PurchaseAttemptOutcome =
  | { readonly kind: 'SUCCESS'; readonly result: IdempotentResponseDto<ChangeReceiptDto> }
  | { readonly kind: 'AMBIGUOUS_NETWORK'; readonly message: string; readonly key: string }
  | { readonly kind: 'HTTP_ERROR'; readonly error: ApiHttpError; readonly key: string };

/**
 * Pure, testable controller that manages Idempotency-Key + locked payload across retries (E2E-01 / UF-01).
 */
export class PurchaseSubmissionController {
  private activeKey: string | null = null;
  private lockedPayload: PurchaseCommandDto | null = null;
  private ambiguousPending = false;

  constructor(
    private readonly api: Pick<ApiClient, 'confirmPurchase'>,
    private readonly keyFactory: () => string = () => generateIdempotencyKey('purchase')
  ) {}

  get currentKey(): string | null {
    return this.activeKey;
  }

  get hasAmbiguousPending(): boolean {
    return this.ambiguousPending;
  }

  get currentLockedPayload(): PurchaseCommandDto | null {
    return this.lockedPayload;
  }

  /**
   * Nạp lại một yêu cầu mất phản hồi đã lưu trên máy (BR-03): lần gửi sau dùng đúng khoá và nội dung cũ,
   * nên nếu máy chủ đã nhập kho thì chỉ phát lại, không tạo lô thứ hai.
   */
  static restore(
    api: Pick<ApiClient, 'confirmPurchase'>,
    key: string,
    payload: PurchaseCommandDto
  ): PurchaseSubmissionController {
    const controller = new PurchaseSubmissionController(api);
    controller.activeKey = key;
    controller.lockedPayload = payload;
    controller.ambiguousPending = true;
    return controller;
  }

  /**
   * Starts a fresh attempt (new key) ONLY when explicitly requested after validation failure,
   * never automatically during an ambiguous network retry or 409 mismatch.
   */
  resetAttempt(): void {
    this.activeKey = null;
    this.lockedPayload = null;
    this.ambiguousPending = false;
  }

  /**
   * Chốt khoá và nội dung sẽ gửi cho lệnh này (không gửi gì), để người gọi lưu lại TRƯỚC khi gửi (BR-03):
   * tải lại trang giữa lúc đang gửi vẫn còn khoá để gửi lại.
   */
  prepare(command: PurchaseCommandDto): { readonly key: string; readonly payload: PurchaseCommandDto } {
    if (!this.activeKey) {
      this.activeKey = this.keyFactory();
      this.lockedPayload = command;
    } else if (!this.ambiguousPending) {
      // Explicit retry with updated payload (e.g., after adding confirmExcess=true on 422):
      // Server never recorded the failed 422 key, so reusing or updating payload is safe;
      // keep lockedPayload synchronized with what we send.
      this.lockedPayload = command;
    }
    return { key: this.activeKey, payload: this.ambiguousPending && this.lockedPayload ? this.lockedPayload : command };
  }

  async submit(
    scopeId: string,
    listId: string,
    command: PurchaseCommandDto
  ): Promise<PurchaseAttemptOutcome> {
    const { key: keyToSend, payload: payloadToSend } = this.prepare(command);

    try {
      const result = await this.api.confirmPurchase(scopeId, listId, payloadToSend, keyToSend);
      this.ambiguousPending = false;
      return { kind: 'SUCCESS', result };
    } catch (error) {
      if (error instanceof ApiNetworkError) {
        this.ambiguousPending = true;
        this.lockedPayload = payloadToSend;
        return {
          kind: 'AMBIGUOUS_NETWORK',
          message: UNSURE_TEXT,
          key: keyToSend
        };
      }
      if (error instanceof ApiHttpError) {
        this.ambiguousPending = false;
        return { kind: 'HTTP_ERROR', error, key: keyToSend };
      }
      throw error;
    }
  }
}


// ---------------------------------------------------------------------------
// Gợi ý hạn dùng và chỗ cất theo danh mục (API chưa có hạn gợi ý trước khi mua)
// ---------------------------------------------------------------------------

const CHECK_LABEL = 'Tôi đã kiểm tra hạn dùng và chỗ cất';

export const STOW_LOCATIONS = ['Ngăn mát', 'Ngăn đá', 'Tủ bếp'] as const;

export interface StowDefaults {
  /** '' khi danh mục không có gợi ý: người dùng phải tự chọn hạn. */
  readonly expiryDate: string;
  readonly location: string;
  readonly hint: string | null;
}

const STOW_RULES: ReadonlyArray<{
  readonly words: readonly string[];
  readonly days: number;
  readonly location: string;
  readonly hint: string;
}> = [
  { words: ['đông lạnh'], days: 30, location: 'Ngăn đá', hint: 'Đồ đông lạnh để ngăn đá khoảng 1 tháng.' },
  { words: ['khô', 'gia vị', 'gạo'], days: 180, location: 'Tủ bếp', hint: 'Đồ khô, gia vị: xem hạn in trên bao bì.' },
  { words: ['thịt', 'cá', 'hải sản', 'tôm'], days: 2, location: 'Ngăn mát', hint: 'Thịt, cá tươi để ngăn mát 1–2 ngày, ngăn đá lâu hơn.' },
  { words: ['trứng', 'sữa'], days: 7, location: 'Ngăn mát', hint: 'Trứng, sữa để ngăn mát khoảng 1 tuần.' },
  { words: ['rau', 'củ', 'quả', 'trái'], days: 4, location: 'Ngăn mát', hint: 'Rau củ để ngăn mát được vài ngày.' }
];

export function suggestStowDefaults(categoryLabel: string, today: string): StowDefaults {
  // So theo từng từ (không theo chuỗi con): "Các loại bánh" không bị hiểu là "cá".
  const words = ` ${categoryLabel.normalize('NFC').toLocaleLowerCase('vi').split(/[^\p{L}]+/u).filter(Boolean).join(' ')} `;
  const rule = STOW_RULES.find((r) => r.words.some((w) => words.includes(` ${w} `)));
  return rule
    ? { expiryDate: addDays(today, rule.days), location: rule.location, hint: rule.hint }
    : { expiryDate: '', location: 'Ngăn mát', hint: null };
}

// ---------------------------------------------------------------------------
// Gửi lần lượt từng món
// ---------------------------------------------------------------------------

export interface StowLine {
  readonly itemId: string;
  readonly name: string;
  readonly actualQuantity: string;
  readonly conversionId: string;
  readonly expiryDate: string;
  readonly storageLocation: string;
}

export interface StowBatchResult {
  readonly stowed: readonly string[];
  readonly failed: readonly { readonly itemId: string; readonly name: string; readonly message: string }[];
  /** Danh sách mới nhất đã biết (sau mỗi món thành công). */
  readonly list: ShoppingListViewDto;
}

type StowApi = Pick<ApiClient, 'confirmPurchase' | 'getShoppingList' | 'createUnit' | 'deleteUnit'>;

const MAX_ATTEMPTS_PER_ITEM = 3;

/** Lưu khoá chống lặp ra ngoài (localStorage) quanh mỗi lần gửi (BR-03). */
export interface StowPendingHooks {
  /** Trước khi gửi: lưu khoá và nội dung sắp gửi. */
  beforeSubmit(itemId: string, key: string, payload: PurchaseCommandDto): void;
  /** Máy chủ đã trả lời (thành công hoặc lỗi HTTP): xoá bản lưu. */
  settled(itemId: string): void;
}

/**
 * Gửi S11 cho từng món theo thứ tự. `controllers` giữ khoá chống lặp của từng món qua các lần bấm
 * Xác nhận (người gọi giữ map này suốt phiên); món thành công thì bỏ khỏi map.
 */
export async function runStowBatch(
  api: StowApi,
  scopeId: string,
  list: ShoppingListViewDto,
  lines: readonly StowLine[],
  controllers: Map<string, PurchaseSubmissionController>,
  pending?: StowPendingHooks
): Promise<StowBatchResult> {
  let current = list;
  const stowed: string[] = [];
  const failed: { itemId: string; name: string; message: string }[] = [];

  for (const [index, line] of lines.entries()) {
    const controller = controllers.get(line.itemId) ?? new PurchaseSubmissionController(api);
    controllers.set(line.itemId, controller);
    let outcome: PurchaseAttemptOutcome | null = null;
    let forceExcess = false;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_ITEM; attempt += 1) {
      const item = current.items.find((i) => i.itemId === line.itemId);
      if (!item) break;
      const sameUnit = line.conversionId === item.conversionId;
      const command: PurchaseCommandDto = {
        expectedListVersion: current.version,
        itemId: item.itemId,
        expectedItemVersion: item.version,
        actualQuantity: line.actualQuantity,
        conversionId: line.conversionId,
        expiryDate: line.expiryDate,
        storageLocation: line.storageLocation,
        confirmExcess: forceExcess || (sameUnit && Number(line.actualQuantity) > Number(item.quantity)),
        confirmed: true
      };
      const sending = controller.prepare(command);
      pending?.beforeSubmit(line.itemId, sending.key, sending.payload);
      outcome = await controller.submit(scopeId, current.listId, command);
      // Mất phản hồi: giữ bản lưu để gửi lại đúng khoá. Thành công hoặc lỗi HTTP rõ ràng: máy chủ đã trả lời, xoá.
      if (outcome.kind !== 'AMBIGUOUS_NETWORK') pending?.settled(line.itemId);
      if (outcome.kind !== 'HTTP_ERROR' || attempt === MAX_ATTEMPTS_PER_ITEM) break;
      if (outcome.error.code === 'VERSION_CONFLICT') {
        // Người nhà vừa sửa danh sách: khoá chưa được ghi nhận nên gửi lại cùng khoá với phiên bản mới.
        try {
          current = await api.getShoppingList(scopeId, current.listId);
        } catch {
          break;
        }
        continue;
      }
      if (outcome.error.code === 'EXCESS_CONFIRMATION_REQUIRED' && !forceExcess) {
        // Lượng thực mua do người dùng tự nhập: coi đó là xác nhận mua vượt.
        forceExcess = true;
        continue;
      }
      break;
    }

    if (outcome?.kind === 'SUCCESS') {
      stowed.push(line.itemId);
      controllers.delete(line.itemId);
      try {
        current = await api.getShoppingList(scopeId, current.listId);
      } catch {
        // Không biết phiên bản mới: dừng, các món chưa gửi vẫn giữ dấu tích để gửi lại.
        for (const rest of lines.slice(index + 1)) {
          failed.push({ itemId: rest.itemId, name: rest.name, message: 'Chưa gửi được do mất kết nối.' });
        }
        break;
      }
    } else {
      failed.push({
        itemId: line.itemId,
        name: line.name,
        message: !outcome
          ? 'Món này không còn trong danh sách.'
          : outcome.kind === 'HTTP_ERROR'
            ? errorText(outcome.error, 'Lượng hoặc hạn dùng chưa hợp lệ. Sửa lại rồi cất lại.')
            : UNSURE_TEXT
      });
    }
  }
  return { stowed, failed, list: current };
}

// ---------------------------------------------------------------------------
// Màn Cất vào tủ
// ---------------------------------------------------------------------------

export interface StowScreenOptions {
  readonly container: HTMLElement;
  readonly api: StowApi;
  readonly scopeId: string;
  readonly list: ShoppingListViewDto;
  /** Các món đã tích, theo thứ tự hiện trên danh sách. */
  readonly itemIds: readonly string[];
  readonly categoryLabel: (categoryId: string) => string;
  readonly conversions: readonly CatalogOptionDto[];
  readonly onUnitsChanged?: (units: readonly CatalogOptionDto[]) => void;
  readonly today: string;
  readonly controllers: Map<string, PurchaseSubmissionController>;
  /** Sau mỗi lượt gửi: cập nhật danh sách và bỏ dấu tích của món đã cất. */
  readonly onBatchDone: (result: StowBatchResult) => void;
  /** Lưu khoá chống lặp trước mỗi lần gửi (BR-03). */
  readonly pending?: StowPendingHooks;
  readonly onCancel: () => void;
  /** Mọi món đã cất xong; `message` là câu báo cho màn Tủ lạnh. */
  readonly onAllStowed: (message: string) => void;
}

interface StowDraft {
  readonly itemId: string;
  readonly name: string;
  readonly need: string;
  readonly needConversionId: string;
  actualQuantity: string;
  conversionId: string;
  expiryDate: string;
  location: string;
  /** false khi hạn còn là gợi ý của app (người dùng chưa sửa). */
  expiryChosen: boolean;
  readonly hint: string | null;
}

export function mountStowScreen(options: StowScreenOptions): () => void {
  const { container, api, scopeId, today, controllers } = options;
  let conversions = options.conversions;
  let list = options.list;
  let disposed = false;
  let checked = false;
  let busy = false;
  let error: string | null = null;
  let stowedTotal = 0;
  const partialNames: string[] = [];

  let drafts: StowDraft[] = options.itemIds.flatMap((id) => {
    const item = list.items.find((i) => i.itemId === id && i.purchaseState === 'UNPURCHASED');
    if (!item) return [];
    const defaults = suggestStowDefaults(options.categoryLabel(item.categoryId), today);
    // Món đang chờ máy chủ xác nhận: hiện đúng nội dung sẽ gửi lại.
    const locked = controllers.get(id)?.hasAmbiguousPending ? controllers.get(id)?.currentLockedPayload : null;
    return [
      {
        itemId: item.itemId,
        name: item.enteredName,
        need: formatQtyWithUnit(item.quantity),
        needConversionId: item.conversionId,
        actualQuantity: formatQtyWithUnit(locked?.actualQuantity ?? item.quantity),
        conversionId: locked?.conversionId ?? item.conversionId,
        expiryDate: locked?.expiryDate ?? defaults.expiryDate,
        location: locked?.storageLocation ?? defaults.location,
        expiryChosen: Boolean(locked),
        hint: defaults.hint
      }
    ];
  });

  const isPartial = (d: StowDraft): boolean =>
    d.conversionId === d.needConversionId && Number(d.actualQuantity) < Number(d.need);

  const openEdit = (draft: StowDraft): void => {
    if (controllers.get(draft.itemId)?.hasAmbiguousPending) {
      error = `${draft.name} đang chờ máy chủ xác nhận, sẽ được gửi lại đúng như lần trước.`;
      render();
      return;
    }
    let location = draft.location;
    const qty = createTextInput('stow-qty', draft.actualQuantity, { inputmode: 'decimal' });
    const unit = createUnitField({
      id: 'stow-conv',
      api,
      scopeId,
      units: conversions,
      value: draft.conversionId,
      onUnitsChanged: (next) => {
        conversions = next;
        options.onUnitsChanged?.(next);
      }
    });
    const conv = unit.select;
    const expiry = createEl('input', { id: 'stow-expiry', className: 'input', attrs: { type: 'date', min: today } });
    expiry.value = draft.expiryDate;
    const err = createErrBox();
    const handle = openSheet({
      title: draft.name,
      body: [
        createEl('div', { className: 'pair' }, createField('stow-qty', 'Lượng mua thực tế', qty), unit.field),
        unit.panel,
        createEl(
          'div',
          { className: 'field' },
          createEl('label', { className: 'label', attrs: { for: 'stow-expiry' } }, 'Hạn dùng'),
          expiry,
          draft.hint ? createEl('p', { className: 'hint' }, draft.hint) : null
        ),
        createChoices('stow-loc', 'Cất ở đâu?', STOW_LOCATIONS.map((l) => ({ value: l, label: l })), location, (v) => {
          location = v;
        }),
        err
      ],
      foot: [
        createButton('Lưu', {
          kind: 'primary',
          block: true,
          onClick: () => {
            const qtyErr = validatePositiveDecimalInput(qty.value);
            if (qtyErr) return showErr(err, qtyErr);
            const date = expiry.value.trim();
            if (!ISO_DATE_REGEX.test(date)) return showErr(err, 'Chọn hạn dùng.');
            if (date < today) return showErr(err, 'Hạn dùng không được trước hôm nay.');
            draft.actualQuantity = qty.value.trim();
            draft.conversionId = conv.value || draft.conversionId;
            draft.expiryDate = date;
            draft.expiryChosen = true;
            draft.location = location;
            handle.close();
            render();
          }
        }),
        createButton('Huỷ', { kind: 'text', block: true, onClick: () => handle.close() })
      ]
    });
  };

  const confirm = async (): Promise<void> => {
    if (busy) return;
    if (!checked) {
      error = `Tích ô "${CHECK_LABEL}" trước khi xác nhận.`;
      return render();
    }
    const missing = drafts.filter((d) => !d.expiryDate).map((d) => d.name);
    if (missing.length > 0) {
      error = `Chọn hạn dùng cho: ${missing.join(', ')}.`;
      return render();
    }
    busy = true;
    error = null;
    render();
    const result = await runStowBatch(
      api,
      scopeId,
      list,
      drafts.map((d) => ({
        itemId: d.itemId,
        name: d.name,
        actualQuantity: d.actualQuantity,
        conversionId: d.conversionId,
        expiryDate: d.expiryDate,
        storageLocation: d.location
      })),
      controllers,
      options.pending
    );
    if (disposed) return;
    busy = false;
    list = result.list;
    stowedTotal += result.stowed.length;
    for (const d of drafts) {
      if (result.stowed.includes(d.itemId) && isPartial(d)) partialNames.push(d.name);
    }
    options.onBatchDone(result);
    // Giữ lại món lỗi còn Chưa mua; món đã bị người khác cất hoặc ẩn thì bỏ khỏi màn (vẫn được báo tên).
    const failedIds = new Set(result.failed.map((f) => f.itemId));
    const stillOpen = new Set(result.list.items.filter((i) => i.purchaseState === 'UNPURCHASED').map((i) => i.itemId));
    drafts = drafts.filter((d) => failedIds.has(d.itemId) && stillOpen.has(d.itemId));
    if (result.failed.length === 0) {
      const rest = partialNames.length > 0 ? ` ${partialNames.join(', ')} còn phần chưa mua ở danh sách.` : '';
      options.onAllStowed(`Đã cất ${stowedTotal} món vào tủ.${rest}`);
      return;
    }
    const reasons = result.failed.map((f) => `${f.name}: ${f.message.replace(/\.$/, '')}`).join('; ');
    error = `Chưa cất được ${reasons}.${drafts.length > 0 ? ' Các món này vẫn ở danh sách, bấm Xác nhận để gửi lại.' : ''}`;
    render();
  };

  const render = (): void => {
    clearChildren(container);
    const box = createCheckbox();
    container.appendChild(
      createEl(
        'div',
        { className: 'shop shop--stow' },
        createEl(
          'div',
          { className: 'head' },
          createEl('h1', { attrs: { tabindex: '-1' } }, 'Cất vào tủ'),
          createEl('p', { className: 'head__date' }, list.name)
        ),
        createEl('p', { className: 'shop__muted' }, 'App đã điền sẵn lượng mua, hạn dùng và chỗ cất. Chạm món nào cần sửa.'),
        error ? createEl('p', { className: 'errbox', attrs: { role: 'alert' } }, error) : null,
        createList(
          drafts.map((d) => {
            const unit = unitFor(d.conversionId, conversions);
            return createListRow({
              title: d.name,
              meta: isPartial(d) ? `Mua ${d.actualQuantity}/${d.need} ${unit}. Phần còn lại vẫn ở danh sách.` : d.location,
              value: formatQtyFor(d.actualQuantity, d.conversionId, conversions),
              valueSub: !d.expiryDate
                ? 'Chọn hạn dùng'
                : `${d.expiryChosen ? 'hạn' : 'hạn gợi ý'} ${formatShortDate(d.expiryDate, today)}`,
              onClick: () => openEdit(d)
            });
          }),
          'Món sẽ cất vào tủ'
        ),
        drafts.length > 0 ? box : null,
        createButton('Quay lại danh sách', { kind: 'text', onClick: options.onCancel }),
        drafts.length > 0
          ? createEl(
              'div',
              { className: 'actionbar' },
              confirmButton(),
              createEl('p', { className: 'actionbar__note' }, 'Cần tích ô kiểm tra trước khi xác nhận.')
            )
          : null
      )
    );
  };

  const confirmButton = (): HTMLButtonElement => {
    const btn = createButton(busy ? 'Đang cất…' : `Xác nhận cất ${drafts.length} món`, {
      kind: 'primary',
      block: true,
      onClick: () => void confirm()
    });
    btn.disabled = busy;
    return btn;
  };

  const createCheckbox = (): HTMLElement => {
    const input = createEl('input', {
      attrs: { type: 'checkbox' },
      on: {
        change: () => {
          checked = input.checked;
        }
      }
    });
    input.checked = checked;
    return createEl('label', { className: 'check' }, input, createEl('span', {}, CHECK_LABEL));
  };

  render();
  return () => {
    disposed = true;
  };
}
