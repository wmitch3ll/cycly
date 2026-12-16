import type { TurnType } from '../domain/route';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Escape text before it joins an HTML string (all OSM / API data goes through this) */
export const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

let toastTimer = 0;
export function toast(msg: string, ms = 3200) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (t.hidden = true), ms);
}

export const ICON = {
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  me: '<svg viewBox="0 0 24 24"><path d="M3 11l18-8-8 18-2-8-8-2z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  go: '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  dl: '<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14"/></svg>',
  p: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M10 16V8h3a2.5 2.5 0 0 1 0 5h-3"/></svg>',
  sound: '<svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6L8 10H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/></svg>',
  mute: '<svg viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6L8 10H4z"/><path d="M17 10l4 4m0-4l-4 4"/></svg>',
  flag: '<svg viewBox="0 0 24 24"><path d="M6 21V4m0 0h10l-2 4 2 4H6"/></svg>',
  osm: '<svg viewBox="0 0 24 24"><path d="M4 20l4-1 11-11-3-3L5 16l-1 4z"/></svg>',
};

/** Turn arrow: a single path rotated by the turn's angle keeps every glyph consistent */
const ANGLE: Partial<Record<TurnType, number>> = {
  straight: 0, depart: 0, 'slight-left': -45, left: -90, 'sharp-left': -135, 'slight-right': 45, right: 90, 'sharp-right': 135,
};
export function turnIcon(t: TurnType): string {
  if (t === 'arrive') return ICON.flag;
  if (t === 'uturn') return '<svg viewBox="0 0 24 24"><path d="M9 20V9a4 4 0 0 1 8 0v4m0 0l-3-3m3 3l3-3"/></svg>';
  if (t === 'roundabout') return '<svg viewBox="0 0 24 24"><circle cx="12" cy="10" r="4"/><path d="M12 21v-7M16 10h5m0 0l-2.5-2.5M21 10l-2.5 2.5"/></svg>';
  const a = ANGLE[t] ?? 0;
  return `<svg viewBox="0 0 24 24"><path d="M12 21v-8"/><g transform="rotate(${a} 12 13)"><path d="M12 13V4m0 0L8 8m4-4l4 4"/></g></svg>`;
}
