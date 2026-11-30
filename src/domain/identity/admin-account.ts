import type {
  AdminCreateAccountInput,
  AdminUpdateAccountInput,
  AffectedMemberSnapshot,
  AffectedMembershipSummary,
  DeactivateAccountInput,
  GroupImpactAction,
  ImpactView,
  LockAccountInput,
  UnlockAccountInput
} from '../../contracts/admin-account.js';
import type { AccountRole, AccountStatus, Id, Version } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import { canonicalHash } from '../shared/canonical-hash.js';
import {
  getPasswordByteLength,
  isValidDisplayName,
  isValidEmail,
  isValidUsername,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_PASSWORD_BYTES,
  MAX_USERNAME_LENGTH,
  MIN_DISPLAY_NAME_LENGTH,
  MIN_PASSWORD_BYTES,
  MIN_USERNAME_LENGTH,
  normalizeDisplayName,
  normalizeEmail,
  normalizeUsername
} from './account.js';

/**
 * Pure domain validation, admin protection, successor selection & deactivation impact
 * computation for UC-15 (TKCT-BT-1.0, SQ-15, DB-T16, API_Backend §5.1 A19-A25, A29).
 */

export const MAX_SEARCH_QUERY_LENGTH = 200;
export const MIN_REASON_LENGTH = 1;
export const MAX_REASON_LENGTH = 1000;
export const MAX_FINGERPRINT_LENGTH = 200;

const VALID_ACCOUNT_STATUSES: ReadonlySet<string> = new Set<AccountStatus>([
  'ACTIVE',
  'LOCKED',
  'DEACTIVATED'
]);

export interface ValidatedListAccountsFilter {
  readonly q?: string;
  readonly status?: AccountStatus;
}

export interface ValidatedAdminCreateAccount {
  readonly displayName: string;
  readonly username: string;
  readonly email: string;
  readonly initialPassword: string;
}

export interface ValidatedAdminUpdateAccount {
  readonly expectedVersion: Version;
  readonly username?: string;
  readonly email?: string;
  readonly displayName?: string;
  readonly expectedProfileVersion?: Version;
}

export interface ValidatedLockAccount {
  readonly expectedVersion: Version;
  readonly reason: string;
}

export interface ValidatedUnlockAccount {
  readonly expectedVersion: Version;
}

