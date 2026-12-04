// Promote › Brand Guidelines as a reusable promotion kit (bqnq0hn5knZGk9HJVg4R).
//
// The page is still the team-facing part of backlog-tracker/promote/
// brand-guidelines.md (promote-section.js → teamFacingMd); this module turns
// that Markdown into the kit: one <section> per "## " heading, a sticky
// section nav, and a few fenced blocks the file uses for things Markdown
// can't show:
//
//   ```copy <pillar>      a copy-ready message block (Headline:, Benefit:,
//                         Proof: ×3, CTA:) with a one-click Copy button
//   ```dodont <key>       a side-by-side Do / Don't example; <key> picks the
//                         drawn example (logo, colour, aws, screens, wording)
//   ```checklist          the pre-publish checklist, one tick box per line
//   ```asset              a Reference assets card (title, url, kind, tags,
//                         summary)
//   ```templates retail-media   the retail media slide templates, in deck,
//                         hero slide and LinkedIn carousel formats, light and
//                         dark, every text slot a named data-field
//
// Agents read the same file over MCP, where these blocks are plain, readable
// text. Pure HTML builders (no DOM, no Firestore) so test/brand-kit.test.mjs
// can drive them; bindBrandKit() is the only function that touches the DOM,
// and app.js calls it once for the page.
import { renderMarkdown } from "./docs-markdown.js";

const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// **bold** on already-escaped text (the only inline mark the kit blocks use).
const bold = (s) => s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
const safeHttps = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || "")) ? String(u) : "");

export function kitSlug(title) {
  return "bk-" + (String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "section");
}

// "key: value" lines -> { key: value }; a key may repeat (Proof:), so arrays.
export function kitFields(text) {
  const out = {};
  for (const line of String(text || "").split("\n")) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase().replace(/[^a-z_]/g, "");
    const v = line.slice(i + 1).trim();
    if (!k || !v) continue;
    (out[k] = out[k] || []).push(v);
  }
  return out;
}
const first = (f, k) => (f[k] && f[k][0]) || "";

// ── Copy-ready message blocks ────────────────────────────────────────────
// The text the Copy button puts on the clipboard: the block as plain lines,
// ready to paste into a slide, post or email.
export function copyBlockText(fields) {
  const lines = [first(fields, "headline"), first(fields, "benefit"), ...(fields.proof || []).map((p) => `· ${p}`), first(fields, "cta")];
  return lines.filter(Boolean).join("\n");
}
export function copyBlockHtml(title, body) {
  const f = kitFields(body);
  const proofs = (f.proof || []).map((p) => `<li>${bold(esc(p))}</li>`).join("");
  return `<div class="bk-copy">`
    + `<div class="bk-copy-head"><span class="bk-copy-pillar">${esc(title)}</span>`
    + `<button type="button" class="btn-ghost bk-copy-btn" data-copy="${esc(copyBlockText(f))}" aria-label="Copy the ${esc(title)} message"><span class="material-symbols-outlined" aria-hidden="true">content_copy</span><span class="bk-copy-label">Copy</span></button></div>`
    + `<p class="bk-copy-hl">${esc(first(f, "headline"))}</p>`
    + `<p class="bk-copy-benefit">${bold(esc(first(f, "benefit")))}</p>`
    + (proofs ? `<ul class="bk-copy-proof">${proofs}</ul>` : "")
    + (first(f, "cta") ? `<p class="bk-copy-cta">${esc(first(f, "cta"))}</p>` : "")
    + `</div>`;
}

