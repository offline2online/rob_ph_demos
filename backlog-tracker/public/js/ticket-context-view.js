// The ticket's agent context (9Gxdfdteegh4JzjnJ1La), as a person sees it:
//   standingHTML    where the ticket stands, one or two lines above its comments
//   noteTag         a comment's "[build]" tag as a plain label
//   createTicketContextView   "View agent context": the file, read-only
// The file itself (backlogItems/{id}/context/state and contextHistory, or the
// same under kanbanTasks/{PH-n} for a Staff Kanban ticket) is read
// only when someone opens it; the board never loads it. Its other half, which
// writes it, is functions/ticket-context.js. No Firebase import, so the pure
// parts run in node.

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const TAGS = { build: "Build", "docs-impact": "Docs", "ph-reviewer": "Review", advisor: "Advisor", "pre-flight": "Pre-flight", "spec-sync-check": "Spec check" };
const TAG_RE = /^\s*\[(build|docs-impact|ph-reviewer|advisor|pre-flight|spec-sync-check)(?:\s*·[^\]]*)?\]\s*/i;
const KIND_LABELS = { ...TAGS, comment: "Comment", pipeline: "Automation", state: "Earlier current state", note: "Note" };

// { label, text }: the tag code finds a comment by, shown as a word instead.
export function noteTag(note) {
  const text = String((note && note.text) || "");
  const m = note && note.author && !String(note.author).includes("@") ? TAG_RE.exec(text) : null;
  return m ? { label: TAGS[m[1].toLowerCase()], text: text.slice(m[0].length) } : { label: "", text };
}

const NEXT = {
  tester: "Next: someone tests it.",
  approver: "Next: the approver signs it off.",
  decision: "Next: it needs a person.",
  automation: "Next: nothing to do, the board carries on by itself.",
  "another ticket": "Next: it carries on by itself once the other ticket has landed.",
  "another project": "Next: it carries on by itself once the other release is done.",
};
// Where the ticket stands: what happened and what happens next, from the card's
// own state (card-state.js), so it is right at every stage without being written.
export function standingLines(state) {
  if (!state || !state.line) return [];
  return [state.line, NEXT[state.waitingOn] || ""].filter(Boolean);
}
export function standingHTML(state) {
  return standingBlock(standingLines(state));
}
// The same block for lines worked out elsewhere (a Staff Kanban ticket's: kanban-core.js kanbanStanding).
export function standingBlock(lines) {
  if (!lines.length) return "";
  return `<div class="ticket-standing" role="note" aria-label="Where this ticket stands">${lines.map((l) => `<p>${esc(l)}</p>`).join("")}</div>`;
}

const toDate = (at) => (at && typeof at.toDate === "function" ? at.toDate() : at ? new Date(at) : null);
const when = (at) => { const d = toDate(at); return d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : ""; };

export function stateHTML(state, renderMarkdown, closedText = "Closed: this ticket is live") {
  if (!state || !String(state.current || "").trim()) return '<p class="interface-row-empty">No agent has written the current state yet.</p>';
  const by = state.updatedBy === "backlog-automation" ? "the board" : state.updatedBy === "claude" ? "Claude" : state.updatedBy;
  const meta = [state.closed ? closedText : "", state.updatedAt ? `updated ${when(state.updatedAt)}` : "", by ? `by ${by}` : ""].filter(Boolean).join(" · ");
  return `${meta ? `<p class="tc-meta">${esc(meta.charAt(0).toUpperCase() + meta.slice(1))}</p>` : ""}<div class="docs-md">${renderMarkdown(state.current)}</div>`;
}
// Oldest first, as it was written.
export function historyHTML(entries, renderMarkdown) {
  if (!entries.length) return '<p class="interface-row-empty">No history yet.</p>';
  return entries.map((e) => `<article class="tc-entry">
    <div class="ei-note-meta"><b>${esc(KIND_LABELS[e.kind] || "Note")}${e.parts ? ` (part ${esc(e.part)} of ${esc(e.parts)})` : ""}</b><span>${esc([e.author === "claude" ? "Claude" : e.author === "backlog-automation" ? "" : e.author, when(e.at)].filter(Boolean).join(" · "))}</span></div>
    <div class="docs-md">${renderMarkdown(e.text)}</div>
  </article>`).join("");
}

// readState(id) -> the state document or null; readHistory(id) -> [entry], oldest first.
export function createTicketContextView({ readState, readHistory, renderMarkdown, titleOf }) {
  const $ = (id) => document.getElementById(id);
  const backdrop = $("tc-backdrop");
  let itemId = null;
  let opener = null;
  async function fill(el, load, html) {
    const id = itemId;
    el.innerHTML = '<p class="tc-meta">Loading…</p>';
    try {
      const data = await load(id);
      if (itemId === id) el.innerHTML = html(data, renderMarkdown);
    } catch (err) {
      console.error("agent context", err);
      if (itemId === id) el.innerHTML = '<p class="interface-row-empty">The agent context could not be loaded. Close this and try again.</p>';
    }
  }
  function setHistory(open) {
    $("tc-history-toggle").setAttribute("aria-expanded", String(open));
    $("tc-history-toggle").querySelector(".material-symbols-outlined").textContent = open ? "expand_less" : "expand_more";
    $("tc-history").hidden = !open;
  }
  function close() {
    if (backdrop.hidden) return;
    backdrop.hidden = true;
    itemId = null;
    if (opener && opener.isConnected) opener.focus();
  }
  $("tc-close").addEventListener("click", close);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  // It lies over the ticket: Escape closes this one only.
  window.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || backdrop.hidden) return;
    e.stopImmediatePropagation();
    close();
  }, true);
  $("tc-history-toggle").addEventListener("click", () => {
    const open = $("tc-history").hidden;
    setHistory(open);
    if (open) fill($("tc-history"), readHistory, historyHTML);
  });
  return {
    // title, closedText: for a ticket that is not on this board (Staff Kanban).
    open(id, from, { title, closedText } = {}) {
      itemId = id;
      opener = from || null;
      $("tc-ticket").textContent = title || titleOf(id);
      setHistory(false);
      backdrop.hidden = false;
      $("tc-close").focus();
      return fill($("tc-state"), readState, (s, md) => stateHTML(s, md, closedText));
    },
    close,
  };
}
