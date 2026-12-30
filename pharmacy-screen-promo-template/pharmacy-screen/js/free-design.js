// The free design of a local promo (REQUIREMENTS.md item 58, docs/DATA-CONTRACT.md → "The free design"): a background, up to six
// text lines, a logo and a foreground image, each with its own place, order and animation. js/own-templates.js draws it
// with freeHtml(); layoutFree() and freeTiming() work out where everything goes and when it comes on, with no DOM, from the
// widths `measure` gives. Lines are broken and balanced here, not by the browser: the players' WebViews can be older than
// text-wrap: balance and box-decoration-break, and a highlight follows each line's own length. No container units and no
// separate translate or scale property for the same reason. Only transform and opacity are animated.
//
// Sizes are pixels on the 1080x1920 screen; landscape uses the same ones on 1920x1080.

import { esc } from './tokens.js';

/** What the design may hold. The config API checks the same (config-api/src/own-templates.js FREE). */
export const FREE = {
  maxLines: 6,
  kinds: { heading: 60, subheading: 100, offer: 30, smallPrint: 160 },
  sizes: ['S', 'M', 'L'], zones: ['top', 'middle', 'bottom'], sides: ['left', 'centre', 'right'],
  movements: ['still', 'drift', 'blend', 'glow'], panels: ['auto', 'on', 'off'],
  animations: ['none', 'fade', 'slide', 'pop'], lineAnimations: ['none', 'fade', 'slide', 'pop', 'typewriter'],
  imageSize: [15, 400], fillSize: [50, 400], darken: [0, 80], speed: [-100, 100], offset: [-1920, 1920],
};

const PAD = 86, GAP = 37, EDGE = 22;
const SCALE = { S: 0.78, M: 1, L: 1.25 };
// px, weight, line height, letter spacing (em)
const KIND = { heading: [140, 800, 1.08, -0.01], subheading: [69, 600, 1.18, 0], offer: [93, 800, 1.08, 0], smallPrint: [37, 500, 1.3, 0] };
const HL_PAD = 0.24, HL_LINE = 1.36; // a text background: beside the words, and its line height (em)
const TEXT_MIN = 0.25;
const LOGO = { store: 238, own: 173, max: 842, panel: [37, 26] };
const DARK = '#14202b', LIGHT = '#ffffff';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const charsOf = (text) => (typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter().segment(text)].map((x) => x.segment) : [...text]);

