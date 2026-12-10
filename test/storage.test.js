// Appwrite storage (server/lib/remote.js + appwrite.js) against a small fake of Appwrite's TablesDB REST API,
// so the tests run offline. The fake keeps rows in memory and sets $updatedAt the way Appwrite does.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'vv-store-'));
mkdirSync(join(tmp, 'cfg'), { recursive: true });
writeFileSync(join(tmp, 'cfg', 'tours.json'), readFileSync(new URL('../config/tours.json', import.meta.url)));

// ---------- fake Appwrite ----------
const db = new Map();              // $id → row
let down = false, tick = 0;
const stamp = () => new Date(Date.UTC(2026, 11, 10, 12, 0, 0) + tick++).toISOString().replace('Z', '+00:00');
const hashId = (c, id) => createHash('sha256').update(`${c}\u0000${id}`).digest('hex').slice(0, 32);
const store = r => { const row = { $id: r.$id, collection: r.collection, key: r.key, data: r.data ?? null, deleted: !!r.deleted, $updatedAt: stamp() }; db.set(row.$id, row); return row; };
// What "another instance" writes. data is a JS value (stored as JSON text, as the app does).
const upsert = ({ collection, id, data, deleted }) => store({ $id: hashId(collection, id), collection, key: id, data: data == null ? null : JSON.stringify(data), deleted });
const ROWS = '/v1/tablesdb/vedurvaki/tables/records/rows';
const fake = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const reply = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (down) return reply(503, { message: 'down', type: 'general_unavailable' });
  if (u.pathname !== ROWS) return reply(404, { message: 'Table not found', type: 'table_not_found' });
  if (req.headers['x-appwrite-project'] !== 'proj' || req.headers['x-appwrite-key'] !== 'secret-key') return reply(401, { message: 'unauthorized' });
  if (req.method === 'GET') {
    const qs = [...u.searchParams.entries()].filter(([k]) => /^queries\[\d+\]$/.test(k)).map(([, v]) => JSON.parse(v));
    let rows = [...db.values()];
    for (const q of qs) if (q.method === 'greaterThan') rows = rows.filter(r => Date.parse(r[q.attribute]) > Date.parse(q.values[0]));
    rows.sort((a, b) => (a.$updatedAt < b.$updatedAt ? -1 : a.$updatedAt > b.$updatedAt ? 1 : a.$id < b.$id ? -1 : 1));
    const cur = qs.find(q => q.method === 'cursorAfter');
    if (cur) rows = rows.slice(rows.findIndex(r => r.$id === cur.values[0]) + 1);
    const lim = qs.find(q => q.method === 'limit')?.values[0] ?? 25;
    return reply(200, { total: 0, rows: rows.slice(0, lim) });
  }
  if (req.method === 'PUT') {
    let b = ''; for await (const c of req) b += c;
    const rows = JSON.parse(b).rows;
    if (rows.length > 100) return reply(400, { message: 'too many rows' });
    for (const r of rows) if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,35}$/.test(r.$id)) return reply(400, { message: `bad id ${r.$id}` });
    return reply(200, { total: rows.length, rows: rows.map(store) });
  }
  reply(405, {});
});
await new Promise(r => fake.listen(0, '127.0.0.1', r));

Object.assign(process.env, {
  APPWRITE_ENDPOINT: `http://127.0.0.1:${fake.address().port}/v1`, APPWRITE_PROJECT_ID: 'proj', APPWRITE_API_KEY: 'secret-key', STORE_BACKEND: 'appwrite',
  STORE_DIR: join(tmp, 'store') + '/', INGEST_DIR: join(tmp, 'ingest') + '/', DATA_MODE: 'demo',
  TOURS_FILE: join(tmp, 'cfg', 'tours.json'), SETTINGS_FILE: join(tmp, 'cfg', 'settings.json'), POLICY_FILE: join(tmp, 'cfg', 'policy.json'),
  CAMERAS_FILE: join(tmp, 'cfg', 'cameras.json'), MODEL_FILE: join(tmp, 'cfg', 'thresholds.json'), AUTO_TRAIN: '0', CRON_SECRET: 'cron-secret',
});
delete process.env.DASHBOARD_PASSWORD; delete process.env.ADMIN_PASSWORD; delete process.env.VERCEL;

const remote = await import('../server/lib/remote.js');
const { col, resetStoreCache } = await import('../server/lib/store.js');
const ingest = await import('../server/services/ingest.js');
const { savePolicy, getPolicy } = await import('../server/services/policy.js');
const { createServer } = await import('../server/index.js');
remote.reset();
test.after(() => fake.close());

