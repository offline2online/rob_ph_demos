// node ph-website/tools/queue-pages.mjs : the WordPress side of the queue and appointment pages (1 Jan 2027, ticket w3fjNZcZyBDdmW32SKbj;
// ph-website/README.md -> "Queue and appointment pages: two guides, two articles, two answer sections").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), as the ph-mcp user
// (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com. The pages' text comes from snippet 10063
// queue-pages.php (tools/queue-content.php), the articles' from posts/*.md; the tool holds none.
//   1. Two guides, Elementor: the hero (H1, one paragraph, Try Free with AWS, a picture), each question as a split section
//      (tools/answer-layouts.mjs) with the "what to check" table in the last one, the other sections, the FAQ section template (hidden until
//      the page has a published question it does not already show), the links, and Last updated in its own container.
//   2. /retail-queue-management/ and /retail-appointment-bookings/, Elementor: the answer section straight after the hero, a line of links after
//      the questions, and the sentences qp_corrections() lists put right. Everything else is left byte for byte as it is.
//      All four pages also get "Security and privacy" and "Part of the whole visit" below their answers (ticket PU20zOoT0kyosKZK2HV4).
//   3. Two blog articles, Gutenberg, through ph-blog/create-post and ph-blog/update-post (comments closed).
//
//   plan                              what would change (reads only)
//   preview --ticket <id>             the guides and articles as drafts, and a draft copy titled "... (preview <id>)" of each page or article
//        that is already live. A draft that already reads back as built is kept, with its id; one that does not is made again
//   apply --snapshots <dir> [--baseline <file>] [--date "<j F Y>"]   DEPLOY ONLY. Publishes or updates the guides and articles (they keep their
//        ids), then edits the two pages, then trashes this ticket's preview copies. Everything is built and checked first: one problem
//        anywhere and nothing is written.
//        --baseline: {"date": "YYYY-MM-DD", "questions": ["virtual-queue-appointments-01", ...]}, written from the category's first
//        visibility check. Needed while any guide or article is still a draft: without all ten questions there is nothing to compare the
//        pages with later, so nothing is published. An update of pages that are already live needs none.
//   check                             exit 0 when the live site carries all of it
// The pure builders are exported for tests/queue-pages.test.mjs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { esc, visibleText, longDate } from './onq-comparison-pages.mjs';
import { SECTION_TITLE } from './faq-entries.mjs';
import { withEnd } from './alternatives-pages.mjs';
import { splitBand, stepsBand, php } from './answer-layouts.mjs';
import { tableHtml } from './self-hosted-retail-media-page.mjs';
import { wp, readPage, dataOf, elementorMeta, copyMeta, findPage, faqSectionId, previewCopies } from './signage-angle-pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
const UPLOADS = SITE + '/wp-content/uploads/';
export const TICKET = 'PU20zOoT0kyosKZK2HV4'; // the ticket whose preview copies `apply` trashes
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
export const AUTHOR = 7282; // Rob Geerdink, the author of every article
export const ARTICLES = ['reduce-queues-and-wait-times-in-store', 'virtual-queuing-and-retail-sales'];
/** The questions the category's first check must have covered before anything is published. */
export const BASELINE = Array.from({ length: 10 }, (_, i) => `virtual-queue-appointments-${String(i + 1).padStart(2, '0')}`);
export const QUESTIONS = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'queue-questions.json'), 'utf8')).questions;
const WIDTH = 1160;

/** Each question section's picture: qp_questions() key => [file, alt, width, height, the part the 4:3 crop keeps]. Every screen shows content. */
const PICTURES = {
  'best-queue': ['2026/12/store-site-store-mode-queue.webp', 'Two phones: a store site with a personalised offer, and the queue screen with the people in line and the wait time', 1200, 1200, '50% 50%'],
  choose: ['2026/12/store-site-arrival-qr-check-in.webp', "A shopper's phone beside an in-store screen: the phone has scanned the QR code on the screen", 1200, 1200, '50% 50%'],
  'best-appt': ['2026/12/store-site-away-from-store-directions.webp', 'A store site on a phone, with directions, opening hours, the queue and booking an appointment', 1200, 1200, '50% 100%'],
  queue: ['2026/12/store-site-store-mode-queue.webp', 'Two phones: a store site with a personalised offer, and the queue screen with the people in line and the wait time', 1200, 1200, '50% 50%'],
  appt: ['2026/12/store-site-away-from-store-directions.webp', 'A store site on a phone, with directions, opening hours, the queue and booking an appointment', 1200, 1200, '50% 100%'],
};

