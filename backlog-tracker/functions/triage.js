"use strict";
// The advisor takes every send-back first (ticket ugWwh1Mvgc0QqSA56lRn, 23 Dec
// 2026). A review kick-back used to revert the commit and start a full rebuild
// even for one wrong sentence in a document.
//
// Now a send-back is held where it is while the advisor (Fable) reads the
// reason, the ticket's context file and the failing evidence, and picks a route.
// The advisor only decides. The automation checks the decision against the
// repository and carries it out; a check that fails, no decision in
// TRIAGE_TIMEOUT_MS, or a session that could not start, and today's revert and
// rebuild runs instead, so no ticket is stuck.
//
// On the card (pipeline fields, firestore.rules → itemPipelineFields):
//   triage          {id, status, from, requestedAt, takeOver, fire, route,
//                   minutes, reland, docsCommit}: the automation's record. `id`
//                   is the send-back's own time, so each one is asked about once.
//                   status: "requested" → "done".
//                   from: "review" | "tests" | "person" | "landing" (a patch that
//                   would not go onto the release: nothing of it is there yet).
//                   reland {base, commit, exact, kept}: put the same change back.
//   triageDecision  {triageId, route, cause, reason, model, decidedAt, …}: the
//                   advisor's, written by the session. See readDecision.
//   fixNote         what the next build is told (fixNoteBlock). Cleared when it lands.
//   advisorOwned    {since, sendBacks} from the 2nd counted send-back on.
//
// A person's send-back is always acted on: the advisor picks the route, but no
// route that leaves the ticket as it was is accepted for one.
//
// Pure: no Firebase, no git, no network. Shared by functions/index.js (the fire),
// functions/mcp-server.js and scripts/run-backlog-automation.js (the checks that
// need the repository, and the carrying out). test/triage.test.js.
const path = require("path").posix;
const rework = require("./rework-log");
const testRounds = require("./test-rounds");
const { isAdvisorModelId, ADVISOR_MODEL, ADVISOR_AGENT_MODEL } = require("./model-requirement");

const TRIAGE_TARGET_MINUTES = 5;
const TRIAGE_TIMEOUT_MS = 10 * 60 * 1000;
// A decision the automation keeps failing to carry out is dropped after this.
const CARRY_OUT_MAX_MS = 2 * TRIAGE_TIMEOUT_MS;
const TRIAGE_MARKER = "=== TRIAGE REQUEST for";
// Every route but a rebuild answers one cause.
const ROUTE_CAUSE = { "docs-fix": "docs-wrong", repackage: "packaging-wrong", "rerun-test": "unrelated-test", reapply: "ticket-conflict" };
const ROUTES = [...Object.keys(ROUTE_CAUSE), "rebuild"];
const FIX_FIELDS = { file: "the file", wrong: "what is wrong", right: "what right looks like", test: "the test that proves it" };
const MAX_DOC_EDITS = 20;
const TEXT_MAX = 4000;

function ms(v) {
  if (v == null) return NaN;
  if (typeof v === "number") return v;
  if (v instanceof Date) return v.getTime();
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v === "object" && (v.seconds != null || v._seconds != null)) return Number(v.seconds ?? v._seconds) * 1000;
  return Date.parse(v);
}
const iso = (v) => { const t = ms(v); return Number.isFinite(t) ? new Date(t).toISOString() : null; };
const str = (v, max = TEXT_MAX) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const list = (v) => (Array.isArray(v) ? v : []);
const commitsOf = (item) => list(item && item.deployCommits).filter(Boolean);

// ── When ──────────────────────────────────────────────────────────────────
const sendBackId = (item) => iso(item && item.lastFailureReason && item.lastFailureReason.at);
const isOpen = (item) => !!(item && item.triage && item.triage.status === "requested");
const heldLanding = (item) => isOpen(item) && item.triage.from === "landing";
function decisionOf(item) {
  const d = item && item.triageDecision;
  return d && typeof d === "object" && item.triage && d.triageId === item.triage.id ? d : null;
}

