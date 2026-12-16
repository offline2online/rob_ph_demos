#!/usr/bin/env node
// Pushes the question bank to personalisationhub.com from a Deploy session, with the session's own ph-mcp credential
// (PH_WP_MCP_AUTH, the one every other deploy write to the site already uses), when the PH Agent Console's sync has no
// credential of its own (Settings → Integrations & MCP, "phwordpress"). 17 Dec 2026: the FAQ migration's step 3 stopped
// twice on that missing console key while the Deploy session held a working ph-mcp login the whole time.
//
// It runs the console's own sync engine (backlog-tracker/functions/site-questions-sync.js, createSiteQuestionSync):
// the same plan (site-questions-core.js planSync), the same duplicate refusal, the same read-back of every push, the
// same cache refresh, signed in as ph-mcp and checked to be ph-mcp. Only its Firestore is replaced by memory, seeded
// from the bank as the PH Agent Console MCP returns it, so nothing is written to the console from here: the console's
// sync records stay "pending" until its own credential is set, and its next run then finds WordPress already equal
// and marks each entry synced, writing nothing to the site.
//
//   node ph-website/tools/faq-bank-push.mjs --entries <file> --pages <file> [--dry-run] [--page <id>]
//
//   --entries  list_site_questions {includeRetired: true} saved as JSON ({questions: [...]} or the array)
//   --pages    the synced pages: get_sync_status saved as JSON (its syncedPages / pages), or an array of page ids
//   --page     one page's entries only (default: every synced page, no drift handling of entries the bank does not own)
//   --dry-run  list what would change, write nothing
//
// Exit 0: every action synced, unpublished or skipped. 1: an entry failed or was refused (listed). 2: could not run
// (no PH_WP_MCP_AUTH, the login is not ph-mcp, a file unreadable): nothing was written.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const FN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'backlog-tracker', 'functions');
const core = require(path.join(FN, 'site-questions-core.js'));
const { createSiteQuestionSync } = require(path.join(FN, 'site-questions-sync.js'));

/** The bank's entries, normalised exactly as the console loads them. */
export function entriesFrom(json) {
  const list = Array.isArray(json) ? json : (json && (json.questions || json.entries)) || [];
  return list.filter((x) => x && x.id).map((x) => core.normaliseEntry(String(x.id), x));
}

/** The synced page ids from get_sync_status's answer, or a plain array of ids / {id, synced} pages. */
export function syncedPagesFrom(json) {
  let list = Array.isArray(json) ? json : (json && (json.syncedPages || json.pages)) || [];
  const out = [];
  for (const p of list) {
    if (typeof p === 'number' || typeof p === 'string') { out.push({ id: String(p), synced: true }); continue; }
    if (!p) continue;
    const id = p.id != null ? p.id : p.pageId;
    if (id == null || p.synced === false) continue;
    out.push({ id: String(id), synced: true, path: p.path || '' });
  }
  return out;
}

/** A Firestore stand-in, just what createSiteQuestionSync uses: collection().get/doc().get/set/add and runTransaction. */
export function memoryDb(seed = {}) {
  const cols = new Map();
  const col = (name) => { if (!cols.has(name)) cols.set(name, new Map()); return cols.get(name); };
  for (const [name, docs] of Object.entries(seed)) for (const [id, d] of Object.entries(docs)) col(name).set(id, { ...d });
  let auto = 0;
  const docRef = (name, id) => ({
    id,
    async get() { const d = col(name).get(id); return { id, exists: !!d, data: () => (d ? { ...d } : undefined) }; },
    async set(d, opts) { const cur = opts && opts.merge ? col(name).get(id) || {} : {}; col(name).set(id, { ...cur, ...d }); },
  });
  const db = {
    collection: (name) => ({
      doc: (id) => docRef(name, String(id)),
      async get() { return { docs: [...col(name).entries()].map(([id, d]) => ({ id, exists: true, data: () => ({ ...d }) })) }; },
      async add(d) { const id = `m${++auto}`; col(name).set(id, { ...d }); return docRef(name, id); },
    }),
    async runTransaction(fn) {
      return fn({ get: (ref) => ref.get(), set: (ref, d, opts) => { ref.set(d, opts); } });
    },
    dump: (name) => Object.fromEntries(col(name)),
  };
  return db;
}

function parseArgs(argv) {
  const a = { entries: null, pages: null, page: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => { if (i + 1 >= argv.length) throw new Error(`${k} needs a value`); return argv[++i]; };
    if (k === '--entries') a.entries = v();
    else if (k === '--pages') a.pages = v();
    else if (k === '--page') a.page = Number(v());
    else if (k === '--dry-run') a.dryRun = true;
    else throw new Error(`unknown option ${k}`);
  }
  if (!a.entries || !a.pages) throw new Error('--entries and --pages are required');
  return a;
}

export async function main(argv, env = process.env, fetchImpl = globalThis.fetch) {
  let a, entries, pages;
  try {
    a = parseArgs(argv);
    entries = entriesFrom(JSON.parse(fs.readFileSync(a.entries, 'utf8')));
    pages = syncedPagesFrom(JSON.parse(fs.readFileSync(a.pages, 'utf8')));
  } catch (e) { console.error('faq-bank-push: COULD NOT RUN: ' + e.message); return 2; }
  const basic = String(env.PH_WP_MCP_AUTH || '').trim();
  if (!basic) { console.error('faq-bank-push: COULD NOT RUN: PH_WP_MCP_AUTH is not set in this session (base64 of ph-mcp:<application password>)'); return 2; }
  if (!entries.length) { console.error('faq-bank-push: COULD NOT RUN: no bank entries in ' + a.entries); return 2; }
  if (!pages.length) { console.error('faq-bank-push: COULD NOT RUN: no synced page in ' + a.pages + ' (mark the pages synced with set_site_question_page_sync first)'); return 2; }
  const db = memoryDb({ siteQuestionPages: Object.fromEntries(pages.map((p) => [p.id, { synced: true, path: p.path }])) });
  const sync = createSiteQuestionSync({ db, getBasic: async () => basic, loadEntries: async () => entries, fetch: fetchImpl, logger: console });
  const out = await sync.run(a.page ? { pageId: a.page, dryRun: a.dryRun, by: 'deploy-session' } : { all: true, dryRun: a.dryRun, by: 'deploy-session' });
  if (out.error) { console.error('faq-bank-push: COULD NOT RUN: ' + out.error); return 2; }
  const shown = out.actions.filter((x) => x.kind !== 'console-only');
  for (const x of shown) console.log(`${String(x.outcome || x.kind).padEnd(12)} ${x.kind.padEnd(10)} page ${x.pageId || '-'} ${x.id || x.bankId || x.wpPostId || ''}${x.reason ? ' · ' + x.reason : ''}${x.error ? ' · ' + x.error : ''}`);
  console.log('faq-bank-push: ' + (a.dryRun ? 'DRY RUN, nothing written: ' : '') + JSON.stringify(out.counts) + (out.cacheRefresh ? ' caches ' + JSON.stringify(out.cacheRefresh) : ''));
  const bad = shown.filter((x) => x.outcome === 'failed' || x.outcome === 'refused' || x.kind === 'refuse');
  if (bad.length) { console.error(`faq-bank-push: ${bad.length} entr${bad.length === 1 ? 'y' : 'ies'} failed or refused (above)`); return 1; }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error('faq-bank-push: COULD NOT RUN: ' + (e && e.stack || e)); process.exit(2); });
}
