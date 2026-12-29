// The daily company brief at the top of the Dashboard (vBrNRAbbORadifxK5f79). The server
// composes it for the signed-in member (functions/company-brief.js, GET /mcp/company-brief), so
// what is drawn here is what get_company_brief gives their agent: this file only lays it out.
// It loads on its own: the tiles never wait for it. Links are dashboard-page.js's own
// [data-go] and [data-open-item].
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name) => `<span class="material-symbols-outlined" aria-hidden="true">${name}</span>`;
const INFO = "Written every day at 5:00am Sydney time from the board's records, across every project, everyone and their agents, since the brief before it. Each ticket counts once, by what came of it; automation comments are left out. You see only what your role and projects allow. Agents read the same brief with get_insight, company_brief.";

const itemHtml = (i) => {
  const at = /^#item-(.+)$/.exec(i.url || "");
  const link = at ? `<button type="button" class="link-btn dash-item" data-open-item="${esc(at[1])}">${esc(i.title)}</button>`
    : `<a class="dash-go" href="${esc(i.url)}" data-go="${esc(i.url)}">${esc(i.title)}</a>`;
  return `<li>${link}${i.note ? ` <span class="brief-note">${esc(i.note)}</span>` : ""}</li>`;
};
export function briefSectionsHTML(sections) {
  return (sections || []).map((s) => `<section class="brief-section" data-brief="${esc(s.key)}"><h4>${esc(s.title)}</h4><p class="brief-headline">${esc(s.headline)}</p>`
    + (s.lines.length ? `<ul class="brief-lines">${s.lines.map((l) => `<li><strong>${esc(l.label)}</strong>${l.text ? ` <span>${esc(l.text)}</span>` : ""}`
      + (l.items.length ? `<ul class="brief-items">${l.items.map(itemHtml).join("")}${l.more ? `<li class="brief-more">+${l.more}</li>` : ""}</ul>` : "") + `</li>`).join("")}</ul>` : "")
    + `</section>`).join("");
}

// ctx: { root (the element to fill), apiHeaders(), isAdmin() }
export function mountCompanyBrief(ctx) {
  const { root } = ctx;
  let data = null, day = "", error = "", busy = false, seq = 0, last = "";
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
      + (d.found ? `<div class="brief-body">${briefSectionsHTML(d.sections)}</div>` : data ? `<p class="dash-tip-empty">${esc(d.message)}</p>` : busy ? `<p class="dash-tip-empty">Loading…</p>` : "");
    if (html === last) return;
    const focus = root.contains(document.activeElement) ? document.activeElement.id : "";
    root.innerHTML = html; last = html;
    if (focus) root.querySelector(`#${focus}`)?.focus();
  }
  root.addEventListener("change", (e) => { if (e.target.id === "brief-day") { day = e.target.value; load(); } });
  root.addEventListener("click", (e) => {
    const info = e.target.closest(".brief-info");
    root.classList.toggle("info-open", !!info && !root.classList.contains("info-open"));
    if (e.target.closest("#brief-retry")) { day = ""; load("POST"); }
  });
  root.addEventListener("keydown", (e) => { if (e.key === "Escape") root.classList.remove("info-open"); });
  return { load: () => load() };
}
