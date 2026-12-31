// Unit tests for the admin editor's data model (admin/js/model.js): config API records -> the render
// engine's config, content shapes, validation and the service library filter. node --test, no install.
import * as R from '../js/render.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../admin/js/model.js';
import { storeModel, resolvePromotion, sequence } from '../js/render.js';

const promotions = [
  { id: 'p-m', name: 'Morning', promoId: 'morning', templateId: M.BUILTIN_SCENES },
  { id: 'p-c', name: 'Closed', promoId: 'closed', templateId: M.BUILTIN_HOURS },
  { id: 'p-w', name: 'Weekend', promoId: 'weekend', templateId: 'tpl1' },
];
const templates = [
  { id: M.BUILTIN_SCENES, name: 'Promotion scenes', kind: 'promotion-scenes', builtIn: true, html: '', css: '' },
  { id: M.BUILTIN_HOURS, name: 'Opening hours', kind: 'opening-hours', builtIn: true, html: '', css: '' },
  { id: 'tpl1', name: 'Hours, custom', kind: 'opening-hours', builtIn: false, html: '<div class="s-head">${Headline}</div>', css: '.s-head{color:red}', backgrounds: { portrait: { url: 'https://cdn.example.com/p.webp' }, landscape: null } },
];

test('renderConfig maps admin records to the render engine, keyed by promo ID', () => {
  const content = M.newPharmacyContent(promotions, templates);
  const ph = { id: 'ph1', storeCode: 'VIC-MP-009', name: 'Test Pharmacy', colours: { primary: '#112233', accent: '#ddeeff' }, logo: { url: '/media/l.png' }, content };
  const cfg = M.renderConfig({ pharmacies: [ph], promotions, templates });
  assert.deepEqual(cfg.promotions.map((p) => [p.id, p.template]), [['morning', 't_scenes'], ['closed', 't_hours'], ['weekend', 'tpl1']]);
  assert.deepEqual(cfg.templates.map((t) => [t.id, t.base, t.bgPortrait, t.bgLandscape]), [['tpl1', 'hours', 'https://cdn.example.com/p.webp', null]]);
  assert.deepEqual(cfg.pharmacies[0].brand, { p: '#112233', a: '#ddeeff' });
  assert.equal(cfg.pharmacies[0].logo, '/media/l.png');
  assert.equal(cfg.pharmacies[0].content.morning, content['p-m']);
  // and the shared render engine accepts it
  const store = storeModel({ data: { store_location: { store_code: 'VIC-MP-009', store_name: 'Test Pharmacy' }, store_info: {} } }, cfg);
  assert.equal(store.code, 'VIC-MP-009');
  assert.equal(store.suburb, '');
  const morning = resolvePromotion(cfg, store, 'morning');
  assert.equal(morning.base, 'scenes');
  assert.equal(sequence(morning).length, 5);
  assert.match(morning.content.greeting, /Good morning/);
  const weekend = resolvePromotion(cfg, store, 'weekend');
  assert.equal(weekend.base, 'hours');
  assert.equal(weekend.template.css, '.s-head{color:red}');
});

test('new pharmacy content: prototype copy for the default promo IDs, fitting each template', () => {
  const c = M.newPharmacyContent(promotions, templates);
  assert.equal(c['p-m'].slots.length, 3);
  assert.equal(c['p-c'].headlines.length, 3);
  assert.equal(c['p-w'].headlines.length, 3); // a custom opening-hours template gets hours content
  assert.equal(c['p-m'].close.line2, 'Trusted local care');
});

test('ensureContent keeps both shapes, so switching a promotion\'s template loses nothing', () => {
  const scenes = M.newContentFor({ promoId: 'morning' }, 'scenes');
  scenes.slots[0].title = 'Edited';
  const both = M.ensureContent(scenes, 'hours');
  assert.equal(both.headlines.length, 3);
  assert.equal(both.slots[0].title, 'Edited');
  const back = M.ensureContent(both, 'scenes');
  assert.equal(back.slots[0].title, 'Edited');
  assert.notEqual(back, both, 'returns a copy');
});

test('validation mirrors the config API: promo IDs and store codes, unique', () => {
  assert.equal(M.slug(' Late Night! Offers '), 'late-night-offers');
  assert.deepEqual(["Mother's Day", 'New Year’s', '  '].map(M.slug), ['mothers-day', 'new-years', '']);
  assert.equal(M.codeError('', promotions), 'Add a code.');
  assert.match(M.codeError('closed', promotions), /already used by Closed/);
  assert.match(M.codeError('two words', promotions), /no spaces/);
  assert.match(M.codeError('a'.repeat(41), promotions), /40/);
  const phs = [{ id: 'a', storeCode: 'VIC-MP-001' }];
  assert.equal(M.normStoreCode(' vic mp 2 '), 'VICMP2');
  assert.match(M.storeCodeError('VIC-MP-001', phs, 'b'), /already used/);
  assert.equal(M.storeCodeError('VIC-MP-001', phs, 'a'), '');
  assert.match(M.storeCodeError('', phs), /Add a store code/);
  assert.match(M.storeCodeError('-X', phs), /2-32/);
});

