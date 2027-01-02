// Promote › Conversion Funnel › Search & AI visibility, as the page shows it (ticket
// fNGyjYNDMveisTEYYA2Z): each vendor's colour and marker, the score of a question, the rows of the
// question grid, the category cards, how old the last check is, and where the labels at the ends of
// a chart's lines go. Pure functions only (no DOM, no Firestore). What is counted, who is compared
// and the target to beat stay in visibility-core.js, which the MCP tools share; nothing here
// changes a figure they return. test/visibility-view-core.test.mjs drives them directly.
import {
  VENDORS, VENDOR_SPELLINGS, VIS_FOCUS_GROUPS, answerNotShown, industryLabel, isFocusGroup, isValidDate, isAiRow, isNotShown, hasFigures, isTop10, RANK_MAX, namesCompetitor, rankVendors, rankText, answerText, vendorKey, vendorNames, sydneyDayOf, addDays, PERIOD_DAYS, routeLabel, ANSWER_SURFACE,
} from "./visibility-core.js";

// ── Colours ─────────────────────────────────────────────────────────────────
// Personalisation Hub is always the brand teal. Every other vendor has one slot: a colour and a
// marker no other vendor has, the same on every tab, chart, legend and grid. The fixed competitors'
// slots are set here by key; a vendor added from the data takes the next slot in the order vendors
// first came up, over all categories together, so a later run only ever adds slots at the end.
export const PH = { key: "ph", name: "Personalisation Hub", colour: "#169bc2", marker: "disc" };
export const FIXED_SLOTS = ["broadsign", "onq", "fusion", "engagis", "dynamicyield", "emarsys", "moengage", "salesforce"];
// Fixed competitors added once vendors from the data had taken the slots after those eight (ticket
// VzZ2ZMXR3sqXVW71f6Ic): each keeps a slot further on, which the data skips, so nobody's colour moved.
export const LATER_SLOTS = { qminder: 29, qmatic: 30, waitwhile: 31, booxi: 32, qudini: 33 };
// The first eight pass the dataviz checks against each other and the teal, for normal and
// colour-blind vision; the rest are each as far as possible from every colour before them. All are
// 3:1 or more on white; dark mode mixes them with white (.vis-c in css/apple.css).
export const PALETTE = [
  "#d62828", "#1100ff", "#999933", "#007755", "#ff4499", "#005599", "#9944cc", "#ff11ff",
  "#550000", "#330077", "#773366", "#444400", "#003344", "#6600cc", "#6688ff", "#aa5577", "#0022aa", "#990022", "#aa0088", "#776611", "#11aa66", "#6666aa",
  "#dd66cc", "#660088", "#668855", "#0055ee", "#554444", "#660044", "#bb77aa",
  "#48a800", "#8020f8", "#004830", "#604090", "#407000", // LATER_SLOTS: told apart from each other and the teal in normal and colour-blind vision
  "#333366", "#aa66dd", "#e87000", "#b08068", "#a04820", "#c000f8", "#008800", "#706068",
];
export const MARKERS = ["quad", "tri", "gem", "ex", "tridown", "cross", "spark", "hex", "home5", "bowtie"];
const FILLS = ["", "-o", "-h"]; // filled, hollow, half filled
const hex = (n) => Math.round(n * 255).toString(16).padStart(2, "0");
function hslHex(h, s, l) {
  const f = (n) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return `#${hex(f(0))}${hex(f(8))}${hex(f(4))}`;
}
// Slot i's colour. Past the palette, a new one each time: never one already given.
const grown = PALETTE.slice();
let turn = 0;
export function slotColour(i) {
  while (grown.length <= i) {
    const c = hslHex((turn * 137.508) % 360, 0.55 + 0.1 * (turn % 3), 0.28 + 0.05 * (turn % 4));
    turn += 1;
    if (!grown.includes(c) && c !== PH.colour) grown.push(c);
  }
  return grown[i];
}
// Slot i's marker: a shape, filled for the first ten slots, hollow for the next ten, then half filled.
export const slotMarker = (i) => `${MARKERS[i % MARKERS.length]}${FILLS[Math.floor(i / MARKERS.length) % FILLS.length]}`;
export const BARS_SHOWN = 5;
// Every vendor the page may draw -> {colour, marker, slot}: the fixed ones, then each one that was
// ever among a category's leading vendors, by the first run it was (checks: normalised rows).
export function vendorColours(checks) {
  const first = new Map();
  for (const slug of VIS_FOCUS_GROUPS) {
    const rows = checks.filter((r) => r.industry === slug && r.runDate);
    for (const d of [...new Set(rows.filter(isAnswer).map((r) => r.runDate))]) {
      for (const v of rankVendors(rows, d).vendors.slice(0, BARS_SHOWN)) if (!VENDORS[v.key] && !(first.get(v.key) <= d)) first.set(v.key, d);
    }
  }
  const added = [...first].sort((a, b) => (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : a[0] < b[0] ? -1 : 1)).map(([k]) => k);
  const out = new Map([[PH.key, { colour: PH.colour, marker: PH.marker, slot: -1 }]]);
  const put = (k, i) => out.set(k, { colour: slotColour(i), marker: slotMarker(i), slot: i });
  const kept = new Set(Object.values(LATER_SLOTS));
  let next = 0;
  for (const k of FIXED_SLOTS.concat(added)) { while (kept.has(next)) next++; put(k, next++); }
  for (const [k, i] of Object.entries(LATER_SLOTS)) put(k, i);
  return out;
}

