#!/usr/bin/env node
// Clear Elementor's cache and warm the site again, as one step (25 Dec 2026, ticket VRtE4SUG5a6tJcRk39rL). ph-website/README.md ->
// "How a deploy works" -> "Clear Elementor's cache once, and warm the site in the same step".
//
// elementor-clear-cache deletes every generated stylesheet (/wp-content/uploads/elementor/css/post-<id>.css and its neighbours). PHP writes
// a page's files again only when it renders that page, and the edge keeps answering plain requests with its stored HTML, so PHP never runs
// and visitors get pages whose stylesheets are gone. So a clear is always followed by: every page of the page sitemap requested once with
// a cache-busting query (past the edge), then every Elementor stylesheet those pages link confirmed to answer 200 at the address a visitor
// uses. This file is the only one in ph-website/ that calls elementor-clear-cache: no tool can clear without warming.
//
//   node ph-website/tools/elementor-cache.mjs clear               DEPLOY ONLY: clear once, after the last page write, then warm and check
//   node ph-website/tools/elementor-cache.mjs warm                warm and check only (signed-out GETs; changes no content)
//   --pages </path/,/path/>   these pages only, instead of the page sitemap's
//
// Exit 0: every page rendered and every stylesheet answers 200. 1: a page or a stylesheet is missing. 2: something could not be checked
// (the edge rate limited or challenged us, the network failed, or the clear itself failed); run `warm` again in a few minutes.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools';
/** Requests in flight at once: polite to the edge, which challenges a burst. */
const AT_ONCE = 2;
const TRIES = 5;
/** The most time one run spends waiting out rate limits, all requests together. After it, each request is tried once. */
const MAX_WAIT_MS = 180000;

