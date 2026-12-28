"use strict";
// The weekly blog post, as a ticket that schedules itself (ticket
// lwxXgb1dPU9d3v2Yifrj, 23 Dec 2026).
//
// One ticket in PROJECT_ID (PH Website) runs per week: Mondays 10:00 am Sydney time
// unless its series record, scheduleSeries/weekly-blog, says otherwise. It is the
// same kind of record as the weekly visibility check's (functions/weekly-visibility.js),
// so the Scheduled panel shows it, and an admin changes its time, pauses it, removes
// it or runs it now there. The post goes live at 7:00 am Sydney on the Tuesday after
// the run's start (PUBLISH), and only if it was approved before then.
//
// A run has two steps, each one session, on the same ticket:
//   1. draft   (weeklyCheck.state "open"): scan the news, pick the topic, write the
//      post as a WordPress DRAFT carrying the publish time, write the LinkedIn copy,
//      raise ONE approval ticket on Staff Kanban. The session reports
//      weeklyCheck.report. A draft never publishes by itself.
//   2. publish (state "approved"): started by the automation only once it reads the
//      approval on that Staff Kanban ticket, and only before the publish time. The
//      session schedules the post and reports weeklyCheck.publish.
// Between the two the ticket waits (state "awaiting-approval"). At the publish time
// without an approval the run ends "not-approved": the post stays a draft, and a
// later approval publishes nothing by itself. So the gate fails closed: no session,
// no approval or a dead automation all leave a draft.
//
// The automation (scripts/run-backlog-automation.js → sweepWeeklyBlog) keeps the
// chain: it settles each run, creates the next ticket and never relies on the session
// to do so. This run changes content on the site, not code: no patch, no train.
//
// A run's ticket exists only from 24 hours before its start (st.seriesTicketDue, the rule of
// every recurring task; ticket xiu0ADsPwCrGYTjnLMb3, 24 Dec 2026). Until then the run is a time
// on the series record (nextRunAt, no nextItemId), which the Scheduled panel shows. A ticket
// found waiting further ahead is withdrawn: archived as "cancelled" with withdrawnAt, neither a
// run nor a missed one. The SAME ticket comes back a day before the next run (reviveFor), so
// its comments and agent context (a prepared draft, say) never move and cannot be lost.
//
// backlogItems.weeklyCheck (a pipeline field) on these tickets:
//   { kind: "blog", extra (a "Run now" run), at (the planned start), dueAt, startedAt,
//     state: "open" | "awaiting-approval" | "approved" | "completed" | "not-approved" | "missed" | "cancelled",
//     report:  { postId, postTitle, previewUrl, kanbanKey, linkedinUrl, topic }   ← the draft session
//     publish: { postStatus: "future" | "publish" | "draft", link, reason }       ← the publish session
//     publishAt, approvedAt, missedReason, settledAt,                              ← the automation
//     withdrawnAt }  set while a "cancelled" ticket is only withdrawn, null once it is back
//
// Pure: no Firebase, no clock of its own. Tests: test/weekly-blog.test.js.
const st = require("./schedule-time");
const usageLimits = require("./usage-limits");
const { statePath } = require("./ticket-context");
const { BUILD_CEILING_MS } = require("./notify-routine");

const KIND = "blog";
const PROJECT_ID = "ezm0maxN6hmtogaW5M2P"; // PH Website
const SERIES_ID = "weekly-blog"; // scheduleSeries/{this}
const SERIES_NAME = "Weekly blog post";
const SERIES_DESCRIPTION = "Scans the week's industry news, drafts the blog post and its LinkedIn copy, and raises one approval on Staff Kanban. The post goes live at 7:00 am Tuesday, Sydney time, only if approved before then.";
const DEFAULT_FREQUENCY = { every: 1, weekday: "monday", time: "10:00" };
// When the post goes live: the first of these after the run's planned start.
const PUBLISH = { every: 1, weekday: "tuesday", time: "07:00" };
const RUNS_KEPT = 60;
const RUN_DEADLINE_MS = st.SCHEDULE_STALE_MS;

