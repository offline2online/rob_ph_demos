// node ph-website/tools/faq-migration.mjs : every page's FAQ moves to the question bank and the FAQ loop grid (16 Dec 2026, ticket
// he4yefXIPcFldnVaUng7; ph-website/README.md -> "FAQ migration: every page's FAQ from the question bank").
//
// personalisationhub.com only, as the ph-mcp user (PH_WP_MCP_AUTH, never printed); never offline2online.com.
// Builds on tools/faq-entries.mjs (the ph_faq post type, the loop and the /broadsign-alternative/ pilot) and on the console's one-way
// sync (backlog-tracker/functions/site-questions-sync.js): the bank is the only writer of ph_faq entries, so this tool never writes one.
//
// What it holds (pure, exported for tests/faq-migration.test.mjs):
//   - SOURCE: data/faq-migration-source.json, every question the site printed on 16 Dec 2026 (the bank's own import file,
//     backlog-tracker/functions/site-questions-import.json, copied unchanged): 340 questions on 23 pages, section "faq" or "key-facts".
//     ADDED: data/faq-migration-added.json, what the import does not hold: the Fusion Signage and Engagis comparison pages (published
//     after it) and the 2027 guide (SCHEDULED, 1 Jan 2027: reserved in the bank as proposed, moving once live). The bank creates these.
//   - DECISIONS: one owner page per question. The omnichannel owners first (/personalisation/ owns what in-store and omnichannel
//     personalisation are; /ai-agents/ owns the AI questions; the home page keeps its short overview questions), then every question
//     asked on more than one page: one owner, and on the other pages either a narrower variant (reworded, parentId, its answer links to
//     the owner page) or merged into the owner (identical answer, listed in the log). Key facts questions are not FAQs: the Key facts
//     block prints statement headings from now on (ai-hygiene.php), and their bank entries are retired, their text staying on the page.
//   - plan(): the bank as it must be after the move (entries with owner page, order, parentId, status) and the migration log: every
//     pre-move question and where it went. checkPlan(): zero exact duplicates, every near-duplicate a recorded variant or resolved,
//     every variant linking to its parent's owner page, every pre-move question accounted for, the copy rules.
//   - PAGES and the Elementor edits: each moving page's FAQ replaced by the loop, in the same place (four shapes: a comparison page's
//     heading and HTML FAQ -> the "PH FAQ section" template; a code mount (ph-ind-faq, ph-rmn-faq) -> the "PH FAQ list" template inside
//     it; a hand-built accordion -> the list template after its heading; an FAQ the agent endpoint appended after the content -> a
//     container with the page's FAQ heading and the list template at the end of the page).
//
//   node ph-website/tools/faq-migration.mjs plan                       the plan and its checks (no network); exit 1 on a problem
//   node ph-website/tools/faq-migration.mjs log                        writes data/faq-migration-log.md from plan() (no network)
//   node ph-website/tools/faq-migration.mjs bank [--out <file>]        the bank writes, as upsert_site_question / retire_site_question
//        arguments in order (variant parents first), for the Deploy session to send over the PH Agent Console MCP
//   node ph-website/tools/faq-migration.mjs pages                      reads each page's Elementor data and reports what apply would do
//   node ph-website/tools/faq-migration.mjs preview --ticket <id>      DRAFT copies of the moving pages ("... (preview <id>)") whose FAQ is
//        a static rendering of what the loop will print for the planned entries (the post type is not on the site until 10063 deploys)
//   node ph-website/tools/faq-migration.mjs apply --page <id>|--all --snapshots <dir>   deploy, page by page, AFTER the bank holds the
//        plan and the sync has pushed the page's entries: refuses a page whose ph_faq entries (ph-faq/v1/entries?owner_page_id=) are not
//        exactly the planned ones; snapshots the page, swaps its FAQ for the loop, clears Elementor's cache, warms the site and runs check for it; on a
//        failure restores the page from the snapshot (exit 1). It never writes a ph_faq entry (the bank's sync does).
//   node ph-website/tools/faq-migration.mjs check [--page <id>]        the live check (exit 0 pass, 1 fail, 2 could not check): per moved
//        page, the loop's markup with one details.ph-faq-entry per entry, exactly one FAQPage equal to the entries, the questions in
//        order with no client-side loading, the twin carrying each question once; site-wide, ph-faq/v1/check clean.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  IDS as PILOT_IDS, SECTION_TITLE, QUERY_ID, LOOP_ITEM_TITLE, AJAX_MARKERS, ajaxMarkersIn, loopQuestions, answerQuestions, READS, esc, entryHtml, loopCss, sectionData, faqPages, plain,
  checkLoopMarkup, wp, fetchText, freshUrl,
} from './faq-entries.mjs';
import { clearElementorCache, worstCode } from './elementor-cache.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const TICKET = 'he4yefXIPcFldnVaUng7';
export const SITE = 'https://personalisationhub.com';
export const SOURCE_FILE = path.join(here, '..', 'data', 'faq-migration-source.json');
// Questions on the site (or scheduled for it) that the bank's import does not hold: created in the bank by the deploy (bank ids its own).
export const ADDED_FILE = path.join(here, '..', 'data', 'faq-migration-added.json');
export const LOG_FILE = path.join(here, '..', 'data', 'faq-migration-log.md');
export const LIST_TITLE = 'PH FAQ list';
// Fixed element ids, so a rebuild makes the same data (the pilot's ids are f0a00xx).
export const IDS = { list: 'f0b0011', listGrid: 'f0b0013', embed: 'f0b0021', heading: 'f0b0022', wrap: 'f0b0023', preview: 'f0b0031' };

/* ------------------------------------------------------------------ the question bank's normalisation (a copy, kept equal) */
// Copied from backlog-tracker/public/js/site-questions-core.js (questionTokens, questionKey, similarity, nearDuplicate) so this
// project's tests run on its own train; tests/faq-migration.test.mjs checks the copy against faq-entries.php's faq_question_key() on
// every source question, and the Deploy session's get_duplicate_report on the live bank is the final word.
const STOP_WORDS = new Set(('a am an and are as at be been but by can could did do does doing for from had has have how i if in into is it its '
  + 'me my of on or our should so than that the their them then there these they this those to was we were what when where which who whom '
  + 'why will with would you your yours us').split(' '));
