import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import type {
  AccountCredentialRecord,
  IdentityRepository,
  LoginInput,
  LoginResult,
  SessionView
} from '../../contracts/access.js';
import type { AuditPort } from '../../contracts/audit.js';
import type { Caller, Clock } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { TransactionManager } from '../../contracts/tx.js';
import { isValidPasswordLength, validateLoginInput } from '../../domain/identity/account.js';
import {
  computeSessionExpiresAt,
  deriveCsrfToken,
  generateSessionToken,
  hashSessionToken,
  isSessionActive
} from '../../domain/identity/session.js';
import { toInstantString } from '../../domain/shared/clock.js';
import { buildLoginKey, type LoginLimiter } from './login-limiter.js';

/**
 * AuthenticationService (TKCT-BT-1.0, SQ-02, H5 & UC-02 / DB-T02).
 * - login: rate-limit -> credential lookup -> Argon2id verify (with dummy hash on miss) ->
 *   re-check ACTIVE under lock + insert ACCESS_SESSION in TX -> return SessionView + opaque token.
 * - logout: idempotently revokes the exact session matching the cookie in TX (never revokes others).
 * - session: strictly read-only check of live session + accessible scopes.
 */

const INVALID_CREDENTIALS_MESSAGE =
  'Thông tin đăng nhập không đúng hoặc tài khoản không thể đăng nhập.';

let dummyHashPromise: Promise<string> | null = null;

function getDummyArgon2Hash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = argon2.hash('dctl-dummy-constant-timing-sentinel', {
      type: argon2.argon2id
    });
  }
  return dummyHashPromise;
}

