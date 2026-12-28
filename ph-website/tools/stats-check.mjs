#!/usr/bin/env node
/* Weekly source check for the in-store retail media statistics page
   (ph-website/data/retail-media-stats.json; ticket Ln0LKfIbrUTiRubxMAtq; ph-website/README.md ->
   "In-store retail media statistics page").

     node ph-website/tools/stats-check.mjs                      # check every live figure, write the report, dry run
     node ph-website/tools/stats-check.mjs --file               # ... and file one PH Website ticket if anything changed (needs BOARD_API_KEY or BOARD_ACCESS_TOKEN)
     node ph-website/tools/stats-check.mjs --data <copy.json>   # check a test copy of the data instead
     node ph-website/tools/stats-check.mjs --out <report.json>  # where the dated JSON report goes (default: stats-report-<date>.json in the cwd)
     node ph-website/tools/stats-check.mjs --today 2027-01-04   # pretend it is that day (the quarterly rule)
     node ph-website/tools/stats-check.mjs --quarterly          # file the quarterly full-review ticket whatever the date
     node ph-website/tools/stats-check.mjs --verify <url> "<quote>"   # one source: does it answer and carry the quote?

   For every figure with status "live" it opens sourceUrl (PDFs through pdftotext), and records a finding when the source does not
   answer, when the stored quote is no longer in it, when the value (as written in the quote) is no longer in it, or when the figure's
   optional editionCheck finds a newer edition of the same report. It never edits the data file or the site. With findings and --file
   it files ONE Backlog ticket on the PH Website project listing them all (or comments on the open one an earlier run filed, if it is
   still open); with no findings it files nothing. On the first Monday of January, April, July and October it also files the
   quarterly full-review ticket (once per quarter). Without --file, or without a board credential, it prints the ticket(s) it would file.

   It runs every week by itself: backlog-tracker/scripts/stats-check-sweep.js, called by the backlog automation, holds the schedule.

   Exit codes: 0 no findings, 1 findings, 2 could not run (bad data file, usage, no pdftotext). */
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const DATA_PATH = join(ROOT, 'ph-website', 'data', 'retail-media-stats.json')
export const PROJECT_ID = 'ezm0maxN6hmtogaW5M2P' // PH Website on the PH Agent Console
const FIREBASE_KEY = 'AIzaSyDzG5MzavLWyKU7NXfTPskuWbFYFlc5W3g'
const BOARD = 'https://firestore.googleapis.com/v1/projects/backlog-tracker-e4ed2/databases/(default)/documents'
const AUTHOR = 'backlog-automation'
export const TICKET_PREFIX = 'Retail media statistics: weekly source check found'
export const QUARTERLY_PREFIX = 'Retail media statistics: quarterly review'
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 ph-stats-check'

/* ------------------------------------------------------------------ text */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"', ndash: '-', mdash: '-', hellip: '...', percnt: '%', pound: '£', euro: '€', dollar: '$', shy: '' }

export function htmlToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr|\/td|\/th)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENTITIES ? ENTITIES[n.toLowerCase()] : m))
}

/* Lower case, one kind of quote, dash and space, no thousands separators, no soft hyphen or ligature, so a quote matches whatever
   typography the publisher's page or PDF uses. */
export function normalise(s) {
  return String(s)
    .normalize('NFKC')
    .replace(/[­​‌‍﻿]/g, '')
    .replace(/[‘’‚‛′`´]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/-\s*\n\s*/g, '-')
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:%)])/g, '$1')
    .replace(/([($])\s+/g, '$1')
    .toLowerCase()
    .trim()
}

/* The figure's value as the quote writes it must be in the source: "87" for 87 percent, "2x", "1.5", "61.4". */
export function valueTokens(value) {
  const v = String(value).trim()
  return v ? [normalise(v)] : []
}

export function quoteFound(text, quote) {
  return normalise(text).includes(normalise(quote))
}

export function valueFound(text, value) {
  const t = normalise(text)
  return valueTokens(value).every((tok) => {
    const esc = tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(^|[^0-9.])${esc}($|[^0-9])`).test(t)
  })
}

