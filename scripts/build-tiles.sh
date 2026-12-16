#!/usr/bin/env bash
# Phase 2: self-hosted vector tiles with a dedicated bike layer, as one PMTiles file
# per region (served from any static host / CDN, and downloadable for offline use).
# Requires Java 21. Weekly cron alongside update-segments.sh.
set -euo pipefail
REGION="${1:?e.g. netherlands}"           # Geofabrik extract name
OUT="${2:-./tiles}"
mkdir -p "$OUT" && cd "$OUT"
[ -f planetiler.jar ] || curl -fsSL -o planetiler.jar https://github.com/onthegomap/planetiler/releases/latest/download/planetiler.jar
# 1) basemap (OpenMapTiles schema, compatible with the OpenFreeMap styles)
java -Xmx4g -jar planetiler.jar --download --area="$REGION" --output="$REGION.pmtiles" --force
# 2) bike layer: a Planetiler custom-map YAML that keeps ways matching domain/infra.ts
#    (highway=cycleway, cycleway*=track|lane, bicycle_road, designated paths) and
#    amenity=bicycle_parking, with the cls attribute precomputed. See docs/SPEC.md §4.
java -Xmx2g -jar planetiler.jar generate-custom --schema=../scripts/bike-layer.yml --area="$REGION" --output="$REGION-bike.pmtiles" --force
echo "built $OUT/$REGION.pmtiles and $OUT/$REGION-bike.pmtiles"
