# Cycly: product and technical specification

Cycly is a privacy-first bike navigation app. It prefers protected bike lanes and quiet streets over the shortest line, and it shows every place nearby where you can lock up a bike. Everything runs on open data: OpenStreetMap, BRouter, Overpass and Photon/Nominatim. There are no accounts and no tracking.

**Status:** the web MVP in `web/` is built and typechecks. It was checked in a browser against mocked APIs (screens: idle, search, routes, details, parking, navigation, dark mode, desktop). Before launch, the routing profiles still need validating on a live BRouter (see §13).

---

## 1. Principles

1. **Low-stress beats short.** The router pays real cost for traffic exposure, so a protected track that's 10% longer wins over a busy arterial.
2. **Show the why.** Every route shows how much of it runs on each type of infrastructure, so riders can trust the ranking or overrule it.
3. **Private by construction.** Location is requested only when the rider asks for it. Trips are never stored or sent anywhere except the routing call. The server keeps no logs.
4. **Fast on a mid-range phone.** The full app is about 241 KB gzipped, map engine included, and its own code adds only about 23 KB to MapLibre. There's no UI framework, data loads per tile, and every response is cached.
5. **Open data only, credited properly** (§11).

## 2. Feature scope

| Area | MVP (v1, built) | Phase 2 |
|---|---|---|
| Map | Vector basemap (OpenFreeMap), Cycly bike-network overlay in 4 classes with dash patterns, optional CyclOSM-lite layer, location dot, light/dark/auto | Self-hosted PMTiles with bike layer baked in, 3D terrain hillshade |
| Routing | 1–3 ranked alternatives; Safest / Balanced / Fastest; long-press to set points; reverse; infra % + breakdown; elevation profile with map scrubbing; GPX export | Multi-stop routes, avoid-hills slider, round-trip generator, e-bike profile |
| Parking | All `amenity=bicycle_parking` with clustering, covered/public/secure filters, list sorted by distance from destination, you or the map centre; highlights parking along the route; detail card with "Route here" and "Fix on OSM" | Community occupancy reports (anonymous, k-anonymised), theft-risk hints, photo of spot (via Panoramax) |
| Search | Photon type-ahead biased to map centre; Nominatim fallback on Enter; "My location" | Offline geocoding pack, saved places (on device) |
| Navigation | Turn-by-turn banner with infra-aware instructions ("Turn left onto protected track"), off-route detection plus automatic reroute, optional voice, screen wake lock, `?sim` ride simulator | Background navigation (native), lane-level guidance, haptic turn cues for watch |
| Offline | Service worker: app shell, recently viewed tiles and bike data | Downloadable region packs (PMTiles + BRouter .rd5) in the native app, with offline routing |
| Platforms | Responsive PWA (bottom sheet on phones, side panel ≥900 px) | Capacitor iOS/Android shells from the same code |
| Later | — | Ride recording (opt-in, on-device), social features, Strava export |

## 3. Architecture

```
┌──────────────── Device (PWA / Capacitor) ─────────────────┐
│ UI (vanilla TS + tiny store)  ←→  MapLibre GL JS           │
│  search · plan sheet · parking · nav                       │
│ domain/: infra classifier · route analysis · parking model │
│ services/: brouter · overpass · geocode · gpx              │
│ Service worker: shell + tiles + bike-data cache            │
└───────────┬───────────────────────┬───────────────────────┘
            │ vector tiles          │ /brouter /overpass /photon
   OpenFreeMap (or own PMTiles)     ▼
                       ┌──────── Cycly edge (one VM) ────────┐
                       │ Caddy: TLS, static app, no logs     │
                       │ Node proxy: cache, rate-limit, hides│
                       │   rider IPs from upstreams          │
                       │ BRouter + Cycly profiles + .rd5     │
                       └──────┬──────────────────┬───────────┘
                              ▼                  ▼
                       Overpass mirrors     Photon / Nominatim
```

**Stack choices**

- **MapLibre GL JS.** Open source and vector-first. It does runtime styling, which theming needs, and it's the same engine used in native shells.
- **No UI framework.** The UI is a handful of panels, and a roughly 100-line observable store (`state.ts`) is enough. React would add about 45 KB and a render loop competing with the map on mid-range phones. A team that prefers React can wrap these modules without touching `domain/` or `services/`.
- **Capacitor rather than Flutter or React Native for mobile.** One codebase and one map engine, so the style is identical everywhere. Native plugins cover what a PWA can't: background geolocation, large offline packs on the filesystem, and keeping the screen awake. Flutter (`maplibre_gl`) is the fallback if WebView performance ever becomes a bottleneck. `domain/` ports directly.
- **BRouter.** It's the only open router with a fully scriptable cost model per way, node and elevation, which is exactly what "prefer bike infrastructure" needs. Its weekly segment builds also make freshness nearly free (§10).
- **Overpass for parking and the overlay in v1.** It returns live OSM data with full tags and needs no pipeline. Phase 2 moves both into self-hosted vector tiles.

