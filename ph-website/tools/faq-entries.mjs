// node ph-website/tools/faq-entries.mjs : the WordPress side of FAQ entries (16 Dec 2026, ticket jBmGSHtgmj2i3j9IpTKR;
// ph-website/README.md -> "FAQ entries: the ph_faq post type, the loop grid and its schema").
//
// personalisationhub.com only, as the ph-mcp user over the WordPress REST API (PH_WP_MCP_AUTH, never printed); never offline2online.com.
// Snippet 10063 faq-entries.php registers the ph_faq post type, its sync routes (ph-faq/v1) and the Loop Grid query "ph_faq_page".
// This tool adds what lives in Elementor, and the pilot:
//   1. The Loop Item template "PH FAQ · Question" (elementor_library, loop-item, source ph_faq): one Shortcode widget, [ph_faq_entry]
//      (faq-entries.php), which prints the question in a <details> summary and the answer below it: the accordion the comparison pages
//      already use, so the pilot looks as it does today. One per site.
//   2. The reusable section template "PH FAQ section" (elementor_library, container, class ph-faq-loop): the "Questions" h2 and a Loop
//      Grid (one column, Query ID ph_faq_page, no pagination). Any page shows its questions by embedding it (a Template widget); the
//      loop's styles are printed by the snippet on every moved page.
//   3. The pilot, /broadsign-alternative/ (page 10927): its six questions as ph_faq entries (bank ids broadsign-alternative-01..06,
//      owner 10927, order 1..6, the text of cmp_content() word for word), and its "Questions" heading and HTML FAQ widget replaced by
//      the section template. Every other page keeps its FAQ until the migration ticket.
//
//   node ph-website/tools/faq-entries.mjs plan                     what apply would do (reads only)
//   node ph-website/tools/faq-entries.mjs preview --ticket <id>    a DRAFT copy of /broadsign-alternative/ titled "... (preview <id>)" whose
//        FAQ is a static rendering of what the loop will print (same questions, order and markup). The post type is not on the
//        site until the snippet deploys, so the draft cannot run the loop itself; the live check below covers the loop and schema.
//   node ph-website/tools/faq-entries.mjs apply --snapshots <dir>  deploy, AFTER snippet 10063 with faq-entries.php is published:
//        snapshots page 10927, writes the six entries, makes or updates the two templates, swaps the pilot page's FAQ for the section,
//        then runs `check`; on a failed check it restores the page from the snapshot and unpublishes the six entries (exit 1).
//        Finally trashes this ticket's preview drafts.
//   node ph-website/tools/faq-entries.mjs check [--url <page url> ...]   the deploy check (exit 0 pass, 1 fail, 2 could not check):
//        no two published entries share a normalised question or a page order (ph-faq/v1/check); the pilot page, read past the caches
//        (?nc= and no-cache headers; if it still shows the old FAQ, elementor-clear-cache and one more read), prints the loop's markup
//        (.ph-faq-loop, one details.ph-faq-entry per entry, no old .ph-cmp-faq, no "nothing found"); its source holds every
//        entry's question and answer, exactly one FAQPage equal to the entries, no AJAX/load-more/pagination; its ?format=md twin and
//        /llms-full.txt carry the same text; ph_faq has no public URL, archive or sitemap entry; and no page in the list prints more
//        than one FAQPage (default list: the pilot, the other comparison pages and the industry pages).
// The pure builders and checks are exported for tests/faq-entries.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const TICKET = 'jBmGSHtgmj2i3j9IpTKR';
export const PILOT_PAGE = 10927; // /broadsign-alternative/
export const PILOT_SLUG = 'broadsign-alternative';
export const PILOT_URL = SITE + '/broadsign-alternative/';
export const HEADING_ID = 'a152969'; // the page's "Questions" h2
export const FAQ_WIDGET_ID = '4a600a6'; // the page's HTML FAQ (<details> x6)
export const QUERY_ID = 'ph_faq_page';
export const LOOP_ITEM_TITLE = 'PH FAQ · Question';
export const SECTION_TITLE = 'PH FAQ section';
// Fixed element ids, so a rebuild makes the same data.
export const IDS = { item: 'f0a0001', itemQ: 'f0a0002', itemA: 'f0a0003', section: 'f0a0011', sectionH: 'f0a0012', grid: 'f0a0013', embed: 'f0a0021', preview: 'f0a0031' };
export const CHECK_PAGES = [
  '/broadsign-alternative/', '/onq-digital-alternative/', '/fusion-signage-alternative/', '/engagis-alternative/',
  '/industries/retail-media/', '/industries/convenience/', '/industries/grocery/', '/industries/hospitality/', '/industries/telco/',
  '/industries/pharmacy/', '/industries/fashion/', '/industries/qsr/', '/industries/banking/', '/run-your-own-rmn/', '/connected-retail-experiences/',
];
// Markers of client-side loading in a Loop Grid (load more, infinite scroll, AJAX pagination): none may be on a moved page.
export const AJAX_MARKERS = ['e-load-more-anchor', 'elementor-pagination', 'load_more_infinite_scroll', 'load_more_on_click', 'data-pagination'];
/**
 * The AJAX_MARKERS in a page, each matched as a whole class name or attribute, never as part of a longer one (17 Dec 2026: the
 * home page's logo Image Carousel carries "elementor-pagination-position-outside", which html.includes() took for the loop's
 * pagination and failed the FAQ migration's live check on /, /digital-signage/ and /personalisation/).
 */
