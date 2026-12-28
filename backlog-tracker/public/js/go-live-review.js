// The approval of a release's or an internal project's documentation (ticket
// EW55WT89EMmXn8Bzf0Az), at #doc-approval/<runId>, linked from its Staff Kanban ticket: every page
// with its link, the gaps found, and one Approve for the lot. Mounted by app.js. It reads
// goLiveRuns/{runId} live and posts {runId, attempt} to /mcp/go-live/approve; `attempt` is the set
// on screen, so one written again since is refused. Only the account owner gets the button; the
// server checks it again (functions/go-live.js).
import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const plural = (n) => `${n} page${n === 1 ? "" : "s"}`;
const CHANGE = { updated: "Updated", unchanged: "Unchanged" };

export function goLiveReviewHTML(run, owner) {
  const waiting = run.status === "awaiting-approval";
  const list = (run.pages || []).map((p) => `<li><a href="#doc/${encodeURIComponent(p.docId || "")}" data-gl-page>${esc(p.title)}</a>${CHANGE[p.change] ? ` <span class="badge badge-status-draft">${CHANGE[p.change]}</span>` : ""}</li>`).join("");
  const more = (label, rows) => (rows && rows.length ? `<section class="kb-qr-group"><h4>${label}</h4><ul>${rows.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></section>` : "");
  return `<section class="kb-qr-group"><h4>${esc(run.name || "")} · ${plural((run.pages || []).length)}</h4><ul>${list}</ul></section>` +
    more("Gaps in the records", run.gaps) + more("Company names to check", run.nameWarnings) +
    (waiting ? (owner ? `<div class="kb-qr-bar"><button type="button" class="btn-primary" data-gl-approve><span class="material-symbols-outlined" aria-hidden="true">check_circle</span><span>Approve ${plural(run.pages.length)}</span></button><p class="kb-qr-said" data-gl-said role="status"></p></div>` : `<p class="kb-none">Only the account owner approves this.</p>`)
      : `<p class="kb-none" role="status">${run.status === "approved" ? "Approved." : "The documentation is being written again."}</p>`);
}

// -> a function that stops listening. onDecided(text) once it is approved.
export async function mountGoLiveReview(el, { db, runId, isOwner, apiHeaders, onDecided }) {
  const owner = await isOwner();
  let run = null, busy = false;
  el.innerHTML = '<p class="kb-none">Loading…</p>';
  const stop = onSnapshot(doc(db, "goLiveRuns", runId), (snap) => {
    if (busy) return;
    run = snap.exists() ? snap.data() : null;
    el.innerHTML = run ? goLiveReviewHTML(run, owner) : '<p class="kb-none">This documentation is no longer on record.</p>';
  }, () => { el.innerHTML = '<p class="kb-none">The pages could not be loaded. Reload the page to try again.</p>'; });
  const onClick = async (e) => {
    const btn = e.target.closest("[data-gl-approve]");
    if (!btn || busy || !run) return;
    const said = el.querySelector("[data-gl-said]"), label = btn.querySelector("span:last-child"), was = label.textContent;
    busy = true; btn.disabled = true; label.textContent = "Publishing…"; said.textContent = ""; said.classList.remove("is-error");
    try {
      const resp = await fetch("/mcp/go-live/approve", { method: "POST", headers: await apiHeaders(), body: JSON.stringify({ runId, attempt: run.attempt }) });
      const out = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(out.error || `HTTP ${resp.status}`);
      run = { ...run, status: "approved" };
      el.innerHTML = goLiveReviewHTML(run, owner);
      if (onDecided) onDecided(`${plural(out.pages)} published in Documentation`);
    } catch (err) {
      said.textContent = `Not approved: ${err && err.message ? err.message : err}`; said.classList.add("is-error");
      btn.disabled = false; label.textContent = was;
    }
    busy = false;
  };
  el.addEventListener("click", onClick);
  return () => { stop(); el.removeEventListener("click", onClick); };
}
