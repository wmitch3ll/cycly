import type { RouteOption } from '../domain/route';

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function routeToGpx(r: RouteOption, name: string): string {
  const pts = r.coords.map(([lon, lat], i) => {
    const e = r.ele[i];
    return `<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${e !== null ? `<ele>${e.toFixed(1)}</ele>` : ''}</trkpt>`;
  }).join('\n      ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Cycly" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${esc(name)}</name>
    <copyright author="OpenStreetMap contributors"><license>https://opendatacommons.org/licenses/odbl/</license></copyright>
  </metadata>
  <trk>
    <name>${esc(name)}</name>
    <trkseg>
      ${pts}
    </trkseg>
  </trk>
</gpx>`;
}

export function downloadText(text: string, filename: string, mime = 'application/gpx+xml') {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
