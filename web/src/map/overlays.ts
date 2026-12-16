// Every Cycly layer on top of the basemap. Re-added after each style switch.
import type { Map as MLMap, GeoJSONSource, ExpressionSpecification } from 'maplibre-gl';
import { CONFIG, ATTRIBUTION } from '../config';
import { INFRA_COLOR, type InfraClass } from '../domain/infra';
import type { RouteOption } from '../domain/route';
import type { Parking } from '../domain/parking';

type Theme = 'light' | 'dark';
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

export const UI_COLOR = {
  light: { accent: '#ff5023', ink: '#0d1014', paper: '#ffffff', alt: '#9aa3ae', me: '#1660f5' },
  dark: { accent: '#ff6a3d', ink: '#f2f4f6', paper: '#14171c', alt: '#5d6673', me: '#4f8cff' },
};

function clsColor(theme: Theme): ExpressionSpecification {
  const c = INFRA_COLOR[theme];
  return ['match', ['get', 'cls'], 'track', c.track, 'lane', c.lane, 'path', c.path, 'quiet', c.quiet, 'busy', c.busy, c.mixed];
}

// ---------- icons drawn on canvas (no remote images needed) ----------
function makeIcon(fill: string, ink: string, roof: boolean, lock: boolean): ImageData {
  const s = 2, w = 30 * s, h = 34 * s;
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d')!;
  const x = 3 * s, y = 7 * s, size = 24 * s, r = 7 * s;
  g.shadowColor = 'rgba(0,0,0,.28)'; g.shadowBlur = 4 * s; g.shadowOffsetY = 1 * s;
  g.fillStyle = fill;
  g.beginPath(); g.roundRect(x, y, size, size, r); g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = '#fff'; g.lineWidth = 2 * s;
  g.beginPath(); g.roundRect(x, y, size, size, r); g.stroke();
  if (roof) {
    g.fillStyle = fill; g.strokeStyle = '#fff'; g.lineWidth = 1.6 * s;
    g.beginPath(); g.moveTo(x + 2 * s, y + 1 * s); g.lineTo(x + size / 2, y - 5.5 * s); g.lineTo(x + size - 2 * s, y + 1 * s); g.closePath();
    g.fill(); g.stroke();
  }
  g.fillStyle = ink;
  g.font = `800 ${15 * s}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('P', x + size / 2 - (lock ? 3 * s : 0), y + size / 2 + 1 * s);
  if (lock) {
    const lx = x + size - 8 * s, ly = y + size - 9 * s;
    g.fillStyle = '#fff';
    g.beginPath(); g.roundRect(lx, ly + 3 * s, 7 * s, 5.5 * s, 1.2 * s); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 1.4 * s;
    g.beginPath(); g.arc(lx + 3.5 * s, ly + 3 * s, 2.3 * s, Math.PI, 0); g.stroke();
  }
  return g.getImageData(0, 0, w, h);
}

function clusterBadge(n: number, theme: Theme): ImageData {
  const s = 2, label = n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n);
  const r = (n < 10 ? 13 : n < 50 ? 16 : 19) * s, pad = 3 * s, size = (r + pad) * 2;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d')!;
  g.shadowColor = 'rgba(0,0,0,.25)'; g.shadowBlur = 3 * s;
  g.fillStyle = theme === 'dark' ? '#eef1f4' : '#0d1014';
  g.beginPath(); g.arc(size / 2, size / 2, r, 0, Math.PI * 2); g.fill();
  g.shadowColor = 'transparent';
  g.strokeStyle = theme === 'dark' ? '#14171c' : '#ffffff'; g.lineWidth = 2.5 * s; g.stroke();
  g.fillStyle = theme === 'dark' ? '#0d1014' : '#ffffff';
  g.font = `700 ${12.5 * s}px system-ui, -apple-system, Segoe UI, Roboto, sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(label, size / 2, size / 2 + 0.5 * s);
  return g.getImageData(0, 0, size, size);
}

function addIcons(map: MLMap, theme: Theme) {
  const good = theme === 'dark' ? '#eef1f4' : '#0d1014';
  const goodInk = theme === 'dark' ? '#0d1014' : '#ffffff';
  const variants: [string, string, string, boolean][] = [
    ['pk-good', good, goodInk, false],
    ['pk-secure', INFRA_COLOR[theme].track, '#ffffff', true],
    ['pk-poor', theme === 'dark' ? '#4b535e' : '#a3abb6', '#ffffff', false],
  ];
  for (const [id, fill, ink, lock] of variants) {
    for (const roof of [false, true]) {
      const name = `${id}${roof ? '-c' : ''}`;
      if (map.hasImage(name)) map.removeImage(name);
      map.addImage(name, makeIcon(fill, ink, roof, lock), { pixelRatio: 2 });
    }
  }
}

