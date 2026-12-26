// node ph-website/tests/omni-platform-pages.test.mjs : the Elementor side of the omnichannel alternatives pages (ticket
// 3P41p97Ib8sk3PFBzyfH), pure functions on the live template page's data, and the commands against a stand-in for fetch; no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, buildPage, editPersonalisation, bankWrites, questionsOf, previewQuestions, heroFirst, editLinks, main, GUIDE, HOWTO, LIVE, NEW_PAGES, QUESTIONS, TEMPLATE_PAGE } from '../tools/omni-platform-pages.mjs';
import { SPEC } from '../tools/omnichannel-page.mjs';
import { visibleText } from '../tools/onq-comparison-pages.mjs';
import { questionKey, nearDuplicate, cleanSources } from '../../backlog-tracker/public/js/site-questions-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error('FAIL: ' + m); } };
const template = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/guide/page-10927-elementor.json'), 'utf8'));
const { pages } = content();
const five = Object.fromEntries(Object.keys(LIVE).map((s) => [s, pages[s]])); // the pages that are live
ok(Object.keys(pages).join() === [...Object.keys(LIVE), ...NEW_PAGES].join(), 'the live pages keep their place (and element ids), the new ones come after them');
const ids = new Set();
const walk = (els, fn) => (els || []).forEach((e) => { fn(e); walk(e.elements, fn); });

/** The order the five pages went live in on 23 Dec 2026: one container, Last updated after the answer, the first button after the tables. */
function oldOrder(data) {
  const [box, end] = JSON.parse(JSON.stringify(data));
  const [h1, answer, button, ...rest] = box.elements;
  const at = rest.findIndex((e) => ['Keep it or replace it?', 'How this list works', 'Which one suits you?'].includes(e.settings.title));
  box.settings.padding.bottom = '80';
  box.elements = [h1, answer, end.elements[0], ...rest.slice(0, at), button, ...rest.slice(at)];
  return [box];
}

