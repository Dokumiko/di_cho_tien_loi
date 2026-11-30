import type { DecimalString, Id, Version } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type {
  ChangeType,
  CorrectionCommand,
  DiscardCommand,
  DiscardReason,
  LotAllocation,
  ManualLotCommand,
  NewInventoryMovementRecord,
  UseCommand
} from '../../contracts/inventory.js';
import type { PurchaseCommand } from '../../contracts/shopping.js';
import { computeRequestHash } from '../shared/canonical-hash.js';
import { ExactDecimal, parseDecimalInput, roundHalfUp6 } from '../shared/decimal.js';

/**
 * Pure domain rules for StockChange, movement signs, TX-02 validations, and requestHash canonicalization
 * (TKCT-BT-1.0, CSDL §5.3 & §8.2 TX-02, H2, H5, API_Backend §5.2).
 */

export const MAX_ITEMS_PER_INVENTORY_REQUEST = 100;

const POSITIVE_ONLY_TYPES = new Set<ChangeType>(['PURCHASE_IN', 'MANUAL_IN']);
const NEGATIVE_ONLY_TYPES = new Set<ChangeType>(['USE', 'EXPIRED_DISCARD', 'OTHER_DISCARD']);
const VALID_DISCARD_REASONS = new Set<DiscardReason>(['EXPIRED_DISCARD', 'OTHER_DISCARD']);

export function validateMovementDeltaForChangeType(
  changeType: ChangeType,
  rawDelta: DecimalString,
  fieldName = 'quantityDelta'
): DecimalString {
  const parsed = parseDecimalInput(rawDelta, fieldName, {
    allowZero: false,
    allowNegative: true
  });

  const rounded = roundHalfUp6(parsed, {
    allowZero: false,
    allowNegative: true,
    fieldName
  });

  const dec = new ExactDecimal(rounded);
  if (POSITIVE_ONLY_TYPES.has(changeType) && !dec.gt(0)) {
    throw AppError.validationFailed(`Biến động loại ${changeType} bắt buộc có số lượng dương.`, [
      {
        field: fieldName,
        code: 'POSITIVE_REQUIRED',
        message: 'Số lượng nhập kho phải lớn hơn 0.'
      }
    ]);
  }

  if (NEGATIVE_ONLY_TYPES.has(changeType) && !dec.lt(0)) {
    throw AppError.validationFailed(`Biến động loại ${changeType} bắt buộc có độ lệch âm.`, [
      {
        field: fieldName,
        code: 'NEGATIVE_REQUIRED',
        message: 'Biến động xuất/loại bỏ kho phải nhỏ hơn 0.'
      }
    ]);
  }

  if (changeType === 'CORRECTION' && dec.isZero()) {
    throw AppError.validationFailed('Biến động điều chỉnh phải có độ lệch khác 0.', [
      {
        field: fieldName,
        code: 'NON_ZERO_REQUIRED',
        message: 'Độ lệch điều chỉnh không được bằng 0.'
      }
    ]);
  }

  return rounded;
}

export function validateStockChangeMovements(
  changeType: ChangeType,
  movements: readonly NewInventoryMovementRecord[]
): void {
  if (movements.length < 1) {
    throw AppError.validationFailed('Mỗi chứng từ biến động kho phải có ít nhất 1 dòng chi tiết.', [
      {
        field: 'movements',
        code: 'REQUIRED',
        message: 'Cần ít nhất 1 biến động lô.'
      }
    ]);
  }

  const seenLots = new Set<Id>();
  for (let i = 0; i < movements.length; i += 1) {
    const mov = movements[i]!;
    if (seenLots.has(mov.lotId)) {
      throw AppError.validationFailed('Không được trùng mã lô trong cùng một lần biến động kho.', [
        {
          field: `movements[${i}].lotId`,
          code: 'DUPLICATE_LOT',
          message: 'Mỗi lô chỉ xuất hiện một lần trong một chứng từ.'
        }
      ]);
    }
    seenLots.add(mov.lotId);

    validateMovementDeltaForChangeType(changeType, mov.quantityDelta, `movements[${i}].quantityDelta`);

    const version: Version = mov.lotVersionAfter;
    if (!Number.isInteger(version) || version < 1) {
      throw AppError.validationFailed('Phiên bản lô sau biến động không hợp lệ.', [
        {
          field: `movements[${i}].lotVersionAfter`,
          code: 'INVALID_VERSION',
          message: 'lotVersionAfter phải là số nguyên >= 1.'
        }
      ]);
    }
  }
}

