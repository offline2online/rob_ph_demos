// node ph-website/tests/tour-industries.test.mjs : the Dec 2026 walkthroughs (pubs & hospitality, grocery, fashion, quick service
// restaurants, banking) in the shared tour source, in Chromium. For each: the path and ?ind= pick the industry, all three flows play to
// their end card with no page error, the industry's own company, campaign, segments and visitor appear, and no other industry's words do.
// SHOTS_DIR=<dir> also saves one screenshot per step. Skips (exit 0) when Playwright or Chromium is not available.
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import assert from "assert";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { console.log("tour-industries: playwright not installed here; skipping"); process.exit(0); }
const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "..", "snippets", "ph-industry-enhancements", "tour", "tour.html"), "utf8");
const fast = source.replace("const k = reduce ? .35 : 1;", "const k = .02;"); // test-only: play every step quickly
assert.ok(fast !== source, "speed hook applied");
const hook = (html) => html.replace('document.getElementById("prev").onclick', "window.__t = { S, D, L, P3 };\n$&");
// test-only: record every tip's title and text, since a quick tip can come and go between two polls
const tipLog = (html) => html.replace("function tip(el, title, text, n) {", "function tip(el, title, text, n) { (window.__tips = window.__tips || []).push(title + \" \" + text);");
assert.ok(tipLog(source) !== source, "tip hook applied");
const SHOTS = process.env.SHOTS_DIR || "";

const WANT = {
  hospitality: { title: /Pubs & Hospitality/, brand: "Thistledown Taverns", need: ["Midweek Lunch | 2 mains for $30", "MIDWEEK LUNCH", "2 FOR $30", "Gold Members | Free dessert with lunch", "City centre", "Kitchen closed", "Fully booked", "December midweek lunch", "Market Square", "Entrance display", "Olivia", "Loyalty Gold", "Visitor Details"] },
  grocery: { say: ["in the deli counter queue right now are waiting for barbecue meats", "at position 2 in the deli counter queue", "joins the deli counter queue", "picks Chloe up from the deli counter queue", "what shoppers in the deli counter queue are there to buy"], title: /Grocery/, brand: "Farrowdale Markets", need: ["Summer BBQ | Any 3 for $25", "SUMMER BBQ", "3 FOR $25", "Gold Members | Extra 10% off barbecue meats", "Extra 10% off barbecue meats at the deli counter*", "GOLD DELI BONUS*", "Suburban", "Barbecue range out of stock", "Deli counter", "Barbecue meats", "To join the deli counter queue", "Offer shown: extra 10% off barbecue meats", "Summer barbecue", "Riverbend", "Deli counter display", "Chloe", "Loyalty Gold", "Visitor Details"] },
  fashion: { title: /Fashion/, brand: "Lindenvale", need: ["Summer Edit | 20% off 2+ pieces", "THE SUMMER EDIT", "20% OFF", "Gold Members | Free styling session", "Flagship", "Linen range sold out", "Fitting room", "December summer edit", "Parkside Plaza", "Fitting room display", "Zoe", "Loyalty Gold", "Visitor Details"] },
  qsr: { title: /Quick Service Restaurants/, brand: "Pepperlane Burgers", need: ["Lunch Combo | Burger, fries and drink $9", "LUNCH COMBO", "Gold Members | Add a shake for $2 with your combo", "+$2 SHAKE", "Food court", "Fries unavailable", "Burger combo", "Chicken combo", "December lunch combo", "Station Square", "Menu boards", "Self-order kiosks", "Drive-thru menu boards", "Order status screens", "Self-order kiosk", "Order status screen", "Place order", "Your order is ready", "Mia", "Loyalty Gold", "Visitor Details"],
    // 4 Dec 2026: Mia joins the order queue by placing her order, the Gold offer is an upsell on that order, and every screen has its restaurant name.
    never: /pick-?up|digital signage|\bsignage\b|\((landscape|portrait)\)|free upsize|colour of (your|her) top/i },
  banking: { title: /Banking/, brand: "Wrenfield Bank", need: ["Home Loan Check-up | Book a free review", "HOME LOAN CHECK-UP", "Gold Members | Priority home loan review", "Metro", "No lending specialist today", "Home loan enquiry", "December home loan reviews", "Riverside", "Service desk display", "Grace", "Product Holdings", "Loyalty Gold", "Visitor Details"] },
};
// Words that belong to another industry's walkthrough, or that the copy rules rule out (US spelling, programmatic, medical or age detail).
const BANNED = /iphone|trade-?in|handset|nimbus|harbourside|sun ?care|sunscreen|pharmac|larkspur|frostline|forecourt|\bpump\b|fairlinks|corvane|\bdsp\b|programmatic|personaliz|prescription|\bage\b|interest rate|\bapr\b/i;
const OTHERS = (ind) => new RegExp(Object.keys(WANT).filter((k) => k !== ind).map((k) => WANT[k].brand).join("|"), "i");

