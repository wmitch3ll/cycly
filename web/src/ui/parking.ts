// Parking list panel + floating detail card + long-press menu.
import { KIND_LABEL, passesFilter, type Parking, type ParkingFilter } from '../domain/parking';
import { fmtDist, haversine, type LngLat } from '../domain/geo';
import { get, set, subscribe, selectedRoute } from '../state';
import { $, esc, ICON } from './dom';
import { snapTo, setPeek } from './sheet';

interface Opts {
  center: () => LngLat;
  focus: (p: Parking) => void;
  routeTo: (ll: LngLat, name: string) => void;
}

const CHIPS: [keyof ParkingFilter, string][] = [['covered', 'Covered'], ['publicOnly', 'Public'], ['secure', 'Secure / lockers']];
const ACCESS_LABEL = { public: 'Public', customers: 'Customers only', private: 'Private', unknown: 'Access unknown' };

function anchor(o: Opts): { ll: LngLat; label: string; short: string } {
  const s = get();
  const r = selectedRoute();
  if (r) return { ll: r.coords[r.coords.length - 1], label: `to ${s.to?.name ?? 'your destination'}`, short: 'To destination' };
  if (s.me) return { ll: s.me.ll, label: 'to you', short: 'From you' };
  return { ll: o.center(), label: 'to the map centre', short: 'From centre' };
}

const pico = (p: Parking) => `<span class="pico ${p.quality === 'good' ? '' : p.quality}" aria-hidden="true">P</span>`;

function badges(p: Parking) {
  const b: string[] = [];
  if (p.secure) b.push('<span class="badge good">Secure</span>');
  if (p.covered) b.push('<span class="badge good">Covered</span>');
  if (p.access !== 'unknown') b.push(`<span class="badge">${ACCESS_LABEL[p.access]}</span>`);
  if (p.fee) b.push('<span class="badge">Fee</span>');
  if (p.quality === 'poor') b.push('<span class="badge">Wheel-only hold</span>');
  return `<div class="badges">${b.join('')}</div>`;
}

export function initParking(o: Opts) {
  const host = $('parkingPanel');
  const plan = $('planPanel');

  const render = () => {
    const s = get();
    plan.hidden = s.panel !== 'plan';
    host.hidden = s.panel !== 'parking';
    if (s.panel !== 'parking') return;
    const a = anchor(o);
    const list = [...s.parking.values()]
      .filter((p) => passesFilter(p, s.filter))
      .map((p) => ({ p, d: haversine(a.ll, [p.lon, p.lat]) }))
      .filter((x) => x.d < 2500)
      .sort((x, y) => x.d - y.d)
      .slice(0, 80);
    host.innerHTML = `
      <div class="phead"><button class="iconbtn" id="pkBack" aria-label="Back">${ICON.back}</button>
        <div><h2>Bike parking</h2><small>Nearest ${esc(a.label)}</small></div></div>
      <div class="chips" role="group" aria-label="Filters">${CHIPS.map(([k, l]) =>
        `<button class="chip" data-k="${k}" aria-pressed="${s.filter[k]}">${l}</button>`).join('')}</div>
      ${list.length ? `<ul class="plist">${list.map(({ p, d }) => `
        <li data-id="${esc(p.id)}" tabindex="0" role="button">${pico(p)}
          <span><b>${esc(p.name || KIND_LABEL[p.kind])}</b>
          <small>${p.capacity !== null ? `${p.capacity} bikes · ` : ''}${esc(p.name ? KIND_LABEL[p.kind] : ACCESS_LABEL[p.access])}</small>
          ${badges(p)}</span>
          <span class="dist num">${fmtDist(d)}</span></li>`).join('')}</ul>`
        : `<p class="hint">No matching parking found nearby yet. Zoom in or move the map to load more${Object.values(s.filter).some(Boolean) ? ', or loosen the filters' : ''}.</p>`}`;
    requestAnimationFrame(() => {
      const chips = host.querySelector('.chips');
      if (chips) setPeek(Math.round(chips.getBoundingClientRect().bottom - $('sheet').getBoundingClientRect().top + 10));
    });
    host.querySelector('#pkBack')!.addEventListener('click', () => set({ panel: 'plan' }));
    host.querySelector('.chips')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('.chip') as HTMLElement | null;
      if (!b) return;
      const k = b.dataset.k as keyof ParkingFilter;
      set({ filter: { ...get().filter, [k]: !get().filter[k] } });
    });
    const open = (e: Event) => {
      const li = (e.target as HTMLElement).closest('li[data-id]') as HTMLElement | null;
      const p = li && get().parking.get(li.dataset.id!);
      if (p) { o.focus(p); showParkingCard(p, o); snapTo('peek'); }
    };
    host.querySelector('.plist')?.addEventListener('click', open);
    host.querySelector('.plist')?.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') open(e); });
  };

  let t = 0;
  subscribe(['panel', 'filter', 'routes', 'selected'], render);
  subscribe(['parking', 'me'], () => { clearTimeout(t); t = window.setTimeout(render, 300); });
  render();
}

export function closeFloat() { $('floatCard').hidden = true; }

export function showParkingCard(p: Parking, o: Opts) {
  const a = anchor(o);
  const el = $('floatCard');
  const osmUrl = `https://www.openstreetmap.org/${p.id[0] === 'n' ? 'node' : 'way'}/${p.id.slice(1)}`;
  el.innerHTML = `
    <button class="iconbtn x" aria-label="Close">${ICON.x}</button>
    <h3>${esc(p.name || KIND_LABEL[p.kind])}</h3>
    <div class="sub">${esc(p.name ? KIND_LABEL[p.kind] : '')}${p.operator ? ` · ${esc(p.operator)}` : ''}</div>
    ${badges(p)}
    <div class="facts">
      <div><b class="num">${p.capacity ?? '—'}</b><small>Spaces</small></div>
      <div><b>${p.covered === null ? '?' : p.covered ? 'Yes' : 'No'}</b><small>Covered</small></div>
      <div><b class="num">${fmtDist(haversine(a.ll, [p.lon, p.lat]))}</b><small>${a.short}</small></div>
    </div>
    ${p.openingHours ? `<div class="sub" style="margin:-4px 0 12px">Hours: ${esc(p.openingHours)}</div>` : ''}
    <div class="btns">
      <button class="btn primary" id="pkGo">${ICON.go}Route here</button>
      <a class="btn" href="${osmUrl}" target="_blank" rel="noopener" aria-label="View or fix on OpenStreetMap">${ICON.osm}Fix</a>
    </div>`;
  el.hidden = false;
  el.querySelector('.x')!.addEventListener('click', closeFloat);
  el.querySelector('#pkGo')!.addEventListener('click', () => {
    closeFloat();
    o.routeTo([p.lon, p.lat], p.name || KIND_LABEL[p.kind]);
  });
}

export function showPointMenu(label: string, onTo: () => void, onFrom: () => void) {
  const el = $('floatCard');
  el.innerHTML = `
    <button class="iconbtn x" aria-label="Close">${ICON.x}</button>
    <h3>${esc(label)}</h3><div class="sub">Dropped pin</div>
    <div class="btns" style="margin-top:14px">
      <button class="btn primary" id="ptTo">${ICON.go}Ride here</button>
      <button class="btn" id="ptFrom">Start here</button>
    </div>`;
  el.hidden = false;
  el.querySelector('.x')!.addEventListener('click', closeFloat);
  el.querySelector('#ptTo')!.addEventListener('click', () => { closeFloat(); onTo(); });
  el.querySelector('#ptFrom')!.addEventListener('click', () => { closeFloat(); onFrom(); });
}
