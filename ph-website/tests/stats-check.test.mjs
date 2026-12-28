// node ph-website/tests/stats-check.test.mjs : the weekly source check (tools/stats-check.mjs), the data build (tools/stats-build.mjs)
// and the page tool (tools/stats-pages.mjs) for the in-store retail media statistics page (ticket Ln0LKfIbrUTiRubxMAtq).
// No network: every source is served by a stub that answers with the stored quote, so the real data files nothing, and a test copy
// with a broken URL or a changed quote reports the finding and would file exactly one ticket (dry run). Also the quarterly rule,
// no workflow file left to copy, and the Elementor link lines.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as check from '../tools/stats-check.mjs';
import * as build from '../tools/stats-build.mjs';
import * as pages from '../tools/stats-pages.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const data = check.loadData();
let n = 0;
const t = async (name, fn) => {
  try { await fn(); n++; } catch (e) { console.error(`FAIL: ${name}\n${e.stack || e}`); process.exitCode = 1; }
};

/* A stub web: each live figure's source answers 200 with a page carrying its quote (and edition pages as given). */
function stubWeb(d, { broken = new Set(), pages: extra = {} } = {}) {
  const byUrl = new Map();
  for (const f of d.figures) byUrl.set(f.sourceUrl, (byUrl.get(f.sourceUrl) || '') + `<p>${f.quote}</p>`);
  return async (url) => {
    const body = extra[url] ?? (broken.has(url) ? null : byUrl.get(url));
    const ok = body !== null && body !== undefined;
    return { ok, status: ok ? 200 : 404, url, headers: new Map([['content-type', 'text/html']]), arrayBuffer: async () => Buffer.from(ok ? `<html><body><script>var x=1</script>${body}</body></html>` : 'gone') };
  };
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ph-stats-test-'));
const writeCopy = (d, name) => { const p = path.join(tmp, name); fs.writeFileSync(p, JSON.stringify(d, null, 2)); return p; };
const run = async (args, fetchImpl, board) => {
  const lines = [];
  const code = await check.main([...args, '--out', path.join(tmp, `r-${n}-${Math.random()}.json`)], { fetchImpl, retryMs: 0, board, log: (s) => lines.push(String(s)) });
  return { code, out: lines.join('\n') };
};

await t('the real data file is well formed', () => {
  assert.deepEqual(check.validateData(data), []);
  const live = data.figures.filter((f) => f.status === 'live');
  assert.ok(live.length >= 20 && live.length <= 30, `${live.length} live figures`);
});

await t('stats-data.php is the JSON, byte for byte', () => {
  assert.equal(build.main(['--check'], { log: () => {} }), 0);
  const php = fs.readFileSync(build.PHP_PATH, 'utf8');
  assert.ok(php.includes(fs.readFileSync(check.DATA_PATH, 'utf8').replace(/\n$/, '')));
});

await t('normalising: case, curly quotes, dashes, spaces and thousands separators', () => {
  assert.ok(check.quoteFound('Retail  media spend reached $1,234 billion — a “record”', 'retail media spend reached $1234 billion - a "record"'));
  assert.ok(check.valueFound('It was 87% of brands', '87'));
  assert.ok(!check.valueFound('It was 187% of brands', '87'));
  assert.ok(check.htmlToText('<p>a&amp;b&nbsp;c&#8217;s</p><script>no()</script>').includes("a&b c’s"));
});

await t('with the real data and every source as stored, nothing is filed', async () => {
  const board = { openTickets: async () => [], createTicket: async () => { throw new Error('must not file'); }, addComment: async () => { throw new Error('must not comment'); } };
  const r = await run(['--file', '--today', '2026-12-14'], stubWeb(data), board);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Nothing changed: no ticket filed/);
  assert.match(r.out, /TICKETS_FILED=0/);
});

await t('a broken URL in a test copy: one finding, one ticket in the dry run', async () => {
  const copy = JSON.parse(JSON.stringify(data));
  const f = copy.figures.find((x) => x.status === 'live');
  f.sourceUrl = 'https://example.org/gone-for-good';
  const r = await run(['--data', writeCopy(copy, 'broken.json'), '--today', '2026-12-14'], stubWeb(copy, { broken: new Set([f.sourceUrl]) }));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, new RegExp(`CHANGED  ${f.id}  HTTP 404  \\[dead-link\\]`));
  assert.equal((r.out.match(/WOULD FILE/g) || []).length, 1, r.out);
  assert.match(r.out, /Retail media statistics: weekly source check found 1 figure to update/);
  assert.match(r.out, /## Outcome[\s\S]*## Test steps[\s\S]*## Dependencies[\s\S]*## Spec reference/);
  assert.ok(r.out.includes(f.sourceUrl) && r.out.includes(f.quote));
});

