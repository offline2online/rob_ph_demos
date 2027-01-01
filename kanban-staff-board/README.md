# Kanban Staff Board — Staff Kanban

The PH Agent Console's human task board: staff create, assign, move and
report on their own work (a Jira replacement), separate from the Agent Board.
Promoted from the Concept Incubator concept `vmhUoPiogxiJq1YmtJph`
("Kanban — Staff Task Board (Jira replacement)").

| | |
|---|---|
| Spec | [`REQUIREMENTS.md`](REQUIREMENTS.md): every requirement (`KB-…`) with acceptance criteria, data model, MCP, security |
| Prototype | [`prototype/`](prototype/), live at <https://offline2online.github.io/rob_ph_demos/kanban-staff-board/prototype/>. Front-end only, mock data |
| Tests | [`test/`](test/): Playwright end-to-end suite, one case per test-plan row, run in every profile of the viewport matrix (desktop, tablet, phone; mouse and touch; Chromium, Firefox, WebKit). `cd test && npm install && npx playwright install chromium firefox webkit && npm test` |
| Test plan | [`docs/E2E-TEST-PLAN.md`](docs/E2E-TEST-PLAN.md) (TC-01 to TC-67, TC-68 and TC-69); runs: [prototype, 25/25](docs/E2E-REPORT-2026-10-21.md), [console, 30/30](docs/E2E-REPORT-2026-10-21-console.md), [console and prototype across the viewport matrix](docs/E2E-REPORT-2026-10-21-console-matrix.md) |
| CI | `.github/workflows/kanban-staff-board-tests.yml` on pull requests touching this folder, and on demand (the backlog automation dispatches it per train commit: one run per commit, 30-minute limit) |
| Deploy | The prototype is GitHub Pages: live on merge to `main`. The production build lives in `backlog-tracker/` and deploys with the console (`deploy-backlog-tracker.yml`) when its train merges |
| Data model | The board reads `kanbanCards` (one light card per ticket, written in the same batch as the ticket) and the modal reads the full `kanbanTasks` ticket; screenshots are held in Storage, not inline. `REQUIREMENTS.md` §12–13 |
| Console tests | `backlog-tracker/test/ui/staff-kanban.test.mjs` (the same cases against the console), `kanban-mcp.test.js`, `kanban-rules.test.js` |

## When these tests run

The whole suite is the **mandatory regression suite for any change to the Kanban board**. It runs on every build that lands in Ready for
Testing, on Deploy to Feature, before merge to `main`, and on any console deployment that touches `backlog-tracker/`, as a
self-healing loop: a failing case is raised as a bug ticket, approved for development automatically, built onto the same train and
re-tested until green. Failures never block the workflow; all the tickets and their fixes go to `main` together. The suite and its
run reports are built; the loop that raises, approves and re-tests the tickets is the companion ticket on Backlog Tracker & FAQs
("Self-healing Staff Kanban E2E loop on every deployment"), not built yet. Today the console's train runs the console suite in its
`rules` check, and the prototype suite runs on pull requests touching this folder. Details, and what the CI workflow still needs
(Firefox and WebKit installed, a longer limit), are in [`docs/E2E-TEST-PLAN.md`](docs/E2E-TEST-PLAN.md) → "When these tests run".

**Status (21 Oct 2026):** built into the PH Agent Console. The page is
`backlog-tracker/public/js/kanban/`, the rules are in `backlog-tracker/firestore.rules`
and `storage.rules`, and the server and MCP tools are `backlog-tracker/functions/kanban.js`
(see `backlog-tracker/README.md` → "Staff Kanban"). It passes the whole test plan
against the console: [`docs/E2E-REPORT-2026-10-21-console.md`](docs/E2E-REPORT-2026-10-21-console.md).
It ships on the board project `New5VKTF2QBqT3T4YEla` (deploy branch
`deploy/kanban-staff-board`) and goes live when that train merges.
Staff Kanban and Backlog Tracker & FAQs are one deployable (the console), so
they are to share one train in the release group "PH Agent Console"
(`deploy/ph-agent-console`, `backlog-tracker/functions/release-groups.js`):
once the deploy session has migrated them, Staff Kanban tickets land on that
branch, are tested with the console's, and ship in the same PR.
`deploy/kanban-staff-board` is then left in place, unused (not deleted). This
project keeps its own Backlog, columns, docs and archive. This folder keeps
the spec, the signed-off prototype (the reference behaviour) and its tests.
[`board-docs.json`](board-docs.json) mirrors the test plan and run reports onto the
project's Docs page.

