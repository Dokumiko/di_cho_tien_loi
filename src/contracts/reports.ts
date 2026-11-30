import type {
  BusinessDate,
  DecimalString,
  Id,
  Instant,
  ScopeAccess
} from './common.js';

/**
 * Food Report contracts (TKCT-BT-1.0, UC-13, F1, SQ-13, CSDL §6.3).
 */

export type ReportType =
  | 'ALL'
  | 'PURCHASED'
  | 'USED'
  | 'EXPIRED_DISCARD'
  | 'OVERDUE';

export type ReportBucket = 'DAY' | 'WEEK' | 'MONTH';

export type OtherMovementType = 'MANUAL_IN' | 'OTHER_DISCARD' | 'CORRECTION';

export interface ReportFilter {
  readonly fromDate: BusinessDate;
  readonly toDate: BusinessDate;
  readonly categoryId?: Id;
  readonly unitId?: Id;
  readonly reportType?: ReportType;
  readonly bucket?: ReportBucket;
}

export interface NormalizedReportFilter {
  readonly fromDate: BusinessDate;
  readonly toDate: BusinessDate;
  readonly fromUtc: Date;
  readonly toUtcExclusive: Date;
  readonly categoryId: Id | null;
  readonly unitId: Id | null;
  readonly reportType: ReportType;
  readonly bucket: ReportBucket;
}

export interface ReportBucketRow {
  readonly foodId: Id | null;
  readonly name: string;
  readonly categoryId: Id;
  readonly standardUnitId: Id | null;
  readonly unitId: Id;
  readonly quantity: DecimalString;
  readonly periodStart: BusinessDate;
}

export interface OtherMovementRow extends ReportBucketRow {
  readonly type: OtherMovementType;
}

export interface OverdueRow {
  readonly lotId: Id;
  readonly foodId: Id | null;
  readonly categoryId: Id;
  readonly expiryDate: BusinessDate;
  readonly standardUnitId: Id | null;
  readonly unitId: Id;
  readonly remainingQuantity: DecimalString;
}

export interface ReportView {
  readonly scopeId: Id;
  readonly fromDate: BusinessDate;
  readonly toDate: BusinessDate;
  readonly asOf: Instant;
  readonly hasPeriodData: boolean;
  readonly purchases: readonly ReportBucketRow[];
  readonly used: readonly ReportBucketRow[];
  readonly expiredDiscard: readonly ReportBucketRow[];
  readonly overdueStillInStock: readonly OverdueRow[];
  readonly otherMovements: readonly OtherMovementRow[];
  readonly warnings: readonly string[];
}

export interface RawPurchaseReportEntry {
  readonly occurredAt: Instant;
  readonly foodId: Id | null;
  readonly name: string;
  readonly categoryId: Id;
  readonly fromUnitId: Id;
  readonly standardUnitId: Id | null;
  readonly quantity: DecimalString;
  readonly factor: DecimalString | null;
}

export interface RawMovementReportEntry {
  readonly changeType: 'USE' | 'EXPIRED_DISCARD' | 'MANUAL_IN' | 'OTHER_DISCARD' | 'CORRECTION';
  readonly occurredAt: Instant;
  readonly foodId: Id | null;
  readonly name: string;
  readonly categoryId: Id;
  readonly fromUnitId: Id;
  readonly standardUnitId: Id | null;
  readonly quantityDelta: DecimalString;
  readonly factor: DecimalString | null;
}

export interface RawOverdueLotEntry {
  readonly lotId: Id;
  readonly foodId: Id | null;
  readonly categoryId: Id;
  readonly expiryDate: BusinessDate;
  readonly fromUnitId: Id;
  readonly standardUnitId: Id | null;
  readonly balance: DecimalString;
  readonly factor: DecimalString | null;
}

export interface ReportRawRows {
  readonly purchases: readonly RawPurchaseReportEntry[];
  readonly movements: readonly RawMovementReportEntry[];
  readonly overdueLots: readonly RawOverdueLotEntry[];
}

export class ReportSourceQueryError extends Error {
  readonly code = 'QUERY_FAILED' as const;

  constructor(message = 'Food report source query failed.', cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = 'ReportSourceQueryError';
  }
}

export interface FoodReportReadRepository {
  read(
    access: ScopeAccess,
    filter: NormalizedReportFilter,
    asOf: Instant,
    asOfBusinessDate: BusinessDate
  ): Promise<ReportRawRows>;
}
