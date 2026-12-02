// node ph-website/tests/industry-release.test.mjs : the per-industry release switch on the page (enhance.js), in Chromium.
// What was added in Dec 2026 (a business model download on six pages, a walkthrough band on five) is hidden until the industry is
// published, shows on ?ph_review=1 marked as a review preview with test leads only, appears once the page or the releases route
// says "released", and stays hidden when that answer is missing. Pages that were never pending behave as before.
// Skips (exit 0) when Playwright or Chromium is not available.
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import assert from "assert";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { console.log("industry-release: playwright not installed here; skipping"); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, "..", "snippets", "ph-industry-enhancements");
const enhance = fs.readFileSync(path.join(dir, "enhance.js"), "utf8");
const site = fs.readFileSync(path.join(dir, "site.js"), "utf8");
const css = fs.readFileSync(path.join(dir, "enhance.css"), "utf8");
const { CALC, MODELS, PENDING, TOUR_COPY } = require(path.join(dir, "enhance.js"));
const nOf = (ind) => ind === "hospitality" ? 4 : CALC[ind].inputs.length + CALC[ind].assumptions.length;
const row = '<div class="ph-ind-cf"><span class="ph-ind-cf-l">L</span><span class="ph-ind-cf-v">V</span></div>';
const html = (ind, rel) => `<!doctype html><html><head><style>${css}</style></head><body><main>
<section class="ph-ind-sec" id="calcsec"><div class="ph-ind-calc"><div class="ph-ind-cin"><p class="ph-ind-label-gap">a</p><p class="ph-ind-label-gap">b</p>${row.repeat(nOf(ind))}</div>
<div class="ph-ind-cout"><p class="ph-ind-ctot-l">Estimated incremental revenue a year</p><p class="ph-ind-ctot-v">0</p><div class="ph-ind-crow"><p>a</p><p>b</p></div></div></div></section>
<section class="ph-ind-sec" id="after">next</section></main>
<script>window.PH_IND_PAGE="${ind}";${rel === undefined ? "" : "window.PH_IND_RELEASE=" + JSON.stringify(rel) + ";"}</script>
<script>${site}</script><script>${enhance}</script></body></html>`;
const fmtMoney = (n) => { const a = Math.abs(n); return "$" + (a >= 1e9 ? (n / 1e9).toFixed(1) + "B" : a >= 1e6 ? (n / 1e6).toFixed(1) + "M" : a >= 1e4 ? Math.round(n / 1e3) + "K" : Math.round(n).toLocaleString("en-AU")); };

