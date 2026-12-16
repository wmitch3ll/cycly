// Loads bike network + parking for the visible area, one Overpass request per
// z13 tile, cached for the session. Never re-requests a tile it already has.
import type { Map as MLMap } from 'maplibre-gl';
import { CONFIG } from '../config';
import { lonLatToTile } from '../domain/geo';
import { fetchTile, type InfraFeature } from '../services/overpass';
import { get, touch } from '../state';
import { setInfra } from './overlays';

const tiles = new Map<string, 'loading' | 'done' | 'error'>();
const infra = new Map<number, InfraFeature>();
const queue: [number, number][] = [];
let active = 0;
const MAX_ACTIVE = 2;
const MAX_TILES_PER_VIEW = 16;

let busyListener: (n: number) => void = () => {};
export const onBusy = (fn: (n: number) => void) => { busyListener = fn; };

export function infraFeatures(): InfraFeature[] {
  // Mixed / busy ways can arrive via living_street etc.; the overlay only shows bike-relevant classes
  return [...infra.values()].filter((f) => f.properties.cls !== 'mixed' && f.properties.cls !== 'busy');
}

export function loadVisible(map: MLMap) {
  if (map.getZoom() < CONFIG.minDataZoom) return;
  const b = map.getBounds();
  const z = CONFIG.dataTileZoom;
  const [x0, y0] = lonLatToTile(b.getWest(), b.getNorth(), z);
  const [x1, y1] = lonLatToTile(b.getEast(), b.getSouth(), z);
  const wanted: [number, number][] = [];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
    if (!tiles.has(`${x}/${y}`) || tiles.get(`${x}/${y}`) === 'error') wanted.push([x, y]);
  }
  // centre first, so what the rider is looking at arrives first
  wanted.sort((a, b2) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b2[0] - cx, b2[1] - cy));
  queue.length = 0;
  queue.push(...wanted.slice(0, MAX_TILES_PER_VIEW));
  pump(map);
}

function pump(map: MLMap) {
  while (active < MAX_ACTIVE && queue.length) {
    const [x, y] = queue.shift()!;
    const k = `${x}/${y}`;
    if (tiles.get(k) === 'loading' || tiles.get(k) === 'done') continue;
    tiles.set(k, 'loading');
    active++;
    busyListener(active + queue.length);
    fetchTile(x, y, CONFIG.dataTileZoom)
      .then(({ infra: ways, parking }) => {
        tiles.set(k, 'done');
        for (const w of ways) infra.set(w.properties.id, w);
        const pm = get().parking;
        for (const p of parking) pm.set(p.id, p);
        setInfra(map, infraFeatures());
        touch('parking');
      })
      .catch(() => tiles.set(k, 'error'))
      .finally(() => {
        active--;
        busyListener(active + queue.length);
        pump(map);
      });
  }
}
