#!/usr/bin/env node
// The one hero pattern on four feature pages (17 Dec 2026, ticket FDoJ0cInWGm9VIZ94vPd): /retail-queue-management/ (2711),
// /retail-appointment-bookings/ (3035), /store-sites/ (3477) and /localisation-geo-targeting/ (3973) failed the rendered layout check
// (tests/hero-layout.mjs): more than a short subhead between the H1 and the intro, an H1 of four or five lines at 1280px and the
// primary button below the fold at 1280x800. ph-website/README.md -> "The one hero pattern on four feature pages".
//
// Per page, on the page's own Elementor data (no word of copy is added, removed or reworded):
//   - the hero text keeps its short bold subhead (where it has one) and ONE intro paragraph; the paragraphs that followed it move,
//     word for word, to a new band straight after the hero (CSS ID ph-hero-more), in a copy of the hero's own text widget;
//   - on Localisation the long bold sentence and the paragraph after it become one intro paragraph (the sentence stays bold);
//   - the H1 keeps its words, font, weight, case, tablet and mobile sizes; only its desktop size is set so it wraps to at most
//     three lines at 1280px (the two pages on the kit's 80px headline style get the same style typed out with the new size);
//   - on Queue Management the text column is widened (50% to 62%, the image column 52% to 40%), as its H1 is the longest.
//
// One description of the edits, applied the same way to a preview draft copy (a build) and to the live page (the Deploy session),
// over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). Idempotent: a page that already carries the
// edits is left as it is. A page is never replaced by a copy: the edit is made on the page's own current data, so another
// ticket's changes to the same page are kept. If a hero no longer looks as it did when this was written (the text widget has
// another number of paragraphs), nothing is changed on that page and the tool says so (exit 1).
//
//   node ph-website/tools/hero-fix-pages.mjs plan                      what would change on the live pages (reads only)
//   node ph-website/tools/hero-fix-pages.mjs preview --ticket <id>     a draft copy of each page with the edits (never a live page)
//   node ph-website/tools/hero-fix-pages.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot each live page, then write the edits
//   node ph-website/tools/hero-fix-pages.mjs check                     live pages carry the edits (exit 0) or not (exit 1)
//   node ph-website/tools/hero-fix-pages.mjs restore --snapshots <dir> DEPLOY ONLY: put back the data saved by apply

export const MORE_ID = 'ph-hero-more'; // the CSS ID of the band that takes the paragraphs moved out of the hero
export const BAND_ID = 'b0e7f101'; // its Elementor id
export const TEXT_ID = 'b0e7f102'; // the text widget in it
const H1_ID = 'cbd2dbf'; // the hero H1 (the same id on all four pages: they were built from one template)
const TEXT_SRC = '16ba2fa'; // the hero text widget

/**
 * Per page: the hero band, how many paragraphs the hero text has today (`was`), how many it keeps (`keep`; the rest move to the
 * band after the hero), `merge` (Localisation: its two paragraphs become one), the H1's desktop size in px, and column widths.
 */
export const EDITS = {
  2711: { name: 'Queue Management', label: 'retail-queue-management', path: '/retail-queue-management/', hero: '8dd72b1', was: 4, keep: 2, h1: 44, widths: { '56d8bb6': 62, c49672d: 40 } },
  3035: { name: 'Appointment Bookings', label: 'retail-appointment-bookings', path: '/retail-appointment-bookings/', hero: '8dd72b1', was: 4, keep: 2, h1: 48 },
  3477: { name: 'Store Sites', label: 'store-sites', path: '/store-sites/', hero: '02375d2', was: 3, keep: 1, h1: 64 },
  3973: { name: 'Localisation and Geo-Targeting', label: 'localisation-geo-targeting', path: '/localisation-geo-targeting/', hero: '8dd72b1', was: 2, keep: 1, merge: true, h1: 56 },
};

/**
 * The kit's headline style (global typography b2deeae, measured on the live pages: Kantumruy Pro 700, capitalised, 80px / 1.2 on
 * desktop, 65px on tablet, 48px / 1 on mobile), typed out so the desktop size alone can differ. Queue Management, Appointment
 * Bookings and AI Agents already carry exactly this block with 64px.
 */
