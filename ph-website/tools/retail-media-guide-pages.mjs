// node ph-website/tools/retail-media-guide-pages.mjs : the Elementor side of the guide page "Best in-store retail media platforms and
// CMS in 2027", /best-retail-media-platforms/ (16 Dec 2026, ticket aAOJ3ZVetVScGaBOIcks; ph-website/README.md -> "Guide page: best
// in-store retail media platforms and CMS (2027)").
//
// One description of the edits, applied the same way to preview drafts (a build) and to the live site (the Deploy session), over the
// WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). personalisationhub.com only; never offline2online.com.
//   1. The guide page itself: built from cmp_guide_content() (snippet 10063 comparison.php, read with tools/cmp-content.php) on the
//      layout of /broadsign-alternative/ (page 10927): H1, the two-sentence answer, "Last updated 1 January 2027", How we compared
//      them, the summary table (one card per option below 768px), Try Free with AWS, one H3 section per option, Retail media platform
//      or digital signage CMS?, the questions, Try Free with AWS. No images. A build makes it as a DRAFT; the deploy SCHEDULES it
//      (status "future") for 12:01am on 1 January 2027 in the site's time zone, which must be Australia/Sydney. WordPress publishes it
//      by itself then; it is never published by hand before that.
//   2. The links to it, gated: an empty mount (id "ph-rmp-guide-link") on the retail media page (9971, after its "Comparing platforms?"
//      line) and on each comparison page (10927, 11200, 11234 and the Engagis page, after the questions and any "Also compare" line).
//      The snippet fills it with "See all retail media platforms compared" only once the guide is published (cmp_guide_mount()), so
//      nothing links to the guide before 1 January 2027. A preview copy carries the link already filled in, to show how it will look.
//
//   node ph-website/tools/retail-media-guide-pages.mjs plan                       what would change (reads only)
//   node ph-website/tools/retail-media-guide-pages.mjs preview --ticket <id>      the guide as a draft + a draft copy of each linking
//                                                                                  page, titled "... (preview <id>)"
//   node ph-website/tools/retail-media-guide-pages.mjs apply --snapshots <dir>    deploy: snapshots each page, adds the empty mounts to
//        the live pages' own current data, schedules the guide draft for 1 January 2027 00:01 Sydney time, trashes the preview copies
//   node ph-website/tools/retail-media-guide-pages.mjs check                      exit 0 when the site carries all of it
// The pure builders are exported for tests/retail-media-guide-pages.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { content, esc, visibleText, LINK_CASE_CSS } from './onq-comparison-pages.mjs';

export { content, esc, visibleText };

const SITE = 'https://personalisationhub.com';
export const TICKET = 'aAOJ3ZVetVScGaBOIcks';
export const SLUG = 'best-retail-media-platforms';
export const PATH = '/best-retail-media-platforms/';
export const MOUNT = 'ph-rmp-guide-link';
export const LIVE_AT = '2027-01-01T00:01:00'; // site local time (REST "date")
export const LIVE_AT_GMT = '2026-12-31T13:01:00'; // the same moment in UTC (Sydney is UTC+11 in summer)
export const SITE_TZ = 'Australia/Sydney';
export const TEMPLATE_PAGE = 10927; // /broadsign-alternative/
export const RETAIL_MEDIA_PAGE = 9971; // /industries/retail-media/
export const CMP_SLUGS = ['broadsign-alternative', 'onq-digital-alternative', 'fusion-signage-alternative', 'engagis-alternative'];
// The guide's own element ids (fixed, so a rebuild makes the same data), and the mounts' ids.
export const IDS = Array.from({ length: 32 }, (_, i) => 'b7d0a' + (i + 1).toString(16).padStart(2, '0'));
export const MOUNT_ID_V3 = 'b7d0e01';
export const MOUNT_ID_ATOMIC = 'b7d0f001';
export const MOUNT_STYLE_ID = 'e-b7d0f001-0001';
// The site kit capitalises headings and links; the guide shows its headings as written, and its summary table needs more width.
export const GUIDE_CSS =
  `.elementor-element-${IDS[0]} .elementor-heading-title{text-transform:none!important}.elementor-element-${IDS[0]} a{text-transform:none!important}` +
  '.ph-gd-t{min-width:960px}.ph-gd-t tbody th{width:14%}@media (max-width:767px){.ph-gd-t{min-width:0}.ph-gd-t tbody th{width:auto}}';
const RM_LINE_START = 'Comparing platforms? See <a href="/broadsign-alternative/">';

