// Responsive regression: a ticket's detail view (the Edit item modal and the
// comments modal) must scroll vertically only — never sideways — at phone,
// tablet and desktop widths, with a long description, many comments, long
// URLs/IDs, code and attachments. Asserts there is no horizontal overflow on
// the page or inside the modal panel, and that nothing pokes past the
// viewport's right edge.
//
// The tickets on the boards themselves (jcQCHLGeLP50iOeh1ZnJ) are checked
// too: on the Agent board no column of tickets scrolls sideways and no ticket
// is wider than its column, in every column; on the Staff Kanban no ticket is
// wider than its column and a ticket only pans vertically under a finger
// (touch-action: pan-y), so a sideways swipe on a ticket never moves it or
// the board.
//
// Run with:  cd backlog-tracker/test && node ui/ticket-detail-overflow.test.mjs
import assert from "node:assert";
import { startHarness, until } from "./harness.mjs";
import { kanbanSeed, cardOfTask, KB } from "./kanban-seed.mjs";

const WIDTHS = [390, 820, 1024, 1180, 1440];
const T0 = 1_760_000_000_000;
const t = (ms) => ({ $ts: ms });
const PID = "p1";

const LONG_URL = "https://example.test/" + "very-long-path-segment-".repeat(14) + "end?token=" + "A1b2C3d4".repeat(20);
const LONG_ID = "backlogItems/" + "Hi4Cz01Cjq3ad1I8ohbO".repeat(6);
const CODE = "const handler = async (request, response) => { return response.status(200).json({ ok: true, items: await loadEverything(request.query.projectId, request.query.status) }); };";
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const longDesc = ["## Outcome", "A very long description. ".repeat(60), LONG_URL, LONG_ID, CODE, "x".repeat(400)].join("\n");
const notes = Array.from({ length: 24 }, (_, i) => ({
  author: i % 3 === 0 ? "claude" : "rob.with.a.very.long.email.address.for.testing@personalisationhub.example.com",
  text: `Comment ${i}: ${LONG_URL}\n${LONG_ID}\n${CODE}\n${"y".repeat(300)}`,
  at: t(T0 + i * 1000),
}));
// Two automatic send-backs and a held-for-main note, so the one-line
// rejection summary above the thread (rejection-summary.js) is measured too.
notes.push(
  { author: "backlog-automation", text: `Sent back automatically (Failed testing [tests]): Why: deployment train tests: ${LONG_ID} — ${LONG_URL}\nconsole tests (firestore-rules-test.yml) failed on this ticket's own commit abc1234: ${LONG_URL}`, at: t(T0 + 30000) },
  { author: "viewer", text: `Failed testing [Visual or layout issue]: ${"z".repeat(300)}`, at: t(T0 + 31000) },
  { author: "backlog-automation", text: `Not sent back: main is broken, not this ticket. The console tests fail the same way on main without this ticket (ccccccc: ${LONG_URL}): ${CODE}. It stays where it is.`, at: t(T0 + 32000) },
);
const attachments = [
  { type: "image", name: "a-screenshot-with-an-extremely-long-file-name-".repeat(5) + ".png", url: PIXEL },
  { type: "image", name: "second.png", url: PIXEL },
];

const seed = () => ({
  user: { email: "editor@ph.example", role: "editor" },
  docs: {
    projects: { [PID]: { name: "Demo Project", createdAt: t(T0), deployBranch: "deploy/demo", repoFolder: "demo" } },
    backlogItems: {
      b1: { projectId: PID, title: "T".repeat(150), desc: longDesc, type: "bug", category: "HQ Admin", status: "backlog", notes, attachments, lastFailureReason: { category: "tests", summary: `deployment train tests: ${LONG_ID}`, text: LONG_URL, action: "failed-testing", at: t(T0 + 30000) }, createdAt: t(T0 + 1), updatedAt: t(T0 + 1) },
    },
  },
});

// Overflow report: page, plus the modal panel and anything wider than the viewport.
const measure = (panelSel) => {
  const vw = document.documentElement.clientWidth;
  const panel = document.querySelector(panelSel);
  const wide = [];
  for (const el of document.querySelectorAll(`${panelSel} *`)) {
    const r = el.getBoundingClientRect();
    if (r.width && (r.right > vw + 1 || r.left < -1)) wide.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}#${el.id} right=${Math.round(r.right)}`);
  }
  return {
    vw,
    pageScrollW: document.documentElement.scrollWidth,
    bodyScrollW: document.body.scrollWidth,
    panelScrollW: panel.scrollWidth,
    panelClientW: panel.clientWidth,
    wide: wide.slice(0, 6),
  };
};

