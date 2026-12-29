/* Drift service worker.
 *
 * Every URL is built from the worker's own scope, so it works under any base
 * path (for example /drift/ on GitHub Pages) without a build step.
 *
 * Offline strategy:
 *  - On install, fetch the app shell and every script/style it references.
 *  - HTML, JSON and the web manifest: network first, cache as fallback.
 *  - Everything else (hashed JS/CSS, icons, audio): cache first, fill from network.
 *
 * VERSION is stamped with a hash of the build output by vite.config.ts, so
 * each deploy gets a fresh cache and the old one is deleted on activate.
 */
const VERSION = 'drift-__BUILD__';
const SCOPE = self.registration.scope; // always ends with "/"

const SHELL = ['', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'samples/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(VERSION);
      await Promise.all(SHELL.map((p) => cache.add(SCOPE + p).catch(() => {})));

      // Pick up the hashed assets that index.html points at.
      try {
        const res = await fetch(SCOPE, { cache: 'no-cache' });
        const html = await res.text();
        const urls = new Set();
        for (const m of html.matchAll(/(?:src|href)="([^"#?]+\.(?:js|css|png|svg|webmanifest))"/g)) {
          const u = new URL(m[1], SCOPE);
          if (u.origin === self.location.origin && u.href.startsWith(SCOPE)) urls.add(u.href);
        }
        await Promise.all([...urls].map((u) => cache.add(u).catch(() => {})));
      } catch (e) {
        /* offline during install: runtime caching will fill in later */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.href.startsWith(SCOPE)) return;

  const networkFirst =
    req.mode === 'navigate' || url.pathname.endsWith('.json') || url.pathname.endsWith('.webmanifest');

  event.respondWith(networkFirst ? fromNetwork(req) : fromCache(req));
});

async function fromNetwork(req) {
  const cache = await caches.open(VERSION);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req.mode === 'navigate' ? SCOPE : req, res.clone());
    return res;
  } catch (e) {
    const hit = (await cache.match(req)) || (await cache.match(SCOPE));
    if (hit) return hit;
    throw e;
  }
}

async function fromCache(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok && res.status === 200) cache.put(req, res.clone());
  return res;
}