// ── Do / Don't examples ──────────────────────────────────────────────────
// Each key draws a small, literal-colour example of the two brand surfaces
// (like the partner lockups: they show the surfaces whatever the console
// theme). The AWS Marketplace logo is never drawn or imitated: its place is a
// labelled slot, sized as the rule says.
const LOGO = { light: "img/brand/ph-logo-full-color.svg", dark: "img/brand/ph-logo-white.svg" };
const logoImg = (surface, cls = "") => `<img class="bk-ex-logo ${cls}" src="${LOGO[surface]}" alt="Personalisation Hub logo">`;
const awsSlot = (cls = "") => `<span class="bk-ex-aws ${cls}" title="Official AWS Marketplace logo file from Brand assets">AWS Marketplace logo</span>`;
export const DODONT_KEYS = ["logo", "colour", "aws", "screens", "wording"];
function dodontVisual(key, which, f) {
  const good = which === "do";
  switch (key) {
    case "logo":
      return good
        ? `<div class="bk-ex-pair"><div class="bk-ex-surface light">${logoImg("light")}</div><div class="bk-ex-surface dark">${logoImg("dark")}</div></div>`
        : `<div class="bk-ex-pair"><div class="bk-ex-surface dark"><span class="bk-ex-chip">${logoImg("light")}</span></div><div class="bk-ex-surface light">${logoImg("light", "bk-ex-stretched")}</div></div>`;
    case "colour":
      return good
        ? `<div class="bk-ex-surface dark bk-ex-col"><span class="bk-ex-eyebrow" style="color:#169BC2">Retail media</span><span class="bk-ex-hl">Sell every screen slot</span><span class="bk-ex-dots"><i style="background:#169BC2"></i><i style="background:#169BC2"></i><i style="background:#169BC2"></i></span></div>`
        : `<div class="bk-ex-surface dark bk-ex-col"><span class="bk-ex-eyebrow" style="color:#EF60A7">Retail media</span><span class="bk-ex-hl"><mark>Sell</mark> every screen slot</span><span class="bk-ex-dots"><i style="background:#169BC2"></i><i style="background:#EF60A7"></i><i style="background:#FE9226"></i><i style="background:#60D838"></i></span></div>`;
    case "aws":
      return good
        ? `<div class="bk-ex-surface light bk-ex-slide">${logoImg("light", "bk-ex-logo-top")}<span class="bk-ex-foot"><span class="bk-ex-url">personalisationhub.com</span>${awsSlot()}</span></div>`
        : `<div class="bk-ex-surface light bk-ex-slide">${awsSlot("bk-ex-aws-big")}<span class="bk-ex-foot">${logoImg("light", "bk-ex-logo-small")}</span></div>`;
    case "screens":
      return good
        ? `<div class="bk-ex-device"><div class="bk-ex-screen on"><span class="bk-ex-eyebrow" style="color:#FE9226">Today only</span><span class="bk-ex-hl">Your coffee, on us</span></div></div>`
        : `<div class="bk-ex-device"><div class="bk-ex-screen off"></div></div>`;
    case "wording": {
      const sample = first(f, good ? "do_sample" : "dont_sample");
      return `<div class="bk-ex-surface dark bk-ex-col"><span class="bk-ex-hl">${esc(sample)}</span></div>`;
    }
    default:
      return "";
  }
}
export function dodontHtml(key, body) {
  const f = kitFields(body);
  const tile = (which) => {
    const good = which === "do";
    return `<figure class="bk-dd-tile ${good ? "bk-do" : "bk-dont"}">`
      + `<div class="bk-dd-visual">${dodontVisual(key, which, f)}</div>`
      + `<figcaption><span class="bk-dd-verdict"><span class="material-symbols-outlined" aria-hidden="true">${good ? "check_circle" : "cancel"}</span>${good ? "Do" : "Don't"}</span>${bold(esc(first(f, good ? "do" : "dont")))}</figcaption></figure>`;
  };
  return `<div class="bk-dd" data-example="${esc(key)}">${first(f, "title") ? `<h3>${esc(first(f, "title"))}</h3>` : ""}<div class="bk-dd-row">${tile("do")}${tile("dont")}</div></div>`;
}

// ── Pre-publish checklist ────────────────────────────────────────────────
// Tick boxes for the person building the piece; nothing is saved.
export function checklistHtml(body) {
  const items = String(body || "").split("\n").map((l) => l.replace(/^\s*(?:[-*]\s*)?(?:\[ ?\]\s*)?/, "").trim()).filter(Boolean);
  return `<ul class="bk-checklist">${items.map((t) => `<li><label><input type="checkbox"><span>${bold(esc(t))}</span></label></li>`).join("")}</ul>`;
}

