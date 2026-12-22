// Promote › Leads and Prospects (TAM): how a record's company enrichment reads
// on the page. The enrichment map is written by functions/lead-enrich.js (an
// agent's web research plus the company's own home page):
//   { at, by, summary, logoUrl, logos{light, dark}, storeCount, storeCountBreakdown,
//     storeCountSource{title, url, date}, hq, employees, revenue, techStack[], vendors[],
//     linkedinCompany, retailMedia, personalisation, inStoreDigital, loyalty,
//     primaryCloud, estate, strategy, fit, talkingPoints[],
//     people[{name, title, linkedin, note}],
//     news[{title, url, date, source}],
//     financials{summary, period, sources[{title, url, date}]}, facts[{label, value}],
//     sources[{source, status, message}], request{id, status, at, startedAt, finishedAt, message},
//     logoRule, logoCheck{light, dark, icon}, logoStatus{status, missing[], notes[]} (the Company logo standard) }
// Used by leads-page.js (the lead drawer and form) and prospect-detail.js (the
// TAM record). Everything here is escaped and every address is http(s) only:
// an agent writes these fields.
import { group, row, stackRow, lineRow, tip } from "./ap-components.js";

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
export const safeUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; } };

function toDate(v) {
  if (!v) return null;
  const d = typeof v.toDate === "function" ? v.toDate() : new Date(typeof v.seconds === "number" ? v.seconds * 1000 : v);
  return Number.isNaN(d.getTime()) ? null : d;
}
export function enrichedAt(e) { return toDate(e && e.at); }

// "running" while a run is queued or underway (a run older than 10 minutes counts as stale).
export function enrichmentRunning(e, nowMs = Date.now()) {
  const r = e && e.request;
  if (!r || (r.status !== "queued" && r.status !== "running")) return false;
  const since = toDate(r.startedAt) || toDate(r.at);
  return !since || nowMs - since.getTime() < 10 * 60 * 1000;
}

// What the button says: Enrich before the first run, Refresh after it.
export function enrichButtonLabel(e) {
  if (enrichmentRunning(e)) return "Researching…";
  if (enrichmentSkipped(e)) return "Research anyway";
  return e && e.at ? "Refresh info" : "Enrich";
}
// The last run stopped at the check before research (spam, or no physical sites found).
export function enrichmentSkipped(e) { return Boolean(e && e.request && e.request.status === "skipped"); }

// One line for the status under the button.
export function enrichmentStatus(e) {
  if (enrichmentRunning(e)) return "Researching the company on the web… the findings appear here when it finishes (usually under two minutes).";
  const r = e && e.request;
  if (r && r.status === "skipped") return r.message || "Not researched: this didn't pass the check for a real company with physical sites.";
  if (r && r.status === "error") return `The last research run didn't finish: ${r.message || "no source answered"} Press the button to try again.`;
  return "";
}

