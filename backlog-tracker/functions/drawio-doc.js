"use strict";
// ── Documentation pages synced from a draw.io file in GitHub ──────────────
// Support › Documentation › Architecture & Solution Design carries
// "Personalisation Hub Core Platform Architecture" (docArticles/
// ph-core-platform-architecture). Its diagram is never edited in the console:
// the source of truth is architectural_diagram.drawio on the develop branch of
// offline2online/diagrams, and this module rewrites the page whenever that
// file changes (or whenever someone edited the page by hand).
//
// What it writes, per mirror (SYNCED_DOCS below):
//   • the diagram as SVG and PNG, uploaded to Storage docAssets/<docId>/ and
//     embedded in the page. When the diagrams repo commits its own export
//     beside the .drawio (<name>.drawio.svg, <name>.svg or <name>.png) at or
//     after the .drawio's commit, that export is used (faithful AWS icons);
//     otherwise renderSvg() draws a simplified render (boxes, containers,
//     labels and connectors) and the page says so;
//   • a component inventory generated from the diagram (containers and what
//     sits inside them, plus every labelled connection), as HTML text, so
//     get_documentation and search_console return it;
//   • a link to the source file, the last synced date and commit, and the
//     page's reference note;
//   • source {system: "github", repo, ref, path, url, commit, commitDate,
//     syncedAt, syncStatus, syncError, renderer, bodySha256, svgUrl, pngUrl},
//     the same record shape the board's other repo mirrors keep.
//
// Read access: offline2online/diagrams is private. An admin pastes a
// fine-grained, read-only GitHub token for that one repo into Settings →
// Integrations & MCP (provider "githubdiagrams" in media-keys.js); it is
// stored encrypted and decrypted here only. Until it is there the page exists
// with the ticket's own inventory marked provisional and a "not synced yet"
// line, so it is readable and searchable from day one.
//
// When it runs: index.js calls runIfDue() from a trigger on
// systemStatus/pipeline (written by every backlog automation run, every few
// minutes) and from the hourly aceToGa4 call. runIfDue checks GitHub at most
// every CHECK_INTERVAL_MS; this project cannot create Cloud Scheduler jobs.
//
// Pure module: index.js injects Firestore, Storage, the token reader, sharp
// and fetch, so test/drawio-doc.test.js runs it with no Firebase, no network
// and no credentials.

const zlib = require("zlib");
const crypto = require("crypto");

const CHECK_INTERVAL_MS = 10 * 60 * 1000;
const STATE_DOC = ["systemStatus", "docMirrors"];

const REFERENCE_NOTE = "This page is the reference architecture for AWS funding documents, the AWS Foundational Technical Review (ARCH-001: every AWS service deployed and how they connect) and customer solution designs. Link to this page rather than copying the diagram.";

// The ticket's own inventory: shown, marked provisional, until the first sync
// replaces it with one generated from the diagram.
const SEED_INVENTORY = [
  ["Users", ["Staff (HQ Admin, Staff Tablet)", "Display (Amazon Signage)", "Advertiser (Advertiser team)", "Entering through the Internet Gateway"]],
  ["VPC, public subnets (3 AZ)", ["Internet Gateway", "Application Load Balancer (public, path-based routing, allowed IPs on specific paths)", "NAT Gateway", "Location EC2 (Auto Scaling group)"]],
  ["VPC, private subnets (3 AZ), Amazon EKS cluster", [
    "nginx-proxy ingress (SSL termination, routing)", "Auth & Admin: Auth API, HQ Admin",
    "Location: Location API, Location Socket / GUI, MIST webhook / watcher / snapshot",
    "Background: Background Tasks, JCR API, Notifier / Scheduler", "Retail & Campaign: Retail Admin, Campaign Mobile, Campaigns",
    "Store Queueing: Queueing Engine, Queueing Analyzer, Queueing Socket", "Appointment: Appointment API, Appointment Worker",
    "LLM / GenAI: Bedrock integration", "Observability: gowatcher CDC, Fluentd / Kibana / Grafana"]],
  ["Data stores", ["Amazon RDS for PostgreSQL", "Amazon ElastiCache (Redis)", "Amazon OpenSearch Service (logs) + Kibana"]],
  ["AWS regional services", ["Amazon Kinesis Data Firehose → Amazon S3 → AWS Glue → Amazon Athena", "Amazon Bedrock", "AWS KMS", "Amazon SES (email)", "Amazon SNS (SMS, alarms)", "Amazon ECR"]],
  ["External services", ["MIST", "AEM", "Google Business Profile", "Twilio (SMS alternative)", "Google Maps API", "LLM providers", "Google Calendar", "Sentry", "Google Display & Video 360", "Google Dialogflow"]],
];

