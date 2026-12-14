// Offline support. App files are served from the cache straight away and refreshed in the
// background, so a new version shows up on the next launch. Bump CACHE when files are added.

const CACHE = 'mvtm-v4';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'js/app.js',
  'js/db.js',
  'js/backup.js',
  'js/ui.js',
  'js/house.js',
  'js/plan/geometry.js',
  'js/plan/editor.js',
  'js/view3d/house3d.js',
  'js/view3d/viewer.js',
  'vendor/three/three.module.js',
  'vendor/three/three.core.js',
  'vendor/three/OrbitControls.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  // Only our own files. Weather requests (Open-Meteo) go straight to the network.
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req, { ignoreSearch: true })
      || (req.mode === 'navigate' ? await cache.match('index.html') : undefined);
    const fresh = fetch(req).then((res) => {
      if (res.ok) cache.put(req, res.clone());
      return res;
    }).catch(() => undefined);
    if (cached) {
      event.waitUntil(fresh);
      return cached;
    }
    return (await fresh) || new Response('Offline', { status: 503, statusText: 'Offline' });
  })());
});
