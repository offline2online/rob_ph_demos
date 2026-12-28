// Renders the Store Sites creative (ticket 4Rzzo9Dt0GaJAOBeqHdE) from the product walkthrough's own store-site and screen
// components (ph-website/snippets/ph-industry-enhancements/tour/tour.html, grocery demo brand "Farrowdale Markets", store
// "Riverbend"), composited into device frames and rendered with Chromium at 2x, then saved as WebP (quality 86, each under 200 KB)
// and uploaded to the Media Library (ids in ../store-sites-creative.mjs, MEDIA). Usage: node compose.cjs <outdir>
// It loads a temporary copy of tour.html with one line added that exposes the walkthrough's render functions; nothing is written to
// the repo. Needs Playwright (and fonts.googleapis.com / fonts.gstatic.com for Roboto and Material Symbols). The QR code is qr.svg
// (https://personalisationhub.com/store-sites/).
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/node-tools/node_modules/playwright')); }
const fs = require('fs');
const os = require('os');
const path = require('path');

/** tour.html with the outer script's render functions exposed as window.__T (inserted before the second top-level "})();"). */
function tourCopy() {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'snippets', 'ph-industry-enhancements', 'tour', 'tour.html'), 'utf8');
  const END = '\n})();\n';
  const first = src.indexOf(END), at = src.indexOf(END, first + 1);
  if (first < 0 || at < 0) throw new Error('tour.html: script end not found');
  const expose = '\nwindow.__T={S,phoneHTML,screenHTML,art,promoHTML,B,C,D,P3,IND,PERS,mix,logoSVG,visitorHTML,creativeScreen,shell,detailTop,insightsHTML,NASSETS:typeof NASSETS!=="undefined"?NASSETS:4};';
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ss-creative-')), 'tour.html');
  fs.writeFileSync(out, src.slice(0, at) + expose + src.slice(at));
  return out;
}

const QR = fs.readFileSync(path.join(__dirname, 'qr.svg'), 'utf8').replace('width="132" height="132"', 'viewBox="0 0 132 132" width="100%" height="100%"');

