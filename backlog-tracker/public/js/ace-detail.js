// Promote › Leads › AWS ACE opportunities: the in-console detail dialog.
// One dialog for viewing/editing an opportunity, creating a new one and attaching documents.
//   const d = mountAceDetail({ backdrop, apiHeaders, canEdit, onSaved });  d.open(row);  d.openNew();
// An opportunity opens in a read-first view (ticket Tc1vOuWir0wc3V9HQkO0): customer and title,
// ACE stage and review status, anything that needs attention, the key figures, then the
// customer business problem and next steps as full paragraphs. Edit switches the same dialog
// to the form; a new opportunity opens straight in the form.
// Saves go through /partnerCentral/v1/ace (functions/partner-central.js), which writes to AWS ACE and
// answers with the refreshed row, so the score in the table is AWS's own.
import { ACE_STAGES, formValues, changedValues, validateForm, savedMessage, partnerCentralHref, ACE_DOC_ACCEPT, checkDocument, detailView } from "./ace-core.js";
import { listAceDocs, uploadAceDoc, removeAceDoc } from "./ace-docs.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const CURRENCIES = ["USD", "GBP", "EUR", "AUD", "CAD"];
const DOCS_HINT = "PDF, Office, image or zip, up to 50 MB. Kept in the console; AWS ACE does not take files through its API.";

