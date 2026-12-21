// node ph-website/tests/faq-bank-push.test.mjs : tools/faq-bank-push.mjs (17 Dec 2026) pushes the question bank with the Deploy
// session's own PH_WP_MCP_AUTH through the console's sync engine, against a fake ph-faq/v1. No network, no Firestore.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { main, entriesFrom, syncedPagesFrom, memoryDb } from '../tools/faq-bank-push.mjs';

const require = createRequire(import.meta.url);
const core = require('../../backlog-tracker/functions/site-questions-core.js');
let checks = 0;
const ok = (c, m) => { checks++; assert.ok(c, m); };

function fakeWp(user = 'ph-mcp') {
  const posts = new Map();
  let nextId = 500;
  const calls = [];
  const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  return {
    posts, calls,
    async fetch(url, opts = {}) {
      const u = new URL(url);
      const method = opts.method || 'GET';
      calls.push(`${method} ${u.pathname}`);
      const authed = opts.headers && opts.headers.Authorization;
      if (u.pathname.startsWith('/wp-json/') && !authed) return json(401, { message: 'not logged in' });
      if (u.pathname === '/wp-json/wp/v2/users/me') return json(200, { slug: user });
      if (u.pathname === '/wp-json/ph-faq/v1/entries' && method === 'GET') {
        const owner = Number(u.searchParams.get('owner_page_id')) || 0;
        return json(200, [...posts.values()].filter((v) => !owner || v.owner_page_id === owner).map((v) => ({ ...v })));
      }
      if (u.pathname === '/wp-json/ph-faq/v1/entries' && method === 'POST') {
        const b = JSON.parse(opts.body);
        let v = [...posts.values()].find((x) => x.bank_id === b.bank_id);
        if (!v) { v = { id: nextId++ }; posts.set(v.id, v); }
        Object.assign(v, { bank_id: b.bank_id, question: b.question, answer_html: core.wpAnswerHtml(b.answer), owner_page_id: Number(b.owner_page_id), order: Number(b.order), parent_bank_id: b.parent_bank_id || '', status: 'publish' });
        return json(200, { ...v });
      }
      const m = /^\/wp-json\/ph-faq\/v1\/entries\/([A-Za-z0-9_-]+)\/unpublish$/.exec(u.pathname);
      if (m) { const v = [...posts.values()].find((x) => x.bank_id === m[1]); if (!v) return json(404, { message: 'none' }); v.status = 'draft'; return json(200, { ...v }); }
      const pm = /^\/wp-json\/wp\/v2\/ph-faq\/(\d+)$/.exec(u.pathname);
      if (pm && method === 'POST') { const v = posts.get(Number(pm[1])); v.status = JSON.parse(opts.body).status; return json(200, { id: v.id, status: v.status }); }
      if (u.pathname === '/wp-json/ph-faq/v1/refresh') return json(200, { ok: true });
      return json(200, {});
    },
  };
}

// As list_site_questions returns an entry whose text passed its fact check (approval), which the sync requires.
const view = (id, f) => { const e = raw(id, f); return { ...e, approval: { hash: core.textHash(e), kind: 'review', model: 'claude-opus-5-6', at: null } }; };
const raw = (id, f) => ({ id, question: `Question ${id}?`, answer: `Answer for ${id}.`, ownerPath: '/broadsign-alternative/', ownerPageId: 10927, order: 1, status: 'published', source: { kind: 'existing-page', ref: '' }, slugs: [], parentId: null, ...f });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'faq-bank-push-'));
const write = (name, data) => { const p = path.join(tmp, name); fs.writeFileSync(p, JSON.stringify(data)); return p; };
const quiet = async (fn) => { const l = console.log, e = console.error; const out = []; console.log = (...a) => out.push(a.join(' ')); console.error = (...a) => out.push(a.join(' ')); try { return { code: await fn(), out: out.join('\n') }; } finally { console.log = l; console.error = e; } };