const NEAR = 0.6, MIN_TOKENS = 3, MIN_SHORT_TOKENS = 2, MAX_EXTRA_WORDS = 2, PRODUCT = ['personalisation', 'hub'];
const sToZ = (w) => w.replace(/iz(e|es|ed|ing|ation|ations|er|ers)$/, 'is$1').replace(/yz(e|es|ed|ing)$/, 'ys$1');
const stem = (w) => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') && !w.endsWith('us') && !w.endsWith('is') ? w.slice(0, -1) : w);
const expand = (t) => t.replace(/[’‘`]/g, "'").replace(/\bwon't\b/g, 'will not').replace(/\bcan't\b/g, 'can not').replace(/\bshan't\b/g, 'shall not')
  .replace(/n't\b/g, ' not').replace(/'re\b/g, ' are').replace(/'ve\b/g, ' have').replace(/'ll\b/g, ' will').replace(/'d\b/g, ' would').replace(/'m\b/g, ' am')
  .replace(/'s\b/g, '').replace(/'/g, '');
const meaningful = (w) => w && !STOP_WORDS.has(w);
const normWord = (w) => { const z = sToZ(w); if (!meaningful(z)) return ''; const s = stem(z); return meaningful(s) ? s : ''; };
export function questionTokens(text) {
  return expand(String(text ?? '').toLowerCase()).replace(/([a-z0-9])-+(?=[a-z0-9])/g, '$1\u0001').replace(/[^a-z0-9\u0001]+/g, ' ')
    .split(' ').map((w) => w.split('\u0001').map(normWord).join('')).filter(Boolean);
}
export const questionKey = (text) => questionTokens(text).join('');
export function nearDuplicate(a, b) {
  const x = new Set(questionTokens(a)), y = new Set(questionTokens(b));
  if (!x.size || !y.size || questionKey(a) === questionKey(b)) return { near: false, similarity: 0 };
  let both = 0;
  for (const w of x) if (y.has(w)) both++;
  const sim = Math.round((both / (x.size + y.size - both)) * 100) / 100;
  if (x.size >= MIN_TOKENS && y.size >= MIN_TOKENS) return { near: sim >= NEAR, similarity: sim };
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  const contained = small.size >= MIN_SHORT_TOKENS && big.size - small.size <= MAX_EXTRA_WORDS && [...small].some((w) => !PRODUCT.includes(w)) && [...small].every((w) => big.has(w));
  return { near: contained, similarity: sim, contained };
}
const sitePath = (href) => {
  let h = String(href).trim();
  const m = /^https:\/\/(?:www\.)?personalisationhub\.com(\/[^\s]*)?$/i.exec(h);
  if (m) h = m[1] || '/';
  if (!h.startsWith('/')) return '';
  h = h.replace(/[?#].*$/, '');
  return h.endsWith('/') ? h : `${h}/`;
};
export const linksTo = (answer, p) => [...String(answer).matchAll(/\[([^\[\]]+)\]\(([^()\s]+)\)/g)].some((m) => sitePath(m[2]) === p);

/* ------------------------------------------------------------------ the pages that move */
// shape: 'cmp' (a comparison page: its "Questions" heading and HTML FAQ widget -> the section template; comparison.php steps aside),
// 'mount' (an empty Elementor container the snippet fills, by CSS ID -> the list template inside it, the code's own heading as an h2
// widget first when the code printed one), 'handbuilt' (an Elementor accordion: everything after its heading in that container -> the
// list template), 'appended' (the PH Agent Endpoint appends the FAQ after the content -> a container with the FAQ's heading and the list
// template at the end of the page). /industries/ (9502) prints Key facts only, so it has no FAQ to move.
export const PAGES = [
  { pageId: 2389, path: '/', shape: 'appended', heading: 'Self-hosted AWS deployment questions' },
  { pageId: 7020, path: '/digital-signage/', shape: 'appended', heading: 'Retail digital signage questions' },
  { pageId: 2711, path: '/retail-queue-management/', shape: 'appended', heading: 'Check-in and queue management questions' },
  { pageId: 3035, path: '/retail-appointment-bookings/', shape: 'appended', heading: 'Appointment booking questions' },
  { pageId: 3266, path: '/white-label-retail-media-platform/', shape: 'appended', heading: 'White Label Retail Media Platform Questions' },
  { pageId: 3477, path: '/store-sites/', shape: 'appended', heading: 'Mobile store site questions' },
  { pageId: 3566, path: '/personalisation/', shape: 'appended', heading: 'Omnichannel personalisation questions' },
  { pageId: 3973, path: '/localisation-geo-targeting/', shape: 'appended', heading: 'Localisation and geo-targeting questions' },
  { pageId: 6254, path: '/ai-agents/', shape: 'appended', heading: 'AI campaign creation questions' },
  { pageId: 10785, path: '/run-your-own-rmn/', shape: 'mount', mount: 'ph-rmn-faq', heading: 'Running your own RMN' },
  { pageId: 10927, path: '/broadsign-alternative/', shape: 'cmp', headingId: 'a152969', widgetId: '4a600a6' },
  { pageId: 11200, path: '/onq-digital-alternative/', shape: 'cmp', headingId: '0c0a00c', widgetId: '0c0a00d' },
  { pageId: 11234, path: '/fusion-signage-alternative/', shape: 'cmp', headingId: '0f5a00c', widgetId: '0f5a00d' },
  { pageId: 11246, path: '/engagis-alternative/', shape: 'cmp', headingId: '0e9a00c', widgetId: '0e9a00d' },
  { pageId: 11056, path: '/connected-retail-experiences/', shape: 'handbuilt', container: '43255f39', headingId: 'bde2822' },
  ...[['retail-media', 9971], ['convenience', 9845], ['grocery', 9986], ['pharmacy', 9893], ['telco', 9878], ['hospitality', 9861], ['fashion', 10002], ['qsr', 10018], ['banking', 10034]]
    .map(([s, id]) => ({ pageId: id, path: `/industries/${s}/`, shape: 'mount', mount: 'ph-ind-faq' })),
];
// Pages not yet live whose questions are reserved in the bank now (proposed, owner page set) so no other page can take them, and which
// move once live (README -> "FAQ migration", after 1 Jan 2027): the 2027 guide, scheduled to publish 1 Jan 2027 (cmp_guide_content()).
export const SCHEDULED = [
  { pageId: 11270, path: '/best-retail-media-platforms/', shape: 'cmp', headingId: 'b7d0a17', widgetId: 'b7d0a18', publishes: '2027-01-01' },
];
export const pageOf = (id) => PAGES.find((p) => p.pageId === Number(id));
const scheduledPage = (id) => SCHEDULED.find((p) => p.pageId === Number(id));
// In this plan each comparison page's questions name only its own competitor; the 2027 guide compares them all.
// The exceptions are the alternatives pages (README -> "Alternatives pages" and "Omnichannel personalisation alternatives, the best
// platforms page and two how-tos"): their text and their own bank questions name every option they compare, each with a source. Those
// questions are proposed straight to the bank and fact checked there; they are not in this plan, so the rule below never sees them and
// stays as it is.
const COMPETITORS = [
  [/broadsign/i, ['/broadsign-alternative/']],
  [/\bonq\b|onq-digital/i, ['/onq-digital-alternative/']],
  [/fusion[ -]signage/i, ['/fusion-signage-alternative/']],
  [/engagis|impress plus/i, ['/engagis-alternative/']],
];

/* ------------------------------------------------------------------ the decisions */
const see = (q, p) => ` See [${q}](${p}).`;
// Every question asked on more than one page (the bank's duplicate report on the source: 13 groups of the same question, 49 near
// pairs), and the omnichannel owners. id -> { owner } (stays, and owns), { variant: parentId, question? } (reworded for its page, its
// answer gains a link to the parent's owner page), { merge: intoId } (identical answer: removed from its page, listed in the log),
// { question } (reworded on its own page, no parent). Anything not listed keeps its question, answer and page.
export const DECISIONS = {
  // Omnichannel (the ticket's first build item): /personalisation/ owns what omnichannel and in-store personalisation are; the
  // industry pages' "how does personalisation work in <industry>" questions are narrower variants of personalisation-06.
  'personalisation-01': { owner: true, note: 'omnichannel: general definition, owned by /personalisation/' },
  'personalisation-02': { owner: true, note: 'omnichannel: owned by /personalisation/' },
  'personalisation-04': { owner: true, note: 'omnichannel: owned by /personalisation/' },
  'personalisation-05': { owner: true, note: 'omnichannel: owned by /personalisation/' },
  'personalisation-06': { owner: true, note: 'omnichannel: in-store personalisation, owned by /personalisation/' },
  'personalisation-07': { owner: true, question: 'Which customer data does the platform use?', note: 'omnichannel: reworded from "What data does it use?" so it names its subject (the home page\'s "What data does Personalisation Hub use?" was a Key facts heading)' },
  'ai-agents-01': { owner: true, note: 'AI agents: owned by /ai-agents/' },
  'industries-grocery-01': { variant: 'personalisation-06' },
  'industries-telco-02': { variant: 'personalisation-06' },
  'industries-fashion-02': { variant: 'personalisation-06' },
  'industries-banking-02': { variant: 'personalisation-06' },
  // "What is QR Control?": owned by /connected-retail-experiences/; /personalisation/ asks how it personalises a screen.
  'connected-retail-experiences-06': { owner: true },
  'personalisation-08': { variant: 'connected-retail-experiences-06', question: 'How does QR Control personalise a store screen?' },
  'industries-pharmacy-04': { variant: 'connected-retail-experiences-06' },
  'industries-telco-04': { variant: 'connected-retail-experiences-06' },
  'industries-qsr-05': { variant: 'connected-retail-experiences-06' },
  // "What is a mobile store site?": owned by /store-sites/.
  'store-sites-01': { owner: true },
  'connected-retail-experiences-08': { variant: 'store-sites-01', question: 'How does a mobile store site fit a connected retail experience?' },
  // "Can DSPs see our shopper or loyalty data?": owned by the white label platform page (the fuller answer, with its Help Centre link).
  'white-label-retail-media-platform-10': { owner: true },
  'industries-retail-media-15': { variant: 'white-label-retail-media-platform-10', question: 'Can DSPs bidding on our store screens see who our shoppers are?' },
  // "Why does self-hosting matter for retail media?": the same answer word for word on both comparison pages: the Broadsign page keeps it.
  'broadsign-alternative-04': { owner: true },
  'onq-digital-alternative-04': { merge: 'broadsign-alternative-04' },
  // The Fusion Signage and Engagis comparison pages (published after the bank's import; review kick-back of 16 Dec 2026). Each comparison
  // page names only its own competitor, so none of them becomes a variant linking to another competitor's page: the same answer word for
  // word is merged into onQ's, and a question whose answer differs is reworded as that page's own.
  'onq-digital-alternative-05': { owner: true, note: 'comparison pages: "Does Personalisation Hub include sales attribution?" (the same answer on the Fusion Signage and Engagis pages, merged here)' },
  'fusion-signage-alternative-05': { merge: 'onq-digital-alternative-05' },
  'engagis-alternative-05': { merge: 'onq-digital-alternative-05' },
  'onq-digital-alternative-06': { owner: true, note: 'comparison pages: "Which is better for a retailer launching its own retail media network?"; the Fusion Signage and Engagis pages ask their own question (their answers end on their own competitor)' },
  'fusion-signage-alternative-06': { question: 'When is Personalisation Hub a better fit than Fusion Signage?', note: 'reworded: onQ owns "Which is better for a retailer launching its own retail media network?"; the answer ends on Fusion Signage, so it is this page\'s own question' },
  'engagis-alternative-06': { question: 'Who should choose Engagis, and who should choose Personalisation Hub?', note: 'reworded: onQ owns "Which is better for a retailer launching its own retail media network?"; the answer ends on Engagis, so it is this page\'s own question' },
  'fusion-signage-alternative-04': { question: 'Will my current Fusion Signage screens work with Personalisation Hub?', note: 'reworded: "Can I keep my existing screens?" was asked on the Fusion Signage and Engagis pages' },
  'engagis-alternative-04': { question: 'Can I keep the screens Engagis installed?', note: 'reworded: "Can I keep my existing screens?" was asked on the Fusion Signage and Engagis pages' },
  // The 2027 guide (scheduled for 1 Jan 2027, reserved now): it compares every platform, so its general screens question narrows onQ's.
  'onq-digital-alternative-03': { owner: true, note: 'comparison pages: the existing-screens question; the 2027 guide\'s is its variant' },
  'best-retail-media-platforms-04': { variant: 'onq-digital-alternative-03' },
  'engagis-alternative-01': { question: 'How is Personalisation Hub different from Engagis?', note: 'reworded: a near-duplicate of "What is the difference between Personalisation Hub and Broadsign?"; each comparison page\'s difference question is about its own competitor' },
  // "Do we need new screens?" (nine industry pages, each answer naming that industry's screens): narrower variants of the device question
  // on /digital-signage/.
  'digital-signage-07': { owner: true },
  'industries-retail-media-20': { variant: 'digital-signage-07', question: 'Do we need new screens to sell in-store retail media?' },
  'industries-convenience-14': { variant: 'digital-signage-07', question: 'Do fuel and convenience stores need new screens?' },
  'industries-grocery-12': { variant: 'digital-signage-07', question: 'Do supermarkets need new screens?' },
  'industries-pharmacy-08': { variant: 'digital-signage-07', question: 'Do pharmacies need new screens?' },
  'industries-telco-08': { variant: 'digital-signage-07', question: 'Do telco stores need new screens?' },
  'industries-hospitality-08': { variant: 'digital-signage-07', question: 'Do pubs and venues need new screens?' },
  'industries-fashion-08': { variant: 'digital-signage-07', question: 'Do fashion stores need new screens?' },
  'industries-qsr-08': { variant: 'digital-signage-07', question: 'Do restaurants need new menu boards?' },
  'industries-banking-07': { variant: 'digital-signage-07', question: 'Do bank branches need new screens?' },
  // "How do we get started?" (nine industry pages: the free trial, in one store/pharmacy/venue/restaurant/branch): narrower variants of
  // the home page's free trial question. The RMN page's own "How do I get started?" is about registering interest, so it says so.
  'home-05': { owner: true },
  'industries-retail-media-22': { variant: 'home-05', question: 'How do we start a retail media trial in one store?' },
  'industries-convenience-16': { variant: 'home-05', question: 'How does a fuel and convenience retailer get started?' },
  'industries-grocery-13': { variant: 'home-05', question: 'How does a supermarket get started?' },
  'industries-pharmacy-09': { variant: 'home-05', question: 'How does a pharmacy get started?' },
  'industries-telco-09': { variant: 'home-05', question: 'How does a telco retailer get started?' },
  'industries-hospitality-09': { variant: 'home-05', question: 'How does a pub or venue group get started?' },
  'industries-fashion-09': { variant: 'home-05', question: 'How does a fashion retailer get started?' },
  'industries-qsr-09': { variant: 'home-05', question: 'How does a restaurant brand get started?' },
  'industries-banking-08': { variant: 'home-05', question: 'How does a bank get started?' },
  'run-your-own-rmn-18': { question: 'How do I register my interest?', note: 'reworded: the answer is about registering interest, and "How do I get started?" was asked on nine industry pages' },
  // Retail media and digital signage definitions: the owner pages keep the general question, the industry pages keep narrower ones.
  'industries-retail-media-01': { owner: true },
  'industries-grocery-03': { variant: 'industries-retail-media-01' },
  'industries-pharmacy-07': { variant: 'industries-retail-media-01' },
  'industries-telco-07': { variant: 'industries-retail-media-01' },
  'industries-retail-media-04': { owner: true },
  'industries-convenience-08': { variant: 'industries-retail-media-04' },
  'run-your-own-rmn-01': { owner: true },
  'industries-retail-media-12': { variant: 'run-your-own-rmn-01' },
  'digital-signage-01': { owner: true },
  'industries-telco-01': { variant: 'digital-signage-01' },
  'industries-fashion-01': { variant: 'digital-signage-01' },
  'industries-banking-01': { variant: 'digital-signage-01' },
};
// Near-duplicates on ONE page are not pages competing for a search: each is reviewed here and kept, with the reason.
export const RESOLVED = [
  ['white-label-retail-media-platform-01', 'white-label-retail-media-platform-02', 'same page: what it is, then what it includes'],
  ['ai-agents-01', 'ai-agents-04', 'same page: creating campaigns with AI, then without it'],
  ['connected-retail-experiences-01', 'connected-retail-experiences-10', 'same page: what it is, then how to start'],
  ['run-your-own-rmn-01', 'run-your-own-rmn-13', 'same page: what a network is, then how to start one'],
  ['personalisation-01', 'personalisation-04', 'same page: what it is, then its benefits'],
  ['engagis-alternative-01', 'engagis-alternative-06', 'same page: how the two differ, then who should choose which'],
];

/** "Help Centre: Title (https://...); Title (https://...)." in the source's plain text -> markdown links the sync renders as <a>. */
export function helpCentreLinks(answer) {
  const s = String(answer);
  const i = s.lastIndexOf('Help Centre: ');
  if (i < 0) return s;
  const tail = s.slice(i + 13).replace(/([^;]+?) \((https:\/\/personalisationhub\.com\/[^()\s]+)\)/g, (m, t, u) => `${t.match(/^\s*/)[0]}[${t.trim()}](${u})`);
  return s.slice(0, i + 13) + tail;
}

/** The bank's import (340 questions, 16 Dec 2026) and then the questions it does not hold (added: true; scheduled: the publish date). */
export function source() {
  const added = JSON.parse(fs.readFileSync(ADDED_FILE, 'utf8')).entries.map((e) => ({ ...e, added: true }));
  return JSON.parse(fs.readFileSync(SOURCE_FILE, 'utf8')).entries.concat(added);
}

/**
 * The bank after the move, and the migration log. -> { entries: [{id, question, answer, ownerPath, ownerPageId, order, parentId,
 * status: 'published', section: 'faq'}], retired: [{id, reason, into?}], log: [{id, path, section, question, outcome, detail}] }
 */
export function plan(src = source()) {
  const byId = new Map(src.map((e) => [e.id, e]));
  const entries = [];
  const retired = [];
  const log = [];
  for (const e of src) {
    const d = DECISIONS[e.id] || {};
    if (e.section === 'key-facts') {
      retired.push({ id: e.id, reason: 'key-facts' });
      log.push({ id: e.id, path: e.ownerPath, section: e.section, question: e.question, outcome: 'key-facts', detail: 'not an FAQ: stays on the page as a Key facts statement (statement heading, same text); bank entry retired' });
      continue;
    }
    if (d.merge) {
      const into = byId.get(d.merge);
      retired.push({ id: e.id, reason: 'merged', into: d.merge });
      log.push({ id: e.id, path: e.ownerPath, section: e.section, question: e.question, outcome: 'merged', detail: `merged into ${d.merge} ("${into.question}", ${into.ownerPath}): the same answer word for word` });
      continue;
    }
    const question = d.question || e.question;
    let answer = helpCentreLinks(e.answer);
    let parentId = null;
    if (d.variant) {
      const p = byId.get(d.variant);
      parentId = p.id;
      const pq = (DECISIONS[p.id] && DECISIONS[p.id].question) || p.question;
      if (!linksTo(answer, p.ownerPath)) answer = answer.replace(/\s*$/, '') + see(pq, p.ownerPath);
    }
    const extra = e.added ? { added: true, ...(e.scheduled ? { scheduled: e.scheduled } : {}) } : {};
    entries.push({ id: e.id, question, answer, ownerPath: e.ownerPath, ownerPageId: e.ownerPageId, order: 0, parentId, status: e.scheduled ? 'proposed' : 'published', section: 'faq', ...extra });
    const what = d.variant ? `variant of ${d.variant} ("${byId.get(d.variant).question}", ${byId.get(d.variant).ownerPath}), links to it`
      : d.owner ? `owner${d.note ? ` (${d.note})` : ''}` : d.note ? `kept on its page (${d.note})` : 'kept on its page';
    const when = e.scheduled ? `; the page publishes on ${e.scheduled}, so the entry is reserved in the bank as proposed and the page moves once it is live` : e.added ? '; created in the bank by the deploy (not in its import)' : '';
    log.push({ id: e.id, path: e.ownerPath, section: e.section, question: e.question, outcome: d.variant ? 'variant' : 'kept', detail: (question !== e.question ? `reworded to "${question}"; ` : '') + what + (answer !== e.answer && !d.variant ? '; Help Centre references as links' : '') + when });
  }
  // Orders 1..n per page, in the page's own order.
  const per = new Map();
  for (const e of entries) {
    const n = (per.get(e.ownerPageId) || 0) + 1;
    per.set(e.ownerPageId, n);
    e.order = n;
  }
  return { entries, retired, log };
}

/** The plan's rules. -> problems ([] when clean). */
export function checkPlan(p = plan(), src = source()) {
  const problems = [];
  const byId = new Map(p.entries.map((e) => [e.id, e]));
  // Every pre-move question is accounted for, once.
  const seen = new Map();
  for (const l of p.log) seen.set(l.id, (seen.get(l.id) || 0) + 1);
  for (const e of src) if (seen.get(e.id) !== 1) problems.push(`not in the migration log exactly once: ${e.id}`);
  // Zero exact duplicates.
  const keys = new Map();
  for (const e of p.entries) {
    const k = questionKey(e.question);
    if (keys.has(k)) problems.push(`same question: ${keys.get(k)} and ${e.id} ("${e.question}")`);
    keys.set(k, e.id);
  }
  // Every near-duplicate is a recorded variant (of each other, or both of one parent) or resolved.
  const resolved = new Set(RESOLVED.map(([a, b]) => [a, b].sort().join('|')));
  for (let i = 0; i < p.entries.length; i++) {
    for (let j = i + 1; j < p.entries.length; j++) {
      const a = p.entries[i], b = p.entries[j];
      if (!nearDuplicate(a.question, b.question).near) continue;
      if (a.parentId === b.id || b.parentId === a.id) continue;
      if (a.parentId && a.parentId === b.parentId) continue;
      if (resolved.has([a.id, b.id].sort().join('|'))) continue;
      problems.push(`near-duplicate, not a variant or resolved: ${a.id} "${a.question}" / ${b.id} "${b.question}"`);
    }
  }
  for (const e of p.entries) {
    if (e.parentId) {
      const par = byId.get(e.parentId);
      if (!par) problems.push(`${e.id}: parent ${e.parentId} is not in the bank after the move`);
      else {
        if (par.ownerPath === e.ownerPath) problems.push(`${e.id}: a variant on its parent's own page`);
        if (!linksTo(e.answer, par.ownerPath)) problems.push(`${e.id}: does not link to its parent's owner page ${par.ownerPath}`);
        if (questionKey(par.question) === questionKey(e.question)) problems.push(`${e.id}: repeats its parent's question`);
      }
    }
    if (!pageOf(e.ownerPageId) && !scheduledPage(e.ownerPageId)) problems.push(`${e.id}: owner page ${e.ownerPageId} is not a moving page`);
    if (scheduledPage(e.ownerPageId) && e.status !== 'proposed') problems.push(`${e.id}: its page is not live yet, so it is reserved as proposed`);
    // Copy rules: "personalisation" with an s; Broadsign only on its own comparison page, never as working alongside it.
    const text = `${e.question} ${e.answer}`;
    if (/personaliz/i.test(text)) problems.push(`${e.id}: "personalisation" is spelt with an s`);
    // Each competitor (by name or by its comparison page's path, as a link) only on its own comparison page and the scheduled guide.
    // This holds for the questions this plan moves; an alternatives page's own bank questions are the exception (see COMPETITORS).
    for (const [re, own] of COMPETITORS) {
      if (re.test(text) && !own.includes(e.ownerPath) && !scheduledPage(e.ownerPageId)) problems.push(`${e.id}: names ${text.match(re)[0]} off its comparison page`);
    }
    if (/criteo/i.test(text)) problems.push(`${e.id}: names Criteo`);
    if (/(with|alongside|integrat\w*)\s+broadsign/i.test(text)) problems.push(`${e.id}: pitches Personalisation Hub alongside Broadsign`);
  }
  for (const r of p.retired) if (r.into && !byId.has(r.into)) problems.push(`${r.id}: merged into ${r.into}, which is not in the bank`);
  for (const pg of PAGES.concat(SCHEDULED)) if (!p.entries.some((e) => e.ownerPageId === pg.pageId)) problems.push(`page ${pg.path} has no questions after the move`);
  return problems;
}

