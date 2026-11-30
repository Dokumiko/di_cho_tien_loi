import type { ModerationTargetType } from '../../contracts/content-flag.js';
import {
  MODERATION_TARGET_TYPES,
  type ModerationTargetHandler
} from '../../contracts/moderation.js';

/**
 * Pure allowlist registry builder for the 5 ModerationTargetHandler contracts
 * (TKCT-BT-1.0, CD-05, Package_Diagram DIP: `application.admin` depends only on `contracts`).
 * Concrete SQL handlers reside in `src/adapters/sql/pg-moderation-handlers.ts` and are wired in `bootstrap`.
 */
export function buildModerationHandlerRegistry(
  handlers: readonly ModerationTargetHandler[]
): ReadonlyMap<ModerationTargetType, ModerationTargetHandler> {
  const allowed = new Set<ModerationTargetType>(MODERATION_TARGET_TYPES);
  const map = new Map<ModerationTargetType, ModerationTargetHandler>();

  for (const handler of handlers) {
    if (!allowed.has(handler.targetType)) {
      throw new Error(`Unsupported moderation target type: ${handler.targetType}`);
    }
    if (map.has(handler.targetType)) {
      throw new Error(`Duplicate moderation target handler registered for: ${handler.targetType}`);
    }
    map.set(handler.targetType, handler);
  }

  for (const requiredType of MODERATION_TARGET_TYPES) {
    if (!map.has(requiredType)) {
      throw new Error(`Missing required moderation target handler for: ${requiredType}`);
    }
  }

  return map;
}
