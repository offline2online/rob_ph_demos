#!/usr/bin/env node
// The header's Features menu: its order, a check of every place it is printed, and preview drafts (29 Dec 2026, ticket
// cMypD18FkGaFv2rhqgQB). ph-website/README.md -> "The Features menu's order". The live change itself is a one-time migration,
// snippets/ph-industry-enhancements/features-menu.php; tests/features-menu.test.mjs keeps ORDER below equal to the file's.
//
//   node ph-website/tools/features-menu.mjs check [--pages </a/,/b/>]     signed out: the menu on the served pages (default CHECK_PAGES).
//                                                                         Exit 0: right everywhere; 1: wrong on a page; 2: a page could not be read
//   node ph-website/tools/features-menu.mjs preview --ticket <id>         draft copies of PREVIEW_PAGES that show the new order (as ph-mcp,
//                                                                         PH_WP_MCP_AUTH, never printed; no live page is written)
//
// The header is one site-wide template, so a draft page prints the live header. Each draft therefore carries a small script that moves the
// header's own tiles and items into ORDER in the tester's browser: the nodes, icons, labels and links are the live ones. The script is on
// the drafts only and is never part of the deploy.

export const TICKET = 'cMypD18FkGaFv2rhqgQB';

/** The eight features, in order: three columns on a computer, so three rows (3, 3, 2). */
export const ORDER = [
  { path: '/personalisation/', label: 'Personalisation' },
  { path: '/digital-signage/', label: 'Digital Signage' },
  { path: '/white-label-retail-media-platform/', label: 'Retail Media Platform' },
  { path: '/retail-queue-management/', label: 'Queue Management' },
  { path: '/retail-appointment-bookings/', label: 'Appointment Bookings' },
  { path: '/localisation-geo-targeting/', label: 'Localisation' },
  { path: '/store-sites/', label: '(Context-Aware) Store Sites' },
  { path: '/ai-agents/', label: 'Built for AI' },
];

/** Printed after the eight in both lists by connected.php; it has no tile in the panel. */
export const LAST = '/connected-retail-experiences/';
export const CHECK_PAGES = ['/', '/industries/grocery/', '/digital-signage/'];
export const PREVIEW_PAGES = [
  { id: 3266, name: 'White Label Retail Media Platform (feature page)' },
  { id: 9986, name: 'Grocery & Supermarkets (industry page)' },
];

const SITE = 'https://personalisationhub.com';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools';

/** The paths a piece of the page links to, in order. */
const hrefs = (html) => [...String(html).matchAll(/<a\b[^>]*\bhref="([^"]*)"/g)].map((m) => m[1].replace(/^https?:\/\/[^/]+/, ''));

/** The markup of the <ul> that starts at `at`, its nested lists included; '' when it never closes. */
function listAt(html, at) {
  const tag = /<(\/?)ul\b[^>]*>/g;
  tag.lastIndex = at;
  let depth = 0;
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(at, tag.lastIndex);
  }
  return '';
}

/** What a served page's Features menu holds: panel = tiles [{ path, label, icon }], desktop and mobile = the lists' paths. null: not printed. */
export function menuOf(page) {
  const html = String(page);
  const out = { panel: null, desktop: null, mobile: null };
  const panel = html.indexOf('id="ekit-megamenu-panel-3208"');
  if (panel >= 0) {
    const end = html.indexOf('id="menu-item-4815"', panel); // Industry, the next top-level item.
    out.panel = html.slice(panel, end < 0 ? undefined : end).split(/(?=<div class="elementor-element [^>]*elementor-widget-elementskit-image-box)/).slice(1).map((tile) => ({
      path: hrefs(tile)[0] || '',
      label: ((/<h3[^>]*>([\s\S]*?)<\/h3>/.exec(tile) || [])[1] || '').replace(/<[^>]+>/g, '').trim(),
      icon: ((/<img\b[^>]*\bsrc="([^"]+)"/.exec(tile) || [])[1] || ''),
    }));
  }
  const desktop = html.search(/<ul\b[^>]*\bid="ekit-submenu-3208"/);
  if (desktop >= 0) out.desktop = hrefs(listAt(html, desktop));
  const item = html.search(/<li\b[^>]*\bmenu-item-3726\b/);
  const mobile = item < 0 ? -1 : html.indexOf('<ul', item);
  if (mobile >= 0) out.mobile = hrefs(listAt(html, mobile));
  return out;
}

