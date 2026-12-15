// Live aurora panel: NOAA solar wind parsing, guide assessment, OVATION lookup, demo endpoint shape.
import test from 'node:test';
import assert from 'node:assert/strict';
const { solarWindSeries, parseOvation, parseTable } = await import('../server/connectors/noaa.js');
const { assess, demoAuroraNow, SW_LIMITS } = await import('../server/services/auroranow.js');

const T = m => new Date(Date.parse('2026-12-15T20:00:00Z') + m * 60e3).toISOString().replace('T', ' ').slice(0, 23);
test('solar wind: header-row tables merged into 5-minute means', () => {
  const mag = [['time_tag', 'bx_gsm', 'by_gsm', 'bz_gsm', 'lon_gsm', 'lat_gsm', 'bt'], [T(0), '1', '2', '-6', '0', '0', '8'], [T(1), '1', '2', '-8', '0', '0', '9'], [T(6), '1', '2', null, '0', '0', '7']];
  const plasma = [['time_tag', 'density', 'speed', 'temperature'], [T(0), '4', '510', '1e5'], [T(2), '6', '530', '1e5']];
  assert.equal(parseTable(mag).length, 3);
  const s = solarWindSeries(mag, plasma);
  assert.equal(s.length, 2); assert.equal(s[0].bz, -7); assert.equal(s[0].speed, 520); assert.equal(s[0].density, 5); assert.equal(s[1].bz, null); assert.equal(s[1].bt, 7);
});

test('assess: sustained southward Bz + fast wind = strong; northward = quiet; delay from speed', () => {
  const now = Date.parse('2026-12-15T21:00:00Z');
  const mk = (bz, speed, density = 5) => Array.from({ length: 13 }, (_, i) => ({ t: new Date(now - (60 - i * 5) * 60e3).toISOString(), bz, bt: 12, speed, density }));
  const strong = assess(mk(-12, 700, 15), now);
  assert.equal(strong.level, 'strong'); assert.ok(strong.southMin >= 55); assert.equal(strong.delayMin, Math.round(1.5e6 / 700 / 60));
  assert.equal(assess(mk(4, 380), now).level, 'quiet');
  assert.equal(assess(mk(-6, 420), now).level, 'good');
  assert.equal(SW_LIMITS.bzGood, -5);
});

test('OVATION: 0–359 longitudes, lookup by Iceland coordinates', () => {
  const ov = parseOvation({ 'Observation Time': '2026-12-15T20:30:00Z', 'Forecast Time': '2026-12-15T21:15:00Z', coordinates: [[338, 64, 42], [343, 66, 61]] });
  assert.equal(ov.at(64.1, -21.9), 42); assert.equal(ov.at(65.7, -17.0), 61); assert.equal(ov.at(10, 10), null);
});

test('demo aurora-now has every part the panel needs', () => {
  const d = demoAuroraNow({ tours: [{ id: 5, type: 'aurora', lat: 65.6, lon: -16.9 }] });
  assert.ok(d.solarWind.length > 200); assert.ok(['strong', 'good', 'some', 'quiet'].includes(d.assessment.level));
  assert.ok(d.ovation.grid.length > 50); assert.ok(d.ovation.tours[5] != null); assert.ok(d.kp.length > 10);
});
