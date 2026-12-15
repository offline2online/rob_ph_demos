#!/usr/bin/env node
// Search & AI: industry pages, signage and connected wording (15 Dec 2026, ticket HUjKekXDdgYX69DEh6wy): the Elementor and SEOPress
// edits to the nine industry pages and the home page.
//
// One description of the edits (PAGES below, with the copy read from the snippet's own data: industry-faq.php for the FAQ and the
// connected band, pages/seo-targets.json for the titles and H2s), applied the same way to a preview draft copy (a build) and to the
// live page (the Deploy session), over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed).
// ph-website/README.md -> "Search & AI: industry pages, signage and connected wording".
//
//   node ph-website/tools/industry-search-pages.mjs plan                      what would change on the live pages (reads only)
//   node ph-website/tools/industry-search-pages.mjs preview --ticket <id>     a draft copy of each page with the edits (never a live page)
//   node ph-website/tools/industry-search-pages.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot each live page, then write the edits
//   node ph-website/tools/industry-search-pages.mjs check                     live pages carry the edits (exit 0) or not (exit 1)
//
// What changes:
// - the six industry pages (pharmacy, telco, hospitality, fashion, QSR, banking): the "Personalisation Hub for <industry>" H2 becomes
//   the page's signage and personalisation phrase (seo-targets.json "h2"), the SEOPress title, description and social fields become the
//   seo-targets.json values, and the closing FAQ cards are replaced by the empty ph-ind-faq container (the Fuel & Convenience pattern),
//   which the snippet fills from industry-faq.php, so the page, its FAQPage JSON-LD and its twin print one list. A live question the list
//   does not carry is reported as a problem, never dropped silently. The slogan H1s are not touched.
// - all nine industry pages: a "Connected across app, web and store" band (CSS ID ph-connected) after the "Your cloud. Your data. Your
//   screens." band, built from that band's own layout and classes, with the entry's 'connected' copy and its three links.
// - every page edited here, and the home page: links to the retired /retail-media-platform/ point straight at
//   /white-label-retail-media-platform/ (on Home: container 205de96's wrapper link and the icon 972d063).
//
// Preview drafts differ from the live edit in one way: the snippet that fills ph-ind-faq only runs on the published page (and is not
// deployed while the ticket is in testing), so a draft shows the same questions as Elementor cards in the page's existing FAQ card
// style, typed from the same list. The live page gets the empty container.
//
// Every edit is idempotent and made on the page's own current Elementor data (never by copying a page over another), so another
// ticket's changes to the same page are kept.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FAQ_MOUNT = 'ph-ind-faq';
export const CONNECTED_ID = 'ph-connected';
export const CONNECTED_H = 'Connected across app, web and store';
export const CONNECTED_EYEBROW = 'Omnichannel';
export const OLD_URL = '/retail-media-platform/';
export const NEW_URL = '/white-label-retail-media-platform/';
const CLOUD_H = 'Your cloud. Your data. Your screens.';
const LINK_CSS = '& a { font-family: inherit; font-size: inherit; font-weight: inherit; line-height: inherit; color: inherit; text-transform: none !important; text-decoration: underline; }';

/** page id -> what changes. `key`: the industry-faq.php entry; `six`: the H2, FAQ and SEO edits apply. */
export const PAGES = {
  9893: { key: 'pharmacy', name: 'Pharmacy', six: true, h2From: 'Personalisation Hub for Pharmacy' },
  9878: { key: 'telco', name: 'Telco Retail', six: true, h2From: 'Personalisation Hub for Telco Retail' },
  9861: { key: 'hospitality', name: 'Pubs & Hospitality', six: true, h2From: 'Personalisation Hub for Pubs & Hospitality' },
  10002: { key: 'fashion', name: 'Fashion & Department Stores', six: true, h2From: 'Personalisation Hub for Fashion & Department Stores' },
  10018: { key: 'qsr', name: 'Quick Service Restaurants', six: true, h2From: 'Personalisation Hub for Quick Service Restaurants' },
  10034: { key: 'banking', name: 'Banking', six: true, h2From: 'Personalisation Hub for Banking' },
  9845: { key: 'convenience', name: 'Fuel & Convenience' },
  9986: { key: 'grocery', name: 'Grocery & Supermarkets' },
  9971: { key: 'retail-media', name: 'Retail Media' },
  2389: { key: '', name: 'Home', linksOnly: true },
};

