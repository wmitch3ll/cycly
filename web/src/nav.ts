// Turn-by-turn navigation: snaps GPS fixes to the route, announces the next turn,
// detects going off-route and reroutes. All processing is on-device.
import type { Map as MLMap } from 'maplibre-gl';
import { INFRA_LABEL } from './domain/infra';
import { fmtDist, fmtDuration, pointToSegment, bearing, type LngLat } from './domain/geo';
import { TURN_TEXT, type RouteOption, type Turn } from './domain/route';
import { get, set, selectedRoute } from './state';
import { $, ICON, turnIcon, esc } from './ui/dom';

interface Opts { map: MLMap; reroute: (from: LngLat) => void; stopWatch: () => void; }

let opts: Opts;
let route: RouteOption | null = null;
let lastIdx = 0;
let offCount = 0;
let spoken = new Set<string>();
let wakeLock: { release: () => Promise<void> } | null = null;
let simTimer = 0;

const onto = (t: Turn) => (t.type === 'arrive' ? '' : t.type === 'depart' ? `on ${INFRA_LABEL[t.onto].toLowerCase()}` : `onto ${INFRA_LABEL[t.onto].toLowerCase()}`);
const instruction = (t: Turn) =>
  t.type === 'roundabout' && t.exit ? `At the roundabout, take exit ${t.exit}` : `${TURN_TEXT[t.type]} ${onto(t)}`.trim();

function say(text: string) {
  if (!get().voice || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}

export function initNav(o: Opts) { opts = o; }

export async function startNav() {
  route = selectedRoute();
  if (!route) return;
  lastIdx = 0; offCount = 0; spoken = new Set();
  set({ navigating: true });
  document.body.classList.add('navigating');
  $('navTop').hidden = false;
  $('navBottom').hidden = false;
  try { wakeLock = await (navigator as unknown as { wakeLock: { request: (t: string) => Promise<typeof wakeLock> } }).wakeLock?.request('screen'); } catch { /* optional */ }
  render(0, route.coords[0]);
  opts.map.easeTo({ center: route.coords[0], zoom: 17, pitch: 45, duration: 800 });
  if (new URLSearchParams(location.search).has('sim')) simulate();
}

export function stopNav() {
  clearInterval(simTimer);
  route = null;
  set({ navigating: false });
  document.body.classList.remove('navigating');
  $('navTop').hidden = true;
  $('navBottom').hidden = true;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  opts.map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
  opts.stopWatch();
}

/** Called for every position fix while navigating */
export function onFix(ll: LngLat, heading: number | null) {
  if (!route) return;
  const c = route.coords;
  // search a window ahead of the last match (riders don't teleport), then fall back to all
  let best = { i: lastIdx, d: Infinity, t: 0 };
  const scan = (a: number, b: number) => {
    for (let i = Math.max(0, a); i < Math.min(c.length - 1, b); i++) {
      const { d, t } = pointToSegment(ll, c[i], c[i + 1]);
      if (d < best.d) best = { i, d, t };
    }
  };
  scan(lastIdx - 5, lastIdx + 400);
  if (best.d > 60) scan(0, c.length - 1);

  if (best.d > 35) {
    if (++offCount >= 3) {
      offCount = 0;
      say('Recalculating');
      opts.reroute(ll);
      return;
    }
  } else offCount = 0;

  lastIdx = best.i;
  const along = route.cum[best.i] + (route.cum[best.i + 1] - route.cum[best.i]) * best.t;
  render(along, ll);
  const brg = heading ?? bearing(c[best.i], c[Math.min(c.length - 1, best.i + 1)]);
  opts.map.easeTo({ center: ll, bearing: brg, zoom: 17, pitch: 45, duration: 900 });
}

/** Swap in a fresh route after a reroute without leaving navigation */
export function replaceNavRoute() {
  route = selectedRoute();
  lastIdx = 0;
  spoken = new Set();
}

function render(along: number, _ll: LngLat) {
  if (!route) return;
  const next = route.turns.find((t) => t.at > along + 5) ?? route.turns[route.turns.length - 1];
  const after = route.turns.find((t) => t.at > next.at + 5);
  const dist = Math.max(0, next.at - along);
  const remaining = Math.max(0, route.distance - along);
  const remainingTime = route.duration * (remaining / route.distance);
  const eta = new Date(Date.now() + remainingTime * 1000);

  $('navTop').innerHTML = `
    <div class="arrow">${turnIcon(next.type)}</div>
    <div class="d num">${fmtDist(dist)}</div>
    <div class="t">${esc(instruction(next))}</div>
    ${after && next.type !== 'arrive' ? `<div class="then">Then ${turnIcon(after.type)} ${esc(instruction(after))}</div>` : ''}`;
  const v = get().voice;
  $('navBottom').innerHTML = `
    <div><div class="eta num">${eta.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
    <small class="num">${fmtDuration(remainingTime)} · ${fmtDist(remaining)}</small></div>
    <div class="sp">
      <button class="btn" id="voiceBtn" aria-pressed="${v}" aria-label="Voice guidance ${v ? 'on' : 'off'}">${v ? ICON.sound : ICON.mute}</button>
      <button class="btn end" id="endBtn">End</button>
    </div>`;
  $('endBtn').onclick = stopNav;
  $('voiceBtn').onclick = () => { set({ voice: !get().voice }); render(along, _ll); };

  // Voice prompts at 150 m and 30 m before each turn, and on arrival
  const key = (tag: string) => `${next.idx}-${tag}`;
  if (next.type === 'arrive' && dist < 25 && !spoken.has(key('arr'))) {
    spoken.add(key('arr'));
    say('You have arrived');
  } else if (dist < 150 && dist > 60 && !spoken.has(key('far'))) {
    spoken.add(key('far'));
    say(`In ${Math.round(dist / 10) * 10} metres, ${instruction(next)}`);
  } else if (dist <= 30 && !spoken.has(key('near'))) {
    spoken.add(key('near'));
    say(instruction(next));
  }
}

/** ?sim in the URL: ride the route at ~20 km/h — for demos and testing on desktop */
function simulate() {
  if (!route) return;
  let d = 0;
  const r = route;
  clearInterval(simTimer);
  simTimer = window.setInterval(() => {
    d += 5.5;
    if (d >= r.distance) { clearInterval(simTimer); return; }
    const i = Math.max(0, r.cum.findIndex((c) => c > d) - 1);
    const f = (d - r.cum[i]) / Math.max(0.01, r.cum[i + 1] - r.cum[i]);
    const ll: LngLat = [r.coords[i][0] + (r.coords[i + 1][0] - r.coords[i][0]) * f, r.coords[i][1] + (r.coords[i + 1][1] - r.coords[i][1]) * f];
    set({ me: { ll, acc: 5, heading: null } });
    onFix(ll, null);
  }, 1000);
}
