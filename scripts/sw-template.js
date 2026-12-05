const BUILD_ID = '__BUILD_ID__';
const PRECACHE_URLS = __PRECACHE_URLS__;
const CACHE_PREFIX = 'table-war-xr-';
const CACHE_NAME = `table-war-xr-${BUILD_ID}`;
const NAVIGATION_TIMEOUT_MS = 3000;

function getScopeUrl() {
  return self.registration?.scope ?? new URL('./', self.location.href).href;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const scope = getScopeUrl();
      const cache = await caches.open(CACHE_NAME);
      const requests = PRECACHE_URLS.map(
        (entry) => new Request(new URL(entry, scope).href, { cache: 'reload' }),
      );
      await cache.addAll(requests);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

async function handleNavigation(request, scope) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NAVIGATION_TIMEOUT_MS);
  try {
    const response = await fetch(request, { signal: controller.signal });
    if (response && response.status < 500) {
      return response;
    }
  } catch {
    // Offline or network timeout; fall back to the precached shell for this build.
  } finally {
    clearTimeout(timer);
  }

  try {
    const cache = await caches.open(CACHE_NAME);
    const cached =
      (await cache.match(new URL('./index.html', scope).href)) ??
      (await cache.match(new URL('./', scope).href)) ??
      (await cache.match(request, { ignoreSearch: true }));
    return cached ?? Response.error();
  } catch {
    return Response.error();
  }
}

async function handleAsset(request) {
  try {
    const cache = await caches.open(CACHE_NAME);
    const cached =
      (await cache.match(request)) ?? (await cache.match(request, { ignoreSearch: true }));
    if (cached) {
      return cached;
    }
    return await fetch(request);
  } catch {
    return Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const scope = getScopeUrl();
  const scopeUrl = new URL(scope);
  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== scopeUrl.origin) return;
  if (!requestUrl.href.startsWith(scopeUrl.href)) return;

  const relativePath = requestUrl.href.slice(scopeUrl.href.length).split(/[?#]/)[0] ?? '';
  if (relativePath === 'version.json' || relativePath === 'sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request, scope));
    return;
  }

  event.respondWith(handleAsset(request));
});
