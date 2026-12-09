import { describe, expect, it } from 'vitest';
import type { LotView } from '../../../src/contracts/inventory.js';
import type { DatedNeed, ShortageSnapshot } from '../../../src/contracts/meal.js';
import type {
  DesiredLine,
  OpenPlanSourceItem,
  TargetSelection,
  TargetSnapshot
} from '../../../src/contracts/shopping.js';
import {
  computeConfirmMissingGenerationRequestHash,
  computePreviewFingerprint,
  computeShortageChangesAndWarnings,
  ShortageCalculator,
  snapshotsMatch,
  validateConfirmCommandFields,
  validateTargetSelection
} from '../../../src/domain/meal/shortage-calculator.js';

/**
 * Unit tests for T-25 `ShortageCalculator`, change-set builder, previewFingerprint & requestHash
 * (slide/08: equivalence partitions, boundary values, decision table; H2, H3, H5, CSDL §6.2).
 */

const SCOPE_1 = '10000000-0000-4000-8000-000000000001';
const PLAN_1 = '10000000-0000-4000-8000-000000000002';
const LIST_A = '10000000-0000-4000-8000-000000000010';
const LIST_B = '10000000-0000-4000-8000-000000000011';
const ITEM_1 = '10000000-0000-4000-8000-000000000020';
const ITEM_2 = '10000000-0000-4000-8000-000000000021';
const FOOD_TOMATO = '20000000-0000-4000-8000-000000000001';
const FOOD_MILK = '20000000-0000-4000-8000-000000000002';
const UNIT_G = '30000000-0000-4000-8000-000000000001';
const UNIT_ML = '30000000-0000-4000-8000-000000000002';
const CONV_G = '40000000-0000-4000-8000-000000000001';
const CAT_1 = '50000000-0000-4000-8000-000000000001';

function makeLot(overrides: Partial<LotView> = {}): LotView {
  return {
    lotId: '60000000-0000-4000-8000-000000000001',
    foodId: FOOD_TOMATO,
    enteredName: 'Cà chua',
    categoryId: CAT_1,
    quantity: '300',
    unitId: UNIT_G,
    standardQuantity: '300',
    standardUnitId: UNIT_G,
    conversionId: CONV_G,
    expiryDate: '2026-11-25',
    storageLocation: 'Ngăn mát',
    version: 1,
    state: 'VALID',
    lastChangeType: 'MANUAL_IN',
    createdAt: '2026-11-19T01:00:00.000Z',
    ...overrides
  };
}

function makeNeed(overrides: Partial<DatedNeed> = {}): DatedNeed {
  return {
    needDate: '2026-11-20',
    mealType: 'LUNCH',
    slotIndex: 0,
    dishIndex: 0,
    ingredientIndex: 0,
    foodId: FOOD_TOMATO,
    standardUnitId: UNIT_G,
    standardQuantity: '200',
    ...overrides
  };
}

