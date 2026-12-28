// node ph-website/tests/e2e-live.test.mjs : offline tests of the production check itself (tests/e2e-live.mjs), 15 Dec 2026
// (ticket F2Rd7ntQMbU0D6hcW53e). On a healthy site that check reported 53 failed of 107, for three reasons that had nothing to do
// with the site. Each is pinned here, with no network beyond a fixture server on 127.0.0.1:
//   1. the leak rule: a public plugin asset link is not a leak; a filesystem path or a PHP error is;
//   2. the calculator count: nine industry calculators, and the Run Your Own RMN line is allowed;
//   3. the edge: an answer Cloudflare wrote (HTTP 429, a "Just a moment..." page) is tried again, and a request that never gets
//      through is COULD NOT CHECK (exit 2), never FAIL; the site's own 429 (JSON, Retry-After) is told apart from it.
import http from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findLeak, calculatorLines, edgeBlock, retryDelayMs, exitCode, hostAssetHop, siteCookies, pinnedTourBytes, networkRefusal } from "./e2e-live.mjs";

const CLI = fileURLToPath(new URL("./e2e-live.mjs", import.meta.url));
let failed = 0; let passed = 0;
const t = (name, cond, detail = "") => { if (cond) passed++; else { failed++; console.error(`FAIL: ${name}${detail ? ` (${detail})` : ""}`); } };

/* ---- 1. the leak rule ---- */
const SITE = "https://personalisationhub.com";
const clean = [
  `<link rel="stylesheet" href="${SITE}/wp-content/plugins/elementor/assets/css/frontend.min.css?ver=3.30">`,
  `<script src="${SITE}/wp-content/plugins/elementor-pro/assets/js/frontend.min.js"></script>`,
  `<script>var elementorFrontendConfig = {"urls":{"assets":"https:\\/\\/personalisationhub.com\\/wp-content\\/plugins\\/elementor\\/assets\\/"}};</script>`,
  `<link href="//personalisationhub.com/wp-content/plugins/elementor/assets/lib/swiper/swiper.min.css">`,
  `<img src="/wp-content/uploads/2026/12/store.webp" srcset="/wp-content/uploads/2026/12/store-300.webp 300w, ${SITE}/wp-content/uploads/2026/12/store-768.webp 768w">`,
  `<script src="/wp-content/plugins/elementor/assets/js/frontend.min.js"></script>`,
  `<style>.a{background:url(/wp-content/themes/hello-elementor/a.png)} .b{background:url('${SITE}/wp-content/plugins/x/b.png')}</style>`,
  `<a href="${SITE}/home/">Home</a> <a href="https://example.com/var/www/">x</a>`,
  `- [Digital signage](${SITE}/digital-signage/?format=md): screens in every store`,
  `{"error":"rate_limited","error_description":"Too many requests from this address. Try again in 12 seconds."}`,
];
for (const html of clean) t(`not a leak: ${html.slice(0, 70)}`, findLeak(html) === "", `matched "${findLeak(html)}"`);
const leaks = [
  ["a PHP warning with a plugin path", `<b>Warning</b>: Warning: include(/var/www/html/wp-content/plugins/ph/x.php): failed to open stream`],
  ["a fatal error", `Fatal error: Uncaught Error: Call to undefined function ph_x() in /srv/htdocs/wp-content/plugins/code-snippets/php/snippet-ops.php:582`],
  ["a filesystem path to a plugin", `{"message":"cannot read /srv/htdocs/wp-content/plugins/elementor/includes/base.php"}`],
  ["a Windows filesystem path", `C:\\sites\\ph\\wp-content\\plugins\\x\\y.php`],
  ["a home directory", `open_basedir restriction in effect. File(/home/phsite/public_html/a) is not within the allowed path(s)`],
  ["/var/www with no plugin", `No such file or directory in /var/www/html/index.php`],
  ["a PHP notice line", `Undefined index: slug in main.php on line 212`],
  ["a stack trace", `#0 {main}\nStack trace:\n#1 x`],
  ["a JS stack frame", `TypeError: x is not a function\n    at render (enhance.js:120)`],
  ["a database error", `PDOException: SQLSTATE[HY000]`],
  ["a file URL to a server path", `{"url":"file:///var/www/html/secret.txt"}`],
  ["a leak next to a public link", `<link href="${SITE}/wp-content/plugins/elementor/a.css"> Warning: Undefined variable $x in /srv/htdocs/wp-content/plugins/ph/main.php on line 3`],
];
for (const [name, body] of leaks) t(`a leak: ${name}`, findLeak(body) !== "");