/* ------------------------------------------------------------------ the copy, from the snippet's own data */

let cache = null;
/** { faq: industry-faq.php as JSON, seo: path -> seo-targets.json page }. php reads the PHP data file, so the copy is never retyped. */
export function copy() {
  if (cache) return cache;
  const file = join(ROOT, 'snippets/ph-industry-enhancements/industry-faq.php');
  const faq = JSON.parse(execFileSync('php', ['-r', 'echo json_encode(require $argv[1], JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES);', file], { encoding: 'utf8' }));
  const seo = {};
  for (const p of JSON.parse(readFileSync(join(ROOT, 'pages/seo-targets.json'), 'utf8')).pages) seo[p.path] = p;
  cache = { faq, seo };
  return cache;
}
export const pathOf = (key) => `/industries/${key}/`;

/* ------------------------------------------------------------------ Elementor data helpers (V4 atomic elements) */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
const val = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);
const sv = (e) => (e && e.settings && !Array.isArray(e.settings) ? e.settings : {});
export const textOf = (e) => unesc(String(val(sv(e).title) ?? val(sv(e).paragraph) ?? '')).replace(/<[^>]+>/g, '');
const cssId = (e) => val(sv(e)._cssid) || '';
const classes = (e) => (sv(e).classes && Array.isArray(sv(e).classes.value) ? sv(e).classes.value : []);

function walk(els, fn, parent = null) {
  for (const e of els || []) {
    if (fn(e, parent) === false) return false;
    if (walk(e.elements, fn, e) === false) return false;
  }
  return true;
}
function find(els, pred) {
  let hit = null;
  walk(els, (e) => (pred(e) ? ((hit = e), false) : true));
  return hit;
}
function parentOf(els, target) {
  let hit = null;
  walk(els, (e, p) => (e === target ? ((hit = p), false) : true));
  return hit;
}
function pathTo(els, target, trail = []) {
  for (const e of els || []) {
    if (e === target) return [...trail, e];
    const r = pathTo(e.elements, target, [...trail, e]);
    if (r) return r;
  }
  return null;
}
const allIds = (data) => {
  const s = new Set();
  walk(data, (e) => void s.add(e.id));
  return s;
};
/** Deterministic new element ids (7 hex), unique on the page. */
function idMaker(pageId, data) {
  const used = allIds(data);
  return (tag) => {
    for (let n = 0; ; n++) {
      const id = createHash('sha1').update(`${pageId}:${tag}:${n}`).digest('hex').slice(0, 7);
      if (!used.has(id) && /[a-f]/.test(id)) {
        used.add(id);
        return id;
      }
    }
  };
}
function reId(el, newId, tag) {
  const out = JSON.parse(JSON.stringify(el));
  let n = 0;
  walk([out], (e) => {
    const old = e.id;
    e.id = newId(`${tag}:${n++}`);
    // local style classes are named after the element (e-<id>-...): rename them with it
    if (e.styles) {
      const styles = {};
      for (const [k, v] of Object.entries(e.styles)) {
        const nk = k.replace(old, e.id);
        styles[nk] = { ...v, id: nk };
        if (sv(e).classes) sv(e).classes.value = classes(e).map((c) => (c === k ? nk : c));
      }
      e.styles = styles;
    }
  });
  return out;
}
const localStyle = (id, props, css) => ({
  id,
  label: 'local',
  type: 'class',
  variants: [{ meta: { breakpoint: 'desktop', state: null }, props, custom_css: css ? { raw: Buffer.from(css).toString('base64') } : null }],
});

