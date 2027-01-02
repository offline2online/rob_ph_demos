// The fact check's page reader (functions/source-pages.js): what it reads, and
// everything it refuses to open. The network is a stand-in: `sites` maps an
// address to its answer, and every lookup goes through the module's own check.
// No network, no credentials.   node test/source-pages.test.js
"use strict";
const assert = require("assert");
const zlib = require("zlib");
const { EventEmitter } = require("events");
const pages = require("../functions/source-pages");
const { readThroughBoard } = require("../scripts/source-read");

const words = "Build your own retail media platform on ad serving APIs. ".repeat(8);
const html = (title, body) => `<!doctype html><html><head><title>${title}</title><style>p{}</style></head><body><script>secret()</script><h1>${title}</h1><p>${body}</p></body></html>`;
let asked = [];
function reader(sites, addresses = {}) {
  asked = [];
  const lookup = (host, opts, cb) => { const a = addresses[host] === undefined ? "93.184.216.34" : addresses[host]; return a === null ? cb(Object.assign(new Error("no"), { code: "ENOTFOUND" })) : cb(null, [].concat(a).map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))); };
  const request = (url, opts, onRes) => {
    const req = new EventEmitter();
    req.destroy = (err) => { if (err) req.emit("error", err); req.emit("close"); };
    req.end = () => opts.lookup(new URL(url).hostname, {}, (err) => {
      if (err) { req.emit("error", err); return req.emit("close"); }
      asked.push({ url, method: opts.method, headers: opts.headers });
      const s = sites[url];
      if (s === "hang") return undefined;
      const res = new EventEmitter();
      res.statusCode = s ? s.status || 200 : 404;
      res.headers = { "content-type": "text/html; charset=utf-8", ...(s && s.headers) };
      onRes(res);
      if (s && s.body) res.emit("data", Buffer.isBuffer(s.body) ? s.body : Buffer.from(s.body));
      res.emit("end"); return req.emit("close");
    });
    return req;
  };
  return (url, more) => pages.readSourcePage(url, { lookup, request, ...more });
}
let failed = 0;
async function test(name, fn) { try { await fn(); console.log(`  ok  ${name}`); } catch (err) { failed++; console.log(`FAIL  ${name}\n      ${err.stack}`); } }
const KEVEL = "https://www.kevel.com/industries/retail-media";