/* ---- 2. the calculator count ---- */
const IND = ["telco", "pharmacy", "hospitality", "convenience", "retail-media", "grocery", "fashion", "qsr", "banking"];
const llms = (lines) => `# Personalisation Hub\n\n## Business model calculator\n\n${lines.join("\n")}\n\nSupported industries: ...\n\n## Interactive product tours\n\n- [x](${SITE}/industries/qsr/?format=md)\n\n## For AI agents\n`;
const indLines = IND.map((k) => `- [${k} business model calculator](${SITE}/industries/${k}/): Enter a few figures.`);
const rmnLine = `- [Run Your Own RMN earnings calculator](${SITE}/run-your-own-rmn/): Enter a few figures.`;
{
  const live = calculatorLines(llms([...indLines, rmnLine]), SITE);   // /llms.txt as it is on 15 Dec 2026: ten lines
  t("nine industries plus Run Your Own RMN: nine industry calculators", live.industries.length === 9 && IND.every((k) => live.industries.includes(k)), live.industries.join(","));
  t("nine industries plus Run Your Own RMN: the RMN line is counted apart", live.rmn === 1 && live.other.length === 0);
  const before = calculatorLines(llms(indLines), SITE);               // before the RMN page was public: nine lines
  t("nine industries, no RMN line: still nine", before.industries.length === 9 && before.rmn === 0 && before.other.length === 0);
  const eight = calculatorLines(llms([...indLines.slice(1), rmnLine]), SITE);
  t("eight industries plus RMN is not nine (the RMN line never stands in for an industry)", eight.industries.length === 8 && !eight.industries.includes("telco"));
  const odd = calculatorLines(llms([...indLines, `- [Lindt calculator](${SITE}/lindt-chocolate/): x`, `- [Elsewhere](https://example.com/industries/telco/): x`]), SITE);
  t("a line that is neither is reported", odd.other.length === 2 && odd.industries.length === 9);
  t("no calculator section: nothing counted", calculatorLines("# x\n\n## Industries\n\n- [a](b)\n\n", SITE).industries.length === 0);
}

/* ---- 3. the edge ---- */
const CHALLENGE = `<!DOCTYPE html><html lang="en-US"><head><title>Just a moment...</title></head><body><script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script></body></html>`;
const hdr = (o) => (n) => o[n.toLowerCase()] || null;
t("edge: the challenge page Cloudflare sent on 15 Dec (429, text/html, cf-mitigated)", edgeBlock(429, hdr({ "content-type": "text/html; charset=UTF-8", "cf-mitigated": "challenge" }), CHALLENGE) === "challenge");
t("edge: a challenge page with no cf-mitigated header (403)", edgeBlock(403, hdr({ "content-type": "text/html" }), CHALLENGE) === "challenge");
t("edge: a 429 that is not JSON is the edge's rate limit", edgeBlock(429, hdr({ "content-type": "text/plain" }), "error code: 1015") !== "" && edgeBlock(429, hdr({}), "") === "rate limit");
t("site: the help API's own 429 (JSON, Retry-After)", edgeBlock(429, hdr({ "content-type": "application/json; charset=utf-8", "retry-after": "12" }), `{"error":"rate_limited"}`) === "");
t("site: a JSON answer that quotes 'Just a moment...' is the site's", edgeBlock(200, hdr({ "content-type": "application/json" }), `{"text":"Just a moment..."}`) === "");
t("site: an ordinary page, a 404 and a 500 are the site's", [200, 404, 500].every((s) => edgeBlock(s, hdr({ "content-type": "text/html" }), "<html><title>Personalisation Hub</title></html>") === ""));
t("backoff doubles from the base", retryDelayMs(1, null, 1000) === 1000 && retryDelayMs(2, null, 1000) === 2000 && retryDelayMs(3, "", 1000) === 4000);
t("backoff is capped", retryDelayMs(9, null, 8000) === 64000 && retryDelayMs(1, "600", 8000) === 64000);
t("backoff honours Retry-After", retryDelayMs(1, "12", 8000) === 13000 && retryDelayMs(4, "0", 8000) === 1000);
t("exit code: all passed or skipped is 0", exitCode([{ state: "PASS" }, { state: "SKIP" }]) === 0);
t("exit code: could not check is 2, never a pass", exitCode([{ state: "PASS" }, { state: "COULD NOT CHECK" }]) === 2);
t("exit code: a failure is 1, whatever else", exitCode([{ state: "FAIL" }, { state: "COULD NOT CHECK" }, { state: "PASS" }]) === 1);