const SYNCED_DOCS = [{
  docId: "ph-core-platform-architecture",
  categoryId: "sec-architecture-solution-design",
  title: "Personalisation Hub Core Platform Architecture",
  slug: "personalisation-hub-core-platform-architecture",
  summary: "The current platform architecture diagram, synced from the draw.io source in GitHub, with a component inventory generated from it.",
  keywords: ["architecture", "core platform architecture", "aws", "diagram", "eks", "ftr", "solution design", "draw.io"],
  repo: "offline2online/diagrams",
  ref: "develop",
  path: "architectural_diagram.drawio",
  tokenProvider: "githubdiagrams",
  seedInventory: SEED_INVENTORY,
}];

// ── Small helpers ─────────────────────────────────────────────────────────
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
const fileUrl = (m, commit) => `https://github.com/${m.repo}/blob/${commit || m.ref}/${m.path}`;
const isoDate = (d) => (d instanceof Date ? d : new Date(d)).toISOString();
const dayLabel = (d) => (d instanceof Date ? d : new Date(d)).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k[0] === "#") { const n = k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[k];
  });
}

// A draw.io label is often HTML (html=1): line breaks become " / " only when
// they separate words, everything else is plain text.
function cleanLabel(v) {
  let s = String(v || "");
  s = s.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(div|p|li)>/gi, "\n").replace(/<[^>]+>/g, "");
  s = decodeEntities(decodeEntities(s));
  return s.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}
const oneLine = (label) => String(label || "").split("\n").join(" ");

function parseStyle(s) {
  const out = {};
  for (const part of String(s || "").split(";")) {
    if (!part) continue;
    const i = part.indexOf("=");
    if (i < 0) out[part] = "1";
    else out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

// ── A minimal XML reader (elements and attributes; text is ignored) ──────
function parseXml(xml) {
  const root = { name: "#root", attrs: {}, children: [] };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[2]) { // close
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].name === m[2]) { stack.length = i; break; }
    } else if (m[3]) {
      const attrs = {};
      const ar = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a;
      while ((a = ar.exec(m[4] || ""))) attrs[a[1]] = decodeEntities(a[2] != null ? a[2] : a[3]);
      const el = { name: m[3], attrs, children: [], text: "" };
      top.children.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6] != null || m[1] != null) {
      top.text = (top.text || "") + (m[1] != null ? m[1] : m[6]);
    }
  }
  return root;
}
const kids = (el, name) => (el.children || []).filter((c) => !name || c.name === name);
function findAll(el, name, out = []) {
  for (const c of el.children || []) { if (c.name === name) out.push(c); findAll(c, name, out); }
  return out;
}

// A <diagram>'s content is either an <mxGraphModel> element or, in files
// saved compressed, base64(deflate-raw(encodeURIComponent(xml))).
function inflateDiagram(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;
  if (raw.startsWith("<")) return parseXml(raw);
  const bytes = Buffer.from(raw, "base64");
  let s;
  try { s = zlib.inflateRawSync(bytes).toString("utf8"); } catch { s = bytes.toString("utf8"); }
  try { s = decodeURIComponent(s); } catch { /* already plain */ }
  return parseXml(s);
}