function walk(els, fn, parent = null) {
  for (const e of els || []) {
    fn(e, parent);
    walk(e.elements, fn, e);
  }
}

const link = (label, href) => `<a href="${href}" style="text-transform:none">${esc(label)}</a>`;

/** "A", "A and B", "A, B and C". */
export function joinAnd(items) {
  return items.length < 2 ? items.join('') : items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

/** The summary table, the template's table styles plus GUIDE_CSS; every cell has a data-label so it stacks on a phone. */
export function tableHtml(style, c) {
  const head = '<thead><tr><td></td>' + c.cols.map((h) => `<th scope="col">${esc(h)}</th>`).join('') + '</tr></thead>';
  const body =
    '<tbody>' +
    c.rows
      .map((r) => `<tr><th scope="row">${esc(r.option)}</th>` + r.cells.map((cell, i) => `<td data-label="${esc(c.cols[i])}">${esc(cell.text)}</td>`).join('') + '</tr>')
      .join('') +
    '</tbody>';
  return (
    style +
    GUIDE_CSS +
    '</style>' +
    `<div class="ph-cmp-scroll" role="region" aria-label="${esc(c.table_h2)}" tabindex="0"><table class="ph-cmp-t ph-gd-t">${head}${body}</table></div>` +
    `<p class="ph-cmp-note">${esc(c.table_note)}</p>`
  );
}

/**
 * The guide's Elementor data, built on the template page's data (its container settings, button style and the table/FAQ styles).
 * Returns { data, problems }.
 */
export function buildGuidePage(templateData, guide) {
  const problems = [];
  const c = guide.content;
  const box = templateData && templateData[0];
  const tw = (id) => (box && box.elements ? box.elements.find((e) => e.id === id) : null);
  const table = tw('104161a');
  const button = tw('03b36a2');
  if (!box || box.elType !== 'container') problems.push('template: no top container on page ' + TEMPLATE_PAGE);
  if (!table || !/<style>[\s\S]*<\/style>/.test(table.settings.html || '')) problems.push('template: no table widget 104161a with its <style>');
  if (!button || button.widgetType !== 'button') problems.push('template: no button widget 03b36a2');
  if (problems.length) return { data: null, problems };
  const style = table.settings.html.slice(0, table.settings.html.indexOf('</style>'));
  const cta = { ...JSON.parse(JSON.stringify(button.settings)), text: c.cta[0], link: { ...button.settings.link, url: c.cta[1] } };
  const ids = IDS.slice(1);
  let n = 0;
  const w = (widgetType, settings) => ({ id: ids[n++], elType: 'widget', widgetType, settings, elements: [] });
  const method = c.method[0] + ' ' + c.method[1];
  const els = [
    w('heading', { title: c.h1, header_size: 'h1' }),
    w('text-editor', { editor: '<p>' + esc(c.answer.join(' ')) + '</p>' }),
    w('text-editor', { editor: `<p class="ph-cmp-updated">Last updated ${esc(c.updated)}</p>` }),
    w('heading', { title: c.method_h2, header_size: 'h2' }),
    w('text-editor', { editor: '<p>' + esc(method) + ' ' + joinAnd(c.method_links.map(([l, h]) => link(l, h))) + '.</p>' }),
    w('heading', { title: c.table_h2, header_size: 'h2' }),
    w('html', { html: tableHtml(style, c) }),
    w('button', JSON.parse(JSON.stringify(cta))),
    w('heading', { title: c.options_h2, header_size: 'h2' }),
  ];
  for (const o of c.options) {
    els.push(w('heading', { title: o.name, header_size: 'h3' }));
    els.push(
      w('text-editor', {
        editor:
          `<p>${esc(o.what)}</p><p><strong>${esc(c.best_for_label)}</strong> ${esc(o.best_for)}</p>` +
          '<p>' + o.links.map(([l, h]) => link(l, h)).join(' · ') + '</p>',
      })
    );
  }
  els.push(w('heading', { title: c.cms_h2, header_size: 'h2' }));
  els.push(w('text-editor', { editor: c.cms.map((p) => '<p>' + esc(p) + '</p>').join('') }));
  els.push(w('heading', { title: c.faq_h2, header_size: 'h2' }));
  els.push(
    w('html', {
      html: '<div class="ph-cmp-faq">' + c.faq.map((qa, i) => `<details id="faq-${i + 1}"><summary>${esc(qa[0])}</summary><p>${esc(qa[1])}</p></details>`).join('') + '</div>',
    })
  );
  els.push(w('button', JSON.parse(JSON.stringify(cta))));
  if (n > ids.length) problems.push('not enough element ids');
  const data = [{ id: IDS[0], elType: 'container', settings: JSON.parse(JSON.stringify(box.settings)), elements: els, isInner: false }];
  if (JSON.stringify(data).includes('2026')) problems.push('the guide page data contains "2026"');
  return { data: problems.length ? null : data, problems };
}

/** The V3 mount widget (comparison pages). `filled` puts the link in, for a preview copy only. */
export function v3Mount(linkHtml, filled) {
  return {
    id: MOUNT_ID_V3,
    elType: 'widget',
    widgetType: 'html',
    settings: { html: `<div id="${MOUNT}">${filled ? linkHtml : ''}</div><style>.elementor-element-${MOUNT_ID_V3}:has(#${MOUNT}:empty){display:none}</style>` },
    elements: [],
  };
}

/** The atomic mount container (the retail media page): an empty e-flexbox with the CSS id and no padding. */
export function atomicMount(linkHtml, filled) {
  const zero = { $$type: 'size', value: { size: 0, unit: 'px' } };
  const el = {
    id: MOUNT_ID_ATOMIC,
    elType: 'e-flexbox',
    settings: { classes: { $$type: 'classes', value: [MOUNT_STYLE_ID] }, _cssid: { $$type: 'string', value: MOUNT } },
    elements: [],
    isInner: false,
    styles: {
      [MOUNT_STYLE_ID]: {
        id: MOUNT_STYLE_ID,
        label: 'local',
        type: 'class',
        variants: [{ meta: { breakpoint: 'desktop', state: null }, props: { padding: { $$type: 'dimensions', value: { 'block-start': zero, 'block-end': zero, 'inline-start': zero, 'inline-end': zero } } }, custom_css: null }],
      },
    },
    editor_settings: { title: 'guide link mount (ticket ' + TICKET + ')' },
    version: '0.0',
  };
  if (filled) {
    // A preview copy shows the link as the snippet will print it once the guide is live.
    el.elements.push({
      id: 'b7d0f002',
      elType: 'widget',
      widgetType: 'e-paragraph',
      settings: {
        classes: { $$type: 'classes', value: ['e-b7d0f002-0001'] },
        paragraph: { $$type: 'escaped-html', value: `<a href="${PATH}">See all retail media platforms compared</a>` },
        tag: { $$type: 'string', value: 'p' },
      },
      elements: [],
      // The links keep their case, as on the "Comparing platforms?" line (the snippet's link carries the same rule inline).
      styles: { 'e-b7d0f002-0001': { id: 'e-b7d0f002-0001', label: 'local', type: 'class', variants: [{ meta: { breakpoint: 'desktop', state: null }, props: {}, custom_css: { raw: LINK_CASE_CSS } }] } },
      editor_settings: { title: 'guide link (preview only)' },
      version: '0.0',
    });
  }
  return el;
}

/** True when a page's data has the mount. */
export function hasMount(data) {
  return JSON.stringify(data).includes(`"${MOUNT}"`) || JSON.stringify(data).includes(`id=\\"${MOUNT}\\"`);
}

/** A comparison page with the mount after the questions and any "Also compare" line, before the closing CTA. */
export function editComparison(pageId, data, linkHtml, filled = false) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const els = out[0] && out[0].elements ? out[0].elements : [];
  if (hasMount(out)) return { data: out, changes: ['already has the guide link mount'], problems };
  const faq = els.findIndex((e) => e.widgetType === 'html' && /class="ph-cmp-faq"/.test((e.settings || {}).html || ''));
  if (faq < 0) problems.push(`${pageId}: the questions widget (class ph-cmp-faq) was not found`);
  else {
    const also = els.findIndex((e, i) => i > faq && e.widgetType === 'html' && /class="ph-cmp-also"/.test((e.settings || {}).html || ''));
    const at = (also > faq ? also : faq) + 1;
    els.splice(at, 0, v3Mount(linkHtml, filled));
    changes.push(`guide link mount (${MOUNT}) added after the ${also > faq ? '"Also compare" line' : 'questions'}, before the closing CTA`);
  }
  return { data: out, changes, problems };
}