/** The security section's picture, by the page's subject and kind: never the picture its hero or answers already show. */
const TABLET = ['2026/11/ph-blog-hero-ai-personalisation-beyond-the-trend-lists.jpg', 'A store team member checks a tablet in a supermarket aisle', 1680, 944];
const SCREEN = ['2026/11/ph-blog-hero-real-time-personalisation-in-store-v2.jpg', 'A shopper in front of a digital screen at the entrance of a fashion store', 1680, 944];

/** The pages' text, from the snippet. */
export function content() {
  return JSON.parse(execFileSync('php', [path.join(here, 'queue-content.php')], { encoding: 'utf8' }));
}

const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const html = (e) => (e.settings || {}).html || '';
const link = ([label, href]) => `<a href="${href}" style="color:#0F7A9A;text-decoration:underline;text-transform:none">${esc(label)}</a>`;
const px = (size) => ({ unit: 'px', size, sizes: [] });
const pad = (top, bottom, side) => ({ unit: 'px', top, right: side, bottom, left: side, isLinked: false });
const gap = (size) => ({ unit: 'px', size, column: String(size), row: String(size), isLinked: true });
const H2 = {
  typography_typography: 'custom', typography_font_size: px(32), typography_font_size_mobile: px(26), typography_font_weight: '600',
  typography_text_transform: 'none', typography_line_height: { unit: 'em', size: 1.2, sizes: [] },
};

/** A question as a split section: its own words, whole, beside a picture. */
export function questionBand(elementId, cssId, key, c, o = {}) {
  const [, question, answer] = c.questions[key];
  const [file, alt, width, height, keep] = PICTURES[key];
  const figure = `<img src="${UPLOADS + file}" alt="${esc(alt)}" width="${width}" height="${height}" loading="lazy" decoding="async" style="object-position:${keep}">`;
  return splitBand(elementId, { id: cssId, heading: question, html: `<p>${esc(answer)}</p>`, figure, tone: 'blue', width: WIDTH, ...o });
}

/** Text with [label](/path/) links, as HTML. */
const linked = (s) => esc(s).replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, '<a href="$2">$1</a>');

/** "Security and privacy": the introduction beside a picture, the points as cards, the line on certification and the Help Centre article. */
export function securityBand(elementId, c, slug, o = {}) {
  const s = c.security[c.kinds[slug]];
  const [file, ...size] = slug.startsWith('best-retail-appointment') ? SCREEN : TABLET;
  const points = php('ans_points_html', s.points.map(([lead, text, icon]) => [lead, esc(text), icon]));
  const below = `${points}<div class="ph-ans-body"><p>${esc(s.note[0])}</p><p><a href="${s.link[1]}">${esc(s.link[0])}</a></p></div>`;
  return splitBand(elementId, { id: c.security_id, heading: s.h2, html: `<p>${esc(s.intro[0])}</p>`, img: [UPLOADS + file, ...size], below, tone: 'blue', width: WIDTH, ...o });
}

/** "Part of the whole visit": the five stages as numbered cards, then the links. */
export function journeyBand(elementId, c, o = {}) {
  const j = c.journey;
  return stepsBand(elementId, { id: c.journey_id, heading: j.h2, intro: `<p>${esc(j.intro[0])}</p>`, steps: j.steps.map(([lead, text]) => [lead, linked(text)]), after: `<div class="ph-ans-body"><p>${linked(j.after[0])}</p></div>`, tone: 'blue', width: WIDTH, ...o });
}

/** A line of links under a guide. */
export const linksHtml = (label, l) => `<p class="ph-cmp-also">${label}: ${l.map(link).join(', ')}</p>`;

