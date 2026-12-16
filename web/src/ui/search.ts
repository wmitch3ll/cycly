// From / To search with type-ahead (Photon), keyboard support and Nominatim fallback.
import { suggest, searchNominatim, type Place } from '../services/geocode';
import type { LngLat } from '../domain/geo';
import { get, subscribe } from '../state';
import { $, esc, ICON, toast } from './dom';

type Field = 'from' | 'to';
interface Opts {
  near: () => LngLat;
  pick: (field: Field, place: Place | null) => void; // null = My location
  swap: () => void;
  clear: () => void;
}

const MY_LOCATION = Symbol('me');
type Item = Place | typeof MY_LOCATION;

export function initSearch(o: Opts) {
  const form = $<HTMLFormElement>('search');
  const list = $<HTMLUListElement>('suggest');
  const inputs: Record<Field, HTMLInputElement> = { from: $('fromInput') as HTMLInputElement, to: $('toInput') as HTMLInputElement };
  let active: Field | null = null;
  let items: Item[] = [];
  let sel = -1;
  let ctrl: AbortController | null = null;
  let timer = 0;

  const expanded = () => !!get().to || active !== null;
  const syncLayout = () => {
    const ex = expanded();
    form.classList.toggle('collapsed', !ex);
    document.body.classList.toggle('expanded', ex);
    $('clearBtn').hidden = !get().to;
  };

  const render = (loading = false) => {
    if (!active) { list.hidden = true; return; }
    const rows = items.map((it, i) => {
      const me = it === MY_LOCATION;
      const name = me ? 'My location' : it.name;
      const detail = me ? 'Uses your device location, only while planning' : it.detail;
      return `<li role="option" id="sg${i}" aria-selected="${i === sel}" data-i="${i}">
        <span class="ico">${me ? ICON.me : ICON.pin}</span><span><b>${esc(name)}</b><small>${esc(detail)}</small></span></li>`;
    }).join('');
    const q = inputs[active].value.trim();
    list.innerHTML = rows || (q.length > 1 ? `<li class="empty">${loading ? 'Searching…' : 'No places found. Press Enter to search wider.'}</li>` : '');
    list.hidden = !list.innerHTML;
    inputs[active].setAttribute('aria-activedescendant', sel >= 0 ? `sg${sel}` : '');
  };

  const baseItems = (f: Field): Item[] => (f === 'from' || get().from ? [MY_LOCATION] : []);

  const query = (f: Field) => {
    const q = inputs[f].value.trim();
    clearTimeout(timer);
    ctrl?.abort();
    if (q.length < 2) { items = baseItems(f); sel = -1; render(); return; }
    timer = window.setTimeout(async () => {
      ctrl = new AbortController();
      render(true);
      try {
        items = [...await suggest(q, o.near(), ctrl.signal)];
        if (f === 'from') items.unshift(MY_LOCATION);
        sel = items.length ? (f === 'from' ? 1 : 0) : -1;
        if (sel >= items.length) sel = 0;
        render();
      } catch (e) {
        if ((e as Error).name !== 'AbortError') { items = []; render(); }
      }
    }, 220);
  };

  const choose = (i: number) => {
    const f = active;
    const it = items[i];
    if (!f || !it) return;
    const place = it === MY_LOCATION ? null : it;
    inputs[f].value = place ? place.name : '';
    close();
    o.pick(f, place);
  };

  const close = () => {
    active = null;
    items = [];
    sel = -1;
    list.hidden = true;
    for (const i of Object.values(inputs)) i.blur();
    syncLayout();
  };

  (Object.keys(inputs) as Field[]).forEach((f) => {
    const el = inputs[f];
    el.setAttribute('role', 'combobox');
    el.setAttribute('aria-controls', 'suggest');
    el.setAttribute('aria-autocomplete', 'list');
    el.addEventListener('focus', () => {
      active = f;
      syncLayout();
      el.select();
      query(f);
    });
    el.addEventListener('input', () => query(f));
    el.addEventListener('keydown', async (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        render();
      } else if (e.key === 'Escape') {
        restore();
        close();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (sel >= 0) return choose(sel);
        const q = el.value.trim();
        if (q.length < 2) return;
        try {
          items = await searchNominatim(q);
          sel = items.length ? 0 : -1;
          render();
          if (!items.length) toast('Nothing found for that search');
        } catch { toast('Search is unavailable right now'); }
      }
    });
  });

  // Mouse/touch picks: pointerdown so the input's blur doesn't eat the tap
  list.addEventListener('pointerdown', (e) => {
    const li = (e.target as HTMLElement).closest('li[data-i]') as HTMLElement | null;
    if (!li) return;
    e.preventDefault();
    choose(+li.dataset.i!);
  });

  const restore = () => {
    const s = get();
    inputs.from.value = s.from?.name ?? '';
    inputs.to.value = s.to?.name ?? '';
  };

  document.addEventListener('pointerdown', (e) => {
    if (active && !(e.target as HTMLElement).closest('.top')) { restore(); close(); }
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  $('swapBtn').addEventListener('click', o.swap);
  $('clearBtn').addEventListener('click', () => { o.clear(); syncLayout(); });

  subscribe(['from', 'to'], () => { if (!active) restore(); syncLayout(); });
  syncLayout();
}