function readCells(modelEl) {
  const rootEl = findAll(modelEl, "root")[0] || modelEl;
  const cells = [];
  for (const el of kids(rootEl)) {
    let cell = el;
    let label;
    if (el.name !== "mxCell") { // <object>/<UserObject label=…><mxCell/></object>
      cell = kids(el, "mxCell")[0];
      if (!cell) continue;
      label = el.attrs.label;
      cell = { ...cell, attrs: { ...cell.attrs, id: el.attrs.id } };
    }
    const a = cell.attrs;
    const geoEl = kids(cell, "mxGeometry")[0];
    let geometry = null;
    if (geoEl) {
      const g = geoEl.attrs;
      const pt = (p) => ({ x: Number(p.attrs.x) || 0, y: Number(p.attrs.y) || 0 });
      const arr = kids(geoEl, "Array").find((x) => x.attrs.as === "points");
      geometry = {
        x: Number(g.x) || 0, y: Number(g.y) || 0, width: Number(g.width) || 0, height: Number(g.height) || 0,
        relative: g.relative === "1",
        points: arr ? kids(arr, "mxPoint").map(pt) : [],
        sourcePoint: (() => { const p = kids(geoEl, "mxPoint").find((x) => x.attrs.as === "sourcePoint"); return p ? pt(p) : null; })(),
        targetPoint: (() => { const p = kids(geoEl, "mxPoint").find((x) => x.attrs.as === "targetPoint"); return p ? pt(p) : null; })(),
      };
    }
    cells.push({
      id: a.id, parent: a.parent || null,
      label: cleanLabel(label != null ? label : a.value),
      style: parseStyle(a.style),
      vertex: a.vertex === "1", edge: a.edge === "1",
      source: a.source || null, target: a.target || null,
      geometry,
    });
  }
  return cells;
}

// The whole file: every page (<diagram>), each with its cells.
function parseDrawio(xml) {
  const doc = parseXml(String(xml || ""));
  const diagrams = findAll(doc, "diagram");
  const pages = [];
  if (diagrams.length) {
    for (const d of diagrams) {
      const model = kids(d, "mxGraphModel")[0] || inflateDiagram(d.text);
      if (model) pages.push({ name: d.attrs.name || `Page ${pages.length + 1}`, cells: readCells(model) });
    }
  } else {
    const model = findAll(doc, "mxGraphModel")[0];
    if (model) pages.push({ name: "Page 1", cells: readCells(model) });
  }
  if (!pages.length || !pages.some((p) => p.cells.length)) throw new Error("not a draw.io file: no diagram found");
  return { pages };
}

// ── Geometry and containment ──────────────────────────────────────────────
function buildModel(page) {
  const byId = new Map(page.cells.map((c) => [c.id, c]));
  const vertices = page.cells.filter((c) => c.vertex && c.geometry);
  const abs = new Map();
  const absOf = (c, depth = 0) => {
    if (abs.has(c.id)) return abs.get(c.id);
    let ox = 0; let oy = 0;
    const p = c.parent && byId.get(c.parent);
    if (p && p.vertex && p.geometry && depth < 50) { const pa = absOf(p, depth + 1); ox = pa.x; oy = pa.y; }
    const g = c.geometry;
    const box = { x: ox + g.x, y: oy + g.y, width: g.width, height: g.height };
    abs.set(c.id, box);
    return box;
  };
  vertices.forEach((v) => absOf(v));
  const area = (b) => b.width * b.height;
  const inside = (a, b) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1 && area(b) > area(a);
  // Edge labels are vertices parented to an edge; they belong to the edge.
  const shapes = vertices.filter((v) => !(byId.get(v.parent) || {}).edge);
  // A vertex's container: its nearest labelled vertex ancestor, else the
  // smallest labelled shape that encloses it (AWS diagrams often lay boxes
  // over a group shape without parenting them).
  const containerOf = new Map();
  for (const v of shapes) {
    let p = byId.get(v.parent);
    let found = null;
    while (p && p.vertex) { if (p.label) { found = p; break; } p = byId.get(p.parent); }
    if (!found) {
      const b = abs.get(v.id);
      let best = null;
      for (const o of shapes) {
        if (o === v || !o.label) continue;
        const ob = abs.get(o.id);
        if (inside(b, ob) && (!best || area(ob) < area(abs.get(best.id)))) best = o;
      }
      found = best;
    }
    containerOf.set(v.id, found ? found.id : null);
  }
  return { byId, vertices: shapes, edges: page.cells.filter((c) => c.edge), abs, containerOf };
}

// An edge's text: its own value, or a label cell parented to it.
function edgeLabelOf(byId, e) {
  if (e.label) return e.label;
  for (const c of byId.values()) if (c.parent === e.id && c.label) return c.label;
  return "";
}

