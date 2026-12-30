// The slices of one complex ticket on the board (ticket Xu0eXkY1Sp4JhyoUiIsl): the head of
// the bracket around them, with their one time, and each card's "Slice 2 of 5" chip. Which
// tickets are slices is backlogItems.sliceGroup (functions/ownership.js → planSlices).
// Plain ESM, no DOM, no Firebase: test/slice-view.test.mjs.
import { sliceFlow, TARGET_MINUTES } from "./flow-metrics.js";
import { formatMinutes } from "./rework-log.js";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = '<span class="material-symbols-outlined card-group-icon" aria-hidden="true">call_split</span>';
const COLUMN = { backlog: "Backlog", "ready-for-testing": "Ready for Testing", "ready-to-publish": "Approved for Deployment", "published-live": "Merged to Main (Live)", archived: "Archived" };

export const sliceGroupId = (item) => (item && item.sliceGroup && item.sliceGroup.id) || null;
// The group's slices in their order, of the tickets the page holds.
export const slicesOf = (id, items) => (items || []).filter((i) => sliceGroupId(i) === id).sort((a, b) => a.sliceGroup.slice - b.sliceGroup.slice);

// "38 min", "12 min so far", or "" before anyone sends it to build.
export function sliceTimeText(members, now = Date.now()) {
  const f = sliceFlow(members, now);
  if (f.buildMs != null) return formatMinutes(f.buildMs / 60000);
  return f.soFarMs == null ? "" : `${formatMinutes(f.soFarMs / 60000)} so far`;
}
const linesOf = (members) => members.map((i) => `${i.sliceGroup.slice}. ${i.title || "Untitled"}: ${COLUMN[i.status || "backlog"] || i.status}`).join("\n");

export function sliceGroupHeadHTML(members, now = Date.now()) {
  const f = sliceFlow(members, now), time = sliceTimeText(members, now);
  const ms = f.buildMs != null ? f.buildMs : f.soFarMs, over = ms != null && ms > TARGET_MINUTES * 60000;
  const title = members[0].sliceGroup.title || members[0].title || "Ticket";
  const hover = `One ticket, built as ${members.length} slices.${time ? ` ${time.replace(" so far", "")} from Ready for Dev ${f.buildMs != null ? "to the last slice in Ready for Testing" : "so far"}.` : ""}\n${linesOf(members)}`;
  return `<div class="card-group-head card-group-head-slices" title="${esc(hover)}">${icon}<span class="card-group-label">${members.length} slices &middot; ${esc(title)}</span>${time ? `<span class="card-group-count"${over ? ' data-level="alert"' : ""}>${esc(time)}</span>` : ""}</div>`;
}
export function sliceChipHTML(item) {
  if (!sliceGroupId(item)) return "";
  const { slice, of, title } = item.sliceGroup;
  return `<span class="order-chip order-chip-slice" title="${esc(`Part of "${title || "a larger ticket"}". Sending one slice to build sends the others too.`)}"><span class="material-symbols-outlined" aria-hidden="true">call_split</span><span class="order-chip-label">Slice ${esc(slice)} of ${esc(of)}</span></span>`;
}
