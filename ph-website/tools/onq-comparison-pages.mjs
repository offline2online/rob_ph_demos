// node ph-website/tools/onq-comparison-pages.mjs : the Elementor side of the onQ Digital comparison page (16 Dec 2026, ticket
// 0vOCmpLtu9QR53amxrhZ; ph-website/README.md -> "Comparison page: Personalisation Hub vs onQ Digital").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com.
//   1. The new page /onq-digital-alternative/: built from cmp_onq_content() (snippet 10063 comparison.php, read with
//      tools/cmp-content.php) on the layout of /broadsign-alternative/ (page 10927): the same container, widgets, table and FAQ markup and
//      styles, word for word from the snippet text. A build makes it as a DRAFT page with the final title and slug; the deploy publishes
//      that draft.
//   2. /broadsign-alternative/ (10927): "Also compare: onQ Digital" (linked) after the questions, before the closing CTA.
//   3. The retail media pages that carry "Comparing platforms? See Personalisation Hub vs Broadsign." (Retail Media 9971, Run Your Own
//      RMN 10785, White Label 3266): the line becomes "... See Personalisation Hub vs Broadsign and Personalisation Hub vs onQ Digital."
//
//   node ph-website/tools/onq-comparison-pages.mjs plan                       what would change (reads only)
//   node ph-website/tools/onq-comparison-pages.mjs preview --ticket <id>      the onQ draft page + a draft copy of each changed page,
//                                                                              titled "... (preview <id>)" (never a live page)
//   node ph-website/tools/onq-comparison-pages.mjs apply --snapshots <dir> [--date "16 December 2026"]
//        deploy: snapshots each page, applies 2 and 3 to the live pages' own current data, publishes the onQ draft (Last updated =
//        --date, default today UTC), then trashes the preview copies
//   node ph-website/tools/onq-comparison-pages.mjs check                      exit 0 when the live site carries all of it
// The pure builders are exported for tests/onq-comparison-pages.test.mjs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const SLUG = 'onq-digital-alternative';
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
export const LINK_PAGES = { 9971: 'Retail Media', 10785: 'Run Your Own RMN', 3266: 'White Label Retail Media Platform' };
export const OLD_LINE = 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a>.';
// The site kit capitalises headings and links, which would print "OnQ". Elementor strips a span from headings and paragraphs, so
// onQ's own spelling is kept with CSS instead: the onQ page's headings are shown as written (its style block), each retail media
// link line's local style gets LINK_CASE_CSS (its links keep their case, so both comparisons read as written), and the Broadsign
// page's "Also compare" line is an HTML widget with the style on the link.
export const NEW_LINE = 'Comparing platforms? See <a href="/broadsign-alternative/">Personalisation Hub vs Broadsign</a> and <a href="/onq-digital-alternative/">Personalisation Hub vs onQ Digital</a>.';
export const LINK_CASE_CSS_TEXT = '& a { text-transform: none !important; }';
export const LINK_CASE_CSS = Buffer.from(LINK_CASE_CSS_TEXT).toString('base64');
export const HEADING_CSS = '.elementor-element-0c0a001 .elementor-heading-title{text-transform:none!important}';
export const ALSO_ID = '0a1c0e1';
export const ALSO_HTML = '<p class="ph-cmp-also">Also compare: <a href="/onq-digital-alternative/" style="text-transform:none">onQ Digital</a></p>';

/** A comparison page's text and registry entry, from the snippet (php tools/cmp-content.php <slug>). */
export function content(slug = SLUG) {
  return JSON.parse(execFileSync('php', [path.join(here, 'cmp-content.php'), slug], { encoding: 'utf8' }));
}

/** Text for HTML text content, encoded as the template page does (apostrophes as &apos;). */
export function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&apos;');
}

