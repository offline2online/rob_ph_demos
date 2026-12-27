"use strict";
// Cutting a complex ticket into slices that build at the same time (ticket
// Xu0eXkY1Sp4JhyoUiIsl, 27 Dec 2026). In the week to 27 Dec complex tickets took
// 2 h 20 min from Ready for Dev to Ready for Testing, most of it one session
// working through every build item in turn.
//
// This file only reads text: which lines are build items, which of them belong
// together, which need another one first, and what each slice then says. Whether
// a ticket is cut, and what is written to the board, is functions/ownership.js
// (planIntake), the one place a ticket is split. Deterministic, like the model
// classifier: no model call, so the same text is always cut the same way.
const { TO_COMPLETE, PLACEHOLDER } = require("./intake");

const MAX_SLICES = 6;   // a session each; more would mostly wait for one another to land
const MIN_ITEMS = 2;

const uniq = (xs) => [...new Set(xs)];
const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
const baseOf = (p) => p.replace(/\/+$/, "").split("/").pop();

// ── The build items ─────────────────────────────────────────────────────────

const ITEM_RE = /^\s{0,3}(\d{1,2})[.)]\s+\S/;
const FENCE_RE = /^\s*(?:```|~~~)/;
// The lines of a section, each with the item it belongs to (null: every item's).
// An item runs on through indented lines, bullets and a wrapped sentence; a new
// paragraph, or a new sentence at the margin, is about the whole ticket again.
//   → { lines: [{ text, item }], items: [{ number, text }] }
function readItems(text) {
  const lines = [], items = [];
  let cur = null, fenced = false, blank = false;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const fence = FENCE_RE.test(raw);
    const m = fenced || fence ? null : ITEM_RE.exec(raw);
    if (m) { items.push({ number: Number(m[1]), text: raw }); cur = items.length - 1; blank = false; lines.push({ text: raw, item: cur }); continue; }
    if (cur !== null && !fenced && raw.trim()) {
      const margin = /^\S/.test(raw) && !/^[-*•]\s/.test(raw) && !fence;
      const ended = /[.:;!?)`"”]\s*$/.test(items[cur].text);
      if ((margin && (blank || ended)) || /^\s{0,3}#{1,6}\s/.test(raw)) {
        cur = null;
        for (let k = lines.length - 1; k >= 0 && !lines[k].text.trim(); k--) lines[k].item = null; // the gap before it
      }
    }
    if (fence) fenced = !fenced;
    blank = !raw.trim();
    lines.push({ text: raw, item: cur });
    if (cur !== null && !blank) items[cur].text += `\n${raw}`;
  }
  return { lines, items };
}

// "item 2", "items 1 and 3", "items 1 to 3", "after 2." → item numbers
const NUMBERS = "\\d{1,2}(?:\\s*(?:,\\s*(?:and\\s+)?|and|or|&|to|-|–)\\s*\\d{1,2})*";
const REF_RE = new RegExp(`\\b(?:items?|points?|slices?)\\s+(${NUMBERS})\\b|\\b(?:after|needs?|depends\\s+on|builds?\\s+on)\\s+(${NUMBERS})(?=\\s*(?:[.,;:)]|$))`, "gim");
function refsIn(text) {
  const out = [];
  for (const m of String(text || "").matchAll(REF_RE)) {
    const said = m[1] || m[2];
    const n = said.match(/\d{1,2}/g).map(Number);
    if (/^\d+\s*(?:to|-|–)\s*\d+$/.test(said)) for (let i = n[0]; i <= n[1]; i++) out.push(i);
    else out.push(...n);
  }
  return uniq(out);
}

// ── Which items belong together, and which come first ───────────────────────

const SIDE_RE = /\.md$|(?:^|\/)(?:tests?|__tests__|e2e)\/|\.(?:test|spec)\.[a-z]+$/i;
const isSide = (p) => SIDE_RE.test(p); // a document or a test goes with the change it is about
const stem = (p) => baseOf(p).toLowerCase().replace(/\.(?:test|spec)(?=\.)/, "").replace(/\.[a-z]+$/, "");
const overlap = (a, b) => a === b || (a.endsWith("/") && b.startsWith(a)) || (b.endsWith("/") && a.startsWith(b));
const share = (a, b) => a.some((p) => b.some((q) => overlap(p, q)));
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const listed = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : String(xs[0]));

