const CACHE_NAME = 'battleship-v3.0-cache-v7';
const ASSETS_TO_CACHE = [
  'index.html',
  'manifest.json',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'css/style.css',
  'css/animations.css',
  'js/vendor/peerjs.min.js',
  'js/vendor/jsQR.min.js',
  'js/config.js',
  'js/audio.js',
  'js/game.js',
  'js/ai/TacticalAI.js',
  'js/models/Ship.js',
  'js/models/Board.js',
  'js/network/PeerNet.js',
  'js/ui/QRCode.js',
  'js/ui/QRScanner.js',
  'js/ui/Render.js',
  'js/ui/FX.js',
  'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css'
];

// Helper: Ensure Response object has NO redirection flag (critical fix for iOS Safari WebKit)
function cleanResponse(response) {
  if (!response) return response;
  // iOS Safari throws "Response served by service worker has redirections" if response.redirected is true
  if (response.redirected || (response.status >= 300 && response.status < 400)) {
    const cleanHeaders = new Headers(response.headers);
    cleanHeaders.delete('Location');
    return new Response(response.body, {
      status: 200,
      statusText: 'OK',
      headers: cleanHeaders
    });
  }
  return response;
}

// 1. Install Event
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.all(
        ASSETS_TO_CACHE.map((url) => {
          const isLocal = !url.startsWith('http');
          const req = isLocal ? new Request(url, { cache: 'reload' }) : url;
          return fetch(req)
            .then((res) => {
              if (res && res.ok) {
                return cache.put(url, cleanResponse(res));
              }
            })
            .catch((err) => console.warn('[SW] Cache fetch failed for:', url, err));
        })
      );
    }).then(() => self.skipWaiting())
  );
});

// 2. Activate Event
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 3. Fetch Event
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);
  // Ignore non-HTTP(S) schemes and PeerJS signaling servers
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.hostname.includes('peerjs.com')) return;

  const isSameOrigin = url.origin === self.location.origin;

  // Handle navigation requests: Network-First so Vercel deploys appear immediately, with offline fallback
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.ok) {
            const copy = cleanResponse(res.clone());
            caches.open(CACHE_NAME).then((cache) => cache.put('index.html', copy));
            return cleanResponse(res);
          }
          return caches.match('index.html').then((cached) => cleanResponse(cached) || cleanResponse(res));
        })
        .catch(() => caches.match('index.html').then((cached) => cleanResponse(cached)))
    );
    return;
  }

  // Same-origin static assets (CSS/JS/manifest): Network-First with Cache fallback for instant updates + offline PWA
  if (isSameOrigin) {
    event.respondWith(
      fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const cleaned = cleanResponse(networkResponse.clone());
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, cleaned));
          }
          return cleanResponse(networkResponse);
        })
        .catch(() => caches.match(event.request).then((res) => cleanResponse(res)))
    );
    return;
  }

  // Cross-origin CDN assets (fonts, PeerJS script): Cache-First with Network fallback
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cleanResponse(cachedResponse);
      }
      return fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const cleaned = cleanResponse(networkResponse.clone());
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, cleaned));
          }
          return cleanResponse(networkResponse);
        })
        .catch(() => caches.match(event.request).then((res) => cleanResponse(res)));
    })
  );
});