Object.values(pages).forEach((c, i) => {
  const live = buildPage(template, c, i, { updated: '24 December 2026', faq: { sectionId: 11614 } });
  const prev = buildPage(template, c, i, { updated: '24 December 2026', faq: { preview: true } });
  ok(!live.problems.length && !prev.problems.length, `${c.slug}: builds`);
  const els = live.data[0].elements;
  const end = live.data[1];
  walk(live.data, (e) => { ok(!ids.has(e.id) && /^[0-9a-f]{7}$/.test(e.id), `${c.slug}: element id ${e.id} is its own`); ids.add(e.id); });
  ok(els.filter((e) => e.settings.header_size === 'h1').length === 1 && els[0].settings.title === c.h1, `${c.slug}: one H1, first`);
  ok(els[1].settings.editor.replace(/&apos;/g, "'") === `<p>${c.answer}</p>`, `${c.slug}: the direct answer straight after the H1`);
  // The one hero pattern (ticket hMjTper8n7tl2AeG84Zq): nothing between the answer and the button, no date in the H1's container
  ok(els[2].widgetType === 'button' && els[2].settings.text === 'Try Free with AWS', `${c.slug}: Try Free with AWS straight after the answer`);
  ok(els[3].settings.title === c.tables[0].h2, `${c.slug}: the first table follows the button`);
  ok(!/last updated/i.test(visibleText([live.data[0]])), `${c.slug}: no Last updated in the container that holds the H1`);
  ok(live.data.length === 2 && end.elements.length === 1 && end.elements[0].settings.editor === '<p class="ph-cmp-updated">Last updated 24 December 2026</p>', `${c.slug}: Last updated ends the page, in a container of its own`);
  ok(els[els.length - 1].widgetType === 'button' && live.data[0].settings.padding.bottom === '20' && end.settings.padding.top === '0' && end.settings.padding.bottom === '80', `${c.slug}: it sits as close to the closing button as the elements above it do to each other`);
  const html = els.filter((e) => e.widgetType === 'html').map((e) => e.settings.html).join('');
  const rows = c.tables.flatMap((t) => t.rows);
  ok(html.split('<tr><th scope="row">').length - 1 === rows.length, `${c.slug}: one table row per vendor`);
  ok(rows.every((r) => Object.values(r.src).every((u) => html.includes(`<a href="${u}" target="_blank" rel="noopener">`))), `${c.slug}: every row links its sources`);
  const tables = els.filter((e) => /<table /.test(e.settings.html || ''));
  ok(tables.length === c.tables.length && tables.every((e) => /<\/table><\/div><p class="ph-cmp-note">[^<]*<\/p>$/.test(e.settings.html) && visibleText([e]).includes(c.note)) && c.note.includes(`checked ${c.kind === 'vs' ? 24 : 22} December 2026`), `${c.slug}: the date checked is under every table`);
  // The page's own vendor is not in its table, so its facts and sources stand in the line straight after it.
  const own = els.filter((e) => (e.settings.editor || '').includes('ph-omni-own'));
  ok(own.length === (c.vendor ? 1 : 0), `${c.slug}: ${c.vendor ? 'one line about its own vendor' : 'no own vendor'}`);
  if (c.vendor) {
    ok(els.indexOf(own[0]) === els.indexOf(tables[0]) + 1, `${c.slug}: that line follows the first table`);
    ok(Object.values(c.own.src).length >= 2 && Object.values(c.own.src).every((u) => own[0].settings.editor.includes(`<a href="${u}" target="_blank" rel="noopener">`)) && visibleText([own[0]]).includes(c.own.text) && visibleText([own[0]]).includes('Checked 22 December 2026.'), `${c.slug}: it links the vendor's own sources and gives the date checked`);
  }
  ok(html.split('<td data-label=').length - 1 === rows.length * 4, `${c.slug}: every cell has a data-label (stacks on a phone)`);
  ok(html.split('<style>').length === 2 && html.includes('.ph-faq-section:not(:has(details)){display:none}'), `${c.slug}: one style block; no empty Questions heading`);
  ok(els.filter((e) => e.widgetType === 'template' && e.settings.template_id === '11614').length === 1 && !JSON.stringify(live.data).includes('<details'), `${c.slug}: the live page takes its questions from the bank only`);
  const shown = visibleText(prev.data);
  ok(questionsOf(c.path).length >= 1 && questionsOf(c.path).every((q) => shown.includes(q.question)), `${c.slug}: the preview shows its proposed questions`);
  ok(els.filter((e) => e.widgetType === 'button').length === 2, `${c.slug}: Try Free with AWS twice`);
  // The live page of 23 Dec 2026, moved into the new order: the same elements with the same ids, and equal to a rebuilt page
  const old = oldOrder(live.data);
  const moved = heroFirst(old);
  const byId = (d) => d.flatMap((b) => b.elements).sort((a, b) => (a.id < b.id ? -1 : 1));
  ok(!moved.problems.length && JSON.stringify(moved.data) === JSON.stringify(live.data), `${c.slug}: the live page in the new order is the page a rebuild makes`);
  ok(JSON.stringify(byId(moved.data)) === JSON.stringify(byId(old)), `${c.slug}: every element is kept as it was, only moved`);
  ok(JSON.stringify(heroFirst(moved.data).data) === JSON.stringify(moved.data), `${c.slug}: a second run changes nothing`);
  ok(heroFirst(old, '1 January 2027').data[1].elements[0].settings.editor.includes('Last updated 1 January 2027<'), `${c.slug}: a new date when one is given`);
  ok(c.links.every(([l, u]) => html.includes(`href="${u}"`) && html.includes(l)), `${c.slug}: its links to the other pages`);
});
ok(buildPage([], pages['emarsys-alternatives'], 0, { updated: 'x', faq: { preview: true } }).problems.length > 0, 'a changed template page stops the build');
ok(buildPage(template, pages['emarsys-alternatives'], 0, { updated: 'x', faq: { sectionId: 0 } }).problems.length === 1, 'no FAQ template: stops');

const sample = oldOrder(buildPage(template, pages['emarsys-alternatives'], 1, { updated: 'x', faq: { sectionId: 1 } }).data);
const without = (test) => [{ ...sample[0], elements: sample[0].elements.filter((e) => !test(e)) }];
ok([[], without((e) => e.settings.header_size === 'h1'), without((e) => e.widgetType === 'button'), without((e) => /ph-cmp-updated/.test(e.settings.editor || '')), [...sample, ...sample]].every((d) => { const x = heroFirst(d); return x.data === null && x.problems.length > 0; }), 'the new order: a page without its H1, buttons or date, or with another container, is refused');

