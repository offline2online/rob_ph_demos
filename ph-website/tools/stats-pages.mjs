#!/usr/bin/env node
// In-store retail media statistics page (15 Dec 2026, ticket Ln0LKfIbrUTiRubxMAtq): the new Elementor page
// /in-store-retail-media-statistics/ and the link line on the five retail media, fuel and grocery pages that point to it.
//
// The page's Elementor data is ph-website/elementor/stats-page.json with its {{page.*}} tokens filled from the "page" block of
// ph-website/data/retail-media-stats.json. It holds no figure: its three empty containers (ph-stats-figures, ph-stats-faq,
// ph-stats-updated) are filled by snippet 10063 stats.php from the same JSON. The link lines are one V4 band each (CSS id
// ph-stats-link), placed after the page's "ph-connected" band, else after its comparison link band, else at the end.
// Over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). ph-website/README.md ->
// "In-store retail media statistics page".
//
//   node ph-website/tools/stats-pages.mjs plan                      what would change (reads only)
//   node ph-website/tools/stats-pages.mjs preview --ticket <id>     the new page as a DRAFT on its slug, and a draft copy of each linking page with the link line
//   node ph-website/tools/stats-pages.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot each live linking page, then add the link line to it
//   node ph-website/tools/stats-pages.mjs check                     the page is published and every linking page carries the line (exit 0)
//
// Idempotent: a page that already links to the statistics page is left as it is. A linking page is never replaced by a copy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SPEC_PATH = path.join(HERE, '..', 'elementor', 'stats-page.json');
export const DATA_PATH = path.join(HERE, '..', 'data', 'retail-media-stats.json');
export const SLUG = 'in-store-retail-media-statistics';
export const NEW_PATH = `/${SLUG}/`;
export const LINK_ID = 'ph-stats-link';
export const FEATURED_IMAGE = 10151;
export const MOUNTS = ['ph-stats-figures', 'ph-stats-faq', 'ph-stats-updated'];

