#!/usr/bin/env node
// Store Sites creative (15 Dec 2026, ticket 4Rzzo9Dt0GaJAOBeqHdE): every image on /store-sites/ (page 3477) replaced by images of the
// mobile store site doing what the copy beside it says, the flow-diagram image replaced by a native three-step Elementor section, and
// the six feature-card icons replaced by one line-icon set in the brand teal. ph-website/README.md -> "Store Sites creative".
//
// One description of the edits (MEDIA, IMAGES, ICONS, STEPS below), applied the same way to a preview draft copy (a build) and to the
// live page (the Deploy session), over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed).
//
//   node ph-website/tools/store-sites-creative.mjs plan                      what would change on the live page (reads only)
//   node ph-website/tools/store-sites-creative.mjs preview --ticket <id>     a draft copy of the page with the edits (never the live page)
//   node ph-website/tools/store-sites-creative.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot the live page, then write the edits
//   node ph-website/tools/store-sites-creative.mjs check                     the live page carries the edits (exit 0) or not (exit 1)
//
// The edits are made on the page's own current Elementor data (never a copy of another page), so another ticket's changes to the page
// are kept, and they are idempotent: an element that already shows its new image is left as it is. An element that is missing, or that
// shows neither the old nor the new image, is reported and left alone.
//
// The images are in the Media Library (uploaded by the build as ph-mcp; ids below). They were rendered with Chromium from the product
// walkthrough's own store-site, screen and HQ Admin components (snippets/ph-industry-enhancements/tour/tour.html, the fictional demo
// grocer "Farrowdale Markets", store "Riverbend") by tools/store-sites-creative/compose.cjs; the icon sources are the SVGs in
// tools/store-sites-creative/icons/ (the site refuses SVG uploads, so the Media Library holds them as 192px lossless WebP).

export const PAGE_ID = 3477;
export const PAGE_PATH = '/store-sites/';
export const STEPS_ID = 'ph-ss-steps'; // CSS id of the three-step section
const UP = 'https://personalisationhub.com/wp-content/uploads/2026/12/';

/** The new Media Library images: key -> attachment id, file, pixel size and alt text (empty alt = decorative). */
export const MEDIA = {
  hero: { id: 11112, file: 'store-sites-hero-store-site-and-in-store-screen.webp', w: 1600, h: 1400, alt: "A phone showing the Riverbend store site with today's offer and a Check in button, beside an in-store screen showing the same offer with a QR code" },
  stepAway: { id: 11113, file: 'store-site-away-from-store-mode.webp', w: 648, h: 1288, alt: 'The store site away from the store: store name, a campaign, directions, opening hours, the queue and appointments' },
  stepStore: { id: 11114, file: 'store-site-store-mode.webp', w: 648, h: 1288, alt: "The store site in store mode after check-in: a personalised offer and the shopper's place in the queue" },
  stepAisle: { id: 11115, file: 'store-site-aisle-section-mode.webp', w: 648, h: 1288, alt: "The store site connected to a store display in the aisle, showing that display's campaign and the deli counter queue" },
  arrival: { id: 11116, file: 'store-site-arrival-qr-check-in.webp', w: 1200, h: 1200, alt: "A shopper's phone has scanned the QR code on an in-store screen and the store site has switched to store mode" },
  offers: { id: 11118, file: 'store-site-personalised-offer-before-visit.webp', w: 1200, h: 1200, alt: 'A phone showing the store site with a personalised offer for a loyalty member before the store visit' },
  carAway: { id: 11119, file: 'store-site-away-from-store-directions.webp', w: 1200, h: 1200, alt: "The store site away from the store, with directions, opening hours and booking, next to the store's location on a map" },
  carStore: { id: 11120, file: 'store-site-store-mode-queue.webp', w: 1200, h: 1200, alt: 'Two phones in store mode: the checked-in store site with a personalised offer, and the queue screen with people in line and the wait time' },
  carAisle: { id: 11121, file: 'store-site-aisle-mode-display-in-sync.webp', w: 1200, h: 1200, alt: "An aisle display and the shopper's phone connected to it, both showing the same campaign" },
  carInsights: { id: 11122, file: 'shopper-insights-campaign-analytics.webp', w: 1200, h: 1200, alt: 'Campaign Insights in Personalisation Hub: total plays, playback time, views, average view duration and engagement score for a live campaign' },
  icContext: { id: 11123, file: 'ph-ss-context-aware.webp', w: 192, h: 192, alt: '' },
  icPersonalised: { id: 11124, file: 'ph-ss-personalised.webp', w: 192, h: 192, alt: '' },
  icResolve: { id: 11125, file: 'ph-ss-resolve-service.webp', w: 192, h: 192, alt: '' },
  icCheckIn: { id: 11126, file: 'ph-ss-check-in.webp', w: 192, h: 192, alt: '' },
  icStoreMode: { id: 11127, file: 'ph-ss-store-mode.webp', w: 192, h: 192, alt: '' },
  icAisle: { id: 11128, file: 'ph-ss-aisle-mode.webp', w: 192, h: 192, alt: '' },
};

