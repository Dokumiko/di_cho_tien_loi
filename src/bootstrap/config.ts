/**
 * Application configuration loader matching Q7 defaults (TKCT-BT-1.0).
 * Never hardcodes secrets or admin passwords.
 */

export type AiProviderMode = 'mock' | 'http';

export interface AppConfig {
  readonly port: number;
  readonly appBaseUrl: string;
  readonly appTimeZone: string;
  readonly databaseUrl: string;
  readonly sessionCookieName: string;
  readonly sessionTtlHours: number;
  readonly cookieSecure: boolean;
  readonly trustProxy: boolean | string | number;
  readonly invitationTtlDays: number;
  readonly loginRateLimitMax: number;
  readonly loginRateLimitWindowSec: number;
  readonly aiProviderMode: AiProviderMode;
  readonly aiProviderTimeoutMs: number;
  readonly aiApiUrl: string | null;
  readonly aiApiKey: string | null;
  readonly aiModel: string | null;
  readonly aiRateLimitMax: number;
  readonly aiRateLimitWindowSec: number;
  readonly uiListPollIntervalMs: number;
  readonly uiMonitorPollIntervalMs: number;
  readonly reminderCron: string;
  readonly reminderDrainIntervalMs: number;
  readonly sessionRetentionDays: number;
  readonly sampleRetentionDays: number;
  readonly unreferencedAiRetentionDays: number;
  readonly bootstrapAdminUsername: string;
  readonly bootstrapAdminEmail: string;
  readonly bootstrapAdminPassword: string | null;
  /** Web Push (PWA). All three set = push on; all empty = push off (inbox only). */
  readonly vapidPublicKey: string | null;
  readonly vapidPrivateKey: string | null;
  readonly vapidSubject: string | null;
}

