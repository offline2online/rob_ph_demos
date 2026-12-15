#!/usr/bin/env node
// The bigger joint opportunity (15 Dec 2026, ticket KmslnZNbO5nA4kXK3Ftp): retail media revenue stays the lead story on the three
// retail media pages, and each page gains a clearly labelled second layer, the bigger joint in-store sales opportunity.
//
//   /industries/retail-media/ (9971): a "Beyond media revenue: the bigger joint prize" band (four points and an Example uplift block
//     with its sourced figure) straight after the media revenue band "Sell more media, with the team you have.", a labelled note in
//     the benefits calculator's result panel, and the CSS ID ph-ind-calculator on the calculator band (the example links to it).
//   /run-your-own-rmn/ (10785) and /white-label-retail-media-platform/ (3266): one short "And the bigger joint opportunity" band each,
//     with a one-line version of the example, linking to the Retail Media band and its example.
//
// One description of the edits (the builders below), applied the same way to a preview draft copy (a build) and to the live page
// (the Deploy session), over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). ph-website/README.md ->
// "The bigger joint opportunity on the three retail media pages".
//
//   node ph-website/tools/joint-opportunity-pages.mjs plan                      what would change on the live pages (reads only)
//   node ph-website/tools/joint-opportunity-pages.mjs preview --ticket <id>     a draft copy of each page with the edits (never a live page)
//   node ph-website/tools/joint-opportunity-pages.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot each live page, then write the edits
//   node ph-website/tools/joint-opportunity-pages.mjs check                     live pages carry the edits (exit 0) or not (exit 1)
//
// The new elements copy their look from elements already on the same page (the template ids below), so they match the page they
// sit on. The edits are idempotent: a page that already has the new band is left as it is. A page is never replaced by a copy: the
// edit is made on the page's own current Elementor data, so another ticket's changes to the same page are kept.

/** The BCG with Google figure, word for word as it is already live on five pages (ticket x6f5qAMkPWKOq6MkEXLR). */
export const BCG_URL = 'https://thinkwithgoogle.com/_qs/documents/10588/TwG-BCG_first_party_data_infographic-EN.pdf';
export const BCG_TITLE = 'Responsible Marketing With First-Party Data';
export const BCG_FIGURE =
  'brands that make good use of first-party data get up to 2x incremental revenue from a single ad placement, communication or outreach, and up to 1.5x improvement in cost efficiency, compared with companies with limited data integration';

/** The example network and the three uplift rows, worked out with the benefits calculator's method (Requirements R4.1). */
export const EXAMPLE = { stores: 100, traffic: 1000, conv: 20, value: 30, uplifts: [5, 10, 15] };

export const PATHS = {
  retailMedia: '/industries/retail-media/',
  rmn: '/run-your-own-rmn/',
  whiteLabel: '/white-label-retail-media-platform/',
};
export const SECTION_ID = 'ph-joint-prize'; // the Retail Media band's CSS ID (anchor)
export const EXAMPLE_ID = 'example-uplift'; // the Example uplift block's CSS ID (anchor)
export const CALC_ID = 'ph-ind-calculator'; // the Retail Media calculator band's CSS ID (anchor)
const SITE_URL = 'https://personalisationhub.com';
const SECTION_URL = SITE_URL + PATHS.retailMedia + '#' + SECTION_ID;
const EXAMPLE_URL = SITE_URL + PATHS.retailMedia + '#' + EXAMPLE_ID;