const OPEN_STATES = ["open", "awaiting-approval", "approved"];
const isBlog = (item) => !!(item && item.weeklyCheck && item.weeklyCheck.kind === KIND);
const stateOf = (c) => c.weeklyCheck.state || "open";
const isOpen = (c) => OPEN_STATES.includes(stateOf(c));
const isRegular = (c) => !c.weeklyCheck.extra;
const lastStartAt = (c) => st.toMs(c.lastFire && c.lastFire.sessionId ? c.lastFire.at : null);
const firstStartAt = (c) => st.toMs(c.weeklyCheck.startedAt) || lastStartAt(c);
const hasStarted = (c) => !!firstStartAt(c);
// Archived only because its run was over 24 hours away: it comes back for the next run.
const isWithdrawn = (c) => isBlog(c) && isRegular(c) && stateOf(c) === "cancelled" && !!st.toMs(c.weeklyCheck.withdrawnAt) && !hasStarted(c);
const isFlagged = (c) => !!(c.blocked && c.blocked.reason);
const dueAt = (c) => Math.max(...[c.weeklyCheck.at, c.weeklyCheck.dueAt, c.scheduledBuildAt].map((t) => st.toMs(t) || 0));
// The go-live time of this run's post: fixed once the automation has stored it.
const publishAtOf = (c) => st.toMs(c.weeklyCheck.publishAt) || st.nextStart(PUBLISH, dueAt(c));
const gmt = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function settingsFrom(series) {
  const d = series || {};
  const f = d.frequency || {};
  // normaliseFrequency falls back to the visibility check's time; this series has its own.
  const frequency = st.normaliseFrequency({ every: f.every, weekday: f.weekday || DEFAULT_FREQUENCY.weekday, time: st.timeProblem(f.time) ? DEFAULT_FREQUENCY.time : f.time });
  return { enabled: d.enabled !== false, paused: d.paused === true, resumedAt: d.resumedAt || null, ...frequency };
}
function seriesFrom(now) {
  const stamp = new Date(now);
  return {
    projectId: PROJECT_ID, kind: KIND, name: SERIES_NAME, description: SERIES_DESCRIPTION,
    frequency: { ...DEFAULT_FREQUENCY }, enabled: true, paused: false, pausedAt: null, resumedAt: null,
    runNowRequestedAt: null, runNowHandledAt: null, nextItemId: null, nextRunAt: null, runs: [],
    createdAt: stamp, updatedAt: stamp, updatedByEmail: null, syncedAt: null,
  };
}

// The session's own report, if it belongs to the latest fire (as in weekly-visibility.js).
function reported(c) {
  const bs = c.buildSession || {};
  if (bs.status !== "done" && bs.status !== "error") return null;
  const at = Math.max(st.toMs(bs.reportedAt) || 0, st.toMs(bs.finishedAt) || 0);
  return at >= (lastStartAt(c) || 0) && !usageLimits.limitFromReport(c) ? bs : null;
}
const errorText = (bs) => `the run stopped with an error${bs.errorMessage ? `: ${String(bs.errorMessage).slice(0, 300)}` : ""}`;

// What the draft session must hand back before anything can be approved.
function reportProblem(report) {
  const r = report || {};
  if (!Number.isInteger(Number(r.postId)) || Number(r.postId) <= 0) return "the run reported no WordPress draft";
  if (!/^PH-\d+$/i.test(String(r.kanbanKey || "").trim())) return "the run reported no Staff Kanban approval ticket";
  return "";
}

// Is this run's Staff Kanban ticket approved? `task` is kanbanTasks/{key} (null when
// it does not exist), `plan` is kanban-core's approvalPlan(task). The ticket must be
// an approval ticket made after this run started, so a run can never be released by
// pointing at some older, already approved ticket.
function approvalOf(c, task, { isApprovalTicket, approvalPlan }) {
  if (!task) return { approved: false, why: "its approval ticket no longer exists" };
  if (!isApprovalTicket(task)) return { approved: false, why: "its Staff Kanban ticket is not an approval ticket" };
  const made = st.toMs(task.createdAt);
  if (!(made >= (firstStartAt(c) || Infinity))) return { approved: false, why: "its Staff Kanban ticket was not made by this run" };
  return { approved: approvalPlan(task).approved === true, why: "" };
}

