"use strict";
// Claude usage limits (ticket Faw9GxbibepaXQxZoidk, 22 Dec 2026). Rob: when a
// limit is reached the ticket should stop, "just say usage limits reached on
// the ticket as a big tag", and restart by itself once the limit lifts.
//
// What the board can read, and what it cannot:
//   - a fire the Routine endpoint REFUSES carries a status and a body. A body
//     that names a usage limit is one; a bare 429 is the endpoint's own hourly
//     fire limit (Retry-After) and is not.
//   - what a session writes on its card: buildSession.errorMessage starting
//     "usage-limit" (or "fable-unavailable: usage limit …") when the limit
//     stopped the build, and buildSession.usageLimit {model, resetsAt, at} when
//     a running session was refused another model (its Fable advisor, say).
//   - a run that was accepted and then died: NOT readable. The fire token has
//     no read access and the reason only shows on claude.ai, so that is
//     silence, and the card says "Build not started", never "usage limit".
//
// State: systemStatus/usageLimits { caps: { <capId>: cap } }, one cap per Claude
// account and model; written by functions/index.js (a refused fire) and
// scripts/run-backlog-automation.js (sweepUsageLimits). A held ticket carries
// backlogItems.usageLimit: not a blocked flag, nothing to answer.
//
// Pure: no Firebase, no network. test/usage-limits.test.js.

const { NEXT_MODEL, MODEL_NAMES } = require("./build-preflight");
const { FIRST_HEARTBEAT_MS, BUILD_CEILING_MS, heartbeatMs, isBeating, millis: ms } = require("./notify-routine");

const MIN = 60 * 1000;
// Started this long after the reported reset, so a clock a little ahead of
// Claude's does not run into the limit again.
const RESET_GRACE_MS = 2 * MIN;
// No reset time given: one ticket is started as a test after 15 minutes, then
// 30, then every 60.
const PROBE_GAPS_MS = [15 * MIN, 30 * MIN, 60 * MIN];
// How long a requested start may take to show on the card as a fire.
const START_WINDOW_MS = 10 * MIN;
// A limit a test build lifted is remembered this long: if it is met again within
// it, the test had not really passed and the gaps go on growing from there.
const LIFTED_MEMORY_MS = 60 * MIN;
// "A few at a time": tickets restarted after a limit that may build at once.
const RESTART_WIDTH = 3;
// No Claude limit runs longer than a week; a reset further away was misread.
const MAX_RESET_AHEAD_MS = 8 * 24 * 60 * MIN;

const LIMIT_RE = /usage[\s_-]*limit|\b(?:hit|reached) your (?:[\w-]+ ){0,3}limit\b|\b(?:weekly|session|5-hour|five-hour|opus|sonnet|haiku|fable)(?: usage)? limit (?:reached|hit|exceeded)\b/i;
// A session's own report must START with one of these, so an error that merely
// mentions usage limits ("tests failed: usage limit tag missing") is not one.
const REPORT_RE = /^\s*(?:usage[\s_-]*limit|fable-unavailable\b[^a-z]*usage[\s_-]*limit)/i;

const MODEL_WORDS = [[/\bfable\b/i, "fable"], [/\bopus\b/i, "advanced"], [/\b(?:sonnet|haiku)\b/i, "standard"]];
function modelsNamed(text) {
  const t = String(text || "");
  const out = MODEL_WORDS.filter(([re]) => re.test(t)).map(([, m]) => m);
  if (/\badvanced\b/i.test(t) && !out.includes("advanced")) out.push("advanced");
  if (/\bstandard\b/i.test(t) && !out.includes("standard")) out.push("standard");
  return out;
}

// ── When does it lift? ─────────────────────────────────────────────────────
function zoneOffsetMs(at, timeZone) {
  const p = {};
  for (const x of new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(at))) p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}
function wallToMs(y, mo, d, h, mi, timeZone) {
  const wall = Date.UTC(y, mo, d, h, mi);
  const first = wall - zoneOffsetMs(wall, timeZone);
  return wall - zoneOffsetMs(first, timeZone); // settled again across a DST change
}
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const plausible = (t, now) => Number.isFinite(t) && t > now - 60 * MIN && t < now + MAX_RESET_AHEAD_MS;

