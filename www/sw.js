importScripts('/sync/background-sync.js');

const CACHE_NAME = 'mis-pro-v5';
const ASSETS = [
  '/', '/index.html', '/manifest.json', '/favicon.svg',
  '/ui/app.js', '/ui/theme.css', '/ui/print.css',
  '/legal/about.html', '/legal/privacy-policy.html', '/legal/terms-of-service.html', '/legal/contact.html',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/512x512.png', '/icons/icon.ico',
  './vendor/jspdf.umd.min.js',
  './vendor/jspdf.plugin.autotable.min.js',
  './vendor/qrcode.min.js',
  './vendor/chart.umd.min.js',
  'https://fonts.googleapis.com/css2?family=DM+Sans'
];

// Install: pre-cache all app assets
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

// Activate
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Fetch
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(cached => {
      if (cached) return cached;
      return fetch(e.request).then(response => {
        if (!response || response.status !== 200) return response;
        const clone = response.clone();
        caches.open(CACHE_NAME).then(c => c.put(e.request, clone));
        return response;
      }).catch(() => caches.match('/index.html'));
    })
  );
});

// Background sync
self.addEventListener('sync', e => {
  if (e.tag === 'firebase-sync') {
    e.waitUntil(self.syncPendingData ? self.syncPendingData() : Promise.resolve());
  }
});