// What to do with one open ticket. `approval`: approvalOf() for a ticket awaiting approval.
//   null | {action:"await"} | {action:"publish"} | {action:"finish"}
//   | {action:"not-approved", reason} | {action:"missed", reason}
function runOutcome(c, now, approval = null) {
  if (c.status === "archived") return { action: "missed", reason: "its ticket was archived before the run finished" };
  if ((c.status || "backlog") !== "backlog") return { action: "missed", reason: "its ticket was moved out of Backlog before the run finished" };
  const state = stateOf(c);
  const publishAt = publishAtOf(c);
  const when = st.formatSydney(publishAt);
  if (state === "awaiting-approval") {
    if (now >= publishAt) return { action: "not-approved", reason: `it was not approved before ${when}${approval && approval.why ? ` (${approval.why})` : ""}` };
    return approval && approval.approved ? { action: "publish" } : null;
  }
  const bs = reported(c);
  if (state === "approved") {
    // Only a report from the publish session counts: the draft session's is older than the approval.
    const mine = bs && (lastStartAt(c) || 0) >= (st.toMs(c.weeklyCheck.approvedAt) || 0) ? bs : null;
    if (mine && mine.status === "done") {
      const p = c.weeklyCheck.publish || {};
      if (p.postStatus === "future" || p.postStatus === "publish") return { action: "finish" };
      return { action: "missed", reason: `it was approved, but the post was not scheduled${p.reason ? `: ${String(p.reason).slice(0, 300)}` : ""}` };
    }
    if (mine) return { action: "missed", reason: `it was approved, but ${errorText(mine)}` };
    if (now > publishAt + BUILD_CEILING_MS) return { action: "missed", reason: "it was approved, but the step that schedules the post did not finish" };
    return null;
  }
  // The draft step.
  if (bs && bs.status === "done") {
    const bad = reportProblem(c.weeklyCheck.report);
    return bad ? { action: "missed", reason: bad } : { action: "await" };
  }
  if (bs) return { action: "missed", reason: errorText(bs) };
  const started = hasStarted(c);
  // A draft not begun by its own publish time has nothing to approve.
  const deadline = started ? Math.max(dueAt(c) + RUN_DEADLINE_MS, (st.toMs(c.weeklyCheck.startedAt) || 0) + BUILD_CEILING_MS) : Math.min(dueAt(c) + RUN_DEADLINE_MS, publishAt);
  if (now <= deadline) return null;
  if (isFlagged(c)) return { action: "missed", reason: `the ticket was flagged (${c.blocked.reason}) past its time` };
  if (c.usageLimit || usageLimits.limitFromReport(c)) return { action: "missed", reason: "a Claude usage limit stopped it past its time" };
  return { action: "missed", reason: started ? "the run started but did not finish within 24 hours" : `the run did not start before ${when}` };
}

