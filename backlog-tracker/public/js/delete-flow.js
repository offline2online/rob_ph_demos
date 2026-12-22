// Every delete and remove control in the console works the same way (HYNXQVbh0YKAHkSxXGfZ):
// it answers the press at once, shows "Deleting…" until the server has really done it, then the
// item goes; if the server refuses or can't be reached, the item stays and the reason is shown.
//
//   ticketDeleteRefusal  why a ticket can't be deleted, in plain words (null when it can)
//   describeDeleteError  a failed delete in plain words
//   createDeleteFlow     run(): the working state, the status line, the error, no double delete
//   createReleaseGate    holds a redraw while the pointer is down, so the press keeps its button
//
// A delete is sent as a transaction by its caller, never deleteDoc(): the SDK hides a document
// from its listeners the moment deleteDoc() is called, before the server has answered, and with
// no connection keeps the delete in a queue and sends it much later. A transaction changes
// nothing on screen until the server has committed it, and fails when it can't be reached.
export const SLOW_MS = 5000;
const DONE_MS = 2600;

const named = (item) => `"${String((item && item.title) || "This ticket").slice(0, 120)}"`;

// ctx: { building, email, isAdmin }. Returns { text, archive } or null. `archive` is true only
// where Archive really works: never while a build is under way (its patch would still land on the
// archived ticket) and never on someone else's ticket (firestore.rules refuses that too).
export function ticketDeleteRefusal(item, { building = false, email = "", isAdmin = false } = {}) {
  if (!item) return null;
  const t = named(item);
  const status = item.status || "backlog";
  if (status === "backlog") {
    if (building || item.patchReady === true) return { text: `${t} is being built, so it can't be deleted now. Wait for the build to finish, then delete or archive it.`, archive: false };
    const me = String(email || "").trim().toLowerCase();
    const owners = [item.ownerEmail, item.boardOwnerEmail].map((x) => String(x || "").trim().toLowerCase()).filter(Boolean);
    if (!isAdmin && !owners.includes(me)) return { text: `${t} belongs to ${owners[0] || "someone else"}, so only they or an admin can delete it.`, archive: false };
    return null;
  }
  if (status === "published-live") {
    return item.revertReady
      ? { text: `${t} is being reverted, so it can't be deleted.`, archive: false }
      : { text: `${t} has shipped, so it is kept as a record and can't be deleted. You can archive it instead: it leaves the board and can be restored.`, archive: true };
  }
  if (status === "archived") return { text: `${t} is already archived and is kept as a record, so it can't be deleted.`, archive: false };
  return { text: `${t} is on a release, so it can't be deleted. To take it off, move it back to Ready for Testing if it is approved, then use Failed testing: that sends it to Backlog, where it can be deleted.`, archive: false };
}

