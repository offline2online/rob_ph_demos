"use strict";
// The short comment for each of the automation's own messages
// (9Gxdfdteegh4JzjnJ1La). ticket-context.js can shorten any text, but it can
// only pick a sentence out of it, and for these messages the picked sentence
// was the wrong one: a failed live deploy read "The card stays in Merged to
// Main". So every message the automation writes that can be over the limit has
// its short form here: what happened, then "Next: …", in plain words, with no
// commit ids, files, models or links. The full text stays in the history.
//
// It is one table, not a second text at each call, because the trigger and the
// one-time conversion only have the stored text, and because one comment can
// join two messages (a conflict and a warning), where the serious one wins.
//
// Adding a message to the automation: add its row. test/note-shorts.test.js
// reads every appendNote call in run-backlog-automation.js and fails on one
// that can be too long and has no row.

const LIMIT = 160;

// What a refused or sent-back ticket does next: the end of selfHealPlan's
// sentence (run-backlog-automation.js) says which.
const rebuildNext = (t) =>
  /senior model takes it from here|next build is the senior model's|goes to the senior model/.test(t) ? "the senior model rebuilds it."
    : /release is closing|train is closing/.test(t) ? "it is rebuilt by itself once this release has merged."
      : "it is rebuilt by itself.";
// What a build that did not run does next (build-preflight.js silenceReroute).
const startNext = (t) => {
  const wait = /Tried again by itself in (\d+) minutes/.exec(t);
  const when = wait ? `in ${wait[1]} minutes` : "now";
  if (/stays on Fable/.test(t)) return `it waits for Fable and is tried again ${when}.`;
  if (/Re-routed to /.test(t)) return "it starts again now, on the next best model.";
  return `it is tried again by itself ${when}. Nothing to answer.`;
};
const buildNext = (t) => (/closing/.test(t) ? "it is built by itself once this release has merged." : "it is built now, by itself.");
const DEPLOY_AGAIN = "someone clicks Deploy to Main again to apply it.";
const BY_HAND = "a person has to revert it by hand.";
const failedTests = (label) => `The ${label} failed on this ticket`;

