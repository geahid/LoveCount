/* LoveHub service worker — caches the app shell so it opens instantly and
   works offline. When online the freshest files are always served first
   (network-first), so the app can never get stuck on a stale mix. */
const CACHE = 'lovehub-v28';
const SHELL = ['./', './index.html', './styles.css', './boot-guard.js', './app.js', './manifest.webmanifest', './icon-192.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // never cache API / live streams / uploaded media
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/media/')) return;
  // never intercept cross-origin requests (Supabase REST/Storage are always live)
  if (url.origin !== location.origin) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    }).catch(() =>
      caches.match(req).then(cached => cached || caches.match('./index.html'))
    )
  );
});

/* ── Web Push: partner activity arrives even when LoveHub is closed ── */
self.addEventListener('push', e => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; }
  catch { data = { title: 'LoveHub 💗', body: e.data ? e.data.text() : 'New activity 💌' }; }
  const title = data.title || 'LoveHub 💗';
  const options = {
    body: data.body || data.text || 'New activity 💌',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: data.tag || 'lovehub',
    renotify: true,
    timestamp: Date.now(),
    data: { url: data.url || './#chat' }
  };
  e.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './#chat', self.registration.scope).href;
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if ('focus' in client) {
          if ('navigate' in client) {
            return client.navigate(target).then(c => (c && c.focus ? c.focus() : c)).catch(() => client.focus());
          }
          return client.focus();
        }
      }
      return clients.openWindow(target);
    })
  );
});

self.addEventListener('pushsubscriptionchange', e => {
  // The browser rotated the subscription: let an open page re-subscribe/fix
  // its DB row on next load (the endpoint change is handled by subscribePush).
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      list.forEach(c => { try { c.postMessage({ type: 'pushsubscriptionchange' }); } catch {} });
    })
  );
});
