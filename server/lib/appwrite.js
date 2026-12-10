// Minimal Appwrite client (TablesDB REST API) for the data store. Uses a server API key, so it must only
// ever run on the server. Tables are created by `npm run appwrite:setup` with no permissions, so nothing
// but this key can read or change them.
//   APPWRITE_ENDPOINT     e.g. https://fra.cloud.appwrite.io/v1 (the region your project is in; Frankfurt = fra)
//   APPWRITE_PROJECT_ID   Project ID (Appwrite console → project → Settings)
//   APPWRITE_API_KEY      API key with the databases/tables/columns/indexes/rows scopes (Overview → API keys)
//   APPWRITE_DATABASE_ID  optional, default "vedurvaki"
import { createHash } from 'node:crypto';
import { fetchRaw } from './http.js';

const env = k => process.env[k];
export const configured = (e = process.env) => !!(e.APPWRITE_ENDPOINT && e.APPWRITE_PROJECT_ID && e.APPWRITE_API_KEY);
export const databaseId = () => env('APPWRITE_DATABASE_ID') || 'vedurvaki';
export const RECORDS = 'records';

// Appwrite row ids: max 36 chars of [a-zA-Z0-9._-]. Our ids are "collection + record id" of any length, so
// the row id is a hash and the real values are kept in the collection/key columns.
export const rowId = (collection, id) => createHash('sha256').update(`${collection}\u0000${id}`).digest('hex').slice(0, 32);

// Query strings in Appwrite's JSON form, sent as queries[0], queries[1], …
export const Q = {
  greaterThan: (attribute, value) => JSON.stringify({ method: 'greaterThan', attribute, values: [value] }),
  orderAsc: attribute => JSON.stringify({ method: 'orderAsc', attribute }),
  cursorAfter: id => JSON.stringify({ method: 'cursorAfter', values: [id] }),
  limit: n => JSON.stringify({ method: 'limit', values: [n] }),
};

// aw('GET', '/tablesdb/…', { queries: [...] }) or aw('PUT', '/tablesdb/…', body). Throws on HTTP errors.
export async function aw(method, path, body, { timeout = 10000 } = {}) {
  const url = new URL(env('APPWRITE_ENDPOINT').replace(/\/$/, '') + path);
  if (method === 'GET' && body) {
    for (const [k, v] of Object.entries(body)) {
      if (Array.isArray(v)) v.forEach((x, i) => url.searchParams.append(`${k}[${i}]`, x));
      else if (v !== undefined) url.searchParams.append(k, String(v));
    }
  }
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetchRaw(url, {
      method, signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'X-Appwrite-Project': env('APPWRITE_PROJECT_ID'), 'X-Appwrite-Key': env('APPWRITE_API_KEY') },
      body: method !== 'GET' && body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    if (!r.ok) {
      let msg = text.slice(0, 200);
      try { const j = JSON.parse(text); msg = `${j.type || ''} ${j.message || ''}`.trim(); } catch { /* not JSON */ }
      const hint = r.status === 404 ? ' (has `npm run appwrite:setup` been run?)' : r.status === 401 ? ' (check APPWRITE_API_KEY and its scopes)' : '';
      throw Object.assign(new Error(`Appwrite ${r.status}: ${msg}${hint}`), { status: r.status });
    }
    return text ? JSON.parse(text) : null;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Appwrite: timeout');
    throw e;
  } finally { clearTimeout(timer); }
}

const rowsPath = () => `/tablesdb/${encodeURIComponent(databaseId())}/tables/${RECORDS}/rows`;
const toRow = r => ({ $id: rowId(r.collection, r.id), collection: r.collection, key: String(r.id), data: r.data == null ? null : JSON.stringify(r.data), deleted: r.data == null });
const fromRow = r => ({ collection: r.collection, id: r.key, data: r.deleted || r.data == null ? null : JSON.parse(r.data), deleted: !!r.deleted, updated_at: r.$updatedAt });

// Rows changed after `since` (ISO string, or null for all), oldest first. → [{ collection, id, data, deleted, updated_at }]
export async function changedSince(since, page = 500) {
  const out = [];
  let after = null;
  for (;;) {
    const queries = [Q.orderAsc('$updatedAt'), Q.orderAsc('$id'), Q.limit(page)];
    if (since) queries.unshift(Q.greaterThan('$updatedAt', since));
    if (after) queries.push(Q.cursorAfter(after));
    const res = await aw('GET', rowsPath(), { queries, total: false });
    const rows = res.rows || [];
    out.push(...rows.map(fromRow));
    if (rows.length < page) break;
    after = rows[rows.length - 1].$id;
  }
  return out;
}

// Upsert records [{ collection, id, data | null }] in batches (100 rows: the Free plan's bulk limit).
// → [{ collection, id, updated_at }] as stored.
export async function upsert(records, batch = 100) {
  const out = [];
  for (let i = 0; i < records.length; i += batch) {
    const res = await aw('PUT', rowsPath(), { rows: records.slice(i, i + batch).map(toRow) });
    out.push(...(res.rows || []).map(fromRow));
  }
  return out;
}
