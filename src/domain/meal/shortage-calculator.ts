import type { BusinessDate, Id, Version } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type { InventorySnapshot, LotView } from '../../contracts/inventory.js';
import type {
  ConfirmMissingGenerationCommand,
  DatedNeed,
  MealType,
  ShortageLine,
  ShortageSnapshot
} from '../../contracts/meal.js';
import type { EligibilityStamp } from '../../contracts/recipes.js';
import type {
  DesiredLine,
  OpenPlanSourceItem,
  ShortageChange,
  ShortageChangeAction,
  SourceListVersion,
  TargetSelection,
  TargetSnapshot
} from '../../contracts/shopping.js';
import { compareLotsFefo } from '../inventory/fefo-allocator.js';
import { assertValidBusinessDate } from '../shared/clock.js';
import { canonicalHash, computeRequestHash } from '../shared/canonical-hash.js';
import {
  ceilShortage6,
  ExactDecimal,
  type ExactDecimalValue,
  formatCanonicalDecimal
} from '../shared/decimal.js';
import { isUuid } from '../shared/identifiers.js';
import { validateListName, validateListPeriod } from '../shopping/shopping-list.js';

/**
 * Pure domain logic for UC-09 Shortage Calculation, Change Set Computation,
 * Preview Fingerprinting & Request Hashing (TKCT-BT-1.0, CD-04, H2, H3, H5, CSDL §6.2).
 *
 * Guarantees:
 * - Zero floating-point arithmetic (`decimal.js` only).
 * - Clones snapshot lot balances before multi-day FEFO allocation (never mutates input).
 * - Decrements working balances across meals/days so no stock is double-counted.
 * - Never treats unpurchased shopping items as available inventory.
 * - Positive missing quantities are ceiled to 6 decimal places for `proposedPurchaseQuantity`
 *   while preserving exact `missingQuantity`.
 */

const MEAL_TYPE_SORT_ORDER: Readonly<Record<MealType, number>> = {
  BREAKFAST: 0,
  LUNCH: 1,
  DINNER: 2,
  SNACK: 3
};

const CHANGE_ACTION_ORDER: Readonly<Record<ShortageChangeAction, number>> = {
  HIDE: 0,
  UPDATE: 1,
  CREATE: 2,
  NO_CHANGE: 3
};

const FINGERPRINT_REGEX = /^sha256:[0-9a-f]{64}$/;

interface WorkingStandardLot {
  readonly lot: LotView;
  remainingStandard: ExactDecimalValue;
}

interface GroupedDatedNeed {
  readonly needDate: BusinessDate;
  readonly foodId: Id;
  readonly standardUnitId: Id;
  required: ExactDecimalValue;
}

export interface PlanSourceFingerprintRef {
  readonly dishId: Id;
  readonly recipeVersionId: Id | null;
  readonly candidateId: Id | null;
  readonly recipeVersion: Version | null;
  readonly revisionNo: number | null;
}

export interface PreviewFingerprintInput {
  readonly scopeId: Id;
  readonly planId: Id;
  readonly target: TargetSelection;
  readonly businessDate: BusinessDate;
  readonly planVersion: Version;
  readonly inventoryVersion: Version;
  readonly targetListVersion: Version | null;
  readonly sourceListVersions: readonly SourceListVersion[];
  readonly refs: readonly PlanSourceFingerprintRef[];
  readonly eligibilityStamps: readonly EligibilityStamp[];
  readonly changes: readonly ShortageChange[];
}

