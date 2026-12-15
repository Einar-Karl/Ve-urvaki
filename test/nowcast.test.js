import { test } from 'node:test';
import assert from 'node:assert/strict';
const { makeRisk } = await import('../server/services/risk.js');

const start = '2026-11-20T00:00:00.000Z';
const series = (g = 10) => Array.from({ length: 72 }, () => ({ g, w: g * 0.65, dir: 200, p: 0, c: 20, t: 2, s: 0, sp: 0 }));
const hike = [{ id: 2, name: 'Glacier walk', type: 'hike', lat: 63.53, lon: -19.35, region: 'south', departures: ['10:00'], durationHours: 3, capacity: 20, priceISK: 16900 }];
const fc = (g = 10) => ({ start, nowHour: 8, regions: { south: series(g), 'tour:2': series(g) } });
const at = h => `2026-11-20T${String(h).padStart(2, '0')}:00:00Z`;

test('nowcast: a station measuring more gust than forecast raises risk for the next hours, fading out', () => {
  const base = makeRisk({ forecast: fc(), tours: hike }).riskAt(2, at(9));
  const obs = { 'tour:2': { name: 'Mýrdalssandur', km: 5, g: 26, w: 17 } };
  const r = makeRisk({ forecast: fc(), tours: hike, obs });
  const soon = r.riskAt(2, at(9)), later = r.riskAt(2, at(12)), after = r.riskAt(2, at(20));
  assert.ok(soon.cancel > base.cancel + 0.2, `${soon.cancel} vs ${base.cancel}`);
  assert.ok(soon.nowcast && soon.nowcast.station === 'Mýrdalssandur');
  assert.ok(later.cancel < soon.cancel, 'correction fades with lead time');
  const base20 = makeRisk({ forecast: fc(), tours: hike }).riskAt(2, at(20));
  assert.equal(after.nowcast, undefined); assert.ok(Math.abs(after.cancel - base20.cancel) < 1e-9, 'no effect after 6 h');
});

test('nowcast: calmer reading never lowers risk; far station counts less', () => {
  const base = makeRisk({ forecast: fc(20), tours: hike }).riskAt(2, at(9));
  const calm = makeRisk({ forecast: fc(20), tours: hike, obs: { 'tour:2': { name: 'x', km: 3, g: 5, w: 3 } } }).riskAt(2, at(9));
  assert.ok(Math.abs(calm.cancel - base.cancel) < 1e-9);
  const near = makeRisk({ forecast: fc(), tours: hike, obs: { 'tour:2': { name: 'n', km: 5, g: 24 } } }).riskAt(2, at(9));
  const far = makeRisk({ forecast: fc(), tours: hike, obs: { 'tour:2': { name: 'f', km: 39, g: 24 } } }).riskAt(2, at(9));
  assert.ok(near.cancel > far.cancel);
});

test('Kp: aurora tours get a lower-is-worse factor from the best hour; missing Kp is ignored', () => {
  const aur = [{ id: 5, name: 'Northern lights', type: 'aurora', lat: 64.1, lon: -21.9, region: 'rvk', departures: ['21:00'], durationHours: 3, capacity: 50, priceISK: 9900 }];
  const forecast = { start, nowHour: 8, regions: { rvk: series(8), 'tour:5': series(8) } };
  const kp = v => Array.from({ length: 24 }, (_, i) => ({ t: new Date(Date.parse(start) + i * 3 * 3600e3).toISOString(), kp: v }));
  const none = makeRisk({ forecast, tours: aur }).riskAt(5, at(21));
  assert.ok(!none.parts.some(p => p.k === 'kp'), 'no Kp data: factor left out, not worst case');
  const low = makeRisk({ forecast, tours: aur, kp: kp(0.3) }).riskAt(5, at(21));
  const high = makeRisk({ forecast, tours: aur, kp: kp(4) }).riskAt(5, at(21));
  assert.ok(low.cancel > high.cancel + 0.2, `${low.cancel} vs ${high.cancel}`);
  assert.equal(high.parts.find(p => p.k === 'kp').r, 0);
});
