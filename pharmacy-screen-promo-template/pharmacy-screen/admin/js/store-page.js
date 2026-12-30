// Morning and Afternoon on a location's Display Promotions page (REQUIREMENTS.md items 52 and 54, docs/USER-GUIDE.md →
// "Your display promotions"): a card each (js/cards.js), after its local promos (js/own-templates.js). It says whether it
// follows the HQ default; Edit and Use the HQ default are under the three dots. No switch, schedule or URL:
// Personalisation Hub Core decides when they play.

import { esc } from '../../js/tokens.js';
import { createMenus } from './menus.js';
import { cardHtml, actOf, drawStill } from './cards.js';

/**
 * @param {object} o
 * @param {HTMLElement} o.root          where the cards go
 * @param {() => object[]} o.promotions Morning and Afternoon, those there are
 * @param {(p: object) => boolean} o.isOwn  whether the location manages any section of it itself
 * @param {(p: object) => object} o.still   its preview: {play(), store(), icon, name, key} (js/cards.js)
 * @param {(p: object) => string[]} o.oldServices  the names of the services it still shows from the location's old business type
 * @param {(text: string) => string} o.say  wording written for a pharmacy, in the location's words
 * @param {(id: string) => void} o.onEdit
 * @param {(id: string) => void} o.onDefault  Use the HQ default: under the three dots, and beside those services
 */
export function createStorePage({ root, promotions, isOwn, still, oldServices, say, onEdit, onDefault }) {
  const menus = createMenus(root);
  let last = '';
  root.addEventListener('click', (e) => {
    const card = e.target.closest('.st-card'), act = card && actOf(e);
    if (!act) return;
    menus.close();
    (act === 'edit' ? onEdit : onDefault)(card.dataset.id);
  });
  function html(p) {
    const own = isOwn(p), old = own ? oldServices(p) : [], at = `st-${p.id}`;
    const tip = own ? `What you changed is this pharmacy's own; the rest follows head office. Only this pharmacy's screens show it.`
      : `Head office makes this one. Edit it to add your own services or change the wording: only this pharmacy's screens change.`;
    return cardHtml({ id: p.id, at, name: p.name, cls: 'st-card', items: [['edit', 'edit_square', 'Edit'], ...(own ? [['default', 'undo', 'Use the HQ default']] : [])],
      under: `<div class="tl-note"><span class="pill">${own ? 'Your version' : 'HQ default'}</span><span class="infowrap" data-keep><span class="ms" tabindex="0" role="img" aria-label="About ${esc(p.name)}" aria-describedby="${esc(at)}-t">info</span><span class="infotip" id="${esc(at)}-t" role="tooltip">${esc(say(tip))}</span></span></div>
        ${old.length ? `<div class="inh-alert warn" data-keep><span>Still shows services from your old business type: ${esc(old.join(', '))}.</span><button type="button" data-act="default" aria-label="Use the HQ default for ${esc(p.name)}">Use the HQ default</button></div>` : ''}` });
  }
  const cardOf = (id) => root.querySelector(`.st-card[data-id="${CSS.escape(id)}"]`);
  return {
    draw() {
      const list = promotions(), next = list.map(html).join('');
      if (next !== last) { menus.close(); root.innerHTML = last = next; }
      for (const p of list) drawStill(cardOf(p.id).querySelector('.tl-stage'), still(p));
    },
    focus(id) { const c = cardOf(id); if (c) c.querySelector('.tl-name').focus(); },
  };
}