export class ShortageCalculator {
  /**
   * H2 `ShortageCalculator.calculate(datedNeeds, snapshot): ShortageLine[]`
   *
   * - Sorts dated needs by `needDate -> mealType -> slotIndex -> dishIndex -> ingredientIndex`.
   * - Groups same-day needs by `(needDate, foodId, standardUnitId)`.
   * - Allocates from a cloned copy of `snapshot.lots` in FEFO order `(expiryDate, createdAt, lotId)`
   *   restricted to lots with positive balance and `expiryDate >= needDate`.
   * - Subtracts allocated quantity from the working copy across meals/days.
   * - Computes exact `missingQuantity = max(0, required - allocated)` and
   *   `proposedPurchaseQuantity = missing > 0 ? ceil(missing * 10^6) / 10^6 : 0`.
   */
  calculate(
    datedNeeds: readonly DatedNeed[],
    snapshot: Pick<InventorySnapshot, 'lots'> & { readonly businessDate?: BusinessDate }
  ): ShortageLine[] {
    if (datedNeeds.length === 0) {
      return [];
    }

    const sortedNeeds = [...datedNeeds].sort((a, b) => {
      if (a.needDate !== b.needDate) {
        return a.needDate < b.needDate ? -1 : 1;
      }
      const mealCmp = MEAL_TYPE_SORT_ORDER[a.mealType] - MEAL_TYPE_SORT_ORDER[b.mealType];
      if (mealCmp !== 0) {
        return mealCmp;
      }
      if (a.slotIndex !== b.slotIndex) {
        return a.slotIndex - b.slotIndex;
      }
      if (a.dishIndex !== b.dishIndex) {
        return a.dishIndex - b.dishIndex;
      }
      return a.ingredientIndex - b.ingredientIndex;
    });

    const groupedMap = new Map<string, GroupedDatedNeed>();
    const groupedList: GroupedDatedNeed[] = [];

    for (const need of sortedNeeds) {
      // Meals already in the past must not claim today's stock (nor count yesterday-expired lots).
      if (snapshot.businessDate !== undefined && need.needDate < snapshot.businessDate) {
        continue;
      }
      const qty = new ExactDecimal(need.standardQuantity);
      if (qty.lt(0)) {
        throw AppError.validationFailed('Nhu cầu nguyên liệu không được âm.', undefined, 'VALIDATION_FAILED');
      }
      if (qty.isZero()) {
        continue;
      }
      const key = `${need.needDate}::${need.foodId}::${need.standardUnitId}`;
      const existing = groupedMap.get(key);
      if (existing) {
        existing.required = existing.required.plus(qty);
      } else {
        const entry: GroupedDatedNeed = {
          needDate: need.needDate,
          foodId: need.foodId,
          standardUnitId: need.standardUnitId,
          required: qty
        };
        groupedMap.set(key, entry);
        groupedList.push(entry);
      }
    }

    // Deterministic output order: chronological needDate ASC, then foodId ASC, standardUnitId ASC
    groupedList.sort((a, b) => {
      if (a.needDate !== b.needDate) {
        return a.needDate < b.needDate ? -1 : 1;
      }
      if (a.foodId !== b.foodId) {
        return a.foodId < b.foodId ? -1 : 1;
      }
      return a.standardUnitId < b.standardUnitId
        ? -1
        : a.standardUnitId > b.standardUnitId
          ? 1
          : 0;
    });

    // Clone eligible working lots in FEFO order
    const workingLots: WorkingStandardLot[] = [];
    for (const lot of snapshot.lots) {
      if (lot.foodId === null || lot.standardUnitId === null || lot.standardQuantity === null) {
        continue;
      }
      const stdQty = new ExactDecimal(lot.standardQuantity);
      const origQty = new ExactDecimal(lot.quantity);
      if (stdQty.lte(0) || origQty.lte(0)) {
        continue;
      }
      workingLots.push({
        lot,
        remainingStandard: stdQty
      });
    }

    workingLots.sort((a, b) => compareLotsFefo(a.lot, b.lot));

    const lines: ShortageLine[] = [];

    for (const group of groupedList) {
      let remainingNeed = group.required;
      let allocated: ExactDecimalValue = new ExactDecimal(0);

      for (const working of workingLots) {
        if (remainingNeed.lte(0)) {
          break;
        }
        if (
          working.lot.foodId !== group.foodId ||
          working.lot.standardUnitId !== group.standardUnitId ||
          working.remainingStandard.lte(0) ||
          working.lot.expiryDate < group.needDate
        ) {
          continue;
        }

        const take = remainingNeed.lte(working.remainingStandard)
          ? remainingNeed
          : working.remainingStandard;

        allocated = allocated.plus(take);
        working.remainingStandard = working.remainingStandard.minus(take);
        remainingNeed = remainingNeed.minus(take);
      }

      const missing = remainingNeed.gt(0) ? remainingNeed : new ExactDecimal(0);
      const proposed = missing.gt(0)
        ? formatCanonicalDecimal(ceilShortage6(missing, 'proposedPurchaseQuantity'))
        : '0';

      lines.push({
        foodId: group.foodId,
        needDate: group.needDate,
        standardUnitId: group.standardUnitId,
        requiredQuantity: formatCanonicalDecimal(group.required),
        allocatedQuantity: formatCanonicalDecimal(allocated),
        missingQuantity: formatCanonicalDecimal(missing),
        proposedPurchaseQuantity: proposed
      });
    }

    return lines;
  }
}