/**
 * The bank writes for the Deploy session (PH Agent Console MCP). The bank imports the 340 source questions by itself on its first
 * call (same ids), so these are changes to existing entries: the retirements first (the Key facts and the merged questions, so no
 * reworded question meets a copy still live), then every FAQ entry with its owner, order, parent and answer (parents before their
 * variants, so a variant's parent is already in place), then each moving page marked synced, which pushes its entries to WordPress.
 * A question the import does not hold (added: data/faq-migration-added.json) is created: an upsert with no id and `create` naming its
 * plan id (the bank answers with its own id, which the Deploy session uses for that entry's later writes, `idOf`), then moved forward
 * to approved and published; a scheduled page's entries stay proposed (reserved) and the page is not marked synced. A merged added
 * question was never in the bank, so it needs no write: the log records it.
 */
export function bankWrites(p = plan()) {
  const parents = new Set(p.entries.filter((e) => e.parentId).map((e) => e.parentId));
  const ordered = [...p.entries.filter((e) => parents.has(e.id)), ...p.entries.filter((e) => !parents.has(e.id))];
  const addedIds = new Set(source().filter((e) => e.added).map((e) => e.id));
  const fields = (e) => ({ question: e.question, answer: e.answer, ownerPath: e.ownerPath, ownerPageId: e.ownerPageId, order: e.order, parentId: e.parentId });
  const writes = [];
  for (const e of ordered) {
    if (!e.added) {
      writes.push({ tool: 'upsert_site_question', args: { id: e.id, ...fields(e), status: 'published' } });
      continue;
    }
    writes.push({ tool: 'upsert_site_question', create: e.id, args: { ...fields(e), source: { kind: 'existing-page', ref: e.ownerPath }, slugs: ['retail-media'] } });
    if (e.status === 'published') {
      writes.push({ tool: 'upsert_site_question', idOf: e.id, args: { status: 'approved' } });
      writes.push({ tool: 'upsert_site_question', idOf: e.id, args: { status: 'published' } });
    }
  }
  return [
    ...p.retired.filter((r) => !addedIds.has(r.id)).map((r) => ({ tool: 'retire_site_question', args: { id: r.id, reason: r.reason === 'merged' ? `Merged into ${r.into} (FAQ migration, ticket ${TICKET})` : `Key facts heading, not an FAQ: the text stays on the page (FAQ migration, ticket ${TICKET})` } })),
    ...writes,
    ...PAGES.map((pg) => ({ tool: 'set_site_question_page_sync', args: { pageId: pg.pageId, path: pg.path, synced: true } })),
  ];
}

