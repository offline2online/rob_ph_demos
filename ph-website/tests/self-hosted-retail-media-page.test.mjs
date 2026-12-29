// node ph-website/tests/self-hosted-retail-media-page.test.mjs : the Elementor side of /self-hosted-retail-media-platform/ (ticket
// mn2m9o5Txj04fyRlISVq; the designed top, ticket 7kzYvq6RYUMZYV8sn1Cg): pure functions on the live template page's data and on small stand-ins for the edited pages, and the commands against
// a stand-in for fetch; no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, buildPage, editPage, bankWrites, main, QUESTIONS, EDITED, SPLITS, TEMPLATE_PAGE, TICKET } from '../tools/self-hosted-retail-media-page.mjs';
import { visibleText } from '../tools/onq-comparison-pages.mjs';
import { questionKey, nearDuplicate, cleanSources } from '../../backlog-tracker/public/js/site-questions-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error('FAIL: ' + m); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const read = (f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8'));
const template = read('fixtures/guide/page-10927-elementor.json');
const c = content();
const p = c.page;
const plain = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const walk = (els, fn) => (els || []).forEach((e) => { fn(e); walk(e.elements, fn); });

/* The page */
const live = buildPage(template, p, c.cta, { updated: '27 December 2026', faq: { sectionId: 11614 } });
const prev = buildPage(template, p, c.cta, { updated: '27 December 2026', faq: { preview: true } });
ok(!live.problems.length && !prev.problems.length, 'the page builds');
const ids = new Set(Object.values(EDITED).map((e) => e.id));
walk(live.data, (e) => { ok(!ids.has(e.id) && /^[0-9a-f]{7,8}$/.test(e.id), `element id ${e.id} is its own`); ids.add(e.id); });
const [hero, answer, one, two, main_] = live.data;
const els = main_.elements;
const all = [];
walk(live.data, (e) => all.push(e));
ok(live.data.length === 6 && same(hero.elements.map((e) => e.elements.map((x) => x.widgetType)), [['heading', 'text-editor', 'button'], ['image']]), 'hero: H1, one paragraph and the button on the left, the picture on the right');
ok(hero.settings.flex_direction === 'row' && hero.settings.flex_direction_tablet === 'column', 'the hero stacks from tablet down, copy first');
const [h1, intro, button] = hero.elements[0].elements;
ok(h1.settings.header_size === 'h1' && h1.settings.title === p.h1 && all.filter((e) => e.settings.header_size === 'h1').length === 1, 'the H1 is the first thing on the page, and the only one');
ok(plain(intro.settings.editor) === `<p>${p.intro}</p>` && button.settings.text === c.cta[0] && button.settings.link.url === c.cta[1], 'the opening line and Try Free with AWS, as published');
ok(hero.elements[1].elements[0].settings.image.url === p.image.url && hero.elements[1].elements[0].settings.image.alt === p.image.alt, "the page's own picture is the hero's");
ok(answer.settings.background_color && answer.elements[0].settings.title === p.answer_h && answer.elements[0].settings.header_size === 'h2', 'the short answer: a tinted band, its label still an h2 (Requirements H2.8)');
ok(plain(answer.elements[1].settings.editor) === `<p>${p.answer}</p>` && answer.elements[1].settings._element_id === 'ph-shrm-answer', 'the direct answer stands straight under the hero');
[one, two].forEach((band, i) => {
  const s = p.sections[i], m = band.elements[0].settings.html;
  ok(band.settings.css_classes === 'ph-ans-band' && m.includes('class="ph-ans ph-ans-split ') && m.includes(`id="${SPLITS[i].id}"`) && plain(m).includes(`>${s.h2}</h2>`), `split section: ${s.h2}`);
  ok(plain(m).includes(`<div class="ph-ans-body"><p>${s.p[0][0]}</p></div>`) && !m.includes('<details') && !m.includes('ph-ans-eyebrow'), `${s.h2}: the whole answer beside the picture, no word added`);
  ok(m.indexOf('ph-ans-below') > 0 && m.indexOf('<table') > m.indexOf('ph-ans-below') && m.split('<table').length === 2, `${s.h2}: its table is inside its own section`);
  ok(m.includes(`src="${SPLITS[i].img[0]}"`) && SPLITS[i].img[1].length > 20, `${s.h2}: a picture with alt text`);
});
ok(one.elements[0].settings.html.includes('ph-ans-flip') && !two.elements[0].settings.html.includes('ph-ans-flip'), 'the two questions alternate sides');
ok(new Set([p.image.url, ...SPLITS.map((x) => x.img[0])]).size === 3, 'no picture is used twice');
const tables = all.map((e) => e.settings.html || '').filter((x) => x.includes('<table'));
ok(tables.length === 3 && tables.every((t) => t.includes('<div class="ph-ind-compare ph-shrm-t"><div class="ph-ind-compare-scroll" role="region"') && t.includes('</table></div></div>')), 'three tables in the White Label table\'s markup, each in its own scroll box');
ok(all.filter((e) => (e.settings.html || '').includes('<style>')).length === 1 && tables[0].includes('<style>'), 'one style block, with the first table');
ok(tables.map((t) => (t.match(/ph-ind-compare-us/g) || []).length).join() === `0,0,${p.sections[2].table.rows.length + 1}`, 'only the comparison marks our column');
ok(p.sections.filter((s) => s.table).every((s, i) => same([...tables[i].matchAll(/<t[hd](?: [^>]*)?>(.*?)<\/t[hd]>/g)].map((m) => plain(m[1])), [...s.table.cols, ...s.table.rows.flat()])), "every cell equals the snippet's, in order");
const text = plain(visibleText(live.data));
ok(p.sections.flatMap((s) => [s.h2, ...(s.p || []).map((i) => i[0]), ...(s.ul || []).map((i) => i[0]), ...(s.table ? s.table.rows.flat() : [])]).every((s) => text.includes(s)), "all of the snippet's text is on the page");
ok(els.some((e) => e.widgetType === 'template' && e.settings.template_id === '11614') && tables[0].includes('.ph-faq-section:not(:has(details)){display:none}'), 'the FAQ section, hidden while it has no question');
ok(QUESTIONS.every((q) => plain(visibleText(prev.data)).includes(q.question)), 'a preview shows its proposed questions');
const foot = els[els.length - 2].settings.html;
ok([...p.help, ...p.more].every(([, href]) => foot.includes(`href="${href}"`)) && els[els.length - 1].widgetType === 'button', 'Help Centre and our own links, then the closing button');
ok(live.data[5].elements[0].settings.editor.includes('Last updated 27 December 2026') && !JSON.stringify(live.data.slice(0, 5)).includes('Last updated'), 'Last updated in its own container at the end');
ok(buildPage([], p, c.cta, { updated: '', faq: { preview: true } }).problems.length > 0 && buildPage(template, p, c.cta, { updated: '', faq: { sectionId: 0 } }).problems.length === 1, 'a template page without its parts, or no FAQ template: refused');

