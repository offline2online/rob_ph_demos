// node ph-website/tools/security-pages.mjs : the security point on every comparison page (24 Dec 2026, ticket CxXjJCQ1xd1Wp6LxGYyW;
// ph-website/README.md -> "Cyber security as a core selling point").
//
// The words come from the snippet files (security-claim.php, through comparison.php, alternatives.php and omni-platforms.php); this tool holds
// none. It changes only the widgets that carry them, on each page's own current Elementor data, over the WordPress REST API as the ph-mcp user
// (PH_WP_MCP_AUTH, never printed). personalisationhub.com only. /digital-signage/ has its own tool, signage-answers-pages.mjs.
//   1. The four comparison pages: the opening answer and the table of alternatives, the first line of "When Personalisation Hub suits better",
//      the "Security and hosting" row (first in the side by side), and the mirror line of "When <vendor> may suit better".
//      Since 2 Jan 2027 (ticket 9z2TCoDkAvHJ7785fnRx) also the paragraph under "Personalisation Hub vs <vendor>" where the page has a 'category'
//      sentence, and the sources and date of every row and line that has its own.
//   2. /criteo-alternative/ and /onq-vs-broadsign/, built again from alternatives.php as their own tool does.
//   3. The four omnichannel alternatives pages and the best platforms page: the Personalisation Hub row.
//   4. The 2027 guide: the Personalisation Hub row and section. Its status, date and "Last updated" are never sent.
//
//   plan                              what would change (reads only)
//   factcheck                         the statements a fact check in another run must pass before `apply` (also covers /digital-signage/)
//   preview --ticket <id> [--only <slug>,<slug>]   a draft copy of each page, titled "... (preview <id>)"; never a live page
//   apply --snapshots <dir> --fact-check <file> [--date "<j F Y>"] [--only <slug>,<slug>] [--ticket <id>]     DEPLOY ONLY; then trashes that ticket's preview copies (default: this one's)
//   check                             exit 0 when the site carries all of it
// The pure builders are exported for tests/security-pages.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { esc, longDate, content as cmpContent } from './onq-comparison-pages.mjs';
import { altContent, buildNewPage, editTop, editGuide, factCheckProblems, sourceHtml, withStaticFaq, EXISTING, IDS, GUIDE_PAGE, TEMPLATE_PAGE } from './alternatives-pages.mjs';
import { buildGuidePage } from './retail-media-guide-pages.mjs';
import { content as omniContent, tableHtml as omniTable } from './omni-platform-pages.mjs';

const SITE = 'https://personalisationhub.com';
export const TICKET = 'CxXjJCQ1xd1Wp6LxGYyW';
export const GUIDE = 'best-retail-media-platforms';
export const NEW = { 'criteo-alternative': 11786, 'onq-vs-broadsign': 11787 };
export const OMNI = { 'dynamic-yield-alternatives': 11742, 'emarsys-alternatives': 11743, 'moengage-alternatives': 11744, 'salesforce-marketing-cloud-alternatives': 11745, 'best-omnichannel-personalisation-platforms': 11746 };
export const PAGES = { ...EXISTING, ...NEW, ...OMNI, [GUIDE]: GUIDE_PAGE };

const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const label = (u) => u.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '');

/** Everything the edits need, from the snippet files. */
export function texts() {
  const cmp = Object.fromEntries([...Object.keys(EXISTING), GUIDE].map((s) => [s, cmpContent(s)]));
  return { alt: altContent(), cmp, omni: omniContent().pages };
}

/** A competitor statement's sources as the page keeps them: addresses, or for Engagis the names of its pages (Requirements F2.3). */
const srcComment = (site, src) => (src[0].startsWith('/') ? `<!-- Source: ${src.map((p) => site + p).join(' ')} -->` : `<!-- Source: ${label(site)}, ${src.join('; ')} -->`);
const srcOf = (x) => x.vs_src || x.bs_src;

