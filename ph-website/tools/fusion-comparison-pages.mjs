// node ph-website/tools/fusion-comparison-pages.mjs : the Elementor side of the Fusion Signage comparison page (16 Dec 2026, ticket
// frq5ya8Ktd702T5BArS9; ph-website/README.md -> "Comparison page: Personalisation Hub vs Fusion Signage").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com.
//   1. The new page /fusion-signage-alternative/: built from cmp_fusion_content() (snippet 10063 comparison.php, read with
//      tools/cmp-content.php) on the layout of /broadsign-alternative/ (page 10927), exactly as /onq-digital-alternative/ was: the same
//      container, widgets, table and FAQ markup and styles, word for word from the snippet text. A build makes it as a DRAFT page with
//      the final title and slug; the deploy publishes that draft. It names no vendor other than Fusion Signage (no "Also compare").
//   2. /broadsign-alternative/ (10927) and /onq-digital-alternative/ (11200): "Fusion Signage" (linked) added to the page's "Also compare"
//      line after the questions, before the closing CTA. The Broadsign page already has the line ("Also compare: onQ Digital", widget
//      0a1c0e1), so Fusion Signage is appended to it; the onQ page gets the line as a new HTML widget (ALSO_ID_ONQ).
//   3. The retail media pages' "Comparing platforms?" line (Retail Media 9971, Run Your Own RMN 10785, White Label 3266) gains
//      "Personalisation Hub vs Fusion Signage" as its last link: "See A and B." becomes "See A, B and C.". The line is parsed, not
//      matched as one fixed string, so it works whichever other comparison page landed on it first (onQ is live; Engagis is a
//      parallel ticket).
//
//   node ph-website/tools/fusion-comparison-pages.mjs plan                       what would change (reads only)
//   node ph-website/tools/fusion-comparison-pages.mjs preview --ticket <id>      the Fusion Signage draft page + a draft copy of each
//                                                                                 changed page, titled "... (preview <id>)"
//   node ph-website/tools/fusion-comparison-pages.mjs apply --snapshots <dir> [--date "16 December 2026"]
//        deploy: snapshots each page, applies 2 and 3 to the live pages' own current data, publishes the Fusion Signage draft
//        (Last updated = --date, default today UTC), then trashes this ticket's preview copies
//   node ph-website/tools/fusion-comparison-pages.mjs check                      exit 0 when the live site carries all of it
// The pure builders are exported for tests/fusion-comparison-pages.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, esc, longDate, visibleText, LINK_CASE_CSS, LINK_CASE_CSS_TEXT } from './onq-comparison-pages.mjs';

export { content, esc, longDate, visibleText, LINK_CASE_CSS, LINK_CASE_CSS_TEXT };

const SITE = 'https://personalisationhub.com';
export const TICKET = 'frq5ya8Ktd702T5BArS9';
export const SLUG = 'fusion-signage-alternative';
export const PATH = '/fusion-signage-alternative/';
export const LABEL = 'Fusion Signage';
export const LINK_TEXT = 'Personalisation Hub vs Fusion Signage';
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
export const ONQ_PAGE = 11200; // /onq-digital-alternative/
export const ALSO_PAGES = { 10927: 'Personalisation Hub vs Broadsign', 11200: 'Personalisation Hub vs onQ Digital' };
export const LINK_PAGES = { 9971: 'Retail Media', 10785: 'Run Your Own RMN', 3266: 'White Label Retail Media Platform' };
export const ALSO_ID_ONQ = '0f5a0e1';
export const ALSO_LINK = `<a href="${PATH}" style="text-transform:none">${LABEL}</a>`;
// The Fusion Signage page's own element ids (fixed, so a rebuild makes the same data).
export const IDS = ['0f5a001', '0f5a002', '0f5a003', '0f5a004', '0f5a005', '0f5a006', '0f5a007', '0f5a008', '0f5a009', '0f5a00a', '0f5a00b', '0f5a00c', '0f5a00d', '0f5a00e'];
// The site kit capitalises headings; the comparison pages show their headings as written (as /onq-digital-alternative/ does).
export const HEADING_CSS = `.elementor-element-${IDS[0]} .elementor-heading-title{text-transform:none!important}`;
const LINE_START = 'Comparing platforms? See ';
const ANCHOR = /<a href="([^"]+)">([^<]+)<\/a>/g;

