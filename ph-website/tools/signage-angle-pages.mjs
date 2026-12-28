// node ph-website/tools/signage-angle-pages.mjs : the Elementor side of the digital signage angle pages (24 Dec 2026, ticket
// 3Ik60BYnBoph6BMBAjpJ; ph-website/README.md -> "Digital signage angle pages: loyalty and POS data, self-hosted, and ad sales").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com. All text
// comes from snippet 10063 signage-angles.php (tools/signage-angle-content.php); the tool holds none.
//   1. Two new pages on the container, button, table and FAQ styles of /broadsign-alternative/ (page 10927), in the site's one hero pattern:
//      H1, the direct answer, Try Free with AWS, a picture of a screen with content, "What to check", a table, the sections, the questions,
//      the links, Try Free with AWS, and Last updated in its own container at the end.
//   2. /industries/retail-media/ gains the band #ph-rm-signage straight before "Connected across app, web and store".
//   3. The home page, Grocery, Fuel & Convenience and Retail Media gain one line of links (#ph-siga-more).
// Everything else on those pages is left byte for byte as it is, so another ticket's change is kept. The /digital-signage/ part of the ticket
// is signage-answers.php's, applied by tools/signage-answers-pages.mjs AFTER this tool.
//
//   plan                              what would change (reads only)
//   preview --ticket <id> [--only <slug>]   the two pages as drafts, and a draft copy of each edited page titled "... (preview <id>)". A draft
//        that already reads back as built is kept, with its id; one that does not is made again
//   questions                         the Answer Engine writes (upsert_site_question), as JSON
//   apply --snapshots <dir> [--date "<j F Y>"]   DEPLOY ONLY: publishes the two drafts (they keep their ids, which the Answer Engine holds), then
//        edits the four pages, then trashes this ticket's preview copies. Everything is built and checked first: one problem anywhere and
//        nothing is written; a page that does not save as built stops the run
//   check                             exit 0 when the live site carries all of it
// The pure builders are exported for tests/signage-angle-pages.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { esc, visibleText, longDate } from './onq-comparison-pages.mjs';
import { SECTION_TITLE } from './faq-entries.mjs';
import { faqPreviewHtml, withEnd } from './alternatives-pages.mjs';
import { tableHtml } from './signage-answers-pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const TICKET = '3Ik60BYnBoph6BMBAjpJ';
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
/** The pages that gain something: the line goes last in container `box`, after element `after`; the band only on Retail Media. */
export const EDITED = {
  home: { id: 2389, slug: 'home', box: 'c0ec7ed' },
  grocery: { id: 9986, slug: 'grocery', box: '72b71fd', after: '34af340' },
  convenience: { id: 9845, slug: 'convenience', box: '6e63797', after: 'bbfc340' },
  'retail-media': { id: 9971, slug: 'retail-media', box: 'f2724bb', after: 'e490e8a', band: true },
};
export const LINE_IDS = { home: '3a60a01', industry: '3a60a02' };
export const BAND_ELEMENT = '3a60b01';
export const QUESTIONS = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'signage-angle-questions.json'), 'utf8')).questions;

/** The pages' text, from the snippet. */
export function content() {
  return JSON.parse(execFileSync('php', [path.join(here, 'signage-angle-content.php')], { encoding: 'utf8' }));
}

const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const html = (e) => (e.settings || {}).html || '';
const link = ([label, href], color = '#0F7A9A') => `<a href="${href}" style="color:${color};text-decoration:underline;text-transform:none">${esc(label)}</a>`;
const updatedHtml = (date) => `<p class="ph-cmp-updated">Last updated ${esc(date)}</p>`;
const px = (size) => ({ unit: 'px', size, sizes: [] });
const H2 = {
  typography_typography: 'custom',
  typography_font_size: px(32),
  typography_font_size_mobile: px(26),
  typography_font_weight: '600',
  typography_text_transform: 'none',
  typography_line_height: { unit: 'em', size: 1.2, sizes: [] },
};

/** The questions a page owns, in order. */
export const questionsOf = (p) => QUESTIONS.filter((q) => q.ownerPath === p).sort((a, b) => a.order - b.order);

