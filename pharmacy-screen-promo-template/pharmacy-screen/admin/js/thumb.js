// A small still of what a promo or template looks like on this location's screen, drawn by the screen's own render engine
// (../../js/render.js). Never blank: its icon shows while the pictures load, and stays when one can't be loaded or the
// template can't be drawn.

import { renderScene } from '../../js/render.js';
import { esc } from '../../js/tokens.js';

const W = 1080;
let count = 0;
// The still keeps to its box when the frame changes width (a tablet turned, Personalisation Hub's menu opened).
const sizes = new ResizeObserver((list) => { for (const { target: box } of list) if (box.clientWidth) box.style.setProperty('--th', String(box.clientWidth / W)); });

/**
 * Draw `play` ({store, play}: js/render.js) into `box`, whose width is set by the page's styles. The box must be on
 * screen: copy is fitted by measuring it. play null: only the icon. key: what the still depends on; the same one again draws nothing.
 */
export function drawThumb(box, { play, store, icon, key }) {
  if (box.dataset.key === key || !box.clientWidth) return;
  box.dataset.key = key;
  box.classList.remove('in');
  if (!play) { box.innerHTML = `<span class="ms" aria-hidden="true">${esc(icon)}</span>`; return; }
  box.innerHTML = `<span class="ms" aria-hidden="true">${esc(icon)}</span><div class="screen" id="thumb-${++count}"></div>`;
  const el = box.lastElementChild;
  box.style.setProperty('--th', String(box.clientWidth / W));
  sizes.observe(box);
  let ready;
  try { ready = renderScene(el, { play: play(), store: store(), orientation: 'portrait', scene: 0 }).ready; } catch (e) { el.remove(); return; }
  Promise.resolve(ready).then(() => {
    if (!el.isConnected) return;
    if ([...el.querySelectorAll('.ow-img img')].some((im) => !im.naturalWidth)) el.remove(); else box.classList.add('in');
  });
}
