"use strict";
// Asking ChatGPT and Perplexity one visibility question each, through their official APIs, on the
// server (ticket dtRDQrIm0xaHm5CU4dxj). The one caller is ask_visibility_engine (visibility.js), which
// reads the key from the console's encrypted store (media-keys.js → readKey) and writes the rows. The
// key is an argument here and goes nowhere but the Authorization header of a request to the engine's own
// host: never in a result, an error, a log line or a row.
//
// Pure: `fetch` and `sleep` are injected, so test/visibility-engines.test.js runs it with no network.
const core = require("./visibility-core");

const TIMEOUT_MS = 90 * 1000; // one request, its body included
const RETRY_WAIT_MS = 3000, RETRY_WAIT_MAX_MS = 10 * 1000;
const ANSWER_MAX = 6000; // characters of an answer handed back to the caller
const SITE = "personalisationhub.com";

// Every country's English name -> its two-letter code ("Australia" -> "AU").
const COUNTRY_CODES = (() => {
  const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" }), out = new Map();
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (const a of letters) for (const b of letters) {
    const code = a + b, name = names.of(code);
    // A withdrawn code has its successor's name ("DD" is Germany too): only the current one counts.
    if (name && new Intl.Locale(`und-${code}`).region === code) out.set(name.toLowerCase(), code);
  }
  return out.set("uk", "GB").set("usa", "US").set("us", "US");
})();
const countryOf = (location) => COUNTRY_CODES.get(String(location || "").trim().toLowerCase()) || "";

const list = (v) => (Array.isArray(v) ? v : []);
const urlsOf = (v) => list(v).map((x) => (typeof x === "string" ? x : x && x.url)).filter((u) => typeof u === "string" && u);

// Both APIs answer with a list of typed items: the answer's words are the output_text parts of its messages.
const partsOf = (reply) => list(reply.output).filter((x) => x && x.type === "message").flatMap((x) => list(x.content)).filter((c) => c && c.type === "output_text");
const textOf = (reply) => partsOf(reply).map((c) => String(c.text || "")).join("\n");
const linksOf = (reply) => urlsOf(partsOf(reply).flatMap((c) => list(c.annotations)));
// Cut short: the reply's own status says so, or its message's.
const isDone = (reply) => [reply, ...list(reply.output).filter((x) => x && x.type === "message")].every((x) => !x.status || x.status === "completed");
const joined = (lists) => (lists.length ? lists.flat() : null);

// Why Perplexity refused, in plain words, or "" for a status that is not a refusal. `said` is the reply's
// own text: it is only matched against these patterns, and one of these fixed sentences is passed on,
// never a word of it. An account with no credit left can answer 401, as a wrong key does.
function perplexityRefusal(status, said) {
  // A rate limit passes by itself, even when its text offers a higher one for more credits.
  if (status < 400 || status >= 500 || status === 408 || (status === 429 && /rate.?limit|too many requests/i.test(said))) return "";
  if (status === 401 && /(invalid|incorrect)\b.{0,20}\bkey/i.test(said)) return KEY_REFUSED;
  if (/sign-?up credit|(does not|doesn't|do not|don't) (have access|include|unlock)|not (enabled|available) (for|to|on) (this|your) (account|plan|project|organi[sz]ation)/i.test(said)) return "this account's credit does not cover this API";
  if (status === 402 || /insufficient[_ ](quota|credit|balance|funds)|exceeded your (current )?quota|(out of|no|not enough|more|add|buy|purchase) (api )?credits?\b|payment required/i.test(said)) return "out of API credits";
  if (status === 401) return KEY_REFUSED;
  if (status === 403) return "this key or account has no access to this API";
  if (status === 404 || status === 410 || (status === 400 && /deprecated|retired|sunset|no longer (supported|available)|(invalid|unknown|unsupported) model/i.test(said))) return "Perplexity no longer offers this API or model";
  return "";
}
const KEY_REFUSED = "the key was refused: check it in Settings → Integrations & MCP";

