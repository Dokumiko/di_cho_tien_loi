import type { IAccessGuard } from '../../contracts/access.js';
import type {
  AIRecipeProvider,
  AiContext,
  AiRequestRepository,
  ProviderResult,
  SuggestCommand,
  SuggestionResultCode,
  SuggestionView,
  ValidatedCandidate
} from '../../contracts/ai-recipes.js';
import type { Caller, Clock, Id } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { MonitoringSink } from '../../contracts/monitoring.js';
import type { RecipeRepository } from '../../contracts/recipes.js';
import type { TransactionManager } from '../../contracts/tx.js';
import {
  InvalidCandidateBatchError,
  type RecipeValidationService
} from '../../domain/recipes/recipe-validation-service.js';
import type { AiRateLimiter } from './ai-rate-limiter.js';
import type { AIRecipeContextService } from './ai-recipe-context-service.js';

/**
 * AIRecipeFacade (control) for UC-11 (ST-27..ST-31, R3 suggestRecipes, SQ-11, [BT-R02]).
 *
 * Orchestrates:
 * 1. `IAccessGuard.authorize(caller, scopeId, 'AI_SUGGEST')` -> 401/404.
 * 2. `AiRateLimiter.check(caller.accountId, scopeId)` -> 429 + Retry-After.
 * 3. `AIRecipeContextService.buildContext` (no DB lock held across network call).
 *    - If inventory has 0 usable lots for `cookDate` -> 200 `EMPTY_INVENTORY` without calling provider.
 * 4. `AiRequestRepository.start` (independent metadata commit).
 * 5. `AIRecipeProvider.suggest(payload, timeoutMs)` (outside TX).
 * 6. Short post-check TX (`acquirePostCheckLocks` -> `refreshContext`):
 *    - If auth/scope/grant/membership changed or failed -> rollback, `fail(requestId, code, false)`, rethrow (401/404/422/503).
 *    - If inventory became empty during wait -> `finish` as 200 `EMPTY_INVENTORY` on fresh `inventoryVersion`.
 *    - Post-validate AI candidates; if provider failed or 0 accepted -> fallback to CURATED library
 *      (`RecipeRepository.findFallback`) and run the EXACT same `RecipeValidationService.validateCandidates`.
 *    - Persist validated metadata (`finish`) -> commit -> return 200 `SuggestionView` (`OK` or `NO_MATCH`).
 */

export const WARNING_FALLBACK_MODE = 'Chế độ dự phòng';
export const WARNING_SAFETY_DISCLAIMER =
  'Đã đối chiếu theo dữ liệu khai báo; kiểm tra nhãn/thành phần trước khi nấu.';
/**
 * "Nấu với đồ có sẵn" has nothing to work with on an empty fridge, so we stop early.
 * Menu planning (allowMissingIngredients) is most useful exactly then: every ingredient
 * becomes a "need to buy" line, so the provider is still called.
 */
function stopsOnEmptyInventory(ctx: AiContext): boolean {
  return ctx.isEmptyInventory && ctx.providerPayload.allowMissingIngredients !== true;
}

export const WARNING_EMPTY_INVENTORY =
  'Kho hiện chưa có nguyên liệu còn hạn cho ngày nấu đã chọn.';

export interface AIRecipeFacadeOptions {
  readonly providerTimeoutMs: number;
}

export class AIRecipeFacade {
  constructor(
    private readonly accessGuard: IAccessGuard,
    private readonly rateLimiter: AiRateLimiter,
    private readonly contextService: AIRecipeContextService,
    private readonly provider: AIRecipeProvider,
    private readonly validationService: RecipeValidationService,
    private readonly recipeRepo: RecipeRepository,
    private readonly aiRequestRepo: AiRequestRepository,
    private readonly txManager: TransactionManager,
    private readonly monitoringSink: MonitoringSink,
    private readonly clock: Clock,
    private readonly options: AIRecipeFacadeOptions
  ) {}

