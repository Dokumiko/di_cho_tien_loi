import type {
  BusinessDate,
  DecimalString,
  Id,
  Instant,
  Page,
  PageQuery,
  ScopeAccess,
  Version
} from './common.js';
import type { ShortageChange, SourceListVersion, TargetSelection } from './shopping.js';
import type { TxContext } from './tx.js';

/**
 * Meal Planning & Requirements contracts (TKCT-BT-1.0, CD-04, SQ-08, API_Backend §5.4 D1–D6).
 * Covers UC-08 (ST-32, ST-33) and shared shortage types reused by UC-09 (T-25).
 */

export type PlanType = 'DAY' | 'WEEK';
export type PlanStatus = 'DRAFT' | 'CONFIRMED';
export type MealType = 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'SNACK';

export interface MealPlanSummary {
  readonly planId: Id;
  readonly scopeId: Id;
  readonly planType: PlanType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
  readonly status: PlanStatus;
  readonly version: Version;
}

export interface MealDishView {
  readonly dishId: Id;
  readonly title: string;
  readonly recipeVersionId: Id | null;
  readonly candidateId: Id | null;
  readonly servings: DecimalString;
  readonly usableForNew: boolean;
}

export interface MealSlotView {
  readonly mealDate: BusinessDate;
  readonly mealType: MealType;
  readonly dishes: readonly MealDishView[];
}

export interface MealPlanView extends MealPlanSummary {
  readonly isHidden: boolean;
  readonly slots: readonly MealSlotView[];
}

export interface MealDishWriteInput {
  readonly dishId?: Id | null;
  readonly recipeVersionId?: Id | null;
  readonly candidateId?: Id | null;
  readonly servings: DecimalString;
}

export interface MealSlotWriteInput {
  readonly mealDate: BusinessDate;
  readonly mealType: MealType;
  readonly dishes: readonly MealDishWriteInput[];
}

export interface CreateMealPlanCommand {
  readonly planType: PlanType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
  readonly slots: readonly MealSlotWriteInput[];
}

export interface ReplaceMealPlanCommand extends CreateMealPlanCommand {
  readonly status: PlanStatus;
  readonly expectedVersion: Version;
}

export interface MealPlanListQuery {
  readonly startDate?: BusinessDate;
  readonly endDate?: BusinessDate;
  readonly status?: PlanStatus;
  readonly page: PageQuery;
}

export interface ShortageLine {
  readonly foodId: Id;
  readonly needDate: BusinessDate;
  readonly standardUnitId: Id;
  readonly requiredQuantity: DecimalString;
  readonly allocatedQuantity: DecimalString;
  readonly missingQuantity: DecimalString;
  readonly proposedPurchaseQuantity: DecimalString;
}

export interface RequirementsView {
  readonly planId: Id;
  readonly planVersion: Version;
  readonly inventoryVersion: Version;
  readonly asOf: Instant;
  readonly businessDate: BusinessDate;
  readonly lines: readonly ShortageLine[];
  readonly warnings: readonly string[];
}

export interface DatedNeed {
  readonly needDate: BusinessDate;
  readonly mealType: MealType;
  readonly slotIndex: number;
  readonly dishIndex: number;
  readonly ingredientIndex: number;
  readonly foodId: Id;
  readonly standardUnitId: Id;
  readonly standardQuantity: DecimalString;
}

// ============================================================================
// Persistence records & MealPlanRepository contract
// ============================================================================

export interface MealDishRecord {
  readonly dishId: Id;
  readonly slotId: Id;
  readonly recipeVersionId: Id | null;
  readonly candidateId: Id | null;
  readonly servings: DecimalString;
}

export interface MealSlotRecord {
  readonly slotId: Id;
  readonly planId: Id;
  readonly mealDate: BusinessDate;
  readonly mealType: MealType;
  readonly dishes: readonly MealDishRecord[];
}