export function planLineBusinessKey(
  foodId: Id,
  needDate: BusinessDate,
  standardUnitId: Id
): string {
  return `${foodId}::${needDate}::${standardUnitId}`;
}

export function compareShortageChanges(a: ShortageChange, b: ShortageChange): number {
  if (a.needDate !== b.needDate) {
    return a.needDate < b.needDate ? -1 : 1;
  }
  if (a.foodId !== b.foodId) {
    return a.foodId < b.foodId ? -1 : 1;
  }
  if (a.standardUnitId !== b.standardUnitId) {
    return a.standardUnitId < b.standardUnitId ? -1 : 1;
  }
  const actionCmp = CHANGE_ACTION_ORDER[a.action] - CHANGE_ACTION_ORDER[b.action];
  if (actionCmp !== 0) {
    return actionCmp;
  }
  const listA = a.listId ?? '';
  const listB = b.listId ?? '';
  if (listA !== listB) {
    return listA < listB ? -1 : 1;
  }
  const itemA = a.itemId ?? '';
  const itemB = b.itemId ?? '';
  return itemA < itemB ? -1 : itemA > itemB ? 1 : 0;
}

/**
 * Pure H3 change-set calculation comparing `desiredLines` against existing open plan-sourced items
 * across all lists in scope (including old target lists and hidden lists).
 *
 * - MERGE:
 *   - Open plan-sourced items in OTHER lists -> `HIDE`
 *   - Open plan-sourced items in `targetListId` matching a desired key:
 *     - Same standard quantity -> `NO_CHANGE`
 *     - Different standard quantity -> `UPDATE` (target quantity replaces, never adds)
 *   - Open plan-sourced items in `targetListId` NOT in desiredLines -> `HIDE`
 *   - Desired lines not in `targetListId` -> `CREATE`
 * - NEW:
 *   - ALL existing open plan-sourced items -> `HIDE`
 *   - All desired lines -> `CREATE` (`listId: null, itemId: null`)
 *   - If `desiredLines` is empty -> only `HIDE` changes (no empty list created)
 */