/** The migration log as Markdown: every pre-move question and where it went. */
export function logMarkdown(p = plan()) {
  const counts = p.log.reduce((m, l) => ((m[l.outcome] = (m[l.outcome] || 0) + 1), m), {});
  const lines = [
    '# FAQ migration log (16 Dec 2026, ticket he4yefXIPcFldnVaUng7)',
    '',
    'Generated by `node ph-website/tools/faq-migration.mjs log` from `data/faq-migration-source.json` (every question the site printed on 16 Dec 2026, the bank import), `data/faq-migration-added.json` (the Fusion Signage and Engagis comparison pages, published after the import, and the 2027 guide, scheduled for 1 Jan 2027) and the decisions in `tools/faq-migration.mjs`. Do not edit by hand.',
    '',
    `${p.log.length} questions before the move: ${counts.kept || 0} kept on their page, ${counts.variant || 0} kept as narrower variants linking to their owner page, ${counts.merged || 0} merged into another entry, ${counts['key-facts'] || 0} Key facts headings (not FAQs) kept on their page as statements. ${p.entries.length} FAQ questions after it, on ${PAGES.length} pages${SCHEDULED.length ? ` and ${SCHEDULED.length} scheduled page (${SCHEDULED.map((g) => g.path).join(', ')}: ${p.entries.filter((e) => e.scheduled).length} questions reserved as proposed, moving once it is live)` : ''}.`,
    '',
    '| Id | Page | Question before | Outcome |',
    '| --- | --- | --- | --- |',
    ...p.log.map((l) => `| ${l.id} | ${l.path} | ${l.question.replace(/\|/g, '\\|')} | ${l.outcome}: ${l.detail.replace(/\|/g, '\\|')} |`),
    '',
  ];
  return lines.join('\n');
}