/** The connected band's paragraph HTML from an entry's 'connected' list. */
export function connectedHtml(entry) {
  return (entry.connected || []).map((p) => (Array.isArray(p) ? `<a href="${esc(p[1])}">${esc(p[0])}</a>` : esc(p))).join('');
}
export const connectedText = (entry) => (entry.connected || []).map((p) => (Array.isArray(p) ? p[0] : p)).join('');

/** The "Your cloud. Your data. Your screens." band (top level) and its heading, or nulls. */
function cloudBand(data) {
  const h = find(data, (e) => e.widgetType === 'e-heading' && textOf(e) === CLOUD_H);
  if (!h) return { band: null, heading: null };
  const band = data.find((top) => find([top], (e) => e === h)) || null;
  return { band, heading: h };
}

/** A new connected band, built from the cloud band's own containers and classes (eyebrow, H2, one paragraph; its cards dropped). */
export function connectedBand(pageId, data, entry) {
  const { band, heading } = cloudBand(data);
  if (!band) return null;
  const newId = idMaker(pageId, data);
  const trail = pathTo([band], heading); // band > ... > header group > heading
  const keepIds = new Set(trail.map((e) => e.id));
  const header = trail[trail.length - 2];
  const prune = (e) => {
    const c = JSON.parse(JSON.stringify({ ...e, elements: [] }));
    if (e === header) {
      // eyebrow container(s) before the heading, then the heading
      const at = e.elements.indexOf(heading);
      c.elements = e.elements.slice(0, at + 1).map((k) => JSON.parse(JSON.stringify(k)));
    } else c.elements = e.elements.filter((k) => keepIds.has(k.id)).map(prune);
    return c;
  };
  const nb = prune(band);
  // the paragraph style the page uses straight under its H2s
  let pClasses = ['g-434e645'];
  walk(data, (e) => {
    const kids = e.elements || [];
    for (let i = 0; i + 1 < kids.length; i++) {
      if (kids[i].widgetType === 'e-heading' && val(sv(kids[i]).tag) === 'h2' && kids[i + 1].widgetType === 'e-paragraph') {
        pClasses = classes(kids[i + 1]).filter((c) => c.startsWith('g-'));
        return false;
      }
    }
    return true;
  });
  const out = reId(nb, newId, 'band');
  const hd = find([out], (e) => e.widgetType === 'e-heading' && textOf(e) === CLOUD_H);
  sv(hd).title = { $$type: 'escaped-html', value: esc(CONNECTED_H) };
  const eyebrow = find([out], (e) => e.widgetType === 'e-paragraph');
  if (eyebrow && eyebrow !== hd) sv(eyebrow).paragraph = { $$type: 'escaped-html', value: CONNECTED_EYEBROW };
  const group = parentOf([out], hd);
  const pid = newId('para');
  const pStyle = `e-${pid}-lk`;
  group.elements.splice(group.elements.indexOf(hd) + 1, 0, {
    id: pid,
    elType: 'widget',
    settings: { classes: { $$type: 'classes', value: [...pClasses, pStyle] }, paragraph: { $$type: 'escaped-html', value: connectedHtml(entry) } },
    elements: [],
    widgetType: 'e-paragraph',
    editor_settings: { title: 'Connected copy (industry-faq.php connected)' },
    version: '0.0',
    styles: { [pStyle]: localStyle(pStyle, {}, LINK_CSS) },
  });
  const bStyle = `e-${out.id}-cx`;
  sv(out).classes = { $$type: 'classes', value: [...classes(out).filter((c) => c.startsWith('g-')), bStyle] };
  sv(out)._cssid = { $$type: 'string', value: CONNECTED_ID };
  out.styles = { ...(out.styles || {}), [bStyle]: localStyle(bStyle, { padding: { $$type: 'dimensions', value: { 'block-start': { $$type: 'size', value: { size: 0, unit: 'px' } } } } }) };
  out.editor_settings = { ...(out.editor_settings || {}), title: `${CONNECTED_H} (${CONNECTED_ID})` };
  return out;
}

