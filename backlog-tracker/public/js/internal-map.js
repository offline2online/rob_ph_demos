// The Concept Incubator's second map: how Personalisation Hub runs INTERNALLY
// (ticket ufOwuueuj1f5vmeN0xi2, Rob's sketch of 30 Oct 2026). Left to right:
// Customer Success, PH in the middle, Sales on the right; Feature Release
// along the top (step 2) with the Go live flow under it; the FAQs DB (step 1)
// under PH with Documentation and Aidan; the client upgrades row and the Sales
// process as full-width rows underneath (ticket xKJW9qXsJS66CMnw7ubg).
//
// A node with `opens` is a section of this console: clicking it goes to that
// hash. A diagram only: nothing here runs any of the flows it shows.
//
// Pure functions, no DOM and no Firestore, so the unit test can drive them:
//   buildInternalMap({projects, concepts}) -> {nodes, edges, zones, layout, byId}
//   internalMapHTML(model) -> an <svg> string
//   internalTipHTML(model, id) -> the tooltip of one node
//
// The layout is fixed (the sketch), not pinned or saved like the Platform
// map. Board entries typed "Internal operations", and entries with no type
// yet (badged "Unassigned"), sit in a strip under the sketch. Anything here
// that belongs to the platform is a dashed BRIDGE node inside the PH box,
// not a second copy of a platform item: clicking one opens the Platform map.

import { typeOf, inTypeView, TYPE_INTERNAL } from "./entity-type.js";

export const INTERNAL_W = 1808;
// The smallest scale the map is drawn at by default, so its smallest text stays
// readable on a tablet: a narrower page scrolls the map sideways instead.
export const INTERNAL_SCALE = 1.15;
const NODE_W = 180;
const NODE_H = 56;
const STRIP_COLS = 8;
const STRIP_GAP_X = 210;
const STRIP_GAP_Y = 96;
const STRIP_TOP = 1850;