export interface MealPlanRecord {
  readonly planId: Id;
  readonly scopeId: Id;
  readonly createdBy: Id;
  readonly planType: PlanType;
  readonly startDate: BusinessDate;
  readonly endDate: BusinessDate;
  readonly status: PlanStatus;
  readonly isHidden: boolean;
  readonly version: Version;
  readonly slots: readonly MealSlotRecord[];
}

export interface MealPlanRepository {
  acquireCatalogSharedLock(tx: TxContext): Promise<void>;

  listInScope(
    access: ScopeAccess,
    query: MealPlanListQuery,
    tx?: TxContext
  ): Promise<{ readonly items: MealPlanSummary[]; readonly total: number }>;

  load(access: ScopeAccess, planId: Id, tx?: TxContext): Promise<MealPlanRecord | null>;

  lock(tx: TxContext, access: ScopeAccess, planId: Id): Promise<MealPlanRecord | null>;

  create(tx: TxContext, plan: MealPlanRecord): Promise<MealPlanRecord>;

  replace(
    tx: TxContext,
    plan: MealPlanRecord,
    expectedVersion: Version
  ): Promise<MealPlanRecord | null>;

  hide(
    tx: TxContext,
    access: ScopeAccess,
    planId: Id,
    expectedVersion: Version
  ): Promise<Version | null>;
}

// ============================================================================
// Missing Generation contracts (UC-09, ST-34, E1-E2, SQ-09, H3, TX-03)
// ============================================================================

export type GenerationResultCode = 'UPDATED' | 'NO_SHORTAGE';

export interface ShortageSnapshot {
  readonly planVersion: Version;
  readonly inventoryVersion: Version;
  readonly businessDate: BusinessDate;
  readonly targetListVersion: Version | null;
  readonly sourceListVersions: readonly SourceListVersion[];
}

export interface ShortagePreview {
  readonly planId: Id;
  readonly target: TargetSelection;
  readonly lines: readonly ShortageLine[];
  readonly changes: readonly ShortageChange[];
  readonly warnings: readonly string[];
  readonly snapshot: ShortageSnapshot;
  readonly previewFingerprint: string;
}

export interface ConfirmMissingGenerationCommand {
  readonly target: TargetSelection;
  readonly snapshot: ShortageSnapshot;
  readonly previewFingerprint: string;
  readonly confirmed: boolean;
}

export interface GenerationReceipt {
  readonly generationId: Id;
  readonly resultCode: GenerationResultCode;
  readonly listId: Id | null;
  readonly committedAt: Instant;
}

export interface ConfirmMissingGenerationResult {
  readonly receipt: GenerationReceipt;
  readonly replayed: boolean;
}

export interface StoredMissingGeneration {
  readonly generationId: Id;
  readonly requestedBy: Id;
  readonly scopeId: Id;
  readonly planId: Id;
  readonly targetListId: Id | null;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly planVersion: Version;
  readonly inventoryVersion: Version;
  readonly targetVersionBefore: Version | null;
  readonly resultCode: GenerationResultCode;
  readonly committedAt: Instant;
  readonly receipt: GenerationReceipt;
}

export interface NewMissingGenerationRecord {
  readonly generationId: Id;
  readonly requestedBy: Id;
  readonly planId: Id;
  readonly targetListId: Id | null;
  readonly idempotencyKey: string;
  readonly requestHash: string;
  readonly planVersion: Version;
  readonly inventoryVersion: Version;
  readonly targetVersionBefore: Version | null;
  readonly resultCode: GenerationResultCode;
  readonly committedAt: Instant;
}

export interface MissingGenerationRepository {
  acquireCatalogSharedLock(tx: TxContext): Promise<void>;

  lockDataScope(tx: TxContext, scopeId: Id): Promise<void>;

  findCommitted(
    tx: TxContext,
    actorId: Id,
    idempotencyKey: string
  ): Promise<StoredMissingGeneration | null>;

  insertCommitted(tx: TxContext, record: NewMissingGenerationRecord): Promise<void>;
}