// ── Inventory ─────────────────────────────────────────────────────────────
function inventoryOf(model) {
  const { vertices, containerOf, abs, byId } = model;
  const labelled = vertices.filter((v) => v.label);
  const childrenOf = new Map();
  for (const v of labelled) {
    const k = containerOf.get(v.id) || null;
    if (!childrenOf.has(k)) childrenOf.set(k, []);
    childrenOf.get(k).push(v);
  }
  const reading = (a, b) => { const A = abs.get(a.id); const B = abs.get(b.id); return (A.y - B.y) || (A.x - B.x); };
  const tree = (k, depth = 0) => (childrenOf.get(k) || []).slice().sort(reading).map((v) => ({
    label: oneLine(v.label), children: depth < 12 ? tree(v.id, depth + 1) : [],
  }));
  const nameOf = (id) => { const c = id && byId.get(id); return c ? oneLine(c.label) : ""; };
  const edgeLabel = (e) => oneLine(edgeLabelOf(byId, e));
  const connections = model.edges
    .map((e) => ({ from: nameOf(e.source), to: nameOf(e.target), label: edgeLabel(e) }))
    .filter((c) => c.from && c.to);
  const seen = new Set();
  return {
    groups: tree(null),
    connections: connections.filter((c) => { const k = `${c.from}|${c.to}|${c.label}`; if (seen.has(k)) return false; seen.add(k); return true; }),
  };
}

function inventoryHtml(inv) {
  const list = (nodes) => `<ul>${nodes.map((n) => `<li>${esc(n.label)}${n.children.length ? list(n.children) : ""}</li>`).join("")}</ul>`;
  const parts = [];
  for (const g of inv.groups) {
    if (g.children.length) parts.push(`<h3>${esc(g.label)}</h3>${list(g.children)}`);
  }
  const loose = inv.groups.filter((g) => !g.children.length);
  if (loose.length) parts.push(`<h3>Other components</h3>${list(loose)}`);
  if (inv.connections.length) {
    parts.push(`<h3>Connections</h3><ul>${inv.connections.map((c) => `<li>${esc(c.from)} → ${esc(c.to)}${c.label ? `: ${esc(c.label)}` : ""}</li>`).join("")}</ul>`);
  }
  return parts.join("");
}

// ── Simplified SVG render ─────────────────────────────────────────────────
// Boxes, containers, labels and connectors in the platform's own tokens
// (Roboto, #333333 text, #d9d9d9 borders, #169bc2 connectors). AWS icon
// shapes are drawn as labelled tiles; a committed export replaces all this.
const PAD = 20;
function wrap(text, width, size) {
  const max = Math.max(4, Math.floor(width / (size * 0.55)));
  const out = [];
  for (const para of String(text).split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      if (!line) line = word;
      else if ((line + " " + word).length <= max) line += " " + word;
      else { out.push(line); line = word; }
    }
    if (line) out.push(line);
  }
  return out;
}
function textBlock(lines, x, y, size, anchor, weight) {
  return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}"${weight ? ` font-weight="${weight}"` : ""} fill="#333333">${lines.map((l, i) => `<tspan x="${x}" dy="${i ? size * 1.25 : 0}">${esc(l)}</tspan>`).join("")}</text>`;
}
const colour = (v, fallback) => (v && /^#[0-9a-f]{3,8}$/i.test(v) ? v : v === "none" ? "none" : fallback);

function clipToBox(from, box) {
  // Where the line from the box's centre towards `from` leaves the box.
  const cx = box.x + box.width / 2; const cy = box.y + box.height / 2;
  const dx = from.x - cx; const dy = from.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = dx ? (box.width / 2) / Math.abs(dx) : Infinity;
  const sy = dy ? (box.height / 2) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy, 1);
  return { x: cx + dx * s, y: cy + dy * s };
}

