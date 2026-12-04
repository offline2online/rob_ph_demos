// node ph-website/tests/tour-vo-std.test.mjs : the standard walkthroughs' voiceover (FLOWDEF_STD, keyed by industry; telco first, 2 Dec 2026).
// Static checks (always): each industry's narration script, its packed clips and tour.html's CLIPS_STD line agree; every line is under 10 seconds;
// no line names the demo brand or any company; "personalisation" spelling; every cue is a tip title the tour shows; the sound default is one constant, off.
// Browser checks (Chromium; skipped when Playwright is missing, and in a build session's fast run, BUILD_SESSION_FAST=1, like tour.test.mjs):
// tools/std-tour-voiceover/votest.js off, reload and nav for every industry with clips (TOUR_VO_FULL=1 adds the three full flows at real speed),
// the preview path (no tour.php: the .b64 text from the commit the page came from), and the silent industries (no speaker, no hint).
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import assert from "assert";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";
const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const tools = path.join(here, "..", "tools", "std-tour-voiceover");
const tourPath = path.join(here, "..", "snippets", "ph-industry-enhancements", "tour", "tour.html");
const src = fs.readFileSync(tourPath, "utf8");
const STD = ["telco", "pharmacy", "convenience", "hospitality", "grocery", "fashion", "qsr", "banking"];
const lines = [...src.matchAll(/^CLIPS_STD\["([a-z-]+)"\] = (\{.*\});$/gm)].map((m) => [m[1], JSON.parse(m[2])]);
const CLIPS_STD = Object.fromEntries(lines);
let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; };

// The machinery: one sound-default constant, off; the module runs for retail media, golf and any industry in CLIPS_STD.
ok((src.match(/^const VO_DEFAULT_ON = (true|false);$/gm) || []).length === 1 && /^const VO_DEFAULT_ON = false;$/m.test(src), "the sound default is held in one constant, VO_DEFAULT_ON, and it is off");
ok(/let on = VO_DEFAULT_ON;/.test(src), "the voiceover starts from VO_DEFAULT_ON unless the visitor chose");
ok(/const VO = \(IS_RM \|\| STD_VO\) \?/.test(src) && /const STD_VO = !IS_RM && CLIPS_STD\[S\.ind\]/.test(src), "the voiceover runs for retail media, Run Your Own RMN and every standard industry with clips, keyed by S.ind");
ok(lines.length >= 1 && CLIPS_STD.telco, "telco has standard walkthrough clips");
ok(lines.every(([ind]) => STD.includes(ind)) && new Set(lines.map(([i]) => i)).size === lines.length, "CLIPS_STD holds standard industries only, once each: " + lines.map(([i]) => i).join(" "));

