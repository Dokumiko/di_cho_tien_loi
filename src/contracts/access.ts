import type {
  AccountDetailView,
  AccountView,
  AdminAccountUpdateRecord,
  ListAccountsQuery
} from './admin-account.js';
import type {
  AccountRole,
  AccountStatus,
  Caller,
  Id,
  Instant,
  Page,
  ScopeAccess,
  ScopePermission,
  ScopeType,
  Version
} from './common.js';
import type { TxContext } from './tx.js';

/**
 * H1 Access Guard & Identity contracts (TKCT-BT-1.0).
 * Both `application.*` and `adapters.*` depend strictly on `contracts`.
 */

export type ObjectRef =
  | { readonly kind: 'FAMILY_GROUP'; readonly id: Id }
  | { readonly kind: 'GROUP_INVITATION'; readonly id: Id }
  | { readonly kind: 'SHOPPING_LIST'; readonly id: Id }
  | { readonly kind: 'SHOPPING_ITEM'; readonly id: Id; readonly listId?: Id }
  | { readonly kind: 'STOCK_CHANGE'; readonly id: Id }
  | { readonly kind: 'INVENTORY_LOT'; readonly id: Id }
  | { readonly kind: 'MEAL_PLAN'; readonly id: Id }
  | { readonly kind: 'MISSING_GENERATION'; readonly id: Id }
  | { readonly kind: 'RECIPE'; readonly id: Id }
  | { readonly kind: 'RECIPE_VERSION'; readonly id: Id }
  | { readonly kind: 'AI_REQUEST'; readonly id: Id }
  | { readonly kind: 'AI_CANDIDATE'; readonly id: Id };

export interface ShareableListRef {
  readonly listId: Id;
  readonly currentScopeId?: Id;
  readonly createdBy?: Id;
}

export type NotificationTargetKind = 'LOT' | 'ITEM' | 'INVITATION';

export interface NotificationTargetRef {
  readonly notificationId: Id;
  readonly kind?: NotificationTargetKind;
  readonly objectId?: Id;
  readonly scopeId?: Id | null;
  readonly listId?: Id | null;
}

export interface AuthorizedNotificationTarget {
  readonly kind: NotificationTargetKind;
  readonly objectId: Id;
  readonly scopeId: Id | null;
  readonly listId: Id | null;
}

export interface IAccessGuard {
  authenticate(sessionCookie?: string | null): Promise<Caller>;
  requireAdmin(caller: Caller, tx?: TxContext): Promise<void>;
  verifyActiveUser(caller: Caller, tx?: TxContext): Promise<void>;
  authorize(
    caller: Caller,
    scopeId: Id,
    permission: ScopePermission,
    tx?: TxContext
  ): Promise<ScopeAccess>;
  requireObject(access: ScopeAccess, ref: ObjectRef, tx?: TxContext): Promise<void>;
  authorizeShare(
    caller: Caller,
    list: ShareableListRef,
    targetScopeId: Id,
    tx: TxContext
  ): Promise<ScopeAccess>;
  authorizeInternalExpiry(scopeId: Id, tx: TxContext): Promise<ScopeAccess>;
  recipients(scopeId: Id, tx: TxContext): Promise<Id[]>;
  authorizeNotification(
    caller: Caller,
    target: NotificationTargetRef,
    tx?: TxContext
  ): Promise<void>;
  resolveAuthorizedNotificationTarget(
    caller: Caller,
    notificationId: Id,
    tx?: TxContext
  ): Promise<AuthorizedNotificationTarget>;
}

/**
 * HTTP/Application DTOs for A01-A04 (API_Backend §5.1).
 */

export interface RegisterInput {
  readonly displayName: string;
  readonly username: string;
  readonly email: string;
  readonly password: string;
  readonly confirmPassword: string;
}

export interface RegistrationView {
  readonly accountId: Id;
  readonly status: 'ACTIVE';
  readonly personalScopeId: Id;
  readonly nextAction: 'LOGIN';
}

export interface SafeAccount {
  readonly accountId: Id;
  readonly displayName: string;
  readonly role: AccountRole;
  readonly status: AccountStatus;
}

export interface ScopeOption {
  readonly scopeId: Id;
  readonly type: ScopeType;
  readonly label: string;
}

export interface SessionView {
  readonly account: SafeAccount;
  readonly expiresAt: Instant;
  readonly csrfToken: string;
  readonly currentScopeId: Id | null;
  readonly scopes: ScopeOption[];
}

export interface LoginInput {
  readonly identifier: string;
  readonly password: string;
}

export interface LoginResult {
  readonly session: SessionView;
  readonly rawSessionToken: string;
  readonly expiresAt: Date;
}

/**
 * Persistence records & IdentityRepository port (SQ-01, SQ-02, H1).
 */

export interface NewUserRecord {
  readonly accountId: Id;
  readonly username: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly systemRole: 'USER';
  readonly status: 'ACTIVE';
  readonly createdAt: Instant;
}

