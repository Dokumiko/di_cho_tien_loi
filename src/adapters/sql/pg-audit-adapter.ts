import { randomUUID } from 'node:crypto';
import type { AuditPort, SafeAudit, SafeAuditValue } from '../../contracts/audit.js';
import type { Clock } from '../../contracts/common.js';
import type { TxContext } from '../../contracts/tx.js';
import { getPgClient } from './pg-tx-manager.js';

const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const MAX_METADATA_STRING_LENGTH = 500;
const MAX_SAFE_DETAILS_LENGTH = 4000;

const SENSITIVE_KEY_PATTERNS: readonly RegExp[] = [
  /pass(word|wd)?/i,
  /secret/i,
  /token/i,
  /cookie/i,
  /csrf/i,
  /auth(orization)?/i,
  /api[_-]?key/i,
  /private[_-]?key/i,
  /credential/i,
  /hash/i,
  /prompt/i,
  /raw[_-]?text/i,
  /allerg/i,
  /diagnosis/i,
  /medical/i
];

export function isSensitiveAuditKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

export function sanitizeAuditMetadata(
  metadata?: Readonly<Record<string, SafeAuditValue>>
): Record<string, SafeAuditValue> | null {
  if (!metadata) {
    return null;
  }

  const filtered: Record<string, SafeAuditValue> = {};
  let count = 0;

  for (const [key, value] of Object.entries(metadata)) {
    if (isSensitiveAuditKey(key)) {
      continue;
    }
    if (typeof value === 'string') {
      filtered[key] =
        value.length > MAX_METADATA_STRING_LENGTH
          ? value.slice(0, MAX_METADATA_STRING_LENGTH)
          : value;
      count += 1;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      filtered[key] = value;
      count += 1;
    } else if (typeof value === 'boolean' || value === null) {
      filtered[key] = value;
      count += 1;
    }
  }

  return count > 0 ? filtered : null;
}

export class PostgresAuditAdapter implements AuditPort {
  constructor(private readonly clock: Clock) {}

  async append(tx: TxContext, entry: SafeAudit): Promise<void> {
    const client = getPgClient(tx);
    const auditId = randomUUID();
    const targetId = entry.targetId ?? NIL_UUID;
    const sanitized = sanitizeAuditMetadata(entry.metadata);

    let safeDetails: string | null = null;
    if (sanitized !== null) {
      const serialized = JSON.stringify(sanitized);
      safeDetails =
        serialized.length > MAX_SAFE_DETAILS_LENGTH
          ? serialized.slice(0, MAX_SAFE_DETAILS_LENGTH)
          : serialized;
    }

    await client.query(
      `INSERT INTO audit_event (
         audit_id,
         actor_id,
         scope_id,
         action_code,
         target_type,
         target_id,
         target_version,
         safe_details,
         correlation_id,
         occurred_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        auditId,
        entry.actorAccountId,
        entry.scopeId,
        entry.action,
        entry.targetType,
        targetId,
        entry.targetVersion ?? null,
        safeDetails,
        entry.correlationId,
        this.clock.nowInstant()
      ]
    );
  }
}
