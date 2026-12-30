// The templates a location makes itself, its local promos (REQUIREMENTS.md items 48 and 50): how each layout is drawn, and the geometry of its
// images, shared by the screen (js/render.js) and the editor's preview and crop frame (admin/js/own-templates.js).
//
// A template is data, never HTML: {name, design: {layout, showLogo, images, service, text}} as the config API returns it
// (config-api/src/own-templates.js; images carry their url, width and height). Its text is plain and escaped here.
// A layout added later is one more entry in PANELS and OWN_BLOCKS, and in the config API's list. A Sales promo
// ({layout: 'sales-promo', sale}) has neither: it plays the Sales Promos design. Nor has the free design
// ({layout: 'free', background, lines, logo, image, order}): js/free-design.js lays it out and draws it.

import { esc, fill, applyStoreName, applyTokens, timeTokens, cleanTokens } from './tokens.js';
import { fmtShort } from './hours.js';
import { NAME, charsOf, freeHtml, freeFonts, measureText, inkOf, keepLogoIn, auditFree } from './free-design.js';

/** The promo ID that plays a location's active local promo: the one the config API publishes for it. */
export const LOCAL_PROMO_ID = 'local-promo';

/** How long each template plays, in seconds (a Sales promo: its own two scenes, below). */
export const OWN_SECONDS = 8;

// Where each layout's brand panel sits, [left, top, width, height] on the 1080x1920 / 1920x1080 screen; the image has
// the rest. null: no panel, the image fills the screen.
const PANELS = {
  'full-image': { portrait: null, landscape: null },
  'image-headline': { portrait: [0, 1160, 1080, 760], landscape: [0, 0, 800, 1080] },
  'service-spotlight': { portrait: [0, 900, 1080, 1020], landscape: [0, 0, 900, 1080] },
};
// Its text blocks in order: [block, element, class].
const OWN_BLOCKS = {
  'full-image': [],
  'image-headline': [['headline', 'h2', 'ow-h'], ['offer', 'p', 'ow-o'], ['smallPrint', 'p', 'ow-s']],
  'service-spotlight': [['headline', 'h2', 'ow-h'], ['accent', 'p', 'ow-o'], ['line1', 'p', 'ow-l'], ['line2', 'p', 'ow-l']],
};

// ---------- text effects: how each text block comes on ----------
/** The ready-made effects, in the order offered (the config API keeps the same ids). Drawn in css/screen.css [data-fx]. */
export const EFFECTS = [
  { id: 'none', name: 'None' }, { id: 'fade', name: 'Fade' }, { id: 'slide', name: 'Slide in' }, { id: 'pop', name: 'Pop' }, { id: 'typewriter', name: 'Typewriter' },
];
/** All copy is on screen by this many seconds, whatever is picked. */
export const COPY_BY = 2.9;
const LEAD = 0.2; // before the first block
const MOVE = { fade: 0.6, slide: 0.6, pop: 0.5 };
const TYPE = { perChar: 0.045, min: 0.6, max: 2 };

/** Every text block of a design's layout with its effect, in the order they appear: [{id, effect}]. An effect that is
 *  missing or not known is Fade; a block with no order keeps its place in the layout. */
export function blockSequence(design) {
  const text = design.text || {};
  return (OWN_BLOCKS[design.layout] || []).map(([id], i) => {
    const b = text[id] || {};
    return { id, effect: EFFECTS.some((x) => x.id === b.effect) ? b.effect : 'fade', order: Number.isFinite(b.order) ? b.order : i + 1, i };
  }).sort((a, b) => a.order - b.order || a.i - b.i).map(({ id, effect }) => ({ id, effect }));
}
/** When each block comes on, one after another: {<block>: {at, dur}} in seconds. `lengths`: the characters each block
 *  shows; one with none takes no time. None is there from the start and has no entry. The whole is made quicker when
 *  it would run past COPY_BY. */
