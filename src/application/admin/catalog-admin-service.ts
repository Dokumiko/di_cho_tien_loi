import type { IAccessGuard } from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type {
  DietaryRuleKind,
  FoodRuleAssessment
} from '../../contracts/catalog.js';
import {
  EVALUATOR_KEY_ALLOWLIST,
  mapSlugToRefType,
  type CatalogCategoryDetail,
  type CatalogConversionDetail,
  type CatalogCreateInput,
  type CatalogDeactivateInput,
  type CatalogDietaryRuleDetail,
  type CatalogFoodDetail,
  type CatalogListFilter,
  type CatalogPreviewInput,
  type CatalogPreviewResult,
  type CatalogRecordDetail,
  type CatalogTypeSlug,
  type CatalogUnitDetail,
  type CatalogUnitRepository,
  type CatalogUpdateInput,
  type CategoryWriteInput,
  type ConversionCreateInput,
  type ConversionUpdateInput,
  type DietaryRuleWriteInput,
  type FoodRuleAssessmentInput,
  type FoodWriteInput,
  type UnitWriteInput
} from '../../contracts/catalog-admin.js';
import type { Caller, Clock, Id, Page, Version } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type { TransactionManager, TxContext } from '../../contracts/tx.js';
import * as ConversionPolicy from '../../domain/catalog/conversion-policy.js';
import { formatCanonicalDecimal, parsePositiveFactor } from '../../domain/shared/decimal.js';

/**
 * CatalogAdminService (control) for UC-14 / ST-39 (TKCT-BT-1.0, CD-05, SD-14A/B, DB-T10/18).
 *
 * Invariants:
 * - Every public entry requires ADMIN ACTIVE via `IAccessGuard.requireAdmin`.
 * - Every write transaction takes exclusive `catalog` advisory lock (`pg_advisory_xact_lock`).
 * - Conversion updates disable the current enabled row and insert revision_no + 1 (old factor immutable).
 * - Physical delete requires referenceCount === 0 and no open moderation case; otherwise 409 REFERENCED
 *   (never auto-falls back to deactivate).
 * - Storage guide is reference-only and never modifies existing lot expiry dates.
 */

const MAX_CODE_LENGTH = 64;
const MAX_NAME_LENGTH = 200;
const MAX_STORAGE_GUIDE_LENGTH = 2000;
const MAX_REASON_LENGTH = 500;
const MAX_EVIDENCE_NOTE_LENGTH = 1000;
const MAX_RULE_ASSESSMENTS = 100;

const VALID_RULE_KINDS = new Set<DietaryRuleKind>(['ALLERGEN', 'DIET', 'TASTE']);
const VALID_ASSESSMENTS = new Set<FoodRuleAssessment>(['CONTAINS', 'COMPATIBLE', 'INCOMPATIBLE']);
const VALID_EVALUATOR_KEYS = new Set<string>(EVALUATOR_KEY_ALLOWLIST);

const VERSION_CONFLICT_MESSAGE = 'Dữ liệu đã thay đổi. Tải lại trước khi xác nhận.';
const REFERENCED_MESSAGE = 'Mục còn tham chiếu. Có thể chọn Ngừng sử dụng.';

function normalizeCode(raw: string, fieldName = 'code'): string {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_CODE_LENGTH) {
    throw AppError.validationFailed('Mã danh mục không hợp lệ.', [
      {
        field: fieldName,
        code: 'INVALID_LENGTH',
        message: `Mã phải dài từ 1 đến ${MAX_CODE_LENGTH} ký tự.`
      }
    ]);
  }
  return trimmed;
}

function normalizeName(raw: string, fieldName = 'name'): string {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_NAME_LENGTH) {
    throw AppError.validationFailed('Tên hiển thị không hợp lệ.', [
      {
        field: fieldName,
        code: 'INVALID_LENGTH',
        message: `Tên phải dài từ 1 đến ${MAX_NAME_LENGTH} ký tự.`
      }
    ]);
  }
  return trimmed;
}

