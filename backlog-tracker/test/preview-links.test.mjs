// Preview links on PH Website tickets (73agiaIxnNmO4OGchNw4, 14 Dec 2026).
//
// functions/preview-links.js (the automation's guard, the MCP server) and
// public/js/preview-links.js (the board) must read a card's previewLinks the
// same way; the guard refuses a PH Website patch with no working link and no
// stated reason, and leaves every other project alone.
//   cd backlog-tracker/test && node preview-links.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as web from "../public/js/preview-links.js";

const require = createRequire(import.meta.url);
const srv = require("../functions/preview-links.js");
const here = path.dirname(fileURLToPath(import.meta.url));

let failed = 0;
const test = (name, fn) => {
  try { fn(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.stack}`); }
};

const PH = srv.PH_WEBSITE_PROJECT_ID;
const ok = (over = {}) => ({ label: "Test post", url: "https://personalisationhub.com/?p=1&preview=true", kind: "post", httpStatus: 200, verifiedVia: "wp-rest-edit", ...over });
const CASES = [
  [],
  [ok()],
  [ok({ url: "javascript:alert(1)" })],
  [ok({ url: "http://personalisationhub.com/?p=1" })],
  [ok({ url: "https://offline2online.com/?p=1" })],
  [ok({ url: "https://evilpersonalisationhub.com/?p=1" })],
  [ok({ url: "https://staging.personalisationhub.com/x/" })],
  [ok({ url: "https://user:pw@personalisationhub.com/" })],
  [ok({ label: "" , kind: "snippet" })],
  [ok({ httpStatus: 404 }), ok({ httpStatus: "200", label: "x".repeat(300) })],
  [null, "str", ok({ url: 5 })],
  Array.from({ length: 30 }, (_, i) => ok({ url: `https://personalisationhub.com/?p=${i}` })),
];

test("board and server read previewLinks the same way", () => {
  for (const links of CASES) {
    const item = { previewLinks: links };
    const a = web.previewLinksOf(item);
    const b = srv.previewLinksOf(item).map(({ label, url, kind, httpStatus, working }) => ({ label, url, kind, httpStatus, working }));
    assert.deepEqual(a, b, JSON.stringify(links).slice(0, 120));
  }
  for (const r of [undefined, "", "n/a", "no page here", "Snippet-only code change, nothing to preview.", 7]) {
    assert.equal(web.previewNotApplicableReason({ previewNotApplicable: r }), srv.previewNotApplicableReason({ previewNotApplicable: r }), String(r));
  }
});

test("only https links on personalisationhub.com are kept", () => {
  const kept = (url) => srv.previewLinksOf({ previewLinks: [ok({ url })] }).length === 1;
  assert.ok(kept("https://personalisationhub.com/?p=1&preview=true"));
  assert.ok(kept("https://www.personalisationhub.com/?page_id=9&preview=true"));
  assert.ok(kept("https://staging.personalisationhub.com/blog/x/"));
  for (const u of ["javascript:alert(1)", "http://personalisationhub.com/", "https://offline2online.com/", "https://evilpersonalisationhub.com/", "https://user:pw@personalisationhub.com/", "not a url"]) assert.ok(!kept(u), u);
  assert.equal(srv.previewLinksOf({ previewLinks: CASES[11] }).length, 20, "at most 20");
});

test("the guard refuses a PH Website patch with no working link and no reason", () => {
  const r = srv.previewLinkRefusal({ projectId: PH });
  assert.ok(r && /Not built: a PH Website ticket needs at least one working preview link/.test(r.why));
  assert.ok(/no preview link/.test(r.why));
  const r2 = srv.previewLinkRefusal({ projectId: PH, previewLinks: [ok({ httpStatus: 404 })] });
  assert.ok(r2 && /none checked as working/.test(r2.why), "a link that did not answer 200 does not count");
  assert.ok(srv.previewLinkRefusal({ projectId: PH, previewLinks: [ok({ url: "https://offline2online.com/" })] }), "another site does not count");
  assert.ok(srv.previewLinkRefusal({ projectId: PH, previewNotApplicable: "n/a" }), "a reason has to say something");
});

test("the guard lets a working link or a stated reason through, and ignores other projects", () => {
  assert.equal(srv.previewLinkRefusal({ projectId: PH, previewLinks: [ok()] }), null);
  assert.equal(srv.previewLinkRefusal({ projectId: PH, previewLinks: [ok({ httpStatus: 404 }), ok()] }), null);
  assert.equal(srv.previewLinkRefusal({ projectId: PH, previewNotApplicable: "Snippet-only code change, no post or page content." }), null);
  assert.equal(srv.previewLinkRefusal({ projectId: "oTcLAbnhUUO2S7NkbsuV" }), null);
  assert.equal(srv.previewLinkRefusal({}), null);
});

test("the card's HTML: one Preview button, labelled buttons when several, escaped, or the reason", () => {
  const one = web.previewLinksHTML({ previewLinks: [ok()] });
  assert.equal((one.match(/class="preview-link-btn/g) || []).length, 1);
  assert.match(one, /preview-link-text">Preview</);
  assert.match(one, /target="_blank" rel="noopener"/);
  assert.match(one, /material-symbols-outlined/);
  const two = web.previewLinksHTML({ previewLinks: [ok({ label: "<b>Post</b>" }), ok({ kind: "page", label: "Pricing" })] }, "modal");
  assert.match(two, /preview-links-modal/);
  assert.match(two, /Preview: &lt;b&gt;Post&lt;\/b&gt;/);
  assert.match(two, /Preview: Pricing/);
  assert.ok(!/<b>Post/.test(two), "labels are escaped");
  assert.match(web.previewLinksHTML({ previewLinks: [ok({ httpStatus: null })] }), /preview-link-unchecked/);
  assert.match(web.previewLinksHTML({ previewNotApplicable: "Snippet-only code change, nothing to preview." }), /No preview: Snippet-only code change/);
  assert.equal(web.previewLinksHTML({}), "");
  assert.equal(web.previewLinksHTML({ previewLinks: [ok({ url: "javascript:x" })] }), "");
});

test("the automation guards processApplyPatch with it, and the rules keep both fields the pipeline's", () => {
  const auto = fs.readFileSync(path.join(here, "..", "scripts", "run-backlog-automation.js"), "utf8");
  assert.match(auto, /require\("\.\.\/functions\/preview-links"\)/);
  const body = auto.slice(auto.indexOf("async function processApplyPatch("));
  const guard = body.indexOf("previewLinkRefusal(item)");
  assert.ok(guard > 0 && guard < body.indexOf("modelGuardRefusal(item)"), "checked before anything lands");
  const rules = fs.readFileSync(path.join(here, "..", "firestore.rules"), "utf8");
  assert.match(rules, /"previewLinks", "previewNotApplicable"/);
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("preview-links: all passed");
