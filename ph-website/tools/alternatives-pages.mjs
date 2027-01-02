// node ph-website/tools/alternatives-pages.mjs : the Elementor side of the alternatives pages (22 Dec 2026, ticket HcHIMgZgTx5jDSk62EVT;
// ph-website/README.md -> "Alternatives pages: the answer first, then the options by layer").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com. All text
// comes from snippet 10063 alternatives.php (tools/alt-content.php); the tool holds none.
//   1. New pages /criteo-alternative/ and /onq-vs-broadsign/, on the layout and styles of /broadsign-alternative/ (page 10927).
//   2. /broadsign-alternative/, /onq-digital-alternative/, /fusion-signage-alternative/, /engagis-alternative/: a new H1, answer, button
//      and alternatives table above their head to head, which is not changed; "Also compare" lists every other page; "Last updated" moves
//      to the end (the site's one hero pattern); the SEOPress title and description become the buyer's search.
//   3. The guide /best-retail-media-platforms/ (scheduled for 1 January 2027): a line linking the two new pages before its last button.
//      Its status and date are never sent.
// The questions come only from the question bank. A new page shows the FAQ section ("PH FAQ section" template) only once it has published
// ph_faq entries; until then it has no Questions section. The four live pages already show theirs.
//
//   plan                              what would change (reads only)
//   factcheck                         the statements about other vendors that a fact check in another run must pass before `apply`
//   preview --ticket <id> [--only <slug>]   the two new pages as drafts, and a draft copy of each changed page titled "... (preview <id>)"
//   apply --snapshots <dir> --fact-check <file> [--date "<j F Y>"]     deploy; then trashes this ticket's preview copies
//   faq --snapshots <dir>             after the questions are approved: adds the FAQ section to a new page that has published entries
//   check                             exit 0 when the live site carries all of it
// The pure builders are exported for tests/alternatives-pages.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { esc, longDate, visibleText } from './onq-comparison-pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const TICKET = 'HcHIMgZgTx5jDSk62EVT';
export const BUILD_RUN = 'build-' + TICKET; // the start of every build run's id: a build wrote the statements, so it cannot also check them
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
export const GUIDE_PAGE = 11270; // /best-retail-media-platforms/
export const EXISTING = { 'broadsign-alternative': 10927, 'onq-digital-alternative': 11200, 'fusion-signage-alternative': 11234, 'engagis-alternative': 11246 };
export const NEW_PAGES = ['criteo-alternative', 'onq-vs-broadsign'];
const ID = (n) => 'a17e0' + n.toString(16).padStart(2, '0'); // this ticket's element ids, fixed, so a rebuild makes the same data
export const IDS = { answer: ID(1), cta: ID(2), h2: ID(3), table: ID(4), headH2: ID(5), updated: ID(6), also: ID(7), guide: ID(8), end: ID(9) };
export const TABLE_CSS =
  '.ph-alt-t tbody th{width:16%}.ph-alt-t td:nth-child(2){width:15%}.ph-alt-t a,.ph-cmp-also a{text-transform:none!important}' +
  '.ph-alt-src{display:block;margin-top:6px;font-size:14px;color:#5A6479}.ph-alt-src a{font:inherit;color:inherit;text-transform:none!important;text-decoration:underline;overflow-wrap:anywhere}' +
  '.ph-alt-t th a{font:inherit}' +
  '@media (max-width:767px){.ph-alt-t tbody th,.ph-alt-t td:nth-child(2){width:auto}}';

const clone = (x) => JSON.parse(JSON.stringify(x));
const widget = (id, widgetType, settings) => ({ id, elType: 'widget', widgetType, settings, elements: [] });
const heading = (id, title, header_size = 'h2') => widget(id, 'heading', { title, header_size });
const html = (e) => (e.settings || {}).html || '';
const link = (label, href) => `<a href="${href}" style="text-transform:none">${esc(label)}</a>`;

/** The alternatives text, from the snippet. */
export function altContent() {
  return JSON.parse(execFileSync('php', [path.join(here, 'alt-content.php')], { encoding: 'utf8' }));
}

