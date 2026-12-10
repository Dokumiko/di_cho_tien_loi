import type { Caller } from '../../contracts/common.js';
import { AppError } from '../../contracts/errors.js';
import type { PushSubscriptionInput, PushSubscriptionStore } from '../../contracts/push.js';

/**
 * Hosts of the browser push services we deliver to. The server later POSTs to the stored
 * endpoint, so accepting any URL would let a user make the server call internal hosts (SSRF).
 * - Chrome / Edge on Android, Chrome desktop: fcm.googleapis.com
 * - Safari / iOS 16.4+ home-screen apps:       web.push.apple.com (*.push.apple.com)
 * - Firefox:                                   updates.push.services.mozilla.com
 * - Edge on Windows:                           *.notify.windows.com
 */
const EXACT_PUSH_HOSTS = new Set(['fcm.googleapis.com', 'android.googleapis.com']);
const PUSH_HOST_SUFFIXES = ['.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'];
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export function isAllowedPushEndpoint(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return EXACT_PUSH_HOSTS.has(host) || PUSH_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function invalid(field: string, message: string): AppError {
  return AppError.validationFailed('Đăng ký nhận thông báo không hợp lệ.', [
    { field, code: 'INVALID_PUSH_SUBSCRIPTION', message }
  ]);
}

export class PushSubscriptionService {
  /** `store` and `publicKey` are null when VAPID keys are not configured: push is off. */
  constructor(
    private readonly store: PushSubscriptionStore | null,
    private readonly publicKey: string | null
  ) {}

  getPublicKey(): string | null {
    return this.store ? this.publicKey : null;
  }

  async subscribe(caller: Caller, input: PushSubscriptionInput): Promise<void> {
    const store = this.requireStore();
    if (input.endpoint.length > 2048 || !isAllowedPushEndpoint(input.endpoint)) {
      throw invalid('endpoint', 'Địa chỉ nhận thông báo không thuộc dịch vụ đẩy của trình duyệt.');
    }
    if (input.p256dh.length > 200 || !BASE64URL.test(input.p256dh)) {
      throw invalid('keys.p256dh', 'Khóa p256dh không hợp lệ.');
    }
    if (input.auth.length > 100 || !BASE64URL.test(input.auth)) {
      throw invalid('keys.auth', 'Khóa auth không hợp lệ.');
    }
    await store.save(caller.accountId, input);
  }

  async unsubscribe(caller: Caller, endpoint: string): Promise<void> {
    // Unsubscribing when push is off is a harmless no-op (logout always calls it).
    if (this.store && endpoint.length <= 2048) {
      await this.store.remove(caller.accountId, endpoint);
    }
  }

  private requireStore(): PushSubscriptionStore {
    if (!this.store) {
      throw AppError.serviceUnavailable(
        'PUSH_NOT_CONFIGURED',
        'Máy chủ chưa bật thông báo đẩy (thiếu khóa VAPID).'
      );
    }
    return this.store;
  }
}
