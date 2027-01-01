#!/usr/bin/env node
// The footer's copyright year is the current year (1 Jan 2027, ticket N315mVdxxs0yjavyQsb4). ph-website/README.md -> "The footer's
// copyright year rolls over by itself".
//
// The site-wide footer is the Elementor theme builder template 9485. Its copyright line is one atomic paragraph (2e2b9bc7) that held the
// fixed text "© Personalisation Hub 2026". This binds that paragraph to Elementor Pro's "Current Date Time" tag: custom format "Y", with
// "© Personalisation Hub " as the tag's Before text. The server prints the year (site timezone, Australia/Sydney). It stays one paragraph
// with one text node, which is what PH Consent needs to put "Cookie settings" on the same line. Nothing else in the template changes.
//
// Over the WordPress REST API as ph-mcp (PH_WP_MCP_AUTH, never printed). Idempotent; a line that no longer reads as it did is left alone
// and reported (exit 1).
//
//   node ph-website/tools/footer-year.mjs plan                      what would change on the live footer (reads only)
//   node ph-website/tools/footer-year.mjs preview --ticket <id>     a draft copy of the footer with the edit, without display conditions
//   node ph-website/tools/footer-year.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot the live footer, then write the edit
//   node ph-website/tools/footer-year.mjs check [--public]          the live footer carries the edit; --public: and every address in the
//                                                                   sitemaps, signed out at its plain address, shows this year
//   node ph-website/tools/footer-year.mjs restore --snapshots <dir> DEPLOY ONLY: put back the data saved by apply
//
// Exit 0: done or as expected. 1: not. 2: could not check (the edge limited or challenged us, or the network failed).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FOOTER_ID = 9485;
export const LINE_ID = '2e2b9bc7';
export const BEFORE = '© Personalisation Hub ';
const SITE = 'https://personalisationhub.com';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools';

const str = (value) => ({ $$type: 'string', value });
/** The paragraph's value, as Elementor's own manage-elements ability stored it on the preview draft. */
export const yearTag = () => ({
  $$type: 'dynamic',
  value: {
    name: 'current-date-time',
    group: 'site',
    settings: { date_format: str('custom'), time_format: str('default'), custom_format: str('Y'), before: str(BEFORE), after: str('') },
  },
});

function find(elements, id) {
  for (const e of elements || []) {
    if (e.id === id) return e;
    const hit = find(e.elements, id);
    if (hit) return hit;
  }
  return null;
}

/** True when the copyright line is bound to the current year. Key order does not matter. */
export function isApplied(data) {
  const p = find(data, LINE_ID)?.settings?.paragraph;
  const s = p?.value?.settings;
  return p?.$$type === 'dynamic' && p.value.name === 'current-date-time' && s?.date_format?.value === 'custom' && s?.custom_format?.value === 'Y' && s?.before?.value === BEFORE && !s?.after?.value;
}

/** { data, changes, problems }: a new array with the copyright line bound to the current year; the array given is not changed. */
export function applyEdits(data) {
  if (!Array.isArray(data)) throw new Error('footer: Elementor data is not a list');
  const out = JSON.parse(JSON.stringify(data));
  if (isApplied(out)) return { data: out, changes: [], problems: [] };
  const line = find(out, LINE_ID);
  if (!line) return { data: out, changes: [], problems: [`copyright line ${LINE_ID} not found; nothing changed`] };
  const p = line.settings?.paragraph;
  if (p?.$$type !== 'escaped-html' || !new RegExp(`^${BEFORE}\\d{4}$`).test(p.value)) {
    return { data: out, changes: [], problems: [`the copyright line is not "${BEFORE}<year>" any more (${JSON.stringify(p)}); nothing changed`] };
  }
  line.settings.paragraph = yearTag();
  return { data: out, changes: [`copyright line: "${p.value}" -> "${BEFORE}" and the current year`], problems: [] };
}

/** The year in Sydney, the site's timezone. */
export const siteYear = (at = new Date()) => new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', year: 'numeric' }).format(at);

/** The years the copyright line of a page shows, one per line found. */
export const shownYears = (html) => [...String(html).matchAll(new RegExp(`data-id="${LINE_ID}"[^>]*>\\s*${BEFORE}(\\d{4})\\s*<`, 'g'))].map((m) => m[1]);

/* ------------------------------------------------------------------ the site */