/** "Source: a, b, 14 December 2026": visible links to the pages a statement about another vendor comes from. */
export function sourceHtml(src, checked) {
  if (!src || !src.length) return '';
  const links = src.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="nofollow noopener">${esc(s.label)}</a>`).join(', ');
  return `<span class="ph-alt-src">Source: ${links}${checked ? ', ' + esc(checked) : ''}</span>`;
}

/** A page's opening answer; the sources of a sentence about another vendor follow it, with the day they were read. */
export const answerHtml = (page) => `<p>${esc(page.answer)}</p>${sourceHtml(page.answer_src, page.answer_read)}`;

const scroll = (label, table, note) =>
  `<div class="ph-cmp-scroll" role="region" aria-label="${esc(label)}" tabindex="0">${table}</div><p class="ph-cmp-note">${esc(note)}</p>`;

/** The alternatives by layer. A vendor with a page here links to it from its name; every other vendor's row shows its source. */
export function altTableHtml(page, labels) {
  const [layer, what, choose] = labels.cols;
  const rows = page.rows
    .map((r) => {
      const name = r.path && r.option === r.name ? link(r.option, r.path) : esc(r.option);
      return `<tr><th scope="row">${name}</th><td data-label="${esc(layer)}">${esc(r.layer)}</td><td data-label="${esc(what)}">${esc(r.what)}${sourceHtml(r.src, r.checked)}</td><td data-label="${esc(choose)}">${esc(r.choose)}</td></tr>`;
    })
    .join('');
  const head = `<thead><tr><th scope="col">Option</th>${labels.cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>`;
  return `<style>${TABLE_CSS}</style>` + scroll(page.table_h2, `<table class="ph-cmp-t ph-alt-t">${head}<tbody>${rows}</tbody></table>`, labels.note);
}

/** The three-column head to head of /onq-vs-broadsign/. */
export function headToHeadHtml(h) {
  const rows = h.rows
    .map((r) => `<tr><th scope="row">${esc(r.topic)}</th>` + r.cells.map((c, i) => `<td data-label="${esc(h.cols[i])}">${esc(c.text)}${sourceHtml(c.src, c.checked)}</td>`).join('') + '</tr>')
    .join('');
  return scroll(h.h2, `<table class="ph-cmp-t"><thead><tr><td></td>${h.cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`, h.note);
}

const alsoHtml = (page) => `<p class="ph-cmp-also">Also compare: ${Object.entries(page.also).map(([l, u]) => link(l, u.replace(SITE, ''))).join(', ')}</p>`;
const updatedHtml = (date) => `<p class="ph-cmp-updated">Last updated ${esc(date)}</p>`;

/**
 * "Last updated" in its own container after the main one: the hero pattern keeps the date out of the container that holds the H1. The two
 * containers' padding is set so the date sits as close to the closing button as the elements above it do to each other.
 */
export function withEnd(box, updated, endId, updatedId) {
  const pad = { ...clone(box.settings.padding || { unit: 'px', right: '20', left: '20' }), isLinked: false };
  box.settings.padding = { ...pad, bottom: '20' };
  return { id: endId, elType: 'container', settings: { ...clone(box.settings), padding: { ...pad, top: '0', bottom: '80' } }, elements: [widget(updatedId, 'text-editor', { editor: updated })], isInner: false };
}

/** A static rendering of questions for a preview draft: the loop shows nothing on a draft, and proposed questions are not published. */
export function faqPreviewHtml(questions) {
  const text = (s) => esc(s).replace(/\[([^\]]+)\]\((\/[^)\s]*|https:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
  return '<div class="ph-cmp-faq">' + questions.map((q, i) => `<details id="faq-${i + 1}"><summary>${esc(q.question)}</summary><p>${text(q.answer)}</p></details>`).join('') + '</div>';
}

/** The template page's parts a new page is built from. */
function templateParts(data) {
  const box = data && data[0];
  const els = (box && box.elements) || [];
  const table = els.find((e) => e.id === '104161a');
  const button = els.find((e) => e.id === '03b36a2');
  const faq = els.find((e) => e.widgetType === 'template');
  const mount = els.find((e) => /id="ph-rmp-guide-link"/.test(html(e)));
  const problems = [];
  if (!box || box.elType !== 'container') problems.push('template: no top container');
  if (!table || !html(table).includes('</style>')) problems.push('template: no table widget 104161a with its <style>');
  if (!button) problems.push('template: no button widget 03b36a2');
  if (!faq) problems.push('template: no FAQ section template widget');
  if (!mount) problems.push('template: no guide link mount');
  return { box, table, button, faq, mount, problems };
}

/**
 * A new page's Elementor data. faq: null (no Questions section), 'loop' (the FAQ section template) or an array of questions (a preview's
 * static rendering). Returns { data, problems }.
 */
export function buildNewPage(templateData, alt, slug, updated, faq = null) {
  const t = templateParts(templateData);
  if (t.problems.length) return { data: null, problems: t.problems };
  const page = alt.pages[slug];
  const root = 'a17e' + (NEW_PAGES.indexOf(slug) + 1) + '00';
  let n = 0;
  const id = () => 'a17e' + (NEW_PAGES.indexOf(slug) + 1) + (++n).toString(16).padStart(2, '0');
  const cta = () => widget(id(), 'button', { ...clone(t.button.settings), text: alt.labels.cta[0], link: { ...t.button.settings.link, url: alt.labels.cta[1] } });
  const baseCss = html(t.table).slice('<style>'.length, html(t.table).indexOf('</style>'));
  const css = `<style>${baseCss}.elementor-element-${root} .elementor-heading-title{text-transform:none!important}</style>`;
  const els = [heading(id(), page.h1, 'h1'), widget(id(), 'text-editor', { editor: answerHtml(page) }), cta()];
  if (page.head) els.push(heading(id(), page.head.h2), widget(id(), 'html', { html: css + headToHeadHtml(page.head) }));
  els.push(heading(id(), page.table_h2), widget(id(), 'html', { html: (page.head ? '' : css) + altTableHtml(page, alt.labels) }));
  for (const s of page.sections) {
    els.push(heading(id(), s.h2), widget(id(), 'text-editor', { editor: '<ul>' + s.items.map((i) => `<li>${esc(i.text)}${sourceHtml(i.src, i.checked)}</li>`).join('') + '</ul>' }));
  }
  if (Array.isArray(faq)) els.push(heading(id(), 'Questions'), widget(id(), 'html', { html: faqPreviewHtml(faq) }));
  else if (faq === 'loop') els.push({ ...clone(t.faq), id: id(), settings: { ...clone(t.faq.settings), _element_cache: 'no' } });
  els.push(widget(id(), 'html', { html: alsoHtml(page) }), clone(t.mount), cta());
  const box = { id: root, elType: 'container', settings: clone(t.box.settings), elements: els, isInner: false };
  const end = withEnd(box, updatedHtml(updated), id(), id());
  return { data: [box, end], problems: [] };
}

/** One of the four live comparison pages with the new top. Idempotent: this ticket's own elements are taken out and put back. */
export function editTop(alt, slug, data, updated) {
  const out = clone(data);
  const page = alt.pages[slug];
  const box = out[0] || {};
  const problems = out.length === 1 || (out.length === 2 && out[1].id === IDS.end) ? [] : [`${slug}: expected one container`];
  const mine = new Set(Object.values(IDS));
  const was = (((out[1] || {}).id === IDS.end && out[1].elements) || []).find((e) => e.id === IDS.updated);
  const els = (box.elements || []).filter((e) => !mine.has(e.id) && !/class="ph-cmp-also"/.test(html(e)));
  const h1 = els.filter((e) => e.widgetType === 'heading' && e.settings.header_size === 'h1');
  const upd = els.find((e) => /class="ph-cmp-updated"/.test((e.settings || {}).editor || ''));
  const button = [...els].reverse().find((e) => e.widgetType === 'button');
  const mount = els.findIndex((e) => /id="ph-rmp-guide-link"/.test(html(e)));
  if (h1.length !== 1 || els[0] !== h1[0]) problems.push(`${slug}: expected the page to start with its one H1`);
  if (!upd && !was) problems.push(`${slug}: no Last updated line`);
  if (!button || els[els.length - 1] !== button) problems.push(`${slug}: the last element is not the closing button`);
  if (mount < 0) problems.push(`${slug}: no guide link mount`);
  if (problems.length) return { data: null, problems };
  els.splice(mount, 0, widget(IDS.also, 'html', { html: alsoHtml(page) }));
  h1[0].settings.title = page.h1;
  const rest = els.slice(1).filter((e) => e !== upd);
  const date = updated ? updatedHtml(updated) : (was || upd).settings.editor;
  box.elements = [
    h1[0],
    widget(IDS.answer, 'text-editor', { editor: answerHtml(page) }),
    widget(IDS.cta, 'button', clone(button.settings)),
    heading(IDS.h2, page.table_h2),
    widget(IDS.table, 'html', { html: altTableHtml(page, alt.labels) }),
    heading(IDS.headH2, page.head_h2),
    ...rest,
  ];
  return { data: [box, withEnd(box, date, IDS.end, IDS.updated)], problems };
}

/** The guide with a line linking the two new pages, before its last button. */
export function editGuide(alt, data) {
  const out = clone(data);
  const box = out[0] || {};
  const els = (box.elements || []).filter((e) => e.id !== IDS.guide);
  if (!els.length || els[els.length - 1].widgetType !== 'button') return { data: null, problems: ['guide: the last element is not the closing button'] };
  const also = Object.fromEntries(NEW_PAGES.map((s) => [alt.pages[s].label, `/${s}/`]));
  els.splice(els.length - 1, 0, widget(IDS.guide, 'html', { html: alsoHtml({ also }) }));
  box.elements = els;
  return { data: out, problems: [] };
}

/** A preview copy's data with the FAQ section shown as text (the loop is empty on a draft). */
export function withStaticFaq(data, questions) {
  const out = clone(data);
  out[0].elements = out[0].elements.flatMap((e) =>
    e.widgetType === 'template' ? [heading('a17e0f1', 'Questions'), widget('a17e0f2', 'html', { html: faqPreviewHtml(questions) })] : [e]
  );
  return out;
}

/**
 * What stops `apply`: a statement about another vendor without a pass from a run other than the build. The file is what `factcheck`
 * prints, filled in: { model, runId, checks: [{ vendor, statement, layer, choose, lines, result: "pass" | "fail", urls: [every source read],
 * how, note }] }. There is one check per 'verify' vendor and one per page's answer (vendor "answer:<slug>"); a pass covers its statement,
 * its layer, its "Choose it when" and every one of its lines, so a sentence missing from the file, or reworded since, is refused.
 */
export function factCheckProblems(verify, file) {
  if (!file || !Array.isArray(file.checks)) return ['no fact check: run `factcheck`, check each statement against its sources in this run, and pass the result with --fact-check <file>'];
  const out = [];
  if (!/^claude-opus-|^claude-fable-/.test(file.model || '')) out.push('the fact check names no Claude Opus (or above) model');
  if (!file.runId || file.runId.startsWith(BUILD_RUN)) out.push('the fact check must come from a run other than the build');
  for (const v of verify) {
    const c = file.checks.find((x) => x.vendor === v.vendor);
    if (!c || c.result !== 'pass') out.push(`${v.name}: ${c ? c.result + (c.note ? ' (' + c.note + ')' : '') : 'not checked'}`);
    else if (['statement', 'layer', 'choose', 'lines'].some((k) => !same(c[k], v[k]))) out.push(`${v.name}: the text checked is not the text on the page`);
    else for (const u of v.urls) if (!(c.urls || []).includes(u)) out.push(`${v.name}: source not read: ${u}`);
  }
  return out;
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

function pageMeta(page, data, seo) {
  const meta = {};
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return seo ? { ...meta, _seopress_titles_title: seo.title, _seopress_titles_desc: seo.meta } : meta;
}

async function findNew(slug) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft,publish&per_page=100&slug=${slug}`);
  return found.find((p) => p.slug === slug || p.generated_slug === slug) || null;
}
async function entriesOf(pageId) {
  const r = await wp('GET', `/ph-faq/v1/entries?owner_page_id=${pageId}`);
  return (Array.isArray(r) ? r : r.entries || []).filter((e) => e.status === 'publish');
}
async function previewCopies(ticket) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
  return found.filter((p) => p.title.raw.endsWith(`(preview ${ticket})`));
}
/** The bank's questions this ticket proposed, for the previews. */
export function proposedQuestions() {
  return JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'alternatives-questions.json'), 'utf8')).questions;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'factcheck', 'preview', 'apply', 'faq', 'check'].includes(cmd)) {
    console.error('usage: alternatives-pages.mjs plan | factcheck | preview --ticket <id> [--only <slug>] | apply --snapshots <dir> --fact-check <file> [--date "<j F Y>"] | faq --snapshots <dir> | check');
    return 2;
  }
  const alt = altContent();
  if (cmd === 'factcheck') {
    console.log(JSON.stringify({ model: '', runId: '', checks: alt.verify.map((v) => ({ ...v, result: '', how: '', note: '' })) }, null, 2));
    return 0;
  }
  let rc = 0;
  const bad = (m) => {
    console.log('  ! ' + m);
    rc = 1;
  };
  const updated = arg('--date') || longDate();
  const dir = arg('--snapshots');
  if (cmd === 'apply' || cmd === 'faq') {
    if (!dir) throw new Error(`${cmd} needs --snapshots <dir>`);
    fs.mkdirSync(dir, { recursive: true });
  }
  if (cmd === 'apply') {
    const f = arg('--fact-check');
    const stop = factCheckProblems(alt.verify, f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null);
    if (stop.length) {
      stop.forEach(bad);
      console.log('Nothing was written.');
      return 1;
    }
  }
  const snapshot = (p) => fs.writeFileSync(`${dir}/page-${p.id}.json`, JSON.stringify({ id: p.id, status: p.status, title: p.title.raw, modified_gmt: p.modified_gmt, seo: [p.meta._seopress_titles_title, p.meta._seopress_titles_desc], _elementor_data: p.meta._elementor_data }));
  const say = (made, label, sourceId, ok) => console.log(`  PREVIEW ${JSON.stringify({ label, id: made.id, sourceId, url: `${SITE}/?page_id=${made.id}&preview=true`, status: made.status, comments: made.comment_status, same: ok })}`);

  // Every edit is worked out before the first write, so a page that is not as expected stops the run with the site unchanged.
  const template = await readPage(TEMPLATE_PAGE);
  const edits = [];
  if (cmd !== 'faq') {
    for (const [slug, id] of Object.entries(EXISTING)) {
      const page = id === TEMPLATE_PAGE ? template : await readPage(id);
      const r = editTop(alt, slug, dataOf(page), cmd === 'apply' || cmd === 'preview' ? updated : '');
      edits.push({ id, slug, page, seo: alt.pages[slug], ...r });
    }
    const guide = await readPage(GUIDE_PAGE);
    edits.push({ id: GUIDE_PAGE, slug: 'best-retail-media-platforms', page: guide, seo: null, ...editGuide(alt, dataOf(guide)) });
  }
  const only = cmd === 'preview' ? arg('--only') : ''; // remake one draft and leave the others' ids alone
  if (only) edits.splice(0, edits.length, ...edits.filter((e) => e.slug === only));
  const news = [];
  for (const slug of NEW_PAGES.filter((s) => !only || s === only)) {
    const page = await findNew(slug);
    const live = page ? await entriesOf(page.id) : [];
    const faq = cmd === 'preview' ? proposedQuestions().filter((q) => q.ownerPath === `/${slug}/`) : live.length ? 'loop' : null;
    const old = page && cmd !== 'apply' && cmd !== 'preview' ? (JSON.stringify(dataOf(await readPage(page.id))).match(/Last updated ([^<]+)</) || [])[1] : '';
    news.push({ slug, page, entries: live.length, faq, ...buildNewPage(dataOf(template), alt, slug, old || updated, faq) });
  }
  for (const e of [...edits, ...news]) for (const p of e.problems) bad(p);
  if (rc) return rc;

  for (const n of news) {
    console.log(`/${n.slug}/: ${n.page ? `page ${n.page.id}, status ${n.page.status}` : 'not on the site yet'}; published questions ${n.entries}`);
    if (cmd === 'check') {
      const ok = n.page && n.page.status === 'publish' && same(dataOf(await readPage(n.page.id)), n.data);
      console.log(ok ? '  OK' : '  MISSING: not published with the snippet text (if its questions were approved since, run `faq`)');
      if (!ok) rc = 1;
    }
    const seo = alt.pages[n.slug];
    if (cmd === 'preview') {
      if (n.page && n.page.status !== 'draft') throw new Error(`/${n.slug}/ is ${n.page.status}; a build never changes a live page`);
      // A REST write does not clear Elementor's element cache, so an existing draft is deleted and made again rather than updated.
      if (n.page) await wp('DELETE', `/wp/v2/pages/${n.page.id}?force=true`);
      const made = await wp('POST', '/wp/v2/pages', { title: seo.h1, slug: n.slug, status: 'draft', template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: pageMeta(template, n.data, seo) });
      const back = await readPage(made.id);
      const ok = same(dataOf(back), n.data) && back.status === 'draft' && back.comment_status === 'closed';
      say(back, 'New page: ' + seo.h1, undefined, ok);
      const stale = proposedQuestions().filter((q) => q.ownerPath === `/${n.slug}/` && q.ownerPageId !== back.id);
      if (stale.length) console.log(`  ! the bank's questions for /${n.slug}/ still name page ${stale[0].ownerPageId}: set ownerPageId ${back.id} on ${stale.map((q) => q.id).join(', ')} and in data/alternatives-questions.json`);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply' || (cmd === 'faq' && n.faq === 'loop')) {
      if (!n.page) throw new Error(`no draft /${n.slug}/ to publish; run preview first`);
      snapshot(await readPage(n.page.id));
      await wp('POST', `/wp/v2/pages/${n.page.id}`, { ...(cmd === 'apply' ? { status: 'publish', slug: n.slug, comment_status: 'closed', ping_status: 'closed' } : {}), meta: pageMeta(template, n.data, seo) });
      const back = await readPage(n.page.id);
      const ok = back.status === 'publish' && back.slug === n.slug && same(dataOf(back), n.data);
      console.log(`  => page ${back.id} ${back.status} at ${back.link}, data ${ok ? 'equal to the built page' : 'DIFFERS'}`);
      if (!ok) throw new Error(`/${n.slug}/ is not as built; stopped before changing the pages that link to it (snapshots in ${dir})`);
    }
  }
  for (const e of edits) {
    const live = dataOf(e.page);
    console.log(`${e.id} /${e.slug}/, status ${e.page.status}, modified ${e.page.modified_gmt}: ${same(live, e.data) ? 'already carries the edit' : 'changes'}`);
    if (cmd === 'check') {
      const ok = same(live, e.data) && (!e.seo || e.page.meta._seopress_titles_title === e.seo.title);
      console.log(ok ? '  OK' : '  MISSING');
      if (!ok) rc = 1;
    }
    if (cmd === 'preview') {
      const ticket = arg('--ticket');
      if (!ticket) throw new Error('preview needs --ticket <id>');
      const name = e.seo ? e.seo.h1 : e.page.title.raw;
      const title = `${name} (preview ${ticket})`;
      for (const old of (await previewCopies(ticket)).filter((p) => p.title.raw === title)) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
      const live10 = e.seo ? (await entriesOf(e.id)).map((x) => ({ question: x.question, answer: x.answer_md || x.answer })) : [];
      const data = e.seo ? withStaticFaq(e.data, [...live10, ...proposedQuestions().filter((q) => q.ownerPath === `/${e.slug}/`)]) : e.data;
      const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: e.page.template, comment_status: 'closed', ping_status: 'closed', meta: pageMeta(e.page, data, e.seo) });
      const back = await readPage(made.id);
      const ok = same(dataOf(back), data) && back.status === 'draft' && back.comment_status === 'closed';
      say(back, 'Page: ' + name, e.id, ok);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply') {
      snapshot(e.page);
      const meta = { _elementor_data: JSON.stringify(e.data), ...(e.seo ? { _seopress_titles_title: e.seo.title, _seopress_titles_desc: e.seo.meta } : {}) };
      await wp('POST', `/wp/v2/pages/${e.id}`, { ...(e.seo ? { title: e.seo.h1 } : {}), meta });
      const back = await readPage(e.id);
      const ok = same(dataOf(back), e.data) && back.status === e.page.status && back.date === e.page.date;
      console.log(`  => ${ok ? 'applied; status and date unchanged' : 'DIFFERS after save'}`);
      if (!ok) rc = 1;
    }
  }
  if (cmd === 'apply' && rc === 0) {
    for (const p of await previewCopies(TICKET)) {
      await wp('DELETE', `/wp/v2/pages/${p.id}`);
      console.log(`  trashed preview draft ${p.id} "${p.title.raw}"`);
    }
  }
  return rc;
}

export { visibleText };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('alternatives-pages: ' + e.message);
      process.exit(1);
    }
  );
}
