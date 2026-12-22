// node ph-website/tools/omni-platform-pages.mjs : the Elementor side of the omnichannel personalisation alternatives (23 Dec 2026, ticket
// 3P41p97Ib8sk3PFBzyfH; ph-website/README.md -> "Omnichannel personalisation alternatives, the best platforms page and two how-tos").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com.
//   1. Five new pages, built from omni_pages() (snippet 10063 omni-platforms.php, read with tools/omni-content.php) on the layout of
//      /broadsign-alternative/ (page 10927): H1, the direct answer, Last updated, the table or tables (one card per row below 768px, a
//      source link in every row), Try Free with AWS, Keep it or replace it?, the questions, the links, Try Free with AWS. A build makes
//      them as DRAFTS; the deploy publishes those same drafts (a draft keeps its id, which the question bank already holds).
//   2. The questions are the question bank's (data/omni-questions.json is what is proposed there): each page embeds the "PH FAQ section"
//      template, hidden by CSS until the page has an approved question. A preview shows the proposed questions as they will look.
//   3. /personalisation/ (3566): the band elementor/personalisation-howto.json (two answers as numbered steps) after "ph-omni-connect".
//      Its two questions join the page's own FAQ loop from the bank; the page's Elementor FAQ is not touched.
//
//   node ph-website/tools/omni-platform-pages.mjs plan                       what would change (reads only)
//   node ph-website/tools/omni-platform-pages.mjs preview --ticket <id> [--only <slug>]   the five drafts and a draft copy of 3566
//   node ph-website/tools/omni-platform-pages.mjs questions                  the question bank writes (upsert_site_question), as JSON
//   node ph-website/tools/omni-platform-pages.mjs apply --snapshots <dir> [--date "24 December 2026"]   DEPLOY ONLY: publishes the five
//        drafts, then adds the band to 3566's own current data (snapshotted), then trashes the preview copy of 3566
//   node ph-website/tools/omni-platform-pages.mjs check                      exit 0 when the live site carries all of it
// The pure builders are exported for tests/omni-platform-pages.test.mjs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, visibleText, longDate } from './onq-comparison-pages.mjs';
import { SECTION_TITLE } from './faq-entries.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const TICKET = '3P41p97Ib8sk3PFBzyfH';
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
export const HOWTO = JSON.parse(fs.readFileSync(path.join(here, '..', 'elementor', 'personalisation-howto.json'), 'utf8'));
export const QUESTIONS = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'omni-questions.json'), 'utf8'));

/** The five pages' text, from the snippet. */
export function content() {
  return JSON.parse(execFileSync('php', [path.join(here, 'omni-content.php')], { encoding: 'utf8' }));
}

const link = (label, href) => `<a href="${href}" style="text-transform:none">${esc(label)}</a>`;
const joinAnd = (a) => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
export const OMNI_CSS = (box) =>
  `.elementor-element-${box} .elementor-heading-title{text-transform:none!important}.elementor-element-${box} a{text-transform:none!important}` +
  '.ph-omni-t{min-width:960px}.ph-omni-t tbody th{width:17%}.ph-omni-t td:last-child{width:14%}.ph-omni-t td a{font-size:14px;color:#0F7A9A;text-decoration:underline}' +
  '@media (max-width:767px){.ph-omni-t{min-width:0}.ph-omni-t tbody th,.ph-omni-t td:last-child{width:auto}}' +
  '.ph-faq-section:not(:has(details)){display:none}'; // no approved question yet: no empty "Questions" heading