(async () => {
  await test("a page is read as its words: no scripts, no markup, one GET with nothing of the caller's", async () => {
    const p = await reader({ [KEVEL]: { body: html("Retail &amp; media", words) } })(KEVEL);
    assert.deepStrictEqual([p.outcome, p.status, p.title], ["read", 200, "Retail & media"]);
    assert.ok(p.text.includes("Build your own retail media platform") && !/secret|<|p\{\}/.test(p.text));
    assert.deepStrictEqual(asked.map((a) => a.method), ["GET"]);
    assert.ok(!Object.keys(asked[0].headers).some((h) => /cookie|authorization/i.test(h)));
  });

  await test("every vendor site of the 23 December incident is on the list, and a lookalike is not", async () => {
    for (const h of ["www.criteo.com", "www.kevel.com", "www.vistarmedia.com", "engagis.com", "www.onqdigitalgroup.com.au", "broadsign.com", "fusionsignage.com.au"]) assert.ok(pages.sourceAddress(`https://${h}/x`).url, h);
    for (const h of ["kevel.com.example.org", "notkevel.com", "example.com", "metadata.google.internal"]) assert.ok(pages.sourceAddress(`https://${h}/`).unlisted, h);
  });

  await test("the queue specialists' sites, help and trust pages are read; a queue vendor not on the list is not readable, never missing", async () => {
    const urls = ["https://www.qminder.com/security/", "https://help.qminder.com/", "https://www.qmatic.com/security", "https://waitwhile.com/security/", "https://help.waitwhile.com/", "https://trust.waitwhile.com/", "https://www.booxi.com/solution/security-compliance", "https://www.verint.com/appointment-booking/"];
    const read = reader(Object.fromEntries(urls.map((u) => [u, { body: html("Security", words) }])));
    for (const u of urls) assert.deepStrictEqual([(await read(u)).outcome, asked.length && asked[asked.length - 1].url], ["read", u]);
    for (const u of ["https://skiplino.com/", "https://www.skiplino.com/security", "https://notqminder.com/", "https://qmatic.com.example.org/", "https://notverint.com/"]) {
      const p = await read(u);
      assert.strictEqual(p.outcome, "refused", u);
      assert.match(p.reason, /not on the list of sites/);
    }
    assert.strictEqual(asked.length, urls.length, "an unlisted site is never opened");
  });

  await test("only https on its usual port, with no login and no bare address", async () => {
    const read = reader({});
    for (const u of ["http://kevel.com/", "https://kevel.com:8443/", "https://a:b@kevel.com/", "file:///etc/passwd", "https://169.254.169.254/", "https://[::1]/", "", null, `https://kevel.com/${"x".repeat(600)}`]) assert.strictEqual((await read(u)).outcome, "refused", String(u));
    assert.deepStrictEqual(asked, [], "nothing was opened");
  });

  await test("a listed name that leads to a private address is not opened, even when only one of its addresses is private", async () => {
    for (const a of ["10.0.0.5", "127.0.0.1", "169.254.169.254", "192.168.1.1", "100.64.1.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:a00:1::", ["93.184.216.34", "10.0.0.5"]]) {
      const p = await reader({ [KEVEL]: { body: html("x", words) } }, { "www.kevel.com": a })(KEVEL);
      assert.strictEqual(p.outcome, "refused", String(a));
      assert.deepStrictEqual(asked, []);
    }
    assert.ok(pages.isPublicAddress("93.184.216.34") && pages.isPublicAddress("2606:2800:220:1::1"));
  });

  await test("a redirect is followed only to another listed https address, and never without end", async () => {
    const to = (l) => ({ status: 301, headers: { location: l } });
    const p = await reader({ "https://kevel.com/a": to("https://www.kevel.com/b"), "https://www.kevel.com/b": { body: html("B", words) } })("https://kevel.com/a");
    assert.deepStrictEqual([p.outcome, p.finalUrl], ["read", "https://www.kevel.com/b"]);
    for (const bad of ["https://evil.example/", "http://www.kevel.com/b", "https://127.0.0.1/"]) {
      const r = await reader({ "https://kevel.com/a": to(bad) })("https://kevel.com/a");
      assert.strictEqual(r.outcome, "refused", bad);
      assert.strictEqual(asked.length, 1, "the second address was never opened");
    }
    assert.strictEqual((await reader({ "https://kevel.com/a": to("/a") })("https://kevel.com/a")).outcome, "unread");
    assert.strictEqual(asked.length, pages.MAX_REDIRECTS + 1);
  });

  await test("an address that does not exist is missing: 404, 410, no such site, or a page that says so", async () => {
    assert.strictEqual((await reader({})(KEVEL)).outcome, "missing");
    assert.strictEqual((await reader({ [KEVEL]: { status: 410 } })(KEVEL)).outcome, "missing");
    assert.strictEqual((await reader({}, { "www.kevel.com": null })(KEVEL)).outcome, "missing");
    assert.strictEqual((await reader({ [KEVEL]: { body: html("Page not found | Kevel", words) } })(KEVEL)).outcome, "missing");
  });

  await test("a wall, an error, a file, an empty page, one that is too big or too slow is unread, never read", async () => {
    const cases = [{ status: 403, body: html("x", words) }, { status: 503 }, { body: html("Just a moment...", words) }, { body: html("App", "Loading") },
      { headers: { "content-type": "application/pdf" }, body: words }, { body: Buffer.alloc(pages.MAX_BYTES + 1, 97) },
      { headers: { "content-encoding": "gzip" }, body: zlib.gzipSync(Buffer.alloc(pages.MAX_BYTES * 2, 97)) }];
    for (const c of cases) { const p = await reader({ [KEVEL]: c })(KEVEL); assert.strictEqual(p.outcome, "unread", p.reason); assert.ok(p.reason); assert.strictEqual(p.text, ""); }
    const slow = await reader({ [KEVEL]: "hang" })(KEVEL, { timeoutMs: 20 });
    assert.deepStrictEqual([slow.outcome, /did not answer in time/.test(slow.reason)], ["unread", true]);
    const zipped = await reader({ [KEVEL]: { headers: { "content-encoding": "gzip" }, body: zlib.gzipSync(html("K", words)) } })(KEVEL);
    assert.strictEqual(zipped.outcome, "read");
  });

  await test("a page full of \"<\" with no \">\" is read in no time, and keeps its words", async () => {
    const started = Date.now();
    const p = pages.pageWords(`<title>T</title><p>one &lt; two</p> ${"< ".repeat(200000)}`);
    assert.ok(Date.now() - started < 2000, `it took ${Date.now() - started} ms`);
    assert.ok(p.title === "T" && p.text.startsWith("T\none < two\n< < <"), p.text.slice(0, 40));
  });

  await test("a session asks through the board: one request document, its answer, and nothing left behind", async () => {
    const calls = [];
    const answer = (body, ok = true) => ({ ok, status: ok ? 200 : 403, json: async () => body, text: async () => "denied" });
    let polls = 0;
    const call = async (url, o = {}) => {
      calls.push(`${o.method || "GET"} ${url.split("/documents/")[1].replace(/[0-9a-f]{24}/, "ID")}`);
      if (o.method === "POST") { assert.deepStrictEqual(JSON.parse(o.body), { fields: { url: { stringValue: KEVEL } } }); return answer({}); }
      if (o.method === "DELETE") return answer({});
      return answer({ fields: ++polls < 2 ? {} : { result: { mapValue: { fields: { url: { stringValue: KEVEL }, outcome: { stringValue: "read" }, status: { integerValue: "200" }, text: { stringValue: words } } } } } });
    };
    const p = await readThroughBoard(KEVEL, { token: "t", fetch: call, wait: async () => {} });
    assert.deepStrictEqual([p.outcome, p.status, p.text], ["read", 200, words]);
    assert.deepStrictEqual(calls, ["POST sourceReads?documentId=ID", "GET sourceReads/ID", "GET sourceReads/ID", "DELETE sourceReads/ID"]);
    const silent = await readThroughBoard(KEVEL, { token: "t", fetch: async (u, o = {}) => answer({ fields: {} }, o.method !== "GET"), wait: async () => {}, waitMs: 4000 });
    assert.strictEqual(silent.outcome, "unread", "no answer is not a read page");
    await assert.rejects(readThroughBoard(KEVEL, { token: "t", fetch: async () => answer({}, false), wait: async () => {} }), /refused the request \(403\)/);
  });

  console.log(failed ? `\n${failed} failed` : "\nsource-pages: all passed");
  process.exit(failed ? 1 : 0);
})();
