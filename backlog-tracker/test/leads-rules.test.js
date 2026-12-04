// Security rules for Promote › Leads' priority within a lane (../firestore.rules,
// isLead → `rank`), run inside the Firestore emulator by `npm run test:rules`,
// in the style of whiteboard-rules.test.js. The wider lead rules are covered in
// firestore-rules.test.js.
const fs = require("fs");
const path = require("path");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, getDoc, setDoc, updateDoc, writeBatch, deleteField } = require("firebase/firestore");

const RULES = fs.readFileSync(path.join(__dirname, "..", "firestore.rules"), "utf8");
const MEMBER = { uid: "member", claims: { email: "sam@ph.example", email_verified: true } };
const VIEWER = { uid: "viewer", claims: { email: "kit@ph.example", email_verified: true } };
const ADMIN = { uid: "admin", claims: { email: "ada@ph.example", email_verified: true } };
const AUTOMATION = { uid: "automation", claims: { email: "board-automation@backlog-tracker-e4ed2.firebaseapp.com", email_verified: true } };
const LEAD = { company: { name: "Acme Retail", website: "https://acme.example", industry: "Grocery", countries: ["UK"], storeCount: 120 }, contacts: [], stage: "lead", source: "Manual", assignee: "", customerAccount: null };

let env;
const results = [];
const as = (user) => (user ? env.authenticatedContext(user.uid, user.claims) : env.unauthenticatedContext()).firestore();

async function reset() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, "consoleUsers/sam@ph.example"), { email: "sam@ph.example", role: "editor" });
    await setDoc(doc(db, "consoleUsers/kit@ph.example"), { email: "kit@ph.example", role: "viewer" });
    await setDoc(doc(db, "consoleUsers/ada@ph.example"), { email: "ada@ph.example", role: "admin" });
    await setDoc(doc(db, "logoBackfills/done1"), { apply: false, status: "done", report: { before: { missing: 1 } } });
    await setDoc(doc(db, "leads/l1"), LEAD);
    await setDoc(doc(db, "leads/l2"), { ...LEAD, rank: 1024 });
    // What the functions add: an agent session logged on the lead, its ACE opportunity, GA4 ids, its funding check.
    await setDoc(doc(db, "leads/l4"), { ...LEAD, stage: "hot-lead", aiSessionIds: ["fund-1"], aceOpportunityId: "O-TEST-1", gaClientIds: [{ clientId: "1.2" }] });
    await setDoc(doc(db, "leadFunding/l4"), { leadId: "l4", catalog: "Sandbox", programs: [], pendingApprovals: 2 });
  });
}
async function check(label, expectation, run) {
  try {
    await reset();
    await (expectation === "allow" ? assertSucceeds(run()) : assertFails(run()));
    results.push({ label, ok: true, expectation });
  } catch (err) { results.push({ label, ok: false, expectation, err: err.message }); }
}

