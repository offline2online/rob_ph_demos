#!/usr/bin/env node
// Retail digital signage answers on /digital-signage/ (page 7020; ticket T39NSNVCakiai4z6cL8I): the Elementor edit that adds the
// answer-first sections, one per buyer question, and the comparison table.
//
// The copy is read from the snippet's own file (signage-answers.php, through tools/signage-content.php), never retyped here. The same edit
// is applied to a preview draft copy (a build) and to the live page (the Deploy session), over the WordPress REST API as the ph-mcp user
// (PH_WP_MCP_AUTH, never printed). ph-website/README.md -> "Retail digital signage answers".
//
//   node ph-website/tools/signage-answers-pages.mjs plan                      what would change on the live page (reads only)
//   node ph-website/tools/signage-answers-pages.mjs preview --ticket <id>     a new draft copy with the edit (never the live page)
//   node ph-website/tools/signage-answers-pages.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot the live page, then write the edit
//   node ph-website/tools/signage-answers-pages.mjs check                     the live page carries the current sections (exit 0) or not (exit 1)
//
//   node ph-website/tools/signage-answers-pages.mjs review [--check]          review/digital-signage.html: the changed bands at 1440 and 390px
//
// Six bands of this page are made here, in the shared layouts (tools/answer-layouts.mjs; ticket XB84WtQed68HSlhf2WU6), top to bottom:
//   ph-ds-security    a split straight after the hero: picture, question, answer; the points as cards, the cited incidents and links below
//   ph-ds-questions   four answer tiles straight after the features: each question with its opening, linking down to its full answer
//   ph-ds-industries  the industry band as eight link tiles (same heading, line, links and words)
//   ph-ds-answers, ph-ds-ai, ph-ds-compare   the four full answers, "What to check" and tables, straight before the FAQ
// Each is found by its CSS id, taken out and put back in its place, so a second run changes nothing; everything else on the page is left
// byte for byte as it is and in its order, so another ticket's change is kept. SA_BANDS (security and the last three) decide the page's
// /llms.txt line. An industry band whose words are not the published ones stops the edit.
// The security ticket (CxXjJCQ1xd1Wp6LxGYyW) also rewords the hero intro and takes out the two low sections its band replaces
// (sa_page_edit()); an intro or section that no longer reads as expected stops the edit. Three lower sections keep their heading and picture
// and have their text shortened to a summary that links to the page that answers it (ticket 3Ik60BYnBoph6BMBAjpJ), so `apply` stops while a
// page the sections link to is not published. A band the page no longer has (SA_GONE: its two questions are on their industry pages, ticket
// PxgoOzIQBmniZYthvrew) is taken out while it still holds the headings it had; a band someone has edited stops the edit.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { page as reviewPage } from './build-answer-layouts-review.mjs';
import { band as layoutBand, icons, php, splitHtml, tilesHtml } from './answer-layouts.mjs';

export const PAGE_ID = 7020;
export const ANCHOR = 'ph-ds-industries';
export const SECURITY = 'ph-ds-security';
export const QUESTIONS = 'ph-ds-questions';
/** The features band (Elementor id) the tiles follow, and the CSS id of the FAQ band the full answers go before. */
export const FEATURES = '1fd8c23';
export const FAQ = 'questions';
/** The newer pages the sections link to: each is published before this page is edited. */
export const LINKED = ['digital-signage-loyalty-pos-data', 'self-hosted-digital-signage', 'best-digital-signage-software-for-retail'];
const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';

