#!/usr/bin/env node
// Pubs & Hospitality page: the "Check-in" card (25 Dec 2026, ticket uFDGpcl8vUr1lWpDDqxW). Click and collect is not relevant for pubs
// and hospitality (Rob Geerdink, product owner, 24 Dec 2026), so the feature card headed "Check-in and click and collect" on
// /industries/hospitality/ is headed "Check-in". The card's text and its link stay word for word.
//
// One description of the edit (PAGE, CARD below), applied the same way to a preview draft copy (a build) and to the live page (the
// Deploy session), over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). ph-website/README.md ->
// "Pubs & Hospitality page: the Check-in card".
//
//   node ph-website/tools/hospitality-checkin-card.mjs plan                        what would change on the live page (reads only)
//   node ph-website/tools/hospitality-checkin-card.mjs preview --ticket <id>       a draft copy of the page with the new heading (never touches the live page)
//   node ph-website/tools/hospitality-checkin-card.mjs apply --snapshots <dir>     DEPLOY ONLY: snapshot the live page, then write the heading to it
//   node ph-website/tools/hospitality-checkin-card.mjs check [--public]            the live page's Elementor data reads "Check-in" and holds no click and
//                                                                                  collect (exit 0) or not (exit 1); --public also reads the served page,
//                                                                                  its ?format=md twin, its /llms.txt lines and its /llms-full.txt section
//   node ph-website/tools/hospitality-checkin-card.mjs restore --snapshots <dir>   put the saved heading back (only that one setting)
//
// Copy only, and one setting only: the heading widget is found by its Elementor id and changed only while it reads exactly the old
// words, so nothing else on the page changes and another ticket's changes to the same page are kept. The page is never replaced by a
// copy. Idempotent: a page that already reads "Check-in" is left as it is. A heading that reads neither (someone reworded it) is
// reported and not overwritten (exit 1).
//
// Only this page: the other industry pages keep click and collect where it applies, and no shared card or snippet file changes.
// The page's questions (industry-faq.php 'hospitality'), its twin (md.php) and its /llms.txt lines never mentioned click and collect;
// tests/hospitality-checkin-card.test.mjs keeps it that way.

export const TICKET = 'uFDGpcl8vUr1lWpDDqxW';

export const PAGE = { id: 9861, name: 'Pubs & Hospitality', path: '/industries/hospitality/' };

/** The card (an e-flexbox that links to /store-sites/) and the one line that changes. `from` is the text until now, `to` the new text. */
export const CARD = {
  container: '34f9e48',
  heading: '9b19579',
  from: 'Check-in and click and collect',
  to: 'Check-in',
  // What the card keeps, word for word (checked before and after the edit, never written).
  text: 'Booked guests check in on arrival and are seated faster.',
  link: 'Explore store sites',
  href: 'https://personalisationhub.com/store-sites/',
};

/** "click and collect", "click & collect" (as typed or as an entity), "click-and-collect", "click n collect", in any case. */
export const BANNED = /click[\s\u00a0-]*(?:and|&amp;|&#0?38;|&|n|'n')[\s\u00a0-]*collect/i;

/** The first element with this id, anywhere in the tree. */
export function findElement(elements, id) {
  for (const e of elements || []) {
    if (e.id === id) return e;
    const r = findElement(e.elements, id);
    if (r) return r;
  }
  return null;
}

/** Every string in a value (a setting may be a string, or a V4 object such as {"$$type":"escaped-html","value":"..."}). */
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
  return out;
}

/** Every settings string of every element in the tree (never ids or types). */
export function settingsStrings(elements, out = []) {
  for (const e of elements || []) {
    if (e.settings && !Array.isArray(e.settings)) strings(e.settings, out);
    settingsStrings(e.elements, out);
  }
  return out;
}

/** The settings strings that still mention click and collect: [] when the page's copy is clean. */
export const mentions = (data) => settingsStrings(data).filter((s) => BANNED.test(s));

/** A V4 heading's text: its `title` is {"$$type":"escaped-html","value":"..."}; a plain string is read too. */
const titleOf = (el) => (el && el.settings && !Array.isArray(el.settings) ? (typeof el.settings.title === 'string' ? el.settings.title : el.settings.title && el.settings.title.value) : undefined);

function setTitle(el, text) {
  if (typeof el.settings.title === 'string') el.settings.title = text;
  else el.settings.title = { ...el.settings.title, value: text };
}

/** What the card must keep: [] when its text, its link text and its destination are there, word for word. */
export function cardKept(data) {
  const card = findElement(data, CARD.container);
  if (!card) return [`card ${CARD.container} is not on the page`];
  const all = strings(card.settings && !Array.isArray(card.settings) ? card.settings : {}).concat(settingsStrings(card.elements));
  const out = [];
  if (!all.includes(CARD.text)) out.push(`card text is not "${CARD.text}"`);
  if (!all.includes(CARD.link)) out.push(`link text is not "${CARD.link}"`);
  if (!all.includes(CARD.href)) out.push(`link does not go to ${CARD.href}`);
  return out;
}

