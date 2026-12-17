// node ph-website/tests/faq-migration.test.mjs : every page's FAQ to the question bank and the loop (16 Dec 2026, ticket
// he4yefXIPcFldnVaUng7), tools/faq-migration.mjs. The plan on the 340 questions the site printed on 16 Dec 2026
// (data/faq-migration-source.json): no exact duplicates, every near-duplicate a recorded variant or resolved, the omnichannel owners,
// every pre-move question in the migration log (data/faq-migration-log.md equal to what the tool writes), the copy rules, the bank
// writes; the normalised question equal to faq-entries.php's faq_question_key() on every source question; the four Elementor edits on
// the live data of 16 Dec 2026 (fixtures/faq-migration/shapes.json) and the preview's static rendering; the live check's rules.
// Pure functions; php reads the snippet; no network.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  PAGES, SCHEDULED, DECISIONS, RESOLVED, IDS, idsFor, LIST_TITLE, plan, checkPlan, source, bankWrites, logMarkdown, LOG_FILE, questionKey, nearDuplicate,
  helpCentreLinks, pageEdit, previewData, staticLoopHtml, listData, checkMovedPage, checkTwin, pageOf,
} from "../tools/faq-migration.mjs";
import { QUERY_ID, entryHtml } from "../tools/faq-entries.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const shapes = JSON.parse(fs.readFileSync(path.join(here, "fixtures", "faq-migration", "shapes.json"), "utf8"));
let fails = 0, count = 0;
const ok = (c, m) => { count++; if (!c) { fails++; console.error("FAIL: " + m); } };
const all = (data) => { const out = []; const w = (els) => (els || []).forEach((e) => (out.push(e), w(e.elements))); w(data); return out; };

const src = source();
const p = plan(src);