const browser = await chromium.launch();
try {
  // released: what GET industry-releases answers (array), or "fail" (500), or "down" (aborted).
  const open = async (ind, { search = "", rel, released = [], posts, asks } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const p = await ctx.newPage();
    const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.route("**/*", (r) => {
      const u = r.request().url();
      if (/wp-json\/ph-site\/v1\/industry-releases/.test(u)) { (asks || []).push(u); if (released === "down") return r.abort(); if (released === "fail") return r.fulfill({ status: 500, body: "x" }); return r.fulfill({ contentType: "application/json", body: JSON.stringify({ released }) }); }
      if (/\/industries\/[a-z-]+\/tour\//.test(u)) return r.fulfill({ contentType: "text/html", body: "<!doctype html><title>t</title><p>tour</p>" });
      if (/wp-json\/ph-site\/v1\/[a-z-]+-model$/.test(u)) { (posts || []).push({ url: u, body: JSON.parse(r.request().postData()) }); return r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, download: "http://x.test/blocked.xlsx" }) }); }
      if (/blocked\.xlsx/.test(u)) return r.fulfill({ status: 204, body: "" });
      return r.fulfill({ contentType: "text/html", body: html(ind, rel) });
    });
    await p.goto("http://x.test/industries/" + ind + "/" + search);
    await p.waitForTimeout(250);
    return { p, errs, ctx };
  };
  const state = (p) => p.evaluate(() => ({ gate: document.querySelectorAll("section.ph-ind-gate").length, band: document.querySelectorAll(".ph-ind-tour").length, frame: (document.querySelector("iframe.ph-ind-tour-frame") || {}).src || "", notes: document.querySelectorAll(".ph-ind-review").length,
    total: document.querySelector(".ph-ind-ctot-v").textContent, label: document.querySelector(".ph-ind-ctot-l").textContent, live: document.querySelector(".ph-ind-calc").classList.contains("ph-ind-live") }));

  for (const ind of Object.keys(PENDING)) {
    const model = PENDING[ind].includes("model"), tour = PENDING[ind].includes("tour"), pend = { pending: PENDING[ind], released: false };
    const was = { gate: ind === "hospitality" ? 1 : 0, band: ind === "convenience" || ind === "retail-media" ? 1 : 0 }; // what the page had before Dec 2026
    const full = { gate: was.gate || (model ? 1 : 0), band: was.band || (tour ? 1 : 0) };
    const annual = fmtMoney(MODELS[CALC[ind].model](Object.fromEntries(CALC[ind].inputs.concat(CALC[ind].assumptions).map((f) => [f.id, f.def])), CALC[ind]).total);
    assert.ok(!tour || TOUR_COPY[ind], `${ind}: band copy exists`);

    // 1. Not published: the page is exactly as before; the calculator still works.
    for (const [why, o] of [["page says not released", { rel: pend }], ["no page answer (cached page)", {}], ["releases route fails", { rel: pend, released: "fail" }], ["releases route unreachable", { released: "down" }], ["another industry published", { rel: pend, released: Object.keys(PENDING).filter((k) => k !== ind) }]]) {
      const { p, errs, ctx } = await open(ind, o);
      const s = await state(p);
      assert.deepStrictEqual({ gate: s.gate, band: s.band, notes: s.notes }, { ...was, notes: 0 }, `${ind}, ${why}: nothing new is shown`);
      assert.ok(s.live && s.total === annual, `${ind}: the calculator is unchanged (${s.total} vs ${annual})`);
      if (CALC[ind].simple) assert.strictEqual(s.label, "Estimated incremental revenue a year", `${ind}: the total keeps its annual label`);
      assert.deepStrictEqual(errs, [], `${ind}: no page errors`);
      await ctx.close();
    }
    // 2. Published, by the page or by the releases route (a still-cached page): everything shows, unmarked, real leads.
    for (const [why, o] of [["page says released", { rel: { pending: PENDING[ind], released: true } }], ["releases route says published", { rel: pend, released: [ind] }], ["cached page, route says published", { released: ["x", ind] }]]) {
      const posts = [], asks = [];
      const { p, ctx } = await open(ind, { ...o, posts, asks });
      const s = await state(p);
      assert.deepStrictEqual({ gate: s.gate, band: s.band, notes: s.notes }, { ...full, notes: 0 }, `${ind}, ${why}: download and walkthrough are public`);
      assert.strictEqual(asks.length, why === "page says released" ? 0 : 1, `${ind}, ${why}: the route is asked once at most`);
      if (full.band) assert.ok(/\/industries\/[a-z-]+\/tour\/\?embed=1$/.test(s.frame), `${ind}: walkthrough framed without the test flag: ${s.frame}`);
      if (model) {
        assert.strictEqual(await p.evaluate(() => document.querySelector(".ph-ind-calc").nextElementSibling === document.querySelector("section.ph-ind-gate")), true, `${ind}: the download sits directly beneath the calculator`);
        if (full.band) assert.strictEqual(await p.evaluate(() => !!(document.querySelector("section.ph-ind-gate").compareDocumentPosition(document.querySelector(".ph-ind-tour")) & Node.DOCUMENT_POSITION_FOLLOWING)), true, `${ind}: the walkthrough follows the download`);
        for (const k of ["name", "company", "email"]) await p.fill(`form.ph-ind-gate-f [name=${k}]`, { name: "Grace Hopper", company: "Orbit Test Co", email: "grace@orbit.example" }[k]);
        await p.check("form.ph-ind-gate-f [name=consent]"); await p.click("button.ph-ind-gate-b"); await p.waitForFunction(() => /download is starting/.test(document.querySelector(".ph-ind-gate-m").textContent));
        assert.strictEqual(posts.length, 1); const b = posts[0].body;
        assert.ok(/\/wp-json\/ph-site\/v1\/industry-model$/.test(posts[0].url) && b.industry === ind && b.test === undefined && b.consent === true && b.name === "Grace Hopper", `${ind}: a real lead to industry-model`);
        assert.deepStrictEqual(Object.keys(b.inputs), CALC[ind].inputs.concat(CALC[ind].assumptions).map((f) => f.id), `${ind}: the page's figures go with it`);
        const lead = await p.evaluate(() => JSON.parse(localStorage.getItem("ph_lead")));
        assert.ok(lead.email === "grace@orbit.example" && lead.source === CALC[ind].src, `${ind}: ph_lead written with source ${lead.source}`);
        const dl = await p.evaluate(() => window.dataLayer.filter((e) => e.event === "ph_ind_lead")[0]);
        assert.ok(dl && dl.ph_industry === ind && dl.ph_form === "business_model" && !JSON.stringify(dl).includes("orbit"), `${ind}: dataLayer event without personal details`);
      }
      await ctx.close();
    }
    // 3. Review link: everything shows, marked, and only test leads leave the page. The route is not asked.
    { const posts = [], asks = [];
      const { p, errs, ctx } = await open(ind, { search: "?ph_review=1", rel: pend, posts, asks });
      const s = await state(p);
      assert.deepStrictEqual({ gate: s.gate, band: s.band }, full, `${ind}, review: download and walkthrough show`);
      assert.strictEqual(s.notes, (model ? 1 : 0) + (tour ? 1 : 0), `${ind}, review: each pending feature is marked`);
      assert.ok(/Review preview: not public yet/.test(await p.textContent(".ph-ind-review")), "review note copy");
      assert.strictEqual(asks.length, 0, `${ind}, review: the releases route is not needed`);
      if (full.band) assert.ok(/[?&]ph_test=1/.test(s.frame), `${ind}, review: the walkthrough sends test leads only: ${s.frame}`);
      if (tour) assert.deepStrictEqual(await p.evaluate(() => [document.querySelector(".ph-ind-tour-h").textContent, document.querySelector(".ph-ind-tour-p").textContent, document.querySelector(".ph-ind-tour").id]), [...TOUR_COPY[ind], "ph-tour"], `${ind}: band heading and intro`);
      if (model) {
        for (const k of ["name", "company", "email"]) await p.fill(`form.ph-ind-gate-f [name=${k}]`, { name: "Ada", company: "Review Co", email: "ada@review.example" }[k]);
        await p.check("form.ph-ind-gate-f [name=consent]"); await p.click("button.ph-ind-gate-b"); await p.waitForFunction(() => /download is starting/.test(document.querySelector(".ph-ind-gate-m").textContent));
        assert.ok(posts.length === 1 && posts[0].body.test === true && posts[0].body.industry === ind, `${ind}, review: the download is a test lead`);
      }
      // The review flag is kept for the tab: the next page view without it is still a review.
      await p.goto("http://x.test/industries/" + ind + "/"); await p.waitForTimeout(200);
      assert.strictEqual((await state(p)).notes, (model ? 1 : 0) + (tour ? 1 : 0), `${ind}: review mode is kept for the tab`);
      assert.deepStrictEqual(errs, [], `${ind}, review: no page errors`);
      await ctx.close(); }
  }
  // Pages that were never pending: no request, no note, as before, with or without the review flag.
  for (const [ind, search] of [["telco", ""], ["pharmacy", ""], ["telco", "?ph_review=1"]]) {
    const asks = [];
    const { p, ctx } = await open(ind, { search, asks, released: [] });
    const s = await state(p);
    assert.deepStrictEqual({ gate: s.gate, band: s.band, notes: s.notes, asks: asks.length }, { gate: 1, band: 1, notes: 0, asks: 0 }, `${ind}${search}: unchanged`);
    assert.ok(/tour\/\?embed=1$/.test(s.frame), `${ind}${search}: no test flag on a page that was never pending`);
    assert.strictEqual(s.label, "Estimated 3-year incremental revenue", `${ind}: 3-year label kept`);
    await ctx.close();
  }
  console.log("industry-release: all checks passed");
} finally {
  await browser.close();
}
