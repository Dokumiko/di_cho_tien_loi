import { describe, expect, it } from 'vitest';
import { isAllowedPushEndpoint } from '../../../src/application/reminders/push-subscription-service.js';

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
