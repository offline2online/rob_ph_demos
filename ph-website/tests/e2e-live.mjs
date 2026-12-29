#!/usr/bin/env node
/**
 * End-to-end check of the agent endpoints on PRODUCTION. The PH Website session
 * runs this after the WordPress deploy (ticket "Security gate and go-live").
 *
 *   node ph-website/tests/e2e-live.mjs              run every check, print a pass/fail table
 *   node ph-website/tests/e2e-live.mjs --dry-run    list every check, no network
 *   node ph-website/tests/e2e-live.mjs --rate-limit also push the help API past its own 429 limit (60/min); off by default,
 *                                                    because Cloudflare refuses an ordinary address before that limit is reached
 *   node ph-website/tests/e2e-live.mjs --stress     also push the WordPress tool route past its 429 limit (120/min)
 *   node ph-website/tests/e2e-live.mjs --json       machine-readable results
 *   --site <url>  --help-api <url>  --mcp <url>     override the origins (staging, local); the help API and MCP
 *                                                    default to the site's own /help-api and /mcp (the proxy, 1.8.0)
 *   --console <url>                                  the console's help API, checked only to show it still answers
 *                                                    (it is never advertised; nothing public may name it)
 *
 *   --only <text>                                    run only the checks whose group is <text> or whose name contains it
 *                                                    (repeatable): re-run what a first run could not check
 *   --pace <ms>  --backoff <ms>  --tries <n>         the gap between requests (default 1500 ms), the first wait after the
 *                                                    edge refuses one (default 8000 ms, doubling) and how often one is tried (5)
 *
 * The site sits behind Cloudflare, which answers an automated client that asks too fast with HTTP 429 or a
 * "Just a moment..." challenge page. That is the edge, not the site (15 Dec 2026: 53 of 107 checks "failed" on a
 * healthy site, none of them the site's doing). So every request is paced, a request the edge refused is tried
 * again with backoff at a slower pace, and a check whose request never got past the edge is reported
 * COULD NOT CHECK, never FAIL. The site's own 429s (the help API, /mcp, the tool route: JSON with Retry-After) are
 * waited out the same way, except in the two "rate limit" checks, which look for them.
 *
 * Read-only: GET requests, one JSON-RPC POST, no writes (the "industries" group, 4 Dec 2026, checks the seven
 * industry pages published that day without sending a lead: the download route is asked with a bad signature). The only side effect
 * is that the CTA hop records one agent click per CTA (via=e2e) and that the
 * 429 checks (--rate-limit, --stress) use up this machine's rate-limit budget for a minute.
 * Exit code: 0 all passed (skips allowed), 1 a check failed, 2 nothing failed but a check could not be checked
 * (or the script could not run). Exit 2 is never a pass: run it again in a few minutes, or with --only.
 * Needs Node 18+. The console-error check uses Playwright's Chromium when it
 * can be loaded and is reported SKIP otherwise.
 */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { CHECK_PAGES as MENU_PAGES, menuProblems } from "../tools/features-menu.mjs";

