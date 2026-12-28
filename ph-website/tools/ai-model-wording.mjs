#!/usr/bin/env node
// The AI model wording on four pages (23 Dec 2026, ticket jmvbW9v9PN8X4ans730C). ph-website/README.md -> "AI model wording: OpenAI,
// Anthropic, Google Gemini and LTX as example defaults".
//
// The product owner's statement of 23 Dec 2026: the default AI models come from OpenAI, Anthropic, Google Gemini and LTX. These are
// examples of the defaults. Any of them can be changed to any other model through the AI agent harness. Four pages said something
// else ("Leading providers are simply the defaults ...", "Amazon Bedrock and other leading models are the defaults ..."): the home
// page (2389), /ai-agents/ (6254), /amazon-signage/ (8877) and /digital-signage/ (7020). Each has ONE sentence pair swapped for the
// new wording, inside the page's own Elementor data. Nothing else on the page changes: no other sentence, no layout, no setting.
// The ?format=md twins and /llms-full.txt are rendered from the pages, so they carry the new wording by themselves.
//
// One description of the edits, applied the same way to a preview draft copy (a build) and to the live page (the Deploy session),
// over the WordPress REST API as the ph-mcp user (PH_WP_MCP_AUTH, never printed). Idempotent: a page that already carries the new
// wording is left as it is. A page is never replaced by a copy: the edit is made on the page's own current data, so another
// ticket's changes to the same page are kept. If a page no longer holds the old sentence exactly once (someone reworded it), nothing
// is changed on that page and the tool says so (exit 1).
//
//   node ph-website/tools/ai-model-wording.mjs plan                      what would change on the live pages (reads only)
//   node ph-website/tools/ai-model-wording.mjs preview --ticket <id>     a draft copy of each page with the edit (never a live page)
//   node ph-website/tools/ai-model-wording.mjs apply --snapshots <dir>   DEPLOY ONLY: snapshot each live page, then write the edit
//   node ph-website/tools/ai-model-wording.mjs check                     live pages carry the new wording and none of the old (exit 0)
//   node ph-website/tools/ai-model-wording.mjs check --public            the same, plus what a visitor is served: each page, its
//                                                                        ?format=md twin and /llms-full.txt (after the edge cache is cleared)
//   node ph-website/tools/ai-model-wording.mjs restore --snapshots <dir> DEPLOY ONLY: put back the four texts saved by apply (only
//                                                                        those settings: whatever else changed on a page since stays)

/** The four provider names, in the product owner's order. The one place they are typed. */
export const PROVIDERS = 'OpenAI, Anthropic, Google Gemini and LTX';

/** The canonical statement (PH Website Requirements H6.4), as each page words it after its own opening clause. */
const DEFAULTS = `The default models come from ${PROVIDERS}. These are examples of the defaults`;
const CHANGE = 'any of them can be changed to any other model, including your own, through the AI agent harness.';

/**
 * Per page: where the sentence is (`element`, `setting`), the text it replaces (`find`, as the page held it on 23 Dec 2026) and the
 * new text (`replace`), word for word from the ticket. `twin` is false for the one page with no ?format=md twin.
 */
export const EDITS = {
  2389: {
    name: 'Home',
    path: '/',
    twin: true,
    element: '1971c5d',
    setting: 'editor',
    find: 'The platform transforms the campaign creation workflow with a model-agnostic AI harness that uses the best available models to take every campaign from brief through to creative. Leading providers are simply the defaults it is first optimised for – switch to any model, including your own, as models evolve.',
    replace: `The platform transforms the campaign creation workflow with a model-agnostic AI agent harness that takes every campaign from brief through to creative. ${DEFAULTS} – ${CHANGE}`,
  },
  6254: {
    name: 'AI Agents',
    path: '/ai-agents/',
    twin: true,
    element: '82a9161',
    setting: 'description_text',
    find: 'A model-agnostic harness uses the best available models from brief to creative. Leading providers are only the defaults; use any model, including your own.',
    replace: `A model-agnostic AI agent harness takes each campaign from brief to creative. ${DEFAULTS}; ${CHANGE}`,
  },
  8877: {
    name: 'Amazon Signage',
    path: '/amazon-signage/',
    twin: false,
    element: 'd6abd7a',
    setting: 'description_text',
    find: 'A model-agnostic harness uses the best available model at every stage, from brief through to creative. Amazon Bedrock and other leading models are the defaults; switch to any model, including your own, as models evolve.',
    replace: `A model-agnostic AI agent harness takes every campaign from brief through to creative. ${DEFAULTS}; ${CHANGE}`,
  },
  7020: {
    name: 'Digital Signage',
    path: '/digital-signage/',
    twin: true,
    element: 'dc3b52e',
    setting: 'editor',
    find: 'The platform analyses how every campaign performs and optimises its next version to drive more revenue – through a model-agnostic AI harness. Leading models are the defaults; switch to any model, including your own, as models evolve.',
    replace: `The platform analyses how every campaign performs and optimises its next version to drive more revenue – through a model-agnostic AI agent harness. ${DEFAULTS}; ${CHANGE}`,
  },
};