/** One comparison page's side by side table and its two lists, in the markup the pages were built with. */
export function headToHead(cmp) {
  const { content: c, def: d } = cmp;
  const shown = (x) => sourceHtml((x.links || []).map((url) => ({ url, label: label(url) })), x.read);
  const row = (r) =>
    `<tr><th scope="row">${esc(r.topic)}</th><td data-label="${esc(c.cols[0])}">${esc(r.ph)}</td><td data-label="${esc(c.cols[1])}">${srcComment(d.site, srcOf(r))}${esc(r.vs || r.bs)}${shown(r)}</td></tr>`;
  const ul = (items, src) => '<ul>' + items.map((s) => `<li>${src ? srcComment(d.site, srcOf(s)) : ''}${esc(s.text)}${src ? shown(s) : ''}</li>`).join('') + '</ul>';
  return {
    table: `<div class="ph-cmp-scroll" role="region" aria-label="${esc(c.table_h2)}" tabindex="0"><table class="ph-cmp-t"><thead><tr><td></td><th scope="col">${esc(c.cols[0])}</th><th scope="col">${esc(c.cols[1])}</th></tr></thead><tbody>${c.rows.map(row).join('')}</tbody></table></div><p class="ph-cmp-note">${esc(d.note)}</p>`,
    opening: c.category ? { text: esc([...c.opening, c.category.text].join(' ')), source: shown(c.category) } : null,
    lists: { [c.ph_suits_h2]: ul(c.ph_suits, false), [c.suits_h2]: ul(c.suits, true) },
  };
}

/** A widget's <style>, which stays as it is, then the new markup. */
const keepStyle = (old, html) => (old.includes('</style>') ? old.slice(0, old.indexOf('</style>') + 8) : '') + html;

/** One of the four comparison pages. */
export function editComparison(t, slug, data, updated) {
  const r = editTop(t.alt, slug, data, updated);
  if (r.problems.length) return r;
  const els = r.data[0].elements;
  const h = headToHead(t.cmp[slug]);
  const problems = [];
  const table = els.filter((e) => /<table class="ph-cmp-t">/.test((e.settings || {}).html || ''));
  if (table.length !== 1) problems.push(`${slug}: expected one side by side table, found ${table.length}`);
  else table[0].settings.html = keepStyle(table[0].settings.html, h.table);
  if (h.opening) {
    const first = els[els.findIndex((e) => e.id === IDS.headH2) + 1];
    const old = ((first || {}).settings || {}).editor || '';
    const note = (old.match(/^<p>(<!--.*?-->)?/) || [])[1] || ''; // the source comment some of these pages keep
    if (!old.startsWith(`<p>${note}${esc(t.cmp[slug].content.opening.join(' '))}`)) problems.push(`${slug}: no opening paragraph under its heading`);
    else first.settings.editor = `<p>${note}${h.opening.text}</p>${h.opening.source}`;
  }
  for (const [title, html] of Object.entries(h.lists)) {
    const at = els.findIndex((e) => e.widgetType === 'heading' && e.settings.title === title);
    const list = at < 0 ? null : els[at + 1];
    if (!list || !/^<ul>/.test((list.settings || {}).editor || '')) problems.push(`${slug}: no list under "${title}"`);
    else list.settings.editor = html;
  }
  return { data: problems.length ? null : r.data, problems };
}

/** One of the five omnichannel pages: its tables, and its date. */
export function editOmni(t, slug, data, updated) {
  const out = clone(data);
  const c = t.omni[slug];
  const els = out.flatMap((box) => box.elements || []); // the date has its own container at the end (ticket hMjTper8n7tl2AeG84Zq)
  const tables = els.filter((e) => /class="ph-cmp-t ph-omni-t"/.test((e.settings || {}).html || ''));
  const date = els.find((e) => /class="ph-cmp-updated"/.test((e.settings || {}).editor || ''));
  if (tables.length !== c.tables.length || !date) return { data: null, problems: [`${slug}: expected ${c.tables.length} tables and a Last updated line`] };
  tables.forEach((e, i) => (e.settings.html = omniTable(c, c.tables[i], keepStyle(e.settings.html, ''))));
  if (updated) date.settings.editor = `<p class="ph-cmp-updated">Last updated ${esc(updated)}</p>`;
  return { data: out, problems: [] };
}