test('service library: filtered to the pharmacy\'s services and by search, grouped by category', () => {
  const services = [
    { id: 's1', label: 'Vaccinations', category: 'Vaccinations', headline: 'Vaccinations', offeredBy: ['VIC-MP-001'] },
    { id: 's2', label: 'First aid', category: 'Shop', headline: 'First aid', offeredBy: ['VIC-MP-004'] },
    { id: 's3', label: 'Gifts', category: 'Shop', headline: 'Gifts and fragrances', offeredBy: ['VIC-MP-001', 'VIC-MP-004'] },
  ];
  assert.deepEqual(M.filterServices(services, { storeCode: 'VIC-MP-004' }).map((g) => [g.category, g.services.map((s) => s.id)]), [['Shop', ['s2', 's3']]]);
  assert.equal(M.filterServices(services, { storeCode: 'VIC-MP-004', mine: false }).flatMap((g) => g.services).length, 3);
  assert.deepEqual(M.filterServices(services, { q: 'fragr', mine: false }).flatMap((g) => g.services.map((s) => s.id)), ['s3']);
  const slot = M.serviceToSlot({ id: 's3', label: 'Gifts', icon: 'redeem', headline: 'Gifts and fragrances', accent: 'Something for everyone', line1: 'a', line2: 'b' });
  assert.deepEqual(slot, { label: 'Gifts', icon: 'redeem', title: 'Gifts and fragrances', sub: 'Something for everyone', line1: 'a', line2: 'b', svc: 's3' });
});

test('orderPromotions puts the defaults first, then by creation; durations clamp to 1-60s', () => {
  const o = M.orderPromotions([{ promoId: 'zz', name: 'Z', createdAt: '2026-01-02' }, { promoId: 'closed' }, { promoId: 'aa', name: 'A', createdAt: '2026-01-03' }, { promoId: 'morning' }]);
  assert.deepEqual(o.map((p) => p.promoId), ['morning', 'closed', 'zz', 'aa']);
  assert.equal(M.clampDur('0.2'), 1);
  assert.equal(M.clampDur('90'), 60);
  assert.equal(M.clampDur(''), undefined);
  assert.equal(M.loopSeconds({ slots: [{ dur: 4 }, {}], close: {} }), 3 + 4 + 2 + 2);
});