// ---------- colours ----------
const luminance = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export function contrast(a, b) { const [x, y] = [luminance(a), luminance(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
/** White or dark, whichever is easier to read on the worst of `colours`. */
export const inkOn = (...colours) => { const worst = (ink) => Math.min(...colours.map((c) => contrast(ink, c))); return worst(LIGHT) >= worst(DARK) ? LIGHT : DARK; };
/** The auto text colour on a design's background: white on an image, which is darkened. */
export const inkOf = (bg) => (bg.type === 'image' ? LIGHT : inkOn(...bg.colours));

// ---------- line breaks ----------
/** Words into lines of at most `max`, as few as they take, then as even as they can be: [[first word, after the last]].
 *  widths: each word's; space: a space's. A word wider than `max` has a line of its own. */
export function breakLines(widths, space, max) {
  const greedy = (w) => {
    const out = [];
    let from = 0, x = 0;
    widths.forEach((ww, i) => { if (i > from && x + space + ww > w) { out.push([from, i]); from = i; x = ww; } else x = i > from ? x + space + ww : ww; });
    out.push([from, widths.length]);
    return out;
  };
  const best = greedy(max);
  if (best.length < 2) return best;
  let lo = 0, hi = max;
  for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (mid >= Math.max(...widths) && greedy(mid).length <= best.length) hi = mid; else lo = mid; }
  return greedy(hi);
}

// ---------- where everything goes ----------
/** The elements that show, top to bottom: by zone, then by the design's order. [{id, o}]; o: the element's settings. */
export function freeStack(d, texts, hasLogo) {
  const lines = new Map((d.lines || []).map((l) => [l.id, l]));
  const of = (id) => (id === 'logo' ? hasLogo && d.logo : id === 'image' ? d.image : texts.get(id) && lines.get(id));
  return d.order.map((id, i) => ({ id, i, o: of(id) })).filter((x) => x.o).sort((a, b) => FREE.zones.indexOf(a.o.zone) - FREE.zones.indexOf(b.o.zone) || a.i - b.i).map(({ id, o }) => ({ id, o }));
}

/** The image, moved back until at least half of it (or, larger than the screen, half of what can show) is on the screen. */
function keepHalf(r, W, H) {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2, over = (c, size, S) => { const part = Math.min(size, S); return clamp(1 - (Math.min(S, c + size / 2) - Math.max(0, c - size / 2)) / part, 0, 1); };
  const at = (t) => [clamp(cx, 0, W) + (W / 2 - clamp(cx, 0, W)) * t, clamp(cy, 0, H) + (H / 2 - clamp(cy, 0, H)) * t];
  let t = 0;
  while (t < 1 && (1 - over(at(t)[0], r.w, W)) * (1 - over(at(t)[1], r.h, H)) < 0.5) t += 0.01;
  const [x, y] = at(Math.min(1, t));
  return { ...r, x: x - r.w / 2, y: y - r.h / 2 };
}

/** An image over the whole box in its own proportions, `zoom` times; from 1 up it can be moved only as far as it covers. */
function cover({ width, height }, W, H, zoom, dx, dy) {
  const s = Math.max(W / width, H / height) * zoom, w = width * s, h = height * s, r = { x: (W - w) / 2 + dx, y: (H - h) / 2 + dy, w, h };
  return zoom >= 1 ? { ...r, x: clamp(r.x, W - w, 0), y: clamp(r.y, H - h, 0) } : keepHalf(r, W, H);
}

/**
 * land; texts: Map of line id -> its words as shown (only those with some); logo: null or {own, aspect (0: not known yet),
 * panel}; measure(weight, text) -> its width in em.
 * Returns { items, k, image, all, ok }: each element's box {id, o, x, y, w, h} in the order they come on (a line also
 * {fs, lh, lines: [{text, w}]}), and how much the text, the image and, last of all, everything was made smaller.
 */
export function layoutFree(d, { land, texts, logo, measure }) {
  const [W, H] = land ? [1920, 1080] : [1080, 1920];
  const stack = freeStack(d, texts, !!logo), im = d.image;
  // Out of the stack: an image that fills the screen, and in landscape one on the left or right, in a column of its own.
  const mode = !im ? '' : im.fill ? 'fill' : land && im.side !== 'centre' ? 'column' : 'stack';
  const left = mode === 'column' && im.side === 'left' ? W / 2 : PAD, right = mode === 'column' && im.side === 'right' ? W / 2 : W - PAD, room = right - left;
  const flow = stack.filter((x) => x.id !== 'image' || mode === 'stack');

  const words = new Map();
  for (const [id, text] of texts) {
    const l = d.lines.find((x) => x.id === id), [, weight, , spacing] = KIND[l.kind], list = text.split(/[ \t\r\n]+/).filter(Boolean);
    words.set(id, { list, weight, spacing, space: measure(weight, ' ') + spacing, widths: list.map((w) => measure(weight, w) + spacing * charsOf(w).length) });
  }
  const line = ({ id, o }, k) => {
    const [px, , lh] = KIND[o.kind], t = words.get(id), pad = o.highlight === 'none' ? 0 : HL_PAD;
    let fs = px * SCALE[o.size] * k;
    // Words are never split. One too wide even at the smallest size is made smaller by itself, not everything with it.
    const widest = Math.max(...t.widths) + 2 * pad, tooWide = widest * fs > room, alone = widest * px * SCALE[o.size] * TEXT_MIN > room;
    if (tooWide) fs = room / widest;
    const rows = breakLines(t.widths, t.space, room / fs - 2 * pad + 1e-6).map(([a, b]) => {
      const text = t.list.slice(a, b).join(' ');
      return { text, w: Math.min(room, Math.ceil((measure(t.weight, text) + t.spacing * charsOf(text).length + 2 * pad) * fs)) };
    });
    const step = Math.round(fs * (pad ? HL_LINE : lh));
    return { fs, lh: step, pad, weight: t.weight, spacing: t.spacing, lines: rows, w: Math.max(...rows.map((r) => r.w)), h: step * rows.length, tooWide: tooWide && !alone };
  };
  const logoBox = (s) => {
    const h = (logo.own ? LOGO.own : LOGO.store) * SCALE[d.logo.size] * s, [px, py] = logo.panel ? LOGO.panel.map((v) => v * s) : [0, 0];
    const max = Math.min(LOGO.max * s, room - 2 * px);
    return { px, py, max, ih: h, w: (logo.aspect ? Math.min(max, h * logo.aspect) : max) + 2 * px, h: h + 2 * py };
  };
  const aspect = im ? im.width / im.height : 1;
  const imageBox = (s) => {
    let h = Math.min(972, 907 / aspect) * Math.min(im.size, 100) / 100;
    if (mode === 'column') h = Math.min(h, 907, 768 / aspect);
    else if (land) h = Math.min(h, 389);
    return { w: h * s * aspect, h: h * s };
  };

  // Text is made smaller first, then the image, then text again; what still does not fit takes everything down.
  let n, S = { k: 1, image: 1, all: 1 };
  const tall = () => n.used > H - 2 * PAD;
  const set = (v) => {
    S = { ...S, ...v };
    const { k, image, all } = S, gap = GAP * k * all;
    const boxes = flow.map((x) => ({ ...x, ...(x.id === 'logo' ? logoBox(all) : x.id === 'image' ? imageBox(image * all) : line(x, k * all)) }));
    n = { gap, boxes, used: boxes.reduce((a, b) => a + b.h, 0) + gap * Math.max(0, boxes.length - 1), tooWide: boxes.some((b) => b.tooWide) };
  };
  const down = (key, to, over, step = 0.05) => { for (let v = S[key]; over() && v > to + 1e-9;) { v = Math.max(to, v - step); set({ [key]: v }); } };
  set({});
  down('k', 0.6, () => tall() || n.tooWide);
  if (mode === 'stack') down('image', 0.3, tall);
  down('k', TEXT_MIN, () => tall() || n.tooWide);
  down('all', 0.05, tall, 0.02);

  // The middle zone stays in the middle of the screen while there is room for the other two.
  const zone = (z) => { const b = n.boxes.filter((x) => x.o.zone === z); return { b, h: b.reduce((a, x) => a + x.h, 0) + n.gap * Math.max(0, b.length - 1) }; };
  const [top, mid, low] = FREE.zones.map(zone), after = (z) => (z.b.length ? z.h + n.gap : 0);
  const starts = [PAD, Math.max(PAD + after(top), Math.min((H - mid.h) / 2, H - PAD - after(low) - mid.h)), H - PAD - low.h];
  const across = (side, w, l = left, r = right) => (side === 'left' ? l : side === 'right' ? r - w : (l + r - w) / 2);
  const placed = new Map();
  [top, mid, low].forEach((z, i) => {
    let y = starts[i];
    for (const b of z.b) {
      const x = across(b.o.side, b.w);
      if (b.id === 'image') placed.set(b.id, zoomed({ x, y, w: b.w, h: b.h }));
      // A fine offset moves it from its place; the others stay in theirs.
      // (A store logo's width is not known until it is loaded: keepLogoIn() keeps that one in from side to side.)
      else placed.set(b.id, { ...b, x: Math.round(b.id === 'logo' && !logo.aspect ? x + b.o.dx : clamp(x + b.o.dx, EDGE, W - EDGE - b.w)), y: Math.round(clamp(y + b.o.dy, EDGE, H - EDGE - b.h)) });
      y += b.h + n.gap;
    }
  });
  // Past 100 per cent the picture grows from the middle of the room it has.
  function zoomed(r) { const z = Math.max(1, im.size / 100); return keepHalf({ x: r.x + r.w / 2 - (r.w * z) / 2 + im.dx, y: r.y + r.h / 2 - (r.h * z) / 2 + im.dy, w: r.w * z, h: r.h * z }, W, H); }
  if (mode === 'fill') placed.set('image', cover(im, W, H, im.size / 100, im.dx, im.dy));
  if (mode === 'column') {
    const b = imageBox(1), x = im.side === 'left' ? PAD : W - PAD - b.w;
    placed.set('image', zoomed({ x, y: im.zone === 'top' ? PAD : im.zone === 'bottom' ? H - PAD - b.h : (H - b.h) / 2, ...b }));
  }
  const first = mode === 'fill' || mode === 'column' ? [{ id: 'image', o: im }] : [];
  return { items: [...first, ...flow].map((x) => ({ ...x, ...placed.get(x.id) })), k: +S.k.toFixed(2), image: +S.image.toFixed(2), all: +S.all.toFixed(2), ok: !tall() };
}

// ---------- when everything comes on ----------
/** Everything is on the screen by this many seconds, whatever the speeds. */
export const FREE_BY = 4.5;
const LEAD = 0.2, MOVE = { fade: 0.7, slide: 0.7, pop: 0.6 }, TYPE = { perChar: 0.05, max: 1.2 }, NEXT = 0.65;
/** How long one element's animation takes at its speed, in seconds. */
export const freeSeconds = ({ animation, speed = 0, chars = 1 }) => (animation === 'none' ? 0 : (MOVE[animation] || Math.min(TYPE.max, TYPE.perChar * Math.max(1, chars))) / 3 ** (speed / 100));
/** [{animation, speed, chars}] in the order they come on -> [{at, dur}]: the next starts when 65 per cent of the one before
 *  has passed, or a typewriter has finished. The whole is made quicker when it would end after FREE_BY. */
export function freeTiming(list) {
  let at = LEAD, end = 0;
  const out = list.map((x) => {
    const dur = freeSeconds(x), t = { at, dur };
    if (dur) end = Math.max(end, at + dur);
    at += x.animation === 'typewriter' ? dur : dur * NEXT;
    return t;
  });
  const k = Math.max(1, end / FREE_BY);
  return out.map((t) => ({ at: t.at / k, dur: t.dur / k }));
}

// ---------- drawing ----------
/** Never in any copy: the config API takes control characters out. */
export const NAME = 'fr\u0001';
const n2 = (v) => +v.toFixed(2);
const box = (r) => `left:${n2(r.x)}px;top:${n2(r.y)}px;width:${n2(r.w)}px;height:${n2(r.h)}px`;

function backgroundHtml(bg, url, W, H) {
  if (bg.type === 'image') {
    const src = bg.image && url(bg.image.url);
    return src ? `<img class="fr-im" src="${esc(src)}" alt="" style="${box(cover(bg.image, W, H, 1, 0, 0))}"><i style="background:rgba(0,0,0,${bg.darken / 100})"></i>` : '';
  }
  const [a, b = a] = bg.colours;
  if (a === b) return `<i style="background:${a}"></i>`;
  if (bg.movement === 'drift') return `<i class="fr-drift" style="background:linear-gradient(155deg,${a} 20%,${b} 50%,${a} 80%)"></i>`;
  if (bg.movement === 'blend') return `<i style="background:${a}"></i><i class="fr-blend" style="background:${b}"></i>`;
  if (bg.movement === 'glow') return `<i style="background:${a}"></i>${['fr-g1', 'fr-g2'].map((c) => `<i class="${c}" style="background:radial-gradient(closest-side,${b},${b}00)"></i>`).join('')}`;
  return `<i style="background:linear-gradient(155deg,${a},${b})"></i>`;
}

/** Typewriter: a line's words and their background sit in a window that opens to the right one letter at a time (the window
 *  moves, what is in it moves back), so two layers a line are all that is animated. `name`: for its two @keyframes. */
function typedRow(row, it, { name, at, dur, style, measure }) {
  const chars = charsOf(row.text), n = chars.length, full = row.w, bleed = it.fs * 0.1, out = [], back = [];
  let shown = '';
  chars.forEach((c, i) => {
    shown += c;
    const x = i === n - 1 ? 0 : full + bleed - Math.min(full, (it.pad + measure(it.weight, shown) + it.spacing * (i + 1)) * it.fs), p = `${+((100 * (i + 1)) / n).toFixed(3)}%`;
    out.push(`${p}{transform:translateX(${n2(-x)}px)}`); back.push(`${p}{transform:translateX(${n2(x)}px)}`);
  });
  const hid = n2(full + 2 * bleed);
  return {
    css: `@keyframes ${name}a{0%{transform:translateX(-${hid}px)}${out.join('')}}@keyframes ${name}b{0%{transform:translateX(${hid}px)}${back.join('')}}`,
    html: `<span class="fr-win" style="--at:${at.toFixed(3)}s;--dur:${dur.toFixed(3)}s;--a:${name}a;--b:${name}b"><span class="fr-row" style="${style}">${esc(row.text)}</span></span>`,
  };
}

/**
 * The design as markup. ctx: { land, texts, logo: null | {src, own, aspect, panel, alt} | {mark: 'Pharmacy logo'}, primary,
 * url (checks an address), measure }. NAME in it stands for a name of the drawing's own, for its @keyframes.
 */
export function freeHtml(d, ctx) {
  const { land, texts, logo, url, measure } = ctx, [W, H] = land ? [1920, 1080] : [1080, 1920];
  const ink = inkOf(d.background), fit = layoutFree(d, ctx);
  const counts = new Map(fit.items.filter((x) => x.lines).map((x) => [x.id, x.lines.map((r) => charsOf(r.text).length)]));
  const times = freeTiming(fit.items.map(({ id, o }) => ({ ...o, chars: (counts.get(id) || [1]).reduce((a, b) => a + b, 0) })));
  let css = '';
  const layers = { back: '', copy: '', front: '' };
  fit.items.forEach((it, i) => {
    const { id, o } = it, { at, dur } = times[i], typed = o.animation === 'typewriter';
    const fx = o.animation === 'none' || typed ? '' : ` data-free="${o.animation}"`, time = fx ? `;--at:${at.toFixed(3)}s;--dur:${dur.toFixed(3)}s` : '';
    if (id === 'image') {
      layers[o.front ? 'front' : 'back'] += `<div class="fr-el" data-el="image"${fx} style="${box(it)}${time}"><img class="fr-im" src="${esc(url(o.url))}" alt=""></div>`;
      return;
    }
    if (id === 'logo') {
      const inner = logo.src ? `<img src="${esc(logo.src)}" alt="${esc(logo.alt)}" style="height:${n2(it.ih)}px;max-width:${n2(it.max)}px">` : `<span class="fr-mark" style="width:${n2(Math.min(it.max, 497))}px;height:${n2(it.ih)}px">${esc(logo.mark)}</span>`;
      const panel = logo.panel ? `padding:${n2(it.py)}px ${n2(it.px)}px;background:${logo.own ? LIGHT : ctx.primary}` : '';
      layers.copy += `<div class="fr-el fr-logo ${o.side}" data-el="logo" data-x="${n2(it.x)}" style="${box(it)};color:${ink}"><div class="fr-in${logo.panel ? ' fr-panel' : ''}"${fx} style="${panel}${time}">${inner}</div></div>`;
      return;
    }
    const hl = o.highlight !== 'none', colour = o.colour === 'auto' ? (hl ? inkOn(o.highlight) : ink) : o.colour;
    let before = 0;
    const per = dur / counts.get(id).reduce((a, b) => a + b, 0);
    const rows = it.lines.map((row, j) => {
      const style = `width:${row.w}px;${hl ? `padding:0 ${it.pad}em;background:${o.highlight}` : ''}`, n = counts.get(id)[j];
      let html = `<span class="fr-row" style="${style}">${esc(row.text)}</span>`;
      if (typed) { const t = typedRow(row, it, { name: `${NAME}_${i}_${j}`, at: at + per * before, dur: per * n, style, measure }); css += t.css; html = t.html; }
      before += n;
      return `<div class="fr-line">${html}</div>`;
    }).join('');
    layers.copy += `<div class="fr-el fr-text ${o.side}" data-el="${esc(id)}"${fx} style="${box(it)};color:${colour};font:${it.weight} ${n2(it.fs)}px/${it.lh}px var(--screen);letter-spacing:${it.spacing}em${time}">${rows}</div>`;
  });
  return {
    fit: { k: fit.k, image: fit.image, all: fit.all, ok: fit.ok },
    html: `${css ? `<style>${css}</style>` : ''}<div class="fr"><div class="fr-bg">${backgroundHtml(d.background, url, W, H)}</div>${layers.back}${layers.copy}${layers.front}</div>`,
  };
}

// ---------- in the browser ----------
const FAMILY = 'Figtree,Roboto,"Helvetica Neue",Arial,sans-serif'; // css/screen.css --screen
const WIDTHS = new Map();
let pen = null;
/** The width of a text in em, in the screen's font. Measured large, so a player that rounds letters to whole pixels does not
 *  add up errors, and kept: the same words are asked for at every size tried. */
export function measureText(weight, text) {
  const key = `${weight} ${text}`;
  if (WIDTHS.has(key)) return WIDTHS.get(key);
  if (!pen) pen = document.createElement('canvas').getContext('2d');
  pen.font = `${weight} 1000px ${FAMILY}`;
  const w = pen.measureText(text).width / 1000;
  if (fontsIn(text)) { if (WIDTHS.size > 3000) WIDTHS.clear(); WIDTHS.set(key, w); }
  return w;
}
const fontsIn = (text) => !document.fonts || !document.fonts.check || document.fonts.check('800 10px Figtree', text);
/** null when the font is in for these texts, else a promise of it. */
export function freeFonts(texts) {
  const all = [...texts.values()].join(' ') || ' ';
  return fontsIn(all) ? null : document.fonts.load('800 10px Figtree', all).catch(() => {});
}

/** The store's own logo has a size only once it is loaded: one moved by hand is kept on the screen then. */
export function keepLogoIn(el, W) {
  const outer = el.querySelector('.fr-logo'), inner = outer && outer.firstElementChild;
  if (!inner) return;
  const spare = outer.offsetWidth - inner.offsetWidth, x = +outer.dataset.x, side = outer.classList.contains('left') ? 0 : outer.classList.contains('right') ? spare : spare / 2;
  outer.style.left = `${n2(clamp(x + side, EDGE, W - EDGE - inner.offsetWidth) - side)}px`;
}

/** What is wrong with the design on screen: words wider than their line, or copy or a logo outside the screen. */
export function auditFree(el) {
  const root = el.querySelector('.fr'), W = el.offsetWidth, H = el.offsetHeight, problems = [];
  if (!root) return problems;
  for (const r of root.querySelectorAll('.fr-row')) if (r.scrollWidth > r.clientWidth + 2) problems.push(`"${r.textContent.slice(0, 40)}" is wider than its line`);
  for (const b of root.querySelectorAll('.fr-text,.fr-logo')) {
    const i = b.classList.contains('fr-logo') ? b.firstElementChild : b, l = b.offsetLeft + (i === b ? 0 : i.offsetLeft), t = b.offsetTop + (i === b ? 0 : i.offsetTop);
    if (l < 0 || t < 0 || l + i.offsetWidth > W + 1 || t + i.offsetHeight > H + 1) problems.push(`${b.dataset.el} leaves the screen`);
  }
  return problems;
}
