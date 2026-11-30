import type { Id, Instant, Version } from '../../contracts/common.js';
import { AppError, type FieldError } from '../../contracts/errors.js';
import type {
  CreateGroupInput,
  InvitationDecision,
  InvitationStatus,
  InviteMemberInput,
  LeaveGroupInput,
  RespondInvitationInput,
  TransferLeaderInput
} from '../../contracts/group.js';
import { MAX_EMAIL_LENGTH, normalizeIdentifier } from './account.js';

/**
 * Pure domain validation & lifecycle rules for Family Group and Invitations
 * (TKCT-BT-1.0, UC-04, SQ-04, API_Backend §5.1).
 */

export const MIN_GROUP_NAME_LENGTH = 1;
export const MAX_GROUP_NAME_LENGTH = 200;
export const MAX_GROUP_DESCRIPTION_LENGTH = 2000;
export const DEFAULT_INVITATION_TTL_DAYS = 7;

export const VALID_INVITATION_STATUSES: ReadonlySet<InvitationStatus> = new Set([
  'PENDING',
  'ACCEPTED',
  'REJECTED',
  'CANCELLED',
  'EXPIRED'
]);

export const VALID_INVITATION_DECISIONS: ReadonlySet<InvitationDecision> = new Set([
  'ACCEPT',
  'REJECT'
]);

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface ValidatedCreateGroup {
  readonly name: string;
  readonly description: string | null;
}

export interface ValidatedInviteMember {
  readonly recipientIdentifier: string;
  readonly expectedVersion: Version;
}

export interface ValidatedRespondInvitation {
  readonly decision: InvitationDecision;
  readonly expectedVersion: Version;
}

export interface ValidatedLeaveGroup {
  readonly expectedVersion: Version;
  readonly confirmDeactivateGroup: boolean;
}

export interface ValidatedTransferLeader {
  readonly expectedVersion: Version;
  readonly successorAccountId: Id;
  readonly confirmed: true;
}

export type LeaveGroupDecisionKind = 'LEAVE_REGULAR' | 'DEACTIVATE_GROUP';

export function validateCreateGroupInput(input: CreateGroupInput): ValidatedCreateGroup {
  const fieldErrors: FieldError[] = [];

  const name = input.name.trim();
  if (name.length < MIN_GROUP_NAME_LENGTH || name.length > MAX_GROUP_NAME_LENGTH) {
    fieldErrors.push({
      field: 'name',
      code: 'INVALID_GROUP_NAME',
      message: `Tên nhóm phải từ ${MIN_GROUP_NAME_LENGTH} đến ${MAX_GROUP_NAME_LENGTH} ký tự.`
    });
  }

  let description: string | null = null;
  if (input.description !== undefined && input.description !== null) {
    const trimmed = input.description.trim();
    if (trimmed.length > MAX_GROUP_DESCRIPTION_LENGTH) {
      fieldErrors.push({
        field: 'description',
        code: 'MAX_LENGTH_EXCEEDED',
        message: `Mô tả nhóm không được vượt quá ${MAX_GROUP_DESCRIPTION_LENGTH} ký tự.`
      });
    } else if (trimmed.length > 0) {
      description = trimmed;
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin nhóm gia đình chưa hợp lệ.', fieldErrors);
  }

  return { name, description };
}

export function validateExpectedVersion(
  expectedVersion: number,
  field = 'expectedVersion'
): Version {
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw AppError.validationFailed('Phiên bản dữ liệu kỳ vọng không hợp lệ.', [
      {
        field,
        code: 'INVALID_VERSION',
        message: 'Phiên bản phải là số nguyên >= 1.'
      }
    ]);
  }
  return expectedVersion;
}

export function validateInviteMemberInput(input: InviteMemberInput): ValidatedInviteMember {
  const fieldErrors: FieldError[] = [];

  const recipientIdentifier = normalizeIdentifier(input.recipientIdentifier);
  if (recipientIdentifier.length === 0 || recipientIdentifier.length > MAX_EMAIL_LENGTH) {
    fieldErrors.push({
      field: 'recipientIdentifier',
      code: 'INVALID_RECIPIENT',
      message: 'Vui lòng nhập email hoặc tên đăng nhập hợp lệ của người nhận.'
    });
  }

  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'expectedVersion phải là số nguyên >= 1.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin lời mời chưa hợp lệ.', fieldErrors);
  }

  return {
    recipientIdentifier,
    expectedVersion: input.expectedVersion
  };
}

