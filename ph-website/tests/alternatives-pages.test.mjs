// node ph-website/tests/alternatives-pages.test.mjs : the Elementor edits of tools/alternatives-pages.mjs (ticket HcHIMgZgTx5jDSk62EVT)
// on the live data of 22 Dec 2026 (fixtures/alternatives). No network.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { altContent, buildNewPage, editTop, editGuide, withStaticFaq, faqPreviewHtml, factCheckProblems, visibleText, EXISTING, NEW_PAGES, IDS, GUIDE_PAGE, TEMPLATE_PAGE, BUILD_RUN } from '../tools/alternatives-pages.mjs';

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const live = JSON.parse(fs.readFileSync(new URL('./fixtures/alternatives/live-2026-12-22.json', import.meta.url)));
const alt = altContent();
const flat = (els) => els.flatMap((e) => [e, ...flat(e.elements || [])]);
const plain = (s) => s.replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const uniqueIds = (d) => { const ids = flat(d).map((e) => e.id); return new Set(ids).size === ids.length; };

for (const [slug, id] of Object.entries(EXISTING)) {
  const before = live[id];
  const r = editTop(alt, slug, before, '23 December 2026');
  ok(r.problems.length === 0, `${slug}: ${r.problems}`);
  const page = alt.pages[slug];
  const els = r.data[0].elements;
  ok(els[0].settings.title === page.h1 && flat(r.data).filter((e) => (e.settings || {}).header_size === 'h1').length === 1, `${slug}: one H1, the new one`);
  ok(els[1].id === IDS.answer && els[2].widgetType === 'button' && els[4].id === IDS.table, `${slug}: the answer, the button, then the table`);
  const rows = els[4].settings.html.match(/<tr><th scope="row">.*?<\/tr>/g);
  ok(rows.length === page.rows.length, `${slug}: a row per option`);
  rows.forEach((row, i) => ok(page.rows[i].key === 'ph' || /Source: <a href="https:\/\//.test(row), `${slug}: ${page.rows[i].option} has a visible source link`));
  ok(r.data[1].elements[0].settings.editor.includes('Last updated 23 December 2026') && !JSON.stringify(r.data[0]).includes('Last updated'), `${slug}: Last updated once, after the main container`);
  const also = els.filter((e) => /class="ph-cmp-also"/.test((e.settings || {}).html || ''));
  ok(also.length === 1, `${slug}: one "Also compare" line`);
  for (const other of Object.keys(alt.pages)) ok(also[0].settings.html.includes(`href="/${other}/"`) === (other !== slug), `${slug}: links ${other}`);
  // Everything else on the page is untouched, in its order.
  const mine = new Set(Object.values(IDS));
  const kept = (e) => !mine.has(e.id) && e.settings.header_size !== 'h1' && !/class=\\"ph-cmp-(also|updated)/.test(JSON.stringify(e.settings));
  assert.deepEqual(els.filter(kept), before[0].elements.filter(kept), `${slug}: the head to head, FAQ and buttons are unchanged`);
  n++;
  ok(uniqueIds(r.data), `${slug}: element ids are unique`);
  assert.deepEqual(editTop(alt, slug, r.data, '').data, r.data, `${slug}: running it again changes nothing`);
  n++;
  ok(editTop(alt, slug, [{ ...before[0], elements: before[0].elements.slice(1) }], '').problems.length > 0, `${slug}: a page without its H1 is refused`);
  const prev = withStaticFaq(r.data, [{ question: 'Q?', answer: 'See [x](/y/).' }]);
  ok(!flat(prev).some((e) => e.widgetType === 'template') && JSON.stringify(prev).includes('<a href=\\"/y/\\">x</a>'), `${slug}: the preview shows the questions as text`);
}

for (const slug of NEW_PAGES) {
  const page = alt.pages[slug];
  const none = buildNewPage(live[TEMPLATE_PAGE], alt, slug, '23 December 2026');
  ok(none.problems.length === 0 && uniqueIds(none.data), `${slug}: builds, ids unique: ${none.problems}`);
  const text = plain(visibleText(none.data));
  ok([page.h1, page.answer, ...page.rows.map((r) => r.choose), ...page.sections.flatMap((s) => s.items.map((i) => i.text))].every((t) => text.includes(t)), `${slug}: the snippet's text, word for word`);
  ok(!/Questions/.test(JSON.stringify(none.data)) && !flat(none.data).some((e) => e.widgetType === 'template'), `${slug}: no Questions section before the bank has published any`);
  const loop = buildNewPage(live[TEMPLATE_PAGE], alt, slug, '23 December 2026', 'loop');
  ok(flat(loop.data).filter((e) => e.widgetType === 'template' && e.settings.template_id === '11614').length === 1, `${slug}: the FAQ section template once it has`);
  ok(buildNewPage([], alt, slug, 'x').problems.length > 0, `${slug}: refuses a template page it does not know`);
}
ok(new Set(NEW_PAGES.flatMap((s) => flat(buildNewPage(live[TEMPLATE_PAGE], alt, s, 'x').data).map((e) => e.id)).filter((i) => i !== 'b7d0e01')).size > 30, 'the new pages have their own element ids');
ok(buildNewPage(live[TEMPLATE_PAGE], alt, 'onq-vs-broadsign', 'x').data[0].elements[4].settings.html.includes('data-label="Personalisation Hub"'), 'onq-vs-broadsign: the three-way table comes straight after the answer');

const g = editGuide(alt, live[GUIDE_PAGE]);
ok(g.problems.length === 0 && g.data[0].elements.length === live[GUIDE_PAGE][0].elements.length + 1, 'guide: one line added');
ok(NEW_PAGES.every((s) => JSON.stringify(g.data).includes(`/${s}/`)) && !JSON.stringify(g.data).includes('2026'), 'guide: links both new pages, still no 2026');
assert.deepEqual(editGuide(alt, g.data).data, g.data, 'guide: running it again changes nothing');
ok(faqPreviewHtml([{ question: 'a <b>?', answer: "it's" }]).includes('a &lt;b&gt;?'), 'preview questions are escaped');

// Nothing about a vendor the build could not read goes live without a fact check from another run.
const pass = { model: 'claude-opus-5-6', runId: 'deploy-1', checks: alt.verify.map((v) => ({ ...v, result: 'pass' })) };
ok(factCheckProblems(alt.verify, pass).length === 0, 'fact check: a full pass opens the gate');
ok(factCheckProblems(alt.verify, null).length === 1, 'fact check: none, stop');
ok(factCheckProblems(alt.verify, { ...pass, runId: BUILD_RUN }).length === 1, 'fact check: not by the build itself');
ok(factCheckProblems(alt.verify, { ...pass, model: 'claude-sonnet-5' }).length === 1, 'fact check: Opus or above');
ok(factCheckProblems(alt.verify, { ...pass, checks: pass.checks.slice(1) }).length === 1, 'fact check: every vendor');
ok(factCheckProblems(alt.verify, { ...pass, checks: pass.checks.map((c, i) => (i ? c : { ...c, result: 'fail', note: 'x' })) })[0].includes('fail (x)'), 'fact check: a fail stops it');
ok(factCheckProblems(alt.verify, { ...pass, checks: pass.checks.map((c, i) => (i ? c : { ...c, statement: 'other' })) }).length === 1, 'fact check: of the exact text');
const criteo = (change) => factCheckProblems(alt.verify, { ...pass, checks: pass.checks.map((c) => (c.vendor === 'criteo' ? { ...c, ...change } : c)) });
const lines = alt.verify.find((v) => v.vendor === 'criteo').lines;
ok(lines.length === 2 && criteo({}).length === 0, 'fact check: Criteo\'s two "may suit better" lines are listed');
ok(criteo({ lines: lines.slice(1) }).length === 1 && criteo({ lines: undefined }).length === 1, 'fact check: a missing line is refused');
ok(criteo({ lines: [lines[0], lines[1] + ' x'] }).length === 1, 'fact check: a reworded line is refused');
for (const v of alt.verify.filter((x) => !x.vendor.startsWith('answer:'))) {
  const row = alt.pages['onq-vs-broadsign'].rows.concat(alt.pages['criteo-alternative'].rows).find((r) => r.key === v.vendor);
  const relayered = (layer) => factCheckProblems(alt.verify, { ...pass, checks: pass.checks.map((c) => (c.vendor === v.vendor ? { ...c, layer } : c)) });
  ok(v.layer && v.layer === row.layer, `fact check: ${v.name}'s layer is listed, as the table prints it`);
  ok(relayered(v.layer).length === 0 && relayered('Another layer').length === 1 && relayered(undefined).length === 1, `fact check: a changed or missing layer is refused for ${v.name}`);
}
ok(criteo({ result: 'fail' }).length === 1 && criteo({ result: '' }).length === 1, 'fact check: a failed or unfilled check is refused');
for (const slug of Object.keys(alt.pages)) {
  const v = alt.verify.find((x) => x.vendor === 'answer:' + slug);
  ok(v && v.statement === alt.pages[slug].answer && v.urls.length > 1, `fact check: the answer on /${slug}/ is listed, with its sources`);
  ok(factCheckProblems(alt.verify, { ...pass, checks: pass.checks.filter((c) => c !== pass.checks.find((x) => x.vendor === v.vendor)) }).length === 1, `fact check: refused without the answer on /${slug}/`);
}
ok(factCheckProblems(alt.verify, { ...pass, runId: BUILD_RUN + '-175fcd21ff26d3e3' }).length === 1, 'fact check: not by a rebuild either');
for (const [slug, id] of Object.entries(EXISTING)) {
  const t = JSON.stringify(editTop(alt, slug, live[id], 'x').data);
  for (const u of ['https://www.onqdigitalgroup.com.au/services/retail-media-cms', 'https://broadsign.com/security-statement/', 'https://engagis.com/products-services/content-services/content-creation/']) ok(t.includes(`href=\\"${u}\\"`), `${slug}: shows the link ${u}`);
}
ok(factCheckProblems(alt.verify, { ...pass, checks: pass.checks.map((c, i) => (i ? c : { ...c, urls: [] })) }).length > 0, 'fact check: every source read');
console.log(`alternatives-pages: all ${n} checks passed`);
