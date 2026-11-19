// Official warnings (CAP 1.2) and daylight. CAP samples follow the CAP 1.2 standard and MeteoAlarm's
// awareness_level convention; the live Icelandic feed URL is still to be confirmed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.INGEST_DIR = mkdtempSync(join(tmpdir(), 'vv-w-')) + '/';
const { parseCap, capLinks, fetchWarnings } = await import('../server/connectors/warnings.js');
const { inPolygon, matchTours } = await import('../server/services/warnings.js');
const { makeRisk } = await import('../server/services/risk.js');
const { sunTimes, daylight, lightDuring } = await import('../server/lib/sun.js');
const { setFetch } = await import('../server/lib/http.js');

// Polygon around Mýrdalsjökull / Sólheimajökull (lat,lon pairs, closed)
const POLY = '63.3,-20.0 63.3,-18.5 63.9,-18.5 63.9,-20.0 63.3,-20.0';
const cap = ({ colour = 'orange', severity = 'Severe', status = 'Actual', msgType = 'Alert', id = 'IMO-1', sent = '2026-11-19T06:00:00+00:00', poly = POLY } = {}) => `<?xml version="1.0"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2"><identifier>${id}</identifier><sender>vedur.is</sender><sent>${sent}</sent>
<status>${status}</status><msgType>${msgType}</msgType><scope>Public</scope>
<info><language>is-IS</language><category>Met</category><event>Hvassviðri</event><severity>${severity}</severity><headline>Appelsínugul viðvörun: Suðurland</headline></info>
<info><language>en-GB</language><category>Met</category><event>Gale</event><urgency>Expected</urgency><severity>${severity}</severity><certainty>Likely</certainty>
<onset>2026-11-20T09:00:00+00:00</onset><expires>2026-11-20T21:00:00+00:00</expires><headline>Orange warning: South</headline>
<description>South-easterly gale 20-28 m/s with gusts over 40 m/s near mountains &amp; glaciers.</description>
<parameter><valueName>awareness_level</valueName><value>3; ${colour}; Severe</value></parameter>
<area><areaDesc>South</areaDesc>${poly ? `<polygon>${poly}</polygon>` : ''}</area></info></alert>`;

test('CAP: English info preferred, colour from awareness_level, polygon parsed, entities decoded', () => {
  const [w] = parseCap(cap());
  assert.equal(w.colour, 'orange'); assert.equal(w.event, 'Gale'); assert.equal(w.headline, 'Orange warning: South');
  assert.equal(w.onset, '2026-11-20T09:00:00+00:00'); assert.equal(w.polygons[0].length, 5); assert.deepEqual(w.polygons[0][0], [63.3, -20]);
  assert.match(w.description, /mountains & glaciers/);
});

test('CAP: severity fallback, tests and cancels skipped, green ignored', () => {
  const noLevel = cap({ severity: 'Extreme' }).replace(/<parameter>[\s\S]*?<\/parameter>/, '');
  assert.equal(parseCap(noLevel)[0].colour, 'red');
  assert.equal(parseCap(cap({ status: 'Exercise' })).length, 0);
  assert.equal(parseCap(cap({ msgType: 'Cancel' })).length, 0);
  assert.equal(parseCap(cap({ colour: 'green' })).length, 0);
  assert.equal(parseCap('<html>nope</html>').length, 0);
});

