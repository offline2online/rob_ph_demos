// The form for a location's details (REQUIREMENTS.md items 53, 54 and 56, js/details.js): in Settings for head office, and
// in Settings on the location's own page, where they are the location's own and only its previews there show them. Every
// field is optional. Under each one: who saved it last and when.
//
//   createDetailsForm({ root, own, noun, onEdit, onSave, onLogo }) -> { load, fill, focus, discard, dirty }
//
// own: false for head office's: they are saved as you type, like the rest of Settings (onEdit(id, value)).
//   true for the location's own: the changes stay in the form until Save changes (onSave({id: value}), which resolves once
//   they are stored and throws the reason they are not), and an empty field shows head office's.
// noun(): the kind of business, "pharmacy".
// onLogo(file | null): upload or remove the logo, at once in both.

import { esc } from '../../js/tokens.js';
import { FIELDS, isColour, valueOf, hqValueOf, savedText, ownSavedText } from './details.js';

const INPUT = { name: 'sName', suburb: 'sSuburb', phone: 'sPhone', primary: 'cP', accent: 'cA' };

export function createDetailsForm({ root, own, noun, onEdit, onSave, onLogo }) {
  let ph = null, saving = false;
  let draft = {}; // the location's own: what was changed here and is not saved
  const $ = (id) => document.getElementById(id);
  const saved = (id) => `<span class="hint df-saved" id="df-${id}" data-saved="${id}"></span>`;
  const text = (id, label, more = '') => `<label class="f"><span>${label}</span><input id="${INPUT[id]}" autocomplete="off" aria-describedby="df-${id}" ${more}>${saved(id)}</label>`;
  const colour = (id, label) => `<div class="f"><label for="${INPUT[id]}">${label}</label><input id="${INPUT[id]}" type="color" aria-describedby="df-${id}">${saved(id)}
      ${own ? `<button type="button" class="text df-hq" data-hq="${id}" aria-label="${label}: use head office's" hidden>Use head office's</button>` : ''}</div>`;
  const token = own ? '' : ' <code class="tok" id="sNameTok" title="Copy shows this name where it has ${StoreName}. On screens it is the store name from Personalisation Hub, and this one only when it has none there.">${StoreName}</code>';
  root.classList.add('df');
  root.innerHTML = `<div class="grid2">
      ${text('name', `<span data-say>Pharmacy name</span>${token}`, 'maxlength="120"')}
      ${text('suburb', 'Suburb', 'maxlength="80" placeholder="e.g. Brighton"')}
      ${text('phone', 'Phone', 'maxlength="40" inputmode="tel" placeholder="e.g. 03 9000 0000"')}
    </div>
    <div class="grid2">${colour('primary', 'Primary colour')}${colour('accent', 'Accent colour')}</div>
    <div class="f"><div class="f-h"><span>Logo</span><span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About the logo" aria-describedby="logoTip">info</span><span class="infotip" id="logoTip" role="tooltip">A transparent PNG with light artwork works best, as it sits on the primary colour.</span></span></div>
      <div class="logo-row"><div class="logo-prev" id="logoPrev"></div>
        <input id="logoIn" type="file" accept="image/png" hidden>
        <button type="button" id="logoBtn"><span class="ms">upload</span><span id="logoBtnTx">Upload logo</span></button>
        <button type="button" id="logoRm" class="text" hidden><span class="ms">delete</span>Remove</button></div>
      <span class="hint err" id="logoErr" role="alert" hidden></span>${saved('logo')}</div>
    ${own ? `<div class="ow-bar"><span class="hint" id="dfState" role="status"></span><span class="hint err" id="dfErr" role="alert" hidden></span>
      <button type="button" id="dfCancel">Cancel</button><button type="button" class="primary" id="dfSave">Save changes</button></div>` : ''}`;
  // The example in an empty field; the name's names the kind of business.
  const examples = Object.fromEntries(Object.entries(INPUT).map(([id, el]) => [id, $(el).placeholder]));
  const example = (id) => (id !== 'name' ? examples[id] : `e.g. Brighton${noun() === 'location' ? '' : ` ${noun()[0].toUpperCase()}${noun().slice(1)}`}`);

  const say = (el, m) => { el.textContent = m || ''; el.hidden = !m; };
  /** What is stored for a field in this form: the location's own, or head office's. */
  const stored = (id) => valueOf(own ? ph.preview || {} : ph, id);
  const mine = (id) => (id in draft ? draft[id] : stored(id));
  /** What its input holds: a colour input always has one, so the location's shows head office's where it has none. */
  const shown = (id) => mine(id) || (own && isColour(id) ? valueOf(ph, id) : '');

  function edit(id, value) {
    if (!own) onEdit(id, value);
    else if (value === stored(id)) delete draft[id];
    else draft[id] = value;
    marks();
  }
  for (const [id, el] of Object.entries(INPUT)) $(el).addEventListener('input', (e) => {
    edit(id, isColour(id) ? e.target.value.toLowerCase() : e.target.value);
    if (id === 'primary') drawLogo();
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-hq]');
    if (!b) return;
    edit(b.dataset.hq, '');
    fill();
    $(INPUT[b.dataset.hq]).focus();
  });

  function drawLogo() {
    const url = stored('logo') || valueOf(ph, 'logo');
    $('logoPrev').innerHTML = url ? `<img src="${esc(url)}" alt="">` : '<span class="hint" style="color:#fff">No logo</span>';
    $('logoPrev').style.background = shown('primary');
    $('logoRm').hidden = !stored('logo');
    $('logoBtnTx').textContent = stored('logo') ? 'Replace logo' : 'Upload logo';
    $('logoBtn').disabled = !ph.id;
    $('logoBtn').title = ph.id ? '' : 'Add the store code and business type first';
  }
  /** Under each field who saved it, and in the bar whether there is something to save. */
  function marks() {
    for (const { id } of FIELDS) root.querySelector(`[data-saved="${id}"]`).textContent = (own ? ownSavedText : savedText)(ph, id, noun());
    if (!own) return;
    for (const b of root.querySelectorAll('[data-hq]')) b.hidden = !mine(b.dataset.hq);
    const n = Object.keys(draft).length;
    $('dfState').textContent = saving ? 'Saving…' : n ? 'You have unsaved changes.' : 'No changes to save.';
    $('dfState').classList.toggle('warn', n > 0 && !saving);
    $('dfSave').disabled = $('dfCancel').disabled = !n || saving;
  }
  /** The form as the record is now. What is being typed, or not saved yet, stays. */
  function fill() {
    if (!ph) return;
    for (const [id, el] of Object.entries(INPUT)) {
      if (!isColour(id)) $(el).placeholder = (own && hqValueOf(ph, id)) || example(id);
      if (own || $(el) !== document.activeElement) { const v = shown(id); if ($(el).value !== v) $(el).value = v; }
    }
    drawLogo(); marks();
  }
  function load(next) {
    if (!ph || ph.id !== next.id || !next.id) { draft = {}; say($('logoErr'), ''); if (own) say($('dfErr'), ''); }
    ph = next;
    fill();
  }

  const discard = () => { draft = {}; if (own) say($('dfErr'), ''); fill(); };
  if (own) {
    addEventListener('beforeunload', (e) => { if (Object.keys(draft).length) { e.preventDefault(); e.returnValue = ''; } });
    $('dfCancel').onclick = discard;
    $('dfSave').onclick = async () => {
      if (saving) return;
      const sent = { ...draft };
      saving = true; say($('dfErr'), ''); marks();
      try {
        await onSave(sent);
        // Anything typed while it was being saved is still to be saved.
        draft = Object.fromEntries(Object.entries(draft).filter(([id, v]) => v !== sent[id]));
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
      const el = id === 'logo' ? $('logoBtn') : $(INPUT[id]);
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'center' });
    },
    get dirty() { return Object.keys(draft).length > 0; },
  };
}
