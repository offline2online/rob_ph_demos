// node ph-website/tests/hero-layout.test.mjs : the rendered hero layout check, offline in Chromium (14 Dec 2026, ticket rNOqtnZaCZHwubKVORvu).
// 1. Fixture heroes: the documented pattern passes (single column, with and without an eyebrow, two-column) at 1280x800 and 390x844;
//    each failure the ticket names fails on its own check: a stray paragraph between the H1 and its subhead, two pointer lines,
//    "Last updated" in the hero, an H1 of four lines at 1280, the primary button below the fold at 1280x800, overlapping hero text,
//    and the old under-H1 block (definition, "If you are a ..." pointers, date).
// 2. Injection guard: every industry-faq.php entry's hero, filled by the real industry-answers.php (tests/hero-layout-fill.php), with
//    every named container and with none, passes, so a snippet that prints into a hero turns the train red.
// 3. The CLI (hero-layout.mjs) against a local server: exit 0 on a clean page, 1 on a broken one, 2 on a 404, a redirect or a login
//    page (never a pass), --baseline counts only regressions, --strict pages must pass outright except a check they already failed (PRE-EXISTING), --fixes pages with no exception, --shots writes PNGs, --cookie-env sends
//    cookies to the page's own host, --dry-run lists the 19 pages. A page whose own stylesheet answers 404 exits 1 with a "stylesheet"
//    line naming the file; one whose stylesheet is rate limited exits 2; another host's stylesheet never counts (oHzRO8IiTcmvP5qCjyyZ).
// 4. Pointer line links: enhance.css followed by the kit's link style; the links keep the line's size, weight and case, underlined.
// Skips (exit 0) when Playwright or php is not available.
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import http from "http";
import assert from "assert";
import { spawnSync, spawn } from "child_process";
import { fileURLToPath } from "url";
import { checkHero, compareWithBaseline, heroPages, regressions, stylesheetProblem, unusable } from "./hero-layout.mjs";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { console.log("hero-layout: playwright not installed here; skipping"); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
let checks = 0;
const ok = (c, m) => { checks++; assert.ok(c, m); };

const CSS = `*{box-sizing:border-box}body{margin:0;font:16px/1.5 Arial,sans-serif;color:#1d2340}
.hero{max-width:1200px;margin:0 auto;padding:40px 24px 24px;display:flex;gap:48px}.col{flex:1;min-width:0}.col2{flex:1;min-width:0;padding-top:120px}
.eyebrow{font-size:13px;letter-spacing:.1em;text-transform:uppercase;margin:0 0 12px}
h1{font-size:56px;line-height:1.1;margin:0 0 12px}.sub{font-size:22px;margin:0 0 16px}.intro{margin:0 0 20px;max-width:640px}
.elementor-button{display:inline-block;padding:12px 22px;border-radius:24px;background:#e2468f;color:#fff;text-decoration:none;margin-right:8px}
#ph-ind-pointer-line,.ph-ind-pointer-line{font-size:14px;margin:12px 0 0}.band{max-width:1200px;margin:0 auto;padding:40px 24px}
.ph-ind-def p{margin:0 0 6px}
@media (max-width:767px){.hero{flex-direction:column;gap:0;padding:24px 16px}.col2{padding-top:0}h1{font-size:34px}.sub{font-size:18px}}`;
const INTRO = "Personalisation Hub is in-store personalisation and retail media software for retailers, self-hosted in your own AWS account. Earn new revenue from the screens you already own.";
const page = (hero, extra = "") => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}${extra}</style></head><body><header><h2>Site header</h2></header><div data-elementor-type="wp-page" data-elementor-id="7" class="elementor">${hero}<div class="e-con band"><h2>At a glance</h2><p>Key facts.</p></div></div></body></html>`;
const BTNS = '<div class="ctas"><a class="elementor-button" href="#">Try Free with AWS</a><a class="elementor-button" href="#">Arrange a Demo</a></div>';
const PTR = '<p id="ph-ind-pointer-line">Building a network across venues you don\'t own? See <a href="/run-your-own-rmn/">Run Your Own RMN</a>.</p>';
const hero1 = (inner) => `<div class="e-con hero"><div class="e-con col">${inner}</div></div>`;
const CLEAN = hero1(`<p class="eyebrow">Retail media</p><h1>Launch your own in-store retail media network.</h1><p class="sub">Without the upfront cost</p><p class="intro">${INTRO}</p>${BTNS}${PTR}`);
const FIX = {
  clean: CLEAN,
  "clean-no-eyebrow": hero1(`<h1>Launch your own network.</h1><p class="sub">Without the upfront cost</p><p class="intro">${INTRO}</p>${BTNS}`),
  "two-column": `<div class="e-con hero"><div class="e-con col"><p class="eyebrow">Retail media</p><h1>Launch your own in-store retail media network.</h1><p class="sub">Without the upfront cost</p></div><div class="e-con col2"><p class="intro">${INTRO}</p>${BTNS}<p class="small">30 days free, then billed through your AWS account.</p></div></div>`,
  stray: hero1(`<h1>Launch your own in-store retail media network.</h1><p>A stray line someone added.</p><p class="sub">Without the upfront cost</p><p class="intro">${INTRO}</p>${BTNS}`),
  "two-pointers": hero1(`<h1>Launch your own network.</h1><p class="sub">Without the upfront cost</p><p class="intro">${INTRO}</p>${BTNS}${PTR}<p class="ph-ind-pointer-line">Comparing platforms? See <a href="/white-label-retail-media-platform/">the White Label page</a>.</p>`),
  "last-updated": hero1(`<h1>Launch your own network.</h1><p class="sub">Without the upfront cost</p><p class="intro">${INTRO}</p>${BTNS}<p class="small">Last updated 14 December 2026</p>`),
  "h1-four-lines": hero1(`<h1 style="max-width:420px">Launch your very own in-store retail media network today</h1><p class="sub">Without the upfront cost</p><p class="intro">${INTRO}</p>${BTNS}`),
  "below-fold": hero1(`<h1>Launch your own network.</h1><p class="sub">Without the upfront cost</p><p class="intro" style="margin-bottom:640px">${INTRO}</p>${BTNS}`),
  overlap: hero1(`<h1>Launch your own network.</h1><p class="sub" style="margin-top:-50px">Without the upfront cost</p><p class="intro">${INTRO}</p>${BTNS}`),
  "under-h1-block": hero1(`<h1>Launch your own in-store retail media network.</h1><div class="ph-ind-def" data-phind="definition"><p class="ph-ind-def-s">Personalisation Hub is in-store personalisation and retail media software for retailers launching their own in-store retail media network, self-hosted in your own AWS account.</p><p class="ph-ind-for">If you are an operator building a network across venues you don't own, see <a href="/run-your-own-rmn/">How To Start A Retail Media Network</a>.</p><p class="ph-ind-for">If you are comparing retail media platforms, see the <a href="/white-label-retail-media-platform/">White Label Retail Media Platform</a>.</p><p class="ph-ind-updated" data-phind="updated">Last updated 14 December 2026</p></div><p class="sub">Without the upfront cost</p><p class="intro">${INTRO}</p>${BTNS}`),
  "no-h1": hero1(`<p class="sub">No heading here</p><p class="intro">${INTRO}</p>${BTNS}`),
};
const EXPECT = { stray: ["between"], "two-pointers": ["pointers"], "last-updated": ["updated"], "h1-four-lines": ["h1-lines"], "below-fold": ["button"], overlap: ["overlap"], "under-h1-block": ["between", "pointers", "updated"], "no-h1": ["h1"] };
const VPS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];