/**
 * Apply the edit to the page's Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }: `data` is a
 * new array, `changes` says what was done, `problems` what could not be (the heading is then left exactly as it is).
 */
export function applyEdit(data) {
  if (!Array.isArray(data)) throw new Error(`page ${PAGE.id}: Elementor data is not a list`);
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const el = findElement(out, CARD.heading);
  const inCard = el && findElement([findElement(out, CARD.container) || {}], CARD.heading) === el;
  const now = titleOf(el);
  if (!el) problems.push(`heading ${CARD.heading} is not on the page; nothing changed`);
  else if (!inCard) problems.push(`heading ${CARD.heading} is no longer in card ${CARD.container}; left as it is`);
  else if (now === CARD.to) changes.push('card heading: already reads "Check-in"');
  else if (now === CARD.from) {
    setTitle(el, CARD.to);
    changes.push(`card heading: "${CARD.from}" becomes "${CARD.to}"`);
  } else problems.push(`card heading reads "${String(now)}", neither the old nor the new words; left as it is`);
  for (const k of cardKept(out)) problems.push(`${k} (not changed by this tool; check the card by hand)`);
  for (const s of mentions(out)) problems.push(`still mentions click and collect: "${s.slice(0, 80)}"`);
  return { data: out, changes, problems };
}

/** True when the data reads "Check-in" on the card, keeps the card's text and link, and mentions click and collect nowhere. */
export function isApplied(data) {
  return titleOf(findElement(data, CARD.heading)) === CARD.to && cardKept(data).length === 0 && mentions(data).length === 0;
}

/** Put a saved heading back into the page as it is now (only that one setting). */
export function restoreEdit(data, savedTitle) {
  const out = JSON.parse(JSON.stringify(data));
  const el = findElement(out, CARD.heading);
  if (!el) throw new Error(`heading ${CARD.heading} is not on the page`);
  setTitle(el, savedTitle);
  return out;
}

/** The visible text of an HTML or markdown document, on one line. Scripts stay in when `scripts` is true (the JSON-LD is page source). */
export function plainText(doc, scripts = false) {
  let s = String(doc).replace(/<style[\s\S]*?<\/style>/gi, ' ');
  if (!scripts) s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;|&#0?38;/g, '&')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\\u0026/g, '&')
    .replace(/\s+/g, ' ');
}

/** What a served copy of the page gets wrong: [] when it mentions click and collect nowhere (JSON-LD and attributes included). */
export function publicProblems(doc) {
  const out = [];
  const m = String(doc).match(new RegExp('.{0,40}' + BANNED.source + '.{0,40}', 'i')) || plainText(doc, true).match(new RegExp('.{0,40}' + BANNED.source + '.{0,40}', 'i'));
  if (m) out.push(`mentions click and collect: "${m[0].replace(/\s+/g, ' ').trim()}"`);
  return out;
}

/** The served HTML page: no click and collect anywhere in its source, and the card as it should read. */
export function pageProblems(html) {
  const out = publicProblems(html);
  const text = plainText(html);
  if (!/<h3[^>]*>\s*Check-in\s*<\/h3>/.test(String(html))) out.push('no h3 that reads exactly "Check-in"');
  if (!text.includes(CARD.text)) out.push(`card text missing: "${CARD.text}"`);
  if (!text.includes(CARD.link)) out.push(`link text missing: "${CARD.link}"`);
  return out;
}

/** The part of /llms-full.txt that is this page (from its URL line to the next "---" rule). */
export function fullSection(full) {
  const s = String(full);
  const at = s.indexOf('URL: https://personalisationhub.com' + PAGE.path);
  if (at < 0) return '';
  const end = s.indexOf('\n---\n', at);
  return s.slice(at, end < 0 ? undefined : end);
}

/** The /llms.txt lines that link to this page. */
export const llmsLines = (llms) => String(llms).split('\n').filter((l) => l.includes('personalisationhub.com' + PAGE.path));

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

const SITE = 'https://personalisationhub.com';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools';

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