/** Every visible line, plain text (links marked [text](url)), so the markdown twins and the tests read the same words. */
export const COPY = {
  rm: {
    eyebrow: 'The joint opportunity',
    h2: 'Beyond media revenue: the bigger joint prize.',
    sub: 'Media revenue from your screens is the core of the case, and it comes first. Beyond it is a bigger prize you share with the brands you stock: more sales in store.',
    points: [
      ['Personalised offers at the moment of decision', 'Offers are surfaced on the screen in front of the shopper while they decide, in store. The extra sales are incremental for you and for the brand, together.'],
      ['More from every advertising dollar', 'Endemic brands, the brands you already sell, fund offers matched to the shopper and the store context, so their spend works harder on the products on your shelves.'],
      ['Every signal you have', "First-party and loyalty data, optional computer vision, edge models and agentic AI that builds and optimises campaigns, all in your own environment: the platform runs in your own AWS account and the vision model on the screen's own device."],
      ['Everyone wins', 'You earn media revenue plus incremental sales. The brand gets measurable incremental sales from its spend, proven back to the campaign with closed-loop measurement.'],
    ],
    exampleH: 'Example uplift',
    exampleLabel: "Illustrative example using the Personalisation Hub benefits calculator's method; your figures will differ. It is not a result or a claim.",
    exampleNetwork: 'Example network: 100 stores, 1,000 shoppers per store per day, 20% of shoppers buy, $30 average spend per purchase. Sales today: about $219M a year.',
    exampleRows: [
      ['Conversion up 5%', '(20% to 21% of shoppers buying): about 365,000 extra purchases, about $11M extra sales a year.'],
      ['Conversion up 10%', '(to 22%): about 730,000 extra purchases, about $22M extra sales a year.'],
      ["Conversion up 15%, the calculator's default", '(to 23%): about 1.1M extra purchases, about $33M extra sales a year.'],
    ],
    exampleShared: ['This incremental sales value is shared between you and the brands funding the offers, on top of your media revenue. ', 'Try your own numbers in the benefits calculator', '#' + CALC_ID, '.'],
    source: ['Why your data makes the difference: BCG found in 2020 that ' + BCG_FIGURE + ' (BCG with Google, ', BCG_TITLE, BCG_URL, ', 2020).'],
    calcNote: ['Beyond media revenue: the incremental sales from personalised offers are the bigger joint prize, shared between you and the brands that fund the offers. ', 'See an example uplift', '#' + EXAMPLE_ID, '.'],
  },
  rmn: {
    h2: 'And the bigger joint opportunity',
    p: ['Advertising income is the core of your network, and it comes first. Beyond it is a bigger joint opportunity: personalised offers in each venue, at the moment of decision, drive incremental sales for the venue and for the endemic brands that fund them, using first-party and loyalty data, optional computer vision, edge models and agentic AI. ', 'See the bigger joint prize', SECTION_URL, '.'],
    example: ["Illustrative example using the Personalisation Hub benefits calculator's method; your figures will differ: across 100 stores with 1,000 shoppers a day each, 20% buying at $30 a purchase, lifting conversion by 15% (to 23%) adds about $33M in sales a year, shared by the stores and the brands funding the offers. ", 'See the example uplift', EXAMPLE_URL, '.'],
  },
  wl: {
    h2: 'And The Bigger Joint Opportunity',
    p: ['Media revenue from your screens comes first. Beyond it is a bigger joint opportunity: personalised offers surfaced in store, at the moment of decision, drive incremental sales for you and for the endemic brands that fund them, using first-party and loyalty data, optional computer vision, edge models and agentic AI, with the platform in your own AWS account. ', 'See the bigger joint prize', SECTION_URL, '.'],
    example: ["Illustrative example using the Personalisation Hub benefits calculator's method; your figures will differ: across 100 stores with 1,000 shoppers a day each, 20% buying at $30 a purchase, lifting conversion by 15% (to 23%) adds about $33M in sales a year, shared by you and the brands funding the offers. ", 'See the example uplift', EXAMPLE_URL, '.'],
  },
};

/** A [before, anchor, href, after] line as markdown. */
export const lineMd = ([before, anchor, href, after]) => `${before}[${anchor}](${href.startsWith('#') ? SITE_URL + PATHS.retailMedia + href : href})${after}`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A [before, anchor, href, after] line as the paragraph's HTML (an outside link opens in a new tab, as the BCG links on the site do). */
export const lineHtml = ([before, anchor, href, after]) =>
  `${esc(before)}<a href="${esc(href)}"${/^https?:/.test(href) && !href.startsWith(SITE_URL) ? ' target="_blank"' : ''}>${esc(anchor)}</a>${esc(after)}`;

/* ------------------------------------------------------------------ the arithmetic (the calculator's own method) */

