// node ph-website/tests/signage-angle-pages.test.mjs : the Elementor side of the digital signage angle pages (ticket 3Ik60BYnBoph6BMBAjpJ):
// pure functions on the live template page's data and on small stand-ins for the edited pages, and the commands against a stand-in for fetch;
// no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, buildPage, bandElement, lineElement, editPage, bankWrites, questionsOf, main, QUESTIONS, EDITED, LINE_IDS, BAND_ELEMENT, TEMPLATE_PAGE, TICKET } from '../tools/signage-angle-pages.mjs';
import { LINKED } from '../tools/signage-answers-pages.mjs';
import { visibleText } from '../tools/onq-comparison-pages.mjs';
import { questionKey, nearDuplicate, cleanSources } from '../../backlog-tracker/public/js/site-questions-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error('FAIL: ' + m); } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const read = (f) => JSON.parse(fs.readFileSync(path.join(here, f), 'utf8'));
const template = read('fixtures/guide/page-10927-elementor.json');
const c = content();
const slugs = Object.keys(c.pages);
const plain = (s) => s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
const walk = (els, fn) => (els || []).forEach((e) => { fn(e); walk(e.elements, fn); });
const ids = new Set();

/* The two pages */
slugs.forEach((slug, i) => {
  const p = c.pages[slug];
  const live = buildPage(template, p, c.cta, i, { updated: '24 December 2026', faq: { sectionId: 11614 } });
  const prev = buildPage(template, p, c.cta, i, { updated: '24 December 2026', faq: { preview: true } });
  ok(!live.problems.length && !prev.problems.length, `${slug}: builds`);
  walk(live.data, (e) => { ok(!ids.has(e.id) && /^[0-9a-f]{7}$/.test(e.id), `${slug}: element id ${e.id} is its own`); ids.add(e.id); });
  const els = live.data[0].elements;
  ok(same(els.slice(0, 5).map((e) => e.widgetType), ['heading', 'text-editor', 'button', 'image', 'heading']) && els[0].settings.header_size === 'h1' && plain(els[1].settings.editor) === `<p>${p.answer}</p>`, `${slug}: H1, the direct answer, the button, the picture, in that order`);
  ok(els.filter((e) => e.settings.header_size === 'h1').length === 1, `${slug}: one H1`);
  ok(els[3].settings.image.alt === p.image.alt && els[3].settings.image.id === p.image.id, `${slug}: the picture comes from the Media Library, described`);
  ok(els[4].settings.title === 'What to check' && els[6].settings.title === p.table.h2 && els[7].widgetType === 'html', `${slug}: what to check, then the table`);
  ok(els[7].settings.html.endsWith('</table></div>'), `${slug}: nothing is written under the table`);
  ok((els[7].settings.html.match(/data-label=/g) || []).length === p.table.rows.length * (p.table.cols.length - 1), `${slug}: every cell is labelled for the phone cards`);
  const text = plain(visibleText(live.data));
  ok([p.h1, ...p.check, ...p.table.rows.flat(), ...p.sections.flatMap((s) => [s.h2, ...s.items.map((x) => x[0])])].every((s) => text.includes(s)), `${slug}: all of the snippet's text is on the page`);
  ok(els.some((e) => e.widgetType === 'template' && e.settings.template_id === '11614') && els[7].settings.html.includes('.ph-faq-section:not(:has(details)){display:none}'), `${slug}: the FAQ section, hidden while it has no question`);
  ok(questionsOf(p.path).length === 2 && questionsOf(p.path).every((q) => plain(visibleText(prev.data)).includes(q.question)), `${slug}: a preview shows its two proposed questions`);
  const links = els[els.length - 2].settings.html;
  ok([...p.help, ...p.more].every(([, href]) => links.includes(`href="${href}"`)) && els[els.length - 1].widgetType === 'button', `${slug}: Help Centre and our own links, then the closing button`);
  ok(live.data.length === 2 && live.data[1].elements.length === 1 && live.data[1].elements[0].settings.editor.includes('Last updated 24 December 2026') && !JSON.stringify(live.data[0]).includes('Last updated'), `${slug}: Last updated in its own container at the end`);
});
ok(buildPage([], c.pages[slugs[0]], c.cta, 0, { updated: '', faq: { preview: true } }).problems.length > 0, 'a template page without its parts is refused');
ok(buildPage(template, c.pages[slugs[0]], c.cta, 0, { updated: '', faq: { sectionId: 0 } }).problems.length === 1, 'no FAQ template: refused');
ok(slugs.every((s) => LINKED.includes(s)), 'signage-answers-pages.mjs waits for both pages before /digital-signage/ links them');

