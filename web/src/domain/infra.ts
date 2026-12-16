// How OSM tags map to Cycly's six infrastructure classes.
// Used both for the map overlay (full OSM tags from Overpass) and for route
// analysis (BRouter "WayTags" per segment), so the two always agree.

export type InfraClass = 'track' | 'lane' | 'path' | 'quiet' | 'mixed' | 'busy';
export type Tags = Record<string, string>;

export const INFRA_ORDER: InfraClass[] = ['track', 'lane', 'path', 'quiet', 'mixed', 'busy'];

export const INFRA_LABEL: Record<InfraClass, string> = {
  track: 'Protected track',
  lane: 'Bike lane',
  path: 'Shared path',
  quiet: 'Quiet street',
  mixed: 'Mixed traffic',
  busy: 'Busy road',
};

/** Classes that count as "dedicated bike infrastructure" in the % figure */
export const DEDICATED: ReadonlySet<InfraClass> = new Set(['track', 'lane', 'path']);
/** Low-stress = dedicated + quiet streets */
export const LOW_STRESS: ReadonlySet<InfraClass> = new Set(['track', 'lane', 'path', 'quiet']);

/** Colours per theme. Chosen to stay distinct for common colour-vision deficiencies
 *  (blue / cyan / violet / amber / grey / red) and are also differentiated by dash pattern. */
export const INFRA_COLOR: Record<'light' | 'dark', Record<InfraClass, string>> = {
  light: { track: '#1660f5', lane: '#0098b8', path: '#7442f0', quiet: '#d99500', mixed: '#8a94a3', busy: '#e0383e' },
  dark: { track: '#4f8cff', lane: '#29d0ef', path: '#a487ff', quiet: '#ffc23d', mixed: '#6f7a89', busy: '#ff5d63' },
};

const TRACK = /^(track|opposite_track|separate_track)$/;
const LANE = /^(lane|opposite_lane|buffered_lane|exclusive_lane)$/;
const SHARED = /^(shared_lane|share_busway|shared|opposite_share_busway)$/;
const BUSY = /^(trunk|trunk_link|primary|primary_link|secondary|secondary_link)$/;
const MID = /^(tertiary|tertiary_link)$/;
const QUIET_HW = /^(residential|living_street|service|unclassified|road)$/;
const PATHLIKE = /^(path|footway|pedestrian|bridleway|track)$/;
const BIKE_OK = /^(yes|designated|permissive)$/;

function cyclewayValues(t: Tags): string[] {
  return [t['cycleway'], t['cycleway:both'], t['cycleway:right'], t['cycleway:left']].filter(Boolean) as string[];
}

function speedKmh(t: Tags): number | null {
  const v = t['maxspeed'];
  if (!v) return null;
  const m = /^(\d+)\s*(_?mph)?$/.exec(v);
  if (!m) return null;
  const n = +m[1];
  return m[2] ? n * 1.609 : n;
}

export function classifyTags(t: Tags): InfraClass {
  const hw = t['highway'] || '';
  if (hw === 'cycleway') return 'track';
  const cw = cyclewayValues(t);
  if (cw.some((v) => TRACK.test(v))) return 'track';
  if (PATHLIKE.test(hw)) {
    // Paths are only bike infrastructure when bikes are explicitly allowed
    return BIKE_OK.test(t['bicycle'] || '') ? 'path' : 'mixed';
  }
  if (cw.some((v) => LANE.test(v))) return 'lane';
  if (t['bicycle_road'] === 'yes' || t['cyclestreet'] === 'yes') return 'quiet';
  const speed = speedKmh(t);
  if (BUSY.test(hw)) return speed !== null && speed <= 30 ? 'mixed' : 'busy';
  if (MID.test(hw)) return speed !== null && speed >= 60 ? 'busy' : 'mixed';
  if (QUIET_HW.test(hw)) {
    if (speed !== null && speed > 50) return 'mixed';
    if (hw === 'unclassified' && speed === null) return 'mixed';
    return 'quiet';
  }
  if (cw.some((v) => SHARED.test(v))) return 'mixed';
  return 'mixed';
}

/** Parse BRouter's "highway=residential cycleway=lane surface=asphalt" */
export function parseWayTags(s: string): Tags {
  const out: Tags = {};
  for (const part of s.split(' ')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

/** Overpass QL for everything the bike-network overlay shows (per bbox). */
export const INFRA_QUERY_BODY = `
way["highway"="cycleway"];
way["highway"~"^(path|footway|pedestrian|bridleway|track)$"]["bicycle"~"^(designated|yes)$"];
way["cycleway"~"track|lane"];
way["cycleway:both"~"track|lane"];
way["cycleway:right"~"track|lane"];
way["cycleway:left"~"track|lane"];
way["bicycle_road"="yes"];
way["cyclestreet"="yes"];
way["highway"="living_street"];`;
