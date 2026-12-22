// node ph-website/tests/omni-platform-pages.test.mjs : the Elementor side of the omnichannel alternatives pages (ticket
// 3P41p97Ib8sk3PFBzyfH), pure functions on the live template page's data; no network.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, buildPage, editPersonalisation, bankWrites, questionsOf, HOWTO, QUESTIONS } from '../tools/omni-platform-pages.mjs';
import { SPEC } from '../tools/omnichannel-page.mjs';
import { visibleText } from '../tools/onq-comparison-pages.mjs';
import { questionKey, nearDuplicate, cleanSources } from '../../backlog-tracker/public/js/site-questions-core.js';

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error('FAIL: ' + m); } };
const template = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/guide/page-10927-elementor.json'), 'utf8'));
const { pages } = content();
const ids = new Set();
const walk = (els, fn) => (els || []).forEach((e) => { fn(e); walk(e.elements, fn); });

Object.values(pages).forEach((c, i) => {
  const live = buildPage(template, c, i, { updated: '24 December 2026', faq: { sectionId: 11614 } });
  const prev = buildPage(template, c, i, { updated: '24 December 2026', faq: { preview: true } });
  ok(!live.problems.length && !prev.problems.length, `${c.slug}: builds`);
  const els = live.data[0].elements;
  walk(live.data, (e) => { ok(!ids.has(e.id) && /^[0-9a-f]{7}$/.test(e.id), `${c.slug}: element id ${e.id} is its own`); ids.add(e.id); });
  ok(els.filter((e) => e.settings.header_size === 'h1').length === 1 && els[0].settings.title === c.h1, `${c.slug}: one H1, first`);
  ok(els[1].settings.editor.replace(/&apos;/g, "'") === `<p>${c.answer}</p>`, `${c.slug}: the direct answer straight after the H1`);
  ok(els[3].settings.title === c.tables[0].h2, `${c.slug}: the first table follows the answer, nothing in between but Last updated`);
  const html = els.filter((e) => e.widgetType === 'html').map((e) => e.settings.html).join('');
  const rows = c.tables.flatMap((t) => t.rows);
  ok(html.split('<tr><th scope="row">').length - 1 === rows.length, `${c.slug}: one table row per vendor`);
  ok(rows.every((r) => Object.values(r.src).every((u) => html.includes(`<a href="${u}" target="_blank" rel="noopener">`))), `${c.slug}: every row links its sources`);
  ok(html.split('<td data-label=').length - 1 === rows.length * 4, `${c.slug}: every cell has a data-label (stacks on a phone)`);
  ok(html.split('<style>').length === 2 && html.includes('.ph-faq-section:not(:has(details)){display:none}'), `${c.slug}: one style block; no empty Questions heading`);
  ok(els.filter((e) => e.widgetType === 'template' && e.settings.template_id === '11614').length === 1 && !JSON.stringify(live.data).includes('<details'), `${c.slug}: the live page takes its questions from the bank only`);
  const shown = visibleText(prev.data);
  ok(questionsOf(c.path).length >= 2 && questionsOf(c.path).every((q) => shown.includes(q.question)), `${c.slug}: the preview shows its proposed questions`);
  ok(els.filter((e) => e.widgetType === 'button').length === 2, `${c.slug}: Try Free with AWS twice`);
  ok(c.links.every(([l, u]) => html.includes(`href="${u}"`) && html.includes(l)), `${c.slug}: its links to the other pages`);
});
ok(buildPage([], pages['emarsys-alternatives'], 0, { updated: 'x', faq: { preview: true } }).problems.length > 0, 'a changed template page stops the build');
ok(buildPage(template, pages['emarsys-alternatives'], 0, { updated: 'x', faq: { sectionId: 0 } }).problems.length === 1, 'no FAQ template: stops');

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