/* ---- what the host and the edge add to the site's own answers ---- */
{
  const p = "/industries/tour/brand/acme/light.svg";
  t("host hop: /index.php?dynamic_asset=<the same path> is followed", hostAssetHop(302, "/index.php?dynamic_asset=%2Findustries%2Ftour%2Fbrand%2Facme%2Flight.svg", p));
  t("host hop: another path, another site, another query or a 200 is not", !hostAssetHop(302, "/index.php?dynamic_asset=%2Fwp-admin%2F", p) && !hostAssetHop(302, "https://evil.example/index.php?dynamic_asset=" + encodeURIComponent(p), p) && !hostAssetHop(302, "/index.php?dynamic_asset=" + encodeURIComponent(p) + "&to=x", p) && !hostAssetHop(302, "/wp-login.php", p) && !hostAssetHop(200, "", p) && !hostAssetHop(302, null, p));
  const H = (list) => ({ getSetCookie: () => list, get: () => list.join(", ") });
  t("cookies: Cloudflare's own (__cf_bm, cf_clearance, _cfuvid) are not the site's", siteCookies(H(["__cf_bm=abc; HttpOnly; Secure; Path=/", "cf_clearance=x; Path=/", "_cfuvid=y"])).length === 0);
  t("cookies: a cookie the site sets is reported by name", siteCookies(H(["__cf_bm=abc; Path=/", "PHPSESSID=1; Path=/", "wordpress_logged_in_x=1"])).join() === "PHPSESSID,wordpress_logged_in_x");
  t("cookies: none set", siteCookies(H([])).length === 0);
}

/* ---- a console error that is this machine's network, not the page ---- */
{
  const E = "Failed to load resource: net::ERR_TUNNEL_CONNECTION_FAILED";
  t("a refused request to another site is not the page's error", networkRefusal(E, "https://www.googletagmanager.com/gtm.js?id=x", SITE) && networkRefusal("Failed to load resource: net::ERR_PROXY_CONNECTION_FAILED", "https://fonts.googleapis.com/css2", SITE));
  t("a refused request to the site itself is still an error", !networkRefusal(E, SITE + "/wp-content/plugins/elementor/assets/js/frontend.min.js", SITE));
  t("any other console error is still an error", !networkRefusal("Failed to load resource: the server responded with a status of 500 ()", "https://www.googletagmanager.com/gtm.js", SITE) && !networkRefusal("Uncaught TypeError: x is not a function", "https://cdn.example/x.js", SITE) && !networkRefusal(E, "", SITE));
}

