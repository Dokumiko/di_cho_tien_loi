/**
 * Runtime UI polling configuration injected by same-origin `/client-config.js`
 * (sourced from server `AppConfig`: `UI_LIST_POLL_INTERVAL_MS`, `UI_MONITOR_POLL_INTERVAL_MS`).
 * Falls back safely to TKCT-BT-1.0 Q7 defaults (`2000ms` / `60000ms`) in unit tests or offline context.
 */

export interface ClientRuntimeConfig {
  readonly uiListPollIntervalMs: number;
  readonly uiMonitorPollIntervalMs: number;
}

export const DEFAULT_UI_LIST_POLL_INTERVAL_MS = 2_000;
export const DEFAULT_UI_MONITOR_POLL_INTERVAL_MS = 60_000;

export const DEFAULT_AI_SUGGEST_TIMEOUT_MS = 20_000;

interface ClientConfigGlobalScope {
  readonly __DCTL_CLIENT_CONFIG__?: unknown;
}

function parsePositiveIntervalMs(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1) {
    return raw;
  }
  return fallback;
}

export function getClientRuntimeConfig(
  source: unknown = typeof globalThis !== 'undefined'
    ? (globalThis as unknown as ClientConfigGlobalScope).__DCTL_CLIENT_CONFIG__
    : undefined
): ClientRuntimeConfig {
  const record =
    source !== null && typeof source === 'object'
      ? (source as Record<string, unknown>)
      : null;

  return {
    uiListPollIntervalMs: parsePositiveIntervalMs(
      record?.['uiListPollIntervalMs'],
      DEFAULT_UI_LIST_POLL_INTERVAL_MS
    ),
    uiMonitorPollIntervalMs: parsePositiveIntervalMs(
      record?.['uiMonitorPollIntervalMs'],
      DEFAULT_UI_MONITOR_POLL_INTERVAL_MS
    )
  };
}

/** Thời gian chờ gợi ý món: máy chủ gửi xuống mức dài hơn `AI_PROVIDER_TIMEOUT_MS` để kịp trả món dự phòng. */
export function getAiSuggestTimeoutMs(): number {
  const config = (globalThis as unknown as ClientConfigGlobalScope).__DCTL_CLIENT_CONFIG__ as
    | Record<string, unknown>
    | undefined;
  return parsePositiveIntervalMs(config?.['aiSuggestTimeoutMs'], DEFAULT_AI_SUGGEST_TIMEOUT_MS);
}
