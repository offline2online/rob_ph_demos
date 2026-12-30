// Platform / Internal operations (ticket ufOwuueuj1f5vmeN0xi2): the type
// helpers, the Platform map's filter and the Internal operations map.
import assert from "node:assert/strict";
import fs from "node:fs";
import { ENTITY_TYPES, typeOf, inTypeView, matchesTypeFilter, typeBadgeHTML, typeOptionsHTML } from "../public/js/entity-type.js";
import { buildSystemMap, systemMapHTML } from "../public/js/system-map.js";
import { buildInternalMap, internalMapHTML, internalLegendHTML, internalTipHTML, INTERNAL_SCALE, INTERNAL_ZONES, INTERNAL_NODES, INTERNAL_EDGES } from "../public/js/internal-map.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ── helpers ──
assert.deepEqual(ENTITY_TYPES, ["Platform", "Internal operations"]);
assert.equal(typeOf({ type: "Platform" }), "Platform");
assert.equal(typeOf({ type: "Product" }), "", "anything but the two values reads as unset");
assert.equal(typeOf({}), "");
assert.ok(inTypeView({}, "Platform") && inTypeView({}, "Internal operations"), "unset belongs to both views");
assert.ok(inTypeView({ type: "Platform" }, "Platform") && !inTypeView({ type: "Platform" }, "Internal operations"));
assert.ok(matchesTypeFilter({ type: "Platform" }, "all") && matchesTypeFilter({}, "unassigned") && !matchesTypeFilter({ type: "Platform" }, "unassigned"));
assert.ok(!matchesTypeFilter({ type: "Internal operations" }, "Platform"));
assert.match(typeBadgeHTML({}, esc), /Unassigned/);
assert.match(typeBadgeHTML({ type: "Internal operations" }, esc), /type-internal/);
assert.match(typeOptionsHTML("", { withEmpty: true }), /Choose a type/);
assert.match(typeOptionsHTML("all", { filter: true }), /All types[\s\S]*Platform[\s\S]*Internal operations[\s\S]*Unassigned/);

// ── Platform map: only Platform and unset items; unset ones badged ──
const projects = [
  { id: "p-plat", name: "Display Types & DSP Integration", type: "Platform" },
  { id: "p-int", name: "Staff Kanban", type: "Internal operations" },
  { id: "p-unset", name: "Mystery project" },
];
const concepts = [
  { id: "c-plat", name: "Loyalty idea", type: "Platform", status: "active" },
  { id: "c-int", name: "RevOps tooling", type: "Internal operations", status: "active" },
  { id: "c-unset", name: "Untyped idea", status: "active" },
  { id: "c-old", name: "Backlog Tracker thing", status: "active" }, // the old internal-name list still keeps this off the Platform map
];
const plat = buildSystemMap({ projects, concepts, interfaces: [], releases: [] });
assert.ok(plat.byId["p-plat"] && plat.byId["c-plat"]);
assert.ok(!plat.byId["p-int"] && !plat.byId["c-int"], "Internal operations items are not on the Platform map");
assert.ok(plat.byId["p-unset"] && plat.byId["c-unset"], "unset items are on the Platform map");
assert.equal(plat.byId["p-unset"].unassigned, true);
assert.equal(plat.byId["p-plat"].unassigned, false);
assert.ok(!plat.byId["c-old"], "an unset item the old internal-name list matches stays off the Platform map");
assert.match(systemMapHTML(plat), /sysmap-node-unassigned/);

// ── Internal operations map ──
const internal = buildInternalMap({ projects: [...projects, { id: "p-old", name: "Backlog Tracker & FAQs" }], concepts: [...concepts, { id: "c-done", name: "Promoted", status: "promoted", type: "Internal operations" }] });
const boardIds = internal.items.map((i) => i.id).sort();
assert.deepEqual(boardIds, ["c-int", "c-old", "c-unset", "p-int", "p-old", "p-unset"], "Internal operations plus unset; no Platform items, no promoted concepts");
assert.ok(internal.items.find((i) => i.id === "p-unset").unassigned);
assert.ok(!internal.items.find((i) => i.id === "p-int").unassigned);