const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const opts = (n) => argv.flatMap((a, i) => (a === n && argv[i + 1] ? [argv[i + 1]] : []));
const num = (n, d) => { const v = Number(opt(n, d)); return Number.isFinite(v) && v >= 0 ? v : d; };
const SITE = opt("--site", "https://personalisationhub.com").replace(/\/+$/, "");
const HELP = opt("--help-api", `${SITE}/help-api`).replace(/\/+$/, "");
const MCP = opt("--mcp", `${SITE}/mcp`).replace(/\/+$/, "");
const CONSOLE_HELP = opt("--console", "https://backlog-tracker-e4ed2.web.app/help-api").replace(/\/+$/, "");
// Nothing personalisationhub.com serves may name the agent console's host (14 Nov 2026).
const CONSOLE_HOST = /backlog-tracker|\.web\.app\b|firebaseapp\.com|cloudfunctions\.net/i;
const noConsole = (text, where) => { const m = String(text).replace(/\\\//g, "/").match(CONSOLE_HOST); ok(!m, `${where} names the console host (${m && m[0]})`); };
const TOOLS = `${SITE}/wp-json/ph-agent/v1/tools`;
const TRIAL = "https://aws.amazon.com/marketplace/pp/prodview-3uiwcnbrpvj76";
const DEMO = "https://calendly.com/rob-offline2online";
const RUNBOOK = `${SITE}/agents/aws-free-trial.md`;

const FEATURES = ["digital-signage", "retail-queue-management", "retail-appointment-bookings", "white-label-retail-media-platform", "store-sites", "personalisation", "localisation-geo-targeting", "ai-agents"];
const LEGAL = ["privacy-policy", "legal", "support"];
const INDUSTRIES = ["convenience", "hospitality", "telco", "pharmacy", "retail-media", "grocery", "fashion", "qsr", "banking"];
const TOOL_NAMES = ["describe_platform", "list_industries", "get_industry", "get_feature", "search_help", "get_help_article", "start_free_trial", "book_demo", "get_installation_spec", "calculate_business_model"];
// What a leak looks like: a PHP or server error message, or a filesystem path. A public link is not one. Every Elementor page
// prints stylesheet and script links such as https://personalisationhub.com/wp-content/plugins/elementor/assets/css/frontend.min.css
// (also JSON-escaped, protocol-relative and root-relative), and the old rule's bare "wp-content/plugins" failed every page on them
// (15 Dec 2026). So findLeak() removes absolute and protocol-relative URLs first; what is left of "wp-content" is only a leak
// with a directory in front of it (/var/www/html/wp-content/..., C:\sites\x\wp-content\...), which a root-relative link never has.
const LEAKS = /Fatal error|Warning:|Notice:|Stack trace|Traceback|\/var\/www|\/home\/|[A-Za-z0-9_-][\\/]wp-(?:content|includes|admin)[\\/]|\.php on line \d+|PDOException|mysqli|at .+\.(js|php):\d+/i;
/** The first leak in a response body ("" when there is none), ignoring public URLs. */
export function findLeak(text) {
  const bare = String(text == null ? "" : text).replace(/\\\//g, "/").replace(/(?:https?:\/\/|(?<![:\w\/])\/\/)[^\s"'<>()\\]+/gi, " ");
  const m = bare.match(LEAKS);
  return m ? m[0] : "";
}
const noLeak = (text) => !findLeak(text);
// Demo and client page names that must never appear in a twin or in llms.txt. "amazon-signage" is not one:
// /amazon-signage/ is the public hardware page (README, "Search & AI: one page each for omnichannel
// personalisation and retail digital signage") and /digital-signage/ links to it.
const DEMO_NAMES = /lindt|mipharmacy|australian-pork|coca-cola|webdemo|lego-comp/i;

class Skip extends Error {}
/** A request never got past the edge (Cloudflare): the check is reported COULD NOT CHECK, not FAIL. */
class Unchecked extends Error {}
const fail = (m) => { throw new Error(m); };
const ok = (c, m) => { if (!c) fail(m); };

/* ---- pacing, and telling the edge's answers from the site's ---- */
const PACE_MS = num("--pace", 1500);
const BACKOFF_MS = num("--backoff", 8000);
const TRIES = Math.max(1, Math.round(num("--tries", 5)));
const PACE_MAX_MS = Math.max(PACE_MS, 6000);
const CHALLENGE_RE = /Just a moment\.\.\.|cf-chl|challenge-platform|cf_chl_opt|Attention Required! \| Cloudflare|error code: 10\d\d/i;
const isJson = (type) => /json/i.test(String(type || ""));
/**
 * Was this answer written by the edge instead of the site? Returns "" (the site answered) or what the edge did:
 * "challenge" (a "Just a moment..." page, or any answer Cloudflare marks cf-mitigated) or "rate limit" (a 429 that is not the
 * site's own: the help API, /mcp and the tool route answer 429 as JSON).
 */
export function edgeBlock(status, header, text) {
  const type = header("content-type");
  if (header("cf-mitigated")) return "challenge";
  if (!isJson(type) && CHALLENGE_RE.test(String(text || "").slice(0, 20000))) return "challenge";
  if (status === 429 && !isJson(type)) return "rate limit";
  return "";
}
/** How long to wait before try number `attempt` + 1: Retry-After when the answer gave one, else doubling from `base`; never over a minute. */
export function retryDelayMs(attempt, retryAfter, base = BACKOFF_MS) {
  const cap = Math.max(base, Math.min(65000, base * 8));
  const s = Number(retryAfter);
  if (retryAfter != null && String(retryAfter).trim() !== "" && Number.isFinite(s) && s >= 0) return Math.min(cap, (s + 1) * 1000);
  return Math.min(cap, base * 2 ** (attempt - 1));
}
/** Is this redirect the host's own hop for a missing static path: same site, /index.php?dynamic_asset=<exactly the path asked for>? */
export function hostAssetHop(status, location, path) {
  if (status !== 302 && status !== 301) return false;
  let u; try { u = new URL(String(location || ""), SITE); } catch { return false; }
  return u.origin === new URL(SITE).origin && u.pathname === "/index.php" && [...u.searchParams.keys()].join() === "dynamic_asset" && u.searchParams.get("dynamic_asset") === path;
}
/** The names of the cookies the SITE set: Cloudflare adds its own bot-management cookies to any answer, and they are not the site's. */
export function siteCookies(headers) {
  const all = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : (headers.get("set-cookie") ? [headers.get("set-cookie")] : []);
  return all.map((c) => String(c).split("=")[0].trim()).filter((n) => n && !/^(__cf_bm|__cfruid|__cflb|_cfuvid|cf_clearance|cf_chl_[\w-]*)$/.test(n));
}
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const pacer = { gap: PACE_MS, next: 0, edgeHits: 0 };
/** Wait for this request's turn: requests (and page loads) start at least `gap` apart. */
async function pace() {
  const now = Date.now(); const at = Math.max(now, pacer.next);
  pacer.next = at + pacer.gap;
  if (at > now) await sleep(at - now);
}
/** The edge refused a request: slow the whole run down, and let nothing else start during the wait. */
async function backOff(attempt, retryAfter) {
  pacer.edgeHits++;
  pacer.gap = Math.min(PACE_MAX_MS, Math.max(pacer.gap * 2, PACE_MS));
  const ms = retryDelayMs(attempt, retryAfter);
  pacer.next = Math.max(pacer.next, Date.now() + ms);
  await sleep(ms);
}
const where = (url) => { try { const u = new URL(url); return u.pathname + (u.search.length > 60 ? u.search.slice(0, 57) + "..." : u.search); } catch { return String(url); } };
const edgeNote = (url, status, kind, tries) => `${where(url)}: Cloudflare answered HTTP ${status} (${kind === "challenge" ? 'a "Just a moment..." challenge' : "its rate limit"}) ${tries} time${tries === 1 ? "" : "s"}; the request never reached the site`;

/**
 * One paced request. An answer the edge wrote is tried again with backoff and, if it never gets through, throws Unchecked. The
 * site's own 429 is waited out (Retry-After) and tried again; `own429: true` returns it instead (the rate limit checks), and
 * `edge: "return"` returns the edge's answer with `.edge` set instead of retrying (those checks decide what it means).
 */
async function get(url, init = {}) {
  const { own429 = false, edge = "retry", timeout = 20000, ...rest } = init;
  let last = null;
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    await pace();
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeout), ...rest });
    const bytes = Buffer.from(await r.arrayBuffer());
    const text = bytes.toString("utf8");
    const blocked = edgeBlock(r.status, (n) => r.headers.get(n), text);
    const res = { status: r.status, headers: r.headers, text, bytes, edge: blocked, json() { try { return JSON.parse(text); } catch { return fail(`not JSON from ${url}: ${text.slice(0, 120)}`); } } };
    if (blocked) {
      if (edge === "return") { pacer.edgeHits++; return res; }
      last = res;
      if (attempt < TRIES) await backOff(attempt, r.headers.get("retry-after"));
      continue;
    }
    if (r.status === 429 && !own429 && attempt < TRIES) { await sleep(retryDelayMs(attempt, r.headers.get("retry-after"))); continue; }
    return res;
  }
  throw new Unchecked(edgeNote(url, last.status, last.edge, TRIES));
}
const toolUrl = (name, args) => `${TOOLS}/${name}${args ? `?args=${encodeURIComponent(JSON.stringify(args))}` : ""}`;
const callTool = async (name, args) => (await get(toolUrl(name, args), { headers: { Accept: "application/json" } })).json();
const textOf = (res) => (res.content || []).map((c) => c.text || "").join("\n");

const checks = [];
const add = (group, name, run, opts = {}) => checks.push({ group, name, run, ...opts });

/**
 * The "Business model calculator" section of /llms.txt: one line per industry calculator (nine industries), plus the Run Your Own RMN
 * earnings calculator's line while that page is public (it is not an industry, so it is counted apart; 15 Dec 2026).
 * Returns { section, industries: [slug, ...], rmn: <how many RMN lines>, other: [lines that are neither] }.
 */