When you change any prototype CSS or JS file, bump the `?v=` on its link in
`prototype/index.html`: GitHub Pages lets browsers cache those files for 10
minutes. The prototype keeps changes in the viewer's own `localStorage`;
**Kanban settings (cog) → Reset demo data** puts the mock data back.

**Names (17 Nov 2026):** the console shows everyone by full name (first name
and last name) on the board, in comments and in notifications
(`REQUIREMENTS.md` KB-PPL-1). The prototype still shows its mock team by first
name; the shared test cases ask each suite for the name it shows (`E.person`).

## Which board is for what

Staff Kanban is for staff tasks only: work a human staff member does. Work for
agents (product, docs, prototype and tooling changes, including for the Staff
Kanban project itself) goes in the project backlog on the Agent Board, or from
an agent with `create_backlog_item`. Agents can still create and assign tasks
for staff here (`kanban_create_task`). Every `kanban_*` MCP tool description
says so, and the console shows it in the info tip beside the Staff Kanban
heading (KB-MCP-1; `backlog-tracker/MCP.md` → Staff Kanban).

## What's in `prototype/`

| File | What it does |
|---|---|
| `index.html` | Console shell (topbar, Build / Publish sidebar, profile menu, phone tab bar) and the task modal |
| `css/console.css`, `css/console-apple.css` | Verbatim copies of `backlog-tracker/public/css/styles.css` and `apple.css` (20 Oct 2026), so it looks like the console |
| `css/kanban.css` | Only what this prototype adds: six-column board, cards, task modal, settings, release report |
| `js/data.js` | Mock team (Rob plus five Vietnam-based engineers), releases PH 4.11–4.13, sprints, 39 tickets (5 epics) |
| `js/editor.js` | Rich-text editor for descriptions and comments: the FAQ article editor's Quill 1.3.7 toolbar (headings, formatting, alignment, lists, quote, code, callouts, link, image, video, tables) plus @mentions, screenshots (upload, paste or drop), screen recording and URLs that link themselves |
| `js/vendor/` | Quill 1.3.7 and DOMPurify (the console's own vendored build), bundled so the page doesn't depend on a CDN |
| `js/kanban.js` | Routing (`#kanban`, `#agent-board`, `#report`, `#settings`), drag and drop, modal, report, settings |
| `img/` | Console logo, favicon and Rob's profile photo (`rob.jpg`, his default avatar) |

## Screens

- **Staff Kanban** (`#kanban`). Columns: Backlog → Ready for Dev → In Progress →
  Ready for Testing → Approved for Deployment → Completed / Withdrawn. The last column has two drop zones, **Completed** and
  **Withdrawn**, each with its own count; the column header shows both, the Status menu lists them separately,
  withdrawn cards are greyed and struck through, and epics' progress leaves withdrawn children out. The release
  report splits them too (filter, KPI and breakdown columns). While a card is being dragged, that column's cards hide and two large drop targets
  fill the screen height over it: Completed (three quarters) and Withdrawn (one quarter). On a phone they sit at the
  bottom of the screen. (The console build, 29 Oct 2026: on a tablet they cover that column only, clipped to what is on screen; on a phone they are a slim bar above the tab bar that grows only when the card nears it; a drag drops nothing until the finger has moved, a drop on a target counts only if the finger entered it after the drag began, and Esc cancels a drag. See REQUIREMENTS.md → KB-BOARD-3/4.) You can drag cards
  with a mouse, or press and hold them on touch. Every column lists its cards by priority, Highest first (no priority counts
  as Medium), then in drag order within one priority, on the plain board and in swimlanes alike (KB-BOARD-3a); a drag
  reorders a card only among cards of its own priority. Ready for Testing groups by type first: bugs at the top, then
  tasks (and any other type), then epics at the bottom, each group by priority and then drag order; a drag there
  stays within the ticket's own type and priority (KB-BOARD-3b). Moving a card to Ready for
  Testing reassigns it to the tester (Rob by default). Moving it back to In
  Progress or Ready for Dev returns it to the developer. The primary filters, staff avatars,
  **My tasks**, the search box and **Release**, sit in a bar pinned to the top while you scroll, with the column headers under it.
  Search sits in that bar between My tasks and Release, so it stays on screen while the board scrolls. Flagged,
  type, priority, sprint and label are in the **Filters** menu, whose button shows how many are on. The bar stays on
  one line from 1024px wide. Changing a filter keeps your place on the page. **On a phone** the columns are a
  sideways carousel: swipe left or right, or tap a column tab in the pinned strip. With swimlanes, every
  person's lane shows the column you're on, and swiping changes it for all of them. Selecting people in the assignee filter splits the board into one
  swimlane per person. Each lane has a full-width header with the person's name, and can be
  collapsed on its own or with Expand all / Collapse all. The board scrolls as one page: columns have no
  inner scrollbars. On this page the console topbar scrolls away. Only the column headers stick to the top,
  with or without swimlanes, and the header of the lane you're
  scrolling through is pinned beneath them. Dragging a card into another
  person's lane reassigns it to them.
- **New task: voice first**. One **Record task** button uses the browser's speech
  recognition. When you stop, an "agent" writes the title and description, and it fills in priority,
  type, assignee, release, estimate, due date, sprint and labels when they're mentioned. Those
  fields are marked "Agent" for checking. Typed text gets the same treatment from **Fill in
  the ticket from this description**. The agent is a local stand-in (`agentDraft()` in
  `kanban.js`); the real console would send the transcript to Claude. A new task has no
  Status field, because it always starts in Backlog, and no Comments field.
  The side panel runs priority, type, assignee, reporter, release, estimate, then time logged.
  When you edit a task, the description and the comment box each have a round mic for dictation
  (it turns into a red stop button while listening), and Status sits at the end of
  the side panel. On Android every recording listens one utterance at a time, so a phrase
  isn't written out again with each new word (REQUIREMENTS.md → KB-MOD-4a).
- **Flags**. Each card has a flag button (shown on hover, always shown once a card is flagged).
  Flagged cards turn amber. There's a **Flagged** filter with a count, a Flag toggle in the
  modal header, and flags also show in the release report.
- **Types: Task, Bug, Epic**. Story has been removed. An epic is an ordinary ticket. Once
  saved, it can be picked as the **Parent epic** of any task or bug. The child shows the epic
  name under its title. The epic's card shows "n/m done" with a progress bar, and its modal
  lists the child tickets, with **Add task** / **Add bug** buttons and an "Add an existing ticket…" picker.
  Adding a child saves the epic first, creating it if it's new. The child opens with the epic,
  release, sprint and labels already filled in, and the epic reopens when the child is created
  or cancelled. The × on a child row removes it from the epic. Epics are left out of the release report's effort figures. In the console build
  (13 Nov 2026) tickets nest up to four levels, **Epic > Task > Subtask > Sub-subtask**: any ticket
  above the lowest level lists its children (Add task / Add subtask / Add sub-subtask), shows "Level n of 4",
  and shows n/m done on its card; a fifth level is refused; and when all of a parent's children are done
  it moves to Ready for Testing by itself, and its parent in turn. REQUIREMENTS.md → KB-TASK-14 (the
  prototype still has epics only).
- **Cross-board dependencies** (console build, 13 Dec 2026). A "blocks" / "is blocked by" link can
  name an Agent Board ticket id, and an Agent Board ticket can build after a PH key. A ticket with an
  open blocker is locked out of In Progress and later columns (padlock on the card, Dependencies panel
  in the ticket) until the blocker is delivered (Merged to Main / Completed), then unlocks by itself
  and notifies its assignee; an admin can unlock with a reason. Server:
  `backlog-tracker/functions/kanban-deps.js`. REQUIREMENTS.md → KB-TASK-5b.
- **Send to Agent** (console build, 15 Nov 2026; not in the prototype). On a ticket assigned to you,
  the modal's **Agent tickets** section has **Send to Agent**: Claude proposes a split into agent
  tickets (title, description, acceptance criteria), you pick the Agent Board project, edit, add or
  remove them, and **Create** files them in that project's Backlog, owned by you. The ticket then
  lists them with their live Agent Board status and "x of y done", its card shows "x/y", and each
  agent ticket's card links back. When all are built (Ready for Testing or later on the Agent
  Board) the ticket moves to Ready for Testing by itself. Server: `backlog-tracker/functions/kanban-agent.js`.
  REQUIREMENTS.md → KB-AGENT-1.
  Since 1 Dec 2026 the button reads **Send to my agents**: the agent tickets are on your own agent
  board (`boardOwnerEmail`), in the ticket's epic (`epicKey`), carry its description, attachments and
  model guidance (security-sensitive work is filed Advanced), and an agent can do the same with the
  MCP tool `kanban_send_to_my_agents` (a dry run unless `dryRun: false`).
  The **agent status roll-up** (1 Dec 2026): anyone who opens the ticket sees each agent ticket's
  column, owner, blocked state and last failure reason there, read-only and live, while the agent
  boards stay personal; `kanban_get_task` returns the same as `agentRollup`. REQUIREMENTS.md → KB-AGENT-1.