export function ajaxMarkersIn(html) {
  const src = String(html || '').replace(/<style[\s\S]*?<\/style>/gi, '');
  return AJAX_MARKERS.filter((mk) => new RegExp(`(^|[\\s"'])${mk.replace(/[-_]/g, (c) => '\\' + c)}(?=[\\s"'=>]|$)`).test(src));
}

/** The pilot page's text from the snippet (php tools/cmp-content.php broadsign-alternative). */
export function content() {
  return JSON.parse(execFileSync('php', [path.join(here, 'cmp-content.php'), PILOT_SLUG], { encoding: 'utf8' }));
}

/** HTML text, encoded as the site's own FAQ widget does (apostrophes as &apos;). */
export function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;').replace(/"/g, '&quot;');
}

/** Entities decoded, tags removed, whitespace collapsed: what a reader sees, for word-for-word checks. */
export function plain(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#0*39;|&apos;|&#x27;|&rsquo;|&#8217;/gi, "'")
    .replace(/&quot;|&#0*34;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#0*38;|&amp;/g, '&')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#8220;|&#8221;|&ldquo;|&rdquo;|[\u201C\u201D]/g, '"')
    .replace(/&#8211;|&ndash;/g, '\u2013')
    .replace(/&#8212;|&mdash;/g, '\u2014')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ');
}

/** The six upserts for the pilot (POST ph-faq/v1/entries), from the page's own text. */
export function pilotEntries(faq) {
  return faq.map(([question, answer], i) => ({
    bank_id: `${PILOT_SLUG}-${String(i + 1).padStart(2, '0')}`,
    question,
    answer,
    owner_page_id: PILOT_PAGE,
    order: i + 1,
    status: 'publish',
  }));
}

/** The loop's styles, read from the snippet (faq-entries.php FAQ_SECTION_CSS, printed in a moved page's head). */
export function loopCss() {
  const src = fs.readFileSync(path.join(here, '..', 'snippets', 'ph-industry-enhancements', 'faq-entries.php'), 'utf8');
  const m = /const FAQ_SECTION_CSS = '((?:[^'\\]|\\.)*)';/.exec(src);
  if (!m) throw new Error('FAQ_SECTION_CSS not found in faq-entries.php');
  return m[1].replace(/\\(.)/g, '$1');
}

/** One entry as the loop prints it: faq_entry_html() in faq-entries.php (the [ph_faq_entry] shortcode). `answerHtml` is the entry's content. */
export function entryHtml(question, answerHtml, order) {
  return `<details class="ph-faq-entry" id="faq-${order}"><summary>${esc(question)}</summary>${answerHtml}</details>`;
}

/** 1. The Loop Item template's data: one Shortcode widget, [ph_faq_entry] (question in a <details> summary, the answer below). */
export function loopItemData() {
  return [
    {
      id: IDS.item,
      elType: 'container',
      settings: { content_width: 'full', padding: { unit: 'px', top: '0', right: '0', bottom: '0', left: '0', isLinked: true }, css_classes: 'ph-faq-item' },
      elements: [{ id: IDS.itemQ, elType: 'widget', widgetType: 'shortcode', settings: { shortcode: '[ph_faq_entry]', _element_cache: 'no' }, elements: [] }],
      isInner: false,
    },
  ];
}

