// Support › Question bank's addresses. A module of its own, with no imports, because the console
// reads it at start-up and the bank's rules are only needed once the page opens.
// #question-bank[/<question id>][?view=…&q=…&page=…&article=…&industry=…&category=…&status=…&needs=you]
// A filter's values are joined with commas. #question-bank/duplicates and /sync-log are the other views.
export const QB_ROUTE = "#question-bank";
export const VIEWS = ["questions", "duplicates", "sync-log"];
const STATUS_VALUES = ["proposed", "approved", "published", "retired"]; // site-questions-core.js STATUSES
export const LIST_FILTERS = ["page", "article", "industry", "category", "status"];
// Where the bank used to be (Promote › Conversion Funnel) and the addresses of its name, Answer Engine:
// all open the section, whose own address stays #question-bank.
const OLD = /^#(?:promote\/conversion-funnel\/question-bank|promote\/question-bank|support\/question-bank|(?:support\/)?answer-engine|funnel-qb(?:-[a-z]+)*)(?=$|[/?])/;
export function movedQuestionBankHash(hash) {
  const h = String(hash || "");
  return OLD.test(h) ? h.replace(OLD, QB_ROUTE) : "";
}
export const emptyFilters = () => ({ q: "", needs: false, ...Object.fromEntries(LIST_FILTERS.map((k) => [k, []])) });
export function questionBankRoute(hash) {
  const h = String(hash || ""), at = h.indexOf("?");
  const path = at < 0 ? h : h.slice(0, at);
  if (path !== QB_ROUTE && !path.startsWith(`${QB_ROUTE}/`)) return null;
  let part = path.slice(QB_ROUTE.length + 1);
  try { part = decodeURIComponent(part); } catch { /* as typed */ }
  const p = new URLSearchParams(at < 0 ? "" : h.slice(at + 1));
  const filters = emptyFilters();
  filters.q = (p.get("q") || "").trim();
  filters.needs = p.get("needs") === "you";
  for (const k of LIST_FILTERS) filters[k] = [...new Set((p.get(k) || "").split(",").map((v) => v.trim()).filter(Boolean))];
  filters.status = filters.status.filter((s) => STATUS_VALUES.includes(s));
  const view = VIEWS.includes(part) ? part : "questions";
  return { view, id: view === "questions" && part !== "questions" ? part : "", filters };
}
export function questionBankHash({ view = "questions", id = "", filters = emptyFilters() } = {}) {
  const p = [];
  // Slashes and commas are allowed in a hash and read better than %2F.
  const add = (k, v) => p.push(`${k}=${encodeURIComponent(v).replace(/%2F/g, "/").replace(/%2C/g, ",")}`);
  if (filters.q) add("q", filters.q);
  for (const k of LIST_FILTERS) if (filters[k].length) add(k, filters[k].join(","));
  if (filters.needs) add("needs", "you");
  const part = view !== "questions" ? view : id;
  return `${QB_ROUTE}${part ? `/${encodeURIComponent(part)}` : ""}${p.length ? `?${p.join("&")}` : ""}`;
}
export const hasFilters = (f) => Boolean(f.q || f.needs || LIST_FILTERS.some((k) => f[k].length));
