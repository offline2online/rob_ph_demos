// node ph-website/tools/queue-alternatives-pages.mjs : the Elementor side of the queue and appointment alternatives pages (2 Jan 2027:
// Qminder, Qmatic and Waitwhile, ticket tANfUEpExHQXUY7Hzv89; Booxi and Qudini, ticket IKtjoQf8zgm4PE8ZfJ17; ph-website/README.md -> "Queue
// alternatives pages").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), as the ph-mcp user
// (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com. All text comes from snippet 10063
// queue-alternatives.php (tools/queue-alternatives-content.php); the tool holds none.
//   1. Five pages, built as /screencloud-alternatives/ is (buildPage of signage-platform-pages.mjs): H1, the answer, Try Free with AWS, the
//      options by need, the side by side, the two lists, the FAQ section template (hidden until the page has a published question), the links,
//      Try Free with AWS, and Last updated in its own container.
//   2. Each guide's "Read more" line gains a link to its pages: Booxi in the appointment guide, the rest in the queue guide. Nothing else links them. queue-pages.mjs keeps the links.
//
//   plan                              what would change (reads only)
//   factcheck                         the statements about the vendors that a fact check in another run must pass before `apply`
//   preview --ticket <id>             the pages as drafts (one that already reads back as built keeps its id), and a draft copy of each
//        guide titled "... (preview <id>)"
//   apply --snapshots <dir> --fact-check <file> [--date "<j F Y>"]   DEPLOY ONLY: publishes the five drafts (they keep their ids, which the
//        Answer Engine holds), then adds the links to the guides, then trashes both tickets' preview copies. Everything is built and checked
//        first: one problem anywhere and nothing is written; a page that does not save as built stops the run
//   check                             exit 0 when the live site carries all of it
// The pure builders are exported for tests/queue-alternatives-pages.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { visibleText, longDate } from './onq-comparison-pages.mjs';
import { factCheckProblems } from './alternatives-pages.mjs';
import { buildPage } from './signage-platform-pages.mjs';
import { linksHtml } from './queue-pages.mjs';
import { wp, readPage, dataOf, elementorMeta, copyMeta, findPage, faqSectionId, previewCopies } from './signage-angle-pages.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';
export const TICKETS = ['tANfUEpExHQXUY7Hzv89', 'IKtjoQf8zgm4PE8ZfJ17']; // the tickets whose preview copies `apply` trashes
export const BUILD_RUNS = TICKETS.map((t) => 'build-' + t); // the start of every build run's id: a build wrote the statements, so it cannot also check them
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
export const QUESTIONS = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'queue-alternatives-questions.json'), 'utf8')).questions;

