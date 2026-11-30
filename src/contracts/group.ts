import type { GroupStatus, MembershipStatus } from './access.js';
import type { AffectedMembershipSummary } from './admin-account.js';
import type {
  AccountRole,
  AccountStatus,
  Id,
  Instant,
  Page,
  PageQuery,
  Version
} from './common.js';
import type { TxContext } from './tx.js';

/**
 * Group & Invitation contracts (TKCT-BT-1.0, CD-01, SQ-04, API_Backend §5.1 A09-A15, A28).
 * Both `application.identity` and `adapters.sql` depend strictly on `contracts`.
 */

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED';
export type InvitationDecision = 'ACCEPT' | 'REJECT';

/**
 * HTTP / Application DTOs
 */

export interface CreateGroupInput {
  readonly name: string;
  readonly description?: string | null;
}

export interface GroupView {
  readonly groupId: Id;
  readonly name: string;
  readonly description: string | null;
  readonly status: GroupStatus;
  readonly version: Version;
  readonly currentUserIsLeader: boolean;
}

export interface MemberView {
  readonly accountId: Id;
  readonly displayName: string;
  readonly joinedAt: Instant;
  readonly isLeader: boolean;
  readonly membershipStatus: MembershipStatus;
  readonly version: Version;
}

export interface InviteMemberInput {
  readonly recipientIdentifier: string;
  readonly expectedVersion: Version;
}

export interface InvitationView {
  readonly invitationId: Id;
  readonly groupId: Id;
  readonly groupName: string;
  readonly recipientId: Id;
  readonly status: InvitationStatus;
  readonly expiresAt: Instant;
  readonly version: Version;
}

export interface AlreadyMemberResult {
  readonly alreadyMember: true;
}

export type InviteResult =
  | { readonly statusCode: 201; readonly body: InvitationView }
  | { readonly statusCode: 200; readonly body: AlreadyMemberResult | InvitationView };

export interface ListInvitationsQuery {
  readonly status?: string;
  readonly page: PageQuery;
}

export interface RespondInvitationInput {
  readonly decision: InvitationDecision;
  readonly expectedVersion: Version;
}

export interface LeaveGroupInput {
  readonly expectedVersion: Version;
  readonly confirmDeactivateGroup?: boolean;
}

export interface TransferLeaderInput {
  readonly expectedVersion: Version;
  readonly successorAccountId: Id;
  readonly confirmed: boolean;
}

/**
 * HTTP response DTO for A16 removeMember, A17 leaveGroup, A18 transferLeader (API_Backend §5.1).
 */
export interface GroupResult {
  readonly groupId: Id;
  readonly version: Version;
  readonly groupStatus: GroupStatus;
  readonly memberStatus?: MembershipStatus;
  readonly leaderAccountId: Id | null;
  readonly affectedLists: Id[];
  readonly nextScopeId: Id | null;
}

/**
 * Internal TX-05 membership mutation commands applied by GroupRepository (SQ-04B).
 */
export type MembershipDecision =
  | {
      readonly kind: 'TRANSFER_LEADER';
      readonly groupId: Id;
      readonly currentGroupVersion: Version;
      readonly currentLeaderId: Id;
      readonly successorAccountId: Id;
    }
  | {
      readonly kind: 'REMOVE_MEMBER';
      readonly groupId: Id;
      readonly currentGroupVersion: Version;
      readonly targetAccountId: Id;
      readonly at: Instant;
    }
  | {
      readonly kind: 'LEAVE_MEMBER';
      readonly groupId: Id;
      readonly currentGroupVersion: Version;
      readonly memberAccountId: Id;
      readonly at: Instant;
    }
  | {
      readonly kind: 'DEACTIVATE_GROUP_ON_LAST_LEAVE';
      readonly groupId: Id;
      readonly currentGroupVersion: Version;
      readonly leaderAccountId: Id;
      readonly at: Instant;
    }
  | {
      readonly kind: 'DEACTIVATE_LEADER_TRANSFER';
      readonly groupId: Id;
      readonly currentGroupVersion: Version;
      readonly leaderAccountId: Id;
      readonly successorAccountId: Id;
      readonly at: Instant;
    }
  | {
      readonly kind: 'DEACTIVATE_GROUP_ON_ACCOUNT_DEACTIVATION';
      readonly groupId: Id;
      readonly currentGroupVersion: Version;
      readonly leaderAccountId: Id;
      readonly at: Instant;
    };

export interface AppliedMembershipDecision {
  readonly groupId: Id;
  readonly groupVersion: Version;
  readonly groupStatus: GroupStatus;
  readonly cancelledInvitationsCount: number;
  readonly nextScopeId: Id | null;
}

/**
 * Persistence records & repository ports
 */

export interface VerifiedAccountRecord {
  readonly accountId: Id;
  readonly systemRole: AccountRole;
  readonly status: AccountStatus;
}

export interface NewFamilyGroupRecord {
  readonly groupId: Id;
  readonly name: string;
  readonly description: string | null;
  readonly status: 'ACTIVE';
  readonly createdBy: Id;
  readonly createdAt: Instant;
}

