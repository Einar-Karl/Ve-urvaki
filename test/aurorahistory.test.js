// Aurora history: darkness + observed Kp + cloud per night, guides' "seen?" reports, training dedupe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'vvau-'));
Object.assign(process.env, { INGEST_DIR: `${tmp}/ingest/`, SETTINGS_FILE: `${tmp}/settings.json` });
const { darkHours, classifyNight, getAuroraHistory, seasonRange, latestSeasons } = await import('../server/services/aurorahistory.js');
const { append, validate } = await import('../server/services/ingest.js');
const { parseGfz } = await import('../server/connectors/gfz.js');
const { buildSamples } = await import('../server/services/model.js');
const { setFetch } = await import('../server/lib/http.js');

const RVK = [64.15, -21.94];
test('darkHours: long December nights, none at midsummer', () => {
  assert.ok(darkHours(...RVK, Date.parse('2026-12-15T00:00:00Z')).length >= 17);
  assert.equal(darkHours(...RVK, Date.parse('2026-06-20T00:00:00Z')).length, 0);
});

test('classifyNight: clear + active = good, clear + quiet = weak, overcast = cloudy, no dark = light', () => {
  const h = (c, kp, n = 6) => Array.from({ length: n }, (_, i) => ({ ms: i * 3600e3, c, kp }));
  assert.equal(classifyNight(h(10, 3)).status, 'good');
  assert.equal(classifyNight(h(10, 0.7)).status, 'weak');
  assert.equal(classifyNight(h(95, 5)).status, 'cloudy');
  assert.equal(classifyNight(h(55, 3)).status, 'maybe');
  assert.equal(classifyNight([]).status, 'light');
  assert.equal(classifyNight(h(null, 3)).status, 'unknown');
});

test('parseGfz handles the JSON service shape', () => {
  const r = parseGfz({ datetime: ['2026-12-01T00:00:00Z', '2026-12-01T03:00:00Z'], Kp: [2.333, 4], status: ['def', 'now'] });
  assert.equal(r.length, 2); assert.equal(r[1].kp, 4);
});

test('ingest: aurora report must be yes, faint or no', () => {
  const base = { tourId: 5, departure: '2026-12-01T21:00:00Z', outcome: 'ran' };
  assert.equal(validate('outcomes', { ...base, aurora: 'yes' }), null);
  assert.match(validate('outcomes', { ...base, aurora: 'maybe' }), /aurora must be/);
});

test('getAuroraHistory (live, mocked): nights classified from Kp + cloud, decisions and reports attached', async () => {
  const now = new Date('2026-12-15T10:00:00Z'), tours = [{ id: 5, name: 'Norðurljós', type: 'aurora', lat: RVK[0], lon: RVK[1] }, { id: 1, name: 'Hike', type: 'hike', lat: 64, lon: -20 }];
  append('outcomes', { tourId: 5, departure: '2026-12-13T21:00:00Z', outcome: 'cancelled' });
  append('outcomes', { tourId: 5, departure: '2026-12-12T21:00:00Z', outcome: 'ran' });
  append('outcomes', { tourId: 5, departure: '2026-12-12T21:00:00Z', outcome: 'ran', aurora: 'yes' });   // report replaces
  setFetch(async url => {
    const u = String(url);
    if (u.includes('gfz')) { const t = [], kp = []; for (let ms = Date.parse('2026-11-01T00:00:00Z'); ms < now; ms += 3 * 3600e3) { t.push(new Date(ms).toISOString()); kp.push(3); } return { ok: true, status: 200, json: async () => ({ datetime: t, Kp: kp }) }; }
    if (u.includes('open-meteo')) { const time = [], cc = []; for (let ms = Date.parse('2026-11-01T00:00:00Z'); ms < now.getTime() + 86400e3; ms += 3600e3) { const d = new Date(ms); time.push(d.toISOString().slice(0, 16)); cc.push(new Date(ms - 12 * 3600e3).getUTCDate() % 2 ? 10 : 100); } return { ok: true, status: 200, json: async () => ({ hourly: { time, cloud_cover: cc } }) }; }
    throw new Error('unexpected ' + u);
  });
  const r = await getAuroraHistory({ days: 30, now, tours, mode: 'auto' });
  assert.equal(r.mode, 'live'); assert.equal(r.kpSource, 'gfz'); assert.equal(r.sites.length, 1);
  const n = Object.fromEntries(r.sites[0].nights.map(x => [x.night, x]));
  assert.equal(n['2026-12-13'].status, 'good');      // evening of the 13th is clear (odd day) with Kp 3
  assert.equal(n['2026-12-12'].status, 'cloudy');    // night of the 12th (even) overcast until noon next day
  assert.equal(n['2026-12-13'].decisions[0].outcome, 'cancelled');
  assert.equal(n['2026-12-12'].decisions.length, 1); assert.equal(n['2026-12-12'].decisions[0].aurora, 'yes');
  assert.equal(r.summary.cancelledOnGood, 1); assert.equal(r.summary.seen, 1);
  setFetch(async () => { throw new Error('blocked'); });
});

