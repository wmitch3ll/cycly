// Tiny observable store — no framework, no re-render cost beyond what changed.
import type { Place } from './services/geocode';
import type { Mode, RouteOption } from './domain/route';
import type { Parking, ParkingFilter } from './domain/parking';
import type { LngLat } from './domain/geo';

export type ThemePref = 'auto' | 'light' | 'dark';

export interface State {
  theme: ThemePref;
  resolvedTheme: 'light' | 'dark';
  mode: Mode;
  from: Place | null; // null = "My location"
  to: Place | null;
  routes: RouteOption[];
  selected: number;
  routing: boolean;
  routeError: string | null;
  parking: Map<string, Parking>;
  routeParkingIds: Set<string>;
  filter: ParkingFilter;
  showInfra: boolean;
  showCyclosm: boolean;
  showParking: boolean;
  me: { ll: LngLat; acc: number; heading: number | null } | null;
  navigating: boolean;
  panel: 'plan' | 'parking';
  voice: boolean;
}

type Key = keyof State;
type Listener = (s: State, changed: Set<Key>) => void;

const saved = (() => {
  try { return JSON.parse(localStorage.getItem('cycly.prefs') || '{}'); } catch { return {}; }
})();

const state: State = {
  theme: saved.theme ?? 'auto',
  resolvedTheme: 'light',
  mode: saved.mode ?? 'safe',
  from: null,
  to: null,
  routes: [],
  selected: 0,
  routing: false,
  routeError: null,
  parking: new Map(),
  routeParkingIds: new Set(),
  filter: saved.filter ?? { covered: false, publicOnly: false, secure: false },
  showInfra: saved.showInfra ?? true,
  showCyclosm: saved.showCyclosm ?? false,
  showParking: saved.showParking ?? true,
  me: null,
  navigating: false,
  panel: 'plan',
  voice: saved.voice ?? false,
};

const listeners = new Set<Listener>();
let pending = new Set<Key>();
let scheduled = false;

export const get = () => state;

export function set(patch: Partial<State>) {
  for (const k of Object.keys(patch) as Key[]) {
    (state as unknown as Record<string, unknown>)[k] = patch[k];
    pending.add(k);
  }
  if (!scheduled) {
    scheduled = true;
    queueMicrotask(flush);
  }
}

/** Signal a mutation made in place (e.g. adding to the parking Map) */
export const touch = (k: Key) => set({ [k]: state[k] } as Partial<State>);

function flush() {
  scheduled = false;
  const changed = pending;
  pending = new Set();
  for (const l of listeners) l(state, changed);
  if (['theme', 'mode', 'filter', 'showInfra', 'showCyclosm', 'showParking', 'voice'].some((k) => changed.has(k as Key))) {
    const { theme, mode, filter, showInfra, showCyclosm, showParking, voice } = state;
    try { localStorage.setItem('cycly.prefs', JSON.stringify({ theme, mode, filter, showInfra, showCyclosm, showParking, voice })); } catch { /* private mode */ }
  }
}

export function subscribe(keys: Key[] | '*', fn: Listener) {
  const l: Listener = (s, ch) => {
    if (keys === '*' || keys.some((k) => ch.has(k))) fn(s, ch);
  };
  listeners.add(l);
  return () => listeners.delete(l);
}

export const selectedRoute = () => state.routes[state.selected] ?? null;