async function main() {
  env = await initializeTestEnvironment({ projectId: "demo-backlog-tracker", firestore: { rules: RULES, host: "127.0.0.1", port: 8080 } });

  await check("An editor's save keeps the Partner Central enrichment the functions wrote", "allow", () => setDoc(doc(as(MEMBER), "leads/l1"), { ...LEAD, partnerCentral: { status: "done", catalog: "Sandbox", insights: { leadReadiness: "High" } } }));
  await check("partnerCentral must be a map", "deny", () => updateDoc(doc(as(MEMBER), "leads/l1"), { partnerCentral: "done" }));
  await check("An editor can set a lead's priority in its lane", "allow", () => updateDoc(doc(as(MEMBER), "leads/l1"), { rank: 1536.5 }));
  await check("A lead's priority must be a number", "deny", () => updateDoc(doc(as(MEMBER), "leads/l1"), { rank: "top" }));
  await check("An editor can clear a lead's priority", "allow", () => updateDoc(doc(as(MEMBER), "leads/l2"), { rank: deleteField() }));
  await check("A drop renumbers the lane in one batch", "allow", () => {
    const db = as(MEMBER);
    const b = writeBatch(db);
    b.update(doc(db, "leads/l1"), { rank: 1024 });
    b.update(doc(db, "leads/l2"), { rank: 2048, stage: "hot-lead" });
    return b.commit();
  });
  await check("A new lead may be created with a priority", "allow", () => setDoc(doc(as(MEMBER), "leads/l3"), { ...LEAD, rank: 0 }));
  // O37hnP69Cnn8N32HpHot: the AWS funding check is the function's alone; the lead stays editable after it.
  await check("An editor can still edit a lead the Partner Central agent logged a session on", "allow", () => updateDoc(doc(as(MEMBER), "leads/l4"), { stage: "demo" }));
  await check("aiSessionIds must be a list", "deny", () => updateDoc(doc(as(MEMBER), "leads/l1"), { aiSessionIds: "fund-1" }));
  await check("A member can read a lead's AWS funding check", "allow", () => getDoc(doc(as(VIEWER), "leadFunding/l4")));
  await check("No browser can write a lead's AWS funding check", "deny", () => setDoc(doc(as(MEMBER), "leadFunding/l4"), { pendingApprovals: 0 }));
  await check("A signed-out visitor can't read a lead's AWS funding check", "deny", () => getDoc(doc(as(null), "leadFunding/l4")));
  await check("A viewer can't reorder a lane", "deny", () => updateDoc(doc(as(VIEWER), "leads/l1"), { rank: 1 }));
  await check("A signed-out visitor can't reorder a lane", "deny", () => updateDoc(doc(as(null), "leads/l1"), { rank: 1 }));
  // 5P5gRTqU6Sw8FchFaClj: a lead's company may carry alternative names and email domains (up to 20 each).
  await check("A lead's company may carry altNames and emailDomains", "allow", () => updateDoc(doc(as(MEMBER), "leads/l1"), { company: { ...LEAD.company, altNames: ["Acme"], emailDomains: ["acme.example"] } }));
  await check("A lead's emailDomains must be a list of at most 20", "deny", () => updateDoc(doc(as(MEMBER), "leads/l1"), { company: { ...LEAD.company, emailDomains: Array.from({ length: 21 }, (_, i) => `d${i}.example`) } }));

  // The Company logo standard's backfill (scripts/logo-backfill.js): an admin or the automation user queues a run; only the function writes its report.
  const RUN = { apply: false, status: "queued", requestedAt: new Date(), requestedByEmail: "board-automation" };
  await check("The board automation user can queue a logo backfill", "allow", () => setDoc(doc(as(AUTOMATION), "logoBackfills/r1"), RUN));
  await check("An admin can queue a logo backfill", "allow", () => setDoc(doc(as(ADMIN), "logoBackfills/r1"), { ...RUN, apply: true }));
  await check("An editor can't queue a logo backfill", "deny", () => setDoc(doc(as(MEMBER), "logoBackfills/r1"), RUN));
  await check("A logo backfill can't be queued with its own report", "deny", () => setDoc(doc(as(AUTOMATION), "logoBackfills/r1"), { ...RUN, report: { after: { complete: 99 } } }));
  await check("A logo backfill can't be queued as done", "deny", () => setDoc(doc(as(AUTOMATION), "logoBackfills/r1"), { ...RUN, status: "done" }));
  await check("No browser can change a logo backfill's report", "deny", () => updateDoc(doc(as(ADMIN), "logoBackfills/done1"), { status: "queued" }));
  await check("A member can read a logo backfill's report", "allow", () => getDoc(doc(as(VIEWER), "logoBackfills/done1")));

  // The walkthrough brand (functions/walkthrough-brand.js): kept on a lead and a TAM record through an editor's save; a release runner queues a run.
  const BRAND = { name: "KFC", website: "https://www.kfc.com", logoRule: 3, logoCheck: {}, logoStatus: { status: "missing", missing: ["light", "dark", "icon"], notes: [] } };
  await check("A lead can carry a walkthrough brand, and an editor's save keeps it", "allow", () => setDoc(doc(as(MEMBER), "leads/l1"), { ...LEAD, walkthroughBrand: BRAND }));
  await check("A lead's walkthrough brand can be removed (null)", "allow", () => updateDoc(doc(as(MEMBER), "leads/l1"), { walkthroughBrand: null }));
  await check("A walkthrough brand's name can be 80 characters at most", "deny", () => updateDoc(doc(as(MEMBER), "leads/l1"), { walkthroughBrand: { ...BRAND, name: "x".repeat(81) } }));
  await check("A walkthrough brand needs a name", "deny", () => updateDoc(doc(as(MEMBER), "leads/l1"), { walkthroughBrand: { ...BRAND, name: "" } }));
  await check("A walkthrough brand is a map, not text", "deny", () => updateDoc(doc(as(MEMBER), "leads/l1"), { walkthroughBrand: "KFC" }));
  await check("A TAM record can carry a walkthrough brand", "allow", () => setDoc(doc(as(MEMBER), "prospects/p1"), { name: "Yum! Brands", country: "United States", walkthroughBrand: BRAND }));
  await check("A TAM record's walkthrough brand name is checked too", "deny", () => setDoc(doc(as(MEMBER), "prospects/p1"), { name: "Yum! Brands", country: "United States", walkthroughBrand: { ...BRAND, name: "y".repeat(81) } }));
  const BRUN = { apply: false, status: "queued", items: [{ collection: "prospects", id: "yumbrands", brand: { name: "KFC" } }], requestedAt: new Date(), requestedByEmail: "board-automation" };
  await check("The board automation user can queue a walkthrough brands run", "allow", () => setDoc(doc(as(AUTOMATION), "walkthroughBrandRuns/r1"), BRUN));
  await check("An editor can't queue a walkthrough brands run", "deny", () => setDoc(doc(as(MEMBER), "walkthroughBrandRuns/r1"), BRUN));
  await check("A walkthrough brands run can't be queued with its own results", "deny", () => setDoc(doc(as(AUTOMATION), "walkthroughBrandRuns/r1"), { ...BRUN, results: [] }));
  await check("A walkthrough brands run can't be queued as done", "deny", () => setDoc(doc(as(ADMIN), "walkthroughBrandRuns/r1"), { ...BRUN, status: "done" }));

  await env.cleanup();
  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? "PASS" : "FAIL"}  [${r.expectation.padEnd(5)}] ${r.label}`);
    if (!r.ok) console.log(`        ${r.err}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} leads rules checks passed`);
  if (failed.length) process.exit(1);
}
main().catch((err) => { console.error(err); process.exit(1); });
