#!/usr/bin/env node
// Search & AI: four retail media questions from Google page 2 to page 1 (27 Dec 2026, ticket MnuJ1OTkT79uO25C6JV1): the Elementor
// and SEOPress edits to /industries/retail-media/ (9971), /white-label-retail-media-platform/ (3266) and /personalisation/ (3566).
//
// One description of the edits (PAGES below; titles, descriptions and H1s read from pages/seo-targets.json), applied the same way to
// a preview draft copy (a build) and to the live page (the Deploy session), over the WordPress REST API as the ph-mcp user
// (PH_WP_MCP_AUTH, never printed). ph-website/README.md -> "Search & AI: four retail media questions from page 2 to page 1".
//
//   node ph-website/tools/page-one-pages.mjs plan                      what would change on the live pages (reads only)
//   node ph-website/tools/page-one-pages.mjs preview --ticket <id>     a draft copy of each page with the edits (never a live page)
//   node ph-website/tools/page-one-pages.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot each live page, then write the edits
//   node ph-website/tools/page-one-pages.mjs check                     live pages carry the edits (exit 0) or not (exit 1)
//   node ph-website/tools/page-one-pages.mjs restore --snapshots <dir> DEPLOY ONLY: put each page back from its snapshot
//
// What changes:
// - 9971 and 3266: the SEOPress title, description and social fields become the seo-targets.json values and the H1 its "h1" (9971:
//   the search phrase, word for word; 3266 keeps "White Label Retail Media Platform", because the longer heading wraps to four lines
//   at 1280 and pushes the button below the fold, which the rendered layout check fails); and a short-answer band (CSS ID ph-answer-lead) is added as the element straight
//   after the hero: for each of the page's two questions, the search phrase as an h2 and a direct answer of two or three sentences.
//   The band is built from one of the page's own text bands (its containers, classes and type styles), so it follows the page design
//   at every width. It is never placed in or above the hero.
//   Since 28 Dec 2026 (ticket zvi4dCctlnSlANtLBaCm) 9971's band is two split sections instead (`split` below, made by
//   answer-layouts.mjs): the same words, each beside a picture. A text-only band already on the page is replaced where it stands.
// - 3266 and 3566 (the pages that rank first for the differentiator searches): one sentence each in two body paragraphs' bands,
//   linking to the target pages with the search phrase as the link text.
//
// Every edit is idempotent and made on the page's own current Elementor data (never by copying a page over another), so another
// ticket's changes to the same page are kept. Nothing is printed by a snippet: all of it is Elementor content.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { band as layoutBand, splitHtml } from './answer-layouts.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const LEAD_ID = 'ph-answer-lead';
export const LEAD_EYEBROW = 'The short answer';
const LEAD_GAP_CSS = '& { margin-top: 32px !important; }';
const LINK_CSS = '& a { font-family: inherit; font-size: inherit; font-weight: inherit; line-height: inherit; color: inherit; text-transform: none !important; text-decoration: underline; }';

const RM = '/industries/retail-media/';
const WL = '/white-label-retail-media-platform/';

/** The four visibility questions: the search phrase is the heading and the link text, word for word. */
export const QUESTIONS = {
  'retail-media-01': { phrase: 'Retail media network software for retailers', owner: RM },
  'retail-media-16': { phrase: 'How can a retailer keep first-party data and AI models in-house when running retail media?', owner: RM },
  'retail-media-21': { phrase: 'Retail media platform for physical stores', owner: WL },
  'retail-media-17': { phrase: 'Retail media platform with a built-in SSP for in-store screens', owner: WL },
};

/** The brand screen photo is wide with its screen at the right edge: the layout's 4:3 crop keeps the right side, so the whole screen shows. */
const BRAND_SCREEN = '<img src="https://personalisationhub.com/wp-content/uploads/2026/11/experiential-retail-media-shopper-tasting.webp" alt="A shopper tries a coconut drink in store beside a screen showing the brand\'s campaign, with the same campaign on their phone" width="1680" height="944" loading="lazy" decoding="async" style="object-position:100% 50%">';

/**
 * "Data stays in the retailer's own cloud account": a line drawing in the style of the check-in diagram on /personalisation/ (white card,
 * ink outlines, brand fills). Its labels only repeat what the answer beside it says. Text is 15 units or more, so it reads on a phone.
 */