// ── Reference assets gallery ─────────────────────────────────────────────
export function assetHtml(body) {
  const f = kitFields(body);
  const url = safeHttps(first(f, "url"));
  const tags = first(f, "tags").split(/\s*[,·]\s*/).filter(Boolean);
  return `<article class="bk-asset">`
    + `<p class="bk-asset-kind">${esc(first(f, "kind"))}</p>`
    + `<h3 class="bk-asset-title">${esc(first(f, "title"))}</h3>`
    + `<p class="bk-asset-summary">${bold(esc(first(f, "summary")))}</p>`
    + (tags.length ? `<ul class="bk-asset-tags" aria-label="Tags">${tags.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>` : "")
    + (url ? `<a class="bk-asset-open" href="${esc(url)}" target="_blank" rel="noopener">Open<span class="material-symbols-outlined" aria-hidden="true">open_in_new</span></a>` : "")
    + `</article>`;
}

// ── Retail media slide templates ─────────────────────────────────────────
// Five slides to drop into any deck, hero carousel or LinkedIn carousel. The
// copy is the finalised retail media deck's, cut to the brand's length rules
// (headline up to six words). Every text slot is a named field (data-field),
// the same contract as the other templates, so content swaps in directly.
export const RM_FORMATS = [
  { key: "deck", label: "Deck 16:9", ratio: "land", size: "1920×1080" },
  { key: "hero-land", label: "Hero slide 16:9", ratio: "land", size: "1920×1080" },
  { key: "hero-port", label: "Hero slide 9:16", ratio: "port", size: "1080×1920" },
  { key: "linkedin", label: "LinkedIn carousel 4:5", ratio: "four5", size: "1200×1500" },
];
export const RM_SURFACES = [{ key: "light", label: "Light" }, { key: "dark", label: "Dark" }];
export const RETAIL_MEDIA_TEMPLATES = [
  {
    key: "rmn", name: "Retail media network: deal types", layout: "flow", accent: "teal",
    fields: {
      eyebrow: "Retail media network", headline: "Sell every screen slot, your way",
      lede: "Split every screen into slots and sell them through deals. Unsold time passes to auction automatically, at a base CPM.",
      step1_tag: "Direct advertiser", step1_title: "Suppliers and agencies", step1_text: "A fixed price over a period, agreed with the brand or its agency.",
      step2_tag: "Programmatic guaranteed", step2_title: "Reserved through a DSP", step2_text: "A slot sold outright to one buyer at an agreed rate.",
      step3_tag: "Private and open auction", step3_title: "Bid to win", step3_text: "Unsold slots go to real-time bidding with a floor price you set.",
      note: "Offered over the OpenRTB standard to your preferred DSPs.",
    },
  },
  {
    key: "self-service", name: "Advertiser self-service", layout: "flow", accent: "pink",
    fields: {
      eyebrow: "Advertiser self-service", headline: "Brands self-serve, under your rules",
      lede: "Suppliers, brands and agencies run their own campaigns, under your rules.",
      step1_title: "Own login", step1_text: "Each brand or agency sees only its own campaigns and results.",
      step2_title: "Target what you approve", step2_text: "Weather, time, store and loyalty segment, from a list you set.",
      step3_title: "You approve", step3_text: "Every campaign comes to you for approval before it plays.",
      step4_title: "AI builds the creative", step4_text: "To the brand's guidelines, yours, or a mix you agree.",
      note: "Brands sell more in your stores by targeting on your data, without ever receiving the data itself.",
    },
  },
  {
    key: "insights", name: "Insights: retail media team and advertiser", layout: "columns", accent: "teal",
    fields: {
      eyebrow: "Retail media insights", headline: "Insights for you and every brand",
      col1_tag: "For your retail media team", col1_title: "See and grow network revenue",
      col1_item1: "Revenue by DSP and by deal type", col1_item2: "Fill rate and missed revenue by screen", col1_item3: "Performance by banner, store and screen", col1_item4: "Closed-loop attribution from screen to sale",
      col2_tag: "For each advertiser", col2_title: "Results down to the transaction",
      col2_item1: "Their own deals, bookings and spend", col2_item2: "Plays and reach by store and screen", col2_item3: "Sales outcomes at transaction level", col2_item4: "Scoped to their campaigns only",
      note: "The calculation runs inside your AWS account, so advertisers get the outcome, never the customer data.",
    },
  },
  {
    key: "business-case", name: "Business case: two ways your screens pay back", layout: "columns", accent: "orange",
    fields: {
      eyebrow: "The business case", headline: "Two ways your screens pay back",
      col1_tag: "1 · Retail media revenue", col1_title: "New advertising income",
      col1_item1: "Fixed-fee direct deals from day one", col1_item2: "Auctions fill every unsold slot", col1_item3: "Rates rise as more brands and DSPs bid", col1_item4: "Revenue grows with every screen added",
      col2_tag: "2 · In-store sales uplift", col2_title: "More from every visit",
      col2_item1: "Personalised offers lift conversion", col2_item2: "Matched to shopper, weather and time", col2_item3: "Bigger baskets at the checkout", col2_item4: "Measured from screen to sale",
      note: "Both run on one platform, inside your own AWS account.",
    },
  },
  {
    key: "outcomes", name: "Outcomes, not data", layout: "statement", accent: "green",
    fields: {
      eyebrow: "Own your data", headline: "Outcomes, not data",
      lede: "Your customer data never leaves your AWS account.",
      card1_title: "Runs in your own VPC", card1_text: "Deployed in your AWS account and region. Customer data stays with you.",
      card2_title: "Results, never records", card2_text: "Advertisers, agencies and DSPs receive results, never shopper records.",
      card3_title: "Your rules", card3_text: "Consent, purpose and data location stay under your control.",
    },
  },
];

