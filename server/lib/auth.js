// Who may call what.
//   public     /healthz, guest pages and APIs (/g/<token>, /api/guest/…): protected by unguessable tokens
//   key        header x-api-key: INGEST_TOKEN (env) or a managed key; only /api/ingest/* and /api/partner/*
//   admin      /admin*, /api/admin/*: ADMIN_PASSWORD (user ADMIN_USER, default "admin"), else the dashboard login
//   dashboard  everything else: DASHBOARD_PASSWORD (user DASHBOARD_USER, default "arctic"); admin login also works
// With no passwords set (local development) the dashboard and admin are open; the server warns at start-up.
import crypto from 'node:crypto';
import { safeEq } from './tokens.js';
import { verifyKey } from '../services/keys.js';
import { sessionUser, needsSetup } from '../services/users.js';

const env = k => process.env[k];
const PUBLIC = [/^\/healthz$/, /^\/kynning$/, /^\/api\/lead$/, /^\/login$/, /^\/signup$/, /^\/api\/login$/, /^\/api\/logout$/, /^\/api\/signup$/, /^\/api\/setup$/, /^\/api\/v1\/?$/, /^\/api\/v1\/openapi\.json$/, /^\/g\/[\w-]+$/, /^\/guest\.html$/, /^\/src\/guest[\w.-]*$/, /^\/src\/shared[\w.-]*$/, /^\/api\/guest\//, /^\/favicon\.ico$/];
const ADMIN = [/^\/admin(\.html)?$/, /^\/src\/admin[\w.-]*$/, /^\/api\/admin\//];

// ---- Login session (cookie) for browsers: the login page posts user + password, the server sets a signed,
// HttpOnly cookie. The signing key is derived from the passwords, so changing a password logs everyone out.
export const COOKIE = 'vv_session';
const SESSION_DAYS = 14;
// Without any server secret (local development) a random key is used: sessions then end when the server restarts.
const DEV_KEY = crypto.randomBytes(32).toString('hex');
const sessionKey = () => {
  const parts = [env('SESSION_SECRET'), env('DASHBOARD_PASSWORD'), env('ADMIN_PASSWORD'), env('DATABASE_URL')];
  return crypto.createHash('sha256').update(`vv-session|${parts.some(Boolean) ? parts.map(x => x || '').join('|') : DEV_KEY}`).digest();
};
const sign = body => crypto.createHmac('sha256', sessionKey()).update(body).digest('base64url');

// Which role do these credentials give? null = wrong.
export function login(user, pass) {
  const dash = env('DASHBOARD_PASSWORD'), adm = env('ADMIN_PASSWORD'), c = { user: String(user ?? ''), pass: String(pass ?? '') };
  if (adm && matches(c, adminUser(), adm)) return 'admin';
  if (dash && matches(c, dashUser(), dash)) return adm ? 'dashboard' : 'admin';   // no separate admin password: the dashboard login runs admin too
  return null;
}
// extra: { uid, h } for user accounts (h = tail of the password hash, so a password change ends old sessions)
export function makeSession(role, user, now = Date.now(), extra = {}) {
  const body = Buffer.from(JSON.stringify({ r: role, u: user, e: now + SESSION_DAYS * 86400e3, ...extra })).toString('base64url');
  return `${body}.${sign(body)}`;
}
export function readSession(req, now = Date.now()) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+\\.[\\w-]+)`).exec(req.headers.cookie || '');
  if (!m) return null;
  const [body, sig] = m[1].split('.');
  if (!safeEq(sig, sign(body))) return null;
  try { const v = JSON.parse(Buffer.from(body, 'base64url').toString()); return v.e > now ? v : null; } catch { return null; }
}
export const sessionCookie = (value, maxAgeS = SESSION_DAYS * 86400) =>
  `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeS}${process.env.VERCEL || process.env.PUBLIC_BASE_URL?.startsWith('https') ? '; Secure' : ''}`;

// The simulation's guest page (/g/hermun) shows a company's branding for a made-up guest, so it needs a login.
const DEMO_GUEST = /^\/(g|api\/guest)\/hermun(\/|$)/;
export const isPublic = p => !DEMO_GUEST.test(p) && PUBLIC.some(r => r.test(p));
export const isAdminPath = p => ADMIN.some(r => r.test(p));

function basic(req) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return null;
  const [u, ...rest] = Buffer.from(h.slice(6), 'base64').toString().split(':');
  return { user: u, pass: rest.join(':') };
}
// Usernames ignore case and spaces at the ends (people type their email as a username).
const normUser = u => String(u ?? '').trim().toLowerCase();
const matches = (c, user, pass) => c && pass != null && safeEq(normUser(c.user), normUser(user)) && safeEq(c.pass, pass);
// ADMIN_USERNAME / DASHBOARD_USERNAME are accepted as aliases (an easy name to guess in Vercel).
const adminUser = () => env('ADMIN_USER') || env('ADMIN_USERNAME') || 'admin';
const dashUser = () => env('DASHBOARD_USER') || env('DASHBOARD_USERNAME') || 'arctic';

export async function check(req, p) {
  if (isPublic(p)) return { ok: true, who: 'public' };

  const key = req.headers['x-api-key'] || (/^Bearer\s+(vv_\S+)$/.exec(req.headers.authorization || '') || [])[1];
  if (key) {
    const need = scopeFor(req.method, p);
    if (!need) return { ok: false, realm: 'Veðurvaki', reason: 'API keys only work on /api/v1/*, /api/ingest/* and /api/partner/*' };
    if (env('INGEST_TOKEN') && safeEq(key, env('INGEST_TOKEN'))) return need === 'ingest' ? { ok: true, who: 'key:env', role: 'key', keyId: 'env', scopes: ['ingest'] } : { ok: false, realm: 'Veðurvaki', status: 403, reason: `this key lacks the "${need}" scope` };
    const k = verifyKey(key);
    if (!k) return { ok: false, realm: 'Veðurvaki', reason: 'invalid or revoked API key' };
    if (!k.scopes.includes(need)) return { ok: false, realm: 'Veðurvaki', status: 403, reason: `this key lacks the "${need}" scope` };
    return { ok: true, who: `key:${k.name}`, role: 'key', keyId: k.id, scopes: k.scopes };
  }

  const dash = env('DASHBOARD_PASSWORD'), adm = env('ADMIN_PASSWORD');
  let sess = readSession(req);
  if (sess && sess.uid) {          // a user account: re-check that it still exists, is active and has the same password
    const u = await sessionUser(sess.uid);
    sess = u && u.status === 'active' && String(u.passwordHash).slice(-8) === sess.h ? { ...sess, r: u.role, u: u.email } : null;
  }
  if (sess) {
    if (!isAdminPath(p) || sess.r === 'admin') return { ok: true, who: `${sess.r === 'admin' ? 'admin' : 'user'}:${sess.u}`, role: sess.r === 'admin' && isAdminPath(p) ? 'admin' : 'dashboard', session: true };
    return { ok: false, realm: 'Veðurvaki Admin', status: 403, reason: 'this login cannot open the admin page; log in with the admin user' };
  }
  const c = basic(req);
  const dashOk = () => dash && matches(c, dashUser(), dash);
  const admOk = () => adm && matches(c, adminUser(), adm);

  // Open (development) only when nothing at all is configured: no passwords, no accounts, not on Vercel.
  const open = async () => !dash && !adm && !env('VERCEL') && await needsSetup().catch(() => false);
  if (isAdminPath(p)) {
    if (adm) return admOk() ? { ok: true, who: `admin:${c.user}`, role: 'admin' } : { ok: false, realm: 'Veðurvaki Admin' };
    if (dash) return dashOk() ? { ok: true, who: `admin:${c.user}`, role: 'admin' } : { ok: false, realm: 'Veðurvaki Admin' };
    return await open() ? { ok: true, who: 'dev', role: 'admin' } : { ok: false, realm: 'Veðurvaki Admin' };
  }
  if (!dash && !adm) {
    if (!(await open())) return { ok: false, realm: 'Veðurvaki' };
    // development: open, except that INGEST_TOKEN still guards writes to the ingest API
    if (p.startsWith('/api/ingest/') && req.method === 'POST' && env('INGEST_TOKEN')) return { ok: false, realm: 'Veðurvaki', reason: 'invalid or missing x-api-key' };
    return { ok: true, who: 'dev', role: 'dashboard' };
  }
  if (dashOk() || admOk()) return { ok: true, who: `user:${c.user}`, role: 'dashboard' };
  return { ok: false, realm: 'Veðurvaki' };
}

// Which key scope a request needs (null = API keys are not accepted there).
export function scopeFor(method, p) {
  if (p.startsWith('/api/ingest/')) return 'ingest';
  if (p.startsWith('/api/partner/tours')) return 'tours';
  if (!p.startsWith('/api/v1/')) return null;
  if (p.startsWith('/api/v1/webhooks')) return 'webhooks';
  if (p === '/api/v1/tours' && method !== 'GET') return 'tours';
  if (/^\/api\/v1\/(guests|bookings|outcomes|events)$/.test(p) && method === 'POST') return 'ingest';
  return 'read';
}
