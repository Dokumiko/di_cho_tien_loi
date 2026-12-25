import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type {
  CatalogLookup,
  FoodRuleAssessment,
  RecipeDraftInput
} from '../../contracts/catalog.js';
import type {
  CatalogUnitRepository,
  RecipeDraftCommand,
  RecipeLibraryDeactivateInput,
  RecipeLibraryDetail,
  RecipeLibraryListFilter,
  RecipeLibraryPreviewCommand,
  RecipeLibraryPreviewResult,
  RecipeLibraryReadRepository
} from '../../contracts/catalog-admin.js';
import type { Caller, Clock, Id, Page, Version } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type {
  RecipeLibrarySummary,
  RecipeLibraryWritePort,
  RecipeVersionView,
  ValidatedRecipe,
  ValidatedRecipeRuleTag,
  ValidatedRecipeStep
} from '../../contracts/recipes.js';
import type { TransactionManager } from '../../contracts/tx.js';
import { formatCanonicalDecimal } from '../../domain/shared/decimal.js';

/**
 * RecipeLibraryService (control) for UC-14 / ST-40 (TKCT-BT-1.0, CD-05, H4, SQ-14c, DB-T18).
 *
 * Invariants:
 * - Only manages CURATED recipes (owner_scope_id IS NULL); PERSONAL/AI_SAVED return 404.
 * - Every public entry requires ADMIN ACTIVE via `IAccessGuard.requireAdmin`.
 * - Publish (C11/C12) takes exclusive `catalog` advisory lock and re-validates all
 *   foods/conversions/rules ACTIVE inside the same transaction before calling `RecipeLibraryWritePort`.
 * - Revisions are append-only (old revisions remain immutable for historical meal plans).
 * - Delete (C14) only succeeds when unreferenced and no open moderation case; otherwise 409 REFERENCED.
 */

const MAX_LIST_ITEMS = 100;
const MAX_STEP_LENGTH = 2000;
const MAX_REASON_LENGTH = 500;
const MAX_EVIDENCE_NOTE_LENGTH = 1000;

const VALID_ASSESSMENTS = new Set<FoodRuleAssessment>(['CONTAINS', 'COMPATIBLE', 'INCOMPATIBLE']);

const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.';
const NOT_FOUND_MESSAGE = 'Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.';

