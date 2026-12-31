// Head office's templates on a location's Display Promotions page (REQUIREMENTS.md items 52, 54 and 55, docs/USER-GUIDE.md →
// "Your display promotions"): a card each (js/cards.js), after its local promos (js/own-templates.js). Default promos first,
// then Seasonal promos. A card says whether it follows the HQ default; Edit and Use the HQ default are under the three
// dots. Active on a default promo is a label, not a switch: Personalisation Hub Core decides when each one plays.

import { esc } from '../../js/tokens.js';
import { createMenus } from './menus.js';
import { cardHtml, groupHtml, replaceCards, actOf, drawStill } from './cards.js';

/**
 * @param {object} o
 * @param {HTMLElement} o.root          where the cards go
 * @param {() => object[]} o.promotions head office's templates for the location's business type, in the order to show them
 * @param {(p: object) => boolean} o.isDefault  one of the default promos; the rest are seasonal
 * @param {(p: object) => boolean} o.isOwn  whether the location has its own version, of any part of it
 * @param {(p: object) => object} o.still   its preview: {play(), store(), icon, name, key} (js/cards.js)
 * @param {(p: object) => string[]} o.oldServices  the names of the services it still shows from the location's old business type
 * @param {(id: string) => void} o.onEdit
 * @param {(id: string) => void} o.onDefault  Use the HQ default: under the three dots, and beside those services
 */
export function createStorePage({ root, promotions, isDefault, isOwn, still, oldServices, onEdit, onDefault }) {
  // A heading shows only while there is a card under it.
  root.innerHTML = `${groupHtml('stDef', 'Default promos', 'Master templates managed by headquarters. Each local store can update them.', 'pr-default')}<div class="tl-run"></div>
    ${groupHtml('stSea', 'Seasonal promos', 'Master templates managed by headquarters. Each local store can update them, and activates or deactivates them by adding or removing the Show Seasonal Campaign store segment.', '', true)}<div class="tl-run"></div>`;
  const menus = createMenus(root), runs = [...root.querySelectorAll('.tl-run')], heads = [...root.querySelectorAll('.pr-h')], last = ['', ''];
  root.addEventListener('click', (e) => {
    const card = e.target.closest('.st-card'), act = card && actOf(e);
    if (!act) return;
    menus.close();
    (act === 'edit' ? onEdit : onDefault)(card.dataset.id);
  });
  function html(p) {
    const own = isOwn(p), old = own ? oldServices(p) : [];
    return cardHtml({ id: p.id, at: `st-${p.id}`, name: p.name, cls: 'st-card', h: 'h3', items: [['edit', 'edit_square', 'Edit'], ...(own ? [['default', 'undo', 'Use the HQ default']] : [])],
      under: `<div class="tl-note">${isDefault(p) ? '<span class="pill st-on">Active</span>' : ''}<span class="pill${own ? ' st-own' : ''}">${own ? 'Your version' : 'HQ default'}</span></div>
        ${old.length ? `<div class="inh-alert warn" data-keep><span>Still shows services from your old business type: ${esc(old.join(', '))}.</span><button type="button" data-act="default" aria-label="Use the HQ default for ${esc(p.name)}">Use the HQ default</button></div>` : ''}` });
  }
  const cardOf = (id) => root.querySelector(`.st-card[data-id="${CSS.escape(id)}"]`);
  return {
    draw() {
      const all = promotions();
      [all.filter(isDefault), all.filter((p) => !isDefault(p))].forEach((list, i) => {
        const next = list.map(html).join('');
        heads[i].hidden = !list.length;
        if (next !== last[i]) { menus.close(); replaceCards(runs[i], last[i] = next); }
      });
      for (const p of all) drawStill(cardOf(p.id).querySelector('.tl-stage'), { ...still(p), near: true });
    },
    focus(id) { const c = cardOf(id); if (c) { c.scrollIntoView({ block: 'nearest' }); c.querySelector('.tl-name').focus({ preventScroll: true }); } },
  };
}