// The reset time a message states, in ms, or null. Never guessed: a clock time
// with no time zone ("resets 8pm") is unknown.
function resetTimeFrom(text, now = Date.now()) {
  const t = String(text || "");
  const iso = t.match(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})/i);
  if (iso) { const v = Date.parse(iso[0]); return plausible(v, now) ? v : null; }
  const epoch = t.match(/(?:\||reset\w*\D{0,12})(\d{10})(\d{3})?\b/i);
  if (epoch) { const v = epoch[2] ? Number(epoch[1] + epoch[2]) : Number(epoch[1]) * 1000; return plausible(v, now) ? v : null; }
  const m = t.match(/\b(?:resets?|lifts?|available again)\b(?: (?:at|on))?\s+(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*,?\s+)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? (\d{1,2}),?\s+)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*\(?([A-Za-z]+(?:\/[A-Za-z_]+)+|UTC|GMT|Sydney time)\)?/i);
  if (!m) return null;
  let h = Number(m[4]);
  const mi = Number(m[5] || 0);
  if (m[6]) h = (h % 12) + (/pm/i.test(m[6]) ? 12 : 0);
  else if (!m[5]) return null;
  if (h > 23 || mi > 59) return null;
  const zone = /^sydney/i.test(m[7]) ? "Australia/Sydney" : /^(utc|gmt)$/i.test(m[7]) ? "UTC" : m[7];
  try {
    const local = new Date(now + zoneOffsetMs(now, zone)); // read with getUTC*
    const y = local.getUTCFullYear();
    if (m[2]) {
      const mo = MONTHS.indexOf(m[2].toLowerCase());
      let v = wallToMs(y, mo, Number(m[3]), h, mi, zone);
      if (v < now - 60 * MIN) v = wallToMs(y + 1, mo, Number(m[3]), h, mi, zone);
      return plausible(v, now) ? v : null;
    }
    const want = m[1] ? DAYS.indexOf(m[1].toLowerCase().slice(0, 3)) : null;
    for (let add = 0; add <= 7; add++) {
      const v = wallToMs(y, local.getUTCMonth(), local.getUTCDate() + add, h, mi, zone);
      if (want !== null && new Date(Date.UTC(y, local.getUTCMonth(), local.getUTCDate() + add)).getUTCDay() !== want) continue;
      if (v > now) return v;
    }
  } catch { /* not a real time zone */ }
  return null;
}

const clip = (s, n = 300) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

// A refused fire → null, or {models: [...] | ["all"], resetsAt, text}.
// `fired` is the model it was fired on. A limit that names no model is the
// account's, so it holds every model.
function limitFromFire({ status, body, headers = {}, fired = "standard", now = Date.now() } = {}) {
  if (!status || status < 400) return null;
  const text = String(body || "");
  if (!LIMIT_RE.test(text)) return null;
  const named = modelsNamed(text);
  let resetsAt = resetTimeFrom(text, now);
  if (!resetsAt) {
    const h = String(headers["anthropic-ratelimit-unified-reset"] || "");
    const v = /^\d{10}$/.test(h) ? Number(h) * 1000 : Date.parse(h);
    if (plausible(v, now)) resetsAt = v;
  }
  const after = Number(headers["retry-after"]);
  if (!resetsAt && after > 0 && plausible(now + after * 1000, now)) resetsAt = now + after * 1000;
  return { models: named.length ? [...new Set([...named, fired])] : ["all"], resetsAt: resetsAt || null, text: clip(text) };
}
// A build that ended on a limit, by its own report.
function limitFromReport(item, now = Date.now()) {
  const bs = (item && item.buildSession) || {};
  const text = String(bs.errorMessage || "");
  if (bs.status !== "error" || !REPORT_RE.test(text)) return null;
  const reported = ms(bs.reportedAt) || ms(bs.finishedAt);
  if (!reported || reported < ms(item.lastFire && item.lastFire.at)) return null;
  const named = modelsNamed(text.replace(/^\s*fable-unavailable/i, "fable"));
  const fired = (item.lastFire && item.lastFire.model) || "standard";
  // "fable-unavailable" is about Fable whatever model the session itself ran on.
  const models = /^\s*fable-unavailable/i.test(text) ? ["fable"] : named.length ? [...new Set([...named, fired])] : ["all"];
  return { models, resetsAt: resetTimeFrom(text, now), text: clip(text), at: reported };
}
// A running session that was refused another model. Only with a reset time:
// without one there is nothing that would say the report has gone stale.
function limitFromSideNote(item, now = Date.now()) {
  const u = item && item.buildSession && item.buildSession.usageLimit;
  if (!u) return null;
  const models = modelsNamed(u.model);
  const resetsAt = ms(u.resetsAt) || resetTimeFrom(u.text || u.resetsAt, now);
  if (!models.length || !resetsAt || resetsAt <= now || !plausible(resetsAt, now)) return null;
  return { models, resetsAt, text: clip(u.text || `${u.model} usage limit`), at: ms(u.at) || now };
}

