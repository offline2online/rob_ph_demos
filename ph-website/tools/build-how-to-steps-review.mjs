// node ph-website/tools/build-how-to-steps-review.mjs [--check]
// Writes ph-website/review/how-to-steps.html: the how-to steps of the three retail media pages as step tiles, for sign-off (ticket
// u7ejVOHRq0KHR9sTPVck). Each section is what industry-answers.php prints into the page's ph-ind-howto container, under the snippet's own
// stylesheet. The next section's heading on each page follows it, in that page's own type and left edge, to compare against.
// --check: exit 1 when the page is stale.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { page as reviewPage } from './build-answer-layouts-review.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(here, '..', 'review', 'how-to-steps.html');
const SNIP = path.join(here, '..', 'snippets', 'ph-industry-enhancements');
/** key in industry-faq.php, its page, the next heading on the live page and that heading's type and edges (measured 28 Dec 2026). */
const PAGES = [
  ['run-your-own-rmn', '/run-your-own-rmn/', 'Your head start in a changing industry', 'rmn'],
  ['retail-media', '/industries/retail-media/', 'Personalisation Hub for Retail Media', 'ind'],
  ['white-label-retail-media-platform', '/white-label-retail-media-platform/', 'Launch A Retail Media Network In About An Hour', 'wl'],
];
const CSS = `<style>
.rv-page{margin:0;padding:12px 20px;background:#1C2540;color:#fff;font-size:14px}.rv-next{border-top:1px solid #DCE1EB;padding:48px 0}.rv-next h2{margin:0 auto;box-sizing:border-box}
.rv-rmn h2,.rv-wl h2{font-size:40px;font-weight:600;line-height:1.1;letter-spacing:.24px;text-transform:capitalize;color:#181A1F}.rv-ind h2{font-size:46px;font-weight:700;line-height:1.06;letter-spacing:-.03em}
.rv-rmn h2{max-width:1280px;padding:0 32px}.rv-ind h2{max-width:1240px;padding:0 40px}.rv-wl h2{padding:0 90px}
@media (max-width:1024px){.rv-rmn h2{font-size:34px}.rv-ind h2{font-size:38px}.rv-wl h2{padding:0 30px}}
@media (max-width:767px){.rv-rmn h2{font-size:28px;padding:0 16px}.rv-ind h2{font-size:30px;padding:0 20px}.rv-wl h2{font-size:30px;line-height:1.2}}
</style>`;

/** What the snippet puts on each page: ind_answers_fill() on a page that has only the two containers. */
export function filled() {
  const code = `define('ABSPATH','/');require $argv[1].'/industry-answers.php';require $argv[1].'/answer-layouts.php';$o=array();foreach(array_slice($argv,2) as $k){$o[$k]=AngieSnippets\\PhIndustryEnhancements_10063\\ind_answers_fill('<div id="ph-ind-howto"></div><div id="ph-ind-compare"></div>',$k);}echo json_encode($o,JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE);`;
  return JSON.parse(execFileSync('php', ['-r', code, '--', SNIP, ...PAGES.map((p) => p[0])], { encoding: 'utf8' }));
}

export function page() {
  const html = filled();
  // Each page has its own ph-ind- ids; this review page shows three pages, so all ids get the page's key.
  const own = (key) => html[key].replace(/(id|aria-labelledby)="(ph-ind-[a-z-]+)"/g, (m, a, id) => (/^ph-ind-(howto|compare)$/.test(id) ? `class="${id}-box"` : `${a}="${id}-${key}"`));
  return reviewPage([CSS, ...PAGES.map(([key, url, next, cls]) => `<p class="rv-page">${url}</p>\n${own(key)}\n<div class="rv-next rv-${cls}"><h2>${next}</h2></div>`)].join('\n'), {
    by: 'build-how-to-steps-review.mjs', title: 'Launch steps on the three retail media pages',
    intro: 'The steps under the hero of each page as numbered cards, in the words the pages show today. Under each is the heading of a section further down that page, to compare size and left edge.',
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const html = page();
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== html) { console.error('review/how-to-steps.html is stale; run node ph-website/tools/build-how-to-steps-review.mjs'); process.exit(1); }
    console.log('how-to steps review page is current');
  } else {
    fs.writeFileSync(OUT, html);
    console.log('wrote ' + OUT);
  }
}