/**
 * The benefits calculator's method (enhance.js core(), Requirements R4.1): purchases a year = stores x shoppers per day x 365 x
 * conversion; an uplift is a percentage of today's conversion rate. Returns today's sales and, per uplift, the new conversion, the
 * extra purchases and the extra sales a year.
 */
export function exampleFigures(ex = EXAMPLE) {
  const year = ex.stores * ex.traffic * 365;
  const today = year * (ex.conv / 100);
  return {
    salesToday: today * ex.value,
    rows: ex.uplifts.map((u) => {
      const newConv = ex.conv * (1 + u / 100);
      const extra = year * (newConv - ex.conv) / 100;
      return { uplift: u, newConv, extraPurchases: extra, extraSales: extra * ex.value };
    }),
  };
}

/* ------------------------------------------------------------------ Elementor elements */

// A link keeps its paragraph's font, size, weight, colour and case (the kit would otherwise capitalise it), underlined.
export const LINK_CSS_TEXT = '& a { font-family: inherit; font-size: inherit; font-weight: inherit; line-height: inherit; color: inherit; text-transform: none !important; text-decoration: underline; }';
const LINK_CSS = Buffer.from(LINK_CSS_TEXT).toString('base64');
const str = (v) => ({ $$type: 'string', value: v });
const html = (v) => ({ $$type: 'escaped-html', value: v });
const cls = (list) => ({ $$type: 'classes', value: list });

function find(elements, pred) {
  for (const e of elements || []) {
    if (pred(e)) return e;
    const hit = find(e.elements, pred);
    if (hit) return hit;
  }
  return null;
}
const byId = (data, id) => find(data, (e) => e.id === id);

/** An atomic paragraph or heading with global classes; `extra` adds a local style class (margin, link look) of its own. */
function atom(id, widgetType, title, classes, text, opts = {}) {
  const settings = { classes: cls([...classes]) };
  if (widgetType === 'e-heading') {
    settings.tag = str(opts.tag || 'h3');
    settings.title = html(text);
  } else settings.paragraph = html(text);
  if (opts.cssid) settings._cssid = str(opts.cssid);
  const el = { id, elType: 'widget', settings, elements: [], widgetType, editor_settings: { title }, version: '0.0' };
  if (opts.local) {
    const sid = `e-${id}-jo`;
    settings.classes.value.push(sid);
    el.styles = { [sid]: { id: sid, label: 'local', type: 'class', variants: [{ meta: { breakpoint: 'desktop', state: null }, props: opts.local.props || {}, custom_css: opts.local.link ? { raw: LINK_CSS } : null }] } };
  }
  return el;
}
function box(id, title, classes, elements, opts = {}) {
  const settings = { classes: cls([...classes]) };
  if (opts.cssid) settings._cssid = str(opts.cssid);
  const el = { id, elType: 'e-flexbox', settings, elements, isInner: false, editor_settings: { title }, version: '0.0' };
  if (opts.local) {
    const sid = `e-${id}-jo`;
    settings.classes.value.push(sid);
    el.styles = { [sid]: { id: sid, label: 'local', type: 'class', variants: [{ meta: { breakpoint: 'desktop', state: null }, props: opts.local, custom_css: null }] } };
  }
  return el;
}
const marginTop = (px) => ({ margin: { $$type: 'dimensions', value: { 'block-start': { $$type: 'size', value: { size: px, unit: 'px' } } } } });