/* The sentence in the source most like the stored quote (shared words), offered as the candidate when the quote has gone. */
export function closestSentence(text, quote) {
  const words = (s) => new Set(normalise(s).split(/[^a-z0-9.%$]+/).filter((w) => w.length > 2))
  const want = words(quote)
  let best = ''
  let score = 0
  for (const s of String(text).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)) {
    if (s.length > 600) continue
    const have = words(s)
    let n = 0
    for (const w of want) if (have.has(w)) n++
    const sc = n / Math.max(want.size, 1)
    if (sc > score) { score = sc; best = s.trim() }
  }
  return score >= 0.4 ? best : ''
}

/* ------------------------------------------------------------------ fetching */

function pdfToText(buf) {
  const dir = mkdtempSync(join(tmpdir(), 'ph-stats-'))
  try {
    const f = join(dir, 'source.pdf')
    writeFileSync(f, buf)
    return execFileSync('pdftotext', ['-q', '-enc', 'UTF-8', f, '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  } catch (e) {
    // No pdftotext is this machine's problem, not a dead source: the run stops (exit 2) instead of reporting every PDF.
    if (e.code === 'ENOENT') throw Object.assign(new Error('pdftotext is not installed (poppler-utils), so PDF sources cannot be read'), { cannotRun: true })
    throw e
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/* { ok, status, finalUrl, text, error } for one URL. A PDF is read with pdftotext (poppler-utils). */
export async function fetchSource(url, { timeoutMs = 45000, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-GB,en;q=0.9' },
    })
    const buf = Buffer.from(await res.arrayBuffer())
    const type = String(res.headers.get('content-type') || '')
    const isPdf = /pdf/i.test(type) || buf.subarray(0, 5).toString('latin1') === '%PDF-'
    let text = ''
    if (res.ok) text = isPdf ? pdfToText(buf) : htmlToText(buf.toString('utf8'))
    return { ok: res.ok, status: res.status, finalUrl: res.url || url, text, pdf: isPdf }
  } catch (e) {
    if (e?.cannotRun) throw e
    return { ok: false, status: 0, finalUrl: url, text: '', error: String(e?.cause?.code || e?.name || e?.message || e) }
  }
}

/* fetchSource for one run: each URL is opened once however many figures cite it, and a source that did not answer, or answered 429 or
   5xx, is tried once more before it counts as failed. */
export function sourceReader({ fetchImpl, retryMs = 5000 } = {}) {
  const seen = new Map()
  const read = async (url) => {
    const r = await fetchSource(url, { fetchImpl })
    if (r.ok || !(r.status === 0 || r.status === 429 || r.status >= 500)) return r
    await new Promise((done) => setTimeout(done, retryMs))
    return fetchSource(url, { fetchImpl })
  }
  return (url) => {
    if (!seen.has(url)) seen.set(url, read(url))
    return seen.get(url)
  }
}

/* The number now standing where the stored value stood, read from the closest sentence ('' when it cannot be told). */
export function newValueFrom(candidate, f) {
  const nums = (s) => normalise(s).match(/\d+(?:\.\d+)?/g) || []
  const old = nums(String(f.value))[0]
  const was = nums(f.quote)
  const is = nums(candidate || '')
  if (!old || is.includes(old)) return ''
  const at = was.indexOf(old)
  if (at >= 0 && was.length === is.length) return is[at]
  const fresh = is.filter((x) => !was.includes(x))
  return fresh.length === 1 ? fresh[0] : ''
}

/* ------------------------------------------------------------------ the data */

const REQUIRED = ['id', 'section', 'sentence', 'value', 'unit', 'measures', 'year', 'publisher', 'sourceTitle', 'sourceUrl', 'quote', 'lastVerified', 'status']

/* Problems with the data file itself (shape, not the sources): [] when it is well formed. */
export function validateData(data) {
  const out = []
  if (!data || !Array.isArray(data.figures)) return ['the file has no "figures" array']
  if (!Array.isArray(data.sections) || !data.sections.length) out.push('the file has no "sections" array')
  if (!data.page || !data.page.h1) out.push('the file has no "page" block')
  if (!Array.isArray(data.faq)) out.push('the file has no "faq" array')
  const ids = new Set()
  const sections = new Set((data.sections || []).map((s) => s.id))
  for (const [i, f] of data.figures.entries()) {
    const at = f && f.id ? f.id : `#${i}`
    for (const k of REQUIRED) if (f?.[k] === undefined || f?.[k] === null || f?.[k] === '') out.push(`${at}: missing ${k}`)
    if (!f) continue
    if (ids.has(f.id)) out.push(`${at}: duplicate id`)
    ids.add(f.id)
    if (!sections.has(f.section)) out.push(`${at}: unknown section ${f.section}`)
    if (!['live', 'retired'].includes(f.status)) out.push(`${at}: status must be live or retired`)
    if (!/^https:\/\//.test(String(f.sourceUrl || ''))) out.push(`${at}: sourceUrl must be https`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.lastVerified || ''))) out.push(`${at}: lastVerified must be YYYY-MM-DD`)
    if (f.value !== undefined && !normalise(f.quote || '').includes(normalise(String(f.value)))) out.push(`${at}: the value "${f.value}" is not in its quote`)
    if (f.value !== undefined && !String(f.sentence || '').includes(String(f.value).replace(/x$/, ''))) out.push(`${at}: the value "${f.value}" is not in its sentence`)
  }
  const live = new Set(data.figures.filter((f) => f && f.status === 'live').map((f) => f.id))
  for (const [i, qa] of (data.faq || []).entries()) {
    const refs = [...String(qa?.a || '').matchAll(/\{\{([a-z0-9-]+)\}\}/g)].map((m) => m[1])
    for (const r of refs) if (!ids.has(r)) out.push(`faq ${i + 1}: {{${r}}} is not a figure id`)
    if (!refs.some((r) => live.has(r))) out.push(`faq ${i + 1}: quotes no live figure`)
  }
  return out
}

export function loadData(path = DATA_PATH) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/* ------------------------------------------------------------------ the check */

/* One figure: { id, url, status, findings: [{ kind, detail, candidate? }] }. */
export async function checkFigure(f, { fetchImpl, read = sourceReader({ fetchImpl }) } = {}) {
  const r = await read(f.sourceUrl)
  const findings = []
  if (!r.ok) {
    findings.push({ kind: 'dead-link', detail: r.status ? `the source answered HTTP ${r.status}` : `the source did not answer (${r.error || 'no response'})` })
  } else {
    if (!quoteFound(r.text, f.quote)) {
      const candidate = closestSentence(r.text, f.quote)
      findings.push({ kind: 'quote-changed', detail: 'the stored quote is no longer in the source', ...(candidate ? { candidate } : {}) })
    }
    if (!valueFound(r.text, f.value)) findings.push({ kind: 'value-changed', detail: `the value "${f.value}" is no longer in the source` })
  }
  if (f.editionCheck && f.editionCheck.url && f.editionCheck.pattern) {
    const e = await read(f.editionCheck.url)
    if (e.ok) {
      const re = new RegExp(f.editionCheck.pattern, 'gi')
      let newest = Number(f.editionCheck.edition || f.year)
      let match = ''
      for (const m of e.text.matchAll(re)) {
        const y = Number(m[1])
        if (y > newest) { newest = y; match = m[0] }
      }
      if (match) findings.push({ kind: 'newer-edition', detail: `${f.editionCheck.url} lists a newer edition: "${match.trim()}"`, candidate: f.editionCheck.url })
    }
  }
  return { id: f.id, url: f.sourceUrl, httpStatus: r.status, finalUrl: r.finalUrl, findings }
}

export async function runCheck(data, { fetchImpl, concurrency = 4, retryMs } = {}) {
  const read = sourceReader({ fetchImpl, retryMs })
  const live = data.figures.filter((f) => f.status === 'live')
  const results = new Array(live.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(concurrency, live.length) }, async () => {
    while (next < live.length) {
      const i = next++
      results[i] = await checkFigure(live[i], { read })
    }
  }))
  return results
}

/* First Monday of January, April, July or October (UTC date). */
export function isQuarterlyDay(day) {
  const d = new Date(`${day}T00:00:00Z`)
  return d.getUTCDay() === 1 && [0, 3, 6, 9].includes(d.getUTCMonth()) && d.getUTCDate() <= 7
}

export function quarterOf(day) {
  const d = new Date(`${day}T00:00:00Z`)
  return `${d.getUTCFullYear()} Q${Math.floor(d.getUTCMonth() / 3) + 1}`
}

const INTAKE_TAIL = (spec) => `\n\n## Dependencies\nNone\n\n## Spec reference\n${spec}`

/* The one ticket for a run's findings (null when there are none). */
export function findingsTicket(data, results, day) {
  const byId = new Map(data.figures.map((f) => [f.id, f]))
  const hits = results.filter((r) => r.findings.length)
  if (!hits.length) return null
  const lines = []
  for (const r of hits) {
    const f = byId.get(r.id)
    lines.push(`- **${f.id}** (${f.publisher}, ${f.year}): "${f.sentence}"`)
    lines.push(`  Source: ${f.sourceUrl}`)
    lines.push(`  Stored quote: "${f.quote}"`)
    const seen = newValueFrom(r.findings.find((x) => x.kind === 'quote-changed')?.candidate, f)
    lines.push(`  Old value: ${f.value} (${f.unit}). New value: ${seen ? `${seen}, read from the closest sentence now in the source (confirm it there)` : 'not read automatically; take it from the source'}.`)
    for (const x of r.findings) {
      lines.push(`  Finding (${x.kind}): ${x.detail}.`)
      if (x.candidate) lines.push(`  Proposed: ${x.kind === 'newer-edition' ? `check the newer edition at ${x.candidate} and replace the figure with its number, sentence and quote` : `"${x.candidate}" (closest sentence now in the source; confirm the number before using it)`}.`)
    }
    if (!r.findings.some((x) => x.candidate)) lines.push('  Proposed: find the figure in the publisher\'s current report and update value, sentence, quote and sourceUrl; if no original source can be opened, set status "retired".')
  }
  const title = `${TICKET_PREFIX} ${hits.length} figure${hits.length === 1 ? '' : 's'} to update (${day})`
  const desc = `## Outcome\nThe weekly source check of the in-store retail media statistics page (${day}) found ${hits.length} figure${hits.length === 1 ? '' : 's'} whose source changed. Update each in ph-website/data/retail-media-stats.json only (one entry per figure: value, sentence, quote, sourceUrl, year, lastVerified; or status "retired"), regenerate with node ph-website/tools/stats-build.mjs, and ship through the normal train and Deploy to Main. No Elementor editing. Never take a figure from a secondary blog; no figure without a source that opens.\n\n${lines.join('\n')}\n\n## Test steps\n1. node ph-website/tools/stats-check.mjs reports no finding for the figures above.\n2. php ph-website/tests/stats.test.php passes.\n3. Open each changed figure's source: it supports the new sentence.${INTAKE_TAIL('ph-website/README.md → "In-store retail media statistics page"')}`
  return { title, desc, count: hits.length }
}

export function quarterlyTicket(data, day) {
  const counts = data.sections.map(({ id, label }) => `- ${label}: ${data.figures.filter((f) => f.section === id && f.status === 'live').length} live figures`).join('\n')
  return {
    title: `${QUARTERLY_PREFIX} ${quarterOf(day)}: look for new figures in each section`,
    desc: `## Outcome\nQuarterly full review of the in-store retail media statistics page (/in-store-retail-media-statistics/), filed by the weekly source check on ${day}. For every section, look for new figures worth adding from original publishers (industry bodies, analyst firms, public company reports, government statistics), and newer editions of the reports already cited, not only re-check the existing figures. Keep 20 to 30 live figures. Add or change entries in ph-website/data/retail-media-stats.json only, regenerate with node ph-website/tools/stats-build.mjs, ship through the normal train. Never a secondary blog; no figure without a source that opens.\n\n${counts}\n\n## Test steps\n1. node ph-website/tools/stats-check.mjs reports no finding.\n2. php ph-website/tests/stats.test.php passes.\n3. Open five new or changed sources at random: each supports its figure.${INTAKE_TAIL('ph-website/README.md → "In-store retail media statistics page"')}`,
  }
}

/* ------------------------------------------------------------------ the board */

const str = (v) => ({ stringValue: String(v) })
const now = () => ({ timestampValue: new Date().toISOString() })

async function signIn(key) {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${FIREBASE_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'board-automation@backlog-tracker-e4ed2.firebaseapp.com', password: key, returnSecureToken: true }),
  })
  if (!res.ok) throw new Error(`Board sign-in failed (HTTP ${res.status})`)
  return (await res.json()).idToken
}