/** The guide: its table and the Personalisation Hub section, as retail-media-guide-pages.mjs builds them. */
export function editGuidePage(t, data, template) {
  const built = buildGuidePage(template, t.cmp[GUIDE]);
  const out = editGuide(t.alt, data);
  if (built.problems.length || out.problems.length) return { data: null, problems: [...built.problems, ...out.problems] };
  for (const want of ['b7d0a08', 'b7d0a0c']) {
    const from = built.data[0].elements.find((e) => e.id === want);
    const to = out.data[0].elements.find((e) => e.id === want);
    if (!to) return { data: null, problems: [`guide: element ${want} not found`] };
    if (to.settings.html) to.settings.html = keepStyle(to.settings.html, from.settings.html.slice(from.settings.html.indexOf('</style>') + 8));
    else to.settings.editor = from.settings.editor;
  }
  return out;
}

/** Any page. updated: '' keeps its date. */
export function edit(t, slug, data, template, updated) {
  if (slug in EXISTING) return editComparison(t, slug, data, updated);
  if (slug in OMNI) return editOmni(t, slug, data, updated);
  if (slug === GUIDE) return editGuidePage(t, data, template);
  const old = (JSON.stringify(data).match(/Last updated ([^<]+)</) || [])[1] || '';
  const loop = JSON.stringify(data).includes('"widgetType":"template"');
  return buildNewPage(template, t.alt, slug, updated || old, loop ? 'loop' : null);
}

