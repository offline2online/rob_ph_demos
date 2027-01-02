// node ph-website/tests/security-pages.test.mjs : the Elementor edits of tools/security-pages.mjs (ticket CxXjJCQ1xd1Wp6LxGYyW), on the live data
// of 22 Dec 2026 (fixtures/alternatives) with the alternatives pages' edit applied first. No network.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { EXISTING, GUIDE_PAGE, TEMPLATE_PAGE, buildNewPage, editTop, visibleText } from '../tools/alternatives-pages.mjs';
import { GUIDE, NEW, OMNI, PAGES, TICKET, edit, factCheckList, headToHead, stopsApply, texts } from '../tools/security-pages.mjs';
import { buildPage } from '../tools/omni-platform-pages.mjs';

let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const live = JSON.parse(fs.readFileSync(new URL('./fixtures/alternatives/live-2026-12-22.json', import.meta.url)));
const t = texts();
const template = live[TEMPLATE_PAGE];
const CLAIM = 'If you want signage that runs behind your own firewalls, inside your own security perimeter, to minimise your exposure to cyber attacks, Personalisation Hub is the right choice. If you are happy with shared infrastructure, a vendor-hosted platform may suit you.';
const date = '24 December 2026';
ok(Object.keys(PAGES).length === 12, 'twelve pages; /digital-signage/ has its own tool');

