// Cycly service worker — app shell offline + "recently viewed area" offline.
// Nothing here phones home; caches live only on the device.
const SHELL = 'cycly-shell-v2';
const TILES = 'cycly-tiles-v1';
const DATA = 'cycly-data-v1';
const MAX_TILES = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['./', './index.html', './manifest.webmanifest', './icon.svg'])));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, TILES, DATA].includes(k)).map((k) => caches.delete(k)))));
  self.clients.claim();
});

const isTile = (u) => /tiles\.openfreemap\.org|tile-cyclosm\.openstreetmap\.fr|\.pmtiles|\/tiles\//.test(u.href);
const isOverpass = (u) => /\/api\/interpreter/.test(u.pathname) || u.pathname.startsWith('/overpass');

async function trim(cacheName, max) {
  const c = await caches.open(cacheName);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    // App shell & assets: network-first, cache when offline
    e.respondWith(caches.open(SHELL).then(async (c) => {
      const hit = await c.match(req, { ignoreSearch: url.pathname.endsWith('/') });
      // Network-first so a new deploy is never hidden behind an old copy; cache is the offline fallback
      return fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit || c.match(new URL('index.html', self.registration.scope).href));
    }));
    return;
  }
  if (isTile(url)) {
    // Tiles & styles: stale-while-revalidate, bounded
    e.respondWith(caches.open(TILES).then(async (c) => {
      const hit = await c.match(req);
      const net = fetch(req).then((res) => { if (res.ok) { c.put(req, res.clone()); trim(TILES, MAX_TILES); } return res; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (isOverpass(url)) {
    // Bike network & parking: network-first, cached copy when offline
    e.respondWith(fetch(req).then((res) => {
      if (res.ok) caches.open(DATA).then((c) => { c.put(req, res.clone()); trim(DATA, 600); });
      return res;
    }).catch(() => caches.match(req)));
  }
  // Routing & search always go to the network (nothing about your trips is stored)
});