test('training counts each departure once (later record wins)', async () => {
  const tours = [{ id: 5, name: 'x', type: 'aurora' }];
  const recs = [{ tourId: 5, departure: '2026-12-01T21:00:00Z', outcome: 'ran', snapshot: { g: 10 } }, { tourId: 5, departure: '2026-12-01T21:00:00.000Z', outcome: 'ran', aurora: 'no', snapshot: { g: 10 } }];
  const { samples } = await buildSamples(recs, tours);
  assert.equal(samples.length, 1);
});

test('seasons: winter = 1 Sep to 15 Apr, capped at the ERA5 lag; list starts with this winter', () => {
  const now = new Date('2026-12-15T10:00:00Z');
  assert.deepEqual(latestSeasons(now), [2026, 2025, 2024]);
  assert.deepEqual(latestSeasons(new Date('2026-05-01T00:00:00Z')), [2025, 2024, 2023]);
  const r = seasonRange(2025, now);
  assert.equal(new Date(r.start).toISOString().slice(0, 10), '2025-09-01'); assert.equal(new Date(r.end).toISOString().slice(0, 10), '2026-04-15'); assert.equal(r.days, 227);
  assert.equal(new Date(seasonRange(2026, now).end).toISOString().slice(0, 10), '2026-12-09');
  assert.throws(() => seasonRange(2027, now), /no archived nights/);
});

test('getAuroraHistory season mode uses the ERA5 archive (models=era5) for a whole past winter', async () => {
  const now = new Date('2026-12-15T10:00:00Z'), tours = [{ id: 5, name: 'Norðurljós', type: 'aurora', lat: RVK[0], lon: RVK[1] }];
  const seen = [];
  setFetch(async url => {
    const u = String(url); seen.push(u);
    if (u.includes('gfz')) { const t = [], kp = []; for (let ms = Date.parse('2025-08-31T00:00:00Z'); ms < Date.parse('2026-04-18T00:00:00Z'); ms += 3 * 3600e3) { t.push(new Date(ms).toISOString()); kp.push(2.67); } return { ok: true, status: 200, json: async () => ({ datetime: t, Kp: kp }) }; }
    if (u.includes('archive-api')) { const time = [], cc = []; for (let ms = Date.parse('2025-09-01T00:00:00Z'); ms < Date.parse('2026-04-17T00:00:00Z'); ms += 3600e3) { time.push(new Date(ms).toISOString().slice(0, 16)); cc.push(20); } return { ok: true, status: 200, json: async () => ({ hourly: { time, cloud_cover: cc } }) }; }
    throw new Error('unexpected ' + u);
  });
  const r = await getAuroraHistory({ season: 2025, now, tours, mode: 'auto' });
  assert.equal(r.season, 2025); assert.equal(r.cloudSource, 'era5'); assert.equal(r.sites[0].nights.length, 227);
  assert.ok(seen.some(u => u.includes('archive-api') && u.includes('models=era5') && u.includes('start_date=2025-09-01')));
  assert.equal(r.sites[0].nights.find(n => n.night === '2025-12-01').status, 'good');
  setFetch(async () => { throw new Error('blocked'); });
});
