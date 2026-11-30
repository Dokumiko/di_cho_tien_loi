import crypto from 'node:crypto';
import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { CatalogLookup } from '../../contracts/catalog.js';
import type { Caller, Clock, Id, ScopeAccess } from '../../contracts/common.js';
import { AppError, isUniqueConstraintError } from '../../contracts/errors.js';
import type { InventoryReadRepository } from '../../contracts/inventory.js';
import type {
  ConfirmMissingGenerationCommand,
  ConfirmMissingGenerationResult,
  DatedNeed,
  GenerationReceipt,
  GenerationResultCode,
  MealPlanRecord,
  MealPlanRepository,
  MissingGenerationRepository,
  ShortagePreview,
  ShortageSnapshot
} from '../../contracts/meal.js';
import type { DishRef, EligibilityStamp, RecipeSourcePort } from '../../contracts/recipes.js';
import type {
  CheckedPreview,
  DesiredLine,
  ShoppingListWritePort,
  TargetSelection,
  TargetSnapshot
} from '../../contracts/shopping.js';
import type { TransactionManager, TxContext } from '../../contracts/tx.js';
import { evaluatePlanRequirements } from './plan-requirements.js';
import {
  computeConfirmMissingGenerationRequestHash,
  computePreviewFingerprint,
  computeShortageChangesAndWarnings,
  type PlanSourceFingerprintRef,
  ShortageCalculator,
  snapshotsMatch,
  validateConfirmCommandFields,
  validateTargetSelection
} from '../../domain/meal/shortage-calculator.js';
import { validateIdempotencyKey } from '../../domain/shared/canonical-hash.js';
import { ExactDecimal, formatCanonicalDecimal } from '../../domain/shared/decimal.js';

/**
 * MissingGenerationService (control) — UC-09 (ST-34), SQ-09, E1–E2, TX-03 (TKCT-BT-1.0, CD-04, H2–H5).
 *
 * Guarantees:
 * - E1 `preview` is strictly read-only, computes multi-day FEFO shortages and H3 change set,
 *   and signs a canonical `previewFingerprint` excluding `capturedAt`.
 * - E2 `confirm` runs TX-03:
 *   1. Authorizes caller/scope/plan/target BEFORE checking idempotency replay.
 *   2. Checks `MISSING_GENERATION` by `(requested_by, idempotency_key)` and `requestHash`
 *      BEFORE mutable guards; re-verifies current scope access to receipt target on replay.
 *   3. Acquires locks in strict deadlock-free order:
 *      `catalog (shared) -> DATA_SCOPE -> MEAL_PLAN -> SHOPPING_LIST[] (UUID ASC)`.
 *   4. Re-checks snapshot versions, live `RecipeSourcePort (EXISTING_FOR_GENERATION)`,
 *      inventory version (catches newly added/phantom lots), businessDate (midnight crossing),
 *      and `previewFingerprint`; any mismatch rolls back with 409 `PREVIEW_CHANGED`.
 *   5. Delegates shopping-list mutations to H3 `ShoppingListWritePort.applyPlanShortagesInTx`
 *      (including empty `desiredLines` to hide obsolete plan-sourced items without creating empty lists).
 *   6. Persists `MISSING_GENERATION` + `AUDIT_EVENT` atomically in the same TX-03;
 *      any write failure rolls back everything without touching the previously committed meal plan.
 */

const UNIFORM_NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';
const PREVIEW_CHANGED_MESSAGE =
  'Kế hoạch, kho hoặc danh sách đã thay đổi. Xem lại phần thiếu.';
const IDEMPOTENCY_MISMATCH_MESSAGE = 'Khóa đã dùng với nội dung khác.';
const UNCONVERTIBLE_INGREDIENT_MESSAGE = 'Có nguyên liệu chưa quy đổi được.';

function toDishRef(dish: {
  readonly recipeVersionId: Id | null;
  readonly candidateId: Id | null;
}): DishRef {
  if (dish.recipeVersionId !== null) {
    return { recipeVersionId: dish.recipeVersionId };
  }
  return { candidateId: dish.candidateId! };
}

interface ComputedShortageState {
  readonly preview: ShortagePreview;
  readonly desiredLines: readonly DesiredLine[];
  readonly checkedPreview: CheckedPreview;
}

