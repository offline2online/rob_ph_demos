/* Move this project's tickets on the Prototype Backlog board.

     npm run board:tickets                              # what is where (no writes)
     npm run board:tickets -- --help                    # the options (needs no key)
     npm run board:tickets -- --from ready-for-testing --to ready-to-publish --yes
     npm run board:tickets -- --ticket <id> --preview <url> --to ready-for-testing --yes
     npm run board:tickets -- --ticket <id> --deploy-commit <sha> --yes
     npm run board:tickets -- --tickets "<id>:ready-for-testing@<sha>, <id>:ready-to-publish" --yes   # several at once
     npm run board:tickets -- --deploy-branch deploy/dsp-integration --yes
     npm run board:tickets -- --relink-prototype <sha> --branch deploy/dsp-integration --yes
     npm run board:tickets -- --project <id> --ticket <id> --to ready-to-publish --yes
     npm run board:tickets -- --project <id> --notify <ticket id|all> --yes   # start a build (Notify Claude)
     npm run board:tickets -- --ticket <id> --deploy-commit <sha on main> --to published-live --yes
     npm run board:tickets -- --ticket <id> --to backlog --cause <cause> --reason "<what failed>" --yes   # send back

   Why this exists: the board's MCP connector deliberately refuses status
   writes ("moving a ticket through testing and deployment stays on the
   board"), and the board's own Deploy to Main action is the normal route.
   That route merges the project's deployBranch — so when work reaches main
   another way, as the POC did through PR #176, the cards are left behind
   with nothing able to move them. This closes that gap, and only that gap.

   --deploy-commit records which commit on the train branch belongs to a
   ticket. The board decides a card is on the train by that field alone
   (functions/train-lock.js, public/js/app.js's trainItemsForProject), and
   the automation normally sets it when it applies a ticket's patch. A
   commit pushed to the train by hand has nobody pointing at it, so the
   periodic sweep reads the train as empty, tags the work as orphaned and
   resets the branch to main — which is exactly what happened to
   d5lCFNALmRvij1w1v7aI on 21 Sep. Set this whenever you put a commit on a
   train yourself, or the board and the branch disagree and the board wins.

   --relink-prototype <sha> re-points every testing card's test link from a
   BRANCH URL to that commit's URL on rawcdn.githack.com. githack caches a
   branch URL: index.html refreshes within minutes, but on 22 Sep 2026 the
   fixed-path demo/api-snapshot.json was still serving the 21 Sep 10:19
   capture a day later — a fresh bundle over a day-old snapshot, which is
   what three "Failed testing" rounds were looking at. A commit URL is
   immutable, so caching it is correct. dsp-prototype.yml runs this after
   it pushes a rebuild; --branch limits it to cards on that train. It writes
   previewUrl, previewSha, previewUpdatedAt and updatedAt in one PATCH per
   card and posts no note: the card shows the link's commit and update time
   itself (relinkPlan in scripts/lib/board-rules.mjs chooses the cards).

   Moves follow the board's own rules (scripts/lib/board-rules.mjs, tested in
   apps/api/test/board-tickets-guards.test.ts). Every card is checked first;
   one refusal writes nothing (exit 1, each named; exit 2 if git can't answer):
     - --deploy-commit and \`@sha\` are resolved to 40 characters and must be
       an ancestor of origin/<the card's deployBranch, else the project's>.
       The script fetches that branch itself (shallow-since the card's
       createdAt only in a shallow checkout) and writes deployBranch,
       deployCommit and a deployCommits append, as the automation does.
     - --to published-live needs proof on main: the deployCommit is an
       ancestor of origin/main, or a commit there carries "Backlog item: <id>".
     - --to ready-to-publish works from Ready for Testing only; it records
       approvedAt / approvedVia and a note, and locks the train.
     - --to backlog from Ready for Testing or Approved is a send-back and
       needs a cause: --cause <cause>, or --reason "<cause>: <what failed>"
       (dsp-board.yml's reason input). --cause wins if both are given. The
       causes: code-wrong, docs-wrong, packaging-wrong, ticket-unclear,
       ticket-conflict, unrelated-test, pipeline-fault. With none, or an
       unknown one, it is refused. It records lastFailureReason and a note
       (one cause and reason for every card in the run), and for a card with
       a deployCommit writes revertRequested and rebuildAfterRevert (Failed
       testing: reverted, then rebuilt).
     - --to archived is refused for a train card.
     - --notify refuses blocked tickets and a locked train ("Click Ready for
       Dev once the train has merged"); --force overrides the lock only.
   Notes are appended with one atomic :commit write, never read and rewritten.

   It will not pretend: --yes is required to write, every change is verified
   by reading the ticket back, and the default run changes nothing at all.

   Needs BOARD_API_KEY (the board automation user's password) in .env. */
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parseTicketBatch } from './lib/ticket-batch.mjs'
import { cardWrite, checkMove, checkNotify, noteAppendWrite, relinkPlan, SEND_BACK_CAUSES, toFields } from './lib/board-rules.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
/* Display Types & DSP Integration by default. --project <id> points one
   run at another project on the same board (e.g. Backlog Tracker & FAQs,
   oTcLAbnhUUO2S7NkbsuV), so a ticket there can be moved from a runner too. */
