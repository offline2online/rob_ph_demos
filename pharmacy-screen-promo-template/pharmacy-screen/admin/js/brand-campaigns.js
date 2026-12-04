// Brand Campaigns: head office's page for the brand campaigns pharmacies see on Promo Performance (REQUIREMENTS.md
// item 35, docs/USER-GUIDE.md → "Brand Campaigns"). Administrators only: it is opened from the editor's toolbar,
// which a store user never sees, and the config API refuses brand campaign writes from anyone but an administrator.
//
//   GET    /api/admin/brand-campaigns                      the campaigns, in their sort order
//   POST   /api/admin/brand-campaigns                      New Brand Campaign (on Done)
//   PATCH  /api/admin/brand-campaigns/{id}                 brand, campaign, thumbnail label and headline (on Done)
//   PUT    /api/admin/brand-campaigns/{id}/thumbnail       the 330 × 400 thumbnail image (on Done)
//   DELETE /api/admin/brand-campaigns/{id}/thumbnail       Use text thumbnail (on Done)
//   DELETE /api/admin/brand-campaigns/{id}                 Remove from pharmacies
//   GET    /api/admin/promo-totals?storeCode=all|<code>&byStore=1   the tiles, each brand's numbers and the table
//
// Each card is drawn by the same code as the store's card on Promo Performance (performance.js → brandCardInner),
// without the Log buttons, so what head office sees here is what pharmacies see. The three dots open the card's
// fields under it; the card follows every keystroke, and Done saves. Status, schedules, pharmacies and screens are
// not shown: Personalisation Hub manages those. No enquiry-to-sale rate is shown anywhere.

import { esc } from '../../js/tokens.js';
import { brandCardInner } from './performance.js';

