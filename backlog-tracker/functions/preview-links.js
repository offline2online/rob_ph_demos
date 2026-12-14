"use strict";
// Preview links on PH Website tickets (ticket 73agiaIxnNmO4OGchNw4, 14 Dec 2026).
//
// A PH Website ticket (a blog post, a new or changed page on
// personalisationhub.com) used to reach Ready for Testing with only the
// pipeline's "Test this →" link, which opens the repo, not the change. Its
// build session now puts the change on the site as a WordPress DRAFT (never
// published, never an edit to published content), checks it, and hands back
// one link per post or page changed, in the same PATCH as its patch:
//
//   previewLinks: [{ label, url, kind: "post" | "page", httpStatus: 200,
//                    verifiedVia, checkedAt, sourceId? }]
//
// A draft is not public, so it is neither indexed nor live until the Deploy
// session publishes it; its native preview (/?p=<id>&preview=true, or
// ?page_id=<id>) opens for an editor signed in to WordPress. The session
// verifies it by reading the draft back as ph-mcp (status draft; comments
// closed on a post) and says so in verifiedVia — an anonymous fetch of a
// draft preview never answers 200.
//
// The board shows each link as a "Preview" button on the Ready for Testing
// card and at the top of Edit item. run-backlog-automation.js refuses to land
// a PH Website patch (by project, whatever the session says) unless it carries
// at least one working link, or previewNotApplicable: a one-sentence reason
// there is no post or page to preview (a snippet-only code change), which the
// card shows where the button would be. Both are pipeline fields: a browser
// never writes them (firestore.rules → itemPipelineFields).
//
// ROUTINE_INSTRUCTIONS.md → "PH Website builds: a preview link for every post
// or page changed" is how a session makes them; REQUIREMENTS.md → "Preview
// links on PH Website tickets" is the spec.

const PH_WEBSITE_PROJECT_ID = "ezm0maxN6hmtogaW5M2P";
const PREVIEW_HOST_RE = /(^|\.)personalisationhub\.com$/i;
const PREVIEW_KINDS = ["post", "page"];
const MAX_LINKS = 20;
const MAX_LABEL = 120;
// A reason has to say something: "n/a" or "none" is not one.
const MIN_REASON_WORDS = 4;

function isPhWebsiteItem(item) {
  return !!item && item.projectId === PH_WEBSITE_PROJECT_ID;
}

// An https link on personalisationhub.com (or a subdomain, e.g. a staging
// copy), or "" — never javascript:, never another site.
function previewHref(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  let u;
  try { u = new URL(raw.trim()); } catch { return ""; }
  if (u.protocol !== "https:" || u.username || u.password) return "";
  if (!PREVIEW_HOST_RE.test(u.hostname)) return "";
  return u.href;
}

// The card's links as the board shows them: valid ones only, at most 20.
function previewLinksOf(item) {
  const raw = item && Array.isArray(item.previewLinks) ? item.previewLinks : [];
  const out = [];
  for (const l of raw) {
    if (!l || typeof l !== "object") continue;
    const url = previewHref(l.url);
    if (!url) continue;
    const kind = PREVIEW_KINDS.includes(l.kind) ? l.kind : "page";
    const label = (typeof l.label === "string" && l.label.trim() ? l.label.trim() : (kind === "post" ? "Blog post" : "Page")).slice(0, MAX_LABEL);
    const httpStatus = Number(l.httpStatus) || null;
    out.push({
      label, url, kind, httpStatus,
      working: httpStatus === 200,
      verifiedVia: typeof l.verifiedVia === "string" ? l.verifiedVia.slice(0, 60) : null,
      checkedAt: l.checkedAt || null,
      sourceId: l.sourceId != null && /^\d+$/.test(String(l.sourceId)) ? Number(l.sourceId) : null,
    });
    if (out.length >= MAX_LINKS) break;
  }
  return out;
}

function workingPreviewLinks(item) {
  return previewLinksOf(item).filter((l) => l.working);
}

function previewNotApplicableReason(item) {
  const r = item && typeof item.previewNotApplicable === "string" ? item.previewNotApplicable.trim() : "";
  return r.split(/\s+/).filter(Boolean).length >= MIN_REASON_WORDS ? r.slice(0, 300) : "";
}

// null when the patch may land; otherwise { why } for the card's note.
function previewLinkRefusal(item) {
  if (!isPhWebsiteItem(item)) return null;
  if (workingPreviewLinks(item).length) return null;
  if (previewNotApplicableReason(item)) return null;
  const links = previewLinksOf(item);
  const detail = links.length
    ? `It carries ${links.length} preview link${links.length === 1 ? "" : "s"}, none checked as working (httpStatus 200).`
    : "It carries no preview link.";
  return {
    why: `Not built: a PH Website ticket needs at least one working preview link before it goes to Ready for Testing. ${detail} ` +
      `The build session publishes each post or page changed as a WordPress draft, checks it and hands back previewLinks in the same PATCH as its patch, ` +
      `or sets previewNotApplicable with the reason there is nothing to preview (ROUTINE_INSTRUCTIONS.md → "PH Website builds: a preview link for every post or page changed").`,
  };
}

module.exports = {
  PH_WEBSITE_PROJECT_ID,
  PREVIEW_KINDS,
  isPhWebsiteItem,
  previewHref,
  previewLinksOf,
  workingPreviewLinks,
  previewNotApplicableReason,
  previewLinkRefusal,
};
