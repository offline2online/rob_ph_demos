// Every delete and remove icon in the console, clicked in Chromium against the REAL public/ files
// (ticket HYNXQVbh0YKAHkSxXGfZ, js/delete-flow.js). For each icon in ICONS, twice:
//   1. the server refuses: an error is shown, the item stays on screen and in the database;
//   2. it works, on a slow server: it asks (or needs a second press), says it is working while the
//      item is still there, then the item leaves the screen without a refresh and its record is gone.
//      By keyboard at 1280 px, by touch at 390 px.
// HELD are the controls that only take something off a form not yet saved. The whiteboard has its own cases.
// Then the ticket cases: why a ticket can't be deleted, Archive, a slow server, offline, a redraw
// under the pointer, and a large board that must answer within 100 ms.
// Run with:  cd backlog-tracker/test && node ui/run-ui.mjs ui/delete-icons.test.mjs
import assert from "node:assert";
import { startHarness, until } from "./harness.mjs";
import { kanbanSeed, ROB } from "./kanban-seed.mjs";
import { retryCase } from "./flaky.mjs";

const t = (ms) => ({ $ts: ms });
const NOW = Date.now(), T0 = NOW - 86400000;
const admin = { email: ROB, role: "admin" };
const P = "p1";
const stamp = { createdAt: t(T0), updatedAt: t(T0) };
const ticket = (title, extra = {}) => ({ projectId: P, title, desc: "Words.", type: "bug", category: "HQ Admin", status: "backlog", boardOwnerEmail: ROB, ...stamp, ...extra });
const notes = (n) => Array.from({ length: n }, (_, i) => ({ author: "dana@ph.example", text: `Comment ${i}`, at: t(T0 + i) }));
const file = { type: "file", name: "notes.pdf", path: "attachments/b1/1-notes.pdf", url: "https://firebasestorage.googleapis.com/v0/b/stub/o/x?alt=media", size: 10, uploadedAt: t(T0) };
const seedOf = (docs, more = {}) => ({ user: admin, docs: { projects: { [P]: { name: "Demo Project", createdAt: t(T0), deployBranch: "deploy/demo", repoFolder: "demo" } }, consoleUsers: { [ROB]: { email: ROB, role: "admin" } }, ...docs }, ...more });
const board = (items, more) => seedOf({ backlogItems: items }, more);

const h = await startHarness();
let failed = 0;
const only = process.env.SCENARIO || "";
// Cases are independent (a browser context each), so POOL of them run side by side; the timed ones run alone.
const POOL = 4, queue = [];
const run = (...args) => { queue.push(() => runCase(...args)); };
async function runCase(id, width, seed, hash, fn) {
  if (only && !only.split("|").some((x) => id.includes(x))) return;
  const label = `${id} @${width}px`;
  try {
    await retryCase({ suite: "delete-icons", id, profile: `${width}px` }, async () => {
      const o = await h.open({ seed: typeof seed === "function" ? seed() : seed, width, height: 900, hash, waitForApp: !hash.startsWith("whiteboard"), contextOptions: { hasTouch: width < 600 } });
      o.page.setDefaultTimeout(12000);
      try {
        await fn(o.page, o);
        // An endpoint this case refuses is reported by Chromium as a console error.
        assert.deepStrictEqual(o.problems.filter((p) => !(o.refusing && /status of 403/.test(p))), [], "page problems");
      } catch (e) { e.message = `${e.message}${o.problems.length ? ` | ${o.problems.join(" | ")}` : ""}`; throw e; }
      finally { await o.close(); }
    });
    console.log(`PASS  ${label}`);
  } catch (e) { failed++; console.log(`FAIL  ${label}: ${e.message}`); }
}

const has = (page, path) => page.evaluate((p) => { const i = p.lastIndexOf("/"); const c = globalThis.__fbStub.cols.get(p.slice(0, i)); return !!c && c.has(p.slice(i + 1)); }, path);
const read = (page, path) => page.evaluate((p) => { const i = p.lastIndexOf("/"); return JSON.parse(JSON.stringify(globalThis.__fbStub.cols.get(p.slice(0, i)).get(p.slice(i + 1)) || null)); }, path);
const refuse = (page, f) => page.evaluate((x) => { globalThis.__FB_FAIL = x; }, f);
// A server that is silent until answer(): what the page shows meanwhile can be read without racing it.
const silent = (page) => refuse(page, { hang: true });
const answer = async (page) => {
  await page.waitForFunction(() => globalThis.__FB_FAIL.release);
  await page.evaluate(() => { const f = globalThis.__FB_FAIL; globalThis.__FB_FAIL = null; f.release(); });
};
const dialogOpen = (page) => page.evaluate(() => !document.getElementById("dialog-backdrop").hidden);
const dialogText = (page) => page.evaluate(() => `${document.getElementById("dialog-title").textContent}: ${document.getElementById("dialog-message").textContent}`);
const kbToast = (page) => page.evaluate(() => { const e = document.getElementById("kb-toast"); return e && !e.hidden ? e.textContent : ""; });
async function press(page, sel, width) {
  const el = page.locator(sel).first();
  await el.waitFor({ state: "visible", timeout: 10000 });
  if (width < 600) { await el.tap(); return; } // (waits for an enabled button by itself; a key press doesn't)
  await until(() => el.isEnabled(), `${sel} to be enabled`);
  // A late redraw (an open ticket reads its child tickets, then draws them again) can replace the button after it got
  // the focus: the key then goes to the page and nothing happens. Press again only when the key never reached the button.
  await until(async () => {
    const focused = await el.evaluate((b) => {
      globalThis.__keyReached = false;
      b.addEventListener("keydown", () => { globalThis.__keyReached = true; }, { once: true });
      b.focus();
      return document.activeElement === b;
    });
    if (!focused) return false;
    await page.keyboard.press("Enter");
    return page.evaluate(() => globalThis.__keyReached);
  }, `the key press to reach ${sel}`);
}
const openTicket = (id = "b1") => async (page) => { await page.locator(`.edit-item-btn[data-id="${id}"]`).first().click(); await page.locator("#ei-title-input").waitFor({ state: "visible" }); };

