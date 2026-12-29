// The Agent Board's Scheduled panel (ticket 36KDXzYu1f8PehhD51rM, 22 Dec 2026):
// the clock icon in each project header and the side panel it opens, listing that
// project's scheduled tasks. A ticket waiting for its time lives here and not in
// the Backlog column (scheduleWaiting). The rows and every rule about them are in
// schedule-time.js, which the MCP server shares; this file draws them and turns
// the ⋮ menu into the page's own writes. app.js passes everything it needs, so
// there is no Firebase here.
//
// Address: "#scheduled/<projectId>", with "?ticket=<id>" to point at one ticket.
import { esc, tip } from "./ap-components.js";
import {
  AUTO_BUILD_LABEL, FREQUENCY_WEEKS, MONTH_DAY_MAX, WEEKDAYS, OVERNIGHT, SCHEDULE_TZ_LABEL, autoBuildText, formatSydney, nextRunText, overnightProblem, RUN_STATE_TEXT, runShown, scheduleOwnerOk, scheduleRows,
  scheduleWaiting, seriesOf, timeProblem, toMs, toSydneyInputValue, validateNewSchedule,
} from "./schedule-time.js";

export const SCHEDULED_HASH = "#scheduled/";
export const scheduledHash = (pid, ticketId = "") => `${SCHEDULED_HASH}${encodeURIComponent(pid)}${ticketId ? `?ticket=${encodeURIComponent(ticketId)}` : ""}`;
export function scheduledRoute(hash) {
  if (!String(hash || "").startsWith(SCHEDULED_HASH)) return null;
  const [path, query] = hash.slice(SCHEDULED_HASH.length).split("?");
  let projectId = "";
  try { projectId = decodeURIComponent(path || ""); } catch (_) { return null; }
  return projectId ? { projectId, ticketId: new URLSearchParams(query || "").get("ticket") || "" } : null;
}

// Two series with settings of their own: the visibility check may run every day, overnight; the fixes run
// once a week.
const CHECK = "visibility", FIXES = "answer-engine-fixes";
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
const HELP = "Tasks with a set time, in this project only. Each one says whether its build starts by itself then, or waits in Backlog for Ready for Dev. All times are Sydney time. A ticket waiting for its time is listed here, not in the Backlog column.";

// The header icon. Badge: the number of rows in the panel, amber when a task's
// latest run failed, was missed or needs a look, absent at zero.
export function scheduledButtonHTML(pid, rows, label = "") {
  const n = rows.length;
  const warn = rows.some((r) => r.warn);
  const text = n ? `${plural(n, "scheduled task")}${warn ? ". The latest run of one failed, was missed or needs a look" : ""}` : "Scheduled tasks: none yet";
  return `<button type="button" class="${label ? "btn-ghost" : "icon-btn"} sched-btn" data-project-id="${esc(pid)}" data-tip="${esc(`${text}. ${n ? "Open to see when each one runs next." : "Open to schedule a ticket."}`)}" aria-haspopup="dialog" aria-label="${esc(label ? `${label}: ${text}` : text)}">${icon("schedule")}${esc(label)}${n ? `<span class="sched-badge${warn ? " sched-badge-warn" : ""}">${n}</span>` : ""}</button>`;
}

function runLine(run) {
  const shown = runShown(run);
  const state = `<span class="sched-state sched-state-${esc(shown)}">${esc(RUN_STATE_TEXT[shown] || shown)}</span>`;
  return `${state} ${esc(formatSydney(run.at))}`;
}

// Why a run failed, was missed or needs a look: a line for each thing missing.
const why = (run) => [run.reason, ...String(run.look || "").split("\n")].filter(Boolean);