// Sales process (ticket 3FXpHzR1vEqhXzyiyEis, reworking 6nnKlR0vVtRjNBnRUQzc): ONE
// process-first flow from the TAM database to estate rollout, in two rows of
// five steps. Each step carries its matching AWS ACE stage above the box and
// its supporting detail as a note inside it. Documents are not lanes: each is
// a distinct node, in its own colour, hung under the step where it is created
// and only shown where it is needed.
const LANE_TOP = 1200;
const LANE_H = 620;
const STEP_W = 220;
const STEP_H = 96;
const ROW_A = 1335;
const DOC_A = 1455;
const WRAP_Y = 1530;
const ROW_B = 1640;
const DOC_B = 1760;
const COL_X = (k) => 150 + k * 260;
const SALES_STEPS = [
  { key: "tam", name: "1. TAM database", sub: "Every retailer and signage buyer, per market", note: "Latest logo, email formats, org chart; last-researched, refreshed monthly" },
  { key: "stage1", name: "2. TAM awareness campaigns", sub: "TAM segments run as DSP or PH campaigns" },
  { key: "indpage", name: "3. Industry-page conversion", sub: "Calculator download or demo request", note: "Demo email matched to TAM: their logo, info, industry walkthrough" },
  { key: "prospect", name: "4. Prospect / Hot Prospect", sub: "Promote leads Kanban, with a PH staff owner", ace: "ACE: not created yet" },
  { key: "hotlead", name: "5. ACE opportunity created", sub: "In Partner Central, for AWS companies", note: "Score tracked per submission (target 60/100+); funding status on the lead card", ace: "ACE: Prospect" },
  { key: "meetings", name: "6. Live meetings", sub: "Discovery with the buyer; AWS assigns an account manager", ace: "ACE: Qualified" },
  { key: "demos", name: "7. Live demos", sub: "Walkthrough of the platform with their data", ace: "ACE: Technical Validation" },
  { key: "custok", name: "8. Customer internal approval", sub: "Customer internal meetings, business case, sign-off", ace: "ACE: Business Validation" },
  { key: "pocstep", name: "9. Proof of concept", sub: "Scoped pilot in their environment", note: "Funding status and credit expiry on the lead card", ace: "ACE: Committed" },
  { key: "rollout", name: "10. Rollout to the full estate", sub: "Marketplace private offer, self-hosted in their VPC", ace: "ACE: Launched" },
].map((st, i) => ({ ...st, kind: "proc", w: STEP_W, h: STEP_H, x: COL_X(i % 5), y: i < 5 ? ROW_A : ROW_B }));
// Documents, each created at one step (docOf) and drawn in its own colour.
const SALES_DOCS = [
  { key: "onepager", name: "Industry one-pager", sub: "Created before the ACE opportunity", docOf: "prospect", x: 740, y: DOC_A },
  { key: "pack", name: "Prospect pack", sub: "Customised, logo-branded; attaches to the ACE opportunity", docOf: "prospect", x: 930, y: DOC_A },
  // The AWS funding line: starts at ACE Technical / Business Validation, not earlier.
  { key: "fundcheck", name: "Funding prompted & eligibility check", sub: "Skill + template; prompted at Technical / Business Validation", skills: ["aws-pricing-calculator"], docOf: "demos", x: COL_X(1), y: DOC_B, fund: true },
  { key: "pocdraft", name: "POC funding draft", sub: "Skill + template; auto-created, account owner submits", skills: ["aws-ace-poc-funding-request", "aws-pricing-calculator"], docOf: "fundcheck", x: COL_X(2), y: DOC_B, fund: true },
  { key: "sandbox", name: "Sandbox credit draft", sub: "Skill + template; auto-created, account owner submits", skills: ["aws-ace-sandbox-credit-request", "aws-pricing-calculator"], docOf: "pocdraft", x: COL_X(3), y: DOC_B, fund: true },
  { key: "signoff", name: "Claim sign-off document", sub: "Skill + template; proof of execution for the claim", skills: ["aws-ace-poc-claim"], docOf: "sandbox", x: COL_X(4), y: DOC_B, fund: true },
].map((d) => ({ ...d, kind: "doc", ...(d.fund ? { w: 200, h: 88 } : {}) }));
// The route with no sales steps, and the licences every customer ends up with.
const SALES_SIDE = [
  { key: "freetrial", kind: "fixed", name: "Self-serve free trial", sub: "From AWS Marketplace, no sales steps", x: 1610, y: ROW_A, tip: "A visitor starts a trial from AWS Marketplace on their own. When it converts to paid, they join the customers rolled out by the sales process." },
  { key: "licences", kind: "fixed", name: "License Manager", sub: "Trial and paid licences", x: 1610, y: DOC_B, opens: "#promote/license-manager", access: "license-manager", section: "Promote › License Manager" },
];
const laneNodes = [...SALES_STEPS, ...SALES_DOCS, ...SALES_SIDE].map((n) => ({ ...n, lane: "process" }));
const laneEdges = [
  ...SALES_STEPS.map((st, i) => (i && i !== 5 ? { from: SALES_STEPS[i - 1].key, to: st.key } : null)).filter(Boolean),
  { from: "hotlead", to: "meetings", via: [[1440, ROW_A], [1440, WRAP_Y], [COL_X(0), WRAP_Y]] },
  ...SALES_DOCS.map((d) => (d.key === "fundcheck" ? { from: d.docOf, to: d.key } : { from: d.docOf, to: d.key, dotted: true })),
  { from: "indpage", to: "freetrial", pts: [[670, ROW_A - 48], [670, 1258], [1610, 1258], [1610, ROW_A - 28]] },
  { from: "freetrial", to: "rollout", label: "converts to paid", pts: [[1610, ROW_A + 28], [1610, ROW_B - 22], [1300, ROW_B - 22]], at: [1610, 1490] },
  { from: "rollout", to: "licences", pts: [[1300, ROW_B + 22], [1610, ROW_B + 22], [1610, DOC_B - 28]] },
];

