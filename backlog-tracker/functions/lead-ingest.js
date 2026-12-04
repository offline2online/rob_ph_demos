// Promote › Leads: website lead submissions.
//   POST /leadIngest/v1/submit   header X-Lead-Key: <LEAD_INGEST_KEY>   JSON or form body
// Called server-to-server by personalisationhub.com (the key never reaches a
// browser). Each submission is matched to a Prospects (TAM) record by the
// company name and the contact's business email domain, in the country it
// gives (prospects-core.js planInbound). One lead per TAM record: the first
// person creates it (source "website", with the page and industry), the next
// one from the same company and country is added to it as a contact and counted
// in inboundCount. No matching record: a new one is made for that company and
// country and linked to the lead; creating it starts enrichment (lead-enrich.js
// onEnrichWrite runs on every new TAM record and lead).
//   POST /leadIngest/v1/brand    same key   {company, email?, country?}
// The company's logos for a branded walkthrough demo, when the company is in
// the Prospects (TAM) database or is a lead: {found, name, industry,
// logos: {light, dark, icon}}. light is the logo for light backgrounds, dark
// the one for dark backgrounds, icon the square site icon; each is an image
// address in the console's own storage, or "". Only logos that passed the
// Company logo standard (REQUIREMENTS.md) are returned, never a hotlink.
// darkFromLight is true only when there is no dark logo and the light one is a
// single colour, so the demo can show it in white (CSS filter: brightness(0)
// invert(1)); a multi-colour light logo with no dark one gives false. Nothing else about the record is returned, and a company
// that is not listed answers {found: false}. The company is found by its
// email's business domain (the record's website or any of its emailDomains),
// else by name: exactly, by one of its altNames, or without legal suffixes and
// a trailing country ("Coles Supermarkets Pty Ltd", "7-Eleven"); a name that
// fits two companies the visitor's country can't separate finds nothing
// (prospects-core.js matchBrand). Nothing about the lookup is logged. Called server-to-server like
// /submit, so the key and the list of companies never reach a browser.
// A company with a walkthrough brand (walkthrough-brand.js: Yum! Brands -> KFC,
// CP Group -> 7-Eleven) answers with the BRAND's logos instead of its own when
// at least one of the brand's logos passed the standard; otherwise with its own,
// as before. The shape is the same and name stays the company's: the walkthrough
// keeps showing the name the visitor typed, only the logo changes.
// Anyone from AWS is added as a contact on the AWS record instead of a lead.
// A submission with test=true is stored as a test lead: it is never matched
// with a real lead or a TAM record, and is excluded from enrichment
// (lead-enrich.js) and the MCP tools (leads.js).
// A submission with lead_type (or leadType) "operator" or "Network operator inquiry"
// (the Run Your Own RMN page's product tour gate) is an individual, not a company:
// it becomes a network operator inquiry (leadType "operator", Applied stage) with the person as its contact,
// and never touches Prospects (TAM), the AWS record, company matching or
// enrichment. The same email again (same test flag) is the same person: the
// submission is added to their lead's website activity and inbound count.
// network_industry (the industry they want to run their network in) and message
// (the Request further information form) are kept on operator.networkIndustry /
// operator.message, and form ("request" or "tour") on operator.form. On a repeat
// submission a new industry replaces the old one (a blank one is filled), and a
// new message is added to the lead's history as a dated note; the first message
// is never overwritten.
"use strict";
const crypto = require("crypto");
const { FieldValue } = require("firebase-admin/firestore");
const core = require("./leads-core");
const tam = require("./prospects-core");
const wb = require("./walkthrough-brand");

const keyMatches = (given, want) => {
  const a = crypto.createHash("sha256").update(String(given || "")).digest();
  const b = crypto.createHash("sha256").update(String(want || "")).digest();
  // "unset" is the placeholder deploy-backlog-tracker.yml stores when the
  // LEAD_INGEST_KEY repo secret is empty: it means no key, never a key.
  return Boolean(want) && want !== "unset" && crypto.timingSafeEqual(a, b);
};

