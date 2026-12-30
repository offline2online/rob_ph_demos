// The local promo editor (REQUIREMENTS.md item 59, docs/USER-GUIDE.md → "Local promos"): one page for a free design. The preview
// is the screen's own engine (../../js/render.js) with the design as it is, saved or not; beside it (above it on a phone)
// the controls: Text, Logo, Foreground image, Background. What each does to the design is in js/promo-design.js.
//
//   createPromoEditor({ root, api, onBack, onSaved, onChange }) -> { open, close, … }
//
// open({pharmacyId, template, seconds, store, show}): template null for a new one; store: the location as the engine reads it;
// show(): bring its page up, before anything on it is measured or focused.
// onBack(): the way back was pressed. onSaved(template, isNew): it was saved. onChange(): something the page around it shows
// may have changed (Download MP4).
//
// A line with nothing typed shows what goes there, greyed, while it is edited: it is never saved, and Play leaves it out.
// One undo step is one change: a run of typing up to the end of a word, a slider or a colour until it is let go, a drag.

import { esc, ADD_TOKENS } from '../../js/tokens.js';
import { renderScene } from '../../js/render.js';
import { ownPlay } from '../../js/own-templates.js';
import { FREE, freeSeconds, charsOf } from '../../js/free-design.js';
import { prepareImage } from './image-prep.js';
import { createMenus, menuHtml } from './menus.js';
import { groupHtml } from './cards.js';
import * as P from './promo-design.js';

const ANIMATIONS = [['none', 'None'], ['fade', 'Fade'], ['slide', 'Slide up'], ['pop', 'Pop'], ['typewriter', 'Typewriter']];
const SIZES = [['S', 'Small'], ['M', 'Medium'], ['L', 'Large']];
const MOVEMENTS = [['still', 'Still'], ['drift', 'Drift'], ['blend', 'Blend'], ['glow', 'Glow']];
// An element's options: [key, icon, name]. Only one element's, and one of them, is open at a time.
const OPTIONS = { fx: ['animation', 'Animation'], pos: ['open_with', 'Position'], size: ['format_size', 'Size'], colour: ['format_color_text', 'Text colour'], highlight: ['format_color_fill', 'Text background'] };
const NUDGES = [['left', 'arrow_back', -1, 0], ['right', 'arrow_forward', 1, 0], ['up', 'arrow_upward', 0, -1], ['down', 'arrow_downward', 0, 1]];
const MIN_DRAG = 5; // px a press may move and still be a press
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const capital = (s) => s[0].toUpperCase() + s.slice(1);
const ms = (icon) => `<span class="ms" aria-hidden="true">${icon}</span>`;