// Another ticket (HcHIMgZgTx5jDSk62EVT) moves the template page's bottom space to a second container: the same five pages come out either way
const edited = JSON.parse(JSON.stringify(template));
edited[0].settings.padding.bottom = '20';
Object.values(pages).forEach((c, i) => {
  const opt = { updated: 'x', faq: { sectionId: 11614 } };
  ok(buildPage(template, c, i, opt).data && template[0].settings.padding.bottom !== '20' && JSON.stringify(buildPage(edited, c, i, opt)) === JSON.stringify(buildPage(template, c, i, opt)), `${c.slug}: builds the same on the edited template page`);
});

// /personalisation/: the band after ph-omni-connect, nothing else changed, idempotent
const page = SPEC.sections.map((s) => (s.keep ? { id: s.keep, elType: 'container', settings: [], elements: [] } : s));
const r = editPersonalisation(page);
const at = r.data.findIndex((e) => e.settings._cssid && e.settings._cssid.value === HOWTO.cssid);
ok(!r.problems.length && r.data.length === page.length + 1 && r.data[at - 1].settings._cssid.value === 'ph-omni-connect', 'the how-to band follows ph-omni-connect');
ok(JSON.stringify(r.data.filter((_, i) => i !== at)) === JSON.stringify(page), 'every other band is unchanged');
ok(editPersonalisation(r.data).changes[0] === 'already has the how-to band', 'idempotent');
ok(editPersonalisation([]).problems.length === 1, 'no anchor band: stops');
const used = new Set(); let h1 = 0;
walk(r.data, (e) => { ok(!used.has(e.id), `/personalisation/: id ${e.id} used once`); used.add(e.id); if (e.settings && e.settings.tag && e.settings.tag.value === 'h1') h1++; });
ok(h1 === 1, '/personalisation/: still one H1');

// The preview copy of /personalisation/ shows the published questions and 12 and 13 as text; the live edit never does
const loop = [...page, { id: 'f0b233566', elType: 'container', settings: {}, elements: [{ id: 'f0b213566', elType: 'widget', widgetType: 'template', settings: { template_id: '11615' }, elements: [] }] }];
const eleven = Array.from({ length: 11 }, (_, i) => ({ order: i + 1, question: `Published ${i + 1}?`, answer: 'See [x](/y/).' }));
const pq = previewQuestions(editPersonalisation(loop).data, eleven);
const pqs = JSON.stringify(pq.data);
ok(!pq.problems.length && pqs.split('<details').length === 14 && !pqs.includes('"widgetType":"template"') && pqs.includes('<a href=\\"/y/\\">x</a>'), 'preview: thirteen questions as text in place of the empty loop');
ok(questionsOf(HOWTO.path).every((q) => visibleText(pq.data).includes(q.question)) && questionsOf(HOWTO.path).map((q) => q.order).join() === '12,13', 'preview: questions 12 and 13 are shown');
ok(!JSON.stringify(editPersonalisation(loop).data).includes('<details'), 'the live edit adds no question text');
ok(previewQuestions(page, eleven).problems.length === 1, 'no FAQ loop on the page: the preview stops');

