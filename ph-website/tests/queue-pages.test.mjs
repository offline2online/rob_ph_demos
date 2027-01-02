// node ph-website/tests/queue-pages.test.mjs : the WordPress side of the queue and appointment pages (ticket w3fjNZcZyBDdmW32SKbj): the
// builders on the live pages' own structure (1 Jan 2027), and the commands against a stand-in for WordPress; no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, buildGuide, editFeature, article, baselineProblems, main, ARTICLES, AUTHOR, BASELINE, TEMPLATE_PAGE, TICKET } from '../tools/queue-pages.mjs';
import { visibleText } from '../tools/onq-comparison-pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error('FAIL: ' + m); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const read = (f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8'));
const template = read('fixtures/guide/page-10927-elementor.json');
const live = read('fixtures/queue-pages/live-2027-01-01.json');
const c = content();
const plain = (s) => s.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, '&');
const walk = (els, fn) => (els || []).forEach((e) => { fn(e); walk(e.elements, fn); });
const opts = { updated: '1 January 2027', faqId: 11614 };

/* The guides */
const ids = new Set();
Object.keys(c.pages).forEach((slug, i) => {
  const g = c.pages[slug];
  const r = buildGuide(template, c, slug, i, opts);
  ok(!r.problems.length, `${slug}: builds`);
  const all = [];
  walk(r.data, (e) => { all.push(e); ok(!ids.has(e.id) && /^[0-9a-f]{7,8}$/.test(e.id), `${slug}: element id ${e.id} is its own`); ids.add(e.id); });
  const copy = r.data[0].elements[0].elements;
  ok(copy.map((e) => e.widgetType).join() === 'heading,text-editor,button' && copy[0].settings.title === g.h1 && copy[0].settings.header_size === 'h1', `${slug}: the hero is H1, one paragraph, the button`);
  ok(all.filter((e) => e.settings.header_size === 'h1').length === 1 && !JSON.stringify(r.data[0]).includes('ph-ans'), `${slug}: one H1, and no question in or above the hero`);
  ok(r.data[0].elements[1].elements[0].settings.image.alt.length > 20, `${slug}: the hero picture has alt text`);
  g.answers.forEach((k, j) => {
    const m = plain(r.data[1 + j].elements[0].settings.html);
    ok(r.data[1 + j].settings.css_classes === 'ph-ans-band' && m.includes(`>${c.questions[k][1]}</h2>`) && m.includes(`<p>${c.questions[k][2]}</p>`) && /<img [^>]*alt="[^"]{20,}"/.test(m), `${slug}: ${k} is a split section with its whole answer and a picture`);
  });
  const at = (id) => r.data.findIndex((e) => JSON.stringify(e).includes(`id=\\"${id}\\"`));
  ok(at('ph-qp-security') === 1 + g.answers.length && at('ph-qp-journey') === 2 + g.answers.length, `${slug}: security, then the journey, straight below the answers`);
  const text = plain(visibleText(r.data));
  ok([...c.security[c.kinds[slug]].points.flatMap((x) => x.slice(0, 2)), c.security[c.kinds[slug]].note[0], ...c.journey.steps.map((x) => x[0])].every((s) => text.includes(s)), `${slug}: every security point, the line on certification and the five stages`);
  ok([...g.check.rows.flat(), ...g.sections.flatMap((s) => [s.h2, ...(s.p || []).map((x) => x[0]), ...(s.ul || []).map((x) => x[0]), ...(s.table ? s.table.rows.flat() : [])])].every((s) => text.includes(s)), `${slug}: all of the snippet's text is on the page`);
  ok(all.some((e) => e.widgetType === 'template' && e.settings.template_id === '11614') && JSON.stringify(r.data).includes('.ph-faq-section:not(:has(details)){display:none}'), `${slug}: the FAQ section, hidden while it lists nothing`);
  ok(r.data.at(-1).elements[0].settings.editor.includes('Last updated 1 January 2027') && !JSON.stringify(r.data.slice(0, -1)).includes('Last updated'), `${slug}: Last updated at the end only`);
});
ok(buildGuide([], c, Object.keys(c.pages)[0], 0, opts).problems.length > 0 && buildGuide(template, c, Object.keys(c.pages)[0], 0, { ...opts, faqId: 0 }).problems.length === 1, 'a template without its parts, or no FAQ template: refused');

