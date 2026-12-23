#!/usr/bin/env node
// Retail digital signage answers on /digital-signage/ (page 7020; ticket T39NSNVCakiai4z6cL8I): the Elementor edit that adds the
// answer-first sections, one per buyer question, and the comparison table.
//
// The copy is read from the snippet's own file (signage-answers.php, through tools/signage-content.php), never retyped here. The same edit
// is applied to a preview draft copy (a build) and to the live page (the Deploy session), over the WordPress REST API as the ph-mcp user
// (PH_WP_MCP_AUTH, never printed). ph-website/README.md -> "Retail digital signage answers".
//
//   node ph-website/tools/signage-answers-pages.mjs plan                      what would change on the live page (reads only)
//   node ph-website/tools/signage-answers-pages.mjs preview --ticket <id>     a new draft copy with the edit (never the live page)
//   node ph-website/tools/signage-answers-pages.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot the live page, then write the edit
//   node ph-website/tools/signage-answers-pages.mjs check                     the live page carries the current sections (exit 0) or not (exit 1)
//
// Four bands (SA_BANDS), straight after "Digital Signage by Industry" (ph-ds-industries). Each is found by its CSS id: a band that is
// already there is replaced in place by the current text, and everything else on the page is left byte for byte as it is, so another
// ticket's change to the page is kept.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PAGE_ID = 7020;
export const ANCHOR = 'ph-ds-industries';
const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = 'https://personalisationhub.com';

