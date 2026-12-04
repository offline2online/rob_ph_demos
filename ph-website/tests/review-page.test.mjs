// node ph-website/tests/review-page.test.mjs : the preview page (ph-website/review/index.html), in Chromium, served from the repo files.
// Since the seven industries were published (4 Dec 2026) it previews every industry page's calculator, download tile and walkthrough
// from the repo's code, with no "Review preview" marking and no dependence on a release switch; the download is the sample workbook
// where there is one; nothing is posted anywhere. SHOTS_DIR=<dir> saves screenshots.
// Skips (exit 0) when Playwright or Chromium is not available.
import { createRequire } from "module";
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import assert from "assert";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { console.log("review-page: playwright not installed here; skipping"); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const { CALC } = require(path.join(root, "snippets", "ph-industry-enhancements", "enhance.js"));
execFileSync("node", [path.join(root, "tools", "build-review.mjs"), "--check"], { stdio: "inherit" }); // data.js and the workbooks are current
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
const SHOTS = process.env.SHOTS_DIR || "";

const browser = await chromium.launch();
try {
  const open = async (ind, width = 1280) => {
    const p = await browser.newPage({ viewport: { width, height: 900 }, acceptDownloads: true });
    const errs = [], outside = [];
    p.on("pageerror", (e) => errs.push(e.message));
    await p.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== "http://x.test") { if (!/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname) && !(r.request().method() === "GET" && u.href.startsWith("https://raw.githubusercontent.com/offline2online/rob_ph_demos/tour-assets-retail-media-v1/"))) outside.push(r.request().method() + " " + u.href); return r.abort(); }
      if (r.request().method() !== "GET") { outside.push(r.request().method() + " " + u.href); return r.abort(); }
      const f = path.join(root, decodeURIComponent(u.pathname).replace(/^\/ph-website\//, ""));
      if (!u.pathname.startsWith("/ph-website/") || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: "not found" });
      return r.fulfill({ contentType: TYPES[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
    });
    await p.goto("http://x.test/ph-website/review/index.html" + (ind ? "?ind=" + ind : ""));
    await p.waitForTimeout(600);
    return { p, errs, outside };
  };
  const state = (p) => p.evaluate(() => ({ cards: document.querySelectorAll(".rv-card").length, current: (document.querySelector('.rv-card[aria-current="page"] b') || {}).textContent || "", gate: document.querySelectorAll("section.ph-ind-gate").length,
    frame: (document.querySelector("iframe.ph-ind-tour-frame") || {}).src || "", notes: document.querySelectorAll(".ph-ind-review").length, total: (document.querySelector(".ph-ind-ctot-v") || {}).textContent || "",
    live: !!document.querySelector(".ph-ind-calc.ph-ind-live"), inputs: document.querySelectorAll(".ph-ind-cin input").length, wide: document.documentElement.scrollWidth > innerWidth + 1 }));

  // What each of the seven gained in Dec 2026, now public ("model" = the gated download, "tour" = the walkthrough band).
  const PUBLISHED = {"convenience":["model"],"retail-media":["model"],"hospitality":["tour"],"grocery":["model","tour"],"fashion":["model","tour"],"qsr":["model","tour"],"banking":["model","tour"]};
  // The hub: nine industries, each with both features live.
  { const { p, errs } = await open("");
    const s = await state(p);
    assert.ok(s.cards === 9 && !s.current && !s.gate && !s.wide, "hub lists nine industries");
    const st = await p.evaluate(() => [...document.querySelectorAll(".rv-card")].map((c) => c.querySelector("b").textContent + ":" + [...c.querySelectorAll(".rv-st")].map((x) => /new$/.test(x.textContent) ? "N" : /: live$/.test(x.textContent) ? "L" : "?").join("")));
    assert.deepStrictEqual(st, ["Fuel & Convenience:LL", "Pubs & Hospitality:LL", "Telco Retail:LL", "Pharmacy:LL", "Retail Media:LL", "Grocery & Supermarkets:LL", "Fashion & Department Stores:LL", "Quick Service Restaurants:LL", "Banking:LL"], "every industry: download and walkthrough live");
    assert.ok(!/waiting for your review|PH industry releases|ph_review/.test(await p.textContent("body")), "hub: nothing about the old release switch");
    assert.deepStrictEqual(errs, []);
    if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, "review-hub.png"), fullPage: true }); }
    await p.close(); }

  for (const ind of Object.keys(PUBLISHED)) {
    const model = PUBLISHED[ind].includes("model"), tour = PUBLISHED[ind].includes("tour");
    const { p, errs, outside } = await open(ind);
    const s = await state(p);
    assert.ok(s.live && /^\$[\d.,]+[KMB]?$/.test(s.total) && s.total !== "$0", `${ind}: the calculator runs (${s.total})`);
    assert.strictEqual(s.inputs, CALC[ind].inputs.length + CALC[ind].assumptions.length, `${ind}: every input`);
    assert.strictEqual(s.gate, model || ind === "hospitality" ? 1 : 0, `${ind}: download tile`);
    assert.strictEqual(s.notes, 0, `${ind}: no "Review preview" banner`);
    assert.ok(!s.wide, `${ind}: no horizontal scroll`);
    // Changing a figure changes the estimate.
    await p.fill(".ph-ind-cin input[type=number]", "1"); assert.notStrictEqual((await state(p)).total, s.total, `${ind}: the estimate follows the figures`);
    const f = p.frames().find((x) => /tour\/tour\.html/.test(x.url()));
    if (tour || ind === "convenience" || ind === "retail-media") {
      assert.ok(new RegExp("tour/tour\\.html\\?ind=" + ind + "&embed=1&ph_test=1$").test(s.frame), `${ind}: the walkthrough is the repo's tour source: ${s.frame}`);
      assert.ok(f, `${ind}: walkthrough frame loaded`);
      await f.waitForSelector("#gate");
      const t = await f.evaluate(() => ({ title: document.title, locked: !document.getElementById("gate").hidden, flows: document.querySelectorAll(".g-flow").length }));
      assert.ok(t.locked && t.flows === 3, `${ind}: the walkthrough opens on its three demos: ${JSON.stringify(t)}`);
      if (tour) {
        // Unlock it as a visitor would: nothing is posted from the review page.
        await f.click(".g-flow"); await f.fill("#gform [name=name]", "Ada Test"); await f.fill("#gform [name=company]", "Review Test Co"); await f.fill("#gform [name=email]", "ada@review.example");
        const box = f.locator("#gform input[type=checkbox]"); if (await box.count()) await box.check();
        await f.click("#gform button[type=submit]"); await f.waitForFunction(() => document.getElementById("gate").hidden, null, { timeout: 8000 });
        assert.strictEqual(await f.evaluate(() => document.getElementById("co").value), "Review Test Co", `${ind}: the walkthrough plays in the visitor's company name`);
        await p.waitForTimeout(400);
        assert.ok(await p.evaluate(() => document.querySelector("iframe.ph-ind-tour-frame").offsetHeight > 300), `${ind}: the frame takes the walkthrough's height`);
      }
    } else assert.ok(!f, `${ind}: no walkthrough band`);
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `review-${ind}.png`), fullPage: true });
    if (model) {
      // A walkthrough unlocked above already shared the visitor's details with the download tile (one lead, either order).
      if (!(await p.evaluate(() => document.querySelector("form.ph-ind-gate-f").classList.contains("ph-ind-gate-known")))) {
        for (const k of ["name", "company", "email"]) await p.fill(`form.ph-ind-gate-f [name=${k}]`, { name: "Ada Test", company: "Review Test Co", email: "ada@review.example" }[k]);
        await p.check("form.ph-ind-gate-f [name=consent]"); }
      const [d] = await Promise.all([p.waitForEvent("download", { timeout: 8000 }), p.click("button.ph-ind-gate-b")]);
      assert.ok(/^Personalisation-Hub-.+-Business-Model\.xlsx$/.test(d.suggestedFilename()), `${ind}: the sample workbook downloads: ${d.suggestedFilename()}`);
      const file = await d.path(); assert.ok(file && fs.readFileSync(file).subarray(0, 2).toString() === "PK", `${ind}: it is a workbook`);
    }
    assert.deepStrictEqual(outside, [], `${ind}: nothing is sent anywhere from the review page`);
    assert.deepStrictEqual(errs, [], `${ind}: no page errors`);
    await p.close();
  }
  // The industries that were always public preview the same way (their own download routes answer with a preview message).
  for (const ind of ["telco", "pharmacy"]) {
    const { p, errs, outside } = await open(ind);
    const s = await state(p);
    assert.ok(s.live && s.gate === 1 && s.notes === 0 && new RegExp("tour/tour\\.html\\?ind=" + ind + "&embed=1&ph_test=1$").test(s.frame), `${ind}: calculator, download tile and walkthrough preview: ${JSON.stringify(s)}`);
    assert.deepStrictEqual(outside, [], `${ind}: nothing is sent anywhere from the preview page`);
    assert.deepStrictEqual(errs, [], `${ind}: no page errors`);
    await p.close();
  }
  // Phone width.
  { const { p } = await open("banking", 390); const s = await state(p); assert.ok(s.live && s.gate === 1 && !s.wide, "banking at 390px: no horizontal scroll");
    if (SHOTS) await p.screenshot({ path: path.join(SHOTS, "review-banking-390.png"), fullPage: true }); await p.close(); }
  console.log("review-page: all checks passed");
} finally {
  await browser.close();
}