- **Agent context** (console build, 22 Dec 2026; not in the prototype). Each ticket has one context file
  for agents, apart from its comments: a current state and a dated history, read and written over MCP by
  key. Agents' comments are cut to two lines with the full text kept there; comments people type are never
  cut. Above the comments, one or two lines say where the ticket stands. **⋮ → View agent context** opens
  the file read-only. `kanban_active_context` gives an agent everything its person is working on in one
  call (In Progress, then Ready for Dev). Agent tickets start from the staff ticket's current state and
  send their final summary back when they go live. Server: `backlog-tracker/functions/kanban-context.js`
  on the shared `ticket-context.js`. REQUIREMENTS.md → KB-CTX.
- **Rich descriptions and comments**. The description uses the same editor as Help Centre articles. The
  comment box uses a compact version. Type `@` to mention someone, and they get a notification when you save or comment (the bell in the console topbar; Watch a ticket to follow its comments; rest the mouse on a mention in the bell to read the comment that tagged you without opening the ticket). Paste,
  drop or upload screenshots; they're downscaled and stored with the ticket. The record button captures your screen as a
  playable video (prototype only: a recording lasts for the browser session, and the real console would upload it to Storage).
- **Ticket view: read first** (console build only, 19 Nov 2026; the prototype still opens a ticket as its form).
  Creating a ticket is unchanged. An existing ticket opens for reviewing and commenting: the title, description,
  acceptance criteria and linked tickets read as text, each with an edit icon that turns it into
  its form (criteria can still be ticked without it; a long description has Show more). The details column (status,
  assignee, priority and the rest) is always its form for an editor, with no edit icon, because those change often
  (23 Nov 2026, KB-VIEW-3); a viewer reads it as text. Under the details are two
  tabs: **Comments** (always the one selected, with the box and its mic) and **History**, the ticket's audit trail
  newest first in your own time zone (opened by whom, every move, every hand-off as from → to, every field change)
  under its figures: time open, handoffs, column moves, edits and time in each column. REQUIREMENTS.md → KB-VIEW-1,
  KB-VIEW-2, KB-VIEW-3, KB-HIST-1.
