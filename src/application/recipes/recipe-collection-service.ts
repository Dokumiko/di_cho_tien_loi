import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Caller, Clock, Id, Page } from '../../contracts/common.js';
import { AppError, isUniqueConstraintError } from '../../contracts/errors.js';
import type {
  CollectionItem,
  CollectionQuery,
  CollectionRepository,
  FlagView,
  RecipeRepository,
  RecipeSourcePort,
  SaveCandidateCommand,
  SaveCandidateResult,
  SetFavoriteCommand,
  SetPopularCommand
} from '../../contracts/recipes.js';
import type { TransactionManager } from '../../contracts/tx.js';
import { isValidUuid } from '../../domain/identity/profile-constraints.js';

/**
 * RecipeCollectionService (control) for UC-12 (TKCT-BT-1.0, CD-03, SQ-12, H4, API_Backend §5.3):
 * - R4 `saveCandidate`: POST /api/v1/scopes/{scopeId}/recipes/saved-candidates
 * - R5 `listCollection`: GET /api/v1/scopes/{scopeId}/recipes/collection
 * - R6 `setFavorite`: PUT /api/v1/scopes/{scopeId}/recipes/{recipeId}/favorite
 * - R7 `setPopular`: PUT /api/v1/scopes/{scopeId}/recipes/{recipeId}/popular
 */

const NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';
const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.';
const RECIPE_UNAVAILABLE_MESSAGE = 'Không thể dùng công thức này ở thời điểm hiện tại.';

