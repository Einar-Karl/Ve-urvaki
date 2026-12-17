// Veðurvaki server: serves the dashboard and a small JSON API over the connectors.
//   GET  /api/forecast?mode=auto|live|demo   fused 96 h forecast per region
//   GET  /api/history?mode=…                 30 days of observed/reanalysed gust + rain
//   GET  /api/observations                   latest IMO station readings matched to regions
//   GET  /api/aurora                         NOAA Kp series
//   GET  /api/aurora/now                     live solar wind (Bz, speed, density), Kp, OVATION over Iceland
//   GET  /api/aurora/history?days=60|season=2025        past nights per aurora tour: darkness + observed Kp + cloud → viewing estimate
//   GET  /api/roads                          Vegagerðin road situations (if configured)
//   GET  /api/health                         per-connector status (?force=1 to bypass cache)
//   GET  /api/tours                          tour configuration (config/tours.json)
//   GET  /api/bookings                       departures with booked seats (Bókun → pushed snapshots → none)
//   GET  /api/model                          learned per-tour thresholds (config/thresholds.json)
//   GET  /healthz                            liveness probe (never requires auth)
//   POST /api/ingest/:kind  GET /api/ingest/:kind  GET /api/ingest/:kind.csv
// Auth: set DASHBOARD_PASSWORD to require HTTP Basic auth (user DASHBOARD_USER, default "arctic").
// /api/ingest/* additionally accepts the x-api-key header matching INGEST_TOKEN, for other programs.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, join, normalize } from 'node:path';
import { memo } from './lib/cache.js';
import { loadConnectors, withKind } from './registry.js';
import { getForecast } from './services/forecast.js';
import { getHistory } from './services/history.js';
import { checkAll } from './services/health.js';
import { flowStatus } from './services/flow.js';
import { addLead } from './services/leads.js';
import { append, read, toCsvEU, KINDS } from './services/ingest.js';
import { getBookings } from './services/bookings.js';
import { getRoads } from './services/roads.js';
import { getWarnings } from './services/warnings.js';
import { getObservations } from './services/observations.js';
import { getAuroraHistory } from './services/aurorahistory.js';
import { getAuroraNow, demoAuroraNow } from './services/auroranow.js';
import { publicList as camerasPublic, snapshot as cameraSnapshot } from './services/cameras.js';
import { loadModel } from './services/model.js';
import { dbEnabled, hydrate, flush, lastWriteError, discardPending } from './lib/store.js';
import { readTours, buildSites, sitesSignature } from './lib/sites.js';
import { check as checkAuth, isPublic as isPublicPath, login as checkLogin, makeSession, sessionCookie } from './lib/auth.js';
import { scheduleNightly } from './services/train.js';
import { emit, scheduleWebhooks, processDue } from './services/webhooks.js';
import { scheduleWatcher, maybeCheck } from './services/watcher.js';
import { guestRoutes, partnerRoutes, adminRoutes, limited } from './routes.js';
import * as users from './services/users.js';
import { v1Routes } from './api-v1.js';
import { getSettings, mapConfig } from './lib/settings.js';
import { upsertGuests, scheduleRetention } from './services/guests.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC = ['index.html', 'admin.html', 'guest.html', 'src', 'fixtures', 'docs'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.svg': 'image/svg+xml' };

const SEC = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' };
const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC, ...(res.vvFrame ? { 'X-Frame-Options': res.vvFrame } : {}) });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const fail = (res, e, code = 502) => send(res, code, { error: e.message });

async function firstOf(kind, ttl, arg) {
  const c = withKind(await loadConnectors(), kind)[0];
  if (!c) throw new Error(`no connector provides "${kind}"`);
  const sig = arg && arg.sites ? sitesSignature(arg.sites) : '';
  return memo(`${kind}:${c.id}:${sig}`, ttl, async () => ({ source: c.id, attribution: c.attribution, ...(await c[kind](arg)) }));
}

const siteSet = () => { const { demo, tours, warnings } = readTours(); return { demo, tours, warnings, sites: buildSites(tours) }; };
const roadsOff = { configured: false, records: [], byRegion: {} };