// sel: the icon. gone: what must leave the screen (default: the icon). path: the record that must go, or
// `check(page, deleted)` when the record stays and loses an entry. confirm: "dialog" (default), "twice"
// (the button asks for a second press), "none" (small and easy to put back). error: "dialog", "toast", or a
// function that reads the message. busy: a function that reads the working message (default: the status line).
// each: runs before every press (a menu to open). http: a control that calls an endpoint instead of Firestore;
// `http.match(url, method)` says which call, `http.answer` is its reply, and `calls()` in check() counts the ones that got through.
const lead = { company: { name: "Acme Retail", website: "https://acme.example", industry: "Grocery", countries: ["United Kingdom"] }, contacts: [{ id: "k1", name: "Jo Bloggs", email: "jo@acme.example" }], stage: "lead", source: "Website form", ...stamp };
const kb = () => kanbanSeed();
const KEY = "PH-19";
const faq = { faqCategories: { fc: { name: "Getting started", order: 0, ...stamp }, fe: { name: "Empty one", order: 1, ...stamp } }, faqArticles: { f1: { title: "Add a display", categoryId: "fc", slug: "add", status: "draft", order: 0, bodyMd: "<p>x</p>", ...stamp } } };
const projectTab = (tab) => async (page) => { await page.locator(".project-options-btn").first().click(); await page.locator(".project-docs-btn").first().click(); await page.locator(`#docs-tabs [data-tab="${tab}"]`).click(); };
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const PROSPECTS = { pa: { name: "Alpha Grocer", country: "United Kingdom", industry: "Grocery", markets: [], vendors: [], campaigns: [], contacts: [], status: "new", leadId: "", ...stamp } };
const COMPANY = { alphagrocer: { name: "Alpha Grocer", people: [{ id: "ceo", name: "Carol Chief", title: "CEO", reportsTo: "" }, { id: "ian", name: "Ian Tech", title: "CIO", reportsTo: "ceo" }], awsTeam: [{ id: "am1", name: "Amy AWS", role: "account-manager", engages: ["ian"], source: "manual" }], documents: [{ id: "d1", title: "Alpha pack", kind: "prospect-pack", version: 1, date: "2026-10-01" }], ...stamp } };
const TEAM = { consoleUsers: { [ROB]: { email: ROB, role: "admin" }, "sam@ph.example": { email: "sam@ph.example", role: "editor", displayName: "Sam Lee", photoUrl: PIXEL } } };
const MAILBOX = { encryptionReady: true, aiReady: true, clientSet: true, clientId: "x", connected: true, connectedEmail: "support@ph.example", connectionError: "", lastSyncAt: new Date(NOW).toISOString(), lastSyncOk: true, lastSyncError: "", redirectUri: "https://console.example/cb", settings: { autoReply: false, autoReplyThreshold: 0.8, escalationAssignee: "", signature: "", fromName: "PH Support", vipDomains: [], importDays: 7 } };
const openCompany = (tab) => async (page) => { await page.locator('#prospects-grid .ag-row[row-id="pa"] [col-id="name"] button.prospect-name-btn').click(); await page.locator(`#pd-tab-${tab}`).click(); };
const manageSam = async (page) => { await page.locator('.um-manage[data-manage="sam@ph.example"]').waitFor({ state: "attached" }); await page.evaluate(() => document.querySelector('.um-manage[data-manage="sam@ph.example"]').click()); };
const brandMsg = (page) => page.locator("#lead-sum-body [data-brand-msg]").textContent();
const closeNote = (re) => async (page) => { await until(async () => (await dialogOpen(page)) && re.test(await dialogText(page)), "what was disconnected"); await page.locator("#dialog-ok").click(); };
const openRoutineBox = async (page) => { await page.evaluate(() => { for (let e = document.getElementById("docs-routine-clear"); e; e = e.parentElement) if (e.tagName === "DETAILS") e.open = true; }); };
const statusLine = (page) => page.evaluate(() => { const e = document.getElementById("delete-status"); return e && !e.hidden ? e.textContent : ""; });
const ICONS = [
  { name: "Agent Board: bin on a card", seed: board({ b1: ticket("Purple widget") }), sel: '.delete-btn[data-id="b1"]', gone: '.card[data-id="b1"]', path: "backlogItems/b1" },
  { name: "Agent Board: bin in an open ticket", seed: board({ b1: ticket("Purple widget") }), before: openTicket(), sel: "#ei-delete", gone: '.card[data-id="b1"], #ei-backdrop:not([hidden])', path: "backlogItems/b1" },
  { name: "Agent Board: open ticket with 45 comments", seed: board({ b1: ticket("Purple widget", { notes: notes(45) }) }), before: openTicket(), sel: "#ei-delete", gone: '.card[data-id="b1"], #ei-backdrop:not([hidden])', path: "backlogItems/b1" },
  { name: "Agent Board: bulk delete", seed: board({ b1: ticket("One"), b2: ticket("Two"), b3: ticket("Three") }), before: async (page) => { for (const id of ["b1", "b2"]) await page.locator(`.card-select-cb[data-id="${id}"]`).check(); await page.locator('.backlog-bulk-delete-btn:has-text("Delete 2")').waitFor(); }, sel: ".backlog-bulk-delete-btn", gone: '.card[data-id="b1"], .card[data-id="b2"]', path: ["backlogItems/b1", "backlogItems/b2"], keeps: "backlogItems/b3" },
  { name: "Ticket: attachment", seed: board({ b1: ticket("Purple widget", { attachments: [file] }) }), before: openTicket(), sel: ".ei-attachment-remove-btn", check: async (page) => (await read(page, "backlogItems/b1")).attachments.length === 0 },
  { name: "Ticket: dependency", seed: board({ b1: ticket("Purple widget", { dependsOnItemIds: ["b2", "b3"] }), b2: ticket("First"), b3: ticket("Also") }), before: openTicket(), sel: '.ei-dep-remove[data-dep-id="b2"]', confirm: "none", check: async (page) => (await read(page, "backlogItems/b1")).dependsOnItemIds.join() === "b3" },
  { name: "Project page: document", seed: seedOf({ projectDocs: { d1: { projectId: P, name: "Checklist", contentMd: "x", ...stamp } } }), before: projectTab("documents"), sel: '.doc-delete-btn[data-id="d1"]', path: "projectDocs/d1" },
  { name: "Project page: interface", seed: seedOf({ projects: { [P]: { name: "Demo Project", createdAt: t(T0) }, p2: { name: "Other", createdAt: t(T0) } }, interfaces: { i1: { name: "Contract", projectIds: [P, "p2"], contentMd: "x", ...stamp } } }), before: projectTab("interfaces"), sel: '.interface-delete-btn[data-id="i1"]', path: "interfaces/i1" },
  { name: "Concepts: bin on a card", seed: seedOf({ concepts: { c1: { name: "Alpha", status: "active", ...stamp } } }), hash: "#concept-incubator", sel: '.concept-delete-icon-btn[data-id="c1"]', path: "concepts/c1" },
  { name: "Concepts: open concept", seed: seedOf({ concepts: { c1: { name: "Alpha", status: "active", ...stamp } } }), hash: "#concept-c1", sel: "#concept-delete-btn", path: "concepts/c1" },
  { name: "Staff Kanban: ticket", seed: kb, hash: `#staff-kanban/ticket/${KEY}`, sel: "#f-delete", gone: "#task-backdrop:not([hidden])", path: `kanbanTasks/${KEY}`, error: "toast" },
  { name: "Staff Kanban: comment", seed: kb, hash: `#staff-kanban/ticket/${KEY}`, menu: '[data-comment-menu="c0"]', sel: '[data-comment-delete="c0"]', gone: '#f-comments [data-comment="c0"]', path: `kanbanTasks/${KEY}/comments/c0`, error: "toast" },
  { name: "Staff Kanban: attachment, then Save", seed: () => { const s = kb(); s.docs.kanbanTasks[KEY].attachments = [{ name: "a.pdf", path: "kanban/a.pdf", url: "https://firebasestorage.googleapis.com/v0/b/stub/o/a?alt=media", size: 3, type: "application/pdf" }]; return s; }, hash: `#staff-kanban/ticket/${KEY}`, sel: "[data-rm-att]", confirm: "none", thenSave: "#f-save", check: async (page) => (await read(page, `kanbanTasks/${KEY}`)).attachments.length === 0 },
  { name: "Leads: bin in the summary", seed: seedOf({ leads: { acme: lead } }), hash: "#promote/leads", before: async (page) => { await page.locator('.lead-card[data-lead-id="acme"]').first().click(); }, sel: "#lead-sum-delete", gone: '.lead-card[data-lead-id="acme"]', confirm: "twice", path: "leads/acme" },
  { name: "Leads: bin in the form", seed: seedOf({ leads: { acme: lead } }), hash: "#promote/leads", before: async (page) => { await page.locator('.lead-card[data-lead-id="acme"]').first().click(); await page.locator("#lead-sum-edit").click(); }, sel: "#lead-delete", gone: '.lead-card[data-lead-id="acme"]', confirm: "twice", path: "leads/acme" },
  { name: "Help centre: article in the list", seed: seedOf(faq), hash: "#faq-management", sel: '.faq-article-row[data-id="f1"] .faq-article-delete', path: "faqArticles/f1", also: "faqDeletedArticles/f1" },
  { name: "Help centre: open article", seed: seedOf(faq), hash: "#faq-article/f1", sel: "#fa-delete", gone: '.faq-article-row[data-id="f1"]', elsewhere: true, path: "faqArticles/f1", also: "faqDeletedArticles/f1" },
  { name: "Help centre: category", seed: seedOf(faq), hash: "#faq-management", before: async (page) => { const cat = page.locator('[data-node="category"][data-category="fe"]').first(); if (!(await cat.count())) await page.locator('[data-node="program"]').first().click(); await cat.click(); await page.locator("#faq-cat-edit-toggle").click(); }, sel: "#faq-cat-edit-delete-btn", path: "faqCategories/fe", also: "faqDeletedCategories/fe" },
  { name: "Documentation: section", seed: seedOf({ docCategories: { s1: { name: "Empty section", icon: "folder", order: 0 }, s2: { name: "Other", icon: "folder", order: 1 } }, docArticles: {} }), hash: "#documentation", before: async (page) => { await page.locator('[data-doc-cat="s1"]').first().click(); }, sel: "#doc-cat-delete-btn", gone: '[data-doc-cat="s1"]', path: "docCategories/s1" },
  { name: "Skills: bin on a skill", seed: seedOf({ skills: { k1: { name: "Deploy", slug: "deploy", summary: "x", files: [{ path: "SKILL.md", content: "x" }], ...stamp } } }), hash: "#skills", sel: '.skill-delete-btn[data-id="k1"]', path: "skills/k1" },
  { name: "Settings: role", seed: seedOf({ roles: { r1: { name: "Admin" }, r2: { name: "Temp", permissions: {} } } }), hash: "#settings/user-management/roles", sel: '.role-delete[data-role-id="r2"]', path: "roles/r2", wide: true },
  { name: "Settings: user", seed: seedOf({ consoleUsers: { [ROB]: { email: ROB, role: "admin" }, "sam@ph.example": { email: "sam@ph.example", role: "editor", displayName: "Sam Lee" } } }), hash: "#settings/user-management/users", before: async (page) => { await page.locator('.um-manage[data-manage="sam@ph.example"]').waitFor({ state: "attached" }); await page.evaluate(() => document.querySelector('.um-manage[data-manage="sam@ph.example"]').click()); }, sel: "#um-manage-remove", path: "consoleUsers/sam@ph.example" },
  { name: "Settings: project in a release group", seed: seedOf({ projects: { [P]: { name: "Demo Project", createdAt: t(T0), releaseGroupId: "g1" } }, releaseGroups: { g1: { name: "Group", deployBranch: "deploy/group", projectIds: [P], createdAt: t(T0) } } }), hash: "#settings/projects", sel: ".release-group-remove-btn", confirm: "none", check: async (page) => (await read(page, "releaseGroups/g1")).projectIds.length === 0 },
  { name: "Staff Kanban: child ticket of an epic", seed: () => { const s = kb(); s.docs.kanbanTasks[KEY] = { ...s.docs.kanbanTasks[KEY], type: "epic", epic: "" }; s.docs.kanbanTasks["PH-36"].epic = KEY; if (s.docs.kanbanCards) { s.docs.kanbanCards[KEY] = { ...s.docs.kanbanCards[KEY], type: "epic", epic: "" }; s.docs.kanbanCards["PH-36"].epic = KEY; } return s; }, hash: `#staff-kanban/ticket/${KEY}`, sel: '[data-unlink-child="PH-36"]', confirm: "none", error: "toast", check: async (page) => (await read(page, "kanbanTasks/PH-36")).epic === "" },
  { name: "Prospects: contact", seed: seedOf({ prospects: PROSPECTS, prospectContacts: { k1: { name: "Jo Bloggs", role: "CMO", companyName: "Alpha Grocer", prospectId: "pa", companyKey: "alphagrocer", linkedinUrl: "", email: "", notes: "", source: "Manual", removed: false, ...stamp } } }), hash: "#promote/prospects", before: async (page) => { await openCompany("contacts")(page); await page.locator('#prospect-detail [data-act="contact-open"]').click(); }, sel: "#pct-remove", confirm: "twice", check: async (page) => (await read(page, "prospectContacts/k1")).removed === true },
  ...[["person", "org", "people", "ian"], ["aws", "aws", "awsTeam", "am1"], ["doc", "docs", "documents", "d1"]].map(([kind, tab, list, id]) => ({ name: `Prospects: ${{ person: "person in the org chart", aws: "AWS contact", doc: "document" }[kind]}`, seed: seedOf({ prospects: PROSPECTS, prospectCompanies: COMPANY }), hash: "#promote/prospects", before: async (page) => { await openCompany(tab)(page); await page.locator(`#prospect-detail [data-act="edit"][data-kind="${kind}"][data-id="${id}"]`).first().click(); }, sel: '#prospect-detail [data-act="remove"]', gone: `#prospect-detail [data-act="remove"]`, confirm: "twice", check: async (page) => { const d = await read(page, "prospectCompanies/alphagrocer"); assert.strictEqual(d.people.length + d.awsTeam.length + d.documents.length, d[list].some((x) => x.id === id) ? 4 : 3, "only that one goes"); return !d[list].some((x) => x.id === id); } })),
  { name: "Leads: walkthrough brand", seed: seedOf({ leads: { acme: { ...lead, walkthroughBrand: { name: "BrandCo", website: "https://brand.example", logoRule: 3, logoStatus: { status: "partial", missing: [], notes: [] } } } } }), hash: "#promote/leads", before: async (page) => { await page.locator('.lead-card[data-lead-id="acme"]').first().click(); }, sel: '#lead-sum-body [data-brand-act="remove"]', elsewhere: true, stays: true, confirm: "twice", error: brandMsg, busy: brandMsg, http: { match: (u) => u.pathname === "/leadEnrich/v1/brand" }, check: async (page, calls) => calls() > 0 },
  { name: "Leads: document on an ACE opportunity", seed: seedOf({ leads: {} }, { aceOpportunities: [{ id: "O1", name: "Pilot", customer: "Acme Retail", stage: "Qualified", reviewStatus: "Approved", score: 60 }] }), hash: "#promote/leads", before: async (page) => {
    await page.evaluate(() => { (globalThis.__fbStub.uploads ||= {})["ace/O1/1-proposal.pdf"] = { size: 10, contentType: "application/pdf", url: "https://firebasestorage.googleapis.com/v0/b/stub/o/x?alt=media" }; });
    await page.locator('#ace-grid .ag-row[row-id="O1"] [col-id="name"] button').first().click();
  }, sel: ".ace-dlg-doc-remove", confirm: "twice", check: async (page) => page.evaluate(() => !globalThis.__fbStub.uploads["ace/O1/1-proposal.pdf"]) },
  { name: "License Manager: link to a company", seed: seedOf({ prospects: PROSPECTS, licences: { ag: { agreementId: "ag", awsAccountId: "123456789012", status: "ACTIVE" } }, licenceTerms: { l1: { licenceArn: "arn:aws:license-manager::1:license:l1", licenceName: "PH", recipientAccountId: "123456789012", status: "AVAILABLE", licenceType: "Paid", validityEnd: "2099-12-01T00:00:00Z", entitlements: [] } }, awsAccounts: { 123456789012: { accountId: "123456789012", companyName: "", prospectId: "pa", leadId: "" } } }), hash: "#promote/license-manager", before: async (page) => { await page.locator('[data-act="expand"][data-row="acct:123456789012"]').first().click(); }, sel: ".licences-unlink", confirm: "none", http: { match: (u) => u.pathname === "/partnerCentral/v1/licences/account" }, check: async (page, calls) => calls() > 0 },
  { name: "Support test lab: case", seed: seedOf({ supportEvalCases: { c1: { subject: "Displays", text: "How do I add a display?", expect: "none", articleIds: [], source: "manual", ...stamp } } }, { supportStatus: MAILBOX }), hash: "#support/lab/case/c1", sel: '[data-lab-act="delete-case"]', http: { match: (u) => u.pathname === "/supportMail/v1/lab/cases/c1/delete" }, check: async (page, calls) => calls() > 0 },
  { name: "Settings: support mailbox", seed: seedOf({}, { supportStatus: MAILBOX }), hash: "#settings/support", sel: '[data-ss-act="disconnect"]', elsewhere: true, stays: true, http: { match: (u) => u.pathname === "/supportMail/v1/disconnect" }, check: async (page, calls) => calls() > 0 },
  { name: "Settings: personal Routine", seed: seedOf({}, { routineBinding: { hasRoutineBinding: true } }), hash: "#settings/routine", sel: "#routine-binding-clear", http: { match: (u, m) => u.pathname === "/mcp/me/routine-binding" && m === "POST" }, check: async (page, calls) => calls() > 0 },
  { name: "Settings: a connected agent", seed: seedOf({}), hash: "#settings/integrations", before: async (page) => { await page.locator("#mcp-refresh-connections").click(); }, sel: '[data-mcp-disconnect="cl1"]', confirm: "none", then: closeNote(/Disconnected 1 agent token/), http: { match: (u) => u.pathname === "/mcp/me/connections", answer: (m, done) => (m === "POST" ? { revoked: 1 } : { clients: done ? [] : [{ clientId: "cl1", clientName: "Claude" }] }), only: "POST" }, check: async (page, calls) => calls() > 0 },
  { name: "Settings: a user's agents", seed: seedOf(TEAM), hash: "#settings/user-management/users", before: manageSam, sel: "[data-team-revoke]", elsewhere: true, stays: true, confirm: "none", then: closeNote(/Disconnected 1 agent token/), http: { match: (u) => u.pathname === "/mcp/me/connections", answer: (m) => (m === "POST" ? { revoked: 1 } : { clients: [] }), only: "POST" }, check: async (page, calls) => calls() > 0 },
  { name: "Settings: a user's photo", seed: seedOf(TEAM), hash: "#settings/user-management/users", before: manageSam, sel: "[data-team-photo-clear]", elsewhere: true, stays: true, check: async (page) => (await read(page, "consoleUsers/sam@ph.example")).photoUrl === "" && page.evaluate(() => (globalThis.__fbStub.deleted || []).includes("avatars/sam@ph.example.jpg")) },
  { name: "Profile menu: my photo", seed: seedOf({ consoleUsers: { [ROB]: { email: ROB, role: "admin", photoUrl: PIXEL } } }), each: async (page) => { if (!(await page.locator("#profile-photo-remove").isVisible())) await page.locator("#profile-btn").click(); }, sel: "#profile-photo-remove", elsewhere: true, check: async (page) => (await read(page, `consoleUsers/${ROB}`)).photoUrl === "" && page.evaluate((e) => (globalThis.__fbStub.deleted || []).includes(`avatars/${e}.jpg`), ROB) },
  { name: "Settings: Media Studio key", seed: seedOf({}, { mediaKeys: { encryptionReady: true, providers: [{ id: "openai", label: "OpenAI", set: true, readable: true, hint: "…1234" }] } }), hash: "#settings/integrations", sel: '[data-media-key="openai"] [data-media-key-act="remove-key"]', elsewhere: true, stays: true, http: { match: (u, m) => u.pathname === "/mediaKeys/v1/keys/openai" && m === "DELETE" }, check: async (page, calls) => calls() > 0 },
  { name: "Project page: project Routine", seed: seedOf({ projects: { [P]: { name: "Demo Project", createdAt: t(T0), routineBoundAt: t(T0) } }, projectRoutineBindings: { [P]: { fireUrl: "https://api.anthropic.com/x", token: "x", boundAt: t(T0) } } }), before: async (page) => { await page.locator(".project-options-btn").first().click(); await page.locator(".project-docs-btn").first().click(); await openRoutineBox(page); }, sel: "#docs-routine-clear", elsewhere: true, stays: true, path: `projectRoutineBindings/${P}` },
];