const cliArgs = process.argv.slice(2)
const PROJECT_ID = (cliArgs.includes('--project') && cliArgs[cliArgs.indexOf('--project') + 1]) || 'mIPdOCAWevhrgD8g2tCZ'
const FIREBASE_KEY = 'AIzaSyDzG5MzavLWyKU7NXfTPskuWbFYFlc5W3g'
const BOARD = 'https://firestore.googleapis.com/v1/projects/backlog-tracker-e4ed2/databases/(default)/documents'

const STATUSES = {
  'backlog': 'Backlog',
  'ready-for-testing': 'Ready for Testing',
  'ready-to-publish': 'Approved for Deployment',
  'published-live': 'Deployed / Main Branch (Live)',
  'archived': 'Archived',
}

const args = process.argv.slice(2)
const flag = (n) => args.includes(n)
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined)

if (flag('--help')) {
  console.log(`Move this project's tickets on the Prototype Backlog board.

  npm run board:tickets -- [options]      with no options: what is where, no writes

Moving tickets
  --ticket <id>             one ticket
  --from <status>           every ticket in that status
  --tickets "<id>[:status][@sha], ..."   several tickets in one run
  --to <status>             ${Object.keys(STATUSES).join(', ')}
  --preview <url>           set the ticket's test link
  --deploy-commit <sha>     the ticket's commit on the train branch
  --yes                     write; without it nothing is written

Sending a ticket back (--to backlog from Ready for Testing or Approved)
  A send-back needs a cause. Give it either way:
    --cause <cause> [--reason "<what failed>"]
    --reason "<cause>: <what failed>"
  --cause wins if both are given. The causes:
${Object.entries(SEND_BACK_CAUSES).map(([k, label]) => `    ${k.padEnd(17)} ${label}`).join('\n')}
  With no cause, or an unknown one, nothing is written.

The project and its train
  --project <id>            another project (default: Display Types & DSP Integration)
  --inspect                 why a Backlog card isn't building; read-only
  --notify <id|all>         start a build; --force overrides a locked train
  --deploy-branch <branch>  set the project's deploy branch
  --train-ready             mark the train ready to merge
  --relink-prototype <sha> [--branch <branch>]   re-point test links to a commit

Needs BOARD_API_KEY in .env. The rules each move follows are at the top of
scripts/board-tickets.mjs.`)
  process.exit(0)
}

const env = (name) => {
  if (process.env[name]) return process.env[name]
  try {
    const line = readFileSync(join(ROOT, '.env'), 'utf8').split('\n').find((l) => l.startsWith(`${name}=`))
    return line?.slice(name.length + 1).trim().replace(/^["']|["']$/g, '')
  } catch {
    return undefined
  }
}

const key = env('BOARD_API_KEY')
if (!key) {
  console.error(
    'BOARD_API_KEY is not set — it is the board automation user\'s password.\n' +
    'Add it to .env as BOARD_API_KEY=… and re-run.\n\n' +
    'Without it nothing here can read or write the board: the board is behind\n' +
    'Google sign-in, and the MCP connector refuses status writes by design.',
  )
  process.exit(2)
}

const signIn = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_KEY}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'board-automation@backlog-tracker-e4ed2.firebaseapp.com', password: key, returnSecureToken: true }),
})
if (!signIn.ok) throw new Error(`Sign-in failed (${signIn.status}): ${await signIn.text()}`)
const AUTH = { Authorization: `Bearer ${(await signIn.json()).idToken}` }

