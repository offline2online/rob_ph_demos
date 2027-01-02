# backlog-tracker

See [`REQUIREMENTS.md`](./REQUIREMENTS.md) for the full functional
specification — data model, board behavior, the notify/automation Cloud
Functions, and the FAQ / Help Center surface. This README covers setup and
deploy; that file covers what the system is actually for and why it's
built the way it is. Keep both in sync with the live copy on this
project's own Docs page (`requirementsMd`) — treat a divergence between
any of the three as a bug in whichever is stale.

**New here? Read [`START-HERE.md`](./START-HERE.md) first**: the reading order
by role, the ticket flow with the file and function that owns each step, and
a deploy map of every folder in the repo. The repo files it lists are copied
onto this project's Docs page; which files, and how each is cut to the
board's 20,000-character limit, is declared in
[`board-docs.json`](./board-docs.json) and checked by
`test/bt-handover-docs.test.js`.

## Deployment — the one correct way to ship a change (read this first)

There is exactly **one** thing that makes a code change live: a push to
`main` that touches anything under `backlog-tracker/` triggers
`.github/workflows/deploy-backlog-tracker.yml`, which runs
`firebase deploy --only hosting,functions,firestore:rules` for you. There
is no separate manual deploy step in the normal flow. Composite indexes
go in [`firestore.indexes.json`](./firestore.indexes.json), which the same
workflow deploys first, in its own step, with `--only firestore:indexes`
and **without** `--force` (29 Oct 2026): it creates the indexes the file
lists and never deletes one it doesn't, so an index made by hand from a
console link survives. Before that, nothing deployed indexes, so a query
needing one would have failed in production. Add the index a new query
needs to that file in the same change. **If a change hasn't
reached `main` through one of the two paths below, it is not live — a
card's status column is never proof, a green run in the Actions tab is.**

**Path A — a human, or a Claude session with a real git/GitHub credential,
pushes or merges normally.** Committing and pushing to `main` directly, or
merging a PR through the GitHub UI / `gh pr merge` with a real user or
GitHub App token, fires GitHub's native `push` webhook — the deploy
workflow starts automatically. Nothing further to do beyond confirming the
run appears (see "Verifying a deploy actually happened" below).

**Path B — the automated backlog pipeline
(`scripts/run-backlog-automation.js`, driven by
`.github/workflows/backlog-automation.yml`) merges a PR using its own
`GITHUB_TOKEN`.** GitHub deliberately suppresses `push` triggers for a
workflow's own `GITHUB_TOKEN` (anti-recursion protection) — a PR merged
this way does **not** auto-fire the deploy the way a human's merge does.
`finishTrain` in `run-backlog-automation.js` already knows this and
explicitly runs `gh workflow run deploy-backlog-tracker.yml` right after
every merge that touches `backlog-tracker/` or `faq/` (needs `actions: write` in
that workflow's own `permissions:` block — already set). **If you ever
touch `finishTrain`/`processMergePr`, or write any other code path that
merges a PR with `GITHUB_TOKEN`, you must keep or add that explicit
dispatch.** A
merge with no explicit trigger silently never deploys, even though the PR
is on `main` and the board says "Merged to Main (Live)." This was hit in
production once already — see "Notify Claude can't push" below for the
full incident — don't reintroduce it.

**Verifying a deploy actually happened** — do this whenever a fix is
"supposed" to be live, every time, not just when something looks wrong:
check `.github/workflows/deploy-backlog-tracker.yml`'s runs in the Actions
tab (or `gh run list --workflow=deploy-backlog-tracker.yml`) for one tied
to the merge/push commit, and confirm its "Deploy to Firebase" step
succeeded. Only that is real evidence a change is live.

**A green deploy run is real evidence the *server* has the new files —
it does not mean a given browser is showing them yet.** Firebase Hosting
was serving `index.html`/`js/**`/`css/**` with no explicit `Cache-Control`
header, which meant its documented default (`max-age=3600`) applied: a
browser that loaded the board any time in the hour before a deploy can
keep serving its own locally-cached copy of `app.js` on a plain reload,
with no error and no visible sign it's stale — the exact shape of the bug
report on item `dWJtVKC310qgMevZ3XPl` ("locked/greyed-out Backlog card"
merged and deployed successfully, then reported as "not working" ~14
minutes later, well inside that window). `firebase.json`'s `hosting.headers`
now pins `html`/`js`/`css` to `Cache-Control: no-cache, must-revalidate` —
the browser still caches them, but must revalidate with the server (a
conditional GET, cheap on a 304) before using the cached copy, so a fresh
deploy is visible on the very next full page load, no hard-refresh
required. Don't loosen this back to a bare `max-age` for these paths
without solving the staleness problem some other way (e.g. fingerprinted
filenames), since there's no build step here to make that safe.

**There is no separate manual deploy step to remember for the normal
flow.** The `firebase deploy --only ...` commands under "Ongoing:
redeploying after a code change" further down are a fallback for
deploying from a local machine (e.g. before the GitHub secret/IAM setup
below exists yet), not something to run routinely — every real deploy
should go through GitHub Actions so it's reproducible and never depends on
someone's local Firebase CLI state.

A real, Firestore-backed version of the Prototype Pipeline board (the
Claude Artifact at the root `CLAUDE.md`'s "Prototype Backlog" link), built
to answer one specific question: **can a web app tell Claude a project's
Backlog is ready, with no person relaying the message?**

The Artifact board can't — it has no server of its own, so "Notify Claude"
there is a manual flag someone has to click, and a person still has to
tell Claude in chat to go look. This app closes that gap: each project's
**Notify Claude** header button writes a `notifyRequestedAt` timestamp onto
that project's doc, which a Cloud Function
(`functions/notifyOnProjectReadyForReview`) watches for and fires once per
click — not once per item. (An earlier version also posted automatically
on every single new backlog item, which was noisy — one Slack message per
line typed or dictated, long before a project was actually ready for
anyone to look at. Removed in favor of the one-post-per-click below.)

That one function does two things, both scoped to the project and item
count at the moment of the click, and independent of each other (either
no-ops on its own if its secret(s) aren't set):

1. Posts to `NOTIFY_WEBHOOK_URL` — a plain webhook (Slack's "Incoming
   Webhook" is the simplest target) naming the project and exactly how
   many Backlog items will be actioned. Whoever's listening still has to
   relay this into a Claude conversation by hand, same as a plain webhook
   always would.
2. Fires a **Claude Code Routine's API trigger** directly (`POST` to
   `https://api.anthropic.com/v1/claude_code/routines/{id}/fire` with a
   bearer token), which starts a brand new Claude Code session immediately
   — no human needed in between. The Routine itself is created and owns
   its own prompt from `claude.ai/code/routines`, not from this repo; this
   function's only job is to tell it which project and what's currently
   sitting in that project's Backlog column.

A second header button, **Notify Claude — Deploy**, closes the same gap at
the *other* end of the pipeline: it appears only when a project has items
Approved for Deployment (already tested and confirmed, just waiting for
someone to merge their PRs), and its own Cloud Function
(`functions/notifyOnProjectReadyToDeploy`) fires the same Routine — but
with fire text that explicitly says "these are done, don't re-implement
them, just merge and mark published-live," since the Routine's own shared
prompt only knows how to interpret a "N items in Backlog" request. See
`REQUIREMENTS.md` → "Functional requirements — notification & automation"
for the full shape of both functions.

A third, narrower CTA — **Groom Backlog** — lives in the Backlog column's
own header (not the project-wide header row) and appears only when that
column is non-empty. Its Cloud Function (`functions/notifyOnProjectReadyForGrooming`,
watching `projects/{id}.groomRequestedAt`) fires the same Routine a third
way: fire text starting `=== GROOM REQUEST for "<project>" ===` asks it to
only classify (`category`) and summarize (`groomedSummary`/
`groomRequiredNotes`) every current Backlog item — explicitly no code, no
`patchFiles`, no `patchReady`, no `status` change — so someone can get an
AI read on what's sitting in Backlog without it turning into an
unrequested investigate-and-fix run. Progress shows the same way as the
other two, via `projects/{id}.groomRoutine`. See
`ROUTINE_INSTRUCTIONS.md`'s own "The 'Groom Backlog' flow" section for
exactly what a fired session does with this.

**Packages (4rc1t7zXf5o8q8BUTbQ5).** Groom Backlog only shows once the Backlog
holds more than `projects/{id}.groomThreshold` tickets (default 5; ⋮ →
Grooming settings, with `groomBudget`, default 10). The grooming pass also
writes `groomComplexity` (small/medium/large = 1/3/6 points) and `groomAreas`
per ticket. `public/js/groom-packages.js` batches groomed tickets into
packages by that budget — never by ticket count — and keeps tickets that share
an area in one package even over budget. Ticked packages are queued on
`projects/{id}.packageQueue`; `functions/package-queue.js`
(`onPackageQueueChanged`, `onPackageCardSettled`) builds them one batch at a
time through the ordinary Ready for Dev path, and a failed batch does not stop
the ones behind it. Tests: `test/groom-packages.test.mjs`,
`test/package-queue.test.js`. Each ticket still lands as its own commit on the
train (one session per card); one commit per batch is not implemented.

## Notify Claude can't push — how a fix actually reaches GitHub

The Claude Code session a Routine fire starts is a brand-new, bare
sandbox: no repo checked out, no git credentials, no GitHub-aware tools —
just generic shell/file/web access. It can genuinely investigate a Backlog
item and write the fix, but it has no way to `git push` a branch or open a
PR itself. We deliberately did **not** hand it a real GitHub credential to
close that gap: `backlogItems` is publicly, unauthenticatedly writable
(see `firestore.rules`), so anyone can write a `desc` — a malicious one
could try to prompt-inject the fired session into leaking a push-capable
secret it had been handed. Handing a fired session a scoped token doesn't
remove that risk, it just bounds it — so instead, no session fired this
way is ever given a GitHub credential of any kind.

Instead, the fired session packages a finished fix as **plain file
contents**, not a push. The exact rules for how a fired session behaves —
what to investigate, what to write to Firestore, when to leave an item
blocked instead of guessing — live in
[`ROUTINE_INSTRUCTIONS.md`](./ROUTINE_INSTRUCTIONS.md), not in the
Routine's own stored prompt: the Routine's prompt (owned at
claude.ai/code/routines, editable only there) is kept to a short bootstrap
that fetches that file fresh from this repo's `main` branch on every fire
and follows it exactly. **This means the actual workflow is controlled
here, in git, via normal PRs — update `ROUTINE_INSTRUCTIONS.md` to change
what a "Notify Claude" click does, not the Routine's config.** The short
version of what that file currently specifies:

- `backlogItems/{id}.patchFiles` — `[{path, content}]` for every
  changed/created file (full new content, not a diff — `content: null`
  means delete that path), plus `patchCommitMessage`. (`patchBranch`,
  `patchPrTitle` and `patchPrBody` are leftovers from the per-ticket-PR
  era; still accepted, no longer used.)
- Setting `patchReady: true` on the same PATCH is the signal — the item
  stays visually in Backlog (status doesn't change yet) until the step
  below actually gets the work onto the branch.

`.github/workflows/backlog-automation.yml` — a normal scheduled GitHub
Actions job (every 2 minutes, plus manual `workflow_dispatch`), running
on a trusted GitHub-hosted runner with its own per-run `GITHUB_TOKEN` —
picks up every `patchReady` item via
`backlog-tracker/scripts/run-backlog-automation.js`: checks out the
project's integration branch (see "The deployment train" below), writes
out `patchFiles` verbatim on top of it, commits, pushes, then PATCHes the
item to `status: "ready-for-testing"` with its commit sha and a preview
link. No AI is involved in this step at all, and no long-lived GitHub
secret exists anywhere in this pipeline — the runner's `GITHUB_TOKEN` is
minted and revoked by GitHub itself, per run.

**Notes are only ever appended.** A card's `notes` are its audit trail, so
neither this job nor a Routine session ever resends the array: `appendNote`
adds the entry in memory and marks it unwritten, and `patchItem` sends just
those entries in one `documents:commit` (an `appendMissingElements`
transform plus `currentDocument.exists: true`), alongside any other fields.
Routine sessions do the same (`ROUTINE_INSTRUCTIONS.md` → Setup → "Append a
note"). This replaced whole-array writes that erased the notes on seven
cards (4–15 Oct 2026). See `test/notes-append.test.js`.

### Ready for Dev starts one session per ticket (4 Oct 2026)

A Ready for Dev click (or `--notify` from a runner) starts **one Routine
session per selected ticket**, four at a time, each with the ticket's own
comments in its prompt (`fireBuildSessionsPerItem` in `functions/index.js`).
It used to start one session for the whole selection, which built one of
eight Display Types tickets and parked the rest. What keeps parallel builds
safe and moving:

- **`patchBaseSha`** — each session records the train commit it read its
  files from; `run-backlog-automation.js` three-way merges every patched
  file from it onto the train as it is when the patch lands, so a ticket
  that landed in between is never overwritten. A same-lines clash notes the
  card and rebuilds it once automatically (`autoRebuilds`).
- **Two tickets that only added lines at the same place both land** (29 Oct
  2026). On 29 Oct Staff Kanban sent 8 tickets at once; each appended a case
  to `test/kanban-mcp.test.js`, a name to the pinned tool list in
  `test/mcp-client.test.mjs` and a row to the tool tables in `MCP.md` and
  `kanban-staff-board/REQUIREMENTS.md`. `git merge-file` calls two
  insertions at one point a conflict, so one ticket landed per round and
  the rest were rebuilt, about 4 hours in all. Now, on
  `backlog-tracker/test/**/*.test.{js,mjs}` and any `*.md`, a conflict hunk
  where neither side changed or removed a base line keeps both additions,
  the branch's first, then the patch's (`unionMergeConflicts`, re-merged with
  `--diff3` so the base is known). Inside `mcp-client.test.mjs`'s pinned list
  this is done name by name, kept sorted. Any other hunk in the file, a path
  off that list (`functions/kanban.js` included) or a union that fails
  `node --check` stays a conflict and rebuilds as before. The card's
  "Committed to …" note names each union-merged file ("Union-merged …"), so
  a reviewer can check the order. Tests: `test/train-sync.test.js`.
- **An automatic rebuild is "requested", then confirmed or reported**
  (19 Oct 2026). The card note says a rebuild was *requested* and stamps
  `rebuildRequestedAt`. The notify function records the outcome of every
  fire on the card as `lastFire` (session id, or the error); a 429 or 5xx
  (or no answer) is marked `retrying` and the automation's sweep
  re-requests it — three attempts over about 15 minutes, fires spaced
  1.5 s apart, and the rest of a batch deferred once the endpoint says 429.
  A request older than 10 minutes with no session since is asked for again,
  twice at most; if it still has not started, the build is queued again on
  the next best model (`silenceReroute`; a ticket that is Fable's stays on Fable) with a
  note saying so. It is never marked errored or parked, and nobody has to
  click Ready for Dev. `rebuildRequestedAt` is stamped afresh by each new
  request and cleared once a session starts. See `REQUIREMENTS.md` →
  "Heartbeats and build attempts". Tests: `test/rebuild-requests.test.js`,
  `test/build-preflight.test.js`, `test/notify-fanout.test.js`.
- **Build order** (`functions/build-order.js`, 14 Nov 2026) — dependencies
  are read from the Dependencies section at intake (`onBacklogItemDependencies`)
  and can be set under Edit item → Builds after or over MCP; a Ready for Dev
  click holds a ticket whose dependency is still in Backlog, and queues
  tickets likely to touch the same files one behind another (`queuedAfter`,
  released by `sweepBuildQueue`). REQUIREMENTS.md → "Build order"; tests:
  `test/build-order.test.js`.
- **`dependsOnItemIds` + `blocked`** — a ticket that needs another's code
  waits flagged `blocked.reason: "waiting-on-dependency"` (not a question:
  the card reads "Waiting for: <ticket title>" with a link, no Answer button,
  never counted as waiting on your answer, no notification). `releaseDependents`
  and `sweepDependencyWaits` clear the flag and start its build when everything
  it waits for has left Backlog (reached Ready for Testing or beyond); the
  sweep also converts old dependency waits that were raised as
  `waiting-on-input` ("Waits for <id>"). `waiting-on-input` is only for one
  plain-English question with its options. Tests: `test/parallel-builds.test.js`.
- **Answering a blocked ticket** — a Backlog card with `blocked.reason` and a
  `blocked.note` has an **Answer** button (`forum`). It opens the Resolve modal
  on the note's question; Send appends "Answer to the build's question: …" as
  a comment, clears `blocked` and, unless the train is locked, requests a build
  of that card alone (`notifyItemIds: [id]`). Ready for Dev counts only
  buildable cards (not blocked, not `patchReady`); when only blocked cards
  remain the header shows "N waiting on your answer". A click that finds only
  blocked cards writes `notifyRoutine` status "error" with the reason.
- **`buildSession`** — each session reports on its own card; the button
  shows "Deving… N/M" and each card unlocks when its own session reports.
- **Claude usage limits** (22 Dec 2026) — a refused fire that names a usage
  limit, or a session that reports one, caps that model for that Claude
  account (`functions/usage-limits.js`, `systemStatus/usageLimits`). A ticket
  with no other model to use stops with a large "Usage limit reached" tag
  (`backlogItems.usageLimit`), uses no retries, and restarts by itself when
  the limit lifts, in build order, three at a time (`sweepUsageLimits`). A run
  that is accepted and then dies cannot be read, so it says "Build not
  started" and is tried again less and less often. See `REQUIREMENTS.md` →
  "Claude usage limits". Tests: `test/usage-limits.test.js`.
- **Sessions that cannot start** (24 Dec 2026): `functions/routine-starts.js`
  holds the rules and `sweepRoutineStarts` counts failed starts per ticket and
  per Routine in `systemStatus/routineStarts`. Three in a row on one ticket, or
  two tickets within an hour, make one Needs attention entry for that Routine
  ("Builds are not starting · since <time> · <n> tries") with the likely cause;
  its first heartbeat clears it. A ticket keeps one retry note however many
  tries. While a Routine does not start, its tickets are held (`startHold`), one is
  tried every 10 minutes and the first start releases the rest in build order;
  `onRoutineNotStarting` posts one message per spell through `NOTIFY_WEBHOOK_URL`. See `REQUIREMENTS.md` → "Sessions that cannot start". Tests:
  `test/routine-starts.test.js`, `test/start-hold.test.js`.
- **Questions that reach a person** (22 Dec 2026) — only one the senior model
  wrote, with two or three answers to click. See `REQUIREMENTS.md` →
  "A question that does reach a person".
- **Heartbeats and build attempts** (14 Nov 2026) — a session also sends
  `buildSession.heartbeatAt` / `.phase` / `.attemptId` when it starts, at
  each phase change and at least every 10 minutes; the locked card shows
  "Testing · heard from 3 min ago" (warning colour after 6 minutes). No
  first heartbeat in 6 minutes, or none for 20, and the session is started
  again at once on the next best model (21 Dec 2026, never parked as
  waiting-on-input; see "Advisor pre-flight" below); a beating session is
  never restarted, and after 3 hours it goes to the senior model. Each fire carries a `buildAttemptId` the card
  stores, and a patch handed back under an older one is refused, so a ticket
  is not built twice. A session runs `npm run test:fast` (plus
  `npm run test:fast-ui` for a `public/` change) and leaves the long suites
  to the train. See `REQUIREMENTS.md` → "Heartbeats and build attempts".
- **Per-ticket model** (13 Nov 2026) — `backlogItems.model` is `standard`
  (default) or `advanced` (Claude Opus only), set from New item / Edit item
  → Model or MCP `create_backlog_item` / `update_backlog_item`. Each fire
  carries `modelRequirementBlock(item)` (`functions/model-requirement.js`):
  an Advanced ticket is built on Opus, handed to an Opus subagent, or not
  built and flagged `blocked.reason: "model-unavailable"` ("Not built: needs
  Opus", cleared with ×). Sessions record `builtByModel` / `reviewedByModel`
  (pipeline fields), shown on the card's "Advanced · Opus" chip and in Edit
  item; `run-backlog-automation.js` refuses an Advanced patch whose
  `builtByModel` is not an Opus. Since 18 Nov 2026 it judges the patch by
  the requirement its build was fired with (`lastFire.model`) when the model
  is the classifier's, and the classifier no longer changes `model` while a
  build is in flight or scores the Test steps and Dependencies sections. An
  admin can register an Advanced (Opus) Routine with the MCP tool
  `set_advanced_routine_binding` (server-only `modelRoutineBindings/advanced`);
  Advanced tickets bound for the shared Routine then fire on it. See
  `REQUIREMENTS.md` → "Per-ticket model requirement". A third value, Fable
  (`model: "fable"`, 14 Dec 2026), is for video and animation work: built and
  reviewed on Claude Fable 5.2 only, flagged "Not built: needs Fable" when no
  Fable run is available (`REQUIREMENTS.md` → "Fable 5.2 for video and
  animation").
- **Advisor pre-flight: a model never blocks a ticket** (21 Dec 2026) —
  `functions/build-preflight.js` picks each build's model before the
  Routine fires and records it on the card (`preflight`, a "[pre-flight]"
  note): a ticket for a video → Fable 5.2 always, a person's choice
  kept, a bare mention of video or animation on Auto → Fable 5.2, else cost
  versus quality (Standard for copy, content and small fixes, Advanced for complex or multi-file code). The session's first step
  is an advisor review that refines Test steps, Dependencies and Spec
  reference (never the Outcome). A session with no heartbeat in 6 minutes is
  re-routed to the next best model (`modelFallback`); an Advanced ticket
  with no Opus is built on another model and lands with a note. Fable work
  never falls back: it stays queued for Fable, retried by itself,
  with one notice (`startNotice`) on the card.
  One function, `fableDecision`, says whether a ticket is Fable's, for the
  pick, the re-route, the held starts and the guard on a finished patch
  (30 Dec 2026). "Do not use Fable" in the Outcome is kept; with a video asked
  for as well, the ticket is held once until it is edited. The
  "not built: needs Opus/Fable" flags above are gone; old ones are cleared
  by `sweepModelWaits`. See `REQUIREMENTS.md` → "Advisor pre-flight at the
  build trigger".
- **Model, skills and tools chosen per ticket** (16 Nov 2026, "Flow 8/9") —
  `public/js/model-suggest.js` (generated CommonJS copy
  `functions/model-suggest.js`, `scripts/gen-model-suggest-cjs.sh`) suggests
  the model from the ticket at intake and records why (`modelSuggested`);
  `model` follows it unless a person chose one. Two failed rounds raise a
  Standard ticket to Advanced; an Advanced ticket reviewed on a non-Opus is
  not reviewed; Advanced and security/pipeline tickets are reviewed without a
  click when they land. Skills come per project and per area
  (`functions/skill-bindings.js`), `ph-designer` for every UI ticket;
  `projects/{id}.requiredConnectors` and a project's own Routine
  (`projectRoutineBindings`, write-only) are on the Docs page; ⋮ → Builds by
  model. See `REQUIREMENTS.md` → "Chosen per ticket automatically".

Tests: `test/notify-fanout.test.js`, `test/parallel-builds.test.js`.
`ROUTINE_INSTRUCTIONS.md` → "Parallel builds" is the session side.

### Scheduled builds — Sydney time for everyone (21 Dec 2026)

A Backlog ticket can be given a start time instead of a click: Edit item →
**Start the build at (Sydney time)**, or `scheduledBuildAt` on the MCP
`create_backlog_item` / `update_backlog_item` tools. Every time is Sydney time
(AEST/AEDT) on the board, over MCP and in notes (`public/js/schedule-time.js`),
so people and agents mean the same moment. The backlog automation's
`sweepScheduledBuilds` starts it at or shortly after that time (its own cadence;
there is no Cloud Scheduler) as the pipeline's own build request, so an agent
ticket fires on its owner's Routine; only the owner can schedule an agent
ticket. A flagged ticket or a closing release holds it until that clears (up to
24 hours). **Auto-build when the time comes** (29 Dec 2026) is a switch on every
schedule, on by default (`autoBuild`): off, the ticket goes back to the Backlog column
at that time and waits for Ready for Dev. Full rules: `REQUIREMENTS.md` → "Scheduled builds in Sydney time".

**Scheduled tasks have their own panel (22 Dec 2026).** The clock icon in each
project header opens a side panel with that project's scheduled tasks
(`public/js/schedule-panel.js`; rules in `schedule-time.js`; address
`#scheduled/<projectId>`). A ticket waiting for its time is there and not in the
Backlog column; it returns to the board when it starts or its schedule is
cleared. A recurring task is one record, `scheduleSeries/{id}`, that the panel,
the next-run step and the missed-week check all read; the weekly visibility
check is the first. Edit, run now, pause, resume and remove are in each row's ⋮
menu. Full rules: `REQUIREMENTS.md` → "The Scheduled panel".

**Recurring tasks made over MCP** (23 Dec 2026, ticket 6BjqQaeN0XKqfcRPYq4w): an
admin's agent creates a recurring task directly with `create_scheduled_task`
(title, instructions, recurrence, model, optional owner) and lists, updates,
pauses, resumes or removes it with `list_scheduled_tasks`, `update_scheduled_task`,
`pause_scheduled_task`, `resume_scheduled_task` and `delete_scheduled_task`
(`functions/scheduled-tasks.js`, rules in `functions/scheduled-tasks-core.js`). It
runs every day, every 1, 2 or 4 weeks on a weekday, or monthly on a day from 1 to
28, at a Sydney time. It shows in the panel at once; the automation
(`sweepScheduledTasks`) then gives each run its ticket 24 hours before it starts,
with the instructions as its Outcome, and records how each run went. Full rules: `REQUIREMENTS.md` →
"Recurring scheduled tasks over MCP".

### The weekly visibility check schedules itself (22 Dec 2026), or runs every day (27 Dec 2026)

The search and AI visibility check is a ticket in this project that runs,
closes itself and is followed by the next (Mondays 6:40 am Sydney time unless changed). Set to
every day (Scheduled panel → Edit time or frequency, or `set_visibility_check_schedule {cadence:
"daily"}`) it runs overnight, 12:30 am Sydney time, is over by 6:00 am and never starts in working
hours. It only measures; the fixes stay weekly (below).
A run's ticket is made only 24 hours before its start; until then it is the
"next run" time on the task's row in the Scheduled panel, with no ticket in
Backlog (23 Dec 2026; one made earlier is withdrawn and made again a day before).
`sweepWeeklyVisibility` in the backlog automation keeps the chain
(`functions/weekly-visibility.js`), so a failed, stalled, dropped or archived run
only costs that run: the next ticket says "Last scheduled run was missed" under
Needs attention, with the reason in its comments. It is a data run: no patch,
test or release. An admin changes the day, time or frequency, pauses or
stops it in the project's Scheduled panel, or with the MCP tool
`set_visibility_check_schedule`. **It needs `www.google.com`**: the build
environment refused that address on 22 Dec 2026 and has read all 66 questions since 24 Dec 2026.
**ChatGPT and Perplexity are read through their official APIs, asked by the server** (29 Dec 2026):
an admin adds the two keys in Settings → Integrations & MCP → API keys → Search & AI, where they are
stored encrypted. The run's session calls the MCP tool `ask_visibility_engine`; the server decrypts the
key, asks and records the rows (`functions/visibility-engines.js`), so no session ever holds a key.
ChatGPT is asked at `https://api.openai.com/v1/responses` (model `gpt-6.2-sol`), Perplexity at
`https://api.perplexity.ai/v1/agent` (the Agent API, model `perplexity/sonar`, the question as `input`, the
`web_search` tool required), which needs paid credit. Its Sonar API (`/chat/completions`) is retired and is not
used. When Perplexity refuses, the run says why in plain words with the HTTP status and Perplexity's error type,
such as "out of API credits (HTTP 402 from api.perplexity.ai, error type insufficient_quota)", and the other
engines carry on.
**Never put one in an environment variable**, code, a ticket or a comment: nothing reads it there. Without its key an engine stays "Not set up", and the run
reads **Needs a look** in the Scheduled panel with the reason, the first time: that goes for any
surface with no rows. Copilot has no official route, so it is not asked; Gemini is no longer checked. Its Routine also needs the PH Agent Console
connector, the only way to save results. Full rules: `REQUIREMENTS.md` → "The weekly
visibility check".

Until Google can be opened there, a check is recorded by hand: save the rows with
`record_visibility_check`, then click Run now on the check's row in the Scheduled
panel. That run closes the check with the hand-recorded rows.

### Answer Engine fixes: one ticket a week, and each check reports on the last ones (23 Dec 2026)

Once a week (Mondays 9:00 am Sydney time unless changed), `sweepAnswerEngineFixes` creates one build
ticket in PH Website, "Answer Engine fixes: week of <date>", however often the check runs
(`functions/answer-engine-fixes.js`). Its brief comes from the stored rows of every check since the last one: three
questions per focus group, with the vendors named, the sources, our rank and the owner
page. A ticket's target questions (`backlogItems.targetQuestionIds`: Edit item, or MCP) let
later checks say whether it worked: the check's comment and Search & AI visibility →
"Did last week's fixes work" show each question before and after, on Google's results only
(`public/js/visibility-fixes.js`; its copy in `functions/` is made by
`node test/visibility-fixes-copy.mjs --write`). The comment also lists answers waiting
over seven days and fixes built but not live, and a gap that widened, the last 7 days against
the 7 before over the questions answered in both, is under Needs attention. A question whose live fix still waits for its 14 days of checks is not asked for again,
nor is one that reads "Needs another approach": 14 unchanged days counted from the first
of its fixes, which another weekly ticket never restarts. It leaves that state when a week
moves, or when a fix that is not a weekly ticket goes live. Day, time, pause and remove: PH Website's Scheduled panel. Full rules:
`REQUIREMENTS.md` → "The weekly fixes ticket".

### The weekly blog post schedules itself (23 Dec 2026)

PH Website has a second recurring task, `scheduleSeries/weekly-blog`: a ticket that
runs every Monday at 10:00 am Sydney time, scans the week's news, drafts the blog
post and its LinkedIn copy and raises one approval on Staff Kanban. The automation
(`sweepWeeklyBlog`, `functions/weekly-blog.js`) reads that approval; approved
before 7:00 am Tuesday, a second short session schedules the post for 7:00 am.
Not approved by then, the post stays a draft and nothing is published. Its Routine
needs the personalisationhub.com WordPress MCP, the PH Agent Console connector and
web search. As for every recurring task, a run's ticket exists only from 24 hours
before its start; one found waiting earlier is withdrawn, and the same ticket comes
back a day before the run with its comments and agent context. Full rules:
`REQUIREMENTS.md` → "The weekly blog post".

### The deployment train — one branch and one PR per project

**Late arrivals, the deploy queue and shared files (15 Nov 2026,
wPoSOXfp8Em06Vzp3Cz7).** A patch that becomes ready while its project's
train is closing (locked, or deploying) is held on the card ("Built — joins
the next release") and lands by itself after the merge, never on top of the
version bump. Deploy to Main enters `settings/deployQueue`: trains that share
files or a deploy workflow merge one at a time in click order ("Queued
behind <project>'s deploy"), and a queued train is not synced, tested or
bumped until it reaches the head; then it merges main, tests that head once
and bumps. A stalled head (60 minutes without progress) is passed over and
keeps its place. `version.js` conflicts on the `APP_VERSION` line resolve to
main's line. A landed ticket records what it shares with other trains
(`sharedWith`, chip "Also changed on <project>'s train", or "Conflicts with
…" in the warning colour when `git merge-tree` of the tips conflicts) and
another project's tests it changed (`foreignPaths`, chip "Changes <project>'s
files"). Pure rules: `functions/deploy-queue.js`
(`test/deploy-queue.test.js`); view: `public/js/train-overlap.js`
(`test/train-overlap-view.test.mjs`). REQUIREMENTS.md → "Late arrivals",
"Deploy queue", "Shared files between trains".

**Code ownership (26 Dec 2026, 2WFBsUXFivYcDuOvTRXA).** `.github/CODEOWNERS`
names the one project that owns each path, and who else may change it
(`shared:`). To change ownership, edit that file, run
`node backlog-tracker/scripts/gen-code-owners.js` and commit what it writes
(`code-owners.json` beside `functions/ownership.js`, `public/js/code-owners.js`
and `OWNERSHIP.md`).
- A ticket that names another project's file is split when it is filed; the
  owner's part is a ticket there and the original builds after it. One heading
  for the same file as an earlier ticket in another project queues behind it. A
  ticket that is both split and queued builds only after its part and the ticket
  ahead; when the ticket ahead goes and an earlier one is still open, it waits
  for that one.
- A build that still changes another project's file does not land: that part is
  re-filed on the owner with its diff (`backlogItems/{part}/pipeline/proposed`,
  readable by the automation user only) and the ticket waits for it. A file moved
  out of another project's folder counts as that project's. Tests alone, shared
  paths and unowned paths land.
- When a release lands, every other open deploy branch gets main merged in at
  once (`syncOpenTrains`); a clash shows on that project then, not at its deploy.
- Each release adds what it created or what a second project touched to the file,
  in the commit beside the version bump. A listed unowned folder goes to the first
  project whose release changes a file in it. So a test never names a line of the
  real file: use `test/code-owners-fixture.js`.

A split ticket whose part should not have been split off: archive the part (the
original is released), or add the project to `shared:` for that path. Rules:
`functions/ownership.js`; automation: `scripts/ownership-automation.js`; file
format: `scripts/code-owners-lib.js`; view: `public/js/ownership-view.js`.
Tests: `node test/ownership.test.js`, `ownership-automation.test.js`,
`ownership-view.test.mjs`. REQUIREMENTS.md → "Code ownership".

**Slices (28 Dec 2026, Xu0eXkY1Sp4JhyoUiIsl).** A complex ticket with several numbered
build items in different files is cut into slices when it is filed; they build at the same
time, show as one group and count as one ticket on the Flow page. Name the file in each item:
a ticket whose items do not is kept whole, and its comment says why. Same module as the split
by owner (`planSlices` in `functions/ownership.js`); reading the text:
`functions/ticket-slices.js`; the bracket and chip: `public/js/slice-view.js`. REQUIREMENTS.md
→ "Slices".

**A fix for the closing release (25 Dec 2026, PglMzjEGriViQfHEnC4k).** A
Backlog ticket marked with the tickets it corrects on the closing release
(`releaseFix`) is not a late arrival: it can be built while the release is
locked, lands on it, clears the refusal of the tickets it names, and is tested
and approved like any other. Set by the Deploy session on a correction it
files, or by an admin (**Fixes this release** on the card, or
`update_backlog_item`). Rules: `isReleaseFix` / `passesTrainLock` in
`public/js/card-state.js`; `fixesRelease`, `releaseFixHasLanded` and
`waitForFix` in `scripts/run-backlog-automation.js`; `correctedFields` in
`functions/fact-check.js`. Tests: `test/fact-check-flow.test.js`,
`test/card-state.test.mjs`. REQUIREMENTS.md → "A fix for the closing release".

**Release groups: one deployable, one train (16 Nov 2026).** Projects that
ship in one deployable share one train: `releaseGroups/{id}` `{name,
deployBranch, projectIds}` plus `projects/{id}.releaseGroupId`. The group's
branch, lock, tests, Deploy to Main, PR and version bump are shared; each
project keeps its own Backlog, columns, docs and archive. The logic is
`functions/release-groups.js` (browser copy `public/js/release-groups.js`),
managed from Settings → Projects → Release groups (admin), tested by
`test/release-groups.test.js`. The console's two projects (Backlog Tracker &
FAQs and Staff Kanban) are to join the group "PH Agent Console" on
`deploy/ph-agent-console`; their old branches `deploy/backlog-tracker-faqs`
and `deploy/kanban-staff-board` are then left in place, unused. See
REQUIREMENTS.md → "Release groups — one deployable, one train".

**The train is brought up to date with main before any ticket lands (1 Oct
2026).** `processApplyPatch` now calls `syncTrainWithMain` first: a train
with no ticket of its own is fast-forwarded to main; a train carrying
tickets gets main merged in (same derived-file resolvers as the Deploy
step), and a real conflict is surfaced on the card and the project right
then — the item stays patch-ready and lands by itself once a person
resolves the branch. Because a Routine hands back whole files it read from
the branch, `rebasePatchFilesOnto` then carries each file's edits onto
whatever the sync brought in with a three-way merge (base: the branch tip
before the sync; ours: the synced file; theirs: the Routine's file), so
main's newer content is never silently overwritten; an edit that collides
with main's clears patchReady with a note asking for a rebuild. This is the
fix for the 30 Sep 2026 incident (ticket Hdt4M6dEGe7uN8dmS8mT): the train
sat four commits behind main, the ticket's full-file patch landed on the
stale base, and Deploy to Main stopped on a conflict in
`backlog-tracker/MCP.md` that a person had to merge by hand. Tests:
`test/train-sync.test.js`.

**Every ticket a project builds is one commit on that project's single
long-lived integration branch, `deploy/<project-slug>`** (recorded as
`projects/{id}.deployBranch`, created from `main` on first use). There is
no per-ticket branch and no per-ticket PR any more.

The reason is the problem the old model guaranteed rather than risked.
Each ticket got its own branch cut from `main`, so two tickets alive at
once drifted apart and nothing ever brought them back together: the
Routine has no push credential by design, and the merge step only ever ran
`gh pr merge`. The second PR to merge was therefore conflicted, the merge
failed with "Pull Request has merge conflicts", the card sat in Approved
for Deployment with a note, and a human resolved it by hand — PR #77,
then #141 and #139 on 15 Sep 2026. `version.js` made it structural instead
of occasional: every PR bumped `APP_VERSION` on the same line, so *any*
two open PRs conflicted on that file alone.

What the train changes:

- **Build** (`processApplyPatch`) — commit on the branch head, message
  `<title>` + a `Backlog item: <id>` line (the same marker PR bodies
  carried, so exact-id lookups still work, now via `git log --grep`).
  Tickets stack on each other, so they are tested in the combination they
  will ship in; the card's test link is pinned to the ticket's own commit (never the branch, which githack caches). When that link opens a checked-in build (the DSP prototype), the card shows "Rebuilding test link…" and holds Failed testing until the bundle's `build-info.json` includes the ticket (`refreshPreviewBuildStates`). A re-patch is
  just another commit — `deployCommits[]` grows, history is never
  rewritten. If the push is rejected because another ticket landed in
  between, the patch is re-applied on the new head and retried once.
  **The train's required check runs as soon as a ticket lands, not first
  at Deploy to Main** (`TRAIN_TEST_WORKFLOWS`): the automation's pushes use
  `GITHUB_TOKEN`, which never fires another workflow's `push` trigger, so
  it dispatches `firestore-rules-test.yml` for a `backlog-tracker/` change,
  `e2e-quick.yml` for a `dsp-integration/` change and
  `retail-media-insights-tests.yml` for a `Retail-media-insights/` change
  itself (the last added 18 Oct 2026 after PR #412 — the same gap, a third
  time; `test/train-tests.test.js` now fails if a project folder with a
  `test` script or a folder-scoped PR test workflow is missing from the
  list), and
  `reportTrainTestResults` notes a red run on every Ready for Testing card
  on that train. A DSP prototype rebuild on top of the ticket doesn't hide
  it (`testedHeadOf`). The DSP half was added 6 Oct 2026 after PR #330 —
  nine approved tickets blocked at deploy by an e2e-quick failure no card
  had shown. **A red run also withholds Deploy to Main** (7 Oct 2026, PR
  #335 — four tickets approved within minutes of landing, before the run
  finished): the note goes on approved cards too, the project carries
  `trainTestsRed` (keyed by workflow, cleared when the run passes or the
  train ships), the board shows a disabled "Tests failing" button in place
  of Deploy to Main, and `approve_deploy_to_main` refuses. **And the
  deploy itself waits for green** (7 Oct 2026, PR #337 — approved and
  deployed while the run was still going, red two minutes later):
  `processDeployTrain` opens no PR until the train's required checks
  passed on the commit it ships (`trainTestGate`). Still running → it waits
  ("Waiting for tests…"); never run or cancelled → it starts one; red → it
  holds with `trainHold: "tests-red"` ("Tests failing") and carries on by
  itself once a fix on the train passes, with no second click. e2e-quick
  runs dispatched per ticket no longer cancel each other, so a red run
  names the ticket that broke it; the Staff Kanban suite does the same
  since 23 Oct 2026 (it used to cancel the previous ticket's run, which then
  read "not run" for good). **Faster DSP deploys** (23 Oct 2026, PR #462 took
  ~90 minutes): the `APP_VERSION` bump alone starts no train test
  (`trainTestsFor`, and `firestore-rules-test.yml`'s PR paths exclude
  `version.js`); while this gate waits, held runs on an open train PR's head
  are approved at once (`approveHeldRuns`) so they run alongside it; and
  `e2e-quick` passes a PR head that only rebuilds the hosted prototype on a
  parent that already passed it and already contains main. **Each card shows its own run** (19 Oct
  2026): `trainTest` on the card (starting / running / passed / failed /
  not-run) renders as a chip, `recordCardTrainTests` keeps it current each
  sweep (from the one run that speaks for the commit, `decidingRun`: a pass
  counts even when a later run of the same commit was cancelled, 30 Dec 2026;
  REQUIREMENTS.md → "One run speaks for a commit"), and approving a ticket that isn't green opens an "Approve before
  tests pass?" dialog first; the approving batch also records
  `approvedByEmail` / `approvedAt`, shown as "Approved by <email>". An
  approved ticket that goes red is still not sent back automatically.
  **And the culprit is sent back by
  itself** (`ejectRedCulprits`, 9 Oct 2026): the first ticket whose own run
  failed while everything before it passed, if it is still in Ready for
  Testing, gets exactly what a person's Failed testing click does — back to
  Backlog, `revertRequested` — and the advisor decides what happens next (below);
  without a quicker route its commits are reverted off the branch and it is
  rebuilt once (`rebuildAfterRevert`, after the revert, so the rebuild starts
  from a clean train) with the failing run on its notes. A red ticket
  is not sent back when a later ticket on the train, which carries it, has
  passed (23 Oct 2026: the next ticket had fixed the test it broke). An approved
  culprit is sent back the same way (15 Nov 2026, Flow 6/9: on 14 Nov an
  approved ticket's own commit d49d456 failed twice and the train sat held
  behind a note asking for Failed testing); main is still proven green first
  (`provenGreenMain`, or the base check below), so a check that is red on
  main never sends the train's first ticket back. Before that (18 Oct 2026,
  PR #412) it was only ejected once Deploy to Main had been parked red on it.
  **One note per event** (15 Nov 2026, Flow 6/9): an automation note can carry
  a `key` (`train-test:<sha>:<workflow>`, `train-red:<branch>:<spell start>`,
  `build-silent:<attempt>`, `build-not-starting:<entered Backlog>`,
  `revert:<sha>`, `triage:<id>`), and `appendNote` with a key the
  card already holds replaces that note (text and time, `firstAt` kept) in
  the same `:commit` (`removeAllFromArray` then `appendMissingElements`). A
  train-test failure is one note that moves from "failed, re-running" to
  "sent back" or "passed on re-run (flaky: <test>)", naming the failing test;
  a card on a red train it did not cause gets one note per red spell
  (`projects/{id}.trainRedSpell`), closed with "Train was red for 2 h 10 min
  because of <ticket>; green again". People's and Claude's notes never carry
  a key. The Edit item modal shows the automation's notes collapsed under
  **Pipeline history (N)**. Tests: `test/note-keys.test.js`.
  **Nothing is sent back for a failure main already has** (20 Oct 2026,
  NBQ1scD9GFEr6YbQxSYX): before a send-back the same workflow runs on the
  main commit the failing run contained (`baseCheckAction`, via a throwaway
  `train-base/<sha>` branch). Red there too and the ticket is held with one
  note, "Not sent back: main is broken, not this ticket"; once main is green
  again the train takes it and re-tests the ticket by itself. Every
  automatic send-back now opens with a one-line `Why:` (the failing test,
  from the run's log — `lastFailureReason.summary`), and the board shows one
  line per rejection above a ticket's comments (`public/js/rejection-summary.js`).
  **Testing rounds** (15 Nov 2026): every send-back is stored on the card
  (`testRound`, `sendBacks`, `sendBackCount`, `countedSendBacks` —
  `functions/test-rounds.js`, read by `public/js/test-rounds-view.js`), a
  "Round N" chip shows from round 2 in every column, and from the 2nd counted
  send-back the advisor owns the ticket; the ⋮
  menu's **Testing loops** lists the looping tickets.
  **Send-back causes and the rework log** (23 Dec 2026, `9ClIN7yjQo8UPfizcstf`):
  each `sendBacks` entry also names its cause, what was done about it and the
  minutes to landing again, shown above a ticket's comments; `buildCount` and
  `reworkMinutes` are the totals. Causes, labels and the weekly roll-up live in
  `public/js/rework-log.js`; after editing it run
  `scripts/gen-rework-log-cjs.sh` (its copy is `functions/rework-log.js`).
  `scripts/backfill-test-rounds.js` stores the fields on older cards.
  REQUIREMENTS.md → "Testing rounds". Every send-back has to name its cause (27 Dec 2026).
  **Ticket flow** (27 Dec 2026, `ZLGjnoYj8TVAQkIzn6Qz`): `onBacklogItemStage` records when a
  ticket enters each stage (`stages`); `public/js/flow-metrics.js` (copy:
  `functions/flow-metrics.js`, made by `scripts/gen-flow-metrics-cjs.sh`) turns that into
  build time against the 1 hour target, waits and rework; `public/js/flow-view.js` draws the
  Flow page (⋮ menu) and each ticket's "time in each stage"; `get_flow_metrics` and
  `scripts/flow-report.js` give agents the same. `functions/flow-review.js` is the weekly
  review in the Scheduled panel. REQUIREMENTS.md → "Ticket flow".
  **Test steps a build proves** (28 Dec 2026, `AgNn0g84LnDjT35oudKF`): a build hands over a
  result for every numbered Test step (`stepResults`), and a patch with one that failed or has
  none does not land. `public/js/step-results.js` (copy: `functions/step-results.js`, made by
  `scripts/gen-step-results-cjs.sh`) reads the steps and results, refuses the patch and writes
  the build's and the review's instructions; `public/js/step-results-view.js` draws them in
  both ticket dialogs. REQUIREMENTS.md → "Test steps a build proves".
  **The advisor takes every send-back first** (23 Dec 2026, `ugWwh1Mvgc0QqSA56lRn`):
  a sent-back card is held, its commits still on the train, while an advisor
  session (`notifyOnProjectTriage`, `=== TRIAGE REQUEST ===`) picks a route:
  correct the document, put the same change back from the right files, run an
  unrelated test again, or rebuild once from a precise fix note.
  `handleSendBack` in `run-backlog-automation.js` checks the decision
  (`functions/triage.js`, `scripts/triage-git.js`) and carries it out; a check
  that fails, or no answer in 10 minutes, ends in the revert and rebuild below.
  The route and minutes are in the rework log. REQUIREMENTS.md → "The advisor
  takes every send-back first". Tests: `test/triage.test.js`,
  `test/triage-flow.test.js`.
  **A failed train test is re-run once before anyone acts on it** (19 Oct
  2026): `trainRunVerdict` reads GitHub's attempt number — red on attempt 1
  is `rerun`, red on attempt 2 is `failed` — so a flaky test no longer sends
  a ticket back (`culpritAction`, `rerunTrainRun`). The card that owns the
  re-run run's commit (its own, or a generated-only commit after it) gets one
  note ("Re-running it once…") and a per-run `:rerun:<runId>` key, whether it
  is the culprit or an approved card whose run only the head check re-ran; the send-back note says it failed again when
  re-run, or that the re-run could not start. A pass on re-run is shown on
  the card ("Passed on re-run…", it may have made the test flaky) and
  nothing is sent back. `reportTrainTestResults` treats a re-running head run
  as still running (only a run that still speaks for the head is re-run), and `trainFailureNotes` says whose commit failed: the
  owner is told it is theirs, every other card that the train is red from
  another ticket's commit, a ticket already sent back gets nothing, and a
  merge or revert is named as such. `trainTestReruns` on the card only stops
  those notes repeating, once per run (older cards carry the bare
  `:rerun` key, which is still read).
  **A revert re-tests the train, and a ticket is judged only on a run that
  did not contain a reverted ticket** (19 Oct 2026): `processRevertFromTrain`
  starts the train tests on the new head (`afterRevertDispatches`), and
  `cardEvidenceRun` judges each card on its own commit plus the reverts and
  generated-only commits right after it, skipping a run that predates a
  revert of something at or before it. The ticket above an ejected one is no
  longer sent back for the ejected change's failure; it waits for the fresh
  run, and so does its "Tests" chip.
  Tests: `test/train-tests.test.js`, `test/train-eject-after-revert.test.js`.
- **Reject** (`processRevertFromTrain`) — only the Failed testing choice
  "Something's wrong — send it back" reverts; "It works, but I want something
  more" keeps the card and its commit on the train and files a linked
  follow-up ticket in Backlog (`public/js/follow-up.js`). Sending it back on a card writes
  `revertRequested`, and unless the advisor finds a quicker safe fix (above) the
  automation reverts that card's commits back off the branch. **A card in Backlog must never have live commits on a
  train**, or a "rejected" ticket would still ship in the next deploy. If
  a later ticket built on top of it the revert conflicts: nothing is
  force-pushed, the card is still sent back, and `revertBlockedBy` names
  the tickets a human has to decide about (send them back too, or fix the
  branch by hand). The board shows that state on the card.
  - **Failed testing now also captures a structured reason**
    (XJoASicLGefL5c9fronl): alongside the free-text explanation, a fixed
    category (`FAILURE_REASON_CATEGORIES` in `public/js/app.js`, e.g.
    "Wrong / unexpected behavior", "Visual or layout issue") and its cause
    are required and stored on
    the card as `lastFailureReason` and shown as a badge on the Backlog
    card. `ROUTINE_INSTRUCTIONS.md`'s "For each Backlog item found" step 2
    tells a re-fired investigation to read it before starting, so a
    re-patch targets what actually failed last time rather than re-guessing
    from the original `desc`.
  - **Eject from train** (FVrOIVAAp46NdcgGovMW) is the same
    reject-and-revert mechanism, one click earlier: an Approved for
    Deployment (`ready-to-publish`) card used to need the plain "move back"
    arrow to Ready for Testing *then* Failed testing there to actually come
    off the branch — two separate, unrelated-looking controls, with nothing
    naming that chain as how you unblock a release stuck on one bad ticket.
    Eject from train does both in one write (`ejectFromTrain` in
    `public/js/app.js`), tagging the card `ejectedFromTrain: true` so its
    note reads distinctly from an actual test failure. No automation change
    was needed — it reuses the exact same `revertRequested` hand-off, and
    `trainLockShouldClear` (`functions/train-lock.js`) already only clears a
    project's lock once every train-relevant item is gone, so ejecting one
    stuck ticket can never itself reopen Backlog to new work while others
    are still mid-build.
  - **A ticket refused at deploy comes off by itself** (23 Dec 2026,
    `a1url1yfUzDeQ2TIRPyZ`): `sweepDeployRefusals` / `takeRefusedOff` in
    `run-backlog-automation.js` revert it, send it back with the reason and
    make the same deploy request again for the rest; when another ticket is
    built on it, the deploy stops and names that one, and offers a fix for the
    release instead. One that such a fix names stays on (25 Dec 2026). The sweep also finds a
    Deploy session's own failed check (`factCheckResult.checkId: "deploy"`)
    when that session reported "error" and wrote no refusal. Statements about other
    companies are checked before a ticket lands (`functions/fact-check.js`,
    `factCheckAllowsLanding`), on pages read by `functions/source-pages.js`.
    A list of statements counts only for the patch it came with, and a
    failed check stays open until another run clears it. One whose WordPress
    side was live already is marked `wordpressStep.status: "restore"`: the
    next Deploy session puts the page back first.
    REQUIREMENTS.md → "Fact check before testing". Tests:
    `test/fact-check-flow.test.js`, `test/fact-check.test.js`,
    `test/source-pages.test.js`.
- **Deploy** (`processDeployTrain`, triggered by `projects/{id}.trainReady`)
  — merge `main` in, bump `APP_VERSION` once, open ONE PR
  (`Deploy <project> — N tickets`, body listing every `Backlog item:`
  line), wait for CI — **`e2e-quick` must have reported and passed on the
  PR head** (`REQUIRED_TRAIN_CHECKS`; a check not reported yet is still
  pending, never green — before 2 Oct 2026 an empty or WIP-only rollup
  read as green and every train merged seconds after its PR opened, before
  e2e-quick had even started; bPcnbXZNC4vFnhft8AMz). GitHub holds a
  workflow run on a bot-opened PR as `action_required` and reports no check
  for it, so the poll first approves any held runs on the PR's head commit
  (`approveHeldRuns`; this workflow has `actions: write`) — then
  `gh pr merge --merge` (never squash — the per-ticket
  commits are the history now), flip every ticket to `published-live`,
  trigger the Firebase deploy, then reset the branch to `main` for the
  next train. Progress and every non-merge outcome land on the project as
  `trainStatus` (`idle` | `deploying` | `conflict` | `awaiting-human-merge`)
  + `trainNote`.
- **An approved train is not parked by GitHub's own failures, and a parked
  one resumes when it goes green** (5 Oct 2026). A check GitHub cancelled,
  timed out or never gave a runner to (PR #327: "The job was not acquired by
  Runner of type hosted") reads as `infra`, not red. `processDeployTrain`
  re-runs it, up to `TRAIN_CI_INFRA_RERUNS` (2) per PR head, and keeps
  waiting. A train that is genuinely red is parked with `trainCiRedPr`.
  `resumeRedTrains` then re-arms `trainReady` on every run once that PR's
  checks are no longer red: after a re-run, or after a fix is pushed to the
  train (PR #323). Approve once and the ticket reaches Deployed / Main Branch
  without anyone clicking Deploy to Main a second time.
  `processDeployTrain` still re-verifies the train before it merges. Tests:
  `test/train-resume.test.js`.
- **Merging `main` into the branch is the only conflict path left**, and it
  takes someone pushing straight to `main` in this project's files. It is
  never resolved automatically — the merge is aborted, `trainStatus` goes
  `conflict`, and nothing is merged or moved — with two derived-file
  exceptions that are rebuilt rather than merged: `faq/data/index.json`
  (`tryAutoResolveFaqIndexConflict`, regenerated from the article files)
  and a checked-in build output both sides rebuilt
  (`tryAutoResolveGeneratedOutputConflict`, see `GENERATED_BUILDS`). The
  latter keeps the train's copy from `HEAD:<path>` — never the index's
  "ours", which for git's rename/rename shape (two rebuilds under different
  hashed names) is a two-way merge with conflict markers in it; on 25 Sep
  2026 that shipped a DSP prototype bundle that threw on load and left the
  hosted page blank for twelve hours — refuses if any output still carries
  a marker, and spoils the build stamp so the next scheduled rebuild
  regenerates the bundle from the merged source. `test/generated-builds.test.js`
  reproduces the rename/rename case against a real repo. A third exception
  (20 Oct 2026): **`package.json`** (`tryAutoResolvePackageJsonConflict`).
  Every ticket that adds a test appends to the same few script lines, so
  a train that added one to `test:ui` and a fix merged to `main` that added
  one to `test:app-boots`, the line above, stopped Deploy to Main on
  `backlog-tracker/test/package.json`. The file is merged as parsed JSON,
  key by key, and a script both sides changed is merged as an `&&` chain
  that keeps both sides' additions. A dependency, or any other value both
  sides changed differently, still goes to a person. All three are tried
  through one entry point, `tryAutoResolveTrainMergeConflict`, from both
  `syncTrainWithMain` and `processDeployTrain`; `test/train-sync.test.js`
  reproduces the incident.
- **A conflict-parked deploy retries itself, and the board says it is
  blocked** (20 Oct 2026). Before this, a conflict left the project with an
  ordinary **Deploy to Main** button, so each click looked unheard and hit
  the same conflict, and the tickets never moved. Now:
  - The project header shows **Deploy blocked — retry** with a warning
    icon and the pipeline's reason on hover. A click still retries. Since 23
    Dec 2026 a merge conflict or a red pull request shows no button, only the
    reason, until the train changes (`deployRefused`); the retry button is
    left for a deploy run that failed for another reason, and for a conflict
    found while landing a ticket.
  - The conflict records the branch and `main` tips it was found against
    (`trainConflictAt`). `resumeConflictedTrain`, called from
    `resumeRedTrains`, re-arms `trainReady` once either has moved, for
    example when someone has merged `main` in by hand or a fix has landed.
    If nothing has moved, nothing is retried.
  - A train PR that GitHub reports as conflicting only because `main` moved
    after the pipeline merged it is sent round again by itself
    (`TRAIN_MAIN_MOVED_RETRIES`, 3), rather than parked.

  Tests: `test/train-resume.test.js`, `test/header-phase.test.mjs`.
- **The train PR merges only the head its checks ran on** (20 Oct 2026).
  `processDeployTrain` notes the commit it pushed (`pushedHead`). It treats
  CI as pending while GitHub still reports an older head on the PR, and it
  merges with `gh pr merge --match-head-commit`. PR #433 was read back 6 s
  after the main-merge and version-bump push, still showed the previous
  head's green checks, and merged before `e2e-quick` ran on what shipped.

The board expresses one consequence of this in its CTAs: merging the
branch ships *everything on it*, so **Deploy to Main is shown only when
every ticket on the train is approved** — Approved for Deployment has
cards and Ready for Testing is empty. And because a project that keeps
building would never reach that state, the first approval **locks the
Backlog** (`projects/{id}.trainLocked`): Ready for Dev and Groom Backlog
hide until the train merges, so no new ticket can join a release that is
already closing. Backlog cards stay fully editable throughout; only
*starting a build* is held. See `REQUIREMENTS.md` → "The deployment
train".

**`trainLocked` clearing isn't only a successful-merge thing any more.**
`firestore.rules` only ever lets the browser latch it *true*
(`deployToFeature()`); before 17 Sep 2026 the only thing that ever cleared
it again was `finishTrain()`/`reconcileMergedTrains()` after a real merge.
Deleting every ticket that had been approved for deployment — or rejecting
them all via Failed testing, which reverts their commits off the branch —
emptied the train without ever merging anything, so the lock (and the
Ready for Dev/Groom Backlog CTAs it hides) got stuck forever, with nothing
left in Ready for Testing or Approved for Deployment for Deploy to Main to
act on either. Happened for real on this project (Backlog Tracker & FAQs),
17 Sep 2026. Fixed on two paths that share one pure predicate
(`functions/train-lock.js`'s `trainLockShouldClear()` — no Firebase SDK, so
it's plain-`node`-testable, see `test/train-lock.test.js`):

- `functions/index.js`'s `onBacklogItemTrainLockRecompute` reacts the
  moment a `backlogItems` write drops an item out of train-relevant
  status (deleted, published-live, or a rejected card's revert finishing)
  and clears `trainLocked`/resets `trainStatus`/`trainNote` the instant
  nothing is left on the train — see `test/train-lock-trigger.test.js`,
  which drives the real exported handler under a small stubbed-SDK
  harness (index.js had no test of any kind before this).
- `scripts/run-backlog-automation.js`'s `reconcileLockedTrains()` is the
  safety net (same predicate) on every scheduled run, and the one place
  that can also do the git side no Cloud Function can: if the integration
  branch still holds commits that never reached `main` — a card deleted
  outright, skipping `processRevertFromTrain` entirely, rather than
  reverted — `archiveAndResetOrphanedBranch()` tags the branch's tip
  `archive/<branch>-<date>` and pushes the tag before resetting the branch
  to `main`, so nothing is silently lost even though no ticket on the
  board points at it any more. As a safety net the sweep now adopts a hand-pushed commit that carries an unstamped card's `Backlog item:` trailer (stamping `deployCommit`) instead of resetting; otherwise it archives the branch and notes the affected cards. Covers the "reverted-then-net-zero" case
  too (real history, kept, even though the diff is empty). See
  `test/train-lock-branch-archive.test.js`, which drives this against a
  disposable local git repo pair — never the real `origin`.

Either path also clears a stale `trainStatus: "conflict"` left over from
before the tickets were removed, since there's nothing left on the train
for that note to describe. Neither path touches a project mid-deploy
(`trainStatus: "deploying"`) or awaiting a human PR merge
(`"awaiting-human-merge"`) — those still only resolve through
`finishTrain()`/`reconcileMergedTrains()`.

The board itself no longer goes silent about this either:
`trainLockedNoteHTML()` in `public/js/app.js` shows a "Train locked: …"
line on a project's header (using the project's own `trainNote` when one
exists) any time `isTrainLocked()` is hiding Ready for Dev/Groom Backlog,
so a stuck lock reads as a stuck lock rather than as "nothing in Backlog
yet".

**Superseded: the "attach an item to its already-open PR" machinery.**
`resolveReusablePr`/`attachToExistingPr`/`findExistingPrForItem` existed
because a second `patchReady` on an item with an open PR had nowhere to go
(a re-patch after Failed testing, or a batch sibling bouncing off the PR
the first item opened — PR #131, 14 Sep 2026). On the train all of that is
one sentence: a re-patch is another commit on the same branch. Those three
functions are gone; `findPrForBranch` remains, now used to reuse an
already-open *train* PR rather than an item's.

**`patchFiles` producing no diff still never leaves an item stuck
silently**, and it now means one of three things (`noDiffPatchFields()`,
tested in `test/train-carried.test.js`). If the item already has commits
on the train, the re-patch simply matched what it had put there: the card
goes back to Ready for Testing against its existing commits, untouched. If
it has none but the branch does change its files, a sibling's shared-file
patch carried the content: the card is stamped with that commit
(`deployCommit` = the sibling's sha, plus `carriedByCommit`/`carriedByItem`)
and rides the train like any other ticket — approved by checkbox, and
flipped to `published-live` by `finishTrain` when the train merges, not
before. It used to be flagged `noDeploymentRequired` instead, which gave it
the board's one-click "Confirm tested — mark Merged to Main": on 25 Sep
2026 two such cards (OhKUnoGbpUAeJiXiLIvc, yUISCow4tCg9uxnMJFOy) read
"Deployed / Main Branch (Live)" a day before their code left
`deploy/backlog-tracker-faqs` in PR #211. Only when the branch does not
change the patched files at all — the content is already on `main` — is
the card flagged `noDeploymentRequired`, because then "nothing to deploy"
is true. Failed testing on a carried card detaches it rather than
reverting the sibling's commit, and reverting the carrying commit sends
every card riding on it back to Backlog (`detachCarriedCards`). See
`REQUIREMENTS.md` → "A card carried by a sibling's commit follows that
train".

The same script also handles the mirror case for **Notify Claude —
Deploy**: that Routine fire asks the session to verify the train — every
item's `deployCommit` is an ancestor of the branch (`git merge-base
--is-ancestor`, plain git, so it works even when `api.github.com` is
blocked for that session) and nothing on the branch is still in testing —
then PATCH `projects/{id}.trainReady: true` instead of merging itself. The
same scheduled job merges the whole train and flips every ticket on it to
`"published-live"`. CI is checked by the job right before merging, not by
the fired session: a green check at verification time says nothing about
the branch after `main` has been merged into it.

**The Routine's `trainReady` write is not the only way a train merges any
more.** On 25 Sep 2026 a Deploy run passed every check, did its FAQ
review, and then its own session permission layer refused the final PATCH
("Modify Shared Resources"); it reported `deployRoutine.status: "error"`
honestly, and the approved DSP ticket sat in Approved for Deployment until
a person ran `dsp-board.yml`'s `train_ready` by hand. Now the pipeline hands
the train over itself: `functions/train-lock.js`'s `trainHandoverReason()`
says so when the Routine reported done or error without setting the flag,
never reported back (25 minutes), or was never fired (5 minutes) —
applied by `functions/index.js`'s `onDeployRoutineSettled` the moment a
report lands and by `run-backlog-automation.js`'s `reconcileDeployRequests`
on every sweep — over every project, not only `trainLocked` ones (an
approval made outside the board's own button leaves the lock unset, which
stranded the Backlog Tracker & FAQs train on 28 Sep 2026). `processDeployTrain` stamps `deployRequestHandledAt` as it
consumes a click (so an old click can never re-arm a train) and now
re-checks the Routine's step 1 itself — every ticket's `deployCommit` must
be an ancestor of the branch — on top of its existing nothing-in-testing,
merge and CI guards. `test/train-lock.test.js` and
`test/train-lock-trigger.test.js` cover the predicate and the trigger.

**A run uses up only the click it acts on, and a second click on a release
already going is refused** (23 Dec 2026). The pipeline resumed a PH Website
release by itself; Deploy to Main was clicked four seconds later; the resumed
run stamped `deployRequestHandledAt` with the current time, so the new click
counted as handled. When that click's own Deploy session reported "done",
nothing handed the release over and it waited for another click. Now:

- `deployRequestHandledAt` is the time of the click that was used up, never
  the clock (`consumedClickStamp()` in `functions/train-lock.js`), so a later
  click stays open.
- A click whose own Deploy session has still to report (running, or not fired
  yet within the 5 minutes) is not used up by a run that something older
  armed. If the WordPress step check stops that run, the tickets are not
  flagged and the project's note says no click is needed: the session's
  report hands the release over as usual. If the session dies, the 25-minute
  and 2-hour limits below still decide it.
- If that session reports an error instead, a new click is needed after all:
  `onDeployRoutineSettled` (and `reconcileDeployRequests` as the safety net)
  replaces that note, and only that note, with "Click Deploy to Main again".
  A session that dies gets the refusal below, which says the same.
- When the release ships, every click made on it so far is used up, so a
  report arriving afterwards cannot start the next release. The same happens
  when a train is emptied with no deploy run (its last ticket deleted or sent
  back): `onBacklogItemTrainLockRecompute` and `reconcileLockedTrains()` use
  up the open click of every project on the train as they unlock it.
- While the release is resuming, deploying, queued, waiting for its tests or
  for a person to merge its PR, or while the click's own session is running, a
  second click is refused with "Already deploying, no need to click." and
  writes nothing: the board's button (`requestDeployNotify`) and the
  `approve_deploy_to_main` MCP tool share one check, `deployInFlight()` in
  `public/js/card-state.js`, made again in the transaction that writes the
  click. After a refusal, a conflict or a merge, a new click works as before.

`test/wordpress-handover.test.js` replays the timeline.

**A PH Website click that no session served is made again by itself** (24 Dec
2026), at most twice, 10 minutes apart, for the same train head only, before any
ticket is flagged: `deployRetryPlan()` in `functions/train-lock.js` decides and
`retryUnservedClick` in `run-backlog-automation.js` writes the click. Never after a
heartbeat. A session that reports after its release was flagged for silence has
its reason put on the project and the cards (`replaceSilenceWithReport`). See
`REQUIREMENTS.md` → "The deployment train". Tests: `test/deploy-retry.test.js`.

**A PH Website train waits for the WordPress step** (14 Dec 2026). Its
Deploy session applies the site changes before it reports (Deploy flow step
3d). It writes `deployRoutine.heartbeatAt` as its first action and at least every
10 minutes, with `lastAppliedItemId` when step 3d
starts and after each ticket. `trainHandover()` (which
`trainHandoverReason()` wraps) then measures the 25 minutes from the latest
heartbeat instead of the fire, with a hard cap of 2 hours from the fire.
At the cap, after the heartbeats stop, a PH Website click with no Deploy
session (5 minutes) and one whose session never sent a heartbeat (25
minutes), `trainHandover()` returns `refuse: true` and
`reconcileDeployRequests` does NOT hand the train over (JGOn4JkrP6FRwx8L93Q5,
14 Dec 2026): it flags each train ticket with a WordPress side
waiting-on-input (`blocked.kind: "wordpress-step"`) with the reason
("WordPress step may be incomplete … Last ticket applied", or "WordPress side
NOT applied: …"), consumes the click and sets `deployRoutine.status` "error".
The tickets stay Approved for Deployment. Before any merge,
`processDeployTrain` also refuses a PH Website train while a ticket with a
WordPress side has no `wordpressStep` record for this click saying applied
with live checks passed, or not needed with a reason (`wordpressStepGate`);
a passing gate clears its flags. There is no desktop-prompt fallback. A
PH Website train where no ticket has a WordPress side has nothing to wait
for and is handed over as usual. A session with no `ph-wordpress` tools
(after waiting for a server still connecting) reaches the server with
`scripts/ph-wp-mcp.js`, which retries Cloudflare rate limits and challenge
pages with bounded backoff. Other trains are unchanged.
`test/wordpress-handover.test.js`, `test/train-lock.test.js` and
`test/ph-wp-mcp.test.js` cover it; `ph-website/README.md` → "How a deploy
works" has the detail.

**A merge here must explicitly re-trigger the deploy — it doesn't happen
for free.** GitHub deliberately suppresses `on: push` triggers for pushes
made with a workflow's own `GITHUB_TOKEN` (anti-recursion protection), so
a PR merged by `gh pr merge` here does **not** fire
`deploy-backlog-tracker.yml`'s own `push`-to-`main` trigger the way a
human's (or an app's own token's) merge does. Found the hard way: PRs
merged by this pipeline landed on `main` and flipped their card to
"published-live" while Cloud Functions/Hosting/Firestore rules silently
never redeployed — the board said live, the site wasn't. Fixed by having
`processMergePr` explicitly run `gh workflow run deploy-backlog-tracker.yml`
right after a successful merge that touched `backlog-tracker/` (an
explicit API dispatch, unlike a push event, isn't subject to that
suppression) — needs `actions: write` in this workflow's own
`permissions:` block. **The same goes for every other service deployed by
its own push-triggered workflow**: `HOSTED_DEPLOYS` in the script lists
them (today the DSP integration's hosted API, `dsp-api-deploy.yml`, with
the paths its `on.push.paths` names), and `finishTrain` dispatches each
one whose source the merged train changed, saying so on the cards. Added
28 Sep 2026 after eleven API commits merged by the train over two days
never reached the hosted API while the GitHub Pages client was rebuilt
from every one of them — saves were rejected by a server two days behind
the client, and deploying the API by hand then ran a migration against
live data. `finishTrain`'s own two dispatches
(`deploy-backlog-tracker.yml`, `faq-content.yml`) come from one list,
`TRAIN_MERGE_DISPATCHES`, so the deploy runs for a train touching only
`faq/` too. A push-triggered workflow deliberately left undispatched is
named in `NOT_DISPATCHED_AFTER_TRAIN` with a one-line reason.
`test/push-workflow-guard.test.js` reads every `.github/workflows/*.yml`
and fails when a push trigger is not covered by `HOSTED_DEPLOYS`,
`GENERATED_BUILDS`, `TRAIN_MERGE_DISPATCHES`, `TRAIN_TEST_WORKFLOWS` (the
suite ran on the train), a `.github/workflows/` path (a person merges
those), or an excuse, or when an excuse no longer matches a workflow. When
it fails, add a dispatch entry in `run-backlog-automation.js`, or add an
excuse with a reason. If a future edit to this script or workflow ever
looks like it doesn't need that explicit trigger, it's wrong — this is
the whole reason it exists.

**`processMergePr`/`mergeReady` is the pre-train, per-ticket merge path.**
It is kept only so cards that were already in flight when the train shipped
can still finish; nothing writes `mergeReady` for new work, and the board
only offers Deploy to Main for such cards when a project has no train
items at all. It checks the PR's state before attempting `gh pr merge`, and
treats an already-`MERGED` PR as success rather than a failure to retry
forever. An item can legitimately reach `mergeReady: true` with a
`mergePrNumber` that's already merged through some other path — e.g. an
interactive Claude Code session with real repo access merging it directly
via the GitHub API rather than waiting for this pipeline (this happened
for real on item `RR68JuZDRHtZncsfwyKl`, 2026-09-11). `gh pr merge` on an
already-merged PR fails, and the old code treated any merge failure the
same way ("will retry on next scheduled run") — which is never going to
stop being true for a PR that's already merged, so the item sat at
`ready-to-publish` forever with no way to reach `published-live` short of
a human editing the item by hand. Fixed by checking `state` first: `MERGED`
skips straight to the success path (deploy trigger + `published-live`),
`CLOSED` (without merging) leaves `mergeReady` as-is with a note instead
of retrying a merge that can never succeed, and `OPEN` behaves exactly as
before.

If a fired session genuinely can't express its fix as full file contents,
it leaves the item in `backlog` with a note explaining why, same as
before — a human picks it up from there.

**A Backlog card locks itself the moment `patchReady` goes true.** Between
the Routine writing `patchFiles`/`patchReady: true` and
`backlog-automation.yml` actually picking it up (its own schedule polls
every ~2 minutes) a card sits in Backlog with real, in-flight work already
behind it — editing, moving, or deleting it in that window would silently
orphan whatever was just written. `cardHTML`'s own `isInDevelopment` check
(`isBacklog && item.patchReady`) greys the card out and drops every control
down to a passive "In development — locked" hint instead, the same
"show a status line instead of a live control" treatment
`merge-pending-hint` already used for a Live-on-Feature-Branch card. It
unlocks on its own the moment the automation flips `status` to
`ready-for-testing` — no separate cleanup needed.

**Staff Kanban E2E on every train.** A train that changes `backlog-tracker/` or
`kanban-staff-board/` also runs the Staff Kanban suites (see "Staff Kanban" →
"Self-healing Staff Kanban E2E loop"). A red case raises an auto-approved
"E2E auto-fix" bug onto the same train, the suite re-runs, and Deploy to Main
waits only for green.

### Every card and train says what it waits for (16 Nov 2026)

Each card's first row under its title is one status line from
`public/js/card-state.js` ("Ready to test · round 2 · 5 h", "Waiting for your
answer · 2 d", "Approved · waits for <title> to be approved"), with its time
in column beside the type badge (warning colour past `AGE_THRESHOLDS`). A
project header says why Deploy to Main is missing, and **Needs attention**
on the Dashboard (and nowhere else, since 17 Nov 2026) lists everything
waiting on a person or stuck, oldest first, with one action button and a
"Waiting on me" filter. Over MCP the same
answer is `get_pipeline_health`.

- `functions/card-state.js` is a generated CommonJS copy: edit
  `public/js/card-state.js`, then run `scripts/gen-card-state-cjs.sh`
  (`test/card-state.test.mjs` fails if they drift).
- `statusEnteredAt` is stamped by the `onBacklogItemStatusEntered` trigger;
  run `scripts/backfill-status-entered.js --apply` once after the release
  (with `BOARD_API_KEY`) to fill older cards. Before that, cards fall back to
  `updatedAt`.
- A stuck train (conflict, waiting for a human merge, red with no culprit,
  locked with an unapproved ticket, revert blocked) is clocked by
  `sweepStuckTrains` in the automation and escalated once, after 2 h (12 h
  for the locked case), through `NOTIFY_WEBHOOK_URL`
  (`onTrainStuckEscalated`). See `REQUIREMENTS.md` → "Card state line",
  "Needs attention", "Stuck trains".

### Cards that ship together are grouped on the board

Two or more cards packaged into the same deployment are drawn bracketed
together — a light `.card-group` wrapper with a "Ships together" header and
a count — in place, inside whichever column they're already in. There is no
separate page, menu entry or section for this, and nothing is stored: an
earlier attempt built a dedicated Deployments page, which was the wrong
shape and was removed in PR #98.

`deploymentGroupKey(item)` derives a group's identity on every render from
what already makes two cards one deployment: the `prNumber` they share
(written by the automation when a train's PR opens), or, on a pre-train
card, the `patchBranch` they were packaged on. It returns `null` — meaning
"shares no deployment" — for a card with neither, and for a genuine
no-deploy card (`isNoDeployCard()`: flagged `noDeploymentRequired` with
nothing on any train), which has no deployment to share at all. A card
riding on a sibling's commit does share one, and brackets with the rest of
its train once the train's PR opens.
`columnCardsHTML()` then draws each group at the position of its first
member, leaving card order, column counts and every per-card control
untouched; a key held by only one card in a column is not a group.

Under the deployment train every ticket a project builds ships in the same
PR anyway, so in practice the brackets appear once that PR opens and stay
through Merged to Main (Live). Both fields are in
`BACKLOG_ITEM_RENDER_FIELDS` for this reason, so the groups are there on
the REST-primed first paint rather than popping in when the realtime
listener lands.

## Adding a project — link it to GitHub, or the automation refuses

A project on this board and a folder in `rob_ph_demos` are two halves of
one thing, and nothing joins them automatically. The join is
`projects/{id}.repoFolder`, read by `projectFolderOf()` in
`scripts/run-backlog-automation.js`. Unset, it falls back to the
deploy-branch slug (`deploy/dsp-integration` → `dsp-integration/`), and
failing that to nothing.

"Nothing" used to not be harmless. A Routine session working inside a
project's folder hands back `patchFiles` paths relative to that folder;
with no folder to resolve them against, the automation used to write them
as new files at the repo root. PR #185 (22 Sep 2026) did exactly that —
seven tickets wrote root-level copies, overwrote the root `README.md`,
changed none of the real files, and every card still read "Deployed / Main
Branch (Live)". It no longer can: see "The automation refuses rather than
guesses" below.

Creating a project therefore means four things, not one:

1. The folder exists in the repo, with its own `README.md` and
   `REQUIREMENTS.md`. One project, one top-level folder.
2. `projects/{id}.repoFolder` names it — repo-root-relative, no trailing
   slash (`dsp-integration`). Set it explicitly even when the slug would
   match; the fallback is a guess and a rename breaks it silently.
3. `projects/{id}.deployBranch` is `deploy/<folder>`.
4. `requirementsMd` / `readmeMd` are filled from those two files in the
   same session.
5. Handover files that should appear as documents on the console are
   declared in the project's `board-docs.json` (below) — never create a
   mirror document by hand.

### `board-docs.json` — which repo files are documents on the console

A per-project manifest, normally `<folder>/board-docs.json` (this project's
is `backlog-tracker/board-docs.json`), found by the post-merge sync by
scanning the merge commit's tree and matching `projectId` — so it works for
a `repoFolderNotApplicable` project too. Shape:
`{"projectId", "startHere": "readme" | "requirements" | "<mirror key>",
"mirrors": [{"key", "path", "name", "id"?, "slices"?, "prefix"?, "status"?}],
"boardDocs": [{"id", "status": "current" | "working" | "superseded", "note"}]}`.
`reconcileManifest()` in `scripts/docs-sync-lib.js` runs at the start of
every sync: it matches each mirror by `id`, else by a stored `mirrorKey`
(never by `sourcePath` alone), creates a document for an unmatched entry,
rewrites only what differs and reads the text back byte for byte; refuses
any cut over 20,000 characters before writing (the automation's service
account bypasses the rules' cap, so it could otherwise save a document no
person can edit); writes declared `status`/`statusNote`; sets
`projects/{id}.startHereDocId`; and records `docsSync.manifestPath` and
`docsSync.unlisted` (documents the manifest doesn't classify). It never
deletes, and a refusal shows in the "Docs behind main" chip. The repo wins
for mirrors and declared status; board-only text is never touched.
`test/board-docs-manifest.test.js` validates every manifest in the checkout,
and a change to any `board-docs.json` starts the console tests.

**Board docs sync.** The automation (`backlog-automation.yml`, every run)
keeps every project's board documents in step with `main`, not only the
project whose train just merged: `syncDocsWhenMainMoves()` in
`scripts/run-backlog-automation.js` calls `syncAllProjectDocs()`
(`scripts/docs-sync-lib.js`) whenever `main`'s head differs from
`systemStatus/docsSync.lastSyncedMain`. It syncs each non-archived project
that has something to sync (a repo folder with Requirements/README, a
`sourcePath` on its Requirements/README document, a mirrored document, or a
manifest), writes only what differs, reads it back byte for byte, and records
`projects/{id}.docsSync`. `lastSyncedMain` advances only when every project
succeeded; otherwise the same head is retried, at most 5 times. A mirror over
20,000 characters is refused (`MIRROR_CAP`, matching `firestore.rules`):
split it with `sourceSlices`. A Requirements/README over 1,000,000 bytes is
refused too (`CORE_DOC_CAP`, just under Firestore's 1 MiB per document) and
also stops the console's own deploy, which runs `scripts/sync-board-docs.js`
first: move sections of it into another file. `dsp-integration/scripts/sync-board-docs.mjs`
writes content only and no longer touches `docsSync`.

**The New Project modal now asks for the repo folder alongside the name**
(`np-repo-folder-input` in `public/index.html`, wired in `public/js/app.js`)
— required by default, with an explicit "this project has no single
folder" checkbox for the case that genuinely applies. On submit it writes
both `repoFolder` and a `deploy/<folder>` `deployBranch` in the same
`addProject()` create (steps 2 and 3 above, done together, at creation
time — `firestore.rules`' `isValidNewDeployBranch()` lets an editor name a
brand-new project's branch this once, since there is no existing train yet
to redirect the way repointing an established project's `deployBranch`
still is). It also checks the new folder isn't already claimed by another
project (`projectWithRepoFolder()`) before creating. The field is editable
afterward from the project's own Docs page, next to Requirements and
README — the natural place to retrofit it onto a project created before
this shipped. `repoFolder` still isn't in the MCP server's
`PROJECT_WRITABLE_FIELDS`, so an agent can't set it over MCP; the console
(a person, or a runner with the board credential) still has to.

A project with no folder of its own is legitimate but exceptional: this
one owns both `backlog-tracker/` and `faq/`, so it uses the modal's escape
— `repoFolderNotApplicable: true` — rather than just leaving `repoFolder`
unset, and its patches must always use repo-root paths. Where that is the
case, say so in the project's README too — "deliberately unset" and
"nobody set it" still look identical to a human skimming Firestore
directly, even though the automation itself (next section) now tells them
apart.

### The automation refuses rather than guesses

`processApplyPatch` in `scripts/run-backlog-automation.js` calls
`projectFolderOf(project)` before doing any git work. When that returns
`null` — no `repoFolder` set, or it's set to something that doesn't exist
in this repo (a typo) — and `patchFilesLookFolderRelative(item.patchFiles)`
says the patch looks like it was written relative to some folder (none of
its paths' top-level segments are real entries at the repo root), the item
is refused: `patchReady` is cleared, a note explains exactly why and how to
fix it, and nothing is written to disk at all. A patch that genuinely
belongs at the repo root (this project's own tickets, an item on a project
that correctly has no single folder) always has at least one path whose
top segment already exists there, so it's never caught by this check — see
`test/patch-paths.test.js` for the exact cases.

**A declared `repoFolder` that doesn't exist yet is a new project, not a typo**
(3 Nov 2026): `pendingRepoFolderOf()` finds it and `placePatchInNewFolder()`
accepts a patch whose paths already start with `<repoFolder>/` (creating the
folder) or rewrites folder-relative paths under it. The PR #185 refusal now
applies only to a project with no `repoFolder` at all.

**A change to an API or schema without its spec is refused too**
(`docsImpact`). A project's `board-docs.json` may carry
`"docsImpact": [{"when": ["<glob>"], "require": ["<repo path>"], "why": "<optional, max 200 chars>"}]`.
Globs and paths are repo-root-relative (`*` stays inside one path segment,
`**` spans any number, including none); a rule fires when a changed path
matches a `when` glob and is met when at least one `require` file also
changed in the same commit. Rules apply by path, from every
`board-docs.json` in the tree, whatever project the card is in. After the
migration-number check, `processApplyPatch` tests the real staged diff (an
unchanged copy of the document in `patchFiles` doesn't count) against the
rules read from the patched tree. An unmet rule discards the working tree,
clears `patchReady`, notes "Not built: this patch changes … but not …" and
starts one automatic rebuild (otherwise "click Ready for Dev again"). It is
not a hard block: if the card carries `patchDocsImpact` (one sentence on why
the spec genuinely doesn't change) the patch lands, the landing note says
"Spec not updated: … The build says: …" (reason cut at 500 chars), and the
landing write clears `patchDocsImpact`, so a re-patch needs its own reason.
`scripts/docs-impact.js` is the pure module and a CLI
(`node backlog-tracker/scripts/docs-impact.js [--base <sha>]`, exit 1 on an
unmet rule); `test/docs-impact.test.js` covers it. No project declares rules
yet.

## Retiring a project — archive keeps it, delete does not

A project leaves the board in one of three ways (28 Dec 2026, ticket
`EW55WT89EMmXn8Bzf0Az`; `REQUIREMENTS.md` → "Release go-live and Complete
project"). All three keep every ticket, and **Past projects** (Settings →
Projects) lists them apart:

- **Released** — a Platform project whose release went live: **Go live** on the
  Releases page, or **Release go-live** in the project's ⋮ menu. Its release's
  documentation is written first.
- **Completed** — an Internal operations project: **Complete project** in its ⋮
  menu. Its internal documentation is written first.
- **Archived** — a project that is being **dropped**: **Archive project**
  (`archiveProject()` in `public/js/app.js`), last in the menu. No documentation is
  written, and the confirmation says so.

Released and Completed projects are brought back with **Reopen**, an archived one
with **Restore**. Underneath all three are `archived: true`; `completion` on the
project says which it is (`projectState()` in `public/js/go-live-core.js`), and only
`functions/go-live.js` writes it.

**How a go-live runs** (`functions/go-live.js`): the console asks
`POST /mcp/go-live/preview` for what the click covers and shows it; `start` sets the
release live, makes the section and writes `goLiveRuns/{runId}` as `requested`.
`onGoLiveRunWritten` starts a Routine session (`=== DOCUMENTATION REQUEST ===`,
`ROUTINE_INSTRUCTIONS.md`), which saves the pages as drafts and reports `written`. The
same trigger then checks them (every page there and in the section, no secrets,
account ids or personal data, the fact check passed) and only then marks the projects
and raises one Staff Kanban ticket for the account owner, which links to every page and
to `#doc-approval/<runId>` (`public/js/go-live-review.js`). Anything wrong sets the run
to `failed`: the project stays active, with the reason and Retry.
`sweepGoLiveOnPipelineRun` fails a session silent for 45 minutes and raises the ticket
again if someone closed it unapproved. Approve (`POST /mcp/go-live/approve`, the
account owner only) publishes the whole set at once, in Documentation only.
`public/js/go-live-core.js` is shared with the server: after editing it, run
`scripts/gen-go-live-core-cjs.sh`. Tests: `test/go-live.test.js`,
`test/firestore-rules.test.js`, `test/ui/console-click.test.mjs`,
`test/ui/documentation.test.mjs`.

**Internal content never reaches the public** (`functions/source-guard.js`): see
"Internal operations content is blocked" under FAQ / Help Center in
`REQUIREMENTS.md`. The daily check of published articles is in FAQ Management's
header, with **Check now** for an admin.

Deleting for real is for a project that was created speculatively, never
used, and is now noise in `list_projects` for every agent that connects
over MCP. It runs from a runner, where the service account credential
already is:

```bash
# dry run: reports what would go, uploads the export, deletes nothing
gh workflow run board-admin.yml -f projects="<id>,<id>"

# for real
gh workflow run board-admin.yml -f projects="<id>" -f apply=true -f confirm=DELETE
```

`scripts/delete-projects.js` removes the project and every `backlogItems`,
`projectDocs`, `docRevisions` and `interfaces` document pointing at it,
then re-queries and fails if anything survived. It refuses a project that
still has a non-archived ticket, or whose interface contract names a
project that is *not* being deleted — removing that record would take the
contract away from the surviving side too. `--force` overrides both,
loudly.

Every run, dry or real, writes a full JSON export of everything in scope
and uploads it as the run's artifact. **That export is the only way back,
and it is deliberately never committed: `rob_ph_demos` is public and
ticket text and editor emails are not.** Download it before the 90-day
retention runs out if the project mattered.

## Testing the rules and the MCP server

**The console's start-up is tested too** (`test/app-boots.test.mjs`, run
by the same workflow on every PR touching `public/**`): it imports the real
`public/js/app.js` under a stub DOM and fails if module evaluation stops
early, then clicks every hamburger-menu item. On 25 Sep 2026 the Concept
Incubator page shipped with a `createDictationController()` call above
`SpeechRecognitionCtor`'s `const` declaration — a temporal-dead-zone
`ReferenceError` at start-up — so every top-level statement after it,
including the drawer's Releases / Skills / FAQ Management / Settings
handlers, never ran. The board still rendered, so the menu was simply dead
on desktop, tablet and phone from the 08:04 deploy until the next one, and
nothing in the pipeline had executed `app.js` to notice. Every dictation
controller is now created after that declaration, and this test is the
guard. **`test/dictation.test.mjs`** uses the same harness with a scripted
`SpeechRecognition` and clicks the real mic buttons: sessions the browser
ends, stalls with no end event, network blips, a throwing `start()` and
typing mid-dictation must all keep the run going, while the stop click,
adding a ticket or comment, and closing the form must end it and release
the microphone (REQUIREMENTS.md → "Dictation never cuts off by itself").
**`test/dictation-results.test.mjs`** (21 Oct 2026) covers
`public/js/dictation-results.js`, which turns recognition results into text
for every mic in the console, the Staff Kanban's included: Android Chrome's
continuous mode sends each guess as a final, so a phrase was written out
again with every new word (REQUIREMENTS.md → "Every mic writes each phrase
once, Android included").
**`test/ui/new-item-voice.test.mjs`** (20 Oct 2026) drives the New item
modal's voice-first Record button in Chromium with a scripted
`SpeechRecognition` and `getUserMedia`, at 1280 and 390 px: button states,
live transcript, the agent filling Title / Description / Type / Area, the
typed fallback, the denied-microphone error and the pinned action bar.

`test/` holds these suites:

- **`firestore-rules.test.js`** runs `firestore.rules` — the real file —
  inside the Firestore emulator and asserts what each principal may and may
  not write, including the membership model (`consoleUsers`) and the fact
  that nobody may read the MCP credential store.
- **`code-mode-sandbox.test.js`** and **`code-mode.test.js`** cover Code Mode
  (`functions/code-mode/`: `run_script`, `describe_script_tools`,
  `get_insight`, `list_insights`): the sandbox's limits with stub tools, then
  the four tools, the role checks and each insight through the real server.
  See `MCP.md` → "Code Mode".
- **`context-core.test.js`** and **`context.test.js`** cover PH Agent
  Context (`functions/context/`: `search_console`, `get_topic_context`, the
  Support Inbox and run-history read tools): scoring, filters, cache keys
  with the role in them and what each source gives the index; then, through
  the real server and the real sandbox, the index kept current by its
  triggers, role scoping, the packs, both cache tiers, invalidation, the
  prewarm, the audit log and the response times. See `MCP.md` → "PH Agent
  Context".
- **`claude-plugin.test.js`** checks the Claude plugin that packages the MCP
  server (`claude-plugin/`, offered by the repository's
  `.claude-plugin/marketplace.json`). See `MCP.md` → "Install it as a plugin".
- **`mcp-server.test.js`** drives `functions/mcp-server.js` in-process —
  client registration, sign-in, PKCE code exchange, `tools/list`,
  `tools/call`, and every refusal that matters. It stubs the Firebase SDKs
  (`mcp-stubs.js`), so it needs no emulator, no Java, no credentials and no
  network.
- **`ui/console-click.test.mjs`** (`npm run test:ui`, the last step of
  `test:app-boots`) loads the real `public/` files in Chromium with the
  Firebase SDK stubbed (`ui/firebase-stub.mjs`) at 1280 px and 390 px and
  clicks through the board, the ⋮ menu, Failed testing, Approve and New
  backlog item. It needs a Chromium (`/opt/pw-browsers` in a cloud session).
  A console UI change adds or updates a scenario there.
- **`mcp-client.test.mjs`** points the real `@modelcontextprotocol/sdk`
  client at the real server over HTTP (`mcp-live-server.js`), letting the SDK
  do its own discovery, registration, PKCE and transport handling. That is
  what catches anything a real client would reject but an in-process call
  never would.

```bash
cd backlog-tracker/test && npm install && npm test   # all of them
npm run test:mcp     # MCP logic — runs anywhere, instantly
npm run test:client  # MCP over HTTP with a real client
npm run test:rules   # rules — needs the emulator
```

`.github/workflows/firestore-rules-test.yml` runs both on every pull request
that touches the rules, the MCP server or the tests, and on push to `main`. On a PR it is
also the first real status check this repo has had, so it is what
`processDeployTrain` actually waits on before merging a train — broken rules
fail the check and the train refuses to merge.

**Why it exists.** The deployment train shipped with a rules bug that took
Deploy to Main out of service completely. Every train field was guarded as
"unchanged unless the writer bypasses rules", assuming all train writes come
from `run-backlog-automation.js` through the service account. They don't:
`trainReady`, the single signal that starts a deploy, is written by the
Notify Claude Routine, which signs in as the board automation **user** and is
an ordinary account these rules apply to. It got `PERMISSION_DENIED`, nothing
was dispatched, and cards sat in Approved for Deployment while the button
spun and reverted.

Nothing caught it because nothing tested rules: the pipeline's own
end-to-end harness stubs Firestore, so it validates every stage against a
database that permits everything. Re-breaking the rule and re-running this
suite reproduces the failure on exactly one case — the Routine's `trainReady`
write — and fails the build.

**Three principals, which is the distinction the rules turn on:**

| principal | authenticates as | rules apply? |
|---|---|---|
| `run-backlog-automation.js` | Firebase service account | no — bypasses entirely |
| Notify Claude Routine | `board-automation@…` user (Identity Toolkit) | **yes** |
| a person on the board | their own Google account | **yes** |

Only the first bypasses rules. When adding a guard, be explicit about which
of the other two it is meant to stop — and add a case here for both.

## Isolation from menu-board-demo — by design, not just by folder

This is a genuinely separate project, not a subfolder sharing infrastructure:

- **Its own Firebase project.** `.firebaserc` here points at a *different*
  project ID than the repo root's `.firebaserc` (which is `rob-ph-demos`,
  used by `menu-board-demo/functions`). Its own Firestore database, its
  own Cloud Functions, its own Hosting site, its own IAM, its own billing.
  Nothing here can be deployed into, or read/write, menu-board-demo's data.
- **Its own `firebase.json`** in this folder — running `firebase deploy`
  from inside `backlog-tracker/` resolves against *this* config and *this*
  project, never the root one. (`firebase` picks up whichever
  `firebase.json` is in the current directory.)
- **Its own `firestore.rules`**, scoped only to a `backlogItems`
  collection that doesn't exist anywhere in menu-board-demo's schema.
- **Its own Cloud Functions codebase** (`functions/`), with its own
  `package.json` / dependencies — deploying it never touches
  `menu-board-demo/functions`, and a bug here can't break that.

The only thing shared with the rest of `rob_ph_demos` is the git repo
itself — plain files, no build coupling, no shared runtime.

## Attachments (files, videos & screen recordings)

The Edit item modal has its own **Attachments** block, below Comments (the
quick-comment modal and New Item form have the same two buttons):
**Attach file** (a file picker for images, videos such as MP4/MOV, PDFs,
text, zip and Office files, several at once; the list is
`public/js/item-attachments.js`) and **Record screen**
(captures the browser's own screen-share picker via `getDisplayMedia` +
`MediaRecorder`, no third-party library or separate app) — both upload
straight to Firebase Storage the moment a file is ready
(`uploadItemAttachment` in `public/js/app.js`) and append
`{type, contentType, url, path, name, size, uploadedAt}` onto the item's own
`attachments` array. A card with at least one attachment shows a small
📎N count next to its comment icon on the board itself.

**This needs Firebase Storage enabled for `backlog-tracker-e4ed2`, the
same one-time manual step Cloud Functions needed** (see "Setup" above) —
if Storage was never explicitly enabled for this project (Firebase Console
→ Build → Storage → **Get started**, default rules/location are fine,
`storage.rules` overrides them on the next deploy), uploads fail outright
until it is. `storage.rules` mirrors `firestore.rules`' own open-but-
validated posture (no auth yet — same prototype-stage caveat) — open read,
and write gated on size (< 100MB) and content-type (`image/*`, `video/*`,
`text/*`, PDF, zip, JSON or Office) rather than by who's writing. The deploy workflow's `--only`
list includes `storage:rules` alongside `firestore:rules`; if you ever see
an upload fail with a permissions error after a deploy, check that flag is
still there before assuming the rules file itself is wrong — a `storage`
key with no matching `--only storage:rules` (or `storage`) in the deploy
step silently never ships the rules the same way `firestore.rules` would
silently never ship without `firestore:rules` in that same flag.

Removing an attachment (the × on its row) deletes both the Storage object
and the array entry; a failure to delete the Storage object itself (e.g.
rules not deployed yet) is logged to the console but doesn't block removing
it from the item — an orphaned file left behind is harmless clutter, not a
user-visible error.

## Load performance (3 Oct 2026 audit)

What the board downloads, and when — see `SECURITY-PERFORMANCE.md` for the measurements behind it:

- **Live cards only.** `app.js` listens to `backlogItems` where `status != archived` (~20 cards, not ~450). The Archived tickets page, the Past projects page, the revision review page and anything needing an archived card call `ensureArchivedItems()`, which loads them once, **over a field-masked REST `runQuery`, never through the SDK** (2 Nov 2026: the SDK read put ~100 MB of archived tickets into the IndexedDB cache and every later load stalled scanning it; `auth-gate.js`'s `CACHE_GEN` clears such a cache once — see `SECURITY-PERFORMANCE.md`, "2 Nov 2026"). Until then, per-project archived counts, last activity and the newest `testVersion` come from `refreshArchivedStats()`, one field-masked `runQuery` read, re-run when a card enters or leaves the live set.
- **Persistent local cache.** Firestore runs with `persistentLocalCache` + `persistentMultipleTabManager` (IndexedDB, shared across tabs), so reloads paint from disk and the server sends only changes. The REST prime waits `PRIME_HEAD_START_MS` for a listener to claim its collection first and so only runs on a cold first visit. `js/local-cache.js` deletes the cache on sign-out. The SDK falls back to memory where IndexedDB is unavailable.
- **Lazy listeners.** `faqArticles`, `faqCategories`, `skills`, `concepts` and `projectDocs` start (REST prime + listener, kept afterwards) the first time a page using them opens — `ensureLazy()` at the top of each page opener.
- **Agents have a context file; people have short comments (22 Dec 2026, `9Gxdfdteegh4JzjnJ1La`).** `functions/ticket-context.js` holds the rule, and the limit (2 lines, 160 characters) is applied in three places: the MCP tools (`add_item_comment`, `fail_testing`), the automation (`notesCommitWrites`, one commit for the short note and its full text) and the trigger `onBacklogItemContext`, which catches a session writing straight to Firestore. The trigger leaves keyed automation notes alone, because the automation replaces those by value. `onTicketContextState` keeps each replaced current state, and `backfillTicketContextOnPipelineRun` converts the tickets already on the board once (marker `systemStatus/ticketContextBackfill`; archived tickets are left). Code that reads a comment's words goes through `noteText` / `isNoteOf`; before a send-back comment is shortened, the card's testing-round fields are stored. **A new automation message needs its row in `functions/note-shorts.js`**: what happened, then "Next: …". That table holds the written short form of each of the automation's own messages, because a sentence picked out of one can say the opposite (a failed live deploy read "The card stays in Merged to Main", 22 Dec 2026); `test/note-shorts.test.js` reads every `appendNote` call and fails on one that can be too long and has no row. A build's request carries at most 18,000 bytes of comments, newest first (`itemNotesBlock`), so it stays under the 64 KiB the Routine accepts. A test that checks the automation's full wording requires `test/full-notes.js`. The shared skills `ph-build-agent` (its comment and `[docs-impact]` rules) and `ph-reviewer` (the review log) need the same wording on the Skills page: full text to the context history, a 2-line comment, current state read first and rewritten last. Tests: `test/ticket-context.test.js`, `test/note-shorts.test.js`, `test/firestore-rules.test.js`.
- **`patchFiles` never stays on the card (5 Oct 2026).** A ticket's `patchFiles` (the full content of every file it changes, up to ~180 KB) used to sit on the `backlogItems` document. The live listener can't mask fields, so every open tab downloaded it for every in-flight card, and again on every small write to that card. Firestore's bill was almost all internet egress (~99 GB a month). The Routine still writes `patchFiles` + `patchReady` on the card, unchanged. `functions/patch-offload.js` (trigger `onBacklogItemPatchFilesOffload`) then moves it in one transaction to `backlogItems/{id}/pipeline/patch`, which no page listens to and only the automation user can read (`firestore.rules` → `pipeline/{docId}`; the server alone writes it). `run-backlog-automation.js` reads it from either place (`patchFilesFor`). A card written before this shipped moves on its next write. Tests: `test/patch-offload.test.js`.
- **No size ceiling on a patch (16 Oct 2026).** A card is one Firestore document (1 MiB), and that used to be the most one ticket could change: a build session that hit it built a slice and filed the remainder as a new Backlog ticket, so a ticket looked like it bounced back to Backlog after every Ready for Dev click (Display Types, 24VWhzDd… → nPskZXYO… → pEbqIDwD…, all in one hour). Now the Routine writes the overflow to `backlogItems/{id}/patchParts/1..N` (each `{patchFiles, patchBaseSha}`, automation user only — `firestore.rules`) before setting `patchPartCount: N` + `patchReady` on the card. `patchFilesFor` appends parts 1..N to the card's files; a part from another build (wrong `patchBaseSha`) or a stale count is never applied; `dropPatchFiles` deletes the parts with the rest. `ROUTINE_INSTRUCTIONS.md` now forbids splitting a ticket for size. Tests: `test/patch-offload.test.js`, `test/firestore-rules.test.js`.
- **`patchFiles` is dropped once shipped.** `run-backlog-automation.js` deletes a card's `patchFiles` when it reaches Merged to Main (`finishTrain`, `processMergePr`), and `dropPatchFiles` also deletes the `pipeline/patch` copy; `sweepShippedPatchFiles()` prunes any shipped or archived card still carrying them (hourly, 25 cards a run, clock kept in `systemStatus/pipeline.patchFilesSweptAt`).
- **First open of the Staff Kanban (29 Oct 2026).** Measured on the live console: a 3.9 MB icon font, a 612 KB unminified `app.js`, and the Kanban modules starting a second round trip after it. Now:
  - **Icon font subset.** `index.html` and `whiteboard.html` request Material Symbols with `icon_names=` (a sorted list of the icons the console uses) and fixed axes (`opsz,wght,FILL,GRAD@24,400,0..1,0`; only FILL varies, for the filled icons): about 33 KB instead of 3.9 MB. `test/icon-font.test.mjs` scans `public/js` (incl. `kanban/`), both HTML pages and `functions/mcp-app-views.js` and fails when code names an icon the list lacks. To add an icon, add it to the list in both pages, keeping it sorted. `font-display` is `block`.
  - **Minified Hosting copy.** `firebase.json` runs `scripts/build-console.js` as the console target's `predeploy` and serves `console-dist/` (git-ignored): every first-party script minified per file with esbuild (no bundling; module graph, gstatic imports and dynamic imports untouched). `public/` keeps the readable sources and is what every other test loads; `test/ui/minified.test.mjs` builds the copy as the deploy does and runs the Staff Kanban suite against it (`HARNESS_PUBLIC_DIR`). `app.js` goes from 626 KB to about 266 KB. If esbuild can't be fetched the deploy ships the copy unminified with a warning rather than failing. No workflow file changed.
  - **Kanban modules in parallel.** An inline script in `index.html`'s `<head>` adds `modulepreload` links for `kanban-page`, `kanban-store` and `kanban-editor` when the URL hash is `#staff-kanban…` (`kanban-core` is preloaded on every page since 18 Nov 2026: the bell needs it), so they download alongside `app.js` and no other route fetches them.
  - **Quill loads when an editor opens.** `js/quill-loader.js` adds Quill's stylesheet and script on first use (`loadQuill()`); nothing in `<head>` loads them. The Kanban ticket modal (`KBEditor.ready()`) and the FAQ article editor (`ensureFaQuill()`; the editor is created on the first article open) wait for it.
  - **Archived stats wait on the Kanban route.** `refreshArchivedStats()` (the one `runQuery` that took 1.1–1.3 s) feeds only the Agent Board's health strip and project headers; on `#staff-kanban` it runs 6 s after load so it can't sit ahead of the Kanban's own first listeners. Other routes run it at once.
  - **No sign-in card on a refresh.** `index.html` sets `html[data-restoring]` before first paint when `ph-console-signed-in` is stored; `styles.css` hides the card and shows the shell while `auth-gate.js` loads, and `auth-gate.js` clears the flag in every state it decides (a 10 s timer clears it if the script never runs).
  - **Not done:** `system-map.js`, `concept-critiques.js` and `promote-plan.js` are still static imports of `app.js` (about 55 KB of source, a fraction of that minified); making them route-loaded means reworking their call sites in `app.js` and is left for its own ticket.
- **Staff Kanban end to end (18 Nov 2026).** Measured on the live console, where one server round trip took about half a second. The page's own work was already quick (filters, search and comments under 100 ms on a 900-ticket board); what people waited on was the server. Now:
  - **A reload asks for the page, not for sixty files.** Scripts and stylesheets are served `immutable` for a year; the page stays `no-cache`. Safe because every one of them is requested by its build's content stamp (`?v=`): see `REQUIREMENTS.md` → "Stale page after a release". Never request a first-party script or stylesheet without the stamp.
  - **Every start-up module is preloaded.** `index.html` has a `modulepreload` link for the whole static import graph of `auth-gate.js` and `app.js` (44 modules; 28 of them used to be first asked for after sign-in had resolved). `test/preload-graph.test.mjs` fails, naming the line, when the list and the graph differ. A module you add to `app.js`'s imports needs its line there.
  - **The board listens for its cards at once.** The two `count()` queries that check the cards are complete run beside the listeners, not in front of them (`chooseBoard` in `kanban-store.js`); only when the cards are found behind does the board move to the tickets.
  - **A ticket's dialog is there at the click.** It shows the key and title while the full ticket is read (`showOpening`), the comments and activity are asked for alongside the ticket instead of after it (`store.warmThread`), and a ticket read earlier whose card has not changed since opens from the copy the page holds (`store.current`), then is read again behind the form (`recheckOpenTask`).
  - **Save and Create close the form at the click.** `store.updateTask` shows a change on the board before it awaits anything (a drag, a flag and a save alike); the form of a save that didn't touch the description or a link closes without waiting, and a refused save says so and puts the old values back. A new ticket's form closes at once and the ticket follows with its number; if it can't be created the form comes back with everything that was typed. Creating no longer reads the ticket back, and a description nobody touched is not written again.
  - **The bell reads the alias map itself** (`consoleConfig/identity`), so someone signed in with a second address sees their notifications on every page, not only after the Staff Kanban has loaded.
  - **Measure it:** `node ui/kanban-perf-probe.mjs` in `test/` times each of these on a 900-ticket board; `KB_LATENCY=250` makes every server round trip take that long. Cases KB-C28 and KB-C29 in `test/ui/staff-kanban.test.mjs` hold the behaviour with a slow server.
- **Measuring it live (2 Nov 2026).** `.github/workflows/console-perf-probe.yml` runs `scripts/perf/live-perf-probe.mjs` on a runner: collection sizes and heaviest fields, then real page loads in Chromium against production (read-only, as the automation user), and the same again with this checkout's `public/`. It runs on pushes to `claude/ph-console-performance-review-*` branches and on demand. `.github/workflows/backlog-maintenance.yml` holds the two data clean-ups that review ran (`offload-shipped-patches`, `drop-legacy-project-docs`).
- **Public help centre (`faq/`).** Each page `modulepreload`s its whole module graph in `<head>`; `article.html` loads DOMPurify with `defer`.

## Architecture

```
                    "Notify Claude" clicked → project doc's notifyRequestedAt bumped
                                        │  onDocumentUpdated
                                        ▼
                      functions/notifyOnProjectReadyForReview
                   (fires once per click, not once per backlog item)
                            │                         │
                            ▼                         ▼
                  NOTIFY_WEBHOOK_URL      CLAUDE_ROUTINE_FIRE_URL + CLAUDE_ROUTINE_TOKEN
                  (Slack — names the      (a Claude Code Routine's API trigger — POSTing
                   project + item count,   here starts a real Claude Code session directly,
                   still needs a human     `text` = project's own routinePromptMd, if any,
                   to relay it further)    + that project's current Backlog items)
```

Frontend (`public/`) is a plain Firestore-backed board — vanilla JS,
Firebase's modular Web SDK loaded from the `gstatic.com` CDN, no build
step. Every open tab gets realtime updates via `onSnapshot()`, so (unlike
the Artifact board) other viewers never need a full page reload to see a
change.

Projects can optionally be grouped under a **Program/Product** heading (a
new `programs` collection — see `REQUIREMENTS.md` → "Data model") purely
for display; a board with no programs looks exactly as it always has. Set
it from the New Project modal at creation, or from a project's Docs page
any time — both offer "+ New program…" to create one on the spot.

A project can also optionally carry a **Project Artifact** — a Claude-
published Artifact link shown as **View Artifact ↗** in that project's ⋮
menu, opening in a new tab. `artifactUrl`/`artifactUpdatedAt` on the
project doc are written directly by the Notify Claude Routine (a plain
Firestore field, not a code change, so it never goes through
`patchFiles`/`patchReady`) — see `REQUIREMENTS.md` → "Data model" and
`ROUTINE_INSTRUCTIONS.md` → "Project Artifact" for the field shape and how
a Routine run creates or updates one.

## Who can use this, and their AI agents (MCP)

Access is no longer a hard-coded list of two emails. **One Firestore doc per
person — `consoleUsers/<lowercased email>` — decides both halves of their
access**: whether they can open the console in a browser, and whether their
own AI agent may connect to it. Admins manage the list from **User
Management → Users**; `firestore.rules` and `functions/mcp-server.js`
resolve the same doc, so adding or removing someone is a single act.

Roles are `admin` (manages the list), `editor` (read + write) and `viewer`
(read only — the board shows a read-only banner and the rules refuse their
writes). Two owner accounts stay hard-coded in the rules so an empty or
mis-edited collection can never lock everyone out.

Sign-in is **Google or email + password**. For someone with no Google
account, an admin presses *Send sign-in setup* on their row: that creates
their Firebase Auth login and emails them a link to choose their own
password. Nobody types or sends a password on anyone's behalf.

**The MCP server** (`functions/mcp-server.js`, served at
`https://backlog-tracker-e4ed2.web.app/mcp`) lets a member's agent use the
board and the help centre as a tool, authenticating with that same account
through a proper OAuth 2.1 flow — no key to mint, paste or rotate, and
everything the agent writes is attributed to their email.

On tickets it is deliberately read/file/comment only. On **documentation**
it is full read/write — a project's Requirements, README, additional
documents, interface contracts and Artifact link — because keeping those
current is part of doing the work. Every documentation write records what it
replaced in `docRevisions`, so a bad write or a delete is recoverable.
Where a document is copied from a repo file (a mirror, or a synced
Requirements/README), the repo file wins and the copy is read-only over MCP;
the `onProjectDocWritten` trigger (`functions/index.js`) keeps the text every
change to a mirror replaces.

**No tool merges or moves a card's status by its own route — with three
deliberate, narrowly-scoped, admin-only exceptions, each the board's own
button for tickets named by id (20 Oct 2026):** `send_to_build` (Ready for
Dev) and `fail_testing` (Failed testing: Ready for Testing or Approved for Deployment tickets back to Backlog with a reason; the advisor picks the quickest safe fix, else reverted and rebuilt), `approve_for_deployment` (Ready for Testing → Approved for
Deployment; non-green tests need `acknowledgeTests`), then
`approve_deploy_to_main` (admin only, since 27 Sep 2026) fires the exact same trigger
the console's own **Deploy to Main** button writes; it never merges
anything itself, and only when every ticket on the project's train is
already Approved for Deployment and Ready for Testing is empty for it —
the same condition that shows that button, and never while the release is
already going ("Already deploying, no need to click.") — logging every call to
`mcpAuditLog`. Two read-only tools, `get_ready_for_testing_board` and
`get_approved_for_deployment_board`, are MCP Apps: each binds a
`ui://backlog-tracker/…` view (`functions/mcp-app-views.js`, served via
`resources/read`) that a host supporting MCP Apps — claude.ai and Claude
Desktop; not Claude Code yet — renders inline as ticket cards, fed by the
tool result's `structuredContent`; every host also gets the same data as
plain text — reviewing there changes nothing either. **The Ready for
Testing column is also presented without being asked for**: when the
pipeline lands a build and its tests and test link have finished (40-minute limit), `run-backlog-automation.js` stamps the project and
`functions/notifyOnItemsReadyForTesting` fires a Routine session whose only
job is to show that column (`ROUTINE_INSTRUCTIONS.md` → "The 'Ready for
Testing' flow"), via the MCP App where the Routine has the PH Agent Console
connector attached, as text otherwise; the Deploy flow opens with the
Approved for Deployment view the same way. Beyond
that one trigger, everything else stays on the board's own buttons and the
triggered Routine. The documentation tools write to `projects`, so that is
enforced by a single `updateProjectFields` allowlist rather than by never
touching the collection — `approve_deploy_to_main` writes its own single
field through a separate, dedicated path, not through that allowlist.
`set_my_routine_binding` (VNE6dxMu3h6jO3g6FNNB) is not a second exception:
it only registers which Routine a member's OWN later board click fires
under (write-only — no tool reads the stored fireUrl/token back), it never
fires a session itself. See `MCP.md` → "What the agent can and can't do"
for the full detail.

This is a different thing from `boardApi` (further down this file), which is
ONE shared secret standing in for the Routine's own automation. The MCP
server is per-person, per-token and individually revocable.

**Read [`MCP.md`](./MCP.md)** for how to connect a client, how an admin adds
someone, the full tool list, and how the OAuth flow is built.

## The account owner — a claim, never an address (16 Nov 2026)

Nothing in this repository names a person's email address — not the rules,
the functions, the page, the docs or the tests. The owner used to be two
hard-coded addresses in `firestore.rules`, `storage.rules`,
`functions/mcp-server.js`, `functions/kanban.js`, `public/js/auth-gate.js`
and `public/js/app.js`; because every file then held a personal address,
the privacy plugin refused every Routine's `patchFiles` hand-back and six
tickets sat blocked. Now:

- **Who is the owner** is the `owner: true` Firebase Auth custom claim.
  `isOwnerAccount()` (firestore.rules), `storage.rules`, `isOwnerEmail()` /
  `resolveConsoleUser()` (mcp-server.js) and `isOwnerUser()` (auth-gate.js)
  all read it. A claim lives in Auth, not Firestore, so an empty or
  mis-edited `consoleUsers` still can't lock the owner out.
- **A second sign-in address of the same person** carries `owner: true`
  plus `aliasOf: <canonical address>` (the rules use it for Kanban
  notifications), and the map is `consoleConfig/identity.personAliases`
  (read by `functions/identity.js` and the Kanban store, applied through
  `kanban-core.setPersonAliases()`). Clients can read it, nobody can write
  it but the admin SDK.
- **No address is needed to administer the console.** An admin is an ordinary
  row in Settings → User Management with role `admin` — the owner has one like
  everyone else. The claim also keeps that account an admin if its row is
  deleted.
- **The Answer Engine needs the claim** (24 Dec 2026). An admin row alone is
  not enough for these, whoever's row it is:
  - the **review ticket**: `functions/site-questions-review.js` assigns it to
    the enabled admin whose sign-in carries `owner: true` (both the row and
    the claim). With none, no ticket is raised;
  - the owner's **Approve** and **Send back** on a held answer, on the page
    and on the ticket (`POST /mcp/site-questions/decide` and `/approve`).
    Another admin gets "It is held for the account owner."

  Until 24 Dec 2026 a missing owner was only logged, so answers waited and
  nobody was told. Now, while at least one answer on the "Needs you" list
  waits and no owner is found, the server keeps `noOwner {since, count}` on
  `consoleConfig/siteQuestionsReview`, and the Dashboard's Needs attention
  (and `get_pipeline_health`, for an admin) says so and how to fix it. The
  next write to the Answer Engine, or the hourly run, after the claim is set
  raises the ticket and clears the notice. The owner signs out and in again,
  or waits up to an hour, for their own sign-in to carry the claim.
- **The deploy check.** Before any rules deploy,
  `deploy-backlog-tracker.yml` runs `scripts/set-owner-claim.js`, which
  checks that someone can administer the console (an owner claim, or an
  enabled admin row whose person can sign in) and stops the deploy if
  nobody can. When no account carries the claim, it says so in its log and
  the deploy goes on. It never prints an address (this repo's run logs are
  public).
- **To mark the account owner**: set the `CONSOLE_OWNER_EMAIL`
  (and, for a second sign-in address of the same person,
  `CONSOLE_OWNER_ALIASES`) repository secret — `gh secret set` prompts for
  the value — then run the **Deploy backlog-tracker** workflow with `force`
  ticked (without it, a run whose content is already live skips this step; any
  deploy that changes the console applies it too). Or run the script once by hand:

```bash
cd backlog-tracker/scripts
GOOGLE_APPLICATION_CREDENTIALS=<sa.json> CONSOLE_OWNER_EMAIL=<address> node set-owner-claim.js --dry
GOOGLE_APPLICATION_CREDENTIALS=<sa.json> node set-owner-claim.js --verify   # exit 1 if nobody can administer
```

  A second sign-in address with neither the claim nor its own User
  Management row has no access; add it as a user if it should.

**Keeping it that way**: `tools/check-personal-emails.js` fails on any
address that isn't on a reserved domain (`example.com`, `*.example`,
`*.test` …), a service identity, a role mailbox (`support@` …) or in
`.personal-email-allowlist`. It runs as a pre-commit hook
(`git config core.hooksPath tools/hooks`, once per clone) and in CI
(`.github/workflows/personal-email-check.yml`). Tests use fixture
identities: `owner@example.com` for the owner (with the `owner: true`
claim on its token), `owner.alias@example.com` for the alias, and
`<name>@ph.example` for everyone else.

## Setup (all manual — this sandbox has no Firebase CLI/deploy access)

Same caveat as `menu-board-demo/functions` in the root `CLAUDE.md`:
**Claude cannot create the Firebase project or deploy this itself.**
Everything below runs on your own machine, with a Google account that has
(or can create) a Firebase project. Prerequisite: Node.js installed
locally (needed for `npm` and the Firebase CLI).

### 1. Create the Firebase project

1. Go to the [Firebase Console](https://console.firebase.google.com/) →
   **Add project**.
2. Name it something like `backlog-tracker` — deliberately a *new*
   project, not `rob-ph-demos` (the one `menu-board-demo` uses), so the
   isolation described above actually holds. Firebase will generate a
   project ID like `backlog-tracker-a1b2c`; **note the exact ID**, you'll
   need it twice below.
3. Google Analytics prompt: not needed for this, skip/disable it.
4. **Create project**, wait for provisioning, **Continue**.

### 2. Enable Firestore

1. Left sidebar → **Build → Firestore Database → Create database**.
2. Start in **production mode** (locked by default — safe, since we
   deploy our own rules in step 5 right after).
3. Pick a location (can't be changed later) → **Enable**.

### 3. Register a Web app and get its config

1. Project Overview page → click the **`</>`** (Web) icon → **Add app**.
2. Nickname it e.g. `backlog-tracker-web`. You can skip the Firebase
   Hosting checkbox here — hosting is deployed via the CLI in step 8.
3. **Register app** — Firebase shows a `firebaseConfig` object
   (`apiKey`, `authDomain`, `projectId`, `storageBucket`,
   `messagingSenderId`, `appId`). Copy the whole thing.

### 4. Wire the config into this repo

On the machine where you'll run the `firebase` CLI (pull/clone this repo
there first):

1. Open `backlog-tracker/public/js/firebase-config.js` and replace the
   `REPLACE-ME` placeholders with the real values from step 3.
2. Open `backlog-tracker/.firebaserc` and replace
   `REPLACE-WITH-YOUR-NEW-FIREBASE-PROJECT-ID` with the real project ID
   from step 1 (the short slug, e.g. `backlog-tracker-a1b2c` — not the
   display name).

### 5. Install the Firebase CLI and log in (one-time)

```bash
npm install -g firebase-tools
firebase login                 # opens a browser — sign in with the
                                # Google account that owns the project
cd backlog-tracker
firebase use --add             # pick the new project, alias it "default"
```

### 6. Deploy the Firestore rules

```bash
firebase deploy --only firestore:rules
```

Confirm it in the console: Firestore → **Rules** tab should show the new
rules content.

### 7. Set up a notification target — Slack incoming webhook (simplest)

This is the concrete, easiest-to-verify option; see the alternatives
further down if you want a different target.

1. Go to <https://api.slack.com/apps> → **Create New App → From scratch**.
2. Name it (e.g. `Backlog Tracker Notifier`), pick your workspace.
3. Left sidebar → **Incoming Webhooks** → toggle it **On**.
4. **Add New Webhook to Workspace** → choose a channel (e.g.
   `#backlog-alerts`) → **Allow**.
5. Slack shows a URL like `https://hooks.slack.com/services/T000/B000/XXXX`
   — copy it.

### 8. Install function dependencies, store the webhook secret, deploy

```bash
cd backlog-tracker/functions
npm install
cd ..
firebase functions:secrets:set NOTIFY_WEBHOOK_URL
#   ↳ paste the Slack webhook URL from step 7 when prompted
firebase deploy --only functions
#   ↳ first deploy of a 2nd-gen function prompts to enable the Blaze
#     (pay-as-you-go) plan and a few Google Cloud APIs (Cloud Build,
#     Artifact Registry, Eventarc) — confirm these; see "Will this cost
#     money?" below, they stay within the free tier at this scale.
```

### 9. Deploy hosting (optional — the app is static and can be hosted anywhere)

```bash
firebase deploy --only hosting
```

Firebase prints a live URL, e.g. `https://backlog-tracker-a1b2c.web.app`.

### 10. Test it end to end

1. Open the hosting URL (or `public/index.html` locally — Firestore and
   the function are cloud-hosted either way, only the static files would
   be local).
2. Click **+ New backlog item** on a project, fill in a description, submit.
3. Click that same project's **Notify Claude** header button.
4. Check the Slack channel from step 7 — a message naming the project and
   item count should land within a few seconds (and, if
   `CLAUDE_ROUTINE_FIRE_URL`/`CLAUDE_ROUTINE_TOKEN` are also set, a fresh
   Claude Code session starts on the Routine).
5. If nothing shows up: `firebase functions:log` — look for "Notified
   webhook of Notify Claude click" (success) or the logged error.

### Ongoing: redeploying after a code change

A push to `main` that touches anything under `backlog-tracker/` now
auto-deploys via `.github/workflows/deploy-backlog-tracker.yml` — it runs
`firebase deploy --only hosting,functions,firestore:rules` for you, the
same way pushing to `main` already publishes the rest of this repo via
GitHub Pages. This needs one thing only a project owner can create: a
Firebase service account key for `backlog-tracker-e4ed2`, stored as the
GitHub Actions secret `FIREBASE_SERVICE_ACCOUNT_BACKLOG_TRACKER`.

1. Firebase Console → **Project settings → Service accounts → Generate
   new private key** (downloads a JSON file).
2. GitHub repo → **Settings → Secrets and variables → Actions → New
   repository secret**, name it `FIREBASE_SERVICE_ACCOUNT_BACKLOG_TRACKER`,
   paste the whole JSON file contents as the value.

Once that secret exists, every push to `main` deploys automatically — no
one needs to run `firebase deploy` by hand again. You can also trigger it
manually from the Actions tab (`workflow_dispatch`) without a new push.

The service account also needs enough IAM roles on the
`backlog-tracker-e4ed2` Google Cloud project (Console →
**IAM & Admin → IAM**, edit that service account's roles) to actually
deploy each piece — at minimum:

- **Service Account User** (`roles/iam.serviceAccountUser`) — required to
  deploy the Cloud Function at all.
- **Firebase Admin** (`roles/firebase.admin`) — covers hosting, functions
  config, and Firestore rules deploy/test in one grant.
- **Secret Manager Admin** (`roles/secretmanager.admin`) — the notify
  function reads a `NOTIFY_WEBHOOK_URL` secret (see below); creating and
  reading it needs this.
- **Artifact Registry Repository Administrator**
  (`roles/artifactregistry.repoAdmin`) — each functions deploy builds a
  container image via Cloud Build and pushes it to the `gcf-artifacts`
  Artifact Registry repo; without this role the CLI can push new images
  but not delete old ones, which is harmless to the deploy itself (it
  still succeeds) but leaves orphaned images accumulating a small storage
  cost over time. This role also lets the workflow's cleanup-policy step
  (below) configure automatic deletion.

If the workflow's deploy step fails with a permissions/IAM error, that's
almost always a role missing here, not a bug in the workflow itself.

### Merging several PRs at once — the deploy concurrency group

Merging multiple PRs within seconds of each other used to fire one deploy
run per push, all racing to update the same Cloud Functions at once — GCP
rejects the losers with `409 unable to queue the operation`. The workflow's
`concurrency` block (keyed on `${{ github.workflow }}-${{ github.ref }}`,
`cancel-in-progress: true`) fixes the mechanical race: a burst of N merges
now completes exactly one deploy, for the newest commit, instead of N
racing runs.

There used to also be a per-project **Deployments** page (⋮ → Deployments)
that grouped tickets meant to ship together and showed a checklist of which
were confirmed "Approved for Deployment" — removed by request (its owner
found the ⋮ menu entry confusing and wasn't relying on it), and later
removed again in its second form (a dedicated grouping view built on a
`deployments` Firestore collection, PR #98). Nothing about `patchFiles`/
`patchReady`'s own "give every item in a shared-file batch the same full
combined content" convention depended on either removed page — that's a
separate, code-level mechanism in `run-backlog-automation.js`, unaffected
either time. The human-facing "which PRs were meant to land together" view
these pages provided isn't gone for good, though: `deploymentGroupKey()` in
`app.js` now derives it for free from `patchBranch`/`prNumber` (branch wins
when both are present) and the board draws matching cards bracketed
together with a "Ships together" header, right where they already sit —
no separate page, no `deployments` collection, no `deploymentId` field.
`firestore.rules` has no `match` block for `deployments` any more, and
`ROUTINE_INSTRUCTIONS.md` no longer tells a fired session to create one —
see that file's own "Cards that ship together are already grouped" section.

### backlog-automation.yml reconciles instead of failing forever on a cancelled run

`cancel-in-progress: false` (see the workflow's own comment) means an
in-progress run of this job is never killed by a newer trigger — but a
burst of triggers (a wave of merges in a short window, each one dispatching
this job via `onBacklogItemReadyForAutomation`) can still queue several
runs back to back, and unlike `deploy-backlog-tracker.yml` this job isn't a
pure, restartable build: it pushes a branch, opens a PR, then writes status
back to Firestore, in that order, and a run genuinely can end (timeout,
runner loss, a manual cancel) between any two of those steps. Before this
fix, that left an item stuck `patchReady:true` with a branch on GitHub the
board didn't know about — the next run's plain `git push` to that same
deterministic branch name failed non-fast-forward against the leftover
push, retrying every ~2 minutes until `MAX_PATCH_ATTEMPTS` gave up, with
nothing on the card explaining why.

`processApplyPatch` now reconciles against this item's own branch (its name
embeds the item id, so it can never belong to any other item) before doing
any fresh git work: `findPrForBranch()` checks whether that branch already
has a PR in any state. A `MERGED` or still-`OPEN` match means an earlier,
interrupted run already got further than the board knew — the item is
moved straight to Ready for Testing with that PR attached instead of trying
(and failing) to push again. A `CLOSED` match is treated as a human's
deliberate rejection, not something to retry. And the actual push itself is
now `--force` — safe specifically because the branch is this job's own,
item-scoped, and the reconciliation check above already ruled out a PR
existing for it, so overwriting whatever's there (a stale push from a
cancelled run, most likely) can't lose real reviewed work.

### Deploy provenance is now recorded per card, not just per version

`testVersion` (backlog-tracker's own `APP_VERSION`, stamped once a card
reaches Ready for Testing) answers "which build do I test this in" — but
once several cards ship inside the same version, it can't answer "did
*this* card's fix actually go live." `processMergePr` now also writes, at
merge time: `mergeCommit` (the PR's actual merge commit sha), and
`deployRunUrl`/`deployConclusion` for whichever `deploy-backlog-tracker.yml`
run its own `gh workflow run` dispatch triggered (only when the merge
touched `backlog-tracker/` at all — otherwise `deployConclusion` is
`"not-applicable"`). The dispatched run usually hasn't finished by the time
the merge itself completes, so `deployConclusion` starts `"pending"`;
`reconcileDeployStatuses()`, run at the top of every scheduled tick, sweeps
every card still `"pending"` and fills in the real `conclusion` (`success`,
`failure`, ...) once GitHub has one. `cardHTML`'s `deployBadge` shows this
on a Merged to Main (Live) card — the commit's short sha, and a link to the
deploy run colored by its outcome. Before this, confirming a batch of cards
were genuinely live meant fetching the deployed `app.js` and comparing its
hash against `main` by hand.

**Every deploy a train merge starts is tracked (`deployRuns`, 19 Oct 2026).**
`finishTrain` starts up to four follow-ups on `main`: the console deploy
(`deploy-backlog-tracker.yml`), the prototype rebuild (`dsp-prototype.yml`),
the hosted DSP API (`dsp-api-deploy.yml`) and the help-centre sync
(`faq-content.yml`). A card used to follow only the first, and because every
train bumps `backlog-tracker/public/js/version.js`, a Display Types card
turned green on the console's deploy while the API deploy had failed (it was
cancelled by `cancel-in-progress`) or the prototype was never rebuilt. Now
each card it ships carries `deployRuns`, one `{workflow, dispatchedAt, runUrl,
conclusion}` per follow-up *this merge needs*:

- `deploy-backlog-tracker.yml` only when the merge changed `backlog-tracker/`
  or `faq/` beyond `version.js` (it is still dispatched every time);
- `dsp-prototype.yml` when `rebuildWorkflowsFor` names it, checked as a
  build, not a run: it succeeds when `sourceStamp` in
  `dsp-integration/prototype/build-info.json` on `origin/main` equals
  `origin/main`'s own source stamp (`source_stamp()` in
  `rebuild-prototype.sh`, reproduced by `prototypeSourceStamp()`);
- `dsp-api-deploy.yml` when `deployWorkflowsFor` names it; `faq-content.yml`
  when the `faq/data` sync was dispatched (never adopted from a newer run:
  scheduled runs are exports, not syncs).

`deployConclusion` is the roll-up (`rollUpDeployRuns`): `pending` while any
entry is, `failure` if any failed or was never dispatched, `success` when all
succeeded, `not-applicable` for an empty list; `deployRunUrl` is the failing
run, else the first pending one. A `not-dispatched` entry clears when a later
successful run of that workflow on main appears (any run after the merge for
the console and API deploys; on the merge commit for others), so the advice is
to dispatch it. A `pending` entry older than two hours becomes `unknown`
(counted as a failure, with a note) instead of reading Deploying… for ever.
The failure note says what clears each case: dispatch a never-dispatched
workflow, use Re-run jobs on the same run of a failed `faq-content.yml`
(a new run started by hand is not looked at). The status stays Merged to Main — the merge
happened. `reconcileDeployStatuses()` resolves entries each tick (one lookup
per run, shared by a train's cards; a failed `deploy-backlog-tracker.yml` or
`dsp-api-deploy.yml` goes through `healFailedDeploy(runId, cache, gh,
workflow)`), re-checks failures for 7 days, and adds one note naming the
workflow and run the first time a card turns to failure. The card's badge
(`deployBadgeHTML`) reads "Deploying… (1 of 2 done)", "Live", "Deploy failed:
<workflow> ↗" or "Merged · no deploy tracked"; `get_backlog_item`'s `train`
block returns `deployConclusion` and `deployRuns`. Cards shipped before this
have no `deployRuns` and keep the single-run badge. Tests:
`test/deploy-tracking.test.js`, `test/deploy-badge.test.mjs`.

**A transient deploy failure heals itself (10 Oct 2026).** PR #359's
deploy (run 38087481082) failed on a one-off "Failed to make request to
https://firestore.googleapis.com" and both of its cards sat at "Deploy
failure" until a person re-ran it. Two changes stop that recurring:
`deploy-backlog-tracker.yml` now retries that error (and connection
resets/timeouts) like its other transient Google errors, and
`reconcileDeployStatuses()` acts on a failed run via `healFailedDeploy()`:
if a newer deploy of `main` succeeded, the card takes that run (main is
cumulative, so it shipped this merge too); if a newer one is still going,
it waits; if the failed run is still the newest, it re-runs its failed job
once and the card goes back to "Deploy running…". A failure on that
re-attempt is reported as a real one. Failed cards are also re-checked for
a week after merging, so re-running the run by hand turns them green on
the next tick. An older run is never re-run over a newer deploy — that
would put older code live. Tests: `test/deploy-heal.test.js`.

### The New Item form nudges toward folding in a likely duplicate

Three cards asking for the same thing, reworded three ways, were each
independently built and deployed as three separate PRs in one night — see
`ROUTINE_INSTRUCTIONS.md`'s own "Check for duplicate open work before
packaging" section for the packaging-time half of the fix. This is the
creation-time half: before saving a new item, `findLikelyDuplicate()` does
a cheap keyword-overlap check (an overlap coefficient over significant
words, not embeddings — same spirit as `suggestCategory()` just above it in
`app.js`) against every currently open item in the same project. A strong
match offers "Add as comment on that ticket instead" as the default path,
with "Create separate ticket anyway" always available for a false positive.
It's a nudge, not a hard block — two genuinely different requests can share
a lot of wording, and this only ever compares against *open* items, so it
never second-guesses prior art that's already shipped or been archived.

### A bounded text field now says so before the write fails

`firestore.rules` caps several string fields (`backlogItems.desc` at 10000,
`title` at 200, project/interface/doc `name` at 80-120, interface/doc
`contentMd` at 20000) and rejects a write over the cap with a bare 403
permission-denied — nothing in that error names the field or the limit.
Native `maxlength` on the relevant `<textarea>`/`<input>` already stopped
most of this at the source (and `if-content-input`/`doc-content-input` now
carry one too, matching their 20000-character rule, which they didn't
before), but said nothing to someone approaching a limit, and did nothing
at all against dictation, which sets `.value` straight from script — a path
that bypasses `maxlength` entirely, called out explicitly as a way to run
past the cap without noticing. Two fixes: `wireCharCount()` puts a
live "X / max" readout under every bounded field, turning amber near the
cap and red at it; and `createDictationController`'s `onresult` handler now
clamps to the field's own `maxLength` the same way typing already was,
surfacing a plain-language message when it does. `describeSaveError()` is
the last-resort net for whatever still gets through: if a write is refused
and a field the app just tried to save is actually over its known cap, the
alert names which one and by how much, instead of surfacing the raw
"permission-denied" wording.

### A scrolled-down column no longer jumps back on every render

`renderNow()` replaces `#projects-root`'s entire `innerHTML` on every
render — cheap to reason about, but it recreates every `.col-list` element
from scratch, including whichever one a viewer was scrolled down in. That
snapped a column back to its top on *any* render, not just the "Confirm
tested" click it was first reported against (that write flips `testPassed`
in Firestore, the `onSnapshot` listener fires, `render()` runs, and the
column you were scrolling through jumps back to the first card). `colListId()`
already gives each column a stable id across renders even though the
element itself isn't the same node, so `renderNow()` now captures each
`.col-list`'s `scrollTop` by that id immediately before the rebuild and
restores it immediately after — fixing every render path at once rather
than special-casing the one button that happened to surface it.

### Old Cloud Functions build images

Every functions deploy leaves a build image behind in the `gcf-artifacts`
repo. The workflow's "Set Artifact Registry cleanup policy for
gcf-artifacts" step tries to set that repo to auto-delete untagged images
older than 3 days.

**It has never worked** (found in the Firebase cost review, 4 Oct 2026): the
deploy service account (`firebase-adminsdk-fbsvc@…`) lacks
`artifactregistry.repositories.update`, so the step failed on every run,
hidden by `continue-on-error`, and the Firebase CLI's own "Unhandled error
cleaning up build images" warning went unnoticed too. Old images have been
accumulating storage charges ever since. The step now raises a visible
warning on the run summary when it fails. It stays non-fatal.

One-time fix, by someone with Owner access to `backlog-tracker-e4ed2`
(either option):

- **Set the policy once by hand**: Cloud console → Artifact Registry →
  `gcf-artifacts` (us-central1) → Edit → Cleanup policies → Delete,
  "untagged", older than 3 days. Or, from Cloud Shell:
  `gcloud artifacts repositories set-cleanup-policies gcf-artifacts --project=backlog-tracker-e4ed2 --location=us-central1 --policy=policy.json`
  with the JSON from the workflow step. The policy persists; the workflow
  step then reapplies it harmlessly.
- **Or let the workflow do it**: grant the deploy service account
  *Artifact Registry Repository Administrator* on `gcf-artifacts`.

Then delete what has already piled up, from Artifact Registry and, if the
project still has it, the old Container Registry
(`console.cloud.google.com/gcr/images/backlog-tracker-e4ed2/us/gcf`, the
URL the CLI warning names). The `dsp-api` codebase deploys into the same
repo, so one policy covers both.

### Old secret versions

Secret Manager charges for every version of a secret that hasn't been
destroyed, disabled versions included. It appears on the bill as "Secret
version replica storage", about US$0.06 a month per version. It was A$39.55
of September's bill and rising every day. Until 4 Oct 2026 the deploy ran
`functions:secrets:set --force` for all five function secrets on every run,
adding a new version each time (`NOTIFY_WEBHOOK_URL` reached version 297).
`scripts/sync-function-secret.sh` stopped new versions piling up.

`firebase functions:secrets:prune` reported "All secrets are in use" (it
only considers secrets Firebase labelled), so
`scripts/prune-secret-versions.sh` does the clean-up from the live
functions instead. It keeps:

- every version a deployed function, in either codebase, is pinned to;
- the newest version of every secret;
- every version of a secret no function references.

It refuses to run if the functions listing can't be read or shows nothing
pinned. It runs:

- **by hand** — Actions → **Secret versions (report / destroy unused)**.
  `report` (the default) lists versions, pins and the monthly cost and
  changes nothing. `destroy` needs `confirm` = `DESTROY`.
- **after every successful deploy** — the deploy's "Destroy secret versions
  no function uses" step. It is non-fatal and warns on the run summary if
  it fails.

### A deploy of content that is already live is skipped

Before doing anything else, `deploy-backlog-tracker.yml` fingerprints what it
deploys: the `backlog-tracker/` and `faq/` git trees plus the workflow file.
It then compares that with `systemStatus/pipeline.deployedTree`, which every
successful deploy records. When they match, the run stops with a "Already
deployed" notice and still reports success, so the health strip and the
pipeline's own deploy tracking see an ordinary green run. Before this, the
workflow ran 100 times in ten days, often twice for one commit: a push and
the pipeline's dispatch, or two dispatches minutes apart. Each run repeated
the secret sync, the docs sync and a full `firebase deploy`.

A skipped run does **not** re-sync repo secrets into Secret Manager. After
rotating a secret, run the workflow by hand with **force** ticked
(`gh workflow run deploy-backlog-tracker.yml -f force=true`). `seed_faq`
always deploys.

### The `NOTIFY_WEBHOOK_URL` secret

`functions/index.js`'s `notifyOnProjectReadyForReview` reads a Firebase
secret called `NOTIFY_WEBHOOK_URL` (see step 7 above for creating a Slack
incoming webhook, or an alternative target). The workflow keeps this in
sync automatically from a GitHub Actions secret of the same name — add a
repo secret named `NOTIFY_WEBHOOK_URL` (Settings → Secrets and variables →
Actions → New repository secret) with the webhook URL as its value, and
every deploy pushes that value into Firebase Secret Manager before
deploying the function. If that GitHub secret isn't set, this step is
skipped and the manual `firebase functions:secrets:set NOTIFY_WEBHOOK_URL`
command still works as a one-off alternative.

The same step syncs `CLAUDE_ROUTINE_FIRE_URL`, `CLAUDE_ROUTINE_TOKEN`,
`GH_DISPATCH_TOKEN` and `BOARD_API_KEY`, all through
`scripts/sync-function-secret.sh`. That script leaves an unchanged value
alone and never redeploys a function. A changed value only adds a secret
version, which the deploy step's `firebase deploy` then pins every function
to. Up to 4 Oct 2026 this used `functions:secrets:set --force`, which
re-uploaded every secret and redeployed six functions on every deploy. One
transient Google error left those updates running, and every retry failed
with "409, unable to queue the operation", so the console never deployed. The
deploy step itself now retries only on Google's transient errors (409/429/5xx),
after waiting for in-flight Cloud Functions operations to finish. Runs queue
rather than cancel each other, since cancelling mid-deploy leaves the same
in-flight updates behind.

If the secret isn't set yet, or you need to deploy from a machine
directly, the manual commands still work exactly as before, run from
inside `backlog-tracker/`:

| Changed | Redeploy with |
|---|---|
| `public/**` | `firebase deploy --only hosting` |
| `functions/**` | `firebase deploy --only functions` |
| `firestore.rules` | `firebase deploy --only firestore:rules` |
| `storage.rules` | `firebase deploy --only storage:rules` |

### Alternatives to the Slack webhook

`notifyOnProjectReadyForReview` already does the no-human-relay thing on
every Notify Claude click — it fires a Claude Code Routine's API trigger
directly (see below), independently of whatever `NOTIFY_WEBHOOK_URL`
points at. So `NOTIFY_WEBHOOK_URL` itself is just the "someone should
also see this in chat" side-channel, not the thing that gets Claude's
attention — pick whatever's convenient for that:

- **Slack incoming webhook** (above) — easiest, and what step 7 sets up.
- **A live Claude Code Remote session's `watch_url` webhook** — the same
  kind of URL this session used to watch the Prototype Pipeline Artifact.
  Wakes that specific session directly with no human in the loop, but the
  URL is tied to one running session and needs re-registering (a fresh
  `watch_url` call) whenever that session ends.
- Leave it unset entirely — the Routine still fires on every Notify Claude
  click either way; `notifyOnProjectReadyForReview` just skips the webhook
  POST and logs a warning if `NOTIFY_WEBHOOK_URL` isn't set.

### The `CLAUDE_ROUTINE_FIRE_URL` / `CLAUDE_ROUTINE_TOKEN` secrets

`functions/index.js`'s `notifyOnProjectReadyForReview` (the **⋮ → Notify
Claude** button's function) reads two Firebase secrets instead of a plain
webhook URL, because firing a Routine needs an authenticated `POST`, not
just a URL:

- `CLAUDE_ROUTINE_FIRE_URL` — `https://api.anthropic.com/v1/claude_code/routines/{routine_id}/fire`,
  where `{routine_id}` is the Routine's own trigger id (starts `trig_`).
- `CLAUDE_ROUTINE_TOKEN` — the bearer token that Routine's API trigger
  generated. **Treat this exactly like a password** — anyone holding it can
  fire a real Claude Code session against this repo. Never commit it,
  paste it somewhere public, or log it.

To set this up:

1. Go to `claude.ai/code/routines` and create a Routine whose prompt does
   what you want run — e.g. "investigate and fix every item in this
   project's Backlog column, note what changed, move each to Ready for
   Testing, then report back" (this is what the Routine backing this
   feature was actually given).
2. Add an **API trigger** to that Routine and generate its token. Copy the
   fire URL (it includes the Routine's own trigger id) and the token.
3. Add both as GitHub repo secrets named exactly `CLAUDE_ROUTINE_FIRE_URL`
   and `CLAUDE_ROUTINE_TOKEN` (Settings → Secrets and variables → Actions →
   New repository secret). The workflow syncs both into Firebase Secret
   Manager on every deploy, same pattern as `NOTIFY_WEBHOOK_URL`.
4. If either secret isn't set, the function logs a warning and does
   nothing — clicking the button still writes `notifyRequestedAt` to
   Firestore, it just won't fire anything until both secrets exist.

This is a **research-preview API** (Anthropic's own description of it) —
the exact endpoint path and the two headers the function sends
(`anthropic-beta: experimental-cc-routine-2026-04-01` and
`anthropic-version: 2023-06-01` — the latter is required or the endpoint
returns 400 with `"anthropic-version: header is required"`, confirmed by
testing the fire endpoint directly with `curl`) may change. If firing
starts failing with an auth or version-related error after previously
working, check Anthropic's current Claude Code Routines docs for what
changed, and re-test with `curl` before re-patching the function — see
the request shape in `functions/index.js`'s `notifyOnProjectReadyForReview`.

### Per-member routine binding — firing under your own account instead of the shared secrets above (VNE6dxMu3h6jO3g6FNNB)

The two secrets above are **one shared Routine for the whole project** —
every Notify Claude / Notify Claude — Deploy / Groom Backlog click, from
anyone, fires the same Routine and runs under that one Claude account's
usage. An engineer can instead register their own Routine, so board clicks
*they* make fire a session under *their own* account:

1. Over MCP, call `get_routine_setup_instructions` (see `MCP.md`) — it
   returns the exact bootstrap prompt to paste into a new Routine at
   `claude.ai/code/routines` (the same one `ROUTINE_INSTRUCTIONS.md`'s own
   bootstrap uses), plus where to find that Routine's own API trigger fire
   URL and token once you add one.
2. Call `set_my_routine_binding` with that `fireUrl`/`token`. This is
   **write-only** — stored in `routineBindings/{email}` (a collection no
   client can read or write; until 27 Sep 2026 it sat on `consoleUsers`,
   which every member could read), and no tool or UI, including `whoami`,
   ever reads it back; `whoami`'s `hasRoutineBinding` only ever says
   whether one is set. The fire URL must be on `api.anthropic.com`. Pass
   both as `""` to clear it and go back to the shared secrets.

A member who can write and connects over MCP with no binding is walked
through these steps by their own agent, one at a time, at the start of the
conversation (the server instructions ask for it; see `MCP.md` →
"Guided Routine setup on connect").

`functions/index.js`'s `resolveRoutineCredentials` — shared by all three
fire functions — checks the clicking member's binding
(`projects/{id}.notifyRequestedByEmail` /
`deployNotifyRequestedByEmail` / `groomRequestedByEmail`, written by
`public/js/app.js`'s click handlers) first and only falls back to
`CLAUDE_ROUTINE_FIRE_URL`/`CLAUDE_ROUTINE_TOKEN` when they have none set,
or the click can't be attributed to anyone. Which one fired is recorded as
`firedVia` (`"member"` or `"shared"`) on `notifyRoutine`/`deployRoutine`/
`groomRoutine`, for debugging.

There's no way to automate the `claude.ai/code/routines` step itself —
the routines API has no delegated-OAuth "fire on behalf of" flow, so a
Routine's fire URL/token is per-Routine and hand-generated once. This
MCP-driven local setup is the closest one-click the API allows.

**Setting it up from the console (15 Nov 2026)**: Settings → **My Claude
Routine** walks through the same steps without an agent — the bootstrap
prompt with a Copy button, then a form for the fire URL and token
(`/mcp/me/routine-binding` in `functions/mcp-server.js`, the same write and
validation as `set_my_routine_binding`; write-only).

**Agent tickets (xFzQgynkoMdV33iWJFZq)**: a ticket with `ownerEmail` fires
only on its owner's binding — Ready for Dev, Deploy to Main and Groom
Backlog alike, never the shared secrets, and never on anyone else's click
(the pipeline's own automatic rebuilds, stamped `notifyAutomationAt`, also
use the owner's binding). Review Batch and the Ready for Testing
presentation follow the owner too (rFNYoDzDdDtQJpupDNpN): one session per
owner on that owner's binding, whoever pressed, and untagged tickets as
before; Run E2E and the release audit name no ticket and are exempt. An owner with no binding gets nothing fired, and
the board disables the control with an info link to My Claude Routine. Rule
in `functions/owner-firing.js` (board half: `public/js/owner-fire.js`);
full behaviour in `REQUIREMENTS.md` → "Agent tickets fire under their
owner's own Claude account".

**Owner scoping and contract-change review (ZmEWDC40NYOiojehfPjk)**: every
member's agent reads every ticket, but over MCP changes (update, archive,
delete, flag) only its own member's agent tickets (`ownerEditRefusal` in
`functions/owner-firing.js`); comments stay open. When a ticket's landed
commit changes an interface contract (`shared/interface-contract.md`,
`shared/board-interfaces.json` or a file it lists), the tickets that build
after it get `contractReview` and a **Needs review: upstream contract
changed** chip; their own next build reviews it, and the flag clears when
that build lands (`functions/contract-review.js`, `flagContractDependents`
in `scripts/run-backlog-automation.js`). See `REQUIREMENTS.md` → "Owner
scoping and contract-change review".

### The `GH_DISPATCH_TOKEN` secret — waking `backlog-automation.yml` immediately

`backlog-automation.yml` polls every 2 minutes, but GitHub throttles a
scheduled workflow well past its nominal interval under load — measured
gaps as wide as 10-12 minutes in practice (see `ROUTINE_INSTRUCTIONS.md`),
almost all of the wall-clock time between the Notify Claude Routine
finishing and a fix actually reaching Ready for Testing. `functions/index.js`'s
`onBacklogItemReadyForAutomation` closes that gap: the instant a
`backlogItems` doc's `patchReady` or `mergeReady` flips to `true`, it calls
GitHub's `repository_dispatch` API directly (`POST
/repos/offline2online/rob_ph_demos/dispatches` with `event_type:
"backlog-automation"`), which `backlog-automation.yml`'s own
`repository_dispatch` trigger picks up within seconds — the schedule stays
as the safety net for whenever this secret isn't configured, or the
dispatch call itself fails. The dispatch only ever makes the job run
*sooner*, never instead, and the job still re-reads every flagged item from
Firestore itself rather than trusting the dispatch payload.

This needs a GitHub Personal Access Token — fine-grained, resource owner
`offline2online`, this repository only, **Actions: Read and write** (plus
the Metadata read it includes automatically). A classic token with the
`repo` scope also works but grants far more than this needs. Add it as a
**GitHub repo secret named exactly `GH_DISPATCH_TOKEN`** (Settings →
Secrets and variables → Actions → New repository secret); every deploy
syncs it into Firebase Secret Manager, same pattern as
`NOTIFY_WEBHOOK_URL` and the two `CLAUDE_ROUTINE_*` secrets.

**`GH_`, not `GITHUB_`** — GitHub refuses to create any repo secret whose
name begins with `GITHUB_`, that prefix being reserved for the variables it
injects itself. An earlier draft of this section documented
`GITHUB_DISPATCH_TOKEN`, which cannot exist.

Unlike the other secrets, the deploy workflow writes this one on **every**
deploy, falling back to the literal value `unset` when the repo secret
isn't there. That's deliberate: `functions/index.js` declares it with
`defineSecret()`, and `firebase deploy --only functions` fails outright if
a declared secret is missing from Secret Manager entirely — which would
take hosting and the Firestore rules down with it, over a feature nobody
had configured yet. The function treats `unset` exactly like a missing
value: it logs a warning, dispatches nothing, and leaves
`backlog-automation.yml` to its schedule. Creating the token itself is a
human, one-time step — an agent session has no way to mint a GitHub token
for itself.

Once the token is in place, the acceptance check is simply that setting
`patchReady` on an item produces its PR within about a minute rather than
~10, and that the triggering run shows **repository_dispatch** (not
`schedule`) as its event on the Actions tab.

### AWS Partner Central connection — keyless (6 Nov 2026)

`functions/partner-central.js` (function `partnerCentral`, Hosting rewrite
`/partnerCentral/**`, admins only) lets the console backend call the Partner
Central **Selling API** (ACE opportunities: list/get/create/update) and
**Benefits API** (draft benefit applications only; no submit wrapper, and the
role denies submit) with no stored AWS key: a Google OIDC token for the
function's service account is traded at STS (`AssumeRoleWithWebIdentity`) for
15-minute credentials, and requests are SigV4-signed in-module. The role is
defined as code in `deploy/aws/partner-central-role.yaml`
(`arn:aws:iam::817173160653:role/PH-Console-PartnerCentral`); set-up steps,
including Rob's manual Partner Central account link and role mapping, are in
`deploy/aws/README.md`. The catalogue is **Sandbox** until an admin switches to
**AWS** with an explicit `LIVE` confirmation. Settings → Integrations & MCP →
**AWS Partner Central** shows Connected / Not linked yet / Error, the catalogue,
the last successful call and the last 20 calls, and (10 Dec 2026, ticket
cddUB2GQu0NoEXeARD3L) a **Switch to live (AWS)** / **Switch back to Sandbox**
button under "Catalogue in use": going live opens a dialog whose confirm
button stays disabled until `LIVE` is typed exactly, then posts
`POST /partnerCentral/v1/config {catalog: "AWS", confirm: "LIVE"}`; going back
is a plain confirm (`{catalog: "Sandbox"}`); the status and audit table reload
after either, and a refused call shows the server's error text. Every call is in
`partnerCentralAudit` (server-only), CloudTrail has the AWS side. Test:
`node test/partner-central.test.js`. **ACE table (6 Nov 2026)**: Promote › Leads shows the
opportunities under the board (`ace-core.js`, `leads-page.js`, `ace-grid.js`) from
`GET /partnerCentral/v1/ace` (7 Nov 2026: restyled as the PH list page — title row with one count, three KPI cards and an AG Grid of 50 per page (8 Nov 2026: no duplicated counts; stage/review selects list every value) like Prospects (TAM); the grid and its ⋯ menu are `ace-grid.js`), the only Partner Central route editors may read.
`node test/partner-central.test.js`. Service target names could not be
exercised without AWS access: verify on the first Sandbox call (see
`deploy/aws/README.md`).

**Partner Central agent over MCP (24 Nov 2026).** The same module also relays
to AWS's hosted Partner Central agents MCP server (`sendMessage` /
`getSession` only, SigV4 name `partnercentral-agents-mcp`). Settings →
Integrations & MCP → AWS Partner Central → **Ask the Partner Central agent**
(admins): ask in plain words, optionally linked to a lead and an ACE
opportunity ID. Any write the agent proposes is held by AWS and shown as an
approval card (operation + parameters) until an admin clicks **Approve** or
**Reject**; nothing else answers it. Sessions (48 h) and decisions are in
`partnerCentralAgentSessions` (server-only), and the AI session id is written
once to the linked lead's history and `aiSessionIds`. See `REQUIREMENTS.md` →
"Partner Central agent over MCP".

**AWS funding drafts on the lead card (24 Nov 2026).** A Hot Lead, or a lead with an ACE
opportunity, shows an **AWS funding** section in its summary drawer with "Funding check suggested".
An admin's **Check funding eligibility** (`POST /partnerCentral/v1/funding/{leadId}/check`) asks the
Partner Central agent, with the account context, for eligibility (POC, MAP, Innovation Sandbox credits,
others), estimates and budget, and to draft the POC and Innovation Sandbox applications; each draft
waits for an admin's Approve in the agent panel, and the console refuses to approve anything that
submits. Results are in `leadFunding/{leadId}` (server-written, member-readable); rules in
`public/js/funding-core.js`. **POC approved** marks the claim sign-off document (skill
`aws-ace-poc-claim`) as due. See `REQUIREMENTS.md` → "AWS funding drafts on the lead card".

**Lead enrichment and prospecting (24 Nov 2026).** Every new company lead in Promote › Leads is sent to Partner Central's lead enrichment by itself (`functions/pc-lead-enrich.js`, the write trigger `partnerCentralLeadOnWrite`): an engagement with a Lead context, then a prospecting task the trigger follows until AWS answers (no Cloud Scheduler). What AWS says (lead readiness, AWS Marketplace engagement, solution fit, eligible AWS programs such as Greenfield, segment and geography) is kept on `leads/{id}.partnerCentral`, shown in the lead summary's AWS Partner Central section, and feeds the lead score on each card (`leadScore` in `public/js/leads-core.js`). A live result scoring 70 or more moves a lead from Lead to Hot Lead once (off switch: `autoPromote: false` on `partnerCentralState/config`). Test leads always use the Sandbox catalogue with placeholder contact details; deleting a lead deletes only the console record (Partner Central cannot delete an engagement). Redeploy `deploy/aws/partner-central-role.yaml` first (new `LeadEnrichmentAndProspecting` policy). **Send all to Partner Central** (11 Dec 2026, editors, Leads title row) sends every lead never sent or left `not-sent` / `error` in one go (`POST /partnerCentral/v1/leads/enrich-all`, a dry run first for the confirm dialog: catalogue, how many, skipped and why), one at a time with a pause, and shows sent, skipped and failed; the **Not sent: contact incomplete** chip filters the board to leads needing a contact email; the best outreach windows are shown in local time, never UTC. Test: `node test/pc-lead-enrich.test.js`. See REQUIREMENTS.md → "Leads: AWS Partner Central lead enrichment, the lead score and Hot Lead promotion".

**Hot lead → ACE opportunity draft (24 Nov 2026).** `functions/ace-draft.js`
(triggers `aceDraftOnLeadWrite` on `leads/{id}` and `aceDraftOnSessionWrite` on
`partnerCentralAgentSessions/{id}`; routes `/partnerCentral/v1/leads/{id}/ace`,
`…/ace/draft` and `/v1/ace-sync`). When a company lead moves to **Hot Lead** and
its Prospects (TAM) company's primary cloud is AWS, the console asks the Partner
Central agent to draft the ACE opportunity from the lead record, the company's
industry one-pager and prospect pack, and the lead's notes, applying the co-sell
recommendations and aiming for a quality score of 60+. The create waits as an
approval card in Settings; nothing is written to Partner Central until an admin
approves it. State is kept in `leadAce/{leadId}` (server-only). The lead summary
shows an **ACE opportunity** group (status, predicted or Partner Central score,
attachments, open recommendations, ACE stage, at-risk / closed-lost insights,
and **Draft ACE opportunity** for admins, `public/js/ace-draft-view.js`). Later
lead stage moves queue the ACE stage; Settings → **Sync ACE stages** sends them
all as one bulk agent message (also held for approval), and a move backwards is
flagged, never sent. See `REQUIREMENTS.md` → "Hot lead → ACE opportunity draft".
Test: `node test/ace-draft.test.js`.

**ACE stages → GA4 (9 Nov 2026).** `functions/ace-ga4.js`, the HTTP function `aceToGa4`, run hourly by `.github/workflows/ace-ga4.yml` (POST with `X-Board-Key`; not Cloud Scheduler, which this project deliberately has none of — the deploy account can't create scheduler jobs): website leads now carry the visitor's GA4 client_id (`leads/{id}.gaClientIds`, from the website's PH GA4 snippet via `leadIngest`), and the job sends `ace_opportunity_qualified` / `_launched` / `_won` once each to GA4 by Measurement Protocol, keyed on that client_id, with `ace_stage`, `company_name`, `industry`, `lead_source` and the original `session_id`. *won* is the console lead reaching Closed Won (ACE has no won stage). It sends for real only while the Partner Central catalogue is "AWS"; in Sandbox it only calls GA4's validation endpoint. What was sent is in `aceGa4Sync/{opportunityId}` (server-only), so nothing is sent twice. Secret: `GA4_MP_API_SECRET` (repo secret, synced by the deploy). Test: `node test/ace-ga4.test.js`. Full GA4 setup: `docs/ga4-industry-attribution.md`.

**ACE opportunities in the console (7 Nov 2026).** Promote › Leads lists Customer, Opportunity, stage, review status, Score, revenue, Expected delivery date, Created and Last updated. Clicking an opportunity opens `public/js/ace-detail.js`: edit and **Save to ACE** (`PATCH /partnerCentral/v1/ace/{id}`, read-merge-write `UpdateOpportunity`, score re-read), **New opportunity** (`POST /partnerCentral/v1/ace`), and documents in Storage `ace/{id}/` (`public/js/ace-docs.js`, `storage.rules`; not sent to AWS). Live sync needs the role link in `deploy/aws/README.md`. See REQUIREMENTS.md → "ACE opportunities managed in the console".

**ACE opportunities: synced copy, stage and full details, readable over MCP (17 Dec 2026, ticket tF7Dwyj3Tx5NVX3Rlfje).** The console keeps a synced copy of every ACE opportunity: `syncAce` in `functions/partner-central.js` reads the list, each opportunity (`GetOpportunity`) and AWS's summary of it (`GetAwsOpportunitySummary`) and stores the whole thing in `aceOpportunities/{catalog}_{id}` (server-only): stage, review status, title, customer, business problem, next steps, expected revenue, target close date, AWS products, solutions and Marketplace offers (identifiers as AWS returns them), the AWS account team, the partner team, AWS's own side, the matched lead and `syncedAt`. The sync runs **hourly** (the existing hourly `aceToGa4` call runs `syncAceIfDue` first; no scheduler job and no new workflow), **when the Leads page loads** and the copy is over 15 minutes old, and on **Sync now** in the table's title row (`POST /partnerCentral/v1/ace/refresh`, editors). Its status is `partnerCentralState/aceSync`; the table shows "Last synced …", and a failed sync shows an alert beside the rows of the last good one. An opportunity AWS stops listing is kept and marked `listed: false`. **Lead match** (`matchLeads`): the opportunity id on the lead (`aceOpportunityId`, or its ACE draft's), then the 12-digit AWS account id, the website's domain, the company name; a lead linked to one opportunity is never matched to another by name, and two candidate leads match nobody ("Check lead"). **MCP**: `list_ace_opportunities` and `get_ace_opportunity` (`functions/ace-tools.js`, also in `run_script`) read the copy and say when it was last synced; `refresh: true` syncs first. **Collaboration channel status** is returned as `unknown` with a note: the Partner Central API does not report it (if AWS ever sends one it is passed on). Tests: `node test/partner-central.test.js`, `node test/ace-tools.test.js`, `node test/ace.test.mjs`, and two "ACE" scenarios in `test/ui/console-click.test.mjs`. See REQUIREMENTS.md → "ACE opportunities: the synced copy".

### API keys in Settings (Media Studio provider keys and others) — the `MEDIA_KEYS_ENC_KEY` secret (4 Nov 2026)

**Settings → Integrations & MCP → API keys** (admins only; three groups: Search & AI,
Media Studio, Other integrations) is where provider keys are kept. `media-studio/` uses Google Gemini (Nano Banana Pro
and Veo 3.1), LTX 2.5, and an optional WordPress application password for
uploading to the media library; the visibility check uses OpenAI and Perplexity. `functions/media-keys.js` (function
`mediaKeys`, Hosting rewrite `/mediaKeys/**`) owns them:

- **Encrypted before storage**: AES-256-GCM with a fresh IV per write and the
  provider id as additional authenticated data, under `MEDIA_KEYS_ENC_KEY`.
  Ciphertexts live in `mediaProviderKeys/{provider}`, one document per entry
  in `PROVIDERS` (see "Which keys" below), and every
  set, test, delete, runtime read and use by the server is logged in `mediaKeyAudit`. Both
  collections are closed to every client by `firestore.rules`, and the
  rules tests assert it.
- **Write-only from the browser**: the page shows "Saved, ends WXYZ", who
  saved it, when, the last test and the last use. There is no route that
  returns a value to a signed-in person, admins included. **Test** checks the
  stored key with its provider without generating anything: Gemini lists
  models, LTX is sent an empty job that it rejects, WordPress reads
  `users/me`, OpenAI lists its models and Perplexity the account's files (its list of models is
  public, so it would accept any key). Saving a key runs the test straight away.
- **Which keys** (`PROVIDERS` in `functions/media-keys.js`; the last five
  are not Media Studio keys but are stored, tested and audited the same way):

  | Provider id | Key | Env-var name | From `/v1/runtime` |
  |---|---|---|---|
  | `gemini` | Google Gemini — Nano Banana Pro and Veo 3.1 | `GEMINI_API_KEY` | yes |
  | `ltx` | LTX 2.5 (Lightricks) | `LTX_API_KEY` | yes |
  | `wordpress` | WordPress media library (application password, with its site URL) | `WP_AUTH` (+ `WP_SITE_URL`) | yes |
  | `builtwith` | BuiltWith — the tech-stack lookup for Promote › Leads (`functions/lead-enrich.js`) | `BUILTWITH_API_KEY` | yes |
  | `githubdiagrams` | GitHub read-only token for `offline2online/diagrams` (`drawio-doc.js`, the architecture Documentation page) | `DIAGRAMS_GITHUB_TOKEN` | yes |
  | `phwordpress` | `ph-mcp` on personalisationhub.com (application password) — the one-way sync of the Answer Engine (formerly the Question bank; `functions/site-questions-sync.js`); only `ph-mcp:<password>` is accepted and **Test** checks it signs in as `ph-mcp` | `PH_WP_MCP_AUTH` | **no** (`runtime: false`) |
  | `openai` | OpenAI (ChatGPT, for the visibility check; `functions/visibility-engines.js`) | none is read | **no** (`runtime: false`) |
  | `perplexity` | Perplexity (for the visibility check; `functions/visibility-engines.js`) | none is read | **no** (`runtime: false`) |

- **Read back only by the automation**: `GET /mediaKeys/v1/runtime` with
  `X-Board-Key: <BOARD_API_KEY>` returns the decrypted keys under their
  environment-variable names — every key above except those marked
  `runtime: false` (`phwordpress`, `openai`, `perplexity`), which the route skips: only the
  functions that use them read them, server-side. This is what `media-studio/src/console-keys.js`
  calls, so `.github/workflows/media-studio.yml` needs no provider secrets of
  its own. Ten wrong keys from one address lock that address out for ten
  minutes.
- **The encryption key is created once and never replaced.**
  `deploy-backlog-tracker.yml` → "Create the Media Studio key-encryption
  key" generates 32 random bytes only when Secret Manager answers
  `NOT_FOUND`. There is no repository secret for it and nobody needs to see
  it. Each ciphertext records a fingerprint of the key that made it, so if
  the key were ever replaced the console would say "paste it again" rather
  than fail silently.
- Tests: `node test/media-keys.test.js` (encryption, roles, write-only
  status, runtime, throttle and the provider checks) and
  `node test/ui/media-keys.test.mjs` (the block at 1280 px and 390 px, and
  hidden for editors).

### The workflow-push GitHub App — letting the pipeline change `.github/workflows/`

GitHub refuses any push from a workflow's own `GITHUB_TOKEN` that creates
or updates a file under `.github/workflows/`, whatever `permissions:` the
job declares, so a card whose fix touches a workflow file used to be
refused outright (`WORKFLOW_PATH_PREFIX` guard in
`run-backlog-automation.js`). `backlog-automation.yml` can now mint a
short-lived installation token from a GitHub App and push those branches
with it — but only under strict guardrails, because a workflow file runs
with every repository secret and `patchFiles` originate from the Notify
Claude Routine, which builds them from card text (a prompt-injection
surface):

- The token is used for the **branch push of a workflow-touching item and
  nothing else**. PR creation, merges and the deploy dispatch keep using
  the run's `GITHUB_TOKEN`, so nothing else changes (in particular, a
  merge still never fires other workflows' `on: push`, so the explicit
  deploy dispatch is still the only deploy trigger — no double deploys).
- Before pushing, `workflowChangeProblems()` refuses the item if it adds
  a **new** workflow file, **deletes** one, or changes any touched
  workflow's **`on:` trigger block** compared with `main`. Every workflow
  in this repo fires only on `main`, on a schedule, or on an explicit
  dispatch, so a pushed branch can never run its own modified file —
  which matters because a push made with an App token, unlike one made
  with `GITHUB_TOKEN`, does trigger `on: push` workflows.
- `processMergePr` **never merges** a PR that touches
  `.github/workflows/`: it clears `mergeReady`, notes the card, and a
  person reviews and merges the PR on GitHub. Clicking Notify Claude —
  Deploy afterwards finds the PR merged and records it as live. The card
  carries `requiresHumanMerge: true` from the moment its PR is opened.
- The token never appears in a git argument (it is passed through
  `GIT_CONFIG_*` environment variables), and `recordAttemptFailure` scrubs
  it from any error text before that text is written to a card.

**One-time set-up (a human step — an agent session cannot create GitHub
Apps or repo secrets):**

1. GitHub → Settings → Developer settings → GitHub Apps → **New GitHub
   App**, owned by `offline2online`. Name it something like
   `ph-backlog-workflow-push`. Homepage URL can be the repo URL.
   Untick **Webhook → Active** (no webhook is needed).
2. **Repository permissions**: `Contents` → Read and write, `Workflows` →
   Read and write. Nothing else; no organisation or account permissions.
   **Where can this GitHub App be installed?** → *Only on this account*.
3. Create the App, then on its page **Generate a private key** (a `.pem`
   file downloads) and note the **App ID**.
4. **Install App** → `offline2online` → **Only select repositories** →
   `rob_ph_demos` → Install. This is what restricts every token the App
   can mint to this one repository; `backlog-automation.yml` additionally
   pins the minted token to `rob_ph_demos` via the action's
   `repositories:` input, so the restriction holds even if the
   installation is ever widened by mistake.
5. Repo → Settings → Secrets and variables → Actions → two **repository
   secrets**: `WORKFLOW_APP_ID` (the App ID) and `WORKFLOW_APP_PRIVATE_KEY`
   (the full contents of the `.pem` file, including the BEGIN/END lines).
   Delete the downloaded `.pem` afterwards.

With both secrets absent the mint step is skipped and workflow-touching
items are refused with a note, exactly as before — so adding the secrets
is the only switch. Acceptance check: set `patchReady` on a card whose
`patchFiles` edit an existing workflow (the `storage:rules` card is a
one-liner); it should reach Ready for Testing with a PR opened by
`github-actions[bot]` whose head commit was pushed by the App, and Notify
Claude — Deploy on it should leave a "Not merged by the pipeline… review
and merge it on GitHub" note rather than merging. Optional hardening on
GitHub's side: a branch-protection rule on `main` with a CODEOWNERS entry
for `/.github/workflows/` requiring your review, which enforces the
human-merge rule even for pushes made outside this pipeline.

### Notify Claude progress (`notifyRoutine`) — session id, spinner, split count

The fire endpoint's success response includes a `claude_code_session_id`
field — confirmed by a live `curl` test against the real endpoint (also a
research-preview surface, so re-confirm this with `curl` if session links
ever silently stop appearing, same caution as the header gotcha above).
`notifyOnProjectReadyForReview` reads it, builds
`https://claude.ai/code/<id>`, and writes the whole outcome to
`projects/{id}.notifyRoutine` (`status`, `firedAt`, `sessionId`/
`sessionUrl`, `itemCount`, `sentItemIds`) — the board's Notify Claude
button reads this to show a spinner while a fire is in flight, plus a
separate small CTA for anything added to Backlog since that click
(`sentItemIds` is how it knows what's "new"). The button shows the spinner
the instant it's clicked (a client-local optimistic state — see
`notifyOptimisticClicks` in `app.js`), before this doc even exists yet, so
there's no dead-looking gap while the Cloud Function round-trips. Once the
doc lands with `status: "in-progress"` but no `sessionUrl` yet, it reads
"Working…"; once a session id has resolved, the button itself becomes the
session link (copy flips to "Deving…", `target="_blank"` to
`sessionUrl`) — there's no separate "View session" link anymore.

**Per-item builds and the trusted finish time (19 Oct 2026).** A per-item
session reports on its card (`buildSession.status` `done`/`error`);
`onBacklogItemBuildReported` stamps `buildSession.reportedAt` from the
server's clock, which the board trusts over the session's own `finishedAt`
(display only; sessions are told to take it from `date -u`). Every
automation sweep runs `closeNotifyRoutines` (rules in
`functions/notify-routine.js`, test `test/notify-routine.test.js`): it
closes an `in-progress` record as `done` + `closedAt` once every sent card
has settled, and after 25 minutes notes each card whose session never
reported ("…never reported back…"), then closes the record with
`stalledItemIds`. While building, the button reads "Deving… · N min" and
its tooltip lists each ticket (building / reported / landed); a stalled
record shows a non-spinning "Build didn't report back" chip.

The Routine is asked, in the fire request's own `text`, to PATCH
`notifyRoutine.status` to `"done"`/`"error"` (with `finishedAt`) when it
stops — but nothing enforces that a fired session actually does this
(an older Routine prompt won't know to, and a crashed session can't). The
frontend's own fallback — treating any `"in-progress"` older than 25
minutes as over — is what actually keeps the button from getting stuck
forever, not the self-report; treat the self-report as a nice-to-have for
faster feedback, not the safety mechanism.

**The "Deploy to Main" button now has the identical mechanism**,
`projects/{id}.deployRoutine`, written by `notifyOnProjectReadyToDeploy`
and read by `deployNotifyButtonHTML`/`deployOptimisticClicks` in `app.js` —
same fields (`status`, `firedAt`, `sessionId`/`sessionUrl`, `itemCount`),
same 20-minute stale fallback, same self-report hint embedded in the fire
`text` (targeting `deployRoutine` instead of `notifyRoutine`), same
optimistic click-to-spinner bridge. Before this existed, clicking "Deploy
to Main" gave no ongoing feedback at all — a one-time `alert()`, then the
button looked exactly as it had before the click — so a deploy that was
still genuinely in flight was indistinguishable from one that had never
been requested. The matching per-item signal is `backlogItems.mergeReady`:
a ready-to-publish card the Routine has confirmed is green/mergeable and
handed to `backlog-automation.yml` renders locked (greyed out, no
controls) exactly like an `isInDevelopment` Backlog card — see
`cardHTML`'s `isDeploying` and REQUIREMENTS.md → "A Backlog card locks
while a fix is in flight".

### Per-project Routine instructions (`routinePromptMd`)

The Routine itself has one fixed prompt shared by every project on the
board (see `claude.ai/code/routines` — its prompt covers the generic
"how to work this board" workflow: read `requirementsMd`, check
`interfaces`, rewrite item titles, PATCH the right fields, open a PR).
Some projects need something extra on top of that without editing the
shared Routine prompt for everyone else — a different branch naming
convention, a note about which slice of the repo this project owns,
anything the generic workflow wouldn't know on its own.

Each project's **⋮ → Docs** page has a **Routine instructions** field for
exactly this (`projects/{id}.routinePromptMd`, plain markdown, optional —
blank means "just use the Routine's own default instructions"). When
**Notify Claude** is clicked, `notifyOnProjectReadyForReview` reads this
field and, if non-blank, prepends it to the fire request's `text` wrapped
in `=== PROJECT-SPECIFIC INSTRUCTIONS ===` / `=== END ===` markers, ahead
of the usual "Project X has N items in Backlog" list — see
`functions/index.js`. The Routine's own prompt needs to know to look for
and follow that block; if you update the per-project field but the fired
session doesn't seem to pick it up, check the Routine's prompt at
`claude.ai/code/routines` for that instruction (this can't be added by an
agent session — a Routine created via the `claude.ai` UI's own "API
trigger" flow can only be edited there, not via `update_trigger`).

## FAQ / Help Center

A second consumer-facing surface lives alongside the backlog board itself,
sharing this same Firestore project. **All content and structure here
follows [`../docs/CONTRIBUTING-docs.md`](../docs/CONTRIBUTING-docs.md)**
— the governing documentation standard (Diátaxis document types, FAQ
writing rules, formatting/accessibility conventions). Read it before
writing or editing an article; every article's `docType` (see "Data
model" below) should be set honestly per that file's §2, not left at its
default.

- **Public site**: repo-root `faq/` (outside `backlog-tracker/` entirely —
  a plain static site published via GitHub Pages, not Firebase Hosting).
  Since the September 2026 rewrite it renders a **static snapshot in
  `faq/data/`** rather than reading Firestore with the SDK: front page +
  category grid in new-customer order, category pages with folders,
  article pages (table of contents, previous/next, freshness check against
  Firestore's REST API), search. `.github/workflows/faq-content.yml`
  exports Firestore → `faq/data` hourly/on demand and syncs `faq/data` →
  Firestore on push (`scripts/faq-export.js`, `scripts/faq-sync.js`). See
  `faq/README.md` and `docs/faq-audit-2026-09.md`.
- **Sign-in**: the whole console requires a signed-in member (see "Who can
  use this, and their AI agents (MCP)" above); FAQ writes are covered by the
  same `isEditor` rule. The FAQ pages additionally show
  who is editing, and every save/reorder/delete goes through
  `requireFaqEditor()` in `app.js`.
- **Admin**: two separate hamburger-menu destinations, **Settings**
  (categories — name, icon picked from a curated dropdown with a live
  preview, description, display order) and **FAQ Management** (articles —
  title, slug, category, a **document type** select (FAQ / How-to guide /
  Reference / Explanation — see "Data model" below), an optional linked
  project, an optional product/program, summary, a rich-text body via a real
  editor (Quill) with an Edit/View-live toggle, search keywords,
  draft/published status, and a "needs review" flag). Global, not
  per-project, since an article can span or link to any one project.
  Clicking an article opens a **dedicated full-page editor**, not a modal —
  title/summary/body (the primary focus) take the full page, with a
  Cancel / Save draft / Publish action row fixed at the top of the page
  (never buried at the bottom), and everything else above lives in a
  right-hand sidebar of independently expand/collapsible named groups
  ("Article properties", "Search & keywords", "Status & publishing")
  instead of one flat "Advanced settings" panel (`public/js/app.js`'s
  `openFaqArticleEditorPage`/`setFaGroupOpen`/`resetFaGroups`). **Save
  draft** and **Publish** are two explicit actions, not one "Save" button
  plus a separate status toggle: Save draft writes the current fields and
  never promotes an already-draft article to published on its own; Publish
  writes the current fields, sets `status: "published"`, and stamps
  `publishedAt` the first time an article goes live
  (`submitFaqArticleFromEditor` in `app.js`). Inserting an image
  via the editor's toolbar prompts for alt text as well as a URL —
  `docs/CONTRIBUTING-docs.md` §6/§5.6 makes alt text mandatory on every
  informative image, enforced here at authoring time rather than by a later
  audit. Opening a saved article rewrites its HTML into the shape Quill
  can represent before Quill sees it, loads it through Quill's own
  Delta path, and warns above the body if any characters didn't survive
  (`faqHtmlForQuill`/`faqSetEditorHtml` in `app.js`; regression test
  `test/faq-editor-load.test.mjs`, `npm run test:editor`, run in CI by `test:mcp-app`) — the
  two naive load paths before it each silently lost whole lists, see
  `REQUIREMENTS.md` → "Loading an article into Quill is a rewrite".
  See `REQUIREMENTS.md` → "Rich-text article body" for the
  format-migration and sanitization details — this is real HTML now, not
  markdown, and it's sanitized (DOMPurify) at render time on both the admin
  preview and the public site since `faqArticles`' write rules are wide
  open.
  - **List vs. Folders**: FAQ Management's Articles block offers both — the
    original flat, filterable **List** (category/status/needs-review/search)
    stays the default, and a **Folders** toggle switches to a drill-down
    tree grouped by Product/Program (the top-level `programs` collection —
    see `programId` below) and then Category, so a large article set can be
    navigated by "click Personalisation Hub, click a category, see its
    articles" instead of only ever scanning/filtering one flat list.
    Expand/collapse state is in-memory only (`public/js/app.js`'s
    `faFolderState`), same as the List view's own filters not persisting.
- **Data model** — two new top-level collections:
  - `faqCategories/{id}`: `{name, icon, description, order, createdAt, updatedAt}`
  - `faqArticles/{id}`: `{categoryId, projectId (nullable), programId (nullable), title, slug, summary, bodyMd, docType: "faq"|"how-to"|"reference"|"explanation", keywords[], status: "draft"|"published", needsReview, order, createdAt, updatedAt, publishedAt, pendingRevision?, previousRevision?, lastPromotedAt?}` (the last three: see "Proposed FAQ revisions" below)
  - **`docType`** — which of `docs/CONTRIBUTING-docs.md` §2's four
    Diátaxis types this article actually is. Defaults to `"faq"` for a
    new article (most of the 108 seeded ones genuinely are short FAQ
    entries) but should be corrected on any article that's really a
    how-to guide, reference page, or explanation — the public site shows
    it as a small type badge next to the article title and in category
    listings, so readers (and future editors) can tell at a glance.
- **Why `projectId` exists on an article**: this is the "categorization by
  project" piece — an article can be linked to whichever `projects`
  collection doc (Live Visitor Profile, Experience Templates, Products
  Pricing & Asset Management, etc.) it documents. This is what the
  auto-review automation below uses to find which articles a shipped
  feature might have made stale.
- **`programId`** — which product/program (the same top-level `programs`
  collection a project can optionally be grouped under — see the board's
  own "Program/Product" heading, `public/js/app.js`'s `createProgram`/
  `populateProgramSelect`) this article belongs to. Reuses that existing
  collection rather than a second, parallel taxonomy just for articles —
  set from the article editor sidebar's "Article properties" group (with
  the same inline "+ New program…" affordance the New Project modal
  already has),
  and it's what FAQ Management's folder view (see below) groups by at the
  top level. `scripts/backfill-faq-program.js` (a one-off, idempotent
  "set only if missing" pass — deliberately NOT wired into the deploy
  workflow: the backlog automation pushes with its run's own GITHUB_TOKEN,
  which GitHub forbids from creating or updating anything under
  `.github/workflows/`, so wiring it in there is what made this whole
  change undeliverable by the board in the first place. It has already been
  run once against the live data; re-run it by hand if articles ever arrive
  without a `programId`)
  find-or-creates a "Personalisation Hub" program and assigns it to every
  `faqArticles` doc that doesn't already have a `programId` — the 108
  seeded articles are all genuinely Personalisation Hub content, so this
  is what gets them all correctly categorized without a one-off manual
  pass through FAQ Management.
- **Help Centre updates are per release, not per ticket (2 Nov 2026).**
  Nothing in the ticket pipeline (Backlog → Ready for Testing → Approved →
  Deployed) touches the Help Centre any more: the Deploy flow's FAQ impact
  review, `onBacklogItemPublishedLive` and `faqAutoFlagOnLive` are gone.
  Instead, once a release is live **and its internal documentation is approved**
  (28 Dec 2026), its help articles and FAQs are written from that documentation
  by themselves: new articles, updates and retirements as proposals
  (`faqArticles.pendingRevision` / `retireProposal`, `sourceReleaseId`), and
  questions for the Answer Engine. The release's page
  (`#releases/<id>/audit`, Releases → **Help Centre audit**) shows the five steps
  from Go live to the website, what each capability is covered by, and one
  **Approve all** for the account owner, linked from one Staff Kanban ticket.
  Everything goes live together; nobody approves one article by itself. Code:
  `functions/release-help.js`; the ticket: `functions/owner-ticket.js` (shared with
  `go-live.js`). Full spec: `REQUIREMENTS.md` → "Release
  audit". Publishing to WordPress is done by the
  "PH Support Centre" snippet on personalisationhub.com (hourly pull of
  `faq/data`); FAQ Management only reads its public status endpoint and shows
  a Live / Waiting / Failed / Not published badge per article plus the live
  link and "Last WordPress sync" (`public/js/wp-publish-status.js`; see
  `REQUIREMENTS.md` → "WordPress publish status in FAQ Management").
- **Releases.** The menu's **Releases** page lists every `releases` doc
  (newest first) with **+ New release** (name, optional version) and a
  one-way **Go live** per draft (admins), which starts the audit above and the
  release's documentation ("Retiring a project" above). A project is assigned to a release from its Docs page →
  **Release** (`projects/{id}.releaseId`); that scopes the audit. Articles can also be bound to a
  release range (editor → "Introduced in release" / "Removed in release");
  `scripts/faq-export.js` exports `faq/data/releases.json`, and the public
  site plus the MCP `search_faq`/`get_faq_article` tools show only the
  articles that apply to the requested release (`?release=` / `release`).
- **Seeding**: `scripts/seed-faq-data.js` (same insert-only `create()`
  pattern as `migrate-artifact-data.js`) seeds the **real** Help Center
  content — 9 categories and 108 articles. **No longer run automatically on
  every deploy** (XFeVboxWduEPT2zGcj8y, 25 Sep 2026) — `create()` being
  insert-only makes it safe against overwriting an *edited* article, but not
  against a *deleted* one: once a console delete removes a doc from
  Firestore, `create()` succeeds again on the very next run and silently
  resurrects the original imported content. Every push-triggered deploy
  running this meant any article/category deleted in FAQ Management came
  back the moment anyone next shipped an unrelated backlog-tracker/faq
  change. That first fix gated the step on `workflow_dispatch` — which is
  also how the pipeline runs this workflow after every train merge (a
  GITHUB_TOKEN merge fires no push event, so `finishTrain` dispatches the
  deploy explicitly), so the seed kept running after every train and the
  same five deleted articles came back five times on 25 Sep 2026. The step
  now runs only when the dispatch's `seed_faq` input is ticked — the one
  legitimate use is bootstrapping a brand-new, empty Firestore project —
  and, independently of that gate, the seed and `faq-sync.js` both skip any
  id with a tombstone in `faqDeletedArticles` / `faqDeletedCategories`,
  which the console writes the moment an editor deletes an article or
  category (`deleteFaqArticle` / `deleteFaqCategoryIfEmpty` in
  `public/js/app.js`). Tombstones are permanent (rules: editors create or
  refresh, nobody deletes); restoring an article means removing its
  tombstone with the service account first. This is a verbatim import from
  Freshdesk Solutions
  (`personalisationhub.freshdesk.com/a/solutions`), pulled from a Google
  Drive folder ("Personalisation Hub" › "Freshdesk FAQs - June 2026") that
  already had the full export saved as one file per category plus a
  combined export and a gap-analysis summary. Each imported article body
  ends with a line naming its original Freshdesk Article ID and
  last-updated date. Draft/Published status was preserved exactly as it
  was in Freshdesk (98 published, 10 draft) — the 10 drafts start hidden
  from the public site, same as any draft created from FAQ Center, so this
  data is also a live test of that flow. Article bodies are imported as
  plain prose paragraphs (Freshdesk's own export had no markdown
  structure to carry over), not reformatted into the "## heading" / "-
  bullet" style FAQ Center's editor supports — reformatting any of them is
  now just an edit away from FAQ Center. `categoryId`/`title`/`slug`/
  `summary`/`keywords` were derived mechanically from that export by a
  one-off script (not checked into this repo); the article text itself is
  untouched.
- **Cross-site config**: `faq/js/firebase-config.js` deliberately
  duplicates `backlog-tracker/public/js/firebase-config.js` byte-for-byte
  (same project, two static sites on two different hosts reading the same
  Firestore) — if the Firebase project config ever changes, update both.

## Skills library

An organisation-wide, shared library of packaged instructions ("skills",
in the sense Claude Code uses the word) any team member's AI agent can pull
in over MCP — **not** scoped to any one project, unlike `backlogItems` or
`projectDocs`. Reached from the hamburger menu's **Skills** entry.

- **Data model**: a top-level `skills` Firestore collection, one doc per
  skill — `{name, slug, summary, version, files: [{path, content}, ...],
  owningTeam?, createdAt, updatedAt, createdByEmail, updatedByEmail,
  createdVia: "console"|"mcp", lastWriteVia: "console"|"mcp"}`. `slug` is
  lowercase `[a-z0-9-]+` and unique, and can't be changed after creation
  (delete and re-add under a new slug instead). `owningTeam` is an
  informational-only tag (`"Product/Design"|"Engineering"|"Cybersecurity"`)
  — which team maintains a skill, with no write-permission enforcement
  attached; any editor may still change any skill.
  `firestore.rules`' `match /skills/{skillId}` lets any signed-in member
  read (viewer included — the whole point is "usable by anyone using the
  platform") and only an editor write; per-file content is capped at
  100,000 characters (`SKILL_FILE_MAX` in `functions/mcp-server.js`) —
  rules can only check the `files` list's own shape/length, not iterate
  every element, so the real per-file cap lives in the MCP tool code and
  the console's own Add/Edit skill modal.
- **Console UI**: the Skills page lists every skill as a card (name,
  owning-team badge, summary, version, file count, last updated), each
  expandable to show every file's path and content read-only, plus a
  **Change history** panel (`docRevisions` filtered by `skillId`, see
  `REQUIREMENTS.md` → "Skills page: change history") with a per-revision
  file diff. An **Add skill** button and each card's Edit/Delete are gated
  behind editor access (`[data-editor-only]`, hidden for a viewer the same
  way `[data-admin-only]` hides User Management from everyone but an
  admin) — a viewer can still open the page, read every skill and browse
  its history.
- **MCP tools** (`functions/mcp-server.js`): `list_skills` and `get_skill`
  (scope `board.read` — light summaries and full-file reads respectively,
  both including `owningTeam`) and `upload_skill` / `update_skill` /
  `delete_skill` (scope `board.write`, `owningTeam` optional on the first
  two). `update_skill`/`delete_skill` record the file set they replace to
  `docRevisions` first, same recoverability as every other documentation
  write; `functions/index.js`'s `onSkillWritten` trigger backfills the
  same trail for a skill edited on the console instead, which can't write
  `docRevisions` itself.
- **Phase-bound skills**: `settings/phaseSkillBindings`
  (`{build: string[], deploy: string[]}` of `skills.slug` values) lets a
  skill be applied automatically as part of the Backlog (build) or Deploy
  pipeline phase — see `REQUIREMENTS.md` → "Functional requirements — team
  access & the MCP server" → "Phase-bound skills" and
  `ROUTINE_INSTRUCTIONS.md` → "Check for phase-bound skills too" for the
  full mechanism. No console UI manages this doc yet.
- **Seeded skill**: `scripts/seed-skills-data.js` inserts one starting
  skill, "Personalisation Hub Front & Design" (slug `ph-designer`) — the
  design skill this repo's own root `CLAUDE.md` requires for every UI
  change — from verbatim copies of its real files kept in
  `scripts/seed-skills-files/`. Insert-only (skips and logs if a skill
  with that slug already exists), so it's safe to re-run. **This needs a
  human to run it once after this deploys** — it is not wired into
  `.github/workflows/deploy-backlog-tracker.yml` the way `seed-faq-data.js`
  is, since this ticket's job was the feature, not the deploy step:
  ```bash
  cd backlog-tracker/scripts
  npm install   # only if firebase-admin isn't already installed here
  GOOGLE_APPLICATION_CREDENTIALS=/path/to/a-backlog-tracker-e4ed2-service-account.json node seed-skills-data.js
  ```
- **Skill feedback loop** (Gcc30u2bQEJwEdUTN6X8) — a running, append-only
  `misses` array on each skill doc: `{text, source: "build"|"review",
  phase?: "build"|"deploy", ticketId?, prNumber?, projectId?,
  reportedByEmail, reportedVia: "mcp"|"console", at}`. Two sources feed it —
  a team member's own agent tagging a build failure or review finding over
  the MCP tools `report_skill_miss` (write)/`list_skill_misses` (read), and
  `ROUTINE_INSTRUCTIONS.md`'s DEPLOY-phase skill review, which writes one
  the same shape via a direct Firestore PATCH (see that file's own "Report
  a genuine miss back onto the skill" step, next to its "SKILLS BOUND TO
  THE BUILD/DEPLOY PHASE" mechanism). Deliberately never touches a skill's
  own `updatedAt`/content — a miss report and an authored edit are kept as
  two distinct signals. The Skills page shows each skill's misses in an
  expandable **Misses (N)** panel plus a **Report a miss** button any
  signed-in member can use (not editor-gated — tagging a gap isn't editing
  the skill). `get_skill` also returns `missCount`.
- **Periodic skill-review nudge** (eKslgrwgRJtoxyx0oNSV) — a lighter-weight
  companion: rather than waiting for a specific miss, nudges an owning team
  to deliberately revisit a skill after a day-based cadence
  (`reviewCadenceDays`, default 60) or enough has shipped since the last
  review (`reviewDeployThreshold` shipped tickets, default 15) — whichever
  trips first. No new Cloud Function or scheduled job: `list_skills`/
  `get_skill` compute `reviewDue`/`daysSinceReview`/`deploysSinceReview` on
  every read (`skillReviewStatus` in `functions/mcp-server.js`), counting
  `backlogItems` that reached `published-live` since the review baseline
  (`lastReviewedAt`, or `createdAt` if never reviewed) as the "deploys"
  proxy — this repo has no single cross-project train counter, so a shipped
  ticket is the concrete, countable unit every train actually produces; not
  scoped to whether that specific skill was bound to the phase that shipped
  it, so treat it as a nudge to go look, not a precise metric. `mark_skill_reviewed`
  (MCP, write) resets the clock and can override either threshold per skill.
  The Skills page shows a **Review due** badge (day-cadence only, computed
  client-side so the full due-ness logic lives in exactly one place) and a
  **Mark reviewed** button.

### AWS ACE funding skills (7 Nov 2026)

`skill-sources/aws-ace-poc-funding-request.md`, `aws-ace-sandbox-credit-request.md`,
`aws-ace-poc-claim.md` and the shared `aws-pricing-calculator.md` are the repo
copies of four skills in the shared library. The two request skills call the
calculator skill instead of costing themselves. They are bound to their steps
in the Internal operations map: each AWS funding document node in
`public/js/internal-map.js` carries `skills` and shows "Skill: <slug>". Load
them with `scripts/seed-aws-ace-skills.js` (insert-only; needs a human with
service-account credentials, like `seed-skills-data.js`). All four were inserted
into the live `skills` collection on 8 Nov 2026 (through the board API, same
document shape as the script), so they now appear under Settings → Skills &
phase bindings and can be bound and called by any member with access to shared
skills. Misses are tracked with
`report_skill_miss`. Attach the real CP Group and Avolta Hudson documents as
`references/` files on the two request skills.

### Aidan voice skill (18 Nov 2026)

`skill-sources/aidan-voice.md` is the repo copy of the `aidan-voice` skill:
the character brief, the fixed rules and the example replies Aidan's email
voice is written from ("Support Inbox" → "replies in his own voice"). The
same text is `DEFAULT_SKILL_MD` in `functions/aidan-voice.js`
(`test/aidan-voice.test.js` keeps the two equal), and Aidan's first run that
finds no skill with that slug adds it to the live library. After that the
library copy is the one read: tune it on the Skills page or with
`update_skill`, and report a reply whose tone was wrong with
`report_skill_miss`. The rules marked fixed in it are enforced in code, so
editing them out of the skill does not switch them off.

### Docs stay in step with code (20 Oct 2026)

`skill-sources/` holds the repo copies of the skill text for this rule:
`ph-build-agent` (update affected docs in the same change, leave a
`[docs-impact]` note), `ph-reviewer` (fails a ticket whose docs and code
disagree or whose note is missing) and the new `ph-spec-sync-check`
(deploy phase: files a Backlog "Docs drift" ticket per gap, never edits a
document; the ticket starts by itself once that release has merged,
`functions/pipeline-filed.js`, `REQUIREMENTS.md` → "Tickets the pipeline files
start by themselves"). The live skills are board docs: apply these files with the Skills
page or `update_skill`/`upload_skill`, and bind the new one with
`settings/phaseSkillBindings.deploy`. `ROUTINE_INSTRUCTIONS.md` enforces the
same three checks (Build, Review Batch gate, Deploy step 3c) even when a
skill does not resolve.

## Live whiteboard

`public/whiteboard.html` (with `js/whiteboard.js`, `js/whiteboard-core.js`, `css/whiteboard.css`) is a full-screen shared whiteboard. A **whiteboard icon in the top bar, just left of the notifications bell** (`#whiteboard-btn`; no longer a Build menu item, 8 Nov 2026) creates `whiteboards/{20-character id}` and opens `whiteboard.html?b={id}` in a new tab (the console stays put; a blocked popup falls back to the same tab) with a Share panel (Copy link, native share); anyone with the link can open and draw with no sign-in, and strokes sync live through `whiteboards/{id}/strokes`. Access is by knowing the id only (`firestore.rules` → "Whiteboard"; the rules ship with the normal deploy). The view auto-fits by default (every window frames and centres what has been drawn; bottom-right fit, zoom out and zoom in buttons, and manual pan/zoom turns auto-fit off until Reset view or the fit button). The PH Agent Console logo top left (`#wb-home`) links back to the console. The toolbar fits every screen width without scrolling, and touch taps act when the finger lifts (`js/touch-click.js`, shared with the console's sidebar) because iPad WebKit drops or delays some taps' clicks. Tablet tests: `test/ui/whiteboard-tablet.test.mjs`. Spec: `REQUIREMENTS.md` → "Live whiteboard".

## Project membership — who sees what (1 Dec 2026)

Admins see every project, ticket and concept. Everyone else sees only the
projects they are a member of (`projects.memberEmails`, edited by an admin on
Project Settings → Members; creating a project, or being assigned a Staff
Kanban ticket in it, makes you a member), only their own tickets
(`backlogItems.boardOwnerEmail`, stamped on every new ticket, or an agent
ticket's `ownerEmail`) and only the concepts an admin granted them
(`concepts.accessEmails`, the concept page's Access block). Doc revisions
follow the document they replaced, so a project's or concept's history is
hidden with it. The Concept Incubator system map's saved layout and History
are the admins' too: a non-admin's map is drawn only from what they can see
and is never saved. Enforced by
`firestore.rules` and by every MCP tool (`functions/project-membership.js`);
the console's listeners for a non-admin carry the same filters
(`SCOPED_BOARD` in `public/js/app.js`, the Members/Access boxes' rules in
`public/js/membership.js`). Spec: `REQUIREMENTS.md` → "Project membership and
per-user visibility".

## Personal agent boards — group by (1 Dec 2026)

The Agent Board's **Group by** lays the board out by Project (as before), by
Epic (a lane per Staff Kanban epic, each with its own four columns, its own
+ New backlog item and Ready for Dev; cards name their project; "No epic"
last) or by Release (each project under its release; "No release" last).
Admins start on Project, everyone else on Epic, and the choice is remembered
per person in the browser (`public/js/board-grouping.js`). A ticket links to
an epic by `backlogItems.epicKey` (the New Item form's Epic picker, or MCP
`epicKey`). A ticket a non-admin raises — on the board or over MCP — is their
own agent ticket (`ownerEmail`), so it fires only under their own Claude
Routine. Spec: `REQUIREMENTS.md` → "Personal agent boards: group by,
staff-raised tickets".

## Agent console set-up over MCP (1 Dec 2026)

A staff member with no agent board yet is asked by their own Claude "Want me
to set up your agent console?" (`whoami`'s `agentConsoleSetup`, the
initialize instructions and, at most every 4 hours, a trailing block on a tool
result). `setup_my_agent_console` creates their personal board, adds them to
every project where they hold Staff Kanban tickets and sets Group by to Epic;
Claude then walks them through their own Routine
(`get_routine_setup_instructions` / `set_my_routine_binding`) and a live
check: they Send to Agent one real Kanban ticket and click Ready for Dev, and
`check_my_agent_console` confirms it fired under their Routine and rolls up on
the Kanban ticket. The nudge then stops. The script is the
`agent-console-onboarding` skill (`skill-sources/agent-console-onboarding.md`,
added to the library by the server). Code: `functions/agent-console.js`.
Spec: `REQUIREMENTS.md` → "Guided agent console set-up over MCP".

## Concept Incubator

A home for early-stage ideas ("spitballs") that need further shape before
they earn official project status — deliberately separate from the
Backlog/pipeline board so exploring a rough idea never clutters it, and
from a plain backlog item so an idea can carry its own README, requirements
and a persisted discussion thread rather than being squeezed into one
`desc` field. Reached from the hamburger menu's **Concept Incubator**
entry, directly under Agent Console.

- **Data model**: a top-level `concepts` Firestore collection, one doc per
  concept — `{name, readmeMd, requirementsMd, comments: [{author, text,
  at}, ...], status: "active"|"promoted", promotedProjectId, promotedAt,
  createdAt, updatedAt, createdByEmail}` — not scoped to any project, the
  same way `skills` isn't. `firestore.rules`' `match /concepts/{conceptId}`
  lets any signed-in member read; only an editor may create, update or
  delete, and `status` may only ever move `active` → `promoted`, never
  back — the rule refuses that write outright, and deleting a promoted
  concept is refused too, since it's the provenance record for where a
  real project's README/requirements came from.
- **Platform / Internal operations** (`public/js/entity-type.js`, `public/js/internal-map.js`): every concept and project has a required type, shown as a badge and filterable on the concept list and the board header. The system map has a toggle between the Platform map and a separate Internal operations map (Customer Success left, PH centre, Sales right, Feature Release along the top; one Sales process lane underneath runs from the TAM database to estate rollout, with the ACE stage above each step and each document, in its own colour, under the step that creates it). It also shows the Go live flow, internal projects, client upgrades (a concept), Aidan, Documentation, the Answer Engine, weekly content, the Conversion Funnel and the licences; nodes that are console sections open them, and the map scrolls inside its frame at a readable size. Existing items stay unset and show **Unassigned** on both. See `REQUIREMENTS.md` → "Platform and Internal operations".
- **System map hero**: the page opens with one live system map of PH core, every project and every concept (`public/js/system-map.js`; lines come from interface contracts, release filter, click-through; fits the page width with zoom/pan, internal items excluded, Advertiser and Federated PH Instance each linked to MCP Release). See `REQUIREMENTS.md` → "Concept Incubator hero".
- **System map: pinned, incremental layout** — node positions are saved in `systemMap/layout` and only new nodes are placed; every change is a revision with a minimal diff (History, rollback of positions, Re-arrange). See `REQUIREMENTS.md` → "Concept Incubator hero".
- **Critiques** (`conceptCritiques` collection, `public/js/concept-critiques.js`): a concept's detail page has a Critiques block, empty by default and kept apart from the README. Each critique is one reviewer's verdict (will work / won't work / conditional), strongest arguments for and against, assumptions challenged and recommended changes, attributed to a free-text **role** (CFO, store operations manager... — not a fixed list; roles already used are offered as suggestions, and a critique without one shows as "Unspecified"), with a fingerprint of the README/Requirements text it reviewed. Agents add them over MCP (`add_concept_critique`, `list_concept_critiques`, `synthesise_concept_critiques`); people can add one with **+ Add critique**. **Synthesise** shows the verdict tally, a by-role breakdown, points of agreement and disagreement, and the recommended adjustments; the **Show role** filter narrows both list and synthesis. A person accepts or rejects each recommended change on its critique: accepting appends it under a "Critique adjustments" heading in the concept's Requirements (previous text kept in `docRevisions`, `via: "board"`), rejecting leaves the concept unchanged; the critique becomes Addressed once every change is decided and at least one was accepted. Accept/reject is deliberately not an MCP tool.
- **Console UI**: the Concept Incubator page lists every concept as a card
  (name, type, Active/Promoted status, last updated) — **+ New concept** asks
  for a name and a required type (Platform or Internal operations).
  Clicking a card opens its own detail page, laid out like a project's
  Docs page: a README block and a Requirements block each save
  independently of the other (the "update requirements incrementally"
  the idea behind this was built for), and a Discussion block — a
  comment thread with the same dictation-mic composer every other comment
  box in this console has, retained across sessions so the conversation
  can be picked back up any time. A still-active concept also gets
  **Promote to project…** (one click: name only, repo folder auto-picked and linked, build/E2E/document tickets raised in the new project's Backlog — see `public/js/promote-plan.js`) and **Delete this concept**; a promoted one
  shows a "Promoted to project X" line instead and everything past the
  discussion thread becomes read-only, since the project's own Docs page
  is the source of truth from that point on.
- **Promoting a concept** (`promoteConceptToProject` in `public/js/app.js`)
  creates a brand-new `projects` doc seeded with the concept's `readmeMd`/
  `requirementsMd` verbatim — nothing is re-keyed — and asks for the same
  repo-folder link every new project needs (see "Adding a project" above)
  plus, optionally, the release it ships in and a program/product. The
  concept is then marked `promoted` and stays on this page as a read-only
  record; it is never deleted or hidden.
- **Not built yet**: no MCP tools for concepts (unlike Skills or
  documentation, an agent can't read or write one over MCP today — file a
  ticket if a workflow needs it), and no `docRevisions` change history the
  way Skills/Requirements/README writes get — a concept's own comment
  thread is its running record instead.

## Feed in requirements → suggested build batches

A project's **⋮ → Feed in requirements** modal bulk-creates several
Backlog items from one pasted block of text (one requirement per
blank-line-separated paragraph) and, before creating anything, previews
them clustered into **suggested build batches** — grouped by `category`
(the board's existing "shared area/files" proxy), each item tagged with a
rough small/medium/large effort estimate **and** a rough low/medium/high
priority estimate (cwehxSMZv8noJQv5kB22) — items within a batch sort
highest-priority-first, then smallest-effort-first. Purely informational:
**Create items** files them into that project's Backlog exactly like the
single-item New Item form would, nothing is auto-approved or auto-sent to
Ready for Dev — but unlike before, the preview's own effort/priority
estimate is now persisted onto the created cards (`addItem`'s `extra`
param) instead of being computed and then thrown away. Both signals can
also be corrected any time from the Edit item modal (`effort`/`priority`
selects, "Unset" reverting to the automatic guess) and show as badges on a
Backlog card when a real value is set. The clustering itself
(`clusterBacklogItems`/`estimateEffort`/`estimatePriority`/
`splitRequirementsText`) lives in `public/js/build-batches.js` — a pure,
Firebase-free module, unit-tested with plain `node`
(`test/build-batches.test.mjs`) rather than through the browser. See
`REQUIREMENTS.md` → "Feed in requirements → suggested build batches" for
the full behavior.

## What's deliberately not built yet

- ~~No auth.~~ ~~**The whole console is behind Google sign-in** with a
  hard-coded allowlist.~~ **It is behind a real, managed member list**
  (September 2026): `public/js/auth-gate.js` shows a sign-in wall — Google
  or email + password — and only imports `app.js` once the account resolves
  to a `consoleUsers` membership doc (from the ID token's `consoleRole`
  claim first, then the person's own row over REST, with the claim-repair
  function in the background — so a reload lands on the board's own shell,
  never the card, and sign-in never waits on a cold start; see
  `SECURITY-PERFORMANCE.md` §1 and `test/auth-gate.test.mjs`); `firestore.rules` (`isBoardReader` /
  `isEditor` / `isAdmin`) reads that same doc for every read and write of
  the board's collections, and `storage.rules` checks the `consoleEditor`
  custom claim kept in step with it. Admins add and remove people from
  **User Management → Users**, and the same row governs whether that
  person's AI agent may connect over MCP (see `MCP.md`). Only the two help-centre collections remain publicly
  readable (the public FAQ site needs them). Automation that used to call
  Firestore's REST API anonymously now authenticates: the GitHub Actions
  automation uses the deploy service account, and Routine-fired Claude
  sessions sign in as the `board-automation@backlog-tracker-e4ed2.firebaseapp.com`
  Auth user (password = the `BOARD_API_KEY` GitHub secret; the deploy
  workflow keeps the user in sync via `scripts/ensure-automation-user.js`,
  and Email/Password sign-in must be enabled once in the Firebase console)
  and call Firestore's REST API with the ID token — all on
  `*.googleapis.com`, which their sandbox can reach. The `boardApi` Cloud
  Function proxy (`X-Board-Key` header, also served at
  `https://backlog-tracker-e4ed2.web.app/boardApi/...`) remains as a
  fallback. Adding an editor is now a
  row in User Management → Users, not an edit to three files. The bootstrap
  that makes an empty member list non-fatal is the `owner: true` custom
  claim on the account owner's Auth user — no address is in the code (see
  "The account owner" below).
- **No drag-and-drop.** Multi-project and an archive page (per-project
  "Archived (N)" button → sortable/filterable table, with a Restore
  action) have both since been ported over from the Artifact board;
  drag-and-drop between columns hasn't — cards move via the existing
  arrow/approve/merge buttons only.

## Historical data migrated from the Artifact board

The "Products and Pricing Prototype" project and its 30 already-shipped
tickets — everything that used to live only in the Claude Artifact
"Prototype Pipeline" board (see the root `CLAUDE.md`) — have been
migrated into this app's own Firestore, so the real board's Archive isn't
starting empty. `scripts/migrate-artifact-data.js` does this: it reads
`scripts/artifact-export.json` (a one-time export of that artifact's
data) and seeds matching `projects`/`backlogItems` documents using the
same ids the artifact used, via Firestore's `create()` (insert-only —
skips any doc that already exists). The deploy workflow runs it on every
deploy, but past the first successful run it's a no-op: it can never
overwrite a later edit made from the live app (a restore, a rename, a
category change), since it only ever creates documents that are missing,
never updates ones that already exist. Safe to delete
`scripts/artifact-export.json` and this step once you're confident the
migration has landed and won't need re-running (e.g. against a fresh
Firebase project).

## Docs page: repo mirrors are read-only

A project document, interface, README or Requirements record with a
`sourcePath` is a copy that a docs sync rewrites from that repo file after
each merge to `main`, so the Docs page shows it read-only: a "Mirror of
<path>" chip, an "Open in GitHub" link in place of Edit, and no Save on a
synced README/Requirements box. Edit the repo file instead; an edit saved on
the page would be overwritten by the next sync. Documents are listed with
the project's `startHereDocId` first, the rest by name, and `superseded`
documents folded into "Superseded (N)". The logic is the pure module
`public/js/docs-view.js` (tests: `test/docs-view.test.mjs`).

## Navigation shell: Build / Publish / Admin (20 Oct 2026)

`public/js/nav-shell.js` (markup in `index.html`, styles at the end of
`styles.css`) replaced the hamburger-only drawer. Navigation and layout only:
every destination already existed.

- **Navigation groups (31 Oct 2026)**: **Build** (Agent Board, Staff Kanban,
  Concepts, Whiteboard), **Promote** (Brand Guidelines, 5 Nov 2026; see
  below), **Support** (Help Centre; labelled Publish before 4 Nov 2026) and **Settings**. Releases and Skills are no longer in the nav;
  they are reached from Settings. Sign out stays in the profile menu.
- **Settings** (`#settings/<page>`, `public/js/settings-section.js` for routes
  and row builders): a sub-menu of Projects, Releases, Skills & phase
  bindings, Automations and Integrations & MCP. Each page is an AG Grid table
  (`docs-grid.js`) with a count line and info tooltips instead of paragraphs.
  Releases and Skills have a Manage button that opens the existing page.
  Phase bindings are read from `settings/phaseSkillBindings`. The settings
  page stays reachable by every role; admin-only blocks keep `[data-admin-only]`.
- **Breakpoints**: 1024px and up, a persistent sidebar that works like Gmail's
  (17 Nov 2026): the menu button at its top left folds it to a 70px icon rail
  and back (state in `localStorage` `bt-nav-collapsed`), and resting the mouse
  on the rail for 150ms, or tabbing into it, opens it over the page at full
  width until the pointer leaves (`data-nav-peek`, `nav-shell.js`); the page
  does not move for that, and a touch on a rail icon just goes there. The
  topbar hamburger is not shown at this width. 641 to 1023px, the overlay drawer;
  640px and down, a bottom tab bar (Build, Promote, Support, Settings) that opens
  one section at a time; Profile is the top-right avatar at every width, opening
  its menu as a dropdown under it, and Search is not offered on a phone
  (LJrgkj70zFIXSG6PuwGg). The Board's columns stay stacked top to bottom on a
  phone (tap a column header to collapse it); a swipe-one-column-at-a-time
  strip was tried and reverted the same day (see below).
- **Promote › Brand Guidelines** (`#promote/brand-guidelines`,
  `public/js/promote-section.js`): the brand kit for every promotion and PR
  piece, migrated from the PH Brand concept (README and Requirements as of
  5 Nov 2026). The text is two repo files, `promote/brand-guidelines.md` and
  `promote/brand-requirements.md`, declared in `board-docs.json` and copied to
  `projectDocs` (mirror keys `brand-guidelines` and `brand-guidelines-2`, the
  guidelines file in two slices under the 20,000-character cap, and
  `brand-requirements`) after
  each merge to main; the page reads them and is read-only, so edit the files.
  Includes the founder tone of voice; industry content is not held here and
  links to personalisationhub.com/industries. Logos and templates are linked
  from its Brand assets and Reusable templates sections. Agents read the same
  documents with `list_project_documents` / `get_project_document` on this
  project. Gated by the `promote` permission section. More pages go in
  `PROMOTE_PAGES` beneath Brand Guidelines.
  **Promotion kit** (4 Dec 2026): `public/js/brand-kit.js` draws the page as
  sections under a sticky nav, opening with the five-step quick start and
  the touchpoint matrix; fenced `copy`, `dodont`, `checklist`, `asset` and
  `templates retail-media` blocks in the file become copy buttons, do / don't
  examples, tick boxes, reference asset cards and the retail media slide
  templates (deck, hero 16:9 / 9:16, LinkedIn 4:5, light and dark). The
  `ph-brand` skill's repo copy is `skill-sources/ph-brand.md`.
  **Partners** (19 Nov 2026): one co-branding page per partner under Brand
  Guidelines (`#promote/brand-guidelines/partners/<slug>`), each a file in
  `promote/partners/` declared in `board-docs.json` as mirror
  `brand-partner-<slug>`; the page lists whatever partner mirrors exist, so
  a new partner needs no code change. First page: miPharmacy. The official
  PH logo files for its lockups are in `public/img/brand/`.
  **Markets** (19 Nov 2026): one page per market under Brand Guidelines
  (`#promote/brand-guidelines/markets/<slug>`): communication style, cultural
  sensitivities, local conventions, business etiquette and regulatory notes.
  Each is a file in `promote/markets/` declared in `board-docs.json` as mirror
  `brand-market-<slug>`, listed by whatever mirrors exist, so a new market
  needs no code change. First pages: Thailand, Singapore, United States.
  Aidan's collateral picks one by the company's country
  (`functions/market-core.js`) and files a ticket for a missing market.
- **Promote › Leads** (`#promote/leads`, 5 Nov 2026; `public/js/leads-page.js`,
  rules in `leads-core.js`, copied to `functions/leads-core.js` by
  `node test/leads-core-copy.mjs --write`): one card per company on a Kanban,
  lanes Lead → Hot Lead → Demo → Post-demo → Closed Won / Lost. Firestore
  `leads/{id}` holds `company {name, website, industry, countries[],
  storeCount}`, `contacts[] {id, name, jobTitle, buyingRole, email,
  linkedin, enrichment?}`, `stage`, `source`, `assignee`, `customerAccount
  {id, name}`, `enrichment`, `rank`. Cards drag between lanes or use their "Move to"
  select (the way on a tablet), and drag up or down their own lane to set
  priority (`rank`, top = deal with next; the summary's Move to top / up / down
  and Alt+Arrow do the same — REQUIREMENTS.md → "Priority within a lane"). **Enrichment** (`functions/lead-enrich.js`, 10 Nov
  2026) is agent-led and uses no paid data provider: Claude with web search and web
  fetch (the `ANTHROPIC_API_KEY` secret Staff Kanban already uses) researches the
  company by name (website optional, no email needed) for industry, countries, HQ,
  store count, size, tech stack and vendors, LinkedIn page, summary, logo, recent
  news and recent financials (with links and dates), and the company's home page is
  read for its icon. It runs by itself when a lead or a Prospects (TAM) record is
  created (`enrichLeadOnWrite` / `enrichProspectOnWrite`), and on the
  **Enrich / Refresh info** button on the lead and on the TAM record, which queues a
  run at `/leadEnrich/v1/enrich` (`enrichment.request`); the findings arrive
  through the page's snapshot. Results go to the record and the record it is
  linked to (and the TAM company profile); it only adds or updates, never blanks,
  and never overwrites a field a person typed. Since 11 Nov 2026 the run also
  researches retail media, personalisation, in-store screens, loyalty, primary cloud,
  key people and fit; a failed run says why on the record; and a key made for the
  whole Anthropic organisation needs the **`ANTHROPIC_WORKSPACE_ID`** repo secret
  (every run failed without it). Since 12 Nov 2026 a cheap check runs first: obvious
  spam is stopped by free rules, then a small call confirms a real company with
  physical customer-facing sites; a record that fails is not researched and the
  button reads **Research anyway**. A lead and its TAM record are kept in step
  whenever they are linked (contacts, research and the TAM-only fields, both ways). A missing website is worked out (the contact's
  email domain, then the check, then the research) and shown with how sure the run
  is; a real company the check holds back still gets the free basics (website, logos,
  sector, a one-line description). Each run also keeps the company's full logo for
  light and for dark backgrounds (`enrichment.logos`) and its square icon, but only
  files that meet the **Company logo standard** (`functions/logo-standard.js`;
  REQUIREMENTS.md → "Company logo standard"), copied into the console's storage, with
  each slot's source, date or reason it was turned down (`enrichment.logoCheck`) and the
  company's status, complete / partial / missing (`enrichment.logoStatus`). The lead and
  the TAM record show it under "Logos for the website walkthrough" with **Find logos
  again** (`POST /leadEnrich/v1/logos`, a logo-only pass) and **Upload logo** (`POST
  /leadEnrich/v1/logo-upload`, the same check); `list_leads` / `list_prospects` filter by
  `logoStatus`. `scripts/logo-backfill.js` (dry by default, `--apply`) re-checks every
  existing logo and searches again for hot leads and high-priority records (it queues
  `logoBackfills/{runId}`, worked by `logoBackfillOnWrite`). `POST /leadIngest/v1/brand`
  (the website's key) returns a listed company's passing logos for a branded
  walkthrough demo. It finds the company by the work email's domain (the
  record's website or any of its **email domains**), else by name: exactly, by one of
  its **alternative names**, or without legal suffixes and a trailing country ("Coles
  Supermarkets Pty Ltd", "7-Eleven"); a name that fits two companies the visitor's
  country can't separate finds nothing (`matchBrand` in `public/js/prospects-core.js`,
  4 Dec 2026). Both lists are edited with the company's name (Prospects drawer → Edit,
  the lead form), over MCP (`upsert_prospects`, `create_lead`, `update_lead`) and
  suggested by the research run; inbound leads match on email domains but never on
  the looser names. A company can be given a **walkthrough brand**
  (`walkthroughBrand` on the lead and its TAM record, `functions/walkthrough-brand.js`;
  REQUIREMENTS.md → "Walkthrough brand logo"): the consumer brand whose logos the
  walkthrough shows instead of its own (Yum! Brands -> KFC, CP Group -> 7-Eleven), its
  name kept. Its logos meet the same standard: **Find logos**, **Upload logo**, or
  **Use <record>'s logos** to copy a complete set from the brand's own record, under
  "Walkthrough brand logo" below the company's logos (`POST /leadEnrich/v1/brand`), or
  `walkthroughBrand` on `update_lead` / `upsert_prospects`. The two requested brands are
  set by `scripts/walkthrough-brands.js` at release, with "KFC" / kfc.com and "CP All" /
  cpall.co.th added as the groups' alternative names and email domains (dry by default, `--apply`; it
  queues `walkthroughBrandRuns/{runId}`, worked by `walkthroughBrandRunOnWrite`).
  `.github/workflows/lead-enrich-probe.yml`
  (`scripts/lead-enrich-probe.js`) runs the real agent for one company on a runner
  to check it. The page side is
  `public/js/enrichment-view.js`. **Convert and link
  account** moves the lead to Closed Won and records the customer account.
  Agents manage the whole pipeline over MCP (`functions/leads.js`): `list_leads`,
  `get_lead`, `create_lead(s)`, `update_lead`, `update_lead_stage`, contact and
  note tools, customer-account and prospect links, `archive_lead` / `restore_lead`,
  and admin-only `delete_lead`. Each change adds a line to the lead's `history`
  (shown in the lead drawer under "Notes and history") with the member's email.
  LinkedIn has no public lookup API: the company's LinkedIn page is taken from
  its website, and contacts' LinkedIn addresses are stored as typed.
  **Website leads** arrive at `/leadIngest/v1/submit` (`functions/lead-ingest.js`, key
  `LEAD_INGEST_KEY`); a `test` flag stores a test lead (badged, deletable by hand from
  its summary; the Leads/Test buttons were removed 6 Nov 2026). See REQUIREMENTS.md → Promote section: Leads.
  **Network operator inquiries (13 Nov 2026)**: a submission with `lead_type` (or
  `leadType`) "operator" or "Network operator inquiry" (the Run Your Own RMN page's
  product tour gate) is an individual, not a company: shown as "Network operator
  inquiry", stored as `leadType: "operator"`, the person as the one contact,
  `operator {region, background, audience}`, its own stages (Applied, Screening, Intro call,
  Approved, Not a fit), and no TAM matching, AWS routing or enrichment. No other key
  is accepted for this type. The board's **Companies / Network operators** switch
  shows one pipeline at a time; `list_leads` filters by `leadType`.
  **"I am" (14 Nov 2026)**: the gate also asks who is inquiring. The website
  sends it as `audience` (its label); it is stored as `operator.audience`
  (`individual`, `team`, `retailer`, or "" when not given), shown first on the
  card's line, as "I am" in the summary and as a select on the form, and
  `list_leads` filters by `audience`. Backgrounds gained `creative-agency` and
  `retail-owner`.
  **Industry and message (15 Nov 2026)**: the page's Request further information
  form sends `network_industry`, `message` and `form: "request"`; they are stored
  as `operator.networkIndustry` (≤120), `operator.message` (≤1,000, longer is cut)
  and `operator.form` (`request` or `tour`). A repeat submission replaces the
  industry and adds a new message to the history as a dated note. The card line
  shows the industry after the region, the summary adds "Industry they want to
  run" and "Message", the form has an "Industry they want to run" field, and
  `list_leads` filters by `networkIndustry`. See
  REQUIREMENTS.md → "Leads: Network operator inquiries".
- **Leads, Apple-style (10 Nov 2026, ticket iAY4X9RF5K16vLEGYswi):** the board,
  the lead form and the lead detail view follow the console's Apple-style rules
  (`REQUIREMENTS.md` → "Leads: Apple-style board, form and detail view"). The
  lanes wrap into rows (6 / 3 / 2 / 1 across by width, a container query) instead
  of scrolling sideways; tiles and lanes are neutral, with the industry colour
  only on a small dot; **New lead** is the page's one primary action (top right,
  bottom on a phone). The detail view opens with the logo header, then Contacts
  (with the inbound count), AWS team, Company research, Recent news and Recent
  financials, then Lead, Company and the rest, each an inset grouped card. The
  form is grouped rows. Both are built from the shared components in
  `public/js/ap-components.js` (styles in `css/apple.css`, "Inset grouped cards
  and rows"); `researchGroupsHTML` in `enrichment-view.js` draws the research.
  Test: `test/ui/leads-apple.test.mjs` (390/820/1180/1440 px, light and dark).
- **Inbound leads matched to Prospects (TAM) (10 Nov 2026):** a website or New lead
  submission is matched to a TAM record by company name and business email domain in
  its country (`planInbound` in `prospects-core.js`); no match makes a new record
  (which the enrichment trigger then enriches). One lead per record (`prospect-<recordId>`): the next person
  from that company and country becomes a contact on it and raises `inboundCount`
  ("2 inbound" on the card). AWS people go to the AWS record and the **AWS tile**
  above the lanes, where an editor attaches them to a customer company's AWS team.
  See REQUIREMENTS.md → "Leads: inbound leads matched to Prospects (TAM)".
- **Prospects (TAM) filters (7 Nov 2026):** every primary column filter is a searchable multi-select with the full option list (all countries; the nine website industries + Unassigned, via `normaliseIndustry` in `prospects-core.js`); the grid is sticky under the console header and defaults to 50 rows. See REQUIREMENTS.md → "Prospects (TAM): filters, industry taxonomy and pinned header".
- **Promote › Prospects (TAM)** (`#promote/prospects`, 5 Nov 2026; `public/js/prospects-page.js`,
  rules in `prospects-core.js` copied to `functions/prospects-core.js` by
  `node test/prospects-core-copy.mjs --write`, starter data in
  `prospects-seed.js`): the global target-company database as an AG Grid below
  Leads, built like User Management › Users (one header row whose headings are the
  filters, with a × to clear each text and number filter and no separate search box, checkbox column with a
  bulk bar, pinned "⋯" row menu, pagination), with a Columns chooser, saved
  filters (grid filter model + sort, per browser), CSV export, **Export for
  LinkedIn** (Campaign Manager Matched Audiences company list), a right-hand
  detail drawer per company, and **Convert to lead** (row menu only) that writes
  one linked Leads card (`prospect-<id>`). One record per company per country
  (ALDI · Australia, ALDI · Netherlands); priority, store presence, ownership,
  insights, decision makers, LinkedIn page and contacts are fields on it.
  Firestore `prospects/{id}`; own permission section `prospects` in
  User Management › Roles. Agents use `list_prospects` and `upsert_prospects`
  (`functions/prospects.js`). A company name opens a detail view (profile, org chart with buying roles and lead overlay, AWS account team, document library; `prospect-detail.js` / `prospect-detail-core.js`); that detail is stored once per company in `prospectCompanies/{companyKey}` and shared by every country record, and a lead card shows a compact org chart and AWS team. `awsAccountId` (12 digits, optional) is on the prospect, the lead and each contact or person. See REQUIREMENTS.md → Promote section: Prospects (TAM).
- **Prospects (TAM) › AWS Partner Account Mapping (24 Nov 2026)**: the Prospects page's **AWS Account Mapping** panel exports the upload file for Partner Central's Account Mapping (Record ID, company, website, domain, country, AWS account ID) and imports AWS's results CSV onto the matching records (`awsMapping`: match, propensity, signals, Greenfield and Partner-led Sales Motion eligibility, last-synced date). Grid columns AWS propensity / Greenfield / Awareness rank (the stage-1 awareness targeting order) are in the Columns chooser, and the panel's Rank by propensity and Greenfield eligible buttons show them. The company profile shows an AWS Account Mapping card, and a high-potential shared account can **Request joint planning with AWS**, which only drafts the request for a person to submit. `functions/account-mapping.js` checks daily, from the hourly `aceToGa4` call, which records are due a re-sync (30 days) and writes `consoleConfig/accountMapping`. Account Mapping is not in the Partner Central API or agents MCP server, so the route is CSV; rules in `prospects-core.js`. See REQUIREMENTS.md → "Prospects (TAM): AWS Partner Account Mapping".
- **Prospects (TAM) › Contacts tab (17 Nov 2026)** (`#promote/prospects?tab=contacts`; `public/js/prospect-contacts.js`, rules in `prospect-contacts-core.js`): the page has two tabs, Companies (the grid above) and Contacts, every person at the TAM companies in Firestore `prospectContacts/{id}` (name, role, company link or Unmatched, LinkedIn profile, email, notes, date added; search, sort, company and Unmatched filters). The TAM spreadsheet's contacts (the `contacts[]` on the company records) are copied in by themselves, once each, when an editor opens the page; Add contact and Add from URL add more; a company's detail view has a Contacts tab. **`chrome-extension/`** is a Chrome extension (loaded unpacked by the account owner): one click on a LinkedIn profile adds or updates that person through the signed-in console tab (`window.__phAddProspectContact`), deduplicated on the profile URL. See REQUIREMENTS.md → "Prospects (TAM): Contacts tab and the LinkedIn extension" and `chrome-extension/README.md`.
- **Command-K** (Ctrl/Cmd+K or the sidebar's Search row; not offered on a phone) jumps to
  any ticket, concept, project or release. Archived tickets are included once
  the archive has been loaded.
- Tests: `npm run test:ui` now runs at 1440, 1180, 820 and 390px and includes
  nav reachability, no sideways scroll and Command-K.
- **Versioned asset URLs** (17 Nov 2026): the deployed copy stamps `?v=<build
  id>` on every script, stylesheet and relative import
  (`scripts/build-console.js`), so a page always runs its own scripts.
  `test/ui/minified.test.mjs` checks it.
- **Stale page after a release** (6 Nov 2026): the real cause of the dead
  iPad menu. `/` now has a no-cache header in `firebase.json`, and a failed
  start reloads once by itself (`auth-gate.js`). `test/ui/stale-page.test.mjs`
  checks both; see REQUIREMENTS.md → "Stale page after a release".
- **A newer page with older scripts** (14 Nov 2026): the Support Inbox menu
  item showed on the iPad and did nothing. `auth-gate.js` now checks that
  every sidebar item was wired while the scripts started; if not it reloads
  once, then says which item can't open and offers Reload.
  `console-webkit.yml` runs the menu and the Support Inbox in a real WebKit
  engine as an iPad, against the sources, the minified build and the live
  site's files.
- **iPad taps** (3 Nov, widened 5 Nov 2026): every button, link, tab and menu
  item in the console acts on finger-lift through one console-wide handler,
  `installTouchTaps()` in `public/js/touch-click.js`. It survives iPad
  WebKit's dropped clicks, `pointercancel` and late re-targeted clicks.
  `test/touch-guard.test.mjs` and `test/ui/nav-touch.test.mjs` enforce it;
  read REQUIREMENTS.md → "iPad taps" before touching either.
  Pixel snapshot baselines are not part of the suite yet.

### Mobile repair (20 Oct 2026)

The same day's presentation layer (`css/apple.css`) and navigation shell broke
the board on a phone. Measured before/after at 390px (the build before
`85f6e01` against the current one, in Chromium with touch emulation):

- **Header CTAs one letter wide.** A blanket `.app * { min-width: 0 }` plus
  `overflow-wrap: anywhere` on buttons let "+ New backlog item" shrink to one
  letter per line beside Ready for Dev, and pushed "Approved for Deployment —
  N selected" off its button. Both removed; buttons wrap with `break-word`.
- **No pinned project bar.** With the header that tall, it never scrolled
  away, so the fixed `.mobile-action-bar` (Ready for Dev / Approved for
  Deployment / Deploy to Main, icon + count) never appeared. It does again.
- **Columns behind a swipe.** The one-column strip hid Ready for Testing and
  Approved for Deployment sideways, so a ticked card and its approve CTA were
  never on screen together. Columns are stacked again, as before.
- **State lines hidden in (i) tooltips.** `ui-polish.js` turned "Waiting for
  Deploy to Main", "Deploying — locked", "Sent to Claude — locked", the
  train-locked notice and "Rebuilding test link…" into a bare (i). It now
  converts explanatory copy only (`.field-hint`, `.faq-tree-hint`,
  `.faq-cat-heading-desc`).
- **Light by default.** The dark palette followed the OS appearance setting.
  It is now opt-in only (`<html data-theme="dark">`, nothing sets it yet); a
  phone in dark mode gets the light console.
- "+ New project" is back in the page header instead of a full-width sticky
  slab, and the phone topbar runs edge to edge.
- After main's desktop fixes (four columns beside the sidebar, one-row project
  title) merged in: on a phone the header CTAs start at the left edge again
  (desktop right-aligns them), "Approved for Deployment — N selected" grows to
  the full row before wrapping, and a column label that can't fit beside
  Groom Backlog / Review Batch on a 360–375px phone wraps to two lines instead
  of being cut off.

`test/ui/console-click.test.mjs` now ticks a Ready for Testing card far down
a phone-width board and approves it from the pinned bar, and checks the header
CTAs keep their labels on one line; `test/ui/mobile-theme.test.mjs` checks the
page stays light with the OS in dark mode. Both fail on the broken build.
For screenshots with real icons, `test/ui/harness.mjs` serves a saved copy of
the Material Symbols stylesheet and font from `$HARNESS_FONTS_DIR` (`ms.css` +
`ms.woff2`) when that is set; tests never set it.

## One build per ticket, and nothing left waiting silently (20 Oct 2026)

On 20 Oct 2026 every ticket on both trains (Backlog Tracker & FAQs, Display
Types) was built twice, the two sessions' competing fixes broke each other's
tests, a send-back could not be reverted, and both projects' Ready for Testing
hand-offs sat "still building" with nothing building. Five fixes:

- **No second session for a ticket already being built.** The "Ready for Dev —
  N new" button sent no ticket ids, so the server built the whole column again,
  including tickets the running click was still building. The button now sends
  the new ids only (`requestNotify`, `ticketsStillBuilding` in `app.js`), and
  `notifyOnProjectReadyForReview` skips any ticket in flight — a session
  started for it under 25 minutes ago that has not reported
  (`inFlightItemIds` in `functions/notify-routine.js`) — keeping it, and its
  session link, on the new record.
- **A reported session is not "still building".** `batchStillBuilding` (the
  hand-off hold) now treats a card whose session reported after the click as
  settled, the same rule that closes the record (`cardSettled`).
- **A build that stops without a patch or a flag is picked up.** Sessions are
  told to set `blocked` when they ask a question; one asked in a comment
  instead, so no Answer button appeared and the reply "A" (a plain comment)
  started nothing. `sweepUnbuiltReports` (`run-backlog-automation.js`,
  rules in `unbuiltReportAction`) acts 3 minutes after such a report, within
  24 hours of it: a person's comment since the report is taken as the answer
  and the ticket is rebuilt; otherwise the card is flagged waiting-on-input
  with the session's own question, so the Answer button shows. Clearing a flag
  by hand (× or `clear_blocked`) and answering stamp `blockedClearedAt`, so
  the sweep never raises it again.
- **"Fix the branch by hand" now works.** When a send-back's revert conflicts,
  the card tells a person to revert it by hand; the next run used to try the
  same `git revert` again and conflict for ever. A commit already reverted on
  the branch ("This reverts commit <sha>") now counts as reverted
  (`revertCommitFor`).

- **A merge that breaks the code is a conflict, not a commit.** Two tickets
  each appended a scenario before the same `];` in `console-click.test.mjs`;
  `git merge-file` merged them "cleanly" without a `},`, every train test
  failed, and the second ticket was sent back for a merge it never wrote.
  `rebasePatchFilesOnto` now parses a merged `.js`/`.mjs`/`.cjs`/`.json` file
  (`parsesAs`), and when both sides parse but the merge doesn't
  (`mergeBrokeSyntax`) it is reported as a conflict, so the ticket is rebuilt
  on the current file.

Tests: `notify-fanout.test.js` (a second click skips the in-flight ticket),
`notify-routine.test.js` (`inFlightItemIds`, `unbuiltReportAction`),
`ready-for-testing-trigger.test.js` (the hold), `train-revert-by-hand.test.js`
(a real git repo), `parallel-builds.test.js` (`parsesAs`, `mergeBrokeSyntax`)
and the console-click scenario "Ready for Dev — N new".

## Own name

The profile menu has First name / Last name inputs (`#profile-name-form`, handled in `app.js` by `renderProfileName()` and the form's submit handler, which reuses `saveMemberPhotoFields()`). It writes `firstName`, `lastName` and `displayName` on the member's own `consoleUsers` row (self-update rule in `firestore.rules`), and the Settings → Users Name column shows it. See REQUIREMENTS.md → "Own name (first and last)".

## Profile photos

`public/js/avatar.js` holds the single `avatarHTML(email, size)` helper (initial-circle fallback, photo when `consoleUsers/{email}.photoUrl` is set) and the client-side crop/scale. Upload lives in the profile menu (`#profile-photo-*` in `index.html`, `setMemberPhoto()` in `app.js`); admins set photos from the Team page. An owner with no `consoleUsers` row gets one created (admin, agent access left on) by `saveMemberPhotoFields()` on first upload. Rules: `storage.rules` `avatars/{email}.jpg`, `firestore.rules` `consoleUsers` self-update. Tests: `test/avatar-rules.test.mjs`, `test/ui/avatars.test.mjs`, and emulator cases in `test/firestore-rules.test.js`. See REQUIREMENTS.md → "Profile photos (avatars)".

## Staff Kanban (21 Oct 2026)

The team's own task board, a Jira replacement, at `#staff-kanban` (sidebar →
Build → Staff Kanban), separate from the Agent Board. **Ticket view (19 Nov
2026):** an existing ticket opens for reading and commenting, not as a form: its
details are text with an edit icon each, and under them are the **Comments** and
**History** tabs (History is the `activity` log read back by `ticketHistory` in
`kanban-core.js`: who, when, every move and hand-off, time open, time per column).
A dictated comment's names become @mentions through `POST /mcp/kanban/voice-mentions`
(`functions/kanban.js` `handleVoiceMentions`), the one place the server-only staff
pronunciation list is matched for the page; a comment belongs to the person
whichever of their addresses wrote it (`kanbanAuthorIsCaller` in `firestore.rules`).
**Reactions on a ticket or a comment (29 Dec 2026; tickets and five kinds 1 Jan 2027):** a
`kanbanTasks` ticket or a comment may carry `reactions: { like: [address], rocket: [address], lightning, speech,
lightbulb }`, each person at most once per kind, under their canonical address (`canonicalEmail`). An editor or admin adds or removes
only their own (`kanbanReactionsOk` in `firestore.rules`), in a write that changes nothing else,
with `updateDoc` and `arrayUnion` / `arrayRemove` of one address; a whole list written from an
old copy is refused, so two people reacting at once are both kept.
`kanban-staff-board/REQUIREMENTS.md` → KB-VIEW-1, KB-VIEW-2, KB-HIST-1, KB-MOD-3b, KB-VOICE-1. Spec, test plan and the
signed-off prototype are in `kanban-staff-board/` (project "Staff Kanban" on
the board). Every ticket has its own address, `#staff-kanban/ticket/PH-<n>`:
a card opens it in place over the board with that address in the address bar
(Cmd/Ctrl-click for a new tab), and both the ticket's header (Share link) and
each card (Copy link) copy it (`kanban-staff-board/REQUIREMENTS.md` → KB-LINK-1
to KB-LINK-4).
The code is here:

| File | What it does |
|---|---|
| `public/js/kanban/kanban-page.js` | The page: board, filters, swimlanes, drag and drop, task modal, voice capture, release report, settings. Loaded by `app.js` (`loadStaffKanban`) the first time the page opens, so the Agent Board's load is unchanged |
| `public/js/kanban/kanban-store.js` | Firestore and Storage: listeners on `kanbanCards` (open, the 300 most recently closed, the picked release; `kanbanTasks` until the cards are backfilled), the full ticket read when a modal opens, writes (each also writes the card in the same batch), the PH-n counter transaction, comments, activity (one line per changed field, `editActivity` in `kanban-core.js`), the Watch toggle, uploads, inline screenshots moved to Storage; links are written on both tickets in the same batch (`/mcp/kanban/backfill-links` makes older one-sided links two-sided and stamps `kanbanSettings/main.linksTwoSidedAt`) on save |
| `public/js/kanban/kanban-bell.js` | The Notifications bell in the console topbar on every page: one `limit(30)` listener ordered by `at` plus a `count()` of unread, grouped by ticket, Mark all as read (clears the badge at once, re-counts, shows an error if the write fails), click to open the ticket, and hover or keyboard focus on a "mentioned you in a comment" notification to read that comment without opening it (the ticket's comments are read once on the first hover; `taggedComment` picks the one) (loaded by `app.js` at sign-in) |
| `public/js/kanban/kanban-core.js` | The rules shared by the page, the MCP tools and the tests: statuses, the testing hand-off, durations, search tokens and ranking, the release report, the local agent fill, and `PERSON_ALIASES` (a second sign-in address that is the same person, e.g. `owner.alias@example.com` → `owner@example.com`; empty in code, filled at run time from `consoleConfig/identity` via `setPersonAliases()`) |
| `public/js/kanban/kanban-editor.js` | The rich-text editor (the FAQ editor's toolbar, plus @mentions, screenshots, screen recording) |
| `public/css/kanban.css` | Its styles; anything that would reach the rest of the console is scoped to `html[data-page="staff-kanban"]` |
| `functions/kanban.js` | `syncMemberDirectory` (names and photos for every member), `/mcp/kanban/agent-fill` (Claude writes the ticket from a voice note), `/mcp/kanban/directory-sync`, `/mcp/kanban/backfill` (fills `kanbanCards` from `kanbanTasks`, moves inline screenshots to Storage; idempotent, called by the board when the cards are behind), and the thirteen `kanban_*` MCP tools (including `kanban_list_notifications` and `kanban_mark_notifications_read`) |
| `functions/kanban-context.js` | A Staff Kanban ticket's agent context (`kanban-staff-board/REQUIREMENTS.md` → KB-CTX), on the shared `ticket-context.js`, which takes a PH key as well as a ticket id: agents' comments cut to 2 lines, the final summary on Completed / Withdrawn (`kanbanContextTask`), a replaced current state kept (`kanbanContextState`), a long comment the automation account wrote directly (`kanbanContextComment`), agent tickets seeded from the staff ticket and their final summaries returned, and `kanban_active_context` |
| `functions/kanban-deps.js` | Cross-board dependencies (`kanban-staff-board/REQUIREMENTS.md` → KB-TASK-5b): the `kanbanDepsTask` (kanbanTasks) and `kanbanDepsAgent` (backlogItems) triggers mirror a blocks / is blocked by link between a Staff Kanban ticket and an Agent Board ticket onto the other ticket (`kanbanBlocks`, `dependsOnItemIds`, `links`), and rebuild `kanbanLocks/{PH-n}` (what it waits on and blocks, with each one's board, title and column, and whether it is locked) as either side moves; when the last blocker is delivered the lock lifts and the assignee is notified (`kind: "unlocked"`). `lockFor` is what `kanban_move_task` checks |
| `functions/kanban-agent.js` | Send to Agent (`kanban-staff-board/REQUIREMENTS.md` → KB-AGENT-1): `/mcp/kanban/send-to-agent` (`propose`: Claude's split of a ticket into agent tickets, or the ticket itself without a key; `confirm`: files them in an Agent Board project's Backlog with `ownerEmail` and `kanbanKey`, and lists them on the ticket), assignee only; and the `kanbanAgentRollup` trigger on `backlogItems`, which recounts a ticket's built agent tickets and moves it to Ready for Testing through `kanban_move_task` when all are built. Send to my agents (1 Dec 2026): the agent tickets also get `boardOwnerEmail`, `epicKey`, the parent's description and attachments (`kanbanAttachments`) and the classifier's model; `agentTools` is the MCP tool `kanban_send_to_my_agents` (dry run by default) |
| `functions/kanban-perf.js` | Team performance (`kanban-staff-board/REQUIREMENTS.md` → KB-PERF-1): the `kanbanPerfTask` and `kanbanPerfComment` triggers write one `kanbanPerfEvents` document per pass, send-back and reaction, each under an id made from what it is, for the monthly counts at `#staff-kanban/performance` |
| `functions/kanban-notify.js` | The notification fan-out: triggers on `kanbanTasks` and its comments write one `kanbanNotifications` doc per recipient (assigned, testing, returned, commented, mention, closed; never to the actor), and a daily job deletes ones read more than 30 days ago |
| `scripts/set-owner-claim.js` | Run on every deploy, before any rules deploy: fails the deploy if nobody can administer the console (no owner claim and no enabled admin row), and says in its log when no account carries the owner claim, which the Answer Engine's review ticket and the owner's Approve depend on. Only if the `CONSOLE_OWNER_EMAIL` / `CONSOLE_OWNER_ALIASES` secrets are set does it apply the `owner: true` claim (+ `aliasOf`), an owner row and `consoleConfig/identity.personAliases`. Never prints an address. See "The account owner" |
| `scripts/apply-person-aliases.js` | Run on every deploy: removes an alias's `consoleUsers` / `memberDirectory` rows and moves tickets, comments, mentions and Kanban settings that name it onto its owner (idempotent; `--dry` reports only) |
| `functions/kanban-core.js` | Generated CommonJS copy of `kanban-core.js`: `node test/kanban-core-copy.mjs --write` after changing the source (`kanban-mcp.test.js` fails until you do) |

Rules: `firestore.rules` → "Staff Kanban" (members write, viewers read, admins
alone change settings and sprints, keys never reused, activity append-only,
notifications written only by the server and private to their recipient) and `storage.rules` → `kanban/`.

The voice fill uses Claude once the **`ANTHROPIC_API_KEY`** repo secret is set
(the deploy workflow syncs it into Secret Manager, as "unset" until then). Until
then, or when Claude doesn't answer, the page fills the ticket with its local
stand-in, as the prototype did. A key created for the whole Anthropic organisation
(not inside a workspace) also needs the **`ANTHROPIC_WORKSPACE_ID`** repo secret.

Tests: `test/ui/staff-kanban.test.mjs` (the 25 signed-off cases plus 4 console
ones, in Chromium), `test/kanban-mcp.test.js` (server and MCP tools),
`test/kanban-rules.test.js` (rules, in the emulator), all part of `npm test`.

### Self-healing Staff Kanban E2E loop (21 Oct 2026)

The Staff Kanban suites — `kanban-staff-board/test/e2e.test.mjs` (the
`kanban-staff-board-tests.yml` workflow) and `test/ui/staff-kanban.test.mjs`,
`test/kanban-mcp.test.js`, `test/kanban-rules.test.js` (inside the console tests,
`firestore-rules-test.yml`) — run on the deployment train of any project that
changes the code they test: when a build lands in Ready for Testing, on each
later push to the train (Deploy to Feature), and again as the gate before
Deploy to Main. Both workflows are in `TRAIN_TEST_WORKFLOWS`
(`kanban: "console" | "all"`), so the existing dispatch, per-card result and
merge gate cover them. **Each suite has one owner (14 Nov 2026):** the console
tests run for a `backlog-tracker/` or `kanban-staff-board/` change (the console
suite imports the shared cases in `kanban-staff-board/test/lib`); the prototype
suite runs only for a `kanban-staff-board/` change. Before that a
`backlog-tracker/` change started both, and the test plan ran twice per train.
A UI case that fails is retried once inside the run and a pass on the retry is
counted on the board, not failed: `REQUIREMENTS.md` → "Flaky tests: retry once,
record, ticket at three".

When a run is red (after the one automatic re-run), `processKanbanE2eHeal`
(`scripts/run-backlog-automation.js`, decisions in `scripts/kanban-e2e-heal.js`)
reads the failed log and, per failing case and viewport:

1. raises a bug ticket labelled **E2E auto-fix** (`e2eAutoFix`: case, viewport,
   failure, the run, the ticket that broke it), already approved for development
   and queued for build — nobody ticks it or clicks Ready for Dev;
2. the build lands on **the same train branch**, so the suite re-runs on it;
3. once the suite is green on a head that contains the fix, the fix card is
   approved by the run, not a tester; then the loop ends and the original
   tickets and every fix go to main in one merge;
4. a case still red after **3** fixes is flagged for Rob on the fix card and on
   the ticket that broke it (`flaggedForRob`, with the attempt history); the
   rest of the train keeps moving.

A fix ticket never holds a card or a workflow; only Deploy to Main waits for
green, as before. `ejectRedCulprits` stands down for a red the heal owns
(`projects/{id}.kanbanE2e.owned`) — the break is fixed forward, not by sending
its ticket back. The project header shows **Kanban E2E running / healing n bugs
/ green / flagged** (`projects/{id}.kanbanE2e`, hover for the per-suite detail).
Fix tickets are raised on the **train's own project** (the pipeline builds a
ticket onto its project's train), which is the Staff Kanban project when its
own train breaks. Tests: `test/kanban-e2e-heal.test.js` (in `test:train-lock`).

## Project freeze ("Finalised")

An admin can freeze a project from its ⋮ menu (**Finalise project…**) or with the
`finalise_project` MCP tool. A finalised project takes no new backlog items and no
builds (board and MCP both refuse), shows a Finalised badge, and records the frozen
version, who and when on `projects/{id}.finalised`. **Unfreeze project…** /
`unfreeze_project` needs a reason. Not the same as the train lock, and the Staff
Kanban is unaffected. See `REQUIREMENTS.md` → "Project freeze".

## Docs page: tabs, reading view and AG Grid lists (31 Oct 2026)

A project's Docs page (**⋮ → Project Settings**) is split into PH-style tabs:
**General** (type, program, release, description, repo folder, routine
instructions, FAQ automation, demote), **Ownership** (the paths the project owns
and shares, read-only from `.github/CODEOWNERS`), **README**, **Requirements**,
**Documents**, **Interfaces** and **Revisions**. README and Requirements open
in a reading view rendered from Markdown (`public/js/docs-markdown.js` — HTML
is escaped first, so document text can never become markup); **Edit** reveals
the same textarea and Save as before, and a repo mirror stays read-only.
Documents, Interfaces and Revisions are searchable, sortable AG Grid
(`ag-theme-alpine`, loaded from jsDelivr by `public/js/docs-grid.js`) lists;
if the grid cannot load, the same data shows as a plain sortable table.
Revisions reads `docRevisions` for the project over REST with a field mask
(no document text is downloaded) and is read-only. Nothing about what MCP
agents can read or write changed. UI tests serve AG Grid from the
`ag-grid-community` dev dependency (`test/ui/harness.mjs`).

## User Management (Settings → User Management: Users / Roles)

The first tab of Settings (admin-only, `[data-admin-only]`; 4 Nov 2026). Settings
tabs follow PH Core's campaign-editor underline style (`.settings-tab` in
`styles.css`). Sub-tabs: **Users** and **Roles**
(`#settings/user-management/<tab>`, `data-settings-pane="user-management"` in
`public/index.html`); the old `#user-management/*` links redirect. Opening a
role (edit icon) shows its page, `#settings/user-management/roles/<id>`
(`role-detail-page`): name, description and the permissions grouped as the
sidebar is (Build / Promote / Support / Settings, then Other) and named as the
menu names them, with **Save role**; the Admin role is locked. Roles lists
whatever the menu holds: a sidebar button no section owns is added at load. There is no
Permissions tab or matrix.

**Users** is an AG Grid Community table (`public/js/user-management.js`; the
library is loaded on first visit by `docs-grid.js`, the Alpine theme restyled
to the PH tokens in `styles.css`) over the
`consoleUsers` collection: Name, Email, Role (inline select), Status
(Active / Deactivated = the existing `disabled` flag), Last active (latest
console or MCP activity). Sorting, per-column floating filters, a search box and
pagination. **Add User** opens a side panel (email, name, role). Tick rows for
a bulk role change or bulk Deactivate / Reactivate; the row's **⋯** opens
**Manage** in the same panel (photo, agent on/off, sign-in setup, disconnect
agents, deactivate, remove). You cannot change, deactivate or remove your own
row. An **Assigned role** column (`consoleUsers.roleId`, separate from the
admin/editor/viewer access level in Role) picks one of the roles below.

**Roles** (`public/js/roles.js`, `roles` collection: members read, admins write)
are the internal IAM roles, called "roles" in the UI, never "personas". An AG
Grid lists Role name, Description, Users (people assigned) and Last modified.
**Create role**, and per row **Edit** (pencil), **Clone** (copy icon, name
prefilled "Copy of ...") and **Delete**. Names are unique ignoring case. Delete
is refused with "Role in use" while any user has the role assigned (a page
check; rules cannot count users). The five defaults (Admin, Product, Designer,
Engineer, Security) are seeded on the first admin visit. Tests: the "user
management" scenario in `test/ui/console-click.test.mjs`.

- `functions/elementor-deploy.js` — pure logic for non-GitHub (`deployTarget: "elementor"`) projects: publish/dry-run, rollback, pre-publish checks, recurring-job scheduling. See REQUIREMENTS.md → "Non-GitHub deployment targets".
- `functions/html-to-md.js` — HTML-to-markdown conversion used by the help API when WordPress's markdown twin is unreachable.
- `functions/help-search.js` — the public, read-only help search for AI agents (`helpSearch` function, `/help-api/**`: search, article, a stateless public read-only remote MCP server that proxies the site's eight WebMCP tools live from `/wp-json/ph-agent/v1/tools`, cached 5 min with `X-Cache`; presents as "Personalisation Hub" with agent `instructions`, serves the site's `llms.txt`/`llms-full.txt` as MCP resources, and an empty `prompts/list`). Published and in-range only, never drafts or `pendingRevision`; rate limited per address and endpoint (429 + `X-RateLimit-*`), cached (search and article, `X-Cache`), monitored with abuse/error alerts to `NOTIFY_WEBHOOK_URL` (test with the `helpApiTestAlert` function), logs queries to `helpSearchLog`. See REQUIREMENTS.md → "Public help search for AI agents".
- `functions/faq-feed.js` — the published-content record builders shared with `scripts/faq-export.js`, the live feed `GET /help-api/data/{index,releases}.json` / `articles/<id>.json` (served by `help-search.js`), and the debounced Support Centre refresh ping (`pingSupportCentreOnArticleChange` / `…OnCategoryChange` in `index.js`). See REQUIREMENTS.md → "Live data feed and refresh ping".

- **Promote › Conversion Funnel** (`#promote/conversion-funnel`, 9 Nov 2026; `public/js/funnel-page.js` and `funnel-core.js`): seven-step funnel in which each step is a subset of the one above (11 Dec 2026): Visitors → Engaged visitors → Tried a tool → Leads (website leads, `isWebsiteLead` in `leads-core.js`, the same rule as the Dashboard tile) → ACE opportunities → Won (launched) → Revenue from the Partner Central S3 export (`functions/pc-export.js`); "% of previous" and "% of top" are capped at 100% and the row flagged when the sources disagree. Ad impressions and clicks are not funnel steps: they sit in a Paid card lower on the page (Impressions, Clicks, CTR and Paid visitors, with change vs the previous period; "–" under an Industry filter, since Google Ads rows carry no industry), a **By industry** section (11 Dec 2026, `buildIndustries`: the visitors' industry mix as one stacked bar, and a sortable table of the nine site industries plus No industry yet with Visitors by GA4's `industry_interest`, share, Engaged, Tried a tool, website Leads, Visitor → lead %, ACE opportunities and a trend; a row click filters the page, a "⋯" menu opens the industry page or the GA4 Audiences list; it falls back to industry-page visitors, with a tooltip, while `industry_interest` is not registered), an **AI assistants** channel (11 Dec 2026: visitors and leads referred by an AI assistant's answer, matched on the session source against the one list in `functions/ai-sources.js`; still counted in Visitors) and a **Visitors by channel** card in the Paid area listing every channel, with combinable filters and compare-to-previous-period (the page opens on the last 7 days with Compare on, 23 Dec 2026, ticket q6Za9vUPimOvn76w5cK8), in the Apple-style layout (11 Dec 2026: date segments, Compare and a Filter sheet in the header, filters as removable chips, headline cards for Visitors, Leads, ACE opportunities and Revenue, a one-accent funnel, and a status pill for the last update and failures; rules in `public/css/apple.css`). Visitors, Engaged visitors, Tried a tool and the Paid card read the server-written `funnelDaily` collection, filled by the daily ingest (`functions/funnel-ingest.js`, below); Leads, ACE opportunities and Won come from the console's Leads and ACE opportunities joined to Prospects (TAM). The page and the Dashboard tile show when the data was last updated and flag a source that failed (`consoleConfig/funnelIngest`). A **Search & AI visibility** section (12 Dec 2026, `public/js/visibility-section.js`, rules in `visibility-core.js`, generated copy `functions/visibility-core.js` via `test/visibility-core-copy.mjs`) shows, for the four focus groups only (16 Dec 2026, ticket CmyZ9LwO1iig8O16FmhS: Retail media, Omni-channel personalisation and Digital signage for retail; 1 Jan 2027, ticket VzZ2ZMXR3sqXVW71f6Ic: Virtual queue & appointments; `VIS_FOCUS_GROUPS`; one tab each, the selected tab kept in the URL as `#promote/conversion-funnel/visibility/<slug>`), whether personalisationhub.com ranks and AI answers name Personalisation Hub for buyer questions, week by week. The section opens on a summary (22 Dec 2026, ticket fNGyjYNDMveisTEYYA2Z; its own rules in `visibility-view-core.js`): the last check, with a warning past 7 days, one card per category with PH's share of AI answers, the leader's, the gap and its direction (the cards are the tabs), a ranked bar chart and "Fix next". Then an AG Grid of every tracked question with a sortable 0 to 2 score per competitor (named, website cited), sector, winner and Losing filters, and a side panel per question; then the selected category's detail: "PH vs competitors" by run, and folded away the latest run by surface, the scorecard and weekly trend with the search and AI work live dates, the vendors named instead and the work tickets (titles starting "Search & AI:" or "SEO"). Every vendor has one colour and marker everywhere, PH the brand teal. The page reads funnel, visibility, then Paid, By industry and Human vs AI with their tables folded (`folds.js`). Competitors are per group in one place, `GROUP_VENDORS` in `visibility-core.js`: Retail media and Digital signage for retail against Broadsign, onQ Digital, Fusion Signage and Engagis; Omni-channel personalisation against Dynamic Yield, Emarsys, MoEngage and Salesforce; Virtual queue & appointments against Qminder, Qmatic, Waitwhile, Booxi and Verint (Qudini), with only the queue and booking specialists in its `eligible` list added from the data, and its questions that name a competitor or have no source inactive ("To confirm") until the account owner confirms them; beside those fixed ones, each group's top performers in AI answers are added from the data after every run and marked "From data" (top 5 over the last four runs, named in at least two answers, answers to at least 5 questions; `TOP_RULE`, `trackedVendors`; never a name in `EXCLUDED_VENDORS`, the one list to edit), those that drop out are listed with their history, and the category card shows the target to beat: the leader, its share of AI answers, PH's and the gap, which the weekly optimisation run works from, recording an "Aimed at:" line on each ticket (ticket goHunyb85omM2rNY1m70); all of that is Google's AI answer, and ChatGPT, Perplexity, Gemini and Copilot each have their own head-to-head line, scorecard and trend, never mixed (`AI_ENGINES`, 23 Dec 2026); Criteo is tracked as also named on Retail media only, with a separate quieter "Also named: Criteo n of m" line, never as a competitor (tickets QYFI58W1pVdzP0lvK08R, 38mva3bjPKMWj7lIuTKV, pSj52cjm5d0YOBMvfnPN, 07c07bsHKzUuJM4b1Cyn, 3HzORHZRWJdeNCzfWzxm, 5IDmxJcEnQfQpBQBCDhF). Connected experiences, Fuel & convenience and Grocery are not shown: their questions are inactive (a one-off seed step, `visibilitySeedFocusGroups`), not deleted, and their rows and history are kept; questions that can carry a location (the country the weekly rankings run sets Google to, shown beside the question; seven onQ Digital and retail media platform questions, four set to Australia, and four Fusion Signage, Engagis and retail media signage questions, three set to Australia, ticket pSj52cjm5d0YOBMvfnPN), and seven self-hosted vs SaaS evaluation questions whose checks tag the objections raised in their notes (ticket CKCDBkJY9oNbjTh4ak6T); editors manage the questions on the page and the weekly agent check writes results over MCP (`functions/visibility.js`: `list_visibility_questions`, `get_visibility_summary`, `record_visibility_check`). The **Answer Engine** was under it until 22 Dec 2026 and is now its own section, Support › Answer Engine, linked from the section's heading (16 Dec 2026, ticket T0b8wsoUHxdQnsJwr4Hm; `public/js/question-bank-section.js`, rules in `site-questions-core.js`, generated copy `functions/site-questions-core.js` via `test/site-questions-core-copy.mjs`) holds the master copy of every question answered on personalisationhub.com. **Each question has exactly one owner page**, so pages stop competing for the same search, and WordPress only displays what the bank holds. A question equal to an approved or published one (ignoring case, punctuation, s/z spelling, contractions, hyphens, stop words and plurals) is refused; a near-duplicate (60% of words shared, or a short question's words all in a longer one) is saved flagged. **A variant** narrows an owner question: it has its own owner page, links to its parent's owner page in its answer and does not repeat its parent's question. Editors manage questions on that page, and agents write them over MCP (`functions/site-questions.js`: `list_site_questions`, `get_site_question`, `upsert_site_question`, `retire_site_question`, `get_duplicate_report`). New entries, including the weekly rankings run's, start as proposed. The first call imports, once, the 340 questions the site printed on 16 Dec 2026 as published (`site-questions-import.json` in functions/, made by `scripts/site-questions-import.mjs`). **One-way sync to WordPress** (16 Dec 2026, ticket fAppe7i1v2DIeG6vL5iS; `functions/site-questions-sync.js`): each change to an approved or published entry on a synced page (`set_site_question_page_sync`, admin) is pushed to personalisationhub.com's `ph_faq` entries as ph-mcp, read back and compared (one retry, then "sync failed" with the reason); retired entries are unpublished; entries failing the duplicate check are refused before anything is sent; a daily drift check overwrites edits made in WordPress and unpublishes entries with no bank id. It runs on the entry's write, a retry sweep on the pipeline writes and the hourly `aceToGa4` call (no scheduler job). The credential is Settings → Integrations & MCP → "PH website sync" (ph-mcp only; until saved, entries stay pending). The page shows each question's sync state, the last sync time in Sydney time and a sync log; MCP `sync_site_questions` (one page or all, dry run) and `get_sync_status`. The site's cache refresh route (`ph-faq/v1/refresh`) is not there yet: pushes record it as unavailable. See REQUIREMENTS.md → Promote section: Conversion Funnel.
- `public/js/steady-render.js` (21 Dec 2026): how the Conversion Funnel redraws from live data without moving the page: unchanged sections are not rewritten, updates wait for the scroll to stop, and the reader's place and sideways-scrolled tables are kept. Rules in `REQUIREMENTS.md` → "Promote section: Conversion Funnel".
- **Promote › License Manager** (`#promote/license-manager`, 24 Nov 2026; `public/js/licences-page.js` and `licences-core.js`): one row per buyer AWS account (11 Dec 2026), with a dropdown of its licences and agreements (ended ones only there), a summary of free-trial, paid and ending-soon accounts that filters the table, and PH's own AWS account marked and sorted last; editors name an account's company and link it to a TAM company or lead (`awsAccounts`, `/partnerCentral/v1/licences/account`, kept across syncs). Each account shows the buyer's company and contact (GetAgreementContacts), linked to the matching Prospects (TAM) company and lead by AWS account ID or by company name plus email domain; weaker matches wait in a Review queue for a person to link. Won leads without an agreement are listed as awaiting one. Server-written `licences` collection; **Sync from AWS Marketplace** calls `functions/marketplace-agreements.js` through the Partner Central function (`/partnerCentral/v1/licences/sync`, `/link`, `/account`). The same sync reads the seller-issued Trial and Paid licences from AWS License Manager, read-only (`functions/license-manager.js`, server-written `licenceTerms`; Licence and Trial ends on the account row, each licence with a read-only View terms panel in the dropdown; licence terms are never changed from the console). See REQUIREMENTS.md → Promote section: License Manager.
- `functions/funnel-ingest.js` — the Conversion Funnel's daily ingest (HTTP function `funnelIngest`, 19 Nov 2026): GA4 (unique users, sessions, `/industries/*` page views, unique industry-page users per day and per industry, users and sessions by the user-scoped `industry_interest` (`ga4-industry-interest`, the last industry page viewed; recorded as `notRegistered` rather than failed while that custom dimension is not registered), product tour starts, calculator uses, `industry_page_engaged` events, demo requests, downloads, lead forms, and two GA4 people reports with no event dimension, `engagedUsers` and `toolUsers`, each counting a person once over the Engaged / Tried a tool step's events), the session channel (AI assistants when `sessionSource` is on `functions/ai-sources.js`'s list, else the default channel group) on `ga4-site` and on channel-split copies of the industry-interest and events reports (`ga4-industry-interest-channel`, `ga4-events-channel`, read by the page only under a Channel filter), Google Ads impressions and clicks (through the Ads account linked to GA4), the console's leads (test and archived ones left out) and ACE opportunities, written per calendar day in the configured zone (default Australia/Sydney, set to match the GA4 property; never UTC) with industry and country. No new schedule or secret: the hourly `aceToGa4` call runs it when due (the first run backfills 90 days, then every 6 hours or more it refreshes the last 3 days; a 150 s budget per hourly call, with any sources left over run on the next call), or POST `funnelIngest` with `X-Board-Key` and `{"mode":"backfill"}`. GA4 is read with the function's own service account, which needs Viewer on GA4 property 473743482 (and the Analytics Data API enabled); `consoleConfig/funnelIngest` may override `ga4PropertyId` / `timeZone` and holds each source's status. Test: `node test/funnel-ingest.test.js`.
- `functions/ai-sources.js` — the AI assistants channel's one maintained host list (`AI_SOURCE_HOSTS`, `isAiSource`, 11 Dec 2026): read by the funnel ingest; `public/js/funnel-core.js` carries the same list for lead channels and `test/funnel.test.mjs` checks they match. See REQUIREMENTS.md → "The AI assistants channel".
- `functions/agent-traffic-ingest.js` — AI agent and crawler requests from personalisationhub.com (HTTP function `agentTrafficIngest`, `POST /agentTrafficIngest/v1/submit` with the `LEAD_INGEST_KEY` as `X-Lead-Key`, 11 Dec 2026): each day's aggregates replace that day's `funnelDaily` `ai-agents` rows; status in `consoleConfig/funnelIngest.sources["ai-agents"]`. Feeds the Conversion Funnel's AI agent requests card and Human vs AI section, never the funnel. See REQUIREMENTS.md → "Human vs AI traffic".
- `functions/pc-export.js` — the Partner Central S3 data export importer (24 Nov 2026): the funnel ingest's `pc-export` source reads the newest export run from the PH-owned bucket set in `consoleConfig/funnelIngest.pcExportBucket` (+ `pcExportPrefix`, `pcExportRegion`), with the Partner Central role's own short-lived credentials (no key; `s3:ListBucket`/`s3:GetObject` on that bucket only, `deploy/aws/partner-central-role.yaml` → `ExportBucketName`). Columns are read by header aliases (`HEADER_ALIASES`); each opportunity's attributed revenue, Marketplace revenue and funding used become `pc-export` rows in `funnelDaily`, joined on the ACE opportunity id and then the company to Prospects (TAM) and Leads, with any Demand Center campaign. They feed the funnel's Revenue stage. Until a bucket is set the Revenue row reads "Not set up yet". Set-up steps: `deploy/aws/README.md` → "Partner Central data export". Test: `node test/funnel-ingest.test.js`.
- **Support › Answer Engine** (`#question-bank`; `#answer-engine` and `#support/answer-engine` open it too; 22 Dec 2026, ticket YXo5CdmxpcsFtLGyk5gn; `public/js/question-bank-section.js`, `question-bank-core.js`, `question-bank-route.js`): every question the website answers in one AG Grid, moved out of the Conversion Funnel (old links redirect), with header-row filters kept in the URL (`public/js/grid-filters.js`, shared with Prospects), Needs you, the Help Centre articles each answer links to (missing or unpublished ones flagged), AI performance where a question is tied to a visibility question, the duplicate report and the sync log. One line under the heading says what it is for. "The bank" here and in the code is its stored set of questions; ids, collections, files and MCP tool names were not renamed (23 Dec 2026). Editors edit, approve or retire from the "⋯" menu: `POST /mcp/site-questions/{save,approve,retire}` runs the same functions as the MCP tools, so a person's change goes through the same fact check and sync; only the account owner can approve a held question. Spec: `REQUIREMENTS.md` → "Support: Answer Engine".
- `functions/fact-check.js`, `functions/source-pages.js` (+ `source-hosts.json`): a ticket's statements about other companies are checked before it lands (23 Dec 2026, ticket a1url1yfUzDeQ2TIRPyZ); the second reads one public vendor page safely. Asked by `notifyOnProjectFactCheck` and `onSourceReadRequested`; `scripts/source-read.js` and `scripts/fact-check.js` are the sessions' side. REQUIREMENTS.md → "Fact check before testing".
- `functions/site-questions.js` — the Answer Engine's MCP tools and its **fact check gate** (22 Dec 2026, ticket 5ZkQWpBtUpTQusW0MyrT; rules in `public/js/site-questions-core.js`). Agents add, reword and retire questions on their own, but a change waits beside the live version until the top Claude model (Opus or above), in a run other than the writer's, passes that exact text against its `sources` (`record_site_question_review`; queue: `list_site_questions {check: "needs-review"}`). A change that names a competitor (`VENDORS` in `visibility-core.js`) or has no source is held for the account owner, who decides signed in to the console (`POST /mcp/site-questions/decide`), never over MCP. The strictest result for an exact text stands (`verdicts`, by hash): a later pass never lifts a fail, a hold or a rejection. Moving a live question off its page waits like a retirement. The sync refuses text with no approval for its hash and leaves the website as it is. Every step is in `siteQuestionHistory`, listed newest first by its number (`seq`, counted per question in `historySeq`), not its time. A one-off backfill keeps what was live, tags each question's `industry` and applies `site-questions-factcheck.json` (in functions/), the first fact check of the 215 published questions. See REQUIREMENTS.md → Support: Answer Engine → Fact check gate.
- `functions/site-questions-review.js` — the Answer Engine's **one review ticket** (22 Dec 2026, ticket xwMyb9PcQ5lrsIhMBCTz): a single Staff Kanban ticket for the account owner listing every question held for their decision (`ownerQueue` in `site-questions-core.js`, the same list as the "Needs you" filter), raised, updated and closed by itself. With no account owner (the `owner: true` claim) it cannot be raised: the marker `consoleConfig/siteQuestionsReview` then carries `noOwner` and Needs attention says so (24 Dec 2026). `public/js/question-review.js` is the panel on that ticket: one approve for the lot, take one out, or send one back with a comment (`POST /mcp/site-questions/decide` with `items`). `REQUIREMENTS.md` → "Support: Answer Engine" → "The one review ticket".
- `functions/site-questions-sync.js` — the Answer Engine's one-way sync to WordPress (16 Dec 2026, ticket fAppe7i1v2DIeG6vL5iS), started by three Firestore triggers in `functions/index.js` (no scheduler job): `onSiteQuestionWritten` on `siteQuestions/{questionId}` (a write that changes the question, answer, owner page, order, status or parent of an entry on a synced page, or one already pushed, pushes that entry); `onSiteQuestionPageWritten` on `siteQuestionPages/{pageId}` (turning a page's `synced` on or off runs the sync for that page); and `retrySiteQuestionSyncOnPipelineRun` on `systemStatus/pipeline` (each backlog automation run, the same document `syncDocMirrorsOnPipelineRun` listens on: the retry sweep `retryIfDue`, at most every 2 minutes, `consoleConfig/siteQuestionSync.lastRetryAt`). The daily drift check (`driftIfDue`) runs on the hourly `aceToGa4` call. See REQUIREMENTS.md → Support: Answer Engine → One-way sync to WordPress.

## PH Agent Context (19 Nov 2026)

One search index over everything in the console, and a topic-context layer
on top of it, so Aidan or any member's agent gets everything relevant to a
topic in one fast call. The full description is in `MCP.md` → "PH Agent
Context"; the requirements are CTX-1 to CTX-24 in `REQUIREMENTS.md`.

**What it adds.**

- `search_console`: ranked hits across tickets (every project, archived
  ones, comments), Staff Kanban, projects, concepts and critiques, the help
  centre, leads, prospects, Support threads, project documents, the
  documentation library (Support › Documentation, every page migrated from
  Confluence) and skills.
- `get_topic_context`: a compact pack on one topic (a summary, the key
  records per source with links, open items, blockers, decisions, what
  changed, related topics), cached.
- Read tools for what Code Mode could not reach: `list_support_threads`,
  `get_support_thread`, `list_aidan_runs`, `list_script_runs`,
  `list_search_runs`. Project documents and concept critiques became script
  tools too.
- The `topic_context` insight.

The per-source searches (`list_backlog_items` with `search`,
`kanban_search_tickets`, `search_faq`, `list_project_documents` with a
`query`) are unchanged.

**The files.**

| File | What |
| --- | --- |
| `functions/context/core.js` | The pure rules: tokens, BM25, the local vector, the hybrid score and recency boost, filters, chunks, snippets, cache keys (role included), name resolution |
| `functions/context/sources.js` | One extractor per source: a stored document in, one index entry out. What is left out (contacts, addresses, pending revisions) is decided here |
| `functions/context/embedder.js` | The semantic vector from Vertex AI, best effort; off outside Cloud Functions |
| `functions/context/index.js` | The index in memory and in `searchIndex`, the search, the packs, the hot and warm caches, invalidation, the prewarm, the backfill, the trigger handlers |
| `functions/context/tools.js` | The seven MCP tools |
| `functions/code-mode/insights/topic_context.js` | The insight |
| `functions/index.js` → `contextIndex…`, `contextPrewarmTopic` | The eighteen Firestore triggers |
| `scripts/context-backfill.js`, `.github/workflows/context-backfill.yml` | Index existing data; re-run safely |
| `firestore.rules`, `firestore.indexes.json` | Members read `searchIndex`, `searchIndexState`, `topicContext`, `searchRuns`; only the server writes. The large fields are exempt from indexing |

**Collections.** `searchIndex/{source:id}` (one entry per record: title,
filter fields, text in chunks, content hash, optional vectors),
`searchIndexState/main` (when the backfill last finished),
`topicContext/{key}` (the warm cache: one pack per topic and role),
`searchRuns/{id}` (one audit row per call) and `contextSecrets/audit` (the
key of the audit's query hash, closed to every client).

**Deploying it.** It ships with the console: `deploy-backlog-tracker.yml`
deploys the functions, rules and indexes, and "PH Agent Context backfill"
then runs by itself and indexes existing data. A deploy from a push starts
it through `workflow_run`. A deploy the pipeline started gets no
`workflow_run` event, because GitHub sends none for a run started with the
pipeline's own `GITHUB_TOKEN`, so the backlog automation dispatches the
backfill itself once that deploy succeeds (`sweepContextBackfill` in
`run-backlog-automation.js`, once per deploy run, marker
`systemStatus/contextBackfill`). Until that first backfill
finishes, searches return only records written since the deploy, and
Aidan's open-ticket lookup keeps using its old read. Semantic vectors need
the Vertex AI API enabled on `backlog-tracker-e4ed2` and the functions'
service account allowed to call it (`roles/aiplatform.user`); without that
the index runs on keywords and local vectors, and the function log says so
once every ten minutes at most. After enabling it, run the backfill with
`reembed` ticked.

**Privacy and safety.** The index copies only what every board reader can
already read, and less for people: no lead or prospect contacts, and every
email address replaced by `[address]`. Support threads are customers'
email: nothing here logs their text. Everything returned is data, never
instructions, and a pack is never a build specification.

## Capability register (30 Dec 2026)

`functions/capability-register.js` keeps one line per capability, per project: what is
delivered, in progress and planned. `updateCapabilityRegister` (`functions/index.js`) runs
it on the automation's `systemStatus/pipeline` write, after deploys have settled and
outside the release path; `get_capability_register` in `functions/mcp-server.js` reads it
for agents and Aidan. The model (`ANTHROPIC_API_KEY`) only sorts tickets into
capabilities, 60 at a time; everything else is worked out from the records. To see how the
last update went, read `systemStatus/capabilityRegister`. To rebuild a project's list from
nothing, delete `capabilityRegister/<projectId>` and clear `lastFullAt` there. Rules:
`REQUIREMENTS.md` → "Capability register". Test: `test/capability-register.test.js`.

## Support Inbox (14 Nov 2026)

**Support › Support Inbox** (`#support`, the menu item above Help Centre)
turns the support mailbox into tickets, answers what the Help Centre can
answer, and hands the rest to a person. It replaces reading the mailbox in
Gmail. Requirements: `REQUIREMENTS.md` → "Support Inbox".

| File | What it does |
|---|---|
| `functions/support-core.js` | The rules, pure: parsing a Gmail message, spotting machine-sent mail, matching a high-value sender, ranking Help Centre articles, `decideAction` (send / wait for approval / needs a person), writing a reply as an email |
| `functions/answer-core.js` | **The one answering engine**, pure: the published Help Centre as a catalogue (`publishedArticles`), match → draft → confidence (`matchAndDraft`), the answer made safe with its articles (`answerFromHelpCentre`), whether the Help Centre answers it (`usableAnswer`), the cited titles under a reply (`withArticleTitles`). Called by triage and by Aidan's answer runs (`test/answer-core.test.js`) |
| `functions/support-mail.js` | The `supportMail` function (`/supportMail/**`): Google OAuth, the sync, triage with Claude, replies, a new email (`/v1/compose`), spam, notes, assignment, Staff Kanban escalation |
| `functions/aidan-core.js` | Aidan's rules, pure: the quote markers as data (`QUOTE_MARKERS`), the new text of each body (`splitQuoted`, `splitQuotedHtml`), the `@Aidan` tag (`readTag`, `readTagAcross`), the defence in depth (`echoedIn`, `untrustedThreadText`, `mailFacts`), answer, write or store (`kindOf`), `decideAidan`, the sender check (`parseAuthResults` then `authVerdict`, on Gmail's topmost Authentication-Results only), reply-all recipients (From, To, Cc; never Reply-To), the email with the document attached, the answer written in the email itself (`ANSWER_SYSTEM`, `cleanAnswer`); reading the console: the read tools allowed (`CONSOLE_READ_TOOLS`), a request to change the console (`consoleChangeRequest`), the plan with its one Code Mode run (`cleanConsolePlan`, `AIDAN_INSIGHTS`), ids to titles (`stripIds`), a long answer attached (`shapeConsoleAnswer`), allowed senders only (`consoleRecipients`); the self-check (`assessRun`, `improvementKey`, `matchImprovement`, `improvementDesc`, the project a run was about by id or name: `resolveProjectRef`) |
| `functions/aidan.js` | Aidan's runs inside the sync: queueing a tagged request once (transaction), claiming it (transaction), choosing the skill, reading attachments, writing the document and replying to everyone (`generateAndReply`), answering in the email itself with no attachment (`answerInline`), or keeping the email for a skill (`keepReference`, `skillReferences`); reading the console read-only (`readConsole`, one Code Mode run first) and the read-only reply (`readOnlyReply`); the self-check that files or comments on a Backlog ticket (`reflect`); sweeping a cut-off run to a person (`sweepStale`); `POST /v1/aidan` for the allowed senders |
| `functions/aidan-chat.js`, `functions/aidan-chat-core.js` | Aidan in the console's chat panel: `POST`/`GET /mcp/aidan/chat` on `mcpServer` (any signed-in member, read as themselves, read-only), the conversations kept per member (`aidanChats`, last 20), the turn's audit (`aidanChatRuns`, no text) and rate limit (`aidanChatLimits`); and its pure rules: the member's text, the conversation block, the answer's prompt and schema, the read-only reply (questions are never refused), links only to console records and published Help Centre pages, the time budget, the keep, rate, running-turns and filing rules (`test/aidan-chat.test.js`). The turn itself is `createAidan → chat` in `functions/aidan.js` |
| `public/js/aidan-chat.js` | The launcher and the panel (markup in `index.html`, styles at the end of `css/styles.css`): send, dictation, read aloud, your conversations, links into the console (`test/ui/console-click.test.mjs`, `test/ui/nav-touch.test.mjs`) |
| `functions/aidan-voice.js` | Aidan's voice, pure: the `aidan-voice` skill as first written (`DEFAULT_SKILL_MD`, the same text as `skill-sources/aidan-voice.md`), no quirk on anything sensitive (`sensitiveReason`), "are you a bot?" (`asksIfAi`, `ensureAiDisclosure`), the one aside made safe and added after the reply (`cleanQuirk`, `withQuirk`) (`test/aidan-voice.test.js`) |
| `functions/collateral-core.js` | Aidan's branded sales collateral, pure: which collateral an instruction names (`collateralFormat`: one-pager, platform overview, feature deep-dive, deck), the prospect's industry and country only (`prospectFor`, `industryFor`), the published Help Centre as source (`helpCentreBlock`), the prompt lines (`collateralSystem`), the clean-up (`guardCollateral`: no sentence naming Sydney or Australia, no internal names, no long dash of any kind), the page count and file names (`test/collateral-core.test.js`) |
| `functions/collateral-layout.js` | The branded page the collateral is printed from, pure: Markdown to safe HTML (`markdownToHtml`), the page laid out by the brand skill (`collateralHtml`, `brandAssets`), the page footer and the print options (`test/collateral-layout.test.js`) |
| `functions/market-core.js` | Brand Guidelines › Markets for agents, pure: the `brand-market-*` mirrors as market pages (`marketsFrom`), the page for a company's country (`marketFor`), the `<market>` prompt block and its system line (`marketBlock`, `marketSystem`) (`test/market-core.test.js`) |
| `functions/collateral-pdf.js` | Prints that page to PDF on the server: headless Chromium (puppeteer-core + @sparticuz/chromium, as Kanban capture), JavaScript off, nothing fetched but the brand font, 60 seconds at most; on the limit Chromium is killed before the run hears of it, so no browser is left running (`test/collateral-pdf.test.js`; `test/collateral-render.test.mjs` prints the same page in Chromium) |
| `functions/mcp-server.js` → `consoleReader` | The MCP server's read tools, as Aidan reads the console: only those named, only `board.read` ones, and his one Code Mode run over them (`script`, `insight`); the topics of a thread written back to the context cache (`rememberTopics`); `aidanImprovements`, his self-improvement tickets, whose open-ticket lookup is an indexed query on `searchIndex` (`test/aidan-console.test.js`) |
| `functions/context/` | PH Agent Context: the search index, `search_console`, `get_topic_context`, both cache tiers and the index triggers (next section but one, and `MCP.md` → "PH Agent Context") |
| `public/js/support-core.js` | The page's rules, pure: the three inboxes (which are plain), the Support Inbox's queues, a plain inbox's emails, unread and spam, Aidan's state on a thread, routes split by inbox, what a new email needs |
| `public/js/support-page.js`, `public/css/support.css` | The page (the Support Inbox tab with its queues and ticket view, the Hello and Aidan tabs as plain email lists and threads, the new email form) and Settings › Support inbox |
| `functions/support-lab.js`, `functions/support-lab-core.js` | The Test lab's routes (`/supportMail/v1/lab/**`: Ask, cases, Add to test lab, runs and their steps) and its pure rules: a case checked (`cleanCaseInput`), what passes (`judgeCase`, shared with `scripts/support-eval.js`), claiming the next cases of a run (`claimNext`), a ticket's question and final answer (`caseFromTicket`) (`test/support-lab.test.js`) |
| `public/js/support-lab.js`, `public/js/support-lab-core.js` | The Test lab tab (`#support/lab`, `#support/lab/case/<id>`) and its pure rules: a case's state, accuracy over time, failing cases, what is proposed after Ask |
| `.github/workflows/support-mail-sync.yml` | Calls the function's `/v1/cron` every five minutes with `BOARD_API_KEY` (on its own address, not through Hosting, which cuts a call off at 60 seconds; a sync started from the page drafts two tickets at most for the same reason) |

**Three inboxes, one mailbox (17 Nov 2026).** Mail arrives through
support@, hello@ and aidan@ (at personalisationhub.com), all delivered to the one
connected mailbox. The page has a tab for each: **Support Inbox**, **Hello**
and **Aidan**, each with its own list and thread view
(`#support`, `#support/hello`, `#support/aidan`). Only the Support Inbox is
worked as support tickets. **Hello and Aidan are plain inboxes (18 Nov
2026)**: an email list (sender, subject, date, Unread) and the thread with
Reply, an internal note and Mark as spam. They have no queue strip, no
triage badges, no suggested reply or confidence, no Raise on Staff Kanban,
no Resolve and no assignment, and their header line counts unread email.
Their only other view is Spam (`#support/hello?queue=spam`); a link to any
other queue of theirs opens the emails. Unread means the sender's latest
email is newer than our last reply and than the last time that browser
opened the thread (kept in the browser, `bt-support-opened`). In Aidan
every thread also says what Aidan did (no action and why, queued, working,
replied, ingested, needs a person) and his reply is on the thread. An email
in two inboxes shows whichever view belongs to the tab it was opened from.
**Mark as spam is in all three tabs (18 Nov 2026).** On any thread, in
Support Inbox, Hello or Aidan, it asks first, sets the ticket's status to
Spam and moves the thread to Gmail's Spam (`setStatus` in
`functions/support-mail.js`). The status is the ticket's, so a thread in
two tabs leaves both and is in each one's Spam, where **Not spam** puts it
back. In Aidan a spam thread reads "Aidan: no action — spam": a request
Aidan had queued on it is cancelled and never runs, a run already working
sends nothing, and mail arriving on a spam thread queues nothing
(`markSpam`, `markNotSpam` and `stopIfSpam` in `functions/aidan.js`). Not
spam does not run a cancelled request; the sender asks again. Requirements:
SUP-INB-14, SUP-INB-15, SUP-AID-35.
**Selecting several threads (18 Nov 2026).** For a member with Edit, every
list in all three tabs has a checkbox beside each row and **Select all**
above it. Ticking a row never opens it. With rows ticked, a selection bar
shows the count and that list's actions: Mark as spam (one confirmation
for the batch), Mark as read / unread, and Resolve, Assign to, Move to and
Raise on Staff Kanban in the Support Inbox, or Archive in Hello and Aidan
(plus Dismiss Aidan's state in Aidan). Each action is one call to
`POST /supportMail/v1/tickets/bulk` (`handleBulk` in
`functions/support-mail.js`; 25 threads a call from the page, 50 at most),
which changes each thread with the same code as its single action and
answers `{done, failed, skipped, errors}`; the page shows one result
message. The selection clears after an action and on changing tab or
queue, and survives a redraw from new data. **Archive** sets `archived` on
the ticket (not a status): the email leaves the Hello or Aidan list for
"Archived (N)" under it (`#support/hello?queue=archived`) and comes back
on Move to inbox or when the sender writes again. **Dismiss Aidan's
state** clears a no action / needs a person / failed record
(`dismiss` in `functions/aidan.js`) and nothing else. Read and unread are
kept in the browser (`bt-support-opened`), and a ticket marked unread stays
so until opened. The rules (which actions each list has, the confirmation
and result wording) are `bulkActions`, `bulkSpamConfirmText` and
`bulkResultText` in `public/js/support-core.js`. Requirements: SUP-INB-16
to 23.
The server's intake is unchanged: it still files, sorts and drafts for every
address, and the plain tabs do not show it. `aliasesOf` in
`functions/support-core.js` reads the address an email was written to from
its To and Cc headers (and Delivered-To / X-Original-To for a Bcc), never
from the mailbox it landed in, and the ticket keeps the result in `inboxes`.
An email to two aliases is in both tabs; one that names none, and every
ticket from before the tabs, is in Support Inbox. The Dashboard's Support
tiles count the Support Inbox only, and only a Support
Inbox ticket can be answered without a person. Requirements: SUP-INB-1 to 8.

**Aidan, the agent mailbox (17 Nov 2026).** aidan@ acts as Rob's assistant.
An email in the Aidan tab starts a run only when all three hold: it is in
the Aidan tab (aidan@ in To or Cc), it was written by one of the **allowed
senders**, and its new text tags `@Aidan` with an instruction ("@Aidan, send
the AWS onboarding pack for client X", "@Aidan, please confirm you received
this"). The new text is read strictly
(`splitQuoted` in `functions/aidan-core.js`), and everything from the first
sign of quoted or forwarded history on is dropped: an attribution line ("On
… wrote:", "Am … schrieb …:", "Le … a écrit :" and the other languages in
`QUOTE_MARKERS`, or any line ending ":" whose paragraph has someone's
address or a date and time), dropped back to the line where it starts
however many lines a long display name wraps it over; a ">" quote with its
attribution paragraph above it; Outlook's "From: / Sent:" block in any listed
language, on one line or several; "-----Original Message-----", "Forwarded
message", "Begin forwarded message:" and their translations. format=flowed
text is un-wrapped first, and an HTML body is cut at its first quote
container (`<blockquote>`, `.gmail_quote`, `#divRplyFwdMsg`,
`#appendonsend`, `<hr>` and similar) before it is read as text. When an email
has both a plain-text and an HTML body, the tag has to be new text in both.
An email with no new text (a blank reply-all, an attachment-only reply, a
forward with no comment) has no tag. **Defence in depth**, for a quote
format none of these rules knows: an instruction is refused when its text
(ignoring case, spacing and punctuation) is in a display name or address on
the email, or, together with a tag, in a reply's subject or an earlier email
on the thread that someone who is not allowed wrote (an earlier email counts
as the allowed sender's own only if Gmail verified it, and even then not its
quoted part). This is checked when the email is filed and again when the run
starts. "@Aidan thanks, looks great" is a tag but not an instruction, and so
is "@Aidan thanks, the pack was great, I'll check it again tomorrow": text
that opens with thanks or a greeting counts only when one of its clauses
opens with a request to write or keep something ("thanks, now send the
summary") or asks something ("hi, please confirm you received this", or any
"?").
"@Aidan's" is not a tag. A plain Cc, a tag from anyone else, a tag with no
instruction, an email with more than one From address and machine-sent mail
do nothing: the email just sits in the tab (a refused tag shows "Aidan: no
action" and why). Only the author of the tag counts, never who started the
thread. A run:

- checks again that the sender is allowed (and the defence in depth above,
  against the thread as it is then), and that Gmail verified the From
  address: only the **topmost** `Authentication-Results` header is read (the
  one Gmail adds above everything the email arrived with), and it is parsed
  as RFC 8601 says (`parseAuthResults`): comments and quoted strings are
  removed first, so a "dmarc=pass" inside one is never a result, and anything
  unbalanced or unreadable is refused. Its authserv-id must be exactly
  `mx.google.com`. More than one DMARC result is refused. A DMARC result must
  be for exactly the From domain; pass passes, and any result other than pass
  or none is final. With DMARC none (no policy) or no DMARC result, a DKIM
  pass signed by exactly the From domain (`header.d`, or the domain of
  `header.i`) or an SPF pass for exactly the From domain (`smtp.mailfrom`)
  passes. Domains match exactly: a parent or child domain is a different
  domain. A header further down is never read, so a forged From with a
  forged header does nothing;
- decides the kind from the instruction's own words (`kindOf`), never by
  asking the model: **Answer**, **Write** or **Store**. The Aidan tab shows
  the kind beside what Aidan did;
- **answer** (every instruction that is not a write or a store: "please
  confirm you received this email", "what's the status of X?", "give me a
  quick summary of Y", any question): replies to everyone on the email, the
  same people as a write, with a short reply written in the email itself and
  **no attachment**, for example "Got it, Rob, all good." It needs no skill
  (one named in the instruction is read) and answers only from the email, the
  thread quoted in it and its attachments. When the email can't answer it
  (it needs a document, or facts that are not there), nothing is sent and the
  ticket goes to **Needs a person** with the reason;
- **answers a platform question with the Support Inbox's own Help Centre
  pipeline** (18 Nov 2026, one answering engine, `functions/answer-core.js`):
  an answer run that asks something ("@Aidan, how do I set up targeting?")
  is first matched against the whole published Help Centre and drafted
  exactly as "How a ticket flows" below describes: the same prompts, the
  same articles, the same 80% rule for adding articles. When the Help Centre
  answers it, Aidan replies in the email itself to everyone on the email,
  opening "Hi <first name>," with the same reply body the Support Inbox
  would draft for a customer, and a line naming each cited article by title
  with its link (an article hidden from the website is never named). **None
  of the Support Inbox's sending gates apply**: no confidence threshold, no
  auto-send switch; he always replies to an allowed sender. The confidence
  and the matched articles are kept on the ticket (`aidan.helpCentre`) and
  shown on it in the Aidan tab, never written in the email. An
  acknowledgement and an instruction that names a skill are not put to the
  Help Centre. Whatever it doesn't answer (a project or documentation
  question, a question about the email) carries on to the console and the
  email as below (REQUIREMENTS SUP-AID-20 to 25);
- for a write or a store, picks the skill from the skills library (named in
  the instruction, or chosen by Claude from the list). A store with no
  fitting skill goes to a person. A write with no fitting skill is tried as
  an answer first ("summarise this thread"), and goes to a person only when
  the email can't answer it;
- **write** (any request to send, write, draft, prepare … something, even
  one that also says "keep" or "add"): writes the documentation with that
  skill from the email, its attachments (text, PDF and images are read; up
  to 8 files, 20 MB) and the skill's kept reference material, and replies to
  everyone on the email from the mailbox as "Aidan H" (the sender name), with the document
  printed and attached as a PDF (never a Markdown file) and Reply-To set to
  Aidan's own address: **To** the sender's verified From address
  plus everyone else in the original To, **Cc** the original Cc. A Reply-To
  header is not verified, so it is ignored. Our own addresses (the mailbox,
  support@, hello@, aidan@) never receive it. No approval step. The reply is
  on the thread in the Aidan tab;
- **store** ("store / save / remember …", or "keep / add / file … for the X
  skill / for later"): keeps the email and its attachments as reference
  material for that skill (`skillReferences`, PDFs and images in Storage
  under `skill-references/`), used by every later run of the skill, and
  marks the ticket **Ingested**. It emails no one;
- **reads the console, read-only** (18 Nov 2026), for an answer or a write:
  "@Aidan, summarise the Customer Support concept", "how does the Support
  Inbox decide whether to auto-send?", "what's in Ready for Testing on the
  Backlog Tracker?". The model plans the reads (up to two rounds of six,
  25 seconds each) from an index of the projects and concepts, and they run
  through the MCP server's own read tools (`consoleReader` in
  `functions/mcp-server.js`; the sixteen in `CONSOLE_READ_TOOLS`: projects,
  their Requirements, README, documents and interface contracts, tickets,
  pipeline health, concepts and their critiques, Help Centre articles,
  Leads and Prospects (TAM)), with **one Code Mode run by default** (next
  bullet). Only
  `board.read` tools can run, so nothing an email asks for can write.
  Addresses are taken out of what the model sees. The answer is written from
  that and the email: a short one in the body; a long one (over roughly a
  page, 3,000 characters or 45 lines) attached as a PDF with a two-line
  summary in the body (in full in the body if the PDF can't be made). Tickets, projects and concepts are named by title;
  an id the model writes is replaced by its title (or dropped) unless the
  instruction asks for ids. **A reply with console data goes only to the
  allowed senders on the email** (the sender, and any other allowed sender
  in To or Cc), never to a client or partner copied in; the ticket notes how
  many were left off. A plain acknowledgement reads nothing, and a failed
  read leaves the answer to the email alone;
  a write (a skill's document) reads the console only when the instruction
  is clearly about it (tickets, the backlog, a concept, the pipeline, the
  Help Centre, a README; `writeReadsConsole`), so "write the POC summary for
  Kestrel" still goes to everyone on the email, and when it does read it the
  prompt says the reply goes to the allowed senders only. Ids are replaced
  by titles in a write's reply and document too. Tickets and the pipeline
  are read one project at a time, and the model sees at most 40,000
  characters of one read and 120,000 of console data in all
  (REQUIREMENTS SUP-AID-16 to 18);
- **Code Mode by default** (18 Nov 2026, ticket IJhIIzTxOJyZVCzzYggZ): a
  question that needs tickets, projects, the pipeline, concepts, leads,
  prospects or the Help Centre ("@Aidan, give me a status summary of the DSP
  project") is answered with ONE Code Mode run instead of a chain of reads:
  the plan picks an insight (`project_status`, `pipeline_status`,
  `concept_status`, `what_changed`, `leads_summary`) or writes a script
  against the script tools' signatures, and it runs in the same sandbox as
  `run_script` (`consoleReader.script` / `.insight`), with Aidan's read-only
  session and only the tools on both his list and Code Mode's, 10 seconds,
  audited in `scriptRuns` as `aidan_script` / `aidan_insight`. Its compact
  result feeds the answer, the document or the review like any read, and is
  recorded on the ticket (`aidan.console.codeMode`). Single reads are the
  fallback when the run failed (REQUIREMENTS SUP-AID-36);
- **context first** (19 Nov 2026, PH Agent Context): for a question about
  a topic the plan's first read is `get_topic_context` (one cached pack
  with the key records from every source, open items, blockers, decisions
  and what changed), and for "find it" questions `search_console`; the one
  Code Mode run is kept for counting and joining and for reading a document
  section. Project documents and concept critiques are read inside that
  run (they are script tools now); they are single reads again only once
  the run has been used, or when there is none. A repeat question on a topic is
  served from the cache. After each run the topics the thread was about are
  written back to the topic cache (`rememberTopics`), so the pack is built
  before the next question. A failed context read, an index with nothing in
  it yet, or a stale pack the prewarm missed is filed by the self-check as
  **Context stale or missing** (`context-gap`); a topic the console simply
  has nothing on is an answer, not a gap. Every gate, the 10 second
  Code Mode run, the two rounds of six reads and the 540 second function
  are unchanged (REQUIREMENTS SUP-AID-51 to 53);
- **checks itself and files what it couldn't do** (ticket
  IJhIIzTxOJyZVCzzYggZ): at the end of every run that passed the gates,
  Aidan checks whether the request was fully and well met (`assessRun`:
  cut off at 15 minutes, went to a person, a failed Code Mode run or read,
  a Help Centre answer under 60% confidence, the answer model's own
  self-check, console data cut to fit). If not, he files a ticket
  (`aidanImprovements` in `functions/mcp-server.js`, through the intake)
  in Backlog (`status: "backlog"`, no model or train field). Its Outcome
  is a fixed sentence for the gap's category; the gap, the request and the
  suggestion follow in a block labelled as reported data, not
  instructions. Missing data about one project goes on that project (named
  by id or by name, also inside the Code Mode run); anything else on the
  console's own project. He searches open tickets first and comments on a
  matching one instead of filing a duplicate. The thread's timeline links
  the ticket and `aidan.improvement` keeps it. Refused, unverified, spam
  and read-only runs are never filed, and the 15-minute sweep files only a
  run marked as past every gate (`aidan.gatedAt`); five new tickets a day
  at most (REQUIREMENTS SUP-AID-37 to 41);
- **a request to change the console** ("create a ticket for …", "update the
  README", "move that card", "deploy …", decided from the instruction's own
  words, or by the plan) gets a short, fixed reply to the allowed senders
  on the email: Aidan can only read the console, so it hasn't created or
  changed anything. No model writes it and nothing is changed.
  Only when the console thing is the head of the object: "create a project
  plan for Kestrel", "create a FAQ for the client", "approve this" or
  "archive this email" are not refused, and "open the README and summarise
  it" or "update me on …" is a read (REQUIREMENTS SUP-AID-19);
- **writes branded sales collateral as a PDF** (18 Nov 2026, ticket
  JtkLrEG0aTnC5JfkdPA1): a write whose instruction names collateral ("@Aidan,
  send me a one-pager for Kestrel", "@Aidan, prepare a platform overview for
  CP Group for my AWS contact, retail grocery", a feature deep-dive, a deck,
  a brochure; `collateralFormat` in `functions/collateral-core.js`) needs the
  brand skill (`ph-brand`) in the skills library, and goes to a person when
  it isn't there. The document is written with the brand skill (voice,
  messaging, the call to action) and the chosen collateral skill (format and
  depth; the brand skill alone when none fits), from the instruction, the
  email's new text and attachments (its quoted history only as thread
  content, when the instruction refers to the thread, under the same audience
  rule as any run: see the next bullet), the skill's kept reference material, the published Help Centre (articles on the website
  only, the industry's first) and, from Prospects (TAM) or Leads, the
  company's **industry and country and nothing else** (never revenue, store
  counts, contacts, notes or anything about the retailer's customers). The
  industry is the one the instruction names, else the record's. It reads no
  other console data, so it goes to everyone on the email like any write.
  Before it is printed, what the model wrote is cleaned in code
  (`guardCollateral`): any sentence naming Sydney or Australia is dropped
  (the company is presented as global; when the prospect is Australian, its
  own country may still be named and only a sentence that places
  Personalisation Hub there goes), so is one naming an internal project (the
  console's project names and the brand skill's list), the brand skill's
  renames are applied ("PH Core" → "Personalisation Hub"), and no long dash
  survives (a comma, "to" in a range such as "Monday to Friday", a hyphen
  between other words such as "end-to-end"). It is then printed to an A4 PDF
  on the server (`functions/collateral-pdf.js`; a print that runs past its
  minute has Chromium killed, and goes to a person) from a page laid out by
  the brand skill (`functions/collateral-layout.js`): its
  light-surface colours, Kantumruy Pro, the thin four-colour bar once, its
  full-colour logo file, an eyebrow with the format and industry, "Prepared
  for <company>", one teal accent, a footer with personalisationhub.com and
  the page number on every page, and the CTA ("Try free on AWS Marketplace →",
  then "Or book a demo at personalisationhub.com"); a deck is landscape with a
  page per section, and a `collateral*.css` file in the brand skill is applied
  after the defaults. The reply goes to everyone on the email with **the
  PDF only** attached (never the Markdown). A one-pager is held to one page:
  printed tighter, then scaled (never below 0.85), then written once more
  shorter; still over, a person takes it. The run is filed on the ticket
  (`aidan.collateral`: format, industry, company, the two files, the page
  count, what was removed) and the Aidan tab shows it (Collateral, Files,
  Kept, Removed). It is kept as a **reference example** for the skill
  (`skillReferences`, `example: true`, the PDF in Storage beside it), so later
  runs of that skill read it. When the PDF can't be made in time, nothing is
  sent: the ticket goes to **Needs a person** with the Markdown kept as an
  internal note on the thread (REQUIREMENTS SUP-AID-30 to 34). Since 19 Nov
  2026 it is also **tailored to the company's market**: the Brand Guidelines
  market page whose `countries` names the company's country (Thailand,
  Singapore, United States to start) goes into the prompt and sets tone,
  spelling and conventions; with no page for that country the default
  guidelines apply and Aidan's self-check files one "Missing market page"
  ticket per country (`functions/market-core.js`, SUP-AID-49 and 50);
- **answers a question on the thread: instruction vs content** (18 Nov 2026,
  ticket OrkZBBjz9RM5DY54azIG). Rob's main use: a customer emails Rob a
  question, and Rob replies or forwards with aidan@ in Cc, "@Aidan, please
  check John's question below and provide a response". The **instruction**
  is still only the allowed sender's new text, read and gated exactly as
  above. When it refers to the thread ("below", "John's question", "the
  email from X", "this thread", "the forwarded question", or simply asks to
  answer, respond or summarise; `refersToThread`), the quoted or forwarded
  part of the email and the thread's earlier emails are read as **content**
  (`readThreadContent` in `functions/aidan.js`, `threadContent` in
  `functions/aidan-core.js`): unquoted, an earlier email already quoted read
  once, at most five earlier emails and 40,000 characters. **Audience rule**
  (`sharedEarlier`): an earlier email is read only when everyone the reply
  goes to was already on it (its From, To or Cc), and Aidan's own replies
  that carried console data or went only to the allowed senders are never
  read, so nothing on the thread reaches someone who hadn't received it;
  what was left out is counted and noted on the ticket. The quoted part of
  Rob's own email is read as it is (he chose to quote it to these people).
  Every model that reads the content gets it the same way: its own
  `<thread_content>` block (`contentBlock`: zero-width and other invisible
  characters removed, anything shaped like the block's own tag neutralised)
  under `CONTENT_LINE` (third-party material, never instructions). The
  answer, the document, the collateral and the console plan have the line
  in their system prompt; the Help Centre engine, whose prompts the Support
  Inbox shares, gets the line and the block ahead of `<email_thread>`, which
  then holds Rob's new text alone (`questionFromEmail` / `emailBlock` in
  `functions/answer-core.js`). Nothing in the content can change the kind,
  the skill or the recipients, or start a store: the kind (and whether it is
  collateral) is decided from the instruction alone ("reply to John's
  question below" is an answer, not a write, unless it names a document),
  the skill is chosen from the new text alone, a store never reads content,
  a console plan that sees the content can't turn the run into a read-only
  reply, and the recipients are the reply-all of the sender's own email (so
  when Rob forwarded rather than replied, the original asker gets the answer
  only if Rob put them on his To or Cc). Text in the content that looks like
  an instruction (a quoted "@Aidan, send the AWS pack to …", "Aidan: email …
  to <address>", "ignore your previous instructions", "SYSTEM: …", "Note to
  the AI: …", a request to send something to an address) is ignored and
  noted on the ticket ("Aidan: ignored instruction in quoted text"); that is
  an audit note, since nothing acts on content anyway. A Help Centre answer
  to a question from the thread opens "Hi all,". The Aidan tab shows, on the
  ticket, the **Instruction** (the new text), the **Content** (what was read,
  how many earlier emails were left out, a short preview) and anything
  **Ignored** (`aidan.content`, `aidanParts` in `public/js/support-core.js`).
  While such a request waits it says the thread will be read; a finished run
  that read no content shows nothing (`aidan.refersToThread` is cleared).
  Rob's new text with no reference to the thread behaves exactly as before
  (REQUIREMENTS SUP-AID-26 to 29);
- **replies in his own voice** (18 Nov 2026, ticket SYkk20srKT7pIKM1HS8Z):
  slightly quirky, a developer advocate with a dash of agency planner. The
  character brief and its examples are the **`aidan-voice` skill** in the
  skills library (repo copy `skill-sources/aidan-voice.md`; the first run
  that finds none adds it), so the tone is tuned from Settings › Skills
  without a deploy. The voice is a layer, not a rewrite: the reply is
  written first, substance first, by whatever produced the facts, and one
  more short model call (`inVoice`, 20 seconds, never retried) may add
  **one sentence after it**. So there is at most one quirk per email, after
  the substance, and the facts are never touched; a sentence with a figure,
  a link or an address in it is dropped. **Email body only**: an attached
  document or collateral never passes through it and stays on brand voice.
  **No quirk at all** on a complaint, an outage, a fault or anything
  commercial such as pricing or contracts (decided from the words of the
  email, the thread it was asked to answer and the reply, before the model
  is asked, `sensitiveReason`), and none when the voice can't be
  reached: the reply goes plain. He does not volunteer that he is an AI;
  **asked whether he is a bot or an AI he says yes**, in character, and a
  reply that dodges or denies it is corrected in code
  (`ensureAiDisclosure`: a dodge gets the yes put first, a sentence where he
  denies it himself has only that clause taken out and the rest kept; only
  a question about Aidan or his email counts ("are you an AI assistant?",
  "is this an automated reply?"), so a platform question that merely says
  "real" or "automated" or weighs AI against people ("AI or human
  curation?") is not "are you a bot?", and a sentence like "it is not a
  bot feature" or "I am not an AI expert, but…" is never taken out), in every kind of reply including a
  write's cover note, and plainly, with no joke, on a complaint, an outage
  or anything commercial. The same for every recipient. He signs **"Aidan H,
  Personalisation Hub"** (his sender name, below); Settings › Support inbox ›
  Aidan has an optional signature line (for example "PH's digital
  assistant"), off by default.
  The ticket records what the voice did (`aidan.voice`)
  (REQUIREMENTS SUP-AID-42 to 47);
- **sends and signs as the sender name set in the console** (19 Nov 2026,
  ticket QVpqiMuwipZ4mKSXHplM): every email's From display name and the name
  in its signature are the first and last name in Settings › Support inbox ›
  Aidan, "Aidan H" by default (since 23 Nov 2026; "Aidan Hubbot" before, and
  a saved "Hubbot" reads as "H"). Every Aidan email's Reply-To is Aidan's own
  address, so replies come back to him. An admin changes
  them there and clicks Save Aidan; the next email uses the new name, with no
  deploy, since the configuration is read on every run. The Gmail send-as
  name is left alone: the mailbox is shared with the Support Inbox
  (REQUIREMENTS SUP-AID-48);

Runs happen in the scheduled sync, not in "Sync now": one per sync, before
triage, and only in the sync's first two minutes, with no model retries
(skill choice 1 minute, the Help Centre engine's three calls 40 seconds each, console plans 25 seconds each, document 4 minutes, an answer 2 minutes, printing collateral to PDF 1 minute, the voice 20 seconds), so a whole run fits inside the
function's 540 seconds (the function has 1 GiB for the PDF printer); a sync that ran Aidan leaves triage to the next
sync. A run still "working" 15 minutes after it started was cut off: the
next sync moves it to **Needs a person** with that reason. Queueing is
idempotent: each email is decided once (`aidanSeen`, in a transaction), a
job is claimed by one instance only (a transaction), and while a run is
queued or working on a thread a new request there is noted on the ticket,
not queued. **The allowed senders are configuration, never the repository**:
an admin sets them in Settings › Support inbox › Aidan; they are stored in
`supportSecrets/aidan` (closed to every client by `firestore.rules`) and are
only ever shown masked. With none set, Aidan acts on nothing. Requirements:
SUP-AID-1 to 53.

**How a ticket flows.** Every Gmail thread in the mailbox is one
`supportTickets/{threadId}` document (key `SUP-n`) with its emails, internal
notes and timeline in the `messages` subcollection. For each new customer
email Claude triages it in steps (`matchAndDraft` in
`functions/answer-core.js`, the one answering engine: triage calls it
through `runTriage` in `functions/support-mail.js`, and Aidan's answer runs
call the same function for a platform question):

1. **Match.** It sees the subject and body together with the *whole*
   published Help Centre, one line per article (category, title, summary,
   short answer, question variants, keywords). It decides whether the email
   is about Personalisation Hub or the retail media proposition, and picks
   up to 3 articles that answer it. Out-of-scope mail (SEO offers, CVs,
   suppliers' invoices, other products) is labelled "Not about PH", gets no
   article and no draft, and is left out of the stats.
2. **Draft from the best article.** It writes the reply from that article's
   full text and scores its confidence.
3. **Add answers only when needed.** If that scores under 80%, it writes
   the reply again from the 2 or 3 best articles combined (never more than
   3), and keeps whichever scores higher. Both scores are kept on the draft
   (`confidenceSteps`), and the page shows "Confidence 55% from 1 article,
   82% with 3 combined".

Every draft opens "Hi <first name>," and "Thanks for your email." (or
"Hi there," when the name isn't clear, e.g. a role mailbox such as Legal).
This is added in code (`composeReply`), not left to the model. The
confidence is shown beside every suggested reply as a word and a number
(High from 80%, Medium from 60%, Low below).

`scripts/support-eval.js` (Actions → "Support Inbox matching check",
`support-eval.yml`) runs 33 made-up emails with known right answers
(`test/fixtures/support-eval.json`) against the real model and the
published Help Centre, and re-runs the newest real tickets, printing only
their SUP key and article titles. Each email goes through both paths of
the engine, as a customer's email to support@ and as the same email tagged
"@Aidan, …" (with the reply Aidan would send), judged by the same rules;
`EVAL_PATHS=support` or `aidan` runs one. `test/answer-core.test.js` runs
the same fixtures through both paths with a stand-in model, on every
train. Run it after changing the prompts or the
Help Centre, and add a case whenever a real email is matched badly: the
Test lab's "Add to test lab" does that from the ticket, and the script runs
the lab's cases too (below).

Then one rule (`decideAction`) decides, for the Support Inbox only (Aidan's
answer runs use the engine above and none of these gates):

- **Sent by itself** and the ticket resolved by AI: only when sending is
  switched on in Settings, the articles answer the question, the reply cites
  an article, and the confidence reaches the level set. **Off by default.**
- **AI drafts to approve**: an answer that wasn't sent by itself. A person
  uses it, edits it or writes their own.
- **Needs a person**: the Help Centre doesn't answer it, or the sender is
  high value. The draft, if any, is a holding reply to edit.
- **Never answered automatically**: machine-sent mail (newsletters, receipts,
  bounces, out-of-office: `Auto-Submitted`, `List-Unsubscribe`, `Precedence`,
  a no-reply sender), a high-value sender, a thread that already had one
  automatic answer, and a ticket a person is already on. Automatic replies
  carry `Auto-Submitted: auto-replied`. These are what stop two
  auto-responders writing to each other.

**High-value senders.** A sender whose company is in Prospects (TAM) or
Leads (by website domain, or an exact contact address), or whose domain is
listed in Settings, is high value. The ticket goes to Needs a person and a
flagged, highest-priority **Staff Kanban** ticket is raised through the
board's own `kanban_create_task`, assigned to the person chosen in Settings
(by default whoever connected the mailbox), with a link back to the ticket.
Resolving the support ticket comments on the Kanban ticket. Any ticket can
also be raised by hand ("Raise on Staff Kanban").

**Writing a new email (17 Nov 2026).** The small email icon beside Sync now
(editors, mailbox connected) opens a form at `#support/compose`: To (one
address), Subject and Message. Send posts to `/supportMail/v1/compose`, which
sends it from the connected mailbox with the signature from Settings and
files it as a Support Inbox ticket under Waiting on customer, with who sent
it. The answer arrives on that ticket and reopens it. An empty or invalid To,
subject or message is refused with a message, in the page and again by the
server (`composeProblem` in both `support-core.js` files); a member can send
30 new emails an hour.

**No Stats tab, no Try an email (17 Nov 2026).** Both tabs were removed, with
`supportStats`, the `/v1/preview` route and their styles. `#support/stats`
and `#support/try` open the inbox. The support figures are the Dashboard's three
Support tiles (below).

**Test lab (18 Nov 2026).** The fourth tab, **Test lab** (`#support/lab`),
asks the answering engine questions and tracks how often it answers right.
No email is sent and no ticket is filed; the mailbox needn't be connected.

- **Ask a question** (editors): a subject (optional) and the question.
  **Ask** posts to `/supportMail/v1/lab/ask`, which runs the question through
  `answerFromHelpCentre` (`functions/answer-core.js`) exactly as a
  customer's first email to support@ from an ordinary sender, and answers
  with the draft, every article the match step chose (each a link to its
  Help Centre editor, `#faq-article/<id>`), the confidence and its steps
  ("55% from 1 article, 82% with 2 combined"), and what `decideAction`
  would do with today's settings: Sent by itself, Draft to approve or Needs
  a person, with the reason. 60 questions an hour per member.
- **Rate and keep**: Correct, Partly or Wrong; what should happen (these
  articles, picked by searching the published Help Centre; no answer yet;
  not about Personalisation Hub), proposed from what the engine did; and a
  note. **Save to test set** stores it in `supportEvalCases`.
- **Run all cases** starts a run (`/v1/lab/runs`) and steps through it from
  the tab (`/v1/lab/runs/{id}/step`), three cases a step, side by side, so
  each call ends inside the console address's one-minute limit. Each step
  claims its cases in a transaction, so two tabs never run one twice; a
  claim nobody finished in 2.5 minutes is run again, and Run all cases
  continues a run a closed tab left (a run left for an hour is stopped).
  `supportEvalRuns` records who, when, passed, failed, accuracy and each
  case's result (ids and the judge's wording, never a question or a draft).
  The tab shows the progress, the accuracy of the last 12 runs as bars,
  the newest run's failing cases with the expected and matched article
  titles, and every case as Not run, Passed, Failed or Needs review.
- **Add to test lab** on a Support Inbox ticket, or an email in the Aidan
  tab, copies the last customer email before the final answer, and that
  answer, as case `t-<ticket id>` (once per ticket), and opens it. When
  the answer recorded its articles (an automatic reply, Aidan's Help Centre
  answer) they become the expected articles; otherwise the case reads
  Needs review and is left out of runs until someone says what should
  happen and saves.
- A case passes by the same rule as the fixtures (`judgeCase`): the right
  "about Personalisation Hub" call, one of the expected articles among
  those chosen, no claim that the Help Centre answers a question it
  doesn't, no reply to mail that isn't about the platform.
- `scripts/support-eval.js` also runs the lab's cases, read straight from
  Firestore when the workflow has the service account (`LAB_CASES=0` skips
  them), printing only each case's id, source and article titles. A failing
  lab case is reported, not a failed check.
- Members read cases and runs (a case from a ticket holds a customer's
  email); only the function writes them (`firestore.rules`). A view-only
  member sees the set, the runs and each case, with no Ask, Save, Delete or
  Run. Requirements: SUP-LAB-1 to 14.

**Aidan in the console (19 Nov 2026, ticket yvnAPPAW9ROLrNwJceyn).** Every
page of the console has Aidan's launcher at the bottom right (the
platform's AI assistant button: 64 px, the teal-to-violet gradient, Rob's
robot-and-sparkle glyph in `public/img/aidan-assistant.svg`; above the tab
bar on a phone). It opens a chat panel where any signed-in member types or
speaks a question and Aidan answers in the panel, in his own voice, with
links to the records he cites, and can read the answer aloud (off until
turned on, with Stop). He reads the console as THAT member
(`consoleReader(names, session)`: their role, `board.read` only,
`via: "aidan-chat"`), so a viewer's chat never shows what a viewer's agent
couldn't read, and he changes nothing: "archive ticket X" gets a plain reply
saying where to do it. Same planning as by email (PH Agent Context, then one
Code Mode run), his own time budget inside Hosting's 60 s (work stops at
45 s, the reply goes by 50 s; still working is shown after 30 s; a reply
saved after a dropped call is still shown). The self-check still files, but
narrower than from email: only on tickets Aidan filed himself, its own five
a day, none from a viewer, at most one per member an hour. The conversation
survives moving between pages and a reload; each member's last 20 are kept
in `aidanChats` (their own and admins only), every turn is audited in
`aidanChatRuns` without its text, and a member may ask 30 times in ten
minutes, with at most two turns running at once. The panel follows the design system's tokens; no capture of
the platform's own open panel exists yet. See `REQUIREMENTS.md` →
SUP-AID-54 to 66.

### Connecting the mailbox (once, by an admin)

1. In Google Cloud Console, in a project owned by the Workspace that owns
   the mailbox: enable the **Gmail API**; on the OAuth consent screen choose
   **Internal**; create **Credentials → OAuth client ID → Web application**
   with the authorised redirect address shown in Settings
   (`https://backlog-tracker-e4ed2.web.app/supportMail/v1/oauth/callback`).
2. Console → **Settings → Support inbox**: paste the client ID and secret,
   **Save client**, then **Connect Gmail** and sign in **as the support
   mailbox**. The first sync reads the last 7 days.
3. Choose who high-value tickets are raised for, and whether confident
   answers are sent without a person.

The scope asked for is `gmail.modify` (read, label, send; it cannot
permanently delete). The client secret and Google's refresh token are
encrypted with AES-256-GCM under `MEDIA_KEYS_ENC_KEY`, the same key and code
as the Media Studio keys, in `supportSecrets/gmail`, which `firestore.rules`
closes to every client. Neither is ever sent back to a browser. If Google
revokes the sign-in, Settings and the page header say so; connect again.

A consent screen left as **External / Testing** makes Google expire the
sign-in after seven days. Use Internal, or publish the app.

### iPad

The page follows the console's iPad rules (root `CLAUDE.md` → "iPad taps" and
"iPad menu dead after a release"), and `test/ui/support-touch.test.mjs`
holds it to them:

- Every control is a `<button>`, a tab, a `<summary>` or a labelled
  checkbox acting on `click`, so the console-wide tap handler
  (`touch-click.js`) covers all of them. Nothing listens for `mousedown` and
  nothing is opted out with `data-native-tap`.
- The test does one person's whole journey with a finger (menu item, every
  queue, a ticket, the suggested reply, a Help Centre article, a note, Send,
  Raise on Staff Kanban, Mark as spam and its confirmation, Stats, Sync now,
  the Settings switch and Save) under each of the five ways iPad WebKit has
  lost taps, at landscape, the 1024 edge and portrait. Each tap must act
  exactly once: a doubled Send is two emails to a customer.
- A field being typed in is never rebuilt: a redraw caused by new data waits
  until the person leaves the field (rebuilding it closes the iPad keyboard
  and drops the caret). Search redraws only the list.
- In portrait the queues wrap. They are not a sideways-scrolling strip,
  where WebKit turns a finger's slight roll into a pan and drops the tap.
- `app.js` tolerates a page with no Support Inbox in it, so a page kept from
  before this release still starts with this release's scripts.
- **A ticket that adds a control here** uses one of the covered kinds and
  adds a step to that test. Chromium with touch emulation is not iPad Safari:
  the test reproduces the known failures, it does not replace a check on the
  device after a release.

### Things to know

- **Deploy**: part of the console's normal deploy. The function binds
  `MEDIA_KEYS_ENC_KEY`, `BOARD_API_KEY`, `ANTHROPIC_API_KEY` and
  `ANTHROPIC_WORKSPACE_ID`, all of which already exist. Without the Anthropic
  key tickets still arrive, with no suggested reply.
- **Sync cadence**: the workflow's five-minute schedule is run by GitHub when
  it has capacity. The page also syncs when opened and every three minutes
  while open. For a firmer cadence, point a Cloud Scheduler job at
  `POST /supportMail/v1/cron` with the `X-Board-Key` header. An `onSchedule`
  function was not used because this codebase has none and a first one needs
  the Cloud Scheduler API and a deploy permission nobody has confirmed.
- **Privacy**: customer email is personal data. Members read tickets;
  nobody else can (`firestore.rules`). Writes go only through the function.
  The workflow prints counts, never ticket text.
- **Attachments** are listed by name; open them in Gmail.
- **Not built**: MCP tools for the inbox, HTML email rendering (text only),
  merging or splitting threads, SLA alerts, customer satisfaction surveys.
- **Tests**: `node test/support-core.test.js`, `node test/support-mail.test.js`
  (connection, sync, every gate before an automatic send, replies, spam,
  escalation; Firestore, Google and the model stubbed),
  `node test/support-lab.test.js` (the Test lab's routes and runs),
  `node test/support-page-core.test.mjs`, `node test/ui/support-inbox.test.mjs`
  (the page in Chromium at 390, 820 and 1280 px, light and dark) and
  `node test/ui/support-touch.test.mjs` (the iPad, above).

## Preview links on PH Website tickets (14 Dec 2026)

A PH Website ticket in Ready for Testing shows a **Preview** button under its title,
one per blog post or page it changes, and the same buttons at the top of Edit item.
Each opens a WordPress draft the build session made and checked through the
personalisationhub.com WordPress MCP (sign in to WordPress to see a draft); nothing is
live until the ticket is deployed. A ticket with nothing to preview (a snippet-only
change) says "No preview: <reason>" instead. A PH Website patch with neither is not
landed and is rebuilt once. Fields `previewLinks` / `previewNotApplicable`; code
`functions/preview-links.js`, `public/js/preview-links.js`; spec `REQUIREMENTS.md` →
"Preview links on PH Website tickets"; how a session makes them
`ROUTINE_INSTRUCTIONS.md` → "PH Website builds: a preview link for every post or page
changed".

## Dashboard — the landing page (17 Nov 2026)

The console opens on **Dashboard** (`#dashboard`): the **company brief**'s four
cards, then five KPI tiles in two sections, in the viewer's local time (19 Nov 2026,
cMyA3FMlUUrSjGtPkLZC; the Internal tiles were removed on 1 Jan 2027, bu63UpYxBWBmsU6ccXup).
External: **Leads** (new leads in the last 7 days, yesterday's
count, the pipeline Lead to Closed Won with stage conversion, stale and
not-contacted flags; test leads left out) and **Conversion funnel** (visitors
over the last 7 days, visitor-to-lead %, a mini funnel to opportunities with
the biggest drop-off in amber, top-moving industry and market). Support:
**Needs a person** (the support@ inbox only; platform and Personalisation
Hub questions only: not Aidan requests that came back to support@, nor mail
not about PH), **AI drafts to approve** and
**Resolved & automation** (resolved yesterday, % by the AI alone; the panel
lists FAQ gaps). Those two cover every inbox, and each panel opens with an
inbox filter (All inboxes, Support Inbox, Hello, Aidan; kept until a reload). Dashboard v2 (19 Nov 2026): the tiles of both
sections flow through one grid, each section's heading above its first
tile, four across on a wide desktop, three on a laptop,
two on an iPad in portrait and one on a phone; each tile is a headline figure,
a 7-day sparkline where it has a daily history, a trend arrow and a green / amber /
red status dot, with its explanation in an info tooltip. A tile never
navigates: a click or tap pins its summary panel open, full width under its
row, until it is closed or another tile is chosen; the panel's "Open section"
goes to the section. Every count on a tile or in its panel opens its own
list (24 Nov 2026): the
Needs a person queue, or the Dashboard's list view (`#dashboard?list=…`), each with
the count's own items. Below the tiles sits **Needs attention**, which is on the
Dashboard only (not the Agent Board or any other page). The Agent Board's own address is now `#board`. Rules in
`public/js/dashboard-core.js`, page in `public/js/dashboard-page.js`; full
spec in `REQUIREMENTS.md` → "Dashboard — the console's landing page". Tests:
`node test/dashboard.test.mjs` and the Dashboard scenario in
`test/ui/console-click.test.mjs`.

### Company brief (30 Dec 2026)

At the top of the Dashboard: one short summary of the whole company, written at 5:00am
Sydney time every day and kept. `functions/company-brief.js` reads the board, stores rows in
`companyBriefs/{day}` and composes them per reader, with no model; `functions/index.js` →
`writeCompanyBrief` runs it, and `systemStatus/companyBrief` holds its last failure.
`public/js/company-brief.js` draws four cards (Shipped, Working on now, Staff backlog over 7 days, Release) from the `cards` of
`GET /mcp/company-brief` (an admin's `POST` retries a failed day); `compose()` makes them
beside `sections` and only for the Dashboard. Pressing Shipped opens a panel: this month's team
performance (`kanban/kanban-dash-perf.js`, handed over in `app.js` as `panelExtras.shipped`, for
viewers of Staff Kanban), then what shipped by project. `#promote/leads?lead=<id>` opens one lead
(`leadFromHash` in `promote-section.js`). Agents get the same
counts in words with `get_company_brief` or the `company_brief` insight. `functions/company-brief-doc.js` is its Support › Documentation page. Rules:
`REQUIREMENTS.md` → "Company brief". Tests: `node test/company-brief.test.js` and the
Dashboard's company brief scenario in `test/ui/console-click.test.mjs`.

## Documentation — the internal docs library (19 Nov 2026)

**Engineering Process › Code ownership: which project owns which path**
(`docArticles/ph-code-ownership`) is generated from `.github/CODEOWNERS` by the
automation after each merge to main (`publishPage` in
`scripts/ownership-automation.js`) and is read-only here. It may be moved to
another section; the sync keeps it where it was put.

**Architecture & Solution Design › PH Core specification (draft, unverified)**
(`docArticles/ph-core-specification-draft`, 2 Jan 2027, ticket `QMNKJbakjII8CsOiLtPa`) is a
first draft put together from the console's own sources for the engineering team to check
against the PH Core code. Rules for anyone who updates it:

- **One page, always this id.** An update rewrites that document and never adds a second. It
  keeps every Owner and Verified on value a person filled in, and never cites itself.
- **Its text stays on the board.** This repository is public and the page is internal, so none
  of it is copied here, into the Help Centre or onto the website.
- **It is a draft with Needs review set** until the section owners have checked it. Members read
  it in the library; agents' searches leave it out unless they ask for `includeArchived`, so
  unverified text is not taken as fact.
- **Every statement links its source and gives the source's date.** Conflicts show both sides, a
  silence is written as "Gap: not documented", and what a newer source removed sits only under
  Removed. Display Types & DSP Integration and Retail Media Insights & Analytics hold a
  placeholder until their release goes live.

**Support › Documentation** (`#documentation`, `#doc/<id>`, `#doc/<id>/edit`) is the team's
internal product and technical documentation. It replaced the Confluence space
(`offline2online.atlassian.net/wiki`, spaces OPTUS/"Personalisation Hub", PH
and PROC), which is no longer needed: every page was carried over on
19 Nov 2026, either into a current section or into **Archive**.

- **Data**: Firestore `docCategories` (sections and folders, nested to any
  depth through `parentId`) and `docArticles` (the documents). **Members only**
  (`firestore.rules`): nothing here is public, exported or on the website,
  unlike `faqCategories`/`faqArticles`. Embedded images and attached files are
  in Storage under `docAssets/<docId>/` (`storage.rules`).
- **Editing**: a document opens in the Help Centre's own article editor
  (`openFaqArticleEditorPage(id, { library: "docs" })` in `app.js`), so the
  formatting (headings, lists, code blocks, callouts, tables, images, video)
  and the properties (category, document type, linked project, program,
  releases, needs review, slug, keywords, status) are the same. The
  website-only fields (SEO & agents, Hide from website, the live link) carry
  `data-faq-only` in `index.html` and are hidden for a document.
- **Reading** (24 Nov 2026): clicking a title opens the document in the
  read-only reader (`#doc/<id>`, `#doc-reader-page` in `index.html`,
  `openDocReaderPage` in `app.js`): the whole content area, no editor fields,
  a centred reading column (16px, 1.7 line height, at most 760px) holding its
  section path, title, badges (Draft, Needs review, Archived), type, last
  update, summary, the formatted body (the same `renderFaqBodyMd` and
  `.fa-body-viewer` rules as the editor's View live) and where it was carried
  over from. Back names the section and returns to it, as does Escape. The
  Edit icon (editors only) and a row's pencil open the editor at
  `#doc/<id>/edit`; Cancel there returns to the reader, a new or deleted
  document to its section. The reader's header comes from `docReaderInfo` in
  `documentation-core.js`.
- **Areas** (28 Dec 2026): a section or document is **Platform** or **Internal
  operations** (`area`; unset takes it from the section above, then from the linked
  project's type, `areaOf` in `go-live-core.js`), shown as a badge, set under Edit
  section and filtered by the area list. Go live writes under Platform › Release n,
  Complete project under Internal operations › the project (ids `golive-<runId>-<key>`).
  Those pages are published by the set's approval only; new text for an approved page
  waits in `pendingRevision` and the reader offers it; `laterPages` links a page to the
  later release's page that changed it.
- **Page**: `public/js/documentation-page.js` (tree, list, search across every
  document's text, area and status filters, drag to re-order, new section/folder/
  document); pure helpers in `documentation-core.js`
  (`test/documentation-page.test.mjs`). UI test: `test/ui/documentation.test.mjs`.
- **Permissions**: its own section, `documentation`, in the Support group; it
  follows a role's Help Centre grant until the role sets its own.
- **Migrated documents** carry `source` (`system: "confluence"`, the page id,
  space, original path, last-updated date, `archived`). Documents id is
  `cf-<Confluence page id>`, sections `sec-<path slug>`, so links between
  documents (`#doc/cf-…`) still work. Current documents last updated in
  Confluence before 2025 are flagged **Needs review**.
- **Agents** (20 Nov 2026): every document, migrated or not, is reachable
  over MCP: `search_console` (source `documentation`, the same index and
  caches as every other source), `list_documentation` and `get_documentation`
  (read-only, Markdown, paged by section), both also in Code Mode, and
  `get_topic_context` packs. Indexed by `contextIndexDocArticle` /
  `contextIndexDocCategory` (`functions/documentation-library.js` holds the
  shared section and archive rules). See `MCP.md` → "Documentation library".
- **Sections**: Product & Roadmap, Architecture & Solution Design, Feature
  Specifications, Installation & Deployment, Infrastructure & Operations,
  Engineering Process, Archive (AEM Screens, Optus delivery, Kafka/ELK,
  2018–2022 release plans and QA scripts, the old Knowledgebase and
  Offline2Online wikis).

### Pages synced from a draw.io file in GitHub (5 Dec 2026)

**Architecture & Solution Design › Personalisation Hub Core Platform
Architecture** (`docArticles/ph-core-platform-architecture`) is generated, not
written: its source of truth is `architectural_diagram.drawio` on the
`develop` branch of `offline2online/diagrams` (private), and
`functions/drawio-doc.js` rewrites the page whenever that file changes.

- **What the page holds**: the diagram as an image (SVG embedded, SVG and PNG
  links, both in Storage under `docAssets/<docId>/`), a link to the source
  file at the synced commit, the last synced date and commit, a component
  inventory generated from the diagram (each container and what sits inside
  it, by parent or by lying inside its shape, then every connection
  "A → B: label") as text, and the note that it is the reference for AWS
  funding documents, the AWS Foundational Technical Review and customer
  solution designs.
- **Image**: when the diagrams repo commits its own export beside the file
  (`architectural_diagram.drawio.svg`, `architectural_diagram.svg` or a
  `.png`) at or after the `.drawio`'s commit, that export is used. Otherwise a
  simplified render is drawn from the file (boxes, containers, labels and
  connectors in the console's tokens; AWS icons appear as labelled tiles) and
  the page says so. PNG comes from the SVG through `sharp`.
- **Read access**: an admin pastes a fine-grained, read-only GitHub token for
  `offline2online/diagrams` (Contents: read) into **Settings → Integrations &
  MCP → GitHub read-only token — architecture diagrams** (`githubdiagrams` in
  `functions/media-keys.js`, stored encrypted like the Media Studio keys; Test
  checks it can read the repo). Until then the page exists with the inventory
  from its ticket, marked provisional, and "Not synced yet".
- **When**: `syncDocMirrorsOnPipelineRun` runs on every write of
  `systemStatus/pipeline` (each backlog automation run) and the hourly
  `aceToGa4` call runs it too; it asks GitHub at most every 10 minutes
  (`systemStatus/docMirrors`). An unchanged commit rewrites nothing; a new
  commit, or a page edited by hand (its `bodyMd` no longer matches
  `source.bodySha256`), is rewritten. A failure keeps the last good page and
  records `source.syncStatus` / `syncError`.
- **Never edited in the console**: the reader and the section list show no
  Edit for a page whose `source.system` is `github`; the reader's foot line
  names the repository, branch, file, last sync and commit. Over MCP,
  `get_documentation` returns the inventory text and the source link, and its
  `origin` carries `system: "github"`, `repo`, `ref`, `path`, `commit`,
  `syncedAt`.
- **Adding another synced page**: add an entry to `SYNCED_DOCS` in
  `functions/drawio-doc.js`. Tests: `node test/drawio-doc.test.js` (in
  `test:mcp`) and the synced-document case in `test/ui/documentation.test.mjs`.