// ── The caps ───────────────────────────────────────────────────────────────
// Whose Claude account a fire uses. A member's own binding and an owner's are
// the same account.
function accountKeyOf({ via, email = null, projectId = null } = {}) {
  if ((via === "member" || via === "owner") && email) return `member:${String(email).toLowerCase()}`;
  if (via === "project" && projectId) return `project:${projectId}`;
  return via || "shared";
}
const capIdOf = (account, model) => `c_${`${account}__${model}`.replace(/[^A-Za-z0-9]/g, "_")}`;

function capsFrom(limit, { account, source, prior = {}, now = Date.now() }) {
  const out = {};
  for (const model of limit.models) {
    const id = capIdOf(account, model);
    // Still no reset time: the gaps keep growing. A limit that answers a running
    // test is that test failing (15 minutes, then 30, then every 60); one met by
    // any other ticket meanwhile leaves the count as it is.
    const probes = limit.resetsAt ? 0 : Math.max(0, ...Object.entries(prior).map(([key, c]) => {
      if (!c || liftForgotten(c, now)) return 0;
      const tested = !!(c.probe || c.liftedAt);
      // The same limit may be named differently the second time: "all" was
      // tested, and the refusal or report now names one model, or the reverse.
      const same = key === id || (tested && c.account === account && (c.model === model || c.model === "all" || model === "all"));
      return same ? (Number(c.probes) || 0) + (tested ? 1 : 0) : 0;
    }));
    out[id] = {
      account, model, source, text: limit.text || "", detectedAt: new Date(now),
      resetsAt: limit.resetsAt ? new Date(limit.resetsAt) : null,
      nextProbeAt: limit.resetsAt ? null : new Date(now + PROBE_GAPS_MS[Math.min(probes, PROBE_GAPS_MS.length - 1)]),
      probes, probe: null,
    };
  }
  return out;
}
const liftForgotten = (cap, now) => !!(cap && cap.liftedAt) && now - ms(cap.liftedAt) >= LIFTED_MEMORY_MS;
function capLifted(cap, now = Date.now()) {
  if (cap && cap.liftedAt) return true;
  const at = ms(cap && cap.resetsAt);
  return !!at && now >= at + RESET_GRACE_MS;
}
// The caps that stop this account using this model now. The one ticket chosen
// to test an unknown reset is let through once.
function capsOn(caps, account, model, { item = null, now = Date.now() } = {}) {
  return Object.entries(caps || {}).filter(([, c]) => {
    if (!c || c.account !== account || (c.model !== "all" && c.model !== model) || capLifted(c, now)) return false;
    const p = c.probe;
    const testing = p && item && p.itemId === item.id && now - ms(p.at) < START_WINDOW_MS && ms(item.lastFire && item.lastFire.at) < ms(p.at);
    return !testing;
  }).map(([id, c]) => ({ id, ...c }));
}

// Before a build fires: on the planned model, on another one it may use, or
// not at all. Video and animation work (plan.video, or Fable) has no other.
// accountFor(model) → the account key that model would be fired on.
function gatePlan(item, plan, { caps = {}, accountFor = () => "shared", now = Date.now() } = {}) {
  const models = [plan.model, ...(plan.video || !NEXT_MODEL[plan.model] ? [] : [NEXT_MODEL[plan.model]])];
  const stopped = [];
  for (const model of models) {
    const account = accountFor(model);
    const on = capsOn(caps, account, model, { item, now });
    if (!on.length) {
      if (model === plan.model) return { action: "fire", plan };
      return { action: "fire", plan: { ...plan, model, source: "fallback", fallbackFrom: plan.model, reason: `the usage limit for ${MODEL_NAMES[plan.model]} is reached, so this build runs on ${MODEL_NAMES[model]}` } };
    }
    stopped.push({ model, account, caps: on });
  }
  return { action: "hold", hold: holdFor(stopped, { prior: item && item.usageLimit, now }) };
}
// backlogItems.usageLimit: the soonest any model it may use comes back.
function holdFor(stopped, { prior = null, now = Date.now() } = {}) {
  const per = stopped.map((s) => ({ ...s, resetsAt: s.caps.every((c) => ms(c.resetsAt)) ? Math.max(...s.caps.map((c) => ms(c.resetsAt))) : 0 }));
  const known = per.filter((s) => s.resetsAt).sort((a, b) => a.resetsAt - b.resetsAt)[0];
  const pick = known || per[0];
  return {
    since: (prior && prior.since) || new Date(now),
    models: per.map((s) => s.model), accounts: Object.fromEntries(per.map((s) => [s.model, s.account])),
    resetsAt: known ? new Date(known.resetsAt) : null,
    text: pick.caps[0].text || "",
  };
}
function holdNote(hold, formatTime) {
  const names = hold.models.map((m) => MODEL_NAMES[m]).join(" and ");
  return `Usage limit reached (${names}), so this ticket has stopped. ` +
    (hold.resetsAt ? `It restarts by itself after ${formatTime(ms(hold.resetsAt))} Sydney time. ` : "Claude gave no time for it to lift, so the board tests with one ticket at a time and restarts the rest when a build starts. ") +
    "No tries are used up and there is nothing to answer.";
}

