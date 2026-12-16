// Bicycle parking: OSM amenity=bicycle_parking → Cycly's Parking model.
import type { Tags } from './infra';

export type ParkingKind = 'stands' | 'lockers' | 'shed' | 'building' | 'wall_loops' | 'rack' | 'informal' | 'other';
export type ParkingAccess = 'public' | 'customers' | 'private' | 'unknown';

export interface Parking {
  id: string; // "n123" / "w456"
  lon: number;
  lat: number;
  kind: ParkingKind;
  capacity: number | null;
  covered: boolean | null;
  access: ParkingAccess;
  fee: boolean | null;
  secure: boolean; // lockers, sheds, staffed garages
  quality: 'secure' | 'good' | 'poor';
  name?: string;
  operator?: string;
  lit?: boolean;
  openingHours?: string;
}

export const KIND_LABEL: Record<ParkingKind, string> = {
  stands: 'Bike stands',
  lockers: 'Bike lockers',
  shed: 'Bike shed',
  building: 'Bike garage',
  wall_loops: 'Wheel benders',
  rack: 'Bike rack',
  informal: 'Informal spot',
  other: 'Bike parking',
};

const KIND_MAP: Record<string, ParkingKind> = {
  stands: 'stands', safe_loops: 'stands', bollard: 'stands', anchors: 'stands', 'two-tier': 'stands', 'double_decker': 'stands',
  lockers: 'lockers', shed: 'shed', building: 'building',
  wall_loops: 'wall_loops', ground_slots: 'wall_loops',
  rack: 'rack', informal: 'informal',
};

export function parkingFromOsm(type: 'node' | 'way', id: number, lon: number, lat: number, t: Tags): Parking {
  const kind = KIND_MAP[t['bicycle_parking'] || ''] || 'other';
  const capRaw = parseInt(t['capacity'] || '', 10);
  const accessTag = t['access'] || '';
  const access: ParkingAccess =
    accessTag === '' ? 'unknown'
    : /^(yes|public|permissive|designated)$/.test(accessTag) ? 'public'
    : /^(customers|destination)$/.test(accessTag) ? 'customers'
    : /^(private|no|residents|permit)$/.test(accessTag) ? 'private' : 'unknown';
  const secure = kind === 'lockers' || kind === 'shed' || kind === 'building' || t['supervised'] === 'yes';
  const covered = t['covered'] === 'yes' ? true : t['covered'] === 'no' ? false
    : kind === 'lockers' || kind === 'shed' || kind === 'building' ? true : null;
  return {
    id: `${type === 'node' ? 'n' : 'w'}${id}`,
    lon, lat, kind,
    capacity: Number.isFinite(capRaw) ? capRaw : null,
    covered,
    access,
    fee: t['fee'] === 'yes' ? true : t['fee'] === 'no' ? false : null,
    secure,
    quality: secure ? 'secure' : kind === 'wall_loops' || kind === 'informal' ? 'poor' : 'good',
    name: t['name'],
    operator: t['operator'],
    lit: t['lit'] === 'yes' ? true : undefined,
    openingHours: t['opening_hours'],
  };
}

export interface ParkingFilter { covered: boolean; publicOnly: boolean; secure: boolean; }

export function passesFilter(p: Parking, f: ParkingFilter): boolean {
  if (f.covered && p.covered !== true) return false;
  if (f.publicOnly && (p.access === 'private' || p.access === 'customers')) return false;
  if (f.secure && !p.secure) return false;
  return true;
}

export const PARKING_QUERY_BODY = `
node["amenity"="bicycle_parking"];
way["amenity"="bicycle_parking"];`;