export function computeShortageChangesAndWarnings(
  target: TargetSelection,
  desiredLines: readonly DesiredLine[],
  targetSnapshot: TargetSnapshot
): { readonly changes: ShortageChange[]; readonly warnings: string[] } {
  const changes: ShortageChange[] = [];
  const warnings: string[] = [];

  const desiredByKey = new Map<string, DesiredLine>();
  for (const desired of desiredLines) {
    desiredByKey.set(
      planLineBusinessKey(desired.foodId, desired.needDate, desired.standardUnitId),
      desired
    );
  }

  let otherListHiddenCount = 0;

  if (target.mode === 'MERGE') {
    const targetOpenByKey = new Map<string, OpenPlanSourceItem>();
    const targetOpenDuplicates: OpenPlanSourceItem[] = [];

    for (const openItem of targetSnapshot.openSourceLines) {
      if (openItem.listId !== target.targetListId) {
        otherListHiddenCount += 1;
        changes.push({
          action: 'HIDE',
          listId: openItem.listId,
          itemId: openItem.itemId,
          foodId: openItem.foodId,
          needDate: openItem.needDate,
          standardUnitId: openItem.standardUnitId,
          before: formatCanonicalDecimal(new ExactDecimal(openItem.standardQuantity)),
          after: null
        });
        continue;
      }

      const key = planLineBusinessKey(
        openItem.foodId,
        openItem.needDate,
        openItem.standardUnitId
      );
      if (targetOpenByKey.has(key)) {
        targetOpenDuplicates.push(openItem);
      } else {
        targetOpenByKey.set(key, openItem);
      }
    }

    // Hide any duplicate open plan-sourced lines if ever encountered defensively
    for (const dup of targetOpenDuplicates) {
      changes.push({
        action: 'HIDE',
        listId: dup.listId,
        itemId: dup.itemId,
        foodId: dup.foodId,
        needDate: dup.needDate,
        standardUnitId: dup.standardUnitId,
        before: formatCanonicalDecimal(new ExactDecimal(dup.standardQuantity)),
        after: null
      });
    }

    for (const desired of desiredLines) {
      const key = planLineBusinessKey(
        desired.foodId,
        desired.needDate,
        desired.standardUnitId
      );
      const existing = targetOpenByKey.get(key);
      const desiredQtyCanonical = formatCanonicalDecimal(new ExactDecimal(desired.quantity));

      if (!existing) {
        changes.push({
          action: 'CREATE',
          listId: target.targetListId,
          itemId: null,
          foodId: desired.foodId,
          needDate: desired.needDate,
          standardUnitId: desired.standardUnitId,
          before: null,
          after: desiredQtyCanonical
        });
      } else {
        const beforeDec = new ExactDecimal(existing.standardQuantity);
        const afterDec = new ExactDecimal(desired.quantity);
        const beforeCanonical = formatCanonicalDecimal(beforeDec);
        const action: ShortageChangeAction = beforeDec.eq(afterDec) ? 'NO_CHANGE' : 'UPDATE';
        changes.push({
          action,
          listId: target.targetListId,
          itemId: existing.itemId,
          foodId: desired.foodId,
          needDate: desired.needDate,
          standardUnitId: desired.standardUnitId,
          before: beforeCanonical,
          after: desiredQtyCanonical
        });
      }
    }

    for (const [key, existing] of targetOpenByKey.entries()) {
      if (!desiredByKey.has(key)) {
        changes.push({
          action: 'HIDE',
          listId: target.targetListId,
          itemId: existing.itemId,
          foodId: existing.foodId,
          needDate: existing.needDate,
          standardUnitId: existing.standardUnitId,
          before: formatCanonicalDecimal(new ExactDecimal(existing.standardQuantity)),
          after: null
        });
      }
    }

    // Warn (never overwrite) when target list has open manual items for the same (foodId, standardUnitId)
    if (desiredLines.length > 0 && targetSnapshot.manualHints.length > 0) {
      const desiredFoodUnitKeys = new Set(
        desiredLines.map((d) => `${d.foodId}::${d.standardUnitId}`)
      );
      const warnedNames = new Set<string>();
      for (const hint of targetSnapshot.manualHints) {
        const fuKey = `${hint.foodId}::${hint.standardUnitId}`;
        if (desiredFoodUnitKeys.has(fuKey) && !warnedNames.has(fuKey)) {
          warnedNames.add(fuKey);
          warnings.push(
            `Danh sách đích đã có dòng nhập tay cho "${hint.enteredName}"; dòng sinh từ kế hoạch sẽ không ghi đè dòng tay.`
          );
        }
      }
    }
  } else {
    // target.mode === 'NEW'
    for (const openItem of targetSnapshot.openSourceLines) {
      otherListHiddenCount += 1;
      changes.push({
        action: 'HIDE',
        listId: openItem.listId,
        itemId: openItem.itemId,
        foodId: openItem.foodId,
        needDate: openItem.needDate,
        standardUnitId: openItem.standardUnitId,
        before: formatCanonicalDecimal(new ExactDecimal(openItem.standardQuantity)),
        after: null
      });
    }

    for (const desired of desiredLines) {
      changes.push({
        action: 'CREATE',
        listId: null,
        itemId: null,
        foodId: desired.foodId,
        needDate: desired.needDate,
        standardUnitId: desired.standardUnitId,
        before: null,
        after: formatCanonicalDecimal(new ExactDecimal(desired.quantity))
      });
    }
  }

  if (otherListHiddenCount > 0) {
    warnings.push(
      `Có ${otherListHiddenCount} dòng nhu cầu mở của kế hoạch ở danh sách khác sẽ được ẩn khi xác nhận.`
    );
  }

  changes.sort(compareShortageChanges);
  return { changes, warnings };
}

/**
 * Validates and normalizes `TargetSelection` (API_Backend §5.4).
 */
export function validateTargetSelection(target: TargetSelection): TargetSelection {
  if (target.mode === 'MERGE') {
    if (!isUuid(target.targetListId)) {
      throw AppError.validationFailed('Mã danh sách đích không hợp lệ.', [
        {
          field: 'targetListId',
          code: 'INVALID_UUID',
          message: 'targetListId phải là UUID hợp lệ.'
        }
      ]);
    }
    return {
      mode: 'MERGE',
      targetListId: target.targetListId.trim()
    };
  }

  if (target.mode === 'NEW') {
    const name = validateListName(target.newList.name, 'newList.name');
    const period = validateListPeriod(
      target.newList.periodType,
      target.newList.startDate,
      target.newList.endDate
    );
    return {
      mode: 'NEW',
      newList: {
        name,
        periodType: target.newList.periodType,
        startDate: period.startDate,
        endDate: period.endDate
      }
    };
  }

  throw AppError.validationFailed('Chế độ đích danh sách không hợp lệ.', [
    {
      field: 'mode',
      code: 'INVALID_ENUM',
      message: 'mode phải là NEW hoặc MERGE.'
    }
  ]);
}