// The commands, against a stand-in site: a run that cannot finish must write nothing
const drafts = Object.keys(pages).map((slug, i) => ({ id: 9001 + i, slug, status: 'draft' }));
const FIVE = ['--only', Object.keys(five).join()];
async function run(argv, { faqTemplate = true, noDraft = '', band = true, spoil = 0, live = null, published = [] } = {}) {
  const site = { writes: [], bodies: [], store: {} };
  const put = (id, o) => (site.store[id] = { title: { raw: '' }, template: 'elementor_header_footer', comment_status: 'closed', ping_status: 'closed', modified_gmt: '', ...o, id });
  put(TEMPLATE_PAGE, { slug: 'broadsign-alternative', status: 'publish', meta: { _elementor_data: JSON.stringify(template), _elementor_edit_mode: 'builder' } });
  put(HOWTO.page, { slug: 'personalisation', status: 'publish', title: { raw: 'Personalisation' }, meta: { _elementor_data: JSON.stringify(band ? loop : loop.filter((e) => !(e.settings._cssid && e.settings._cssid.value === HOWTO.after))) } });
  if (live) for (const [slug, id] of Object.entries(LIVE)) put(id, { slug, status: 'publish', title: { raw: pages[slug].title }, meta: { _elementor_data: JSON.stringify(live[slug]), _seopress_titles_title: pages[slug].seo_title } });
  else for (const d of drafts) if (d.slug !== noDraft) put(d.id, { ...d, meta: { _elementor_data: '[]' } });
  published.forEach((slug, i) => put(9101 + i, { slug, status: 'publish', meta: { _elementor_data: '[]' } }));
  let next = 9500;
  const answer = (method, url, body) => {
    const u = new URL(url);
    const one = /\/wp\/v2\/pages\/(\d+)$/.exec(u.pathname);
    if (method !== 'GET') site.writes.push(`${method} ${one ? one[1] : 'new'}`);
    if (method === 'DELETE') return delete site.store[one[1]] && {};
    if (method === 'POST') {
      site.bodies.push(body);
      const old = one ? site.store[one[1]] : { meta: {} };
      const id = one ? Number(one[1]) : next++;
      const meta = { ...old.meta, ...body.meta };
      if (id === spoil) meta._elementor_data = '[]';
      return put(id, { ...old, ...body, title: { raw: body.title || (old.title || {}).raw }, meta });
    }
    if (one) return site.store[one[1]];
    if (u.pathname.endsWith('/elementor_library')) return faqTemplate ? [{ id: 11614, title: { raw: 'PH FAQ section' } }] : [];
    if (u.pathname.endsWith('/ph-faq/v1/entries')) return eleven.map((q) => ({ ...q, answer_md: q.answer, status: 'publish' }));
    const slug = u.searchParams.get('slug');
    return Object.values(site.store).filter((p) => (slug ? p.slug === slug : p.title.raw.includes(u.searchParams.get('search'))));
  };
  const real = { fetch: globalThis.fetch, log: console.log, auth: process.env.PH_WP_MCP_AUTH };
  const out = [];
  globalThis.fetch = async (url, o) => { const j = JSON.stringify(answer(o.method, url, o.body && JSON.parse(o.body))); return { ok: true, status: 200, text: async () => j }; };
  console.log = (m) => out.push(m);
  process.env.PH_WP_MCP_AUTH = 'test';
  try { site.rc = await main(argv); } finally {
    globalThis.fetch = real.fetch;
    console.log = real.log;
    if (real.auth === undefined) delete process.env.PH_WP_MCP_AUTH; else process.env.PH_WP_MCP_AUTH = real.auth;
  }
  site.out = out.join('\n');
  return site;
}
// layout: the live pages in the new order, in place by id
const liveIds = Object.values(LIVE);
const olds = () => Object.fromEntries(Object.keys(five).map((slug, i) => [slug, oldOrder(buildPage(template, pages[slug], i, { updated: '23 December 2026', faq: { sectionId: 11614 } }).data)]));
const ldir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-layout-'));
const put5 = liveIds.map((id) => 'POST ' + id).join();
const lay = await run(['layout', '--snapshots', ldir], { live: olds() });
ok(lay.rc === 0 && lay.writes.join() === put5 && lay.bodies.every((b) => Object.keys(b).join() === 'meta' && Object.keys(b.meta).join() === '_elementor_data'), 'layout: the five pages by their ids, sending their Elementor data and nothing else');
const now = Object.fromEntries(Object.entries(LIVE).map(([slug, id]) => [slug, JSON.parse(lay.store[id].meta._elementor_data)]));
ok(Object.values(LIVE).every((id) => lay.store[id].status === 'publish') && Object.values(now).every((d) => d[0].elements[2].widgetType === 'button' && d[1].elements[0].settings.editor.includes('Last updated 23 December 2026<')), 'layout: still published, the button after the answer, the date at the end and kept');
ok(liveIds.every((id, i) => JSON.parse(fs.readFileSync(`${ldir}/page-${id}.json`, 'utf8'))._elementor_data === JSON.stringify(Object.values(olds())[i])), 'layout: each page is snapshotted as it was');
const again = await run(['layout', '--snapshots', ldir], { live: now });
ok(again.rc === 0 && again.writes.length === 0 && again.out.split('already in order').length === 6, 'layout: a second run writes nothing');
await run(['layout', '--snapshots', ldir, '--date', '25 December 2026'], { live: now });
const back = await run(['layout', '--restore', ldir], { live: now });
ok(back.rc === 0 && back.writes.join() === put5 && Object.entries(LIVE).every(([slug, id]) => back.store[id].meta._elementor_data === JSON.stringify(olds()[slug])), 'layout --restore: the pages as they were before the first run, even after a second one');
const bad = await run(['layout', '--snapshots', ldir], { live: { ...olds(), 'moengage-alternatives': [] } });
ok(bad.rc === 1 && bad.writes.length === 0 && bad.out.includes('nothing was written'), 'layout: one page not as expected, nothing is written');
const stop = await run(['layout', '--snapshots', ldir], { live: olds(), spoil: liveIds[1] });
ok(stop.rc === 1 && stop.writes.length === 2, 'layout: a page that does not read back as written stops the run');
const lp = await run(['layout', '--preview', 'T2'], { live: olds() });
const copies = Object.values(lp.store).filter((p) => p.title.raw.endsWith('(preview T2)'));
ok(lp.rc === 0 && lp.writes.join() === 'POST new,POST new,POST new,POST new,POST new' && copies.length === 5 && copies.every((p) => p.status === 'draft' && !p.slug && JSON.parse(p.meta._elementor_data)[0].elements[2].widgetType === 'button'), 'layout --preview: five new drafts in the new order, no live page written');
const rebuilt = async (live) => (await run(['check', ...FIVE], { live })).out;
ok((await rebuilt(now)).split('OK   published with the snippet text').length === 6 && (await rebuilt(olds())).split('MISSING or different').length === 6, 'check: passes on the new order, fails on the old one');
ok(await run(['layout']).then(() => false, () => true) && await run(['layout', '--preview', 'T2', '--snapshots', ldir]).then(() => false, () => true), 'layout: needs exactly one of its three options');
fs.rmSync(ldir, { recursive: true, force: true });

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-apply-'));
const applyArgs = ['apply', '--snapshots', dir, '--date', '24 December 2026'];
const refused = await run(applyArgs, { faqTemplate: false });
ok(refused.rc === 1 && refused.writes.length === 0 && refused.out.split('no "PH FAQ section" template').length === 9, 'apply, no "PH FAQ section" template: all eight pages refused, nothing written, 3566 untouched');
const gap = await run(applyArgs, { noDraft: 'moengage-alternatives' });
ok(gap.rc === 1 && gap.writes.length === 0 && gap.out.includes('no draft /moengage-alternatives/'), 'apply, one draft missing: nothing written');
const anchor = await run(applyArgs, { band: false });
ok(anchor.rc === 1 && anchor.writes.length === 0, 'apply, no place for the band on 3566: nothing written');
const spoilt = await run(applyArgs, { spoil: 9002 });
ok(spoilt.rc === 1 && spoilt.writes.join() === 'POST 9001,POST 9002', 'apply, a page that does not read back as built: stops there, 3566 untouched');
const done = await run(applyArgs);
ok(done.rc === 0 && done.writes.join() === 'POST 9001,POST 9002,POST 9003,POST 9004,POST 9005,POST 9006,POST 9007,POST 9008,POST 3566', 'apply: every page, then 3566');
ok(drafts.every((d) => done.store[d.id].status === 'publish') && done.store[3566].meta._elementor_data.includes(HOWTO.cssid) && !done.store[3566].meta._elementor_data.includes('<details'), 'apply: the pages are published and the live page gets the band, without question text');
const shown = await run(['preview', '--ticket', 'T1']);
ok(shown.rc === 0 && !shown.writes.includes('POST 3566') && Object.values(shown.store).filter((p) => p.id >= 9500 && p.id !== TEMPLATE_PAGE).every((p) => p.status === 'draft') && Object.values(shown.store).some((p) => p.title.raw === 'Personalisation (preview T1)' && p.meta._elementor_data.split('<details').length === 14), 'preview: drafts only, the copy of 3566 with thirteen questions, the live page untouched');
// the three new pages on their own, as this ticket's deploy publishes them, then the best platforms page's links
const threeOnly = ['--only', NEW_PAGES.join()];
const three = await run([...applyArgs, ...threeOnly]);
ok(three.rc === 0 && three.writes.join() === 'POST 9006,POST 9007,POST 9008', 'apply --only: the three new pages, no live page and not 3566');
const p3 = await run(['preview', '--ticket', 'T3', ...threeOnly]);
ok(p3.rc === 0 && p3.writes.join() === 'DELETE 9006,POST new,DELETE 9007,POST new,DELETE 9008,POST new', 'preview --only: the three drafts are made again, nothing else is written');
const typo = await run(['plan', '--only', 'braze-alternative']).then(() => '', (e) => e.message);
ok(typo.includes('braze-alternative'), 'an address that is not one of the pages is refused');
const guideBuilt = buildPage(template, pages[GUIDE], 4, { updated: '24 December 2026', faq: { sectionId: 11614 } }).data;
const guideOld = JSON.parse(JSON.stringify(guideBuilt));
const alsoLine = (d) => d[0].elements.find((e) => /ph-cmp-also/.test(e.settings.html || ''));
alsoLine(guideOld).settings.html = '<p class="ph-cmp-also">Replacing one vendor? See <a href="/emarsys-alternatives/">x</a>.</p>';
const relinked = editLinks(guideOld, pages[GUIDE]);
ok(relinked.changed && JSON.stringify(relinked.data) === JSON.stringify(guideBuilt) && NEW_PAGES.every((s) => alsoLine(relinked.data).settings.html.includes(`href="/${s}/"`)), 'links: the line names the three new pages and nothing else on the page changes');
ok(!editLinks(guideBuilt, pages[GUIDE]).changed && editLinks([], pages[GUIDE]).problems.length === 1, 'links: idempotent; a page without the line is refused');
const liveWith = { ...now, [GUIDE]: guideOld };
const early = await run(['links', '--snapshots', dir], { live: liveWith });
ok(early.rc === 1 && early.writes.length === 0 && early.out.includes('/braze-alternatives/ is not published yet'), 'links: nothing is written while a page it links is not published');
const linked = await run(['links', '--snapshots', dir], { live: liveWith, published: NEW_PAGES });
ok(linked.rc === 0 && linked.writes.join() === `POST ${LIVE[GUIDE]}` && Object.keys(linked.bodies[0].meta).join() === '_elementor_data' && JSON.stringify(JSON.parse(linked.store[LIVE[GUIDE]].meta._elementor_data)) === JSON.stringify(guideBuilt), 'links: the best platforms page only, its Elementor data and nothing else');
const unlinked = await run(['links', '--restore', dir], { live: now });
ok(unlinked.rc === 0 && unlinked.store[LIVE[GUIDE]].meta._elementor_data === JSON.stringify(guideOld), 'links --restore: the page as it was');
const lkp = await run(['links', '--preview', 'T4'], { live: liveWith });
ok(lkp.rc === 0 && lkp.writes.join() === 'POST new' && Object.values(lkp.store).some((x) => x.status === 'draft' && x.title.raw.endsWith('(preview T4)')), 'links --preview: one draft copy, the live page untouched');
fs.rmSync(dir, { recursive: true, force: true });

