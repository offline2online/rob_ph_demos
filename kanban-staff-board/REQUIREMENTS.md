# Staff Kanban — Requirements

**Project:** Kanban Staff Board (PH Agent Console), promoted from concept
`vmhUoPiogxiJq1YmtJph` ("Kanban — Staff Task Board (Jira replacement)").
**Repo folder:** `kanban-staff-board/`. **Status (21 Oct 2026):** built in the
PH Agent Console (`backlog-tracker/`: page `public/js/kanban/`, rules in
`firestore.rules` / `storage.rules`, server and MCP tools in
`functions/kanban.js`) and passing the whole test plan against the console;
see `docs/E2E-REPORT-2026-10-21-console.md`. `prototype/` stays as the signed-off
reference behaviour, and `docs/E2E-TEST-PLAN.md` is how both are verified.

Requirement IDs (`KB-…`) are referenced by the test plan, the automated suite
(`test/e2e.test.mjs`) and the build tickets. Each lists its acceptance
criteria (AC).

---

## 1. Purpose and scope

An internal, **human** task board that replaces the cancelled Jira
subscription. It lives in the PH Agent Console beside, and clearly separate
from, the Agent Board (which tracks agent-built tickets through the
deployment train). Staff create, assign, move and report on their own work;
every action is also available to their AI agent over MCP.

**Principles:** very simple; mirror established Jira practice rather than
invent new models; match the console's look and feel exactly (the
`ph-designer` skill, the console's own `styles.css` / `apple.css`, Material
Symbols Outlined); spell "personalisation" with an S; helper text in (i)
tooltips, never as copy under charts or tables.

**Out of scope for the first release:** sprints planning boards (sprint is a
field and a filter only), time-tracking timers, custom workflows/columns,
external (non-member) users.

## 2. Users and roles

| Role | Source | Can |
|---|---|---|
| Member (editor) | `consoleUsers/{email}`, role `editor` | create, edit, move, comment on any task; upload their own photo |
| Admin | role `admin` | everything a member can, plus Kanban settings and other people's photos |
| Viewer | role `viewer` | read the board and report only |
| Tester | the ticket's designated tester, else the person who moves it picks | receives the task moved to Ready for Testing; there is no board-wide default (Rob is never assigned automatically) |

People are shown by **full name** everywhere: first name and last name as
saved in Users, else their display name (KB-PPL-1), with their profile photo
or initials (KB-PPL-2).

## 3. Navigation and shell

**KB-NAV-1** The console sidebar lists **Agent Board** and **Staff Kanban** as
separate entries under Build; the page heading and browser title read "Staff
Kanban". AC: both entries present; the active one is highlighted; on a phone
it is in the tab bar's Build sheet (the console's tab bar stays at four tabs:
Build, Publish, Search, Profile). Route `#staff-kanban`, with
`#staff-kanban/report?…`, `#staff-kanban/performance?month=…` (KB-PERF-1),
`#staff-kanban/settings` and one address per ticket,
`#staff-kanban/ticket/PH-<n>` (KB-LINK-1).

**KB-NAV-2** The Staff Kanban page header holds the title, task count,
**Release report**, **Team performance** (KB-PERF-1), **+ New task**, and a
settings cog (no ⋮ menu). The search
box is in the pinned filter bar (KB-FLT-1). AC: the
cog opens Kanban settings; Release report opens the report for the board's
selected release.

**Notifications (bell).** The console topbar carries a **Notifications** bell on every page, not only the Kanban. One notification per recipient, never to the person who acted, for: assigned to you (create, edit, lane drag, `kanban_assign_task`, MCP create); a comment on a ticket you are assignee or reporter of, or watching; an @mention in a description or comment (wins over the other reason; over MCP, `mention` on `kanban_create_task`, `kanban_update_task` and `kanban_comment`). Over MCP a description tag is added to the end of the description as the chip the editor writes, for each member named whom it doesn't already tag; `mention` alone on `kanban_update_task` tags the description the ticket has; a non-member is refused and nothing is written; `kanban_create_tasks` has no `mention`. **A move between columns notifies nobody** (Rob, 12 Nov 2026: moves are agreed in person): not the tester a ticket is handed to on its way into Ready for Testing, not the developer it returns to, not its people when it is Completed or Withdrawn. The ticket modal has a **Watch** toggle (`watchers[]`); the assignee and reporter watch automatically. The bell groups by ticket, shows an unread count and **Mark all read**, and a click opens the ticket. **Hovering a mention shows its comment (18 Nov 2026):** resting the mouse on a "mentioned you in a comment" notification for a moment, or reaching it with the keyboard, shows that one comment with its author's name in a card beside the panel (under the notification where the window has no room beside it), and never another comment from the ticket; it opens nothing and marks nothing read. No other kind of notification shows a card, and a touch screen has no hover, so a tap opens the ticket as before. A notification holds no comment text: the bell reads the ticket's comments once on the first hover, keeps them while the page is open, and shows the newest comment by the sender that tags the reader and is not later than the notification; if that comment has been deleted the card says "This comment is no longer on the ticket." Cost per member is flat: one `limit(30)` listener ordered by `at` descending plus a `count()` of unread. The notifications are written by a Firestore trigger on `kanbanTasks` and its comments (`functions/kanban-notify.js`), so the board, MCP and voice paths notify the same way and no client writes one; there is no scheduled job: when a member marks notifications read (**Mark all read** on the bell, `kanban_mark_notifications_read`) their own read notifications older than 30 days are deleted, one query (`to`, `read`, `at`) of at most 200.

**Ticket links (console build, 11 Nov 2026).** So staff can pass a ticket to
each other, for example in Slack:

**KB-LINK-1 One address per ticket.** Every saved ticket has its own stable
address, `<console>/#staff-kanban/ticket/PH-<n>`: the PH key, never a database
id. Clicking a card on the board (or Enter / Space on a focused card) opens
the ticket **in place, over the board, in the same tab** — no new tab, so the
console is not loaded a second time — and the address bar takes the ticket's
address. Cmd/Ctrl/Shift-click or a middle click opens the address in a **new
tab** instead (where the browser refuses one, the ticket opens in place). A
ticket opened any other way (the bell, search, a child or linked ticket, a
report row) also opens in place. While a ticket is open the address bar holds
its address; closing it puts back the address of the page underneath. The
browser tab is titled with the key and title. To open quickly, the full ticket
is read as the pointer rests on a card (120 ms) or presses it; that read is
used once and only within 10 seconds, so the modal never shows an old copy.
(Changed 12 Nov 2026 from "a click opens a new tab", which reloaded the whole
console for every ticket.) AC: click PH-20 on the board, the ticket opens over
the board with no new tab and the address ends `#staff-kanban/ticket/PH-20`;
Cmd/Ctrl-click PH-21, a new tab opens at PH-21's address and the first tab
stays on the board; paste an address into another browser and, after sign-in
if needed, the same ticket opens; opening a ticket by address writes nothing.

**KB-LINK-2 Addresses can be edited.** Changing the key in the address bar and
pressing Enter opens that ticket. `PH-124`, `ph-124` and `124` all name PH-124,
and the address is tidied to `PH-124`. A key that names no ticket (never
created, or deleted), or text that is not a key, shows **Ticket not found**
with the key that was typed and a **Go to Staff Kanban** button, in place of
the board. AC: from `…/ticket/PH-21` change to `ph-22`, PH-22 opens and the
address reads `PH-22`; change to `PH-9999`, "Ticket not found" names PH-9999
and no ticket or board is shown; Go to Staff Kanban returns to the board.

**KB-LINK-3 Share link.** A saved ticket's header has a **Share link** icon
button (link icon, beside Watch and Flag; not shown on a new, unsaved
ticket). One click copies the ticket's address to the clipboard and confirms
with a "Link copied" toast and a tick on the button for two seconds. If the
browser will not copy, the toast shows the address to copy by hand. On a phone
the header's Watch and Flag buttons are icon-only so its controls (six with the
⋮ menu, KB-CTX-4) fit on one line. AC: open PH-20, click Share link, the clipboard holds
`…#staff-kanban/ticket/PH-20`, "Link copied" shows, and that link opens PH-20.

**KB-LINK-4 Copy link on the card.** Every card on the board has a **Copy
link** icon (link icon, in the card's top row beside the flag; shown on hover
or focus with a mouse, always shown faintly on touch, like the flag). One click
copies that ticket's address without opening it, confirms with "Link to PH-n
copied" and a tick on the icon for two seconds, and never starts a drag. If
the browser will not copy, the toast shows the address. AC: on the board click
PH-20's Copy link icon, the clipboard holds `…#staff-kanban/ticket/PH-20`, the
toast shows, no ticket opens and nothing is written.

## 4. Board

**KB-BOARD-1 Columns.** Backlog → Ready for Dev → In Progress → Ready for
Testing → Approved for Deployment → Completed / Withdrawn. AC: six columns in
that order; each header shows the count and remaining effort (estimate minus
logged, never below zero), added in minutes and shown as in KB-MOD-6.

**KB-BOARD-2 Completed / Withdrawn.** The last column holds two resolutions
with separate counts: **Completed** and **Withdrawn**. AC: the header shows
both counts; inside the column each has its own section and drop zone;
withdrawn cards are greyed with the title struck through; the Status menu
lists Completed and Withdrawn separately.

**KB-BOARD-3 Drag and drop.** Cards move by drag and drop with a mouse, and by
press-and-hold (about 250 ms) then drag on touch. AC: a drop marker shows the
insertion point; order within a column is kept (rank) within each priority
(KB-BOARD-3a); a plain tap opens the
task; the page scrolls when dragging near an edge. A drag drops nothing until
the finger has moved: pressing and holding a card and letting go in place
leaves it where it was. Esc cancels a drag in progress and the card returns
(as in Jira and Trello). The drop place is worked out again whenever the page
or the board scrolls under a held finger, so a card lands where it was last
shown.

**KB-BOARD-3a Priority order** (24 Nov 2026). Every column lists its tickets
(Ready for Testing grouped by type first, KB-BOARD-3b)
from the highest priority down to the lowest: Highest, High, Medium, Low,
Lowest (a ticket with no priority counts as Medium), and by rank (the manual
drag order) within one priority. The same order applies on the plain board
with no filters, in each staff swimlane, and with any other filter on, and it
is applied before paging (§13), so a Highest ticket is never behind "Show
more". A drag changes a ticket's place only among tickets of its own
priority: its rank is taken from the nearest same-priority tickets either side
of the drop, so a drop among another priority lands at the edge of its own,
and a drag never changes priority (change Priority in the ticket to move it to
another band). AC: on the unfiltered board and in a swimlane, a Highest ticket
ranked last in its column is drawn first; two tickets of the same priority
keep their drag order. `kanban-core.js` `byBoardOrder` / `dropNeighbours`,
`kanban-core.test.mjs`, `staff-kanban.test.mjs` ("KB-PRIO-ORDER").

**KB-BOARD-3b Ready for Testing by type** (24 Nov 2026). The Ready for
Testing column groups its tickets by type before priority: **bugs at the
top, then tasks, then epics at the bottom** (a ticket of any other type sits
with the tasks). Within each group KB-BOARD-3a applies unchanged: Highest
down to Lowest (none = Medium), then rank. The same order applies on the
plain board, in each staff swimlane and with any filter on, before paging.
A drag in Ready for Testing changes a ticket's place only among tickets of
its own type and priority. Every other column keeps KB-BOARD-3a's order
(type plays no part there). AC: in Ready for Testing a Low bug is drawn
above a Highest task, and a Highest epic below a Low task.
`kanban-core.js` `typeBand` / `byBoardOrder`, `kanban-core.test.mjs`,
`staff-kanban.test.mjs` ("KB-TESTING-ORDER").

**KB-BOARD-4 Closing targets.** While any card is dragged, the Completed /
Withdrawn column's cards hide and two large drop targets fill the visible
height over that column: Completed (three quarters) and Withdrawn (one
quarter), each with icon, label and count. On a tablet they cover that
column only, clipped to what is on screen; while it is scrolled out of view
they are a slim strip at the right edge and the board scrolls sideways under
a finger held at the edge. On a phone they are a slim bar across the screen
above the tab bar that grows to the tall targets only when the card nears
it, so every other part of the board stays reachable. AC: targets appear
only while dragging; dropping sets status `done` with the matching
resolution; a drop on a target counts only if the finger entered it after
the drag began (letting go where the target appeared under the finger does
not close the card).