function parsePositiveInt(
  raw: string | undefined,
  defaultValue: number,
  name: string
): number {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid configuration ${name}: expected positive integer, got "${raw}"`);
  }
  return parsed;
}

function parseBoolean(raw: string | undefined, defaultValue: boolean, name: string): boolean {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') {
    return true;
  }
  if (normalized === 'false' || normalized === '0') {
    return false;
  }
  throw new Error(`Invalid configuration ${name}: expected boolean, got "${raw}"`);
}

function parseTrustProxy(raw: string | undefined): boolean | string | number {
  if (raw === undefined || raw.trim() === '') {
    return false;
  }
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'false' || lower === '0') {
    return false;
  }
  if (lower === 'true') {
    return true;
  }
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    if (Number.isInteger(hops) && hops >= 1) {
      return hops;
    }
  }
  return trimmed;
}

function validateUrl(raw: string, name: string): string {
  try {
    const parsed = new URL(raw);
    return parsed.origin === 'null' ? raw : raw.replace(/\/+$/, '');
  } catch {
    throw new Error(`Invalid URL configuration ${name}: "${raw}"`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const port = parsePositiveInt(env.PORT, 3000, 'PORT');
  const appBaseUrl = validateUrl(
    env.APP_BASE_URL?.trim() || `http://localhost:${port}`,
    'APP_BASE_URL'
  );
  const appTimeZone = env.APP_TIMEZONE?.trim() || 'Asia/Ho_Chi_Minh';
  const databaseUrl =
    env.DATABASE_URL?.trim() ||
    'postgresql://postgres:postgres@localhost:5432/dichotienloi_dev';

  const aiModeRaw = (env.AI_PROVIDER_MODE?.trim() || 'mock').toLowerCase();
  if (aiModeRaw !== 'mock' && aiModeRaw !== 'http') {
    throw new Error(`Invalid AI_PROVIDER_MODE: "${aiModeRaw}" (expected "mock" or "http")`);
  }
  const aiProviderMode: AiProviderMode = aiModeRaw;

  const aiApiUrl = env.AI_API_URL?.trim() || null;
  const aiApiKey = env.AI_API_KEY?.trim() || null;
  const aiModel = env.AI_MODEL?.trim() || null;

  if (aiProviderMode === 'http') {
    if (!aiApiUrl || !aiApiKey || !aiModel) {
      throw new Error(
        'AI_PROVIDER_MODE=http requires AI_API_URL, AI_API_KEY, and AI_MODEL to be set.'
      );
    }
    validateUrl(aiApiUrl, 'AI_API_URL');
  }

  const vapidPublicKey = env.VAPID_PUBLIC_KEY?.trim() || null;
  const vapidPrivateKey = env.VAPID_PRIVATE_KEY?.trim() || null;
  const vapidSubject = env.VAPID_SUBJECT?.trim() || null;
  const vapidSetCount = [vapidPublicKey, vapidPrivateKey, vapidSubject].filter(Boolean).length;
  if (vapidSetCount !== 0 && vapidSetCount !== 3) {
    throw new Error(
      'Web Push requires VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT together (or none).'
    );
  }
  if (vapidSubject && !/^(mailto:|https:\/\/)/.test(vapidSubject)) {
    throw new Error('VAPID_SUBJECT must start with "mailto:" or "https://".');
  }

  return {
    port,
    appBaseUrl,
    appTimeZone,
    databaseUrl,
    sessionCookieName: env.SESSION_COOKIE_NAME?.trim() || 'dctl_sid',
    sessionTtlHours: parsePositiveInt(env.SESSION_TTL_HOURS, 24, 'SESSION_TTL_HOURS'),
    cookieSecure: parseBoolean(env.COOKIE_SECURE, false, 'COOKIE_SECURE'),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    invitationTtlDays: parsePositiveInt(env.INVITATION_TTL_DAYS, 7, 'INVITATION_TTL_DAYS'),
    loginRateLimitMax: parsePositiveInt(env.LOGIN_RATE_LIMIT_MAX, 5, 'LOGIN_RATE_LIMIT_MAX'),
    loginRateLimitWindowSec: parsePositiveInt(
      env.LOGIN_RATE_LIMIT_WINDOW_SEC,
      300,
      'LOGIN_RATE_LIMIT_WINDOW_SEC'
    ),
    aiProviderMode,
    aiProviderTimeoutMs: parsePositiveInt(
      env.AI_PROVIDER_TIMEOUT_MS,
      10_000,
      'AI_PROVIDER_TIMEOUT_MS'
    ),
    aiApiUrl,
    aiApiKey,
    aiModel,
    aiRateLimitMax: parsePositiveInt(env.AI_RATE_LIMIT_MAX, 10, 'AI_RATE_LIMIT_MAX'),
    aiRateLimitWindowSec: parsePositiveInt(
      env.AI_RATE_LIMIT_WINDOW_SEC,
      60,
      'AI_RATE_LIMIT_WINDOW_SEC'
    ),
    uiListPollIntervalMs: parsePositiveInt(
      env.UI_LIST_POLL_INTERVAL_MS,
      2_000,
      'UI_LIST_POLL_INTERVAL_MS'
    ),
    uiMonitorPollIntervalMs: parsePositiveInt(
      env.UI_MONITOR_POLL_INTERVAL_MS,
      60_000,
      'UI_MONITOR_POLL_INTERVAL_MS'
    ),
    reminderCron: env.REMINDER_CRON?.trim() || '0 17 * * *',
    reminderDrainIntervalMs: parsePositiveInt(
      env.REMINDER_DRAIN_INTERVAL_MS,
      10_000,
      'REMINDER_DRAIN_INTERVAL_MS'
    ),
    sessionRetentionDays: parsePositiveInt(
      env.SESSION_RETENTION_DAYS,
      7,
      'SESSION_RETENTION_DAYS'
    ),
    sampleRetentionDays: parsePositiveInt(
      env.SAMPLE_RETENTION_DAYS,
      30,
      'SAMPLE_RETENTION_DAYS'
    ),
    unreferencedAiRetentionDays: parsePositiveInt(
      env.UNREFERENCED_AI_RETENTION_DAYS,
      30,
      'UNREFERENCED_AI_RETENTION_DAYS'
    ),
    bootstrapAdminUsername: env.BOOTSTRAP_ADMIN_USERNAME?.trim() || 'admin',
    bootstrapAdminEmail: env.BOOTSTRAP_ADMIN_EMAIL?.trim() || 'admin@dichotienloi.local',
    // Preserve exact password bytes without trimming
    bootstrapAdminPassword:
      env.BOOTSTRAP_ADMIN_PASSWORD !== undefined && env.BOOTSTRAP_ADMIN_PASSWORD.length > 0
        ? env.BOOTSTRAP_ADMIN_PASSWORD
        : null,
    vapidPublicKey,
    vapidPrivateKey,
    vapidSubject
  };
}