/** A page's table, in the comparison pages' markup, with no text under it. */
export function pageTableHtml(t) {
  const rows = t.rows.map((r) => `<tr><th scope="row">${esc(r[0])}</th>${r.slice(1).map((c, i) => `<td data-label="${esc(t.cols[i + 1])}">${esc(c)}</td>`).join('')}</tr>`).join('');
  return `<div class="ph-cmp-scroll" role="region" aria-label="${esc(t.h2)}" tabindex="0"><table class="ph-cmp-t"><thead><tr>${t.cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/**
 * One page's Elementor data on the template page's data (container settings, button, table and FAQ styles). index: 0 or 1, for its fixed
 * element ids. faq: {sectionId} embeds the FAQ section template, hidden until the page has a published question; {preview: true} shows the
 * proposed questions as text. Returns {data, problems}.
 */
export function buildPage(templateData, c, cta, index, { updated, faq }) {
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
  const id = () => `3a6${index + 1}` + (++n).toString(16).padStart(3, '0');
  const root = id();
  const w = (widgetType, settings) => ({ id: id(), elType: 'widget', widgetType, settings, elements: [] });
  const h = (title) => w('heading', { title, header_size: 'h2', ...clone(H2) });
  const p = (s) => `<p>${esc(s)}</p>`;
  const list = (tag, items) => `<${tag}>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}>`;
  const button2 = () => w('button', { ...clone(button.settings), text: cta[0], link: { ...button.settings.link, url: cta[1] } });
  const css =
    html(table).slice(0, html(table).indexOf('</style>')) +
    `.elementor-element-${root} .elementor-heading-title{text-transform:none!important}` +
    '.ph-faq-section:not(:has(details)){display:none}</style>'; // no published question yet: no empty "Questions" heading
  const els = [w('heading', { title: c.h1, header_size: 'h1' }), w('text-editor', { editor: p(c.answer) }), button2()];
  els.push(
    w('image', {
      image: { ...c.image, source: 'library' },
      image_size: 'large',
      align: 'left',
      width: { unit: '%', size: 100, sizes: [] },
      height: px(420),
      height_mobile: px(220),
      'object-fit': 'cover',
      'object-position': 'top center',
      image_border_radius: { unit: 'px', top: '8', right: '8', bottom: '8', left: '8', isLinked: true },
    }),
  );
  els.push(h('What to check'), w('text-editor', { editor: list('ul', c.check) }));
  els.push(h(c.table.h2), w('html', { html: css + pageTableHtml(c.table) }));
  for (const s of c.sections) {
    const items = s.items.map((i) => i[0]);
    els.push(h(s.h2), w('text-editor', { editor: s.list === 'p' ? items.map(p).join('') : list(s.list, items) }));
  }
  if (faq.preview) els.push(h('Questions'), w('html', { html: faqPreviewHtml(questionsOf(c.path)) }));
  else els.push(w('template', { template_id: String(faq.sectionId), _element_cache: 'no' }));
  const links = (label, l) => `<p class="ph-cmp-also">${label}: ${l.map((x) => link(x)).join(', ')}</p>`;
  els.push(w('html', { html: links('Help Centre', c.help) + links('Read more', c.more) }));
  els.push(button2());
  const main = { id: root, elType: 'container', settings: clone(box.settings), elements: els, isInner: false };
  return { data: [main, withEnd(main, updatedHtml(updated), id(), id())], problems };
}

/** The band on /industries/retail-media/: one top-level container, in the look of the /digital-signage/ answer sections. */
export function bandElement(b) {
  const w = (id, widgetType, settings) => ({ id, elType: 'widget', widgetType, isInner: false, settings, elements: [] });
  const links = (label, l, top) => `<p style="margin:${top}px 0 0">${label}: ${l.map((x) => link(x)).join(', ')}</p>`;
  return {
    id: BAND_ELEMENT,
    elType: 'container',
    isInner: false,
    settings: {
      content_width: 'boxed',
      flex_direction: 'column',
      flex_gap: { unit: 'px', size: 16, column: '16', row: '16', isLinked: true },
      padding: { unit: 'px', top: '40', right: '24', bottom: '40', left: '24', isLinked: false },
      padding_mobile: { unit: 'px', top: '24', right: '16', bottom: '24', left: '16', isLinked: false },
      _element_id: b.id,
      _title: 'Answer: digital signage software that sells advertising (signage-angles.php)',
    },
    elements: [
      w('3a60b03', 'heading', { title: esc(b.question), header_size: 'h2', align: 'left', ...clone(H2) }),
      w('3a60b04', 'text-editor', { editor: `<p>${esc(b.answer)}</p><p><strong>What to check</strong></p><ul>${b.check.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` }),
      // scroll-margin: the links to #ph-rm-signage land below the sticky header.
      w('3a60b05', 'html', { html: `<style>#${b.id}{scroll-margin-top:110px}</style>${tableHtml({ question: b.question, cols: b.cols, rows: b.rows })}<div class="ph-ds-more">${links('Help Centre', b.help, 16)}${links('Read more', b.more, 12)}</div>` }),
    ],
  };
}

