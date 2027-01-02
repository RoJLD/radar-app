// Radar's service worker: the app shell from its cache, so the app opens offline; the API is never cached here
// (web/api.js keeps the last feed). Raise VERSION with any change of the shell's files.
const VERSION = 'radar-shell-v56';
const SHARED = 'radar-shared'; // the photos another app shares, until the page takes them (web/quick.js)
const SHELL = [
  '/',
  '/index.html',
  '/styles.css',
  '/ui/look.js',
  '/look.css',
  '/look.json',
  '/fonts/figtree-400.woff2',
  '/fonts/figtree-600.woff2',
  '/fonts/figtree-800.woff2',
  '/app.js',
  '/api.js',
  '/logic.js',
  '/algo.js',
  '/recipes.js',
  '/links.js',
  '/stories.js',
  '/signals.js',
  '/words.js',
  '/audio.js',
  '/videos.js',
  '/start.js',
  '/actions.js',
  '/creations.js',
  '/quick.js',
  '/year.js',
  '/proposals.js',
  '/photo.js',
  '/heic.js',
  '/heic-worker.js',
  '/recall.js',
  '/trials.js',
  '/passkey.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/devkit/devkit.js',
  '/kit/push.js',
  '/kit/account.js',
  '/kit/panel.js',
  '/kit/passkey.js',
  '/kit/opening.js',
  '/kit/update.js',
  '/door.js',
  '/services.js',
];
// The server is asked each time, never the browser's own cache: that one can hold a file from before an update. An
// unchanged file costs a 304.
const FRESH = { cache: 'no-cache' };

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((url) => new Request(url, FRESH)))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== SHARED).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** What another app shares to Radar: a link to keep goes to « Gardés », words or a photo to « Publier ». Nothing is sent from here. */
async function received(request) {
  const form = await request.formData();
  const to = new URLSearchParams();
  for (const k of ['title', 'text', 'url']) if (form.get(k)) to.set(k, form.get(k));
  const photos = form.getAll('photos').filter((f) => typeof f !== 'string' && f.size);
  if (photos.length) {
    await caches.delete(SHARED); // those of a share nobody took
    const kept = await caches.open(SHARED);
    for (const [i, photo] of photos.entries()) await kept.put(`/shared/photo-${i}`, new Response(photo, { headers: { 'Content-Type': photo.type } }));
    to.set('photo', '1');
  }
  if (photos.length || !/https?:\/\//i.test([...to.values()].join(' '))) to.set('v', 'publier');
  return Response.redirect(`/?${to}`, 303);
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === 'POST' && url.origin === self.location.origin && url.pathname === '/partage') {
    event.respondWith(received(event.request).catch(() => Response.redirect('/?v=publier&ecrire=1', 303)));
    return;
  }
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || /^\/(api|auth)\//.test(url.pathname)) return;
  // The shell: the network first (a fresh page when online), the cache when offline; a navigation falls back to /.
  // (a request for part of a file goes as it is: made again, it would lose its range)
  event.respondWith(
    fetch(event.request, event.request.headers.has('range') ? undefined : FRESH)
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