const badgeMaps = new WeakSet<MLMap>();

// ---------- layer setup ----------
export function addOverlays(map: MLMap, theme: Theme, opts: { infra: boolean; cyclosm: boolean; parking: boolean }) {
  const c = UI_COLOR[theme];
  const labelId = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  addIcons(map, theme);
  if (!badgeMaps.has(map)) badgeMaps.add(map), map.on('styleimagemissing', (e) => {
    if (!e.id.startsWith('cnt-') || map.hasImage(e.id)) return;
    map.addImage(e.id, clusterBadge(+e.id.slice(4), document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'), { pixelRatio: 2 });
  });

  map.addSource('cy-cyclosm', {
    type: 'raster', tileSize: 256, maxzoom: 20,
    tiles: ['a', 'b', 'c'].map((s) => CONFIG.cyclosmLite.replace('{s}', s)),
    attribution: '<a href="https://www.cyclosm.org" target="_blank" rel="noopener">CyclOSM</a>',
  });
  map.addLayer({ id: 'cy-cyclosm', type: 'raster', source: 'cy-cyclosm',
    paint: { 'raster-opacity': theme === 'dark' ? 0.7 : 0.9 },
    layout: { visibility: opts.cyclosm ? 'visible' : 'none' } }, labelId);

  // Bike network overlay — dash pattern encodes the class as well as colour (accessibility)
  map.addSource('cy-infra', { type: 'geojson', data: EMPTY, tolerance: 0.6, attribution: ATTRIBUTION });
  const width: ExpressionSpecification = ['interpolate', ['exponential', 1.6], ['zoom'],
    12, ['match', ['get', 'cls'], 'track', 1.6, 1.1], 16, ['match', ['get', 'cls'], 'track', 5, 'quiet', 3, 3.8], 19, 12];
  const vis = opts.infra ? 'visible' : 'none';
  const base = { type: 'line' as const, source: 'cy-infra', minzoom: CONFIG.minDataZoom - 0.5 };
  map.addLayer({ ...base, id: 'cy-infra-solid', filter: ['in', ['get', 'cls'], ['literal', ['track', 'quiet']]],
    layout: { 'line-cap': 'round', 'line-join': 'round', visibility: vis },
    paint: { 'line-color': clsColor(theme), 'line-width': width,
      'line-opacity': ['match', ['get', 'cls'], 'quiet', 0.75, 0.95] } }, labelId);
  map.addLayer({ ...base, id: 'cy-infra-lane', filter: ['==', ['get', 'cls'], 'lane'],
    layout: { 'line-join': 'round', visibility: vis },
    paint: { 'line-color': clsColor(theme), 'line-width': width, 'line-dasharray': [2.2, 1.2] } }, labelId);
  map.addLayer({ ...base, id: 'cy-infra-path', filter: ['==', ['get', 'cls'], 'path'],
    layout: { 'line-cap': 'round', 'line-join': 'round', visibility: vis },
    paint: { 'line-color': clsColor(theme), 'line-width': width, 'line-dasharray': [0.1, 1.9] } }, labelId);

  // Routes: alternatives (tap to select), then the selected route coloured by infrastructure
  map.addSource('cy-alts', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'cy-alts-casing', type: 'line', source: 'cy-alts',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': c.paper, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 6, 16, 12] } });
  map.addLayer({ id: 'cy-alts', type: 'line', source: 'cy-alts',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': c.alt, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 16, 7] } });

  map.addSource('cy-route', { type: 'geojson', data: EMPTY, lineMetrics: true });
  map.addLayer({ id: 'cy-route-casing', type: 'line', source: 'cy-route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': theme === 'dark' ? '#000000' : '#0d1014', 'line-opacity': theme === 'dark' ? 0.9 : 0.85,
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 16, 15] } });
  map.addLayer({ id: 'cy-route', type: 'line', source: 'cy-route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': clsColor(theme), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4.5, 16, 10] } });

  map.addSource('cy-ends', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'cy-ends', type: 'circle', source: 'cy-ends',
    paint: {
      'circle-radius': ['match', ['get', 'kind'], 'to', 9, 7],
      'circle-color': ['match', ['get', 'kind'], 'to', c.accent, c.paper],
      'circle-stroke-color': ['match', ['get', 'kind'], 'to', '#ffffff', c.ink],
      'circle-stroke-width': ['match', ['get', 'kind'], 'to', 3, 3.5],
    } });

  // Parking with clustering
  map.addSource('cy-parking', { type: 'geojson', data: EMPTY, cluster: true, clusterRadius: 42, clusterMaxZoom: 15 });
  const pvis = opts.parking ? 'visible' : 'none';
  // Cluster badges are canvas images (see clusterBadge) — no font files needed, so they work offline
  map.addLayer({ id: 'cy-pk-cluster', type: 'symbol', source: 'cy-parking', filter: ['has', 'point_count'],
    minzoom: CONFIG.minDataZoom - 0.5,
    layout: { visibility: pvis, 'icon-image': ['concat', 'cnt-', ['to-string', ['get', 'point_count']]], 'icon-allow-overlap': true } });
  map.addLayer({ id: 'cy-pk-icon', type: 'symbol', source: 'cy-parking', filter: ['!', ['has', 'point_count']],
    minzoom: CONFIG.minDataZoom - 0.5,
    layout: { visibility: pvis, 'icon-image': ['get', 'icon'], 'icon-allow-overlap': true, 'icon-anchor': 'bottom',
      'icon-size': ['case', ['==', ['get', 'near'], true], 1.15, 1], 'symbol-sort-key': ['case', ['==', ['get', 'near'], true], 0, 1] } });

  map.moveLayer('cy-ends'); // destination pin stays above parking badges

  // Elevation scrubber + user location
  map.addSource('cy-scrub', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'cy-scrub', type: 'circle', source: 'cy-scrub',
    paint: { 'circle-radius': 7, 'circle-color': c.accent, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
  map.addSource('cy-me', { type: 'geojson', data: EMPTY });
  map.addLayer({ id: 'cy-me-acc', type: 'circle', source: 'cy-me',
    paint: { 'circle-color': c.me, 'circle-opacity': 0.12,
      'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 10, ['/', ['get', 'acc'], 120], 20, ['*', ['get', 'acc'], 8.5]] } });
  map.addLayer({ id: 'cy-me', type: 'circle', source: 'cy-me',
    paint: { 'circle-radius': 7.5, 'circle-color': c.me, 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } });
}

// ---------- data setters ----------
const src = (map: MLMap, id: string) => map.getSource(id) as GeoJSONSource | undefined;

export function setInfra(map: MLMap, features: GeoJSON.Feature[]) {
  src(map, 'cy-infra')?.setData({ type: 'FeatureCollection', features });
}

export function setRoutes(map: MLMap, routes: RouteOption[], selected: number) {
  const alts: GeoJSON.Feature[] = routes.flatMap((r, i) => i === selected ? [] : [{
    type: 'Feature' as const, properties: { idx: i }, geometry: { type: 'LineString' as const, coordinates: r.coords },
  }]);
  src(map, 'cy-alts')?.setData({ type: 'FeatureCollection', features: alts });
  const r = routes[selected];
  const segs: GeoJSON.Feature[] = r ? r.segments.map((s) => ({
    type: 'Feature', properties: { cls: s.cls as InfraClass },
    geometry: { type: 'LineString', coordinates: r.coords.slice(s.from, s.to + 1) },
  })) : [];
  src(map, 'cy-route')?.setData({ type: 'FeatureCollection', features: segs });
}

export function setEnds(map: MLMap, from: [number, number] | null, to: [number, number] | null) {
  const f: GeoJSON.Feature[] = [];
  if (from) f.push({ type: 'Feature', properties: { kind: 'from' }, geometry: { type: 'Point', coordinates: from } });
  if (to) f.push({ type: 'Feature', properties: { kind: 'to' }, geometry: { type: 'Point', coordinates: to } });
  src(map, 'cy-ends')?.setData({ type: 'FeatureCollection', features: f });
}

export function setParking(map: MLMap, list: Parking[], near: Set<string>) {
  src(map, 'cy-parking')?.setData({
    type: 'FeatureCollection',
    features: list.map((p) => ({
      type: 'Feature', id: undefined,
      properties: { pid: p.id, icon: `pk-${p.quality}${p.covered ? '-c' : ''}`, near: near.has(p.id) },
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    })),
  });
}

export function setPoint(map: MLMap, id: 'cy-scrub' | 'cy-me', ll: [number, number] | null, props: Record<string, number> = {}) {
  src(map, id)?.setData(ll
    ? { type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: ll } }
    : EMPTY);
}

export function setVisible(map: MLMap, ids: string[], on: boolean) {
  for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
}

export const INFRA_LAYERS = ['cy-infra-solid', 'cy-infra-lane', 'cy-infra-path'];
export const PARKING_LAYERS = ['cy-pk-cluster', 'cy-pk-icon'];