function overlap(t, { fit }) {
  const names = (re) => [...new Set([...t.matchAll(re)].map((m) => m[1]))];
  const conflicts = names(/(?:^|\. )Conflicts with ([^:]+?)'s train: /g);
  const shared = names(/(?:^|\. )Also changed on ([^:]+?)'s train: /g);
  const owners = names(/(?:^|\. )Changes ([^:]+?)'s files: /g);
  const list = (a) => fit(a.join(" and "), 50);
  if (conflicts.length) return [`Conflicts with ${fit(conflicts.join(" and "), 44)}'s release: the two do not merge.`, "someone merges one into the other before either is approved."];
  if (owners.length) return [`Changes files that belong to ${list(owners)}. A warning, not a refusal.`, "that project takes in main after this ships."];
  return [`${list(shared)}'s release changes some of the same files.`, "nothing to do, unless the two conflict when they merge."];
}

function deployFailed(t) {
  const states = [...t.matchAll(/\((never dispatched|no result after 2 hours|[a-z_]+)(?=[:)])/g)].map((m) => m[1]);
  if (states.length && states.every((s) => s === "never dispatched")) return ["Merged, but the live deploy never started, so this is not live yet.", "someone starts the deploy on GitHub."];
  if (states.length && states.every((s) => s === "no result after 2 hours")) return ["Merged, but the live deploy gave no result, so this may not be live yet.", "someone checks the deploy on GitHub."];
  return ["Merged, but the live deploy failed, so this is not live yet.", "someone re-runs the deploy."];
}

// recordAttemptFailure's verbs.
const tries = (verb) => (/^merge/.test(verb) ? "merge this ticket" : /^take/.test(verb) ? "take this ticket off the release" : /^revert/.test(verb) ? "revert this ticket" : "land this ticket");

// [how the message starts, (text, match, tools) => [what happened, what happens next]]
// First match wins.
const SHORTS = [
  // ── Landing ─────────────────────────────────────────────────────────────
  // Keeps the opening the Testing loops report finds a first build by.
  [/^Committed to the project's integration branch/, (t) => ["Committed to the project's integration branch, ready to test.",
    /a person has to review and merge it on GitHub/.test(t) ? "once approved, a person has to review and merge it on GitHub."
      : /Union-merged /.test(t) ? "the review checks the lines merged with another ticket's."
        : "it ships once every ticket in this release is approved."]],
  [/^(?:Conflicts with|Also changed on|Changes) [^:]+?'s (?:train|files): /, (t, m, x) => overlap(t, x)],
  [/^Re-patched, but the new patchFiles are identical/, () => ["Built again with no change: the same work is already in this release.", "someone tests it."]],
  [/^No commit of its own: /, () => ["Another ticket in this release already carries this change.", "someone tests it as usual; it ships with that release."]],
  [/^No commit made: /, () => ["No change was needed: this work is already on main.", "someone checks it; there is nothing to deploy."]],
  [/^Built, and held for the next release: /, () => ["Built, and held for the next release: this one is already closing.", "it lands by itself once that release has merged."]],
  [/^Built on .+?, not Claude Opus: /, () => ["Built on the next best model: Claude Opus was not available.", "it is reviewed and tested as usual."]],
  // ── Refused ─────────────────────────────────────────────────────────────
  // "Not built yet:" is looked for word for word by run-backlog-automation.js.
  [/^Not built yet: /, () => ["Not built yet: this release's branch conflicts with main.", "someone merges main into it by hand; this ticket then lands by itself."]],
  [/^Not built: this ticket's description still has an unfilled/, (t) => ["Not built: the ticket's description still has a section to fill in.", rebuildNext(t)]],
  // Test steps the build did not prove (step-results.js).
  [/^Not built: (test steps? \d[^.]*)\./, (t, m, x) => [`Not built: ${x.fit(m[1], 100)}.`, rebuildNext(t)]],
  [/^Not built: a PH Website ticket needs at least one working preview/, (t) => ["Not built: the change came without a working preview link.", rebuildNext(t)]],
  [/^Not built: since this patch was written/, (t) => ["Not built: another change landed in the same places first.", rebuildNext(t)]],
  [/^Not built: its ownership record has a mistake/, (t) => ["Not built: the ownership record it hands over has a mistake.", rebuildNext(t)]],
  [/^Not built: this patch adds a migration/, (t) => ["Not built: another ticket already uses the same migration number.", rebuildNext(t)]],
  // The fact check before testing (fact-check.js).
  [/^Not built: its statements about other companies cannot be checked/, (t) => ["Not built: its statements about other companies came without their sources.", rebuildNext(t)]],
  [/^Not built: a source address does not exist/, (t) => ["Not built: a page it names as a source does not exist.", rebuildNext(t)]],
  [/^Not built: the fact check, in a run of its own, did not pass (\d+)/, (t, m) => [`Not built: ${m[1]} statement${m[1] === "1" ? "" : "s"} did not pass the fact check.`, rebuildNext(t)]],
  [/^Fact check asked for: (?!.* reads this patch)/, (t) => ["Built. A separate run is checking its facts against their sources.", /Not read by the automation: /.test(t) ? "it goes to testing once every source is read and they pass." : "it goes to testing once they pass."]],
  [/^Fact check asked for: .* reads this patch/, () => ["Built. A separate run is checking that no fact is missing from its list.", "it goes to testing once that run agrees."]],
  [/^Fact check passed: /, () => ["Its facts passed their check, in a run of its own.", "it goes to testing."]],
  [/^Not built: this patch changes /, (t) => ["Not built: the change left out the document that describes it.", rebuildNext(t)]],
  [/^Not built: These tickets wait for each other/, () => ["Not built: this ticket and another one wait for each other.", "someone picks which builds first, in Edit item, \"Builds after\"."]],
  // Owner-only agent tickets (functions/index.js, owner-firing.js).
  [/^(Not \w+): Only \S+ can start this agent ticket/, (t, m) => [`${m[1]}: only its owner can start this agent ticket.`, "its owner starts it."]],
  [/^(Not \w+): Not started: \S+ has no personal Claude Routine/, (t, m) => [`${m[1]}: this agent ticket's owner has no Claude Routine of their own yet.`, "the owner sets one up in Settings, My Claude Routine."]],
  [/^Not rebuilt: sent back (\d+) times/, (t, m) => [`Not rebuilt: this ticket was sent back ${m[1]} times.`, "someone decides: rewrite it, split it or build it again."]], // until 22 Dec 2026
  [/^Not landed: this is video or animation work/, () => ["Not landed: video and animation work is built on Fable only, and this was not.", "it is queued for Fable again by itself."]],
  [/^Cannot be delivered by /, () => ["Not landed: this changes workflow files, which the pipeline is not set up to push.", "a person pushes it by hand, or sets up the workflow app."]],
  [/^Refused to push this workflow change/, () => ["Not landed: the pipeline may not push this kind of workflow change.", "a person has to push it by hand."]],
  [/^This item has no projectId/, () => ["Not landed: this ticket is not in a project.", "someone moves it into one, then builds it again."]],
  [/^Refused to apply this patch: /, () => ["Not landed: this project's repo folder is not set correctly.", "someone sets it on the project's Docs page, then builds this again."]],
  [/^A build session that had been superseded handed back/, () => ["A build that had been replaced handed back a change; it was not used.", "the current build carries on. Nothing to do."]],
  [/^A second build session handed back a patch after/, () => ["A second build of this ticket was discarded: the first has already landed.", "if the landed version is wrong, use Failed testing."]],
  [/^Gave up after (\d+) failed attempts to (.+?) this item\./, (t, m) => [`Gave up after ${m[1]} failed tries to ${tries(m[2])}. Its work is kept.`, "a person has to look; the error is in the agent context."]],
  [/^(\d+) failed attempts to (.+?) this item\./, (t, m) => [`${m[1]} tries to ${tries(m[2])} failed, and it is still being tried.`, "a person has to look; the error is in the agent context."]],
  [/^Attempt (\d+) to (.+?) this item failed/, (t, m) => [`A try to ${tries(m[2])} failed.`, "it is tried again by itself."]],
  // ── Tests ───────────────────────────────────────────────────────────────
  [/^The (.+?) failed on this ticket's own commit .*Re-running it once/s, (t, m) => [`${failedTests(m[1])}.`, "they run once more, in case it is a flaky test. Nothing to do yet."]],
  [/^The (.+?) failed twice on this ticket's commit/, (t, m) => [`${failedTests(m[1])} twice.`, "they run on main without it, to see whose failure it is."]],
  [/^The (.+?) FAILED on this ticket's own commit/, (t, m) => [`${failedTests(m[1])}, so the release cannot deploy.`, "if the failure is this ticket's, it is sent back by itself."]],
  [/^The train is red: (.+?) failed at \w+, (.+) \([^()]*\)'s commit, not this ticket's change/, (t, m, x) => [`Release held: the ${m[1]} failed on ${x.fit(m[2], 50)}, not on this ticket.`, "nothing to do here."]],
  [/^The train is red: (.+?) failed at /, (t, m) => [`Release held: the ${m[1]} failed, on no single ticket.`, "whoever approves the deploy fixes the branch or sends the cause back."]],
  [/^Train was red for (.+?)(?: because of .*)?; green again/s, (t, m) => [`The release was held for ${m[1]} by failing tests; they pass again.`, "nothing to do on this ticket."]],
  [/^Passed on re-run: (.+?) failed on this ticket's commit/, (t, m) => [`The ${m[1]} failed, then passed when run again. Not sent back.`, "if this ticket touches that area, check it before approving."]],
  // The heads of these two are read word for word (test-rounds.js, rejection-summary.js).
  [/^Not sent back: main is broken, not this ticket\. /, () => ["Not sent back: main is broken, not this ticket.", "someone fixes main; this ticket is then tested again by itself."]],
  // The advisor's one comment on a send-back (triage.js → noteText): already two
  // short lines, with the reasoning under them.
  [/^((?:Sent back|Not this ticket's fault|Another ticket changed)[^\n]*)\nNext: ([^\n]+)/, (t, m) => [m[1], m[2]]],
  [/^(Sent back automatically \(Failed testing \[[^\]]+\]\): )(?:Why: ([^\n]*)\n)?(.*)/s, (t, m, x) => {
    const label = /^(.+?) \([\w.-]+\) failed on this ticket's own commit/.exec(m[3]);
    const why = m[2] ? x.plain(m[2]) : "";
    const next = /advisor looks at it first/.test(m[3]) ? "the advisor picks the quickest safe fix."
      : /senior model/.test(m[3]) ? "the senior model rebuilds it." : "it is rebuilt by itself.";
    const head = `${m[1]}${why ? "Why: " : ""}`;
    return [`${head}${x.fit(why || `The ${label ? label[1] : "tests"} failed.`, LIMIT - head.length - next.length - 7)}`, next];
  }],
  [/^Main is green again \(\w+\), but merging it into .+? conflicted/, () => ["Main is fixed, but merging it into this release conflicted.", "someone merges main in by hand; the tests then run again."]],
  [/^Main is green again \(\w+\), but taking it onto .+? failed/, () => ["Main is fixed, but bringing it into this release failed.", "someone merges main in by hand."]],
  [/^Main is green again \(\w+\)\. Merged it into/, () => ["Main is fixed, and this release now has the fix.", "the tests run again and judge this ticket."]],
  [/^The (.+?) never reached a result on this ticket's commit/, (t, m) => [`The ${m[1]} never finished on this ticket, so they were started again.`, "nothing to do; the result shows here."]],
  [/^Every (.+?) run on this ticket's commit .+? also held/, (t, m) => [`The ${m[1]} are run again: earlier runs also held a change since taken off.`, "nothing to do; no ticket is sent back until they report."]],
  [/^This ticket's (.+?) runs all held /, () => ["This ticket could not be tested again on its own.", "it is judged together with the tickets above it. Nothing to do."]],
  [/^Staff Kanban E2E: .+? still fails after (\d+) automatic fix attempts/, (t, m) => [`A Staff Kanban test still fails after ${m[1]} automatic fixes.`, "a person has to look; the release cannot merge until it passes."]],
  [/^Staff Kanban E2E: .+? failed on /, () => ["A Staff Kanban test failed in this release.", "a fix ticket was raised and is being built. Nothing here waits on it."]],
  [/^Raised automatically from /, () => ["Raised automatically: a test failed in this release.", "it is built by itself."]],
  [/^Raised automatically: this case passed only on its retry/, () => ["Raised automatically: a test keeps passing only when it is run again.", "a build makes it reliable."]],
  [/^The test link has been rebuilding for over/, () => ["The test link is slow to rebuild and may still show the previous build.", "someone checks the rebuild on GitHub before testing."]],
  [/^Approved for deployment automatically: /, () => ["Approved automatically: only test files changed, and the tests passed.", "it ships with this release."]],
  // ── Sent back, taken off, reverted ──────────────────────────────────────
  [/^Refused at deploy for its own content[^]*? Its change is still on the website/, () => ["Refused at deploy, but its change is still on the website.", "the next deploy puts the old page back first, and this ticket is rebuilt."]],
  [/^Refused at deploy for its own content.*?Reason: (.*)/s, (t, m, x) => [`Refused at deploy: ${x.fit(m[1], 60)}.`, "it is rebuilt, and the other tickets deploy without it."]],
  [/^Refused at deploy, and it could not be taken off this release: .*\nWhat to do: (.*)/s, () => ["Refused at deploy. Another ticket is built on it, so nothing was deployed.", "send that other ticket back too; the note's details name it."]],
  [/^Taken off the train: reverted/, (t) => ["Taken off this release: its change was reverted.", /it is rebuilt automatically/.test(t) ? "it is rebuilt by itself."
    : /the same change goes back/.test(t) ? "the same change goes back on, from the right files." : "it waits in Backlog until someone starts it."]],
  [/^Sent back \d+ times/, (t) => [/^Sent back \d+ times/.exec(t)[0] + " without getting through.", "the senior model works out why and rebuilds it. Nothing to answer."]],
  [/^Sent back to Backlog: this card's change rode on/, () => ["Sent back to Backlog: the ticket that carried this change was taken off the release.", "it waits until someone starts it."]],
  [/^Could not take this ticket off the train automatically/, () => ["Could not take this off the release: later work conflicts, so the deploy is held.", "someone sends the later tickets back, or fixes the branch by hand."]],
  [/^Nothing of its own to revert: /, () => ["Back in Backlog. Its change came in with another ticket, which stays in the release.", "to remove the change too, send that ticket back."]],
  [/^Nothing to revert off /, () => ["Nothing to take off: this ticket's change is no longer in the release.", "nothing to do."]],
  [/^Revert request cleared: /, () => ["Not taken off the release: a new build already answered the failed test.", "it can be approved as usual."]],
  [/^Raised to Advanced after 2 failed rounds/, () => ["Raised to Advanced after 2 failed rounds.", "its next build runs on Claude Opus."]],
  [/^Could not revert automatically: /, () => ["Could not undo this change: later work conflicts with it.", BY_HAND]],
  [/^Could not push this revert: /, () => ["Could not undo this change: it touches workflow files the pipeline may not push.", BY_HAND]],
  [/^Revert requested, but this card has no mergeCommit/, () => ["Nothing was undone: this ticket has no merge on record.", "if a change has to come out, a person reverts it by hand."]],
  [/^Revert PR #\S+ .*was already open/, () => ["The change that undoes this ticket was already waiting.", "someone tests and approves it."]],
  [/^Opened \S+ to revert /, (t) => ["Ready to test: a change that undoes this ticket. It is still live for now.", /a person has to review and merge it on GitHub/.test(t) ? "once approved, a person has to merge it on GitHub." : "it ships once it is tested and approved."]],
  // ── Merging and going live ──────────────────────────────────────────────
  [/^The merge is on main, but /, (t) => deployFailed(t)],
  [/^Shipped in the deployment train /, (t) => /WARNING: this train changed a hosted service/.test(t)
    ? ["Merged to main, but a live deploy could not be started.", "someone starts that deploy on GitHub before testing the live site."]
    : ["Merged to main with this release.", /nothing a deploy follows/.test(t) ? "nothing, there is no deploy to wait for." : "the live deploy is checked."]],
  [/^Merged PR #\S+ to main/, () => ["Merged to main with this release.", "the live deploy is checked."]],
  [/^PR #\S+ was already merged/, () => ["Already merged to main, outside the pipeline.", "nothing to do."]],
  [/^PR #\S+ was closed without merging/, () => ["Not merged: its pull request was closed without merging.", "a person has to reopen it or move this ticket back."]],
  [/^Not merged by the pipeline: /, () => ["Not merged: this changes workflow files, which only a person may merge.", "someone merges it on GitHub, then clicks Deploy again."]],
  [/^WordPress step may be incomplete: /, () => ["Not deployed: the WordPress step may be incomplete, so nothing was merged.", DEPLOY_AGAIN]],
  [/^WordPress side NOT applied: /, () => ["Not deployed: the WordPress side was not applied, so nothing was merged.", DEPLOY_AGAIN]],
  [/^Not deployed: (.+?), so the PH Website train was not merged/s, (t, m) => [`Not deployed: ${/live check did not pass/.test(m[1]) ? "the WordPress live check did not pass"
    : /WordPress step failed/.test(m[1]) ? "the WordPress step failed" : /could not run/.test(m[1]) ? "the WordPress step could not run" : "the WordPress step is not recorded as done"}.`, DEPLOY_AGAIN]],
  [/^Adopted hand-pushed commit/, () => ["This ticket's change was already in the release; the two are now linked.", "nothing to do."]],
  [/^\S+ was reset to main because no card claimed its commits/, () => ["The release was emptied: no ticket claimed its work. A backup is kept.", "if the work is still needed, a person puts it back."]],
  // ── Starting a build ────────────────────────────────────────────────────
  [/^\[pre-flight\] (Model for this build: .+?)\. Why: /, (t, m) => [`[pre-flight] ${m[1]}.`, /stays queued for Fable/.test(t) ? "it builds, or waits for Fable if none can start." : "it builds, on another model if this one cannot start."]],
  [/^Usage limit reached \(/, (t) => { const at = /after (.+? Sydney time)\./.exec(t); return ["Stopped: a Claude usage limit is reached.", `it restarts by itself ${at ? `after ${at[1]}` : "when the limit lifts"}. Nothing to answer.`]; }],
  [/^Passed to the senior model \(/, () => ["Passed to the senior model, which makes the call and builds it.", "its build starts by itself. Nothing to answer."]],
  [/^Answer to the build's question \(taken automatically/, (t) => [`The build asked a question; ${/recommendation, without/.test(t) ? "the recommended answer" : "the best option"} was taken.`, "it is built again by itself. To steer it, add a comment."]],
  [/^The last build stopped without a patch, and a reply/, (t) => ["The last build stopped unfinished. The reply left here is taken as the answer.", buildNext(t)]],
  [/^The build stopped without packaging a patch/, () => ["The last build stopped unfinished.", "it is built again by itself. Nothing to answer."]],
  [/^The automatic rebuild requested at .+? never started/, (t) => ["The automatic rebuild never started.", startNext(t)]],
  [/^The build session started at .+? has been running for (\d+) hours/, (t, m) => [`This build has run for ${m[1]} hours and is not finished.`, /already the senior model's build/.test(t) ? "it may still finish; if not, the senior model tries again later." : "the senior model takes it over."]],
  [/^The build session started at .+? hasn't reported back after (\d+) minutes/, (t, m) => [`The build has not reported back for ${m[1]} minutes.`, "if it stays silent it starts again by itself. No click is needed."]],
  [/^The build session .*and so did the attempt before it/s, () => ["Two builds in a row stopped answering, so this one is marked as failed.", "it is tried again by itself."]],
  [/^Build session went quiet/, (t) => ["The build stopped answering.", startNext(t)]],
  [/^The build session started at .+? sent no first heartbeat/, (t) => ["The build did not start.", startNext(t)]],
  [/^The build session started at .+? never reported back/, (t) => ["The build never reported back.", startNext(t)]],
  [/^No Fable 5\.2 run was available/, () => ["Not built: no Fable run was available, and this ticket is built on Fable only.", "it is queued for Fable again now."]],
  [/^The "model-unavailable" flag was cleared/, () => ["The \"no model available\" flag was cleared.", "it is built again by itself."]],
  [/^The old "(.+?)" flag/, () => ["An old flag on this ticket was cleared.", "it is built again by itself. Nothing to answer."]],
  [/^This project's release is closing \(.*so it ships without this ticket/, () => ["This release ships without this ticket.", "its rebuild starts by itself once the release has merged."]],
  [/^Released: .* will not land, so this ticket no longer waits/s, () => ["No longer blocked: the ticket it waited for will not land.", "it is built by itself."]],
  [/^Released: /, (t) => ["No longer blocked: everything this ticket waited for has landed.", buildNext(t)]],
  // Queued behind another project's ticket (run-backlog-automation.js → placeAfterDependency, sweepBuildQueue).
  [/^No longer waiting for its dependency\. Queued: /, () => ["Its dependency is settled; still queued behind another project's ticket.", "it builds by itself when that ticket has landed."]],
  [/^Still queued: /, () => ["Still queued: another ticket for the same files is ahead.", "it builds by itself when that ticket has landed."]],
  [/^Queue: /, (t) => ["It is this ticket's turn in the queue.", buildNext(t)]],
  [/^The scheduled start \(.+?\) expired/, () => ["Not started: the ticket was held for over 24 hours past its scheduled time.", "set a new time or click Ready for Dev."]],
  [/^The scheduled start \(.+?\) was cleared without starting a build/, () => ["Not started: only this agent ticket's owner can schedule it.", "its owner sets a time."]],
  [/^Its scheduled start \(.+?\) is due, but the ticket is flagged/, () => ["Its scheduled start is due, but the ticket is blocked.", "it starts by itself once the block is cleared."]],
  [/^Its scheduled start \(.+?\) is due, but the project's release is closing/, () => ["Its scheduled start is due, but this release is closing.", "it starts by itself once the release has merged."]],
  [/^Its scheduled start \(.+?\) was not reached by/, () => ["Not started: it was still waiting when the night was over.", "the next night's run starts by itself."]],
  [/^Its scheduled start \(/, () => ["Its scheduled start came after it was already being built.", "nothing to do."]],
  // ── Other tickets, weekly check ─────────────────────────────────────────
  [/^Needs review: upstream contract changed\. "(.+?)", which this ticket builds after/s, (t, m, x) => [`Needs review: ${x.fit(m[1], 45)}, which this builds after, changed something it relies on.`, "its next build adapts to it."]],
  [/^This build changed an interface contract/, (t) => { const n = /Flagged (\d+) dependent/.exec(t); return [`This changed something ${n ? n[1] : "some"} other ticket${n && n[1] === "1" ? " relies" : "s rely"} on.`, "each is reviewed by its own next build."]; }],
  [/^(This week's|Last night's) check was missed: ([^\n]+?)\.(?=\s|$)/, (t, m, x) => [`${m[1]} check was missed: ${x.fit(x.plain(m[2]), 66)}.`, "the next check runs as planned."]],
  [/^This extra run did not finish: ([^\n]+?)\.(?=\s|$)/, (t, m, x) => [`This extra run did not finish: ${x.fit(x.plain(m[1]), 70)}.`, "the scheduled runs are not affected."]],
  [/^((?:Weekly|Daily|Extra) check of \S+ finished)\. /, (t, m) => [`${m[1]}.`, "the results are on Search & AI visibility."]],
  [/^Nothing was checked (in this extra run|this week|last night)/, (t, m) => [`Nothing was checked ${m[1]}, so no result was recorded.`, "the next check runs as planned."]],
  [/^The last (.+? missed)\. Latest reason: /, (t, m) => [`The last ${m[1]}.`, "this one runs at its scheduled time."]],
];

// The short comment for one of the automation's messages, or null when it is
// not one of them. tools: plain(text) → without ids, files and links;
// clip(text, max).
function automationShort(text, { plain, clip }) {
  const full = String(text).trim();
  const x = { plain: (s) => plain(s).replace(/[.\s]+$/, ""), fit: (s, max) => clip(plain(s) || "another ticket", max) };
  for (const [re, make] of SHORTS) {
    const m = re.exec(full);
    if (!m) continue;
    const [what, next] = make(full, m, x);
    const tail = `\nNext: ${next}`;
    return `${clip(what.replace(/…\.$/, "…"), LIMIT - tail.length)}${tail}`;
  }
  return null;
}

module.exports = { automationShort };
