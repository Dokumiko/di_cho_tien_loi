/**
 * Common foundational value types and contracts (TKCT-BT-1.0, H1-H5).
 * No imports from adapters, presentation, or concrete application services.
 */

export type Id = string;
export type Version = number;
export type BusinessDate = string; // YYYY-MM-DD in Asia/Ho_Chi_Minh
export type Instant = string; // RFC3339 UTC ending with Z
export type DecimalString = string; // Canonical decimal string without exponent

export type AccountRole = 'USER' | 'ADMIN';
export type AccountStatus = 'ACTIVE' | 'LOCKED' | 'DEACTIVATED';
export type ScopeType = 'PERSONAL' | 'GROUP';

export type ScopePermission =
  | 'READ'
  | 'WRITE'
  | 'MANAGE_GROUP'
  | 'AI_SUGGEST'
  | 'EXPIRY_INTERNAL';

export type ScopePurpose = 'USER_REQUEST' | 'INTERNAL_EXPIRY';

export interface Caller {
  readonly accountId: Id;
  readonly sessionRef: Id;
  readonly role: AccountRole;
  readonly csrfToken: string;
}

export interface ScopeAccess {
  readonly scopeId: Id;
  readonly accountId: Id | null;
  readonly scopeType: ScopeType;
  readonly purpose: ScopePurpose;
  readonly permission: ScopePermission;
  readonly isLeader?: boolean;
}

export interface PageQuery {
  readonly page: number;
  readonly pageSize: number;
}

export interface Page<T> {
  readonly items: T[];
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly capturedAt: Instant;
}

export interface Clock {
  now(): Date;
  nowInstant(): Instant;
  todayBusinessDate(): BusinessDate;
}
