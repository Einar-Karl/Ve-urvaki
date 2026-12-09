// User accounts: sign-up, login and roles (admin / dashboard).
//
// Storage
// - SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY set → table public.vv_users in Supabase (survives Vercel
//   restarts; create it with docs/sql/users.sql). The service key stays on the server, never in the browser.
// - otherwise → the local JSON store (data/store/users.json). On Vercel that is TEMPORARY: accounts vanish.
//
// Rules
// - The FIRST account becomes admin, but only with the setup code (SETUP_CODE, or DASHBOARD_PASSWORD /
//   ADMIN_PASSWORD if set). Without it, a stranger could claim the first admin of a fresh deployment.
// - Later sign-ups are "pending" until an admin approves them in admin → Users.
// - Passwords: scrypt with a random salt. Never stored or logged in plain text.
import crypto from 'node:crypto';
import { col } from '../lib/store.js';
import { fetchRaw } from '../lib/http.js';
import { newId, safeEq } from '../lib/tokens.js';

const env = k => process.env[k];
export const backend = () => (env('SUPABASE_URL') && env('SUPABASE_SERVICE_ROLE_KEY') ? 'supabase' : 'local');
export const ROLES = ['admin', 'dashboard'];
export const STATUSES = ['active', 'pending', 'disabled'];

// ---------- password hashing ----------
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 32, { N: 16384, r: 8, p: 1 }, (e, k) => (e ? rej(e) : res(k))));
export async function hashPassword(pw) { const salt = crypto.randomBytes(16); return `scrypt$${salt.toString('base64')}$${(await scrypt(pw, salt)).toString('base64')}`; }
export async function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  return safeEq((await scrypt(String(pw), Buffer.from(salt, 'base64'))).toString('base64'), hash);
}

