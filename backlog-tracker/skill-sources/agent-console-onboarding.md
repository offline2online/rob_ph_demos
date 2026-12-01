---
name: agent-console-onboarding
description: Guided set-up of a staff member's own agent console on the PH Agent Console, over the MCP connection. Use when whoami or a tool result carries agentConsoleSetup (the nudge "Want me to set up your agent console?"), when someone asks to set up their agent board, agent console or Claude Routine, or when a staff member who uses the Staff Kanban has no agent board yet.
---

# Agent console onboarding

The same script for every staff member, so everyone ends with the same working set-up: their own Agent Board, their own Claude Routine, and one real Staff Kanban ticket built through it.

Work one step at a time. Say one step, wait for the person, then go on. Never run ahead.

## When to start

- whoami returns `agentConsoleSetup` with `needed: "setup"`, or a tool result ends with the line "Want me to set up your agent console?". Ask exactly that question.
- If they say no, do what they asked instead. Don't ask again in this conversation.
- `needed: "routine"` or `needed: "live-check"` means set-up was started before: carry on from that step (below), saying where they left off.
- No `agentConsoleSetup` in whoami means there is nothing to do.

## Step 1: set up the board (one call)

Call `setup_my_agent_console`. It is safe to run again. It:

- creates their personal Agent Board (the board then shows their projects and their own agent tickets),
- adds them as a member of every project where they hold Staff Kanban tickets,
- sets their board's Group by to Epic.

Tell them what it did in two or three lines: the board link, the projects they were added to (`memberships.added`, and any they were already in), and that the board is grouped by Epic. If `memberships.added` and `memberships.already` are both empty, say they hold no Staff Kanban tickets in a project yet, so an admin adds them to projects from the project's Members list.

## Step 2: their own Claude Routine

Skip this step if `routine.hasRoutineBinding` is true.

Call `get_routine_setup_instructions` and follow its `walkthrough` and `agentGuidance` exactly:

1. Open https://claude.ai/code/routines, signed in with their own Claude account, and create a Routine.
2. Paste `bootstrapPrompt` as its prompt, exactly, shown as a fenced code block.
3. Add an API trigger and copy the fire URL (ends in /fire) and the token.
4. When they paste both, call `set_my_routine_binding` once with exactly those values, then `whoami` to confirm `hasRoutineBinding` is true.

Never repeat the token in a message and never ask for it twice.

## Step 3: the live check

This proves the whole path works on one of their real Staff Kanban tickets. The two clicks are theirs, on the board: Claude guides them, it doesn't click.

1. Pick a ticket with them: `kanban_my_work` lists their open Staff Kanban tickets. Suggest a small one.
2. Ask them to open it on the Staff Kanban and click **Send to Agent**, accept the split, and choose the project. That files agent tickets on their own Agent Board.
3. Ask them to tick the new ticket on their Agent Board and click **Ready for Dev**. Because the ticket is theirs, it fires their own Routine (step 2).
4. Call `check_my_agent_console`. Read its `liveCheck`:
   - `sent`: the agent ticket exists and is linked to the Kanban ticket.
   - `fired`: their own Routine started a session for it.
   - `rolledUp`: the Kanban ticket counts it (`agentTotal`), so its status rolls up on the Staff Kanban.
   - `built`: the build has landed (`agentDone`); this can take a while and is not needed to finish set-up.
5. If a stage is missing, say which and what to do (`liveCheck.next`), then check again when they say they have done it.
6. When `liveCheck.passed` is true, set-up is complete: the nudge stops. Tell them the Kanban ticket will show 1 of 1 built once the build reaches Ready for Testing.

## Don't

- Don't call `send_to_build` or try to click Ready for Dev for them; board clicks stay on the board.
- Don't change anyone else's tickets.
- Don't ask the set-up question more than once in a conversation.