/** What is wrong with a served page's Features menu: [] when all three places list the eight in ORDER. */
export function menuProblems(page) {
  const m = menuOf(page);
  const want = ORDER.map((o) => o.path);
  const out = [];
  const same = (name, got, exp) => {
    if (!got) out.push(`${name}: not on the page`);
    else if (got.join(' ') !== exp.join(' ')) out.push(`${name}: ${got.join(' ') || 'empty'}`);
  };
  same('desktop panel', m.panel && m.panel.map((t) => t.path), want);
  same('desktop list', m.desktop, [...want, LAST]);
  same('phone menu', m.mobile, [...want, LAST]);
  for (const t of m.panel || []) {
    const o = ORDER.find((x) => x.path === t.path);
    if (o && t.label !== o.label) out.push(`desktop panel: ${t.path} is labelled "${t.label}", not "${o.label}"`);
    if (!t.icon) out.push(`desktop panel: ${t.path} has no icon`);
  }
  return out;
}

/** Runs in the tester's browser on a preview draft: moves the header's own nodes into the order given. */
export function reorderInPage(paths) {
  const at = (el) => {
    const a = el.querySelector('a[href]');
    return a ? paths.indexOf(new URL(a.href, location.href).pathname) : -1;
  };
  const sort = (parent) => {
    if (!parent) return;
    const known = [...parent.children].filter((el) => at(el) >= 0);
    const sorted = [...known].sort((a, b) => at(a) - at(b));
    if (known.length !== paths.length || known.every((el, i) => el === sorted[i])) return;
    const next = known[known.length - 1].nextSibling; // what follows the eight stays after them.
    sorted.forEach((el) => parent.insertBefore(el, next));
  };
  const run = () => {
    sort(document.querySelector('#ekit-megamenu-panel-3208 .e-con-inner'));
    sort(document.querySelector('#ekit-submenu-3208'));
    document.querySelectorAll('li.menu-item-3726 > ul').forEach(sort);
  };
  run();
  document.addEventListener('DOMContentLoaded', run);
  window.addEventListener('elementor/popup/show', run); // the phone menu is put on the page when it opens.
}

/** The one element a preview draft has on top of its page. */
export const previewElement = () => ({
  id: 'phfmprv',
  elType: 'container',
  isInner: false,
  settings: { content_width: 'full', padding: { unit: 'px', top: '0', right: '0', bottom: '0', left: '0', isLinked: true } },
  elements: [{ id: 'phfmjs1', elType: 'widget', widgetType: 'html', settings: { html: `<script>(${reorderInPage})(${JSON.stringify(ORDER.map((o) => o.path))});</script>` }, elements: [] }],
});

/* ------------------------------------------------------------------ the site */

async function request(path, init = {}) {
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + path, { ...init, headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache', ...init.headers } });
    const text = await r.text();
    // Cloudflare's own 429, 503 or challenge page never reached WordPress, so even a write may be sent again.
    const edge = (r.status === 429 || r.status === 503) && (!init.method || init.method === 'GET' || /Just a moment|cloudflare/i.test(text));
    if (edge && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`${init.method || 'GET'} ${path}: HTTP ${r.status} ${text.slice(0, 200).replace(/\s+/g, ' ')}`);
    return text;
  }
}

async function wp(method, path, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  return JSON.parse(await request('/wp-json' + path, { method, headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }));
}

async function check(pages) {
  let rc = 0;
  for (const path of pages) {
    let miss;
    try {
      miss = menuProblems(await request(path));
    } catch (e) {
      console.log(`COULD NOT CHECK ${path}: ${e.message}`);
      rc = rc || 2;
      continue;
    }
    console.log(`${miss.length ? 'FAIL' : 'OK  '} ${path}`);
    for (const m of miss) console.log('  ! ' + m);
    if (miss.length) rc = 1;
  }
  return rc;
}

async function preview(ticket) {
  let rc = 0;
  for (const { id, name } of PREVIEW_PAGES) {
    const page = await wp('GET', `/wp/v2/pages/${id}?context=edit`);
    const title = `${page.title.raw} (preview ${ticket})`;
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
    // Only a draft with this exact preview title is ever deleted.
    for (const old of found.filter((p) => p.title.raw === title && p.status === 'draft')) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
    const data = [...JSON.parse(page.meta._elementor_data), previewElement()];
    const meta = { _elementor_data: JSON.stringify(data) };
    for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
      if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
    }
    const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta });
    const back = await wp('GET', `/wp/v2/pages/${made.id}?context=edit`);
    const ok = back.status === 'draft' && back.comment_status === 'closed' && back.meta._elementor_data === meta._elementor_data;
    console.log(`PREVIEW ${JSON.stringify({ label: `Features menu on ${name}`, id: made.id, sourceId: id, url: `${SITE}/?page_id=${made.id}&preview=true`, ok })}`);
    if (!ok) rc = 1;
  }
  return rc;
}

async function main(argv) {
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (argv[0] === 'check') return check(arg('--pages') ? arg('--pages').split(',') : CHECK_PAGES);
  if (argv[0] === 'preview' && arg('--ticket')) return preview(arg('--ticket'));
  console.error('usage: features-menu.mjs check [--pages </a/,/b/>] | preview --ticket <id>');
  return 2;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('features-menu: ' + e.message);
      process.exit(2);
    },
  );
}
