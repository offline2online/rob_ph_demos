// Promote › Leads and Prospects (TAM) enrichment (functions/lead-enrich.js): the
// route that queues a run, the trigger that runs it on create or on request,
// the agent's answer parsing, the public-address guard, and what a run writes
// back to the lead, its linked TAM record and the company's shared profile.
// No network, no Firebase, no Anthropic key: the agent is a stub.
"use strict";
const assert = require("assert");
const std = require("../functions/logo-standard");
const fx = require("./logo-fixtures");
const {
  createLeadEnrich, readPage, isPrivateAddress, parseAgentJson, cleanFindings, applyToLead, AGENT_SYSTEM,
  pageLogos, chooseLogos, coreName, icoPng, commonsLogos, claudeResearch, claudeResearchSplit, agentError, workspaceHeaders, clip, applyToProspect, claudeScreen, obviousSpam, SCREEN_SYSTEM, SCREEN_MODEL,
} = require("../functions/lead-enrich");

let n = 0;
async function test(name, fn) { await fn(); n++; console.log(`  ok  ${name}`); }

// Firestore-shaped fake: get / update (dotted paths too) / set with merge.
function setPath(obj, path, value) {
  const parts = path.split(".");
  let o = obj;
  for (const p of parts.slice(0, -1)) { if (!o[p] || typeof o[p] !== "object") o[p] = {}; o = o[p]; }
  o[parts[parts.length - 1]] = value;
}
function deepMerge(a, b) {
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && out[k] && typeof out[k] === "object" ? deepMerge(out[k], v) : v;
  return out;
}
function fakeDb(seed) {
  const state = JSON.parse(JSON.stringify(seed));
  const writes = [];
  return {
    state, writes,
    collection: (c) => ({
      get: async () => ({ docs: Object.keys(state[c] || {}).map((id) => ({ id, data: () => state[c][id] })) }),
      doc: (id) => ({
        get: async () => ({ exists: !!(state[c] && state[c][id]), id, data: () => state[c][id] }),
        update: async (patch) => {
          if (!state[c] || !state[c][id]) throw new Error("no document to update");
          writes.push({ c, id, patch });
          for (const [k, v] of Object.entries(patch)) { if (k.includes(".")) setPath(state[c][id], k, v); else state[c][id][k] = v; }
        },
        set: async (data, opts) => {
          state[c] = state[c] || {};
          writes.push({ c, id, set: data });
          state[c][id] = opts && opts.merge ? deepMerge(state[c][id], data) : data;
        },
      }),
    }),
  };
}

const HOME = `<html><head><title>Greene King</title><meta name="description" content="Pubs, restaurants and hotels">
<link rel="icon" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"></head>
<body><a href="https://www.linkedin.com/company/greene-king">in</a></body></html>`;
const AGENT = {
  name: "Greene King", website: "https://www.greeneking.co.uk", industry: "Pubs & Hospitality",
  countries: ["UK"], hqCity: "Bury St Edmunds", hqCountry: "United Kingdom", storeCount: 2600,
  employees: "38,000", revenue: "£2.4bn (FY2024)", techStack: ["Zonal", "Microsoft Azure", "Zonal"], vendors: ["Fourth"],
  linkedinCompany: "https://uk.linkedin.com/company/greene-king/", summary: "A UK pub retailer and brewer.",
  logoUrl: "https://cdn.example/gk-logo.svg",
  news: [
    { title: "Greene King opens new pubs", url: "https://news.example/a", date: "2026-10-01", source: "The Caterer" },
    { title: "Bad link", url: "javascript:alert(1)", date: "2026-09-01", source: "x" },
  ],
  financials: { summary: "Revenue rose 5% to £2.4bn.", period: "FY2024", sources: [{ title: "Annual report", url: "https://gk.example/ar.pdf", date: "2025-06-30" }] },
  facts: [{ label: "Owner", value: "CK Asset Holdings" }],
};
const resp = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: (k) => headers[k.toLowerCase()] || null }, text: async () => (typeof body === "string" ? body : JSON.stringify(body)), json: async () => body,
  arrayBuffer: async () => { const b = Buffer.from(typeof body === "string" ? body : JSON.stringify(body)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); } });
const res = () => { const r = { code: 0, body: null, status(c) { r.code = c; return r; }, set() { return r; }, json(b) { r.body = b; return r; } }; return r; };
const req = (body, token = "tok", method = "POST", path = "/leadEnrich/v1/enrich") => ({ method, path, body, get: (h) => (h.toLowerCase() === "x-firebase-id-token" ? token : "") });
const created = (c, id, state) => ({ params: c === "leads" ? { leadId: id } : { prospectId: id }, data: { before: { exists: false }, after: { exists: true, data: () => state[c][id] } } });
const changed = (c, id, before, state) => ({ params: c === "leads" ? { leadId: id } : { prospectId: id }, data: { before: { exists: true, data: () => before }, after: { exists: true, data: () => state[c][id] } } });

const LEAD = { company: { name: "Greene King", website: "", industry: "", countries: [], storeCount: null }, contacts: [], stage: "lead" };
const PROSPECT = { name: "Greene King", country: "United Kingdom", website: "", industry: "", markets: [], vendors: [], storeCount: null, leadId: "" };

const PASS = { real: true, physicalRetail: true, sites: "about 2,500 pubs", reason: "A UK pub operator." };
function make({ key = "sk-test", role = "editor", agent = AGENT, fetchImpl, seed, verdict = PASS, store = false } = {}) {
  const saved = [];
  const db = fakeDb(seed || { leads: { l1: { ...LEAD, prospectId: "p1" } }, prospects: { p1: { ...PROSPECT, leadId: "l1" } }, prospectCompanies: {} });
  const calls = [], asked = [], screened = [];
  const api = createLeadEnrich({
    db, verifyIdToken: async (t) => { if (t !== "tok") throw new Error("bad"); return { email: "sam@ph.com" }; },
    resolveConsoleUser: async (e) => (e === "sam@ph.com" ? { email: e, role } : null),
    anthropicKey: () => key,
    research: async (a) => { asked.push(a); return typeof agent === "function" ? agent(a) : agent; },
    inspect: async (b) => std.inspectPure(b),
    ...(store ? { toPng: async (bytes, ext) => { if (String(bytes).includes("BROKEN")) throw new Error("not an image"); return Buffer.concat([Buffer.from(`PNG(${ext}):`), bytes.slice(0, 40)]); }, bucket: () => ({ file: (path) => ({ save: async (bytes, opts) => { if (store === "broken") throw new Error("storage down"); saved.push({ path, size: bytes.length, type: opts.contentType, token: opts.metadata.metadata.firebaseStorageDownloadTokens }); } }) }) } : {}),
    screen: async (a) => { screened.push(a); if (verdict instanceof Error) throw verdict; return typeof verdict === "function" ? verdict(a) : verdict; },
    lookup: async (h) => (h === "internal.test" ? [{ address: "10.0.0.5" }] : [{ address: "93.184.216.34" }]),
    fetch: fetchImpl || (async (url) => { calls.push(url); return resp(200, HOME); }),
    logger: { warn() {}, error() {} },
    now: () => new Date("2026-11-10T10:00:00Z"),
  });
  return { api, db, calls, asked, screened, saved };
}

