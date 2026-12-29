/* Aung Pyae Sone — portfolio service worker.
   Network-first navigations, stale-while-revalidate assets, offline shell. */

const VERSION = 'aps-portfolio-v9';
const PRECACHE = VERSION + '-precache';
const RUNTIME = VERSION + '-runtime';

const CORE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/og-cover.png',
  './assets/profile-banner.svg',
  './assets/section-divider.svg',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/projects/alumni-network.svg',
  './assets/projects/burmese-programming.svg',
  './assets/projects/daylight-weather.svg',
  './assets/projects/demo-typescript.svg',
  './assets/projects/fonts-convertor.svg',
  './assets/projects/myanmar-converter.svg',
  './assets/projects/myanmar-font.svg',
  './assets/projects/myanmar-phone-number.svg',
  './assets/projects/myanmar-typing.svg',
  './assets/projects/myanmar-unicode-fonts.svg',
  './assets/projects/nwe-nyein.svg',
  './assets/projects/system-properties.svg',
  './assets/projects/the-hostel-game.svg',
  './assets/projects/titanedu-game.svg',
  './assets/projects/yangon-ybs-guide.svg',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(PRECACHE)
      .then((cache) => cache.addAll(CORE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !key.startsWith(VERSION))
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

const cacheIfOk = (request, response) => {
  if (!response || !response.ok) return response;
  const copy = response.clone();
  caches.open(RUNTIME).then((cache) => cache.put(request, copy)).catch(() => {});
  return response;
};

const navigationFallback = async () => {
  const cache = await caches.open(PRECACHE);
  return (
    (await cache.match('./index.html')) ||
    (await cache.match('./')) ||
    (await caches.match('./index.html'))
  );
};

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // The admin console must always hit the network.
  if (url.pathname.includes('/aps-admin/')) return;

  // Never cache the service worker itself or range requests.
  if (url.pathname.endsWith('/sw.js') || request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => cacheIfOk(request, response))
        .catch(async () => (await navigationFallback()) || Response.error())
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => cacheIfOk(request, response))
        .catch(() => cached);
      return cached || network;
    })
  );
});
