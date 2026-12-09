// Tiny JSON-file store for mutable records (guests, cases, messages, keys, audit log, vouchers).
// One file per collection under data/store/ (STORE_DIR to relocate), written atomically
// (temp file + rename) and cached in memory. Fine for one operator's volume.
//
// With Supabase storage on (server/lib/remote.js), every put/remove is also reported to a write hook that
// queues it for the database, and changes made by other server instances are applied with applyRemote().
// Reads stay synchronous and in memory, so the services above do not need to know where data lives.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = () => process.env.STORE_DIR || fileURLToPath(new URL('../../data/store/', import.meta.url));
const cache = new Map();
let onWrite = null;
// fn(collection, id, record | null) is called after every local change. null = removed.
export const setWriteHook = fn => { onWrite = fn; };

function open(name) {
  const file = () => `${dir().replace(/\/?$/, '/')}${name}.json`;
  const load = () => {
    const key = file();
    if (!cache.has(key)) {
      let obj = {};
      if (existsSync(key)) { try { obj = JSON.parse(readFileSync(key, 'utf8')); } catch { obj = {}; } }
      cache.set(key, obj);
    }
    return cache.get(key);
  };
  const save = () => {
    const f = file(), d = f.slice(0, f.lastIndexOf('/'));
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
    writeFileSync(f + '.tmp', JSON.stringify(load()));
    renameSync(f + '.tmp', f);
  };
  return { file, load, save };
}

export function col(name) {
  const { file, load, save } = open(name);
  const told = (id, rec) => { if (onWrite) onWrite(name, String(id), rec); };
  return {
    all: () => Object.values(load()),
    get: id => load()[id] ?? null,
    put(rec) { if (rec.id == null) throw new Error('record needs an id'); load()[rec.id] = rec; save(); told(rec.id, rec); return rec; },
    putMany(recs) { for (const r of recs) load()[r.id] = r; save(); for (const r of recs) told(r.id, r); return recs.length; },
    remove(id) { const had = id in load(); delete load()[id]; if (had) { save(); told(id, null); } return had; },
    find: fn => Object.values(load()).filter(fn),
    count: () => Object.keys(load()).length,
    clearCache: () => cache.delete(file()),
  };
}

// Apply changes that came from the database (another instance wrote them). Does NOT call the write hook.
// changes: [{ collection, id, data | null }]
export function applyRemote(changes) {
  const touched = new Map();
  for (const { collection, id, data } of changes) {
    const c = touched.get(collection) || open(collection);
    touched.set(collection, c);
    const obj = c.load();
    if (data == null) delete obj[id]; else obj[id] = data;
  }
  for (const c of touched.values()) c.save();
  return touched.size;
}

// Every collection that has a file on disk (used by `npm run store:push`).
export { dir as storeDir };
export const resetStoreCache = () => cache.clear();
