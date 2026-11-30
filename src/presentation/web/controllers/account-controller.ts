import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { IAccessGuard, LoginInput, RegisterInput } from '../../../contracts/access.js';
import { AppError, type FieldError } from '../../../contracts/errors.js';
import type { AuthenticationService } from '../../../application/identity/authentication-service.js';
import type { RegistrationService } from '../../../application/identity/registration-service.js';
import {
  buildClearSessionSetCookieHeader,
  buildSessionSetCookieHeader,
  parseCookieValue
} from '../../../domain/identity/session.js';
import { getCorrelationId } from '../middleware/correlation.js';
import { verifyCsrfForCaller } from '../middleware/csrf.js';
import {
  assertJsonContentType,
  assertNoBodyPayload,
  checkUnknownFields,
  isPlainObject
} from './request-validators.js';

/**
 * AccountController (boundary) for A01 register, A02 login, A03 logout, A04 getSession.
 * Reference: TKCT-BT-1.0, API_Backend §5.1, API/identity.md (#a01-#a04), SQ-01 & SQ-02.
 */

export interface AccountControllerConfig {
  readonly sessionCookieName: string;
  readonly sessionTtlHours: number;
  readonly cookieSecure: boolean;
}

const REGISTER_REQUIRED_FIELDS = [
  'displayName',
  'username',
  'email',
  'password',
  'confirmPassword'
] as const;

const REGISTER_ALLOWED_FIELDS: ReadonlySet<keyof RegisterInput> = new Set(REGISTER_REQUIRED_FIELDS);

const LOGIN_REQUIRED_FIELDS = ['identifier', 'password'] as const;

const LOGIN_ALLOWED_FIELDS: ReadonlySet<keyof LoginInput> = new Set(LOGIN_REQUIRED_FIELDS);

function parseStrictStringObject<T extends string>(
  body: unknown,
  allowedFields: ReadonlySet<T>,
  requiredFields: readonly T[]
): Record<T, string> {
  if (!isPlainObject(body)) {
    throw AppError.malformedRequest('Nội dung yêu cầu phải là JSON object hợp lệ.');
  }

  const fieldErrors: FieldError[] = checkUnknownFields(body, allowedFields);

  for (const field of requiredFields) {
    if (!(field in body) || typeof body[field] !== 'string') {
      fieldErrors.push({
        field,
        code: 'INVALID_TYPE',
        message: `Trường "${field}" là bắt buộc và phải là chuỗi.`
      });
    }
  }

  if (fieldErrors.length > 0) {
    throw AppError.malformedRequest('Dữ liệu yêu cầu không đúng cấu trúc.', fieldErrors);
  }

  const parsed = {} as Record<T, string>;
  for (const field of requiredFields) {
    parsed[field] = body[field] as string;
  }
  return parsed;
}

export class AccountController {
  constructor(
    private readonly registrationService: RegistrationService,
    private readonly authenticationService: AuthenticationService,
    private readonly accessGuard: IAccessGuard,
    private readonly config: AccountControllerConfig
  ) {}

  /** A01: POST /api/v1/auth/register */
  register = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const input: RegisterInput = parseStrictStringObject(
        req.body,
        REGISTER_ALLOWED_FIELDS,
        REGISTER_REQUIRED_FIELDS
      );

      const result = await this.registrationService.register(input, getCorrelationId(req));
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  };

  /** A02: POST /api/v1/auth/login */
  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertJsonContentType(req);
      const input: LoginInput = parseStrictStringObject(
        req.body,
        LOGIN_ALLOWED_FIELDS,
        LOGIN_REQUIRED_FIELDS
      );

      const clientIp = req.ip ?? req.socket.remoteAddress ?? 'unknown';
      const result = await this.authenticationService.login(input, {
        clientIp,
        correlationId: getCorrelationId(req)
      });

      const setCookie = buildSessionSetCookieHeader({
        name: this.config.sessionCookieName,
        value: result.rawSessionToken,
        maxAgeSec: this.config.sessionTtlHours * 3600,
        secure: this.config.cookieSecure
      });

      res.setHeader('Set-Cookie', setCookie);
      res.status(200).json(result.session);
    } catch (error) {
      next(error);
    }
  };

  /** A03: POST /api/v1/auth/logout */
  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      assertNoBodyPayload(req);
      const rawCookie = parseCookieValue(req.headers.cookie, this.config.sessionCookieName);

      if (rawCookie) {
        let activeCaller = null;
        try {
          activeCaller = await this.accessGuard.authenticate(rawCookie);
        } catch (error) {
          if (!(error instanceof AppError && error.statusCode === 401)) {
            throw error;
          }
          // Already lost/expired/revoked session -> same-origin no-op per A03
        }

        if (activeCaller) {
          // Active session requires valid X-CSRF-Token before revoking (H5)
          verifyCsrfForCaller(req, activeCaller);
        }

        await this.authenticationService.logout(rawCookie, getCorrelationId(req));
      }

      const clearCookie = buildClearSessionSetCookieHeader({
        name: this.config.sessionCookieName,
        secure: this.config.cookieSecure
      });

      res.setHeader('Set-Cookie', clearCookie);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  /** A04: GET /api/v1/auth/session */
  getSession = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const rawCookie = parseCookieValue(req.headers.cookie, this.config.sessionCookieName);
      const caller = await this.accessGuard.authenticate(rawCookie);
      const sessionView = await this.authenticationService.session(caller);
      res.status(200).json(sessionView);
    } catch (error) {
      next(error);
    }
  };
}

export function createAccountRouter(controller: AccountController): Router {
  const router = express.Router();
  router.post('/auth/register', controller.register);
  router.post('/auth/login', controller.login);
  router.post('/auth/logout', controller.logout);
  router.get('/auth/session', controller.getSession);
  return router;
}