/** The line of links as an element: a text widget on the home page, the connected section's own paragraph element on an industry page. */
export function lineElement(key, parts, cssId) {
  if (key === 'home') {
    const editor = `<p>${parts.map((x) => (Array.isArray(x) ? link(x, '#169BC2') : esc(x))).join('')}</p>`;
    return { id: LINE_IDS.home, elType: 'widget', widgetType: 'text-editor', settings: { editor, align: 'center', _element_id: cssId }, elements: [], isInner: false };
  }
  const id = LINE_IDS.industry;
  const css = '& a { font-family: inherit; font-size: inherit; font-weight: inherit; line-height: inherit; color: inherit; text-transform: none !important; text-decoration: underline; }';
  return {
    id,
    elType: 'widget',
    settings: {
      classes: { $$type: 'classes', value: ['g-434e645', `e-${id}-lk`] }, // the global class of the paragraph above it
      paragraph: { $$type: 'escaped-html', value: parts.map((x) => (Array.isArray(x) ? `<a href="${x[1]}">${esc(x[0])}</a>` : esc(x))).join('') },
      _cssid: { $$type: 'string', value: cssId },
    },
    elements: [],
    widgetType: 'e-paragraph',
    editor_settings: { title: 'Digital signage links (signage-angles.php)' },
    version: '0.0',
    styles: { [`e-${id}-lk`]: { id: `e-${id}-lk`, label: 'local', type: 'class', variants: [{ meta: { breakpoint: 'desktop', state: null }, props: {}, custom_css: { raw: Buffer.from(css).toString('base64') } }] } },
  };
}

const findIn = (els, id) => {
  for (const e of els || []) {
    const hit = e.id === id ? e : findIn(e.elements, id);
    if (hit) return hit;
  }
  return null;
};

/** An edited page with its line (and, on Retail Media, the band before the connected section). Idempotent; nothing else changes. */
export function editPage(input, key, c) {
  const at = EDITED[key];
  const out = clone(input);
  const problems = [];
  const box = findIn(out, at.box);
  const line = lineElement(key, c.lines[key], c.line_id);
  if (!box) problems.push(`container ${at.box} is not on the page: look at it first`);
  else {
    const els = box.elements.filter((e) => e.id !== line.id);
    if (at.after && !els.some((e) => e.id === at.after)) problems.push(`element ${at.after} is not in container ${at.box}: look at the page first`);
    box.elements = els;
    els.splice(at.after ? els.findIndex((e) => e.id === at.after) + 1 : els.length, 0, line);
  }
  if (at.band && !problems.length) {
    const had = out.findIndex((e) => e.id === BAND_ELEMENT);
    if (had >= 0) out.splice(had, 1, bandElement(c.band)); // where it stands, if someone moved it
    else out.splice(out.findIndex((e) => findIn([e], at.box)), 0, bandElement(c.band));
  }
  return problems.length ? { data: null, problems } : { data: out, problems };
}

/** The Answer Engine writes: upsert_site_question, one owner page each. ids: path -> page id. */
export function bankWrites(ids) {
  return QUESTIONS.map(({ id, ownerPageId, ...q }) => ({ tool: 'upsert_site_question', args: { ...q, ...(id ? { id } : {}), ownerPageId: ids[q.ownerPath] || ownerPageId || null } }));
}

/* ------------------------------------------------------------------ WordPress REST (as ph-mcp) */

