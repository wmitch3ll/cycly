import maplibregl, { type MapGeoJSONFeature } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/app.css';

import { CONFIG } from './config';
import type { LngLat } from './domain/geo';
import { passesFilter, type Parking } from './domain/parking';
import { planRoute } from './services/brouter';
import { reverse } from './services/geocode';
import { fetchParkingAlong } from './services/overpass';
import { routeToGpx, downloadText } from './services/gpx';
import { get, set, subscribe, touch, selectedRoute } from './state';
import { addOverlays, setInfra, setRoutes, setEnds, setParking, setPoint, setVisible, INFRA_LAYERS, PARKING_LAYERS } from './map/overlays';
import { loadVisible, infraFeatures, onBusy } from './map/data';
import { initSheet, snapTo } from './ui/sheet';
import { initSearch } from './ui/search';
import { initPlan } from './ui/plan';
import { initParking, showParkingCard, showPointMenu, closeFloat } from './ui/parking';
import { initLayers } from './ui/layers';
import { initNav, startNav, onFix, replaceNavRoute } from './nav';
import { $, toast } from './ui/dom';

// ---------- theme ----------
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function resolveTheme() {
  const t = get().theme;
  const r = t === 'auto' ? (darkMq.matches ? 'dark' : 'light') : t;
  document.documentElement.dataset.theme = r;
  if (r !== get().resolvedTheme) set({ resolvedTheme: r });
}
darkMq.addEventListener('change', resolveTheme);
resolveTheme();

// ---------- map ----------
{
  const c = document.createElement('canvas');
  if (!(c.getContext('webgl2') || c.getContext('webgl'))) {
    throw new Error('This browser has WebGL turned off, which the map needs. Try another browser or turn on hardware acceleration.');
  }
}
const styleUrl = () => (get().resolvedTheme === 'dark' ? CONFIG.styleDark : CONFIG.styleLight);
const map = new maplibregl.Map({
  container: 'map',
  style: styleUrl(),
  center: CONFIG.defaultView.center,
  zoom: CONFIG.defaultView.zoom,
  attributionControl: false,
  maxPitch: 60,
  dragRotate: true,
  fadeDuration: 150,
});
map.addControl(new maplibregl.AttributionControl({
  compact: false,
  customAttribution: 'Routing <a href="https://brouter.de" target="_blank" rel="noopener">BRouter</a> · Search <a href="https://photon.komoot.io" target="_blank" rel="noopener">Photon</a>',
}), 'bottom-right');
if (import.meta.env.DEV || location.search.includes('debug')) (window as unknown as { cyclyMap: unknown }).cyclyMap = map;
map.addControl(new maplibregl.ScaleControl({ maxWidth: 90 }), 'bottom-left');

let triedFallback = false;
map.on('error', (e) => {
  console.warn('[cycly map]', e.error?.message);
  // A missing style (e.g. a dark style URL that moved) falls back to a known-good one
  if (!map.isStyleLoaded() && !triedFallback && /style|fetch|404/i.test(String(e.error?.message))) {
    triedFallback = true;
    map.setStyle(CONFIG.styleFallback);
  }
});

const center = (): LngLat => map.getCenter().toArray() as LngLat;

function pushAll() {
  const s = get();
  setInfra(map, infraFeatures());
  setRoutes(map, s.routes, s.selected);
  setEnds(map, routeStart(), s.to?.lngLat ?? null);
  pushParking();
  setPoint(map, 'cy-me', s.me?.ll ?? null, { acc: s.me?.acc ?? 0 });
}

map.on('style.load', () => {
  const s = get();
  addOverlays(map, s.resolvedTheme, { infra: s.showInfra, cyclosm: s.showCyclosm, parking: s.showParking });
  pushAll();
});

let moveTimer = 0;
map.on('moveend', () => {
  clearTimeout(moveTimer);
  moveTimer = window.setTimeout(() => loadVisible(map), 250);
});
map.on('load', () => loadVisible(map));
onBusy((n) => ($('busy').hidden = n === 0));

// ---------- map interactions ----------
map.on('click', 'cy-pk-icon', (e) => {
  const f = e.features?.[0] as MapGeoJSONFeature | undefined;
  const p = f && get().parking.get(f.properties.pid);
  if (p) showParkingCard(p, parkingOpts);
});
map.on('click', 'cy-pk-cluster', async (e) => {
  const f = e.features?.[0];
  if (!f) return;
  const src = map.getSource('cy-parking') as maplibregl.GeoJSONSource;
  const zoom = await src.getClusterExpansionZoom(f.properties.cluster_id);
  map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as LngLat, zoom });
});
map.on('click', 'cy-alts', (e) => {
  const idx = e.features?.[0]?.properties.idx;
  if (idx !== undefined) set({ selected: +idx });
});
for (const id of ['cy-pk-icon', 'cy-pk-cluster', 'cy-alts']) {
  map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
  map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
}
map.on('click', (e) => {
  const hits = map.queryRenderedFeatures(e.point, { layers: ['cy-pk-icon', 'cy-pk-cluster', 'cy-alts'].filter((l) => map.getLayer(l)) });
  if (!hits.length) closeFloat();
});