export function createPromoEditor({ root, api, onBack, onSaved, onChange = () => {} }) {
  root.innerHTML = `<h1 class="pf-sr">Local promo</h1>
    <div class="pe-head"><button type="button" class="text pe-ic" id="peBack" aria-label="Back" title="Back">${ms('arrow_back')}</button>
      <input id="peName" maxlength="80" autocomplete="off" aria-label="Promo name" placeholder="New local promo">
      <button type="button" class="pe-ic" id="peUndo" aria-label="Undo" title="Undo">${ms('undo')}</button><button type="button" class="pe-ic" id="peRedo" aria-label="Redo" title="Redo">${ms('redo')}</button>
      <button type="button" class="primary" id="peSave">Save</button></div>
    <div class="pf-err" id="peErr" role="alert" hidden></div><span class="pf-sr" id="peLive" role="status"></span>
    <div class="pe-cols" id="peBody">
      <div class="pe-pv" id="pePv"><div class="pe-box" id="peBox">
          <div class="pe-stage" id="peStage" role="img" aria-label="Preview"><div class="screen" id="peScreen"></div><div class="pe-sel" id="peSel" hidden></div></div>
          <div class="pe-hand" id="peHand" role="group" hidden>${[[-1, 'up', 'Up'], [1, 'down', 'Down']].map(([by, icon, name]) => `<button type="button" class="pe-ic" id="peHand${name}" data-by="${by}" title="Move ${icon}">${ms(`arrow_${icon}ward`)}</button>`).join('')}</div></div>
        <div class="pe-row"><span class="pe-seg" id="peTurn" role="group" aria-label="Way up"><button type="button" data-v="portrait">Portrait</button><button type="button" data-v="landscape">Landscape</button></span>
          <button type="button" id="pePlay">${ms('replay')}Play</button><span class="hint" id="peLen"></span><span id="peMore"></span></div></div>
      <div class="pe-ctl" id="peCtl"></div></div>
    <input type="file" id="peFile" accept="image/png,image/jpeg,image/webp" hidden>`;
  const $ = (id) => document.getElementById(id), ctl = $('peCtl'), stage = $('peStage'), screen = $('peScreen');
  const menus = createMenus(ctl);

  // {pharmacyId, id, version, seconds, store, brand, base, saving, busy: Set, errors: {image, logo, background}}
  let at = null;
  let S = null; // what undo goes back to: {d: the design, name, named: typed by the person, mem (js/promo-design.js)}
  let past = [], here = 0, run = ''; // the steps, where we are in them, and the run of typing or sliding under way
  let panel = { id: '', k: '' }, sel = '', turn = 'portrait', imageTab = false, missing = '';
  const line = (id) => S.d.lines.find((l) => l.id === id);
  const nameOf = (id) => (id === 'logo' ? 'Logo' : id === 'image' ? 'Foreground image' : P.KINDS[line(id).kind].name);

  // ── the state and its steps ──────────────────────────────────────────
  const write = () => JSON.stringify(S);
  const saves = () => JSON.stringify([S.name, P.forSaving(S.d)]);
  const dirty = () => !!at && saves() !== at.base;
  const unsaved = () => dirty() || (!!at && at.busy.size > 0);
  /** Copy with the location's own words in it; a token it has no word for stays as written, as on the preview. */
  function filled(text) {
    const s = at.store, words = { ...s.tokens, StoreName: s.name, Suburb: s.suburb, Phone: s.phone, State: s.state, StoreCode: s.storeCode };
    return text.replace(/\$\{(\w+)\}/g, (m, k) => ((s.asWritten || []).includes(k) ? m : words[k] || ''));
  }
  function autoName() {
    if (S.named) return;
    S.name = P.autoName(S.d, filled);
    if ($('peName') !== document.activeElement) $('peName').value = S.name;
  }
  /** Keep what was just done as a step. key: more of the same run changes this step instead of making another. */
  function step(key = '') {
    autoName();
    const s = write();
    if (s !== past[here]) {
      past.length = here + 1;
      if (key && key === run) past[here] = s; else { past.push(s); here++; }
      if (past.length > 200) { past.shift(); here--; }
      run = key;
    }
    bar();
  }
  function go(by) {
    if (!past[here + by] || at.saving) return;
    here += by; run = ''; imageTab = false;
    S = JSON.parse(past[here]);
    $('peName').value = S.name;
    if (panel.id && !(panel.id === 'logo' ? S.d.logo.show : P.elementOf(S.d, panel.id))) panel = { id: '', k: '' };
    endPlay(); draw(); controls(); bar();
  }
  function bar() {
    const had = document.activeElement;
    $('peUndo').disabled = here < 1; $('peRedo').disabled = here >= past.length - 1;
    if (had && had.disabled) (had === $('peUndo') ? $('peRedo') : $('peUndo')).focus();
    $('peSave').textContent = at.saving ? 'Saving…' : 'Save';
    $('peSave').setAttribute('aria-disabled', String(at.saving || at.busy.size > 0));
    onChange();
  }
  /** Do something to the design: draw it, keep the step, and play it again from the start (`play`) if it moves. */
  function change(fn, play = false) { endPlay(); fn(S.d); if (P.hasContent(S.d)) missing = ''; draw({ enter: play && !calm.matches }); step(); controls(); }

  // ── the preview ──────────────────────────────────────────────────────
  const land = () => turn === 'landscape', scale = () => stage.clientWidth / (land() ? 1920 : 1080);
  const node = (id) => (id ? screen.querySelector(`[data-el="${CSS.escape(id)}"]`) : null);
  const spot = (id) => { const n = node(id); return n && [parseFloat(n.style.left), parseFloat(n.style.top)]; };
  let playing = 0, drawn = 0, colours = '';

  /** enter: with its animations from the start; real: as a screen plays it, without the greyed lines. */
  function draw({ enter = false, real = !!playing } = {}) {
    const asks = real ? [] : S.d.lines.filter((l) => !l.text.trim()), n = ++drawn;
    const d = real ? P.forSaving(S.d) : { ...S.d, lines: S.d.lines.map((l) => (asks.includes(l) ? { ...l, text: P.KINDS[l.kind].ask, animation: 'none' } : l)) };
    // The colours go on moving from where they are: new markup would start them again at every letter typed.
    const moving = () => screen.getAnimations({ subtree: true }).filter((a) => a.effect.target.closest('.fr-bg'));
    const look = JSON.stringify([d.background, turn]), was = look === colours && !real ? moving().map((a) => a.currentTime) : [];
    colours = look;
    const { ready } = renderScene(screen, { store: at.store, play: ownPlay({ id: at.id, name: S.name, design: d }), orientation: turn, scene: 0, enter });
    screen.classList.toggle('asked', real); // Play was pressed: it moves whatever the device prefers
    if (was.length) moving().forEach((a, i) => { if (was[i] !== undefined && was[i] !== null) a.currentTime = was[i]; });
    const after = () => { for (const l of asks) { const e = node(l.id); if (e) e.classList.add('pe-ask'); } mark(); };
    fit(); after();
    ready.then(() => { if (at && n === drawn) after(); }); // the font, or the store's logo, was not in yet
  }
  function fit() { stage.classList.toggle('land', land()); screen.style.transform = `scale(${scale()})`; tall(); }
  new ResizeObserver(() => { if (!at) return; fit(); mark(); }).observe(stage);

  // What has the focus stays clear of the bar and the sticky preview. The browser is told how much they cover
  // (scroll-margin, css/admin.css), but some put a control in the middle of the window whatever that says: so where it
  // ended up is measured, a frame later, and the page scrolled by what is missing.
  const tall = () => root.style.setProperty('--pe-pv', `${$('pePv').offsetHeight}px`);
  new ResizeObserver(tall).observe($('pePv'));
  /** How far down the bar, or the preview where it is above the controls, covers a control. */
  function cover(e) {
    const r = e.getBoundingClientRect(), pv = $('pePv').getBoundingClientRect();
    return r.left < pv.right && r.right > pv.left ? pv.bottom : root.querySelector('.pe-head').getBoundingClientRect().bottom;
  }
  const focused = () => (ctl.contains(document.activeElement) ? document.activeElement : null);
  /** The focused control, unless the page was scrolled away from it: that is not undone. */
  const inUse = () => { const e = focused(); return !!e && (due > 0 || e.getBoundingClientRect().bottom > cover(e)); };
  let due = 0, held = false, waits = false; // held: a control is being pressed, and must not move away until it is let go
  function clear() {
    cancelAnimationFrame(due);
    due = requestAnimationFrame(() => {
      due = 0;
      const e = at && focused();
      waits = !!e && held;
      if (!e || held) return;
      const short = cover(e) - e.getBoundingClientRect().top;
      if (short > 0.5) window.scrollBy({ top: -short - 16, behavior: 'instant' });
    });
  }
  ctl.addEventListener('focusin', clear);
  ctl.addEventListener('pointerdown', () => { held = true; });
  window.addEventListener('pointerup', () => { held = false; if (waits) clear(); }, true);
  window.addEventListener('pointercancel', () => { held = waits = false; }, true); // the page is being scrolled by hand

  function play() {
    clearTimeout(playing);
    playing = setTimeout(() => { endPlay(); draw(); }, at.seconds * 1000);
    draw({ enter: true, real: true });
  }
  function endPlay() { clearTimeout(playing); playing = 0; }

  /** Outline the selected element, with its up and down arrows beside the preview. */
  function mark() {
    let n = playing ? null : node(sel);
    if (n && sel === 'logo') n = n.firstElementChild;
    $('peSel').hidden = !n;
    $('peHand').hidden = !n || !P.stackOf(S.d).includes(sel);
    if (!n) return;
    // Its place without its animation, and no further than the preview's own edges.
    const k = scale(), W = stage.clientWidth, H = stage.clientHeight, outer = n.closest('.fr-el');
    const x = outer.offsetLeft + (n === outer ? 0 : n.offsetLeft), y = outer.offsetTop + (n === outer ? 0 : n.offsetTop), keep = (v, max) => Math.max(2, Math.min(max - 2, v));
    const [l, t, r, b] = [keep(x * k - 4, W), keep(y * k - 4, H), keep((x + n.offsetWidth) * k + 4, W), keep((y + n.offsetHeight) * k + 4, H)];
    Object.assign($('peSel').style, { left: `${l}px`, top: `${t}px`, width: `${r - l}px`, height: `${b - t}px` });
    const hand = $('peHand'), box = $('peBox');
    hand.setAttribute('aria-label', `Move the ${nameOf(sel).toLowerCase()}`);
    for (const e of hand.children) { e.disabled = !P.canMove(S.d, sel, +e.dataset.by); e.setAttribute('aria-label', `Move ${nameOf(sel).toLowerCase()} ${+e.dataset.by < 0 ? 'up' : 'down'}`); }
    Object.assign(hand.style, { left: `${Math.min(stage.offsetLeft + W + 8, box.clientWidth - hand.offsetWidth)}px`, top: `${Math.max(0, Math.min(H - hand.offsetHeight, (t + b) / 2 - hand.offsetHeight / 2))}px` });
  }
  function select(id) { if (sel === id) return; sel = id; if (playing) { endPlay(); draw(); } mark(); }

  /** Keep the offsets an element really has: the screen stops it at its edges, and a move from there must show at once. */
  function settle(id) {
    const o = P.elementOf(S.d, id), { dx, dy } = o;
    draw();
    if (!dx && !dy) return;
    const now = spot(id);
    Object.assign(o, { dx: 0, dy: 0 }); draw();
    const from = spot(id), [lo, hi] = FREE.offset, by = (i) => Math.max(lo, Math.min(hi, Math.round(now[i] - from[i])));
    if (now && from) Object.assign(o, { dx: by(0), dy: by(1) });
    draw();
  }
  function shift(id, by) {
    const had = document.activeElement;
    let moved = false;
    change((d) => { moved = P.move(d, id, by); });
    if (!moved) return;
    $('peLive').textContent = `${nameOf(id)} moved ${by < 0 ? 'up' : 'down'}.`;
    if (had && had.disabled) { const other = had.parentElement.querySelector(`[data-by="${-by}"]`); if (other && !other.disabled) other.focus(); }
  }
  $('peHand').onclick = (e) => { const b = e.target.closest('button'); if (b) shift(sel, +b.dataset.by); };

  let drag = null; // {id, x, y (where it was pressed), dx, dy, moved}
  const pressed = (e) => { const n = e.target.closest('[data-el]'); return n && (n.dataset.el !== 'logo' || e.target.closest('.fr-in')) ? n.dataset.el : ''; };
  stage.onpointerdown = (e) => {
    if (e.button || at.saving || drag) return;
    const id = pressed(e);
    if (playing) { endPlay(); draw(); }
    select(id);
    if (!id) return;
    drag = { id, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    stage.setPointerCapture(e.pointerId);
  };
  stage.ondragstart = (e) => e.preventDefault(); // a picture's own drag would take this one over
  stage.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const x = e.clientX - drag.x, y = e.clientY - drag.y, o = P.elementOf(S.d, drag.id);
    if (!drag.moved) {
      if (Math.hypot(x, y) < MIN_DRAG) return;
      settle(drag.id);
      Object.assign(drag, { moved: true, dx: o.dx, dy: o.dy });
    }
    const [lo, hi] = FREE.offset, by = (from, v) => Math.max(lo, Math.min(hi, Math.round(from + v / scale())));
    Object.assign(o, { dx: by(drag.dx, x), dy: by(drag.dy, y) });
    draw();
  };
  stage.onpointerup = stage.onpointercancel = (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const { id, moved } = drag;
    drag = null;
    if (moved) { settle(id); step(); controls(); return; }
    if (e.type === 'pointercancel') return;
    if (line(id)) $(`peT-${id}`).focus();
    else { panel = { id, k: 'pos' }; controls(); $(`pe-${id}-pos`).focus(); }
  };

  // ── the controls ─────────────────────────────────────────────────────
  const segment = (id, label, list, value) => `<span class="pe-seg" role="group" aria-label="${label}">${list.map(([v, name]) => `<button type="button" id="${id}-${v}" data-do="${id}" data-v="${v}" aria-pressed="${v === value}">${name}</button>`).join('')}</span>`;
  const icons = (id, keys) => keys.map((k) => {
    const [icon, name] = OPTIONS[k], o = P.elementOf(S.d, id), c = (k === 'colour' && o.colour !== 'auto' && o.colour) || (k === 'highlight' && o.highlight !== 'none' && o.highlight);
    return `<button type="button" class="pe-ic" id="pe-${id}-${k}" data-do="panel" data-id="${id}" data-k="${k}" title="${name}" aria-label="${nameOf(id)}: ${name.toLowerCase()}" aria-expanded="${panel.id === id && panel.k === k}">${ms(k === 'size' && !line(id) ? 'photo_size_select_large' : icon)}${c ? `<i style="background:${c}"></i>` : ''}</button>`;
  }).join('');
  /** How long an element's animation takes on its own. */
  const seconds = (id) => { const o = P.elementOf(S.d, id), n = node(id); return `${freeSeconds({ ...o, chars: o.text === undefined ? 1 : charsOf(n ? n.textContent : o.text).length }).toFixed(1)} s`; };

  function options(id) {
    if (panel.id !== id) return '';
    const { k } = panel, o = P.elementOf(S.d, id), full = id === 'image' && o.fill;
    const html = {
      fx: () => {
        const all = P.usedByAll(S.d, o);
        return `<div class="pe-fx" role="group" aria-label="Animation">${ANIMATIONS.slice(0, line(id) ? 5 : 4).map(([v, name]) => `<button type="button" id="peFx-${v}" data-do="fx" data-v="${v}" aria-pressed="${v === o.animation}"><b class="${v}" aria-hidden="true">Aa</b>${name}</button>`).join('')}</div>
          ${o.animation === 'none' ? '' : `<div class="pe-slide"><span class="hint">Speed</span><span aria-hidden="true">Slow</span><input type="range" id="peSpeed" min="${FREE.speed[0]}" max="${FREE.speed[1]}" step="5" value="${o.speed}" aria-label="Speed, slow to fast" aria-valuetext="${seconds(id)}"><span aria-hidden="true">Fast</span><output id="peSpeedOut" for="peSpeed">${seconds(id)}</output></div>`}
          <button type="button" id="peAll" data-do="all" ${all ? 'disabled' : ''}>${ms(all ? 'check' : 'done_all')}${all ? 'Used for everything' : 'Use for everything'}</button>`;
      },
      pos: () => `<div class="pe-nine" role="group" aria-label="Position">${FREE.zones.map((z) => FREE.sides.map((s) => `<button type="button" id="peAt-${z}-${s}" class="${z} ${s}" data-do="spot" data-v="${z} ${s}" title="${capital(z)} ${s}" aria-label="${capital(z)} ${s}" aria-pressed="${!full && o.zone === z && o.side === s}" ${full ? 'disabled' : ''}><i></i></button>`).join('')).join('')}</div>
        <div class="pe-row" role="group" aria-label="Order"><span class="hint">Order</span><button type="button" id="peUp" data-do="move" data-by="-1" ${P.canMove(S.d, id, -1) ? '' : 'disabled'}>${ms('arrow_upward')}Up</button><button type="button" id="peDown" data-do="move" data-by="1" ${P.canMove(S.d, id, 1) ? '' : 'disabled'}>${ms('arrow_downward')}Down</button></div>
        <div class="pe-row" role="group" aria-label="Fine-tune"><span class="hint">Fine-tune</span>${NUDGES.map(([way, icon]) => `<button type="button" class="pe-ic" id="peNudge-${way}" data-do="nudge" data-v="${way}" title="Move ${way} a little" aria-label="Move ${way} a little">${ms(icon)}</button>`).join('')}</div>`,
      size: () => (id === 'image' ? `<div class="pe-slide"><input type="range" id="peSize" min="${(full ? FREE.fillSize : FREE.imageSize)[0]}" max="${FREE.imageSize[1]}" step="5" value="${o.size}" aria-label="Image size" aria-valuetext="${o.size} per cent"><output id="peSizeOut" for="peSize">${o.size}%</output></div>
        <button type="button" id="peFill" data-do="fill" aria-pressed="${full}">${ms(full ? 'fullscreen_exit' : 'fullscreen')}Fill the screen</button>` : segment('size', 'Size', SIZES, o.size)),
      colour: () => paint(o.colour, 'colour', 'auto', 'Auto'), highlight: () => paint(o.highlight, 'highlight', 'none', 'None'),
    }[k]();
    return `<div class="pe-panel" data-panel><b>${OPTIONS[k][1]}</b>${html}</div>`;
  }
  function paint(value, k, none, noneName) {
    const list = P.swatches(at.brand, k), own = value !== none && !list.some(([, c]) => c === value);
    return `<div class="pe-row" role="group" aria-label="${OPTIONS[k][1]}"><button type="button" id="peC-${none}" data-do="${k}" data-v="${none}" aria-pressed="${value === none}">${noneName}</button>${list.map(([name, c]) => `<button type="button" class="pe-sw" id="peC-${c.slice(1)}" data-do="${k}" data-v="${c}" title="${name}" aria-label="${name}" aria-pressed="${c === value}" style="background:${c}"></button>`).join('')}
      <input type="color" id="peOwn" data-k="${k}" class="${own ? 'on' : ''}" title="Your own colour" aria-label="Your own colour" value="${own ? value : '#169bc2'}"></div>`;
  }
  const error = (what) => (at.errors[what] ? `<span class="hint err" id="peE-${what}" role="alert">${esc(at.errors[what])}</span>` : '');
  const upload = (what, icon, label, cls = '') => { const busy = at.busy.has(what); return `<button type="button" class="${cls}" id="peUp-${what}" data-do="upload" data-v="${what}" aria-disabled="${busy}" ${cls ? `title="${label}" aria-label="${busy ? 'Uploading…' : label}"` : ''}>${ms(busy ? 'hourglass_top' : icon)}${cls ? '' : busy ? 'Uploading…' : label}</button>`; };

  function html() {
    const { d } = S, full = d.lines.length >= FREE.maxLines, bg = d.background, g = d.logo, asImage = bg.type === 'image' || imageTab, two = bg.type === 'colour' && bg.colours.length > 1;
    return `<section>${groupHtml('peText', 'Text', `Type the copy, then use the icons to change its animation, position, size, colour or background. Press or drag a line on the preview, and use the arrows beside it to move it past other lines, the logo or the image. Text gets smaller to fit the screen, and an empty line is not shown on it. Up to ${FREE.maxLines} lines.`)}
        ${d.lines.map((l, i) => `<div class="pe-el" data-el="${l.id}"><label for="peT-${l.id}">${P.KINDS[l.kind].name}</label>
          <input id="peT-${l.id}" data-line="${l.id}" value="${esc(l.text)}" maxlength="${FREE.kinds[l.kind]}" placeholder="${P.KINDS[l.kind].ask}" autocomplete="off" ${missing && !i ? 'aria-invalid="true" aria-describedby="peMissing"' : ''}>${missing && !i ? `<span class="hint err" id="peMissing" role="alert">${missing}</span>` : ''}
          <div class="pe-icons">${icons(l.id, ['fx', 'pos', 'size', 'colour', 'highlight'])}${menuHtml(`peM-${l.id}`, `More actions for ${P.KINDS[l.kind].name.toLowerCase()}`, [...ADD_TOKENS.map((t) => [`token-${t.name}`, 'add', `Add \${${t.name}}`]), ['remove', 'delete', 'Remove', d.lines.length < 2]])}</div>${options(l.id)}</div>`).join('')}
        <div class="pe-row" role="group" aria-label="Add a line">${Object.entries(P.KINDS).map(([kind, x]) => `<button type="button" id="peAdd-${kind}" data-do="add" data-v="${kind}" ${full ? 'disabled' : ''}>${ms('add')}${x.name}</button>`).join('')}</div></section>
      <section><div class="pe-h">${groupHtml('peLogo', 'Logo', 'Your store logo is used unless you upload another one for this promo. The panel is a plain shape behind it that makes it easier to see.')}
          <button type="button" role="switch" class="pr-switch" id="peLogoOn" data-do="logo" aria-checked="${g.show}" aria-label="Show the logo"><span class="ph-switch" aria-hidden="true"></span><span>${g.show ? 'Shown' : 'Hidden'}</span></button></div>
        ${g.show ? `<div class="pe-el" data-el="logo"><div class="pe-icons">${icons('logo', ['fx', 'pos', 'size'])}<button type="button" class="pe-ic" id="pePanel" data-do="behind" title="Panel behind the logo" aria-label="Panel behind the logo" aria-pressed="${P.hasPanel(d)}">${ms('format_color_fill')}</button>${upload('logo', 'upload', 'Use another logo', 'pe-ic')}</div>
          ${g.image ? '<button type="button" class="text" id="peLogoStore" data-do="storelogo">Use the store logo</button>' : ''}${error('logo')}${options('logo')}</div>` : ''}</section>
      <section>${groupHtml('peImage', 'Foreground image', 'Optional: a product or a cut-out on top of the background. A PNG with a transparent background works best. The copy makes room for it up to 100 per cent; past that it runs off the edges. PNG, JPEG or WebP, up to 20 MB.')}
        ${d.image ? `<div class="pe-el" data-el="image"><div class="pe-icons">${icons('image', ['fx', 'pos', 'size'])}<button type="button" class="pe-ic" id="peFront" data-do="front" title="${d.image.front ? 'In front of the copy' : 'Behind the copy'}" aria-label="In front of the copy" aria-pressed="${d.image.front}">${ms(d.image.front ? 'flip_to_front' : 'flip_to_back')}</button>${upload('image', 'upload', 'Replace image', 'pe-ic')}<button type="button" class="pe-ic pe-end" id="peRm-image" data-do="remove" data-v="image" title="Remove image" aria-label="Remove image">${ms('delete')}</button></div>${error('image')}${options('image')}</div>`
    : `<div class="pe-row">${upload('image', 'add_photo_alternate', 'Add image')}</div>${error('image')}`}</section>
      <section><div class="pe-h">${groupHtml('peBg', 'Background', 'A colour, two colours that can move, or an image. An image is cropped to fill the screen either way up; darken it to make the copy easier to read. PNG, JPEG or WebP, up to 20 MB.')}${segment('bg', 'Background', [['colour', 'Colour'], ['image', 'Image']], asImage ? 'image' : 'colour')}</div>
        ${asImage ? `<div class="pe-row">${upload('background', 'upload', bg.image ? 'Replace image' : 'Upload image')}${bg.image ? '<button type="button" class="text" id="peRm-background" data-do="remove" data-v="background">Remove</button>' : ''}</div>${error('background')}
          ${bg.image ? `<div class="pe-slide"><span class="hint">Darken</span><input type="range" id="peDarken" min="${FREE.darken[0]}" max="${FREE.darken[1]}" step="5" value="${bg.darken}" aria-label="Darken the image" aria-valuetext="${bg.darken} per cent"><output id="peDarkenOut" for="peDarken">${bg.darken}%</output></div>` : ''}`
    : `${segment('count', 'Colours', [['1', 'One colour'], ['2', 'Two colours']], two ? '2' : '1')}
          <div class="pe-looks" role="group" aria-label="Ready-made looks">${P.looks(at.brand, two).map(([name, a, b = a], i) => `<button type="button" id="peLook-${i}" data-do="look" data-v="${i}" title="${name}" aria-label="${name}" aria-pressed="${bg.colours[0] === a && (bg.colours[1] || a) === b}" style="background:linear-gradient(155deg,${a},${b})"></button>`).join('')}</div>
          <div class="pe-row"><span class="hint">${two ? 'Your own colours' : 'Your own colour'}</span><input type="color" id="peBg0" value="${bg.colours[0]}" aria-label="${two ? 'First colour' : 'Background colour'}">${two ? `<input type="color" id="peBg1" value="${bg.colours[1]}" aria-label="Second colour">` : ''}</div>
          ${two ? `<div class="pe-row"><span class="hint">Movement</span>${segment('movement', 'Movement', MOVEMENTS, bg.movement)}</div>` : ''}`}</section>`;
  }
  /** Draw the controls again. The focus stays on the control it was on; where that has gone, or is switched off, on the one beside it. */
  function controls() {
    const had = focused(), used = inUse(), id = had && had.id, caret = had && had.type === 'text' ? [had.selectionStart, had.selectionEnd] : null;
    menus.close();
    ctl.innerHTML = html();
    for (const b of $('peTurn').children) b.setAttribute('aria-pressed', String(b.dataset.v === turn));
    if (!id) return;
    const ok = (e) => e && !e.disabled;
    const to = [$(id), $({ peUp: 'peDown', peDown: 'peUp' }[id]), $(`pe-${panel.id}-${panel.k}`)].find(ok);
    if (!to) return;
    to.focus({ preventScroll: true });
    if (!used) { cancelAnimationFrame(due); due = 0; }
    if (caret && to.id === id) to.setSelectionRange(...caret);
  }

  const setLook = (d, i) => { const two = d.background.colours.length > 1, [, a, b] = P.looks(at.brand, two)[i]; d.background.colours = two ? [a, b] : [a]; };
  // What each control does (data-do), given its data-v and the element whose options are open.
  const act = {
    panel: (b) => { const { id, k } = b.dataset; panel = panel.id === id && panel.k === k ? { id: '', k: '' } : { id, k }; controls(); },
    fx: (b, o) => change(() => { o.animation = b.dataset.v; }, true),
    all: (b, o) => change((d) => P.useForAll(d, { ...o }), true),
    spot: (b) => change((d) => P.toSpot(d, panel.id, ...b.dataset.v.split(' '))),
    move: (b) => { sel = panel.id; shift(panel.id, +b.dataset.by); },
    nudge: (b, o) => { const [, , x, y] = NUDGES.find(([way]) => way === b.dataset.v); endPlay(); o.dx += x * P.NUDGE; o.dy += y * P.NUDGE; settle(panel.id); step(); },
    size: (b, o) => change(() => { o.size = b.dataset.v; }),
    fill: (b, o) => change(() => { o.fill = !o.fill; Object.assign(o, { size: o.fill ? 100 : 65, dx: 0, dy: 0 }); }),
    colour: (b, o) => change(() => { o.colour = b.dataset.v; }),
    highlight: (b, o) => change(() => { o.highlight = b.dataset.v; }),
    add: (b) => { let id; change((d) => { id = P.addLine(d, b.dataset.v, at.brand); }); $(`peT-${id}`).focus(); },
    logo: () => change((d) => { d.logo.show = !d.logo.show; if (panel.id === 'logo') panel = { id: '', k: '' }; }),
    behind: () => change((d) => { d.logo.panel = P.hasPanel(d) ? 'off' : 'on'; }),
    storelogo: () => { change((d) => { d.logo.image = null; }); $('peUp-logo').focus(); },
    front: () => change((d) => { d.image.front = !d.image.front; }),
    bg: (b) => {
      const image = b.dataset.v === 'image';
      if (image && S.d.background.type === 'colour' && !S.mem.image) { imageTab = true; controls(); return; } // nothing changes until there is one
      imageTab = false;
      change((d) => { if (!image) P.toColour(d, S.mem, at.brand); else if (d.background.type === 'colour') P.toImage(d, S.mem, S.mem.image); });
    },
    count: (b) => change((d) => (b.dataset.v === '1' ? P.oneColour(d, S.mem) : P.twoColours(d, S.mem, at.brand))),
    look: (b) => change((d) => setLook(d, +b.dataset.v)),
    movement: (b) => change((d) => { d.background.movement = b.dataset.v; }),
    upload: (b) => { if (at.busy.has(b.dataset.v)) return; target = b.dataset.v; $('peFile').click(); },
    remove: (b) => {
      const what = b.dataset.v;
      change((d) => { if (what === 'image') { d.image = null; if (panel.id === 'image') panel = { id: '', k: '' }; } else { P.toColour(d, S.mem, at.brand); S.mem.image = null; } });
      $(what === 'image' ? 'peUp-image' : 'bg-colour').focus();
    },
  };
  ctl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !at || at.saving) return;
    if (b.dataset.act) { const { el } = b.closest('[data-el]').dataset; menus.close(); more(el, b.dataset.act); return; }
    if (act[b.dataset.do]) act[b.dataset.do](b, panel.id ? P.elementOf(S.d, panel.id) : null);
  });
  /** A line's three dots. */
  function more(id, what) {
    if (what === 'remove') {
      const i = S.d.lines.findIndex((l) => l.id === id);
      if (panel.id === id) panel = { id: '', k: '' };
      change((d) => P.removeLine(d, id));
      $(`peT-${S.d.lines[Math.min(i, S.d.lines.length - 1)].id}`).focus();
      return;
    }
    // Where the cursor was left in the field, with a space on the side that needs one.
    const field = $(`peT-${id}`), l = line(id), token = `\${${what.slice(6)}}`, from = field.selectionStart ?? l.text.length, to = field.selectionEnd ?? from;
    const a = l.text.slice(0, from), b = l.text.slice(to), put = `${a && !/\s$/.test(a) ? ' ' : ''}${token}${b && !/^[\s.,!?]/.test(b) ? ' ' : ''}`;
    if (a.length + put.length + b.length > FREE.kinds[l.kind]) { $('peLive').textContent = ''; fault('There is no room for that in this line.'); field.focus(); return; }
    change(() => { l.text = a + put + b; });
    const again = $(`peT-${id}`);
    again.focus(); again.setSelectionRange(a.length + put.length, a.length + put.length);
  }

  // Typing and sliding: the preview follows, the controls are drawn again when it is let go.
  ctl.addEventListener('input', (e) => {
    const t = e.target, o = panel.id ? P.elementOf(S.d, panel.id) : null, v = t.value;
    fault('');
    endPlay();
    const slid = (out, text) => { $(out).textContent = text; t.setAttribute('aria-valuetext', text.replace('%', ' per cent')); };
    if (t.dataset.line) {
      const l = line(t.dataset.line), word = /\s$/.test(v) && v.length > l.text.length; // a word is finished: a step of its own
      l.text = v;
      if (missing) { missing = ''; $('peMissing').remove(); t.removeAttribute('aria-invalid'); t.removeAttribute('aria-describedby'); }
      draw(); step(t.id);
      if (word) run = '';
      if (panel.id === l.id && $('peSpeed')) slid('peSpeedOut', seconds(l.id));
    } else if (t.id === 'peSpeed') { o.speed = +v; slid('peSpeedOut', seconds(panel.id)); step(t.id); }
    else if (t.id === 'peSize') { o.size = +v; draw(); slid('peSizeOut', `${v}%`); step(t.id); }
    else if (t.id === 'peDarken') { S.d.background.darken = +v; draw(); slid('peDarkenOut', `${v}%`); step(t.id); }
    else if (t.id === 'peOwn') { o[t.dataset.k] = v; draw(); step(t.id); }
    else if (t.id === 'peBg0' || t.id === 'peBg1') { S.d.background.colours[+t.id.at(-1)] = v; draw(); step(t.id); }
  });
  ctl.addEventListener('change', (e) => {
    if (e.target.dataset.line) { run = ''; return; }
    // An image made smaller is not where its offsets say any more: keep the place it has, in the same step.
    if (e.target.id === 'peSize') { settle('image'); step(e.target.id); }
    run = '';
    controls();
    if (e.target.id === 'peSpeed' && !calm.matches) draw({ enter: true });
  });
  ctl.addEventListener('focusin', (e) => { const x = e.target.closest('[data-el]'); if (x && at) select(x.dataset.el); });
  ctl.addEventListener('focusout', () => { run = ''; });

  $('peName').oninput = (e) => {
    fault('');
    S.name = e.target.value; S.named = !!S.name.trim();
    if (!S.named) S.name = P.autoName(S.d, filled);
    step('peName');
  };
  $('peName').onchange = (e) => { run = ''; e.target.value = S.name; }; // cleared: it follows the heading again
  $('peUndo').onclick = () => go(-1);
  $('peRedo').onclick = () => go(1);
  root.addEventListener('keydown', (e) => {
    if (!at || e.defaultPrevented) return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (key === 'z' || key === 'y')) { e.preventDefault(); go(key === 'y' || e.shiftKey ? 1 : -1); }
    if (e.key === 'Escape' && e.target.closest('[data-panel]')) { const id = `pe-${panel.id}-${panel.k}`; panel = { id: '', k: '' }; controls(); $(id).focus(); }
  });
  $('peTurn').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; turn = b.dataset.v; endPlay(); draw(); controls(); onChange(); };
  $('pePlay').onclick = play;
  $('peBack').onclick = () => { if (!at.saving) onBack(); };

  // ── images ───────────────────────────────────────────────────────────
  let target = '';
  $('peFile').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f && at) take(target, f); };
  /** Send a picked file, and put it in the design once it is there and loaded. Until then, and if it is refused, nothing changes. */
  async function take(what, file) {
    const mine = at;
    delete mine.errors[what];
    mine.busy.add(what); controls(); bar();
    let im = null;
    try {
      const { imageId, url, width, height } = await api.uploadTemplateImage(mine.pharmacyId, await prepareImage(file, { clear: what !== 'background' }));
      await Object.assign(new Image(), { src: url }).decode().catch(() => {});
      im = { imageId, url, width, height };
    } catch (e) { mine.errors[what] = e.message; }
    mine.busy.delete(what);
    if (at !== mine) return; // closed meanwhile
    if (!im) { controls(); bar(); return; }
    fault('');
    if (what === 'image') { panel = { id: 'image', k: 'pos' }; sel = 'image'; }
    change((d) => {
      if (what === 'image') d.image = d.image ? { ...d.image, ...im } : P.newImage(im);
      else if (what === 'logo') Object.assign(d.logo, { image: im, show: true });
      else { P.toImage(d, S.mem, im); imageTab = false; }
    }, what === 'image');
  }

  // ── save ─────────────────────────────────────────────────────────────
  function fault(text) {
    if ($('peErr').textContent === text) return;
    const used = inUse();
    $('peErr').textContent = text; $('peErr').hidden = !text;
    if (used) clear(); // the controls moved with it
  }
  $('peSave').onclick = async () => {
    const mine = at;
    if (mine.saving) return;
    fault('');
    if (mine.busy.size) { fault('An image is still uploading. Save when it is in.'); return; }
    if (!P.hasContent(S.d)) { missing = 'Enter a heading, or add an image.'; controls(); $(`peT-${S.d.lines[0].id}`).focus(); return; }
    const isNew = !mine.id, design = P.forSaving(S.d), name = S.name.trim() || 'Image promo';
    endPlay(); draw();
    mine.saving = true; $('peBody').inert = $('peName').readOnly = true; bar(); // what is being saved stays as it is
    try {
      const t = isNew ? await api.createOwnTemplate(mine.pharmacyId, { name, design }) : dirty() ? await api.updateOwnTemplate(mine.pharmacyId, mine.id, { name, design }, mine.version) : null;
      if (at === mine) onSaved(t, isNew, name);
    } catch (e) {
      if (at !== mine) return;
      mine.saving = $('peBody').inert = $('peName').readOnly = false; bar();
      fault(`This local promo is not saved. ${e.message || ''}`.trim());
    }
  };

  return {
    open({ pharmacyId, template, seconds: length, store, show }) {
      const brand = P.brandOf(store.brand);
      at = { pharmacyId, id: template ? template.id : null, version: template && template.version, seconds: length, store, brand, saving: false, busy: new Set(), errors: {} };
      S = { d: template ? P.forEditing(template.design) : P.newDesign(brand), name: template ? template.name : '', named: !!template, mem: {} };
      at.base = saves();
      past = [write()]; here = 0; run = ''; panel = { id: '', k: '' }; sel = ''; turn = 'portrait'; imageTab = false; missing = '';
      $('peBody').inert = $('peName').readOnly = false;
      $('peName').value = S.name;
      $('peLen').textContent = `${length} s`; $('peLen').title = `A local promo plays for ${length} seconds`;
      fault(''); $('peLive').textContent = '';
      show();
      controls(); draw({ enter: !calm.matches }); bar();
      // Ready to type, except where that would open a keyboard over the page.
      (matchMedia('(pointer: coarse)').matches || root.clientWidth <= 640 ? $('peBack') : $(`peT-${S.d.lines[0].id}`)).focus({ preventScroll: true });
    },
    close() { endPlay(); at = null; S = null; drag = null; menus.close(); ctl.innerHTML = ''; screen.innerHTML = ''; },
    get active() { return !!at; },
    get unsaved() { return unsaved(); },
    get orientation() { return turn; },
    /** What a screen would play, for Download MP4. */
    play: () => ownPlay({ id: at.id, name: S.name, design: P.forSaving(S.d) }),
    get saved() { return at && at.id && !unsaved() ? { id: at.id, name: S.name } : null; },
    /** Where the page may add a control of its own, beside Play. */
    more: $('peMore'),
  };
}
