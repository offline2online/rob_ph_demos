// node ph-website/tests/answer-layouts.mjs : no plain-text question in the top half of a page (28 Dec 2026, ticket 4D9SNyNGOEJFy1ouasHn).
// ph-website/README.md -> "Questions in the top half of a page".
//
// Loads every public page (the site's own page sitemap) in Chromium at 1440x900, finds each visible heading that ends in "?" and measures
// where it starts as a share of the page's height. In the top half (below 50%) it must sit in
//   - one of the three question layouts (.ph-ans: split, answer tiles, step tiles; snippets/ph-industry-enhancements/answer-layouts.php), or
//   - an existing designed section: .ph-ind-sec (the industry pages) or .phf-sec (the calculator, tour and form bands of Run Your Own RMN)
//     that holds something besides text: a picture, an icon, a diagram, a form or a frame. A ph-ind-sec with only headings and
//     paragraphs is the plain text this check exists for, so it fails.
// The FAQ (.ph-faq*, .ph-ind-faq, a <summary>) and "What should I know about Personalisation Hub?" (.ph-ai-facts) are never judged.
// The few older designed sections whose heading happens to end in "?" are excused by name (LISTED below).
// Blog posts and help articles are articles, not page sections: they are not in the page sitemap and are not checked.
//
//   node ph-website/tests/answer-layouts.mjs                                    every public page
//   --pages /digital-signage/,/industries/grocery/                              these pages only
//   --url "digital-signage=https://personalisationhub.com/?page_id=1&preview=true"  another address (repeatable), e.g. a preview draft
//   --cookie-env PH_PREVIEW_COOKIE                                              a signed-in session's cookies for --url pages; never printed
//   --site <origin>   --json <file>
// Exit codes: 0 pass, 1 a question fails, 2 could not check (a page did not answer 200, redirected, showed a login page, its stylesheets
// were rate limited, no sitemap, no Chromium). 1 beats 2, and exit 2 is never a pass.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stylesheetProblem, unusable } from './hero-layout.mjs';

const require = createRequire(import.meta.url);
/**
 * Headings that are not an answer-first question and sit in an older section that was designed on its page (looked at one by one on
 * 28 Dec 2026): each is excused by its page and its exact words, and printed as "listed". Add one only after looking at it; a question
 * the Answer Engine owns is never listed here, it goes in a layout.
 */
export const LISTED = [
  ['/', 'Why Personalisation Hub?'], // three columns under a centred heading
  ['/amazon-signage/', 'Why Personalisation Hub for Amazon Signage?'], // picture and copy
  ['/amazon-signage/', 'Why select Amazon Signage Stick?'], // three columns with icons
  ['/ai-agents/', 'Looking for the best deal?'], // picture and copy
  ['/retail-queue-management/', 'How Does Queueing Work?'], // the step carousel
  ['/support-centre/', 'How can we help?'], // the help search box
];
const AT_ONCE = 4;
const TRIES = 3;

/** Runs IN THE PAGE: every question heading, [{ q, at (0 to 1), ok, where }]; `ok` is null below the half and for the FAQ. */
export function findQuestions() {
  const height = document.documentElement.scrollHeight;
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (!el.checkVisibility || el.checkVisibility({ visibilityProperty: true })); };
  const VISUAL = 'img, svg, picture, video, canvas, iframe, input, select, textarea';
  const out = [];
  for (const h of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const q = h.textContent.replace(/\s+/g, ' ').trim();
    if (!/\?$/.test(q) || !visible(h)) continue;
    const at = (h.getBoundingClientRect().top + scrollY) / height;
    const row = { q, at, ok: null, where: '' };
    out.push(row);
    if (h.closest('.ph-faq, .ph-faq-loop, .ph-faq-list, .ph-faq-section, .ph-faq-appended, .ph-ind-faq, .ph-ai-facts, summary')) { row.where = 'FAQ or facts'; continue; }
    if (at >= 0.5) { row.where = 'lower half'; continue; }
    const layout = h.closest('.ph-ans');
    const section = h.closest('.ph-ind-sec, .phf-sec');
    if (layout) {
      const kind = ['split', 'tiles', 'steps'].find((k) => layout.classList.contains('ph-ans-' + k));
      row.ok = !!kind;
      row.where = kind ? kind + ' layout' : '.ph-ans without a layout class';
    } else if (section) {
      row.ok = [...section.querySelectorAll(VISUAL)].some(visible);
      row.where = row.ok ? 'designed section' : 'text-only section' + (section.id ? ' #' + section.id : '');
    } else {
      const named = h.closest('[id]:not(h1, h2, h3, h4, h5, h6)');
      row.ok = false;
      row.where = 'plain text' + (named ? ' in #' + named.id : '');
    }
  }
  return out;
}