/** Copy an element from the page with new ids (and its local style classes renamed with them), then let `edit` change it. */
function cloneAs(src, ids, edit) {
  const out = JSON.parse(JSON.stringify(src));
  let n = 0;
  const walk = (e) => {
    const id = ids[n++];
    if (!id) throw new Error(`cloneAs: not enough ids for ${src.id}`);
    const old = e.id;
    e.id = id;
    if (e.styles && !Array.isArray(e.styles)) {
      const styles = {};
      for (const [k, v] of Object.entries(e.styles)) {
        const nk = k.replace(old, id).replace(/^e-[0-9a-f]+-/, `e-${id}-`);
        styles[nk] = { ...v, id: nk };
        if (e.settings && e.settings.classes && Array.isArray(e.settings.classes.value)) {
          e.settings.classes.value = e.settings.classes.value.map((c) => (c === k ? nk : c));
        }
      }
      e.styles = styles;
    }
    (e.elements || []).forEach(walk);
  };
  walk(out);
  if (edit) edit(out);
  return out;
}
const setText = (el, text) => {
  if (el.settings.title && el.settings.title.$$type) el.settings.title = html(text);
  else if (el.settings.paragraph) el.settings.paragraph = html(text);
  else throw new Error(`setText: ${el.id} has no text setting`);
};
const addLinkCss = (el) => {
  const k = Object.keys(el.styles || {})[0];
  if (!k) throw new Error(`addLinkCss: ${el.id} has no local style`);
  el.styles[k].variants.forEach((v) => {
    if (v.meta.breakpoint === 'desktop') v.custom_css = { raw: LINK_CSS };
  });
};

/** Retail Media (9971): the new band, after the media revenue band "Sell more media, with the team you have." (94d51e94). */
export const RM = {
  after: '94d51e94', // the media revenue band; the new band goes straight after it
  calcBand: '70519db2', // the benefits calculator band: gains the CSS ID ph-ind-calculator
  calcPanel: '43198a0f', // the calculator's result panel (ph-ind-cout); the note goes in before its CTA row
  calcCtas: 'a3ebd4bf',
  sectionId: 'b0c1a001',
  noteId: 'b0c1a040',
};
export function rmSection() {
  const c = COPY.rm;
  const ids = (n) => `b0c1a0${String(n).padStart(2, '0')}`;
  const cards = c.points.map(([h, p], i) =>
    box(ids(10 + i * 3), `joint point ${i + 1}`, ['g-664996c'], [
      atom(ids(11 + i * 3), 'e-heading', `joint point ${i + 1} title`, ['g-2bb5a29'], h, { tag: 'h3' }),
      atom(ids(12 + i * 3), 'e-paragraph', `joint point ${i + 1} text`, ['g-a414115'], p),
    ]),
  );
  const example = box(ids(30), 'joint example uplift', ['g-664996c'], [
    atom(ids(31), 'e-heading', 'joint example title', ['g-2bb5a29'], c.exampleH, { tag: 'h3' }),
    atom(ids(32), 'e-paragraph', 'joint example label', ['g-5fcab6d'], esc(c.exampleLabel)),
    atom(ids(33), 'e-paragraph', 'joint example network', ['g-a414115'], esc(c.exampleNetwork), { local: { props: marginTop(8) } }),
    ...c.exampleRows.map(([lead, rest], i) => atom(ids(34 + i), 'e-paragraph', `joint example row ${i + 1}`, ['g-a414115'], `<strong>${esc(lead)}</strong> ${esc(rest)}`, { local: { props: marginTop(8) } })),
    atom(ids(37), 'e-paragraph', 'joint example shared', ['g-a414115'], lineHtml(c.exampleShared), { local: { props: marginTop(12), link: true } }),
    atom(ids(38), 'e-paragraph', 'joint example source', ['g-a414115'], lineHtml(c.source), { local: { props: marginTop(12), link: true } }),
  ], { cssid: EXAMPLE_ID, local: { ...marginTop(24), width: { $$type: 'size', value: { size: 100, unit: '%' } } } });
  return box(RM.sectionId, 'joint prize (ticket KmslnZNbO5nA4kXK3Ftp)', ['g-4577899', 'g-764f202'], [
    box(ids(2), 'joint wrap', ['g-b050f16'], [
      box(ids(3), 'joint head', ['g-5f74812'], [
        box(ids(4), 'joint eyebrow row', ['g-d95d0ec'], [atom(ids(5), 'e-paragraph', 'joint eyebrow', ['g-b571fa2'], esc(c.eyebrow))]),
        atom(ids(6), 'e-heading', 'joint h2', ['g-3073cdc'], esc(c.h2), { tag: 'h2' }),
        atom(ids(7), 'e-paragraph', 'joint sub', ['g-434e645'], esc(c.sub)),
      ]),
      box(ids(8), 'joint grid', ['g-267aa2d'], cards),
      example,
    ]),
  ], { cssid: SECTION_ID });
}
export function rmCalcNote() {
  return atom(RM.noteId, 'e-paragraph', 'calculator joint note', ['g-3e1faf4'], lineHtml(COPY.rm.calcNote), { local: { props: marginTop(12), link: true } });
}