function renderSvg(model) {
  const { vertices, abs, edges, byId, containerOf } = model;
  if (!vertices.length) throw new Error("the diagram has no shapes to draw");
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  const grow = (x, y) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  for (const v of vertices) { const b = abs.get(v.id); grow(b.x, b.y); grow(b.x + b.width, b.y + b.height + 28); }
  for (const e of edges) for (const p of (e.geometry && e.geometry.points) || []) grow(p.x, p.y);
  const W = Math.ceil(maxX - minX + PAD * 2); const H = Math.ceil(maxY - minY + PAD * 2);
  const T = (x, y) => ({ x: Math.round((x - minX + PAD) * 10) / 10, y: Math.round((y - minY + PAD) * 10) / 10 });
  const depth = (v) => { let d = 0; let k = containerOf.get(v.id); while (k && d < 50) { d++; k = containerOf.get(k); } return d; };
  const isContainer = (v) => vertices.some((o) => containerOf.get(o.id) === v.id);
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Roboto, 'Helvetica Neue', Helvetica, Arial, sans-serif">`);
  out.push(`<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#169bc2"/></marker></defs>`);
  out.push(`<rect width="${W}" height="${H}" fill="#ffffff"/>`);
  const ordered = vertices.slice().sort((a, b) => depth(a) - depth(b));
  for (const v of ordered) {
    const b = abs.get(v.id); const p = T(b.x, b.y); const st = v.style;
    if (st.edgeLabel || st.text === "1" && !v.label) continue;
    const container = isContainer(v) || st.container === "1" || /group|swimlane/i.test(st.shape || "") || "swimlane" in st;
    const icon = /^mxgraph\.(aws|aws3|aws4|gcp|azure)/.test(st.shape || st.resIcon || "") && !container;
    const textOnly = "text" in st && !container;
    if (!textOnly) {
      const fill = container ? colour(st.fillColor, "none") : icon ? "rgba(22,155,194,0.10)" : colour(st.fillColor, "#ffffff");
      const stroke = colour(st.strokeColor, container ? "#8c8c8c" : "#d9d9d9");
      const dash = st.dashed === "1" ? ' stroke-dasharray="6 4"' : "";
      const rx = st.rounded === "1" || icon ? 6 : container ? 8 : 0;
      if (st.shape === "ellipse" || "ellipse" in st) out.push(`<ellipse cx="${p.x + b.width / 2}" cy="${p.y + b.height / 2}" rx="${b.width / 2}" ry="${b.height / 2}" fill="${fill}" stroke="${stroke}"${dash}/>`);
      else out.push(`<rect x="${p.x}" y="${p.y}" width="${b.width}" height="${b.height}" rx="${rx}" fill="${fill}" stroke="${stroke}"${dash}/>`);
    }
    if (!v.label) continue;
    const size = Math.min(Number(st.fontSize) || (container ? 13 : 12), 18);
    if (container) {
      out.push(textBlock(wrap(v.label, Math.max(b.width - 16, 60), size), p.x + 8, p.y + size + 6, size, "start", 500));
    } else if (icon || st.verticalLabelPosition === "bottom") {
      out.push(textBlock(wrap(v.label, Math.max(b.width + 40, 80), 11), p.x + b.width / 2, p.y + b.height + 14, 11, "middle"));
    } else {
      const lines = wrap(v.label, Math.max(b.width - 8, 40), size);
      const y0 = p.y + b.height / 2 - ((lines.length - 1) * size * 1.25) / 2 + size * 0.35;
      out.push(textBlock(lines, p.x + b.width / 2, y0, size, "middle"));
    }
  }
  for (const e of edges) {
    const s = e.source && byId.get(e.source); const t = e.target && byId.get(e.target);
    const g = e.geometry || { points: [] };
    const sb = s && abs.get(s.id); const tb = t && abs.get(t.id);
    const mids = (g.points || []).map((q) => ({ x: q.x, y: q.y }));
    const centre = (bx) => ({ x: bx.x + bx.width / 2, y: bx.y + bx.height / 2 });
    let a = sb ? null : g.sourcePoint; let z = tb ? null : g.targetPoint;
    if (sb) a = clipToBox(mids[0] || (tb ? centre(tb) : z || centre(sb)), sb);
    if (tb) z = clipToBox(mids[mids.length - 1] || (sb ? centre(sb) : a || centre(tb)), tb);
    if (!a || !z) continue;
    const pts = [a, ...mids, z].map((q) => T(q.x, q.y));
    const st = e.style;
    const stroke = colour(st.strokeColor, "#169bc2");
    const dash = st.dashed === "1" ? ' stroke-dasharray="6 4"' : "";
    const start = st.startArrow && st.startArrow !== "none" ? ' marker-start="url(#arrow)"' : "";
    const end = st.endArrow === "none" ? "" : ' marker-end="url(#arrow)"';
    out.push(`<polyline points="${pts.map((q) => `${q.x},${q.y}`).join(" ")}" fill="none" stroke="${stroke}" stroke-width="1.5"${dash}${start}${end}/>`);
    const label = edgeLabelOf(byId, e);
    if (label) {
      const mid = pts[Math.floor(pts.length / 2) - (pts.length % 2 ? 0 : 1)]; const nxt = pts[Math.min(pts.length - 1, Math.floor(pts.length / 2))];
      const mx = (mid.x + nxt.x) / 2; const my = (mid.y + nxt.y) / 2;
      const lines = wrap(label, 140, 10);
      const w = Math.min(150, Math.max(...lines.map((l) => l.length)) * 5.6 + 8);
      out.push(`<rect x="${mx - w / 2}" y="${my - 9}" width="${w}" height="${lines.length * 12.5 + 4}" fill="#ffffff" opacity="0.9"/>`);
      out.push(textBlock(lines, mx, my + 2, 10, "middle"));
    }
  }
  out.push("</svg>");
  return out.join("");
}

