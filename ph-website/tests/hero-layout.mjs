// node ph-website/tests/hero-layout.mjs : the rendered hero layout check (14 Dec 2026, ticket rNOqtnZaCZHwubKVORvu).
//
// Loads every industry page, every feature page, /run-your-own-rmn/ and the home page in Chromium at 1280x800 and 390x844 and checks the hero against
// the one documented hero pattern (ph-website/README.md, "Visible content lives in Elementor; one hero pattern; a rendered layout
// check"): eyebrow (optional), H1, subhead directly under the H1, one intro paragraph, the buttons, at most one small pointer line. A page
// fails when
//   between   anything other than the subhead sits between the H1 and the intro paragraph;
//   pointers  the hero holds more than one pointer line ("... ? See ..." / "If you are a ..." / .ph-ind-pointer-line);
//   updated   the hero holds any "Last updated" text (it belongs at the end of the main content);
//   h1-lines  the H1 wraps to more than three lines (1280 wide only);
//   button    the primary button is not visible without scrolling (1280x800 only);
//   overlap   a hero text block (H1, subhead, intro, button, pointer line) overlaps another or overflows its column or the viewport;
//   intro / h1  the hero has no intro paragraph (15+ words before the primary button), no primary button, or no H1 at all;
//   stylesheet  one of the page's own stylesheets did not load (HTTP 404, 410 or 5xx), so the hero was measured without it (23 Dec 2026,
//               ticket oHzRO8IiTcmvP5qCjyyZ: /run-your-own-rmn/ failed h1-lines, button and overlap on 22 Dec 2026 only because its three
//               generated Elementor stylesheets, local-<page id>-frontend-*.css, did not load). The line names the file. A stylesheet
//               that answers 429 or 503, is challenged or does not arrive is "could not check" (exit 2), never a layout fail.
// It always runs on a RENDERED page, never on snippet output alone.
//
// The same checkHero() runs offline in the train on fixture heroes and on every industry-faq.php entry's hero filled by
// industry-answers.php (tests/hero-layout.test.mjs), so a snippet that injects into a hero turns the train red.
//
// CLI (the evidence for a ticket, and the Deploy session's live gate):
//   node ph-website/tests/hero-layout.mjs                      every page on https://personalisationhub.com, both viewports
//   --site <origin>                                           another origin (a staging copy, a local fixture server)
//   --pages retail-media,run-your-own-rmn                     only these labels (see --dry-run for the list)
//   --url "label=https://personalisationhub.com/?page_id=123&preview=true"   a page by URL (repeatable): a preview draft
//   --cookie-env PH_PREVIEW_COOKIE                            cookies for --url pages from that environment variable ("a=b; c=d"),
//                                                             scoped to the page's own host; never printed. Without it a draft
//                                                             answers a login page or a redirect, which is exit 2, never a pass.
//   --shots <dir>                                             a PNG per page and viewport (top of page), for the ticket's before/after
//   --band "<css selector>"                                   also a PNG of each matching band (repeatable), e.g. "#ph-ind-howto"
//   --json <file>                                             write the results as JSON (one row per page and viewport)
//   --baseline <file>                                         a --json file from before the change: fail (exit 1) only on a check that
//                                                             passed in the baseline and fails now, plus every page in --strict / --fixes
//   --strict retail-media,grocery                             the train's own pages: must pass outright, except a check that page already
//                                                             failed in the baseline (listed as PRE-EXISTING, never a fail: the deploy
//                                                             did not cause it, 17 Dec 2026)
//   --fixes store-sites                                       pages whose hero a ticket sets out to fix: must pass outright, no exceptions
//   --dry-run                                                 list the pages and checks, touch nothing
// Exit codes: 0 pass, 1 layout fail, 2 could not check (a page did not answer 200, redirected, showed a login page, one of its own
// stylesheets was rate limited or did not arrive, or Playwright / Chromium is not available). Exit 2 is never a pass: the session sets the ticket BLOCKED.
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

export const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "mobile", width: 390, height: 844 },
];
export const CHECKS = ["h1", "intro", "button", "between", "pointers", "updated", "h1-lines", "overlap", "stylesheet"];