export interface LockedGroupRecord {
  readonly groupId: Id;
  readonly name: string;
  readonly description: string | null;
  readonly status: GroupStatus;
  readonly version: Version;
}

export interface GroupMembershipRecord {
  readonly groupId: Id;
  readonly accountId: Id;
  readonly membershipStatus: MembershipStatus;
  readonly isLeader: boolean;
  readonly joinedAt: Instant;
  readonly leftAt: Instant | null;
  readonly version: Version;
}

export interface InvitationMetadataRecord {
  readonly invitationId: Id;
  readonly groupId: Id;
  readonly recipientId: Id;
}

export interface InvitationRowRecord {
  readonly invitationId: Id;
  readonly groupId: Id;
  readonly groupName: string;
  readonly recipientId: Id;
  readonly invitedBy: Id;
  readonly status: InvitationStatus;
  readonly sentAt: Instant;
  readonly expiresAt: Instant;
  readonly respondedAt: Instant | null;
  readonly version: Version;
}

export interface NewInvitationRecord {
  readonly invitationId: Id;
  readonly groupId: Id;
  readonly recipientId: Id;
  readonly invitedBy: Id;
  readonly sentAt: Instant;
  readonly expiresAt: Instant;
}

export interface UpdateInvitationStatusRecord {
  readonly invitationId: Id;
  readonly status: Exclude<InvitationStatus, 'PENDING'>;
  readonly respondedAt: Instant | null;
  readonly nextVersion: Version;
}

export interface NotifyInvitationInput {
  readonly invitationId: Id;
  readonly groupId: Id;
  readonly groupName: string;
  readonly recipientId: Id;
  readonly createdAt: Instant;
}

/**
 * Atomic inbox notification port for SQ-04 (`InboxService.notifyInvitation(tx, invitation): Id`).
 */
export interface InvitationNotificationPort {
  notifyInvitation(tx: TxContext, input: NotifyInvitationInput): Promise<Id>;
}

export interface GroupRepository {
  lockAccountForVerify(tx: TxContext, accountId: Id): Promise<VerifiedAccountRecord | null>;
  findAccountByIdentifier(
    normalizedIdentifier: string,
    tx?: TxContext
  ): Promise<VerifiedAccountRecord | null>;
  insertScope(tx: TxContext, groupId: Id): Promise<void>;
  insertGroup(tx: TxContext, group: NewFamilyGroupRecord): Promise<void>;
  activateMember(
    tx: TxContext,
    groupId: Id,
    accountId: Id,
    asLeader: boolean,
    joinedAt: Instant
  ): Promise<MemberView>;
  findGroupById(
    groupId: Id,
    currentUserIsLeader: boolean,
    tx?: TxContext
  ): Promise<GroupView | null>;
  lockGroupForUpdate(tx: TxContext, groupId: Id): Promise<LockedGroupRecord | null>;
  incrementGroupVersion(tx: TxContext, groupId: Id, currentVersion: Version): Promise<Version>;
  listActiveMembers(
    groupId: Id,
    page: PageQuery,
    capturedAt: Instant,
    tx?: TxContext
  ): Promise<Page<MemberView>>;
  findMembership(
    groupId: Id,
    accountId: Id,
    tx?: TxContext
  ): Promise<GroupMembershipRecord | null>;
  findPendingInvitationForUpdate(
    tx: TxContext,
    groupId: Id,
    recipientId: Id
  ): Promise<InvitationRowRecord | null>;
  markInvitationExpired(tx: TxContext, invitationId: Id): Promise<void>;
  insertInvitation(tx: TxContext, invitation: NewInvitationRecord): Promise<InvitationView>;
  findInvitationMetadata(
    invitationId: Id,
    tx?: TxContext
  ): Promise<InvitationMetadataRecord | null>;
  lockInvitationForUpdate(tx: TxContext, invitationId: Id): Promise<InvitationRowRecord | null>;
  updateInvitationStatus(
    tx: TxContext,
    update: UpdateInvitationStatusRecord
  ): Promise<InvitationView>;
  listInvitationsForRecipient(
    recipientId: Id,
    status: InvitationStatus | undefined,
    page: PageQuery,
    now: Instant,
    tx?: TxContext
  ): Promise<Page<InvitationView>>;
  listInvitationsForGroup(
    groupId: Id,
    status: InvitationStatus | undefined,
    page: PageQuery,
    now: Instant,
    tx?: TxContext
  ): Promise<Page<InvitationView>>;
  lockUserProfilesForUpdate(tx: TxContext, accountIds: readonly Id[]): Promise<void>;
  listActiveGrantAccountIdsForGroup(groupId: Id, tx?: TxContext): Promise<Id[]>;
  listActiveMembersForUpdate(tx: TxContext, groupId: Id): Promise<GroupMembershipRecord[]>;
  findPersonalScopeId(accountId: Id, tx?: TxContext): Promise<Id | null>;
  findAffectedMemberships(
    accountId: Id,
    tx?: TxContext
  ): Promise<AffectedMembershipSummary[]>;
  applyMembershipDecision(
    tx: TxContext,
    decision: MembershipDecision
  ): Promise<AppliedMembershipDecision>;
}