// Press-and-hold (touch) or right-click (mouse) to drop a pin
async function dropPin(ll: LngLat) {
  if (get().navigating) return;
  const label = await reverse(ll);
  showPointMenu(label,
    () => set({ to: { name: label, detail: '', lngLat: ll } }),
    () => set({ from: { name: label, detail: '', lngLat: ll } }));
}
map.on('contextmenu', (e) => dropPin(e.lngLat.toArray() as LngLat));
let pressTimer = 0;
map.on('touchstart', (e) => {
  if (e.originalEvent.touches.length !== 1) return;
  clearTimeout(pressTimer);
  pressTimer = window.setTimeout(() => {
    navigator.vibrate?.(15);
    dropPin(e.lngLat.toArray() as LngLat);
  }, 520);
});
for (const ev of ['touchend', 'touchcancel', 'touchmove', 'movestart'] as const) map.on(ev, () => clearTimeout(pressTimer));

// ---------- location (only on request; never leaves the device) ----------
let watchId: number | null = null;
let following = false;
const locateBtn = $('locateBtn');

function handleFix(pos: GeolocationPosition) {
  const ll: LngLat = [pos.coords.longitude, pos.coords.latitude];
  const heading = Number.isFinite(pos.coords.heading) && (pos.coords.speed ?? 0) > 1 ? pos.coords.heading : null;
  const first = !get().me;
  set({ me: { ll, acc: pos.coords.accuracy, heading } });
  if (get().navigating) onFix(ll, heading);
  else if (first || following) map.easeTo({ center: ll, zoom: Math.max(map.getZoom(), 15.5), duration: 700 });
}

function startWatch() {
  if (watchId !== null || !('geolocation' in navigator)) return;
  watchId = navigator.geolocation.watchPosition(handleFix, (err) => {
    if (err.code === err.PERMISSION_DENIED) toast('Location is off. You can still plan by searching or long-pressing the map.');
    stopWatch();
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 15000 });
}
function stopWatch() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  following = false;
  locateBtn.classList.remove('following');
}

function ensureLocation(): Promise<LngLat | null> {
  const me = get().me;
  if (me) return Promise.resolve(me.ll);
  if (!('geolocation' in navigator)) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => { set({ me: { ll: [pos.coords.longitude, pos.coords.latitude], acc: pos.coords.accuracy, heading: null } }); resolve(get().me!.ll); },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 30000 },
    );
  });
}

locateBtn.addEventListener('click', () => {
  startWatch();
  following = !following || !get().me;
  locateBtn.classList.toggle('following', following);
  const me = get().me;
  if (me) map.easeTo({ center: me.ll, zoom: Math.max(map.getZoom(), 15.5), duration: 600 });
});
map.on('dragstart', () => { following = false; locateBtn.classList.remove('following'); });

// ---------- routing ----------
let routeCtrl: AbortController | null = null;
let fallbackNoted = false;
const routeStart = (): LngLat | null => get().from?.lngLat ?? get().me?.ll ?? null;

function friendlyError(e: unknown): string {
  const m = String((e as Error)?.message || e);
  if (/not mapped|datafile|no track/i.test(m)) return 'One of those points is too far from a road or path. Try moving it closer to a street.';
  if (/Failed to fetch|NetworkError|load failed/i.test(m)) return 'Can’t reach the routing service. Check your connection and try again.';
  return 'Couldn’t find a bike route between these points.';
}

async function computeRoute() {
  const s = get();
  if (!s.to) return;
  routeCtrl?.abort();
  const ctrl = (routeCtrl = new AbortController());
  set({ routing: true, routeError: null, routes: [], selected: 0 });
  closeFloat();
  const from = s.from?.lngLat ?? (await ensureLocation());
  if (ctrl.signal.aborted) return;
  if (!from) {
    set({ routing: false, routeError: 'Where are you starting from? Turn on location or type a start point.' });
    ($('fromInput') as HTMLInputElement).focus();
    return;
  }
  setEnds(map, from, s.to.lngLat);
  try {
    const { routes, usedFallback } = await planRoute([from, s.to.lngLat], s.mode, ctrl.signal);
    if (ctrl.signal.aborted) return;
    set({ routes, selected: 0, routing: false });
    if (usedFallback && !fallbackNoted) { fallbackNoted = true; toast('Using BRouter’s standard bike profile right now'); }
    if (get().navigating) replaceNavRoute();
    else fitRoute();
    // Parking along the route and around the destination
    fetchParkingAlong(routes[0].coords, 120, ctrl.signal).then((list) => {
      const pm = get().parking;
      for (const p of list) pm.set(p.id, p);
      set({ routeParkingIds: new Set(list.map((p) => p.id)) });
      touch('parking');
    }).catch(() => {});
  } catch (e) {
    if ((e as Error).name === 'AbortError') return;
    set({ routing: false, routeError: friendlyError(e) });
  }
}

