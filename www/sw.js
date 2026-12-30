importScripts('/core/service-worker-cache-policy.js', '/sync/background-sync.js');

const CACHE_NAME = 'mis-pro-v7';
const ASSETS = [
  '/', '/index.html', '/manifest.json', '/favicon.svg',
  '/assets/logo.png',
  '/ui/app.js', '/ui/theme.css', '/ui/print.css',
  '/legal/about.html', '/legal/privacy-policy.html', '/legal/terms-of-service.html', '/legal/contact.html',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/512x512.png', '/icons/icon.ico',
  './vendor/jspdf.umd.min.js',
  './vendor/jspdf.plugin.autotable.min.js',
  './vendor/qrcode.min.js',
  './vendor/chart.umd.min.js',
  'https://fonts.googleapis.com/css2?family=DM+Sans'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (!self.SchoolMisCachePolicy.shouldCacheRequest(request, self.location.origin)) {
    // API and authenticated requests always go to the network. They are never
    // cached and never receive the application shell as an offline fallback.
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;

    try {
      const response = await fetch(request);
      if (response && response.status === 200 && response.type !== 'opaque') {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      if (request.mode === 'navigate') {
        return (await caches.match('/index.html')) ||
          new Response('The application is unavailable offline.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
      }
      return new Response('This application asset is unavailable offline.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  })());
});

self.addEventListener('sync', event => {
  if (event.tag === 'firebase-sync') {
    event.waitUntil(self.syncPendingData ? self.syncPendingData() : Promise.resolve());
  }
});