/* ------------------------------------------------------------------ Elementor */

function walk(els, fn, parent = null) {
  for (const e of els || []) {
    fn(e, parent);
    walk(e.elements, fn, e);
  }
}

/** The "PH FAQ list" template: the section template without its heading, for pages that keep their own FAQ heading. */
export function listData(loopItemId) {
  const s = sectionData(loopItemId)[0];
  const grid = s.elements.find((e) => e.widgetType === 'loop-grid');
  return [{ ...s, id: IDS.list, settings: { ...s.settings, css_classes: 'ph-faq-list ph-faq-loop' }, elements: [{ ...grid, id: IDS.listGrid }] }];
}

/**
 * The element ids pageEdit() writes on one page: its own on every page (17 Dec 2026). With one id shared by every page, the 23:32
 * deploy's /run-your-own-rmn/ printed the five questions of the page moved just before it (/ai-agents/) from the shared list
 * template: rendered output reused by element id across pages. Every mount page (the RMN page and the nine industry pages) puts the
 * embed inside an Elementor V4 (atomic e-flexbox) container; the appended pages, which passed, do not. Page-own ids, and no element
 * cache on the embed and its heading, so no page can be handed another page's FAQ whatever caches by id.
 */
export function idsFor(pageId) {
  const n = Number(pageId) || 0;
  return { embed: `f0b21${n}`, heading: `f0b22${n}`, wrap: `f0b23${n}` };
}
const embed = (templateId, id = IDS.embed) => ({ id, elType: 'widget', widgetType: 'template', settings: { template_id: String(templateId), _element_cache: 'no' }, elements: [] });
const heading = (title, id = IDS.heading) => ({ id, elType: 'widget', widgetType: 'heading', settings: { title, header_size: 'h2', _element_cache: 'no' }, elements: [] });

