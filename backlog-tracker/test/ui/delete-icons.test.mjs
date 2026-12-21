// Every delete and remove icon in the console, clicked in Chromium against the REAL public/ files
// (ticket HYNXQVbh0YKAHkSxXGfZ, js/delete-flow.js). For each icon in ICONS, twice:
//   1. the server refuses: an error is shown, the item stays on screen and in the database;
//   2. it works: it asks (or needs a second press), the item leaves the screen without a refresh
//      and its record is gone. By keyboard at 1280 px, by touch at 390 px.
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
  if (only && !id.includes(only)) return;
  const label = `${id} @${width}px`;
  try {
    await retryCase({ suite: "delete-icons", id, profile: `${width}px` }, async () => {
      const o = await h.open({ seed: typeof seed === "function" ? seed() : seed, width, height: 900, hash, contextOptions: { hasTouch: width < 600 } });
      try {
        await fn(o.page, o);
        assert.deepStrictEqual(o.problems, [], "page problems");
      } catch (e) { e.message = `${e.message}${o.problems.length ? ` | ${o.problems.join(" | ")}` : ""}`; throw e; }
      finally { await o.close(); }
    });
    console.log(`PASS  ${label}`);
  } catch (e) { failed++; console.log(`FAIL  ${label}: ${e.message}`); }
}

const has = (page, path) => page.evaluate((p) => { const i = p.lastIndexOf("/"); const c = globalThis.__fbStub.cols.get(p.slice(0, i)); return !!c && c.has(p.slice(i + 1)); }, path);
const read = (page, path) => page.evaluate((p) => { const i = p.lastIndexOf("/"); return JSON.parse(JSON.stringify(globalThis.__fbStub.cols.get(p.slice(0, i)).get(p.slice(i + 1)) || null)); }, path);
const refuse = (page, f) => page.evaluate((x) => { globalThis.__FB_FAIL = x; }, f);
const dialogOpen = (page) => page.evaluate(() => !document.getElementById("dialog-backdrop").hidden);
const dialogText = (page) => page.evaluate(() => `${document.getElementById("dialog-title").textContent}: ${document.getElementById("dialog-message").textContent}`);
const kbToast = (page) => page.evaluate(() => { const e = document.getElementById("kb-toast"); return e && !e.hidden ? e.textContent : ""; });
async function press(page, sel, width) {
  const el = page.locator(sel).first();
  await el.waitFor({ state: "visible", timeout: 10000 });
  await el.scrollIntoViewIfNeeded();
  if (width < 600) await el.tap();
  else { await el.focus(); await page.keyboard.press("Enter"); }
}
const openTicket = (id = "b1") => async (page) => { await page.locator(`.edit-item-btn[data-id="${id}"]`).first().click(); await page.locator("#ei-title-input").waitFor({ state: "visible" }); };

// sel: the icon. gone: what must leave the screen (default: the icon). path: the record that must go, or
// `check(page, deleted)` when the record stays and loses an entry. confirm: "dialog" (default), "twice"
// (the button asks for a second press), "none" (small and easy to put back). error: "dialog" or "toast".
const lead = { company: { name: "Acme Retail", website: "https://acme.example", industry: "Grocery", countries: ["United Kingdom"] }, contacts: [{ id: "k1", name: "Jo Bloggs", email: "jo@acme.example" }], stage: "lead", source: "Website form", ...stamp };
const kb = () => kanbanSeed();
const KEY = "PH-19";
const faq = { faqCategories: { fc: { name: "Getting started", order: 0, ...stamp }, fe: { name: "Empty one", order: 1, ...stamp } }, faqArticles: { f1: { title: "Add a display", categoryId: "fc", slug: "add", status: "draft", order: 0, bodyMd: "<p>x</p>", ...stamp } } };
const projectTab = (tab) => async (page) => { await page.locator(".project-options-btn").first().click(); await page.locator(".project-docs-btn").first().click(); await page.locator(`#docs-tabs [data-tab="${tab}"]`).click(); };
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
];

for (const icon of ICONS) for (const width of [1280, 390]) {
  if (icon.wide && width < 600) continue;
  run(icon.name, width, icon.seed, icon.hash || "#board", async (page) => {
    const paths = [].concat(icon.path || []), gone = icon.gone || icon.sel;
    const done = async () => (icon.check ? icon.check(page) : (await Promise.all(paths.map((p) => has(page, p)))).every((x) => !x));
    if (icon.before) await icon.before(page);
    const go = async () => {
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
    await refuse(page, { path: "", code: "permission-denied" });
    await go();
    if (icon.error === "toast") await until(async () => /wasn't deleted: you don't have permission/.test(await kbToast(page)), "the error");
    else {
      await until(async () => (await dialogOpen(page)) && /permission/.test(await dialogText(page)), "the error");
      await page.locator("#dialog-ok").click();
    }
    assert.ok(!(await done()), "a refused delete deletes nothing");
    for (const one of gone.split(", ")) if (!icon.elsewhere) assert.ok(await page.locator(one).count(), `still on screen after a refusal: ${one}`);
    // 2. It works.
    await refuse(page, null);
    await go();
    await until(done, "the record to go");
    await until(async () => (await page.locator(gone).filter({ visible: true }).count()) === 0, `${gone} to leave the screen`);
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
  const b = await page.locator('.delete-btn[data-id="b1"]').boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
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
