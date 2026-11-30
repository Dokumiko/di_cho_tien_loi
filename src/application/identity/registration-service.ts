import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import type {
  IdentityRepository,
  RegisterInput,
  RegistrationView
} from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Clock, Id } from '../../contracts/common.js';
import {
  AppError,
  isUniqueConstraintError,
  type UniqueConstraintError
} from '../../contracts/errors.js';
import type { TransactionManager, TxContext } from '../../contracts/tx.js';
import { validateRegistrationInput } from '../../domain/identity/account.js';

/**
 * RegistrationService (TKCT-BT-1.0, SQ-01 & UC-01 / DB-T01).
 * Creates ACCOUNT (role=USER) + DATA_SCOPE (PERSONAL) + USER_PROFILE + AUDIT_EVENT
 * atomically in a single transaction. Never opens a session on registration.
 */

export function mapDuplicateIdentityError(error: UniqueConstraintError): AppError {
  if (error.constraint === 'ACCOUNT_EMAIL') {
    return AppError.conflict(
      'DUPLICATE_IDENTITY',
      'Email hoặc tên đăng nhập đã được dùng.',
      [
        {
          field: 'email',
          code: 'DUPLICATE_IDENTITY',
          message: 'Email đã được sử dụng.'
        }
      ]
    );
  }

  if (error.constraint === 'ACCOUNT_USERNAME') {
    return AppError.conflict(
      'DUPLICATE_IDENTITY',
      'Email hoặc tên đăng nhập đã được dùng.',
      [
        {
          field: 'username',
          code: 'DUPLICATE_IDENTITY',
          message: 'Tên đăng nhập đã được sử dụng.'
        }
      ]
    );
  }

  return AppError.conflict(
    'DUPLICATE_IDENTITY',
    'Email hoặc tên đăng nhập đã được dùng.',
    [
      {
        field: 'email',
        code: 'DUPLICATE_IDENTITY',
        message: 'Email hoặc tên đăng nhập đã được dùng.'
      }
    ]
  );
}

export interface CreateUserInTxInput {
  readonly displayName: string;
  readonly username: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly actorAccountId: Id | null;
  readonly actionCode: string;
  readonly correlationId: string;
}

export interface CreatedUserResult {
  readonly accountId: Id;
  readonly personalScopeId: Id;
}

export class RegistrationService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly identityRepo: IdentityRepository,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock
  ) {}

  async createUserInTx(tx: TxContext, input: CreateUserInTxInput): Promise<CreatedUserResult> {
    const accountId = randomUUID();
    const createdAt = this.clock.nowInstant();

    await this.identityRepo.insertUser(tx, {
      accountId,
      username: input.username,
      email: input.email,
      passwordHash: input.passwordHash,
      systemRole: 'USER',
      status: 'ACTIVE',
      createdAt
    });

    const personalScopeId = await this.identityRepo.insertPersonalScope(tx, accountId);

    await this.identityRepo.insertProfile(tx, accountId, input.displayName, personalScopeId);

    await this.auditPort.append(tx, {
      actorAccountId: input.actorAccountId ?? accountId,
      scopeId: personalScopeId,
      action: input.actionCode,
      targetType: 'ACCOUNT',
      targetId: accountId,
      targetVersion: 1,
      correlationId: input.correlationId,
      metadata: {
        role: 'USER'
      }
    });

    return { accountId, personalScopeId };
  }

  async register(input: RegisterInput, correlationId: string): Promise<RegistrationView> {
    // Validate & normalize BEFORE opening any DB transaction (SQ-01)
    const validated = validateRegistrationInput(input);

    // Hash password with Argon2id outside DB transaction (H5)
    const passwordHash = await argon2.hash(validated.password, {
      type: argon2.argon2id
    });

    try {
      const created = await this.txManager.withTransaction((tx) =>
        this.createUserInTx(tx, {
          displayName: validated.displayName,
          username: validated.username,
          email: validated.email,
          passwordHash,
          actorAccountId: null,
          actionCode: 'ACCOUNT_REGISTERED',
          correlationId
        })
      );

      return {
        accountId: created.accountId,
        status: 'ACTIVE',
        personalScopeId: created.personalScopeId,
        nextAction: 'LOGIN'
      };
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      if (isUniqueConstraintError(error)) {
        throw mapDuplicateIdentityError(error);
      }

      throw AppError.serviceUnavailable(
        'SERVICE_UNAVAILABLE',
        'Không thể hoàn tất đăng ký lúc này. Vui lòng thử lại.'
      );
    }
  }
}