## 4. Data model and OSM tag mapping

### Infrastructure classes (`web/src/domain/infra.ts`)

The same classifier powers the map overlay (full Overpass tags) and route analysis (BRouter `WayTags`), so the two can never disagree.

| Class | Matched when (first match wins) | Map style |
|---|---|---|
| `track`: protected | `highway=cycleway`; or `cycleway`, `cycleway:both`, `:left` or `:right` = `track`, `opposite_track` or `separate_track` | solid blue, thickest |
| `path`: shared path | `highway=path, footway, pedestrian, bridleway or track` **and** `bicycle=designated, yes or permissive` | dotted violet |
| `lane`: painted lane | any cycleway key = `lane`, `opposite_lane`, `buffered_lane` or `exclusive_lane` | dashed cyan |
| `quiet` | `bicycle_road=yes`, `cyclestreet=yes`; or residential, living_street or service with no limit above 50 km/h (unclassified roads only when a limit of 50 km/h or less is tagged) | solid amber, thin |
| `mixed` | tertiary roads; unclassified roads with no limit; sharrows; anything else | grey (routes only) |
| `busy` | primary, secondary or trunk, unless tagged 30 km/h or less; tertiary at 60 km/h or more | red (routes only) |

*Dedicated* = track + lane + path (the "% bike lanes" figure). *Low-stress* = dedicated + quiet.

### Parking (`web/src/domain/parking.ts`)

| Field | From OSM |
|---|---|
| `kind` | `bicycle_parking`: stands, safe_loops, bollard, anchors and two-tier become **stands**; lockers; shed; building (garage); wall_loops and ground_slots become **wheel benders**; rack; informal |
| `quality` | **secure** (lockers, shed, building, or `supervised=yes`) · **poor** (wheel benders, informal) · **good** (the rest) |
| `capacity` | `capacity` (integer) |
| `covered` | `covered=yes/no`; inferred yes for lockers, shed and building |
| `access` | `access`: yes, public, permissive or designated → public; customers or destination → customers; private, no, residents or permit → private; otherwise unknown |
| `fee`, `name`, `operator`, `opening_hours`, `lit` | same-name tags |

The query asks for nodes and ways (as centroids) of `amenity=bicycle_parking`, one request per z13 tile, **together with** the bike network, so each map area costs one Overpass request. After routing, a second query fetches parking within 120 m of the route (a polyline `around:`) and 450 m of the destination.

## 5. Routing profile (`profiles/cycly.brf.template`)

The core idea is that `costfactor` multiplies distance, and 1.0 is ideal:

```
costfactor = routeMult × (1 + stress_weight × STRESS + avoid_unpaved × SURFACE)
STRESS     = baseStress(highway class) × laneRelief × speedAdj × trafficAdj
```

| Way | baseStress | Cost at Safest (×2.2) | at Fastest (×0.3) |
|---|---|---|---|
| Cycleway / protected track | 0 | **1.00** | 1.00 |
| Bicycle street | 0.05 | 1.11 | 1.02 |
| Shared path (bikes designated) | 0.15 | 1.33 | 1.05 |
| Residential | 0.35 | 1.77 | 1.11 |
| Tertiary + painted lane | 1.4 × 0.45 | 2.39 | 1.19 |
| Secondary, no lane | 2.4 | 6.28 | 1.72 |
| Primary, 70 km/h, no lane | 3.6 × 1.5 | **12.9** | 2.62 |

The modifiers:

- **Lanes:** a painted lane multiplies stress by 0.45, sharrows by 0.85.
- **Speed:** a limit of 30 km/h or less multiplies it by 0.6; 60 km/h or more by 1.5.
- **Traffic:** BRouter's `estimated_traffic_class` 1–2 multiplies it by 0.7; 5–7 by 1.4.
- **Surface:** compacted gravel +0.15, cobbles +0.35, dirt, grass or gravel +0.8, each scaled by `avoid_unpaved`.
- **Signed routes:** ways on LCN, RCN, NCN or ICN routes get ×0.85 on Safest, ×0.9 on Balanced and ×1.0 on Fastest.
- **Hard rules:** motorways, `bicycle=no` and `use_sidepath` are blocked; riding the wrong way down a one-way is blocked unless `oneway:bicycle=no` or a contraflow lane exists; steps cost ×40; footways without bike access cost ×5 (walking the bike); cycle barriers +150, gates +40, signals +30.
- **Hills:** `uphillcost` is 70, 60 or 40 by mode.

**Generating options.** The client sends the profile for the chosen mode with `alternativeidx` 0, 1 and 2 in parallel. It analyses each result, drops near-duplicates (within 2% of the distance and 3 points of low-stress share), and ranks the rest:

