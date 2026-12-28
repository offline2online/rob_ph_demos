"use strict";
// ── AWS License Manager seller-issued licences → Promote › License Manager ──
// Reads the licences PH issues in AWS License Manager (seller-issued licences:
// the Trial and Paid licence behind each AWS Marketplace subscription) and keeps
// their conditions in `licenceTerms/{id}` for the License Manager page. The page
// joins each one to its agreement row (licences/{agreementId}) by the buyer's AWS
// account ID and product (public/js/licences-core.js, joinLicenceTerms).
//
// READ-ONLY, by rule (10 Dec 2026): staff read licences and link them to leads,
// but licence conditions are never created, edited, extended or deleted from the
// console. Trial extensions stay a manual step in the AWS License Manager console.
// So this module has its own closed list of operations, all reads:
//   ListLicenses           the licences in the listing account (PH as issuer)
//   GetLicense             one licence's full conditions
//   ListLicenseVersions    a licence's earlier versions (e.g. a trial extended by hand)
//   ListDistributedGrants  the grants that hand a licence to the buyer's account
//   GetGrant               one grant (allowed by the role, not used by the sync)
// Any other operation is refused with "operation not allowed" BEFORE credentials
// are fetched or anything is signed, and the refusal is written to
// partnerCentralAudit. The IAM role (deploy/aws/partner-central-role.yaml,
// LicenseManagerReadOnly) allows only these five and denies every write as well.
//
// Same keyless access as Partner Central and the agreements sync:
// partner-central.js builds this module and hands it the short-lived
// credentials (PH-Console-PartnerCentral in the listing account,
// AssumeRoleWithWebIdentity), the SigV4 signer and the audit log.
//
// UNTESTED LIVE: the host, signing name and target prefix follow the published
// License Manager API (JSON 1.1, AWSLicenseManager.<Operation>). The licences'
// home region is expected to be us-east-1 (HOME_REGION); the first sync records
// any licence whose HomeRegion differs on consoleConfig/licenceSync
// (termsRegionMismatch) so the constant can be corrected. Which field carries the
// buyer (Beneficiary or the grant's GranteePrincipalArn) is stored both ways.

const HOME_REGION = "us-east-1";
const LICENSE_MANAGER = {
  host: `license-manager.${HOME_REGION}.amazonaws.com`,
  signingName: "license-manager",
  target: "AWSLicenseManager",
  region: HOME_REGION,
};
const LICENSE_MANAGER_OPERATIONS = Object.freeze({
  ListLicenses: { readOnly: true },
  GetLicense: { readOnly: true },
  ListLicenseVersions: { readOnly: true },
  ListDistributedGrants: { readOnly: true },
  GetGrant: { readOnly: true },
});
const COLLECTION = "licenceTerms";
const STATUS_DOC = ["consoleConfig", "licenceSync"];
const MAX_PAGES = 10; // 100 a page
const MAX_VERSIONS = 20;
const MAX_ENTITLEMENTS = 30;

const text = (v, max = 200) => String(v == null ? "" : v).trim().slice(0, max);
const pick = (o, ...keys) => {
  for (const k of keys) if (o && o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};
const isoOf = (v) => {
  if (!v) return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
};
// A 12-digit AWS account ID from "123456789012" or "arn:aws:iam::123456789012:root".
function accountIdOf(v) {
  const s = String(v == null ? "" : v);
  const arn = /^arn:aws[a-z-]*:[a-z-]*:[^:]*:(\d{12}):/.exec(s);
  if (arn) return arn[1];
  const digits = s.replace(/\D/g, "");
  return digits.length === 12 ? digits : "";
}
// A Firestore document id from a licence ARN: letters, digits, - and _ only.
const licenceTermsDocId = (arn) => {
  const s = text(arn, 400);
  const tail = s.includes(":license:") ? s.slice(s.lastIndexOf(":license:") + 9) : s;
  return tail.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 140);
};

// Trial or Paid, with the reason. Ordered: an explicit metadata key, then the SKU,
// then the entitlement names, then the licence name. Never assumed Paid.
const TRIAL_RE = /\btrial\b|free[\s_-]?trial/i;
const PAID_RE = /\b(paid|subscription|contract|annual|monthly|standard|purchase)\b/i;
function classifyLicence({ metadata = [], productSku = "", entitlements = [], licenceName = "" } = {}) {
  for (const m of metadata) {
    if (/type|trial|offer|pricing/i.test(m.name)) {
      if (TRIAL_RE.test(m.value) || (/trial/i.test(m.name) && /^(true|yes|1)$/i.test(m.value))) return { licenceType: "Trial", licenceTypeSource: `metadata ${m.name}` };
      if (PAID_RE.test(m.value) || (/trial/i.test(m.name) && /^(false|no|0)$/i.test(m.value))) return { licenceType: "Paid", licenceTypeSource: `metadata ${m.name}` };
    }
  }
  if (TRIAL_RE.test(productSku)) return { licenceType: "Trial", licenceTypeSource: "product SKU" };
  if (entitlements.some((e) => TRIAL_RE.test(e.name))) return { licenceType: "Trial", licenceTypeSource: "entitlement name" };
  if (TRIAL_RE.test(licenceName)) return { licenceType: "Trial", licenceTypeSource: "licence name" };
  if (PAID_RE.test(licenceName) || PAID_RE.test(productSku)) return { licenceType: "Paid", licenceTypeSource: PAID_RE.test(licenceName) ? "licence name" : "product SKU" };
  return { licenceType: "Unknown", licenceTypeSource: "" };
}

