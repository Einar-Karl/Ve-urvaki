// `npm run store:push` — copy data that is on this machine's disk into Appwrite, e.g. when moving a Docker
// install to Vercel. Needs APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY and `npm run appwrite:setup`
// done. Uploads every collection under data/store/ (accounts included), the ingest logs under data/ingest/ and
// the config files. Rows with the same id are overwritten; nothing in Appwrite is deleted.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configured, upsert } from '../server/lib/appwrite.js';
import { CONFIG_FILES } from '../server/lib/remote.js';

if (!configured()) { console.error('Set APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID and APPWRITE_API_KEY first (e.g. node --env-file=.env scripts/store-push.js).'); process.exit(2); }
const STORE = process.env.STORE_DIR || fileURLToPath(new URL('../data/store/', import.meta.url));
const INGEST = process.env.INGEST_DIR || fileURLToPath(new URL('../data/ingest/', import.meta.url));
const recs = [];

if (existsSync(STORE)) for (const f of readdirSync(STORE).filter(f => f.endsWith('.json'))) {
  for (const [id, data] of Object.entries(JSON.parse(readFileSync(STORE + f, 'utf8')))) recs.push({ collection: f.slice(0, -5), id, data });
}
if (existsSync(INGEST)) for (const f of readdirSync(INGEST).filter(f => f.endsWith('.jsonl'))) {
  readFileSync(INGEST + f, 'utf8').split('\n').filter(Boolean).forEach((l, i) => {
    const rec = JSON.parse(l), id = `${rec.receivedAt || '0000'}~${String(i).padStart(6, '0')}~import`;
    recs.push({ collection: `ingest_${f.slice(0, -6)}`, id, data: { id, rec } });   // same shape as server/services/ingest.js
  });
}
for (const [name, path] of Object.entries(CONFIG_FILES)) if (existsSync(path())) recs.push({ collection: '_config', id: name, data: { text: readFileSync(path(), 'utf8') } });

await upsert(recs);
const by = recs.reduce((m, r) => ((m[r.collection] = (m[r.collection] || 0) + 1), m), {});
console.log(`uploaded ${recs.length} record(s):`); for (const [c, n] of Object.entries(by)) console.log(`  ${c.padEnd(22)} ${n}`);
