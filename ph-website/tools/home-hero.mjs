#!/usr/bin/env node
// The one hero pattern on the home page (25 Dec 2026, ticket kfe9gLAXq4uMRp7YFzaq): https://personalisationhub.com/ (page 2389) failed
// the rendered layout check (tests/hero-layout.mjs) at both sizes: its hero text was two paragraphs, so one of them sat between the
// H1 and the intro, and at 1280x800 the primary button ended below the fold (its bottom at 886px).
// ph-website/README.md -> "The one hero pattern on the home page".
//
// On the page's own Elementor data (no word of copy is added, removed or reworded; the H1 and the page title are not touched):
//   - the hero text's two paragraphs become one intro paragraph, word for word ("Personalisation Hub" stays bold);
//   - the hero band's desktop top padding goes from 200px to 100px, so the primary button is visible without scrolling at
//     1280x800. Tablet (60px) and mobile (80px) keep their own padding.
//
// One description of the edits, applied the same way to a preview draft copy (a build) and to the live page (the Deploy session),
// over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). Idempotent: a page that already carries the
// edits is left as it is. The page is never replaced by a copy: the edit is made on its own current data, so another ticket's
// changes to the page are kept. If the hero no longer looks as it did when this was written (the text is not two paragraphs, or
// the padding is not 200px), nothing is written to the live page and the tool says so (exit 1).
//
//   node ph-website/tools/home-hero.mjs plan                      what would change on the live page (reads only)
//   node ph-website/tools/home-hero.mjs preview --ticket <id>     a draft copy of the page with the edits (never the live page)
//   node ph-website/tools/home-hero.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot the live page, then write the edits
//   node ph-website/tools/home-hero.mjs check                     the live page carries the edits (exit 0) or not (exit 1)
//   node ph-website/tools/home-hero.mjs restore --snapshots <dir> DEPLOY ONLY: put back the data saved by apply

export const PAGE_ID = 2389; // the home page (the site's page_on_front)
export const LABEL = 'home'; // its label in tests/hero-layout.mjs
export const HERO_ID = '155fba3'; // the hero band ("Hero Banner")
export const H1_ID = 'ebefcf2'; // the text widget that holds the H1 (never changed here)
export const TEXT_ID = '2ebb72b'; // the hero text widget
export const PAD_WAS = 200; // the hero band's desktop top padding on 25 Dec 2026, px
export const PAD_TOP = 100; // and now: the button ends above the fold at 1280x800

function find(elements, pred) {
  for (const e of elements || []) {
    if (pred(e)) return e;
    const hit = find(e.elements, pred);
    if (hit) return hit;
  }
  return null;
}
const byId = (data, id) => find(data, (e) => e.id === id);

/** The top-level paragraphs of a text widget's HTML, each with its <p>...</p>; null when anything else sits between them. */
export function paragraphs(html) {
  const list = String(html || '').match(/<p\b[^>]*>[\s\S]*?<\/p>/g) || [];
  return list.join('') === String(html || '').replace(/>\s+</g, '><').trim() ? list : null;
}
const openTag = (p) => p.match(/^<p\b[^>]*>/)[0];
const inner = (p) => p.replace(/^<p\b[^>]*>/, '').replace(/<\/p>$/, '');
/** Words in a piece of HTML, as the layout check counts them. */
export const wordCount = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, '&').trim().split(/\s+/).filter(Boolean).length;
const padTop = (hero) => (hero.settings && hero.settings.padding ? Number(hero.settings.padding.top) : NaN);

/**
 * Apply the edits to the page's Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }: `data` is a
 * new array, `changes` says what was done, `problems` what could not be (the hero is not as it was: someone changed the page).
 */
export function applyEdits(data) {
  if (!Array.isArray(data)) throw new Error('home page: Elementor data is not a list');
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const hero = out.find((e) => e.id === HERO_ID);
  const h1 = hero && byId([hero], H1_ID);
  const text = hero && byId([hero], TEXT_ID);
  if (!hero || !h1 || !text) {
    problems.push(`hero band ${HERO_ID} with its H1 widget ${H1_ID} and text ${TEXT_ID} not found; nothing changed`);
    return { data: out, changes, problems };
  }

  // 1. The hero text: one intro paragraph.
  const ps = paragraphs(text.settings.editor);
  if (ps && ps.length === 1) changes.push('hero text already one intro paragraph');
  else if (!ps || ps.length !== 2) problems.push(`hero text ${TEXT_ID} has ${ps ? ps.length : 'unreadable'} paragraph(s), not the 2 it had on 25 Dec 2026; text left as it is`);
  else {
    text.settings.editor = `${openTag(ps[0])}${ps.map(inner).join(' ')}</p>`;
    changes.push(`hero text: 2 paragraphs joined into one intro paragraph of ${wordCount(text.settings.editor)} words, word for word`);
  }

  // 2. The hero band's desktop top padding, so the primary button is above the fold at 1280x800.
  const top = padTop(hero);
  if (top === PAD_TOP) changes.push(`hero top padding already ${PAD_TOP}px on desktop`);
  else if (top !== PAD_WAS) problems.push(`hero band ${HERO_ID} has a desktop top padding of ${Number.isNaN(top) ? 'none' : top + 'px'}, not the ${PAD_WAS}px it had on 25 Dec 2026; padding left as it is`);
  else {
    hero.settings.padding = { ...hero.settings.padding, top: String(PAD_TOP) };
    changes.push(`hero top padding ${PAD_WAS}px -> ${PAD_TOP}px on desktop (tablet and mobile as before)`);
  }
  return { data: out, changes, problems };
}