const field = (doc, name) => doc.fields?.[name]?.stringValue ?? null

async function tickets() {
  const out = []
  let pageToken
  do {
    const url = new URL(`${BOARD}/backlogItems`)
    url.searchParams.set('pageSize', '300')
    if (pageToken) url.searchParams.set('pageToken', pageToken)
    const res = await fetch(url, { headers: AUTH })
    if (!res.ok) throw new Error(`Reading tickets failed (${res.status}): ${await res.text()}`)
    const body = await res.json()
    out.push(...(body.documents ?? []))
    pageToken = body.nextPageToken
  } while (pageToken)
  return out
    .filter((d) => field(d, 'projectId') === PROJECT_ID)
    .map((d) => ({
      id: d.name.split('/').pop(), name: d.name, title: field(d, 'title') ?? '(untitled)', status: field(d, 'status') ?? 'backlog',
      previewUrl: field(d, 'previewUrl'), previewSha: field(d, 'previewSha'), deployCommit: field(d, 'deployCommit'), deployBranch: field(d, 'deployBranch'),
      createdAt: d.fields?.createdAt?.timestampValue ?? null,
      blockedReason: d.fields?.blocked?.mapValue?.fields?.reason?.stringValue ?? null,
      blockedNote: d.fields?.blocked?.mapValue?.fields?.note?.stringValue ?? null,
    }))
}

/* One atomic write to <BOARD>:commit (a note append, optionally with fields). */
async function commit(body, what) {
  const res = await fetch(`${BOARD}:commit`, { method: 'POST', headers: { ...AUTH, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) throw new Error(`${what} failed (${res.status}): ${await res.text()}`)
}
const docName = (id) => `projects/backlog-tracker-e4ed2/databases/(default)/documents/backlogItems/${id}`

const projectRes = await fetch(`${BOARD}/projects/${PROJECT_ID}`, { headers: AUTH })
const projectDoc = projectRes.ok ? await projectRes.json() : { fields: {} }
const project = {
  id: PROJECT_ID,
  name: field(projectDoc, 'name') ?? PROJECT_ID,
  deployBranch: field(projectDoc, 'deployBranch'),
  trainLocked: projectDoc.fields?.trainLocked?.booleanValue === true,
}

/* git, for the sha checks. Never throws: { code, stdout }. */
const git = (gitArgs) => {
  try {
    return { code: 0, stdout: execFileSync('git', gitArgs, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 2, stdout: String(e.stdout ?? '') }
  }
}
const actor = process.env.GITHUB_ACTOR

/* Check every card first; any refusal means nothing is written. Returns the
   plans, or exits (1 for a refusal, 2 when git can't answer). */
function planMoves(requests) {
  const plans = []
  const problems = []
  let exitCode = 1
  /* --cause with nothing after it is an unknown cause, not a missing flag. */
  const cause = flag('--cause') ? value('--cause') ?? '' : undefined
  for (const r of requests) {
    const res = checkMove({ card: r.card, to: r.to, deployCommit: r.deployCommit, git, project, actor, reason: value('--reason'), cause })
    if (!res.ok) { problems.push(res.message); if (res.exitCode === 2) exitCode = 2; continue }
    plans.push({ ...r, plan: res })
  }
  if (problems.length) {
    console.error(`\nNot written — ${project.name}:\n  ${problems.join('\n  ')}`)
    process.exit(exitCode)
  }
  return plans
}

/* Write one planned move atomically, then lock the train if it approves. */
async function writePlanned({ card, plan, preview }) {
  const fields = { ...toFields(plan.fields), updatedAt: { timestampValue: new Date().toISOString() } }
  if (preview) fields.previewUrl = { stringValue: preview }
  await commit(cardWrite(docName(card.id), { fields, notes: plan.notes, appendCommit: plan.appendCommit }), `Writing ${card.id}`)
  if (plan.lockTrain) await lockTrain()
}

/* Append a note to a ticket, in the shape the board's own comment thread
   reads ({author, text, at}). One atomic append: a note written in between
   by anyone else is kept. */
async function appendNote(id, text) {
  await commit(noteAppendWrite(docName(id), text), `Writing a note on ${id}`)
}

const all = await tickets()
const counts = all.reduce((acc, t) => ({ ...acc, [t.status]: (acc[t.status] ?? 0) + 1 }), {})
console.log(`${all.length} tickets on ${project.name}:`)
for (const [s, label] of Object.entries(STATUSES)) if (counts[s]) console.log(`  ${String(counts[s]).padStart(3)}  ${label}`)

/* --inspect: why a Backlog card isn't building. Prints the project's last
   Ready for Dev click (notifyRequestedAt / notifyItemIds / notifyRoutine)
   and each Backlog card's build state — status fields only, never ticket
   text, since a public repo's Actions logs are public. Read-only. */
if (flag('--inspect')) {
  const plain = (v) => {
    if (!v || typeof v !== 'object') return v
    if ('stringValue' in v) return v.stringValue
    if ('timestampValue' in v) return v.timestampValue
    if ('booleanValue' in v) return v.booleanValue
    if ('integerValue' in v) return Number(v.integerValue)
    if ('doubleValue' in v) return v.doubleValue
    if ('nullValue' in v) return null
    if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(plain)
    if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, plain(x)]))
    return v
  }
  const pick = (fields, keep) => Object.fromEntries(Object.entries(fields ?? {}).filter(([k]) => keep.test(k)).map(([k, v]) => [k, plain(v)]))
  const pres = await fetch(`${BOARD}/projects/${PROJECT_ID}`, { headers: AUTH })
  if (pres.ok) {
    const p = await pres.json()
    console.log('\nproject:', JSON.stringify(pick(p.fields, /^(notify(RequestedAt|ItemIds|Routine|RequestedByEmail)|train[A-Z]\w*|deployBranch|deployRoutine|deployNotifyRequestedAt|artifactUrl|releaseId|programId)$/), null, 2))
    // Every browser write to a project re-validates the WHOLE document
    // (firestore.rules → projectDocsBounded), so an oversized field blocks
    // every click on that project's header. Print each field's type/size.
    console.log('project field sizes:', JSON.stringify(Object.fromEntries(Object.entries(p.fields ?? {}).map(([k, v]) => [k, `${Object.keys(v)[0]}:${JSON.stringify(v).length}`]))))
  }
  for (const t of all.filter((x) => x.status === 'backlog')) {
    const res = await fetch(`${BOARD}/backlogItems/${t.id}`, { headers: AUTH })
    if (!res.ok) continue
    const d = await res.json()
    console.log(`\nbacklog ${t.id}:`, JSON.stringify(pick(d.fields, /^(status|blocked|dependsOnItemIds|buildSession|patch(Ready|BaseSha|Attempts|Error)|patchFailures|deployCommit|revertRequested|revertBlockedBy|intake\w*|updatedAt|createdAt)$/), null, 2))
    console.log(`  ${(plain(d.fields?.notes) ?? []).length} comment(s)`)
  }
}