const fmtDay = (s) => {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(String(s || ""));
  if (!m) return String(s || "");
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +(m[3] || 1)));
  return d.toLocaleDateString("en-GB", m[3] ? { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" } : { month: "short", year: "numeric", timeZone: "UTC" });
};
const link = (u, text) => { const h = safeUrl(u); return h ? `<a href="${esc(h)}" target="_blank" rel="noopener noreferrer">${esc(text || u)}</a>` : esc(text || ""); };

// What the research says about retail media and personalisation, in reading order.
const INSIGHTS = [
  ["Why they fit", (e) => e.fit], ["Retail media", (e) => e.retailMedia], ["Personalisation", (e) => e.personalisation],
  ["In-store screens and signage", (e) => e.inStoreDigital], ["Loyalty", (e) => e.loyalty],
  ["Estate", (e) => e.estate], ["Strategy and pressures", (e) => e.strategy],
];
// The number of sites, first on every view: the count, what it is made of and where it came from.
const sitesOf = (e) => {
  const n = e && Number(e.storeCount);
  if (!n || !Number.isFinite(n)) return null;
  const src = e.storeCountSource && safeUrl(e.storeCountSource.url) ? e.storeCountSource : null;
  return { count: Math.round(n).toLocaleString("en-GB"), breakdown: e.storeCountBreakdown || "", src };
};
const sitesHTML = (s) => `<span class="enrich-sites-count">${esc(s.count)}</span>${s.breakdown ? `<p class="enrich-insight">${esc(s.breakdown)}</p>` : ""}${s.src ? `<span class="enrich-meta">${link(s.src.url, s.src.title || "Source")}${s.src.date ? ` · ${esc(fmtDay(s.src.date))}` : ""}</span>` : ""}`;
// The full logos for the branded walkthrough demo: one on a light tile, one on a
// dark tile, and the square icon. Only logos that met the Company logo standard
// are stored (functions/logo-standard.js); a dark logo is shown as the light one
// in white only when the light one is a single colour (rule 5).
const logoChecks = (e) => (e && e.logoRule === 3 && e.logoCheck && typeof e.logoCheck === "object" ? e.logoCheck : null);
const logoTiles = (e) => {
  const l = e && e.logos && typeof e.logos === "object" ? e.logos : {};
  const light = safeUrl(l.light), dark = safeUrl(l.dark), icon = safeUrl(e && e.logoUrl);
  if (!light && !dark && !icon) return "";
  const checks = logoChecks(e);
  const single = Boolean(checks && checks.light && checks.light.singleColour);
  const tile = (u, cls, label) => (u ? `<a class="enrich-logo-tile ${cls}" href="${esc(u)}" target="_blank" rel="noopener noreferrer" title="${esc(label)}"><img src="${esc(u)}" alt="${esc(label)}" loading="lazy" referrerpolicy="no-referrer"></a>` : `<span class="enrich-logo-tile ${cls} enrich-logo-tile-none">${esc(label)}: none</span>`);
  // No separate dark-background file, and a one-colour light logo: the light logo shown in white.
  const derived = !dark && light && (single || !checks) ? `<span class="enrich-logo-tile enrich-logo-tile-dark enrich-logo-tile-derived" title="No dark-background file. The light logo is one colour, so it is shown in white."><img src="${esc(light)}" alt="Logo shown in white for dark backgrounds" loading="lazy" referrerpolicy="no-referrer"></span>` : "";
  return `<div class="enrich-logo-tiles">${tile(light, "enrich-logo-tile-light", "Logo for light backgrounds")}${derived || tile(dark, "enrich-logo-tile-dark", "Logo for dark backgrounds")}${tile(icon, "enrich-logo-tile-light enrich-logo-tile-icon", "Square icon")}</div>${derived ? '<span class="enrich-meta">Dark background: no separate file, so the light logo is shown in white.</span>' : ""}`;
};
// The company's logo status (Company logo standard): what it reads as, and why.
const LOGO_STATUS = {
  complete: { label: "Complete", icon: "check_circle", cls: "is-complete" },
  partial: { label: "Incomplete", icon: "error", cls: "is-partial" },
  missing: { label: "Missing", icon: "cancel", cls: "is-missing" },
  unchecked: { label: "Not checked yet", icon: "help", cls: "is-unchecked" },
};
export function logoStatusOf(e) {
  const x = e && typeof e === "object" ? e : {};
  if (x.logoRule === 3 && x.logoStatus && LOGO_STATUS[x.logoStatus.status]) return { status: x.logoStatus.status, notes: Array.isArray(x.logoStatus.notes) ? x.logoStatus.notes : [] };
  const has = Boolean(x.logoUrl || (x.logos && (x.logos.light || x.logos.dark)));
  return has ? { status: "unchecked", notes: ["These logos were found before the logo standard and haven't been checked. Find logos again checks them."] } : { status: "missing", notes: ["No logos yet."] };
}
// Where each kept logo came from, and when.
const logoSourceRows = (e) => {
  const c = logoChecks(e);
  if (!c) return [];
  const names = { light: "Light", dark: "Dark", icon: "Icon" };
  return ["light", "dark", "icon"].filter((k) => c[k] && c[k].ok).map((k) => {
    const src = safeUrl(c[k].source) ? link(c[k].source, (() => { try { return new URL(c[k].source).hostname.replace(/^www\./, ""); } catch { return c[k].source; } })()) : esc(c[k].source || "");
    const when = c[k].capturedAt ? fmtDay(String(c[k].capturedAt).slice(0, 10)) : "";
    return `${esc(names[k])}: ${src}${when ? ` · ${esc(when)}` : ""}`;
  });
};
// The controls: Find logos again, and a manual upload for one slot. Editors only.
const logoControls = () => `<div class="enrich-logo-actions" data-editor-only>
  <button type="button" class="btn-ghost" data-logo-act="find"><span class="material-symbols-outlined" aria-hidden="true">travel_explore</span>Find logos again</button>
  <select class="enrich-logo-slot" data-logo-slot aria-label="Which logo to upload"><option value="light">Logo for light backgrounds</option><option value="dark">Logo for dark backgrounds</option><option value="icon">Square icon</option></select>
  <button type="button" class="btn-ghost" data-logo-act="upload"><span class="material-symbols-outlined" aria-hidden="true">upload</span>Upload logo</button>
  <input type="file" accept="image/svg+xml,image/png,image/webp" data-logo-file hidden>
</div>
<p class="enrich-meta enrich-logo-msg" data-logo-msg role="status" aria-live="polite"></p>`;
const logoStatusPill = (st) => { const m = LOGO_STATUS[st.status]; return `<span class="enrich-logo-status ${m.cls}"><span class="material-symbols-outlined" aria-hidden="true">${m.icon}</span>${esc(m.label)}</span>`; };
const LOGO_TIP = "The website walkthrough shows the company's logo on light and dark backgrounds, and its square icon. Each logo must be an SVG, or a PNG or WebP with a transparent background, trimmed to the artwork and readable on its background.";
// Logos for the Leads detail view and form (inset grouped card).
export function logoGroupHTML(e) {
  const st = logoStatusOf(e);
  const rows = [
    row("Status", logoStatusPill(st)),
    logoTiles(e) ? stackRow(logoTiles(e)) : "",
    ...st.notes.filter((t) => st.status !== "complete").map((t) => stackRow(`<p class="enrich-insight enrich-logo-note">${esc(t)}</p>`)),
    ...logoSourceRows(e).map((t) => stackRow(`<span class="enrich-meta">${t}</span>`)),
    stackRow(logoControls()),
  ].join("");
  return group("Logos for the website walkthrough", rows, { cls: "enrich-logos", tipText: LOGO_TIP });
}
// Logos for the Prospects (TAM) record (enrich-label style).
export function logoBlockHTML(e) {
  const st = logoStatusOf(e);
  return `<div class="enrich-logos"><p class="enrich-label">Logos for the website walkthrough</p>
    <p class="enrich-line">${logoStatusPill(st)}</p>
    ${logoTiles(e)}
    ${st.status === "complete" ? "" : st.notes.map((t) => `<p class="enrich-insight enrich-logo-note">${esc(t)}</p>`).join("")}
    ${logoSourceRows(e).map((t) => `<span class="enrich-meta">${t}</span>`).join("")}
    ${logoControls()}</div>`;
}
// Wires Find logos again and the upload inside `root` (once): target() gives
// {leadId} or {prospectId}; headers() the signed-in request headers. The new
// logos arrive through the page's own snapshot.
export function wireLogoActions(root, { target, headers, canEdit = () => true }) {
  if (!root || root.dataset.logoWired) return;
  root.dataset.logoWired = "1";
  const msg = (box, text) => { const m = box && box.querySelector("[data-logo-msg]"); if (m) m.textContent = text; };
  const post = async (path, body) => {
    const resp = await fetch(path, { method: "POST", headers: await headers(), body: JSON.stringify({ ...target(), ...body }) });
    return { resp, body: await resp.json().catch(() => ({})) };
  };
  const statusText = (s) => (s && s.status === "complete" ? "Logos complete." : `Logos ${s && s.status === "partial" ? "incomplete" : "missing"}: ${((s && s.notes) || []).join(" ")}`);
  root.addEventListener("click", async (ev) => {
    const b = ev.target && ev.target.closest && ev.target.closest("[data-logo-act]");
    if (!b || !root.contains(b) || !canEdit()) return;
    const box = b.closest(".enrich-logos");
    if (b.dataset.logoAct === "upload") { const f = box && box.querySelector("[data-logo-file]"); if (f) { f.value = ""; f.click(); } return; }
    b.disabled = true;
    msg(box, "Looking for the company's logos on its own site and in public sources…");
    try {
      const { resp, body } = await post("/leadEnrich/v1/logos", {});
      msg(box, resp.ok ? statusText(body.status) : (body.error || `Find logos again failed (HTTP ${resp.status}).`));
    } catch (err) { msg(box, `Find logos again failed: ${err && err.message ? err.message : err}`); }
    b.disabled = false;
  });
  root.addEventListener("change", async (ev) => {
    const input = ev.target;
    if (!input || !input.matches || !input.matches("[data-logo-file]") || !input.files || !input.files[0]) return;
    const box = input.closest(".enrich-logos");
    const slotSel = box && box.querySelector("[data-logo-slot]");
    const file = input.files[0];
    if (file.size > 512 * 1024) { msg(box, `Not kept: the file is ${Math.round(file.size / 1024)} KB; a logo file can be 512 KB at most.`); return; }
    msg(box, "Checking the file…");
    try {
      const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result || "")); r.onerror = () => no(new Error("the file couldn't be read")); r.readAsDataURL(file); });
      const { resp, body } = await post("/leadEnrich/v1/logo-upload", { slot: slotSel ? slotSel.value : "light", data });
      msg(box, resp.ok ? `Kept. ${statusText(body.status)}` : (body.error || `The upload failed (HTTP ${resp.status}).`));
    } catch (err) { msg(box, `The upload failed: ${err && err.message ? err.message : err}`); }
  });
}
// ── The walkthrough brand (functions/walkthrough-brand.js) ──
// A company whose own logo isn't the one its customers know can be given a
// consumer brand whose logos the website walkthrough shows instead. Shown next to
// the company's own logo status as "Walkthrough brand logo": the brand's name, its
// three logos on light and dark tiles, where they came from, and (editors) set or
// rename, Find logos, upload, "Use <record>'s logos" and Remove. The stored field:
//   walkthroughBrand { name, website, logoRule, logoCheck{light, dark, icon}, logoStatus,
//     copiedFrom{collection, id, name, at}, sameAs[{collection, id, name, complete}],
//     request{status}, lastRun{status, message, at} } | null
const brandAsEnrichment = (w) => {
  const c = w && w.logoRule === 3 && w.logoCheck && typeof w.logoCheck === "object" ? w.logoCheck : {};
  const u = (k) => (c[k] && c[k].ok ? c[k].url : "");
  return { logoRule: 3, logoCheck: c, logoStatus: w && w.logoStatus, logos: { light: u("light"), dark: u("dark") }, logoUrl: u("icon") };
};
export const brandOf = (w) => (w && typeof w === "object" && String(w.name || "").trim() ? w : null);
// Is the brand's set in use by the walkthrough (at least one of its logos passed)?
export const brandInUse = (w) => { const e = brandAsEnrichment(w); return Boolean(e.logos.light || e.logos.dark || e.logoUrl); };
const BRAND_TIP = "Use this when people know the company by one of its consumer brands rather than by its own logo. The website walkthrough then shows that brand's logos for the company, while still showing the company name the visitor typed. Until one of the brand's logos passes the logo standard, the company's own logos are used.";
const brandRunning = (w) => Boolean(w && w.request && (w.request.status === "queued" || w.request.status === "running"));
function brandBodyHTML(w) {
  const b = brandOf(w);
  const controls = (inner) => `<div class="enrich-logo-actions" data-editor-only>${inner}</div>`;
  const nameForm = controls(`<input type="text" class="enrich-brand-input" data-brand-name maxlength="80" placeholder="Brand name" aria-label="Brand name" value="${esc(b ? b.name : "")}">
    <input type="url" class="enrich-brand-input" data-brand-website maxlength="300" placeholder="Brand website (optional)" aria-label="Brand website" value="${esc(b ? b.website || "" : "")}">
    <button type="button" class="btn-ghost" data-brand-act="set"><span class="material-symbols-outlined" aria-hidden="true">label</span>${b ? "Save brand" : "Set brand"}</button>`);
  const msg = `<p class="enrich-meta enrich-logo-msg" data-brand-msg role="status" aria-live="polite"></p>`;
  if (!b) return { rows: [`<p class="enrich-meta">None: the company's own logos are used.</p>`, nameForm, msg] };
  const e = brandAsEnrichment(b);
  const st = logoStatusOf(e);
  const site = safeUrl(b.website);
  const copied = b.copiedFrom && b.copiedFrom.name ? `Copied from ${esc(b.copiedFrom.name)}${b.copiedFrom.at ? ` · ${esc(fmtDay(String(b.copiedFrom.at).slice(0, 10)))}` : ""}` : "";
  const same = (Array.isArray(b.sameAs) ? b.sameAs : []).filter((x) => x && x.complete && x.id && (x.collection === "leads" || x.collection === "prospects"));
  const useBtns = same.map((x) => `<button type="button" class="btn-ghost" data-brand-act="copy" data-from-collection="${esc(x.collection)}" data-from-id="${esc(x.id)}"><span class="material-symbols-outlined" aria-hidden="true">content_copy</span>Use ${esc(x.name)}'s logos</button>`).join("");
  const last = b.lastRun && b.lastRun.message ? b.lastRun.message : "";
  return {
    status: st,
    rows: [
      `<p class="enrich-line"><strong>${esc(b.name)}</strong>${site ? ` · ${link(site, (() => { try { return new URL(site).hostname.replace(/^www\./, ""); } catch { return site; } })())}` : ""}</p>`,
      `<p class="enrich-line">${logoStatusPill(st)}${brandInUse(b) ? '<span class="enrich-meta"> Shown in the walkthrough instead of the company\'s own logos.</span>' : '<span class="enrich-meta"> Not in use yet: the company\'s own logos are shown.</span>'}</p>`,
      brandRunning(b) ? `<p class="enrich-meta">Looking for ${esc(b.name)}'s logos…</p>` : "",
      logoTiles(e),
      ...(st.status === "complete" ? [] : st.notes.map((t) => `<p class="enrich-insight enrich-logo-note">${esc(t)}</p>`)),
      ...logoSourceRows(e).map((t) => `<span class="enrich-meta">${t}</span>`),
      copied ? `<span class="enrich-meta">${copied}</span>` : "",
      last && !brandRunning(b) ? `<span class="enrich-meta">${esc(last)}</span>` : "",
      nameForm,
      controls(`<button type="button" class="btn-ghost" data-brand-act="find"><span class="material-symbols-outlined" aria-hidden="true">travel_explore</span>Find logos</button>${useBtns}
        <select class="enrich-logo-slot" data-brand-slot aria-label="Which brand logo to upload"><option value="light">Logo for light backgrounds</option><option value="dark">Logo for dark backgrounds</option><option value="icon">Square icon</option></select>
        <button type="button" class="btn-ghost" data-brand-act="upload"><span class="material-symbols-outlined" aria-hidden="true">upload</span>Upload logo</button>
        <input type="file" accept="image/svg+xml,image/png,image/webp" data-brand-file hidden>
        <button type="button" class="btn-ghost" data-brand-act="remove"><span class="material-symbols-outlined" aria-hidden="true">delete</span>Remove</button>`),
      msg,
    ].filter(Boolean),
  };
}
// The walkthrough brand for the Leads detail view and form (inset grouped card).
export function brandGroupHTML(w) {
  const body = brandBodyHTML(w);
  return group("Walkthrough brand logo", body.rows.map((r) => stackRow(r)).join(""), { cls: "enrich-brand", tipText: BRAND_TIP });
}
// The walkthrough brand for the Prospects (TAM) record (enrich-label style).
export function brandBlockHTML(w) {
  const body = brandBodyHTML(w);
  return `<div class="enrich-brand"><p class="enrich-label">Walkthrough brand logo${tip(BRAND_TIP, "About the walkthrough brand")}</p>${body.rows.join("")}</div>`;
}
// Wires the brand's controls inside `root` (once): target() gives {leadId} or
// {prospectId}; headers() the signed-in request headers. The result arrives
// through the page's own snapshot; the message line says what happened.
export function wireBrandActions(root, { target, headers, canEdit = () => true }) {
  if (!root || root.dataset.brandWired) return;
  root.dataset.brandWired = "1";
  const msg = (box, text) => { const m = box && box.querySelector("[data-brand-msg]"); if (m) m.textContent = text; };
  const post = async (body) => {
    const resp = await fetch("/leadEnrich/v1/brand", { method: "POST", headers: await headers(), body: JSON.stringify({ ...target(), ...body }) });
    return { resp, body: await resp.json().catch(() => ({})) };
  };
  const said = (b) => (b && b.status && b.status.status ? `${b.brand ? `${b.brand}: ` : ""}logos ${b.status.status === "complete" ? "complete" : b.status.status === "partial" ? "incomplete" : "missing"}.${b.status.notes && b.status.notes.length && b.status.status !== "complete" ? ` ${b.status.notes.join(" ")}` : ""}` : "Done.");
  root.addEventListener("click", async (ev) => {
    const btn = ev.target && ev.target.closest && ev.target.closest("[data-brand-act]");
    if (!btn || !root.contains(btn) || !canEdit()) return;
    const box = btn.closest(".enrich-brand");
    const act = btn.dataset.brandAct;
    if (act === "upload") { const f = box && box.querySelector("[data-brand-file]"); if (f) { f.value = ""; f.click(); } return; }
    if (act === "remove" && !btn.dataset.armed) { btn.dataset.armed = "1"; btn.lastChild.textContent = "Click again to remove"; return; }
    let body;
    if (act === "set") {
      const name = ((box && box.querySelector("[data-brand-name]")) || {}).value || "";
      if (!name.trim()) { msg(box, "Type the brand's name first."); return; }
      body = { action: "set", name, website: ((box && box.querySelector("[data-brand-website]")) || {}).value || "" };
      msg(box, "Saving the brand and looking for its logos…");
    } else if (act === "find") { body = { action: "find" }; msg(box, "Looking for the brand's logos on its own site and in public sources…"); }
    else if (act === "copy") { body = { action: "copy", from: { collection: btn.dataset.fromCollection, id: btn.dataset.fromId } }; msg(box, "Copying and checking the logos…"); }
    else if (act === "remove") { body = { action: "remove" }; delete btn.dataset.armed; btn.lastChild.textContent = "Remove"; msg(box, "Removing the brand…"); }
    else return;
    btn.disabled = true;
    try {
      const { resp, body: out } = await post(body);
      msg(box, resp.ok ? (out.removed ? "Removed: the company's own logos are used again." : said(out)) : (out.error || `That didn't work (HTTP ${resp.status}).`));
    } catch (err) { msg(box, `That didn't work: ${err && err.message ? err.message : err}`); }
    btn.disabled = false;
  });
  root.addEventListener("change", async (ev) => {
    const input = ev.target;
    if (!input || !input.matches || !input.matches("[data-brand-file]") || !input.files || !input.files[0]) return;
    const box = input.closest(".enrich-brand");
    const slotSel = box && box.querySelector("[data-brand-slot]");
    const file = input.files[0];
    if (file.size > 512 * 1024) { msg(box, `Not kept: the file is ${Math.round(file.size / 1024)} KB; a logo file can be 512 KB at most.`); return; }
    msg(box, "Checking the file…");
    try {
      const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result || "")); r.onerror = () => no(new Error("the file couldn't be read")); r.readAsDataURL(file); });
      const { resp, body } = await post({ action: "upload", slot: slotSel ? slotSel.value : "light", data });
      msg(box, resp.ok ? `Kept. ${said(body)}` : (body.error || `The upload failed (HTTP ${resp.status}).`));
    } catch (err) { msg(box, `The upload failed: ${err && err.message ? err.message : err}`); }
  });
}
// A website the run worked out for itself: the address, how sure it is, and where it came from.
const websiteGuessOf = (e) => {
  const g = e && e.websiteGuess;
  const u = g && safeUrl(g.url);
  if (!u) return "";
  let host = u; try { host = new URL(u).hostname.replace(/^www\./, ""); } catch { /* as it is */ }
  const sure = Number(g.confidence) > 0 ? `${Math.round(Number(g.confidence))}% sure` : "not confirmed";
  return `${link(u, host)}<span class="enrich-meta">Found automatically, ${esc(sure)}${g.from ? ` (from ${esc(g.from)})` : ""}. Check it and correct the Website field if it is wrong.</span>`;
};
const pointsOf = (e) => (Array.isArray(e && e.talkingPoints) ? e.talkingPoints.filter(Boolean) : []);
const personMeta = (p) => [p.title, p.note].filter(Boolean).join(" · ");
const insightsOf = (e) => (e ? INSIGHTS.map(([label, get]) => [label, get(e)]).filter(([, v]) => v) : []);
const peopleOf = (e) => (Array.isArray(e && e.people) ? e.people.filter((p) => p && p.name) : []);
const linkedinOf = (u) => { const h = safeUrl(u); try { return h && /(^|\.)linkedin\.com$/i.test(new URL(h).hostname) ? h : ""; } catch { return ""; } };

