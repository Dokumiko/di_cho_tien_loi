import { randomUUID } from 'node:crypto';
import type { Clock, Id } from '../../contracts/common.js';
import type { ContentFlagInput, ContentFlagPort } from '../../contracts/content-flag.js';
import { AppError } from '../../contracts/errors.js';
import type { TxContext } from '../../contracts/tx.js';
import { getPgClient } from './pg-tx-manager.js';

export class PostgresContentFlagAdapter implements ContentFlagPort {
  constructor(private readonly clock: Clock) {}

  async flagPending(tx: TxContext, input: ContentFlagInput): Promise<Id> {
    const trimmedValue = input.rawValue.trim();
    if (trimmedValue.length === 0) {
      throw AppError.validationFailed('Giá trị cần gắn cờ kiểm duyệt không được rỗng.', [
        {
          field: 'rawValue',
          code: 'REQUIRED',
          message: 'Giá trị cần gắn cờ không được rỗng.'
        }
      ]);
    }

    const client = getPgClient(tx);
    const caseId = randomUUID();

    await client.query(
      `INSERT INTO moderation_case (
         case_id,
         submitted_by,
         scope_id,
         target_type,
         target_id,
         target_version,
         raw_value,
         status,
         created_at,
         version_no
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', $8, 1)`,
      [
        caseId,
        input.submittedBy,
        input.scopeId,
        input.targetType,
        input.targetId,
        input.targetVersion,
        trimmedValue,
        this.clock.nowInstant()
      ]
    );

    return caseId;
  }
}