// What to do about this card now:
//   "none"     nothing for the advisor: today's handling as it is
//   "request"  a new send-back: ask
//   "wait"     asked, no answer yet
//   "decided"  carry it out
//   "failed"   the session could not start
//   "timeout"  no decision in time
//   "moved-on" a held landing that has a new patch, or has left Backlog
function step(item, now = Date.now()) {
  if (!item) return "none";
  if (heldLanding(item)) {
    if (item.patchReady || (item.status && item.status !== "backlog")) return "moved-on";
  } else {
    // Only a ticket that is on a train and would be rebuilt: "Blocking a
    // release", an eject and a card riding on another's commit are not.
    if (item.status !== "backlog" || item.revertRequested !== true || item.rebuildAfterRevert !== true) return "none";
    const id = sendBackId(item);
    if (!id || !item.deployBranch || !commitsOf(item).length) return "none";
    if (!item.triage || item.triage.id !== id) return "request";
    if (item.triage.status !== "requested") return "none";
  }
  const waited = now - ms(item.triage.requestedAt);
  if (decisionOf(item) && waited < CARRY_OUT_MAX_MS) return "decided";
  if (item.triage.fire && item.triage.fire.error) return "failed";
  return waited < TRIAGE_TIMEOUT_MS ? "wait" : "timeout";
}

const fromOf = (item) => { const r = (item && item.lastFailureReason) || {}; return r.action === "review-kickback" ? "review" : r.category === "tests" ? "tests" : "person"; };

// The fields that ask. `item` already holds the send-back (test-rounds.js).
function requestFields(item, { id, from, now = Date.now() }) {
  const sendBacks = testRounds.loopState(item).countedSendBacks;
  const takeOver = testRounds.takesOver(item);
  return {
    triage: { id, status: "requested", from, requestedAt: new Date(now), takeOver },
    ...(takeOver && !item.advisorOwned ? { advisorOwned: { since: new Date(now), sendBacks } } : {}),
  };
}
// Where the automation is to put the same change back from, or null.
const relandOf = (item) => (item && item.triage && item.triage.status === "done" && item.triage.reland) || null;
const minutesSince = (item, now) => Math.max(0, Math.round((now - ms(item.triage.requestedAt)) / 60000));

// ── The decision ──────────────────────────────────────────────────────────
// Documents are Markdown files. Everything else can change what runs.
function isDocumentPath(p) {
  return typeof p === "string" && /\.mdx?$/i.test(p) && !p.startsWith("/") && !p.startsWith("-") && !p.includes("\\")
    && path.normalize(p) === p && !p.split("/").some((s) => s === ".." || s === ".git" || s === "node_modules");
}
function docsProblem(docs) {
  if (!list(docs).length) return "it gave no document to correct";
  if (docs.length > MAX_DOC_EDITS) return `it gave more than ${MAX_DOC_EDITS} corrections`;
  for (const e of docs) {
    if (!e || !isDocumentPath(e.path)) return `it would change ${e && e.path ? `${e.path}, which is not a document` : "a file it did not name"}`;
    if (typeof e.find !== "string" || !e.find || typeof e.replace !== "string" || e.find === e.replace) return `the correction to ${e.path} has no text to find, or changes nothing`;
  }
  return "";
}
// One document with its corrections made. Each `find` must be there exactly
// once: anything else means it was written against another version.
function applyDocEdits(text, edits) {
  let out = String(text);
  for (const e of edits) {
    const at = out.indexOf(e.find);
    if (at < 0) return { problem: `the text to correct in ${e.path} is not there` };
    if (out.indexOf(e.find, at + 1) >= 0) return { problem: `the text to correct in ${e.path} is there more than once` };
    out = out.slice(0, at) + e.replace + out.slice(at + e.find.length);
  }
  return { text: out };
}

function missingFromFix(decision, takeOver) {
  const fix = (decision && decision.fix) || {};
  const missing = Object.keys(FIX_FIELDS).filter((k) => !str(fix[k])).map((k) => FIX_FIELDS[k]);
  if (takeOver && !str(decision && decision.plan)) missing.push("the fix plan");
  return missing;
}

