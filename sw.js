/* LoveHub's little service worker.
   It exists so Chrome will offer to install the page as an app, so the shell
   still opens when the signal drops, and so a moment or a note from the other
   phone can land on the lock screen. Anything that is not ours (the room, the
   fonts) goes straight to the network and is never cached here. */

const CACHE = 'lovehub-v18';
const SHELL = [
  './',
  'index.html',
  'story.html',
  'manifest.webmanifest',
  'icon-180.png',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'og.jpg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;   /* Supabase, Google Fonts */

  /* pages: always ask the network first — and never take an old copy out of
     the browser's own cache, so a deploy shows up on the very next open */
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request.url, { cache: 'no-store' })
        .then(response => {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
          return response;
        })
        .catch(() => caches.match(request).then(hit => hit || caches.match('index.html')))
    );
    return;
  }

  /* everything else we own: from the cache, and quietly refreshed */
  event.respondWith(
    caches.match(request).then(hit => {
      const network = fetch(request).then(response => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy)).catch(() => {});
        }
        return response;
      }).catch(() => hit);
      return hit || network;
    })
  );
});

/* ── a moment, a note or a heart, arriving from the other phone ── */
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }

  const title = data.title || 'LoveHub';

  /* a snap brings its picture: Android shows it big in the shade, iOS shows
     the text and the icon. either way the tap lands on the gallery. */
  const picture = typeof data.image === 'string' && /^https:\/\//.test(data.image) ? data.image : '';
  const options = {
    body: data.body || 'something waiting for you',
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: data.tag || 'lovehub',
    renotify: true,
    vibrate: [40, 60, 40],
    data: {
      url: (data.data && data.data.url) || data.url || './'
    }
  };
  if (picture) {
    options.image = picture;
    options.icon = picture;
  }

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './';

  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const win of windows) {
      if (win.url.indexOf(scope) === 0 && 'focus' in win) {
        try { return await win.focus(); } catch (e) { /* try the next one */ }
      }
    }
    if (self.clients.openWindow) return self.clients.openWindow(target);
    return undefined;
  })());
});
