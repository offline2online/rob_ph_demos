// The store page's second part, Morning and Afternoon (REQUIREMENTS.md item 52, docs/USER-GUIDE.md → "Your display
// promotions"): a card each, with a preview of what the location's screens show, whether it follows the HQ default, and
// Edit and Use the HQ default under the three dots. No switch, schedule or URL: Personalisation Hub Core decides when they
// play. (The first part, Local promos, is js/own-templates.js.)

import { esc } from '../../js/tokens.js';
import { createMenus, menuHtml } from './menus.js';
import { drawThumb } from './thumb.js';

/**
 * @param {object} o
 * @param {HTMLElement} o.root          where the cards go
 * @param {() => object[]} o.promotions Morning and Afternoon, those there are
 * @param {(p: object) => boolean} o.isOwn  whether the location manages any section of it itself
 * @param {(p: object) => object} o.still   its preview: {play(), store(), icon, key} (js/thumb.js)
 * @param {(p: object) => string[]} o.oldServices  the names of the services it still shows from the location's old business type
 * @param {(id: string) => void} o.onEdit
 * @param {(id: string) => void} o.onDefault  Use the HQ default: under the three dots, and beside those services
 */
export function createStorePage({ root, promotions, isOwn, still, oldServices, onEdit, onDefault }) {
  const menus = createMenus(root);
  let last = '';
  root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    menus.close();
    (act.dataset.act === 'edit' ? onEdit : onDefault)(act.closest('.st-card').dataset.id);
  });
  return {
    draw() {
      const list = promotions();
      root.closest('section').hidden = !list.length;
      const html = list.map((p) => { const own = isOwn(p), old = own ? oldServices(p) : []; return `<article class="st-card" data-id="${esc(p.id)}" aria-labelledby="st-${esc(p.id)}">
          <div class="thumb" aria-hidden="true"></div>
          <div class="st-tx"><h3 id="st-${esc(p.id)}">${esc(p.name)}</h3><span class="pill">${own ? 'Your version' : 'HQ default'}</span></div>
          ${menuHtml(`stm-${esc(p.id)}`, `More actions for ${esc(p.name)}`, [['edit', 'edit_square', 'Edit'], ...(own ? [['default', 'undo', 'Use the HQ default']] : [])])}
          ${old.length ? `<div class="inh-alert warn"><span class="ms" aria-hidden="true">warning</span><span>Still shows services from your old business type: ${esc(old.join(', '))}.</span><button type="button" data-act="default" aria-label="Use the HQ default for ${esc(p.name)}">Use the HQ default</button></div>` : ''}
        </article>`; }).join('');
      if (html !== last) { menus.close(); root.innerHTML = last = html; }
      for (const p of list) drawThumb(root.querySelector(`.st-card[data-id="${CSS.escape(p.id)}"] .thumb`), still(p));
    },
    focus(id) { const b = root.querySelector(`.st-card[data-id="${CSS.escape(id)}"] .pf-dots`); if (b) b.focus(); },
  };
}