test('CAP feed: Atom links followed, updates replace older versions of the same warning', async () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><link rel="self" href="https://x.example/feed"/>
    <entry><link href="https://x.example/cap/1.xml" type="application/cap+xml"/></entry>
    <entry><link href="https://x.example/cap/2.xml" type="application/cap+xml"/></entry></feed>`;
  assert.deepEqual(capLinks(atom), ['https://x.example/cap/1.xml', 'https://x.example/cap/2.xml']);
  assert.deepEqual(capLinks('["https://a/1.xml",{"url":"https://a/2.xml"}]'), ['https://a/1.xml', 'https://a/2.xml']);
  setFetch(async u => ({ ok: true, status: 200, text: async () => (String(u).endsWith('feed') ? atom : String(u).endsWith('1.xml') ? cap({ colour: 'yellow', sent: '2026-11-19T06:00:00Z' }) : cap({ colour: 'orange', sent: '2026-11-19T09:00:00Z' })) }));
  const list = await fetchWarnings('https://x.example/feed');
  assert.equal(list.length, 1); assert.equal(list[0].colour, 'orange');   // the later update wins
});

test('warnings: point-in-polygon matches only tours inside the area', () => {
  const [w] = parseCap(cap());
  assert.equal(inPolygon([63.53, -19.35], w.polygons[0]), true);     // Sólheimajökull
  assert.equal(inPolygon([64.14, -21.94], w.polygons[0]), false);    // Reykjavík
  const m = matchTours([w], [{ id: 2, lat: 63.53, lon: -19.35 }, { id: 9, lat: 64.14, lon: -21.94 }, { id: 5 }]);
  assert.deepEqual(Object.keys(m), ['2']); assert.equal(m[2][0].colour, 'orange');
  assert.deepEqual(matchTours(parseCap(cap({ poly: '' })), [{ id: 2, lat: 63.53, lon: -19.35 }]), {});
});

test('risk: orange lifts cancel to ≥60 %, red to ≥90 %, only when the warning overlaps the trip', () => {
  const start = '2026-11-20T00:00:00.000Z', calm = Array.from({ length: 72 }, () => ({ g: 6, w: 4, dir: 200, p: 0, c: 30, t: 2, s: 0, sp: 0 }));
  const tours = [{ id: 2, name: 'Glacier walk', type: 'hike', lat: 63.53, lon: -19.35, region: 'south', departures: ['10:00'], durationHours: 3, capacity: 20, priceISK: 16900 }];
  const forecast = { start, nowHour: 0, regions: { south: calm, 'tour:2': calm } };
  const base = makeRisk({ forecast, tours }).riskAt(2, '2026-11-20T10:00:00Z');
  assert.equal(base.status, 'go'); assert.equal(base.warning, undefined);
  const w = c => ({ byTour: { 2: [{ colour: c, onset: '2026-11-20T09:00:00Z', expires: '2026-11-20T21:00:00Z', headline: 'x' }] } });
  const o = makeRisk({ forecast, tours, alerts: w('orange') }).riskAt(2, '2026-11-20T10:00:00Z');
  assert.ok(o.cancel >= 0.6 - 1e-9); assert.equal(o.status, 'cancel'); assert.equal(o.warning.colour, 'orange');
  assert.ok(Math.abs(o.go + o.change + o.cancel - 1) < 1e-9);
  const r = makeRisk({ forecast, tours, alerts: w('red') }).riskAt(2, '2026-11-20T10:00:00Z');
  assert.ok(r.cancel >= 0.9);
  const y = makeRisk({ forecast, tours, alerts: w('yellow') }).riskAt(2, '2026-11-20T10:00:00Z');
  assert.equal(y.status, 'go'); assert.equal(y.warning.colour, 'yellow');
  const before = makeRisk({ forecast, tours, alerts: w('red') }).riskAt(2, '2026-11-20T05:00:00Z');   // trip 05–08 ends before onset
  assert.equal(before.warning, undefined); assert.equal(before.status, 'go');
});

test('daylight: Reykjavík solstices and polar day at Grímsey', () => {
  const hm = x => new Date(x).toISOString().slice(11, 16), min = s => +s.slice(0, 2) * 60 + +s.slice(3);
  const dec = sunTimes(64.1466, -21.9426, Date.parse('2026-12-21T12:00:00Z'));
  assert.ok(Math.abs(min(hm(dec.rise)) - min('11:22')) <= 3, hm(dec.rise));   // published: 11:22
  assert.ok(Math.abs(min(hm(dec.set)) - min('15:29')) <= 3, hm(dec.set));     // published: 15:29
  assert.equal(sunTimes(66.54, -18.0, Date.parse('2026-06-21T12:00:00Z')).polar, 'day');
  const d = daylight(64.1466, -21.9426, Date.parse('2026-11-19T12:00:00Z'));
  assert.ok(d.daylightHours > 5.5 && d.daylightHours < 7);
  const L = lightDuring(64.1466, -21.9426, Date.parse('2026-12-21T14:00:00Z'), Date.parse('2026-12-21T18:00:00Z'));
  assert.deepEqual(L, { day: 1.5, twilight: 1.5, dark: 1 });   // 14:00–15:29 day, –16:48 twilight, then dark (15-min steps)
});