/* The edited pages, as small stand-ins with the containers and elements the tool looks for */
const box = (id, elements = []) => ({ id, elType: 'container', settings: {}, elements });
const text = (id) => ({ id, elType: 'widget', widgetType: 'text-editor', settings: { editor: '<p>x</p>' }, elements: [] });
const stand = (key) => {
  const at = EDITED[key];
  return [box('aaa0001', [text('aaa0002')]), box('aaa0003', [box(at.box, at.after ? [text('aaa0004'), text(at.after), text('aaa0005')] : [text('aaa0004')])]), box('aaa0006')];
};
for (const key of Object.keys(EDITED)) {
  const at = EDITED[key];
  const page = stand(key);
  const before = JSON.stringify(page);
  const r = editPage(page, key, c);
  ok(!r.problems.length && JSON.stringify(page) === before, `${key}: edits a copy`);
  const lineId = key === 'home' ? LINE_IDS.home : LINE_IDS.industry;
  const els = r.data.find((e) => e.id === 'aaa0003').elements[0].elements;
  const i = els.findIndex((e) => e.id === lineId);
  ok(at.after ? els[i - 1].id === at.after : i === els.length - 1, `${key}: the line stands where it belongs`);
  const without = JSON.parse(JSON.stringify(r.data)).filter((e) => e.id !== BAND_ELEMENT);
  without.find((e) => e.id === 'aaa0003').elements[0].elements = els.filter((e) => e.id !== lineId);
  ok(same(without, page), `${key}: nothing else on the page changes`);
  ok(same(editPage(r.data, key, c).data, r.data), `${key}: a second run changes nothing`);
  ok(r.data.some((e) => e.id === BAND_ELEMENT) === !!at.band, `${key}: ${at.band ? 'has the band' : 'has no band'}`);
  if (at.band) ok(r.data.findIndex((e) => e.id === BAND_ELEMENT) + 1 === r.data.findIndex((e) => e.id === 'aaa0003'), `${key}: the band is straight before the connected section`);
  ok(slugs.every((s) => JSON.stringify(els[i]).includes(`/${s}/`)) && JSON.stringify(els[i]).includes('"ph-siga-more"'), `${key}: the line links both pages and has its CSS id`);
  ok(editPage([box('zzz')], key, c).problems.length === 1 && editPage([box('zzz')], key, c).data === null, `${key}: a page without that container is reported, not edited`);
}
ok(editPage([box(EDITED.grocery.box)], 'grocery', c).problems.length === 1, 'a connected section without its paragraph is reported, not edited');
const band = bandElement(c.band);
ok(band.settings._element_id === 'ph-rm-signage' && band.elements[0].settings.header_size === 'h2' && band.elements[1].settings.editor.startsWith(`<p>${c.band.answer}</p><p><strong>What to check</strong></p>`), 'the band: the question as an H2, then the answer, then what to check');
const bandHtml = band.elements[2].settings.html;
ok(c.band.rows.every((r) => plain(bandHtml).includes(r[1])) && [...c.band.help, ...c.band.more].every(([, u]) => bandHtml.includes(`href="${u}"`)), 'the band: every row, the Help Centre and our own links');
ok(lineElement('grocery', c.lines.grocery, c.line_id).widgetType === 'e-paragraph' && lineElement('home', c.lines.home, c.line_id).widgetType === 'text-editor', 'the line takes the form of the text beside it');

