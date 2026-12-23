// The question bank's review ticket on the Staff Kanban (ticket xwMyb9PcQ5lrsIhMBCTz): every question held
// for the account owner, live from the bank, with one approve for the lot. Loaded by app.js when that ticket
// opens (kanban-page.js, mountQuestions). What is listed is ownerQueue (site-questions-core.js), the same
// list as the "Needs you" filter and the ticket itself (functions/site-questions-review.js).
//
// Each question starts switched on. Switched off, it is taken out: it stays held and on the ticket. "Send
// back" needs a comment. The button posts {items: [{id, hash, decision, comment}]} to
// /mcp/site-questions/decide; `hash` is of the text on screen, so a text that has changed since is refused
// and the rest go through. Only the account owner gets the controls; the server checks it again.
import { collection, onSnapshot } from "https://www.gstatic.com/firebasejs/10.13.2/firebase-firestore.js";
import { normaliseEntry, ownerQueue, pageLabel, reviewItem, reviewItemTitle, SOURCE_TYPE_LABELS } from "./site-questions-core.js";
import { answerHtml, esc } from "./question-bank-section.js";

const MOST = 100; // decisions the server takes in one call
const plural = (n) => `${n} question${n === 1 ? "" : "s"}`;
const sentence = (parts) => { const s = parts.filter(Boolean).join(", "); return s ? `${s[0].toUpperCase()}${s.slice(1)}.` : ""; };
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const GROUPS = [["new", "New and changed"], ["live", "On the website now"]];