// The named slots a template carries in a format, in order (what the "Slots"
// line shows): its copy, the footer URL, and on deck slides the AWS
// Marketplace logo slot.
export function templateSlots(t, formatKey = "deck") {
  return [...Object.keys(t.fields), "url", ...(formatKey === "deck" ? ["aws_badge"] : [])];
}

const fld = (t, name, tag = "span", cls = "") => (t.fields[name] ? `<${tag} class="${cls}" data-field="${name}">${esc(t.fields[name])}</${tag}>` : "");
function rmBody(t) {
  if (t.layout === "flow") {
    const steps = [1, 2, 3, 4].filter((n) => t.fields[`step${n}_title`]);
    return `<div class="rmt-flow rmt-n${steps.length}">${steps.map((n, i) => `${i ? `<span class="rmt-arrow" aria-hidden="true"></span>` : ""}<div class="rmt-box">`
      + (t.fields[`step${n}_tag`] ? fld(t, `step${n}_tag`, "span", "rmt-tag") : `<span class="rmt-num" aria-hidden="true">${n}</span>`)
      + fld(t, `step${n}_title`, "b") + fld(t, `step${n}_text`, "span", "rmt-txt") + `</div>`).join("")}</div>`;
  }
  if (t.layout === "columns") {
    const col = (c) => `<div class="rmt-box rmt-col">${fld(t, `col${c}_tag`, "span", "rmt-tag")}${fld(t, `col${c}_title`, "b")}<ul>${[1, 2, 3, 4].map((i) => fld(t, `col${c}_item${i}`, "li")).join("")}</ul></div>`;
    return `<div class="rmt-cols">${col(1)}${col(2)}</div>`;
  }
  return `<div class="rmt-cards">${[1, 2, 3].map((i) => `<div class="rmt-box"><span class="rmt-chip" aria-hidden="true"></span>${fld(t, `card${i}_title`, "b")}${fld(t, `card${i}_text`, "span", "rmt-txt")}</div>`).join("")}</div>`;
}
export function retailMediaSlideHtml(t, formatKey = "deck", surface = "dark") {
  const format = RM_FORMATS.find((x) => x.key === formatKey) || RM_FORMATS[0];
  const s = surface === "light" ? "light" : "dark";
  const deck = format.key === "deck";
  return `<div class="rmt-slide rmt-${format.ratio} rmt-${s} rmt-${t.layout} rmt-a-${t.accent}${deck ? " rmt-deck" : ""}" data-template="${esc(t.key)}" data-format="${format.key}">`
    + `<span class="rmt-bar" aria-hidden="true"></span>`
    + `<img class="rmt-logo" src="${LOGO[s]}" alt="Personalisation Hub">`
    + fld(t, Object.keys(t.fields)[0], "p", "rmt-eyebrow") /* the eyebrow slot: always a template's first field */ + fld(t, "headline", "h4", "rmt-hl") + fld(t, "lede", "p", "rmt-lede")
    + `<div class="rmt-body">${rmBody(t)}</div>`
    + fld(t, "note", "p", "rmt-note")
    + `<div class="rmt-foot"><i aria-hidden="true"></i><span data-field="url">personalisationhub.com</span>${deck ? `<span class="rmt-aws" data-field="aws_badge" title="Official AWS Marketplace logo file from Brand assets, smaller than the PH logo">AWS Marketplace logo</span>` : ""}</div>`
    + `</div>`;
}
export function retailMediaGalleryInnerHtml(formatKey = "deck", surface = "dark") {
  const format = RM_FORMATS.find((x) => x.key === formatKey) || RM_FORMATS[0];
  const seg = (name, list, cur) => `<div class="seg bk-seg" role="group" aria-label="${name}">${list.map((x) => `<button type="button" data-rm-${name.toLowerCase()}="${x.key}" aria-pressed="${x.key === cur}">${esc(x.label)}</button>`).join("")}</div>`;
  const slides = RETAIL_MEDIA_TEMPLATES.map((t, i) => `<figure class="bk-rm-item">`
    + `<div class="rmt-frame rmt-frame-${format.ratio}">${retailMediaSlideHtml(t, format.key, surface)}</div>`
    + `<figcaption><b>${String.fromCharCode(97 + i)}. ${esc(t.name)}</b><span>${esc(format.label)} · ${format.size} · ${surface === "light" ? "Light" : "Dark"}</span>`
    + `<span class="bk-rm-slots">Slots: ${templateSlots(t, format.key).map((k) => `<code>${esc(k)}</code>`).join(" ")}</span></figcaption></figure>`).join("");
  return `<div class="bk-rm-controls">${seg("Format", RM_FORMATS, format.key)}${seg("Surface", RM_SURFACES, surface === "light" ? "light" : "dark")}</div>`
    + `<div class="bk-rm-grid bk-rm-${format.ratio}">${slides}</div>`;
}
export function retailMediaGalleryHtml(formatKey = "deck", surface = "dark") {
  return `<div class="bk-rm" data-format="${esc(formatKey)}" data-surface="${esc(surface)}">${retailMediaGalleryInnerHtml(formatKey, surface)}</div>`;
}

