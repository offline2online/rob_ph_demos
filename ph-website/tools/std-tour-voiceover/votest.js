// Voiceover tests for the standard walkthroughs (FLOWDEF_STD), one industry at a time: audio off and on, full flows, stepping back and forth, pause,
// toggle, flow switch and reload. Modelled on ../retail-media-tour/votest.js. Fails on overlapping audio, a line that doesn't belong to the step on
// screen, slow starts, lines that start before their on-screen cue or after the screen has moved past it, steps that advance before their narration
// ends, captions that differ from the script, or any clip fetched while the sound is off.
//   node votest.js off | reload | nav | full 0 | full 1 | full 2       (IND=telco by default; MOTION=normal for real-speed timing; PORT=…)
// Serves the repo's tour.html on the industry's live path (/industries/<ind>/tour/) and its clips the way tour.php does: decoded from the base64 text in
// tour-assets/std-tour/<ind>/<v>/vo/ at /industries/<ind>/tour/assets/<v>/vo/<file>, so no audio binary is needed outside the repo.
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const IND = process.env.IND || 'telco';
const TOUR = path.join(__dirname, '..', '..', 'snippets', 'ph-industry-enhancements', 'tour', 'tour.html');
const HTML = fs.readFileSync(TOUR, 'utf8');
const line = HTML.match(new RegExp('^CLIPS_STD\\[' + JSON.stringify(IND).replace(/[[\]]/g, '\\$&') + '\\] = (\\{.*\\});$', 'm'));
if (!line) { console.log(`votest: tour.html has no CLIPS_STD entry for ${IND}`); process.exit(1); }
const { v: VER, clips: MAN } = JSON.parse(line[1]);
const ROOT = path.join(__dirname, '..', '..', 'tour-assets', 'std-tour', IND, VER, 'vo');
const SCRIPT = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(__dirname, `voiceover-script.${IND}.json`), 'utf8')).steps.map(s => [s.id, s.lines.map(l => l.text)]));
const PAGE = `/industries/${IND}/tour/`, ASSETS = `${PAGE}assets/${VER}/vo/`;
const PORT = +(process.env.PORT || 8794);
const served = [];
const srv = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === PAGE) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(HTML); }
  if (p.startsWith(ASSETS) && /^[\w.-]+\.mp3$/.test(p.slice(ASSETS.length))) {
    const f = path.join(ROOT, p.slice(ASSETS.length) + '.b64');
    if (fs.existsSync(f)) { served.push(p); res.writeHead(200, { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes' }); return res.end(Buffer.from(fs.readFileSync(f, 'ascii'), 'base64')); }
  }
  res.writeHead(404); res.end();
}).listen(PORT);
const fails = [];
const check = (ok, msg) => { if (!ok) { fails.push(msg); console.log('  FAIL', msg); } };
(async () => {
  const [mode, arg] = process.argv.slice(2);
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: process.env.MOTION === 'normal' ? 'no-preference' : 'reduce' });
  await ctx.addInitScript(() => {
    window.PH_TOUR_VO_DEBUG = true;
    try { localStorage.setItem('ph_lead', JSON.stringify({ name: 'Sam', company: 'Kestrel Test Co', email: 's@kestrel.example' })); } catch (e) {} window.__maxConc = 0; window.__media = new Set();
    const op = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      const el = this;
      if (!el.__tracked) {
        el.__tracked = true;
        el.addEventListener('playing', () => { window.__media.add(el); window.__maxConc = Math.max(window.__maxConc, window.__media.size); });
        ['pause', 'ended', 'emptied', 'abort'].forEach(e => el.addEventListener(e, () => window.__media.delete(el)));
      }
      window.__lastMedia = el; return op.call(this);
    };
  });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  const thirdParty = []; p.on('request', q => { const u = q.url(); if (!u.startsWith(`http://localhost:${PORT}/`) && !/^(data|blob):/.test(u) && !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) thirdParty.push(u); });
  await p.route('**/fonts.googleapis.com/**', r => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await p.goto(`http://localhost:${PORT}${PAGE}?embed=1`, { waitUntil: 'load' }); await p.waitForTimeout(800);
  const state = () => p.evaluate(() => {
    const flow = [...document.querySelectorAll('#flows .chip')].findIndex(c => c.getAttribute('aria-current') === 'true');
    const step = [...document.querySelectorAll('#dots .dot')].findIndex(d => d.getAttribute('aria-current') === 'true');
    const el = window.__lastMedia;
    return { flow, step, key: step < 0 ? null : `f${flow + 1}-${String(step + 1).padStart(2, '0')}`, cap: document.getElementById('capS').textContent,
      src: el ? decodeURIComponent(el.currentSrc || el.src).split('/').pop() : null, playing: window.__media.size, conc: window.__maxConc,
      paused: el ? el.paused : true, ended: !document.getElementById('card').hidden && /complete/i.test(document.getElementById('card').textContent),
      pressed: document.getElementById('vo').getAttribute('aria-pressed'), shown: !document.getElementById('vogrp').hidden, log: window.__voLog || [] };
  });
  const pickFlow = async k => { await p.evaluate(k => document.querySelectorAll('#flows .chip')[k].click(), k); await p.waitForTimeout(400); };
  const start = async () => { await p.click('#start'); };
  const expectClip = async (label) => {   // the line playing belongs to the step on screen
    await p.waitForTimeout(450); const s = await state();
    check(s.src && (MAN[s.key] || []).some(l => l.file === s.src), `${label}: step ${s.key} but line ${s.src}`);
    check(s.playing <= 1 && s.conc <= 1, `${label}: ${s.conc} lines at once`);
    return s;
  };

  if (mode === 'off' || mode === 'reload') {
    const s0 = await state();
    check(s0.shown, `${IND}: the speaker button is shown`);
    check(s0.pressed === 'false', 'voiceover should start off');
    check(await p.$eval('#vo', e => e.getAttribute('aria-label')) === 'Turn voiceover on', 'accessible label');
    await pickFlow(0); await start();
    check(!!(await p.$('#vohint')), 'starting with the sound off shows the "Enable sound" hint');
    const seen = new Set();
    for (let t = 0; t < 200 && seen.size < 6; t++) {
      await p.waitForTimeout(250); const s = await state();
      if (s.key && s.cap && !seen.has(s.cap)) { seen.add(s.cap); check((SCRIPT[s.key] || []).includes(s.cap), `caption on ${s.key} is a line from its script: ${s.cap}`); console.log('  caption', s.key, '|', s.cap); }
    }
    check(seen.size >= 3, `captions followed the narration (${seen.size} lines seen)`);
    const s1 = await state();
    check(!s1.src, 'no audio while off');
    check(!served.length, 'no clip is requested while the sound is off: ' + served.slice(0, 3).join(' '));
    if (mode === 'reload') {
      await p.click('#vo'); await p.waitForTimeout(300);
      check(await p.evaluate(() => localStorage.getItem('ph_tour_voiceover')) === 'on', 'choice saved');
      await p.reload({ waitUntil: 'load' }); await p.waitForTimeout(1500);
      const s2 = await state();
      check(s2.pressed === 'true', 'choice restored after reload');
      check(!s2.log.some(l => l.ev === 'start') && !s2.src, 'nothing plays before the visitor starts the tour');
      await pickFlow(0); await start();
      check(!(await p.$('#vohint')), 'no hint once the sound is on');
      await expectClip('after reload, start');
      check(served.length > 0 && served.every(u => u.startsWith(ASSETS)), 'clips come from the same-origin route ' + ASSETS);
      await p.click('#vo'); await p.waitForTimeout(300);
      const s3 = await state();
      check(s3.paused && s3.playing === 0, 'toggling off silences at once');
      check(await p.evaluate(() => localStorage.getItem('ph_tour_voiceover')) === 'off', 'off saved');
    }
  }

  if (mode === 'full') {
    const k = +arg;
    await p.click('#vo'); await pickFlow(k); await start();
    let last = '';
    const badCaps = new Set();
    for (let t = 0; t < 4000; t++) {
      await p.waitForTimeout(200); const s = await state();
      if (s.key !== last) { last = s.key; console.log('  step', s.key); }
      if (s.key && s.cap && !(SCRIPT[s.key] || []).includes(s.cap)) badCaps.add(`${s.key}: ${s.cap}`);
      if (s.ended) break;
    }
    const s = await state(), log = s.log;
    check(s.ended, `flow ${k} reached its end card`);
    check(s.conc <= 1, `flow ${k}: at most one line at a time (saw ${s.conc})`);
    check(!badCaps.size, `flow ${k}: every caption is a line of its step's script: ${[...badCaps].slice(0, 3).join(' | ')}`);
    const starts = log.filter(l => l.ev === 'start'), keys = Object.keys(MAN).filter(x => x.startsWith(`f${k + 1}-`));
    const want = keys.flatMap(x => MAN[x].map((_, j) => `${x}.${j}`)), got = starts.map(l => `${l.k}.${l.j}`);
    check(JSON.stringify(got) === JSON.stringify(want), `flow ${k}: every line once, in order\n    want ${want.join(' ')}\n    got  ${got.join(' ')}`);
    let quiet = 0, worst = [0, ''];
    const holds = log.filter(l => l.ev === 'hold').length;
    starts.forEach((st, n) => {
      const pl = log.find(l => l.ev === 'playing' && l.k === st.k && l.j === st.j && l.t >= st.t);
      const en = log.find(l => l.ev === 'ended' && l.k === st.k && l.j === st.j && l.t >= st.t);
      check(pl && pl.t - st.t < 400, `${st.k}.${st.j}: starts within 400 ms (${pl ? pl.t - st.t : 'never'} ms)`);
      check(en, `${st.k}.${st.j}: line played to the end`);
      const L = MAN[st.k][st.j];
      if (L.cue) {   // in step with the screen: after its tip, and before the screen moves on to a later tip
        const cu = log.find(l => l.ev === 'cue' && l.k === st.k && l.j === st.j);
        check(cu && st.t >= cu.t, `${st.k}.${st.j}: waits for its tip "${L.cue}"`);
        const ahead = cu && log.find(l => l.ev === 'cue' && l.k === st.k && l.j > st.j && l.t > cu.t && l.t < st.t);
        check(!ahead, `${st.k}.${st.j}: the screen did not run ahead to "${ahead && ahead.title}" before this line`);
      }
      const nx = starts[n + 1];
      if (en && nx) { const g = nx.t - en.t; check(g >= -5, `${st.k}.${st.j}: next line started before this one ended`); quiet += Math.max(0, g); if (g > worst[0]) worst = [g, `${st.k}.${st.j} → ${nx.k}.${nx.j}`]; }
    });
    const first = starts[0], lastEnd = log.filter(l => l.ev === 'ended').pop();
    const total = lastEnd && first ? lastEnd.t - first.t : 0;
    console.log(`  flow ${k}: ${got.length} lines, ${holds} holds, quiet ${(quiet / 1000).toFixed(1)} s of ${(total / 1000).toFixed(1)} s (${(100 * quiet / Math.max(1, total)).toFixed(0)}%), longest gap ${(worst[0] / 1000).toFixed(1)} s at ${worst[1]}`);
  }

  if (mode === 'nav') {
    await p.click('#vo'); await pickFlow(0); await start();
    await expectClip('start');
    await p.waitForTimeout(1200); await p.click('#next'); await expectClip('next');
    await p.waitForTimeout(300); await p.click('#next'); await expectClip('next again, quickly');
    await p.waitForTimeout(300); await p.click('#prev'); await expectClip('previous');
    await p.click('#prev'); await expectClip('previous again, at once');
    for (let i = 0; i < 5; i++) await p.click('#next');
    let s = await expectClip('five nexts in a row');
    check(s.key === 'f1-06', `five nexts land on step 6 (${s.key})`);
    await p.click('#play'); await p.waitForTimeout(600); s = await state();
    check(s.paused && s.playing === 0, 'pause silences the line');
    const tp = await p.evaluate(() => window.__lastMedia.currentTime); await p.waitForTimeout(800);
    check(await p.evaluate(() => window.__lastMedia.currentTime) === tp, 'line holds its place while paused');
    await p.click('#play'); await p.waitForTimeout(500); s = await state();
    check(!s.paused && s.playing === 1 && (await p.evaluate(() => window.__lastMedia.currentTime)) > tp, 'resume carries on from the same place');
    await p.click('#vo'); await p.waitForTimeout(200); s = await state();
    check(s.paused && s.playing === 0, 'toggle off mid-line silences it');
    await p.click('#vo'); await expectClip('toggle back on');
    await p.evaluate(() => document.querySelectorAll('#dots .dot')[2].click()); await expectClip('jump to a step with the dots');
    await pickFlow(1); await p.waitForTimeout(400); s = await state();
    check(s.paused && s.playing === 0 && s.step < 0, 'switching flow stops the line');
    await start(); await expectClip('new flow starts its own line');
    await pickFlow(2); await p.waitForTimeout(400); s = await state();
    check(s.paused && s.playing === 0 && s.step < 0, 'switching to the third flow stops the line');
    await start(); await expectClip('third flow starts its own line');
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(300); s = await state(); check(s.paused, 'hiding the page pauses the line');
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(400); s = await state(); check(!s.paused, 'coming back resumes it');
    s = await state(); check(s.conc <= 1, `never more than one line (saw ${s.conc})`);
  }

  check(thirdParty.length === 0, 'no third-party request: ' + thirdParty.slice(0, 3).join(' '));
  check(errs.length === 0, 'page errors: ' + JSON.stringify(errs));
  console.log(IND, mode, arg || '', fails.length ? `FAILED ${fails.length}` : 'PASSED');
  await b.close(); srv.close(); process.exit(fails.length ? 1 : 0);
})();
