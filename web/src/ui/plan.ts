// Plan panel: mode switch, idle state, route cards, infrastructure breakdown, elevation.
import { INFRA_LABEL, INFRA_ORDER, type InfraClass } from '../domain/infra';
import { fmtDist, fmtDuration, haversine, type LngLat } from '../domain/geo';
import { passesFilter } from '../domain/parking';
import type { Mode, RouteOption } from '../domain/route';
import { get, set, subscribe, selectedRoute } from '../state';
import { $, esc, ICON } from './dom';
import { setPeek, snapTo, currentSnap } from './sheet';

interface Opts {
  start: () => void;
  gpx: () => void;
  openParking: () => void;
  retry: () => void;
  scrub: (ll: LngLat | null) => void;
  center: () => LngLat;
}

const cssVar = (c: InfraClass) => `var(--${c})`;

function bar(r: RouteOption, big = false) {
  return `<div class="bar${big ? ' big' : ''}" aria-hidden="true">${INFRA_ORDER.filter((c) => r.breakdown[c] > 0)
    .map((c) => `<span style="width:${((r.breakdown[c] / r.distance) * 100).toFixed(2)}%;background:${cssVar(c)}"></span>`).join('')}</div>`;
}

function card(r: RouteOption, i: number, sel: boolean) {
  return `<button class="rcard" aria-pressed="${sel}" data-i="${i}" aria-label="${esc(r.label)} route, ${fmtDuration(r.duration)}, ${fmtDist(r.distance)}, ${r.dedicatedPct}% on bike infrastructure">
    <span class="tag">${esc(r.label)}</span>
    <span class="time num">${fmtDuration(r.duration)}</span>
    <span class="meta num">${fmtDist(r.distance)} · ↑ ${Math.round(r.ascent)} m</span>
    ${bar(r)}
    <span class="pct num"><i></i>${r.dedicatedPct}% bike lanes & paths</span>
  </button>`;
}

function details(r: RouteOption) {
  const rows = INFRA_ORDER.filter((c) => r.breakdown[c] > 0).map((c) => {
    const m = r.breakdown[c];
    return `<div class="brow"><i style="background:${cssVar(c)}"></i><span>${INFRA_LABEL[c]}</span>
      <span class="km num">${fmtDist(m)}</span><span class="p num">${Math.round((m / r.distance) * 100)}%</span></div>`;
  }).join('');
  const hasEle = r.ele.some((e) => e !== null);
  return `
    <div class="stats">
      <div class="stat"><b class="num">${r.lowStressPct}%</b><small>Low-stress</small></div>
      <div class="stat"><b class="num">${Math.round(r.ascent)} m</b><small>Climbing</small></div>
      <div class="stat"><b class="num">${Math.max(0, r.turns.length - 2)}</b><small>Turns</small></div>
    </div>
    <div class="sect">Where you'll ride</div>
    ${bar(r, true)}
    <div class="breakdown">${rows}</div>
    ${hasEle ? '<div class="sect">Elevation</div><div class="elev" id="elev"></div>' : ''}`;
}