export function effectTiming(sequence, lengths) {
  const moving = sequence.filter((b) => b.effect !== 'none' && lengths[b.id] > 0);
  const durs = moving.map((b) => MOVE[b.effect] || Math.min(TYPE.max, Math.max(TYPE.min, lengths[b.id] * TYPE.perChar)));
  const k = Math.min(1, (COPY_BY - LEAD) / durs.reduce((a, d) => a + d, 0)), out = {};
  let at = LEAD;
  moving.forEach((b, i) => { out[b.id] = { at, dur: durs[i] * k }; at += durs[i] * k; });
  return out;
}
/** Typewriter: each character in its own element, all laid out from the start, so typing only shows them and no line moves. */
function layType(block, { at, dur }) {
  const chars = charsOf(block.textContent);
  block.replaceChildren(...chars.map((c, i) => {
    const s = block.ownerDocument.createElement('span');
    s.textContent = c;
    s.style.animationDelay = `${(at + (dur * i) / chars.length).toFixed(3)}s`;
    return s;
  }));
}

const sizeOf = (orientation) => (orientation === 'landscape' ? [1920, 1080] : [1080, 1920]);

/** The box a layout's image is drawn in, [left, top, width, height] in screen pixels. */
export function ownImageBox(layout, orientation) {
  const [W, H] = sizeOf(orientation), p = (PANELS[layout] || {})[orientation];
  if (!p) return [0, 0, W, H];
  return orientation === 'landscape' ? [p[2], 0, W - p[2], H] : [0, 0, W, p[1]];
}

// ---------- images: always in their own proportions ----------
/** Where an image of `w` x `h` goes to fill a `bw` x `bh` box, showing the middle of `crop` ({x, y, w, h}, fractions of
 *  the image; none: its middle): {left, top, width, height}. Whatever the crop's shape, the box is filled and nothing is
 *  stretched. */
export function coverRect({ width: w, height: h, crop }, bw, bh) {
  const c = crop || { x: 0, y: 0, w: 1, h: 1 };
  const s = crop ? Math.max(bw / (c.w * w), bh / (c.h * h)) : Math.max(bw / w, bh / h);
  const at = (mid, size, box) => Math.min(0, Math.max(box - size, box / 2 - mid * size));
  return { left: at(c.x + c.w / 2, w * s, bw), top: at(c.y + c.h / 2, h * s, bh), width: w * s, height: h * s };
}
/** Where it goes to be seen whole inside the box. */
export function containRect({ width: w, height: h }, bw, bh) {
  const s = Math.min(bw / w, bh / h);
  return { left: (bw - w * s) / 2, top: (bh - h * s) / 2, width: w * s, height: h * s };
}
/** The crop frame's position as {cx, cy, zoom} (zoom 1: as much of the image as the frame can hold) <-> a stored crop. */
export function cropView({ width: w, height: h, crop }, aspect) {
  const max = Math.min(1, (aspect * h) / w);
  return crop ? { cx: crop.x + crop.w / 2, cy: crop.y + crop.h / 2, zoom: Math.max(1, max / crop.w) } : { cx: 0.5, cy: 0.5, zoom: 1 };
}
export function cropFor({ width: w, height: h }, aspect, { cx, cy, zoom }) {
  const cw = Math.min(1, (aspect * h) / w) / zoom, ch = Math.min(1, w / (aspect * h)) / zoom;
  const at = (mid, size) => Math.min(1 - size, Math.max(0, mid - size / 2));
  return { x: at(cx, cw), y: at(cy, ch), w: cw, h: ch };
}

const px = (r) => ['left', 'top', 'width', 'height'].map((k) => `${k}:${+r[k].toFixed(2)}px`).join(';');

/** The image layer of a design in one orientation: its own image cropped to the box, else the other orientation's shown
 *  whole over a blurred copy of itself. `url` checks an address. '' with no image. */
