// The Flow page and a ticket's "Time in each stage" (ticket ZLGjnoYj8TVAQkIzn6Qz).
// The figures are flow-metrics.js's; this only draws them. Every time shown is Sydney
// time. What a figure means is in its info tooltip, never in a line on the page.
// Plain ESM, no DOM, no Firebase: test/flow-metrics.test.mjs.
import { flowOf, TARGET_MINUTES, WAIT_LABELS } from "./flow-metrics.js";
import { formatMinutes } from "./rework-log.js";
import { sydneyTime } from "./card-state.js";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const info = (tip) => `<span class="material-symbols-outlined page-header-info" title="${esc(tip)}" role="img" aria-label="${esc(tip)}">info</span>`;
const DAY = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short" });
const msText = (ms) => formatMinutes(ms / 60000);
const minutesText = (m) => (m == null ? "—" : formatMinutes(m));
const percentText = (p) => (p == null ? "—" : `${p}%`);
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

// ── One ticket ────────────────────────────────────────────────────────────
function spanLine(s) {
  const when = s.to == null ? `Since ${sydneyTime(s.from)}` : `${sydneyTime(s.from)} to ${sydneyTime(s.to)}`;
  const done = !s.on;
  return `<li><span class="flow-stage">${esc(s.label)}${s.rework ? ' <span class="flow-tag">rework</span>' : ""}</span>` +
    `<span class="flow-time">${done ? "" : esc(msText(s.ms))}</span>` +
    `<span class="flow-when">${esc(done ? sydneyTime(s.from) : when)}</span>` +
    `${s.who ? `<span class="flow-who" data-on="${s.on}">${esc(s.on === "build" ? s.who : `${WAIT_LABELS[s.on]}: ${s.who.charAt(0).toLowerCase()}${s.who.slice(1)}`)}</span>` : ""}</li>`;
}
// Under a ticket's send-backs in both ticket dialogs: one line that is always there, and
// on a tap every stage with its times and who or what it waited on.
export function ticketFlowHTML(item, { expanded = false, now = Date.now() } = {}) {
  if (!item) return "";
  const f = flowOf(item, now);
  if (!f.spans.length) return "";
  const last = f.spans[f.spans.length - 1];
  const head = f.buildMs != null ? `Built in ${msText(f.buildMs)}` : `${last.label}${last.on ? ` for ${msText(last.ms)}` : ""}`;
  const waits = [f.waitPersonMs >= 60000 ? `${msText(f.waitPersonMs)} waiting on a person` : "", f.waitAutomationMs >= 60000 ? `${msText(f.waitAutomationMs)} on automation` : ""].filter(Boolean);
  const over = f.buildMs != null && f.buildMs > TARGET_MINUTES * 60000;
  return `<div class="flow-ticket"><button type="button" class="flow-toggle" aria-expanded="${expanded}">${icon("schedule")}<span class="flow-toggle-text"><b${over ? ' class="flow-over"' : ""}>${esc(head)}</b>${waits.length ? ` · ${esc(waits.join(", "))}` : ""}</span>${icon(expanded ? "expand_less" : "expand_more")}</button>` +
    (expanded ? `<ol class="flow-spans" aria-label="Time in each stage">${f.spans.map(spanLine).join("")}</ol>${f.estimated ? `<p class="flow-estimated">Estimated ${info("This ticket is from before stages were recorded, so these times are read from its comments and records. A stage that left no time is not shown.")}</p>` : ""}` : "") + "</div>";
}

// ── The page ──────────────────────────────────────────────────────────────
const TIPS = {
  median: "The middle ticket's time from Ready for Dev to Ready for Testing, for the tickets built in the last 7 days. It runs to the last time a ticket got there, so rework counts; time a tester had it in between does not.",
  p90: "Nine in ten of the tickets built in the last 7 days took this long or less from Ready for Dev to Ready for Testing.",
  within: "Tickets built in the last 7 days that took 1 hour or less from Ready for Dev to Ready for Testing.",
  first: "Tickets built in the last 7 days that were never sent back. A send-back that was not the ticket's fault does not count.",
  firstComplex: "The same, for the complex tickets: those built on Opus or Fable from the start.",
  rework: "The share of the build time in the last 7 days that was spent after a ticket had already been in Ready for Testing.",
  slowest: "The stage tickets spent the most hours in over the last 7 days, all tickets together. Tickets nobody has sent to build are not counted.",
  groups: "Tickets built in the last 7 days. Complex: built on Opus or Fable from the start, or cut into slices; the slices of one ticket count once, from the first one sent to the last one ready. Queue is the time before a build session was running. Lead time is from filing to deployed, cycle time from Ready for Dev to deployed, for the tickets deployed in the same 7 days.",
  stages: "Hours tickets spent in each stage in the last 7 days, and the middle ticket's time in it. Waits on says whether a person, the automation or the build itself had the ticket.",
  missed: "Tickets built in the last 7 days that took over 1 hour from Ready for Dev to Ready for Testing, longest first, with the part that took the most of it. Rework is named by its cause.",
  causes: "Every send-back of the last 7 days by its cause, with the time from the send-back to landing again. A ticket that has not landed again yet shows no time.",
  trend: "Each row is 7 days, ending on the day shown. The line in the bar is the 1 hour target. A dash: nothing was built, or no time was recorded.",
};
export const flowSectionTitle = (text, key) => `<h3 class="flow-title">${esc(text)} ${info(TIPS[key])}</h3>`;
const tile = (label, value, key, { bad = null, sub = "" } = {}) => `<div class="flow-tile"><p class="flow-tile-label">${esc(label)} ${info(TIPS[key])}</p><p class="flow-tile-value"${bad == null ? "" : ` data-level="${bad ? "alert" : "ok"}"`}>${esc(value)}</p>${sub ? `<p class="flow-tile-sub">${esc(sub)}</p>` : ""}</div>`;