/** What a fact check in another run must pass: alternatives.php's own list (every opening answer changed) and what this ticket says of others. */
export function factCheckList(t) {
  const entry = (vendor, name, statement, urls) => ({ vendor, name, statement, layer: '', choose: '', lines: [], urls });
  const more = Object.keys(EXISTING).flatMap((slug) => {
    const c = t.cmp[slug].content;
    return [
      ...c.rows.filter((r) => r.links).map((r, i) => entry(i ? `row:${slug}:${r.topic}` : `security:${slug}`, `"${r.topic}" on /${slug}/`, r.vs || r.bs, r.links)),
      ...(c.category ? [entry(`category:${slug}`, `The category sentence on /${slug}/`, c.category.text, c.category.links)] : []),
      ...c.suits.filter((s) => s.links).map((s, i) => entry(`suits:${slug}:${i + 1}`, `"${c.suits_h2}" on /${slug}/`, s.text, s.links)),
      ...Object.entries(c.three_way || {}).map(([topic, x]) => entry(`three-way:${slug}:${topic}`, `"${topic}" on /onq-vs-broadsign/`, x.text, x.links)),
    ];
  });
  const { sections } = JSON.parse(execFileSync('php', [path.join(path.dirname(fileURLToPath(import.meta.url)), 'signage-content.php')], { encoding: 'utf8' }));
  const s = sections.find((x) => x.risks);
  s.risks.forEach((r, n) => more.push({ vendor: n ? `security:risk-${n + 1}` : 'security:risk', name: `The incident on /digital-signage/ (${r.label})`, statement: r.text, layer: '', choose: '', lines: [], urls: [r.url] }));
  return [...t.alt.verify, ...more];
}
export function stopsApply(list, file) {
  const out = factCheckProblems(list, file);
  if (file && /^build-/.test(String(file.runId || ''))) out.push('the fact check must come from a run other than the build');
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

function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  return { ...meta, _elementor_data: JSON.stringify(data) };
}
async function previewCopies(ticket) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
  return found.filter((p) => p.title.raw.endsWith(`(preview ${ticket})`) && p.status === 'draft');
}
async function publishedQuestions(pageId) {
  const r = await wp('GET', `/ph-faq/v1/entries?owner_page_id=${pageId}`);
  return (Array.isArray(r) ? r : r.entries || []).filter((e) => e.status === 'publish').map((e) => ({ question: e.question, answer: e.answer_md || e.answer }));
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'factcheck', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: security-pages.mjs plan | factcheck | preview --ticket <id> [--only <slug>,<slug>] | apply --snapshots <dir> --fact-check <file> [--date "<j F Y>"] [--only <slug>,<slug>] [--ticket <id>] | check');
    return 2;
  }
  const t = texts();
  const list = factCheckList(t);
  if (cmd === 'factcheck') {
    console.log(JSON.stringify({ model: '', runId: '', checks: list.map((v) => ({ ...v, result: '', how: '', note: '' })) }, null, 2));
    return 0;
  }
  const dir = arg('--snapshots');
  const ticket = arg('--ticket');
  if (cmd === 'preview' && !ticket) throw new Error('preview needs --ticket <id>');
  if (cmd === 'apply') {
    if (!dir) throw new Error('apply needs --snapshots <dir>');
    const stop = stopsApply(list, arg('--fact-check') ? JSON.parse(fs.readFileSync(arg('--fact-check'), 'utf8')) : null);
    if (stop.length) {
      stop.forEach((s) => console.log('  ! ' + s));
      console.log('Nothing was written.');
      return 1;
    }
    fs.mkdirSync(dir, { recursive: true });
  }
  // Every edit is worked out before the first write, so a page that is not as expected stops the run with the site unchanged.
  const updated = cmd === 'apply' || cmd === 'preview' ? arg('--date') || longDate() : '';
  const template = dataOf(await readPage(TEMPLATE_PAGE));
  const only = arg('--only').split(',').filter(Boolean);
  const unknown = only.filter((s) => !(s in PAGES));
  if (unknown.length) throw new Error('--only: no such page: ' + unknown.join(', '));
  const edits = [];
  for (const [slug, id] of Object.entries(PAGES)) {
    if (only.length && !only.includes(slug)) continue;
    const page = await readPage(id);
    edits.push({ slug, id, page, ...edit(t, slug, dataOf(page), template, updated) });
  }
  const problems = edits.flatMap((e) => e.problems);
  if (problems.length) {
    problems.forEach((p) => console.log('  ! ' + p));
    return 1;
  }
  const olds = cmd === 'preview' ? await previewCopies(ticket) : [];
  let rc = 0;
  for (const e of edits) {
    const already = same(dataOf(e.page), e.data);
    console.log(`${e.id} /${e.slug}/, status ${e.page.status}, modified ${e.page.modified_gmt}: ${already ? 'already carries the text' : cmd === 'check' ? 'MISSING' : 'changes'}`);
    if (cmd === 'check' && !already) rc = 1;
    if (cmd === 'preview') {
      const title = `${e.page.title.raw} (preview ${ticket})`;
      // The FAQ loop is empty on a draft: the copy shows the page's published questions as text.
      const data = e.slug in EXISTING ? withStaticFaq(e.data, await publishedQuestions(e.id)) : e.data;
      const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: e.page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(e.page, data) });
      const back = await readPage(made.id);
      const ok = same(dataOf(back), data) && back.status === 'draft' && back.comment_status === 'closed';
      console.log(`  PREVIEW ${JSON.stringify({ label: e.page.title.raw, slug: e.slug, id: back.id, sourceId: e.id, url: `${SITE}/?page_id=${back.id}&preview=true`, status: back.status, same: ok })}`);
      if (!ok) rc = 1;
      else for (const o of olds.filter((p) => p.title.raw === title)) await wp('DELETE', `/wp/v2/pages/${o.id}?force=true`);
    }
    if (cmd === 'apply' && !already) {
      const { page } = e;
      fs.writeFileSync(`${dir}/page-${e.id}.json`, JSON.stringify({ id: e.id, status: page.status, title: page.title.raw, modified_gmt: page.modified_gmt, _elementor_data: page.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${e.id}`, { meta: { _elementor_data: JSON.stringify(e.data) } });
      const back = await readPage(e.id);
      const ok = same(dataOf(back), e.data) && back.status === page.status && back.date === page.date;
      console.log(`  => ${ok ? 'applied; status and date unchanged' : 'DIFFERS after save'}`);
      if (!ok) return 1;
    }
  }
  if (cmd === 'apply') {
    for (const p of await previewCopies(ticket || TICKET)) {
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
      console.error('security-pages: ' + e.message);
      process.exit(1);
    }
  );
}
