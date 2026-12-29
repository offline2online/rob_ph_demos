// The cards of a landing page: Templates (js/library.js), and a location's Display Promotions (js/own-templates.js and
// js/store-page.js). Each is a whole portrait preview, a name, the three dots, and what its page adds under them.
//
// The preview is the opening scene, held still, drawn by the screen's own render engine (../../js/render.js) at
// 1080x1920 and scaled to its box. Never blank: an icon and the name show until its pictures are in, and stay when one
// can't be loaded or the scene can't be drawn.

import { renderScene } from '../../js/render.js';
import { esc } from '../../js/tokens.js';
import { menuHtml } from './menus.js';

/** `at`: the card's own element id; `items`: its three-dots menu (js/menus.js); `under`: the markup below the name. */
export const cardHtml = ({ id, at, name, cls = '', items, under }) => `<article class="tl-card ${cls}" data-id="${esc(id)}" aria-labelledby="${esc(at)}">
    <div class="tl-stage" aria-hidden="true"></div>
    <div class="tl-body">
      <div class="tl-top"><h2 id="${esc(at)}"><button type="button" class="tl-name" data-act="edit" title="${esc(name)}"><span>${esc(name)}</span></button></h2>
        ${menuHtml(`${esc(at)}-m`, `More actions for ${esc(name)}`, items)}</div>
      ${under}
    </div>
  </article>`;

/** What a click in a card asks for: its button's data-act, or 'edit' anywhere else on it; '' on or beside a control
 *  that does something of its own (.pf-more, [data-keep]). */
export function actOf(e) {
  const act = e.target.closest('[data-act]');
  return act ? act.dataset.act : e.target.closest('.pf-more, [data-keep]') ? '' : 'edit';
}

// The box is 9:16 like the 1080x1920 drawing, so its width alone sets the scale; unrounded, so no edge is lost.
const fitStage = (stage) => { for (const x of stage.children) x.style.transform = `scale(${stage.getBoundingClientRect().width / 1080})`; };
// It keeps to its box when the frame changes width (a tablet turned, Personalisation Hub's menu opened).
const sizes = new ResizeObserver((list) => { for (const { target } of list) if (target.isConnected) fitStage(target); else sizes.unobserve(target); });
export const keepFitted = (stage) => { fitStage(stage); sizes.observe(stage); };
let count = 0;

/**
 * Draw `play()` for `store()` (js/render.js) in a card's `stage`, which must be on screen: copy is fitted by measuring it.
 * key: what the preview depends on; the same one again draws nothing. Without one it is always drawn.
 */
export function drawStill(stage, { play, store, icon, name, key }) {
  if (!stage.clientWidth || (key !== undefined && stage.dataset.key === key)) return;
  if (key !== undefined) stage.dataset.key = key;
  const none = `<div class="tl-none"><span class="ms">${esc(icon)}</span><span>${esc(name)}</span></div>`;
  stage.innerHTML = `<div id="still-${++count}"></div>`;
  const el = stage.firstElementChild;
  let ready = null;
  try { ({ ready } = renderScene(el, { play: play(), store: store(), orientation: 'portrait', scene: 0, enter: false })); } catch (e) { stage.innerHTML = none; }
  const pictures = [...stage.querySelectorAll('.ow-img img')];
  if (pictures.length) {
    stage.insertAdjacentHTML('beforeend', none);
    el.style.visibility = 'hidden';
    Promise.resolve(ready).then(() => {
      if (!el.isConnected) return;
      if (pictures.some((im) => !im.naturalWidth)) { el.remove(); return; }
      el.style.visibility = '';
      el.nextElementSibling.remove();
    });
  }
  keepFitted(stage);
}
