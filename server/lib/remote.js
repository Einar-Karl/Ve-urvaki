// Supabase storage for everything Veðurvaki writes, so data survives Vercel restarts and is shared by
// every server instance. Create the table once with docs/sql/storage.sql.
//
// When it is on
//   SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set, and either running on Vercel or STORE_BACKEND=supabase.
//   STORE_BACKEND=local turns it off. Without it, data stays in files under data/ and config/ as before.
//
// How it works
//   One table, public.vv_records (collection, id, data jsonb, deleted, updated_at).
//   * Records (guests, cases, vouchers, outbox, audit, keys, webhooks, recorded decisions, …): every
//     put/remove in server/lib/store.js is queued and upserted at the end of the request (flush), one row
//     per record. A removal becomes a tombstone (deleted = true, data = null): no personal data is kept.
//   * Admin-edited config files (tours, settings, policy, cameras, learned thresholds): stored whole as
//     collection "_config", one row per file. Edits are detected by comparing the file after each request.
//   * Before each request (sync) the server pulls rows changed since its last pull, so a change made on one
//     instance is seen by the others within about a second. Reads stay in memory and synchronous.
//   * If Supabase cannot be reached, requests still work from the instance's copy; unsaved changes stay
//     queued and are retried on the next request. status() reports the last error to the admin page.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { applyRemote, setWriteHook } from './store.js';
import * as supabase from './supabase.js';

const TABLE = 'vv_records';
const HINT = 'has docs/sql/storage.sql been run in Supabase?';
const PAGE = 1000, OVERLAP_MS = 10e3, MIN_PULL_GAP_MS = 1000;
const conf = name => fileURLToPath(new URL(`../../config/${name}`, import.meta.url));
// Config files kept in the database, with the same paths the services use.
export const CONFIG_FILES = {
  tours: () => process.env.TOURS_FILE || conf('tours.json'),
  settings: () => process.env.SETTINGS_FILE || conf('settings.json'),
  policy: () => process.env.POLICY_FILE || conf('policy.json'),
  cameras: () => process.env.CAMERAS_FILE || conf('cameras.json'),
  thresholds: () => process.env.MODEL_FILE || conf('thresholds.json'),
};
const CONFIG = '_config';

export function enabled(env = process.env) {
  if (!(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY)) return false;
  if (env.STORE_BACKEND === 'local') return false;
  return env.STORE_BACKEND === 'supabase' || !!env.VERCEL;
}
export const backend = () => (enabled() ? 'supabase' : 'local');
// Survives a restart of this server: true on a normal disk, or with Supabase storage on.
export const persistent = () => enabled() || !process.env.VERCEL;

const key = (c, id) => `${c}\u0000${id}`;
let state;
export function reset() {
  state = { ready: false, cursor: null, lastPullAt: 0, pulling: null, flushing: null, pending: new Map(), seen: new Map(), files: new Map(),
    lastError: null, lastErrorAt: null, lastOkAt: null, pulled: 0, pushed: 0 };
  setWriteHook(enabled() ? (collection, id, data) => state.pending.set(key(collection, id), { collection, id, data }) : null);
}
reset();

const readFile = p => { try { return existsSync(p) ? readFileSync(p, 'utf8') : null; } catch { return null; } };
function writeFile(p, text) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p + '.tmp', text); renameSync(p + '.tmp', p);
}
const fail = e => { state.lastError = e.message; state.lastErrorAt = new Date().toISOString(); };
const ok = () => { state.lastOkAt = new Date().toISOString(); state.lastError = null; };

// A row from the database is newer than what this instance has unless we have a queued local change for it,
// or we already saw that version (or a later one).
const fresh = r => !state.pending.has(key(r.collection, r.id)) && !(state.seen.get(key(r.collection, r.id)) >= r.updated_at);