const longDate = (ms) => st.formatSydney(ms).replace(/^\w+ /, "").replace(/,.*$/, "");
// Named for the day the post goes live.
function titleFor(at, extra = false) { return `${SERIES_NAME}: ${extra ? "extra run, " : ""}for ${longDate(st.nextStart(PUBLISH, at))}`; }
function idFor(at, taken = new Set()) {
  const base = `weekly-blog-${st.sydneyDay(at)}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

// No file paths or code names in the Outcome: the build order would queue other tickets behind it.
function descFor() {
  return `## Outcome
This week's blog post for personalisationhub.com is drafted from the latest industry news and goes live at 7:00 am Tuesday, Sydney time, only if it is approved before then. The run first scans the news in retail media, digital signage, omnichannel personalisation and the wider retail and technology industry, uses the latest weekly search and AI visibility check, and records the shortlist and why the chosen topic won as a comment here. It writes the post in Rob's voice under the blog's rules as a WordPress draft, with its LinkedIn copy, and raises one approval ticket on Staff Kanban with every item as a link. This ticket changes content, not code: it has no patch and no deployment, and it closes itself. The next run's ticket is created automatically, 24 hours before its start.

## Test steps
1. After the run, this ticket has a comment with the news shortlist and the chosen topic, and a comment with the LinkedIn copy.
2. Staff Kanban has one approval ticket for the account owner with links to the post preview (opens signed out) and the LinkedIn copy, due before 7:00 am Tuesday. The post is a draft dated 7:00 am Tuesday, comments closed.
3. Approved before 7:00 am Tuesday: the post is scheduled and goes live at 7:00 am. Not approved: it stays a draft and this ticket says so.
4. The Scheduled panel shows the next run's time; its ticket appears 24 hours before that, and never more than one is upcoming.

## Dependencies
None

## Spec reference
The routine instructions, "The weekly blog run".`;
}

const missedTextFor = (missed) => (missed ? `The last ${missed.count > 1 ? `${missed.count} weekly blog posts were` : "weekly blog post was"} not published. Latest reason: ${missed.reason.replace(/\.$/, "")}.` : null);
function ticketFor({ at, extraFor = null, missed = null, taken, now }) {
  const stamp = new Date(now);
  const missedText = missedTextFor(missed);
  return {
    id: extraFor ? `weekly-blog-now-${extraFor}` : idFor(at, taken),
    fields: {
      projectId: PROJECT_ID, title: titleFor(at, !!extraFor), desc: descFor(),
      type: "feature", status: "backlog", category: "PH Website",
      model: "standard", modelAuto: false,
      scheduledBuildAt: new Date(at), scheduledBuildBy: null,
      scheduleSeriesId: SERIES_ID,
      weeklyCheck: { kind: KIND, ...(extraFor ? { extra: true } : {}), at: new Date(at), state: "open" },
      ...(missed ? { startNotice: { kind: "weekly-missed", text: missedText, at: stamp }, notes: [{ author: "backlog-automation", text: missedText, at: stamp.toISOString() }] } : {}),
      createdByEmail: "backlog-automation", createdVia: "automation", createdAt: stamp, updatedAt: stamp,
    },
  };
}

// A withdrawn ticket brought back for the run at `at`: the fields to write (weeklyCheck's
// apart, each on its own path) and the comments that say so.
function reviveFor({ card, at, missed = null, now }) {
  const stamp = new Date(now);
  const text = missedTextFor(missed);
  const had = card.startNotice && card.startNotice.kind === "weekly-missed" ? card.startNotice : null;
  return {
    card,
    weeklyCheck: { at: new Date(at), state: "open", withdrawnAt: null, settledAt: null, dueAt: null },
    fields: {
      status: "backlog", archivedAt: null, title: titleFor(at), scheduledBuildAt: new Date(at), scheduledBuildBy: null,
      ...(text ? { startNotice: { kind: "weekly-missed", text, at: stamp } } : had ? { startNotice: null } : {}),
    },
    notes: [`This run's ticket is back for its start (${st.formatSydney(at)}), with its earlier comments and context.`, ...(text && !(had && had.text === text) ? [text] : [])],
  };
}
const withdrawComment = (at) => `Withdrawn until 24 hours before the run (${st.formatSydney(at)}). It comes back then with its comments and context. This is not a missed week.`;

const lastPlanned = (cards) => Math.max(0, ...cards.filter((c) => isBlog(c) && isRegular(c) && stateOf(c) !== "cancelled").map((c) => st.toMs(c.weeklyCheck.at) || 0));

