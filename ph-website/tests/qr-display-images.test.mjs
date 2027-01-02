// node ph-website/tests/qr-display-images.test.mjs : store display images with a small QR panel (ph-website/tools/qr-display-images.mjs;
// ticket aSN5E9OeoDPPLlsQ0NdY). Pure functions and repo files only, no network.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { MEDIA, OLD, TARGETS, PAGES, edit, swapData, swapContent, pictures, publicProblems, mediaUrl } from '../tools/qr-display-images.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let fails = 0;
let count = 0;
const ok = (c, m) => { count++; if (!c) { fails++; console.error('FAIL: ' + m); } };

// The images: the size of the picture each replaces, a descriptive name, alt text that says what is shown.
for (const t of TARGETS) {
  const m = MEDIA[t.media];
  ok(m.w === OLD[t.old].w && m.h === OLD[t.old].h, `${t.path}: same size as the picture it replaces`);
}
for (const [k, m] of Object.entries(MEDIA)) {
  ok(/^store-(display|kiosk)-campaign-scan-to-(join-queue|check-in)-qr\.webp$/.test(m.file), `${k}: descriptive file name`);
  ok(/playing a campaign/.test(m.alt) && /small scan-to-(join|check-in) QR code in the bottom right corner/.test(m.alt), `${k}: the alt text names the campaign and the small QR code`);
  ok(!/full.?screen QR|personaliz|[–—"]/i.test(m.alt), `${k}: alt text copy rules`);
}
ok(PAGES.length === 22 && new Set(PAGES).size === 22, 'check --public reads every page of the ticket and the article whose picture changes');

// The swap on Elementor data, V3 and V4.
const v3 = (id, url) => ({ id: 'a1', widgetType: 'image', settings: { image: { url, id, size: '', alt: '', source: 'library' }, width: { size: 100 } }, elements: [] });
const v4 = (id) => ({ id: 'b1', widgetType: 'e-image', settings: { image: { $$type: 'image', value: { src: { $$type: 'image-src', value: { id: { $$type: 'image-attachment-id', value: id } } } } } }, elements: [] });
const other = { id: 'c1', widgetType: 'image', settings: { image: { url: 'https://personalisationhub.com/wp-content/uploads/2026/11/8-1.webp', id: 10486, alt: '' } }, elements: [] };
const kiosk = [{ id: 'x', elements: [v3(10483, 'https://personalisationhub.com/wp-content/uploads/2026/11/8.webp'), other] }];
const was = JSON.stringify(kiosk);
const r = swapData(kiosk, 10483, MEDIA.kiosk);
ok(JSON.stringify(kiosk) === was && r.swapped === 1, 'one picture swapped, the input untouched');
const im = r.data[0].elements[0].settings.image;
ok(im.id === 12061 && im.url === mediaUrl(MEDIA.kiosk) && im.alt === MEDIA.kiosk.alt && im.source === 'library', 'V3: id, address and alt text');
ok(JSON.stringify(r.data[0].elements[1]) === JSON.stringify(other) && r.data[0].elements[0].settings.width.size === 100, 'nothing else changes');
const r4 = swapData([v4(10081)], 10081, MEDIA.checkIn);
ok(r4.swapped === 1 && pictures(r4.data)[0].id === 12060, 'V4: the attachment id');

// A whole target: first run, second run, and a picture somebody else changed.
const t4 = TARGETS.find((t) => t.id === 11056);
const tag = `<p>10081</p><img data-id="b1" id="10081" src="https://personalisationhub.com/wp-content/uploads/2026/11/ph-blog-hero-6622.jpg" width="1680" height="944" srcset="https://personalisationhub.com/wp-content/uploads/2026/11/ph-blog-hero-6622-300x169.jpg 300w" alt="Shopper scanning"/><img src="/x.png" alt="x">`;
const page = (data, featured, raw) => ({ meta: { _elementor_data: JSON.stringify(data) }, featured_media: featured, content: { raw } });
const e1 = edit(t4, page([v4(10081)], 10081, tag));
ok(e1.changed && !e1.problems.length && e1.featured === 12060 && !publicProblems(e1.content).length, 'page with a featured image: data, featured image and saved copy all change');
ok(e1.content.startsWith('<p>10081</p><img data-id="b1" id="12060"') && e1.content.includes('width="1680" height="944"') && e1.content.endsWith('<img src="/x.png" alt="x">'), 'saved copy: only the old <img> changes, same size');
const e2 = edit(t4, page(e1.data, e1.featured, e1.content));
ok(!e2.changed && !e2.problems.length, 'a second run changes nothing');
ok(edit(t4, page([v4(999)], 10081, '')).problems.length === 1 && edit(t4, page([v4(10081)], 999, '')).problems.length === 1, 'a picture or featured image someone else changed is reported');
ok(edit(TARGETS.find((t) => t.kind === 'posts'), page([], 10081, tag)).content === tag, "an article's text is never touched");

// The served page: every size of both files, plain, escaped and in srcset; not the other "8-1" picture.
const u = 'https://personalisationhub.com/wp-content/uploads/';
ok(publicProblems(`${u}2026/11/8-1024x576.webp 1024w, ${u}2026/11/8.webp ${u}2026/11/ph-blog-hero-6622-300x169.jpg`).length === 3, 'finds the old files in any size');
ok(publicProblems('2026\\/11\\/ph-blog-hero-6622.jpg').length === 1, 'finds a JSON-escaped address');
ok(!publicProblems(`${u}2026/11/8-1-1024x576.webp ${u}2026/11/8-1.webp ${u}2026/12/8.webp`).length, 'leaves other pictures alone');
ok(swapContent(`<img src="${u}2026/11/8-1.webp" alt="a">`, 10483, MEDIA.kiosk).includes('8-1.webp'), 'saved copy: another picture is left alone');

// The guide's source in the snippet shows the new picture, so a later run of tools/queue-pages.mjs never brings the old one back.
const php = fs.readFileSync(path.join(here, '..', 'snippets', 'ph-industry-enhancements', 'queue-pages.php'), 'utf8');
ok(php.includes(`'id' => ${MEDIA.join.id}, 'url' => SIGA_SITE . '/wp-content/uploads/2027/01/${MEDIA.join.file}', 'alt' => '${MEDIA.join.alt}'`), 'queue-pages.php holds the new picture, word for word');
const dir = path.join(here, '..');
const snippets = fs.readdirSync(path.join(dir, 'snippets'), { recursive: true }).filter((f) => /\.(php|js|css)$/.test(f));
ok(snippets.length > 50 && snippets.every((f) => !publicProblems(fs.readFileSync(path.join(dir, 'snippets', f), 'utf8')).length), 'no snippet names an old file');

console.log(`qr-display-images: ${count - fails} of ${count} checks passed`);
process.exit(fails ? 1 : 0);
