// `npm run appwrite:setup` — create Veðurvaki's database and table in Appwrite. Safe to run again: anything that
// already exists is left as it is. Needs APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID and APPWRITE_API_KEY, e.g.
//   node --env-file=.env scripts/appwrite-setup.js
// The table gets NO permissions: only the server's API key can read or write it, never a browser.
//
// Moving accounts from the earlier Supabase setup: also set SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY when you run
// this, and the rows of vv_users are copied into Appwrite (existing Appwrite accounts with the same id win).
import { aw, configured, databaseId, RECORDS, upsert, changedSince } from '../server/lib/appwrite.js';

if (!configured()) { console.error('Set APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID and APPWRITE_API_KEY first (e.g. node --env-file=.env scripts/appwrite-setup.js).'); process.exit(2); }
const db = encodeURIComponent(databaseId());
const exists = e => e.status === 409;
async function step(label, fn) {
  try { await fn(); console.log(`✔ ${label}`); }
  catch (e) { if (exists(e)) console.log(`· ${label} (already there)`); else { console.error(`✘ ${label}: ${e.message}`); process.exit(1); } }
}

await step(`database "${databaseId()}"`, () => aw('POST', '/tablesdb', { databaseId: databaseId(), name: 'Veðurvaki' }));
await step(`table "${RECORDS}"`, () => aw('POST', `/tablesdb/${db}/tables`, { tableId: RECORDS, name: 'Records', permissions: [], rowSecurity: false }));
const T = `/tablesdb/${db}/tables/${RECORDS}`;
await step('column collection', () => aw('POST', `${T}/columns/string`, { key: 'collection', size: 128, required: true }));
await step('column key', () => aw('POST', `${T}/columns/string`, { key: 'key', size: 512, required: true }));
await step('column data', () => aw('POST', `${T}/columns/longtext`, { key: 'data', required: false }));
await step('column deleted', () => aw('POST', `${T}/columns/boolean`, { key: 'deleted', required: false, default: false }));

// Columns are created in the background: wait until Appwrite says they are ready.
for (let i = 0; i < 60; i++) {
  const cols = (await aw('GET', `${T}/columns`)).columns || [];
  const waiting = cols.filter(c => c.status !== 'available');
  const failed = cols.filter(c => c.status === 'failed');
  if (failed.length) { console.error(`✘ column(s) failed: ${failed.map(c => `${c.key} (${c.error || 'no reason given'})`).join(', ')}`); process.exit(1); }
  if (!waiting.length) break;
  if (i === 59) { console.error(`✘ still waiting for: ${waiting.map(c => c.key).join(', ')}. Run this again in a minute.`); process.exit(1); }
  await new Promise(r => setTimeout(r, 1000));
}
console.log('✔ columns ready');

// Check that reading and writing works with this key.
await changedSince(new Date().toISOString());
console.log('✔ API key can read the table');

if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const r = await fetch(`${process.env.SUPABASE_URL.replace(/\/$/, '')}/rest/v1/vv_users?select=*`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) { console.error(`✘ could not read accounts from Supabase: HTTP ${r.status}`); process.exit(1); }
  const have = new Set((await changedSince(null)).filter(x => x.collection === 'users' && !x.deleted).map(x => x.id));
  const rows = (await r.json()).filter(u => !have.has(u.id));
  await upsert(rows.map(u => ({ collection: 'users', id: u.id, data: { id: u.id, email: u.email, name: u.name || '', role: u.role, status: u.status, passwordHash: u.password_hash,
    createdAt: new Date(u.created_at).toISOString(), approvedBy: u.approved_by || null, lastLoginAt: u.last_login_at ? new Date(u.last_login_at).toISOString() : null } })));
  console.log(`✔ copied ${rows.length} account(s) from Supabase (passwords keep working)`);
}
console.log('\nDone. Set the same three APPWRITE_* variables in Vercel and redeploy.');
