#!/usr/bin/env node
// Features pages hold no question about one industry (ticket PxgoOzIQBmniZYthvrew, 25 Dec 2026; ph-website/README.md -> "Industry questions
// sit on their industry page"). The pages, the words that name an industry, the rule, and three commands:
//
//   node ph-website/tools/features-industry-questions.mjs check                     every question and answer section the repo holds for a features page
//   node ph-website/tools/features-industry-questions.mjs check --public            the live features pages: question headings, FAQPage, twin (reads only)
//   node ph-website/tools/features-industry-questions.mjs check --entries <file>    list_site_questions saved as JSON: owner pages, industry tags, words
//   node ph-website/tools/features-industry-questions.mjs preview --ticket <id>     a draft copy of /run-your-own-rmn/ with the reworded question
//
// Exit 0 pass, 1 a question about one industry (or a tag) on a features page, 2 could not check. Nothing here writes a live page.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wp, fetchText, freshUrl, faqPages, entryHtml, loopCss, plain, loopQuestions, answerQuestions } from './faq-entries.mjs';
import { idsFor } from './faq-migration.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';

/** Every features page. A new one is added here; the test compares the list with ai_feature_pages() and the pages the other snippets print. */
export const FEATURES = {
  '/': 2389,
  '/digital-signage/': 7020,
  '/personalisation/': 3566,
  '/retail-queue-management/': 2711,
  '/retail-appointment-bookings/': 3035,
  '/store-sites/': 3477,
  '/connected-retail-experiences/': 11056,
  '/localisation-geo-targeting/': 3973,
  '/ai-agents/': 6254,
  '/run-your-own-rmn/': 10785,
  '/white-label-retail-media-platform/': 3266,
  '/digital-signage-loyalty-pos-data/': 11916,
  '/self-hosted-digital-signage/': 11917,
  '/amazon-signage/': 8877,
};

/**
 * The words that name an industry, by its page. Retail Media has no list: it is what two features pages are about, for any kind of store.
 * "Convenience", "branch" and "bank" alone are everyday words, so only the uses that mean the industry are here.
 */
export const INDUSTRY_WORDS = {
  grocery: ['supermarkets?', 'grocers?', 'grocery', 'groceries', 'deli'],
  convenience: ['convenience (?:stores?|chains?|retail(?:ers?)?)', 'fuel', 'forecourts?', 'petrol', '(?:gas|petrol|service) stations?', 'pump'],
  pharmacy: ['pharmac(?:y|ies|ists?)', 'chemists?', 'prescriptions?', 'dispensar(?:y|ies)'],
  telco: ['telcos?', 'telecoms?', 'telecommunications', 'handsets?', 'phone (?:plans?|shops?|stores?)'],
  hospitality: ['pubs?', 'hospitality', 'hotels?', 'guests?'],
  fashion: ['fashion', 'apparel', 'clothing', 'department stores?', 'fitting rooms?'],
  qsr: ['quick[- ]service', 'QSRs?', 'fast food', 'restaurants?', 'drive[- ]th(?:ru|rough)'],
  banking: ['banks', 'banking', 'bank branch(?:es)?', 'home loans?', 'mortgages?'],
};
/**
 * "Venue" reads as pubs and venues in a question, so it counts there. In an answer it is retail media's word for any place with a screen, and on
 * /run-your-own-rmn/ it is the page's word for any place that joins a network (a golf club, a car dealership, a grocer), so it does not count.
 */
export const QUESTION_WORDS = { hospitality: ['venues?'] };
export const VENUE_IS_ANY_PLACE = ['/run-your-own-rmn/'];

const names = (words, text) => new RegExp(`\\b(?:${words.join('|')})\\b`, 'i').test(String(text));
/** The industries a text names. */
export const industriesIn = (text) => Object.keys(INDUSTRY_WORDS).filter((k) => names(INDUSTRY_WORDS[k], text));
/** The industries a question on this page asks about. */
export const industriesAsked = (question, page) => Object.keys(INDUSTRY_WORDS).filter((k) => names([...INDUSTRY_WORDS[k], ...(VENUE_IS_ANY_PLACE.includes(page) ? [] : QUESTION_WORDS[k] || [])], question));

/**
 * What is wrong with one question on a features page. The question may name no industry; its answer (with its points and table) may give
 * examples from several, but an answer that names exactly one is that industry's.
 */
export function questionProblem({ page, question, text = '' }) {
  const q = industriesAsked(question, page);
  if (q.length) return `${page}: "${question}" asks about ${q.join(', ')}: it belongs on /industries/${q[0]}/`;
  const a = industriesIn(text);
  return a.length === 1 ? `${page}: the answer to "${question}" is about ${a[0]} only: it belongs on /industries/${a[0]}/` : '';
}