function validateAndNormalizeDraftStructure(cmd: RecipeDraftCommand): {
  readonly draftInput: RecipeDraftInput;
  readonly normalizedSteps: readonly ValidatedRecipeStep[];
  readonly normalizedRuleTags: readonly ValidatedRecipeRuleTag[];
  readonly title: string;
} {
  const fieldErrors: FieldError[] = [];

  const title = cmd.title.trim();
  if (title.length < 1 || title.length > 200) {
    fieldErrors.push({
      field: 'title',
      code: 'INVALID_LENGTH',
      message: 'Tên công thức phải dài từ 1 đến 200 ký tự.'
    });
  }

  if (cmd.ingredients.length < 1 || cmd.ingredients.length > MAX_LIST_ITEMS) {
    fieldErrors.push({
      field: 'ingredients',
      code: 'INVALID',
      message: `Công thức phải có từ 1 đến ${MAX_LIST_ITEMS} nguyên liệu.`
    });
  }

  const normalizedSteps: ValidatedRecipeStep[] = [];
  if (cmd.steps.length < 1 || cmd.steps.length > MAX_LIST_ITEMS) {
    fieldErrors.push({
      field: 'steps',
      code: 'INVALID',
      message: `Công thức phải có từ 1 đến ${MAX_LIST_ITEMS} bước thực hiện.`
    });
  } else {
    const seenStepNos = new Set<number>();
    for (let i = 0; i < cmd.steps.length; i += 1) {
      const step = cmd.steps[i]!;
      if (!Number.isInteger(step.stepNo) || step.stepNo < 1) {
        fieldErrors.push({
          field: `steps[${i}].stepNo`,
          code: 'INVALID',
          message: 'Số thứ tự bước phải là số nguyên dương.'
        });
        continue;
      }
      if (seenStepNos.has(step.stepNo)) {
        fieldErrors.push({
          field: `steps[${i}].stepNo`,
          code: 'DUPLICATE_STEP',
          message: 'Số thứ tự bước không được trùng lặp.'
        });
        continue;
      }
      seenStepNos.add(step.stepNo);

      const instruction = step.instruction.trim();
      if (instruction.length < 1 || instruction.length > MAX_STEP_LENGTH) {
        fieldErrors.push({
          field: `steps[${i}].instruction`,
          code: 'INVALID_LENGTH',
          message: `Nội dung bước phải dài từ 1 đến ${MAX_STEP_LENGTH} ký tự.`
        });
        continue;
      }
      normalizedSteps.push({ stepNo: step.stepNo, instruction });
    }
  }

  const normalizedRuleTags: ValidatedRecipeRuleTag[] = [];
  if (cmd.ruleTags.length > MAX_LIST_ITEMS) {
    fieldErrors.push({
      field: 'ruleTags',
      code: 'INVALID',
      message: `Số thẻ quy tắc tối đa là ${MAX_LIST_ITEMS}.`
    });
  } else {
    const seenRules = new Set<Id>();
    for (let i = 0; i < cmd.ruleTags.length; i += 1) {
      const tag = cmd.ruleTags[i]!;
      if (seenRules.has(tag.ruleId)) {
        fieldErrors.push({
          field: `ruleTags[${i}].ruleId`,
          code: 'DUPLICATE_RULE',
          message: 'Mỗi quy tắc chỉ được gắn một lần trong công thức.'
        });
        continue;
      }
      seenRules.add(tag.ruleId);

      if (!VALID_ASSESSMENTS.has(tag.assessment)) {
        fieldErrors.push({
          field: `ruleTags[${i}].assessment`,
          code: 'INVALID',
          message: 'Đánh giá phải thuộc CONTAINS, COMPATIBLE hoặc INCOMPATIBLE.'
        });
        continue;
      }

      let evidenceNote: string | null | undefined;
      if (tag.evidenceNote !== undefined && tag.evidenceNote !== null) {
        const trimmed = tag.evidenceNote.trim();
        if (trimmed.length > MAX_EVIDENCE_NOTE_LENGTH) {
          fieldErrors.push({
            field: `ruleTags[${i}].evidenceNote`,
            code: 'INVALID_LENGTH',
            message: `Ghi chú chứng cứ tối đa ${MAX_EVIDENCE_NOTE_LENGTH} ký tự.`
          });
          continue;
        }
        evidenceNote = trimmed.length > 0 ? trimmed : null;
      }

      normalizedRuleTags.push({
        ruleId: tag.ruleId,
        assessment: tag.assessment,
        ...(evidenceNote !== undefined ? { evidenceNote } : {})
      });
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', fieldErrors);
  }

  normalizedSteps.sort((a, b) => a.stepNo - b.stepNo);

  const draftInput: RecipeDraftInput = {
    title,
    baseServings: cmd.baseServings,
    ingredients: cmd.ingredients,
    steps: normalizedSteps.map((s) => s.instruction),
    ruleIds: normalizedRuleTags.map((t) => t.ruleId)
  };

  return { draftInput, normalizedSteps, normalizedRuleTags, title };
}

function normalizeVersion(version: Version): Version {
  if (!Number.isInteger(version) || version < 1) {
    throw AppError.validationFailed('Phiên bản dữ liệu không hợp lệ.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_VERSION',
        message: 'Phiên bản phải là số nguyên dương.'
      }
    ]);
  }
  return version;
}

