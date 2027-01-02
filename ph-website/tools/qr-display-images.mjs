#!/usr/bin/env node
// Store display images with a small QR panel (2 Jan 2027, ticket aSN5E9OeoDPPLlsQ0NdY): the two pictures on the site whose store
// display was filled by a QR code are replaced. ph-website/README.md -> "Store display images: a small QR panel, never a full-screen code".
//
// One description of the edits (MEDIA, TARGETS below), applied the same way to a preview draft copy (a build) and to the live page (the
// Deploy session), over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed).
//
//   node ph-website/tools/qr-display-images.mjs plan                      what would change on the live pages (reads only)
//   node ph-website/tools/qr-display-images.mjs preview --ticket <id> [--base <live id>=<draft id>,...]
//                                                                         draft copies with the edits (never a live page). --base copies
//                                                                         the Elementor data of another ticket's draft, so its text shows too
//   node ph-website/tools/qr-display-images.mjs apply --snapshots <dir> [--ticket <id>]   DEPLOY ONLY: snapshot each live page, write the edits, and bin
//                                                                         that ticket's preview drafts of these pages
//   node ph-website/tools/qr-display-images.mjs check [--public]          the live pages carry the edits; --public also reads every page of
//                                                                         the ticket as a visitor: no old file name anywhere in its source
//   node ph-website/tools/qr-display-images.mjs restore --snapshots <dir> put the old pictures back (only the pictures)
//
// Only the picture is changed, found by its attachment id in the page's own current data, so another ticket's edits are kept and a second
// run changes nothing. A page that shows neither the old nor the new picture is reported and left alone.

const SITE = 'https://personalisationhub.com';
const UP = SITE + '/wp-content/uploads/2027/01/';

/** The new Media Library images (composed by tools/qr-display-images/compose.py). */
export const MEDIA = {
  join: { id: 12059, file: 'store-display-campaign-scan-to-join-queue-qr.webp', w: 1680, h: 944, alt: 'A shopper holds up their phone to a store display playing a campaign, with a small scan-to-join QR code in the bottom right corner' },
  checkIn: { id: 12060, file: 'store-display-campaign-scan-to-check-in-qr.webp', w: 1680, h: 944, alt: 'A shopper holds up their phone to a store display playing a campaign, with a small scan-to-check-in QR code in the bottom right corner' },
  kiosk: { id: 12061, file: 'store-kiosk-campaign-scan-to-join-queue-qr.webp', w: 1366, h: 768, alt: 'Store kiosk playing a campaign with a small scan-to-join QR code in the bottom right corner, beside a phone showing the form to join the queue' },
};
/** The old pictures. They stay in the Media Library, unused. */
export const OLD = {
  10081: { file: '2026/11/ph-blog-hero-6622.jpg', w: 1680, h: 944 },
  10483: { file: '2026/11/8.webp', w: 1366, h: 768 },
};
/** Where each is shown. `featured`: the featured image (also the page's Open Graph image, and the article's thumbnail in the blog menu). */
export const TARGETS = [
  { kind: 'pages', id: 2711, path: '/retail-queue-management/', section: 'How Does Queueing Work?, step 1 "Join the Queue on Arrival"', old: 10483, media: 'kiosk', images: 1 },
  { kind: 'pages', id: 12030, path: '/best-retail-queue-management-software/', section: 'the picture in the hero', old: 10081, media: 'join', images: 1 },
  { kind: 'pages', id: 11056, path: '/connected-retail-experiences/', section: '"QR Control: the shopper scans to check in, then drives the screen", and the featured image', old: 10081, media: 'checkIn', images: 1, featured: true },
  { kind: 'posts', id: 6622, path: '/blog/', section: 'the featured image of "The personalised experience hierarchy", shown in the blog menu beside every article', old: 10081, media: 'checkIn', images: 0, featured: true },
];
/** Every address of the ticket, for check --public. */
export const PAGES = ['/', '/retail-queue-management/', '/retail-appointment-bookings/', '/best-retail-queue-management-software/', '/best-retail-appointment-scheduling-software/', '/?p=12019', '/?p=12021', '/?p=6622', '/connected-retail-experiences/', '/digital-signage/', '/personalisation/', '/store-sites/', '/industries/',
  ...['banking', 'convenience', 'fashion', 'grocery', 'hospitality', 'pharmacy', 'qsr', 'retail-media', 'telco'].map((s) => `/industries/${s}/`)];