/** One request. Cloudflare's 429, 503 or challenge page is retried; for a write only when it is Cloudflare's own page. */
async function request(method, url, { auth, body } = {}) {
  for (let i = 1; ; i++) {
    const headers = { 'User-Agent': UA };
    if (auth) Object.assign(headers, { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' });
    const r = await fetch(url, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    const text = await r.text();
    const challenge = /<title>\s*Just a moment|cf_chl_opt/i.test(text);
    const edge = challenge || ((r.status === 429 || r.status === 503) && (method === 'GET' || /cloudflare/i.test(text)));
    if (!edge) return { status: r.status, text };
    if (i === 5) throw new Error(`${method} ${url}: the edge kept limiting or challenging us (HTTP ${r.status})`);
    await new Promise((s) => setTimeout(s, 8000 * i));
  }
}

async function wp(method, route, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  const r = await request(method, `${SITE}/wp-json/wp/v2/elementor_library${route}`, { auth, body });
  if (r.status < 200 || r.status > 299) throw new Error(`${method} ${route}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  return JSON.parse(r.text);
}
const read = (id) => wp('GET', `/${id}?context=edit`);
const dataOf = (t) => JSON.parse(t.meta._elementor_data || '[]');

/** Every address in every sitemap, signed out at its plain address: what a visitor gets, the edge's stored copy included. */
async function checkPublic() {
  const locs = async (u) => {
    const r = await request('GET', u);
    if (r.status !== 200) throw new Error(`${u}: HTTP ${r.status}`);
    return [...r.text.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/g)].map((m) => m[1].replace(/&amp;/g, '&')).filter((u2) => u2.startsWith(SITE + '/'));
  };
  const urls = new Set();
  for (const m of await locs(`${SITE}/sitemaps.xml`)) for (const u of await locs(m)) urls.add(u);
  if (!urls.size) throw new Error('the sitemaps list no addresses');
  const year = siteYear();
  const wrong = [];
  const unread = [];
  const todo = [...urls];
  await Promise.all(Array.from({ length: 2 }, async () => {
    while (todo.length) {
      const u = todo.shift();
      try {
        const r = await request('GET', u);
        const years = shownYears(r.text);
        if (r.status !== 200 || years.length !== 1 || years[0] !== year) wrong.push(`${u.replace(SITE, '')}: HTTP ${r.status}, shows ${years.join(', ') || 'no copyright line'}`);
      } catch (e) {
        unread.push(`${u.replace(SITE, '')}: ${e.message}`);
      }
    }
  }));
  wrong.sort().forEach((w) => console.log('  FAIL ' + w));
  unread.forEach((w) => console.log('  COULD NOT CHECK ' + w));
  console.log(`  ${urls.size} addresses: ${urls.size - wrong.length - unread.length} show ${year}, ${wrong.length} do not, ${unread.length} could not be checked`);
  return wrong.length ? 1 : unread.length ? 2 : 0;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check', 'restore'].includes(cmd)) {
    console.error('usage: footer-year.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check [--public] | restore --snapshots <dir>');
    return 2;
  }
  const dir = arg('--snapshots');
  if (['apply', 'restore'].includes(cmd) && !dir) throw new Error(`${cmd} needs --snapshots <dir>`);
  const file = `${dir}/template-${FOOTER_ID}.json`;
  if (cmd === 'restore') {
    if (!fs.existsSync(file)) {
      console.log(`no snapshot ${file}; the footer is left as it is`);
      return 1;
    }
    const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
    await wp('POST', `/${FOOTER_ID}`, { meta: { _elementor_data: snap._elementor_data } });
    const same = (await read(FOOTER_ID)).meta._elementor_data === snap._elementor_data;
    console.log(`${same ? 'restored from' : 'NOT equal to'} ${file}`);
    return same ? 0 : 1;
  }
  const footer = await read(FOOTER_ID);
  const live = dataOf(footer);
  if (cmd === 'check') {
    const ok = isApplied(live) && footer.status === 'publish';
    console.log(`${ok ? 'OK  ' : 'MISSING'} ${FOOTER_ID} ${footer.title.raw}: the copyright year is the current year`);
    const seen = argv.includes('--public') ? await checkPublic() : 0;
    return ok ? seen : 1;
  }
  const { data, changes, problems } = applyEdits(live);
  console.log(`${FOOTER_ID} ${footer.title.raw}, status ${footer.status}, modified ${footer.modified_gmt}`);
  for (const c of changes.length || problems.length ? changes : ['already the current year']) console.log('  - ' + c);
  for (const p of problems) console.log('  ! ' + p);
  if (problems.length) return 1;
  if (cmd === 'preview') {
    const ticket = arg('--ticket');
    if (!ticket) throw new Error('preview needs --ticket <id>');
    const title = `${footer.title.raw} (preview ${ticket})`;
    const old = (await wp('GET', `?context=edit&status=draft&per_page=100&search=${encodeURIComponent(ticket)}`)).find((t) => t.title.raw === title);
    // No _elementor_conditions: a template without them is shown nowhere.
    const made = await wp('POST', old ? `/${old.id}` : '', { title, status: 'draft', meta: { _elementor_edit_mode: 'builder', _elementor_template_type: 'footer', _elementor_data: JSON.stringify(data) } });
    const back = await read(made.id);
    const ok = back.status === 'draft' && !(back.meta._elementor_conditions || []).length && JSON.stringify(dataOf(back)) === JSON.stringify(data);
    console.log(`  PREVIEW ${JSON.stringify({ id: made.id, sourceId: FOOTER_ID, url: `${SITE}/?post_type=elementor_library&p=${made.id}&preview=true`, status: back.status, ok })}`);
    return ok ? 0 : 1;
  }
  if (cmd === 'apply' && changes.length) {
    fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ id: FOOTER_ID, modified_gmt: footer.modified_gmt, _elementor_data: footer.meta._elementor_data }));
    await wp('POST', `/${FOOTER_ID}`, { meta: { _elementor_data: JSON.stringify(data) } });
    const back = await read(FOOTER_ID);
    const ok = JSON.stringify(dataOf(back)) === JSON.stringify(data) && back.status === footer.status && JSON.stringify(back.meta._elementor_conditions) === JSON.stringify(footer.meta._elementor_conditions);
    console.log(`  => live footer ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${file}`);
    return ok ? 0 : 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('footer-year: ' + e.message);
      process.exit(2);
    },
  );
}