- **Passing, sending back and Team performance** (console build only, 1 Jan 2027). Passing a ticket asks for **Pass**, **Like** or
  **Rocket** and posts that rating's comment, which the tester can edit first. **Needs more work** asks whether it needs fixes (a
  failed test) or its scope was extended (not a fail). Five one-press reactions sit on the ticket itself and on its comments.
  **Team performance** (`#staff-kanban/performance`) counts it all by month, per person and per project with its lead. Comment
  templates and project teams are in Kanban settings. Server: `backlog-tracker/functions/kanban-perf.js`. REQUIREMENTS.md →
  KB-PASS-1, KB-PASS-2, KB-BOARD-5b, KB-MOD-3b, KB-PERF-1, KB-SET-3.
- **Voice comments** (console build only, 19 Nov 2026). Tap the mic in the comment box and talk. When you stop, a
  staff member's name, said as it is spelt or as the staff pronunciation list says it, becomes a proper @mention
  of that person, who is notified when you add the comment. A name it isn't sure of stays as the words heard, with
  the closest people offered to tag. Nothing is posted until you press Add comment, so the words can be checked and
  typed over first; afterwards the comment shows a small mic and your Edit button. You can edit any comment of yours,
  typed or spoken, including one your agent added for you while you were signed in with another address.
  REQUIREMENTS.md → KB-VOICE-1, KB-MOD-3.
