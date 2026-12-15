#!/usr/bin/env node
// Connected retail experiences (15 Dec 2026, ticket owfhEJZ3iaLuz7HInaWQ): the Elementor edits to the four pages that link to
// /connected-retail-experiences/ (Store Sites, Personalisation, Digital Signage and Home) and the Store Sites retitle.
//
// One description of the edits (EDITS below), applied the same way to a preview draft copy (a build) and to the live page (the
// Deploy session), over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). ph-website/README.md ->
// "Connected retail experiences page".
//
//   node ph-website/tools/connected-pages.mjs plan                      what would change on the live pages (reads only)
//   node ph-website/tools/connected-pages.mjs preview --ticket <id>     a draft copy of each page with the edits (never touches a live page)
//   node ph-website/tools/connected-pages.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot each live page, then write the edits to it
//   node ph-website/tools/connected-pages.mjs check                     live pages carry the edits (exit 0) or not (exit 1)
//
// The edits are idempotent: a page that already has the link line or the new H1 is left as it is, so a re-run changes nothing.
// A page is never replaced by a copy: the edit is made on the page's own current Elementor data, so another ticket's changes to the
// same page are kept.

export const NEW_PATH = '/connected-retail-experiences/';
export const LINK_ID = 'ph-cx-link'; // the link line's CSS id on every page
export const CONTAINER_ID = 'c0ec7ed';
export const WIDGET_ID = 'c0ec7e1';

/** page id -> what changes. `link` is the visible line: [text before, anchor text, text after]. */
export const EDITS = {
  3477: {
    name: 'Store Sites',
    path: '/store-sites/',
    link: ['Mobile store sites are one part of a connected store. See ', 'connected retail experiences, from phone to screen', '.'],
    h1: { elementId: 'cbd2dbf', from: "Connect your customer's journey when they arrive in-store", to: 'A mobile store site for every store' },
    seo: {
      title: 'Mobile Store Sites for Retail | Personalisation Hub',
      titleFrom: '(Context-Aware) Store Sites that update based on Customer Context | Personalisation Hub',
    },
  },
  3566: {
    name: 'Personalisation',
    path: '/personalisation/',
    link: ['See how QR Control and phone-to-screen browsing work in ', 'connected retail experiences', '.'],
  },
  7020: {
    name: 'Digital Signage',
    path: '/digital-signage/',
    link: ['Let shoppers drive a screen from their own phone: see ', 'connected retail experiences', '.'],
  },
  2389: {
    name: 'Home',
    path: '/',
    link: ['See how the phone, the screen and the store work together in ', 'connected retail experiences', '.'],
  },
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The link line's HTML (the text-editor widget's content). */
export function linkHtml(edit) {
  const [before, anchor, after] = edit.link;
  // The site's link blue, underlined and as typed (the theme's default link style is another colour and capitalises).
  return `<p>${esc(before)}<a href="${NEW_PATH}" style="color:#169BC2;text-decoration:underline;text-transform:none">${esc(anchor)}</a>${esc(after)}</p>`;
}

/** The new top-level container holding the link line (an Elementor V3 container with one text-editor widget). */
export function linkContainer(edit) {
  return {
    id: CONTAINER_ID,
    elType: 'container',
    settings: {
      _title: 'Connected retail experiences link (ph-cx-link)',
      content_width: 'boxed',
      flex_direction: 'column',
      padding: { unit: 'px', top: '24', right: '24', bottom: '48', left: '24', isLinked: false },
    },
    elements: [
      {
        id: WIDGET_ID,
        elType: 'widget',
        widgetType: 'text-editor',
        settings: { editor: linkHtml(edit), align: 'center', _element_id: LINK_ID },
        elements: [],
        isInner: false,
      },
    ],
    isInner: false,
  };
}

function find(elements, pred) {
  for (const e of elements || []) {
    if (pred(e)) return e;
    const hit = find(e.elements, pred);
    if (hit) return hit;
  }
  return null;
}