export function normalizeSourceListVersions(
  versions: readonly SourceListVersion[]
): SourceListVersion[] {
  return [...versions]
    .map((v) => ({ listId: v.listId, version: v.version }))
    .sort((a, b) => (a.listId < b.listId ? -1 : a.listId > b.listId ? 1 : 0));
}

export function validateConfirmCommandFields(cmd: ConfirmMissingGenerationCommand): {
  readonly target: TargetSelection;
  readonly snapshot: ShortageSnapshot;
  readonly previewFingerprint: string;
} {
  const target = validateTargetSelection(cmd.target);
  const errors: FieldError[] = [];

  if (!Number.isInteger(cmd.snapshot.planVersion) || cmd.snapshot.planVersion < 1) {
    errors.push({
      field: 'snapshot.planVersion',
      code: 'INVALID_VERSION',
      message: 'planVersion phải là số nguyên >= 1.'
    });
  }
  if (!Number.isInteger(cmd.snapshot.inventoryVersion) || cmd.snapshot.inventoryVersion < 1) {
    errors.push({
      field: 'snapshot.inventoryVersion',
      code: 'INVALID_VERSION',
      message: 'inventoryVersion phải là số nguyên >= 1.'
    });
  }

  let validBusinessDate: BusinessDate = cmd.snapshot.businessDate;
  try {
    validBusinessDate = assertValidBusinessDate(cmd.snapshot.businessDate, 'snapshot.businessDate');
  } catch {
    errors.push({
      field: 'snapshot.businessDate',
      code: 'INVALID_DATE',
      message: 'businessDate phải có định dạng YYYY-MM-DD.'
    });
  }

  if (
    cmd.snapshot.targetListVersion !== null &&
    (!Number.isInteger(cmd.snapshot.targetListVersion) || cmd.snapshot.targetListVersion < 1)
  ) {
    errors.push({
      field: 'snapshot.targetListVersion',
      code: 'INVALID_VERSION',
      message: 'targetListVersion phải là null hoặc số nguyên >= 1.'
    });
  }

  const seenSourceIds = new Set<Id>();
  for (let i = 0; i < cmd.snapshot.sourceListVersions.length; i += 1) {
    const entry = cmd.snapshot.sourceListVersions[i]!;
    if (!isUuid(entry.listId)) {
      errors.push({
        field: `snapshot.sourceListVersions[${i}].listId`,
        code: 'INVALID_UUID',
        message: 'listId phải là UUID hợp lệ.'
      });
    } else if (seenSourceIds.has(entry.listId)) {
      errors.push({
        field: `snapshot.sourceListVersions[${i}].listId`,
        code: 'DUPLICATE_LIST_ID',
        message: 'sourceListVersions không được trùng listId.'
      });
    } else {
      seenSourceIds.add(entry.listId);
    }

    if (!Number.isInteger(entry.version) || entry.version < 1) {
      errors.push({
        field: `snapshot.sourceListVersions[${i}].version`,
        code: 'INVALID_VERSION',
        message: 'version phải là số nguyên >= 1.'
      });
    }
  }

  if (typeof cmd.previewFingerprint !== 'string' || !FINGERPRINT_REGEX.test(cmd.previewFingerprint)) {
    errors.push({
      field: 'previewFingerprint',
      code: 'INVALID_FINGERPRINT',
      message: 'previewFingerprint phải có dạng sha256:<64 hex>.'
    });
  }

  if (errors.length > 0) {
    throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu xác nhận sinh danh sách.', errors);
  }

  return {
    target,
    snapshot: {
      planVersion: cmd.snapshot.planVersion,
      inventoryVersion: cmd.snapshot.inventoryVersion,
      businessDate: validBusinessDate,
      targetListVersion: cmd.snapshot.targetListVersion,
      sourceListVersions: normalizeSourceListVersions(cmd.snapshot.sourceListVersions)
    },
    previewFingerprint: cmd.previewFingerprint
  };
}