// Everything one sweep does. `cards`: every ticket of this kind, archived ones
// included. `approvals`: Map of ticket id → approvalOf() for tickets awaiting approval.
//   settle:  [{card, action: "finish" | "not-approved" | "missed", reason}]
//   await:   [{card}]  the draft is in and its approval ticket is up
//   publish: [{card}]  approved in time: start the step that schedules the post
//   cancel / hold / move: as in weekly-visibility.js, for a run that has not started
//   withdraw: [{card, at}]  waits more than 24 hours ahead of its start `at`; it comes back
//             a day before (nextTicket). Never a flagged ticket, a paused task's or one a
//             person gave another time.
//   needsNext: true when no regular run is waiting for its start. Its ticket is made, or
//             brought back, once nextDue() says that start is within 24 hours.
// Pausing or removing the series never stops a run that has started: a draft that is
// approved in time is still published.
function sweepPlan(cards, settings, now, approvals = new Map()) {
  const open = (cards || []).filter((c) => isBlog(c) && isOpen(c));
  const out = { settle: [], await: [], publish: [], cancel: [], withdraw: [], hold: [], move: [], needsNext: false };
  const next = (card) => { const last = lastPlanned(cards.filter((c) => c !== card)); return st.nextStart(settings, Math.max(now, last), last); };
  let waiting = 0;
  for (const card of open) {
    const started = hasStarted(card);
    if (settings.enabled && !started && isRegular(card)) {
      if (settings.paused) {
        if ((card.status || "backlog") !== "backlog") out.cancel.push({ card, reason: "This run's ticket left Backlog while the weekly blog post was paused, so it was cancelled." });
        else {
          waiting++;
          if (!st.toMs(card.scheduledBuildAt)) out.hold.push({ card, at: dueAt(card) });
        }
        continue;
      }
      const due = dueAt(card);
      if ((card.status || "backlog") === "backlog" && due <= now && st.toMs(settings.resumedAt) > due) {
        const at = next(card);
        if (st.seriesTicketDue(at, now) || isFlagged(card)) { waiting++; out.move.push({ card, at, resumed: true }); } else out.withdraw.push({ card, at });
        continue;
      }
    }
    if (!settings.enabled && !started) { out.cancel.push({ card, reason: "The weekly blog post was switched off, so this run was cancelled." }); continue; }
    const o = runOutcome(card, now, approvals.get(card.id) || null);
    if (o && o.action === "await") { out.await.push({ card }); continue; }
    if (o && o.action === "publish") { out.publish.push({ card }); continue; }
    if (o) { out.settle.push({ card, ...o }); continue; }
    if (started || !isRegular(card)) continue;
    waiting++;
    const planned = st.toMs(card.weeklyCheck.at);
    // Follow the frequency, unless a person moved this ticket's time by hand.
    if (planned > now && st.toMs(card.scheduledBuildAt) === planned) {
      const want = next(card);
      // A build already asked for is a start under way: not withdrawn from under it.
      if (!st.seriesTicketDue(want, now) && !isFlagged(card) && !card.rebuildRequestedAt) { waiting--; out.withdraw.push({ card, at: want }); }
      else if (want !== planned) out.move.push({ card, at: want, resumed: false });
    }
  }
  out.needsNext = settings.enabled && !settings.paused && waiting === 0;
  return out;
}

// When the next regular run starts, with no ticket for it yet. `series`: the record as read. If
// the time it holds for a run with no ticket has passed (the automation was away for the whole
// day before it), that run still gets its ticket, late, so a week is never skipped without a
// trace. Not after a pause: a run is never started late on resume.
function nextPlanned(cards, settings, now, series = null) {
  const last = lastPlanned((cards || []).filter(isBlog));
  const stored = series && !series.nextItemId ? st.toMs(series.nextRunAt) : NaN;
  if (stored > last && stored <= now && !(st.toMs(settings.resumedAt) > stored)) return stored;
  return st.nextStart(settings, Math.max(now, last), last);
}
// True once that run is 24 hours away or less: only then does it get its ticket.
const nextDue = (cards, settings, now, series = null) => st.seriesTicketDue(nextPlanned(cards, settings, now, series), now);
// The ticket for the next run, when needsNext and nextDue: {revive: reviveFor()} when one was
// withdrawn (the latest; creating beside it would leave its context behind, or be refused, as
// its id is the run's), else {id, fields} to create.
function nextTicket(cards, settings, now, missed = null, series = null) {
  const mine = (cards || []).filter(isBlog);
  const at = nextPlanned(mine, settings, now, series);
  const back = mine.filter(isWithdrawn).sort((a, b) => st.toMs(b.weeklyCheck.withdrawnAt) - st.toMs(a.weeklyCheck.withdrawnAt))[0];
  if (back) return { id: back.id, revive: reviveFor({ card: back, at, missed, now }) };
  return ticketFor({ at, missed, taken: new Set(mine.map((c) => c.id)), now });
}

