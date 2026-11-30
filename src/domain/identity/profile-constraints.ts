import { randomUUID } from 'node:crypto';
import type { RuleVersionInfo } from '../../contracts/catalog.js';
import type { Id, ScopeType } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type {
  ConstraintBundle,
  ConstraintStrength,
  DesiredConstraintRecord,
  DietaryRuleLookupRecord,
  DinerConstraintDataRecord,
  DinerConstraintStamp,
  ProfileConstraintView,
  ProfileWriteInput
} from '../../contracts/profile.js';

import { isUuid } from '../shared/identifiers.js';

/**
 * Pure domain logic for UserProfile constraints, removal detection, and
 * diner constraint bundle evaluation (TKCT-BT-1.0, UC-03, H1, DB-T03).
 */

export const MAX_DISPLAY_NAME_LENGTH = 200;
export const MAX_RAW_CONSTRAINT_LENGTH = 2000;
export const MAX_CONSTRAINTS_PER_PROFILE = 100;
export const MAX_DINERS_PER_REQUEST = 100;

export const DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE =
  'Chưa thể xác minh ràng buộc của đủ người ăn. Kiểm tra quyền và hồ sơ rồi gửi lại.';

export function isValidUuid(value: string): boolean {
  return isUuid(value);
}

export interface NormalizedConstraintDraft {
  readonly ruleId: Id | null;
  readonly rawText: string | null;
  readonly strength: ConstraintStrength;
}

export interface ValidatedProfileWrite {
  readonly expectedVersion: number;
  readonly displayName: string;
  readonly constraints: readonly NormalizedConstraintDraft[];
  readonly confirmConstraints: boolean;
  readonly confirmRemoval: boolean;
}

export function validateProfileWriteInput(input: ProfileWriteInput): ValidatedProfileWrite {
  const fieldErrors: FieldError[] = [];

  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'Phiên bản kỳ vọng phải là số nguyên lớn hơn hoặc bằng 1.'
    });
  }

  const displayName = input.displayName.trim();
  if (displayName.length < 1 || displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    fieldErrors.push({
      field: 'displayName',
      code: 'INVALID_LENGTH',
      message: `Tên hiển thị phải có từ 1 đến ${MAX_DISPLAY_NAME_LENGTH} ký tự.`
    });
  }

  if (input.constraints.length > MAX_CONSTRAINTS_PER_PROFILE) {
    fieldErrors.push({
      field: 'constraints',
      code: 'MAX_ITEMS_EXCEEDED',
      message: `Tối đa ${MAX_CONSTRAINTS_PER_PROFILE} ràng buộc trên mỗi hồ sơ.`
    });
  }

  const seenRuleIds = new Set<string>();
  const normalizedConstraints: NormalizedConstraintDraft[] = [];

  for (let i = 0; i < input.constraints.length; i++) {
    const item = input.constraints[i]!;
    const prefix = `constraints[${i}]`;

    if (item.strength !== 'HARD' && item.strength !== 'SOFT') {
      fieldErrors.push({
        field: `${prefix}.strength`,
        code: 'INVALID_STRENGTH',
        message: 'Mức độ ràng buộc phải là HARD hoặc SOFT.'
      });
    }

    const hasRuleId = item.ruleId !== undefined && item.ruleId !== null;
    const rawTrimmed =
      item.rawValue !== undefined && item.rawValue !== null ? item.rawValue.trim() : null;
    const hasRaw = rawTrimmed !== null && rawTrimmed.length > 0;

    if (
      item.rawValue !== undefined &&
      item.rawValue !== null &&
      item.rawValue.trim().length === 0
    ) {
      fieldErrors.push({
        field: `${prefix}.rawValue`,
        code: 'EMPTY_RAW_VALUE',
        message: 'Không dùng chuỗi rỗng cho nội dung ràng buộc tự do.'
      });
      continue;
    }

    if (!hasRuleId && !hasRaw) {
      fieldErrors.push({
        field: prefix,
        code: 'RULE_OR_RAW_REQUIRED',
        message: 'Mỗi ràng buộc phải có ruleId hoặc rawValue.'
      });
      continue;
    }

    if (hasRuleId && hasRaw) {
      fieldErrors.push({
        field: prefix,
        code: 'AMBIGUOUS_CONSTRAINT',
        message: 'Mỗi dòng ràng buộc chỉ chọn ruleId chuẩn hoặc nhập rawValue tự do, không nhập cả hai.'
      });
      continue;
    }

    if (hasRuleId) {
      const ruleId = item.ruleId!;
      if (!isValidUuid(ruleId)) {
        fieldErrors.push({
          field: `${prefix}.ruleId`,
          code: 'INVALID_UUID',
          message: 'Mã quy tắc dinh dưỡng không hợp lệ.'
        });
        continue;
      }
      const lowerKey = ruleId.toLowerCase();
      if (seenRuleIds.has(lowerKey)) {
        fieldErrors.push({
          field: `${prefix}.ruleId`,
          code: 'DUPLICATE_RULE',
          message: 'Không được lặp lại cùng một quy tắc dinh dưỡng trong hồ sơ.'
        });
        continue;
      }
      seenRuleIds.add(lowerKey);
      normalizedConstraints.push({
        ruleId,
        rawText: null,
        strength: item.strength
      });
    } else if (rawTrimmed !== null) {
      if (rawTrimmed.length > MAX_RAW_CONSTRAINT_LENGTH) {
        fieldErrors.push({
          field: `${prefix}.rawValue`,
          code: 'INVALID_LENGTH',
          message: `Nội dung ràng buộc tự do tối đa ${MAX_RAW_CONSTRAINT_LENGTH} ký tự.`
        });
        continue;
      }
      normalizedConstraints.push({
        ruleId: null,
        rawText: rawTrimmed,
        strength: item.strength
      });
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Kiểm tra lại thông tin hồ sơ ràng buộc.', fieldErrors);
  }

  return {
    expectedVersion: input.expectedVersion,
    displayName,
    constraints: normalizedConstraints,
    confirmConstraints: input.confirmConstraints,
    confirmRemoval: input.confirmRemoval ?? false
  };
}