- **Safest:** 0.7 × low-stress% + 0.5 × dedicated% − 40 × detour
- **Balanced:** 0.6 × low-stress% + 0.4 × dedicated% − 120 × detour
- **Fastest:** quickest first

The cards are labelled Recommended, Most bike lanes, Quickest or Alternative.

**Hosting.** On the public brouter.de server (for prototyping) the profile is uploaded once per session via `POST /brouter/profile`. If that's refused, Cycly falls back to the built-in `safety`, `trekking` or `fastbike` profile and tells the rider. Self-hosted servers ship the `.brf` files in `profiles2/` and set `VITE_BROUTER_HOSTED_PROFILES=true`.

**Tuning.** Edit the template, run `profiles/build.sh`, and check changes in brouter-web's profile editor against a fixed set of test trips per launch city (§13).

## 6. UI and UX

The design language is a map-first canvas with white or near-black surfaces and one signal-orange accent for actions and the destination. Infrastructure colours (blue, cyan, violet, amber) are reserved for meaning and are also encoded by dash pattern, so they still read for colour-blind riders. Targets are at least 44 px, numbers are tabular, and the system font loads instantly.

| Screen | Structure |
|---|---|
| **Map + plan** (`index.html`, `ui/search.ts`, `ui/plan.ts`) | Collapsed "Where to?" pill expands into From/To with a swap button. FABs for layers and locate. Bottom sheet with three snap points; peek shows the mode switch and one row ("8 places to lock up"). Long-press anywhere opens "Ride here / Start here". |
| **Route results** | Horizontal snap-scrolling route cards (time, distance, climb, infra bar, % bike lanes). **Start ride**, **Parking (n)** and **GPX** sit right under the cards so they're visible at peek. Below: low-stress %, climbing, turns; "Where you'll ride" bar with a per-class breakdown; elevation chart coloured by infrastructure, which moves a marker along the map route when scrubbed. |
| **Parking** (`ui/parking.ts`) | Panel with back button, distance anchor ("Nearest to Vondelpark Café"), filter chips (Covered, Public, Secure/lockers), and a list with quality icon, capacity, badges and distance. Tapping a map icon or list row opens a floating card: spaces, covered, distance, **Route here**, **Fix** (opens the OSM object). While a route is shown, parking away from it is dimmed. |
| **Navigation** (`nav.ts`) | High-contrast top banner (turn arrow, distance, "Turn left onto protected track", then the next turn), a bottom bar with ETA, time and distance left, voice toggle and End. Map tilts 45° and follows the heading. |
| **Desktop (≥900 px)** | The sheet becomes a 400 px left panel; the map gets the rest. |

## 7. Code structure

```
cycly/
├─ web/                       PWA (Vite + TypeScript + MapLibre)
│  ├─ index.html              app shell markup
│  ├─ public/                 manifest, icons, sw.js (offline)
│  └─ src/
│     ├─ config.ts            all endpoints (env-overridable)
│     ├─ state.ts             observable store + persisted prefs
│     ├─ main.ts              wiring: map, routing orchestration, location
│     ├─ nav.ts               turn-by-turn, off-route, voice, simulator
│     ├─ domain/              pure logic, portable to Flutter or a server
│     │  ├─ infra.ts          OSM tags → 6 classes (+ Overpass query)
│     │  ├─ route.ts          BRouter GeoJSON → RouteOption, turns, ranking
│     │  ├─ parking.ts        OSM tags → Parking, filters
│     │  └─ geo.ts            haversine, bearings, tiles, formatting
│     ├─ services/            network clients
│     │  ├─ brouter.ts        profile upload/fallback, parallel alternatives
│     │  ├─ overpass.ts       per-tile query, mirrors, route-corridor parking
│     │  ├─ geocode.ts        Photon type-ahead, Nominatim fallback, reverse
│     │  └─ gpx.ts            GPX 1.1 export with ODbL notice
│     ├─ map/overlays.ts      every Cycly layer; canvas-drawn icons and badges
│     ├─ map/data.ts          tile queue (2 concurrent, centre-first, deduped)
│     ├─ ui/                  search, sheet, plan, parking, layers, dom helpers
│     └─ styles/app.css       design tokens, light/dark, responsive
├─ profiles/                  BRouter profile template + build.sh → 3 .brf
├─ server/                    zero-dependency Node edge proxy (cache, privacy)
├─ infra/                     docker-compose, Caddyfile, BRouter Dockerfile
└─ scripts/                   update-segments.sh, build-tiles.sh, bike-layer.yml
```

## 8. Privacy

