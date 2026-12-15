// Service worker for "Đi chợ tiện lợi" (PWA): Web Push + cache phông tự host.
// Chỉ cache 6 file phông Be Vietnam Pro (bất biến) để chữ đúng cả khi mất mạng.
// Không cache dữ liệu hay màn: mọi màn hiện dữ liệu nhà đang sống (tủ lạnh, danh sách),
// bản cũ trong cache tệ hơn báo "mất kết nối".

// Đổi file phông (thêm, bớt, thay bản) thì PHẢI đổi tên cache (v1 → v2): bản cũ nằm trong cache
// sẽ được dùng mãi vì fetch đọc cache trước; activate xoá các cache dctl-fonts-* khác tên này.
const FONT_CACHE = 'dctl-fonts-v1';
const FONT_URLS = [
  '/fonts/be-vietnam-pro-400-latin.woff2',
  '/fonts/be-vietnam-pro-400-vietnamese.woff2',
  '/fonts/be-vietnam-pro-600-latin.woff2',
  '/fonts/be-vietnam-pro-600-vietnamese.woff2',
  '/fonts/be-vietnam-pro-700-latin.woff2',
  '/fonts/be-vietnam-pro-700-vietnamese.woff2'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  // Cache phông là phần thêm: lỗi mạng lúc cài không được làm hỏng việc đăng ký SW.
  event.waitUntil(
    caches
      .open(FONT_CACHE)
      .then((cache) => cache.addAll(FONT_URLS))
      .catch(() => undefined)
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k.startsWith('dctl-fonts-') && k !== FONT_CACHE).map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/fonts/')) return;
  event.respondWith(
    caches.open(FONT_CACHE).then(async (cache) => {
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    })
  );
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
