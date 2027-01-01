// Team performance on the console's Dashboard (KB-DASH-2): this month's counts per project and
// per person, in the Staff Kanban tile's summary. The numbers, who is listed and their order are
// the Team performance page's own (kanban-core.js perfSummary, byPerf), so the two always agree.
// No Firebase import and no DOM: app.js hands in the Firestore functions, so
// test/kanban-dash-perf.test.mjs runs it in Node.
import { PERF_COUNTS, REACTIONS, perfMonth, perfMonthLabel, perfSummary, byPerf, cleanTeams, canonicalEmail, isAliasEmail, setPersonAliases } from "./kanban-core.js";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const nameOfRow = (m, email) => [m.firstName, m.lastName].map((x) => String(x || "").trim()).filter(Boolean).join(" ") || String(m.displayName || "").trim() || String(email).split("@")[0];

// The share of passed tickets that passed first time, in whole percent; null when none passed.
export const firstTimePct = (c) => (c.passed ? Math.round((c.firstTime / c.passed) * 100) : null);

// events: the month's kanbanPerfEvents; members: memberDirectory rows ({ email, … }); teams:
// kanbanSettings/main.projectTeams; projects: the console's; me: who is signed in, { email, name }.
// → { month, projects: [{ id, name, lead, leadName, c }], people: [{ id, name, c }] }, leaders first.
export function dashPerf({ events = [], members = [], teams = {}, projects = [], me = {}, month = perfMonth() } = {}) {
  const names = new Map(members.filter((m) => !m.disabled && !isAliasEmail(m.email)).map((m) => [m.email, nameOfRow(m, m.email)]));
  const self = canonicalEmail(me.email || "");
  if (self && !names.has(self)) names.set(self, me.name || self.split("@")[0]);
  const personName = (id) => (id ? names.get(id) || id : "Unassigned");
  const led = cleanTeams(teams);
  const sum = perfSummary(events, { people: [...names.keys()], projects: projects.filter((p) => !p.archived).map((p) => p.id) });
  const projectName = (id) => { if (!id) return "No project"; const p = projects.find((x) => x.id === id); return p ? p.name || p.id : "Removed project"; };
  const rows = (map, name) => [...map].map(([id, c]) => ({ id, name: name(id), c })).sort((a, b) => byPerf(a.c, b.c) || a.name.localeCompare(b.name));
  return {
    month,
    projects: rows(sum.projects, projectName).map((r) => { const lead = (led[r.id] || {}).lead || ""; return { ...r, lead, leadName: lead ? personName(lead) : "" }; }),
    people: rows(sum.people, personName),
  };
}

const INFO = "This month's counts, the same as on Team performance, most passed first. The bar is the share of passed tickets that passed first time, never sent back with Needs fixes. Failed: sent back with Needs fixes. Scope extended is not a fail. Credit goes to whoever moved the ticket to Ready for Testing. Updated when the Dashboard opens or is refreshed.";
const num = (key, n) => `<b data-count="${key}">${n}</b>`;
const labelOf = (key) => PERF_COUNTS.find((c) => c.key === key).label;

function cardHTML(r, rank, head, attr) {
  const { c } = r, pct = firstTimePct(c);
  const rate = pct == null ? "Nothing passed yet" : `${c.firstTime} of ${c.passed} passed first time (${pct}%)`;
  const back = (key, name) => `<span class="kb-dp-back${c[key] ? ` kb-dp-${key}` : " kb-dp-zero"}">${icon(name)}${esc(labelOf(key))} ${num(key, c[key])}</span>`;
  const reacts = REACTIONS.map((x) => `<span class="kb-dp-react${c[x.key] ? "" : " kb-dp-zero"}" title="${esc(x.hint ? `${x.label}: ${x.hint.toLowerCase()}` : x.label)}">${icon(x.icon)}<span class="visually-hidden">${esc(x.label)} </span>${num(x.key, c[x.key])}</span>`).join("");
  return `<li class="kb-dp-card" ${attr}="${esc(r.id || "none")}">`
    + `<div class="kb-dp-top"><span class="kb-dp-rank" aria-hidden="true">${rank}</span>${head}<span class="kb-dp-passed">${num("passed", c.passed)}<span>passed</span></span></div>`
    + `<div class="kb-dp-first" title="${esc(rate)}"><span>First time ${num("firstTime", c.firstTime)}</span><span class="kb-dp-bar" aria-hidden="true"><i style="width:${pct || 0}%"></i></span><span class="kb-dp-pct">${pct == null ? "—" : `${pct}%`}</span></div>`
    + `<div class="kb-dp-backs">${back("failed", "undo")}${back("scope", "add")}</div>`
    + `<div class="kb-dp-reacts">${reacts}</div></li>`;
}