// the sketch: Customer Success left, PH in the middle, Sales on the right, Feature Release along the top
const zone = (k) => INTERNAL_ZONES.find((z) => z.key === k);
assert.ok(zone("cs").x + zone("cs").w <= zone("ph").x && zone("ph").x + zone("ph").w <= zone("sales").x, "left to right: Customer Success, PH, Sales");
assert.ok(zone("release").y + zone("release").h <= Math.min(zone("cs").y, zone("ph").y, zone("sales").y), "Feature Release sits along the top");
const inZone = (n, z) => n.x - 90 >= z.x && n.x + 90 <= z.x + z.w && n.y - 28 >= z.y && n.y + 28 <= z.y + z.h;
const place = { requests: "release", pipeline: "release", live: "release", clients: "cs", agents: "cs", reqqueue: "cs", casestudies: "cs", embedded: "ph", mcp: "ph", phreleases: "ph", staffkanban: "release", agentboard: "release", golive: "release", intdocs: "release", docapproval: "release", helpfaqs: "release", helpapproval: "release", completeproject: "intproj", intopsdocs: "intproj", faqs: "support", documentation: "support", aidan: "support", answers: "sales", weekly: "sales", funnel: "sales", rmn: "sales", upgfix: "upgrades", upgdone: "upgrades", ads: "sales", website: "sales", prospects: "sales", salesagents: "sales", email: "sales" };
for (const [key, z] of Object.entries(place)) assert.ok(inZone(INTERNAL_NODES.find((n) => n.key === key), zone(z)), `${key} is inside ${z}`);
// bridge nodes are dashed PH nodes inside the PH box
assert.deepEqual(INTERNAL_NODES.filter((n) => n.kind === "bridge").map((n) => n.name), ["Embedded support", "MCP Access", "PH releases"]);
// steps 1 and 2
assert.equal(INTERNAL_NODES.find((n) => n.key === "faqs").step, 1);
assert.equal(zone("release").step, 2);
// every line joins two known nodes
const keys = new Set(INTERNAL_NODES.map((n) => n.key));
for (const e of INTERNAL_EDGES) assert.ok(keys.has(e.from) && keys.has(e.to), `${e.from}>${e.to}`);
// the lines of the sketch
const has = (a, b) => INTERNAL_EDGES.some((e) => (e.from === a && e.to === b) || (e.both && e.from === b && e.to === a));
for (const [a, b] of [["agents", "mcp"], ["casestudies", "agents"], ["reqqueue", "requests"], ["pipeline", "live"], ["embedded", "faqs"], ["faqs", "email"], ["faqs", "website"], ["website", "salesagents"], ["salesagents", "prospects"], ["salesagents", "email"], ["ads", "salesagents"]]) assert.ok(has(a, b), `${a} - ${b}`);
assert.ok(INTERNAL_EDGES.find((e) => e.from === "phreleases" && e.to === "ads").dotted, "a dotted line from PH releases to Ads, Social posts and PR");