// "Run now": one extra ticket, due at once, beside the upcoming one. Its post takes
// the next 7:00 am Tuesday like any other, so it is refused while a run is under way.
function runNowPlan(cards, series, now) {
  const asked = st.toMs(series && series.runNowRequestedAt);
  if (!Number.isFinite(asked) || asked <= (st.toMs(series.runNowHandledAt) || 0)) return null;
  const busy = (cards || []).some((c) => isBlog(c) && isOpen(c) && (hasStarted(c) || c.weeklyCheck.extra || (!series.paused && dueAt(c) <= now)));
  if (busy || series.enabled === false) return { asked, ticket: null };
  return { asked, ticket: ticketFor({ at: now, extraFor: asked, now }) };
}

// How many regular runs in a row ended without a post going live, newest first.
function missedInARow(cards) {
  const ended = cards.filter((c) => isBlog(c) && isRegular(c) && ["completed", "missed", "not-approved"].includes(stateOf(c)))
    .sort((a, b) => st.toMs(b.weeklyCheck.at) - st.toMs(a.weeklyCheck.at));
  const n = ended.findIndex((c) => stateOf(c) === "completed");
  return n < 0 ? ended.length : n;
}

// The automation's half of the series record. The panel knows four run states, so a
// post that was not approved shows as missed, with that as its reason. With `now`, a next
// run that has no ticket yet (it is over 24 hours away) is still given its time.
function seriesState(cards, series, settings, now = null) {
  const mine = (cards || []).filter(isBlog);
  const upcoming = mine.filter((c) => isOpen(c) && isRegular(c) && !hasStarted(c) && (c.status || "backlog") === "backlog" && c.scheduledBuildAt)
    .sort((a, b) => st.toMs(a.scheduledBuildAt) - st.toMs(b.scheduledBuildAt))[0];
  const fromCards = mine.filter((c) => (isOpen(c) ? hasStarted(c) : stateOf(c) !== "cancelled")).map((c) => {
    const w = c.weeklyCheck;
    const state = stateOf(c);
    const post = (w.report && w.report.postTitle) || "";
    return {
      itemId: c.id, title: c.title || "", state: isOpen(c) ? "running" : state === "completed" ? "completed" : "missed", at: new Date(firstStartAt(c) || st.toMs(w.at)),
      reason: state === "completed" || isOpen(c) ? "" : String(w.missedReason || "").slice(0, 300),
      summary: state === "completed" ? `${post ? `"${String(post).slice(0, 120)}" ` : "The post "}${w.publish && w.publish.postStatus === "publish" ? "published" : `scheduled for ${st.formatSydney(publishAtOf(c))}`}`
        : state === "awaiting-approval" ? `Waiting for approval before ${st.formatSydney(publishAtOf(c))}` : "",
    };
  });
  const have = new Set(mine.map((c) => c.id));
  const kept = (Array.isArray(series.runs) ? series.runs : []).filter((r) => r && r.itemId && r.state !== "running" && !have.has(r.itemId)).map((r) => ({ ...r, at: new Date(st.toMs(r.at)) }));
  const runs = [...fromCards, ...kept].sort((a, b) => b.at - a.at).slice(0, RUNS_KEPT);
  const on = settings.enabled && !settings.paused;
  const planned = !upcoming && on && now != null ? nextPlanned(mine, settings, now, series) : NaN;
  const nextAt = upcoming && on ? new Date(st.toMs(upcoming.scheduledBuildAt)) : Number.isFinite(planned) ? new Date(planned) : null;
  return { nextItemId: upcoming ? upcoming.id : null, nextRunAt: nextAt, runs };
}

