// node ph-website/tests/answer-layouts.test.mjs : the three question layouts and the check that enforces them, offline (28 Dec 2026,
// ticket 4D9SNyNGOEJFy1ouasHn). ph-website/README.md -> "Questions in the top half of a page".
// 1. The renderer (answer-layouts.php): every published word once and in order, a long answer divided only at a sentence end, and a
//    ?format=md twin equal to the plain list's. 2. The Elementor builder (tools/answer-layouts.mjs) refuses an unfinished section, and
//    main.php loads the stylesheet for its class. 3. The review page is current. 4. In Chromium, under the site kit's own heading and
//    link styles: the industry pages' type, spacing and left edge, 4 / 2 / 1 columns, no sideways scroll, a <details> that opens from
//    the keyboard. 5. The check (answer-layouts.mjs) against a local site: what passes, what fails, and exit 0 / 1 / 2.
// Parts 4 and 5 are skipped when Playwright is not installed.
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { band, icons, php, splitBand, splitHtml, stepsHtml, tilesHtml } from '../tools/answer-layouts.mjs';
import { page as reviewPage } from '../tools/build-answer-layouts-review.mjs';
import { reviewHtml as signagePage } from '../tools/signage-answers-pages.mjs';
import { filled, page as howToPage } from '../tools/build-how-to-steps-review.mjs';
import { excuse, exitCode, LISTED } from './answer-layouts.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SNIP = path.join(root, 'snippets', 'ph-industry-enhancements');
let n = 0;
const ok = (c, m) => { n++; assert.ok(c, m); };
const eq = (a, b, m) => { n++; assert.deepStrictEqual(a, b, m); };
const words = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const markdown = (h) => execFileSync('php', ['-r', `require ${JSON.stringify(path.join(root, 'snippets', 'ph-agent-endpoint', 'lib.php'))};echo AngieSnippets\\PhAgentEndpoint___ID__\\html_to_markdown(stream_get_contents(STDIN));`], { input: h, encoding: 'utf8' });

/* 1. The renderer */
const LONG = '<p>One short sentence. Tools vs. people, e.g. In a store, is <a href="/x/">a link. With a stop</a> inside it and it goes on for a good while so that it is long. The third sentence is here to take the paragraph well past the limit that a tile has for its opening text, which is 220 characters.</p><ul><li>A point</li></ul>';
const [open1, rest1] = php('ans_opening', LONG);
eq(open1, '<p>One short sentence. Tools vs. people, e.g. In a store, is <a href="/x/">a link. With a stop</a> inside it and it goes on for a good while so that it is long.</p>', 'cut at the last whole sentence that fits, not inside the link or after e.g.');
eq(words(open1 + ' ' + rest1), words(LONG), 'opening + rest is the answer, word for word');
eq(php('ans_opening', '<p>Short.</p>'), ['<p>Short.</p>', ''], 'a short answer has no rest');
eq(php('ans_opening', 'Plain text.'), ['<p>Plain text.</p>', ''], 'plain text is one paragraph');
eq(php('ans_opening', ''), ['', ''], 'an empty answer stays empty');
const single = '<p>' + 'word '.repeat(80).trim() + '.</p>';
eq(php('ans_opening', single), [single, ''], 'one long sentence is never cut');
eq(php('ans_opening', '<ul><li>a</li></ul>'), ['<ul><li>a</li></ul>', ''], 'a list first stays whole');