// Merge groups until none needs one that (through others) needs it back.
function settle(groups, needs) {
  for (;;) {
    const at = (i) => groups.findIndex((g) => g.includes(i));
    const next = groups.map((g, n) => uniq(g.flatMap((i) => needs[i]).map(at)).filter((x) => x !== n));
    const reach = (from) => { const seen = new Set(), todo = [...next[from]]; while (todo.length) { const x = todo.pop(); if (!seen.has(x)) { seen.add(x); todo.push(...next[x]); } } return seen; };
    const all = groups.map((_, n) => reach(n));
    const loop = groups.findIndex((_, n) => all[n].has(n));
    if (loop < 0) return { groups, next, reach: all };
    const ring = groups.map((_, n) => n).filter((n) => n === loop || (all[loop].has(n) && all[n].has(loop)));
    groups = [...groups.filter((_, n) => !ring.includes(n)), ring.flatMap((n) => groups[n])].map((g) => g.slice().sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
  }
}

// items: from readItems. pathsOf(text) → { changes, names }: the files a text
// changes and those it only points at. keysOf(text): the functions it names.
//   → { slices: [{ items: [index], paths, needs: [slice index] }] } or { whole: why }
function groupItems(items, { pathsOf, keysOf = () => [], common = "" }) {
  if (items.length < MIN_ITEMS) return { whole: "it has one build item" };
  const read = items.map((it) => ({ ...pathsOf(it.text), keys: keysOf(it.text) }));
  const code = read.some((r) => r.changes.some((p) => !isSide(p)));
  const main = read.map((r) => (code ? r.changes.filter((p) => !isSide(p)) : r.changes));
  // A file the text around the items names for a change is every item's.
  const forAll = pathsOf(common).changes.filter((p) => (!code || !isSide(p)) && !main.some((m) => share(m, [p])));
  if (forAll.length) return { whole: `every item changes ${clip(baseOf(forAll[0]), 40)}` };

  let groups = [];
  const joins = (a, b) => share(main[a], main[b]) || read[a].keys.some((k) => read[b].keys.includes(k));
  const known = items.map((_, i) => i).filter((i) => main[i].length);
  if (known.length < 2) {
    const key = read[0].keys.find((k) => read.every((r) => r.keys.includes(k)));
    if (key) return { whole: `every item changes ${clip(key.replace(/^fn:/, ""), 40)}` };
    const unnamed = items.filter((_, i) => !main[i].length).map((it) => it.number);
    return { whole: unnamed.length > 5 || unnamed.length === items.length ? "its items do not name the files they change" : `item${unnamed.length > 1 ? "s" : ""} ${listed(unnamed)} ${unnamed.length > 1 ? "do" : "does"} not name the files` };
  }
  for (const i of known) {
    const mine = groups.filter((g) => g.some((j) => joins(i, j)));
    groups = [...groups.filter((g) => !mine.includes(g)), [...mine.flat(), i]];
  }
  const numbers = items.map((it) => it.number);
  const unique = new Set(numbers).size === numbers.length;
  const refs = items.map((it, i) => (unique ? refsIn(it.text).map((n) => numbers.indexOf(n)).filter((j) => j >= 0 && j !== i) : []));
  // An item that names no file (or only a test or a document) goes with the slice it
  // shares a function with, whose file it tests, that it refers to, or that it follows.
  for (let i = 0; i < items.length; i++) {
    if (main[i].length) continue;
    const stems = read[i].changes.map(stem);
    const home = groups.find((g) => g.some((j) => joins(i, j)))
      || groups.find((g) => g.some((j) => main[j].some((p) => stems.includes(stem(p)))))
      || groups.find((g) => refs[i].some((j) => g.includes(j)))
      || groups.find((g) => g.includes(i - 1)) || groups[0];
    home.push(i);
  }
  groups = groups.map((g) => g.sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]);
  if (groups.length < 2) {
    const file = known.map((i) => main[i]).reduce((a, b) => a.filter((p) => b.some((q) => overlap(p, q))))[0];
    const key = read[known[0]].keys.find((k) => known.every((i) => read[i].keys.includes(k)));
    return { whole: file || key ? `every item changes ${clip(key ? key.replace(/^fn:/, "") : baseOf(file), 40)}` : "its items change the same files" };
  }
  // It needs an item it refers to, and one that changes a file it only points at.
  const needs = items.map((_, i) => uniq([...refs[i], ...items.map((_x, j) => j).filter((j) => j !== i && share(read[i].names, main[j]))]));
  let out = settle(groups, needs);
  while (out.groups.length > MAX_SLICES) {
    const [a, b] = out.groups.slice().sort((x, y) => x.length - y.length || y[0] - x[0]);
    out = settle([...out.groups.filter((g) => g !== a && g !== b), [...a, ...b].sort((x, y) => x - y)].sort((x, y) => x[0] - y[0]), needs);
  }
  if (out.groups.length < 2) return { whole: "its items need each other" };
  // Nothing would build at the same time: one session is quicker than a queue of them.
  const apart = out.groups.some((_, a) => out.groups.some((_x, b) => a !== b && !out.reach[a].has(b) && !out.reach[b].has(a)));
  if (!apart) return { whole: "each item needs the one before it" };
  return {
    slices: out.groups.map((g, n) => ({
      items: g, needs: out.next[n].slice().sort((x, y) => x - y),
      paths: uniq(g.flatMap((i) => read[i].changes)), main: uniq(g.flatMap((i) => main[i])), keys: uniq(g.flatMap((i) => read[i].keys)),
    })),
  };
}