const PERIODS = ['today', 'week', 'toDate'];
const THUMB = { width: 330, height: 400 };
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const zero = () => ({ enquiry: 0, sale: 0 });
const zeros = () => ({ today: zero(), week: zero(), toDate: zero() });
const counts = (r) => ({ today: { ...zero(), ...(r && r.today) }, week: { ...zero(), ...(r && r.week) }, toDate: { ...zero(), ...(r && r.toDate) } });
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** Width and height of an image file, or null when the browser cannot read it. */
async function imageSize(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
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
    totals: { rows: [], summary: { brand: zeros(), own: zeros() }, byStore: [] },
    edit: null, // {id: string|null (null = new), draft, file, preview, clear, err, busy}
    ready: false,
  };

  // ── loading ──────────────────────────────────────────────────────────

  async function loadTotals() {
    const t = await api.promoTotals(P.store, { byStore: true });
    const s = (t && t.summary) || {};
    P.totals = {
      rows: (t && t.rows) || [],
      summary: { brand: counts(s.brand), own: counts(s.own) },
      byStore: (t && t.byStore) || [],
    };
  }

  async function refresh() {
    try {
      const [campaigns] = await Promise.all([api.listBrandCampaigns(), loadTotals()]);
      P.campaigns = Array.isArray(campaigns) ? campaigns : [];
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
    const f = (key, label, max) => `<label class="f"><span>${label}</span><input data-f="${key}" maxlength="${max}" value="${esc(d[key] || '')}"${key === 'brand' || key === 'campaign' ? ' required' : ''}></label>`;
    return `<div class="bce" id="bce-${i}" role="group" aria-label="Edit ${esc(d.brand || 'new brand campaign')}">
      <div class="bce-img">
        <span class="ms" aria-hidden="true">add_photo_alternate</span>
        <label class="f"><span>Thumbnail image ${info(`bceImgTip-${i}`, 'About the thumbnail image', `${THUMB.width} × ${THUMB.height} px, PNG, JPEG or WebP. It replaces the text thumbnail on the card pharmacies see.`)}</span><input type="file" data-f="file" accept="${IMAGE_TYPES.join(',')}"></label>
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
      t('bcTileOwnEnq', 'Pharmacy enquiries logged', 'enquiry', "Enquiries from the pharmacies' own promotions."),
      t('bcTileOwnSale', 'Pharmacy-driven sales', 'sale', "Sales from the pharmacies' own promotions."),
    ].join('');
  }

  function renderStores() {
    const sel = $('bcStore');
    const list = (pharmacies() || []).filter((p) => p.storeCode).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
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

  /** The pharmacy promotions table: each pharmacy's own promotions with any enquiry or sale to date, by sales. */
  function ownRows() {
    const p = P.period;
    const nameOf = new Map((pharmacies() || []).map((x) => [x.storeCode, x.name || x.storeCode]));
    const promos = new Map((promotions() || []).map((x) => [x.id, x]));
    const tpls = new Map((templates() || []).map((x) => [x.id, x]));
    const out = [];
    for (const s of P.totals.byStore) {
      for (const r of s.rows || []) {
        if (r.promoKind !== 'own') continue;
        const promo = promos.get(r.promoId), tpl = promo && tpls.get(promo.templateId);
        out.push({ name: (promo && promo.name) || r.name || 'Removed promotion', type: (tpl && tpl.name) || '–', pharmacy: nameOf.get(s.storeCode) || s.storeCode, ...counts(r)[p] });
      }
    }
    return out.sort((a, b) => b.sale - a.sale || b.enquiry - a.enquiry || a.name.localeCompare(b.name) || a.pharmacy.localeCompare(b.pharmacy));
  }

  function paint() {
    const p = P.period;
    root.querySelectorAll('#bcPeriod [role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.p === p)));
    const set = (id, v) => { const e = $(id); if (e) e.querySelector('[data-v]').textContent = String(v); };
    const sum = P.totals.summary;
    set('bcTileBrandEnq', sum.brand[p].enquiry);
    set('bcTileBrandSale', sum.brand[p].sale);
    set('bcTileOwnEnq', sum.own[p].enquiry);
    set('bcTileOwnSale', sum.own[p].sale);
    const byId = new Map(P.totals.rows.filter((r) => r.promoKind === 'brand').map((r) => [r.promoId, counts(r)]));
    root.querySelectorAll('.bcr').forEach((row) => {
      const c = byId.get(row.dataset.id) || zeros();
      for (const k of ['enquiry', 'sale']) row.querySelector(`.bcr-stats [data-n="${k}"]`).textContent = String(c[p][k]);
    });
    $('bcOwnSum').textContent = `${plural(sum.own[p].enquiry, 'enquiry', 'enquiries')} · ${plural(sum.own[p].sale, 'sale', 'sales')}`;
    const rows = ownRows();
    $('bcOwnBody').innerHTML = rows.length
      ? rows.map((r) => `<tr><td class="nm">${esc(r.name)}</td><td>${esc(r.type)}</td><td>${esc(r.pharmacy)}</td><td class="n">${r.enquiry}</td><td class="n b">${r.sale}</td></tr>`).join('')
      : '<tr><td colspan="5" class="hint pf-empty">No enquiries or sales logged for pharmacy promotions yet.</td></tr>';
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
  function dropPreview() { if (P.edit && P.edit.preview) URL.revokeObjectURL(P.edit.preview); }

  function focusField(key) {
    const el = root.querySelector(`.bce [data-f="${key}"]`);
    if (el) el.focus();
  }

  /** Open a card's fields (saving the one already open first). */
  async function openEdit(id) {
    if (P.edit && !(await done())) return;
    const c = P.campaigns.find((x) => x.id === id);
    if (!c) return;
    P.edit = { id, draft: draftOf(c), file: null, preview: null, clear: false, err: '', busy: false };
    renderList(); paint();
    focusField('brand');
  }

  async function newCampaign() {
    if (P.edit && !(await done())) return;
    P.edit = { id: null, draft: { brand: '', campaign: '', thumbnailLabel: '', thumbnailHeadline: '' }, file: null, preview: null, clear: false, err: '', busy: false };
    renderList(); paint();
    focusField('brand');
  }

  function setErr(msg) {
    if (!P.edit) return;
    P.edit.err = msg || '';
    const e = root.querySelector('.bce-err');
    if (e) { e.textContent = P.edit.err; e.hidden = !P.edit.err; }
  }

  async function pickFile(input) {
    const file = input.files && input.files[0];
    if (!file || !P.edit) return;
    if (!IMAGE_TYPES.includes(file.type)) { input.value = ''; setErr('The thumbnail must be a PNG, JPEG or WebP image.'); return; }
    const size = await imageSize(file);
    if (!size || size.width !== THUMB.width || size.height !== THUMB.height) {
      input.value = '';
      setErr(`The thumbnail must be ${THUMB.width} × ${THUMB.height} px${size ? ` (this one is ${size.width} × ${size.height})` : ''}.`);
      return;
    }
    dropPreview();
    P.edit.file = file; P.edit.preview = URL.createObjectURL(file); P.edit.clear = false; P.edit.err = '';
    const row = input.closest('.bcr');
    renderList(); paint();
    const again = row && root.querySelector(`.bcr[data-i="${row.dataset.i}"] .bce [data-f="file"]`);
    if (again) again.focus();
  }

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
      const isNew = !P.totals.rows.some((r) => r.promoKind === 'brand' && r.promoId === rec.id);
      dropPreview();
      P.edit = null;
      if (isNew) P.totals.rows = [...P.totals.rows, { promoKind: 'brand', promoId: rec.id, ...zeros() }];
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
  });
  root.addEventListener('click', (ev) => {
    const tab = ev.target.closest('#bcPeriod [role=tab]');
    if (tab) { P.period = PERIODS.includes(tab.dataset.p) ? tab.dataset.p : 'today'; paint(); return; }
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
      P.edit.file = null; P.edit.preview = null; P.edit.clear = true;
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
