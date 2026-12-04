// node ph-website/tests/industry-release.test.mjs : the seven industries published on 4 Dec 2026 (enhance.js), in Chromium.
// What was added in Dec 2026 (a business model download on six pages, a walkthrough band on five) used to sit behind a per-industry
// release switch (releases.php, removed with this publish). Every one of them is now public exactly like telco's and pharmacy's: shown
// to every visitor, real leads (no forced test mode), and the page never asks GET ph-site/v1/industry-releases, whatever a stale
// cached page or an old ?ph_review=1 link carries. Skips (exit 0) when Playwright or Chromium is not available.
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
const mod = require(path.join(dir, "enhance.js"));
const { CALC, MODELS, TOUR_COPY } = mod;
// What each of the seven gained in Dec 2026 ("model" = the gated download beneath the calculator, "tour" = the walkthrough band).
const PUBLISHED = {"convenience":["model"],"retail-media":["model"],"hospitality":["tour"],"grocery":["model","tour"],"fashion":["model","tour"],"qsr":["model","tour"],"banking":["model","tour"]};
const nOf = (ind) => ind === "hospitality" ? 4 : CALC[ind].inputs.length + CALC[ind].assumptions.length;
const row = '<div class="ph-ind-cf"><span class="ph-ind-cf-l">L</span><span class="ph-ind-cf-v">V</span></div>';
const html = (ind, rel) => `<!doctype html><html><head><style>${css}</style></head><body><main>
<section class="ph-ind-sec" id="calcsec"><div class="ph-ind-calc"><div class="ph-ind-cin"><p class="ph-ind-label-gap">a</p><p class="ph-ind-label-gap">b</p>${row.repeat(nOf(ind))}</div>
<div class="ph-ind-cout"><p class="ph-ind-ctot-l">Estimated incremental revenue a year</p><p class="ph-ind-ctot-v">0</p><div class="ph-ind-crow"><p>a</p><p>b</p></div></div></div></section>
<section class="ph-ind-sec" id="after">next</section></main>
<script>window.PH_IND_PAGE="${ind}";${rel === undefined ? "" : "window.PH_IND_RELEASE=" + JSON.stringify(rel) + ";"}</script>
<script>${site}</script><script>${enhance}</script></body></html>`;

// The switch is gone from the code, not just emptied.
assert.ok(!("PENDING" in mod), "enhance.js exports no PENDING map");
for (const gone of ["industry-releases", "PH_IND_RELEASE", "ph_review", "whenLive", "reviewMode", "ph-ind-review", "Review preview"]) assert.ok(!enhance.includes(gone), `enhance.js no longer mentions ${gone}`);
assert.ok(!css.includes(".ph-ind-review"), "enhance.css: the review note style is gone");
assert.ok(!fs.existsSync(path.join(dir, "releases.php")), "releases.php is removed");
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".php"))) {
  const src = fs.readFileSync(path.join(dir, f), "utf8");
  for (const gone of ["releases.php", "release_live", "RELEASE_PENDING", "industry-releases", "ph_ind_released"]) assert.ok(!src.includes(gone), `${f} no longer mentions ${gone}`);
}