export async function wp(method, p, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + p, {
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
    if (!r.ok) throw new Error(`${method} ${p}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}
export const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
export const dataOf = (page) => JSON.parse(page.meta._elementor_data || '[]');

export function elementorMeta(page, data) {
  const meta = {};
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  return { ...meta, _elementor_data: JSON.stringify(data) };
}
/** A copy of a live page keeps its SEOPress fields too. */
export function copyMeta(page, data) {
  const seo = Object.entries(page.meta).filter(([k, v]) => k.startsWith('_seopress_') && typeof v === 'string' && v !== '');
  return { ...Object.fromEntries(seo), ...elementorMeta(page, data) };
}
export async function findPage(slug) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft,publish,future,pending,private&per_page=100&slug=${slug}`);
  return found.find((p) => p.slug === slug && !p.parent) || null;
}
export async function faqSectionId() {
  const found = await wp('GET', `/wp/v2/elementor_library?context=edit&status=publish&per_page=100&search=${encodeURIComponent(SECTION_TITLE)}`);
  const t = found.find((x) => x.title.raw === SECTION_TITLE);
  return t ? t.id : 0;
}
export async function previewCopies(ticket) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
  return found.filter((p) => p.status === 'draft' && p.title.raw.endsWith(`(preview ${ticket})`));
}

/* ------------------------------------------------------------------ the commands */

const USAGE = 'usage: signage-angle-pages.mjs plan | preview --ticket <id> [--only <slug>] | questions | apply --snapshots <dir> [--date "<j F Y>"] | check';