/** A guide's Elementor data. index: 0 or 1, for its fixed element ids. faqId: the FAQ section template. more: links added to "Read more" (the live alternatives pages). Returns {data, problems}. */
export function buildGuide(templateData, c, slug, index, { updated, faqId, more = [] }) {
  const box = templateData && templateData[0];
  const find = (id) => ((box && box.elements) || []).find((e) => e.id === id);
  const table = find('104161a');
  const button = find('03b36a2');
  const problems = [];
  if (!box || box.elType !== 'container') problems.push('template: no top container on page ' + TEMPLATE_PAGE);
  if (!table || !html(table).includes('</style>')) problems.push('template: no table widget 104161a with its <style>');
  if (!button || button.widgetType !== 'button') problems.push('template: no button widget 03b36a2');
  if (!faqId) problems.push(`no "${SECTION_TITLE}" template to embed`);
  if (problems.length) return { data: null, problems };
  const g = c.pages[slug];
  let n = 0;
  const id = () => `9ae${index + 1}` + (++n).toString(16).padStart(3, '0');
  const w = (widgetType, settings) => ({ id: id(), elType: 'widget', widgetType, settings, elements: [] });
  const p = (s) => `<p>${esc(s)}</p>`;
  const tryFree = () => w('button', { ...clone(button.settings), text: c.cta[0], link: { ...button.settings.link, url: c.cta[1] } });
  const side = { content_width: 'boxed', boxed_width: px(WIDTH) };
  const half = (settings, elements) => ({ id: id(), elType: 'container', settings: { content_width: 'full', padding: pad('0', '0', '0'), width: { unit: '%', size: 50 }, width_tablet: { unit: '%', size: 100 }, ...settings }, elements, isInner: true });
  const hero = {
    id: id(), elType: 'container', isInner: false,
    settings: {
      ...side, flex_direction: 'row', flex_direction_tablet: 'column', flex_align_items: 'center', flex_align_items_tablet: 'stretch', flex_gap: gap(56), flex_gap_tablet: gap(32),
      padding: pad('80', '80', '40'), padding_mobile: pad('40', '40', '20'),
      background_overlay_background: 'classic', background_overlay_image: { url: UPLOADS + '2025/02/wave.png', id: 5705, size: '', alt: '', source: 'library' },
      background_overlay_position: 'bottom center', background_overlay_repeat: 'no-repeat', background_overlay_size: 'cover', background_overlay_opacity: { unit: 'px', size: 0.05, sizes: [] },
    },
    elements: [
      half({ flex_direction: 'column', flex_gap: gap(24) }, [
        w('heading', { title: g.h1, header_size: 'h1', ...clone(H2), typography_font_size: px(40), typography_font_size_tablet: px(40), typography_font_size_mobile: px(34), typography_font_weight: '700', typography_line_height: { unit: 'em', size: 1.1, sizes: [] } }),
        w('text-editor', { editor: p(g.intro) }),
        tryFree(),
      ]),
      half({}, [
        w('image', {
          image: { ...g.image, source: 'library' }, image_size: 'large', align: 'left', width: { unit: '%', size: 100, sizes: [] }, height: px(400), height_mobile: px(220),
          'object-fit': 'cover', 'object-position': 'center center', image_border_radius: { unit: 'px', top: '25', right: '25', bottom: '25', left: '25', isLinked: true },
        }),
      ]),
    ],
  };
  const root = id();
  const own = (e) => `.elementor-element-${e} .elementor-heading-title{text-transform:none!important}`;
  const css =
    html(table).slice(0, html(table).indexOf('</style>')) + own(hero.id) + own(root) +
    '.ph-ind-compare.ph-shrm-t{max-width:none;padding:0;color:#333}.ph-shrm-t .ph-ind-compare-scroll{background:#fff}.ph-shrm-t.ph-shrm-t .ph-ind-compare-t{margin:0}' +
    `.elementor-element-${root} .ph-shrm-t{margin-bottom:12px}` +
    '.ph-faq-section:not(:has(details)){display:none}</style>'; // every published question is a section already: no empty "Questions" heading
  const last = g.answers.length - 1;
  const bands = g.answers.map((key, i) => questionBand(id(), `ph-qp-${key}`, key, c, { flip: i % 2 === 1, paper: i % 2 === 0, ...(i === last ? { below: css + tableHtml(g.check, 2) } : {}) }));
  // Their element ids are fixed, so the sections after them keep the ids they have on the live page.
  const security = securityBand(`9ae${index + 1}f01`, c, slug, { flip: g.answers.length % 2 === 1, paper: g.answers.length % 2 === 0 });
  const journey = journeyBand(`9ae${index + 1}f02`, c, { paper: g.answers.length % 2 === 1 });
  const els = [];
  for (const s of g.sections) {
    els.push(w('heading', { title: s.h2, header_size: 'h2', ...clone(H2) }));
    const text = (s.p || []).map((i) => p(i[0])).join('') + (s.ul ? `<ul>${s.ul.map((i) => `<li>${esc(i[0])}</li>`).join('')}</ul>` : '');
    if (text) els.push(w('text-editor', { editor: text }));
    if (s.table) els.push(w('html', { html: tableHtml(s.table, 2) }));
  }
  els.push(w('template', { template_id: String(faqId), _element_cache: 'no' }));
  els.push(w('html', { html: linksHtml('Help Centre', g.help) + linksHtml('Read more', [...g.more, ...more]) }), tryFree());
  const main = { id: root, elType: 'container', settings: { ...clone(box.settings), ...side, padding: pad('72', '20', '40'), padding_mobile: pad('48', '20', '20') }, elements: els, isInner: false };
  return { data: [hero, ...bands, security, journey, main, withEnd(main, `<p class="ph-cmp-updated">Last updated ${esc(updated)}</p>`, id(), id())], problems };
}