/**
 * The pages: every industry page and every feature page (ai-hygiene.php's own lists, so a new page is checked by itself), /run-your-own-rmn/
 * and the home page (label "home", 25 Dec 2026, ticket kfe9gLAXq4uMRp7YFzaq: it was left out until its hero followed the pattern, so a
 * deploy that edited it had to give it with --url).
 */
export function heroPages() {
  const src = fs.readFileSync(path.join(here, "..", "snippets", "ph-industry-enhancements", "ai-hygiene.php"), "utf8");
  const body = (fn) => {
    const at = src.indexOf("function " + fn + "()");
    if (at < 0) throw new Error("hero-layout: " + fn + "() not found in ai-hygiene.php");
    return src.slice(at, src.indexOf("\n}\n", at));
  };
  const keys = (s) => [...s.matchAll(/'([a-z0-9\/-]+)'\s*=>/g)].map((m) => m[1]);
  const pages = [];
  for (const k of keys(body("ai_industry_names"))) if (k !== "industries") pages.push({ label: k, path: "/industries/" + k + "/" });
  for (const k of keys(body("ai_feature_pages"))) if (k !== "/") pages.push({ label: k, path: "/" + k + "/" });
  pages.push({ label: "run-your-own-rmn", path: "/run-your-own-rmn/" });
  pages.push({ label: "home", path: "/" });
  return pages;
}

/**
 * Runs IN THE PAGE (page.evaluate(checkHero, opts)): finds the hero and returns { failures: [{check, detail}], info }.
 * opts: { desktop: boolean } (the H1 line count and the above-the-fold button are 1280x800 checks).
 */
