// node ph-website/tests/elementor-cache.test.mjs : clearing Elementor's cache always warms the site again (ticket VRtE4SUG5a6tJcRk39rL,
// tools/elementor-cache.mjs), against a fake site that behaves as the live one did on 24 Dec 2026: the clear deletes the generated
// stylesheets, a plain request is answered from the edge without PHP, and only a request with a cache-busting query writes them again.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { warm, clearElementorCache, elementorStylesheets, sampleOf, worstCode } from "../tools/elementor-cache.mjs";
import * as answers from "../tools/answer-sections.mjs";
import * as migration from "../tools/faq-migration.mjs";
import { IDS as PILOT_IDS, entryHtml, plain } from "../tools/faq-entries.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error("FAIL: " + m); } };
const SITE = "https://personalisationhub.com";
const CSS = (id) => `${SITE}/wp-content/uploads/elementor/css/post-${id}.css`;

/** Posts and help articles are drawn by a Theme Builder template: its stylesheet is linked by them and by no page. */
const POST_CSS = 10142, HELP_CSS = 9485;
const POSTS = { "/": 2389, "/first-post/": POST_CSS, "/second-post/": POST_CSS };
const HELP = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`/support-centre/a/article-${i + 1}/`, HELP_CSS]));
const CATS = { "/category/one/": 10147, "/category/two/": 10147 };
/** The live index of 25 Dec 2026: posts before pages, then help articles and categories. */
const LIVE = { "post-sitemap1": POSTS, "page-sitemap1": null, "ph_help_article-sitemap1": HELP, "category-sitemap1": CATS };

/** pages: path => stylesheet id. `rules(url, count)` may answer first. `maps`: the sitemaps in index order (null: `pages`). */
function site(pages, rules = () => null, maps = { "post-sitemap1": POSTS, "page-sitemap1": null }) {
  maps = Object.fromEntries(Object.entries(maps).map(([k, v]) => [k, v || pages]));
  const all = Object.assign({}, ...Object.values(maps));
  const s = { files: new Set(["6", ...Object.values(all)].map(String)), log: [], waits: [], out: [], inFlight: 0, most: 0 };
  s.clear = () => { s.log.push("CLEAR"); s.files.clear(); };
  s.sleep = async (ms) => { s.waits.push(ms); };
  const res = (status, text) => ({ status, text: async () => text });
  s.fetch = async (url, init) => {
    s.inFlight++; s.most = Math.max(s.most, s.inFlight);
    await new Promise((r) => setImmediate(r));
    s.inFlight--;
    s.log.push(url);
    const own = rules(url, s.log.filter((u) => u === url).length);
    if (own instanceof Error) throw own;
    if (own) return res(...own);
    const u = new URL(url);
    if (u.pathname === "/sitemaps.xml") return res(200, Object.keys(maps).map((m) => `<sitemap><loc>${SITE}/${m}.xml</loc></sitemap>`).join(""));
    const map = maps[u.pathname.slice(1, -4)];
    if (map) return res(200, Object.keys(map).map((p) => `<url><loc>${SITE}${p}</loc><image:image><image:loc><![CDATA[${SITE}/x.png]]></image:loc></image:image></url>`).join(""));
    const css = /css\/post-(\d+)\.css/.exec(u.pathname);
    if (css) return s.files.has(css[1]) ? res(200, "a{}") : res(init.redirect === "manual" ? 302 : 404, "");
    const id = all[u.pathname];
    if (!id) return res(404, "");
    if (u.searchParams.has("nc")) { s.files.add("6"); s.files.add(String(id)); }
    return res(200, `<link rel='stylesheet' id='x' href='${CSS(6)}?ver=1' media='all' /><link rel="stylesheet" href="/wp-content/uploads/elementor/css/post-${id}.css?ver=2&#038;a=1"><link rel="preload" href="${CSS(999)}"><link rel="stylesheet" href="${SITE}/wp-content/themes/a.css">`);
  };
  s.opts = { fetch: s.fetch, sleep: s.sleep, log: (m) => s.out.push(m), clear: s.clear };
  return s;
}
const PAGES = { "/": 2389, "/personalisation/": 3566, "/white-label-retail-media-platform/": 3266 };

