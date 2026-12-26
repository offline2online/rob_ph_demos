// A stand-in for personalisationhub.com, loaded into a tool's own process (node --import) by elementor-cache.test.mjs, so the tool's real
// command runs from its arguments to its exit code without a request leaving the machine. FAKE_SITE names a JSON file:
//   pages     { "<id>": { path, data, html, md } }   a page's Elementor data, its public HTML and its twin
//   entries   { "<id>": [published ph_faq entries] }
//   texts     { "<path>": text }                       other public texts, e.g. /llms-full.txt
//   lost      true: a page write answers 200 and changes nothing
//   staleFor  { "<path>": html }                       what a page shows until the second clear
//   clears    ["ok" | "missing" | "fails", ...]        one per clear, the last repeated: all well (0), a stylesheet stays missing (1), or the
//             clear itself fails on a rate limit (2)
// Any other address, or any other program than php, throws.
import cp from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";

const SITE = "https://personalisationhub.com";
const s = JSON.parse(fs.readFileSync(process.env.FAKE_SITE, "utf8"));
const byPath = Object.fromEntries(Object.values(s.pages).map((p) => [p.path, p]));
let cleared = 0;
const now = () => s.clears[Math.min(cleared, s.clears.length) - 1];

const realExec = cp.execFileSync;
cp.execFileSync = (bin, args, ...rest) => {
  if (bin === "php") return realExec(bin, args, ...rest);
  if (bin !== "node" || !/ph-wp-mcp\.js$/.test(args[0]) || args[2] !== "elementor-clear-cache") throw new Error("fake site: refused to run " + bin);
  cleared++;
  console.log(`fake site: clear ${cleared} ${now()}`);
  if (now() === "fails") throw Object.assign(new Error("clear"), { stderr: "HTTP 429 from the site" });
};
syncBuiltinESMExports();

const page = (id) => ({ id: Number(id), status: "publish", link: SITE + s.pages[id].path, title: { raw: "Page " + id }, modified_gmt: "2026-12-25T00:00:00", meta: { _elementor_data: s.pages[id].data } });
function rest(method, p, q, body) {
  let m;
  if (p === "/ph-faq/v1/check") return { ok: true };
  if (p === "/ph-faq/v1/entries" && method === "GET") return s.entries[q.get("owner_page_id")] || [];
  if (p === "/ph-faq/v1/entries") return { bank_id: body.bank_id, id: 1, status: "publish", order: body.order };
  if (/^\/ph-faq\/v1\/entries\/[^/]+\/unpublish$/.test(p)) return {};
  if (p === "/wp/v2/types/ph_faq") return { viewable: false };
  if (p === "/wp/v2/elementor_library" && method === "GET") return [{ id: 7, title: { raw: q.get("search") } }];
  if (/^\/wp\/v2\/elementor_library\/7$/.test(p)) return { id: 7 };
  if (p === "/wp/v2/pages" && method === "GET") return [];
  if ((m = /^\/wp\/v2\/pages\/(\d+)$/.exec(p)) && s.pages[m[1]]) {
    if (method === "POST" && !s.lost) s.pages[m[1]].data = body.meta._elementor_data;
    return page(m[1]);
  }
  throw new Error(`fake site: no route ${method} ${p}`);
}
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.origin !== SITE) throw new Error("fake site: refused " + url);
  const res = (status, text) => ({ status, ok: status === 200, text: async () => text });
  if (u.pathname.startsWith("/wp-json/")) return res(200, JSON.stringify(rest(init.method || "GET", u.pathname.slice(8), u.searchParams, init.body && JSON.parse(init.body))));
  if (u.pathname === "/sitemaps.xml") return res(200, `<loc>${SITE}/page-sitemap1.xml</loc><loc>${SITE}/post-sitemap1.xml</loc>`);
  if (u.pathname === "/page-sitemap1.xml") return res(200, Object.keys(byPath).map((p) => `<loc>${SITE}${p}</loc>`).join(""));
  if (u.pathname === "/post-sitemap1.xml") return res(200, `<loc>${SITE}/a-post/</loc>`);
  if (/\/elementor\/css\//.test(u.pathname)) return now() === "missing" ? res(404, "") : res(200, "a{}");
  const css = `<link rel="stylesheet" href="/wp-content/uploads/elementor/css/post-6.css">`;
  if (u.pathname === "/a-post/") return res(200, css);
  const p = byPath[u.pathname];
  if (p && u.searchParams.get("format") === "md") return res(200, p.md);
  if (p) return res(200, css + ((cleared < 2 && (s.staleFor || {})[p.path]) || p.html));
  return res(200, (s.texts || {})[u.pathname] || "");
};