const sourcesHtml = (list) => (list.length ? list.map((s) => {
  const more = [SOURCE_TYPE_LABELS[s.kind], s.kind === "external" ? s.publisher : ""].filter(Boolean).join(" · ");
  const name = esc(s.title || s.url);
  return `<div>${/^https:\/\//.test(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${name}</a>` : name}${more ? ` · ${esc(more)}` : ""}</div>`;
}).join("") : "None");

function itemHtml(x, owner) {
  const row = (label, html) => (html ? `<div class="kb-qr-row"><dt>${label}</dt><dd>${html}</dd></div>` : "");
  // The live version of what changed, for comparison.
  const was = x.changed.map((k) => (k === "sources" ? sourcesHtml(x.live.sources) : k === "answer" ? answerHtml(x.live.answer) : esc(x.live.question))).map((h) => `<div>${h}</div>`).join("");
  const links = x.links.filter((u) => !x.sources.some((s) => s.url === u)).map((url) => ({ kind: "help-article", url, title: "", publisher: "" }));
  return `${owner ? `<label class="kb-qr-pick"><input type="checkbox" data-qr-pick aria-label="Approve: ${esc(x.question)}"><span class="kb-qr-q">${esc(x.question)}</span></label>` : `<div class="kb-qr-pick"><span class="kb-qr-q">${esc(x.question)}</span></div>`}
    <p class="kb-qr-what"><span>${esc(reviewItemTitle(x))}</span>${x.holds.map((h) => `<span class="kb-qr-hold">${esc(h)}</span>`).join("")}</p>
    <div class="kb-qr-answer">${answerHtml(x.answer)}</div>
    <dl>${row("Until now", was)}${row("Why", esc(x.why))}${row("Fact check", esc(x.reason))}${row("Sources", sourcesHtml([...x.sources, ...links]))}${row("Page", esc(pageLabel(x.page) || "None"))}</dl>
    <div class="kb-qr-acts"><a class="btn-ghost" data-qr-open href="#question-bank/${encodeURIComponent(x.id)}">Open in Answer Engine</a>${owner ? `<button type="button" class="btn-ghost" data-qr-back aria-pressed="false">Send back</button>` : ""}</div>
    ${owner ? `<textarea class="kb-input" rows="2" maxlength="1000" data-qr-comment aria-label="What the agent should change" placeholder="What the agent should change" hidden></textarea>` : ""}
    <p class="kb-qr-said is-error" data-qr-error role="alert"></p>`;
}

// -> a function that stops listening. onDecided(text) once some decisions are saved.
export async function mountQuestionReview(el, { db, isOwner, apiHeaders, onDecided }) {
  const owner = await isOwner();
  // id -> "out" (taken out) or "back" (to send back); any other question is approved.
  const choice = new Map();
  const cards = new Map(); // id -> {li, sig, item}
  let busy = false, stopped = false;

  el.innerHTML = `<p class="kb-none" data-qr-empty>Loading…</p>
    ${GROUPS.map(([k, label]) => `<section class="kb-qr-group" data-qr-group="${k}" hidden><h4>${label} <span data-qr-count></span></h4><ul></ul></section>`).join("")}
    <div class="kb-qr-bar" hidden><button type="button" class="btn-primary" data-qr-send>${icon("check_circle")}<span></span></button><p class="kb-qr-said" data-qr-said role="status"></p></div>`;
  const $ = (s) => el.querySelector(s);
  const send = $("[data-qr-send]"), said = $("[data-qr-said]"), empty = $("[data-qr-empty]"), bar = $(".kb-qr-bar");
  const say = (text, bad) => { said.textContent = text; said.classList.toggle("is-error", Boolean(bad)); };
  const fail = (id, text) => { const c = cards.get(id); if (c) c.li.querySelector("[data-qr-error]").textContent = text; };
  const ids = (what) => [...cards.keys()].filter((id) => (choice.get(id) || "approve") === what);

  function paint() {
    if (!owner) return;
    for (const [id, { li }] of cards) {
      const back = choice.get(id) === "back";
      li.querySelector("[data-qr-pick]").checked = !choice.has(id);
      li.querySelector("[data-qr-back]").setAttribute("aria-pressed", String(back));
      li.querySelector("[data-qr-comment]").hidden = !back;
      for (const c of li.querySelectorAll("input, button, textarea")) c.disabled = busy;
    }
    const yes = ids("approve").length, no = ids("back").length;
    send.querySelector("span:last-child").textContent = busy ? "Saving…" : yes || !no ? `Approve ${plural(yes)}${no ? `, send back ${no}` : ""}` : `Send back ${plural(no)}`;
    send.disabled = busy || !(yes + no);
    // Kept after the last one is decided, for what it says.
    bar.hidden = !cards.size && !said.textContent;
    send.hidden = !cards.size;
  }

  function draw(entries) {
    const items = ownerQueue(entries).map(reviewItem), listed = new Set(items.map((x) => x.id));
    for (const [id, c] of cards) if (!listed.has(id)) { c.li.remove(); cards.delete(id); choice.delete(id); }
    // A question whose text has not changed keeps its element, so a comment being written is not disturbed.
    for (const x of items) {
      const sig = JSON.stringify(x), had = cards.get(x.id);
      if (had && had.sig === sig) continue;
      const li = document.createElement("li"), typed = had && owner ? had.li.querySelector("[data-qr-comment]").value : "";
      li.dataset.qr = x.id;
      li.innerHTML = itemHtml(x, owner);
      if (typed) li.querySelector("[data-qr-comment]").value = typed;
      if (had) had.li.replaceWith(li);
      cards.set(x.id, { li, sig, item: x });
    }
    for (const [k] of GROUPS) {
      const group = $(`[data-qr-group="${k}"]`), ul = group.querySelector("ul");
      const mine = items.filter((x) => (x.kind === "live") === (k === "live"));
      mine.forEach((x, i) => { const { li } = cards.get(x.id); if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null); });
      group.hidden = !mine.length;
      group.querySelector("[data-qr-count]").textContent = String(mine.length);
    }
    empty.hidden = Boolean(items.length);
    empty.textContent = "Nothing is held for a decision.";
    paint();
  }

  async function decide() {
    if (busy) return;
    say("");
    for (const id of cards.keys()) fail(id, "");
    const items = [];
    let unsaid = null;
    for (const [id, { li, item }] of cards) {
      if (choice.get(id) === "out") continue;
      if (choice.get(id) !== "back") { items.push({ id, hash: item.hash, decision: "approved" }); continue; }
      const box = li.querySelector("[data-qr-comment]"), comment = box.value.trim();
      if (!comment) { fail(id, "Say what the agent should change."); unsaid = unsaid || box; }
      items.push({ id, hash: item.hash, decision: "rejected", comment });
    }
    if (unsaid) { unsaid.focus(); return; }
    if (!items.length) return;
    busy = true; paint();
    const results = [];
    let broke = "";
    try {
      for (let i = 0; i < items.length; i += MOST) {
        const resp = await fetch("/mcp/site-questions/decide", { method: "POST", headers: await apiHeaders(), body: JSON.stringify({ items: items.slice(i, i + MOST) }) });
        const out = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(out.error || `HTTP ${resp.status}`);
        results.push(...(out.results || []));
      }
    } catch (err) { broke = err && err.message ? err.message : String(err); }
    busy = false;
    for (const r of results) if (r.error) fail(r.id, r.error);
    const n = (d) => results.filter((r) => !r.error && r.decision === d).length, yes = n("approved"), no = n("rejected");
    const done = sentence([yes && `approved ${plural(yes)}`, no && `sent back ${plural(no)}`]);
    const left = items.length - yes - no;
    say([done, left ? `${plural(left)} not saved${broke ? `: ${broke}` : ", see above."}` : ""].filter(Boolean).join(" "), left > 0);
    paint();
    if (done && !stopped && onDecided) onDecided(done);
  }

  el.addEventListener("change", (e) => {
    const li = e.target.closest("[data-qr-pick]") && e.target.closest("[data-qr]");
    if (!li) return;
    if (e.target.checked) choice.delete(li.dataset.qr); else choice.set(li.dataset.qr, "out");
    fail(li.dataset.qr, "");
    paint();
  });
  el.addEventListener("click", (e) => {
    if (e.target.closest("[data-qr-send]")) { decide(); return; }
    const b = e.target.closest("[data-qr-back]"), li = b && b.closest("[data-qr]");
    if (!li) return;
    const id = li.dataset.qr, on = choice.get(id) !== "back";
    if (on) choice.set(id, "back"); else choice.delete(id);
    fail(id, "");
    paint();
    if (on) li.querySelector("[data-qr-comment]").focus();
  });

  const unsub = onSnapshot(collection(db, "siteQuestions"), (snap) => draw(snap.docs.map((d) => normaliseEntry(d.id, d.data()))), (err) => {
    console.warn("question review", err);
    empty.hidden = false;
    empty.textContent = "The questions could not be loaded. Reload the page to try again.";
  });
  return () => { stopped = true; unsub(); };
}