// ---------- storage backends ----------
const local = () => col('users');
async function sb(method, path, body) {
  const r = await fetchRaw(`${env('SUPABASE_URL').replace(/\/$/, '')}/rest/v1/${path}`, {
    method, headers: { apikey: env('SUPABASE_SERVICE_ROLE_KEY'), Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${text.slice(0, 200)}${r.status === 404 ? ' (has docs/sql/users.sql been run?)' : ''}`);
  return text ? JSON.parse(text) : null;
}
const fromRow = r => r && ({ id: r.id, email: r.email, name: r.name || '', role: r.role, status: r.status, passwordHash: r.password_hash, createdAt: r.created_at, approvedBy: r.approved_by || null, lastLoginAt: r.last_login_at || null });
const toRow = u => ({ id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, password_hash: u.passwordHash, created_at: u.createdAt, approved_by: u.approvedBy, last_login_at: u.lastLoginAt });

export async function allUsers() {
  if (backend() === 'supabase') return (await sb('GET', 'vv_users?select=*&order=created_at.asc')).map(fromRow);
  return local().all().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export async function getUser(id) {
  if (backend() === 'supabase') return fromRow((await sb('GET', `vv_users?id=eq.${encodeURIComponent(id)}&select=*`))[0]);
  return local().get(id);
}
async function byEmail(email) {
  if (backend() === 'supabase') return fromRow((await sb('GET', `vv_users?email=eq.${encodeURIComponent(email)}&select=*`))[0]);
  return local().find(u => u.email === email)[0] || null;
}
async function save(u, isNew) {
  if (backend() === 'supabase') { await (isNew ? sb('POST', 'vv_users', toRow(u)) : sb('PATCH', `vv_users?id=eq.${encodeURIComponent(u.id)}`, toRow(u))); return u; }
  return local().put(u);
}
async function drop(id) {
  if (backend() === 'supabase') { await sb('DELETE', `vv_users?id=eq.${encodeURIComponent(id)}`); return true; }
  return local().remove(id);
}

// ---------- public operations ----------
export const publicUser = u => u && { id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, createdAt: u.createdAt, approvedBy: u.approvedBy, lastLoginAt: u.lastLoginAt };
const normEmail = e => String(e || '').trim().toLowerCase();
const setupCodes = () => [env('SETUP_CODE'), env('ADMIN_PASSWORD'), env('DASHBOARD_PASSWORD')].filter(Boolean);
export const needsSetup = async () => (await allUsers()).length === 0;

export async function signup({ email, name, password, setupCode } = {}) {
  email = normEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw Object.assign(new Error('Netfangið lítur ekki rétt út.'), { status: 400 });
  if (String(password || '').length < 10) throw Object.assign(new Error('Lykilorð þarf að vera minnst 10 stafir.'), { status: 400 });
  const first = await needsSetup();
  if (first) {
    const codes = setupCodes();
    if (!codes.length) throw Object.assign(new Error('Settu SETUP_CODE á þjóninum (Vercel → Environment Variables) til að búa til fyrsta admin-aðganginn.'), { status: 403 });
    if (!codes.some(c => safeEq(String(setupCode || ''), c))) throw Object.assign(new Error('Rangur uppsetningarkóði.'), { status: 403 });
  }
  if (await byEmail(email)) throw Object.assign(new Error('Aðgangur með þessu netfangi er þegar til.'), { status: 409 });
  const u = { id: newId('usr_'), email, name: String(name || '').trim().slice(0, 80), role: first ? 'admin' : 'dashboard', status: first ? 'active' : 'pending',
    passwordHash: await hashPassword(String(password)), createdAt: new Date().toISOString(), approvedBy: first ? 'setup' : null, lastLoginAt: null };
  await save(u, true);
  return publicUser(u);
}

// Returns the user on success, or throws with a message safe to show.
export async function authenticate(email, password) {
  const u = await byEmail(normEmail(email));
  const ok = u ? await verifyPassword(password, u.passwordHash) : (await verifyPassword(password, 'scrypt$AAAAAAAAAAAAAAAAAAAAAA==$x'), false);   // same work either way
  if (!ok) return null;
  if (u.status === 'pending') throw Object.assign(new Error('Aðgangurinn bíður samþykkis admins.'), { status: 403 });
  if (u.status !== 'active') throw Object.assign(new Error('Aðgangurinn er óvirkur.'), { status: 403 });
  u.lastLoginAt = new Date().toISOString(); await save(u).catch(() => {});
  return u;
}

async function activeAdmins(exceptId) { return (await allUsers()).filter(u => u.role === 'admin' && u.status === 'active' && u.id !== exceptId).length; }

export async function updateUser(id, patch, who) {
  const u = await getUser(id); if (!u) throw Object.assign(new Error('no such user'), { status: 404 });
  const next = { ...u };
  if (patch.role != null) { if (!ROLES.includes(patch.role)) throw Object.assign(new Error('role must be admin or dashboard'), { status: 400 }); next.role = patch.role; }
  if (patch.status != null) { if (!STATUSES.includes(patch.status)) throw Object.assign(new Error('status must be active, pending or disabled'), { status: 400 }); next.status = patch.status; }
  if (patch.name != null) next.name = String(patch.name).trim().slice(0, 80);
  if (patch.password != null) { if (String(patch.password).length < 10) throw Object.assign(new Error('Lykilorð þarf að vera minnst 10 stafir.'), { status: 400 }); next.passwordHash = await hashPassword(String(patch.password)); next.pwChangedAt = Date.now(); }
  if (u.status !== 'active' && next.status === 'active' && !u.approvedBy) next.approvedBy = who || 'admin';
  if (u.role === 'admin' && u.status === 'active' && (next.role !== 'admin' || next.status !== 'active') && !(await activeAdmins(id)))
    throw Object.assign(new Error('Það verður að vera minnst einn virkur admin.'), { status: 409 });
  await save(next);
  bust(id);
  return publicUser(next);
}

export async function deleteUser(id) {
  const u = await getUser(id); if (!u) return false;
  if (u.role === 'admin' && u.status === 'active' && !(await activeAdmins(id))) throw Object.assign(new Error('Það verður að vera minnst einn virkur admin.'), { status: 409 });
  await drop(id); bust(id); return true;
}

// Sessions re-check the user (role, status) at most every 30 s, so disabling someone takes effect quickly
// without a database call on every request.
const seen = new Map();
const bust = id => seen.delete(id);
export async function sessionUser(id, now = Date.now()) {
  const c = seen.get(id);
  if (c && now - c.at < 30e3) return c.u;
  let u = null; try { u = await getUser(id); } catch { return c ? c.u : null; }   // database hiccup: keep the last answer
  seen.set(id, { u, at: now });
  return u;
}