/* ---- the tour page: the pinned bytes, from what a visitor is sent ---- */
{
  const pin = readFileSync(new URL("../snippets/ph-industry-enhancements/tour/tour.html", import.meta.url));
  const want = (readFileSync(new URL("../snippets/ph-industry-enhancements/tour.php", import.meta.url), "utf8").match(/const TOUR_PAGE_SHA256\s*=\s*'([0-9a-f]{64})'/) || [])[1];
  const sha = (b) => createHash("sha256").update(b).digest("hex");
  t("the repo's tour.html is the pinned page", sha(pin) === want);
  t("the pinned page comes back unchanged", sha(pinnedTourBytes(pin)) === want);
  // As served on 15 Dec 2026: the industry's title, the host's traceparent meta and RUM script, Cloudflare's script before </body>.
  const served = (title, extra = "") => Buffer.from(pin.toString("latin1")
    .replace("<title>Interactive product tour \xc2\xb7 Telco Retail | Personalisation Hub</title>", `<title>Interactive product tour \xc2\xb7 ${title} | Personalisation Hub</title>`)
    .replace("</style>\n", `</style>\n<meta name="traceparent" content="00-a6a841b20b40e0fc0000001797367155-a6a841b20b40e0fc-01">\n`)
    .replace(/<\/body>\n<\/html>\n$/, `<script defer src="/.cloud/rum/otel-rum-exporter.js?v=1.0.1"></script>\n<script>(function(){function c(){var b=a.contentDocument;if(b){var d=b.createElement('script');d.innerHTML="window.__CF$cv$params={r:'a6a841b20b40e0fc',t:'MTc5'};var a=document.createElement('script');a.src='/cdn-cgi/challenge-platform/scripts/jsd/main.js';";}}c()})();</script>${extra}</body>\n</html>\n`), "latin1");
  t("the fixture differs from the pin as the live page does", sha(served("Quick Service Restaurants")) !== want && served("Banking").length > pin.length);
  t("served for QSR: the title, the host's and Cloudflare's additions come out and the pin is left", sha(pinnedTourBytes(served("Quick Service Restaurants"))) === want);
  t("served for Fashion & Department Stores (an escaped name)", sha(pinnedTourBytes(served("Fashion &amp; Department Stores"))) === want);
  t("a changed tour still fails: one byte of the page", sha(pinnedTourBytes(Buffer.from(served("Banking").toString("latin1").replace("unlock(stored, false)", "unlock(stored, true)"), "latin1"))) !== want);
  t("a changed tour still fails: another script before </body>", sha(pinnedTourBytes(served("Banking", `<script src="https://evil.example/x.js"></script>`))) !== want);
  t("a changed tour still fails: an inline script that is not Cloudflare's", sha(pinnedTourBytes(Buffer.from(pin.toString("latin1").replace(/<\/body>\n<\/html>\n$/, "<script>(function(){alert(1)})();</script></body>\n</html>\n"), "latin1"))) !== want);
}

/* ---- the script itself against a fixture site that plays the edge ---- */
const page = (extra = "") => `<!doctype html><html><head><title>Personalisation Hub</title><link rel="stylesheet" href="https://personalisationhub.com/wp-content/plugins/elementor/assets/css/frontend.min.css"><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","@id":"#org"}]}</script></head><body>${extra}</body></html>`;
function fixture(mode) {
  const hits = {}; const times = [];
  const server = http.createServer((req, res) => {
    const path = req.url.split("?")[0]; const n = (hits[path] = (hits[path] || 0) + 1); times.push(Date.now());
    const send = (status, type, body, extra = {}) => { res.writeHead(status, { "Content-Type": type, ...extra }); res.end(body); };
    const challenge = () => send(429, "text/html; charset=UTF-8", CHALLENGE, { "cf-mitigated": "challenge" });
    if (path === "/") {
      if (mode === "blocked") return challenge();
      if (mode === "flaky" && n <= 2) return n === 1 ? challenge() : send(429, "text/plain", "error code: 1015");
      return send(200, "text/html", page(mode === "leaky" ? "<b>Warning</b>: Undefined variable $x in /srv/htdocs/wp-content/plugins/ph/main.php on line 3" : ""));
    }
    if (path === "/llms.txt") {
      if (mode === "blocked") return challenge();
      const site = `http://127.0.0.1:${server.address().port}`;
      const body = llms([...indLines, rmnLine]).split(SITE).join(site) + `\n## Industries\n\n## Platform\n`;
      return send(200, "text/plain; charset=utf-8", body.replace("- [x](", ["hospitality", "grocery", "fashion", "qsr", "banking"].map((k) => `- [${k}](${site}/industries/${k}/?format=md)\n`).join("") + "- [x]("));
    }
    if (path === "/help-api/search") {
      if (mode === "own429" && n > 3) return send(429, "application/json", JSON.stringify({ error: "rate_limited", error_description: "Too many requests from this address. Try again in 7 seconds." }), { "Retry-After": "7", "Cache-Control": "no-store", "X-RateLimit-Limit": "60" });
      if (mode === "edge429" && n > 3) return challenge();
      return send(200, "application/json", JSON.stringify({ results: [] }));
    }
    send(404, "text/plain", "Not found");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, hits, times, site: `http://127.0.0.1:${server.address().port}` })));
}
function run(site, args) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, "--site", site, "--json", "--quiet", "--backoff", "5", ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; let err = "";
    p.stdout.on("data", (d) => { out += d; }); p.stderr.on("data", (d) => { err += d; });
    p.on("close", (code) => { let json = null; try { json = JSON.parse(out); } catch { /* reported below */ } resolve({ code, json, out, err }); });
  });
}
const HOME = ["--only", "home: 200, valid JSON-LD, no leaks"];
const RATE = ["--only", "help API answers 429", "--rate-limit"];
const state = (r) => (r.json && r.json.results[0] ? r.json.results[0].state : `no result: ${r.err || r.out}`);
const note = (r) => (r.json && r.json.results[0] && r.json.results[0].note) || "";
async function scenario(mode, args, check) {
  const f = await fixture(mode);
  try { await check(await run(f.site, args), f); } finally { await new Promise((res) => f.server.close(res)); }
}

