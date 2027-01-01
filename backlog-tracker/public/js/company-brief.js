// The daily company brief at the top of the Dashboard (vBrNRAbbORadifxK5f79). The server
// composes it for the signed-in member (functions/company-brief.js, GET /mcp/company-brief), so
// the counts drawn here are those get_company_brief gives their agent. This file only lays them
// out: four cards (hxzF5iF1HJxe9cMNC7Yq, bu63UpYxBWBmsU6ccXup), a figure first, and words only for
// names. Pressing Shipped opens a panel under the cards: team performance, handed in by the page.
// It loads on its own: the tiles never wait for it. Links are dashboard-page.js's own
// [data-go] and [data-open-item].
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const INFO = "Written every day at 5:00am Sydney time from the board's records, across every project, everyone and their agents, since the brief before it. Each ticket counts once, by what came of it; automation comments are left out. You see only what your role and projects allow. Agents read the same brief, with what waits on the owner, leads and concepts, with get_insight, company_brief.";

const num = (v) => (typeof v === "number" ? v.toLocaleString("en-AU") : String(v == null ? "" : v));
// The Dashboard's cards, in this order. The brief's other sections are for agents only.
const ICONS = { shipped: "rocket_launch", working: "pending_actions", backlog: "inventory_2", release: "local_offer" };
const PANEL_CARD = "shipped"; // the card that opens the panel