export class RecipeLibraryService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly catalogUnitRepo: Pick<CatalogUnitRepository, 'acquireWriteLock'>,
    private readonly readRepo: RecipeLibraryReadRepository,
    private readonly libraryWritePort: RecipeLibraryWritePort,
    private readonly catalogLookup: CatalogLookup,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  async listRecipes(
    admin: Caller,
    filter: RecipeLibraryListFilter
  ): Promise<Page<RecipeLibrarySummary>> {
    await this.accessGuard.requireAdmin(admin);
    const { items, total } = await this.readRepo.listCuratedRecipes(filter);
    return {
      items,
      page: filter.page.page,
      pageSize: filter.page.pageSize,
      total,
      capturedAt: this.clock.nowInstant()
    };
  }

  async getRecipe(
    admin: Caller,
    recipeId: Id,
    revisionId?: Id | null
  ): Promise<RecipeLibraryDetail> {
    await this.accessGuard.requireAdmin(admin);
    const detail = await this.readRepo.getCuratedRecipeDetail(recipeId, revisionId);
    if (!detail) {
      throw AppError.notFound(NOT_FOUND_MESSAGE);
    }
    return detail;
  }

  async previewRecipe(
    admin: Caller,
    cmd: RecipeLibraryPreviewCommand
  ): Promise<RecipeLibraryPreviewResult> {
    await this.accessGuard.requireAdmin(admin);

    if (cmd.targetId) {
      const existing = await this.readRepo.getCuratedRecipeDetail(cmd.targetId);
      if (!existing) {
        throw AppError.notFound(NOT_FOUND_MESSAGE);
      }
      if (cmd.expectedVersion !== undefined && cmd.expectedVersion !== null) {
        normalizeVersion(cmd.expectedVersion);
        if (existing.version !== cmd.expectedVersion) {
          throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
        }
      }
    }

    const { draftInput } = validateAndNormalizeDraftStructure(cmd);
    const validation = await this.catalogLookup.validateRecipeDraft(draftInput);
    if (!validation.valid) {
      throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', validation.errors);
    }

    return {
      valid: true,
      normalizedIngredients: validation.normalizedIngredients.map((item) => ({
        foodId: item.foodId,
        quantity: formatCanonicalDecimal(item.quantity),
        conversionId: item.conversionId,
        standardUnitId: item.standardQuantity.standardUnitId
      })),
      warnings: []
    };
  }

  async publishRevision(
    admin: Caller,
    recipeId: Id | null,
    expectedVersion: Version | null,
    cmd: RecipeDraftCommand,
    correlationId: string
  ): Promise<RecipeVersionView> {
    if (recipeId !== null) {
      if (expectedVersion === null) {
        throw AppError.validationFailed('Thiếu phiên bản hiện tại của công thức.', [
          {
            field: 'expectedVersion',
            code: 'REQUIRED',
            message: 'expectedVersion là bắt buộc khi phát hành phiên bản mới.'
          }
        ]);
      }
      normalizeVersion(expectedVersion);
    }

    const { draftInput, normalizedSteps, normalizedRuleTags, title } =
      validateAndNormalizeDraftStructure(cmd);

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);
      await this.catalogUnitRepo.acquireWriteLock(tx);

      let lockedHeader;
      if (recipeId !== null) {
        lockedHeader = await this.libraryWritePort.lockRecipe(tx, admin, recipeId);
        if (lockedHeader.version !== expectedVersion) {
          throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
        }
      }

      // Mandatory in-TX recheck of ACTIVE food, conversion, and dietary rules (SQ-14c, DB-T18)
      const validation = await this.catalogLookup.validateRecipeDraft(draftInput, tx);
      if (!validation.valid) {
        throw AppError.validationFailed('Kiểm tra lại giá trị trong yêu cầu.', validation.errors);
      }

      const validated: ValidatedRecipe = {
        title,
        baseServings: formatCanonicalDecimal(cmd.baseServings),
        ingredients: validation.normalizedIngredients.map((item) => ({
          foodId: item.foodId,
          quantity: formatCanonicalDecimal(item.quantity),
          conversionId: item.conversionId
        })),
        steps: normalizedSteps,
        ruleTags: normalizedRuleTags,
        safetyReviewed: true
      };

      const published = await this.libraryWritePort.insertRevision(
        tx,
        admin,
        recipeId,
        expectedVersion,
        validated,
        lockedHeader
      );

      await this.auditPort.append(tx, {
        actorAccountId: admin.accountId,
        scopeId: null,
        action:
          recipeId === null ? 'LIBRARY_RECIPE_PUBLISHED' : 'LIBRARY_RECIPE_REVISION_PUBLISHED',
        targetType: 'RECIPE',
        targetId: published.recipeId,
        targetVersion: published.version,
        metadata: {
          recipeVersionId: published.currentRevisionId,
          revisionNo: published.revisionNo
        },
        correlationId
      });

      return published;
    });
  }

  async deactivateRecipe(
    admin: Caller,
    recipeId: Id,
    input: RecipeLibraryDeactivateInput,
    correlationId: string
  ): Promise<RecipeLibrarySummary> {
    const expectedVersion = normalizeVersion(input.expectedVersion);
    const reason = input.reason.trim();
    if (reason.length < 1 || reason.length > MAX_REASON_LENGTH) {
      throw AppError.validationFailed('Lý do ngừng sử dụng không hợp lệ.', [
        {
          field: 'reason',
          code: 'INVALID_LENGTH',
          message: `Lý do phải dài từ 1 đến ${MAX_REASON_LENGTH} ký tự.`
        }
      ]);
    }

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);
      await this.catalogUnitRepo.acquireWriteLock(tx);

      const header = await this.libraryWritePort.lockRecipe(tx, admin, recipeId);
      if (header.version !== expectedVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const summary = await this.libraryWritePort.deactivate(
        tx,
        admin,
        recipeId,
        expectedVersion,
        header
      );

      if (header.status !== 'INACTIVE') {
        await this.auditPort.append(tx, {
          actorAccountId: admin.accountId,
          scopeId: null,
          action: 'LIBRARY_RECIPE_DEACTIVATED',
          targetType: 'RECIPE',
          targetId: summary.recipeId,
          targetVersion: summary.version,
          metadata: { reason },
          correlationId
        });
      }

      return summary;
    });
  }

  async deleteUnreferenced(
    admin: Caller,
    recipeId: Id,
    expectedVersionRaw: Version,
    correlationId: string
  ): Promise<void> {
    const expectedVersion = normalizeVersion(expectedVersionRaw);

    await this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);
      await this.catalogUnitRepo.acquireWriteLock(tx);

      await this.libraryWritePort.deleteUnreferenced(tx, admin, recipeId, expectedVersion);

      await this.auditPort.append(tx, {
        actorAccountId: admin.accountId,
        scopeId: null,
        action: 'LIBRARY_RECIPE_DELETED',
        targetType: 'RECIPE',
        targetId: recipeId,
        targetVersion: expectedVersion,
        metadata: {},
        correlationId
      });
    });
  }
}