// Fixed zones: the three columns, the Feature Release band and the rows below.
// `titleX` moves a title clear of a line that enters its zone.
export const INTERNAL_ZONES = [
  { key: "release", name: "Feature Release", step: 2, x: 24, y: 24, w: 1376, h: 238 },
  { key: "intproj", name: "Internal projects", x: 1424, y: 24, w: 360, h: 238 },
  { key: "cs", name: "Customer Success", titleX: 82, x: 24, y: 326, w: 392, h: 524 },
  { key: "ph", name: "Personalisation Hub (PH)", x: 450, y: 326, w: 246, h: 374 },
  { key: "support", name: "Support and knowledge", titleX: 590, x: 450, y: 726, w: 498, h: 264 },
  { key: "sales", name: "Sales", x: 974, y: 326, w: 810, h: 524 },
  { key: "upgrades", name: "Customer Success: client upgrades", x: 24, y: 1014, w: 1760, h: 162 },
  { key: "process", name: "Sales process: TAM database to estate rollout. AWS funding documents (from ACE Technical / Business Validation) are auto-created, then provided manually by the account owner", x: 24, y: LANE_TOP, w: 1760, h: LANE_H, lane: true },
];

// kind: fixed (an internal part of the sketch) | bridge (a PH platform node,
// dashed, click opens the Platform map). a step field draws the numbered marker.
// `tip` is the explanation its tooltip adds; `opens` + `section` + `access` a console section and its permission.
export const INTERNAL_NODES = [
  { key: "requests", kind: "fixed", name: "Prioritised requests", sub: "From the Customer Success queue", x: 190, y: 98 },
  { key: "staffkanban", kind: "fixed", name: "Staff Kanban", sub: "Work people do", x: 465, y: 98, opens: "#staff-kanban", access: "staff-kanban", section: "Build › Staff Kanban" },
  { key: "agentboard", kind: "fixed", name: "Agent Board", sub: "Work agents build", x: 740, y: 98, opens: "#board", access: "agent-board", section: "Build › Agent Board" },
  { key: "pipeline", kind: "fixed", name: "Release pipeline", sub: "Releases pass a gate, then go live", x: 1015, y: 98 },
  { key: "live", kind: "fixed", name: "Live releases", sub: "Feed the FAQs DB", x: 1290, y: 98 },

  { key: "golive", kind: "fixed", name: "Go live", sub: "One click takes the whole release live", x: 190, y: 212, opens: "#releases", access: "releases", section: "Releases", tip: "Completes the release's projects and starts its internal documentation." },
  { key: "intdocs", kind: "fixed", name: "Internal documentation", sub: "Release pages, team only", x: 465, y: 212, tip: "Kept in Documentation. Nothing goes further until it is approved." },
  { key: "docapproval", kind: "fixed", name: "Approval", sub: "Internal documentation", x: 740, y: 212, tip: "A person approves the release's internal documentation. That starts its help articles and FAQs." },
  { key: "helpfaqs", kind: "fixed", name: "Help articles and FAQs", sub: "Written once, per release", x: 1015, y: 212 },
  { key: "helpapproval", kind: "fixed", name: "Approval", sub: "Help articles and FAQs", x: 1290, y: 212, tip: "A person approves the lot. Help articles then go to the FAQs DB, new FAQs to the Answer Engine, and both show on the PH website." },

  { key: "completeproject", kind: "fixed", name: "Complete project", sub: "Internal projects", x: 1604, y: 98, tip: "Finishes an internal project and starts its documentation." },
  { key: "intopsdocs", kind: "fixed", name: "Internal operations documentation", sub: "Team only", x: 1604, y: 212, w: 270, tip: "Never public: it does not go to the FAQs DB, the Answer Engine or the PH website." },

  { key: "clients", kind: "fixed", name: "Clients", sub: "Submit new feature requests", x: 254, y: 420 },
  { key: "agents", kind: "fixed", name: "Customer Success agents", sub: "One agent per client", x: 254, y: 530 },
  { key: "reqqueue", kind: "fixed", name: "Feature request queue", sub: "Agents vote and prioritise", x: 254, y: 650 },
  { key: "casestudies", kind: "fixed", name: "Case studies", sub: "Feed Customer Success", x: 254, y: 780 },

  { key: "embedded", kind: "bridge", name: "Embedded support", sub: "FAQ panel inside PH", x: 573, y: 638, bridgeTo: "Platform: PH platform" },
  { key: "mcp", kind: "bridge", name: "MCP Access", sub: "Agents connect per client", x: 573, y: 518, bridgeTo: "Platform: MCP Access" },
  { key: "phreleases", kind: "bridge", name: "PH releases", sub: "Release-specific content", x: 573, y: 420, bridgeTo: "Platform: releases" },

  { key: "faqs", kind: "fixed", name: "FAQs DB", sub: "Help Centre articles", x: 840, y: 800, step: 1 },
  { key: "documentation", kind: "fixed", name: "Documentation", sub: "Shared search for team and Aidan", x: 573, y: 936, opens: "#documentation", access: "documentation", section: "Support › Documentation", tip: "Holds the internal documentation of every release." },
  { key: "aidan", kind: "fixed", name: "Aidan", sub: "Answers email and console questions", x: 840, y: 936, opens: "#support/aidan", access: "support-inbox", section: "Support › Aidan" },

  { key: "answers", kind: "fixed", name: "Answer Engine", sub: "Check AI answers, fix, repeat", x: 1090, y: 420, opens: "#question-bank", access: "question-bank", section: "Support › Answer Engine" },
  { key: "weekly", kind: "fixed", name: "Weekly content", sub: "Blog, LinkedIn, YouTube video", x: 1090, y: 540 },
  { key: "website", kind: "fixed", name: "PH website", sub: "Connects to Sales agents", x: 1370, y: 420 },
  { key: "funnel", kind: "fixed", name: "Conversion Funnel", sub: "Visitors, leads, customers", x: 1370, y: 540, opens: "#promote/conversion-funnel", access: "conversion-funnel", section: "Promote › Conversion Funnel" },
  { key: "ads", kind: "fixed", name: "Ads, Social posts & PR", sub: "Release-specific content", x: 1370, y: 660 },
  { key: "prospects", kind: "fixed", name: "Prospects & brands", sub: "Talk to Sales agents", x: 1640, y: 420 },
  { key: "salesagents", kind: "fixed", name: "Sales agents", sub: "Talk to prospects", x: 1640, y: 540 },
  { key: "rmn", kind: "fixed", name: "Run Your Own RMN", sub: "Network operator pipeline", x: 1640, y: 660, tip: "Retailers and media owners who want to run their own retail media network." },
  { key: "email", kind: "fixed", name: "Support email", sub: "Sales agents and the FAQs DB", x: 1640, y: 800 },

  // Client upgrades: a concept, drawn only.
  ...[
    { key: "upgfix", name: "Release or security fix", sub: "Includes open source vulnerabilities" },
    { key: "upgopt", name: "Client opts in", sub: "To automatic updates, or approves each one" },
    { key: "upgbackup", name: "Backup", sub: "Before every upgrade" },
    { key: "upgrun", name: "Upgrade", sub: "In the client's own VPC" },
    { key: "upgtests", name: "End-to-end tests", sub: "Start automatically after every upgrade", tip: "When a test fails, the client is restored from the backup." },
    { key: "upgdone", name: "Upgrade complete", sub: "Client gets the results" },
  ].map((n, i) => ({ ...n, kind: "fixed", x: 154 + i * 300, y: 1086 })),
  ...laneNodes,
];