const srcComment = (site, paths) => `<!-- Source: ${paths.map((p) => site + p).join(' ')} -->`;

function walk(els, fn) {
  for (const e of els || []) {
    fn(e);
    walk(e.elements, fn);
  }
}

/** "A", "A and B", "A, B and C". */
export function joinAnd(items) {
  return items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/**
 * The Fusion Signage page's Elementor data, built on the template page's data (its container settings, button style and the
 * table/FAQ styles), in the order of /onq-digital-alternative/. Returns { data, problems }.
 */
export function buildFusionPage(templateData, cmp, updated) {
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
  const [id0, ...ids] = IDS;
  const data = [
    {
      id: id0,
      elType: 'container',
      settings: JSON.parse(JSON.stringify(box.settings)),
      elements: [
        w(ids[0], 'heading', { title: c.h1, header_size: 'h1' }),
        w(ids[1], 'text-editor', { editor: '<p>' + srcComment(d.site, c.opening_vs_src) + esc(c.opening.join(' ')) + '</p>' }),
        w(ids[2], 'text-editor', { editor: `<p class="ph-cmp-updated">Last updated ${esc(updated)}</p>` }),
        w(ids[3], 'heading', { title: c.ph_suits_h2, header_size: 'h2' }),
        w(ids[4], 'text-editor', { editor: ul(c.ph_suits, null) }),
        w(ids[5], 'heading', { title: c.table_h2, header_size: 'h2' }),
        w(ids[6], 'html', { html: tableHtml }),
        w(ids[7], 'button', JSON.parse(JSON.stringify(ctaSettings))),
        w(ids[8], 'heading', { title: c.suits_h2, header_size: 'h2' }),
        w(ids[9], 'text-editor', { editor: ul(c.suits, 'vs_src') }),
        w(ids[10], 'heading', { title: c.faq_h2, header_size: 'h2' }),
        w(ids[11], 'html', { html: faqHtml }),
        w(ids[12], 'button', JSON.parse(JSON.stringify(ctaSettings))),
      ],
      isInner: false,
    },
  ];
  return { data, problems };
}

/**
 * A comparison page (Broadsign 10927 or onQ 11200) with Fusion Signage in its "Also compare" line after the questions, before the
 * closing CTA (and Last updated set when `updated` is given). An existing line gets ", Fusion Signage" appended; a page without one
 * gets the line as a new HTML widget.
 */
export function editAlso(pageId, data, updated) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const els = out[0] && out[0].elements ? out[0].elements : [];
  const also = els.filter((e) => e.widgetType === 'html' && /class="ph-cmp-also"/.test((e.settings || {}).html || ''));
  if (also.length > 1) problems.push(`${pageId}: more than one "Also compare" line`);
  else if (also.length === 1) {
    const h = also[0].settings.html;
    if (h.includes(`href="${PATH}"`)) changes.push('already has Fusion Signage in "Also compare"');
    else if (!/<\/a><\/p>$/.test(h)) problems.push(`${pageId}: the "Also compare" line ${also[0].id} is not a list of links`);
    else {
      also[0].settings.html = h.slice(0, -'</p>'.length) + ', ' + ALSO_LINK + '</p>';
      changes.push(`"Also compare" line ${also[0].id}: Fusion Signage added`);
    }
  } else {
    const at = els.findIndex((e) => e.widgetType === 'html' && /class="ph-cmp-faq"/.test((e.settings || {}).html || ''));
    if (at < 0) problems.push(`${pageId}: the questions widget (class ph-cmp-faq) was not found`);
    else if (els.some((e) => e.id === ALSO_ID_ONQ)) problems.push(`${pageId}: element id ${ALSO_ID_ONQ} is already used`);
    else {
      els.splice(at + 1, 0, { id: ALSO_ID_ONQ, elType: 'widget', widgetType: 'html', settings: { html: `<p class="ph-cmp-also">Also compare: ${ALSO_LINK}</p>` }, elements: [] });
      changes.push('"Also compare: Fusion Signage" added after the questions, before the closing CTA');
    }
  }
  if (updated) {
    const u = els.find((e) => /class="ph-cmp-updated"/.test((e.settings || {}).editor || ''));
    if (!u) problems.push(`${pageId}: no Last updated line`);
    else {
      u.settings.editor = `<p class="ph-cmp-updated">Last updated ${esc(updated)}</p>`;
      changes.push('Last updated ' + updated);
    }
  }
  return { data: out, changes, problems };
}