export function validateInvitationStatusFilter(rawStatus?: string): InvitationStatus | undefined {
  if (rawStatus === undefined) {
    return undefined;
  }
  if (!VALID_INVITATION_STATUSES.has(rawStatus as InvitationStatus)) {
    throw AppError.validationFailed('Trạng thái lọc lời mời không hợp lệ.', [
      {
        field: 'status',
        code: 'INVALID_STATUS',
        message: 'Trạng thái phải thuộc PENDING, ACCEPTED, REJECTED, CANCELLED hoặc EXPIRED.'
      }
    ]);
  }
  return rawStatus as InvitationStatus;
}

export function validateRespondInvitationInput(
  input: RespondInvitationInput
): ValidatedRespondInvitation {
  const fieldErrors: FieldError[] = [];

  if (!VALID_INVITATION_DECISIONS.has(input.decision)) {
    fieldErrors.push({
      field: 'decision',
      code: 'INVALID_DECISION',
      message: 'Quyết định phản hồi phải là ACCEPT hoặc REJECT.'
    });
  }

  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'expectedVersion phải là số nguyên >= 1.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin phản hồi lời mời chưa hợp lệ.', fieldErrors);
  }

  return {
    decision: input.decision,
    expectedVersion: input.expectedVersion
  };
}

/**
 * Computes invitation expiry timestamp using configured TTL days (default 7 days, Q7/GT-21).
 */
export function computeInvitationExpiresAt(sentAt: Date, ttlDays = DEFAULT_INVITATION_TTL_DAYS): Instant {
  if (!Number.isInteger(ttlDays) || ttlDays < 1) {
    throw new Error(`Invalid invitationTtlDays: ${ttlDays}`);
  }
  return new Date(sentAt.getTime() + ttlDays * MS_PER_DAY).toISOString();
}

/**
 * SQ-04 rule: invitation is expired when `now >= expiresAt`.
 */
export function isInvitationExpired(expiresAt: Instant, now: Date): boolean {
  return now.getTime() >= Date.parse(expiresAt);
}

/**
 * SQ-04 projection rule: a PENDING row with `now >= expiresAt` is projected immediately as EXPIRED.
 */
export function projectEffectiveInvitationStatus(
  status: InvitationStatus,
  expiresAt: Instant,
  now: Date
): InvitationStatus {
  if (status === 'PENDING' && isInvitationExpired(expiresAt, now)) {
    return 'EXPIRED';
  }
  return status;
}

/**
 * Guard for A14/A15 state transitions under row lock:
 * - Already handled (ACCEPTED/REJECTED/CANCELLED/EXPIRED) or expired (`now >= expiresAt`)
 *   always yields 409 `INVITATION_NOT_PENDING`.
 * - Still PENDING and unexpired, but version mismatch yields 409 `VERSION_CONFLICT`.
 */
export function assertInvitationActionable(params: {
  readonly status: InvitationStatus;
  readonly expiresAt: Instant;
  readonly now: Date;
  readonly currentVersion: Version;
  readonly expectedVersion: Version;
}): void {
  if (
    params.status !== 'PENDING' ||
    isInvitationExpired(params.expiresAt, params.now)
  ) {
    throw AppError.conflict(
      'INVITATION_NOT_PENDING',
      'Lời mời đã hết hạn hoặc được xử lý.'
    );
  }
  if (params.currentVersion !== params.expectedVersion) {
    throw AppError.conflict(
      'VERSION_CONFLICT',
      'Lời mời đã thay đổi. Tải lại trước khi xác nhận.'
    );
  }
}

/**
 * Validates A17 leaveGroup command (SQ-04B, API_Backend §5.1).
 */
export function validateLeaveGroupInput(input: LeaveGroupInput): ValidatedLeaveGroup {
  const expectedVersion = validateExpectedVersion(input.expectedVersion);
  return {
    expectedVersion,
    confirmDeactivateGroup: input.confirmDeactivateGroup === true
  };
}

