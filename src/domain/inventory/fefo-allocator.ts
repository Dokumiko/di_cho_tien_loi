import { Decimal } from 'decimal.js';
import type { BusinessDate, Id } from '../../contracts/common.js';
import type {
  FefoAllocationDetail,
  FefoAllocationResult,
  FefoNeed,
  LotAllocation,
  LotView,
  UseShortage
} from '../../contracts/inventory.js';
import { assertValidBusinessDate } from '../shared/clock.js';
import {
  ceilShortage6,
  ExactDecimal,
  type ExactDecimalValue,
  formatCanonicalDecimal,
  parseDecimalInput,
  STORAGE_SCALE
} from '../shared/decimal.js';
import { formatStandardQuantityDecimal, formatStorageDecimal6 } from './lot.js';

/**
 * Pure stateless FEFO allocator (TKCT-BT-1.0, H2, CD-02, SQ-07b, CSDL §6.1).
 *
 * Rules:
 * - Only lots with `quantity > 0`, `foodId != null`, `standardUnitId != null`,
 *   `standardQuantity > 0`, and `expiryDate >= date` are eligible (`expiryDate = date` IS usable;
 *   `expiryDate < date` is excluded).
 * - Deterministic FEFO sort order: `(expiryDate ASC, createdAt ASC, lotId ASC)`.
 * - Needs are grouped by `(foodId, standardUnitId)` — never summing across incompatible units.
 * - Operates strictly on cloned working balances; never mutates input `lots` or `needs`.
 * - Allocations are returned in each lot's original unit (`NUMERIC(18,6)` string) with
 *   `expectedLotVersion` copied from the snapshot lot; shortages are ceiled to 6 decimals
 *   (`ceil(missing * 10^6) / 10^6`) in `standardUnitId`.
 */

interface WorkingLot {
  readonly lot: LotView;
  readonly factor: ExactDecimalValue;
  remainingOriginal: ExactDecimalValue;
  remainingStandard: ExactDecimalValue;
}

interface GroupedNeed {
  readonly foodId: Id;
  readonly standardUnitId: Id;
  totalStandard: ExactDecimalValue;
}