- **Task modal layout**. The details column runs down the right of the modal, with its panel button at the top of the column (or the "Details" tab when folded) and the Flag button on the same line as Priority. In the console build (24 Nov 2026), wherever the column sits beside the ticket (wider than 760 px, in a window at least 520 px tall) it is pinned: it stays under the modal's header while the ticket scrolls, it is never taller than the space above the Save bar, and a column longer than that scrolls on its own. The "N more fields" section and the Created line sit in the ticket's own (left) column. On a phone the details still stack under the ticket, as before. The prototype keeps the older full-height column. REQUIREMENTS.md → KB-MOD-5, KB-MOD-8. It folds the details column away to
  the right, so the description gets the full width. The choice is remembered, and it reopens by itself if a
  required field in it is empty.
- **Ticket links** (console build only, 11 Nov 2026; the prototype has no addresses). Clicking a card opens the
  ticket in place, over the board, and the address bar shows its own address, `#staff-kanban/ticket/PH-123`
  (Cmd/Ctrl-click or a middle click opens it in a new tab). The ticket is read as the pointer rests on its card, so it
  opens without a wait. The address can be copied, shared and edited (change the number and press Enter; an unknown
  number shows "Ticket not found"). The ticket's header has a **Share link** icon, and every card has a **Copy link**
  icon, so a link can be copied straight from the board. REQUIREMENTS.md → KB-LINK-1 to KB-LINK-4.
- **Finding tickets**. "Add an existing ticket" on an epic and "Linked tickets" use a search box, not a dropdown. Type a
  number (`36`, `PH-36`) or any words from the title or description. Description matches show a highlighted snippet.
  Only the best 50 results are listed, so it stays quick however many tickets there are. Use the arrow keys and Enter, or click.
- **Tooltips**. (i) tips open in one floating bubble that's always kept inside the window, so they're never cut off
  by the modal or the screen edge. Tap to open them on touch screens.
- **Profile photos**. Profile menu → Profile photo → Upload photo. The photo is cropped to a square and stored with
  the prototype's data. It replaces the initial everywhere that person appears: the profile button, filter avatars, cards,
  swimlane headers, comments, @mention suggestions and the release report. An admin can set anyone's photo from
  Kanban settings → Team. The console itself is ticket cQZRViGdvsqJrnNk00GF on the Backlog Tracker & FAQs board.
- **Task modal**. Core fields are always shown. Optional fields follow Kanban
  settings. On an existing ticket, hidden fields stay editable under
  "N more fields". Required fields are validated.
- **Release report** (`#report`). It defaults to the current release, and
  every filter is kept in the URL, so a view can be shared. It shows
  outstanding tasks, remaining effort (estimate minus logged), remaining
  effort per staff member against capacity (6 focused hours a working day),
  a breakdown by staff member with totals, and the task list grouped by
  person. Type → Epic shows an epics-only page with an Epic summary.
- **Kanban settings** (`#settings`). Show and required toggles for each field,
  the current release and the team list.
- **Agent Board** (`#agent-board`). A static copy of the existing board, so
  the two are visibly separate in the navigation.

Helper text is in (i) tooltips, never shown under charts or tables.
