const scope = self.registration.scope;
const cachePrefix = `chalawan:${scope}:`;
const cacheName = `${cachePrefix}r31`;
const offlinePage = new URL('index.html', scope).href;
const assets = ['index.html', 'pwa.js?v=21', 'pos.js?v=31', 'accounting.js?v=28', 'cart-core.js?v=21', 'config.js?v=21', 'manifest.webmanifest', 'chalawan-logo.svg?v=25', 'icon-180.png',
  'icon-192.png', 'icon-512.png'].map(path => new URL(path, scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(assets.map(url => new Request(url, { cache: 'reload' })))
  ));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key.startsWith(cachePrefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;

  if (request.mode === 'navigate') {
    const path = new URL(request.url).pathname;
    if (path === new URL(scope).pathname || path === new URL(offlinePage).pathname) {
      event.respondWith(fetch(request).catch(async () => {
        const cache = await caches.open(cacheName);
        return await cache.match(offlinePage) || Response.error();
      }));
    }
    return;
  }

  if (assets.includes(request.url)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      return await cache.match(request) || fetch(request);
    })());
  }
});