const findIn = (els, id) => {
  for (const e of els || []) {
    const hit = e.id === id ? e : findIn(e.elements, id);
    if (hit) return hit;
  }
  return null;
};
const hasH1 = (e) => (e.settings || {}).header_size === 'h1' || (e.elements || []).some(hasH1);

/** A feature page with its answer, security and journey sections, its line of links and its corrected sentences. Idempotent; nothing else changes. */
export function editFeature(input, pageId, c) {
  const f = c.features[pageId];
  const out = clone(input);
  const problems = [];
  const mine = [3, 4, 5, 6].map((n) => `9ae${n}${pageId}`.slice(0, 8)); // the element ids: the answer, the line, security, the journey
  const at = out.findIndex(hasH1);
  if (at !== 0) problems.push('the hero (the element with the H1) is not the first element of the page');
  const faq = out.find((e) => (e.settings || {})._element_id === 'questions');
  if (!faq) problems.push('no #questions container: look at the page first');
  for (const [id, [from, to]] of Object.entries((c.corrections || {})[pageId] || {})) {
    const e = findIn(out, id);
    const key = e && ['editor', 'description_text', 'sub_heading'].find((k) => typeof e.settings[k] === 'string' && (e.settings[k].includes(from) || e.settings[k].includes(to)));
    if (!key) problems.push(`element ${id} does not say "${from}": look at the page first`);
    else e.settings[key] = e.settings[key].replace(from, to);
  }
  if (problems.length) return { data: null, problems };
  const band = questionBand(mine[0], c.answer_id, f.answer, c, { width: 1280 });
  const had = out.findIndex((e) => e.id === mine[0]);
  if (had > 0) out[had] = band;
  else out.splice(1, 0, band);
  // Below the answer and the rest of the introduction, which the page shows straight after it.
  const own = [securityBand(mine[2], c, f.slug, { width: 1280, paper: true }), journeyBand(mine[3], c, { width: 1280 })];
  for (const b of own) if (out.some((e) => e.id === b.id)) out.splice(out.findIndex((e) => e.id === b.id), 1);
  const intro = out.findIndex((e) => /(^| )ph-hero-more( |$)/.test((e.settings || {}).css_classes || '') || e.id === 'b0e7f101');
  out.splice((intro > 0 ? intro : 1) + 1, 0, ...own);
  const line = { id: mine[1], elType: 'widget', widgetType: 'text-editor', settings: { editor: `<p>${f.line.map((x) => (Array.isArray(x) ? link(x) : esc(x))).join('')}</p>`, _element_id: c.more_id }, elements: [] };
  const old = faq.elements.findIndex((e) => e.id === line.id);
  if (old >= 0) faq.elements[old] = line;
  else faq.elements.push(line);
  return { data: out, problems };
}

/* ------------------------------------------------------------------ the articles */

const typo = (s) => esc(s).replace(/&#0?39;|&apos;|'/g, '’').replace(/(?:&quot;|")([^"&]*)(?:&quot;|")/g, '“$1”');
const url = (href) => (href.startsWith('/') ? SITE + href : href);
const inline = (s) => typo(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, h) => `<a href="${url(h)}">${t}</a>`);
const block = (name, body) => `<!-- wp:${name} -->\n${body}\n<!-- /wp:${name} -->`;