// kept: what is still true after the failure ("Nothing was removed" for a Remove).
export function describeDeleteError(err, kept = "Nothing was deleted") {
  const code = String((err && err.code) || "").replace(/^(firestore|storage)\//, "");
  if (code === "permission-denied" || code === "unauthorized") return `You don't have permission to do this, or it changed while you were looking at it. ${kept}.`;
  // A fetch that never reached the server is a TypeError; Storage gives up with retry-limit-exceeded.
  if (["unavailable", "deadline-exceeded", "offline", "retry-limit-exceeded"].includes(code) || (err instanceof TypeError && /fetch|network|load failed/i.test(err.message))) return `The console couldn't reach the server. ${kept}. Check your connection and try again.`;
  return `${kept}: ${(err && err.message) || String(err)}`;
}
export const isOffline = () => typeof navigator !== "undefined" && navigator.onLine === false;
export const offlineError = () => Object.assign(new Error("offline"), { code: "offline" });

// alert(message, { title }) shows an error; host is where the status line goes.
export function createDeleteFlow({ alert, host = document.body, slowMs = SLOW_MS }) {
  const running = new Set();
  let el = null, hideTimer = 0;
  function say(text, { busy = false } = {}) {
    if (!el || !el.isConnected) {
      el = document.createElement("div");
      el.id = "delete-status";
      el.className = "delete-status";
      el.setAttribute("role", "status");
      host.appendChild(el);
    }
    clearTimeout(hideTimer);
    el.textContent = "";
    if (busy) {
      const spin = document.createElement("span");
      spin.className = "delete-status-spin";
      spin.setAttribute("aria-hidden", "true");
      el.appendChild(spin);
    }
    el.appendChild(document.createTextNode(text));
    el.hidden = !text;
    if (text && !busy) hideTimer = setTimeout(() => { el.hidden = true; }, DONE_MS);
  }
  // key:    one delete at a time per item; a second press while it runs does nothing more
  // remove: async, resolves once the server has done it
  // button / row: greyed while it runs, and given back if it fails
  // after:  takes the item off the screen (only ever called after remove() succeeded)
  // kept:   what the error says is still true (default "Nothing was deleted")
  // doneText: the closing line, or a function when it depends on what the server answered
  // Resolves true when it was deleted, false when it wasn't.
  async function run({ key, remove, button = null, row = null, after = null, onStart = null, onSettle = null, busyText = "Deleting…", doneText = "Deleted", failTitle = "Not deleted", kept }) {
    if (running.has(key)) return false;
    running.add(key);
    const wasDisabled = !!(button && button.disabled);
    if (button) { button.disabled = true; button.setAttribute("aria-busy", "true"); }
    if (row) { row.classList.add("is-deleting"); row.setAttribute("aria-busy", "true"); }
    const restore = () => {
      if (button) { button.disabled = wasDisabled; button.removeAttribute("aria-busy"); }
      if (row) { row.classList.remove("is-deleting"); row.removeAttribute("aria-busy"); }
    };
    say(busyText, { busy: true });
    if (onStart) onStart();
    const slow = setTimeout(() => say(`${busyText.replace(/…$/, "")} is taking longer than usual. Check your connection.`, { busy: true }), slowMs);
    let failure = null;
    try {
      if (isOffline()) throw offlineError();
      await remove();
    } catch (err) { failure = err || new Error("unknown error"); }
    clearTimeout(slow);
    running.delete(key);
    restore();
    if (failure) {
      say("");
      if (onSettle) onSettle(false);
      console.warn("backlog-tracker: delete failed", failure);
      await alert(failure.plain || describeDeleteError(failure, kept), { title: failTitle });
      return false;
    }
    if (after) after();
    if (onSettle) onSettle(true);
    say(typeof doneText === "function" ? doneText() : doneText);
    return true;
  }
  return { run, isRunning: (key) => running.has(key) };
}

// A redraw between pressing a button and letting go replaces the button, and the browser then sends
// the click to the page behind it: the icon looks dead. Redraws caused by new data wait for the
// pointer to lift. HOLD_MS bounds it, so a lost pointerup can't freeze the page's data.
const HOLD_MS = 1200;
export function createReleaseGate(target = window) {
  const waiting = new Map();
  let downAt = 0, timer = 0;
  const open = () => {
    clearTimeout(timer);
    downAt = 0;
    const jobs = [...waiting.values()];
    waiting.clear();
    jobs.forEach((job) => job());
  };
  // After the click that follows the lift, which the browser sends in the same turn.
  const lift = () => { if (downAt) { clearTimeout(timer); timer = setTimeout(open, 0); } };
  target.addEventListener("pointerdown", () => { downAt = performance.now(); clearTimeout(timer); timer = setTimeout(open, HOLD_MS); }, { capture: true, passive: true });
  for (const type of ["pointerup", "pointercancel"]) target.addEventListener(type, lift, { capture: true, passive: true });
  return (key, job) => { if (downAt) waiting.set(key, job); else job(); };
}
