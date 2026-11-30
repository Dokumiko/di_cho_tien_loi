import type { ScopeOption } from './access.js';
import type { CatalogStatus, DietaryRuleKind, RuleVersionInfo } from './catalog.js';
import type {
  AccountStatus,
  Id,
  Instant,
  ScopeAccess,
  ScopeType,
  Version
} from './common.js';
import type { TxContext } from './tx.js';

/**
 * H1 Profile, Workspace Scope, Profile Scope Grant ([BT-R01]) &
 * IProfileConstraintReader contracts (TKCT-BT-1.0, UC-03, A05-A08, A26-A27).
 */

export type ConstraintStrength = 'HARD' | 'SOFT';

export interface ProfileConstraintView {
  readonly constraintId: Id;
  readonly ruleId: Id | null;
  readonly rawValue: string | null;
  readonly strength: ConstraintStrength;
}

export interface GrantView {
  readonly scopeId: Id;
  readonly granted: boolean;
  readonly grantVersion: Version | null;
  readonly profileVersion: Version;
  readonly grantedAt: Instant | null;
  readonly revokedAt: Instant | null;
}

export interface ProfileView {
  readonly accountId: Id;
  readonly displayName: string;
  readonly constraints: ProfileConstraintView[];
  readonly constraintsConfirmedAt: Instant | null;
  readonly version: Version;
  readonly grants: GrantView[];
}

export interface ProfileConstraintWriteInput {
  readonly ruleId?: Id | null;
  readonly rawValue?: string | null;
  readonly strength: ConstraintStrength;
}

export interface ProfileWriteInput {
  readonly expectedVersion: Version;
  readonly displayName: string;
  readonly constraints: readonly ProfileConstraintWriteInput[];
  readonly confirmConstraints: boolean;
  readonly confirmRemoval?: boolean;
}

export interface ProfileGrantsListView {
  readonly items: GrantView[];
  readonly profileVersion: Version;
}

export interface SetProfileGrantInput {
  readonly granted: boolean;
  readonly expectedVersion: Version;
}

export interface ScopeSelection {
  readonly currentScopeId: Id | null;
  readonly scopes: ScopeOption[];
  readonly profileVersion: Version;
}

export interface SwitchScopeInput {
  readonly scopeId: Id;
  readonly expectedVersion: Version;
}

/**
 * H1 IProfileConstraintReader — internal minimal constraint bundle for AI/post-validation (TV1 -> TV3).
 * Never exposes raw text, emails, or medical details.
 */

export interface DinerConstraintStamp {
  readonly accountId: Id;
  readonly profileVersion: Version;
  readonly grantVersion: Version | null;
  readonly membershipVersion: Version | null;
}

export interface ConstraintBundle {
  readonly hardRules: readonly Id[];
  readonly softRules: readonly Id[];
  readonly unresolvedHard: boolean;
  readonly stamps: readonly DinerConstraintStamp[];
  readonly ruleVersions: readonly RuleVersionInfo[];
}

export interface IProfileConstraintReader {
  readForDiners(
    access: ScopeAccess,
    dinerIds: readonly Id[],
    tx?: TxContext
  ): Promise<ConstraintBundle>;
}

/**
 * H1 internal grant revocation port for MembershipService / AdminAccountService inside TX-05.
 */
export interface ProfileGrantRevoker {
  revokeForScopeInTx(
    tx: TxContext,
    accountId: Id,
    groupId: Id,
    at: Instant,
    correlationId?: string
  ): Promise<boolean>;
}

/**
 * Persistence records & ProfileRepository port (SQ-03, H1).
 */

export interface OwnedProfileLockedRecord {
  readonly accountId: Id;
  readonly displayName: string;
  readonly lastScopeId: Id | null;
  readonly constraintsConfirmedAt: Instant | null;
  readonly version: Version;
  readonly constraints: readonly ProfileConstraintView[];
}

export interface DietaryRuleLookupRecord {
  readonly ruleId: Id;
  readonly ruleKind: DietaryRuleKind;
  readonly allergenFoodId: Id | null;
  readonly allergenCategoryId: Id | null;
  readonly evaluatorKey: string | null;
  readonly status: CatalogStatus;
  readonly version: Version;
}

export interface DesiredConstraintRecord {
  readonly constraintId: Id;
  readonly ruleId: Id | null;
  readonly rawText: string | null;
  readonly strength: ConstraintStrength;
  readonly isNewlyCreated: boolean;
}

export interface ReplaceProfileConstraintsRecord {
  readonly accountId: Id;
  readonly displayName: string;
  readonly constraintsConfirmedAt: Instant | null;
  readonly nextVersion: Version;
  readonly constraints: readonly DesiredConstraintRecord[];
}

export interface UpsertGrantResult {
  readonly grant: GrantView;
  readonly changed: boolean;
}

export interface UpdateLastScopeResult {
  readonly changed: boolean;
  readonly profileVersion: Version;
}

export interface DinerConstraintItemRecord {
  readonly constraintId: Id;
  readonly ruleId: Id | null;
  readonly rawText: string | null;
  readonly strength: ConstraintStrength;
  readonly ruleKind: DietaryRuleKind | null;
  readonly ruleStatus: CatalogStatus | null;
  readonly ruleVersion: Version | null;
  readonly allergenFoodId: Id | null;
  readonly allergenCategoryId: Id | null;
  readonly evaluatorKey: string | null;
}

export interface DinerConstraintDataRecord {
  readonly accountId: Id;
  readonly accountStatus: AccountStatus;
  readonly profileVersion: Version;
  readonly constraintsConfirmedAt: Instant | null;
  readonly membershipStatus: 'ACTIVE' | 'LEFT' | 'REMOVED' | null;
  readonly membershipVersion: Version | null;
  readonly grantVersion: Version | null;
  readonly grantRevokedAt: Instant | null;
  readonly constraints: readonly DinerConstraintItemRecord[];
}

export interface ProfileRepository {
  loadOwned(accountId: Id, tx?: TxContext): Promise<ProfileView | null>;
  loadOwnedForUpdate(tx: TxContext, accountId: Id): Promise<OwnedProfileLockedRecord | null>;
  loadProfileVersion(accountId: Id, tx?: TxContext): Promise<Version | null>;
  replaceConstraints(tx: TxContext, input: ReplaceProfileConstraintsRecord): Promise<ProfileView>;
  listActiveGroupGrants(accountId: Id, tx?: TxContext): Promise<ProfileGrantsListView | null>;
  upsertGrant(
    tx: TxContext,
    ownerId: Id,
    groupId: Id,
    desired: boolean,
    at: Instant
  ): Promise<UpsertGrantResult>;
  revokeGrantInTx(tx: TxContext, accountId: Id, groupId: Id, at: Instant): Promise<boolean>;
  updateLastScope(
    tx: TxContext,
    accountId: Id,
    scopeId: Id,
    expectedVersion: Version
  ): Promise<UpdateLastScopeResult>;
  loadDietaryRulesByIds(
    ruleIds: readonly Id[],
    tx?: TxContext
  ): Promise<DietaryRuleLookupRecord[]>;
  loadDinersConstraintData(
    scopeId: Id,
    scopeType: ScopeType,
    dinerIds: readonly Id[],
    tx?: TxContext
  ): Promise<DinerConstraintDataRecord[]>;
}