const browser = await chromium.launch();
try {
  const open = async (ind, { search = "", rel, posts, asks } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    const p = await ctx.newPage();
    const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.route("**/*", (r) => {
      const u = r.request().url();
      if (/wp-json\/ph-site\/v1\/industry-releases/.test(u)) { (asks || []).push(u); return r.fulfill({ status: 404, body: "gone" }); }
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

  for (const ind of Object.keys(PUBLISHED)) {
    const model = PUBLISHED[ind].includes("model"), tour = PUBLISHED[ind].includes("tour");
    const was = { gate: ind === "hospitality" ? 1 : 0, band: ind === "convenience" || ind === "retail-media" ? 1 : 0 }; // what the page had before Dec 2026
    const full = { gate: was.gate || (model ? 1 : 0), band: was.band || (tour ? 1 : 0) };
    assert.ok(!tour || TOUR_COPY[ind], `${ind}: band copy exists`);
    if (model) assert.ok(CALC[ind].gate, `${ind}: the calculator has the gated download`);

    // Public for every visitor: a fresh page, a page still cached with the old inline release config (released or not), and an old review link.
    for (const [why, o] of [["fresh page", {}], ["cached page, old config not released", { rel: { pending: PUBLISHED[ind], released: false } }], ["cached page, old config released", { rel: { pending: PUBLISHED[ind], released: true } }], ["old review link", { search: "?ph_review=1" }]]) {
      const posts = [], asks = [];
      const { p, errs, ctx } = await open(ind, { ...o, posts, asks });
      const s = await state(p);
      assert.deepStrictEqual({ gate: s.gate, band: s.band, notes: s.notes }, { ...full, notes: 0 }, `${ind}, ${why}: download and walkthrough are public, unmarked`);
      assert.strictEqual(asks.length, 0, `${ind}, ${why}: no request to the old releases route`);
      assert.ok(s.live, `${ind}, ${why}: the calculator runs`);
      if (CALC[ind].simple) assert.strictEqual(s.label, "Estimated incremental revenue a year", `${ind}: the total keeps its annual label`);
      if (full.band) assert.ok(/\/industries\/[a-z-]+\/tour\/\?embed=1$/.test(s.frame), `${ind}, ${why}: walkthrough framed without the test flag: ${s.frame}`);
      if (tour) assert.deepStrictEqual(await p.evaluate(() => [document.querySelector(".ph-ind-tour-h").textContent, document.querySelector(".ph-ind-tour-p").textContent, document.querySelector(".ph-ind-tour").id]), [...TOUR_COPY[ind], "ph-tour"], `${ind}: band heading and intro`);
      if (model) {
        assert.strictEqual(await p.evaluate(() => document.querySelector(".ph-ind-calc").nextElementSibling === document.querySelector("section.ph-ind-gate")), true, `${ind}: the download sits directly beneath the calculator`);
        if (full.band) assert.strictEqual(await p.evaluate(() => !!(document.querySelector("section.ph-ind-gate").compareDocumentPosition(document.querySelector(".ph-ind-tour")) & Node.DOCUMENT_POSITION_FOLLOWING)), true, `${ind}: the walkthrough follows the download`);
      }
      if (model && why === "fresh page") {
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
      if (model && why === "old review link") {
        for (const k of ["name", "company", "email"]) await p.fill(`form.ph-ind-gate-f [name=${k}]`, { name: "Ada", company: "Review Co", email: "ada@review.example" }[k]);
        await p.check("form.ph-ind-gate-f [name=consent]"); await p.click("button.ph-ind-gate-b"); await p.waitForFunction(() => /download is starting/.test(document.querySelector(".ph-ind-gate-m").textContent));
        assert.ok(posts.length === 1 && posts[0].body.test === undefined, `${ind}: ?ph_review=1 no longer forces a test lead`);
      }
      assert.deepStrictEqual(errs, [], `${ind}, ${why}: no page errors`);
      await ctx.close();
    }
    // ?ph_test=1 still makes a test lead, as on every page.
    if (model) {
      const posts = [];
      const { p, ctx } = await open(ind, { search: "?ph_test=1", posts });
      for (const k of ["name", "company", "email"]) await p.fill(`form.ph-ind-gate-f [name=${k}]`, { name: "Ada", company: "Test Co", email: "ada@test.example" }[k]);
      await p.check("form.ph-ind-gate-f [name=consent]"); await p.click("button.ph-ind-gate-b"); await p.waitForFunction(() => /download is starting/.test(document.querySelector(".ph-ind-gate-m").textContent));
      assert.ok(posts.length === 1 && posts[0].body.test === true, `${ind}: ?ph_test=1 still sends a test lead`);
      await ctx.close();
    }
  }
  // Pages that were always public: unchanged.
  for (const [ind, search] of [["telco", ""], ["pharmacy", ""], ["telco", "?ph_review=1"]]) {
    const asks = [];
    const { p, ctx } = await open(ind, { search, asks });
    const s = await state(p);
    assert.deepStrictEqual({ gate: s.gate, band: s.band, notes: s.notes, asks: asks.length }, { gate: 1, band: 1, notes: 0, asks: 0 }, `${ind}${search}: unchanged`);
    assert.ok(/tour\/\?embed=1$/.test(s.frame), `${ind}${search}: no test flag`);
    assert.strictEqual(s.label, "Estimated 3-year incremental revenue", `${ind}: 3-year label kept`);
    await ctx.close();
  }
  console.log("industry-release: all checks passed");
} finally {
  await browser.close();
}