/** The retail media page with the mount straight after its "Comparing platforms?" line, in the same container. */
export function editRetailMedia(pageId, data, linkHtml, filled = false) {
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  if (hasMount(out)) return { data: out, changes: ['already has the guide link mount'], problems };
  const hits = [];
  walk(out, (e, parent) => {
    const p = e.settings && e.settings.paragraph;
    if (p && typeof p.value === 'string' && p.value.startsWith(RM_LINE_START)) hits.push({ e, parent });
  });
  if (hits.length !== 1 || !hits[0].parent) problems.push(`${pageId}: expected one "Comparing platforms?" line in a container, found ${hits.length}`);
  else {
    const sib = hits[0].parent.elements;
    sib.splice(sib.indexOf(hits[0].e) + 1, 0, atomicMount(linkHtml, filled));
    changes.push(`guide link mount (${MOUNT}) added after the "Comparing platforms?" line ${hits[0].e.id}`);
  }
  return { data: out, changes, problems };
}

/** The date fields that schedule the guide: 12:01am on 1 January 2027, site time. */
export function scheduleBody() {
  return { status: 'future', date: LIVE_AT };
}

/* ------------------------------------------------------------------ WordPress REST (as ph-mcp) */

async function wp(method, p, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + p, {
      method,
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    const edge = (r.status === 429 || r.status === 503) && (method === 'GET' || /Just a moment|cloudflare/i.test(text));
    if (edge && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`${method} ${p}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}
const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
const dataOf = (page) => JSON.parse(page.meta._elementor_data || '[]');

function copyMeta(page, data) {
  const meta = {};
  for (const [k, v] of Object.entries(page.meta)) if (k.startsWith('_seopress_') && typeof v === 'string' && v !== '') meta[k] = v;
  for (const k of ['_elementor_edit_mode', '_elementor_template_type', '_elementor_page_settings']) {
    if (page.meta[k] !== undefined && !(Array.isArray(page.meta[k]) && !page.meta[k].length)) meta[k] = page.meta[k];
  }
  meta._elementor_data = JSON.stringify(data);
  return meta;
}

/** The guide's own meta: the template's Elementor settings, its own SEOPress title and description, indexable. */
function guideMeta(template, guide, data) {
  const meta = copyMeta(template, data);
  for (const k of Object.keys(meta)) if (k.startsWith('_seopress_')) delete meta[k];
  meta._seopress_titles_title = guide.content.seo_title;
  meta._seopress_titles_desc = guide.content.meta;
  return meta;
}

async function findPage(slug) {
  const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft,publish,future,pending,private&per_page=100&slug=${slug}`);
  return found.find((p) => p.slug === slug || p.generated_slug === slug) || null;
}

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: retail-media-guide-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check');
    return 2;
  }
  const guide = content(SLUG);
  const linkHtml = guide.def.link_html;
  let rc = 0;
  const settings = await wp('GET', '/wp/v2/settings');
  console.log(`Site time zone: ${settings.timezone || '(offset ' + settings.gmt_offset + ')'}`);
  if (settings.timezone !== SITE_TZ) {
    console.log(`  ! the site time zone is not ${SITE_TZ}: the scheduled time would be wrong; stop`);
    return 1;
  }
  const template = await readPage(TEMPLATE_PAGE);
  const built = buildGuidePage(dataOf(template), guide);
  for (const p of built.problems) console.log('  ! ' + p);
  if (built.problems.length) return 1;

  // 1. The guide page
  const existing = await findPage(SLUG);
  console.log(`Guide ${PATH}: ${existing ? `page ${existing.id}, status ${existing.status}, date ${existing.date}` : 'not on the site yet'}`);
  if (cmd === 'check') {
    const back = existing ? await readPage(existing.id) : null;
    const scheduled = back && ((back.status === 'future' && back.date === LIVE_AT) || back.status === 'publish');
    const ok = scheduled && visibleText(dataOf(back)).includes(guide.content.faq[5][1]) && !JSON.stringify(dataOf(back)).includes('2026');
    console.log(`${ok ? 'OK  ' : 'MISSING'} guide scheduled for ${LIVE_AT} ${SITE_TZ} (or published) with the snippet text`);
    if (!ok) rc = 1;
  }
  if (cmd === 'preview') {
    if (existing && existing.status !== 'draft') throw new Error(`${PATH} already exists as ${existing.status} page ${existing.id}; a build never changes a scheduled or live page`);
    const body = { title: guide.content.title, slug: SLUG, status: 'draft', template: template.template, comment_status: 'closed', ping_status: 'closed', parent: 0, meta: guideMeta(template, guide, built.data) };
    // A REST write does not clear Elementor's element cache, so an existing draft is deleted and made again rather than updated.
    if (existing) await wp('DELETE', `/wp/v2/pages/${existing.id}?force=true`);
    const made = await wp('POST', '/wp/v2/pages', body);
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(built.data);
    const seo = back.meta._seopress_titles_title === guide.content.seo_title && back.meta._seopress_titles_desc === guide.content.meta;
    console.log(`  => draft ${made.id} "${back.title.raw}" slug ${back.slug || back.generated_slug} status ${back.status}, comments ${back.comment_status}, pings ${back.ping_status}, SEO fields ${seo ? 'set' : 'MISSING'}, data ${same ? 'equal to the built page' : 'DIFFERS'}`);
    console.log(`  PREVIEW ${JSON.stringify({ label: 'New page: ' + guide.content.title, id: made.id, url: `${SITE}/?page_id=${made.id}&preview=true`, status: back.status, comments: back.comment_status, same, seo })}`);
    if (back.status !== 'draft' || !same || !seo || back.comment_status !== 'closed' || back.ping_status !== 'closed') rc = 1;
  }
  if (cmd === 'apply') {
    if (!existing || !['draft', 'future'].includes(existing.status)) throw new Error(`no draft ${PATH} to schedule`);
    const dir = arg('--snapshots');
    if (!dir) throw new Error('apply needs --snapshots <dir>');
    fs.mkdirSync(dir, { recursive: true });
    const draft = await readPage(existing.id);
    fs.writeFileSync(`${dir}/page-${existing.id}.json`, JSON.stringify({ id: existing.id, status: draft.status, _elementor_data: draft.meta._elementor_data }));
    await wp('POST', `/wp/v2/pages/${existing.id}`, { ...scheduleBody(), slug: SLUG, comment_status: 'closed', ping_status: 'closed', meta: guideMeta(template, guide, built.data) });
    const back = await readPage(existing.id);
    const ok = back.status === 'future' && back.date === LIVE_AT && back.date_gmt === LIVE_AT_GMT && back.slug === SLUG;
    console.log(`  => page ${existing.id} ${back.status} for ${back.date} (${back.date_gmt} UTC), data ${JSON.stringify(dataOf(back)) === JSON.stringify(built.data) ? 'equal to the built page' : 'DIFFERS'}`);
    if (!ok) rc = 1;
  }

  // 2. The mounts on the retail media page and the comparison pages
  const targets = [RETAIL_MEDIA_PAGE];
  for (const s of CMP_SLUGS) {
    const p = await findPage(s);
    if (p && ['publish', 'draft'].includes(p.status)) targets.push(p.id);
    else console.log(`  - /${s}/ not on the site: no mount for it`);
  }
  for (const id of targets) {
    const page = id === TEMPLATE_PAGE ? template : await readPage(id);
    const live = dataOf(page);
    if (cmd === 'check') {
      const ok = hasMount(live);
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${page.title.raw}: guide link mount`);
      if (!ok) rc = 1;
      continue;
    }
    const filled = cmd === 'preview';
    const r = id === RETAIL_MEDIA_PAGE ? editRetailMedia(id, live, linkHtml, filled) : editComparison(id, live, linkHtml, filled);
    console.log(`${id} ${page.title.raw} (${page.link}), status ${page.status}, modified ${page.modified_gmt}`);
    for (const c of r.changes) console.log('  - ' + c);
    for (const p of r.problems) console.log('  ! ' + p);
    if (r.problems.length) {
      rc = 1;
      continue;
    }
    if (cmd === 'preview') {
      const ticket = arg('--ticket');
      if (!ticket) throw new Error('preview needs --ticket <id>');
      const title = `${page.title.raw} (preview ${ticket})`;
      const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
      for (const old of found.filter((p) => p.title.raw === title)) await wp('DELETE', `/wp/v2/pages/${old.id}?force=true`);
      const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, r.data) };
      const made = await wp('POST', '/wp/v2/pages', body);
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(r.data);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
      console.log(`  PREVIEW ${JSON.stringify({ label: `Page: ${page.title.raw} (guide link, shown as it will be from 1 January 2027)`, id: made.id, sourceId: id, url: `${SITE}/?page_id=${made.id}&preview=true`, status: back.status, comments: back.comment_status, same })}`);
      if (back.status !== 'draft' || !same) rc = 1;
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(r.data) } });
      const back = await readPage(id);
      const ok = JSON.stringify(dataOf(back)) === JSON.stringify(r.data);
      console.log(`  => ${ok ? 'applied' : 'DIFFERS after save'}`);
      if (!ok) rc = 1;
    }
  }
  if (cmd === 'apply' && rc === 0) {
    const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + TICKET + ')')}`);
    for (const p of found.filter((p) => p.title.raw.endsWith(`(preview ${TICKET})`))) {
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
      console.error('retail-media-guide-pages: ' + e.message);
      process.exit(1);
    }
  );
}
