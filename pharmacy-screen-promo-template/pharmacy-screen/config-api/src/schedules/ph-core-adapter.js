"use strict";

// The ONLY place that knows how Personalisation Hub Core writes a schedule.
//
// Nothing here is PH Core's API. PH Core's field names, value names and full list of repeat options are not in the
// documents this was built from, so a record uses the labels a person sees in the product: the help article "Schedule a
// campaign" (Campaigns → Scheduling). Labels that article shows: Name, Touch Point, Playlist(s), Mode, Start Time,
// Repeat Option. Everything else is a placeholder until PH Core confirms it (docs/SCHEDULE-CONTRACT.md → "To confirm
// with PH Core"). When it does, change this file only: the contract, the editor and the evaluator stay as they are.

const MODE_LABELS = { "all-day": "All day", "time-range": "Specific time range", "opening-hours": "Store opening hours" };
const REPEAT_LABELS = { none: "Does not repeat", daily: "Daily", weekdays: "Weekdays", weekends: "Weekends", weekly: "Weekly" };
const invert = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const MODES_BY_LABEL = invert(MODE_LABELS);
const REPEATS_BY_LABEL = invert(REPEAT_LABELS);

const joined = (p) => `${p.date} ${p.time}`;
const split = (v) => {
  const [date, time] = String(v).split(" ");
  return { date, time };
};

/** A contract schedule → PH Core's record. */
function toPhCore(s) {
  return {
    "Schedule ID": s.id,
    Name: s.name,
    "Touch Point": s.touchPoint,
    "Playlist(s)": [...s.playlists],
    Mode: MODE_LABELS[s.mode],
    "Time Range": s.timeRange ? `${s.timeRange.from} - ${s.timeRange.to}` : null,
    "Start Time": joined(s.start),
    "End Time": joined(s.end),
    "Repeat Option": REPEAT_LABELS[s.repeat],
    Version: s.version,
    Created: s.createdAt,
    Updated: s.updatedAt,
  };
}

/** PH Core's record → a contract schedule. A mode or repeat this app does not know is an error, never a guess. */
function fromPhCore(r) {
  const mode = MODES_BY_LABEL[r.Mode], repeat = REPEATS_BY_LABEL[r["Repeat Option"]];
  if (!mode) throw new Error(`ph-core-adapter: unknown Mode ${JSON.stringify(r.Mode)}`);
  if (!repeat) throw new Error(`ph-core-adapter: unknown Repeat Option ${JSON.stringify(r["Repeat Option"])}`);
  const range = r["Time Range"] ? String(r["Time Range"]).split(" - ") : null;
  return {
    id: r["Schedule ID"],
    name: r.Name,
    touchPoint: r["Touch Point"] || null,
    playlists: [...(r["Playlist(s)"] || [])],
    mode,
    timeRange: range ? { from: range[0], to: range[1] } : null,
    start: split(r["Start Time"]),
    end: split(r["End Time"]),
    repeat,
    version: r.Version,
    createdAt: r.Created,
    updatedAt: r.Updated,
  };
}

module.exports = { toPhCore, fromPhCore, MODE_LABELS, REPEAT_LABELS };
