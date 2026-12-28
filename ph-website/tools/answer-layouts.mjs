// The three question layouts as Elementor elements, for the page tools (28 Dec 2026, ticket 4D9SNyNGOEJFy1ouasHn).
// ph-website/README.md -> "Questions in the top half of a page".
//
//   import { splitBand, tilesBand, stepsBand } from './answer-layouts.mjs';
//   data.splice(at, 0, splitBand('a1b2c3', { id: 'ph-ds-security', heading: q, html: '<p>…</p>', eyebrow: 'Security', img: [src, alt, w, h], width: 1280 }));
//
// The markup is made in one place, snippets/ph-industry-enhancements/answer-layouts.php (the options are documented there); this file
// runs it and wraps it in a full-width container with no padding of its own, holding one HTML widget. The container's class,
// ph-ans-band, is what makes main.php load enhance.css on the page. A section a page tool must not publish (no alt text, two tiles, a
// heading left empty) throws here, before anything is written.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PHP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'snippets', 'ph-industry-enhancements', 'answer-layouts.php');
const NS = 'AngieSnippets\\PhIndustryEnhancements_10063\\';

/** One of answer-layouts.php's own functions, run with JSON arguments. */
export function php(fn, ...args) {
  const code = `define('ABSPATH','/');require ${JSON.stringify(PHP)};$a=json_decode(stream_get_contents(STDIN),true);echo json_encode(call_user_func_array($argv[1],$a),JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);`;
  return JSON.parse(execFileSync('php', ['-r', code, '--', NS + fn], { input: JSON.stringify(args), encoding: 'utf8' }));
}

const need = (ok, what) => { if (!ok) throw new Error('answer-layouts: ' + what); };
const said = (s) => typeof s === 'string' && s.trim() !== '';
let names = null;
/** The icon names answer-layouts.php carries (Material Symbols Outlined). */
export const icons = () => (names ||= JSON.parse(execFileSync('php', ['-r', `define('ABSPATH','/');require ${JSON.stringify(PHP)};echo json_encode(array_keys(${NS}ANS_ICONS));`], { encoding: 'utf8' })));

export function splitHtml(o) {
  need(said(o.heading) && said(o.html), 'a split needs a heading and an answer');
  need(!!o.img !== !!o.figure, `"${o.heading}": a split needs an image or a figure (one of them)`);
  if (o.img) need(said(o.img[0]) && said(o.img[1]) && o.img[2] > 0 && o.img[3] > 0, `"${o.heading}": the image needs [src, alt text, width, height]`);
  return php('ans_split_html', o);
}

export function tilesHtml(o) {
  need(said(o.heading), 'answer tiles need a section heading');
  need(Array.isArray(o.items) && (o.items.length === 3 || o.items.length === 4), `"${o.heading}": 3 or 4 tiles, not ${(o.items || []).length}`);
  for (const it of o.items) {
    need(said(it.q) && said(it.html), `"${o.heading}": every tile needs a question and an answer`);
    need(icons().includes(it.icon), `"${it.q}": no icon "${it.icon}" (add it to ANS_ICONS)`);
  }
  return php('ans_tiles_html', o);
}

export function stepsHtml(o) {
  need(said(o.heading), 'step tiles need the question as heading');
  need(Array.isArray(o.steps) && o.steps.length > 1 && o.steps.every((s) => said(s[0]) && said(s[1])), `"${o.heading}": two or more steps, each [lead, text]`);
  return php('ans_steps_html', o);
}

/** The Elementor element that holds a section. `id`: the element's own id (7 hex characters), unique on the page; its widget is id + '1'. */
export function band(id, html) {
  need(/^[0-9a-f]{6,8}$/.test(id), `element id "${id}" is not 6 to 8 hex characters`);
  const zero = { unit: 'px', top: '0', right: '0', bottom: '0', left: '0', isLinked: true };
  return {
    id, elType: 'container', isInner: false,
    settings: { content_width: 'full', flex_direction: 'column', flex_gap: { unit: 'px', size: 0, column: '0', row: '0', isLinked: true }, padding: zero, margin: zero, css_classes: 'ph-ans-band' },
    elements: [{ id: id + '1', elType: 'widget', widgetType: 'html', isInner: false, settings: { html }, elements: [] }],
  };
}
export const splitBand = (id, o) => band(id, splitHtml(o));
export const tilesBand = (id, o) => band(id, tilesHtml(o));
export const stepsBand = (id, o) => band(id, stepsHtml(o));
