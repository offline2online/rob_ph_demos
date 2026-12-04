// Brand Campaigns: head office's page for the brand campaigns pharmacies see on Promo Performance (REQUIREMENTS.md
// item 35, docs/USER-GUIDE.md → "Brand Campaigns"). Administrators only: it is opened from the editor's toolbar,
// which a store user never sees, and the config API refuses brand campaign writes from anyone but an administrator.
//
//   GET    /api/admin/brand-campaigns                      the campaigns, in their sort order
//   POST   /api/admin/brand-campaigns                      New Brand Campaign (on Done)
//   PATCH  /api/admin/brand-campaigns/{id}                 brand, campaign, thumbnail label and headline (on Done)
//   PUT    /api/admin/brand-campaigns/{id}/thumbnail       the 330 × 400 thumbnail image (on Done): any photo the browser
//                                                          can decode, cropped and resized here (cropThumbnail)
//   DELETE /api/admin/brand-campaigns/{id}/thumbnail       Use text thumbnail (on Done)
//   DELETE /api/admin/brand-campaigns/{id}                 Remove from pharmacies
//   GET    /api/admin/promo-totals?storeCode=all|<code>&byStore=1   the tiles, each brand's numbers and the tables
//   GET    /api/admin/pharmacies                           each pharmacy's Active / Inactive promotions (Featured in)
//
// Each card is drawn by the same code as the store's card on Promo Performance (performance.js → brandCardInner),
// without the Log buttons, so what head office sees here is what pharmacies see. The three dots open the card's
// fields under it; the card follows every keystroke, and Done saves. Status, schedules, pharmacies and screens are
// not shown: Personalisation Hub manages those. No enquiry-to-sale rate is shown anywhere.
//
// Pharmacy services & brands (REQUIREMENTS.md item 38): each pharmacy's services and brands with any enquiry or sale,
// brands first, then services, each by sales.
// Featured in is the promotions that featured it at its last tap there which the pharmacy still has Active; one no
// longer featured by an active promotion shows where it was, muted. Totals across pharmacies groups them by item. The
// earlier promotion-level counts show below it, as "Logged against promotion (before services)", while any exist.

import { esc } from '../../js/tokens.js';
import { brandCardInner } from './performance.js';
import { promotionState, hasActiveSwitch } from './model.js';

const PERIODS = ['today', 'week', 'toDate'];
const THUMB = { width: 330, height: 400 };
// Any photo the browser can decode is accepted: it is centre-cropped (cover) to 330:400, resized to exactly 330 × 400
// and re-encoded as JPEG on a canvas, so the upload is always a small 330 × 400 JPEG (the API still checks that).
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const JPEG_QUALITY = 0.88;
const UNSUPPORTED = "This image format isn't supported in this browser. Save it as JPEG or PNG and try again.";
const isImageFile = (f) => /^image\//i.test(f.type || '') || /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.test(f.name || '');
const zero = () => ({ enquiry: 0, sale: 0 });
const zeros = () => ({ today: zero(), week: zero(), toDate: zero() });
const counts = (r) => ({ today: { ...zero(), ...(r && r.today) }, week: { ...zero(), ...(r && r.week) }, toDate: { ...zero(), ...(r && r.toDate) } });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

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
 * @param {() => object[]} o.promotions       the promotions (shared by all pharmacies)
 * @param {() => object[]} o.templates        the templates, for each promotion's Type
 */