export function flowTilesHTML(r) {
  const { all, complex, slowest } = r, over = (m) => (m == null ? null : m > r.targetMinutes);
  const firstPass = (label, tip, percent, target) => tile(label, percentText(percent), tip, { bad: percent == null ? null : percent < target, sub: `Target ${target}%` });
  return `<div class="flow-tiles">${[
    tile("Median build", minutesText(all.buildMinutes.median), "median", { bad: over(all.buildMinutes.median), sub: "Target 1 h" }),
    tile("90th percentile", minutesText(all.buildMinutes.p90), "p90", { bad: over(all.buildMinutes.p90), sub: "Target 1 h" }),
    tile("Within 1 hour", percentText(all.withinTargetPercent), "within", { sub: `${all.withinTarget} of ${plural(all.built, "ticket")}` }),
    firstPass("Right first time", "first", all.firstPassYieldPercent, r.firstPassTargets.all),
    firstPass("Complex, right first time", "firstComplex", complex.firstPassYieldPercent, r.firstPassTargets.complex),
    tile("Rework", percentText(all.reworkRatePercent), "rework", { sub: "of build time" }),
    tile("Slowest stage", slowest ? slowest.label : "—", "slowest", { sub: slowest ? `${slowest.hours} h` : "" }),
  ].join("")}</div>`;
}
const table = (cls, head, rows) => `<div class="flow-scroll"><table class="flow-table ${cls}"><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
const cells = (first, rest) => `<tr><th scope="row">${first}</th>${rest.map((c) => `<td>${c}</td>`).join("")}</tr>`;

export function flowGroupsHTML(r) {
  const head = ["Tickets", "Built", "Median", "90th percentile", "Within 1 hour", "Queue", "Right first time", "Lead time", "Lead, 90th", "Cycle time", "Cycle, 90th"];
  const row = (label, g) => cells(esc(label), [
    g.built, minutesText(g.buildMinutes.median), minutesText(g.buildMinutes.p90), percentText(g.withinTargetPercent),
    minutesText(g.queueMinutes.median), percentText(g.firstPassYieldPercent),
    minutesText(g.leadMinutes.median), minutesText(g.leadMinutes.p90), minutesText(g.cycleMinutes.median), minutesText(g.cycleMinutes.p90),
  ].map(esc));
  return table("flow-groups", head, [row("Standard", r.standard), row("Complex", r.complex), row("All", r.all)]);
}
export function flowStagesHTML(r) {
  if (!r.stages.length) return '<p class="flow-empty">No ticket was in the flow in the last 7 days.</p>';
  const most = Math.max(...r.stages.map((s) => s.hours), 0.1);
  const waits = (s) => `<span class="flow-on" data-on="${s.waitsOn}" title="${esc(s.who)}">${esc(WAIT_LABELS[s.waitsOn])}</span>`;
  const bar = (s) => `<span class="flow-bar" data-on="${s.waitsOn}" style="width:${Math.max(1, Math.round((s.hours / most) * 100))}%"></span>`;
  const noStart = (s) => (s.notStarted ? `<span class="flow-cause">${s.notStarted.hours} h: ${esc(s.notStarted.cause.charAt(0).toLowerCase() + s.notStarted.cause.slice(1))}</span>` : "");
  const total = (s) => `<span class="flow-bar-cell">${bar(s)}<span class="flow-bar-text">${s.hours} h</span></span>`;
  return table("flow-stages", ["Stage", "Waits on", "Tickets", "Total", "Median"],
    r.stages.map((s) => cells(esc(s.label) + noStart(s), [waits(s), s.tickets, total(s), esc(minutesText(s.medianMinutes))])));
}
export function flowTrendHTML(r) {
  const most = Math.max(...r.trend.map((w) => w.median || 0), r.targetMinutes) * 1.1;
  const pc = (m) => Math.round((m / most) * 1000) / 10;
  const bar = (w) => (w.median == null ? "" : `<span class="flow-bar" data-level="${w.median > r.targetMinutes ? "alert" : "ok"}" style="width:${pc(w.median)}%"></span>`);
  const track = (w) => `<span class="flow-bar-track">${bar(w)}<span class="flow-target" style="left:${pc(r.targetMinutes)}%"></span></span>`;
  const median = (w) => `<span class="flow-bar-cell">${track(w)}<span class="flow-bar-text">${esc(minutesText(w.median))}</span></span>`;
  const row = (w) => cells(esc(DAY.format(new Date(w.to))), [
    w.built, median(w), esc(minutesText(w.p90)), percentText(w.withinTargetPercent), percentText(w.firstPassYieldPercent),
    w.reworkHours == null ? "—" : `${w.reworkHours} h`,
  ]);
  return table("flow-trend", ["7 days to", "Built", "Median", "90th percentile", "Within 1 hour", "Right first time", "Rework"], r.trend.slice().reverse().map(row));
}
