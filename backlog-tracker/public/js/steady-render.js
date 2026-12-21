// Redrawing a long live page without moving it under the reader (ticket D1yPy48nwj1rIV2ztzly).
// Promote › Conversion Funnel redraws from about ten live listeners. Each one used to replace
// every section's HTML, changed or not, even mid-scroll: on a phone the page jumped when a
// section above the reader changed height, sideways-scrolled tables sprang back to their first
// column, and the scroll stuttered while the page was laid out again. So:
//   setHtml    writes a section only when its HTML changed, and keeps its sideways scrolls;
//   whenStill  holds a redraw caused by new data until the finger is up and the scroll has stopped;
//   keepPlace  puts what the reader is looking at back where it was after a redraw.
// What a person does (a filter, a sort, a tab) still redraws at once, through keepPlace.
const STILL_MS = 180; // no scroll event for this long: the scroll, its momentum included, is over
const HELD_MS = 1000; // a finger resting on the screen: long enough to be reading, not scrolling

// markAttrs: data attributes that name a row across redraws, beside every element's id.
// skip: overlays, whose position says nothing about the page's.
export function createSteadyRender({ page, markAttrs = [], scrollers = "", skip = "" }) {
  const written = new WeakMap(); // element -> the HTML setHtml last gave it
  const waiting = new Map(); // key -> redraw held back
  let lastMove = -Infinity, touching = false, timer = 0, depth = 0, listening = false;

  const busyFor = () => Math.max(0, lastMove + (touching ? HELD_MS : STILL_MS) - performance.now());
  const onMove = () => { lastMove = performance.now(); };
  const onTouch = (ev) => { touching = ev.touches.length > 0; onMove(); };
  const TOUCH = ["touchstart", "touchmove", "touchend", "touchcancel"];

  function start() {
    if (listening) return;
    listening = true;
    // Listening only (passive): nothing here can delay or stop a scroll or a tap. Capture, so a
    // table scrolled sideways counts too.
    window.addEventListener("scroll", onMove, { capture: true, passive: true });
    for (const t of TOUCH) window.addEventListener(t, onTouch, { capture: true, passive: true });
  }
  function stop() {
    listening = false;
    touching = false;
    window.removeEventListener("scroll", onMove, { capture: true });
    for (const t of TOUCH) window.removeEventListener(t, onTouch, { capture: true });
    clearTimeout(timer);
    timer = 0;
    waiting.clear();
  }

  function flush() {
    timer = 0;
    const wait = busyFor();
    if (wait > 0) { timer = setTimeout(flush, wait + 1); return; }
    const draws = [...waiting.values()];
    waiting.clear();
    keepPlace(() => draws.forEach((draw) => draw()));
  }
  function whenStill(key, draw) {
    if (busyFor() === 0) { keepPlace(draw); return; }
    waiting.set(key, draw);
    if (!timer) timer = setTimeout(flush, busyFor() + 1);
  }

  const MARKS = ["[id]", ...markAttrs.map((a) => `[${a}]`)].join(",");
  function selectorOf(el) {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const a = markAttrs.find((n) => el.hasAttribute(n));
    return `[${a}="${CSS.escape(el.getAttribute(a))}"]`;
  }
  // What sits at or just above the top of the visible page, nearest first.
  function marksAtTop() {
    const bar = document.querySelector(".topbar");
    const line = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
    const marks = [];
    for (const el of page.querySelectorAll(MARKS)) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.top <= line && !(skip && el.closest(skip))) marks.push({ sel: selectorOf(el), top: r.top });
    }
    return marks.sort((a, b) => b.top - a.top);
  }
  function keepPlace(draw) {
    if (depth > 0 || page.hidden || window.scrollY <= 0) { draw(); return; }
    const marks = marksAtTop();
    depth += 1;
    try { draw(); } finally { depth -= 1; }
    for (const m of marks) {
      const el = page.querySelector(m.sel);
      const r = el && el.getBoundingClientRect();
      if (!r || r.height === 0) continue; // gone after the redraw: the next one up
      const moved = r.top - m.top;
      if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: "instant" });
      return;
    }
  }

  // A scroller's name across redraws: its table's label, or its own, and which one of that name.
  function eachScroller(el, fn) {
    const seen = new Map();
    for (const s of el.querySelectorAll(scrollers)) {
      const named = s.querySelector("table") || s;
      const name = named.getAttribute("aria-labelledby") || named.getAttribute("aria-label") || "";
      const n = seen.get(name) || 0;
      seen.set(name, n + 1);
      fn(s, `${name}|${n}`);
    }
  }
  // True when it wrote. Only for elements nothing else writes HTML to.
  function setHtml(el, html) {
    if (written.get(el) === html) return false;
    const lefts = new Map();
    if (scrollers) eachScroller(el, (s, key) => { if (s.scrollLeft > 0) lefts.set(key, s.scrollLeft); });
    el.innerHTML = html;
    written.set(el, html);
    if (lefts.size) eachScroller(el, (s, key) => { if (lefts.has(key)) s.scrollLeft = lefts.get(key); });
    return true;
  }

  return { start, stop, whenStill, keepPlace, setHtml };
}
