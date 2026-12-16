// All network endpoints in one place. Override with VITE_* env vars (see .env.example).
const env = import.meta.env;

export const CONFIG = {
  brouterUrl: (env.VITE_BROUTER_URL as string) || 'https://brouter.de',
  /** true when cycly-safe/balanced/fast.brf are installed on your own BRouter server */
  hostedProfiles: env.VITE_BROUTER_HOSTED_PROFILES === 'true',
  overpassUrls: ((env.VITE_OVERPASS_URLS as string) ||
    'https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter')
    .split(',').map((s) => s.trim()).filter(Boolean),
  photonUrl: (env.VITE_PHOTON_URL as string) || 'https://photon.komoot.io',
  nominatimUrl: (env.VITE_NOMINATIM_URL as string) || 'https://nominatim.openstreetmap.org',
  styleLight: (env.VITE_STYLE_LIGHT as string) || 'https://tiles.openfreemap.org/styles/positron',
  styleDark: (env.VITE_STYLE_DARK as string) || 'https://tiles.openfreemap.org/styles/dark',
  styleFallback: 'https://tiles.openfreemap.org/styles/liberty',
  cyclosmLite: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm-lite/{z}/{x}/{y}.png',
  /** Overpass data is fetched per tile at this zoom and cached */
  dataTileZoom: 13,
  /** Below this zoom the bike network overlay and parking stay hidden */
  minDataZoom: 12.5,
  defaultView: { center: [4.8952, 52.3702] as [number, number], zoom: 13 }, // Amsterdam
};

export const ATTRIBUTION =
  '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>';