// Per engine: its address, its model, the request, and where its reply lists every source it read
// (null when it lists none). The model is fixed here, so a trend is one model's until a release changes it.
//   ChatGPT: the Responses API. With no user_location it searches as if from the United States, so a
//     question with no location says "approximate" and no place.
//   Perplexity: the Agent API (/v1/responses is the same endpoint) with Perplexity's own model
//     "perplexity/sonar", which its documents give as the same model as the retired Sonar API's "sonar"
//     (ticket kW0a1nGoei9wXGoNP7kq; that name is refused here). It searches only with the web_search
//     tool, so the tool is required; the country sits on the tool itself.
const ENGINES = {
  chatgpt: {
    keyId: "openai", host: "api.openai.com", url: "https://api.openai.com/v1/responses", model: "gpt-6.2-sol",
    body: (model, text, country) => ({
      model, input: text, store: false, max_output_tokens: 16000,
      tools: [{ type: "web_search", user_location: { type: "approximate", ...(country ? { country } : {}) } }],
      tool_choice: "required", include: ["web_search_call.action.sources"],
    }),
    sources: (reply) => joined(list(reply.output).filter((x) => x && x.type === "web_search_call" && x.action && Array.isArray(x.action.sources)).map((x) => urlsOf(x.action.sources))),
  },
  perplexity: {
    keyId: "perplexity", host: "api.perplexity.ai", url: "https://api.perplexity.ai/v1/agent", model: "perplexity/sonar",
    body: (model, text, country) => ({
      model, input: text, store: false, max_output_tokens: 8000,
      tools: [{ type: "web_search", ...(country ? { user_location: { country } } : {}) }], tool_choice: "required",
    }),
    sources: (reply) => joined(list(reply.output).filter((x) => x && x.type === "search_results" && Array.isArray(x.results)).map((x) => urlsOf(x.results))),
    refusal: perplexityRefusal,
  },
};
const readReply = (surface, reply) => ({ text: textOf(reply), cited: linksOf(reply), sources: ENGINES[surface].sources(reply) });