const locs = (xml) => [...String(xml).matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const bust = (url) => `${url}${url.includes('?') ? '&' : '?'}nc=${Date.now()}${Math.floor(Math.random() * 1e6)}`;

/** The Elementor stylesheets a page links, as absolute addresses, each once: its own post-<id>.css, its templates' and the shared ones. */
export function elementorStylesheets(html, base = SITE) {
  const out = new Set();
  for (const [tag] of String(html).matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel=["']?stylesheet/i.test(tag)) continue;
    const href = (/\bhref=["']([^"']+)["']/i.exec(tag) || [])[1];
    if (href && /\/uploads\/elementor\/css\/[^/?]+\.css/.test(href)) out.add(new URL(href.replace(/&amp;|&#0*38;/g, '&'), base).href);
  }
  return [...out];
}

/**
 * One GET with bounded backoff. { status, text }, or { cannot: <why> } when the edge kept answering 429, 503 or a challenge page, or the
 * network failed: that says nothing about the page. `opts.wait` is the run's shared waiting budget. Redirects are followed for a page; a
 * stylesheet's is reported as it is (a deleted one answers 302, then 404).
 */
async function get(url, opts, redirect) {
  for (let i = 1; ; i++) {
    let why;
    try {
      const r = await opts.fetch(url, { redirect, headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache', Pragma: 'no-cache' } });
      const text = await r.text();
      const challenge = !(r.status === 200 && /\/css\//.test(url)) && /<title>\s*Just a moment|cf_chl_opt|Attention Required! \| Cloudflare/i.test(text);
      if (r.status !== 429 && r.status !== 503 && !challenge) return { status: r.status, text };
      why = challenge ? 'a Cloudflare challenge page' : `HTTP ${r.status}`;
    } catch (e) {
      why = String((e.cause && e.cause.message) || e.message).split('\n')[0];
    }
    const ms = 10000 * i;
    if (i >= TRIES || opts.wait.left < ms) return { cannot: why };
    opts.wait.left -= ms;
    await opts.sleep(ms);
  }
}

/** fn over the list, AT_ONCE at a time. */
async function each(list, fn) {
  const todo = [...list];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (todo.length) await fn(todo.shift());
  }));
}

/** Every public page's address, from the site's page sitemap(s). Throws (cannot) when they cannot be read. */
async function sitemapPages(opts) {
  const read = async (u) => {
    const r = await get(bust(u), opts, 'follow');
    if (r.cannot || r.status !== 200) throw Object.assign(new Error(`${u}: ${r.cannot || 'HTTP ' + r.status}`), { cannot: true });
    return locs(r.text);
  };
  const out = new Set();
  for (const m of (await read(SITE + '/sitemaps.xml')).filter((u) => /\/page-sitemap\d*\.xml$/.test(u))) {
    for (const u of await read(m)) if (u.startsWith(SITE + '/')) out.add(u);
  }
  if (!out.size) throw Object.assign(new Error('the page sitemap lists no pages'), { cannot: true });
  return [...out];
}

/**
 * Render every public page once past the edge, then confirm the Elementor stylesheets they link. A page whose stylesheet is missing is
 * rendered once more before it is reported. Returns { code, pages, sheets, missing, unchecked }: code 1 when anything is missing, 2 when
 * nothing is but something could not be checked, 0 when all is well. Prints what it found.
 */
export async function warm({ pages, fetch: f = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log } = {}) {
  const opts = { fetch: f, sleep, wait: { left: MAX_WAIT_MS } };
  const missing = [];
  const unchecked = [];
  const users = new Map(); // stylesheet => the pages that link it
  const done = (n) => {
    missing.forEach((m) => log('  FAIL ' + m));
    unchecked.forEach((m) => log('  COULD NOT CHECK ' + m));
    const code = missing.length ? 1 : unchecked.length ? 2 : 0;
    log(`  warmed ${n} pages, ${users.size} Elementor stylesheets: ${code === 0 ? 'all answer 200' : `${missing.length} missing, ${unchecked.length} could not be checked`}`);
    return { code, pages: n, sheets: users.size, missing, unchecked };
  };
  let list;
  try {
    list = pages && pages.length ? pages.map((p) => new URL(p, SITE).href) : await sitemapPages(opts);
  } catch (e) {
    if (!e.cannot) throw e;
    unchecked.push(e.message);
    return done(0);
  }
  const short = (u) => u.replace(SITE, '');
  await each(list, async (url) => {
    const r = await get(bust(url), opts, 'follow');
    if (r.cannot) return unchecked.push(`${short(url)}: ${r.cannot}`);
    if (r.status !== 200) return missing.push(`${short(url)}: HTTP ${r.status}`);
    for (const s of elementorStylesheets(r.text, url)) users.set(s, [...(users.get(s) || []), url]);
  });
  await each([...users.keys()], async (sheet) => {
    let r = await get(sheet, opts, 'manual');
    if (!r.cannot && r.status !== 200) {
      await get(bust(users.get(sheet)[0]), opts, 'follow');
      r = await get(sheet, opts, 'manual');
    }
    const on = users.get(sheet);
    const where = `${short(sheet)} on ${on.slice(0, 3).map(short).join(', ')}${on.length > 3 ? ` and ${on.length - 3} more` : ''}`;
    if (r.cannot) unchecked.push(`${where}: ${r.cannot}`);
    else if (r.status !== 200) missing.push(`${where}: HTTP ${r.status}`);
  });
  return done(list.length);
}

/** elementor-clear-cache through the ph-wordpress MCP as ph-mcp. Not exported: clearElementorCache() is the way to clear. */
function callClear() {
  execFileSync('node', [path.join(here, '..', '..', 'backlog-tracker', 'scripts', 'ph-wp-mcp.js'), 'call', 'elementor-clear-cache', '{}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 });
}

/**
 * Clear Elementor's cache (its stylesheets and element cache), then warm(). Await it before reading any page or twin. Call it once, after the
 * last page write. Returns warm()'s result; a clear that failed is reported and still warmed (it may have reached the site), never as code 0.
 */
export async function clearElementorCache({ clear = callClear, ...opts } = {}) {
  const log = opts.log || console.log;
  let failed = '';
  try {
    await clear();
    log('  cleared the Elementor cache (elementor-clear-cache)');
  } catch (e) {
    failed = String(e.stderr || e.message).split('\n')[0];
    log('  could not clear the Elementor cache: ' + failed);
  }
  const r = await warm(opts);
  return failed ? { ...r, code: r.code || 2, unchecked: [...r.unchecked, 'the clear: ' + failed] } : r;
}

async function main(argv) {
  const cmd = argv[0];
  if (!['clear', 'warm'].includes(cmd)) {
    console.error('usage: elementor-cache.mjs clear | warm [--pages </path/,/path/>]');
    return 2;
  }
  const at = argv.indexOf('--pages');
  const pages = at === -1 ? undefined : String(argv[at + 1] || '').split(',').filter(Boolean);
  if (pages && (!pages.length || pages.some((p) => !p.startsWith('/')))) throw new Error('--pages needs site paths, e.g. /,/personalisation/');
  return (await (cmd === 'clear' ? clearElementorCache : warm)({ pages })).code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('elementor-cache: ' + e.message);
      process.exit(2);
    }
  );
}