export const mediaUrl = (m) => UP + m.file;
const clone = (x) => JSON.parse(JSON.stringify(x));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Any old file name, in any size, plain or JSON-escaped. "8-1.webp" is another picture. */
export const OLD_FILES = /2026\\*\/11\\*\/(?:ph-blog-hero-6622(?:-\d+x\d+)?\.(?:jpg|webp)|8(?:-\d+x\d+)?\.webp)/g;

/** Every picture setting in Elementor data: V3 { id, url, alt } and V4 { $$type: 'image-attachment-id', value }. */
export function pictures(data) {
  const out = [];
  const walk = (v) => {
    if (!v || typeof v !== 'object') return;
    if (v.$$type === 'image-attachment-id') out.push({ v4: true, ref: v, id: Number(v.value) });
    else if (!Array.isArray(v) && typeof v.url === 'string' && /\/uploads\//.test(v.url) && v.id) out.push({ v4: false, ref: v, id: Number(v.id) });
    for (const k of Object.keys(v)) walk(v[k]);
  };
  walk(data);
  return out;
}

/** Swap one attachment for another in Elementor data. Returns { data, swapped, already }; the input is untouched. */
export function swapData(data, oldId, m) {
  const out = clone(data);
  let swapped = 0;
  let already = 0;
  for (const p of pictures(out)) {
    if (p.id === m.id) already++;
    if (p.id !== oldId) continue;
    if (p.v4) p.ref.value = m.id;
    else Object.assign(p.ref, { id: m.id, url: mediaUrl(m), alt: m.alt });
    swapped++;
  }
  return { data: out, swapped, already };
}

/** The same swap in saved content (Elementor V4 keeps a rendered copy there): each <img> of the old picture becomes the new one. */
export function swapContent(html, oldId, m) {
  return String(html).replace(/<img\b[^>]*>/g, (tag) => {
    if (!new RegExp(OLD_FILES.source).test(tag) || !tag.includes(OLD[oldId].file.replace(/\.\w+$/, ''))) return tag;
    return tag
      .replace(/ srcset="[^"]*"/, '')
      .replace(/ src="[^"]*"/, ` src="${mediaUrl(m)}"`)
      .replace(/ id="\d+"/, ` id="${m.id}"`)
      .replace(/ alt="[^"]*"/, ` alt="${m.alt}"`);
  });
}

/** What one target becomes. base: Elementor data to start from (default: the page's own). */
export function edit(target, page, base) {
  const m = MEDIA[target.media];
  const now = base || JSON.parse((page.meta && page.meta._elementor_data) || '[]');
  const r = swapData(now, target.old, m);
  const problems = [];
  if (r.swapped + r.already !== target.images) problems.push(`${target.path}: ${r.swapped} old and ${r.already} new pictures, expected ${target.images} in all; left as it is`);
  let featured = page.featured_media;
  if (target.featured && featured === target.old) featured = m.id;
  else if (target.featured && featured !== m.id) problems.push(`${target.path}: the featured image is ${featured}, neither the old nor the new one; left as it is`);
  const raw = (page.content && page.content.raw) || '';
  const content = target.kind === 'pages' ? swapContent(raw, target.old, m) : raw;
  return { data: r.data, featured, content, problems, changed: r.swapped > 0 || featured !== page.featured_media || content !== raw };
}

/** The old file names a served page still holds: [] when none. */
export const publicProblems = (html) => [...new Set(String(html).match(OLD_FILES) || [])];

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

const UA = 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools';
const pause = (i) => new Promise((s) => setTimeout(s, 10000 * (i + 1)));

async function wp(method, path, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + path, {
      method,
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json', 'User-Agent': UA },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    // A read is retried; a write only when the answer is Cloudflare's own page, which never reached WordPress.
    const edge = (r.status === 429 || r.status === 503) && (method === 'GET' || /Just a moment|cloudflare/i.test(text));
    if (edge && i < 4) { await pause(i); continue; }
    if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}

async function publicText(path) {
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + path, { headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' } });
    const text = await r.text();
    if ((r.status === 429 || r.status === 503) && i < 4) { await pause(i); continue; }
    if (!r.ok) throw new Error(`GET ${path}: HTTP ${r.status}`);
    return text;
  }
}

const read = (t, id = t.id) => wp('GET', `/wp/v2/${t.kind}/${id}?context=edit`);
const dataOf = (p) => JSON.parse((p.meta && p.meta._elementor_data) || '[]');

function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && page.meta[k] !== '' && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  if (data.length) meta._elementor_data = JSON.stringify(data);
  return meta;
}

/** The fields a write sends: only what changes. */
function body(t, page, e) {
  const b = {};
  if (t.images && !same(e.data, dataOf(page))) b.meta = { _elementor_data: JSON.stringify(e.data) };
  if (e.featured !== page.featured_media) b.featured_media = e.featured;
  if (e.content !== page.content.raw) b.content = e.content;
  return b;
}
const isDone = (t, page) => { const e = edit(t, page); return !e.changed && !e.problems.length; };

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  const dir = arg('--snapshots');
  const ticket = arg('--ticket');
  if (!['plan', 'preview', 'apply', 'check', 'restore'].includes(cmd) || (['apply', 'restore'].includes(cmd) && !dir) || (cmd === 'preview' && !ticket)) {
    console.error('usage: qr-display-images.mjs plan | preview --ticket <id> [--base <live>=<draft>,...] | apply --snapshots <dir> [--ticket <id>] | check [--public] | restore --snapshots <dir>');
    return 2;
  }
  const fs = await import('node:fs');
  for (const m of Object.values(MEDIA)) {
    const a = await wp('GET', `/wp/v2/media/${m.id}?context=edit&_fields=id,source_url,alt_text,media_details`);
    if (a.source_url !== mediaUrl(m) || a.alt_text !== m.alt || a.media_details.width !== m.w || a.media_details.height !== m.h) { console.error(`media ${m.id} is not ${m.file} at ${m.w} x ${m.h} with the expected alt text`); return 1; }
  }
  const bases = Object.fromEntries(arg('--base').split(',').filter(Boolean).map((x) => x.split('=').map(Number)));
  const rows = [];
  for (const t of TARGETS) {
    const page = await read(t);
    rows.push({ t, page, e: edit(t, page, bases[t.id] ? dataOf(await read(t, bases[t.id])) : undefined) });
  }
  let rc = 0;
  for (const { t, page, e } of rows) {
    console.log(`${t.id} ${t.path} (${t.section}): ${e.changed ? `${t.old} -> ${MEDIA[t.media].id} ${MEDIA[t.media].file}` : 'nothing to change'}`);
    for (const p of e.problems) { console.log('  ! ' + p); rc = 1; }
    if (cmd === 'check' && !isDone(t, page)) { console.log('  MISSING: still shows the old picture'); rc = 1; }
  }
  if (cmd === 'check' && argv.includes('--public')) {
    for (const p of PAGES) {
      const html = await publicText(p);
      const left = publicProblems(html);
      const want = TARGETS.filter((t) => t.path === p).map((t) => MEDIA[t.media].file.replace(/\.\w+$/, '')).filter((f) => !html.includes(f));
      console.log(`${left.length || want.length ? 'FAIL' : 'OK  '} ${p}`);
      for (const x of left) console.log('  ! still names ' + x);
      for (const x of want) console.log('  ! does not show ' + x);
      if (left.length || want.length) rc = 1;
    }
  }
  if (cmd === 'plan' || cmd === 'check') return rc;
  if (cmd === 'restore') {
    for (const { t, page } of rows) {
      const snap = JSON.parse(fs.readFileSync(`${dir}/${t.kind}-${t.id}.json`, 'utf8'));
      const before = pictures(JSON.parse(snap._elementor_data || '[]')).filter((p) => p.id === t.old);
      const data = dataOf(page);
      let n = 0;
      for (const p of pictures(data)) if (p.id === MEDIA[t.media].id && before[n]) { const was = before[n++].ref; if (p.v4) p.ref.value = was.value; else Object.assign(p.ref, was); }
      const b = {};
      if (n) b.meta = { _elementor_data: JSON.stringify(data) };
      if (t.featured && page.featured_media === MEDIA[t.media].id) b.featured_media = t.old;
      // The saved copy goes back only while nobody has changed it since the swap.
      if (snap.content !== page.content.raw && swapContent(snap.content, t.old, MEDIA[t.media]) === page.content.raw) b.content = snap.content;
      if (Object.keys(b).length) await wp('POST', `/wp/v2/${t.kind}/${t.id}`, b);
      console.log(`  => ${t.id} ${Object.keys(b).length ? 'old picture put back' : 'nothing to put back'}`);
    }
    return 0;
  }
  // Everything is worked out before the first write: a page that is not as expected stops the run with the site unchanged.
  if (rc) { console.log('nothing was written'); return 1; }
  const drafts = async (t, page) => (await wp('GET', `/wp/v2/${t.kind}?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`)).filter((p) => p.title.raw === `${page.title.raw} (preview ${ticket})` && p.status === 'draft');
  for (const { t, page, e } of rows) {
    if (cmd === 'preview') {
      const title = `${page.title.raw} (preview ${ticket})`;
      const olds = await drafts(t, page);
      // Only a draft with this exact preview title is ever deleted (made again, because a REST write leaves Elementor's element cache).
      for (const o of olds) await wp('DELETE', `/wp/v2/${t.kind}/${o.id}?force=true`);
      const extra = t.kind === 'pages' ? { template: page.template } : { categories: page.categories, tags: page.tags, excerpt: page.excerpt.raw };
      const made = await wp('POST', `/wp/v2/${t.kind}`, { title, status: 'draft', content: e.content, featured_media: e.featured, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, e.data), ...extra });
      const back = await read(t, made.id);
      const ok = back.status === 'draft' && back.comment_status === 'closed' && back.featured_media === e.featured && same(dataOf(back), e.data) && !publicProblems(JSON.stringify(back)).length;
      console.log(`  PREVIEW ${JSON.stringify({ kind: t.kind === 'posts' ? 'post' : 'page', label: page.title.raw, id: made.id, sourceId: t.id, url: `${SITE}/?${t.kind === 'posts' ? 'p' : 'page_id'}=${made.id}&preview=true`, ok })}`);
      if (!ok) rc = 1;
      continue;
    }
    fs.mkdirSync(dir, { recursive: true });
    const file = `${dir}/${t.kind}-${t.id}.json`;
    // A second run never overwrites the first snapshot: it is what restore puts back.
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ id: t.id, modified_gmt: page.modified_gmt, featured_media: page.featured_media, _elementor_data: page.meta._elementor_data, content: page.content.raw }));
    const b = body(t, page, e);
    if (!Object.keys(b).length) { console.log(`  => ${t.id} already done; nothing written`); continue; }
    await wp('POST', `/wp/v2/${t.kind}/${t.id}`, b);
    const back = await read(t);
    const ok = back.status === page.status && isDone(t, back) && (!t.images || same(dataOf(back), e.data));
    console.log(`  => ${t.id} ${ok ? 'written and read back' : 'NOT as expected after the write: stopped'}; snapshot ${file}`);
    if (!ok) return 1;
  }
  if (cmd === 'apply' && ticket) for (const { t, page } of rows) for (const d of await drafts(t, page)) {
    await wp('DELETE', `/wp/v2/${t.kind}/${d.id}`);
    console.log(`  trashed preview draft ${d.id} "${d.title.raw}"`);
  }
  return rc;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => { console.error('qr-display-images: ' + e.message); process.exit(2); },
  );
}
