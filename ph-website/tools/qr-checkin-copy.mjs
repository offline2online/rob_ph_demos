#!/usr/bin/env node
// QR Control page copy: lead with check-in (23 Dec 2026, ticket SQDPBA4KUzVDGdRNwkmy). The words on four Elementor pages that describe
// QR Control are changed, word for word, to the product owner's positioning: the shopper scans to check in, then drives the screen.
//
// One description of the wording (EDITS below), applied the same way to a preview draft copy (a build) and to the live page (the
// Deploy session), over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). ph-website/README.md ->
// "QR Control page copy: lead with check-in".
//
//   node ph-website/tools/qr-checkin-copy.mjs plan                      what would change on the live pages (reads only)
//   node ph-website/tools/qr-checkin-copy.mjs preview --ticket <id>     a draft copy of each page with the new words (never touches a live page)
//   node ph-website/tools/qr-checkin-copy.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot each live page, then write the new words to it
//   node ph-website/tools/qr-checkin-copy.mjs check                     live pages' Elementor data carries the new words (exit 0) or not (exit 1)
//   node ph-website/tools/qr-checkin-copy.mjs live                      the public pages, their markdown twins, /llms.txt and /llms-full.txt
//                                                                       carry the new words and none of the old ones (exit 0) or not (exit 1)
//
// Copy only. Each edit swaps one exact string for another inside the page's own current Elementor data, wherever that string sits
// (a V4 heading or paragraph, a V3 image box), so nothing else on the page changes and another ticket's changes to the same page
// are kept. A page is never replaced by a copy. The edits are idempotent: a page that already has the new words is left as it is.
// A line that reads neither the old nor the new words (someone changed it) is reported and not overwritten.
//
// The same new words are in snippet 10063: `cx_content()` in connected.php (the connected page's twin, FAQ-free sections, /llms.txt
// line and agent text) and the Fashion and Quick Service Restaurants twins in md.php. tests/qr-checkin-copy.test.mjs holds the two
// together. No FAQ question or answer is changed here: those come from the question bank.

export const TICKET = 'SQDPBA4KUzVDGdRNwkmy';

/** page id -> the lines that change. `from` is today's text and `to` the new text, both exact. */
export const EDITS = {
  11056: {
    name: 'Connected Retail Experiences',
    path: '/connected-retail-experiences/',
    texts: [
      {
        what: 'first section heading',
        from: 'QR Control: the shopper scans and drives the screen',
        to: 'QR Control: the shopper scans to check in, then drives the screen',
      },
      {
        what: 'first section, paragraph 1',
        from: 'A store screen with QR Control shows a QR code that keeps changing. The shopper scans it with their phone camera and the phone connects to that screen, with nothing to download.',
        to: 'A store screen with QR Control shows a QR code that keeps changing. The shopper scans it with their phone camera to check in, with nothing to download, and the visit joins the customer context your website and app already use.',
      },
      {
        what: 'first section, paragraph 2',
        from: 'From then on the phone is the remote control. The shopper picks a campaign on the phone and it plays on the screen, while a message with the next step appears on the phone. You switch QR Control on for the screens and zones where attention matters most.',
        to: 'From then on the phone is the remote control. The shopper picks a campaign on the phone and it plays on the screen, so they learn more about the products in that part of the store, and brands and advertisers get an engagement they can follow up through remarketing. You switch QR Control on for the screens and zones where attention matters most.',
      },
    ],
  },
  10002: {
    name: 'Fashion & Department Stores',
    path: '/industries/fashion/',
    texts: [
      {
        what: 'journey step 3 "In-store screens and QR", body line',
        from: 'QR Control lets shoppers browse the range on any screen from their own phone.',
        to: 'Shoppers scan a screen to check in with QR Control, then browse the range on it from their own phone.',
      },
    ],
  },
  10018: {
    name: 'Quick Service Restaurants',
    path: '/industries/qsr/',
    texts: [
      {
        what: 'journey step 4 "Dining room screens and QR", body line',
        from: 'QR Control lets diners interact with screens from their phone, with an offer for next time.',
        to: 'Diners scan a screen to check in with QR Control, then interact with it from their phone, with an offer for next time.',
      },
    ],
  },
  7020: {
    name: 'Digital Signage',
    path: '/digital-signage/',
    texts: [
      {
        what: '"Touchpoint Selection" list, capital C',
        from: 'Optionally use triggered or contextual modes (e.g. QR control, staff-initiated overrides)',
        to: 'Optionally use triggered or contextual modes (e.g. QR Control, staff-initiated overrides)',
      },
    ],
  },
};

/** The /llms.txt line of the connected page (the parenthesis only). It comes from `cx_content()['llms']`, not from Elementor. */
export const LLMS = {
  from: '(the shopper scans a store screen and drives it from their phone)',
  to: '(the shopper scans a store screen to check in, then drives it from their phone)',
};

const countIn = (s, needle) => (needle ? s.split(needle).length - 1 : 0);

/** Every string in a value (a setting may be a string, or a V4 object such as {"$$type":"escaped-html","value":"..."}). */
function mapStrings(v, fn) {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = mapStrings(x, fn);
    return o;
  }
  return v;
}

/** Walk every element's settings (never ids, types or the tree itself). `fn` gets each string and returns its replacement. */
function mapSettings(elements, fn) {
  return (elements || []).map((e) => {
    const out = { ...e };
    if (e.settings && !Array.isArray(e.settings)) out.settings = mapStrings(e.settings, fn);
    if (Array.isArray(e.elements)) out.elements = mapSettings(e.elements, fn);
    return out;
  });
}