for (const data of [...Object.keys(c.pages).map((slug, i) => buildGuide(template, c, slug, i, opts).data), ...[2711, 3035].map((id) => editFeature(live[id], id, c).data)]) {
  const pics = JSON.stringify(data).match(/<img src=\\"[^"]+\\"/g);
  ok(pics.length >= 2 && pics.every((x) => x.includes('https://personalisationhub.com/wp-content/uploads/2026/')), 'every picture in a section has its full address');
}

/* The two feature pages */
for (const id of [2711, 3035]) {
  const page = live[id];
  const before = JSON.stringify(page);
  const r = editFeature(page, id, c);
  ok(!r.problems.length && JSON.stringify(page) === before, `${id}: edits a copy`);
  ok(r.data.length === page.length + 3 && r.data[0].id === page[0].id && plain(r.data[1].elements[0].settings.html).includes(c.questions[c.features[id].answer][2]), `${id}: the answer stands straight after the hero, never above it`);
  ok(same(editFeature(r.data, id, c).data, r.data), `${id}: a second run changes nothing`);
  const back = JSON.parse(JSON.stringify(r.data));
  const own = back.splice(1, 1).concat(back.splice(2, 2));
  ok(back[1].id === 'b0e7f101' && own.map((e) => /id="(ph-qp-[a-z]+)"/.exec(e.elements[0].settings.html)[1]).join() === 'ph-qp-answer,ph-qp-security,ph-qp-journey', `${id}: security and the journey stand below the answer and the introduction`);
  ok(['/personalisation/', '/digital-signage/', '/store-sites/', '/connected-retail-experiences/'].every((h) => own[2].elements[0].settings.html.split(`href="${h}"`).length === 2), `${id}: the journey's four links`);
  const q = back.find((e) => e.settings._element_id === 'questions');
  ok(q.elements.pop().settings._element_id === 'ph-qp-more', `${id}: the line of links ends the questions`);
  const undone = Object.values(c.corrections[id]).reduce((s, [from, to]) => s.replace(JSON.stringify(to).slice(1, -1), JSON.stringify(from).slice(1, -1)), JSON.stringify(back));
  ok(undone === before && JSON.stringify(back) !== before, `${id}: nothing else changes but the corrected sentences`);
  ok(editFeature(page.slice(1), id, c).data === null && editFeature(page.filter((e) => e.settings._element_id !== 'questions'), id, c).data === null, `${id}: without its hero or its questions: reported, not edited`);
}
ok(!JSON.stringify(editFeature(live[2711], 2711, c).data).includes('Admin, Manager and Staff'), 'the wrong staff roles are gone');
ok(!/world-leading/i.test(JSON.stringify(editFeature(live[3035], 3035, c).data)), 'the superlatives are gone from the appointments page');

/* The articles */
for (const slug of ARTICLES) {
  const a = article(slug, c);
  ok(a.slug === slug && a.title && a.excerpt.length <= 400 && a.category === 'stores-experience' && a.image > 0, `${slug}: title, excerpt, category and hero image`);
  const open = a.content.match(/<!-- wp:[a-z-]+ -->/g).length;
  ok(open === a.content.match(/<!-- \/wp:[a-z-]+ -->/g).length && !/\*\*|\]\(|undefined|^[?!] /m.test(a.content), `${slug}: whole blocks, no markdown left over`);
  ok(a.content.includes('class="ph-blog-short"') && a.content.includes('class="ph-blog-act"') && a.content.split('class="ph-blog-faq"').length === 2 && a.content.includes('class="ph-blog-src"'), `${slug}: the blog's own blocks, one question`);
  ok(a.content.indexOf('ph-blog-short') < a.content.indexOf('wp:heading'), `${slug}: the short answer comes first`);
}
ok((() => { try { article(ARTICLES[0], { ...c, help: {} }); return false; } catch { return true; } })(), 'a source that is not a Help Centre article is refused');