// A License Manager License (ListLicenses / GetLicense) → the stored fields.
function termsFromLicense(l, { grantees = [] } = {}) {
  const x = l || {};
  const issuer = pick(x, "Issuer", "issuer") || {};
  const validity = pick(x, "Validity", "validity") || {};
  const metadata = (pick(x, "LicenseMetadata", "licenseMetadata") || []).map((m) => ({ name: text(pick(m, "Name", "name"), 100), value: text(pick(m, "Value", "value"), 300) })).filter((m) => m.name).slice(0, 30);
  const entitlements = (pick(x, "Entitlements", "entitlements") || []).slice(0, MAX_ENTITLEMENTS).map((e) => {
    const max = pick(e, "MaxCount", "maxCount");
    return {
      name: text(pick(e, "Name", "name"), 120),
      value: text(pick(e, "Value", "value"), 120),
      unit: text(pick(e, "Unit", "unit"), 40),
      maxCount: max === undefined ? null : Number(max),
      overage: Boolean(pick(e, "Overage", "overage")),
    };
  }).filter((e) => e.name);
  const beneficiary = text(pick(x, "Beneficiary", "beneficiary"), 200);
  const productSku = text(pick(x, "ProductSKU", "ProductSku", "productSKU", "productSku"), 200);
  const licenceName = text(pick(x, "LicenseName", "licenseName"), 200);
  const homeRegion = text(pick(x, "HomeRegion", "homeRegion"), 40);
  const grantAccounts = [...new Set(grantees.map(accountIdOf).filter(Boolean))];
  return {
    licenceArn: text(pick(x, "LicenseArn", "licenseArn"), 400),
    licenceName,
    productName: text(pick(x, "ProductName", "productName"), 200),
    productSku,
    beneficiary,
    recipientAccountId: accountIdOf(beneficiary) || grantAccounts[0] || "",
    grantAccountIds: grantAccounts.slice(0, 10),
    status: text(pick(x, "Status", "status"), 40),
    validityBegin: isoOf(pick(validity, "Begin", "begin")),
    validityEnd: isoOf(pick(validity, "End", "end")),
    ...classifyLicence({ metadata, productSku, entitlements, licenceName }),
    entitlements,
    metadata,
    agreementId: text((metadata.find((m) => /agreement/i.test(m.name)) || {}).value, 120),
    issuer: text(pick(issuer, "Name", "name"), 200),
    homeRegion,
    version: text(pick(x, "Version", "version"), 40),
    createTime: isoOf(pick(x, "CreateTime", "createTime")),
  };
}