export function checkHero(opts) {
  const desktop = !!(opts && opts.desktop);
  const failures = [];
  const fail = (check, detail) => failures.push({ check, detail });
  const words = (t) => (t || "").trim().split(/\s+/).filter(Boolean).length;
  const short = (t) => { t = (t || "").replace(/\s+/g, " ").trim(); return t.length > 70 ? t.slice(0, 67) + "..." : t; };
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    if (el.checkVisibility) return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0";
  };
  const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && !a.contains(b);
  const doc = document.querySelector('[data-elementor-type="wp-page"]') || document.querySelector("main") || document.body;
  const h1 = [...doc.querySelectorAll("h1")].find(visible);
  if (!h1) { fail("h1", "no visible H1 in the page's own document"); return { failures, info: {} }; }
  let hero = h1;
  while (hero.parentElement && hero.parentElement !== doc) hero = hero.parentElement;
  const BUTTON = "a.elementor-button, .elementor-button, .e-button-base, button, a[role=button], .wp-block-button__link";
  const isButton = (el) => el.matches(BUTTON);
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && /\S/.test(n.nodeValue));
  // Blocks: every visible button, and the outermost visible element with its own text (not inside a button or a decorative layer).
  let blocks = [...hero.querySelectorAll("*")].filter((el) => {
    if (!visible(el)) return false;
    if (el.closest('[aria-hidden="true"], svg, canvas, script, style, noscript')) return false;
    if (isButton(el)) return !el.parentElement.closest(BUTTON);
    if (el.parentElement.closest(BUTTON)) return false;
    return ownText(el);
  });
  if (!blocks.includes(h1)) blocks.push(h1);
  blocks = blocks.filter((b) => !blocks.some((o) => o !== b && o.contains(b) && !(b === h1)));
  blocks.sort((a, b) => (before(a, b) ? -1 : 1));
  const text = (el) => el.innerText || el.textContent || "";
  const isPointer = (el) => el.matches(".ph-ind-pointer-line, #ph-ind-pointer-line, .ph-ind-for") || !!el.closest(".ph-ind-pointer-line, #ph-ind-pointer-line, .ph-ind-for")
    || /^If you are (a|an) /i.test(text(el).trim()) || /\? See /.test(text(el));
  const after = blocks.filter((b) => b !== h1 && before(h1, b));
  const button = after.find(isButton);
  if (!button) fail("button", "no primary button after the H1 in the hero");
  const pre = after.filter((b) => !isButton(b) && !/^H[1-6]$/.test(b.tagName) && !isPointer(b) && (!button || before(b, button)) && words(text(b)) >= 15);
  const intro = pre.length ? pre[pre.length - 1] : null;
  if (!intro) fail("intro", "no intro paragraph (15+ words) between the H1 and the primary button");
  const between = intro ? after.filter((b) => before(b, intro)) : [];
  let subhead = null;
  if (between.length === 1 && words(text(between[0])) < 15 && !isPointer(between[0]) && !isButton(between[0])) subhead = between[0];
  else if (between.length) fail("between", between.length + " block(s) between the H1 and the intro, where only a short subhead may sit: " + between.map((b) => '"' + short(text(b)) + '"').join(", "));
  const pointers = blocks.filter(isPointer);
  if (pointers.length > 1) fail("pointers", pointers.length + " pointer lines in the hero (at most one): " + pointers.map((b) => '"' + short(text(b)) + '"').join(", "));
  if (/last updated/i.test(text(hero))) fail("updated", '"Last updated" in the hero (it belongs at the end of the main content)');
  let lines = 0;
  {
    const range = document.createRange();
    range.selectNodeContents(h1);
    const tops = [];
    for (const r of range.getClientRects()) if (r.width > 1 && r.height > 1 && !tops.some((t) => Math.abs(t - r.top) < r.height / 2)) tops.push(r.top);
    lines = tops.length;
  }
  if (desktop && lines > 3) fail("h1-lines", "the H1 wraps to " + lines + " lines at " + innerWidth + "px (at most 3)");
  if (desktop && button) {
    const r = button.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight + 0.5) fail("button", "the primary button is not visible without scrolling at " + innerWidth + "x" + innerHeight + " (its bottom is at " + Math.round(r.bottom + scrollY) + "px)");
  }
  const core = [h1, subhead, intro, button].concat(pointers.slice(0, 1)).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
  const vw = document.documentElement.clientWidth;
  for (let i = 0; i < core.length; i++) {
    const a = core[i].getBoundingClientRect();
    if (a.left < -1 || a.right > vw + 1) fail("overlap", '"' + short(text(core[i])) + '" overflows the viewport (' + Math.round(a.left) + " to " + Math.round(a.right) + " of " + vw + "px)");
    if (core[i].scrollWidth > core[i].clientWidth + 2 && core[i].clientWidth > 0 && getComputedStyle(core[i]).overflowX !== "visible") fail("overlap", '"' + short(text(core[i])) + '" overflows its own box');
    const col = core[i].parentElement && core[i].parentElement.closest(".e-con, .elementor-column, .elementor-widget-wrap, .e-con-inner") || core[i].parentElement;
    if (col && col !== hero.parentElement) {
      const c = col.getBoundingClientRect();
      if (a.left < c.left - 1 || a.right > c.right + 1) fail("overlap", '"' + short(text(core[i])) + '" overflows its column');
    }
    for (let j = i + 1; j < core.length; j++) {
      const b = core[j].getBoundingClientRect();
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 2 && h > 2) fail("overlap", '"' + short(text(core[i])) + '" overlaps "' + short(text(core[j])) + '"');
    }
  }
  return {
    failures,
    info: { h1: short(text(h1)), subhead: subhead ? short(text(subhead)) : null, intro: intro ? short(text(intro)) : null, button: button ? short(text(button)) : null, pointers: pointers.length, h1Lines: lines, blocks: blocks.length },
  };
}

/** Is this response a page we may judge? Returns a reason string when it is not (exit 2), else "". */
export function unusable(status, requested, final, html) {
  if (status !== 200) return "answered HTTP " + status;
  const strip = (u) => { try { const x = new URL(u); return x.origin + x.pathname.replace(/\/+$/, "/") + x.search; } catch { return u; } };
  if (strip(final) !== strip(requested)) return "redirected to " + final;
  if (/wp-login\.php|id="loginform"|<body[^>]*\blogin\b/i.test(html || "")) return "showed a login page";
  return "";
}

