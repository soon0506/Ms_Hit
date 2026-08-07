const CACHE_NAME = 'battleship-v2.5-cache-v2';
const ASSETS_TO_CACHE = [
  'index.html',
  'manifest.json',
  'css/style.css',
  'css/animations.css',
  'js/config.js',
  'js/audio.js',
  'js/game.js',
  'js/ai/TacticalAI.js',
  'js/models/Ship.js',
  'js/models/Board.js',
  'js/network/PeerNet.js',
  'js/ui/Render.js',
  'js/ui/FX.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap',
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js'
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
      console.log('[SW] Pre-caching assets for iOS Safari...');
      return Promise.all(
        ASSETS_TO_CACHE.map((url) => {
          return fetch(url)
            .then((res) => {
              if (res.ok) {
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
            console.log('[SW] Clearing old cache:', key);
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

  // Handle navigation requests (opening the web app)
  if (event.request.mode === 'navigate') {
    event.respondWith(
      caches.match('index.html').then((cached) => {
        if (cached) {
          return cleanResponse(cached);
        }
        return fetch(event.request)
          .then((res) => cleanResponse(res))
          .catch(() => {
            return caches.match('index.html').then((res) => cleanResponse(res));
          });
      })
    );
    return;
  }

  // Handle static asset requests
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cleanResponse(cachedResponse);
      }
      return fetch(event.request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const cleaned = cleanResponse(networkResponse.clone());
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(event.request, cleaned);
            });
          }
          return cleanResponse(networkResponse);
        })
        .catch(() => {
          return caches.match(event.request).then((res) => cleanResponse(res));
        });
    })
  );
});