export function rowHTML(row, { can, why: refusal, only, expanded, focused, answer, now }) {
  const pills = [
    row.paused ? `<span class="ap-pill">Paused</span>` : "",
    row.running ? `<span class="ap-pill">Running now</span>` : row.starting ? `<span class="ap-pill">Starting shortly</span>` : "",
    row.flagged ? `<span class="ap-pill">Flagged</span>` : "",
  ].join("");
  const id = esc(row.id);
  const item = (act, text, extra = "") => `<button type="button" class="options-menu-item${act === "remove" ? " options-menu-item-danger" : ""}" data-act="${act}" data-row="${id}"${extra}>${esc(text)}</button>`;
  const recurring = row.kind === "recurring";
  const waiting = row.nextAt != null || row.paused;
  const menu = can
    ? [
      item("edit", recurring ? (row.seriesKind === FIXES ? "Edit day or time" : "Edit time or frequency") : waiting ? "Edit time" : "Set a new time"),
      item("run-now", "Run now", row.running || row.starting ? " disabled" : ""),
      recurring || waiting ? (row.paused ? item("hold-off", "Resume") : item("hold-on", "Pause")) : "",
      item("remove", waiting || recurring ? "Remove schedule" : "Clear from this list"),
    ].join("")
    : `<div class="options-menu-item options-menu-item-static">${esc(refusal)}</div>${only === "remove" ? item("remove", "Remove schedule") : ""}`;
  const past = row.runs.filter((r) => r.state !== "running");
  const pastHTML = recurring && past.length ? `
      <button type="button" class="sched-past-btn" data-act="past" data-row="${id}" aria-expanded="${expanded}">${icon(expanded ? "expand_less" : "expand_more")}${plural(past.length, "past run")}</button>
      ${expanded ? `<ul class="sched-past">${past.map((r) => `<li><button type="button" class="sched-link" data-act="open" data-ticket="${esc(r.itemId)}">${esc(r.title || "Open the ticket")}</button><span>${runLine(r)}</span>${(why(r).length ? why(r) : [r.summary]).filter(Boolean).map((x) => `<span class="ap-row-sub">${esc(x)}</span>`).join("")}</li>`).join("")}</ul>` : ""}` : "";
  const name = row.itemId ? `<button type="button" class="sched-link sched-name" data-act="open" data-ticket="${esc(row.itemId)}">${esc(row.title)}</button>` : `<span class="sched-name">${esc(row.title)}</span>`;
  return `<li class="sched-row${focused ? " sched-row-focus" : ""}" data-row-id="${id}">
    <div class="sched-row-head"><div class="sched-row-title">${name}${pills}</div>
      <div class="project-options"><button type="button" class="icon-btn project-options-btn sched-menu-btn" data-act="menu" aria-haspopup="true" aria-label="${esc(`Options for ${row.title}`)}">&#8942;</button><div class="project-options-menu" hidden>${menu}</div></div>
    </div>
    ${row.what ? `<p class="ap-row-sub">${esc(row.what)}</p>` : ""}
    <dl class="lead-sum-dl">
      <div class="lead-sum-row"><dt>Runs</dt><dd>${esc(row.often)}</dd></div>
      <div class="lead-sum-row"><dt>Next run</dt><dd>${esc(nextRunText(row, now))}${row.syncing ? ` <span class="ap-row-sub">Updating, within a few minutes</span>` : ""}</dd></div>
      ${row.autoBuild == null ? "" : `<div class="lead-sum-row"><dt>When due</dt><dd>${esc(autoBuildText(row.autoBuild))}${row.nextAutoBuild === row.autoBuild ? "" : `<span class="ap-row-sub sched-own">${esc(`Next run: ${autoBuildText(row.nextAutoBuild)}, as set on its ticket`)}</span>`}</dd></div>`}
      <div class="lead-sum-row"><dt>Last run</dt><dd>${row.lastRun ? `${runLine(row.lastRun)}${why(row.lastRun).map((x) => `<span class="sched-reason">${esc(x)}</span>`).join("")}` : "Not run yet"}</dd></div>
    </dl>
    ${answer ? `<p class="sched-flag">${esc(answer.line)}${answer.canAnswer ? ` <button type="button" class="btn-ghost" data-act="answer" data-ticket="${esc(row.itemId)}">Answer</button>` : ""}</p>` : ""}
    ${pastHTML}
  </li>`;
}

