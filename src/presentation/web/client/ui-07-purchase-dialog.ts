/**
 * UI-07 · Hộp thoại xác nhận mua (UC-06: S11).
 * - Hiển thị nhu cầu hiện tại, kho đích cố định (không đổi được).
 * - Hạn dùng gợi ý KHÔNG tự điền như đã xác nhận; người dùng phải chủ động nhập.
 * - Khi mất phản hồi mạng, giữ nguyên (idempotencyKey, payload) để thử lại cùng yêu cầu.
 * - Cả 201 Created và 200 OK (Idempotency-Replayed: true) đều hiển thị ChangeReceipt.
 * - Không tự xoay Idempotency-Key khi gặp 409 IDEMPOTENCY_MISMATCH; đóng hộp thoại và tải lại danh sách khi gặp 409 VERSION_CONFLICT / ALREADY_PURCHASED.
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
  type ShoppingItemViewDto
} from './api-client.js';
import { createBadge } from './components.js';
import {
  clearChildren,
  createBanner,
  createEl,
  focusElement,
  openModalDialog
} from './dom-safe.js';
import { createIcon } from './icons.js';
import { validatePositiveDecimalInput } from './ui-05-lists.js';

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
   * Starts a fresh attempt (new key) ONLY when explicitly requested after validation failure,
   * never automatically during an ambiguous network retry or 409 mismatch.
   */
  resetAttempt(): void {
    this.activeKey = null;
    this.lockedPayload = null;
    this.ambiguousPending = false;
  }

  async submit(
    scopeId: string,
    listId: string,
    command: PurchaseCommandDto
  ): Promise<PurchaseAttemptOutcome> {
    if (!this.activeKey) {
      this.activeKey = this.keyFactory();
      this.lockedPayload = command;
    } else if (!this.ambiguousPending) {
      // Explicit retry with updated payload (e.g., after adding confirmExcess=true on 422):
      // Server never recorded the failed 422 key, so reusing or updating payload is safe;
      // keep lockedPayload synchronized with what we send.
      this.lockedPayload = command;
    }

    const keyToSend = this.activeKey;
    const payloadToSend = this.ambiguousPending && this.lockedPayload ? this.lockedPayload : command;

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
          message: 'Chưa nhận được xác nhận mua. Có thể thử lại cùng yêu cầu.',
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

export interface Ui07PurchaseDialogOptions {
  readonly api: ApiClient;
  readonly scopeId: string;
  readonly scopeLabel: string;
  readonly listId: string;
  readonly listVersion: number;
  readonly item: ShoppingItemViewDto;
  readonly conversions: readonly CatalogOptionDto[];
  readonly triggerEl?: HTMLElement | null;
  readonly onCommitted: (receipt: ChangeReceiptDto, replayed: boolean) => void;
  readonly onOpenLot: (lotId: string) => void;
  readonly onConflictReload: () => void;
}

export function openUi07PurchaseDialog(options: Ui07PurchaseDialogOptions): () => void {
  const {
    api,
    scopeId,
    scopeLabel,
    listId,
    listVersion,
    item,
    conversions,
    triggerEl,
    onCommitted,
    onOpenLot,
    onConflictReload
  } = options;

  const controller = new PurchaseSubmissionController(api);
  const modal = openModalDialog({
    title: `Xác nhận mua · ${item.enteredName}`,
    triggerEl
  });

  const itemConversionLabel =
    conversions.find((c) => c.id === item.conversionId)?.label ?? '';

  let actualQuantity = item.quantity;
  let conversionId = item.conversionId;
  // Expiry date is intentionally blank — never auto-confirmed (UI-07 spec)
  let expiryDate = '';
  let storageLocation = 'Ngăn mát';
  let confirmExcess = false;
  let needExcessPrompt = false;
  let submitting = false;
  let fieldErrors: Record<string, string> = {};
  let banner: { readonly kind: 'info' | 'success' | 'warn' | 'error'; readonly message: string } | null =
    null;
  let receiptState: { readonly receipt: ChangeReceiptDto; readonly replayed: boolean } | null = null;

  const handleConfirm = async (event: Event): Promise<void> => {
    event.preventDefault();
    if (submitting) {
      return;
    }

    if (!controller.hasAmbiguousPending) {
      const check = validatePurchaseDraft({
        actualQuantity,
        conversionId,
        expiryDate,
        storageLocation,
        confirmExcess
      });
      if (!check.valid) {
        fieldErrors = check.fieldErrors;
        banner = { kind: 'error', message: 'Vui lòng kiểm tra lại thông tin mua.' };
        render();
        return;
      }
    }

    submitting = true;
    modal.setBusy(true);
    fieldErrors = {};
    banner = null;
    render();

    const cmd: PurchaseCommandDto = {
      expectedListVersion: listVersion,
      itemId: item.itemId,
      expectedItemVersion: item.version,
      actualQuantity: actualQuantity.trim(),
      conversionId,
      expiryDate: expiryDate.trim(),
      storageLocation: storageLocation.trim(),
      confirmExcess,
      confirmed: true
    };

    let dialogClosed = false;
    try {
      const outcome = await controller.submit(scopeId, listId, cmd);
      if (outcome.kind === 'SUCCESS') {
        receiptState = {
          receipt: outcome.result.data,
          replayed: outcome.result.replayed
        };
        onCommitted(outcome.result.data, outcome.result.replayed);
        return;
      }
      if (outcome.kind === 'AMBIGUOUS_NETWORK') {
        banner = { kind: 'warn', message: outcome.message };
        return;
      }

      const err = outcome.error;
      if (err.status === 404 || err.status === 401) {
        dialogClosed = true;
        modal.close(false);
        return;
      }
      if (err.code === 'EXCESS_CONFIRMATION_REQUIRED') {
        needExcessPrompt = true;
        banner = {
          kind: 'warn',
          message: 'Lượng thực mua vượt nhu cầu danh sách. Vui lòng đánh dấu xác nhận mua vượt.'
        };
        return;
      }
      if (
        err.status === 409 &&
        (err.code === 'VERSION_CONFLICT' || err.code === 'ALREADY_PURCHASED')
      ) {
        // The dialog holds the list/item version captured when it opened; any other purchase or
        // status change bumps that version, so close and reload so the user reopens on fresh data.
        dialogClosed = true;
        modal.close(false);
        onConflictReload();
        return;
      }
      if (err.status === 409 && err.code === 'IDEMPOTENCY_MISMATCH') {
        banner = {
          kind: 'error',
          message:
            'Khóa chống lặp đã được dùng cho nội dung khác. Không tự đổi khóa; hãy đối soát lại danh sách.'
        };
        onConflictReload();
        return;
      }
      if (err.status === 409) {
        banner = {
          kind: 'error',
          message: `${err.message} Hãy tải lại danh sách để đối soát trước khi mua.`
        };
        onConflictReload();
        return;
      }
      const nextErrors: Record<string, string> = {};
      for (const fe of err.fieldErrors) {
        nextErrors[fe.field] = fe.message;
      }
      fieldErrors = nextErrors;
      banner = { kind: 'error', message: err.message };
    } finally {
      submitting = false;
      modal.setBusy(false);
      if (!dialogClosed) {
        render();
      }
    }
  };

  const render = (): void => {
    clearChildren(modal.body);

    if (receiptState) {
      const { receipt, replayed } = receiptState;
      const lotLine = receipt.lines[0];
      modal.body.appendChild(
        createBanner(
          'success',
          replayed
            ? 'Yêu cầu mua đã được xác nhận trước đó (phát lại an toàn, không tạo thêm lô thứ hai).'
            : 'Đã xác nhận mua và nhập đúng 1 lô vào kho.'
        )
      );
      modal.body.appendChild(
        createEl(
          'div',
          { className: 'detail-kv' },
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Trạng thái ghi nhận'),
            createBadge(replayed ? 'Phát lại an toàn (200)' : 'Ghi nhận mới (201)', 'ok', 'check-circle')
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Kho đích'),
            createBadge(scopeLabel, 'family', 'lock')
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Mã chứng từ'),
            createEl('span', { className: 'detail-kv__val mono' }, receipt.changeId)
          ),
          createEl(
            'div',
            { className: 'detail-kv__item' },
            createEl('span', { className: 'detail-kv__label' }, 'Thời điểm ghi nhận'),
            createEl('span', { className: 'detail-kv__val tabular' }, receipt.committedAt)
          ),
          lotLine
            ? createEl(
                'div',
                { className: 'detail-kv__item' },
                createEl('span', { className: 'detail-kv__label' }, 'Lô kho mới'),
                createEl('span', { className: 'detail-kv__val mono' }, lotLine.lotId)
              )
            : null,
          lotLine
            ? createEl(
                'div',
                { className: 'detail-kv__item' },
                createEl('span', { className: 'detail-kv__label' }, 'Biến động nhập kho'),
                createEl('span', { className: 'detail-kv__val tabular' }, `+${lotLine.quantityDelta}`)
              )
            : null
        )
      );
      modal.body.appendChild(
        createEl(
          'div',
          { className: 'actions dialog__actions' },
          lotLine
            ? createEl(
                'button',
                {
                  className: 'btn',
                  attrs: { type: 'button' },
                  on: {
                    click: () => {
                      modal.close(false);
                      onOpenLot(lotLine.lotId);
                    }
                  }
                },
                createIcon('package', 'sm'),
                'Mở lô trong kho'
              )
            : null,
          createEl(
            'button',
            {
              className: 'btn btn--primary',
              attrs: { type: 'button' },
              on: { click: () => modal.close(true) }
            },
            'Quay lại danh sách'
          )
        )
      );
      return;
    }

    const lockedForRetry = controller.hasAmbiguousPending;

    // Prominent summary of current need & fixed destination scope
    modal.body.appendChild(
      createEl(
        'div',
        { className: 'detail-kv' },
        createEl(
          'div',
          { className: 'detail-kv__item' },
          createEl('span', { className: 'detail-kv__label' }, 'Nhu cầu hiện tại'),
          createEl(
            'span',
            { className: 'detail-kv__val tabular' },
            `${item.quantity} ${itemConversionLabel}`.trim()
          )
        ),
        createEl(
          'div',
          { className: 'detail-kv__item' },
          createEl('span', { className: 'detail-kv__label' }, 'Kho đích cố định (không đổi)'),
          createBadge(scopeLabel, 'family', 'lock')
        )
      )
    );

    modal.body.appendChild(
      createEl(
        'p',
        { className: 'note' },
        'Nếu mua một phần, hệ thống tự giữ lại phần còn thiếu trên danh sách. Hạn sử dụng cần người mua chủ động nhập.'
      )
    );

    if (banner) {
      modal.body.appendChild(createBanner(banner.kind, banner.message));
    }

    const form = createEl('form', {
      className: 'stack-md',
      attrs: { novalidate: true },
      on: { submit: (e) => void handleConfirm(e) }
    });

    const qtyInput = createEl('input', {
      id: 'ui07-actual-qty',
      className: 'input',
      attrs: {
        type: 'text',
        inputmode: 'decimal',
        value: actualQuantity,
        disabled: submitting || lockedForRetry,
        'aria-invalid': fieldErrors.actualQuantity ? 'true' : undefined
      },
      on: {
        input: (e) => {
          actualQuantity = (e.target as HTMLInputElement).value;
        }
      }
    });

    const convSelect = createEl(
      'select',
      {
        id: 'ui07-conversion',
        className: 'input',
        attrs: { disabled: submitting || lockedForRetry },
        on: {
          change: (e) => {
            conversionId = (e.target as HTMLSelectElement).value;
          }
        }
      },
      ...conversions.map((c) =>
        createEl('option', { attrs: { value: c.id, selected: conversionId === c.id } }, c.label)
      )
    );

    const expiryInput = createEl('input', {
      id: 'ui07-expiry',
      className: 'input',
      attrs: {
        type: 'date',
        value: expiryDate,
        disabled: submitting || lockedForRetry,
        'aria-invalid': fieldErrors.expiryDate ? 'true' : undefined
      },
      on: {
        change: (e) => {
          expiryDate = (e.target as HTMLInputElement).value;
        }
      }
    });

    const locationInput = createEl('input', {
      id: 'ui07-location',
      className: 'input',
      attrs: {
        type: 'text',
        value: storageLocation,
        placeholder: 'Ví dụ: Ngăn mát, Tủ đông…',
        disabled: submitting || lockedForRetry,
        'aria-invalid': fieldErrors.storageLocation ? 'true' : undefined
      },
      on: {
        input: (e) => {
          storageLocation = (e.target as HTMLInputElement).value;
        }
      }
    });

    form.appendChild(
      createEl(
        'div',
        { className: 'fields' },
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui07-actual-qty' } }, 'Lượng thực mua'),
          qtyInput,
          fieldErrors.actualQuantity
            ? createEl('span', { className: 'field-error' }, fieldErrors.actualQuantity)
            : null
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui07-conversion' } }, 'Đơn vị'),
          convSelect
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui07-expiry' } }, 'Hạn sử dụng (bắt buộc nhập)'),
          expiryInput,
          createEl('span', { className: 'field-hint' }, 'Hạn mua không được trước ngày hiện tại.'),
          fieldErrors.expiryDate
            ? createEl('span', { className: 'field-error' }, fieldErrors.expiryDate)
            : null
        ),
        createEl(
          'div',
          { className: 'field-group' },
          createEl('label', { attrs: { for: 'ui07-location' } }, 'Vị trí bảo quản'),
          locationInput,
          fieldErrors.storageLocation
            ? createEl('span', { className: 'field-error' }, fieldErrors.storageLocation)
            : null
        )
      )
    );

    if (needExcessPrompt || confirmExcess) {
      const excessCheckbox = createEl('input', {
        id: 'ui07-confirm-excess',
        attrs: { type: 'checkbox', checked: confirmExcess, disabled: submitting || lockedForRetry },
        on: {
          change: (e) => {
            confirmExcess = (e.target as HTMLInputElement).checked;
          }
        }
      });
      form.appendChild(
        createEl(
          'label',
          { className: 'checkbox-row', attrs: { for: 'ui07-confirm-excess' } },
          excessCheckbox,
          createEl('span', {}, 'Tôi xác nhận mua vượt lượng dự kiến trên danh sách.')
        )
      );
    }

    form.appendChild(
      createEl(
        'div',
        { className: 'actions dialog__actions' },
        createEl(
          'button',
          {
            className: 'btn',
            attrs: { type: 'button', disabled: submitting },
            on: { click: () => modal.close(true) }
          },
          'Hủy'
        ),
        createEl(
          'button',
          {
            className: 'btn btn--primary',
            attrs: { type: 'submit', disabled: submitting }
          },
          createIcon(lockedForRetry ? 'refresh' : 'check-circle', 'sm'),
          submitting
            ? 'Đang ghi nhận…'
            : lockedForRetry
              ? 'Thử lại cùng yêu cầu'
              : `Xác nhận mua ${actualQuantity || ''}`
        )
      )
    );

    modal.body.appendChild(form);
  };

  render();
  focusElement(modal.body.querySelector<HTMLElement>('#ui07-actual-qty'));

  return () => modal.close(false);
}