function createLicenseManagerSync({ db, credentials, sign, audit = async () => {}, fetch: fetchImpl = globalThis.fetch, now = () => new Date(), logger = console }) {
  // The single door to License Manager. Refuses anything not on the read list
  // before credentials are fetched or anything is signed, and audits the refusal.
  async function call(operation, payload, by) {
    const target = payload && (payload.LicenseArn || payload.GrantArn || null);
    if (!Object.prototype.hasOwnProperty.call(LICENSE_MANAGER_OPERATIONS, operation)) {
      await audit({ operation: String(operation).slice(0, 80), service: "license-manager", by: by || null, ok: false, error: "operation not allowed", target });
      throw Object.assign(new Error(`operation not allowed: ${operation}`), { status: 400 });
    }
    const started = now();
    let error = null, httpStatus = null, awsType = null, result = null;
    try {
      const creds = await credentials();
      const body = JSON.stringify(payload || {});
      const headers = sign({
        host: LICENSE_MANAGER.host, service: LICENSE_MANAGER.signingName, region: LICENSE_MANAGER.region, creds, body, date: now(),
        headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": `${LICENSE_MANAGER.target}.${operation}` },
      });
      const r = await fetchImpl(`https://${LICENSE_MANAGER.host}/`, { method: "POST", headers, body });
      httpStatus = r.status;
      const raw = await r.text();
      let parsed = {};
      try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = { raw: raw.slice(0, 200) }; }
      if (!r.ok) {
        awsType = String(parsed.__type || `HTTP ${r.status}`).split("#").pop();
        error = `${awsType}: ${String(parsed.message || parsed.Message || "").slice(0, 200)}`;
      } else result = parsed;
    } catch (err) {
      error = String((err && err.message) || err).slice(0, 300);
    }
    await audit({ operation, service: "license-manager", by: by || null, ok: !error, httpStatus, awsType, error, ms: now().getTime() - started.getTime(), target });
    if (error) throw Object.assign(new Error(error), { status: 502, awsType });
    return result;
  }

  async function paged(operation, base, listKey, by) {
    const out = [];
    let next = null, page = 0;
    for (; page < MAX_PAGES; page++) {
      const r = (await call(operation, { ...base, MaxResults: 100, ...(next ? { NextToken: next } : {}) }, by)) || {};
      out.push(...(r[listKey] || r[listKey.charAt(0).toLowerCase() + listKey.slice(1)] || []));
      next = r.NextToken || r.nextToken || null;
      if (!next) break;
    }
    return { items: out, truncated: !!next };
  }

  const listLicenses = (by) => paged("ListLicenses", {}, "Licenses", by);
  const listDistributedGrants = (by) => paged("ListDistributedGrants", {}, "Grants", by);
  const getLicense = (licenseArn, by) => call("GetLicense", { LicenseArn: licenseArn }, by);
  const listLicenseVersions = (licenseArn, by) => call("ListLicenseVersions", { LicenseArn: licenseArn, MaxResults: MAX_VERSIONS }, by);

  // Every licence, its distributed grants (the buyer's account), its full
  // conditions and its versions. A failed call keeps the earlier data: nothing
  // is deleted, and a licence whose detail fails keeps its last good terms.
  async function sync(by) {
    const ref = db.collection(STATUS_DOC[0]).doc(STATUS_DOC[1]);
    try {
      const { items: licences, truncated } = await listLicenses(by);
      const { items: grants } = await listDistributedGrants(by);
      const granteesOf = new Map();
      for (const g of grants) {
        const arn = text(pick(g, "LicenseArn", "licenseArn"), 400);
        const who = pick(g, "GranteePrincipalArn", "granteePrincipalArn");
        if (!arn || !who) continue;
        if (!granteesOf.has(arn)) granteesOf.set(arn, []);
        granteesOf.get(arn).push(who);
      }
      let detailErrors = 0, cursor = 0;
      const regions = new Set();
      await Promise.all(Array.from({ length: Math.min(4, licences.length) }, async () => {
        while (cursor < licences.length) {
          const listed = licences[cursor++];
          const arn = text(pick(listed, "LicenseArn", "licenseArn"), 400);
          if (!arn) continue;
          let full = listed, detailError = null, versions = null;
          try {
            const got = (await getLicense(arn, by)) || {};
            full = got.License || got.license || listed;
            const v = (await listLicenseVersions(arn, by)) || {};
            versions = (v.Licenses || v.licenses || []).slice(0, MAX_VERSIONS).map((x) => {
              const val = pick(x, "Validity", "validity") || {};
              return { version: text(pick(x, "Version", "version"), 40), status: text(pick(x, "Status", "status"), 40), validityEnd: isoOf(pick(val, "End", "end")), createTime: isoOf(pick(x, "CreateTime", "createTime")) };
            });
          } catch (err) { detailError = String(err.message || err).slice(0, 300); detailErrors++; }
          const fields = termsFromLicense(full, { grantees: granteesOf.get(arn) || [] });
          if (fields.homeRegion) regions.add(fields.homeRegion);
          const doc = { ...fields, detailError, syncedAt: now(), syncedBy: by || null };
          if (versions) doc.versions = versions;
          // A failed detail read keeps the full conditions from the last good sync.
          if (detailError) for (const k of ["entitlements", "metadata", "issuer", "version", "agreementId"]) if (!fields[k] || (Array.isArray(fields[k]) && !fields[k].length)) delete doc[k];
          await db.collection(COLLECTION).doc(licenceTermsDocId(arn)).set(doc, { merge: true });
        }
      }));
      const mismatch = [...regions].filter((r) => r !== HOME_REGION);
      const status = { termsLastSyncAt: now(), termsLastSyncBy: by || null, termsCount: licences.length, termsDetailErrors: detailErrors, termsTruncated: truncated, termsRegionMismatch: mismatch.length ? mismatch.join(", ") : null };
      await ref.set(status, { merge: true });
      return { ok: true, count: licences.length, detailErrors, truncated };
    } catch (err) {
      const msg = String(err.message || err).slice(0, 300);
      try { await ref.set({ termsLastErrorAt: now(), termsLastError: msg, termsLastErrorBy: by || null }, { merge: true }); } catch (e) { logger.warn("licenceSync terms status write failed", { error: String(e) }); }
      throw Object.assign(new Error(msg), { status: err.status || 502 });
    }
  }

  return { call, sync, listLicenses, listDistributedGrants, getLicense, listLicenseVersions };
}

module.exports = { createLicenseManagerSync, termsFromLicense, classifyLicence, licenceTermsDocId, accountIdOf, LICENSE_MANAGER, LICENSE_MANAGER_OPERATIONS, HOME_REGION, COLLECTION, STATUS_DOC };