// ── A question's score ──────────────────────────────────────────────────────
// From the question's latest run with an AI answer: 1 when an answer names the vendor, and 1 when one
// cites its website. The same for Personalisation Hub and every competitor, so they compare. Where
// personalisationhub.com ranks is stored for no competitor, so it is shown beside the result and never scored.
export const SCORE_HELP = "Score, 0 to 2, from the question's latest AI answers: 1 when an answer names the vendor, plus 1 when one cites its website. Ranking is recorded for Personalisation Hub only, so it is shown with its result and not scored. Nothing is estimated.";
// Google's AI answer only: another engine's answers are in its own head-to-head and trend, never in a score.
const isAnswer = isAiRow;
// "docs.broadsign.com" -> ["broadsign", "broadsigncom"]; "onqdigitalgroup.com.au" -> ["onqdigitalgroup", …].
function domainKeys(domain) {
  const p = String(domain || "").toLowerCase().split(".").filter(Boolean);
  if (p.length < 2) return [];
  const two = p.length > 2 && p[p.length - 1].length === 2 && ["com", "co", "net", "org"].includes(p[p.length - 2]);
  const at = p.length - (two ? 3 : 2);
  return [vendorKey(p[at]), vendorKey(p.slice(at).join(""))];
}
// A cited website is a vendor's when its name is exactly one the vendor goes by (at least four
// letters, so "onQ" alone never claims a site). Never a near match.
export function citesVendor(r, vendor) {
  const fixed = VENDORS[vendor.key];
  const names = new Set([vendor.name, ...(fixed ? fixed.aliases : []), ...(VENDOR_SPELLINGS[vendor.name] || [])].map(vendorKey).filter((k) => k.length >= 4));
  return r.citedSources.some((d) => domainKeys(d).some((k) => names.has(k)));
}
function scoresOf(rows, competitors) {
  const sources = rows.some((r) => r.citedSources.length > 0);
  const one = (named, cited) => ({ named, cited, score: Number(named) + Number(cited), sources });
  const out = { ph: one(rows.some((r) => r.named === true), rows.some((r) => r.cited === true)) };
  for (const k of competitors) out[k.key] = one(rows.some((r) => namesCompetitor(r, k)), rows.some((r) => citesVendor(r, k)));
  return out;
}
const bestOf = (scores, competitors) => Math.max(0, ...competitors.map((k) => scores[k.key].score));
// How Personalisation Hub's distance from the leader moved: "Closing", "Widening", "Lead growing"…; "" with nothing to compare.
export function gapTrend(gap, before) {
  if (gap == null || before == null) return "";
  if (gap === before) return "No change";
  if (gap < before) return gap > 0 ? "Closing" : before > 0 ? (gap === 0 ? "Now level" : "Now ahead") : "Lead growing";
  return gap > 0 ? "Widening" : gap === 0 ? "Now level" : "Lead shrinking";
}
// The direction a trend is coloured: 1 better, -1 worse, 0 neither.
export const trendSide = (gap, before) => (gap == null || before == null ? 0 : Math.sign(before - gap));

