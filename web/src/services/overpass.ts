// Overpass client: tile-cached fetches of bike infrastructure + parking.
// Uses GET so responses are cacheable by the service worker / your proxy.
import { CONFIG } from '../config';
import { INFRA_QUERY_BODY, classifyTags, type Tags } from '../domain/infra';
import { PARKING_QUERY_BODY, parkingFromOsm, type Parking } from '../domain/parking';
import { tileBounds, thin, type LngLat } from '../domain/geo';

interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: { lat: number; lon: number }[];
  tags?: Tags;
}

export interface InfraFeature extends GeoJSON.Feature<GeoJSON.LineString, { id: number; cls: string }> {}

let mirror = 0;

async function runQuery(q: string, signal?: AbortSignal): Promise<OsmElement[]> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < CONFIG.overpassUrls.length; attempt++) {
    const base = CONFIG.overpassUrls[(mirror + attempt) % CONFIG.overpassUrls.length];
    try {
      const res = await fetch(`${base}?data=${encodeURIComponent(q)}`, { signal });
      if (res.status === 429 || res.status >= 500) throw new Error(`Overpass ${res.status}`);
      if (!res.ok) throw new Error(`Overpass ${res.status}`);
      const json = await res.json();
      mirror = (mirror + attempt) % CONFIG.overpassUrls.length;
      return json.elements as OsmElement[];
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      lastErr = e;
    }
  }
  throw lastErr;
}

export interface TileData { infra: InfraFeature[]; parking: Parking[]; }

/** One request per data tile returns both the bike network and parking in it. */
export async function fetchTile(x: number, y: number, z: number, signal?: AbortSignal): Promise<TileData> {
  const [s, w, n, e] = tileBounds(x, y, z);
  const bb = [s, w, n, e].map((v) => v.toFixed(5)).join(',');
  const q = `[out:json][timeout:25][bbox:${bb}];(${INFRA_QUERY_BODY});out geom qt;(${PARKING_QUERY_BODY});out center qt;`;
  const els = await runQuery(q, signal);
  return splitElements(els);
}

/** Parking within `radius` m of a route line (Overpass "around" accepts a polyline). */
export async function fetchParkingAlong(coords: LngLat[], radius = 120, signal?: AbortSignal): Promise<Parking[]> {
  const pts = thin(coords, 80).map(([lon, lat]) => `${lat.toFixed(5)},${lon.toFixed(5)}`).join(',');
  const end = coords[coords.length - 1];
  const q = `[out:json][timeout:25];(
    nwr["amenity"="bicycle_parking"](around:${radius},${pts});
    nwr["amenity"="bicycle_parking"](around:450,${end[1].toFixed(5)},${end[0].toFixed(5)});
  );out center qt;`;
  return splitElements(await runQuery(q, signal)).parking;
}

function splitElements(els: OsmElement[]): TileData {
  const infra: InfraFeature[] = [];
  const parking: Parking[] = [];
  for (const el of els) {
    const t = el.tags || {};
    if (t['amenity'] === 'bicycle_parking') {
      const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
      if (lat != null && lon != null && el.type !== 'relation') parking.push(parkingFromOsm(el.type, el.id, lon, lat, t));
    } else if (el.type === 'way' && el.geometry && el.geometry.length > 1) {
      infra.push({
        type: 'Feature',
        properties: { id: el.id, cls: classifyTags(t) },
        geometry: { type: 'LineString', coordinates: el.geometry.map((g) => [g.lon, g.lat]) },
      });
    }
  }
  return { infra, parking };
}