function createLeadIngest({ db, key, logger, now = () => new Date() }) {
  const send = (res, status, body) => res.status(status).set("Cache-Control", "no-store").json(body);
  const nameKey = (n) => String(n || "").trim().toLowerCase();
  const BY = "website";
  const stamps = () => ({ updatedAt: FieldValue.serverTimestamp(), updatedByEmail: BY });

  // The lead as the website first creates it.
  const newLead = (r, entry, extra) => ({
    ...r.fields, websiteActivity: [entry], customerAccount: null, gaClientIds: core.mergeGaClientIds([], r.ga), ...(extra || {}),
    createdAt: FieldValue.serverTimestamp(), stageChangedAt: FieldValue.serverTimestamp(), createdByEmail: BY, ...stamps(),
  });
  // The same company and country again: keep what is there, fill blanks, add the contact, count it.
  async function addToLead(ref, cur, r, entry, extra) {
    const m = core.mergeInbound(cur, r.fields, r.contact ? [r.contact] : []);
    await ref.update({
      company: m.company, contacts: m.contacts, inboundCount: m.inboundCount,
      ...(cur.sourcePage ? {} : { sourcePage: r.fields.sourcePage, sourceIndustry: r.fields.sourceIndustry }),
      ...(cur.sourceLabel ? {} : { sourceLabel: r.fields.sourceLabel }),
      ...(cur.sourceDetail ? {} : { sourceDetail: r.fields.sourceDetail }),
      websiteActivity: [...cur.websiteActivity.map(({ atMs, ...a }) => a), entry].slice(-core.LIMITS.activity),
      ...(r.ga ? { gaClientIds: core.mergeGaClientIds(cur.gaClientIds, r.ga) } : {}),
      ...(extra || {}), ...stamps(),
    });
  }

  // A test lead (and a company name no TAM record can hold) keeps the old by-name merge.
  async function byName(r, entry) {
    const col = db.collection("leads");
    const existing = (await col.get()).docs
      .find((d) => (d.data().test === true) === r.test && nameKey((d.data().company || {}).name) === nameKey(r.fields.company.name));
    if (!existing) {
      const ref = await col.add(newLead(r, entry, { inboundCount: 1 }));
      return [201, { ok: true, leadId: ref.id, created: true, test: r.test }];
    }
    await addToLead(existing.ref, core.normaliseLead(existing.id, existing.data()), r, entry);
    return [200, { ok: true, leadId: existing.id, created: false, test: r.test }];
  }

  async function intoTam(r, entry) {
    const [pSnap, lSnap] = await Promise.all([db.collection("prospects").get(), db.collection("leads").get()]);
    const prospects = pSnap.docs.map((d) => tam.normaliseProspect(d.id, d.data()));
    const leads = lSnap.docs.map((d) => core.normaliseLead(d.id, d.data()));
    const plan = tam.planInbound({ prospects, leads, company: r.fields.company, contact: r.contact });
    if (plan.kind === "none") return byName(r, entry);
    const pRef = db.collection("prospects").doc(plan.prospectId);

    if (plan.kind === "aws") {
      const contact = tam.awsContactFrom(r.contact, now().toISOString().slice(0, 10));
      const contacts = tam.mergeContact(plan.prospect ? plan.prospect.contacts : [], contact);
      if (plan.createProspect) await pRef.set({ ...plan.createProspect, contacts, createdAt: FieldValue.serverTimestamp(), createdByEmail: BY, ...stamps() });
      else await pRef.update({ contacts, ...stamps() });
      return [200, { ok: true, aws: true, leadId: null, prospectId: plan.prospectId, created: false, test: false }];
    }

    const link = { leadId: plan.leadId, status: "converted" };
    if (plan.createProspect) {
      await pRef.set({ ...plan.createProspect, ...link, createdAt: FieldValue.serverTimestamp(), createdByEmail: BY, ...stamps() });
    } else if (plan.linkProspect) await pRef.update({ ...link, ...stamps() });
    const out = { ok: true, leadId: plan.leadId, prospectId: plan.prospectId, prospectCreated: Boolean(plan.createProspect), matchedBy: plan.how, test: false };
    if (plan.lead) {
      const ref = lSnap.docs.find((d) => d.id === plan.lead.id).ref;
      await addToLead(ref, plan.lead, r, entry, plan.lead.prospectId ? {} : { prospectId: plan.prospectId });
      return [200, { ...out, created: false }];
    }
    await db.collection("leads").doc(plan.leadId).set(newLead(r, entry, { prospectId: plan.prospectId, inboundCount: 1 }));
    return [201, { ...out, created: true }];
  }

  // A network operator inquiry: matched to an earlier one only by email.
  async function operator(r, entry) {
    const col = db.collection("leads");
    const email = nameKey(r.contact.email);
    const existing = email ? (await col.get()).docs.find((d) => {
      const x = d.data() || {};
      return x.leadType === "operator" && (x.test === true) === r.test && (x.contacts || []).some((c) => nameKey(c && c.email) === email);
    }) : null;
    if (!existing) {
      const ref = await col.add(newLead(r, entry, { inboundCount: 1 }));
      return [201, { ok: true, leadId: ref.id, created: true, leadType: "operator", test: r.test }];
    }
    const cur = core.normaliseLead(existing.id, existing.data());
    const was = cur.operator || { region: "", background: "", audience: "", networkIndustry: "", message: "", form: "" };
    const nw = r.fields.operator;
    // A new message never overwrites the first: it goes in the history, dated.
    const newMessage = nw.message && was.message && nw.message !== was.message;
    const history = newMessage
      ? core.appendHistory(cur.history.map(({ atMs, ...h }) => h), core.historyEntry(BY, "note", `Website message (${entry.at.slice(0, 10)}): ${nw.message}`, entry.at))
      : null;
    const contacts = cur.contacts.map(({ enrichment, ...c }) => (enrichment ? { ...c, enrichment } : c));
    const i = contacts.findIndex((c) => nameKey(c.email) === email);
    if (i >= 0) for (const k of ["name", "linkedin"]) if (!contacts[i][k] && r.contact[k]) contacts[i][k] = r.contact[k];
    await existing.ref.update({
      contacts, inboundCount: (cur.inboundCount || 0) + 1,
      operator: {
        region: was.region || nw.region, background: was.background || nw.background, audience: was.audience || nw.audience,
        networkIndustry: nw.networkIndustry || was.networkIndustry, message: was.message || nw.message, form: nw.form || was.form,
      },
      ...(history ? { history } : {}),
      ...(cur.sourcePage ? {} : { sourcePage: r.fields.sourcePage }),
      ...(cur.sourceLabel ? {} : { sourceLabel: r.fields.sourceLabel }),
      websiteActivity: [...cur.websiteActivity.map(({ atMs, ...a }) => a), entry].slice(-core.LIMITS.activity),
      ...(r.ga ? { gaClientIds: core.mergeGaClientIds(cur.gaClientIds, r.ga) } : {}),
      ...stamps(),
    });
    return [200, { ok: true, leadId: existing.id, created: false, leadType: "operator", test: r.test }];
  }

  // The logos one record carries that meet the Company logo standard
  // (REQUIREMENTS.md → "Company logo standard"; functions/logo-standard.js):
  // each slot's check passed and the file is in the console's own storage
  // (rule 7). A logo that was never checked, failed, or points at someone
  // else's server is never returned. lightSingle: the light logo is one colour,
  // so showing it in white on a dark background reads correctly (rule 5).
  const STORED = "https://firebasestorage.googleapis.com/v0/b/backlog-tracker-e4ed2.firebasestorage.app/o/brand%2F";
  const LOGO_RULE = require("./logo-standard").RULE;
  const logosOf = (e) => {
    const x = e && typeof e === "object" ? e : {};
    const checks = x.logoRule === LOGO_RULE && x.logoCheck && typeof x.logoCheck === "object" ? x.logoCheck : {};
    const ok = (k) => { const c = checks[k]; return c && c.ok === true && typeof c.url === "string" && c.url.startsWith(STORED) ? c.url : ""; };
    return { logos: { light: ok("light"), dark: ok("dark"), icon: ok("icon") }, lightSingle: Boolean(ok("light") && checks.light.singleColour === true) };
  };
  // A record's walkthrough brand logos, when it has a brand with at least one
  // logo that passed the standard and is in storage; null otherwise (the
  // company's own logos are used).
  const useBrand = (data) => { const w = wb.brandOf(data); if (!w) return null; const got = wb.brandLogosOf(w); return got.any ? got : null; };
  async function brand(body) {
    const name = String(body.company || "").trim().slice(0, 120);
    const email = String(body.email || "").trim().slice(0, 200);
    if (!name && !email) return [400, { error: "company or email is required" }];
    const [pSnap, lSnap] = await Promise.all([db.collection("prospects").get(), db.collection("leads").get()]);
    const raw = new Map(pSnap.docs.map((d) => [d.id, d.data() || {}]));
    const country = String(body.country || "");
    const prospects = pSnap.docs.map((d) => tam.normaliseProspect(d.id, d.data())).filter((p) => !tam.isAwsProspect(p));
    // matchBrand: an email domain (website or emailDomains) beats a name; then the
    // exact name, an alternative name, the name without legal suffixes. A name
    // that fits two companies the visitor's country can't separate finds nothing.
    const m = tam.matchBrand(prospects, { name, email, country, countryFilter: true });
    let out = null;
    if (m) {
      const p = m.record, data = raw.get(p.id) || {};
      const got = logosOf(data.enrichment);
      out = { name: p.name, industry: p.industry || "", logos: got.logos, lightSingle: got.lightSingle };
      // The lead it became may hold logos the TAM record lacks.
      const ld = p.leadId && lSnap.docs.find((d) => d.id === p.leadId);
      const ldata = ld ? ld.data() || {} : null;
      if (ldata) {
        const more = logosOf(ldata.enrichment);
        if (!out.logos.light && more.logos.light) out.lightSingle = more.lightSingle;
        for (const k of ["light", "dark", "icon"]) if (!out.logos[k]) out.logos[k] = more.logos[k];
      }
      // The walkthrough brand: the TAM record's, else (a real lead) the lead's.
      const brandLogos = useBrand(data) || (ldata && ldata.test !== true && ldata.leadType !== "operator" ? useBrand(ldata) : null);
      if (brandLogos) { out.logos = brandLogos.logos; out.lightSingle = brandLogos.lightSingle; }
    } else {
      // A lead that is not in the TAM yet, by the same rules (its company's name,
      // alternative names, website and email domains). Never a test lead, a
      // network operator inquiry or an archived lead.
      const live = lSnap.docs.filter((d) => { const x = d.data() || {}; return x.test !== true && x.leadType !== "operator" && x.archived !== true && !x.archivedAt; })
        .map((d) => { const l = core.normaliseLead(d.id, d.data()); return { id: d.id, name: l.company.name, altNames: l.company.altNames, website: l.company.website, emailDomains: l.company.emailDomains, countries: l.company.countries, leadId: d.id, createdAtMs: l.createdAtMs || 0, data: d.data() || {} }; })
        .filter((l) => l.name);
      const hit = tam.matchBrand(live, { name, email, country });
      if (hit) { const d = hit.record.data; const got = useBrand(d) || logosOf(d.enrichment); out = { name: String((d.company || {}).name || ""), industry: String((d.company || {}).industry || ""), logos: got.logos, lightSingle: got.lightSingle }; }
    }
    if (!out) return [200, { found: false }];
    const { lightSingle, ...rest } = out;
    // darkFromLight only when rule 5 allows it: no dark logo, and a single-colour light one.
    return [200, { found: true, ...rest, darkFromLight: Boolean(rest.logos.light && !rest.logos.dark && lightSingle) }];
  }

  async function handle(req, res) {
    if (req.method !== "POST") { res.set("Allow", "POST"); return send(res, 405, { error: "POST only" }); }
    const isBrand = /\/v1\/brand\/?$/.test(req.path || "");
    if (!isBrand && !/\/v1\/submit\/?$/.test(req.path || "")) return send(res, 404, { error: "not found" });
    if (!keyMatches(req.get("x-lead-key"), key())) return send(res, 401, { error: "invalid key" });
    if (isBrand) {
      try { const [status, body] = await brand(req.body && typeof req.body === "object" ? req.body : {}); return send(res, status, body); } catch (err) {
        if (logger) logger.error("leadIngest brand failed", { error: String(err && err.message || err) });
        return send(res, 500, { error: "could not look the company up" });
      }
    }
    const r = core.leadFromWebsite(req.body && typeof req.body === "object" ? req.body : {});
    if (r.errors.length) return send(res, 400, { error: r.errors.join(" ") });

    const entry = { at: now().toISOString(), label: r.fields.sourceLabel, detail: r.fields.sourceDetail, page: r.fields.sourcePage };
    // The visitor's GA4 client_id (website PH GA4 snippet), for ace-ga4.js. Test leads never reach GA4.
    r.ga = r.test ? null : core.gaEntryFromWebsite(req.body, entry.at);
    try {
      const [status, body] = r.fields.leadType === "operator" ? await operator(r, entry) : r.test ? await byName(r, entry) : await intoTam(r, entry);
      return send(res, status, body);
    } catch (err) {
      if (logger) logger.error("leadIngest failed", { error: String(err && err.message || err) });
      return send(res, 500, { error: "could not save the lead" });
    }
  }
  return { handle };
}

module.exports = { createLeadIngest, keyMatches };