// ── Page body ─────────────────────────────────────────────────────────────
function statusLine(m, src, now) {
  if (src && src.commit) {
    return `<p><strong>Source:</strong> <a href="${esc(fileUrl(m, src.commit))}">${esc(m.repo)} · ${esc(m.ref)} · ${esc(m.path)}</a><br>` +
      `<strong>Last synced:</strong> ${esc(dayLabel(src.syncedAt || now))} from commit <code>${esc(String(src.commit).slice(0, 7))}</code>` +
      `${src.commitDate ? ` (committed ${esc(dayLabel(src.commitDate))})` : ""}</p>`;
  }
  return `<p><strong>Source:</strong> <a href="${esc(fileUrl(m))}">${esc(m.repo)} · ${esc(m.ref)} · ${esc(m.path)}</a></p>`;
}

function syncedBody(m, { svgUrl, pngUrl, renderer, inventory, commit, commitDate, syncedAt }) {
  return [
    `<div class="callout callout-note"><p>This page is generated from the draw.io file in GitHub and is rewritten whenever that file changes. Edit the diagram there, not here.</p></div>`,
    statusLine(m, { commit, commitDate, syncedAt }, syncedAt),
    `<h2>Diagram</h2>`,
    `<p><img src="${esc(svgUrl)}" alt="${esc(m.title)} diagram"></p>`,
    `<p><a href="${esc(svgUrl)}">Open the diagram as SVG</a> · <a href="${esc(pngUrl)}">Open the diagram as PNG</a> · <a href="${esc(fileUrl(m, commit))}">Open the draw.io source</a></p>`,
    renderer === "simplified" ? `<p><em>Simplified render drawn from the draw.io file: shapes appear as labelled boxes. Open the source in draw.io for the full diagram.</em></p>` : "",
    `<h2>Component inventory</h2>`,
    `<p>Generated from the diagram's containers and labels.</p>`,
    inventoryHtml(inventory),
    `<h2>Using this page</h2>`,
    `<p>${esc(REFERENCE_NOTE)}</p>`,
  ].filter(Boolean).join("\n");
}

function seedBody(m, { syncStatus, syncError } = {}) {
  const why = syncStatus === "needs-access"
    ? "Not synced yet: read access to the diagrams repository has not been set up (an admin adds the read-only GitHub token under Settings → Integrations &amp; MCP)."
    : `Not synced yet${syncError ? `: ${esc(syncError)}` : "."}`;
  const inv = m.seedInventory.map(([h, items]) => `<h3>${esc(h)}</h3><ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`).join("");
  return [
    `<div class="callout callout-important"><p>${why} The diagram image appears here after the first sync.</p></div>`,
    statusLine(m, null),
    `<h2>Component inventory</h2>`,
    `<p><em>Provisional, taken from the request that created this page. Replaced by an inventory generated from the diagram on the first sync.</em></p>`,
    inv,
    `<h2>Using this page</h2>`,
    `<p>${esc(REFERENCE_NOTE)}</p>`,
  ].join("\n");
}