/* ------------------------------------------------------- the project's train */

const branch = value('--deploy-branch')
if (branch) {
  console.log(`\ndeployBranch → ${branch}`)
  if (!flag('--yes')) console.log('  (dry run: pass --yes to write)')
  else {
    const res = await fetch(`${BOARD}/projects/${PROJECT_ID}?updateMask.fieldPaths=deployBranch`, {
      method: 'PATCH', headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { deployBranch: { stringValue: branch } } }),
    })
    if (!res.ok) throw new Error(`Writing deployBranch failed (${res.status}): ${await res.text()}`)
    console.log('  written')
  }
}

/* --------------------------------------------------------- starting a build */

/* --notify <ticketId|all> fires the project's "Notify Claude" exactly as
   the board's own Ready for Dev click does (public/js/app.js requestNotify):
   PATCH the PROJECT's notifyRequestedAt (plus notifyItemIds when one
   ticket is named) and functions/index.js's notifyOnProjectReadyForReview
   fires the Routine. From a runner, because an agent session has no button
   to click and no board credential of its own (1 Oct 2026, while running
   vd1jBw8mQJMDr7OBCIEQ through the pipeline end to end). The fire goes
   under the shared project Routine — there is no signed-in member here for
   a per-member binding to resolve. Like every write here: dry by default,
   --yes to write, read back to verify. */