const browser = await chromium.launch();
try {
  const open = async (url, body, company = "") => {
    const t = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    const errs = []; t.on("pageerror", (e) => errs.push(e.message));
    await t.route("**/*", (r) => r.request().url().startsWith("http://x.test/") ? r.fulfill({ contentType: "text/html", body }) : r.abort());
    await t.addInitScript((c) => localStorage.setItem("ph_lead", JSON.stringify({ name: "Sam", company: c, email: "s@k.example", source: "Telco business model download" })), company);
    await t.goto(url);
    await t.waitForSelector("#fs", { state: "visible" });
    return { t, errs };
  };
  for (const ind of Object.keys(WANT)) {
    const w = WANT[ind];
    // The live path and the preview switch pick the same industry; the gate, heading and title name it.
    for (const url of [`http://x.test/industries/${ind}/tour/?embed=1`, `http://x.test/preview/tour.html?ind=${ind}&embed=1`]) {
      const { t } = await open(url, hook(source));
      assert.strictEqual(await t.evaluate(() => window.__t.S.ind), ind, `${url}: S.ind`);
      assert.strictEqual(await t.evaluate(() => document.getElementById("co").value), w.brand, `${ind}: demo brand`);
      assert.ok(w.title.test(await t.title()), `${ind}: document title: ${await t.title()}`);
      await t.close();
    }
    // Every step of all three flows.
    const { t, errs } = await open(`http://x.test/industries/${ind}/tour/?embed=1`, hook(tipLog(fast)));
    const seen = new Set(), said = new Set(); let shot = 0;
    for (let f = 0; f < 3; f++) {
      await t.click(`.chip[data-k="${f}"]`);
      await t.click("#play");
      const t0 = Date.now(); let lastCap = "";
      for (;;) {
        const s = await t.evaluate(() => [document.getElementById("stage").innerText, document.getElementById("capT").textContent, document.getElementById("capS").textContent, document.getElementById("card").innerText, [...document.querySelectorAll("#stage svg text")].map((x) => x.textContent).join(" ")].join("\n"));
        seen.add(s);
        said.add(await t.evaluate(() => [document.getElementById("capT").textContent, document.getElementById("capS").textContent, document.getElementById("h1").textContent, document.getElementById("sub").textContent, (document.querySelector(".tip.on, #tip.on") || document.getElementById("tip") || {}).innerText || "", document.getElementById("card").hidden ? "" : document.getElementById("card").innerText, [...document.querySelectorAll(".tp-note")].map((x) => x.innerText).join(" ")].join("\n")));
        const done = await t.evaluate(() => !document.getElementById("card").hidden && /complete/i.test(document.getElementById("card").innerText));
        if (SHOTS) { const cap = await t.evaluate(() => document.getElementById("capT").textContent + (document.getElementById("card").hidden ? "" : "|end"));
          if (cap !== lastCap) { lastCap = cap; await t.waitForTimeout(250); fs.mkdirSync(SHOTS, { recursive: true }); await t.screenshot({ path: path.join(SHOTS, `${ind}-f${f + 1}-${String(++shot).padStart(2, "0")}.png`) }); } }
        if (done) break;
        assert.ok(Date.now() - t0 < 150000, `${ind}: flow ${f + 1} finished`);
        await t.waitForTimeout(120);
      }
      assert.strictEqual(await t.evaluate(() => document.querySelectorAll("#stage img").length ? [...document.querySelectorAll("#stage img")].every((i) => i.complete && i.naturalWidth > 0) : true), true, `${ind}: no broken image in flow ${f + 1}`);
    }
    const text = [...seen].join("\n");
    assert.deepStrictEqual(errs, [], `${ind}: no page errors`);
    for (const need of [w.brand, ...w.need]) assert.ok(text.includes(need), `${ind} tour shows: ${need}`);
    const bad = text.match(BANNED) || text.match(OTHERS(ind));
    assert.strictEqual(bad, null, `${ind}: no other industry's or ruled-out words: ${bad && bad[0]}`);
    assert.ok(!/undefined|\bNaN\b|\[object /.test(text), `${ind}: nothing unrendered on screen`);
    if (w.never) { const m = (text + "\n" + [...said].join("\n")).match(w.never); assert.strictEqual(m, null, `${ind}: never shows or says "${m && m[0]}"`); }
    // Industry wording in the narration: a pub is a venue with guests, a restaurant a restaurant, a bank has branches. Product labels stay.
    const talk = [...said].join("\n").replace(/Stores \/ Branches|Store \/ Location Data|Visitor \/ Customer Data|Fixed Store Segments|Variable Store Segments|Store Details|Store Hours|When Store OPEN|Store Name|Store Code|Add New Stores|store segments?/g, "");
    const tips = (await t.evaluate(() => window.__tips || [])).join("\n");
    for (const s of w.say || []) assert.ok(([...said].join("\n") + tips).includes(s), `${ind}: the tips and cards say: ${s}`);
    const word = { hospitality: ["venue", /\bstores?\b|\bcustomers?\b/i], qsr: ["restaurant", /\bstores?\b/i], banking: ["branch", /\bstores?\b/i] }[ind];
    assert.ok(talk.length > 2000, `${ind}: narration captured (${talk.length} characters)`);
    if (word) { assert.ok(talk.includes(word[0]), `${ind}: the narration says "${word[0]}"`); const m = talk.match(word[1]); assert.strictEqual(m, null, `${ind}: the narration never says "${m && m[0]}": ${m ? talk.slice(Math.max(0, m.index - 80), m.index + 60) : ""}`); }
    else assert.ok(/\bstores?\b/.test(talk), `${ind}: a store stays a store`);
    // The lead the gate posts carries this industry.
    assert.strictEqual(await t.evaluate(() => window.__t.S.ind), ind);
    await t.close();
    // The visitor's own company replaces the demo brand.
    const mine = await open(`http://x.test/industries/${ind}/tour/?embed=1`, hook(fast), "Acme Test Retail");
    await mine.t.click('.chip[data-k="0"]');
    const body = await mine.t.evaluate(() => document.getElementById("stage").innerText + document.getElementById("co").value);
    assert.ok(body.includes("Acme Test Retail") && !body.includes(w.brand), `${ind}: the visitor's company is used`);
    await mine.t.close();
  }
  // Grocery (4 Dec 2026): the deli counter is the place (its queue, display and zone), never a reason for visit. The deli counter queue's reasons
  // are what shoppers buy there, both campaigns target Barbecue meats, and Chloe picks it, so her offer is the barbecue meats one.
  {
    const { t } = await open("http://x.test/industries/grocery/tour/?embed=1", hook(source));
    const g = await t.evaluate(() => { const { S, L, P3 } = window.__t; S.p3 = true; return { opts: L().subOpts, rule2: L().rule2, reasons: P3().reasons, reason: P3().reason, r1: P3().r1[3], attr: P3().attrs[0][1], ins: P3().ins.map((x) => x[1]), others: P3().others.map((x) => x[2]) }; });
    const REASONS = ["Barbecue meats", "Sliced meats", "Cheese", "Prepared salads"];
    assert.deepStrictEqual(g.opts, REASONS, "grocery: the who-is-in-store rule offers the four deli purchases");
    assert.deepStrictEqual(g.reasons, REASONS, "grocery: the deli counter queue form offers the four deli purchases");
    assert.strictEqual(g.rule2[4], "Barbecue meats", "grocery: demo 2 plays the barbecue campaign when the deli counter queue is waiting for barbecue meats");
    assert.ok(g.reason === "Barbecue meats" && g.r1[0] === "Barbecue meats" && g.attr === "Barbecue meats" && g.ins[0] === "Barbecue meats", "grocery: Chloe picks Barbecue meats and the Gold members campaign targets it");
    assert.ok(g.others.every((r) => REASONS.includes(r)), "grocery: the others in the queue are there for a deli purchase too");
    assert.ok(![...g.opts, ...g.reasons, ...g.others, g.reason, ...g.r1].some((r) => /deli counter|click & collect|customer service|^other$/i.test(r)), "grocery: Deli counter, Click & Collect, Customer service and Other are not reasons for visit");
    await t.close();
  }
  // Existing industries are picked exactly as before.
  for (const [url, want] of [["http://x.test/industries/telco/tour/", "telco"], ["http://x.test/industries/pharmacy/tour/", "pharmacy"], ["http://x.test/industries/convenience/tour/", "convenience"], ["http://x.test/anything/else/", "telco"], ["http://x.test/industries/telco/tour/?ind=banking", "telco"], ["http://x.test/preview/?ind=pharmacy", "pharmacy"], ["http://x.test/preview/?ind=convenience", "convenience"], ["http://x.test/preview/?ind=nope", "telco"]]) {
    const { t } = await open(url, hook(source));
    assert.strictEqual(await t.evaluate(() => window.__t.S.ind), want, `${url}: S.ind is ${want}`);
    await t.close();
  }
  console.log("tour-industries: all checks passed");
} finally {
  await browser.close();
}
