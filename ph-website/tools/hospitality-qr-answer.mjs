#!/usr/bin/env node
// Pubs & Hospitality page: the QR Control answer says what the screen does (25 Dec 2026, ticket EIN0hm0vTCUVQcQbHPqP).
// Rob Geerdink, product owner, 24 Dec 2026: the answer to "Can guests control a venue screen from their phone?" must make clear what
// happens on the screen and how the screen adds to what the guest does on their phone: they browse the menu, events or offers on the
// phone, and the screen synchronises with it, for example a celebrity chef talking through today's specials.
//
// The Answer Engine is the master (entry industries-hospitality-04): the new answer was written there first and goes live only after
// its fact check passes in another run. /industries/hospitality/ (page 9861) has moved to the FAQ loop, so its visible FAQ, its one
// FAQPage and its ?format=md twin are printed from the synced ph_faq entry. This tool never writes that entry and never writes the
// live page. ph-website/README.md -> "Pubs & Hospitality page: the QR Control answer says what the screen does".
//
//   node ph-website/tools/hospitality-qr-answer.mjs plan                     what the live ph_faq entry reads now (reads only)
//   node ph-website/tools/hospitality-qr-answer.mjs preview --ticket <id>    a draft copy of the page whose FAQ is a static rendering of what
//                                                                            the loop prints once the answer is live (never touches the live page)
//   node ph-website/tools/hospitality-qr-answer.mjs check [--public]         the synced ph_faq entry holds the new answer (exit 0) or not (exit 1);
//                                                                            --public also reads the served page (the loop and its one FAQPage),
//                                                                            its ?format=md twin and its /llms-full.txt section
//
// Only this page: the same answer pattern on the pharmacy, telco, fashion, quick service restaurant and banking pages stays as it is.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { entryHtml, loopCss, esc, faqPages } from './faq-entries.mjs';
import { idsFor } from './faq-migration.mjs';
import { applyEdit as checkinCardEdit } from './hospitality-checkin-card.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

export const TICKET = 'EIN0hm0vTCUVQcQbHPqP';

export const PAGE = { id: 9861, name: 'Pubs & Hospitality', path: '/industries/hospitality/' };

/** The Answer Engine entry and its text: `was` is the live answer until now, `waited` the 23 Dec 2026 change this one replaced. */
export const ENTRY = {
  bankId: 'industries-hospitality-04',
  order: 4,
  question: 'Can guests control a venue screen from their phone?',
  was: 'Yes. With QR Control a venue screen shows a QR code that keeps changing; the guest scans it with their phone camera and the phone becomes the remote control, with nothing to download. They browse the menu, events or offers on the phone and the screen shows their choice, while the next step, such as joining the waitlist, appears on their phone.',
  waited: 'Yes. With QR Control a venue screen shows a QR code that keeps changing; the guest scans it with their phone camera to check in, with nothing to download, so their online and in-store visits join up. The phone then becomes the remote control: they browse the menu, events or offers on the phone and the screen shows their choice, while the next step, such as joining the waitlist, appears on their phone.',
  answer: "Yes. With QR Control a venue screen shows a QR code that keeps changing; the guest scans it with their phone to check in, with nothing to download. On their phone they browse the mobile store site's menu, events or offers, and the screen stays in sync, adding content made for the big screen: tap today's specials and the screen can play a celebrity chef talking through them. The next step, such as joining the waitlist, appears on their phone.",
};

/** The words that said nothing more about the screen: gone from every copy of the page once the answer is live. */
export const OLD_PHRASE = 'the screen shows their choice';

/** What the answer must say, each as the words that say it. */
export const MUST_SAY = [
  ['the product name', 'QR Control'],
  ['the changing QR code', 'a QR code that keeps changing'],
  ['nothing to download', 'nothing to download'],
  ['what is on the phone', "On their phone they browse the mobile store site's menu, events or offers"],
  ['the screen synchronises', 'the screen stays in sync'],
  ['what the screen adds', 'adding content made for the big screen'],
  ['the example', "tap today's specials and the screen can play a celebrity chef talking through them"],
  ['the next step on the phone', 'such as joining the waitlist, appears on their phone'],
];

