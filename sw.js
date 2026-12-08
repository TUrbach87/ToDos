// Service Worker: macht die App offline nutzbar und öffnet sie beim Tippen auf eine Erinnerung.
// Bei jedem Update: CACHE-Nummer erhöhen und in index.html die ?v=… bei app.js und styles.css anpassen.
const CACHE = 'todos-v3';
const FILES = [
  './', './index.html', './styles.css?v=1.2', './app.js?v=1.2', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Erst Netz (immer beim Server nachfragen, damit Updates sofort ankommen), sonst Cache (offline)
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' })
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then(r => r || caches.match(req, { ignoreSearch: true })))
  );
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const id = e.notification.data && e.notification.data.id;
  const url = './index.html' + (id ? '?todo=' + encodeURIComponent(id) : '');
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if ('focus' in c) {
          c.postMessage({ type: 'open', id });
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
