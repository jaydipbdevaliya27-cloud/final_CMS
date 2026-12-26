const CACHE_NAME = 'medicure-v20';

const CORE_ASSETS = [
  '/',
  '/index.html',
  '/login',
  '/dashboard',
  '/manifest.json',
  '/icons/logo.png?v=6',
  '/icons/icon-192.png?v=6',
  '/icons/icon-512.png?v=6',
  '/icons/icon-maskable-192.png?v=6',
  '/icons/icon-maskable-512.png?v=6',
  '/icons/apple-touch-icon.png?v=6',
];

// Extract Vite-built JS/CSS asset URLs from index.html so the full UI loads offline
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

const fetchWithTimeout = async (request, timeoutMs = 2500) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
};

const cacheUrlsSafely = async (cache, urls) => {
  await Promise.allSettled(
    urls.map(async (rawUrl) => {
      try {
        const parsed = new URL(rawUrl, self.location.origin);
        if (parsed.origin !== self.location.origin) return;
        if (parsed.pathname.startsWith('/api')) return;
        const res = await fetch(parsed.href, { cache: 'no-cache' });
        if (res && res.ok) {
          await cache.put(parsed.href, res);
        }
      } catch {
        // Ignore individual asset failures
      }
    })
  );
};

const syncHtmlReferencedAssets = async (cache, responseClone) => {
  try {
    const html = await responseClone.text();
    const urls = extractHtmlAssetUrls(html);
    if (urls.length > 0) {
      await cacheUrlsSafely(cache, urls);
    }
  } catch {
    // Ignore HTML parse errors
  }
};

const precacheAppShell = async (extraUrls = []) => {
  const cache = await caches.open(CACHE_NAME);

  let htmlText = '';
  for (const shellPath of ['/index.html', '/']) {
    try {
      const res = await fetch(shellPath, { cache: 'no-cache' });
      if (res && res.ok) {
        htmlText = await res.clone().text();
        await cache.put('/index.html', res.clone());
        await cache.put('/', res.clone());
        await cache.put('/login', res.clone());
        await cache.put('/dashboard', res);
        break;
      }
    } catch {
      // Try next shell path
    }
  }

  const assetUrls = new Set([
    ...CORE_ASSETS.filter((u) => !['/index.html', '/', '/login', '/dashboard'].includes(u)),
    ...(htmlText ? extractHtmlAssetUrls(htmlText) : []),
    ...extraUrls,
  ]);
  await cacheUrlsSafely(cache, Array.from(assetUrls));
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

const getCachedAppShell = async (request = null) => {
  const cache = await caches.open(CACHE_NAME);
  if (request) {
    const exact = await cache.match(request, { ignoreSearch: true });
    if (exact) return exact;
  }
  return (
    (await cache.match('/index.html')) ||
    (await cache.match('/')) ||
    (await cache.match('/login')) ||
    (await cache.match('/dashboard'))
  );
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

  // B. HTML Navigation (/, /login, /dashboard, /?source=pwa):
  // When offline, serve cached shell immediately; online, keep HTML + its asset hashes synced
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        if (self.navigator && self.navigator.onLine === false) {
          const offlineShell = await getCachedAppShell(request);
          if (offlineShell) return offlineShell;
        }
        try {
          const networkResponse = await fetchWithTimeout(request, 6000);
          if (networkResponse && networkResponse.ok) {
            const cache = await caches.open(CACHE_NAME);
            cache.put('/index.html', networkResponse.clone()).catch(() => { });
            cache.put('/', networkResponse.clone()).catch(() => { });
            cache.put(request, networkResponse.clone()).catch(() => { });
            syncHtmlReferencedAssets(cache, networkResponse.clone()).catch(() => { });
            return networkResponse;
          }
          throw new Error(`Navigation returned ${networkResponse?.status}`);
        } catch {
          const cachedShell = await getCachedAppShell(request);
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
        (await cache.match(request)) ||
        (await cache.match(request, { ignoreSearch: true })) ||
        (await cache.match(url.pathname));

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
    const urls = Array.isArray(event.data.urls) ? event.data.urls : [];
    event.waitUntil(precacheAppShell(urls));
  }
});