// deps: { items(), series(), projects(), projectsLoaded(), me(), isAdmin(), canEdit(), fireBlock(item), flagLine(item),
//   saveTicket(id, patch), saveSeries(id, patch), serverTime(), openTicket(id), answerTicket(id), schedulable(pid), columnLabel(item),
//   dialog, alert, confirm, toggleMenu(btn), closeMenus(), onClose() }
export function createSchedulePanel(deps) {
  const backdrop = document.getElementById("sched-backdrop");
  const body = document.getElementById("sched-body");
  const titleEl = document.getElementById("sched-project");
  const expanded = new Set();
  let pid = null;
  let focusId = "";
  let last = "";

  const rowsFor = (projectId, now = Date.now()) => scheduleRows(projectId, deps.items(), deps.series(), now);
  const itemOf = (id) => deps.items().find((i) => i.id === id);

  // The existing rule on who may schedule: an agent ticket's owner; for any other
  // ticket whoever may edit it. A recurring task's tickets are nobody's, so an admin.
  function permission(row) {
    if (!deps.canEdit()) return { can: false, why: "You can look, but not change this board." };
    if (row.removed) return { can: false, why: "Its schedule was removed. This ticket is archived within a few minutes." };
    if (row.kind === "recurring") {
      if (!deps.isAdmin()) return { can: false, why: "Only an admin can change a recurring task." };
      // A task with an owner runs on that owner's Routine: theirs to change, any admin's to stop.
      if (!scheduleOwnerOk(row, deps.me())) return { can: false, only: "remove", why: `Only ${row.ownerEmail} can change this task: its runs use their own Routine. You can still remove it.` };
      return { can: true, why: "" };
    }
    return { can: scheduleOwnerOk(row, deps.me()), why: `Only ${row.ownerEmail} can change this agent ticket's schedule, as only they can start it.` };
  }

  // A ticket that already started: its card's clock icon opens the panel on this line.
  function startedLine(rows) {
    const item = focusId && !rows.some((r) => r.itemId === focusId || r.runs.some((x) => x.itemId === focusId)) ? itemOf(focusId) : null;
    if (!item) return "";
    const run = item.scheduledRun;
    if (!run) return seriesOf(item, deps.series()) ? "" : `<p class="sched-started">${esc(item.title)}: not scheduled any more.</p>`;
    if (run.state === "ready" && (item.status || "backlog") === "backlog") {
      return `<div class="sched-started"><button type="button" class="sched-link sched-name" data-act="open" data-ticket="${esc(item.id)}">${esc(item.title)}</button>
      <span>It was due ${esc(formatSydney(toMs(run.at)))} and is now in Backlog. Click Ready for Dev to start the build.</span></div>`;
    }
    return `<div class="sched-started"><button type="button" class="sched-link sched-name" data-act="open" data-ticket="${esc(item.id)}">${esc(item.title)}</button>
      <span>Runs once. It was set for ${esc(formatSydney(toMs(run.at)))}${run.by ? ` by ${esc(run.by)}` : ""}${run.state === "started" ? " and has started" : ""}. It is now in ${esc(deps.columnLabel(item))}.</span></div>`;
  }

  function render() {
    if (pid == null) return;
    const now = Date.now();
    const project = deps.projects().find((p) => p.id === pid);
    titleEl.textContent = project ? project.name : "";
    let html;
    if (!project) html = `<p class="sched-empty">${deps.projectsLoaded() ? "This project is not on your board." : "Loading…"}</p>`;
    else {
      const rows = rowsFor(pid, now);
      const isFocus = (r) => !!focusId && (r.itemId === focusId || r.runs.some((x) => x.itemId === focusId));
      html = startedLine(rows)
        + (rows.length ? `<ul class="sched-list">${rows.map((r) => {
          const item = r.flagged ? itemOf(r.itemId) : null;
          return rowHTML(r, { ...permission(r), expanded: expanded.has(r.id), focused: isFocus(r), answer: item ? deps.flagLine(item) : null, now });
        }).join("")}</ul>` : `<p class="sched-empty">Nothing is scheduled in this project.</p>`)
        + (deps.canEdit() ? `<button type="button" class="btn-ghost sched-add" data-act="add">${icon("add")}Schedule a ticket</button>` : "");
    }
    // Only when something changed, so an open menu survives the board's other updates.
    if (html === last) return;
    last = html;
    body.innerHTML = html;
  }

  function open(projectId, ticketId = "") {
    const fresh = pid !== projectId || backdrop.hidden;
    pid = projectId;
    if (ticketId !== focusId) last = "";
    focusId = ticketId;
    if (fresh) last = "";
    render();
    backdrop.hidden = false;
    if (fresh) document.getElementById("sched-close").focus({ preventScroll: true });
    const at = body.querySelector(".sched-row-focus, .sched-started");
    if (at) at.scrollIntoView({ block: "nearest" });
  }
  function close({ silent = false } = {}) {
    if (backdrop.hidden) return;
    const was = pid;
    backdrop.hidden = true;
    pid = null; focusId = "";
    if (silent) return;
    deps.onClose();
    const btn = document.querySelector(`.sched-btn[data-project-id="${CSS.escape(was)}"]`);
    if (btn) btn.focus({ preventScroll: true });
  }

  // A time and its auto-build setting are saved together, so neither is left over from an earlier schedule.
  const oneOffPatch = (ms, autoBuild) => ({ scheduledBuildAt: new Date(ms), scheduledBuildBy: deps.me(), schedulePaused: false, autoBuild });
  const autoField = (value, recurring = false) => ({
    id: "autoBuild", label: AUTO_BUILD_LABEL, type: "switch", value,
    hint: recurring ? "On: each run's build starts by itself. Off: each run's ticket appears in Backlog at its time and waits for Ready for Dev."
      : "On: the build starts by itself. Off: the ticket appears in Backlog at that time and waits for Ready for Dev.",
  });
  const timeField = (value) => ({ id: "at", label: `Start at (${SCHEDULE_TZ_LABEL})`, type: "datetime-local", value });
  const seriesPatch = (patch) => ({ ...patch, updatedAt: deps.serverTime(), updatedByEmail: deps.me() });

  // → {ms, autoBuild} or null; ms null when the time is unchanged (only the setting changed).
  // No switch (`fixed`) on a run of the board's own tasks.
  async function askTime(title, message, value, autoBuild, { keep = false, fixed = false } = {}) {
    const v = await deps.dialog({ title, message, fields: [timeField(value), ...(fixed ? [] : [autoField(autoBuild)])], okLabel: "Save" });
    if (!v) return null;
    const on = fixed ? true : v.autoBuild;
    if (keep && v.at === value) return { ms: null, autoBuild: on };
    const r = validateNewSchedule(v.at);
    if (r.error) { await deps.alert(r.error); return null; }
    return { ms: r.ms, autoBuild: on };
  }

  async function add() {
    const list = deps.schedulable(pid);
    if (!list.length) { await deps.alert("There is no Backlog ticket here you can schedule. Add one with + New backlog item first."); return; }
    const v = await deps.dialog({
      title: "Schedule a ticket", message: "It waits here until this time.",
      fields: [{ id: "ticket", label: "Backlog ticket", type: "select", options: list.map((i) => ({ value: i.id, label: i.title })) }, timeField(""), autoField(true)], okLabel: "Schedule",
    });
    if (!v) return;
    const r = validateNewSchedule(v.at);
    if (r.error) { await deps.alert(r.error); return; }
    await deps.saveTicket(v.ticket, oneOffPatch(r.ms, v.autoBuild));
  }

  // A recurring task's own setting; the board's own series have none, so no switch.
  const seriesAutoField = (row) => (row.autoBuildFixed ? [] : [autoField(row.autoBuild, true)]);
  const seriesAuto = (row, v) => (row.autoBuildFixed || v.autoBuild === row.autoBuild ? {} : { autoBuild: v.autoBuild });

  async function editSeries(row) {
    const f = row.frequency, check = row.seriesKind === CHECK, fixes = row.seriesKind === FIXES;
    if (!check && (f.unit === "day" || f.unit === "month")) { await editDayOrMonth(row); return; }
    const daily = (v) => check && v.every === "day";
    const v = await deps.dialog({
      title: fixes ? "Edit day or time" : "Edit time or frequency", message: `${row.title}. The upcoming run moves within a few minutes, unless its own ticket was given another time by hand.`, okLabel: "Save",
      fields: [
        ...(fixes ? [] : [{ id: "every", label: "How often", type: "select", value: check && f.unit === "day" ? "day" : String(f.every),
          options: [...(check ? [{ value: "day", label: "Every day, overnight" }] : []), ...FREQUENCY_WEEKS.map((n) => ({ value: String(n), label: n === 1 ? "Every week" : `Every ${n} weeks` }))],
          // A night time to start from, when every day is picked and the time is a daytime one.
          ...(check ? { fills: { id: "time", with: { day: f.unit === "day" ? f.time : OVERNIGHT.time, ...Object.fromEntries(FREQUENCY_WEEKS.map((n) => [String(n), f.unit === "day" ? "06:40" : f.time])) } } } : {}) }]),
        { id: "weekday", label: "Day", type: "select", value: f.weekday, options: WEEKDAYS.slice(1).concat(WEEKDAYS[0]).map((d) => ({ value: d, label: d[0].toUpperCase() + d.slice(1) })), showWhen: (r) => !daily(r) },
        { id: "time", label: `Time (${SCHEDULE_TZ_LABEL})`, type: "time", value: f.time, problem: (t, r) => (daily(r) ? overnightProblem : timeProblem)(String(t || "").slice(0, 5)) },
        ...seriesAutoField(row),
      ],
    });
    if (!v) return;
    const time = String(v.time || "").slice(0, 5);
    // The weekday is kept for the day it goes back to a week.
    const frequency = daily(v) ? { every: 1, weekday: f.weekday, time, unit: "day" } : { every: fixes ? 1 : Number(v.every), weekday: v.weekday, time, ...(f.unit === "day" ? { unit: "week" } : f.unit ? { unit: f.unit } : {}) };
    await deps.saveSeries(row.seriesId, seriesPatch({ frequency, ...seriesAuto(row, v) }));
  }

  // A task that runs every day has one setting, its time; a monthly one also its day of the month.
  async function editDayOrMonth(row) {
    const f = row.frequency;
    const monthly = f.unit === "month";
    const v = await deps.dialog({
      title: monthly ? "Edit day or time" : "Edit time", message: `${row.title}. The upcoming run moves within a few minutes, unless its own ticket was given another time by hand.`, okLabel: "Save",
      fields: [
        ...(monthly ? [{ id: "day", label: "Day of the month", type: "select", value: String(f.dayOfMonth), options: Array.from({ length: MONTH_DAY_MAX }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })) }] : []),
        { id: "time", label: `Time (${SCHEDULE_TZ_LABEL})`, type: "time", value: f.time },
        ...seriesAutoField(row),
      ],
    });
    if (!v) return;
    const time = String(v.time || "").slice(0, 5);
    const bad = timeProblem(time);
    if (bad) { await deps.alert(bad); return; }
    await deps.saveSeries(row.seriesId, seriesPatch({ frequency: { ...f, time, ...(monthly ? { dayOfMonth: Number(v.day) } : {}) }, ...seriesAuto(row, v) }));
  }

  async function act(name, row) {
    const allowed = permission(row);
    if (!allowed.can && allowed.only !== name) return;
    const recurring = row.kind === "recurring";
    if (name === "edit") {
      if (recurring) { await editSeries(row); return; }
      const scheduled = row.nextAt != null;
      const v = await askTime(scheduled || row.paused ? "Edit time" : "Set a new time", `${row.title}${row.paused ? ". Saving a time also resumes it." : ""}`, toSydneyInputValue(row.nextAt || row.heldAt || NaN), row.autoBuild !== false, { keep: scheduled, fixed: row.autoBuildFixed });
      if (!v) return;
      if (v.ms != null) await deps.saveTicket(row.itemId, oneOffPatch(v.ms, v.autoBuild));
      else if (v.autoBuild !== row.autoBuild) await deps.saveTicket(row.itemId, { autoBuild: v.autoBuild, scheduledBuildBy: deps.me() });
    } else if (name === "run-now") {
      if (recurring) {
        if (!await deps.confirm(`Start one extra run of "${row.title}" now? The next scheduled run stays as it is.`, { title: "Run now", okLabel: "Run now" })) return;
        await deps.saveSeries(row.seriesId, seriesPatch({ runNowRequestedAt: deps.serverTime() }));
        return;
      }
      const item = itemOf(row.itemId);
      const block = item && deps.fireBlock(item);
      if (block) { await deps.alert(block.message); return; }
      if (row.flagged) { await deps.alert("This ticket is flagged, so it can't start yet. Answer or clear the flag first."); return; }
      if (!await deps.confirm(`Start "${row.title}" now instead of at its scheduled time? It starts within a few minutes.`, { title: "Run now", okLabel: "Run now" })) return;
      // The same path as any scheduled start, so it can only start once. Auto-build on: the click asks for the build.
      await deps.saveTicket(row.itemId, oneOffPatch(Date.now(), true));
    } else if (name === "hold-on") {
      if (recurring) await deps.saveSeries(row.seriesId, seriesPatch({ paused: true, pausedAt: deps.serverTime() }));
      else await deps.saveTicket(row.itemId, { schedulePaused: true, scheduledBuildBy: deps.me() });
    } else if (name === "hold-off") {
      if (recurring) { await deps.saveSeries(row.seriesId, seriesPatch({ paused: false, resumedAt: deps.serverTime() })); return; }
      if (row.heldAt > Date.now()) { await deps.saveTicket(row.itemId, oneOffPatch(row.heldAt, row.autoBuild !== false)); return; }
      const v = await askTime("Resume", `${row.title}. Its time passed while it was paused, so pick a new one.`, "", row.autoBuild !== false, { fixed: row.autoBuildFixed });
      if (v) await deps.saveTicket(row.itemId, oneOffPatch(v.ms, v.autoBuild));
    } else if (name === "remove") {
      if (recurring) {
        if (!await deps.confirm(`Remove the schedule of "${row.title}"? It stops running, its upcoming ticket is archived and it leaves this list. A run already going finishes. An admin's agent can switch it on again.`, { title: "Remove schedule", okLabel: "Remove", danger: true })) return;
        await deps.saveSeries(row.seriesId, seriesPatch({ enabled: false }));
        return;
      }
      if (row.nextAt == null && !row.paused) { await deps.saveTicket(row.itemId, { scheduledRun: null }); return; }
      if (!await deps.confirm(`Remove the schedule of "${row.title}"? The ticket goes back to Backlog.`, { title: "Remove schedule", okLabel: "Remove", danger: true })) return;
      await deps.saveTicket(row.itemId, { scheduledBuildAt: null, scheduledBuildBy: null, schedulePaused: false, autoBuild: null });
    }
  }

  body.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn || btn.disabled) return;
    const name = btn.dataset.act;
    if (name === "menu") { deps.toggleMenu(btn); return; }
    deps.closeMenus();
    if (name === "open") { deps.openTicket(btn.dataset.ticket); return; }
    if (name === "answer") { deps.answerTicket(btn.dataset.ticket); return; }
    if (name === "past") {
      const id = btn.dataset.row;
      if (expanded.has(id)) expanded.delete(id); else expanded.add(id);
      render();
      const again = body.querySelector(`[data-act="past"][data-row="${CSS.escape(id)}"]`);
      if (again) again.focus({ preventScroll: true });
      return;
    }
    try {
      if (name === "add") { await add(); return; }
      const row = rowsFor(pid).find((r) => r.id === btn.dataset.row);
      if (row) await act(name, row);
    } catch (err) {
      console.warn("backlog-tracker: schedule change", err);
      await deps.alert("That change was not saved. Check your connection and that you may change this ticket, then try again.");
    }
  });
  document.getElementById("sched-close").addEventListener("click", () => close());
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  // Capture: a dialog or ticket opened over the panel takes its own Escape first.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || backdrop.hidden) return;
    if ([...document.querySelectorAll(".modal-backdrop:not([hidden])")].some((b) => b !== backdrop)) return;
    if (body.querySelector(".project-options-menu:not([hidden])")) { deps.closeMenus(); return; }
    close();
  }, true);
  document.getElementById("sched-title").insertAdjacentHTML("beforeend", tip(HELP, "About scheduled tasks"));

  return { open, close, render, rowsFor, isOpen: () => !backdrop.hidden, projectId: () => pid, waiting: scheduleWaiting };
}