/**
 * One page's FAQ replaced by the loop, in the same place. `t` = { section, list } template ids. Returns { data, changes, problems }.
 * Already applied (the embed or the pilot's embed is there): unchanged, no problems.
 */
export function pageEdit(pg, data, t) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const own = idsFor(pg.pageId);
  let done = false;
  walk(out, (e) => {
    if (e.id === IDS.embed || e.id === own.embed || e.id === PILOT_IDS.embed) done = true;
  });
  if (done) return { data: out, changes, problems };
  if (pg.shape === 'cmp') {
    let parent = null;
    walk(out, (e, p) => {
      if (e.id === pg.widgetId) parent = p;
    });
    if (!parent) return problems.push(`no FAQ widget ${pg.widgetId}`), { data: out, changes, problems };
    const els = parent.elements;
    const at = els.findIndex((e) => e.id === pg.widgetId);
    const h = els.findIndex((e) => e.id === pg.headingId);
    if (h !== at - 1 || (els[h].settings || {}).title !== 'Questions') problems.push(`the "Questions" heading ${pg.headingId} is not straight before the FAQ widget`);
    if (!/class="ph-cmp-faq"/.test((els[at].settings || {}).html || '')) problems.push(`widget ${pg.widgetId} is not the page's FAQ`);
    if (problems.length) return { data: out, changes, problems };
    els.splice(h, 2, embed(t.section, own.embed));
    changes.push(`replace heading ${pg.headingId} and FAQ widget ${pg.widgetId} with the "${SECTION_TITLE}" template (${t.section})`);
  } else if (pg.shape === 'mount') {
    let m = null;
    walk(out, (e) => {
      const id = e.settings && e.settings._cssid;
      if (id && (id.value === pg.mount || id === pg.mount)) m = e;
    });
    if (!m) return problems.push(`no container with CSS ID ${pg.mount}`), { data: out, changes, problems };
    if ((m.elements || []).length) problems.push(`the ${pg.mount} container is not empty`);
    if (problems.length) return { data: out, changes, problems };
    // The container keeps its place and style; its CSS ID becomes ph-faq so the snippet has nothing left to fill.
    m.settings._cssid = typeof m.settings._cssid === 'object' ? { ...m.settings._cssid, value: 'ph-faq' } : 'ph-faq';
    m.editor_settings = { ...(m.editor_settings || {}), title: 'FAQ (the question bank, PH FAQ list)' };
    m.elements = [...(pg.heading ? [heading(pg.heading, own.heading)] : []), embed(t.list, own.embed)];
    changes.push(`container ${m.id} (${pg.mount}) -> ${pg.heading ? `h2 "${pg.heading}" and ` : ''}the "${LIST_TITLE}" template (${t.list})`);
  } else if (pg.shape === 'handbuilt') {
    let c = null;
    walk(out, (e) => {
      if (e.id === pg.container) c = e;
    });
    if (!c) return problems.push(`no container ${pg.container}`), { data: out, changes, problems };
    const h = c.elements.findIndex((e) => e.id === pg.headingId);
    if (h !== 0) return problems.push(`the FAQ heading ${pg.headingId} is not first in ${pg.container}`), { data: out, changes, problems };
    const removed = c.elements.slice(1).map((e) => e.id);
    c.elements = [c.elements[0], embed(t.list, own.embed)];
    changes.push(`container ${pg.container}: keep heading ${pg.headingId}, replace its ${removed.length} hand-built questions (${removed.join(', ')}) with the "${LIST_TITLE}" template (${t.list})`);
  } else if (pg.shape === 'appended') {
    out.push({
      id: own.wrap, elType: 'container', isInner: false,
      settings: { content_width: 'boxed', flex_direction: 'column', css_classes: 'ph-faq-appended', _element_id: 'questions', padding: { unit: 'px', top: '40', right: '20', bottom: '40', left: '20', isLinked: false } },
      elements: [heading(pg.heading, own.heading), embed(t.list, own.embed)],
    });
    changes.push(`append a container (#questions) with h2 "${pg.heading}" and the "${LIST_TITLE}" template (${t.list}) at the end, where the agent endpoint printed the FAQ`);
  } else problems.push(`unknown shape ${pg.shape}`);
  return { data: out, changes, problems };
}