// Is this decision usable, as far as the card can say? { ok, route, cause } or
// { ok: false, why }. What needs the repository is checked by the automation.
function checkDecision(item) {
  const d = decisionOf(item);
  const no = (why) => ({ ok: false, why });
  if (!d) return no("there is no decision");
  const from = item.triage.from;
  if (!isAdvisorModelId(d.model)) return no(`the decision came from ${str(d.model, 80) || "an unnamed model"}, not the advisor`);
  if (!ROUTES.includes(d.route)) return no("it named no known route");
  if (d.route === "rebuild") {
    const missing = missingFromFix(d, item.triage.takeOver);
    return missing.length ? no(`its fix note leaves out ${missing.join(", ")}`) : { ok: true, route: "rebuild", cause: rework.causeKey(d.cause) || "code-wrong" };
  }
  if (from === "landing" && !["repackage", "reapply"].includes(d.route)) return no("the ticket is not on the release yet, so there is nothing there to correct or to test again");
  if (d.route === "rerun-test") {
    if (from === "person") return no("a person sent this back, and their feedback is always acted on");
    if (from !== "tests") return no("no failing test sent this back");
    if (!str(d.test && d.test.file) || !str(d.test && d.test.name)) return no("it did not name the failing test and its file");
  }
  if (d.route === "docs-fix") {
    const causes = [item.lastFailureReason.cause, ...list(item.lastFailureReason.causes)].map(rework.causeKey);
    if (from === "review" && causes.includes("code-wrong")) return no("the review found a fault in the code too");
    const bad = docsProblem(d.docs);
    if (bad) return no(bad);
  }
  return { ok: true, route: d.route, cause: ROUTE_CAUSE[d.route] };
}