// --- the source and the plan
ok(src.filter((e) => !e.added).length === 340, `340 questions in the bank's import (${src.length})`);
ok(new Set(src.filter((e) => !e.added).map((e) => e.ownerPath)).size === 23, "23 pages in the bank's import");
// Review kick-back (16 Dec 2026): the Fusion Signage and Engagis comparison pages went live after the import, and the 2027 guide is scheduled.
ok(src.filter((e) => e.added).length === 18 && ["/fusion-signage-alternative/", "/engagis-alternative/", "/best-retail-media-platforms/"].every((x) => src.filter((e) => e.added && e.ownerPath === x).length === 6), "18 added questions: six each on Fusion Signage, Engagis and the guide");
const probs = checkPlan(p, src);
ok(probs.length === 0, "the plan passes its own checks: " + probs.join("; "));
ok(p.log.length === src.length && new Set(p.log.map((l) => l.id)).size === src.length, "every pre-move question is in the log once");
const keys = p.entries.map((e) => questionKey(e.question));
ok(new Set(keys).size === keys.length, "zero exact duplicates after the move");
// The duplicate report before: 13 groups of the same question; after: none, and the near pairs left are variants or resolved.
const before = new Map();
for (const e of src) before.set(questionKey(e.question), (before.get(questionKey(e.question)) || 0) + 1);
ok([...before.values()].filter((n) => n > 1).length === 16, "16 same-question groups before the move (13 in the import, 3 more with the Fusion Signage and Engagis pages)");
let nearLeft = 0;
for (let i = 0; i < p.entries.length; i++) for (let j = i + 1; j < p.entries.length; j++) {
  const a = p.entries[i], b = p.entries[j];
  if (!nearDuplicate(a.question, b.question).near) continue;
  const rec = a.parentId === b.id || b.parentId === a.id || (a.parentId && a.parentId === b.parentId) || RESOLVED.some(([x, y]) => [x, y].sort().join() === [a.id, b.id].sort().join());
  if (!rec) nearLeft++;
}
ok(nearLeft === 0, "every near-duplicate is a recorded variant or resolved");
// Key facts are not FAQs: all retired, and no FAQ question left from them.
ok(p.retired.filter((r) => r.reason === "key-facts").length === src.filter((e) => e.section === "key-facts").length, "every Key facts question retired");
ok(!p.entries.some((e) => /^(home|personalisation|ai-agents)-/.test(e.id) && src.find((s) => s.id === e.id).section === "key-facts"), "no Key facts heading becomes an FAQ entry");
// Omnichannel owners: /personalisation/ owns the general omnichannel and in-store questions, /ai-agents/ its AI questions, home its overview.
const owner = (id) => p.entries.find((e) => e.id === id);
for (const id of ["personalisation-01", "personalisation-02", "personalisation-04", "personalisation-05", "personalisation-06"]) ok(owner(id) && owner(id).ownerPath === "/personalisation/" && !owner(id).parentId, `${id} owned by /personalisation/`);
ok(p.entries.filter((e) => e.ownerPath === "/ai-agents/").length === 5 && p.entries.filter((e) => e.ownerPath === "/ai-agents/").every((e) => !e.parentId), "/ai-agents/ keeps its five AI questions as owner");
ok(p.entries.filter((e) => e.ownerPath === "/").map((e) => e.id).join() === "home-01,home-02,home-03,home-04,home-05", "home keeps its five overview questions");
ok(!p.entries.some((e) => e.ownerPath !== "/personalisation/" && /omnichannel personali[sz]ation/i.test(e.question)), "no other page asks an omnichannel personalisation question");
for (const id of ["industries-grocery-01", "industries-telco-02", "industries-fashion-02", "industries-banking-02"]) ok(owner(id).parentId === "personalisation-06" && /\]\(\/personalisation\/\)/.test(owner(id).answer), `${id} is a variant linking to /personalisation/`);
ok(owner("personalisation-07").question !== "What data does it use?", "personalisation-07 names its subject");
// Variants: their own page, a link to the parent's owner page, not the parent's question.
for (const e of p.entries.filter((x) => x.parentId)) {
  const par = owner(e.parentId);
  ok(par && par.ownerPath !== e.ownerPath && e.answer.includes(`](${par.ownerPath})`) && questionKey(par.question) !== questionKey(e.question), `variant ${e.id} rules`);
}
// Merged: identical answers only.
for (const r of p.retired.filter((x) => x.reason === "merged")) ok(src.find((e) => e.id === r.id).answer === src.find((e) => e.id === r.into).answer, `${r.id} merged into an identical answer`);
// No text lost: every kept answer still holds its source text (links added, never removed).
for (const e of p.entries) {
  const s = src.find((x) => x.id === e.id);
  const strip = (t) => t.replace(/\[([^\[\]]+)\]\(([^()\s]+)\)/g, "$1 ($2)").replace(/\s+/g, " ");
  ok(strip(e.answer).startsWith(strip(s.answer).slice(0, Math.min(80, s.answer.length))), `${e.id} keeps its answer`);
}
// Orders 1..n per page; each moving page has questions; /industries/ (Key facts only) does not move.
for (const pg of PAGES) {
  const list = p.entries.filter((e) => e.ownerPageId === pg.pageId);
  ok(list.length > 0 && list.every((e, i) => e.order === i + 1), `${pg.path}: orders 1..${list.length}`);
}
ok(PAGES.length === 24 && !pageOf(9502), "24 moving pages, not the /industries/ hub");
ok(pageOf(11234) && pageOf(11246) && pageOf(11234).shape === "cmp" && pageOf(11246).shape === "cmp", "the Fusion Signage and Engagis comparison pages move");
ok(SCHEDULED.length === 1 && SCHEDULED[0].pageId === 11270 && !pageOf(11270), "the 2027 guide is scheduled, not moving yet");
// The comparison clashes: onQ owns the shared questions; the same answer elsewhere is merged; a different answer is that page's own question.
for (const id of ["fusion-signage-alternative-05", "engagis-alternative-05"]) ok(p.retired.some((r) => r.id === id && r.into === "onq-digital-alternative-05"), `${id} merged into onq-digital-alternative-05`);
for (const id of ["fusion-signage-alternative-04", "fusion-signage-alternative-06", "engagis-alternative-01", "engagis-alternative-04", "engagis-alternative-06"]) ok(owner(id) && !owner(id).parentId && owner(id).question !== src.find((e) => e.id === id).question, `${id} reworded as its page's own question`);
ok(!p.entries.some((e) => /^(fusion-signage|engagis|onq-digital|broadsign)-alternative/.test(e.id) && e.parentId), "no comparison page question is a variant of another page (no link to another competitor)");
// Scheduled entries: reserved as proposed; the bank creates added entries and never retires one it never held.
ok(p.entries.filter((e) => e.scheduled).length === 6 && p.entries.filter((e) => e.scheduled).every((e) => e.status === "proposed" && e.ownerPageId === 11270), "the guide's six questions reserved as proposed");
ok(owner("best-retail-media-platforms-04").parentId === "onq-digital-alternative-03", "the guide's screens question is a variant of onQ's");
// Copy rules.
ok(!p.entries.some((e) => /personaliz/i.test(e.question + e.answer)), "personalisation with an s");
ok(!p.entries.some((e) => /criteo/i.test(e.question + e.answer)), "Criteo never named");
ok(!p.entries.some((e) => /broadsign/i.test(e.question + e.answer) && !["/broadsign-alternative/", "/best-retail-media-platforms/"].includes(e.ownerPath)), "Broadsign only on its comparison page (and the guide)");
for (const [re, own] of [[/\bonq\b|onq-digital/i, "/onq-digital-alternative/"], [/fusion[ -]signage/i, "/fusion-signage-alternative/"], [/engagis|impress plus/i, "/engagis-alternative/"]]) ok(!p.entries.some((e) => re.test(e.question + e.answer) && ![own, "/best-retail-media-platforms/"].includes(e.ownerPath)), `${own}: its competitor named on no other page`);
// Help Centre references become links.
ok(helpCentreLinks("A. Help Centre: One (https://personalisationhub.com/a/); Two (https://personalisationhub.com/b/).") === "A. Help Centre: [One](https://personalisationhub.com/a/); [Two](https://personalisationhub.com/b/).", "Help Centre references as markdown links");
ok(helpCentreLinks("No links here.") === "No links here.", "an answer without Help Centre is unchanged");
// The log file is the tool's output.
ok(fs.readFileSync(LOG_FILE, "utf8") === logMarkdown(p), "data/faq-migration-log.md equals `faq-migration.mjs log`");
ok(/\| onq-digital-alternative-04 \| \/onq-digital-alternative\/ \| Why does self-hosting matter for retail media\? \| merged: merged into broadsign-alternative-04/.test(logMarkdown(p)), "the log names where a merged question went");
// Bank writes: retirements first, then parents before variants, then every page synced.
const w = bankWrites(p);
const pos = new Map(w.filter((x) => x.args.id || x.create).map((x) => [x.args.id || x.create, w.indexOf(x)]));
ok(p.entries.filter((e) => e.parentId).every((e) => pos.get(e.parentId) < pos.get(e.id)), "parents written before their variants");
const heldRetired = p.retired.filter((r) => !src.find((e) => e.id === r.id).added);
ok(w.filter((x) => x.tool === "retire_site_question").length === heldRetired.length && heldRetired.length === p.retired.length - 2 && w.slice(0, heldRetired.length).every((x) => x.tool === "retire_site_question"), "one retirement per retired question the bank holds, all first");
ok(w.filter((x) => x.tool === "set_site_question_page_sync").length === 24 && w.slice(-24).every((x) => x.args.synced === true), "every moving page marked synced last");
ok(!w.some((x) => x.tool === "set_site_question_page_sync" && x.args.pageId === 11270), "the scheduled guide is not marked synced");
ok(!w.some((x) => x.tool === "retire_site_question" && src.find((e) => e.id === x.args.id).added), "no retirement of a question the bank never held");
const created = w.filter((x) => x.create);
ok(created.length === 16 && created.every((x) => !x.args.id && x.args.source.kind === "existing-page" && !x.args.status), "16 added questions created with no id (10 comparison, 6 guide), as proposed");
ok(created.filter((x) => !x.create.startsWith("best-")).every((x) => w.filter((y) => y.idOf === x.create).map((y) => y.args.status).join() === "approved,published"), "each live added question then approved and published");
ok(!w.some((x) => x.idOf && x.idOf.startsWith("best-")), "the guide's questions stay proposed");

