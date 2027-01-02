// Runs ph-website/tests/leak.php (nothing private in any agent endpoint) and ph-website/tests/run.php (the PH Agent Endpoint snippet's offline
// tests: allow-list, twins, JSON-LD, llms.txt, leak checks). Part of the
// console's test run so the train runs it; needs `php` on the runner.
const { spawnSync } = require("child_process");
const path = require("path");

const probe = spawnSync("php", ["-v"], { encoding: "utf8" });
if (probe.error || probe.status !== 0) {
  console.log("ph-website: php not installed here; skipping (CI runners have it)");
  process.exit(0);
}
const r = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "run.php")], { encoding: "utf8" });
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");
const l = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "leak.php")], { encoding: "utf8" });
process.stdout.write(l.stdout || "");
process.stderr.write(l.stderr || "");
const mt = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "ph-media.test.php")], { encoding: "utf8" });
process.stdout.write(mt.stdout || "");
process.stderr.write(mt.stderr || "");
const g4 = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "ga4.test.php")], { encoding: "utf8" });
process.stdout.write(g4.stdout || "");
process.stderr.write(g4.stderr || "");
const tp = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "telco-model.test.php")], { encoding: "utf8" });
process.stdout.write(tp.stdout || "");
process.stderr.write(tp.stderr || "");
const lc = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "legacy-copy.test.php")], { encoding: "utf8" });
process.stdout.write(lc.stdout || "");
process.stderr.write(lc.stderr || "");
const lc2 = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "legacy-copy-v2.test.php")], { encoding: "utf8" });
process.stdout.write(lc2.stdout || "");
process.stderr.write(lc2.stderr || "");
const lc3 = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "legacy-copy-v3.test.php")], { encoding: "utf8" });
process.stdout.write(lc3.stdout || "");
process.stderr.write(lc3.stderr || "");
const lc4 = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "legacy-copy-v4.test.php")], { encoding: "utf8" });
process.stdout.write(lc4.stdout || "");
process.stderr.write(lc4.stderr || "");
const ll = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "legacy-logos.test.php")], { encoding: "utf8" });
process.stdout.write(ll.stdout || "");
process.stderr.write(ll.stderr || "");
const tj = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "telco-model.test.mjs")], { encoding: "utf8" });
process.stdout.write(tj.stdout || "");
process.stderr.write(tj.stderr || "");
const pj = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "pharmacy-model.test.mjs")], { encoding: "utf8" });
process.stdout.write(pj.stdout || "");
process.stderr.write(pj.stderr || "");
const ct = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "calculators.test.php")], { encoding: "utf8" });
process.stdout.write(ct.stdout || "");
process.stderr.write(ct.stderr || "");
const hi = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "home-industries.test.php")], { encoding: "utf8" });
process.stdout.write(hi.stdout || "");
process.stderr.write(hi.stderr || "");
const cj = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "calc-webmcp.test.mjs")], { encoding: "utf8" });
process.stdout.write(cj.stdout || "");
process.stderr.write(cj.stderr || "");
const w = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "webmcp.test.js")], { encoding: "utf8" });
process.stdout.write(w.stdout || "");
process.stderr.write(w.stderr || "");
const cp = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "ph-consent.test.php")], { encoding: "utf8" });
process.stdout.write(cp.stdout || "");
process.stderr.write(cp.stderr || "");
const cc = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "ph-consent.test.mjs")], { encoding: "utf8" });
process.stdout.write(cc.stdout || "");
process.stderr.write(cc.stderr || "");
// 11 Dec 2026: PH AI Traffic (AI agent and crawler counts, daily, server side).
const at = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "ai-traffic.test.php")], { encoding: "utf8" });
process.stdout.write(at.stdout || "");
process.stderr.write(at.stderr || "");
// 12 Dec 2026: PH Security Headers (site-wide security response headers).
const sh = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "security-headers.test.php")], { encoding: "utf8" });
process.stdout.write(sh.stdout || "");
process.stderr.write(sh.stderr || "");
// 12 Dec 2026: PH Login Guard (Turnstile and a per-address throttle on /wp-login.php).
const lg = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "login-guard.test.php")], { encoding: "utf8" });
process.stdout.write(lg.stdout || "");
process.stderr.write(lg.stderr || "");
// A failure here fails the whole run (an added line, so parallel tickets editing the exit line below do not conflict).
if (lg.status !== 0) process.on("exit", () => { process.exitCode = 1; });
// 25 Dec 2026: PH Login Lock (password sign-in and XML-RPC closed; the Elementor sign-in and ph-mcp untouched).
const loginLock = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "login-lock.test.php")], { encoding: "utf8" });
process.stdout.write(loginLock.stdout || "");
process.stderr.write(loginLock.stderr || "");
if (loginLock.status !== 0) process.on("exit", () => { process.exitCode = 1; });
// 14 Dec 2026: PH Performance (lazy-loaded offscreen images, the home hero's phone crop).
const pf = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "performance.test.php")], { encoding: "utf8" });
process.stdout.write(pf.stdout || "");
process.stderr.write(pf.stderr || "");
if (pf.status !== 0) process.on("exit", () => { process.exitCode = 1; });
const tt = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "tour.test.php")], { encoding: "utf8" });
process.stdout.write(tt.stdout || "");
process.stderr.write(tt.stderr || "");
// The tour's browser suite takes 10+ minutes. A build session that did not
// touch ph-website/ leaves it to the train (BUILD_SESSION_FAST=1, set by
// `npm run test:fast`); the train and CI always run it.
const FAST = process.env.BUILD_SESSION_FAST === "1";
if (FAST) console.log("tour.test.mjs: NOT RUN here (train-only for a build session: BUILD_SESSION_FAST=1); the train runs it");
const tj2 = FAST ? { status: 0, stdout: "", stderr: "" } : spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "tour.test.mjs")], { encoding: "utf8" });
process.stdout.write(tj2.stdout || "");
process.stderr.write(tj2.stderr || "");
// Dec 2026: the simple business models, the seven industries published on 4 Dec 2026 (the release switch is removed), the preview page and the five newer walkthroughs.
const more = [["php", "simple-model.test.php"], ["node", "industry-release.test.mjs"], ["node", "review-page.test.mjs"]].concat(FAST ? [] : [["node", "tour-industries.test.mjs"]]).map(([bin, f]) => {
  const x = spawnSync(bin, [path.join(__dirname, "..", "..", "ph-website", "tests", f)], { encoding: "utf8" });
  process.stdout.write(x.stdout || "");
  process.stderr.write(x.stderr || "");
  return x.status === 0;
});
if (FAST) console.log("tour-industries.test.mjs: NOT RUN here (train-only for a build session: BUILD_SESSION_FAST=1); the train runs it");
// 2 Dec 2026: the standard walkthroughs' voiceover (telco first). Its static checks always run; its browser checks (tools/std-tour-voiceover/votest.js:
// off by default, one line at a time, cued lines in step, captions are script lines, toggle saved; the preview path) skip themselves when FAST.
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "tour-vo-std.test.mjs")], { encoding: "utf8", timeout: 30 * 60 * 1000 });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 12 Dec 2026: PH User Privacy (no usernames for anonymous visitors: the users REST routes, author archives, author names).
{ const x = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "user-privacy.test.php")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 15 Dec 2026 (owfhEJZ3iaLuz7HInaWQ): the Elementor edits that link four pages to /connected-retail-experiences/ (pure functions, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "connected-pages.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 23 Dec 2026 (SQDPBA4KUzVDGdRNwkmy): the QR Control wording that leads with check-in, on four Elementor pages and in connected.php and md.php (no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "qr-checkin-copy.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 15 Dec 2026 (Ln0LKfIbrUTiRubxMAtq): the in-store retail media statistics page: the weekly source check against a stub web (real
// data files nothing; a broken URL or changed quote in a test copy files one ticket in the dry run), the quarterly rule, the data build,
// no workflow file left to copy and the Elementor link lines (no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "stats-check.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 15 Dec 2026 (HUjKekXDdgYX69DEh6wy): the industry pages' signage H2s, FAQ mounts, connected band and Home's white label links
// (pure functions on fixture pages, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "industry-search-pages.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 15 Dec 2026 (4Rzzo9Dt0GaJAOBeqHdE): the Store Sites creative: new images, the three-step section and the icon set (pure functions
// and repo files, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "store-sites-creative.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 15 Dec 2026 (KmslnZNbO5nA4kXK3Ftp): the bigger joint opportunity on the three retail media pages: the Elementor edits, the Example
// uplift arithmetic against the calculator's own code, the copy rules and the twins (pure functions and repo files, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "joint-opportunity.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 17 Dec 2026 (FDoJ0cInWGm9VIZ94vPd): the one hero pattern on four feature pages: the Elementor edits that leave a subhead and one intro
// paragraph in each hero, move the rest word for word to a band after it and size the H1 (pure functions on fixture pages, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "hero-fix-pages.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 25 Dec 2026 (kfe9gLAXq4uMRp7YFzaq): the one hero pattern on the home page: the Elementor edit that joins the hero's two paragraphs into
// one intro paragraph, word for word, and sets the hero band's desktop top padding (pure functions on a fixture page, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "home-hero.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 23 Dec 2026 (jmvbW9v9PN8X4ans730C): the AI model wording on four pages: each page's sentence becomes the ticket's text naming OpenAI,
// Anthropic, Google Gemini and LTX as examples of the defaults, and nothing else on the page changes (pure functions on fixture pages, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "ai-model-wording.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 27 Dec 2026 (MnuJ1OTkT79uO25C6JV1): Search & AI, four retail media questions from page 2 to page 1: the short-answer band straight after
// the hero on two pages, the titles and H1, and the link sentences on the pages that rank first (pure functions on fixture pages, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "page-one-pages.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 2 Jan 2027 (aSN5E9OeoDPPLlsQ0NdY): no store display filled by a QR code: the picture swap on three pages and one article, and the rule
// for a served page (pure functions and repo files, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "qr-display-images.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 25 Dec 2026 (uFDGpcl8vUr1lWpDDqxW): the Pubs & Hospitality page's "Check-in" card: one heading changes, the card's text and link stay,
// and no copy of the page (Elementor data, questions, twin, llms lines) mentions click and collect (pure functions and repo files, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "hospitality-checkin-card.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 25 Dec 2026 (EIN0hm0vTCUVQcQbHPqP): the Pubs & Hospitality page's QR Control answer says what the screen does: the new answer keeps the
// 40 to 80 word pattern, industry-faq.php and MANIFEST.json hold it, the other industry pages keep theirs (pure functions and repo files, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "hospitality-qr-answer.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 25 Dec 2026 (PxgoOzIQBmniZYthvrew): no features page asks or answers a question about one industry: every question the repo holds for a
// features page against a word list per industry, and the rule itself (pure functions and repo files, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "features-industry-questions.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 29 Dec 2026 (q7L6Cy5Gm5tngSw6Ri1B): no feature or industry page names a competitor: the files and questions behind them, and the rule for
// a served page (pure functions and repo files, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "features-competitors.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 15 Dec 2026 (CzF19shxuN94GBbYNMQj): the rebuilt omnichannel personalisation page: its Elementor sections (one H1, heading order, copy
// rules, the walkthrough frame, the three animated diagrams, alt text, links) and the tool that applies them (repo files, no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "omnichannel-page.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 15 Dec 2026 (F2Rd7ntQMbU0D6hcW53e): the production check itself (tests/e2e-live.mjs): its leak rule (a public plugin asset link is
// not a leak), its calculator count (nine industries; the Run Your Own RMN line is allowed) and its handling of the edge (a Cloudflare
// 429 or challenge page is tried again, then COULD NOT CHECK and exit 2, never FAIL). A fixture server on 127.0.0.1, no network.
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "e2e-live.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 16 Dec 2026 (jBmGSHtgmj2i3j9IpTKR): FAQ entries: the ph_faq post type's rules (normalised question equal to the console's, the
// duplicate test on case and s/z spelling, the answer as HTML/text/markdown, read-only rights, no public URL or sitemap, comparison.php
// stepping aside for a moved page) and the Elementor side (the pilot's six entries, the Loop Item and section, the deploy check's rules).
{ for (const [bin, f] of [["php", "faq-entries.test.php"], ["node", "faq-entries.test.mjs"]]) {
    const x = spawnSync(bin, [path.join(__dirname, "..", "..", "ph-website", "tests", f)], { encoding: "utf8" });
    process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); } }
// 16 Dec 2026 (he4yefXIPcFldnVaUng7): FAQ migration: the plan (one owner page per question, zero exact duplicates, every near-duplicate a
// variant or resolved, the migration log), the four Elementor edits and the preview, the live check's rules; and every FAQ printer
// stepping aside for a moved page, the Key facts statement headings and the console's normalised question in faq-entries.php.
{ for (const [bin, f] of [["php", "faq-migration.test.php"], ["node", "faq-migration.test.mjs"]]) {
    const x = spawnSync(bin, [path.join(__dirname, "..", "..", "ph-website", "tests", f)], { encoding: "utf8" });
    process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); } }