/** 2. The section template's data: the "Questions" h2 and the Loop Grid of the current page's entries (all of them, server-rendered). */
export function sectionData(loopItemId) {
  return [
    {
      id: IDS.section,
      elType: 'container',
      // No padding of its own (the FAQ sits where the old heading and widget sat, review recommendation 3, 16 Dec 2026).
      settings: { content_width: 'full', flex_direction: 'column', css_classes: 'ph-faq-section ph-faq-loop', padding: { unit: 'px', top: '0', right: '0', bottom: '0', left: '0', isLinked: true } },
      elements: [
        { id: IDS.sectionH, elType: 'widget', widgetType: 'heading', settings: { title: 'Questions', header_size: 'h2' }, elements: [] },
        {
          id: IDS.grid,
          elType: 'widget',
          widgetType: 'loop-grid',
          settings: {
            _skin: 'post',
            template_id: String(loopItemId),
            columns: 1,
            row_gap: { unit: 'px', size: 0, sizes: [] },
            columns_tablet: 1,
            columns_mobile: 1,
            posts_per_page: 100,
            post_query_post_type: 'ph_faq',
            post_query_query_id: QUERY_ID,
            pagination_type: '',
            nothing_found_message: '',
            // Never cache the loop's HTML: a synced question shows on the next render (Elementor element caching).
            _element_cache: 'no',
          },
          elements: [],
        },
      ],
      isInner: false,
    },
  ];
}

function walk(els, fn, parent = null) {
  for (const e of els || []) {
    fn(e, parent);
    walk(e.elements, fn, e);
  }
}

/**
 * 3. The pilot page with its "Questions" heading and HTML FAQ replaced by one Template widget embedding the section template, in the
 * same place. Returns { data, changes, problems }. Already applied (the embed is there): data unchanged, no problems.
 */
export function pilotEdit(data, sectionId) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  let done = false;
  walk(out, (e) => {
    if (e.id === IDS.embed) done = true;
  });
  if (done) return { data: out, changes, problems };
  let parent = null;
  walk(out, (e, p) => {
    if (e.id === FAQ_WIDGET_ID) parent = p;
  });
  if (!parent) {
    problems.push(`the page has no FAQ widget ${FAQ_WIDGET_ID}`);
    return { data: out, changes, problems };
  }
  const els = parent.elements;
  const at = els.findIndex((e) => e.id === FAQ_WIDGET_ID);
  const h = els.findIndex((e) => e.id === HEADING_ID);
  if (h !== at - 1 || (els[h].settings || {}).title !== 'Questions') problems.push(`the "Questions" heading ${HEADING_ID} is not straight before the FAQ widget`);
  if (!/class="ph-cmp-faq"/.test((els[at].settings || {}).html || '')) problems.push(`widget ${FAQ_WIDGET_ID} is not the page's FAQ`);
  if (problems.length) return { data: out, changes, problems };
  els.splice(h, 2, { id: IDS.embed, elType: 'widget', widgetType: 'template', settings: { template_id: String(sectionId) }, elements: [] });
  changes.push(`replace heading ${HEADING_ID} and FAQ widget ${FAQ_WIDGET_ID} with the "${SECTION_TITLE}" template (${sectionId})`);
  return { data: out, changes, problems };
}

/** What the loop prints for the entries (Elementor's wrappers trimmed), with its styles: what the preview draft shows statically. */
export function staticLoopHtml(faq) {
  const items = faq.map(([q, a], i) => entryHtml(q, `<p>${esc(a)}</p>`, i + 1)).join('');
  return `<!-- Preview (ticket ${TICKET}): a static rendering of the FAQ loop's output; the live page prints it from the ph_faq entries. --><style>${loopCss()}</style><div class="ph-faq-loop">${items}</div>`;
}

/** The preview copy: the pilot page with its HTML FAQ replaced by the static rendering (the "Questions" heading kept). */
export function previewEdit(data, faq) {
  const out = JSON.parse(JSON.stringify(data));
  const problems = [];
  let found = false;
  walk(out, (e) => {
    if (e.id === FAQ_WIDGET_ID) {
      found = true;
      e.id = IDS.preview;
      e.settings = { ...(e.settings || {}), html: staticLoopHtml(faq) };
    }
  });
  if (!found) problems.push(`the page has no FAQ widget ${FAQ_WIDGET_ID}`);
  return { data: out, problems };
}

