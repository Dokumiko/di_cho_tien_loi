// Service worker for "Đi chợ tiện lợi" (PWA). Only handles Web Push.
// No fetch handler / offline cache on purpose: every screen shows live household
// data (stock, lists), and a stale cached copy is worse than a "no connection" error.
// Add a fetch handler that caches only static assets if an offline shell is ever required.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Đi chợ tiện lợi';
  // iOS requires every push to show a visible notification, so always call showNotification.
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === 'string' ? data.body : '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: typeof data.tag === 'string' ? data.tag : undefined,
      lang: 'vi',
      data: { url: typeof data.url === 'string' && data.url.startsWith('#/') ? data.url : '#/notifications' }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const rawUrl =
    event.notification.data &&
    typeof event.notification.data.url === 'string' &&
    event.notification.data.url.startsWith('#/')
      ? event.notification.data.url
      : '#/notifications';
  const target = new URL('/' + rawUrl, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          // The SPA routes by hash: ask the open tab to switch route instead of reloading it.
          client.postMessage({ type: 'open-route', url: rawUrl });
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })()
  );
});
