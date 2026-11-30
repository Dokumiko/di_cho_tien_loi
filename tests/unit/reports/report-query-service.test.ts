import { describe, expect, it } from 'vitest';
import type { IAccessGuard } from '../../../src/contracts/access.js';
import type { Caller, ScopeAccess } from '../../../src/contracts/common.js';
import { AppError } from '../../../src/contracts/errors.js';
import {
  ReportSourceQueryError,
  type FoodReportReadRepository,
  type ReportRawRows
} from '../../../src/contracts/reports.js';
import { ReportQueryService } from '../../../src/application/reports/report-query-service.js';
import {
  buildFoodReportView,
  computePeriodStart,
  normalizeReportFilter
} from '../../../src/domain/reports/report-aggregator.js';
import { FixedClock } from '../../helpers/fixed-clock.js';

const SCOPE_ID = '40000000-0000-4000-8000-000000000001';
const FOOD_ID = '30000000-0000-4000-8000-000000000003';
const CAT_ID = '40000000-0000-4000-8000-000000000004';
const UNIT_G = '30000000-0000-4000-8000-000000000004';
const UNIT_ML = '30000000-0000-4000-8000-000000000005';
const LOT_ID = '40000000-0000-4000-8000-000000000005';

const CALLER: Caller = {
  accountId: '10000000-0000-4000-8000-000000000001',
  sessionRef: '10000000-0000-4000-8000-000000000002',
  role: 'USER',
  csrfToken: 'test-csrf'
};

const ACCESS: ScopeAccess = {
  scopeId: SCOPE_ID,
  accountId: CALLER.accountId,
  scopeType: 'PERSONAL',
  purpose: 'USER_REQUEST',
  permission: 'READ',
  isLeader: false
};