/**
 * Judges one stylesheet request the page made (23 Dec 2026, ticket oHzRO8IiTcmvP5qCjyyZ). status is the HTTP status, or 0 when the
 * request failed without an answer; challenged is true when the answer carries Cloudflare's cf-mitigated header.
 * Returns null when there is nothing to say: it loaded, or it is another host's (a third-party widget's stylesheet is not the page's
 * layout, and a sandbox often cannot reach those hosts). Otherwise { kind: "fail", detail } for a stylesheet that is gone or broken
 * (the hero was measured without it: a named layout failure, exit 1), or { kind: "error", detail } when the answer says nothing about
 * the page (rate limited, challenged, unavailable for a moment, or no answer: could not check, exit 2).
 */
export function stylesheetProblem(pageUrl, sheetUrl, status, challenged = false) {
  let page, sheet;
  try { page = new URL(pageUrl); sheet = new URL(sheetUrl); } catch { return null; }
  if (sheet.host !== page.host) return null;
  const name = sheet.pathname;
  if (!status) return { kind: "error", detail: "stylesheet " + name + " did not arrive (the request failed)" };
  if (status < 400) return null;
  if (status === 429 || status === 503 || challenged) return { kind: "error", detail: "stylesheet " + name + " answered HTTP " + status + (challenged ? " (a challenge)" : status === 429 ? " (rate limited)" : "") };
  return { kind: "fail", detail: "\"" + name + "\" did not load (HTTP " + status + "): the hero was measured without it" };
}

/** Runs checkHero on one loaded page and viewport. */
export async function checkLoaded(page, viewport) {
  return page.evaluate(checkHero, { desktop: viewport.width >= 1000 });
}

function parseArgs(argv) {
  const a = { site: "https://personalisationhub.com", pages: null, urls: [], cookieEnv: null, shots: null, bands: [], json: null, baseline: null, strict: [], fixes: [], dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i], v = () => { if (i + 1 >= argv.length) throw new Error(k + " needs a value"); return argv[++i]; };
    if (k === "--site") a.site = v().replace(/\/+$/, "");
    else if (k === "--pages") a.pages = v().split(",").map((s) => s.trim()).filter(Boolean);
    else if (k === "--url") { const s = v(), at = s.indexOf("="); if (at < 1) throw new Error("--url wants label=url"); a.urls.push({ label: s.slice(0, at), url: s.slice(at + 1) }); }
    else if (k === "--cookie-env") a.cookieEnv = v();
    else if (k === "--shots") a.shots = v();
    else if (k === "--band") a.bands.push(v());
    else if (k === "--json") a.json = v();
    else if (k === "--baseline") a.baseline = v();
    else if (k === "--strict") a.strict = v().split(",").map((s) => s.trim()).filter(Boolean);
    else if (k === "--fixes") a.fixes = v().split(",").map((s) => s.trim()).filter(Boolean);
    else if (k === "--dry-run") a.dryRun = true;
    else throw new Error("unknown option " + k);
  }
  return a;
}

/**
 * Applies a baseline. A failure counts when that page, viewport and check passed in the baseline, when the page has no baseline row
 * (a new page), or when the page is in `fixes` (a ticket that sets out to fix its hero must make it pass outright).
 * A --strict page (the train's own pages) gets no other leeway, with one exception (17 Dec 2026): a check that same page and viewport
 * already failed in the baseline is PRE-EXISTING, not a regression. The deploy did not cause it, so it cannot fail the deploy; it is
 * listed so the deploy session files a ticket for it. Before this, four feature pages whose hero failed before the FAQ migration touched
 * them (only their FAQ section) made every Deploy to Main of the PH Website train refuse, with nothing on the board saying why.
 */
export function compareWithBaseline(rows, baseline, strict = [], fixes = []) {
  const was = new Map();
  for (const r of baseline || []) was.set(r.label + "|" + r.viewport, new Set((r.failures || []).map((f) => f.check)));
  const failing = [], preExisting = [];
  for (const r of rows) {
    if (r.error) continue;
    const before = was.get(r.label + "|" + r.viewport);
    for (const f of r.failures) {
      const row = { label: r.label, viewport: r.viewport, ...f };
      if (fixes.includes(r.label) || !before || !before.has(f.check)) failing.push(row);
      else if (strict.includes(r.label)) preExisting.push(row);
    }
  }
  return { failing, preExisting };
}