/**
 * Computes canonical SHA-256 `previewFingerprint` per H3:
 * `sha256(canonical(scopeId, planId, target, businessDate, planVersion, inventoryVersion,
 *   sourceListVersions, targetListVersion, refs/revisions, eligibilityStamps, changes))`
 * Excludes `capturedAt` / timestamps.
 */
export function computePreviewFingerprint(input: PreviewFingerprintInput): string {
  const sortedSourceVersions = normalizeSourceListVersions(input.sourceListVersions);

  const sortedRefs = [...input.refs]
    .map((r) => ({
      dishId: r.dishId,
      recipeVersionId: r.recipeVersionId,
      candidateId: r.candidateId,
      recipeVersion: r.recipeVersion,
      revisionNo: r.revisionNo
    }))
    .sort((a, b) => (a.dishId < b.dishId ? -1 : a.dishId > b.dishId ? 1 : 0));

  const stampMap = new Map<string, {
    readonly kind: EligibilityStamp['kind'];
    readonly id: Id;
    readonly version: Version;
    readonly grantVersion: Version | null;
    readonly membershipVersion: Version | null;
  }>();
  for (const s of input.eligibilityStamps) {
    const normalized = {
      kind: s.kind,
      id: s.id,
      version: s.version,
      grantVersion: s.grantVersion ?? null,
      membershipVersion: s.membershipVersion ?? null
    };
    const key = `${normalized.kind}|${normalized.id}|${normalized.version}|${normalized.grantVersion ?? ''}|${normalized.membershipVersion ?? ''}`;
    stampMap.set(key, normalized);
  }
  const sortedStamps = Array.from(stampMap.values()).sort((a, b) => {
    if (a.kind !== b.kind) {
      return a.kind < b.kind ? -1 : 1;
    }
    if (a.id !== b.id) {
      return a.id < b.id ? -1 : 1;
    }
    return a.version - b.version;
  });

  const sortedChanges = [...input.changes].sort(compareShortageChanges);

  return canonicalHash(
    {
      scopeId: input.scopeId,
      planId: input.planId,
      target: input.target,
      businessDate: input.businessDate,
      planVersion: input.planVersion,
      inventoryVersion: input.inventoryVersion,
      targetListVersion: input.targetListVersion,
      sourceListVersions: sortedSourceVersions,
      refs: sortedRefs,
      eligibilityStamps: sortedStamps,
      changes: sortedChanges
    },
    { normalizeDecimalStrings: true }
  );
}

/**
 * Computes canonical SHA-256 `requestHash` for E2 `confirmMissingGeneration` per H3 & H5.
 * Distinct from `previewFingerprint` and independent of current DB state.
 */
export function computeConfirmMissingGenerationRequestHash(
  scopeId: Id,
  planId: Id,
  cmd: ConfirmMissingGenerationCommand
): string {
  const sortedSourceVersions = normalizeSourceListVersions(cmd.snapshot.sourceListVersions);

  return computeRequestHash({
    method: 'POST',
    operationId: 'confirmMissingGeneration',
    scopeId,
    pathParams: { scopeId, planId },
    body: {
      target: cmd.target,
      snapshot: {
        planVersion: cmd.snapshot.planVersion,
        inventoryVersion: cmd.snapshot.inventoryVersion,
        businessDate: cmd.snapshot.businessDate,
        targetListVersion: cmd.snapshot.targetListVersion,
        sourceListVersions: sortedSourceVersions
      },
      previewFingerprint: cmd.previewFingerprint,
      confirmed: cmd.confirmed
    }
  });
}

export function snapshotsMatch(a: ShortageSnapshot, b: ShortageSnapshot): boolean {
  if (
    a.planVersion !== b.planVersion ||
    a.inventoryVersion !== b.inventoryVersion ||
    a.businessDate !== b.businessDate ||
    a.targetListVersion !== b.targetListVersion
  ) {
    return false;
  }

  const listA = normalizeSourceListVersions(a.sourceListVersions);
  const listB = normalizeSourceListVersions(b.sourceListVersions);
  if (listA.length !== listB.length) {
    return false;
  }
  for (let i = 0; i < listA.length; i += 1) {
    if (listA[i]!.listId !== listB[i]!.listId || listA[i]!.version !== listB[i]!.version) {
      return false;
    }
  }
  return true;
}