// --- the normalised question equals faq-entries.php's (the console's copy is kept equal to it)
const php = execFileSync("php", ["-r", `define('ABSPATH', '/'); define('PH_FAQ_TEST', 1); require '${path.join(here, "..", "snippets", "ph-industry-enhancements", "faq-entries.php")}'; $q = json_decode(stream_get_contents(STDIN), true); echo json_encode(array_map('AngieSnippets\\\\PhIndustryEnhancements_10063\\\\faq_question_key', $q));`], { input: JSON.stringify(src.map((e) => e.question).concat(p.entries.map((e) => e.question))), encoding: "utf8" });
const phpKeys = JSON.parse(php);
const jsKeys = src.map((e) => e.question).concat(p.entries.map((e) => e.question)).map(questionKey);
ok(phpKeys.length === jsKeys.length && phpKeys.every((k, i) => k === jsKeys[i]), "questionKey() equals faq_question_key() on every question");

// --- Elementor edits
const T = { section: 111, list: 222 };
const cmp = pageEdit(pageOf(11200), shapes["11200"], T);
ok(cmp.problems.length === 0 && cmp.changes.length === 1, "onQ page: one change, no problems");
ok(!all(cmp.data).some((e) => e.id === "0c0a00c" || e.id === "0c0a00d"), "onQ: heading and HTML FAQ gone");
ok(all(cmp.data).filter((e) => e.widgetType === "template" && e.settings.template_id === "111").length === 1, "onQ: the section template embedded once");
ok(all(cmp.data).length === all(shapes["11200"]).length - 1, "onQ: nothing else touched");
ok(pageEdit(pageOf(11200), cmp.data, T).changes.length === 0, "onQ: a second apply changes nothing");
for (const [id, h, f, name] of [[11234, "0f5a00c", "0f5a00d", "Fusion Signage"], [11246, "0e9a00c", "0e9a00d", "Engagis"]]) {
  const r = pageEdit(pageOf(id), shapes[id], T);
  ok(r.problems.length === 0 && r.changes.length === 1, `${name} page: one change, no problems`);
  ok(!all(r.data).some((e) => e.id === h || e.id === f) && all(r.data).filter((e) => e.widgetType === "template" && e.settings.template_id === "111").length === 1, `${name}: heading and HTML FAQ replaced by the section template`);
  ok(all(r.data).length === all(shapes[id]).length - 1 && pageEdit(pageOf(id), r.data, T).changes.length === 0, `${name}: nothing else touched, a second apply changes nothing`);
}
const mount = pageEdit(pageOf(10034), shapes["10034"], T);
const m = all(mount.data).find((e) => e.id === "6d21436");
ok(mount.problems.length === 0 && m.settings._cssid.value === "ph-faq" && m.elements.length === 1 && m.elements[0].settings.template_id === "222", "banking: the ph-ind-faq container holds the list template, its CSS ID no longer ph-ind-faq");
ok(!JSON.stringify(mount.data).includes('"ph-ind-faq"'), "banking: nothing left for industry-answers.php to fill");
ok(m.elements[0].id === idsFor(10034).embed && m.elements[0].settings._element_cache === "no", "banking: the embed has the page's own id and no element cache");
ok(pageEdit(pageOf(10034), mount.data, T).changes.length === 0, "banking: a second apply finds its own embed and changes nothing");
ok(all(mount.data).some((e) => e.id === "56288846"), "banking: the page's own FAQ heading kept");
const rmn = pageEdit(pageOf(10785), shapes["10785"], T);
const r0 = rmn.data[0];
ok(rmn.problems.length === 0 && r0.elements[0].widgetType === "heading" && r0.elements[0].settings.title === "Running your own RMN" && r0.elements[1].settings.template_id === "222", "RMN: the code's heading as an h2, then the list");
const hb = pageEdit(pageOf(11056), shapes["11056"], T);
ok(hb.problems.length === 0 && hb.data[0].elements.length === 2 && hb.data[0].elements[0].id === "bde2822" && hb.data[0].elements[1].settings.template_id === "222", "connected: heading kept, ten hand-built questions replaced by the list");
const ap = pageEdit(pageOf(3566), shapes["3566"], T);
const last = ap.data[ap.data.length - 1];
ok(ap.problems.length === 0 && last.id === idsFor(3566).wrap && last.settings._element_id === "questions" && last.elements[0].settings.title === "Omnichannel personalisation questions" && last.elements[1].settings.template_id === "222", "personalisation: the FAQ heading and the list appended at the end");
ok(pageEdit(pageOf(10034), [], T).problems.length === 1, "a page without its mount is a problem, not a guess");
// The list template: the section's Loop Grid with no heading, no pagination.
const list = listData(9);
const grid = all(list).find((e) => e.widgetType === "loop-grid");
ok(list[0].settings.css_classes.includes("ph-faq-loop") && !all(list).some((e) => e.widgetType === "heading"), `${LIST_TITLE}: no heading of its own`);
ok(grid && grid.settings.post_query_query_id === QUERY_ID || JSON.stringify(grid).includes(QUERY_ID), `${LIST_TITLE}: Query ID ${QUERY_ID}`);
ok(!/load_more|pagination_type":"(numbers|prev_next)/.test(JSON.stringify(grid)), `${LIST_TITLE}: no pagination or load more`);
// Preview: the static rendering in place of the embed.
const entries = p.entries.filter((e) => e.ownerPageId === 10034);
const pv = previewData(pageOf(10034), shapes["10034"], entries);
const pvHtml = all(pv.data).find((e) => e.id === IDS.preview);
ok(pv.problems.length === 0 && pvHtml && pvHtml.widgetType === "html" && (pvHtml.settings.html.match(/class="ph-faq-entry"/g) || []).length === entries.length, "preview: one details.ph-faq-entry per planned entry");
ok(staticLoopHtml([{ question: "Q?", answer: "A [l](/x/)." }]).includes('<a href="/x/">l</a>'), "preview: answer links rendered");

