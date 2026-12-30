// What the local promo editor (js/promo-editor.js) does to a free design, as data with no DOM: what a new one starts with,
// its ready-made looks, adding lines, moving an element past the next one, and what is saved. The design itself is
// docs/DATA-CONTRACT.md → "The free design"; it is drawn by ../../js/free-design.js and checked by config-api/src/own-templates.js.

import { boost } from '../../js/render.js';
import { FREE, inkOf } from '../../js/free-design.js';

const clone = (v) => JSON.parse(JSON.stringify(v));
const LIGHT = '#ffffff', DARK = '#14202b';

/** The kinds of line, as offered. ask: what an empty one shows, greyed, in the editor only. */
export const KINDS = {
  heading: { name: 'Heading', ask: 'Your heading' },
  subheading: { name: 'Subheading', ask: 'Your subheading' },
  offer: { name: 'Offer', ask: 'Your offer' },
  smallPrint: { name: 'Small print', ask: 'Terms and conditions' },
};
export const NUDGE = 22; // one press of a fine-tune arrow, in pixels of the 1080 wide screen

/** The location's colours, as the design keeps them. */
export const brandOf = ({ p, a }) => ({ p: p.toLowerCase(), a: a.toLowerCase(), p2: boost(p, 2.4).toLowerCase() });

// ── a new one ────────────────────────────────────────────────────────────
const place = (zone, animation) => ({ zone, side: 'centre', dx: 0, dy: 0, animation, speed: 0 });
const lineOf = (id, kind, animation) => ({ id, kind, text: '', size: 'M', colour: 'auto', highlight: 'none', ...place('middle', animation) });
const storeColours = (brand) => ({ type: 'colour', colours: [brand.p, brand.p2], movement: 'drift' });

export const newDesign = (brand) => ({
  layout: 'free', background: storeColours(brand),
  lines: [lineOf('l1', 'heading', 'slide'), lineOf('l2', 'subheading', 'fade')],
  logo: { show: true, size: 'M', panel: 'auto', image: null, ...place('top', 'fade') },
  image: null, order: ['logo', 'l1', 'l2', 'image'],
});
export const newImage = (im) => ({ ...im, fill: false, size: 65, front: false, ...place('bottom', 'slide') });

/** A saved design ready to be edited: with a line to type in, and everything in its order. */
export function forEditing(design) {
  const d = clone(design);
  if (!d.lines.length) d.lines.push(lineOf('l1', 'heading', 'slide'));
  for (const id of ['logo', ...d.lines.map((l) => l.id), 'image']) if (!d.order.includes(id)) d.order.push(id);
  return tidy(d);
}
/** What is saved, and played: the lines with nothing typed in them are not there. */
export const forSaving = (d) => ({ ...d, lines: d.lines.filter((l) => l.text.trim()), order: d.order.filter((id) => (id === 'image' ? d.image : id === 'logo' || d.lines.some((l) => l.id === id && l.text.trim()))) });
/** Whether there is anything to show: some copy, or an image. */
export const hasContent = (d) => d.lines.some((l) => l.text.trim()) || !!d.image || d.background.type === 'image';

/** The name it has until the person types one. fill(text): with the location's own words in place of the tokens. */
export function autoName(d, fill) {
  const typed = d.lines.filter((l) => l.text.trim()), l = typed.find((x) => x.kind === 'heading') || typed[0];
  return l ? fill(l.text).replace(/\s+/g, ' ').trim().slice(0, 80).trim() || 'Local promo' : '';
}

// ── order ────────────────────────────────────────────────────────────────
/** An element's settings: 'logo', 'image' or a line's id. */
export const elementOf = (d, id) => (id === 'logo' || id === 'image' ? d[id] : d.lines.find((l) => l.id === id)) || null;
/** The ids of everything that has a place among the others, top to bottom: hidden and full-screen ones have none. */
export function stackOf(d) {
  const zone = (id) => FREE.zones.indexOf(elementOf(d, id).zone);
  return d.order.filter((id) => { const o = elementOf(d, id); return !!o && (id !== 'logo' || o.show) && (id !== 'image' || !o.fill); })
    .map((id, i) => ({ id, i })).sort((a, b) => zone(a.id) - zone(b.id) || a.i - b.i).map((x) => x.id);
}
/** The lines in the order they have on the screen. */
export function tidy(d) {
  const at = stackOf(d);
  d.lines.sort((a, b) => at.indexOf(a.id) - at.indexOf(b.id));
  return d;
}
const next = (d, id, by) => { const all = stackOf(d), i = all.indexOf(id); return i < 0 ? {} : { past: all[i + by], zone: FREE.zones[FREE.zones.indexOf(elementOf(d, id).zone) + by] }; };
export const canMove = (d, id, by) => { const { past, zone } = next(d, id, by); return !!(past || zone); };
/** Up (-1) or down (1): past the next element, whatever it is, into its zone; with none left, towards the edge. */
export function move(d, id, by) {
  const { past, zone } = next(d, id, by), o = elementOf(d, id);
  if (!past && !zone) return false;
  if (past) {
    o.zone = elementOf(d, past).zone;
    d.order = d.order.filter((x) => x !== id);
    d.order.splice(d.order.indexOf(past) + (by > 0 ? 1 : 0), 0, id);
  } else o.zone = zone;
  o.dx = o.dy = 0;
  tidy(d);
  return true;
}
export function toSpot(d, id, zone, side) { Object.assign(elementOf(d, id), { zone, side, dx: 0, dy: 0 }); tidy(d); }

