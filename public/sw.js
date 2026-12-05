// StateSync Web Service Worker — caches the app shell so the app boots and works completely offline.
const CACHE = 'statesync-v4';
const SHELL = [
  '/',
  '/app',
  '/index.html',
  '/landing',
  '/landing.html',
  '/landing.css',
  '/landing.js',
  '/styles.css',
  '/icon.svg',
  '/manifest.webmanifest',
  '/js/app.js',
  '/js/charts.js',
  '/js/expr.js',
  '/js/model.js',
  '/js/morph.js',
  '/js/persist.js',
  '/js/store.js',
  '/js/sync.js',
  '/js/util.js',
  '/js/views.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Network-first with cache fallback so updates arrive immediately when online, and offline boot always works
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((hit) => hit || caches.match('/index.html')))
  );
});