function imageHtml(design, orientation, url) {
  const box = ownImageBox(design.layout, orientation), [, , bw, bh] = box;
  const images = design.images || {}, own = images[orientation], other = images[orientation === 'landscape' ? 'portrait' : 'landscape'];
  const im = own || other, src = im && url(im.url);
  if (!src) return '';
  const img = (r, cls) => `<img class="${cls}" src="${esc(src)}" alt="" style="${px(r)}">`;
  const layers = own ? img(coverRect(im, bw, bh), 'ow-fit') : img(coverRect({ ...im, crop: null }, bw, bh), 'ow-blur') + img(containRect(im, bw, bh), 'ow-fit');
  return `<div class="ow-img" style="${px({ left: box[0], top: box[1], width: bw, height: bh })}">${layers}</div>`;
}

// A Sales promo plays the Sales Promos design (js/render.js renderSale): its two scenes and the 0.65 s between them make
// 10 s, its own length whatever OWN_SECONDS is.
const SALE_SCENES = { s1: 3.5, s2: 5.85 };

/** A location's own template as something the render engine plays (js/render.js renderScene, sequence). */
export function ownPlay({ id, name, design }) {
  const play = { promo: null, promoId: null, template: { id: id || null, name: name || '' } };
  return design.sale ? { ...play, base: 'sale', content: { sale: { ...design.sale, ...SALE_SCENES } } } : { ...play, base: 'own', content: design };
}

const isFree = (design) => !!design && design.layout === 'free';
/** The addresses of the images a design draws in this orientation, one for each layer that draws one: a free design's
 *  background, image and own logo; else its one image (the other way up's, in two layers, when it has none of its own). */
export function ownImageUrls(design, orientation) {
  if (isFree(design)) return [design.background.image, design.image, design.logo.show && design.logo.image].filter(Boolean).map((x) => x.url);
  const images = (design && design.images) || {}, own = images[orientation], other = images[orientation === 'landscape' ? 'portrait' : 'landscape'];
  return own ? [own.url] : other ? [other.url, other.url] : [];
}

/** Start loading them: an element for each, to hand to renderOwn as `opts.images`. */
export const loadOwnImages = (design, orientation) => ownImageUrls(design, orientation).map((src) => Object.assign(new Image(), { src }));
const OWN_IMAGES = '.ow-img img,.fr img';

/** New markup asks for its images again, and some browsers then show nothing until they are in: put elements that
 *  already hold the same image in their place. */
function reuseImages(el, loaded) {
  for (const x of el.querySelectorAll(OWN_IMAGES)) {
    const i = loaded.findIndex((y) => y.getAttribute('src') === x.getAttribute('src'));
    if (i < 0) continue;
    const [im] = loaded.splice(i, 1);
    for (const a of ['class', 'alt', 'style']) if (x.hasAttribute(a)) im.setAttribute(a, x.getAttribute(a)); else im.removeAttribute(a);
    x.replaceWith(im);
  }
}

/** Draw it. `u`: the render engine's helpers {boost, tileTop, safeUrl, storeStateFor}. `opts.images`: its images, already
 *  loaded (loadOwnImages). */