/** posts/<slug>.md as { title, slug, excerpt, category, image, question, answer, content } (Gutenberg, the blocks of the published articles). */
export function article(slug, c, md = fs.readFileSync(path.join(here, '..', 'posts', slug + '.md'), 'utf8')) {
  const cut = md.indexOf('\n---\n');
  const head = md.slice(0, cut);
  const field = (name) => (new RegExp(`^- \\*\\*${name}\\*\\*: (.+)$`, 'm').exec(head) || [])[1]?.replace(/^`|`$/g, '') || '';
  const out = { title: field('Title'), slug: field('Slug'), excerpt: field('Excerpt'), category: field('Category'), image: Number(field('Featured image')) };
  const blocks = [];
  const foot = {};
  const list = (items) => block('list', `<ul class="wp-block-list">${items.map((i) => block('list-item', `<li>${inline(i.slice(2))}</li>`)).join('')}</ul>`);
  for (const part of md.slice(cut + 5).trim().split(/\n{2,}/)) {
    const lines = part.split('\n');
    if (part.startsWith('> **In short.** ')) {
      const points = lines.filter((l) => l.startsWith('> - ')).map((l) => `<li>${inline(l.slice(4))}</li>`).join('');
      blocks.push(block('html', `<section aria-label="In short" class="ph-blog-short"><h2>In short</h2><p>${inline(lines[0].slice(16))}</p><ul>${points}</ul></section>`));
    } else if (part.startsWith('> ')) blocks.push(block('quote', `<blockquote class="wp-block-quote">${block('paragraph', `<p>${inline(part.slice(2))}</p>`)}</blockquote>`));
    else if (part.startsWith('## ')) blocks.push(block('heading', `<h2 class="wp-block-heading">${inline(part.slice(3))}</h2>`));
    else if (part.startsWith('- ')) blocks.push(list(lines));
    else if (part.startsWith('! ')) blocks.push(block('html', `<aside class="ph-blog-act"><span aria-hidden="true" class="ph-blog-ic"></span><div><h3>${inline(lines[0].slice(2))}</h3><p>${inline(lines[1].slice(2))}</p></div></aside>`));
    else if (part === 'CTA') blocks.push(block('paragraph', `<p><strong><a href="${esc(c.cta[1])}" rel="noopener" target="_blank">${esc(c.cta[0])}</a></strong><br>Or <a href="https://calendly.com/rob-offline2online/30min" rel="noopener" target="_blank">book a demo</a> to see it running in a store.</p>`));
    else if (part.startsWith('? ')) {
      [out.question, out.answer] = lines.map((l) => l.slice(2));
      blocks.push(block('html', `<section class="ph-blog-faq"><h2>Question</h2><h3>${inline(out.question)}</h3><p>${inline(out.answer)}</p></section>`));
    } else if (part.startsWith('Related: ')) foot.related = part.slice(9).split(' | ').map(inline).join('');
    else if (part.startsWith('Sources: ')) foot.sources = part.slice(9).split(', ').map((k) => {
      if (!c.help[k]) throw new Error(`${slug}: no Help Centre article "${k}"`);
      return `<p><a href="${c.help[k][1]}">Personalisation Hub Help Centre, ${typo(c.help[k][0])}</a></p>`;
    }).join('');
    else blocks.push(block('paragraph', `<p>${inline(part.replace(/\n/g, ' '))}</p>`));
  }
  blocks.push(block('html', `<div class="ph-blog-rel"><h3>Related on Personalisation Hub</h3><div>${foot.related}</div></div>`), block('html', `<div class="ph-blog-src"><h3>Sources</h3>${foot.sources}</div>`));
  return { ...out, content: blocks.join('\n\n') };
}

/** Why `apply` must not publish yet: [] when the category's first check covers the ten questions. today: YYYY-MM-DD. */
export function baselineProblems(b, today) {
  if (!b) return ['no --baseline file: the category\'s first visibility check is read and recorded before anything is published'];
  const out = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') || b.date < '2027-01-01' || b.date > today) out.push(`baseline date "${b.date}" is not a check from 1 January 2027 to today`);
  const miss = BASELINE.filter((q) => !(b.questions || []).includes(q));
  if (miss.length) out.push('the baseline does not cover ' + miss.join(', '));
  return out;
}