/** The failures that fail the check (see compareWithBaseline). */
export function regressions(rows, baseline, strict = [], fixes = []) {
  return compareWithBaseline(rows, baseline, strict, fixes).failing;
}

export async function main(argv) {
  let a;
  try { a = parseArgs(argv); } catch (e) { console.error("hero-layout: " + e.message); return 2; }
  let targets = a.urls.length ? a.urls.slice() : heroPages().map((p) => ({ label: p.label, url: a.site + p.path }));
  if (a.urls.length && a.pages) targets = targets.concat(heroPages().map((p) => ({ label: p.label, url: a.site + p.path })));
  if (a.pages) {
    const unknown = a.pages.filter((p) => !targets.some((t) => t.label === p));
    if (unknown.length) { console.error("hero-layout: unknown page label(s): " + unknown.join(", ")); return 2; }
    targets = targets.filter((t) => a.pages.includes(t.label) || a.urls.some((u) => u.label === t.label));
  }
  if (a.dryRun) {
    console.log("hero-layout: " + targets.length + " pages x " + VIEWPORTS.length + " viewports (" + VIEWPORTS.map((v) => v.width + "x" + v.height).join(", ") + "); checks: " + CHECKS.join(", "));
    for (const t of targets) console.log("  " + t.label + "  " + t.url);
    return 0;
  }
  let chromium;
  try { ({ chromium } = require("playwright")); } catch { console.error("hero-layout: COULD NOT CHECK: Playwright is not installed here (exit 2, never a pass)"); return 2; }
  const cookieStr = a.cookieEnv ? process.env[a.cookieEnv] || "" : "";
  if (a.cookieEnv && !cookieStr) { console.error("hero-layout: COULD NOT CHECK: " + a.cookieEnv + " is empty"); return 2; }
  let browser;
  const remote = targets.some((t) => !/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(t.url));
  const proxy = remote && (process.env.HTTPS_PROXY || process.env.https_proxy);
  try {
    browser = await chromium.launch(proxy ? { proxy: { server: proxy } } : {});
  } catch (e) {
    try { browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", ...(proxy ? { proxy: { server: proxy } } : {}) }); } catch {
      console.error("hero-layout: COULD NOT CHECK: Chromium did not start: " + String(e.message || e).split("\n")[0]);
      return 2;
    }
  }
  const rows = [];
  try {
    for (const t of targets) {
      for (const vp of VIEWPORTS) {
        const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: "reduce", ignoreHTTPSErrors: !!proxy });
        if (cookieStr && a.urls.some((u) => u.label === t.label)) {
          const host = new URL(t.url).hostname;
          await ctx.addCookies(cookieStr.split(/;\s*/).filter((c) => c.includes("=")).map((c) => ({ name: c.slice(0, c.indexOf("=")).trim(), value: c.slice(c.indexOf("=") + 1).trim(), domain: host, path: "/", secure: t.url.startsWith("https:") })));
        }
        const page = await ctx.newPage();
        const row = { label: t.label, url: t.url, viewport: vp.width + "x" + vp.height, failures: [], info: null, error: null };
        // Every stylesheet the page asks for, as it was answered (stylesheetProblem() judges them once the page has loaded).
        const sheets = [];
        const isSheet = (req) => req.resourceType() === "stylesheet" || /\.css$/i.test(req.url().split(/[?#]/)[0]);
        page.on("response", (res) => { if (isSheet(res.request())) sheets.push({ url: res.url(), status: res.status(), challenged: !!res.headers()["cf-mitigated"] }); });
        page.on("requestfailed", (req) => { if (isSheet(req)) sheets.push({ url: req.url(), status: 0, challenged: false }); });
        try {
          const res = await page.goto(t.url, { waitUntil: "load", timeout: 60000 });
          const why = unusable(res ? res.status() : 0, t.url, page.url(), await page.content());
          if (why) row.error = why;
          else {
            await page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
            await page.evaluate(() => (document.fonts ? document.fonts.ready : null)).catch(() => {});
            const r = await checkLoaded(page, vp);
            const seen = new Set(), problems = [];
            const answered = new Set(sheets.filter((s) => s.status).map((s) => s.url));
            for (const s of sheets) {
              if (!s.status && answered.has(s.url)) continue; // an answer that Chromium then dropped (a 404 page is not CSS): the status is the news
              const p = stylesheetProblem(page.url(), s.url, s.status, s.challenged);
              if (p && !seen.has(p.detail)) { seen.add(p.detail); problems.push(p); }
            }
            const blocked = problems.filter((p) => p.kind === "error");
            if (blocked.length) row.error = blocked.map((p) => p.detail).join("; ");
            row.failures = problems.filter((p) => p.kind === "fail").map((p) => ({ check: "stylesheet", detail: p.detail })).concat(r.failures);
            // How many of Elementor's generated stylesheets loaded: a link missing from cached HTML is not a failed request, so a
            // failing page prints this count to compare with a passing run.
            row.info = { ...r.info, generatedCss: sheets.filter((s) => s.status >= 200 && s.status < 400 && /\/uploads\/elementor\/css\//.test(s.url)).length };
            if (a.shots) {
              fs.mkdirSync(a.shots, { recursive: true });
              await page.screenshot({ path: path.join(a.shots, t.label + "-" + vp.name + "-top.png") });
              let n = 0;
              for (const sel of a.bands) for (const el of await page.$$(sel)) { n++; await el.screenshot({ path: path.join(a.shots, t.label + "-" + vp.name + "-band" + n + ".png") }).catch(() => {}); }
            }
          }
        } catch (e) {
          row.error = "did not load: " + String(e.message || e).split("\n")[0];
        }
        rows.push(row);
        await ctx.close();
        const mark = row.error ? "COULD NOT CHECK" : row.failures.length ? "FAIL" : "PASS";
        console.log(mark.padEnd(15) + " " + t.label + " " + row.viewport + (row.error ? ": " + row.error : row.failures.map((f) => "\n                  " + f.check + ": " + f.detail).join("") + (row.failures.length ? "\n                  (generated Elementor stylesheets loaded: " + row.info.generatedCss + ")" : "")));
      }
    }
  } finally {
    await browser.close();
  }
  if (a.json) fs.writeFileSync(a.json, JSON.stringify(rows, null, 2) + "\n");
  const errors = rows.filter((r) => r.error);
  let failing;
  if (a.baseline) {
    let base;
    try { base = JSON.parse(fs.readFileSync(a.baseline, "utf8")); } catch (e) { console.error("hero-layout: COULD NOT CHECK: baseline " + a.baseline + " unreadable"); return 2; }
    const cmp = compareWithBaseline(rows, base, a.strict, a.fixes);
    failing = cmp.failing;
    console.log("hero-layout: compared with " + a.baseline + ": " + failing.length + " regression(s)" + (a.strict.length ? " (strict: " + a.strict.join(", ") + ")" : "") + (a.fixes.length ? " (fixes: " + a.fixes.join(", ") + ")" : ""));
    for (const f of failing) console.log("  REGRESSION " + f.label + " " + f.viewport + " " + f.check + ": " + f.detail);
    if (cmp.preExisting.length) {
      console.log("hero-layout: " + cmp.preExisting.length + " PRE-EXISTING failure(s) on --strict pages: they failed the same check before this deploy, so they do not fail it. File one Backlog ticket for them:");
      for (const f of cmp.preExisting) console.log("  PRE-EXISTING " + f.label + " " + f.viewport + " " + f.check + ": " + f.detail);
    }
  } else {
    failing = rows.filter((r) => !r.error && r.failures.length);
  }
  const passed = rows.filter((r) => !r.error && !r.failures.length).length;
  console.log("hero-layout: " + passed + " of " + rows.length + " page/viewport runs pass" + (errors.length ? "; " + errors.length + " could not be checked" : ""));
  if (errors.length) { console.error("hero-layout: COULD NOT CHECK " + errors.length + " run(s): exit 2 (BLOCKED, never a pass)"); return 2; }
  return failing.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error("hero-layout: COULD NOT CHECK: " + (e && e.stack || e)); process.exit(2); });
}