await scenario("healthy", [...HOME, "--pace", "0"], (r) => {
  t("a healthy page with plugin asset links passes (exit 0)", r.code === 0 && state(r) === "PASS", `${r.code} ${state(r)} ${note(r)}`);
});
await scenario("leaky", [...HOME, "--pace", "0"], (r) => {
  t("a page showing a PHP warning fails (exit 1) and names the leak", r.code === 1 && state(r) === "FAIL" && /shows a PHP or path leak/.test(note(r)), `${r.code} ${state(r)} ${note(r)}`);
});
await scenario("flaky", [...HOME, "--pace", "0"], (r, f) => {
  t("a challenge then an edge 429 then the page: tried again and passes", r.code === 0 && state(r) === "PASS" && f.hits["/"] === 3, `${r.code} ${state(r)} hits=${f.hits["/"]} ${note(r)}`);
  t("the run says how often the edge refused it", r.json && r.json.edgeRefusals === 2 && r.json.couldNotCheck === 0);
});
await scenario("blocked", [...HOME, "--pace", "0", "--tries", "3"], (r, f) => {
  t("a page the edge never lets through is COULD NOT CHECK, not FAIL (exit 2)", r.code === 2 && state(r) === "COULD NOT CHECK" && f.hits["/"] === 3, `${r.code} ${state(r)} hits=${f.hits["/"]}`);
  t("the note says it was Cloudflare and that the site was never reached", /Cloudflare answered HTTP 429/.test(note(r)) && /never reached the site/.test(note(r)), note(r));
  t("the totals count it apart from failures", r.json && r.json.failed === 0 && r.json.couldNotCheck === 1 && r.json.exitCode === 2);
});
await scenario("healthy", ["--only", "llms.txt lists the nine industry calculators", "--pace", "0"], (r) => {
  t("llms.txt with nine industry calculators and the Run Your Own RMN line passes", r.code === 0 && state(r) === "PASS", `${r.code} ${state(r)} ${note(r)}`);
});
await scenario("own429", [...RATE, "--pace", "0"], (r, f) => {
  t("the help API's own 429 (JSON, Retry-After, no-store) passes the rate limit check", r.code === 0 && state(r) === "PASS" && f.hits["/help-api/search"] === 4, `${r.code} ${state(r)} ${note(r)}`);
});
await scenario("edge429", [...RATE, "--pace", "0"], (r, f) => {
  t("Cloudflare's 429 before the help API's limit is COULD NOT CHECK, not '429 without Retry-After'", r.code === 2 && state(r) === "COULD NOT CHECK" && /before the site's own limit \(60 a minute\)/.test(note(r)) && f.hits["/help-api/search"] === 4, `${r.code} ${state(r)} ${note(r)}`);
});
await scenario("healthy", ["--only", "home: 200", "--only", "llms.txt lists the nine", "--pace", "400"], (r, f) => {
  const gaps = f.times.slice(1).map((x, i) => x - f.times[i]);
  t("requests are paced: each starts at least --pace after the one before", r.code === 0 && gaps.length >= 1 && gaps.every((g) => g >= 300), `gaps ${gaps.join(",")}`);
});
await scenario("own429", ["--only", "help API answers 429", "--pace", "0"], (r, f) => {
  t("without --rate-limit the help API burst is not sent: SKIP with the reason, exit 0", r.code === 0 && state(r) === "SKIP" && /pass --rate-limit/.test(note(r)) && /proved offline/.test(note(r)) && !f.hits["/help-api/search"], `${r.code} ${state(r)} ${note(r)}`);
});
await scenario("healthy", ["--only", "no such check"], (r) => {
  t("--only that matches nothing is exit 2, not a pass", r.code === 2 && /no check matches/.test(r.err));
});

console.log(`e2e-live.test.mjs: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
