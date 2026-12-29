// The form for a location's details, which its previews show (REQUIREMENTS.md items 53 and 54, js/details.js): in Settings
// for head office, and in Settings on the location's own page. Both edit the same record. Every field is optional. Under
// each one: who saved it last and when.
//
//   createDetailsForm({ root, auto, noun, onEdit, onSave, onLogo }) -> { load, fill, focus, discard, dirty }
//
// auto: true saves as you type, like the rest of Settings (onEdit(id, value)); false keeps the changes in the form until
//   Save changes (onSave({id: value}), which resolves once they are stored and throws the reason they are not).
// noun(): the kind of business, "pharmacy".
// onLogo(file | null): upload or remove the logo, at once in both.

import { esc } from '../../js/tokens.js';
import { DAYS, DAY_NAMES } from '../../js/hours.js';
import { FIELDS, STATES, valueOf, savedText } from './details.js';

const INPUT = { name: 'sName', address: 'sAddress', suburb: 'sSuburb', state: 'sState', phone: 'sPhone', primary: 'cP', accent: 'cA' };
const same = (a, b) => JSON.stringify(a || '') === JSON.stringify(b || '');

export function createDetailsForm({ root, auto, noun, onEdit, onSave, onLogo }) {
  let ph = null, saving = false;
  let draft = {}; // what was changed here and is not on the record: everything until it is saved, or a day with a time missing
  const $ = (id) => document.getElementById(id);
  const saved = (id) => `<span class="hint df-saved" id="df-${id}" data-saved="${id}"></span>`;
  const text = (id, label, more = '') => `<label class="f"><span>${label}</span><input id="${INPUT[id]}" autocomplete="off" aria-describedby="df-${id}" ${more}>${saved(id)}</label>`;
  const token = auto ? ' <code class="tok" id="sNameTok" title="Copy shows this name where it has ${StoreName}. On screens it is the store name from Personalisation Hub, and this one only when it has none there.">${StoreName}</code>' : '';
  root.classList.add('df');
  root.innerHTML = `<div class="grid2">
      ${text('name', `<span data-say>Pharmacy name</span>${token}`, 'maxlength="120" placeholder="e.g. Brighton Pharmacy"')}
      ${text('phone', 'Phone', 'maxlength="40" inputmode="tel" placeholder="e.g. 03 9000 0000"')}
      ${text('address', 'Address', 'maxlength="200" placeholder="e.g. 12 Bay Street, Brighton"')}
      ${text('suburb', 'Suburb', 'maxlength="80" placeholder="e.g. Brighton"')}
      <label class="f"><span>State</span><select id="sState" aria-describedby="df-state"><option value="">Not set</option>${STATES.map((s) => `<option>${s}</option>`).join('')}</select>${saved('state')}</label>
    </div>
    <div class="f" role="group" aria-labelledby="dfHoursT" aria-describedby="df-hours"><span id="dfHoursT">Opening hours</span>
      <div class="df-hours" id="dfHours">${DAYS.map((d) => `<div class="df-day" data-day="${d}"><label class="chk"><input type="checkbox" aria-label="${DAY_NAMES[d]}: open">${DAY_NAMES[d]}</label>
        <span class="df-times"><input type="time" data-t="open" aria-label="${DAY_NAMES[d]} opens">to<input type="time" data-t="close" aria-label="${DAY_NAMES[d]} closes"></span><span class="hint df-closed">Closed</span></div>`).join('')}</div>
      <span class="hint err" id="dfHoursErr" role="alert" hidden></span>${saved('hours')}</div>
    <div class="grid2">
      <label class="f"><span>Primary colour</span><input id="cP" type="color" aria-describedby="df-primary">${saved('primary')}</label>
      <label class="f"><span>Accent colour</span><input id="cA" type="color" aria-describedby="df-accent">${saved('accent')}</label>
    </div>
    <div class="f"><div class="f-h"><span>Logo</span><span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About the logo" aria-describedby="logoTip">info</span><span class="infotip" id="logoTip" role="tooltip">Transparent PNG, light artwork for the dark header. Shown top centre on every screen.</span></span></div>
      <div class="logo-row"><div class="logo-prev" id="logoPrev"></div>
        <input id="logoIn" type="file" accept="image/png" hidden>
        <button type="button" id="logoBtn"><span class="ms">upload</span><span id="logoBtnTx">Upload logo</span></button>
        <button type="button" id="logoRm" class="text" hidden><span class="ms">delete</span>Remove</button></div>
      <span class="hint err" id="logoErr" role="alert" hidden></span>${saved('logo')}</div>
    ${auto ? '' : `<div class="ow-bar"><span class="hint" id="dfState" role="status"></span><span class="hint err" id="dfErr" role="alert" hidden></span>
      <button type="button" id="dfCancel">Cancel</button><button type="button" class="primary" id="dfSave">Save changes</button></div>`}`;

  const say = (el, m) => { el.textContent = m || ''; el.hidden = !m; };
  const dayRows = () => [...$('dfHours').children];
  const shown = (id) => (id in draft ? draft[id] : valueOf(ph, id));
  /** Ticked days with a time missing: they are not saved until both are in. */
  const halfDays = (hours) => DAYS.filter((d) => hours[d] && !(hours[d].open && hours[d].close));

  function edit(id, value) {
    const half = id === 'hours' ? halfDays(value) : [];
    say($('dfHoursErr'), half.length ? `Add both times for ${half.map((d) => DAY_NAMES[d]).join(', ')}.` : id === 'hours' ? '' : $('dfHoursErr').textContent);
    if (auto && !half.length) { delete draft[id]; onEdit(id, value); }
    else if (!auto && same(value, valueOf(ph, id))) delete draft[id];
    else draft[id] = value;
    marks();
  }
  for (const [id, el] of Object.entries(INPUT)) $(el).addEventListener(id === 'state' ? 'change' : 'input', (e) => edit(id, id === 'primary' || id === 'accent' ? e.target.value.toLowerCase() : e.target.value));
  $('dfHours').addEventListener('input', (e) => {
    const row = e.target.closest('.df-day'), now = { ...(shown('hours') || {}) }, d = row.dataset.day;
    if (e.target.type === 'checkbox') {
      // A day opened starts with the times of the open day before it.
      const before = DAYS.slice(0, DAYS.indexOf(d)).reverse().find((x) => now[x] && now[x].open && now[x].close);
      if (e.target.checked) now[d] = before ? { ...now[before] } : { open: '', close: '' }; else delete now[d];
    } else now[d] = { ...now[d], [e.target.dataset.t]: e.target.value };
    edit('hours', Object.fromEntries(DAYS.filter((x) => now[x]).map((x) => [x, now[x]])));
    drawHours();
  });

  function drawHours() {
    const hours = shown('hours') || {};
    for (const row of dayRows()) {
      const h = hours[row.dataset.day];
      row.classList.toggle('open', !!h);
      row.querySelector('[type=checkbox]').checked = !!h;
      for (const t of row.querySelectorAll('[type=time]')) if (t !== document.activeElement || !h) t.value = h ? h[t.dataset.t] : '';
    }
  }
  function drawLogo() {
    const url = valueOf(ph, 'logo');
    $('logoPrev').innerHTML = url ? `<img src="${esc(url)}" alt="">` : '<span class="hint" style="color:#fff">No logo</span>';
    $('logoPrev').style.background = shown('primary');
    $('logoRm').hidden = !url;
    $('logoBtnTx').textContent = url ? 'Replace logo' : 'Upload logo';
    $('logoBtn').disabled = !ph.id;
    $('logoBtn').title = ph.id ? '' : 'Add the name and store code first';
  }
  /** Under each field who saved it, and in the bar whether there is something to save. */
  function marks() {
    for (const { id } of FIELDS) root.querySelector(`[data-saved="${id}"]`).textContent = savedText(ph, id, noun());
    if (auto) return;
    const n = Object.keys(draft).length;
    $('dfState').textContent = saving ? 'Saving…' : n ? 'You have unsaved changes.' : 'No changes to save.';
    $('dfState').classList.toggle('warn', n > 0 && !saving);
    $('dfSave').disabled = $('dfCancel').disabled = !n || saving;
  }
  /** The form as the record is now. What is being typed, or not saved yet, stays. */
  function fill() {
    if (!ph) return;
    for (const [id, el] of Object.entries(INPUT)) if (!(auto && $(el) === document.activeElement)) { const v = shown(id); if ($(el).value !== v) $(el).value = v; }
    drawHours(); drawLogo(); marks();
  }
  function load(next) {
    if (!ph || ph.id !== next.id || !next.id) { draft = {}; say($('dfHoursErr'), ''); say($('logoErr'), ''); if (!auto) say($('dfErr'), ''); }
    ph = next;
    fill();
  }

  const discard = () => { draft = {}; if (!auto) say($('dfErr'), ''); say($('dfHoursErr'), ''); fill(); };
  if (!auto) {
    addEventListener('beforeunload', (e) => { if (Object.keys(draft).length) { e.preventDefault(); e.returnValue = ''; } });
    $('dfCancel').onclick = discard;
    $('dfSave').onclick = async () => {
      if (saving) return;
      // Hours with a time missing stay in the form, with the message; everything else is saved.
      const { hours, ...rest } = draft, half = halfDays(hours || {}).length > 0, sent = hours && !half ? draft : rest;
      if (half) $('dfHoursErr').scrollIntoView({ block: 'center' });
      if (!Object.keys(sent).length) return;
      saving = true; say($('dfErr'), ''); marks();
      try {
        await onSave(sent);
        // Anything typed while it was being saved is still to be saved.
        draft = Object.fromEntries(Object.entries(draft).filter(([id, v]) => !same(v, sent[id])));
      } catch (e) { say($('dfErr'), e.message); }
      saving = false; fill();
    };
  }
  async function logo(file) {
    say($('logoErr'), '');
    if (file && file.type !== 'image/png') { say($('logoErr'), 'Upload a transparent PNG.'); return; }
    $('logoBtn').disabled = true;
    try { await onLogo(file); } catch (e) { say($('logoErr'), e.message); }
    fill();
  }
  $('logoBtn').onclick = () => $('logoIn').click();
  $('logoIn').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) logo(f); };
  $('logoRm').onclick = () => logo(null);

  return {
    load, fill,
    /** Drop what is not saved. */
    discard,
    /** Bring field `id` into view and put the focus on it. */
    focus(id) {
      const el = id === 'hours' ? $('dfHours').querySelector('input') : id === 'logo' ? $('logoBtn') : $(INPUT[id]);
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'center' });
    },
    get dirty() { return Object.keys(draft).length > 0; },
  };
}