export function initialsOf(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  return ((parts[0] || "")[0] || "").toUpperCase() + ((parts[1] || "")[0] || "").toUpperCase();
}
// The company's logo, or its initials when there is none (or the image fails: see wireLogoFallback).
// The full logo when there is one (a site's icon is small and can be animated), else the icon.
export function logoHTML(e, name, cls = "enrich-logo") {
  const u = safeUrl(e && e.logos && e.logos.light) || safeUrl(e && e.logoUrl);
  return u
    ? `<img class="${cls}" src="${esc(u)}" alt="${esc(name)} logo" loading="lazy" referrerpolicy="no-referrer" data-initials="${esc(initialsOf(name))}">`
    : `<span class="${cls} ${cls}-fallback" aria-hidden="true">${esc(initialsOf(name))}</span>`;
}
// A logo that fails to load becomes the initials.
export function wireLogoFallback(root, cls = "enrich-logo") {
  root.querySelectorAll(`img.${cls}`).forEach((im) => {
    if (im.dataset.wired) return;
    im.dataset.wired = "1";
    im.addEventListener("error", () => {
      const s = document.createElement("span");
      s.className = `${cls} ${cls}-fallback`; s.setAttribute("aria-hidden", "true"); s.textContent = im.dataset.initials || "";
      im.replaceWith(s);
    });
  });
}

