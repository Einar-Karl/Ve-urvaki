// User accounts: first admin needs the setup code, later sign-ups wait for approval, sessions follow the account.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'vvu-'));
Object.assign(process.env, { STORE_DIR: `${tmp}/store/`, INGEST_DIR: `${tmp}/ingest/`, SETTINGS_FILE: `${tmp}/settings.json`, POLICY_FILE: `${tmp}/policy.json`, TOURS_FILE: `${tmp}/tours.json`, MODEL_FILE: `${tmp}/model.json`, DATA_MODE: 'demo' });
for (const k of ['DASHBOARD_PASSWORD', 'ADMIN_PASSWORD', 'SETUP_CODE', 'DATABASE_URL', 'POSTGRES_URL', 'VERCEL']) delete process.env[k];
copyFileSync(new URL('../config/tours.json', import.meta.url), process.env.TOURS_FILE);
const { setFetch } = await import('../server/lib/http.js');
setFetch(async () => { throw new Error('blocked'); });
const users = await import('../server/services/users.js');
const { createServer } = await import('../server/index.js');

test('passwords are hashed with scrypt and verified', async () => {
  const h = await users.hashPassword('correct horse battery');
  assert.match(h, /^scrypt\$/); assert.ok(!h.includes('correct'));
  assert.equal(await users.verifyPassword('correct horse battery', h), true);
  assert.equal(await users.verifyPassword('wrong', h), false);
});

test('HTTP: setup code → first admin; next sign-up pending until approved; disable ends the session; last admin protected', async () => {
  process.env.SETUP_CODE = 'setup-123';
  const srv = createServer(); await new Promise(r => srv.listen(0, r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, b, h = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) });
  const jar = r => ({ cookie: r.headers.get('set-cookie').split(';')[0] });
  try {
    assert.equal((await (await fetch(`${base}/api/setup`)).json()).needsSetup, true);
    assert.equal((await fetch(`${base}/api/tours`)).status, 200);                          // nothing configured locally: open (development)
    assert.equal((await post('/api/signup', { email: 'me@x.is', password: 'longenough1', setupCode: 'nope' })).status, 403);
    assert.equal((await post('/api/signup', { email: 'me@x.is', password: 'short', setupCode: 'setup-123' })).status, 400);
    const first = await post('/api/signup', { email: 'Me@X.is', name: 'Einar', password: 'longenough1', setupCode: 'setup-123' });
    assert.equal(first.status, 200); const me = (await first.json()).user; assert.equal(me.role, 'admin'); assert.equal(me.status, 'active');
    const adm = jar(first);
    assert.equal((await fetch(`${base}/api/tours`)).status, 401);                          // an account exists: login required now
    assert.equal((await fetch(`${base}/api/admin/overview`, { headers: adm })).status, 200);
    // second person: pending
    const s2 = await post('/api/signup', { email: 'guide@x.is', password: 'anotherpass1' }); assert.equal((await s2.json()).user.status, 'pending');
    assert.equal((await post('/api/signup', { email: 'guide@x.is', password: 'anotherpass1' })).status, 409);
    assert.equal((await post('/api/login', { user: 'guide@x.is', password: 'anotherpass1' })).status, 403);
    const list = await (await fetch(`${base}/api/admin/users`, { headers: adm })).json(); assert.equal(list.users.length, 2);
    const guide = list.users.find(u => u.email === 'guide@x.is');
    const ap = await fetch(`${base}/api/admin/users/${guide.id}`, { method: 'PUT', headers: { ...adm, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'active' }) });
    assert.equal(ap.status, 200);
    const lg = await post('/api/login', { user: 'guide@x.is', password: 'anotherpass1' }); assert.equal(lg.status, 200);
    const g = jar(lg);
    assert.equal((await fetch(`${base}/api/tours`, { headers: g })).status, 200);
    assert.equal((await fetch(`${base}/api/admin/overview`, { headers: g })).status, 403);   // dashboard role: no admin
    assert.equal((await post('/api/login', { user: 'guide@x.is', password: 'wrongpass99' })).status, 401);
    await fetch(`${base}/api/admin/users/${guide.id}`, { method: 'PUT', headers: { ...adm, 'content-type': 'application/json' }, body: JSON.stringify({ status: 'disabled' }) });
    assert.equal((await fetch(`${base}/api/tours`, { headers: g })).status, 401);          // disabled: session ends
    const self = await fetch(`${base}/api/admin/users/${me.id}`, { method: 'PUT', headers: { ...adm, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'dashboard' }) });
    assert.equal(self.status, 409);                                                       // the last admin cannot be demoted
    // password change ends old sessions
    await fetch(`${base}/api/admin/users/${me.id}`, { method: 'PUT', headers: { ...adm, 'content-type': 'application/json' }, body: JSON.stringify({ password: 'brandnewpass1' }) });
    assert.equal((await fetch(`${base}/api/tours`, { headers: adm })).status, 401);
    assert.equal((await post('/api/login', { user: 'me@x.is', password: 'brandnewpass1' })).status, 200);
  } finally { srv.close(); delete process.env.SETUP_CODE; }
});

test('env admin login: ADMIN_USERNAME alias, email usernames ignore case', async () => {
  const { login } = await import('../server/lib/auth.js');
  Object.assign(process.env, { ADMIN_USERNAME: 'Boss@Example.is', ADMIN_PASSWORD: 'pw-123456' });
  try {
    assert.equal(login(' boss@example.IS ', 'pw-123456'), 'admin');
    assert.equal(login('admin', 'pw-123456'), null);
    assert.equal(login('boss@example.is', 'wrong'), null);
    process.env.ADMIN_USER = 'einkjon@example.com';   // ADMIN_USER wins over the alias
    assert.equal(login('einkjon@example.com', 'pw-123456'), 'admin');
  } finally { for (const k of ['ADMIN_USERNAME', 'ADMIN_USER', 'ADMIN_PASSWORD']) delete process.env[k]; }
});

test('a malformed DATABASE_URL is reported and ignored instead of locking the app', async () => {
  const { dbConfigError, dbUrl } = await import('../server/lib/store.js');
  assert.match(dbConfigError('psql neondb'), /not a URL/);
  assert.match(dbConfigError('https://x.neon.tech/db'), /postgresql/);
  assert.match(dbConfigError('postgresql://ep-x.neon.tech'), /missing/);
  assert.equal(dbConfigError('postgresql://u:p@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require'), null);
  process.env.DATABASE_URL = 'not a url';
  try { assert.equal(dbUrl(), ''); } finally { delete process.env.DATABASE_URL; }
});
