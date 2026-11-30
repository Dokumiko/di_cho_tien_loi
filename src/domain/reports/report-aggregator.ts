import type { BusinessDate, Id, Instant } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type {
  NormalizedReportFilter,
  OtherMovementRow,
  OtherMovementType,
  OverdueRow,
  RawMovementReportEntry,
  RawOverdueLotEntry,
  RawPurchaseReportEntry,
  ReportBucket,
  ReportBucketRow,
  ReportFilter,
  ReportRawRows,
  ReportType,
  ReportView
} from '../../contracts/reports.js';
import {
  addDaysToBusinessDate,
  businessDateRangeToUtc,
  isValidBusinessDate,
  toBusinessDate
} from '../shared/clock.js';
import { ExactDecimal, formatCanonicalDecimal } from '../shared/decimal.js';
import { isUuid } from '../shared/identifiers.js';

/**
 * Pure report filter validation, period bucketing, and decimal aggregation
 * (TKCT-BT-1.0, UC-13, SQ-13, CSDL §6.3, DB-T09).
 */

const VALID_REPORT_TYPES = new Set<ReportType>([
  'ALL',
  'PURCHASED',
  'USED',
  'EXPIRED_DISCARD',
  'OVERDUE'
]);
const VALID_BUCKETS = new Set<ReportBucket>(['DAY', 'WEEK', 'MONTH']);