/** page id -> the link line: [text before, anchor text, text after]. */
export const LINKS = {
  9971: { name: 'Retail Media', path: '/industries/retail-media/', link: ['Market size, screens and measurement, with every figure linked to its source: see ', 'in-store retail media statistics', '.'] },
  10785: { name: 'Run Your Own RMN', path: '/run-your-own-rmn/', link: ['Planning a network? See the sourced ', 'in-store retail media statistics', '.'] },
  3266: { name: 'White Label Retail Media Platform', path: '/white-label-retail-media-platform/', link: ['Market size, screens and measurement, with every figure linked to its source: see ', 'in-store retail media statistics', '.'] },
  9845: { name: 'Fuel & Convenience', path: '/industries/convenience/', link: ['Fuel and convenience figures, each linked to its source: see ', 'in-store retail media statistics', '.'] },
  9986: { name: 'Grocery & Supermarkets', path: '/industries/grocery/', link: ['Grocery figures, each linked to its source: see ', 'in-store retail media statistics', '.'] },
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function loadData(p = DATA_PATH) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

/** The text a {{page.key}} token stands for (opening: its two sentences joined). */
export function tokenValue(page, key) {
  const v = page[key];
  if (v === undefined) throw new Error(`the data's page block has no "${key}"`);
  return Array.isArray(v) ? v.join(' ') : String(v);
}

/** The new page's Elementor data: the spec with every token filled (HTML-escaped). */
export function pageData(data = loadData(), spec = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'))) {
  const json = JSON.stringify(spec.sections).replace(/\{\{page\.([a-z0-9_]+)\}\}/g, (_, k) => JSON.stringify(esc(tokenValue(data.page, k))).slice(1, -1));
  return JSON.parse(json);
}

/** The SEO and social meta of the new page (SEOPress fields). */
export function seoMeta(data = loadData()) {
  const p = data.page;
  return {
    _seopress_titles_title: p.title, _seopress_titles_desc: p.meta,
    _seopress_social_fb_title: p.title, _seopress_social_fb_desc: p.meta,
    _seopress_social_twitter_title: p.title, _seopress_social_twitter_desc: p.meta,
  };
}

/** The link line's band: an Elementor V4 flexbox with one paragraph, like the comparison link band. */
export function linkBand(pageId) {
  const [before, anchor, after] = LINKS[pageId].link;
  const band = 'e-5a7b10c0-57a1';
  const para = 'e-5a7b10c1-57a2';
  return {
    id: '5a7b10c0', elType: 'e-flexbox',
    settings: { classes: { $$type: 'classes', value: [band] }, _cssid: { $$type: 'string', value: LINK_ID } },
    elements: [{
      id: '5a7b10c1', elType: 'widget', widgetType: 'e-paragraph',
      settings: { classes: { $$type: 'classes', value: [para] }, paragraph: { $$type: 'escaped-html', value: `${esc(before)}<a href="${NEW_PATH}">${esc(anchor)}</a>${esc(after)}` }, tag: { $$type: 'string', value: 'p' } },
      elements: [],
      styles: { [para]: { id: para, label: 'local', type: 'class', variants: [{ meta: { breakpoint: 'desktop', state: null }, props: { 'font-size': { $$type: 'size', value: { size: 16, unit: 'px' } }, 'text-align': { $$type: 'string', value: 'center' } }, custom_css: null }] } },
      editor_settings: { title: 'stats-link' }, version: '0.0',
    }],
    isInner: false,
    styles: { [band]: { id: band, label: 'local', type: 'class', variants: [{ meta: { breakpoint: 'desktop', state: null }, props: { padding: { $$type: 'dimensions', value: { 'block-start': { $$type: 'size', value: { size: 0, unit: 'px' } }, 'block-end': { $$type: 'size', value: { size: 48, unit: 'px' } }, 'inline-start': { $$type: 'size', value: { size: 20, unit: 'px' } }, 'inline-end': { $$type: 'size', value: { size: 20, unit: 'px' } } } }, 'align-items': { $$type: 'string', value: 'center' } }, custom_css: null }] } },
    editor_settings: { title: 'Statistics link band (ph-stats-link, ticket Ln0LKfIbrUTiRubxMAtq)' }, version: '0.0',
  };
}

export function hasLink(data) {
  const s = JSON.stringify(data);
  return s.includes(NEW_PATH) || s.includes(NEW_PATH.replace(/\//g, '\\/'));
}

const titleOf = (e) => (e && e.editor_settings && e.editor_settings.title) || (e && e.settings && !Array.isArray(e.settings) && e.settings._title) || '';

/** Add the link band to one linking page's data. Returns { data, changes }. */
export function applyLink(pageId, data) {
  if (!LINKS[pageId]) throw new Error(`no link line for page ${pageId}`);
  if (!Array.isArray(data)) throw new Error(`page ${pageId}: Elementor data is not a list`);
  const out = JSON.parse(JSON.stringify(data));
  if (hasLink(out)) return { data: out, changes: [`already links to ${NEW_PATH}`] };
  let at = out.findIndex((e) => /\(ph-connected\)/.test(titleOf(e)));
  let where = 'after the ph-connected band';
  if (at < 0) { at = out.findIndex((e) => titleOf(e) === 'cmp-link-band'); where = 'after the comparison link band'; }
  if (at < 0) { at = out.length - 1; where = 'at the end'; }
  out.splice(at + 1, 0, linkBand(pageId));
  return { data: out, changes: [`link line added ${where} (top-level position ${at + 2} of ${out.length})`] };
}

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

const SITE = 'https://personalisationhub.com';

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
    if (edge && i < 4) { await new Promise((s) => setTimeout(s, 10000 * (i + 1))); continue; }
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
    if (page.meta[k] !== undefined && page.meta[k] !== null && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

/** The new page (any status) on the slug, or null. */
async function findNewPage() {
  const list = await wp('GET', `/wp/v2/pages?context=edit&status=publish,draft,pending,private,future&per_page=10&slug=${SLUG}`);
  return list[0] || null;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: stats-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check');
    return 2;
  }
  let rc = 0;
  const data = loadData();
  const existing = await findNewPage();
  if (cmd === 'check') {
    const ok = existing && existing.status === 'publish';
    console.log(`${ok ? 'OK     ' : 'MISSING'} ${NEW_PATH} ${existing ? `page ${existing.id}, status ${existing.status}` : 'no page on the slug'}`);
    if (!ok) rc = 1;
  } else if (cmd === 'plan') {
    console.log(`${NEW_PATH}: ${existing ? `page ${existing.id} exists (${existing.status})` : 'no page yet; preview makes it as a draft'}`);
  } else if (cmd === 'preview') {
    const body = {
      title: data.page.page_title, slug: SLUG, status: 'draft', template: 'elementor_header_footer', parent: 0,
      comment_status: 'closed', ping_status: 'closed', featured_media: FEATURED_IMAGE,
      meta: { _elementor_edit_mode: 'builder', _elementor_template_type: 'wp-page', _elementor_data: JSON.stringify(pageData(data)), ...seoMeta(data) },
    };
    if (existing && existing.status === 'publish') throw new Error(`${NEW_PATH} is already published (page ${existing.id}); a build never changes a live page`);
    const made = existing ? await wp('POST', `/wp/v2/pages/${existing.id}`, body) : await wp('POST', '/wp/v2/pages', body);
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(pageData(data));
    console.log(`${NEW_PATH} => draft ${made.id} "${back.title.raw}" slug ${back.slug}, status ${back.status}, comments ${back.comment_status}, template ${back.template}, data ${same ? 'equal to the spec' : 'DIFFERS'}`);
    console.log(`PREVIEW page ${made.id} ${SITE}/?page_id=${made.id}&preview=true`);
    if (back.status !== 'draft' || !same) rc = 1;
  }
  for (const id of Object.keys(LINKS).map(Number)) {
    const edit = LINKS[id];
    const page = await readPage(id);
    const live = dataOf(page);
    if (cmd === 'check') {
      const ok = hasLink(live);
      console.log(`${ok ? 'OK     ' : 'MISSING'} ${id} ${edit.name}`);
      if (!ok) rc = 1;
      continue;
    }
    const { data: edited, changes } = applyLink(id, live);
    console.log(`${id} ${edit.name} (${edit.path}), status ${page.status}, modified ${page.modified_gmt}`);
    for (const c of changes) console.log('  - ' + c);
    if (cmd === 'preview') {
      const ticket = arg('--ticket');
      if (!ticket) throw new Error('preview needs --ticket <id>');
      const title = `${page.title.raw} (preview ${ticket})`;
      const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
      const old = found.find((p) => p.title.raw === title);
      const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, edited) };
      const made = old ? await wp('POST', `/wp/v2/pages/${old.id}`, body) : await wp('POST', '/wp/v2/pages', body);
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(edited);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
      console.log(`PREVIEW copy ${made.id} source ${id} ${SITE}/?page_id=${made.id}&preview=true`);
      if (back.status !== 'draft' || !same) rc = 1;
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
      if (hasLink(live)) continue;
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(edited) } });
      const back = await readPage(id);
      const ok = hasLink(dataOf(back));
      console.log(`  => live page ${id} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${dir}/page-${id}.json`);
      if (!ok) rc = 1;
    }
  }
  return rc;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then((rc) => process.exit(rc), (e) => { console.error('stats-pages: ' + e.message); process.exit(2); });
}
