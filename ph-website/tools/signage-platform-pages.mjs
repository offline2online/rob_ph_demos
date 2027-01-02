// node ph-website/tools/signage-platform-pages.mjs : the Elementor side of the digital signage alternatives pages and the best software guide
// (24 Dec 2026, ticket e2bjXjHtFzeMNnhZG7Rd; ph-website/README.md -> "Digital signage alternatives pages and the best digital signage
// software guide").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com. All text
// comes from snippet 10063 signage-platforms.php (tools/signage-platform-content.php); the tool holds none.
//   1. Four new pages on the layout and styles of /broadsign-alternative/ (page 10927), with the tables of the alternatives pages
//      (alternatives-pages.mjs). The order is the site's one hero pattern: H1, the direct answer, Try Free with AWS, then the tables, the
//      lists, the questions, the links, Try Free with AWS, and Last updated in its own container at the end.
//   2. The questions are the Answer Engine's (data/signage-questions.json is what was proposed there): each page embeds the "PH FAQ section"
//      template, hidden by CSS until the page has a published question. A preview shows the proposed questions as text.
//   3. /fusion-signage-alternative/ and /engagis-alternative/: one line linking the four pages, before the closing button. The link on
//      /digital-signage/ is in signage-answers.php and is applied by tools/signage-answers-pages.mjs.
//   4. The guide has the empty container for answer-first sections (answer-sections.mjs, PAGES) straight before its questions. This tool
//      rebuilds the page whole, so it builds the container in: `apply` keeps it and `check` expects it (ticket answer-engine-fixes-2026-12-28).
//
//   plan                              what would change (reads only)
//   factcheck                         the statements about other vendors that a fact check in another run must pass before `apply`
//   preview --ticket <id> [--only <slug>]   the four pages as drafts, and a draft copy of the two linking pages titled "... (preview <id>)"
//   questions                         the Answer Engine writes (upsert_site_question), as JSON
//   apply --snapshots <dir> --fact-check <file> [--date "<j F Y>"]   DEPLOY ONLY: publishes the four drafts (they keep their ids, which the
//        Answer Engine holds), then adds the line to the two linking pages, then trashes this ticket's preview copies. Everything is built and
//        checked first: one problem anywhere and nothing is written; a page that does not save as built stops the run
//   check                             exit 0 when the live site carries all of it
// The pure builders are exported for tests/signage-platform-pages.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { esc, visibleText, longDate } from './onq-comparison-pages.mjs';
import { SECTION_TITLE } from './faq-entries.mjs';
import { altTableHtml, headToHeadHtml, sourceHtml, faqPreviewHtml, withStaticFaq, withEnd, factCheckProblems } from './alternatives-pages.mjs';
import { PAGES as ANSWER_PAGES, pageEdit } from './answer-sections.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const TICKET = 'e2bjXjHtFzeMNnhZG7Rd';
export const BUILD_RUN = 'build-' + TICKET; // the start of every build run's id: a build wrote the statements, so it cannot also check them
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
export const LINKING = { 'fusion-signage-alternative': 11234, 'engagis-alternative': 11246 };
export const LINK_ID = 'e2b0a01'; // the line on the two linking pages
export const QUESTIONS = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'signage-questions.json'), 'utf8')).questions;

/** The pages' text, from the snippet. */
export function content() {
  return JSON.parse(execFileSync('php', [path.join(here, 'signage-platform-content.php')], { encoding: 'utf8' }));
}

const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const html = (e) => (e.settings || {}).html || '';
const link = ([label, href]) => `<a href="${href}" style="text-transform:none">${esc(label)}</a>`;
const updatedHtml = (date) => `<p class="ph-cmp-updated">Last updated ${esc(date)}</p>`;

/** The questions a page owns, in order. */
export const questionsOf = (p) => QUESTIONS.filter((q) => q.ownerPath === p).sort((a, b) => a.order - b.order);