// --- the live check's rules on a synthetic moved page
const two = [{ question: "First?", answer: "One." }, { question: "Second?", answer: "Two [x](/y/)." }];
const ld = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: two.map((e) => ({ "@type": "Question", name: e.question, acceptedAnswer: { "@type": "Answer", text: e.answer } })) };
const good = `<html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body><div class="ph-faq-loop">${entryHtml("First?", "<p>One.</p>", 1)}${entryHtml("Second?", '<p>Two <a href="/y/">x</a>.</p>', 2)}</div></body></html>`;
ok(checkMovedPage(good, two).length === 0, "a moved page with the loop and one FAQPage passes: " + checkMovedPage(good, two).join("; "));
// 17 Dec 2026 01:17, the seventh refused deploy: every item printed the loop's last entry (from the second render).
const sameTwice = good.replace(entryHtml("First?", "<p>One.</p>", 1), entryHtml("Second?", '<p>Two <a href="/y/">x</a>.</p>', 2));
ok(checkMovedPage(sameTwice, two).some((x) => /more than once/.test(x)), "the same entry printed twice fails: " + checkMovedPage(sameTwice, two).join("; "));
// 17 Dec 2026, the fifth refused deploy: a question that is also a heading above the FAQ (/run-your-own-rmn/).
const bodyFirst = good.replace("<body>", "<body><h2>Second?</h2><p>The page's own section.</p>");
ok(checkMovedPage(bodyFirst, two).length === 0, "a question also used as a heading above the loop is not 'out of order': " + checkMovedPage(bodyFirst, two).join("; "));
const swapped = good.replace(entryHtml("First?", "<p>One.</p>", 1) + entryHtml("Second?", '<p>Two <a href="/y/">x</a>.</p>', 2), entryHtml("Second?", '<p>Two <a href="/y/">x</a>.</p>', 1) + entryHtml("First?", "<p>One.</p>", 2));
ok(checkMovedPage(swapped, two).some((x) => /out of order: First\?|out of order: Second\?/.test(x)), "the loop's own order is still checked");
ok(checkMovedPage(good.replace(entryHtml("Second?", '<p>Two <a href="/y/">x</a>.</p>', 2), "") + "<h3>Second?</h3>", two).some((x) => /not in the FAQ loop: Second/.test(x)), "a question only outside the loop is missing from the loop");
ok(checkMovedPage(good.replace("</head>", `<script type="application/ld+json">${JSON.stringify(ld)}</script></head>`), two).some((x) => /2 FAQPage/.test(x)), "two FAQPage blocks fail");
ok(checkMovedPage(good + '<section class="ph-ind-faq"></section>', two).some((x) => /old FAQ/.test(x)), "an old FAQ block left fails");
ok(checkMovedPage(good + '<div class="e-load-more-anchor"></div>', two).some((x) => /client-side/.test(x)), "load more fails");
// 17 Dec 2026, the fourth refused deploy: /run-your-own-rmn/ printed /ai-agents/'s questions. Every page's edit uses its own ids.
{
  const ids = new Set();
  for (const pg of PAGES) { const x = idsFor(pg.pageId); for (const v of Object.values(x)) { ok(!ids.has(v), "idsFor: unique across pages: " + v); ids.add(v); } }
  ok(idsFor(10785).embed !== idsFor(6254).embed && idsFor(10785).embed !== IDS.embed, "idsFor: the RMN page and /ai-agents/ do not share an embed id");
}
// 17 Dec 2026, the third refused deploy: two false positives on the home page.
ok(checkMovedPage(good + '<div class="elementor-image-carousel-wrapper elementor-pagination-position-outside"></div>', two).length === 0, "a carousel's elementor-pagination-position-outside is not the loop's pagination: " + checkMovedPage(good + '<div class="elementor-pagination-position-outside"></div>', two).join("; "));
ok(checkMovedPage(good + '<nav class="elementor-pagination" aria-label="Pagination"></nav>', two).some((x) => /elementor-pagination/.test(x)), "the loop's own pagination still fails");
ok(checkMovedPage(good + '<div data-pagination="1"></div>', two).some((x) => /data-pagination/.test(x)), "a data-pagination attribute still fails");
ok(checkMovedPage(good + '<div class="e-con e-child ph-faq-item"></div>', two).length === 0, "the Loop Item container's own ph-faq-item class is not an old block");
ok(checkMovedPage(good + '<section class="ph-faq" id="questions"><div class="ph-faq-item"><h3 class="ph-faq-q">Q?</h3></div></section>', two).some((x) => /old FAQ/.test(x)), "the PH Agent Endpoint's old block (h3.ph-faq-q) still fails");
ok(checkMovedPage(good + '<div class="phf-faq x"></div>', two).some((x) => /old FAQ/.test(x)), "phf-faq still fails");
ok(checkTwin("### First?\n\nOne.\n\n### Second?\n\nTwo.\n", two).length === 0 && checkTwin("### First?\n\n### First?\n", two).length === 2, "the twin carries each question exactly once");

console.log(fails ? `faq-migration.test.mjs: ${fails} of ${count} checks FAILED` : `faq-migration.test.mjs: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
