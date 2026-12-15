// Store for mutable records (guests, cases, messages, keys, audit log, vouchers, user accounts) and for the
// small config/ingest files the admin page edits.
//
// Two backends, same synchronous API for the rest of the code:
// - FILES (default): one JSON file per collection under data/store/ (STORE_DIR to relocate), written atomically.
// - DATABASE (DATABASE_URL set, e.g. Neon Postgres): records live in the table vv_store. Reads are served from an
//   in-memory copy that hydrate() refreshes at the start of a request; writes are queued and flush() sends them
//   in ONE statement before the response ends (see the handler in server/index.js). The tables are created
//   automatically. Config/ingest files (tours, settings, policy, cameras, model, ingest log) are mirrored to vv_files.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = () => process.env.STORE_DIR || fileURLToPath(new URL('../../data/store/', import.meta.url));
const cache = new Map();

// ---------- database plumbing ----------
let runner = null;                                   // { query(text, params) -> rows[] }; tests inject a fake with setDb()
const rawDbUrl = () => (process.env.DATABASE_URL || process.env.POSTGRES_URL || '').trim().replace(/^['"]|['"]$/g, '');
// Why the configured value cannot be used (null = fine or not set). A malformed value is a settings mistake, not an
// outage: the app then runs on the file store and shows this message, instead of refusing every request.
export function dbConfigError(v = rawDbUrl()) {
  if (!v) return null;
  let u; try { u = new URL(v); } catch { return 'DATABASE_URL is not a URL. Paste the whole connection string, starting with postgresql://'; }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return `DATABASE_URL must start with postgresql:// (it starts with ${u.protocol}//)`;
  if (!u.username || !u.hostname || u.pathname.length < 2) return 'DATABASE_URL is missing the user, host or database name (postgresql://user:password@host/dbname)';
  return null;
}
let warned = false;
export const dbUrl = () => {
  const v = rawDbUrl(), err = dbConfigError(v);
  if (err && !warned) { warned = true; console.error(`[store] ${err}. Using temporary file storage until it is fixed.`); }
  return err ? '' : v;
};
export const dbEnabled = () => !!(runner || dbUrl());
async function db() {
  if (!runner) {
    const { neon } = await import('@neondatabase/serverless');          // loaded only when a database is configured
    const sql = neon(dbUrl());
    runner = { query: async (text, params) => { const r = await sql.query(text, params); return Array.isArray(r) ? r : r.rows; } };
  }
  return runner;
}
export const dbQuery = async (text, params) => (await db()).query(text, params);

let schemaReady = null;
const ensureSchema = () => schemaReady ||= (async () => {
  await dbQuery('create table if not exists vv_store (col text not null, id text not null, data jsonb not null, updated_at timestamptz not null default now(), primary key (col, id))');
  await dbQuery('create table if not exists vv_files (name text primary key, content text not null, updated_at timestamptz not null default now())');
})().catch(e => { schemaReady = null; throw e; });

let dbCache = new Map();                             // collection -> { id: record }
let loaded = false, hydratedAt = 0, hydrating = null, timer = null, chain = Promise.resolve();
const dirty = new Map();                             // "col\0id" -> { col, id, rec|null }   (writes not yet in the database)
const SYNC_MS = () => +process.env.STORE_SYNC_MS || 1000;

export async function hydrate({ force = false } = {}) {
  if (!dbEnabled()) return false;
  if (!force && loaded && Date.now() - hydratedAt < SYNC_MS()) return true;
  if (hydrating) return hydrating;
  hydrating = (async () => {
    await ensureSchema();
    const fresh = new Map();
    for (const r of await dbQuery('select col, id, data from vv_store')) {
      if (!fresh.has(r.col)) fresh.set(r.col, {});
      fresh.get(r.col)[r.id] = typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    }
    for (const e of dirty.values()) {                // our own unsent writes win over what the database says
      if (!fresh.has(e.col)) fresh.set(e.col, {});
      if (e.rec == null) delete fresh.get(e.col)[e.id]; else fresh.get(e.col)[e.id] = e.rec;
    }
    await pullFiles();
    dbCache = fresh; loaded = true; hydratedAt = Date.now();
    return true;
  })().finally(() => { hydrating = null; });
  return hydrating;
}

const WRITE_SQL = `with ups as (
    insert into vv_store (col, id, data) select x->>'col', x->>'id', x->'data' from jsonb_array_elements($1::jsonb) x
    on conflict (col, id) do update set data = excluded.data, updated_at = now() returning 1),
  dels as (
    delete from vv_store s using jsonb_array_elements($2::jsonb) d where s.col = d->>'col' and s.id = d->>'id' returning 1)
  select (select count(*) from ups) as ups, (select count(*) from dels) as dels`;
let lastError = null;
export const lastWriteError = () => lastError;

async function doFlush() {
  if (!dbEnabled()) return;
  try {
    if (dirty.size) {
      const snap = [...dirty.entries()];
      const ups = snap.filter(([, e]) => e.rec != null).map(([, e]) => ({ col: e.col, id: e.id, data: e.rec }));
      const dels = snap.filter(([, e]) => e.rec == null).map(([, e]) => ({ col: e.col, id: e.id }));
      await ensureSchema();
      await dbQuery(WRITE_SQL, [JSON.stringify(ups), JSON.stringify(dels)]);
      for (const [k, e] of snap) if (dirty.get(k) === e) dirty.delete(k);   // changed again meanwhile → stays queued
    }
    await pushFiles();
    lastError = null;
  } catch (e) { lastError = e; console.error('[store] writing to the database failed:', e.message); }   // stays queued, retried on the next flush
}
// Resolves when everything written so far is in the database. Never rejects; check lastWriteError().
export function flush() { clearTimeout(timer); timer = null; chain = chain.then(doFlush); return chain; }
const touch = () => { if (!timer) { timer = setTimeout(flush, 50); timer.unref?.(); } };   // background jobs: send soon, batched

// ---------- config / ingest files mirrored to the database ----------
// The Vercel runtime keeps these in /tmp (lost on recycle). We copy them to vv_files after a change and back before use.
const sha = s => createHash('sha1').update(s).digest('hex');
const watched = () => {
  const e = process.env, m = { tours: e.TOURS_FILE, settings: e.SETTINGS_FILE, policy: e.POLICY_FILE, cameras: e.CAMERAS_FILE, model: e.MODEL_FILE };
  if (e.INGEST_DIR) for (const k of ['outcomes', 'bookings', 'events', 'guests']) m[`ingest/${k}`] = join(e.INGEST_DIR, `${k}.jsonl`);
  return Object.entries(m).filter(([, p]) => p);
};
const synced = new Map();                            // name -> hash of the content the database has (or the seed we started from)
const localHash = p => existsSync(p) ? sha(readFileSync(p, 'utf8')) : null;

async function pullFiles() {
  const rows = new Map((await dbQuery('select name, content from vv_files')).map(r => [r.name, r.content]));
  for (const [name, path] of watched()) {
    const mine = localHash(path);
    if (synced.has(name) && mine !== synced.get(name)) continue;       // changed here, not sent yet: keep ours
    if (rows.has(name)) {
      const content = rows.get(name), h = sha(content);
      if (h !== mine) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path + '.tmp', content); renameSync(path + '.tmp', path); }
      synced.set(name, h);
    } else if (!synced.has(name)) synced.set(name, mine);              // nothing stored yet: the repo's seed counts as "in sync"
  }
}
async function pushFiles() {
  for (const [name, path] of watched()) {
    const h = localHash(path);
    if (h == null || h === synced.get(name)) continue;
    await dbQuery('insert into vv_files (name, content) values ($1, $2) on conflict (name) do update set content = excluded.content, updated_at = now()', [name, readFileSync(path, 'utf8')]);
    synced.set(name, h);
  }
}