/** The "Comparing platforms?" line with Fusion Signage as its last link, or null when the value is not that line. */
export function addToLine(value) {
  if (typeof value !== 'string' || !value.startsWith(LINE_START) || !value.includes('<a href="/broadsign-alternative/">')) return null;
  const links = [...value.matchAll(ANCHOR)].map((m) => m[0]);
  // Only a line that is exactly "Comparing platforms? See <a>, <a> and <a>." is understood; anything else is left for a person.
  if (!links.length || LINE_START + joinAnd(links) + '.' !== value) return { value, problem: 'the line is not a plain list of links' };
  if (value.includes(`href="${PATH}"`)) return { value, already: true };
  return { value: LINE_START + joinAnd([...links, `<a href="${PATH}">${LINK_TEXT}</a>`]) + '.' };
}

/** A retail media page with the "Comparing platforms?" line naming Fusion Signage too. Exactly one such line is expected. */
export function editLinkLine(pageId, data) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  let found = 0;
  walk(out, (e) => {
    const p = e.settings && e.settings.paragraph;
    if (!p || typeof p.value !== 'string') return;
    const r = addToLine(p.value);
    if (!r) return;
    found++;
    if (r.problem) {
      problems.push(`${pageId}: ${e.id}: ${r.problem}`);
      return;
    }
    changes.push(`${e.id}: ${r.already ? 'already names' : 'the "Comparing platforms?" line now names'} Personalisation Hub vs Fusion Signage`);
    p.value = r.value;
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
  const r = ALSO_PAGES[pageId] ? editAlso(pageId, data, '') : editLinkLine(pageId, data);
  return r.problems.length === 0 && JSON.stringify(r.data) === JSON.stringify(data) && JSON.stringify(data).includes(SLUG);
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

/** The Fusion Signage page's own meta: the template's Elementor settings, its own SEOPress title and description, indexable. */
function fusionMeta(template, cmp, data) {
  const meta = copyMeta(template, data);
  for (const k of Object.keys(meta)) if (k.startsWith('_seopress_')) delete meta[k];
  meta._seopress_titles_title = cmp.content.title;
  meta._seopress_titles_desc = cmp.content.meta;
  return meta;
}

async function findFusionPage() {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft,publish&per_page=100&slug=${SLUG}`);
  return found.find((p) => p.slug === SLUG || p.generated_slug === SLUG) || null;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: fusion-comparison-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> [--date "<j F Y>"] | check');
    return 2;
  }
  const cmp = content(SLUG);
  let rc = 0;
  const template = await readPage(TEMPLATE_PAGE);
  const updated = arg('--date') || longDate();

  // 1. The Fusion Signage page
  const built = buildFusionPage(dataOf(template), cmp, updated);
  for (const p of built.problems) console.log('  ! ' + p);
  if (built.problems.length) return 1;
  const existing = await findFusionPage();
  console.log(`Fusion Signage page /${SLUG}/: ${existing ? `page ${existing.id}, status ${existing.status}` : 'not on the site yet'}`);
  if (cmd === 'check') {
    const ok = existing && existing.status === 'publish' && visibleText(dataOf(await readPage(existing.id))).includes(cmp.content.faq[5][1]);
    console.log(`${ok ? 'OK  ' : 'MISSING'} Fusion Signage page published with the snippet text`);
    if (!ok) rc = 1;
  }
  if (cmd === 'preview') {
    const body = { title: cmp.content.title, slug: SLUG, status: 'draft', template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: fusionMeta(template, cmp, built.data) };
    if (existing && existing.status !== 'draft') throw new Error(`/${SLUG}/ already exists as ${existing.status} page ${existing.id}; a build never changes a live page`);
    // A REST write does not clear Elementor's element cache, so an existing draft is deleted and made again rather than updated.
    if (existing) await wp('DELETE', `/wp/v2/pages/${existing.id}?force=true`);
    const made = await wp('POST', '/wp/v2/pages', body);
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(built.data);
    console.log(`  => draft ${made.id} "${back.title.raw}" slug ${back.slug || back.generated_slug} status ${back.status}, comments ${back.comment_status}, pings ${back.ping_status}, data ${same ? 'equal to the built page' : 'DIFFERS'}`);
    console.log(`  PREVIEW ${JSON.stringify({ label: 'New page: ' + cmp.content.title, id: made.id, url: `${SITE}/?page_id=${made.id}&preview=true`, status: back.status, comments: back.comment_status, same })}`);
    if (back.status !== 'draft' || !same || back.comment_status !== 'closed' || back.ping_status !== 'closed') rc = 1;
  }
  if (cmd === 'apply') {
    if (!existing || existing.status !== 'draft') throw new Error(`no draft /${SLUG}/ to publish`);
    const dir = arg('--snapshots');
    if (!dir) throw new Error('apply needs --snapshots <dir>');
    fs.mkdirSync(dir, { recursive: true });
    const draft = await readPage(existing.id);
    fs.writeFileSync(`${dir}/page-${existing.id}.json`, JSON.stringify({ id: existing.id, status: draft.status, _elementor_data: draft.meta._elementor_data }));
    await wp('POST', `/wp/v2/pages/${existing.id}`, { status: 'publish', slug: SLUG, comment_status: 'closed', ping_status: 'closed', meta: fusionMeta(template, cmp, built.data) });
    const back = await readPage(existing.id);
    console.log(`  => page ${existing.id} ${back.status} at ${back.link}, data ${JSON.stringify(dataOf(back)) === JSON.stringify(built.data) ? 'equal to the built page' : 'DIFFERS'}`);
    if (back.status !== 'publish' || back.slug !== SLUG) rc = 1;
  }

  // 2 and 3. The Broadsign and onQ pages, and the three retail media pages
  for (const id of [TEMPLATE_PAGE, ONQ_PAGE, ...Object.keys(LINK_PAGES).map(Number)]) {
    const page = id === TEMPLATE_PAGE ? template : await readPage(id);
    const live = dataOf(page);
    if (cmd === 'check') {
      const ok = isApplied(id, live);
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${page.title.raw}`);
      if (!ok) rc = 1;
      continue;
    }
    const r = ALSO_PAGES[id] ? editAlso(id, live, cmd === 'plan' ? '' : updated) : editLinkLine(id, live);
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
      for (const old of found.filter((p) => p.title.raw === title)) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
      const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, r.data) };
      const made = await wp('POST', '/wp/v2/pages', body);
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(r.data);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
      console.log(`  PREVIEW ${JSON.stringify({ label: `Page: ${page.title.raw} (${ALSO_PAGES[id] ? 'Also compare line' : 'Comparing platforms? line'})`, id: made.id, sourceId: id, url: `${SITE}/?page_id=${made.id}&preview=true`, status: back.status, comments: back.comment_status, same })}`);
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
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + TICKET + ')')}`);
    for (const p of found.filter((p) => p.title.raw.endsWith(`(preview ${TICKET})`))) {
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
      console.error('fusion-comparison-pages: ' + e.message);
      process.exit(1);
    }
  );
}