try {
  // Inputs as the PH Agent Console MCP returns them
  const entries = write('entries.json', { count: 4, questions: [view('a', { order: 1 }), view('b', { order: 2 }), view('c', { status: 'retired', order: 3 }), view('d', { ownerPageId: 3566, ownerPath: '/personalisation/', order: 1 })] });
  ok(entriesFrom(JSON.parse(fs.readFileSync(entries, 'utf8'))).length === 4, 'entriesFrom: list_site_questions output');
  ok(syncedPagesFrom({ syncedPages: [{ pageId: 10927, path: '/x/' }, { id: 1, synced: false }] }).map((p) => p.id).join() === '10927' && syncedPagesFrom([10927, '3566']).length === 2, 'syncedPagesFrom: get_sync_status pages or plain ids, unsynced left out');
  const pages = write('pages.json', [10927]);

  // No credential in the session: exit 2, nothing written
  let wp = fakeWp();
  let r = await quiet(() => main(['--entries', entries, '--pages', pages], {}, wp.fetch));
  ok(r.code === 2 && /PH_WP_MCP_AUTH/.test(r.out) && !wp.calls.length, 'no PH_WP_MCP_AUTH: exit 2, no call to the site');

  // A login that is not ph-mcp: exit 2, nothing written
  wp = fakeWp('admin');
  r = await quiet(() => main(['--entries', entries, '--pages', pages], { PH_WP_MCP_AUTH: 'cGgtbWNwOnB3' }, wp.fetch));
  ok(r.code === 2 && /not ph-mcp/.test(r.out) && !wp.calls.some((c) => c.startsWith('POST')), 'another user: exit 2, nothing written');

  // Dry run writes nothing
  wp = fakeWp();
  r = await quiet(() => main(['--entries', entries, '--pages', pages, '--dry-run'], { PH_WP_MCP_AUTH: 'cGgtbWNwOnB3' }, wp.fetch));
  ok(r.code === 0 && /DRY RUN/.test(r.out) && !wp.calls.some((c) => c.startsWith('POST')), 'dry run: lists, writes nothing');

  // The push: the synced page's published entries land, read back equal; the unsynced page's entry stays console-only
  r = await quiet(() => main(['--entries', entries, '--pages', pages], { PH_WP_MCP_AUTH: 'cGgtbWNwOnB3' }, wp.fetch));
  const pub = [...wp.posts.values()].filter((v) => v.status === 'publish');
  ok(r.code === 0, 'push: exit 0: ' + r.out);
  ok(pub.length === 2 && pub.map((v) => v.bank_id).sort().join() === 'a,b' && pub.every((v) => v.owner_page_id === 10927), 'push: the two published entries of the synced page, nothing for the retired or the unsynced page');
  ok(wp.calls.includes('POST /wp-json/ph-faq/v1/refresh'), 'push: the page\'s caches refreshed');

  // Run again: WordPress already equal, nothing written
  const before = wp.calls.filter((c) => c === 'POST /wp-json/ph-faq/v1/entries').length;
  r = await quiet(() => main(['--entries', entries, '--pages', pages], { PH_WP_MCP_AUTH: 'cGgtbWNwOnB3' }, wp.fetch));
  ok(r.code === 0 && wp.calls.filter((c) => c === 'POST /wp-json/ph-faq/v1/entries').length === before, 'a second run writes nothing (idempotent)');

  // A retired entry that WordPress still holds is unpublished
  const retire = write('entries2.json', { questions: [view('a', { order: 1 }), view('b', { order: 2, status: 'retired' })] });
  r = await quiet(() => main(['--entries', retire, '--pages', pages], { PH_WP_MCP_AUTH: 'cGgtbWNwOnB3' }, wp.fetch));
  ok(r.code === 0 && [...wp.posts.values()].find((v) => v.bank_id === 'b').status === 'draft', 'a retired entry is unpublished: ' + r.out);

  // memoryDb: what the engine needs
  const db = memoryDb({ x: { a: { n: 1 } } });
  await db.collection('x').doc('a').set({ m: 2 }, { merge: true });
  ok(JSON.stringify(db.dump('x').a) === '{"n":1,"m":2}', 'memoryDb: merge set');
  console.log(`faq-bank-push: all ${checks} checks passed`);
} catch (e) {
  console.error('faq-bank-push: FAIL: ' + e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