/** How many times `needle` occurs in the settings strings of the data. */
export function occurrences(data, needle) {
  let n = 0;
  mapSettings(data, (s) => {
    n += countIn(s, needle);
    return s;
  });
  return n;
}

/**
 * Apply one page's wording to its Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }: `data` is
 * a new array, `changes` says what was done, `problems` what could not be (a line that reads neither the old nor the new words is
 * left alone and reported).
 */
export function applyEdits(pageId, data) {
  const edit = EDITS[pageId];
  if (!edit) throw new Error(`no edits for page ${pageId}`);
  if (!Array.isArray(data)) throw new Error(`page ${pageId}: Elementor data is not a list`);
  let out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  for (const t of edit.texts) {
    const old = occurrences(out, t.from);
    if (old) {
      out = mapSettings(out, (s) => s.split(t.from).join(t.to));
      changes.push(`${t.what}: new words written${old > 1 ? ` (${old} places)` : ''}`);
    } else if (occurrences(out, t.to)) changes.push(`${t.what}: already says the new words`);
    else problems.push(`${t.what}: neither the old nor the new words found; left as it is`);
  }
  return { data: out, changes, problems };
}

/** True when the data carries every new line for the page and none of the old ones. */
export function isApplied(pageId, data) {
  return EDITS[pageId].texts.every((t) => occurrences(data, t.to) > 0 && occurrences(data, t.from) === 0);
}

/** The visible text of an HTML or markdown document, on one line, so a sentence is found whatever tags or line breaks surround it. */
export function plainText(doc) {
  return String(doc)
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&#8217;|&rsquo;/g, '’')
    .replace(/&#8220;|&ldquo;/g, '“')
    .replace(/&#8221;|&rdquo;/g, '”')
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;|&#039;/g, "'")
    .replace(/\s+/g, ' ');
}

/** What a public document still lacks: [] when it carries every `to` and no `from`. */
export function missingIn(doc, texts) {
  const text = plainText(doc);
  const out = [];
  for (const t of texts) {
    if (text.includes(t.from)) out.push(`old words still there: "${t.from.slice(0, 60)}"`);
    if (!text.includes(t.to)) out.push(`new words missing: "${t.to.slice(0, 60)}"`);
  }
  return out;
}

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

async function live() {
  let rc = 0;
  const say = (where, miss) => {
    console.log(`${miss.length ? 'MISSING' : 'OK  '} ${where}`);
    for (const m of miss) console.log('  ! ' + m);
    if (miss.length) rc = 1;
  };
  const twins = [];
  for (const edit of Object.values(EDITS)) {
    say(edit.path, missingIn(await publicText(edit.path), edit.texts));
    say(edit.path + '?format=md', missingIn(await publicText(edit.path + '?format=md'), edit.texts));
    twins.push(...edit.texts);
  }
  say('/llms.txt', missingIn(await publicText('/llms.txt'), [LLMS]));
  // /llms-full.txt carries the twins of the pages the PH Agent Endpoint lists; the connected page and the two industry pages are in it.
  const full = await publicText('/llms-full.txt');
  say('/llms-full.txt', missingIn(full, [...EDITS[11056].texts, ...EDITS[10002].texts, ...EDITS[10018].texts]).concat(twins.filter((t) => plainText(full).includes(t.from) && ![11056, 10002, 10018].some((id) => EDITS[id].texts.includes(t))).map((t) => `old words still there: "${t.from.slice(0, 60)}"`)));
  return rc;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check', 'live'].includes(cmd)) {
    console.error('usage: qr-checkin-copy.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check | live');
    return 2;
  }
  if (cmd === 'live') return live();
  let rc = 0;
  for (const id of Object.keys(EDITS).map(Number)) {
    const edit = EDITS[id];
    const page = await readPage(id);
    const now = dataOf(page);
    if (cmd === 'check') {
      const ok = isApplied(id, now);
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${edit.name}`);
      if (!ok) rc = 1;
      continue;
    }
    const { data, changes, problems } = applyEdits(id, now);
    console.log(`${id} ${edit.name} (${edit.path}), status ${page.status}, modified ${page.modified_gmt}`);
    for (const c of changes) console.log('  - ' + c);
    for (const p of problems) console.log('  ! ' + p);
    if (problems.length) rc = 1;
    if (cmd === 'plan') continue;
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
      const ok = back.status === 'draft' && back.comment_status === 'closed' && JSON.stringify(dataOf(back)) === JSON.stringify(data) && isApplied(id, dataOf(back));
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${ok ? 'equal to the edited copy' : 'DIFFERS'}`);
      console.log(`  PREVIEW ${JSON.stringify({ label: `Page: ${edit.name} (QR Control wording)`, id: made.id, sourceId: id, url: `${SITE}/?page_id=${made.id}&preview=true`, ok })}`);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
      if (problems.length) {
        console.log('  => not written: a line reads neither the old nor the new words');
        continue;
      }
      const fs = await import('node:fs');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
      if (JSON.stringify(data) === JSON.stringify(now)) {
        console.log(`  => live page ${id} already carries the new words; nothing written`);
        continue;
      }
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(data) } });
      const back = dataOf(await readPage(id));
      const ok = isApplied(id, back) && JSON.stringify(back) === JSON.stringify(data);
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
      console.error('qr-checkin-copy: ' + e.message);
      process.exit(2);
    },
  );
}