/** Run Your Own RMN (10785): a copy of the "Your head start in a changing industry" band's look, after "Give independents a fighting chance". */
export const RMN = { after: 'e5ab3e4c', template: '43e753d3', sectionId: 'b0c1b001' };
export function rmnSection(data) {
  const t = byId(data, RMN.template);
  if (!t) throw new Error(`page 10785: template band ${RMN.template} not found`);
  const ids = Array.from({ length: 20 }, (_, i) => `b0c1b0${String(i + 1).padStart(2, '0')}`);
  return cloneAs(t, ids, (band) => {
    band.settings._cssid = str('joint-opportunity');
    band.editor_settings = { title: 'Joint opportunity (ticket KmslnZNbO5nA4kXK3Ftp)' };
    const inner = band.elements[0];
    const [h2, copy] = inner.elements;
    setText(h2, esc(COPY.rmn.h2));
    h2.editor_settings = { title: 'Joint opportunity H2' };
    copy.elements = copy.elements.slice(0, 2);
    copy.elements.forEach((p, i) => {
      setText(p, lineHtml(i ? COPY.rmn.example : COPY.rmn.p));
      p.editor_settings = { title: i ? 'Joint opportunity example' : 'Joint opportunity lead' };
      addLinkCss(p);
    });
  });
}

/** White Label (3266): a copy of the "Built-In SSP Features" band's look (white, not grey), after it. */
export const WL = { after: 'af0138d', template: 'af0138d', sectionId: 'b0c1c001' };
export function wlSection(data) {
  const t = byId(data, WL.template);
  if (!t) throw new Error(`page 3266: template band ${WL.template} not found`);
  const ids = Array.from({ length: 20 }, (_, i) => `b0c1c0${String(i + 1).padStart(2, '0')}`);
  return cloneAs(t, ids, (band) => {
    band.settings._title = 'Joint opportunity (ticket KmslnZNbO5nA4kXK3Ftp)';
    band.settings._element_id = 'joint-opportunity';
    delete band.settings.background_overlay_background;
    delete band.settings.background_overlay_color;
    const wrap = band.elements[0];
    const [h2, p] = wrap.elements;
    setText(h2, esc(COPY.wl.h2));
    h2.editor_settings = { title: 'joint-h2' };
    setText(p, lineHtml(COPY.wl.p));
    p.editor_settings = { title: 'joint-p' };
    addLinkCss(p);
    const ex = cloneAs(p, [ids[4]], (e) => {
      setText(e, lineHtml(COPY.wl.example));
      e.editor_settings = { title: 'joint-example' };
    });
    wrap.elements = [h2, p, ex];
  });
}

/* ------------------------------------------------------------------ applying them */

export const EDITS = {
  9971: { name: 'Retail Media', path: PATHS.retailMedia },
  10785: { name: 'Run Your Own RMN', path: PATHS.rmn },
  3266: { name: 'White Label Retail Media Platform', path: PATHS.whiteLabel },
};

function insertAfter(data, afterId, el) {
  const at = data.findIndex((e) => e.id === afterId);
  if (at < 0) return false;
  data.splice(at + 1, 0, el);
  return true;
}

/**
 * Apply one page's edits to its Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }: `data` is
 * a new array, `changes` says what was done, `problems` what could not be (an anchor element is gone: someone changed the page).
 */