// Demo brands (the visitor's own company replaces them on screen) and other company names the narration must never say.
const brands = [...new Set([...src.matchAll(/brand: "([^"]+)"/g)].map((m) => m[1]))];
ok(brands.includes("Nimbus Mobile") && brands.length >= 8, "demo brands read from tour.html: " + brands.join(", "));
const companies = new RegExp(`\\b(${brands.concat(["Google", "Apple", "iPhone", "Samsung", "Android", "Amazon", "Microsoft", "Meta", "Facebook", "Instagram", "Vodafone", "Verizon", "Telstra", "Optus", "Personalisation Hub", "Northgate"]).map((b) => b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i");

for (const [ind, set] of lines) {
  const scriptFile = path.join(tools, `voiceover-script.${ind}.json`);
  ok(fs.existsSync(scriptFile), `${ind}: tools/std-tour-voiceover/voiceover-script.${ind}.json exists`);
  const script = JSON.parse(fs.readFileSync(scriptFile, "utf8"));
  ok(script.voice === "af_heart" && script.lang === "en-us", `${ind}: Kokoro voice af_heart, en-us (the retail media voice)`);
  const dir = path.join(here, "..", "tour-assets", "std-tour", ind, set.v);
  const man = JSON.parse(fs.readFileSync(path.join(dir, "vo", "manifest.json"), "utf8"));
  const want = Object.fromEntries(Object.entries(man).map(([k, ls]) => [k, ls.map((l) => ({ file: l.file, text: l.text, duration: l.duration, cue: l.cue ?? null }))]));
  ok(JSON.stringify(set.clips) === JSON.stringify(want), `${ind}: tour.html's CLIPS_STD line is the packed manifest (run sync_tour_vo.py --ind ${ind})`);
  ok(JSON.stringify(script.steps.map((s) => s.id)) === JSON.stringify(Object.keys(man)), `${ind}: the manifest has every step of the script, in order`);
  for (const s of script.steps) {
    ok(/^f[123]-\d\d$/.test(s.id) && s.lines.length >= 1, `${ind} ${s.id}: a step of one of the three standard flows, with at least one line`);
    s.lines.forEach((l, j) => {
      const m = man[s.id][j];
      ok(m && m.text === l.text.split(/\s+/).join(" ") && (m.cue ?? null) === (l.cue ?? null), `${ind} ${s.id}.${j + 1}: the built clip is this line (rebuild with build_voiceover.py)`);
      ok(m.duration > 0 && m.duration < 10, `${ind} ${s.id}.${j + 1}: under 10 seconds (${m.duration} s)`);
      ok(!companies.test(l.text), `${ind} ${s.id}.${j + 1}: names no demo brand or company: ${l.text}`);
      ok(!/personaliz|localiz|optimiz|organiz|\bcolor\b|\bcenter\b/i.test(l.text), `${ind} ${s.id}.${j + 1}: UK spelling: ${l.text}`);
      if (l.cue) ok(src.includes(`"${l.cue}"`) || src.includes("`" + l.cue + "`"), `${ind} ${s.id}.${j + 1}: its cue is a tip title the tour shows: ${l.cue}`);
    });
  }
  const sums = Object.fromEntries(fs.readFileSync(path.join(dir, "SHA256SUMS"), "utf8").trim().split("\n").map((r) => r.split(/\s+/).reverse()));
  const files = Object.values(man).flat().map((l) => "vo/" + l.file);
  ok(files.length === Object.keys(sums).length && files.every((f) => sums[f] && fs.existsSync(path.join(dir, f + ".b64"))), `${ind}: every clip is packed as base64 with its sha256 (${files.length})`);
  ok(!fs.readdirSync(path.join(dir, "vo")).some((f) => /\.mp3$/.test(f)), `${ind}: no binary clip in the repo, base64 text only`);
}
const telco = Object.values(CLIPS_STD.telco.clips);
ok(telco.flat().some((l) => /personalisation/.test(l.text)), "telco: the narration says personalisation, with an S");
ok(["f1", "f2", "f3"].every((f) => Object.keys(CLIPS_STD.telco.clips).some((k) => k.startsWith(f + "-"))), "telco: all three demos are narrated");
// Fuel & Convenience (2 Dec 2026): the coffee and pastry campaign. Its third demo has its own steps (STEPS3C: loyalty check-in at the pump, then the four-location shopper scene).
{ const cv = CLIPS_STD.convenience;
  ok(cv, "fuel & convenience has standard walkthrough clips");
  const n = (f) => Object.keys(cv.clips).filter((k) => k.startsWith(f + "-")).length;
  ok(n("f1") === 8 && n("f2") === 9 && n("f3") === 6, `convenience: every step of all three demos is narrated (8, 9 and 6 steps): ${n("f1")}, ${n("f2")}, ${n("f3")}`);
  const said = Object.values(cv.clips).flat();
  ok(!said.some((l) => /larkspur|frostline|highway 9/i.test(l.text)), "convenience: no line says the demo brand, a store name or the retail media advertiser");
  ok(said.some((l) => /\bSam\b/.test(l.text)) && said.some((l) => /coffee and pastry/.test(l.text)) && said.some((l) => /personalisation/.test(l.text)), "convenience: names Sam and the coffee and pastry campaign; personalisation with an S");
  ok(/^const STEPS3C = \[$/m.test(src) && /steps: IS_CONV \? STEPS3C : STEPS3/.test(src), "convenience: its third demo plays STEPS3C");
  const scene = cv.clips["f3-05"].map((l) => l.cue);
  ok(["Before: one loop on every screen", "Recognised at the pump", "Waiting at the shop front", "At the coolers", "At the POS"].every((c, i, a) => scene.includes(c) && (!i || scene.indexOf(a[i - 1]) < scene.indexOf(c))), "convenience: the four-location shopper scene has a line for every stop, in order: " + scene.join(" | "));
  ok(cv.clips["f3-03"].some((l) => l.cue === "Checked in") && cv.clips["f3-04"].some((l) => l.cue === "A match on both rules"), "convenience: the pump check-in and the rule match are cued to their tips");
  ok(!said.some((l) => /\bPOS\b|\$\d/.test(l.text)), "convenience: prices and 'point of sale' are written as they are spoken"); }
// Pubs & hospitality (2 Dec 2026): every step of the three demos is narrated, in the industry's own words (VOCAB in tour.html: venue and guest,
// never store or customer), and the midweek lunch campaign offers no alcohol.
if (CLIPS_STD.hospitality) {
  const hk = Object.keys(CLIPS_STD.hospitality.clips), ht = Object.values(CLIPS_STD.hospitality.clips).flat().map((l) => l.text).join("\n");
  ok(JSON.stringify(hk) === JSON.stringify(Object.keys(CLIPS_STD.telco.clips)), "hospitality: every step of all three demos is narrated (" + hk.length + " steps)");
  ok(/\bvenues?\b/.test(ht) && /\bguests?\b/.test(ht), "hospitality: the narration says venue and guest");
  ok(!/\bstores?\b|\bcustomers?\b/i.test(ht), "hospitality: the narration never says store or customer: " + (ht.match(/.*\b(stores?|customers?)\b.*/i) || [""])[0]);
  ok(!/\b(beer|wine|pints?|cocktails?|spirits|alcohol|happy hour|drinks?)\b/i.test(ht), "hospitality: the narration offers no alcohol");
  ok(/Olivia/.test(ht) && /midweek lunch/i.test(ht), "hospitality: it follows Olivia and the midweek lunch campaign");
}
// Quick service restaurants (3 Dec 2026): every step of the three demos is narrated, in the industry's own word (VOCAB in tour.html: restaurant,
// never store), following Mia and the lunch combo campaign; prices are written as they are spoken.
if (CLIPS_STD.qsr) {
  const qk = Object.keys(CLIPS_STD.qsr.clips), ql = Object.values(CLIPS_STD.qsr.clips).flat(), qt = ql.map((l) => l.text).join("\n");
  ok(JSON.stringify(qk) === JSON.stringify(Object.keys(CLIPS_STD.telco.clips)), "qsr: every step of all three demos is narrated (" + qk.length + " steps)");
  ok(/\brestaurants?\b/.test(qt) && !/\bstores?\b/i.test(qt), "qsr: the narration says restaurant, never store: " + (qt.match(/.*\bstores?\b.*/i) || [""])[0]);
  ok(!/pepperlane|station square, concourse|ridge road/i.test(qt), "qsr: no line says the demo brand");
  ok(/\bMia\b/.test(qt) && /lunch combo/i.test(qt) && /personalisation/.test(qt), "qsr: it follows Mia and the lunch combo campaign; personalisation with an S");
  ok(!ql.some((l) => /\bPOS\b|\$\d|\d/.test(l.text)), "qsr: prices and numbers are written as they are spoken");
  ok(CLIPS_STD.qsr.clips["f3-05"].some((l) => l.cue === "Self-order kiosk") && CLIPS_STD.qsr.clips["f3-05"].some((l) => l.cue === "Order status screen") && CLIPS_STD.qsr.clips["f2-08"].some((l) => l.cue === "Reason for Visit (Aggregate)"), "qsr: the self-order kiosk, the order status screen and the burger combo rule are cued to this tour's own tips");
  // 4 Dec 2026: Mia joins the order queue by placing her order; the Gold offer is a shake upsell on her burger combo; screens have their restaurant names.
  ok(CLIPS_STD.qsr.v !== "v1", "qsr: the order-queue narration is a new asset version (a live version is immutable)");
  ok(!/pick-?up|signage|landscape|portrait|free upsize|colour of (her|your) top/i.test(qt), "qsr: no order pick-up, no generic signage, landscape or portrait screen, no colour of top: " + (qt.match(/.*(pick-?up|signage|landscape|portrait|free upsize|colour of (her|your) top).*/i) || [""])[0]);
  ok(/burger combo/.test(qt) && /\bshake\b/.test(qt) && /order queue/.test(qt) && /menu boards/i.test(qt) && /self-order kiosks?/.test(qt) && /order status screen/.test(qt), "qsr: the narration follows the burger combo order into the order queue, the shake upsell, and names the menu boards, self-order kiosks and order status screen");
  ok(CLIPS_STD.qsr.clips["f3-03"].some((l) => l.cue === "Her order") && CLIPS_STD.qsr.clips["f3-03"].some((l) => l.cue === "In the order queue") && !CLIPS_STD.qsr.clips["f3-03"].some((l) => /^Colour/.test(l.cue || "")), "qsr: she orders and joins the order queue; there is no colour of top step");
}
// Fashion & Department Stores (3 Dec 2026): every step of the three demos is narrated for the summer edit campaign. It follows Zoe, who checks in for a
// fitting room by scanning the fitting room display; no line says the demo brand, and percentages are written as they are spoken.
if (CLIPS_STD.fashion) {
  const fk = Object.keys(CLIPS_STD.fashion.clips), fl = Object.values(CLIPS_STD.fashion.clips).flat(), ft = fl.map((l) => l.text).join("\n");
  ok(JSON.stringify(fk) === JSON.stringify(Object.keys(CLIPS_STD.telco.clips)), "fashion: every step of all three demos is narrated (" + fk.length + " steps)");
  ok(!/lindenvale/i.test(ft), "fashion: the narration never says the demo brand");
  ok(/\bZoe\b/.test(ft) && /summer edit/i.test(ft) && /personalisation/.test(ft), "fashion: it follows Zoe and the summer edit campaign; personalisation with an S");
  ok(/\bthe retailer\b/.test(ft) && /\bhead office\b/i.test(ft) && /\bthe store\b/.test(ft), "fashion: it says the retailer, head office and the store");
  ok(!/\d\s*%|\$\d/.test(ft), "fashion: percentages and prices are written as they are spoken");
  ok(CLIPS_STD.fashion.clips["f2-08"].some((l) => l.cue === "Reason for Visit (Aggregate)") && CLIPS_STD.fashion.clips["f3-03"].some((l) => l.cue === "In the queue") && CLIPS_STD.fashion.clips["f3-05"].some((l) => l.cue === "Fitting room display"), "fashion: the fitting room rule, the queue position and the fitting room display are cued to this tour's own tips");
}
// Pharmacy (3 Dec 2026): every step of the three demos is narrated for the summer sun care campaign. The pharmacy copy rules hold in the narration:
// front-of-house products only, aggregate or de-identified data, and no prescription, vaccine, age or medical detail. No demo brand, store or staff name.
if (CLIPS_STD.pharmacy) {
  const pc = CLIPS_STD.pharmacy.clips, pk = Object.keys(pc), pt = Object.values(pc).flat().map((l) => l.text).join("\n");
  ok(JSON.stringify(pk) === JSON.stringify(Object.keys(CLIPS_STD.telco.clips)), "pharmacy: every step of all three demos is narrated (" + pk.length + " steps)");
  ok(!/harbourside|bayview|hillcrest|priya|\bkate\b/i.test(pt), "pharmacy: no line says the demo brand, a store name or a staff name");
  ok(!/\b(prescri\w*|scripts?|dispens\w*|vaccin\w*|immunis\w*|flu|medic\w*|doctors?|patients?|symptoms?|diagnos\w*|treatments?|illness\w*|ages?|aged|years? old|seniors?|child\w*|kids?|bab(y|ies))\b/i.test(pt), "pharmacy: no prescription, vaccine, age or medical detail: " + (pt.match(/.*\b(prescri\w*|scripts?|dispens\w*|vaccin\w*|immunis\w*|flu|medic\w*|doctors?|patients?|symptoms?|diagnos\w*|treatments?|illness\w*|ages?|aged|years? old|seniors?|child\w*|kids?|bab(y|ies))\b.*/i) || [""])[0]);
  ok(/\bEmma\b/.test(pt) && /sun care campaign/.test(pt) && /head office/i.test(pt) && /the pharmacy's/.test(pt) && /personalisation/.test(pt), "pharmacy: it follows Emma and the sun care campaign, says head office and the pharmacy; personalisation with an S");
  ok(!/\bSPF\b|\$\d|\d\s?%/.test(pt), "pharmacy: prices and percentages are written as they are spoken");
  ok(pc["f2-08"].some((l) => l.cue === "Reason for Visit (Aggregate)") && pc["f3-03"].some((l) => l.cue === "In the queue") && pc["f3-05"].some((l) => l.cue === "Sun care bay display"), "pharmacy: the aggregate rule, the queue position and the sun care bay display are cued to pharmacy's own tips");
}
// Grocery & Supermarkets (3 Dec 2026): every step of the three demos is narrated for the summer barbecue campaign. It follows Chloe, who checks in at
// the deli counter by scanning the deli counter display; no line says the demo brand, and prices and percentages are written as they are spoken.
if (CLIPS_STD.grocery) {
  const gk = Object.keys(CLIPS_STD.grocery.clips), gl = Object.values(CLIPS_STD.grocery.clips).flat(), gt = gl.map((l) => l.text).join("\n");
  ok(JSON.stringify(gk) === JSON.stringify(Object.keys(CLIPS_STD.telco.clips)), "grocery: every step of all three demos is narrated (" + gk.length + " steps)");
  ok(!/farrowdale/i.test(gt), "grocery: the narration never says the demo brand");
  ok(/\bChloe\b/.test(gt) && /summer barbecue/i.test(gt) && /personalisation/.test(gt), "grocery: it follows Chloe and the summer barbecue campaign; personalisation with an S");
  ok(/\bthe retailer\b/.test(gt) && /\bhead office\b/i.test(gt) && /\bthe store\b/.test(gt), "grocery: it says the retailer, head office and the store");
  ok(!gl.some((l) => /\bPOS\b|\bBBQ\b|\$|%|\d/.test(l.text)), "grocery: prices, percentages and numbers are written as they are spoken");
  ok(CLIPS_STD.grocery.clips["f2-08"].some((l) => l.cue === "Reason for Visit (Aggregate)") && CLIPS_STD.grocery.clips["f3-03"].some((l) => l.cue === "In the queue") && CLIPS_STD.grocery.clips["f3-05"].some((l) => l.cue === "Deli counter display"), "grocery: the deli counter queue rule, the queue position and the deli counter display are cued to this tour's own tips");
  // 4 Dec 2026: the queue is the deli counter's own, and the reason for visit is what Chloe is there to buy (barbecue meats), so the offer matches it.
  const gs = (k) => CLIPS_STD.grocery.clips[k].map((l) => l.text).join(" ");
  ok(/deli counter queue are waiting for barbecue meats/.test(gs("f2-08")), "grocery: demo 2 plays when the deli counter queue is waiting for barbecue meats");
  ok(/picks barbecue meats/.test(gs("f3-03")) && /deli counter queue/.test(gs("f3-03")) && /barbecue meats, Loyalty Gold/.test(gs("f3-04")), "grocery: Chloe joins the deli counter queue and picks barbecue meats, the reason the campaign targets");
  ok(/ten percent off barbecue meats/.test(gs("f3-01")) && /barbecue meats/.test(gs("f3-05")) && /barbecue meats offer/.test(gs("f3-06")), "grocery: the Gold members offer is about barbecue meats, the reason she gave");
  ok(!/picks deli counter|for the deli counter\b|barbecue shop/i.test(gt), "grocery: the deli counter is never said as a reason for visit");
  ok(CLIPS_STD.grocery.v !== "v1", "grocery: the changed lines are in a new clip version (v1 is immutable once live)");
}
// Banking (3 Dec 2026): every step of the three demos is narrated, in the industry's own word (VOCAB in tour.html: branch, never store), following
// Grace and the home loan check-up campaign; no interest rate, no promise of approval, nothing that reads as financial advice.
if (CLIPS_STD.banking) {
  const bk = Object.keys(CLIPS_STD.banking.clips), bl = Object.values(CLIPS_STD.banking.clips).flat(), bt = bl.map((l) => l.text).join("\n");
  ok(JSON.stringify(bk) === JSON.stringify(Object.keys(CLIPS_STD.telco.clips)), "banking: every step of all three demos is narrated (" + bk.length + " steps)");
  ok(/\bbranch(es)?\b/.test(bt) && !/\bstores?\b/i.test(bt), "banking: the narration says branch, never store: " + (bt.match(/.*\bstores?\b.*/i) || [""])[0]);
  ok(!/wrenfield|\bbank\b/i.test(bt), "banking: no line says the demo brand, or names the bank");
  ok(/\bGrace\b/.test(bt) && /home loan check-up/i.test(bt) && /personalisation/.test(bt), "banking: it follows Grace and the home loan check-up campaign; personalisation with an S");
  ok(!/\binterest\b|\brates?\b|\bAPR\b|%|per ?cent\s+(a|per)\s+year|approv|guarantee|eligib|pre-?qualif|borrow up to|you (should|could save)|save (money|thousands)|best (deal|loan|rate)|advice|advis/i.test(bt), "banking: no rate, no promise of approval, nothing that reads as advice: " + (bt.match(/.*(\binterest\b|\brates?\b|approv|guarantee|eligib|advice|advis).*/i) || [""])[0]);
  ok(!bl.some((l) => /\d/.test(l.text)), "banking: numbers are written as they are spoken");
  ok(CLIPS_STD.banking.clips["f3-05"].some((l) => l.cue === "Service desk display") && CLIPS_STD.banking.clips["f2-08"].some((l) => l.cue === "Reason for Visit (Aggregate)"), "banking: the service desk display and the home loan enquiry rule are cued to this tour's own tips");
}
// Variable Store Segments (4 Dec 2026): set by store staff, or automatically by the retailer's own internal agents. In every narrated industry the
// Store Segments, Store Details and "Suppress when ..." steps (f2-04, f2-05, f2-07) say both; so do the tour's own tips and captions, while the
// product's own Company Settings > Store Segments text is unchanged. No product, model or vendor is named.
for (const [ind, set] of lines) {
  for (const k of ["f2-04", "f2-05", "f2-07"]) {
    const t = (set.clips[k] || []).map((l) => l.text).join(" ");
    ok(/\b(store|venue|restaurant|branch) staff\b/i.test(t) && /\binternal agents?\b/.test(t), `${ind} ${k}: the variable segment narration says both store staff and internal agents: ${t}`);
  }
}
{ const seg = src.slice(src.indexOf('{ t:"Create your store segments"'), src.indexOf('{ t:"Respond to who\'s in store"'));
  ok(seg.length > 0 && (seg.match(/internal agents?/g) || []).length >= 5 && !/store managers? (control|switch)/i.test(seg), "tour.html: the Variable Store Segments tips and captions say store staff or internal agents, never store managers alone");
  ok(!/\b(Claude|Anthropic|OpenAI|GPT|Gemini|Copilot|Agentforce)\b/.test(seg), "tour.html: the internal agents are not named as a product, model or vendor");
  ok(src.includes("<b>Variable Store Segments</b> can be controlled by Store Managers whereas <b>Fixed Store Segments</b> can only be viewed and updated by HQ Admin."), "tour.html: the product's own Company Settings > Store Segments text is unchanged"); }
console.log(`tour-vo-std: ${checks} static checks passed`);

// Browser checks.
if (process.env.BUILD_SESSION_FAST === "1") { console.log("tour-vo-std: browser checks NOT RUN here (train-only for a build session: BUILD_SESSION_FAST=1); the train runs them"); process.exit(0); }
let chromium;
try { ({ chromium } = require("playwright")); } catch { console.log("tour-vo-std: playwright not installed here; browser checks skipped"); process.exit(0); }
for (const [ind] of lines) {
  for (const mode of [["off"], ["reload"], ["nav"]].concat(process.env.TOUR_VO_FULL ? [["full", "0"], ["full", "1"], ["full", "2"]] : [])) {
    const r = spawnSync("node", [path.join(tools, "votest.js"), ...mode], { env: { ...process.env, IND: ind, MOTION: mode[0] === "full" ? "normal" : process.env.MOTION, PORT: String(8900 + Math.floor(Math.random() * 90)) }, encoding: "utf8", timeout: 20 * 60 * 1000 });
    assert.strictEqual(r.status, 0, `votest.js ${ind} ${mode.join(" ")}:\n${r.stdout}${r.stderr}`);
    console.log(`tour-vo-std: votest ${ind} ${mode.join(" ")} passed`);
  }
}
const browser = await chromium.launch();
try {
  const lead = () => localStorage.setItem("ph_lead", JSON.stringify({ name: "Sam", company: "Kestrel Test Co", email: "s@kestrel.example" }));
  // A preview (githack, no tour.php): with the sound on, the clips come from the .b64 text on the commit the page came from and play as blob URLs.
  for (const [ind, set] of lines) {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
    const reqs = [], played = [];
    p.on("request", (q) => reqs.push(q.url()));
    const sha = "0123456789abcdef0123456789abcdef01234567", base = `https://rawcdn.githack.com/offline2online/rob_ph_demos/${sha}/`;
    await p.route("**/*", (r) => {
      const u = r.request().url();
      if (u.startsWith(base + "ph-website/snippets/ph-industry-enhancements/tour/tour.html")) return r.fulfill({ contentType: "text/html", body: src });
      const m = u.match(new RegExp(`^${base.replace(/[.?]/g, "\\$&")}ph-website/tour-assets/std-tour/${ind}/${set.v}/(vo/[\\w.-]+\\.mp3)\\.b64$`));
      if (m) { const f = path.join(here, "..", "tour-assets", "std-tour", ind, set.v, m[1] + ".b64"); return fs.existsSync(f) ? r.fulfill({ contentType: "text/plain", body: fs.readFileSync(f, "utf8") }) : r.fulfill({ status: 404, body: "" }); }
      return r.abort();
    });
    await p.addInitScript(lead);
    await p.addInitScript(() => { const op = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { (window.__played = window.__played || []).push(this.src); return op.call(this); }; });
    await p.goto(base + `ph-website/snippets/ph-industry-enhancements/tour/tour.html?ind=${ind}&embed=1`);
    await p.waitForSelector("#start", { state: "visible" });
    ok(await p.evaluate(() => !document.getElementById("vogrp").hidden && document.getElementById("vo").getAttribute("aria-pressed") === "false"), `${ind} preview: the speaker is shown, off by default`);
    await p.click("#start"); await p.waitForTimeout(3600);
    ok(!reqs.some((u) => /\/tour-assets\/std-tour\//.test(u) || /\/assets\/v\d+\/vo\//.test(u)), `${ind} preview: with the sound off no clip is requested`);
    await p.click("#vo");
    await p.waitForFunction(() => (window.__played || []).some((u) => u.startsWith("blob:")), null, { timeout: 8000 });
    // A returning visitor with the sound on: the very first line plays (the page waits for its .b64 instead of skipping it).
    await p.evaluate(() => { window.PH_TOUR_VO_DEBUG = true; });
    await p.reload(); await p.waitForSelector("#start", { state: "visible" });
    await p.evaluate(() => { window.PH_TOUR_VO_DEBUG = true; window.__voLog = []; });
    await p.click("#start");
    await p.waitForFunction(() => (window.__voLog || []).some((l) => l.ev === "playing" && l.k === "f1-01" && l.j === 0), null, { timeout: 8000 });
    ok(!(await p.evaluate(() => (window.__voLog || []).some((l) => l.ev === "ended" && l.k === "f1-01" && l.j === 0 && !(window.__voLog || []).some((x) => x.ev === "playing" && x.k === "f1-01" && x.j === 0 && x.t <= l.t)))), `${ind} preview: the first line is played, not skipped`);
    const b64 = reqs.filter((u) => /\.mp3\.b64$/.test(u));
    ok(b64.length > 0 && b64.every((u) => u.startsWith(base + `ph-website/tour-assets/std-tour/${ind}/${set.v}/vo/`)), `${ind} preview: clips are fetched as .b64 from the commit the page came from: ${b64[0]}`);
    ok(!reqs.some((u) => /raw\.githubusercontent\.com/.test(u)), `${ind} preview: nothing is fetched from main when the commit is known`);
    await p.close();
  }
  // Industries without clips stay silent: no speaker, no hint, Start starts at once.
  for (const ind of STD.filter((i) => !CLIPS_STD[i])) {
    const p = await browser.newPage({ viewport: { width: 1160, height: 900 } });
    await p.route("**/*", (r) => r.request().url().startsWith("http://x.test/") ? r.fulfill({ contentType: "text/html", body: src }) : r.abort());
    await p.addInitScript(lead);
    await p.goto(`http://x.test/industries/${ind}/tour/?embed=1`); await p.waitForSelector("#start", { state: "visible" });
    await p.click("#start");
    const s = await p.evaluate(() => ({ vo: !document.getElementById("vogrp").hidden, hint: document.querySelectorAll("#vohint").length, step: [...document.querySelectorAll("#dots .dot")].findIndex((d) => d.getAttribute("aria-current") === "true") }));
    ok(!s.vo && !s.hint && s.step === 0, `${ind}: no clips yet, so no speaker and no hint: ` + JSON.stringify(s));
    await p.close();
  }
} finally { await browser.close(); }
console.log(`tour-vo-std: all ${checks} checks passed`);
