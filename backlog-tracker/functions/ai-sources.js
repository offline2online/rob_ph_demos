"use strict";
// ── AI assistants: the one maintained list (ticket SBi128WQUaJjtgIUx5Ku) ──────
// People who reach personalisationhub.com by clicking a link in an AI
// assistant's answer are their own channel, "AI assistants", instead of being
// lost inside Referral or Direct. GA4 has no default channel for them, so the
// funnel ingest (funnel-ingest.js) classifies each session by its source:
// GA4's `sessionSource` is the link's utm_source when it has one (ChatGPT adds
// utm_source=chatgpt.com to its links) and the referring host otherwise, so one
// host list covers both. A matching session is AI assistants whatever its medium
// or default channel group says.
//
// These visitors are people: they stay in Visitors. They are a source, not AI
// agent traffic (crawlers and agents never run GA4).
//
// Matched on the host: the host itself or any subdomain of it
// ("chat.openai.com" matches "openai.com"; "box.ai" does not match "x.ai").
// public/js/funnel-core.js carries the same list for the page's lead channels;
// test/funnel.test.mjs checks the two are identical, so add a host here and there.
const AI_CHANNEL = "AI assistants";
const AI_SOURCE_HOSTS = Object.freeze([
  "chatgpt.com", "chat.openai.com", "openai.com", "perplexity.ai", "claude.ai", "gemini.google.com", "bard.google.com",
  "copilot.microsoft.com", "copilot.cloud.microsoft", "meta.ai", "chat.deepseek.com", "grok.com", "x.ai", "chat.mistral.ai",
  "you.com", "poe.com", "phind.com",
]);

/** A source value as GA4 or a lead stores it ("chatgpt.com", "https://www.perplexity.ai/search?q=x",
 * "utm_source=chatgpt.com", "chat.openai.com:443") → its lower-case host, or "". */
function hostOf(value) {
  let t = String(value == null ? "" : value).trim().toLowerCase();
  if (!t) return "";
  const utm = /(?:^|[?&\s])utm_source=([^&#\s]+)/.exec(t);
  if (utm) { try { t = decodeURIComponent(utm[1]); } catch { t = utm[1]; } }
  t = t.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^[^@/]*@/, "");
  t = t.split(/[/?#\s]/)[0].replace(/:\d+$/, "").replace(/\.+$/, "").replace(/^www\./, "");
  return /^[a-z0-9.-]+$/.test(t) ? t : "";
}

/** Is this source (a GA4 sessionSource, a utm_source, a referrer URL) an AI assistant? */
function isAiSource(value) {
  const h = hostOf(value);
  return !!h && AI_SOURCE_HOSTS.some((a) => h === a || h.endsWith(`.${a}`));
}

module.exports = { AI_CHANNEL, AI_SOURCE_HOSTS, hostOf, isAiSource };