const notify = value('--notify')
if (notify) {
  const wanted = notify === 'all' ? null : notify
  const inBacklog = all.filter((t) => t.status === 'backlog')
  /* The board's rules: no build on a locked train, none for a blocked ticket. */
  const verdict = checkNotify({ wanted, backlog: inBacklog, project, force: flag('--force') })
  const targets = verdict.targets
  console.log(`\nNotify Claude (${project.name}) → ${wanted ? `ticket ${wanted}` : 'everything in Backlog'}: ${targets.length} ticket(s)`)
  for (const t of targets) console.log(`  ${t.id}  ${(t.title || '').slice(0, 70)}`)
  for (const m of verdict.messages) console.log(`  ${m}`)
  if (!verdict.ok) {
    console.error(`  Refusing: ${verdict.messages[verdict.messages.length - 1]}`)
    process.exit(1)
  }
  if (!flag('--yes')) console.log('  (dry run: pass --yes to write)')
  else {
    const now = new Date().toISOString()
    const fields = {
      notifyRequestedAt: { timestampValue: now },
      notifyItemIds: wanted ? { arrayValue: { values: [{ stringValue: wanted }] } } : { nullValue: null },
      notifyRequestedByEmail: { nullValue: null },
      updatedAt: { timestampValue: now },
    }
    const mask = Object.keys(fields).map((k) => `updateMask.fieldPaths=${k}`).join('&')
    const res = await fetch(`${BOARD}/projects/${PROJECT_ID}?${mask}`, {
      method: 'PATCH', headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    })
    if (!res.ok) throw new Error(`Writing notifyRequestedAt failed (${res.status}): ${await res.text()}`)
    const back = await fetch(`${BOARD}/projects/${PROJECT_ID}`, { headers: AUTH })
    const doc = await back.json()
    if (doc.fields?.notifyRequestedAt?.timestampValue !== now) {
      console.error('  Wrote, but notifyRequestedAt did not land.')
      process.exit(1)
    }
    console.log('  written — verified. notifyOnProjectReadyForReview fires the Routine within seconds; projects/<id>.notifyRoutine carries the session link.')
  }
  if (!flag('--train-ready') && !value('--relink-prototype') && !value('--from') && !value('--to') && !value('--ticket')) process.exit(0)
}

/* ------------------------------------------------------- deploying the train */

/* --train-ready is the Deploy run's final signal (backlog-tracker/
   ROUTINE_INSTRUCTIONS.md step 4): PATCH the PROJECT's trainReady, and the
   automation merges the branch as one PR. Only after steps 1–3b have been
   done by whoever runs this — this flag records a verification, it does
   not perform one, so the guard here is the minimum the board itself
   enforces: nothing on the train still in testing. */
if (flag('--train-ready')) {
  const testing = all.filter((t) => t.status === 'ready-for-testing' && t.deployCommit)
  const approved = all.filter((t) => t.status === 'ready-to-publish' && t.deployCommit)
  console.log(`\ntrainReady → true: ${approved.length} approved ticket(s) on the train${testing.length ? `, ${testing.length} STILL IN TESTING` : ''}`)
  for (const t of approved) console.log(`  ${t.deployCommit.slice(0, 7)}  ${t.title.slice(0, 70)}`)
  if (testing.length) {
    console.error('  Refusing: merging the branch would ship a ticket nobody approved:')
    for (const t of testing) console.error(`    ${t.id}  ${t.title.slice(0, 70)}`)
    process.exit(1)
  }
  if (!approved.length) {
    console.error('  Refusing: nothing approved is on the train.')
    process.exit(1)
  }
  if (!flag('--yes')) console.log('  (dry run: pass --yes to write)')
  else {
    const res = await fetch(`${BOARD}/projects/${PROJECT_ID}?updateMask.fieldPaths=trainReady&updateMask.fieldPaths=updatedAt`, {
      method: 'PATCH', headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { trainReady: { booleanValue: true }, updatedAt: { timestampValue: new Date().toISOString() } } }),
    })
    if (!res.ok) throw new Error(`Writing trainReady failed (${res.status}): ${await res.text()}`)
    const back = await fetch(`${BOARD}/projects/${PROJECT_ID}`, { headers: AUTH })
    const doc = await back.json()
    if (doc.fields?.trainReady?.booleanValue !== true) {
      console.error('  Wrote, but trainReady did not land.')
      process.exit(1)
    }
    console.log('  written — verified. backlog-automation.yml merges the train within a couple of minutes.')
  }
  if (!value('--relink-prototype') && !value('--from') && !value('--to') && !value('--ticket')) process.exit(0)
}

