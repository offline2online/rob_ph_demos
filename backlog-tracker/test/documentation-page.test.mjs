// Pure helpers of Support › Documentation (public/js/documentation-page.js).
import assert from "node:assert";
import { childrenOf, descendantIds, pathOf, plainText, matchesFilter, searchDocs, snippetFor, docReaderInfo, readerDate, isSyncedDoc } from "../public/js/documentation-core.js";

const cats = [
  { id: "a", name: "Architecture", order: 1 },
  { id: "p", name: "Product", order: 0 },
  { id: "a1", name: "Solution design", parentId: "a", order: 0 },
  { id: "a11", name: "Appendices", parentId: "a1", order: 0 },
  { id: "x", name: "Archive", order: 9 },
];
assert.deepStrictEqual(childrenOf(cats, null).map((c) => c.id), ["p", "a", "x"], "top level by order");
assert.deepStrictEqual(descendantIds(cats, "a"), ["a", "a1", "a11"], "nests to any depth");
assert.deepStrictEqual(pathOf(cats, "a11").map((c) => c.name), ["Architecture", "Solution design", "Appendices"]);
assert.deepStrictEqual(pathOf([{ id: "l", parentId: "l", name: "Loop" }], "l").map((c) => c.id), ["l"], "a loop cannot hang");
assert.strictEqual(plainText("<p>Hello&nbsp;<strong>world</strong></p><pre>x &amp; y</pre>"), "Hello world x & y");
assert.ok(matchesFilter({ needsReview: true }, "needs-review") && !matchesFilter({ status: "published" }, "draft") && matchesFilter({}, "all"));

const arts = [
  { id: "1", title: "EKS deployment", bodyMd: "<p>Terraform and helm</p>", order: 0 },
  { id: "2", title: "Cost plan", summary: "EKS cost", bodyMd: "<p>scale down</p>", order: 1 },
  { id: "3", title: "Notes", bodyMd: "<p>mentions eks once with helm</p>", order: 2 },
];
const textOf = (a) => plainText(a.bodyMd).toLowerCase();
assert.deepStrictEqual(searchDocs(arts, "eks", textOf).map((a) => a.id), ["1", "2", "3"], "title, then summary, then body");
assert.deepStrictEqual(searchDocs(arts, "eks helm", textOf).map((a) => a.id), ["1", "3"], "every word must match");
assert.deepStrictEqual(searchDocs(arts, "  ", textOf), []);
assert.ok(snippetFor("a".repeat(100) + " needle " + "b".repeat(300), "needle").startsWith("…"));

// The read-only reader's header (#doc/<id>).
const info = docReaderInfo({ categoryId: "a11", docType: "reference", status: "draft", needsReview: true, updatedAt: { toDate: () => new Date(Date.UTC(2026, 10, 21, 12)) }, source: { system: "confluence", path: "Platform", lastUpdated: "2026-03-20" } }, cats);
assert.deepStrictEqual(info.path, ["Architecture", "Solution design", "Appendices"]);
assert.strictEqual(info.typeLabel, "Reference");
assert.strictEqual(info.updated, "Updated 21 Nov 2026");
assert.deepStrictEqual(info.badges.map((b) => b.label), ["Draft", "Needs review"]);
assert.strictEqual(info.source, "Carried over from Confluence (Platform), last updated there 2026-03-20.");
const plain = docReaderInfo({ categoryId: "x", status: "published" }, cats);
assert.deepStrictEqual([plain.typeLabel, plain.updated, plain.source, plain.badges.map((b) => b.label)], ["", "", "", ["Archived"]], "a document under Archive reads as archived");
assert.strictEqual(readerDate(null), "");
assert.strictEqual(readerDate("not a date"), "");
// A document synced from GitHub (functions/drawio-doc.js): where from, when, which commit; no Edit.
const gh = { categoryId: "a11", source: { system: "github", repo: "offline2online/diagrams", ref: "develop", path: "architectural_diagram.drawio", commit: "a1b2c3d4e5f6", syncedAt: "2026-12-05T01:00:00.000Z" } };
const ghInfo = docReaderInfo(gh, cats);
assert.strictEqual(ghInfo.synced, true);
assert.strictEqual(ghInfo.source, "Synced from GitHub (offline2online/diagrams · develop · architectural_diagram.drawio). Last synced 5 Dec 2026 from commit a1b2c3d. Edit the source file, not this page.");
assert.strictEqual(docReaderInfo({ ...gh, source: { ...gh.source, commit: null } }, cats).source, "Synced from GitHub (offline2online/diagrams · develop · architectural_diagram.drawio). Not synced yet. Edit the source file, not this page.");
assert.strictEqual(isSyncedDoc(gh), true);
assert.strictEqual(isSyncedDoc({ source: { system: "confluence" } }), false);
assert.strictEqual(info.synced, false);
console.log("documentation-page: ok");