/** The pages' text, from the snippet. */
export function content() {
  return JSON.parse(execFileSync('php', [path.join(here, 'queue-alternatives-content.php')], { encoding: 'utf8' }));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const questionsOf = (p) => QUESTIONS.filter((q) => q.ownerPath === p);

/** One page's Elementor data. faq: {sectionId} or {preview: true} (signage-platform-pages.mjs). Returns {data, problems}. */
export const build = (templateData, c, slug, { updated, faq }) =>
  buildPage(templateData, c.pages[slug], c.labels, Object.keys(c.pages).indexOf(slug), { updated, faq, prefix: 'c0a', questions: questionsOf(c.pages[slug].path) });

/** A guide with `links` after its own `more` links in its "Read more" line. Idempotent; nothing else changes. */
export function editGuide(input, { more, links }) {
  const data = JSON.parse(JSON.stringify(input));
  const found = [];
  const walk = (els) => (els || []).forEach((e) => { if (e.widgetType === 'html' && /<p class="ph-cmp-also">Read more: /.test((e.settings || {}).html || '')) found.push(e); walk(e.elements); });
  walk(data);
  if (found.length !== 1) return { data: null, problems: [`the guide has ${found.length} "Read more" lines, not one: look at the page first`] };
  const line = /<p class="ph-cmp-also">Read more: .*?<\/p>/;
  if (!more.every(([, href]) => line.exec(found[0].settings.html)[0].includes(`href="${href}"`))) return { data: null, problems: ['the guide\'s "Read more" line is not the one in queue-pages.php: look at the page first'] };
  found[0].settings.html = found[0].settings.html.replace(line, () => linksHtml('Read more', [...more, ...links]));
  return { data, problems: [] };
}

/** What stops `apply`: alternatives-pages.mjs's rules, and the check may not come from this ticket's own build. */
export function checkProblems(verify, file) {
  const out = factCheckProblems(verify, file);
  if (file && BUILD_RUNS.some((b) => String(file.runId || '').startsWith(b))) out.push('the fact check must come from a run other than the build');
  return out;
}

const USAGE = 'usage: queue-alternatives-pages.mjs plan | factcheck | preview --ticket <id> | apply --snapshots <dir> --fact-check <file> [--date "<j F Y>"] | check';

/** Exported for the test, which runs it against a stand-in for fetch. */
export async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'factcheck', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error(USAGE);
    return 2;
  }
  const c = content();
  const slugs = Object.keys(c.pages);
  if (cmd === 'factcheck') {
    console.log(JSON.stringify({ model: '', runId: '', checks: c.verify.map((v) => ({ ...v, result: '', how: '', note: '' })) }, null, 2));
    return 0;
  }
  const dir = arg('--snapshots');
  const ticket = arg('--ticket');
  if (cmd === 'preview' && !ticket) throw new Error('preview needs --ticket <id>');
  const problems = [];
  if (cmd === 'apply') {
    if (!dir) throw new Error('apply needs --snapshots <dir>');
    const f = arg('--fact-check');
    problems.push(...checkProblems(c.verify, f ? JSON.parse(fs.readFileSync(f, 'utf8')) : null));
  }

  // Everything is worked out before the first write, so a page that is not as expected stops the run with the site unchanged.
  const updated = arg('--date') || longDate();
  const template = await readPage(TEMPLATE_PAGE);
  const faq = cmd === 'preview' ? { preview: true } : { sectionId: await faqSectionId() };
  const pages = [];
  for (const slug of slugs) pages.push({ slug, c: c.pages[slug], page: await findPage(slug), ...build(dataOf(template), c, slug, { updated, faq }) });
  const guides = [];
  for (const [slug, g] of Object.entries(c.guides)) {
    const page = await findPage(slug);
    guides.push({ slug, page, ...(page ? editGuide(dataOf(page), g) : { data: null, problems: ['not on the site'] }) });
  }
  for (const x of pages) problems.push(...x.problems.map((p) => `/${x.slug}/: ${p}`));
  for (const g of guides) {
    problems.push(...g.problems.map((p) => `/${g.slug}/: ${p}`));
    if (g.page && g.page.status !== 'publish') problems.push(`/${g.slug}/ is ${g.page.status}, not published`);
  }
  if (cmd === 'apply') for (const x of pages) if (!x.page || !['draft', 'publish'].includes(x.page.status)) problems.push(`no draft /${x.slug}/ to publish`);
  if (cmd === 'preview') for (const x of pages) if (x.page && x.page.status !== 'draft') problems.push(`/${x.slug}/ is ${x.page.status} (page ${x.page.id}); a build never changes a live page`);
  if (problems.length) {
    for (const p of problems) console.log('  ! ' + p);
    console.log('nothing was written');
    return 1;
  }

  const closed = (p) => p.comment_status === 'closed' && p.ping_status === 'closed';
  const body = (x, status) => ({ title: x.c.h1, slug: x.slug, status, template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: { ...elementorMeta(template, x.data), _seopress_titles_title: x.c.title, _seopress_titles_desc: x.c.meta } });
  const seo = (p, x) => p.meta._seopress_titles_title === x.c.title && p.meta._seopress_titles_desc === x.c.meta;
  const asBuilt = (p, x, status) => p.status === status && same(dataOf(p), x.data) && seo(p, x) && closed(p);
  const noDate = (d) => visibleText(d).replace(/Last updated \d{1,2} \w+ \d{4}/, '');
  const ids = (d) => d.map((b) => b.elements.map((e) => e.id));
  const said = (label, id, sourceId, ok) => console.log(`  PREVIEW ${JSON.stringify({ label, id, sourceId, url: `${SITE}/?page_id=${id}&preview=true`, ok })}`);
  let rc = 0;

  if (cmd === 'apply') {
    fs.mkdirSync(dir, { recursive: true });
    for (const page of [...pages, ...guides].map((x) => x.page)) {
      const f = `${dir}/page-${page.id}.json`;
      if (!fs.existsSync(f)) fs.writeFileSync(f, JSON.stringify({ id: page.id, status: page.status, title: page.title.raw, modified_gmt: page.modified_gmt, _elementor_data: page.meta._elementor_data }));
    }
  }
  for (const x of pages) {
    console.log(`/${x.slug}/: ${x.page ? `page ${x.page.id}, ${x.page.status}` : 'not on the site yet'}`);
    if (cmd === 'preview') {
      let id = x.page && asBuilt(x.page, x, 'draft') ? x.page.id : 0;
      if (!id) {
        // A REST write does not clear Elementor's element cache, so an outdated draft is deleted and made again rather than updated.
        if (x.page) await wp('DELETE', `/wp/v2/pages/${x.page.id}?force=true`);
        id = (await wp('POST', '/wp/v2/pages', body(x, 'draft'))).id;
      }
      const back = await readPage(id);
      const ok = asBuilt(back, x, 'draft');
      said('New page: ' + x.c.h1, id, undefined, ok);
      for (const q of questionsOf(x.c.path)) if (q.ownerPageId !== id) console.log(`  ! set ownerPageId ${id} on ${q.id} in the Answer Engine and in data/queue-alternatives-questions.json`);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply') {
      await wp('POST', `/wp/v2/pages/${x.page.id}`, body(x, 'publish'));
      const back = await readPage(x.page.id);
      const ok = asBuilt(back, x, 'publish') && back.slug === x.slug;
      console.log(`  => page ${back.id} ${back.status}, ${ok ? 'as built' : 'NOT as built: stopped, before a guide links it'}`);
      if (!ok) return 1;
    }
    if (cmd === 'check') {
      const p = x.page;
      const ok = p && p.status === 'publish' && noDate(dataOf(p)) === noDate(x.data) && same(ids(dataOf(p)), ids(x.data)) && seo(p, x) && closed(p);
      console.log(`  ${ok ? 'OK' : 'MISSING: not published with the snippet text'}`);
      if (!ok) rc = 1;
    }
  }
  const copies = cmd === 'preview' ? await previewCopies(ticket) : [];
  for (const g of guides) {
    const has = same(dataOf(g.page), g.data);
    console.log(`${g.page.id} /${g.slug}/: ${has ? 'already links its alternatives pages' : 'its "Read more" line gains its alternatives pages'}`);
    if (cmd === 'check' && !has) {
      console.log('  MISSING');
      rc = 1;
    }
    if (cmd === 'preview') {
      const title = `${g.page.title.raw} (preview ${ticket})`;
      const olds = copies.filter((p) => p.title.raw === title);
      const keep = olds.find((p) => same(dataOf(p), g.data) && closed(p));
      for (const old of olds) if (old !== keep) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
      const id = keep ? keep.id : (await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: g.page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(g.page, g.data) })).id;
      const back = await readPage(id);
      const ok = back.status === 'draft' && same(dataOf(back), g.data) && closed(back);
      said('Page: ' + g.page.title.raw, id, g.page.id, ok);
      if (!ok) rc = 1;
    }
    if (cmd === 'apply' && !has) {
      await wp('POST', `/wp/v2/pages/${g.page.id}`, { meta: { _elementor_data: JSON.stringify(g.data) } });
      const back = await readPage(g.page.id);
      const ok = back.status === 'publish' && same(dataOf(back), g.data);
      console.log(`  => ${ok ? 'applied' : 'DIFFERS after save'}`);
      if (!ok) return 1;
    }
  }
  if (cmd === 'apply') {
    for (const t of TICKETS) for (const p of await previewCopies(t)) {
      await wp('DELETE', `/wp/v2/pages/${p.id}`);
      console.log(`  trashed preview draft ${p.id} "${p.title.raw}"`);
    }
  }
  return rc;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('queue-alternatives-pages: ' + e.message);
      process.exit(1);
    }
  );
}
