import type { AccountRole, AccountStatus, Id, Instant, PageQuery, Version } from './common.js';

/**
 * Admin Account Management contracts (TKCT-BT-1.0, CD-01, SQ-15, API_Backend §5.1 A19-A25, A29 [BT-R03]).
 * Both `application.identity` and `adapters.sql` depend strictly on `contracts`.
 */

export interface AccountView {
  readonly accountId: Id;
  readonly displayName: string;
  readonly username: string;
  readonly email: string;
  readonly role: AccountRole;
  readonly status: AccountStatus;
  readonly version: Version;
  readonly profileVersion: Version;
}

export interface AccountDetailView extends AccountView {
  readonly activeSessionCount: number;
}

export interface ListAccountsQuery {
  readonly q?: string;
  readonly status?: AccountStatus;
  readonly page: PageQuery;
}

export interface AdminCreateAccountInput {
  readonly displayName: string;
  readonly username: string;
  readonly email: string;
  readonly initialPassword: string;
}

export interface AdminUpdateAccountInput {
  readonly expectedVersion: Version;
  readonly username?: string;
  readonly email?: string;
  readonly displayName?: string;
  readonly expectedProfileVersion?: Version;
}

export interface LockAccountInput {
  readonly expectedVersion: Version;
  readonly reason: string;
}

export interface UnlockAccountInput {
  readonly expectedVersion: Version;
}

export interface DeactivateAccountInput {
  readonly expectedVersion: Version;
  readonly reason: string;
  readonly confirmGroupImpact: boolean;
  readonly impactFingerprint: string;
}

export interface AccountStateResult {
  readonly accountId: Id;
  readonly status: AccountStatus;
  readonly version: Version;
}

export type GroupImpactActionKind = 'TRANSFER_LEADER' | 'DEACTIVATE_GROUP';

export interface GroupImpactAction {
  readonly groupId: Id;
  readonly action: GroupImpactActionKind;
  readonly successorAccountId: Id | null;
}

export interface ImpactView {
  readonly groupActions: GroupImpactAction[];
  readonly impactFingerprint: string;
}

/**
 * Persistence projection & mutation records for SQ-15 / TX-05.
 */

export interface AdminAccountUpdateRecord {
  readonly accountId: Id;
  readonly username: string;
  readonly email: string;
  readonly displayName: string;
  readonly updateAccount: boolean;
  readonly updateProfile: boolean;
  readonly expectedAccountVersion: Version;
  readonly expectedProfileVersion: Version;
}

export interface AffectedMemberSnapshot {
  readonly accountId: Id;
  readonly joinedAt: Instant;
  readonly membershipVersion: Version;
  readonly isLeader: boolean;
  readonly accountStatus: AccountStatus;
  readonly systemRole: AccountRole;
}

export interface AffectedMembershipSummary {
  readonly groupId: Id;
  readonly groupVersion: Version;
  readonly targetIsLeader: boolean;
  readonly targetMembershipVersion: Version;
  readonly activeMembers: AffectedMemberSnapshot[];
}