/**
 * Validates A18 transferLeader command (SQ-04B, API_Backend §5.1).
 */
export function validateTransferLeaderInput(input: TransferLeaderInput): ValidatedTransferLeader {
  const fieldErrors: FieldError[] = [];

  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) {
    fieldErrors.push({
      field: 'expectedVersion',
      code: 'INVALID_VERSION',
      message: 'expectedVersion phải là số nguyên >= 1.'
    });
  }

  if (input.confirmed !== true) {
    fieldErrors.push({
      field: 'confirmed',
      code: 'CONFIRMATION_REQUIRED',
      message: 'Cần xác nhận (confirmed=true) trước khi chuyển quyền trưởng nhóm.'
    });
  }

  if (fieldErrors.length > 0) {
    throw AppError.validationFailed('Thông tin chuyển quyền trưởng nhóm chưa hợp lệ.', fieldErrors);
  }

  return {
    expectedVersion: input.expectedVersion,
    successorAccountId: input.successorAccountId,
    confirmed: true
  };
}

/**
 * Pure decision table for A17 leaveGroup (UC-04 A5/E3, SQ-04B):
 * - Regular ACTIVE member -> LEAVE_REGULAR
 * - Leader with >= 1 other ACTIVE member -> 422 LEADER_TRANSFER_REQUIRED
 * - Last leader with confirmDeactivateGroup = false -> 422 CONFIRM_GROUP_CLOSE
 * - Last leader with confirmDeactivateGroup = true -> DEACTIVATE_GROUP
 */
export function evaluateLeaveGroupDecision(params: {
  readonly isLeader: boolean;
  readonly otherActiveMemberCount: number;
  readonly confirmDeactivateGroup: boolean;
}): LeaveGroupDecisionKind {
  if (!params.isLeader) {
    return 'LEAVE_REGULAR';
  }
  if (params.otherActiveMemberCount > 0) {
    throw AppError.validationFailed(
      'Hãy chuyển quyền trưởng nhóm trước khi rời.',
      undefined,
      'LEADER_TRANSFER_REQUIRED'
    );
  }
  if (!params.confirmDeactivateGroup) {
    throw AppError.validationFailed(
      'Bạn là thành viên cuối cùng. Xác nhận ngừng nhóm trước khi rời.',
      [
        {
          field: 'confirmDeactivateGroup',
          code: 'CONFIRMATION_REQUIRED',
          message: 'Đặt confirmDeactivateGroup=true để xác nhận ngừng hoạt động nhóm.'
        }
      ],
      'CONFIRM_GROUP_CLOSE'
    );
  }
  return 'DEACTIVATE_GROUP';
}

/**
 * Pure guard for A16 removeMember (UC-04 A4/E3): leader cannot remove self or another leader.
 */
export function assertCanRemoveMember(params: {
  readonly actorAccountId: Id;
  readonly targetAccountId: Id;
  readonly targetIsLeader: boolean;
}): void {
  if (params.actorAccountId === params.targetAccountId || params.targetIsLeader) {
    throw AppError.validationFailed(
      'Trưởng nhóm không thể tự loại chính mình. Hãy chuyển quyền trưởng nhóm hoặc rời nhóm.',
      [
        {
          field: 'accountId',
          code: 'CANNOT_REMOVE_LEADER',
          message: 'Không thể loại trưởng nhóm.'
        }
      ]
    );
  }
}

/**
 * Pure guard for A18 transferLeader (UC-04 A6, SQ-04B):
 * successor must be a distinct ACTIVE USER account who is an ACTIVE member of the group.
 */
export function assertValidLeaderSuccessor(params: {
  readonly currentLeaderId: Id;
  readonly successorAccountId: Id;
  readonly successorAccountActiveUser: boolean;
  readonly successorMembershipActive: boolean;
}): void {
  if (
    params.successorAccountId === params.currentLeaderId ||
    !params.successorAccountActiveUser ||
    !params.successorMembershipActive
  ) {
    throw AppError.validationFailed('Người kế nhiệm không hợp lệ hoặc không còn hoạt động trong nhóm.', [
      {
        field: 'successorAccountId',
        code: 'INVALID',
        message: 'Người kế nhiệm phải là thành viên khác đang hoạt động của nhóm.'
      }
    ]);
  }
}