export class RecipeCollectionService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly accessGuard: IAccessGuard,
    private readonly recipeSourcePort: RecipeSourcePort,
    private readonly recipeRepo: RecipeRepository,
    private readonly collectionRepo: CollectionRepository,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  async saveCandidate(
    caller: Caller,
    scopeId: Id,
    command: SaveCandidateCommand,
    correlationId = 'save-candidate'
  ): Promise<SaveCandidateResult> {
    if (!isValidUuid(command.candidateId)) {
      throw AppError.validationFailed('Mã ứng viên không hợp lệ.', [
        {
          field: 'candidateId',
          code: 'INVALID_UUID',
          message: 'Trường candidateId phải là UUID hợp lệ.'
        }
      ]);
    }
    if (command.confirmed !== true) {
      throw AppError.validationFailed(
        'Cần xác nhận trước khi lưu công thức AI vào bộ sưu tập cá nhân.',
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

    try {
      return await this.executeSaveCandidateTx(caller, scopeId, command.candidateId, correlationId);
    } catch (err) {
      if (isUniqueConstraintError(err, 'RECIPE_OWNER_SOURCE_CANDIDATE')) {
        // Concurrent double-click race (SQ-12, H4): re-verify live access & ownership in fresh read TX
        return this.loadExistingAfterRace(caller, scopeId, command.candidateId);
      }
      throw err;
    }
  }

  private async executeSaveCandidateTx(
    caller: Caller,
    scopeId: Id,
    candidateId: Id,
    correlationId: string
  ): Promise<SaveCandidateResult> {
    return this.txManager.withTransaction(async (tx) => {
      // 1. Verify current scope access (rejects outsider / removed member / ADMIN with 404)
      const access = await this.accessGuard.authorize(caller, scopeId, 'AI_SUGGEST', tx);

      const personalScopeId = await this.collectionRepo.findPersonalScopeId(caller.accountId, tx);
      if (!personalScopeId) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }

      // 2. Verify candidate belongs to this scope and was requested by this caller BEFORE checking saved receipt
      const ref = await this.recipeRepo.findReference(access, { candidateId }, tx);
      if (
        !ref ||
        ref.kind !== 'AI_CANDIDATE' ||
        ref.scopeId !== access.scopeId ||
        ref.requestedBy !== caller.accountId
      ) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }

      // 3. Idempotent return if already saved by this owner for this candidate (200 OK)
      const existing = await this.recipeRepo.findSavedByCandidate(personalScopeId, candidateId, tx);
      if (existing) {
        return { saved: existing, created: false };
      }

      // 4. Lock account & profile in deadlock-free order (account -> catalog shared -> scope)
      const lockedProfile = await this.collectionRepo.lockAccountAndProfile(tx, caller.accountId);
      if (!lockedProfile) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }

      // Re-check after lock to avoid duplicate insert under lock wait
      const existingAfterLock = await this.recipeRepo.findSavedByCandidate(
        personalScopeId,
        candidateId,
        tx
      );
      if (existingAfterLock) {
        return { saved: existingAfterLock, created: false };
      }

      // 5. Mandatory H4 post-validation in NEW_USE mode (acquires shared catalog lock,
      //    rechecks diner grants/profiles, AI_REQUEST_RULE, AI_REQUEST_EXCLUDED_FOOD, and fallback status)
      const resolved = await this.recipeSourcePort.resolveForPlan(
        access,
        { candidateId },
        'NEW_USE',
        tx
      );

      // 6. Persist personal recipe + revision + ingredients + RECIPE_STEP (split from instructions JSON)
      const now = this.clock.nowInstant();
      const saved = await this.recipeRepo.insertPersonalRecipe(tx, {
        candidateId,
        ownerScopeId: personalScopeId,
        createdBy: caller.accountId,
        title: resolved.title,
        baseServings: resolved.baseServings,
        ingredients: resolved.ingredients,
        steps: resolved.steps,
        createdAt: now
      });

      // 7. Auto-link RECIPE_FAVORITE and bump profile.version in the same TX (H4, SQ-12)
      await this.collectionRepo.setFavorite(tx, caller.accountId, saved.recipeId, true, now);

      // 8. Audit in the same TX
      await this.auditPort.append(tx, {
        actorAccountId: caller.accountId,
        scopeId: personalScopeId,
        action: 'RECIPE_CANDIDATE_SAVED',
        targetType: 'RECIPE',
        targetId: saved.recipeId,
        targetVersion: 1,
        correlationId,
        metadata: {
          sourceCandidateId: candidateId,
          sourceScopeId: scopeId,
          recipeVersionId: saved.recipeVersionId
        }
      });

      return { saved, created: true };
    });
  }

  private async loadExistingAfterRace(
    caller: Caller,
    scopeId: Id,
    candidateId: Id
  ): Promise<SaveCandidateResult> {
    return this.txManager.withTransaction(async (tx) => {
      const access = await this.accessGuard.authorize(caller, scopeId, 'AI_SUGGEST', tx);
      const personalScopeId = await this.collectionRepo.findPersonalScopeId(caller.accountId, tx);
      if (!personalScopeId) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }
      const ref = await this.recipeRepo.findReference(access, { candidateId }, tx);
      if (
        !ref ||
        ref.kind !== 'AI_CANDIDATE' ||
        ref.scopeId !== access.scopeId ||
        ref.requestedBy !== caller.accountId
      ) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }
      const existing = await this.recipeRepo.findSavedByCandidate(personalScopeId, candidateId, tx);
      if (!existing) {
        throw AppError.conflict(
          'CONCURRENT_MODIFICATION',
          'Không thể đọc lại công thức vừa lưu. Vui lòng thử lại.'
        );
      }
      return { saved: existing, created: false };
    });
  }

  async listCollection(
    caller: Caller,
    scopeId: Id,
    query: CollectionQuery
  ): Promise<Page<CollectionItem>> {
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorize(caller, scopeId, 'READ', tx);
      const capturedAt = this.clock.nowInstant();

      if (query.kind === 'FAVORITE') {
        const personalScopeId = await this.collectionRepo.findPersonalScopeId(caller.accountId, tx);
        if (!personalScopeId) {
          throw AppError.notFound(NOT_FOUND_MESSAGE);
        }

        if (query.recipeId !== undefined) {
          const recipe = await this.recipeRepo.findVisibleRecipe(
            query.recipeId,
            personalScopeId,
            tx
          );
          if (!recipe) {
            throw AppError.notFound(NOT_FOUND_MESSAGE);
          }
          const profileVersion = await this.collectionRepo.getProfileVersion(caller.accountId, tx);
          if (profileVersion === null) {
            throw AppError.notFound(NOT_FOUND_MESSAGE);
          }
          const marked = await this.collectionRepo.isFavorite(
            caller.accountId,
            query.recipeId,
            tx
          );
          return {
            items: [
              {
                recipeId: recipe.recipeId,
                recipeVersionId: recipe.recipeVersionId,
                title: recipe.title,
                status: recipe.status,
                marked,
                version: profileVersion
              }
            ],
            page: 1,
            pageSize: query.page.pageSize,
            total: 1,
            capturedAt
          };
        }

        const listed = await this.collectionRepo.listFavorites(
          caller.accountId,
          personalScopeId,
          query.page,
          tx
        );
        return {
          items: listed.items,
          page: query.page.page,
          pageSize: query.page.pageSize,
          total: listed.total,
          capturedAt
        };
      }

      // kind === 'POPULAR' (scoped to `scopeId`; never leaks private personal recipes in group scope)
      if (query.recipeId !== undefined) {
        const recipe = await this.recipeRepo.findVisibleRecipe(query.recipeId, scopeId, tx);
        if (!recipe) {
          throw AppError.notFound(NOT_FOUND_MESSAGE);
        }
        const mark = await this.collectionRepo.findPopularMark(
          scopeId,
          query.recipeId,
          tx,
          false
        );
        return {
          items: [
            {
              recipeId: recipe.recipeId,
              recipeVersionId: recipe.recipeVersionId,
              title: recipe.title,
              status: recipe.status,
              marked: mark?.isMarked ?? false,
              version: mark?.version ?? null
            }
          ],
          page: 1,
          pageSize: query.page.pageSize,
          total: 1,
          capturedAt
        };
      }

      const listed = await this.collectionRepo.listPopular(scopeId, query.page, tx);
      return {
        items: listed.items,
        page: query.page.page,
        pageSize: query.page.pageSize,
        total: listed.total,
        capturedAt
      };
    });
  }

  async setFavorite(
    caller: Caller,
    scopeId: Id,
    recipeId: Id,
    command: SetFavoriteCommand,
    correlationId = 'set-favorite'
  ): Promise<FlagView> {
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorize(caller, scopeId, 'READ', tx);

      const personalScopeId = await this.collectionRepo.findPersonalScopeId(caller.accountId, tx);
      if (!personalScopeId) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }

      const lockedProfile = await this.collectionRepo.lockAccountAndProfile(tx, caller.accountId);
      if (!lockedProfile) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }

      const recipe = await this.recipeRepo.findVisibleRecipe(recipeId, personalScopeId, tx);
      if (!recipe) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }

      if (lockedProfile.profileVersion !== command.expectedVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const currentlyMarked = await this.collectionRepo.isFavorite(caller.accountId, recipeId, tx);
      if (currentlyMarked === command.marked) {
        // Idempotent no-op with matching version: no version bump, no audit
        return {
          recipeId,
          marked: command.marked,
          version: lockedProfile.profileVersion
        };
      }

      if (command.marked && recipe.status !== 'ACTIVE') {
        throw AppError.validationFailed(
          RECIPE_UNAVAILABLE_MESSAGE,
          undefined,
          'RECIPE_UNAVAILABLE'
        );
      }

      const now = this.clock.nowInstant();
      const updated = await this.collectionRepo.setFavorite(
        tx,
        caller.accountId,
        recipeId,
        command.marked,
        now
      );

      if (updated.changed) {
        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId: personalScopeId,
          action: 'RECIPE_FAVORITE_UPDATED',
          targetType: 'RECIPE',
          targetId: recipeId,
          targetVersion: updated.profileVersion,
          correlationId,
          metadata: {
            marked: command.marked,
            profileVersion: updated.profileVersion
          }
        });
      }

      return {
        recipeId,
        marked: command.marked,
        version: updated.profileVersion
      };
    });
  }

  async setPopular(
    caller: Caller,
    scopeId: Id,
    recipeId: Id,
    command: SetPopularCommand,
    correlationId = 'set-popular'
  ): Promise<FlagView> {
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.authorize(caller, scopeId, 'WRITE', tx);

      // Lock scope in deadlock-free order before reading/inserting scope popular mark
      const scopeExists = await this.collectionRepo.lockScope(tx, scopeId);
      if (!scopeExists) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }

      // Recipe must be visible in `scopeId` (CURATED or owned by `scopeId`); never leaks personal recipes in group scope
      const recipe = await this.recipeRepo.findVisibleRecipe(recipeId, scopeId, tx);
      if (!recipe) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }

      const existing = await this.collectionRepo.findPopularMark(scopeId, recipeId, tx, true);
      if (!existing) {
        if (command.expectedVersion !== null) {
          throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
        }
        if (!command.marked) {
          // Null expectedVersion + marked=false when row does not exist => no-op (SQ-12)
          return {
            recipeId,
            marked: false,
            version: null
          };
        }
        if (recipe.status !== 'ACTIVE') {
          throw AppError.validationFailed(
            RECIPE_UNAVAILABLE_MESSAGE,
            undefined,
            'RECIPE_UNAVAILABLE'
          );
        }
      } else {
        if (command.expectedVersion !== existing.version) {
          throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
        }
        if (existing.isMarked === command.marked) {
          // Matching state & version => no-op, no version bump, no audit
          return {
            recipeId,
            marked: command.marked,
            version: existing.version
          };
        }
        if (command.marked && recipe.status !== 'ACTIVE') {
          throw AppError.validationFailed(
            RECIPE_UNAVAILABLE_MESSAGE,
            undefined,
            'RECIPE_UNAVAILABLE'
          );
        }
      }

      const updated = await this.collectionRepo.setPopular(
        tx,
        scopeId,
        recipeId,
        caller.accountId,
        command.marked,
        command.expectedVersion
      );

      if (updated.changed) {
        await this.auditPort.append(tx, {
          actorAccountId: caller.accountId,
          scopeId,
          action: 'RECIPE_POPULAR_UPDATED',
          targetType: 'RECIPE',
          targetId: recipeId,
          targetVersion: updated.flag.version,
          correlationId,
          metadata: {
            marked: command.marked,
            version: updated.flag.version
          }
        });
      }

      return updated.flag;
    });
  }
}