// ── The grid ────────────────────────────────────────────────────────────────
export const NOT_CHECKED = "Not checked";
// The last AI answer did not show after two loads: checked, with nothing to score. Who is winning and
// the scores stay those of the question's last answer that did show.
export const NOT_SHOWN_TEXT = "Not shown";
export const NOBODY = "none";
// One row per question of the focus groups (industries: buildVisibility's, with their competitors):
// the ones a competitor wins and Personalisation Hub is missing from first, then the other checked
// ones, then those not checked, each in question order.
export function gridRows(industries) {
  const rows = [];
  for (const g of industries) {
    if (!isFocusGroup(g.slug)) continue;
    const comps = g.competitors;
    for (const q of g.questionRows) {
      const ai = q.history.filter(isAnswer); // newest first
      const dates = [...new Set(ai.map((r) => r.runDate))];
      const at = (d) => scoresOf(ai.filter((r) => r.runDate === d), comps);
      const scores = dates.length ? at(dates[0]) : null, before = dates.length > 1 ? at(dates[1]) : null;
      const gap = (s) => (s ? bestOf(s, comps) - s.ph.score : null);
      const top = scores ? Math.max(scores.ph.score, bestOf(scores, comps)) : 0;
      const winners = !scores || !top ? [] : [PH, ...comps].filter((k) => scores[k.key].score === top).map(({ key, name }) => ({ key, name }));
      const ranks = q.latest.map((r) => r.siteRank).filter((r) => r != null), placed = ranks.filter((r) => typeof r === "number");
      const siteRank = placed.length ? Math.min(...placed) : ranks.length ? "none" : null;
      const hidden = answerNotShown(q.history), none = hidden ? NOT_SHOWN_TEXT : NOT_CHECKED;
      const result = scores ? { named: scores.ph.named, cited: scores.ph.cited, siteRank } : { named: null, cited: null, siteRank };
      rows.push({
        id: q.id, question: q.text, industry: g.slug, sector: industryLabel(g.slug), active: q.active, location: q.location, confirm: q.confirm || "", source: q.source || "",
        latest: q.latest, history: q.history, scores, tracked: comps.map((k) => k.key),
        winners, winner: !scores ? none : !winners.length ? "No one named" : winners.length > 1 ? `Tied: ${vendorNames(winners)}` : winners[0].name,
        losing: Boolean(scores) && !scores.ph.named && comps.some((k) => scores[k.key].named),
        notShown: hidden, none,
        ph: hidden ? NOT_SHOWN_TEXT : scores ? answerText(result) : NOT_CHECKED, rank: siteRank == null ? "" : rankText(result), siteRank,
        phState: hidden ? "not-shown" : !scores ? "unchecked" : scores.ph.named ? "named" : "absent",
        gap: gap(scores), previousGap: gap(before), trend: gapTrend(gap(scores), gap(before)),
        answerDate: dates[0] || "", lastChecked: q.lastChecked,
      });
    }
  }
  const place = (r) => (r.losing ? 0 : r.scores ? 1 : r.lastChecked ? 2 : 3);
  return rows.map((r, i) => ({ r, i })).sort((a, b) => place(a.r) - place(b.r) || a.i - b.i).map((x) => x.r);
}
// The competitor columns: every category's competitors, each once, the fixed ones first:
// [{key, name, source, groups: [slug]}].
export function gridVendors(industries) {
  const by = new Map();
  for (const g of industries) for (const k of g.competitors) {
    const cur = by.get(k.key) || { key: k.key, name: k.name, source: k.source, groups: [] };
    cur.groups.push(g.slug);
    by.set(k.key, cur);
  }
  return [...by.values()].map((v, i) => ({ v, i })).sort((a, b) => (a.v.source === "data") - (b.v.source === "data") || a.i - b.i).map((x) => x.v);
}
// AG Grid's comparator for a value a row may not have (null): those rows stay last either way round.
export function nullsLast(a, b, _na, _nb, descending) {
  if (a == null && b == null) return 0;
  if (a == null) return descending ? -1 : 1;
  if (b == null) return descending ? 1 : -1;
  return a < b ? -1 : a > b ? 1 : 0;
}
// A row's Personalisation Hub result as a number to sort by: its score, then the better search rank (page 2 after every top 10 place). null: never checked.
export function phSort(r) {
  if (!r.scores && r.siteRank == null) return null;
  return (r.scores ? r.scores.ph.score * 100 : 0) + (isTop10(r.siteRank) ? 11 - r.siteRank : typeof r.siteRank === "number" ? (RANK_MAX + 1 - r.siteRank) / 20 : 0);
}