// 12 Dec 2026: PH Quiet Versions (no WordPress/Elementor version in pages or feeds; readme.html and license.txt deleted).
{ const x = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "quiet-versions.test.php")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 12 Dec 2026: PH Admin 2FA (two-factor sign-in compulsory for administrators).
{ const x = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "admin-2fa.test.php")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 17 Dec 2026: faq-bank-push.mjs, the question bank pushed with the Deploy session's own ph-mcp login (fake ph-faq/v1).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "faq-bank-push.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 14 Dec 2026 (rNOqtnZaCZHwubKVORvu): the rendered hero layout check in Chromium (fixture heroes, and every industry-faq.php entry's hero
// filled by industry-answers.php, so a snippet that prints into a hero turns the train red; about 20 s). Runs in build sessions too.
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "hero-layout.test.mjs")], { encoding: "utf8", timeout: 10 * 60 * 1000 });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
const fp = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "operator.test.php")], { encoding: "utf8" });
process.stdout.write(fp.stdout || "");
process.stderr.write(fp.stderr || "");
const fj = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "operator.test.mjs")], { encoding: "utf8" });
process.stdout.write(fj.stdout || "");
process.stderr.write(fj.stderr || "");
const tb = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tools", "build-tour.mjs"), "--check"], { encoding: "utf8" });
process.stdout.write(tb.stdout || "");
process.stderr.write(tb.stderr || "");
// 24 Dec 2026 (7B2HSlnKNgL800sC7Wk2): the AWS free trial runbook and set-up pack against the committed Help Centre articles (faq/data): fails, naming
// the article and the part, when a heading, row or field name they read is gone, or an install screen has a field the pack does not cover (no network).
{ const x = spawnSync("php", [path.join(__dirname, "..", "..", "ph-website", "tests", "runbook.test.php")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// 25 Dec 2026 (VRtE4SUG5a6tJcRk39rL): clearing Elementor's cache always warms the site again (fake site, no network), and a markdown twin has
// its page's questions whichever address builds it, and is never cached without them.
{ for (const [bin, f] of [["node", "elementor-cache.test.mjs"], ["php", "twin-questions.test.php"]]) {
    const x = spawnSync(bin, [path.join(__dirname, "..", "..", "ph-website", "tests", f)], { encoding: "utf8" });
    process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); } }
// 1 Jan 2027 (N315mVdxxs0yjavyQsb4): the footer's copyright year is Elementor's current-year tag, and nothing else in the footer changes (no network).
{ const x = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "footer-year.test.mjs")], { encoding: "utf8" });
  process.stdout.write(x.stdout || ""); process.stderr.write(x.stderr || ""); more.push(x.status === 0); }
// The post-deploy check lists every check without touching the network (--dry-run) and must still parse.
const e = spawnSync("node", [path.join(__dirname, "..", "..", "ph-website", "tests", "e2e-live.mjs"), "--dry-run"], { encoding: "utf8" });
process.stdout.write((e.stdout || "").split("\n")[0] + "\n");
process.stderr.write(e.stderr || "");
const eOk = e.status === 0 && /e2e-live: \d+ checks/.test(e.stdout || "");
if (!eOk) console.error("FAIL: ph-website/tests/e2e-live.mjs --dry-run");
process.exit(r.status === 0 && l.status === 0 && mt.status === 0 && g4.status === 0 && tp.status === 0 && lc.status === 0 && lc2.status === 0 && lc3.status === 0 && lc4.status === 0 && ll.status === 0 && tj.status === 0 && pj.status === 0 && ct.status === 0 && hi.status === 0 && cj.status === 0 && w.status === 0 && cp.status === 0 && cc.status === 0 && at.status === 0 && sh.status === 0 && tt.status === 0 && tj2.status === 0 && fp.status === 0 && fj.status === 0 && tb.status === 0 && eOk && more.every(Boolean) ? 0 : 1);