// One named record: the whole row is its link.
const itemHtml = (i) => {
  const at = /^#item-(.+)$/.exec(i.url || "");
  const inner = `<span class="brief-item-main"><span class="brief-item-title">${esc(i.title)}</span></span>${i.badge ? `<span class="brief-badge">${esc(i.badge)}</span>` : ""}`;
  return `<li>${at ? `<button type="button" class="link-btn brief-item" data-open-item="${esc(at[1])}">${inner}</button>` : `<a class="brief-item" href="${esc(i.url)}" data-go="${esc(i.url)}">${inner}</a>`}</li>`;
};
const listHtml = (g) => {
  const more = g.more ? `<li class="brief-more">${g.moreUrl ? `<a class="dash-go" href="${esc(g.moreUrl)}" data-go="${esc(g.moreUrl)}">+${num(g.more)} more</a>` : `+${num(g.more)} more`}</li>` : "";
  return (g.items || []).length || more ? `<ul class="brief-items">${(g.items || []).map(itemHtml).join("")}${more}</ul>` : "";
};
const statsHtml = (stats) => ((stats || []).length ? `<p class="brief-stats">${stats.map((x) => `<span><b>${num(x.n)}</b> ${esc(x.label)}</span>`).join("")}</p>` : "");
const opens = (c) => !!((c.items || []).length || c.more || (c.stats || []).length);
// Chips: a name and its count. One that has something behind it is a button that shows it below.
function chipsHtml(key, g, gi, open) {
  const id = `brief-chips-${key}-${gi}`, chosen = g.chips.findIndex((c) => c.name === open && opens(c));
  const body = (c) => `<span>${esc(c.name)}</span>${c.n == null ? "" : `<b>${num(c.n)}</b>`}`;
  return `<ul class="brief-chips">${g.chips.map((c, i) => `<li>${opens(c)
    ? `<button type="button" class="brief-chip" id="${id}-${i}" data-brief-chip="${esc(c.name)}" aria-expanded="${i === chosen}" aria-controls="${id}-shown">${body(c)}</button>`
    : `<span class="brief-chip${c.n == null ? " brief-chip-quiet" : ""}">${body(c)}</span>`}</li>`).join("")}</ul>`
    + (g.chips.some(opens) ? `<div class="brief-shown" id="${id}-shown"${chosen < 0 ? " hidden" : ""}>${chosen < 0 ? "" : statsHtml(g.chips[chosen].stats) + listHtml(g.chips[chosen])}</div>` : "");
}
// open: card key -> the chip chosen in it; a card not in it shows its first.
function cardHtml(c, open, panelOpen) {
  const first = () => ((c.groups || []).flatMap((g) => g.chips || []).find(opens) || {}).name;
  const chosen = open.has(c.key) ? open.get(c.key) : first();
  const p = c.progress;
  const figure = c.empty ? `<p class="brief-empty">${icon("check_circle")}${esc(c.empty)}</p>`
    : `<p class="brief-figure"><span class="brief-value">${num(c.value)}</span> <span class="brief-label">${esc(c.label)}</span></p>`;
  const bar = p ? `<div class="brief-progress" role="progressbar" aria-label="${esc(c.title)}" aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${p.done}" aria-valuetext="${num(p.done)} of ${num(p.total)} done"><span style="width:${(p.done / p.total) * 100}%"></span></div>` : "";
  const name = `${icon(ICONS[c.key])}<span class="brief-name">${esc(c.title)}</span>`;
  // The button's own area is stretched over the card (styles.css); the chips and links sit above it.
  const head = c.key === PANEL_CARD ? `<button type="button" class="brief-open" id="brief-open" aria-expanded="${panelOpen}" aria-controls="brief-panel">${name}${icon(panelOpen ? "expand_less" : "expand_more")}</button>` : name;
  return `<section class="brief-section" data-brief="${esc(c.key)}" aria-labelledby="brief-h-${esc(c.key)}"><h4 id="brief-h-${esc(c.key)}">${head}</h4>${figure}${bar}${statsHtml(c.stats)}`
    + (c.groups || []).map((g, gi) => `<div class="brief-group"><h5>${esc(g.label)}${g.n == null ? "" : ` <b>${num(g.n)}</b>`}</h5>${g.text ? `<p class="brief-note">${esc(g.text)}</p>` : ""}${g.chips ? chipsHtml(c.key, g, gi, chosen) : listHtml(g)}</div>`).join("")
    + `</section>`;
}
// A server from before the cards (a release updates the page and the server moments apart): the
// same cards, plainer, from the sections.
const cardsFromSections = (sections) => (sections || []).map((s) => {
  const m = /^(\d+) (.+)$/.exec(s.headline || "");
  return { key: s.key, title: s.title, ...(m ? { value: Number(m[1]), label: m[2] } : { empty: s.headline }), groups: (s.lines || []).map((l) => ({ label: l.label, text: l.text, items: (l.items || []).map(({ note, ...i }) => ({ ...i, badge: note })), more: l.more })) };
});
// The panel the Shipped card opens, full width under the cards' row: what the page adds (extra: team
// performance, "" for a viewer who may not see it), then every project's breakdown at once.
function panelHtml(c, extra, panelOpen) {
  if (!panelOpen) return `<div id="brief-panel" hidden></div>`;
  const chips = (c.groups || []).flatMap((g) => g.chips || [{ name: g.label, ...g }]);
  const all = chips.length ? `<h4 class="dash-tip-title">Shipped by project</h4><div class="brief-all">${chips.map((x) => `<div><h5>${esc(x.name)}${x.n == null ? "" : ` <b>${num(x.n)}</b>`}</h5>${statsHtml(x.stats)}${x.text ? `<p class="brief-note">${esc(x.text)}</p>` : ""}${listHtml(x)}</div>`).join("")}</div>` : `<p class="dash-tip-empty">${esc(c.empty || "Nothing completed")}</p>`;
  return `<div class="dash-panel brief-panel" id="brief-panel" role="region" aria-labelledby="brief-panel-title"><div class="dash-panel-head"><span class="dash-tile-icon">${icon(ICONS[c.key])}</span><h4 class="dash-panel-title" id="brief-panel-title">${esc(c.title)}</h4>`
    + `<button type="button" class="dash-panel-close brief-panel-close" id="brief-panel-close" aria-label="Close ${esc(c.title)}">${icon("close")}</button></div><div class="dash-panel-body">${extra || ""}${all}</div></div>`;
}
// panel: { open, extra } for the Shipped card's panel.
export function briefCardsHTML(d, open = new Map(), panel = {}) {
  const shown = (d.cards || cardsFromSections(d.sections)).filter((c) => ICONS[c.key]);
  return shown.map((c) => cardHtml(c, open, !!panel.open) + (c.key === PANEL_CARD ? panelHtml(c, panel.extra, !!panel.open) : "")).join("");
}