/** True when the data carries both edits. */
export function isApplied(data) {
  const hero = Array.isArray(data) && data.find((e) => e.id === HERO_ID);
  const text = hero && byId([hero], TEXT_ID);
  if (!hero || !text || !byId([hero], H1_ID)) return false;
  const ps = paragraphs(text.settings.editor);
  return !!ps && ps.length === 1 && padTop(hero) === PAD_TOP;
}

/** Every visible word of the page's text widgets, headings and buttons, in page order (to prove no copy was added, lost or reworded). */
export function visibleWords(data) {
  const words = [];
  const walk = (e) => {
    const s = e.settings && !Array.isArray(e.settings) ? e.settings : {};
    for (const k of ['title', 'editor', 'text']) if (typeof s[k] === 'string') words.push(...s[k].replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean));
    (e.elements || []).forEach(walk);
  };
  (data || []).forEach(walk);
  return words;
}

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

const SITE = 'https://personalisationhub.com';

async function wp(method, path, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + path, {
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
    if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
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
  if (!['plan', 'preview', 'apply', 'check', 'restore'].includes(cmd)) {
    console.error('usage: home-hero.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check | restore --snapshots <dir>');
    return 2;
  }
  const fs = await import('node:fs');
  const id = PAGE_ID;
  if (cmd === 'restore') {
    const dir = arg('--snapshots');
    if (!dir) throw new Error('restore needs --snapshots <dir>');
    const file = `${dir}/page-${id}.json`;
    if (!fs.existsSync(file)) {
      console.log(`${id} Home: no snapshot in ${dir}, left as it is`);
      return 1;
    }
    const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
    await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: snap._elementor_data } });
    const same = (await readPage(id)).meta._elementor_data === snap._elementor_data;
    console.log(`${id} Home: ${same ? 'restored from' : 'NOT equal to'} ${file}`);
    return same ? 0 : 1;
  }
  const page = await readPage(id);
  const live = dataOf(page);
  if (cmd === 'check') {
    const ok = isApplied(live);
    console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} Home`);
    return ok ? 0 : 1;
  }
  let rc = 0;
  const { data, changes, problems } = applyEdits(live);
  console.log(`${id} Home (/), status ${page.status}, modified ${page.modified_gmt}`);
  for (const c of changes) console.log('  - ' + c);
  for (const p of problems) console.log('  ! ' + p);
  if (problems.length) {
    rc = 1;
    if (cmd === 'apply') {
      console.log('  => nothing was written'); // never write a half-edited hero to the live page
      return rc;
    }
  }
  if (cmd === 'preview') {
    const ticket = arg('--ticket');
    if (!ticket) throw new Error('preview needs --ticket <id>');
    const title = `${page.title.raw} (preview ${ticket})`;
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
    const old = found.find((p) => p.title.raw === title);
    const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) };
    const made = old ? await wp('POST', `/wp/v2/pages/${old.id}`, body) : await wp('POST', '/wp/v2/pages', body);
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(data);
    const ok = back.status === 'draft' && back.comment_status === 'closed' && same && isApplied(dataOf(back));
    console.log(`  PREVIEW ${JSON.stringify({ label: 'Page: Home (hero)', id: made.id, sourceId: id, url: `${SITE}/?page_id=${made.id}&preview=true`, status: back.status, comments: back.comment_status, ok })}`);
    if (!ok) rc = 1;
  }
  if (cmd === 'apply') {
    const dir = arg('--snapshots');
    if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(`${dir}/page-${id}.json`)) fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
    if (JSON.stringify(data) === JSON.stringify(live)) console.log(`  => live page ${id} already carries the edits; nothing was written`);
    else {
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(data) } });
      const back = await readPage(id);
      const ok = isApplied(dataOf(back)) && back.title.raw === page.title.raw && back.status === page.status;
      console.log(`  => live page ${id} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${dir}/page-${id}.json`);
      if (!ok) rc = 1;
    }
  }
  return rc;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('home-hero: ' + e.message);
      process.exit(2);
    },
  );
}
