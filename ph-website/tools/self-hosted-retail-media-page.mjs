// node ph-website/tools/self-hosted-retail-media-page.mjs : the Elementor side of /self-hosted-retail-media-platform/ (27 Dec 2026, ticket
// mn2m9o5Txj04fyRlISVq; ph-website/README.md -> "Self-hosted vs SaaS retail media platform").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com. All text
// comes from snippet 10063 self-hosted-retail-media.php (tools/self-hosted-retail-media-content.php); the tool holds none.
//   1. The page (28 Dec 2026, ticket 7kzYvq6RYUMZYV8sn1Cg: the designed top). A hero in the form of the White Label page's: H1, one intro
//      paragraph and Try Free with AWS on the left, the picture on the right. Straight under it the direct answer in a tinted band. Then
//      the two objections as split sections (tools/answer-layouts.mjs), each with its table inside. Then, in one container on the button and
//      FAQ styles of /broadsign-alternative/ (page 10927), the other sections, the questions, the links and Try Free with AWS; Last updated
//      in its own container at the end. The tables use the White Label comparison table's own classes (.ph-ind-compare, enhance.css).
//   2. White Label, the home page and Retail Media gain one line that links to it (#ph-shrm-more). Everything else on those pages is left byte
//      for byte as it is, and `apply` edits the page as it stands on the day, so another ticket's change is kept. Never copy a preview draft
//      over a live page.
//
//   plan                              what would change (reads only)
//   preview --ticket <id>             the page as a draft, and a draft copy of each edited page titled "... (preview <id>)". A draft that
//        already reads back as built is kept, with its id; one that does not is made again
//   questions                         the Answer Engine writes (upsert_site_question), as JSON
//   apply --snapshots <dir> [--date "<j F Y>"]   DEPLOY ONLY: publishes the draft (it keeps its id, which the Answer Engine holds), then edits
//        the three pages, then trashes this ticket's preview copies. Everything is built and checked first: one problem anywhere and nothing is
//        written; a page that does not save as built stops the run
//   check                             exit 0 when the live site carries all of it
//   --layout-only (plan, preview, apply)   the page alone, once it is live: the three pages that link to it are not read or written, and a
//        run that would change a word of the page is refused. `preview` then makes a draft copy titled "... (preview <id>)"
// The pure builders are exported for tests/self-hosted-retail-media-page.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { esc, visibleText, longDate } from './onq-comparison-pages.mjs';
import { SECTION_TITLE } from './faq-entries.mjs';
import { faqPreviewHtml, withEnd } from './alternatives-pages.mjs';
import { splitBand } from './answer-layouts.mjs';
import { wp, readPage, dataOf, elementorMeta, copyMeta, findPage, faqSectionId, previewCopies } from './signage-angle-pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const TICKET = '7kzYvq6RYUMZYV8sn1Cg'; // whose preview copies `apply` trashes
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
/** The pages that gain the line: last in container `box`, or straight after element `after`. `id`: the line's element id. */
export const EDITED = {
  'white-label': { page: 3266, slug: 'white-label-retail-media-platform', box: 'b401607', after: '5dc281d5', id: '5e1fa03' },
  home: { page: 2389, slug: 'home', box: 'c0ec7ed', id: '5e1fa01' },
  'retail-media': { page: 9971, slug: 'retail-media', box: 'f2724bb', id: '5e1fa02' },
};
export const QUESTIONS = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'self-hosted-retail-media-questions.json'), 'utf8')).questions;

const UPLOADS = SITE + '/wp-content/uploads/';
/** The first two sections as split sections, in page order. Media Library pictures: 10090 and 10093. Neither shows an advertiser login (H1.11). */
export const SPLITS = [
  { id: 'ph-shrm-engineers', flip: true, img: [UPLOADS + '2026/11/ph-blog-hero-5424.jpg', 'Hands on a laptop keyboard, with charts on the screen', 1680, 944] },
  { id: 'ph-shrm-advertisers', paper: true, img: [UPLOADS + '2026/11/ph-blog-hero-own-or-outsource-in-store-media.jpg', 'Large digital advertising screens in a shopping centre walkway, with shoppers passing', 1680, 944] },
];
/** The page's one content width, that of the split sections, in px. */
const WIDTH = 1160;

