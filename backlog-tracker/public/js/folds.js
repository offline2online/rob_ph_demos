// The parts of a page a person opens and closes (ticket fNGyjYNDMveisTEYYA2Z): a heading that is a
// button and the part under it, kept in the page while closed. Which are open is remembered in this
// browser, best effort. The page draws the HTML, so a redraw keeps every part as it was.
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function createFolds(name) {
  let open = new Set();
  try { const v = JSON.parse(localStorage.getItem(name)); if (Array.isArray(v)) open = new Set(v.map(String)); } catch { /* starts closed */ }
  const id = (key) => `fold-${key}`;
  return {
    isOpen: (key) => open.has(key),
    toggle(key) {
      if (open.has(key)) open.delete(key); else open.add(key);
      try { localStorage.setItem(name, JSON.stringify([...open])); } catch { /* not remembered */ }
    },
    // titleId: the heading text's id, for what names it with aria-labelledby. help: an info tooltip's HTML.
    html(key, label, body, { help = "", titleId = "", level = "h4" } = {}) {
      const on = open.has(key);
      return `<div class="ap-fold" data-fold-part="${esc(key)}"><${level} class="ap-fold-head"><button type="button" class="vis-fold" data-fold="${esc(key)}" aria-expanded="${on}" aria-controls="${esc(id(key))}">`
        + `<span class="material-symbols-outlined" aria-hidden="true">${on ? "expand_more" : "chevron_right"}</span><span${titleId ? ` id="${esc(titleId)}"` : ""}>${esc(label)}</span></button>${help}</${level}>`
        + `<div class="ap-fold-body" id="${esc(id(key))}"${on ? "" : " hidden"}>${body}</div></div>`;
    },
    // A click on a fold's heading inside root: toggles it, redraws and gives the heading its focus back.
    onClick(root, redraw) {
      root.addEventListener("click", (ev) => {
        const b = ev.target.closest && ev.target.closest("[data-fold]");
        if (!b) return;
        const key = b.dataset.fold;
        this.toggle(key);
        redraw();
        const again = root.querySelector(`[data-fold="${CSS.escape(key)}"]`);
        if (again) again.focus({ preventScroll: true });
      });
    },
  };
}
