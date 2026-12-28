// node ph-website/tools/omni-platform-pages.mjs : the Elementor side of the omnichannel personalisation alternatives (23 Dec 2026, ticket
// 3P41p97Ib8sk3PFBzyfH; ph-website/README.md -> "Omnichannel personalisation alternatives, the best platforms page and two how-tos").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com.
//   1. Five new pages, built from omni_pages() (snippet 10063 omni-platforms.php, read with tools/omni-content.php) on the layout of
//      /broadsign-alternative/ (page 10927): H1, the direct answer, Try Free with AWS, the table or tables (one card per row below 768px, a
//      source link in every row, the date checked under each), on an alternatives page the sourced "About <vendor>" line, Keep it or
//      replace it?, the questions, the links, Try Free with AWS, and Last updated in its own container at the end. heroFirst() holds that
//      order (24 Dec 2026, ticket hMjTper8n7tl2AeG84Zq: before it, Last updated and the tables came between the answer and the button,
//      which failed the rendered layout check). A build makes them as DRAFTS; the deploy publishes those same drafts (a draft keeps its id, which the question bank already holds).
//   2. The questions are the question bank's (data/omni-questions.json is what is proposed there): each page embeds the "PH FAQ section"
//      template, hidden by CSS until the page has an approved question. A preview shows the proposed questions as they will look.
//   3. /personalisation/ (3566): the band elementor/personalisation-howto.json (two answers as numbered steps) after "ph-omni-connect".
//      Its two questions join the page's own FAQ loop from the bank; the page's Elementor FAQ is not touched. The loop is empty on a
//      draft, so the preview copy shows the page's published questions and those two as text (previewQuestions()).
//
//   node ph-website/tools/omni-platform-pages.mjs plan                       what would change (reads only)
//   node ph-website/tools/omni-platform-pages.mjs preview --ticket <id> [--only <slug,...>]   the five drafts and a draft copy of 3566
//   node ph-website/tools/omni-platform-pages.mjs questions                  the question bank writes (upsert_site_question), as JSON
//   node ph-website/tools/omni-platform-pages.mjs apply --snapshots <dir> [--date "24 December 2026"]   DEPLOY ONLY: publishes the five
//        drafts, then adds the band to 3566's own current data (snapshotted), then trashes the preview copy of 3566. All five pages and the
//        band are built and checked first: one problem anywhere and nothing is written; a page that does not save as built stops the run
//        before 3566
//   node ph-website/tools/omni-platform-pages.mjs check                      exit 0 when the live site carries all of it, in that order
//   node ph-website/tools/omni-platform-pages.mjs layout --preview <ticket>  a new draft copy of each of the five live pages in that order
//   node ph-website/tools/omni-platform-pages.mjs layout --snapshots <dir> [--date "24 December 2026"]   DEPLOY ONLY: puts the five live
//        pages in that order, in place by page id: it moves the elements each page has now and sends nothing but its Elementor data
//   node ph-website/tools/omni-platform-pages.mjs layout --restore <dir>     DEPLOY ONLY: writes those snapshots back
// Three pages were added on 24 Dec 2026 (ticket answer-engine-fixes-2026-12-24; README -> "Bloomreach and Braze alternatives, Dynamic Yield
// vs Salesforce Personalization, ..."): NEW_PAGES. Make and publish them with --only <slug,slug,slug>, never a plain preview or apply, which
// would also write the five live pages. The best platforms page (11746) then links them:
//   node ph-website/tools/omni-platform-pages.mjs links --preview <ticket>   a draft copy of 11746 with the new links
//   node ph-website/tools/omni-platform-pages.mjs links --snapshots <dir>    DEPLOY ONLY: the same edit on 11746, in place, once every page
//        it links is published; --restore <dir> writes the snapshot back
// The pure builders are exported for tests/omni-platform-pages.test.mjs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, visibleText, longDate } from './onq-comparison-pages.mjs';
import { SECTION_TITLE, loopCss } from './faq-entries.mjs';
import { withEnd, withStaticFaq } from './alternatives-pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const TICKET = '3P41p97Ib8sk3PFBzyfH';
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
/** The five live pages. The Answer Engine holds these ids, so a page is always edited in place, never made again. */
export const LIVE = { 'dynamic-yield-alternatives': 11742, 'emarsys-alternatives': 11743, 'moengage-alternatives': 11744, 'salesforce-marketing-cloud-alternatives': 11745, 'best-omnichannel-personalisation-platforms': 11746 };
/** The pages of ticket answer-engine-fixes-2026-12-24: drafts until its deploy publishes them (they keep their ids). */
export const NEW_PAGES = ['bloomreach-alternatives', 'braze-alternatives', 'dynamic-yield-vs-salesforce-personalization'];
export const GUIDE = 'best-omnichannel-personalisation-platforms';
export const HOWTO = JSON.parse(fs.readFileSync(path.join(here, '..', 'elementor', 'personalisation-howto.json'), 'utf8'));
export const QUESTIONS = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'omni-questions.json'), 'utf8'));