/** True when the page's data already links to the new page. */
export function hasLink(data) {
  return JSON.stringify(data).includes(NEW_PATH.replace(/\//g, '\\/')) || JSON.stringify(data).includes(NEW_PATH);
}

/**
 * Apply one page's edits to its Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }: `data` is a
 * new array, `changes` says what was done, `problems` what could not be (the H1 is neither the old nor the new text: someone
 * changed it, so it is left alone and reported).
 */
export function applyEdits(pageId, data) {
  const edit = EDITS[pageId];
  if (!edit) throw new Error(`no edits for page ${pageId}`);
  if (!Array.isArray(data)) throw new Error(`page ${pageId}: Elementor data is not a list`);
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  if (edit.h1) {
    const h = find(out, (e) => e.id === edit.h1.elementId && e.widgetType === 'heading');
    if (!h) problems.push(`H1 element ${edit.h1.elementId} not found`);
    else if (h.settings.title === edit.h1.to) changes.push('H1 already says the new text');
    else if (String(h.settings.title).trim() === edit.h1.from) {
      h.settings.title = edit.h1.to;
      changes.push(`H1 "${edit.h1.from}" -> "${edit.h1.to}"`);
    } else problems.push(`H1 element ${edit.h1.elementId} reads "${h.settings.title}", neither the old nor the new text; left as it is`);
  }
  if (hasLink(out)) changes.push('already links to ' + NEW_PATH);
  else {
    // Before the page's closing pricing band when it has one (every feature page and Home end with it), else at the end.
    let at = out.length;
    const last = out[out.length - 1];
    if (last && last.settings && !Array.isArray(last.settings) && /pricing/i.test(String(last.settings._title || ''))) at = out.length - 1;
    out.splice(at, 0, linkContainer(edit));
    changes.push(`link line added (top-level position ${at + 1} of ${out.length})`);
  }
  return { data: out, changes, problems };
}

/** True when the data carries every edit for the page. */
export function isApplied(pageId, data) {
  const edit = EDITS[pageId];
  const h = edit.h1 ? find(data, (e) => e.id === edit.h1.elementId) : null;
  return hasLink(data) && (!edit.h1 || (h && h.settings.title === edit.h1.to));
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
function copyMeta(page, data, seoTitle) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) {
    if (k.startsWith('_seopress_') && (typeof v === 'string' ? v !== '' : false)) meta[k] = v;
  }
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  if (seoTitle) meta._seopress_titles_title = seoTitle;
  return meta;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: connected-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check');
    return 2;
  }
  let rc = 0;
  for (const id of Object.keys(EDITS).map(Number)) {
    const edit = EDITS[id];
    const page = await readPage(id);
    const live = dataOf(page);
    if (cmd === 'check') {
      const titleOk = !edit.seo || page.meta._seopress_titles_title === edit.seo.title;
      const ok = isApplied(id, live) && titleOk;
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${edit.name}${titleOk ? '' : ' (SEO title not set)'}`);
      if (!ok) rc = 1;
      continue;
    }
    const { data, changes, problems } = applyEdits(id, live);
    console.log(`${id} ${edit.name} (${edit.path}), status ${page.status}, modified ${page.modified_gmt}`);
    for (const c of changes) console.log('  - ' + c);
    if (edit.seo) console.log(`  - SEO title "${page.meta._seopress_titles_title}" -> "${edit.seo.title}"`);
    for (const p of problems) console.log('  ! ' + p);
    if (problems.length) rc = 1;
    if (cmd === 'plan') continue;
    if (cmd === 'preview') {
      const ticket = arg('--ticket');
      if (!ticket) throw new Error('preview needs --ticket <id>');
      const title = `${page.title.raw} (preview ${ticket})`;
      const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
      const old = found.find((p) => p.title.raw === title);
      const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data, edit.seo && edit.seo.title) };
      const made = old ? await wp('POST', `/wp/v2/pages/${old.id}`, body) : await wp('POST', '/wp/v2/pages', body);
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(data);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
      if (back.status !== 'draft' || !same) rc = 1;
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
      const fs = await import('node:fs');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, seoTitle: page.meta._seopress_titles_title, _elementor_data: page.meta._elementor_data }));
      const meta = { _elementor_data: JSON.stringify(data) };
      if (edit.seo) meta._seopress_titles_title = edit.seo.title;
      await wp('POST', `/wp/v2/pages/${id}`, { meta });
      const back = await readPage(id);
      const ok = isApplied(id, dataOf(back)) && (!edit.seo || back.meta._seopress_titles_title === edit.seo.title);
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
      console.error('connected-pages: ' + e.message);
      process.exit(2);
    },
  );
}