- **No accounts, analytics, ads or third-party SDKs.** Preferences (theme, mode, filters) live in `localStorage` only.
- **Location** is requested only when the rider taps locate, chooses "My location" or starts a ride. It's processed on the device; only the route endpoints go to the router.
- **Edge proxy:** upstream services see the server, not the rider. There are no access logs (Caddy `log discard`, proxy logs nothing). Rate-limit buckets are kept in memory for 60 s. Routes are `no-store`; only public map data (Overpass) is cached.
- **Headers:** `Referrer-Policy: no-referrer`, and a Permissions-Policy limiting geolocation to the app itself.
- **GPX export** happens entirely on the device.
- **Phase 2 occupancy reports** would be anonymous, without device IDs, rounded in time, and only published once at least k reports exist.

## 9. Offline

- **v1 (PWA):** the service worker caches the app shell (cache-first), map tiles and styles (stale-while-revalidate, up to 4,000 tiles), and the bike network and parking (network-first with cached fallback). Recently viewed areas therefore keep working with no signal. Routing needs a connection.
- **Phase 2 (Capacitor):** a "Download region" screen fetches a per-city **PMTiles** basemap plus bike layer (one file, served over HTTP range requests) and the matching **BRouter `.rd5`** segments (roughly 20–150 MB per 5° tile). Routing then runs on the device through BRouter's Java engine (as in its Android app), or the profile's logic ported to a WASM router. Packs are versioned and diff-checked weekly over Wi-Fi.

## 10. Deployment and data freshness

- **Prototype:** `npm run build`, then host `web/dist` on any static host. It uses public endpoints; keep traffic low and respect their usage policies.
- **Production (one 4 vCPU / 8 GB VM):** `infra/docker-compose.yml` runs Caddy (TLS, static app), the proxy and BRouter.
- **Weekly freshness, no planet pipeline needed:**
  - `scripts/update-segments.sh`, run from cron, re-downloads only `.rd5` segments that brouter.de has rebuilt. Segments come from the OSM planet roughly weekly.
  - The Overpass cache TTL is 24 h, so parking and lane edits show up within a day.
  - Phase 2: `scripts/build-tiles.sh` (Planetiler + `bike-layer.yml`) runs weekly from Geofabrik extracts and publishes PMTiles to object storage behind a CDN.
- **Scale-out:** run a private Overpass instance (or a small PostGIS + osm2pgsql table of parking) once traffic exceeds public-mirror etiquette. Run multiple BRouter replicas behind the proxy.

## 11. Legal and attribution

- **OpenStreetMap (ODbL 1.0):** "© OpenStreetMap contributors" linking to osm.org/copyright stays visible on the map at all times. The control is set to non-compact, and Cycly's own OSM-derived layer carries the notice too. GPX exports embed the ODbL licence. A database Cycly distributes, such as Phase 2 offline packs, is a derivative database and must be offered under ODbL.
- **OpenMapTiles schema / OpenFreeMap:** keep their attribution from the style.
- **CyclOSM:** credited when its layer is on.
- **BRouter** is MIT-licensed (credited in the attribution). **Photon:** Apache-2.0, data from OSM.
- **Public services:** follow the Nominatim usage policy (at most 1 request per second, no autocomplete; Cycly only calls it on explicit Enter) and keep a unique User-Agent. Self-host before any meaningful launch.
- **Disclaimer:** in-app copy should note that routes are suggestions, riders must obey local traffic law, and data may be incomplete.

## 12. Non-functional requirements

- **Performance:** about 241 KB gzipped in total. One Overpass request per z13 tile, two at a time, nearest the centre first, deduplicated for the session. Route segments are drawn per class from one GeoJSON source. Icons are drawn once on canvas. The app works without font downloads.
- **Accessibility:** colour is never the only cue (dash patterns, text labels and badges back it up). Search is an ARIA combobox with arrow-key navigation. Controls carry `aria-pressed` and `aria-checked`. Focus rings are visible, targets are at least 44 px, `prefers-reduced-motion` is honoured, and the nav banner is an `aria-live` region.
- **Sparse data:** BRouter still finds a route on roads. Cards show an honest "0% bike lanes", and the breakdown shows mixed or busy distance in grey and red. Missing tags count as "unknown" and are never presented as good. Wheel-bender spots are flagged as a poor lock-up. "Fix" links invite riders to improve OSM.

## 13. Before launch

1. **Validate the profiles** on a live BRouter, either by pasting them into brouter-web's profile editor or running `btools.expressions.IntegrityCheckProfile`, then route 20 benchmark trips per launch city and compare with local cyclists' choices. The app keeps working through the built-in profiles if a custom one fails.
2. Confirm the OpenFreeMap dark style URL (the app falls back to Liberty automatically).
3. Check how `voicehints` come back from your BRouter version with `timode=2`. The app falls back to deriving turns from geometry.
4. Self-host the proxy before public launch, and register a User-Agent with a contact address.