/** The pages' text, from the snippet. */
export function content() {
  return JSON.parse(execFileSync('php', [path.join(here, 'omni-content.php')], { encoding: 'utf8' }));
}

const link = (label, href) => `<a href="${href}" style="text-transform:none">${esc(label)}</a>`;
const joinAnd = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
export const OMNI_CSS = (box) =>
  `.elementor-element-${box} .elementor-heading-title{text-transform:none!important}.elementor-element-${box} a{text-transform:none!important}` +
  '.ph-omni-own a{color:#0F7A9A;text-decoration:underline}' +
  '.ph-omni-t{min-width:960px}.ph-omni-t tbody th{width:17%}.ph-omni-t td:last-child{width:14%}.ph-omni-t td a{font-size:14px;color:#0F7A9A;text-decoration:underline}' +
  '@media (max-width:767px){.ph-omni-t{min-width:0}.ph-omni-t tbody th,.ph-omni-t td:last-child{width:auto}}' +
  '.ph-faq-section:not(:has(details)){display:none}'; // no approved question yet: no empty "Questions" heading

const srcLinks = (src) => Object.entries(src).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(l)}</a>`).join(', ');

/** One table; every cell has a data-label so it stacks on a phone, and the last column links to each source. */
export function tableHtml(c, t, style = '') {
  const head = '<thead><tr><td></td>' + c.cols.map((h) => `<th scope="col">${esc(h)}</th>`).join('') + '</tr></thead>';
  const row = (r) =>
    `<tr><th scope="row">${esc(r.name)}</th>` +
    [r.best, r.covers, r.store].map((x, i) => `<td data-label="${esc(c.cols[i])}">${esc(x)}</td>`).join('') +
    `<td data-label="${esc(c.cols[3])}">${srcLinks(r.src)}</td></tr>`;
  return `${style}<div class="ph-cmp-scroll" role="region" aria-label="${esc(t.h2)}" tabindex="0"><table class="ph-cmp-t ph-omni-t">${head}<tbody>${t.rows.map(row).join('')}</tbody></table></div><p class="ph-cmp-note">${esc(c.note)}</p>`;
}

/** The sourced line about an alternatives page's own vendor, which is not in the table above it (omni_get()'s 'own'). */
const ownHtml = (o) => `<p class="ph-omni-own"><strong>${esc(o.label)}</strong> ${esc(o.text)} Sources: ${srcLinks(o.src)}. ${esc(o.date)}</p>`;

/** The questions a page owns, in order. */
export const questionsOf = (p) => QUESTIONS.questions.filter((q) => q.ownerPath === p).sort((a, b) => a.order - b.order);

/** Questions as static text, for a preview only. */
const questionsHtml = (qs, cls = 'ph-cmp-faq') => `<div class="${cls}">` + qs.map((q) => `<details class="ph-faq-entry" id="faq-${q.order}"><summary>${esc(q.question)}</summary>${answerHtml(q.answer)}</details>`).join('') + '</div>';

/** A bank answer (plain text, paragraphs on blank lines, links as [text](/path/)) as the FAQ loop prints it. */
const answerHtml = (a) => a.split(/\n{2,}/).map((x) => `<p>${esc(x).replace(/\[([^\]]+)\]\((\/[^)\s]*|https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>')}</p>`).join('');

/** The parts of the template page a build copies, or what is missing. */
function readTemplate(templateData, faq) {
  const problems = [];
  const box = templateData && templateData[0];
  const tw = (id) => (box && box.elements ? box.elements.find((e) => e.id === id) : null);
  const table = tw('104161a');
  const button = tw('03b36a2');
  if (!box || box.elType !== 'container') problems.push('template: no top container on page ' + TEMPLATE_PAGE);
  if (!table || !/<style>[\s\S]*<\/style>/.test((table.settings || {}).html || '')) problems.push('template: no table widget 104161a with its <style>');
  if (!button || button.widgetType !== 'button') problems.push('template: no button widget 03b36a2');
  if (!faq || (!faq.preview && !faq.sectionId)) problems.push(`no "${SECTION_TITLE}" template to embed`);
  return { box, table, button, problems };
}

/** A page's line of links to the other pages. */
function alsoHtml(c) {
  const links = c.links.map(([l, u]) => link(l, u));
  return `<p class="ph-cmp-also">${c.also_label ? esc(c.also_label) + ' ' + joinAnd(links) + '.' : links.join('')}</p>`;
}

/** The best platforms page's own current data with its line of links as the snippet has it now; nothing else changes. Idempotent. */
export function editLinks(data, c) {
  const out = JSON.parse(JSON.stringify(data || []));
  const found = out.flatMap((b) => b.elements || []).filter((e) => e.widgetType === 'html' && /^<p class="ph-cmp-also">/.test((e.settings || {}).html || ''));
  if (found.length !== 1) return { data: null, problems: [`expected one line of links, found ${found.length}`], changed: false };
  const changed = found[0].settings.html !== alsoHtml(c);
  found[0].settings.html = alsoHtml(c);
  return { data: out, problems: [], changed };
}

const updatedHtml = (date) => `<p class="ph-cmp-updated">Last updated ${esc(date)}</p>`;
const isUpdated = (e) => /class="ph-cmp-updated"/.test((e.settings || {}).editor || '');

/**
 * A page's data in the one hero pattern's order (README, "Visible content lives in Elementor; one hero pattern"): the H1, the direct answer,
 * the first Try Free with AWS button, then everything else as it stood, with Last updated in a container of its own at the end, because the
 * layout check reads the whole container that holds the H1 as the hero. It only moves elements, so it works on a page as built and on a live
 * page's own current data alike. Idempotent. updated: a new date; '' keeps the page's own.
 */
export function heroFirst(data, updated = '') {
  const out = JSON.parse(JSON.stringify(data || []));
  const [box, last] = out;
  const endId = box && String(box.id).slice(0, 4) + '0ff';
  if (!box || box.elType !== 'container' || out.length > 2 || (last && last.id !== endId)) return { data: null, problems: ['expected one container, or that and the Last updated one'] };
  const [h1, answer, ...rest] = box.elements;
  const date = [...rest, ...(last ? last.elements : [])].filter(isUpdated);
  const buttons = rest.filter((e) => e.widgetType === 'button');
  const problems = [];
  if (!h1 || h1.widgetType !== 'heading' || h1.settings.header_size !== 'h1') problems.push('the page does not start with its H1');
  if (!answer || answer.widgetType !== 'text-editor' || isUpdated(answer)) problems.push('no direct answer straight after the H1');
  if (buttons.length !== 2 || rest[rest.length - 1] !== buttons[1]) problems.push(`expected two buttons, the second closing the page, found ${buttons.length}`);
  if (date.length !== 1 || (last && last.elements.length !== 1)) problems.push(`expected one Last updated line, found ${date.length}`);
  if (problems.length) return { data: null, problems };
  box.elements = [h1, answer, buttons[0], ...rest.filter((e) => e !== buttons[0] && e !== date[0])];
  return { data: [box, withEnd(box, updated ? updatedHtml(updated) : date[0].settings.editor, endId, date[0].id)], problems };
}

/**
 * One page's Elementor data on the template page's data (container settings, button, table and FAQ styles). index: its place in omni_pages(), for its fixed
 * element ids. faq: {sectionId} embeds the FAQ section template; {preview: true} shows the proposed questions as static text.
 */
export function buildPage(templateData, c, index, { updated, faq }) {
  const { box, table, button, problems } = readTemplate(templateData, faq);
  if (problems.length) return { data: null, problems };
  let n = 0;
  const id = () => `0d${index + 1}a` + (++n).toString(16).padStart(3, '0');
  const boxId = id();
  const style = table.settings.html.slice(0, table.settings.html.indexOf('</style>')) + OMNI_CSS(boxId) + '</style>';
  const w = (widgetType, settings) => ({ id: id(), elType: 'widget', widgetType, settings, elements: [] });
  const h = (title, tag = 'h2') => w('heading', { title, header_size: tag });
  const text = (html) => w('text-editor', { editor: html });
  const p = (s) => `<p>${esc(s)}</p>`;
  const cta = () => w('button', { ...JSON.parse(JSON.stringify(button.settings)), text: c.cta[0], link: { ...button.settings.link, url: c.cta[1] } });
  const els = [h(c.h1, 'h1'), text(p(c.answer)), text(updatedHtml(updated))];
  c.tables.forEach((t, i) => { // the note with the date checked is part of every table
    els.push(h(t.h2));
    if (t.intro) els.push(text(p(t.intro)));
    els.push(w('html', { html: tableHtml(c, t, i ? '' : style) }));
  });
  if (c.own) els.push(text(ownHtml(c.own)));
  els.push(cta());
  if (c.method) els.push(h(c.method_h2), text(p(c.method)));
  els.push(h(c.keep_h2));
  els.push(text(c.keep.map(p).join('') + p(c.adds_label) + '<ul>' + c.adds.map((a) => `<li>${esc(a)}</li>`).join('') + '</ul>' + p(c.data)));
  if (faq.preview) {
    els.push(h('Questions'), w('html', { html: questionsHtml(questionsOf(c.path)) }));
  } else els.push(w('template', { template_id: String(faq.sectionId) }));
  els.push(w('html', { html: alsoHtml(c) }));
  els.push(cta());
  // The parts above are in the order their ids were given on 23 Dec 2026, so a rebuilt page keeps the live page's element ids.
  return heroFirst([{ id: boxId, elType: 'container', settings: JSON.parse(JSON.stringify(box.settings)), elements: els, isInner: false }]);
}

const cssid = (e) => (e && e.settings && e.settings._cssid && e.settings._cssid.value) || '';

/** /personalisation/ with the how-to band straight after ph-omni-connect; every other band is left as it is. Idempotent. */
export function editPersonalisation(data) {
  const out = JSON.parse(JSON.stringify(data));
  const had = out.findIndex((e) => cssid(e) === HOWTO.cssid);
  if (had >= 0) {
    if (JSON.stringify(out[had]) === JSON.stringify(HOWTO.band)) return { data: out, changes: ['already has the how-to band'], problems: [] };
    out[had] = JSON.parse(JSON.stringify(HOWTO.band));
    return { data: out, changes: ['how-to band replaced with the current one'], problems: [] };
  }
  const at = out.findIndex((e) => cssid(e) === HOWTO.after);
  if (at < 0) return { data: out, changes: [], problems: [`${HOWTO.page}: the band ${HOWTO.after} was not found`] };
  out.splice(at + 1, 0, JSON.parse(JSON.stringify(HOWTO.band)));
  return { data: out, changes: [`how-to band (${HOWTO.cssid}) added after ${HOWTO.after}`], problems: [] };
}

/**
 * The PREVIEW copy only, never the live page: the FAQ loop (empty on a draft) replaced by the page's published questions and its proposed ones
 * as text, so the draft reads as the page will once those are approved. published: [{order, question, answer}].
 */
export function previewQuestions(data, published) {
  const out = JSON.parse(JSON.stringify(data));
  const proposed = questionsOf(HOWTO.path).filter((q) => !published.some((p) => p.question === q.question));
  const html = `<style>${loopCss()}</style>` + questionsHtml([...published, ...proposed].sort((a, b) => a.order - b.order), 'ph-faq-loop');
  let placed = 0;
  const visit = (els) =>
    els.forEach((e, i) => {
      if (e.widgetType === 'template') {
        els[i] = { id: '0d9a001', elType: 'widget', widgetType: 'html', settings: { html }, elements: [] };
        placed++;
      } else visit(e.elements || []);
    });
  visit(out);
  return { data: out, problems: placed === 1 ? [] : [`${HOWTO.page}: expected one FAQ loop to show the questions in, found ${placed}`] };
}

/** The bank writes: upsert_site_question with no id (the bank gives its own), proposed, one owner page each. ids: path -> page id. */
export function bankWrites(ids) {
  return QUESTIONS.questions.map((q) => ({ tool: 'upsert_site_question', args: { ...q, ownerPageId: ids[q.ownerPath] || null, why: q.why || QUESTIONS.why } }));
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

/** A new page's meta: the template's Elementor settings, its own SEOPress title and description, indexable. */
function newMeta(template, c, data) {
  const meta = copyMeta(template, data);
  for (const k of Object.keys(meta)) if (k.startsWith('_seopress_')) delete meta[k];
  return { ...meta, _seopress_titles_title: c.seo_title, _seopress_titles_desc: c.meta };
}

async function findPage(slug) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft,publish,future,pending,private&per_page=100&slug=${slug}`);
  return found.find((p) => p.slug === slug || p.generated_slug === slug) || null;
}

/** The "PH FAQ section" template's id. */
async function faqSectionId() {
  const found = await wp('GET', `/wp/v2/elementor_library?context=edit&status=publish&per_page=100&search=${encodeURIComponent(SECTION_TITLE)}`);
  const t = found.find((x) => x.title.raw === SECTION_TITLE);
  return t ? t.id : 0;
}

/** A page's published questions, from WordPress (the ph_faq entries). */
async function publishedQuestions(pageId) {
  const r = await wp('GET', `/ph-faq/v1/entries?owner_page_id=${pageId}`);
  return (Array.isArray(r) ? r : r.entries || []).filter((e) => e.status === 'publish').map((e) => ({ order: Number(e.order), question: e.question, answer: e.answer_md || e.answer }));
}

/* ------------------------------------------------------------------ the commands */

/** Every page to write, built from one read of the template: [{slug, c, existing, built}]. Prints each; reads only. */
async function buildAll(template, { updated, faq, only }) {
  const { pages } = content();
  const out = [];
  for (const [i, slug] of Object.keys(pages).entries()) {
    if (only && !only.includes(slug)) continue;
    const existing = await findPage(slug);
    const built = buildPage(dataOf(template), pages[slug], i, { updated, faq });
    console.log(`/${slug}/: ${existing ? `page ${existing.id}, status ${existing.status}` : 'not on the site yet'}`);
    for (const p of built.problems) console.log('  ! ' + p);
    out.push({ slug, c: pages[slug], existing, built });
  }
  return out;
}
const inOrder = (data) => same(heroFirst(data).data, data);
const anyProblem = (list) => list.some((x) => x.built.problems.length);

/** /personalisation/ as it is now, and with the band. Prints what changes; reads only. */
async function readPersonalisation() {
  const page = await readPage(HOWTO.page);
  const edit = editPersonalisation(dataOf(page));
  console.log(`${HOWTO.page} ${HOWTO.path}, status ${page.status}, modified ${page.modified_gmt}`);
  for (const c of edit.changes) console.log('  - ' + c);
  for (const p of edit.problems) console.log('  ! ' + p);
  return { page, edit };
}

const pageBody = (template, x, status) => ({ title: x.c.title, slug: x.slug, template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: newMeta(template, x.c, x.built.data), status });

/** Reads a written page back and says whether it is what was built. */
async function readBack(id, x, want) {
  const back = await readPage(id);
  const ok = back.status === want && same(dataOf(back), x.built.data) && back.meta._seopress_titles_title === x.c.seo_title && back.meta._seopress_titles_desc === x.c.meta && back.comment_status === 'closed' && back.ping_status === 'closed';
  console.log(`  => page ${id} "${back.title.raw}" slug ${back.slug || back.generated_slug} status ${back.status}, ${ok ? 'data, SEO fields and closed comments read back as built' : 'NOT as built'}`);
  return ok;
}

const previewCopies = async (t) => (await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + t + ')')}`)).filter((p) => p.title.raw.endsWith(`(preview ${t})`));

async function plan(template, opts) {
  const pages = await buildAll(template, opts);
  const bad = anyProblem(pages);
  if (opts.only) return bad ? 1 : 0;
  const { edit } = await readPersonalisation();
  return bad || edit.problems.length ? 1 : 0;
}

/** The drafts. Everything is built and checked before the first draft is replaced. */
async function preview(template, opts, ticket) {
  const pages = await buildAll(template, opts);
  const live = pages.find((x) => x.existing && x.existing.status !== 'draft');
  if (live) throw new Error(`/${live.slug}/ is a ${live.existing.status} page (${live.existing.id}); a build never changes a live page`);
  const target = opts.only ? null : await readPersonalisation();
  const shown = target ? previewQuestions(target.edit.data, await publishedQuestions(HOWTO.page)) : { problems: [] };
  for (const p of shown.problems) console.log('  ! ' + p);
  if (anyProblem(pages) || shown.problems.length || (target && target.edit.problems.length)) return 1;
  let rc = 0;
  for (const x of pages) {
    // A REST write does not clear Elementor's element cache, so an existing draft is made again rather than updated.
    if (x.existing) await wp('DELETE', `/wp/v2/pages/${x.existing.id}?force=true`);
    const { id } = await wp('POST', '/wp/v2/pages', pageBody(template, x, 'draft'));
    const ok = await readBack(id, x, 'draft');
    console.log(`  PREVIEW ${JSON.stringify({ label: 'New page: ' + x.c.title, id, url: `${SITE}/?page_id=${id}&preview=true`, ok })}`);
    if (!ok) rc = 1;
  }
  if (!target) return rc;
  const { page } = target;
  for (const old of await previewCopies(ticket)) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
  const made = await wp('POST', '/wp/v2/pages', { title: `${page.title.raw} (preview ${ticket})`, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, shown.data) });
  const back = await readPage(made.id);
  const ok = back.status === 'draft' && same(dataOf(back), shown.data) && back.comment_status === 'closed';
  console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, ${ok ? 'data equal to the edited copy' : 'DIFFERS'}`);
  console.log(`  PREVIEW ${JSON.stringify({ label: 'Page: Personalisation (two how-to answers)', id: made.id, sourceId: HOWTO.page, url: `${SITE}/?page_id=${made.id}&preview=true`, ok })}`);
  return ok ? rc : 1;
}

/**
 * DEPLOY ONLY. Nothing is written until all five pages and the band have built without a problem and every page has its draft. The band links
 * to the pages, so page 3566 is written only after each of them has been published and read back as built.
 */
async function apply(template, opts, dir) {
  const pages = await buildAll(template, opts);
  const missing = pages.filter((x) => !x.existing || !['draft', 'publish'].includes(x.existing.status));
  for (const x of missing) console.log(`  ! no draft /${x.slug}/ to publish`);
  const early = opts.only ? null : await readPersonalisation();
  if (!pages.length || anyProblem(pages) || missing.length || (early && early.edit.problems.length)) {
    console.log('nothing was written');
    return 1;
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const x of pages) {
    const { id, status, meta } = x.existing;
    fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, status, _elementor_data: meta._elementor_data }));
    await wp('POST', `/wp/v2/pages/${id}`, pageBody(template, x, 'publish'));
    if (!(await readBack(id, x, 'publish'))) return 1;
  }
  if (opts.only) return 0;
  const { page, edit } = await readPersonalisation(); // again: the page's data as it is now, not as it was before the publishing
  if (edit.problems.length) return 1;
  fs.writeFileSync(`${dir}/page-${HOWTO.page}.json`, JSON.stringify({ id: HOWTO.page, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
  await wp('POST', `/wp/v2/pages/${HOWTO.page}`, { meta: { _elementor_data: JSON.stringify(edit.data) } });
  const ok = same(dataOf(await readPage(HOWTO.page)), edit.data);
  console.log(`  => ${ok ? 'applied' : 'DIFFERS after save'}`);
  if (!ok) return 1;
  for (const p of await previewCopies(TICKET)) {
    await wp('DELETE', `/wp/v2/pages/${p.id}`);
    console.log(`  trashed preview draft ${p.id} "${p.title.raw}"`);
  }
  return 0;
}

/** The live site against the snippet text. */
async function check(template, opts) {
  const strip = (d) => visibleText(d).replace(/Last updated \d{1,2} \w+ \d{4}/, '');
  let rc = 0;
  for (const { c, existing, built } of await buildAll(template, opts)) {
    const back = existing && existing.status === 'publish' ? await readPage(existing.id) : null;
    const ok = back && built.data && strip(dataOf(back)) === strip(built.data) && inOrder(dataOf(back)) && back.meta._seopress_titles_title === c.seo_title && back.comment_status === 'closed';
    console.log(`  ${ok ? 'OK   published with the snippet text' : 'MISSING or different (text, or order: see layout)'}`);
    if (!ok) rc = 1;
  }
  if (opts.only) return rc;
  const { edit } = await readPersonalisation();
  const ok = edit.changes[0] === 'already has the how-to band';
  console.log(`  ${ok ? 'OK   carries the how-to band' : 'MISSING how-to band'}`);
  return ok ? rc : 1;
}

/**
 * The order of heroFirst() on the five LIVE pages, each on its own current data. All five are read and worked out before the first write. The
 * live edit sends the Elementor data alone (id, address, title, status and SEO fields are never in the request) and snapshots it first.
 */
async function layout({ preview: ticket, snapshots, restore, updated }) {
  if (restore) {
    const saved = Object.values(LIVE).filter((id) => fs.existsSync(`${restore}/page-${id}.json`)).map((id) => JSON.parse(fs.readFileSync(`${restore}/page-${id}.json`, 'utf8')));
    if (!saved.length) throw new Error(`no snapshot of the five pages in ${restore}`);
    let rc = 0;
    for (const { id, _elementor_data } of saved) if (!(await writeData(id, JSON.parse(_elementor_data), 'restored'))) rc = 1;
    return rc;
  }
  const edits = [];
  for (const [slug, id] of Object.entries(LIVE)) {
    const page = await readPage(id);
    const r = heroFirst(dataOf(page), updated);
    if (page.slug !== slug || page.status !== 'publish') r.problems.push(`expected the published page /${slug}/, found /${page.slug}/ (${page.status})`);
    const already = !r.problems.length && same(r.data, dataOf(page));
    console.log(`${id} /${slug}/: ${r.problems.length ? 'PROBLEM' : already ? 'already in order' : 'the button moves up to the answer, Last updated to the end'}`);
    for (const p of r.problems) console.log('  ! ' + p);
    edits.push({ slug, id, page, already, ...r });
  }
  if (anyProblem(edits.map((built) => ({ built })))) {
    console.log('nothing was written');
    return 1;
  }
  if (ticket) {
    for (const old of await previewCopies(ticket)) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
    let rc = 0;
    for (const { slug, id: sourceId, page, data } of edits) {
      const qs = await publishedQuestions(sourceId); // the FAQ loop is empty on a draft; a page with no published question shows none
      const shown = qs.length ? withStaticFaq(data, qs) : data;
      const { id } = await wp('POST', '/wp/v2/pages', { title: `${page.title.raw} (preview ${ticket})`, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, shown) });
      const back = await readPage(id);
      const ok = back.status === 'draft' && same(dataOf(back), shown) && inOrder(dataOf(back)) && back.template === page.template && back.comment_status === 'closed';
      console.log(`  PREVIEW ${JSON.stringify({ label: `Page: /${slug}/`, id, sourceId, url: `${SITE}/?page_id=${id}&preview=true`, ok })}`);
      if (!ok) rc = 1;
    }
    return rc;
  }
  fs.mkdirSync(snapshots, { recursive: true });
  for (const { id, page, data, already } of edits) {
    if (already) continue;
    // never over an earlier snapshot: a second run would otherwise replace the way back with the new order
    if (!fs.existsSync(`${snapshots}/page-${id}.json`)) fs.writeFileSync(`${snapshots}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
    if (!(await writeData(id, data, 'in order'))) return 1;
  }
  return 0;
}