  async suggestRecipes(
    caller: Caller,
    scopeId: Id,
    input: SuggestCommand,
    correlationId = 'ai-suggest',
    onSampleRecorded?: () => void
  ): Promise<SuggestionView> {
    const startWallMs = this.clock.now().getTime();

    // 1. Guard scope permission first, then rate-limit per (accountId, scopeId) before building context
    const access = await this.accessGuard.authorize(caller, scopeId, 'AI_SUGGEST');
    this.rateLimiter.check(caller.accountId, scopeId);

    // 2. Build context without holding a transaction lock across provider I/O (reuse access to avoid duplicate authorize)
    const beforeContext = await this.contextService.buildContext(
      caller,
      scopeId,
      input,
      undefined,
      access
    );

    if (stopsOnEmptyInventory(beforeContext)) {
      await this.recordSampleSafe(startWallMs, 'SUCCESS', correlationId, onSampleRecorded);
      return {
        requestId: null,
        sourceKind: null,
        usedFallback: false,
        resultCode: 'EMPTY_INVENTORY',
        inventoryVersion: beforeContext.snapshot.inventoryVersion,
        capturedAt: beforeContext.snapshot.capturedAt,
        cookDate: beforeContext.cookDate,
        candidates: [],
        warnings: [WARNING_EMPTY_INVENTORY]
      };
    }

    // 3. Persist safe AI_REQUEST + [BT-R02] diner/rule/excluded-food metadata before external call
    let requestId: Id;
    try {
      requestId = await this.aiRequestRepo.start({
        requestedBy: caller.accountId,
        scopeId,
        servings: beforeContext.servings,
        cookDate: beforeContext.cookDate,
        prioritizeExpiry: beforeContext.prioritizeExpiry,
        startedAt: this.clock.nowInstant(),
        inventoryVersion: beforeContext.snapshot.inventoryVersion,
        correlationId,
        diners: beforeContext.constraintBundle.stamps,
        additionalRules: beforeContext.additionalRules,
        excludedFoodIds: beforeContext.excludeFoodIds
      });
    } catch (err) {
      await this.recordSampleSafe(startWallMs, 'ERROR', correlationId, onSampleRecorded);
      if (err instanceof AppError) {
        throw err;
      }
      throw AppError.serviceUnavailable(
        'SERVICE_UNAVAILABLE',
        'Không thể khởi tạo yêu cầu gợi ý món ăn. Vui lòng thử lại.'
      );
    }

    // 4. Call AI provider outside DB transaction with strict timeout budget
    let providerResult: ProviderResult;
    try {
      providerResult = await this.provider.suggest(
        beforeContext.providerPayload,
        this.options.providerTimeoutMs
      );
    } catch {
      providerResult = {
        status: 'UNAVAILABLE',
        errorCode: 'PROVIDER_EXCEPTION'
      };
    }

    // 5. Open post-check transaction, acquire locks (account -> catalog shared -> scope), and refresh context
    const tx = await this.txManager.begin();
    let usedFallback = false;
    let refreshHandled = false;

    try {
      const lockAccountIds = [
        ...new Set([caller.accountId, ...beforeContext.dinerIds])
      ].sort();
      await this.aiRequestRepo.acquirePostCheckLocks(tx, scopeId, lockAccountIds);

      let currentContext;
      try {
        currentContext = await this.contextService.refreshContext(
          caller,
          scopeId,
          input,
          beforeContext,
          tx
        );
      } catch (refreshErr) {
        refreshHandled = true;
        await this.txManager.rollback(tx);
        const errCode =
          refreshErr instanceof AppError ? refreshErr.code : 'CONTEXT_REFRESH_FAILED';
        await this.failRequestSafe(requestId, errCode, false);
        const refreshOutcome: 'SUCCESS' | 'ERROR' =
          refreshErr instanceof AppError && refreshErr.statusCode < 500 ? 'SUCCESS' : 'ERROR';
        await this.recordSampleSafe(startWallMs, refreshOutcome, correlationId, onSampleRecorded);
        throw refreshErr;
      }

      // If inventory became empty while waiting on provider -> finish 200 EMPTY_INVENTORY on fresh snapshot
      if (stopsOnEmptyInventory(currentContext)) {
        const providerErrorCode =
          providerResult.status === 'OK' ? null : providerResult.errorCode;
        const emptyView = await this.aiRequestRepo.finish(tx, {
          requestId,
          completedAt: this.clock.nowInstant(),
          context: currentContext,
          candidates: [],
          accepted: [],
          usedFallback: false,
          resultCode: 'EMPTY_INVENTORY',
          errorCode: providerErrorCode,
          warnings: [WARNING_EMPTY_INVENTORY]
        });
        await this.txManager.commit(tx);
        await this.recordSampleSafe(startWallMs, 'SUCCESS', correlationId, onSampleRecorded);
        return emptyView;
      }

      // 6. Post-validate AI candidates; fall back to CURATED library on timeout/invalid/0 accepted
      let persistedCandidates: ValidatedCandidate[] = [];
      let acceptedCandidates: ValidatedCandidate[] = [];
      let recordedErrorCode: string | null =
        providerResult.status === 'OK' ? null : providerResult.errorCode;

      if (providerResult.status === 'OK' && providerResult.candidates.length > 0) {
        try {
          const aiBatch = await this.validationService.validateCandidates(
            providerResult.candidates,
            currentContext,
            tx
          );
          persistedCandidates = [...aiBatch.candidates];
          acceptedCandidates = [...aiBatch.accepted];
          if (acceptedCandidates.length === 0) {
            recordedErrorCode = 'ALL_AI_CANDIDATES_REJECTED';
          }
        } catch (valErr) {
          if (valErr instanceof InvalidCandidateBatchError) {
            recordedErrorCode = valErr.errorCode;
            persistedCandidates = [];
            acceptedCandidates = [];
          } else {
            throw valErr;
          }
        }
      } else if (providerResult.status === 'OK' && providerResult.candidates.length === 0) {
        recordedErrorCode = 'EMPTY_PROVIDER_RESPONSE';
      }

      if (providerResult.status !== 'OK' || acceptedCandidates.length === 0) {
        usedFallback = true;
        const fallbackRaw = await this.recipeRepo.findFallback(
          currentContext.access,
          currentContext,
          tx
        );
        const fallbackBatch = await this.validationService.validateCandidates(
          fallbackRaw,
          currentContext,
          tx
        );
        persistedCandidates = [...persistedCandidates, ...fallbackBatch.candidates];
        acceptedCandidates = [...fallbackBatch.accepted];
      }

      const resultCode: SuggestionResultCode =
        acceptedCandidates.length > 0 ? 'OK' : 'NO_MATCH';
      const warnings: string[] = [];
      if (usedFallback) {
        warnings.push(WARNING_FALLBACK_MODE);
      }
      if (acceptedCandidates.length > 0) {
        warnings.push(WARNING_SAFETY_DISCLAIMER);
      }

      const suggestionView = await this.aiRequestRepo.finish(tx, {
        requestId,
        completedAt: this.clock.nowInstant(),
        context: currentContext,
        candidates: persistedCandidates,
        accepted: acceptedCandidates,
        usedFallback,
        resultCode,
        errorCode: recordedErrorCode,
        warnings
      });

      await this.txManager.commit(tx);
      await this.recordSampleSafe(startWallMs, 'SUCCESS', correlationId, onSampleRecorded);
      return suggestionView;
    } catch (err) {
      if (refreshHandled) {
        throw err;
      }
      try {
        await this.txManager.rollback(tx);
      } catch {
        // ignore secondary rollback failure
      }
      const errCode = err instanceof AppError ? err.code : 'POST_CHECK_FAILED';
      await this.failRequestSafe(requestId, errCode, usedFallback);
      await this.recordSampleSafe(startWallMs, 'ERROR', correlationId, onSampleRecorded);
      throw AppError.serviceUnavailable(
        'SERVICE_UNAVAILABLE',
        'Chưa tải được nguồn cần thiết để hoàn tất gợi ý. Vui lòng thử lại.'
      );
    }
  }

  private async failRequestSafe(
    requestId: Id,
    errorCode: string,
    usedFallback: boolean
  ): Promise<void> {
    try {
      await this.aiRequestRepo.fail(
        requestId,
        errorCode,
        usedFallback,
        this.clock.nowInstant()
      );
    } catch {
      // Telemetry/failure recording must not mask the business error
    }
  }

  private async recordSampleSafe(
    startWallMs: number,
    outcome: 'SUCCESS' | 'ERROR',
    correlationId: string,
    onSampleRecorded?: () => void
  ): Promise<void> {
    onSampleRecorded?.();
    try {
      const elapsed = Math.max(0, this.clock.now().getTime() - startWallMs);
      await this.monitoringSink.recordSample({
        subsystem: 'AI',
        operationCode: 'R3_SUGGEST_RECIPES',
        responseMs: elapsed,
        outcome,
        correlationId,
        observedAt: this.clock.nowInstant()
      });
    } catch {
      // MonitoringSink errors never abort business logic
    }
  }
}