function drawElevation(r: RouteOption, host: HTMLElement, scrub: (ll: LngLat | null) => void) {
  const pts = r.ele.map((e, i) => [r.cum[i], e] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return;
  const W = host.clientWidth || 340, H = 96, padB = 18, strip = 5;
  const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
  const span = Math.max(20, hi - lo);
  const x = (d: number) => (d / r.distance) * W;
  const y = (e: number) => 6 + (1 - (e - lo) / span) * (H - padB - strip - 12);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  const base = H - padB - strip - 2;
  const stripRects = r.segments.map((s) =>
    `<rect x="${x(r.cum[s.from]).toFixed(1)}" y="${H - padB - strip}" width="${Math.max(0.5, x(r.cum[s.to]) - x(r.cum[s.from])).toFixed(1)}" height="${strip}" fill="${cssVar(s.cls)}"/>`).join('');
  host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Elevation from ${Math.round(lo)} to ${Math.round(hi)} metres">
    <defs><linearGradient id="eg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>
    <path d="${line}L${W},${base}L0,${base}Z" fill="url(#eg)"/>
    <path d="${line}" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-linejoin="round"/>
    ${stripRects}
    <line id="eCur" y1="0" y2="${H - padB}" stroke="var(--ink)" stroke-width="1.5" opacity="0"/>
    <text class="ax" x="0" y="${H - 3}">0</text>
    <text class="ax" x="${W}" y="${H - 3}" text-anchor="end">${fmtDist(r.distance)}</text>
    <text class="ax" x="${W}" y="12" text-anchor="end">${Math.round(hi)} m</text>
    <text class="ax" x="${W}" y="${base - 2}" text-anchor="end">${Math.round(lo)} m</text>
  </svg><div class="tip" hidden></div>`;
  const svg = host.querySelector('svg')!, cur = host.querySelector('#eCur')!, tip = host.querySelector('.tip') as HTMLElement;
  const move = (e: PointerEvent) => {
    const rect = svg.getBoundingClientRect();
    const d = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * r.distance;
    let i = r.cum.findIndex((c) => c >= d);
    if (i < 0) i = r.cum.length - 1;
    const px = (d / r.distance) * rect.width;
    cur.setAttribute('x1', String(x(d))); cur.setAttribute('x2', String(x(d))); cur.setAttribute('opacity', '1');
    tip.hidden = false; tip.style.left = `${px}px`;
    tip.textContent = `${fmtDist(d)} · ${r.ele[i] !== null ? Math.round(r.ele[i]!) + ' m' : ''}`;
    scrub(r.coords[i]);
  };
  const leave = () => { cur.setAttribute('opacity', '0'); tip.hidden = true; scrub(null); };
  svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', leave);
  svg.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') leave(); });
}

export function nearbyParkingCount(anchor: LngLat, radius: number) {
  const s = get();
  let n = 0;
  for (const p of s.parking.values()) if (passesFilter(p, s.filter) && haversine(anchor, [p.lon, p.lat]) <= radius) n++;
  return n;
}

export function initPlan(o: Opts) {
  const host = $('planContent');
  const modeSeg = $('modeSeg');

  modeSeg.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button[data-v]') as HTMLElement | null;
    if (b) set({ mode: b.dataset.v as Mode });
  });

  const measurePeek = () => {
    if ($('planPanel').hidden) return;
    const sheet = $('sheet').getBoundingClientRect();
    const end = host.querySelector('[data-peek]') ?? modeSeg;
    setPeek(Math.round(end.getBoundingClientRect().bottom - sheet.top + 14));
  };

  const render = () => {
    const s = get();
    modeSeg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === s.mode)));
    if (s.panel !== 'plan') return;

    if (!s.to) {
      const anchor = s.me?.ll ?? o.center();
      const n = nearbyParkingCount(anchor, 500);
      host.innerHTML = `
        <p class="hint">Search above, or press and hold the map to drop a pin.</p>
        <button class="row-btn" id="pkRow" data-peek><span class="big num">${n}</span>
          <span><b>Places to lock up</b><small>within 500 m of ${s.me ? 'you' : 'the map centre'}</small></span><span class="chev">${ICON.chev}</span></button>
        <div class="sect">On the map</div>
        <div class="legend">${INFRA_ORDER.slice(0, 4).map((c) => `<span><i class="sw ${c}" style="color:${cssVar(c)}"></i>${INFRA_LABEL[c]}</span>`).join('')}</div>`;
      host.querySelector('#pkRow')!.addEventListener('click', o.openParking);
    } else if (s.routing) {
      host.innerHTML = `<div class="skel" data-peek aria-label="Finding routes"><div></div><div></div></div>`;
    } else if (s.routeError) {
      host.innerHTML = `<div class="err" data-peek>${esc(s.routeError)}</div><div class="actions"><button class="btn" id="retry">Try again</button></div>`;
      host.querySelector('#retry')!.addEventListener('click', o.retry);
    } else if (s.routes.length) {
      const r = selectedRoute()!;
      const pk = nearbyParkingCount(r.coords[r.coords.length - 1], 300);
      host.innerHTML = `
        <div class="routes" id="routeCards">${s.routes.map((x, i) => card(x, i, i === s.selected)).join('')}</div>
        <div class="actions" data-peek>
          <button class="btn primary" id="startBtn">${ICON.go}Start ride</button>
          <button class="btn" id="pkBtn" aria-label="Bike parking at destination">${ICON.p}<span class="num">${pk}</span></button>
          <button class="btn" id="gpxBtn" aria-label="Export GPX">${ICON.dl}GPX</button>
        </div>
        ${details(r)}`;

      host.querySelector('#routeCards')!.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest('.rcard') as HTMLElement | null;
        if (b) set({ selected: +b.dataset.i! });
      });
      host.querySelector('#startBtn')!.addEventListener('click', o.start);
      host.querySelector('#gpxBtn')!.addEventListener('click', o.gpx);
      host.querySelector('#pkBtn')!.addEventListener('click', o.openParking);
      const el = host.querySelector('#elev') as HTMLElement | null;
      if (el) requestAnimationFrame(() => drawElevation(r, el, o.scrub));
    } else {
      host.innerHTML = '';
    }
    requestAnimationFrame(measurePeek);
  };

  subscribe(['mode', 'to', 'routes', 'selected', 'routing', 'routeError', 'panel'], (s, ch) => {
    render();
    if (ch.has('routes') && s.routes.length && currentSnap() === 'peek') snapTo('peek');
  });
  // Parking counts update as data streams in — cheap re-render only when idle
  let t = 0;
  subscribe(['parking', 'filter', 'me'], (s) => {
    if (s.routing || s.panel !== 'plan') return;
    clearTimeout(t);
    t = window.setTimeout(() => {
      const row = host.querySelector('#pkRow .big, #pkBtn .num');
      if (!row) return;
      const anchor = s.to ? (selectedRoute()?.coords.at(-1) ?? s.to.lngLat) : s.me?.ll ?? o.center();
      row.textContent = String(nearbyParkingCount(anchor, s.to ? 300 : 500));
    }, 250);
  });
  render();
  return { render };
}