// `via` are waypoints; the line leaves and enters on each box's edge. `pts` is
// the whole line instead, edge to edge. `at` places the label, `wrapAt` is its
// width in characters. Two lines may cross; none may run along another, through
// a box or through a label (test/entity-type.test.mjs checks every one).
export const INTERNAL_EDGES = [
  // Feature release: build, then Go live
  { from: "reqqueue", to: "requests", label: "prioritised", pts: [[164, 660], [66, 660], [66, 98], [100, 98]], at: [66, 380] },
  { from: "requests", to: "staffkanban", label: "agreed work", wrapAt: 8 },
  { from: "staffkanban", to: "agentboard", label: "send to agents", wrapAt: 8 },
  { from: "agentboard", to: "pipeline", label: "built tickets", wrapAt: 8 },
  { from: "pipeline", to: "live", label: "gate, then live", wrapAt: 6 },
  { from: "live", to: "golive", pts: [[1290, 126], [1290, 155], [190, 155], [190, 184]] },
  { from: "golive", to: "intdocs" },
  { from: "intdocs", to: "docapproval" },
  { from: "docapproval", to: "helpfaqs" },
  { from: "helpfaqs", to: "helpapproval" },
  { from: "helpapproval", to: "website", pts: [[1370, 240], [1370, 392]] },
  { from: "helpapproval", to: "answers", label: "new FAQs", pts: [[1290, 240], [1290, 306], [1090, 306], [1090, 392]], at: [1190, 306] },
  { from: "helpapproval", to: "faqs", label: "help articles", pts: [[1240, 240], [1240, 283], [800, 283], [800, 772]], at: [1000, 283] },
  { from: "intdocs", to: "documentation", pts: [[433, 240], [433, 936], [483, 936]] },
  { from: "completeproject", to: "intopsdocs", label: "never public" },

  // Customer Success
  { from: "clients", to: "agents", label: "talk to", both: true },
  { from: "clients", to: "reqqueue", label: "feature requests", pts: [[164, 420], [126, 420], [126, 640], [164, 640]], at: [126, 475], wrapAt: 8 },
  { from: "agents", to: "reqqueue", label: "vote & prioritise" },
  { from: "casestudies", to: "agents", label: "case studies", pts: [[344, 780], [380, 780], [380, 546], [344, 546]], wrapAt: 8 },
  { from: "agents", to: "mcp", label: "MCP, per client", pts: [[344, 518], [483, 518]], at: [388, 518], wrapAt: 8 },
  { from: "upgfix", to: "upgopt" },
  { from: "upgopt", to: "upgbackup" },
  { from: "upgbackup", to: "upgrun" },
  { from: "upgrun", to: "upgtests" },
  { from: "upgtests", to: "upgdone" },
  { from: "upgtests", to: "upgbackup", label: "tests fail: restore", wrapAt: 24, dashed: true, pts: [[1354, 1114], [1354, 1146], [754, 1146], [754, 1114]] },

  // Support and knowledge
  { from: "embedded", to: "faqs", label: "API: support embedded via platform", pts: [[573, 666], [573, 800], [750, 800]], at: [645, 800], both: true },
  { from: "faqs", to: "email", label: "FAQ answers" },
  { from: "faqs", to: "aidan", label: "articles" },
  { from: "documentation", to: "aidan", label: "look-ups" },
  { from: "aidan", to: "email", pts: [[930, 936], [1640, 936], [1640, 828]], both: true },

  // Marketing and sales
  { from: "faqs", to: "website", label: "FAQ answers", pts: [[850, 772], [850, 370], [1320, 370], [1320, 392]], at: [1230, 370] },
  { from: "faqs", to: "answers", label: "help articles", pts: [[900, 772], [900, 420], [1000, 420]], at: [900, 560], wrapAt: 8 },
  { from: "answers", to: "website", label: "questions and answers", wrapAt: 9, pts: [[1180, 408], [1280, 408]] },
  { from: "weekly", to: "website", label: "blog posts", pts: [[1180, 526], [1230, 526], [1230, 438], [1280, 438]], at: [1230, 482], wrapAt: 6 },
  { from: "weekly", to: "ads", label: "LinkedIn and YouTube", pts: [[1180, 554], [1230, 554], [1230, 648], [1280, 648]], wrapAt: 8 },
  { from: "phreleases", to: "ads", label: "release content", dotted: true, pts: [[663, 420], [724, 420], [724, 674], [1280, 674]], at: [1070, 674] },
  { from: "website", to: "funnel", label: "visits and leads", wrapAt: 10 },
  { from: "ads", to: "funnel", label: "traffic " }, // the space keeps icon-font.test.mjs from reading it as an icon name
  { from: "funnel", to: "salesagents", label: "leads" },
  { from: "website", to: "salesagents", label: "connects", pts: [[1460, 420], [1505, 420], [1505, 521], [1550, 521]], at: [1505, 470] },
  { from: "ads", to: "salesagents", label: "feeds in", pts: [[1460, 660], [1505, 660], [1505, 559], [1550, 559]], at: [1505, 610] },
  { from: "rmn", to: "salesagents", label: "operator enquiries", wrapAt: 10 },
  { from: "salesagents", to: "prospects", label: "talk to", both: true },
  { from: "salesagents", to: "email", label: "connect", both: true, pts: [[1730, 540], [1756, 540], [1756, 800], [1730, 800]], at: [1756, 725] },
  ...laneEdges,
];