let failed = 0;
const harness = await startHarness();
try {
  for (const width of WIDTHS) {
    for (const modal of [
      { name: "Edit item", open: ".edit-item-btn", panel: "#ei-backdrop .modal-panel", backdrop: "#ei-backdrop" },
      { name: "Comments", open: ".comment-item-btn, .quick-comment-btn", panel: "#qc-backdrop .modal-panel", backdrop: "#qc-backdrop" },
    ]) {
      const label = `ticket detail (${modal.name}) @${width}px`;
      const o = await harness.open({ seed: seed(), width, height: width < 640 ? 800 : 900 });
      try {
        const { page } = o;
        page.setDefaultTimeout(8000);
        await page.waitForSelector(".edit-item-btn", { state: "attached" });
        if (modal.name === "Edit item") await page.click(".edit-item-btn");
        else {
          const sel = await page.evaluate(() => { const b = [...document.querySelectorAll(".card button")].find((x) => /comment/i.test(x.title || "") && !x.classList.contains("edit-item-btn")); return b ? `.card button[title="${b.title}"]` : null; });
          if (!sel) { console.log(`SKIP  ${label} (no quick-comment button)`); await o.close(); continue; }
          await page.click(sel);
        }
        await page.waitForSelector(modal.backdrop, { state: "visible" });
        await page.waitForSelector(`${modal.backdrop} .ei-note-row`, { state: "attached" });
        await until(() => page.evaluate(() => document.querySelectorAll("#ei-notes-list .ei-note-row, #qc-notes-list .ei-note-row").length > 5), "comments rendered");
        const m = await page.evaluate(measure, modal.panel);
        assert.ok(m.pageScrollW <= m.vw, `page scrolls sideways: scrollWidth ${m.pageScrollW} > viewport ${m.vw}`);
        assert.ok(m.bodyScrollW <= m.vw, `body scrolls sideways: ${m.bodyScrollW} > ${m.vw}`);
        assert.ok(m.panelScrollW <= m.panelClientW, `modal panel scrolls sideways: scrollWidth ${m.panelScrollW} > clientWidth ${m.panelClientW}`);
        assert.deepStrictEqual(m.wide, [], `elements poke past the viewport: ${m.wide.join(", ")}`);
        // inner scrollers (comments, attachments) must not scroll sideways either
        const inner = await page.evaluate((b) => [...document.querySelectorAll(`${b} .ei-notes-list, ${b} .ei-attachments-list, ${b} textarea`)].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.id || e.className), modal.backdrop);
        assert.deepStrictEqual(inner, [], `inner blocks scroll sideways: ${inner.join(", ")}`);
        if (o.problems.length) throw new Error(`the page reported problems:\n ${o.problems.join("\n ")}`);
        console.log(`PASS  ${label}`);
      } catch (err) { failed += 1; console.log(`FAIL  ${label}\n      ${String(err.message).split("\n").join("\n      ")}`); }
      await o.close();
    }
  }
  // ── The boards: tickets never scroll left or right (jcQCHLGeLP50iOeh1ZnJ) ──
  const boardScan = (sel) => {
    const out = [];
    for (const box of document.querySelectorAll(sel.lists)) {
      if (!box.getClientRects().length) continue;
      if (box.scrollWidth > box.clientWidth + 1) out.push(`${box.id || box.className} scrolls sideways (${box.scrollWidth} > ${box.clientWidth})`);
      const br = box.getBoundingClientRect();
      for (const card of box.querySelectorAll(sel.card)) {
        const cr = card.getBoundingClientRect();
        if (cr.right > br.right + 1) out.push(`a ticket in ${box.id || box.className} is wider than its column by ${Math.round(cr.right - br.right)}px`);
        if (card.scrollWidth > card.clientWidth + 1) out.push(`a ticket in ${box.id || box.className} overflows sideways (${card.scrollWidth} > ${card.clientWidth})`);
        const ta = getComputedStyle(card).touchAction;
        if (sel.panY && ta !== "pan-y") out.push(`a ticket's touch-action is ${ta}, not pan-y`);
      }
    }
    return [...new Set(out)];
  };
  const BOARD_STATUSES = ["backlog", "ready-for-testing", "ready-to-publish", "published-live"];
  for (const width of WIDTHS) {
    const label = `agent board tickets @${width}px`;
    const o = await harness.open({ seed: { user: { email: "editor@ph.example", role: "editor" }, docs: {
      projects: { [PID]: { name: "Demo Project", createdAt: t(T0), deployBranch: "deploy/demo", repoFolder: "demo" } },
      backlogItems: Object.fromEntries(BOARD_STATUSES.map((status, i) => [`s${i}`, { projectId: PID, title: `Title ${LONG_URL}`, desc: longDesc, type: "bug", category: "HQ Admin", status, notes: notes.slice(0, 2), createdAt: t(T0 + i), updatedAt: t(T0 + i) }])),
    } }, width, height: 900 });
    try {
      await o.page.waitForSelector(".col-list .card", { timeout: 15000 });
      await until(() => o.page.evaluate(() => document.querySelectorAll(".col-list .card").length >= 4), "every column's ticket rendered");
      const bad = await o.page.evaluate(boardScan, { lists: ".col-list", card: ".card", panY: false });
      assert.deepStrictEqual(bad, [], bad.join("; "));
      console.log(`PASS  ${label}`);
    } catch (err) { failed += 1; console.log(`FAIL  ${label}\n      ${String(err.message).split("\n").join("\n      ")}`); }
    await o.close();
  }
  const k0 = Object.keys(KB.kanbanTasks)[0];
  const longTask = { ...KB.kanbanTasks[k0], title: `Title ${LONG_URL}`, description: `<p>${LONG_URL}</p>`, descriptionText: LONG_URL, labels: ["a-long-label-" + "z".repeat(60)] };
  for (const width of WIDTHS) {
    const label = `staff kanban tickets @${width}px`;
    const o = await harness.open({ seed: kanbanSeed({ user: { email: "editor@ph.example", role: "admin" }, extra: { kanbanTasks: { [k0]: longTask }, kanbanCards: { [k0]: cardOfTask({ ...longTask, key: k0 }) } } }), width, height: 900, hash: "#staff-kanban" });
    try {
      await o.page.waitForSelector(".kb-card", { timeout: 20000 });
      const bad = await o.page.evaluate(boardScan, { lists: ".kb-list", card: ".kb-card", panY: true });
      assert.deepStrictEqual(bad, [], bad.join("; "));
      const pageW = await o.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(pageW <= 0, `the page scrolls sideways by ${pageW}px`);
      console.log(`PASS  ${label}`);
    } catch (err) { failed += 1; console.log(`FAIL  ${label}\n      ${String(err.message).split("\n").join("\n      ")}`); }
    await o.close();
  }
  // ── Code blocks in a Staff Kanban ticket wrap, and copy in one click (KB-MOD-3, PH-334) ──
  // A prompt pasted as a code block ran off the right of the ticket in one long line, under the Details column.
  // Every line now wraps inside the panel with its line breaks kept, nothing scrolls sideways, and the block's Copy
  // button copies exactly its text, in the description and in a comment, at phone and desktop widths.
  const CODE_LINES = ["Paste this into Claude Code: " + "read the ticket, find the code, fix the cause and run the tests ".repeat(6), "", "  indented line kept", LONG_URL];
  const CODE_TEXT = CODE_LINES.join("\n");
  const preHtml = `<pre class="ql-syntax" spellcheck="false">${CODE_TEXT.replace(/&/g, "&amp;").replace(/</g, "&lt;")}\n</pre>`;
  const codeTask = { ...KB.kanbanTasks[k0], description: `<p>Run this:</p>${preHtml}<p>Then check it.</p>`, descriptionText: CODE_TEXT };
  for (const width of [390, 820, 1440]) {
    const label = `staff kanban ticket code blocks wrap and copy @${width}px`;
    const o = await harness.open({ seed: kanbanSeed({ user: { email: "editor@ph.example", role: "admin" }, extra: {
      kanbanTasks: { [k0]: codeTask }, kanbanCards: { [k0]: cardOfTask({ ...codeTask, key: k0 }) },
      [`kanbanTasks/${k0}/comments`]: { cc1: { author: "editor@ph.example", text: CODE_TEXT, html: preHtml, at: t(T0) } },
    } }), width, height: 900, hash: "#staff-kanban" });
    try {
      const { page } = o;
      await page.waitForSelector(`.kb-card[data-key="${k0}"]`, { timeout: 20000 });
      await page.click(`.kb-card[data-key="${k0}"]`);
      await until(() => page.evaluate(() => document.querySelectorAll("#task-form .kb-code pre").length >= 2), "the description's and the comment's code blocks");
      const m = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth, side = document.querySelector("#kb-task-side");
        const sr = side && side.getClientRects().length ? side.getBoundingClientRect() : null;
        return [...document.querySelectorAll("#task-form .kb-code")].map((box) => {
          const pre = box.querySelector("pre"), r = pre.getBoundingClientRect(), cs = getComputedStyle(pre), btn = box.querySelector("[data-copy-code]");
          const br = btn && btn.getBoundingClientRect();
          return { where: box.closest(".kb-comment") ? "comment" : "description", ws: cs.whiteSpace, wrap: cs.overflowWrap, sideways: pre.scrollWidth - pre.clientWidth,
            pastViewport: Math.round(r.right - vw), underSide: sr && sr.left > r.left ? Math.round(r.right - sr.left) : -1, lines: pre.textContent.split("\n").length,
            tall: r.height > 60, btn: !!btn && btn.tagName === "BUTTON" && /Copy/.test(btn.textContent), btnInCorner: !!br && br.right <= r.right + 1 && br.top >= r.top - 1 && br.top - r.top < 20 && r.right - br.right < 20 };
        });
      });
      assert.equal(m.length, 2, "one code block in the description and one in the comment");
      for (const b of m) {
        assert.equal(b.ws, "pre-wrap", `${b.where}: white-space`);
        assert.equal(b.wrap, "anywhere", `${b.where}: overflow-wrap`);
        assert.ok(b.sideways <= 1, `${b.where}: the block scrolls sideways by ${b.sideways}px`);
        assert.ok(b.pastViewport <= 0, `${b.where}: the block runs ${b.pastViewport}px past the viewport`);
        assert.ok(b.underSide <= 0, `${b.where}: the block runs ${b.underSide}px under the Details column`);
        assert.ok(b.lines >= CODE_LINES.length, `${b.where}: line breaks kept (${b.lines} lines)`);
        assert.ok(b.tall, `${b.where}: the long lines wrap onto several rows`);
        assert.ok(b.btn && b.btnInCorner, `${b.where}: a Copy button in the block's top right corner`);
      }
      const pageW = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(pageW <= 0, `the page scrolls sideways by ${pageW}px`);
      // Copy: exactly the block's text, line breaks and the blank line kept, without Quill's own closing newline.
      await page.evaluate(() => { window.__copied = []; Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (s) => { window.__copied.push(s); } } }); });
      for (const [i, where] of [[0, "description"], [1, "comment"]]) {
        await page.evaluate((i) => document.querySelectorAll("#task-form .kb-code [data-copy-code]")[i].click(), i);
        await until(() => page.evaluate((n) => window.__copied.length > n, i), `the ${where} block copied`);
        assert.equal(await page.evaluate((i) => window.__copied[i], i), CODE_TEXT, `${where}: Copy copies the block's whole text`);
      }
      assert.match(await page.evaluate(() => document.querySelector("#task-form .kb-code [data-copy-code]").textContent), /Copied/, "the button says it copied");
      assert.equal(await page.evaluate(() => document.querySelector("#task-backdrop").hidden), false, "copying leaves the ticket open");
      if (o.problems.length) throw new Error(`the page reported problems:\n ${o.problems.join("\n ")}`);
      console.log(`PASS  ${label}`);
    } catch (err) { failed += 1; console.log(`FAIL  ${label}\n      ${String(err.message).split("\n").join("\n      ")}`); }
    await o.close();
  }
} finally { await harness.close(); }
if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log(`\nticket detail, and the tickets on both boards, never scroll sideways at ${WIDTHS.join(", ")} px; Staff Kanban code blocks wrap and copy`);
