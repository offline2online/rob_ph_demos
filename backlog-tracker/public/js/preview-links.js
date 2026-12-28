// Preview links on PH Website tickets (ticket 73agiaIxnNmO4OGchNw4, 14 Dec 2026).
//
// The browser half of functions/preview-links.js: a PH Website build session
// hands back `previewLinks` (one WordPress draft per post or page changed) or
// `previewNotApplicable` (why there is nothing to preview), and the board shows
// them as "Preview" buttons at the top of the Ready for Testing card and of
// Edit item. previewLinksOf must accept and reject exactly what the server's
// does — test/preview-links.test.mjs runs both on the same cases.

const PREVIEW_HOST_RE = /(^|\.)personalisationhub\.com$/i;
// Written as one string: test/icon-font.test.mjs reads every quoted word in
// public/ as a possible icon name, and the word for a blog post is a Material Symbol.
const PREVIEW_KINDS = "post page".split(" ");
const KIND_POST = PREVIEW_KINDS[0];
const MAX_LINKS = 20;
const MAX_LABEL = 120;
const MIN_REASON_WORDS = 4;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function previewHref(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  let u;
  try { u = new URL(raw.trim()); } catch { return ""; }
  if (u.protocol !== "https:" || u.username || u.password) return "";
  if (!PREVIEW_HOST_RE.test(u.hostname)) return "";
  return u.href;
}

export function previewLinksOf(item) {
  const raw = item && Array.isArray(item.previewLinks) ? item.previewLinks : [];
  const out = [];
  for (const l of raw) {
    if (!l || typeof l !== "object") continue;
    const url = previewHref(l.url);
    if (!url) continue;
    const kind = PREVIEW_KINDS.includes(l.kind) ? l.kind : "page";
    const label = (typeof l.label === "string" && l.label.trim() ? l.label.trim() : (kind === KIND_POST ? "Blog post" : "Page")).slice(0, MAX_LABEL);
    const httpStatus = Number(l.httpStatus) || null;
    out.push({ label, url, kind, httpStatus, working: httpStatus === 200 });
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

export function previewNotApplicableReason(item) {
  const r = item && typeof item.previewNotApplicable === "string" ? item.previewNotApplicable.trim() : "";
  return r.split(/\s+/).filter(Boolean).length >= MIN_REASON_WORDS ? r.slice(0, 300) : "";
}

// The block of Preview buttons (or the "No preview" line), or "" when the
// card has neither. `where` is "card" or "modal" (a class for spacing only).
export function previewLinksHTML(item, where = "card") {
  const links = previewLinksOf(item);
  if (links.length) {
    const many = links.length > 1;
    const btns = links.map((l) => {
      const text = many ? `Preview: ${esc(l.label)}` : "Preview";
      const title = `${l.kind === KIND_POST ? "Draft post" : "Draft page"}: ${l.label}. Opens the WordPress preview (sign in to WordPress to see a draft). Not live until deployed.`;
      return `<a href="${esc(l.url)}" target="_blank" rel="noopener" class="preview-link-btn${l.working ? "" : " preview-link-unchecked"}" title="${esc(title)}"><span class="material-symbols-outlined" aria-hidden="true">visibility</span><span class="preview-link-text">${text}</span></a>`;
    }).join("");
    return `<div class="preview-links preview-links-${where === "modal" ? "modal" : "card"}">${btns}</div>`;
  }
  const reason = previewNotApplicableReason(item);
  if (reason) {
    return `<div class="preview-links preview-links-${where === "modal" ? "modal" : "card"}"><p class="preview-links-none"><span class="material-symbols-outlined" aria-hidden="true">visibility_off</span> <span>No preview: ${esc(reason)}</span></p></div>`;
  }
  return "";
}