const browser = await chromium.launch();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hero-layout-"));
try {
  const run = async (html, vp) => {
    const p = await browser.newPage({ viewport: vp });
    await p.setContent(html, { waitUntil: "load" });
    const r = await p.evaluate(checkHero, { desktop: vp.width >= 1000 });
    await p.close();
    return r;
  };
  // 1. Fixtures
  for (const [name, hero] of Object.entries(FIX)) {
    for (const vp of VPS) {
      const r = await run(page(hero), vp);
      const got = [...new Set(r.failures.map((f) => f.check))].sort();
      const want = EXPECT[name] ? EXPECT[name].filter((c) => vp.width >= 1000 || !["h1-lines", "button"].includes(c)).sort() : [];
      ok(JSON.stringify(got) === JSON.stringify(want), `fixture ${name} at ${vp.width}x${vp.height}: expected [${want}] got [${got}] ${JSON.stringify(r.failures)}`);
    }
  }
  const info = (await run(page(CLEAN), VPS[0])).info;
  ok(info.subhead === "Without the upfront cost" && /^Personalisation Hub is/.test(info.intro) && info.button === "Try Free with AWS" && info.pointers === 1 && info.h1Lines <= 3, "the clean hero is read as H1, subhead, intro, button, one pointer line: " + JSON.stringify(info));
  ok((await run(page(FIX.stray), VPS[0])).failures[0].detail.includes("A stray line someone added."), "the failure names the stray block");

  // 2. Injection guard: every entry's hero through the real industry-answers.php
  const php = spawnSync("php", ["-v"], { encoding: "utf8" });
  if (php.error || php.status !== 0) console.log("hero-layout: php not installed here; the injection guard is skipped (CI runners have it)");
  else {
    const fill = (snippet) => {
      const x = spawnSync("php", [path.join(here, "hero-layout-fill.php")].concat(snippet ? [snippet] : []), { encoding: "utf8" });
      assert.strictEqual(x.status, 0, "hero-layout-fill.php failed: " + x.stderr);
      return JSON.parse(x.stdout);
    };
    const filled = fill(null);
    ok(Object.keys(filled).length >= 5, "every industry-faq.php entry is rendered");
    for (const [key, v] of Object.entries(filled)) {
      for (const variant of ["mounted", "bare"]) {
        for (const vp of VPS) {
          const r = await run(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style></head><body>${v[variant]}</body></html>`, vp);
          ok(r.failures.length === 0, `${key} (${variant}) at ${vp.width}x${vp.height}: the filled hero passes: ${JSON.stringify(r.failures)}`);
        }
      }
      ok(!/data-phind="(definition|updated)"/.test(v.mounted + v.bare), `${key}: no definition block or date printed anywhere by the fill`);
    }
    // A snippet that prints after the H1 again is caught: the same fill with an injecting copy of industry-answers.php fails.
    const src = fs.readFileSync(path.join(here, "..", "snippets", "ph-industry-enhancements", "industry-answers.php"), "utf8");
    const bad = src.replace("function ind_answers_fill( $content, $key, $iso = '', $date = '', ?array $all = null ) {\n\t$content = (string) $content;",
      "function ind_answers_fill( $content, $key, $iso = '', $date = '', ?array $all = null ) {\n\t$content = (string) $content;\n\t$at = stripos( $content, '</h1>' ); if ( false !== $at ) { $content = substr( $content, 0, $at + 5 ) . '<div class=\"ph-ind-def\"><p>Injected definition sentence that a snippet printed straight under the H1 of the page.</p><p>Last updated 14 December 2026</p></div>' . substr( $content, $at + 5 ); }");
    ok(bad !== src, "the injecting copy differs from the real snippet");
    const snipDir = path.join(here, "..", "snippets", "ph-industry-enhancements");
    const badPath = path.join(tmp, "industry-answers-injecting.php");
    fs.writeFileSync(badPath, bad.split("__DIR__").join(JSON.stringify(snipDir).replace(/"/g, "'")));
    const red = fill(badPath);
    for (const [key, v] of Object.entries(red)) {
      const r = await run(`<!doctype html><html><head><style>${CSS}</style></head><body>${v.bare}</body></html>`, VPS[0]);
      ok(r.failures.some((f) => f.check === "between") && r.failures.some((f) => f.check === "updated"), `${key}: a snippet that injects under the H1 turns the check red`);
    }
  }

  // 3. The CLI against a local server
  const routes = { "/clean/": [200, page(CLEAN)], "/stray/": [200, page(FIX.stray)], "/login/": [200, "<html><body class=\"login\"><form id=\"loginform\"></form></body></html>"] };
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url, cookie: req.headers.cookie || "" });
    const u = req.url.split("?")[0];
    if (u === "/css/ok.css") { res.writeHead(200, { "Content-Type": "text/css" }); return res.end(".unused{color:red}"); }
    if (u === "/css/busy.css") { res.writeHead(429, { "Content-Type": "text/plain" }); return res.end("slow down"); }
    if (u === "/moved/") { res.writeHead(302, { Location: "/clean/" }); return res.end(); }
    const r = routes[u];
    res.writeHead(r ? r[0] : 404, { "Content-Type": "text/html" });
    res.end(r ? r[1] : "not found");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  // Stylesheets (23 Dec 2026, oHzRO8IiTcmvP5qCjyyZ): the same clean hero with a stylesheet link that loads, one that is gone (404), one
  // that is rate limited (429), and one on another host that is gone (a third-party widget: never the page's layout).
  const withCss = (href) => page(CLEAN).replace("</head>", '<link rel="stylesheet" href="' + href + '"></head>');
  routes["/css-ok/"] = [200, withCss("/css/ok.css")];
  routes["/css-gone/"] = [200, withCss("/wp-content/uploads/elementor/css/local-10785-frontend-desktop.css?ver=1")];
  routes["/css-busy/"] = [200, withCss("/css/busy.css")];
  routes["/css-other-host/"] = [200, withCss("http://localhost:" + server.address().port + "/css/gone-elsewhere.css")];
  const cli = (args, env = {}) => new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(here, "hero-layout.mjs"), ...args], { env: { ...process.env, ...env } });
    let out = "";
    c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
    c.on("close", (code) => resolve({ code, out }));
  });
  try {
    let r = await cli(["--url", "clean=" + base + "/clean/"]);
    ok(r.code === 0 && /2 of 2 page\/viewport runs pass/.test(r.out), "CLI: a clean page exits 0: " + r.out);
    const shots = path.join(tmp, "shots"), json = path.join(tmp, "after.json");
    r = await cli(["--url", "clean=" + base + "/clean/", "--url", "stray=" + base + "/stray/", "--shots", shots, "--band", ".band", "--json", json]);
    ok(r.code === 1 && /FAIL\s+stray 1280x800/.test(r.out) && /PASS\s+clean 390x844/.test(r.out), "CLI: a broken page exits 1 and is named: " + r.out);
    ok(["clean-desktop-top.png", "clean-mobile-top.png", "stray-desktop-top.png", "stray-mobile-top.png", "clean-desktop-band1.png"].every((f) => fs.existsSync(path.join(shots, f))), "CLI: --shots writes the top of each page per viewport, and --band each matching band");
    const rows = JSON.parse(fs.readFileSync(json, "utf8"));
    ok(rows.length === 4 && rows.every((x) => x.label && x.viewport && Array.isArray(x.failures)), "CLI: --json has one row per page and viewport");
    r = await cli(["--url", "x=" + base + "/missing/"]);
    ok(r.code === 2 && /COULD NOT CHECK/.test(r.out) && /HTTP 404/.test(r.out), "CLI: a 404 exits 2 (never a pass): " + r.out);
    r = await cli(["--url", "x=" + base + "/moved/"]);
    ok(r.code === 2 && /redirected/.test(r.out), "CLI: a redirect exits 2 (a draft without access redirects): " + r.out);
    r = await cli(["--url", "x=" + base + "/css-ok/"]);
    ok(r.code === 0 && !/stylesheet/.test(r.out), "CLI: a page whose stylesheets load exits 0 with no stylesheet line: " + r.out);
    const cssJson = path.join(tmp, "css.json");
    r = await cli(["--url", "x=" + base + "/css-gone/", "--json", cssJson]);
    ok(r.code === 1 && /FAIL\s+x 1280x800/.test(r.out) && /stylesheet: "\/wp-content\/uploads\/elementor\/css\/local-10785-frontend-desktop\.css" did not load \(HTTP 404\)/.test(r.out) && /generated Elementor stylesheets loaded: 0/.test(r.out), "CLI: a page whose own stylesheet answers 404 exits 1 and names the file: " + r.out);
    ok(JSON.parse(fs.readFileSync(cssJson, "utf8")).every((x) => x.failures.length === 1 && x.failures[0].check === "stylesheet" && x.info.generatedCss === 0), "CLI: --json carries the stylesheet failure, once per file, and the count of generated stylesheets");
    r = await cli(["--url", "x=" + base + "/css-gone/", "--baseline", json]);
    ok(r.code === 1 && /REGRESSION x 1280x800 stylesheet/.test(r.out), "CLI: against a baseline written before this check existed, a stylesheet that did not load is a regression: " + r.out);
    r = await cli(["--url", "x=" + base + "/css-busy/"]);
    ok(r.code === 2 && /COULD NOT CHECK\s+x 1280x800: stylesheet \/css\/busy\.css answered HTTP 429 \(rate limited\)/.test(r.out) && !/FAIL/.test(r.out), "CLI: a rate limited stylesheet exits 2 (could not check), never a layout fail: " + r.out);
    r = await cli(["--url", "x=" + base + "/css-other-host/"]);
    ok(r.code === 0 && !/stylesheet/.test(r.out), "CLI: another host's stylesheet that does not load is not the page's: " + r.out);
    r = await cli(["--url", "x=" + base + "/login/"]);
    ok(r.code === 2 && /login page/.test(r.out), "CLI: a login page exits 2: " + r.out);
    // Baseline: the stray page failed before and still fails -> no regression; a page that passed before and fails now -> exit 1.
    r = await cli(["--url", "clean=" + base + "/clean/", "--url", "stray=" + base + "/stray/", "--baseline", json]);
    ok(r.code === 0 && /0 regression/.test(r.out), "CLI: --baseline passes when nothing got worse: " + r.out);
    r = await cli(["--url", "clean=" + base + "/clean/", "--url", "stray=" + base + "/stray/", "--baseline", json, "--strict", "stray"]);
    ok(r.code === 0 && /PRE-EXISTING stray 1280x800 between/.test(r.out) && !/REGRESSION/.test(r.out), "CLI: a --strict page's check that already failed in the baseline is PRE-EXISTING, never a fail: " + r.out);
    r = await cli(["--url", "clean=" + base + "/clean/", "--url", "stray=" + base + "/stray/", "--baseline", json, "--fixes", "stray"]);
    ok(r.code === 1 && /REGRESSION stray/.test(r.out), "CLI: a --fixes page must pass outright: " + r.out);
    const passedBefore = rows.map((x) => ({ ...x, failures: [] }));
    fs.writeFileSync(path.join(tmp, "clean-before.json"), JSON.stringify(passedBefore));
    r = await cli(["--url", "clean=" + base + "/clean/", "--url", "stray=" + base + "/stray/", "--baseline", path.join(tmp, "clean-before.json")]);
    ok(r.code === 1 && /REGRESSION stray 1280x800 between/.test(r.out), "CLI: --baseline fails on a check that passed before: " + r.out);
    // Cookies: sent to the page's own host only, and never printed.
    seen.length = 0;
    r = await cli(["--url", "clean=" + base + "/clean/", "--cookie-env", "HL_TEST_COOKIE"], { HL_TEST_COOKIE: "wordpress_logged_in_x=secretvalue; other=1" });
    ok(r.code === 0 && seen.some((s) => /wordpress_logged_in_x=secretvalue/.test(s.cookie)) && !/secretvalue/.test(r.out), "CLI: --cookie-env sends the cookies to the page's host and never prints them");
    r = await cli(["--url", "clean=" + base + "/clean/", "--cookie-env", "HL_TEST_EMPTY"], { HL_TEST_EMPTY: "" });
    ok(r.code === 2, "CLI: an empty --cookie-env exits 2");
    r = await cli(["--dry-run"]);
    ok(r.code === 0 && /19 pages x 2 viewports/.test(r.out) && /\n\s+home\s+https:\/\/personalisationhub\.com\/\n/.test(r.out + "\n") && /run-your-own-rmn\s+https:\/\/personalisationhub\.com\/run-your-own-rmn\//.test(r.out) && /retail-media\s+https:\/\/personalisationhub\.com\/industries\/retail-media\//.test(r.out), "CLI: --dry-run lists every industry page, every feature page, /run-your-own-rmn/ and the home page: " + r.out.split("\n")[0]);
    r = await cli(["--pages", "nope", "--dry-run"]);
    ok(r.code === 2, "CLI: an unknown page label exits 2");
  } finally {
    server.close();
  }
  // 4. Pointer line links (ticket 1Sxz34HKpqV1DRgjC70I): the real enhance.css, then the site kit's link style and Elementor's own, in the
  //    order the live page loads them. A link in the small line keeps the line's size, weight and case and is underlined, in the class
  //    line (White Label) and the CSS ID line (Run Your Own RMN, Retail Media), at both widths. Without the fix's rule the class line fails.
  {
    const enhance = fs.readFileSync(path.join(here, "..", "snippets", "ph-industry-enhancements", "enhance.css"), "utf8");
    const KIT = ".elementor a{box-shadow:none;text-decoration:none}.elementor-kit-6 a{font-family:Georgia,serif;font-size:18px;font-weight:500;text-transform:capitalize;font-style:normal;line-height:1em;letter-spacing:.5px}";
    const FIXED = ".elementor .ph-ind-pointer-line a,.ph-ind-pointer-line.ph-ind-pointer-line a,#ph-ind-pointer-line a{";
    ok(enhance.includes(FIXED), "enhance.css has the pointer line link rule that outranks the kit");
    const doc = (css) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><style>${KIT}</style></head><body class="elementor-kit-6"><div class="elementor elementor-3266"><div class="e-con" id="ph-ind-pointers"><p class="ph-ind-pointer-line" data-phind="pointers">Launching media in your own stores? See <a href="/industries/retail-media/">retail media for retailers</a>.</p></div><p id="ph-ind-pointer-line" style="font-size:14px;line-height:1.5">Comparing platforms? See the <a href="/white-label-retail-media-platform/">white label retail media platform</a>.</p></div></body></html>`;
    const read = async (css, vp) => {
      const p = await browser.newPage({ viewport: vp });
      await p.setContent(doc(css), { waitUntil: "load" });
      const r = await p.evaluate(() => [".ph-ind-pointer-line", "#ph-ind-pointer-line"].map((sel) => {
        const line = document.querySelector(sel), a = line.querySelector("a"), l = getComputedStyle(line), s = getComputedStyle(a);
        const same = (k) => s[k] === l[k];
        return { sel, size: s.fontSize, ok: s.fontSize === "14px" && same("fontSize") && same("fontWeight") && same("fontFamily") && same("lineHeight") && same("letterSpacing") && same("color") && s.textTransform === "none" && s.textDecorationLine === "underline", got: [s.fontSize, s.fontWeight, s.textTransform, s.textDecorationLine, s.lineHeight].join(" ") };
      }));
      await p.close();
      return r;
    };
    for (const vp of VPS) {
      for (const r of await read(enhance, vp)) ok(r.ok, `pointer line link ${r.sel} at ${vp.width}x${vp.height} keeps the line's size, weight and case, underlined: ${r.got}`);
    }
    const before = await read(enhance.split(FIXED).join(".ph-unused a{"), VPS[0]);
    ok(before[0].size === "18px" && !before[0].ok, "without that rule the kit's link style wins on the class line (the reported fault): " + before[0].got);
  }
  // Pure helpers
  const pages = heroPages();
  ok(pages.length === 19 && pages.some((p) => p.path === "/white-label-retail-media-platform/") && !pages.some((p) => p.path === "/industries/industries/" || p.path === "//"), "heroPages(): 9 industry pages, 8 feature pages, /run-your-own-rmn/ and the home page");
  ok(pages.filter((p) => p.label === "home").length === 1 && pages.find((p) => p.label === "home").path === "/" && pages.filter((p) => p.path === "/").length === 1, "heroPages(): the home page is checked once, as \"home\" at / (ticket kfe9gLAXq4uMRp7YFzaq)");
  ok(unusable(200, "https://x/a/", "https://x/a/", "<html></html>") === "" && /302/.test(unusable(302, "a", "a", "")) && /redirected/.test(unusable(200, "https://x/?p=1&preview=true", "https://x/wp-login.php", "")), "unusable(): 200 on the same URL only");
  {
    const P = "https://personalisationhub.com/run-your-own-rmn/", C = "https://personalisationhub.com/wp-content/uploads/elementor/css/local-10785-frontend-desktop.css?ver=6b2b5fec54746";
    const gone = stylesheetProblem(P, C, 404);
    ok(gone && gone.kind === "fail" && gone.detail.includes('"/wp-content/uploads/elementor/css/local-10785-frontend-desktop.css" did not load (HTTP 404)') && !gone.detail.includes("ver="), "stylesheetProblem(): a 404 on the page's own stylesheet is a named failure, without the query string");
    ok(stylesheetProblem(P, C, 410).kind === "fail" && stylesheetProblem(P, C, 500).kind === "fail" && stylesheetProblem(P, C, 403).kind === "fail", "stylesheetProblem(): 410, 500 and a plain 403 are failures");
    ok(stylesheetProblem(P, C, 429).kind === "error" && stylesheetProblem(P, C, 503).kind === "error" && stylesheetProblem(P, C, 403, true).kind === "error" && stylesheetProblem(P, C, 0).kind === "error", "stylesheetProblem(): 429, 503, a challenge and a request with no answer are could-not-check");
    ok(stylesheetProblem(P, C, 200) === null && stylesheetProblem(P, C, 304) === null && stylesheetProblem(P, C, 301) === null, "stylesheetProblem(): a stylesheet that loads says nothing");
    ok(stylesheetProblem(P, "https://assets.calendly.com/assets/external/widget.css", 0) === null && stylesheetProblem(P, "https://assets.calendly.com/assets/external/widget.css", 404) === null && stylesheetProblem(P, "not a url", 404) === null, "stylesheetProblem(): another host's stylesheet never counts");
  }
  ok(regressions([{ label: "a", viewport: "1280x800", failures: [{ check: "between", detail: "" }] }], [{ label: "a", viewport: "1280x800", failures: [{ check: "between" }] }], []).length === 0
    && regressions([{ label: "a", viewport: "1280x800", failures: [{ check: "between", detail: "" }] }], [{ label: "a", viewport: "1280x800", failures: [] }], []).length === 1, "regressions(): only a check that passed in the baseline counts");
  {
    const now = [{ label: "a", viewport: "1280x800", failures: [{ check: "between", detail: "" }, { check: "h1-lines", detail: "" }] }];
    const was = [{ label: "a", viewport: "1280x800", failures: [{ check: "between" }] }];
    const c = compareWithBaseline(now, was, ["a"], []);
    ok(c.failing.length === 1 && c.failing[0].check === "h1-lines" && c.preExisting.length === 1 && c.preExisting[0].check === "between", "compareWithBaseline(): on a --strict page a check that failed before is pre-existing, a new one fails");
    ok(compareWithBaseline(now, was, [], ["a"]).failing.length === 2, "compareWithBaseline(): a --fixes page fails on every check, old or new");
    ok(compareWithBaseline(now, [], ["a"], []).failing.length === 2, "compareWithBaseline(): a --strict page with no baseline row (a new page) must pass outright");
  }
  console.log(`hero-layout: all ${checks} checks passed`);
} catch (e) {
  console.error("hero-layout: FAIL: " + e.message);
  process.exitCode = 1;
} finally {
  await browser.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
