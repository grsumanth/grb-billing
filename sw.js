/**
 * GRB Pooja Items & Billing — Progressive Web App Service Worker
 * Cache Strategy:
 * - HTML: Network-first with offline cache fallback
 * - Static Assets (JS, CSS, Images, Icons, Fonts): Cache-first with network fallback (Stale-While-Revalidate)
 * - Authenticated API (/api/*, /api/v1/*): Strictly NETWORK-ONLY (Never caches sensitive business/financial data)
 */

const CACHE_NAME = 'grb-static-v2';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './dashboard.html',
  './config.js',
  './offlineQueue.js',
  './manifest.json',
  './logo.jpg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

// Install: Cache essential app shell assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS);
    }).then(() => {
      return self.skipWaiting();
    })
  );
});

// Activate: Prune outdated cache versions and claim clients
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((name) => {
          if (name !== CACHE_NAME && name.startsWith('grb-static-')) {
            console.log('[SW] Deleting old cache version:', name);
            return caches.delete(name);
          }
        })
      );
    }).then(() => {
      return self.clients.claim();
    })
  );
});

// Fetch: Strategy dispatch based on resource type
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // 1. DYNAMIC API & HEALTH CALLS: Strictly NETWORK-ONLY
  // Never store private financial transactions, customer debt, or auth tokens in public Cache API
  if (url.pathname.startsWith('/api') || url.pathname.includes('/api/')) {
    event.respondWith(
      fetch(request).catch((err) => {
        // Return structured JSON error for network failure rather than failing silently
        return new Response(
          JSON.stringify({
            success: false,
            error: 'Network connection unavailable. Request could not reach server.',
            code: 'OFFLINE_NETWORK_ERROR',
            offline: true
          }),
          {
            status: 503,
            headers: { 'Content-Type': 'application/json' }
          }
        );
      })
    );
    return;
  }

  // 2. HTML NAVIGATION: Network-First with Cache Fallback
  if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseClone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, responseClone);
            });
          }
          return networkResponse;
        })
        .catch(async () => {
          const cachedResponse = await caches.match(request);
          if (cachedResponse) return cachedResponse;
          
          // Fallback to dashboard.html or index.html if navigating root
          if (url.pathname.endsWith('dashboard.html')) {
            return caches.match('./dashboard.html');
          }
          return caches.match('./index.html');
        })
    );
    return;
  }

  // 3. STATIC ASSETS (JS, CSS, Images, Icons, Fonts): Stale-While-Revalidate / Cache-First
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(request, responseClone);
          });
        }
        return networkResponse;
      }).catch(() => {
        // Quietly handle offline fetch failure for static assets
      });

      return cachedResponse || fetchPromise;
    })
  );
});

// Listen for client skip-waiting messages during app update
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