// Browser sessions (Basic auth is cached by the browser) must send application/json: a cross-site HTML form
// cannot, which blocks CSRF. API-key callers and local development are exempt.
const needsJson = req => req.auth && req.auth.who !== 'dev' && req.auth.role !== 'key' && req.auth.who !== 'public' && !['GET', 'HEAD'].includes(req.method);
class HttpError extends Error { constructor(m, code) { super(m); this.code = code; } }
async function jsonBody(req) {
  if (needsJson(req) && !String(req.headers['content-type'] || '').includes('application/json')) throw new HttpError('Content-Type must be application/json', 415);
  return body(req);
}
async function body(req, limit = 1e6) {
  // Vercel's Node runtime may already have read the stream and exposes the result as req.body.
  let pre; try { pre = req.body; } catch { pre = undefined; }
  if (pre !== undefined && pre !== null) {
    if (Buffer.isBuffer(pre)) return JSON.parse(pre.toString() || 'null');
    return typeof pre === 'string' ? JSON.parse(pre || 'null') : pre;
  }
  let n = 0; const chunks = [];
  for await (const c of req) { n += c.length; if (n > limit) throw new Error('payload too large'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString() || 'null');
}

// The request handler is exported on its own so Vercel can call it as a function (api/index.js);
// createServer() wraps it for local use and Docker.
const route = async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname, mode = url.searchParams.get('mode') || process.env.DATA_MODE || 'auto';
    try {
      if (p === '/healthz') return send(res, 200, { ok: true, uptimeS: Math.round(process.uptime()) });
      if (p === '/kynning' && req.method === 'GET') return send(res, 200, await readFile(join(ROOT, 'kynning.html')), 'text/html; charset=utf-8');
      if (p === '/api/lead' && req.method === 'POST') {
        if (limited(req.socket.remoteAddress || '?')) return send(res, 429, { error: 'too many requests, please wait a minute' });
        let data = null; try { data = await body(req, 2e4); } catch { return send(res, 400, { error: 'invalid JSON' }); }
        try { return send(res, 200, await addLead(data)); } catch (e) { return send(res, e.code || 500, { error: e.code ? e.message : 'could not save' }); }
      }
      if ((p === '/login' || p === '/signup') && req.method === 'GET') return send(res, 200, await readFile(join(ROOT, `${p.slice(1)}.html`)), 'text/html; charset=utf-8');
      if (p === '/api/setup' && req.method === 'GET') {
        const backend = users.backend();
        return send(res, 200, { needsSetup: await users.needsSetup(), storage: backend, persistent: backend === 'neon' || !process.env.VERCEL, setupCodeConfigured: !!(process.env.SETUP_CODE || process.env.ADMIN_PASSWORD || process.env.DASHBOARD_PASSWORD) });
      }
      if (p === '/api/signup' && req.method === 'POST') {
        if (!String(req.headers['content-type'] || '').includes('application/json')) return send(res, 415, { error: 'Content-Type must be application/json' });
        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
        if (limited(`signup:${ip}`, 5)) return send(res, 429, { error: 'Of margar tilraunir. Reyndu aftur eftir mínútu.' });
        try {
          const u = await users.signup(await jsonBody(req));
          if (u.status === 'active') { const full = await users.getUser(u.id); res.setHeader('Set-Cookie', sessionCookie(makeSession(full.role, full.email, Date.now(), { uid: full.id, h: full.passwordHash.slice(-8) }))); }
          return send(res, 200, { ok: true, user: u });
        } catch (e) { return send(res, e.status || 500, { error: e.message }); }
      }
      if (p === '/api/logout' && req.method === 'POST') { res.setHeader('Set-Cookie', sessionCookie('', 0)); return send(res, 200, { ok: true }); }
      if (p === '/api/login' && req.method === 'POST') {
        if (!String(req.headers['content-type'] || '').includes('application/json')) return send(res, 415, { error: 'Content-Type must be application/json' });
        const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
        if (limited(`login:${ip}`, 10)) return send(res, 429, { error: 'Of margar tilraunir. Reyndu aftur eftir mínútu.' });
        const b = await jsonBody(req), role = checkLogin(b.user, b.password);
        if (role) { res.setHeader('Set-Cookie', sessionCookie(makeSession(role, String(b.user)))); return send(res, 200, { ok: true, role }); }
        try {
          const u = await users.authenticate(b.user, b.password);
          if (!u) return send(res, 401, { error: 'Rangt netfang/notandanafn eða lykilorð.' });
          res.setHeader('Set-Cookie', sessionCookie(makeSession(u.role, u.email, Date.now(), { uid: u.id, h: u.passwordHash.slice(-8) })));
          return send(res, 200, { ok: true, role: u.role });
        } catch (e) { return send(res, e.status || 500, { error: e.message }); }
      }
      const auth = await checkAuth(req, p);
      if (!auth.ok) {
        // A person opening a page: send them to the login page. Programs keep getting 401 (+ Basic for scripts).
        const page = req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/src/') && /text\/html/.test(req.headers.accept || '');
        if (page) { const first = process.env.VERCEL && !process.env.DASHBOARD_PASSWORD && !process.env.ADMIN_PASSWORD && await users.needsSetup().catch(() => false);
          res.writeHead(302, { Location: `/${first ? 'signup' : 'login'}?next=${encodeURIComponent(p + url.search)}`, 'Cache-Control': 'no-store', ...SEC }); return res.end(); }
        if ((auth.status || 401) === 401) res.setHeader('WWW-Authenticate', `Basic realm="${auth.realm}", charset="UTF-8"`);
        return send(res, auth.status || 401, { error: auth.reason || 'authentication required' });
      }
      req.auth = auth;
      const rctx = { req, res, p, url, send, json: jsonBody };
      if (process.env.VERCEL) { processDue().catch(() => {}); maybeCheck(); }   // no background timers on Vercel
      if (await v1Routes(rctx) || await guestRoutes(rctx) || await partnerRoutes(rctx) || await adminRoutes(rctx)) return;
      if (p === '/admin') return send(res, 200, await readFile(join(ROOT, 'admin.html')), 'text/html; charset=utf-8');
      if (p === '/api/tours') { const { demo, tours, warnings } = siteSet(); return send(res, 200, { demo, tours, warnings }); }
      if (p === '/api/model') return send(res, 200, loadModel());
      if (p === '/api/cameras') return send(res, 200, camerasPublic());
      if (p === '/api/map') return send(res, 200, mapConfig());
      if (p === '/api/brand') { const { name, color, logoUrl } = getSettings().brand; return send(res, 200, { name, color, logoUrl }); }
      const cm = p.match(/^\/api\/cameras\/([\w-]+)\/snapshot$/);
      if (cm) {
        let img;
        try { img = await cameraSnapshot(cm[1], { fresh: url.searchParams.has('fresh') && req.auth.role === 'admin' }); } catch (e) { return send(res, 502, { error: e.message }); }
        if (!img) return send(res, 404, { error: 'no such camera' });
        res.setHeader('X-Snapshot-At', new Date(img.at).toISOString()); res.setHeader('X-Snapshot-Stale', img.stale ? '1' : '0');
        return send(res, 200, img.buf, img.type);
      }
      if (p === '/api/bookings') return send(res, 200, await getBookings({ tours: siteSet().tours }));
      if (p === '/api/forecast') return send(res, 200, await getForecast({ mode, sites: siteSet().sites }));
      if (p === '/api/history') return send(res, 200, await getHistory({ mode, sites: siteSet().sites }));
      if (p === '/api/health') return send(res, 200, await checkAll({ force: url.searchParams.has('force') }));
      if (p === '/api/flow') return send(res, 200, await flowStatus());
      if (p === '/api/observations') return send(res, 200, await getObservations({ sites: siteSet().sites }));
      if (p === '/api/aurora/now') {
        const tours = siteSet().tours;
        if (mode === 'demo') return send(res, 200, demoAuroraNow({ tours }));
        return send(res, 200, await getAuroraNow({ tours, withImo: true }));
      }
      if (p === '/api/aurora/history') {
        const tours = siteSet().tours, days = +url.searchParams.get('days') || 60, season = url.searchParams.has('season') ? +url.searchParams.get('season') : null;
        if (season != null && !(season >= 1950 && season <= 2100)) return send(res, 400, { error: 'season must be a year, e.g. 2025 for winter 2025–26' });
        try { return send(res, 200, await getAuroraHistory({ days, season, tours, mode: mode === 'demo' ? 'demo' : 'auto' })); }
        catch (e) { return send(res, 200, { mode: 'unavailable', error: e.message, days, sites: [], summary: null }); }
      }
      if (p === '/api/aurora') {
        const c = withKind(await loadConnectors(), 'aurora')[0];
        if (!c) throw new Error('no connector provides "aurora"');
        return send(res, 200, { source: c.id, attribution: c.attribution, series: await memo('aurora', 30 * 60e3, () => c.aurora()) });
      }
      if (p === '/api/warnings') return send(res, 200, await getWarnings({ tours: siteSet().tours }));
      if (p === '/api/roads') { const { sections, ...slim } = await getRoads({ tours: siteSet().tours }); return send(res, 200, slim); }
      const m = p.match(/^\/api\/ingest\/(\w+?)(\.csv)?$/);
      if (m && KINDS.includes(m[1])) {
        if (m[1] === 'guests') {
          if (req.method !== 'POST') return send(res, 405, { error: 'guest records are write-only here; read them in the admin page' });
          const b = await jsonBody(req); const r = upsertGuests(Array.isArray(b) ? b : [b]); return send(res, r.ok ? 202 : 422, r);
        }
        if (req.method === 'POST') {
          const b = await jsonBody(req), r = append(m[1], b);
          if (r.ok && m[1] === 'outcomes') for (const o of [].concat(b)) emit('decision.recorded', { tourId: o.tourId, departure: o.departure, outcome: o.outcome, decidedBy: o.decidedBy || null, mode: o.mode || null });
          return send(res, r.ok ? 202 : 422, r);
        }
        const rows = read(m[1], +url.searchParams.get('limit') || 100);
        return m[2] ? send(res, 200, toCsvEU(rows), 'text/csv; charset=utf-8') : send(res, 200, rows);
      }
      if (p.startsWith('/api/')) return send(res, 404, { error: 'unknown endpoint' });

      // static files, whitelisted to the front-end folders
      const rel = normalize(p === '/' ? 'index.html' : p.slice(1));
      if (rel.startsWith('..') || !PUBLIC.some(d => rel === d || rel.startsWith(d + '/'))) return send(res, 404, 'Not found', 'text/plain');
      send(res, 200, await readFile(join(ROOT, rel)), TYPES[extname(rel)] || 'application/octet-stream');
    } catch (e) {
      fail(res, e, e instanceof HttpError ? e.code : e instanceof SyntaxError ? 400 : 502);
    }
};
// With a database (DATABASE_URL): load the latest records before routing, and hold the response until every write
// this request made is in the database. A serverless function may be frozen the moment the response ends, so
// writes cannot be left for later. If the database refuses a write, a changing request gets 503 instead of a false "ok".
export const handler = async (req, res) => {
  const path = (req.url || '').split('?')[0];
  if (!dbEnabled() || path === '/healthz' || path.startsWith('/src/')) return route(req, res);
  const writeHead = res.writeHead.bind(res), end = res.end.bind(res);
  let held = null;
  res.writeHead = (...a) => { held = a; return res; };
  res.end = (...a) => {
    flush().then(async () => {
      if (held && lastWriteError() && !['GET', 'HEAD'].includes(req.method)) {
        await discardPending().catch(() => {});
        writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        return end(JSON.stringify({ error: 'Gat ekki vistað í gagnagrunn. Reyndu aftur. / Could not save to the database; please retry.' }));
      }
      if (held) writeHead(...held);
      end(...a);
    });
    return res;
  };
  try { await hydrate(); } catch (e) { console.error('[store] database unreachable:', e.message); return send(res, 503, { error: 'database unavailable' }); }
  return route(req, res);
};
export const createServer = () => http.createServer(handler);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = +process.env.PORT || 8080;
  if (dbEnabled()) await hydrate().catch(e => { console.error('Cannot reach the database (DATABASE_URL):', e.message); process.exit(1); });
  createServer().listen(port, () => {
    console.log(`Veðurvaki → http://localhost:${port}  (DATA_MODE=${process.env.DATA_MODE || 'auto'})`);
    scheduleRetention(); scheduleWebhooks(); scheduleWatcher();
    if (process.env.AUTO_TRAIN === '1') { scheduleNightly(); console.log('Nightly threshold training enabled (03:30 UTC).'); }
    if (process.env.MESSAGING_MODE !== 'live') console.log('Guest messaging is in DRY-RUN mode: messages are stored in the outbox, not sent (set MESSAGING_MODE=live).');
    if (!process.env.DASHBOARD_PASSWORD) console.warn('WARNING: DASHBOARD_PASSWORD is not set — the dashboard and API are open to anyone who can reach this port.');
  });
}