// ── The comments the automation writes ─────────────────────────────────────
function awaitComment(c) {
  const r = c.weeklyCheck.report || {};
  return `The draft is ready (WordPress post ${r.postId}${r.postTitle ? `, "${String(r.postTitle).slice(0, 160)}"` : ""}) and its approval is on Staff Kanban ticket ${String(r.kanbanKey).toUpperCase()}. Approved before ${st.formatSydney(publishAtOf(c))}, it goes live then. Not approved by then, it stays a draft and nothing is published.`;
}
const approvedComment = (c) => `Approved on Staff Kanban ticket ${String((c.weeklyCheck.report || {}).kanbanKey).toUpperCase()}: starting the step that schedules the post for ${st.formatSydney(publishAtOf(c))}.`;
function settleComment(c, action, reason) {
  if (action === "finish") {
    const p = c.weeklyCheck.publish || {};
    return p.postStatus === "publish" ? `The post is live${p.link ? `: ${p.link}` : ""}.` : `The post is scheduled and goes live ${st.formatSydney(publishAtOf(c))}${p.link ? `: ${p.link}` : ""}.`;
  }
  if (action === "not-approved") return `This week's post was not published: ${reason}. It stays a draft in WordPress. An approval given after that time publishes nothing by itself.`;
  return `This week's blog run did not finish: ${reason}. Nothing was published.`;
}