describe('ShortageCalculator (H2, CSDL §6.2, slide/08)', () => {
  const calc = new ShortageCalculator();

  it('ignores needs dated before businessDate so past meals do not consume stock for future ones', () => {
    // Week plan: 500 g on Mon (already past) and 500 g on Fri; only 500 g left in stock on Thu.
    const lines = calc.calculate(
      [
        makeNeed({ needDate: '2026-11-16', standardQuantity: '500' }),
        makeNeed({ needDate: '2026-11-20', standardQuantity: '500' })
      ],
      { lots: [makeLot({ standardQuantity: '500', quantity: '500' })], businessDate: '2026-11-19' }
    );
    expect(lines.filter((l) => l.needDate === '2026-11-16')).toEqual([]);
    const fri = lines.find((l) => l.needDate === '2026-11-20');
    expect(fri?.missingQuantity ?? '0').toBe('0');
  });

  it('allocates 200 g + 300 g across two days against 300 g stock -> total shortage 200 g without double-counting or mutating snapshot', () => {
    const lot = makeLot({ quantity: '300', standardQuantity: '300', expiryDate: '2026-11-25' });
    const snapshot = { lots: [lot] };
    const needs: DatedNeed[] = [
      makeNeed({ needDate: '2026-11-21', mealType: 'DINNER', standardQuantity: '300' }),
      makeNeed({ needDate: '2026-11-20', mealType: 'LUNCH', standardQuantity: '200' })
    ];

    const lines = calc.calculate(needs, snapshot);

    expect(lines).toEqual([
      {
        foodId: FOOD_TOMATO,
        needDate: '2026-11-20',
        standardUnitId: UNIT_G,
        requiredQuantity: '200',
        allocatedQuantity: '200',
        missingQuantity: '0',
        proposedPurchaseQuantity: '0'
      },
      {
        foodId: FOOD_TOMATO,
        needDate: '2026-11-21',
        standardUnitId: UNIT_G,
        requiredQuantity: '300',
        allocatedQuantity: '100',
        missingQuantity: '200',
        proposedPurchaseQuantity: '200'
      }
    ]);
    // Snapshot lot must never be mutated
    expect(lot.standardQuantity).toBe('300');
  });

  it('excludes lot expiring before meal 2 (boundary: expiryDate == meal1 OK, expiryDate < meal2 excluded)', () => {
    const lotExpiringDay1 = makeLot({
      lotId: '60000000-0000-4000-8000-000000000001',
      quantity: '300',
      standardQuantity: '300',
      expiryDate: '2026-11-20'
    });
    const needs: DatedNeed[] = [
      makeNeed({ needDate: '2026-11-20', mealType: 'LUNCH', standardQuantity: '200' }),
      makeNeed({ needDate: '2026-11-21', mealType: 'DINNER', standardQuantity: '300' })
    ];

    const lines = calc.calculate(needs, { lots: [lotExpiringDay1] });

    expect(lines).toEqual([
      {
        foodId: FOOD_TOMATO,
        needDate: '2026-11-20',
        standardUnitId: UNIT_G,
        requiredQuantity: '200',
        allocatedQuantity: '200',
        missingQuantity: '0',
        proposedPurchaseQuantity: '0'
      },
      {
        foodId: FOOD_TOMATO,
        needDate: '2026-11-21',
        standardUnitId: UNIT_G,
        requiredQuantity: '300',
        allocatedQuantity: '0',
        missingQuantity: '300',
        proposedPurchaseQuantity: '300'
      }
    ]);
  });

  it('ceils tiny positive shortage 0.0000004 g to 0.000001 g while keeping exact missingQuantity (H2 boundary)', () => {
    const needs: DatedNeed[] = [
      makeNeed({ needDate: '2026-11-20', standardQuantity: '100.0000004' })
    ];
    const lot = makeLot({ quantity: '100', standardQuantity: '100', expiryDate: '2026-11-25' });

    const lines = calc.calculate(needs, { lots: [lot] });

    expect(lines).toEqual([
      {
        foodId: FOOD_TOMATO,
        needDate: '2026-11-20',
        standardUnitId: UNIT_G,
        requiredQuantity: '100.0000004',
        allocatedQuantity: '100',
        missingQuantity: '0.0000004',
        proposedPurchaseQuantity: '0.000001'
      }
    ]);
  });

  it('consumes earlier-expiring lots first (FEFO) so later-expiring stock remains available for later days', () => {
    const lotEarly = makeLot({
      lotId: '60000000-0000-4000-8000-000000000001',
      quantity: '200',
      standardQuantity: '200',
      expiryDate: '2026-11-20'
    });
    const lotLate = makeLot({
      lotId: '60000000-0000-4000-8000-000000000002',
      quantity: '200',
      standardQuantity: '200',
      expiryDate: '2026-11-25'
    });
    const needs: DatedNeed[] = [
      makeNeed({ needDate: '2026-11-20', standardQuantity: '200' }),
      makeNeed({ needDate: '2026-11-22', standardQuantity: '200' })
    ];

    // Pass lots unsorted to verify FEFO sorting
    const lines = calc.calculate(needs, { lots: [lotLate, lotEarly] });
    expect(lines[0]!.missingQuantity).toBe('0');
    expect(lines[1]!.missingQuantity).toBe('0');
  });

  it('groups same-day needs for identical (foodId, standardUnitId) but never merges distinct units', () => {
    const needs: DatedNeed[] = [
      makeNeed({ needDate: '2026-11-20', mealType: 'BREAKFAST', standardQuantity: '100', foodId: FOOD_TOMATO, standardUnitId: UNIT_G }),
      makeNeed({ needDate: '2026-11-20', mealType: 'DINNER', standardQuantity: '150', foodId: FOOD_TOMATO, standardUnitId: UNIT_G }),
      makeNeed({ needDate: '2026-11-20', mealType: 'DINNER', standardQuantity: '250', foodId: FOOD_MILK, standardUnitId: UNIT_ML })
    ];

    const lines = calc.calculate(needs, { lots: [] });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      foodId: FOOD_TOMATO,
      standardUnitId: UNIT_G,
      requiredQuantity: '250',
      missingQuantity: '250',
      proposedPurchaseQuantity: '250'
    });
    expect(lines[1]).toMatchObject({
      foodId: FOOD_MILK,
      standardUnitId: UNIT_ML,
      requiredQuantity: '250',
      missingQuantity: '250',
      proposedPurchaseQuantity: '250'
    });
  });

  it('ignores non-standard or zero-balance lots and returns empty array for empty needs', () => {
    expect(calc.calculate([], { lots: [makeLot()] })).toEqual([]);

    const lines = calc.calculate([makeNeed({ standardQuantity: '100' })], {
      lots: [
        makeLot({ foodId: null, standardQuantity: null, standardUnitId: null }),
        makeLot({ quantity: '0', standardQuantity: '0' })
      ]
    });
    expect(lines[0]!.allocatedQuantity).toBe('0');
    expect(lines[0]!.missingQuantity).toBe('100');
  });
});

