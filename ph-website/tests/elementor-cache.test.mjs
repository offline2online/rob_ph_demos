// node ph-website/tests/elementor-cache.test.mjs : clearing Elementor's cache always warms the site again (ticket VRtE4SUG5a6tJcRk39rL,
// tools/elementor-cache.mjs), against a fake site that behaves as the live one did on 24 Dec 2026: the clear deletes the generated
// stylesheets, a plain request is answered from the edge without PHP, and only a request with a cache-busting query writes them again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { warm, clearElementorCache, elementorStylesheets } from "../tools/elementor-cache.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let n = 0, fails = 0;
const ok = (c, m) => { n++; if (!c) { fails++; console.error("FAIL: " + m); } };
const SITE = "https://personalisationhub.com";
const CSS = (id) => `${SITE}/wp-content/uploads/elementor/css/post-${id}.css`;

/** pages: path => page id. `rules(url, count)` may answer first. */
function site(pages, rules = () => null) {
  const s = { files: new Set(["6", ...Object.values(pages)].map(String)), log: [], waits: [], out: [], inFlight: 0, most: 0 };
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
    if (u.pathname === "/sitemaps.xml") return res(200, `<loc>${SITE}/post-sitemap1.xml</loc><loc>${SITE}/page-sitemap1.xml</loc>`);
    if (u.pathname === "/page-sitemap1.xml") return res(200, Object.keys(pages).map((p) => `<url><loc>${SITE}${p}</loc><image:image><image:loc><![CDATA[${SITE}/x.png]]></image:loc></image:image></url>`).join(""));
    const css = /css\/post-(\d+)\.css/.exec(u.pathname);
    if (css) return s.files.has(css[1]) ? res(200, "a{}") : res(init.redirect === "manual" ? 302 : 404, "");
    const id = pages[u.pathname];
    if (!id) return res(404, "");
    if (u.searchParams.has("nc")) { s.files.add("6"); s.files.add(String(id)); }
    return res(200, `<link rel='stylesheet' id='x' href='${CSS(6)}?ver=1' media='all' /><link rel="stylesheet" href="/wp-content/uploads/elementor/css/post-${id}.css?ver=2&#038;a=1"><link rel="preload" href="${CSS(999)}"><link rel="stylesheet" href="${SITE}/wp-content/themes/a.css">`);
  };
  s.opts = { fetch: s.fetch, sleep: s.sleep, log: (m) => s.out.push(m), clear: s.clear };
  return s;
}
const PAGES = { "/": 2389, "/personalisation/": 3566, "/white-label-retail-media-platform/": 3266 };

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
  ok(r.code === 0 && r.pages === 3 && r.sheets === 4 && !r.missing.length && !r.unchecked.length, "clear: all three pages warmed, the four stylesheets answer 200: " + JSON.stringify(r));
  ok(s.log[0] === "CLEAR" && s.log.filter((u) => u === "CLEAR").length === 1, "clear: once, first");
  const pageAt = (p) => s.log.map((u, i) => [u, i]).filter(([u]) => u !== "CLEAR" && new URL(u).pathname === p);
  ok(Object.keys(PAGES).every((p) => pageAt(p).length === 1 && /[?&]nc=\d+/.test(pageAt(p)[0][0])), "warm: every sitemap page requested exactly once, with a cache-busting query");
  const firstCss = s.log.findIndex((u) => u.includes("/elementor/css/"));
  ok(Object.keys(PAGES).every((p) => pageAt(p)[0][1] < firstCss), "warm: every page renders before any stylesheet is judged");
  ok(!s.log.some((u) => /format=md|x\.png|post-sitemap|post-999/.test(u)), "warm: no twin, image, post sitemap or preload requested");
  ok(s.log.filter((u) => u.includes("/elementor/css/")).every((u) => !/nc=/.test(u)), "warm: stylesheets are read at the address a visitor uses");
  ok(s.most <= 2, "polite: at most two requests at once");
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
  ok(r.code === 2 && !r.missing.length && r.unchecked.length === 4 && s.out.some((l) => /COULD NOT CHECK .*HTTP 429/.test(l)), "edge: a limit that does not clear is could not check (exit 2), never missing");
  ok(s.waits.reduce((a, b) => a + b, 0) <= 180000, "edge: the whole run waits three minutes at most");
}
{
  const s = site(PAGES, (u) => (/sitemaps\.xml/.test(u) ? new Error("fetch failed") : null));
  const r = await warm(s.opts);
  ok(r.code === 2 && /sitemaps\.xml: fetch failed/.test(r.unchecked[0]), "the sitemap cannot be read: could not check, never a pass");
}
{
  const s = site(PAGES);
  const r = await clearElementorCache({ ...s.opts, clear: () => { throw Object.assign(new Error("x"), { stderr: "HTTP 429 from the site\nmore" }); } });
  ok(r.code === 2 && r.pages === 3 && r.unchecked.some((m) => /the clear: HTTP 429 from the site$/.test(m)), "a clear that failed is still warmed, and is never code 0");
}
{
  const s = site(PAGES);
  const r = await warm({ ...s.opts, pages: ["/personalisation/"] });
  ok(r.code === 0 && r.pages === 1 && !s.log.some((u) => /sitemap/.test(u)), "--pages: only those pages");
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
  }
  ok(!/export (async )?function callClear/.test(src("elementor-cache.mjs")), "the bare clear is not exported");
}
console.log(`elementor-cache: ${n - fails}/${n} passed`);
process.exit(fails ? 1 : 0);