/** The FAQ band's card wrapper: the container holding the question cards (the highest one without the band's "... ask us." heading). */
export function faqWrapper(data) {
  const ask = find(data, (e) => e.widgetType === 'e-heading' && /ask us\.?$/i.test(textOf(e)));
  if (!ask) return { ask: null, wrapper: null, questions: [] };
  const band = data.find((top) => find([top], (e) => e === ask));
  let wrapper = null;
  walk([band], (e) => {
    if (e === band || find([e], (k) => k === ask)) return true;
    const hs = [];
    walk([e], (k) => void (k.widgetType === 'e-heading' && val(sv(k).tag) === 'h3' && hs.push(k)));
    if (hs.length >= 1 || cssId(e) === FAQ_MOUNT) {
      wrapper = e;
      return false;
    }
    return true;
  });
  const questions = [];
  if (wrapper) walk([wrapper], (k) => void (k.widgetType === 'e-heading' && questions.push(textOf(k))));
  return { ask, wrapper, questions };
}

/** Replace links to the retired /retail-media-platform/ in every string of the data. Returns how many were changed. */
export function repointOldLinks(data) {
  let n = 0;
  const re = /(?<!white-label-)\/retail-media-platform\//g;
  const fix = (o) => {
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === 'string') {
        const nv = v.replace(re, () => (n++, NEW_URL));
        if (nv !== v) o[k] = nv;
      } else if (v && typeof v === 'object') fix(v);
    }
  };
  fix(data);
  return n;
}
const hasOldLink = (data) => /(?<!white-label-)\/retail-media-platform\//.test(JSON.stringify(data));

/**
 * Apply one page's edits to its Elementor data (the parsed _elementor_data array). mode 'live' (the deploy) or 'preview' (a draft).
 * Returns { data, changes, problems }.
 */