/** Image widgets: element id -> [what it is, the old attachment id(s), the new media key]. */
export const IMAGES = {
  '4d3b78e': ['hero', [10532], 'hero'],
  '6892b06': ['Connect & Identify Customers', [10534], 'arrival'],
  f7f116a: ['Personalise Promotions', [10535], 'offers'],
  f4a36e4: ["carousel 1, 'Away from Store' Mode", [10536], 'carAway'],
  '9ca97c8': ['carousel 2, Store (Shopping) Mode', [10534], 'carStore'],
  ebc050e: ['carousel 3, Aisle/Section', [10537], 'carAisle'],
  '64dc1d2': ['carousel 4, Shopper Insights', [6805], 'carInsights'],
};

/** Feature-card image boxes: element id -> [card title, old attachment id, new icon key]. */
export const ICONS = {
  f394b60: ['Context-Aware', 3480, 'icContext'],
  '0d25a4c': ['Personalised', 3481, 'icPersonalised'],
  c669a16: ['Resolve Service Issues', 3483, 'icResolve'],
  c1ec562: ['Seamless Check-In', 3044, 'icCheckIn'],
  '09b71b2': ['Store-Mode', 3484, 'icStoreMode'],
  '1e4b6d2': ['Aisle/Section-Mode(s)', 3482, 'icAisle'],
};

/** The diagram image (element 9130f63, attachment 10533) in container 8c8c595 becomes three steps, each a phone and a one-line label. */
export const DIAGRAM = { container: '8c8c595', widget: '9130f63', oldId: 10533 };
export const STEPS = [
  { key: 'stepAway', ids: ['5c5a1a0', '5c5a1a1', '5c5a1a2', '5c5a1a3'], title: 'Away from store', line: 'Directions, opening hours and offers before the visit.' },
  { key: 'stepStore', ids: ['5c5a2a0', '5c5a2a1', '5c5a2a2', '5c5a2a3'], title: 'Store mode', line: 'Checked in: personalised offers and a place in the queue.' },
  { key: 'stepAisle', ids: ['5c5a3a0', '5c5a3a1', '5c5a3a2', '5c5a3a3'], title: 'Aisle/section mode', line: 'Connected to the nearest display, showing the same campaign.' },
];
const ROW_ID = '5c5a0a0';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const mediaUrl = (m) => UP + m.file;
const imageSetting = (m) => ({ url: mediaUrl(m), id: m.id, size: '', alt: m.alt, source: 'library' });

/**
 * One step's phone image as an HTML widget: an <img> with its width, height, alt text and loading="lazy" written out, because the
 * Elementor image widget has no loading control and WordPress leaves the first three content images on a page without it.
 */
export function stepImgHtml(m) {
  return `<img src="${mediaUrl(m)}" width="${m.w / 2}" height="${m.h / 2}" alt="${esc(m.alt)}" loading="lazy" decoding="async" style="display:block;width:240px;max-width:100%;height:auto;margin:0 auto">`;
}

