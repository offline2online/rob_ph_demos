// A location's schedules for one of its templates, in the pattern of Personalisation Hub's campaign Scheduling tab: how
// many there are, a table (Name, Mode, Start, End, Repeat), Add New Schedule, and Edit and Delete under three dots
// (docs/SCHEDULE-CONTRACT.md, docs/USER-GUIDE.md → "Schedules").
//
//   createSchedules({ root, api, info, prefix, help, onChange }) -> { refresh, draw, state }
//
// prefix: what the ids inside start with ("sc" unless there are two on the page). onChange(schedules): they were changed.
// info() says what is on screen: null for nothing to schedule, else {pharmacyId, templateId, name, admin, activated,
// store, sampleHours, offText}. `store` is what the preview is drawn with ({tz, sessions, special}), so the state shown here is
// worked out by the screen's own evaluator (../../js/schedule.js). The section draws the same whoever manages the
// schedules; when Personalisation Hub does, it is read-only. The server decides what a person may change, and its
// messages are the ones shown.

import { esc } from '../../js/tokens.js';
import { evaluateSchedules, SCHEDULE_MODES, SCHEDULE_REPEATS, modeText, repeatText, fmtDay, fmtClock, fmtInstant } from '../../js/schedule.js';
import { storeDate, ymdOf, tzOf } from '../../js/hours.js';

const MANAGERS = { app: 'This app', 'ph-core': 'Personalisation Hub' };
const HELP = 'Schedules restrict when this plays; they do not switch it on. It plays when any one of them matches, on the store\'s own clock. Outside them the screen shows the Fallback.';
const OFF_TEXT = 'Switched to Inactive. A schedule does not switch it on.';
const STATES = { live: ['Live', 'on'], scheduled: ['Scheduled', 'wait'], ended: ['Ended', ''], off: ['Off', ''] };

/** "until Tue 5 Jan 2027, 2pm" / "from Wed 6 Jan 2027, 12pm": when the state next changes. */
export function changeText(r, tz) {
  if (r.reason === 'no-opening-hours') return 'the store has no opening hours to follow';
  if (!r.nextChange) return '';
  return `${r.state === 'live' ? 'until' : 'from'} ${fmtInstant(r.nextChange, tz)}`;
}
export const countText = (n) => (n ? `<b>${n}</b> Schedule${n === 1 ? '' : 's'} Assigned` : 'No Schedules Assigned. When activated, this runs continuously.');
const pointText = (p) => `${fmtDay(p.date)}, ${fmtClock(p.time)}`;