/**
 * Computes canonical SHA-256 requestHash for S11 confirmPurchase per H5:
 * - Preserves method, operationId, scopeId, listId, versions, itemId, conversionId,
 *   normalized decimal actualQuantity, expiryDate, storageLocation, confirmExcess, confirmed.
 * - Independent of current database state.
 */
export function computeConfirmPurchaseRequestHash(
  scopeId: Id,
  listId: Id,
  cmd: PurchaseCommand
): string {
  return computeRequestHash({
    method: 'POST',
    operationId: 'confirmPurchase',
    scopeId,
    pathParams: { scopeId, listId },
    body: {
      expectedListVersion: cmd.expectedListVersion,
      itemId: cmd.itemId,
      expectedItemVersion: cmd.expectedItemVersion,
      actualQuantity: cmd.actualQuantity,
      conversionId: cmd.conversionId,
      expiryDate: cmd.expiryDate,
      storageLocation: cmd.storageLocation,
      confirmExcess: cmd.confirmExcess ?? false,
      confirmed: cmd.confirmed
    }
  });
}

/**
 * Computes canonical SHA-256 requestHash for I04 addLot per H5:
 * - Preserves method, operationId, scopeId, foodId, enteredName, categoryOverrideId,
 *   quantity (normalized decimal), conversionId, expiryDate, storageLocation, confirmExpired, reasonNote.
 * - Independent of current database state.
 */
export function computeAddLotRequestHash(
  scopeId: Id,
  cmd: ManualLotCommand
): string {
  return computeRequestHash({
    method: 'POST',
    operationId: 'addLot',
    scopeId,
    pathParams: { scopeId },
    body: {
      foodId: cmd.foodId,
      enteredName: cmd.enteredName,
      categoryOverrideId: cmd.categoryOverrideId ?? null,
      quantity: cmd.quantity,
      conversionId: cmd.conversionId,
      expiryDate: cmd.expiryDate,
      storageLocation: cmd.storageLocation,
      confirmExpired: cmd.confirmExpired ?? false,
      reasonNote: cmd.reasonNote ?? null
    }
  });
}

export interface NormalizedAllocationInput {
  readonly index: number;
  readonly lotId: Id;
  readonly expectedLotVersion: Version;
  readonly quantity: DecimalString;
}

export function validateConfirmedFlag(confirmed: boolean, fieldName = 'confirmed'): void {
  if (confirmed !== true) {
    throw AppError.validationFailed('Cần xác nhận thao tác biến động kho trước khi ghi.', [
      {
        field: fieldName,
        code: 'CONFIRMATION_REQUIRED',
        message: 'Trường confirmed phải là true.'
      }
    ]);
  }
}

export function validateDiscardReason(raw: unknown): DiscardReason {
  if (typeof raw !== 'string' || !VALID_DISCARD_REASONS.has(raw as DiscardReason)) {
    throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', [
      {
        field: 'reason',
        code: 'INVALID',
        message: 'Nguyên nhân loại bỏ phải là EXPIRED_DISCARD hoặc OTHER_DISCARD.'
      }
    ]);
  }
  return raw as DiscardReason;
}