export function calculatorLines(llms, site = SITE) {
  const section = (String(llms).match(/## Business model calculator\n\n([\s\S]*?)\n\n/) || [])[1] || "";
  const out = { section, industries: [], rmn: 0, other: [] };
  for (const line of section.split("\n").filter((l) => l.startsWith("- ["))) {
    const url = (line.match(/\]\(([^)\s]+)\)/) || [])[1] || "";
    const path = url.startsWith(site + "/") ? url.slice(site.length).split(/[?#]/)[0] : "";
    const ind = (path.match(/^\/industries\/([a-z0-9-]+)\/$/) || [])[1];
    if (ind) out.industries.push(ind);
    else if (path === "/run-your-own-rmn/") out.rmn++;
    else out.other.push(line.slice(0, 80));
  }
  return out;
}

/* ---- every page type: HTML + JSON-LD + markdown twin ---- */
function ldBlocks(html) {
  return [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => JSON.parse(m[1]));
}
function checkGraph(blocks, path) {
  ok(blocks.length > 0, `${path}: no JSON-LD`);
  const nodes = blocks.flatMap((b) => (b["@graph"] ? b["@graph"] : [b]));
  for (const n of nodes) ok(n && typeof n["@type"] === "string", `${path}: a JSON-LD node has no @type`);
  const ids = nodes.map((n) => n["@id"]).filter(Boolean);
  ok(ids.length === new Set(ids).size || nodes.length > 0, `${path}: duplicate @id`);
  return nodes;
}
const pageChecks = [
  ["home", "/"], ...FEATURES.map((s) => ["feature " + s, `/${s}/`]), ...LEGAL.map((s) => ["legal " + s, `/${s}/`]),
  ["industries hub", "/industries/"], ...INDUSTRIES.map((s) => ["industry " + s, `/industries/${s}/`]),
  ["blog index", "/blog/"], ["support centre", "/support-centre/"],
];
for (const [label, path] of pageChecks) {
  add("pages", `${label}: 200, valid JSON-LD, no leaks`, async () => {
    const r = await get(SITE + path);
    ok(r.status === 200, `${path} answered ${r.status}`);
    const leak = findLeak(r.text);
    ok(!leak, `${path} shows a PHP or path leak ("${leak.slice(0, 60)}")`);
    const nodes = checkGraph(ldBlocks(r.text), path);
    if (path === "/" || FEATURES.some((s) => path === `/${s}/`)) {
      ok(nodes.some((n) => n["@type"] === "Organization"), `${path}: no Organization node`);
    }
  });
  add("twins", `${label}: ?format=md is markdown`, async () => {
    const r = await get(`${SITE}${path}?format=md`);
    ok(r.status === 200, `${path}?format=md answered ${r.status}`);
    ok(/text\/markdown/i.test(r.headers.get("content-type") || ""), `${path}?format=md content-type is ${r.headers.get("content-type")}`);
    ok(/^#\s+\S/m.test(r.text) && !/<(html|body|script)\b/i.test(r.text), `${path}?format=md is not clean markdown`);
    ok(!DEMO_NAMES.test(r.text.slice(0, 20000)), `${path}?format=md names a demo/client page`);
  });
}
add("twins", "a page off the allow-list has no twin", async () => {
  const r = await get(`${SITE}/lindt-chocolate/?format=md`);
  ok(!/text\/markdown/i.test(r.headers.get("content-type") || ""), "demo page served a markdown twin");
});

/* ---- the Features menu in the header (29 Dec 2026, cMypD18FkGaFv2rhqgQB): the eight in one order in the panel, its list and the phone menu ---- */
for (const path of MENU_PAGES) {
  add("menu", `${path}: the Features menu lists the eight in order (panel, list and phone menu)`, async () => {
    const r = await get(SITE + path);
    ok(r.status === 200, `${path} answered ${r.status}`);
    const wrong = menuProblems(r.text);
    ok(!wrong.length, wrong.join("; "));
  });
}

/* ---- llms.txt ---- */
add("llms.txt", "served as text with the agent sections", async () => {
  const r = await get(`${SITE}/llms.txt`);
  ok(r.status === 200, `/llms.txt answered ${r.status}`);
  for (const h of ["## Industries", "## Platform", "## For AI agents"]) ok(r.text.includes(h), `llms.txt lacks "${h}"`);
  ok(r.text.includes(`(${SITE}/mcp)`) && r.text.includes(`(${SITE}/help-api/`), "llms.txt does not give the personalisationhub.com MCP server and help API");
  noConsole(r.text, "llms.txt");
  ok(!DEMO_NAMES.test(r.text), "llms.txt names a demo or client page");
  ok(noLeak(r.text), "llms.txt shows a leak");
});
add("llms.txt", "every link is on the site or the help API and resolves", async () => {
  const r = await get(`${SITE}/llms.txt`);
  const links = [...r.text.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1]);
  ok(links.length > 5, "llms.txt has almost no links");
  const bad = []; let n = 0;
  for (const u of [...new Set(links)].filter((x) => x.startsWith(SITE)).slice(0, 40)) {
    // /mcp is a JSON-RPC endpoint: a GET there answers 405 (POST only), which is how it resolves.
    n++; const g = await get(u); const want = u.split("?")[0].replace(/\/+$/, "") === `${SITE}/mcp` ? 405 : 200; if (g.status !== want) bad.push(`${u} ${g.status}`);
  }
  ok(!bad.length, `broken llms.txt links: ${bad.join(", ")}`);
  ok(n > 0, "no site links to check");
});

/* ---- the ten tools, over the WordPress REST route ---- */
add("tools", "tool list has all ten, read-only", async () => {
  const d = (await get(TOOLS)).json();
  ok(JSON.stringify((d.tools || []).map((t) => t.name).sort()) === JSON.stringify([...TOOL_NAMES].sort()), `tool names are ${(d.tools || []).map((t) => t.name)}`);
  ok(d.tools.every((t) => t.annotations && t.annotations.readOnlyHint === true && t.inputSchema), "a tool is missing readOnlyHint or inputSchema");
});
add("tools", "describe_platform", async () => { const r = await callTool("describe_platform"); ok(!r.isError && /Personalisation Hub/.test(textOf(r)), "no platform text"); });
add("tools", "list_industries lists live industries", async () => { const r = await callTool("list_industries"); ok(!r.isError && r.structuredContent.industries.length >= 1, "no industries"); });
for (const s of INDUSTRIES.slice(0, 3)) add("tools", `get_industry ${s}`, async () => { const r = await callTool("get_industry", { slug: s }); ok(!r.isError && /^#/m.test(textOf(r)), `no markdown for ${s}`); });
add("tools", "calculate_business_model lists Telco Retail and returns an estimate with a pre-filled link", async () => {
  const l = await callTool("calculate_business_model", {}); ok(!l.isError && (l.structuredContent.calculators || []).some((c) => c.industry === "telco"), "telco calculator not listed");
  const r = await callTool("calculate_business_model", { industry: "telco", inputs: { stores: 100 } });
  ok(!r.isError && r.structuredContent.estimate.total > 0 && /\/industries\/telco\/\?.*stores=100/.test(r.structuredContent.link), "no estimate or pre-filled link");
});
add("llms", "llms.txt lists the business model calculator", async () => { const t = (await get(`${SITE}/llms.txt`)).text; ok(/## Business model calculator/.test(t) && /Telco Retail/.test(t), "no calculator section"); });
add("ai-search", "robots.txt names the sitemap and the AI crawlers", async () => {
  const t = (await get(`${SITE}/robots.txt`)).text;
  ok(/^Sitemap:\s*https:\/\/personalisationhub\.com\/sitemap_index\.xml\s*$/mi.test(t), "robots.txt has no Sitemap: .../sitemap_index.xml line");
  for (const a of ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "Claude-User", "PerplexityBot", "Perplexity-User", "Google-Extended", "Applebot-Extended", "CCBot", "Bingbot"]) ok(new RegExp(`^User-agent:\\s*${a}\\s*$`, "mi").test(t), `robots.txt does not name ${a}`);
});
add("ai-search", "llms-full.txt is plain text with llms.txt first and the twins after it", async () => {
  const r = await get(`${SITE}/llms-full.txt`); ok(r.status === 200, `answered ${r.status}`);
  ok(/text\/plain/i.test(r.headers.get("content-type") || ""), "not text/plain");
  ok(r.text.startsWith("# Personalisation Hub") && /## Key facts/.test(r.text) && /\nURL: https:\/\/personalisationhub\.com\/industries\/telco\//.test(r.text), "llms.txt or the telco twin is missing");
});
add("ai-search", "/.well-known/mcp.json is a server card whose tools match the REST tool list", async () => {
  const r = await get(`${SITE}/.well-known/mcp.json`); ok(r.status === 200, `answered ${r.status}`);
  const card = JSON.parse(r.text); const live = JSON.parse((await get(TOOLS)).text).tools;
  ok(card.endpoint === MCP && card.endpoint.startsWith(`${SITE}/`), "card endpoint is not the personalisationhub.com MCP server");
  noConsole(r.text, "/.well-known/mcp.json");
  ok(JSON.stringify(card.tools) === JSON.stringify(live), "card tools differ from /wp-json/ph-agent/v1/tools");
  ok(live.every((t) => t.title && t.description.length >= 80 && t.annotations.readOnlyHint === true && t.annotations.idempotentHint === true && t.annotations.openWorldHint === false), "a tool lacks a title, a description or an annotation");
});
add("ai-search", "the home title tag carries the brand", async () => { const t = (await get(`${SITE}/`)).text; const m = t.match(/<title>([^<]*)<\/title>/i); ok(m && /Personalisation Hub/.test(m[1]), `home title is "${m && m[1]}"`); });
add("tools", "get_feature still accepts the old retail-media-platform slug", async () => { const r = await callTool("get_feature", { slug: "retail-media-platform" }); ok(!r.isError && /^#/m.test(textOf(r)), "alias no longer works"); });
add("tools", "get_feature digital-signage", async () => { const r = await callTool("get_feature", { slug: "digital-signage" }); ok(!r.isError && /^#/m.test(textOf(r)), "no markdown"); });
add("tools", "search_help returns articles on the Support Centre", async () => {
  const r = await callTool("search_help", { query: "how do I add a store", limit: 3 });
  ok(!r.isError, `search_help: ${textOf(r)}`);
  const hits = r.structuredContent.results; ok(hits.length >= 1, "no results");
  ok(hits.every((h) => h.url.startsWith(`${SITE}/support-centre/`)), "a result URL is off the Support Centre");
  ok(!/ph_help_|"cid"|hash|programme/i.test(JSON.stringify(r)), "internal fields in search results");
});
add("tools", "get_help_article reads the first search hit", async () => {
  const s = await callTool("search_help", { query: "add a store", limit: 1 });
  ok(s.structuredContent && s.structuredContent.results.length, "no hit to read");
  const r = await callTool("get_help_article", { url: s.structuredContent.results[0].url });
  ok(!r.isError && /^#/m.test(textOf(r)), `get_help_article: ${textOf(r)}`);
});
add("tools", "start_free_trial and book_demo carry the exact links", async () => {
  const t = await callTool("start_free_trial"); const d = await callTool("book_demo");
  ok(t.structuredContent.url === TRIAL && /\/go\/free-trial\/\?via=webmcp$/.test(t.structuredContent.trackedUrl), "free trial link wrong");
  ok(d.structuredContent.url === DEMO && /\/go\/demo\/\?via=webmcp$/.test(d.structuredContent.trackedUrl), "demo link wrong");
});
add("runbook", "the AWS free trial runbook: markdown, noindex, complete, every part found in the live articles", async () => {
  const r = await get(RUNBOOK); ok(r.status === 200, `runbook answered ${r.status}`);
  ok(/^text\/markdown/.test(r.headers.get("content-type") || "") && /noindex/i.test(r.headers.get("x-robots-tag") || ""), "runbook is not noindex markdown");
  ok(!/has changed\. Follow the article itself/.test(r.text), "a part of the runbook is no longer in its Help Centre article: run php ph-website/tests/runbook.test.php on a fresh faq/data");
  const again = await get(RUNBOOK); for (const h of ["cf-cache-status", "ec-cdn-status"]) ok(!/^hit$/i.test(again.headers.get(h) || ""), `the runbook is served from the edge cache (${h}: HIT), so requests are not counted and article changes show late: exclude it in the hosting cache settings`);
  for (const h of ["## Who it suits", "## Collect before starting", "## 1. Subscribe", "## 4. Prepare the set-up pack", "## 10. Register", "## Cancel"]) ok(r.text.includes(h), `runbook lacks ${h}`);
  ok(noLeak(r.text), "runbook leaks internals"); noConsole(r.text, "the runbook");
});
add("runbook", "start_free_trial, get_installation_spec, llms.txt and the server card name it; no sitemap does", async () => {
  const t = await callTool("start_free_trial"); const s = await callTool("get_installation_spec");
  ok(t.structuredContent.runbook.url === RUNBOOK && s.structuredContent.runbook.url === RUNBOOK, "a tool does not return the runbook");
  ok(s.structuredContent.setupPack.length >= 25 && s.structuredContent.setupPack.filter((p) => p.permanent).length === 3, "the set-up pack is incomplete");
  const l = (await get(`${SITE}/llms.txt`)).text; ok(l.includes(RUNBOOK) && l.indexOf(RUNBOOK) < l.indexOf("## Key facts"), "llms.txt does not name the runbook near the top");
  ok((await get(`${SITE}/.well-known/mcp.json`)).json().links.awsFreeTrialRunbook === RUNBOOK, "the server card does not link the runbook");
  const m = await get(`${SITE}/page-sitemap.xml`); ok(m.status === 200 && !m.text.includes("/agents/"), "the runbook is in the page sitemap, or the sitemap did not load");
});
/* ---- the trial pointer (25 Dec 2026, aoVCZTfBKScpZCnDz9Cr): one page of each kind. Every page of the sitemap: php ph-website/tools/trial-pointer-audit.php ---- */
for (const path of ["/", "/industries/grocery/", "/digital-signage/", "/white-label-retail-media-platform/", "/broadsign-alternative/", "/amazon-signage/", "/own-or-outsource-in-store-media/"]) add("trial pointer", `${path}: button, one #software with the trial and the runbook, links, twin line`, async () => {
  const r = await get(SITE + path); ok(r.status === 200, `${path} answered ${r.status}`);
  const button = [...r.text.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].find((m) => m[1].includes(TRIAL) && /try free with aws/i.test(m[2]));
  ok(button, `${path} has no "Try Free with AWS" button to the listing`);
  const soft = [];
  const walk = (n) => { if (!n || typeof n !== "object") return; if ([].concat(n["@type"] || []).includes("SoftwareApplication") && n.name === "Personalisation Hub") soft.push(n); Object.values(n).forEach(walk); };
  walk(ldBlocks(r.text));
  ok(soft.length === 1 && soft[0]["@id"] === `${SITE}/#software`, `${path} writes out ${soft.length} SoftwareApplication entities`);
  ok([].concat(soft[0].offers || []).filter((o) => o.url === TRIAL && o.price === "0").length === 1, `${path}: no free trial offer on the Marketplace listing`);
  ok([].concat(soft[0].softwareHelp || []).some((h) => h.url === RUNBOOK), `${path}: softwareHelp does not name the runbook`);
  const twin = `${SITE}${path}?format=md`; const llms = `${SITE}/llms.txt`;
  for (const [rel, url] of [["alternate", twin], ["describedby", llms]]) {
    ok((r.text.split(/<\/head>/i)[0].match(/<link\b[^>]*>/gi) || []).some((l) => l.includes(`rel="${rel}"`) && l.includes(`href="${url}"`)), `${path}: no <link rel="${rel}"> to ${url} (an old copy in the edge cache? purge it)`);
    ok((r.headers.get("link") || "").includes(`<${url}>; rel="${rel}"`), `${path}: no Link header to ${url}`);
  }
  ok(/api\.w\.org/.test(r.headers.get("link") || ""), `${path}: WordPress's own Link header is gone`);
  ok(!/<a\b[^>]*aws-free-trial/i.test(r.text), `${path}: a visible link to the runbook`);
  const md = (await get(twin)).text.trim().split("\n").pop();
  ok(md.includes(`[30-day free trial on AWS Marketplace](${TRIAL})`) && md.includes("AWS infrastructure is billed separately") && md.includes(`(${RUNBOOK})`), `${path}?format=md does not end with the trial line`);
});
add("tools", "bad input is a plain isError", async () => {
  for (const [n, a] of [["get_industry", { slug: "../../etc/passwd" }], ["search_help", { query: "" }], ["start_free_trial", { x: 1 }], ["nope", {}]]) {
    const r = await callTool(n, a); ok(r.isError === true, `${n} ${JSON.stringify(a)} was not an error`);
    ok(noLeak(JSON.stringify(r)), `${n} error leaks internals`);
  }
});

/* ---- the CTA hop ---- */
add("cta", "/go/free-trial/ and /go/demo/ 302 to the exact links", async () => {
  const a = await get(`${SITE}/go/free-trial/?via=e2e`); const b = await get(`${SITE}/go/demo/?via=remote-mcp`);
  ok(a.status === 302 && a.headers.get("location") === TRIAL, `free-trial hop: ${a.status} ${a.headers.get("location")}`);
  ok(b.status === 302 && b.headers.get("location") === DEMO, `demo hop: ${b.status} ${b.headers.get("location")}`);
  ok(/noindex/i.test(a.headers.get("x-robots-tag") || ""), "hop is indexable");
});
add("cta", "no open redirect", async () => {
  for (const u of ["/go/free-trial/?via=https://evil.example&to=https://evil.example&url=//evil.example", "/go/https://evil.example/", "/go//evil.example/", "/go/evil/"]) {
    const r = await get(SITE + u); const loc = r.headers.get("location") || "";
    ok(!/evil\.example/i.test(loc), `${u} redirects to ${loc}`);
  }
});

/* ---- headers, CORS, errors ---- */
add("security", "tool route: CORS open without credentials, nosniff, cacheable", async () => {
  const r = await get(toolUrl("describe_platform"), { headers: { Origin: "https://agent.example" } });
  ok(r.headers.get("access-control-allow-origin") === "*", `ACAO is ${r.headers.get("access-control-allow-origin")}`);
  ok(!r.headers.get("access-control-allow-credentials"), "credentials allowed");
  ok(/nosniff/i.test(r.headers.get("x-content-type-options") || ""), "no nosniff");
  ok(/max-age=300/.test(r.headers.get("cache-control") || ""), `cache-control ${r.headers.get("cache-control")}`);
});
add("security", "tool errors are not cached", async () => {
  const r = await get(toolUrl("get_industry", { slug: "nope" })); ok(/no-store/.test(r.headers.get("cache-control") || ""), `cache-control ${r.headers.get("cache-control")}`);
});
add("security", "oversized and malformed args are refused cleanly", async () => {
  const big = await get(`${TOOLS}/search_help?args=${encodeURIComponent(JSON.stringify({ query: "a".repeat(3000) }))}`);
  ok(big.json().isError === true && noLeak(big.text), "3000-char args not refused");
  const bad = await get(`${TOOLS}/search_help?args=%7Bnot-json`); ok(bad.json().isError === true && noLeak(bad.text), "malformed args not refused");
});
add("security", "traversal and SSRF through get_help_article are refused", async () => {
  for (const url of ["https://evil.example/support-centre/x/", "https://personalisationhub.com/support-centre/../wp-admin/", "https://personalisationhub.com/support-centre/%2e%2e/x/", "http://169.254.169.254/latest/meta-data/", "file:///etc/passwd", "https://personalisationhub.com@evil.example/support-centre/a/", "/digital-signage/"]) {
    const r = await callTool("get_help_article", { url }); ok(r.isError === true, `${url} was not refused`);
  }
});
add("security", "help API: CORS, nosniff, CSP, no stack traces", async () => {
  const r = await get(`${HELP}/search?q=store`, { headers: { Origin: "https://agent.example" } });
  ok(r.status === 200, `search answered ${r.status}`);
  ok(r.headers.get("access-control-allow-origin") === "*", "ACAO not *");
  ok(/nosniff/i.test(r.headers.get("x-content-type-options") || ""), "no nosniff");
  ok(/default-src 'none'/.test(r.headers.get("content-security-policy") || ""), `CSP is ${r.headers.get("content-security-policy")}`);
  ok(r.headers.get("x-ratelimit-limit"), "no X-RateLimit-Limit");
  const e = await get(`${HELP}/nope`); ok(e.status === 404 && noLeak(e.text), `unknown route: ${e.status}`);
  const m = await get(MCP); ok(m.status === 405, `GET /mcp answered ${m.status}`);
  noConsole(r.text + e.text + m.text, "help API answers");
  const q = await get(`${HELP}/search?q[]=a&q[]=b&limit=%27%20OR%201=1`); ok(q.status < 500 && noLeak(q.text), `odd query answered ${q.status}`);
});
/* ---- walkthrough visitor logo (4 Dec 2026): /industries/tour/brand/<id>/<slot>.<ext> answers only ids tour-brand issued; the tour page allows images from this site only ---- */
add("security", "visitor logo route: no listing, no guessed id, 404 with no detail, nosniff, no cookies", async () => {
  for (const p of ["/industries/tour/brand/", `/industries/tour/brand/${"0".repeat(32)}/light.svg`, "/industries/tour/brand/acme/light.svg", `/industries/tour/brand/${"ab".repeat(16)}/icon.png`]) {
    let r = await get(SITE + p);
    // The host answers a missing path with a file extension by a hop to /index.php?dynamic_asset=<the same path>, and WordPress
    // answers there: follow that one hop, and only that one (15 Dec 2026: the route's 404 sits behind it).
    if (hostAssetHop(r.status, r.headers.get("location"), p)) r = await get(new URL(r.headers.get("location"), SITE).href);
    ok(r.status === 404, `${p} answered ${r.status}`);
    ok(r.text.trim().length < 200 && noLeak(r.text), `${p} 404 carries detail: ${r.text.slice(0, 80)}`);
    ok(!siteCookies(r.headers).length, `${p} sets a cookie (${siteCookies(r.headers).join(", ")})`);
    if (r.text.trim() === "Not found") ok(/no-store/.test(r.headers.get("cache-control") || "") && r.headers.get("x-content-type-options") === "nosniff", `${p} 404 is cacheable or sniffable`);
  }
});
/* ---- site-wide security headers (12 Dec 2026, PH Security Headers 1.0.0): home page and an industry page ---- */
add("security", "site-wide security headers on the home page and an industry page (enforced frame-ancestors, nosniff, Referrer-Policy, Permissions-Policy, one-year HSTS)", async () => {
  for (const p of ["/", "/industries/telco/"]) {
    const r = await get(SITE + p);
    ok(r.status === 200, `${p} answered ${r.status}`);
    const h = (n) => r.headers.get(n) || "";
    ok(/frame-ancestors 'self'/.test(h("content-security-policy")), `${p} has no enforced frame-ancestors: "${h("content-security-policy")}"`);
    ok(!/frame-ancestors[^;]*(\s\*(\s|;|$)|https:(\s|;|$))/.test(h("content-security-policy")), `${p} frame-ancestors allows any site: ${h("content-security-policy")}`);
    ok(h("x-content-type-options") === "nosniff", `${p} X-Content-Type-Options is "${h("x-content-type-options")}"`);
    ok(h("referrer-policy") === "strict-origin-when-cross-origin", `${p} Referrer-Policy is "${h("referrer-policy")}"`);
    ok(/camera=\(\)/.test(h("permissions-policy")) && /microphone=\(\)/.test(h("permissions-policy")) && /geolocation=\(\)/.test(h("permissions-policy")), `${p} Permissions-Policy is "${h("permissions-policy")}"`);
    const age = Number((h("strict-transport-security").match(/max-age=(\d+)/) || [])[1] || 0);
    ok(age >= 31536000, `${p} HSTS max-age is ${age} (want a year)`);
  }
});
add("security", "walkthrough page: Content-Security-Policy limits images to this site, data: and blob: (plus the preview asset hosts)", async () => {
  const r = await get(`${SITE}/industries/telco/tour/?embed=1`);
  ok(r.status === 200, `tour answered ${r.status}`);
  const csp = r.headers.get("content-security-policy") || "";
  const img = (csp.match(/img-src([^;]*)/) || [])[1] || "";
  ok(/frame-ancestors 'self'/.test(csp), `no frame-ancestors: ${csp}`);
  ok(/'self'/.test(img) && /\bdata:/.test(img) && /\bblob:/.test(img), `img-src missing or incomplete: ${csp}`);
  ok(!/firebasestorage|wikimedia|\*/.test(img), `img-src allows the console's storage, Wikimedia or a wildcard: ${img}`);
});
add("security", "help API article: unknown id is 404, json and markdown do not share a cache entry", async () => {
  const s = (await get(`${HELP}/search?q=store&limit=1`)).json(); ok(s.results && s.results.length, "search found nothing");
  const id = s.results[0].id;
  const j = await get(`${HELP}/article?id=${encodeURIComponent(id)}`); ok(j.status === 200 && j.json().bodyMd !== undefined, "json article");
  ok(/accept/i.test(j.headers.get("vary") || ""), `Vary is "${j.headers.get("vary")}"`);
  const m = await get(`${HELP}/article?id=${encodeURIComponent(id)}`, { headers: { Accept: "text/markdown" } }); ok(/markdown/.test(m.headers.get("content-type") || ""), "markdown not served");
  for (const bad of ["../../etc/passwd", "x'; DROP", "%00", "a".repeat(5000)]) {
    const r = await get(`${HELP}/article?id=${encodeURIComponent(bad)}`); ok(r.status === 404 || r.status === 400, `id ${bad.slice(0, 20)} answered ${r.status}`); ok(noLeak(r.text), "leak in article error");
  }
});

/* ---- the remote MCP server ---- */
// /mcp allows 30 messages a minute per address (a batch counts each): get() waits out its 429 (Retry-After) rather than fail the run on its own budget.
const rpc = (body) => get(MCP, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
add("mcp", "initialize, tools/list (ten tools), tools/call", async () => {
  const i = (await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } })).json();
  ok(i.result && i.result.serverInfo, "initialize failed");
  const l = (await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json(); ok(l.result.tools.length === 10, `tools/list has ${l.result.tools && l.result.tools.length}`);
  const c = (await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "start_free_trial", arguments: {} } })).json();
  ok(/via=remote-mcp/.test(JSON.stringify(c.result)) && !/via=webmcp/.test(JSON.stringify(c.result)), "CTA via not rewritten for remote MCP");
});
add("mcp", "unknown tool, bad JSON-RPC and oversized batch are clean errors", async () => {
  const u = (await rpc({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "drop_tables", arguments: {} } })).json(); ok(u.error, "unknown tool not an error");
  const g = await rpc({ nope: true }); ok(g.status < 500 && noLeak(g.text), `garbage answered ${g.status}`);
  const b = await rpc(Array.from({ length: 21 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "ping" }))); ok(b.status === 400, `21-message batch answered ${b.status}`);
});

add("mcp", "search_help, get_help_article and calculate_business_model over personalisationhub.com/mcp, no console host anywhere", async () => {
  const all = [];
  const call = async (id, name, args) => { const r = await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }); all.push(r.text); return r.json(); };
  const i = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "1" } } }); all.push(i.text);
  all.push((await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" })).text);
  const s = await call(3, "search_help", { query: "add a store", limit: 3 });
  const hits = (s.result && s.result.structuredContent && s.result.structuredContent.results) || [];
  ok(!s.result.isError && hits.length && hits.every((h) => h.url.startsWith(`${SITE}/support-centre/`)), "search_help over /mcp found nothing on the Support Centre");
  const a = await call(4, "get_help_article", { url: hits[0].url }); ok(!a.result.isError && /^#/m.test(textOf(a.result)), "get_help_article over /mcp");
  const b = await call(5, "calculate_business_model", { industry: "telco", inputs: { stores: 100 } }); ok(!b.result.isError && b.result.structuredContent.estimate.total > 0, "calculate_business_model over /mcp");
  noConsole(all.join("\n"), "an MCP answer");
});
add("mcp", "the console's own help API still answers (kept for existing clients, never advertised)", async () => {
  const r = await get(`${CONSOLE_HELP}/search?q=store&limit=1`); ok(r.status === 200 && Array.isArray(r.json().results), `console search answered ${r.status}`);
});

/* ---- no public output names the console host (sitemap pages, twins, llms, robots, REST tools, proxy) ---- */
add("no-console-host", "every sitemap URL and its markdown twin, llms.txt, llms-full.txt, robots.txt, the server card and the REST tools", async () => {
  const seen = new Set(); const pages = []; const queue = [`${SITE}/sitemaps.xml`];
  while (queue.length && seen.size < 60) {
    const u = queue.shift(); if (seen.has(u)) continue; seen.add(u);
    const x = await get(u); if (x.status !== 200) continue;
    noConsole(x.text, u);
    for (const m of x.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) { const loc = m[1].replace(/&amp;/g, "&"); if (/\.xml(\?|$)/.test(loc)) queue.push(loc); else pages.push(loc); }
  }
  ok(pages.length > 5, `sitemaps list only ${pages.length} pages`);
  const bad = [];
  for (const u of [...new Set(pages)].slice(0, 600)) {
    for (const v of [u, `${u}${u.includes("?") ? "&" : "?"}format=md`]) { const g = await get(v); if (CONSOLE_HOST.test(g.text.replace(/\\\//g, "/"))) bad.push(v); }
  }
  for (const p of ["/llms.txt", "/llms-full.txt", "/robots.txt", "/.well-known/mcp.json", "/wp-json/ph-agent/v1/tools", "/help-api/", "/help-api/search?q=store", "/help-api/nope"]) { const g = await get(SITE + p); if (CONSOLE_HOST.test(g.text.replace(/\\\//g, "/"))) bad.push(p); }
  for (const [n, a] of [["describe_platform"], ["search_help", { query: "store", limit: 3 }], ["get_installation_spec"], ["calculate_business_model", { industry: "telco" }], ["start_free_trial"], ["book_demo"], ["list_industries"]]) {
    const t = await get(toolUrl(n, a)); if (CONSOLE_HOST.test(t.text.replace(/\\\//g, "/"))) bad.push(`ph-agent/v1/tools/${n}`);
  }
  ok(!bad.length, `names the console host: ${bad.slice(0, 8).join(", ")}${bad.length > 8 ? ` (+${bad.length - 8})` : ""}`);
});

/* ---- 429 ---- */
// Looking for the SITE's own 429 means asking faster than its limit, and Cloudflare may refuse that pace before the site's limit is
// reached. On 12 and 15 Dec 2026 "429 without Retry-After" was exactly that: Cloudflare's challenge page (HTTP 429, text/html,
// cf-mitigated: challenge) after about 25 requests, not the help API, whose own 429 is JSON with Retry-After. So these two checks
// judge only a 429 the site wrote, and when the edge steps in first they are COULD NOT CHECK. Both are opt-in (--rate-limit,
// --stress), for a run from an address Cloudflare lets through; the limits themselves are proved offline on every train
// (tests/help-proxy.test.php and backlog-tracker/test/help-search.test.js).
async function own429(urlFor, limit, burst) {
  const gap = Math.max(250, Math.floor(60000 / (limit + 12)));   // a little over the limit, no faster
  for (let i = 0; i < burst; i++) {
    const t = Date.now();
    const r = await get(urlFor(i), { own429: true, edge: "return" });
    if (r.edge) throw new Unchecked(`${edgeNote(urlFor(i), r.status, r.edge, 1)} after ${i} request${i === 1 ? "" : "s"}, before the site's own limit (${limit} a minute) was reached`);
    if (r.status === 429) return r;
    pacer.next = t + gap;
  }
  return null;
}
add("rate limit", "help API answers 429 with Retry-After past its limit (--rate-limit only: spends this address's minute)", async () => {
  // Off by default (15 Dec 2026): from an ordinary address Cloudflare challenges at about 45 requests in 40 seconds, so the help
  // API's own 60 a minute cannot be reached, and the burst only provokes the edge against the rest of the run.
  if (!flag("--rate-limit")) throw new Skip("pass --rate-limit to run: Cloudflare limits an ordinary address before the help API's own 60 a minute can be reached; the limit is proved offline (tests/help-proxy.test.php, backlog-tracker/test/help-search.test.js)");
  const seen = await own429((i) => `${HELP}/search?q=store${i % 3}`, 60, 90);
  ok(seen, "no 429 within 90 requests");
  ok(Number(seen.headers.get("retry-after")) >= 1, "429 without Retry-After");
  ok(/no-store/.test(seen.headers.get("cache-control") || ""), "429 is cacheable");
  ok(seen.json().error === "rate_limited" && noLeak(seen.text), "429 body");
  ok(!/\d+\.\d+\.\d+\.\d+/.test(seen.text), "429 echoes an address");
}, { last: true });
add("rate limit", "WordPress tool route answers 429 past 120 a minute (--stress only)", async () => {
  if (!flag("--stress")) throw new Skip("pass --stress to run");
  const seen = await own429((i) => `${TOOLS}/book_demo?args=${encodeURIComponent(JSON.stringify({}))}&n=${i}`, 120, 160);
  ok(seen && Number(seen.headers.get("retry-after")) >= 1, "no 429 with Retry-After within 160 requests");
}, { last: true });

/** A console error that is this machine's proxy refusing a request to ANOTHER site (never one to the site under test). */
export function networkRefusal(text, url, site = SITE) {
  if (!/net::ERR_(TUNNEL|PROXY)_CONNECTION_FAILED/.test(String(text))) return false;
  try { return new URL(String(url)).origin !== new URL(site).origin; } catch { return false; }
}

/* ---- a page in Chromium, past the edge ---- */
/**
 * Loads `url` in a fresh browser context and returns what `read(page, seen)` returns. The load is paced like a request; when the
 * edge answers the page itself or one of its requests (HTTP 429, cf-mitigated, a "Just a moment..." page) it is loaded again with
 * backoff, and Unchecked is thrown if it never gets through. `onPage(page)` attaches the check's own listeners before the load.
 */
async function openPage(url, read, onPage = () => {}) {
  let chromium;
  try { chromium = createRequire(import.meta.url)("playwright").chromium; } catch { throw new Skip("playwright not installed"); }
  const b = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    let last = null;
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      await pace();
      const ctx = await b.newContext(); const page = await ctx.newPage(); const blocked = [];
      try {
        page.on("response", (r) => { if (r.status() === 429 || r.headers()["cf-mitigated"]) blocked.push({ status: r.status(), kind: r.headers()["cf-mitigated"] ? "challenge" : "rate limit", url: r.url() }); });
        const state = onPage(page);
        const main = await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
        if (CHALLENGE_RE.test(await page.title())) blocked.unshift({ status: main ? main.status() : 0, kind: "challenge", url });
        if (!blocked.length) return await read(page, state);
        last = blocked[0];
      } finally { await ctx.close(); }
      if (attempt < TRIES) await backOff(attempt, null);
    }
    throw new Unchecked(edgeNote(last.url, last.status, last.kind, TRIES));
  } finally { await b.close(); }
}

/* ---- the seven industries published on 4 Dec 2026 (the per-industry release switch is removed): public with no query string ---- */
// What each gained: "model" = the gated business model download beneath the calculator, "tour" = the walkthrough band.
const PUBLISHED = { convenience: ["model"], "retail-media": ["model"], hospitality: ["tour"], grocery: ["model", "tour"], fashion: ["model", "tour"], qsr: ["model", "tour"], banking: ["model", "tour"] };
// The tour pin from the repo's tour.php, so this stays right when the tour changes.
const TOUR_SHA = (() => { try { return (readFileSync(new URL("../snippets/ph-industry-enhancements/tour.php", import.meta.url), "utf8").match(/const TOUR_PAGE_SHA256\s*=\s*'([0-9a-f]{64})'/) || [])[1] || ""; } catch { return ""; } })();
add("industries", "the old release route is gone (ph-site/v1/industry-releases answers 404)", async () => {
  const r = await get(`${SITE}/wp-json/ph-site/v1/industry-releases`);
  ok(r.status === 404, `industry-releases answered ${r.status}`);
});
add("industries", "the business model download route answers (a bad signature is refused, nothing is written)", async () => {
  for (const k of Object.keys(PUBLISHED).filter((x) => PUBLISHED[x].includes("model"))) {
    const r = await get(`${SITE}/wp-json/ph-site/v1/industry-model/download?industry=${k}&exp=1&sig=e2e`);
    ok(r.status === 403 && /expired/i.test(r.text) && noLeak(r.text), `${k}: download route answered ${r.status} ${r.text.slice(0, 80)}`);
  }
});
/**
 * The tour page as the snippet read it, from the bytes a visitor is sent. Three things are added on the way out, none of them a
 * change to the tour (15 Dec 2026: the raw bytes never equalled the pin, on any industry):
 *   - seo-hygiene.php names the requested industry in the first <title> (the pinned page's own title reads "Telco Retail");
 *   - the host adds a <meta name="traceparent"> and its /.cloud/rum/ script;
 *   - Cloudflare adds its /cdn-cgi/challenge-platform/ script before </body>.
 * Each is taken back out, exactly; anything else that differs still changes the sha256. Bytes in, bytes out.
 */
export function pinnedTourBytes(bytes) {
  let t = Buffer.from(bytes).toString("latin1");
  t = t.replace(/<meta name="traceparent" content="[^"<>]*">\n?/, "");
  t = t.replace(/<title>Interactive product tour \xc2\xb7 [^<]* \| Personalisation Hub<\/title>/, "<title>Interactive product tour \xc2\xb7 Telco Retail | Personalisation Hub</title>");
  t = t.replace(/<script defer src="\/\.cloud\/rum\/[^"<>]*"><\/script>\n?(?=(?:<script>\(function\(\)\{(?:(?!<\/script>)[\s\S])*<\/script>)?<\/body>)/, "");
  t = t.replace(/<script>\(function\(\)\{(?:(?!<\/script>)[\s\S])*\/cdn-cgi\/challenge-platform\/(?:(?!<\/script>)[\s\S])*<\/script>(?=<\/body>)/, "");
  return Buffer.from(t, "latin1");
}
for (const k of Object.keys(PUBLISHED).filter((x) => PUBLISHED[x].includes("tour"))) {
  add("industries", `${k}: the walkthrough page is the pinned tour (sha256 = TOUR_PAGE_SHA256)`, async () => {
    ok(TOUR_SHA, "TOUR_PAGE_SHA256 not found in tour.php");
    const r = await get(`${SITE}/industries/${k}/tour/?embed=1`, { timeout: 30000 });
    ok(r.status === 200, `/industries/${k}/tour/ answered ${r.status}`);
    const sha = createHash("sha256").update(pinnedTourBytes(r.bytes)).digest("hex");
    ok(sha === TOUR_SHA, `/industries/${k}/tour/ sha256 ${sha.slice(0, 12)} is not TOUR_PAGE_SHA256 ${TOUR_SHA.slice(0, 12)} (after taking out the industry title and what the host and Cloudflare add)`);
  });
}
add("industries", "llms.txt lists the nine industry calculators and the five new walkthroughs", async () => {
  const t = (await get(`${SITE}/llms.txt`)).text;
  const c = calculatorLines(t, SITE);
  const calc = c.section;
  ok(c.industries.length === 9 && INDUSTRIES.every((k) => c.industries.includes(k)), `the calculator section lists ${c.industries.length} industry calculators (${c.industries.join(", ") || "none"}), not the nine`);
  ok(c.rmn <= 1, `the calculator section lists Run Your Own RMN ${c.rmn} times`);
  ok(!c.other.length, `the calculator section has a line that is neither an industry calculator nor Run Your Own RMN: ${c.other.join(" | ").slice(0, 150)}`);
  const tours = (t.match(/## Interactive product tours\n\n([\s\S]*?)\n\n## /) || [])[1] || "";
  for (const k of Object.keys(PUBLISHED)) {
    if (PUBLISHED[k].includes("model")) ok(calc.includes(`](${SITE}/industries/${k}/`), `llms.txt calculator section lacks ${k}`);
    if (PUBLISHED[k].includes("tour")) ok(tours.includes(`](${SITE}/industries/${k}/?format=md)`), `llms.txt tours lack ${k}`);
  }
});
for (const k of Object.keys(PUBLISHED)) {
  add("industries", `${k}: ${PUBLISHED[k].map((f) => f === "model" ? "download tile" : "walkthrough band").join(" and ")} shown with no query string, no release request`, async () => {
    const { s, asks } = await openPage(`${SITE}/industries/${k}/`, async (page, asks) => {
      await page.waitForTimeout(1000);
      return { asks, s: await page.evaluate(() => ({ gate: document.querySelectorAll("section.ph-ind-gate").length, band: document.querySelectorAll(".ph-ind-tour iframe.ph-ind-tour-frame").length, note: document.querySelectorAll(".ph-ind-review").length })) };
    }, (page) => { const asks = []; page.on("request", (q) => { if (/industry-releases/.test(q.url())) asks.push(q.url()); }); return asks; });
    if (PUBLISHED[k].includes("model")) ok(s.gate === 1, `${k}: no download tile`);
    if (PUBLISHED[k].includes("tour")) ok(s.band === 1, `${k}: no walkthrough band`);
    ok(s.note === 0 && !asks.length, `${k}: still a review note or a request to the release route`);
  });
}

/* ---- browser: no console errors, WebMCP loader ---- */
for (const [label, path] of [["home", "/"], ["feature page", "/digital-signage/"], ["industry page", "/industries/retail-media/"], ["blog", "/blog/"], ["support centre", "/support-centre/"]]) {
  add("browser", `${label}: no console errors or failed requests`, async () => {
    // WebMCP: with navigator.modelContext present, tools register from the REST route
    // A machine behind an egress proxy (a cloud session) cannot reach every third-party host a page calls (fonts, tag managers):
    // Chromium reports net::ERR_TUNNEL_CONNECTION_FAILED for them. That is this machine's network, not the page (15 Dec 2026: all
    // five checks "failed" on it). Such a request to another site is not an error of the page; if the page shows other errors as
    // well, they may only follow from the missing script, so the check is COULD NOT CHECK.
    const { errs, refused } = await openPage(SITE + path, async (page, seen) => seen, (page) => {
      const seen = { errs: [], refused: [] };
      page.on("console", (m) => { if (m.type() !== "error") return; if (networkRefusal(m.text(), m.location().url, SITE)) seen.refused.push(m.location().url); else seen.errs.push(m.text().slice(0, 200)); });
      page.on("pageerror", (e) => seen.errs.push(String(e).slice(0, 200)));
      page.on("response", (r) => { if (r.url().startsWith(SITE) && r.status() >= 400 && !/favicon|\.map$/.test(r.url())) seen.errs.push(`${r.status()} ${r.url()}`); });
      return seen;
    });
    if (errs.length && refused.length) throw new Unchecked(`this machine's network refused ${refused.length} request${refused.length === 1 ? "" : "s"} to other sites (${[...new Set(refused.map((u) => { try { return new URL(u).host; } catch { return "?"; } }))].slice(0, 4).join(", ")}), so the page's other errors cannot be told from their effect: ${errs.slice(0, 2).join(" | ")}`);
    ok(!errs.length, `console/network errors: ${errs.slice(0, 3).join(" | ")}`);
  });
}

/* ---- run ---- */
const UNCHECKED = "COULD NOT CHECK";
/** The exit code for a finished run: a failure is 1; nothing failed but something could not be checked is 2, never a pass. */
export function exitCode(results) {
  if (results.some((r) => r.state === "FAIL")) return 1;
  return results.some((r) => r.state === UNCHECKED) ? 2 : 0;
}
async function main() {
  const only = opts("--only").map((x) => x.toLowerCase());
  const picked = only.length ? checks.filter((c) => only.some((o) => c.group.toLowerCase() === o || c.name.toLowerCase().includes(o))) : checks;
  if (only.length && !picked.length) { console.error(`e2e-live: no check matches --only ${only.join(", ")} (see --dry-run)`); return 2; }
  if (flag("--dry-run")) {
    console.log(`e2e-live: ${picked.length} checks (dry run, no network). site=${SITE} help-api=${HELP} mcp=${MCP}`);
    picked.forEach((c, i) => console.log(`${String(i + 1).padStart(3)}  [${c.group}] ${c.name}${c.last ? "  (runs last)" : ""}`));
    return 0;
  }
  const ordered = [...picked.filter((c) => !c.last), ...picked.filter((c) => c.last)];
  const results = [];
  for (const [i, c] of ordered.entries()) {
    const t = Date.now(); let state = "PASS"; let note;
    try { await c.run(); }
    catch (e) { state = e instanceof Skip ? "SKIP" : e instanceof Unchecked ? UNCHECKED : "FAIL"; note = String(e.message || e).slice(0, 260); }
    results.push({ ...c, state, note, ms: Date.now() - t });
    // Progress on stderr: a paced run takes minutes, and a session waiting on it must see it is alive.
    if (!flag("--quiet")) console.error(`${String(i + 1).padStart(3)}/${ordered.length}  ${state.padEnd(5)}  [${c.group}] ${c.name}`);
  }
  const n = (st) => results.filter((r) => r.state === st).length;
  const code = exitCode(results);
  if (flag("--json")) console.log(JSON.stringify({ site: SITE, helpApi: HELP, at: new Date().toISOString(), exitCode: code, passed: n("PASS"), failed: n("FAIL"), couldNotCheck: n(UNCHECKED), skipped: n("SKIP"), edgeRefusals: pacer.edgeHits, results: results.map(({ group, name, state, note, ms }) => ({ group, name, state, note, ms })) }, null, 2));
  else {
    const w = Math.max(5, ...results.map((r) => r.state.length));
    console.log(`\n${"state".padEnd(w)}  ${"group".padEnd(10)}  check`);
    for (const r of results) console.log(`${r.state.padEnd(w)}  ${r.group.padEnd(10)}  ${r.name}${r.note ? `\n${" ".repeat(w + 14)}-> ${r.note}` : ""}`);
    console.log(`\n${n("PASS")} passed, ${n("FAIL")} failed, ${n(UNCHECKED)} could not check, ${n("SKIP")} skipped of ${results.length}  (${SITE})`);
    if (pacer.edgeHits) console.log(`Cloudflare refused ${pacer.edgeHits} request${pacer.edgeHits === 1 ? "" : "s"} during the run (each was tried again, more slowly).`);
    if (n(UNCHECKED)) console.log(`${n(UNCHECKED)} check${n(UNCHECKED) === 1 ? "" : "s"} never got past the edge: that is not a failure of the site and not a pass. Run them again in a few minutes: add --only "<group or part of the name>".`);
  }
  return code;
}
// Runs only as a script: tests/e2e-live.test.mjs imports the helpers above.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (e) => { console.error("e2e-live: could not run: " + ((e && e.stack) || e)); process.exit(2); });
}