/* ------------------------------------------------------------------ the commands */

/** A ph-blog ability, through the same server as the native tools (content goes by file, never on the command line). */
function blog(tool, args) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qp-')), 'args.json');
  fs.writeFileSync(f, JSON.stringify(args));
  try {
    const text = execFileSync('node', [path.join(here, '..', '..', 'backlog-tracker', 'scripts', 'ph-wp-mcp.js'), 'call', tool, '@' + f], { encoding: 'utf8', cwd: path.join(here, '..', '..') });
    return JSON.parse(text);
  } finally {
    fs.rmSync(path.dirname(f), { recursive: true, force: true });
  }
}
export const findPost = async (slug) => (await wp('GET', `/wp/v2/posts?context=edit&status=draft,publish,future,pending,private&per_page=100&slug=${slug}`)).find((p) => p.slug === slug) || null;
/** This ticket's draft copies of live articles. */
const postCopies = async (ticket) => (await wp('GET', `/wp/v2/posts?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`)).filter((p) => p.status === 'draft' && p.title.raw.endsWith(`(preview ${ticket})`));
/** An article as WordPress stores it: same words, links and blocks, whatever it did to attribute order and entities. */
const words = (s) => s.replace(/&amp;|&#0?38;/g, '&').replace(/<(\/?[a-z0-9]+)[^>]*?((?:href="[^"]*")?)[^>]*>/g, '<$1 $2>').replace(/\s+/g, ' ').trim();

const USAGE = 'usage: queue-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> [--baseline <file>] [--date "<j F Y>"] | check';

/** Exported for the test, which runs it against a stand-in for fetch and for the blog abilities. */
export async function main(argv, blogCall = blog) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error(USAGE);
    return 2;
  }
  const ticket = arg('--ticket');
  const dir = arg('--snapshots');
  if (cmd === 'preview' && !ticket) throw new Error('preview needs --ticket <id>');
  if (cmd === 'apply' && !dir) throw new Error('apply needs --snapshots <dir>');
  const c = content();
  const problems = [];

  // Everything is worked out before the first write, so a page that is not as expected stops the run with the site unchanged.
  const template = await readPage(TEMPLATE_PAGE);
  const faqId = await faqSectionId();
  // Each guide also links its alternatives pages that are published (tools/queue-alternatives-pages.mjs adds them first).
  const more = {};
  for (const [g, links] of Object.entries(c.alternatives)) {
    more[g] = [];
    for (const l of links) if (((await findPage(l[1].split('/').join(''))) || {}).status === 'publish') more[g].push(l);
  }
  const guides = [];
  for (const [i, slug] of Object.keys(c.pages).entries()) guides.push({ slug, g: c.pages[slug], page: await findPage(slug), ...buildGuide(dataOf(template), c, slug, i, { updated: arg('--date') || longDate(), faqId, more: more[slug] }) });
  const posts = [];
  for (const slug of ARTICLES) posts.push({ slug, a: article(slug, c), post: await findPost(slug), problems: [] });
  const edits = [];
  for (const id of Object.keys(c.features).map(Number)) {
    const page = await readPage(id);
    edits.push({ id, slug: c.features[id].slug, page, ...editFeature(dataOf(page), id, c) });
  }
  for (const x of [...guides, ...posts, ...edits]) problems.push(...x.problems.map((p) => `${x.slug}: ${p}`));
  const thing = (x) => x.page || x.post;
  if (cmd === 'apply') for (const x of [...guides, ...posts]) if (!thing(x) || !['draft', 'publish'].includes(thing(x).status)) problems.push(`no draft /${x.slug}/ to publish`);
  // Only a first publication needs the "before"; an update of live pages has had it.
  if (cmd === 'apply' && [...guides, ...posts].some((x) => !thing(x) || thing(x).status !== 'publish')) problems.push(...baselineProblems(arg('--baseline') ? JSON.parse(fs.readFileSync(arg('--baseline'), 'utf8')) : null, new Date().toISOString().slice(0, 10)));
  for (const x of edits) if (x.page.status !== 'publish') problems.push(`${x.slug}: page ${x.id} is ${x.page.status}, not published`);
  if (problems.length) {
    for (const p of problems) console.log('  ! ' + p);
    console.log('nothing was written');
    return 1;
  }
  if (cmd === 'preview') for (const x of [...guides, ...posts]) if (thing(x) && !['draft', 'publish'].includes(thing(x).status)) throw new Error(`/${x.slug}/ is ${thing(x).status} (${thing(x).id}): look at it first`);
  const isLive = (x) => thing(x) && thing(x).status === 'publish';
  /** A draft copy of a live page with `data`, titled "... (preview <ticket>)". One that already reads back the same is kept. */
  const copyPage = async (page, data, sourceId) => {
    const title = `${page.title.raw} (preview ${ticket})`;
    const olds = (await previewCopies(ticket)).filter((p) => p.title.raw === title);
    const keep = olds.find((p) => same(dataOf(p), data) && closed(p));
    for (const old of olds) if (old !== keep) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
    const id = keep ? keep.id : (await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) })).id;
    const back = await readPage(id);
    const ok = back.status === 'draft' && same(dataOf(back), data) && closed(back);
    said('page', 'Page: ' + page.title.raw, id, sourceId, ok);
    if (!ok) rc = 1;
  };

  const body = (x, status) => ({ title: x.g.h1, slug: x.slug, status, template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: { ...elementorMeta(template, x.data), _seopress_titles_title: x.g.title, _seopress_titles_desc: x.g.meta } });
  const closed = (p) => p.comment_status === 'closed' && p.ping_status === 'closed';
  const seo = (p, g) => p.meta._seopress_titles_title === g.title && p.meta._seopress_titles_desc === g.meta;
  const asBuilt = (p, x, status) => p.status === status && same(dataOf(p), x.data) && seo(p, x.g) && closed(p);
  const asWritten = (p, a, status) => p.status === status && p.title.raw.replace(/&amp;/g, '&') === a.title && words(p.content.raw) === words(a.content) && p.featured_media === a.image && p.author === AUTHOR && closed(p);
  const readPost = (id) => wp('GET', `/wp/v2/posts/${id}?context=edit`);
  const said = (kind, label, id, sourceId, ok) => console.log(`  PREVIEW ${JSON.stringify({ kind, label, id, sourceId, url: `${SITE}/?${kind === 'post' ? 'p' : 'page_id'}=${id}&preview=true`, ok })}`);
  const noDate = (d) => visibleText(d).replace(/Last updated \d{1,2} \w+ \d{4}/, '').replace(/\s+/g, ' ').trim();
  const ids = (d) => d.map((b) => b.elements.map((e) => e.id));
  let rc = 0;
  const miss = (ok, what) => {
    console.log(`  ${ok ? 'OK' : 'MISSING: ' + what}`);
    if (!ok) rc = 1;
  };

  if (cmd === 'apply') {
    fs.mkdirSync(dir, { recursive: true });
    for (const x of [...guides, ...posts, ...edits]) {
      const t = thing(x);
      const f = `${dir}/${x.post ? 'post' : 'page'}-${t.id}.json`;
      if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify({ id: t.id, status: t.status, title: t.title.raw, modified_gmt: t.modified_gmt, _elementor_data: (t.meta || {})._elementor_data, content: t.content && t.content.raw }));
    }
  }
  for (const x of guides) {
    console.log(`/${x.slug}/: ${x.page ? `page ${x.page.id}, ${x.page.status}` : 'not on the site yet'}`);
    if (cmd === 'preview' && isLive(x)) await copyPage(x.page, x.data, x.page.id);
    else if (cmd === 'preview') {
      let id = x.page && asBuilt(x.page, x, 'draft') ? x.page.id : 0;
      if (!id) {
        // A REST write does not clear Elementor's element cache, so an outdated draft is deleted and made again rather than updated.
        if (x.page) await wp('DELETE', `/wp/v2/pages/${x.page.id}?force=true`);
        id = (await wp('POST', '/wp/v2/pages', body(x, 'draft'))).id;
      }
      const ok = asBuilt(await readPage(id), x, 'draft');
      said('page', 'New page: ' + x.g.h1, id, undefined, ok);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply') {
      await wp('POST', `/wp/v2/pages/${x.page.id}`, body(x, 'publish'));
      const back = await readPage(x.page.id);
      const ok = asBuilt(back, x, 'publish') && back.slug === x.slug;
      console.log(`  => page ${back.id} ${back.status}, ${ok ? 'as built' : 'NOT as built: stopped'}`);
      if (!ok) return 1;
    }
    if (cmd === 'check') miss(x.page && x.page.status === 'publish' && noDate(dataOf(x.page)) === noDate(x.data) && same(ids(dataOf(x.page)), ids(x.data)) && seo(x.page, x.g) && closed(x.page), 'not published with the snippet text');
  }
  for (const x of posts) {
    console.log(`/${x.slug}/: ${x.post ? `post ${x.post.id}, ${x.post.status}` : 'not on the site yet'}`);
    const input = { title: x.a.title, excerpt: x.a.excerpt, content: x.a.content, category: x.a.category, featured_media_id: x.a.image };
    if (cmd === 'preview' && isLive(x)) {
      const a = { ...x.a, title: `${x.a.title} (preview ${ticket})` };
      const olds = (await postCopies(ticket)).filter((p) => p.title.raw === a.title);
      const keep = olds.find((p) => asWritten(p, a, 'draft'));
      for (const old of olds) if (old !== keep) await wp('DELETE', `/wp/v2/posts/${old.id}?force=true`);
      const id = keep ? keep.id : (await blogCall('ph-blog-create-post', { ...input, title: a.title, slug: `${x.slug}-preview`, status: 'draft' })).id;
      if (!keep && (await readPost(id)).author !== AUTHOR) await wp('POST', `/wp/v2/posts/${id}`, { author: AUTHOR });
      const ok = asWritten(await readPost(id), a, 'draft');
      said('post', 'Blog article: ' + x.a.title, id, x.post.id, ok);
      if (!ok) rc = 1;
    } else if (cmd === 'preview' || cmd === 'apply') {
      const status = cmd === 'apply' ? 'publish' : 'draft';
      let id = x.post && x.post.id;
      if (!id) id = (await blogCall('ph-blog-create-post', { ...input, slug: x.slug, status: 'draft' })).id;
      else if (!asWritten(x.post, x.a, status)) await blogCall('ph-blog-update-post', { post_id: id, ...input, status });
      if ((await readPost(id)).author !== AUTHOR) await wp('POST', `/wp/v2/posts/${id}`, { author: AUTHOR });
      const back = await readPost(id);
      const ok = asWritten(back, x.a, status) && back.slug === x.slug;
      if (cmd === 'preview') said('post', 'Blog article: ' + x.a.title, id, undefined, ok);
      else console.log(`  => post ${id} ${back.status}, ${ok ? 'as written' : 'NOT as written: stopped'}`);
      if (!ok) rc = 1;
      if (!ok && cmd === 'apply') return 1;
    }
    if (cmd === 'check') miss(x.post && asWritten(x.post, x.a, 'publish'), 'not published with the text of posts/' + x.slug + '.md');
  }
  for (const x of edits) {
    const has = same(dataOf(x.page), x.data);
    console.log(`${x.id} ${x.slug}: ${has ? 'already there' : 'changes: its sections, its line of links or its corrected sentences'}`);
    if (cmd === 'check') miss(has, 'a section, the line of links or a corrected sentence');
    if (cmd === 'preview') {
      await copyPage(x.page, x.data, x.id);
    }
    if (cmd === 'apply' && !has) {
      await wp('POST', `/wp/v2/pages/${x.id}`, { meta: { _elementor_data: JSON.stringify(x.data) } });
      const back = await readPage(x.id);
      const ok = back.status === x.page.status && same(dataOf(back), x.data);
      console.log(`  => ${ok ? 'applied' : 'DIFFERS after save'}`);
      if (!ok) return 1;
    }
  }
  if (cmd === 'apply') for (const [kind, list] of [['pages', await previewCopies(TICKET)], ['posts', await postCopies(TICKET)]]) for (const p of list) {
    await wp('DELETE', `/wp/v2/${kind}/${p.id}`);
    console.log(`  trashed preview draft ${p.id} "${p.title.raw}"`);
  }
  return rc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('queue-pages: ' + e.message);
      process.exit(1);
    }
  );
}
