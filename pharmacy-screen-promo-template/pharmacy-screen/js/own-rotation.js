// promo=own, the one standing campaign that plays the templates a location launched itself (REQUIREMENTS.md item 50):
// which of them can play now, and whose turn it is. Chosen on the device from the published config (config.own:
// [{id, orientations, design, schedules?}], in the order launched) with the shared schedule evaluator, so it works
// offline. Pure functions but for the storage they are handed; js/player.js decides when a play counts.
//
// The turns are kept in localStorage, one list per device and orientation: template ids, the one played longest ago
// first. A player that loads the page again for every play therefore still moves on. The next play is the template that
// has never played, else the one that has waited longest, so one coming back into its schedule or newly launched takes
// its place without starting the others again.

import { evaluateSchedules } from './schedule.js';

export const OWN_PROMO = 'own';
const PREFIX = 'pharmacy-screen:own:';

const usable = (t) => !!t && typeof t === 'object' && typeof t.id === 'string' && !!t.design && typeof t.design === 'object' && Array.isArray(t.orientations);

/** The launched templates for this way up, whatever their schedules say. */
export const ownFor = (own, orientation) => (Array.isArray(own) ? own : []).filter((t) => usable(t) && t.orientations.includes(orientation));

/** Those that can play at `at`: with no schedules, always. */
export const ownLive = (own, orientation, store, at) => ownFor(own, orientation).filter((t) => evaluateSchedules(t.schedules, store, at).state === 'live');

/** Whose turn it is among `live`; null when there is none. `played`: the ids, longest ago first; null when this device
 *  cannot remember them, and then any of them, so that over many plays each gets its share. */
export function nextOwn(live, played, random = Math.random) {
  if (!live.length) return null;
  if (!played) return live[Math.min(live.length - 1, Math.floor(random() * live.length))];
  return live.reduce((best, t) => (played.indexOf(t.id) < played.indexOf(best.id) ? t : best));
}

/** `played` with `id` played now. Templates no longer launched are forgotten. */
export const playedNow = (played, id, own) => [...(played || []).filter((x) => x !== id && (own || []).some((t) => t && t.id === x)), id];

/** The turns on this device: {list, save(list)}. list is null when they cannot be kept. */
export function ownTurns(storage, device, orientation) {
  const key = `${PREFIX}${orientation}:${device}`;
  let list = null;
  try {
    const saved = storage.getItem(key);
    storage.setItem(key, saved || '[]'); // full or blocked storage shows here, not after a turn was lost
    list = [];
    const v = JSON.parse(saved || '[]');
    if (Array.isArray(v)) list = v.filter((x) => typeof x === 'string');
  } catch (e) { /* none, blocked, full (list stays null), or unreadable (starts again) */ }
  return {
    list,
    save(next) { this.list = next; try { storage.setItem(key, JSON.stringify(next)); } catch (e) { /* this page still remembers them */ } },
  };
}

/** The address of the image a template shows in this orientation (the other way up's when it has none of its own). */
export function ownImage(t, orientation) {
  const images = (t.design && t.design.images) || {}, im = images[orientation] || images[orientation === 'landscape' ? 'portrait' : 'landscape'];
  return (im && im.url) || '';
}