const at = (s, p) => s.log.filter((u) => u !== "CLEAR" && new URL(u).pathname === p);

/* one exit code from several: a failure beats could not check beats a pass */
ok(worstCode(1, 2) === 1 && worstCode(2, 1) === 1 && worstCode(0, 1, 2) === 1, "worstCode: 1 beats 2, in any order");
ok(worstCode(0, 2) === 2 && worstCode(2, 0) === 2 && worstCode(2, 2) === 2, "worstCode: 2 beats 0");
ok(worstCode(0, 0) === 0 && worstCode() === 0, "worstCode: all passed is 0");
ok(worstCode(undefined) === 1 && worstCode(0, 3) === 1, "worstCode: an unknown code is a failure, never a pass");
/* the sample of a long sitemap */
{
  const list = Array.from({ length: 140 }, (_, i) => i);
  const got = sampleOf(list);
  ok(got.length === 10 && new Set(got).size === 10 && got[0] === 0 && got[9] === 139 && JSON.stringify(got) === JSON.stringify(sampleOf(list)), "sample: ten, spread over the list, first and last included, the same every time: " + got);
  ok(sampleOf(list.slice(0, 10)).length === 10 && sampleOf([5]).length === 1 && new Set(sampleOf(list.slice(0, 11))).size === 10, "sample: a short list is taken whole");
}
/* which stylesheets a page needs */
{
  const got = elementorStylesheets(`<link rel='stylesheet' href='${CSS(1)}?ver=1' /><link href="${CSS(1)}?ver=1" rel="stylesheet"><link rel=preload href="${CSS(2)}"><link rel="stylesheet" href="/wp-content/uploads/elementor/css/local-1-frontend-desktop.css?a=1&amp;b=2"><link rel="stylesheet" href="/style.css">`);
  ok(JSON.stringify(got) === JSON.stringify([`${CSS(1)}?ver=1`, `${SITE}/wp-content/uploads/elementor/css/local-1-frontend-desktop.css?a=1&b=2`]), "stylesheets: Elementor's own, once each, absolute, entities decoded: " + JSON.stringify(got));
}
/* the incident: the clear leaves the files deleted, a plain request does not repair them, the helper does */
{
  const s = site(PAGES);
  s.clear();
  await s.fetch(SITE + "/", {});
  ok((await s.fetch(CSS(2389), { redirect: "manual" })).status === 302, "fixture: after a clear, a plain request does not bring the stylesheet back");
}
{
  const s = site(PAGES);
  const r = await clearElementorCache(s.opts);
  ok(r.code === 0 && r.pages === 5 && r.sheets === 5 && !r.missing.length && !r.unchecked.length, "clear: three pages and two posts warmed, the five stylesheets answer 200: " + JSON.stringify(r));
  ok(s.log[0] === "CLEAR" && s.log.filter((u) => u === "CLEAR").length === 1, "clear: once, first");
  ok(s.out.at(-1) === "  warmed 5 addresses (in full: page 3, post 2), 5 Elementor stylesheets: all answer 200", "warm: says what it covered: " + s.out.at(-1));
  const EVERY = [...new Set([...Object.keys(PAGES), ...Object.keys(POSTS)])];
  const pageAt = (p) => s.log.map((u, i) => [u, i]).filter(([u]) => u !== "CLEAR" && new URL(u).pathname === p);
  ok(EVERY.every((p) => pageAt(p).length === 1 && /[?&]nc=\d+/.test(pageAt(p)[0][0])), "warm: every page and every post requested exactly once, with a cache-busting query (the home page is in both sitemaps)");
  const firstCss = s.log.findIndex((u) => u.includes("/elementor/css/"));
  ok(EVERY.every((p) => pageAt(p)[0][1] < firstCss), "warm: every page and post renders before any stylesheet is judged");
  ok(!s.log.some((u) => /format=md|x\.png|post-999/.test(u)), "warm: no twin, image or preload requested");
  ok(at(s, new URL(CSS(POST_CSS)).pathname).length === 1, "warm: the posts' template stylesheet, which no page links, is read once");
  ok(s.log.filter((u) => u.includes("/elementor/css/")).every((u) => !/nc=/.test(u)), "warm: stylesheets are read at the address a visitor uses");
  ok(s.most <= 2, "polite: at most two requests at once");
}
/* the review's case: the posts' template stylesheet is gone, and no page links it */
{
  const s = site(PAGES, (u) => (u.includes(`/post-${POST_CSS}.css`) ? [404, ""] : null));
  const r = await clearElementorCache(s.opts);
  ok(r.code === 1 && r.missing.length === 1 && /post-10142\.css.* on \/(first|second)-post\/, \/(first|second)-post\/: HTTP 404/.test(r.missing[0]), "posts: a missing template stylesheet exits 1 and names the posts: " + r.missing);
  ok(s.out.some((l) => l.startsWith("  FAIL ") && l.includes("-post/")) && / 1 missing, 0 could not be checked$/.test(s.out.at(-1)), "posts: the output names them and does not say all is well: " + s.out.at(-1));
}
/* the other sitemaps in the index: short ones in full, long ones by sample */
{
  const s = site(PAGES, undefined, LIVE);
  const r = await clearElementorCache(s.opts);
  const help = Object.keys(HELP).filter((p) => at(s, p).length);
  ok(r.code === 0 && s.out.at(-1) === "  warmed 17 addresses (in full: page 3, post 2, category 2; sampled: ph_help_article 10 of 25), 7 Elementor stylesheets: all answer 200", "sitemaps: the output says what was covered in full and what was sampled: " + s.out.at(-1));
  ok(help.length === 10 && help.includes("/support-centre/a/article-1/") && help.includes("/support-centre/a/article-25/") && help.every((p) => at(s, p).length === 1 && /nc=\d/.test(at(s, p)[0])), "sitemaps: ten help articles once each, past the edge");
  ok(Object.keys(CATS).every((p) => at(s, p).length === 1), "sitemaps: every category");
  const again = site(PAGES, undefined, LIVE);
  await warm(again.opts);
  ok(JSON.stringify(Object.keys(HELP).filter((p) => at(again, p).length)) === JSON.stringify(help), "sitemaps: the same sample every run");
}
{
  const s = site(PAGES, (u) => (u.includes(`/post-${HELP_CSS}.css`) ? [302, ""] : null), LIVE);
  const r = await warm(s.opts);
  ok(r.code === 1 && /post-9485\.css.* on \/support-centre\/a\/article-/.test(r.missing[0]), "sitemaps: a missing help article stylesheet exits 1: " + r.missing);
}
{
  const s = site(PAGES, undefined, { "page-sitemap1": null, "post-sitemap1": { "/first-post/": POST_CSS }, "post-sitemap2": { "/second-post/": POST_CSS }, "new_type-sitemap1": { "/new/thing/": 77 } });
  const r = await warm(s.opts);
  ok(r.code === 0 && r.coverage === "in full: page 3, post 2, new_type 1" && at(s, "/new/thing/").length === 1, "sitemaps: a second post sitemap and a type nobody named are covered: " + r.coverage);
}
{
  const s = site(PAGES, (u) => (u.includes("/post-sitemap1.xml") ? [429, ""] : null), LIVE);
  const r = await warm(s.opts);
  ok(r.code === 2 && !r.missing.length && r.unchecked.length === 1 && /post-sitemap1\.xml: HTTP 429/.test(r.unchecked[0]) && r.pages === 15, "sitemaps: one that is rate limited is could not check, and the others are still warmed: " + JSON.stringify(r.unchecked));
}
{
  const s = site(PAGES, undefined, { "page-sitemap1": null });
  const r = await warm(s.opts);
  ok(r.code === 2 && r.pages === 3 && /the post sitemap lists no addresses/.test(r.unchecked[0]), "sitemaps: an index without posts is never a pass");
}
/* a stylesheet that stays missing */
{
  const s = site(PAGES, (u) => (u.startsWith(CSS(3566)) ? [302, ""] : null));
  const r = await warm(s.opts);
  ok(r.code === 1 && r.missing.length === 1 && /post-3566\.css.* on \/personalisation\/: HTTP 302/.test(r.missing[0]), "missing: named with its page, exit 1: " + r.missing);
  ok(s.log.filter((u) => new URL(u).pathname === "/personalisation/").length === 2, "missing: its page is rendered once more before it is reported");
}
{
  const s = site(PAGES, (u, k) => (u.startsWith(CSS(3566)) && k === 1 ? [404, ""] : null));
  ok((await warm(s.opts)).code === 0, "missing at first, there after one more render: passes");
}
{
  const s = site(PAGES, (u) => (u.startsWith(SITE + "/personalisation/") ? [500, ""] : null));
  const r = await warm(s.opts);
  ok(r.code === 1 && /\/personalisation\/: HTTP 500/.test(r.missing[0]), "a page that does not render is a failure");
}
/* the edge: 429 and challenge pages are waited out, and never read as "missing" */
{
  const seen = {};
  const s = site(PAGES, (u) => { const p = new URL(u).pathname; seen[p] = (seen[p] || 0) + 1; return p === "/personalisation/" && seen[p] < 3 ? (seen[p] === 1 ? [429, ""] : [403, "<title>Just a moment...</title>"]) : null; });
  const r = await warm(s.opts);
  ok(r.code === 0 && s.waits.length === 2 && s.waits[0] === 10000 && s.waits[1] === 20000, "edge: a 429 then a challenge are retried with growing waits: " + s.waits);
}
{
  const s = site(PAGES, (u) => (u.includes("/elementor/css/") ? [429, ""] : null));
  const r = await warm(s.opts);
  ok(r.code === 2 && !r.missing.length && r.unchecked.length === 5 && s.out.some((l) => /COULD NOT CHECK .*HTTP 429/.test(l)), "edge: a limit that does not clear is could not check (exit 2), never missing");
  ok(s.waits.reduce((a, b) => a + b, 0) <= 180000, "edge: the whole run waits three minutes at most");
}
{
  const s = site(PAGES, (u) => (/sitemaps\.xml/.test(u) ? new Error("fetch failed") : null));
  const r = await warm(s.opts);
  ok(r.code === 2 && /sitemaps\.xml: fetch failed/.test(r.unchecked[0]), "the sitemap cannot be read: could not check, never a pass");
}
{
  let aborted = 0;
  const s = site(PAGES);
  const slow = (url, init) => (/\/personalisation\//.test(url) ? new Promise(() => init.signal.addEventListener("abort", () => aborted++)) : s.fetch(url, init));
  const r = await warm({ ...s.opts, fetch: slow, timeout: 20 });
  ok(r.code === 2 && !r.missing.length && r.unchecked.length === 1 && /^\/personalisation\/: no answer in 0\.02 seconds$/.test(r.unchecked[0]), "a request that never answers is could not check (exit 2), never missing: " + JSON.stringify(r.unchecked));
  ok(aborted === 5 && r.pages === 5, "timeout: the request is dropped and tried five times, and the rest is still checked");
}
{
  const s = site(PAGES);
  const stuck = async (url, init) => (/\/personalisation\//.test(url) ? { status: 200, text: () => new Promise(() => {}) } : s.fetch(url, init));
  ok((await warm({ ...s.opts, fetch: stuck, timeout: 20 })).code === 2, "timeout: an answer that stops half way counts too");
}
{
  const s = site(PAGES);
  const r = await clearElementorCache({ ...s.opts, clear: () => { throw Object.assign(new Error("x"), { stderr: "HTTP 429 from the site\nmore" }); } });
  ok(r.code === 2 && r.pages === 5 && r.unchecked.some((m) => /the clear: HTTP 429 from the site$/.test(m)), "a clear that failed is still warmed, and is never code 0");
}
{
  const s = site(PAGES);
  const r = await warm({ ...s.opts, pages: ["/personalisation/"] });
  ok(r.code === 0 && r.pages === 1 && !s.log.some((u) => /sitemap/.test(u)) && /^  warmed 1 address \(the addresses given\), 2 /.test(s.out.at(-1)), "--pages: only those pages: " + s.out.at(-1));
}
/* the tools' own commands, start to exit code, in a process whose site is elementor-cache-site.mjs: a rate limit never hides a failure */
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "elementor-cache-"));
  const run = (tool, args, fixture) => {
    const file = path.join(tmp, "site.json");
    fs.writeFileSync(file, JSON.stringify(fixture));
    const x = spawnSync("node", ["--import", pathToFileURL(path.join(here, "elementor-cache-site.mjs")).href, path.join(here, "..", "tools", tool), "apply", ...args, "--snapshots", path.join(tmp, "snapshots")], { encoding: "utf8", timeout: 60000, env: { ...process.env, FAKE_SITE: file, PH_WP_MCP_AUTH: "not-a-login" } });
    return { code: x.status, out: x.stdout + x.stderr, clears: (x.stdout.match(/^fake site: clear/gm) || []).length };
  };
  const show = (r) => `exit ${r.code}\n${r.out.slice(-900)}`;
  const pageHtml = (list) => `<script type="application/ld+json">${JSON.stringify({ "@type": "FAQPage", mainEntity: list.map((e) => ({ "@type": "Question", name: e.question, acceptedAnswer: { "@type": "Answer", text: e.text } })) })}</script><div class="ph-faq-loop">${list.map((e, i) => entryHtml(e.question, `<p>${e.text}</p>`, i + 1)).join("")}</div>`;

  // answer-sections.mjs apply: one page gets its container
  const pg = answers.PAGES[0];
  const sections = (clears, lost = false) => run("answer-sections.mjs", ["--pages", String(pg.pageId)], { clears, lost, entries: {}, pages: { [pg.pageId]: { path: pg.path, data: JSON.stringify([{ id: "band", elements: [{ id: pg.embed, elements: [] }] }]), html: "", md: "" } } });
  let r = sections(["fails"], true);
  ok(r.code === 1 && r.clears === 1 && /NOT as expected after the write/.test(r.out) && /COULD NOT CHECK|could not clear/.test(r.out), "answer-sections.mjs: a failed write, then a clear that could not be checked, exits 1: " + show(r));
  r = sections(["fails"]);
  ok(r.code === 2 && /written and read back/.test(r.out), "answer-sections.mjs: a good write, then a clear that could not be checked, exits 2: " + show(r));
  r = sections(["missing"]);
  ok(r.code === 1, "answer-sections.mjs: a good write, then a missing stylesheet, exits 1: " + show(r));
  r = sections(["ok"]);
  ok(r.code === 0, "answer-sections.mjs: all well exits 0: " + show(r));

  // faq-migration.mjs apply --all: every page is cleared and checked in turn (they have moved already, so nothing is written)
  const plan = migration.plan();
  const moved = { pages: {}, entries: {} };
  for (const p of migration.PAGES) {
    const list = plan.entries.filter((e) => e.ownerPageId === p.pageId);
    const text = (a) => a.replace(/\[([^\[\]]+)\]\(([^()\s]+)\)/g, "$1");
    moved.pages[p.pageId] = { path: p.path, data: JSON.stringify([{ id: migration.idsFor(p.pageId).embed, elements: [] }]), html: pageHtml(list.map((e) => ({ question: e.question, text: text(e.answer) }))), md: list.map((e) => `### ${e.question}\n\n${e.answer}`).join("\n\n") };
    moved.entries[p.pageId] = list.map((e) => ({ status: "publish", bank_id: e.id, question: e.question, order: e.order }));
  }
  r = run("faq-migration.mjs", ["--all"], { ...moved, clears: ["missing", "fails"] });
  ok(r.code === 1 && r.clears === migration.PAGES.length && /FAIL .*post-6\.css/.test(r.out), "faq-migration.mjs: a missing stylesheet on the first page, then clears that could not be checked, exits 1: " + show(r));
  r = run("faq-migration.mjs", ["--all"], { ...moved, clears: ["ok", "fails"] });
  ok(r.code === 2, "faq-migration.mjs: passes, then clears that could not be checked, exits 2: " + show(r));
  r = run("faq-migration.mjs", ["--all"], { ...moved, clears: ["ok"] });
  ok(r.code === 0, "faq-migration.mjs: all well exits 0: " + show(r));
  const home = migration.PAGES[0];
  r = run("faq-migration.mjs", ["--page", String(home.pageId)], { ...moved, pages: { [home.pageId]: { ...moved.pages[home.pageId], data: "[]", html: "<p>The page before the write.</p>" } }, lost: true, clears: ["fails"] });
  ok(r.code === 1 && r.clears === 2 && /append a container/.test(r.out) && /restoring the page/.test(r.out), "faq-migration.mjs: a failed write, then a clear that could not be checked, exits 1: " + show(r));

  // faq-entries.mjs apply: the pilot page, whose check may clear once more by itself
  const pilot = migration.PAGES.find((p) => p.pageId === 10927);
  const faq = [["First?", "One."], ["Second?", "Two."]].map(([question, text], i) => ({ id: i + 1, status: "publish", bank_id: "b" + i, question, text, answer_html: `<p>${text}</p>`, order: i + 1 }));
  const md = faq.map((e) => `### ${e.question}\n\n${plain(e.answer_html).trim()}`).join("\n\n");
  const entries = (clears, stale) => run("faq-entries.mjs", [], { clears, entries: { 10927: faq }, texts: { "/llms-full.txt": md }, staleFor: stale ? { [pilot.path]: '<div class="ph-cmp-faq"></div>' } : {}, pages: { 10927: { path: pilot.path, data: JSON.stringify([{ id: PILOT_IDS.embed, elements: [] }]), html: pageHtml(faq), md } } });
  r = entries(["missing", "fails"], true);
  ok(r.code === 1 && r.clears === 2 && !/restoring/.test(r.out), "faq-entries.mjs: a missing stylesheet, then its check's own clear that could not be checked, exits 1 and keeps the page: " + show(r));
  r = entries(["ok", "fails"], true);
  ok(r.code === 2 && r.clears === 2, "faq-entries.mjs: a pass, then a clear that could not be checked, exits 2: " + show(r));
  r = entries(["ok"]);
  ok(r.code === 0 && r.clears === 1, "faq-entries.mjs: all well exits 0: " + show(r));
  fs.rmSync(tmp, { recursive: true, force: true });
}
/* no tool can clear without warming */
{
  const dir = path.join(here, "..", "tools");
  const src = (f) => fs.readFileSync(path.join(dir, f), "utf8");
  const code = (f) => src(f).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
  const tools = fs.readdirSync(dir).filter((f) => f.endsWith(".mjs") && f !== "elementor-cache.mjs");
  ok(tools.filter((f) => /elementor-clear-cache/.test(code(f))).length === 0, "only elementor-cache.mjs calls elementor-clear-cache");
  const users = tools.filter((f) => /clearElementorCache/.test(code(f)));
  ok(["answer-sections.mjs", "faq-entries.mjs", "faq-migration.mjs"].every((f) => users.includes(f)), "the three tools that clear use the helper");
  for (const f of users) {
    const calls = code(f).match(/(?:await )?clearElementorCache\(/g) || [];
    ok(calls.length > 0 && calls.every((c) => c.startsWith("await ")), `${f}: every clear is awaited, so nothing is read before the site is warm`);
    ok(/worstCode\(/.test(code(f)) && !/Math\.max\([^\n]*clearElementorCache|\.code \|\|/.test(code(f)), `${f}: its exit code is combined by the shared worstCode()`);
  }
  ok(!/export (async )?function callClear/.test(src("elementor-cache.mjs")), "the bare clear is not exported");
}
console.log(`elementor-cache: ${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