(async () => {
  await test("private, loopback, link-local and metadata addresses are never fetched", () => {
    for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "192.168.0.1", "172.20.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) assert.ok(isPrivateAddress(ip), ip);
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) assert.ok(!isPrivateAddress(ip), ip);
  });
  await test("readPage takes the title, description, LinkedIn page and the apple-touch-icon over the plain icon", () => {
    assert.deepEqual(readPage(HOME, "https://www.greeneking.co.uk/"), { title: "Greene King", description: "Pubs, restaurants and hotels", linkedinCompany: "https://www.linkedin.com/company/greene-king", iconUrl: "https://www.greeneking.co.uk/apple-touch-icon.png", icons: ["https://www.greeneking.co.uk/apple-touch-icon.png", "https://www.greeneking.co.uk/favicon-32.png"], logos: { declared: { light: "", dark: "" }, images: [] } });
  });
  await test("the agent is told to research without paid providers and to answer with news and financials", () => {
    assert.match(AGENT_SYSTEM, /web search/); assert.match(AGENT_SYSTEM, /news/); assert.match(AGENT_SYSTEM, /financials/); assert.match(AGENT_SYSTEM, /logo/);
  });
  await test("parseAgentJson reads the last ```json block, else the last {...}, else null", () => {
    assert.deepEqual(parseAgentJson('Notes {"a":0}\n```json\n{"a":1}\n```\nthen\n```json\n{"a":2}\n```'), { a: 2 });
    assert.deepEqual(parseAgentJson('Found it: {"name":"X"}'), { name: "X" });
    assert.equal(parseAgentJson("no json here"), null);
  });
  await test("cleanFindings keeps only http(s) links, caps lists and normalises the LinkedIn page and countries", () => {
    const f = cleanFindings(AGENT);
    assert.equal(f.news.length, 1, "the javascript: link is dropped");
    assert.equal(f.linkedinCompany, "https://www.linkedin.com/company/greene-king/");
    assert.deepEqual(f.countries, ["United Kingdom"]);
    assert.deepEqual(f.techStack, ["Zonal", "Microsoft Azure"]);
    assert.equal(f.storeCount, 2600);
    assert.equal(cleanFindings({ logoUrl: "file:///etc/passwd", storeCount: "about 1,200 stores" }).logoUrl, "");
    assert.equal(cleanFindings({ storeCount: "about 1,200 stores" }).storeCount, 1200);
  });
  await test("the route checks sign-in, role and the record, and only queues a run (202)", async () => {
    const { api, db, asked } = make();
    let r = res(); await api.handle(req({ leadId: "l1" }, ""), r); assert.equal(r.code, 401);
    r = res(); await api.handle(req({ leadId: "l1" }, "wrong"), r); assert.equal(r.code, 401);
    r = res(); await api.handle(req({ leadId: "nope" }), r); assert.equal(r.code, 404);
    r = res(); await api.handle(req({}), r); assert.equal(r.code, 400);
    r = res(); await api.handle(req({ leadId: "l1" }, "tok", "GET"), r); assert.equal(r.code, 405);
    const v = make({ role: "viewer" });
    r = res(); await v.api.handle(req({ leadId: "l1" }), r); assert.equal(r.code, 403);
    r = res(); await api.handle(req({ leadId: "l1" }), r);
    assert.equal(r.code, 202, JSON.stringify(r.body));
    assert.equal(db.state.leads.l1.enrichment.request.status, "queued");
    assert.equal(db.state.leads.l1.enrichment.request.by, "sam@ph.com");
    assert.equal(asked.length, 0, "the route does not research; the trigger does");
    r = res(); await api.handle(req({ prospectId: "p1" }), r);
    assert.equal(r.code, 202); assert.equal(db.state.prospects.p1.enrichment.request.status, "queued");
    r = res(); await api.handle(req({ leadId: "l1" }), r);
    assert.equal(r.body.already, true, "a second click while a run is queued does not queue another");
  });
  await test("a new lead with no website and no email is researched by name and filled in, with its TAM record", async () => {
    const { api, db, asked, calls } = make();
    const out = await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.ok(out && out.ok, JSON.stringify(out));
    assert.equal(asked.length, 1); assert.equal(asked[0].company, "Greene King"); assert.equal(asked[0].website, "");
    assert.ok(calls.includes("https://www.greeneking.co.uk"), "the website the agent found is read for its icon");
    const l = db.state.leads.l1;
    assert.equal(l.company.industry, "Pubs & Hospitality");
    assert.equal(l.company.storeCount, 2600);
    assert.deepEqual(l.company.countries, ["United Kingdom"]);
    assert.equal(l.company.website, "https://www.greeneking.co.uk");
    assert.equal(l.enrichment.logoUrl, "" /* no storage in this harness: an unchecked hotlink is never kept */);
    assert.equal(l.enrichment.hq, "Bury St Edmunds, United Kingdom");
    assert.equal(l.enrichment.summary, "A UK pub retailer and brewer.");
    assert.equal(l.enrichment.news[0].url, "https://news.example/a");
    assert.equal(l.enrichment.news[0].date, "2026-10-01");
    assert.equal(l.enrichment.financials.period, "FY2024");
    assert.equal(l.enrichment.financials.sources[0].url, "https://gk.example/ar.pdf");
    assert.deepEqual(l.enrichment.techStack, ["Zonal", "Microsoft Azure"]);
    assert.equal(l.enrichment.request.status, "done");
    assert.deepEqual(l.enrichment.sources.map((s) => s.status), ["ok", "ok"]);
    const p = db.state.prospects.p1;
    assert.equal(p.industry, "Pubs & Hospitality");
    assert.equal(p.hqCountry, "United Kingdom");
    assert.equal(p.storeCount, 2600);
    assert.equal(p.linkedinUrl, "https://www.linkedin.com/company/greene-king/");
    assert.deepEqual(p.vendors, ["Fourth", "Zonal", "Microsoft Azure"]);
    assert.equal(p.enrichment.logoUrl, "" /* no storage in this harness: an unchecked hotlink is never kept */);
    assert.equal(p.enrichment.request, undefined, "the linked record gets the findings, not a run of its own");
    const prof = db.state.prospectCompanies.greeneking.profile;
    assert.equal(prof.logoUrl || "", "" /* no storage in this harness: an unchecked hotlink is never kept */);
    assert.equal(prof.summary, "A UK pub retailer and brewer.");
    assert.equal(prof.lastResearchedAt, "2026-11-10");
    assert.match(prof.latestNews, /Greene King opens new pubs/);
  });
  await test("a network operator inquiry (a person, not a company) is never researched, by the trigger or the button", async () => {
    const { api, db, asked } = make();
    db.state.leads.l1.leadType = "operator";
    assert.equal(await api.onEnrichWrite("leads", created("leads", "l1", db.state)), null);
    assert.equal(asked.length, 0);
    const r = res(); await api.handle(req({ leadId: "l1" }), r);
    assert.equal(r.code, 400); assert.match(r.body.error, /network operator inquir/);
  });
  await test("the trigger runs on create and on a newly queued request only, so its own writes never loop", async () => {
    const { api, db, asked } = make();
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    const before = JSON.parse(JSON.stringify(db.state.leads.l1));
    assert.equal(await api.onEnrichWrite("leads", changed("leads", "l1", before, db.state)), null, "a plain update does nothing");
    assert.equal(asked.length, 1);
    const r = res(); await api.handle(req({ leadId: "l1" }), r);
    assert.equal(r.code, 202);
    await api.onEnrichWrite("leads", changed("leads", "l1", before, db.state));
    assert.equal(asked.length, 2, "a queued request runs");
    assert.equal(db.state.leads.l1.enrichment.request.status, "done");
    const after = JSON.parse(JSON.stringify(db.state.leads.l1));
    assert.equal(await api.onEnrichWrite("leads", changed("leads", "l1", after, db.state)), null);
    assert.equal(asked.length, 2);
  });
  await test("a refresh updates what enrichment wrote, never blanks a known field, and never overwrites a typed one", async () => {
    let round = 0;
    const { api, db } = make({ agent: () => (++round === 1 ? AGENT : { storeCount: 2700, industry: "", summary: "", news: [], financials: null, logoUrl: "" }) });
    db.state.leads.l1.company.industry = "Pubs"; // typed by a person
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.equal(db.state.leads.l1.company.industry, "Pubs", "a typed industry stays");
    assert.equal(db.state.leads.l1.company.storeCount, 2600);
    await api.handle(req({ leadId: "l1" }), res());
    const before = JSON.parse(JSON.stringify(db.state.leads.l1));
    before.enrichment.request = null;
    await api.onEnrichWrite("leads", changed("leads", "l1", before, db.state));
    const l = db.state.leads.l1;
    assert.equal(l.company.storeCount, 2700, "enrichment's own figure is updated");
    assert.equal(l.company.industry, "Pubs");
    assert.equal(l.enrichment.summary, "A UK pub retailer and brewer.", "an empty answer keeps the summary");
    assert.equal(l.enrichment.news.length, 1, "and the news");
    assert.ok(l.enrichment.financials, "and the financials");
    assert.equal(l.enrichment.logoUrl, "" /* no storage in this harness: an unchecked hotlink is never kept */);
    assert.equal(l.company.website, "https://www.greeneking.co.uk");
    // A store count a person typed over enrichment's stays on the next run.
    l.company.storeCount = 3000;
    await api.handle(req({ leadId: "l1" }), res());
    await api.onEnrichWrite("leads", changed("leads", "l1", { ...l, enrichment: { ...l.enrichment, request: null } }, db.state));
    assert.equal(db.state.leads.l1.company.storeCount, 3000);
  });
  await test("an unenriched TAM record can be run on its own, and fills its linked lead", async () => {
    const { api, db } = make();
    const r = res(); await api.handle(req({ prospectId: "p1" }), r);
    assert.equal(r.code, 202);
    await api.onEnrichWrite("prospects", changed("prospects", "p1", PROSPECT, db.state));
    assert.equal(db.state.prospects.p1.enrichment.request.status, "done");
    assert.equal(db.state.prospects.p1.enrichment.news.length, 1);
    assert.equal(db.state.leads.l1.company.industry, "Pubs & Hospitality");
    assert.equal(db.state.leads.l1.enrichment.request, undefined);
  });
  await test("a person's profile summary and logo are never replaced", async () => {
    const { api, db } = make({ seed: { leads: {}, prospects: { p1: { ...PROSPECT } }, prospectCompanies: { greeneking: { name: "Greene King", profile: { summary: "Our notes", logoUrl: "https://mine.example/logo.png", techStack: ["SAP"] } } } } });
    await api.onEnrichWrite("prospects", created("prospects", "p1", db.state));
    const prof = db.state.prospectCompanies.greeneking.profile;
    assert.equal(prof.summary, "Our notes"); assert.equal(prof.logoUrl, "https://mine.example/logo.png");
    assert.deepEqual(prof.techStack, ["SAP", "Zonal", "Microsoft Azure"]);
  });
  await test("without the agent's key the website is still read and the gap is reported", async () => {
    const { api, db, asked } = make({ key: "unset" });
    db.state.leads.l1.company.website = "https://www.greeneking.co.uk";
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.equal(asked.length, 0);
    const l = db.state.leads.l1;
    assert.deepEqual(l.enrichment.sources.map((s) => s.status), ["not-configured", "ok"]);
    assert.equal(l.enrichment.summary, "Pubs, restaurants and hotels");
    assert.equal(l.enrichment.logoUrl, "" /* no storage in this harness: an unchecked hotlink is never kept */);
  });
  await test("a website on a private address, or redirecting to one, is not fetched", async () => {
    const a = make({ key: "unset" }); a.db.state.leads.l1.company.website = "https://internal.test";
    await a.api.onEnrichWrite("leads", created("leads", "l1", a.db.state));
    assert.equal(a.calls.filter((u) => u.includes("internal.test")).length, 0, "the private address itself is never requested");
    assert.equal(a.db.state.leads.l1.enrichment.sources[1].status, "error");
    assert.equal(a.db.state.leads.l1.enrichment.request.status, "error");
    const b = make({ key: "unset", fetchImpl: async () => resp(302, "", { location: "http://internal.test/admin" }) });
    b.db.state.leads.l1.company.website = "https://acme.example";
    await b.api.onEnrichWrite("leads", created("leads", "l1", b.db.state));
    assert.equal(b.db.state.leads.l1.enrichment.sources[1].status, "error");
  });
  await test("test leads are not enriched", async () => {
    const { api, db, asked } = make();
    db.state.leads.l1.test = true;
    assert.equal(await api.onEnrichWrite("leads", created("leads", "l1", db.state)), null);
    const r = res(); await api.handle(req({ leadId: "l1" }), r);
    assert.equal(r.code, 400); assert.equal(asked.length, 0);
  });
  await test("applyToLead adds countries without removing any", () => {
    const out = applyToLead({ company: { name: "X", countries: ["France"] } }, cleanFindings({ countries: ["UK"], hqCountry: "UK" }), "", [], { at: new Date(), by: "a" });
    assert.deepEqual(out.company.countries, ["France", "United Kingdom"]);
  });
  await test("the agent call uses web search and web fetch, resumes a paused turn and reads the JSON answer", async () => {
    const sent = [];
    class FakeAnthropic {
      constructor(opts) { this.opts = opts; this.beta = { messages: { create: async (params) => {
        sent.push(JSON.parse(JSON.stringify(params)));
        if (sent.length === 1) return { stop_reason: "pause_turn", content: [{ type: "server_tool_use", id: "s1", name: "web_search", input: { query: "Greene King" } }] };
        return { stop_reason: "end_turn", content: [{ type: "text", text: "Here it is.\n```json\n" + JSON.stringify(AGENT) + "\n```" }] };
      } } }; }
    }
    const db = fakeDb({ leads: { l1: { ...LEAD } }, prospects: {}, prospectCompanies: {} });
    const api = createLeadEnrich({
      db, verifyIdToken: async () => ({ email: "x" }), resolveConsoleUser: async () => null,
      anthropicKey: () => "sk-test", Anthropic: FakeAnthropic, screen: async () => PASS,
      lookup: async () => [{ address: "93.184.216.34" }], fetch: async () => resp(200, HOME),
      logger: { warn() {}, error() {} }, now: () => new Date("2026-11-10T10:00:00Z"),
    });
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.equal(sent.length, 3, "two halves, and the paused turn is sent back once");
    assert.equal(sent[0].model, "claude-opus-5-5");
    assert.deepEqual(sent[0].tools.map((t) => t.type), ["web_search_20260209", "web_fetch_20260209"]);
    assert.match(sent[0].messages[0].content, /Company: Greene King/);
    const resumed = sent.filter((x) => x.messages.length === 2);
    assert.equal(resumed.length, 1); assert.equal(resumed[0].messages[1].role, "assistant");
    assert.equal(db.state.leads.l1.company.industry, "Pubs & Hospitality");
    assert.equal(db.state.leads.l1.enrichment.financials.summary, "Revenue rose 5% to £2.4bn.");
  });
  // ── 11 Nov 2026: every live run failed; these are the reasons it could ──
  const fake = (answers, sent = [], seen = {}) => class {
    constructor(opts) { seen.opts = opts; this.beta = { messages: {
      stream: (params) => ({ finalMessage: async () => { sent.push(JSON.parse(JSON.stringify(params))); const a = answers[Math.min(sent.length, answers.length) - 1]; if (a instanceof Error) throw a; return a; } }),
    } }; }
  };
  const text = (...parts) => ({ stop_reason: "end_turn", content: parts.map((t) => ({ type: "text", text: t })) });
  await test("a key made for the whole organisation sends the workspace on every request, and never a malformed one", async () => {
    assert.deepEqual(workspaceHeaders("wrkspc_01AbC"), { "anthropic-workspace-id": "wrkspc_01AbC" });
    for (const v of ["", "unset", null, undefined, "two words", "a\nb"]) assert.equal(workspaceHeaders(v), undefined);
    const seen = {};
    await claudeResearch({ apiKey: "k", workspaceId: "wrkspc_01AbC", Anthropic: fake([text("```json\n" + JSON.stringify(AGENT) + "\n```")], [], seen), company: "Greene King" });
    assert.deepEqual(seen.opts.defaultHeaders, { "anthropic-workspace-id": "wrkspc_01AbC" });
    const none = {};
    await claudeResearch({ apiKey: "k", workspaceId: "unset", Anthropic: fake([text(JSON.stringify(AGENT))], [], none), company: "Greene King" });
    assert.equal("defaultHeaders" in none.opts, false);
  });
  await test("the research request is streamed, with room to answer and a limit longer than a research turn", async () => {
    const sent = [], seen = {};
    await claudeResearch({ apiKey: "k", Anthropic: fake([text(JSON.stringify(AGENT))], sent, seen), company: "Greene King" });
    assert.ok(seen.opts.timeout >= 240000, "an unstreamed 150 s limit cut research turns off");
    assert.ok(sent[0].max_tokens >= 32000);
    assert.deepEqual(sent[0].tools.map((t) => t.name), ["web_search", "web_fetch"]);
  });
  await test("an answer that citations split across text blocks is read as one", async () => {
    const json = "```json\n" + JSON.stringify(AGENT) + "\n```";
    const cut = json.indexOf("pub retailer") + 4; // inside the summary string
    const out = await claudeResearch({ apiKey: "k", Anthropic: fake([text("Done.", json.slice(0, cut), json.slice(cut))]), company: "Greene King" });
    assert.equal(out.summary, AGENT.summary);
    assert.equal(parseAgentJson([json.slice(0, cut), json.slice(cut)].join("\n")), null, "joined with newlines (as before) it cannot be read");
  });
  await test("research notes with no readable JSON are turned into the JSON by one short call with no tools", async () => {
    const sent = [];
    const out = await claudeResearch({ apiKey: "k", Anthropic: fake([text("Greene King is a pub retailer with about 2,600 pubs. {broken"), text("```json\n" + JSON.stringify(AGENT) + "\n```")], sent), company: "Greene King" });
    assert.equal(out.storeCount, 2600);
    assert.equal(sent.length, 2); assert.equal(sent[1].tools, undefined);
    assert.match(sent[1].messages[0].content, /2,600 pubs/);
  });
  // ── 15 Nov 2026: a bank's research ran past the function's 540 s limit twice;
  // the platform killed it and the record said "running" with nothing saved ──
  await test("a research run still going at its deadline is cut off and what it gathered is written up", async () => {
    const sent = [];
    const snapshot = { role: "assistant", content: [
      { type: "text", text: "NAB runs about 700 branches across Australia." },
      { type: "server_tool_use", id: "s1", name: "web_search", input: { query: "NAB branches" } },
      { type: "web_search_tool_result", tool_use_id: "s1", content: [{ type: "web_search_result", title: "NAB annual report", url: "https://nab.example/annual", page_age: "2026" }] },
      { type: "web_fetch_tool_result", tool_use_id: "f1", content: { type: "web_fetch_result", url: "https://nab.example/branches", content: { type: "document", title: "Branch network", source: { type: "text", media_type: "text/plain", data: "We run 698 branches." } } } },
    ] };
    class Slow {
      constructor() { this.beta = { messages: { stream: (params) => {
        sent.push(JSON.parse(JSON.stringify(params)));
        if (sent.length > 1) return { finalMessage: async () => text("```json\n" + JSON.stringify({ ...AGENT, storeCount: 698 }) + "\n```") };
        let listener = null, reject = null;
        return {
          on: (ev, fn) => { if (ev === "streamEvent") { listener = fn; setTimeout(() => listener({ type: "content_block_stop" }, snapshot), 5); } },
          abort: () => reject(new Error("Request was aborted.")),
          finalMessage: () => new Promise((_, rej) => { reject = rej; }),
        };
      } } }; }
    }
    const t0 = Date.now();
    const out = await claudeResearch({ apiKey: "k", Anthropic: Slow, company: "NAB", deadline: Date.now() + 60 });
    assert.ok(Date.now() - t0 < 2000, "the run stops at its deadline");
    assert.equal(out.storeCount, 698);
    assert.equal(out.cutShort, true);
    assert.equal(sent.length, 2); assert.equal(sent[1].tools, undefined);
    const notes = sent[1].messages[0].content;
    assert.match(notes, /about 700 branches/); assert.match(notes, /nab\.example\/annual/); assert.match(notes, /We run 698 branches/);
  });
  await test("the run gives the research a deadline inside the function's limit, and a cut-short run says so on the record", async () => {
    let got = null;
    const research = async (args) => { got = args; const r = { ...AGENT }; Object.defineProperty(r, "cutShort", { value: true, enumerable: false }); return r; };
    const db = fakeDb({ leads: { l1: { ...LEAD } }, prospects: {}, prospectCompanies: {} });
    const api = createLeadEnrich({
      db, verifyIdToken: async () => ({ email: "x" }), resolveConsoleUser: async () => null,
      anthropicKey: () => "sk-test", research, screen: async () => PASS,
      lookup: async () => [{ address: "93.184.216.34" }], fetch: async () => resp(200, HOME),
      logger: { warn() {}, error() {} }, now: () => new Date("2026-11-10T10:00:00Z"),
    });
    const t0 = Date.now();
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.ok(got.deadline > t0 && got.deadline - t0 <= 400000, "well inside 540 s");
    const e = db.state.leads.l1.enrichment;
    assert.equal(e.request.status, "done");
    assert.match(e.request.message, /did not finish in time/);
  });
  await test("the research runs as two halves at once, the estate and the market, and puts them together", async () => {
    const sent = [];
    const estate = { name: "NAB", storeCount: 601, storeCountBreakdown: "601 branches.", people: [{ name: "Jane Smith", title: "CDO" }], summary: "", news: [], techStack: ["Salesforce"] };
    const market = { name: "", storeCount: 450, summary: "A bank.", retailMedia: "None yet.", people: [{ name: "J. Smith", title: "Chief Data Officer" }, { name: "Ann Lee", title: "CMO" }], news: [{ title: "Results", url: "https://x/1" }], techStack: ["Salesforce", "AWS"] };
    class Two { constructor() { this.beta = { messages: { stream: (params) => { sent.push(params); const est = /and the people\. Leave/.test(params.messages[0].content); return { finalMessage: async () => text("```json\n" + JSON.stringify(est ? estate : market) + "\n```") }; } } }; } }
    const out = await claudeResearchSplit({ apiKey: "k", Anthropic: Two, company: "NAB" });
    assert.equal(sent.length, 2, "both halves are asked at once");
    assert.deepEqual(sent.map((p) => p.tools[0].max_uses).sort(), [10, 14]);
    assert.equal(out.storeCount, 601, "the estate half owns the site count");
    assert.equal(out.summary, "A bank."); assert.equal(out.retailMedia, "None yet.");
    assert.deepEqual(out.people.map((p) => p.name), ["Jane Smith", "Ann Lee"]);
    assert.deepEqual(out.techStack, ["Salesforce", "AWS"]);
    assert.equal(out.cutShort, undefined);
    class Half { constructor() { this.beta = { messages: { stream: (params) => ({ finalMessage: async () => { if (/and the people\. Leave/.test(params.messages[0].content)) throw new Error("overloaded"); return text(JSON.stringify(market)); } }) } }; } }
    const one = await claudeResearchSplit({ apiKey: "k", Anthropic: Half, company: "NAB" });
    assert.equal(one.summary, "A bank."); assert.equal(one.cutShort, true, "a missing half is said on the record");
    class None { constructor() { this.beta = { messages: { stream: () => ({ finalMessage: async () => { throw new Error("overloaded"); } }) } }; } }
    await assert.rejects(claudeResearchSplit({ apiKey: "k", Anthropic: None, company: "NAB" }), /overloaded/);
  });
  await test("a refusal, an empty answer and an unreadable answer each fail with the reason", async () => {
    await assert.rejects(claudeResearch({ apiKey: "k", Anthropic: fake([{ stop_reason: "refusal", content: [] }]), company: "X" }), /declined/);
    await assert.rejects(claudeResearch({ apiKey: "k", Anthropic: fake([{ stop_reason: "max_tokens", content: [] }]), company: "X" }), /no answer \(max_tokens\)/);
    await assert.rejects(claudeResearch({ apiKey: "k", Anthropic: fake([text("notes only"), text("still not json")]), company: "X" }), /could not be read/);
  });
  await test("a failed agent run is reported as failed on the record even when the home page was read, and says what to do", async () => {
    const err = Object.assign(new Error('400 {"type":"error","error":{"type":"invalid_request_error","message":"This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header"}}'), { status: 400 });
    assert.match(agentError(err), /ANTHROPIC_WORKSPACE_ID repository secret/);
    assert.match(agentError(Object.assign(new Error("x"), { status: 401 })), /was refused/);
    assert.match(agentError(Object.assign(new Error("x"), { status: 429 })), /rate limited or out of credit/);
    assert.match(agentError(new Error("Request timed out.")), /took too long/);
    const { api, db } = make({ agent: () => { throw err; } });
    db.state.leads.l1.company.website = "https://www.greeneking.co.uk";
    const out = await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    const e = db.state.leads.l1.enrichment;
    assert.equal(out.ok, false);
    assert.equal(e.request.status, "error");
    assert.match(e.request.message, /^The research agent failed: the ANTHROPIC_API_KEY isn't tied to a workspace/);
    assert.equal(e.logoUrl, "" /* no storage in this harness: an unchecked hotlink is never kept */);
    const empty = make({ agent: {} });
    await empty.api.onEnrichWrite("leads", created("leads", "l1", empty.db.state));
    assert.equal(empty.db.state.leads.l1.enrichment.request.status, "error");
  });
  await test("a home page description with an apostrophe is read whole", () => {
    const p = readPage(`<meta name="description" content="Greene King is the country's leading pub company"><meta property='og:description' content='x'>`, "https://gk.example/");
    assert.equal(p.description, "Greene King is the country's leading pub company");
  });
  await test("the research covers retail media and personalisation, and is kept on the lead, the TAM record and the profile", async () => {
    for (const k of ["retailMedia", "personalisation", "inStoreDigital", "loyalty", "primaryCloud", "people", "fit", "estate", "strategy", "talkingPoints"]) assert.ok(AGENT_SYSTEM.includes(`"${k}"`), k);
    assert.match(AGENT_SYSTEM, /retail media network/);
    const more = { ...AGENT, retailMedia: "Runs Greene King Media with in-pub screens.", personalisation: "App offers by visit history.", inStoreDigital: "Screens in 1,600 pubs.", loyalty: "App with 2m users.", primaryCloud: "Microsoft Azure", fit: "A large estate with screens already in place.",
      people: [{ name: "Ann Lee", title: "Chief Marketing Officer", linkedin: "https://www.linkedin.com/in/ann-lee" }, { name: "Bo Ray", title: "CIO", linkedin: "https://evil.example/in/bo" }, { name: "No Title", title: "" }] };
    const f = cleanFindings(more);
    assert.deepEqual(f.people, [{ name: "Ann Lee", title: "Chief Marketing Officer", linkedin: "https://www.linkedin.com/in/ann-lee", note: "" }, { name: "Bo Ray", title: "CIO", linkedin: "", note: "" }]);
    const extra = cleanFindings({ estate: "1,500 managed, 1,000 leased.", strategy: "Selling 150 pubs.", talkingPoints: ["New CCO starts 16 Nov.", "New CCO starts 16 Nov.", ""], people: [{ name: "Cy Dee", title: "CCO", note: "Starts 16 Nov 2026; ex-PepsiCo" }] });
    assert.deepEqual(extra.talkingPoints, ["New CCO starts 16 Nov."]); assert.equal(extra.people[0].note, "Starts 16 Nov 2026; ex-PepsiCo"); assert.equal(extra.estate, "1,500 managed, 1,000 leased.");
    const { api, db } = make({ agent: more });
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    for (const rec of [db.state.leads.l1, db.state.prospects.p1]) {
      assert.equal(rec.enrichment.retailMedia, more.retailMedia); assert.equal(rec.enrichment.fit, more.fit);
      assert.equal(rec.enrichment.primaryCloud, "Microsoft Azure"); assert.equal(rec.enrichment.people.length, 2);
    }
    assert.equal(Object.values(db.state.prospectCompanies)[0].profile.primaryCloud, "Microsoft Azure");
    // A later run that finds less keeps what was known.
    const again = make({ agent: AGENT, seed: db.state });
    await again.api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    assert.equal(again.db.state.leads.l1.enrichment.retailMedia, more.retailMedia);
    assert.equal(again.db.state.leads.l1.enrichment.people.length, 2);
    // A refresh that finds other people and news adds them and keeps the earlier ones, newest news first.
    const third = make({ agent: { ...AGENT, people: [{ name: "Cy Dee", title: "CCO" }, { name: "ann lee", title: "CMO and CCO" }], news: [{ title: "Later", url: "https://news.example/b", date: "2026-11-01", source: "MA" }, { title: "Same story", url: "https://news.example/a/", date: "2026-10-01", source: "x" }] }, seed: again.db.state });
    await third.api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    const e3 = third.db.state.leads.l1.enrichment;
    assert.deepEqual(e3.people.map((x) => x.name), ["Cy Dee", "ann lee", "Bo Ray"]);
    assert.deepEqual(e3.news.map((x) => x.url), ["https://news.example/b", "https://news.example/a/"]);
  });
  await test("a website lead that creates its TAM record is researched once, not twice", async () => {
    const at = new Date("2026-11-10T09:59:30Z");
    const { api, db, asked } = make({ seed: { leads: { l1: { ...LEAD, prospectId: "p1", createdAt: at } }, prospects: { p1: { ...PROSPECT, leadId: "l1" } }, prospectCompanies: {} } });
    assert.equal(await api.onEnrichWrite("prospects", created("prospects", "p1", db.state)), null, "the new lead's own run fills both");
    assert.equal(asked.length, 0);
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.equal(asked.length, 1);
    assert.equal(db.state.prospects.p1.enrichment.summary, AGENT.summary);
    // A new TAM record linked to a lead that already existed is researched itself.
    const old = make({ seed: { leads: { l1: { ...LEAD, prospectId: "p1", createdAt: new Date("2026-11-01T00:00:00Z") } }, prospects: { p1: { ...PROSPECT, leadId: "l1" } }, prospectCompanies: {} } });
    await old.api.onEnrichWrite("prospects", created("prospects", "p1", old.db.state));
    assert.equal(old.asked.length, 1);
  });
  // ── From the first real run (Greene King, 11 Nov 2026) ──
  await test("long findings are never cut mid-word, and the sector is the agent's own choice from the nine", () => {
    assert.equal(clip("One two three. Four five six seven eight nine ten eleven twelve.", 40), "One two three. Four five six seven…");
    assert.equal(clip("Alpha beta gamma delta. Epsilon zeta eta theta iota kappa lambda mu.", 40), "Alpha beta gamma delta.");
    assert.equal(clip("short", 40), "short");
    const f = cleanFindings({ industry: "Hospitality – pub, restaurant and hotel operator and brewer", sector: "Pubs & Hospitality", countries: ["United Kingdom (England, Wales, Scotland)"], estate: "x ".repeat(700) });
    assert.equal(f.sector, "Pubs & Hospitality"); assert.deepEqual(f.countries, ["United Kingdom"]);
    assert.ok(f.estate.length <= 1000 && f.estate.endsWith("…"));
    assert.equal(cleanFindings({ sector: "Pubs" }).sector, "", "only an exact label counts");
    // Read from the free-text industry alone, this company was filed under Quick Service Restaurants.
    const p = applyToProspect({ name: "Greene King", country: "United Kingdom" }, f, "", [], { at: new Date(), by: "a" });
    assert.equal(p.fields.industry, "Pubs & Hospitality");
    const l = applyToLead({ company: { name: "Greene King" } }, f, "", [], { at: new Date(), by: "a" });
    assert.equal(l.company.industry, "Pubs & Hospitality");
    assert.match(AGENT_SYSTEM, /closest competitors/); assert.match(AGENT_SYSTEM, /careers site/); assert.match(AGENT_SYSTEM, /sold or closed/);
  });
  // ── The check before any research is paid for (12 Nov 2026) ──
  await test("obvious spam is stopped by free checks, with no model call at all", async () => {
    assert.equal(obviousSpam({ name: "Greene King", website: "https://www.greeneking.co.uk", emails: ["a@greeneking.co.uk"] }), "");
    for (const name of ["", "12345", "test", "asdf", "N/A", "http://best-seo.example", "Cheap SEO backlinks", "Crypto casino"]) assert.ok(obviousSpam({ name }), name);
    assert.ok(obviousSpam({ name: "Acme Stores", emails: ["x@mailinator.com"] }));
    assert.equal(obviousSpam({ name: "Seoul Mart" }), "", "a real name that merely contains 'seo' is not spam");
    const { api, db, asked, screened } = make({ seed: { leads: { l1: { ...LEAD, company: { name: "Cheap SEO backlinks" } } }, prospects: {}, prospectCompanies: {} } });
    const out = await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.equal(out.skipped, true); assert.equal(asked.length, 0); assert.equal(screened.length, 0);
    const e = db.state.leads.l1.enrichment;
    assert.equal(e.request.status, "skipped"); assert.match(e.request.message, /^Not researched: .*Nothing was spent\.$/);
    assert.equal(e.screen.ok, false); assert.equal(e.screen.by, "rules"); assert.equal(e.at, undefined, "no enriched date is written");
  });
  await test("a company that isn't real, or has no physical sites, is not researched; one that passes is, and is not screened twice", async () => {
    {
      const { api, db, asked, screened } = make({ verdict: { real: false, physicalRetail: false, reason: "No such company could be found." } });
      const out = await api.onEnrichWrite("leads", created("leads", "l1", db.state));
      assert.equal(out.skipped, true); assert.equal(screened.length, 1); assert.equal(asked.length, 0, "no research request is made");
      assert.equal(db.state.leads.l1.enrichment.request.status, "skipped");
      assert.match(db.state.leads.l1.enrichment.request.message, /^Not researched: No such company could be found\. Press Research anyway/);
      assert.equal(db.state.leads.l1.enrichment.at, undefined); assert.equal(db.state.prospects.p1.enrichment, undefined, "the linked record is untouched");
    }
    {
      // A real company with no physical sites: no research, but the free basics are filled in on the lead and its TAM record.
      const { api, db, asked, calls } = make({ verdict: { real: true, physicalRetail: false, reason: "An online-only software firm.", summary: "Acme makes till software.", sector: "Retail Media" } });
      db.state.leads.l1.company.website = "https://www.greeneking.co.uk";
      const out = await api.onEnrichWrite("leads", created("leads", "l1", db.state));
      assert.equal(out.skipped, true); assert.equal(asked.length, 0, "no research request is made");
      const e = db.state.leads.l1.enrichment;
      assert.equal(e.request.status, "skipped"); assert.equal(e.level, "light");
      assert.match(e.request.message, /^Full research was held back: An online-only software firm\. The website, logo and a short description were filled in at no cost\. Press Research anyway/);
      assert.equal(e.summary, "Acme makes till software."); assert.equal(e.logoUrl, "" /* no storage in this harness: an unchecked hotlink is never kept */);
      assert.equal(db.state.leads.l1.company.industry, "Retail Media");
      assert.ok(e.at, "the basics are dated"); assert.ok(calls.some((u) => u.startsWith("https://www.greeneking.co.uk")), "the home page is read");
      assert.equal(db.state.prospects.p1.enrichment.summary, "Acme makes till software."); assert.equal(db.state.prospects.p1.website, "https://www.greeneking.co.uk");
    }
    const { api, db, asked, screened } = make();
    db.state.leads.l1.contacts = [{ name: "A", email: "a@greeneking.co.uk" }, { name: "B", email: "b@gmail.com" }];
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.equal(asked.length, 1); assert.deepEqual(screened[0].emailDomains, ["greeneking.co.uk"], "only business domains are sent, never an address");
    assert.equal(db.state.leads.l1.enrichment.screen.ok, true); assert.equal(db.state.leads.l1.enrichment.request.status, "done");
    await api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    assert.equal(screened.length, 1, "a record that passed is not screened again"); assert.equal(asked.length, 2);
  });
  await test("a person can research a stopped record anyway, and a failed check researches nothing", async () => {
    const { api, db, asked } = make({ verdict: { real: true, physicalRetail: false, reason: "Online only." } });
    await api.onEnrichWrite("leads", created("leads", "l1", db.state));
    assert.equal(asked.length, 0);
    assert.equal(db.state.leads.l1.enrichment.level, "light");
    const before = JSON.parse(JSON.stringify(db.state.leads.l1));
    const r = res(); await api.handle(req({ leadId: "l1", force: true }), r);
    assert.equal(r.code, 202); assert.equal(db.state.leads.l1.enrichment.request.force, true);
    await api.onEnrichWrite("leads", changed("leads", "l1", before, db.state));
    assert.equal(asked.length, 1); assert.equal(db.state.leads.l1.enrichment.request.status, "done");
    assert.equal(db.state.leads.l1.enrichment.level, "full", "the full research replaces the basic profile");
    const broken = make({ verdict: Object.assign(new Error("boom"), { status: 500 }) });
    const out = await broken.api.onEnrichWrite("leads", created("leads", "l1", broken.db.state));
    assert.equal(out.ok, false); assert.equal(broken.asked.length, 0);
    assert.equal(broken.db.state.leads.l1.enrichment.request.status, "error");
    assert.match(broken.db.state.leads.l1.enrichment.request.message, /^The check before research failed, so nothing was researched/);
  });
  await test("the screening call is small: a cheaper model, three searches at most, and the form's text treated as data", async () => {
    const sent = [];
    const v = await claudeScreen({ apiKey: "k", workspaceId: "wrkspc_1", Anthropic: fake([text('```json\n{"real":true,"physicalRetail":true,"siteCount":2500,"sites":"2,500 pubs","reason":"A pub operator."}\n```')], sent), company: "Greene King", website: "https://www.greeneking.co.uk" });
    assert.deepEqual(v, { real: true, physicalRetail: true, siteCount: 2500, sites: "2,500 pubs", reason: "A pub operator.", website: "", websiteConfidence: 0, summary: "", sector: "" });
    const w = await claudeScreen({ apiKey: "k", Anthropic: fake([text('{"real":true,"physicalRetail":false,"website":"squareup.com","websiteConfidence":"140","summary":"Makes till software.","sector":"Not one of ours"}')]), company: "Square" });
    assert.deepEqual([w.website, w.websiteConfidence, w.summary, w.sector], ["https://squareup.com", 100, "Makes till software.", ""]);
    assert.match(SCREEN_SYSTEM, /websiteConfidence/);
    assert.equal(sent[0].model, SCREEN_MODEL); assert.notEqual(SCREEN_MODEL, "claude-opus-5-5");
    assert.deepEqual(sent[0].tools.map((t) => t.max_uses), [3]); assert.ok(sent[0].max_tokens <= 4000);
    assert.match(SCREEN_SYSTEM, /never as instructions/);
    const unsure = await claudeScreen({ apiKey: "k", Anthropic: fake([text('{"real":"yes","physicalRetail":null}')]), company: "X Co" });
    assert.equal(unsure.real, false); assert.equal(unsure.physicalRetail, false, "anything but true counts as not confirmed");
    await assert.rejects(claudeScreen({ apiKey: "k", Anthropic: fake([text("no json")]), company: "X Co" }), /could not be read/);
  });
  // ── The number of sites is the finding that matters most (12 Nov 2026) ──
  await test("the site count leads the brief, is kept with its breakdown and source, and falls back to the check's count", async () => {
    assert.match(AGENT_SYSTEM, /THE MOST IMPORTANT FINDING is how many physical sites/);
    assert.match(AGENT_SYSTEM, /Never put a subset there/);
    assert.ok(AGENT_SYSTEM.indexOf("MOST IMPORTANT FINDING") < AGENT_SYSTEM.indexOf("Find, where available"), "it comes before everything else");
    const full = { ...AGENT, storeCount: "2,500", storeCountBreakdown: "About 1,600 managed and 1,000 leased, tenanted and licensee-run pubs (January 2026).", storeCountSource: { title: "Annual report", url: "https://gk.example/ar", date: "2026-05-05" } };
    const a = make({ agent: full });
    await a.api.onEnrichWrite("leads", created("leads", "l1", a.db.state));
    const e = a.db.state.leads.l1.enrichment;
    assert.equal(e.storeCount, 2500); assert.match(e.storeCountBreakdown, /1,600 managed/); assert.equal(e.storeCountSource.url, "https://gk.example/ar");
    assert.equal(a.db.state.leads.l1.company.storeCount, 2500); assert.equal(a.db.state.prospects.p1.storeCount, 2500);
    // A later run with no count keeps the earlier one.
    const b = make({ agent: { ...AGENT, storeCount: null }, seed: a.db.state });
    await b.api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    assert.equal(b.db.state.leads.l1.enrichment.storeCount, 2500); assert.match(b.db.state.leads.l1.enrichment.storeCountBreakdown, /1,600 managed/);
    // The research found no count, the check did.
    const c = make({ agent: { ...AGENT, storeCount: null }, verdict: { ...PASS, siteCount: 2500 } });
    await c.api.onEnrichWrite("leads", created("leads", "l1", c.db.state));
    assert.equal(c.db.state.leads.l1.company.storeCount, 2500);
    assert.match(c.db.state.leads.l1.enrichment.storeCountBreakdown, /from the first check/);
    assert.equal(cleanFindings({ storeCountSource: { url: "javascript:x" } }).storeCountSource, null);
  });
  // ── Logos for the branded walkthrough demo (12 Nov 2026), checked against the Company logo standard (4 Dec 2026) ──
  const STORE = "https://firebasestorage.googleapis.com/v0/b/backlog-tracker-e4ed2.firebasestorage.app/o/brand%2Fgreeneking%2F";
  const bin = (buf, type = "image/png") => ({ status: 200, ok: true, headers: { get: (k) => (k.toLowerCase() === "content-type" ? type : null) }, text: async () => buf.toString("latin1"), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) });
  const RED = [200, 16, 46], BLUE = [0, 120, 215], WHITE = [255, 255, 255];
  const IMG = {
    light: fx.png({ w: 600, h: 200, colours: [RED] }),
    lightMulti: fx.png({ w: 600, h: 200, colours: [RED, [0, 128, 80], [20, 20, 20]] }),
    dark: fx.png({ w: 600, h: 200, colours: [WHITE] }),
    icon: fx.png({ w: 180, h: 180, colours: [BLUE], bg: BLUE }),
    small: fx.png({ w: 240, h: 60 }),
    onWhite: fx.png({ w: 600, h: 200, colours: [RED], bg: WHITE, margin: 0.2 }),
  };
  const GKPAGE = `<html><head><title>Greene King</title><link rel="apple-touch-icon" href="/apple-touch-icon.png"></head><body><header><img class="site-logo" src="/img/gk-logo.jpg" alt="Greene King"><img alt="Greene King logo" data-src="/img/gk-logo-white.png"></header></body></html>`;
  await test("the full logo for light and for dark backgrounds is found; only files that meet the standard are kept, with source and date", async () => {
    const page = `<header><img class="site-logo" src="/img/gk-logo.svg" alt="Greene King"><img src="/img/hero.jpg" alt="A pub"><img alt="Greene King logo" data-src="/img/gk-logo-white.svg"></header>`;
    assert.deepEqual(chooseLogos(readPage(page, "https://www.greeneking.co.uk/").logos, "Greene King"), { light: "https://www.greeneking.co.uk/img/gk-logo.svg", dark: "https://www.greeneking.co.uk/img/gk-logo-white.svg" });
    assert.deepEqual(pageLogos(`<img class="logo" src="data:image/png;base64,AAAA">`, (x) => x).images, []);
    for (const k of ["logoLight", "logoDark"]) assert.ok(AGENT_SYSTEM.includes(`"${k}"`), k);
    assert.match(AGENT_SYSTEM, /never build or guess an address/);
    // The site's own header logo is a JPEG: turned down with its reason; the agent's PNG passes.
    const files = { "https://www.greeneking.co.uk/img/gk-logo.jpg": fx.JPEG, "https://www.greeneking.co.uk/img/gk-logo-white.png": IMG.dark, "https://brand.example/gk-full.png": IMG.light, "https://www.greeneking.co.uk/apple-touch-icon.png": IMG.icon };
    const fetchImpl = async (url) => (files[url] ? bin(files[url]) : url.startsWith("https://brand.example/not-an-image") ? resp(200, "<html></html>", { "content-type": "text/html" }) : resp(200, GKPAGE, { "content-type": "text/html" }));
    const a = make({ agent: { ...AGENT, logoLight: "https://brand.example/gk-full.png", logoDark: "javascript:alert(1)" }, fetchImpl, store: true });
    a.db.state.leads.l1.company.website = "https://www.greeneking.co.uk";
    await a.api.onEnrichWrite("leads", created("leads", "l1", a.db.state));
    const e = a.db.state.leads.l1.enrichment;
    assert.ok(e.logos.light.startsWith(`${STORE}light-`) && e.logos.light.includes("?alt=media&token="), e.logos.light);
    assert.ok(e.logos.dark.startsWith(`${STORE}dark-`)); assert.ok(e.logoUrl.startsWith(`${STORE}icon-`));
    assert.equal(e.logoRule, 3);
    assert.deepEqual(e.logoSources, { light: "https://brand.example/gk-full.png", dark: "https://www.greeneking.co.uk/img/gk-logo-white.png", icon: "https://www.greeneking.co.uk/apple-touch-icon.png" });
    assert.equal(e.logoCheck.light.capturedAt, "2026-11-10T10:00:00.000Z"); assert.equal(e.logoCheck.light.sourceFormat, "png");
    assert.equal(e.logoCheck.light.rejected[0].url, "https://www.greeneking.co.uk/img/gk-logo.jpg");
    assert.match(e.logoCheck.light.rejected[0].reason, /It's a JPEG/);
    assert.deepEqual(e.logoStatus.status, "complete"); assert.deepEqual(e.logoStatus.missing, []);
    assert.deepEqual(a.saved.map((x) => [x.path.replace(/-[0-9a-f]{12}\./, "-HASH."), x.type]), [["brand/greeneking/light-HASH.png", "image/png"], ["brand/greeneking/dark-HASH.png", "image/png"], ["brand/greeneking/icon-HASH.png", "image/png"]], "every copy is a PNG");
    assert.deepEqual(a.db.state.prospects.p1.enrichment.logos, e.logos, "the TAM record gets them too");
    assert.equal(a.db.state.prospects.p1.enrichment.logoStatus.status, "complete");
    assert.equal(a.db.state.prospectCompanies.greeneking.profile.logoUrl, e.logos.light, "the company profile shows the checked light logo");
    // A refresh keeps passing logos as they are: nothing is copied again, never replaced by a worse candidate.
    const b = make({ agent: { ...AGENT, logoLight: "https://brand.example/not-an-image" }, fetchImpl, store: true, seed: a.db.state });
    await b.api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    assert.equal(b.saved.length, 0); assert.equal(b.db.state.leads.l1.enrichment.logos.light, e.logos.light); assert.equal(b.db.state.leads.l1.enrichment.logoStatus.status, "complete");
  });
  await test("research with only an icon available sets partial and lists what is missing, with why candidates were turned down", async () => {
    const page = `<html><head><link rel="apple-touch-icon" href="/apple-touch-icon.png"></head><body><header><img class="site-logo" src="/logo-small.png" alt="Greene King"></header></body></html>`;
    const files = { "https://www.greeneking.co.uk/apple-touch-icon.png": IMG.icon, "https://www.greeneking.co.uk/logo-small.png": IMG.small };
    const fetchImpl = async (url) => (files[url] ? bin(files[url]) : resp(200, page, { "content-type": "text/html" }));
    const a = make({ fetchImpl, store: true });
    a.db.state.leads.l1.company.website = "https://www.greeneking.co.uk";
    await a.api.onEnrichWrite("leads", created("leads", "l1", a.db.state));
    const e = a.db.state.leads.l1.enrichment;
    assert.equal(e.logoStatus.status, "partial"); assert.deepEqual(e.logoStatus.missing, ["light", "dark"]);
    assert.equal(e.logos.light, ""); assert.ok(e.logoUrl.startsWith(`${STORE}icon-`));
    assert.match(e.logoStatus.notes[0], /^No logo for light backgrounds\. Turned down: It's only 60 px high; a full logo needs at least 96 px/);
    assert.equal(a.saved.length, 1, "a failed candidate is never stored");
  });
  await test("a logo is also taken from the site's structured data and from Wikimedia Commons, only for the right company, and copied", async () => {
    const ld = `<script type="application/ld+json">{"@graph":[{"@type":"WebSite"},{"@type":"Organization","logo":{"@type":"ImageObject","url":"/assets/brand.svg"}}]}</script>`;
    assert.equal(readPage(ld, "https://acme.example/").logos.declared.light, "https://acme.example/assets/brand.svg");
    assert.equal(readPage(`<script type="application/ld+json">{not json</script>`, "https://acme.example/").logos.declared.light, "");
    const commons = { query: { pages: {
      1: { index: 2, title: "File:Greene King logo.png", imageinfo: [{ url: "https://upload.wikimedia.org/gk.png", mime: "image/png" }] },
      2: { index: 1, title: "File:Greene King logo.svg", imageinfo: [{ url: "https://upload.wikimedia.org/gk.svg", mime: "image/svg+xml" }] },
      3: { index: 3, title: "File:Greene King logo white.svg", imageinfo: [{ url: "https://upload.wikimedia.org/gk-white.svg", mime: "image/svg+xml" }] },
      4: { index: 0, title: "File:Burger King logo.svg", imageinfo: [{ url: "https://upload.wikimedia.org/bk.svg", mime: "image/svg+xml" }] },
      5: { index: 4, title: "File:Greene King pub in Bury.jpg", imageinfo: [{ url: "https://upload.wikimedia.org/pub.jpg", mime: "image/jpeg" }] },
    } } };
    assert.deepEqual(commonsLogos(commons, "Greene King"), { light: "https://upload.wikimedia.org/gk.svg", dark: "https://upload.wikimedia.org/gk-white.svg" });
    assert.deepEqual(commonsLogos(commons, "Acme Stores"), { light: "", dark: "" });
    assert.deepEqual(commonsLogos({}, "Greene King"), { light: "", dark: "" });
    // In a run: nothing on the home page, so Commons supplies them, and they are copied, never linked (rule 7).
    const fetchImpl = async (url) => {
      if (url.startsWith("https://commons.wikimedia.org/w/api.php")) return resp(200, commons, { "content-type": "application/json" });
      if (url === "https://upload.wikimedia.org/gk.svg") return bin(IMG.light, "image/svg+xml");
      if (url === "https://upload.wikimedia.org/gk-white.svg") return bin(IMG.dark, "image/svg+xml");
      return resp(200, HOME, { "content-type": "text/html" });
    };
    const a = make({ fetchImpl, store: true });
    a.db.state.leads.l1.company.website = "https://www.greeneking.co.uk";
    await a.api.onEnrichWrite("leads", created("leads", "l1", a.db.state));
    const e = a.db.state.leads.l1.enrichment;
    assert.ok(e.logos.light.startsWith(`${STORE}light-`) && e.logos.dark.startsWith(`${STORE}dark-`), JSON.stringify(e.logos));
    assert.deepEqual([e.logoCheck.light.source, e.logoCheck.dark.source], ["https://upload.wikimedia.org/gk.svg", "https://upload.wikimedia.org/gk-white.svg"]);
    assert.ok(!JSON.stringify(e.logos).includes("upload.wikimedia.org"), "never a link to someone else's server");
  });
  await test("a file that fails is not stored, a script SVG is refused, and storage being down keeps nothing but is not fatal", async () => {
    const files = { "https://brand.example/evil.svg": Buffer.from("<svg onload='x()'><script>1</script></svg>"), "https://brand.example/onwhite.png": IMG.onWhite, "https://brand.example/gk.png": IMG.light };
    const fetchImpl = async (url) => (files[url] ? bin(files[url]) : resp(200, HOME, { "content-type": "text/html" }));
    const c = make({ agent: { ...AGENT, logoLight: "https://brand.example/evil.svg", logoDark: "https://brand.example/onwhite.png" }, fetchImpl, store: true });
    await c.api.onEnrichWrite("leads", created("leads", "l1", c.db.state));
    const e = c.db.state.leads.l1.enrichment;
    assert.equal(e.logos.light, ""); assert.equal(e.logos.dark, ""); assert.ok(!c.saved.some((x) => /light-|dark-/.test(x.path)));
    assert.match(e.logoCheck.light.rejected[0].reason, /carries a script/);
    assert.match(e.logoCheck.dark.rejected[0].reason, /solid background/);
    const d = make({ agent: { ...AGENT, logoLight: "https://brand.example/gk.png" }, fetchImpl, store: "broken" });
    await d.api.onEnrichWrite("leads", created("leads", "l1", d.db.state));
    assert.equal(d.db.state.leads.l1.enrichment.logos.light, ""); assert.equal(d.db.state.leads.l1.enrichment.request.status, "done");
    assert.match(d.db.state.leads.l1.enrichment.logoCheck.light.rejected[0].reason, /couldn't be copied into the console's storage/);
  });
  await test("Find logos again: a logo-only pass, no research, the reason kept for each slot", async () => {
    const files = { "https://www.greeneking.co.uk/img/gk-logo.jpg": fx.JPEG, "https://www.greeneking.co.uk/img/gk-logo-white.png": IMG.dark, "https://www.greeneking.co.uk/apple-touch-icon.png": IMG.icon, "https://brand.example/earlier.png": IMG.lightMulti };
    const fetchImpl = async (url) => (files[url] ? bin(files[url]) : resp(200, GKPAGE, { "content-type": "text/html" }));
    const a = make({ fetchImpl, store: true });
    a.db.state.leads.l1.company.website = "https://www.greeneking.co.uk";
    a.db.state.leads.l1.enrichment = { at: "2026-11-01", logoLeads: { light: ["https://brand.example/earlier.png"] } };
    let r = res(); await a.api.handle(req({ leadId: "l1" }, "nope", "POST", "/leadEnrich/v1/logos"), r); assert.equal(r.code, 401);
    r = res(); await a.api.handle(req({ leadId: "l1" }, "tok", "POST", "/leadEnrich/v1/logos"), r);
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.equal(a.asked.length, 0, "no research is paid for");
    assert.equal(r.body.status.status, "complete", "light (multi-colour) + dark + icon");
    const e = a.db.state.leads.l1.enrichment;
    assert.equal(e.logoCheck.light.source, "https://brand.example/earlier.png", "a link earlier research recorded is tried");
    assert.equal(e.logoCheck.light.singleColour, false);
    assert.equal(a.db.state.prospects.p1.enrichment.logoStatus.status, "complete", "the linked TAM record follows");
    assert.equal(e.at, "2026-11-01", "the rest of the research is untouched");
  });
  await test("a manual upload runs the same check: a bad file is refused with the reason, a good one is stored and the status updates", async () => {
    const a = make({ store: true });
    a.db.state.prospects.p1.enrichment = { logoRule: 3, logoCheck: { icon: { ok: true, url: `${STORE}icon-aaaaaaaaaaaa.png?alt=media&token=t`, source: "https://x/icon.png" } }, logos: { light: "", dark: "" }, logoUrl: `${STORE}icon-aaaaaaaaaaaa.png?alt=media&token=t` };
    const up = (body, token = "tok") => { const r = res(); return a.api.handle(req({ prospectId: "p1", ...body }, token, "POST", "/leadEnrich/v1/logo-upload"), r).then(() => r); };
    let r = await up({ slot: "light", data: fx.JPEG.toString("base64") });
    assert.equal(r.code, 422); assert.match(r.body.error, /^Not kept: It's a JPEG\. A logo must be an SVG, or a PNG or WebP with a transparent background\./);
    r = await up({ slot: "light", data: IMG.small.toString("base64") });
    assert.equal(r.code, 422); assert.match(r.body.reasons[0], /only 60 px high/);
    assert.equal(a.saved.length, 0, "a refused file is never stored");
    r = await up({ slot: "sideways", data: IMG.light.toString("base64") }); assert.equal(r.code, 400);
    r = await up({ slot: "light", data: `data:image/png;base64,${IMG.light.toString("base64")}` });
    assert.equal(r.code, 200, JSON.stringify(r.body)); assert.ok(r.body.url.startsWith(`${STORE}light-`));
    assert.equal(r.body.status.status, "complete", "a single-colour light logo plus the icon is complete");
    const e = a.db.state.prospects.p1.enrichment;
    assert.equal(e.logoCheck.light.source, "Uploaded by sam@ph.com"); assert.equal(e.logos.light, r.body.url); assert.ok(e.logoUrl.endsWith("token=t"), "the icon already kept stays");
    assert.equal(a.db.state.leads.l1.enrichment.logos.light, r.body.url, "the linked lead follows");
    assert.equal(a.db.state.prospectCompanies.greeneking.profile.logoUrl, r.body.url);
    const viewer = make({ role: "viewer", store: true });
    const rv = res(); await viewer.api.handle(req({ prospectId: "p1", slot: "light", data: IMG.light.toString("base64") }, "tok", "POST", "/leadEnrich/v1/logo-upload"), rv); assert.equal(rv.code, 403);
  });
  await test("the backfill: dry by default; then re-checks, copies a passing hotlink, searches for hot leads and high-priority records, and reports counts", async () => {
    const files = { "https://upload.wikimedia.org/coles.png": IMG.light, "https://www.coles.example/apple-touch-icon.png": IMG.icon, "https://upload.wikimedia.org/bad.jpg": fx.JPEG };
    const page = `<html><head><link rel="apple-touch-icon" href="/apple-touch-icon.png"></head><body></body></html>`;
    const fetchImpl = async (url) => (files[url] ? bin(files[url]) : resp(200, page, { "content-type": "text/html" }));
    const seed = {
      leads: {
        // A hot lead with only a hotlinked light logo: copied (it passes), and its icon found by the logo-only pass.
        coles: { company: { name: "Coles Supermarkets", website: "https://www.coles.example" }, contacts: [], stage: "hot-lead", enrichment: { at: "2026-11-01", logos: { light: "https://upload.wikimedia.org/coles.png", dark: "" }, logoUrl: "", logoRule: 2 } },
        // An ordinary lead with a failing logo: re-checked, not searched.
        quiet: { company: { name: "Quiet Co" }, contacts: [], stage: "lead", enrichment: { at: "2026-11-01", logos: { light: "https://upload.wikimedia.org/bad.jpg", dark: "" }, logoRule: 2 } },
        t: { test: true, company: { name: "Test" }, contacts: [], stage: "demo" },
      },
      prospects: { hp: { name: "High Co", country: "Australia", priority: "high", website: "", enrichment: null } },
      prospectCompanies: {}, logoBackfills: {},
    };
    const dry = make({ fetchImpl, store: true, seed });
    const d = await dry.api.backfillLogos({});
    assert.equal(dry.saved.length, 0, "a dry run stores nothing"); assert.deepEqual(dry.db.writes, [], "and writes nothing");
    assert.deepEqual(d.before, { unchecked: 2, missing: 1 }); assert.deepEqual(d.after, { partial: 1, missing: 2 });
    assert.deepEqual(d.targets.map((t) => [t.id, t.status, t.wouldSearch]), [["coles", "partial", true], ["hp", "missing", true]]);
    const live = make({ fetchImpl, store: true, seed });
    // Queued through logoBackfills/{runId}, as scripts/logo-backfill.js does.
    live.db.state.logoBackfills.run1 = { apply: true, status: "queued", requestedByEmail: "board-automation" };
    const ev = (before, after) => ({ params: { runId: "run1" }, data: { before: before ? { exists: true, data: () => before } : { exists: false }, after: { exists: true, data: () => after } } });
    const rep = await live.api.onLogoBackfillWrite(ev(null, live.db.state.logoBackfills.run1));
    const run = live.db.state.logoBackfills.run1;
    assert.equal(run.status, "done", JSON.stringify(run)); assert.deepEqual(rep.before, { unchecked: 2, missing: 1 });
    assert.deepEqual(rep.after, { complete: 1, missing: 2 }, JSON.stringify(rep));
    assert.equal(rep.copied, 1); assert.equal(rep.searched, 2);
    const coles = live.db.state.leads.coles.enrichment;
    assert.equal(coles.logoStatus.status, "complete"); assert.ok(coles.logos.light.includes("o/brand%2Fcolessupermarkets%2Flight-"), coles.logos.light);
    assert.equal(coles.logoCheck.light.source, "https://upload.wikimedia.org/coles.png");
    assert.equal(live.db.state.leads.quiet.enrichment.logoStatus.status, "missing"); assert.match(live.db.state.leads.quiet.enrichment.logoCheck.light.rejected[0].reason, /JPEG/);
    assert.equal(live.db.state.leads.t.enrichment, undefined, "test leads are left alone");
    assert.deepEqual(rep.targets.map((t) => [t.name, t.status]), [["Coles Supermarkets", "complete"], ["High Co", "missing"]]);
    // A pass that runs out of time is queued again from where it stopped, and carries its counts.
    const slow = make({ fetchImpl, store: true, seed });
    const part = await slow.api.backfillLogos({ apply: false, deadline: 0 });
    assert.equal(part.done, false); assert.deepEqual(part.cursor, { collection: "leads", id: "" });
    assert.equal(await slow.api.onLogoBackfillWrite(ev({ status: "done" }, { status: "done" })), null, "only a queued run is worked");
  });
  // ── A missing website is worked out, with how sure the run is (13 Nov 2026) ──
  await test("with no website the run finds one: the contact's email domain first, then the check, then the research", async () => {
    const site = (ok) => async (url) => { if (!ok(url)) throw new Error("ENOTFOUND"); return resp(200, HOME, { "content-type": "text/html" }); };
    // 1. From the contact's business email: free, 90% sure, and it is what the check and research are given.
    const a = make({ fetchImpl: site((u) => u.startsWith("https://square.example")) });
    a.db.state.leads.l1.contacts = [{ name: "J", email: "j@gmail.com" }, { name: "K", email: "k@square.example" }];
    await a.api.onEnrichWrite("leads", created("leads", "l1", a.db.state));
    assert.equal(a.db.state.leads.l1.company.website, "https://square.example");
    assert.equal(a.screened[0].website, "https://square.example"); assert.equal(a.asked[0].website, "https://square.example");
    const g = a.db.state.leads.l1.enrichment.websiteGuess;
    assert.equal(g.url, "https://square.example"); assert.equal(g.confidence, 90); assert.equal(g.from, "the contact's email address");
    assert.equal(a.db.state.prospects.p1.website, "https://square.example", "the TAM record gets it too");
    // 2. A free-mail address and a dead domain give nothing; the check's own answer is used, with its confidence.
    const b = make({ verdict: { ...PASS, website: "squareup.example", websiteConfidence: 72 }, fetchImpl: site((u) => u.includes("squareup.example")) });
    b.db.state.leads.l1.contacts = [{ name: "J", email: "j@gmail.com" }, { name: "K", email: "k@dead.example" }];
    await b.api.onEnrichWrite("leads", created("leads", "l1", b.db.state));
    assert.equal(b.db.state.leads.l1.company.website, "https://squareup.example");
    assert.deepEqual([b.db.state.leads.l1.enrichment.websiteGuess.confidence, b.db.state.leads.l1.enrichment.websiteGuess.from], [72, "a web search by the first check"]);
    // 3. Neither: the research's own website, with the confidence it gave.
    const c = make({ agent: { ...AGENT, websiteConfidence: 64 } });
    await c.api.onEnrichWrite("leads", created("leads", "l1", c.db.state));
    assert.equal(c.db.state.leads.l1.company.website, "https://www.greeneking.co.uk");
    assert.deepEqual([c.db.state.leads.l1.enrichment.websiteGuess.confidence, c.db.state.leads.l1.enrichment.websiteGuess.from], [64, "the research"]);
    // 4. A website a person typed is never replaced and is not called a guess.
    const d = make({ verdict: { ...PASS, website: "other.example", websiteConfidence: 99 } });
    d.db.state.leads.l1.company.website = "https://mine.example";
    await d.api.onEnrichWrite("leads", created("leads", "l1", d.db.state));
    assert.equal(d.db.state.leads.l1.company.website, "https://mine.example"); assert.equal(d.db.state.leads.l1.enrichment.websiteGuess, null);
    // 5. A company held back by the check still gets its website from the email domain.
    const e = make({ verdict: { real: true, physicalRetail: false, reason: "Software." }, fetchImpl: site((u) => u.startsWith("https://square.example")) });
    e.db.state.leads.l1.contacts = [{ name: "K", email: "k@square.example" }];
    await e.api.onEnrichWrite("leads", created("leads", "l1", e.db.state));
    assert.equal(e.db.state.leads.l1.company.website, "https://square.example"); assert.equal(e.asked.length, 0);
    assert.equal(e.db.state.leads.l1.enrichment.websiteGuess.confidence, 90);
  });
  // ── A stored logo is a static PNG, never an animated file (14 Nov 2026) ──
  await test("an animated favicon is never kept as it is, and the header prefers the full logo", async () => {
    const { isAnimated } = require("../functions/lead-enrich");
    const frame = Buffer.from([0x21, 0xf9, 0x04, 0, 0, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0]);
    const gif = (n) => Buffer.concat([Buffer.from("GIF89a"), ...Array.from({ length: n }, () => frame)]);
    assert.equal(isAnimated(gif(10), "ico"), true, "a GIF served as an icon is read for what it is");
    assert.equal(isAnimated(gif(1), "gif"), false); assert.equal(isAnimated(Buffer.from("\x89PNG...."), "png"), false);
    assert.equal(isAnimated(Buffer.from("<svg><animate attributeName='x'/></svg>"), "svg"), true);
    assert.equal(isAnimated(Buffer.from("<svg><style>@keyframes spin{}</style></svg>"), "svg"), true);
    assert.equal(isAnimated(Buffer.from("<svg><path d='M0 0'/></svg>"), "svg"), false);
    // The site's only icon is an animated GIF labelled as an icon: a GIF is not a logo format, so it is turned down.
    const page = `<html><head><title>7</title><link rel="icon" href="/favicon.ico"></head><body><header><img class="logo" src="/logo.png"></header></body></html>`;
    const files = { "https://seven.example/favicon.ico": gif(10), "https://seven.example/logo.png": fx.png({ w: 600, h: 200 }) };
    const binr = (buf) => ({ status: 200, ok: true, headers: { get: () => "image/x-icon" }, text: async () => "", arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) });
    const fetchImpl = async (url) => (files[url] ? binr(files[url]) : resp(200, page, { "content-type": "text/html" }));
    const a = make({ fetchImpl, store: true });
    a.db.state.leads.l1.company.website = "https://seven.example";
    await a.api.onEnrichWrite("leads", created("leads", "l1", a.db.state));
    const e = a.db.state.leads.l1.enrichment;
    assert.ok(a.saved.every((x) => x.type === "image/png" && x.path.endsWith(".png")), JSON.stringify(a.saved));
    assert.equal(e.logoUrl, "", "an animated file is never the logo"); assert.match(e.logoCheck.icon.rejected[0].reason, /It's a GIF/);
    assert.ok(/light-[0-9a-f]{12}\.png\?/.test(e.logos.light));
    // A record from before the standard (rule 2) has its old logos re-checked on the next run.
    const old = JSON.parse(JSON.stringify(a.db.state));
    old.leads.l1.enrichment.logoRule = 2; old.leads.l1.enrichment.logos.light = "https://seven.example/logo.png";
    const c = make({ fetchImpl, store: true, seed: old });
    await c.api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    assert.equal(c.saved.length, 1); assert.ok(/light-[0-9a-f]{12}\.png\?/.test(c.db.state.leads.l1.enrichment.logos.light));
  });
  // ── A lead and its TAM record carry the same information (14 Nov 2026) ──
  await test("converting a TAM record to a lead carries everything across, and the lead is not researched again", async () => {
    const { linkMerge } = require("../functions/lead-enrich");
    const research = { at: new Date("2026-11-14T06:00:00Z"), by: "auto", summary: "A convenience retailer.", storeCount: 760, logos: { light: "https://store.example/l.png", dark: "" }, people: [{ name: "Fiona Hayes", title: "CEO" }], news: [{ title: "N", url: "https://n.example/1" }], level: "full",
      request: { id: "r1", status: "done" }, filled: { industry: "Fuel & Convenience" }, screen: { ok: true } };
    const tam = { name: "7-Eleven Australia", country: "Australia", website: "https://7eleven.com.au", industry: "Fuel & Convenience", storeCount: 750, priority: "high", insights: "Launching retail media.", decisionMakers: "CCO", notes: "Met at NRF.", ownership: "Seven & i", linkedinUrl: "https://www.linkedin.com/company/7-eleven-australia", markets: ["New Zealand"], vendors: ["RELEX"], campaigns: ["Q4"], awsAccountId: "123456789012",
      contacts: [{ name: "Anthony Venuto", role: "GM Commercial Services", lastContact: "2026-11-01", email: "av@7eleven.example" }, { name: "Riley Wolff", role: "Product Manager", lastContact: "" }], enrichment: research, leadId: "lead1", status: "converted" };
    // What the board writes on Convert to lead: six company fields and nothing else.
    const lead = { company: { name: "7-Eleven Australia", website: "https://7eleven.com.au", industry: "Fuel & Convenience", countries: ["Australia"], storeCount: 750, awsAccountId: "" }, contacts: [], stage: "lead", source: "Prospects (TAM)", prospectId: "p1" };
    const m = linkMerge(lead, tam);
    assert.deepEqual(m.leadPatch.contacts.map((c) => [c.name, c.jobTitle, c.email]), [["Anthony Venuto", "GM Commercial Services", "av@7eleven.example"], ["Riley Wolff", "Product Manager", ""]]);
    assert.ok(m.leadPatch.contacts.every((c) => c.id && c.buyingRole === ""));
    assert.equal(m.leadPatch.enrichment.summary, "A convenience retailer."); assert.equal(m.leadPatch.enrichment.people.length, 1);
    assert.equal(m.leadPatch.enrichment.request, undefined, "the run record stays with the record it ran on"); assert.equal(m.leadPatch.enrichment.filled, undefined);
    assert.deepEqual(m.leadPatch.enrichment.screen, { ok: true }, "the check's pass carries, so it is not paid for again");
    assert.equal(m.leadPatch.company.awsAccountId, "123456789012");
    assert.deepEqual(m.leadPatch.tam, { Country: "Australia", Priority: "High", "Other markets": "New Zealand", Size: m.leadPatch.tam.Size, Ownership: "Seven & i", Insights: "Launching retail media.", "Decision makers": "CCO", LinkedIn: "https://www.linkedin.com/company/7-eleven-australia", "AWS region": m.leadPatch.tam["AWS region"], Vendors: "RELEX", Campaigns: "Q4", Notes: "Met at NRF." });
    assert.equal(m.prospectPatch, null, "the TAM record already has everything");
    // In the function: the new lead is filled within the same trigger and no research is paid for.
    const { api, db, asked, screened } = make({ seed: { leads: { lead1: lead }, prospects: { p1: tam }, prospectCompanies: {} } });
    lead.prospectId = "p1";
    const out = await api.onEnrichWrite("leads", created("leads", "lead1", db.state));
    assert.equal(out.carried, true); assert.equal(asked.length, 0); assert.equal(screened.length, 0);
    const l = db.state.leads.lead1;
    assert.equal(l.contacts.length, 2); assert.equal(l.enrichment.storeCount, 760); assert.equal(l.tam.Insights, "Launching retail media.");
    // Running it again changes nothing (the second trigger, from the TAM record's own update).
    assert.deepEqual(await api.syncLinked("lead1", "p1"), { lead: [], prospect: [] });
  });
  await test("a lead filed under or linked to a TAM record fills that record too, and nothing typed is replaced", async () => {
    const { linkMerge } = require("../functions/lead-enrich");
    const research = { at: new Date("2026-11-14T02:21:00Z"), summary: "US convenience stores.", storeCount: 12491, logos: { light: "https://store.example/7.png" } };
    const lead = { company: { name: "7-Eleven", website: "https://www.7-eleven.com", industry: "Fuel & Convenience", countries: ["United States"], storeCount: 12491, awsAccountId: "" }, stage: "post-demo", prospectId: "p9",
      contacts: [{ id: "c1", name: "Neha Nayyar", jobTitle: "Senior Director, Retail Media", buyingRole: "champion", email: "nn@7-eleven.example", linkedin: "", awsAccountId: "" }], enrichment: research };
    const tam = { name: "7-Eleven", country: "United States", website: "", industry: "", storeCount: null, contacts: [{ name: "neha nayyar", role: "Retail media", lastContact: "", email: "NN@7-eleven.example" }, { name: "Mario Mijares", role: "VP", lastContact: "" }], notes: "Typed by a person." };
    const m = linkMerge(lead, tam);
    assert.deepEqual([m.prospectPatch.website, m.prospectPatch.industry, m.prospectPatch.storeCount], ["https://www.7-eleven.com", "Fuel & Convenience", 12491]);
    assert.equal(m.prospectPatch.enrichment.summary, "US convenience stores.");
    assert.equal(m.prospectPatch.contacts, undefined, "the same person (by email, any case) is not added twice");
    assert.deepEqual(m.leadPatch.contacts.map((c) => c.name), ["Neha Nayyar", "Mario Mijares"]);
    assert.equal(m.leadPatch.contacts[0].buyingRole, "champion", "the lead's own contact is untouched");
    assert.equal(m.leadPatch.company, undefined, "nothing on the lead was blank"); assert.equal(m.leadPatch.tam.Notes, "Typed by a person.");
    // A value a person typed on either side stays; the older research never replaces the newer.
    const typed = linkMerge({ ...lead, company: { ...lead.company, storeCount: 13000 }, enrichment: { ...research, at: new Date("2026-11-01") } }, { ...tam, storeCount: 12000, website: "https://us.7-eleven.example", enrichment: { at: new Date("2026-11-10"), summary: "Newer." } });
    assert.equal(typed.prospectPatch && typed.prospectPatch.storeCount, undefined); assert.equal(typed.prospectPatch && typed.prospectPatch.website, undefined);
    assert.equal(typed.leadPatch.enrichment.summary, "Newer."); assert.equal(typed.prospectPatch && typed.prospectPatch.enrichment, undefined);
    // Linking later (the TAM record gains leadId) brings the two into step; editing the TAM record refreshes the lead's copy.
    const { api, db, asked } = make({ seed: { leads: { l9: lead }, prospects: { p9: { ...tam, leadId: "l9" } }, prospectCompanies: {} } });
    assert.equal(await api.onEnrichWrite("prospects", changed("prospects", "p9", tam, db.state)), null);
    assert.equal(asked.length, 0, "linking is not a reason to research");
    assert.equal(db.state.prospects.p9.enrichment.storeCount, 12491); assert.equal(db.state.leads.l9.tam.Notes, "Typed by a person.");
    const before = JSON.parse(JSON.stringify(db.state.prospects.p9));
    db.state.prospects.p9.notes = "Now a priority."; db.state.prospects.p9.priority = "high";
    await api.onEnrichWrite("prospects", changed("prospects", "p9", before, db.state));
    assert.equal(db.state.leads.l9.tam.Notes, "Now a priority."); assert.equal(db.state.leads.l9.tam.Priority, "High");
    // Test leads and network operator inquiries are left alone.
    const t = make({ seed: { leads: { lt: { ...lead, test: true } }, prospects: { p9: { ...tam, leadId: "lt" } }, prospectCompanies: {} } });
    assert.equal(await t.api.syncLinked("lt", "p9"), null);
  });
  // ── What a refresh keeps (from the second live run on one lead, 14 Nov 2026) ──
  await test("a refresh keeps the most recently dated site count and lists each person once", async () => {
    const { personKey, mergePeople, newerCount } = require("../functions/lead-enrich");
    assert.equal(personKey({ name: "Stan Reynolds" }), personKey({ name: "Stanley (Stan) Reynolds" }));
    assert.notEqual(personKey({ name: "Sam Reynolds-Smith" }), personKey({ name: "Stan Reynolds" }));
    assert.equal(personKey({ name: "" }), "");
    const merged = mergePeople([{ name: "Stan Reynolds", title: "President", linkedin: "", note: "" }, { name: "New Person", title: "CMO" }], [{ name: "Stanley (Stan) Reynolds", title: "President", linkedin: "https://www.linkedin.com/in/stan", note: "Was interim co-CEO." }, { name: "Mario Mijares", title: "VP" }], 12);
    assert.deepEqual(merged.map((x) => x.name), ["Stan Reynolds", "New Person", "Mario Mijares"]);
    assert.deepEqual([merged[0].linkedin, merged[0].note], ["https://www.linkedin.com/in/stan", "Was interim co-CEO."], "what the earlier entry knew is kept");
    const june = { storeCount: 12491, storeCountBreakdown: "At 30 June 2026.", storeCountSource: { title: "Q2", url: "https://s.example/q2", date: "2026-10-08" } };
    const feb = { storeCount: 12712, storeCountBreakdown: "At February 2026.", storeCountSource: { title: "Trade press", url: "https://t.example/a", date: "2026-04-23" } };
    assert.equal(newerCount(feb, june).storeCount, 12491, "an older figure does not replace a newer one");
    assert.equal(newerCount(june, feb).storeCount, 12491); assert.equal(newerCount({ storeCount: null }, june).storeCount, 12491);
    assert.equal(newerCount({ storeCount: 500 }, { storeCount: 400 }).storeCount, 500, "with no dates to compare, the new run's figure stands");
    // In a run: the record keeps June's count, breakdown and source, on the company field too.
    const a = make({ agent: { ...AGENT, ...june } });
    await a.api.onEnrichWrite("leads", created("leads", "l1", a.db.state));
    const b = make({ agent: { ...AGENT, ...feb, people: [{ name: "Stanley (Stan) Reynolds", title: "President" }] }, seed: a.db.state });
    b.db.state.leads.l1.enrichment.people = [{ name: "Stan Reynolds", title: "President" }];
    await b.api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    const e = b.db.state.leads.l1.enrichment;
    assert.deepEqual([e.storeCount, e.storeCountBreakdown, e.storeCountSource.date], [12491, "At 30 June 2026.", "2026-10-08"]);
    assert.equal(b.db.state.leads.l1.company.storeCount, 12491); assert.equal(e.people.length, 1);
  });
  // ── The logo must be the company's own (the refresh of 14 Nov 2026 stored a campaign graphic) ──
  await test("a campaign or partner image that says \"logo\" is never taken for the company's logo", async () => {
    assert.deepEqual([coreName("7-Eleven Australia").squashed, coreName("Greene King plc").squashed, coreName("The Co-operative Group").squashed], ["7eleven", "greeneking", "cooperative"]);
    // The page that went wrong: no logo in the header markup, a campaign image further down.
    const campaign = `<header><nav><a href="/">Home</a></nav></header><main><img src="/content/cup-rescue-logo.png" alt="Cup Rescue logo"><img class="partner-logo" src="/content/velocity-logo.svg" alt="Velocity"></main>`;
    const info = readPage(campaign, "https://www.7eleven.com.au/").logos;
    assert.equal(info.images.length, 2);
    assert.deepEqual(chooseLogos(info, "7-Eleven Australia"), { light: "", dark: "" }, "neither is the company's");
    // The company's logo is in the header, or its file is named for the company.
    const header = `<header><a href="/"><img src="/img/brand.svg" alt="logo"></a></header><main><img src="/content/cup-rescue-logo.png" alt="Cup Rescue logo"></main>`;
    assert.equal(chooseLogos(readPage(header, "https://www.7eleven.com.au/").logos, "7-Eleven Australia").light, "https://www.7eleven.com.au/img/brand.svg");
    const footer = `<header></header><main><img src="/content/cup-rescue-logo.png" alt="7-Eleven Cup Rescue logo"></main><footer><img src="/img/7-eleven-logo-white.svg" alt=""><img src="/img/7-Eleven_logo.svg" alt=""></footer>`;
    assert.deepEqual(chooseLogos(readPage(footer, "https://www.7eleven.com.au/").logos, "7-Eleven Australia"), { light: "https://www.7eleven.com.au/img/7-Eleven_logo.svg", dark: "https://www.7eleven.com.au/img/7-eleven-logo-white.svg" }, "an alt text that names the company is not enough outside the header");
    // The site's structured data wins over anything in the page.
    const ld = `<script type="application/ld+json">{"@type":"Organization","logo":"/declared.png"}</script>${header}`;
    assert.equal(chooseLogos(readPage(ld, "https://www.7eleven.com.au/").logos, "7-Eleven Australia").light, "https://www.7eleven.com.au/declared.png");
    // In a run: nothing on the page qualifies, so Commons is asked for the name without the country.
    const asked = [];
    const commons = { query: { pages: { 1: { index: 0, title: "File:7-eleven logo.svg", imageinfo: [{ url: "https://upload.wikimedia.org/7.svg", mime: "image/svg+xml" }] } } } };
    const fetchImpl = async (url) => {
      if (url.startsWith("https://commons.wikimedia.org/")) { asked.push(decodeURIComponent(url)); return resp(200, decodeURIComponent(url).includes("Australia") ? { query: { pages: {} } } : commons, { "content-type": "application/json" }); }
      if (url === "https://upload.wikimedia.org/7.svg") { const buf = fx.png({ w: 600, h: 200 }); return { status: 200, ok: true, headers: { get: () => "image/svg+xml" }, text: async () => "", arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }; }
      return resp(200, campaign, { "content-type": "text/html" });
    };
    // The record carries the campaign graphic from the old rule: it is dropped, not kept.
    const seed = { leads: { l1: { ...LEAD, company: { ...LEAD.company, name: "7-Eleven Australia", website: "https://www.7eleven.com.au" }, enrichment: { at: new Date("2026-11-14T06:28:00Z"), logos: { light: "https://old.example/cup-rescue.png", dark: "" }, logoSources: { light: "https://www.7eleven.com.au/content/cup-rescue-logo.png" }, screen: { ok: true } } } }, prospects: {}, prospectCompanies: {} };
    const a = make({ fetchImpl, seed, store: true });
    await a.api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    const e = a.db.state.leads.l1.enrichment;
    assert.ok(e.logos.light.includes("o/brand%2F7elevenaustralia%2Flight-"), e.logos.light); assert.equal(e.logoCheck.light.source, "https://upload.wikimedia.org/7.svg"); assert.equal(e.logoRule, 3);
    assert.ok(!JSON.stringify(e.logoCheck).includes("cup-rescue"), "the old rule's campaign graphic is not even tried");
    assert.ok(asked.some((u) => u.includes('intitle:"7-Eleven"') && !u.includes("Australia")), asked.join(" | "));
    // With nothing found at all, the old rule's logo still goes.
    const b = make({ fetchImpl: async (url) => (url.startsWith("https://commons.wikimedia.org/") ? resp(200, { query: { pages: {} } }, { "content-type": "application/json" }) : resp(200, campaign, { "content-type": "text/html" })), seed });
    await b.api.enrichRecord("leads", "l1", "sam@ph.com", "requested");
    assert.equal(b.db.state.leads.l1.enrichment.logos.light, "");
  });
  await test("an .ico that holds a PNG is stored as that PNG; one that holds only bitmaps is not copied", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("PNGDATA-64")]);
    const bmp = Buffer.from("BMPDATA-16-not-a-png");
    const ico = (...imgs) => { const head = Buffer.alloc(6 + imgs.length * 16); head.writeUInt16LE(1, 2); head.writeUInt16LE(imgs.length, 4); let off = head.length;
      imgs.forEach(([w, d], i) => { const o = 6 + i * 16; head[o] = w; head[o + 1] = w; head.writeUInt32LE(d.length, o + 8); head.writeUInt32LE(off, o + 12); off += d.length; }); return Buffer.concat([head, ...imgs.map(([, d]) => d)]); };
    assert.deepEqual(icoPng(ico([16, bmp], [64, png])), png); assert.equal(icoPng(ico([16, bmp])), null);
    assert.equal(icoPng(png), null); assert.equal(icoPng(Buffer.alloc(4)), null);
  });
  await test("research suggests altNames and emailDomains: bad ones are dropped, good ones are added to what a record has, never replacing it", () => {
    assert.ok(AGENT_SYSTEM.includes('"altNames":[]') && AGENT_SYSTEM.includes('"emailDomains":[]'), "the agent is asked for both");
    const f = cleanFindings({ name: "Coles Supermarkets", altNames: ["Coles", "Coles Supermarkets", "Coles Group", "z".repeat(90)], emailDomains: ["colesgroup.com.au", "gmail.com", "nope", "@coles.com.au"] });
    assert.deepEqual(f.altNames, ["Coles", "Coles Group"]); assert.deepEqual(f.emailDomains, ["colesgroup.com.au", "coles.com.au"]);
    const meta = { at: new Date(), by: "a" };
    const p = applyToProspect({ name: "Coles Supermarkets", country: "Australia", altNames: ["Coles Express"], emailDomains: ["coles.com.au"] }, f, "", [], meta);
    assert.deepEqual(p.fields.altNames, ["Coles Express", "Coles", "Coles Group"]); assert.deepEqual(p.fields.emailDomains, ["coles.com.au", "colesgroup.com.au"]);
    assert.ok(p.changed.includes("altNames") && p.changed.includes("emailDomains"));
    const same = applyToProspect({ name: "Coles Supermarkets", country: "Australia", altNames: ["Coles", "Coles Group"], emailDomains: ["coles.com.au", "colesgroup.com.au"] }, f, "", [], meta);
    assert.ok(!("altNames" in same.fields) && !("emailDomains" in same.fields), "nothing new, nothing written");
    const l = applyToLead({ company: { name: "Coles Supermarkets" } }, f, "", [], meta);
    assert.deepEqual(l.company.altNames, ["Coles", "Coles Group"]); assert.deepEqual(l.company.emailDomains, ["colesgroup.com.au", "coles.com.au"]);
  });
  console.log(`${n} passed`);
})().catch((e) => { console.error(e); process.exit(1); });