/** FAQPage nodes in a page's JSON-LD (a node or one inside an @graph): [{questions: [[q, a], ...]}]. */
export function faqPages(html) {
  const out = [];
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    let d;
    try {
      d = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const seen = (n) => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n)) return n.forEach(seen);
      const t = n['@type'];
      if (t === 'FAQPage' || (Array.isArray(t) && t.includes('FAQPage'))) {
        out.push({ questions: (n.mainEntity || []).map((q) => [q.name, q.acceptedAnswer && q.acceptedAnswer.text]) });
      }
      for (const [k, v] of Object.entries(n)) if (k !== 'mainEntity' && v && typeof v === 'object') seen(v);
    };
    seen(d);
  }
  return out;
}

/** The pilot page's source against its entries [[q, a]]: every question and answer, one FAQPage equal to them, no client loading. */
export function checkPageSource(html, faq) {
  const problems = [];
  const text = plain(html);
  for (const [q, a] of faq) {
    if (!text.includes(plain(q).trim())) problems.push(`question not in the page source: ${q}`);
    if (!text.includes(plain(a).trim())) problems.push(`answer not in the page source: ${q}`);
  }
  // Order: as the loop printed them when the loop is there (loopQuestions()); the page text only for a page without the loop.
  const looped = loopQuestions(html);
  const seq = looped.length ? looped : null;
  let last = -1;
  for (const [q] of faq) {
    const i = seq ? seq.indexOf(plain(q).trim()) : text.indexOf(plain(q).trim());
    if (i !== -1 && i < last) problems.push(`question out of order: ${q}`);
    if (i !== -1) last = i;
  }
  const fp = faqPages(html);
  if (fp.length !== 1) problems.push(`${fp.length} FAQPage blocks (exactly one expected)`);
  else if (JSON.stringify(fp[0].questions) !== JSON.stringify(faq)) problems.push('the FAQPage does not equal the visible questions and answers');
  for (const mk of ajaxMarkersIn(html)) problems.push(`client-side loading marker in the page: ${mk}`);
  return problems;
}

/**
 * The moved page's FAQ is the loop's, not the old HTML widget's (review recommendation 1, and the 16 Dec 2026 04:36 deploy: a cached
 * copy of the old widget passed the text checks while the loop itself printed nothing). The text checks above cannot tell the two
 * apart, so this reads the markup: a .ph-faq-loop container, one details.ph-faq-entry per entry, no old .ph-cmp-faq block, and no
 * Elementor "nothing found" message. Returns problems; `stale` is true when the page still shows the old widget (a cached copy).
 */
/**
 * The questions the FAQ loop printed, in order: each details.ph-faq-entry's summary as plain text. The order and presence checks read
 * these, not the whole page's text (17 Dec 2026: on /run-your-own-rmn/ "How do I start my own retail media network?" is also the
 * heading of a section above the FAQ, so the first copy in the page text was taken for the FAQ's and the order check failed; the same
 * question-also-in-the-body pattern is on /, /industries/retail-media/, /industries/convenience/ and /industries/grocery/).
 */