/**
 * One page's Elementor data on the template page's data (container settings, button, table and FAQ styles). index: 0-3, for its fixed element
 * ids. faq: {sectionId} embeds the FAQ section template; {preview: true} shows the proposed questions as text. A page that answer-sections.mjs
 * lists gets its answer container from there, except in a preview. prefix and questions: the element ids' first three characters and the
 * page's proposed questions, for another set of pages (queue-alternatives-pages.mjs). Returns {data, problems}.
 */
export function buildPage(templateData, c, labels, index, { updated, faq, prefix = 'e2b', questions = questionsOf(c.path) }) {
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
  const id = () => `${prefix}${index + 1}` + (++n).toString(16).padStart(3, '0');
  const root = id();
  const w = (widgetType, settings) => ({ id: id(), elType: 'widget', widgetType, settings, elements: [] });
  const h = (title, tag = 'h2') => w('heading', { title, header_size: tag });
  const p = (s) => w('text-editor', { editor: `<p>${esc(s)}</p>` });
  const cta = () => w('button', { ...clone(button.settings), text: c.cta[0], link: { ...button.settings.link, url: c.cta[1] } });
  const css =
    html(table).slice(0, html(table).indexOf('</style>')) +
    `.elementor-element-${root} .elementor-heading-title{text-transform:none!important}` +
    '.ph-faq-section:not(:has(details)){display:none}</style>'; // no published question yet: no empty "Questions" heading
  const els = [h(c.h1, 'h1'), p(c.answer), cta()];
  if (c.method) els.push(h(c.method_h2), p(c.method));
  c.tables.forEach((t, i) => {
    els.push(h(t.h2));
    if (t.intro) els.push(p(t.intro));
    els.push(w('html', { html: (i ? '' : css) + altTableHtml({ rows: t.rows, table_h2: t.h2 }, { ...labels, note: c.note }) }));
  });
  els.push(h(c.head.h2), w('html', { html: headToHeadHtml(c.head) }));
  for (const s of c.sections) els.push(h(s.h2), w('text-editor', { editor: '<ul>' + s.items.map((i) => `<li>${esc(i.text)}${sourceHtml(i.src)}</li>`).join('') + '</ul>' }));
  if (faq.preview) els.push(h('Questions'), w('html', { html: faqPreviewHtml(questions) }));
  else els.push(w('template', { template_id: String(faq.sectionId), _element_cache: 'no' }));
  els.push(w('html', { html: `${c.also.length ? `<p class="ph-cmp-also">Also compare: ${c.also.map(link).join(', ')}</p>` : ''}<p class="ph-cmp-also">Read more: ${c.more.map(link).join(', ')}</p>` }));
  els.push(cta());
  const main = { id: root, elType: 'container', settings: clone(box.settings), elements: els, isInner: false };
  const data = [main, withEnd(main, updatedHtml(updated), id(), id())];
  const answers = ANSWER_PAGES.find((x) => x.path === c.path);
  if (!answers || faq.preview) return { data, problems }; // a preview shows its questions as text: nothing would fill the container
  const r = pageEdit(answers, data);
  return r.problems.length ? { data: null, problems: r.problems } : { data: r.data, problems };
}

/** The Fusion Signage or Engagis page with the line that links the four pages, before its closing button. Idempotent; nothing else changes. */
export function editLinking(data, content) {
  const out = clone(data);
  const box = out[0] || {};
  const els = (box.elements || []).filter((e) => e.id !== LINK_ID);
  if (!els.length || els[els.length - 1].widgetType !== 'button') return { data: null, problems: ['the last element of the main container is not the closing button'] };
  els.splice(els.length - 1, 0, { id: LINK_ID, elType: 'widget', widgetType: 'html', settings: { html: `<p class="ph-cmp-also ${content.link_class}">Digital signage: ${content.more.map(link).join(', ')}</p>` }, elements: [] });
  box.elements = els;
  return { data: out, problems: [] };
}

/** What stops `apply`: alternatives-pages.mjs's rules, and the check may not come from this ticket's own build. */
export function checkProblems(verify, file) {
  const out = factCheckProblems(verify, file);
  if (file && String(file.runId || '').startsWith(BUILD_RUN)) out.push('the fact check must come from a run other than the build');
  return out;
}