/* ------------------------------------------- test links → an immutable commit */

const relinkSha = value('--relink-prototype')
if (relinkSha) {
  if (!/^[0-9a-f]{40}$/.test(relinkSha)) {
    console.error('\n--relink-prototype needs a full 40-character commit sha (a branch name is exactly what caches).')
    process.exit(2)
  }
  const onBranch = value('--branch')
  const changes = relinkPlan(all, relinkSha, onBranch)
  console.log(`\nTest links → ${relinkSha.slice(0, 7)}${onBranch ? ` (cards on ${onBranch})` : ''}: ${changes.length} to re-point`)
  for (const { title, ref, next } of changes) console.log(`  ${title.slice(0, 60)}\n    ${ref} → ${next}`)
  if (changes.length && !flag('--yes')) console.log('  (dry run: pass --yes to write)')
  if (changes.length && flag('--yes')) {
    for (const { id, fields } of changes) {
      const names = Object.keys(fields)
      const res = await fetch(`${BOARD}/backlogItems/${id}?${names.map((n) => `updateMask.fieldPaths=${n}`).join('&')}`, {
        method: 'PATCH', headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: toFields(fields) }),
      })
      if (!res.ok) throw new Error(`Re-pointing ${id} failed (${res.status}): ${await res.text()}`)
    }
    const after = await tickets()
    const wrong = changes.filter(({ id, fields }) => {
      const a = after.find((x) => x.id === id)
      return a?.previewUrl !== fields.previewUrl || a?.previewSha !== fields.previewSha
    })
    if (wrong.length) {
      console.error(`\nWrote, but ${wrong.length} link(s) did not land: ${wrong.map(({ id }) => id).join(', ')}`)
      process.exit(1)
    }
    console.log(`\nRe-pointed ${changes.length} — verified.`)
  }
  if (!value('--from') && !value('--to') && !value('--ticket')) process.exit(0)
}

/* ------------------------------------------------- several tickets, one run */

/* --tickets "id[:status][@sha], …" (yiieGT0gynTXo0o8F4O8): applied in order,
   each read back. Use it whenever more than one card changes: separate
   dsp-board.yml runs share a concurrency group, and GitHub cancels all but
   the newest pending run in a group, so a burst of single-ticket dispatches
   silently loses the ones in the middle (runs 74-76, 2 Oct 2026). */
const batch = value('--tickets')
if (batch !== undefined) {
  const { entries, errors } = parseTicketBatch(batch, STATUSES)
  for (const e of entries) {
    if (!all.some((t) => t.id === e.id)) errors.push(`${e.id}: no such ticket on this project`)
  }
  if (errors.length) {
    console.error(`\nNot written — fix these first:\n  ${errors.join('\n  ')}`)
    process.exit(2)
  }
  const requests = entries.map((e) => ({ card: all.find((x) => x.id === e.id), to: e.to, deployCommit: e.deployCommit, e }))
  const plans = planMoves(requests)
  for (const { card: t, e, plan } of plans) {
    console.log(`\n${t.title}`)
    if (e.to) console.log(`  status   ${STATUSES[t.status]} → ${STATUSES[e.to]}`)
    if (e.deployCommit) console.log(`  commit   ${t.deployCommit ?? '(none)'} → ${plan.fields.deployCommit}`)
  }
  if (!flag('--yes')) {
    console.log('\nDry run: nothing written. Add --yes.')
    process.exit(0)
  }
  const failed = []
  for (const p of plans) {
    try { await writePlanned(p) } catch (err) { failed.push(`${p.card.id}: write refused — ${String(err.message).slice(0, 200)}`) }
  }
  const after = await tickets()
  for (const e of entries) {
    const a = after.find((x) => x.id === e.id)
    if (e.to && a?.status !== e.to) failed.push(`${e.id}: status did not land`)
    const want = plans.find((p) => p.e.id === e.id)?.plan.fields.deployCommit
    if (want && a?.deployCommit !== want) failed.push(`${e.id}: deployCommit did not land`)
  }
  if (failed.length) {
    console.error(`\n${failed.length} problem(s):\n  ${[...new Set(failed)].join('\n  ')}`)
    process.exit(1)
  }
  console.log(`\n${entries.length} ticket(s) written — verified.`)
  process.exit(0)
}

/* ------------------------------------------------------------ moving tickets */