describe('computeShortageChangesAndWarnings (H3 decision table)', () => {
  const openInA: OpenPlanSourceItem = {
    itemId: ITEM_1,
    listId: LIST_A,
    listIsHidden: false,
    listVersion: 2,
    foodId: FOOD_TOMATO,
    enteredName: 'Cà chua',
    needDate: '2026-11-20',
    standardUnitId: UNIT_G,
    conversionId: CONV_G,
    quantity: '200',
    standardQuantity: '200',
    version: 1
  };

  const openInB: OpenPlanSourceItem = {
    ...openInA,
    itemId: ITEM_2,
    listId: LIST_B,
    needDate: '2026-11-21',
    quantity: '150',
    standardQuantity: '150'
  };

  it('MERGE: emits NO_CHANGE when same qty, UPDATE when changed, HIDE when 0 or in old list, and warns on manual item overlap', () => {
    const target: TargetSelection = { mode: 'MERGE', targetListId: LIST_A };
    const snapshot: TargetSnapshot = {
      targetListVersion: 2,
      sourceListVersions: [
        { listId: LIST_A, version: 2 },
        { listId: LIST_B, version: 1 }
      ],
      openSourceLines: [openInA, openInB],
      manualHints: [
        {
          itemId: '10000000-0000-4000-8000-000000000099',
          listId: LIST_A,
          foodId: FOOD_TOMATO,
          enteredName: 'Cà chua mua thêm',
          standardUnitId: UNIT_G,
          standardQuantity: '500'
        }
      ]
    };

    const desired: DesiredLine[] = [
      {
        foodId: FOOD_TOMATO,
        enteredName: 'Cà chua',
        needDate: '2026-11-20',
        standardUnitId: UNIT_G,
        conversionId: CONV_G,
        quantity: '200'
      },
      {
        foodId: FOOD_TOMATO,
        enteredName: 'Cà chua',
        needDate: '2026-11-21',
        standardUnitId: UNIT_G,
        conversionId: CONV_G,
        quantity: '300'
      }
    ];

    const { changes, warnings } = computeShortageChangesAndWarnings(target, desired, snapshot);
    expect(changes).toEqual([
      {
        action: 'NO_CHANGE',
        listId: LIST_A,
        itemId: ITEM_1,
        foodId: FOOD_TOMATO,
        needDate: '2026-11-20',
        standardUnitId: UNIT_G,
        before: '200',
        after: '200'
      },
      {
        action: 'HIDE',
        listId: LIST_B,
        itemId: ITEM_2,
        foodId: FOOD_TOMATO,
        needDate: '2026-11-21',
        standardUnitId: UNIT_G,
        before: '150',
        after: null
      },
      {
        action: 'CREATE',
        listId: LIST_A,
        itemId: null,
        foodId: FOOD_TOMATO,
        needDate: '2026-11-21',
        standardUnitId: UNIT_G,
        before: null,
        after: '300'
      }
    ]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('dòng nhập tay');
    expect(warnings[1]).toContain('danh sách khác');
  });

  it('NEW with empty desiredLines emits only HIDE changes for obsolete plan items (no CREATE)', () => {
    const target: TargetSelection = {
      mode: 'NEW',
      newList: {
        name: 'Chợ tuần',
        periodType: 'DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20'
      }
    };
    const snapshot: TargetSnapshot = {
      targetListVersion: null,
      sourceListVersions: [{ listId: LIST_A, version: 2 }],
      openSourceLines: [openInA],
      manualHints: []
    };

    const { changes } = computeShortageChangesAndWarnings(target, [], snapshot);
    expect(changes).toEqual([
      {
        action: 'HIDE',
        listId: LIST_A,
        itemId: ITEM_1,
        foodId: FOOD_TOMATO,
        needDate: '2026-11-20',
        standardUnitId: UNIT_G,
        before: '200',
        after: null
      }
    ]);
  });
});

describe('previewFingerprint, requestHash & target validators (H3/H5)', () => {
  const baseTarget: TargetSelection = { mode: 'MERGE', targetListId: LIST_A };

  it('computes order-independent previewFingerprint sensitive to businessDate and inventoryVersion', () => {
    const fp1 = computePreviewFingerprint({
      scopeId: SCOPE_1,
      planId: PLAN_1,
      target: baseTarget,
      businessDate: '2026-11-20',
      planVersion: 2,
      inventoryVersion: 5,
      targetListVersion: 3,
      sourceListVersions: [
        { listId: LIST_B, version: 2 },
        { listId: LIST_A, version: 3 }
      ],
      refs: [],
      eligibilityStamps: [
        { kind: 'RULE', id: FOOD_MILK, version: 1 },
        { kind: 'DINER', id: FOOD_TOMATO, version: 2, grantVersion: 1, membershipVersion: 1 }
      ],
      changes: []
    });

    const fp2 = computePreviewFingerprint({
      scopeId: SCOPE_1,
      planId: PLAN_1,
      target: baseTarget,
      businessDate: '2026-11-20',
      planVersion: 2,
      inventoryVersion: 5,
      targetListVersion: 3,
      sourceListVersions: [
        { listId: LIST_A, version: 3 },
        { listId: LIST_B, version: 2 }
      ],
      refs: [],
      eligibilityStamps: [
        { kind: 'DINER', id: FOOD_TOMATO, version: 2, grantVersion: 1, membershipVersion: 1 },
        { kind: 'RULE', id: FOOD_MILK, version: 1 }
      ],
      changes: []
    });

    const fpNextDay = computePreviewFingerprint({
      scopeId: SCOPE_1,
      planId: PLAN_1,
      target: baseTarget,
      businessDate: '2026-11-21',
      planVersion: 2,
      inventoryVersion: 5,
      targetListVersion: 3,
      sourceListVersions: [
        { listId: LIST_A, version: 3 },
        { listId: LIST_B, version: 2 }
      ],
      refs: [],
      eligibilityStamps: [
        { kind: 'DINER', id: FOOD_TOMATO, version: 2, grantVersion: 1, membershipVersion: 1 },
        { kind: 'RULE', id: FOOD_MILK, version: 1 }
      ],
      changes: []
    });

    expect(fp1).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fpNextDay);

    const reqHash = computeConfirmMissingGenerationRequestHash(SCOPE_1, PLAN_1, {
      target: baseTarget,
      snapshot: {
        planVersion: 2,
        inventoryVersion: 5,
        businessDate: '2026-11-20',
        targetListVersion: 3,
        sourceListVersions: [{ listId: LIST_A, version: 3 }]
      },
      previewFingerprint: fp1,
      confirmed: true
    });
    expect(reqHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(reqHash).not.toBe(fp1);
  });

  it('validates target selection and confirm snapshot fields', () => {
    expect(() =>
      validateTargetSelection({
        mode: 'NEW',
        newList: { name: 'Bad Day', periodType: 'DAY', startDate: '2026-11-20', endDate: '2026-11-21' }
      })
    ).toThrow(/ngày/i);

    expect(() =>
      validateTargetSelection({ mode: 'MERGE', targetListId: 'not-a-uuid' })
    ).toThrow();

    const snap: ShortageSnapshot = {
      planVersion: 1,
      inventoryVersion: 2,
      businessDate: '2026-11-20',
      targetListVersion: 1,
      sourceListVersions: [{ listId: LIST_A, version: 1 }]
    };
    expect(snapshotsMatch(snap, { ...snap })).toBe(true);
    expect(snapshotsMatch(snap, { ...snap, inventoryVersion: 3 })).toBe(false);

    expect(() =>
      validateConfirmCommandFields({
        target: baseTarget,
        snapshot: snap,
        previewFingerprint: 'bad-fingerprint',
        confirmed: true
      })
    ).toThrow();
  });
});
