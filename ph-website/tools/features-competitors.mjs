#!/usr/bin/env node
// No feature or industry page names a competitor (ticket q7L6Cy5Gm5tngSw6Ri1B, 29 Dec 2026; ph-website/README.md -> "Competitors are named on
// their own comparison pages only"). A question, table or section that names one belongs on that competitor's /<competitor>-alternative/ page.
//
//   node ph-website/tools/features-competitors.mjs check                   the snippet files and questions behind those pages
//   node ph-website/tools/features-competitors.mjs check --public          the live pages: text, page source, FAQPage, twin and /llms.txt line (reads only)
//   node ph-website/tools/features-competitors.mjs check --url "/digital-signage/=<file>"   one saved page instead of the live one
//
// Allowed: the one line of links "Comparing platforms? See Personalisation Hub vs ..." (comparison.php) on LINK_LINE pages.
// The competitors and their pages are the Answer Engine's own list (RIVAL_PAGES), which refuses such a question too.
// Exit 0 pass, 1 a competitor is named, 2 could not check. Nothing here writes.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RIVAL_PAGES, rivalPageProblem, rivalsIn } from '../../backlog-tracker/public/js/site-questions-core.js';
import { fetchText, freshUrl } from './faq-entries.mjs';
import { FEATURES, INDUSTRY_WORDS, repoQuestions } from './features-industry-questions.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SNIPPETS = path.join(here, '..', 'snippets');
const SITE = 'https://personalisationhub.com';
export const INDUSTRIES = [...Object.keys(INDUSTRY_WORDS), 'retail-media'].map((k) => `/industries/${k}/`);
export const PAGES = [...Object.keys(FEATURES), ...INDUSTRIES];
/** The pages that carry the line of links to the comparison pages (Requirements F4.2). */
export const LINK_LINE = ['/industries/retail-media/', '/run-your-own-rmn/', '/white-label-retail-media-platform/'];
/** The files that hold the words of those pages. Their comments may name a competitor, their text may not. */
export const FILES = ['signage-answers.php', 'signage-angles.php', 'connected.php', 'operator-content.php', 'industry-answers.php', 'industry-faq.php'].map((f) => `ph-industry-enhancements/${f}`).concat('ph-agent-endpoint/faq-data.php');

/** The competitors a text names. One that pages also name as a system we connect to (Salesforce) counts in a question only, which the Answer Engine refuses. */
const names = (text) => rivalsIn(text).filter((v) => !v.integration).map((v) => v.name);
/** Text with the addresses of the comparison pages taken out: a link's address alone names nobody to a reader. */
const noPaths = (text) => RIVAL_PAGES.reduce((t, v) => t.split(v.page).join(' '), String(text)).replace(/\/(?:onq-vs-broadsign|criteo-alternative|dynamic-yield-vs-salesforce-personalization)\//g, ' ');

/** A PHP file's text without its comments. */
export const code = (file) => execFileSync('php', ['-w', file], { encoding: 'utf8' });
export function fileProblems(file, text = code(path.join(SNIPPETS, file))) {
  const n = names(noPaths(text));
  return n.length ? [`${file} names ${n.join(', ')}`] : [];
}
/** The questions the repo holds for a features page. */
export const questionProblems = (list) => list.map((q) => [q, rivalPageProblem({ question: q.question, answer: noPaths(q.text), ownerPath: q.page })]).filter(([, why]) => why).map(([q, why]) => `${q.page}: "${q.question}" (${q.where}): ${why}`);

/** The line of links to the comparison pages, whole, to the end of its paragraph or line. */
const LINE = /Comparing platforms\?\s+See\s+(?:<a\b[^>]*>|\[)Personalisation Hub vs(?:(?!<\/p>|\n)[\s\S]){0,1500}/g;
/** What is wrong with one served page: the text, attributes, JSON-LD and comments of its source, its twin and its /llms.txt line. */
export function servedProblems(page, html, md = '', llms = '') {
  const line = llms.split('\n').filter((l) => l.includes(`](${SITE}${page})`) || l.includes(`](${SITE}${page}?format=md)`)).join('\n');
  const out = [];
  for (const [where, text] of [['page', html], ['twin', md], ['/llms.txt line', line]]) {
    let t = String(text);
    if (LINK_LINE.includes(page) && where !== '/llms.txt line') {
      const lines = t.match(LINE) || [];
      if (lines.length > 1) out.push(`${page}: the line of links is there ${lines.length} times (${where})`);
      t = t.replace(LINE, ' ');
    }
    // A competitor's domain is one word ("fusionsignage"), so it is looked for as well.
    const squeezed = /fusionsignage|onqdigital|optisigns\.com|yodeck\.com|screencloud\.com|broadsign\.com|engagis\.com/i.exec(t);
    const n = names(noPaths(t));
    if (n.length || squeezed) out.push(`${page}: the ${where} names ${n.join(', ') || squeezed[0]}`);
  }
  return out;
}

async function main(argv) {
  if (argv[0] !== 'check') {
    console.error('usage: features-competitors.mjs check [--public | --url "<page>=<file>"]');
    return 2;
  }
  let problems;
  let seen;
  if (argv.includes('--url')) {
    const [page, file] = String(argv[argv.indexOf('--url') + 1]).split(/=(.*)/s);
    problems = servedProblems(page, fs.readFileSync(file, 'utf8'));
    seen = file;
  } else if (argv.includes('--public')) {
    const llms = await fetchText(freshUrl(SITE + '/llms.txt'));
    if (llms.status !== 200) return console.error(`COULD NOT CHECK /llms.txt: HTTP ${llms.status}`), 2;
    problems = [];
    for (let i = 0; i < PAGES.length; i += 6) {
      const got = await Promise.all(PAGES.slice(i, i + 6).map(async (page) => [page, await fetchText(freshUrl(SITE + page)), await fetchText(freshUrl(SITE + page) + '&format=md')]));
      for (const [page, html, md] of got) {
        if (html.status !== 200 || md.status !== 200) return console.error(`COULD NOT CHECK ${page}: HTTP ${html.status}, twin ${md.status}`), 2;
        problems.push(...servedProblems(page, html.text, md.text, llms.text));
      }
    }
    seen = `${PAGES.length} live pages`;
  } else {
    const list = repoQuestions();
    problems = [...FILES.flatMap((f) => fileProblems(f)), ...questionProblems(list)];
    seen = `${FILES.length} files and ${list.length} questions in the repo`;
  }
  problems.forEach((p) => console.log('  ! ' + p));
  console.log(`${problems.length ? 'FAIL' : 'PASS'}: ${seen}, ${problems.length} problem(s)`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('features-competitors: ' + e.message);
      process.exit(2);
    }
  );
}
