// Turns a BRouter GeoJSON response into a RouteOption: geometry, elevation,
// infrastructure breakdown, turn list and a comfort score.
import { classifyTags, parseWayTags, DEDICATED, LOW_STRESS, INFRA_ORDER, type InfraClass } from './infra';
import { haversine, bearing, turnAngle, type LngLat } from './geo';

export type Mode = 'safe' | 'balanced' | 'fast';
export const MODE_LABEL: Record<Mode, string> = { safe: 'Safest', balanced: 'Balanced', fast: 'Fastest' };
const FLAT_SPEED_KMH: Record<Mode, number> = { safe: 15, balanced: 17, fast: 20 };

export type TurnType =
  | 'depart' | 'straight' | 'slight-left' | 'left' | 'sharp-left' | 'slight-right' | 'right' | 'sharp-right'
  | 'uturn' | 'roundabout' | 'arrive';

export interface Turn { idx: number; at: number; type: TurnType; exit?: number; onto: InfraClass; }
export interface Segment { cls: InfraClass; from: number; to: number; } // coord indices, inclusive

export interface RouteOption {
  id: string;
  mode: Mode;
  coords: LngLat[];
  ele: (number | null)[];
  cum: number[]; // cumulative metres at each coord
  distance: number;
  duration: number; // seconds
  ascent: number;
  descent: number;
  segments: Segment[];
  breakdown: Record<InfraClass, number>; // metres per class
  dedicatedPct: number;
  lowStressPct: number;
  turns: Turn[];
  profile: string;
  label?: string;
}

interface BRouterFeature {
  geometry: { coordinates: number[][] };
  properties: Record<string, unknown> & { messages?: (string | number)[][]; voicehints?: number[][] };
}

const key = (lon: number, lat: number) => `${Math.round(lon * 1e6)},${Math.round(lat * 1e6)}`;

export function analyseRoute(f: BRouterFeature, mode: Mode, profile: string, id: string): RouteOption {
  const raw = f.geometry.coordinates;
  const coords: LngLat[] = raw.map((c) => [c[0], c[1]]);
  const ele = raw.map((c) => (c.length > 2 && Number.isFinite(c[2]) ? c[2] : null));

  const cum: number[] = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversine(coords[i - 1], coords[i]));
  const distance = cum[cum.length - 1] || 0;

  const segments = buildSegments(coords, f.properties.messages);
  const breakdown = Object.fromEntries(INFRA_ORDER.map((c) => [c, 0])) as Record<InfraClass, number>;
  for (const s of segments) breakdown[s.cls] += cum[s.to] - cum[s.from];
  const sum = (set: ReadonlySet<InfraClass>) => INFRA_ORDER.filter((c) => set.has(c)).reduce((a, c) => a + breakdown[c], 0);
  const dedicatedPct = distance ? Math.round((sum(DEDICATED) / distance) * 100) : 0;
  const lowStressPct = distance ? Math.round((sum(LOW_STRESS) / distance) * 100) : 0;

  // Elevation, smoothed with a 3m hysteresis so GPS-ish DEM noise doesn't inflate climbing
  let ascent = 0, descent = 0, ref: number | null = null;
  for (const e of ele) {
    if (e === null) continue;
    if (ref === null) { ref = e; continue; }
    if (e - ref > 3) { ascent += e - ref; ref = e; } else if (ref - e > 3) { descent += ref - e; ref = e; }
  }

  const turns = buildTurns(coords, cum, segments, f.properties.voicehints);
  const duration = (distance / 1000 / FLAT_SPEED_KMH[mode]) * 3600 + ascent * 6 + turns.length * 3;

  return { id, mode, coords, ele, cum, distance, duration, ascent, descent, segments, breakdown, dedicatedPct, lowStressPct, turns, profile };
}

function buildSegments(coords: LngLat[], messages?: (string | number)[][]): Segment[] {
  const last = coords.length - 1;
  if (!messages || messages.length < 2 || last < 1) return [{ cls: 'mixed', from: 0, to: Math.max(0, last) }];
  const head = messages[0].map(String);
  const iLon = head.indexOf('Longitude'), iLat = head.indexOf('Latitude'), iTags = head.indexOf('WayTags');
  if (iLon < 0 || iLat < 0 || iTags < 0) return [{ cls: 'mixed', from: 0, to: last }];

  const idxByKey = new Map<string, number[]>();
  coords.forEach((c, i) => {
    const k = key(c[0], c[1]);
    const arr = idxByKey.get(k);
    arr ? arr.push(i) : idxByKey.set(k, [i]);
  });

  const segs: Segment[] = [];
  let prev = 0;
  for (let m = 1; m < messages.length; m++) {
    const row = messages[m];
    const lon = Number(row[iLon]) / 1e6, lat = Number(row[iLat]) / 1e6;
    const cand = idxByKey.get(key(lon, lat))?.find((i) => i > prev);
    const end = m === messages.length - 1 ? last : cand ?? -1;
    if (end <= prev) continue;
    const cls = classifyTags(parseWayTags(String(row[iTags] ?? '')));
    const tail = segs[segs.length - 1];
    if (tail && tail.cls === cls) tail.to = end;
    else segs.push({ cls, from: prev, to: end });
    prev = end;
  }
  if (!segs.length) return [{ cls: 'mixed', from: 0, to: last }];
  segs[segs.length - 1].to = last;
  return segs;
}

