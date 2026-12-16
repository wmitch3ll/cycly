// Bottom sheet with three snap points (peek / half / full), dragged by the handle
// or by the body when it's scrolled to the top. Becomes a static side panel on desktop.
import { $ } from './dom';

export type Snap = 'peek' | 'half' | 'full';
const sheet = () => $('sheet');
const desktop = () => matchMedia('(min-width: 900px)').matches;

let peekPx = 150;
let current: Snap = 'peek';

function heightFor(s: Snap): number {
  const full = sheet().getBoundingClientRect().height;
  if (s === 'full') return full;
  if (s === 'half') return Math.min(full, Math.round(innerHeight * 0.52));
  return peekPx;
}

export function snapTo(s: Snap) {
  current = s;
  const el = sheet();
  el.dataset.snap = s;
  if (desktop()) {
    document.documentElement.style.setProperty('--sheet-h', '0px');
    el.style.transform = '';
    return;
  }
  const h = heightFor(s);
  el.style.transform = `translateY(${el.getBoundingClientRect().height - h}px)`;
  // Map controls / toasts / floating cards sit above the sheet, capped so they never fly off screen
  document.documentElement.style.setProperty('--sheet-h', `${Math.min(h, innerHeight * 0.52)}px`);
  if (s === 'peek') $('sheetBody').scrollTop = 0;
}

/** Peek height follows content: the mode switch plus whatever the first block needs */
export function setPeek(px: number) {
  peekPx = px;
  if (current === 'peek') snapTo('peek');
}

export const currentSnap = () => current;

export function initSheet() {
  const el = sheet();
  const body = $('sheetBody');
  let startY = 0, startT = 0, dragging = false, lastY = 0, lastT = 0, v = 0;
  const translate = () => new DOMMatrix(getComputedStyle(el).transform).m42;

  const down = (e: PointerEvent) => {
    if (desktop()) return;
    const fromBody = (e.currentTarget as HTMLElement) === body;
    if (fromBody && (current !== 'full' ? false : body.scrollTop > 0)) return;
    if (fromBody && current !== 'full' && (e.target as HTMLElement).closest('button, a, input, .routes, .elev, .chips')) return;
    dragging = false;
    startY = lastY = e.clientY;
    startT = translate();
    lastT = performance.now();
    const move = (ev: PointerEvent) => {
      const dy = ev.clientY - startY;
      if (!dragging && Math.abs(dy) < 6) return;
      if (!dragging && fromBody && current === 'full' && dy < 0) return; // let it scroll
      if (!dragging) { dragging = true; el.classList.add('dragging'); el.setPointerCapture(ev.pointerId); }
      const now = performance.now();
      v = (ev.clientY - lastY) / Math.max(1, now - lastT);
      lastY = ev.clientY; lastT = now;
      const max = el.getBoundingClientRect().height - peekPx;
      el.style.transform = `translateY(${Math.max(0, Math.min(max, startT + dy))}px)`;
    };
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      if (!dragging) return;
      el.classList.remove('dragging');
      const visible = el.getBoundingClientRect().height - translate();
      const options: Snap[] = ['peek', 'half', 'full'];
      let target: Snap;
      if (v < -0.5) target = current === 'peek' ? 'half' : 'full';
      else if (v > 0.5) target = current === 'full' ? 'half' : 'peek';
      else target = options.reduce((a, b) => (Math.abs(heightFor(b) - visible) < Math.abs(heightFor(a) - visible) ? b : a));
      snapTo(target);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };
  $('grab').addEventListener('pointerdown', down);
  body.addEventListener('pointerdown', down);
  $('grab').addEventListener('click', () => snapTo(current === 'peek' ? 'half' : 'peek'));
  addEventListener('resize', () => snapTo(current));
  snapTo('peek');
}