// ── The session's text ─────────────────────────────────────────────────────
// "wait": a person sent the ticket to build while it waits for its approval. That
// session must do nothing, or there would be a second draft and a second approval ticket.
const stepOf = (item) => (stateOf(item) === "approved" ? "publish" : stateOf(item) === "open" ? "draft" : "wait");
function fireText({ item, projectId, projectName, buildAttemptId, now, suffix = "" }) {
  const id = item.id;
  const step = stepOf(item);
  const publishAt = publishAtOf({ ...item, weeklyCheck: { ...item.weeklyCheck, dueAt: item.weeklyCheck.dueAt || item.weeklyCheck.at } });
  const r = item.weeklyCheck.report || {};
  const common = `HEARTBEAT: build attempt ${buildAttemptId}. As your first action, at each phase change and at least every 10 minutes, PATCH backlogItems/${id} with buildSession.heartbeatAt (timestampValue from \`date -u +%Y-%m-%dT%H:%M:%SZ\`), buildSession.phase ("reading" or "building") and buildSession.attemptId "${buildAttemptId}", an updateMask of exactly those three field paths. If the card's buildAttemptId is no longer "${buildAttemptId}", another session has this run: stop and write nothing more.`;
  const end = `Do not write projects/${projectId}.notifyRoutine. Nobody is watching: ask nothing and never set blocked. If a Claude usage limit stops the run, report "error" as "Usage limits" in that file says.`;
  const head = `=== WEEKLY BLOG RUN ===
Project: "${projectName}" (projectId: ${projectId}), ticket ${id}: ${item.title}
Step: ${step}. The post's go-live time: ${st.formatSydney(publishAt)} (date_gmt ${gmt(publishAt)}).

This is a content run, not a build. Follow ROUTINE_INSTRUCTIONS.md → "The weekly blog run" and only that section. Write no code, set no patchFiles or patchReady, move no card, create no Agent Board ticket: the board's automation reads the approval, settles this ticket and creates the next run's.`;
  if (step === "wait") {
    return `${head}\n\nThis run is not waiting for a session: its draft is done and it is waiting for its approval on Staff Kanban${r.kanbanKey ? ` ticket ${String(r.kanbanKey).toUpperCase()}` : ""} (or it has already ended). Do nothing on the site, on Staff Kanban or on this ticket's weeklyCheck: write no post, no ticket and no comment.\n\n${common}\n\nThen PATCH backlogItems/${id} once with buildSession.status "done" and buildSession.finishedAt, naming exactly those two field paths in the updateMask. ${end}\n=== END WEEKLY BLOG RUN ===${suffix}`;
  }
  const body = step === "draft"
    ? `Before anything else read this ticket's comments and its agent context (${statePath(id)}), and the preparation field of scheduleSeries/${SERIES_ID}: what was prepared for this run is there. If they name a WordPress draft prepared for it, that draft is this week's post: update it in place, still status "draft", with the date_gmt above, report its postId, and create no second post and no second approval ticket.

In short: (1) scan this week's news with a live web search in retail media, digital signage, omnichannel personalisation and the wider retail and technology industry, before any topic decision; (2) read the latest weekly search and AI visibility check (get_visibility_summary); (3) pick the most timely topic that ties back to those three areas, and append one note on this ticket starting "[news-shortlist]" with the dated, linked shortlist and why the topic won; (4) write the post in Rob's voice under the blog rules and create it through the personalisationhub.com WordPress MCP as a DRAFT (ph-blog/create-post, status "draft", date_gmt ${gmt(publishAt)}, comments closed, a generic hero image); never status "publish" in this step; (5) append one note starting "[linkedin-copy]" with the LinkedIn text; (6) make the no-login preview link and check it signed out; (7) raise ONE Staff Kanban approval ticket for the account owner, label approval, due before the go-live time, every item a link that opens in a new tab.

${common}

When you finish, PATCH backlogItems/${id} once with weeklyCheck.report ({postId, postTitle, previewUrl, kanbanKey, linkedinUrl, topic}), buildSession.status "done" (or "error" with buildSession.errorMessage if the run broke; then no approval ticket may be left pointing at a post that does not exist) and buildSession.finishedAt, naming exactly those field paths in the updateMask. ${end}`
    : `The approval for this week's post was read on Staff Kanban ticket ${String(r.kanbanKey || "").toUpperCase()}; the draft is WordPress post ${r.postId}. In short: (1) read that Staff Kanban ticket yourself (kanban_get_task): only if its approval is still ticked, go on; (2) call ph-blog/update-post on post ${r.postId} with status "publish" and date_gmt ${gmt(publishAt)}; before that time the result's status is "future" (scheduled), at or after it the post publishes at once, which is right for a post approved in time; (3) read the post back and check status, comments closed and the hero image; (4) comment on the Staff Kanban ticket with what happened. Never create a second post and never publish a post whose approval you could not read.

${common}

When you finish, PATCH backlogItems/${id} once with weeklyCheck.publish ({postStatus: "future" | "publish" | "draft", link, reason}), buildSession.status "done" (or "error" with buildSession.errorMessage if the run broke) and buildSession.finishedAt, naming exactly those field paths in the updateMask. ${end}`;
  return `${head}\n\n${body}\n=== END WEEKLY BLOG RUN ===${suffix}`;
}

// The card fields for a fire that started this run's first session ({} otherwise).
const firstStart = (item, fired) => (isBlog(item) && fired.sessionId && !item.weeklyCheck.startedAt ? { weeklyCheck: { startedAt: fired.startedAt } } : {});

module.exports = {
  KIND, PROJECT_ID, SERIES_ID, SERIES_NAME, DEFAULT_FREQUENCY, PUBLISH, RUN_DEADLINE_MS,
  isBlog, isOpen, isRegular, hasStarted, stateOf, stepOf, dueAt, publishAtOf, gmt, settingsFrom, seriesFrom, reportProblem, approvalOf, runOutcome,
  titleFor, ticketFor, isWithdrawn, withdrawComment, sweepPlan, nextPlanned, nextDue, nextTicket, runNowPlan, missedInARow, seriesState, awaitComment, approvedComment, settleComment, fireText, firstStart,
};
