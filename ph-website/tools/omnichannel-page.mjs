#!/usr/bin/env node
// Omnichannel personalisation page (15 Dec 2026, ticket CzF19shxuN94GBbYNMQj): /personalisation/ (page 3566) rebuilt on the industry
// pages' section pattern, with the guided walkthrough in place of the old campaign-launch block and three animated diagrams.
//
// The page's new sections are ph-website/elementor/personalisation-page.json: Elementor V4 elements using the industry pages' global
// classes, plus HTML widgets for the hero image, the three diagrams and the walkthrough frame. Three bands of the live page are KEPT as
// they are on the day it is applied, never copied from this repo: the partner logos (3f2b268), the connected retail experiences link
// line (c0ec7ed) and the pricing block (f32c13f). So the pricing block is unchanged, and another ticket's edit to a kept band survives.
//
// One description, applied the same way to a preview draft copy (a build) and to the live page (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). ph-website/pages/omnichannel-page.md.
//
//   node ph-website/tools/omnichannel-page.mjs plan                      what would change on the live page (reads only)
//   node ph-website/tools/omnichannel-page.mjs preview --ticket <id>     a draft copy of the page with the new sections (never touches the live page)
//   node ph-website/tools/omnichannel-page.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot the live page, then write the new sections to it
//   node ph-website/tools/omnichannel-page.mjs check                     the live page carries the new sections (exit 0) or not (exit 1)
//
// Idempotent: a page that already carries the sections is left as it is.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SPEC_PATH = path.join(HERE, '..', 'elementor', 'personalisation-page.json');
export const SPEC = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8'));
export const PAGE_ID = SPEC.page; // 3566
export const KEEP = SPEC.keep; // top-level bands taken from the live page as they are

/**
 * The page's Elementor data: the spec's sections in order, with each {keep: id} replaced by that top-level element of `live` (the page's
 * current data). Returns { data, problems }: a kept band that is not on the page is a problem, and nothing may then be written.
 */
export function buildPage(live) {
  if (!Array.isArray(live)) throw new Error('Elementor data is not a list');
  const problems = [];
  const data = [];
  for (const s of SPEC.sections) {
    if (!s.keep) {
      data.push(JSON.parse(JSON.stringify(s)));
      continue;
    }
    const el = live.find((e) => e && e.id === s.keep);
    if (!el) problems.push(`kept band ${s.keep} is not a top-level element of the page`);
    else data.push(JSON.parse(JSON.stringify(el)));
  }
  return { data, problems };
}

/** True when the data is exactly the spec's sections around the page's own kept bands. */
export function isApplied(data) {
  if (!Array.isArray(data) || data.length !== SPEC.sections.length) return false;
  return SPEC.sections.every((s, i) => (s.keep ? data[i] && data[i].id === s.keep : JSON.stringify(data[i]) === JSON.stringify(s)));
}

/** What leaves and what arrives, for `plan` and the deploy note. */
export function describe(live) {
  const title = (e) => (e.settings && !Array.isArray(e.settings) && (e.settings._title || (e.settings._cssid && e.settings._cssid.value))) || e.elType;
  const liveIds = live.map((e) => e.id);
  return {
    removed: live.filter((e) => !KEEP.includes(e.id) && !SPEC.sections.some((s) => s.id === e.id)).map((e) => `${e.id} ${title(e)}`),
    added: SPEC.sections.filter((s) => !s.keep && !liveIds.includes(s.id)).map((s) => `${s.id} ${title(s)}`),
    kept: KEEP.filter((id) => liveIds.includes(id)),
  };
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
    // Cloudflare in front of the site sometimes answers 429 or a "Just a moment..." challenge page. A read is retried; a write only
    // when the answer is Cloudflare's own page, which never reached WordPress.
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

/** The meta a draft copy carries: Elementor data and settings, and the SEOPress fields (so the preview shows the page's own head). */
function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) {
    if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  }
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: omnichannel-page.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check');
    return 2;
  }
  const page = await readPage(PAGE_ID);
  const live = dataOf(page);
  if (cmd === 'check') {
    const ok = isApplied(live);
    console.log(`${ok ? 'OK  ' : 'MISSING'} ${PAGE_ID} ${SPEC.path}`);
    return ok ? 0 : 1;
  }
  console.log(`${PAGE_ID} ${SPEC.path}, status ${page.status}, modified ${page.modified_gmt}`);
  if (isApplied(live)) {
    console.log('  - already carries the new sections; nothing to do');
    if (cmd !== 'preview') return 0;
  }
  const { data, problems } = buildPage(live);
  const d = describe(live);
  for (const x of d.removed) console.log('  - removed: ' + x);
  for (const x of d.added) console.log('  + added:   ' + x);
  console.log('  = kept as they are on the page: ' + d.kept.join(', '));
  for (const p of problems) console.log('  ! ' + p);
  if (problems.length) return 1;
  if (cmd === 'plan') return 0;
  if (cmd === 'preview') {
    const ticket = arg('--ticket');
    if (!ticket) throw new Error('preview needs --ticket <id>');
    const title = `${page.title.raw} (preview ${ticket})`;
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
    const old = found.find((p) => p.title.raw === title);
    const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) };
    const made = old ? await wp('POST', `/wp/v2/pages/${old.id}`, body) : await wp('POST', '/wp/v2/pages', body);
    const back = await readPage(made.id);
    const same = isApplied(dataOf(back));
    console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the new page' : 'DIFFERS'}`);
    return back.status === 'draft' && same ? 0 : 1;
  }
  // apply
  const dir = arg('--snapshots');
  if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/page-${PAGE_ID}.json`, JSON.stringify({ id: PAGE_ID, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
  await wp('POST', `/wp/v2/pages/${PAGE_ID}`, { meta: { _elementor_data: JSON.stringify(data) } });
  const back = await readPage(PAGE_ID);
  const ok = isApplied(dataOf(back));
  console.log(`  => live page ${PAGE_ID} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${dir}/page-${PAGE_ID}.json`);
  return ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('omnichannel-page: ' + e.message);
      process.exit(2);
    },
  );
}
