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
  PAGES, DECISIONS, RESOLVED, IDS, LIST_TITLE, plan, checkPlan, source, bankWrites, logMarkdown, LOG_FILE, questionKey, nearDuplicate,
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
ok(src.length === 340, `340 source questions (${src.length})`);
ok(new Set(src.map((e) => e.ownerPath)).size === 23, "23 source pages");
const probs = checkPlan(p, src);
ok(probs.length === 0, "the plan passes its own checks: " + probs.join("; "));
ok(p.log.length === src.length && new Set(p.log.map((l) => l.id)).size === src.length, "every pre-move question is in the log once");
const keys = p.entries.map((e) => questionKey(e.question));
ok(new Set(keys).size === keys.length, "zero exact duplicates after the move");
// The duplicate report before: 13 groups of the same question; after: none, and the near pairs left are variants or resolved.
const before = new Map();
for (const e of src) before.set(questionKey(e.question), (before.get(questionKey(e.question)) || 0) + 1);
ok([...before.values()].filter((n) => n > 1).length === 13, "13 same-question groups before the move");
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
ok(PAGES.length === 22 && !pageOf(9502), "22 moving pages, not the /industries/ hub");
// Copy rules.
ok(!p.entries.some((e) => /personaliz/i.test(e.question + e.answer)), "personalisation with an s");
ok(!p.entries.some((e) => /criteo/i.test(e.question + e.answer)), "Criteo never named");
ok(!p.entries.some((e) => /broadsign/i.test(e.question + e.answer) && e.ownerPath !== "/broadsign-alternative/"), "Broadsign only on its comparison page");
// Help Centre references become links.
ok(helpCentreLinks("A. Help Centre: One (https://personalisationhub.com/a/); Two (https://personalisationhub.com/b/).") === "A. Help Centre: [One](https://personalisationhub.com/a/); [Two](https://personalisationhub.com/b/).", "Help Centre references as markdown links");
ok(helpCentreLinks("No links here.") === "No links here.", "an answer without Help Centre is unchanged");
// The log file is the tool's output.
ok(fs.readFileSync(LOG_FILE, "utf8") === logMarkdown(p), "data/faq-migration-log.md equals `faq-migration.mjs log`");
ok(/\| onq-digital-alternative-04 \| \/onq-digital-alternative\/ \| Why does self-hosting matter for retail media\? \| merged: merged into broadsign-alternative-04/.test(logMarkdown(p)), "the log names where a merged question went");
// Bank writes: retirements first, then parents before variants, then every page synced.
const w = bankWrites(p);
const pos = new Map(w.map((x, i) => [x.args.id, i]));
ok(p.entries.filter((e) => e.parentId).every((e) => pos.get(e.parentId) < pos.get(e.id)), "parents written before their variants");
ok(w.filter((x) => x.tool === "retire_site_question").length === p.retired.length && w.slice(0, p.retired.length).every((x) => x.tool === "retire_site_question"), "one retirement per retired question, all first");
ok(w.filter((x) => x.tool === "set_site_question_page_sync").length === 22 && w.slice(-22).every((x) => x.args.synced === true), "every moving page marked synced last");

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
const mount = pageEdit(pageOf(10034), shapes["10034"], T);
const m = all(mount.data).find((e) => e.id === "6d21436");
ok(mount.problems.length === 0 && m.settings._cssid.value === "ph-faq" && m.elements.length === 1 && m.elements[0].settings.template_id === "222", "banking: the ph-ind-faq container holds the list template, its CSS ID no longer ph-ind-faq");
ok(!JSON.stringify(mount.data).includes('"ph-ind-faq"'), "banking: nothing left for industry-answers.php to fill");
ok(all(mount.data).some((e) => e.id === "56288846"), "banking: the page's own FAQ heading kept");
const rmn = pageEdit(pageOf(10785), shapes["10785"], T);
const r0 = rmn.data[0];
ok(rmn.problems.length === 0 && r0.elements[0].widgetType === "heading" && r0.elements[0].settings.title === "Running your own RMN" && r0.elements[1].settings.template_id === "222", "RMN: the code's heading as an h2, then the list");
const hb = pageEdit(pageOf(11056), shapes["11056"], T);
ok(hb.problems.length === 0 && hb.data[0].elements.length === 2 && hb.data[0].elements[0].id === "bde2822" && hb.data[0].elements[1].settings.template_id === "222", "connected: heading kept, ten hand-built questions replaced by the list");
const ap = pageEdit(pageOf(3566), shapes["3566"], T);
const last = ap.data[ap.data.length - 1];
ok(ap.problems.length === 0 && last.id === IDS.wrap && last.settings._element_id === "questions" && last.elements[0].settings.title === "Omnichannel personalisation questions" && last.elements[1].settings.template_id === "222", "personalisation: the FAQ heading and the list appended at the end");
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
ok(checkMovedPage(good.replace("</head>", `<script type="application/ld+json">${JSON.stringify(ld)}</script></head>`), two).some((x) => /2 FAQPage/.test(x)), "two FAQPage blocks fail");
ok(checkMovedPage(good + '<section class="ph-ind-faq"></section>', two).some((x) => /old FAQ/.test(x)), "an old FAQ block left fails");
ok(checkMovedPage(good + '<div class="e-load-more-anchor"></div>', two).some((x) => /client-side/.test(x)), "load more fails");
ok(checkTwin("### First?\n\nOne.\n\n### Second?\n\nTwo.\n", two).length === 0 && checkTwin("### First?\n\n### First?\n", two).length === 2, "the twin carries each question exactly once");

console.log(fails ? `faq-migration.test.mjs: ${fails} of ${count} checks FAILED` : `faq-migration.test.mjs: all ${count} checks passed`);
process.exit(fails ? 1 : 0);