/** Phrases only the old wording has. After the change none of them is anywhere in the four pages' copy. */
export const RETIRED = ['Leading providers', 'Leading models are the defaults', 'Amazon Bedrock and other leading models'];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DASH = '(?:–|—|&#8211;|&#8212;|&ndash;|&mdash;|-{1,3})';
const SPACE = '(?:\\s|&nbsp;|\\u00a0)+';

/**
 * A pattern for `text` as a page may hold it: WordPress stores an en dash as " - " in places and renders " – ", and an editor may
 * leave a non-breaking space or a line break between two words. A hyphen inside a word ("model-agnostic") stays a hyphen.
 */
export function pattern(text) {
  const src = text
    .split(/\s+/)
    .map((word) => (/^[–—]$/.test(word) ? DASH : esc(word)))
    .join(SPACE);
  return new RegExp(src, 'g');
}

/** How many times `text` is in `value`, typography tolerated. */
export const count = (value, text) => (String(value || '').match(pattern(text)) || []).length;

function find(elements, pred) {
  for (const e of elements || []) {
    if (pred(e)) return e;
    const hit = find(e.elements, pred);
    if (hit) return hit;
  }
  return null;
}

/** Every string in an element's settings (repeaters included), with its dotted path. Links, ids and CSS are skipped by the caller. */
function strings(node, path, out) {
  if (typeof node === 'string') out.push([path, node]);
  else if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) strings(v, path ? `${path}.${k}` : k, out);
  return out;
}

/** Every piece of copy on the page: [element id, setting path, text]. */
export function copyOf(data) {
  const out = [];
  const walk = (e) => {
    for (const [path, text] of strings(e.settings && !Array.isArray(e.settings) ? e.settings : {}, '', [])) out.push([e.id, path, text]);
    (e.elements || []).forEach(walk);
  };
  (data || []).forEach(walk);
  return out;
}

/** Each retired phrase still somewhere in the page's copy, as "phrase (element id, setting)". */
export function retiredIn(data) {
  const hits = [];
  for (const [id, path, text] of copyOf(data)) for (const phrase of RETIRED) if (text.includes(phrase)) hits.push(`"${phrase}" (${id}, ${path})`);
  return hits;
}

/**
 * Apply one page's edit to its Elementor data (the parsed _elementor_data array). Returns { data, changes, problems }: `data` is a
 * new array, `changes` says what was done, `problems` why nothing was (the sentence is not as it was: someone changed the page).
 */
export function applyEdits(pageId, data) {
  const edit = EDITS[pageId];
  if (!edit) throw new Error(`no edit for page ${pageId}`);
  if (!Array.isArray(data)) throw new Error(`page ${pageId}: Elementor data is not a list`);
  const out = JSON.parse(JSON.stringify(data));
  const changes = [];
  const problems = [];
  const el = find(out, (e) => e.id === edit.element);
  const cur = el && el.settings && !Array.isArray(el.settings) ? el.settings[edit.setting] : undefined;
  if (typeof cur !== 'string') {
    problems.push(`element ${edit.element} with its ${edit.setting} text not found; nothing changed`);
    return { data: out, changes, problems };
  }
  const olds = count(cur, edit.find);
  const news = count(cur, edit.replace);
  if (!olds && news === 1) changes.push(`${edit.element} ${edit.setting} already carries the new wording`);
  else if (olds !== 1 || news) {
    problems.push(`${edit.element} ${edit.setting} holds the old sentence ${olds} time(s) and the new one ${news} time(s), not once and never as on 23 Dec 2026; text left as it is`);
  } else {
    el.settings[edit.setting] = cur.replace(pattern(edit.find), () => edit.replace);
    changes.push(`${edit.element} ${edit.setting}: the model sentence now names ${PROVIDERS} as examples of the defaults`);
  }
  return { data: out, changes, problems };
}

