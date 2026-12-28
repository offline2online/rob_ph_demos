// Ticket context (9Gxdfdteegh4JzjnJ1La): short comments for people, one file
// per ticket for agents. functions/ticket-context.js (the pure core, the
// trigger's body, the backfill, the closing), every reader of a comment's
// words, the automation's appendNote -> :commit, and what a session is told.
// No network, no credentials:  node test/ticket-context.test.js
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const env = require("./mcp-stubs").install();
const { FieldValue } = require("firebase-admin/firestore");
const ctx = require("../functions/ticket-context");
const rounds = require("../functions/test-rounds");
const { hasWordPressSide } = require("../functions/train-lock");
const { workFromItems } = require("../functions/visibility-core");
const { makeSources } = require("../functions/context/sources");

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.error(`FAIL  ${name}\n${err.stack}`); }
}
const db = env.db;
const quiet = { error() {}, info() {}, warn() {} };
const AT = "2026-12-22T10:00:00.000Z";
const agent = (text, extra = {}) => ({ author: "claude", text, at: AT, ...extra });
const put = (id, data) => env.store.col("backlogItems").set(id, { title: "T", desc: "d", projectId: "p", status: "backlog", ...data });
const card = (id) => env.store.col("backlogItems").get(id);
const history = (id) => [...env.store.col(`backlogItems/${id}/contextHistory`).entries()].map(([k, v]) => ({ id: k, ...v }));
const state = (id) => env.store.col(`backlogItems/${id}/context`).get("state");
const isShort = (t) => t.length <= 160 && t.split("\n").length <= 2;
const LONG = "It was checked on a phone and on a desktop. ".repeat(80);