/** The three-step row (Elementor V3 containers: three columns at desktop and tablet, stacked at 390px). */
export function stepsRow() {
  const col = (s, n) => ({
    id: s.ids[0],
    elType: 'container',
    settings: {
      _title: `Step ${n}: ${s.title}`,
      content_width: 'full',
      flex_direction: 'column',
      flex_align_items: 'center',
      flex_gap: { column: '12', row: '12', isLinked: true, unit: 'px', size: 12 },
      width: { unit: '%', size: 33, sizes: [] },
      width_mobile: { unit: '%', size: 100, sizes: [] },
    },
    elements: [
      { id: s.ids[1], elType: 'widget', widgetType: 'html', settings: { html: stepImgHtml(MEDIA[s.key]) }, elements: [], isInner: false },
      {
        id: s.ids[2], elType: 'widget', widgetType: 'heading',
        settings: { title: `${n}. ${s.title}`, header_size: 'h3', align: 'center', typography_typography: 'custom', typography_font_size: { unit: 'px', size: 22, sizes: [] }, typography_font_weight: '600' },
        elements: [], isInner: false,
      },
      { id: s.ids[3], elType: 'widget', widgetType: 'text-editor', settings: { editor: `<p>${esc(s.line)}</p>`, align: 'center' }, elements: [], isInner: false },
    ],
    isInner: true,
  });
  return {
    id: ROW_ID,
    elType: 'container',
    settings: {
      _title: 'Store site in three steps (ph-ss-steps)',
      _element_id: STEPS_ID,
      content_width: 'boxed',
      boxed_width: { unit: 'px', size: 1080, sizes: [] },
      flex_direction: 'row',
      flex_direction_mobile: 'column',
      flex_justify_content: 'center',
      flex_align_items: 'flex-start',
      flex_gap: { column: '32', row: '40', isLinked: false, unit: 'px', size: 32 },
      padding: { unit: 'px', top: '0', right: '0', bottom: '0', left: '0', isLinked: true },
    },
    elements: STEPS.map((s, i) => col(s, i + 1)),
    isInner: true,
  };
}

function walk(elements, fn, parent = null) {
  for (const e of elements || []) {
    fn(e, parent);
    walk(e.elements, fn, e);
  }
}
function find(elements, id) {
  let hit = null;
  walk(elements, (e) => { if (!hit && e.id === id) hit = e; });
  return hit;
}

/** Apply the edits to the page's Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }; input untouched. */
export function applyEdits(data) {
  if (!Array.isArray(data)) throw new Error('Elementor data is not a list');
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  for (const [id, [what, oldIds, key]] of Object.entries(IMAGES)) {
    const m = MEDIA[key];
    const w = find(out, id);
    const cur = w && w.settings && w.settings.image && Number(w.settings.image.id);
    if (!w || w.widgetType !== 'image') problems.push(`image ${id} (${what}) not found`);
    else if (cur === m.id) changes.push(`image ${id} (${what}) already shows ${m.file}`);
    else if (oldIds.includes(cur)) {
      w.settings.image = imageSetting(m);
      w.settings.image_size = 'full';
      changes.push(`image ${id} (${what}): ${cur} -> ${m.id} ${m.file}`);
    } else problems.push(`image ${id} (${what}) shows attachment ${cur}, neither the old nor the new image; left as it is`);
  }
  for (const [id, [title, oldId, key]] of Object.entries(ICONS)) {
    const m = MEDIA[key];
    const w = find(out, id);
    const cur = w && w.settings && w.settings.image && Number(w.settings.image.id);
    if (!w || w.widgetType !== 'image-box') problems.push(`icon ${id} (${title}) not found`);
    else if (cur === m.id) changes.push(`icon ${id} (${title}) already shows ${m.file}`);
    else if (cur === oldId) {
      w.settings.image = imageSetting(m);
      w.settings.thumbnail_size = 'full';
      delete w.settings.thumbnail_custom_dimension;
      changes.push(`icon ${id} (${title}): ${cur} -> ${m.id} ${m.file}`);
    } else problems.push(`icon ${id} (${title}) shows attachment ${cur}, neither the old nor the new icon; left as it is`);
  }
  const box = find(out, DIAGRAM.container);
  if (!box) problems.push(`diagram container ${DIAGRAM.container} not found`);
  else if (find(box.elements, ROW_ID)) changes.push('the three-step section is already there');
  else {
    const at = (box.elements || []).findIndex((e) => e.id === DIAGRAM.widget);
    const w = at >= 0 ? box.elements[at] : null;
    const cur = w && w.settings && w.settings.image && Number(w.settings.image.id);
    if (!w) problems.push(`diagram image ${DIAGRAM.widget} not found in ${DIAGRAM.container}`);
    else if (cur !== DIAGRAM.oldId) problems.push(`diagram image ${DIAGRAM.widget} shows attachment ${cur}, not the diagram ${DIAGRAM.oldId}; left as it is`);
    else {
      box.elements.splice(at, 1, stepsRow());
      box.settings = { ...(Array.isArray(box.settings) ? {} : box.settings), padding_mobile: { unit: 'px', top: '48', right: '16', bottom: '48', left: '16', isLinked: false } };
      changes.push(`diagram image ${DIAGRAM.widget} (${DIAGRAM.oldId}) -> three-step section #${STEPS_ID}`);
    }
  }
  return { data: out, changes, problems };
}

