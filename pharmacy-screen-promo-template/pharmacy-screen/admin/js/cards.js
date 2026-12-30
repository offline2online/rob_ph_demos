// The cards of a landing page: Templates (js/library.js), and a location's Display Promotions (js/own-templates.js and
// js/store-page.js). Each is a whole portrait preview, a name, the three dots, and what its page adds under them.
//
// The preview is the opening scene, held still, drawn by the screen's own render engine (../../js/render.js) at
// 1080x1920 and scaled to its box. Never blank: an icon and the name show until its pictures are in, and stay when one
// can't be loaded or the scene can't be drawn. On a location's page and in head office's list of its promos it is drawn
// when its card comes near the view (`near`).

import { renderScene } from '../../js/render.js';
import { esc } from '../../js/tokens.js';
import { menuHtml } from './menus.js';

/** Personalisation Hub's Retail Admin › Store Info › Store Segments, where a location adds or removes a segment. It opens
 *  in the whole window, not in the frame this page runs in. */
const SEGMENTS_LINK = '<a href="https://ph.mipharmacy.net/retail-admin-web/store-info/segments" target="_top">Go to Store Segments</a>';

/** A group's heading on a location's page or in head office's editor, with its info tooltip. `cls`: which group.
 *  `segments`: the tooltip ends with the link to Store Segments, and stays open while it is pointed at or focused (css .tip-link). */
export const groupHtml = (id, title, tip, cls = '', segments = false) => `<div class="pr-h ${cls}"><h2 id="${id}">${esc(title)}</h2><span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About ${esc(title)}" aria-describedby="${id}-t">info</span><span class="infotip${segments ? ' tip-link' : ''}" id="${id}-t" role="tooltip"${segments ? ' tabindex="-1"' : ''}>${segments ? `<span>${esc(tip)}</span> ${SEGMENTS_LINK}` : esc(tip)}</span></span></div>`;

/** `at`: the card's own element id; `items`: its three-dots menu (js/menus.js); `under`: the markup below the name;
 *  `h`: its heading's level, 'h3' under a group's heading. */
export const cardHtml = ({ id, at, name, cls = '', items, under, h = 'h2' }) => `<article class="tl-card ${cls}" data-id="${esc(id)}" aria-labelledby="${esc(at)}">
    <div class="tl-stage" aria-hidden="true"></div>
    <div class="tl-body">
      <div class="tl-top"><${h} id="${esc(at)}"><button type="button" class="tl-name" data-act="edit" title="${esc(name)}"><span>${esc(name)}</span></button></${h}>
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

/** Put new cards in `root`. The previews move to the new ones, and the focus stays on the control it was on. */
export function replaceCards(root, html) {
  const cards = () => [...root.querySelectorAll('.tl-card')], stages = new Map(cards().map((c) => [c.dataset.id, c.querySelector('.tl-stage')]));
  const was = root.contains(document.activeElement) && document.activeElement, on = was && was.closest('.tl-card');
  const back = on && [on.dataset.id, was.closest('.pf-more') ? '.pf-dots' : was.matches('.pr-switch') ? '.pr-switch' : '.tl-name'];
  root.innerHTML = html;
  for (const c of cards()) {
    const stage = stages.get(c.dataset.id);
    if (stage) c.querySelector('.tl-stage').replaceWith(stage);
    if (back && c.dataset.id === back[0]) c.querySelector(back[1]).focus({ preventScroll: true });
  }
}

// Cards waiting for their preview to be drawn (`near`): stage -> what to draw. Measured in the frame's own window, also
// inside Personalisation Hub's, so the preview is there before its card is.
const NEAR = 600, waiting = new WeakMap();
const isNear = (stage) => { const r = stage.getBoundingClientRect(); return r.bottom > -NEAR && r.top < innerHeight + NEAR; };
const coming = new IntersectionObserver((list) => {
  for (const { target, isIntersecting } of list) if (isIntersecting && waiting.has(target)) drawStill(target, waiting.get(target));
}, { root: document, rootMargin: `${NEAR}px 0px` });

/**
 * Draw `play()` for `store()` (js/render.js) in a card's `stage`, which must be on screen: copy is fitted by measuring it.
 * key: what the preview depends on; the same one again draws nothing. Without one it is always drawn.
 * clock: {now, today}, the store's time it is drawn at (js/render.js renderScene); the real one without it.
 * near: draw it when its card comes near the view. Until then what it showed before stays, or the icon and the name.
 */
export function drawStill(stage, what) {
  const { play, store, icon, name, key, clock, near } = what;
  if (!stage.clientWidth) return;
  if (key !== undefined && stage.dataset.key === key) { waiting.delete(stage); coming.unobserve(stage); return; }
  const none = `<div class="tl-none"><span class="ms">${esc(icon)}</span><span>${esc(name)}</span></div>`;
  if (near && !isNear(stage)) {
    if (!stage.firstElementChild) { stage.innerHTML = none; keepFitted(stage); }
    waiting.set(stage, what);
    coming.observe(stage);
    return;
  }
  waiting.delete(stage); coming.unobserve(stage);
  if (key !== undefined) stage.dataset.key = key;
  stage.innerHTML = `<div id="still-${++count}"></div>`;
  const el = stage.firstElementChild;
  let ready = null;
  try { ({ ready } = renderScene(el, { play: play(), store: store(), orientation: 'portrait', scene: 0, enter: false, ...clock })); } catch (e) { stage.innerHTML = none; }
  const pictures = [...stage.querySelectorAll('.ow-img img,.fr-im')];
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