await t('a changed quote and value: reported with the closest sentence proposed; still one ticket', async () => {
  const copy = JSON.parse(JSON.stringify(data));
  const live = copy.figures.filter((x) => x.status === 'live');
  const a = live[0];
  const b = live[1];
  const web = stubWeb(copy);
  const changed = { [a.sourceUrl]: `<p>${a.quote.replace(a.value, '12345')}</p>` };
  const fetchImpl = async (url) => (changed[url] ? stubWeb(copy, { pages: changed })(url) : web(url));
  b.sourceUrl = 'https://example.org/also-gone';
  const r = await run(['--data', writeCopy(copy, 'changed.json'), '--today', '2026-12-14'], async (u) => (u === b.sourceUrl ? { ok: false, status: 500, url: u, headers: new Map(), arrayBuffer: async () => Buffer.from('') } : fetchImpl(u)));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, new RegExp(`${a.id}.*\\[quote-changed\\]`));
  assert.match(r.out, /Proposed: ".*12345/);
  assert.equal((r.out.match(/WOULD FILE/g) || []).length, 1, 'one ticket per run, listing every finding');
  assert.match(r.out, /found 2 figures to update/);
});

await t('with a board: files one ticket, or comments on the one still open', async () => {
  const copy = JSON.parse(JSON.stringify(data));
  copy.figures[0].sourceUrl = 'https://example.org/x';
  copy.figures[0].status = 'live';
  const made = [];
  const notes = [];
  const board = { openTickets: async () => [], createTicket: async (x) => { made.push(x); return 'NEW1'; }, addComment: async (id, s) => notes.push([id, s]) };
  const p = writeCopy(copy, 'board.json');
  let r = await run(['--data', p, '--file', '--today', '2026-12-14'], stubWeb(copy, { broken: new Set(['https://example.org/x']) }), board);
  assert.equal(made.length, 1);
  assert.match(r.out, /FILED NEW1/);
  assert.match(r.out, /TICKETS_FILED=1/);
  board.openTickets = async (prefix) => (prefix === check.TICKET_PREFIX ? [{ id: 'OPEN1', title: `${check.TICKET_PREFIX} 1 figure` }] : []);
  r = await run(['--data', p, '--file', '--today', '2026-12-21'], stubWeb(copy, { broken: new Set(['https://example.org/x']) }), board);
  assert.equal(made.length, 1, 'no second ticket while the first is open');
  assert.equal(notes[0][0], 'OPEN1');
});

await t('the quarterly review: first Monday of Jan, Apr, Jul and Oct only, once per quarter', async () => {
  assert.ok(check.isQuarterlyDay('2027-01-04'));
  assert.ok(check.isQuarterlyDay('2027-04-05'));
  assert.ok(!check.isQuarterlyDay('2027-01-11'));
  assert.ok(!check.isQuarterlyDay('2027-02-01'));
  assert.ok(!check.isQuarterlyDay('2027-01-05'));
  const r = await run(['--today', '2027-01-04'], stubWeb(data));
  assert.match(r.out, /WOULD FILE \(dry run\): Retail media statistics: quarterly review 2027 Q1/);
  assert.match(r.out, /Nothing changed: no ticket filed/);
  const r2 = await run(['--today', '2027-01-11'], stubWeb(data));
  assert.doesNotMatch(r2.out, /quarterly review/);
});

await t('a newer edition is reported from the figure\'s editionCheck', async () => {
  const copy = JSON.parse(JSON.stringify(data));
  const f = copy.figures.find((x) => x.status === 'live');
  f.editionCheck = { url: 'https://example.org/reports', pattern: 'Annual Report (20\\d\\d)', edition: f.year };
  const web = stubWeb(copy, { pages: { 'https://example.org/reports': `<li>Annual Report ${Number(f.year) + 1}</li><li>Annual Report ${f.year}</li>` } });
  const r = await run(['--data', writeCopy(copy, 'edition.json'), '--today', '2026-12-14'], web);
  assert.match(r.out, /\[newer-edition\]/);
});

await t('a malformed data file stops the run (exit 2)', async () => {
  const copy = JSON.parse(JSON.stringify(data));
  copy.figures[0].quote = 'no number here';
  const r = await run(['--data', writeCopy(copy, 'bad.json')], stubWeb(copy));
  assert.equal(r.code, 2);
  assert.match(r.out, /is not in its quote/);
});

await t('the weekly schedule: no workflow file left to copy by hand', () => {
  for (const p of ['../tools/retail-media-stats-check.yml', '../../.github/workflows/retail-media-stats-check.yml']) assert.ok(!fs.existsSync(path.join(HERE, p)), `${p}: the backlog automation runs the check (backlog-tracker/scripts/stats-check-sweep.js); a second schedule would file twice`);
});

