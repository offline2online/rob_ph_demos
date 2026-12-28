#!/usr/bin/env node
// Answer-first sections from the question bank (22 Dec 2026, ticket LfaRMA7R22tpixAwyTDK): the empty Elementor container with CSS ID
// ph-answers on /industries/retail-media/ (9971), /white-label-retail-media-platform/ (3266), /industries/pharmacy/ (9893), the 2027
// guide /best-retail-media-platforms/ (11270, scheduled for 1 January 2027), /industries/grocery/ (9986), /industries/convenience/ (9845),
// /onq-digital-alternative/ (11200) and /best-digital-signage-software-for-retail/ (11929), straight before the page's FAQ.
// snippets/ph-industry-enhancements/faq-answers.php fills it from the page's published question bank entries that are written as a direct
// answer plus steps. ph-website/README.md -> "Answer-first sections from the question bank: retail media capability answers".
//
//   node ph-website/tools/answer-sections.mjs plan                        what would change on the live pages (reads only)
//   node ph-website/tools/answer-sections.mjs preview --ticket <id> --entries <file>   a draft copy of each page showing the page's
//        questions as the bank will show them once approved (<file>: list_site_questions saved as JSON; waiting text wins over live)
//   node ph-website/tools/answer-sections.mjs apply --snapshots <dir>     DEPLOY ONLY: snapshot each live page, then add the container
//   node ph-website/tools/answer-sections.mjs check [--expect <bank id,...>]   the live pages against their published entries (exit 0 / 1);
//        --expect also fails when one of these entries is not showing as a section yet
//        a page that is scheduled, or whose FAQ is not the question bank's yet (the guide until its FAQ moves), is checked for the container only
//   --pages <id,...>  with plan, preview, apply or check: these pages only
//   node ph-website/tools/answer-sections.mjs clean --ticket <id>         trash the ticket's preview drafts (never a published page)
//
// Everything goes over the WordPress REST API as ph-mcp (PH_WP_MCP_AUTH, never printed). The edit is made on the page's own current
// data and is idempotent; no question or answer text is kept here.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { wp, fetchText, freshUrl, entryHtml, loopCss, plain, faqPages, loopQuestions, answerQuestions, READS } from './faq-entries.mjs';
import { clearElementorCache, worstCode } from './elementor-cache.mjs';
import { checkTwin } from './faq-migration.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
const SNIPPET = path.join(here, '..', 'snippets', 'ph-industry-enhancements', 'faq-answers.php');
export const TICKET = 'LfaRMA7R22tpixAwyTDK';
export const MOUNT_ID = 'ph-answers';
/**
 * `embed`: the FAQ list's Template widget on the page (faq-migration.mjs idsFor()); the container goes before the band that holds it.
 * `inside`: the page is one container (the guide), so the mount goes inside it, straight before the FAQ's own elements: `before` is its
 * "Questions" heading until the FAQ moves to the question bank, `embed` after that. A page built with the FAQ list has no `before`.
 */
export const PAGES = [
  { pageId: 9971, path: '/industries/retail-media/', name: 'Retail Media', embed: 'f0b219971', mount: 'a1f0c001' },
  { pageId: 3266, path: '/white-label-retail-media-platform/', name: 'White Label Retail Media Platform', embed: 'f0b213266', mount: 'a1f0c002' },
  { pageId: 9893, path: '/industries/pharmacy/', name: 'Pharmacy', embed: 'f0b219893', mount: 'a1f0c003' },
  { pageId: 11270, path: '/best-retail-media-platforms/', name: 'Best retail media platforms (2027 guide)', embed: 'f0b2111270', before: 'b7d0a17', inside: true, mount: 'a1f0c004' },
  { pageId: 9986, path: '/industries/grocery/', name: 'Grocery & Supermarkets', embed: 'f0b219986', mount: 'a1f0c005' },
  { pageId: 9845, path: '/industries/convenience/', name: 'Fuel & Convenience', embed: 'f0b219845', mount: 'a1f0c006' },
  { pageId: 11200, path: '/onq-digital-alternative/', name: 'onQ Digital alternatives', embed: 'f0b2111200', inside: true, mount: 'a1f0c007' },
  { pageId: 11929, path: '/best-digital-signage-software-for-retail/', name: 'Best digital signage software for retail', embed: 'e2b4015', inside: true, mount: 'a1f0c008' }, // the tool that built it gave the widget its id
];

export const clone = (x) => JSON.parse(JSON.stringify(x));
export function walk(els, fn) {
  for (const e of els || []) {
    fn(e);
    walk(e.elements, fn);
  }
}
const holds = (el, id) => {
  let found = false;
  walk([el], (e) => (found = found || e.id === id));
  return found;
};
const cssId = (e) => (e.settings && e.settings._cssid && e.settings._cssid.value) || '';

