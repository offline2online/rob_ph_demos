// Team performance in the Dashboard's Staff Kanban summary (KB-DASH-2, 4KYJIIGfndDzP6f1c15D).
import assert from "node:assert";
import { dashPerf, dashPerfHTML, firstTimePct, createDashPerf } from "../public/js/kanban/kanban-dash-perf.js";
import { perfSummary, setPersonAliases } from "../public/js/kanban/kanban-core.js";

const ANA = "ana@ph.example", BEN = "ben@ph.example", CY = "cy@ph.example", MONTH = "2027-01";
const ev = (o) => ({ key: "PH-1", project: "p1", person: ANA, by: CY, month: MONTH, ...o });
const events = [
  ev({ kind: "pass", firstTime: true, rating: "rocket" }), ev({ kind: "reaction", reaction: "rocket", on: "ticket" }), // one rocket
  ev({ key: "PH-2", kind: "pass", firstTime: false, rating: "pass" }), ev({ key: "PH-3", kind: "pass", firstTime: true, rating: "pass", project: "gone", person: "left@ph.example" }),
  ev({ key: "PH-4", kind: "failed", project: "", person: BEN }), ev({ key: "PH-5", kind: "scope", person: "" }),
];
const members = [{ email: ANA, firstName: "Ana", lastName: "Lopes" }, { email: BEN, displayName: "Ben <Okafor>" }, { email: CY }, { email: "off@ph.example", disabled: true }];
const projects = [{ id: "p2", name: "Zeta <b>" }, { id: "p1", name: "Menu Boards" }, { id: "old", name: "Old", archived: true }];
const input = { events, members, projects, teams: { p1: { lead: BEN, members: [ANA] } }, me: { email: CY }, month: MONTH };

{ // Same counts as the page's own sum, everyone and every project listed, leaders first.
  const k = dashPerf(input), sum = perfSummary(events, { people: [ANA, BEN, CY], projects: ["p1", "p2"] });
  for (const r of k.people) assert.deepStrictEqual(r.c, sum.people.get(r.id));
  for (const r of k.projects) assert.deepStrictEqual(r.c, sum.projects.get(r.id));
  assert.deepStrictEqual(k.people.map((r) => r.name), ["Ana Lopes", "left@ph.example", "cy", "Unassigned", "Ben <Okafor>"]);
  assert.deepStrictEqual(k.projects.map((r) => [r.name, r.leadName]), [["Menu Boards", "Ben <Okafor>"], ["Removed project", ""], ["Zeta <b>", ""], ["No project", ""]]);
  assert.strictEqual(k.people[0].c.rocket, 1, "a rating and the same person's reaction count once");
  const html = dashPerfHTML(k, { avatar: (e, n) => `<i data-av="${e}" data-size="${n}"></i>` });
  assert.ok(html.includes('data-go="#staff-kanban/performance?month=2027-01"') && html.includes("January 2027"));
  assert.ok(html.includes("No lead set") && html.includes("Zeta &lt;b&gt;") && !html.includes("<Okafor>"), "a project with no lead is shown; names are escaped");
  assert.ok(html.includes("width:50%") && html.includes("1 of 2 passed first time (50%)"));
}
{ // Nobody has done anything: zeros and a dash, never NaN.
  const html = dashPerfHTML(dashPerf({ ...input, events: [], teams: undefined }));
  assert.ok([...html.matchAll(/data-count="\w+">(\d+)</g)].every((m) => m[1] === "0") && /Ana Lopes/.test(html) && !/NaN|undefined|null/.test(html), html);
  assert.ok(dashPerfHTML(dashPerf({ month: MONTH })).includes("No projects yet"));
  assert.deepStrictEqual([firstTimePct({ passed: 0, firstTime: 0 }), firstTimePct({ passed: 3, firstTime: 2 })], [null, 67]);
}
{ // Loading, loaded, refused, then read again.
  let fail = false, redraws = 0;
  const docs = { kanbanPerfEvents: events, memberDirectory: members };
  const fs = { collection: (_, c) => c, doc: (_, c, id) => `${c}/${id}`, where: (...w) => w, query: (c, w) => { assert.deepStrictEqual(w, ["month", "==", MONTH]); return c; },
    getDocs: async (c) => { if (fail) throw new Error("permission-denied"); return { docs: docs[c].map((d) => ({ id: d.email, data: () => d })) }; },
    getDoc: async (p) => { if (p.startsWith("consoleConfig")) throw new Error("no"); return { exists: () => true, data: () => ({ projectTeams: input.teams }) }; } };
  const warn = console.warn; console.warn = () => {};
  const x = createDashPerf({ db: {}, fs, projects: () => projects, me: () => ({ email: CY }), avatar: () => "", changed: () => redraws++, now: () => Date.parse("2026-12-31T20:00:00Z") });
  assert.ok(x.html().includes("Loading…"));
  await x.refresh(); assert.ok(x.html().includes("Ana Lopes"), "1 January in Sydney is January");
  fail = true; await x.refresh(); assert.ok(x.html().includes("could not be loaded") && !x.html().includes("Ana Lopes"));
  fail = false; await x.refresh(); assert.ok(x.html().includes("Ana Lopes")); assert.strictEqual(redraws, 3);
  console.warn = warn; setPersonAliases(null);
}
console.log("kanban dash perf: ok");