export function normalizeReportFilter(input: Partial<ReportFilter>): NormalizedReportFilter {
  const fieldErrors: FieldError[] = [];

  if (!input.fromDate || !isValidBusinessDate(input.fromDate)) {
    fieldErrors.push({
      field: 'fromDate',
      code: 'INVALID_DATE',
      message: 'Từ ngày phải theo định dạng YYYY-MM-DD hợp lệ.'
    });
  }

  if (!input.toDate || !isValidBusinessDate(input.toDate)) {
    fieldErrors.push({
      field: 'toDate',
      code: 'INVALID_DATE',
      message: 'Đến ngày phải theo định dạng YYYY-MM-DD hợp lệ.'
    });
  }

  if (
    input.fromDate &&
    input.toDate &&
    isValidBusinessDate(input.fromDate) &&
    isValidBusinessDate(input.toDate) &&
    input.fromDate > input.toDate
  ) {
    fieldErrors.push({
      field: 'fromDate',
      code: 'INVALID_RANGE',
      message: 'Từ ngày không được sau đến ngày.'
    });
  }

  let categoryId: Id | null = null;
  if (input.categoryId !== undefined && input.categoryId !== '') {
    if (!isUuid(input.categoryId)) {
      fieldErrors.push({
        field: 'categoryId',
        code: 'INVALID_UUID',
        message: 'Mã danh mục không hợp lệ.'
      });
    } else {
      categoryId = input.categoryId;
    }
  }

  let unitId: Id | null = null;
  if (input.unitId !== undefined && input.unitId !== '') {
    if (!isUuid(input.unitId)) {
      fieldErrors.push({
        field: 'unitId',
        code: 'INVALID_UUID',
        message: 'Mã đơn vị không hợp lệ.'
      });
    } else {
      unitId = input.unitId;
    }
  }

  const reportType: ReportType = input.reportType ?? 'ALL';
  if (!VALID_REPORT_TYPES.has(reportType)) {
    fieldErrors.push({
      field: 'reportType',
      code: 'INVALID_ENUM',
      message: 'Loại báo cáo phải thuộc ALL, PURCHASED, USED, EXPIRED_DISCARD hoặc OVERDUE.'
    });
  }

  const bucket: ReportBucket = input.bucket ?? 'MONTH';
  if (!VALID_BUCKETS.has(bucket)) {
    fieldErrors.push({
      field: 'bucket',
      code: 'INVALID_ENUM',
      message: 'Nhóm kỳ phải thuộc DAY, WEEK hoặc MONTH.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Tham số lọc báo cáo không hợp lệ.', fieldErrors);
  }

  const fromDate = input.fromDate!;
  const toDate = input.toDate!;
  const { fromUtc, toUtcExclusive } = businessDateRangeToUtc(fromDate, toDate);

  return {
    fromDate,
    toDate,
    fromUtc,
    toUtcExclusive,
    categoryId,
    unitId,
    reportType,
    bucket
  };
}

/**
 * Computes bucket periodStart in Asia/Ho_Chi_Minh local calendar:
 * - DAY: YYYY-MM-DD
 * - WEEK: Monday of the week containing businessDate
 * - MONTH: YYYY-MM-01
 */
export function computePeriodStart(
  businessDate: BusinessDate,
  bucket: ReportBucket
): BusinessDate {
  if (bucket === 'DAY') {
    return businessDate;
  }
  if (bucket === 'MONTH') {
    return `${businessDate.slice(0, 7)}-01`;
  }
  const [yStr, mStr, dStr] = businessDate.split('-');
  const utcDate = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
  const dow = utcDate.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  return addDaysToBusinessDate(businessDate, offsetToMonday);
}

interface MutableBucketAccumulator {
  readonly foodId: Id | null;
  readonly name: string;
  readonly categoryId: Id;
  readonly standardUnitId: Id | null;
  readonly unitId: Id;
  readonly periodStart: BusinessDate;
  readonly type?: OtherMovementType;
  quantity: InstanceType<typeof ExactDecimal>;
}

function resolveReportedUnitAndQty(
  rawQty: InstanceType<typeof ExactDecimal>,
  fromUnitId: Id,
  standardUnitId: Id | null,
  factor: string | null,
  warnings: Set<string>,
  itemName: string
): {
  readonly standardUnitId: Id | null;
  readonly unitId: Id;
  readonly quantity: InstanceType<typeof ExactDecimal>;
} {
  if (standardUnitId && factor !== null) {
    return {
      standardUnitId,
      unitId: standardUnitId,
      quantity: rawQty.mul(new ExactDecimal(factor))
    };
  }
  warnings.add(`Thiếu quy đổi chuẩn cho "${itemName}"; đang hiển thị theo đơn vị gốc.`);
  return {
    standardUnitId: null,
    unitId: fromUnitId,
    quantity: rawQty
  };
}

function addToBucketMap(
  map: Map<string, MutableBucketAccumulator>,
  entry: {
    readonly foodId: Id | null;
    readonly name: string;
    readonly categoryId: Id;
    readonly standardUnitId: Id | null;
    readonly unitId: Id;
    readonly periodStart: BusinessDate;
    readonly quantity: InstanceType<typeof ExactDecimal>;
    readonly type?: OtherMovementType;
  }
): void {
  const foodKey = entry.foodId ?? `RAW:${entry.name.trim().toLowerCase()}`;
  const key = [
    entry.type ?? '',
    entry.periodStart,
    foodKey,
    entry.categoryId,
    entry.standardUnitId ?? 'NONE',
    entry.unitId
  ].join('|');

  const existing = map.get(key);
  if (existing) {
    existing.quantity = existing.quantity.add(entry.quantity);
  } else {
    map.set(key, {
      foodId: entry.foodId,
      name: entry.name,
      categoryId: entry.categoryId,
      standardUnitId: entry.standardUnitId,
      unitId: entry.unitId,
      periodStart: entry.periodStart,
      type: entry.type,
      quantity: entry.quantity
    });
  }
}

function sortBuckets<T extends ReportBucketRow>(rows: T[]): T[] {
  return rows.sort((a, b) => {
    const pCmp = a.periodStart.localeCompare(b.periodStart);
    if (pCmp !== 0) return pCmp;
    const nCmp = a.name.localeCompare(b.name, 'vi');
    if (nCmp !== 0) return nCmp;
    const uCmp = a.unitId.localeCompare(b.unitId);
    if (uCmp !== 0) return uCmp;
    return (a.foodId ?? '').localeCompare(b.foodId ?? '');
  });
}

function aggregatePurchases(
  rows: readonly RawPurchaseReportEntry[],
  filter: NormalizedReportFilter,
  warnings: Set<string>
): ReportBucketRow[] {
  const map = new Map<string, MutableBucketAccumulator>();
  for (const row of rows) {
    if (filter.categoryId && row.categoryId !== filter.categoryId) {
      continue;
    }
    const resolved = resolveReportedUnitAndQty(
      new ExactDecimal(row.quantity),
      row.fromUnitId,
      row.standardUnitId,
      row.factor,
      warnings,
      row.name
    );
    if (filter.unitId && resolved.unitId !== filter.unitId) {
      continue;
    }
    const localDate = toBusinessDate(new Date(row.occurredAt));
    const periodStart = computePeriodStart(localDate, filter.bucket);
    addToBucketMap(map, {
      foodId: row.foodId,
      name: row.name,
      categoryId: row.categoryId,
      standardUnitId: resolved.standardUnitId,
      unitId: resolved.unitId,
      periodStart,
      quantity: resolved.quantity
    });
  }

  return sortBuckets(
    Array.from(map.values()).map((acc) => ({
      foodId: acc.foodId,
      name: acc.name,
      categoryId: acc.categoryId,
      standardUnitId: acc.standardUnitId,
      unitId: acc.unitId,
      quantity: formatCanonicalDecimal(acc.quantity),
      periodStart: acc.periodStart
    }))
  );
}

function aggregateMovements(
  rows: readonly RawMovementReportEntry[],
  filter: NormalizedReportFilter,
  warnings: Set<string>
): {
  readonly used: ReportBucketRow[];
  readonly expiredDiscard: ReportBucketRow[];
  readonly otherMovements: OtherMovementRow[];
} {
  const usedMap = new Map<string, MutableBucketAccumulator>();
  const expiredMap = new Map<string, MutableBucketAccumulator>();
  const otherMap = new Map<string, MutableBucketAccumulator>();

  for (const row of rows) {
    if (filter.categoryId && row.categoryId !== filter.categoryId) {
      continue;
    }
    const delta = new ExactDecimal(row.quantityDelta);
    // USE, EXPIRED_DISCARD, OTHER_DISCARD are reported as positive magnitudes;
    // MANUAL_IN is positive; CORRECTION keeps its sign.
    const rawQty =
      row.changeType === 'USE' ||
      row.changeType === 'EXPIRED_DISCARD' ||
      row.changeType === 'OTHER_DISCARD'
        ? delta.neg()
        : delta;

    const resolved = resolveReportedUnitAndQty(
      rawQty,
      row.fromUnitId,
      row.standardUnitId,
      row.factor,
      warnings,
      row.name
    );
    if (filter.unitId && resolved.unitId !== filter.unitId) {
      continue;
    }

    const localDate = toBusinessDate(new Date(row.occurredAt));
    const periodStart = computePeriodStart(localDate, filter.bucket);

    if (row.changeType === 'USE') {
      addToBucketMap(usedMap, {
        foodId: row.foodId,
        name: row.name,
        categoryId: row.categoryId,
        standardUnitId: resolved.standardUnitId,
        unitId: resolved.unitId,
        periodStart,
        quantity: resolved.quantity
      });
    } else if (row.changeType === 'EXPIRED_DISCARD') {
      addToBucketMap(expiredMap, {
        foodId: row.foodId,
        name: row.name,
        categoryId: row.categoryId,
        standardUnitId: resolved.standardUnitId,
        unitId: resolved.unitId,
        periodStart,
        quantity: resolved.quantity
      });
    } else {
      addToBucketMap(otherMap, {
        type: row.changeType,
        foodId: row.foodId,
        name: row.name,
        categoryId: row.categoryId,
        standardUnitId: resolved.standardUnitId,
        unitId: resolved.unitId,
        periodStart,
        quantity: resolved.quantity
      });
    }
  }

  const used = sortBuckets(
    Array.from(usedMap.values()).map((acc) => ({
      foodId: acc.foodId,
      name: acc.name,
      categoryId: acc.categoryId,
      standardUnitId: acc.standardUnitId,
      unitId: acc.unitId,
      quantity: formatCanonicalDecimal(acc.quantity),
      periodStart: acc.periodStart
    }))
  );

  const expiredDiscard = sortBuckets(
    Array.from(expiredMap.values()).map((acc) => ({
      foodId: acc.foodId,
      name: acc.name,
      categoryId: acc.categoryId,
      standardUnitId: acc.standardUnitId,
      unitId: acc.unitId,
      quantity: formatCanonicalDecimal(acc.quantity),
      periodStart: acc.periodStart
    }))
  );

  const otherMovements = Array.from(otherMap.values())
    .map<OtherMovementRow>((acc) => ({
      type: acc.type!,
      foodId: acc.foodId,
      name: acc.name,
      categoryId: acc.categoryId,
      standardUnitId: acc.standardUnitId,
      unitId: acc.unitId,
      quantity: formatCanonicalDecimal(acc.quantity),
      periodStart: acc.periodStart
    }))
    .sort((a, b) => {
      const pCmp = a.periodStart.localeCompare(b.periodStart);
      if (pCmp !== 0) return pCmp;
      const tCmp = a.type.localeCompare(b.type);
      if (tCmp !== 0) return tCmp;
      return a.name.localeCompare(b.name, 'vi');
    });

  return { used, expiredDiscard, otherMovements };
}

function projectOverdueLots(
  rows: readonly RawOverdueLotEntry[],
  filter: NormalizedReportFilter,
  warnings: Set<string>
): OverdueRow[] {
  const result: OverdueRow[] = [];
  for (const row of rows) {
    if (filter.categoryId && row.categoryId !== filter.categoryId) {
      continue;
    }
    const resolved = resolveReportedUnitAndQty(
      new ExactDecimal(row.balance),
      row.fromUnitId,
      row.standardUnitId,
      row.factor,
      warnings,
      row.lotId
    );
    if (filter.unitId && resolved.unitId !== filter.unitId) {
      continue;
    }
    result.push({
      lotId: row.lotId,
      foodId: row.foodId,
      categoryId: row.categoryId,
      expiryDate: row.expiryDate,
      standardUnitId: resolved.standardUnitId,
      unitId: resolved.unitId,
      remainingQuantity: formatCanonicalDecimal(resolved.quantity)
    });
  }
  return result.sort((a, b) => {
    const eCmp = a.expiryDate.localeCompare(b.expiryDate);
    if (eCmp !== 0) return eCmp;
    return a.lotId.localeCompare(b.lotId);
  });
}

export function buildFoodReportView(
  scopeId: Id,
  filter: NormalizedReportFilter,
  asOf: Instant,
  raw: ReportRawRows
): ReportView {
  const warnings = new Set<string>();
  const rt = filter.reportType;

  const purchases =
    rt === 'ALL' || rt === 'PURCHASED'
      ? aggregatePurchases(raw.purchases, filter, warnings)
      : [];

  const movementAgg =
    rt === 'ALL' || rt === 'USED' || rt === 'EXPIRED_DISCARD'
      ? aggregateMovements(raw.movements, filter, warnings)
      : { used: [], expiredDiscard: [], otherMovements: [] };

  const used = rt === 'ALL' || rt === 'USED' ? movementAgg.used : [];
  const expiredDiscard =
    rt === 'ALL' || rt === 'EXPIRED_DISCARD' ? movementAgg.expiredDiscard : [];
  const otherMovements = rt === 'ALL' ? movementAgg.otherMovements : [];

  const overdueStillInStock =
    rt === 'ALL' || rt === 'OVERDUE'
      ? projectOverdueLots(raw.overdueLots, filter, warnings)
      : [];

  let hasPeriodData = false;
  if (rt === 'ALL') {
    hasPeriodData =
      purchases.length > 0 ||
      used.length > 0 ||
      expiredDiscard.length > 0 ||
      otherMovements.length > 0;
  } else if (rt === 'PURCHASED') {
    hasPeriodData = purchases.length > 0;
  } else if (rt === 'USED') {
    hasPeriodData = used.length > 0;
  } else if (rt === 'EXPIRED_DISCARD') {
    hasPeriodData = expiredDiscard.length > 0;
  } else {
    // OVERDUE is a point-in-time snapshot at asOf, not a period occurrence
    hasPeriodData = false;
  }

  return {
    scopeId,
    fromDate: filter.fromDate,
    toDate: filter.toDate,
    asOf,
    hasPeriodData,
    purchases,
    used,
    expiredDiscard,
    overdueStillInStock,
    otherMovements,
    warnings: Array.from(warnings)
  };
}