/** The page's rows with the LISTED headings excused. `pathname` is '' for a --url page (a draft has another address): its words decide. */
export const excuse = (rows, pathname) => rows.map((r) => (r.ok === false && LISTED.some(([p, q]) => q === r.q && (!pathname || p === pathname)) ? { ...r, ok: true, where: 'listed: ' + r.where } : r));
export const failing = (rows) => rows.filter((r) => r.ok === false);
/** 1 (a question fails) beats 2 (a page could not be checked) beats 0. */
export const exitCode = (results) => (results.some((r) => failing(r.questions).length) ? 1 : results.some((r) => r.error) ? 2 : 0);

function parseArgs(argv) {
  const a = { site: 'https://personalisationhub.com', pages: null, urls: [], cookieEnv: '', json: '' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = () => { if (i + 1 >= argv.length) throw new Error(k + ' needs a value'); return argv[++i]; };
    if (k === '--site') a.site = v().replace(/\/+$/, '');
    else if (k === '--pages') a.pages = v().split(',').map((s) => s.trim()).filter(Boolean).map((s) => ('/' + s + '/').replace(/\/+/g, '/'));
    else if (k === '--url') { const s = v(), at = s.indexOf('='); if (at < 1) throw new Error('--url wants label=url'); a.urls.push({ label: s.slice(0, at), url: s.slice(at + 1), own: true }); }
    else if (k === '--cookie-env') a.cookieEnv = v();
    else if (k === '--json') a.json = v();
    else throw new Error('unknown option ' + k);
  }
  return a;
}

/** The public pages: the sitemap index's page sitemaps. */
async function sitePages(ctx, site) {
  const read = async (url) => { const r = await ctx.request.get(url); if (r.status() !== 200) throw new Error(url + ' answered HTTP ' + r.status()); return [...(await r.text()).matchAll(/<loc>\s*([^<\s]+)/g)].map((m) => m[1]); };
  const maps = (await read(site + '/sitemaps.xml')).filter((u) => /\/page-sitemap\d*\.xml/.test(u));
  const pages = [...new Set((await Promise.all(maps.map(read))).flat())];
  if (!pages.length) throw new Error('no page in ' + site + '/sitemaps.xml');
  return pages.map((u) => ({ label: new URL(u).pathname, url: u }));
}

async function checkPage(ctx, t) {
  const page = await ctx.newPage();
  const sheets = [];
  const isSheet = (req) => req.resourceType() === 'stylesheet';
  page.on('response', (r) => isSheet(r.request()) && sheets.push([r.url(), r.status(), !!r.headers()['cf-mitigated']]));
  page.on('requestfailed', (r) => isSheet(r) && sheets.push([r.url(), 0, false]));
  try {
    const res = await page.goto(t.url, { waitUntil: 'load', timeout: 60000 });
    const why = unusable(res ? res.status() : 0, t.url, page.url(), await page.content());
    if (why) return { ...t, questions: [], error: why };
    // Lazy pictures change the page's height: scroll through once before measuring.
    await page.evaluate(async () => {
      for (let y = 0; y < document.documentElement.scrollHeight; y += 1000) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); }
      scrollTo(0, 0);
      await Promise.race([Promise.all([document.fonts.ready, ...[...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; }))]), new Promise((r) => setTimeout(r, 5000))]);
    });
    const answered = new Set(sheets.filter((s) => s[1]).map((s) => s[0]));
    const bad = sheets.filter((s) => s[1] || !answered.has(s[0])).map((s) => stylesheetProblem(page.url(), ...s)).filter(Boolean);
    if (bad.length) return { ...t, questions: [], error: bad[0].detail };
    return { ...t, questions: excuse(await page.evaluate(findQuestions), t.own ? '' : new URL(t.url).pathname), error: '' };
  } catch (e) {
    return { ...t, questions: [], error: 'did not load: ' + String(e.message || e).split('\n')[0] };
  } finally {
    await page.close();
  }
}