export function mountAceDetail({ backdrop, apiHeaders, canEdit = () => true, onSaved = () => {}, listDocs = listAceDocs, uploadDoc = uploadAceDoc, removeDoc = removeAceDoc, runDelete }) {
  let row = null, creating = false, editing = false, original = null, loaded = false, busy = false, opener = null;
  const q = (sel) => backdrop.querySelector(sel);

  function markup() {
    const stageOptions = ACE_STAGES.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
    const cur = CURRENCIES.map((c) => `<option value="${c}">${c}</option>`).join("");
    backdrop.innerHTML = `
      <div class="modal-panel modal-panel-wide ace-dialog" role="dialog" aria-modal="true" aria-labelledby="ace-dlg-title">
        <div class="modal-header ace-dlg-header">
          <div class="ace-dlg-head">
            <p class="ace-dlg-eyebrow" id="ace-dlg-customer"></p>
            <h2 id="ace-dlg-title">Opportunity</h2>
            <div class="ace-dlg-badges" id="ace-dlg-badges"></div>
          </div>
          <button type="button" class="modal-close" data-ace="close" aria-label="Close">&times;</button>
        </div>
        <div class="ace-dlg-view" id="ace-dlg-view">
          <ul class="ace-dlg-attention" id="ace-dlg-attention" role="list" hidden></ul>
          <dl class="ace-dlg-figures" id="ace-dlg-figures"></dl>
          <section class="ace-dlg-read" aria-labelledby="ace-dlg-problem-title">
            <h3 class="ace-dlg-read-title" id="ace-dlg-problem-title">Customer business problem</h3>
            <p class="ace-dlg-prose" id="ace-dlg-problem"></p>
          </section>
          <section class="ace-dlg-read" aria-labelledby="ace-dlg-next-title">
            <h3 class="ace-dlg-read-title" id="ace-dlg-next-title">Next steps</h3>
            <p class="ace-dlg-prose" id="ace-dlg-next"></p>
          </section>
          <section class="ace-dlg-read" aria-labelledby="ace-dlg-details-title">
            <h3 class="ace-dlg-read-title" id="ace-dlg-details-title">Details</h3>
            <dl class="ace-dlg-details" id="ace-dlg-details"></dl>
          </section>
        </div>
        <div class="ace-dlg-form" id="ace-dlg-form" hidden>
          <div class="ace-dlg-grid">
            <label class="field-label">Customer<input type="text" data-f="customer" maxlength="160" autocomplete="off"></label>
            <label class="field-label">Opportunity<input type="text" data-f="name" maxlength="200" autocomplete="off"></label>
            <label class="field-label">ACE stage<select data-f="stage"><option value=""></option>${stageOptions}</select></label>
            <label class="field-label">Expected delivery date<input type="date" data-f="targetCloseDate"></label>
            <label class="field-label">Monthly AWS revenue<span class="ace-dlg-money"><input type="number" data-f="monthlyAmount" min="0" step="any" inputmode="decimal" aria-label="Monthly AWS revenue amount"><select data-f="currency" aria-label="Currency">${cur}</select></span></label>
            <label class="field-label">Customer website<input type="text" data-f="website" maxlength="300" autocomplete="off" placeholder="https://"></label>
            <label class="field-label ace-dlg-wide">Customer business problem<textarea data-f="description" rows="7" maxlength="2000"></textarea></label>
            <label class="field-label ace-dlg-wide">Next steps<textarea data-f="nextSteps" rows="4" maxlength="2000"></textarea></label>
          </div>
        </div>
        <section class="ace-dlg-docs ace-dlg-read" id="ace-dlg-docs" aria-labelledby="ace-dlg-docs-title">
          <h3 class="ace-dlg-read-title" id="ace-dlg-docs-title">Documents</h3>
          <p class="field-hint" id="ace-dlg-docs-hint">${DOCS_HINT}</p>
          <ul class="ace-dlg-doclist" id="ace-dlg-doclist"></ul>
          <button type="button" class="btn-ghost ace-dlg-attach" id="ace-dlg-attach" data-ace="attach"><span class="material-symbols-outlined" aria-hidden="true">attach_file</span>Attach a document</button>
          <input type="file" id="ace-dlg-file" accept="${ACE_DOC_ACCEPT}" hidden>
        </section>
        <p class="ace-dlg-status" id="ace-dlg-status" role="status" aria-live="polite"></p>
        <div class="form-row ace-dlg-actions">
          <a class="btn-ghost" id="ace-dlg-pc" target="_blank" rel="noopener noreferrer" hidden>View in Partner Central</a>
          <div class="form-actions">
            <button type="button" class="btn-ghost" id="ace-dlg-cancel" data-ace="cancel">Close</button>
            <button type="button" class="btn-outline" id="ace-dlg-edit" data-ace="edit" hidden><span class="material-symbols-outlined" aria-hidden="true">edit</span>Edit</button>
            <button type="button" class="btn-primary" id="ace-dlg-save" data-ace="submit" hidden>Save to ACE</button>
          </div>
        </div>
      </div>`;
  }

  const field = (k) => q(`[data-f="${k}"]`);
  const status = (msg, tone = "") => { const s = q("#ace-dlg-status"); s.textContent = msg || ""; s.dataset.tone = tone; };
  const read = () => Object.fromEntries([...backdrop.querySelectorAll("[data-f]")].map((e) => [e.dataset.f, e.value]));
  const write = (v) => { for (const [k, val] of Object.entries(v)) { const e = field(k); if (e) e.value = val; } };
  const editable = () => !!canEdit();
  function setBusy(v) {
    busy = v;
    const save = q("#ace-dlg-save"); save.disabled = v || !loaded || !editable();
    const edit = q("#ace-dlg-edit"); edit.disabled = v || !loaded;
    backdrop.querySelectorAll("[data-f]").forEach((e) => { e.disabled = v || !editable(); });
    const a = q("#ace-dlg-attach"); if (a) a.disabled = v || creating || !editable();
  }

  // Read view or form. A new opportunity is always the form; Cancel on an existing one
  // puts the values back and returns to the read view.
  function setMode(edit) {
    editing = !!edit;
    const panel = q(".ace-dialog"); panel.dataset.mode = editing ? "edit" : "view";
    q("#ace-dlg-view").hidden = editing;
    q("#ace-dlg-form").hidden = !editing;
    q("#ace-dlg-edit").hidden = editing || !editable();
    q("#ace-dlg-save").hidden = !editing;
    q("#ace-dlg-save").textContent = creating ? "Create in ACE" : "Save to ACE";
    q("#ace-dlg-cancel").textContent = editing && !creating ? "Cancel" : "Close";
  }

  // Everything the read view shows, from detailView() in ace-core.js. Text goes in as text.
  function render() {
    const v = detailView(creating ? null : row);
    q("#ace-dlg-customer").textContent = creating ? "" : v.customer;
    q("#ace-dlg-customer").hidden = creating || !v.customer;
    q("#ace-dlg-title").textContent = creating ? "New opportunity" : v.title;
    q("#ace-dlg-badges").innerHTML = creating ? "" : [
      v.stage ? `<span class="ap-pill ace-dlg-stage">${esc(v.stage)}</span>` : "",
      `<span class="ace-review ace-dlg-review" data-tone="${esc(v.reviewTone)}"><span class="ace-dot" aria-hidden="true"></span>${esc(v.reviewStatus)}</span>`,
    ].join("");
    const att = q("#ace-dlg-attention");
    att.innerHTML = v.attention.map((a) => `<li class="ace-dlg-attn" data-tone="${esc(a.tone)}"><span class="material-symbols-outlined" aria-hidden="true">${a.tone === "bad" ? "error" : "schedule"}</span>${esc(a.text)}</li>`).join("");
    att.hidden = !v.attention.length;
    q("#ace-dlg-figures").innerHTML = v.figures.map((f) => `<div class="ace-dlg-figure"><dt>${esc(f.label)}</dt><dd class="ace-dlg-figure-v${f.empty ? " is-empty" : ""}${f.tone ? ` is-${esc(f.tone)}` : ""}">${esc(f.value)}${f.sub ? `<span class="ace-dlg-figure-sub">${esc(f.sub)}</span>` : ""}</dd></div>`).join("");
    const prose = (id, text) => { const p = q(id); p.textContent = text || "Not provided"; p.classList.toggle("is-empty", !text); };
    prose("#ace-dlg-problem", v.problem);
    prose("#ace-dlg-next", v.nextSteps);
    q("#ace-dlg-details").innerHTML = v.details.map((d) => `<div class="ace-dlg-detail"><dt>${esc(d.label)}</dt><dd>${d.href ? `<a href="${esc(d.href)}" target="_blank" rel="noopener noreferrer">${esc(d.value)}</a>` : esc(d.value)}</dd></div>`).join("");
    const pc = q("#ace-dlg-pc"), href = row && !creating ? partnerCentralHref(row) : "";
    pc.hidden = !href; if (href) pc.href = href;
  }

  async function refreshDocs() {
    const ul = q("#ace-dlg-doclist");
    if (creating) { ul.innerHTML = ""; q("#ace-dlg-docs-hint").textContent = "Create the opportunity first, then attach documents to it."; return; }
    q("#ace-dlg-docs-hint").textContent = DOCS_HINT;
    ul.innerHTML = '<li class="ace-dlg-doc-empty">Loading…</li>';
    const id = row.id;
    try {
      const docs = await listDocs(id);
      if (!row || row.id !== id) return;
      ul.innerHTML = docs.length ? docs.map((d) => `<li class="ace-dlg-doc"><span class="material-symbols-outlined" aria-hidden="true">description</span><a class="ace-dlg-doc-name" href="${esc(d.url)}" target="_blank" rel="noopener noreferrer" download>${esc(d.name)}</a><span class="ace-dlg-doc-size">${d.size ? size(d.size) : ""}</span>${editable() ? `<button type="button" class="btn-ghost ace-dlg-doc-remove" data-ace="remove" data-path="${esc(d.path)}" aria-label="Remove ${esc(d.name)}"><span class="material-symbols-outlined" aria-hidden="true">delete</span></button>` : ""}</li>`).join("") : '<li class="ace-dlg-doc-empty">No documents yet.</li>';
    } catch (err) { ul.innerHTML = `<li class="ace-dlg-doc-empty">Couldn't load the documents: ${esc(err && err.message ? err.message : err)}</li>`; }
  }

  async function loadDetail() {
    const id = row.id;
    status("Loading the latest from AWS ACE…");
    try {
      const resp = await fetch(`/partnerCentral/v1/ace/${encodeURIComponent(id)}`, { method: "GET", headers: await apiHeaders() });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      if (!row || row.id !== id) return;
      row = { ...row, ...body.opportunity };
      original = formValues(row); write(original); render(); loaded = true; status("");
    } catch (err) { status(`Couldn't load the full details from AWS ACE: ${err && err.message ? err.message : err}. Close and try again; editing is off so nothing is overwritten.`, "bad"); }
    setBusy(false);
  }

  function show() {
    backdrop.hidden = false;
    const first = creating ? field("customer") : q(".modal-close");
    if (first) first.focus({ preventScroll: true });
  }
  function close() {
    if (backdrop.hidden) return;
    backdrop.hidden = true; backdrop.innerHTML = ""; row = null; original = null; editing = false;
    if (opener && opener.isConnected) opener.focus(); opener = null;
  }

  function open(r, from) {
    opener = from || document.activeElement; row = r; creating = false; loaded = false;
    markup(); original = formValues(r); write(original); render(); setMode(false);
    setBusy(true); show(); refreshDocs(); loadDetail();
  }
  function openNew(from) {
    opener = from || document.activeElement; row = null; creating = true; loaded = true;
    markup(); original = formValues({}); write(original); render(); setMode(true);
    refreshDocs(); setBusy(false); show();
  }

  function startEdit() {
    if (busy || !loaded || !editable()) return;
    write(original); status(""); setMode(true);
    const f = field("name"); if (f) f.focus({ preventScroll: true });
  }
  function cancelEdit() {
    write(original); status(""); setMode(false);
    const e = q("#ace-dlg-edit"); if (e && !e.hidden) e.focus({ preventScroll: true });
  }

  async function save() {
    if (busy || !editable()) return;
    const values = read();
    const errors = validateForm(values, { creating });
    if (errors.length) { status(errors.join(" "), "bad"); return; }
    const payload = creating ? changedValues(formValues({}), values) : changedValues(original, values);
    if (!creating && !Object.keys(payload).length) { status("No changes to save."); return; }
    setBusy(true); status(creating ? "Creating in AWS ACE…" : "Saving to AWS ACE…");
    try {
      const resp = await fetch(creating ? "/partnerCentral/v1/ace" : `/partnerCentral/v1/ace/${encodeURIComponent(row.id)}`, { method: creating ? "POST" : "PATCH", headers: await apiHeaders(), body: JSON.stringify(payload) });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || `HTTP ${resp.status}`);
      const saved = body.opportunity;
      if (creating) {
        onSaved(saved, "created");
        row = saved; creating = false; original = formValues(saved); write(original); render(); setMode(false);
        status(savedMessage(saved, "Created in AWS ACE") + " You can now attach documents.", "ok"); refreshDocs();
      } else {
        row = { ...row, ...saved }; original = formValues(row); write(original); render(); setMode(false); onSaved(row, "updated");
        status(savedMessage(row), "ok");
      }
    } catch (err) { status(`Not saved: ${err && err.message ? err.message : err}`, "bad"); }
    setBusy(false);
  }

  async function attach(file) {
    const chk = checkDocument(file);
    if (!chk.ok) { status(chk.error, "bad"); return; }
    setBusy(true); status(`Attaching ${file.name}…`);
    try { await uploadDoc(row.id, file); status(`Attached ${file.name}.`, "ok"); await refreshDocs(); }
    catch (err) { status(err && err.message ? err.message : String(err), "bad"); }
    setBusy(false);
  }

  backdrop.addEventListener("click", async (e) => {
    if (e.target === backdrop) { close(); return; }
    const b = e.target.closest("[data-ace]"); if (!b) return;
    const act = b.dataset.ace;
    if (act === "close") close();
    else if (act === "cancel") { if (editing && !creating) cancelEdit(); else close(); }
    else if (act === "edit") startEdit();
    else if (act === "submit") save();
    else if (act === "attach") q("#ace-dlg-file").click();
    else if (act === "remove") {
      if (!b.dataset.armed) { b.dataset.armed = "1"; b.title = "Press again to remove"; status("Press the bin again to remove this document."); return; }
      delete b.dataset.armed; b.removeAttribute("title");
      const path = b.dataset.path;
      await runDelete({
        key: path, button: b, row: b.closest("li"),
        onStart: () => { setBusy(true); status("Removing the document…"); },
        onSettle: (ok) => { setBusy(false); status(ok ? "Document removed." : "The document wasn't removed.", ok ? "ok" : "bad"); },
        remove: () => removeDoc(path),
        after: () => { const li = b.closest("li"); if (li) li.remove(); refreshDocs(); },
        busyText: "Removing document…", doneText: "Document removed", failTitle: "Document not removed", kept: "Nothing was removed",
      });
    }
  });
  backdrop.addEventListener("change", (e) => { if (e.target.id === "ace-dlg-file") { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) attach(f); } });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !backdrop.hidden) close(); });

  return { open, openNew, close, get isOpen() { return !backdrop.hidden; }, get mode() { return editing ? "edit" : "view"; } };
}