// ── Sync ──────────────────────────────────────────────────────────────────
function createDocMirrorSync({ db, fetch: fetchImpl = globalThis.fetch, getToken, upload, toPng, now = () => new Date(), logger = console, mirrors = SYNCED_DOCS, serverTimestamp = () => now() }) {
  const gh = async (token, path, accept = "application/vnd.github+json") => {
    const res = await fetchImpl(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: accept, "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ph-agent-console-doc-sync" },
    });
    return res;
  };
  const latestCommit = async (token, m, path) => {
    const res = await gh(token, `/repos/${m.repo}/commits?sha=${encodeURIComponent(m.ref)}&path=${encodeURIComponent(path)}&per_page=1`);
    if (res.status === 401 || res.status === 403) { const e = new Error(`GitHub refused the token (HTTP ${res.status})`); e.status = "needs-access"; throw e; }
    if (res.status === 404) { const e = new Error(`${m.repo} (${m.ref}) not found with this token (HTTP 404)`); e.status = "needs-access"; throw e; }
    if (!res.ok) throw new Error(`GitHub commits lookup failed (HTTP ${res.status})`);
    const list = await res.json();
    const c = Array.isArray(list) && list[0];
    if (!c) return null;
    return { sha: c.sha, date: (c.commit && c.commit.committer && c.commit.committer.date) || null };
  };
  const fileAt = async (token, m, path, sha, binary) => {
    const res = await gh(token, `/repos/${m.repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`, "application/vnd.github.raw");
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub file read failed for ${path} (HTTP ${res.status})`);
    return binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
  };
  // A committed export is used only when it is at least as new as the .drawio.
  const findExport = async (token, m, drawioCommit) => {
    const base = m.path.replace(/\.drawio$/i, "");
    for (const [p, type] of [[`${m.path}.svg`, "svg"], [`${base}.svg`, "svg"], [`${m.path}.png`, "png"], [`${base}.png`, "png"]]) {
      const c = await latestCommit(token, m, p).catch(() => null);
      if (!c) continue;
      if (drawioCommit.date && c.date && new Date(c.date) < new Date(drawioCommit.date)) continue;
      const body = await fileAt(token, m, p, drawioCommit.sha, true);
      if (body && body.length) return { path: p, type, body };
    }
    return null;
  };

  async function ensureSeed(m, docRef, existing, status) {
    const fields = {};
    const src = (existing && existing.source) || {};
    if (!existing) {
      const siblings = await db.collection("docArticles").where("categoryId", "==", m.categoryId).get();
      const order = siblings.docs.reduce((mx, d) => Math.max(mx, Number((d.data() || {}).order) || 0), 0) + 1;
      Object.assign(fields, {
        categoryId: m.categoryId, title: m.title, slug: m.slug, summary: m.summary, keywords: m.keywords,
        docType: "reference", status: "published", needsReview: false, order, createdAt: serverTimestamp(),
      });
    }
    if (src.commit) {
      // Already synced once: keep the last good page, record the problem.
      await docRef.set({ source: { ...src, syncStatus: status.syncStatus, syncError: status.syncError || null, checkedAt: isoDate(now()) } }, { merge: true });
      return;
    }
    const bodyMd = seedBody(m, status);
    await docRef.set({
      ...fields, bodyMd, updatedAt: serverTimestamp(),
      source: { system: "github", repo: m.repo, ref: m.ref, path: m.path, url: fileUrl(m), commit: null, syncStatus: status.syncStatus, syncError: status.syncError || null, checkedAt: isoDate(now()), bodySha256: sha256(bodyMd) },
    }, { merge: true });
  }

  async function syncOne(m, { force = false } = {}) {
    const docRef = db.collection("docArticles").doc(m.docId);
    const snap = await docRef.get();
    const existing = snap.exists ? snap.data() : null;
    const src = (existing && existing.source) || {};
    let token = "";
    try { token = String((await getToken(m.tokenProvider)) || "").trim(); } catch (err) { logger.warn("doc mirror: token read failed", { docId: m.docId, error: String(err.message || err) }); }
    if (!token) { await ensureSeed(m, docRef, existing, { syncStatus: "needs-access" }); return { docId: m.docId, status: "needs-access" }; }
    let head;
    try {
      head = await latestCommit(token, m, m.path);
      if (!head) throw new Error(`${m.path} not found on ${m.ref}`);
    } catch (err) {
      const status = { syncStatus: err.status || "error", syncError: String(err.message || err).slice(0, 300) };
      await ensureSeed(m, docRef, existing, status);
      return { docId: m.docId, ...status };
    }
    const handEdited = existing && src.bodySha256 && sha256(existing.bodyMd || "") !== src.bodySha256;
    if (!force && src.commit === head.sha && !handEdited && src.syncStatus === "ok") {
      await docRef.set({ source: { ...src, checkedAt: isoDate(now()) } }, { merge: true });
      return { docId: m.docId, status: "unchanged", commit: head.sha };
    }
    try {
      const xml = await fileAt(token, m, m.path, head.sha, false);
      if (xml == null) throw new Error(`${m.path} could not be read at ${head.sha.slice(0, 7)}`);
      const parsed = parseDrawio(xml);
      const model = buildModel(parsed.pages[0]);
      const inventory = inventoryOf(model);
      const exp = await findExport(token, m, head);
      let svg; let png; let renderer;
      if (exp && exp.type === "svg") { svg = exp.body; png = await toPng(svg); renderer = "export"; }
      else if (exp && exp.type === "png") { svg = Buffer.from(renderSvg(model)); png = exp.body; renderer = "export"; }
      else { svg = Buffer.from(renderSvg(model)); png = await toPng(svg); renderer = "simplified"; }
      const short = head.sha.slice(0, 12);
      const svgUrl = await upload(`docAssets/${m.docId}/architecture-${short}.svg`, svg, "image/svg+xml");
      const pngUrl = await upload(`docAssets/${m.docId}/architecture-${short}.png`, png, "image/png");
      const syncedAt = now();
      const bodyMd = syncedBody(m, { svgUrl, pngUrl, renderer, inventory, commit: head.sha, commitDate: head.date, syncedAt });
      const base = existing ? {} : await (async () => {
        const siblings = await db.collection("docArticles").where("categoryId", "==", m.categoryId).get();
        const order = siblings.docs.reduce((mx, d) => Math.max(mx, Number((d.data() || {}).order) || 0), 0) + 1;
        return { categoryId: m.categoryId, slug: m.slug, keywords: m.keywords, docType: "reference", status: "published", needsReview: false, order, createdAt: serverTimestamp() };
      })();
      await docRef.set({
        ...base, title: m.title, summary: m.summary, bodyMd, updatedAt: serverTimestamp(),
        source: {
          system: "github", repo: m.repo, ref: m.ref, path: m.path, url: fileUrl(m, head.sha),
          commit: head.sha, commitDate: head.date, syncedAt: isoDate(syncedAt), lastUpdated: head.date ? String(head.date).slice(0, 10) : null,
          checkedAt: isoDate(syncedAt), syncStatus: "ok", syncError: null, renderer, exportPath: exp ? exp.path : null,
          svgUrl, pngUrl, bodySha256: sha256(bodyMd),
          components: inventory.groups.length, connections: inventory.connections.length,
        },
      }, { merge: true });
      return { docId: m.docId, status: "synced", commit: head.sha, renderer, handEdited: Boolean(handEdited) };
    } catch (err) {
      const status = { syncStatus: "error", syncError: String(err.message || err).slice(0, 300) };
      logger.warn("doc mirror sync failed", { docId: m.docId, error: status.syncError });
      await ensureSeed(m, docRef, existing, status);
      return { docId: m.docId, ...status };
    }
  }

  // At most every CHECK_INTERVAL_MS, claimed in a transaction so two
  // triggers firing together don't both call GitHub.
  async function runIfDue({ force = false } = {}) {
    const ref = db.collection(STATE_DOC[0]).doc(STATE_DOC[1]);
    const t = now();
    const due = await db.runTransaction(async (tx) => {
      const s = await tx.get(ref);
      const last = s.exists ? Date.parse((s.data() || {}).lastRunAt || "") : NaN;
      if (!force && Number.isFinite(last) && t.getTime() - last < CHECK_INTERVAL_MS) return false;
      tx.set(ref, { lastRunAt: isoDate(t) }, { merge: true });
      return true;
    });
    if (!due) return { skipped: "not due" };
    const results = [];
    for (const m of mirrors) {
      try { results.push(await syncOne(m, { force })); } catch (err) { results.push({ docId: m.docId, status: "error", syncError: String(err.message || err).slice(0, 300) }); }
    }
    await ref.set({ lastResults: results.map((r) => ({ docId: r.docId, status: r.status || r.syncStatus || "error", error: r.syncError || null, commit: r.commit || null })), finishedAt: isoDate(now()) }, { merge: true });
    return { results };
  }

  return { runIfDue, syncOne };
}

module.exports = {
  SYNCED_DOCS, REFERENCE_NOTE, CHECK_INTERVAL_MS,
  parseDrawio, parseXml, cleanLabel, parseStyle, buildModel, inventoryOf, inventoryHtml, renderSvg,
  syncedBody, seedBody, createDocMirrorSync,
};