function fitRoute() {
  const r = selectedRoute();
  if (!r) return;
  const b = new maplibregl.LngLatBounds(r.coords[0], r.coords[0]);
  for (const c of r.coords) b.extend(c);
  const desktop = innerWidth >= 900;
  map.fitBounds(b, {
    padding: desktop ? { top: 60, bottom: 60, left: 460, right: 80 } : { top: 150, bottom: Math.round(innerHeight * 0.42), left: 36, right: 70 },
    maxZoom: 16.5, duration: 700,
  });
}

subscribe(['from', 'to', 'mode'], (s) => {
  if (s.to) computeRoute();
  else { routeCtrl?.abort(); set({ routes: [], routing: false, routeError: null, routeParkingIds: new Set() }); }
});
subscribe(['routes', 'selected'], (s) => setRoutes(map, s.routes, s.selected));
const dimParking = () => {
  const on = get().routes.length > 0;
  if (!map.getLayer('cy-pk-icon')) return;
  map.setPaintProperty('cy-pk-icon', 'icon-opacity', on ? ['case', ['==', ['get', 'near'], true], 1, 0.45] : 1);
  map.setPaintProperty('cy-pk-cluster', 'icon-opacity', on ? 0.45 : 1);
};
subscribe(['routes'], dimParking);
map.on('style.load', dimParking);
subscribe(['routes', 'from', 'to', 'me'], (s) => setEnds(map, s.routes.length || s.to ? routeStart() : null, s.to?.lngLat ?? null));
subscribe(['me'], (s) => setPoint(map, 'cy-me', s.me?.ll ?? null, { acc: s.me?.acc ?? 0 }));
subscribe(['resolvedTheme'], () => {
  map.setStyle(styleUrl(), { diff: false });
  const meta = document.querySelectorAll('meta[name="theme-color"]');
  meta.forEach((m) => m.setAttribute('content', get().resolvedTheme === 'dark' ? '#14171c' : '#ffffff'));
});
subscribe(['theme'], resolveTheme);
subscribe(['showInfra'], (s) => setVisible(map, INFRA_LAYERS, s.showInfra));
subscribe(['showParking'], (s) => setVisible(map, PARKING_LAYERS, s.showParking));
subscribe(['showCyclosm'], (s) => setVisible(map, ['cy-cyclosm'], s.showCyclosm));

let pkFrame = 0;
function pushParking() {
  const s = get();
  setParking(map, [...s.parking.values()].filter((p) => passesFilter(p, s.filter)), s.routeParkingIds);
}
subscribe(['parking', 'filter', 'routeParkingIds'], () => {
  cancelAnimationFrame(pkFrame);
  pkFrame = requestAnimationFrame(pushParking);
});

// ---------- UI ----------
const parkingOpts = {
  center,
  focus: (p: Parking) => map.easeTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 17), duration: 600 }),
  routeTo: (ll: LngLat, name: string) => set({ to: { name, detail: '', lngLat: ll }, panel: 'plan' }),
};

initSheet();
initLayers();
initSearch({
  near: center,
  pick: (field, place) => {
    if (field === 'to' && !place) {
      ensureLocation().then((ll) => ll ? set({ to: { name: 'My location', detail: '', lngLat: ll } }) : toast('Location is unavailable'));
      return;
    }
    set({ [field]: place } as Partial<ReturnType<typeof get>>);
  },
  swap: async () => {
    const s = get();
    if (!s.to) return;
    const fromPlace = s.from ?? (await ensureLocation().then((ll) => (ll ? { name: 'My location', detail: '', lngLat: ll } : null)));
    if (!fromPlace) return toast('Set a start point to reverse the route');
    set({ from: s.to, to: fromPlace });
  },
  clear: () => { set({ to: null, from: null }); closeFloat(); snapTo('peek'); },
});
initPlan({
  center,
  start: () => { startWatch(); startNav(); },
  gpx: () => {
    const r = selectedRoute();
    const s = get();
    if (!r) return;
    const name = `Cycly: ${s.from?.name ?? 'My location'} to ${s.to?.name ?? 'destination'}`;
    downloadText(routeToGpx(r, name), `cycly-${new Date().toISOString().slice(0, 10)}.gpx`);
  },
  openParking: () => { set({ panel: 'parking' }); snapTo('half'); },
  retry: computeRoute,
  scrub: (ll) => setPoint(map, 'cy-scrub', ll),
});
initParking(parkingOpts);
initNav({ map, reroute: (ll) => set({ from: { name: 'Current position', detail: '', lngLat: ll } }), stopWatch: () => { if (!following) stopWatch(); } });

// Offline shell + tile cache (production builds only)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
