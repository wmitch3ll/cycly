#!/usr/bin/env bash
# Downloads/refreshes BRouter routing segments covering a bounding box.
# brouter.de rebuilds segments from the OSM planet roughly weekly; run this from cron:
#   0 4 * * 1  REGION_BBOX="-10,35,30,60" /opt/cycly/scripts/update-segments.sh /opt/cycly/infra/segments && docker compose restart brouter
# REGION_BBOX = minLon,minLat,maxLon,maxLat
set -euo pipefail
OUT="${1:-./segments}"
BBOX="${REGION_BBOX:?set REGION_BBOX=minLon,minLat,maxLon,maxLat}"
BASE="${SEGMENTS_URL:-https://brouter.de/brouter/segments4}"
IFS=, read -r W S E N <<<"$BBOX"
mkdir -p "$OUT"
floor5() { python3 -c "import math,sys; print(int(math.floor(float(sys.argv[1])/5)*5))" "$1"; }
name() { local lon=$1 lat=$2; printf '%s%d_%s%d.rd5' "$([ "$lon" -lt 0 ] && echo W || echo E)" "${lon#-}" "$([ "$lat" -lt 0 ] && echo S || echo N)" "${lat#-}"; }
for ((lon=$(floor5 "$W"); lon<=$(floor5 "$E"); lon+=5)); do
  for ((lat=$(floor5 "$S"); lat<=$(floor5 "$N"); lat+=5)); do
    f=$(name "$lon" "$lat")
    echo "→ $f"
    # -z: only download when the server copy is newer
    curl -fsSL -z "$OUT/$f" -o "$OUT/$f.tmp" "$BASE/$f" && mv "$OUT/$f.tmp" "$OUT/$f" || { rm -f "$OUT/$f.tmp"; echo "  (no data or unchanged)"; }
  done
done
echo "segments up to date in $OUT"
