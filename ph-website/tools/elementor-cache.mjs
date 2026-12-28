#!/usr/bin/env node
// Clear Elementor's cache and warm the site again, as one step (25 Dec 2026, ticket VRtE4SUG5a6tJcRk39rL). ph-website/README.md ->
// "How a deploy works" -> "Clear Elementor's cache once, and warm the site in the same step".
//
// elementor-clear-cache deletes every generated stylesheet (/wp-content/uploads/elementor/css/post-<id>.css and its neighbours). PHP writes
// a page's files again only when it renders that page, and the edge keeps answering plain requests with its stored HTML, so PHP never runs
// and visitors get pages whose stylesheets are gone. So a clear is always followed by: every page and every post in the sitemaps requested
// once with a cache-busting query (past the edge), then every Elementor stylesheet they link confirmed to answer 200 at the address a
// visitor uses. Posts have a template of their own (10142), so its stylesheet is on no page. Every other sitemap in the site's index (help
// articles, categories) is read too: in full up to 10 addresses, else 10 spread evenly over it, because its addresses share one template.
// The output says which were covered in full and which were sampled. This file is the only one in ph-website/ that calls
// elementor-clear-cache: no tool can clear without warming.
//
//   node ph-website/tools/elementor-cache.mjs clear               DEPLOY ONLY: clear once, after the last page write, then warm and check
//   node ph-website/tools/elementor-cache.mjs warm                warm and check only (signed-out GETs; changes no content)
//   --pages </path/,/path/>   these addresses only, instead of the sitemaps'
//
// Exit 0: every address rendered and every stylesheet answers 200. 1: a page or a stylesheet is missing. 2: something could not be checked
// (the edge rate limited or challenged us, a request timed out, the network failed, or the clear itself failed);
// run `warm` again in a few minutes. 1 beats 2: worstCode().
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
/** One request, answer read to its end. A slower one is "could not check". */
const TIMEOUT_MS = 30000;
/** Sitemaps whose every address is warmed, by name (<name>-sitemap1.xml). */
const FULL = ['page', 'post'];
/** The most addresses taken from any other sitemap. */
const SAMPLE = 10;

/**
 * One exit code from several: a failure (1) beats could not check (2) beats a pass (0). Every tool that clears the cache combines its own
 * result with the clear's through this, so a rate limit never hides a failed write. Anything that is not 0 or 2 counts as a failure.
 */
export const worstCode = (...codes) => (codes.some((c) => c !== 0 && c !== 2) ? 1 : codes.includes(2) ? 2 : 0);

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
 * One GET with bounded backoff. { status, text }, or { cannot: <why> } when the edge kept answering 429, 503 or a challenge page, the
 * request timed out or the network failed: that says nothing about the page. `opts.wait` is the run's shared waiting budget; time lost to a
 * timeout comes out of it too. Redirects are followed for a page; a
 * stylesheet's is reported as it is (a deleted one answers 302, then 404).
 */
