// node ph-website/tests/queue-alternatives-pages.test.mjs : the Elementor side of the queue alternatives pages (tickets tANfUEpExHQXUY7Hzv89, IKtjoQf8zgm4PE8ZfJ17):
// pure functions, and the commands against a stand-in for fetch; no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, build, editGuide, checkProblems, main, QUESTIONS, TEMPLATE_PAGE, TICKETS, BUILD_RUNS } from '../tools/queue-alternatives-pages.mjs';
import { content as queueContent, buildGuide } from '../tools/queue-pages.mjs';
import { visibleText } from '../tools/onq-comparison-pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error('FAIL: ' + m); } };
const template = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/guide/page-10927-elementor.json'), 'utf8'));
const c = content();
const qc = queueContent();
const slugs = Object.keys(c.pages);
const plain = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const ids = new Set();
const walk = (els, fn) => (els || []).forEach((e) => { fn(e); walk(e.elements, fn); });

slugs.forEach((slug) => {
  const p = c.pages[slug];
  const live = build(template, c, slug, { updated: '2 January 2027', faq: { sectionId: 11614 } });
  const prev = build(template, c, slug, { updated: '2 January 2027', faq: { preview: true } });
  ok(!live.problems.length && !prev.problems.length, `${slug}: builds`);
  walk(live.data, (e) => { ok(/^c0a[0-9a-f]{4}$/.test(e.id) && !ids.has(e.id), `${slug}: element id ${e.id} is its own`); ids.add(e.id); });
  const [box, end] = live.data;
  const els = box.elements;
  ok(els[0].settings.header_size === 'h1' && els[0].settings.title === p.h1 && els.filter((e) => e.settings.header_size === 'h1').length === 1, `${slug}: one H1, first`);
  ok(plain(els[1].settings.editor) === `<p>${p.answer}</p>` && els[2].widgetType === 'button' && els[2].settings.text === 'Try Free with AWS', `${slug}: the answer, then the button`);
  ok(els.slice(0, 3).every((e) => !/\?/.test(visibleText([{ elements: [e] }]))), `${slug}: no question above or in the hero`);
  ok(live.data.length === 2 && end.elements[0].settings.editor.includes('Last updated 2 January 2027'), `${slug}: Last updated at the end`);
  const html = els.map((e) => e.settings.html || e.settings.editor || '').join('');
  ok(html.split('<th scope="row">').length - 1 === 5 + 5 && p.head.rows.every((r, i, a) => !i || html.indexOf(`<th scope="row">${r.topic}`) > html.indexOf(`<th scope="row">${a[i - 1].topic}`)), `${slug}: five options, then the five rows in order`);
  ok(!html.includes('Also compare') && els.filter((e) => e.widgetType === 'template').length === 1 && !html.includes('<details'), `${slug}: no "Also compare"; questions from the Answer Engine only, in one section`);
  const urls = c.verify.filter((v) => v.vendor.startsWith(slug + ':')).flatMap((v) => v.urls);
  ok(urls.length && urls.every((u) => html.includes(`<a href="${u}" target="_blank" rel="nofollow noopener">`)), `${slug}: every source is a visible link`);
  for (const other of slugs.filter((s) => s !== slug)) ok(!JSON.stringify(live.data).toLowerCase().includes(other.split('-')[0]), `${slug}: nothing about ${other} in its data`);
  ok(visibleText(prev.data).includes(QUESTIONS.find((q) => q.ownerPath === p.path).question), `${slug}: the preview shows its question`);
});