/** Writes a live page's Elementor data, and nothing else, and reads it back. */
async function writeData(id, data, done) {
  await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(data) } });
  const back = await readPage(id);
  const ok = back.status === 'publish' && same(dataOf(back), data);
  console.log(`  => page ${id} /${back.slug}/ status ${back.status}, ${ok ? done : 'DIFFERS after save'}`);
  return ok;
}

/** The best platforms page's links (editLinks()): a draft copy, or the live page in place. */
async function links({ preview: ticket, snapshots, restore }) {
  const id = LIVE[GUIDE];
  const file = `${snapshots || restore}/page-${id}-links.json`;
  if (restore) return (await writeData(id, JSON.parse(JSON.parse(fs.readFileSync(file, 'utf8'))._elementor_data), 'restored')) ? 0 : 1;
  const c = content().pages[GUIDE];
  const page = await readPage(id);
  const r = editLinks(dataOf(page), c);
  if (page.slug !== GUIDE || page.status !== 'publish') r.problems.push(`expected the published page /${GUIDE}/, found /${page.slug}/ (${page.status})`);
  if (!ticket) {
    for (const [, u] of c.links) {
      const p = await findPage(u.replace(/\//g, ''));
      if (!p || p.status !== 'publish') r.problems.push(`${u} is not published yet`);
    }
  }
  console.log(`${id} /${GUIDE}/: ${r.problems.length ? 'PROBLEM' : r.changed ? `its line of links names ${c.links.length} pages` : 'already has these links'}`);
  for (const p of r.problems) console.log('  ! ' + p);
  if (r.problems.length) return 1;
  if (!ticket) {
    if (!r.changed) return 0;
    fs.mkdirSync(snapshots, { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
    return (await writeData(id, r.data, 'linked')) ? 0 : 1;
  }
  for (const old of (await previewCopies(ticket)).filter((p) => p.title.raw === `${page.title.raw} (preview ${ticket})`)) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
  const qs = await publishedQuestions(id);
  const shown = qs.length ? withStaticFaq(r.data, qs) : r.data;
  const made = await wp('POST', '/wp/v2/pages', { title: `${page.title.raw} (preview ${ticket})`, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, shown) });
  const back = await readPage(made.id);
  const ok = back.status === 'draft' && same(dataOf(back), shown) && back.comment_status === 'closed';
  console.log(`  PREVIEW ${JSON.stringify({ label: `Page: ${page.title.raw} (three new links)`, id: made.id, sourceId: id, url: `${SITE}/?page_id=${made.id}&preview=true`, ok })}`);
  return ok ? 0 : 1;
}

async function questions(only) {
  const ids = { [HOWTO.path]: HOWTO.page };
  for (const s of Object.keys(content().pages)) ids[`/${s}/`] = ((await findPage(s)) || {}).id;
  console.log(JSON.stringify(bankWrites(ids).filter((x) => !only || only.includes(x.args.ownerPath.replace(/\//g, ''))), null, 1));
  return Object.values(ids).every(Boolean) ? 0 : 1;
}

/** Exported for the test, which runs it against a stand-in for fetch. */
export async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'questions', 'apply', 'check', 'layout', 'links'].includes(cmd)) {
    console.error('usage: omni-platform-pages.mjs plan | preview --ticket <id> [--only <slug,...>] | questions [--only <slug,...>] | apply --snapshots <dir> [--date "<d Month yyyy>"] [--only <slug,...>] | check [--only <slug,...>] | links --preview <ticket> | links --snapshots <dir> | links --restore <dir> | layout --preview <ticket> | layout --snapshots <dir> [--date "<d Month yyyy>"] | layout --restore <dir>');
    return 2;
  }
  const only = arg('--only').split(',').filter(Boolean);
  const unknown = only.filter((x) => !(x in content().pages));
  if (unknown.length) throw new Error(`no such page: ${unknown.join(', ')}`);
  if (cmd === 'questions') return questions(only.length ? only : null);
  const ticket = arg('--ticket');
  const dir = arg('--snapshots');
  if (cmd === 'layout' || cmd === 'links') {
    const o = { preview: arg('--preview'), snapshots: dir, restore: arg('--restore'), updated: arg('--date') };
    if ([o.preview, o.snapshots, o.restore].filter(Boolean).length !== 1) throw new Error(`${cmd} needs one of --preview <ticket>, --snapshots <dir> or --restore <dir>`);
    return cmd === 'layout' ? layout(o) : links(o);
  }
  if (cmd === 'preview' && !ticket) throw new Error('preview needs --ticket <id>');
  if (cmd === 'apply' && !dir) throw new Error('apply needs --snapshots <dir>');
  const template = await readPage(TEMPLATE_PAGE);
  const opts = { updated: arg('--date') || longDate(), only: only.length ? only : null, faq: cmd === 'preview' ? { preview: true } : { sectionId: await faqSectionId() } };
  if (cmd === 'plan') return plan(template, opts);
  if (cmd === 'preview') return preview(template, opts, ticket);
  if (cmd === 'apply') return apply(template, opts, dir);
  return check(template, opts);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('omni-platform-pages: ' + e.message);
      process.exit(1);
    }
  );
}
