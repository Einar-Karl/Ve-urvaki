// Test lab: fake Bókun, fake guests, one-click guest flow. Fake guests are never messaged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'vvtd-'));
Object.assign(process.env, {
  STORE_DIR: `${tmp}/store/`, INGEST_DIR: `${tmp}/ingest/`, SETTINGS_FILE: `${tmp}/settings.json`, POLICY_FILE: `${tmp}/policy.json`,
  TOURS_FILE: `${tmp}/tours.json`, MODEL_FILE: `${tmp}/model.json`, DATA_MODE: 'demo', PUBLIC_BASE_URL: 'https://vedur.example.is',
});
for (const k of ['MESSAGING_MODE', 'DASHBOARD_PASSWORD', 'ADMIN_PASSWORD', 'BOKUN_ACCESS_KEY', 'BOKUN_SECRET_KEY', 'BOOKINGS_MOCK']) delete process.env[k];
copyFileSync(new URL('../config/tours.json', import.meta.url), process.env.TOURS_FILE);

const { setFetch } = await import('../server/lib/http.js');
setFetch(async () => { throw new Error('blocked'); });
const td = await import('../server/services/testdata.js');
const { getBookings } = await import('../server/services/bookings.js');
const { readTours } = await import('../server/lib/sites.js');
const { listOutbox, deliver, compose } = await import('../server/services/messaging.js');
const { createServer } = await import('../server/index.js');

test('fake numbers are deterministic and within capacity', () => {
  const t = readTours().tours[0], iso = td.departuresOf(t)[0];
  assert.equal(td.fakePax(t, iso), td.fakePax(t, iso));
  assert.ok(td.fakePax(t, iso) <= t.capacity && td.fakePax(t, iso) >= 1);
  const g = td.fakeGuests(t, iso);
  assert.ok(g.length >= 2 && g.length <= 5);
  assert.deepEqual(g, td.fakeGuests(t, iso));
  assert.ok(g.every(x => x.email.endsWith('@example.com') && x.source === 'test-fake'));
});

test('bookings: none → test mode on → mock Bókun → real keys take over', async () => {
  const tours = readTours().tours;
  assert.equal((await getBookings({ tours })).mode, 'none');
  td.setTestMode(true);
  const b = await getBookings({ tours });
  assert.equal(b.mode, 'test'); assert.equal(b.source, 'mockbokun'); assert.ok(b.departures.length > 10);
  process.env.BOKUN_ACCESS_KEY = 'a'; process.env.BOKUN_SECRET_KEY = 'b';
  assert.notEqual((await getBookings({ tours, now: new Date(Date.now() + 3e5) })).source, 'mockbokun');
  delete process.env.BOKUN_ACCESS_KEY; delete process.env.BOKUN_SECRET_KEY;
  td.setTestMode(false);
});

test('fake guests are never messaged, even in live mode', async () => {
  process.env.MESSAGING_MODE = 'live';
  const g = { ref: 'TEST-1', name: 'A', phone: '+3546990001', email: 'a@example.com', source: 'test-fake' };
  let calls = 0; setFetch(async () => { calls++; throw new Error('no'); });
  const composed = compose('warning', { lang: 'en', guest: g, tourName: 'T', departure: new Date().toISOString(), link: 'https://x/g/1', deadlineIso: new Date().toISOString(), reason: { code: 'generic' } });
  const recs = await deliver({ caseId: 'c', kind: 'warning', guest: g, composed, lang: 'en' });
  assert.equal(calls, 0); assert.ok(recs.every(r => r.status === 'dry-run'));
  delete process.env.MESSAGING_MODE; setFetch(async () => { throw new Error('blocked'); });
});

test('HTTP: seed, run the flow, open the guest link, clear', async () => {
  const srv = createServer(); await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`, j = (p, o = {}) => fetch(base + p, { headers: { 'content-type': 'application/json' }, ...o }).then(async r => ({ s: r.status, b: await r.json() }));
  try {
    const seed = await j('/api/admin/testdata/seed', { method: 'POST', body: '{}' });
    assert.equal(seed.s, 200); assert.ok(seed.b.guests > 0); assert.equal(seed.b.enabled, true);
    assert.equal((await j('/api/admin/testdata/flow', { method: 'POST', body: '{}' })).s, 400);
    const flow = await j('/api/admin/testdata/flow', { method: 'POST', body: JSON.stringify({ phone: '+3546990000', lang: 'is', kind: 'cancelled' }) });
    assert.equal(flow.s, 200, JSON.stringify(flow.b));
    assert.match(flow.b.path, /^\/g\/[\w-]+$/);
    assert.ok(flow.b.messages.some(m => m.channel === 'sms' && m.status === 'dry-run' && m.text.includes(flow.b.path)));
    const tok = flow.b.path.slice(3);
    const gv = await j(`/api/guest/${tok}`);
    assert.equal(gv.s, 200);
    assert.ok(listOutbox().some(m => /^TEST-YOU/.test(m.ref)));
    const clr = await j('/api/admin/testdata', { method: 'DELETE' });
    assert.equal(clr.s, 200); assert.equal(clr.b.enabled, false); assert.equal(clr.b.fakeGuests, 0); assert.equal(clr.b.you, 0);
    assert.equal((await j(`/api/guest/${tok}`)).s, 404);
  } finally { srv.close(); }
});