for (const slug of Object.keys(EXISTING)) {
  const before = editTop(t.alt, slug, live[EXISTING[slug]], '23 December 2026').data;
  const r = edit(t, slug, before, template, date);
  ok(!r.problems.length, `${slug}: ${r.problems}`);
  const text = visibleText(r.data);
  const c = t.cmp[slug].content;
  ok(text.includes(CLAIM) && text.includes('Last updated ' + date), `${slug}: the claim and the date`);
  const tableOf = (d) => d[0].elements.find((e) => /<table class="ph-cmp-t">/.test((e.settings || {}).html || '')).settings.html;
  const rows = (d) => tableOf(d).match(/<tr><th scope="row">.*?<\/tr>/g);
  const now = rows(r.data);
  const added = { 'broadsign-alternative': ['Built for'], 'onq-digital-alternative': ['Published customer projects'] }[slug] || []; // ticket 9z2TCoDkAvHJ7785fnRx
  const isAdded = (x) => added.some((a) => x.startsWith(`<tr><th scope="row">${a}</th>`));
  ok(now.length === rows(before).length + added.length && now.filter(isAdded).every((x) => /Source: <a href="https:.*, 2 January 2027<\/span>/.test(x)) && now[0].startsWith('<tr><th scope="row">Security and hosting</th>') && /Source: <a href="https:\/\//.test(now[0]), `${slug}: Security and hosting is the first row, with visible sources, and no row is added but the dated category row`);
  const kept = rows(before).filter((x) => !/<th scope="row">(Shopper data and hosting|Hosting)</.test(x));
  const others = now.slice(1).filter((x) => !isAdded(x));
  ok(kept.length === others.length && kept.every((x, i) => x === others[i]), `${slug}: every other row is the live page's, word for word and in its order`);
  ok(tableOf(r.data).startsWith(tableOf(before).split('</style>')[0]), `${slug}: the table keeps its style`);
  ok((now[0].match(/data-label=/g) || []).length === 2, `${slug}: the new row stacks into a card on a phone`);
  const lists = headToHead(t.cmp[slug]).lists;
  ok(Object.values(lists).every((l) => JSON.stringify(r.data).includes(JSON.stringify(l).slice(1, -1))) && lists[c.ph_suits_h2].startsWith('<ul><li>You want signage that runs behind your own firewalls'), `${slug}: both lists, the security point first`);
  const head = r.data[0].elements[r.data[0].elements.findIndex((e) => e.id === 'a17e005') + 1].settings.editor;
  const was = before[0].elements[before[0].elements.findIndex((e) => e.id === 'a17e005') + 1].settings.editor;
  if (c.category) {
    ok(head.replace(/&apos;/g, "'").replace(/&quot;/g, '"').includes(c.opening.join(' ') + ' ' + c.category.text + '</p><span class="ph-alt-src">Source: <a') && head.endsWith(', 2 January 2027</span>'), `${slug}: the category sentence after the opening, sourced and dated`);
    ok((head.match(/^<p>(<!--.*?-->)?/) || [])[0] === (was.match(/^<p>(<!--.*?-->)?/) || [])[0], `${slug}: the paragraph's source comment is kept`);
    const broken = JSON.parse(JSON.stringify(before));
    broken[0].elements.find((e) => e.settings.editor === was).settings.editor = '<p>Something else.</p>';
    ok(edit(t, slug, broken, template, '').problems.length === 1, `${slug}: a page without that opening is refused`);
  } else ok(head === was, `${slug}: its opening is unchanged`);
  assert.deepEqual(edit(t, slug, r.data, template, '').data, r.data, `${slug}: running it again changes nothing`);
  assert.deepEqual(r.data[0].elements.map((e) => e.id), before[0].elements.map((e) => e.id), `${slug}: no element added, removed or moved`);
  n += 2;
  ok(edit(t, slug, [{ ...before[0], elements: before[0].elements.filter((e) => e.settings.title !== c.suits_h2) }, before[1]], template, '').problems.length > 0, `${slug}: a page without the vendor's list is refused`);
}
for (const slug of Object.keys(NEW)) {
  const old = buildNewPage(template, t.alt, slug, '23 December 2026', 'loop').data;
  const r = edit(t, slug, old, template, '');
  assert.deepEqual(r.data, old, `${slug}: built as its own tool builds it, with its date and FAQ section kept`);
  n++;
  ok(visibleText(r.data).includes(CLAIM) && edit(t, slug, old, template, date).data[1].elements[0].settings.editor.includes(date), `${slug}: the claim, and a new date when given`);
}
Object.keys(OMNI).forEach((slug, i) => {
  const c = JSON.parse(JSON.stringify(t.omni[slug]));
  for (const tb of c.tables) for (const row of tb.rows) row.covers = row.covers.replace(' ' + CLAIM, '');
  const before = buildPage(template, c, i, { updated: '23 December 2026', faq: { sectionId: 11614 } }).data;
  ok(!visibleText(before).includes('firewalls'), `${slug}: the page before`);
  const r = edit(t, slug, before, template, date);
  assert.deepEqual(r.data, buildPage(template, t.omni[slug], i, { updated: date, faq: { sectionId: 11614 } }).data, `${slug}: only the table and the date change`);
  n++;
  ok(visibleText(r.data).split(CLAIM).length === 2, `${slug}: the claim once, on the Personalisation Hub row`);
  ok(edit(t, slug, [{ ...before[0], elements: [] }], template, '').problems.length === 1, `${slug}: a page without its table is refused`);
});
const g = edit(t, GUIDE, live[GUIDE_PAGE], template, date);
ok(!g.problems.length && visibleText(g.data).includes(CLAIM) && visibleText(g.data).includes('Yes: your own AWS account, inside your own security perimeter'), 'guide: the claim in the Personalisation Hub section, and its table cell');
ok(!JSON.stringify(g.data).includes('2026') && visibleText(g.data).includes('Last updated 1 January 2027'), 'guide: no 2026, and its date is kept');
ok(g.data[0].elements.filter((e, i) => JSON.stringify(e) !== JSON.stringify(live[GUIDE_PAGE][0].elements[i])).length <= 4, 'guide: two widgets change, beside the "Also compare" line of the ticket before');

// Nothing goes live without a fact check from another run.
const list = factCheckList(t);
const pass = { model: 'claude-opus-5-6', runId: 'deploy-1', checks: list.map((v) => ({ ...v, result: 'pass' })) };
ok(['security:broadsign-alternative', 'security:onq-digital-alternative', 'security:fusion-signage-alternative', 'security:engagis-alternative', 'security:risk', 'security:risk-2', 'answer:broadsign-alternative'].every((v) => list.some((x) => x.vendor === v && x.urls.length)), 'fact check: every security statement about another vendor, the two incidents and the opening answers');
ok(!list.some((x) => x.vendor === 'security:digital-signage'), 'fact check: /digital-signage/ says nothing about a vendor (ticket q7L6Cy5Gm5tngSw6Ri1B)');
ok(new Set(list.map((v) => v.vendor)).size === list.length, 'fact check: every entry has its own key');
ok(['category:broadsign-alternative', 'category:onq-digital-alternative', 'row:broadsign-alternative:Built for', 'row:onq-digital-alternative:Published customer projects', 'suits:broadsign-alternative:1', 'suits:onq-digital-alternative:1', 'three-way:broadsign-alternative:Published customer projects', 'three-way:onq-digital-alternative:Built for'].every((v) => list.some((x) => x.vendor === v && x.urls.length)), 'fact check: every category statement is on the list, with its sources');
ok(stopsApply(list, pass).length === 0 && stopsApply(list, null).length === 1, 'fact check: a full pass opens the gate, none stops it');
ok(stopsApply(list, { ...pass, runId: `build-${TICKET}-1` }).length === 1, 'fact check: not by the build itself');
ok(stopsApply(list, { ...pass, checks: pass.checks.map((c) => (c.vendor === 'security:risk' ? { ...c, result: 'fail', note: 'x' } : c)) }).length === 1, 'fact check: a fail stops it');
console.log(`security-pages: all ${n} checks passed`);