/** The Answer Engine writes: upsert_site_question with no id (it gives its own), so proposed, one owner page each. ids: path -> page id. */
export function bankWrites(ids) {
  return QUESTIONS.map(({ id, ownerPageId, ...q }) => ({ tool: 'upsert_site_question', args: { ...q, ...(id ? { id } : {}), ownerPageId: ids[q.ownerPath] || ownerPageId || null } }));
}

/* ------------------------------------------------------------------ WordPress REST (as ph-mcp) */

async function wp(method, p, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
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
    if (!r.ok) throw new Error(`${method} ${p}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}
const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
const dataOf = (page) => JSON.parse(page.meta._elementor_data || '[]');

function pageMeta(page, data, seo) {
  const meta = {};
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  return { ...meta, _elementor_data: JSON.stringify(data), _seopress_titles_title: seo.title, _seopress_titles_desc: seo.meta };
}
async function findPage(slug) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft,publish,future,pending,private&per_page=100&slug=${slug}`);
  return found.find((p) => p.slug === slug || p.generated_slug === slug) || null;
}
async function faqSectionId() {
  const found = await wp('GET', `/wp/v2/elementor_library?context=edit&status=publish&per_page=100&search=${encodeURIComponent(SECTION_TITLE)}`);
  const t = found.find((x) => x.title.raw === SECTION_TITLE);
  return t ? t.id : 0;
}
async function previewCopies(ticket) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
  return found.filter((p) => p.title.raw.endsWith(`(preview ${ticket})`));
}
async function publishedQuestions(pageId) {
  const r = await wp('GET', `/ph-faq/v1/entries?owner_page_id=${pageId}`);
  return (Array.isArray(r) ? r : r.entries || []).filter((e) => e.status === 'publish').sort((a, b) => a.order - b.order).map((e) => ({ question: e.question, answer: e.answer_md || e.answer }));
}

/* ------------------------------------------------------------------ the commands */

const USAGE = 'usage: signage-platform-pages.mjs plan | factcheck | preview --ticket <id> [--only <slug>] | questions | apply --snapshots <dir> --fact-check <file> [--date "<j F Y>"] | check';