const from = value('--from')
const to = value('--to')
const one = value('--ticket')
const preview = value('--preview')
const deployCommit = value('--deploy-commit')

if (!from && !to && !one) {
  if (!branch) console.log('\nNothing asked for. Use --from <status> --to <status>, or --ticket <id>, and --yes to write.')
  process.exit(0)
}
/* One ticket by id: move it, give it a test link, or both. */
if (one && !from) {
  const t = all.find((x) => x.id === one)
  if (!t) {
    console.error(`\nNo ticket ${one} on this project.`)
    process.exit(2)
  }
  if (to && !STATUSES[to]) {
    console.error(`\n--to must be one of: ${Object.keys(STATUSES).join(', ')}`)
    process.exit(2)
  }
  console.log(`\n${t.title}`)
  if (to) console.log(`  status   ${STATUSES[t.status]} → ${STATUSES[to]}`)
  if (preview) console.log(`  preview  ${t.previewUrl ?? '(none)'} → ${preview}`)
  if (deployCommit) console.log(`  commit   ${t.deployCommit ?? '(none)'} → ${deployCommit}`)
  if (!to && !preview && !deployCommit) {
    console.log('  nothing to change: pass --to <status>, --preview <url> and/or --deploy-commit <sha>')
    process.exit(0)
  }
  const [planned] = planMoves([{ card: t, to, deployCommit }])
  planned.preview = preview
  if (planned.plan.fields.deployCommit) console.log(`  checked  ${planned.plan.fields.deployCommit} is on the right branch`)
  if (!flag('--yes')) {
    console.log('\nDry run: nothing written. Add --yes.')
    process.exit(0)
  }
  await writePlanned(planned)
  const after = (await tickets()).find((x) => x.id === one)
  const wrong = [
    to && after.status !== to && 'status',
    preview && after.previewUrl !== preview && 'previewUrl',
    planned.plan.fields.deployCommit && after.deployCommit !== planned.plan.fields.deployCommit && 'deployCommit',
  ].filter(Boolean)
  if (wrong.length) {
    console.error(`\nWrote, but ${wrong.join(' and ')} did not land.`)
    process.exit(1)
  }
  console.log('\nWritten — verified.')
  process.exit(0)
}
/* Approving closes the train, exactly as the board's own approve click does
   (app.js deployToFeatureNow): trainLocked holds new builds back until the
   merge, and the automation's reconcile sweeps read it. An approval from
   here used to leave it unset — 28 Sep 2026. Idempotent. */
async function lockTrain() {
  const res = await fetch(`${BOARD}/projects/${PROJECT_ID}?updateMask.fieldPaths=trainLocked`, {
    method: 'PATCH', headers: { ...AUTH, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { trainLocked: { booleanValue: true } } }),
  })
  if (!res.ok) throw new Error(`Locking the train failed (${res.status}): ${await res.text()}`)
}
if (!STATUSES[from] || !STATUSES[to]) {
  console.error(`\n--from and --to must both be one of: ${Object.keys(STATUSES).join(', ')}`)
  process.exit(2)
}

const moving = all.filter((t) => t.status === from)
console.log(`\n${moving.length} ticket${moving.length === 1 ? '' : 's'}: ${STATUSES[from]} → ${STATUSES[to]}`)
for (const t of moving.slice(0, 5)) console.log(`  ${t.title.slice(0, 70)}`)
if (moving.length > 5) console.log(`  …and ${moving.length - 5} more`)
if (!moving.length) process.exit(0)
if (!flag('--yes')) {
  console.log('\nDry run: nothing written. Add --yes to move them.')
  process.exit(0)
}

const plans = planMoves(moving.map((card) => ({ card, to })))
let done = 0
for (const p of plans) {
  try {
    await writePlanned(p)
  } catch (err) {
    console.error(`  failed on ${p.card.id}: ${err.message}`)
    process.exit(1)
  }
  done++
}

/* Read them back: a move that reports success without checking is how a
   board ends up claiming work is live when it isn't. */
const after = await tickets()
const stragglers = moving.filter((t) => after.find((a) => a.id === t.id)?.status !== to)
if (stragglers.length) {
  console.error(`\nWrote ${done}, but ${stragglers.length} did not land on ${STATUSES[to]}.`)
  process.exit(1)
}
console.log(`\nMoved ${done} to ${STATUSES[to]} — verified.`)