/* The commands against a stand-in site: a run that cannot finish writes nothing */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'siga-'));
const drafts = slugs.map((slug, i) => ({ id: 9001 + i, slug }));
async function run(argv, { have = drafts, faqTemplate = true, spoil = 0, status = 'draft', broken = '', site = null } = {}) {
  const s = site || { store: {} };
  s.writes = [];
  const put = (id, o) => (s.store[id] = { title: { raw: '' }, template: 'elementor_header_footer', comment_status: 'closed', ping_status: 'closed', modified_gmt: '', parent: 0, ...o, id });
  if (!site) {
    put(TEMPLATE_PAGE, { slug: 'broadsign-alternative', status: 'publish', meta: { _elementor_data: JSON.stringify(template), _elementor_edit_mode: 'builder' } });
    for (const [key, at] of Object.entries(EDITED)) put(at.id, { slug: at.slug, status: 'publish', title: { raw: key }, meta: { _elementor_data: JSON.stringify(key === broken ? [] : stand(key)), _seopress_titles_title: 't' } });
    for (const d of have) put(d.id, { ...d, status, meta: { _elementor_data: '[]' } });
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
const args = ['apply', '--snapshots', dir, '--date', '25 December 2026'];
const none = (s) => s.rc === 1 && s.writes.length === 0 && s.out.includes('nothing was written');
ok(typeof (await run(['apply'])).rc === 'string', 'apply without a snapshot folder is refused');
ok(none(await run(args, { faqTemplate: false })), 'apply without the FAQ template: nothing written');
ok(none(await run(args, { have: drafts.slice(1) })), 'apply with a draft missing: nothing written');
ok(none(await run(args, { broken: 'grocery' })), 'apply with an edited page that is not as expected: nothing written');
const spoilt = await run(args, { spoil: 9002 });
ok(spoilt.rc === 1 && spoilt.writes.join() === 'POST 9001,POST 9002', 'apply: a page that does not read back as built stops the run before the pages that link to it');
const done = await run(args);
ok(done.rc === 0 && done.writes.join() === 'POST 9001,POST 9002,POST 2389,POST 9986,POST 9845,POST 9971,DELETE 9400', 'apply: the two pages, the four edited pages, then the preview copies go');
ok(drafts.every((d) => done.store[d.id].status === 'publish') && fs.existsSync(`${dir}/page-9971.json`), 'apply: published, with a snapshot of what was there');
const chk = await run(['check'], { site: done });
ok(chk.rc === 0 && chk.writes.length === 0, 'check: passes on the applied site, writes nothing');
ok((await run(['check'])).rc === 1, 'check: fails before the deploy');
ok((await run(args, { site: done })).rc === 0 && !done.writes.includes('POST 9971'), 'apply again: the edited pages are left alone');
const shown = await run(['preview', '--ticket', 'T1']);
const copies = Object.values(shown.store).filter((p) => p.title.raw.endsWith('(preview T1)'));
ok(shown.rc === 0 && shown.writes.every((w) => /^(POST new|DELETE 900[12])$/.test(w)) && copies.length === 4 && copies.every((p) => p.status === 'draft' && p.meta._seopress_titles_title === 't'), 'preview: two pages and four copies as drafts, no live page written');
const again = await run(['preview', '--ticket', 'T1'], { site: shown });
ok(again.rc === 0 && again.writes.length === 0, 'preview again with nothing changed: every draft is kept, with its id');
ok(typeof (await run(['preview', '--ticket', 'T1'], { status: 'publish' })).rc === 'string', 'preview: refuses when a page is already live');
ok((await run(['nonsense'])).rc === 2, 'an unknown command shows the usage');
fs.rmSync(dir, { recursive: true, force: true });

/* The Answer Engine writes: one owner page each, accepted by the console's own rules, no duplicate of any question the repo knows */
const w = bankWrites({});
ok(w.length === 5 && w.every((x) => x.tool === 'upsert_site_question' && !x.args.status && x.args.why && x.args.ownerPageId), 'every question is an upsert with why, an owner page and no status');
ok(w.every((x) => { const s = cleanSources(x.args.sources); return !s.errors.length && s.sources.length === x.args.sources.length; }), "every source passes the Answer Engine's own source rules");
ok(bankWrites({ [c.pages[slugs[0]].path]: 77 })[0].args.ownerPageId === 77, 'a remade draft gives its new id');
const bank = read('../data/faq-migration-source.json');
const known = [
  ...(bank.entries || bank.questions || bank).filter((e) => e.section !== 'key-facts').map((e) => e.question),
  ...['omni-questions', 'alternatives-questions', 'signage-questions', 'security-question'].flatMap((f) => read(`../data/${f}.json`).questions.map((q) => q.question)),
];
ok(known.length > 200, 'the known questions are readable');
QUESTIONS.forEach((q, i) => {
  const rest = [...known, ...QUESTIONS.filter((_, j) => j !== i).map((x) => x.question)];
  ok(!rest.some((o) => questionKey(o) === questionKey(q.question)), `not already asked: ${q.question}`);
  const near = rest.filter((o) => nearDuplicate(o, q.question).near);
  ok(!near.length, `not a near-duplicate: ${q.question} (${near.join(' / ')})`);
});

console.log(fails ? `signage-angle-pages: ${fails} of ${n} checks FAILED` : `signage-angle-pages: all ${n} checks passed`);
process.exit(fails ? 1 : 0);