export function applyEdits(pageId, data, mode = 'live') {
  const page = PAGES[pageId];
  if (!page) throw new Error(`no edits for page ${pageId}`);
  if (!Array.isArray(data)) throw new Error(`page ${pageId}: Elementor data is not a list`);
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const entry = page.key ? copy().faq[page.key] : null;
  if (page.key && !entry) problems.push(`industry-faq.php has no entry "${page.key}"`);

  if (page.six && entry) {
    const target = copy().seo[pathOf(page.key)];
    const h2 = find(out, (e) => e.widgetType === 'e-heading' && val(sv(e).tag) === 'h2' && [page.h2From, target.h2].includes(textOf(e)));
    if (!h2) problems.push(`H2 "${page.h2From}" not found`);
    else if (textOf(h2) === target.h2) changes.push('H2 already says the new text');
    else {
      sv(h2).title = { $$type: 'escaped-html', value: esc(target.h2) };
      changes.push(`H2 "${page.h2From}" -> "${target.h2}"`);
    }
    const { wrapper, questions } = faqWrapper(out);
    const listed = entry.faq.map((qa) => qa[0]);
    if (!wrapper) problems.push('FAQ band ("... ask us.") or its question cards not found');
    else if (mode === 'live') {
      if (cssId(wrapper) === FAQ_MOUNT && !(wrapper.elements || []).length) changes.push('FAQ already the empty ph-ind-faq container');
      else {
        const lost = questions.filter((q) => !listed.includes(q));
        if (lost.length) problems.push(`live FAQ question(s) not in industry-faq.php: ${lost.join(' | ')}`);
        else {
          const ls = `e-${wrapper.id}-faq`;
          const c = {
            id: wrapper.id,
            elType: 'e-flexbox',
            settings: { classes: { $$type: 'classes', value: [...classes(wrapper).filter((k) => k.startsWith('g-')), ls] }, _cssid: { $$type: 'string', value: FAQ_MOUNT } },
            elements: [],
            isInner: false,
            styles: { [ls]: localStyle(ls, { width: { $$type: 'size', value: { size: 100, unit: '%' } }, display: { $$type: 'string', value: 'block' } }) },
            editor_settings: { title: `FAQ (rendered by code: ${FAQ_MOUNT})` },
            version: '0.0',
          };
          const p = parentOf(out, wrapper);
          (p ? p.elements : out).splice((p ? p.elements : out).indexOf(wrapper), 1, c);
          changes.push(`FAQ: ${questions.length} Elementor cards -> empty ${FAQ_MOUNT} container (the snippet prints the ${listed.length} questions)`);
        }
      }
    } else {
      // preview: the same questions as cards, in the page's own card style
      const cards = [];
      walk([wrapper], (k) => void (k.elements && k.elements.some((c) => c.widgetType === 'e-heading' && val(sv(c).tag) === 'h3') && k.elements.some((c) => c.widgetType === 'e-paragraph') && cards.push(k)));
      if (JSON.stringify(questions) === JSON.stringify(listed)) changes.push(`FAQ already shows the ${listed.length} questions`);
      else if (!cards.length) problems.push('no FAQ card to copy the style from');
      else {
        const lost = questions.filter((q) => !listed.includes(q));
        if (lost.length) problems.push(`live FAQ question(s) not in industry-faq.php: ${lost.join(' | ')}`);
        const list = parentOf([wrapper], cards[0]) || wrapper;
        const newId = idMaker(pageId, out);
        list.elements = entry.faq.map((qa, i) => {
          const c = reId(cards[0], newId, `faq${i}`);
          const h = c.elements.find((k) => k.widgetType === 'e-heading');
          const a = c.elements.find((k) => k.widgetType === 'e-paragraph');
          sv(h).title = { $$type: 'escaped-html', value: esc(qa[0]) };
          sv(a).paragraph = { $$type: 'escaped-html', value: esc(qa[1]) };
          return c;
        });
        changes.push(`FAQ: ${questions.length} -> ${listed.length} question cards (preview only; live gets the ${FAQ_MOUNT} container)`);
      }
    }
  }

  if (entry && !page.linksOnly) {
    if (!entry.connected) problems.push(`industry-faq.php "${page.key}" has no 'connected' copy`);
    else if (find(out, (e) => cssId(e) === CONNECTED_ID)) changes.push('connected band already there');
    else {
      const nb = connectedBand(pageId, out, entry);
      if (!nb) problems.push(`"${CLOUD_H}" band not found`);
      else {
        const { band } = cloudBand(out);
        out.splice(out.indexOf(band) + 1, 0, nb);
        changes.push(`connected band added after "${CLOUD_H}" (top-level position ${out.indexOf(nb) + 1} of ${out.length})`);
      }
    }
  }

  const n = repointOldLinks(out);
  if (n) changes.push(`${n} link(s) to ${OLD_URL} -> ${NEW_URL}`);
  return { data: out, changes, problems };
}

/** The SEOPress meta the six pages get (title, description and the Facebook and X fields), or {}. */
export function seoMeta(pageId) {
  const page = PAGES[pageId];
  if (!page.six) return {};
  const t = copy().seo[pathOf(page.key)];
  return {
    _seopress_titles_title: t.title,
    _seopress_titles_desc: t.description,
    _seopress_social_fb_title: t.title,
    _seopress_social_fb_desc: t.description,
    _seopress_social_twitter_title: t.title,
    _seopress_social_twitter_desc: t.description,
  };
}

/** True when live data (and meta) carry every edit for the page. */
export function isApplied(pageId, data, meta = {}) {
  const page = PAGES[pageId];
  if (hasOldLink(data)) return false;
  if (page.linksOnly) return true;
  if (!find(data, (e) => cssId(e) === CONNECTED_ID)) return false;
  if (!page.six) return true;
  const t = copy().seo[pathOf(page.key)];
  const h2ok = !!find(data, (e) => e.widgetType === 'e-heading' && val(sv(e).tag) === 'h2' && textOf(e) === t.h2);
  const faqok = !!find(data, (e) => cssId(e) === FAQ_MOUNT && !(e.elements || []).length);
  const seo = seoMeta(pageId);
  return h2ok && faqok && Object.entries(seo).every(([k, v]) => meta[k] === undefined || meta[k] === v);
}

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

