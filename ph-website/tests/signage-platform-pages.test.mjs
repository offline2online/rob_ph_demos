// node ph-website/tests/signage-platform-pages.test.mjs : the Elementor side of the digital signage alternatives pages and guide (ticket
// e2bjXjHtFzeMNnhZG7Rd): pure functions on the live pages' data of 22 Dec 2026, and the commands against a stand-in for fetch; no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, buildPage, editLinking, checkProblems, bankWrites, questionsOf, main, QUESTIONS, LINKING, LINK_ID, TEMPLATE_PAGE, BUILD_RUN } from '../tools/signage-platform-pages.mjs';
import { altContent, editTop } from '../tools/alternatives-pages.mjs';
import { visibleText } from '../tools/onq-comparison-pages.mjs';
import { PAGES, MOUNT_ID, pageEdit } from '../tools/answer-sections.mjs';
import { questionKey, nearDuplicate, cleanSources } from '../../backlog-tracker/public/js/site-questions-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error('FAIL: ' + m); } };
const read = (f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8'));
const template = read('fixtures/guide/page-10927-elementor.json');
const fixture = read('fixtures/alternatives/live-2026-12-22.json');
const alt = altContent();
const c = content();
const slugs = Object.keys(c.pages);
const plain = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const ids = new Set();
const walk = (els, fn) => (els || []).forEach((e) => { fn(e); walk(e.elements, fn); });

slugs.forEach((slug, i) => {
  const p = c.pages[slug];
  const live = buildPage(template, p, c.labels, i, { updated: '24 December 2026', faq: { sectionId: 11614 } });
  const prev = buildPage(template, p, c.labels, i, { updated: '24 December 2026', faq: { preview: true } });
  ok(!live.problems.length && !prev.problems.length, `${slug}: builds`);
  walk(live.data, (e) => { ok(!ids.has(e.id) && (/^[0-9a-f]{7}$/.test(e.id) || PAGES.some((x) => x.mount === e.id)), `${slug}: element id ${e.id} is its own`); ids.add(e.id); });
  const [box, end] = live.data;
  const els = box.elements;
  // The one hero pattern: H1, answer, button; Last updated in its own container at the end
  ok(els[0].settings.header_size === 'h1' && els[0].settings.title === p.h1 && els.filter((e) => e.settings.header_size === 'h1').length === 1, `${slug}: one H1, first`);
  ok(plain(els[1].settings.editor) === `<p>${p.answer}</p>` && els[2].widgetType === 'button' && els[2].settings.text === 'Try Free with AWS', `${slug}: the answer, then the button`);
  ok(live.data.length === 2 && end.elements[0].settings.editor === '<p class="ph-cmp-updated">Last updated 24 December 2026</p>' && !/last updated/i.test(visibleText([box])), `${slug}: Last updated in a container of its own at the end`);
  ok(els[els.length - 1].widgetType === 'button' && els.filter((e) => e.widgetType === 'button').length === 2, `${slug}: Try Free with AWS twice, the second closing the page`);
  const html = els.map((e) => e.settings.html || e.settings.editor || '').join('');
  const rows = p.tables.flatMap((t) => t.rows);
  ok(html.split('<th scope="row">').length - 1 === rows.length + p.head.rows.length, `${slug}: every row is in a table`);
  ok(html.split('<td data-label=').length - 1 === rows.length * 3 + p.head.rows.length * p.head.cols.length, `${slug}: every cell has a data-label (stacks on a phone)`);
  const urls = [...rows.flatMap((r) => r.src), ...p.head.rows.flatMap((r) => r.cells.flatMap((x) => x.src)), ...p.sections.flatMap((s) => s.items.flatMap((x) => x.src))].map((s) => s.url);
  ok(urls.length > 15 && urls.every((u) => html.includes(`<a href="${u}" target="_blank" rel="nofollow noopener">`)), `${slug}: every source is a visible link`);
  ok([...p.also, ...p.more].every(([l, u]) => html.includes(`href="${u}"`) && html.includes(l)) && ['/digital-signage/', '/fusion-signage-alternative/', '/engagis-alternative/'].every((u) => html.includes(`href="${u}"`)), `${slug}: links the other pages`);
  ok(html.includes('.ph-faq-section:not(:has(details)){display:none}') && els.filter((e) => e.widgetType === 'template' && e.settings.template_id === '11614').length === 1 && !html.includes('<details'), `${slug}: the live page takes its questions from the Answer Engine only`);
  ok(questionsOf(p.path).length >= 2 && questionsOf(p.path).every((q) => visibleText(prev.data).includes(q.question)), `${slug}: the preview shows its proposed questions`);
  ok(!/breach|hacked|incident|zitcha|vistar|invidis/i.test(JSON.stringify(live.data) + JSON.stringify(prev.data)), `${slug}: no incident, no Zitcha, no Vistar Media anywhere in its data`);
});
ok(buildPage([], c.pages[slugs[0]], c.labels, 0, { updated: 'x', faq: { preview: true } }).data === null, 'a changed template page stops the build');
ok(buildPage(template, c.pages[slugs[0]], c.labels, 0, { updated: 'x', faq: { sectionId: 0 } }).problems.length === 1, 'no FAQ template: stops');

// The guide's answer container (answer-sections.mjs) is part of the built page, so this tool keeps it; the other three pages have none
const GUIDE = PAGES.find((x) => x.pageId === 11929);
const guideAt = slugs.findIndex((s) => c.pages[s].path === GUIDE.path);
const without = (data) => data.map((b) => ({ ...b, elements: b.elements.filter((e) => e.id !== GUIDE.mount) }));
ok(guideAt >= 0, 'the guide is one of the four pages');
slugs.forEach((slug, i) => {
  for (const faq of [{ sectionId: 11614 }, { preview: true }]) {
    const { data } = buildPage(template, c.pages[slug], c.labels, i, { updated: '24 December 2026', faq });
    const at = data[0].elements.findIndex((e) => e.id === GUIDE.mount);
    const kind = faq.preview ? 'preview' : 'live';
    if (i !== guideAt || faq.preview) ok(!JSON.stringify(data).includes(MOUNT_ID) && !JSON.stringify(data).includes('a1f0c0'), `${slug} (${kind}): no answer container`);
    else {
      ok(at > 0 && data[0].elements[at].settings._cssid.value === MOUNT_ID && data[0].elements[at + 1].id === GUIDE.embed, `${slug} (${kind}): the container is straight before its questions`);
      const again = pageEdit(GUIDE, data);
      ok(!again.changes.length && !again.problems.length && JSON.stringify(again.data) === JSON.stringify(data), `${slug} (${kind}): answer-sections.mjs has nothing left to add`);
      ok(JSON.stringify(pageEdit(GUIDE, without(data)).data) === JSON.stringify(data), `${slug} (${kind}): the same data as answer-sections.mjs apply writes on the page without it`);
    }
  }
});

// The linking pages: one line before the closing button, nothing else changed, and the alternatives tool keeps it
const linkingData = {};
for (const [slug, id] of Object.entries(LINKING)) {
  const raw = fixture[id] || fixture[slug] || (fixture.pages || {})[id];
  const live = editTop(alt, slug, raw.data || raw, '23 December 2026').data;
  linkingData[id] = live;
  const r = editLinking(live, c);
  const els = r.data[0].elements;
  const at = els.findIndex((e) => e.id === LINK_ID);
  ok(!r.problems.length && at === els.length - 2 && els[at + 1].widgetType === 'button', `${slug}: the line sits before the closing button`);
  ok(slugs.every((s) => els[at].settings.html.includes(`href="/${s}/"`)) && els[at].settings.html.includes(c.link_class), `${slug}: it links the four pages`);
  ok(JSON.stringify([{ ...r.data[0], elements: els.filter((e) => e.id !== LINK_ID) }, r.data[1]]) === JSON.stringify(live), `${slug}: nothing else changes`);
  ok(JSON.stringify(editLinking(r.data, c).data) === JSON.stringify(r.data), `${slug}: idempotent`);
  ok(JSON.stringify(editTop(alt, slug, r.data, '').data) === JSON.stringify(r.data), `${slug}: alternatives-pages.mjs check still passes with the line on the page`);
}
ok(editLinking([], c).problems.length === 1, 'a linking page without its closing button is refused');

// The fact check gate
const passed = (over = {}) => ({ model: 'claude-opus-5-6', runId: 'deploy-1', checks: c.verify.map((v) => ({ ...v, result: 'pass', how: 'read', note: '' })), ...over });
ok(checkProblems(c.verify, passed()).length === 0, 'fact check: a full pass from another run is accepted');
ok(checkProblems(c.verify, null).length > 0 && checkProblems(c.verify, passed({ runId: BUILD_RUN + '-1' })).length > 0 && checkProblems(c.verify, passed({ model: 'claude-haiku-4-5' })).length > 0, 'fact check: none, the build\'s own, or a smaller model\'s is refused');
ok(checkProblems(c.verify, passed({ checks: passed().checks.slice(1) })).length === 1 && checkProblems(c.verify, passed({ checks: passed().checks.map((x, i) => (i ? x : { ...x, result: 'fail' })) })).length === 1 && checkProblems(c.verify, passed({ checks: passed().checks.map((x, i) => (i ? x : { ...x, statement: 'other' })) })).length === 1, 'fact check: a missing, failed or reworded entry is refused');

// The commands against a stand-in site: a run that cannot finish writes nothing
const drafts = slugs.map((slug, i) => ({ id: 9001 + i, slug, status: 'draft' }));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sigp-'));
const good = path.join(dir, 'check.json');
fs.writeFileSync(good, JSON.stringify(passed()));
async function run(argv, { have = drafts, faqTemplate = true, spoil = 0, status = 'draft', site = null } = {}) {
  const s = site || { store: {} };
  s.writes = [];
  const put = (id, o) => (s.store[id] = { title: { raw: '' }, template: 'elementor_header_footer', comment_status: 'closed', ping_status: 'closed', modified_gmt: '', ...o, id });
  if (!site) {
    put(TEMPLATE_PAGE, { slug: 'broadsign-alternative', status: 'publish', meta: { _elementor_data: JSON.stringify(template), _elementor_edit_mode: 'builder' } });
    for (const [slug, id] of Object.entries(LINKING)) put(id, { slug, status: 'publish', title: { raw: slug }, meta: { _elementor_data: JSON.stringify(linkingData[id]), _seopress_titles_title: 't', _seopress_titles_desc: 'd' } });
    for (const d of have) put(d.id, { ...d, status, meta: { _elementor_data: '[]' } });
    put(9400, { slug: '', status: 'draft', title: { raw: 'x (preview e2bjXjHtFzeMNnhZG7Rd)' }, meta: {} });
  }
  let next = 9500;
  const answer = (method, url, body) => {
    const u = new URL(url);
    const one = /\/wp\/v2\/pages\/(\d+)$/.exec(u.pathname);
    if (method !== 'GET') s.writes.push(`${method} ${one ? one[1] : 'new'}`);
    if (method === 'DELETE') return delete s.store[one[1]] && {};
    if (method === 'POST') {
      const old = one ? s.store[one[1]] : { meta: {} };
      const id = one ? Number(one[1]) : next++;
      const meta = { ...old.meta, ...body.meta };
      if (id === spoil) meta._elementor_data = '[]';
      return put(id, { ...old, ...body, title: { raw: body.title || (old.title || {}).raw }, meta });
    }
    if (one) return s.store[one[1]];
    if (u.pathname.endsWith('/elementor_library')) return faqTemplate ? [{ id: 11614, title: { raw: 'PH FAQ section' } }] : [];
    if (u.pathname.endsWith('/ph-faq/v1/entries')) return [{ order: 1, question: 'Live one?', answer: 'Yes.', status: 'publish' }];
    const slug = u.searchParams.get('slug');
    return Object.values(s.store).filter((p) => (slug ? p.slug === slug : p.title.raw.includes(u.searchParams.get('search'))));
  };
  const real = { fetch: globalThis.fetch, log: console.log, auth: process.env.PH_WP_MCP_AUTH };
  const out = [];
  globalThis.fetch = async (url, o) => { const j = JSON.stringify(answer(o.method, url, o.body && JSON.parse(o.body))); return { ok: true, status: 200, text: async () => j }; };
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
const args = ['apply', '--snapshots', dir, '--fact-check', good, '--date', '25 December 2026'];
const none = (s) => s.rc === 1 && s.writes.length === 0 && s.out.includes('nothing was written');
ok(none(await run(['apply', '--snapshots', dir])), 'apply without a fact check: nothing written');
ok(none(await run(args, { faqTemplate: false })), 'apply without the FAQ template: nothing written');
ok(none(await run(args, { have: drafts.slice(1) })), 'apply with a draft missing: nothing written');
const spoilt = await run(args, { spoil: 9002 });
ok(spoilt.rc === 1 && spoilt.writes.join() === 'POST 9001,POST 9002', 'apply: a page that does not read back as built stops the run before the linking pages');
const done = await run(args);
ok(done.rc === 0 && done.writes.join() === 'POST 9001,POST 9002,POST 9003,POST 9004,POST 11234,POST 11246,DELETE 9400', 'apply: the four pages, the two linking pages, then the preview copies go');
ok(drafts.every((d) => done.store[d.id].status === 'publish') && fs.existsSync(`${dir}/page-11234.json`), 'apply: published, with a snapshot of what was there');
const chk = await run(['check'], { site: done });
ok(chk.rc === 0 && chk.writes.length === 0, 'check: passes on the applied site, writes nothing');
ok((await run(['check'])).rc === 1, 'check: fails before the deploy');
ok((await run(args, { site: done })).rc === 0 && !done.writes.includes('POST 11234'), 'apply again: the linking pages are left alone');
// The guide on the live site: check accepts the container that answer-sections.mjs added, and nothing less; apply keeps it
const guideId = 9001 + guideAt;
const guideData = () => JSON.parse(done.store[guideId].meta._elementor_data);
const setGuide = (data) => (done.store[guideId].meta._elementor_data = JSON.stringify(data));
const applied = guideData();
ok(applied[0].elements.some((e) => e.id === GUIDE.mount) && drafts.every((d) => d.id === guideId || !done.store[d.id].meta._elementor_data.includes(MOUNT_ID)), 'apply: writes the container on the guide and on no other page');
setGuide(without(applied));
const before = await run(['check'], { site: done });
ok(before.rc === 1 && before.out.split('MISSING').length === 2, 'check: fails on the guide alone while its container is missing');
setGuide(pageEdit(GUIDE, guideData()).data);
ok((await run(['check'], { site: done })).rc === 0, 'check: passes once answer-sections.mjs has added the container');
const reworded = guideData();
reworded[0].elements[1].settings.editor = '<p>Other words.</p>';
setGuide(reworded);
ok((await run(['check'], { site: done })).rc === 1, 'check: still fails when the text differs');
ok((await run(args, { site: done })).rc === 0 && JSON.stringify(guideData()) === JSON.stringify(applied), 'apply again: puts the text right and keeps the container');
const shown = await run(['preview', '--ticket', 'T1']);
ok(shown.rc === 0 && !shown.writes.some((w) => /POST (9|1)/.test(w)) && Object.values(shown.store).filter((p) => p.id >= 9500 && p.id !== TEMPLATE_PAGE && !Object.values(LINKING).includes(p.id)).length === 6, 'preview: six drafts, no live page written');
ok(Object.values(shown.store).filter((p) => p.title.raw.endsWith('(preview T1)')).every((p) => p.status === 'draft' && p.meta._elementor_data.includes(c.link_class) && p.meta._elementor_data.includes('Live one?')), 'preview: the linking pages\' copies carry the line and their published questions');
ok(typeof (await run(['preview', '--ticket', 'T1'], { status: 'publish' })).rc === 'string', 'preview: refuses when a page is already live');
fs.rmSync(dir, { recursive: true, force: true });

// The Answer Engine writes: proposed, one owner page, accepted by the console's own rules, no duplicate of any question the repo knows
const w = bankWrites({});
ok(w.length === QUESTIONS.length && w.every((x) => x.tool === 'upsert_site_question' && !x.args.status && x.args.why), 'every question is an upsert with why and no status');
ok(w.every((x) => { const s = cleanSources(x.args.sources); return !s.errors.length && s.sources.length === x.args.sources.length; }), "every source passes the Answer Engine's own source rules");
const bank = read('../data/faq-migration-source.json');
const known = [
  ...(bank.entries || bank.questions || bank).filter((e) => e.section !== 'key-facts').map((e) => e.question),
  ...['omni-questions', 'alternatives-questions'].flatMap((f) => read(`../data/${f}.json`).questions.map((q) => q.question)),
];
ok(known.length > 200, 'the known questions are readable');
QUESTIONS.forEach((q, i) => {
  const rest = [...known, ...QUESTIONS.filter((_, j) => j !== i).map((x) => x.question)];
  ok(!rest.some((o) => questionKey(o) === questionKey(q.question)), `not already asked: ${q.question}`);
  const near = rest.filter((o) => nearDuplicate(o, q.question).near);
  ok(!near.length, `not a near-duplicate: ${q.question} (${near.join(' / ')})`);
});

console.log(fails ? `signage-platform-pages: ${fails} of ${n} checks FAILED` : `signage-platform-pages: all ${n} checks passed`);
process.exit(fails ? 1 : 0);