/* The edited pages, as small stand-ins */
const box = (id, elements = []) => ({ id, elType: 'container', settings: {}, elements });
const styles = { 'e-x': { id: 'e-x', variants: [{ meta: { breakpoint: 'desktop', state: null }, props: { color: { $$type: 'color', value: '#181A1F' } }, custom_css: null }] } };
const para = (id) => ({ id, elType: 'widget', widgetType: 'text-editor', settings: { editor: '<p>x</p>' }, elements: [], styles });
const stand = (key) => [box('aaa0001', [para('aaa0002')]), box('aaa0003', [box(EDITED[key].box, [para('aaa0004'), para(EDITED[key].after || 'aaa0007'), para('aaa0005')])]), box('aaa0006')];
for (const [key, at] of Object.entries(EDITED)) {
  const page = stand(key);
  const before = JSON.stringify(page);
  const r = editPage(page, key, c);
  const inner = r.data[1].elements[0].elements;
  const i = inner.findIndex((e) => e.id === at.id);
  ok(!r.problems.length && JSON.stringify(page) === before, `${key}: edits a copy`);
  ok(at.after ? inner[i - 1].id === at.after : i === inner.length - 1, `${key}: the line stands where it belongs`);
  const without = JSON.parse(JSON.stringify(r.data));
  without[1].elements[0].elements.splice(i, 1);
  ok(same(without, page), `${key}: nothing else on the page changes`);
  ok(same(editPage(r.data, key, c).data, r.data), `${key}: a second run changes nothing`);
  const line = JSON.stringify(inner[i]);
  ok(line.includes('/self-hosted-retail-media-platform/') && line.includes('Self-hosted vs SaaS retail media platform: which should a retailer choose?') && line.includes('"ph-shrm-more"'), `${key}: links the page with the question's wording`);
  ok(editPage([box('zzz')], key, c).data === null, `${key}: a page without that container is reported, not edited`);
  // Another ticket's line in the same container stays, before or after ours.
  const other = stand(key);
  other[1].elements[0].elements.push(para('bbb0001'));
  ok(editPage(other, key, c).data[1].elements[0].elements.some((e) => e.id === 'bbb0001'), `${key}: another ticket's element is kept`);
}
ok(editPage([box(EDITED['white-label'].box)], 'white-label', c).data === null, 'White Label without its paragraph is reported, not edited');
ok(JSON.stringify(editPage(stand('white-label'), 'white-label', c).data).split('#181A1F').length === 5 + 1 + 0, 'the White Label line takes the style of the paragraph above it');