export function createSchedules({ root, api, info, prefix = 'sc', help = HELP, onChange = () => {} }) {
  const P = { key: '', data: null, error: '', loading: false };
  let seq = 0, editing = null, opener = null;
  const idIn = (sel) => sel.replace(/#sc(?=[A-Z])/, `#${prefix}`);
  const $ = (sel) => root.querySelector(idIn(sel));
  root.innerHTML = `<div class="sc-head"><h2 class="sect" id="scH">Schedules <span class="infowrap"><span class="ms" tabindex="0" role="img" aria-label="About schedules" aria-describedby="scTip">info</span><span class="infotip" id="scTip" role="tooltip">${esc(help)}</span></span></h2>
      <button type="button" id="scAdd"><span class="ms">add</span>Add New Schedule</button></div>
    <div class="sc-line"><span id="scCount" role="status"></span><span class="sc-state" id="scState" hidden></span><span class="lockmsg" id="scManaged" hidden><span class="ms">lock</span>Managed by Personalisation Hub</span>
      <label class="sc-by" id="scByWrap" hidden><span>Managed by</span><select id="scBy"></select></label></div>
    <div class="pf-table sc-table" id="scTable" hidden><table aria-labelledby="scH"><thead><tr><th scope="col">Name</th><th scope="col">Mode</th><th scope="col">Start</th><th scope="col">End</th><th scope="col">Repeat</th><th scope="col"><span class="pf-sr">Actions</span></th></tr></thead><tbody id="scBody"></tbody></table></div>
    <span class="hint err" id="scErr" role="alert" hidden></span>
    <dialog id="scDlg" class="sc-dlg" aria-labelledby="scDlgT"><form id="scForm" novalidate>
      <div class="dlg-h"><h2 id="scDlgT"></h2></div>
      <div class="dlg-b">
        <label class="f"><span><i class="req">*</i> Name</span><input id="scName" data-f="name" maxlength="80" placeholder="e.g. Weekday lunch 12-2" autocomplete="off"></label>
        <label class="f"><span><i class="req">*</i> Mode</span><select id="scMode" data-f="mode">${SCHEDULE_MODES.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label>
        <div class="grid2" id="scRange"><label class="f"><span><i class="req">*</i> From</span><input type="time" id="scFrom" data-f="timeRange.from"></label><label class="f"><span><i class="req">*</i> To</span><input type="time" id="scTo" data-f="timeRange.to"></label></div>
        <div class="grid2"><label class="f"><span><i class="req">*</i> Start date</span><input type="date" id="scSd" data-f="start.date"></label><label class="f"><span><i class="req">*</i> Start time</span><input type="time" id="scSt" data-f="start.time"></label>
        <label class="f"><span><i class="req">*</i> End date</span><input type="date" id="scEd" data-f="end.date"></label><label class="f"><span><i class="req">*</i> End time</span><input type="time" id="scEt" data-f="end.time"></label></div>
        <label class="f"><span><i class="req">*</i> Repeat</span><select id="scRep" data-f="repeat">${SCHEDULE_REPEATS.map((r) => `<option value="${r.id}">${esc(r.name)}</option>`).join('')}</select></label>
        <span class="hint err" id="scDlgErr" role="alert" hidden></span>
      </div>
      <div class="dlg-f"><span class="hint" id="scTz"></span><button type="button" id="scCancel">Cancel</button><button type="submit" class="primary" id="scSave">Save</button></div></form></dialog>
    <dialog id="scDel" class="sc-dlg" aria-labelledby="scDelT"><div class="dlg-h"><h2 id="scDelT"></h2></div>
      <div class="dlg-b"><span id="scDelTx"></span><span class="hint err" id="scDelErr" role="alert" hidden></span></div>
      <div class="dlg-f"><span class="hint"></span><button type="button" id="scDelNo">Cancel</button><button type="button" class="primary danger" id="scDelOk">Delete</button></div></dialog>`.replace(/="sc(?=[A-Z])/g, `="${prefix}`);

  const say = (el, m) => { el.textContent = m || ''; el.hidden = !m; };
  const keyOf = (i) => (i ? `${i.pharmacyId}|${i.templateId}` : '');
  const at = () => { const i = info(); return i && keyOf(i) === P.key ? i : null; };

  // ── drawing ──────────────────────────────────────────────────────────
  function drawState() {
    const i = at(), el = $('#scState');
    el.hidden = !(i && P.data && i.store);
    if (el.hidden) return;
    const r = evaluateSchedules(P.data.schedules, i.store, new Date(), { activated: i.activated });
    const [label, tone] = STATES[r.state], more = changeText(r, i.store.tz);
    const sample = i.sampleHours && P.data.schedules.some((s) => s.mode === 'opening-hours');
    const html = `<span class="dot ${tone}"></span><b>${label}</b>${more ? ` ${esc(more)}` : ''}`;
    if (el.innerHTML !== html) el.innerHTML = html;
    el.title = r.state === 'off' ? i.offText || OFF_TEXT
      : `${tzOf(i.store.tz)} time.${sample ? ' Worked out from sample opening hours: add a screen device ID in Settings to use this store\'s own.' : ''} Personalisation Hub decides which campaigns the screen plays.`;
  }
  function draw() {
    const i = info();
    root.hidden = !i;
    if (!i) return;
    closeMenu();
    const d = P.data, list = d ? d.schedules : [];
    $('#scCount').innerHTML = d ? countText(list.length) : P.loading ? 'Loading…' : '';
    $('#scAdd').hidden = !d || d.readOnly;
    $('#scManaged').hidden = !(d && d.readOnly);
    // Who manages them is an administrator's choice, and only where there is a choice.
    $('#scByWrap').hidden = !(d && i.admin && d.managers.length > 1);
    if (d) $('#scBy').innerHTML = d.managers.map((m) => `<option value="${esc(m)}" ${m === d.managedBy ? 'selected' : ''}>${esc(MANAGERS[m] || m)}</option>`).join('');
    say($('#scErr'), P.error);
    $('#scTable').hidden = !list.length;
    $('#scBody').innerHTML = list.map((s) => `<tr data-id="${esc(s.id)}"><th scope="row">${esc(s.name)}</th><td>${esc(modeText(s))}</td><td>${esc(pointText(s.start))}</td><td>${esc(pointText(s.end))}</td><td>${esc(repeatText(s))}</td><td class="sc-act">${d.readOnly ? '' : `<button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-label="More actions for ${esc(s.name)}" title="More actions"><span class="ms">more_horiz</span></button>`}</td></tr>`).join('');
    drawState();
  }

  /** Load the template on screen; `force` reads it again. */
  async function refresh(force = false) {
    const i = info(), key = keyOf(i);
    if (key === P.key && !force) { draw(); return; }
    const n = ++seq;
    if (key !== P.key) Object.assign(P, { key, data: null, error: '' });
    P.loading = !!i;
    draw();
    if (!i) return;
    try {
      const d = await api.listSchedules(i.pharmacyId, i.templateId);
      if (n !== seq) return;
      P.data = d; P.error = '';
    } catch (e) {
      if (n !== seq) return;
      P.error = e.message;
    }
    P.loading = false;
    draw();
  }

  // ── the three-dots menu ──────────────────────────────────────────────
  // One menu for the section, outside the table's scroll box, which would clip it.
  const menu = document.createElement('div');
  menu.className = 'pf-menu sc-menu'; menu.id = `${prefix}Menu`; menu.setAttribute('role', 'menu'); menu.hidden = true;
  menu.innerHTML = '<button type="button" role="menuitem" data-act="edit"><span class="ms">edit_square</span>Edit</button><button type="button" role="menuitem" data-act="delete"><span class="ms">delete</span>Delete</button>';
  root.append(menu);
  let dots = null;
  function closeMenu(focus) {
    if (!dots) return;
    const b = dots;
    dots = null; menu.hidden = true; b.setAttribute('aria-expanded', 'false');
    if (focus) b.focus();
  }
  function openMenu(b) {
    dots = b; menu.hidden = false; b.setAttribute('aria-expanded', 'true');
    const box = root.getBoundingClientRect(), r = b.getBoundingClientRect();
    menu.style.top = `${r.bottom - box.top + 2}px`;
    menu.style.right = `${Math.max(0, box.right - r.right)}px`;
    menu.firstElementChild.focus();
  }
  document.addEventListener('click', (e) => { if (dots && !menu.contains(e.target) && !dots.contains(e.target)) closeMenu(); });
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(true); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const other = document.activeElement === menu.firstElementChild ? menu.lastElementChild : menu.firstElementChild;
    other.focus();
  });
  $('#scBody').onclick = (e) => {
    const b = e.target.closest('.pf-dots');
    if (!b) return;
    const same = dots === b;
    closeMenu();
    if (!same) openMenu(b);
  };
  menu.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b || !dots) return;
    const s = P.data.schedules.find((x) => x.id === dots.closest('tr').dataset.id);
    opener = dots;
    closeMenu();
    if (!s) return;
    if (b.dataset.act === 'edit') openForm(s); else openDelete(s);
  };

  // ── add and edit ─────────────────────────────────────────────────────
  const range = () => { $('#scRange').hidden = $('#scMode').value !== 'time-range'; };
  function formErrors(details, message) {
    $('#scForm').querySelectorAll('[data-f]').forEach((el) => {
      const bad = (details || []).some((x) => x.field === el.dataset.f);
      el.classList.toggle('bad', bad);
      if (bad) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
    });
    say($('#scDlgErr'), message);
    const first = $('#scForm').querySelector('.bad');
    if (first) first.focus();
  }
  function openForm(s) {
    const i = at();
    if (!i) return;
    editing = { schedule: s, pharmacyId: i.pharmacyId, templateId: i.templateId, key: P.key };
    const v = s || { name: '', mode: 'all-day', timeRange: null, start: { date: ymdOf(storeDate(i.store && i.store.tz)), time: '00:00' }, end: { date: '', time: '23:59' }, repeat: 'daily' };
    $('#scDlgT').textContent = s ? 'Edit schedule' : 'Add New Schedule';
    $('#scName').value = v.name; $('#scMode').value = v.mode;
    $('#scFrom').value = v.timeRange ? v.timeRange.from : ''; $('#scTo').value = v.timeRange ? v.timeRange.to : '';
    $('#scSd').value = v.start.date; $('#scSt').value = v.start.time; $('#scEd').value = v.end.date; $('#scEt').value = v.end.time;
    $('#scRep').value = v.repeat;
    $('#scTz').textContent = i.store ? `Times are the store's: ${tzOf(i.store.tz)}` : '';
    range(); formErrors([], '');
    $('#scDlg').showModal();
    $('#scName').focus();
  }
  const refocus = () => { const b = opener && opener.isConnected ? opener : $('#scAdd'); opener = null; if (b && !b.hidden) b.focus(); };
  $('#scAdd').onclick = () => { opener = $('#scAdd'); openForm(null); };
  $('#scMode').onchange = range;
  $('#scCancel').onclick = () => $('#scDlg').close();
  $('#scDlg').addEventListener('close', () => { editing = null; refocus(); });
  $('#scForm').onsubmit = async (e) => {
    e.preventDefault();
    const ed = editing;
    if (!ed || $('#scSave').disabled) return;
    const mode = $('#scMode').value;
    // A reference this form does not show is kept as it is.
    const body = { name: $('#scName').value, touchPoint: ed.schedule ? ed.schedule.touchPoint : null, playlists: ed.schedule ? ed.schedule.playlists : [], mode,
      timeRange: mode === 'time-range' ? { from: $('#scFrom').value, to: $('#scTo').value } : null,
      start: { date: $('#scSd').value, time: $('#scSt').value }, end: { date: $('#scEd').value, time: $('#scEt').value }, repeat: $('#scRep').value };
    $('#scSave').disabled = true;
    try {
      if (ed.schedule) await api.updateSchedule(ed.pharmacyId, ed.templateId, ed.schedule.id, body, ed.schedule.version);
      else await api.createSchedule(ed.pharmacyId, ed.templateId, body);
      if (editing === ed) $('#scDlg').close();
      await refresh(true);
      if (P.data) onChange(P.data.schedules, ed);
    } catch (err) {
      if (editing === ed) formErrors(err.details, err.message);
    } finally { $('#scSave').disabled = false; }
  };

  // ── delete ───────────────────────────────────────────────────────────
  let deleting = null;
  function openDelete(s) {
    const i = at();
    if (!i) return;
    deleting = { s, pharmacyId: i.pharmacyId, templateId: i.templateId };
    $('#scDelT').textContent = `Delete ${s.name}?`;
    $('#scDelTx').textContent = P.data.schedules.length === 1 ? 'This is the only schedule. Without it, this runs continuously whenever it is activated. This can\'t be undone.' : 'This can\'t be undone.';
    say($('#scDelErr'), '');
    $('#scDel').showModal();
    $('#scDelNo').focus();
  }
  $('#scDelNo').onclick = () => $('#scDel').close();
  $('#scDel').addEventListener('close', () => { deleting = null; refocus(); });
  $('#scDelOk').onclick = async () => {
    const d = deleting;
    if (!d) return;
    $('#scDelOk').disabled = true;
    try {
      await api.deleteSchedule(d.pharmacyId, d.templateId, d.s.id, d.s.version);
      if (deleting === d) $('#scDel').close();
      await refresh(true);
      if (P.data) onChange(P.data.schedules, d);
    } catch (e) { say($('#scDelErr'), e.message); }
    finally { $('#scDelOk').disabled = false; }
  };

  // ── who manages them (administrators, where Personalisation Hub's provider is on) ──
  $('#scBy').onchange = async (e) => {
    const i = at();
    if (!i) return;
    const key = P.key;
    e.target.disabled = true;
    try {
      const d = await api.setSchedulesManager(i.pharmacyId, i.templateId, e.target.value);
      if (P.key === key) { P.data = d; P.error = ''; }
    } catch (err) { if (P.key === key) P.error = err.message; }
    e.target.disabled = false;
    draw();
  };

  setInterval(() => { if (!root.hidden && root.offsetParent) drawState(); }, 15000);
  return { refresh, draw, drawState, get state() { return P; } };
}