/** What the loop prints for these entries ([{question, answer}] in order), statically: what a preview draft shows. */
export function staticLoopHtml(list) {
  const md = (a) => esc(a).replace(/\[([^\[\]]+)\]\(([^()\s]+)\)/g, '<a href="$2">$1</a>');
  return `<!-- Preview (ticket ${TICKET}): a static rendering of the FAQ loop's output; the live page prints it from the ph_faq entries. --><style>${loopCss()}</style><div class="ph-faq-loop">${list.map((e, i) => entryHtml(e.question, `<p>${md(e.answer)}</p>`, i + 1)).join('')}</div>`;
}

/** The preview copy's data: pageEdit() with each template embed replaced by an HTML widget holding the static rendering. */
export function previewData(pg, data, list) {
  const r = pageEdit(pg, data, { section: 0, list: 0 });
  if (r.problems.length) return r;
  const html = staticLoopHtml(list);
  walk(r.data, (e) => {
    if (e.widgetType === 'template' && e.id === idsFor(pg.pageId).embed) {
      e.widgetType = 'html';
      e.id = IDS.preview;
      e.settings = { html: (pg.shape === 'cmp' ? '<h2 class="elementor-heading-title">Questions</h2>' : '') + html };
    }
  });
  return r;
}

/** One moved page's live HTML against its planned entries: the loop's markup, one FAQPage equal to them, in order, no client loading. */
export function checkMovedPage(html, list) {
  const qa = list.map((e) => [e.question, plain(e.answer.replace(/\[([^\[\]]+)\]\(([^()\s]+)\)/g, '$1')).trim()]);
  const problems = [...checkLoopMarkup(html, list.length).problems];
  // Presence and order inside the loop only (loopQuestions()): a question may also be a heading elsewhere on the page.
  const looped = loopQuestions(html);
  const sections = answerQuestions(html); // answer-first sections (faq-answers.php): shown above the loop, not in it
  let last = -1;
  for (const [q] of qa) {
    if (sections.includes(plain(q).trim())) continue;
    const i = looped.indexOf(plain(q).trim());
    if (i === -1) problems.push(`question not in the FAQ loop: ${q}`);
    else if (i < last) problems.push(`question out of order: ${q}`);
    else last = i;
  }
  const fp = faqPages(html);
  if (fp.length !== 1) problems.push(`${fp.length} FAQPage blocks (exactly one expected)`);
  else if (JSON.stringify(fp[0].questions.map(([q]) => q)) !== JSON.stringify(qa.map(([q]) => q))) problems.push('the FAQPage questions do not equal the visible questions');
  for (const mk of ajaxMarkersIn(html)) problems.push(`client-side loading marker in the page: ${mk}`);
  // The old blocks by a class only they print: industry-faq.php's ph-ind-faq, phf-faq, and the PH Agent Endpoint's (snippet 10646
  // faq.php) question heading ph-faq-q. Not ph-faq-item: the loop's own Loop Item container carries that class (faq-entries.mjs
  // loopItemData), so the check failed the new FAQ itself on the home page (17 Dec 2026). Whole class names only.
  if (/class=["'](?:[^"']*\s)?(ph-ind-faq|phf-faq|ph-faq-q)(?=[\s"'])/.test(html.replace(/<style[\s\S]*?<\/style>/gi, ''))) problems.push('an old FAQ block is still in the page');
  return problems;
}

/**
 * A twin (?format=md) against the entries: each question exactly once as a "### " heading, or, for an answer-first section (its h2 in a
 * twin made from the page), once as a "## " heading. A page's own band may ask the same question as an "## " above the FAQ.
 */
export function checkTwin(md, list) {
  const n = (mark, q) => md.split('\n').filter((l) => l.trim() === `${mark} ${q}`).length;
  return list.filter((e) => n('###', e.question) !== 1 && !(n('###', e.question) === 0 && n('##', e.question) === 1)).map((e) => `twin: "${e.question}" not exactly once`);
}

/* ------------------------------------------------------------------ CLI */

const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
const dataOf = (doc) => JSON.parse(doc.meta._elementor_data || '[]');

async function templateId(title) {
  const found = await wp('GET', `/wp/v2/elementor_library?context=edit&status=publish&per_page=100&search=${encodeURIComponent(title)}`);
  const t = found.find((x) => x.title.raw === title);
  return t ? t.id : 0;
}

/** The list template, made or updated (the section and loop item come from faq-entries.mjs apply, the pilot). */
async function ensureList() {
  const item = await templateId(LOOP_ITEM_TITLE);
  const section = await templateId(SECTION_TITLE);
  if (!item || !section) throw Object.assign(new Error(`the "${LOOP_ITEM_TITLE}" and "${SECTION_TITLE}" templates are not on the site: run faq-entries.mjs apply first`), { cannot: true });
  const body = { title: LIST_TITLE, status: 'publish', meta: { _elementor_edit_mode: 'builder', _elementor_template_type: 'container', _elementor_data: JSON.stringify(listData(item)) } };
  const have = await templateId(LIST_TITLE);
  const r = await wp('POST', have ? `/wp/v2/elementor_library/${have}` : '/wp/v2/elementor_library', body);
  return { section, list: r.id };
}

const listFor = (p, pageId) => p.entries.filter((e) => e.ownerPageId === pageId);