/** "16 December 2026" for a Date, in UTC. */
export function longDate(d = new Date()) {
  const m = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${d.getUTCDate()} ${m[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const srcComment = (site, paths) => `<!-- Source: ${paths.map((p) => site + p).join(' ')} -->`;

function walk(els, fn) {
  for (const e of els || []) {
    fn(e);
    walk(e.elements, fn);
  }
}

/**
 * The onQ page's Elementor data, built on the template page's data (its container settings, button style and the table/FAQ styles).
 * Returns { data, problems }. Widget ids are fixed, so a rebuild makes the same data.
 */
export function buildOnqPage(templateData, cmp, updated) {
  const problems = [];
  const c = cmp.content;
  const d = cmp.def;
  const box = templateData && templateData[0];
  const tw = (id) => (box && box.elements ? box.elements.find((e) => e.id === id) : null);
  const table = tw('104161a');
  const button = tw('03b36a2');
  if (!box || box.elType !== 'container') problems.push('template: no top container on page ' + TEMPLATE_PAGE);
  if (!table || !/<style>[\s\S]*<\/style>/.test(table.settings.html || '')) problems.push('template: no table widget 104161a with its <style>');
  if (!button || button.widgetType !== 'button') problems.push('template: no button widget 03b36a2');
  if (problems.length) return { data: null, problems };
  const style = table.settings.html.slice(0, table.settings.html.indexOf('</style>')) + HEADING_CSS + '</style>';
  const ctaSettings = { ...JSON.parse(JSON.stringify(button.settings)), text: c.cta[0], link: { ...button.settings.link, url: c.cta[1] } };
  const w = (id, widgetType, settings) => ({ id, elType: 'widget', widgetType, settings, elements: [] });
  const ul = (items, srcKey) =>
    '<ul>' + items.map((s) => '<li>' + (s[srcKey] ? srcComment(d.site, s[srcKey]) : '') + esc(s.text) + '</li>').join('') + '</ul>';
  const rows = c.rows
    .map(
      (r) =>
        `<tr><th scope="row">${esc(r.topic)}</th><td data-label="${esc(c.cols[0])}">${esc(r.ph)}</td><td data-label="${esc(c.cols[1])}">${srcComment(d.site, r.vs_src)}${esc(r.vs)}</td></tr>`
    )
    .join('');
  const tableHtml =
    style +
    `<div class="ph-cmp-scroll" role="region" aria-label="${esc(c.table_h2)}" tabindex="0"><table class="ph-cmp-t"><thead><tr><td></td><th scope="col">${esc(c.cols[0])}</th><th scope="col">${esc(c.cols[1])}</th></tr></thead><tbody>${rows}</tbody></table></div><p class="ph-cmp-note">${esc(d.note)}</p>`;
  const faqHtml =
    '<div class="ph-cmp-faq">' +
    c.faq.map((qa, i) => `<details id="faq-${i + 1}"><summary>${esc(qa[0])}</summary><p>${esc(qa[1])}</p></details>`).join('') +
    '</div>';
  const data = [
    {
      id: '0c0a001',
      elType: 'container',
      settings: JSON.parse(JSON.stringify(box.settings)),
      elements: [
        w('0c0a002', 'heading', { title: c.h1, header_size: 'h1' }),
        w('0c0a003', 'text-editor', { editor: '<p>' + srcComment(d.site, c.opening_vs_src) + esc(c.opening.join(' ')) + '</p>' }),
        w('0c0a004', 'text-editor', { editor: `<p class="ph-cmp-updated">Last updated ${esc(updated)}</p>` }),
        w('0c0a005', 'heading', { title: c.ph_suits_h2, header_size: 'h2' }),
        w('0c0a006', 'text-editor', { editor: ul(c.ph_suits, null) }),
        w('0c0a007', 'heading', { title: c.table_h2, header_size: 'h2' }),
        w('0c0a008', 'html', { html: tableHtml }),
        w('0c0a009', 'button', JSON.parse(JSON.stringify(ctaSettings))),
        w('0c0a00a', 'heading', { title: c.suits_h2, header_size: 'h2' }),
        w('0c0a00b', 'text-editor', { editor: ul(c.suits, 'vs_src') }),
        w('0c0a00c', 'heading', { title: c.faq_h2, header_size: 'h2' }),
        w('0c0a00d', 'html', { html: faqHtml }),
        w('0c0a00e', 'button', JSON.parse(JSON.stringify(ctaSettings))),
      ],
      isInner: false,
    },
  ];
  return { data, problems };
}

/** The visible text of Elementor data (tags and comments removed, entities decoded), for word-for-word checks. */
export function visibleText(data) {
  const out = [];
  walk(data, (e) => {
    const s = e.settings || {};
    for (const k of ['title', 'editor', 'html', 'text']) if (typeof s[k] === 'string') out.push(s[k]);
    if (s.paragraph && typeof s.paragraph.value === 'string') out.push(s.paragraph.value);
  });
  return out
    .join('\n')
    .replace(/<style>[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** The Broadsign page with "Also compare: onQ Digital" after the questions (and Last updated set when `updated` is given). */
export function editBroadsign(data, updated) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const box = out[0];
  const els = box && box.elements ? box.elements : [];
  if (els.some((e) => e.id === ALSO_ID)) changes.push('already has "Also compare: onQ Digital"');
  else {
    const at = els.findIndex((e) => e.widgetType === 'html' && /class="ph-cmp-faq"/.test((e.settings || {}).html || ''));
    if (at < 0) problems.push('10927: the questions widget (class ph-cmp-faq) was not found');
    else {
      els.splice(at + 1, 0, { id: ALSO_ID, elType: 'widget', widgetType: 'html', settings: { html: ALSO_HTML }, elements: [] });
      changes.push('"Also compare: onQ Digital" added after the questions, before the closing CTA');
    }
  }
  if (updated) {
    const u = els.find((e) => /class="ph-cmp-updated"/.test((e.settings || {}).editor || ''));
    if (!u) problems.push('10927: no Last updated line');
    else {
      u.settings.editor = `<p class="ph-cmp-updated">Last updated ${esc(updated)}</p>`;
      changes.push('Last updated ' + updated);
    }
  }
  return { data: out, changes, problems };
}

/** A retail media page with the "Comparing platforms?" line naming both comparisons. Exactly one such line is expected. */
export function editLinkLine(pageId, data) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  let found = 0;
  walk(out, (e) => {
    const p = e.settings && e.settings.paragraph;
    if (!p || typeof p.value !== 'string') return;
    if (p.value !== OLD_LINE && p.value !== NEW_LINE) return;
    found++;
    changes.push(`${e.id}: ${p.value === NEW_LINE ? 'already names' : 'the "Comparing platforms?" line now names'} both comparisons`);
    p.value = NEW_LINE;
    const local = Object.values(e.styles || {}).find((st) => st.label === 'local');
    const v = local && local.variants.find((x) => x.meta && x.meta.breakpoint === 'desktop' && !x.meta.state);
    if (!v) problems.push(`${pageId}: ${e.id} has no local desktop style to keep the links' case`);
    else if (!v.custom_css || v.custom_css.raw !== LINK_CASE_CSS) {
      if (v.custom_css && v.custom_css.raw) problems.push(`${pageId}: ${e.id} already has custom CSS; not replaced`);
      else {
        v.custom_css = { raw: LINK_CASE_CSS };
        changes.push(`${e.id}: its links keep their case (${LINK_CASE_CSS_TEXT})`);
      }
    }
  });
  if (found !== 1) problems.push(`${pageId}: expected one "Comparing platforms?" line, found ${found}`);
  return { data: out, changes, problems };
}

/** True when a page's data already carries its edit. */
export function isApplied(pageId, data) {
  const r = Number(pageId) === TEMPLATE_PAGE ? editBroadsign(data, '') : editLinkLine(pageId, data);
  return r.problems.length === 0 && JSON.stringify(r.data) === JSON.stringify(data) && JSON.stringify(data).includes('onq-digital-alternative');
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
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

/** The onQ page's own meta: the template's Elementor settings, its own SEOPress title and description, indexable. */
function onqMeta(template, cmp, data) {
  const meta = copyMeta(template, data);
  for (const k of Object.keys(meta)) if (k.startsWith('_seopress_')) delete meta[k];
  meta._seopress_titles_title = cmp.content.title;
  meta._seopress_titles_desc = cmp.content.meta;
  return meta;
}

async function findOnqDraft() {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft,publish&per_page=100&slug=${SLUG}`);
  return found.find((p) => p.slug === SLUG || p.generated_slug === SLUG) || null;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: onq-comparison-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> [--date "<j F Y>"] | check');
    return 2;
  }
  const cmp = content(SLUG);
  let rc = 0;
  const template = await readPage(TEMPLATE_PAGE);
  const updated = arg('--date') || longDate();

  // 1. The onQ page
  const built = buildOnqPage(dataOf(template), cmp, updated);
  for (const p of built.problems) console.log('  ! ' + p);
  if (built.problems.length) return 1;
  const existing = await findOnqDraft();
  console.log(`onQ page /${SLUG}/: ${existing ? `page ${existing.id}, status ${existing.status}` : 'not on the site yet'}`);
  if (cmd === 'check') {
    const ok = existing && existing.status === 'publish' && visibleText(dataOf(await readPage(existing.id))).includes(cmp.content.faq[5][1]);
    console.log(`${ok ? 'OK  ' : 'MISSING'} onQ page published with the snippet text`);
    if (!ok) rc = 1;
  }
  if (cmd === 'preview') {
    const body = { title: cmp.content.title, slug: SLUG, status: 'draft', template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: onqMeta(template, cmp, built.data) };
    if (existing && existing.status !== 'draft') throw new Error(`/${SLUG}/ already exists as ${existing.status} page ${existing.id}; a build never changes a live page`);
    const made = existing ? await wp('POST', `/wp/v2/pages/${existing.id}`, body) : await wp('POST', '/wp/v2/pages', body);
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(built.data);
    console.log(`  => draft ${made.id} "${back.title.raw}" slug ${back.slug || back.generated_slug} status ${back.status}, comments ${back.comment_status}, pings ${back.ping_status}, data ${same ? 'equal to the built page' : 'DIFFERS'}`);
    if (back.status !== 'draft' || !same || back.comment_status !== 'closed') rc = 1;
  }
  if (cmd === 'apply') {
    if (!existing || existing.status !== 'draft') throw new Error(`no draft /${SLUG}/ to publish`);
    const dir = arg('--snapshots');
    if (!dir) throw new Error('apply needs --snapshots <dir>');
    fs.mkdirSync(dir, { recursive: true });
    const draft = await readPage(existing.id);
    fs.writeFileSync(`${dir}/page-${existing.id}.json`, JSON.stringify({ id: existing.id, status: draft.status, _elementor_data: draft.meta._elementor_data }));
    await wp('POST', `/wp/v2/pages/${existing.id}`, { status: 'publish', slug: SLUG, comment_status: 'closed', ping_status: 'closed', meta: onqMeta(template, cmp, built.data) });
    const back = await readPage(existing.id);
    console.log(`  => page ${existing.id} ${back.status} at ${back.link}, data ${JSON.stringify(dataOf(back)) === JSON.stringify(built.data) ? 'equal to the built page' : 'DIFFERS'}`);
    if (back.status !== 'publish' || back.slug !== SLUG) rc = 1;
  }

  // 2 and 3. The Broadsign page and the three retail media pages
  for (const id of [TEMPLATE_PAGE, ...Object.keys(LINK_PAGES).map(Number)]) {
    const page = id === TEMPLATE_PAGE ? template : await readPage(id);
    const live = dataOf(page);
    if (cmd === 'check') {
      const ok = isApplied(id, live);
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${page.title.raw}`);
      if (!ok) rc = 1;
      continue;
    }
    const r = id === TEMPLATE_PAGE ? editBroadsign(live, cmd === 'plan' ? '' : updated) : editLinkLine(id, live);
    console.log(`${id} ${page.title.raw} (${page.link}), status ${page.status}, modified ${page.modified_gmt}`);
    for (const c of r.changes) console.log('  - ' + c);
    for (const p of r.problems) console.log('  ! ' + p);
    if (r.problems.length) {
      rc = 1;
      continue;
    }
    if (cmd === 'preview') {
      const ticket = arg('--ticket');
      if (!ticket) throw new Error('preview needs --ticket <id>');
      const title = `${page.title.raw} (preview ${ticket})`;
      const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
      const old = found.find((p) => p.title.raw === title);
      const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, r.data) };
      const made = old ? await wp('POST', `/wp/v2/pages/${old.id}`, body) : await wp('POST', '/wp/v2/pages', body);
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(r.data);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
      if (back.status !== 'draft' || !same) rc = 1;
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(r.data) } });
      const back = await readPage(id);
      const ok = JSON.stringify(dataOf(back)) === JSON.stringify(r.data);
      console.log(`  => ${ok ? 'applied' : 'DIFFERS after save'}`);
      if (!ok) rc = 1;
    }
  }
  if (cmd === 'apply' && rc === 0) {
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ')}`);
    for (const p of found.filter((p) => /\(preview 0vOCmpLtu9QR53amxrhZ\)$/.test(p.title.raw))) {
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
      console.error('onq-comparison-pages: ' + e.message);
      process.exit(1);
    }
  );
}