/** True when the page's data carries the new sentence, exactly once where it belongs, and no retired phrase anywhere. */
export function isApplied(pageId, data) {
  const edit = EDITS[pageId];
  const el = edit && Array.isArray(data) && find(data, (e) => e.id === edit.element);
  const cur = el && el.settings && !Array.isArray(el.settings) ? el.settings[edit.setting] : undefined;
  return typeof cur === 'string' && count(cur, edit.replace) === 1 && !count(cur, edit.find) && !retiredIn(data).length;
}

/** The text of a served page (HTML or markdown) as a reader sees it: tags dropped, entities decoded, white space single. */
export function plain(served) {
  return String(served || '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#8211;|&ndash;/g, '–')
    .replace(/&nbsp;|&#160;|\u00a0/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

/** What is wrong with a served copy of a page: the new sentence missing, or a retired phrase still there. Empty when it is right. */
export function servedProblems(pageId, served) {
  const text = plain(served);
  const out = [];
  if (!text.includes(EDITS[pageId].replace)) out.push('the new sentence is not there');
  for (const phrase of RETIRED) if (text.includes(phrase)) out.push(`still says "${phrase}"`);
  return out;
}

/* ------------------------------------------------------------------ WordPress REST (ph-mcp) */

const SITE = 'https://personalisationhub.com';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) ph-website-tools';

async function wp(method, path, body) {
  const auth = process.env.PH_WP_MCP_AUTH;
  if (!auth) throw new Error('PH_WP_MCP_AUTH is not set');
  for (let i = 0; ; i++) {
    const r = await fetch(SITE + '/wp-json' + path, {
      method,
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json', 'User-Agent': UA },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    // Cloudflare in front of the site sometimes answers 429 or a "Just a moment..." challenge page. A read is retried; a write only
    // when the answer is Cloudflare's own page, which never reached WordPress.
    const edge = (r.status === 429 || r.status === 503) && (method === 'GET' || /Just a moment|cloudflare/i.test(text));
    if (edge && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`${method} ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}

/** A public page as a signed-out visitor gets it, past the edge cache (`nc` is a throwaway query). */
async function served(path) {
  const url = SITE + path + (path.includes('?') ? '&' : '?') + 'nc=' + Date.now();
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    const text = await r.text();
    if ((r.status === 429 || r.status === 503) && i < 4) {
      await new Promise((s) => setTimeout(s, 10000 * (i + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`GET ${path}: HTTP ${r.status}`);
    return text;
  }
}

const readPage = (id) => wp('GET', `/wp/v2/pages/${id}?context=edit`);
const dataOf = (page) => JSON.parse(page.meta._elementor_data || '[]');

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
  if (!['plan', 'preview', 'apply', 'check', 'restore'].includes(cmd)) {
    console.error('usage: ai-model-wording.mjs plan | preview --ticket <id> | apply --snapshots <dir> | check [--public] | restore --snapshots <dir>');
    return 2;
  }
  const fs = await import('node:fs');
  let rc = 0;
  for (const id of Object.keys(EDITS).map(Number)) {
    const edit = EDITS[id];
    if (cmd === 'restore') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('restore needs --snapshots <dir>');
      const file = `${dir}/page-${id}.json`;
      if (!fs.existsSync(file)) {
        console.log(`${id} ${edit.name}: no snapshot in ${dir}, left as it is`);
        continue;
      }
      const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Only this ticket's one setting goes back, on the page as it is now: another ticket's later change to the page is kept.
      const now = dataOf(await readPage(id));
      const el = find(now, (e) => e.id === snap.element);
      if (!el || typeof snap.value !== 'string') {
        console.log(`${id} ${edit.name}: element ${snap.element} is not on the page any more, NOT restored`);
        rc = 1;
        continue;
      }
      el.settings[snap.setting] = snap.value;
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(now) } });
      const back = find(dataOf(await readPage(id)), (e) => e.id === snap.element);
      const same = !!back && back.settings[snap.setting] === snap.value;
      console.log(`${id} ${edit.name}: ${snap.element} ${snap.setting} ${same ? 'restored from' : 'NOT equal to'} ${file}`);
      if (!same) rc = 1;
      continue;
    }
    const page = await readPage(id);
    const live = dataOf(page);
    if (cmd === 'check') {
      const ok = isApplied(id, live);
      console.log(`${ok ? 'OK  ' : 'MISSING'} ${id} ${edit.name}${ok ? '' : retiredIn(live).map((h) => '\n  ! still ' + h).join('')}`);
      if (!ok) rc = 1;
      if (argv.includes('--public')) {
        for (const path of [edit.path, ...(edit.twin ? [edit.path + '?format=md'] : [])]) {
          const bad = servedProblems(id, await served(path));
          console.log(`  ${bad.length ? 'WRONG' : 'ok   '} ${path}${bad.length ? ': ' + bad.join('; ') : ''}`);
          if (bad.length) rc = 1;
        }
      }
      continue;
    }
    const { data, changes, problems } = applyEdits(id, live);
    console.log(`${id} ${edit.name} (${edit.path}), status ${page.status}, modified ${page.modified_gmt}`);
    for (const c of changes) console.log('  - ' + c);
    for (const p of problems) console.log('  ! ' + p);
    if (problems.length) {
      rc = 1;
      if (cmd !== 'plan') continue; // never write, or preview, a page the edit could not be made on
    }
    if (cmd === 'plan') continue;
    if (cmd === 'preview') {
      const ticket = arg('--ticket');
      if (!ticket) throw new Error('preview needs --ticket <id>');
      const title = `${page.title.raw} (preview ${ticket})`;
      const found = await wp('GET', `/wp/v2/pages?context=edit&status=draft&per_page=100&search=${encodeURIComponent('(preview ' + ticket + ')')}`);
      const old = found.find((p) => p.title.raw === title);
      const body = { title, status: 'draft', template: page.template, comment_status: 'closed', ping_status: 'closed', meta: copyMeta(page, data) };
      const made = old ? await wp('POST', `/wp/v2/pages/${old.id}`, body) : await wp('POST', '/wp/v2/pages', body);
      const back = await readPage(made.id);
      const same = JSON.stringify(dataOf(back)) === JSON.stringify(data);
      console.log(`  => draft ${made.id} "${back.title.raw}" status ${back.status}, comments ${back.comment_status}, data ${same ? 'equal to the edited copy' : 'DIFFERS'}, new wording ${isApplied(id, dataOf(back)) ? 'there' : 'MISSING'}`);
      if (back.status !== 'draft' || !same || !isApplied(id, dataOf(back))) rc = 1;
    }
    if (cmd === 'apply') {
      const dir = arg('--snapshots');
      if (!dir) throw new Error('apply needs --snapshots <dir> (the page is saved there before it is changed)');
      fs.mkdirSync(dir, { recursive: true });
      if (!fs.existsSync(`${dir}/page-${id}.json`)) fs.writeFileSync(`${dir}/page-${id}.json`, JSON.stringify({ id, modified_gmt: page.modified_gmt, title: page.title.raw, element: edit.element, setting: edit.setting, value: find(live, (e) => e.id === edit.element).settings[edit.setting], _elementor_data: page.meta._elementor_data }));
      await wp('POST', `/wp/v2/pages/${id}`, { meta: { _elementor_data: JSON.stringify(data) } });
      const back = await readPage(id);
      const ok = isApplied(id, dataOf(back));
      console.log(`  => live page ${id} ${ok ? 'written and read back' : 'NOT as expected after the write'}; snapshot ${dir}/page-${id}.json`);
      if (!ok) rc = 1;
    }
  }
  if (cmd === 'check' && argv.includes('--public')) {
    // /llms-full.txt holds every page's text: all three twinned pages' new sentences are in it and no retired phrase is.
    const full = plain(await served('/llms-full.txt'));
    const bad = [];
    for (const id of Object.keys(EDITS).map(Number)) if (EDITS[id].twin && !full.includes(EDITS[id].replace)) bad.push(`${EDITS[id].name}'s new sentence is not there`);
    for (const phrase of RETIRED) if (full.includes(phrase)) bad.push(`still says "${phrase}"`);
    console.log(`  ${bad.length ? 'WRONG' : 'ok   '} /llms-full.txt${bad.length ? ': ' + bad.join('; ') : ''}`);
    if (bad.length) rc = 1;
  }
  return rc;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).then(
    (rc) => process.exit(rc),
    (e) => {
      console.error('ai-model-wording: ' + e.message);
      process.exit(2);
    },
  );
}