/** One table; every cell has a data-label so it stacks on a phone, and the last column links to each source. */
export function tableHtml(c, t, style = '') {
  const head = '<thead><tr><td></td>' + c.cols.map((h) => `<th scope="col">${esc(h)}</th>`).join('') + '</tr></thead>';
  const row = (r) =>
    `<tr><th scope="row">${esc(r.name)}</th>` +
    [r.best, r.covers, r.store].map((x, i) => `<td data-label="${esc(c.cols[i])}">${esc(x)}</td>`).join('') +
    `<td data-label="${esc(c.cols[3])}">${Object.entries(r.src).map(([l, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(l)}</a>`).join(', ')}</td></tr>`;
  return `${style}<div class="ph-cmp-scroll" role="region" aria-label="${esc(t.h2)}" tabindex="0"><table class="ph-cmp-t ph-omni-t">${head}<tbody>${t.rows.map(row).join('')}</tbody></table></div>`;
}

/** The questions a page owns, in order. */
export const questionsOf = (p) => QUESTIONS.questions.filter((q) => q.ownerPath === p).sort((a, b) => a.order - b.order);

/** A bank answer (plain text, paragraphs on blank lines) as the FAQ loop prints it. */
const answerHtml = (a) => a.split(/\n{2,}/).map((x) => `<p>${esc(x)}</p>`).join('');

/**
 * One page's Elementor data on the template page's data (container settings, button, table and FAQ styles). index: 0-4, for its fixed
 * element ids. faq: {sectionId} embeds the FAQ section template; {preview: true} shows the proposed questions as static text.
 */
export function buildPage(templateData, c, index, { updated, faq }) {
  const problems = [];
  const box = templateData && templateData[0];
  const tw = (id) => (box && box.elements ? box.elements.find((e) => e.id === id) : null);
  const table = tw('104161a');
  const button = tw('03b36a2');
  if (!box || box.elType !== 'container') problems.push('template: no top container on page ' + TEMPLATE_PAGE);
  if (!table || !/<style>[\s\S]*<\/style>/.test((table.settings || {}).html || '')) problems.push('template: no table widget 104161a with its <style>');
  if (!button || button.widgetType !== 'button') problems.push('template: no button widget 03b36a2');
  if (!faq || (!faq.preview && !faq.sectionId)) problems.push(`no "${SECTION_TITLE}" template to embed`);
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
  const els = [h(c.h1, 'h1'), text(p(c.answer)), text(`<p class="ph-cmp-updated">Last updated ${esc(updated)}</p>`)];
  c.tables.forEach((t, i) => {
    els.push(h(t.h2));
    if (t.intro) els.push(text(p(t.intro)));
    els.push(w('html', { html: tableHtml(c, t, i ? '' : style) + (i === c.tables.length - 1 ? `<p class="ph-cmp-note">${esc(c.note)}</p>` : '') }));
  });
  els.push(cta());
  if (c.method) els.push(h(c.method_h2), text(p(c.method)));
  els.push(h(c.keep_h2));
  els.push(text(c.keep.map(p).join('') + p(c.adds_label) + '<ul>' + c.adds.map((a) => `<li>${esc(a)}</li>`).join('') + '</ul>' + p(c.data)));
  if (faq.preview) {
    els.push(h('Questions'), w('html', { html: '<div class="ph-cmp-faq">' + questionsOf(c.path).map((q) => `<details class="ph-faq-entry" id="faq-${q.order}"><summary>${esc(q.question)}</summary>${answerHtml(q.answer)}</details>`).join('') + '</div>' }));
  } else els.push(w('template', { template_id: String(faq.sectionId) }));
  const links = c.links.map(([l, u]) => link(l, u));
  els.push(w('html', { html: `<p class="ph-cmp-also">${c.also_label ? esc(c.also_label) + ' ' + joinAnd(links) + '.' : links.join('')}</p>` }));
  els.push(cta());
  return { data: [{ id: boxId, elType: 'container', settings: JSON.parse(JSON.stringify(box.settings)), elements: els, isInner: false }], problems };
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

/** The bank writes: upsert_site_question with no id (the bank gives its own), proposed, one owner page each. ids: path -> page id. */
export function bankWrites(ids) {
  return QUESTIONS.questions.map((q) => ({ tool: 'upsert_site_question', args: { ...q, ownerPageId: ids[q.ownerPath] || null, why: QUESTIONS.why } }));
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

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'questions', 'apply', 'check'].includes(cmd)) {
    console.error('usage: omni-platform-pages.mjs plan | preview --ticket <id> [--only <slug>] | questions | apply --snapshots <dir> [--date "<d Month yyyy>"] | check');
    return 2;
  }
  const all = content();
  const slugs = Object.keys(all.pages);
  const only = arg('--only');
  if (cmd === 'questions') {
    const ids = { [HOWTO.path]: HOWTO.page };
    for (const s of slugs) ids[`/${s}/`] = ((await findPage(s)) || {}).id;
    console.log(JSON.stringify(bankWrites(ids), null, 1));
    return Object.values(ids).every(Boolean) ? 0 : 1;
  }
  const ticket = arg('--ticket');
  if (cmd === 'preview' && !ticket) throw new Error('preview needs --ticket <id>');
  const dir = arg('--snapshots');
  if (cmd === 'apply') {
    if (!dir) throw new Error('apply needs --snapshots <dir>');
    fs.mkdirSync(dir, { recursive: true });
  }
  const template = await readPage(TEMPLATE_PAGE);
  const updated = arg('--date') || longDate();
  const faq = cmd === 'preview' ? { preview: true } : { sectionId: await faqSectionId() };
  let rc = 0;
  for (const [i, slug] of slugs.entries()) {
    if (only && only !== slug) continue;
    const c = all.pages[slug];
    const existing = await findPage(slug);
    const built = buildPage(dataOf(template), c, i, { updated, faq });
    console.log(`/${slug}/: ${existing ? `page ${existing.id}, status ${existing.status}` : 'not on the site yet'}`);
    for (const p of built.problems) console.log('  ! ' + p);
    if (built.problems.length) {
      rc = 1;
      continue;
    }
    if (cmd === 'check') {
      const back = existing && existing.status === 'publish' ? await readPage(existing.id) : null;
      const strip = (d) => visibleText(d).replace(/Last updated \d{1,2} \w+ \d{4}/, '');
      const ok = back && strip(dataOf(back)) === strip(built.data) && back.meta._seopress_titles_title === c.seo_title && back.comment_status === 'closed';
      console.log(`  ${ok ? 'OK   published with the snippet text' : 'MISSING or different'}`);
      if (!ok) rc = 1;
    }
    if (cmd === 'preview' || cmd === 'apply') {
      const body = { title: c.title, slug, template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: newMeta(template, c, built.data) };
      let id;
      if (cmd === 'preview') {
        if (existing && existing.status !== 'draft') throw new Error(`/${slug}/ is a ${existing.status} page (${existing.id}); a build never changes a live page`);
        // A REST write does not clear Elementor's element cache, so an existing draft is made again rather than updated.
        if (existing) await wp('DELETE', `/wp/v2/pages/${existing.id}?force=true`);
        id = (await wp('POST', '/wp/v2/pages', { ...body, status: 'draft' })).id;
      } else {
        if (!existing || !['draft', 'publish'].includes(existing.status)) throw new Error(`no draft /${slug}/ to publish`);
        fs.writeFileSync(`${dir}/page-${existing.id}.json`, JSON.stringify({ id: existing.id, status: existing.status, _elementor_data: existing.meta._elementor_data }));
        id = existing.id;
        await wp('POST', `/wp/v2/pages/${id}`, { ...body, status: 'publish' });
      }
      const back = await readPage(id);
      const want = cmd === 'preview' ? 'draft' : 'publish';
      const ok = back.status === want && same(dataOf(back), built.data) && back.meta._seopress_titles_title === c.seo_title && back.meta._seopress_titles_desc === c.meta && back.comment_status === 'closed' && back.ping_status === 'closed';
      console.log(`  => page ${id} "${back.title.raw}" slug ${back.slug || back.generated_slug} status ${back.status}, ${ok ? 'data, SEO fields and closed comments read back as built' : 'NOT as built'}`);
      if (cmd === 'preview') console.log(`  PREVIEW ${JSON.stringify({ label: 'New page: ' + c.title, id, url: `${SITE}/?page_id=${id}&preview=true`, ok })}`);
      if (!ok) rc = 1;
      if (cmd === 'apply' && rc) return rc; // the band links to these pages: never add it before they are live
    }
  }
  if (only) return rc;

  const page = await readPage(HOWTO.page);
  const r = editPersonalisation(dataOf(page));
  console.log(`${HOWTO.page} ${HOWTO.path}, status ${page.status}, modified ${page.modified_gmt}`);
  if (cmd === 'check') {
    const ok = r.changes[0] === 'already has the how-to band';
    console.log(`  ${ok ? 'OK   carries the how-to band' : 'MISSING how-to band'}`);
    return ok ? rc : 1;
  }
  for (const c of r.changes) console.log('  - ' + c);
  for (const p of r.problems) console.log('  ! ' + p);
  if (r.problems.length) return 1;
  const copies = async (t) => (await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + t + ')')}`)).filter((p) => p.title.raw.endsWith(`(preview ${t})`));
  if (cmd === 'preview') {
    for (const old of await copies(ticket)) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
    const made = await wp('POST', '/wp/v2/pages', { title: `${page.title.raw} (preview ${ticket})`, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, r.data) });
    const back = await readPage(made.id);
    const ok = back.status === 'draft' && same(dataOf(back), r.data) && back.comment_status === 'closed';
    console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, ${ok ? 'data equal to the edited copy' : 'DIFFERS'}`);
    console.log(`  PREVIEW ${JSON.stringify({ label: 'Page: Personalisation (two how-to answers)', id: made.id, sourceId: HOWTO.page, url: `${SITE}/?page_id=${made.id}&preview=true`, ok })}`);
    if (!ok) rc = 1;
  }
  if (cmd === 'apply') {
    fs.writeFileSync(`${dir}/page-${HOWTO.page}.json`, JSON.stringify({ id: HOWTO.page, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
    await wp('POST', `/wp/v2/pages/${HOWTO.page}`, { meta: { _elementor_data: JSON.stringify(r.data) } });
    const ok = same(dataOf(await readPage(HOWTO.page)), r.data);
    console.log(`  => ${ok ? 'applied' : 'DIFFERS after save'}`);
    if (!ok) return 1;
    for (const p of await copies(TICKET)) {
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
      console.error('omni-platform-pages: ' + e.message);
      process.exit(1);
    }
  );
}
