#!/usr/bin/env node
// Builds functions/site-questions-import.json: every question personalisationhub.com prints today,
// per page and in the page's own order, for the Question bank's one-off import
// (ticket T0b8wsoUHxdQnsJwr4Hm; functions/site-questions.js applies it once, as published,
// source "existing page").
//
// It reads each page as the site serves it, so it takes in every source at once: the FAQ
// blocks printed by snippet 10063 (industry-faq.php, operator-content.php, comparison.php,
// connected.php) and the PH Agent Endpoint (faq-data.php), and the question-phrased Key facts
// headings ai-hygiene.php adds to the home, feature and industry pages. Per page:
//   - the FAQ: the page's FAQPage JSON-LD, which those snippets print word for word from the
//     same data as the visible FAQ (section "faq"; links kept as [text](/path/));
//   - then the Key facts section's questions and answers (section "key-facts").
// The WordPress page id is read from the page's body class (page-id-N).
//
//   node backlog-tracker/scripts/site-questions-import.mjs           # write the file
//   node backlog-tracker/scripts/site-questions-import.mjs --check   # compare, exit 1 if it differs
//
// Run it when the site's questions change before the import has run; after that the console
// holds the master copy and this file is history.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, "..", "functions", "site-questions-import.json");
const SITE = "https://personalisationhub.com";

// The pages that print questions, in the order the bank lists them, with the slugs each serves
// (the industry slugs, and the topic slugs of Search & AI visibility).
export const PAGES = [
  ["/", []],
  ["/digital-signage/", ["retail-digital-signage"]],
  ["/retail-queue-management/", []],
  ["/retail-appointment-bookings/", []],
  ["/white-label-retail-media-platform/", ["retail-media"]],
  ["/store-sites/", []],
  ["/personalisation/", ["omnichannel-personalisation"]],
  ["/localisation-geo-targeting/", []],
  ["/ai-agents/", []],
  ["/amazon-signage/", ["retail-digital-signage"]],
  ["/run-your-own-rmn/", ["retail-media"]],
  ["/broadsign-alternative/", ["retail-media"]],
  ["/onq-digital-alternative/", ["retail-media"]],
  ["/connected-retail-experiences/", ["connected-experiences"]],
  ["/industries/", []],
  ...["retail-media", "convenience", "grocery", "pharmacy", "telco", "hospitality", "fashion", "qsr", "banking"].map((s) => [`/industries/${s}/`, [s]]),
];

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const unescape = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENT[e.toLowerCase()] ?? m));
// HTML answer -> plain text with [text](/path/) links.
export function plain(html) {
  const s = String(html || "").replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, text) => `[${unescape(text.replace(/<[^>]+>/g, "")).trim()}](${unescape(href).replace(/^https:\/\/personalisationhub\.com/i, "") || "/"})`);
  return unescape(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
const slugOf = (p) => (p === "/" ? "home" : p.replace(/^\/|\/$/g, "").replace(/\//g, "-"));

// One page's HTML -> {pageId, questions: [{question, answer, section}]}.
export function readPage(html) {
  const id = /<body[^>]*class="[^"]*\bpage-id-(\d+)/.exec(html);
  const qs = [], seen = new Set();
  const faqs = [];
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") { if (x["@type"] === "FAQPage") faqs.push(x); Object.values(x).forEach(walk); }
  };
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1])); } catch { /* not JSON */ }
  }
  for (const f of faqs) {
    for (const q of [].concat(f.mainEntity || [])) {
      const question = unescape(q.name || "").trim();
      if (!question || seen.has(question)) continue;
      seen.add(question);
      const a = [].concat(q.acceptedAnswer || [])[0] || {};
      qs.push({ question, answer: plain(a.text), section: "faq" });
    }
  }
  const facts = /<section class="ph-ai-facts"[^>]*>([\s\S]*?)<\/section>/i.exec(html);
  if (facts) {
    for (const m of facts[1].matchAll(/<h3>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/gi)) {
      const question = unescape(m[1].replace(/<[^>]+>/g, "")).trim();
      if (!question || seen.has(question)) continue;
      seen.add(question);
      qs.push({ question, answer: plain(m[2]), section: "key-facts" });
    }
  }
  return { pageId: id ? Number(id[1]) : null, questions: qs };
}

async function build() {
  const entries = [];
  for (const [p, slugs] of PAGES) {
    const res = await fetch(SITE + p, { headers: { "User-Agent": "Mozilla/5.0 (question bank import)" } });
    if (!res.ok) throw new Error(`${p}: HTTP ${res.status}`);
    const { pageId, questions } = readPage(await res.text());
    questions.forEach((q, i) => entries.push({
      id: `${slugOf(p)}-${String(i + 1).padStart(2, "0")}`,
      question: q.question, answer: q.answer, ownerPath: p, ownerPageId: pageId, order: i + 1, slugs, section: q.section,
    }));
    await new Promise((r) => setTimeout(r, 500));
  }
  return { readAt: new Date().toISOString().slice(0, 10), site: SITE, entries };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const data = await build();
  if (process.argv.includes("--check")) {
    const have = JSON.parse(fs.readFileSync(OUT, "utf8"));
    const same = JSON.stringify(have.entries) === JSON.stringify(data.entries);
    console.log(same ? "ok  the import file matches the site" : "the site's questions differ from functions/site-questions-import.json");
    process.exit(same ? 0 : 1);
  }
  fs.writeFileSync(OUT, `${JSON.stringify(data, null, 1)}\n`);
  console.log(`wrote ${path.relative(process.cwd(), OUT)}: ${data.entries.length} questions on ${new Set(data.entries.map((e) => e.ownerPath)).size} pages`);
}