await t('the ticket gives the old value and the new one when the source shows it', async () => {
  const f = { value: '87', quote: 'In 2025, 87% of 400 brands plan to spend more' };
  assert.equal(check.newValueFrom('In 2025, 91% of 400 brands plan to spend more', f), '91');
  assert.equal(check.newValueFrom('In 2026, 91% of 420 brands plan to spend more, up 4 points', f), '', 'never a guess between several numbers');
  assert.equal(check.newValueFrom('', f), '');
  const copy = JSON.parse(JSON.stringify(data));
  const a = copy.figures.find((x) => x.status === 'live' && copy.figures.filter((y) => y.sourceUrl === x.sourceUrl).length === 1);
  const pagesNow = { [a.sourceUrl]: `<p>${a.quote.replace(a.value, '12345')}</p>` };
  const r = await run(['--data', writeCopy(copy, 'value.json'), '--today', '2026-12-14'], stubWeb(copy, { pages: pagesNow }));
  assert.ok(r.out.includes(`Old value: ${a.value} (${a.unit}). New value: 12345,`), r.out);
});

await t('each source is opened once per run, and one that fails is tried once more', async () => {
  const hits = new Map();
  const web = stubWeb(data);
  const first = data.figures.find((x) => x.status === 'live').sourceUrl;
  const r = await run(['--today', '2026-12-14'], async (u) => {
    hits.set(u, (hits.get(u) || 0) + 1);
    if (u === first && hits.get(u) === 1) throw new Error('reset');
    return web(u);
  });
  assert.equal(r.code, 0, r.out);
  for (const [u, k] of hits) assert.equal(k, u === first ? 2 : 1, u);
});

await t('a machine without pdftotext cannot run the check: no dead link is reported', async () => {
  const PATH = process.env.PATH;
  process.env.PATH = tmp;
  try {
    const pdf = async (url) => ({ ok: true, status: 200, url, headers: new Map([['content-type', 'application/pdf']]), arrayBuffer: async () => Buffer.from('%PDF-1.4') });
    await assert.rejects(() => run(['--today', '2026-12-14'], pdf), /pdftotext is not installed/);
  } finally { process.env.PATH = PATH; }
});

await t('the board: the automation\'s token is used as it is, with no sign-in', async () => {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, o) => { calls.push([String(url), o.headers.Authorization]); return { ok: true, json: async () => [] }; };
  try { assert.deepEqual(await (await check.connectBoard(undefined, 'tok')).openTickets('x'), []); } finally { globalThis.fetch = real; }
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 'Bearer tok');
  assert.equal(await check.connectBoard(undefined, undefined), null);
});

await t('the link lines: one per page, after the connected band (or the comparison band), idempotent', () => {
  for (const id of Object.keys(pages.LINKS).map(Number)) {
    const fixture = [{ id: 'a', elType: 'e-flexbox', editor_settings: { title: 'hero' }, elements: [] }, { id: 'b', elType: 'e-flexbox', editor_settings: { title: 'Connected across app, web and store (ph-connected)' }, elements: [] }, { id: 'c', elType: 'e-flexbox', editor_settings: { title: 'pricing' }, elements: [] }];
    const { data: out } = pages.applyLink(id, fixture);
    assert.equal(out.length, 4);
    assert.equal(out[2].settings._cssid.value, pages.LINK_ID);
    assert.ok(JSON.stringify(out[2]).includes('href=\\"/in-store-retail-media-statistics/\\"'));
    assert.deepEqual(pages.applyLink(id, out).data, out, 'a second run changes nothing');
    const cmp = [{ id: 'x', editor_settings: { title: 'cmp-link-band' } }, { id: 'y', editor_settings: { title: 'tour' } }];
    assert.equal(pages.applyLink(id, cmp).data[1].id, pages.linkBand(id).id);
  }
  assert.deepEqual(Object.keys(pages.LINKS).map(Number).sort((a, b) => a - b), [3266, 9845, 9971, 9986, 10785], 'the three retail media pages, fuel and grocery');
});

await t('the page spec: every token filled from the data, one H1, the three empty mounts, no figure typed', () => {
  const d = pages.pageData(data);
  const s = JSON.stringify(d);
  assert.doesNotMatch(s, /\{\{/);
  assert.ok(s.includes(data.page.h1.replace(/"/g, '\\"')));
  assert.equal((s.match(/"value":"h1"/g) || []).length, 1);
  for (const m of pages.MOUNTS) assert.equal((s.match(new RegExp(`"value":"${m}"`, 'g')) || []).length, 1);
  for (const f of data.figures) assert.ok(!s.includes(f.sourceUrl), `${f.id} not in the page data`);
  assert.equal(pages.seoMeta(data)._seopress_titles_title, data.page.title);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(process.exitCode ? 'stats-check.test.mjs: FAILED' : `stats-check.test.mjs: all ${n} passed`);