(async () => {
  const outDir = process.argv[2];
  fs.mkdirSync(outDir, { recursive: true });
  const proxy = process.env.HTTPS_PROXY;
  const b = await chromium.launch(proxy ? { proxy: { server: proxy } } : {});
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 2, ignoreHTTPSErrors: true, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.error('pageerror', e.message));
  await p.route('**/*', (r) => {
    const u = r.request().url();
    return u.startsWith('file:') || u.startsWith('data:') || /fonts\.(googleapis|gstatic)\.com/.test(u) ? r.continue() : r.abort();
  });
  await p.goto('file://' + tourCopy() + '?ind=grocery&embed=1', { waitUntil: 'load' });
  await p.evaluate(() => document.fonts.ready);
  const frames = await p.evaluate((QR) => {
    const T = __T, c = T.C(), store = T.P3().store, brand = T.B();
    const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const promo = (which, flow) => { T.S.flow = flow; const h = T.promoHTML(which); T.S.flow = 0; return h; };
    const art = (kind, variant, flow) => { T.S.flow = flow; const h = T.art(kind, variant, true); T.S.flow = 0; return h; };
    // One store-site screen, in the walkthrough's markup (header, store name, state label, campaign carousel, menu, footer).
    const site = ({ label, car, items, right = 'qr', where }) => {
      const r = right === 'tv'
        ? `<span class="ss-pill"><span class="ms">tv</span><i class="ok"></i><span class="x" style="background:${c}">✕</span></span>`
        : `<span class="ss-qr" style="background:${c}"><span class="ms">qr_code_2</span></span>`;
      const li = items.map(([ic, t, chip]) => `<div class="ss-li"><span class="ms" style="color:${c}">${ic}</span><b>${esc(t)}</b>${chip ? `<span class="ss-chip">${esc(chip)}</span>` : ''}<span class="ms ch">chevron_right</span></div>`).join('');
      return `<div class="ss" style="--bc:${c};--bg2:${T.mix(c, '#ffffff', 0.86)}"><div class="ss-top home"><span class="ss-brand">${T.logoSVG(28)}<span>${esc(brand)}</span></span>${r}</div>
        <div class="ss-store">${esc(where || store)}</div><div class="ss-body">${label ? `<div class="ss-lab">${esc(label)}</div>` : ''}
        <div class="ss-car">${car}<span class="ss-arr"><span class="ms">chevron_right</span></span></div><div class="ss-dots"><i class="on"></i><i></i><i></i><i></i></div>
        ${li}<div class="ss-foot">© 2026 ${esc(brand)}</div></div></div>`;
    };
    const phone = (inner, x, y, scale = 1, rot = 0) => `<div style="position:absolute;left:${x}px;top:${y}px;transform:scale(${scale}) rotate(${rot}deg);transform-origin:0 0"><div class="phone"><div class="ph-notch"></div><div class="ph-screen">${inner}</div></div></div>`;
    const qrTile = (size, qr = '3.2%', qb = '5%') => `<div style="position:absolute;right:${qr};bottom:${qb};width:${size}px;height:${size}px;background:#fff;border-radius:${Math.round(size / 9)}px;padding:${Math.round(size / 11)}px;box-shadow:0 2px 6px rgba(0,0,0,.18)">${QR}</div>`;
    const tv = (inner, x, y, w, port, qr, qrR, qrB) => `<div style="position:absolute;left:${x}px;top:${y}px"><div class="tp-tv${port ? ' port' : ''}" style="width:${w}px;position:relative"><div class="tv-in" style="position:relative">${inner}${qr ? qrTile(qr, qrR, qrB) : ''}</div></div></div>`;
    const card = (id, w, h, inner, bg = '#F1F5FA') => `<div class="cmpf" id="${id}" style="position:relative;width:${w}px;height:${h}px;overflow:hidden;border-radius:32px;background:${bg}">${inner}</div>`;
    const bare = (id, w, h, inner) => `<div class="cmpf" id="${id}" style="position:relative;width:${w}px;height:${h}px;overflow:visible">${inner}</div>`;
    const blob = (x, y, r, col) => `<div style="position:absolute;left:${x - r}px;top:${y - r}px;width:${2 * r}px;height:${2 * r}px;border-radius:50%;background:${col}"></div>`;
    const brackets = (x, y, s) => { const L = Math.round(s * 0.28), st = 'position:absolute;border:4px solid #169BC2;width:' + L + 'px;height:' + L + 'px'; return `<div style="position:absolute;left:${x}px;top:${y}px;width:${s}px;height:${s}px"><i style="${st};left:0;top:0;border-right:0;border-bottom:0;border-radius:10px 0 0 0"></i><i style="${st};right:0;top:0;border-left:0;border-bottom:0;border-radius:0 10px 0 0"></i><i style="${st};left:0;bottom:0;border-right:0;border-top:0;border-radius:0 0 0 10px"></i><i style="${st};right:0;bottom:0;border-left:0;border-top:0;border-radius:0 0 10px 0"></i></div>`; };

    // The store site in each visitor state (Help Centre: "Why create a mobile site for your stores?").
    const away = site({ car: promo('brand', 0), items: [['directions', 'Directions', 'Open until 10pm'], ['schedule', 'Opening hours'], ['groups', 'Join the Queue'], ['event_available', 'Book an appointment']] });
    const heroSite = site({ car: promo('camp', 0), items: [['qr_code_scanner', 'Check in'], ['groups', 'Join the Queue'], ['directions', 'Directions', 'Open until 10pm']] });
    const offerSite = site({ car: promo('camp', 2), items: [['schedule', 'Opening hours', 'Open until 10pm'], ['directions', 'Directions'], ['groups', 'Join the Queue']] });
    const storeSite = site({ label: 'Checked in at ' + store, car: promo('camp', 2), items: [['groups', 'Join the Queue', 'Current position 2'], ['local_offer', "Today's offers"], ['info', 'Store information']] });
    const aisleSite = site({ label: 'Connected to store display', right: 'tv', car: promo('camp', 0), items: [['groups', 'Deli counter queue', 'Current position 2'], ['local_offer', "Today's offers"]] });
    T.S.flow = 0;
    const queueScr = `<div class="ss" style="--bc:${c};--bg2:${T.mix(c, '#ffffff', 0.86)}">` + T.screenHTML('queue').replace(/^<div class="ss"[^>]*>/, '');

    const out = [];
    // 1. Hero: the store site on a phone (store name, today's offer, check in) beside the in-store screen with the same campaign and its QR code.
    out.push(card('hero', 800, 700, blob(640, 140, 220, '#E3F1F7') + tv(art('land', 'first', 0), 30, 150, 580, false, 92, '22%', '62%') + phone(heroSite, 520, 66, 0.9)));
    // 2. Three steps: the same store site away from the store, checked in (store mode) and connected to a display (aisle/section mode).
    out.push(bare('step-away', 324, 644, phone(away, 0, 0, 1)));
    out.push(bare('step-store', 324, 644, phone(storeSite, 0, 0, 1)));
    out.push(bare('step-aisle', 324, 644, phone(aisleSite, 0, 0, 1)));
    // 3a. Arrival: the shopper scans the QR code on an in-store screen and the store site switches to store mode.
    out.push(card('arrival', 600, 600, blob(470, 470, 200, '#E3F1F7') + tv(art('land', 'first', 0), 24, 40, 400, false, 70, '14%', '5%') + brackets(278.8, 162.75, 94)
      + `<svg style="position:absolute;left:0;top:0" width="600" height="600"><path d="M326 266 C 330 304, 356 318, 386 318" fill="none" stroke="#169BC2" stroke-width="3" stroke-dasharray="7 7" stroke-linecap="round"/></svg>`
      + phone(storeSite, 392, 214, 0.6)));
    // 3b. Personalised offers before the visit: the store site with a personalised offer, away from the store.
    out.push(card('offers', 600, 600, blob(300, 300, 230, '#E3F1F7') + phone(offerSite, 165, 42, 0.875)));
    // 4. Carousel, one image per mode.
    const streets = `<svg style="position:absolute;left:0;top:0" width="600" height="600" aria-hidden="true"><g stroke="#DCE1EB" stroke-width="14" stroke-linecap="round" fill="none"><path d="M-20 140 L620 210"/><path d="M-20 420 L620 360"/><path d="M120 -20 L170 620"/><path d="M430 -20 L400 620"/><path d="M-20 300 C 150 280 250 330 620 290" stroke-width="8"/></g>
      <g transform="translate(118 248)"><circle cx="34" cy="34" r="56" fill="#169BC2" opacity=".12"/><path d="M34 0 C15 0 0 15 0 34 C0 58 34 84 34 84 C34 84 68 58 68 34 C68 15 53 0 34 0 Z" fill="#169BC2"/><circle cx="34" cy="33" r="13" fill="#fff"/></g></svg>`;
    out.push(card('car-away', 600, 600, streets + phone(away, 300, 40, 0.84)));
    out.push(card('car-store', 600, 600, blob(150, 470, 180, '#E3F1F7') + phone(storeSite, 46, 60, 0.8) + phone(queueScr, 314, 82, 0.8)));
    out.push(card('car-aisle', 600, 600, blob(430, 150, 170, '#E3F1F7') + tv(art('port', 'first', 0), 64, 70, 220, true, 48)
      + `<svg style="position:absolute;left:0;top:0" width="600" height="600"><path d="M292 300 C 312 300, 318 290, 336 290" fill="none" stroke="#169BC2" stroke-width="3" stroke-dasharray="7 7" stroke-linecap="round"/></svg>`
      + phone(aisleSite, 340, 46, 0.82)));
    T.S.flow = 0;
    const scr = `<div id="screen" style="position:absolute;left:0;top:0;width:1280px;height:760px;overflow:hidden">${T.creativeScreen(T.NASSETS, true)}</div>`;
    out.push(card('car-insights', 600, 600, blob(470, 470, 190, '#E3F1F7')
      + `<div style="position:absolute;left:24px;top:112px;width:552px;height:376px;border-radius:14px;background:#fff;box-shadow:0 18px 40px rgba(10,30,45,.18);overflow:hidden">
           <div style="height:26px;background:#EEF1F5;display:flex;align-items:center;gap:6px;padding:0 12px"><i style="width:9px;height:9px;border-radius:50%;background:#D5DAE1"></i><i style="width:9px;height:9px;border-radius:50%;background:#D5DAE1"></i><i style="width:9px;height:9px;border-radius:50%;background:#D5DAE1"></i></div>
           <div style="position:relative;width:552px;height:350px;overflow:hidden"><div style="position:absolute;left:0;top:0;left:-142px;top:-30px;transform:scale(0.565);transform-origin:0 0">${scr}</div></div></div>`));
    document.body.style.background = '#fff';
    document.body.innerHTML = '<div style="display:flex;flex-wrap:wrap;gap:40px;padding:40px">' + out.join('') + '</div>';
    return [...document.querySelectorAll(".cmpf")].map((f) => f.id);
  }, QR);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(1500);
  for (const id of frames) {
    const el = await p.$('#' + id);
    await el.screenshot({ path: path.join(outDir, id + '.png'), omitBackground: true });
    console.log('rendered', id);
  }
  await b.close();
})().catch((e) => { console.error(e.message); process.exit(1); });