/* The commands against a stand-in site: a run that cannot finish writes nothing */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrm-'));
async function run(argv, { draft = true, faqTemplate = true, spoil = 0, status = 'draft', broken = '', site = null } = {}) {
  const s = site || { store: {} };
  s.writes = [];
  const put = (id, o) => (s.store[id] = { title: { raw: '' }, template: 'elementor_header_footer', comment_status: 'closed', ping_status: 'closed', modified_gmt: '', parent: 0, ...o, id });
  if (!site) {
    put(TEMPLATE_PAGE, { slug: 'broadsign-alternative', status: 'publish', meta: { _elementor_data: JSON.stringify(template), _elementor_edit_mode: 'builder' } });
    for (const [key, at] of Object.entries(EDITED)) put(at.page, { slug: at.slug, status: 'publish', title: { raw: key }, meta: { _elementor_data: JSON.stringify(key === broken ? [] : stand(key)), _seopress_titles_title: 't' } });
    if (draft) put(9001, { slug: p.slug, status, meta: { _elementor_data: '[]' } });
    put(9400, { slug: '', status: 'draft', title: { raw: `x (preview ${TICKET})` }, meta: {} });
  }
  s.next ||= 9500;
  const answer = (method, url, body) => {
    const u = new URL(url);
    const one = /\/wp\/v2\/pages\/(\d+)$/.exec(u.pathname);
    if (method !== 'GET') s.writes.push(`${method} ${one ? one[1] : 'new'}`);
    if (method === 'DELETE') return delete s.store[one[1]] && {};
    if (method === 'POST') {
      const old = one ? s.store[one[1]] : { meta: {} };
      const id = one ? Number(one[1]) : s.next++;
      const meta = { ...old.meta, ...body.meta };
      if (id === spoil) meta._elementor_data = '[]';
      return put(id, { ...old, ...body, title: { raw: body.title || (old.title || {}).raw }, meta });
    }
    if (one) return s.store[one[1]];
    if (u.pathname.endsWith('/elementor_library')) return faqTemplate ? [{ id: 11614, title: { raw: 'PH FAQ section' } }] : [];
    const slug = u.searchParams.get('slug');
    return Object.values(s.store).filter((x) => (slug ? x.slug === slug : x.title.raw.includes(u.searchParams.get('search'))));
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
const args = ['apply', '--snapshots', dir, '--date', '28 December 2026'];
const none = (s) => s.rc === 1 && s.writes.length === 0 && s.out.includes('nothing was written');
ok(typeof (await run(['apply'])).rc === 'string', 'apply without a snapshot folder is refused');
ok(none(await run(args, { faqTemplate: false })) && none(await run(args, { draft: false })) && none(await run(args, { broken: 'home' })), 'apply without the FAQ template, the draft or an edited page as expected: nothing written');
const spoilt = await run(args, { spoil: 9001 });
ok(spoilt.rc === 1 && spoilt.writes.join() === 'POST 9001', 'apply: a page that does not read back as built stops the run before the pages that link to it');
const done = await run(args);
ok(done.rc === 0 && done.writes.join() === 'POST 9001,POST 3266,POST 2389,POST 9971,DELETE 9400', 'apply: the page, the three edited pages, then the preview copies go');
ok(done.store[9001].status === 'publish' && fs.existsSync(`${dir}/page-9971.json`), 'apply: published, with a snapshot of what was there');
const chk = await run(['check'], { site: done });
ok(chk.rc === 0 && chk.writes.length === 0 && (await run(['check'])).rc === 1, 'check: passes on the applied site and writes nothing; fails before the deploy');
ok((await run(args, { site: done })).rc === 0 && !done.writes.includes('POST 9971'), 'apply again: the edited pages are left alone');
const shown = await run(['preview', '--ticket', 'T1']);
const copies = Object.values(shown.store).filter((x) => x.title.raw.endsWith('(preview T1)'));
ok(shown.rc === 0 && shown.writes.every((x) => /^(POST new|DELETE 9001)$/.test(x)) && copies.length === 3 && copies.every((x) => x.status === 'draft' && x.meta._seopress_titles_title === 't'), 'preview: the page and three copies as drafts, no live page written');
const again = await run(['preview', '--ticket', 'T1'], { site: shown });
ok(again.rc === 0 && again.writes.length === 0, 'preview again with nothing changed: every draft is kept, with its id');
ok(typeof (await run(['preview', '--ticket', 'T1'], { status: 'publish' })).rc === 'string', 'preview: refuses when the page is already live');
/* --layout-only: the live page alone */
const only = await run([...args, '--layout-only'], { site: done });
ok(only.rc === 0 && only.writes.join() === 'POST 9001', 'layout-only apply: the live page and nothing else');
ok((await run([...args, '--layout-only'], { site: done })).rc === 0 && done.store[9001].status === 'publish', 'layout-only apply a second time: still as built');
const side = await run(['preview', '--ticket', 'T2', '--layout-only'], { site: done });
const copy = Object.values(side.store).filter((x) => x.title.raw === `${p.h1} (preview T2)`);
ok(side.rc === 0 && side.writes.join() === 'POST new' && copy.length === 1 && copy[0].status === 'draft' && !copy[0].slug && copy[0].meta._elementor_data.includes('11614'), 'layout-only preview: one draft copy, as the live page will be; the live page is not written');
ok((await run(['preview', '--ticket', 'T2', '--layout-only'], { site: done })).writes.length === 0, 'layout-only preview again: the copy is kept');
ok(none(await run([...args, '--layout-only'])), 'layout-only on a page that is not live: refused');
const reworded = JSON.parse(done.store[9001].meta._elementor_data);
reworded[1].elements[1].settings.editor = '<p>Other words.</p>';
done.store[9001].meta._elementor_data = JSON.stringify(reworded);
ok(none(await run([...args, '--layout-only'], { site: done })), 'layout-only when the live words differ: nothing is written');
ok((await run(['nonsense'])).rc === 2, 'an unknown command shows the usage');
fs.rmSync(dir, { recursive: true, force: true });

/* The Answer Engine writes: accepted by the console's own rules, no duplicate of any question the repo knows */
const w = bankWrites(0);
ok(w.length === 2 && w.every((x) => x.tool === 'upsert_site_question' && !x.args.status && x.args.why && x.args.ownerPageId === 11967) && bankWrites(77)[0].args.ownerPageId === 77, 'every question is an upsert with why, an owner page and no status');
ok(w.every((x) => { const s = cleanSources(x.args.sources); return !s.errors.length && s.sources.length === x.args.sources.length; }), "every source passes the Answer Engine's own source rules");
const bank = read('../data/faq-migration-source.json');
const known = [
  ...(bank.entries || bank.questions || bank).filter((e) => e.section !== 'key-facts').map((e) => e.question),
  ...['omni-questions', 'alternatives-questions', 'signage-questions', 'signage-angle-questions', 'security-question'].flatMap((f) => read(`../data/${f}.json`).questions.map((q) => q.question)),
];
ok(known.length > 200, 'the known questions are readable');
QUESTIONS.forEach((q, i) => {
  const rest = [...known, ...QUESTIONS.filter((_, j) => j !== i).map((x) => x.question)];
  const near = rest.filter((o) => questionKey(o) === questionKey(q.question) || nearDuplicate(o, q.question).near);
  ok(!near.length, `not already asked: ${q.question} (${near.join(' / ')})`);
});

console.log(fails ? `self-hosted-retail-media-page: ${fails} of ${n} checks FAILED` : `self-hosted-retail-media-page: all ${n} checks passed`);
process.exit(fails ? 1 : 0);