export const H1_TYPOGRAPHY = {
  typography_typography: 'custom',
  typography_font_family: 'Kantumruy Pro',
  typography_font_size_tablet: { unit: 'px', size: 65, sizes: [] },
  typography_font_size_mobile: { unit: 'px', size: 48, sizes: [] },
  typography_font_weight: '700',
  typography_text_transform: 'capitalize',
  typography_font_style: 'normal',
  typography_text_decoration: 'none',
  typography_line_height: { unit: 'em', size: 1.2, sizes: [] },
  typography_line_height_mobile: { unit: 'em', size: 1, sizes: [] },
  typography_letter_spacing: { unit: 'px', size: 0, sizes: [] },
};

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
const inner = (p) => p.replace(/^<p\b[^>]*>/, '').replace(/<\/p>$/, '');
/** Words in a piece of HTML, as the layout check counts them. */
export const wordCount = (html) => String(html).replace(/<[^>]+>/g, ' ').replace(/&[a-z]+;/g, '&').trim().split(/\s+/).filter(Boolean).length;

/** The band that takes the moved paragraphs: full width, the hero's side padding, the text in a copy of the hero's own widget. */
function moreBand(textWidget, moved) {
  const settings = JSON.parse(JSON.stringify(textWidget.settings));
  for (const k of Object.keys(settings)) if (k.startsWith('eael_')) delete settings[k];
  settings.editor = moved.join('');
  settings._element_width = 'initial';
  settings._element_custom_width = { unit: '%', size: 62 };
  settings._element_width_tablet = 'initial';
  settings._element_custom_width_tablet = { unit: '%', size: 100 };
  settings._title = 'More about this feature (moved out of the hero)';
  return {
    id: BAND_ID,
    elType: 'container',
    isInner: false,
    settings: {
      _title: 'Hero: more (ticket FDoJ0cInWGm9VIZ94vPd)',
      _element_id: MORE_ID,
      content_width: 'full',
      flex_direction: 'column',
      padding: { unit: 'px', top: '0', right: '80', bottom: '80', left: '80', isLinked: false },
      padding_tablet: { unit: 'px', top: '0', right: '20', bottom: '60', left: '20', isLinked: false },
    },
    elements: [{ id: TEXT_ID, elType: 'widget', widgetType: 'text-editor', isInner: false, settings, elements: [] }],
  };
}

/**
 * Apply one page's edits to its Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }: `data` is
 * a new array, `changes` says what was done, `problems` what could not be (the hero is not as it was: someone changed the page).
 */
export function applyEdits(pageId, data) {
  const edit = EDITS[pageId];
  if (!edit) throw new Error(`no edits for page ${pageId}`);
  if (!Array.isArray(data)) throw new Error(`page ${pageId}: Elementor data is not a list`);
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const heroAt = out.findIndex((e) => e.id === edit.hero);
  const hero = out[heroAt];
  const h1 = hero && byId([hero], H1_ID);
  const text = hero && byId([hero], TEXT_SRC);
  if (!hero || !h1 || !text) {
    problems.push(`hero band ${edit.hero} with its H1 ${H1_ID} and text ${TEXT_SRC} not found; nothing changed`);
    return { data: out, changes, problems };
  }

  // 1. The hero text: a short subhead (where there is one) and one intro paragraph.
  const ps = paragraphs(text.settings.editor);
  const band = byId(out, BAND_ID);
  const want = edit.merge ? 1 : edit.keep;
  if (ps && ps.length === want && (edit.merge || band)) changes.push('hero text already a subhead and one intro paragraph');
  else if (!ps || ps.length !== edit.was || band) {
    problems.push(`hero text ${TEXT_SRC} has ${ps ? ps.length : 'unreadable'} paragraph(s), not the ${edit.was} it had on 17 Dec 2026; text left as it is`);
  } else if (edit.merge) {
    text.settings.editor = `<p>${ps.map(inner).join(' ')}</p>`;
    changes.push(`hero text: ${ps.length} paragraphs joined into one intro paragraph, word for word`);
  } else {
    text.settings.editor = ps.slice(0, edit.keep).join('');
    out.splice(heroAt + 1, 0, moreBand(text, ps.slice(edit.keep)));
    changes.push(`hero text keeps ${edit.keep} paragraph(s); ${ps.length - edit.keep} moved, word for word, to a new band #${MORE_ID} straight after the hero`);
  }

  // 2. The H1: the same style, with a desktop size that wraps to at most three lines at 1280px.
  const s = h1.settings;
  if (s.typography_typography === 'custom' && s.typography_font_size && +s.typography_font_size.size === edit.h1) changes.push(`H1 already ${edit.h1}px on desktop`);
  else {
    const from = s.typography_typography === 'custom' && s.typography_font_size ? s.typography_font_size.size + 'px' : "the kit's 80px headline style";
    if (s.typography_typography !== 'custom') {
      Object.assign(s, H1_TYPOGRAPHY);
      s.__globals__ = { ...(s.__globals__ || {}), typography_typography: '' };
    }
    s.typography_font_size = { unit: 'px', size: edit.h1, sizes: [] };
    changes.push(`H1 desktop size ${from} -> ${edit.h1}px (tablet 65px and mobile 48px as before)`);
  }

  // 3. Column widths (Queue Management only).
  for (const [id, size] of Object.entries(edit.widths || {})) {
    const col = byId([hero], id);
    if (!col) problems.push(`hero column ${id} not found; its width was not changed`);
    else if (col.settings.width && +col.settings.width.size === size) changes.push(`column ${id} already ${size}% wide`);
    else {
      const from = col.settings.width ? col.settings.width.size : 'auto';
      col.settings.width = { unit: '%', size };
      changes.push(`column ${id} width ${from}% -> ${size}% on desktop`);
    }
  }
  return { data: out, changes, problems };
}