// ── The sweep's decisions ──────────────────────────────────────────────────
// Build order for restarts: what a ticket depends on first, then the oldest.
function restartOrder(items) {
  const byAge = [...items].sort((a, b) => (ms(a.createdAt) - ms(b.createdAt)) || String(a.id).localeCompare(String(b.id)));
  const ids = new Map(byAge.map((i) => [i.id, i]));
  const out = [];
  const seen = new Set();
  const visit = (i) => {
    if (seen.has(i.id)) return;
    seen.add(i.id);
    for (const d of Array.isArray(i.dependsOnItemIds) ? i.dependsOnItemIds : []) if (ids.has(d)) visit(ids.get(d));
    out.push(i);
  };
  byAge.forEach(visit);
  return out;
}
// May a held ticket start now? The same gate as the fire, on the accounts it
// was held on.
function canRestart(item, caps, now = Date.now()) {
  const h = item.usageLimit || {};
  const models = Array.isArray(h.models) && h.models.length ? h.models : ["standard"];
  return gatePlan(item, { model: models[0], video: models.length < 2 }, { caps, accountFor: (m) => (h.accounts || {})[m] || "shared", now }).action === "fire";
}
// What became of the test build an unknown reset was tried with:
// null (no test running), "waiting", "lifted" or "failed".
function probeOutcome(cap, item, now = Date.now()) {
  const p = cap && cap.probe;
  if (!p) return null;
  const at = ms(p.at);
  const fired = ms(item && item.lastFire && item.lastFire.at);
  if (item && fired >= at) {
    // It started, beat and then reported the limit: not lifted.
    if (limitFromReport(item, now)) return "failed";
    if (heartbeatMs(item, now) >= fired || item.patchReady || item.status !== "backlog") return "lifted";
    return now - fired < FIRST_HEARTBEAT_MS + 2 * MIN ? "waiting" : "failed";
  }
  return now - at < START_WINDOW_MS ? "waiting" : "failed";
}
function probeFailed(cap, now = Date.now()) {
  const probes = (Number(cap.probes) || 0) + 1;
  return { ...cap, probe: null, probes, nextProbeAt: new Date(now + PROBE_GAPS_MS[Math.min(probes, PROBE_GAPS_MS.length - 1)]) };
}
// Is this restarted ticket still taking up one of the RESTART_WIDTH places?
function restartRunning(item, now = Date.now()) {
  const at = ms(item && item.usageRestartAt);
  if (!at || item.status !== "backlog" || item.patchReady || now - at > BUILD_CEILING_MS) return false;
  const fired = ms(item.lastFire && item.lastFire.at);
  if (fired < at) return now - at < START_WINDOW_MS;
  const bs = item.buildSession || {};
  if ((ms(bs.reportedAt) || ms(bs.finishedAt)) >= fired) return false;
  return isBeating(item, now) || now - fired < FIRST_HEARTBEAT_MS;
}

module.exports = {
  RESET_GRACE_MS, PROBE_GAPS_MS, START_WINDOW_MS, RESTART_WIDTH,
  modelsNamed, resetTimeFrom, limitFromFire, limitFromReport, limitFromSideNote,
  accountKeyOf, capIdOf, capsFrom, capLifted, liftForgotten, capsOn, gatePlan, holdNote, restartOrder, canRestart, probeOutcome, probeFailed, restartRunning, ms,
};