// ── The same change? ──────────────────────────────────────────────────────
// `git diff -U0` → { path: { added: [lines], removed: [lines] } }. Counted from
// each hunk's header, so a line that itself starts "--- " is not a header.
function lineChanges(diff) {
  const out = {};
  let from = "", cur = null, minus = 0, plus = 0;
  const name = (l) => l.slice(4).replace(/\t$/, "");
  for (const l of String(diff || "").split("\n")) {
    if (minus > 0 && l[0] === "-") { cur.removed.push(l.slice(1)); minus -= 1; continue; }
    if (plus > 0 && l[0] === "+") { cur.added.push(l.slice(1)); plus -= 1; continue; }
    if (l.startsWith("--- ")) from = name(l);
    else if (l.startsWith("+++ ")) {
      const to = name(l);
      const p = (to === "/dev/null" ? from : to).replace(/^[ab]\//, "");
      cur = out[p] = out[p] || { added: [], removed: [] };
    } else {
      const h = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(l);
      if (h) { minus = h[1] === undefined ? 1 : Number(h[1]); plus = h[2] === undefined ? 1 : Number(h[2]); }
    }
  }
  return out;
}
function joinChanges(...all) {
  const out = {};
  for (const c of all) for (const [p, v] of Object.entries(c)) {
    const cur = out[p] = out[p] || { added: [], removed: [] };
    cur.added.push(...v.added); cur.removed.push(...v.removed);
  }
  return out;
}
// Is every added and removed line of `a` in `b`?
function isPartOf(a, b) {
  return Object.entries(a).every(([p, v]) => ["added", "removed"].every((side) => {
    const left = new Map();
    for (const l of (b[p] || {})[side] || []) left.set(l, (left.get(l) || 0) + 1);
    return v[side].every((l) => { const n = left.get(l) || 0; left.set(l, n - 1); return n > 0; });
  }));
}
const sameChanges = (a, b) => isPartOf(a, b) && isPartOf(b, a);

// ── Is the failing test unrelated? ────────────────────────────────────────
// Every tracked file a test can reach: what it requires, imports, loads in a
// page or names in a string, and what those name in turn. It errs on the side
// of too much, since a wrong "touches" only means a rebuild.
const NAMED_FILE_RE = /\.(?:[cm]?jsx?|tsx?|html?|css|scss|json|rules|mdx?|php|ya?ml|sh|sql|svg|csv|txt)$/i;
function testReach(testFile, { files, read }) {
  const all = new Set(files);
  const top = `${testFile.split("/")[0]}/`;
  const mine = [...all].filter((p) => p.startsWith(top));
  const byName = new Map();
  for (const p of mine) { const b = path.basename(p); byName.set(b, [...(byName.get(b) || []), p]); }
  const under = (dir) => mine.filter((p) => p.startsWith(`${dir}/`));
  const seen = new Set([testFile]);
  const queue = [testFile];
  while (queue.length) {
    const file = queue.shift();
    let text = "";
    try { text = String(read(file) || ""); } catch { continue; }
    if (!/\.(?:[cm]?jsx?|tsx?|html?|json|sh|php)$/i.test(file)) continue;
    const found = [];
    for (const m of text.matchAll(/["'`]([^"'`\n]{1,300})["'`]/g)) {
      const cut = m[1].split("${")[0];
      const token = cut.replace(/[?#].*$/, "");
      if (!token) continue;
      const dirs = [path.dirname(file)];
      while (dirs[dirs.length - 1].includes("/")) dirs.push(path.dirname(dirs[dirs.length - 1]));
      const at = dirs.flatMap((d) => [path.join(d, token), path.join(d, "public", token)]);
      if (cut !== m[1] && token.endsWith("/")) { for (const p of at) found.push(...under(p.replace(/\/$/, ""))); continue; }
      if (token.includes("/")) {
        for (const p of token.startsWith(".") ? [at[0]] : at) {
          for (const x of [p, `${p}.js`, `${p}.mjs`, `${p}.ts`, `${p}/index.js`]) if (all.has(x)) found.push(x);
          if (!all.has(p) && /\w$/.test(token) && !NAMED_FILE_RE.test(token) && p !== top.slice(0, -1)) found.push(...under(p));
        }
      } else if (NAMED_FILE_RE.test(token)) found.push(...(byName.get(token) || []));
    }
    for (const p of found) if (!seen.has(p)) { seen.add(p); queue.push(p); }
  }
  return seen;
}
// The first file this ticket changed that the test can reach, or null.
function touchedByTest(testFile, changed, repo) {
  const reach = testReach(testFile, repo);
  return list(changed).find((p) => reach.has(p) || path.basename(p) === "package-lock.json") || null;
}

// The failing cases a run's log names, for "did anything else fail?".
function failingCases(log) {
  const names = String(log || "").split("\n")
    .map((l) => { const parts = l.split("\t"); return (parts.length >= 3 ? parts.slice(2).join("\t") : l).replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, "").replace(/\x1b\[[0-9;]*m/g, ""); })
    .map((t) => /^\s*(?:FAIL\b|not ok\b(?: \d+)?(?: -)?|✘|×|✗)\s*(.+?)\s*$/.exec(t))
    .filter(Boolean).map((m) => m[1].replace(/\s+\(\d+(\.\d+)?m?s\)$/, ""));
  return [...new Set(names)];
}
const squash = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim();
const namesTest = (failing, test) => { const c = squash(failing); return c.includes(squash(test.name)) || c.includes(squash(path.basename(test.file))); };
// { ok } when `test` is the one thing that failed in this log.
function onlyThisFailed(log, test) {
  const cases = failingCases(log);
  if (!cases.some((c) => namesTest(c, test))) return { ok: false, why: "the run's log does not show that test failing" };
  const other = cases.find((c) => !namesTest(c, test));
  return other ? { ok: false, why: `something else failed in the same run: ${other.slice(0, 120)}` } : { ok: true };
}

// ── What people and agents read ───────────────────────────────────────────
// The one comment a triage leaves, updated in place: two lines, then the
// reasoning, which ticket-context.js moves to the history.
const OUTCOME = {
  "docs-fix": ["Sent back, documents only: the document was corrected and the code stays.", "the correction is reviewed. Nothing is rebuilt."],
  repackage: ["Sent back, wrong files: the same change goes back in from the right ones.", "it is tested and reviewed again. Nothing is rebuilt."],
  reapply: ["Sent back, it clashed with another ticket: the same change goes back on top.", "it is rebuilt only if the same lines really clash."],
  "rerun-test": ["Not this ticket's fault: an unrelated test failed. A bug was filed for it.", "the test runs again. The release waits for it to pass."],
  rebuild: ["Sent back, the code needs a fix: the advisor wrote down exactly what.", "it is rebuilt once, from that note."],
};
const TAKE_OVER_NEXT = "the advisor directs the build until this passes.";
function noteText(route, { reason = "", why = "", takeOver = false, landing = false } = {}) {
  if (route === "requested") {
    const what = landing ? "Another ticket changed the same lines first. The advisor is choosing a safe fix."
      : takeOver ? "Sent back again, so the advisor now owns this ticket and is choosing the fix." : "Sent back. The advisor is choosing the quickest safe fix.";
    return `${what}\nNext: it decides within ${TRIAGE_TIMEOUT_MS / 60000} minutes, or the ticket is rebuilt as usual.${why ? `\n\nWhat happened: ${why}` : ""}`;
  }
  const [what, next] = OUTCOME[route] || ["Sent back. The advisor gave no decision that could be used.", "it is taken off the release and rebuilt as usual."];
  return `${what}\nNext: ${takeOver && !OUTCOME[route] ? `it is rebuilt; ${TAKE_OVER_NEXT}` : takeOver && route === "rebuild" ? TAKE_OVER_NEXT : next}` +
    `${why ? `\n\nWhy the usual rebuild: ${why}.` : ""}${reason ? `\n\nThe advisor's reason: ${reason}` : ""}`;
}

// What the next build is told: the advisor's fix, or (no usable one) the
// evidence there is, saying so.
function fixNoteFor(item, { why = null, now = Date.now() } = {}) {
  const d = decisionOf(item) || {};
  const fix = d.fix || {};
  const r = item.lastFailureReason || {};
  const given = Object.fromEntries(Object.keys(FIX_FIELDS).map((k) => [k, str(fix[k])]).filter(([, v]) => v));
  return {
    ...given, at: new Date(now), ...(str(d.plan) ? { plan: str(d.plan, 8000) } : {}),
    ...(why ? { problem: why, evidence: str(heldLanding(item) ? item.triage.why : [r.summary, r.text].filter(Boolean).join("\n")) } : {}),
  };
}

// The block a build fire carries. "" for a ticket nobody sent back.
function fixNoteBlock(item) {
  const f = item && item.fixNote;
  const own = item && item.advisorOwned;
  if (!f && !own) return "";
  const lines = [];
  if (f) {
    lines.push("", "", "=== FIX NOTE: WHAT THIS REBUILD HAS TO PUT RIGHT ===");
    if (f.problem) lines.push(`The advisor gave no complete fix note (${f.problem}), so work from the evidence.`);
    else lines.push("The advisor read why this ticket came back. This one rebuild has to settle it.");
    for (const [k, label] of Object.entries({ file: "File", wrong: "What is wrong", right: "What right looks like", test: "Test that proves it" })) if (f[k]) lines.push(`- ${label}: ${f[k]}`);
    if (f.evidence) lines.push(`Evidence:\n${f.evidence}`);
    if (f.plan) lines.push(`Fix plan:\n${f.plan}`);
    lines.push("Before you hand over, run that test and say in the build note that it passes.", "=== END FIX NOTE ===");
  }
  if (own) {
    lines.push("", "=== THE ADVISOR OWNS THIS TICKET ===",
      `It has been sent back ${Number(testRounds.loopState(item).countedSendBacks) || own.sendBacks} times. The advisor directs this build until the ticket passes:`,
      `- ${f && f.plan ? "Follow the fix plan above." : "There is no fix plan yet. Before you change anything, have the advisor write one"}${f && f.plan ? "" : ` (Agent tool, model "${ADVISOR_AGENT_MODEL}", ${ADVISOR_MODEL}; give it every earlier send-back and the code).`}`,
      `- Before you hand over, show the advisor your diff and test results against the plan, and put right what it finds. Hand over once it agrees.`,
      "- The advisor writes no code: every change is yours, on this ticket's own model.",
      "- Ask no person anything, unless it is something only a person can supply.",
      "=== END THE ADVISOR OWNS THIS TICKET ===");
  }
  return lines.join("\n");
}

// Extra line in a review fire: after a documents-only correction, that is all
// there is to review.
function reviewScopeLine(item) {
  const c = item && item.triage && item.triage.docsCommit;
  if (!c || c !== item.deployCommit) return "";
  return `\n   Review only the documents correction in ${c}. The code commit${commitsOf(item).length > 2 ? "s" : ""} before it (${commitsOf(item).filter((x) => x !== c).join(", ")}) already went through review and did not change.`;
}

function logLine(s, i, all) {
  const again = s.by === "person" && all.slice(0, i).some((x) => x.by === "person" && x.feedbackKey && x.feedbackKey === s.feedbackKey);
  return `- ${s.at} by ${s.by}${s.counted === false ? " (not counted)" : ""}: [${rework.causeLabel(s.cause)}] ${s.line}` +
    `${again ? " (the same words as before: the last fix missed it)" : ""}${s.route ? ` → ${rework.ROUTES[s.route]}` : ""}${s.action ? `, ${rework.ACTIONS[s.action]}` : ""}`;
}

// The text that starts an advisor session for one ticket.
function fireText(item, { projectId, projectName, deployBranch = "", contextState = "", prefix = "", suffix = "" }) {
  const t = item.triage;
  const r = item.lastFailureReason || {};
  const landing = t.from === "landing";
  const deadline = iso(ms(t.requestedAt) + TRIAGE_TIMEOUT_MS);
  const log = testRounds.loopState(item).sendBacks.slice(-8);
  const why = landing ? str(t.why, 8000) : str([r.summary, r.text].filter(Boolean).join("\n"), 8000);
  const run = r.run || {};
  return `${prefix}${TRIAGE_MARKER} "${projectName}" (projectId: ${projectId}) on the Backlog Tracker & FAQs board ===\n` +
    `Ticket ${item.id} was sent back. You are the advisor: decide the quickest safe way to get it moving. Follow ROUTINE_INSTRUCTIONS.md → "The Triage flow" and nothing else: no build, no code, no push, no comment on the ticket.\n` +
    `This decision is Claude Fable's (${ADVISOR_MODEL}). If this session runs as another model, hand the whole request to an Agent on model "${ADVISOR_AGENT_MODEL}" and write down what it decides. With no Fable, write route "none" and stop: the usual rebuild runs.\n` +
    `Decide within ${TRIAGE_TARGET_MINUTES} minutes. After ${deadline} the ticket is reverted and rebuilt without you.\n\n` +
    `Triage id: ${t.id}\nTicket: [${item.type === "bug" ? "Bug" : "Feature"}] ${item.title}\n` +
    `Sent back by: ${landing ? "the release: its change would not go on" : t.from}\n` +
    `On the release: ${commitsOf(item).join(", ") || "nothing of it"}${deployBranch ? ` (branch ${deployBranch})` : ""}\n` +
    `Its files were read from: ${item.patchBaseSha || "not recorded"}${item.patchCommit ? `, handed over as commit ${item.patchCommit}` : ""}\n` +
    (run.id ? `Failing run: ${run.url || run.id} (run ${run.id}, ${run.workflow || ""})\n` : "") +
    `Reason:\n${why || "none recorded"}\n\nEvery send-back so far:\n${log.map(logLine).join("\n") || "- none"}\n\n` +
    (t.takeOver ? `YOU NOW OWN THIS TICKET (${testRounds.loopState(item).countedSendBacks} counted send-backs). If it needs a rebuild, also write \`plan\`: the fix plan the build session follows until the ticket passes.\n\n` : "") +
    `Write one PATCH to backlogItems/${item.id} with updateMask.fieldPaths=triageDecision (a mapValue): triageId "${t.id}", route, cause, reason (two or three plain sentences), model (the exact model id that decided), decidedAt (now), and what the route needs:\n` +
    (landing ? "" : `- "docs-fix" (only a document is wrong): docs [{path, find, replace}]. Markdown files only; \`find\` is text that is in the file exactly once.\n`) +
    `- "repackage" (the change is right, its files were not): baseSha, the full commit id its files were really read from; commit, only when the right files are in another commit of this ticket.\n` +
    `- "reapply" (it clashed with another ticket): baseSha, only when the one recorded is wrong.\n` +
    (t.from === "tests" ? `- "rerun-test" (an unrelated test): test {file, name}; evidenceRunId, a run without this ticket in which the same test failed. A test that fails because of this ticket is never unrelated.\n` : "") +
    `- "rebuild" (the code is wrong): fix {file, wrong, right, test}, all four${t.takeOver ? ", and plan" : ""}.\n` +
    `The automation checks each one against the repository and rebuilds as usual when it does not hold.${t.from === "person" ? " A person sent this back: every point they made has to be acted on." : ""}\n` +
    `Put your reasoning in the ticket's history (backlogItems/${item.id}/contextHistory, kind "advisor").` +
    `${contextState ? `\n\nCurrent state of the ticket:\n${str(contextState, 12000)}` : ""}\n\nThe ticket:\n${str(item.desc, 10000)}${suffix}`;
}

module.exports = {
  TRIAGE_TARGET_MINUTES, TRIAGE_TIMEOUT_MS, CARRY_OUT_MAX_MS, TRIAGE_MARKER, ROUTES, ROUTE_CAUSE,
  sendBackId, isOpen, heldLanding, decisionOf, step, fromOf, requestFields, relandOf, minutesSince,
  isDocumentPath, docsProblem, applyDocEdits, missingFromFix, checkDecision,
  lineChanges, joinChanges, isPartOf, sameChanges,
  testReach, touchedByTest, failingCases, namesTest, onlyThisFailed,
  noteText, fixNoteFor, fixNoteBlock, reviewScopeLine, fireText,
};