// Each guide: built by queue-pages.mjs, its "Read more" line gains its links, and both tools agree on the result
const before = {};
Object.entries(c.guides).forEach(([slug, g], i) => {
  const guideWith = (more) => buildGuide(template, qc, slug, i, { updated: '2 January 2027', faqId: 11614, more }).data;
  before[slug] = guideWith([]);
  const edited = editGuide(before[slug], g);
  ok(!edited.problems.length && JSON.stringify(edited.data) === JSON.stringify(guideWith(g.links)) && JSON.stringify(qc.alternatives[slug]) === JSON.stringify(g.links), `${slug}: this tool and queue-pages.mjs write the same line`);
  ok(JSON.stringify(editGuide(edited.data, g).data) === JSON.stringify(edited.data), `${slug}: idempotent`);
  const paths = g.links.map((l) => l[1]);
  ok(!/qminder|qmatic|waitwhile|booxi|qudini|verint/i.test(JSON.stringify(before[slug])) && slugs.every((s) => JSON.stringify(edited.data).split(`/${s}/`).length === (paths.includes(`/${s}/`) ? 2 : 1)), `${slug}: links its own pages once each, and named none before`);
});
ok(c.guides['best-retail-appointment-scheduling-software'].links.map((l) => l[1]).join() === '/booxi-alternatives/' && Object.values(c.guides).flatMap((g) => g.links).length === 5, 'Booxi is linked from the appointment guide, and every page from one guide');
ok(editGuide([], Object.values(c.guides)[0]).problems.length === 1, 'a guide without its "Read more" line is refused');

// The fact check gate
const passed = (over = {}) => ({ model: 'claude-opus-5-6', runId: 'deploy-1', checks: c.verify.map((v) => ({ ...v, result: 'pass', how: 'read', note: '' })), ...over });
ok(checkProblems(c.verify, passed()).length === 0, 'fact check: a full pass from another run is accepted');
ok(checkProblems(c.verify, null).length > 0 && BUILD_RUNS.length === 2 && BUILD_RUNS.every((b) => checkProblems(c.verify, passed({ runId: b + '-1' })).length > 0) && checkProblems(c.verify, passed({ checks: passed().checks.slice(1) })).length > 0 && checkProblems(c.verify, passed({ checks: passed().checks.map((x, i) => (i ? x : { ...x, result: 'fail' })) })).length > 0, 'fact check: none, the build\'s own, a missing or a failed entry is refused');

