import { INFRA_LABEL, INFRA_ORDER } from '../domain/infra';
import { get, set, subscribe, type ThemePref } from '../state';
import { $ } from './dom';

export function initLayers() {
  const pop = $('layersPop');
  const btn = $('layersBtn');
  const toggles: [string, 'showInfra' | 'showParking' | 'showCyclosm'][] = [['tInfra', 'showInfra'], ['tParking', 'showParking'], ['tCyclosm', 'showCyclosm']];

  $('legend').innerHTML = INFRA_ORDER.map((c) =>
    `<span><i class="sw ${c}" style="color:var(--${c})"></i>${INFRA_LABEL[c]}</span>`).join('');

  const sync = () => {
    const s = get();
    $('themeSeg').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === s.theme)));
    for (const [id, k] of toggles) ($(id) as HTMLInputElement).checked = s[k];
  };

  btn.addEventListener('click', () => {
    pop.hidden = !pop.hidden;
    btn.classList.toggle('on', !pop.hidden);
    btn.setAttribute('aria-expanded', String(!pop.hidden));
  });
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !(e.target as HTMLElement).closest('#layersPop, #layersBtn')) {
      pop.hidden = true;
      btn.classList.remove('on');
    }
  });
  $('themeSeg').addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button[data-v]') as HTMLElement | null;
    if (b) set({ theme: b.dataset.v as ThemePref });
  });
  for (const [id, k] of toggles) $(id).addEventListener('change', (e) => set({ [k]: (e.target as HTMLInputElement).checked }));
  subscribe(['theme', 'showInfra', 'showParking', 'showCyclosm'], sync);
  sync();
}