describe('Report aggregator & ReportQueryService unit tests (UC-13, F1, SQ-13, DB-T09)', () => {
  it('computes periodStart for DAY, WEEK (Monday-start), and MONTH buckets', () => {
    // 2026-11-22 is Sunday -> Monday is 2026-11-16
    expect(computePeriodStart('2026-11-22', 'DAY')).toBe('2026-11-22');
    expect(computePeriodStart('2026-11-22', 'WEEK')).toBe('2026-11-16');
    expect(computePeriodStart('2026-11-22', 'MONTH')).toBe('2026-11-01');

    // 2026-11-16 is Monday -> stays 2026-11-16
    expect(computePeriodStart('2026-11-16', 'WEEK')).toBe('2026-11-16');
    // 2026-11-18 is Wednesday -> Monday is 2026-11-16
    expect(computePeriodStart('2026-11-18', 'WEEK')).toBe('2026-11-16');
  });

  it('rejects invalid date range, bad dates, and invalid enum/UUID filters with 422', () => {
    expect(() =>
      normalizeReportFilter({ fromDate: '2026-11-30', toDate: '2026-11-01' })
    ).toThrow(AppError);

    try {
      normalizeReportFilter({
        fromDate: '2026-11-30',
        toDate: '2026-11-01',
        categoryId: 'not-a-uuid',
        bucket: 'YEAR' as never
      });
      expect.fail('Expected validation error');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      const appErr = err as AppError;
      expect(appErr.statusCode).toBe(422);
      expect(appErr.code).toBe('VALIDATION_FAILED');
      expect(appErr.fieldErrors?.length).toBeGreaterThanOrEqual(3);
    }
  });

  it('separates purchases, used, expiredDiscard, signed correction, and overdue at asOf without cross-unit summing (DB-T09)', () => {
    const filter = normalizeReportFilter({
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      bucket: 'MONTH',
      reportType: 'ALL'
    });

    const raw: ReportRawRows = {
      purchases: [
        {
          occurredAt: '2026-11-19T17:30:00.000Z', // 2026-11-20 00:30 VN
          foodId: FOOD_ID,
          name: 'Cà chua',
          categoryId: CAT_ID,
          fromUnitId: UNIT_G,
          standardUnitId: UNIT_G,
          quantity: '0.5',
          factor: '1000'
        },
        // Different unit (ml) for same category/food should never be summed with g
        {
          occurredAt: '2026-11-20T02:00:00.000Z',
          foodId: FOOD_ID,
          name: 'Cà chua',
          categoryId: CAT_ID,
          fromUnitId: UNIT_ML,
          standardUnitId: UNIT_ML,
          quantity: '250',
          factor: '1'
        }
      ],
      movements: [
        {
          changeType: 'USE',
          occurredAt: '2026-11-20T05:00:00.000Z',
          foodId: FOOD_ID,
          name: 'Cà chua',
          categoryId: CAT_ID,
          fromUnitId: UNIT_G,
          standardUnitId: UNIT_G,
          quantityDelta: '-200',
          factor: '1'
        },
        {
          changeType: 'EXPIRED_DISCARD',
          occurredAt: '2026-11-21T05:00:00.000Z',
          foodId: FOOD_ID,
          name: 'Cà chua',
          categoryId: CAT_ID,
          fromUnitId: UNIT_G,
          standardUnitId: UNIT_G,
          quantityDelta: '-100',
          factor: '1'
        },
        {
          changeType: 'CORRECTION',
          occurredAt: '2026-11-21T06:00:00.000Z',
          foodId: FOOD_ID,
          name: 'Cà chua',
          categoryId: CAT_ID,
          fromUnitId: UNIT_G,
          standardUnitId: UNIT_G,
          quantityDelta: '50',
          factor: '1'
        }
      ],
      overdueLots: [
        {
          lotId: LOT_ID,
          foodId: FOOD_ID,
          categoryId: CAT_ID,
          expiryDate: '2026-11-21',
          fromUnitId: UNIT_G,
          standardUnitId: UNIT_G,
          balance: '250',
          factor: '1'
        }
      ]
    };

    const view = buildFoodReportView(SCOPE_ID, filter, '2026-11-22T03:00:00.000Z', raw);
    expect(view.hasPeriodData).toBe(true);
    expect(view.purchases).toHaveLength(2); // g and ml kept separate
    expect(view.purchases.find((p) => p.unitId === UNIT_G)?.quantity).toBe('500');
    expect(view.purchases.find((p) => p.unitId === UNIT_ML)?.quantity).toBe('250');
    expect(view.used).toHaveLength(1);
    expect(view.used[0]?.quantity).toBe('200');
    expect(view.expiredDiscard).toHaveLength(1);
    expect(view.expiredDiscard[0]?.quantity).toBe('100');
    expect(view.otherMovements).toHaveLength(1);
    expect(view.otherMovements[0]?.type).toBe('CORRECTION');
    expect(view.otherMovements[0]?.quantity).toBe('50');
    expect(view.overdueStillInStock).toHaveLength(1);
    expect(view.overdueStillInStock[0]?.remainingQuantity).toBe('250');
  });

  it('sets hasPeriodData=false for OVERDUE tab even when overdue rows exist', () => {
    const filter = normalizeReportFilter({
      fromDate: '2026-11-01',
      toDate: '2026-11-30',
      reportType: 'OVERDUE'
    });
    const raw: ReportRawRows = {
      purchases: [],
      movements: [],
      overdueLots: [
        {
          lotId: LOT_ID,
          foodId: FOOD_ID,
          categoryId: CAT_ID,
          expiryDate: '2026-11-21',
          fromUnitId: UNIT_G,
          standardUnitId: UNIT_G,
          balance: '250',
          factor: '1'
        }
      ]
    };

    const view = buildFoodReportView(SCOPE_ID, filter, '2026-11-22T03:00:00.000Z', raw);
    expect(view.hasPeriodData).toBe(false);
    expect(view.overdueStillInStock).toHaveLength(1);
    expect(view.purchases).toHaveLength(0);
    expect(view.used).toHaveLength(0);
    expect(view.expiredDiscard).toHaveLength(0);
    expect(view.otherMovements).toHaveLength(0);
  });

  it('translates repository QUERY_FAILED into 503 REPORT_SOURCE_UNAVAILABLE (never fake zeros)', async () => {
    const stubGuard = {
      authorize: async () => ACCESS
    } as unknown as IAccessGuard;

    const failingRepo: FoodReportReadRepository = {
      read: async () => {
        throw new ReportSourceQueryError('DB connection dropped');
      }
    };

    const service = new ReportQueryService(
      stubGuard,
      failingRepo,
      new FixedClock('2026-11-22T03:00:00.000Z')
    );

    await expect(
      service.get(CALLER, SCOPE_ID, {
        fromDate: '2026-11-01',
        toDate: '2026-11-30'
      })
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'REPORT_SOURCE_UNAVAILABLE'
    });
  });
});
