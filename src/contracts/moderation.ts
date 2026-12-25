import type {
  Caller,
  Id,
  Instant,
  Page,
  PageQuery,
  Version
} from './common.js';
import type { ModerationTargetType } from './content-flag.js';
import type { TxContext } from './tx.js';

/**
 * Contracts for UC-14 / ST-41 Content Moderation (M01–M03, SQ-14d, DB-T18)
 * and UC-16 / ST-42 Operational Monitoring repository (O01–O03, SQ-16a/b, DB-T19).
 */

export type ModerationCaseStatus = 'PENDING' | 'APPROVED' | 'STANDARDIZED' | 'REJECTED';
export type ModerationDecisionType = 'APPROVED' | 'STANDARDIZED' | 'REJECTED';
export type ModerationStandardType = 'FOOD' | 'UNIT' | 'DIETARY_RULE';

export const MODERATION_TARGET_TYPES: readonly ModerationTargetType[] = [
  'SHOPPING_ITEM',
  'INVENTORY_LOT',
  'RECIPE_VERSION',
  'FAMILY_GROUP',
  'USER_CONSTRAINT'
];

export const MODERATION_CASE_STATUSES: readonly ModerationCaseStatus[] = [
  'PENDING',
  'APPROVED',
  'STANDARDIZED',
  'REJECTED'
];

export const MODERATION_DECISION_TYPES: readonly ModerationDecisionType[] = [
  'APPROVED',
  'STANDARDIZED',
  'REJECTED'
];

export const MODERATION_STANDARD_TYPES: readonly ModerationStandardType[] = [
  'FOOD',
  'UNIT',
  'DIETARY_RULE'
];

export interface ModerationTargetRef {
  readonly targetType: ModerationTargetType;
  readonly targetId: Id;
  readonly scopeId: Id | null;
  readonly fallbackRawValue: string;
}

export interface SafeSnippet {
  readonly snippet: string;
  readonly currentTargetVersion: Version | null;
  readonly exists: boolean;
}

export interface ModerationStandardRef {
  readonly type: ModerationStandardType;
  readonly id: Id;
}

export interface ModerationSuggestion {
  readonly type: ModerationStandardType;
  readonly id: Id;
  readonly label: string;
}

export interface ModerationCaseRecord {
  readonly caseId: Id;
  readonly submittedBy: Id;
  readonly scopeId: Id | null;
  readonly targetType: ModerationTargetType;
  readonly targetId: Id;
  readonly targetVersion: Version;
  readonly rawValue: string;
  readonly status: ModerationCaseStatus;
  readonly normalizedFoodId: Id | null;
  readonly normalizedUnitId: Id | null;
  readonly normalizedRuleId: Id | null;
  readonly decisionReason: string | null;
  readonly processedBy: Id | null;
  readonly processedAt: Instant | null;
  readonly submittedAt: Instant;
  readonly version: Version;
}

export interface ModerationCaseView {
  readonly caseId: Id;
  readonly targetType: ModerationTargetType;
  readonly rawValue: string;
  readonly status: ModerationCaseStatus;
  readonly submittedAt: Instant;
  readonly version: Version;
}

export interface ModerationCaseDetail {
  readonly caseId: Id;
  readonly targetType: ModerationTargetType;
  readonly targetVersion: Version;
  readonly rawValue: string;
  readonly status: ModerationCaseStatus;
  readonly submittedBy: Id;
  readonly submittedAt: Instant;
  readonly version: Version;
  readonly snippet: string;
  readonly suggestions: readonly ModerationSuggestion[];
}

export interface ModerationListFilter {
  readonly status: ModerationCaseStatus;
  readonly targetType?: ModerationTargetType;
  readonly from?: Instant;
  readonly to?: Instant;
}

export interface ModerationDecisionCommand {
  readonly expectedVersion: Version;
  readonly decision: ModerationDecisionType;
  readonly standard?: ModerationStandardRef | null;
  readonly reason?: string | null;
}

export interface ModerationDecisionUpdate {
  readonly caseId: Id;
  readonly status: ModerationDecisionType;
  readonly normalizedFoodId: Id | null;
  readonly normalizedUnitId: Id | null;
  readonly normalizedRuleId: Id | null;
  readonly decisionReason: string | null;
  readonly processedBy: Id;
  readonly processedAt: Instant;
}

/**
 * Target-specific moderation handler selected strictly via allowlist registry (SQ-14d).
 * - `loadSnippet`: returns only the flagged text snippet (never raw profile/inventory).
 * - `validateTarget`: returns `false` when target is missing or version changed (409 TARGET_CHANGED).
 * - `applyStandardization`: returns `false` on concurrent version drift (409 TARGET_CHANGED);
 *   throws `AppError` (422) on domain/immutability violations.
 */
export interface ModerationTargetHandler {
  readonly targetType: ModerationTargetType;
  /** Danh mục dùng để gợi ý mục chuẩn hoá; `null` khi loại này không chuẩn hoá được. */
  readonly suggestionKind: 'FOOD' | 'DIETARY_RULE' | null;

  loadSnippet(admin: Caller, targetRef: ModerationTargetRef, tx?: TxContext): Promise<SafeSnippet>;

  validateTarget(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    expectedTargetVersion: Version
  ): Promise<boolean>;

  applyStandardization(
    tx: TxContext,
    targetRef: ModerationTargetRef,
    standard: ModerationStandardRef,
    expectedTargetVersion: Version
  ): Promise<boolean>;
}

export interface ModerationRepository {
  listCases(filter: ModerationListFilter, page: PageQuery): Promise<Page<ModerationCaseView>>;

  getCase(caseId: Id, tx?: TxContext): Promise<ModerationCaseRecord | null>;

  acquireCatalogLock(tx: TxContext): Promise<void>;

  lockScope(tx: TxContext, scopeId: Id): Promise<void>;

  lockCase(tx: TxContext, caseId: Id): Promise<ModerationCaseRecord | null>;

  updateDecision(
    tx: TxContext,
    decision: ModerationDecisionUpdate,
    expectedVersion: Version
  ): Promise<boolean>;
}
