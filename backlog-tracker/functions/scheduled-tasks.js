"use strict";
// Recurring scheduled tasks over MCP (ticket 6BjqQaeN0XKqfcRPYq4w, 23 Dec 2026):
//   list_scheduled_tasks (read): a project's recurring tasks, with how each run went.
//   create_scheduled_task, update_scheduled_task, pause_scheduled_task, resume_scheduled_task,
//   delete_scheduled_task (admin, as in the Scheduled panel): each logged to mcpAuditLog.
// The rules are in scheduled-tasks-core.js; the automation makes and starts the run tickets
// (scripts/run-backlog-automation.js → sweepScheduledTasks). Every time is Sydney time: no
// answer of these tools carries a UTC time.
const core = require("./scheduled-tasks-core");
const st = require("./schedule-time");
const membership = require("./project-membership");

const db = () => require("firebase-admin/firestore").getFirestore();
const COLLECTION = "scheduleSeries";
// A series the automation owns is changed in the Scheduled panel; two of them also by a tool.
const OWN_TOOL = { visibility: "set_visibility_check_schedule", "answer-engine-fixes": "set_visibility_check_schedule" };
const changedWith = (d) => (OWN_TOOL[d.kind] ? `${OWN_TOOL[d.kind]}, or the board's Scheduled panel` : "the board's Scheduled panel");
const lc = (s) => String(s || "").trim().toLowerCase();
const sydney = (ms) => (Number.isFinite(ms) ? { sydney: st.sydneyIso(ms), label: st.formatSydney(ms) } : null);
const runOut = (r) => r && { itemId: r.itemId || null, title: r.title || null, state: r.state, at: sydney(st.toMs(r.at)), reason: r.reason || null, ...(r.summary ? { summary: r.summary } : {}), ...(r.look ? { needsLook: r.look.split("\n") } : {}) };

// One series as these tools return it. A series the automation owns (the weekly check, Answer
// Engine fixes, the weekly blog post) is listed too, with where it is changed.
function taskOut(id, d, { full = true } = {}) {
  const task = core.isTask(d);
  const enabled = d.enabled !== false, paused = d.paused === true;
  const next = enabled && !paused ? st.toMs(d.nextRunAt) : NaN;
  const runs = (Array.isArray(d.runs) ? d.runs : []);
  const last = runs.find((r) => r && r.state !== "running") || null;
  return {
    seriesId: id, projectId: d.projectId || null, kind: d.kind || null, title: d.name || "", whatItDoes: d.description || "",
    ...(task && full ? { instructions: d.instructions || "" } : {}),
    runs: st.seriesOften(d), recurrence: core.recurrenceOut(d.frequency),
    ...(task ? { model: d.model || "auto", ownerEmail: d.ownerEmail || null } : {}),
    // false: at each run's time its ticket goes to the Backlog column and waits for Ready for Dev.
    autoBuild: st.seriesAutoBuild(d),
    enabled, paused,
    nextRun: sydney(next),
    nextRunLabel: !enabled ? "None, its schedule was removed" : paused ? "Paused" : Number.isFinite(next) ? st.formatSydney(next) : "Being set",
    running: runs.some((r) => r && r.state === "running"),
    lastRun: runOut(last), needsLook: st.badRun(last),
    pastRuns: runs.slice(0, 10).map(runOut),
    timeZone: st.SCHEDULE_TZ,
    changedWith: task ? "update_scheduled_task, pause_scheduled_task, resume_scheduled_task, delete_scheduled_task" : changedWith(d),
    ...(task ? { createdByEmail: d.createdByEmail || null, updatedByEmail: d.updatedByEmail || null } : {}),
  };
}