/** True when the data carries every edit for the page. */
export function isApplied(pageId, data) {
  const edit = EDITS[pageId];
  const hero = edit && Array.isArray(data) && data.find((e) => e.id === edit.hero);
  const h1 = hero && byId([hero], H1_ID);
  const text = hero && byId([hero], TEXT_SRC);
  if (!h1 || !text) return false;
  const ps = paragraphs(text.settings.editor);
  if (!ps || ps.length !== (edit.merge ? 1 : edit.keep)) return false;
  if (!edit.merge && !byId(data, BAND_ID)) return false;
  if (h1.settings.typography_typography !== 'custom' || !h1.settings.typography_font_size || +h1.settings.typography_font_size.size !== edit.h1) return false;
  return Object.entries(edit.widths || {}).every(([id, size]) => {
    const col = byId([hero], id);
    return !!(col && col.settings.width && +col.settings.width.size === size);
  });
}

/** Every visible word of the page's text widgets and headings, in page order (to prove no copy was added, lost or reworded). */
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
    console.error('usage: hero-fix-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check | restore --snapshots <dir>');
    return 2;
  }
  const fs = await import('node:fs');
  let rc = 0;
  for (const id of Object.keys(EDITS).map(Number)) {
    const edit = EDITS[id];
    if (cmd === 'restore') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('restore needs --snapshots <dir>');
      const file = `${dir}/page-${id}.json`;
      if (!fs.existsSync(file)) {
        console.log(`${id} ${edit.name}: no snapshot in ${dir}, left as it is`);
        continue;
      }
      const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: snap._elementor_data } });
      const same = (await readPage(id)).meta._elementor_data === snap._elementor_data;
      console.log(`${id} ${edit.name}: ${same ? 'restored from' : 'NOT equal to'} ${file}`);
      if (!same) rc = 1;
      continue;
    }
    const page = await readPage(id);
    const live = dataOf(page);
    if (cmd === 'check') {
      const ok = isApplied(id, live);
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${edit.name}`);
      if (!ok) rc = 1;
      continue;
    }
    const { data, changes, problems } = applyEdits(id, live);
    console.log(`${id} ${edit.name} (${edit.path}), status ${page.status}, modified ${page.modified_gmt}`);
    for (const c of changes) console.log('  - ' + c);
    for (const p of problems) console.log('  ! ' + p);
    if (problems.length) {
      rc = 1;
      if (cmd === 'apply') continue; // never write a half-edited hero to a live page
    }
    if (cmd === 'plan') continue;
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
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
      if (back.status !== 'draft' || !same) rc = 1;
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.existsSync(`${dir}/page-${id}.json`)) fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(data) } });
      const back = await readPage(id);
      const ok = isApplied(id, dataOf(back));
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
      console.error('hero-fix-pages: ' + e.message);
      process.exit(2);
    },
  );
}