for (const icon of ICONS) for (const width of [1280, 390]) {
  if (icon.wide && width < 600) continue;
  run(icon.name, width, icon.seed, icon.hash || "#board", async (page, o) => {
    let through = 0, refusing = false, release;
    const released = new Promise((r) => { release = r; });
    const calls = () => through;
    if (icon.http) await page.route((u) => icon.http.match(u, "") || icon.http.match(u, "POST") || icon.http.match(u, "DELETE"), async (route) => {
      const m = route.request().method();
      if (!icon.http.match(new URL(route.request().url()), m) || (icon.http.only && icon.http.only !== m)) return icon.http.answer ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(icon.http.answer(m, through > 0)) }) : route.fallback();
      if (refusing) return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "You don't have permission to do this." }) });
      await released;
      through++;
      return icon.http.answer ? route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(icon.http.answer(m, true)) }) : route.fallback();
    });
    const paths = [].concat(icon.path || []), gone = icon.gone || icon.sel;
    const done = async () => (icon.check ? icon.check(page, calls) : (await Promise.all(paths.map((p) => has(page, p)))).every((x) => !x));
    if (icon.before) await icon.before(page);
    const go = async () => {
      if (icon.each) await icon.each(page);
      if (icon.menu) await press(page, icon.menu, width);
      await press(page, icon.sel, width);
      if (icon.confirm === "twice") { assert.ok(!(await done()), "one press never deletes"); await press(page, icon.sel, width); }
      else if (icon.confirm !== "none") {
        await until(() => dialogOpen(page), "a confirmation");
        assert.ok(!(await done()), "nothing is deleted before the answer");
        if (width < 600) await page.locator("#dialog-ok").tap(); else await page.keyboard.press("Enter");
      }
    };
    if (icon.thenSave) { // held in the open ticket until Save, like its other fields: nothing to refuse
      await go();
      assert.strictEqual(await page.locator(icon.sel).count(), 0, "it leaves the list at once");
      await press(page, icon.thenSave, width);
      await until(done, "the record to go");
      return;
    }
    // 1. Refused by the server.
    refusing = o.refusing = true;
    await refuse(page, { path: "", code: "permission-denied" });
    await go();
    if (icon.error === "toast") await until(async () => /wasn't (deleted|removed): you don't have permission/.test(await kbToast(page)), "the error");
    else if (icon.error) await until(async () => /permission/.test(await icon.error(page)), "the error");
    else {
      await until(async () => (await dialogOpen(page)) && /permission/.test(await dialogText(page)), "the error");
      await page.locator("#dialog-ok").click();
    }
    assert.ok(!(await done()), "a refused delete deletes nothing");
    for (const one of gone.split(", ")) if (!icon.elsewhere) assert.ok(await page.locator(one).count(), `still on screen after a refusal: ${one}`);
    // 2. It works.
    refusing = false;
    if (icon.http) await refuse(page, null); else await silent(page);
    await go();
    const working = icon.busy || (icon.error === "toast" ? kbToast : statusLine);
    await until(async () => /ing\b.*…/.test(await working(page)), "it to say that it is working");
    assert.ok(!(await done()), "it says so before the server has answered");
    for (const one of gone.split(", ")) if (!icon.elsewhere) assert.ok(await page.locator(one).count(), `on screen until the server has answered: ${one}`);
    if (icon.http) release(); else await answer(page);
    await until(done, "the record to go");
    if (icon.then) await icon.then(page);
    if (!icon.stays) await until(async () => (await page.locator(gone).filter({ visible: true }).count()) === 0, `${gone} to leave the screen`);
    if (icon.keeps) assert.ok(await has(page, icon.keeps), "nothing else was deleted");
    if (icon.also) assert.ok(await has(page, icon.also), "its tombstone is written with it");
    assert.ok(!(await dialogOpen(page)), "no error afterwards");
  });
}

