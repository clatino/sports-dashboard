const CACHE_NAME = 'sports-dashboard-v2';
const API_CACHE_NAME = 'sports-dashboard-api-v2';
const API_CACHE_MAX_AGE = 10 * 60 * 1000; // 10 minutes max for cached API responses

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

// Install: cache static assets
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

// Activate: clean old caches
self.addEventListener('activate', event => {
  const validCaches = new Set([CACHE_NAME, API_CACHE_NAME]);
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => !validCaches.has(k)).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Fetch strategy:
// - Static assets: cache-first
// - API calls: network-first with time-limited cache fallback
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);

  // Only handle same-origin requests
  if (url.origin !== self.location.origin) return;

  // API requests: network-first with expiring cache
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(event.request)
        .then(response => {
          // Cache successful API responses with a timestamp header
          if (response.ok) {
            const clone = response.clone();
            caches.open(API_CACHE_NAME).then(cache => {
              // Store with custom header for expiry tracking
              const headers = new Headers(clone.headers);
              headers.set('X-SW-Cached-At', Date.now().toString());
              const cachedResponse = new Response(clone.body, {
                status: clone.status,
                statusText: clone.statusText,
                headers
              });
              cache.put(event.request, cachedResponse);
            });
          }
          return response;
        })
        .catch(async () => {
          // Offline: serve from cache only if not expired
          const cached = await caches.match(event.request, { cacheName: API_CACHE_NAME });
          if (cached) {
            const cachedAt = parseInt(cached.headers.get('X-SW-Cached-At') || '0');
            if (Date.now() - cachedAt < API_CACHE_MAX_AGE) {
              return cached;
            }
            // Expired: delete and return nothing
            const cache = await caches.open(API_CACHE_NAME);
            await cache.delete(event.request);
          }
          return new Response(JSON.stringify({ error: 'Offline and no cached data available' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' }
          });
        })
    );
    return;
  }

  // Static assets: cache-first
  event.respondWith(
    caches.match(event.request).then(cached => {
      return cached || fetch(event.request).then(response => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, clone));
        }
        return response;
      });
    })
  );
});