/* No baseline, no publishing */
const full = { date: '2027-01-04', questions: BASELINE };
ok(BASELINE.length === 10 && baselineProblems(null, '2027-01-05').length === 1 && !baselineProblems(full, '2027-01-05').length, 'the baseline: needed, and accepted when it covers the ten questions');
ok(baselineProblems({ ...full, questions: BASELINE.slice(1) }, '2027-01-05')[0].includes(BASELINE[0]) && baselineProblems({ ...full, date: '2027-02-01' }, '2027-01-05').length === 1 && baselineProblems({ ...full, date: '2026-12-29' }, '2027-01-05').length === 1, 'a missing question, a date to come or one before the category: refused');

/* The commands against a stand-in site */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qpt-'));
const today = new Date().toISOString().slice(0, 10);
fs.writeFileSync(dir + '/base.json', JSON.stringify({ date: today, questions: BASELINE }));
fs.writeFileSync(dir + '/part.json', JSON.stringify({ date: today, questions: BASELINE.slice(0, 9) }));
async function run(argv, { site = null, broken = 0, status = 'draft' } = {}) {
  const s = site || { page: {}, post: {} };
  s.writes = [];
  const put = (kind, id, o) => (s[kind][id] = { title: { raw: '' }, template: 't', comment_status: 'closed', ping_status: 'closed', modified_gmt: '', parent: 0, ...o, id });
  const slugs = Object.keys(c.pages);
  if (!site) {
    put('page', TEMPLATE_PAGE, { slug: 'broadsign-alternative', status: 'publish', meta: { _elementor_data: JSON.stringify(template), _elementor_edit_mode: 'builder' } });
    for (const id of [2711, 3035]) put('page', id, { slug: c.features[id].slug, status: 'publish', title: { raw: 'F' + id }, meta: { _elementor_data: JSON.stringify(id === broken ? [] : live[id]) } });
    put('page', 9400, { slug: '', status: 'draft', title: { raw: `x (preview ${TICKET})` }, meta: {} });
    if (argv[0] !== 'preview' || status !== 'draft') {
      slugs.forEach((slug, i) => put('page', 9001 + i, { slug, status, title: { raw: 'G' + i }, meta: { _elementor_data: '[]' } }));
      ARTICLES.forEach((slug, i) => put('post', 9101 + i, { slug, status, author: 1, content: { raw: '' }, meta: {} }));
    }
  }
  s.next ||= 9500;
  const reply = (method, href, body) => {
    const u = new URL(href);
    const m = /\/wp\/v2\/(page|post)s(?:\/(\d+))?$/.exec(u.pathname);
    if (method !== 'GET') s.writes.push(`${method} ${m[1]} ${m[2] || 'new'}`);
    if (method === 'DELETE') return delete s[m[1]][m[2]] && {};
    if (method === 'POST') {
      const id = m[2] ? Number(m[2]) : s.next++;
      const old = s[m[1]][id] || { meta: {} };
      return put(m[1], id, { ...old, ...body, title: { raw: body.title || (old.title || {}).raw }, meta: { ...old.meta, ...body.meta } });
    }
    if (u.pathname.endsWith('/elementor_library')) return [{ id: 11614, title: { raw: 'PH FAQ section' } }];
    if (m[2]) return s[m[1]][m[2]];
    const slug = u.searchParams.get('slug');
    return Object.values(s[m[1]]).filter((x) => (slug ? x.slug === slug : x.title.raw.includes(u.searchParams.get('search'))));
  };
  const blog = async (tool, a) => {
    const id = a.post_id || s.next++;
    s.writes.push(`${tool} ${a.post_id || 'new'} ${a.status}`);
    const old = s.post[id] || { author: 1 };
    put('post', id, { ...old, slug: a.slug || old.slug, status: a.status, title: { raw: a.title }, content: { raw: a.content }, featured_media: a.featured_media_id });
    return { id };
  };
  const real = { fetch: globalThis.fetch, log: console.log, auth: process.env.PH_WP_MCP_AUTH };
  const out = [];
  globalThis.fetch = async (u, o) => { const j = JSON.stringify(reply(o.method, u, o.body && JSON.parse(o.body))); return { ok: true, status: 200, text: async () => j }; };
  console.log = (m) => out.push(m);
  process.env.PH_WP_MCP_AUTH = 'test';
  try { s.rc = await main(argv, blog); } catch (e) { s.rc = e.message; } finally {
    globalThis.fetch = real.fetch;
    console.log = real.log;
    if (real.auth === undefined) delete process.env.PH_WP_MCP_AUTH; else process.env.PH_WP_MCP_AUTH = real.auth;
  }
  s.out = out.join('\n');
  return s;
}
const args = ['apply', '--snapshots', dir, '--date', '5 January 2027'];
const none = (s) => s.rc === 1 && s.writes.length === 0 && s.out.includes('nothing was written');
ok(none(await run(args)) && none(await run([...args, '--baseline', dir + '/part.json'])), 'apply without the whole baseline: nothing is published');
ok(none(await run([...args, '--baseline', dir + '/base.json'], { broken: 3035 })), 'apply with a page that is not as expected: nothing is written anywhere');
const done = await run([...args, '--baseline', dir + '/base.json']);
ok(done.rc === 0 && done.writes.at(-1) === 'DELETE page 9400' && [9001, 9002].every((i) => done.page[i].status === 'publish') && [9101, 9102].every((i) => done.post[i].status === 'publish' && done.post[i].author === AUTHOR), 'apply: guides and articles published under their own ids, then the preview copies go');
ok(['page-2711', 'page-9001', 'post-9101'].every((f) => fs.existsSync(`${dir}/${f}.json`)), 'apply: a snapshot of everything it changes');
const chk = await run(['check'], { site: done });
ok(chk.rc === 0 && !chk.writes.length && (await run(['check'])).rc === 1, 'check: passes on the applied site, fails before, and writes nothing');
const shown = await run(['preview', '--ticket', 'T1']);
ok(shown.rc === 0 && !shown.writes.some((w) => /publish|(2711|3035)$/.test(w)) && Object.values(shown.page).filter((x) => x.title.raw.endsWith('(preview T1)')).length === 2, 'preview: drafts and two copies only, no live page written');
const again = await run(['preview', '--ticket', 'T1'], { site: shown });
ok(again.rc === 0 && !again.writes.length, 'preview again with nothing changed: every draft keeps its id');
const copies = await run(['preview', '--ticket', 'T1'], { status: 'publish' });
const mine = [...Object.values(copies.page), ...Object.values(copies.post)].filter((x) => x.title.raw.endsWith('(preview T1)'));
ok(copies.rc === 0 && mine.length === 6 && mine.every((x) => x.status === 'draft') && !copies.writes.some((w) => / publish$|(2711|3035|900[12]|910[12])\b/.test(w)), 'preview of live pages and articles: six draft copies, nothing live written');
const kept = await run(['preview', '--ticket', 'T1'], { site: copies });
ok(kept.rc === 0 && !kept.writes.length, 'preview of live pages again: every copy keeps its id');
const copied = (x) => ({ ...x, title: { raw: x.title.raw.replace('(preview T1)', `(preview ${TICKET})`) } });
for (const k of ['page', 'post']) for (const [id, x] of Object.entries(copies[k])) copies[k][id] = copied(x);
const update = await run(args, { site: copies });
ok(update.rc === 0 && update.writes.filter((w) => w.startsWith('DELETE')).length === 7 && (await run(['check'], { site: update })).rc === 0, 'apply to live pages: no baseline needed, and every preview copy goes');
ok((await run(['preview', '--ticket', 'T1'], { status: 'pending' })).rc.includes?.('look at it first'), 'preview: stops at a page that is neither a draft nor live');
ok((await run(['nonsense'])).rc === 2 && typeof (await run(['apply'])).rc === 'string', 'an unknown command shows the usage; apply needs a snapshot folder');
fs.rmSync(dir, { recursive: true, force: true });

console.log(fails ? `queue-pages (tool): ${fails} of ${n} checks FAILED` : `queue-pages (tool): all ${n} checks passed`);
process.exit(fails ? 1 : 0);