const html = internalMapHTML(internal);
assert.doesNotMatch(html, /September focus|Get rid of|Atlassian|\$60 a seat/);
assert.match(html, /Unassigned/);
assert.ok(html.includes('data-node-id="int:mcp"') && html.includes('data-node-id="p-int"'));
assert.ok(!html.includes("Loyalty idea") && !html.includes("Display Types"), "no Platform item is drawn twice on the Internal map");
assert.ok(internal.layout.w >= 1000 && internal.layout.h > 900);
// no two fixed boxes overlap
for (const a of INTERNAL_NODES) for (const b of INTERNAL_NODES) {
  if (a === b) continue;
  assert.ok(Math.abs(a.x - b.x) >= 180 || Math.abs(a.y - b.y) >= 56, `${a.key} overlaps ${b.key}`);
}
// Sales process: one flow from the TAM database to estate rollout, ACE stage per step, documents per step
assert.ok(zone("process") && zone("process").y >= zone("sales").y + zone("sales").h, "the Sales process sits under the columns");
for (const k of ["tam", "flow", "ace", "fund", "docs"]) assert.ok(!zone(k), `no separate ${k} lane any more`);
for (const n of INTERNAL_NODES.filter((n) => n.lane)) assert.ok(inZone(n, zone(n.lane)), `${n.key} is inside the Sales process lane`);
const steps = ["tam", "stage1", "indpage", "prospect", "hotlead", "meetings", "demos", "custok", "pocstep", "rollout"];
steps.slice(1).forEach((k, i) => assert.ok(has(steps[i], k), `${steps[i]} - ${k}`));
assert.deepEqual(INTERNAL_NODES.filter((n) => n.kind === "proc").map((n) => n.key), steps, "ten process steps, in order");
const aceOf = (k) => INTERNAL_NODES.find((n) => n.key === k).ace || "";
const noteOf = (k) => internal.byId["int:" + k].note || "";
assert.match(noteOf("tam"), /logo/i); assert.match(noteOf("tam"), /email formats/i); assert.match(noteOf("tam"), /org chart/i);
assert.match(noteOf("indpage"), /matched to TAM/); assert.match(noteOf("indpage"), /logo/); assert.match(noteOf("indpage"), /industry walkthrough/);
for (const [k, re] of [["hotlead", /Prospect/], ["meetings", /Qualified/], ["demos", /Technical Validation/], ["custok", /Business Validation/], ["pocstep", /Committed/], ["rollout", /Launched/]]) assert.match(aceOf(k), re, `${k} shows its ACE stage`);
// documents: one distinct node each, attached to the step that creates them, each in a different colour
const docs = INTERNAL_NODES.filter((n) => n.kind === "doc");
assert.deepEqual(docs.map((d) => [d.key, d.docOf]), [["onepager", "prospect"], ["pack", "prospect"], ["fundcheck", "demos"], ["pocdraft", "fundcheck"], ["sandbox", "pocdraft"], ["signoff", "sandbox"]]);
for (const d of docs) assert.ok(INTERNAL_EDGES.some((e) => e.from === d.docOf && e.to === d.key), `${d.key} hangs off ${d.docOf}`);
const css = fs.readFileSync(new URL("../public/css/styles.css", import.meta.url), "utf8");
const fills = docs.map((d) => (css.match(new RegExp(`\\.intmap-doc-${d.key} rect \\{ fill: (#[0-9a-f]+)`)) || [])[1]);
assert.ok(fills.every(Boolean) && new Set(fills).size === docs.length, `each document has its own colour: ${fills}`);
for (const re of [/Industry one-pager/, /Prospect pack/, /POC funding draft/, /Sandbox credit draft/, /Claim sign-off document/, /auto-created, then provided manually by the account owner/, /logo-branded/, /last-researched/, /funding status on the lead card/, /ACE: Technical Validation/]) assert.match(html, re);
assert.equal(INTERNAL_NODES.find((n) => n.key === "fundcheck").name, "Funding prompted & eligibility check");
assert.ok(INTERNAL_EDGES.some((e) => e.from === "demos" && e.to === "fundcheck" && !e.dotted), "the funding line leaves ACE Technical / Business Validation");
assert.ok(!INTERNAL_EDGES.some((e) => e.from === "hotlead" && /^(fundcheck|pocdraft|sandbox)$/.test(e.to)), "nothing funds from the ACE opportunity step");
// AWS ACE skills are bound to their phases; skills 1 and 2 call the shared calculator skill
const skillsOf = (k) => INTERNAL_NODES.find((n) => n.key === k).skills || [];
assert.equal(skillsOf("pocdraft")[0], "aws-ace-poc-funding-request");
assert.equal(skillsOf("sandbox")[0], "aws-ace-sandbox-credit-request");
assert.deepEqual(skillsOf("signoff"), ["aws-ace-poc-claim"]);
for (const k of ["pocdraft", "sandbox"]) assert.ok(skillsOf(k).includes("aws-pricing-calculator"), `${k} also uses the shared calculator`);
for (const slug of ["aws-ace-poc-funding-request", "aws-ace-sandbox-credit-request", "aws-ace-poc-claim", "aws-pricing-calculator"]) {
  assert.ok(fs.existsSync(new URL(`../skill-sources/${slug}.md`, import.meta.url)), `${slug} source exists`);
  assert.match(html, new RegExp("Skill: " + slug), `${slug} shown on the map`);
}
for (const slug of ["aws-ace-poc-funding-request", "aws-ace-sandbox-credit-request"]) assert.match(fs.readFileSync(new URL(`../skill-sources/${slug}.md`, import.meta.url), "utf8"), /aws-pricing-calculator/, `${slug} calls the shared skill`);
const legend = internalLegendHTML();
assert.match(legend, /Process step/);
for (const d of docs) assert.ok(legend.includes(`intmap-doc-key-${d.key}`), `legend lists ${d.key}`);
assert.ok(!/Manual submission|Funding status<|Eligibility check<|Business case|Solution brief|Deployment notes|Account summary/.test(html), "documents not tied to a step are gone");
assert.ok(internal.strip.top >= zone("process").y + zone("process").h, "board strip sits under the Sales process");