export function renderOwn(el, opts, u) {
  const { store: s, play } = opts, d = play.content, orientation = opts.orientation === 'landscape' ? 'landscape' : 'portrait';
  const land = orientation === 'landscape', [W, H] = sizeOf(orientation);
  const state = u.storeStateFor(s, opts.now, opts.today);
  // ${Suburb} (blanked with its comma when the store has none), the store's data, today's times and any token set by
  // hand; one that has no value shows as nothing. Only the admin's previews keep some as written (s.asWritten,
  // admin/js/model.js previewStore): a screen never has any.
  const data = { ...cleanTokens(s.tokens), Phone: s.phone || '', State: s.state || '', StoreCode: s.storeCode || '' };
  const T = (t) => timeTokens(applyTokens(applyStoreName(fill(t, s.suburb), s.name), data), fmtShort(state.closeTime, true), fmtShort(state.openTime, true)).replace(/\$\{(\w+)\}/g, (m, k) => ((s.asWritten || []).includes(k) ? m : '')).trim();

  if (isFree(d)) return drawFree(el, opts, u, { T, land, W, H, state });
  const logo = d.showLogo !== false && u.safeUrl(s.logo);
  // Where a logo goes: said in a preview only, as the screen's own designs do (js/render.js logoHtml).
  const place = !logo && s.asWritten && d.showLogo !== false ? `<div class="s-mark">${esc(s.label || 'Pharmacy')} logo</div>` : '';
  const logoHtml = logo || place ? `<div class="ow-logo">${place || `<img src="${esc(logo)}" alt="${esc(s.name)}">`}</div>` : '';
  const image = imageHtml(d, orientation, u.safeUrl);
  let panel = PANELS[d.layout] && PANELS[d.layout][orientation];
  // A service with no image has the whole screen.
  if (panel && d.service && !image) panel = [0, 0, W, H];
  const blocks = (OWN_BLOCKS[d.layout] || []).map(([id, tag, cls]) => ({ id, tag, cls, t: T(d.text && d.text[id] && d.text[id].text) }));
  const order = blockSequence(d), timing = effectTiming(order, Object.fromEntries(blocks.map((b) => [b.id, charsOf(b.t).length])));
  const fx = (id) => (timing[id] ? ` data-fx="${order.find((b) => b.id === id).effect}" style="--at:${timing[id].at.toFixed(3)}s;--dur:${timing[id].dur.toFixed(3)}s"` : '');
  const copy = blocks.map(({ id, tag, cls, t }) => (t ? `<${tag} class="${cls}" data-block="${id}"${fx(id)}>${t}</${tag}>` : '')).join('');
  const icon = d.service ? `<div class="s-ico ow-ico"><span class="ms">${esc(d.service.icon)}</span></div>` : '';
  const markup = image + (panel
    ? `<div class="ow-panel${image ? '' : ' full'}" style="${px({ left: panel[0], top: panel[1], width: panel[2], height: panel[3] })}">${logoHtml}${icon}<div class="ow-copy"><div class="ow-in">${copy}</div></div></div>`
    : logoHtml);

  put(el, opts, u, { cls: `screen own${land ? ' land' : ''}`, markup,
    drawn: () => { for (const b of el.querySelectorAll('[data-fx=typewriter]')) layType(b, timing[b.dataset.block]); },
    // Played again: new copy elements, so their effects start over; the images are left as they are.
    again: () => { const inner = el.querySelector('.ow-in'); if (inner) inner.replaceWith(inner.cloneNode(true)); } });
  return { G: { W, H, inside: () => true }, fit: fitOwn(el), state, ready: imagesIn(el) };
}
const drawn = new WeakMap();
const imagesIn = (el) => Promise.all([...el.querySelectorAll('img')].map((x) => (x.decode ? x.decode().catch(() => {}) : null)));

/** Put a template's markup in place, or keep what is there when it is the same: then `again()` starts its effects over
 *  when it is played again. drawn(): called on new markup. */
function put(el, opts, u, { cls, markup, drawn: isNew = () => {}, again }) {
  const { brand } = opts.store, p = brand.p, entering = el.classList.contains('enter');
  el.removeAttribute('style');
  for (const [k, v] of Object.entries({ '--s-p': p, '--s-p2': u.boost(p, 1.8), '--s-p3': u.tileTop(p), '--s-p4': u.boost(p, 1.15), '--s-a': brand.a })) el.style.setProperty(k, v);
  // The same picture again (the loop's next pass, a redraw): its elements are kept, so an image never blinks.
  const key = `${cls}\n${markup}`;
  const kept = drawn.get(el);
  const same = kept && kept.key === key && kept.first === el.firstElementChild;
  if (!same) {
    const loaded = [...(opts.images || []), ...el.querySelectorAll(OWN_IMAGES)];
    names += 1;
    el.innerHTML = markup.split(NAME).join(`fr${names}`);
    reuseImages(el, loaded);
    isNew();
    drawn.set(el, { key, first: el.firstElementChild });
  } else if (opts.enter) again();
  // A redraw with nothing changed lets effects under way finish; any other shows the copy as it ends.
  el.className = cls + (opts.enter || (same && entering) ? ' enter' : '');
}
let names = 0; // see js/free-design.js NAME