async function get(url, opts, redirect) {
  for (let i = 1; ; i++) {
    let why;
    let timer;
    const stop = new AbortController();
    try {
      const late = new Promise((_, no) => {
        timer = setTimeout(() => {
          no(new Error(`no answer in ${opts.timeout / 1000} seconds`));
          stop.abort();
          opts.wait.left -= opts.timeout;
        }, opts.timeout);
      });
      const answer = (async () => {
        const res = await opts.fetch(url, { redirect, signal: stop.signal, headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache', Pragma: 'no-cache' } });
        return { status: res.status, text: await res.text() };
      })();
      const r = await Promise.race([answer, late]);
      const text = r.text;
      const challenge = !(r.status === 200 && /\/css\//.test(url)) && /<title>\s*Just a moment|cf_chl_opt|Attention Required! \| Cloudflare/i.test(text);
      if (r.status !== 429 && r.status !== 503 && !challenge) return { status: r.status, text };
      why = challenge ? 'a Cloudflare challenge page' : `HTTP ${r.status}`;
    } catch (e) {
      why = String((e.cause && e.cause.message) || e.message).split('\n')[0];
    } finally {
      clearTimeout(timer);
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

const cannot = (msg) => Object.assign(new Error(msg), { cannot: true });

/** `n` of the list, spread evenly, the first and the last included: the same list always gives the same sample. */
export const sampleOf = (list, n = SAMPLE) => (list.length <= n ? [...list] : Array.from({ length: n }, (_, i) => list[Math.round((i * (list.length - 1)) / (n - 1))]));

/**
 * The addresses to warm, from every sitemap the site's index lists, whatever its name: { urls, coverage, problems }. Page and post sitemaps
 * in full; any other (help articles, categories, a new post type) in full up to SAMPLE addresses, else sampleOf() it. An address listed in
 * two sitemaps (the home page is) counts once, in the first. A sitemap that cannot be read is a problem and the others are still used;
 * without the index nothing can be listed, so that throws (cannot).
 */
async function sitemapAddresses(opts) {
  const read = async (u) => {
    const r = await get(bust(u), opts, 'follow');
    if (r.cannot || r.status !== 200) throw cannot(`${u}: ${r.cannot || 'HTTP ' + r.status}`);
    return locs(r.text);
  };
  const type = (u) => (/\/([^/]+?)(?:-sitemap\d*)?\.xml$/.exec(new URL(u).pathname) || [])[1] || new URL(u).pathname;
  const rank = (u) => (FULL.indexOf(type(u)) + 1 || FULL.length + 1);
  const maps = (await read(SITE + '/sitemaps.xml')).filter((u) => u.startsWith(SITE + '/')).sort((a, b) => rank(a) - rank(b));
  const urls = new Set();
  const problems = [];
  const by = new Map(); // sitemap type => { of, taken }
  for (const m of maps) {
    let list;
    try {
      list = [...new Set(await read(m))].filter((u) => u.startsWith(SITE + '/') && !urls.has(u));
    } catch (e) {
      if (!e.cannot) throw e;
      problems.push(e.message);
      continue;
    }
    const take = FULL.includes(type(m)) ? list : sampleOf(list);
    take.forEach((u) => urls.add(u));
    const c = by.get(type(m)) || { of: 0, taken: 0 };
    by.set(type(m), { of: c.of + list.length, taken: c.taken + take.length });
  }
  for (const t of FULL) {
    if (!(by.get(t) || {}).of && !problems.some((p) => p.includes(`/${t}-sitemap`))) problems.push(`the ${t} sitemap lists no addresses`);
  }
  const full = [...by].filter(([, c]) => c.taken === c.of).map(([t, c]) => `${t} ${c.of}`);
  const some = [...by].filter(([, c]) => c.taken < c.of).map(([t, c]) => `${t} ${c.taken} of ${c.of}`);
  return { urls: [...urls], problems, coverage: [full.length && `in full: ${full.join(', ')}`, some.length && `sampled: ${some.join(', ')}`].filter(Boolean).join('; ') };
}

/**
 * Render every address of sitemapAddresses() (or `pages`) once past the edge, then confirm the Elementor stylesheets they link. One whose
 * stylesheet is missing is rendered once more before it is reported. Returns { code, pages, sheets, coverage, missing, unchecked }: code 1
 * when anything is missing, 2 when nothing is but something could not be checked, 0 when all is well. Prints what it found.
 */
export async function warm({ pages, fetch: f = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, timeout = TIMEOUT_MS } = {}) {
  const opts = { fetch: f, sleep, timeout, wait: { left: MAX_WAIT_MS } };
  const missing = [];
  const unchecked = [];
  const users = new Map(); // stylesheet => the pages that link it
  let coverage = 'the addresses given';
  const done = (n) => {
    missing.forEach((m) => log('  FAIL ' + m));
    unchecked.forEach((m) => log('  COULD NOT CHECK ' + m));
    const code = worstCode(missing.length ? 1 : 0, unchecked.length ? 2 : 0);
    log(`  warmed ${n} address${n === 1 ? '' : 'es'} (${coverage || 'none listed'}), ${users.size} Elementor stylesheets: ${code === 0 ? 'all answer 200' : `${missing.length} missing, ${unchecked.length} could not be checked`}`);
    return { code, pages: n, sheets: users.size, coverage, missing, unchecked };
  };
  let list;
  try {
    if (pages && pages.length) list = pages.map((p) => new URL(p, SITE).href);
    else {
      const all = await sitemapAddresses(opts);
      ({ urls: list, coverage } = all);
      unchecked.push(...all.problems);
    }
  } catch (e) {
    if (!e.cannot) throw e;
    coverage = '';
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
  return failed ? { ...r, code: worstCode(r.code, 2), unchecked: [...r.unchecked, 'the clear: ' + failed] } : r;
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
