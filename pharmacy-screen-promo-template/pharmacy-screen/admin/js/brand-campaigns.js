// Brand Campaigns: head office's page for the brand campaigns pharmacies see on Promo Performance (REQUIREMENTS.md
// items 35 and 41, docs/USER-GUIDE.md → "Brand Campaigns"). Administrators only: it is opened from the editor's
// toolbar, which a store user never sees, and the config API refuses brand campaign writes from anyone but an
// administrator.
//
//   GET    /api/admin/brand-campaigns                      the campaigns, in their sort order
//   POST   /api/admin/brand-campaigns                      New Brand Campaign (on Done)
//   PATCH  /api/admin/brand-campaigns/{id}                 brand, campaign, thumbnail label and headline (on Done)
//   PUT    /api/admin/brand-campaigns/{id}/thumbnail       the 330 × 400 thumbnail image (on Done): any photo the browser
//                                                          can decode, cropped and resized here (cropThumbnail)
//   DELETE /api/admin/brand-campaigns/{id}/thumbnail       Use text thumbnail (on Done)
//   DELETE /api/admin/brand-campaigns/{id}                 Remove from pharmacies
//   GET    /api/admin/pharmacies                           the pharmacies, for the Results tab's Pharmacy drop-down
//
// Three tabs (items 41 and 43): **Brand campaigns** (the default), **Results** and **Activity log**. Brand campaigns holds the editable cards and
// no numbers. Each card is drawn by the same code as the store's card on Promo Performance (performance.js →
// brandCardInner), without the Log buttons, so what head office sees here is what pharmacies see. The three dots open
// the card's fields under it; the card follows every keystroke, and Done saves. Status, schedules, pharmacies and
// screens are not shown: Personalisation Hub manages those. Results (js/hq-results.js) is the pharmacy Results tab for
// all pharmacies or one, chosen in its Pharmacy drop-down. No enquiry-to-sale rate is shown anywhere. Activity log
// (js/activity-log.js) lists every enquiry, sale and undo error, with filters and Export to Excel.

import { esc } from '../../js/tokens.js';
import { brandCardInner } from './performance.js';
import { CATEGORIES, cleanSku, skuProblem, parseRrp, rrpText } from './model.js';
import { createHqResults } from './hq-results.js';
import { createActivityLog } from './activity-log.js';

const TABS = ['campaigns', 'results', 'log'];
const THUMB = { width: 330, height: 400 };
// Any photo the browser can decode is accepted: it is centre-cropped (cover) to 330:400, resized to exactly 330 × 400
// and re-encoded as JPEG on a canvas, so the upload is always a small 330 × 400 JPEG (the API still checks that).
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const JPEG_QUALITY = 0.88;
const UNSUPPORTED = "This image format isn't supported in this browser. Save it as JPEG or PNG and try again.";
const isImageFile = (f) => /^image\//i.test(f.type || '') || /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(f.name || '');

/**
 * Decode an image file: {img, url, width, height}, or null when this browser cannot decode it (HEIC outside Safari).
 * An <img> applies the photo's EXIF orientation, so a portrait phone photo comes out upright; a GIF gives its first frame.
 */
async function decodeImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty');
    return { img, url, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

/** The 330:400 part of a width × height image to keep: as large as fits (cover), at position fx, fy (0..1, 0.5 = centre). */
export function cropRect(width, height, fx = 0.5, fy = 0.5) {
  const ratio = THUMB.width / THUMB.height;
  const clamp = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0.5));
  if (width / height > ratio) {
    const sw = height * ratio;
    return { sx: (width - sw) * clamp(fx), sy: 0, sw, sh: height };
  }
  const sh = width / ratio;
  return { sx: 0, sy: (height - sh) * clamp(fy), sw: width, sh };
}

/** Crop and resize a decoded image to exactly 330 × 400 and encode it as a JPEG Blob. */
async function cropThumbnail(src, fx, fy) {
  const c = document.createElement('canvas');
  c.width = THUMB.width; c.height = THUMB.height;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; // a transparent PNG gets a white background, not black
  x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = 'high';
  const r = cropRect(src.width, src.height, fx, fy);
  x.drawImage(src.img, r.sx, r.sy, r.sw, r.sh, 0, 0, c.width, c.height);
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  if (!blob) throw new Error('encode');
  return blob;
}