// ── Why a ticket can't be deleted ────────────────────────────────────────
const building = { notifyRoutine: { status: "in-progress", firedAt: t(NOW - 60000), sentItemIds: ["b1"] } };
const withProject = (items, project, more) => { const s = board(items, more); s.docs.projects[P] = { ...s.docs.projects[P], ...project }; return s; };
const refusals = [
  ["sent to be built", withProject({ b1: ticket("Purple widget") }, building), /is being built.*Wait for the build to finish/],
  ["built and about to land", board({ b1: ticket("Purple widget", { patchReady: true }) }), /is being built/],
  ["its session still reporting in", board({ b1: ticket("Purple widget", { buildAttemptId: "a1", lastFire: { at: t(NOW - 60000), status: "started", buildAttemptId: "a1" }, buildSession: { attemptId: "a1", phase: "building", heartbeatAt: t(NOW - 30000) } }) }), /is being built/],
];
for (const [name, seed, why] of refusals) for (const width of [1280, 390]) run(`Refused: ${name}`, width, seed, "#board", async (page) => {
  await press(page, '.delete-btn[data-id="b1"]', width);
  await until(() => dialogOpen(page), "the reason");
  assert.match(await dialogText(page), why);
  assert.ok(await page.locator("#dialog-cancel").isHidden(), "no Archive while it is being built");
  await page.locator("#dialog-ok").click();
  assert.ok(await has(page, "backlogItems/b1"));
});
run("Refused: on a release", 1280, board({ b1: ticket("Purple widget", { status: "ready-for-testing" }) }), "#board", async (page) => {
  await openTicket()(page);
  await press(page, "#ei-delete", 1280);
  await until(() => dialogOpen(page), "the reason");
  assert.match(await dialogText(page), /is on a release.*Failed testing/);
  assert.ok(await has(page, "backlogItems/b1"));
});
run("Shipped: Archive instead", 390, board({ b1: ticket("Purple widget", { status: "published-live" }) }), "#board", async (page) => {
  await openTicket()(page);
  await press(page, "#ei-delete", 390);
  await until(() => dialogOpen(page), "the reason");
  assert.match(await dialogText(page), /has shipped.*archive it instead/);
  await page.locator("#dialog-ok").tap();
  await until(async () => (await read(page, "backlogItems/b1")).status === "archived", "archived");
  await until(() => page.locator("#ei-backdrop").isHidden(), "the ticket closes");
});
run("Refused: someone else's ticket", 1280, { ...board({ b1: ticket("Purple widget", { boardOwnerEmail: "dana@ph.example", routedApproverEmail: "ed@ph.example" }) }), user: { email: "ed@ph.example", role: "editor" }, membershipAsIs: true, docs: { ...board({ b1: ticket("Purple widget", { boardOwnerEmail: "dana@ph.example", routedApproverEmail: "ed@ph.example" }) }).docs, projects: { [P]: { name: "Demo Project", createdAt: t(T0), memberEmails: ["ed@ph.example"] } } } }, "#board", async (page) => {
  await press(page, '.delete-btn[data-id="b1"]', 1280);
  await until(() => dialogOpen(page), "the reason");
  assert.match(await dialogText(page), /belongs to dana@ph\.example, so only they or an admin/);
});
run("Refused: the build started while the question was open", 1280, board({ b1: ticket("Purple widget") }), "#board", async (page) => {
  await press(page, '.delete-btn[data-id="b1"]', 1280);
  await until(() => dialogOpen(page), "the question");
  // Written behind the listener's back, as another tab's change that hasn't arrived yet.
  await page.evaluate(() => { const c = globalThis.__fbStub.cols.get("backlogItems"); c.set("b1", { ...c.get("b1"), patchReady: true }); });
  await page.locator("#dialog-ok").click();
  await until(async () => /being built/.test(await dialogText(page)), "the reason, from the server's copy");
  assert.ok(await has(page, "backlogItems/b1"));
});