// The same findings as three inset grouped cards (ap-components.js), for the
// Leads detail view and lead form: Company research (summary, facts, LinkedIn,
// tech stack, when it was updated, with the sources in its (i)), Recent news
// and Recent financials. Nothing known is left out; an empty group is not drawn.
// `brand` (the record's walkthroughBrand, or null) adds the Walkthrough brand logo
// card after the logos; left out (undefined) for a lead that isn't saved yet.
export function researchGroupsHTML(e, brand) {
  const brandCard = brand === undefined ? "" : brandGroupHTML(brand);
  if (!e || !e.at) return group("Company research", lineRow("Not enriched yet", "enrich-none")) + logoGroupHTML(e) + brandCard;
  const at = enrichedAt(e);
  const facts = [
    ["Head office", e.hq], ["Employees", e.employees], ["Revenue", e.revenue], ["Primary cloud", e.primaryCloud],
    ...(Array.isArray(e.facts) ? e.facts.map((f) => [f.label, f.value]) : []),
  ].filter(([, v]) => v);
  const stack = [...new Set([...(Array.isArray(e.techStack) ? e.techStack : []), ...(Array.isArray(e.vendors) ? e.vendors : [])])];
  const news = Array.isArray(e.news) ? e.news.filter((n) => n && n.title) : [];
  const fin = e.financials && (e.financials.summary || (e.financials.sources || []).length) ? e.financials : null;
  const sources = Array.isArray(e.sources) ? e.sources : [];
  const li = safeUrl(e.linkedinCompany);
  const failed = sources.filter((s) => s.status === "error");
  const sites = sitesOf(e);
  const research = [
    sites ? stackRow(`<span class="ap-row-label">Sites</span>${sitesHTML(sites)}`, "", "enrich-sites") : "",
    websiteGuessOf(e) ? stackRow(`<span class="ap-row-label">Website</span>${websiteGuessOf(e)}`) : "",
    e.level === "light" ? lineRow("Basic profile only: the full research has not been run for this company.", "enrich-light") : "",
    e.summary ? stackRow(`<p class="enrich-summary">${esc(e.summary)}</p>`) : "",
    ...facts.map(([k, v]) => row(k, esc(v))),
    li ? row("LinkedIn", link(li, "Company page")) : "",
    stack.length ? stackRow(`<span class="ap-row-label">Tech stack and vendors</span><ul class="lead-stack">${stack.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>`) : "",
    ...failed.map((s) => `<div class="ap-row ap-row-line lead-source-error">${esc(s.message)}</div>`),
    at ? `<div class="ap-row enrich-updated"><span class="ap-row-label">Updated</span><span class="ap-row-value">${esc(at.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))}${tip(sources.map((s) => s.message).filter(Boolean).join(" · "), "Sources checked")}</span></div>` : "",
  ].join("");
  const newsRows = news.map((n) => stackRow(`${link(n.url, n.title)}<span class="enrich-meta">${esc([n.source, fmtDay(n.date)].filter(Boolean).join(" · "))}</span>`, "", "enrich-news-row")).join("");
  const finRows = fin ? [
    fin.summary ? stackRow(`<p class="enrich-fin">${esc(fin.summary)}</p>`) : "",
    ...(fin.sources || []).map((s) => stackRow(`${link(s.url, s.title || s.url)}<span class="enrich-meta">${esc(fmtDay(s.date))}</span>`, "", "enrich-news-row")),
  ].join("") : "";
  const insightRows = insightsOf(e).map(([k, v]) => stackRow(`<span class="ap-row-label">${esc(k)}</span><p class="enrich-insight">${esc(v)}</p>`)).join("");
  const peopleRows = peopleOf(e).map((p) => { const li2 = linkedinOf(p.linkedin); return stackRow(`${li2 ? link(li2, p.name) : esc(p.name)}<span class="enrich-meta">${esc(personMeta(p))}</span>`, "", "enrich-news-row"); }).join("");
  const pointRows = pointsOf(e).map((t) => stackRow(`<p class="enrich-insight">${esc(t)}</p>`)).join("");
  return group("Company research", research || lineRow("Nothing found yet"))
    + logoGroupHTML(e)
    + brandCard
    + group("Talking points", pointRows, { tipText: "Openers for a first meeting or email, each tied to something the research found. Check the source before you quote one." })
    + group("Retail media and personalisation", insightRows)
    + group("Key people", peopleRows, { tipText: "Found in public sources by the research. Add the ones you are talking to as contacts." })
    + group("Recent news", newsRows)
    + group(fin && fin.period ? `Recent financials · ${fin.period}` : "Recent financials", finRows);
}