let cache = null;
/** { bands, help, sections } from signage-answers.php. */
export function content() {
  cache ||= JSON.parse(execFileSync('php', [join(HERE, 'signage-content.php')], { encoding: 'utf8' }));
  return cache;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const idFor = (tag) => 'd5' + createHash('sha1').update(`${PAGE_ID}:signage-answers:${tag}`).digest('hex').slice(0, 5);
const cssId = (e) => (e.settings && !Array.isArray(e.settings) && e.settings._element_id) || '';

// The comparison pages' table look (comparison.php pages), under this page's own class. Below 768px each row becomes a card.
const CSS =
  '.ph-ds-scroll{overflow-x:auto}.ph-ds-t{width:100%;border-collapse:collapse;font-size:16px;line-height:1.5;margin:0}' +
  '.ph-ds-t th,.ph-ds-t td{border:1px solid #D0D5DD;padding:12px 14px;text-align:left;vertical-align:top;background:none}' +
  '.ph-ds-t thead th{background:#F2F4F7;font-weight:600}.ph-ds-t tbody th{font-weight:700;width:22%}' +
  '.ph-ds-note{margin:12px 0 0;font-size:14px;color:#5A6479}.ph-ds-more{margin:12px 0 0}' +
  '.ph-ds-more a{color:#0F7A9A;text-decoration:underline;text-transform:none}' +
  '@media (max-width:767px){.ph-ds-t thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}' +
  '.ph-ds-t,.ph-ds-t tbody,.ph-ds-t tr,.ph-ds-t th,.ph-ds-t td{display:block;width:auto;box-sizing:border-box}' +
  '.ph-ds-t tr{border:1px solid #D0D5DD;margin:0 0 12px}.ph-ds-t th,.ph-ds-t td{border:0;border-top:1px solid #D0D5DD}' +
  '.ph-ds-t tbody th{width:auto;background:#F2F4F7;border-top:0}' +
  '.ph-ds-t td:before{content:attr(data-label);display:block;font-weight:600;font-size:14px;color:#5A6479;margin:0 0 4px}}';

/** One section's table. A cell about another vendor carries its source pages as an HTML comment, as the comparison pages do. */
export function tableHtml(s) {
  const body = s.rows
    .map((r, i) => {
      const cells = r.slice(1).map((c, j) => {
        const src = s.vs_src && j === 1 ? `<!-- Source: ${s.vs_src[i].map((p) => s.vs_site + p).join(' ')} -->` : '';
        return `<td data-label="${esc(s.cols[j + 1])}">${src}${esc(c)}</td>`;
      });
      return `<tr><th scope="row">${esc(r[0])}</th>${cells.join('')}</tr>`;
    })
    .join('');
  const links = Object.entries(s.links || {}).map(([t, p]) => `<p class="ph-ds-more"><a href="${esc(p)}">${esc(t)}</a></p>`).join('');
  return (
    `<style>${CSS}</style><div class="ph-ds-scroll" role="region" aria-label="${esc(s.question)}" tabindex="0"><table class="ph-ds-t"><thead><tr>` +
    s.cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('') +
    `</tr></thead><tbody>${body}</tbody></table></div>${s.note ? `<p class="ph-ds-note">${esc(s.note)}</p>` : ''}${links}`
  );
}

const widget = (tag, widgetType, settings) => ({ id: idFor(tag), elType: 'widget', widgetType, isInner: false, settings, elements: [] });
const px = (size) => ({ unit: 'px', size, sizes: [] });

/** The widgets of one section: the question (H2), the answer with the "What to check" list, the table. */
function sectionWidgets(s, n) {
  return [
    widget(`${n}:h`, 'heading', {
      title: esc(s.question),
      header_size: 'h2',
      align: 'left',
      typography_typography: 'custom',
      typography_font_size: px(32),
      typography_font_size_mobile: px(26),
      typography_font_weight: '600',
      typography_text_transform: 'none',
      typography_line_height: { unit: 'em', size: 1.2, sizes: [] },
    }),
    widget(`${n}:a`, 'text-editor', { editor: `<p>${esc(s.answer)}</p><p><strong>What to check</strong></p><ul>${s.check.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` }),
    widget(`${n}:t`, 'html', { html: tableHtml(s) }),
  ];
}

const TITLES = { 'ph-ds-answers': 'Answers: retail digital signage', 'ph-ds-ai': 'Answers: AI digital signage', 'ph-ds-formats': 'Answers: supermarkets and convenience', 'ph-ds-compare': 'Answers: CMS or platform' };

/** One top-level band holding its sections, each in its own inner container. */
export function band(id) {
  const all = content().sections;
  return {
    id: idFor(id),
    elType: 'container',
    isInner: false,
    settings: {
      content_width: 'boxed',
      flex_direction: 'column',
      flex_gap: { unit: 'px', size: 56, column: '56', row: '56', isLinked: true },
      padding: { unit: 'px', top: '40', right: '24', bottom: '40', left: '24', isLinked: false },
      padding_mobile: { unit: 'px', top: '24', right: '16', bottom: '24', left: '16', isLinked: false },
      _element_id: id,
      _title: TITLES[id],
    },
    elements: all
      .map((s, n) => [s, n])
      .filter(([s]) => s.band === id)
      .map(([s, n]) => ({
        id: idFor(`${n}:c`),
        elType: 'container',
        isInner: true,
        settings: {
          content_width: 'full',
          flex_direction: 'column',
          flex_gap: { unit: 'px', size: 16, column: '16', row: '16', isLinked: true },
          padding: { unit: 'px', top: '0', right: '0', bottom: '0', left: '0', isLinked: true },
        },
        elements: sectionWidgets(s, n),
      })),
  };
}

function allIds(els, out = []) {
  for (const e of els || []) {
    out.push(e.id);
    allIds(e.elements, out);
  }
  return out;
}

/** The edit on the page's Elementor data (the parsed list). Returns { data, changes, problems }; the input is not changed. */
export function applyEdits(input) {
  if (!Array.isArray(input)) throw new Error('Elementor data is not a list');
  const data = JSON.parse(JSON.stringify(input));
  const changes = [];
  const problems = [];
  let at = data.findIndex((e) => cssId(e) === ANCHOR);
  if (at < 0) return { data, changes, problems: [`band #${ANCHOR} not found at the top level: nothing inserted`] };
  for (const id of content().bands) {
    const nb = band(id);
    const have = data.findIndex((e) => cssId(e) === id);
    if (have < 0) {
      data.splice(at + 1, 0, nb);
      changes.push(`#${id} added (top-level position ${at + 2})`);
      at += 1;
    } else {
      if (JSON.stringify(data[have]) === JSON.stringify(nb)) changes.push(`#${id} already there`);
      else {
        data[have] = nb;
        changes.push(`#${id} replaced by the current text`);
      }
      at = have;
    }
  }
  const ids = allIds(data);
  if (new Set(ids).size !== ids.length) problems.push('two elements would share an id');
  return { data, changes, problems };
}

const wordsOf = (e, out = []) => {
  const s = e.settings || {};
  if (e.elType === 'widget') out.push(s.title ?? s.editor ?? s.html ?? '');
  for (const k of e.elements || []) wordsOf(k, out);
  return out;
};
/** True when the data carries every band with the current text. Elementor may add settings when it saves, so the text is compared, not the JSON. */
export function isApplied(data) {
  return content().bands.every((id) => {
    const b = data.find((e) => cssId(e) === id);
    return !!b && JSON.stringify(wordsOf(b)) === JSON.stringify(wordsOf(band(id)));
  });
}

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

async function wp(method, path, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + path, {
      method,
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    // A read is retried; a write only when the answer is Cloudflare's own page, which never reached WordPress.
    const edge = (r.status === 429 || r.status === 503) && (method === 'GET' || /Just a moment|cloudflare/i.test(text));
    if (edge && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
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

async function main(argv) {
  const cmd = argv[0];
  const arg = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : '');
  if (!['plan', 'preview', 'apply', 'check'].includes(cmd)) {
    console.error('usage: signage-answers-pages.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check');
    return 2;
  }
  const page = await readPage(PAGE_ID);
  const live = dataOf(page);
  if (cmd === 'check') {
    const ok = isApplied(live);
    console.log(`${ok ? 'OK  ' : 'MISSING'} ${PAGE_ID} /digital-signage/`);
    return ok ? 0 : 1;
  }
  const { data, changes, problems } = applyEdits(live);
  console.log(`${PAGE_ID} /digital-signage/, status ${page.status}, modified ${page.modified_gmt}`);
  for (const c of changes) console.log('  - ' + c);
  for (const p of problems) console.log('  ! ' + p);
  if (problems.length) return 1;
  if (cmd === 'plan') return 0;
  if (cmd === 'preview') {
    const ticket = arg('--ticket');
    if (!ticket) throw new Error('preview needs --ticket <id>');
    const title = `${page.title.raw} (preview ${ticket})`;
    // Always a NEW draft (a REST write does not clear Elementor's element cache); this ticket's earlier drafts, found by their exact
    // title, go to the trash afterwards. Nothing else is ever deleted.
    const olds = (await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`)).filter((p) => p.title.raw === title && p.status === 'draft');
    const made = await wp('POST', '/wp/v2/pages', { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) });
    const back = await readPage(made.id);
    const same = JSON.stringify(dataOf(back)) === JSON.stringify(data);
    console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}`);
    if (back.status !== 'draft' || !same) return 1;
    for (const o of olds) {
      await wp('DELETE', `/wp/v2/pages/${o.id}`);
      console.log(`  => earlier draft ${o.id} of this ticket moved to the trash`);
    }
    return 0;
  }
  const dir = arg('--snapshots');
  if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
  const fs = await import('node:fs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(`${dir}/page-${PAGE_ID}.json`, JSON.stringify({ id: PAGE_ID, modified_gmt: page.modified_gmt, title: page.title.raw, _elementor_data: page.meta._elementor_data }));
  await wp('POST', `/wp/v2/pages/${PAGE_ID}`, { meta: { _elementor_data: JSON.stringify(data) } });
  const ok = isApplied(dataOf(await readPage(PAGE_ID)));
  console.log(`  => live page ${PAGE_ID} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${dir}/page-${PAGE_ID}.json`);
  return ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('signage-answers-pages: ' + e.message);
      process.exit(2);
    },
  );
}