/** The page's text, from the snippet. */
export function content() {
  return JSON.parse(execFileSync('php', [path.join(here, 'self-hosted-retail-media-content.php')], { encoding: 'utf8' }));
}

const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const html = (e) => (e.settings || {}).html || '';
const link = ([label, href], color = '#0F7A9A') => `<a href="${href}" style="color:${color};text-decoration:underline;text-transform:none">${esc(label)}</a>`;
const px = (size) => ({ unit: 'px', size, sizes: [] });
const H2 = {
  typography_typography: 'custom',
  typography_font_size: px(32),
  typography_font_size_mobile: px(26),
  typography_font_weight: '600',
  typography_text_transform: 'none',
  typography_line_height: { unit: 'em', size: 1.2, sizes: [] },
};

/** A section's table, in the White Label comparison table's markup (ind_compare_html()), with no text under it. `us`: our column, tinted. */
export function tableHtml(t, us = 0) {
  const own = (i) => (us && i === us ? ' class="ph-ind-compare-us"' : '');
  const rows = t.rows.map((r) => `<tr><th scope="row">${esc(r[0])}</th>${r.slice(1).map((c, i) => `<td${own(i + 1)}>${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<div class="ph-ind-compare ph-shrm-t"><div class="ph-ind-compare-scroll" role="region" aria-label="${esc(t.label)}" tabindex="0"><table class="ph-ind-compare-t"><thead><tr>${t.cols.map((c, i) => `<th scope="col"${own(i)}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

/**
 * The page's Elementor data on the template page's data (container settings, button and FAQ styles). faq: {sectionId} embeds the FAQ
 * section template, hidden until the page has a published question; {preview: true} shows the proposed questions as text. Returns
 * {data, problems}.
 */
export function buildPage(templateData, c, cta, { updated, faq }) {
  const box = templateData && templateData[0];
  const find = (id) => ((box && box.elements) || []).find((e) => e.id === id);
  const table = find('104161a');
  const button = find('03b36a2');
  const problems = [];
  if (!box || box.elType !== 'container') problems.push('template: no top container on page ' + TEMPLATE_PAGE);
  if (!table || !html(table).includes('</style>')) problems.push('template: no table widget 104161a with its <style>');
  if (!button || button.widgetType !== 'button') problems.push('template: no button widget 03b36a2');
  if (!faq || (!faq.preview && !faq.sectionId)) problems.push(`no "${SECTION_TITLE}" template to embed`);
  if (problems.length) return { data: null, problems };
  let n = 0;
  const id = () => '5e1f' + (++n).toString(16).padStart(3, '0');
  const root = id();
  const w = (widgetType, settings) => ({ id: id(), elType: 'widget', widgetType, settings, elements: [] });
  const h = (title) => w('heading', { title, header_size: 'h2', ...clone(H2) });
  const p = (s) => `<p>${esc(s)}</p>`;
  const tryFree = () => w('button', { ...clone(button.settings), text: cta[0], link: { ...button.settings.link, url: cta[1] } });
  const pad = (top, bottom, side) => ({ unit: 'px', top, right: side, bottom, left: side, isLinked: false });
  const side = { content_width: 'boxed', boxed_width: px(WIDTH) };
  const inside = (settings, elements) => ({ id: id(), elType: 'container', settings: { content_width: 'full', padding: pad('0', '0', '0'), ...settings }, elements, isInner: true });

  const hero = {
    id: id(), elType: 'container', isInner: false,
    settings: {
      ...side, flex_direction: 'row', flex_direction_tablet: 'column', flex_align_items: 'center', flex_align_items_tablet: 'stretch',
      flex_gap: { unit: 'px', size: 56, column: '56', row: '56', isLinked: true }, flex_gap_tablet: { unit: 'px', size: 32, column: '32', row: '32', isLinked: true },
      padding: pad('80', '80', '40'), padding_mobile: pad('40', '40', '20'),
      background_overlay_background: 'classic', background_overlay_image: { url: UPLOADS + '2025/02/wave.png', id: 5705, size: '', alt: '', source: 'library' }, // the White Label hero's
      background_overlay_position: 'bottom center', background_overlay_repeat: 'no-repeat', background_overlay_size: 'cover', background_overlay_opacity: { unit: 'px', size: 0.05, sizes: [] },
    },
    elements: [
      inside({ width: { unit: '%', size: 50 }, width_tablet: { unit: '%', size: 100 }, flex_direction: 'column', flex_gap: { unit: 'px', size: 24, column: '24', row: '24', isLinked: true } }, [
        w('heading', { title: c.h1, header_size: 'h1', ...clone(H2), typography_font_size: px(48), typography_font_size_tablet: px(46), typography_font_size_mobile: px(36), typography_font_weight: '700', typography_line_height: { unit: 'em', size: 1.1, sizes: [] } }),
        w('text-editor', { editor: p(c.intro) }),
        tryFree(),
      ]),
      inside({ width: { unit: '%', size: 50 }, width_tablet: { unit: '%', size: 100 } }, [
        w('image', {
          image: { ...c.image, source: 'library' }, image_size: 'large', align: 'left',
          width: { unit: '%', size: 100, sizes: [] }, height: px(400), height_mobile: px(220), 'object-fit': 'cover', 'object-position': 'center center',
          image_border_radius: { unit: 'px', top: '25', right: '25', bottom: '25', left: '25', isLinked: true },
        }),
      ]),
    ],
  };
  // The direct answer: its h2 (Requirements H2.8, and the twin's heading) drawn as the eyebrow of the split sections.
  const answer = {
    id: id(), elType: 'container', isInner: false,
    settings: { ...side, flex_direction: 'column', flex_gap: { unit: 'px', size: 14, column: '14', row: '14', isLinked: true }, padding: pad('56', '56', '40'), padding_mobile: pad('40', '40', '20'), background_background: 'classic', background_color: '#E3F4F9' },
    elements: [
      w('heading', { title: c.answer_h, header_size: 'h2', ...clone(H2), title_color: '#0F7A9A', typography_font_size: px(13), typography_font_size_mobile: px(13), typography_line_height: { unit: 'em', size: 1.3, sizes: [] }, typography_letter_spacing: { unit: 'em', size: 0.14, sizes: [] } }),
      w('text-editor', { editor: p(c.answer), _element_id: 'ph-shrm-answer', text_color: '#1C2540', typography_typography: 'custom', typography_font_size: px(22), typography_font_size_mobile: px(18), typography_line_height: { unit: 'em', size: 1.5, sizes: [] } }),
    ],
  };
  // The page's own styles go with its first table: the template's (links, date, FAQ), then what this page adds.
  const own = (e) => `.elementor-element-${e} .elementor-heading-title{text-transform:none!important}`;
  const css =
    html(table).slice(0, html(table).indexOf('</style>')) +
    own(hero.id) + own(root) + `.elementor-element-${answer.id} .elementor-heading-title{text-transform:uppercase!important}` +
    '#ph-shrm-answer{max-width:960px}.ph-ind-compare.ph-shrm-t{max-width:none;padding:0;color:#333}.ph-shrm-t .ph-ind-compare-scroll{background:#fff}.ph-shrm-t.ph-shrm-t .ph-ind-compare-t{margin:0}' + // the White Label table, without that page's own margins
    `.elementor-element-${root} .ph-shrm-t{margin-bottom:12px}` +
    '.ph-faq-section:not(:has(details)){display:none}</style>'; // no published question yet: no empty "Questions" heading
  const answerHtml = (s) => (s.p || []).map((i) => p(i[0])).join('') + (s.ul ? `<ul>${s.ul.map((i) => `<li>${esc(i[0])}</li>`).join('')}</ul>` : '');
  const splits = SPLITS.map((x, i) => {
    const s = c.sections[i];
    return splitBand(id(), { ...x, heading: s.h2, html: answerHtml(s), below: (i ? '' : css) + tableHtml(s.table), tone: 'blue', width: WIDTH });
  });
  const els = [];
  for (const s of c.sections.slice(SPLITS.length)) {
    els.push(h(s.h2));
    const text = answerHtml(s);
    if (text) els.push(w('text-editor', { editor: text }));
    if (s.table) els.push(w('html', { html: tableHtml(s.table, 1) }));
  }
  if (faq.preview) els.push(h('Questions'), w('html', { html: faqPreviewHtml(QUESTIONS) }));
  else els.push(w('template', { template_id: String(faq.sectionId), _element_cache: 'no' }));
  const links = (label, l) => `<p class="ph-cmp-also">${label}: ${l.map((x) => link(x)).join(', ')}</p>`;
  els.push(w('html', { html: links('Help Centre', c.help) + links('Read more', c.more) }));
  els.push(tryFree());
  const main = { id: root, elType: 'container', settings: { ...clone(box.settings), ...side, padding: pad('80', '20', '40'), padding_mobile: pad('56', '20', '20') }, elements: els, isInner: false };
  return { data: [hero, answer, ...splits, main, withEnd(main, `<p class="ph-cmp-updated">Last updated ${esc(updated)}</p>`, id(), id())], problems };
}

/** The line as an element, in the form of the text beside it: `beside` is that element (White Label's paragraph gives its own styles). */
export function lineElement(key, parts, cssId, beside) {
  const id = EDITED[key].id;
  if (key === 'home') {
    const editor = `<p>${parts.map((x) => (Array.isArray(x) ? link(x, '#169BC2') : esc(x))).join('')}</p>`;
    return { id, elType: 'widget', widgetType: 'text-editor', settings: { editor, align: 'center', _element_id: cssId }, elements: [], isInner: false };
  }
  const css = '& a { font-family: inherit; font-size: inherit; font-weight: inherit; line-height: inherit; color: inherit; text-transform: none !important; text-decoration: underline; }';
  const cls = `e-${id}-lk`;
  const own = key === 'white-label' ? Object.values((beside && beside.styles) || {})[0] : null;
  const props = own ? clone((own.variants.find((v) => v.meta.breakpoint === 'desktop' && !v.meta.state) || { props: {} }).props) : {};
  return {
    id,
    elType: 'widget',
    settings: {
      classes: { $$type: 'classes', value: key === 'retail-media' ? ['g-434e645', cls] : [cls] }, // Retail Media: the global class of the paragraph above it
      paragraph: { $$type: 'escaped-html', value: parts.map((x) => (Array.isArray(x) ? `<a href="${x[1]}">${esc(x[0])}</a>` : esc(x))).join('') },
      _cssid: { $$type: 'string', value: cssId },
    },
    elements: [],
    widgetType: 'e-paragraph',
    editor_settings: { title: 'Self-hosted vs SaaS link (self-hosted-retail-media.php)' },
    version: '0.0',
    styles: { [cls]: { id: cls, label: 'local', type: 'class', variants: [{ meta: { breakpoint: 'desktop', state: null }, props, custom_css: { raw: Buffer.from(css).toString('base64') } }] } },
  };
}

const findIn = (els, id) => {
  for (const e of els || []) {
    const hit = e.id === id ? e : findIn(e.elements, id);
    if (hit) return hit;
  }
  return null;
};

/** An edited page with its line. Idempotent; nothing else changes. */
export function editPage(input, key, c) {
  const at = EDITED[key];
  const out = clone(input);
  const box = findIn(out, at.box);
  if (!box) return { data: null, problems: [`container ${at.box} is not on the page: look at it first`] };
  const beside = at.after ? box.elements.find((e) => e.id === at.after) : null;
  if (at.after && !beside) return { data: null, problems: [`element ${at.after} is not in container ${at.box}: look at the page first`] };
  const line = lineElement(key, c.lines[key], c.line_id, beside);
  const had = box.elements.findIndex((e) => e.id === line.id);
  if (had >= 0) box.elements[had] = line; // where it stands, if someone moved it
  else box.elements.splice(beside ? box.elements.indexOf(beside) + 1 : box.elements.length, 0, line);
  return { data: out, problems: [] };
}

/** The Answer Engine writes: upsert_site_question. pageId: the draft's or page's id. */
export function bankWrites(pageId) {
  return QUESTIONS.map(({ id, ownerPageId, source, ...q }) => ({ tool: 'upsert_site_question', args: { ...q, ...(id ? { id } : { source }), ownerPageId: pageId || ownerPageId || null } }));
}

/* ------------------------------------------------------------------ the commands */

const USAGE = 'usage: self-hosted-retail-media-page.mjs plan [--layout-only] | preview --ticket <id> [--layout-only] | questions | apply --snapshots <dir> [--date "<j F Y>"] [--layout-only] | check';

/** Exported for the test, which runs it against a stand-in for fetch. */
export async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'questions', 'apply', 'check'].includes(cmd)) {
    console.error(USAGE);
    return 2;
  }
  const c = content();
  const { slug } = c.page;
  if (cmd === 'questions') {
    const page = await findPage(slug);
    console.log(JSON.stringify(bankWrites((page || {}).id), null, 1));
    return page ? 0 : 1;
  }
  const layoutOnly = argv.includes('--layout-only');
  const dir = arg('--snapshots');
  const ticket = arg('--ticket');
  if (cmd === 'preview' && !ticket) throw new Error('preview needs --ticket <id>');
  if (cmd === 'apply' && !dir) throw new Error('apply needs --snapshots <dir>');

  // Everything is worked out before the first write, so a page that is not as expected stops the run with the site unchanged.
  const template = await readPage(TEMPLATE_PAGE);
  const faq = cmd === 'preview' && !layoutOnly ? { preview: true } : { sectionId: await faqSectionId() };
  const page = await findPage(slug);
  const built = buildPage(dataOf(template), c.page, c.cta, { updated: arg('--date') || longDate(), faq });
  const problems = built.problems.map((p) => `${slug}: ${p}`);
  const noDate = (d) => visibleText(d).replace(/Last updated \d{1,2} \w+ \d{4}/, '').replace(/\s+/g, ' ').trim();
  if (layoutOnly && built.data) {
    if (!page || page.status !== 'publish') problems.push(`/${slug}/ is not live: --layout-only changes a live page`);
    else if (noDate(dataOf(page)) !== noDate(built.data)) problems.push(`${slug}: the new layout would change words of the live page`);
  }
  const edits = [];
  for (const [key, at] of Object.entries(layoutOnly ? {} : EDITED)) {
    const live = await readPage(at.page);
    const e = editPage(dataOf(live), key, c);
    edits.push({ key, at, live, ...e });
    problems.push(...e.problems.map((p) => `${at.slug}: ${p}`));
    if (live.status !== 'publish') problems.push(`${at.slug}: page ${at.page} is ${live.status}, not published`);
  }
  if (cmd === 'apply' && (!page || !['draft', 'publish'].includes(page.status))) problems.push(`no draft /${slug}/ to publish`);
  if (problems.length) {
    for (const p of problems) console.log('  ! ' + p);
    console.log('nothing was written');
    return 1;
  }
  if (cmd === 'preview' && !layoutOnly && page && page.status !== 'draft') throw new Error(`/${slug}/ is ${page.status} (page ${page.id}); a build never changes a live page`);

  const body = (status) => ({ title: c.page.h1, slug, status, template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: { ...elementorMeta(template, built.data), _seopress_titles_title: c.page.title, _seopress_titles_desc: c.page.meta } });
  const closed = (p) => p.comment_status === 'closed' && p.ping_status === 'closed';
  const seo = (p) => p.meta._seopress_titles_title === c.page.title && p.meta._seopress_titles_desc === c.page.meta;
  const asBuilt = (p, status) => p.status === status && same(dataOf(p), built.data) && seo(p) && closed(p);
  const said = (label, id, sourceId, ok) => console.log(`  PREVIEW ${JSON.stringify({ label, id, sourceId, url: `${SITE}/?page_id=${id}&preview=true`, ok })}`);
  let rc = 0;

  if (cmd === 'apply') {
    fs.mkdirSync(dir, { recursive: true });
    for (const p of [page, ...edits.map((e) => e.live)]) {
      const f = `${dir}/page-${p.id}.json`;
      if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify({ id: p.id, status: p.status, title: p.title.raw, modified_gmt: p.modified_gmt, _elementor_data: p.meta._elementor_data }));
    }
  }
  console.log(`/${slug}/: ${page ? `page ${page.id}, status ${page.status}` : 'not on the site yet'}`);
  if (cmd === 'preview' && layoutOnly) {
    // A copy beside the live page, which is only read. An outdated copy is made again (Elementor's element cache, as below).
    const title = `${c.page.h1} (preview ${ticket})`;
    const good = (x) => x.status === 'draft' && same(dataOf(x), built.data) && closed(x);
    const olds = (await previewCopies(ticket)).filter((x) => x.title.raw === title);
    const keep = olds.find(good);
    for (const old of olds) if (old !== keep) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
    const { slug: _, ...draft } = body('draft');
    const id = keep ? keep.id : (await wp('POST', '/wp/v2/pages', { ...draft, title })).id;
    const ok = good(await readPage(id));
    said('Page: ' + c.page.h1, id, page.id, ok);
    if (!ok) rc = 1;
  } else if (cmd === 'preview') {
    let id = page && asBuilt(page, 'draft') ? page.id : 0;
    if (!id) {
      // A REST write does not clear Elementor's element cache, so an outdated draft is deleted and made again rather than updated.
      if (page) await wp('DELETE', `/wp/v2/pages/${page.id}?force=true`);
      id = (await wp('POST', '/wp/v2/pages', body('draft'))).id;
    }
    const ok = asBuilt(await readPage(id), 'draft');
    said('New page: ' + c.page.h1, id, undefined, ok);
    if (QUESTIONS.some((q) => q.ownerPageId !== id)) console.log(`  ! set ownerPageId ${id} on this page's Answer Engine questions and in data/self-hosted-retail-media-questions.json`);
    if (!ok) rc = 1;
  }
  if (cmd === 'apply') {
    await wp('POST', `/wp/v2/pages/${page.id}`, body('publish'));
    const back = await readPage(page.id);
    const ok = asBuilt(back, 'publish') && back.slug === slug;
    console.log(`  => page ${back.id} ${back.status}, ${ok ? 'as built' : 'NOT as built: stopped, before the pages that link to it'}`);
    if (!ok) return 1;
  }
  if (cmd === 'check') {
    const ids = (d) => d.map((b) => b.elements.map((e) => e.id));
    const ok = page && page.status === 'publish' && noDate(dataOf(page)) === noDate(built.data) && same(ids(dataOf(page)), ids(built.data)) && seo(page) && closed(page);
    console.log(`  ${ok ? 'OK' : 'MISSING: not published with the snippet text'}`);
    if (!ok) rc = 1;
  }
  for (const { at, live, data } of edits) {
    const has = same(dataOf(live), data);
    console.log(`${at.page} ${at.slug}: ${has ? 'already there' : 'gains the line #' + c.line_id}`);
    if (cmd === 'check' && !has) {
      console.log('  MISSING');
      rc = 1;
    }
    if (cmd === 'preview') {
      const title = `${live.title.raw} (preview ${ticket})`;
      const olds = (await previewCopies(ticket)).filter((p) => p.title.raw === title);
      const keep = olds.find((p) => same(dataOf(p), data) && closed(p));
      for (const old of olds) if (old !== keep) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
      const id = keep ? keep.id : (await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: live.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(live, data) })).id;
      const back = await readPage(id);
      const ok = back.status === 'draft' && same(dataOf(back), data) && closed(back);
      said('Page: ' + live.title.raw, id, at.page, ok);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply' && !has) {
      await wp('POST', `/wp/v2/pages/${at.page}`, { meta: { _elementor_data: JSON.stringify(data) } });
      const back = await readPage(at.page);
      const ok = back.status === live.status && same(dataOf(back), data);
      console.log(`  => ${ok ? 'applied' : 'DIFFERS after save'}`);
      if (!ok) return 1;
    }
  }
  if (cmd === 'apply') {
    for (const p of await previewCopies(TICKET)) {
      await wp('DELETE', `/wp/v2/pages/${p.id}`);
      console.log(`  trashed preview draft ${p.id} "${p.title.raw}"`);
    }
  }
  return rc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('self-hosted-retail-media-page: ' + e.message);
      process.exit(1);
    }
  );
}
