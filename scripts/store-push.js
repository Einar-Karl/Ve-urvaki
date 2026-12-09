// `npm run store:push` — copy data that is on this machine's disk into Supabase, e.g. when moving a Docker
// install to Vercel. Needs SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY. Uploads every collection under
// data/store/, the ingest logs under data/ingest/ and the config files. Existing rows with the same id are
// overwritten; nothing in Supabase is deleted. Run docs/sql/storage.sql in Supabase first.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sb, configured } from '../server/lib/supabase.js';
import { CONFIG_FILES } from '../server/lib/remote.js';

if (!configured()) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first (e.g. node --env-file=.env scripts/store-push.js).'); process.exit(2); }
const STORE = process.env.STORE_DIR || fileURLToPath(new URL('../data/store/', import.meta.url));
const INGEST = process.env.INGEST_DIR || fileURLToPath(new URL('../data/ingest/', import.meta.url));
const rows = [];

if (existsSync(STORE)) for (const f of readdirSync(STORE).filter(f => f.endsWith('.json'))) {
  const name = f.slice(0, -5);
  if (name === 'users') continue;                         // accounts live in vv_users (docs/sql/users.sql)
  for (const [id, data] of Object.entries(JSON.parse(readFileSync(STORE + f, 'utf8')))) rows.push({ collection: name, id, data, deleted: false });
}
if (existsSync(INGEST)) for (const f of readdirSync(INGEST).filter(f => f.endsWith('.jsonl'))) {
  const kind = f.slice(0, -6);
  readFileSync(INGEST + f, 'utf8').split('\n').filter(Boolean).forEach((l, i) => {
    const rec = JSON.parse(l);
    const id = `${rec.receivedAt || '0000'}~${String(i).padStart(6, '0')}~import`;
    rows.push({ collection: `ingest_${kind}`, id, data: { id, rec }, deleted: false });   // same shape as server/services/ingest.js
  });
}
for (const [name, path] of Object.entries(CONFIG_FILES)) if (existsSync(path())) rows.push({ collection: '_config', id: name, data: { text: readFileSync(path(), 'utf8') }, deleted: false });

for (let i = 0; i < rows.length; i += 500)
  await sb('POST', 'vv_records?on_conflict=collection,id', rows.slice(i, i + 500), { prefer: 'resolution=merge-duplicates,return=minimal', hint: 'run docs/sql/storage.sql first' });
const by = rows.reduce((m, r) => ((m[r.collection] = (m[r.collection] || 0) + 1), m), {});
console.log(`uploaded ${rows.length} row(s):`); for (const [c, n] of Object.entries(by)) console.log(`  ${c.padEnd(22)} ${n}`);