function classAt(segments: Segment[], idx: number): InfraClass {
  for (const s of segments) if (idx >= s.from && idx < s.to) return s.cls;
  return segments[segments.length - 1]?.cls ?? 'mixed';
}

const VOICE: Record<number, TurnType> = {
  1: 'straight', 2: 'left', 3: 'slight-left', 4: 'sharp-left', 5: 'right', 6: 'slight-right', 7: 'sharp-right',
  8: 'slight-left', 9: 'slight-right', 10: 'uturn', 11: 'uturn', 12: 'uturn', 14: 'roundabout', 15: 'roundabout',
};

function typeFromAngle(a: number): TurnType | null {
  const x = Math.abs(a);
  if (x < 38) return null;
  const side = a > 0 ? 'right' : 'left';
  if (x > 160) return 'uturn';
  if (x > 125) return `sharp-${side}` as TurnType;
  if (x > 62) return side;
  return `slight-${side}` as TurnType;
}

function buildTurns(coords: LngLat[], cum: number[], segments: Segment[], voice?: number[][]): Turn[] {
  const turns: Turn[] = [{ idx: 0, at: 0, type: 'depart', onto: classAt(segments, 0) }];
  const last = coords.length - 1;

  if (Array.isArray(voice) && voice.length && Array.isArray(voice[0])) {
    for (const v of voice) {
      const idx = Number(v[0]), t = VOICE[Number(v[1])];
      if (!t || t === 'straight' || !(idx > 0 && idx < last)) continue;
      turns.push({ idx, at: cum[idx], type: t, exit: t === 'roundabout' ? Number(v[2]) || undefined : undefined, onto: classAt(segments, idx) });
    }
  } else {
    // Geometry fallback: bearing change measured ~20 m either side of each vertex.
    // Only count gentle bends where the way changes (a real junction), but always count sharp ones.
    const boundaries = new Set(segments.map((s) => s.from));
    const look = (i: number, dir: 1 | -1) => {
      let j = i;
      while (j + dir >= 0 && j + dir <= last && Math.abs(cum[j] - cum[i]) < 20) j += dir;
      return j;
    };
    let lastAt = -Infinity;
    for (let i = 1; i < last; i++) {
      const a = look(i, -1), b = look(i, 1);
      if (a === i || b === i) continue;
      const ang = turnAngle(bearing(coords[a], coords[i]), bearing(coords[i], coords[b]));
      const t = typeFromAngle(ang);
      if (!t) continue;
      if (!boundaries.has(i) && Math.abs(ang) < 70) continue;
      if (cum[i] - lastAt < 30) {
        // merge with previous candidate, keep the larger angle
        continue;
      }
      turns.push({ idx: i, at: cum[i], type: t, onto: classAt(segments, i) });
      lastAt = cum[i];
    }
  }
  turns.sort((x, y) => x.idx - y.idx);
  turns.push({ idx: last, at: cum[last], type: 'arrive', onto: classAt(segments, last) });
  return turns;
}

export const TURN_TEXT: Record<TurnType, string> = {
  depart: 'Head out', straight: 'Continue', 'slight-left': 'Bear left', left: 'Turn left', 'sharp-left': 'Sharp left',
  'slight-right': 'Bear right', right: 'Turn right', 'sharp-right': 'Sharp right', uturn: 'Make a U-turn',
  roundabout: 'At the roundabout', arrive: 'Arrive at destination',
};

/** Remove near-duplicate alternatives and rank by what the mode cares about. */
export function rankRoutes(routes: RouteOption[], mode: Mode): RouteOption[] {
  const uniq: RouteOption[] = [];
  for (const r of routes) {
    if (!uniq.some((u) => Math.abs(u.distance - r.distance) / u.distance < 0.02 && Math.abs(u.lowStressPct - r.lowStressPct) < 3)) uniq.push(r);
  }
  const minDur = Math.min(...uniq.map((r) => r.duration));
  const score = (r: RouteOption) => {
    const detour = r.duration / minDur - 1; // 0 = quickest
    if (mode === 'fast') return -detour * 100 + r.lowStressPct * 0.1;
    if (mode === 'balanced') return r.lowStressPct * 0.6 + r.dedicatedPct * 0.4 - detour * 120;
    return r.lowStressPct * 0.7 + r.dedicatedPct * 0.5 - detour * 40;
  };
  const ranked = uniq.sort((a, b) => score(b) - score(a)).slice(0, 3);
  const fastest = ranked.reduce((a, b) => (b.duration < a.duration ? b : a));
  const bikiest = ranked.reduce((a, b) => (b.lowStressPct > a.lowStressPct ? b : a));
  ranked.forEach((r, i) => {
    r.label = i === 0 ? 'Recommended' : r === bikiest ? 'Most bike lanes' : r === fastest ? 'Quickest' : 'Alternative';
  });
  return ranked;
}