async function verifyPasswordSafe(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export interface LoginContext {
  readonly clientIp: string | undefined;
  readonly correlationId: string;
}

export interface AuthenticationServiceOptions {
  readonly sessionTtlHours: number;
}

export class AuthenticationService {
  constructor(
    private readonly txManager: TransactionManager,
    private readonly identityRepo: IdentityRepository,
    private readonly loginLimiter: LoginLimiter,
    private readonly auditPort: AuditPort,
    private readonly clock: Clock,
    private readonly options: AuthenticationServiceOptions
  ) {}

  async login(input: LoginInput, context: LoginContext): Promise<LoginResult> {
    const validated = validateLoginInput(input);
    const loginKey = buildLoginKey(context.clientIp, validated.identifier);

    // Rate-limit check BEFORE credential lookup / Argon2id work (SQ-02)
    this.loginLimiter.check(loginKey);

    const credential = await this.identityRepo.lookupCredential(validated.identifier);
    return this.verifyAndCreateSession(
      credential,
      validated.password,
      loginKey,
      context.correlationId
    );
  }

  private async verifyAndCreateSession(
    credential: AccountCredentialRecord | null,
    password: string,
    loginKey: string,
    correlationId: string
  ): Promise<LoginResult> {
    const passwordLengthValid = isValidPasswordLength(password);

    if (!passwordLengthValid) {
      // Constant-work dummy verify against fixed short input to avoid >72-byte DoS & timing leak
      const dummyHash = await getDummyArgon2Hash();
      await verifyPasswordSafe(dummyHash, 'invalid-length-sentinel');
      this.loginLimiter.recordFailure(loginKey);
      throw AppError.unauthenticated('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
    }

    if (!credential) {
      // Timing-equalizing dummy hash verify when identifier does not exist (SQ-02)
      const dummyHash = await getDummyArgon2Hash();
      await verifyPasswordSafe(dummyHash, password);
      this.loginLimiter.recordFailure(loginKey);
      throw AppError.unauthenticated('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
    }

    const passwordMatches = await verifyPasswordSafe(credential.passwordHash, password);
    if (!passwordMatches || credential.status !== 'ACTIVE') {
      // Same 401 INVALID_CREDENTIALS for wrong password, LOCKED, or DEACTIVATED (H5)
      this.loginLimiter.recordFailure(loginKey);
      throw AppError.unauthenticated('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
    }

    // Re-check account ACTIVE under row lock and persist session in its own TX (SQ-02)
    try {
      const loginResult = await this.txManager.withTransaction(async (tx) => {
        const lockedAccount = await this.identityRepo.lockAccountForLogin(tx, credential.accountId);
        if (!lockedAccount || lockedAccount.status !== 'ACTIVE') {
          this.loginLimiter.recordFailure(loginKey);
          throw AppError.unauthenticated('INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
        }

        const sessionId = randomUUID();
        const rawSessionToken = generateSessionToken();
        const tokenHash = hashSessionToken(rawSessionToken);
        const now = this.clock.now();
        const expiresAt = computeSessionExpiresAt(now, this.options.sessionTtlHours);
        const createdAtInstant = toInstantString(now);
        const expiresAtInstant = toInstantString(expiresAt);

        await this.identityRepo.insertSession(tx, {
          sessionId,
          accountId: lockedAccount.accountId,
          tokenHash,
          createdAt: createdAtInstant,
          expiresAt: expiresAtInstant
        });

        const scopeSelection = await this.identityRepo.listAccessibleScopes(
          lockedAccount.accountId,
          lockedAccount.systemRole,
          tx
        );

        await this.auditPort.append(tx, {
          actorAccountId: lockedAccount.accountId,
          scopeId: null,
          action: 'SESSION_LOGIN',
          targetType: 'ACCESS_SESSION',
          targetId: sessionId,
          correlationId
        });

        const csrfToken = deriveCsrfToken(tokenHash, sessionId, lockedAccount.accountId);

        const sessionView: SessionView = {
          account: {
            accountId: lockedAccount.accountId,
            displayName: lockedAccount.displayName,
            role: lockedAccount.systemRole,
            status: lockedAccount.status
          },
          expiresAt: expiresAtInstant,
          csrfToken,
          currentScopeId: scopeSelection.currentScopeId,
          scopes: scopeSelection.scopes
        };

        return {
          session: sessionView,
          rawSessionToken,
          expiresAt
        };
      });

      this.loginLimiter.reset(loginKey);
      return loginResult;
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      throw AppError.serviceUnavailable(
        'SERVICE_UNAVAILABLE',
        'Không thể khởi tạo phiên đăng nhập lúc này. Vui lòng thử lại.'
      );
    }
  }

  async logout(
    sessionCookie: string | null | undefined,
    correlationId: string
  ): Promise<void> {
    if (!sessionCookie || sessionCookie.trim().length === 0) {
      return;
    }

    const tokenHash = hashSessionToken(sessionCookie);
    try {
      await this.txManager.withTransaction(async (tx) => {
        const existing = await this.identityRepo.findSessionByTokenHash(tokenHash, tx);
        if (!existing || existing.revokedAt !== null) {
          // Idempotent no-op: expired/already-revoked/unknown cookie never touches other sessions
          return;
        }

        const revoked = await this.identityRepo.revokeSessionById(
          tx,
          existing.sessionId,
          this.clock.nowInstant()
        );
        if (revoked) {
          await this.auditPort.append(tx, {
            actorAccountId: existing.accountId,
            scopeId: null,
            action: 'SESSION_LOGOUT',
            targetType: 'ACCESS_SESSION',
            targetId: existing.sessionId,
            correlationId
          });
        }
      });
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      throw AppError.serviceUnavailable(
        'SERVICE_UNAVAILABLE',
        'Chưa thể xác nhận thu hồi phiên trên máy chủ.'
      );
    }
  }

  async session(caller: Caller): Promise<SessionView> {
    const record = await this.identityRepo.findSessionById(caller.sessionRef);
    if (
      !record ||
      record.accountId !== caller.accountId ||
      record.accountStatus !== 'ACTIVE' ||
      !isSessionActive(record, this.clock.now())
    ) {
      throw AppError.unauthenticated('UNAUTHENTICATED', 'Vui lòng đăng nhập lại.');
    }

    const scopeSelection = await this.identityRepo.listAccessibleScopes(
      record.accountId,
      record.systemRole
    );

    return {
      account: {
        accountId: record.accountId,
        displayName: record.displayName,
        role: record.systemRole,
        status: record.accountStatus
      },
      expiresAt: record.expiresAt,
      csrfToken: deriveCsrfToken(record.tokenHash, record.sessionId, record.accountId),
      currentScopeId: scopeSelection.currentScopeId,
      scopes: scopeSelection.scopes
    };
  }
}