/* BOARD_ACCESS_TOKEN (the backlog automation's own Firestore token) is used as it is; else BOARD_API_KEY signs in. */
export async function connectBoard(key = process.env.BOARD_API_KEY, token = process.env.BOARD_ACCESS_TOKEN) {
  if (!key && !token) return null
  const headers = { Authorization: `Bearer ${token || (await signIn(key))}`, 'Content-Type': 'application/json' }
  return {
    /* Open tickets on the PH Website project whose title starts with prefix. */
    async openTickets(prefix) {
      const body = { structuredQuery: { from: [{ collectionId: 'backlogItems' }], where: { fieldFilter: { field: { fieldPath: 'projectId' }, op: 'EQUAL', value: str(PROJECT_ID) } } } }
      const r = await fetch(`${BOARD}:runQuery`, { method: 'POST', headers, body: JSON.stringify(body) })
      if (!r.ok) throw new Error(`Reading tickets failed (HTTP ${r.status})`)
      return (await r.json()).filter((x) => x.document).map((x) => ({ id: x.document.name.split('/').pop(), title: x.document.fields?.title?.stringValue || '', status: x.document.fields?.status?.stringValue || '' }))
        .filter((t) => t.title.startsWith(prefix) && !['published-live', 'archived'].includes(t.status))
    },
    async createTicket({ title, desc }) {
      const body = { fields: {
        projectId: str(PROJECT_ID), title: str(title.slice(0, 200)), desc: str(desc), type: str('feature'), category: str('PH Website'), status: str('backlog'),
        createdVia: str('stats-check'), createdByEmail: str(`${AUTHOR}@backlog-tracker-e4ed2.firebaseapp.com`), createdAt: now(), updatedAt: now(),
        notes: { arrayValue: { values: [{ mapValue: { fields: { author: str(AUTHOR), text: str('Filed by ph-website/tools/stats-check.mjs (weekly source check of the in-store retail media statistics).'), at: now() } } }] } },
      } }
      const r = await fetch(`${BOARD}/backlogItems`, { method: 'POST', headers, body: JSON.stringify(body) })
      if (!r.ok) throw new Error(`Creating a ticket failed (HTTP ${r.status})`)
      return (await r.json()).name.split('/').pop()
    },
    async addComment(id, text) {
      const doc = `projects/backlog-tracker-e4ed2/databases/(default)/documents/backlogItems/${id}`
      const body = { writes: [{ transform: { document: doc, fieldTransforms: [{ fieldPath: 'notes', appendMissingElements: { values: [{ mapValue: { fields: { author: str(AUTHOR), text: str(text), at: now() } } }] } }] }, currentDocument: { exists: true } }] }
      const r = await fetch(`${BOARD}:commit`, { method: 'POST', headers, body: JSON.stringify(body) })
      if (!r.ok) throw new Error(`Commenting on ${id} failed (HTTP ${r.status})`)
    },
  }
}