export function validateConstraintsAgainstCatalog(
  constraints: readonly NormalizedConstraintDraft[],
  rulesById: ReadonlyMap<Id, DietaryRuleLookupRecord>
): void {
  const fieldErrors: FieldError[] = [];

  for (let i = 0; i < constraints.length; i++) {
    const item = constraints[i]!;
    if (item.ruleId === null) {
      continue;
    }
    const rule = rulesById.get(item.ruleId);
    if (!rule || rule.status !== 'ACTIVE') {
      fieldErrors.push({
        field: `constraints[${i}].ruleId`,
        code: 'RULE_UNAVAILABLE',
        message: 'Quy tắc dinh dưỡng không tồn tại hoặc đã ngừng sử dụng.'
      });
      continue;
    }
    if (rule.ruleKind === 'ALLERGEN' && item.strength !== 'HARD') {
      fieldErrors.push({
        field: `constraints[${i}].strength`,
        code: 'ALLERGEN_MUST_BE_HARD',
        message: 'Ràng buộc dị ứng luôn phải có mức độ HARD.'
      });
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Ràng buộc dinh dưỡng không hợp lệ.', fieldErrors);
  }
}

function buildRawCountMap(items: readonly { rawText: string | null }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) {
    if (item.rawText !== null) {
      counts.set(item.rawText, (counts.get(item.rawText) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Returns true if any previously saved constraint (by ruleId or raw text occurrence)
 * is absent from the incoming constraint list.
 */
export function detectRemovedConstraints(
  existing: readonly ProfileConstraintView[],
  incoming: readonly NormalizedConstraintDraft[]
): boolean {
  const incomingRuleIds = new Set<Id>();
  for (const item of incoming) {
    if (item.ruleId !== null) {
      incomingRuleIds.add(item.ruleId);
    }
  }

  for (const prev of existing) {
    if (prev.ruleId !== null && !incomingRuleIds.has(prev.ruleId)) {
      return true;
    }
  }

  const existingRawCounts = buildRawCountMap(
    existing.map((c) => ({ rawText: c.rawValue }))
  );
  const incomingRawCounts = buildRawCountMap(incoming);

  for (const [raw, prevCount] of existingRawCounts.entries()) {
    const nextCount = incomingRawCounts.get(raw) ?? 0;
    if (nextCount < prevCount) {
      return true;
    }
  }

  return false;
}

/**
 * Returns true if the constraint set changed in content or strength compared to existing rows.
 */
export function hasConstraintsChanged(
  existing: readonly ProfileConstraintView[],
  incoming: readonly NormalizedConstraintDraft[]
): boolean {
  if (existing.length !== incoming.length) {
    return true;
  }

  const existingKeys = existing
    .map((c) => (c.ruleId !== null ? `R:${c.ruleId}:${c.strength}` : `T:${c.rawValue ?? ''}:${c.strength}`))
    .sort();
  const incomingKeys = incoming
    .map((c) => (c.ruleId !== null ? `R:${c.ruleId}:${c.strength}` : `T:${c.rawText ?? ''}:${c.strength}`))
    .sort();

  for (let i = 0; i < existingKeys.length; i++) {
    if (existingKeys[i] !== incomingKeys[i]) {
      return true;
    }
  }
  return false;
}

/**
 * Reconciles incoming constraints against existing rows so unchanged rows retain their
 * constraintId (avoiding duplicate moderation flags when unrelated fields change).
 */
export function reconcileDesiredConstraints(
  existing: readonly ProfileConstraintView[],
  incoming: readonly NormalizedConstraintDraft[],
  idGenerator: () => Id = randomUUID
): DesiredConstraintRecord[] {
  const existingByRuleId = new Map<Id, ProfileConstraintView>();
  const existingRawPool = new Map<string, ProfileConstraintView[]>();

  for (const row of existing) {
    if (row.ruleId !== null) {
      existingByRuleId.set(row.ruleId, row);
    } else if (row.rawValue !== null) {
      const key = `${row.rawValue}\u0000${row.strength}`;
      const list = existingRawPool.get(key) ?? [];
      list.push(row);
      existingRawPool.set(key, list);
    }
  }

  const desired: DesiredConstraintRecord[] = [];
  for (const item of incoming) {
    if (item.ruleId !== null) {
      const prev = existingByRuleId.get(item.ruleId);
      desired.push({
        constraintId: prev ? prev.constraintId : idGenerator(),
        ruleId: item.ruleId,
        rawText: null,
        strength: item.strength,
        isNewlyCreated: !prev
      });
    } else {
      const rawText = item.rawText!;
      const key = `${rawText}\u0000${item.strength}`;
      const pool = existingRawPool.get(key);
      const reused = pool && pool.length > 0 ? pool.shift() : undefined;
      desired.push({
        constraintId: reused ? reused.constraintId : idGenerator(),
        ruleId: null,
        rawText,
        strength: item.strength,
        isNewlyCreated: !reused
      });
    }
  }

  return desired;
}

export function ruleHasEvaluator(rule: {
  readonly evaluatorKey: string | null;
  readonly allergenFoodId: Id | null;
  readonly allergenCategoryId: Id | null;
}): boolean {
  return Boolean(
    (rule.evaluatorKey && rule.evaluatorKey.trim().length > 0) ||
      rule.allergenFoodId !== null ||
      rule.allergenCategoryId !== null
  );
}

/**
 * Evaluates diner eligibility, consent ([BT-R01]), confirmation, and hard/soft rules
 * to produce the minimal internal ConstraintBundle (H1).
 * Never drops a diner; fails uniformly with 422 DINER_CONSTRAINTS_UNAVAILABLE without
 * disclosing raw constraints, emails, or which specific diner failed.
 */
export function evaluateDinersConstraintBundle(
  scopeType: ScopeType,
  callerAccountId: Id,
  dinerIds: readonly Id[],
  dinersData: readonly DinerConstraintDataRecord[]
): ConstraintBundle {
  if (dinerIds.length < 1 || dinerIds.length > MAX_DINERS_PER_REQUEST) {
    throw AppError.validationFailed(
      `Danh sách người ăn phải có từ 1 đến ${MAX_DINERS_PER_REQUEST} người.`,
      [
        {
          field: 'dinerIds',
          code: 'INVALID_LENGTH',
          message: `Số lượng người ăn phải từ 1 đến ${MAX_DINERS_PER_REQUEST}.`
        }
      ]
    );
  }

  const seen = new Set<Id>();
  for (let i = 0; i < dinerIds.length; i++) {
    const id = dinerIds[i]!;
    if (!isValidUuid(id)) {
      throw AppError.validationFailed('Mã người ăn không hợp lệ.', [
        {
          field: `dinerIds[${i}]`,
          code: 'INVALID_UUID',
          message: 'Mã người ăn phải là UUID hợp lệ.'
        }
      ]);
    }
    if (seen.has(id)) {
      throw AppError.validationFailed('Danh sách người ăn không được trùng lặp.', [
        {
          field: `dinerIds[${i}]`,
          code: 'DUPLICATE_DINER',
          message: 'Không được chọn trùng cùng một người ăn.'
        }
      ]);
    }
    seen.add(id);
  }

  const sortedDinerIds = [...dinerIds].sort();

  // Personal scope only permits the scope owner themselves
  if (scopeType === 'PERSONAL') {
    if (sortedDinerIds.length !== 1 || sortedDinerIds[0] !== callerAccountId) {
      throw AppError.validationFailed(
        DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
        undefined,
        'DINER_CONSTRAINTS_UNAVAILABLE'
      );
    }
  }

  const dataByAccount = new Map<Id, DinerConstraintDataRecord>();
  for (const record of dinersData) {
    dataByAccount.set(record.accountId, record);
  }

  const hardRuleSet = new Set<Id>();
  const softRuleSet = new Set<Id>();
  const ruleVersionMap = new Map<Id, RuleVersionInfo>();
  const stamps: DinerConstraintStamp[] = [];
  let unresolvedHard = false;

  for (const dinerId of sortedDinerIds) {
    const record = dataByAccount.get(dinerId);
    if (!record || record.accountStatus !== 'ACTIVE') {
      throw AppError.validationFailed(
        DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
        undefined,
        'DINER_CONSTRAINTS_UNAVAILABLE'
      );
    }

    // Profile constraints must be confirmed before safety evaluation
    if (record.constraintsConfirmedAt === null) {
      throw AppError.validationFailed(
        DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
        undefined,
        'DINER_CONSTRAINTS_UNAVAILABLE'
      );
    }

    if (scopeType === 'GROUP') {
      if (record.membershipStatus !== 'ACTIVE' || record.membershipVersion === null) {
        throw AppError.validationFailed(
          DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
          undefined,
          'DINER_CONSTRAINTS_UNAVAILABLE'
        );
      }

      const isSelf = dinerId === callerAccountId;
      if (!isSelf && (record.grantVersion === null || record.grantRevokedAt !== null)) {
        throw AppError.validationFailed(
          DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
          undefined,
          'DINER_CONSTRAINTS_UNAVAILABLE'
        );
      }
    }

    for (const c of record.constraints) {
      if (c.ruleId === null) {
        // Unmapped raw constraint: if HARD, blocks safety conclusion (DB-T03 / H1)
        if (c.strength === 'HARD') {
          unresolvedHard = true;
        }
        continue;
      }

      const hasEval = ruleHasEvaluator({
        evaluatorKey: c.evaluatorKey,
        allergenFoodId: c.allergenFoodId,
        allergenCategoryId: c.allergenCategoryId
      });

      if (c.strength === 'HARD') {
        if (c.ruleStatus !== 'ACTIVE' || !hasEval || c.ruleVersion === null || c.ruleKind === null) {
          unresolvedHard = true;
          continue;
        }
        hardRuleSet.add(c.ruleId);
        softRuleSet.delete(c.ruleId);
        ruleVersionMap.set(c.ruleId, {
          ruleId: c.ruleId,
          version: c.ruleVersion,
          status: c.ruleStatus,
          ruleKind: c.ruleKind,
          hasEvaluator: hasEval
        });
      } else {
        // SOFT rule: include if ACTIVE and not already upgraded to HARD by another diner
        if (c.ruleStatus === 'ACTIVE' && c.ruleVersion !== null && c.ruleKind !== null) {
          if (!hardRuleSet.has(c.ruleId)) {
            softRuleSet.add(c.ruleId);
          }
          ruleVersionMap.set(c.ruleId, {
            ruleId: c.ruleId,
            version: c.ruleVersion,
            status: c.ruleStatus,
            ruleKind: c.ruleKind,
            hasEvaluator: hasEval
          });
        }
      }
    }

    const activeGrantVersion =
      scopeType === 'GROUP' && record.grantRevokedAt === null ? record.grantVersion : null;

    stamps.push({
      accountId: dinerId,
      profileVersion: record.profileVersion,
      grantVersion: activeGrantVersion,
      membershipVersion: scopeType === 'GROUP' ? record.membershipVersion : null
    });
  }

  if (unresolvedHard) {
    throw AppError.validationFailed(
      DINER_CONSTRAINTS_UNAVAILABLE_MESSAGE,
      undefined,
      'DINER_CONSTRAINTS_UNAVAILABLE'
    );
  }

  const hardRules = [...hardRuleSet].sort();
  const softRules = [...softRuleSet].sort();
  const ruleVersions = [...ruleVersionMap.values()].sort((a, b) =>
    a.ruleId.localeCompare(b.ruleId)
  );

  return {
    hardRules,
    softRules,
    unresolvedHard: false,
    stamps,
    ruleVersions
  };
}
