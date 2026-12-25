"use strict";
// The fact check's way to read a vendor's page (ticket a1url1yfUzDeQ2TIRPyZ, 23
// Dec 2026). A cloud session's network settings refuse vendor sites, so on 23 Dec
// 2026 a fact check judged claims from search results. This reads one public page
// and gives back its words, and nothing else.
//
// Two callers, no public address:
//   - scripts/run-backlog-automation.js reads every source of a ticket's
//     statements before the ticket may land;
//   - onSourceReadRequested (functions/index.js) answers a sourceReads/{id}
//     document, which only the board's automation user may write (firestore.rules).
//     A session asks with scripts/source-read.js: Firestore is the one host every
//     cloud session already reaches, so no network setting has to change.
//
// What keeps it safe: https on the usual port and GET only, no cookie, login or
// header of the caller's; only hosts in source-hosts.json (and their subdomains);
// each redirect is checked again, by hand; the connection is made to an address
// that was checked to be public, so a name cannot change under it; a limit on
// time, size and redirects; only text comes back.
//
// readSourcePage(url) → { url, outcome, status, finalUrl, title, text, reason }
//   read      the page's words are in `text`
//   missing   the address does not exist (404, 410, no such host, a "not found" page)
//   unread    it may exist but could not be read (a bot wall, an error, not text)
//   refused   not an address this may open
// Only "read" can support a statement: a source nobody read never passes.
const https = require("https");
const dns = require("dns");
const net = require("net");
const zlib = require("zlib");

const SOURCE_HOSTS = require("./source-hosts.json").hosts;
const MAX_URL = 500;
const MAX_REDIRECTS = 4;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_TEXT = 60000;
// A page with fewer characters of text than this has not shown its content (built by scripts, or a wall).
const MIN_TEXT = 200;
const TIMEOUT_MS = 20000;
const USER_AGENT = "Mozilla/5.0 (compatible; PH-FactCheck/1.0; +https://personalisationhub.com/)";

const NOT_PUBLIC = new net.BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]]) NOT_PUBLIC.addSubnet(a, n, "ipv4");
const PUBLIC_V6 = new net.BlockList();
PUBLIC_V6.addSubnet("2000::", 3, "ipv6");
// Ranges inside 2000::/3 that carry an IPv4 address or are for documentation.
const NOT_PUBLIC_V6 = new net.BlockList();
for (const [a, n] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]]) NOT_PUBLIC_V6.addSubnet(a, n, "ipv6");
function isPublicAddress(ip) {
  if (net.isIPv4(ip)) return !NOT_PUBLIC.check(ip, "ipv4");
  if (net.isIPv6(ip)) return PUBLIC_V6.check(ip, "ipv6") && !NOT_PUBLIC_V6.check(ip, "ipv6");
  return false;
}

const hostAllowed = (host, hosts = SOURCE_HOSTS) => hosts.some((h) => host === h || host.endsWith(`.${h}`));

// { url } as it will be opened, or { problem } in plain words.
function sourceAddress(raw, hosts = SOURCE_HOSTS) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > MAX_URL) return { problem: "it is not a web address" };
  let u;
  try { u = new URL(s); } catch { return { problem: "it is not a web address" }; }
  if (u.protocol !== "https:") return { problem: "it does not start with https://" };
  if (u.username || u.password) return { problem: "it carries a login" };
  if (u.port) return { problem: "it names a port" };
  if (!hostAllowed(u.hostname, hosts)) return { problem: `${u.hostname} is not on the list of sites the fact check may read (functions/source-hosts.json)`, unlisted: true };
  u.hash = "";
  return { url: u.href };
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", copy: "©", reg: "®", trade: "™" };
const decode = (s) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, d, x, name) => {
  if (name) return ENTITIES[name.toLowerCase()] || all;
  const n = d ? Number(d) : parseInt(x, 16);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
});
const tidy = (s) => decode(s).replace(/[ \t\f\r\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{2,}/g, "\n").trim();

// Replaces tags. What follows the last ">" holds none, and looking for one from
// each "<" in it would take a hostile page minutes.
const replaceTags = (s, re, by) => { const end = s.lastIndexOf(">") + 1; return s.slice(0, end).replace(re, by) + s.slice(end); };

// A page's title and the words a reader sees.
function pageWords(html) {
  const h = String(html).replace(/<!--[\s\S]*?(?:-->|$)/g, " ");
  const title = tidy(((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h) || [])[1] || "").replace(/<[^>]*>/g, " ")).slice(0, 300);
  const shown = h.replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, " ");
  const text = tidy(replaceTags(replaceTags(shown, /<\/?(?:p|div|section|article|li|ul|ol|h[1-6]|tr|table|br|header|footer|main|nav|figure|blockquote|dt|dd)\b[^>]*>/gi, "\n"), /<[^>]*>/g, " "));
  return { title, text: text.slice(0, MAX_TEXT) };
}
const WALL_RE = /just a moment|attention required|access denied|verify you are (?:a )?human|are you a robot|security check|enable javascript and cookies|request unsuccessful/i;
const NOT_FOUND_RE = /\b(?:page|content) (?:not found|can(?:no|')t be found|could not be found)\b|^\s*(?:error )?404\b|\b404 (?:error|not found|page)\b/i;

// Looks a name up and hands on only public addresses, so the connection is made
// to the very address that was checked.
function publicLookup(lookup) {
  return (host, opts, cb) => {
    lookup(host, { all: true }, (err, list) => {
      if (err) return cb(err);
      const bad = !list.length || list.some((a) => !isPublicAddress(a.address));
      if (bad) return cb(Object.assign(new Error("that address is not public"), { code: "ENOTPUBLIC" }));
      return opts && opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
    });
  };
}

function unpack(buffer, encoding) {
  const opts = { maxOutputLength: MAX_BYTES, finishFlush: zlib.constants.Z_SYNC_FLUSH };
  if (!encoding || encoding === "identity") return buffer;
  if (encoding === "gzip" || encoding === "x-gzip") return zlib.gunzipSync(buffer, opts);
  if (encoding === "deflate") return zlib.inflateSync(buffer, opts);
  if (encoding === "br") return zlib.brotliDecompressSync(buffer, { maxOutputLength: MAX_BYTES });
  throw new Error(`it is packed as ${encoding}`);
}

// One GET, no redirect followed. → { status, location, type, body }
function get(url, { timeoutMs, lookup, request }) {
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: "GET", agent: false, lookup: publicLookup(lookup),
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,text/plain;q=0.9", "Accept-Language": "en", "Accept-Encoding": "identity" },
    }, (res) => {
      const done = (body) => resolve({ status: res.statusCode, location: res.headers.location || "", type: String(res.headers["content-type"] || ""), encoding: String(res.headers["content-encoding"] || "").trim().toLowerCase(), body });
      if (res.statusCode >= 300 && res.statusCode < 400) { done(Buffer.alloc(0)); req.destroy(); return; }
      const parts = []; let size = 0;
      res.on("data", (d) => {
        size += d.length;
        if (size > MAX_BYTES) { reject(new Error("the page is too large")); req.destroy(); return; }
        parts.push(d);
      });
      res.on("end", () => done(Buffer.concat(parts)));
      res.on("error", reject);
    });
    const timer = setTimeout(() => req.destroy(new Error("the site did not answer in time")), timeoutMs);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end();
  });
}