/* ------------------------------------------------------------------ CLI */

function arg(args, name) {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

export async function main(args = process.argv.slice(2), { fetchImpl, retryMs, board: boardIn, log = console.log } = {}) {
  if (args[0] === '--verify') {
    const [url, quote, value] = args.slice(1)
    if (!url) { log('usage: stats-check.mjs --verify <url> "<quote>" [value]'); return 2 }
    const r = await fetchSource(url, { fetchImpl })
    log(JSON.stringify({ url, httpStatus: r.status, finalUrl: r.finalUrl, pdf: r.pdf, chars: r.text.length, error: r.error,
      quoteFound: quote ? quoteFound(r.text, quote) : undefined, valueFound: value ? valueFound(r.text, value) : undefined,
      closest: quote && !quoteFound(r.text, quote) ? closestSentence(r.text, quote) : undefined }, null, 2))
    return r.ok && (!quote || quoteFound(r.text, quote)) && (!value || valueFound(r.text, value)) ? 0 : 1
  }
  const dataPath = resolve(arg(args, '--data') || DATA_PATH)
  const day = arg(args, '--today') || new Date().toISOString().slice(0, 10)
  const file = args.includes('--file')
  let data
  try { data = loadData(dataPath) } catch (e) { log(`Cannot read ${dataPath}: ${e.message}`); return 2 }
  const problems = validateData(data)
  if (problems.length) { log(`The data file is not well formed:\n- ${problems.join('\n- ')}`); return 2 }

  const results = await runCheck(data, { fetchImpl, retryMs })
  const ticket = findingsTicket(data, results, day)
  const quarterly = args.includes('--quarterly') || isQuarterlyDay(day) ? quarterlyTicket(data, day) : null
  const report = { checkedAt: new Date().toISOString(), day, data: dataPath.replace(`${ROOT}/`, ''), live: results.length,
    withFindings: results.filter((r) => r.findings.length).length, results, ticket: ticket ? { title: ticket.title } : null, quarterly: quarterly ? { title: quarterly.title } : null, actions: [] }
  const out = resolve(arg(args, '--out') || `stats-report-${day}.json`)
  const save = () => writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`)
  save()

  for (const r of results) log(`${r.findings.length ? 'CHANGED' : 'ok     '}  ${r.id}  HTTP ${r.httpStatus}${r.findings.map((x) => `  [${x.kind}] ${x.detail}`).join('')}`)
  log(`${results.length} live figures checked, ${report.withFindings} with findings. Report: ${out}`)

  const board = file ? (boardIn !== undefined ? boardIn : await connectBoard()) : null
  if (file && !board) log('Neither BOARD_API_KEY nor BOARD_ACCESS_TOKEN is set: dry run.')
  const dry = !board
  let filed = 0
  if (!ticket) log('Nothing changed: no ticket filed.')
  else {
    const open = board ? await board.openTickets(TICKET_PREFIX) : []
    if (open.length) {
      log(`${dry ? 'WOULD COMMENT' : 'COMMENTED'} on open ticket ${open[0].id}: ${ticket.title}`)
      if (!dry) await board.addComment(open[0].id, `The weekly source check on ${day} found these again:\n\n${ticket.desc.split('## Test steps')[0].replace(/^## Outcome\n/, '')}`)
      if (!dry) report.actions.push(`commented on open ticket ${open[0].id}`)
    } else {
      const id = dry ? '(dry run)' : await board.createTicket(ticket)
      if (!dry) { filed++; report.actions.push(`filed ticket ${id}`) }
      log(`${dry ? 'WOULD FILE' : 'FILED'} ${id}: ${ticket.title}\n${dry ? ticket.desc : ''}`)
    }
  }
  if (quarterly) {
    const open = board ? await board.openTickets(`${QUARTERLY_PREFIX} ${quarterOf(day)}`) : []
    if (open.length) {
      log(`Quarterly review for ${quarterOf(day)} already filed: ${open[0].id}`)
      if (!dry) report.actions.push(`quarterly review already filed as ${open[0].id}`)
    } else {
      const id = dry ? '(dry run)' : await board.createTicket(quarterly)
      if (!dry) { filed++; report.actions.push(`filed the quarterly review ${id}`) }
      log(`${dry ? 'WOULD FILE' : 'FILED'} ${id}: ${quarterly.title}`)
    }
  }
  save()
  log(`TICKETS_FILED=${filed}`)
  return report.withFindings ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code), (e) => { console.error(e.message || e); process.exit(2) })
}