const RECURRENCE_SCHEMA = {
  type: "object",
  description: "How often it runs, in Sydney time. Every day: {unit: \"day\", time}. Weekly: {unit: \"week\", weekday, time, everyWeeks (1, 2 or 4; default 1)}. Monthly: {unit: \"month\", dayOfMonth (1 to 28), time}.",
  properties: {
    unit: { type: "string", enum: st.FREQUENCY_UNITS },
    time: { type: "string", description: "HH:MM, 24-hour, Sydney time, e.g. 07:00. Not 02:00 to 02:59, when the clocks change." },
    weekday: { type: "string", enum: st.WEEKDAYS },
    everyWeeks: { type: "integer", enum: st.FREQUENCY_WEEKS },
    dayOfMonth: { type: "integer", minimum: 1, maximum: st.MONTH_DAY_MAX },
  },
  additionalProperties: false,
};
const AUTO_BUILD_TEXT = "Auto-build when the time comes. true (the default): each run's build starts by itself at the set time. false: at that time the run's ticket appears in the Backlog column and waits for a person to click Ready for Dev; the next run is skipped while one is still waiting.";
const SERIES_ID = { type: "string", description: "The task's seriesId, from list_scheduled_tasks or list_backlog_items.scheduledTasks." };

// h: { textResult, toolError, audit, categories, suggestCategory, finalisedRefusal }
function scheduledTaskTools(h) {
  const { textResult, toolError, audit } = h;
  const col = () => db().collection(COLLECTION);

  // The task a write tool names, or {error}. Only a task made here: the automation's own series
  // have their own tool.
  async function load(seriesId, session, action) {
    const id = String(seriesId || "").trim();
    if (!id) return { error: "seriesId is needed (list_scheduled_tasks has it)." };
    const snap = await col().doc(id).get();
    if (!snap.exists) return { error: `No scheduled task with id ${id}. Call list_scheduled_tasks first. Nothing was changed.` };
    const d = snap.data() || {};
    if (!core.isTask(d)) return { error: `${d.name || id} is kept by the board's automation, not made with create_scheduled_task: change it with ${changedWith(d)}. Nothing was changed.` };
    const refused = core.changeRefusal(d, session.email, action);
    if (refused) return { error: `${refused} Nothing was changed.` };
    return { id, ref: col().doc(id), d };
  }
  async function activeCount(projectId, exceptId = null) {
    const snap = await col().where("projectId", "==", projectId).get();
    let n = 0;
    snap.forEach((doc) => { const d = doc.data() || {}; if (doc.id !== exceptId && core.isTask(d) && d.enabled !== false) n++; });
    return n;
  }
  const capText = `A project holds at most ${core.MAX_ACTIVE_PER_PROJECT} recurring tasks made here. Remove one with delete_scheduled_task first. Nothing was changed.`;
  async function save(t, fields, session, tool, detail) {
    const now = new Date();
    const next = { ...t.d, ...fields, updatedAt: now, updatedByEmail: lc(session.email) };
    await t.ref.set({ ...fields, updatedAt: now, updatedByEmail: lc(session.email) }, { merge: true });
    await audit(session, tool, { seriesId: t.id, projectId: t.d.projectId || null, ...detail });
    return next;
  }
  const nextFor = (frequency, now = Date.now()) => new Date(st.nextStart(frequency, now));
  const WITHIN = "The board's Scheduled panel shows it at once. Each run gets its ticket 24 hours before it starts.";

  return [
    {
      name: "list_scheduled_tasks",
      description: "A project's recurring scheduled tasks, exactly the recurring rows of its Scheduled panel: what each does, how often it runs, its next run, whether it is paused, and how its last runs went (pastRuns, newest first, each with its ticket). needsLook is true when the last run failed, was missed or finished with something missing, which that run's own needsLook lists (for the visibility check, each surface with no rows and why). Every time is Sydney time (an ISO time with Sydney's offset, and a label); none is UTC. Tasks made with create_scheduled_task carry their instructions, model and owner. includeRemoved also lists tasks whose schedule was removed, so one can be switched on again with update_scheduled_task. A one-off scheduled ticket is not a recurring task: list_backlog_items scheduledTasks lists those too.",
      scope: "board.read",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Which project (from list_projects)." },
          includeRemoved: { type: "boolean", description: "Also list tasks whose schedule was removed. Default false." },
        },
        required: ["projectId"], additionalProperties: false,
      },
      async run(args, session) {
        const projectId = String((args && args.projectId) || "");
        const project = await db().collection("projects").doc(projectId).get();
        if (!project.exists || !membership.canSeeProject({ id: projectId, ...project.data() }, session)) return toolError(`No project with id ${projectId}. Call list_projects first.`);
        const snap = await col().where("projectId", "==", projectId).get();
        const tasks = [];
        snap.forEach((doc) => { const d = doc.data() || {}; if (args.includeRemoved === true || d.enabled !== false) tasks.push(taskOut(doc.id, d)); });
        tasks.sort((a, b) => (a.nextRun ? a.nextRun.sydney : "9").localeCompare(b.nextRun ? b.nextRun.sydney : "9") || a.title.localeCompare(b.title));
        return textResult({ projectId, timeZone: st.SCHEDULE_TZ, count: tasks.length, tasks });
      },
    },
    {
      name: "create_scheduled_task",
      role: "admin",
      description: `ADMIN ONLY (as in the Scheduled panel, where only an admin changes a recurring task). Create a recurring scheduled task in a project, directly: no ticket has to be built first. It shows at once in that project's Scheduled panel with its next run in Sydney time. Each run is an ordinary Backlog ticket the board's automation creates 24 hours before the run and starts at the set time, with the instructions as its Outcome; it is then built, tested and shipped like any other ticket, and how it went is recorded on the task (list_scheduled_tasks, list_backlog_items scheduledTasks, the panel). recurrence: every day, every 1, 2 or 4 weeks on a weekday, or monthly on a day from 1 to ${st.MONTH_DAY_MAX}, at a Sydney time kept through daylight saving. model: standard, advanced, fable or auto (the default: the board picks per run). ownerEmail, optional, may only be your own email: the runs are then your agent tickets and use your own Routine, and only you can change the task. At most ${core.MAX_ACTIVE_PER_PROJECT} per project. Logged to mcpAuditLog under your email.`,
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string", description: "Which project (from list_projects)." },
          title: { type: "string", description: `The task's name, at most ${core.NAME_MAX} characters, e.g. "Weekly blog post".` },
          instructions: { type: "string", description: `What each run does: it becomes the Outcome of every run's ticket, so write it as you would a ticket. At most ${core.INSTRUCTIONS_MAX} characters.` },
          recurrence: RECURRENCE_SCHEMA,
          model: { type: "string", enum: core.MODELS, description: "The model every run is built on. Default auto." },
          ownerEmail: { type: "string", description: "Optional, and only your own email: the runs become your agent tickets, on your own Routine." },
          category: { type: "string", enum: h.categories, description: "Area impacted, for the run tickets. Guessed from the instructions when omitted." },
          autoBuild: { type: "boolean", description: AUTO_BUILD_TEXT },
        },
        required: ["projectId", "title", "instructions", "recurrence"], additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        const projectId = String(a.projectId || "");
        const project = await db().collection("projects").doc(projectId).get();
        if (!project.exists) return toolError(`No project with id ${projectId}. Call list_projects first.`);
        const frozen = h.finalisedRefusal(project.data(), "no scheduled task can be added to it");
        if (frozen) return toolError(frozen);
        const bad = core.nameProblem(a.title) || core.instructionsProblem(a.instructions) || core.modelProblem(a.model) || core.autoBuildProblem(a.autoBuild);
        if (bad) return toolError(`${bad} Nothing was created.`);
        const r = core.recurrenceFrom(a.recurrence);
        if (r.error) return toolError(`${r.error} Nothing was created.`);
        const owner = lc(a.ownerEmail);
        if (owner && owner !== lc(session.email)) return toolError("ownerEmail may only be your own email: a task's runs use its owner's own Routine, and nobody can spend another member's. Nothing was created.");
        if (a.category != null && !h.categories.includes(a.category)) return toolError(`category is one of: ${h.categories.join(", ")}. Nothing was created.`);
        if (await activeCount(projectId) >= core.MAX_ACTIVE_PER_PROJECT) return toolError(capText);
        const fields = core.seriesFrom({
          projectId, name: a.title, instructions: a.instructions, frequency: r.frequency, model: a.model, ownerEmail: owner || null,
          category: a.category || h.suggestCategory(String(a.instructions)), autoBuild: a.autoBuild, byEmail: session.email, now: Date.now(),
        });
        const ref = col().doc(`${core.ID_PREFIX}${col().doc().id}`);
        await ref.set(fields);
        await audit(session, "create_scheduled_task", { seriesId: ref.id, projectId, title: fields.name, runs: st.frequencyText(fields.frequency), model: fields.model || "auto", ownerEmail: fields.ownerEmail, autoBuild: fields.autoBuild });
        return textResult({ created: true, task: taskOut(ref.id, fields), note: `${WITHIN} Its first run ${fields.autoBuild ? "starts" : "is due"} ${st.formatSydney(st.toMs(fields.nextRunAt))}${fields.autoBuild ? "" : ", then waits for Ready for Dev"}.` });
      },
    },
    {
      name: "update_scheduled_task",
      role: "admin",
      description: "ADMIN ONLY. Change a recurring task made with create_scheduled_task: its title, instructions, recurrence (pass only what changes; a new unit needs its own fields), model, category or autoBuild (the upcoming run's ticket takes a new autoBuild within a few minutes, unless a person changed that ticket's own). The next run moves to the new time within a few minutes (a ticket it already has moves with it, or is withdrawn until 24 hours before the new time), unless that ticket was given another time by hand; new instructions apply from the next ticket the automation makes. enabled true switches a removed task on again (list_scheduled_tasks includeRemoved finds it). A task with an owner is changed only by that owner. Times are Sydney time. Logged to mcpAuditLog under your email.",
      scope: "board.write",
      inputSchema: {
        type: "object",
        properties: {
          seriesId: SERIES_ID,
          title: { type: "string" },
          instructions: { type: "string" },
          recurrence: RECURRENCE_SCHEMA,
          model: { type: "string", enum: core.MODELS },
          category: { type: "string", enum: h.categories },
          autoBuild: { type: "boolean", description: AUTO_BUILD_TEXT },
          enabled: { type: "boolean", description: "true switches a removed task on again. To remove one, use delete_scheduled_task." },
        },
        required: ["seriesId"], additionalProperties: false,
      },
      async run(args, session) {
        const a = args || {};
        const t = await load(a.seriesId, session, "change");
        if (t.error) return toolError(t.error);
        const fields = {};
        const off = t.d.enabled === false;
        if (a.enabled === false) return toolError("To remove a task use delete_scheduled_task. Nothing was changed.");
        if (off && a.enabled !== true) return toolError("This task's schedule was removed. Pass enabled true to switch it on again. Nothing was changed.");
        if (a.title != null) { const bad = core.nameProblem(a.title); if (bad) return toolError(`${bad} Nothing was changed.`); fields.name = String(a.title).trim(); }
        if (a.instructions != null) {
          const bad = core.instructionsProblem(a.instructions);
          if (bad) return toolError(`${bad} Nothing was changed.`);
          fields.instructions = String(a.instructions).trim();
          fields.description = st.outcomeLine(fields.instructions);
        }
        if (a.model != null) { const bad = core.modelProblem(a.model); if (bad) return toolError(`${bad} Nothing was changed.`); fields.model = core.storedModel(a.model); }
        if (a.category != null) { if (!h.categories.includes(a.category)) return toolError(`category is one of: ${h.categories.join(", ")}. Nothing was changed.`); fields.category = a.category; }
        if (a.autoBuild != null) {
          const bad = core.autoBuildProblem(a.autoBuild);
          if (bad) return toolError(`${bad} Nothing was changed.`);
          fields.autoBuild = a.autoBuild;
        }
        if (a.recurrence != null) {
          const r = core.recurrenceFrom(a.recurrence, t.d.frequency);
          if (r.error) return toolError(`${r.error} Nothing was changed.`);
          fields.frequency = r.frequency;
        }
        if (off) {
          const project = await db().collection("projects").doc(String(t.d.projectId)).get();
          const frozen = h.finalisedRefusal(project.exists ? project.data() : null, "no scheduled task can be switched on in it");
          if (frozen) return toolError(frozen);
          if (await activeCount(t.d.projectId, t.id) >= core.MAX_ACTIVE_PER_PROJECT) return toolError(capText);
          Object.assign(fields, { enabled: true, paused: false, resumedAt: new Date(), removedAt: null, removedByEmail: null });
        }
        if (!Object.keys(fields).length) return toolError("Nothing to change: pass at least one of title, instructions, recurrence, model, category, autoBuild, enabled.");
        const frequency = fields.frequency || t.d.frequency;
        if ((fields.frequency || off) && t.d.paused !== true) fields.nextRunAt = nextFor(frequency);
        // In the words of the arguments, not of the stored record.
        const ARG = { name: "title", frequency: "recurrence" };
        const changed = Object.keys(fields).filter((k) => ["name", "instructions", "model", "category", "autoBuild", "frequency", "enabled"].includes(k)).map((k) => ARG[k] || k);
        const now = await save(t, fields, session, "update_scheduled_task", { changed });
        return textResult({ updated: true, changed, task: taskOut(t.id, now), note: WITHIN });
      },
    },
    {
      name: "pause_scheduled_task",
      role: "admin",
      description: "ADMIN ONLY. Pause a recurring task made with create_scheduled_task, as the Scheduled panel's Pause does: nothing starts and no new ticket is made while it is paused, and no run counts as missed. A run already going finishes. A task with an owner is paused only by that owner. Logged to mcpAuditLog under your email.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { seriesId: SERIES_ID }, required: ["seriesId"], additionalProperties: false },
      async run(args, session) {
        const t = await load(args && args.seriesId, session, "change");
        if (t.error) return toolError(t.error);
        if (t.d.enabled === false) return toolError("This task's schedule was removed, so there is nothing to pause. Nothing was changed.");
        if (t.d.paused === true) return textResult({ paused: true, changed: false, task: taskOut(t.id, t.d), note: "It was already paused." });
        const now = await save(t, { paused: true, pausedAt: new Date(), nextRunAt: null }, session, "pause_scheduled_task", {});
        return textResult({ paused: true, changed: true, task: taskOut(t.id, now), note: "Nothing starts until it is resumed with resume_scheduled_task." });
      },
    },
    {
      name: "resume_scheduled_task",
      role: "admin",
      description: "ADMIN ONLY. Resume a paused recurring task, as the Scheduled panel's Resume does: its next run is the next time its recurrence gives (Sydney time). A run whose time passed while it was paused is not started late: it moves to that next time. A task with an owner is resumed only by that owner. Logged to mcpAuditLog under your email.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { seriesId: SERIES_ID }, required: ["seriesId"], additionalProperties: false },
      async run(args, session) {
        const t = await load(args && args.seriesId, session, "change");
        if (t.error) return toolError(t.error);
        if (t.d.enabled === false) return toolError("This task's schedule was removed. Switch it on again with update_scheduled_task enabled true. Nothing was changed.");
        if (t.d.paused !== true) return textResult({ paused: false, changed: false, task: taskOut(t.id, t.d), note: "It was not paused." });
        const now = await save(t, { paused: false, resumedAt: new Date(), nextRunAt: nextFor(t.d.frequency) }, session, "resume_scheduled_task", {});
        return textResult({ paused: false, changed: true, task: taskOut(t.id, now), note: WITHIN });
      },
    },
    {
      name: "delete_scheduled_task",
      role: "admin",
      destructive: true,
      description: "ADMIN ONLY. Remove a recurring task made with create_scheduled_task, as the Scheduled panel's Remove schedule does: it stops running, a ticket waiting for its next run is archived within a few minutes and it leaves the panel. A run already going finishes, and its past runs and their tickets are kept. Nothing is erased: update_scheduled_task enabled true switches it on again. Any admin may remove a task, its owner's included, since stopping it uses nobody's Routine. Logged to mcpAuditLog under your email.",
      scope: "board.write",
      inputSchema: { type: "object", properties: { seriesId: SERIES_ID }, required: ["seriesId"], additionalProperties: false },
      async run(args, session) {
        const t = await load(args && args.seriesId, session, "remove");
        if (t.error) return toolError(t.error);
        if (t.d.enabled === false) return textResult({ deleted: true, changed: false, task: taskOut(t.id, t.d), note: "Its schedule was already removed." });
        const now = await save(t, { enabled: false, nextRunAt: null, removedAt: new Date(), removedByEmail: lc(session.email) }, session, "delete_scheduled_task", { title: t.d.name || null });
        return textResult({ deleted: true, changed: true, task: taskOut(t.id, now), note: "A ticket waiting for its next run is archived within a few minutes. Switch it on again with update_scheduled_task enabled true." });
      },
    },
  ];
}

module.exports = { scheduledTaskTools, taskOut };
