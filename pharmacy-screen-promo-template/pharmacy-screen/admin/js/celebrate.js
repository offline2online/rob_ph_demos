// Promo Performance celebrations (REQUIREMENTS.md item 40, docs/USER-GUIDE.md → "Celebrations and records"): a
// small "+1" that floats up beside a row's counts and a short burst of confetti on every Log an enquiry / Log a sale
// tap, and a bigger burst with a record. Both are decoration only: aria-hidden, pointer-events none, removed after
// about 2 seconds, and never in the way of the next tap. With prefers-reduced-motion nothing moves and nothing is
// added: the count simply changes. Nothing is position: fixed (the editor is iframed into Personalisation Hub): the
// confetti falls inside the page's own frame (`host`, which is position: relative).

const COLOURS = ['#169bc2', '#e8833a', '#6b4fbb', '#2e9e5b', '#ffd666', '#c2185b'];
const LIFE_MS = 2000;

/** Whether the viewer asked for reduced motion (then no "+1" and no confetti). */
export function reducedMotion() {
  try { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch { return false; }
}

/** A "+1" floating up from the top right of `anchor` (a row's counts, which is position: relative). */
export function plusOne(anchor) {
  if (!anchor || reducedMotion()) return null;
  const s = document.createElement('span');
  s.className = 'pf-plus';
  s.setAttribute('aria-hidden', 'true');
  s.textContent = '+1';
  anchor.appendChild(s);
  setTimeout(() => s.remove(), 1200);
  return s;
}

/**
 * Confetti falling from the top of `host` (`big` for a record: more pieces, falling further). The pieces sit in one
 * layer that ignores the pointer and is removed after LIFE_MS; a new burst replaces one still falling.
 */
export function confetti(host, { big = false } = {}) {
  if (!host || reducedMotion()) return null;
  const old = host.querySelector(':scope > .pf-confetti');
  if (old) old.remove();
  const layer = document.createElement('div');
  layer.className = 'pf-confetti' + (big ? ' big' : '');
  layer.setAttribute('aria-hidden', 'true');
  const n = big ? 72 : 28;
  let html = '';
  for (let i = 0; i < n; i++) {
    const left = (i * 37 + (big ? 11 : 0)) % 100;
    const w = 6 + (i % 3) * 2, h = 10 + (i % 4) * 2;
    const dur = (big ? 1.5 : 1.1) + (i % 5) * 0.12;
    const delay = (i % 7) * 0.05;
    html += `<i style="left:${left}%;width:${w}px;height:${h}px;background:${COLOURS[i % COLOURS.length]};animation-duration:${dur.toFixed(2)}s;animation-delay:${delay.toFixed(2)}s"></i>`;
  }
  layer.innerHTML = html;
  host.appendChild(layer);
  setTimeout(() => layer.remove(), LIFE_MS);
  return layer;
}

/** A record's banner text: {title, text}. `r` is a record from the tap's answer ({name, period, count, best}). */
export function recordText(r) {
  const week = r.period === 'week';
  return {
    title: `New ${week ? 'weekly' : 'daily'} record for ${r.name}!`,
    text: `${r.count} sale${r.count === 1 ? '' : 's'} ${week ? 'this week' : 'today'}, beating your best ${week ? 'week' : 'day'} of ${r.best}.`,
  };
}

/** The streak badge's words: "Logged N days in a row" ("1 day" for one). */
export function streakText(days) {
  return `Logged ${days} day${days === 1 ? '' : 's'} in a row`;
}