// The bank writes: proposed, one owner page, accepted by the console's own rules
const w = bankWrites({ '/personalisation/': 3566 });
ok(w.length === QUESTIONS.questions.length && w.every((x) => x.tool === 'upsert_site_question' && !x.args.id && !x.args.status && x.args.why), 'every question is a new upsert, with why, no id and no status');
ok(w.every((x) => { const c = cleanSources(x.args.sources); return !c.errors.length && c.sources.length === x.args.sources.length; }), "every source passes the bank's own source rules");
const bank = JSON.parse(fs.readFileSync(path.join(here, '../data/faq-migration-source.json'), 'utf8'));
const others = (bank.entries || bank.questions || bank).filter((e) => e.section !== 'key-facts').map((e) => e.question);
ok(others.length > 200, 'the bank import is readable');
QUESTIONS.questions.forEach((q, i) => {
  const rest = [...others, ...QUESTIONS.questions.filter((_, j) => j !== i).map((x) => x.question)];
  ok(!rest.some((o) => questionKey(o) === questionKey(q.question)), `not already in the bank: ${q.question}`);
  ok(!rest.some((o) => nearDuplicate(o, q.question).near), `not a near-duplicate: ${q.question}`);
});

console.log(fails ? `omni-platform-pages: ${fails} of ${n} checks FAILED` : `omni-platform-pages: all ${n} checks passed`);
process.exit(fails ? 1 : 0);
