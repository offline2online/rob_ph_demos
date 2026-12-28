// The store page's second part, Morning and Afternoon (REQUIREMENTS.md item 52, docs/USER-GUIDE.md → "Your display
// promotions"): a card each, with a preview of what the location's screens show, whether it follows the HQ default, and
// Edit under the three dots. No switch, schedule or URL: Personalisation Hub Core decides when they play. (The first part,
// Local promos, is js/own-templates.js.)

import { esc } from '../../js/tokens.js';
import { createMenus, menuHtml } from './menus.js';
import { drawThumb } from './thumb.js';

/**
 * @param {object} o
 * @param {HTMLElement} o.root          where the cards go
 * @param {() => object[]} o.promotions Morning and Afternoon, those there are
 * @param {(p: object) => boolean} o.isOwn  whether the location manages any section of it itself
 * @param {(p: object) => object} o.still   its preview: {play(), store(), icon, key} (js/thumb.js)
 * @param {(id: string) => void} o.onEdit
 */
export function createStorePage({ root, promotions, isOwn, still, onEdit }) {
  const menus = createMenus(root);
  let last = '';
  root.addEventListener('click', (e) => {
    if (!e.target.closest('[data-act=edit]')) return;
    menus.close();
    onEdit(e.target.closest('.st-card').dataset.id);
  });
  return {
    draw() {
      const list = promotions();
      root.closest('section').hidden = !list.length;
      const html = list.map((p) => `<article class="st-card" data-id="${esc(p.id)}" aria-labelledby="st-${esc(p.id)}">
          <div class="thumb" aria-hidden="true"></div>
          <div class="st-tx"><h3 id="st-${esc(p.id)}">${esc(p.name)}</h3><span class="pill">${isOwn(p) ? 'Your version' : 'HQ default'}</span></div>
          ${menuHtml(`stm-${esc(p.id)}`, `More actions for ${esc(p.name)}`, [['edit', 'edit_square', 'Edit']])}
        </article>`).join('');
      if (html !== last) { menus.close(); root.innerHTML = last = html; }
      for (const p of list) drawThumb(root.querySelector(`.st-card[data-id="${CSS.escape(p.id)}"] .thumb`), still(p));
    },
    focus(id) { const b = root.querySelector(`.st-card[data-id="${CSS.escape(id)}"] .pf-dots`); if (b) b.focus(); },
  };
}