async function publicText(path) {
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + path, { headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache' } });
    const text = await r.text();
    if ((r.status === 429 || r.status === 503) && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`GET ${path}: HTTP ${r.status}`);
    return text;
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

async function checkPublic() {
  let rc = 0;
  const say = (where, miss) => {
    console.log(`${miss.length ? 'FAIL' : 'OK  '} ${where}`);
    for (const m of miss) console.log('  ! ' + m);
    if (miss.length) rc = 1;
  };
  say(PAGE.path, pageProblems(await publicText(PAGE.path)));
  say(PAGE.path + '?format=md', publicProblems(await publicText(PAGE.path + '?format=md')));
  const lines = llmsLines(await publicText('/llms.txt'));
  say(`/llms.txt (${lines.length} lines for this page)`, lines.length ? publicProblems(lines.join('\n')) : ['no line links to this page']);
  const section = fullSection(await publicText('/llms-full.txt'));
  say('/llms-full.txt (this page\'s section)', section ? publicProblems(section) : ['this page has no section']);
  return rc;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check', 'restore'].includes(cmd)) {
    console.error('usage: hospitality-checkin-card.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check [--public] | restore --snapshots <dir>');
    return 2;
  }
  const page = await readPage(PAGE.id);
  const now = dataOf(page);
  if (cmd === 'check') {
    const ok = isApplied(now);
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${PAGE.id} ${PAGE.name}: Elementor data`);
    if (!ok) for (const m of [titleOf(findElement(now, CARD.heading)) === CARD.to ? null : `card heading reads "${titleOf(findElement(now, CARD.heading))}"`, ...cardKept(now), ...mentions(now).map((s) => `mentions click and collect: "${s.slice(0, 80)}"`)].filter(Boolean)) console.log('  ! ' + m);
    const pub = argv.includes('--public') ? await checkPublic() : 0;
    return ok && !pub ? 0 : 1;
  }
  const fs = await import('node:fs');
  if (cmd === 'restore') {
    const dir = arg('--snapshots');
    if (!dir) throw new Error('restore needs --snapshots <dir>');
    const snap = JSON.parse(fs.readFileSync(`${dir}/page-${PAGE.id}.json`, 'utf8'));
    const data = restoreEdit(now, snap.title);
    if (JSON.stringify(data) === JSON.stringify(now)) {
      console.log(`live page ${PAGE.id} already reads "${snap.title}"; nothing written`);
      return 0;
    }
    await wp('POST', `/wp/v2/pages/${PAGE.id}`, { meta: { _elementor_data: JSON.stringify(data) } });
    const ok = titleOf(findElement(dataOf(await readPage(PAGE.id)), CARD.heading)) === snap.title;
    console.log(`live page ${PAGE.id}: card heading ${ok ? `restored to "${snap.title}"` : 'NOT as expected after the restore'}`);
    return ok ? 0 : 1;
  }
  const { data, changes, problems } = applyEdit(now);
  let rc = problems.length ? 1 : 0;
  console.log(`${PAGE.id} ${PAGE.name} (${PAGE.path}), status ${page.status}, modified ${page.modified_gmt}`);
  for (const c of changes) console.log('  - ' + c);
  for (const p of problems) console.log('  ! ' + p);
  if (cmd === 'plan') return rc;
  if (cmd === 'preview') {
    const ticket = arg('--ticket');
    if (!ticket) throw new Error('preview needs --ticket <id>');
    const title = `${page.title.raw} (preview ${ticket})`;
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
    // A REST write does not clear Elementor's element cache, so an earlier draft copy is made again rather than updated. Only a
    // draft with this exact preview title is ever deleted.
    for (const old of found.filter((p) => p.title.raw === title && p.status === 'draft')) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
    const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) });
    const back = await readPage(made.id);
    const ok = back.status === 'draft' && back.comment_status === 'closed' && JSON.stringify(dataOf(back)) === JSON.stringify(data) && isApplied(dataOf(back));
    console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${ok ? 'equal to the edited copy' : 'DIFFERS'}`);
    console.log(`  PREVIEW ${JSON.stringify({ label: `Page: ${PAGE.name} (card heading "Check-in")`, id: made.id, sourceId: PAGE.id, url: `${SITE}/?page_id=${made.id}&preview=true`, ok })}`);
    if (!ok) rc = 1;
  }
  if (cmd === 'apply') {
    const dir = arg('--snapshots');
    if (!dir) throw new Error('apply needs --snapshots <dir> (the heading is saved there before it is changed)');
    if (problems.length) {
      console.log('  => not written: see the "!" lines');
      return 1;
    }
    fs.mkdirSync(dir, { recursive: true });
    const file = `${dir}/page-${PAGE.id}.json`;
    // A second run never overwrites the first snapshot: it is what restore puts back.
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ id: PAGE.id, modified_gmt: page.modified_gmt, element: CARD.heading, title: titleOf(findElement(now, CARD.heading)), _elementor_data: page.meta._elementor_data }));
    if (JSON.stringify(data) === JSON.stringify(now)) {
      console.log(`  => live page ${PAGE.id} already reads "Check-in"; nothing written`);
      return 0;
    }
    await wp('POST', `/wp/v2/pages/${PAGE.id}`, { meta: { _elementor_data: JSON.stringify(data) } });
    const back = dataOf(await readPage(PAGE.id));
    const ok = isApplied(back) && JSON.stringify(back) === JSON.stringify(data);
    console.log(`  => live page ${PAGE.id} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${file}`);
    if (!ok) rc = 1;
  }
  return rc;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('hospitality-checkin-card: ' + e.message);
      process.exit(2);
    },
  );
}