const SITE = 'https://personalisationhub.com';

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

/** The meta a draft copy carries: Elementor data and settings, and the SEOPress fields (with the new ones), so the preview shows the page's own head. */
function copyMeta(page, data, seo) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) {
    if (k.startsWith('_seopress_') && (typeof v === 'string' ? v !== '' : false)) meta[k] = v;
  }
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return { ...meta, ...seo };
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: industry-search-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check');
    return 2;
  }
  const only = arg('--page');
  let rc = 0;
  for (const id of Object.keys(PAGES).map(Number)) {
    if (only && String(id) !== only) continue;
    const page = PAGES[id];
    const wpPage = await readPage(id);
    const live = dataOf(wpPage);
    const seo = seoMeta(id);
    if (cmd === 'check') {
      const ok = isApplied(id, live, wpPage.meta);
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${page.name}`);
      if (!ok) rc = 1;
      continue;
    }
    const { data, changes, problems } = applyEdits(id, live, cmd === 'preview' ? 'preview' : 'live');
    console.log(`${id} ${page.name}, status ${wpPage.status}, modified ${wpPage.modified_gmt}`);
    for (const c of changes) console.log('  - ' + c);
    if (seo._seopress_titles_title) console.log(`  - SEO title "${wpPage.meta._seopress_titles_title}" -> "${seo._seopress_titles_title}" (and description, Facebook and X fields)`);
    for (const p of problems) console.log('  ! ' + p);
    if (problems.length) rc = 1;
    if (cmd === 'plan' || problems.length) continue;
    if (cmd === 'preview') {
      const ticket = arg('--ticket');
      if (!ticket) throw new Error('preview needs --ticket <id>');
      const title = `${wpPage.title.raw} (preview ${ticket})`;
      const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
      // Always a NEW draft: Elementor keeps a draft's rendered HTML cached, and a REST meta write does not clear it, so an updated old
      // draft keeps rendering its previous content. This ticket's earlier drafts of the same page (found by their exact title) are
      // moved to the trash afterwards; nothing else is ever deleted.
      const olds = found.filter((p) => p.title.raw === title && p.status === 'draft');
      const body = { title, status: 'draft', template: wpPage.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(wpPage, data, seo) };
      const made = await wp('POST', '/wp/v2/pages', body);
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(data);
      const seoSame = Object.entries(seo).every(([k, v]) => back.meta[k] === v);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}${seoSame ? '' : ', SEO fields DIFFER'}`);
      if (back.status !== 'draft' || !same || !seoSame) rc = 1;
      else {
        for (const o of olds) {
          if (o.id === made.id || !/ \(preview [A-Za-z0-9]+\)$/.test(o.title.raw)) continue;
          await wp('DELETE', `/wp/v2/pages/${o.id}`);
          console.log(`  => earlier draft ${o.id} of this ticket moved to the trash`);
        }
      }
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
      const fs = await import('node:fs');
      fs.mkdirSync(dir, { recursive: true });
      const snapMeta = {};
      for (const k of Object.keys(seo)) snapMeta[k] = wpPage.meta[k];
      fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: wpPage.modified_gmt, title: wpPage.title.raw, meta: snapMeta, _elementor_data: wpPage.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(data), ...seo } });
      const back = await readPage(id);
      const ok = isApplied(id, dataOf(back), back.meta);
      console.log(`  => live page ${id} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${dir}/page-${id}.json`);
      if (!ok) rc = 1;
    }
  }
  return rc;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('industry-search-pages: ' + e.message);
      process.exit(2);
    },
  );
}
