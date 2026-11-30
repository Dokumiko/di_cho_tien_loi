import type { Id, Version } from './common.js';
import type { TxContext } from './tx.js';

/**
 * Content flagging port for creating PENDING moderation cases (TKCT-BT-1.0, UC-03/05/07/14).
 * Always executes inside the caller's transaction so rollback remains atomic.
 */

export type ModerationTargetType =
  | 'SHOPPING_ITEM'
  | 'INVENTORY_LOT'
  | 'RECIPE_VERSION'
  | 'FAMILY_GROUP'
  | 'USER_CONSTRAINT';

export interface ContentFlagInput {
  readonly submittedBy: Id;
  readonly scopeId: Id | null;
  readonly targetType: ModerationTargetType;
  readonly targetId: Id;
  readonly targetVersion: Version;
  readonly rawValue: string;
}

export interface ContentFlagPort {
  flagPending(tx: TxContext, input: ContentFlagInput): Promise<Id>;
}