// ── The page ─────────────────────────────────────────────────────────────
const KIT_FENCE = /^\s*```(copy|dodont|checklist|asset|templates)\b\s*(.*)$/;
// Markdown body (no "## " headings of its own) -> HTML, kit blocks drawn.
export function kitBodyHtml(md) {
  const lines = String(md || "").split("\n");
  const out = [];
  let buf = [];
  let assets = [];
  const flushMd = () => { if (buf.join("").trim()) out.push(renderMarkdown(buf.join("\n"))); buf = []; };
  const flushAssets = () => { if (assets.length) out.push(`<div class="bk-assets">${assets.join("")}</div>`); assets = []; };
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(KIT_FENCE);
    if (!m) { if (lines[i].trim()) flushAssets(); buf.push(lines[i]); continue; }
    const body = [];
    i += 1;
    while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) { body.push(lines[i]); i += 1; }
    flushMd();
    const text = body.join("\n");
    if (m[1] === "asset") { assets.push(assetHtml(text)); continue; }
    flushAssets();
    if (m[1] === "copy") out.push(copyBlockHtml(m[2].trim(), text));
    else if (m[1] === "dodont") out.push(dodontHtml(m[2].trim(), text));
    else if (m[1] === "checklist") out.push(checklistHtml(text));
    else if (m[1] === "templates" && m[2].trim() === "retail-media") out.push(retailMediaGalleryHtml());
  }
  flushMd();
  flushAssets();
  return out.join("\n");
}

// Team-facing Markdown -> { intro, sections: [{ id, title, body }] }. The
// "# " title line is dropped (the page has its own header).
export function kitSections(md) {
  const intro = []; const sections = [];
  let fence = false;
  for (const line of String(md || "").split("\n")) {
    if (/^\s*```/.test(line)) fence = !fence;
    const h = !fence && line.match(/^##\s+(.+?)\s*$/);
    if (h) { sections.push({ id: kitSlug(h[1]), title: h[1].replace(/\*\*/g, ""), body: [] }); continue; }
    if (!fence && /^#\s/.test(line)) continue;
    (sections.length ? sections[sections.length - 1].body : intro).push(line);
  }
  const seen = new Set();
  for (const s of sections) { let id = s.id; let n = 2; while (seen.has(id)) id = `${s.id}-${n++}`; seen.add(id); s.id = id; s.body = s.body.join("\n"); }
  return { intro: intro.join("\n").trim(), sections };
}