(async () => {
  await test("whose comment: agents and the automation, and anything over MCP; never one typed by a person", () => {
    for (const author of ["claude", "aidan", "backlog-automation"]) assert.ok(ctx.isAgentNote({ author, text: "x" }), author);
    for (const author of ["sam@ph.example", "viewer", undefined]) assert.ok(!ctx.isAgentNote({ author, text: "x" }), String(author));
    assert.ok(ctx.isAgentNote({ author: "sam@ph.example", via: "mcp", text: "x" }));
    assert.strictEqual(ctx.shortenNotes({ notes: [{ author: "sam@ph.example", text: LONG, at: AT }, { author: "viewer", text: LONG, at: AT }] }), null);
  });

  await test("a short comment: at most 2 lines and 160 characters, plain words, tag kept, no commit, file, model or link", () => {
    const cases = [
      "[build] Built by claude-opus-5-5 on abc1234def. Changed backlog-tracker/public/js/app.js. The board hides finished tickets after a week.\n\n```\nok 1\n```\nNext: it lands for testing.",
      "[ph-reviewer] Model: claude-opus-5-5\n**Verdict: passed.** Every step was run.",
      "[advisor · claude-fable-5-2] Question: one store or two? Advice: one.",
      "[docs-impact] Updated: backlog-tracker/README.md, backlog-tracker/MCP.md",
      `[pre-flight] Review: fine. Model: Advanced (Opus). ${LONG}`,
      `Committed to the project's integration branch \`deploy/x\` as abc1234 (a/b.js, c/d.js). ${LONG}`,
      `The console tests FAILED on this ticket's own commit abc1234: https://github.com/x/actions/runs/1. ${LONG}`,
      "x".repeat(3000), "- a/b.js\n- c/d.js\n- e/f.js", `😀${"😀".repeat(200)}`,
    ];
    for (const text of cases) {
      const { note } = ctx.shortenNote(agent(text));
      assert.ok(note.text && isShort(note.text), JSON.stringify(note.text));
      assert.doesNotMatch(note.text, /abc1234|claude-(opus|fable)|https?:|\.js\b|\.md\b|```/, note.text);
      const tag = /^\[([a-z-]+)/.exec(text);
      if (tag) assert.ok(note.text.startsWith(`[${tag[1]}] `), note.text);
      assert.ok(!ctx.needsShortening(note), "a shortened comment is never shortened again");
    }
    assert.strictEqual(ctx.shortenNote(agent(cases[0])).note.text, "[build] The board hides finished tickets after a week.\nNext: it lands for testing.");
    assert.strictEqual(ctx.shortenNote(agent("Built and ready to test.\nNext: someone tests it.")), null, "one within the limit is stored as written");
    assert.ok(ctx.shortenNote(agent("Built as abc1234def.")), "a commit id does not belong in a comment, however short");
  });

  await test("a note whose words are not known: the sentence that says what happened is kept, whole, whatever it names", () => {
    const said = (t) => ctx.shortText(t);
    assert.strictEqual(said("The deploy of commit abc1234 failed because functions/index.js throws. The card stays where it is."), "The deploy of a commit failed because a file throws.");
    assert.strictEqual(said("The menu test failed on this ticket's own commit cf61da7. It runs once more."), "The menu test failed on this ticket's own commit.");
    assert.strictEqual(said("The upload was refused: https://x.example/a/b. Everything else is fine."), "The upload was refused.");
    assert.strictEqual(said("backlog-tracker/public/js/app.js, a/b.js and c/d.css no longer load on a phone. The rest works."), "Some files no longer load on a phone.");
    assert.strictEqual(said("What was built:\n- One list on the board"), "One list on the board");
    assert.strictEqual(said("Not packaged because of one thing:\n- a/b.js is missing a key"), "Not packaged because of one thing");
    assert.strictEqual(said("[ph-reviewer] Model: claude-opus-5-5 (this session).\nBatch: 1 ticket, commit d8a6faf.\nVerdict: KICKED BACK. The menu stays shut."), "[ph-reviewer] Verdict: KICKED BACK.");
    const t0 = Date.now();
    for (const t of ["a-b.c/".repeat(20000), "a".repeat(200000), "x.y.".repeat(30000), "0a".repeat(60000), "own ".repeat(40000)]) assert.ok(isShort(said(t)));
    assert.ok(Date.now() - t0 < 5000, `a very long note is shortened quickly (${Date.now() - t0} ms)`);
  });

  await test("a long entry is split under the document limit and joins back exactly; the same comment has the same id", () => {
    const text = `${"é😀".repeat(200000)}end`;
    const docs = ctx.entryDocs("n-1", { at: AT, author: "claude", kind: "build", text });
    assert.ok(docs.length > 1);
    assert.ok(docs.every((d) => Buffer.byteLength(JSON.stringify(d.data)) < 1000000));
    assert.strictEqual(docs.map((d) => d.data.text).join(""), text);
    assert.deepStrictEqual(docs.map((d) => d.id), docs.map((d) => d.id).slice().sort());
    assert.strictEqual(ctx.entryIdOf(agent("a")), ctx.entryIdOf({ ...agent("a"), at: new Date(AT) }));
  });

  await test("the trigger: a session's long note moves whole to the history, once; a person's and a keyed one are left", async () => {
    const person = { author: "sam@ph.example", text: LONG, at: AT };
    const keyed = { author: "backlog-automation", key: "train-test:x", text: LONG, at: AT, firstAt: AT };
    put("t1", { notes: [person, agent(`[build] The list sorts by date. ${LONG}`), keyed] });
    await ctx.onTicketWritten(db, FieldValue, "t1", { status: "backlog" }, card("t1"), quiet);
    const [p, b, k] = card("t1").notes;
    assert.deepStrictEqual(p, person);
    assert.deepStrictEqual(k, keyed, "the automation replaces its keyed comments by value and shortens them itself");
    assert.strictEqual(b.text, "[build] The list sorts by date.");
    assert.strictEqual(b.at, AT);
    assert.deepStrictEqual(history("t1").map((e) => [e.kind, e.text]), [["build", `[build] The list sorts by date. ${LONG}`]]);
    const before = JSON.stringify(card("t1"));
    await ctx.onTicketWritten(db, FieldValue, "t1", card("t1"), card("t1"), quiet);
    assert.strictEqual(JSON.stringify(card("t1")), before, "its own write changes nothing more");
    assert.strictEqual(history("t1").length, 1);
    // The session repeats the same :commit: its long text no longer equals what is stored, so it is added again.
    const repeat = agent(`[build] The list sorts by date. ${LONG}`);
    put("t1", { ...card("t1"), notes: [...card("t1").notes, repeat] });
    await ctx.onTicketWritten(db, FieldValue, "t1", card("t1"), card("t1"), quiet);
    assert.deepStrictEqual(card("t1").notes, [p, b, k], "the same comment once");
    assert.strictEqual(history("t1").length, 1);
    assert.strictEqual(ctx.shortenNotes({ notes: [repeat, repeat] }).notes.length, 1, "twice in one write too");
    assert.strictEqual(ctx.shortenNotes({ notes: [repeat, { ...repeat, at: "2026-12-22T11:00:00.000Z" }] }).notes.length, 2, "said again later is another comment");
  });

  await test("a send-back reason survives: stored as fields first, and the short comment still reads as one", () => {
    const text = `Sent back automatically (Failed testing [tests]): Why: The menu did not open on a tablet.\nThe console tests failed. ${LONG}`;
    const item = { status: "backlog", notes: [{ author: "backlog-automation", text, at: AT }] };
    const plan = ctx.shortenNotes(item);
    assert.deepStrictEqual(plan.loop, rounds.backfillFields(item));
    assert.match(plan.loop.sendBacks[0].line, /The menu did not open on a tablet/);
    const again = rounds.backfillFields({ status: "backlog", notes: plan.notes });
    assert.deepStrictEqual([again.sendBackCount, again.countedSendBacks, again.sendBacks[0].line], [1, 1, plan.loop.sendBacks[0].line]);
    assert.deepStrictEqual(ctx.shortenNotes({ ...item, sendBackCount: 1, sendBacks: [] }).loop, {}, "stored fields are never overwritten");
  });

  await test("code that reads a comment's words still finds them: WordPress side, Aimed at, decisions, a repeated note", () => {
    const wp = agent(`The hero text changed. ${LONG} The deploy recipe is an Elementor edit.`);
    const short = ctx.shortenNote(wp).note;
    assert.doesNotMatch(short.text, /Elementor/);
    assert.strictEqual(hasWordPressSide({ title: "x", notes: [short] }, ["ph-website/README.md"]), true);
    assert.strictEqual(hasWordPressSide({ title: "x", notes: [ctx.shortenNote(agent(LONG)).note] }, ["ph-website/README.md"]), false);
    const seo = { id: "a", title: "SEO/GEO: grocery page", status: "backlog", projectId: "p" };
    const aimed = agent(`Pages rewritten. ${LONG}\nAimed at: Acme, Globex · retail-media-12`);
    const want = workFromItems([{ ...seo, notes: [aimed] }])[0].aimedAt;
    assert.deepStrictEqual(want, [{ competitors: ["Acme", "Globex"], questions: ["retail-media-12"] }]);
    assert.deepStrictEqual(workFromItems([{ ...seo, notes: [ctx.shortenNote(aimed).note] }])[0].aimedAt, want);
    const said = agent(`Notes from the call. ${LONG}\nWe decided to keep one list.`);
    const entry = makeSources("https://x").ticket.build("a", { title: "x", notes: [ctx.shortenNote(said).note] }, [{ current: "## Now\nzebra crossing" }]);
    assert.match(entry.meta.decisions[0].text, /decided to keep one list/);
    assert.match(entry.text, /zebra crossing/, "the current state is searchable");
    assert.ok(ctx.isNoteOf(ctx.shortenNote(agent(LONG)).note, LONG));
    assert.ok(!ctx.isNoteOf(ctx.shortenNote(agent(LONG)).note, `${LONG}!`));
  });

  await test("going live writes the final summary and closes the file; leaving live opens it again; archiving does not", async () => {
    put("t2", { title: "Sort the list", status: "published-live", testSummary: "The list sorts by date.", mergedAt: AT, prNumber: 7, notes: [agent("[docs-impact] Updated: backlog-tracker/README.md")] });
    await ctx.stateRef(ctx.itemRefOf(db, "t2")).set({ current: "Decision: newest first.", updatedBy: "claude" });
    await ctx.onTicketWritten(db, FieldValue, "t2", { status: "ready-to-publish" }, card("t2"), quiet);
    assert.strictEqual(state("t2").closed, true);
    for (const want of [/# Final summary/, /Sort the list/, /2026-12-22 \(PR #7\)/, /The list sorts by date\./, /Updated: backlog-tracker\/README\.md/, /Decision: newest first\./]) assert.match(state("t2").current, want);
    const closed = JSON.stringify(state("t2"));
    await ctx.onTicketWritten(db, FieldValue, "t2", { status: "published-live" }, { ...card("t2"), status: "archived" }, quiet);
    assert.strictEqual(JSON.stringify(state("t2")), closed);
    await ctx.onTicketWritten(db, FieldValue, "t2", { status: "published-live" }, { ...card("t2"), status: "backlog" }, quiet);
    assert.strictEqual(state("t2").closed, false);
  });

  await test("a rewritten current state keeps the version it replaced, once", async () => {
    const before = { current: "old plan", updatedAt: new Date(AT), updatedBy: "claude" };
    for (let i = 0; i < 2; i++) await ctx.archiveReplacedState(db, "t3", before, { current: "new plan" });
    assert.deepStrictEqual(history("t3").map((e) => [e.kind, e.text]), [["state", "old plan"]]);
    assert.strictEqual(await ctx.archiveReplacedState(db, "t3", before, { ...before, closed: true }), 0);
  });

  await test("the tickets already on the board: converted once, archived ones left as they are", async () => {
    env.store.col("backlogItems").clear();
    const notes = [agent(LONG), { author: "backlog-automation", key: "revert:x", text: LONG, at: AT, firstAt: AT }];
    put("b1", { notes }); put("b2", { status: "published-live", notes }); put("b3", { status: "archived", notes }); put("b4", { notes: [agent("Short.")] });
    assert.strictEqual((await ctx.backfill(db, FieldValue, { limit: 1, logger: quiet })).more, true);
    let last;
    for (let i = 0; i < 3; i++) last = await ctx.backfill(db, FieldValue, { limit: 1, logger: quiet });
    assert.ok(card("b1").notes.every((n) => isShort(n.text)) && card("b2").notes.every((n) => isShort(n.text)));
    assert.deepStrictEqual([card("b1").notes[1].key, card("b1").notes[1].firstAt], ["revert:x", AT]);
    assert.strictEqual(state("b2").closed, true);
    assert.deepStrictEqual(card("b3").notes, notes);
    assert.strictEqual(state("b4"), undefined);
    assert.ok(last.skipped, "the marker ends it");
  });

  await test("a build starts from the current state, and reads a decision an agent relayed word for word", async () => {
    const said = `DECIDED: keep one list. ${LONG}`;
    put("f1", { notes: [{ author: "sam@ph.example", via: "mcp", text: said, at: AT }] });
    await ctx.shortenStoredNotes(db, "f1");
    const item = { id: "f1", ...card("f1"), dependsOnItemIds: ["dep1", "PH-12"] };
    assert.ok(item.notes[0].text.startsWith("DECIDED: keep one list."));
    assert.strictEqual((await ctx.fullNotes(db, item))[0].text, said);
    const block = ctx.buildContextBlock(item, { current: "Left: the tablet view.", updatedAt: new Date(AT), updatedBy: "claude" });
    for (const want of [/Left: the tablet view\./, /backlogItems\/dep1\/context\/state/, /at most 2 lines and 160 characters/]) assert.match(block, want);
    assert.match(block, /kanbanTasks\/PH-12\/context\/state/, "a Staff Kanban ticket's own file"); // KB-CTX
    assert.match(ctx.buildContextBlock(item, null), /No current state has been written yet/);
    const src = fs.readFileSync(path.join(__dirname, "../functions/index.js"), "utf8");
    assert.strictEqual(src.split("${ticketContext.SESSION_CONTEXT_LINE}").length, 3, "the review and the deploy fire text carry it too");
  });

  await test("the automation: one commit holds the short note and the full text, and a keyed note is replaced by its stored form", async () => {
    const key = path.join(os.tmpdir(), `ticket-context-sa-${process.pid}.json`);
    const { privateKey } = require("crypto").generateKeyPairSync("rsa", { modulusLength: 2048 });
    fs.writeFileSync(key, JSON.stringify({ client_email: "t@t", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
    process.env.GOOGLE_APPLICATION_CREDENTIALS = key;
    const commits = [];
    global.fetch = async (url, o = {}) => {
      if (url.endsWith(":commit")) commits.push(JSON.parse(o.body).writes);
      return { ok: true, status: 200, json: async () => ({ access_token: "t", expires_in: 3600 }), text: async () => "" };
    };
    const auto = require("../scripts/run-backlog-automation.js");
    const item = { id: "X", notes: [] };
    await auto.patchItem("X", { status: "backlog", notes: await auto.appendNote(item, `First result. ${LONG}`, { key: "k" }) });
    const [w, h] = commits[0];
    const stored = w.updateTransforms[0].appendMissingElements.values[0];
    assert.strictEqual(stored.mapValue.fields.text.stringValue, "First result.");
    assert.strictEqual(h.update.name, `${w.update.name}/contextHistory/${stored.mapValue.fields.contextId.stringValue}`);
    assert.strictEqual(h.update.fields.text.stringValue, `First result. ${LONG}`);
    assert.ok(h.update.fields.at.timestampValue, "a real timestamp, so the history sorts");
    await auto.patchItem("X", { notes: await auto.appendNote(item, "Second result.", { key: "k" }) });
    assert.deepStrictEqual(commits[1][0].transform.fieldTransforms[0].removeAllFromArray.values, [stored], "what is removed is what the card holds");
    assert.strictEqual(commits[1].length, 2, "a note within the limit writes no history");
    fs.unlinkSync(key);
  });

  await test("what a person sees: where the ticket stands, tags as words, and a read-only file", async () => {
    const v = await import("../public/js/ticket-context-view.js");
    assert.deepStrictEqual(v.standingLines({ line: "Ready to test", waitingOn: "tester" }), ["Ready to test", "Next: someone tests it."]);
    assert.strictEqual(v.standingHTML(null), "");
    assert.deepStrictEqual(v.noteTag(agent("[docs-impact] Documents updated.")), { label: "Docs", text: "Documents updated." });
    assert.deepStrictEqual(v.noteTag({ author: "sam@ph.example", text: "[build] mine" }), { label: "", text: "[build] mine" }, "a person's words are shown as typed");
    const md = (s) => `<i>${s.length}</i>`;
    assert.match(v.stateHTML({ current: "x", closed: true, updatedBy: "claude" }, md), /Closed: this ticket is live · by Claude/);
    assert.match(v.stateHTML(null, md), /No agent has written/);
    assert.doesNotMatch(v.historyHTML([{ kind: "build", author: "<b>", text: "x" }], md), /<b>·|<b> ·/);
  });

  console.log(failed ? `\n${failed} failed` : "\nall passed");
  process.exit(failed ? 1 : 0);
})();