/** True when the data carries every edit. */
export function isApplied(data) {
  for (const [id, [, , key]] of Object.entries(IMAGES)) { const w = find(data, id); if (!w || Number(w.settings.image && w.settings.image.id) !== MEDIA[key].id) return false; }
  for (const [id, [, , key]] of Object.entries(ICONS)) { const w = find(data, id); if (!w || Number(w.settings.image && w.settings.image.id) !== MEDIA[key].id) return false; }
  return !!find(data, ROW_ID) && !find(data, DIAGRAM.widget);
}

/** Every attachment id the old page used for content images and icons (none may remain once applied). */
export const OLD_IDS = [...new Set([...Object.values(IMAGES).flatMap((v) => v[1]), ...Object.values(ICONS).map((v) => v[1]), DIAGRAM.oldId])];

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
    // Cloudflare sometimes answers 429 or a challenge page: a read is retried; a write only when the answer never reached WordPress.
    const edge = (r.status === 429 || r.status === 503) && (method === 'GET' || /Just a moment|cloudflare/i.test(text));
    if (edge && i < 4) { await new Promise((s) => setTimeout(s, 10000 * (i + 1))); continue; }
    if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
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

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: store-sites-creative.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check');
    return 2;
  }
  for (const m of Object.values(MEDIA)) {
    const a = await wp('GET', `/wp/v2/media/${m.id}?context=edit&_fields=id,source_url,alt_text,media_details`);
    if (!a.source_url.endsWith('/' + m.file) || (a.alt_text || '') !== m.alt) { console.error(`media ${m.id} is not ${m.file} with the expected alt text`); return 1; }
  }
  const page = await readPage(PAGE_ID);
  const live = dataOf(page);
  if (cmd === 'check') {
    const ok = isApplied(live);
    console.log(`${ok ? 'OK' : 'MISSING'} ${PAGE_ID} Store Sites`);
    return ok ? 0 : 1;
  }
  const { data, changes, problems } = applyEdits(live);
  console.log(`${PAGE_ID} Store Sites (${PAGE_PATH}), status ${page.status}, modified ${page.modified_gmt}`);
  for (const c of changes) console.log('  - ' + c);
  for (const p of problems) console.log('  ! ' + p);
  if (problems.length) return 1;
  if (cmd === 'plan') return 0;
  if (cmd === 'preview') {
    const ticket = arg('--ticket');
    if (!ticket) throw new Error('preview needs --ticket <id>');
    const title = `${page.title.raw} (preview ${ticket})`;
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
    const old = found.filter((p) => p.title.raw === title);
    const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) };
    const made = await wp('POST', '/wp/v2/pages', body);
    for (const o of old) { await wp('DELETE', `/wp/v2/pages/${o.id}`); console.log(`  => older preview draft ${o.id} moved to the trash`); }
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(data);
    console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
    return back.status === 'draft' && same ? 0 : 1;
  }
  const dir = arg('--snapshots');
  if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
  const fs = await import('node:fs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/page-${PAGE_ID}-creative.json`, JSON.stringify({ id: PAGE_ID, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
  await wp('POST', `/wp/v2/pages/${PAGE_ID}`, { meta: { _elementor_data: JSON.stringify(data) } });
  const ok = isApplied(dataOf(await readPage(PAGE_ID)));
  console.log(`  => live page ${PAGE_ID} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${dir}/page-${PAGE_ID}-creative.json`);
  return ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => { console.error('store-sites-creative: ' + e.message); process.exit(2); },
  );
}