export function validateAllocationsInput(
  allocations: readonly LotAllocation[]
): readonly NormalizedAllocationInput[] {
  if (allocations.length < 1 || allocations.length > MAX_ITEMS_PER_INVENTORY_REQUEST) {
    throw AppError.validationFailed(
      `Danh sách phân bổ phải chứa từ 1 đến ${MAX_ITEMS_PER_INVENTORY_REQUEST} lô.`,
      [
        {
          field: 'allocations',
          code: 'INVALID_LENGTH',
          message: `Số lượng lô phân bổ phải nằm trong khoảng 1..${MAX_ITEMS_PER_INVENTORY_REQUEST}.`
        }
      ]
    );
  }

  const seenLotIds = new Set<Id>();
  const normalized: NormalizedAllocationInput[] = [];

  for (let i = 0; i < allocations.length; i += 1) {
    const alloc = allocations[i]!;
    if (seenLotIds.has(alloc.lotId)) {
      throw AppError.validationFailed('Không được trùng mã lô trong cùng một lần xác nhận.', [
        {
          field: `allocations[${i}].lotId`,
          code: 'DUPLICATE_LOT',
          message: 'Mỗi lô chỉ được xuất hiện một lần trong allocations.'
        }
      ]);
    }
    seenLotIds.add(alloc.lotId);

    if (!Number.isInteger(alloc.expectedLotVersion) || alloc.expectedLotVersion < 1) {
      throw AppError.validationFailed('Phiên bản lô kỳ vọng không hợp lệ.', [
        {
          field: `allocations[${i}].expectedLotVersion`,
          code: 'INVALID_VERSION',
          message: 'expectedLotVersion phải là số nguyên >= 1.'
        }
      ]);
    }

    const parsed = parseDecimalInput(alloc.quantity, `allocations[${i}].quantity`, {
      allowZero: false,
      allowNegative: false
    });
    const rounded = roundHalfUp6(parsed, {
      allowZero: false,
      allowNegative: false,
      fieldName: `allocations[${i}].quantity`
    });

    normalized.push({
      index: i,
      lotId: alloc.lotId,
      expectedLotVersion: alloc.expectedLotVersion,
      quantity: rounded
    });
  }

  return normalized;
}

export function validateCorrectionTargetBalance(
  raw: string,
  fieldName = 'targetBalance'
): DecimalString {
  const parsed = parseDecimalInput(raw, fieldName, {
    allowZero: true,
    allowNegative: false
  });
  return roundHalfUp6(parsed, {
    allowZero: true,
    allowNegative: false,
    fieldName
  });
}

function canonicalSortAllocations(
  allocations: readonly LotAllocation[]
): readonly LotAllocation[] {
  return [...allocations]
    .sort((a, b) => (a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0))
    .map((alloc) => ({
      lotId: alloc.lotId,
      expectedLotVersion: alloc.expectedLotVersion,
      quantity: alloc.quantity
    }));
}

export function computeConfirmUseRequestHash(scopeId: Id, cmd: UseCommand): string {
  return computeRequestHash({
    method: 'POST',
    operationId: 'confirmUse',
    scopeId,
    pathParams: { scopeId },
    body: {
      allocations: canonicalSortAllocations(cmd.allocations),
      expectedInventoryVersion: cmd.expectedInventoryVersion ?? null,
      confirmed: cmd.confirmed
    }
  });
}

export function computeDiscardRequestHash(scopeId: Id, cmd: DiscardCommand): string {
  return computeRequestHash({
    method: 'POST',
    operationId: 'discard',
    scopeId,
    pathParams: { scopeId },
    body: {
      allocations: canonicalSortAllocations(cmd.allocations),
      reason: cmd.reason,
      reasonNote: cmd.reasonNote,
      confirmed: cmd.confirmed
    }
  });
}

export function computeCorrectionRequestHash(scopeId: Id, cmd: CorrectionCommand): string {
  return computeRequestHash({
    method: 'POST',
    operationId: 'correct',
    scopeId,
    pathParams: { scopeId },
    body: {
      lotId: cmd.lotId,
      expectedVersion: cmd.expectedVersion,
      targetBalance: cmd.targetBalance,
      reasonNote: cmd.reasonNote,
      confirmed: cmd.confirmed
    }
  });
}