// ctx: { root (the element to fill), apiHeaders(), isAdmin(), extra?(card key) → HTML for its panel, "" when none }
export function mountCompanyBrief(ctx) {
  const { root } = ctx;
  let data = null, day = "", error = "", busy = false, seq = 0, last = "", panelOpen = false;
  const open = new Map(); // card key -> the chip chosen, "" when it was closed
  root.className = "brief";
  root.setAttribute("aria-label", "Company brief");

  async function call(method) {
    const resp = await fetch(`/mcp/company-brief${method === "GET" && day ? `?${new URLSearchParams({ date: day })}` : ""}`, { method, headers: await ctx.apiHeaders() });
    const body = await resp.json().catch(() => null);
    if (!resp.ok || !body) throw new Error((body && body.error) || `HTTP ${resp.status}`);
    return body;
  }
  async function load(method = "GET") {
    const mine = ++seq;
    busy = true; draw();
    try {
      const out = await call(method);
      if (mine !== seq) return;
      data = out; error = "";
    } catch (err) {
      if (mine !== seq) return;
      console.warn("backlog-tracker: company brief", err);
      error = data ? "Couldn't refresh the company brief. This is the last one loaded." : "Couldn't load the company brief.";
    }
    busy = false; draw();
  }
  function draw() {
    const d = data || {};
    const days = d.days || [];
    const picker = days.length > 1 ? `<label class="brief-day"><span class="visually-hidden">Day</span><select id="brief-day">${days.map((x, i) => `<option value="${i ? esc(x) : ""}"${x === (day || days[0]) ? " selected" : ""}>${esc(i ? new Date(`${x}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "Latest")}</option>`).join("")}</select></label>` : "";
    const notice = d.notice ? `<div class="brief-notice" role="status">${icon("warning")}<span>${esc(d.notice.text)}</span>${ctx.isAdmin() ? `<button type="button" class="btn-outline" id="brief-retry"${busy ? " disabled" : ""}>Try again now</button>` : ""}</div>` : "";
    const html = `<div class="brief-head"><span class="dash-tile-icon">${icon("summarize")}</span><h3>Company brief</h3>`
      + (d.found ? `<span class="brief-time">${esc(d.generatedAtSydney)}, Sydney time</span>` : "") + picker
      + `<button type="button" class="brief-info" aria-label="About the company brief" aria-describedby="brief-info-tip">${icon("info")}</button><span class="brief-info-tip" role="tooltip" id="brief-info-tip">${esc(INFO)}</span></div>`
      + notice + (error ? `<p class="brief-error">${icon("error")}${esc(error)}</p>` : "")
      + (d.found ? `<div class="brief-body">${briefCardsHTML(d, open, { open: panelOpen, extra: panelOpen && ctx.extra ? ctx.extra(PANEL_CARD) : "" })}</div>` : data ? `<p class="dash-tip-empty">${esc(d.message)}</p>` : busy ? `<p class="dash-tip-empty">Loading…</p>` : "");
    if (html === last) return;
    const focus = root.contains(document.activeElement) ? document.activeElement.id : "";
    root.innerHTML = html; last = html;
    if (focus) root.querySelector(`#${focus}`)?.focus();
  }
  function setPanel(on) { panelOpen = on; draw(); root.querySelector("#brief-open")?.focus(); }
  root.addEventListener("change", (e) => { if (e.target.id === "brief-day") { day = e.target.value; open.clear(); load(); } });
  root.addEventListener("click", (e) => {
    const info = e.target.closest(".brief-info");
    root.classList.toggle("info-open", !!info && !root.classList.contains("info-open"));
    const chip = e.target.closest("[data-brief-chip]");
    if (chip) { open.set(chip.closest(".brief-section").dataset.brief, chip.getAttribute("aria-expanded") === "true" ? "" : chip.dataset.briefChip); draw(); }
    if (e.target.closest("#brief-open")) setPanel(!panelOpen);
    else if (e.target.closest("#brief-panel-close")) setPanel(false);
    if (e.target.closest("#brief-retry")) { day = ""; load("POST"); }
  });
  root.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (root.classList.contains("info-open")) root.classList.remove("info-open");
    else if (panelOpen && e.target.closest("#brief-panel, #brief-open")) { e.preventDefault(); setPanel(false); }
  });
  return { load: () => load(), render: draw };
}
