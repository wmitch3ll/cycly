// BRouter client. Uploads Cycly's custom profiles to the server once per session
// (or uses them by name on a self-hosted server), with graceful fallback to
// BRouter's built-in profiles if the upload is refused.
import { CONFIG } from '../config';
import { analyseRoute, rankRoutes, type Mode, type RouteOption } from '../domain/route';
import type { LngLat } from '../domain/geo';
import safeBrf from '../../../profiles/cycly-safe.brf?raw';
import balancedBrf from '../../../profiles/cycly-balanced.brf?raw';
import fastBrf from '../../../profiles/cycly-fast.brf?raw';

const PROFILE_TEXT: Record<Mode, string> = { safe: safeBrf, balanced: balancedBrf, fast: fastBrf };
const BUILTIN: Record<Mode, string> = { safe: 'safety', balanced: 'trekking', fast: 'fastbike' };
const uploaded = new Map<Mode, Promise<string>>();

async function profileFor(mode: Mode): Promise<string> {
  if (CONFIG.hostedProfiles) return `cycly-${mode}`;
  if (!uploaded.has(mode)) {
    uploaded.set(mode, (async () => {
      try {
        const cachedId = sessionStorage.getItem(`cycly.profile.${mode}`);
        if (cachedId) return cachedId;
      } catch { /* storage unavailable */ }
      const res = await fetch(`${CONFIG.brouterUrl}/brouter/profile`, { method: 'POST', body: PROFILE_TEXT[mode] });
      const json = await res.json().catch(() => ({}));
      // BRouter returns a profileid even for a profile it can't parse, with the reason in `error`
      if (!res.ok || !json.profileid || json.error) throw new Error(json.error || `profile upload ${res.status}`);
      try { sessionStorage.setItem(`cycly.profile.${mode}`, json.profileid); } catch { /* ignore */ }
      return json.profileid as string;
    })().catch((e) => {
      console.warn('[cycly] custom profile unavailable, using built-in', e);
      return BUILTIN[mode];
    }));
  }
  return uploaded.get(mode)!;
}

async function requestOne(points: LngLat[], profile: string, alt: number, signal?: AbortSignal) {
  const lonlats = points.map(([lon, lat]) => `${lon.toFixed(6)},${lat.toFixed(6)}`).join('|');
  const url = `${CONFIG.brouterUrl}/brouter?lonlats=${lonlats}&profile=${encodeURIComponent(profile)}` +
    `&alternativeidx=${alt}&format=geojson&timode=2`;
  const res = await fetch(url, { signal });
  const text = await res.text();
  if (!res.ok || !text.startsWith('{')) throw new Error(text.slice(0, 160) || `BRouter ${res.status}`);
  const json = JSON.parse(text);
  return json.features[0];
}

export interface RouteResult { routes: RouteOption[]; usedFallback: boolean; }

/** Fetch up to three alternatives in parallel and rank them for the chosen mode. */
export async function planRoute(points: LngLat[], mode: Mode, signal?: AbortSignal): Promise<RouteResult> {
  let profile = await profileFor(mode);
  const isFallback = () => profile === BUILTIN[mode] && !CONFIG.hostedProfiles;

  const run = () => Promise.allSettled([0, 1, 2].map((alt) => requestOne(points, profile, alt, signal)));
  let settled = await run();

  // Uploaded custom profiles expire on the public server: refresh once.
  if (settled.every((s) => s.status === 'rejected') && !CONFIG.hostedProfiles && !isFallback()) {
    try { sessionStorage.removeItem(`cycly.profile.${mode}`); } catch { /* ignore */ }
    uploaded.delete(mode);
    profile = await profileFor(mode);
    settled = await run();
  }

  // Still nothing with the custom profile: use BRouter's built-in one for the rest of the session
  if (settled.every((s) => s.status === 'rejected') && !CONFIG.hostedProfiles && !isFallback()) {
    console.warn('[cycly] custom profile failed to route, falling back', (settled[0] as PromiseRejectedResult).reason);
    uploaded.set(mode, Promise.resolve(BUILTIN[mode]));
    profile = BUILTIN[mode];
    settled = await run();
  }

  const features = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  if (!features.length) {
    const reason = (settled[0] as PromiseRejectedResult).reason;
    throw reason instanceof Error ? reason : new Error('No route found');
  }
  const routes = features.map((f, i) => analyseRoute(f, mode, profile, `${mode}-${i}`));
  return { routes: rankRoutes(routes, mode), usedFallback: isFallback() };
}