export function applyEdits(pageId, data) {
  if (!EDITS[pageId]) throw new Error(`no edits for page ${pageId}`);
  if (!Array.isArray(data)) throw new Error(`page ${pageId}: Elementor data is not a list`);
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const band = (id, make, after, label) => {
    if (byId(out, id)) return changes.push(`${label} already there`);
    if (!insertAfter(out, after, make(out))) problems.push(`top-level band ${after} not found, so ${label} was not added`);
    else changes.push(`${label} added after band ${after}`);
  };
  if (+pageId === 9971) {
    band(RM.sectionId, rmSection, RM.after, '"Beyond media revenue: the bigger joint prize" band');
    const calc = byId(out, RM.calcBand);
    if (!calc) problems.push(`calculator band ${RM.calcBand} not found`);
    else if (calc.settings && calc.settings._cssid && calc.settings._cssid.value === CALC_ID) changes.push('calculator band already has its CSS ID');
    else if (calc.settings && calc.settings._cssid) problems.push(`calculator band ${RM.calcBand} has another CSS ID (${calc.settings._cssid.value}); left as it is`);
    else {
      calc.settings._cssid = str(CALC_ID);
      changes.push(`calculator band gets CSS ID ${CALC_ID}`);
    }
    const panel = byId(out, RM.calcPanel);
    if (!panel) problems.push(`calculator result panel ${RM.calcPanel} not found`);
    else if (byId(panel.elements, RM.noteId)) changes.push('calculator note already there');
    else {
      const at = panel.elements.findIndex((e) => e.id === RM.calcCtas);
      panel.elements.splice(at < 0 ? panel.elements.length : at, 0, rmCalcNote());
      changes.push('calculator note added to the result panel, before its buttons');
    }
  }
  if (+pageId === 10785) band(RMN.sectionId, rmnSection, RMN.after, '"And the bigger joint opportunity" band');
  if (+pageId === 3266) band(WL.sectionId, wlSection, WL.after, '"And The Bigger Joint Opportunity" band');
  return { data: out, changes, problems };
}

/** True when the data carries every edit for the page. */
export function isApplied(pageId, data) {
  if (+pageId === 9971) {
    const calc = byId(data, RM.calcBand);
    return !!byId(data, RM.sectionId) && !!byId(data, RM.noteId) && !!(calc && calc.settings._cssid && calc.settings._cssid.value === CALC_ID);
  }
  if (+pageId === 10785) return !!byId(data, RMN.sectionId);
  if (+pageId === 3266) return !!byId(data, WL.sectionId);
  return false;
}

/** Top-level band ids in page order (to check the new band sits straight after the media revenue band). */
export const bandOrder = (data) => data.map((e) => e.id);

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
    // Cloudflare in front of the site sometimes answers 429 or a "Just a moment..." challenge page. A read is retried; a write only
    // when the answer is Cloudflare's own page, which never reached WordPress.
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

/** The meta a draft copy carries: Elementor data and settings, and the SEOPress fields (so the preview shows the page's own head). */
function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) {
    if (k.startsWith('_seopress_') && (typeof v === 'string' ? v !== '' : false)) meta[k] = v;
  }
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: joint-opportunity-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check');
    return 2;
  }
  let rc = 0;
  for (const id of Object.keys(EDITS).map(Number)) {
    const edit = EDITS[id];
    const page = await readPage(id);
    const live = dataOf(page);
    if (cmd === 'check') {
      const ok = isApplied(id, live);
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${edit.name}`);
      if (!ok) rc = 1;
      continue;
    }
    const { data, changes, problems } = applyEdits(id, live);
    console.log(`${id} ${edit.name} (${edit.path}), status ${page.status}, modified ${page.modified_gmt}`);
    for (const c of changes) console.log('  - ' + c);
    for (const p of problems) console.log('  ! ' + p);
    if (problems.length) rc = 1;
    if (cmd === 'plan') continue;
    if (cmd === 'preview') {
      const ticket = arg('--ticket');
      if (!ticket) throw new Error('preview needs --ticket <id>');
      const title = `${page.title.raw} (preview ${ticket})`;
      const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
      const old = found.find((p) => p.title.raw === title);
      const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) };
      const made = old ? await wp('POST', `/wp/v2/pages/${old.id}`, body) : await wp('POST', '/wp/v2/pages', body);
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(data);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
      if (back.status !== 'draft' || !same) rc = 1;
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
      const fs = await import('node:fs');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(data) } });
      const back = await readPage(id);
      const ok = isApplied(id, dataOf(back));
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
      console.error('joint-opportunity-pages: ' + e.message);
      process.exit(2);
    },
  );
}