const row = (c, id) => { const r = db.get(hashId(c, id)); return r && { ...r, data: r.data == null ? null : JSON.parse(r.data) }; };
const rowsOf = c => [...db.values()].filter(x => x.collection === c).map(r => ({ ...r, data: r.data == null ? null : JSON.parse(r.data) }));
const basic = (u, pw) => ({ authorization: `Basic ${Buffer.from(`${u}:${pw}`).toString('base64')}` });
const DASH = basic('arctic', 'dash-pw'), ADM = basic('admin', 'admin-pw');
const loginOn = () => Object.assign(process.env, { DASHBOARD_PASSWORD: 'dash-pw', ADMIN_PASSWORD: 'admin-pw' });

test('enabled(): needs the Appwrite settings, and Vercel or STORE_BACKEND=appwrite; STORE_BACKEND=local wins', () => {
  const k = { APPWRITE_ENDPOINT: 'x', APPWRITE_PROJECT_ID: 'p', APPWRITE_API_KEY: 'y' };
  assert.equal(remote.enabled({ APPWRITE_ENDPOINT: 'x', APPWRITE_PROJECT_ID: 'p', VERCEL: '1' }), false);
  assert.equal(remote.enabled({}), false);
  assert.equal(remote.enabled({ VERCEL: '1' }), false);
  assert.equal(remote.enabled({ ...k }), false);                         // Docker keeps its disk unless asked
  assert.equal(remote.enabled({ ...k, VERCEL: '1' }), true);
  assert.equal(remote.enabled({ ...k, STORE_BACKEND: 'appwrite' }), true);
  assert.equal(remote.enabled({ ...k, VERCEL: '1', STORE_BACKEND: 'local' }), false);
});

test('records: put and remove are saved as rows; a removal keeps no data', async () => {
  await remote.sync({ force: true });
  col('guests').put({ id: 'g1', name: 'Anna', phone: '+3546000000' });
  assert.equal(row('guests', 'g1'), undefined);                          // nothing is sent until flush
  assert.deepEqual(await remote.flush(), { pushed: 1 });
  assert.equal(row('guests', 'g1').data.name, 'Anna');
  col('guests').remove('g1');
  await remote.flush();
  assert.equal(row('guests', 'g1').deleted, true);
  assert.equal(row('guests', 'g1').data, null);                          // erased guest: no personal data left behind
  assert.equal(remote.status().pending, 0);
});

test('records: changes written by another instance are pulled in, including deletions', async () => {
  upsert({ collection: 'cases', id: 'c1', data: { id: 'c1', state: 'sent' } });
  await remote.sync({ force: true });
  assert.equal(col('cases').get('c1').state, 'sent');
  upsert({ collection: 'cases', id: 'c1', data: { id: 'c1', state: 'done' } });
  await remote.sync({ force: true });
  assert.equal(col('cases').get('c1').state, 'done');
  upsert({ collection: 'cases', id: 'c1', data: null, deleted: true });
  await remote.sync({ force: true });
  assert.equal(col('cases').get('c1'), null);
  resetStoreCache();                                                      // also written to this instance's files
  assert.equal(col('cases').get('c1'), null);
});

test('records: an unsaved local change is not overwritten by an older copy from the database', async () => {
  upsert({ collection: 'vouchers', id: 'v1', data: { id: 'v1', amount: 100 } });
  await remote.sync({ force: true });
  col('vouchers').put({ id: 'v1', amount: 250 });
  await remote.sync({ force: true });                                     // same row comes back inside the overlap window
  assert.equal(col('vouchers').get('v1').amount, 250);
  await remote.flush();
  await remote.sync({ force: true });
  assert.equal(col('vouchers').get('v1').amount, 250);
  assert.equal(row('vouchers', 'v1').data.amount, 250);
});

test('config files: admin edits are pushed, and edits from another instance are written to the file', async () => {
  savePolicy({ creditBonusPct: 15 });
  await remote.flush();
  assert.equal(JSON.parse(row('_config', 'policy').data.text).creditBonusPct, 15);
  const other = { ...getPolicy(), creditBonusPct: 20 };
  upsert({ collection: '_config', id: 'policy', data: { text: JSON.stringify(other) } });
  await remote.sync({ force: true });
  assert.equal(getPolicy().creditBonusPct, 20);
  assert.deepEqual(await remote.flush(), { pushed: 0 });                  // pulled content is not pushed back
});