async function readSourcePage(raw, { hosts = SOURCE_HOSTS, lookup = dns.lookup, request = https.request, timeoutMs = TIMEOUT_MS } = {}) {
  const out = (outcome, more = {}) => ({ url: String(raw || "").slice(0, MAX_URL), outcome, status: 0, finalUrl: "", title: "", text: "", reason: "", ...more });
  const first = sourceAddress(raw, hosts);
  if (first.problem) return out("refused", { reason: first.problem });
  const deadline = Date.now() + timeoutMs;
  let at = first.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let r;
    try {
      r = await get(at, { timeoutMs: Math.max(1, deadline - Date.now()), lookup, request });
    } catch (err) {
      const code = err && err.code;
      if (code === "ENOTFOUND") return out("missing", { finalUrl: at, reason: "there is no such site" });
      if (code === "ENOTPUBLIC") return out("refused", { finalUrl: at, reason: "it does not lead to a public address" });
      return out("unread", { finalUrl: at, reason: `the site could not be reached (${String((err && (err.code || err.message)) || err).slice(0, 120)})` });
    }
    if (r.status >= 300 && r.status < 400 && r.location) {
      let next;
      try { next = sourceAddress(new URL(r.location, at).href, hosts); } catch { next = { problem: "it is not a web address" }; }
      if (next.problem) return out("refused", { status: r.status, finalUrl: at, reason: `it leads to another address, and ${next.problem}` });
      at = next.url;
      continue;
    }
    const seen = { status: r.status, finalUrl: at };
    if (r.status === 404 || r.status === 410) return out("missing", { ...seen, reason: `the site answers "not found" (${r.status})` });
    if (r.status !== 200) return out("unread", { ...seen, reason: `the site answered ${r.status}` });
    if (!/^(?:text\/(?:html|plain)|application\/xhtml\+xml)\b/i.test(r.type)) return out("unread", { ...seen, reason: `it is not a web page (${r.type.slice(0, 60) || "no type given"})` });
    let body;
    try { body = unpack(r.body, r.encoding).toString("utf8"); } catch (err) { return out("unread", { ...seen, reason: `it could not be unpacked (${String(err.message).slice(0, 80)})` }); }
    const page = /^text\/plain/i.test(r.type) ? { title: "", text: tidy(body).slice(0, MAX_TEXT) } : pageWords(body);
    if (NOT_FOUND_RE.test(page.title)) return out("missing", { ...seen, title: page.title, reason: "the page says it was not found" });
    if (WALL_RE.test(page.title) || page.text.length < MIN_TEXT) return out("unread", { ...seen, title: page.title, reason: "the site showed no page to read (it may block automatic readers)" });
    return out("read", { ...seen, ...page });
  }
  return out("unread", { finalUrl: at, reason: "it leads on to too many other addresses" });
}

module.exports = { SOURCE_HOSTS, MAX_REDIRECTS, MAX_BYTES, MIN_TEXT, MAX_TEXT, isPublicAddress, hostAllowed, sourceAddress, pageWords, readSourcePage };