/** Words as tests/industry-answers.test.php counts them (apostrophes and hyphens join a word). */
export const wordCount = (s) => (String(s).replace(/['\u2019-]/g, '').match(/[A-Za-z0-9$%()]+/g) || []).length;

/** What an answer gets wrong against the page's pattern (I3.3) and the ticket: [] when it is right. */
export function answerProblems(answer) {
  const out = [];
  const n = wordCount(answer);
  if (n < 40 || n > 80) out.push(`${n} words (40 to 80)`);
  if (!/^Yes\.\s/.test(answer)) out.push('the first sentence does not answer the question');
  for (const [what, words] of MUST_SAY) if (!answer.includes(words)) out.push(`does not say ${what}: "${words}"`);
  if (answer.includes(OLD_PHRASE)) out.push(`still says "${OLD_PHRASE}"`);
  if (/[\u2014\u2013]/.test(answer)) out.push('holds a dash');
  if (/personaliz/i.test(answer)) out.push('personalisation is spelt with an S');
  return out;
}

/** Text as a reader sees it: entities and typographic apostrophes folded, tags dropped, one line. */
export function norm(s) {
  return String(s)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&apos;|&#0?39;|&#x27;|&#8217;|&rsquo;|\u2019|\\u2019/gi, "'")
    .replace(/&amp;|&#0?38;/g, '&')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The page's entries ([{question, answer}] in order) with this ticket's answer in place. The question must be there exactly once. */
export function withNewAnswer(list) {
  const at = list.filter((e) => e.question === ENTRY.question);
  if (at.length !== 1) throw new Error(`"${ENTRY.question}" is on the page ${at.length} times (exactly once expected)`);
  return list.map((e) => (e.question === ENTRY.question ? { ...e, answer: ENTRY.answer } : e));
}

/** What the loop prints for these entries, statically: what the preview draft shows in place of the loop. */
export function staticLoopHtml(list) {
  const md = (a) => esc(a).replace(/\[([^\[\]]+)\]\(([^()\s]+)\)/g, '<a href="$2">$1</a>');
  return `<!-- Preview (ticket ${TICKET}): a static rendering of the FAQ loop's output; the live page prints it from the ph_faq entries. --><style>${loopCss()}</style><div class="ph-faq-loop">${list.map((e, i) => entryHtml(e.question, `<p>${md(e.answer)}</p>`, i + 1)).join('')}</div>`;
}

function walk(els, fn) {
  for (const e of els || []) {
    fn(e);
    walk(e.elements, fn);
  }
}

/**
 * The preview copy's data: the page's own data with its FAQ loop embed replaced by an HTML widget holding the static rendering (a
 * draft copy has another page id, so the loop would find no entries), and the Check-in card heading of ticket uFDGpcl8vUr1lWpDDqxW
 * applied when it applies cleanly, so the draft shows the page as the train will ship it. Returns { data, changes, problems }.
 */
export function previewData(data, list) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  let swapped = 0;
  walk(out, (e) => {
    if (e.widgetType === 'template' && e.id === idsFor(PAGE.id).embed) {
      e.widgetType = 'html';
      e.settings = { html: staticLoopHtml(list) };
      swapped++;
    }
  });
  if (swapped === 1) changes.push(`FAQ loop embed ${idsFor(PAGE.id).embed}: a static rendering of the ${list.length} questions, with the new answer`);
  else problems.push(`the FAQ loop embed ${idsFor(PAGE.id).embed} is on the page ${swapped} times (exactly once expected)`);
  const card = checkinCardEdit(out);
  if (!card.problems.length) {
    changes.push(...card.changes.map((c) => `${c} (ticket uFDGpcl8vUr1lWpDDqxW, same train)`));
    return { data: card.data, changes, problems };
  }
  changes.push('Check-in card heading left as the live page has it');
  return { data: out, changes, problems };
}

/** The answer under this question in the loop's markup (details.ph-faq-entry), or null when the question is not in a loop entry. */
export function loopAnswer(html) {
  const re = /<details[^>]*class=["'][^"']*\bph-faq-entry\b[^"']*["'][^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g;
  const found = [];
  for (const m of String(html).matchAll(re)) if (norm(m[1]) === ENTRY.question) found.push(norm(m[2]));
  return found.length === 1 ? found[0] : found.length ? found : null;
}

/** The served page: the loop shows the new answer once, exactly one FAQPage holds the same words, and the old words are gone. */
export function pageProblems(html, { faqPage = true } = {}) {
  const out = [];
  const a = loopAnswer(html);
  if (a === null) out.push('the question is not in the FAQ loop');
  else if (Array.isArray(a)) out.push(`the question is in the FAQ loop ${a.length} times`);
  else if (a !== ENTRY.answer) out.push(`the visible answer is not the new one: "${a.slice(0, 90)}..."`);
  if (faqPage) {
    const fp = faqPages(String(html));
    if (fp.length !== 1) out.push(`${fp.length} FAQPage blocks (exactly one expected)`);
    else {
      const q = fp[0].questions.filter(([name]) => norm(name) === ENTRY.question);
      if (q.length !== 1) out.push(`the FAQPage holds the question ${q.length} times`);
      else if (norm(q[0][1]) !== ENTRY.answer) out.push('the FAQPage answer is not the new one');
    }
  }
  if (norm(String(html).replace(/<style[\s\S]*?<\/style>/gi, ' ')).includes(OLD_PHRASE)) out.push(`still says "${OLD_PHRASE}"`);
  return out;
}

/** A markdown copy (the ?format=md twin, or the page's /llms-full.txt section): the question once, the new answer under it. */
export function markdownProblems(md) {
  const out = [];
  const lines = String(md).split('\n').map((l) => l.trim());
  const at = lines.map((l, i) => (/^#{2,4} /.test(l) && norm(l.replace(/^#+ /, '')) === ENTRY.question ? i : -1)).filter((i) => i >= 0);
  if (at.length !== 1) out.push(`the question is a heading ${at.length} times (exactly once expected)`);
  else {
    const rest = lines.slice(at[0] + 1);
    const end = rest.findIndex((l) => /^#{1,6} /.test(l));
    const body = norm((end < 0 ? rest : rest.slice(0, end)).join(' '));
    if (body !== ENTRY.answer) out.push(`the answer under it is not the new one: "${body.slice(0, 90)}..."`);
  }
  if (norm(md).includes(OLD_PHRASE)) out.push(`still says "${OLD_PHRASE}"`);
  return out;
}

/** The part of /llms-full.txt that is this page (from its URL line to the next "---" rule). */
export function fullSection(full) {
  const s = String(full);
  const at = s.indexOf('URL: https://personalisationhub.com' + PAGE.path);
  if (at < 0) return '';
  const end = s.indexOf('\n---\n', at);
  return s.slice(at, end < 0 ? undefined : end);
}

/** The hospitality answer as industry-faq.php holds it (the snippet's own copy, which prints nothing while the page shows the loop). */
export function snippetAnswer(src = fs.readFileSync(path.join(here, '..', 'snippets', 'ph-industry-enhancements', 'industry-faq.php'), 'utf8')) {
  const q = `'${ENTRY.question.replace(/'/g, "\\'")}',`;
  const at = src.indexOf(q);
  if (at < 0 || src.indexOf(q, at + 1) >= 0) return null;
  const m = /^\s*'((?:[^'\\]|\\.)*)',/.exec(src.slice(at + q.length));
  return m ? m[1].replace(/\\(.)/g, '$1') : null;
}

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

const SITE = 'https://personalisationhub.com';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools';

async function wp(method, p, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + p, {
      method,
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json', 'User-Agent': UA },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    // Cloudflare sometimes answers 429 or a challenge page. A read is retried; a write only when the answer is Cloudflare's own page.
    const edge = (r.status === 429 || r.status === 503) && (method === 'GET' || /Just a moment|cloudflare/i.test(text));
    if (edge && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`${method} ${p}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}

async function publicText(p) {
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + p + (p.includes('?') ? '&' : '?') + 'nc=' + Date.now(), { headers: { 'User-Agent': UA, 'Cache-Control': 'no-cache', Pragma: 'no-cache' } });
    const text = await r.text();
    if ((r.status === 429 || r.status === 503) && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`GET ${p}: HTTP ${r.status}`);
    return text;
  }
}

const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
const dataOf = (page) => JSON.parse(page.meta._elementor_data || '[]');

/** The page's published ph_faq entries, in the page's order, as [{bank_id, question, answer}] (answer = the entry's markdown). */
async function liveEntries() {
  const all = await wp('GET', `/ph-faq/v1/entries?owner_page_id=${PAGE.id}`);
  return all
    .filter((e) => e.status === 'publish')
    .sort((a, b) => a.order - b.order)
    .map((e) => ({ bank_id: e.bank_id, question: e.question, answer: e.answer_md }));
}

/** The meta a draft copy carries: Elementor data and settings, and the SEOPress fields (so the preview shows the page's own head). */
function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) {
    if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  }
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'check'].includes(cmd)) {
    console.error('usage: hospitality-qr-answer.mjs plan | preview --ticket <id> | check [--public]');
    return 2;
  }
  const entries = await liveEntries();
  const mine = entries.filter((e) => e.bank_id === ENTRY.bankId);
  const now = mine.length === 1 ? norm(mine[0].answer) : null;
  const state = now === ENTRY.answer ? 'the new answer' : now === ENTRY.was ? 'the answer until now (the new one waits for its fact check and the sync)' : now === ENTRY.waited ? 'the 23 Dec 2026 wording' : now === null ? 'MISSING' : 'other words';
  console.log(`${PAGE.id} ${PAGE.name} (${PAGE.path}): ${entries.length} published questions; ${ENTRY.bankId} reads ${state}`);
  if (cmd === 'plan') {
    if (now !== null && now !== ENTRY.answer && now !== ENTRY.was && now !== ENTRY.waited) console.log(`  ! live answer: "${now}"`);
    for (const p of answerProblems(ENTRY.answer)) console.log('  ! new answer: ' + p);
    return now === null || answerProblems(ENTRY.answer).length ? 1 : 0;
  }
  if (cmd === 'check') {
    let rc = now === ENTRY.answer ? 0 : 1;
    console.log(`${rc ? 'FAIL' : 'OK  '} ph_faq entry ${ENTRY.bankId}`);
    if (argv.includes('--public')) {
      const say = (where, miss) => {
        console.log(`${miss.length ? 'FAIL' : 'OK  '} ${where}`);
        for (const m of miss) console.log('  ! ' + m);
        if (miss.length) rc = 1;
      };
      say(PAGE.path, pageProblems(await publicText(PAGE.path)));
      say(PAGE.path + '?format=md', markdownProblems(await publicText(PAGE.path + '?format=md')));
      const section = fullSection(await publicText('/llms-full.txt'));
      say("/llms-full.txt (this page's section)", section ? markdownProblems(section) : ['this page has no section']);
    }
    return rc;
  }
  // preview
  const ticket = arg('--ticket');
  if (!ticket) throw new Error('preview needs --ticket <id>');
  const page = await readPage(PAGE.id);
  const list = withNewAnswer(entries);
  const { data, changes, problems } = previewData(dataOf(page), list);
  for (const c of changes) console.log('  - ' + c);
  for (const p of problems) console.log('  ! ' + p);
  if (problems.length) return 1;
  const title = `${page.title.raw} (preview ${ticket})`;
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
  // A REST write does not clear Elementor's element cache, so an earlier draft copy is made again rather than updated. Only a draft
  // with this exact preview title is ever deleted.
  for (const old of found.filter((p) => p.title.raw === title && p.status === 'draft')) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
  const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) });
  const back = await readPage(made.id);
  const html = JSON.stringify(dataOf(back));
  const ok = back.status === 'draft' && back.comment_status === 'closed' && JSON.stringify(dataOf(back)) === JSON.stringify(data) && html.includes('celebrity chef') && !html.includes(OLD_PHRASE);
  console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${ok ? 'equal to the preview copy, with the new answer' : 'DIFFERS'}`);
  console.log(`  PREVIEW ${JSON.stringify({ label: `Page: ${PAGE.name} (QR Control answer)`, id: made.id, sourceId: PAGE.id, url: `${SITE}/?page_id=${made.id}&preview=true`, ok })}`);
  return ok ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('hospitality-qr-answer: ' + e.message);
      process.exit(2);
    },
  );
}