**KB-BOARD-5 Testing hand-off.** Moving a task into Ready for Testing
reassigns it to the ticket's designated tester, or, when it has none, to the
tester the person moving it picks in a prompt (over MCP, `kanban_move_task`'s
`tester`; with none the assignee is left alone). There is no board-wide default
tester, and nobody is notified of the move (see Notifications). It remembers the developer;
moving it back to In Progress or Ready for Dev returns it to that developer. AC: card shows "From
<developer>"; a toast states the reassignment; the activity log records it.
Every edit of a ticket's fields on the board also writes one activity line per
changed field, with the old and new value ("changed Priority from Medium to
High", "assigned to Duong", "changed Estimate from 8h to 16h", added/removed
labels, linked/unlinked tickets); status moves keep their own line.

**KB-BOARD-5a Needs more work** (24 Nov 2026). A ticket in Ready for Testing
that doesn't pass testing is sent back with a **Needs more work** stamp: the
red **Needs more work** button in the open ticket's details column, directly
above Status (shown while it is in Ready for Testing, to anyone who can edit;
26 Nov 2026, it used to sit at the top of the ticket) asks what still needs doing (required, up to 500
characters, with a count under the box; typed, or **dictated** with the mic
inside the box, the same mic as the description and comment boxes, and
editable before sending) and moves it to the top of **Ready for Dev** (1 Jan
2027; from 26 Nov 2026 it went to Backlog, which is for unverified work, so a
send-back never lands there). It is assigned to **the person who last moved it
to Ready for Testing**, read from the activity log (the `who` of the newest move
line into that column; a parent that moved itself counts as no record). With no
record, or when that person is the tester, it goes to the assignee before testing
(`previousAssignee`), else stays with a holder who is not its tester; someone who
moved their own ticket in and tests it keeps it; with nobody on record it is left
unassigned, never with the tester. The prompt names who it goes to, and nobody is
notified, as for any move. A plain drag back still returns it to
`previousAssignee` (KB-BOARD-5). When the
ticket reaches Ready for Testing again it is assigned straight back to the
tester who sent it back (`needsMoreWork.by`), with no "who will test" prompt
and ahead of a designated or chosen tester. The ticket and its card carry `needsMoreWork` `{reason, by,
at}`. While stamped, the card has a thin red left edge and a full-width
"Needs more work" note across its top in the platform's quiet alert style
(light red fill, small sentence-case red heading, the reason in body text;
toned down from a solid red banner on 24 Nov 2026), the open ticket shows the
note with who sent it back and when, and the ticket is drawn **above every
other ticket in its column**, Highest priority included (stamped tickets go by
rank alone, and a send-back takes the lowest rank, so the latest one is first),
in Ready for Dev and still in In Progress or Backlog if
the developer moves it there, so a pushed-back ticket is seen and fixed
alongside the developer's own work. Reaching Ready for Testing again (or
Approved / Completed / Withdrawn) clears the stamp. Both changes write their own
activity line ("marked Needs more work: <reason>", "cleared Needs more work").
A plain drag back out of Ready for Testing does not stamp a ticket. Over MCP,
`kanban_move_task` takes `needsMoreWork` (the reason) with status
`ready-for-dev` on a ticket in Ready for Testing and does the same; status
`backlog` or `in-progress` also lands it in Ready for Dev, and the result says
so. Tickets already sent back to Backlog are not moved. AC: send a
Ready for Testing ticket back with a reason (dictated or typed); it is first
in Ready for Dev, above a Highest ticket sent back earlier, with the light
"Needs more work" note and reason, assigned to whoever last moved it to testing;
move it to In Progress and it is still stamped and first; move it to
Ready for Testing and the stamp is gone and it is assigned to the tester who
sent it back. `kanban-core.js` `statusChange` / `sentToTestingBy` /
`sendBackTo` / `byBoardOrder`, `kanban-core.test.mjs`, `kanban-mcp.test.js`,
`kanban-rules.test.js`, `staff-kanban.test.mjs` ("KB-NEEDS-WORK").

**KB-BOARD-5b Send-back reasons** (1 Jan 2027). The Needs more work prompt asks why:
**Needs fixes** (chosen to begin with: a failed test) or **Scope extended** (new work added
to the same ticket: logged, never counted as a fail). Both do everything KB-BOARD-5a says;
Scope extended shows "Scope extended" on the stamp, in the ticket's standing and in the
History ("marked Scope extended: <reason>"). Stored as `needsMoreWork.kind: "scope"`; a stamp
without `kind` needs fixes, as do all earlier ones. Each reason may have a comment template
(KB-PASS-2), posted as written with the move; both start empty, so nothing is posted. Over MCP:
`sendBackReason` (`fixes` or `scope`) beside `needsMoreWork`.

**KB-PASS-1 Passing a ticket** (1 Jan 2027). A pass is a move from Ready for Testing to
Approved for Deployment or Completed; withdrawing is not one. Whoever makes it rates the work:
**Pass**, **Like** (good job) or **Rocket** (above and beyond: only basic testing was needed
and everything passed). The prompt opens from the **Pass** button above Needs more work in the
open ticket, from a drag, and from saving the Status field; Cancel or Esc moves and posts
nothing. Stored on the ticket as `passRating {rating, by, at}`: a later pass replaces it, so
only the latest counts. An approval ticket's **Approve** button (KB-TASK-12a) asks nothing: it is a plain
pass. Rules: a rating is given only in the caller's own name.

**KB-PASS-2 Comment templates** (1 Jan 2027). Each rating and each send-back reason has a
template, edited by an admin in Kanban settings → Comment templates (at most 1,000 characters).
`${AssigneeName}` (the developer, found as KB-BOARD-5a finds who a send-back goes to, never the
tester the ticket is assigned to; "the team" when nobody is on record), `${TesterName}`,
`${TicketKey}`, `${TicketTitle}` and, for a send-back, `${Reason}` are filled in, whatever their
capitals; any other name is left as typed. The pass prompt shows the filled text, which changes
with the rating until the tester edits it (or dictates), and posts it once the move is saved. The developer's name becomes
an @mention, so they are told. An empty comment posts nothing. Changing a template changes no
comment already posted. Over MCP: `rating` posts the template, `comment` replaces it.

**KB-BOARD-6 Cards.** Show type icon, key (`PH-n`), priority, flag, title,
parent epic (under the title), time-logged progress, remaining estimate or due
date, comment and attachment counts, and the assignee's avatar. Epic cards show
child progress ("2/8 done", withdrawn children excluded). A card never
scrolls left or right: it is `touch-action: pan-y` at every width, so a
sideways swipe that starts on a card neither pans the card nor the board, and
a long title or label wraps inside the card. AC: no card is wider than its
column at 390, 820, 1024, 1180 or 1440 px
(`backlog-tracker/test/ui/ticket-detail-overflow.test.mjs`); on a tablet the
board still scrolls sideways from the column headers and the gaps between
columns.

**KB-BOARD-7 Page scroll and pinned headers.** The board scrolls as one page
(columns have no inner scrollbars). The console topbar scrolls away; the
filter bar and column headers stay pinned at the top. Columns stretch to the
tallest so a card can be dropped anywhere down a column. Once the page header
has scrolled away, **+ New task** is pinned at the right of the filter bar
(the only header action that is), and it hides again when the header's own
button is back on screen. Its place on the bar's row is always kept, so the
pinned bar is no taller and the board does not move when it appears; between
phone width and 1240 px the filters keep to one line and scroll sideways
instead of wrapping, and on a phone it takes the right end of the staff row.
KB-C30.

**KB-BOARD-8 Phone.** One column per screen as a sideways carousel (swipe,
snap); a pinned strip of column tabs shows and changes the current column.
AC: no horizontal page overflow at 390 px; swipe and tab both change column;
the mentions bell panel opens inside the window (KB-NAV-2).

## 5. Filters and swimlanes

**KB-FLT-1 Primary filters** (always visible, pinned): staff avatars (multi-
select, full names, "Unassigned"), **My tasks**, **Release**. **Secondary**
in a **Filters** menu: Flagged only, Type, Priority, Sprint, Project, Label; the
button shows how many secondary filters are on. The Project filter is kept in the
address (`#staff-kanban?project=<id>`), so a reload or a shared link keeps it. **Search**
sits in the pinned filter bar between **My tasks** and **Release** (23 Nov 2026),
so it stays on screen while the board scrolls, and matches key, title,
description text and labels. (The prototype still shows it in the page header.) **Clear filters** resets all,
the search box included. It shows whenever any filter is on, and a search
counts (26 Nov 2026, G6dtTBUsozoUVjannNcE): typing in the search box shows it at
once, without waiting for another filter change, and the box keeps focus;
emptying the box (its own clear × or deleting the text) hides it again when
nothing else is filtered.

