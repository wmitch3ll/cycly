# Cycly

Bike routes that love bike lanes, plus every place to lock up. A privacy-first PWA built entirely on OpenStreetMap.

- **Routing that prefers protected tracks and quiet streets.** It uses custom BRouter profiles for Safest, Balanced and Fastest, ranks up to 3 alternatives, and shows the infrastructure breakdown and elevation for each.
- **All bicycle parking.** Clustered on the map, filterable (covered, public, secure), sorted by distance from your destination.
- **Turn-by-turn** with instructions that name the infrastructure ("Turn left onto protected track"), automatic rerouting and optional voice.
- **Light and dark, phone and desktop, offline-tolerant, no accounts, no tracking.**

Full product and technical spec: [`docs/SPEC.md`](docs/SPEC.md).

## Quick start

```bash
cd web
npm install
npm run dev          # http://localhost:5173 (geolocation works on localhost)
```

Add `?sim` to the URL and press **Start ride** to watch a simulated ride. Add `?debug` to expose `window.cyclyMap`.

The app uses public community endpoints by default (OpenFreeMap, brouter.de, Overpass, Photon). That's fine for prototyping. Use the bundled proxy and your own BRouter before launch.

## Production

```bash
cd web && cp .env.example .env.production
# set VITE_BROUTER_URL=https://YOUR_DOMAIN, VITE_BROUTER_HOSTED_PROFILES=true,
#     VITE_OVERPASS_URLS=https://YOUR_DOMAIN/overpass, VITE_PHOTON_URL=https://YOUR_DOMAIN/photon
npm ci && npm run build

cd ../infra
REGION_BBOX="-10,35,30,60" ../scripts/update-segments.sh ./segments   # Europe-ish; weekly via cron
DOMAIN=cycly.example.org docker compose up -d
```

## Layout

| Path | What |
|---|---|
| `web/` | The app: Vite + TypeScript + MapLibre GL, no UI framework (about 241 KB gzipped in total) |
| `profiles/` | `cycly.brf.template` → `build.sh` → `cycly-{safe,balanced,fast}.brf` |
| `server/` | Zero-dependency Node proxy: caching, rate limiting, hides rider IPs from upstreams |
| `infra/` | Caddy, BRouter Dockerfile, docker-compose |
| `scripts/` | Weekly data refresh (BRouter segments) and Phase 2 vector-tile build |

## Tuning routing

Edit `profiles/cycly.brf.template`, then run `profiles/build.sh`. Paste a generated profile into brouter-web's *Customize profile* box to see the effect on real streets before deploying. See SPEC §5 for the cost model.

## Attribution

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). Basemap: OpenFreeMap / OpenMapTiles. Routing: BRouter. Search: Photon, Nominatim. Detail layer: CyclOSM. Keep the on-map attribution visible.