const box4 = (x, y, w, h, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="#fff" stroke="#1C2540" stroke-width="2"${extra}/>`;
const label = (x, y, t) => `<text x="${x}" y="${y}" text-anchor="middle">${t}</text>`;
const dataCard = (x, icon, name) => `${box4(x, 72, 124, 88)}${icon}${label(x + 62, 130, name)}${label(x + 62, 148, 'data')}`;
const DATA_FIGURE = `<figure class="ph-rm-own" style="box-sizing:border-box;width:100%;margin:0;padding:20px;background:#fff;border:1px solid #DCE1EB;border-radius:20px"><svg viewBox="0 0 460 404" role="img" aria-labelledby="ph-rm-own-t ph-rm-own-d" xmlns="http://www.w3.org/2000/svg" style="font-family:inherit;font-size:15px;font-weight:600;letter-spacing:0" fill="#1C2540">
<title id="ph-rm-own-t">Diagram: data stays in the retailer's own AWS account</title>
<desc id="ph-rm-own-d">Shopper, campaign and sales data, Personalisation Hub and the retailer's internal AI models sit inside the retailer's own AWS account. Only reach and sales results leave it, to advertisers.</desc>
<rect x="8" y="24" width="444" height="272" rx="18" fill="#F5F7FB" stroke="#1C2540" stroke-width="2" stroke-dasharray="6 6"/>
<rect x="104" y="6" width="252" height="36" rx="18" fill="#1C2540"/><path d="M129 30a5 5 0 0 1 0-10 7 7 0 0 1 13-1 5.5 5.5 0 0 1 1 11z" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><text x="248" y="29" text-anchor="middle" fill="#fff">Your own AWS account</text>
<path d="M90 160v24q0 10 10 10h260q10 0 10-10v-24M230 160v34M134 194v22M250 246h38" fill="none" stroke="#9AA3B5" stroke-width="2"/>
${dataCard(28, '<circle cx="90" cy="89" r="6" fill="#EF60A7"/><path d="M78 110a12 11 0 0 1 24 0z" fill="#EF60A7"/>', 'Shopper')}
${dataCard(168, '<rect x="217" y="82" width="26" height="19" rx="3" fill="#169BC2"/><path d="M230 101v8M222 109h16" stroke="#1C2540" stroke-width="2" stroke-linecap="round"/>', 'Campaign')}
${dataCard(308, '<path d="M359 109V97M370 109V89M381 109V81" stroke="#60D838" stroke-width="7"/>', 'Sales')}
${box4(28, 216, 222, 60)}<path d="M49 244v-5a6 6 0 0 1 12 0v5" fill="none" stroke="#1C2540" stroke-width="2"/><rect x="44" y="243" width="22" height="16" rx="3" fill="#60D838"/><text x="154" y="251" text-anchor="middle">Personalisation Hub</text>
${box4(288, 216, 144, 60)}${label(360, 242, 'Your internal')}${label(360, 261, 'AI models')}
<path d="M139 276v56M132 325l7 8 7-8" fill="none" stroke="#C43D82" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
${box4(28, 336, 404, 60)}${label(230, 362, 'Advertisers see')}${label(230, 381, 'reach and sales results')}
</svg></figure>`;

/**
 * page id -> what changes.
 * lead: refH2 / refP are the ids of an h2 and the paragraph under it in one of the page's own text bands (the style source), qa the two
 * questions in order with their direct answers; split: one entry per question ({ id, eyebrow, figure, flip, paper }) when the band is split
 * sections instead of text (refH2 / refP are then not used). links: a new paragraph after the paragraph `after` (cloned from it), with `html`.
 */
export const PAGES = {
  9971: {
    name: 'Retail Media',
    path: RM,
    seo: true,
    // The phrase is a little longer than the old headline: at the page's 68px it wraps to four lines at 1280 (the rendered layout
    // check allows three). 62px on desktop keeps it at three; tablet and mobile keep their own sizes.
    h1Desktop: 62,
    lead: {
      split: [
        { id: 'ph-answer-software', eyebrow: LEAD_EYEBROW, figure: BRAND_SCREEN },
        { id: 'ph-answer-in-house', eyebrow: 'Your data, your cloud', figure: DATA_FIGURE, flip: true, paper: true },
      ],
      qa: [
        [
          'retail-media-01',
          'Retail media network software lets a retailer sell advertising on its own screens, app and website. Personalisation Hub is retail media network software for retailers with their own stores: brands build their own campaigns, nothing plays until you approve it, and results are measured against your point-of-sale data. It runs in your own AWS account, so shopper data stays with you.',
        ],
        [
          'retail-media-16',
          "Run the retail media platform in your own cloud account instead of the vendor's. Personalisation Hub installs in your own AWS account and private VPC, so shopper, campaign and sales data stay there. You choose which AI models it calls, including your own internal models, and advertisers see reach and sales results, never the shopper data underneath.",
        ],
      ],
    },
    links: [],
  },
  3266: {
    name: 'White Label Retail Media Platform',
    path: WL,
    seo: true,
    lead: {
      refH2: '578856e0',
      refP: '2a3df485',
      qa: [
        [
          'retail-media-21',
          "A retail media platform for physical stores sells advertising on the screens inside a retailer's stores and shows advertisers what it sold. Personalisation Hub runs on the screens and signage players you already have, targets audiences built from your own first-party data, and connects ad exposure to in-store and online sales. It is white label and self-hosted, so the network carries your brand and runs in your own AWS account.",
        ],
        [
          'retail-media-17',
          'Personalisation Hub is a retail media platform with a built-in SSP for in-store screens. It sells your screen slots to DSP buyers over standard OpenRTB, through direct deals, programmatic guaranteed and open auction. Buyers bid on the slot and your platform decides what plays, so shopper data and targeting rules never reach the buyer.',
        ],
      ],
    },
    links: [
      {
        id: 'ph-p1-link-software',
        after: '5fade818',
        html: `Comparing <a href="${RM}">retail media network software for retailers</a>? See what to look for, and how an in-store network runs day to day.`,
        to: [['retail-media-01', RM]],
      },
      {
        id: 'ph-p1-link-inhouse',
        after: '5dc281d5',
        html: `This is <a href="${RM}">how a retailer can keep first-party data and AI models in-house when running retail media</a>: the platform and its data sit in your own account, and you choose the models it calls.`,
        to: [['retail-media-16', RM]],
      },
    ],
  },
  3566: {
    name: 'Personalisation',
    path: '/personalisation/',
    links: [
      {
        id: 'ph-p1-link-stores',
        after: '104650ee',
        html: `The same screens can earn media revenue: Personalisation Hub is also a white label <a href="${WL}">retail media platform for physical stores</a> and, for programmatic buyers, a <a href="${WL}">retail media platform with a built-in SSP for in-store screens</a>.`,
        to: [
          ['retail-media-21', WL],
          ['retail-media-17', WL],
        ],
      },
      {
        id: 'ph-p1-link-data',
        after: '82de3151',
        html: `The same holds when you sell advertising on those screens: see <a href="${RM}">how a retailer can keep first-party data and AI models in-house when running retail media</a>, or compare <a href="${RM}">retail media network software for retailers</a>.`,
        to: [
          ['retail-media-16', RM],
          ['retail-media-01', RM],
        ],
      },
    ],
  },
};

/** The link text a question is linked with: the search phrase, lower case; the one full question as "how a retailer can ...". */
export function linkText(qid) {
  const p = QUESTIONS[qid].phrase;
  if (qid === 'retail-media-16') return 'how a retailer can keep first-party data and AI models in-house when running retail media';
  return p.charAt(0).toLowerCase() + p.slice(1);
}

let seoCache = null;
/** path -> seo-targets.json page. */
export function seoTargets() {
  if (seoCache) return seoCache;
  seoCache = {};
  for (const p of JSON.parse(readFileSync(join(ROOT, 'pages/seo-targets.json'), 'utf8')).pages) seoCache[p.path] = p;
  return seoCache;
}

/* ------------------------------------------------------------------ Elementor data helpers (V4 atomic widgets, V3 or V4 containers) */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s) => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
const val = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);
const sv = (e) => {
  if (!e.settings || Array.isArray(e.settings)) e.settings = {};
  return e.settings;
};
export const htmlOf = (e) => String(val(sv(e).title) ?? val(sv(e).paragraph) ?? '');
export const textOf = (e) => unesc(htmlOf(e).replace(/<[^>]+>/g, ''));
/** The CSS ID of an element: _cssid on atomic elements, _element_id on a V3 container. */
export const cssId = (e) => val(sv(e)._cssid) || sv(e)._element_id || '';
const classes = (e) => (sv(e).classes && Array.isArray(sv(e).classes.value) ? sv(e).classes.value : []);

function walk(els, fn, parent = null) {
  for (const e of els || []) {
    if (fn(e, parent) === false) return false;
    if (walk(e.elements, fn, e) === false) return false;
  }
  return true;
}
export function find(els, pred) {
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
/** Deterministic new element ids (7 hex), unique on the page. */
function idMaker(pageId, data) {
  const used = new Set();
  walk(data, (e) => void used.add(e.id));
  return (tag) => {
    for (let n = 0; ; n++) {
      const id = createHash('sha1').update(`${pageId}:p1:${tag}:${n}`).digest('hex').slice(0, 7);
      if (!used.has(id) && /[a-f]/.test(id)) {
        used.add(id);
        return id;
      }
    }
  };
}
/** A deep copy with new ids. A local style class (e-<some id>-<suffix>) is renamed after the new element, so no style id is on the page twice. */
function reId(el, newId, tag) {
  const out = JSON.parse(JSON.stringify(el));
  let n = 0;
  walk([out], (e) => {
    e.id = newId(`${tag}:${n++}`);
    if (e.styles && !Array.isArray(e.styles)) {
      const styles = {};
      for (const [k, v] of Object.entries(e.styles)) {
        const nk = `e-${e.id}-${k.split('-').pop()}`;
        styles[nk] = { ...v, id: nk };
        if (sv(e).classes) sv(e).classes.value = classes(e).map((c) => (c === k ? nk : c));
      }
      e.styles = styles;
    }
    delete sv(e)._cssid;
    delete sv(e)._element_id;
  });
  return out;
}
const setText = (e, html) => {
  if (e.widgetType === 'e-heading') sv(e).title = { $$type: 'escaped-html', value: html };
  else sv(e).paragraph = { $$type: 'escaped-html', value: html };
};
const setCssId = (e, id) => {
  if (e.elType === 'container') sv(e)._element_id = id;
  else sv(e)._cssid = { $$type: 'string', value: id };
};
const localStyle = (id, css) => ({
  id,
  label: 'local',
  type: 'class',
  variants: [{ meta: { breakpoint: 'desktop', state: null }, props: {}, custom_css: { raw: Buffer.from(css).toString('base64') } }],
});
/** The hero: the top-level element that holds the page's one H1. */
export function heroOf(data) {
  const h1 = find(data, (e) => e.widgetType === 'e-heading' && val(sv(e).tag) === 'h1');
  return { h1, hero: h1 ? data.find((top) => find([top], (e) => e === h1)) || null : null };
}

/**
 * The short-answer band: the reference band pruned to its heading's own group (anything before the heading there, such as an eyebrow,
 * the h2 and its paragraph), re-identified, with the first question in them and a copy of the h2 and paragraph for each further one.
 */
export function leadBand(pageId, data, lead) {
  const h = find(data, (e) => e.id === lead.refH2 && e.widgetType === 'e-heading');
  const p = find(data, (e) => e.id === lead.refP && e.widgetType === 'e-paragraph');
  if (!h || !p) return null;
  const band = data.find((top) => find([top], (e) => e === h));
  const group = parentOf([band], h);
  if (!band || !group || parentOf([band], p) !== group) return null;
  const trail = new Set(pathTo([band], h).map((e) => e.id));
  const prune = (e) => {
    const c = JSON.parse(JSON.stringify({ ...e, elements: [] }));
    if (e === group) c.elements = [...e.elements.slice(0, e.elements.indexOf(h) + 1), p].map((k) => JSON.parse(JSON.stringify(k)));
    else c.elements = e.elements.filter((k) => trail.has(k.id)).map(prune);
    return c;
  };
  const newId = idMaker(pageId, data);
  const out = reId(prune(band), newId, 'lead');
  const g = find([out], (e) => (e.elements || []).some((k) => k.widgetType === 'e-heading' && val(sv(k).tag) === 'h2'));
  const h2 = g.elements.find((k) => k.widgetType === 'e-heading');
  const para = g.elements[g.elements.indexOf(h2) + 1];
  // an eyebrow (a short paragraph before the heading, direct or in its own small container) says what the band is
  for (const k of g.elements.slice(0, g.elements.indexOf(h2))) {
    const eb = k.widgetType === 'e-paragraph' ? k : find([k], (x) => x.widgetType === 'e-paragraph');
    if (eb) setText(eb, esc(LEAD_EYEBROW));
  }
  lead.qa.forEach(([qid, answer], i) => {
    const hh = i === 0 ? h2 : reId(h2, newId, `q${i}h`);
    const pp = i === 0 ? para : reId(para, newId, `q${i}p`);
    setText(hh, esc(QUESTIONS[qid].phrase));
    setText(pp, esc(answer));
    hh.editor_settings = { ...(hh.editor_settings || {}), title: `Short answer: ${qid} (question)` };
    pp.editor_settings = { ...(pp.editor_settings || {}), title: `Short answer: ${qid} (answer)` };
    if (i > 0) {
      // room between one answer and the next question (the group's own gap is the heading-to-paragraph gap)
      const sp = `e-${hh.id}-sp`;
      hh.styles = { ...(hh.styles && !Array.isArray(hh.styles) ? hh.styles : {}), [sp]: localStyle(sp, LEAD_GAP_CSS) };
      sv(hh).classes = { $$type: 'classes', value: [...classes(hh), sp] };
      g.elements.push(hh, pp);
    }
  });
  setCssId(out, LEAD_ID);
  if (out.elType === 'container') sv(out)._title = `Short answers (${LEAD_ID})`;
  out.editor_settings = { ...(out.editor_settings || {}), title: `Short answers under the hero (${LEAD_ID})` };
  return out;
}

/** The split sections' HTML, one string per question. */
export const splitSections = (lead) =>
  lead.qa.map(([qid, answer], i) => splitHtml({ tone: 'pink', ...lead.split[i], heading: QUESTIONS[qid].phrase, html: `<p>${esc(answer)}</p>` }));
/** The HTML widgets of a band made of split sections ([] for a text-only band). */
const htmlWidgets = (el) => {
  const out = [];
  walk([el], (e) => void (e.widgetType === 'html' && out.push(String(sv(e).html || ''))));
  return out;
};
const isSplitBand = (el, lead) => JSON.stringify(htmlWidgets(el)) === JSON.stringify(splitSections(lead));

/** The short-answer band as split sections: one container (LEAD_ID) with one HTML widget per question. */
export function splitLeadBand(pageId, data, lead) {
  const newId = idMaker(pageId, data);
  const parts = splitSections(lead).map((html, i) => layoutBand(newId(`split${i}`), html));
  const out = parts[0];
  out.elements = parts.flatMap((p) => p.elements);
  setCssId(out, LEAD_ID);
  sv(out)._title = `Short answers under the hero (${LEAD_ID})`;
  return out;
}

/** A new paragraph after the paragraph `after`, cloned from it, carrying the link sentence. */
function linkParagraph(pageId, data, link) {
  const ref = find(data, (e) => e.id === link.after && e.widgetType === 'e-paragraph');
  if (!ref) return null;
  const out = reId(ref, idMaker(pageId, data), link.id);
  setText(out, link.html);
  setCssId(out, link.id);
  const ls = `e-${out.id}-lk`;
  out.styles = { ...(out.styles && !Array.isArray(out.styles) ? out.styles : {}), [ls]: localStyle(ls, LINK_CSS) };
  sv(out).classes = { $$type: 'classes', value: [...classes(out), ls] };
  out.editor_settings = { ...(out.editor_settings || {}), title: `Link sentence (${link.id})` };
  return { ref, out };
}

/** Apply one page's edits to its Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }. */
export function applyEdits(pageId, data) {
  const page = PAGES[pageId];
  if (!page) throw new Error(`no edits for page ${pageId}`);
  if (!Array.isArray(data)) throw new Error(`page ${pageId}: Elementor data is not a list`);
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];

  if (page.seo) {
    const want = seoTargets()[page.path].h1;
    const { h1 } = heroOf(out);
    if (!h1) problems.push('no H1 heading found');
    else if (textOf(h1) === want) changes.push('H1 already says the new text');
    else {
      changes.push(`H1 "${textOf(h1)}" -> "${want}"`);
      setText(h1, esc(want));
    }
    if (h1 && page.h1Desktop) {
      const ls = `e-${h1.id}-p1`;
      if (classes(h1).includes(ls)) changes.push('H1 desktop size already set');
      else {
        h1.styles = { ...(h1.styles && !Array.isArray(h1.styles) ? h1.styles : {}), [ls]: localStyle(ls, `@media (min-width: 1025px) { & { font-size: ${page.h1Desktop}px; } }`) };
        sv(h1).classes = { $$type: 'classes', value: [...classes(h1), ls] };
        changes.push(`H1 desktop size ${page.h1Desktop}px (so the phrase stays on three lines at 1280)`);
      }
    }
  }
  if (page.lead) {
    const { hero } = heroOf(out);
    const at = hero ? out.indexOf(hero) : -1;
    const have = find(out, (e) => cssId(e) === LEAD_ID);
    if (at !== 0) problems.push('the hero (the element holding the H1) is not the first element of the page');
    else if (have && out[1] === have && page.lead.split && !isSplitBand(have, page.lead)) {
      out[1] = splitLeadBand(pageId, out, page.lead);
      changes.push(`short-answer band replaced by split sections: ${page.lead.qa.map(([q]) => q).join(', ')}`);
    } else if (have) {
      if (out[1] === have) changes.push('short-answer band already straight after the hero');
      else problems.push(`${LEAD_ID} is on the page but not straight after the hero`);
    } else {
      const band = page.lead.split ? splitLeadBand(pageId, out, page.lead) : leadBand(pageId, out, page.lead);
      if (!band) problems.push(`style source not found (h2 ${page.lead.refH2} with paragraph ${page.lead.refP} in one group)`);
      else {
        out.splice(1, 0, band);
        changes.push(`short-answer band added straight after the hero (element 2 of ${out.length}): ${page.lead.qa.map(([q]) => q).join(', ')}`);
      }
    }
  }
  for (const link of page.links || []) {
    if (find(out, (e) => cssId(e) === link.id)) {
      changes.push(`link sentence ${link.id} already there`);
      continue;
    }
    const made = linkParagraph(pageId, out, link);
    if (!made) {
      problems.push(`paragraph ${link.after} (where ${link.id} goes) not found`);
      continue;
    }
    const parent = parentOf(out, made.ref);
    parent.elements.splice(parent.elements.indexOf(made.ref) + 1, 0, made.out);
    changes.push(`link sentence ${link.id} added after paragraph ${link.after}: ${link.to.map(([q, to]) => `"${linkText(q)}" -> ${to}`).join('; ')}`);
  }
  return { data: out, changes, problems };
}

/** The SEOPress meta a page with `seo` gets (title, description and the Facebook and X fields), or {}. */
export function seoMeta(pageId) {
  const page = PAGES[pageId];
  if (!page.seo) return {};
  const t = seoTargets()[page.path];
  return {
    _seopress_titles_title: t.title,
    _seopress_titles_desc: t.description,
    _seopress_social_fb_title: t.title,
    _seopress_social_fb_desc: t.description,
    _seopress_social_twitter_title: t.title,
    _seopress_social_twitter_desc: t.description,
  };
}

/** What is wrong with a page's data (and meta) against the edits: [] when it carries every one of them. */
export function missing(pageId, data, meta = {}) {
  const page = PAGES[pageId];
  const miss = [];
  const { h1, hero } = heroOf(data);
  if (page.seo) {
    if (!h1 || textOf(h1) !== seoTargets()[page.path].h1) miss.push('H1');
    else if (page.h1Desktop && !classes(h1).includes(`e-${h1.id}-p1`)) miss.push('H1 desktop size');
    for (const [k, v] of Object.entries(seoMeta(pageId))) if (meta[k] !== undefined && meta[k] !== v) miss.push(k);
  }
  if (page.lead) {
    const band = data[1];
    if (!hero || data[0] !== hero) miss.push('hero is not the first element');
    if (!band || cssId(band) !== LEAD_ID) miss.push(`${LEAD_ID} is not the element straight after the hero`);
    else if (page.lead.split) {
      if (!isSplitBand(band, page.lead)) miss.push('short answers as split sections');
    } else {
      if (find([band], (e) => val(sv(e).tag) === 'h1')) miss.push('an H1 inside the short-answer band');
      const texts = [];
      walk([band], (e) => void ((e.widgetType === 'e-heading' || e.widgetType === 'e-paragraph') && texts.push(textOf(e))));
      for (const [qid, answer] of page.lead.qa) {
        const i = texts.indexOf(QUESTIONS[qid].phrase);
        if (i < 0 || texts[i + 1] !== answer) miss.push(`short answer ${qid}`);
      }
    }
  }
  for (const link of page.links || []) {
    const p = find(data, (e) => cssId(e) === link.id);
    if (!p) miss.push(`link sentence ${link.id}`);
    else for (const [qid, to] of link.to) if (!htmlOf(p).includes(`<a href="${to}">${linkText(qid)}</a>`)) miss.push(`link "${linkText(qid)}" in ${link.id}`);
  }
  return miss;
}
export const isApplied = (pageId, data, meta = {}) => missing(pageId, data, meta).length === 0;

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

/** The meta a draft copy carries: Elementor data and settings, and the SEOPress fields (with the new ones). */
function copyMeta(page, data, seo) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) {
    if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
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
  if (!['plan', 'preview', 'apply', 'check', 'restore'].includes(cmd)) {
    console.error('usage: page-one-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check | restore --snapshots <dir>');
    return 2;
  }
  const only = arg('--page');
  const fs = await import('node:fs');
  let rc = 0;
  for (const id of Object.keys(PAGES).map(Number)) {
    if (only && String(id) !== only) continue;
    const page = PAGES[id];
    if (cmd === 'restore') {
      const dir = arg('--snapshots');
      const file = `${dir}/page-${id}.json`;
      if (!dir || !fs.existsSync(file)) {
        console.log(`${id} ${page.name}: no snapshot ${file}, nothing restored`);
        continue;
      }
      const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: snap._elementor_data, ...snap.meta } });
      const back = await readPage(id);
      const same = back.meta._elementor_data === snap._elementor_data;
      console.log(`${id} ${page.name}: ${same ? 'restored from' : 'NOT equal to'} ${file}`);
      if (!same) rc = 1;
      continue;
    }
    const wpPage = await readPage(id);
    const live = dataOf(wpPage);
    const seo = seoMeta(id);
    if (cmd === 'check') {
      const miss = missing(id, live, wpPage.meta);
      console.log(`${miss.length ? 'MISSING' : 'OK  '} ${id} ${page.name}${miss.length ? ': ' + miss.join('; ') : ''}`);
      if (miss.length) rc = 1;
      continue;
    }
    const { data, changes, problems } = applyEdits(id, live);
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
      // Always a NEW draft: Elementor keeps a draft's rendered HTML and stylesheet from its first save, so an updated old draft keeps
      // rendering its previous content. This ticket's earlier drafts of the same page (found by their exact title) go to the trash.
      const olds = found.filter((p) => p.title.raw === title && p.status === 'draft');
      const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: wpPage.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(wpPage, data, seo) });
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(data);
      const miss = missing(id, dataOf(back), back.meta);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}${miss.length ? ', MISSING ' + miss.join('; ') : ', every edit read back'}`);
      if (back.status !== 'draft' || !same || miss.length) rc = 1;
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
      fs.mkdirSync(dir, { recursive: true });
      const snapMeta = {};
      for (const k of Object.keys(seo)) snapMeta[k] = wpPage.meta[k];
      if (!fs.existsSync(`${dir}/page-${id}.json`)) fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: wpPage.modified_gmt, title: wpPage.title.raw, meta: snapMeta, _elementor_data: wpPage.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(data), ...seo } });
      const back = await readPage(id);
      const miss = missing(id, dataOf(back), back.meta);
      console.log(`  => live page ${id} ${miss.length ? 'NOT as expected after the write: ' + miss.join('; ') : 'written and read back'}; snapshot ${dir}/page-${id}.json`);
      if (miss.length) rc = 1;
    }
  }
  return rc;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('page-one-pages: ' + e.message);
      process.exit(2);
    },
  );
}
