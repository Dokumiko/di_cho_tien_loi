import type { Id, Version } from './common.js';
import type { TxContext } from './tx.js';

/**
 * Audit port contract (TKCT-BT-1.0, H5).
 * Only filtered non-sensitive metadata and correlationId may be recorded.
 */

export type SafeAuditValue = string | number | boolean | null;

export interface SafeAudit {
  readonly actorAccountId: Id | null;
  readonly scopeId: Id | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: Id | null;
  readonly targetVersion?: Version | null;
  readonly correlationId: string;
  readonly metadata?: Readonly<Record<string, SafeAuditValue>>;
}

export interface AuditPort {
  append(tx: TxContext, entry: SafeAudit): Promise<void>;
}