// k: dashPerf(), or null while it loads; avatar(email, size) → HTML.
export function dashPerfHTML(k, { failed = false, avatar = () => "" } = {}) {
  const month = k ? k.month : perfMonth(), href = `#staff-kanban/performance?month=${month}`;
  const top = `<div class="kb-dp-head"><h4>Team performance<span class="kb-dp-month">${esc(perfMonthLabel(month))}</span></h4><button type="button" class="info-tip" data-tip="${esc(INFO)}" aria-label="About team performance">i</button>`
    + `<a class="dash-go kb-dp-open" href="${href}" data-go="${href}">Open Team performance${icon("arrow_forward")}</a></div>`;
  const wrap = (body) => `<section class="kb-dp" aria-label="Team performance">${top}${body}</section>`;
  if (failed) return wrap('<p class="dash-tip-empty" role="alert">The counts could not be loaded. Press Refresh to try again.</p>');
  if (!k) return wrap('<p class="dash-tip-empty" role="status">Loading…</p>');
  const title = (name, sub) => `<span class="kb-dp-who"><strong title="${esc(name)}">${esc(name)}</strong>${sub}</span>`;
  const projects = k.projects.map((r, i) => cardHTML(r, i + 1, title(r.name, `<span class="kb-dp-lead" data-lead>${r.lead ? `${avatar(r.lead, 16)}<span>${esc(r.leadName)}</span>` : "No lead set"}</span>`), "data-dash-project")).join("");
  const people = k.people.map((r, i) => cardHTML(r, i + 1, `${avatar(r.id, 28)}${title(r.name, "")}`, "data-dash-person")).join("");
  const group = (name, cards, none) => `<h5>${name}</h5>${cards ? `<ol class="kb-dp-cards">${cards}</ol>` : `<p class="dash-tip-empty">${none}</p>`}`;
  return wrap(group("By project", projects, "No projects yet") + group("By person", people, "Nobody yet"));
}

// What the Dashboard's Staff Kanban summary shows first: { html(), refresh() }, handed to
// mountDashboard as panelExtras.kanban. Read once per refresh, with no listener, as the Dashboard's
// other sources are. fs: Firestore's { collection, doc, getDoc, getDocs, query, where };
// changed(): redraw; now(): the time (tests).
export function createDashPerf({ db, fs, projects, me, avatar, changed = () => {}, now = () => Date.now() }) {
  let data = null, failed = false, turn = 0;
  async function refresh() {
    const mine = ++turn, month = perfMonth(now());
    const one = (col, id) => fs.getDoc(fs.doc(db, col, id)).then((s) => (s.exists() ? s.data() : null));
    try {
      const [events, members, settings, identity] = await Promise.all([
        fs.getDocs(fs.query(fs.collection(db, "kanbanPerfEvents"), fs.where("month", "==", month))).then((s) => s.docs.map((d) => d.data())),
        fs.getDocs(fs.collection(db, "memberDirectory")).then((s) => s.docs.map((d) => ({ email: d.id, ...d.data() }))),
        one("kanbanSettings", "main"),
        one("consoleConfig", "identity").catch(() => null), // not readable: no aliases
      ]);
      if (mine !== turn) return; // a later refresh has started
      if (identity) setPersonAliases(identity.personAliases);
      data = { events, members, teams: (settings || {}).projectTeams, month }; failed = false;
    } catch (err) {
      if (mine !== turn) return;
      console.warn("dashboard: team performance not read", err);
      failed = true;
    }
    changed();
  }
  return { refresh, html: () => dashPerfHTML(data && dashPerf({ ...data, projects: projects() || [], me: me() || {} }), { failed, avatar }) };
}