async function checkLive(p, pages) {
  let fails = 0;
  for (const pg of pages) {
    const list = listFor(p, pg.pageId);
    // READS reads: the first render after a cache clear is uncached, later ones come from Elementor's caches (17 Dec 2026 01:17).
    const probs = [];
    for (let k = 1; k <= READS && !probs.length; k++) {
      const r = await fetchText(freshUrl(SITE + pg.path));
      if (r.status !== 200) return console.log(`COULD NOT CHECK ${pg.path}: HTTP ${r.status}`), worstCode(fails ? 1 : 0, 2);
      probs.push(...checkMovedPage(r.text, list).map((x) => (k > 1 ? `read ${k}: ${x}` : x)));
    }
    const md = await fetchText(freshUrl(SITE + pg.path) + '&format=md');
    if (md.status === 200) probs.push(...checkTwin(md.text, list));
    else probs.push(`twin: HTTP ${md.status}`);
    console.log(`${probs.length ? 'FAIL' : 'PASS'} ${pg.path} (${list.length} questions)`);
    probs.forEach((x) => console.log('  ! ' + x));
    if (probs.length) fails++;
  }
  const c = await wp('GET', '/ph-faq/v1/check');
  if (!c.ok) {
    console.log('FAIL ph-faq/v1/check: ' + JSON.stringify(c).slice(0, 300));
    fails++;
  }
  return fails ? 1 : 0;
}

async function main(argv) {
  const cmd = argv[0];
  const opt = (k) => (argv.indexOf(k) > -1 ? argv[argv.indexOf(k) + 1] : null);
  const p = plan();
  if (cmd === 'plan') {
    const probs = checkPlan(p);
    console.log(`${p.entries.length} FAQ questions on ${PAGES.length} pages; ${p.retired.length} retired (${p.retired.filter((r) => r.reason === 'merged').length} merged, ${p.retired.filter((r) => r.reason === 'key-facts').length} Key facts); ${p.entries.filter((e) => e.parentId).length} variants`);
    probs.forEach((x) => console.log('  ! ' + x));
    return probs.length ? 1 : 0;
  }
  if (cmd === 'log') {
    fs.writeFileSync(LOG_FILE, logMarkdown(p));
    console.log('wrote ' + path.relative(process.cwd(), LOG_FILE));
    return 0;
  }
  if (cmd === 'bank') {
    const out = JSON.stringify(bankWrites(p), null, 1);
    if (opt('--out')) fs.writeFileSync(opt('--out'), out);
    else console.log(out);
    return 0;
  }
  const pages = opt('--page') ? [pageOf(opt('--page'))].filter(Boolean) : PAGES;
  if (cmd === 'pages') {
    let bad = 0;
    for (const pg of pages) {
      const r = pageEdit(pg, dataOf(await readPage(pg.pageId)), { section: '<section>', list: '<list>' });
      console.log(`${pg.path} (${pg.pageId}, ${pg.shape}):`);
      r.changes.forEach((c) => console.log('  - ' + c));
      r.problems.forEach((c) => console.log('  ! ' + c));
      if (!r.changes.length && !r.problems.length) console.log('  already moved');
      bad += r.problems.length;
    }
    return bad ? 1 : 0;
  }
  if (cmd === 'preview') {
    const ticket = opt('--ticket') || TICKET;
    const old = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
    for (const d of old.filter((d) => d.title.raw.endsWith(`(preview ${ticket})`))) await wp('DELETE', `/wp/v2/pages/${d.id}`);
    const made = [];
    for (const pg of pages) {
      const page = await readPage(pg.pageId);
      const r = previewData(pg, dataOf(page), listFor(p, pg.pageId));
      if (r.problems.length) {
        console.log(`! ${pg.path}: ${r.problems.join('; ')}`);
        continue;
      }
      const m = page.meta || {};
      const d = await wp('POST', '/wp/v2/pages', {
        title: `${page.title.raw} (preview ${ticket})`, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed',
        meta: { _elementor_edit_mode: 'builder', _elementor_template_type: m._elementor_template_type || 'wp-page', _elementor_version: m._elementor_version, _elementor_page_settings: m._elementor_page_settings, _elementor_data: JSON.stringify(r.data) },
      });
      made.push({ pageId: pg.pageId, path: pg.path, draftId: d.id, title: page.title.raw });
      console.log(`${pg.path}: draft ${d.id}`);
    }
    if (opt('--json')) fs.writeFileSync(opt('--json'), JSON.stringify(made, null, 1));
    return 0;
  }
  if (cmd === 'apply') {
    const dir = opt('--snapshots');
    if (!dir) throw new Error('apply needs --snapshots <dir>');
    fs.mkdirSync(dir, { recursive: true });
    const t = await ensureList();
    let prev = null;
    let worst = 0;
    for (const pg of pages) {
      const want = listFor(p, pg.pageId);
      const have = (await wp('GET', `/ph-faq/v1/entries?owner_page_id=${pg.pageId}`)).filter((e) => e.status === 'publish');
      // An added question's bank id is the bank's own (bankWrites), so it is matched by question and order.
      const same = have.length === want.length && want.every((w) => have.some((h) => (w.added || h.bank_id === w.id) && h.question === w.question && Number(h.order) === w.order));
      if (!same) {
        console.log(`! ${pg.path}: refused: its ph_faq entries are not the planned ${want.length} (found ${have.length}); write the bank plan and let the sync push the page first`);
        return 1;
      }
      const page = await readPage(pg.pageId);
      fs.writeFileSync(path.join(dir, `page-${pg.pageId}.json`), JSON.stringify({ id: pg.pageId, modified_gmt: page.modified_gmt, _elementor_data: page.meta._elementor_data }));
      const r = pageEdit(pg, dataOf(page), t);
      if (r.problems.length) return r.problems.forEach((x) => console.log(`! ${pg.path}: ${x}`)), 1;
      r.changes.forEach((c) => console.log(`  ${pg.path}: ${c}`));
      if (r.changes.length) await wp('POST', `/wp/v2/pages/${pg.pageId}`, { meta: { _elementor_data: JSON.stringify(r.data) } });
      worst = worstCode(worst, (await clearElementorCache()).code);
      // Every page has been rendered since the cache clear; the page moved before this one must still print its own entries, not this
      // page's (17 Dec 2026: a shared template's cache gave every page the first-rendered page's questions, unseen page by page).
      const rc = await checkLive(p, prev ? [pg, prev] : [pg]);
      if (rc !== 0) {
        console.log(`  ${pg.path}: check failed: restoring the page from its snapshot`);
        await wp('POST', `/wp/v2/pages/${pg.pageId}`, { meta: { _elementor_data: page.meta._elementor_data } });
        await clearElementorCache();
        return 1;
      }
      prev = pg;
    }
    return worst;
  }
  if (cmd === 'check') return checkLive(p, pages);
  console.log('usage: faq-migration.mjs plan | log | bank [--out f] | pages [--page id] | preview --ticket id [--page id] [--json f] | apply (--page id | --all) --snapshots dir | check [--page id]');
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('faq-migration: ' + e.message);
      process.exit(e.cannot || e.status === 404 ? 2 : 1);
    }
  );
}