/** Every question the repo holds for a features page: [{page, where, question, text}]. The import records of 16 Dec 2026 are history and are left out. */
export function repoQuestions() {
  const dir = path.join(here, '..', 'snippets');
  // A PHP warning means a list was not read as it is written: stop, never pass on fewer questions.
  const php = `namespace AngieSnippets\\PhIndustryEnhancements_10063;
    \\set_error_handler(function($n,$m){\\fwrite(STDERR,$m);exit(3);});
    foreach(array('ABSPATH'=>'/','OBJECT'=>'OBJECT','PH_SA_TEST'=>1,'PH_CMP_TEST'=>1,'PH_CX_TEST'=>1,'PH_OPERATOR_TEST'=>1) as $k=>$v){\\define($k,$v);}
    $d=${JSON.stringify(dir)};foreach(array('comparison','alternatives','signage-angles','signage-answers','connected','operator-content') as $f){require_once $d.'/ph-industry-enhancements/'.$f.'.php';}
    $o=array();$add=function($p,$w,$q,$t)use(&$o){$o[]=array('page'=>$p,'where'=>$w,'question'=>$q,'text'=>$t);};
    $flat=function($x){$s=array();\\array_walk_recursive($x,function($v)use(&$s){$s[]=\\is_scalar($v)?(string)$v:'';});return \\implode(' ',$s);};
    foreach(sa_content() as $s){$add('/digital-signage/','signage-answers.php',$s['question'],$flat(array($s['answer'],$s['check']??array(),$s['points']??array(),$s['cols']??array(),$s['rows']??array())));}
    foreach(cx_content()['faq'] as $q){$add('/connected-retail-experiences/','connected.php',$q[0],$q[1]);}
    foreach(operator_faq() as $q){$add('/run-your-own-rmn/','operator-content.php',$q[0],$q[1]);}
    foreach(siga_pages() as $slug=>$p){foreach($p['sections'] as $s){$add("/$slug/",'signage-angles.php',$s['h2'],$flat($s['items']));}}
    foreach(require $d.'/ph-agent-endpoint/faq-data.php' as $id=>$p){foreach($p['questions'] as $q){$add($id,'faq-data.php',$q['q'],$q['a'].' '.$q['d']);}}
    echo \\json_encode($o);`;
  const byId = Object.fromEntries(Object.entries(FEATURES).map(([p, id]) => [id, p]));
  const out = JSON.parse(execFileSync('php', ['-r', php], { encoding: 'utf8' })).map((q) => ({ ...q, page: byId[q.page] || q.page }));
  for (const f of fs.readdirSync(path.join(here, '..', 'data')).filter((x) => /-questions?\.json$/.test(x))) {
    const d = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', f), 'utf8'));
    for (const q of d.questions || [d]) if (q.ownerPath in FEATURES) out.push({ page: q.ownerPath, where: f, question: q.question, text: q.answer, industry: q.industry });
  }
  return out;
}

/** The Answer Engine's entries (list_site_questions): a features page owns no entry tagged with, or about, one industry. */
export function entryProblems(list) {
  const out = [];
  for (const e of list) {
    if (e.status === 'retired' || !(e.ownerPath in FEATURES)) continue;
    if (e.industry && e.industry !== 'all-industries') out.push(`${e.ownerPath}: ${e.id} is tagged ${e.industry}`);
    const now = e.waiting || e; // a change that waits for its fact check is what the page will say
    const p = questionProblem({ page: e.ownerPath, question: now.question, text: now.answer });
    if (p) out.push(`${p} (${e.id})`);
  }
  return out;
}