let cache = null;
/** { bands, gone, help, sections, page } from signage-answers.php. */
export function content() {
  cache ||= JSON.parse(execFileSync('php', [join(HERE, 'signage-content.php')], { encoding: 'utf8' }));
  return cache;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const idFor = (tag) => 'd5' + createHash('sha1').update(`${PAGE_ID}:signage-answers:${tag}`).digest('hex').slice(0, 5);
const cssId = (e) => (e.settings && !Array.isArray(e.settings) && e.settings._element_id) || '';

// The comparison pages' table look (comparison.php pages), under this page's own class. Below 768px each row becomes a card.
const CSS =
  '.ph-ds-scroll{overflow-x:auto}.ph-ds-t{width:100%;border-collapse:collapse;font-size:16px;line-height:1.5;margin:0}' +
  '.ph-ds-t th,.ph-ds-t td{border:1px solid #D0D5DD;padding:12px 14px;text-align:left;vertical-align:top;background:none}' +
  '.ph-ds-t thead th{background:#F2F4F7;font-weight:600}.ph-ds-t tbody th{font-weight:700;width:22%}' +
  '.ph-ds-note{margin:12px 0 0;font-size:14px;color:#5A6479}.ph-ds-more{margin:12px 0 0}' +
  '.ph-ds-more a{color:#0F7A9A;text-decoration:underline;text-transform:none}' +
  '.ph-ds-src{display:block;margin-top:6px;font-size:14px;color:#5A6479}.ph-ds-src a{font:inherit;color:inherit;text-transform:none!important;text-decoration:underline;overflow-wrap:anywhere}' +
  '@media (max-width:767px){.ph-ds-t thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}' +
  '.ph-ds-t,.ph-ds-t tbody,.ph-ds-t tr,.ph-ds-t th,.ph-ds-t td{display:block;width:auto;box-sizing:border-box}' +
  '.ph-ds-t tr{border:1px solid #D0D5DD;margin:0 0 12px}.ph-ds-t th,.ph-ds-t td{border:0;border-top:1px solid #D0D5DD}' +
  '.ph-ds-t tbody th{width:auto;background:#F2F4F7;border-top:0}' +
  '.ph-ds-t td:before{content:attr(data-label);display:block;font-weight:600;font-size:14px;color:#5A6479;margin:0 0 4px}}';

/** "Source: a, b" as visible links, for a cell whose sources are shown. */
const sourceLinks = (urls) =>
  ` <span class="ph-ds-src">Source: ${urls.map((u) => `<a href="${esc(u)}" target="_blank" rel="nofollow noopener">${esc(u.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a>`).join(', ')}</span>`;

/** A lower section's summary: one paragraph that links to the page that now answers its subject. */
export const summaryHtml = (parts) => `<p>${parts.map((x) => (Array.isArray(x) ? `<a href="${esc(x[1])}" style="color:#0F7A9A;text-decoration:underline;text-transform:none">${esc(x[0])}</a>` : esc(x))).join('')}</p>`;

/** One section's table in this page's first look, which the signage angle pages still use (tools/signage-angle-pages.mjs). A cell about another vendor carries its source pages as an HTML comment, as the comparison pages do. */
export function tableHtml(s) {
  const body = s.rows
    .map((r, i) => {
      const cells = r.slice(1).map((c, j) => {
        const src = s.vs_src && j === 1 ? `<!-- Source: ${s.vs_src[i].map((p) => s.vs_site + p).join(' ')} -->` : '';
        const shown = src && (s.vs_show || []).includes(i) ? sourceLinks(s.vs_src[i].map((p) => s.vs_site + p)) : '';
        return `<td data-label="${esc(s.cols[j + 1])}">${src}${esc(c)}${shown}</td>`;
      });
      return `<tr><th scope="row">${esc(r[0])}</th>${cells.join('')}</tr>`;
    })
    .join('');
  const links = Object.entries(s.links || {}).map(([t, p]) => `<p class="ph-ds-more"><a href="${esc(p)}">${esc(t)}</a></p>`).join('');
  return (
    `<style>${CSS}</style><div class="ph-ds-scroll" role="region" aria-label="${esc(s.question)}" tabindex="0"><table class="ph-ds-t"><thead><tr>` +
    s.cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('') +
    `</tr></thead><tbody>${body}</tbody></table></div>${s.note ? `<p class="ph-ds-note">${esc(s.note)}</p>` : ''}${links}`
  );
}

const UP = `${SITE}/wp-content/uploads/2026/`;
/** How each question is shown: its anchor, tile icon, and picture [ src, alt, width, height ] from the media library. The words are sa_content()'s. */
const LOOK = {
  'What is the most secure way to run digital signage?': {
    img: [UP + '11/ph-blog-hero-real-time-personalisation-in-store-v2.jpg', 'A shopper in front of a digital screen at the entrance of a fashion store', 1680, 944],
    points: ['cloud', 'hub', 'lock', 'shield_lock', 'login', 'verified_user', 'visibility_off'],
  },
  'What should retailers look for in digital signage software?': {
    anchor: 'ph-ds-look-for', icon: 'checklist',
    img: [UP + '11/ph-blog-hero-in-store-retail-media-explained.jpg', 'Digital screens showing fresh produce along a supermarket aisle', 1680, 944],
  },
  'How does personalised in-store digital signage work?': {
    anchor: 'ph-ds-personalised', icon: 'person_search',
    img: [UP + '11/A_modern_retail_store_interior_blending_physical_a-1760911887123.webp', 'A shopper with a phone in a fashion store, where a screen greets them by name with an offer', 1536, 1024],
  },
  'How does AI digital signage work in retail stores?': {
    anchor: 'ph-ds-ai-stores', icon: 'wand_stars',
    img: [UP + '12/endemic-retail-media-hero.webp', 'A shopper holding a bottle of sunscreen beside a shelf-edge screen that shows a beach', 1920, 1072],
  },
  'When is a plain digital signage CMS enough?': {
    anchor: 'ph-ds-cms', icon: 'compare_arrows',
    img: [UP + '11/ph-blog-hero-own-or-outsource-in-store-media.jpg', 'Large advertising screens along a shopping centre walkway', 1680, 944],
  },
};
const look = (s) => {
  if (!LOOK[s.question]) throw new Error(`no picture and icon for "${s.question}" (LOOK)`);
  return LOOK[s.question];
};
const TILES_HEADING = 'What retailers ask about digital signage';
const PAGE = { tone: 'blue', width: 1280 }; // this page's accent and content width
const para = (s) => `<p>${esc(s)}</p>`;
const linkParas = (links) => Object.entries(links || {}).map(([t, p]) => `<p><a href="${esc(p)}">${esc(t)}</a></p>`).join('');

/** The security question: the answer beside the picture, then the points, the cited incidents (each with its source) and the links. */
export function securityHtml(s) {
  const { img, points } = look(s);
  if (points.length !== s.points.length || !points.every((i) => icons().includes(i))) throw new Error('one icon per security point (LOOK)');
  const risks = s.risks.map((r) => `<p>${esc(r.text)} Source: <a href="${esc(r.url)}" target="_blank" rel="nofollow noopener">${esc(r.label)}</a>.</p>`).join('');
  const list = php('ans_points_html', s.points.map(([lead, text], i) => [lead, esc(text), points[i]]));
  return splitHtml({ ...PAGE, hid: 'ph-ds-security-h', heading: s.question, html: para(s.answer), img, below: `${list}<div class="ph-ans-body ph-ans-notes">${risks}</div><div class="ph-ans-body">${linkParas(s.links)}</div>` });
}

/** A full answer: the answer and "What to check" beside the picture, then the table, its note and the links. */
export function answerHtml(s, i) {
  const { anchor, img } = look(s);
  const rows = s.rows.map((r, n) => [r[0], ...r.slice(1).map((c, j) => {
    if (!s.vs_src || j !== 1) return esc(c);
    const urls = s.vs_src[n].map((p) => s.vs_site + p);
    return `<!-- Source: ${urls.join(' ')} -->${esc(c)}${(s.vs_show || []).includes(n) ? sourceLinks(urls).replace('ph-ds-src', 'ph-ans-src') : ''}`;
  })]);
  const table = php('ans_table_html', { label: s.question, cols: s.cols, rows, us: s.cols.findIndex((c) => c.includes('Personalisation Hub')) });
  const after = (s.note ? `<p class="ph-ans-fine">${esc(s.note)}</p>` : '') + linkParas(s.links);
  return splitHtml({
    ...PAGE, id: anchor, heading: s.question, img, flip: i % 2 === 1, paper: i % 2 === 0,
    html: `${para(s.answer)}<p><strong>What to check</strong></p><ul>${s.check.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>`,
    below: table + (after ? `<div class="ph-ans-body">${after}</div>` : ''),
  });
}

const full = () => content().sections.filter((s) => s.band !== SECURITY);

/** The four questions as tiles: the opening of each answer, whole sentences, and a link down to the full answer. */
export const questionsHtml = () => tilesHtml({ ...PAGE, hid: 'ph-ds-questions-h', heading: TILES_HEADING, items: full().map((s) => ({ q: s.question, html: para(s.answer), icon: look(s).icon, href: '#' + look(s).anchor })) });

export function industriesHtml() {
  const { heading, intro, items } = content().page.industries;
  if (!items.every((x) => icons().includes(x[3]))) throw new Error('an industry tile has no icon');
  return php('ans_links_html', { ...PAGE, paper: true, hid: 'ph-ds-industries-h', heading, intro: para(intro), items: items.map(([label, href, text, icon]) => ({ label, href, text, icon })) });
}
/** The industry band as it was published (legacy-copy-v5.php): its heading, then its text. */
export function industriesBefore() {
  const { heading, intro, items } = content().page.industries;
  return [heading, `${para(intro)}<ul>${items.map(([label, href, text]) => `<li><a href="${esc(href)}" style="color: #169bc2; text-transform: none;">${esc(label)}</a>: ${esc(text)}</li>`).join('')}</ul>`];
}

const TITLES = { [SECURITY]: 'Answers: secure digital signage', [QUESTIONS]: 'Answers: four questions as tiles', [ANCHOR]: 'Digital Signage by Industry', 'ph-ds-answers': 'Answers: retail digital signage', 'ph-ds-ai': 'Answers: AI digital signage', 'ph-ds-compare': 'Answers: CMS or platform' };

/** The sections of one band, as HTML. */
export function bandHtml(id) {
  if (id === QUESTIONS) return [questionsHtml()];
  if (id === ANCHOR) return [industriesHtml()];
  return content().sections.filter((s) => s.band === id).map((s) => (s.points ? securityHtml(s) : answerHtml(s, full().indexOf(s))));
}

/** One top-level band: the shared layouts' container (class ph-ans-band) with one HTML widget per section, under the band's CSS id. */
export function band(id) {
  const parts = bandHtml(id);
  const b = layoutBand(idFor(id), parts[0]);
  b.settings = { ...b.settings, _element_id: id, _title: TITLES[id] };
  b.elements = parts.map((html, i) => ({ ...b.elements[0], id: b.id + (i + 1), settings: { html } }));
  return b;
}

function find(els, id) {
  for (const e of els || []) {
    const hit = e.id === id ? e : find(e.elements, id);
    if (hit) return hit;
  }
  return null;
}

function allIds(els, out = []) {
  for (const e of els || []) {
    out.push(e.id);
    allIds(e.elements, out);
  }
  return out;
}

/** The edit on the page's Elementor data (the parsed list). Returns { data, changes, problems }; the input is not changed. */
export function applyEdits(input) {
  if (!Array.isArray(input)) throw new Error('Elementor data is not a list');
  const data = JSON.parse(JSON.stringify(input));
  const changes = [];
  const problems = [];
  for (const id of [ANCHOR, FAQ]) if (!data.some((e) => cssId(e) === id)) return { data, changes, problems: [`band #${id} not found at the top level: nothing inserted`] };
  const { hero, merged, sides, summaries } = content().page;
  const has = (e, id) => e.id === id || (e.elements || []).some((x) => has(x, id));
  const top = data.findIndex((e) => has(e, hero.id));
  const intro = top < 0 ? null : find(data, hero.id);
  const said = intro ? String(intro.settings.editor || '').replace(/^<p>|<\/p>$/g, '') : '';
  if (said === hero.old) {
    intro.settings.editor = `<p>${hero.new}</p>`;
    changes.push('hero intro names the risk');
  } else if (said !== hero.new) problems.push(`hero intro ${hero.id} is not the text this edit expects: look at the page first`);
  for (const [id, title] of Object.entries(merged)) {
    const i = data.findIndex((e) => e.id === id);
    if (i < 0) continue;
    if (!wordsOf(data[i]).includes(title)) problems.push(`section ${id} no longer reads "${title}": look at the page first`);
    else {
      data.splice(i, 1);
      changes.push(`section "${title}" taken out (merged into #${SECURITY})`);
    }
  }
  for (const [id, titles] of Object.entries(content().gone)) {
    const i = data.findIndex((e) => cssId(e) === id);
    if (i < 0) continue;
    const had = headingsOf(data[i]);
    if (JSON.stringify(had) !== JSON.stringify(titles)) problems.push(`band #${id} no longer holds only the questions that moved (${had.join(' ')}): look at the page first`);
    else {
      data.splice(i, 1);
      changes.push(`#${id} taken out (its questions are on their industry pages)`);
    }
  }
  for (const [id, s] of Object.entries(summaries)) {
    const e = find(data, id);
    if (!e) continue;
    if (e.settings.editor === s.old) {
      e.settings.editor = summaryHtml(s.new);
      changes.push(`section text ${id} shortened to a summary with its link`);
    } else if (e.settings.editor !== summaryHtml(s.new)) problems.push(`section text ${id} is not the text this edit replaces: look at the page first`);
  }
  const industries = data.find((e) => cssId(e) === ANCHOR);
  if (![industriesBefore(), [industriesHtml()]].some((x) => JSON.stringify(x) === JSON.stringify(wordsOf(industries)))) problems.push(`band #${ANCHOR} does not hold the published words: look at the page first`);
  if (problems.length) return { data, changes, problems };
  for (const [id, dir] of Object.entries(sides)) {
    const e = data.find((x) => x.id === id);
    if (!e || Array.isArray(e.settings) || e.settings.flex_direction === dir) continue;
    e.settings.flex_direction = dir;
    changes.push(`section ${id}: picture on the other side, so the sections still alternate`);
  }
  // Take this tool's bands out, then put each group back in its place; what is left keeps its order.
  const [, ...low] = content().bands;
  const was = new Map(data.map((e, i) => [cssId(e), [e, i]]).filter(([id]) => id in TITLES));
  const order = data.map((e) => e.id).join();
  const rest = data.filter((e) => !was.has(cssId(e)));
  const put = (at, ids) => rest.splice(at, 0, ...ids.map(band));
  put(rest.findIndex((e) => cssId(e) === FAQ), low);
  const features = rest.findIndex((e) => e.id === FEATURES);
  if (features < 0) return { data, changes, problems: [`the features band ${FEATURES} is not on the page: look at the page first`] };
  put(features + 1, [QUESTIONS, ANCHOR]);
  put(rest.findIndex((e) => has(e, hero.id)) + 1, [SECURITY]);
  data.splice(0, data.length, ...rest);
  for (const id of Object.keys(TITLES)) {
    const i = data.findIndex((e) => cssId(e) === id);
    const old = was.get(id);
    changes.push(!old ? `#${id} added (top-level position ${i + 1})` : JSON.stringify(old[0]) === JSON.stringify(data[i]) ? `#${id} already there` : `#${id} replaced by the current text and layout (top-level position ${i + 1}, was ${old[1] + 1})`);
  }
  if (order !== data.map((e) => e.id).join() && changes.every((c) => c.endsWith('already there'))) changes.push('the bands are put back in their order');
  const ids = allIds(data);
  if (new Set(ids).size !== ids.length) problems.push('two elements would share an id');
  return { data, changes, problems };
}

const wordsOf = (e, out = []) => {
  const s = e.settings || {};
  if (e.elType === 'widget') out.push(s.title ?? s.editor ?? s.html ?? '');
  for (const k of e.elements || []) wordsOf(k, out);
  return out;
};
/** The headings in an element, in order. */
const headingsOf = (e) => [...(e.widgetType === 'heading' ? [String(e.settings.title || '')] : []), ...(e.elements || []).flatMap(headingsOf)];
/** True when the data carries every band with the current text, and none the page no longer has. Elementor may add settings when it saves, so the text is compared, not the JSON. */
export function isApplied(data) {
  const { hero, merged, summaries } = content().page;
  const intro = find(data, hero.id);
  if (!intro || intro.settings.editor !== `<p>${hero.new}</p>` || data.some((e) => e.id in merged || cssId(e) in content().gone)) return false;
  if (Object.entries(summaries).some(([id, s]) => { const e = find(data, id); return e && e.settings.editor !== summaryHtml(s.new); })) return false;
  return Object.keys(TITLES).every((id) => {
    const b = data.find((e) => cssId(e) === id);
    return !!b && JSON.stringify(wordsOf(b)) === JSON.stringify(wordsOf(band(id)));
  });
}

/* ------------------------------------------------------------------ Preview and review */

const ENHANCE = join(HERE, '..', 'snippets', 'ph-industry-enhancements', 'enhance.css');
const REVIEW = join(HERE, '..', 'review', 'digital-signage.html');
/** A draft's own copy of the layout styles, because the live enhance.css has the new ones only after the deploy. Never on the live page. */
export function withPreviewStyles(data) {
  const css = /\/\* The parts under or beside a question[\s\S]*?\/\* end of the parts \*\//.exec(readFileSync(ENHANCE, 'utf8'))[0];
  const b = layoutBand(idFor('preview-styles'), `<style>${css}</style>`);
  return [...data, b];
}
export const reviewHtml = () => reviewPage(['ph-ds-security', QUESTIONS, ANCHOR, 'ph-ds-answers', 'ph-ds-ai', 'ph-ds-compare'].flatMap(bandHtml).join('\n'), {
  by: 'signage-answers-pages.mjs review',
  title: '/digital-signage/: the redesigned question sections',
  intro: "The changed sections of /digital-signage/ in page order, with the page's own words. On the page, the features band sits between the security question and the four tiles, and the picture sections and pricing sit between the industry tiles and the full answers.",
});

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

async function wp(method, path, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + path, {
      method,
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    // A read is retried; a write only when the answer is Cloudflare's own page, which never reached WordPress.
    const edge = (r.status === 429 || r.status === 503) && (method === 'GET' || /Just a moment|cloudflare/i.test(text));
    if (edge && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}
const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
const dataOf = (page) => JSON.parse(page.meta._elementor_data || '[]');

function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check', 'review'].includes(cmd)) {
    console.error('usage: signage-answers-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check | review [--check]');
    return 2;
  }
  if (cmd === 'review') {
    const html = reviewHtml();
    if (!argv.includes('--check')) writeFileSync(REVIEW, html);
    const ok = readFileSync(REVIEW, 'utf8') === html;
    console.log(ok ? 'review/digital-signage.html is current' : 'review/digital-signage.html is stale; run signage-answers-pages.mjs review');
    return ok ? 0 : 1;
  }
  const page = await readPage(PAGE_ID);
  const live = dataOf(page);
  if (cmd === 'check') {
    const ok = isApplied(live);
    console.log(`${ok ? 'OK  ' : 'MISSING'} ${PAGE_ID} /digital-signage/`);
    return ok ? 0 : 1;
  }
  const { data, changes, problems } = applyEdits(live);
  console.log(`${PAGE_ID} /digital-signage/, status ${page.status}, modified ${page.modified_gmt}`);
  for (const c of changes) console.log('  - ' + c);
  for (const p of problems) console.log('  ! ' + p);
  if (problems.length) return 1;
  if (cmd === 'plan') return 0;
  if (cmd === 'preview') {
    const ticket = arg('--ticket');
    if (!ticket) throw new Error('preview needs --ticket <id>');
    const title = `${page.title.raw} (preview ${ticket})`;
    const draft = withPreviewStyles(data);
    // Always a NEW draft (a REST write does not clear Elementor's element cache); this ticket's earlier drafts, found by their exact
    // title, go to the trash afterwards. Nothing else is ever deleted.
    const olds = (await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`)).filter((p) => p.title.raw === title && p.status === 'draft');
    const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, draft) });
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(draft);
    console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
    if (back.status !== 'draft' || !same) return 1;
    for (const o of olds) {
      await wp('DELETE', `/wp/v2/pages/${o.id}`);
      console.log(`  => earlier draft ${o.id} of this ticket moved to the trash`);
    }
    return 0;
  }
  for (const slug of LINKED) {
    const live = (await wp('GET', `/wp/v2/pages?status=publish&slug=${slug}`)).some((p) => p.slug === slug);
    if (!live) {
      console.log(`  ! /${slug}/ is not published yet, and the page would link to it: nothing was written`);
      return 1;
    }
  }
  const dir = arg('--snapshots');
  if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
  const fs = await import('node:fs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/page-${PAGE_ID}.json`, JSON.stringify({ id: PAGE_ID, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
  await wp('POST', `/wp/v2/pages/${PAGE_ID}`, { meta: { _elementor_data: JSON.stringify(data) } });
  const ok = isApplied(dataOf(await readPage(PAGE_ID)));
  console.log(`  => live page ${PAGE_ID} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${dir}/page-${PAGE_ID}.json`);
  return ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('signage-answers-pages: ' + e.message);
      process.exit(2);
    },
  );
}