// ── Held on a form that isn't saved yet: gone at once, nothing is written ──
// A saved ticket's fields are folded away and locked until their pencil is pressed.
const openFields = async (page) => {
  await page.locator("#f-delete").waitFor({ state: "attached" });
  await page.evaluate(() => { document.querySelectorAll("#task-form details").forEach((d) => { d.open = true; }); });
  await page.locator('[data-kb-edit="links"]').first().click();
};
const HELD = [
  { name: "Leads: a contact in the form", seed: seedOf({ leads: { acme: lead } }), hash: "#promote/leads", before: async (page) => { await page.locator('.lead-card[data-lead-id="acme"]').first().click(); await page.locator("#lead-sum-edit").click(); }, sel: ".lc-remove", gone: ".lead-contact" },
  { name: "Staff Kanban: label", seed: () => { const s = kb(); s.docs.kanbanTasks[KEY].labels = ["blue"]; return s; }, hash: `#staff-kanban/ticket/${KEY}`, before: openFields, sel: '[data-rm-label="blue"]' },
  { name: "Staff Kanban: link", seed: () => { const s = kb(); s.docs.kanbanTasks[KEY].links = [{ type: "relates to", key: "PH-36" }]; return s; }, hash: `#staff-kanban/ticket/${KEY}`, before: openFields, sel: "[data-rm-link]" },
  { name: "Skills: a file in the form", seed: seedOf({ skills: { k1: { name: "Deploy", slug: "deploy", summary: "x", files: [{ path: "SKILL.md", content: "x" }, { path: "references/a.md", content: "y" }], ...stamp } } }), hash: "#skills", before: async (page) => { await page.locator('.skill-edit-btn[data-id="k1"]').first().click(); await page.locator(".skill-file-remove-btn").nth(1).waitFor(); }, sel: ".skill-file-row:nth-child(2) .skill-file-remove-btn" },
  { name: "Agent Board: an attachment on a new item", seed: board({ b1: ticket("Purple widget") }), before: async (page) => { await page.locator(".new-item-btn").first().click(); await page.setInputFiles("#ni-attach-screenshot-input", { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") }); }, sel: ".ni-pending-attachment-remove-btn" },
  { name: "Prospects: a saved filter (this browser only)", seed: seedOf({ prospects: PROSPECTS }), hash: "#promote/prospects", before: async (page) => {
    await page.evaluate(() => localStorage.setItem("bt-prospect-grid-filters", JSON.stringify([{ name: "Mine", model: { country: { filterType: "text", type: "contains", filter: "United" } }, sort: [] }])));
    await page.reload();
    await page.locator('#prospects-grid .ag-row[row-id="pa"]').first().waitFor({ state: "attached", timeout: 30000 });
    await page.locator("#prospects-saved-btn").click();
  }, sel: ".prospects-pop-del" },
];
for (const icon of HELD) for (const width of [1280, 390]) run(icon.name, width, icon.seed, icon.hash || "#board", async (page) => {
  await icon.before?.(page);
  await page.locator(icon.sel).first().waitFor({ state: "visible" });
  const writes = await page.evaluate(() => globalThis.__fbStub.writes.length);
  await press(page, icon.sel, width);
  await until(async () => (await page.locator(icon.gone || icon.sel).count()) === 0, "it to leave the form", 1000);
  assert.strictEqual(await page.evaluate(() => globalThis.__fbStub.writes.length), writes, "nothing is written before Save");
});

run("My photo: the record is saved but the file can't be deleted", 1280, seedOf({ consoleUsers: { [ROB]: { email: ROB, role: "admin", photoUrl: PIXEL } } }), "#board", async (page) => {
  await refuse(page, { path: "avatars/" });
  await page.locator("#profile-btn").click();
  await page.locator("#profile-photo-remove").click();
  await page.locator("#dialog-ok").click();
  await until(async () => /file couldn't be deleted/.test(await statusLine(page)), "it to say so");
  assert.strictEqual((await read(page, `consoleUsers/${ROB}`)).photoUrl, "", "no page shows the photo");
});
run("A person removed while someone else added one: theirs is kept", 1280, seedOf({ prospects: PROSPECTS, prospectCompanies: COMPANY }), "#promote/prospects", async (page) => {
  await openCompany("org")(page);
  await page.locator('#prospect-detail [data-act="edit"][data-kind="person"][data-id="ian"]').first().click();
  // Behind the listener's back, as another tab's change that hasn't arrived yet.
  await page.evaluate(() => { const c = globalThis.__fbStub.cols.get("prospectCompanies"), d = c.get("alphagrocer"); c.set("alphagrocer", { ...d, people: [...d.people, { id: "new", name: "Nia New", title: "CFO", reportsTo: "ian" }] }); });
  for (let i = 0; i < 2; i++) await page.locator('#prospect-detail [data-act="remove"]').click();
  await until(async () => (await read(page, "prospectCompanies/alphagrocer")).people.map((p) => `${p.id}<${p.reportsTo}`).join() === "ceo<,new<ceo", "Ian gone, Nia kept and moved up a level");
});

// ── The whiteboard: faint until the server has deleted it, back in full if it can't ──
const WB = "Ab3dEf6hIj9lMn2pQr5T", strokesAt = `whiteboards/${WB}/strokes`;
const whiteboard = (n) => ({ docs: { whiteboards: { [WB]: { shared: true, createdAt: t(T0) } }, [strokesAt]: Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${String(i).padStart(3, "0")}`, { g: `g${i}`, color: "#232628", size: 6, pts: [0, i * 10, 200, i * 10], t: T0 + i }])) } });
const left = (page) => page.evaluate((c) => globalThis.__fbStub.cols.get(c).size, strokesAt);
// The darkest ink on the canvas: 255 drawn in full, about 51 while it is being deleted, 0 when empty.
const ink = (page) => page.evaluate(() => { const c = document.getElementById("wb-canvas"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let m = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > m) m = d[i]; return m; });
const wbSays = (page) => page.locator("#wb-status").textContent();
const act = (page, sel, width) => (width < 600 ? page.locator(sel).tap() : page.locator(sel).click());
const clearBoard = async (page, width) => { await act(page, "#wb-clear", width); await act(page, "#wb-confirm-yes", width); };
for (const width of [1280, 390]) {
  const wb = (name, n, fn) => run(`Whiteboard: ${name}`, width, whiteboard(n), `whiteboard.html?b=${WB}`, async (page) => { await until(async () => (await ink(page)) === 255, "the drawing", 15000); await fn(page); });
  // Clear, eraser and undo, each refused and then working on a slow server.
  const cases = {
    "Clear": [3, async () => {}, clearBoard, 0],
    "eraser": [1, async (page) => { await act(page, '.wb-tool[data-tool="eraser"]', width); }, async (page) => { const b = await page.locator("#wb-canvas").boundingBox(); const y = await page.evaluate(() => { const c = document.getElementById("wb-canvas"), x = Math.round(c.width / 2), d = c.getContext("2d").getImageData(x, 0, 1, c.height).data; for (let i = 0; i < c.height; i++) if (d[i * 4 + 3]) return (i / c.height) * innerHeight; return 0; }); await page.mouse.click(b.x + b.width / 2, y + 2); }, 0],
    "undo": [0, async () => {}, async (page) => act(page, "#wb-undo", width), 0],
  };
  for (const [name, [n, before, go]] of Object.entries(cases)) run(`Whiteboard: ${name}`, width, whiteboard(n), `whiteboard.html?b=${WB}`, async (page) => {
    await page.locator("#wb-clear").waitFor({ state: "visible" });
    if (!n) { // undo takes back only this window's own strokes
      const b = await page.locator("#wb-canvas").boundingBox(), y = b.y + b.height / 2;
      await page.mouse.move(b.x + 80, y); await page.mouse.down(); await page.mouse.move(b.x + 220, y, { steps: 6 }); await page.mouse.up();
      await until(async () => (await left(page)) === 1, "the stroke saved");
    }
    await until(async () => (await ink(page)) === 255, "the drawing");
    await page.waitForTimeout(600); // the view eases to the drawing
    await before(page);
    const all = await left(page);
    await refuse(page, { path: strokesAt, code: "permission-denied" });
    await go(page, width);
    await until(async () => /permission.*Nothing was removed/.test(await wbSays(page)), "the error");
    assert.strictEqual(await left(page), all, "nothing was deleted");
    await until(async () => (await ink(page)) === 255, "the drawing back in full", 1000);
    await silent(page);
    await go(page, width);
    await until(async () => /ing.*…/.test(await wbSays(page)), "it to say that it is working");
    await until(async () => { const a = await ink(page); return a > 0 && a < 100; }, "the ink to turn faint");
    assert.strictEqual(await left(page), all, "and not deleted yet");
    await answer(page);
    await until(async () => (await left(page)) === 0 && (await ink(page)) === 0, "the drawing to go");
    await until(async () => (await wbSays(page)) === "", "the status line to clear");
  });
  wb("Clear that fails half way says how much went", 150, async (page) => {
    await refuse(page, { path: `${strokesAt}/s12` });
    await clearBoard(page, width);
    await until(async () => /100 of 150 pieces/.test(await wbSays(page)), "what went");
    assert.strictEqual(await left(page), 50);
    await until(async () => (await ink(page)) === 255, "the rest back in full", 1000);
    await refuse(page, null);
    await clearBoard(page, width);
    await until(async () => (await left(page)) === 0 && (await wbSays(page)) === "", "a second Clear to finish it");
  });
  wb("offline", 2, async (page) => {
    await page.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }));
    await clearBoard(page, width);
    await until(async () => /couldn't reach the server/.test(await wbSays(page)), "the error");
    assert.strictEqual(await left(page), 2);
    await until(async () => (await ink(page)) === 255, "the drawing back in full", 1000);
  });
}

// ── Slow, offline, twice, Escape, Cancel ─────────────────────────────────
run("A silent server: it says it is deleting, and the ticket stays until it is done", 390, board({ b1: ticket("Purple widget") }), "#board", async (page) => {
  await refuse(page, { hang: true });
  await press(page, '.delete-btn[data-id="b1"]', 390);
  await page.locator("#dialog-ok").tap();
  await until(() => page.locator('.card[data-id="b1"].is-deleting').count(), "the card marked", 1000);
  assert.match(await page.locator("#delete-status").textContent(), /Deleting ticket/);
  // Any redraw keeps the mark, and the ticket is still there.
  await page.evaluate(() => globalThis.__fbStub.notify());
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  assert.strictEqual(await page.locator('.card[data-id="b1"].is-deleting').count(), 1, "still marked after a redraw");
  await until(async () => /longer than usual/.test(await page.locator("#delete-status").textContent()), "it says it is slow", 9000);
  await page.evaluate(() => globalThis.__FB_FAIL.release());
  await until(async () => !(await page.locator('.card[data-id="b1"]').count()), "the ticket to go");
  assert.match(await page.locator("#delete-status").textContent(), /Ticket deleted/);
});
run("Offline: an error, and the ticket stays", 1280, board({ b1: ticket("Purple widget") }), "#board", async (page) => {
  await page.evaluate(() => Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }));
  await openTicket()(page);
  await page.locator("#ei-delete").click();
  await page.locator("#dialog-ok").click();
  await until(async () => /couldn't reach the server/.test(await dialogText(page)), "the error");
  await page.locator("#dialog-ok").click();
  assert.ok(await page.locator("#ei-title-input").isVisible(), "the ticket stays open");
  assert.ok(await has(page, "backlogItems/b1"));
  assert.ok(await page.locator("#ei-delete").isEnabled(), "and can be tried again");
});
run("Cancel, by keyboard, deletes nothing and leaves the ticket open", 1280, board({ b1: ticket("Purple widget") }), "#board", async (page) => {
  await openTicket()(page);
  await press(page, "#ei-delete", 1280);
  await until(() => dialogOpen(page), "the question");
  await page.locator("#dialog-cancel").focus();
  await page.keyboard.press("Enter");
  await until(async () => !(await dialogOpen(page)), "the question to close");
  await press(page, "#ei-delete", 1280);
  await until(() => dialogOpen(page), "the question again");
  await page.keyboard.press("Escape");
  await until(async () => !(await dialogOpen(page)), "the question to close");
  assert.ok(await page.locator("#ei-title-input").isVisible(), "Escape closes only the question");
  assert.ok(await has(page, "backlogItems/b1"));
});

// A redraw between pressing and letting go used to replace the button, and the click was lost: the icon did nothing.
run("A redraw under the pointer doesn't lose the click", 1280, board({ b1: ticket("Purple widget"), b2: ticket("Other") }), "#board", async (page) => {
  // The board is still drawing itself: an icon measured by hand can be hidden or just replaced (a null box),
  // or can move before the press. hover() waits until it is shown and still; press once the pointer is on it.
  const icon = page.locator('.delete-btn[data-id="b1"]');
  await until(async () => { await icon.hover(); return icon.evaluate((el) => el.matches(":hover")); }, "the pointer to be over the icon");
  await page.mouse.down();
  await page.evaluate(() => { const c = globalThis.__fbStub.cols.get("backlogItems"); c.set("b2", { ...c.get("b2"), title: "Other, changed" }); globalThis.__fbStub.notify(); });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.mouse.up();
  await until(() => dialogOpen(page), "the question");
  await until(() => page.locator('.card[data-id="b2"]:has-text("Other, changed")').count(), "the held redraw");
});

// 150 live tickets, 1,650 archived, a 200 ms server: something visible within 100 ms of each press, and
// the ticket off the board within a second of the answer.
await Promise.all(Array.from({ length: POOL }, async () => { while (queue.length) await queue.shift()(); }));
const big = {};
for (let i = 0; i < 150; i++) big[`l${i}`] = ticket(`Live ${i}`, { status: i % 10 ? "published-live" : "backlog", desc: "word ".repeat(400), notes: notes(12) });
for (let i = 0; i < 1650; i++) big[`a${i}`] = ticket(`Archived ${i}`, { status: "archived", desc: "word ".repeat(100), notes: notes(4) });
big.b1 = ticket("Purple widget", { notes: notes(3) });
big.b2 = ticket("Long thread", { notes: notes(45) });
for (const width of [1280, 390]) await runCase("Large board: answers at once", width, board(big), "#board", async (page) => {
  await page.locator('.delete-btn[data-id="b2"]').waitFor({ state: "attached" });
  for (const id of ["b1", "b2"]) {
    const ms = await page.evaluate(async (id) => {
      globalThis.__FB_LATENCY = 200;
      const seen = async (test) => { const t0 = performance.now(); while (!test()) { if (performance.now() - t0 > 5000) return Infinity; await new Promise((r) => requestAnimationFrame(r)); } return Math.round(performance.now() - t0); };
      document.querySelector(`.delete-btn[data-id="${id}"]`).click();
      const asked = await seen(() => !document.getElementById("dialog-backdrop").hidden);
      document.getElementById("dialog-ok").click();
      const [busy, gone] = await Promise.all([seen(() => document.querySelector(`.card[data-id="${id}"].is-deleting`) && /Deleting/.test((document.getElementById("delete-status") || {}).textContent || "")), seen(() => !document.querySelector(`.card[data-id="${id}"]`))]);
      return { asked, busy, gone };
    }, id);
    console.log(`      ${id} @${width}px: question ${ms.asked} ms, "Deleting…" ${ms.busy} ms, gone ${ms.gone} ms (server 2 x 200 ms)`);
    assert.ok(ms.asked <= 100, `the question took ${ms.asked} ms`);
    assert.ok(ms.busy <= 100, `"Deleting…" took ${ms.busy} ms`);
    assert.ok(ms.gone <= 1000, `the ticket took ${ms.gone} ms to go`);
  }
});

await h.close();
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nevery delete icon works");