// ── What each slice says ────────────────────────────────────────────────────

const tidy = (lines) => lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();

// The section with only these items in it. Every other line is about the whole
// ticket, so it stays in each slice, where it was written.
const outcomeFor = (lines, items) => tidy(lines.filter((l) => l.item === null || items.includes(l.item)).map((l) => l.text));

const STOP = new Set(["ticket", "slice", "slices", "there", "their", "which", "these", "those", "after", "before", "should", "would", "every", "shows", "check", "opens", "click", "still", "other", "where", "while", "about", "with", "that", "this", "then", "from", "when", "each", "same", "says", "open", "have", "into", "their", "them", "they"]);
const wordsOf = (s) => new Set((String(s).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []).filter((w) => !STOP.has(w)).map((w) => w.replace(/(?<=.{4})(?:ing|ed|es|s)$/, "")));

// Which slice a test step checks: the item it names, else the file or function,
// else the words it shares with one slice's items and no other's. Unsure → null.
function sliceForStep(step, slices, items, { pathsOf, keysOf = () => [] }) {
  const only = (score, min) => {
    const s = slices.map(score), top = Math.max(...s);
    return top >= min && s.filter((x) => x === top).length === 1 ? s.indexOf(top) : null;
  };
  const refs = refsIn(step);
  const byRef = refs.length ? uniq(refs.map((n) => slices.findIndex((s) => s.items.some((i) => items[i].number === n))).filter((n) => n >= 0)) : [];
  if (byRef.length === 1) return byRef[0];
  if (byRef.length > 1) return null; // it checks several slices together
  const p = pathsOf(step), paths = [...p.changes, ...p.names], keys = keysOf(step);
  if (paths.length || keys.length) {
    const hit = slices.map((s) => share(paths, s.paths) || keys.some((k) => s.keys.includes(k)));
    if (hit.filter(Boolean).length === 1) return hit.indexOf(true);
    if (hit.filter(Boolean).length > 1) return null;
  }
  const said = wordsOf(step);
  const own = slices.map((s) => wordsOf(s.items.map((i) => items[i].text).join(" ")));
  return only((_, n) => [...said].filter((w) => own[n].has(w) && own.filter((o) => o.has(w)).length === 1).length, 2);
}

const WHOLE_HEAD = "Checks of the whole request, once every slice is in Ready for Testing (not this slice's to prove):";
// The original's test steps, given out: [{ steps: [text], text }] per slice, in order.
// A step that belongs to no one slice stays on the first, which is the original
// ticket, as a plain list above its own steps: a numbered step is one its build proves.
function testStepsFor(section, slices, items, ctx) {
  const body = String(section || "").trim();
  const read = body && body !== TO_COMPLETE && body !== PLACEHOLDER ? readItems(body) : { lines: [], items: [] };
  const mine = slices.map(() => []), whole = [];
  for (const s of read.items) {
    const text = s.text.replace(/^\s{0,3}\d{1,2}[.)]\s+/, "").trim();
    const n = sliceForStep(text, slices, items, ctx);
    if (n === null) whole.push(text); else mine[n].push(text);
  }
  const around = tidy(read.lines.filter((l) => l.item === null).map((l) => l.text));
  return slices.map((_, n) => {
    const own = mine[n].map((t, k) => `${k + 1}. ${t}`).join("\n") || TO_COMPLETE;
    const rest = n === 0 && whole.length ? `${WHOLE_HEAD}\n${whole.map((t) => `- ${t.replace(/\n(?=\S)/g, "\n  ")}`).join("\n")}` : "";
    return [around, rest, own].filter(Boolean).join("\n\n");
  });
}

// A short name for a slice, from its first item: "backlog-tracker/x.js: add a field" stays readable.
function itemLabel(items, slice, max = 70) {
  const first = norm(items[slice.items[0]].text.split("\n")[0]).replace(/^\d{1,2}[.)]\s+/, "").replace(/\*\*|`/g, "");
  const sentence = first.split(/(?<=[^.\s]{2}[.;:])\s/)[0].replace(/[.;:]$/, "");
  return clip(sentence.length >= 12 ? sentence : first, max);
}

module.exports = { MAX_SLICES, MIN_ITEMS, WHOLE_HEAD, readItems, refsIn, groupItems, outcomeFor, sliceForStep, testStepsFor, itemLabel, listed, isSide };