export interface ValidatedDeactivateAccount {
  readonly expectedVersion: Version;
  readonly reason: string;
  readonly confirmGroupImpact: true;
  readonly impactFingerprint: string;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

export function validateListAccountsFilter(raw: {
  readonly q?: string;
  readonly status?: string;
}): ValidatedListAccountsFilter {
  const fieldErrors: FieldError[] = [];

  let q: string | undefined;
  if (raw.q !== undefined) {
    const trimmed = raw.q.trim();
    if (trimmed.length > MAX_SEARCH_QUERY_LENGTH) {
      fieldErrors.push({
        field: 'q',
        code: 'MAX_LENGTH_EXCEEDED',
        message: `Từ khóa tìm kiếm tối đa ${MAX_SEARCH_QUERY_LENGTH} ký tự.`
      });
    } else if (trimmed.length > 0) {
      q = trimmed;
    }
  }

  let status: AccountStatus | undefined;
  if (raw.status !== undefined) {
    if (!VALID_ACCOUNT_STATUSES.has(raw.status)) {
      fieldErrors.push({
        field: 'status',
        code: 'INVALID_STATUS',
        message: 'Trạng thái lọc phải là ACTIVE, LOCKED hoặc DEACTIVATED.'
      });
    } else {
      status = raw.status as AccountStatus;
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Tham số lọc tài khoản chưa hợp lệ.', fieldErrors);
  }

  return { q, status };
}

export function validateAdminCreateAccountInput(
  input: AdminCreateAccountInput
): ValidatedAdminCreateAccount {
  const fieldErrors: FieldError[] = [];

  const displayName = normalizeDisplayName(input.displayName);
  if (!isValidDisplayName(displayName)) {
    fieldErrors.push({
      field: 'displayName',
      code: 'INVALID_DISPLAY_NAME',
      message: `Tên hiển thị phải từ ${MIN_DISPLAY_NAME_LENGTH} đến ${MAX_DISPLAY_NAME_LENGTH} ký tự.`
    });
  }

  const username = normalizeUsername(input.username);
  if (!isValidUsername(username)) {
    fieldErrors.push({
      field: 'username',
      code: 'INVALID_USERNAME',
      message: `Tên đăng nhập phải từ ${MIN_USERNAME_LENGTH} đến ${MAX_USERNAME_LENGTH} ký tự gồm chữ, số hoặc . _ - và không chứa @.`
    });
  }

  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) {
    fieldErrors.push({
      field: 'email',
      code: 'INVALID_EMAIL',
      message: 'Email không đúng định dạng hợp lệ.'
    });
  }

  const passwordBytes = getPasswordByteLength(input.initialPassword);
  if (passwordBytes < MIN_PASSWORD_BYTES || passwordBytes > MAX_PASSWORD_BYTES) {
    fieldErrors.push({
      field: 'initialPassword',
      code: 'INVALID_PASSWORD_LENGTH',
      message: `Mật khẩu khởi tạo phải có độ dài từ ${MIN_PASSWORD_BYTES} đến ${MAX_PASSWORD_BYTES} bytes UTF-8.`
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin tạo tài khoản chưa hợp lệ.', fieldErrors);
  }

  return {
    displayName,
    username,
    email,
    initialPassword: input.initialPassword
  };
}

export function validateAdminUpdateAccountInput(
  input: AdminUpdateAccountInput
): ValidatedAdminUpdateAccount {
  const fieldErrors: FieldError[] = [];

  if (!isPositiveInt(input.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'expectedVersion phải là số nguyên >= 1.'
    });
  }

  const hasAnyMutableField =
    input.username !== undefined ||
    input.email !== undefined ||
    input.displayName !== undefined;

  if (!hasAnyMutableField) {
    fieldErrors.push({
      field: 'body',
      code: 'AT_LEAST_ONE_FIELD_REQUIRED',
      message: 'Cần cung cấp ít nhất một trường username, email hoặc displayName để cập nhật.'
    });
  }

  let username: string | undefined;
  if (input.username !== undefined) {
    username = normalizeUsername(input.username);
    if (!isValidUsername(username)) {
      fieldErrors.push({
        field: 'username',
        code: 'INVALID_USERNAME',
        message: `Tên đăng nhập phải từ ${MIN_USERNAME_LENGTH} đến ${MAX_USERNAME_LENGTH} ký tự gồm chữ, số hoặc . _ - và không chứa @.`
      });
    }
  }

  let email: string | undefined;
  if (input.email !== undefined) {
    email = normalizeEmail(input.email);
    if (!isValidEmail(email)) {
      fieldErrors.push({
        field: 'email',
        code: 'INVALID_EMAIL',
        message: 'Email không đúng định dạng hợp lệ.'
      });
    }
  }

  let displayName: string | undefined;
  let expectedProfileVersion: Version | undefined;
  if (input.displayName !== undefined) {
    displayName = normalizeDisplayName(input.displayName);
    if (!isValidDisplayName(displayName)) {
      fieldErrors.push({
        field: 'displayName',
        code: 'INVALID_DISPLAY_NAME',
        message: `Tên hiển thị phải từ ${MIN_DISPLAY_NAME_LENGTH} đến ${MAX_DISPLAY_NAME_LENGTH} ký tự.`
      });
    }
    if (!isPositiveInt(input.expectedProfileVersion)) {
      fieldErrors.push({
        field: 'expectedProfileVersion',
        code: 'REQUIRED',
        message: 'Bắt buộc gửi expectedProfileVersion (>= 1) khi thay đổi displayName.'
      });
    } else {
      expectedProfileVersion = input.expectedProfileVersion;
    }
  } else if (input.expectedProfileVersion !== undefined) {
    if (!isPositiveInt(input.expectedProfileVersion)) {
      fieldErrors.push({
        field: 'expectedProfileVersion',
        code: 'INVALID_VERSION',
        message: 'expectedProfileVersion phải là số nguyên >= 1.'
      });
    } else {
      expectedProfileVersion = input.expectedProfileVersion;
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin cập nhật tài khoản chưa hợp lệ.', fieldErrors);
  }

  return {
    expectedVersion: input.expectedVersion,
    username,
    email,
    displayName,
    expectedProfileVersion
  };
}

export function validateLockAccountInput(input: LockAccountInput): ValidatedLockAccount {
  const fieldErrors: FieldError[] = [];

  if (!isPositiveInt(input.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'expectedVersion phải là số nguyên >= 1.'
    });
  }

  const reason = input.reason.trim();
  if (reason.length < MIN_REASON_LENGTH || reason.length > MAX_REASON_LENGTH) {
    fieldErrors.push({
      field: 'reason',
      code: 'INVALID_REASON',
      message: `Lý do phải từ ${MIN_REASON_LENGTH} đến ${MAX_REASON_LENGTH} ký tự.`
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin khóa tài khoản chưa hợp lệ.', fieldErrors);
  }

  return {
    expectedVersion: input.expectedVersion,
    reason
  };
}

export function validateUnlockAccountInput(input: UnlockAccountInput): ValidatedUnlockAccount {
  if (!isPositiveInt(input.expectedVersion)) {
    throw AppError.validationFailed('Thông tin mở khóa tài khoản chưa hợp lệ.', [
      {
        field: 'expectedVersion',
        code: 'INVALID_VERSION',
        message: 'expectedVersion phải là số nguyên >= 1.'
      }
    ]);
  }
  return { expectedVersion: input.expectedVersion };
}

export function validateDeactivateAccountInput(
  input: DeactivateAccountInput
): ValidatedDeactivateAccount {
  const fieldErrors: FieldError[] = [];

  if (!isPositiveInt(input.expectedVersion)) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'expectedVersion phải là số nguyên >= 1.'
    });
  }

  const reason = input.reason.trim();
  if (reason.length < MIN_REASON_LENGTH || reason.length > MAX_REASON_LENGTH) {
    fieldErrors.push({
      field: 'reason',
      code: 'INVALID_REASON',
      message: `Lý do phải từ ${MIN_REASON_LENGTH} đến ${MAX_REASON_LENGTH} ký tự.`
    });
  }

  if (input.confirmGroupImpact !== true) {
    fieldErrors.push({
      field: 'confirmGroupImpact',
      code: 'CONFIRMATION_REQUIRED',
      message: 'Cần xác nhận tác động lên nhóm (confirmGroupImpact=true) trước khi vô hiệu hóa.'
    });
  }

  const impactFingerprint = input.impactFingerprint.trim();
  if (impactFingerprint.length === 0 || impactFingerprint.length > MAX_FINGERPRINT_LENGTH) {
    fieldErrors.push({
      field: 'impactFingerprint',
      code: 'REQUIRED',
      message: 'Cần gửi impactFingerprint từ bước xem trước tác động (A29).'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin vô hiệu hóa tài khoản chưa hợp lệ.', fieldErrors);
  }

  return {
    expectedVersion: input.expectedVersion,
    reason,
    confirmGroupImpact: true,
    impactFingerprint
  };
}

export function assertNotProtectedAdmin(role: AccountRole): void {
  if (role === 'ADMIN') {
    throw AppError.forbidden('Không thể khóa, mở khóa hoặc vô hiệu hóa tài khoản quản trị duy nhất.');
  }
}

/**
 * Pure successor selection per DB-T16 / SQ-15:
 * Picks the earliest-joined ACTIVE member whose account is ACTIVE and systemRole is USER,
 * ordered deterministically by (joinedAt ASC, accountId ASC).
 */
export function selectLeaderSuccessor(
  targetAccountId: Id,
  activeMembers: readonly AffectedMemberSnapshot[]
): Id | null {
  const eligible = activeMembers
    .filter(
      (member) =>
        member.accountId !== targetAccountId &&
        member.accountStatus === 'ACTIVE' &&
        member.systemRole === 'USER'
    )
    .sort((a, b) => {
      const timeDiff = Date.parse(a.joinedAt) - Date.parse(b.joinedAt);
      if (timeDiff !== 0) {
        return timeDiff;
      }
      return a.accountId.localeCompare(b.accountId);
    });

  return eligible[0]?.accountId ?? null;
}

/**
 * Computes deterministic ImpactView and `sha256:<64 hex>` fingerprint over all affected
 * active memberships, group/member versions, member eligibility, and projected group actions
 * (SQ-15, A29 [BT-R03], A25).
 */
export function computeDeactivationImpact(
  targetAccountId: Id,
  targetStatus: AccountStatus,
  memberships: readonly AffectedMembershipSummary[]
): ImpactView {
  if (targetStatus === 'DEACTIVATED') {
    const impactFingerprint = canonicalHash({
      v: 1,
      targetAccountId,
      targetStatus: 'DEACTIVATED',
      memberships: [],
      groupActions: []
    });
    return {
      groupActions: [],
      impactFingerprint
    };
  }

  const sortedMemberships = [...memberships].sort((a, b) => a.groupId.localeCompare(b.groupId));
  const groupActions: GroupImpactAction[] = [];

  const fingerprintMemberships = sortedMemberships.map((m) => {
    const sortedMembers = [...m.activeMembers].sort((a, b) => {
      const timeDiff = Date.parse(a.joinedAt) - Date.parse(b.joinedAt);
      if (timeDiff !== 0) {
        return timeDiff;
      }
      return a.accountId.localeCompare(b.accountId);
    });

    if (m.targetIsLeader) {
      const successorAccountId = selectLeaderSuccessor(targetAccountId, sortedMembers);
      groupActions.push(
        successorAccountId !== null
          ? {
              groupId: m.groupId,
              action: 'TRANSFER_LEADER',
              successorAccountId
            }
          : {
              groupId: m.groupId,
              action: 'DEACTIVATE_GROUP',
              successorAccountId: null
            }
      );
    }

    return {
      groupId: m.groupId,
      groupVersion: m.groupVersion,
      targetIsLeader: m.targetIsLeader,
      targetMembershipVersion: m.targetMembershipVersion,
      activeMembers: sortedMembers.map((member) => ({
        accountId: member.accountId,
        joinedAt: member.joinedAt,
        membershipVersion: member.membershipVersion,
        isLeader: member.isLeader,
        accountStatus: member.accountStatus,
        systemRole: member.systemRole
      }))
    };
  });

  const impactFingerprint = canonicalHash({
    v: 1,
    targetAccountId,
    memberships: fingerprintMemberships,
    groupActions
  });

  return {
    groupActions,
    impactFingerprint
  };
}