export class MissingGenerationService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly mealPlanRepo: MealPlanRepository,
    private readonly missingGenerationRepo: MissingGenerationRepository,
    private readonly recipeSourcePort: RecipeSourcePort,
    private readonly inventoryReadRepo: InventoryReadRepository,
    private readonly shoppingListWritePort: ShoppingListWritePort,
    private readonly catalogLookup: CatalogLookup,
    private readonly shortageCalculator: ShortageCalculator,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  /**
   * E1 `previewMissingGeneration`: POST /api/v1/scopes/:scopeId/meal-plans/:planId/missing-preview
   * Strictly read-only inside a single consistent transaction snapshot.
   */
  async preview(
    caller: Caller,
    scopeId: Id,
    planId: Id,
    rawTarget: TargetSelection
  ): Promise<ShortagePreview> {
    const target = validateTargetSelection(rawTarget);

    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      const plan = await this.mealPlanRepo.load(access, planId, tx);
      if (!plan || plan.isHidden) {
        throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
      }

      const targetSnapshot = await this.shoppingListWritePort.getTargetSnapshot(
        access,
        planId,
        target,
        tx
      );

      const computed = await this.computePlanShortageState(
        access,
        plan,
        target,
        targetSnapshot,
        tx
      );
      return computed.preview;
    });
  }

  /**
   * E2 `confirmMissingGeneration`: POST /api/v1/scopes/:scopeId/meal-plans/:planId/missing-generations
   * Executes TX-03 with idempotency, fingerprint verification, H3 list writes, and audit.
   */
  async confirm(
    caller: Caller,
    scopeId: Id,
    planId: Id,
    cmd: ConfirmMissingGenerationCommand,
    rawKey: string,
    correlationId: string
  ): Promise<ConfirmMissingGenerationResult> {
    const idempotencyKey = validateIdempotencyKey(rawKey);
    const validated = validateConfirmCommandFields(cmd);

    const requestHash = computeConfirmMissingGenerationRequestHash(scopeId, planId, {
      target: validated.target,
      snapshot: validated.snapshot,
      previewFingerprint: validated.previewFingerprint,
      confirmed: cmd.confirmed
    });

    try {
      return await this.txManager.withTransaction(async (tx) => {
        // Step 1: Authorize caller, scope, plan & target BEFORE checking replay (H1/H3/SQ-09)
        const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
        await this.accessGuard.requireObject(access, { kind: 'MEAL_PLAN', id: planId }, tx);
        if (validated.target.mode === 'MERGE') {
          await this.accessGuard.requireObject(
            access,
            { kind: 'SHOPPING_LIST', id: validated.target.targetListId },
            tx
          );
        }

        // Step 2: Check committed idempotency record BEFORE mutable guards (hidden, version, etc.)
        const existing = await this.missingGenerationRepo.findCommitted(
          tx,
          caller.accountId,
          idempotencyKey
        );
        if (existing !== null) {
          if (
            existing.requestHash !== requestHash ||
            existing.scopeId !== scopeId ||
            existing.planId !== planId
          ) {
            throw AppError.conflict('IDEMPOTENCY_MISMATCH', IDEMPOTENCY_MISMATCH_MESSAGE);
          }

          // H3 / SQ-09: Verify target list stored in receipt is STILL within authorized scope
          if (existing.targetListId !== null) {
            await this.accessGuard.requireObject(
              access,
              { kind: 'SHOPPING_LIST', id: existing.targetListId },
              tx
            );
          }

          return {
            receipt: existing.receipt,
            replayed: true
          };
        }

        // Step 3: Validate confirmation flag for new write command
        if (cmd.confirmed !== true) {
          throw AppError.validationFailed(
            'Cần xác nhận trước khi sinh danh sách mua sắm thiếu.',
            [
              {
                field: 'confirmed',
                code: 'CONFIRMATION_REQUIRED',
                message: 'Trường confirmed phải là true.'
              }
            ],
            'CONFIRMATION_REQUIRED'
          );
        }

        // Step 4: Acquire locks in strict deadlock-free order:
        // catalog (shared) -> DATA_SCOPE -> MEAL_PLAN -> SHOPPING_LIST[] (UUID ASC)
        await this.missingGenerationRepo.acquireCatalogSharedLock(tx);
        await this.missingGenerationRepo.lockDataScope(tx, scopeId);

        // Re-verify write authorization under scope lock (guards against concurrent TX-05 revoke)
        const lockedAccess = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);

        const plan = await this.mealPlanRepo.lock(tx, lockedAccess, planId);
        if (!plan || plan.isHidden) {
          throw AppError.notFound(UNIFORM_NOT_FOUND_MESSAGE);
        }

        // Discover involved lists, lock in deterministic UUID order, then re-read under lock (H3 §3)
        const preLockSnapshot = await this.shoppingListWritePort.getTargetSnapshot(
          lockedAccess,
          planId,
          validated.target,
          tx
        );

        const listIdsToLock = Array.from(
          new Set<Id>([
            ...preLockSnapshot.sourceListVersions.map((sv) => sv.listId),
            ...(validated.target.mode === 'MERGE' ? [validated.target.targetListId] : [])
          ])
        ).sort();

        if (listIdsToLock.length > 0) {
          await this.shoppingListWritePort.lockListsForPlanGeneration(
            tx,
            lockedAccess.scopeId,
            listIdsToLock
          );
        }

        const lockedTargetSnapshot = await this.shoppingListWritePort.getTargetSnapshot(
          lockedAccess,
          planId,
          validated.target,
          tx
        );

        // Guard H3 §3: If discovered source list set expanded concurrently, abort with 409 (never lock out of order)
        const lockedSet = new Set(listIdsToLock);
        for (const sv of lockedTargetSnapshot.sourceListVersions) {
          if (!lockedSet.has(sv.listId)) {
            throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
          }
        }

        // Step 5: Recompute shortages, change set, snapshot & previewFingerprint under locks
        const recomputed = await this.computePlanShortageState(
          lockedAccess,
          plan,
          validated.target,
          lockedTargetSnapshot,
          tx
        );

        if (
          !snapshotsMatch(recomputed.preview.snapshot, validated.snapshot) ||
          recomputed.preview.previewFingerprint !== validated.previewFingerprint
        ) {
          throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
        }

        // Step 6: Apply plan shortages via H3 ShoppingListWritePort (even when desiredLines is empty)
        const applyResult = await this.shoppingListWritePort.applyPlanShortagesInTx(
          tx,
          lockedAccess,
          planId,
          validated.target,
          recomputed.desiredLines,
          recomputed.checkedPreview
        );

        // Step 7: Persist MISSING_GENERATION receipt & AUDIT_EVENT atomically in TX-03
        const resultCode: GenerationResultCode =
          recomputed.desiredLines.length > 0 ? 'UPDATED' : 'NO_SHORTAGE';
        const receiptListId: Id | null = resultCode === 'UPDATED' ? applyResult.listId : null;
        const generationId = crypto.randomUUID();
        const committedAt = this.clock.nowInstant();

        await this.missingGenerationRepo.insertCommitted(tx, {
          generationId,
          requestedBy: caller.accountId,
          planId,
          targetListId: receiptListId,
          idempotencyKey,
          requestHash,
          planVersion: recomputed.preview.snapshot.planVersion,
          inventoryVersion: recomputed.preview.snapshot.inventoryVersion,
          targetVersionBefore: recomputed.preview.snapshot.targetListVersion,
          resultCode,
          committedAt
        });

        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId: lockedAccess.scopeId,
          action: 'MISSING_GENERATION_COMMITTED',
          targetType: 'MISSING_GENERATION',
          targetId: generationId,
          targetVersion: recomputed.preview.snapshot.planVersion,
          metadata: {
            planId,
            resultCode,
            listId: receiptListId,
            touchedListCount: applyResult.touchedListIds.length,
            inventoryVersion: recomputed.preview.snapshot.inventoryVersion
          },
          correlationId
        });

        const receipt: GenerationReceipt = {
          generationId,
          resultCode,
          listId: receiptListId,
          committedAt
        };

        return {
          receipt,
          replayed: false
        };
      });
    } catch (error) {
      // H5: Concurrent same (requested_by, idempotency_key) collision -> rollback & re-read under auth
      if (isUniqueConstraintError(error, 'MISSING_GENERATION_IDEMPOTENCY')) {
        const replayedReceipt = await this.resolveIdempotencyRace(
          caller,
          scopeId,
          planId,
          validated.target,
          idempotencyKey,
          requestHash
        );
        return {
          receipt: replayedReceipt,
          replayed: true
        };
      }
      throw error;
    }
  }

  private async resolveIdempotencyRace(
    caller: Caller,
    scopeId: Id,
    planId: Id,
    target: TargetSelection,
    idempotencyKey: string,
    requestHash: string
  ): Promise<GenerationReceipt> {
    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);
      await this.accessGuard.requireObject(access, { kind: 'MEAL_PLAN', id: planId }, tx);
      if (target.mode === 'MERGE') {
        await this.accessGuard.requireObject(
          access,
          { kind: 'SHOPPING_LIST', id: target.targetListId },
          tx
        );
      }

      const existing = await this.missingGenerationRepo.findCommitted(
        tx,
        caller.accountId,
        idempotencyKey
      );
      if (!existing) {
        throw AppError.conflict('PREVIEW_CHANGED', PREVIEW_CHANGED_MESSAGE);
      }
      if (
        existing.requestHash !== requestHash ||
        existing.scopeId !== scopeId ||
        existing.planId !== planId
      ) {
        throw AppError.conflict('IDEMPOTENCY_MISMATCH', IDEMPOTENCY_MISMATCH_MESSAGE);
      }
      if (existing.targetListId !== null) {
        await this.accessGuard.requireObject(
          access,
          { kind: 'SHOPPING_LIST', id: existing.targetListId },
          tx
        );
      }
      return existing.receipt;
    });
  }

  private async computePlanShortageState(
    access: ScopeAccess,
    plan: MealPlanRecord,
    target: TargetSelection,
    targetSnapshot: TargetSnapshot,
    tx: TxContext
  ): Promise<ComputedShortageState> {
    const inventorySnapshot = await this.inventoryReadRepo.snapshot(access, undefined, tx);
    const { datedNeeds, refs, eligibilityStamps } = await evaluatePlanRequirements({
      plan,
      access,
      recipeSourcePort: this.recipeSourcePort,
      catalogLookup: this.catalogLookup,
      tx
    });

    const lines = this.shortageCalculator.calculate(datedNeeds, inventorySnapshot);
    const positiveLines = lines.filter((line) =>
      new ExactDecimal(line.proposedPurchaseQuantity).gt(0)
    );

    const desiredLines: DesiredLine[] = [];
    if (positiveLines.length > 0) {
      const unitIds = positiveLines.map((l) => l.standardUnitId);
      const foodIds = positiveLines.map((l) => l.foodId);

      const [identityConvs, foodsById] = await Promise.all([
        this.catalogLookup.findActiveIdentityConversions(unitIds, tx),
        this.catalogLookup.getFoodsByIds(foodIds, tx)
      ]);

      for (const line of positiveLines) {
        const identityConv = identityConvs.get(line.standardUnitId);
        const foodInfo = foodsById.get(line.foodId);
        if (!identityConv || !foodInfo) {
          throw AppError.validationFailed(
            UNCONVERTIBLE_INGREDIENT_MESSAGE,
            undefined,
            'UNCONVERTIBLE_INGREDIENT'
          );
        }

        desiredLines.push({
          foodId: line.foodId,
          enteredName: foodInfo.name,
          needDate: line.needDate,
          standardUnitId: line.standardUnitId,
          conversionId: identityConv.conversionId,
          quantity: line.proposedPurchaseQuantity
        });
      }
    }

    const { changes, warnings } = computeShortageChangesAndWarnings(
      target,
      desiredLines,
      targetSnapshot
    );

    const snapshot: ShortageSnapshot = {
      planVersion: plan.version,
      inventoryVersion: inventorySnapshot.inventoryVersion,
      businessDate: inventorySnapshot.businessDate,
      targetListVersion: targetSnapshot.targetListVersion,
      sourceListVersions: targetSnapshot.sourceListVersions
    };

    const previewFingerprint = computePreviewFingerprint({
      scopeId: access.scopeId,
      planId: plan.planId,
      target,
      businessDate: snapshot.businessDate,
      planVersion: snapshot.planVersion,
      inventoryVersion: snapshot.inventoryVersion,
      targetListVersion: snapshot.targetListVersion,
      sourceListVersions: snapshot.sourceListVersions,
      refs,
      eligibilityStamps,
      changes
    });

    const preview: ShortagePreview = {
      planId: plan.planId,
      target,
      lines,
      changes,
      warnings,
      snapshot,
      previewFingerprint
    };

    return {
      preview,
      desiredLines,
      checkedPreview: {
        targetSnapshot,
        changes
      }
    };
  }
}
