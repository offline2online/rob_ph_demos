// The admin editor's API client. Every read and write goes to the server: the config API (config-api/,
// /api/admin/**) and the PH API settings and Location API proxy (ph-proxy/, /api/settings/**, /api/device/**).
// Nothing is kept in browser storage. Both APIs answer errors as {error: {code, message, details?}}.

export class ApiError extends Error {
  constructor(status, code, message, details) { super(message); this.status = status; this.code = code; this.details = details; }
}

export function createClient({ apiBase = '', getToken }) {
  const base = String(apiBase || '').replace(/\/+$/, '');

  async function req(method, path, { json, body, contentType, version } = {}) {
    const headers = {};
    const token = getToken ? await getToken() : null;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
    else if (contentType) headers['Content-Type'] = contentType;
    if (version !== undefined && version !== null) headers['If-Match'] = `"${version}"`;
    let res;
    try {
      res = await fetch(base + path, { method, headers, body, cache: 'no-store' });
    } catch (e) {
      throw new ApiError(0, 'network', 'The server could not be reached. Check your connection and try again.');
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      const e = (data && data.error) || {};
      throw new ApiError(res.status, String(e.code || res.status), e.message || `The server answered ${res.status}.`, e.details);
    }
    return data;
  }

  const enc = encodeURIComponent;
  const schedulesPath = (id, templateId) => `/api/admin/pharmacies/${enc(id)}/templates/${enc(templateId)}/schedules`;
  return {
    me: () => req('GET', '/api/admin/me'),
    // pharmacies
    listPharmacies: () => req('GET', '/api/admin/pharmacies'),
    getPharmacy: (id) => req('GET', `/api/admin/pharmacies/${enc(id)}`),
    createPharmacy: (body) => req('POST', '/api/admin/pharmacies', { json: body }),
    updatePharmacy: (id, fields, version) => req('PATCH', `/api/admin/pharmacies/${enc(id)}`, { json: fields, version }),
    setContent: (id, promotionId, content, version) => req('PUT', `/api/admin/pharmacies/${enc(id)}/content/${enc(promotionId)}`, { json: content, version }),
    // Active / Inactive for one of the pharmacy's promotions (no version: the answer is the record with its new one)
    setPromotionState: (id, promotionId, active) => req('PUT', `/api/admin/pharmacies/${enc(id)}/promotions/${enc(promotionId)}/state`, { json: { active } }),
    deletePharmacy: (id, version) => req('DELETE', `/api/admin/pharmacies/${enc(id)}`, { version }),
    setLogo: (id, blob) => req('PUT', `/api/admin/pharmacies/${enc(id)}/logo`, { body: blob, contentType: blob.type }),
    removeLogo: (id) => req('DELETE', `/api/admin/pharmacies/${enc(id)}/logo`),
    // a location's schedules for one of its templates (docs/SCHEDULE-CONTRACT.md)
    listSchedules: (id, templateId) => req('GET', schedulesPath(id, templateId)),
    createSchedule: (id, templateId, body) => req('POST', schedulesPath(id, templateId), { json: body }),
    updateSchedule: (id, templateId, scheduleId, body, version) => req('PUT', `${schedulesPath(id, templateId)}/${enc(scheduleId)}`, { json: body, version }),
    deleteSchedule: (id, templateId, scheduleId, version) => req('DELETE', `${schedulesPath(id, templateId)}/${enc(scheduleId)}`, { version }),
    setSchedulesManager: (id, templateId, managedBy) => req('PUT', `${schedulesPath(id, templateId)}-manager`, { json: { managedBy } }),
    // promotions
    listPromotions: () => req('GET', '/api/admin/promotions'),
    createPromotion: (body) => req('POST', '/api/admin/promotions', { json: body }),
    updatePromotion: (id, fields, version) => req('PATCH', `/api/admin/promotions/${enc(id)}`, { json: fields, version }),
    deletePromotion: (id, version) => req('DELETE', `/api/admin/promotions/${enc(id)}`, { version }),
    // templates
    listTemplates: () => req('GET', '/api/admin/templates'),
    updateTemplate: (id, fields, version) => req('PATCH', `/api/admin/templates/${enc(id)}`, { json: fields, version }),
    cloneTemplate: (id, name) => req('POST', `/api/admin/templates/${enc(id)}/clone`, { json: { name } }),
    deleteTemplate: (id, version) => req('DELETE', `/api/admin/templates/${enc(id)}`, { version }),
    setBackground: (id, orientation, blob) => req('PUT', `/api/admin/templates/${enc(id)}/backgrounds/${orientation}`, { body: blob, contentType: blob.type }),
    removeBackground: (id, orientation) => req('DELETE', `/api/admin/templates/${enc(id)}/backgrounds/${orientation}`),
    // service library
    listBusinessTypes: () => req('GET', '/api/admin/business-types'),
    listServices: () => req('GET', '/api/admin/services'),
    // PH API settings (write-only token) and the Location API, through the proxy
    getPhApi: () => req('GET', '/api/settings/ph-api').then((r) => r.settings),
    savePhApi: (body) => req('PUT', '/api/settings/ph-api', { json: body }).then((r) => r.settings),
    removePhApiToken: () => req('DELETE', '/api/settings/ph-api/token').then((r) => r.settings),
    campaignData: (deviceId) => req('GET', `/api/device/${enc(deviceId)}/campaign_data`),
    // PH Transaction API settings (config-api/src/transaction-api.js; administrators only, write-only token)
    getTransactionApi: () => req('GET', '/api/admin/settings/transaction-api'),
    saveTransactionApi: (body) => req('PUT', '/api/admin/settings/transaction-api', { json: body }),
    removeTransactionApiToken: () => req('DELETE', '/api/admin/settings/transaction-api/token'),
    testTransactionApi: () => req('POST', '/api/admin/settings/transaction-api/test'),
    sendPendingTransactions: () => req('POST', '/api/admin/settings/transaction-api/send-pending'),
    // Download MP4 (config-api/src/video/jobs.js): start a video, then read how far it has got
    startVideo: (body) => req('POST', '/api/admin/videos', { json: body }),
    getVideo: (id) => req('GET', `/api/admin/videos/${enc(id)}`),
    // Promo Performance (config-api/src/promo-performance.js): brand campaigns (read-only for a store user), enquiry
    // and sale taps for one store, and their totals
    listBrandCampaigns: () => req('GET', '/api/admin/brand-campaigns'),
    // ... and head office's side (HQ's Brand Campaigns page, js/brand-campaigns.js)
    createBrandCampaign: (body) => req('POST', '/api/admin/brand-campaigns', { json: body }),
    updateBrandCampaign: (id, fields, version) => req('PATCH', `/api/admin/brand-campaigns/${enc(id)}`, { json: fields, version }),
    deleteBrandCampaign: (id, version) => req('DELETE', `/api/admin/brand-campaigns/${enc(id)}`, { version }),
    setBrandThumbnail: (id, blob) => req('PUT', `/api/admin/brand-campaigns/${enc(id)}/thumbnail`, { body: blob, contentType: blob.type }),
    removeBrandThumbnail: (id) => req('DELETE', `/api/admin/brand-campaigns/${enc(id)}/thumbnail`),
    logTap: (body) => req('POST', '/api/admin/promo-taps', { json: body }),
    undoTap: (body) => req('POST', '/api/admin/promo-taps/undo', { json: body }),
    promoTotals: (storeCode, { byStore = false } = {}) => req('GET', `/api/admin/promo-totals?storeCode=${enc(storeCode)}${byStore ? '&byStore=1' : ''}`),
    // one store's records per promotion and its logging streak (item 40; store users' Results only)
    promoRecords: (storeCode) => req('GET', `/api/admin/promo-records?storeCode=${enc(storeCode)}`),
    // HQ's Activity log (item 43; administrators only): {storeCode, from, to, event, promo, offset, limit, all}
    promoActivity: (q = {}) => req('GET', `/api/admin/promo-activity?${Object.entries(q).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${enc(k)}=${enc(v)}`).join('&')}`),
    promoSeries: (storeCode, { from, to, metric = 'sale' } = {}) => req('GET', `/api/admin/promo-series?storeCode=${enc(storeCode)}&from=${enc(from)}&to=${enc(to)}&metric=${enc(metric)}`),
  };
}