test('ingest: recorded decisions are rows in the database, read back in arrival order with their own fields', async () => {
  const r = ingest.append('outcomes', [
    { id: 'caller-1', tourId: 2, departure: '2026-12-01T09:00:00Z', outcome: 'cancelled' },
    { tourId: 3, departure: '2026-12-01T10:00:00Z', outcome: 'ran' },
  ]);
  assert.equal(r.ok, true);
  await remote.flush();
  const rows = rowsOf('ingest_outcomes');
  assert.equal(rows.length, 2);
  const back = ingest.read('outcomes');
  assert.deepEqual(back.map(o => o.tourId), [2, 3]);
  assert.equal(back[0].id, 'caller-1');                                   // the caller's own id is kept
  assert.ok(back[0].receivedAt);
});

test('server: a request\'s changes are saved before the response finishes; other instances\' rows are visible', async () => {
  loginOn();
  const srv = createServer(); await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const before = rowsOf('ingest_outcomes').length;
    const post = await fetch(`${base}/api/ingest/outcomes`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...DASH }, body: JSON.stringify({ tourId: 1, departure: '2026-12-02T09:00:00Z', outcome: 'changed' }) });
    assert.equal(post.status, 202);
    assert.equal(rowsOf('ingest_outcomes').length, before + 1);   // already in the database
    upsert({ collection: 'ingest_outcomes', id: '2026-12-09T23:59:59.000Z~000000~other', data: { id: 'x', rec: { tourId: 9, departure: '2026-12-03T09:00:00Z', outcome: 'ran' } } });
    await new Promise(r => setTimeout(r, 1100));                          // pulls are throttled to one a second
    const got = await (await fetch(`${base}/api/ingest/outcomes`, { headers: DASH })).json();
    assert.equal(got.at(-1).tourId, 9);
  } finally { srv.close(); }
});

test('server: with Appwrite down, requests still work and changes wait for the next successful save', async () => {
  loginOn();
  const srv = createServer(); await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    down = true;
    await new Promise(r => setTimeout(r, 1100));
    const post = await fetch(`${base}/api/ingest/outcomes`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...DASH }, body: JSON.stringify({ tourId: 4, departure: '2026-12-04T09:00:00Z', outcome: 'cancelled' }) });
    assert.equal(post.status, 202);
    assert.match(remote.status().lastError, /Appwrite 503/);
    assert.equal(remote.status().pending, 1);
    const ov = await (await fetch(`${base}/api/admin/overview`, { headers: ADM })).json();
    assert.equal(ov.storage.pending, 1);
    assert.equal(ov.ephemeralStorage, false);
    down = false;
    await remote.flush();
    assert.equal(remote.status().pending, 0);
    assert.equal(remote.status().lastError, null);
    assert.ok(rowsOf('ingest_outcomes').some(x => x.data.rec.tourId === 4));
  } finally { down = false; srv.close(); }
});

test('many changes at once are sent in batches of 100, and long record ids still make valid row ids', async () => {
  const many = Array.from({ length: 250 }, (_, i) => ({ id: `audit-${i}-${'x'.repeat(80)}`, at: i }));
  col('audit').putMany(many);
  assert.deepEqual(await remote.flush(), { pushed: 250 });
  assert.equal(rowsOf('audit').length, 250);
  assert.equal(row('audit', many[249].id).data.at, 249);
});

test('accounts: sign-up is stored in Appwrite like any other record', async () => {
  const users = await import('../server/services/users.js');
  process.env.SETUP_CODE = 'setup-123';
  assert.equal(users.backend(), 'appwrite');
  const u = await users.signup({ email: 'Einar@Example.is', name: 'Einar', password: 'a long password', setupCode: 'setup-123' });
  await remote.flush();
  const r = row('users', u.id);
  assert.equal(r.data.email, 'einar@example.is');
  assert.match(r.data.passwordHash, /^scrypt\$/);
  delete process.env.SETUP_CODE;
});

test('cron: /api/cron/nightly needs CRON_SECRET and runs guest-data retention', async () => {
  loginOn();
  const srv = createServer(); await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/cron/nightly`)).status, 401);
    assert.equal((await fetch(`${base}/api/cron/nightly`, { headers: { authorization: 'Bearer wrong' } })).status, 401);
    const r = await fetch(`${base}/api/cron/nightly`, { headers: { authorization: 'Bearer cron-secret' } });
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.ok, true); assert.ok(b.retention); assert.equal(b.train, undefined);   // AUTO_TRAIN=0 skips training
  } finally { srv.close(); }
});