export function createBrandCampaigns({ api, pharmacies, promotions, templates }) {
  const $ = (id) => document.getElementById(id);
  const root = $('bcView');
  const P = {
    period: 'today',
    store: 'all',
    campaigns: [],
    totals: { rows: [], summary: { brandCampaign: zeros(), pharmacy: zeros(), legacyPromotion: zeros() }, byStore: [] },
    group: false, // Pharmacy services & brands: Totals across pharmacies (one row per item) instead of per pharmacy
    pharmacies: null, // fresh from the server on each refresh (their promotionStates), else the editor's list
    edit: null, // {id: string|null (null = new), draft, file, preview, src, fx, fy, clear, err, busy}
    ready: false,
    cropping: Promise.resolve(),
  };

  // ── loading ──────────────────────────────────────────────────────────

  async function loadTotals() {
    const t = await api.promoTotals(P.store, { byStore: true });
    const s = (t && t.summary) || {};
    P.totals = {
      rows: (t && t.rows) || [],
      summary: { brandCampaign: counts(s.brandCampaign), pharmacy: counts(s.pharmacy), legacyPromotion: counts(s.legacyPromotion) },
      byStore: (t && t.byStore) || [],
    };
  }

  async function refresh() {
    try {
      const [campaigns, phs] = await Promise.all([api.listBrandCampaigns(), api.listPharmacies(), loadTotals()]);
      P.campaigns = Array.isArray(campaigns) ? campaigns : [];
      if (Array.isArray(phs)) P.pharmacies = phs;
      showErr('');
    } catch (e) {
      showErr(`Brand Campaigns could not load. ${e.message || ''}`.trim());
    }
    render();
    P.ready = true;
  }

  async function setStore(code) {
    P.store = code || 'all';
    try {
      await loadTotals();
      showErr('');
    } catch (e) {
      showErr(`The numbers could not load. ${e.message || ''}`.trim());
    }
    paint();
  }

  // ── rendering ────────────────────────────────────────────────────────

  function info(id, label, text) {
    return `<span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="${esc(label)}" aria-describedby="${id}">info</span><span class="infotip" id="${id}" role="tooltip">${esc(text)}</span></span>`;
  }

  const pharmacyList = () => P.pharmacies || pharmacies() || [];
  const shown = () => (P.edit && P.edit.id === null ? [{ id: '', ...P.edit.draft }, ...P.campaigns] : P.campaigns);

  /** The campaign as the card should draw it now: saved fields, or the draft being edited. */
  function view(c) {
    const e = P.edit && (P.edit.id === c.id || (P.edit.id === null && c.id === '')) ? P.edit : null;
    if (!e) return c;
    const thumbnail = e.preview ? { url: e.preview } : e.clear ? null : c.thumbnail || null;
    return { ...c, ...e.draft, brand: e.draft.brand || 'New brand', campaign: e.draft.campaign || '', thumbnail };
  }

  function cardInner(c, i) {
    const v = view(c), editing = !!(P.edit && v !== c) || (P.edit && P.edit.id === null && c.id === '');
    const name = v.brand || 'New brand';
    return brandCardInner(v, `bcn-${i}`, {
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
        <div class="bcr-stats" aria-label="Enquiries and sales"><div><b data-n="enquiry">0</b><span>Enquiries</span></div><div><b data-n="sale">0</b><span>Sales</span></div></div>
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

  function renderTiles() {
    const t = (id, label, kind, tip) => `<div class="pf-tile" id="${id}"><div class="lbl">${esc(label)}${tip ? ` ${info(`${id}Tip`, `About ${label.toLowerCase()}`, tip)}` : ''}</div><div class="v${kind === 'sale' ? ' sale' : ''}" data-v>0</div></div>`;
    $('bcTiles').innerHTML = [
      t('bcTileBrandEnq', 'Brand enquiries logged', 'enquiry'),
      t('bcTileBrandSale', 'Brand-driven sales', 'sale'),
      t('bcTileOwnEnq', 'Pharmacy enquiries logged', 'enquiry', `Enquiries for the services and brands the pharmacies' own promotions feature. ${runningText()}`),
      t('bcTileOwnSale', 'Pharmacy-driven sales', 'sale', `Sales of the services and brands the pharmacies' own promotions feature. ${runningText()}`),
    ].join('');
  }

  /** "3 of 5 pharmacies have at least one active promotion." (the pharmacy tiles' tooltips). Only Sales Promos,
   *  Morning, Afternoon and their clones count: Closed and Seasonal have no Active / Inactive state. */
  function runningText() {
    const phs = pharmacyList(), promos = (promotions() || []).filter((p) => hasActiveSwitch(p, templates() || []));
    const n = phs.filter((ph) => promos.some((p) => promotionState(ph, p).active)).length;
    return `${n} of ${phs.length} ${phs.length === 1 ? 'pharmacy has' : 'pharmacies have'} at least one active promotion.`;
  }

  function renderStores() {
    const sel = $('bcStore');
    const list = pharmacyList().filter((p) => p.storeCode).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    sel.innerHTML = `<option value="all">All pharmacies</option>${list.map((p) => `<option value="${esc(p.storeCode)}">${esc(p.name || p.storeCode)}</option>`).join('')}`;
    sel.value = list.some((p) => p.storeCode === P.store) ? P.store : 'all';
    P.store = sel.value;
  }

  function render() {
    const n = P.campaigns.length;
    $('bcCount').innerHTML = `<b>${n}</b> Brand campaign${n === 1 ? '' : 's'}`;
    renderTiles();
    renderStores();
    renderList();
    paint();
  }

  /** Each pharmacy's services and brands with any enquiry or sale to date, brands first, then by sales: Item, Type, Pharmacy, Featured in
   *  (the promotions featuring it at its last tap that the pharmacy still has Active, by their current names; else,
   *  muted, where it was). Totals across pharmacies: one row per item, its pharmacies counted and promotions joined. */
  function itemRows() {
    const p = P.period;
    const phOf = new Map(pharmacyList().map((x) => [x.storeCode, x]));
    const promos = new Map((promotions() || []).map((x) => [x.id, x]));
    const out = [];
    for (const s of P.totals.byStore) {
      const ph = phOf.get(s.storeCode);
      for (const r of s.rows || []) {
        if (r.promoKind !== 'service' && r.promoKind !== 'brand') continue;
        const was = (r.featuredIn || []).map((f) => ({ ...f, promo: promos.get(f.id) }));
        const now = was.filter((f) => f.promo && ph && promotionState(ph, f.promo).active).map((f) => f.promo.name);
        out.push({ key: `${r.promoKind}:${r.itemId}`, name: r.name || r.itemId, type: r.promoKind === 'brand' ? 'Brand' : 'Service', pharmacy: (ph && ph.name) || s.storeCode, featured: now, was: now.length ? [] : was.map((f) => (f.promo && f.promo.name) || f.name), ...counts(r)[p] });
      }
    }
    let rows = out;
    if (P.group) {
      const by = new Map();
      for (const r of out) {
        const g = by.get(r.key) || { key: r.key, name: r.name, type: r.type, stores: 0, featured: new Set(), was: new Set(), enquiry: 0, sale: 0 };
        g.stores += 1; g.enquiry += r.enquiry; g.sale += r.sale;
        r.featured.forEach((n) => g.featured.add(n)); r.was.forEach((n) => g.was.add(n));
        by.set(r.key, g);
      }
      rows = [...by.values()].map((g) => ({ ...g, pharmacy: plural(g.stores, 'pharmacy', 'pharmacies'), featured: [...g.featured], was: g.featured.size ? [] : [...g.was] }));
    }
    const typeRank = (r) => (r.type === 'Brand' ? 0 : 1);
    return rows.sort((a, b) => typeRank(a) - typeRank(b) || b.sale - a.sale || b.enquiry - a.enquiry || a.name.localeCompare(b.name) || a.pharmacy.localeCompare(b.pharmacy));
  }

  /** Enquiries and sales logged against a whole promotion before item 38, per pharmacy, by sales (history only). */
  function legacyRows() {
    const p = P.period;
    const phOf = new Map(pharmacyList().map((x) => [x.storeCode, x]));
    const promos = new Map((promotions() || []).map((x) => [x.id, x]));
    const tpls = new Map((templates() || []).map((x) => [x.id, x]));
    const out = [];
    for (const s of P.totals.byStore) {
      const ph = phOf.get(s.storeCode);
      for (const r of s.rows || []) {
        if (r.promoKind !== 'legacyPromotion') continue;
        const promo = promos.get(r.itemId), tpl = promo && tpls.get(promo.templateId);
        out.push({ name: (promo && promo.name) || r.name || 'Removed promotion', type: (tpl && tpl.name) || '–', pharmacy: (ph && ph.name) || s.storeCode, ...counts(r)[p] });
      }
    }
    return out.sort((a, b) => b.sale - a.sale || b.enquiry - a.enquiry || a.name.localeCompare(b.name) || a.pharmacy.localeCompare(b.pharmacy));
  }

  function paint() {
    const p = P.period;
    root.querySelectorAll('#bcPeriod [role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.p === p)));
    const set = (id, v) => { const e = $(id); if (e) e.querySelector('[data-v]').textContent = String(v); };
    const sum = P.totals.summary;
    set('bcTileBrandEnq', sum.brandCampaign[p].enquiry);
    set('bcTileBrandSale', sum.brandCampaign[p].sale);
    set('bcTileOwnEnq', sum.pharmacy[p].enquiry);
    set('bcTileOwnSale', sum.pharmacy[p].sale);
    const byId = new Map(P.totals.rows.filter((r) => r.promoKind === 'brandCampaign').map((r) => [r.itemId, counts(r)]));
    root.querySelectorAll('.bcr').forEach((row) => {
      const c = byId.get(row.dataset.id) || zeros();
      for (const k of ['enquiry', 'sale']) row.querySelector(`.bcr-stats [data-n="${k}"]`).textContent = String(c[p][k]);
    });
    $('bcOwnSum').textContent = `${plural(sum.pharmacy[p].enquiry, 'enquiry', 'enquiries')} · ${plural(sum.pharmacy[p].sale, 'sale', 'sales')}`;
    $('bcGroup').setAttribute('aria-checked', String(P.group));
    const rows = itemRows();
    const featured = (r) => (r.featured.length ? esc(r.featured.join(', ')) : r.was.length ? `<span class="was">Not featured now<small>was: ${esc(r.was.join(', '))}</small></span>` : '<span class="was">Not featured now</span>');
    $('bcOwnBody').innerHTML = rows.length
      ? rows.map((r) => `<tr><td class="nm">${esc(r.name)}</td><td>${esc(r.type)}</td><td>${esc(r.pharmacy)}</td><td>${featured(r)}</td><td class="n">${r.enquiry}</td><td class="n b">${r.sale}</td></tr>`).join('')
      : '<tr><td colspan="6" class="hint pf-empty">No enquiries or sales logged for pharmacy services or brands yet.</td></tr>';
    const legacy = legacyRows();
    $('bcLegacy').hidden = !legacy.length;
    $('bcLegacySum').textContent = `${plural(sum.legacyPromotion[p].enquiry, 'enquiry', 'enquiries')} · ${plural(sum.legacyPromotion[p].sale, 'sale', 'sales')}`;
    $('bcLegacyBody').innerHTML = legacy.map((r) => `<tr><td class="nm">${esc(r.name)}</td><td>${esc(r.type)}</td><td>${esc(r.pharmacy)}</td><td class="n">${r.enquiry}</td><td class="n b">${r.sale}</td></tr>`).join('');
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

  const draftOf = (c) => ({ brand: c.brand || '', campaign: c.campaign || '', thumbnailLabel: c.thumbnailLabel || '', thumbnailHeadline: c.thumbnailHeadline || '' });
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
    renderList(); paint();
    focusField('brand');
  }

  async function newCampaign() {
    if (P.edit && !(await done())) return;
    P.edit = { id: null, draft: { brand: '', campaign: '', thumbnailLabel: '', thumbnailHeadline: '' }, file: null, preview: null, src: null, fx: 0.5, fy: 0.5, clear: false, err: '', busy: false };
    renderList(); paint();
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
      renderList(); paint();
      return;
    }
    renderList(); paint();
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
    const d = { brand: e.draft.brand.trim(), campaign: e.draft.campaign.trim(), thumbnailLabel: e.draft.thumbnailLabel.trim(), thumbnailHeadline: e.draft.thumbnailHeadline.trim() };
    if (!d.brand || !d.campaign) { setErr('Brand and Campaign are required.'); focusField(d.brand ? 'campaign' : 'brand'); return false; }
    e.busy = true; setErr('');
    const btn = root.querySelector('.bce-done'); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
      let rec;
      if (e.id === null) rec = await api.createBrandCampaign(d);
      else {
        const old = P.campaigns.find((x) => x.id === e.id);
        const changed = Object.keys(d).some((k) => (old[k] || '') !== d[k]);
        rec = changed ? await api.updateBrandCampaign(e.id, d, old.version) : old;
      }
      // Saved from here on: a thumbnail that fails still leaves the fields saved, under the right id.
      if (e.id === null) { P.campaigns = [...P.campaigns, rec]; e.id = rec.id; }
      else P.campaigns = P.campaigns.map((x) => (x.id === rec.id ? rec : x));
      if (e.file) rec = await api.setBrandThumbnail(rec.id, e.file);
      else if (e.clear && rec.thumbnail) rec = await api.removeBrandThumbnail(rec.id);
      P.campaigns = P.campaigns.map((x) => (x.id === rec.id ? rec : x));
      const isNew = !P.totals.rows.some((r) => r.promoKind === 'brandCampaign' && r.itemId === rec.id);
      dropPreview();
      P.edit = null;
      if (isNew) P.totals.rows = [...P.totals.rows, { promoKind: 'brandCampaign', itemId: rec.id, ...zeros() }];
      render();
      announce(`${rec.brand} saved.`);
      const row = root.querySelector(`.bcr[data-id="${CSS.escape(rec.id)}"] .bc-edit`);
      if (row) row.focus();
      return true;
    } catch (err) {
      e.busy = false;
      renderList(); paint();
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
    if (ev.target.id === 'bcStore') { setStore(ev.target.value); return; }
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
    const tab = ev.target.closest('#bcPeriod [role=tab]');
    if (tab) { P.period = PERIODS.includes(tab.dataset.p) ? tab.dataset.p : 'today'; paint(); return; }
    if (ev.target.closest('#bcNew')) { newCampaign(); return; }
    if (ev.target.closest('#bcGroup')) { P.group = !P.group; paint(); return; }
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
      renderList(); paint();
      focusField('file');
    }
  });
  $('bcPeriod').addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
    const i = PERIODS.indexOf(P.period), j = (i + (ev.key === 'ArrowRight' ? 1 : PERIODS.length - 1)) % PERIODS.length;
    P.period = PERIODS[j]; paint();
    const b = root.querySelector(`#bcPeriod [data-p="${PERIODS[j]}"]`); if (b) b.focus();
  });

  return {
    get ready() { return P.ready; },
    get state() { return P; },
    get editing() { return !!P.edit; },
    refresh,
    done,
    show() { root.hidden = false; },
    hide() { root.hidden = true; },
  };
}