// ── The full update (ticket xKJW9qXsJS66CMnw7ubg) ──
const node = (k) => INTERNAL_NODES.find((n) => n.key === k);
for (const [k, name, sub] of [
  ["faqs", "FAQs DB", "Help Centre articles"], ["staffkanban", "Staff Kanban", "Work people do"], ["agentboard", "Agent Board", "Work agents build"],
  ["golive", "Go live", "One click takes the whole release live"], ["intdocs", "Internal documentation", "Release pages, team only"],
  ["docapproval", "Approval"], ["helpfaqs", "Help articles and FAQs", "Written once, per release"], ["helpapproval", "Approval"],
  ["completeproject", "Complete project", "Internal projects"], ["intopsdocs", "Internal operations documentation"],
  ["upgfix", "Release or security fix", "Includes open source vulnerabilities"], ["upgopt", "Client opts in", "To automatic updates, or approves each one"],
  ["upgbackup", "Backup", "Before every upgrade"], ["upgrun", "Upgrade", "In the client's own VPC"],
  ["upgtests", "End-to-end tests", "Start automatically after every upgrade"], ["upgdone", "Upgrade complete", "Client gets the results"],
  ["aidan", "Aidan", "Answers email and console questions"], ["documentation", "Documentation", "Shared search for team and Aidan"],
  ["answers", "Answer Engine", "Check AI answers, fix, repeat"], ["weekly", "Weekly content", "Blog, LinkedIn, YouTube video"],
  ["funnel", "Conversion Funnel", "Visitors, leads, customers"], ["rmn", "Run Your Own RMN", "Network operator pipeline"],
  ["freetrial", "Self-serve free trial", "From AWS Marketplace, no sales steps"], ["licences", "License Manager", "Trial and paid licences"],
]) {
  assert.equal(node(k).name, name);
  if (sub) assert.equal(node(k).sub, sub);
}
const line = (a, b) => INTERNAL_EDGES.find((e) => e.from === a && e.to === b);
for (const [a, b, label] of [
  ["requests", "staffkanban", "agreed work"], ["staffkanban", "agentboard", "send to agents"], ["agentboard", "pipeline", "built tickets"], ["pipeline", "live", "gate, then live"],
  ["live", "golive"], ["golive", "intdocs"], ["intdocs", "docapproval"], ["docapproval", "helpfaqs"], ["helpfaqs", "helpapproval"], ["helpapproval", "website"],
  ["helpapproval", "faqs"], ["helpapproval", "answers"], ["intdocs", "documentation"], ["completeproject", "intopsdocs", "never public"],
  ["upgfix", "upgopt"], ["upgopt", "upgbackup"], ["upgbackup", "upgrun"], ["upgrun", "upgtests"], ["upgtests", "upgdone"], ["upgtests", "upgbackup", "tests fail: restore"],
  ["faqs", "aidan", "articles"], ["documentation", "aidan", "look-ups"], ["faqs", "answers", "help articles"], ["answers", "website", "questions and answers"],
  ["weekly", "website", "blog posts"], ["weekly", "ads", "LinkedIn and YouTube"], ["website", "funnel", "visits and leads"], ["ads", "funnel", "traffic"], ["funnel", "salesagents", "leads"],
  ["rmn", "salesagents", "operator enquiries"], ["indpage", "freetrial"], ["freetrial", "rollout", "converts to paid"], ["rollout", "licences"],
]) {
  assert.ok(line(a, b), `${a} > ${b}`);
  if (label) assert.equal(line(a, b).label.trim(), label);
}
assert.ok(line("aidan", "email").both, "Aidan and Support email, both ways");
assert.ok(line("upgtests", "upgbackup").dashed, "the restore line is dashed");
assert.ok(!line("live", "faqs"), "Live releases no longer feed the FAQs DB directly");
assert.deepEqual(INTERNAL_EDGES.filter((e) => [e.from, e.to].some((k) => k === "completeproject" || k === "intopsdocs")).length, 1, "internal projects end at their documentation");
assert.ok(!INTERNAL_NODES.some((n) => /support inbox/i.test(n.name)), "Support email covers the Support Inbox");
// banned names: in the drawing, every tooltip and the legend
const fixed = buildInternalMap();
const allText = internalMapHTML(fixed) + internalLegendHTML() + fixed.nodes.map((n) => internalTipHTML(fixed, n.id)).join("");
assert.doesNotMatch(allText, /freshdesk|confluence|jira|atlassian/i);
// console sections: exactly these are links, and only for a person who may open them
const sections = { staffkanban: "#staff-kanban", agentboard: "#board", golive: "#releases", documentation: "#documentation", aidan: "#support/aidan", answers: "#question-bank", funnel: "#promote/conversion-funnel", licences: "#promote/license-manager" };
assert.deepEqual(Object.fromEntries(INTERNAL_NODES.filter((n) => n.opens).map((n) => [n.key, n.opens])), sections);
assert.ok(INTERNAL_NODES.filter((n) => n.opens).every((n) => n.access && n.section));
const linked = (h) => [...h.matchAll(/data-node-id="int:([a-z]+)" data-node-kind="fixed"/g)].map((m) => m[1]).sort();
assert.deepEqual(linked(internalMapHTML(fixed)), Object.keys(sections).sort());
assert.deepEqual(linked(internalMapHTML(fixed, { canOpen: (k) => k === "releases" })), ["golive"]);
assert.match(internalTipHTML(fixed, "int:aidan"), /Opens Support › Aidan/);
assert.equal(internalTipHTML(fixed, "nope"), "");