function normalizeOptionalText(
  raw: string | null | undefined,
  maxLength: number,
  fieldName: string
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw AppError.validationFailed(`Trường "${fieldName}" vượt quá độ dài cho phép.`, [
      {
        field: fieldName,
        code: 'INVALID_LENGTH',
        message: `Độ dài tối đa là ${maxLength} ký tự.`
      }
    ]);
  }
  return trimmed;
}

function normalizeReason(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_REASON_LENGTH) {
    throw AppError.validationFailed('Lý do ngừng sử dụng không hợp lệ.', [
      {
        field: 'reason',
        code: 'INVALID_LENGTH',
        message: `Lý do phải dài từ 1 đến ${MAX_REASON_LENGTH} ký tự.`
      }
    ]);
  }
  return trimmed;
}

function normalizeVersion(version: Version, fieldName = 'expectedVersion'): Version {
  if (!Number.isInteger(version) || version < 1) {
    throw AppError.validationFailed('Phiên bản dữ liệu không hợp lệ.', [
      {
        field: fieldName,
        code: 'INVALID_VERSION',
        message: 'Phiên bản phải là số nguyên dương.'
      }
    ]);
  }
  return version;
}

export class CatalogAdminService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly repo: CatalogUnitRepository,
    private readonly accessGuard: IAccessGuard,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  async listRecords(
    admin: Caller,
    type: CatalogTypeSlug,
    filter: CatalogListFilter
  ): Promise<Page<CatalogRecordDetail>> {
    await this.accessGuard.requireAdmin(admin);
    const { items, total } = await this.repo.listRecords(type, filter);
    return {
      items,
      page: filter.page.page,
      pageSize: filter.page.pageSize,
      total,
      capturedAt: this.clock.nowInstant()
    };
  }

  async getRecord(
    admin: Caller,
    type: CatalogTypeSlug,
    id: Id
  ): Promise<CatalogRecordDetail> {
    await this.accessGuard.requireAdmin(admin);
    const record = await this.repo.getRecord(type, id);
    if (!record) {
      throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
    }
    return record;
  }

  async previewChange(
    admin: Caller,
    type: CatalogTypeSlug,
    input: CatalogPreviewInput
  ): Promise<CatalogPreviewResult> {
    await this.accessGuard.requireAdmin(admin);
    const warnings: string[] = [];

    let existing: CatalogRecordDetail | null = null;
    if (input.targetId) {
      existing = await this.repo.getRecord(type, input.targetId);
      if (!existing) {
        throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
      }
      if (input.expectedVersion !== undefined && input.expectedVersion !== null) {
        normalizeVersion(input.expectedVersion);
        if (existing.version !== input.expectedVersion) {
          throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
        }
      }
    }

    if (type === 'category') {
      const parsed = this.validateCategoryPayload(input.payload as unknown as CategoryWriteInput);
      if (parsed.storageGuide) {
        warnings.push('Hướng dẫn bảo quản chỉ mang tính tham khảo, không tự động sửa hạn dùng lô.');
      }
      if (!existing) {
        return { referenceCount: 0, newRevision: false, canDelete: true, warnings };
      }
      const refs = await this.repo.countReferences('category', existing.ref.id);
      return {
        referenceCount: refs.referenceCount,
        newRevision: false,
        canDelete: refs.referenceCount === 0 && refs.openModerationCaseCount === 0,
        warnings
      };
    }

    if (type === 'food') {
      const parsed = await this.validateFoodPayload(input.payload as unknown as FoodWriteInput);
      if (parsed.storageGuide) {
        warnings.push('Hướng dẫn bảo quản chỉ mang tính tham khảo, không tự động sửa hạn dùng lô.');
      }
      if (!parsed.safetyReviewed) {
        warnings.push('Thực phẩm chưa được đánh dấu đã rà soát an toàn.');
      }
      if (!existing) {
        return { referenceCount: 0, newRevision: false, canDelete: true, warnings };
      }
      const refs = await this.repo.countReferences('food', existing.ref.id);
      return {
        referenceCount: refs.referenceCount,
        newRevision: false,
        canDelete: refs.referenceCount === 0 && refs.openModerationCaseCount === 0,
        warnings
      };
    }

    if (type === 'unit') {
      const parsed = this.validateUnitPayload(input.payload as unknown as UnitWriteInput);
      if (!existing) {
        return { referenceCount: 0, newRevision: false, canDelete: true, warnings };
      }
      const existingUnit = existing as CatalogUnitDetail;
      const refs = await this.repo.countReferences('unit', existingUnit.ref.id);
      if (existingUnit.dimensionCode !== parsed.dimensionCode && refs.referenceCount > 0) {
        throw AppError.validationFailed(
          'Không thể đổi đại lượng của đơn vị đã có tỷ lệ quy đổi tham chiếu.',
          [
            {
              field: 'dimensionCode',
              code: 'DIMENSION_MISMATCH',
              message: 'Đơn vị đang được tham chiếu nên không thể đổi đại lượng.'
            }
          ],
          'DIMENSION_MISMATCH'
        );
      }
      return {
        referenceCount: refs.referenceCount,
        newRevision: false,
        canDelete: refs.referenceCount === 0 && refs.openModerationCaseCount === 0,
        warnings
      };
    }

    if (type === 'conversion') {
      if (existing) {
        const currentConv = existing as CatalogConversionDetail;
        const payload = input.payload as unknown as ConversionUpdateInput;
        if (payload.fromUnitId && payload.fromUnitId !== currentConv.fromUnitId) {
          throw AppError.validationFailed('Không thể thay đổi đơn vị nguồn của tỷ lệ quy đổi.', [
            {
              field: 'fromUnitId',
              code: 'IMMUTABLE_FIELD',
              message: 'Đơn vị nguồn không được thay đổi khi tạo revision mới.'
            }
          ]);
        }
        if (payload.toUnitId && payload.toUnitId !== currentConv.toUnitId) {
          throw AppError.validationFailed('Không thể thay đổi đơn vị đích của tỷ lệ quy đổi.', [
            {
              field: 'toUnitId',
              code: 'IMMUTABLE_FIELD',
              message: 'Đơn vị đích không được thay đổi khi tạo revision mới.'
            }
          ]);
        }
        await this.validateConversionPairAndFactor(
          currentConv.fromUnitId,
          currentConv.toUnitId,
          payload.factor
        );
        const refs = await this.repo.countReferences('conversion', currentConv.ref.id);
        return {
          referenceCount: refs.referenceCount,
          newRevision: true,
          canDelete: refs.referenceCount === 0 && refs.openModerationCaseCount === 0,
          warnings
        };
      }

      const payload = input.payload as unknown as ConversionCreateInput;
      await this.validateConversionPairAndFactor(
        payload.fromUnitId,
        payload.toUnitId,
        payload.factor
      );
      const activePair = await this.repo.findEnabledConversionByPair(
        payload.fromUnitId,
        payload.toUnitId
      );
      if (activePair) {
        const pairRefs = await this.repo.countConversionPairReferences(
          payload.fromUnitId,
          payload.toUnitId
        );
        return {
          referenceCount: pairRefs.referenceCount,
          newRevision: true,
          canDelete: pairRefs.referenceCount === 0 && pairRefs.openModerationCaseCount === 0,
          warnings
        };
      }
      return {
        referenceCount: 0,
        newRevision: false,
        canDelete: true,
        warnings
      };
    }

    // dietary-rule
    await this.validateDietaryRulePayload(input.payload as unknown as DietaryRuleWriteInput);
    if (!existing) {
      return { referenceCount: 0, newRevision: false, canDelete: true, warnings };
    }
    const refs = await this.repo.countReferences('dietary-rule', existing.ref.id);
    return {
      referenceCount: refs.referenceCount,
      newRevision: false,
      canDelete: refs.referenceCount === 0 && refs.openModerationCaseCount === 0,
      warnings
    };
  }

  async createRecord(
    admin: Caller,
    type: CatalogTypeSlug,
    input: CatalogCreateInput,
    correlationId: string
  ): Promise<CatalogRecordDetail> {
    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);
      await this.repo.acquireWriteLock(tx);

      let created: CatalogRecordDetail;

      if (type === 'category') {
        const validated = this.validateCategoryPayload(input as CategoryWriteInput);
        created = await this.repo.createCategory(tx, validated);
      } else if (type === 'food') {
        const validated = await this.validateFoodPayload(input as FoodWriteInput, tx);
        created = await this.repo.createFood(tx, validated);
      } else if (type === 'unit') {
        const validated = this.validateUnitPayload(input as UnitWriteInput);
        created = await this.repo.createUnit(tx, validated);
      } else if (type === 'conversion') {
        const raw = input as ConversionCreateInput;
        const normalizedFactor = await this.validateConversionPairAndFactor(
          raw.fromUnitId,
          raw.toUnitId,
          raw.factor,
          tx
        );
        const existingEnabled = await this.repo.findEnabledConversionByPair(
          raw.fromUnitId,
          raw.toUnitId,
          tx,
          true
        );
        if (existingEnabled) {
          throw AppError.conflict(
            'DUPLICATE_CODE',
            'Cặp đơn vị này đã có tỷ lệ quy đổi đang hoạt động. Vui lòng cập nhật để tạo revision mới.',
            [
              {
                field: 'fromUnitId',
                code: 'INVALID',
                message: 'Cặp đơn vị đã có tỷ lệ quy đổi đang hoạt động.'
              }
            ]
          );
        }
        created = await this.repo.createConversion(
          tx,
          {
            fromUnitId: raw.fromUnitId,
            toUnitId: raw.toUnitId,
            factor: normalizedFactor
          },
          this.clock.nowInstant()
        );
      } else {
        const validated = await this.validateDietaryRulePayload(
          input as DietaryRuleWriteInput,
          tx
        );
        created = await this.repo.createDietaryRule(tx, validated);
      }

      await this.auditPort.append(tx, {
        actorAccountId: admin.accountId,
        scopeId: null,
        action: 'CATALOG_RECORD_CREATED',
        targetType: mapSlugToRefType(type),
        targetId: created.ref.id,
        targetVersion: created.version,
        metadata: { type, code: created.code },
        correlationId
      });

      return created;
    });
  }

  async updateRecord(
    admin: Caller,
    type: CatalogTypeSlug,
    id: Id,
    input: CatalogUpdateInput,
    correlationId: string
  ): Promise<CatalogRecordDetail> {
    const expectedVersion = normalizeVersion(input.expectedVersion);

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);
      await this.repo.acquireWriteLock(tx);

      const existing = await this.repo.getRecord(type, id, tx, true);
      if (!existing) {
        throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
      }
      if (existing.version !== expectedVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      let updated: CatalogRecordDetail | null;

      if (type === 'category') {
        const validated = this.validateCategoryPayload(input as CategoryWriteInput);
        updated = await this.repo.updateCategory(tx, id, expectedVersion, validated);
      } else if (type === 'food') {
        const validated = await this.validateFoodPayload(input as FoodWriteInput, tx);
        updated = await this.repo.updateFood(tx, id, expectedVersion, validated);
      } else if (type === 'unit') {
        const validated = this.validateUnitPayload(input as UnitWriteInput);
        const existingUnit = existing as CatalogUnitDetail;
        if (existingUnit.dimensionCode !== validated.dimensionCode) {
          const refs = await this.repo.countReferences('unit', id, tx);
          if (refs.referenceCount > 0) {
            throw AppError.validationFailed(
              'Không thể đổi đại lượng của đơn vị đã có tỷ lệ quy đổi tham chiếu.',
              [
                {
                  field: 'dimensionCode',
                  code: 'DIMENSION_MISMATCH',
                  message: 'Đơn vị đang được tham chiếu nên không thể đổi đại lượng.'
                }
              ],
              'DIMENSION_MISMATCH'
            );
          }
        }
        updated = await this.repo.updateUnit(tx, id, expectedVersion, validated);
      } else if (type === 'conversion') {
        const currentConv = existing as CatalogConversionDetail;
        if (currentConv.status !== 'ACTIVE') {
          throw AppError.conflict(
            'VERSION_CONFLICT',
            'Revision quy đổi này đã ngừng sử dụng. Vui lòng tải bản hiện hành.'
          );
        }
        const convInput = input as ConversionUpdateInput;
        if (convInput.fromUnitId && convInput.fromUnitId !== currentConv.fromUnitId) {
          throw AppError.validationFailed('Không thể thay đổi đơn vị nguồn của tỷ lệ quy đổi.', [
            {
              field: 'fromUnitId',
              code: 'IMMUTABLE_FIELD',
              message: 'Đơn vị nguồn không được thay đổi khi tạo revision mới.'
            }
          ]);
        }
        if (convInput.toUnitId && convInput.toUnitId !== currentConv.toUnitId) {
          throw AppError.validationFailed('Không thể thay đổi đơn vị đích của tỷ lệ quy đổi.', [
            {
              field: 'toUnitId',
              code: 'IMMUTABLE_FIELD',
              message: 'Đơn vị đích không được thay đổi khi tạo revision mới.'
            }
          ]);
        }
        const normalizedFactor = await this.validateConversionPairAndFactor(
          currentConv.fromUnitId,
          currentConv.toUnitId,
          convInput.factor,
          tx
        );
        updated = await this.repo.createConversionRevision(
          tx,
          id,
          expectedVersion,
          normalizedFactor,
          this.clock.nowInstant()
        );
      } else {
        const validated = await this.validateDietaryRulePayload(
          input as DietaryRuleWriteInput,
          tx
        );
        updated = await this.repo.updateDietaryRule(tx, id, expectedVersion, validated);
      }

      if (!updated) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      await this.auditPort.append(tx, {
        actorAccountId: admin.accountId,
        scopeId: null,
        action:
          type === 'conversion' ? 'CATALOG_CONVERSION_REVISED' : 'CATALOG_RECORD_UPDATED',
        targetType: mapSlugToRefType(type),
        targetId: updated.ref.id,
        targetVersion: updated.version,
        metadata:
          type === 'conversion'
            ? {
                type,
                previousId: id,
                revisionNo: (updated as CatalogConversionDetail).revisionNo
              }
            : { type, code: updated.code },
        correlationId
      });

      return updated;
    });
  }

  async deactivate(
    admin: Caller,
    type: CatalogTypeSlug,
    id: Id,
    input: CatalogDeactivateInput,
    correlationId: string
  ): Promise<CatalogRecordDetail> {
    const expectedVersion = normalizeVersion(input.expectedVersion);
    const reason = normalizeReason(input.reason);

    return this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);
      await this.repo.acquireWriteLock(tx);

      const res = await this.repo.deactivateRecord(tx, type, id, expectedVersion);
      if (!res) {
        throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
      }

      if (res.changed) {
        await this.auditPort.append(tx, {
          actorAccountId: admin.accountId,
          scopeId: null,
          action: 'CATALOG_RECORD_DEACTIVATED',
          targetType: mapSlugToRefType(type),
          targetId: res.record.ref.id,
          targetVersion: res.record.version,
          metadata: { type, reason },
          correlationId
        });
      }

      return res.record;
    });
  }

  async deleteUnreferenced(
    admin: Caller,
    type: CatalogTypeSlug,
    id: Id,
    expectedVersionRaw: Version,
    correlationId: string
  ): Promise<void> {
    const expectedVersion = normalizeVersion(expectedVersionRaw);

    await this.txManager.withTransaction(async (tx) => {
      await this.accessGuard.requireAdmin(admin, tx);
      await this.repo.acquireWriteLock(tx);

      const existing = await this.repo.getRecord(type, id, tx, true);
      if (!existing) {
        throw AppError.notFound('Không tìm thấy dữ liệu hoặc bạn không còn quyền truy cập.');
      }
      if (existing.version !== expectedVersion) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      const refs = await this.repo.countReferences(type, id, tx);
      if (refs.referenceCount > 0 || refs.openModerationCaseCount > 0) {
        throw AppError.conflict('REFERENCED', REFERENCED_MESSAGE);
      }

      const deleted = await this.repo.deleteRecord(tx, type, id, expectedVersion);
      if (!deleted) {
        throw AppError.conflict('VERSION_CONFLICT', VERSION_CONFLICT_MESSAGE);
      }

      await this.auditPort.append(tx, {
        actorAccountId: admin.accountId,
        scopeId: null,
        action: 'CATALOG_RECORD_DELETED',
        targetType: mapSlugToRefType(type),
        targetId: id,
        targetVersion: expectedVersion,
        metadata: { type, code: existing.code },
        correlationId
      });
    });
  }

  private validateCategoryPayload(input: CategoryWriteInput): CategoryWriteInput {
    return {
      code: normalizeCode(input.code),
      name: normalizeName(input.name),
      storageGuide: normalizeOptionalText(
        input.storageGuide,
        MAX_STORAGE_GUIDE_LENGTH,
        'storageGuide'
      )
    };
  }

  private async validateFoodPayload(
    input: FoodWriteInput,
    tx?: TxContext
  ): Promise<FoodWriteInput> {
    const code = normalizeCode(input.code);
    const name = normalizeName(input.name);
    const storageGuide = normalizeOptionalText(
      input.storageGuide,
      MAX_STORAGE_GUIDE_LENGTH,
      'storageGuide'
    );

    const category = (await this.repo.getRecord(
      'category',
      input.categoryId,
      tx
    )) as CatalogCategoryDetail | null;
    if (!category || category.status !== 'ACTIVE') {
      throw AppError.validationFailed('Nhóm thực phẩm không tồn tại hoặc đã ngừng sử dụng.', [
        {
          field: 'categoryId',
          code: 'INVALID_REFERENCE',
          message: 'Nhóm thực phẩm phải đang ở trạng thái ACTIVE.'
        }
      ]);
    }

    let normalizedAssessments: FoodRuleAssessmentInput[] | undefined;
    if (input.ruleAssessments !== undefined) {
      if (input.ruleAssessments.length > MAX_RULE_ASSESSMENTS) {
        throw AppError.validationFailed(
          `Số đánh giá quy tắc vượt quá giới hạn (${MAX_RULE_ASSESSMENTS}).`,
          [
            {
              field: 'ruleAssessments',
              code: 'INVALID_COUNT',
              message: `Tối đa ${MAX_RULE_ASSESSMENTS} quy tắc.`
            }
          ]
        );
      }

      const seenRules = new Set<Id>();
      const fieldErrors: FieldError[] = [];
      normalizedAssessments = [];

      const uniqueRuleIds = [...new Set(input.ruleAssessments.map((entry) => entry.ruleId))];
      const activeRuleIds = await this.repo.findActiveDietaryRuleIds(uniqueRuleIds, tx);

      for (let i = 0; i < input.ruleAssessments.length; i += 1) {
        const entry = input.ruleAssessments[i]!;
        if (seenRules.has(entry.ruleId)) {
          fieldErrors.push({
            field: `ruleAssessments[${i}].ruleId`,
            code: 'DUPLICATE_RULE',
            message: 'Mỗi quy tắc chỉ được đánh giá một lần cho cùng một thực phẩm.'
          });
          continue;
        }
        seenRules.add(entry.ruleId);

        if (!VALID_ASSESSMENTS.has(entry.assessment)) {
          fieldErrors.push({
            field: `ruleAssessments[${i}].assessment`,
            code: 'INVALID',
            message: 'Đánh giá phải thuộc CONTAINS, COMPATIBLE hoặc INCOMPATIBLE.'
          });
          continue;
        }

        if (!activeRuleIds.has(entry.ruleId)) {
          fieldErrors.push({
            field: `ruleAssessments[${i}].ruleId`,
            code: 'INVALID_REFERENCE',
            message: 'Quy tắc ăn uống không tồn tại hoặc đã ngừng sử dụng.'
          });
          continue;
        }

        const evidenceNote = normalizeOptionalText(
          entry.evidenceNote,
          MAX_EVIDENCE_NOTE_LENGTH,
          `ruleAssessments[${i}].evidenceNote`
        );

        normalizedAssessments.push({
          ruleId: entry.ruleId,
          assessment: entry.assessment,
          evidenceNote
        });
      }

      if (fieldErrors.length > 0) {
        throw AppError.validationFailed('Danh sách đánh giá quy tắc thực phẩm không hợp lệ.', fieldErrors);
      }
    }

    return {
      code,
      name,
      categoryId: input.categoryId,
      storageGuide,
      safetyReviewed: Boolean(input.safetyReviewed),
      ...(normalizedAssessments !== undefined ? { ruleAssessments: normalizedAssessments } : {})
    };
  }

  private validateUnitPayload(input: UnitWriteInput): UnitWriteInput {
    const code = normalizeCode(input.code);
    const name = normalizeName(input.name);
    const dimensionCode = input.dimensionCode.trim();
    if (!ConversionPolicy.isValidDimensionCode(dimensionCode)) {
      throw AppError.validationFailed('Mã đại lượng không hợp lệ.', [
        {
          field: 'dimensionCode',
          code: 'INVALID',
          message: 'Đại lượng phải là MASS, VOLUME hoặc dạng COUNT_<TÊN>.'
        }
      ]);
    }
    return { code, name, dimensionCode };
  }

  private async validateConversionPairAndFactor(
    fromUnitId: Id,
    toUnitId: Id,
    rawFactor: string,
    tx?: TxContext
  ): Promise<string> {
    const fromUnit = (await this.repo.getRecord('unit', fromUnitId, tx)) as CatalogUnitDetail | null;
    if (!fromUnit || fromUnit.status !== 'ACTIVE') {
      throw AppError.validationFailed('Đơn vị nguồn không tồn tại hoặc đã ngừng sử dụng.', [
        {
          field: 'fromUnitId',
          code: 'INVALID_REFERENCE',
          message: 'Đơn vị nguồn phải đang ở trạng thái ACTIVE.'
        }
      ]);
    }

    const toUnit = (await this.repo.getRecord('unit', toUnitId, tx)) as CatalogUnitDetail | null;
    if (!toUnit || toUnit.status !== 'ACTIVE') {
      throw AppError.validationFailed('Đơn vị đích không tồn tại hoặc đã ngừng sử dụng.', [
        {
          field: 'toUnitId',
          code: 'INVALID_REFERENCE',
          message: 'Đơn vị đích phải đang ở trạng thái ACTIVE.'
        }
      ]);
    }

    if (fromUnit.dimensionCode !== toUnit.dimensionCode) {
      throw AppError.validationFailed(
        'Hai đơn vị phải cùng đại lượng.',
        [
          {
            field: 'toUnitId',
            code: 'INVALID',
            message: 'Hai đơn vị phải cùng đại lượng.'
          }
        ],
        'DIMENSION_MISMATCH'
      );
    }

    if (
      !ConversionPolicy.isStandardTarget(
        {
          unitId: fromUnit.ref.id,
          code: fromUnit.code,
          dimensionCode: fromUnit.dimensionCode
        },
        {
          unitId: toUnit.ref.id,
          code: toUnit.code,
          dimensionCode: toUnit.dimensionCode
        }
      )
    ) {
      throw AppError.validationFailed(
        'Đơn vị đích phải là đơn vị chuẩn (g cho khối lượng, ml cho thể tích, hoặc chính đơn vị đếm).',
        [
          {
            field: 'toUnitId',
            code: 'INVALID',
            message: 'Đơn vị đích không phải đơn vị chuẩn hợp lệ.'
          }
        ],
        'DIMENSION_MISMATCH'
      );
    }

    let factorDecimal;
    try {
      factorDecimal = parsePositiveFactor(rawFactor, 'factor');
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw AppError.validationFailed('Hệ số quy đổi không hợp lệ.', [
        {
          field: 'factor',
          code: 'INVALID',
          message: 'Hệ số phải là số dương hợp lệ trong phạm vi NUMERIC(24,12).'
        }
      ]);
    }

    if (fromUnit.ref.id === toUnit.ref.id && !factorDecimal.eq(1)) {
      throw AppError.validationFailed('Quy đổi đồng nhất phải có hệ số bằng 1.', [
        {
          field: 'factor',
          code: 'INVALID',
          message: 'Hệ số cho cặp đơn vị đồng nhất phải bằng 1.'
        }
      ]);
    }

    return formatCanonicalDecimal(factorDecimal);
  }

  private async validateDietaryRulePayload(
    input: DietaryRuleWriteInput,
    tx?: TxContext
  ): Promise<DietaryRuleWriteInput> {
    const code = normalizeCode(input.code);
    const name = normalizeName(input.name);

    if (!VALID_RULE_KINDS.has(input.ruleKind)) {
      throw AppError.validationFailed('Loại quy tắc ăn uống không hợp lệ.', [
        {
          field: 'ruleKind',
          code: 'INVALID',
          message: 'ruleKind phải thuộc ALLERGEN, DIET hoặc TASTE.'
        }
      ]);
    }

    const allergenFoodId = input.allergenFoodId ?? null;
    const allergenCategoryId = input.allergenCategoryId ?? null;
    const evaluatorKey = normalizeOptionalText(input.evaluatorKey, 64, 'evaluatorKey');

    if (allergenFoodId !== null && allergenCategoryId !== null) {
      throw AppError.validationFailed(
        'Chỉ được gắn một mục tiêu dị ứng (thực phẩm hoặc nhóm thực phẩm).',
        [
          {
            field: 'allergenCategoryId',
            code: 'INVALID',
            message: 'Không thể đồng thời đặt allergenFoodId và allergenCategoryId.'
          }
        ]
      );
    }

    if (input.ruleKind !== 'ALLERGEN' && (allergenFoodId !== null || allergenCategoryId !== null)) {
      throw AppError.validationFailed(
        'Chỉ quy tắc ALLERGEN mới được gắn thực phẩm hoặc nhóm dị ứng.',
        [
          {
            field: allergenFoodId !== null ? 'allergenFoodId' : 'allergenCategoryId',
            code: 'INVALID',
            message: 'Trường này chỉ áp dụng cho ruleKind = ALLERGEN.'
          }
        ]
      );
    }

    if (evaluatorKey !== null && !VALID_EVALUATOR_KEYS.has(evaluatorKey)) {
      throw AppError.validationFailed('evaluatorKey không nằm trong danh sách cho phép.', [
        {
          field: 'evaluatorKey',
          code: 'INVALID',
          message: `evaluatorKey phải thuộc: ${EVALUATOR_KEY_ALLOWLIST.join(', ')}.`
        }
      ]);
    }

    if (allergenFoodId !== null) {
      const food = (await this.repo.getRecord('food', allergenFoodId, tx)) as CatalogFoodDetail | null;
      if (!food || food.status !== 'ACTIVE') {
        throw AppError.validationFailed('Thực phẩm dị ứng không tồn tại hoặc đã ngừng sử dụng.', [
          {
            field: 'allergenFoodId',
            code: 'INVALID_REFERENCE',
            message: 'Thực phẩm dị ứng phải đang ở trạng thái ACTIVE.'
          }
        ]);
      }
    }

    if (allergenCategoryId !== null) {
      const cat = (await this.repo.getRecord(
        'category',
        allergenCategoryId,
        tx
      )) as CatalogCategoryDetail | null;
      if (!cat || cat.status !== 'ACTIVE') {
        throw AppError.validationFailed('Nhóm thực phẩm dị ứng không tồn tại hoặc đã ngừng sử dụng.', [
          {
            field: 'allergenCategoryId',
            code: 'INVALID_REFERENCE',
            message: 'Nhóm thực phẩm dị ứng phải đang ở trạng thái ACTIVE.'
          }
        ]);
      }
    }

    return {
      code,
      name,
      ruleKind: input.ruleKind,
      allergenFoodId,
      allergenCategoryId,
      evaluatorKey
    };
  }
}