// After a failed save: forget what could not be written and reload what the database really holds,
// so a request that was answered with an error leaves nothing half-done behind.
export async function discardPending() { dirty.clear(); synced.clear(); lastError = null; loaded = false; await hydrate({ force: true }); }

// Tests: swap the database for a fake ({ query }) or remove it (null).
export function setDb(r) { runner = r; schemaReady = null; loaded = false; hydratedAt = 0; dbCache = new Map(); dirty.clear(); synced.clear(); lastError = null; }

// ---------- collections ----------
export function col(name) {
  const file = () => `${dir().replace(/\/?$/, '/')}${name}.json`;
  const load = () => {
    if (dbEnabled()) {
      if (!loaded) throw new Error('the database store is not loaded yet: await hydrate() first');
      if (!dbCache.has(name)) dbCache.set(name, {});
      return dbCache.get(name);
    }
    const key = file();
    if (!cache.has(key)) {
      let obj = {};
      if (existsSync(key)) { try { obj = JSON.parse(readFileSync(key, 'utf8')); } catch { obj = {}; } }
      cache.set(key, obj);
    }
    return cache.get(key);
  };
  const mark = (id, rec) => { dirty.set(`${name}\0${id}`, { col: name, id: String(id), rec }); touch(); };
  const save = () => {
    const f = file(), d = f.slice(0, f.lastIndexOf('/'));
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
    writeFileSync(f + '.tmp', JSON.stringify(load()));
    renameSync(f + '.tmp', f);
  };
  return {
    all: () => Object.values(load()),
    get: id => load()[id] ?? null,
    put(rec) { if (rec.id == null) throw new Error('record needs an id'); load()[rec.id] = rec; if (dbEnabled()) mark(rec.id, rec); else save(); return rec; },
    putMany(recs) { for (const r of recs) load()[r.id] = r; if (dbEnabled()) recs.forEach(r => mark(r.id, r)); else save(); return recs.length; },
    remove(id) { const had = id in load(); delete load()[id]; if (had) { if (dbEnabled()) mark(id, null); else save(); } return had; },
    find: fn => Object.values(load()).filter(fn),
    count: () => Object.keys(load()).length,
    clearCache: () => cache.delete(file()),
  };
}
export const resetStoreCache = () => cache.clear();