// ── The summary ─────────────────────────────────────────────────────────────
// The leading vendors of a category beside Personalisation Hub, best first, over the runs its target
// to beat covers: [{key, name, n, of, share}]. Personalisation Hub comes after a vendor it ties with.
export function rankedBars(g) {
  const t = g.targetToBeat;
  if (!t) return [];
  return g.ranking.vendors.slice(0, BARS_SHOWN).concat([{ key: PH.key, name: PH.name, ...t.ph }]).map((v, i) => ({ v, i })).sort((a, b) => b.v.n - a.v.n || a.i - b.i).map((x) => x.v);
}
export const STALE_DAYS = 7;
// Today in Sydney, as run dates are, wherever the page is read.
export const todaySydney = (now = new Date()) => sydneyDayOf(now);
export const daysBetween = (from, to) => (isValidDate(from) && isValidDate(to) ? Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) : null);
// The last check over the focus groups: {date, days, stale, unchecked (active questions never
// checked on Google), groups: [{slug, name, date, days, stale, unchecked}]}. stale: more than STALE_DAYS days
// old. A run that reached only other AI engines is not a check (that run counts as missed); one in which Google's AI answer did not show is. With a fresh date, behind names the categories whose own last check is stale.
export function checkStatus(industries, today = todaySydney()) {
  const groups = industries.map((g) => {
    const hidden = g.questionRows.flatMap((q) => q.history.filter(isNotShown).map((r) => r.runDate));
    const date = g.runs.filter(hasFigures).map((r) => r.date).concat(hidden).sort().pop() || "";
    const days = date ? daysBetween(date, today) : null;
    return { slug: g.slug, name: g.name, date, days, stale: days != null && days > STALE_DAYS, unchecked: g.uncheckedCount };
  });
  const date = groups.map((g) => g.date).sort().pop() || "";
  const days = date ? daysBetween(date, today) : null, stale = days != null && days > STALE_DAYS;
  return { date, days, stale, unchecked: groups.reduce((n, g) => n + g.unchecked, 0), groups, behind: stale ? [] : groups.filter((g) => g.stale) };
}

// ── The AI engines ──────────────────────────────────────────────────────────
// "ChatGPT · API": an engine as a chip and a heading name it. Google's AI answer is read one way only.
export const engineTitle = (e) => (e.surface === ANSWER_SURFACE || !e.route ? e.name : `${e.name} · ${routeLabel(e.route)}`);
// The engines a person can choose for the detail: Google's AI answer and every one with answers.
export const engineChoices = (engines) => engines.filter((e) => e.surface === ANSWER_SURFACE || e.latestRun);
// An engine the check reads that has no answers in the latest check, but had some before: the day of its last ones, else "".
export const engineSilentSince = (e, latestCheck) => (e.route === "api" && e.latestRun && e.latestRun < latestCheck ? e.latestRun : "");

// ── The line charts ─────────────────────────────────────────────────────────
// The line of a chart with a point per run: at each run, the average of the 7 days up to it, all answers
// counted together. points: [{date, n, of}], oldest first. With a run a week it goes through the points.
export function averageLine(points) {
  return points.map((p) => {
    const near = points.filter((x) => x.of && x.date <= p.date && x.date > addDays(p.date, -PERIOD_DAYS));
    const of = near.reduce((t, x) => t + x.of, 0);
    return { date: p.date, value: p.of ? Math.round((near.reduce((t, x) => t + x.n, 0) / of) * 1000) / 10 : null };
  });
}
// From this many runs on, a chart's points are drawn small behind their line.
export const DENSE_RUNS = 12;
// Where each line's label goes beside its last point, in pixels from the top of a plot of the given
// height: labels keep `gap` between them, in the order of the values (equal values keep their order).
export function endLabels(series, height, gap) {
  const list = series.filter((s) => s.last != null).map((s, i) => ({ key: s.key, y: height - (s.last / 100) * height, i })).sort((a, b) => a.y - b.y || a.i - b.i);
  let at = -Infinity;
  for (const l of list) { l.top = Math.max(l.y, at + gap); at = l.top; }
  at = height;
  for (const l of list.slice().reverse()) { l.top = Math.min(l.top, at); at = l.top - gap; }
  return new Map(list.map(({ key, y, top }) => [key, { y, top }]));
}
// Points of several lines on one spot: "date|value" -> the keys there, in series order, so their markers can sit side by side.
export function samePoints(series) {
  const by = new Map();
  for (const s of series) for (const p of s.points) if (p.value != null) { const k = `${p.date}|${p.value}`; by.set(k, (by.get(k) || []).concat([s.key])); }
  return by;
}