// The findings: company facts, recent news and recent financials, each with its sources and dates.
export function enrichmentHTML(e) {
  if (!e || !e.at) return "";
  const at = enrichedAt(e);
  const facts = [
    ["Head office", e.hq], ["Employees", e.employees], ["Revenue", e.revenue], ["Primary cloud", e.primaryCloud],
    ...(Array.isArray(e.facts) ? e.facts.map((f) => [f.label, f.value]) : []),
  ].filter(([, v]) => v);
  const stack = [...new Set([...(Array.isArray(e.techStack) ? e.techStack : []), ...(Array.isArray(e.vendors) ? e.vendors : [])])];
  const news = Array.isArray(e.news) ? e.news.filter((n) => n && n.title) : [];
  const fin = e.financials && (e.financials.summary || (e.financials.sources || []).length) ? e.financials : null;
  const sources = Array.isArray(e.sources) ? e.sources : [];
  const li = safeUrl(e.linkedinCompany);
  const sites = sitesOf(e);
  return `<div class="enrich-view">
    ${sites ? `<div class="enrich-sites"><p class="enrich-label">Sites</p>${sitesHTML(sites)}</div>` : ""}
    ${websiteGuessOf(e) ? `<p class="enrich-label">Website</p><p class="enrich-line">${websiteGuessOf(e)}</p>` : ""}
    ${e.level === "light" ? '<p class="field-hint enrich-light">Basic profile only: the full research has not been run for this company.</p>' : ""}
    ${e.summary ? `<p class="enrich-summary">${esc(e.summary)}</p>` : ""}
    ${facts.length ? `<dl class="enrich-facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>` : ""}
    ${li ? `<p class="enrich-line">${link(li, "Company LinkedIn page")}</p>` : ""}
    ${stack.length ? `<p class="enrich-label">Tech stack and vendors</p><ul class="lead-stack">${stack.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    ${pointsOf(e).length ? `<p class="enrich-label">Talking points</p><ul class="enrich-news">${pointsOf(e).map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : ""}
    ${insightsOf(e).map(([k, v]) => `<p class="enrich-label">${esc(k)}</p><p class="enrich-insight">${esc(v)}</p>`).join("")}
    ${peopleOf(e).length ? `<p class="enrich-label">Key people</p><ul class="enrich-news">${peopleOf(e).map((p) => `<li>${linkedinOf(p.linkedin) ? link(linkedinOf(p.linkedin), p.name) : esc(p.name)}<span class="enrich-meta">${esc(personMeta(p))}</span></li>`).join("")}</ul>` : ""}
    ${news.length ? `<p class="enrich-label">Recent news</p><ul class="enrich-news">${news.map((n) => `<li>${link(n.url, n.title)}<span class="enrich-meta">${esc([n.source, fmtDay(n.date)].filter(Boolean).join(" · "))}</span></li>`).join("")}</ul>` : ""}
    ${fin ? `<p class="enrich-label">Recent financials${fin.period ? ` · ${esc(fin.period)}` : ""}</p>${fin.summary ? `<p class="enrich-fin">${esc(fin.summary)}</p>` : ""}${(fin.sources || []).length ? `<ul class="enrich-news">${fin.sources.map((s) => `<li>${link(s.url, s.title || s.url)}<span class="enrich-meta">${esc(fmtDay(s.date))}</span></li>`).join("")}</ul>` : ""}` : ""}
    ${at ? `<p class="field-hint enrich-updated">Updated ${esc(at.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))}</p>` : ""}
    ${sources.length ? `<ul class="lead-sources">${sources.map((s) => `<li data-status="${esc(s.status)}">${esc(s.message)}</li>`).join("")}</ul>` : ""}
  </div>`;
}