const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function wrap(text, max) {
  const lines = [];
  let cur = "";
  String(text).split(/\s+/).forEach((w) => {
    if ((cur + " " + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + " " + w).trim();
  });
  if (cur) lines.push(cur);
  return lines;
}

// Where a line leaves/enters a box: the point on its edge facing `toward`.
function edgePoint(n, toward) {
  const dx = toward.x - n.x;
  const dy = toward.y - n.y;
  if (!dx && !dy) return { x: n.x, y: n.y };
  const s = Math.min(((n.w || NODE_W) / 2) / Math.abs(dx || 1e-9), ((n.h || NODE_H) / 2) / Math.abs(dy || 1e-9));
  return { x: n.x + dx * s, y: n.y + dy * s };
}

export function buildInternalMap({ projects = [], concepts = [] } = {}) {
  const nodes = INTERNAL_NODES.map((n) => ({ ...n, id: `int:${n.key}` }));
  const byId = {};
  nodes.forEach((n) => { byId[n.id] = n; });

  // Board entries for this side: typed Internal operations, or not typed yet.
  const items = [];
  projects.filter((p) => !p.archived && p.id !== "general" && inTypeView(p, TYPE_INTERNAL)).forEach((p) => {
    items.push({ id: p.id, kind: "project", name: p.name || p.id, status: "Project", unassigned: !typeOf(p), type: typeOf(p), href: p.artifactUrl || "" });
  });
  concepts.filter((c) => c.status !== "promoted" && inTypeView(c, TYPE_INTERNAL)).forEach((c) => {
    items.push({ id: c.id, kind: "concept", name: c.name || c.id, status: "Concept", unassigned: !typeOf(c), type: typeOf(c), href: c.artifactUrl || "" });
  });
  items.sort((a, b) => a.name.localeCompare(b.name));

  const stripTop = STRIP_TOP;
  const rows = Math.max(1, Math.ceil(items.length / STRIP_COLS));
  items.forEach((it, i) => {
    it.x = 24 + NODE_W / 2 + (i % STRIP_COLS) * STRIP_GAP_X + 6;
    it.y = stripTop + 92 + Math.floor(i / STRIP_COLS) * STRIP_GAP_Y;
    nodes.push(it);
    byId[it.id] = it;
  });
  const stripH = 56 + (items.length ? rows * STRIP_GAP_Y : 50);
  const H = stripTop + stripH + 16;

  const edges = INTERNAL_EDGES.map((e) => ({ ...e, from: `int:${e.from}`, to: `int:${e.to}` }));
  edges.forEach((e) => {
    const a = byId[e.from];
    const b = byId[e.to];
    const pts = (e.via || []).map(([x, y]) => ({ x, y }));
    e.path = e.pts ? e.pts.map(([x, y]) => ({ x, y })) : [edgePoint(a, pts[0] || b), ...pts, edgePoint(b, pts[pts.length - 1] || a)];
    const p = e.path[0];
    const q = e.path[e.path.length - 1];
    // The label sits on the longest straight stretch.
    let best = 0, at = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    for (let i = 0; i + 1 < e.path.length; i++) {
      const len = Math.hypot(e.path[i + 1].x - e.path[i].x, e.path[i + 1].y - e.path[i].y);
      if (len > best) { best = len; at = { x: (e.path[i].x + e.path[i + 1].x) / 2, y: (e.path[i].y + e.path[i + 1].y) / 2 }; }
    }
    e.labelAt = e.at ? { x: e.at[0], y: e.at[1] } : at;
    e.lines = e.label ? wrap(e.label, e.wrapAt || 16) : [];
    e.labelBox = { w: Math.max(0, ...e.lines.map((t) => t.length)) * 6.3 + 10, h: e.lines.length * 12 + 6 };
  });

  return {
    nodes, edges, byId, items,
    zones: INTERNAL_ZONES,
    strip: { top: stripTop, h: stripH },
    layout: { w: INTERNAL_W, h: H, mode: "internal" },
  };
}

// The tooltip of one node: its full name and detail, the explanation, and where a click goes.
export function internalTipHTML(model, id) {
  const n = model.byId[id];
  if (!n || n.kind === "project" || n.kind === "concept") return "";
  const p = (t) => (t ? `<p>${esc(t)}</p>` : "");
  const opens = n.section ? `Opens ${n.section}` : n.kind === "bridge" ? "Opens the Platform map" : "";
  return `<div class="sysmap-tip-head"><strong>${esc(n.name)}</strong></div>${p(n.sub)}${p(n.note)}${p(n.tip)}${opens ? `<div class="sysmap-tip-row hint">${esc(opens)}</div>` : ""}`;
}

// canOpen(access) says whether this person may open a section; one they may not is drawn but is no link.
export function internalMapHTML(model, { canOpen = () => true } = {}) {
  const { w: W, h: H } = model.layout;
  let svg = `<svg class="sysmap-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Personalisation Hub internal operations map">
    <defs>
      <marker id="im-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#6b7177"/></marker>
    </defs>`;
  model.zones.forEach((z) => {
    svg += `<g class="intmap-zone intmap-zone-${z.key}"><rect class="sysmap-boundary" x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8"/>
      <text class="sysmap-boundary-label" x="${z.titleX || z.x + 16}" y="${z.y + 22}">${esc(z.name)}</text>${z.step ? stepBadge(z.x + z.w - 22, z.y + 22, z.step) : ""}</g>`;
  });
  model.edges.forEach((e) => {
    const d = e.path.map((pt, i) => `${i ? "L" : "M"}${Math.round(pt.x * 10) / 10} ${Math.round(pt.y * 10) / 10}`).join(" ");
    const lines = e.lines;
    const { w: lw, h: lh } = e.labelBox;
    const lbl = lines.map((t, k) => `<text class="sysmap-edge-label" x="${Math.round(e.labelAt.x)}" y="${Math.round(e.labelAt.y + (k - (lines.length - 1) / 2) * 12 + 4)}" text-anchor="middle">${esc(t)}</text>`).join("");
    svg += `<g class="sysmap-edge${e.dotted ? " dotted" : ""}${e.dashed ? " intmap-dashed" : ""}"><path class="sysmap-line" d="${d}" marker-end="url(#im-arrow)"${e.both ? ' marker-start="url(#im-arrow)"' : ""}/>
      ${lines.length ? `<rect class="sysmap-edge-bg" x="${Math.round(e.labelAt.x - lw / 2)}" y="${Math.round(e.labelAt.y - lh / 2)}" width="${Math.round(lw)}" height="${lh}" rx="3"/>${lbl}` : ""}</g>`;
  });
  svg += `<text class="sysmap-boundary-label" x="24" y="${model.strip.top + 22}">Internal operations items on the board</text>`;
  if (!model.items.length) {
    svg += `<text class="sysmap-node-sub" x="24" y="${model.strip.top + 54}">No concepts or projects are typed Internal operations yet.</text>`;
  }
  model.nodes.forEach((n) => {
    const nw = n.w || NODE_W;
    const nh = n.h || NODE_H;
    const x = n.x - nw / 2;
    const y = n.y - nh / 2;
    const board = n.kind === "project" || n.kind === "concept";
    const bridge = n.kind === "bridge";
    const link = !!n.opens && canOpen(n.access);
    const proc = n.kind === "proc";
    const doc = n.kind === "doc";
    const cls = `sysmap-node intmap-${n.kind}${doc ? " intmap-doc-" + n.key : ""}${board ? " clickable s-" + n.status.toLowerCase() : ""}${bridge ? " clickable intmap-bridge" : ""}${link ? " clickable intmap-link" : ""}`;
    const attrs = (board ? "" : ` data-tip-node="${esc(n.id)}"`) + (board || bridge || link
      ? ` data-node-id="${esc(n.id)}" data-node-kind="${n.kind}" tabindex="0" role="link" aria-label="${esc(n.name)}${bridge ? " — opens the Platform map" : link ? ` — opens ${esc(n.section)}` : ""}"`
      : "");
    const sub = n.sub ? wrap(n.sub, proc ? 38 : n.fund ? 30 : doc ? 30 : 29).slice(0, n.fund ? 3 : 2) : [];
    const max = proc ? 31 : Math.round((nw / NODE_W) * 25);
    const nameLines = n.fund ? wrap(n.name, 24).slice(0, 2) : [n.name.length > max ? n.name.slice(0, max - 1) + "…" : n.name];
    const subTop = y + 20 + nameLines.length * 14;
    const noteLines = proc && n.note ? wrap(n.note, 42).slice(0, 2) : [];
    const noteTop = y + 34 + sub.length * 11 + 8;
    svg += `<g class="${cls}"${attrs}>
      ${n.skills && n.skills.length ? `<title>Skills: ${esc(n.skills.join(", "))}</title>` : ""}<rect x="${x}" y="${y}" width="${nw}" height="${nh}" rx="8"/>
      ${nameLines.map((t, k) => `<text class="sysmap-node-name" x="${n.x}" y="${y + 20 + k * 14}" text-anchor="middle">${esc(t)}</text>`).join("")}
      ${sub.map((t, k) => `<text class="sysmap-node-sub" x="${n.x}" y="${(n.fund ? subTop : y + 34) + k * 11}" text-anchor="middle">${esc(t)}</text>`).join("")}
      ${noteLines.map((t, k) => `<text class="sysmap-node-sub intmap-proc-note" x="${n.x}" y="${noteTop + k * 11}" text-anchor="middle">${esc(t)}</text>`).join("")}
      ${proc && n.ace ? `<text class="sysmap-node-status intmap-ace" x="${x + 2}" y="${y - 6}">${esc(n.ace)}</text>` : ""}
      ${n.skills && n.skills.length ? `<text class="sysmap-node-sub intmap-skill" x="${n.x}" y="${y + nh - 6}" text-anchor="middle">Skill: ${esc(n.skills[0])}</text>` : ""}
      ${doc ? `<text class="sysmap-node-status intmap-doc-tag" x="${x + 2}" y="${y - 6}">Document</text>` : ""}
      ${bridge ? `<text class="sysmap-node-status" x="${x + 8}" y="${y - 5}">Platform</text>` : ""}
      ${board ? `<text class="sysmap-node-status" x="${x + 8}" y="${y - 5}">${esc(n.status)}${n.unassigned ? '<tspan class="sysmap-node-unassigned" dx="8">Unassigned</tspan>' : ""}</text>` : ""}
      ${n.step ? stepBadge(x + nw - 4, y - 2, n.step) : ""}</g>`;
  });
  return svg + "</svg>";
}

function stepBadge(cx, cy, step) {
  return `<g class="intmap-step" aria-label="Step ${step}"><circle cx="${cx}" cy="${cy}" r="13"/><text x="${cx}" y="${cy + 5}" text-anchor="middle">${step}</text></g>`;
}

export function internalLegendHTML() {
  return `<span class="sysmap-key s-project">Project</span><span class="sysmap-key s-concept">Concept</span><span class="sysmap-key s-bridge">Bridge to the Platform map</span><span class="sysmap-key s-proc">Process step (ACE stage above it)</span>${[["onepager", "Industry one-pager"], ["pack", "Prospect pack"], ["fundcheck", "Funding prompted & eligibility check"], ["pocdraft", "POC funding draft"], ["sandbox", "Sandbox credit draft"], ["signoff", "Claim sign-off document"]].map(([k, t]) => `<span class="sysmap-key s-doc intmap-doc-key-${k}">Document: ${t}</span>`).join("")}`;
}