/** The empty container: full width, no padding or margin, so it takes no space until the snippet fills it. */
export function mountElement(id) {
  const cls = `e-${id}-0001`;
  const px = (size) => ({ $$type: 'size', value: { size, unit: 'px' } });
  const zero = { $$type: 'dimensions', value: { 'block-start': px(0), 'block-end': px(0), 'inline-start': px(0), 'inline-end': px(0) } };
  return {
    id, elType: 'e-flexbox',
    settings: { classes: { $$type: 'classes', value: [cls] }, _cssid: { $$type: 'string', value: MOUNT_ID } },
    elements: [], isInner: false,
    styles: { [cls]: { id: cls, label: 'local', type: 'class', variants: [{ meta: { breakpoint: 'desktop', state: null }, props: { width: { $$type: 'size', value: { size: 100, unit: '%' } }, padding: zero, display: { $$type: 'string', value: 'block' } }, custom_css: null }] } },
    editor_settings: { title: 'Answer-first sections (rendered by code from the question bank: ph-answers)' }, version: '0.0',
  };
}

/** The page's data with the container straight before its FAQ band: { data, changes, problems }. A page that has it is left as it is. */
export function pageEdit(pg, data) {
  const out = clone(data);
  let have = 0;
  walk(out, (e) => (have += cssId(e) === MOUNT_ID ? 1 : 0));
  if (have > 1) return { data: out, changes: [], problems: [`${have} ${MOUNT_ID} containers (one expected)`] };
  if (have === 1) return { data: out, changes: [], problems: [] };
  const at = pg.inside ? -1 : out.findIndex((e) => holds(e, pg.embed));
  if (pg.inside) {
    const spots = [];
    walk([{ elements: out }], (e) => (e.elements || []).forEach((x, i) => [pg.before, pg.embed].filter(Boolean).includes(x.id) && spots.push([e.elements, i])));
    if (spots.length !== 1) return { data: out, changes: [], problems: [`expected one FAQ (${[pg.before, pg.embed].filter(Boolean).join(' or ')}) on the page, found ${spots.length}`] };
    const [els, i] = spots[0];
    els.splice(i, 0, mountElement(pg.mount));
    return { data: out, changes: [`add the empty container #${MOUNT_ID} (${pg.mount}) before ${els[i + 1].id}`], problems: [] };
  }
  if (at < 0) return { data: out, changes: [], problems: [`no FAQ list (widget ${pg.embed}) on the page: its FAQ has moved or changed`] };
  out.splice(at, 0, mountElement(pg.mount));
  return { data: out, changes: [`add the empty container #${MOUNT_ID} (${pg.mount}) before the FAQ band ${out[at + 1].id}`], problems: [] };
}

/** A page's questions as the bank will show them: [{id, question, answer, order}], the waiting text where there is one, retired ones left out. */
export function bankEntries(list, pagePath) {
  return list
    .filter((q) => q.ownerPath === pagePath && q.status !== 'retired' && !(q.waiting && (q.waiting.retire || q.waiting.offPage)))
    .sort((a, b) => a.order - b.order)
    .map((q) => ({ id: q.id, order: q.order, question: (q.waiting && q.waiting.question) || q.question, answer: (q.waiting && q.waiting.answer) || q.answer }));
}

/** The snippet's own rendering of entries ([{question, answer, order}]): { sections, css, inLoop: [{question, html, order}] }. */
export function render(entries) {
  const php = `define('ABSPATH','/');define('PH_FAQ_TEST',1);require ${JSON.stringify(path.join(path.dirname(SNIPPET), 'faq-entries.php'))};require ${JSON.stringify(SNIPPET)};
    $n='AngieSnippets\\\\PhIndustryEnhancements_10063\\\\';$in=json_decode(stream_get_contents(STDIN),true);$rows=array();$loop=array();
    foreach($in as $e){$h=($n.'faq_answer_html')($e['answer']);$rows[]=array($e['question'],$h,$e['order'],0);if(!($n.'faq_is_section')($h)){$loop[]=array('question'=>$e['question'],'html'=>$h,'order'=>$e['order']);}}
    echo json_encode(array('sections'=>($n.'faq_sections_html')($rows),'css'=>constant($n.'FAQ_ANSWERS_CSS'),'inLoop'=>$loop));`;
  return JSON.parse(execFileSync('php', ['-r', php], { input: JSON.stringify(entries), encoding: 'utf8' }));
}