const item = (over = {}) => ({ q: 'What is it?', html: LONG, icon: 'lock', ...over });
const tiles = tilesHtml({ id: 't', heading: 'Questions "answered"', eyebrow: 'E', items: [item(), item({ html: '<p>Short.</p>' }), item({ href: '#full' })] });
eq((tiles.match(/<details/g) || []).length, 1, 'details only for the long answer without a link down');
ok(tiles.includes('<a class="ph-ans-more" href="#full" aria-label="Read the full answer: What is it?">'), 'href: a named link down to the full answer');
eq(words(tiles), words(`E Questions "answered" What is it? ${LONG} What is it? Short. What is it? ${open1}`), 'the tiles say the published words once, and nothing else');
ok(!markdown(tiles).includes('Read the full answer') && !/^### *$/m.test(markdown(tiles)), 'the control adds nothing to the twin');
ok(tiles.includes('Questions &quot;answered&quot;'), 'headings are escaped');

const howto = JSON.parse(execFileSync('php', ['-r', `define('ABSPATH','/');require ${JSON.stringify(path.join(SNIP, 'industry-answers.php'))};echo json_encode(AngieSnippets\\PhIndustryEnhancements_10063\\ind_answers('retail-media')['howto']);`], { encoding: 'utf8' }));
const oldList = `<h2>${howto.q}</h2><ol>${howto.steps.map(([a, b]) => `<li><strong>${a}.</strong> ${b}</li>`).join('')}</ol>`;
const steps = stepsHtml({ hid: 'ph-ind-howto-h', heading: howto.q, steps: howto.steps.map(([a, b]) => [a + '.', b]) });
eq(markdown(steps), markdown(oldList), 'the step tiles have the same twin as the plain list they replace');
ok(steps.includes('<h2 class="ph-ans-h" id="ph-ind-howto-h">'), 'the anchor the HowTo JSON-LD links to can be kept');

const IMG = ['https://x/i.webp', 'A "store"', 800, 600];
const split = splitHtml({ heading: 'Why?', html: '<p>Because.</p>', img: IMG, flip: true, width: 1280, tone: 'pink', below: '<table></table>' });
ok(/^<section class="ph-ans ph-ans-split ph-ans-t-pink ph-ans-w1280 ph-ans-flip"/.test(split) && split.includes('alt="A &quot;store&quot;" width="800" height="600" loading="lazy"') && split.includes('<div class="ph-ans-below"><table>'), 'split: classes, a lazy image with its size and alt text, the detail under the columns');
ok(/ph-ans-t-orange"/.test(splitHtml({ heading: 'Why?', html: '<p>B.</p>', img: IMG, tone: 'x"', width: 5 })), 'an unknown tone or width falls back');

const points = php('ans_points_html', [['Lead.', 'Text &amp; more.', 'lock'], ['Two.', 'Text.', 'nope']]);
eq(markdown(points), '- **Lead.** Text & more.\n- **Two.** Text.\n', 'the icon list has a plain list\'s twin');
const links = php('ans_links_html', { heading: 'Pages', intro: '<p>Pick.</p>', items: [{ label: 'A "b"', href: '/a/', text: 'about a.', icon: 'tv' }] });
eq(markdown(links), markdown('<h2>Pages</h2><p>Pick.</p><ul><li><a href="/a/">A "b"</a>: about a.</li></ul>'), 'link tiles have a plain list\'s twin');
const table = php('ans_table_html', { label: 'T "x"', cols: ['K', 'Us', 'Them'], rows: [['r', 'a', '<em>b</em>']], us: 1 });
ok(markdown(table).includes('| K | Us | Them |') && (table.match(/class="ph-ans-us"/g) || []).length === 2 && table.includes('aria-label="T &quot;x&quot;"') && table.includes('<td data-label="Them"><em>b</em></td>'), 'table: twin, one tinted column, labels for the phone cards');
ok(!php('ans_table_html', { label: 'T', cols: ['K', 'V'], rows: [['r', 'a']], us: -1 }).includes('ph-ans-us'), 'no column is tinted when none is ours');

/* 2. The Elementor builder */
for (const [bad, why] of [
  [() => splitHtml({ heading: 'Why?', html: '<p>B.</p>' }), /image or a figure/], [() => splitHtml({ heading: 'Why?', html: '<p>B.</p>', img: ['a', '', 1, 1] }), /alt text/],
  [() => splitHtml({ heading: '', html: 'x', img: IMG }), /heading/], [() => tilesHtml({ heading: 'H', items: [item(), item()] }), /3 or 4 tiles, not 2/],
  [() => tilesHtml({ heading: 'H', items: [item(), item(), item({ icon: 'nope' })] }), /no icon/], [() => stepsHtml({ heading: 'H', steps: [['a', 'b']] }), /two or more/], [() => band('xyz', ''), /hex/],
]) { n++; assert.throws(bad, why); }
const el = splitBand('a1b2c3d', { heading: 'Why?', html: '<p>B.</p>', img: IMG });
ok(el.elType === 'container' && el.settings.css_classes === 'ph-ans-band' && el.elements.length === 1 && el.elements[0].widgetType === 'html' && el.elements[0].id !== el.id, 'one container with one HTML widget');
eq([php('ans_in', JSON.stringify([el])), php('ans_in', '[{"id":"a"}]'), php('ans_in', ''), php('ans_in', null)], [true, false, false, false], 'ans_in() finds a layout in the page data');
const main = fs.readFileSync(path.join(SNIP, 'main.php'), 'utf8');
ok(/require_once __DIR__ \. '\/answer-layouts\.php';/.test(main) && /ans_in\( get_post_meta\( get_queried_object_id\(\), '_elementor_data', true \) \)/.test(main), 'main.php loads the stylesheet for a page with a layout');
ok(icons().length > 20 && icons().includes('help'), 'the icon set has its fallback');
const files = JSON.parse(fs.readFileSync(path.join(root, 'snippets', 'MANIFEST.json'), 'utf8')).find((e) => e.id === 10063).files;
for (const f of ['answer-layouts.php', 'enhance.css', 'industry-answers.php', 'industry-faq.php', 'main.php']) {
  const b = fs.readFileSync(path.join(SNIP, f)), m = files.find((x) => x.name === f);
  ok(m && m.bytes === b.length && m.sha256 === createHash('sha256').update(b).digest('hex'), 'MANIFEST.json lists ' + f + ' with its bytes and sha256');
}

/* 3. The review page; the README rule */
eq(fs.readFileSync(path.join(root, 'review', 'answer-layouts.html'), 'utf8'), reviewPage(), 'review/answer-layouts.html is current (node ph-website/tools/build-answer-layouts-review.mjs)');
eq(fs.readFileSync(path.join(root, 'review', 'how-to-steps.html'), 'utf8'), howToPage(), 'review/how-to-steps.html is current (node ph-website/tools/build-how-to-steps-review.mjs)');
ok(/^## Questions in the top half of a page/m.test(fs.readFileSync(path.join(root, 'README.md'), 'utf8')), 'README has the rule');

/* 5a. The check's own logic */
eq([exitCode([{ questions: [], error: '' }]), exitCode([{ questions: [], error: 'x' }]), exitCode([{ questions: [], error: 'x' }, { questions: [{ ok: false }], error: '' }])], [0, 2, 1], 'a fail beats could-not-check');
const row = { q: LISTED[0][1], ok: false, where: 'plain text' };
eq([excuse([row], '/')[0].ok, excuse([row], '/digital-signage/')[0].ok], [true, false], 'a listed heading is excused on its own page only');

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log(`answer-layouts: ${n} checks passed; playwright not installed here, the rendered checks are skipped`); process.exit(0); }

/* A local site: the review page under the kit's styles, and fixture pages for the check */
const fill = '<div style="height:3000px"></div>';
const doc = (body) => `<!doctype html><html><head><link rel="stylesheet" href="/enhance.css"></head><body>${body}${fill}</body></html>`;
const PAGES = {
  '/good/': doc(split + tiles + steps + '<div class="ph-ind-sec"><h2>Designed?</h2><svg width="20" height="20"></svg></div>'),
  '/plain/': doc('<div id="ph-x"><h2>Is this plain?</h2><p>Yes.</p></div>'),
  '/text-only/': doc('<div class="ph-ind-sec" id="lead"><h2>Only text?</h2><p>Yes.</p></div>'),
  '/low/': `<!doctype html><body>${fill}<h2>Low down?</h2></body>`,
  '/faq/': doc('<div class="ph-faq-loop"><h3>In the FAQ?</h3></div><section class="ph-ai-facts"><h2>What should I know?</h2></section><h2 style="display:none">Hidden?</h2><h2>No question</h2>'),
  '/nocss/': '<!doctype html><head><link rel="stylesheet" href="/busy.css"></head><body><p>x</p></body>',
};
// The how-to steps where the three retail media pages show them (ticket u7ejVOHRq0KHR9sTPVck): in Elementor containers with their own width and padding.
const HOW = { '/how-rmn/': 'run-your-own-rmn', '/how-retail/': 'retail-media', '/how-white/': 'white-label-retail-media-platform' };
const mounts = filled();
for (const [url, key] of Object.entries(HOW)) PAGES[url] = doc(`<style>body{margin:0}.kit>div[id]{max-width:1200px;padding:8px 24px 48px;margin:0 auto;box-sizing:border-box}</style><div class="kit">${mounts[key]}</div>`);
const KIT = '<style>.kit h1,.kit h2,.kit h3{font:600 40px/1.2 Roboto,Arial;text-transform:capitalize;color:#181A1F;margin:0 0 20px}.kit p{margin:0 0 14px;font:400 18px/1.5 Arial;color:#181A1F}.kit a{font:500 18px Arial;text-transform:capitalize;color:#179BC2}.kit li{font-size:18px}</style>';
let index = [];
const server = http.createServer((q, r) => {
  const p = q.url.split('?')[0], at = 'http://127.0.0.1:' + server.address().port;
  const send = (c, t, b) => { r.writeHead(c, { 'content-type': t }); r.end(b); };
  if (p === '/enhance.css' || p.endsWith('/enhance.css')) return send(200, 'text/css', fs.readFileSync(path.join(SNIP, 'enhance.css')));
  if (p === '/busy.css') return send(429, 'text/plain', '');
  if (p === '/sitemaps.xml') return send(200, 'text/xml', `<loc>${at}/page-sitemap1.xml</loc><loc>${at}/post-sitemap1.xml</loc>`);
  if (p === '/page-sitemap1.xml') return send(200, 'text/xml', index.map((x) => `<loc>${at}${x}</loc>`).join(''));
  if (p === '/review/answer-layouts.html') return send(200, 'text/html', reviewPage().replace('</head>', KIT + '</head>').replace('<body>', '<body class="kit">'));
  if (p === '/review/digital-signage.html') return send(200, 'text/html', signagePage().replace('</head>', KIT + '</head>').replace('<body>', '<body class="kit">'));
  return PAGES[p] ? send(200, 'text/html', PAGES[p]) : send(404, 'text/html', 'none');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;
const cli = (...args) => new Promise((res) => {
  const c = spawn(process.execPath, [path.join(root, 'tests', 'answer-layouts.mjs'), '--site', base, ...args]);
  let out = '';
  c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d));
  c.on('close', (code) => res({ code, out }));
});
const browser = await chromium.launch();
try {
  /* 4. Rendered */
  const view = async (width, query = '?bare') => {
    const g = await browser.newPage({ viewport: { width, height: 900 } });
    await g.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
    await g.goto(base + '/review/answer-layouts.html' + query, { waitUntil: 'load' });
    return g;
  };
  const measure = (g) => g.evaluate(() => {
    const css = (s, k) => getComputedStyle(document.querySelector(s))[k], box = (s) => document.querySelector(s).getBoundingClientRect();
    const cols = (s) => new Set([...document.querySelectorAll(s)].map((e) => Math.round(e.getBoundingClientRect().left))).size;
    return {
      scroll: document.documentElement.scrollWidth - innerWidth, lefts: [...new Set([...document.querySelectorAll('.ph-ans-wrap')].map((e) => e.getBoundingClientRect().left + parseFloat(getComputedStyle(e).paddingLeft)))],
      pad: css('.ph-ans', 'paddingTop'), h: [css('.ph-ans-h', 'fontSize'), css('.ph-ans-h', 'fontWeight'), css('.ph-ans-h', 'color'), css('.ph-ans-h', 'textTransform'), css('.ph-ans-h', 'marginBottom')],
      p: [css('.ph-ans-split .ph-ans-body p', 'fontSize'), css('.ph-ans-split .ph-ans-body p', 'color')], card: [css('.ph-ans-card', 'borderRadius'), css('.ph-ans-card', 'padding'), css('.ph-ans-card-h', 'fontSize'), css('.ph-ans-card .ph-ans-body p', 'fontSize')],
      tiles: cols('#tiles .ph-ans-card'), steps: cols('#steps .ph-ans-card'), tops: [...document.querySelectorAll('.ph-ans-split')].map((s) => Math.sign(s.querySelector('.ph-ans-media').getBoundingClientRect().top - s.querySelector('.ph-ans-copy').getBoundingClientRect().bottom)),
      side: [box('#split-right .ph-ans-media').left > box('#split-right .ph-ans-copy').left, box('#split-left .ph-ans-media').left > box('#split-left .ph-ans-copy').left], more: box('summary.ph-ans-more').height,
      equal: new Set([...document.querySelectorAll('#tiles .ph-ans-card')].map((e) => Math.round(e.getBoundingClientRect().width))).size,
    };
  });
  const [wide, tablet, phone] = await Promise.all([1440, 820, 390].map((w) => view(w)));
  const [w, t, m] = await Promise.all([wide, tablet, phone].map(measure));
  eq([w.scroll, t.scroll, m.scroll], [0, 0, 0], 'no sideways scroll at 1440, 820 or 390');
  eq([w.lefts, m.lefts], [[140], [20]], "the industry pages' left edge: 140px at 1440, 20px at 390");
  eq([w.pad, t.pad, m.pad], ['104px', '80px', '64px'], 'section spacing');
  eq(w.h, ['46px', '700', 'rgb(28, 37, 64)', 'none', '0px'], "the industry pages' h2, over the kit's");
  eq([t.h[0], m.h[0]], ['38px', '30px'], 'h2 on a tablet and a phone');
  eq([w.p, w.card], [['17px', 'rgb(90, 100, 121)'], ['20px', '26px', '17px', '15.5px']], 'answer text and cards');
  eq([w.tiles, t.tiles, m.tiles, w.steps, t.steps, m.steps, w.equal], [4, 2, 1, 5, 2, 1, 1], 'columns: four equal tiles and five steps in a row, two on a tablet, one on a phone');
  eq(w.side, [true, false], 'split: image right, then left');
  ok(m.tops.every((x) => x < 0), 'on a phone the image is above its copy');
  ok(w.more >= 44, 'the control is 44px tall');
  eq(await wide.evaluate(() => [1216, 1280].map((w) => { const e = document.querySelector('#steps'); e.classList.add('ph-ans-w' + w); const x = e.querySelector('.ph-ans-h').getBoundingClientRect().left; e.classList.remove('ph-ans-w' + w); return x; })), [112, 80], "the other pages' left edges at 1440");
  await phone.focus('summary.ph-ans-more');
  await phone.keyboard.press('Enter');
  eq(await phone.evaluate(() => [document.querySelector('.ph-ans-full').open, document.documentElement.scrollWidth - innerWidth, getComputedStyle(document.querySelector('summary.ph-ans-more'), '::before').content]), [true, 0, '"Read the full answer"'], 'the rest opens from the keyboard');
  const both = await view(1440, '?view=both');
  await both.waitForFunction(() => [...document.querySelectorAll('iframe')].every((f) => f.contentDocument.querySelector('.ph-ans') && parseInt(f.style.height) > 1000));
  eq(await both.evaluate(() => [...document.querySelectorAll('iframe')].map((f) => f.contentWindow.innerWidth)), [1440, 390], 'the side by side view has a true 1440px and 390px page');

  /* 4b. The parts, on the /digital-signage/ review page */
  const parts = await Promise.all([1440, 820, 390].map(async (width) => {
    const g = await browser.newPage({ viewport: { width, height: 900 } });
    await g.route((u) => u.hostname !== '127.0.0.1', (r) => r.abort());
    await g.goto(base + '/review/digital-signage.html?bare', { waitUntil: 'load' });
    return g.evaluate(() => {
      const rows = (s) => { const m = new Map(); for (const e of document.querySelectorAll(s)) { const y = Math.round(e.getBoundingClientRect().top); m.set(y, (m.get(y) || 0) + 1); } return [...m.values()]; };
      const link = document.querySelector('.ph-ans-link'), card = link.closest('.ph-ans-card').getBoundingClientRect();
      return {
        scroll: document.documentElement.scrollWidth - innerWidth, points: rows('.ph-ans-points > li'), links: rows('.ph-ans-links li'),
        row: getComputedStyle(document.querySelector('.ph-ans-table tbody tr')).display, left: document.querySelector('.ph-ans-h').getBoundingClientRect().left,
        inside: [...document.querySelectorAll('.ph-ans-card')].every((c) => c.scrollWidth <= c.clientWidth + 1),
        whole: (() => { link.scrollIntoView({ block: 'center' }); const b = link.closest('.ph-ans-card').getBoundingClientRect(); return document.elementFromPoint(b.right - 30, b.bottom - 12) === link; })(), tall: card.height >= 44,
      };
    });
  }));
  eq(parts.map((x) => x.scroll), [0, 0, 0], 'the parts: no sideways scroll at 1440, 820 or 390');
  eq(parts.map((x) => x.points), [[4, 3], [2, 2, 2, 1], [1, 1, 1, 1, 1, 1, 1]], 'seven points: four and three, then two in a row, then one');
  eq(parts.map((x) => x.links), [[4, 4], [2, 2, 2, 2], [1, 1, 1, 1, 1, 1, 1, 1]], 'eight link tiles: two rows of four, then two in a row, then one');
  eq(parts.map((x) => x.row), ['table-row', 'table-row', 'block'], 'a table row is a card on a phone only');
  ok(parts.every((x) => x.inside && x.whole && x.tall) && parts[0].left === 80, 'text stays inside its card, the whole tile is the link, and the left edge is the feature pages\' 80px');

  /* 4c. The three how-to sections: their page's left edge, H2 and columns at each width; the table in line with the cards */
  const how = async (url, width) => {
    const g = await browser.newPage({ viewport: { width, height: 900 } });
    await g.goto(base + url, { waitUntil: 'load' });
    const m = await g.evaluate(() => {
      const left = (s) => { const e = document.querySelector(s); return e && Math.round(e.getBoundingClientRect().left); }, h = getComputedStyle(document.querySelector('#ph-ind-howto-h'));
      const cards = [...document.querySelectorAll('.ph-ans-card')], frame = document.querySelector('.ph-ind-compare-scroll'), empty = document.querySelector('#ph-ind-compare');
      const table = frame && [left('.ph-ind-compare-scroll'), left('#ph-ind-compare-h'), Math.round(frame.getBoundingClientRect().right - cards[cards.length - 1].getBoundingClientRect().right), getComputedStyle(document.querySelector('#ph-ind-compare-h')).fontSize === h.fontSize, frame.scrollWidth > frame.clientWidth];
      return { at: [left('.ph-ans-eyebrow'), left('#ph-ind-howto-h'), left('.ph-ans-card')], h: [h.fontSize, h.fontWeight, h.color], cols: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size, fit: cards.every((c) => c.scrollWidth <= c.clientWidth), scroll: document.documentElement.scrollWidth - innerWidth, table, empty: empty.getBoundingClientRect().height };
    });
    await g.close();
    return m;
  };
  const INK = 'rgb(24, 26, 31)', NAVY = 'rgb(28, 37, 64)';
  await Promise.all([
    ['/how-rmn/', 1440, 112, ['40px', '600', INK], 5], ['/how-rmn/', 1100, 32, ['40px', '600', INK], 5], ['/how-rmn/', 1024, 32, ['34px', '600', INK], 2], ['/how-rmn/', 390, 16, ['28px', '600', INK], 1],
    ['/how-retail/', 1440, 140, ['46px', '700', NAVY], 5], ['/how-retail/', 1024, 40, ['38px', '700', NAVY], 2], ['/how-retail/', 390, 20, ['30px', '700', NAVY], 1],
    ['/how-white/', 1920, 90, ['40px', '600', INK], 5, false], ['/how-white/', 1440, 90, ['40px', '600', INK], 5, false], ['/how-white/', 1100, 90, ['40px', '600', INK], 2, false], ['/how-white/', 1024, 30, ['40px', '600', INK], 2, false], ['/how-white/', 390, 30, ['30px', '600', INK], 1, true],
  ].map(async ([url, width, left, h, cols, scrolls]) => {
    const m = await how(url, width);
    eq([m.at, m.h, m.cols, m.fit, m.scroll], [[left, left, left], h, cols, true, 0], `${url} at ${width}px: left edge, heading, columns, nothing cut off, no sideways scroll`);
    if (url === '/how-white/') eq([m.table, m.empty], [[left, left, 0, true, scrolls], 0], `${url} at ${width}px: the table has the cards' edges and the section heading, scrolls only in its own frame, and its old container takes no room`);
  }));

  /* 5b. The check against the local site */
  index = ['/good/', '/low/', '/faq/'];
  const [good, bad, busy, gone, draft] = await Promise.all([cli(), cli('--pages', '/plain/,/text-only/,/good/'), cli('--pages', 'nocss'), cli('--pages', '/missing/,/plain/'), cli('--url', `draft=${base}/plain/`)]);
  const steps3 = await cli('--pages', Object.keys(HOW).join(','));
  ok(steps3.code === 0 && /3 pages, 0 with/.test(steps3.out) && (steps3.out.match(/steps layout/g) || []).length === 4, 'the three how-to sections pass, the table heading included: ' + steps3.out);
  ok(good.code === 0 && /3 pages, 0 with/.test(good.out) && ['split', 'tiles', 'steps'].every((k) => good.out.includes(k + ' layout')) && good.out.includes('designed section'), 'the three layouts, a designed section, the lower half and the FAQ pass: ' + good.out);
  ok(bad.code === 1 && /FAIL +\/plain\/\n.*"Is this plain\?" \(plain text in #ph-x\)/.test(bad.out) && /FAIL +\/text-only\/\n.*text-only section #lead/.test(bad.out) && /PASS +\/good\//.test(bad.out), 'plain and text-only questions fail, named: ' + bad.out);
  ok(busy.code === 2 && /COULD NOT CHECK/.test(busy.out), 'a rate-limited stylesheet is could-not-check: ' + busy.out);
  ok(gone.code === 1 && /COULD NOT CHECK \/missing\/: answered HTTP 404/.test(gone.out), 'a failing page still fails beside one that could not be read: ' + gone.out);
  ok(draft.code === 1 && /FAIL +draft/.test(draft.out), '--url checks another address');
} finally {
  await browser.close();
  server.close();
}
console.log(`answer-layouts: all ${n} checks passed`);