/** A free design (js/free-design.js). T: the words of a line, escaped, with its tokens filled. */
function drawFree(el, opts, u, { T, land, W, H, state }) {
  const { store: s, play } = opts, d = play.content, L = d.logo;
  const plain = (t) => T(t).replace(/&(lt|gt|quot|amp);/g, (m, k) => ({ lt: '<', gt: '>', quot: '"', amp: '&' }[k]));
  const texts = new Map(d.lines.map((l) => [l.id, plain(l.text)]).filter(([, t]) => t));
  const own = L.show && L.image && u.safeUrl(L.image.url), src = own || (L.show && u.safeUrl(s.logo));
  // Auto: only the store's logo, made for its primary colour, gets a panel, on a background too light for white.
  const panel = L.panel === 'on' || (L.panel === 'auto' && !own && inkOf(d.background) !== '#ffffff');
  // Where a logo goes: said in a preview only, as in the other layouts.
  const logo = src ? { src, own: !!own, aspect: own ? L.image.width / L.image.height : 0, panel, alt: s.name } : L.show && s.asWritten ? { mark: `${s.label || 'Pharmacy'} logo`, aspect: 0 } : null;
  const { html, fit } = freeHtml(d, { land, texts, logo, primary: s.brand.p, url: u.safeUrl, measure: measureText });
  put(el, opts, u, { cls: `screen own free${land ? ' land' : ''}`, markup: html,
    // Played again: every animation is taken off and put back, so it starts over on the same elements.
    again: () => { el.classList.remove('enter'); el.classList.add('fr-off'); void el.offsetWidth; } });
  keepLogoIn(el, W);
  const root = el.firstElementChild, current = () => el.firstElementChild === root;
  let ready = imagesIn(el).then(() => { if (current()) keepLogoIn(el, W); });
  // Its lines are measured in the screen's font: worked out again if that was not in yet.
  const font = opts.fontAsked ? null : freeFonts(texts);
  if (font) ready = Promise.all([ready, font]).then(() => { if (!current()) return null; const r = drawFree(el, { ...opts, images: [], fontAsked: true }, u, { T, land, W, H, state }); Object.assign(fit, r.fit); return r.ready; });
  return { G: { W, H, inside: () => true }, fit, state, ready };
}

// ---------- copy that shrinks to fit ----------
const copyFits = (copy, inner) => inner.offsetHeight <= copy.clientHeight + 1 && [...inner.children].every((x) => x.scrollWidth <= copy.clientWidth + 1);

/** Shrink the headline (--kh), then every line (--k), until all of it is inside the panel's copy area. */
export function fitOwn(el) {
  const copy = el.querySelector('.ow-copy'), inner = copy && copy.querySelector('.ow-in');
  if (!inner || !inner.children.length) return { kh: 1, k: 1, ok: true };
  let kh = 1, k = 1, ok = false;
  const set = () => { inner.style.setProperty('--kh', kh.toFixed(2)); inner.style.setProperty('--k', k.toFixed(2)); return (ok = copyFits(copy, inner)); };
  // Whole words first; a word still too long for the panel at the smallest size is broken.
  for (const brk of [false, true]) {
    inner.classList.toggle('brk', brk);
    for (kh = 1, k = 1; !set() && kh > 0.5; kh -= 0.04);
    while (!ok && k > 0.3) { k -= 0.04; kh = Math.max(0.3, kh - 0.02); set(); }
    if (ok) break;
  }
  return { kh: +kh.toFixed(2), k: +k.toFixed(2), ok };
}

/** What is wrong with the template on screen, for the overflow audit (js/fit-text.js auditScene). */
export function auditOwn(el) {
  if (el.querySelector('.fr')) return auditFree(el);
  const copy = el.querySelector('.ow-copy'), inner = copy && copy.querySelector('.ow-in');
  return inner && !copyFits(copy, inner) ? ['own template copy leaves its area'] : [];
}