function compareInstantAsc(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) {
    return ta - tb;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareLotsFefo(a: LotView, b: LotView): number {
  if (a.expiryDate !== b.expiryDate) {
    return a.expiryDate < b.expiryDate ? -1 : 1;
  }
  const createdCmp = compareInstantAsc(a.createdAt, b.createdAt);
  if (createdCmp !== 0) {
    return createdCmp;
  }
  return a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0;
}

export function isLotEligibleForDate(lot: LotView, businessDate: BusinessDate): boolean {
  if (lot.expiryDate < businessDate) {
    return false;
  }
  const qty = new ExactDecimal(lot.quantity);
  return qty.gt(0);
}

export function sortLotsFefo(lots: readonly LotView[]): LotView[] {
  return [...lots].sort(compareLotsFefo);
}

export class FefoAllocator {
  allocate(
    needs: readonly FefoNeed[],
    lots: readonly LotView[],
    date: BusinessDate
  ): FefoAllocationResult {
    const businessDate = assertValidBusinessDate(date, 'date');

    // 1. Group needs by (foodId, standardUnitId) preserving first-seen order.
    const groupedMap = new Map<string, GroupedNeed>();
    const groupedList: GroupedNeed[] = [];

    for (let i = 0; i < needs.length; i += 1) {
      const need = needs[i]!;
      const stdQty = parseDecimalInput(need.standardQuantity, `needs[${i}].quantity`, {
        allowZero: false,
        allowNegative: false
      });

      const key = `${need.foodId}::${need.standardUnitId}`;
      const existing = groupedMap.get(key);
      if (existing) {
        existing.totalStandard = existing.totalStandard.plus(stdQty);
      } else {
        const entry: GroupedNeed = {
          foodId: need.foodId,
          standardUnitId: need.standardUnitId,
          totalStandard: stdQty
        };
        groupedMap.set(key, entry);
        groupedList.push(entry);
      }
    }

    // 2. Clone working state for all lots and index eligible lots in FEFO order.
    const workingByLotId = new Map<Id, WorkingLot>();
    const eligibleWorkingLots: WorkingLot[] = [];

    for (const lot of lots) {
      const origQty = new ExactDecimal(lot.quantity);
      const stdQty = lot.standardQuantity !== null ? new ExactDecimal(lot.standardQuantity) : null;

      let factor: ExactDecimalValue;
      if (lot.unitId === lot.standardUnitId) {
        factor = new ExactDecimal(1);
      } else if (origQty.gt(0) && stdQty !== null && stdQty.gt(0)) {
        factor = stdQty.div(origQty);
      } else {
        factor = new ExactDecimal(0);
      }

      const working: WorkingLot = {
        lot,
        factor,
        remainingOriginal: origQty,
        remainingStandard: stdQty ?? new ExactDecimal(0)
      };
      workingByLotId.set(lot.lotId, working);

      if (
        lot.foodId !== null &&
        lot.standardUnitId !== null &&
        stdQty !== null &&
        origQty.gt(0) &&
        stdQty.gt(0) &&
        factor.gt(0) &&
        lot.expiryDate >= businessDate
      ) {
        eligibleWorkingLots.push(working);
      }
    }

    eligibleWorkingLots.sort((a, b) => compareLotsFefo(a.lot, b.lot));

    // 3. Allocate FEFO for each (foodId, standardUnitId) need group.
    const allocations: LotAllocation[] = [];
    const detailedAllocations: FefoAllocationDetail[] = [];
    const shortages: UseShortage[] = [];
    const exactShortages: UseShortage[] = [];

    for (const group of groupedList) {
      let remainingNeedStd = group.totalStandard;

      for (const working of eligibleWorkingLots) {
        if (remainingNeedStd.lte(0)) {
          break;
        }
        if (
          working.lot.foodId !== group.foodId ||
          working.lot.standardUnitId !== group.standardUnitId ||
          working.remainingStandard.lte(0) ||
          working.remainingOriginal.lte(0)
        ) {
          continue;
        }

        let takeOrig: ExactDecimalValue;
        let actualTakeStd: ExactDecimalValue;

        if (remainingNeedStd.gte(working.remainingStandard)) {
          // Consume entire remaining lot balance without rounding drift.
          takeOrig = working.remainingOriginal;
          actualTakeStd = working.remainingStandard;
          working.remainingOriginal = new ExactDecimal(0);
          working.remainingStandard = new ExactDecimal(0);
        } else {
          // Partial consumption in lot's original unit, rounded UP to 6 storage decimals.
          // HALF_UP could round the take below the need (e.g. 200 g / 60 g-per-unit = 3.3333…)
          // and leave a phantom shortage; ROUND_UP over-takes at most 1e-6 lot unit, still capped below.
          const rawOrig = remainingNeedStd.div(working.factor);
          let roundedOrig = rawOrig.toDecimalPlaces(STORAGE_SCALE, Decimal.ROUND_UP);
          if (roundedOrig.gt(working.remainingOriginal)) {
            roundedOrig = working.remainingOriginal;
          }
          if (roundedOrig.lte(0)) {
            // Too small to express as a non-zero NUMERIC(18,6) movement in lot's unit.
            continue;
          }

          takeOrig = roundedOrig;
          actualTakeStd = takeOrig.mul(working.factor);
          working.remainingOriginal = working.remainingOriginal.minus(takeOrig);
          working.remainingStandard = working.remainingOriginal.mul(working.factor);
        }

        const formattedOrig = formatStorageDecimal6(takeOrig.toFixed());
        const formattedStd = formatStandardQuantityDecimal(actualTakeStd.toFixed()) ?? '0';

        allocations.push({
          lotId: working.lot.lotId,
          expectedLotVersion: working.lot.version,
          quantity: formattedOrig
        });

        detailedAllocations.push({
          lotId: working.lot.lotId,
          expectedLotVersion: working.lot.version,
          quantity: formattedOrig,
          foodId: group.foodId,
          unitId: working.lot.unitId,
          standardUnitId: group.standardUnitId,
          standardQuantity: formattedStd
        });

        remainingNeedStd = remainingNeedStd.minus(actualTakeStd);
        if (remainingNeedStd.lt(0)) {
          remainingNeedStd = new ExactDecimal(0);
        }
      }

      if (remainingNeedStd.gt(0)) {
        const ceiled = ceilShortage6(remainingNeedStd, 'shortages');
        shortages.push({
          foodId: group.foodId,
          quantity: formatStorageDecimal6(ceiled),
          unitId: group.standardUnitId
        });
        exactShortages.push({
          foodId: group.foodId,
          quantity: formatCanonicalDecimal(remainingNeedStd),
          unitId: group.standardUnitId
        });
      }
    }

    // 4. Construct cloned remainingLots for multi-day / downstream planning reuse.
    const remainingLots: LotView[] = lots.map((lot) => {
      const working = workingByLotId.get(lot.lotId);
      if (!working) {
        return { ...lot };
      }
      const nextOrig = formatCanonicalDecimal(working.remainingOriginal);
      const nextStd =
        lot.standardQuantity !== null
          ? formatStandardQuantityDecimal(working.remainingStandard.toFixed())
          : null;
      return {
        ...lot,
        quantity: nextOrig,
        standardQuantity: nextStd
      };
    });

    return {
      allocations,
      detailedAllocations,
      shortages,
      exactShortages,
      remainingLots
    };
  }
}