// The whole kit: the sticky section nav, the intro, one <section> per heading.
export function brandKitHtml(md) {
  const { intro, sections } = kitSections(md);
  if (!sections.length) return kitBodyHtml(intro);
  const nav = `<nav class="bk-nav" aria-label="Brand guidelines sections"><div class="bk-nav-scroll">${sections.map((s) => `<button type="button" class="bk-nav-btn" data-bk-target="${s.id}">${esc(s.title)}</button>`).join("")}</div></nav>`;
  return nav
    + (intro ? `<div class="bk-intro">${kitBodyHtml(intro)}</div>` : "")
    + sections.map((s) => `<section class="bk-section" id="${s.id}" aria-labelledby="${s.id}-h"><h2 id="${s.id}-h">${esc(s.title)}</h2>${kitBodyHtml(s.body)}</section>`).join("");
}

// ── Behaviour (the one DOM part) ─────────────────────────────────────────
// One delegated click listener on the page's article: Copy, the section nav,
// and the retail media templates' Format / Surface switches. Re-rendering the
// article keeps working, since nothing is bound to the drawn elements.
function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy") ? resolve() : reject(new Error("copy refused")); } catch (err) { reject(err); } finally { ta.remove(); }
  });
}
export function bindBrandKit(root) {
  if (!root || root.dataset.brandKitBound) return;
  root.dataset.brandKitBound = "1";
  root.addEventListener("click", (e) => {
    const copy = e.target.closest(".bk-copy-btn");
    if (copy && root.contains(copy)) {
      const label = copy.querySelector(".bk-copy-label");
      const icon = copy.querySelector(".material-symbols-outlined");
      copyText(copy.dataset.copy || "").then(() => {
        copy.classList.add("copied");
        if (label) label.textContent = "Copied";
        if (icon) icon.textContent = "check_circle";
        setTimeout(() => { copy.classList.remove("copied"); if (label) label.textContent = "Copy"; if (icon) icon.textContent = "content_copy"; }, 2000);
      }).catch(() => { if (label) label.textContent = "Select and copy"; });
      return;
    }
    const nav = e.target.closest(".bk-nav-btn");
    if (nav && root.contains(nav)) {
      const target = root.querySelector(`#${CSS.escape(nav.dataset.bkTarget || "")}`);
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const sw = e.target.closest("[data-rm-format],[data-rm-surface]");
    const gallery = sw && sw.closest(".bk-rm");
    if (gallery && root.contains(gallery)) {
      if (sw.dataset.rmFormat) gallery.dataset.format = sw.dataset.rmFormat;
      if (sw.dataset.rmSurface) gallery.dataset.surface = sw.dataset.rmSurface;
      gallery.innerHTML = retailMediaGalleryInnerHtml(gallery.dataset.format, gallery.dataset.surface);
    }
  });
}
