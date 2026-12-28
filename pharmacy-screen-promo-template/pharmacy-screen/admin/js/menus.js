// The three-dots menus of a list (.pf-more: a .pf-dots button, then its .pf-menu): one open at a time, closed by Escape,
// a click elsewhere or a choice; the arrow keys move through it. The list redraws its rows as it likes: close() first.

export function createMenus(root) {
  let open = null; // {btn, list}
  function close(focus) {
    if (!open) return;
    const { btn, list } = open;
    open = null;
    list.hidden = true; btn.setAttribute('aria-expanded', 'false');
    if (focus) btn.focus();
  }
  function toggle(btn) {
    const same = open && open.btn === btn;
    close();
    if (same) return;
    const list = btn.parentElement.querySelector('.pf-menu');
    open = { btn, list };
    list.hidden = false; btn.setAttribute('aria-expanded', 'true');
    list.querySelector('[role=menuitem]:not([disabled])').focus();
    list.scrollIntoView({ block: 'nearest' }); // the last row's menu runs past the end of the page
  }
  root.addEventListener('click', (e) => { const dots = e.target.closest('.pf-dots'); if (dots) toggle(dots); });
  document.addEventListener('click', (e) => { if (open && !open.btn.parentElement.contains(e.target)) close(); });
  root.addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...open.list.querySelectorAll('[role=menuitem]:not([disabled])')], at = items.indexOf(document.activeElement);
    items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  });
  return { close, get open() { return !!open; } };
}

/** A menu's markup. items: [[act, icon, label, disabled?]]; id: for the button's aria-controls. */
export const menuHtml = (id, label, items) => `<div class="pf-more"><button type="button" class="pf-dots" aria-haspopup="menu" aria-expanded="false" aria-controls="${id}" aria-label="${label}" title="More actions"><span class="ms">more_horiz</span></button>
  <div class="pf-menu" role="menu" id="${id}" hidden>${items.map(([act, icon, text, off]) => `<button type="button" role="menuitem" data-act="${act}"${off ? ' disabled' : ''}><span class="ms">${icon}</span>${text}</button>`).join('')}</div></div>`;