async function pull() {
  const since = state.cursor ? new Date(Date.parse(state.cursor) - OVERLAP_MS).toISOString() : null;
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const q = `${TABLE}?select=collection,id,data,deleted,updated_at${since ? `&updated_at=gt.${encodeURIComponent(since)}` : ''}&order=updated_at.asc,collection.asc,id.asc&limit=${PAGE}&offset=${offset}`;
    const page = await supabase.sb('GET', q, null, { hint: HINT });
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  const records = [];
  for (const r of rows) {
    if (!state.cursor || r.updated_at > state.cursor) state.cursor = r.updated_at;
    if (!fresh(r)) continue;
    state.seen.set(key(r.collection, r.id), r.updated_at);
    if (r.collection === CONFIG) {
      const path = CONFIG_FILES[r.id]?.();
      if (!path) continue;
      const text = r.deleted || r.data == null ? null : r.data.text;
      if (text != null && readFile(path) !== text) writeFile(path, text);
      state.files.set(r.id, text ?? readFile(path));
    } else records.push({ collection: r.collection, id: r.id, data: r.deleted ? null : r.data });
  }
  if (records.length) applyRemote(records);
  state.pulled += rows.length;
  return rows.length;
}

// Pull changes from the database. Throttled, and concurrent callers share one pull. Never throws.
export async function sync({ force = false } = {}) {
  if (!enabled()) return { backend: 'local' };
  if (state.pulling) return state.pulling;
  if (!force && state.ready && Date.now() - state.lastPullAt < MIN_PULL_GAP_MS) return { skipped: true };
  state.pulling = (async () => {
    try {
      const n = await pull();
      if (!state.ready) {   // first pull: remember the config files as they are now, so only real edits are pushed
        for (const [name, path] of Object.entries(CONFIG_FILES)) if (!state.files.has(name)) state.files.set(name, readFile(path()));
        state.ready = true;
      }
      state.lastPullAt = Date.now(); ok();
      return { pulled: n };
    } catch (e) { fail(e); return { error: e.message }; }
    finally { state.pulling = null; }
  })();
  return state.pulling;
}

// Push queued record changes and edited config files. Never throws; failures stay queued for next time.
export async function flush() {
  if (!enabled()) return { backend: 'local' };
  if (state.flushing) await state.flushing.catch(() => {});
  if (state.ready) for (const [name, path] of Object.entries(CONFIG_FILES)) {
    const text = readFile(path()), was = state.files.get(name);
    if (text != null && text !== was) state.pending.set(key(CONFIG, name), { collection: CONFIG, id: name, data: { text }, file: true });
  }
  if (!state.pending.size) return { pushed: 0 };
  const batch = [...state.pending.values()];
  state.flushing = (async () => {
    let pushed = 0;
    try {
      for (let i = 0; i < batch.length; i += 500) {
        const part = batch.slice(i, i + 500);
        const rows = await supabase.sb('POST', `${TABLE}?on_conflict=collection,id`,
          part.map(b => ({ collection: b.collection, id: b.id, data: b.data, deleted: b.data == null })),
          { prefer: 'resolution=merge-duplicates,return=representation', hint: HINT });
        for (const r of rows || []) state.seen.set(key(r.collection, r.id), r.updated_at);
        for (const b of part) {
          const k = key(b.collection, b.id);
          if (state.pending.get(k) === b) state.pending.delete(k);    // unless it changed again meanwhile
          if (b.file) state.files.set(b.id, b.data.text);
        }
        pushed += part.length;
      }
      state.pushed += pushed; ok();
      return { pushed };
    } catch (e) { fail(e); return { pushed, error: e.message }; }
    finally { state.flushing = null; }
  })();
  return state.flushing;
}

export const status = () => ({ backend: backend(), persistent: persistent(), ready: state.ready, pending: state.pending.size,
  lastError: state.lastError, lastErrorAt: state.lastErrorAt, lastOkAt: state.lastOkAt, pulled: state.pulled, pushed: state.pushed });

// Wrap a Node request handler: pull before it runs, and push before the response is finished, so nothing
// is lost when Vercel freezes the function after replying.
export function withSync(handler, { skip = () => false } = {}) {
  return async (req, res) => {
    if (!enabled() || skip(req)) return handler(req, res);
    await sync();
    const end = res.end.bind(res);
    let ended = false;
    res.end = (...args) => {
      if (ended) return res;
      ended = true;
      flush().finally(() => end(...args));
      return res;
    };
    return handler(req, res);
  };
}

// For long-running servers (Docker with STORE_BACKEND=supabase): push changes made by background jobs.
export function scheduleFlush(ms = 5000) {
  if (!enabled()) return;
  setInterval(() => { flush(); }, ms).unref();
}