export interface AccountCredentialRecord {
  readonly accountId: Id;
  readonly username: string;
  readonly email: string;
  readonly displayName: string;
  readonly passwordHash: string;
  readonly systemRole: AccountRole;
  readonly status: AccountStatus;
  readonly version: Version;
}

export interface NewSessionRecord {
  readonly sessionId: Id;
  readonly accountId: Id;
  readonly tokenHash: string;
  readonly createdAt: Instant;
  readonly expiresAt: Instant;
}

export interface SessionWithAccountRecord {
  readonly sessionId: Id;
  readonly accountId: Id;
  readonly tokenHash: string;
  readonly createdAt: Instant;
  readonly expiresAt: Instant;
  readonly revokedAt: Instant | null;
  readonly displayName: string;
  readonly systemRole: AccountRole;
  readonly accountStatus: AccountStatus;
}

export interface AccessibleScopeSelection {
  readonly currentScopeId: Id | null;
  readonly scopes: ScopeOption[];
}

export type GroupStatus = 'ACTIVE' | 'INACTIVE';
export type MembershipStatus = 'ACTIVE' | 'LEFT' | 'REMOVED';

export interface ScopeAccessRecord {
  readonly scopeId: Id;
  readonly scopeType: ScopeType;
  readonly personalOwnerId: Id | null;
  readonly groupStatus: GroupStatus | null;
  readonly membershipStatus: MembershipStatus | null;
  readonly isLeader: boolean | null;
}

export interface DataScopeRecord {
  readonly scopeId: Id;
  readonly scopeType: ScopeType;
  readonly personalOwnerId: Id | null;
  readonly groupStatus: GroupStatus | null;
}

export interface ShareableShoppingListRecord {
  readonly listId: Id;
  readonly scopeId: Id;
  readonly createdBy: Id;
}

export type NotificationType = 'EXPIRY' | 'ASSIGNMENT' | 'INVITATION';

export interface NotificationAccessRecord {
  readonly notificationId: Id;
  readonly notificationType: NotificationType;
  readonly invitationId: Id | null;
  readonly invitationRecipientId: Id | null;
  readonly itemId: Id | null;
  readonly listId: Id | null;
  readonly listScopeId: Id | null;
  readonly lotId: Id | null;
  readonly lotScopeId: Id | null;
}

export interface IdentityRepository {
  insertUser(tx: TxContext, user: NewUserRecord): Promise<Id>;
  insertPersonalScope(tx: TxContext, accountId: Id): Promise<Id>;
  insertProfile(
    tx: TxContext,
    accountId: Id,
    displayName: string,
    lastScopeId: Id | null
  ): Promise<void>;
  lookupCredential(identifier: string, tx?: TxContext): Promise<AccountCredentialRecord | null>;
  lockAccountForLogin(tx: TxContext, accountId: Id): Promise<AccountCredentialRecord | null>;
  insertSession(tx: TxContext, session: NewSessionRecord): Promise<void>;
  revokeSessionById(tx: TxContext, sessionId: Id, revokedAt: Instant): Promise<boolean>;
  findSessionByTokenHash(
    tokenHash: string,
    tx?: TxContext
  ): Promise<SessionWithAccountRecord | null>;
  findSessionById(sessionId: Id, tx?: TxContext): Promise<SessionWithAccountRecord | null>;
  listAccessibleScopes(
    accountId: Id,
    role: AccountRole,
    tx?: TxContext
  ): Promise<AccessibleScopeSelection>;
  findScopeAccessRecord(
    scopeId: Id,
    accountId: Id,
    tx?: TxContext
  ): Promise<ScopeAccessRecord | null>;
  findDataScope(scopeId: Id, tx?: TxContext): Promise<DataScopeRecord | null>;
  listActiveScopeRecipients(scopeId: Id, tx: TxContext): Promise<Id[]>;
  findShareableShoppingList(
    listId: Id,
    tx?: TxContext
  ): Promise<ShareableShoppingListRecord | null>;
  objectExistsInScope(access: ScopeAccess, ref: ObjectRef, tx?: TxContext): Promise<boolean>;
  findNotificationAccessRecord(
    notificationId: Id,
    accountId: Id,
    tx?: TxContext
  ): Promise<NotificationAccessRecord | null>;
  listAccounts(
    query: ListAccountsQuery,
    capturedAt: Instant,
    tx?: TxContext
  ): Promise<Page<AccountView>>;
  findAccountDetail(
    accountId: Id,
    now: Instant,
    tx?: TxContext
  ): Promise<AccountDetailView | null>;
  lockAccountsForUpdate(tx: TxContext, accountIds: readonly Id[]): Promise<void>;
  lockAccountForAdmin(tx: TxContext, accountId: Id): Promise<AccountView | null>;
  updateAccountAdmin(tx: TxContext, update: AdminAccountUpdateRecord): Promise<AccountView>;
  setAccountStatus(
    tx: TxContext,
    accountId: Id,
    expectedVersion: Version,
    desired: AccountStatus
  ): Promise<AccountView>;
  revokeSessions(tx: TxContext, accountId: Id, at: Instant): Promise<number>;
}
