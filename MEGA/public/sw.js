/**
 * Lightweight PWA Service Worker for Bolão Mega-Sena.
 * Caches core app shell, icons, visuals, and public games for instant/offline viewing
 * while keeping Firebase Auth/Firestore and API calls always live from network.
 */
const CACHE_NAME = 'bolao-mega-v4';
const PRECACHE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/css/styles.css',
  '/css/print.css',
  '/img/faixa-bolao-claro.jpg',
  '/img/resultado-espera-claro.jpg',
  '/img/emblema-bolao.jpg',
  '/data/jogos-publicos.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Bypass cross-origin Firebase / Google APIs, local backend /api/*, and Firebase Auth helpers
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/__/auth/') ||
    url.pathname.startsWith('/__/firebase/')
  ) {
    return;
  }

  // Network-first for HTML navigation, JS, CSS, and JSON data so fixes arrive immediately
  if (
    request.mode === 'navigate' ||
    url.pathname.endsWith('.json') ||
    url.pathname.startsWith('/js/') ||
    url.pathname.startsWith('/css/')
  ) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches
            .match(request)
            .then((hit) => hit || (request.mode === 'navigate' ? caches.match('/index.html') : undefined))
        )
    );
    return;
  }

  // Stale-while-revalidate for images and icons
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || networkFetch;
    })
  );
});