test('playback duration is the promotion length plus one second, rounded up, and the tooltip names it', () => {
  assert.equal(M.playbackSeconds(14), 15);
  assert.equal(M.playbackSeconds(13.5), 15);
  assert.equal(M.playbackSeconds(12.1), 14);
  assert.equal(M.playbackSeconds(0.1 + 0.2 + 2.7), 4);
  assert.equal(M.playbackSeconds(0), 1);
  assert.match(M.playbackHelp(15), /^To run this promotion, open the campaign's Creative tab, turn on Experience URL and paste this URL in\. Set the playback duration to 15 seconds, which is one second longer than the promotion so the last scene finishes\. Then save and activate the campaign to put it live\.$/);
});

test('editsSince finds the edits made while a new pharmacy was being created', () => {
  const draft = { name: 'New', storeCode: 'NEW-1', colours: { primary: '#000000', accent: '#ffffff' }, content: M.newPharmacyContent(promotions, templates) };
  const sent = M.clone(draft);
  assert.deepEqual(M.editsSince(sent, draft), { details: false, fields: [], content: [] });
  draft.name = 'Renamed';
  draft.details = { suburb: 'Brighton', phone: '03 9000 0006' };
  draft.content['p-m'].introTitle = 'Changed line 1';
  assert.deepEqual(M.editsSince(sent, draft), { details: false, fields: ['name', 'suburb', 'phone'], content: ['p-m'] });
  assert.equal(M.editsSince(sent, { ...draft, storeCode: 'NEW-2' }).details, true);
  // the posted copy is independent of the draft
  assert.equal(sent.content['p-m'].introTitle === 'Changed line 1', false);
  // content added for a promotion after the create was posted counts too
  draft.content['p-new'] = { greeting: 'Hi', slots: [], close: {} };
  assert.deepEqual(M.editsSince(sent, draft).content, ['p-m', 'p-new']);
});

test('day templates: six built-in promotions, each with its own code, default copy and tab after Closed', () => {
  assert.deepEqual(M.DAY_CODES, ['christmas', 'new-years', 'australia-day', 'valentines-day', 'easter', 'anzac-day']);
  assert.equal(M.baseOfTemplate([], 'builtin-occasion-easter'), 'occasion');
  assert.equal(M.occasionOfTemplate('builtin-occasion-anzac-day'), 'anzac-day');
  assert.equal(M.occasionOfTemplate(M.BUILTIN_SCENES), '');
  const promoOf = (code) => ({ id: 'p-' + code, promoId: code, name: code, templateId: M.occasionTemplateId(code) });
  const beats = Object.fromEntries(M.DAY_CODES.map((code) => [code, M.newContentFor(promoOf(code), 'occasion').beats]));
  for (const [code, b] of Object.entries(beats)) {
    assert.equal(b.length, code === 'christmas' ? 2 : 3, code);
    assert.ok(b.some((x) => /\$\{Suburb\}/.test(x.text)), `${code} uses \${Suburb}`);
    assert.equal(/StoreName/.test(JSON.stringify(b)), ['christmas', 'new-years'].includes(code), `${code} store-name rule`);
  }
  // The approved default copy, beat by beat (label line / main line).
  const lines = (code) => beats[code].map((b) => [b.label, b.text].filter((x) => x !== undefined).join(' / '));
  assert.deepEqual(lines('christmas'), ['Merry Christmas, ${Suburb}', 'With warm wishes / from the whole ${StoreName} team']);
  assert.deepEqual(lines('new-years'), ['Happy<br>New Year', 'Thank you for a great year, ${Suburb}', "Here's to a healthy year ahead / from the whole ${StoreName} team"]);
  assert.deepEqual(lines('australia-day'), ['26 January / Happy Australia Day, ${Suburb}', 'Enjoy the sunshine', 'Stay sun safe this summer / Slip, slop, slap']);
  assert.deepEqual(lines('valentines-day'), ["14 February / Happy Valentine's Day, ${Suburb}", 'Look after the ones you love', 'and yourself, too']);
  assert.deepEqual(lines('easter'), ['Happy Easter, ${Suburb}', 'Wishing you a restful long weekend', 'Take time to recharge']);
  assert.deepEqual(lines('anzac-day'), ['25 April / Anzac Day', 'Lest we forget', 'Remembering together, ${Suburb}']);
  // A missing line is refilled; other fields are kept.
  const mixed = M.ensureContent({ greeting: 'G', beats: [{ text: 'Mine' }, {}] }, 'occasion', 'easter');
  assert.deepEqual([mixed.greeting, mixed.beats[0].text, mixed.beats[2].text], ['G', 'Mine', 'Take time to recharge']);
  assert.equal(M.loopSeconds(mixed), 12);
  assert.equal(M.playbackSeconds(M.loopSeconds(mixed)), 13);
  // A new location starts from the master.
  assert.equal(M.newContentFor({ ...promoOf('easter'), master: { beats: [{ text: 'HQ' }] } }, 'occasion').beats[0].text, 'HQ');
  assert.deepEqual(M.orderPromotions([{ promoId: 'x', name: 'X' }, ...['easter', 'christmas', 'new-years'].map(promoOf), { promoId: 'closed', name: 'C' }]).map((p) => p.promoId), ['closed', 'christmas', 'new-years', 'easter', 'x']);
  assert.equal(M.renderConfig({ promotions: [promoOf('valentines-day')] }).promotions[0].template, 't_occ_valentines-day');
  assert.equal(M.isBuiltInPromotion(promoOf('easter')), true);
  assert.equal(M.isBuiltInPromotion({ promoId: 'sale', templateId: M.BUILTIN_SALE }), true);
  assert.equal(M.isBuiltInPromotion({ promoId: 'morning', templateId: M.BUILTIN_SCENES }), false);
});

test('codes and URLs: reserved codes are refused; one URL per template, with no orientation', async () => {
  const { createRequire } = await import('node:module');
  const { RESERVED_CODES, DAY_CODES, PERMANENT_CODES } = createRequire(import.meta.url)('../config-api/src/builtins.js');
  assert.deepEqual([M.RESERVED_CODES, M.DAY_CODES, M.PERMANENT_CODES], [[...RESERVED_CODES], [...DAY_CODES], [...PERMANENT_CODES]], 'the config API\'s lists');
  assert.match(M.codeError('local-promo', []), /reserved/);
  assert.match(M.codeError('Christmas!', []), /lower-case/);
  assert.equal(M.codeError('winter-sale', []), '');
  assert.equal(M.templateUrl('https://x.example/pharmacy-screen.html', 'new-years'), 'https://x.example/pharmacy-screen.html?device=${UniqueDeviceID}&promo=new-years');
});

test('master template: the editor and the config API share one section map and resolve content the same way', async () => {
  const { createRequire } = await import('node:module');
  const inherit = createRequire(import.meta.url)('../config-api/src/inherit.js');
  assert.deepEqual(M.MASTER_SECTIONS, inherit.SECTIONS);
  for (const base of ['scenes', 'hours', 'occasion']) for (const sec of M.sectionsForBase(base)) assert.ok(M.SECTION_NAMES[sec] && M.MASTER_SECTIONS[sec], sec);
  const master = M.newContentFor({ promoId: 'morning' }, 'scenes');
  const own = M.clone(master);
  own.introTitle = 'Own'; own.slots = [own.slots[0]]; own.extra = 1;
  for (const det of [[], ['greeting'], ['greeting', 'slots'], ['footer']]) {
    assert.deepEqual(M.effectiveContent(master, own, det), inherit.effectiveContent(master, own, det), det.join(','));
  }
  assert.equal(M.effectiveContent(master, own, []).introTitle, master.introTitle);
  assert.equal(M.effectiveContent(master, own, ['greeting']).introTitle, 'Own');
  assert.equal(M.effectiveContent(master, own, ['greeting']).slots.length, 3);
  assert.equal(M.effectiveContent(master, own, []).extra, 1, 'a field in no section stays the pharmacy\'s');
  assert.deepEqual(M.effectiveContent(null, own, []), own, 'no master: the pharmacy\'s own content');
});

test('master template: detaching, re-inheriting, syncing and a new pharmacy starting from the master', () => {
  const ph = { detached: { a: ['slots'] } };
  assert.deepEqual(M.setDetached(ph, 'a', 'greeting', true), { a: ['greeting', 'slots'] });
  assert.deepEqual(M.setDetached(ph, 'a', 'slots', false), {});
  assert.deepEqual(ph.detached, { a: ['slots'] }, 'returns a new object');
  assert.deepEqual(M.detachedOf(ph, 'a'), ['slots']);
  assert.deepEqual(M.detachedOf({}, 'a'), []);
  const master = { greeting: 'M', introTitle: 'MT', slots: [{ label: 'M' }], footer: { show: false } };
  const c = { greeting: 'O', introTitle: 'OT', slots: [{ label: 'O' }], close: { title: 'O' } };
  const same = M.syncInherited(c, master, ['slots']);
  assert.equal(same, c, 'in place');
  assert.deepEqual([c.greeting, c.introTitle, c.slots[0].label, c.footer.show, c.close], ['M', 'MT', 'O', false, undefined]);
  assert.notEqual(c.footer, master.footer, 'copies, never shares the master');
  const fresh = M.newContentFor({ promoId: 'morning', master: { ...master, close: { title: 'MC' } } }, 'scenes');
  assert.equal(fresh.greeting, 'M');
  assert.equal(fresh.close.title, 'MC');
  assert.equal(M.newPharmacyContent([{ id: 'p', promoId: 'x', templateId: M.BUILTIN_SCENES, master: { greeting: 'G', slots: [], close: { title: 't' } } }], templates).p.greeting, 'G');
});

test('tokens set by hand: every token the pharmacy uses, master template included, and setting one', () => {
  const tpls = [...templates, { id: 'tpl2', name: 'Scenes, custom', kind: 'promotion-scenes', builtIn: false, html: '<div>${Headline}${Website}</div>' }];
  const promos = [
    { id: 'p-m', name: 'Morning', promoId: 'morning', templateId: M.BUILTIN_SCENES, master: { greeting: 'Good morning,<br>${Suburb}', introTitle: 'Call ${Phone}', introSub: '', slots: [], close: { title: 'Bye' }, footer: { show: false } } },
    { id: 'p-o', name: 'Christmas', promoId: 'christmas', templateId: M.occasionTemplateId('christmas') },
    { id: 'p-x', name: 'Extra', promoId: 'extra', templateId: 'tpl2' },
  ];
  const ph = { id: 'ph1', content: { 'p-x': { greeting: 'Hello', introTitle: '${Unused', introSub: '', slots: [], close: { title: '${Offer}' } } }, tokens: { Suburb: 'Beaumaris', Old: 'left over' } };
  const list = M.usedTokens(ph, promos, tpls);
  // ${StoreName} (the Pharmacy name field) and ${CloseTime} / ${OpenTime} (today's hours) are filled live: not listed.
  assert.deepEqual(list.map((t) => t.name), ['Suburb', 'Phone', 'Offer', 'Old', 'Website']);
  const by = Object.fromEntries(list.map((t) => [t.name, t]));
  assert.deepEqual(by.Suburb, { name: 'Suburb', data: true, value: 'Beaumaris', promotions: ['Morning', 'Christmas'] });
  assert.deepEqual(by.Phone.promotions, ['Morning'], 'from the master template');
  const stale = M.usedTokens({ ...ph, tokens: { ...ph.tokens, StoreName: 'Set Name', CloseTime: '9PM' } }, promos, tpls);
  assert.deepEqual(stale.map((t) => t.name), list.map((t) => t.name), 'a stored live token is not listed either');
  assert.deepEqual(by.Website.promotions, ['Extra'], 'custom template HTML; its layout slots are not listed');
  assert.deepEqual(by.Old, { name: 'Old', data: false, value: 'left over', promotions: [] });
  // Detaching a section uses the pharmacy's own copy instead of the master's.
  const det = { ...ph, content: { ...ph.content, 'p-m': { introTitle: 'Plain' } }, detached: { 'p-m': ['greeting'] } };
  const detList = M.usedTokens(det, promos, tpls);
  assert.ok(!detList.some((t) => t.name === 'Phone'), 'the master greeting section no longer plays');
  assert.deepEqual(detList.find((t) => t.name === 'Suburb').promotions, ['Christmas']);
  // setToken: blank removes.
  assert.deepEqual(M.setToken(ph, 'Phone', '03 1234'), { Suburb: 'Beaumaris', Old: 'left over', Phone: '03 1234' });
  assert.deepEqual(M.setToken(ph, 'Old', '  '), { Suburb: 'Beaumaris' });
  // renderConfig passes them to the render engine.
  assert.deepEqual(M.renderConfig({ pharmacies: [{ ...ph, storeCode: 'A1', colours: {} }], promotions: promos, templates: tpls }).pharmacies[0].tokens, { Suburb: 'Beaumaris', Old: 'left over' });
});

test('timings: every scene of every template has its own seconds, the Closed headlines and occasion beats included', () => {
  // Opening hours (Closed): each headline's own seconds, blank ones at the defaults (2.7 + 2.7 + 2.6).
  const hours = { headlines: ['A', 'B', 'C'] };
  assert.deepEqual(M.headlineSeconds(hours), [2.7, 2.7, 2.6]);
  assert.equal(M.loopSeconds(hours, 'hours'), 8);
  hours.headlineDurs = [5, null, 90];
  assert.deepEqual(M.headlineSeconds(hours), [5, 2.7, 60]);
  assert.equal(M.loopSeconds(hours, 'hours'), 67.7);
  assert.deepEqual(R.sequence({ base: 'hours', content: hours }).map((x) => x.t), [5, 2.7, 60]);
  // The headline timings are part of the Headlines master section, in the editor and the config API alike.
  assert.deepEqual(M.MASTER_SECTIONS.headlines, ['headlines', 'headlineDurs']);
  const eff = M.effectiveContent({ headlines: ['M1', 'M2', 'M3'], headlineDurs: [4, 4, 4] }, { headlines: ['P1', 'P2', 'P3'], headlineDurs: [1, 1, 1] }, []);
  assert.deepEqual(eff.headlineDurs, [4, 4, 4]);
  // Occasions: each beat's own seconds (1-60), kept through ensureContent; the loop is their sum.
  const c = M.ensureContent({ beats: [{ text: 'A', dur: 6 }, { text: 'B' }, { text: 'C', dur: 'x' }] }, 'occasion', 'easter');
  assert.deepEqual(c.beats.map((b) => b.dur), [6, undefined, undefined]);
  assert.equal(M.loopSeconds(c), 14);
  assert.equal(M.playbackSeconds(M.loopSeconds(c)), 15);
  assert.deepEqual(R.occasionCopy('christmas', { beats: [{ text: 'X', dur: 0.2 }, { text: 'Y', dur: 99 }] }).beats.map((b) => b.dur), [1, 60]);
  // Left at the defaults the design's own CSS loop plays; otherwise each beat gets its own keyframes over the sum.
  assert.deepEqual(R.occasionTiming([{}, {}, {}]), { custom: false, total: 12 });
  assert.deepEqual(R.occasionTiming([{ dur: 6 }, { dur: 6 }]), { custom: false, total: 12 });
  const t = R.occasionTiming([{ dur: 5 }, {}, { dur: 2.5 }]);
  assert.equal(t.custom, true);
  assert.equal(t.total, 11.5);
  assert.equal(t.style(1), 'animation-name:occT5_4_2p5B2;animation-duration:11.5s');
  assert.match(t.css, /@keyframes occT5_4_2p5B1\{0%\{opacity:0;/);
  assert.match(t.css, /@keyframes occT5_4_2p5B3\{0%,78\.261%\{opacity:0;/);
});

test('pharmacy view: storeFromQuery reads ?store= or ?storeCode=, normalised like a typed store code', () => {
  assert.equal(M.storeFromQuery('?store=vic-mp-002'), 'VIC-MP-002');
  assert.equal(M.storeFromQuery('?storeCode=VIC-MP-003&x=1'), 'VIC-MP-003');
  assert.equal(M.storeFromQuery('?store=VIC-MP-001&storeCode=VIC-MP-009'), 'VIC-MP-001');
  assert.equal(M.storeFromQuery('?store=%20vic-mp-004%20'), 'VIC-MP-004');
  assert.equal(M.storeFromQuery(''), null);
  assert.equal(M.storeFromQuery('?store='), null);
  assert.equal(M.storeFromQuery('?code=abc&state=x'), null);
});

test('the store page: the four default promos, the day templates in calendar order, then what head office added; codes stay', () => {
  const list = ['mothers-day', 'anzac-day', 'afternoon', 'christmas', 'closed', 'easter', 'morning', 'sale', 'valentines-day', 'new-years', 'australia-day'].map((promoId) => ({ promoId, name: `HQ ${promoId}` }));
  const page = M.storePromotions(list);
  assert.deepEqual(page.map((p) => p.promoId), ['morning', 'afternoon', 'closed', 'sale', 'christmas', 'new-years', 'australia-day', 'valentines-day', 'easter', 'anzac-day', 'mothers-day']);
  assert.deepEqual(page.slice(0, 5).map((p) => p.name), ['Good morning', 'Good afternoon', "Sorry, we're closed", 'Big Brand Sale', 'HQ christmas']);
  assert.deepEqual(page.map(M.isDefaultPromo), [true, true, true, true, ...Array(7).fill(false)]);
  assert.deepEqual([page[0].hqName, list[6].name], ['HQ morning', 'HQ morning'], 'head office\'s records are left alone');
  assert.deepEqual([M.storePromotions([{ promoId: 'sale' }]).length, M.storePromotions(null)], [1, []]);
});

test('a new location gets no copy of a sale that has a master: it follows head office\'s', () => {
  const list = [{ id: 's', promoId: 'sale', templateId: M.BUILTIN_SALE, master: { sale: { value: 30 } } }, { id: 'm', promoId: 'morning', templateId: M.BUILTIN_SCENES }];
  assert.deepEqual(Object.keys(M.newPharmacyContent(list, templates)), ['m']);
  assert.deepEqual(Object.keys(M.newPharmacyContent([{ ...list[0], master: undefined }], templates)), ['s']);
});

test('a preview shows a detail that is filled in, and the token as written for one that is not; a master template has none', async () => {
  const { rich, fill, applyStoreName } = await import('../js/tokens.js');
  const of = (ph) => M.previewStore(ph, { promotions, templates, label: 'Practice' }).store;
  const master = { id: '', isMaster: true, name: 'Master template', storeCode: '', content: {} };
  const bare = { id: 'x', name: ' ', storeCode: 'VIC-MP-002', colours: {}, logo: null };
  for (const ph of [master, bare, { ...bare, id: null, storeCode: '' }]) {
    const s = of(ph);
    assert.deepEqual([s.name, s.suburb, s.phone, s.state], ['${StoreName}', '${Suburb}', '${Phone}', '${State}']);
    assert.deepEqual(s.asWritten, ['StoreName', 'Suburb', 'Phone', 'State']);
    assert.equal(rich('Good morning,<br>${Suburb}', s.suburb), 'Good morning,<br>${Suburb}');
    assert.equal(fill('Serving ${Suburb}', s.suburb), 'Serving ${Suburb}');
    assert.equal(applyStoreName(rich('from the whole ${StoreName} team', s.suburb), s.name), 'from the whole ${StoreName} team');
    assert.deepEqual(s.sessions.map((x) => [x.day, x.open, x.close]).at(-1), ['sat', '09:00', '13:00'], 'the sample week');
    assert.deepEqual([s.logo, s.label], [null, 'Practice']);
  }
  assert.deepEqual([master.name, master.tokens, bare.details], ['Master template', undefined, undefined], 'the record itself is not changed');
  // One at a time: the rest stay tokens. A value set by hand in Settings → Tokens counts as filled in, and wins.
  const one = of({ ...bare, details: { suburb: 'Aspendale' }, tokens: { Phone: '1300 000 000', Custom: 'hi' } });
  assert.deepEqual([one.name, one.suburb, one.phone, one.state, one.tokens.Custom], ['${StoreName}', 'Aspendale', '1300 000 000', '${State}', 'hi']);
  // What is still stored of the address, state and opening hours shows nowhere.
  const old = of({ ...bare, details: { address: '12 Bay Street', state: 'Queensland', hours: { sun: { open: '10:00', close: '16:00' } } } });
  assert.deepEqual([old.sessions, old.state, old.tz], [one.sessions, '${State}', one.tz]);
  assert.ok(!JSON.stringify(old).includes('Bay Street'));
});

test('the editor goes by the store\'s date', () => {
  // The editor goes by the store's date, as the screens do, not the browser's: 23:30 UTC on 23 Nov is 24 Nov in
  // Melbourne (the default when the store's time zone is not known) and still 23 Nov in Perth.
  const at = new Date('2026-11-23T23:30:00Z');
  assert.deepEqual(M.storeToday(undefined, at), { y: 2026, m: 11, d: 24 });
  assert.deepEqual(M.storeToday('Australia/Perth', at), { y: 2026, m: 11, d: 24 });
  assert.deepEqual(M.storeToday('Australia/Perth', new Date('2026-11-23T15:30:00Z')), { y: 2026, m: 11, d: 23 });
  // The Fallback plays for exactly 7 s whatever is saved on its beats.
  assert.equal(M.loopSeconds({ beats: [{ dur: 9 }, {}, {}] }, undefined, 'fallback'), 7);
  assert.equal(M.loopSeconds({ beats: [{}, {}, {}] }, undefined, 'easter'), 12);
});

// ── a location's details, and what a preview draws from them (js/details.js, REQUIREMENTS.md items 53, 54 and 56) ──

import { createRequire } from 'node:module';
import * as D from '../admin/js/details.js';
const require = createRequire(import.meta.url);
const server = require('../config-api/src/details.js');
const FULL = {
  storeCode: 'VIC-MP-006', name: 'Brighton Pharmacy', colours: { primary: '#0f1050', accent: '#5ee6b0' }, logo: { url: 'https://media.example/logo.png' },
  details: { suburb: 'Brighton', phone: '03 9000 0006' },
};

test('the fields: the browser and the config API have the same list, the same gaps and the same store data', () => {
  assert.deepEqual(D.FIELDS, server.FIELDS.map((f) => ({ ...f })));
  const bare = { storeCode: 'X-1', name: '', colours: {}, logo: null };
  for (const ph of [FULL, bare, { ...FULL, logo: null }, { ...FULL, details: { ...FULL.details, state: 'Victoria', address: 'x', hours: { mon: { open: '08:30', close: '19:00' } } } }, { ...FULL, details: undefined }]) {
    const gaps = D.missingFields(ph);
    assert.deepEqual(gaps.map((f) => f.id), server.missingFields(ph).map((f) => f.id));
    assert.equal(D.listOf(gaps), server.listOf(gaps));
    assert.deepEqual(D.campaignOf(ph), server.campaignOf(ph));
    assert.deepEqual(server.campaignOf(ph).store_info.opening_hours, [], 'a video has no hours to show');
  }
  assert.deepEqual(D.missingFields(FULL), []);
  assert.equal(D.missingFields(bare).length, D.FIELDS.length);
  assert.deepEqual(D.missingFields({ isMaster: true }), [], 'a master template is no location');
  assert.equal(D.listOf(D.missingFields({ ...FULL, logo: null, details: { suburb: ' ', phone: '' } })), 'suburb, phone and logo');
});

test('a preview draws the details that are filled in, and always the sample opening hours', () => {
  const s = M.previewStore(FULL, { promotions, templates, label: 'Pharmacy' }).store;
  assert.deepEqual(s.asWritten, ['State']);
  assert.deepEqual([s.name, s.suburb, s.phone, s.storeCode], ['Brighton Pharmacy', 'Brighton', '03 9000 0006', 'VIC-MP-006']);
  assert.deepEqual([s.brand, s.logo], [{ p: '#0f1050', a: '#5ee6b0' }, 'https://media.example/logo.png']);
  assert.deepEqual(s.sessions.map((x) => [x.day, x.open, x.close]), [...['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, '09:00', '17:30']), ['sat', '09:00', '13:00']]);
  assert.match(M.PREVIEW_TIP, /sample opening hours.*words such as \$\{Suburb\} are filled in automatically/);
});

test('on the location\'s own page its own details go over head office\'s; without one, head office\'s shows', () => {
  const of = (ph) => M.previewStore(D.withOwnDetails(ph), { promotions, templates, label: 'Pharmacy' }).store;
  const hq = { ...FULL, tokens: { Phone: '1300 000 000', Website: 'example.com' } };
  assert.deepEqual([of(hq).suburb, of(hq).phone, of(hq).brand], ['Brighton', '1300 000 000', { p: '#0f1050', a: '#5ee6b0' }], 'none of its own');
  const ph = { ...hq, preview: { name: 'Bay Pharmacy', colours: { primary: '#aa0000' }, logo: { url: 'https://media.example/own.png' }, details: { phone: '03 1' } } };
  const was = JSON.stringify(ph), s = of(ph);
  assert.deepEqual([s.name, s.suburb, s.phone, s.brand, s.logo, s.tokens.Website], ['Bay Pharmacy', 'Brighton', '03 1', { p: '#aa0000', a: '#5ee6b0' }, 'https://media.example/own.png', 'example.com'], 'its phone also over the one head office set by hand');
  assert.equal(JSON.stringify(ph), was, 'the record is not changed');
  assert.equal(M.previewStore(ph, { promotions, templates, label: '' }).store.name, 'Brighton Pharmacy', 'head office\'s previews never show them');
  assert.equal(of({ ...hq, details: {}, preview: { name: 'Bay Pharmacy' } }).suburb, '${Suburb}', 'none on either side');
});

test('who saved a field last and when', () => {
  const now = new Date('2026-12-28T18:30:00'), at = new Date('2026-12-28T18:20:00').toISOString();
  const ph = { ...FULL, saved: { suburb: { at, by: 'store' }, phone: { at: new Date('2026-11-02T09:05:00').toISOString(), by: 'hq' }, name: { at: new Date('2025-11-02T09:05:00').toISOString(), by: 'hq' } } };
  assert.equal(D.savedText(ph, 'suburb', 'practice', now), 'This practice · 6:20 pm');
  assert.equal(D.savedText(ph, 'phone', 'pharmacy', now), 'Head office · 2 Nov, 9:05 am');
  assert.equal(D.savedText(ph, 'name', 'pharmacy', now), 'Head office · 2 Nov 2025, 9:05 am');
  assert.equal(D.savedText(ph, 'accent', 'pharmacy', now), '', 'saved before this was recorded');
  // In the location's own settings: when it saved its own, else whose shows.
  const own = { ...ph, preview: { details: { phone: '03 1' }, saved: { phone: { at, by: 'store' }, suburb: { at, by: 'store' } } } };
  assert.equal(D.ownSavedText(own, 'phone', 'pharmacy', now), 'This pharmacy · 6:20 pm');
  assert.equal(D.ownSavedText(own, 'suburb', 'pharmacy', now), 'From head office', 'cleared again');
  assert.equal(D.ownSavedText({ ...own, details: {} }, 'suburb', 'pharmacy', now), '');
});

test('which designs show opening hours, and so have no video: the browser and the config API agree', () => {
  const { showsHours } = require('../config-api/src/video/jobs.js');
  const kinds = { scenes: 'promotion-scenes', hours: 'opening-hours', occasion: 'occasion', sale: 'sale' };
  const slots = R.defaultContent('scenes').slots;
  const cases = [
    ['hours', '', {}, true], ['hours', '<p>${Headline}</p>', {}, false], ['hours', '<p>${HoursCard}</p>', {}, true],
    ['scenes', '', { slots }, true], ['scenes', '', { slots, footer: { show: false } }, false], ['scenes', '', { slots, footer: { open: 'Come in' } }, true],
    ['scenes', '<p>${Headline}</p>', { slots }, false], ['scenes', '<p>${OpenToday}</p>', { slots, footer: { show: false } }, true], ['scenes', '<p>${Footer}</p>', { slots }, true],
    ['occasion', '', { beats: [{ text: 'Until ${CloseTime}' }] }, false], ['sale', '', { sale: {} }, false],
  ];
  for (const [base, html, content, want] of cases) {
    assert.equal(M.showsHours({ base, content, template: { html } }), want, `${base} ${html} ${JSON.stringify(content.footer)}`);
    assert.equal(showsHours({ template: { kind: kinds[base], html }, content }), want, `server: ${base} ${html}`);
  }
  for (const [text, want] of [['Open until ${CloseTime}', true], ['From ${OpenTime}', true], ['At ${StoreName}', false], ['', false]]) {
    const design = { layout: 'image-headline', text: { headline: { text } } };
    assert.equal(M.showsHours({ base: 'own', content: design }), want, text);
    assert.equal(showsHours({ design }), want, text);
    const free = { layout: 'free', lines: [{ id: 'a', text: 'Hi' }, { id: 'b', text }] };
    assert.deepEqual([M.showsHours({ base: 'own', content: free }), showsHours({ design: free })], [want, want], `free: ${text}`);
  }
});

// ── stored SKU, RRP and category (REQUIREMENTS.md item 42) ──────────────

test('a Sales Promos brand\'s stored SKU, RRP and category pass through saleCopy, so the editor never drops them', () => {
  const brandDetails = { natio: { sku: 'NAT-200', rrp: 24.95, category: 'Skincare' } };
  assert.deepEqual(R.saleCopy({ brands: ['NATIO', 'TOSHI'], brandDetails }).brandDetails, brandDetails);
});

test('otherTypeServices: what a location kept from its old business type, by id or by label', () => {
  const services = [{ id: 'flu', label: 'Flu vaccine' }, { id: 'vac', label: 'Vaccinations', businessType: 'pharmacy' }, { id: 'gum', label: 'Gum care', businessType: 'dentist' }, { id: 'mc-vac', label: 'Vaccinations', businessType: 'medical-centre' }];
  const content = { slots: [{ svc: 'flu', label: 'Our flu shot' }, { label: ' gum care ' }, { label: 'Vaccinations' }, { label: 'Something of ours' }, { svc: 'flu', label: 'Again' }] };
  assert.deepEqual(M.otherTypeServices(content, services, {}), ['Gum care']);
  assert.deepEqual(M.otherTypeServices(content, services, { businessType: 'dentist' }), ['Flu vaccine', 'Vaccinations']);
  assert.deepEqual(M.otherTypeServices(content, services, { businessType: 'medical-centre' }), ['Flu vaccine', 'Gum care']);
  assert.deepEqual(M.otherTypeServices({ headlines: [] }, services, {}), []);
});

test('availableFor: a location has its business type\'s templates; one being added has none until its type is chosen', () => {
  const all = ['pharmacy', 'dentist', 'medical-centre'], types = all.map((id) => ({ id, name: id }));
  const list = [{ id: 's', promoId: 'sale', templateId: M.BUILTIN_SALE, availableTo: ['pharmacy'] }, { id: 'm', promoId: 'morning', templateId: M.BUILTIN_SCENES, availableTo: all }, { id: 'd', promoId: 'd', templateId: M.BUILTIN_SCENES, availableTo: ['dentist'] }];
  const ids = (rec) => M.availableFor(list, rec).map((p) => p.id);
  assert.deepEqual([ids({ id: 'x' }), ids({ id: 'x', businessType: 'dentist' }), ids({ isMaster: true, businessType: 'medical-centre' }), ids({ id: null, businessType: '' }), ids({ id: null, businessType: 'dentist' })], [['s', 'm'], ['m', 'd'], ['m'], [], ['m', 'd']]);
  assert.deepEqual(Object.keys(M.newPharmacyContent(list, [], { id: null, businessType: 'dentist' })), ['m', 'd']);
  assert.deepEqual(M.newPharmacyContent(list, [], { id: null, businessType: '' }), {});
  assert.deepEqual(list.map((p) => M.typesShown(types, p)), [['pharmacy'], [], ['dentist']]);
});
