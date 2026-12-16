// Place search. Photon (OSM-based, built for type-ahead) for suggestions;
// Nominatim as a fallback on explicit submit only — its usage policy forbids
// per-keystroke autocomplete.
import { CONFIG } from '../config';
import type { LngLat } from '../domain/geo';

export interface Place { name: string; detail: string; lngLat: LngLat; }

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: Record<string, string | undefined>;
}

function photonLabel(p: PhotonFeature['properties']): { name: string; detail: string } {
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const name = p.name || street || p.city || 'Unnamed place';
  const detail = [p.name ? street : '', p.district || p.locality, p.city, p.country]
    .filter((s, i, a) => s && s !== name && a.indexOf(s) === i).join(', ');
  return { name, detail };
}

export async function suggest(q: string, near?: LngLat, signal?: AbortSignal): Promise<Place[]> {
  const bias = near ? `&lon=${near[0].toFixed(4)}&lat=${near[1].toFixed(4)}&location_bias_scale=0.4` : '';
  const res = await fetch(`${CONFIG.photonUrl}/api/?q=${encodeURIComponent(q)}&limit=6${bias}`, { signal });
  if (!res.ok) throw new Error(`Search ${res.status}`);
  const json = (await res.json()) as { features: PhotonFeature[] };
  return json.features.map((f) => ({ ...photonLabel(f.properties), lngLat: f.geometry.coordinates }));
}

export async function searchNominatim(q: string, signal?: AbortSignal): Promise<Place[]> {
  const res = await fetch(`${CONFIG.nominatimUrl}/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) throw new Error(`Search ${res.status}`);
  const json = (await res.json()) as { lat: string; lon: string; name?: string; display_name: string }[];
  return json.map((r) => {
    const parts = r.display_name.split(', ');
    return { name: r.name || parts[0], detail: parts.slice(1, 4).join(', '), lngLat: [+r.lon, +r.lat] as LngLat };
  });
}

export async function reverse(ll: LngLat, signal?: AbortSignal): Promise<string> {
  try {
    const res = await fetch(`${CONFIG.photonUrl}/reverse?lon=${ll[0]}&lat=${ll[1]}&limit=1`, { signal });
    const json = (await res.json()) as { features: PhotonFeature[] };
    const f = json.features[0];
    if (f) return photonLabel(f.properties).name;
  } catch { /* fall through */ }
  return `${ll[1].toFixed(5)}, ${ll[0].toFixed(5)}`;
}