**KB-FLT-1a Dashboard filter** (24 Nov 2026, uAp6fukjDyNxKusotmcQ). A Staff
Kanban count on the console's Dashboard opens the board on exactly that
count's tasks: `#staff-kanban?show=<open|overdue|unassigned|unestimated|waiting>`,
with `&column=<todo|progress|testing>`, `&release=<id>` (the tile's release,
when it counts one) and `&assignee=<email|none>` (one person's row in the
tile's panel). Opening it clears every other filter. Every `show` is open work
only (not done, not an epic, not an archived project's task), by the same rules
the tile counts with (`matchesShow` in `kanban-core.js`): overdue is due before
today, waiting is in Ready for Testing and assigned to the viewer. A chip in
the filter bar ("Dashboard: Overdue") says which one is on, and its × (or
**Clear filters**) removes it; the address keeps it until then. The Dashboard's Staff Kanban
tile, which these counts were on, was removed on 1 Jan 2027 (bu63UpYxBWBmsU6ccXup); the
addresses still work.

**KB-FLT-2 Keep position.** Changing any filter keeps the page's scroll
position (and the phone's current column). A scroll the person makes straight
after the change is theirs and is never put back.

**KB-FLT-3 Desktop fit.** The filter bar stays on one line from 1024 px wide
with the sidebar open, with every filter on.

**KB-FLT-4 Picked staff stand out.** A staff avatar that is switched on as a
filter is drawn about 30% larger than the others (36 px against 28 px) as well
as ringed in the primary colour, at every width, so the active staff filters
can be told apart at a glance. Switching it off returns it to 28 px. KB-C21.

**KB-LANE-1 Swimlanes.** Selecting one or more staff splits the board into one
lane per selected person (Jira's "swimlanes by assignee"), each with a full-
width header (photo, full name, count, remaining effort) that expands or
collapses its row; Expand all / Collapse all. The header of the lane being
scrolled through is pinned under the column headers. Dragging a card into
another person's lane reassigns it. On a phone every lane shows the current
column and swiping changes it for all lanes; collapsing a lane (or Collapse
all) hides its cards on a phone exactly as on a wider screen.

**KB-LANE-2 Staff summary card (28 Nov 2026, 0seqhRRGXpiw2BmEHhor).** Resting
the mouse on a staff member's filter chip or swimlane header (the pinned lane
header too), or reaching it with the keyboard, shows a card under the name with
where their work stands, so nobody has to open their tickets one by one:
- **Counts**: their tickets in Backlog, Ready for Dev, In Progress, Ready for
  Testing and Approved, with tasks and bugs in one column and epics in another
  (epics never inflate the task counts), and the tickets they completed in the
  last 7 days (withdrawn ones are not counted).
- **Recent movement (last 7 days)**: the status changes on their tickets, read
  from each ticket's activity log, newest first ("PH-103 Ready for Dev → In
  Progress", with the time in the viewer's own zone); a ticket sent back from
  testing reads "Needs more work"; completions are included. **Every** move in
  the window is listed, none held back behind a count: a long list scrolls
  inside the card (3 Dec 2026, ViHzTX3AkHfpK2plDBJh; before that five were
  listed and the rest counted, "+ 3 more").
- **Handed over for testing (8 Dec 2026, w2ZoSneLmc6LPd6UZwXf)**: the testing
  hand-off (KB-BOARD-5) gives a ticket to its tester the moment its developer
  moves it into Ready for Testing, so it used to drop off the developer's card
  with every move on it. A ticket a person handed over (they are its remembered
  developer, `previousAssignee`, and someone else holds it) stays on their card
  while it is in Ready for Testing or Approved, and for 7 days after it is
  completed (not when withdrawn): one line under the counts, "Handed over for
  testing" with how many are in testing, approved and completed in the last 7
  days (the line is absent when there are none), and every move on those
  tickets in the window is in Recent movement, marked "with <who holds it
  now>", including the move into Ready for Testing itself and what the tester
  did next. The columns and the ticket count beside the name still say what the
  person holds now, so no ticket is counted on two people's cards; the tester's
  card is unchanged. A ticket sent back returns to its developer (KB-BOARD-5)
  and is then in their columns as before. Someone whose only tickets are handed
  over gets the counts (all zero), the line and the movement, not "No tickets
  assigned".
The card has no stale-tickets list (removed 3 Dec 2026, ViHzTX3AkHfpK2plDBJh:
the last 7 days of movement is what the card is for); it is the counts, the
handed-over line and the movement, nothing else.
Every ticket in the card opens that ticket. Someone with no tickets gets "No
tickets assigned". The card closes when the pointer leaves the name and the
card, on Escape, on any press or click elsewhere, and when a scroll takes the
name off screen (otherwise it moves with the name). It hangs below the name and
never covers it, so a click on the chip or the lane header filters or collapses
as before, and after that click no card opens until the pointer has moved away;
none opens while a card is being dragged.
**On a touch screen (iPad, phones; 29 Nov 2026, StbGVbHCMfr3IpXUb4gS)**, where
there is no hover, a small info icon (the board's (i) tooltip icon, with a
finger-sized hit area) shows on each staff member's swimlane header (the
pinned lane header too), as the last item in the row after the count and the
hours remaining, so it is never under the middle of the header, and beside
each name on the staff filter chips; Unassigned has none. Tapping the icon is the only touch trigger: it opens that person's
card without filtering or collapsing, and tapping it again closes it. Tapping
the rest of the chip or header filters or collapses exactly as before and opens
no card. A ticket in the card opens on a tap; a tap anywhere outside the card
closes it, and so does a scroll that takes the name off screen. The card stays
inside the window in portrait and landscape: below the name, else above it, and
where neither side has room it takes the roomier one and scrolls inside. It
never opens during a drag. The icon shows on any device with a touch input (or
once a finger has touched the page); with a mouse alone it never shows, and
hover and keyboard behave as above.
No new data: the counts come from the cards the board already holds, and the
moves from the activity logs (the newest 30 lines of each of that person's open
tickets, those closed in the last 7 days and those they handed over for
testing, read on the first hover and kept
until that ticket's card changes; where those 30 lines do not reach back the
whole 7 days, the rest of that ticket's log is read too, so no move is left
out). Tested by KB-C41 (mouse)
and KB-C41-touch (tablets in full, phones in part) in
`backlog-tracker/test/ui/staff-kanban.test.mjs` and `staffSummary` in
`backlog-tracker/test/kanban-core.test.mjs`.

**KB-DASH-1 Backlog age summary (30 Dec 2026, cqp6ZaumvREFVwBe88rf).** The
summary the console's Dashboard shows for Staff Kanban, in place of the
estimates one, in the staff summary card's style (KB-LANE-2) but for all staff.
The rules and the HTML are `backlogAge` and `backlogAgeHTML` in
`backlog-tracker/public/js/kanban/kanban-backlog-age.js`; the Dashboard's own
files belong to Backlog Tracker & FAQs. Not shown there: the Staff Kanban tile was removed
before it was connected (bu63UpYxBWBmsU6ccXup), and the company brief has a backlog card.
- **Scope**: every ticket in the Backlog column, whatever its release. Epics
  and an archived project's tickets are left out; an unassigned ticket counts
  under "Unassigned".
- **Age** is the time since the ticket was created. The average is shown
  overall and per staff member, to one decimal ("Under 1 day" below one). Staff
  who hold open tickets but none in Backlog are listed with a dash, never 0
  days. A ticket with no creation date is counted but has no age.
- **Older than 7 days**: strictly more than 7 x 24 hours, listed oldest first
  with the holder, the age, and Flagged or Needs more work (with its reason).
  Each opens its ticket, where it is kept or withdrawn.
- **Staff filter**: one person (or Unassigned) narrows the average, the table
  and the list; All staff brings everyone back.
- **Empty**: "Nothing in Backlog.", with no table and no list.
Tested by `backlog-tracker/test/kanban-backlog-age.test.mjs`.

**KB-DASH-2 Team performance on the Dashboard (1 Jan 2027, 4KYJIIGfndDzP6f1c15D).** Pressing the Shipped
card of the company brief on the console's Dashboard opens a panel with this month's team performance (KB-PERF-1)
first, above what shipped by project (moved there from the removed Staff Kanban tile, bu63UpYxBWBmsU6ccXup). A viewer
without Staff Kanban does not get it, and nothing is read for them.
- **Cards**, one per project (with its lead, or "No lead set") and one per person: rank, tickets passed, passed first
  time with a bar of its share of passed (a dash when none passed), Failed, Scope extended and the five reactions.
- **Same numbers**: `perfSummary` and `byPerf` in `kanban-core.js`, so the counts, who is listed (everyone, at 0 too) and
  their order are the Team performance page's. The month is Australia/Sydney.
- **Open Team performance** opens the page on that month. What the figures mean is in the info tooltip only.
- **Read once** when the Dashboard opens or is refreshed, with no listener, as its other sources are. A failed read says so
  and leaves the rest of the panel alone.
- **How**: `backlog-tracker/public/js/kanban/kanban-dash-perf.js`, handed to the Dashboard by `app.js` as
  `panelExtras.shipped`. The Dashboard's own files belong to Backlog Tracker & FAQs, which gives the panel that slot.
Tested by `backlog-tracker/test/kanban-dash-perf.test.mjs` and KB-DASH-2 in `backlog-tracker/test/ui/staff-kanban.test.mjs`.

## 6. Tasks

**KB-TASK-1 Keys.** Every ticket has a key `PH-<n>`, sequential, never reused.

**KB-TASK-2 Types.** Task, Bug, Epic (no Story). An Epic is an ordinary ticket;
once saved it can be chosen as the **Parent** of any task or bug. So can a task or
bug above the lowest level (KB-TASK-14).

**KB-TASK-3 Core fields** (always on the form): title, description, reporter,
assignee, status, release (fix version), estimate. **Optional fields** (Jira
equivalents): type, priority, sprint, project, due date, time logged, labels, comments,
attachments, parent (an epic, task or subtask; KB-TASK-14), linked tickets, flag. All fields flow into filters
and the release report. **Attachments** (always on the form, KB-SET-1): the
**Attach file** picker takes several files at once — videos (MP4, MOV, WebM…),
PDFs, Excel/CSV, Word and PowerPoint files, images, text files, JSON and zips,
up to 100 MB each (`storage.rules` → `kanban/{key}`). The picker offers those
types (`ATTACHMENT_ACCEPT`, `public/js/item-attachments.js`); a file the
browser gives no type (often `.mov` or `.xlsx`) is typed from its extension,
and anything Storage would refuse (a program, an empty file, over 100 MB) is
refused with a toast before it uploads. Each attachment is listed with an icon
for its kind (video, PDF, spreadsheet, image, document) and stored with its
`contentType`. **Release is optional**: it is never a required field (settings
can't make it so), a ticket created on the form or over MCP (`kanban_create_task`) may have
none, and one can be added later; unreleased tickets still show on the board and in
filters, and appear under "All releases" in the report.

**KB-TASK-4 Flags.** Any ticket can be flagged from its card or its modal (in the modal the Flag button sits on the same line as Priority);
flagged cards are amber with a filled flag.

**KB-TASK-5 Linked tickets.** Typed links (blocks, is blocked by, relates to,
duplicates, is duplicated by) to any other ticket. A link shows on both
tickets, with the reverse type (blocks ↔ is blocked by, duplicates ↔ is
duplicated by, relates to ↔ relates to), and removing it from either ticket
removes both. AC: linking A "blocks" B makes B read "is blocked by A"; removing
it from B clears it from A; a ticket can't be linked to itself. Stored on both
tickets, written in one batch (§12).

**KB-TASK-5b Cross-board dependencies (13 Dec 2026, ticket yrjTyVBTfy09asCsoxqN).**
A "blocks" / "is blocked by" link may name an **Agent Board ticket** (its
20-character id, pasted into the link search) as well as a PH key; the other
link types take PH keys only. An Agent Board ticket's "Builds after" list
(`dependsOnItemIds`) may name a PH key. Both tickets carry the link: "PH-3 is
blocked by X" is `{is blocked by, X}` on PH-3 and `PH-3` in X's
`kanbanBlocks`; "X builds after PH-3" is `PH-3` in X's `dependsOnItemIds` and
`{blocks, X}` on PH-3. Whichever side is written first, the server writes the
other (`backlog-tracker/functions/kanban-deps.js`).
- **Delivered** means an Agent Board ticket reaches Merged to Main (Live) (or is
  archived after merging), and a Staff Kanban ticket reaches Completed. A
  withdrawn, removed or unmerged-archived blocker no longer blocks but is not
  delivered.
- **Locked.** A ticket with an open blocker (on either board, same-board links
  included) is locked: it can stay in Backlog or Ready for Dev, or be withdrawn,
  but a move to In Progress, Ready for Testing, Approved or Completed is refused
  with the blocker named ("PH-343 is locked until its blocker is delivered:
  waiting on D6vf… (Agent Board: …, Backlog)"). The board refuses it (drag and
  the modal's status), `firestore.rules` refuses it for any browser write, and
  `kanban_move_task` refuses it over MCP. The parent roll-up (KB-TASK-14) does
  not move a locked parent either: when all its children are done it stays
  where it is, with an activity line (and a toast on the page;
  `kanban_move_task` lists it in `parentsLocked`). The rules read the lock from
  `kanbanLocks/{PH-n}.locked` alone, which the server works out with any
  admin's unlock folded in, so an unlock written on the ticket never lets a
  move past a blocker the server has not yet cleared it for.
- **Shown on both cards.** A locked card shows a padlock naming its first
  blocker (hover: all of them). The ticket's **Dependencies** panel lists
  **Waiting on** and **Blocks**, each with its board, title, column and a link
  that opens it; a link row to an Agent Board ticket shows that ticket's title
  and column. On the Agent Board, a ticket waiting on a Kanban ticket shows
  "After: PH-n title · Staff Kanban · column" (or the held "Waiting for" flag)
  and one a Kanban ticket waits on shows "Blocks: PH-n …", in every Group by
  (Project, Epic, Release). Agent Board tickets are their owners' own, so the
  Kanban side reads them through `kanbanLocks/{PH-n}` (server-written).
- **Auto-unlock and notify.** When the last blocker is delivered the lock lifts
  by itself, a line is added to the ticket's history, and its assignee gets a
  notification: "PH-343 is ready to start: its blocker is live" (or "… is done"
  for a Kanban blocker; "unlocked: its blocker was withdrawn or removed, not
  delivered" when it never delivered).
- **Agent tickets are held.** An Agent Board ticket waiting on an open Kanban
  ticket is held from build exactly like a waiting-on-dependency hold (Ready for
  Dev / `send_to_build`), and the automation releases it and starts its build
  when the Kanban ticket is Completed. The hold between two Agent Board tickets
  is unchanged (released at Ready for Testing).
- **Admin override.** An admin can **Unlock…** a locked ticket with a short
  reason (`lockOverride {by, at, reason, blockers}`), logged in its activity
  ("unlocked by an admin: …"). It covers the blockers open at that moment: a new
  blocker locks it again, and the server clears it once none are open. Only an
  admin may set it (rules).
AC: link PH-343 "is blocked by" an Agent Board ticket → both cards show it and
PH-343 shows the padlock; moving PH-343 to In Progress is refused naming the
blocker; the agent ticket reaching Merged to Main unlocks PH-343 and notifies its
assignee; an agent ticket building after a Kanban ticket in Backlog is held by
`send_to_build` and released when that ticket is Completed; an admin's unlock is
logged with its reason.

**KB-TASK-12 Acceptance criteria.** A ticket has a checklist of up to 50
acceptance criteria, each `{id, text, done}` with the text 1 to 500 characters,
so a generated page epic can list the fields, states, validation rules and API
calls its artifact shows. The task modal has an **Acceptance criteria** section
under the description (on new and existing tickets) where a member adds, edits,
removes, reorders (up / down) and ticks items; on an existing ticket each change
is saved at once, in a transaction against the latest copy (two people ticking
different items never overwrite each other), and writes its own activity line
(added / edited / removed / ticked / unticked / moved); on a new ticket the list
is saved with Create. The card shows **AC n/m** when there are any. Over MCP
`kanban_create_task` and `kanban_update_task` take `acceptanceCriteria` as an
array of strings or `{text, done}` (an update replaces the list; an item whose
text is unchanged keeps its id and state), `kanban_get_task` returns the items
with their ids, and `kanban_check_criteria` (`key`, `ids`, `done`) ticks or
unticks items without resending the list. 51 items or a 501-character item are
refused over MCP and by `firestore.rules` for a direct write. An open modal
follows a change made elsewhere without a reload. *Storage:* the rules cannot
loop and cap an operation at 1000 expressions, and a list of 50 maps checked
item by item exceeded that, so the checklist is stored as a list of strings
`<8-char id>\t<0|1>\t<text>` that the rules check whole (count, the shape of
every line, the 500-character limit); the page, MCP and tests see
`{id, text, done}` through `decodeCriteria`, and a direct write of objects is
refused. The card carries the counts only (`acTotal`, `acDone`), never the text.

**KB-TASK-12a Approval tickets (14 Dec 2026, ticket uTgCKSNOnAJTZsgMSCex).** A
ticket that asks a person to approve content (the weekly blog, LinkedIn and
video approvals) is an **approval ticket** when it carries the label
`approval`, or, for tickets filed before the label, its title starts with
"Approve" (`isApprovalTicket` in `kanban-core.js`). Agents filing one should add
the label.
- **Links open in one click.** In a ticket's description and comments as shown,
  every web link opens its item in a new tab (`target=_blank`, `rel=noopener
  noreferrer`), and an address typed or pasted as plain text is shown as a link
  (`KBEditor.linkify`; the stored description is unchanged). This applies to
  every ticket, not only approval tickets.
- **One Approve button** sits under the description in an **Approval** section,
  in place of ticking each box. It ticks every approval criterion at once (a
  criterion whose text names an approval, "Video approved"; when none does,
  every criterion), in one transaction with the activity line "approved this
  ticket: …", and adds the comment "Approved: …". When no criterion is left open
  the ticket moves to **Completed**, which releases every Agent Board ticket
  waiting on it (KB-TASK-5b: the automation starts a build held on a Kanban
  ticket once it is Completed). A criterion that is a later step ("Posted on
  LinkedIn after the blog post is live") is left for whoever does it, the
  ticket stays open, and the section reads "Approved · still to do: …". Once
  approved the button is gone.
- **Approve waits for the content.** While the ticket is locked (it is blocked by
  a ticket not yet delivered, KB-TASK-5b) Approve is disabled and the section
  says what it waits for; the links and Request changes stay available.
- **Request changes** is a link (AI gradient) that opens a new Claude chat
  (`https://claude.ai/new?q=…`) already holding the ticket's key, title and link,
  the items to approve, the description's links, and the Agent Board tickets it
  waits on and releases, with instructions: read the ticket (`kanban_get_task`),
  ask what to change, write the feedback on the ticket (`kanban_comment`,
  "Changes requested: …"), record it as rework on each Agent Board ticket that
  produces the content (`add_item_comment`, and `fail_testing` when it is in
  Ready for Testing), and leave the ticket open and unapproved so it comes back
  for approval. The chat needs the PH Agent Console connector to write back.
- A withdrawn approval ticket shows no Approve or Request changes.

**KB-TASK-12b The Answer Engine's review ticket (22 Dec 2026, ticket
xwMyb9PcQ5lrsIhMBCTz).** One ticket, raised, updated and closed by the server
(`backlog-tracker/functions/site-questions-review.js`), asks the account owner to
decide every Answer Engine question held for them. It carries `questionReview` and
the label `question-bank`, and is not an approval ticket (KB-TASK-12a).
- While it is open, a **Questions held for you** section takes the place of the
  description: each question, live from the bank, with its proposed answer, what
  changed, why it is held, the fact check, sources, page and a link to it in
  Support › Answer Engine (`backlog-tracker/public/js/question-review.js`). Once
  closed it shows its description, as any ticket does.
- Every question starts switched on. **One button** approves the lot; a question
  can be switched off (it stays held, on this ticket) or sent back with a comment.
  Only the account owner has these controls; anyone else sees the list.
- Moving, editing or closing the ticket approves nothing. Closed while questions
  are still held, a new one is raised.
- The deadline is 2 working days (Sydney) after the oldest question still on it
  was added.
- The rules are in `backlog-tracker/REQUIREMENTS.md`, "Support: Answer Engine",
  "The one review ticket". Tests: TC-QR1 and TC-QR2 in
  `backlog-tracker/test/ui/staff-kanban.test.mjs`.

**KB-TASK-13 Save only when something changed.** On an existing ticket the
modal's **Save** button is disabled until a field on the page differs from what
was loaded (title, description, any detail field, labels, links, attachments,
the flag, or text typed in the comment box); changing a value back turns it off
again. The same holds for **Save** on a comment being edited. A new ticket's
Create button is unaffected. AC: open a ticket, Save is disabled; edit the title,
it is enabled; restore the title, it is disabled; TC-69.

**KB-TASK-14 Ticket hierarchy: four levels.** Tickets nest up to four levels:
**Epic > Task > Subtask > Sub-subtask**. Typical use: an epic split into one task
per discipline (front end, back end, marketing / website / FAQs), each with its own
owner, each broken down further. Agent Board tickets attach below the lowest Staff
Kanban level (five levels in all); the cap enforced here is four.
- The parent is the ticket's `epic` field (the key of the ticket above; stored
  tickets need no change). An epic is always at the top level. A ticket's level is
  1 + its parent's; a top-level task, bug or epic is level 1, and a level is named
  by its depth (2 Task, 3 Subtask, 4 Sub-subtask).
- Every ticket above the lowest level lists its children like an epic does
  (KB-TASK-7), with **Add task** on an epic, **Add subtask** on a task, **Add
  sub-subtask** on a subtask, **Add bug** and **Add an existing ticket**; the block
  shows "Level n of 4 · <name>". A sub-subtask shows "A sub-subtask is the lowest
  level, so it can't have child tickets" and has no Add buttons.
- **A fifth level is refused** everywhere: the Parent menu and the picker only offer
  tickets it fits under; saving a parent that would make five levels (counting the
  tickets already under the ticket being moved), or a loop, is refused with the
  reason on the Parent field. The MCP tools refuse the same (`kanban_create_task`,
  `kanban_update_task`, `kanban_create_tasks` through refs and existing parents).
- **Progress rolls up**: each parent's card and modal show its children done of its
  children (withdrawn left out). A child counts as done when it is completed, or
  when it is a parent whose own children are all done and it has moved on to Ready
  for Testing or beyond.
- **Parent automation**: when a ticket's status changes (drag, the Status menu or
  `kanban_move_task`), each parent above it still in Backlog, Ready for Dev or In
  Progress whose children are now all done moves to **Ready for Testing** by itself,
  and its parent in turn. The move is logged on the parent ("… · all its child
  tickets are done"); its designated tester, if any, takes it; otherwise the assignee
  is unchanged. `kanban_move_task` returns the keys it moved (`parentsMovedToTesting`) and any locked parent it left in place (`parentsLocked`, KB-TASK-5b).
  A parent already in testing or beyond is left alone.
- `kanban_get_task` returns `level`, `levelName` and the children of any ticket.
AC: create epic > task > subtask > sub-subtask; a fifth level is blocked; complete
the leaf and each parent moves to Ready for Testing, with n/m done at every level;
TC-70, `kanban-mcp.test.js` and `kanban-core.test.mjs`.

**KB-AGENT-1 Send to Agent.** A ticket's assignee (its owner) splits it into one or
more agent tickets on the Agent Board (ticket VlBatzRVbPt6heAEp5mu, 15 Nov 2026).
- **Who:** only the ticket's assignee, while it is open. Anyone else, a viewer, or
  a closed ticket sees no **Send to Agent** button, and the server refuses them too
  (`POST /mcp/kanban/send-to-agent` checks the signed-in member against the assignee).
- **Propose:** the modal's **Agent tickets** section has **Send to Agent**. Claude
  (`functions/kanban-agent.js`, Claude Opus, structured output) proposes the split:
  one to ten agent tickets, each a title, a description and acceptance criteria. With
  no API key, or when the call fails, the proposal is the ticket itself as one agent
  ticket (its title, description text and acceptance criteria).
- **Edit and confirm:** the owner picks the Agent Board project (the ticket's own
  Project when it has one and it is open), edits every title, description and
  acceptance-criteria list (one per line), adds or removes agent tickets (at most
  ten at a time), and **Create N agent tickets** files them.
- **What is filed:** each agent ticket goes to that project's Backlog with its title,
  a description in the Agent Board's four intake sections (Outcome = description and
  acceptance criteria; Test steps = one check per criterion; Spec reference = this
  ticket and its address), `ownerEmail` = the owner (so it fires only on the owner's
  own Claude Routine; Agent Board → "Agent tickets fire under their owner's own
  Claude account"), `kanbanKey` = this ticket's key and `createdVia: "send-to-agent"`.
  This ticket gets one activity line ("sent to agent: 3 agent tickets on …").
- **Links both ways:** this ticket lists its agent tickets (`agentTickets`), each with
  its live Agent Board status and a link to its card, under "x of y done" with a
  progress bar; its board card shows a `smart_toy` chip "x/y". Each agent ticket's
  card on the Agent Board shows a chip with this ticket's key that opens it.
- **Built and the roll-up:** an agent ticket counts as done once it reaches Ready for
  Testing on the Agent Board, or anything after it, **and** the pipeline has stamped it
  (`deployCommit`, `mergeCommit` or `testVersion`, which only the automation can write):
  a status alone is not proof, since an editor can write one from a browser
  (`agentBuilt` in `kanban-core.js`). An archived one counts only with a `mergeCommit`
  or `deployCommit`, and the automatic move needs every linked ticket to still exist.
  A trigger on `backlogItems`
  (`kanbanAgentRollup`) recounts `agentDone` / `agentTotal` whenever a linked agent
  ticket changes status or is deleted, and when every one is built it moves this
  ticket to **Ready for Testing** (if it is still in Backlog, Ready for Dev or In
  Progress) as its owner, through `kanban_move_task`: the testing hand-off, the
  activity line ("all 3 agent tickets are built on the Agent Board") and the parent
  automation of KB-TASK-14 follow as for any move. An agent ticket sent back later
  lowers the count; the ticket stays where it is.
- **Security:** `agentTickets`, `agentTotal` and `agentDone` are written by the server
  only (`firestore.rules`: a page may not change them on a ticket or a card).
  `kanbanKey` on an agent ticket is informational; the roll-up reads only the Kanban
  ticket's own `agentTickets`.
- **Send to my agents (ticket 4SbS1vrXg5hYJRdVUNCt, 1 Dec 2026).** The button reads
  **Send to my agents**: the agent tickets are the assignee's own work on their own agent
  board. On top of the fields above, each agent ticket the server files carries:
  - `boardOwnerEmail` = the assignee (as well as `ownerEmail`), so it sits on their own
    agent board and fires only under their own Claude Routine (Agent Board → "Personal
    agent boards: group by, staff-raised tickets"). Their agents read the whole project
    but build only their own tickets (owner scoping).
  - `epicKey` = the epic above this ticket (its own key when it is an epic), walking up
    through parent tickets; left out when there is none. The Agent Board's Epic view
    groups the ticket in that epic's lane.
  - The parent's context in its **Outcome**: "From Staff Kanban ticket PH-n …" with this
    ticket's description (left out when the agent ticket's description already is it), and
    "Attachments on PH-n" listing each attachment's name and link; also as
    `kanbanAttachments [{name, url, path, contentType}]` (at most 20, https links only).
    Cut to fit the board's description limit, keeping the links.
  - **Model guidance**: the model classifier (`functions/model-suggest.js`) scores the
    agent ticket with the parent's text in it and the server writes `model`,
    `modelSuggested` and `modelAuto: true` when it files it, so security-sensitive work
    (and anything else the classifier marks) is filed **Advanced** (Claude Opus) from
    the start. A person can still change the model on the card.
  - **MCP:** `kanban_send_to_my_agents` {`key`, `projectId`?, `tickets`?, `dryRun`?} is
    the button's equivalent for a member's own agent. Only the ticket's assignee, while
    it is open. A dry run by default: it returns the proposed split (Claude's, or the
    ticket itself) and the project, and files nothing (`alreadySent` says how many agent
    tickets it already has). `dryRun: false` files `tickets` (or the proposal as it
    stands) exactly as the button does.
- **Agent status roll-up (ticket YXmH8Ps10jL63duvdscx, 1 Dec 2026).** Everyone who can
  open the Kanban ticket sees the progress of its agent work there, while the agent
  boards themselves stay personal. The modal's **Agent tickets** panel shows, for each
  linked agent ticket, live from the Agent Board: its title (a link to its card), its
  project, its **pipeline column** (Backlog, Ready for Testing, Approved for
  Deployment, Merged to Main (Live), Archived, or "Removed"), its **owner** (the agent
  board it sits on), whether it is **blocked** ("Waiting on an answer", "Waiting on
  another ticket", "Needs Claude Opus", "Tools missing", else "Blocked", with the
  flag's note) and its **last failure reason** (`lastFailureReason.text`, the category
  on hover). The panel is read-only for everyone (only the assignee also has **Send to
  my agents**) and writes nothing. The rows come from `agentRollupRows` /
  `agentRollupSummary` in `kanban-core.js`.
  - **Where the panel reads them.** Agent boards are personal (`firestore.rules` let
    only an agent ticket's owner, its routed approver or an admin read it), so the
    server keeps a read-only summary at `kanbanTasks/{key}/agentRollup/status`
    (`{total, done, linked, allBuilt, tickets[]}`, each ticket's id, project, title,
    status, column, owner, built, removed, blocked and last failure only). The
    `kanbanAgentRollup` trigger (`recountAgentTickets` in `functions/kanban-agent.js`)
    rebuilds it whenever a linked agent ticket's status, title, owner, blocked flag or
    last failure changes, or the ticket is deleted, and writes it only when it changed.
    Every board reader may read it; no browser may write it. The panel listens to it,
    so it updates without a reload; a ticket whose summary has not been written yet (sent
    before the roll-up) falls back to reading the agent tickets directly, which works
    for their owner and admins, until its next agent ticket change.
  - The automatic move is unchanged: when every linked agent ticket is built, the
    Kanban ticket moves to Ready for Testing as its owner (see "Built and the roll-up").
  - **MCP:** `kanban_get_task` returns `agentRollup` `{total, done, linked, allBuilt,
    tickets: [{id, projectId, projectName, title, status, column, built, removed, owner,
    ownerName, blocked: {reason, label, note} | null, lastFailureReason: {category, text,
    at} | null}]}` (at most 50), or `null` for a ticket with no agent tickets; any member
    who can read the ticket gets it, viewers included.
AC: as the owner, Send to Agent, edit the proposed split into 3, confirm; the three
are in the project's Backlog with the owner, each linking back, and this ticket lists
them with "0 of 3 done"; a non-owner has no Send to Agent; build all 3 and this ticket
moves to Ready for Testing by itself. Another member opens the ticket and sees each
agent ticket's column, owner, blocked state and last failure reason, read-only, updating
live. TC-71, TC-72, `kanban-mcp.test.js` ("send to agent: …", "agent status roll-up: …")
and `kanban-core.test.mjs`.

**KB-CTX Agent context, short comments and active work (22 Dec 2026, ticket
R5nDyepqJ5b6v34kp4X2).** Agents keep a ticket's full working context in one file
and people read short comments, the same way as on the Agent Board: the same file,
storage rules and MCP tools (`backlog-tracker/functions/ticket-context.js`), under
this ticket's key. What only this board needs is in `functions/kanban-context.js`.
- **KB-CTX-1 One file per ticket.** A **Current state**, rewritten each session
  (what is being done, decisions, what is left), and a dated, append-only
  **History**, where a replaced current state is kept. Agents read and write it by
  key with `get_ticket_context`, `set_ticket_state` and `append_ticket_context`
  (`itemId`: `PH-12`). Any editor may write it and any member may read it, as for
  the ticket.
- **KB-CTX-2 Short comments.** A comment sent over MCP (`kanban_comment`,
  `kanban_edit_comment`), or written by the automation account, is at most 2 lines
  and 160 characters. A longer one is not refused: the ticket shows a short version
  and its full text goes to the History in the same write. Mentions notify as
  before. A comment a person types or dictates on the board is never changed.
- **KB-CTX-3 Where it stands.** One or two lines above the comments say where the
  ticket is and what happens next ("In Progress, with Lê Quang Huy. 1 of 3 agent
  tickets built." / "Next: …"), worked out from the saved ticket, its lock and its
  Needs more work stamp (`kanbanStanding`), so they are never out of date.
  `kanban_get_task` returns them as `standing`.
- **KB-CTX-4 Reviewable, not shown.** A saved ticket's header has a **⋮** menu with
  **View agent context**: the file, read-only, over the ticket, history folded. It
  is read only when opened, and nothing else on the ticket or the board shows it.
- **KB-CTX-5 Active work in one call.** `kanban_active_context` returns each of a
  person's assigned tickets in **In Progress**, then in **Ready for Dev**, in the
  board's order, with its current state (a ticket with none yet: the start of its
  description). Backlog tickets are left out: the person has not checked them yet.
  Yours by default; only an admin may ask for another person's. This limits the
  call, not who can read a ticket.
- **KB-CTX-6 Sent to agents.** Each agent ticket made from this one starts with
  this ticket's current state (when it has one) as its own, and this ticket's
  History links to them. When an agent ticket this one lists goes live, its final
  summary is added to this ticket's History, once.
- **KB-CTX-7 Closing.** Completed or Withdrawn writes a final summary (what it was
  for, criteria, agent tickets, the last current state) as the current state and
  closes the file: the write tools refuse. Moving the ticket out of that column
  opens it again.
AC: a member with tickets in Backlog, Ready for Dev and In Progress gets the last two,
In Progress first; a colleague's is refused, an admin's request answered; a long
comment over MCP shows two lines and is whole in the History; ⋮ → View agent context
opens it read-only; a completed ticket's file is closed and a reopened one's is open.
KB-C43, `kanban-mcp.test.js` ("context: …", "active context: …"),
`kanban-core.test.mjs` (kanbanStanding) and `kanban-rules.test.js`.

**KB-TASK-6 Ticket search picker.** Wherever a ticket is chosen (linked
tickets, adding an existing ticket to an epic) the user types a number (`36`,
`PH-36`) or words from the title or description; results rank exact key, key
prefix, title prefix, title words, description words (with a highlighted
snippet), show at most 50 with a "keep typing" note, and support arrow keys +
Enter. Production: server-side search, so it works with millions of tickets.

**KB-TASK-7 Epics.** An epic's modal lists its children (status, flag,
assignee, remove ×) with **Add task**, **Add bug** and **Add an existing
ticket**. Adding a child saves the epic first (creating a new one), opens the
child with the epic, release, sprint and labels prefilled, and returns to the
epic afterwards. Deleting an epic unlinks its children. Changing an epic's type
keeps them (any ticket above the lowest level can have children, KB-TASK-14).

## 7. Create / edit modal

**KB-VIEW-1 An existing ticket opens for reading (console build, 19 Nov 2026).**
Creating a ticket is unchanged (KB-MOD-1). Opening one that exists is for
reviewing it and commenting, so its details are read-only until asked for:
- The **title**, **description**, **acceptance criteria** and **linked tickets**
  read as text. Each has an
  **edit icon** (pencil; "Edit title", "Edit description", "Edit acceptance
  criteria", "Edit linked tickets") that turns it into its form,
  with the cursor in it. A field opened for editing stays open until the ticket is
  closed; the next time the ticket opens it reads again. Save, Cancel and "Save
  only when something changed" (KB-TASK-13) are as before, and a save that finds a
  problem in a field opens that field.
- A long description is cut short (about seven lines) with **Show more** /
  **Show less**.
- Read-only acceptance criteria can still be **ticked** (a tester's job, saved at
  once as before); rewording, moving, removing and adding wait for the edit icon.
- Child tickets, agent tickets and attachments are lists with their own actions
  and are unchanged. Fields hidden by settings stay under "N more fields".
- The **details column** is always its form for an editor (KB-VIEW-3).
- A viewer reads the same view with no edit icons, the details column included
  (one line per field).
AC: + New task shows the creation form as before; open PH-20: the title and
description are text, their fields are not on show, the details column's Status,
Assignee and Priority are ready to change, the Comments tab is
selected and the comment box is ready; press the edit icon on the description: the
editor opens, and Save writes the change. KB-C35.

**KB-VIEW-3 The details column is always editable (console build, 23 Nov 2026).**
Status, assignee and the other fields down the right of an existing ticket
(priority, type, parent, people, release, estimate, time logged, sprint, project,
due date, labels) change often, so for anyone who can edit they are always their
form: no "Edit details" icon and no reading view of them. A change is written by
**Save** as before (KB-TASK-13: Save is enabled once something has changed), and
Cancel leaves the ticket as it was. A viewer still reads the column as text. The
title, description, acceptance criteria and linked tickets still open for reading
(KB-VIEW-1).
AC: open PH-20 as an editor: Status, Assignee and Priority show as their controls
with the ticket's values and there is no "Edit details" icon; change Priority and
Save: it is stored, and reopened the column is still its form; as a viewer the
column reads as text. KB-C35, KB-C36.

**KB-VIEW-2 Comments and History tabs.** Under the details an existing ticket has
two tabs, **Comments** (selected whenever a ticket opens, with the number of
comments) and **History** (`role="tablist"`; Left / Right / Home / End move
between them). Comments holds the thread, oldest first, and the box to add a
comment with its mic; it no longer mixes activity lines into the thread.

**KB-HIST-1 History.** The ticket's audit trail, newest first, each line with
who did it and when **in the reader's own time zone**: when it was opened and by
whom, every column move, every reassignment and hand-off (to a tester, back to the
developer; a line that only names who took the ticket also says who had it
before, "assigned to Linh (from Huy)"), every field change with its old and new
value, criteria ticked or edited, links, flags, and comments edited or deleted.
Above it, the figures read from the same trail: **Time open** (opened until now,
or until it was completed or withdrawn), **Handoffs** (how many times it changed
hands), **Column moves**, **Edits** (every other change), and the **time spent in
each column** so far. The trail is the `activity` log the board and the MCP tools
already write (§12); nothing new is stored. `parseActivity`, `ticketHistory` and
`fmtAge` in `kanban-core.js` read it. A ticket moved before this shipped has the
same lines, so its figures are complete; the time open of a ticket closed without
a `closedAt` runs to its last move into Completed / Withdrawn.
AC: reassign PH-20 and move it to another column, open History: both are at the
top with who and when, Handoffs and Column moves are each one higher, and Time
open reads the ticket's age. KB-C36, `kanban-core.test.mjs`.

**KB-VOICE-1 Voice comments tag the people named.** The comment box's mic
(KB-MOD-4) dictates a comment. When the dictation stops (or Add comment is
pressed while it is still listening), the words heard are matched against the
staff list and the **staff pronunciation list** (KB-NAME-1) and each name that is
certain becomes a proper **@mention** of that person, the chip a typed @ makes, so
they are notified when the comment is added exactly as for a typed mention.
- **Where it is matched:** `POST /mcp/kanban/voice-mentions` (`functions/kanban.js`,
  editors only, 120 calls per ten minutes from one address). Only the server holds the pronunciations;
  the answer is the same text in segments (plain text, a tag with the person's
  address and full name, or an uncertain name with up to three people offered) and
  never carries a pronunciation. If the server doesn't answer within 5 seconds the
  page matches against the names it shows (full name and short name, no
  pronunciations). The shared matcher is `matchSpokenNames` in `kanban-core.js`.
- **What counts as certain:** a full name; a short or first name, with or without
  its accents ("Duong" for Dương), that belongs to one person; a pronunciation
  sound-alike ("Zuong"). A name or sound-alike that is also an everyday word
  ("Rob", "Took", "Will") is tagged only when the sentence says a person is meant:
  a word before it (ask, tell, tag, mention, ping, cc, thanks, hi, "at"), another
  name just before it, a capital the recogniser gave it mid-sentence, or opening
  a sentence followed by "please", "can", "could"… Otherwise it is left as text and
  not offered ("I took the bus" tags nobody). The speaker is never tagged by
  their own name.
- **When it is not certain:** two people share the name, or a word said where a
  name is expected is one slip from a name ("Zoung"): the words stay as heard and
  the closest people are offered beside the box (**Tag <full name>**, or × to
  leave it as written). Nobody is tagged by a guess.
- **Checked before it is posted:** nothing is posted by the mic. The transcript
  stays in the box with a line under it ("Added by voice. Check the words before
  you add the comment · tagged <names>.") and can be typed over (KB-MOD-4b) before
  **Add comment**. Text typed over a dictation is left exactly as typed.
- **And after:** a dictated comment is stored with `via: "voice"`, shows a small
  mic beside its time, and like every comment has its author's **Edit** button
  (KB-MOD-3) so a mis-heard word is corrected in place.
AC: dictate "ask Zuong to check the preview" on PH-20 (Zuong being a member's
recorded pronunciation): the box reads "Ask @<their full name> to check the
preview", untouched until Add comment; adding it writes their address in the
comment's `mentions` (the notification trigger's input). KB-C37,
`kanban-mcp.test.js` ("/mcp/kanban/voice-mentions"), `kanban-core.test.mjs`.

**KB-MOD-1 New task.** Always starts in Backlog (no Status field, no
Comments), **at the top of Backlog** (23 Nov 2026: its rank is the lowest in
Backlog minus 10; since KB-BOARD-3a it is drawn at the top of its priority, so
above every Backlog ticket of the same or a lower priority), so it is among the 25 cards Backlog draws first (§13) and
shows on the unfiltered board as soon as it is created; a ticket ranked at the
bottom of a long Backlog was behind "Show more" and looked missing. Every
create path does the same: the board's form and `kanban_create_task`,
`kanban_create_tasks` (the batch above the old top, in its own order) and
`kanban_create_contract_ticket`. A move into a column still goes to its end. The heading and primary button follow the type: **Create task**,
**Raise bug**, **Create epic**. Right-hand details column order: Priority,
Type, Parent epic, Assignee, Reporter, Release, Estimate, Time logged (then
any other shown optional fields). When editing, Status sits directly under
Type, above Parent epic and Assignee (26 Nov 2026; it used to be last).

**Open the new ticket from its confirmation (19 Nov 2026).** The "PH-n created
in Backlog" toast (also its "· added to <epic>" and "· <names> notified" forms)
is a button with **Open**: a click or tap opens the new ticket, so a forgotten
assignee, date or label is one click away without searching. It shows for 8
seconds (other toasts 3.6) and does not go while the pointer or keyboard focus
rests on it. While a ticket dialog is open the toast hides **Open** and lets
taps through to the form beneath it; a ticket with unsaved changes is never
closed by it. Every other toast is plain text.
AC: create a ticket; the toast is still there after 4.5 s; click it and the
ticket opens. Case KB-C30.

**KB-MOD-2 Voice first.** One **Record task** button captures speech (live
transcript, timer, red stop state, keeps listening through pauses until
stopped). On stop, an agent writes the title and description and sets
priority, type, assignee, release, estimate, due date, sprint, labels, parent
epic and flag when mentioned; filled fields are marked "Agent" for checking.
**Fill in the ticket from this description** does the same for typed text.
Clear errors for blocked/missing microphone or unsupported browser.
Production: the transcript goes to Claude (`claude-opus-5-5`, structured JSON,
low effort) through `POST /mcp/kanban/agent-fill` (`functions/kanban.js`); until
the `ANTHROPIC_API_KEY` repo secret is set, and whenever Claude doesn't answer,
the page uses the local stand-in (`agentDraft()` in `kanban-core.js`), as the
prototype does.

**KB-MOD-3 Rich text.** Description uses the Help Centre article editor's
toolbar (Quill 1.3.7): headings H1–H4, bold/italic/underline/strike,
alignment, lists, quote, inline code, code block, Note/Important/Warning
callouts, link, image (with alt text), video, tables with row/column controls,
clear formatting. Plus: **@mentions** of staff (notified when the ticket or comment is saved, by the notification trigger), **URLs that
link themselves**, **screenshots** (the toolbar's image button opens the computer's file picker at once and
what is chosen is inserted where the cursor was, several at a time, each with its file name as alt text, with no
dialog in between; Shift-click opens the dialog for an image by link; or paste or drop; downscaled to ≤1400 px and held in
Storage, the description carrying their download URL — never a `data:` URI, so
a ticket doesn't fill its size limit and no listener downloads a picture), and
**screen recording** (record button → playable video). Comments use a compact
version of the same editor. Stored HTML is sanitised (DOMPurify) when shown.
**Code blocks wrap and copy (13 Dec 2026).** A code block (`pre`) shown in a ticket's description or a comment keeps its line breaks and spacing but wraps every long line inside the panel, breaking long words and links where needed (`white-space: pre-wrap; overflow-wrap: anywhere`): nothing runs past the panel's edge or under the Details column, and the block never scrolls sideways, at phone and desktop widths alike. Each block has a small **Copy** button in its top right corner that copies the block's whole text, line breaks included, in one click ("Copied" for a moment after). Reported with PH-334, whose prompt ran off the panel in one line.
**Editing and deleting comments.** Each comment shows its author an **Edit** button (pencil) and its author (and an admin) a **⋮** menu: **Edit** (author only, either route) opens the same compact editor inline and the saved comment carries an "edited" label, whether it was typed or added by voice (KB-VOICE-1); **Delete** asks in the console's own confirm modal, removes the comment and takes one off `commentCount` (ticket and card). Nobody edits another person's comment; an admin deletes anyone's. **A comment is its author's whichever of their addresses wrote it** (KB-PPL-3, fixed 19 Nov 2026): a comment a member's agent adds over MCP, by voice or otherwise, is stored under their canonical address, and signed in to the board with their second address they could not edit it (no Edit was offered, and the rules refused). The page, `kanban_edit_comment` / `kanban_delete_comment` and `firestore.rules` (`kanbanAuthorIsCaller`: the same address, the caller's `aliasOf` claim, or `consoleConfig/identity.personAliases`) now all compare the person. People newly @mentioned by an edit are notified, those it already named are not. Both are written to the activity log ("edited a comment", "deleted a comment"), which is the ticket's History (KB-HIST-1). Rules: a comment's words are updated only by its author and only `html`, `text`, `mentions` and `editedAt` (its reactions have their own rule, KB-MOD-3b); deleted by its author or an admin. Over MCP: `kanban_edit_comment` and `kanban_delete_comment` (KB-MCP-1).

**KB-MOD-3b Reactions on tickets and comments (29 Dec 2026; on the ticket itself, and five of them, 1 Jan 2027).** Under the
ticket's title, and under each comment in the Comments tab, are five buttons: **Like** (`thumb_up`), **Rocket**
(`rocket_launch`), **Lightning** (`bolt`, fast turnaround), **Speech bubble** (`chat_bubble`, great communication) and
**Lightbulb** (`lightbulb`, improved beyond the ask). One press adds the reader's own reaction, with no comment needed, a
second takes it back; a person may give any of them, on any ticket and anyone's comment including their own. Staff Kanban
only, not the Agent Board. They are counted each month (KB-PERF-1).
- **What shows:** a count when above zero, and a filled, tinted button (`aria-pressed`) when the reader has given it.
  Resting on a button, reaching it by keyboard or tapping it names who gave it, by full name (KB-PPL-1); the names are
  also in its accessible name ("Like, 2: Lê Quang Huy, Rob"). The last three also say what they mean. At least 44 px on a touch screen.
- **Who:** any editor or admin. A viewer sees the reactions there are, with who gave them, and can't add one; a kind
  nobody has given isn't shown to them.
- **One each:** a person has at most one of each kind on a ticket or comment, whichever of their addresses they are signed in with
  (KB-PPL-3). Stored on the ticket (`kanbanTasks`, not its card) or comment as `reactions: { like: [address], rocket: [address], lightning, speech, lightbulb }` under the canonical address
  and written one address at a time (`arrayUnion` / `arrayRemove`), so two people reacting at once are both kept.
  `firestore.rules` (`kanbanReactionsOk`) allows only the caller's own reaction, only these five kinds, and nothing else
  in the same write.
- **Not an edit:** no "edited" label, no change to the ticket's updated time or comment count, no History line and no
  notification (`commentEdited` in `functions/kanban-notify.js` stops before it reads anything).
- **Live:** another person's reaction appears without a reload and changes only the buttons, so a comment being typed or
  edited, the cursor and the keyboard focus are left alone. A reaction the server refuses is said so and isn't shown.
- Editing a comment keeps its reactions; deleting it removes them.
- **Agents** read them: `kanban_get_task` returns `reactions` on each comment. No tool adds one.
Tested by KB-C44 (`docs/E2E-TEST-PLAN-KB-C44-ON.md`) in `backlog-tracker/test/ui/staff-kanban.test.mjs`,
`kanban-core.test.mjs`, `kanban-mcp.test.js` and
`kanban-rules.test.js`.

**KB-MOD-4 Dictation.** The description (when editing) and the comment box
each have a round 36 px mic that turns into a red stop button while
listening; one recording at a time.

**KB-MOD-4b The microphone is asked for once; dictated text can be typed over
(15 Nov 2026).** Reported: "it keeps asking for permission over and over
again", and a dictated comment couldn't be corrected by typing. Record task and
both mics probe the microphone (`getUserMedia`) only until access has been
given: after that, in this visit or remembered by this browser (`localStorage`
`kb-mic-granted`, or the Permissions API answering "granted"), the recogniser
starts directly, so Safari and an "allow this time" grant don't ask again on
every start. If the recogniser is then refused, the grant is forgotten and the
start retries once through the probe, so a real prompt or the "blocked" message
still shows. Typing, pasting or dropping into a box the mic is dictating into
stops the mic and keeps the text exactly as typed (later words heard are
dropped), and a caret put at the end while words arrive stays at the end; adding
the comment while dictating stops the mic first. Posted comments are edited from
their ⋮ menu (KB-MOD-3). Tested by KB-C27 in
`backlog-tracker/test/ui/staff-kanban.test.mjs`.

**KB-MOD-4a Each phrase written once, Android included (21 Oct 2026).**
Reported from an Android phone on Record task: "add add add a new add a new
Epic…". Android Chrome in continuous mode reports every in-progress guess as
a final, each the whole utterance so far. So on Android, Record task and both
mics listen one utterance per session (restarted when it ends), and on every
device a final that only carries the previous one further replaces it rather
than being appended. That also covers an Android device whose user agent
doesn't say so ("Desktop site", tablets); after two such finals in one
session the page stops using continuous mode for the rest of the visit.
Shared with the console's other mics: `backlog-tracker/public/js/dictation-results.js`
(the prototype carries a copy in `kanban.js`). Tested by KB-C7/KB-C8 in
`backlog-tracker/test/ui/staff-kanban.test.mjs` and
`backlog-tracker/test/dictation-results.test.mjs`.

**KB-MOD-5 Layout.** Delete / Cancel / primary button are pinned to the bottom
of the modal. The details column runs down the right of the modal (pinned while the ticket scrolls, KB-MOD-8) and folds away to the right (the button at the top of the column or the
"Details" tab) so the description gets the full width; the choice is
remembered and the column reopens if a required field in it is empty.

**KB-MOD-8 The details column stays put (24 Nov 2026).** Wherever the details
column sits beside the ticket (wider than 760 px, in a window at least 520 px
tall), it is frozen in the modal: scrolling moves only the ticket itself (title,
description, criteria, links, attachments, comments, "N more fields" and the
Created line), and every control down the right (Priority, Type, Status, Parent, people,
Release, estimate and time, Sprint, Project, Due date, Labels) stays on
screen, pinned under the modal's header. The column is never taller than the modal
can show above the pinned Save bar; a column longer than that scrolls on its own,
inside the modal, without moving the ticket. On a phone the details still stack
under the ticket as before. Tested by KB-C40 in
`backlog-tracker/test/ui/staff-kanban.test.mjs`.

**KB-MOD-6 Validation.** Required fields (per settings) are marked and
checked on save; estimate and time logged accept `10m`, `45 min`, `1h 30m`,
`1.5h`, `1d 4h` (`1d = 8h`) and a bare number of hours, over MCP
(`kanban_create_task`, `kanban_create_tasks`, `kanban_update_task`) and in
the ticket panel.

*Minutes (13 Dec 2026).* Durations are stored as hours (`estimate`,
`logged`), kept to the minute (10m is 1/6 h), never rounded to the half hour:
"10m" and 0.17 had both saved and shown as "0h". Every value is shown the same
way, on the card, remaining, time logged, column totals, the report and
`kanban_get_task` / `kanban_release_report`: under an hour in minutes
(`10m`), otherwise hours and minutes (`3h`, `1h 30m`, `12h 30m`; days are no
longer shown). Totals add minutes (10m + 20m + 2h = `2h 30m`). Beside the
Estimate field a `min | h` switch says how a bare number is read: a ticket
under an hour opens in minutes, otherwise in hours. Switching converts the
number shown (90 min ↔ 1.5 h, 20 min ↔ 0.33 h) without changing the amount and
is not an unsaved change; a unit typed in the text (`1h 30m`) wins over the
switch, and 0.33 h saves as 20 minutes. Existing whole-hour estimates are
unchanged. Tested by KB-C42 in `backlog-tracker/test/ui/staff-kanban.test.mjs`,
`kanban-core.test.mjs` and `kanban-mcp.test.js`.

**KB-MOD-7 A click outside never discards (23 Nov 2026).** Clicking the dimmed
area around the ticket dialog closes it only when nothing in it has changed. A
new ticket that has been typed into, or an existing ticket with unsaved
changes, stays open with what was typed and a toast saying to Create/Save, or
use **Cancel** or **×** to discard. A press that starts inside the dialog and is
released outside (a text selection dragged past its edge) never counts as an
outside click. Cancel, × and Escape close as before. Tested by KB-C39 in
`backlog-tracker/test/ui/staff-kanban.test.mjs`.

## 8. Release report

**KB-REP-1** Linked from the board; defaults to the current release; every
filter (release, status, staff member, type, priority, sprint, label) is
kept in the URL so a view can be shared. Shows: outstanding tasks (with
completed / withdrawn / flagged counts), remaining effort, time logged,
release date with working days left; remaining effort per staff member against
capacity (6 focused hours per working day); a breakdown table per person with
totals (Completed and Withdrawn as separate columns when shown); the task list
grouped by person. Epics are excluded from effort figures. There is no Epic
drop-down: **Epic is an option of the Type filter**, and choosing it turns the
whole page into an epics-only view with an **Epic summary** table (per epic:
status, owner, tickets, done, open, progress, estimate, logged, remaining,
rolled up from its non-withdrawn child tickets in any release). Explanations live in
(i) tooltips only.

**KB-PERF-1 Team performance** (1 Jan 2027). `#staff-kanban/performance`, from **Team performance** beside Release
report, for every member. One month at a time (this month to begin with, the last twelve in the list, kept in the
address as `?month=2027-01`), optionally one project. Two tables: **By person** and **By project** (with its lead and
team). Each counts, with no points or weights: tickets **passed**, passed **first time**, **failed** (sent back with
Needs fixes), **scope extended**, and each of the five reactions. Everyone and every project is listed, at 0 when nothing was
counted, most passed first, then most first time, then fewest failed. It updates by itself.
- **Credit** goes to the developer: whoever last moved the ticket to Ready for Testing, as KB-BOARD-5a finds them, never
  its tester. A reaction on a comment credits its author. A reaction to your own work is not counted.
- **First time**: the ticket has never been marked Needs more work (Needs fixes). Scope extended does not spoil it.
- **Latest pass only**: a ticket counts once as passed, in the month of its latest pass and with that rating.
- **Likes and rockets** are the ratings of passes plus the reactions; a rating and the same person's same reaction on
  that ticket in the same month count once. Taking a reaction back takes it off.
- **Left out**: epics, and a parent that moved itself to testing (its children are counted), and withdrawn tickets.
- **Past months stand**: the person, project and month are kept as they were, whatever happens to the ticket later. A month
  is a calendar month in Australia/Sydney, for everyone. Nothing from before this shipped is counted.
- **How**: the `kanbanPerfTask` and `kanbanPerfComment` triggers (`functions/kanban-perf.js`) write one `kanbanPerfEvents`
  document per thing counted, under an id made from what it is, so an event delivered twice or late changes nothing;
  `perfSummary` in `kanban-core.js` adds them up. No browser writes one.

## 9. Settings (admin)

**KB-SET-1** Per optional field: show on the create/edit form, and required.
Core fields always shown (title and status always required). Hidden fields
stay editable on an existing ticket under "N more fields" and over MCP.
**Attachments are always shown** (settings mark them "Always shown" and the
Show box is locked on, whatever was saved; never required), so files can be
attached when a ticket is created as well as when it is edited.

**KB-SET-2** Current release (when none is
stored the current release is the earliest unreleased one
by version, on the board, the report and `kanban_release_report`; the page shows
an unset field as "Not set (X is used)", never a value the server lacks); each
release's date (releases themselves are the console's Releases page); sprints
(name, start, end); the team list with photos, full names and each member's
short name (admin-editable; see KB-PPL-1).

**KB-SET-3** (1 Jan 2027) **Comment templates** (KB-PASS-2) and **Project teams**: each console project's lead and
team members, shown on Team performance (KB-PERF-1). They give nobody access to anything. Members read settings; only admins
change them.

## 10. People and photos

**KB-PPL-1** Every console member is shown by **full name** wherever a person
is named: `consoleUsers.firstName` + `lastName` (Users, or the profile menu's
Save name), else the display name, else the part of the address before the @.
That covers the staff filter chips and their tooltips, swimlane headers, card
avatars' tooltips, the Assignee, Reporter and "Who will test" lists, comment
and activity authors, "Created by", the report (rows, bars and its Staff
member filter), toasts, the notification bell ("Lê Quang Huy mentioned you in
a comment"), new @mention chips, and the notes and notification text the
server and the MCP tools write (`assigneeName`, `fromName`, "reassigned to …
for testing"). Lists are in full-name order, the signed-in person first.
(17 Nov 2026: people were shown by first name before, which did not say which
staff member was meant. A mention or activity note written before then keeps
the name it was saved with.) An admin can give someone a **short name** in
Kanban settings → Team (for names where the given name comes last, e.g. Lê
Quang Huy → Huy; stored in `kanbanSettings/main.firstNames`). The short name
is what typing after @ and the voice fill match ("assign it to Huy") and the
`name` agents get over MCP; it is never shown as the person's name. AC: with
the short name "Huy" set for Lê Quang Huy, his filter chip, cards, comments
and notifications all read "Lê Quang Huy", and typing "@huy" offers "Lê Quang
Huy".
Members come from `memberDirectory`, a copy of `consoleUsers` without roles kept
by a Cloud Function, since the full member list is admin-only.
**KB-PPL-3** One person, one entry. An alias (`PERSON_ALIASES` in
`kanban-core.js`, filled at run time from `consoleConfig/identity`, e.g.
`owner.alias@example.com` → `owner@example.com`)
is a second address the same person signs in with. It has no member row or
directory entry, is never listed or offered as a person, and anything that
names it (assignee, reporter, a mention, an agent signed in as it, "me")
means its owner. The deploy folds existing data across
(`backlog-tracker/scripts/apply-person-aliases.js`). The voice fill knows who
is speaking (from the sign-in token), so "for me", "I need to" or "remind me"
assigns the ticket to the speaker.
**KB-PPL-2** Profile photos (shared console feature, ticket
`cQZRViGdvsqJrnNk00GF` on Backlog Tracker & FAQs): uploaded photo, else Google
photo, else **initials** — used on cards, filters, lanes, comments, mentions and
the report. Initials are the first letter of the first name and of the last
name saved in Users (`consoleUsers.firstName` / `lastName`, carried into
`memberDirectory` by `syncMemberDirectory`), else of the first two words of the
display name, else the first letter of the address — the same rule as the
Users page (`initialOf()` in `public/js/avatar.js`). A Kanban short name
(Settings → Team) changes neither the name shown nor the initials. (12 Nov 2026:
the board used to show only the first letter of the short name.) AC: a member
saved as Minh / Nguyen shows "MN" on their cards, the people filter and their
comments; a member with only the display name "Lê Quang Huy" shows "LQ".

## 11. MCP

**KB-PRJ-1 Project.** A ticket can name the console project it belongs to (a
`projects` document id, stored as `project`, at most 100 characters), so
generated epics trace back to the project and artifact they came from. It is an
optional field (shown by default; shown and required per Kanban settings),
sits in the task modal's side panel, filters the board, and shows by name on the
card. Over MCP `project` takes an id or a project's name (stored as the id), an
unknown one is refused with every other validation error, and `""` clears it;
`kanban_list_tasks` filters on it (pushed into the query), `kanban_get_task`
returns it with `projectName`, and `kanban_list_people` lists the projects.

**KB-NAME-1 Staff names and pronunciation (agents only).** Every member has a short name
(the spelling agents use), the full name the board shows and a pronunciation hint (a plain-English sound-alike). The pronunciation is
stored only in the server-only `staffPronunciations/{email}` collection and is **never shown in the
UI** (the server also matches dictated comments against it, KB-VOICE-1, and answers with people, never with a pronunciation): not on the board, a profile (the member's own included) or settings, and it is not on
`memberDirectory`. Agents read it over MCP (`kanban_list_people`, `kanban_get_staff_names`) and an
admin sets it with `kanban_set_staff_pronunciation`; anyone else is refused. Current members are
seeded by first name: Duong "Zuong" (northern Vietnamese), Duy "Zui", Thuc close to "Took" (the
tech lead), Hong "Hong", Rob. A member with none is listed as `pronunciationNeeded` with a prompt to
ask the admin. The tool descriptions tell agents to use these spellings and pronunciations whenever
they refer to staff.

**KB-MCP-1** Every field is readable and writable over the console's MCP
server, attributed to the calling member: `kanban_list_tasks` (filters as on
the board), `kanban_get_task`, `kanban_create_task`, `kanban_update_task`,
`kanban_move_task` (status + resolution; applies the testing hand-off),
`kanban_assign_task`, `kanban_comment`, `kanban_edit_comment` / `kanban_delete_comment` (by `commentId`, which `kanban_get_task` returns with each comment, beside its `reactions` (`[{kind, count, who: [{email, name}]}]`, KB-MOD-3b; the ticket's own come back the same way, with its `passRating`); your own comments only, an admin deletes any), `kanban_flag_task`,
`kanban_create_tasks` (up to 100 tickets in one call: the same fields as `kanban_create_task` plus a temporary `ref` that other rows use as their `epic`, the whole batch validated first with every problem returned by row and field, nothing written if any row fails unless `partial: true`, `dryRun` to validate only; keys from one counter transaction, writes in batches under 500, 500 tickets an hour per member, one audit row per call), `kanban_my_work` (the caller's open tickets by column, overdue, due this week, flagged, unread count), `kanban_active_context` (KB-CTX-5), `kanban_create_contract_ticket` (API contract first: one all-or-nothing step creates the interface, an `api-contract` ticket with `project` and `interfaceId`, and "blocks" links to each named story, stored on both tickets; every problem returned together, nothing created on any; `kanban_get_task` returns `interface` {id, name, docsUrl} and the modal shows "Interface: <name>" linking to the project's Docs page),
`kanban_list_notifications` (unread first; `unread_only`, `limit`), `kanban_mark_notifications_read` (`ids` or `all`),
`kanban_search_tickets`, `kanban_release_report`, `kanban_check_criteria` (tick or
untick acceptance criteria by id, KB-TASK-12), `kanban_attach_file` (a
screenshot, image or pdf as base64, at most 5 MB decoded, stored under
`kanban/{PH-n}/`, images over 1400 px shrunk, optionally inline in the
description; 60 files an hour per member; only for small files, about 20 KB or less),
`kanban_create_upload_url` → `kanban_attach_uploaded` (the route for anything
bigger: a 15-minute, single-use signed Storage upload URL, the agent `curl`s
the file up from its shell, then attaches it with the returned `uploadId`;
same types, limits and 1400 px shrink; counted against the hourly 60 when the
URL is made; pending uploads in the server-only `kanbanUploads`, the staging
object `kanban-uploads/{PH-n}/{uploadId}` is deleted once attached or refused),
`kanban_remove_attachment` (by `path`, or `name` when unique: leaves
`attachments[]`, deletes the Storage object, removes its inline `<img>` and
caption from the description, adjusts `attachmentCount`, logs activity and
audit). **Every attach route** accepts an optional `sha256` and `size` and
refuses on mismatch, and always checks the file is complete and decodes
(a truncated or undecodable image is refused; nothing is stored or placed
inline). `kanban_capture_screenshot` and
`kanban_capture_screenshots` (the board renders the page itself in headless
Chromium and puts the screenshot inline in the description in place of a
"Screenshot: …" line, KB-MCP-CAPTURE: only https pages on the artifact
domains, a non-200, not-found or redirected page is reported and attaches
nothing; up to 20 pages per call; an optional CSS `selector`, or up to 4 `selectors` in one image, crops the
capture to those elements with `padding`, per page in a batch, and fails with nothing attached if an
element doesn't appear within 8 s). Viewers get read tools only.
Staff can add and move tasks verbally through their agent.
Writes (`kanban_create_task`, `kanban_update_task`, `kanban_assign_task`)
refuse what the board can't show and report every problem in one error: an
assignee or reporter who isn't a console member (an alias folds to its owner,
KB-PPL-3), a release that isn't one (an id, name or version is accepted and
saved as the id), an epic that isn't an epic, a bad due date or estimate.
`kanban_list_tasks` with no release or status covers open tickets; a release
adds its closed ones, and status `done` the 300 most recently closed.
`kanban_get_task` returns the description as text and as `descriptionHtml`, and
the ticket's stored links (both directions are stored, so it reads one ticket
and no other for them; KB-TASK-5, TC-39), plus `dependencies` (each blocks / is
blocked by link with its board, column and whether it is delivered, which reads
those tickets) and `locked` (KB-TASK-5b). Links in `kanban_create_task`,
`kanban_create_tasks` and `kanban_update_task` take Agent Board ticket ids on
blocks / is blocked by; `kanban_move_task` refuses a locked ticket's move past
Ready for Dev, naming the blocker. A link to a ticket that doesn't exist,
or to the ticket itself, is refused. A reassignment that leaves the same person
is not logged.
Reads stay bounded as the board grows (every tool answers in well under a
second whatever its size). The next rank in a column is one query
(`status` == column, `rank` desc, `limit 1`; no counter document, which would
take about one write a second), and a new ticket's place at the top of Backlog
the same with `rank` asc (KB-MOD-1); if its index is still building the tool reads
the column as before. `kanban_list_tasks` and `kanban_release_report` push the
filters into the query (assignee, status, release, project, type, priority,
sprint, flagged, label; equality and `array-contains` merge single-field
indexes), read at most 500 tickets per call by document id, and answer
`truncated` and `nextCursor` (pass it as `cursor`) when there are more;
`assignee: me` reads only that person's tickets. `kanban_get_task` reads the
ticket, its newest 100 comments and newest 100 activity lines (it says how many
it left out: `commentsOmitted`, `activityOmitted`), an epic's children (500 at
most) and nothing else. The member directory, settings, releases, sprints,
projects and the cards-or-tickets check are cached for 60 s in each function
instance (this instance's directory writes drop its copy). Every `kanban_*`
call writes one `mcpAuditLog` row with `ms`, so a slow tool shows up. The
backfill pages tickets, then cards, by document id, and the board asks for it
at most once per session per member.

## 12. Data model (production)

As built (`backlog-tracker/public/js/kanban/kanban-store.js`). People are
stored by lowercased email; release ids are the console's `releases` ids.

| Collection | Shape |
|---|---|
| `kanbanCards/{PH-n}` | The light copy the board reads: `key`, `type`, `title`, `status`, `resolution`, `open`, `closedAt`, `rank`, `assignee`, `previousAssignee`, `release`, `sprint`, `project`, `priority`, `flagged`, `estimate`, `logged`, `due`, `labels[]`, `epic`, `commentCount`, `attachmentCount`, `acTotal`, `acDone` (the acceptance-criteria counts, KB-TASK-12), `agentTotal`, `agentDone` (agent tickets sent and built, KB-AGENT-1; only once there are any, written by the server), `needsMoreWork` (`{reason, by, at, kind?}` or null, KB-BOARD-5a, 5b), `updatedAt/By` (what `core.cardOf` names; the rules refuse any other key, so no description, links or search tokens). **Every writer writes a ticket's card in the same batch or transaction as the ticket**: the page (`kanban-store.js` createTask / updateTask / deleteTask / addComment, children and epics too) and every MCP write in `functions/kanban.js`. |
| `kanbanTasks/{PH-n}` | The full ticket, read when its modal opens (and by search and `kanban_get_task`): `key`, `number`, `type` (task/bug/epic), `title`, `description` (HTML), `descriptionText`, `status`, `resolution` (completed/withdrawn when status = done, else null), `open` (status ≠ done), `closedAt` (when done), `rank`, `assignee`, `previousAssignee`, `reporter`, `release`, `sprint`, `project` (console project id or empty), `estimate` (hours to the minute, or null), `logged` (hours to the minute), `priority`, `due` (YYYY-MM-DD), `labels[]`, `epic` (parent key), `links[] {type,key}` (on both tickets: "A blocks B" is `{blocks,B}` on A and `{is blocked by,A}` on B, written in one batch by the page and the MCP tools), `flagged`, `acceptanceCriteria[]` (at most 50 strings `<id>\t<0|1>\t<text>`, KB-TASK-12), `attachments[] {name,size,contentType,url,path}`, `commentCount`, `mentions[]`, `watchers[]` (people who asked to follow it), `agentTickets[] {id, projectId}`, `agentTotal`, `agentDone` (Send to Agent, KB-AGENT-1: the Agent Board tickets made from it and how many are built; server only), `needsMoreWork` (`{reason, by, at, kind?}` while sent back from testing, else null; `kind` is `"scope"` when the scope was extended; KB-BOARD-5a, 5b), `lockOverride` (`{by, at, reason, blockers[]}`, an admin's unlock, KB-TASK-5b; admin-only in rules, cleared by the server), `reactions` (KB-MOD-3b; written on its own, never with an edit), `passRating` (`{rating: pass\|like\|rocket, by, at}`, its latest pass, KB-PASS-1), `questionReview` (`{since: {questionId: date}, raisedAt}`, only on the Answer Engine's review ticket, written by the server; KB-TASK-12b), `searchTokens[]` (server search, KB-TASK-6), `createdAt/By`, `updatedAt/By`. A link's `key` is a PH key or, on blocks / is blocked by, an Agent Board ticket id (KB-TASK-5b) |
| `kanbanLocks/{PH-n}` | Cross-board dependencies (KB-TASK-5b), written only by the server (`functions/kanban-deps.js`), read by every member: `key`, `locked`, `overridden`, `override`, `waitingOn[]` and `blocks[]` (`{board: "kanban"\|"agent", key, title, column, status, delivered, closed, gone, withdrawn}`), `updatedAt`. Exists only for a ticket with a blocks / is blocked by link; `firestore.rules` reads `locked` to refuse a move past Ready for Dev |
| `kanbanTasks/{PH-n}/comments/{id}` | `author`, `html`, `text`, `mentions[]`, `at`, `editedAt` (once edited), `via` (`"voice"` when it was dictated on the board, KB-VOICE-1; never changed by an edit; `"mcp"` when an agent sent it), `contextId` (the History entry holding its full text, once shortened, KB-CTX-2), `reactions` (`{like: [address], rocket: [address], lightning, speech, lightbulb}`, once somebody has reacted, KB-MOD-3b) |
| `kanbanTasks/{PH-n}/context/state` | The agent context's current state (KB-CTX): `current` (Markdown, at most 100,000 characters), `updatedAt/By`, `closed`, `closedAt`. Members read; no browser writes |
| `kanbanTasks/{PH-n}/contextHistory/{id}` | Its History, one document per entry: `at`, `author`, `kind`, `text`, `part` / `parts` (a very long entry). Append-only; no browser writes |
| `kanbanTasks/{PH-n}/activity/{id}` | `who`, `at`, `text` (moves, field changes with old and new value, links, flags); append-only. The History tab reads these lines back (KB-HIST-1) |
| `kanbanCounters/main` | `nextNumber`, advanced in the same transaction as the ticket it numbers |
| `kanbanSettings/main` | `fields {key: {show, required}}`, `tester`, `currentRelease`, `releaseDates {releaseId: date}`, `labels[]`, `firstNames {email: name}`, `templates {pass, like, rocket, fixes, scope}` (KB-PASS-2), `projectTeams {projectId: {lead, members[]}}` (KB-SET-3), `linksTwoSidedAt` (server-stamped), `updatedAt/By` |
| `kanbanSprints/{id}` | `name`, `start`, `end` |
| `kanbanPerfEvents/{id}` | What Team performance counts (KB-PERF-1), written only by the server, read by every member: `kind` (pass/failed/scope/reaction), `key`, `person`, `project`, `month` (YYYY-MM), `at`, `by`; a pass also `rating` and `firstTime`, a reaction `reaction` and `on` (ticket/comment). Ids: `PH-n_pass`, `PH-n_back_<time>`, `PH-n_t_<kind>_<who>`, `PH-n_c_<comment>_<kind>_<who>` |
| `kanbanNotifications/{id}` | `to`, `from`, `taskKey`, `taskTitle`, `kind` (assigned/testing/returned/commented/mention/closed, or `unlocked` with its `text` when a lock lifted by itself, KB-TASK-5b), `via` (description/comment, for a mention), `read`, `at`; written only by the trigger, named from the event id so a retry writes nothing twice; the person notified may mark read, and delete theirs once read (rules). Indexes: `to`+`at` desc, `to`+`read`+`at` |
| `memberDirectory/{email}` | `email`, `displayName`, `photoUrl`, `photoUpdatedAt`, `disabled` (server-written) |
| Storage `kanban/{PH-n or new}/…` | screenshots, recordings, attachments |

Loading: the **cards** of every open ticket, of the 300 most recently closed,
and of every ticket in the release picked in the Release filter; an epic's
children come from cards too.
The Release filters (board and report) show the release number first with the name
in brackets (`4.13 (Spring release)`) and list only releases that still have an
open ticket, plus the one currently picked. The board's own queries are single-field. The server's
are equality and `array-contains` filters (merged from single-field indexes) plus
`orderBy(rank desc).limit(1)` per column (composite `status`+`rank`, declared in
`backlog-tracker/firestore.indexes.json` with the notification prune's `to`+`read`+`at`);
a query whose index is still building falls back to the earlier read, never an error. The modal always reads the full ticket fresh (a save can't
overwrite what the board doesn't hold; a title or label edit re-derives
`searchTokens` from the stored description). Board text search finds
description words through the server's `searchTokens` query on `kanbanTasks`.
The board draws a page of each column (Backlog 25, others 50, "Show 50 more"), so
the cost of a render follows what is on screen, not how many tickets are open (§13).

**Links backfill, also with nobody at a terminal:** links stored before they were
written on both tickets are one-sided. `POST /mcp/kanban/backfill-links` (any
member, rate-limited, sliced with `{done, after}`) adds the missing side with
`arrayUnion`, so running it twice changes nothing, and on its last slice stamps
`kanbanSettings/main.linksTwoSidedAt`. The board calls it once per session, only
while that stamp is missing.

**Backfill, with nobody at a terminal:** `POST /mcp/kanban/backfill` (any
member, rate-limited, idempotent, sliced with `{done, after}`) writes a card for
every ticket that lacks one or differs, removes cards whose ticket is gone, and
moves inline `data:` screenshots in descriptions to Storage
(`kanban/{PH-n}/…`). The board counts cards against tickets when it opens; while
the cards are behind it reads `kanbanTasks`, so no ticket ever disappears, calls
the endpoint, and moves to the cards when they have caught up. The MCP tools do
the same comparison on the server.

## 13. Non-functional

- **Security:** members write, viewers read (firestore.rules / storage.rules,
  same `consoleUsers` resolution as the board); only admins write settings;
  sanitise all stored HTML on render.
- **Performance:** the board downloads cards, not tickets: its payload scales
  with what a card shows (about 0.4 KB a ticket), not with descriptions, so 1,000
  open tickets of 150 KB each cost the board under 1 MB instead of ~150 MB, and
  editing a description sends the board one small card update. Search is
  server-side and capped at 50 results; screenshots are downscaled to ≤1400 px
  and held in Storage.
  First open (29 Oct 2026): the icon font is a subset (about 33 KB, not 3.9 MB),
  the console's scripts are served minified, the four Kanban modules are
  preloaded in parallel with `app.js` on `#staff-kanban`, and the rich-text
  editor (Quill) downloads when a ticket first opens, not at page start. See
  `backlog-tracker/README.md` → "Load performance".
  Nothing waits on the server (18 Nov 2026): the board listens for its cards
  before the counts that check them have answered; a ticket's dialog shows at
  the click with its key and title while the ticket is read, and a ticket read
  earlier and unchanged since opens at once; Save (when neither the description
  nor a link changed) and Create close the form at the click, and a save or
  create the server refuses is said and put back (a new ticket's form returns
  with what was typed). A reload asks the server for the page only: scripts and
  stylesheets are kept by the browser until the next release. Cases KB-C28 and
  KB-C29; see `backlog-tracker/README.md` → "Load performance".
  Render cost (29 Oct 2026): the board draws a page of each column, not every
  ticket: **Backlog its first 25 cards and every other column its first 50**,
  each with a "Show 50 more" row. Header counts and remaining effort cover every
  ticket in the filtered list, drawn or not. Every open card is still listened
  to (they are light); only drawing is paged. The Done column's total is a
  `count()` query, asked again when a ticket enters or leaves Done, not on every
  snapshot (no aggregate document: one document takes about one write a second).
  MCP (29 Oct 2026): with 10,000 closed and 2,000 open tickets, `kanban_move_task`
  and `kanban_create_task` read at most 5 documents, `kanban_list_tasks
  assignee: me` reads only that person's, and `kanban_get_task` reads the ticket,
  its newest 100 comments and 100 activity lines and an epic's children (see
  KB-MCP-1). `backlog-tracker/test/kanban-mcp.test.js` seeds that board.
  A listener's later snapshots carry only the changed cards (`docChanges()`),
  listener callbacks are coalesced into one render per animation frame, and a
  redraw keeps every card whose markup is unchanged, so a colleague's move
  patches that one card. Search is debounced 150 ms and matches against
  per-ticket text prepared once. Targets with 2,000 and 5,000 open tickets:
  first cards under 1.5 s, My tasks under 150 ms. The console's UI suite
  (KB-SCALE) checks this without a stopwatch limit, because a shared CI runner
  can be several times slower from one run to the next: the big board is timed
  beside the 39-ticket board on the same runner and may take at most 5× as long
  to show its first cards and 10× for My tasks, and the cards and elements a
  redraw makes are counted (a page per column, however many tickets). The run
  prints the milliseconds for reading against the targets.
- **Accessibility:** keyboard-operable picker, menus and modal; ARIA on tabs,
  toggles and dialogs; tooltips reachable by focus and tap.
- **Responsive:** desktop ≥1024 px with sidebar; tablet (iPad portrait and
  landscape: the menu's Staff Kanban link works by touch, and icons are boxed to
  one em so the Record task button stays a clean circle even before the icon font
  loads); phone 390 px with no sideways page scroll.

## 14. Interfaces

- **Agent Board** (Backlog Tracker & FAQs project): separate pipeline; no
  shared tickets. Send to Agent (KB-AGENT-1) is the one bridge: it files agent
  tickets (`backlogItems`, with `ownerEmail` and `kanbanKey`) from a Kanban
  ticket and reads their status back; it never moves an agent ticket.
- **Console members** (`consoleUsers`): people, roles, photos.
- **Console releases** (`releases`): fix versions.
- **MCP server** (`backlog-tracker/functions/mcp-server.js`, tools in
  `functions/kanban.js`): KB-MCP-1 tools, plus `kanban_list_people`.