export function loopQuestions(html) {
  const body = String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const out = [];
  for (const m of body.matchAll(/<details[^>]*class=["'][^"']*\bph-faq-entry\b[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>/gi)) out.push(plain(m[1]).trim());
  return out;
}

/**
 * The questions shown as answer-first sections, in order (faq-answers.php, ticket LfaRMA7R22tpixAwyTDK): each section.ph-answer's h2. An
 * entry written as a direct answer plus steps is shown there and left out of the loop, so the checks count both.
 */
export function answerQuestions(html) {
  const body = String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  return [...body.matchAll(/<section[^>]*class=["'][^"']*\bph-answer(?=[\s"'])[^>]*>[\s\S]*?<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => plain(m[1]).trim());
}

/** How many times a live check reads each page: renders after the first come from Elementor's caches. */
export const READS = 3;

export function checkLoopMarkup(html, n) {
  const body = String(html).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ');
  const hasClass = (c) => new RegExp(`class=["'][^"']*\\b${c}\\b`).test(body);
  const problems = [];
  const stale = hasClass('ph-cmp-faq') || !hasClass('ph-faq-loop');
  if (!hasClass('ph-faq-loop')) problems.push('no .ph-faq-loop container: the page does not show the FAQ loop');
  if (hasClass('ph-cmp-faq')) problems.push('the old HTML FAQ (.ph-cmp-faq) is still in the page');
  if (/e-loop-nothing-found-message/.test(body)) problems.push('the Loop Grid printed its "nothing found" message');
  const got = answerQuestions(html).length + (body.match(/<details[^>]*class=["'][^"']*\bph-faq-entry\b/g) || []).length; // an answer-first section stands for its entry
  if (got !== n) problems.push(`${got} details.ph-faq-entry in the page (${n} expected)`);
  // Every item its own entry (17 Dec 2026 01:17: from the second render every item printed the loop's last entry, six faq-6 anchors).
  const anchors = [...body.matchAll(/<details[^>]*\bid=["'](faq-\d+)["']/g)].map((m) => m[1]);
  const dupA = [...new Set(anchors.filter((a, i) => anchors.indexOf(a) !== i))];
  if (dupA.length) problems.push(`the same entry printed more than once (anchors ${dupA.join(', ')})`);
  const qs = loopQuestions(html);
  const dupQ = [...new Set(qs.filter((q, i) => qs.indexOf(q) !== i))];
  if (dupQ.length) problems.push(`the same question printed more than once in the loop: ${dupQ.join(' | ')}`);
  return { problems, stale };
}

/** A markdown text (the twin, /llms-full.txt) carrying every question as "### " and its answer. */
export function checkMarkdown(md, faq, what) {
  const problems = [];
  for (const [q, a] of faq) {
    if (!md.includes(`### ${q}\n\n${a}`)) problems.push(`${what}: missing or changed: ${q}`);
  }
  return problems;
}

/* ------------------------------------------------------------------ WordPress REST (as ph-mcp) */

export async function wp(method, p, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw Object.assign(new Error('PH_WP_MCP_AUTH is not set'), { cannot: true });
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + p, {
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
    if (!r.ok) throw Object.assign(new Error(`${method} ${p}: HTTP ${r.status} ${text.slice(0, 200)}`), { status: r.status });
    return JSON.parse(text);
  }
}

export async function fetchText(url) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools', 'Cache-Control': 'no-cache', Pragma: 'no-cache' } });
    const text = await r.text();
    if ((r.status === 429 || r.status === 503 || /Just a moment/.test(text)) && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    return { status: r.status, text };
  }
}

/** Elementor's cache (its CSS and element cache), cleared through the ph-wordpress MCP as ph-mcp (backlog-tracker/scripts/ph-wp-mcp.js). */
export function clearElementorCache() {
  try {
    execFileSync('node', [path.join(here, '..', '..', 'backlog-tracker', 'scripts', 'ph-wp-mcp.js'), 'call', 'elementor-clear-cache', '{}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
    console.log('  cleared the Elementor cache (elementor-clear-cache)');
    return true;
  } catch (e) {
    console.log('  could not clear the Elementor cache: ' + String(e.stderr || e.message).split('\n')[0]);
    return false;
  }
}

/** The page as a visitor would get it now, past the edge and page caches: a fresh ?nc= buster and no-cache request headers. */
export const freshUrl = (url) => `${url}${url.includes('?') ? '&' : '?'}nc=${Date.now()}${Math.floor(Math.random() * 1e6)}`;

const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
const dataOf = (doc) => JSON.parse(doc.meta._elementor_data || '[]');

function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

/** Make or update a published Elementor template by title; returns its id. */
async function ensureTemplate(title, type, data, settings) {
  const found = await wp('GET', `/wp/v2/elementor_library?context=edit&status=publish,draft&per_page=100&search=${encodeURIComponent(title)}`);
  const old = found.find((t) => t.title.raw === title);
  const body = { title, status: 'publish', meta: { _elementor_edit_mode: 'builder', _elementor_template_type: type, _elementor_data: JSON.stringify(data), _elementor_page_settings: settings } };
  const made = old ? await wp('POST', `/wp/v2/elementor_library/${old.id}`, body) : await wp('POST', '/wp/v2/elementor_library', body);
  console.log(`  ${old ? 'updated' : 'made'} template ${made.id} "${title}" (${type})`);
  return made.id;
}

async function liveFaq() {
  const list = await wp('GET', `/ph-faq/v1/entries?owner_page_id=${PILOT_PAGE}`);
  return list.filter((e) => e.status === 'publish').sort((a, b) => a.order - b.order);
}

/** The deploy check. Returns 0, 1 or 2 and prints one line per check. */
async function check(urls) {
  let rc = 0;
  const fail = (m) => {
    console.log('FAIL ' + m);
    rc = 1;
  };
  const dup = await wp('GET', '/ph-faq/v1/check');
  if (dup.ok) console.log('OK   no two published entries share a normalised question or a page order');
  else fail(`duplicate entries: ${JSON.stringify({ q: dup.duplicate_questions, o: dup.duplicate_orders })}`);
  const entries = await liveFaq();
  const faq = entries.map((e) => [e.question, plain(e.answer_html).trim()]);
  // The twin and /llms-full.txt print markdown answers (links as [text](url)), so compare them with the markdown form.
  const faqMd = entries.map((e) => [e.question, typeof e.answer_md === 'string' ? e.answer_md.trim() : plain(e.answer_html).trim()]);
  if (faq.length === 0) fail('the pilot page has no published entries');
  let page = await fetchText(freshUrl(PILOT_URL));
  if (page.status !== 200) return console.log(`COULD NOT CHECK ${PILOT_URL}: HTTP ${page.status}`), 2;
  let loop = checkLoopMarkup(page.text, faq.length);
  if (loop.stale) {
    // A cached copy of the old page: clear Elementor's cache and read it fresh once more before judging it.
    console.log('  the page still shows the old FAQ: clearing the cache and reading it again');
    clearElementorCache();
    await new Promise((s) => setTimeout(s, 5000));
    page = await fetchText(freshUrl(PILOT_URL));
    if (page.status !== 200) return console.log(`COULD NOT CHECK ${PILOT_URL}: HTTP ${page.status}`), 2;
    loop = checkLoopMarkup(page.text, faq.length);
  }
  // Read twice more: a cached render must print the same (the first, uncached render was right while later ones were not).
  for (let k = 2; k <= READS && !loop.problems.length; k++) {
    const again = await fetchText(freshUrl(PILOT_URL));
    if (again.status !== 200) return console.log(`COULD NOT CHECK ${PILOT_URL}: HTTP ${again.status}`), 2;
    const l2 = checkLoopMarkup(again.text, faq.length);
    const p2 = checkPageSource(again.text, faq);
    if (l2.problems.length || p2.length) loop = { ...loop, problems: [...l2.problems, ...p2].map((x) => `read ${k}: ${x}`) };
  }
  loop.problems.length ? loop.problems.forEach(fail) : console.log(`OK   ${PILOT_URL}: the FAQ loop prints ${faq.length} details.ph-faq-entry, no old FAQ widget, no "nothing found"`);
  const p = checkPageSource(page.text, faq);
  p.length ? p.forEach(fail) : console.log(`OK   ${PILOT_URL}: ${faq.length} questions in the source, in order, one FAQPage equal to them, no client loading`);
  const bust = `nc=${Date.now()}`;
  const twin = await fetchText(`${PILOT_URL}?format=md&${bust}`);
  const t = checkMarkdown(twin.text, faqMd, 'twin');
  t.length ? t.forEach(fail) : console.log('OK   the ?format=md twin carries the same questions and answers');
  const full = await fetchText(`${SITE}/llms-full.txt?${bust}`);
  const f = checkMarkdown(full.text, faqMd, '/llms-full.txt');
  f.length ? f.forEach(fail) : console.log('OK   /llms-full.txt carries the same questions and answers');
  // No public URL, archive or sitemap entry.
  const type = await wp('GET', '/wp/v2/types/ph_faq?context=edit');
  if (type.viewable) fail('ph_faq is viewable (has public URLs)');
  else console.log('OK   ph_faq is not viewable: no public URL or archive');
  const one = entries[0];
  if (one) {
    const direct = await fetchText(`${SITE}/?post_type=ph_faq&p=${one.id}`);
    if (direct.text.includes(one.question) && !/page-id-/.test(direct.text)) fail(`an entry opens at /?post_type=ph_faq&p=${one.id}`);
    else console.log('OK   an entry has no page of its own');
  }
  const sm = await fetchText(`${SITE}/sitemaps.xml`);
  const wps = await fetchText(`${SITE}/wp-sitemap.xml`);
  if (/ph_faq|ph-faq/.test(sm.text + wps.text)) fail('a sitemap lists ph_faq');
  else console.log('OK   no sitemap lists ph_faq');
  for (const u of urls) {
    const r = await fetchText(`${SITE}${u}?${bust}`);
    if (r.status !== 200) {
      console.log(`SKIP ${u}: HTTP ${r.status}`);
      continue;
    }
    const n = faqPages(r.text).length;
    if (n > 1) fail(`${u} prints ${n} FAQPage blocks`);
    else console.log(`OK   ${u}: ${n} FAQPage`);
  }
  return rc;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: faq-entries.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check [--url <path> ...]');
    return 2;
  }
  if (cmd === 'check') {
    const urls = argv.filter((a, i) => argv[i - 1] === '--url');
    return check(urls.length ? urls : CHECK_PAGES);
  }
  const faq = content().content.faq;
  const page = await readPage(PILOT_PAGE);
  console.log(`${PILOT_PAGE} ${page.title.raw} (${page.link}), status ${page.status}, modified ${page.modified_gmt}`);
  if (cmd === 'plan') {
    for (const e of pilotEntries(faq)) console.log(`  entry ${e.bank_id}: order ${e.order}, "${e.question}"`);
    console.log(`  template "${LOOP_ITEM_TITLE}" (loop-item) and "${SECTION_TITLE}" (container)`);
    const r = pilotEdit(dataOf(page), 0);
    r.changes.forEach((c) => console.log('  - ' + c));
    r.problems.forEach((p) => console.log('  ! ' + p));
    return r.problems.length ? 1 : 0;
  }
  if (cmd === 'preview') {
    const ticket = arg('--ticket');
    if (!ticket) throw new Error('preview needs --ticket <id>');
    const r = previewEdit(dataOf(page), faq);
    if (r.problems.length) return r.problems.forEach((p) => console.log('  ! ' + p)), 1;
    const title = `${page.title.raw} (preview ${ticket})`;
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
    const old = found.find((p) => p.title.raw === title);
    const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, r.data) };
    const made = old ? await wp('POST', `/wp/v2/pages/${old.id}`, body) : await wp('POST', '/wp/v2/pages', body);
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(r.data);
    console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
    console.log(`  preview: ${SITE}/?page_id=${made.id}&preview=true`);
    return back.status === 'draft' && same && back.comment_status === 'closed' ? 0 : 1;
  }
  // apply (deploy)
  const dir = arg('--snapshots');
  if (!dir) throw new Error('apply needs --snapshots <dir>');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `page-${PILOT_PAGE}.json`), JSON.stringify({ id: PILOT_PAGE, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
  await wp('GET', '/ph-faq/v1/check'); // throws (404) when snippet 10063 with faq-entries.php is not live yet
  for (const e of pilotEntries(faq)) {
    const v = await wp('POST', '/ph-faq/v1/entries', e);
    console.log(`  entry ${v.bank_id}: post ${v.id}, ${v.status}, order ${v.order}`);
  }
  const itemId = await ensureTemplate(LOOP_ITEM_TITLE, 'loop-item', loopItemData(), { source: 'ph_faq' });
  const sectionId = await ensureTemplate(SECTION_TITLE, 'container', sectionData(itemId), {});
  const r = pilotEdit(dataOf(page), sectionId);
  r.changes.forEach((c) => console.log('  - ' + c));
  if (r.problems.length) return r.problems.forEach((p) => console.log('  ! ' + p)), 1;
  await wp('POST', `/wp/v2/pages/${PILOT_PAGE}`, { meta: { _elementor_data: JSON.stringify(r.data) } });
  clearElementorCache();
  const rc = await check([CHECK_PAGES[0]]);
  if (rc !== 0) {
    console.log('  check failed: restoring the page and unpublishing the pilot entries');
    await wp('POST', `/wp/v2/pages/${PILOT_PAGE}`, { meta: { _elementor_data: page.meta._elementor_data } });
    for (const e of pilotEntries(faq)) await wp('POST', `/ph-faq/v1/entries/${e.bank_id}/unpublish`, {});
    clearElementorCache();
    return 1;
  }
  const drafts = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + TICKET + ')')}`);
  for (const p of drafts.filter((p) => p.title.raw.endsWith(`(preview ${TICKET})`))) {
    await wp('DELETE', `/wp/v2/pages/${p.id}`);
    console.log(`  trashed preview draft ${p.id} "${p.title.raw}"`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('faq-entries: ' + e.message);
      process.exit(e.cannot || e.status === 404 ? 2 : 1);
    }
  );
}