// ── What an answer says ─────────────────────────────────────────────────────
// The words of an answer without its links' addresses, so a cited URL is not read as a name.
const wordsOf = (text) => String(text || "").replace(/\]\([^)]*\)/g, "]").replace(/https?:\/\/\S+/g, " ").replace(/\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/g, " ");
// "a personalisation hub" is a common noun, so the name counts only with its capitals; the American
// spelling only when the site is among the answer's sources.
const namesSite = (words, cited) => /\bPersonalisation[\s-]?Hub\b/.test(words) || (cited === true && /\bPersonalization[\s-]?Hub\b/.test(words));
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Which of the vendors already on record (`known`) an answer names, as written there. Capitals count
// ("Square" is a vendor, "square" is not), and a name inside a longer one found is dropped.
function vendorsIn(words, known) {
  const hit = [...new Set(known)].filter((v) => v.length > 1 && !/^personali[sz]ation ?hub/i.test(v) && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(v)}(?![\\p{L}\\p{N}])`, "u").test(words));
  const seen = new Set();
  return hit.filter((v) => !hit.some((w) => w !== v && w.includes(v)) && !seen.has(core.vendorKey(v)) && seen.add(core.vendorKey(v))).slice(0, core.VIS_LIMITS.vendors);
}
const domainsOf = (urls) => [...new Set(urls.map(core.domainOf).filter(Boolean))];
const isSite = (d) => d === SITE || d.endsWith(`.${SITE}`);

// A reply as a row for checkRowsFromInput. cited is null with no source list: never false.
function rowFrom({ surface, question, model, read, known }) {
  const all = domainsOf([...read.cited, ...(read.sources || [])]);
  const cited = all.some(isSite) ? true : read.sources ? false : null;
  const words = wordsOf(read.text);
  return {
    questionId: question.id, surface, route: "api", model, siteRank: null, named: namesSite(words, cited), cited,
    otherVendors: vendorsIn(words, known), citedSources: all.slice(0, core.VIS_LIMITS.sources),
    notes: `${core.surfaceLabel(surface)} API, web search on, ${question.location || "no location"}. Vendors: tracked names and those on record.`,
  };
}

// ── One question ────────────────────────────────────────────────────────────
// A provider's error message can quote part of the key, so only its short code or type is ever passed on,
// and not even that when it is not a plain word or shares four characters in a row with the key.
function plainCode(v, key) {
  if (typeof v !== "string" || !/^[a-z][\w.-]{3,59}$/i.test(v)) return "";
  const word = v.toLowerCase(), secret = String(key).toLowerCase();
  for (let i = 0; i + 4 <= word.length; i++) if (secret.includes(word.slice(i, i + 4))) return "";
  return v;
}
// `said`, the reply's text, is for an engine's refusal() to match and goes no further.
async function errorOf(resp, key) {
  const text = await resp.text().catch(() => "");
  let body = null;
  try { body = JSON.parse(text); } catch { /* not JSON: there is no code */ }
  const e = (body && body.error) || {};
  return { said: text.slice(0, 4000), code: plainCode(e.code, key) || plainCode(e.type, key), type: plainCode(e.type, key) };
}
// {ok: true, model, read, requests} or {ok: false, reason, stop, requests}. stop: the engine will refuse every
// other question too (the key, the account or the request itself). One retry, on a 429 or a 5xx only.
async function ask({ surface, key, question, fetch, sleep, timeoutMs = TIMEOUT_MS }) {
  const eng = ENGINES[surface], country = countryOf(question.location);
  if (question.location && !country) return { ok: false, stop: false, requests: 0, reason: `the question's location "${question.location}" is not a country name` };
  let requests = 0;
  const once = async () => {
    requests++;
    try {
      const resp = await fetch(eng.url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(eng.body(eng.model, question.text, country)),
      });
      if (!resp.ok) {
        const { code, type, said } = await errorOf(resp, key), s = resp.status, spent = code === "insufficient_quota";
        const from = `HTTP ${s} from ${eng.host}`, typed = `${from}, ${type ? `error type ${type}` : "no error type given"}`;
        const refused = eng.refusal ? eng.refusal(s, said) : "";
        if (refused) return { ok: false, stop: true, reason: `${refused} (${typed})` };
        const wait = Number(resp.headers.get("retry-after")) * 1000;
        return { ok: false, stop: spent || (s >= 400 && s < 500 && s !== 408 && s !== 429), again: !spent && (s === 429 || s >= 500), wait: wait > 0 ? Math.min(wait, RETRY_WAIT_MAX_MS) : RETRY_WAIT_MS, reason: eng.refusal ? typed : `${from}${code ? ` (${code})` : ""}${s === 401 || s === 403 ? ". The key was refused: check it in Settings → Integrations & MCP" : ""}` };
      }
      const reply = (await resp.json()) || {}, read = readReply(surface, reply), used = String(reply.model || "").trim();
      // Part of an answer may leave out who it names, so it is not read as one.
      if (!isDone(reply)) { const type = plainCode((reply.error || {}).type, key); return { ok: false, stop: false, reason: `the answer from ${eng.host} was not completed${type ? ` (error type ${type})` : ""}` }; }
      if (!read.text.trim()) return { ok: false, stop: false, reason: `${eng.host} gave no answer` };
      if (!used) return { ok: false, stop: false, reason: `the reply from ${eng.host} names no model` };
      return { ok: true, model: used, read };
    } catch (err) {
      // The error's own text is not passed on: only what kind it is.
      const late = err && (err.name === "TimeoutError" || err.name === "AbortError");
      return { ok: false, stop: false, reason: late ? `no answer from ${eng.host} within ${Math.round(timeoutMs / 1000)} seconds` : err instanceof SyntaxError ? `the reply from ${eng.host} could not be read` : `${eng.host} could not be reached` };
    }
  };
  let r = await once();
  if (r.again) { await sleep(r.wait); r = await once(); }
  return r.ok ? { ...r, requests } : { ok: false, stop: r.stop, reason: r.reason, requests };
}

module.exports = { ENGINES, readReply, ANSWER_MAX, TIMEOUT_MS, countryOf, wordsOf, vendorsIn, rowFrom, ask };