// ── Nothing overlaps: boxes, labels and lines (crossing is allowed, running along or through is not) ──
const boxOf = (n) => ({ k: n.id, x1: n.x - (n.w || 180) / 2, x2: n.x + (n.w || 180) / 2, y1: n.y - (n.h || 56) / 2, y2: n.y + (n.h || 56) / 2 });
const labelOf = (e) => ({ k: `label ${e.from}>${e.to}`, e, x1: e.labelAt.x - e.labelBox.w / 2, x2: e.labelAt.x + e.labelBox.w / 2, y1: e.labelAt.y - e.labelBox.h / 2, y2: e.labelAt.y + e.labelBox.h / 2 });
const hit = (a, b, gap = 0) => a.x1 < b.x2 + gap && b.x1 < a.x2 + gap && a.y1 < b.y2 + gap && b.y1 < a.y2 + gap;
// a slanted line is checked in short pieces, a straight one whole
const segs = fixed.edges.flatMap((e) => e.path.slice(1).flatMap((q, i) => {
  const p = e.path[i];
  const steps = p.x === q.x || p.y === q.y ? 1 : 40;
  const at = (k) => ({ x: p.x + ((q.x - p.x) * k) / steps, y: p.y + ((q.y - p.y) * k) / steps });
  return Array.from({ length: steps }, (_, k) => [at(k), at(k + 1)]).map(([a, b]) => ({ e, x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x), y1: Math.min(a.y, b.y), y2: Math.max(a.y, b.y) }));
}));
const boxes = fixed.nodes.map(boxOf);
const labels = fixed.edges.filter((e) => e.label).map(labelOf);
const inner = (b) => ({ x1: b.x1 + 1, x2: b.x2 - 1, y1: b.y1 + 1, y2: b.y2 - 1 });
const clashes = [];
boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => hit(a, b, 8) && clashes.push(`${a.k} on ${b.k}`)));
labels.forEach((a, i) => labels.slice(i + 1).forEach((b) => hit(a, b) && clashes.push(`${a.k} on ${b.k}`)));
for (const l of labels) for (const b of boxes) if (hit(l, b)) clashes.push(`${l.k} on ${b.k}`);
for (const s of segs) {
  for (const b of boxes) if (hit(s, inner(b))) clashes.push(`line ${s.e.from}>${s.e.to} through ${b.k}`);
  for (const l of labels) if (l.e !== s.e && hit(s, l)) clashes.push(`line ${s.e.from}>${s.e.to} through ${l.k}`);
}
segs.forEach((s, i) => segs.slice(i + 1).forEach((t) => {
  if (s.e === t.e) return;
  const along = (s.x1 === s.x2 && t.x1 === t.x2 && Math.abs(s.x1 - t.x1) < 6 && s.y1 < t.y2 && t.y1 < s.y2) || (s.y1 === s.y2 && t.y1 === t.y2 && Math.abs(s.y1 - t.y1) < 6 && s.x1 < t.x2 && t.x1 < s.x2);
  if (along) clashes.push(`line ${s.e.from}>${s.e.to} along ${t.e.from}>${t.e.to}`);
}));
// zone titles (uppercase 13px, about 9.5 units a letter) and the tags above boxes
const above = (n) => (n.kind === "bridge" ? ["Platform", 8] : n.kind === "doc" ? ["Document", 2] : n.ace ? [n.ace, 2] : null);
const titles = [
  ...INTERNAL_ZONES.map((z) => ({ k: `title ${z.name}`, x1: z.titleX || z.x + 16, x2: (z.titleX || z.x + 16) + z.name.length * 9.5, y1: z.y + 11, y2: z.y + 25 })),
  ...fixed.nodes.filter(above).map((n) => { const b = boxOf(n); const [t, dx] = above(n); return { k: `tag ${t} on ${n.key}`, x1: b.x1 + dx, x2: b.x1 + dx + t.length * 7.4, y1: b.y1 - 15, y2: b.y1 - 4 }; }),
];
for (const t of titles) {
  for (const x of [...boxes, ...labels]) if (hit(t, x)) clashes.push(`${t.k} on ${x.k}`);
  for (const s of segs) if (hit(s, t)) clashes.push(`line ${s.e.from}>${s.e.to} through ${t.k}`);
}
assert.deepEqual(clashes, [], "nothing on the map overlaps");
for (const e of fixed.edges) {
  const onEdge = (p, b) => p.x >= b.x1 - 0.1 && p.x <= b.x2 + 0.1 && p.y >= b.y1 - 0.1 && p.y <= b.y2 + 0.1 && (Math.min(Math.abs(p.x - b.x1), Math.abs(p.x - b.x2), Math.abs(p.y - b.y1), Math.abs(p.y - b.y2)) < 0.1);
  assert.ok(onEdge(e.path[0], boxOf(fixed.byId[e.from])) && onEdge(e.path[e.path.length - 1], boxOf(fixed.byId[e.to])), `${e.from}>${e.to} starts and ends on its boxes`);
}
assert.ok(10.5 * INTERNAL_SCALE >= 12, "the detail text is 12px or more at the default zoom");
console.log("entity-type + internal map: ok");