/** The preview copy's data: pageEdit() with the container and the FAQ list each holding a static rendering (a draft has no entries of its own). */
export function previewData(pg, data, entries) {
  const r = pageEdit(pg, data);
  if (r.problems.length) return r;
  const x = render(entries);
  const html = (id, h) => ({ id, elType: 'widget', widgetType: 'html', settings: { html: h }, elements: [] });
  const note = `<!-- Preview: a static rendering; the live page prints this from the question bank's published entries. -->`;
  walk(r.data, (e) => {
    if (cssId(e) === MOUNT_ID) e.elements = [html('a1f0c0e1', `${note}<style>${x.css}</style>${x.sections}`)];
    if (e.id === pg.embed) Object.assign(e, html('a1f0c0e2', `${note}<style>${loopCss()}</style><div class="ph-faq-loop">${x.inLoop.map((q) => entryHtml(q.question, q.html, q.order)).join('')}</div>`));
  });
  return r;
}

/** An entry's stored answer as the FAQPage gives it: faq_answer_text() in faq-entries.php (paragraphs joined by a space, tags dropped). */
export const answerText = (html) => plain(String(html).replace(/<\/p>\s*<p[^>]*>/gi, ' ').replace(/<[^>]+>/g, '')).trim();

/**
 * One live page against its published entries (the sync view: question, answer_html, order, bank_id). A question is on the page once: a
 * section when its answer has steps, else in the FAQ loop; the FAQPage holds them all in order. `expect`: bank ids that must be sections.
 */
export function checkPage(html, entries, expect = []) {
  const problems = [];
  const isSection = (e) => ((e.answer_html || '').match(/<p[^>]*>\s*(?:\d{1,2}\.|-)\s+\S/g) || []).length > 1;
  const want = [...entries].sort((a, b) => a.order - b.order);
  const text = (s) => plain(s).trim();
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const secs = answerQuestions(html);
  const loop = loopQuestions(html);
  if (!new RegExp(`\\sid=["']${MOUNT_ID}["']`).test(html)) problems.push(`no #${MOUNT_ID} container on the page`);
  if (!same(secs, want.filter(isSection).map((e) => text(e.question)))) problems.push(`the sections are not the entries with steps: ${JSON.stringify(secs)}`);
  if (!same(loop, want.filter((e) => !isSection(e)).map((e) => text(e.question)))) problems.push(`the FAQ list is not the other ${want.filter((e) => !isSection(e)).length} entries in order (${loop.length} shown)`);
  const fp = faqPages(html);
  if (!want.length) {
    if (fp.length) problems.push(`${fp.length} FAQPage blocks on a page with no published question`);
  } else if (fp.length !== 1) problems.push(`${fp.length} FAQPage blocks (exactly one expected)`);
  else if (!same(fp[0].questions.map(([q, a]) => [plain(q).trim(), plain(a).trim()]), want.map((e) => [text(e.question), answerText(e.answer_html)]))) problems.push('the FAQPage does not equal the published entries');
  for (const id of expect) {
    const e = want.find((w) => w.bank_id === id);
    if (!e) problems.push(`${id} is not published on the page`);
    else if (!isSection(e)) problems.push(`${id} is published without its steps (the approved text has not been synced)`);
  }
  return problems;
}

/** The twin (?format=md) carries each question once as a heading; /llms.txt lists each section's question and direct answer. */
export function checkText(md, llms, pg, entries) {
  const problems = [];
  for (const p of checkTwin(md, entries)) problems.push(p);
  for (const e of entries) {
    if (((e.answer_html || '').match(/<p[^>]*>\s*(?:\d{1,2}\.|-)\s+\S/g) || []).length > 1 && !llms.includes(`- [${e.question}](${SITE}${pg.path}#faq-${e.order}): `)) problems.push(`/llms.txt does not list "${e.question}"`);
  }
  return problems;
}