/** Exported for the test, which runs it against a stand-in for fetch. */
export async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'questions', 'apply', 'check'].includes(cmd)) {
    console.error(USAGE);
    return 2;
  }
  const c = content();
  const slugs = Object.keys(c.pages);
  if (cmd === 'questions') {
    const ids = {};
    for (const s of slugs) ids[`/${s}/`] = ((await findPage(s)) || {}).id;
    console.log(JSON.stringify(bankWrites(ids), null, 1));
    return slugs.every((s) => ids[`/${s}/`]) ? 0 : 1;
  }
  const dir = arg('--snapshots');
  const ticket = arg('--ticket');
  const only = cmd === 'preview' ? arg('--only') : '';
  if (cmd === 'preview' && !ticket) throw new Error('preview needs --ticket <id>');
  if (cmd === 'apply' && !dir) throw new Error('apply needs --snapshots <dir>');
  const updated = arg('--date') || longDate();

  // Everything is worked out before the first write, so a page that is not as expected stops the run with the site unchanged.
  const template = await readPage(TEMPLATE_PAGE);
  const faq = cmd === 'preview' ? { preview: true } : { sectionId: await faqSectionId() };
  const pages = [];
  for (const [i, slug] of slugs.entries()) {
    if (only && only !== slug) continue;
    pages.push({ slug, c: c.pages[slug], page: await findPage(slug), ...buildPage(dataOf(template), c.pages[slug], c.cta, i, { updated, faq }) });
  }
  const edits = [];
  for (const [key, { id, slug }] of Object.entries(EDITED)) {
    if (only && only !== slug) continue;
    const page = await readPage(id);
    edits.push({ key, slug, id, page, ...editPage(dataOf(page), key, c) });
  }
  let rc = 0;
  for (const x of [...pages, ...edits]) for (const p of x.problems) {
    console.log(`  ! ${x.slug}: ${p}`);
    rc = 1;
  }
  if (cmd === 'apply') for (const x of pages) if (!x.page || !['draft', 'publish'].includes(x.page.status)) {
    console.log(`  ! no draft /${x.slug}/ to publish`);
    rc = 1;
  }
  if (rc) {
    console.log('nothing was written');
    return rc;
  }
  if (cmd === 'preview') {
    const live = pages.find((x) => x.page && x.page.status !== 'draft');
    if (live) throw new Error(`/${live.slug}/ is ${live.page.status} (page ${live.page.id}); a build never changes a live page`);
  }

  const body = (x, status) => ({ title: x.c.h1, slug: x.slug, status, template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: { ...elementorMeta(template, x.data), _seopress_titles_title: x.c.title, _seopress_titles_desc: x.c.meta } });
  const closed = (p) => p.comment_status === 'closed' && p.ping_status === 'closed';
  const asBuilt = (back, x, status) => back.status === status && same(dataOf(back), x.data) && back.meta._seopress_titles_title === x.c.title && back.meta._seopress_titles_desc === x.c.meta && closed(back);
  const said = (label, id, sourceId, ok) => console.log(`  PREVIEW ${JSON.stringify({ label, id, sourceId, url: `${SITE}/?page_id=${id}&preview=true`, ok })}`);
  const noDate = (d) => visibleText(d).replace(/Last updated \d{1,2} \w+ \d{4}/, '');

  if (cmd === 'apply') {
    fs.mkdirSync(dir, { recursive: true });
    for (const { page } of [...pages, ...edits]) {
      const f = `${dir}/page-${page.id}.json`;
      if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify({ id: page.id, status: page.status, title: page.title.raw, modified_gmt: page.modified_gmt, _elementor_data: page.meta._elementor_data }));
    }
  }
  for (const x of pages) {
    console.log(`/${x.slug}/: ${x.page ? `page ${x.page.id}, status ${x.page.status}` : 'not on the site yet'}`);
    if (cmd === 'preview') {
      let id = x.page && asBuilt(x.page, x, 'draft') ? x.page.id : 0;
      if (!id) {
        // A REST write does not clear Elementor's element cache, so an outdated draft is deleted and made again rather than updated.
        if (x.page) await wp('DELETE', `/wp/v2/pages/${x.page.id}?force=true`);
        id = (await wp('POST', '/wp/v2/pages', body(x, 'draft'))).id;
      }
      const ok = asBuilt(await readPage(id), x, 'draft');
      said('New page: ' + x.c.h1, id, undefined, ok);
      const stale = questionsOf(x.c.path).filter((q) => q.id && q.ownerPageId !== id);
      if (stale.length) console.log(`  ! the Answer Engine still names page ${stale[0].ownerPageId}: set ownerPageId ${id} on ${stale.map((q) => q.id).join(', ')} and in data/signage-angle-questions.json`);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply') {
      await wp('POST', `/wp/v2/pages/${x.page.id}`, body(x, 'publish'));
      const back = await readPage(x.page.id);
      const ok = asBuilt(back, x, 'publish') && back.slug === x.slug;
      console.log(`  => page ${back.id} ${back.status}, ${ok ? 'as built' : 'NOT as built: stopped, before the pages that link to it'}`);
      if (!ok) return 1;
    }
    if (cmd === 'check') {
      const back = x.page && x.page.status === 'publish' ? x.page : null;
      const ids = (d) => d.map((b) => b.elements.map((e) => e.id));
      const ok = back && noDate(dataOf(back)) === noDate(x.data) && same(ids(dataOf(back)), ids(x.data)) && back.meta._seopress_titles_title === x.c.title && closed(back);
      console.log(`  ${ok ? 'OK' : 'MISSING: not published with the snippet text'}`);
      if (!ok) rc = 1;
    }
  }
  for (const x of edits) {
    const has = same(dataOf(x.page), x.data);
    console.log(`${x.id} ${x.slug}, status ${x.page.status}: ${has ? 'already there' : 'gains the line of links' + (EDITED[x.key].band ? ' and the band #' + c.band.id : '')}`);
    if (cmd === 'check' && !has) {
      console.log('  MISSING');
      rc = 1;
    }
    if (cmd === 'preview') {
      const title = `${x.page.title.raw} (preview ${ticket})`;
      const olds = (await previewCopies(ticket)).filter((p) => p.title.raw === title);
      const keep = olds.find((p) => same(dataOf(p), x.data) && closed(p));
      for (const old of olds) if (old !== keep) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
      const id = keep ? keep.id : (await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: x.page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(x.page, x.data) })).id;
      const back = await readPage(id);
      const ok = back.status === 'draft' && same(dataOf(back), x.data) && closed(back);
      said('Page: ' + x.page.title.raw, id, x.id, ok);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply' && !has) {
      await wp('POST', `/wp/v2/pages/${x.id}`, { meta: { _elementor_data: JSON.stringify(x.data) } });
      const back = await readPage(x.id);
      const ok = back.status === x.page.status && same(dataOf(back), x.data);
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
      console.error('signage-angle-pages: ' + e.message);
      process.exit(1);
    }
  );
}