/** A new line after the last one, before any small print, where that line is. Returns its id. */
export function addLine(d, kind, brand) {
  let n = 1;
  while (d.lines.some((l) => l.id === `l${n}`)) n++;
  const l = lineOf(`l${n}`, kind, kind === 'offer' ? 'pop' : 'fade');
  if (kind === 'offer') l.highlight = brand.a;
  const small = kind === 'smallPrint' ? -1 : d.lines.findIndex((x) => x.kind === 'smallPrint');
  const after = small < 0 ? d.lines.at(-1) : d.lines[small - 1], by = after || d.lines[small];
  Object.assign(l, { zone: by.zone, side: by.side });
  d.order.splice(d.order.indexOf(by.id) + (after ? 1 : 0), 0, l.id);
  d.lines.push(l);
  tidy(d);
  return l.id;
}
export function removeLine(d, id) { d.lines = d.lines.filter((l) => l.id !== id); d.order = d.order.filter((x) => x !== id); }

// ── animation ────────────────────────────────────────────────────────────
const others = (d) => [d.logo.show && d.logo, d.image].filter(Boolean);
const plain = (animation) => (animation === 'typewriter' ? 'fade' : animation); // only a line can be typed
/** The animation and speed of one element on every line, the logo and the image. */
export function useForAll(d, { animation, speed }) {
  for (const l of d.lines) Object.assign(l, { animation, speed });
  for (const o of [d.logo, d.image]) if (o) Object.assign(o, { animation: plain(animation), speed });
}
export const usedByAll = (d, { animation, speed }) => {
  const is = (o, a) => o.animation === a && (a === 'none' || o.speed === speed);
  return d.lines.every((l) => is(l, animation)) && others(d).every((o) => is(o, plain(animation)));
};

// ── colours ──────────────────────────────────────────────────────────────
/** The ready-made looks: [name, colour, second colour]. */
export const looks = (brand, two) => (two
  ? [['Store colours', brand.p, brand.p2], ['Teal', '#0b5f63', '#22a99a'], ['Berry', '#6d1746', '#d0416f'], ['Sunset', '#b8321f', '#f08a3c'], ['Forest', '#1f4a35', '#5a9a5f'], ['Charcoal', '#1d2126', '#4a5563'], ['Sky', '#d9eefb', '#ffffff'], ['Sand', '#f6e7cf', '#fdf8ef']]
  : [['Store colour', brand.p], ['Store accent', brand.a], ['Teal', '#0b5f63'], ['Berry', '#a02c5e'], ['Red', '#b8321f'], ['Forest', '#1f4a35'], ['Charcoal', '#1d2126'], ['White', '#ffffff']]);
/** What a line's text (or its background) can be with one press: [[name, colour]], each colour once. */
export function swatches(brand, what) {
  const store = [['Store colour', brand.p], ['Store accent', brand.a]], basic = [['White', LIGHT], ['Dark', DARK]];
  const all = what === 'colour' ? [...basic, ...store] : [...store.reverse(), ...basic];
  return all.filter(([, c], i) => all.findIndex(([, x]) => x === c) === i);
}
/** Whether the logo has a panel behind it, as the screen decides (js/own-templates.js drawFree). */
export const hasPanel = (d) => d.logo.panel === 'on' || (d.logo.panel === 'auto' && !d.logo.image && inkOf(d.background) !== LIGHT);

// The background's other choices are kept in `mem` while the editor is open, so switching back brings them back:
// {second, movement}: the second colour; {colour}: the background when an image took its place; {image, darken}.
export function oneColour(d, mem) {
  const { colours: [a, b], movement } = d.background;
  if (b === undefined) return;
  Object.assign(mem, { second: b, movement });
  d.background = { type: 'colour', colours: [a] };
}
export function twoColours(d, mem, brand) {
  const { colours: [a, b] } = d.background;
  if (b !== undefined) return;
  const second = [mem.second, brand.p2, brand.p, LIGHT].find((c) => c && c !== a);
  d.background = { type: 'colour', colours: [a, second], movement: mem.movement || 'drift' };
}
export function toImage(d, mem, image) {
  if (d.background.type === 'colour') mem.colour = d.background;
  d.background = { type: 'image', image, darken: d.background.darken ?? mem.darken ?? 40 };
}
export function toColour(d, mem, brand) {
  if (d.background.type !== 'image') return;
  Object.assign(mem, { image: d.background.image, darken: d.background.darken });
  d.background = mem.colour || storeColours(brand);
}