// The commands against a stand-in site
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qalt-'));
const good = path.join(dir, 'check.json');
fs.writeFileSync(good, JSON.stringify(passed()));
const [QG, AG] = Object.keys(c.guides);
async function run(argv, { site = null, have = slugs, status = 'draft', guide = before[QG], spoil = 0 } = {}) {
  const s = site || { store: {}, next: 9500 };
  s.writes = [];
  const put = (id, o) => (s.store[id] = { title: { raw: '' }, template: 't', comment_status: 'closed', ping_status: 'closed', modified_gmt: '', parent: 0, ...o, id });
  if (!site) {
    put(TEMPLATE_PAGE, { slug: 'broadsign-alternative', status: 'publish', meta: { _elementor_data: JSON.stringify(template), _elementor_edit_mode: 'builder' } });
    put(12030, { slug: QG, status: 'publish', title: { raw: 'Guide' }, meta: { _elementor_data: JSON.stringify(guide) } });
    put(12033, { slug: AG, status: 'publish', title: { raw: 'Appointment guide' }, meta: { _elementor_data: JSON.stringify(before[AG]) } });
    have.forEach((slug, i) => put(9001 + i, { slug, status, meta: { _elementor_data: '[]' } }));
    TICKETS.forEach((t, i) => put(9400 + i, { slug: '', status: 'draft', title: { raw: `x (preview ${t})` }, meta: {} }));
  }
  const reply = (method, href, body) => {
    const u = new URL(href);
    const one = /\/wp\/v2\/pages\/(\d+)$/.exec(u.pathname);
    if (method !== 'GET') s.writes.push(`${method} ${one ? one[1] : 'new'}`);
    if (method === 'DELETE') return delete s.store[one[1]] && {};
    if (method === 'POST') {
      const id = one ? Number(one[1]) : s.next++;
      const old = s.store[id] || { meta: {} };
      const meta = { ...old.meta, ...body.meta };
      if (id === spoil) meta._elementor_data = '[]';
      return put(id, { ...old, ...body, title: { raw: body.title || (old.title || {}).raw }, meta });
    }
    if (one) return s.store[one[1]];
    if (u.pathname.endsWith('/elementor_library')) return [{ id: 11614, title: { raw: 'PH FAQ section' } }];
    const slug = u.searchParams.get('slug');
    return Object.values(s.store).filter((x) => (slug ? x.slug === slug : x.title.raw.includes(u.searchParams.get('search'))));
  };
  const real = { fetch: globalThis.fetch, log: console.log, auth: process.env.PH_WP_MCP_AUTH };
  const out = [];
  globalThis.fetch = async (u, o) => { const j = JSON.stringify(reply(o.method, u, o.body && JSON.parse(o.body))); return { ok: true, status: 200, text: async () => j }; };
  console.log = (m) => out.push(m);
  process.env.PH_WP_MCP_AUTH = 'test';
  try { s.rc = await main(argv); } catch (e) { s.rc = e.message; } finally {
    globalThis.fetch = real.fetch;
    console.log = real.log;
    if (real.auth === undefined) delete process.env.PH_WP_MCP_AUTH; else process.env.PH_WP_MCP_AUTH = real.auth;
  }
  s.out = out.join('\n');
  return s;
}
const args = ['apply', '--snapshots', dir, '--fact-check', good, '--date', '5 January 2027'];
const none = (s) => s.rc === 1 && s.writes.length === 0 && s.out.includes('nothing was written');
ok(none(await run(['apply', '--snapshots', dir])), 'apply without a fact check: nothing written');
ok(none(await run(args, { have: slugs.slice(1) })), 'apply with a draft missing: nothing written');
ok(none(await run(args, { guide: [] })), 'apply when the guide is not as expected: nothing written');
const spoilt = await run(args, { spoil: 9002 });
ok(spoilt.rc === 1 && spoilt.writes.join() === 'POST 9001,POST 9002', 'apply: a page that does not read back stops the run before a guide links it');
const done = await run(args);
ok(done.rc === 0 && done.writes.join() === 'POST 9001,POST 9002,POST 9003,POST 9004,POST 9005,POST 12030,POST 12033,DELETE 9400,DELETE 9401' && [9001, 9002, 9003, 9004, 9005].every((i) => done.store[i].status === 'publish') && [12030, 12033].every((i) => fs.existsSync(`${dir}/page-${i}.json`)), 'apply: the five pages under their own ids, the guides, then the preview copies go');
const chk = await run(['check'], { site: done });
ok(chk.rc === 0 && !chk.writes.length && (await run(['check'])).rc === 1, 'check: passes on the applied site, fails before, and writes nothing');
ok((await run(args, { site: done })).rc === 0 && !done.writes.some((w) => w.startsWith('POST 120')), 'apply again: the guides are left alone');
ok(none(await run(['preview', '--ticket', 'T1'], { site: done })), 'preview never changes a live page');
const shown = await run(['preview', '--ticket', 'T1'], { have: [] });
ok(shown.rc === 0 && shown.writes.join() === Array(7).fill('POST new').join() && Object.values(shown.store).filter((x) => x.id >= 9500 && x.id < 9600).every((x) => x.status === 'draft'), 'preview: five drafts and a copy of each guide');
const again = await run(['preview', '--ticket', 'T1'], { site: shown });
ok(again.rc === 0 && !again.writes.length, 'preview again with nothing changed: every draft keeps its id');
ok((await run(['nonsense'])).rc === 2 && typeof (await run(['preview'])).rc === 'string', 'an unknown command shows the usage; preview needs a ticket');
fs.rmSync(dir, { recursive: true, force: true });

console.log(fails ? `queue-alternatives (tool): ${fails} of ${n} checks FAILED` : `queue-alternatives (tool): all ${n} checks passed`);
process.exit(fails ? 1 : 0);
