// Neon/Postgres backend, tested against a fake database that understands the store's few SQL statements.
// "Restarting" the server = setDb(sameFake): all in-memory state is dropped, only the fake database remains.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'vvn-'));
Object.assign(process.env, { STORE_DIR: `${tmp}/store/`, INGEST_DIR: `${tmp}/ingest/`, SETTINGS_FILE: `${tmp}/settings.json`, POLICY_FILE: `${tmp}/policy.json`, TOURS_FILE: `${tmp}/tours.json`, MODEL_FILE: `${tmp}/model.json`, CAMERAS_FILE: `${tmp}/cameras.json`, DATA_MODE: 'demo', STORE_SYNC_MS: '0' });
for (const k of ['DASHBOARD_PASSWORD', 'ADMIN_PASSWORD', 'SETUP_CODE', 'DATABASE_URL', 'POSTGRES_URL', 'VERCEL']) delete process.env[k];
copyFileSync(new URL('../config/tours.json', import.meta.url), process.env.TOURS_FILE);
const { setFetch } = await import('../server/lib/http.js');
setFetch(async () => { throw new Error('blocked'); });
const store = await import('../server/lib/store.js');
const users = await import('../server/services/users.js');
const { createServer } = await import('../server/index.js');

function fakeDb() {
  const rows = new Map(), files = new Map(); const log = []; let failWrites = 0;
  return {
    rows, files, log, failNext: n => { failWrites = n; },
    async query(text, params = []) {
      log.push(text.slice(0, 22));
      if (/^create table/.test(text)) return [];
      if (/^select col, id, data/.test(text)) return [...rows.values()].map(r => ({ ...r, data: JSON.parse(JSON.stringify(r.data)) }));
      if (/^with ups/.test(text)) {
        if (failWrites > 0) { failWrites--; throw new Error('connection reset'); }
        for (const u of JSON.parse(params[0])) rows.set(`${u.col}\0${u.id}`, { col: u.col, id: u.id, data: u.data });
        for (const d of JSON.parse(params[1])) rows.delete(`${d.col}\0${d.id}`);
        return [{ ups: 0, dels: 0 }];
      }
      if (/^select name, content/.test(text)) return [...files].map(([name, content]) => ({ name, content }));
      if (/^insert into vv_files/.test(text)) { files.set(params[0], params[1]); return []; }
      throw new Error('fake db does not know: ' + text);
    },
  };
}

test('records survive a "restart": put/remove are flushed, hydrate brings them back', async () => {
  const d = fakeDb(); store.setDb(d); await store.hydrate();
  const c = store.col('cases');
  c.put({ id: 'c1', state: 'sent' }); c.put({ id: 2, state: 'open' }); c.putMany([{ id: 'c3' }, { id: 'c4' }]); c.remove('c3');
  await store.flush();
  assert.deepEqual([...d.rows.keys()].sort(), ['cases\x002', 'cases\x00c1', 'cases\x00c4']);
  assert.equal(d.log.filter(l => l.startsWith('with ups')).length, 1, 'all writes of one request go in ONE statement');
  store.setDb(d); await store.hydrate();                                             // new instance
  assert.equal(store.col('cases').get('c1').state, 'sent'); assert.equal(store.col('cases').get(2).state, 'open');
  assert.equal(store.col('cases').count(), 3); assert.equal(store.col('cases').get('c3'), null);
});

test('reading before hydrate() fails loudly instead of showing an empty store', async () => {
  store.setDb(fakeDb());
  assert.throws(() => store.col('cases').all(), /hydrate/);
});

test('a failed write stays queued, survives a hydrate, and is retried', async () => {
  const d = fakeDb(); store.setDb(d); await store.hydrate();
  store.col('keys').put({ id: 'k1', v: 1 }); d.failNext(1);
  await store.flush(); assert.ok(store.lastWriteError()); assert.equal(d.rows.size, 0);
  await store.hydrate({ force: true });
  assert.equal(store.col('keys').get('k1').v, 1, 'unsent write is not wiped by a refresh');
  await store.flush(); assert.equal(store.lastWriteError(), null); assert.equal(d.rows.size, 1);
});

test('config files: edits are mirrored, the repo seed is not, and a new instance gets the stored version back', async () => {
  const d = fakeDb(); store.setDb(d); await store.hydrate(); await store.flush();
  assert.equal(d.files.size, 0, 'unchanged seed files are not uploaded');
  writeFileSync(process.env.SETTINGS_FILE, '{"x":1}'); await store.flush();
  assert.equal(d.files.get('settings'), '{"x":1}');
  writeFileSync(process.env.SETTINGS_FILE, '{"lost":true}');                         // instance recycled: /tmp is empty again
  store.setDb(d); writeFileSync(process.env.SETTINGS_FILE, '');
  await store.hydrate(); assert.equal(readFileSync(process.env.SETTINGS_FILE, 'utf8'), '{"x":1}');
  const { append, read } = await import('../server/services/ingest.js');
  assert.ok(append('outcomes', { tourId: 1, departure: '2026-01-01T09:00:00Z', outcome: 'ran' }).ok); await store.flush();
  assert.ok(d.files.get('ingest/outcomes').includes('"outcome":"ran"'));
  store.setDb(d); await store.hydrate(); assert.equal(read('outcomes', 10).length, 1);
});

test('HTTP: accounts persist across a restart; a failed save returns 503, not a false ok', async () => {
  process.env.SETUP_CODE = 'setup-123';
  const d = fakeDb(); store.setDb(d);
  let srv = createServer(); await new Promise(r => srv.listen(0, r));
  const post = (p, b) => fetch(`http://127.0.0.1:${srv.address().port}${p}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    d.failNext(1);
    assert.equal((await post('/api/signup', { email: 'a@x.is', password: 'longenough1', setupCode: 'setup-123' })).status, 503);
    const ok = await post('/api/signup', { email: 'a@x.is', password: 'longenough1', setupCode: 'setup-123' });
    assert.equal(ok.status, 200); assert.equal((await ok.json()).user.role, 'admin');
    assert.equal(d.rows.size, 1, 'the account is in the database before the response was sent');
    store.setDb(d);                                                                   // restart
    const login = await post('/api/login', { user: 'a@x.is', password: 'longenough1' });
    assert.equal(login.status, 200); assert.equal((await login.json()).role, 'admin');
    assert.equal((await (await fetch(`http://127.0.0.1:${srv.address().port}/api/setup`)).json()).persistent, true);
  } finally { srv.close(); }
});