export async function main(argv) {
  const cannot = (m) => { console.error('answer-layouts: COULD NOT CHECK: ' + m); return 2; };
  let a, chromium;
  try { a = parseArgs(argv); } catch (e) { return cannot(e.message); }
  const cookies = a.cookieEnv ? process.env[a.cookieEnv] || '' : '';
  if (a.cookieEnv && !cookies) return cannot(a.cookieEnv + ' is empty');
  try { ({ chromium } = require('playwright')); } catch { return cannot('Playwright is not installed here'); }
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(a.urls.length && !a.pages ? a.urls[0].url : a.site + '/');
  const proxy = !local && (process.env.HTTPS_PROXY || process.env.https_proxy);
  let browser;
  try { browser = await chromium.launch(proxy ? { proxy: { server: proxy } } : {}); } catch (e) { return cannot('Chromium did not start: ' + String(e.message || e).split('\n')[0]); }
  const results = [];
  try {
    const open = () => browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', ignoreHTTPSErrors: !!proxy });
    const ctx = await open(), signedIn = await open();
    let targets = a.urls.slice();
    if (a.pages) targets.push(...a.pages.map((p) => ({ label: p, url: a.site + p })));
    if (!targets.length) { try { targets = await sitePages(ctx, a.site); } catch (e) { return cannot(e.message); } }
    if (cookies) {
      for (const host of new Set(a.urls.map((u) => new URL(u.url).hostname))) {
        await signedIn.addCookies(cookies.split(/;\s*/).filter((c) => c.includes('=')).map((c) => ({ name: c.slice(0, c.indexOf('=')).trim(), value: c.slice(c.indexOf('=') + 1).trim(), domain: host, path: '/' })));
      }
    }
    const queue = targets.map((t, i) => [t, i]);
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let job; (job = queue.shift());) {
        const [t, i] = job;
        let r;
        // The edge sometimes refuses a page to an automated reader: wait and ask again before saying it could not be checked.
        for (let n = 1; n <= TRIES; n++) {
          r = await checkPage(t.own ? signedIn : ctx, t);
          if (!r.error || !/HTTP (429|503|403|0)|did not (load|arrive)/.test(r.error)) break;
          if (n < TRIES) await new Promise((done) => setTimeout(done, 3000 * n));
        }
        results[i] = r;
      }
    }));
  } finally {
    await browser.close();
  }
  const pc = (x) => String(Math.round(x * 100)).padStart(3) + '%';
  for (const r of results) {
    const bad = failing(r.questions);
    console.log((r.error ? 'COULD NOT CHECK ' : bad.length ? 'FAIL            ' : 'PASS            ') + r.label + (r.error ? ': ' + r.error : ''));
    for (const q of r.questions.filter((x) => x.ok !== null)) console.log(`      ${q.ok ? 'ok  ' : 'FAIL'} ${pc(q.at)} "${q.q}" (${q.where})`);
  }
  if (a.json) fs.writeFileSync(a.json, JSON.stringify(results, null, 1) + '\n');
  const bad = results.filter((r) => failing(r.questions).length), errors = results.filter((r) => r.error);
  console.log(`answer-layouts: ${results.length} pages, ${bad.length} with a plain question in the top half${errors.length ? ', ' + errors.length + ' could not be checked' : ''}${bad.length ? ': ' + bad.map((r) => r.label).join(' ') : ''}`);
  return exitCode(results);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error('answer-layouts: COULD NOT CHECK: ' + ((e && e.stack) || e)); process.exit(2); });
}