/** Exported for the test, which runs it against a stand-in for fetch. */
export async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'factcheck', 'preview', 'questions', 'apply', 'check'].includes(cmd)) {
    console.error(USAGE);
    return 2;
  }
  const c = content();
  const slugs = Object.keys(c.pages);
  if (cmd === 'factcheck') {
    console.log(JSON.stringify({ model: '', runId: '', checks: c.verify.map((v) => ({ ...v, result: '', how: '', note: '' })) }, null, 2));
    return 0;
  }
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
  if (cmd === 'apply') {
    if (!dir) throw new Error('apply needs --snapshots <dir>');
    const f = arg('--fact-check');
    const stop = checkProblems(c.verify, f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
    if (stop.length) {
      stop.forEach((m) => console.log('  ! ' + m));
      console.log('nothing was written');
      return 1;
    }
  }
  const updated = arg('--date') || longDate();

  // Everything is worked out before the first write, so a page that is not as expected stops the run with the site unchanged.
  const template = await readPage(TEMPLATE_PAGE);
  const faq = cmd === 'preview' ? { preview: true } : { sectionId: await faqSectionId() };
  const pages = [];
  for (const [i, slug] of slugs.entries()) {
    if (only && only !== slug) continue;
    const page = await findPage(slug);
    pages.push({ slug, c: c.pages[slug], page, ...buildPage(dataOf(template), c.pages[slug], c.labels, i, { updated, faq }) });
  }
  const links = [];
  for (const [slug, id] of Object.entries(LINKING)) {
    if (only && only !== slug) continue;
    const page = await readPage(id);
    links.push({ slug, id, page, ...editLinking(dataOf(page), c) });
  }
  let rc = 0;
  for (const x of [...pages, ...links]) for (const p of x.problems) {
    console.log(`  ! /${x.slug}/: ${p}`);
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

  const body = (x, status) => ({ title: x.c.h1, slug: x.slug, status, template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: pageMeta(template, x.data, x.c) });
  const asBuilt = (back, x, status) => back.status === status && same(dataOf(back), x.data) && back.meta._seopress_titles_title === x.c.title && back.meta._seopress_titles_desc === x.c.meta && back.comment_status === 'closed' && back.ping_status === 'closed';
  const said = (label, id, sourceId, ok) => console.log(`  PREVIEW ${JSON.stringify({ label, id, sourceId, url: `${SITE}/?page_id=${id}&preview=true`, ok })}`);
  const noDate = (d) => visibleText(d).replace(/Last updated \d{1,2} \w+ \d{4}/, '');

  if (cmd === 'preview') {
    const live = pages.find((x) => x.page && x.page.status !== 'draft');
    if (live) throw new Error(`/${live.slug}/ is ${live.page.status} (page ${live.page.id}); a build never changes a live page`);
  }
  if (cmd === 'apply') {
    fs.mkdirSync(dir, { recursive: true });
    for (const { page } of [...pages, ...links]) {
      const f = `${dir}/page-${page.id}.json`;
      if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify({ id: page.id, status: page.status, title: page.title.raw, modified_gmt: page.modified_gmt, _elementor_data: page.meta._elementor_data }));
    }
  }
  for (const x of pages) {
    console.log(`/${x.slug}/: ${x.page ? `page ${x.page.id}, status ${x.page.status}` : 'not on the site yet'}`);
    if (cmd === 'preview') {
      // A REST write does not clear Elementor's element cache, so an existing draft is deleted and made again rather than updated.
      if (x.page) await wp('DELETE', `/wp/v2/pages/${x.page.id}?force=true`);
      const { id } = await wp('POST', '/wp/v2/pages', body(x, 'draft'));
      const ok = asBuilt(await readPage(id), x, 'draft');
      said('New page: ' + x.c.h1, id, undefined, ok);
      const stale = questionsOf(x.c.path).filter((q) => q.id && q.ownerPageId !== id);
      if (stale.length) console.log(`  ! the Answer Engine still names page ${stale[0].ownerPageId}: set ownerPageId ${id} on ${stale.map((q) => q.id).join(', ')} and in data/signage-questions.json`);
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
      const back = x.page && x.page.status === 'publish' ? await readPage(x.page.id) : null;
      const ok = back && noDate(dataOf(back)) === noDate(x.data) && same(dataOf(back).map((b) => b.elements.map((e) => e.id)), x.data.map((b) => b.elements.map((e) => e.id))) && back.meta._seopress_titles_title === x.c.title && back.comment_status === 'closed';
      console.log(`  ${ok ? 'OK' : 'MISSING: not published with the snippet text'}`);
      if (!ok) rc = 1;
    }
  }
  for (const x of links) {
    const has = same(dataOf(x.page), x.data);
    console.log(`${x.id} /${x.slug}/, status ${x.page.status}: ${has ? 'already links the four pages' : 'gains the line that links the four pages'}`);
    if (cmd === 'check' && !has) {
      console.log('  MISSING');
      rc = 1;
    }
    if (cmd === 'preview') {
      const title = `${x.page.title.raw} (preview ${ticket})`;
      for (const old of (await previewCopies(ticket)).filter((p) => p.title.raw === title)) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
      const shown = withStaticFaq(x.data, await publishedQuestions(x.id)); // the FAQ loop is empty on a draft
      const { id } = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: x.page.template, comment_status: 'closed', ping_status: 'closed', meta: pageMeta(x.page, shown, { title: x.page.meta._seopress_titles_title, meta: x.page.meta._seopress_titles_desc }) });
      const back = await readPage(id);
      const ok = back.status === 'draft' && same(dataOf(back), shown) && back.comment_status === 'closed';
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
      console.error('signage-platform-pages: ' + e.message);
      process.exit(1);
    }
  );
}