const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
const dataOf = (page) => JSON.parse(page.meta._elementor_data || '[]');
const drafts = async (ticket) => (await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`)).filter((p) => p.status === 'draft' && p.title.raw.endsWith(`(preview ${ticket})`));

function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] || '' : '');
  if (!['plan', 'preview', 'apply', 'check', 'clean'].includes(cmd)) {
    console.error('usage: answer-sections.mjs plan | preview --ticket <id> --entries <file> | apply --snapshots <dir> | check [--expect <ids>] | clean --ticket <id>');
    return 2;
  }
  if (cmd === 'clean' || cmd === 'preview') {
    if (!arg('--ticket')) throw new Error(`${cmd} needs --ticket <id>`);
    // A REST write does not clear Elementor's element cache, so a rebuild removes the old drafts and makes new ones.
    for (const d of await drafts(arg('--ticket'))) {
      await wp('DELETE', `/wp/v2/pages/${d.id}`);
      console.log(`trashed preview draft ${d.id} "${d.title.raw}"`);
    }
    if (cmd === 'clean') return 0;
  }
  let rc = 0;
  const bank = cmd === 'preview' ? JSON.parse(fs.readFileSync(arg('--entries'), 'utf8')).questions : null;
  const llms = cmd === 'check' ? (await fetchText(freshUrl(SITE + '/llms.txt'))).text : '';
  const expect = arg('--expect').split(',').filter(Boolean);
  const seen = [];
  const ids = arg('--pages').split(',').filter(Boolean).map(Number);
  const missing = ids.filter((id) => !PAGES.some((p) => p.pageId === id));
  if (missing.length) throw new Error(`no such page: ${missing.join(', ')}`);
  for (const pg of PAGES.filter((p) => !ids.length || ids.includes(p.pageId))) {
    if (cmd === 'check') {
      if (pg.inside) {
        const page = await readPage(pg.pageId);
        const waits = page.status !== 'publish' ? `it is ${page.status}` : !JSON.stringify(dataOf(page)).includes(`"${pg.embed}"`) ? "its FAQ is not the question bank's yet" : '';
        if (waits) {
          const has = !pageEdit(pg, dataOf(page)).changes.length;
          console.log(`${has ? 'PASS' : 'FAIL'} ${pg.path}: ${has ? 'has the container' : 'no container'}; nothing more to check while ${waits}`);
          if (!has) rc = 1;
          continue;
        }
      }
      const entries = (await wp('GET', `/ph-faq/v1/entries?owner_page_id=${pg.pageId}`)).filter((e) => e.status === 'publish');
      const mine = expect.filter((id) => entries.some((e) => e.bank_id === id));
      seen.push(...mine);
      let problems = [];
      for (let k = 1; k <= READS && !problems.length; k++) {
        const r = await fetchText(freshUrl(SITE + pg.path));
        if (r.status !== 200) return console.log(`COULD NOT CHECK ${pg.path}: HTTP ${r.status}`), worstCode(rc, 2);
        problems = checkPage(r.text, entries, mine).map((p) => (k > 1 ? `read ${k}: ${p}` : p));
      }
      const md = await fetchText(freshUrl(SITE + pg.path) + '&format=md');
      problems.push(...checkText(md.text, llms, pg, entries));
      console.log(`${problems.length ? 'FAIL' : 'PASS'} ${pg.path} (${entries.length} published questions)`);
      problems.forEach((p) => console.log('  ! ' + p));
      if (problems.length) rc = 1;
      continue;
    }
    const page = await readPage(pg.pageId);
    const r = cmd === 'preview' ? previewData(pg, dataOf(page), bankEntries(bank, pg.path)) : pageEdit(pg, dataOf(page));
    console.log(`${pg.pageId} ${pg.name} (${pg.path}), status ${page.status}, modified ${page.modified_gmt}`);
    r.changes.forEach((c) => console.log('  - ' + c));
    r.problems.forEach((p) => console.log('  ! ' + p));
    if (!r.changes.length && !r.problems.length) console.log('  already has the container');
    if (r.problems.length) {
      rc = 1;
      continue;
    }
    if (cmd === 'preview') {
      const made = await wp('POST', '/wp/v2/pages', { title: `${page.title.raw} (preview ${arg('--ticket')})`, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, r.data) });
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(r.data);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}; ${SITE}/?page_id=${made.id}&preview=true`);
      if (back.status !== 'draft' || back.comment_status !== 'closed' || !same) rc = 1;
    }
    if (cmd === 'apply' && r.changes.length) {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('apply needs --snapshots <dir>');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `page-${pg.pageId}.json`), JSON.stringify({ id: pg.pageId, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${pg.pageId}`, { meta: { _elementor_data: JSON.stringify(r.data) } });
      const ok = JSON.stringify(dataOf(await readPage(pg.pageId))) === JSON.stringify(r.data);
      console.log(`  => live page ${pg.pageId} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot in ${dir}`);
      if (!ok) rc = 1;
    }
  }
  if (cmd === 'apply') rc = worstCode(rc, (await clearElementorCache()).code); // once, after the last page write; it warms the site before any twin is read
  for (const id of expect.filter((x) => !seen.includes(x))) {
    console.log(`FAIL ${id} is not a published entry of these pages`);
    rc = 1;
  }
  return rc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('answer-sections: ' + e.message);
      process.exit(e.cannot || e.status === 404 ? 2 : 1);
    }
  );
}
