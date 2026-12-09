// Minimal Supabase (PostgREST) client shared by user accounts and the data store.
// Uses the SERVICE-ROLE key, so it must only ever run on the server. Tables have Row Level Security on
// with no policies: the public "anon" key cannot read or change them.
import { fetchRaw } from './http.js';

const env = k => process.env[k];
export const configured = () => !!(env('SUPABASE_URL') && env('SUPABASE_SERVICE_ROLE_KEY'));

// sb('GET', 'vv_users?select=*') → parsed JSON (or null for an empty body). Throws on HTTP errors.
export async function sb(method, path, body, { prefer = 'return=representation', hint = '', timeout = 10000 } = {}) {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetchRaw(`${env('SUPABASE_URL').replace(/\/$/, '')}/rest/v1/${path}`, {
      method, signal: ctl.signal,
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: prefer },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`Supabase ${r.status}: ${text.slice(0, 200)}${r.status === 404 && hint ? ` (${hint})` : ''}`);
    return text ? JSON.parse(text) : null;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Supabase: timeout');
    throw e;
  } finally { clearTimeout(timer); }
}
