const CACHE_NAME = 'dhyey-clinic-v3';

const CORE_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/logo.png',
  '/icons/icon-192.png?v=2',
  '/icons/icon-512.png?v=2',
  '/icons/icon-maskable-192.png?v=2',
  '/icons/icon-maskable-512.png?v=2',
  '/icons/apple-touch-icon.png?v=2',
];

// Extract Vite-built JS/CSS asset URLs from index.html so the full UI loads offline on first launch
const extractHtmlAssetUrls = (html) => {
  const urls = new Set();
  const attrRegex = /(?:src|href)=["']([^"']+)["']/gi;
  let match;
  while ((match = attrRegex.exec(html)) !== null) {
    const raw = match[1];
    if (!raw || raw.startsWith('http') || raw.startsWith('data:') || raw.startsWith('#')) continue;
    urls.add(raw.startsWith('/') ? raw : `/${raw}`);
  }
  return Array.from(urls);
};

const precacheAppShell = async () => {
  const cache = await caches.open(CACHE_NAME);

  // 1. Always fetch and cache the root HTML shell as both '/' and '/index.html'
  let htmlText = '';
  try {
    const res = await fetch('/index.html', { cache: 'no-cache' });
    if (res && res.ok) {
      htmlText = await res.clone().text();
      await cache.put('/index.html', res.clone());
      await cache.put('/', res);
    }
  } catch {
    // Fallback to '/' if '/index.html' fetch fails
    try {
      const rootRes = await fetch('/', { cache: 'no-cache' });
      if (rootRes && rootRes.ok) {
        htmlText = await rootRes.clone().text();
        await cache.put('/', rootRes.clone());
        await cache.put('/index.html', rootRes);
      }
    } catch {
      // Ignore during offline install
    }
  }

  // 2. Cache core icons/manifest plus every JS/CSS bundle referenced in index.html
  const assetUrls = new Set([...CORE_ASSETS, ...(htmlText ? extractHtmlAssetUrls(htmlText) : [])]);
  await Promise.allSettled(
    Array.from(assetUrls).map(async (url) => {
      if (url === '/' || url === '/index.html') return;
      try {
        const res = await fetch(url, { cache: 'no-cache' });
        if (res && res.ok) {
          await cache.put(url, res);
        }
      } catch {
        // Continue caching remaining assets even if one optional icon fails
      }
    })
  );
};

// Install: Cache full app shell + Vite JS/CSS bundles and activate immediately
self.addEventListener('install', (event) => {
  event.waitUntil(
    precacheAppShell()
      .then(() => self.skipWaiting())
      .catch((err) => {
        console.warn('[PWA SW] Precache failed:', err);
      })
  );
});

// Activate: Clean up older cache versions and claim all open windows/tabs
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.map((name) => {
            if (name !== CACHE_NAME) {
              return caches.delete(name);
            }
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

const getCachedAppShell = async () => {
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match('/index.html')) || (await cache.match('/')) || (await caches.match('/index.html'));
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (request.method !== 'GET') return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;

  // A. API Calls: Network-First with structured offline JSON
  if (url.pathname.startsWith('/api')) {
    event.respondWith(
      fetch(request).catch(() =>
        new Response(
          JSON.stringify({
            success: false,
            offline: true,
            message: 'You are currently working offline. Reconnect to sync medical records.',
          }),
          {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    return;
  }

  // B. HTML Navigation (/, /dashboard, /login): Network-First with awaited cached shell fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const networkResponse = await fetch(request);
          if (networkResponse && networkResponse.ok) {
            const cache = await caches.open(CACHE_NAME);
            cache.put('/index.html', networkResponse.clone()).catch(() => { });
            cache.put('/', networkResponse.clone()).catch(() => { });
          }
          return networkResponse;
        } catch {
          const cachedShell = await getCachedAppShell();
          if (cachedShell) return cachedShell;
          return new Response('Offline shell not cached yet. Connect once to initialize.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
      })()
    );
    return;
  }

  // C. Static Assets (JS bundles, CSS, icons, manifest): Cache-first with background refresh
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cachedResponse =
        (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));

      const networkFetch = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            cache.put(request, networkResponse.clone()).catch(() => { });
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || (await networkFetch) || Response.error();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data && event.data.type === 'WARM_CACHE') {
    event.waitUntil(precacheAppShell());
  }
});
