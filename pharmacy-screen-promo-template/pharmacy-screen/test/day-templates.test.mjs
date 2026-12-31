// The day templates (js/render.js OCCASIONS): each code plays its own design whatever the date, an unknown code is an
// error and never another template, and the Fallback plays only when there is nothing to play.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { occasionCopy, storeModel, resolvePromotion, sequence, ScreenError, OCCASION_IDS } from '../js/render.js';
import { storeDate, parseTestDate } from '../js/hours.js';
import { fromPublishedConfig } from '../js/live-data.js';

const require = createRequire(import.meta.url);
const { buildScreenConfig } = require('../config-api/src/publish.js');
const { DAY_CODES, OCCASIONS } = require('../config-api/src/builtins.js');

const day = (s) => { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; };
const campaign = (code, suburb = 'Beaumaris') => ({ data: { store_location: { store_code: code }, store_info: { address_info: { suburb } } } });
const PH = { id: 'rec-ph', storeCode: 'VIC-MP-001', name: 'Beaumaris Pharmacy', colours: { primary: '#0f1050', accent: '#5ee6b0' }, logo: null };
const promotions = DAY_CODES.map((c) => ({ id: 'rec-' + c, promoId: c, name: c, templateId: 'builtin-occasion-' + c }));
const publish = (ph, extra = []) => fromPublishedConfig(buildScreenConfig({ ...PH, ...ph }, [...promotions, ...extra], [], '2026-11-20T00:00:00.000Z'));

test('the screen and the config API list the same designs', () => {
  assert.deepEqual(OCCASION_IDS, OCCASIONS.map(([id]) => id));
  assert.deepEqual(DAY_CODES, ['christmas', 'new-years', 'australia-day', 'valentines-day', 'easter', 'anzac-day']);
});

test('each code plays its own design in July and in December, with the location\'s copy', () => {
  const cfg = publish({ content: { 'rec-australia-day': { beats: [{ label: '26 January', text: 'Aussie, ${Suburb}', dur: 5 }] } } });
  const store = storeModel(campaign('VIC-MP-001'), cfg);
  for (const code of DAY_CODES) for (const d of ['2026-07-01', '2026-12-25']) {
    const play = resolvePromotion(cfg, store, code, { today: day(d) });
    assert.deepEqual([play.base, play.occasion, play.promoId], ['occasion', code, code], d);
  }
  const aus = resolvePromotion(cfg, store, 'australia-day').content.beats;
  assert.deepEqual(aus[0], { label: '26 January', text: 'Aussie, ${Suburb}', dur: 5 });
  assert.equal(aus[1].text, 'Enjoy the sunshine', 'a missing line is the design\'s own');
  assert.deepEqual(occasionCopy('christmas', { from: '12-10', to: '12-24', beats: [] }), occasionCopy('christmas'), 'old dates mean nothing');
});

test('`occasions`, `fallback`, a made-up code and none at all are errors, never another template', () => {
  const cfg = publish({ content: {} }, [{ id: 'old', promoId: 'occasions', name: 'Seasonal', templateId: 'builtin-occasion-christmas' }]);
  const store = storeModel(campaign('VIC-MP-001'), cfg);
  for (const code of ['occasions', 'fallback', 'halloween', '', undefined]) {
    assert.throws(() => resolvePromotion(cfg, store, code), (e) => e instanceof ScreenError && e.code === 'unknown-promo', String(code));
  }
});

test('a template that is not for the location\'s business type plays its Fallback; an unknown code is still an error', () => {
  const sale = { id: 'rec-sale', promoId: 'sale', name: 'Sales Promos', templateId: 'builtin-sale' }, gone = { id: 'rec-w', promoId: 'winter', name: 'Winter', templateId: 'builtin-promotion-scenes', availableTo: ['pharmacy', 'medical-centre'] };
  const at = (ph) => { const cfg = publish(ph, [sale, gone]); return [cfg, storeModel(campaign('VIC-MP-001'), cfg)]; };
  const [cfg, store] = at({ businessType: 'dentist' });
  assert.deepEqual(cfg.promotions.map((p) => p.promoId).filter((c) => !DAY_CODES.includes(c)), []);
  for (const code of ['sale', 'winter']) {
    const play = resolvePromotion(cfg, store, code);
    assert.deepEqual([play.base, play.occasion, play.promoId, play.content.beats[1].text], ['occasion', 'fallback', code, 'for supporting your local dental practice']);
  }
  assert.throws(() => resolvePromotion(cfg, store, 'nope'), (e) => e.code === 'unknown-promo');
  assert.equal(resolvePromotion(cfg, store, 'christmas').occasion, 'christmas');
  assert.equal(resolvePromotion(...at({ businessType: 'medical-centre' }), 'winter').base, 'scenes');
  assert.equal(resolvePromotion(...at({}), 'sale').base, 'sale');
});

test('the store\'s date in its time zone, and the date= test parameter', () => {
  // 13:30 UTC on 14 Dec is already 15 Dec in Melbourne (UTC+11).
  assert.deepEqual(storeDate('Australia/Melbourne', new Date('2026-12-14T13:30:00Z')), { y: 2026, m: 12, d: 15 });
  assert.deepEqual(storeDate('Australia/Perth', new Date('2026-12-14T13:30:00Z')), { y: 2026, m: 12, d: 14 });
  assert.deepEqual(parseTestDate('2026-12-20'), { y: 2026, m: 12, d: 20 });
  assert.deepEqual(parseTestDate('1-26', 2027), { y: 2027, m: 1, d: 26 });
  assert.equal(parseTestDate('2027-02-30'), null);
  assert.equal(parseTestDate('soon', 2027), null);
});

test('the Fallback: never empty, exactly 7 s in three beats, the location\'s own or its business type\'s copy', () => {
  const texts = (ph) => {
    const cfg = publish(ph), store = storeModel(campaign('VIC-MP-001'), cfg);
    const play = resolvePromotion(cfg, store, 'local-promo'); // no local promo is active;
    assert.deepEqual([play.base, play.occasion], ['occasion', 'fallback']);
    assert.deepEqual(sequence(play).map((x) => x.t), [2, 3, 2]);
    return play.content.beats.map((b) => b.text);
  };
  assert.deepEqual(texts({}), ['Thank you, ${Suburb}', 'for supporting your local pharmacy', '${StoreName}']);
  assert.equal(texts({ businessType: 'dentist' })[1], 'for supporting your local dental practice');
  assert.deepEqual(texts({ fallback: { beats: [{ text: 'Cheers' }, { text: 'a' }, { text: 'b' }] } }), ['Cheers', 'a', 'b']);
});