/** A served features page: no question heading, FAQ question or FAQPage name is about one industry; at most one FAQPage; the twin has its questions. */
export function servedProblems(page, html, md) {
  const body = String(html).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  const heads = [...body.matchAll(/<(h[1-6]|summary)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => plain(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
  const fp = faqPages(String(html));
  const asked = fp.flatMap((f) => f.questions.map(([q]) => plain(q).trim()));
  const twin = [...String(md).matchAll(/^#{1,6} (.*\?)\s*$/gm)].map((m) => m[1].trim());
  const out = [...new Set([...heads.filter((h) => h.endsWith('?')), ...asked, ...twin])].map((question) => questionProblem({ page, question })).filter(Boolean);
  if (fp.length > 1) out.push(`${page}: ${fp.length} FAQPage blocks`);
  const listed = [...loopQuestions(html), ...answerQuestions(html)];
  // A question the page has as a section of its own (signage-answers.php) is in the FAQPage and not in the FAQ list (sa_asked()).
  const shown = [...listed, ...asked.filter((q) => !listed.includes(q) && heads.includes(q))];
  if (shown.length && (fp.length !== 1 || JSON.stringify([...shown].sort()) !== JSON.stringify([...asked].sort()))) out.push(`${page}: the FAQPage is not the questions the page shows`);
  const fold = (s) => plain(s).replace(/[\u2018\u2019]/g, "'").trim();
  for (const n of asked) if (!twin.some((t) => fold(t) === fold(n))) out.push(`${page}: the twin lacks "${n}"`);
  return out;
}

/* ------------------------------------------------------------------ the /run-your-own-rmn/ preview */

export const RMN = { id: 10785, path: '/run-your-own-rmn/', bankId: 'run-your-own-rmn-04', was: "What's in it for the venues?", now: "What's in it for the stores and sites that join my network?" };

/** The preview copy's data: the FAQ loop's embed replaced by what the loop prints for these entries (a draft has no entries of its own). */
export function rmnPreview(data, entries) {
  const out = JSON.parse(JSON.stringify(data));
  const problems = [];
  const mine = entries.filter((e) => e.bank_id === RMN.bankId);
  if (mine.length !== 1 || ![RMN.was, RMN.now].includes(plain(mine[0].question).trim())) problems.push(`${RMN.bankId} is not on the page with the question this ticket changes`);
  const list = entries.map((e) => (e.bank_id === RMN.bankId ? { ...e, question: RMN.now } : e));
  const html = `<!-- Preview: a static rendering of the FAQ loop; the live page prints it from the ph_faq entries. --><style>${loopCss()}</style><div class="ph-faq-loop">${list.map((e) => entryHtml(plain(e.question), e.answer_html, e.order)).join('')}</div>`;
  let n = 0;
  const walk = (els) => {
    for (const e of els || []) {
      if (e.id === idsFor(RMN.id).embed) {
        Object.assign(e, { widgetType: 'html', settings: { html } });
        n++;
      }
      walk(e.elements);
    }
  };
  walk(out);
  if (n !== 1) problems.push(`the FAQ list is on the page ${n} times (once expected)`);
  return { data: out, problems };
}

async function preview(ticket) {
  const page = await wp('GET', `/wp/v2/pages/${RMN.id}?context=edit`);
  const entries = (await wp('GET', `/ph-faq/v1/entries?owner_page_id=${RMN.id}`)).filter((e) => e.status === 'publish').sort((a, b) => a.order - b.order);
  const { data, problems } = rmnPreview(JSON.parse(page.meta._elementor_data || '[]'), entries);
  problems.forEach((p) => console.log('  ! ' + p));
  if (problems.length) return 1;
  const title = `${page.title.raw} (preview ${ticket})`;
  // Only a draft with this exact preview title is ever moved to the trash.
  const olds = (await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`)).filter((p) => p.title.raw === title && p.status === 'draft');
  const meta = { _elementor_data: JSON.stringify(data) };
  for (const [k, v] of Object.entries(page.meta)) if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta });
  const back = await wp('GET', `/wp/v2/pages/${made.id}?context=edit`);
  const ok = back.status === 'draft' && back.comment_status === 'closed' && back.meta._elementor_data === JSON.stringify(data);
  console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${ok ? 'equal to the edited copy' : 'DIFFERS'}; ${SITE}/?page_id=${made.id}&preview=true`);
  if (ok) for (const o of olds) await wp('DELETE', `/wp/v2/pages/${o.id}`);
  return ok ? 0 : 1;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] || '' : '');
  if (cmd === 'preview' && arg('--ticket')) return preview(arg('--ticket'));
  if (cmd !== 'check') {
    console.error('usage: features-industry-questions.mjs check [--public | --entries <file>] | preview --ticket <id>');
    return 2;
  }
  let problems = [];
  let seen = '';
  if (argv.includes('--entries')) {
    const list = JSON.parse(fs.readFileSync(arg('--entries'), 'utf8')).questions;
    problems = entryProblems(list);
    seen = `${list.filter((e) => e.ownerPath in FEATURES).length} Answer Engine entries`;
  } else if (argv.includes('--public')) {
    for (const page of Object.keys(FEATURES)) {
      const html = await fetchText(freshUrl(SITE + page));
      const md = await fetchText(freshUrl(SITE + page) + '&format=md');
      if (html.status !== 200 || md.status !== 200) return console.error(`COULD NOT CHECK ${page}: HTTP ${html.status}, twin ${md.status}`), 2;
      problems.push(...servedProblems(page, html.text, md.text));
    }
    seen = `${Object.keys(FEATURES).length} live pages`;
  } else {
    const list = repoQuestions();
    problems = list.map(questionProblem).filter(Boolean);
    seen = `${list.length} questions in the repo`;
  }
  problems.forEach((p) => console.log('  ! ' + p));
  console.log(`${problems.length ? 'FAIL' : 'PASS'}: ${seen}, ${problems.length} problem(s)`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('features-industry-questions: ' + e.message);
      process.exit(2);
    }
  );
}
