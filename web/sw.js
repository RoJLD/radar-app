// Radar's service worker: the app shell from its cache, so the app opens offline; the API is never cached here
// (web/api.js keeps the last feed). Raise VERSION with any change of the shell's files.
const VERSION = 'radar-shell-v18';
const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/api.js',
  '/logic.js',
  '/algo.js',
  '/recipes.js',
  '/passkey.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/devkit/devkit.js',
  '/kit/push.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  // The shell: the network first (a fresh page when online), the cache when offline; a navigation falls back to /.
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(event.request).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('/') : Response.error())),
      ),
  );
});

// A notification (Web Push): shown as the server wrote it; a tap opens its page, in Radar's window when there is one.
self.addEventListener('push', (event) => {
  let m = {};
  try {
    m = event.data.json();
  } catch {
    /* no data: the default title */
  }
  event.waitUntil(self.registration.showNotification(m.title || 'Radar', { body: m.body || '', tag: m.tag, icon: '/icons/icon-192.png', data: { url: m.url || '/' } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data.url, self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows[0];
      return open ? open.navigate(url.href).then((w) => (w || open).focus()) : clients.openWindow(url.href);
    }),
  );
});