/**
 * @param {object} o
 * @param {object} o.api                      the editor's API client (api.js)
 * @param {() => object[]} o.pharmacies       every pharmacy {id, storeCode, name}
 * @param {() => object[]} o.promotions       the promotions (shared by all pharmacies), for Results' By promotion
 */
export function createBrandCampaigns({ api, pharmacies, promotions }) {
  const $ = (id) => document.getElementById(id);
  const root = $('bcView');
  const P = {
    tab: 'campaigns',
    campaigns: [],
    pharmacies: null, // fresh from the server on each refresh (the Results drop-down), else the editor's list
    edit: null, // {id: string|null (null = new), draft, file, preview, src, fx, fy, clear, err, busy}
    ready: false,
    cropping: Promise.resolve(),
  };

  // ── loading ──────────────────────────────────────────────────────────

  async function refresh() {
    try {
      const [campaigns, phs] = await Promise.all([api.listBrandCampaigns(), api.listPharmacies()]);
      P.campaigns = Array.isArray(campaigns) ? campaigns : [];
      if (Array.isArray(phs)) P.pharmacies = phs;
      showErr('');
    } catch (e) {
      showErr(`Brand Campaigns could not load. ${e.message || ''}`.trim());
    }
    render();
    P.ready = true;
    if (P.tab === 'results') await results.refresh();
    if (P.tab === 'log') await activity.refresh();
  }

  // ── rendering ────────────────────────────────────────────────────────

  function info(id, label, text) {
    return `<span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="${esc(label)}" aria-describedby="${id}">info</span><span class="infotip" id="${id}" role="tooltip">${esc(text)}</span></span>`;
  }

  const pharmacyList = () => P.pharmacies || pharmacies() || [];
  const results = createHqResults({ api, pharmacies: pharmacyList, promotions: () => promotions() || [] });
  const activity = createActivityLog({ api, pharmacies: pharmacyList });
  const shown = () => (P.edit && P.edit.id === null ? [{ id: '', ...P.edit.draft }, ...P.campaigns] : P.campaigns);

  /** The campaign as the card should draw it now: saved fields, or the draft being edited. */
  function view(c) {
    const e = P.edit && (P.edit.id === c.id || (P.edit.id === null && c.id === '')) ? P.edit : null;
    if (!e) return c;
    const thumbnail = e.preview ? { url: e.preview } : e.clear ? null : c.thumbnail || null;
    const rrp = parseRrp(e.draft.rrp);
    return { ...c, ...e.draft, brand: e.draft.brand || 'New brand', campaign: e.draft.campaign || '', sku: cleanSku(e.draft.sku), rrp: Number.isNaN(rrp) ? null : rrp, thumbnail };
  }

  function cardInner(c, i) {
    const v = view(c), editing = !!(P.edit && v !== c) || (P.edit && P.edit.id === null && c.id === '');
    const name = v.brand || 'New brand';
    return brandCardInner(v, `bcn-${i}`, {
      full: true,
      acts: `<button type="button" class="pf-dots bc-edit" aria-expanded="${editing}" aria-controls="bce-${i}" aria-label="More actions for ${esc(name)}" title="More actions"><span class="ms">more_horiz</span></button>`,
    });
  }

  function form(c, i) {
    const e = P.edit;
    const d = e.draft, hasImg = !!(e.preview || (!e.clear && c.thumbnail && c.thumbnail.url));
    const still = e.src && Math.abs(e.src.width / e.src.height - THUMB.width / THUMB.height) < 0.002; // nothing to move
    const crop = e.src ? `<div class="bce-crop${still ? ' still' : ''}" tabindex="0" role="img" aria-label="Thumbnail crop. Drag it, or use the arrow keys, to move the picture." title="Drag to move the picture"><img src="${esc(e.src.url)}" alt="" draggable="false" style="object-position:${(e.fx * 100).toFixed(1)}% ${(e.fy * 100).toFixed(1)}%"></div>` : '';
    const f = (key, label, max) => `<label class="f"><span>${label}</span><input data-f="${key}" maxlength="${max}" value="${esc(d[key] || '')}"${key === 'brand' || key === 'campaign' ? ' required' : ''}></label>`;
    return `<div class="bce" id="bce-${i}" role="group" aria-label="Edit ${esc(d.brand || 'new brand campaign')}">
      <div class="bce-img">
        ${crop || '<span class="ms" aria-hidden="true">add_photo_alternate</span>'}
        <label class="f"><span>Thumbnail image ${info(`bceImgTip-${i}`, 'About the thumbnail image', `Any photo. It's cropped to ${THUMB.width} × ${THUMB.height} px (the mobile store site / QR control banner ratio).`)}</span><input type="file" data-f="file" accept="image/*,.heic,.heif"></label>
        ${hasImg ? '<button type="button" class="bce-clear">Use text thumbnail</button>' : ''}
      </div>
      ${f('brand', 'Brand', 80)}
      ${f('campaign', 'Campaign', 160)}
      ${f('thumbnailLabel', 'Thumbnail label', 24)}
      ${f('thumbnailHeadline', 'Thumbnail headline', 60)}
      <label class="f"><span>SKU ${info(`bceSkuTip-${i}`, 'About the SKU', 'One SKU per campaign. Stored with every logged sale so it can be matched to campaign data. Without one, sales are still logged but cannot be matched.')}</span><input data-f="sku" class="mono" maxlength="40" autocapitalize="characters" spellcheck="false" value="${esc(d.sku || '')}"></label>
      <label class="f"><span>RRP $ (optional) ${info(`bceRrpTip-${i}`, 'About the RRP', 'When set, stored as the RRP with every logged sale.')}</span><input data-f="rrp" inputmode="decimal" placeholder="Optional" value="${esc(d.rrp || '')}"></label>
      <label class="f"><span>Category</span><select data-f="category">${CATEGORIES.map((c) => `<option value="${esc(c)}"${(d.category || 'Uncategorised') === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <span class="hint err bce-err" role="alert"${e.err ? '' : ' hidden'}>${esc(e.err || '')}</span>
      <div class="bce-f">
        <button type="button" class="text bce-rm"><span class="ms">delete</span>Remove from pharmacies</button>
        <button type="button" class="primary bce-done"${e.busy ? ' disabled' : ''}>${e.busy ? 'Saving…' : 'Done'}</button>
      </div>
    </div>`;
  }

  function renderList() {
    const L = $('bcList'), list = shown();
    if (!list.length) { L.innerHTML = '<span class="hint pf-empty">No brand campaigns yet.</span>'; return; }
    L.innerHTML = list.map((c, i) => {
      const editing = P.edit && (P.edit.id === c.id || (P.edit.id === null && c.id === ''));
      return `<div class="bcr" data-id="${esc(c.id)}" data-i="${i}">
        <article class="bc bc-hq" aria-labelledby="bcn-${i}">
          ${cardInner(c, i)}
          ${editing ? form(c, i) : ''}
        </article>
      </div>`;
    }).join('');
  }

  /** Redraw one card's own content (not its fields), so typing keeps focus while the card follows. */
  function redrawCard(row) {
    const c = shown()[+row.dataset.i];
    if (!c) return;
    const t = document.createElement('div');
    t.innerHTML = cardInner(c, +row.dataset.i);
    row.querySelector('.bc-in').replaceWith(t.firstElementChild);
  }

  function render() {
    const n = P.campaigns.length;
    $('bcCount').innerHTML = `<b>${n}</b> Brand campaign${n === 1 ? '' : 's'}`;
    renderList();
  }

  // ── the three tabs ───────────────────────────────────────────────────

  /** Show a tab. Leaving Brand campaigns saves a card left open first; if it can't be, the tab stays. */
  async function showTab(tab, { focus = false } = {}) {
    const next = TABS.includes(tab) ? tab : 'campaigns';
    if (next !== 'campaigns' && P.edit && !(await done())) return false;
    P.tab = next;
    root.querySelectorAll('#bcTabs [role=tab]').forEach((b) => {
      const on = b.dataset.tab === P.tab;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus();
    });
    $('bcCampaigns').hidden = P.tab !== 'campaigns';
    $('hqResults').hidden = P.tab !== 'results';
    $('hqLog').hidden = P.tab !== 'log';
    // Fresh numbers each time Results or the Activity log is shown.
    if (P.tab === 'results') await results.refresh();
    if (P.tab === 'log') await activity.refresh();
    return true;
  }

  // ── messages ─────────────────────────────────────────────────────────

  function showErr(msg) { const e = $('bcErr'); e.textContent = msg || ''; e.hidden = !msg; }
  let liveTimer = 0;
  function announce(msg) {
    const e = $('bcLive');
    e.textContent = '';
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { e.textContent = msg; }, 30);
  }

  // ── editing ──────────────────────────────────────────────────────────

  const draftOf = (c) => ({ brand: c.brand || '', campaign: c.campaign || '', thumbnailLabel: c.thumbnailLabel || '', thumbnailHeadline: c.thumbnailHeadline || '', sku: c.sku || '', rrp: rrpText(c.rrp), category: c.category || 'Uncategorised' });
  function dropPreview() {
    if (!P.edit) return;
    if (P.edit.preview) URL.revokeObjectURL(P.edit.preview);
    if (P.edit.src) URL.revokeObjectURL(P.edit.src.url);
    P.edit.preview = null; P.edit.src = null;
  }

  function focusField(key) {
    const el = root.querySelector(`.bce [data-f="${key}"]`);
    if (el) el.focus();
  }

  /** Open a card's fields (saving the one already open first). */
  async function openEdit(id) {
    if (P.edit && !(await done())) return;
    const c = P.campaigns.find((x) => x.id === id);
    if (!c) return;
    P.edit = { id, draft: draftOf(c), file: null, preview: null, src: null, fx: 0.5, fy: 0.5, clear: false, err: '', busy: false };
    renderList();
    focusField('brand');
  }

  async function newCampaign() {
    if (P.tab !== 'campaigns') await showTab('campaigns');
    if (P.edit && !(await done())) return;
    P.edit = { id: null, draft: { brand: '', campaign: '', thumbnailLabel: '', thumbnailHeadline: '', sku: '', rrp: '', category: 'Uncategorised' }, file: null, preview: null, src: null, fx: 0.5, fy: 0.5, clear: false, err: '', busy: false };
    renderList();
    focusField('brand');
  }

  function setErr(msg) {
    if (!P.edit) return;
    P.edit.err = msg || '';
    const e = root.querySelector('.bce-err');
    if (e) { e.textContent = P.edit.err; e.hidden = !P.edit.err; }
  }

  /** The edited row's elements again after a redraw (by index, since a new card has no id yet). */
  const rowEl = (i, sel) => root.querySelector(`.bcr[data-i="${i}"] ${sel}`);

  // A picked photo: decoded, cropped to 330:400 at the centre and shown on the card straight away. Anything the
  // browser can decode is accepted (PNG, JPEG, WebP, GIF's first frame, HEIC/HEIF where the browser reads it).
  async function pickFile(input) {
    const file = input.files && input.files[0];
    const e = P.edit;
    if (!file || !e) return;
    const row = input.closest('.bcr'), i = row ? row.dataset.i : '0';
    const refuse = (msg) => { input.value = ''; setErr(msg); };
    if (!isImageFile(file)) { refuse('Choose a photo or image file.'); return; }
    if (file.size > MAX_SOURCE_BYTES) { refuse(`This photo is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Choose one of at most 20 MB.`); return; }
    const src = await decodeImage(file);
    if (P.edit !== e) { if (src) URL.revokeObjectURL(src.url); return; }
    if (!src) { refuse(UNSUPPORTED); return; }
    dropPreview();
    e.src = src; e.fx = 0.5; e.fy = 0.5; e.clear = false; e.err = '';
    try {
      await recrop(e);
    } catch {
      dropPreview(); e.file = null;
      refuse(UNSUPPORTED);
      renderList();
      return;
    }
    renderList();
    const again = rowEl(i, '.bce [data-f="file"]');
    if (again) again.focus();
  }

  /** Re-encode the open card's photo at its crop position and put it on the card (the upload Done sends). */
  async function recrop(e) {
    const blob = await cropThumbnail(e.src, e.fx, e.fy);
    if (P.edit !== e || !e.src) return;
    if (e.preview) URL.revokeObjectURL(e.preview);
    e.file = blob; e.preview = URL.createObjectURL(blob);
  }

  /** After the crop moved: redraw just the card's thumbnail (the crop frame keeps focus and the drag). */
  let recropRun = Promise.resolve();
  function cropMoved(row) {
    const e = P.edit;
    recropRun = recropRun.then(() => recrop(e)).then(() => { if (P.edit === e && row.isConnected) redrawCard(row); }).catch(() => {});
    P.cropping = recropRun; // settles once the card shows the latest crop (the tests wait on it)
    return recropRun;
  }

  function placeCrop(frame, fx, fy) {
    const e = P.edit;
    if (!e || !e.src) return;
    e.fx = Math.min(1, Math.max(0, fx)); e.fy = Math.min(1, Math.max(0, fy));
    const img = frame.querySelector('img');
    if (img) img.style.objectPosition = `${(e.fx * 100).toFixed(1)}% ${(e.fy * 100).toFixed(1)}%`;
  }

  /** How far the picture can move inside the crop frame, in frame pixels (0 on the axis that fits exactly). */
  function slack(frame) {
    const e = P.edit, w = frame.clientWidth, h = frame.clientHeight;
    const scale = Math.max(w / e.src.width, h / e.src.height);
    return { x: e.src.width * scale - w, y: e.src.height * scale - h };
  }

  // Drag the picture inside the crop frame (mouse, pen or finger), or move it with the arrow keys.
  let drag = null;
  root.addEventListener('pointerdown', (ev) => {
    const frame = ev.target.closest('.bce-crop');
    if (!frame || !P.edit || !P.edit.src) return;
    ev.preventDefault();
    frame.focus();
    frame.setPointerCapture(ev.pointerId);
    drag = { frame, id: ev.pointerId, x: ev.clientX, y: ev.clientY, fx: P.edit.fx, fy: P.edit.fy, room: slack(frame) };
    frame.classList.add('dragging');
  });
  root.addEventListener('pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    // Dragging right shows more of the left of the photo, like moving the photo under the frame.
    const fx = drag.room.x > 0 ? drag.fx - (ev.clientX - drag.x) / drag.room.x : drag.fx;
    const fy = drag.room.y > 0 ? drag.fy - (ev.clientY - drag.y) / drag.room.y : drag.fy;
    placeCrop(drag.frame, fx, fy);
  });
  const endDrag = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    const { frame } = drag;
    drag = null;
    frame.classList.remove('dragging');
    const row = frame.closest('.bcr');
    if (row) cropMoved(row);
  };
  root.addEventListener('pointerup', endDrag);
  root.addEventListener('pointercancel', endDrag);

  /** Save the open card. True when it is saved (or nothing was open); false when it stays open with a message. */
  async function done() {
    const e = P.edit;
    if (!e) return true;
    if (e.busy) return false;
    const d = { brand: e.draft.brand.trim(), campaign: e.draft.campaign.trim(), thumbnailLabel: e.draft.thumbnailLabel.trim(), thumbnailHeadline: e.draft.thumbnailHeadline.trim(), sku: cleanSku(e.draft.sku), rrp: parseRrp(e.draft.rrp), category: e.draft.category || 'Uncategorised' };
    if (!d.brand || !d.campaign) { setErr('Brand and Campaign are required.'); focusField(d.brand ? 'campaign' : 'brand'); return false; }
    if (skuProblem(d.sku)) { setErr(skuProblem(d.sku)); focusField('sku'); return false; }
    if (Number.isNaN(d.rrp)) { setErr('RRP must be a dollar amount, like 19.99, or left empty.'); focusField('rrp'); return false; }
    e.busy = true; setErr('');
    const btn = root.querySelector('.bce-done'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
      let rec;
      if (e.id === null) rec = await api.createBrandCampaign(d);
      else {
        const old = P.campaigns.find((x) => x.id === e.id);
        const was = { ...old, sku: old.sku || '', rrp: typeof old.rrp === 'number' ? old.rrp : null, category: old.category || 'Uncategorised' };
        const changed = Object.keys(d).some((k) => (k === 'rrp' ? was.rrp !== d.rrp : (was[k] || '') !== d[k]));
        rec = changed ? await api.updateBrandCampaign(e.id, d, old.version) : old;
      }
      // Saved from here on: a thumbnail that fails still leaves the fields saved, under the right id.
      if (e.id === null) { P.campaigns = [...P.campaigns, rec]; e.id = rec.id; }
      else P.campaigns = P.campaigns.map((x) => (x.id === rec.id ? rec : x));
      if (e.file) rec = await api.setBrandThumbnail(rec.id, e.file);
      else if (e.clear && rec.thumbnail) rec = await api.removeBrandThumbnail(rec.id);
      P.campaigns = P.campaigns.map((x) => (x.id === rec.id ? rec : x));
      dropPreview();
      P.edit = null;
      render();
      announce(`${rec.brand} saved.`);
      const row = root.querySelector(`.bcr[data-id="${CSS.escape(rec.id)}"] .bc-edit`);
      if (row) row.focus();
      return true;
    } catch (err) {
      e.busy = false;
      renderList();
      setErr(`Not saved. ${err.message || ''}`.trim());
      return false;
    }
  }

  // Remove from pharmacies: asks first. A new card that was never saved is just discarded.
  async function removeOpen() {
    const e = P.edit;
    if (!e) return;
    if (e.id === null) { dropPreview(); P.edit = null; render(); announce('New brand campaign discarded.'); $('bcNew').focus(); return; }
    const c = P.campaigns.find((x) => x.id === e.id);
    const dlg = $('bcDelDlg');
    $('bcDelTitle').textContent = `Remove ${c.brand} from pharmacies?`;
    $('bcDelErr').hidden = true;
    dlg.returnValue = '';
    dlg.showModal();
    $('bcDelCancel').focus();
  }

  $('bcDelCancel').onclick = () => $('bcDelDlg').close('cancel');
  $('bcDelOk').onclick = async () => {
    const e = P.edit, dlg = $('bcDelDlg');
    if (!e || e.id === null) { dlg.close(); return; }
    const c = P.campaigns.find((x) => x.id === e.id);
    $('bcDelOk').disabled = true;
    try {
      await api.deleteBrandCampaign(c.id, c.version);
      dropPreview();
      P.edit = null;
      P.campaigns = P.campaigns.filter((x) => x.id !== c.id);
      dlg.close('removed');
      render();
      announce(`${c.brand} removed from pharmacies.`);
      $('bcNew').focus();
    } catch (err) {
      $('bcDelErr').textContent = `Not removed. ${err.message || ''}`.trim();
      $('bcDelErr').hidden = false;
    } finally {
      $('bcDelOk').disabled = false;
    }
  };

  // ── events ───────────────────────────────────────────────────────────

  root.addEventListener('input', (ev) => {
    const f = ev.target.dataset && ev.target.dataset.f;
    if (!P.edit || !f || f === 'file') return;
    P.edit.draft[f] = ev.target.value;
    const row = ev.target.closest('.bcr');
    if (row) redrawCard(row);
  });
  root.addEventListener('change', (ev) => {
    if (ev.target.dataset && ev.target.dataset.f === 'file') pickFile(ev.target);
  });
  root.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.matches('.bce input:not([type=file])')) { ev.preventDefault(); done(); }
    const frame = ev.target.closest && ev.target.closest('.bce-crop');
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (frame && arrows[ev.key] && P.edit && P.edit.src) {
      ev.preventDefault();
      const room = slack(frame), step = ev.shiftKey ? 0.25 : 0.05;
      const [dx, dy] = arrows[ev.key];
      placeCrop(frame, room.x > 0 ? P.edit.fx + dx * step : P.edit.fx, room.y > 0 ? P.edit.fy + dy * step : P.edit.fy);
      const row = frame.closest('.bcr');
      if (row) cropMoved(row);
    }
  });
  root.addEventListener('click', (ev) => {
    const tab = ev.target.closest('#bcTabs [role=tab]');
    if (tab) { showTab(tab.dataset.tab); return; }
    if (ev.target.closest('#bcNew')) { newCampaign(); return; }
    const row = ev.target.closest('.bcr');
    if (!row) return;
    if (ev.target.closest('.bc-edit')) {
      const open = P.edit && (P.edit.id === row.dataset.id || (P.edit.id === null && row.dataset.id === ''));
      if (open) done(); else openEdit(row.dataset.id);
      return;
    }
    if (ev.target.closest('.bce-done')) { done(); return; }
    if (ev.target.closest('.bce-rm')) { removeOpen(); return; }
    if (ev.target.closest('.bce-clear') && P.edit) {
      dropPreview();
      P.edit.file = null; P.edit.clear = true;
      renderList();
      focusField('file');
    }
  });
  $('bcTabs').addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft' && ev.key !== 'Home' && ev.key !== 'End') return;
    ev.preventDefault();
    const i = TABS.indexOf(P.tab);
    const j = ev.key === 'Home' ? 0 : ev.key === 'End' ? TABS.length - 1 : (i + (ev.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length;
    showTab(TABS[j], { focus: true });
  });

  return {
    get ready() { return P.ready; },
    get state() { return P; },
    get results() { return results.state; },
    get activity() { return activity.state; },
    get editing() { return !!P.edit; },
    refresh,
    done,
    showTab,
    show() { root.hidden = false; },
    hide() { root.hidden = true; },
  };
}
