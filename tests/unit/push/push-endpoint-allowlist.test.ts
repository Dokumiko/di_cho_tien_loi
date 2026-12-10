import { describe, expect, it } from 'vitest';
import { formatSafeWebPushError, WebPushGateway } from '../../../src/adapters/push/web-push-gateway.js';
import { isAllowedPushEndpoint } from '../../../src/application/reminders/push-subscription-service.js';
import type { PushSubscriptionRepository, StoredPushSubscription } from '../../../src/contracts/push.js';

/** The server POSTs to stored endpoints: only real browser push services may be accepted (SSRF). */
describe('isAllowedPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc:APA91b',
    'https://web.push.apple.com/QGuQyavXutnMH5aBKZaAQ',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
    'https://wns2-par02p.notify.windows.com/w/?token=BQYAAA'
  ])('accepts browser push service %s', (url) => {
    expect(isAllowedPushEndpoint(url)).toBe(true);
  });

  it.each([
    'http://fcm.googleapis.com/fcm/send/x', // not https
    'https://fcm.googleapis.com:8443/x', // custom port
    'https://localhost/x',
    'https://169.254.169.254/latest/meta-data',
    'https://evilpush.apple.com.attacker.net/x', // suffix trick
    'https://notpush.apple.com/x', // not a *.push.apple.com host
    'https://user:pw@fcm.googleapis.com/x',
    'not a url'
  ])('rejects %s', (url) => {
    expect(isAllowedPushEndpoint(url)).toBe(false);
  });
});

describe('formatSafeWebPushError & WebPushGateway guards', () => {
  it('strips endpoint, headers, body and redacts URLs inside error message', () => {
    const rawError = Object.assign(
      new Error('Received unexpected response from https://fcm.googleapis.com/fcm/send/secret-token'),
      {
        name: 'WebPushError',
        statusCode: 500,
        endpoint: 'https://fcm.googleapis.com/fcm/send/secret-token',
        headers: { authorization: 'Bearer secret' },
        body: 'internal details'
      }
    );
    const safe = formatSafeWebPushError(rawError);
    expect(safe.name).toBe('WebPushError');
    expect(safe.statusCode).toBe(500);
    expect(safe.message).not.toContain('secret-token');
    expect(safe.message).toContain('[redacted-url]');
    expect(JSON.stringify(safe)).not.toContain('secret-token');
    expect(JSON.stringify(safe)).not.toContain('Bearer');
    expect(formatSafeWebPushError(null)).toEqual({
      name: 'Error',
      message: 'Web push delivery failed'
    });
  });

  it('handles non-object/null errors safely and caps concurrent sends', async () => {
    const subs: StoredPushSubscription[] = Array.from({ length: 6 }, (_, i) => ({
      subscriptionId: `sub-${i}`,
      accountId: 'acc-1',
      endpoint: `https://fcm.googleapis.com/fcm/send/dev-${i}`,
      p256dh: 'p',
      auth: 'a'
    }));
    const repo: PushSubscriptionRepository = {
      save: async () => undefined,
      remove: async () => undefined,
      listByAccounts: async () => subs,
      markSuccess: async () => undefined,
      deleteById: async () => undefined
    };

    let inFlight = 0;
    let peakInFlight = 0;
    const errors: unknown[] = [];

    const gw = new WebPushGateway(
      repo,
      { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:ops@example.invalid' },
      {
        maxConcurrency: 2,
        onError: (err) => errors.push(err),
        send: (async (sub: { endpoint: string }) => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 10));
          inFlight -= 1;
          if (sub.endpoint.endsWith('dev-0')) {
            throw null;
          }
          return { statusCode: 201, body: '', headers: {} };
        }) as never
      }
    );

    await gw.notifyAccounts(['acc-1'], {
      title: 'Test',
      body: 'Body',
      url: '#/notifications',
      tag: 'expiry-digest-2026-11-25'
    });

    expect(peakInFlight).toBeLessThanOrEqual(2);
    expect(peakInFlight).toBeGreaterThanOrEqual(1);
    expect(errors).toEqual([null]);
  });
});
