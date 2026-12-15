// NOAA SWPC planetary Kp index (observed + predicted, 3-hourly). Public domain.
// Only relevant to aurora tours; cloud cover (from the forecast connectors) is the other half.
import { getJson } from '../lib/http.js';
import { num } from '../lib/time.js';

const URL_KP = process.env.NOAA_KP_URL || 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json';

// Handles both published shapes: array of objects, or array of arrays with a header row.
export function parseKp(j) {
  if (!Array.isArray(j) || !j.length) return [];
  let rows = j;
  if (Array.isArray(j[0])) {
    const head = j[0].map(x => String(x).toLowerCase());
    rows = j.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  }
  return rows.map(r => {
    const t = r.time_tag || r.timetag;
    const kp = num(r.kp ?? r.Kp ?? r.kp_index);
    if (!t || kp == null) return null;
    return { t: new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : t.replace(' ', 'T') + 'Z').toISOString(), kp, observed: r.observed || null };
  }).filter(Boolean);
}

const kpConnector = {
  id: 'noaa',
  label: 'NOAA SWPC (Kp)',
  kinds: ['aurora'],
  license: 'Public domain (US Government)',
  attribution: 'Space weather: NOAA SWPC',
  configured: () => true,
  async aurora() { return parseKp(await getJson(URL_KP)); },
  async ping() { const r = parseKp(await getJson(URL_KP)); return `${r.length} Kp values`; },
};

// ---- real-time solar wind (DSCOVR/ACE at L1) and the OVATION aurora model, for the guides' aurora panel ----
const SW_MAG = process.env.NOAA_SW_MAG_URL || 'https://services.swpc.noaa.gov/products/solar-wind/mag-1-day.json';
const SW_PLASMA = process.env.NOAA_SW_PLASMA_URL || 'https://services.swpc.noaa.gov/products/solar-wind/plasma-1-day.json';
const OVATION = process.env.NOAA_OVATION_URL || 'https://services.swpc.noaa.gov/json/ovation_aurora_latest.json';

// SWPC "products" JSON: an array of arrays whose first row is the header.
export function parseTable(j) {
  if (!Array.isArray(j) || !Array.isArray(j[0])) return [];
  const head = j[0].map(x => String(x).toLowerCase());
  return j.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}
const isoOf = t => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : String(t).replace(' ', 'T') + 'Z').toISOString();

// Merge magnetometer + plasma into 5-minute means: { t, bz, bt, speed, density }.
export function solarWindSeries(mag, plasma, stepMin = 5) {
  const bins = new Map(), step = stepMin * 60e3;
  const add = (t, k, v) => { if (v == null || !Number.isFinite(v)) return; const b = Math.floor(Date.parse(t) / step) * step; const o = bins.get(b) || {}; (o[k] ||= []).push(v); bins.set(b, o); };
  for (const r of parseTable(mag)) { const t = isoOf(r.time_tag); add(t, 'bz', num(r.bz_gsm)); add(t, 'bt', num(r.bt)); }
  for (const r of parseTable(plasma)) { const t = isoOf(r.time_tag); add(t, 'speed', num(r.speed)); add(t, 'density', num(r.density)); }
  const mean = a => (a && a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length * 10) / 10 : null);
  return [...bins.entries()].sort((a, b) => a[0] - b[0]).map(([b, o]) => ({ t: new Date(b).toISOString(), bz: mean(o.bz), bt: mean(o.bt), speed: mean(o.speed), density: mean(o.density) }));
}

// OVATION: { "Forecast Time", coordinates: [[lon 0..359, lat, probability %], ...] } on a 1° grid.
export function parseOvation(j) {
  const pts = (j && j.coordinates) || [];
  const grid = new Map();
  for (const [lon, lat, p] of pts) grid.set(`${Math.round(lon)}|${Math.round(lat)}`, p);
  const at = (lat, lon) => { const L = ((Math.round(lon) % 360) + 360) % 360; return grid.get(`${L}|${Math.round(lat)}`) ?? null; };
  return { observed: j && j['Observation Time'] ? isoOf(j['Observation Time']) : null, forecast: j && j['Forecast Time'] ? isoOf(j['Forecast Time']) : null, at };
}

export const solarwind = {
  id: 'noaa-solarwind',
  label: 'NOAA SWPC (solar wind + OVATION)',
  kinds: ['solarwind', 'ovation'],
  license: 'Public domain (US Government)',
  attribution: 'Solar wind and OVATION aurora model: NOAA SWPC',
  configured: () => true,
  async solarwind() { const [m, p] = await Promise.all([getJson(SW_MAG), getJson(SW_PLASMA)]); return solarWindSeries(m, p); },
  async ovation() { return parseOvation(await getJson(OVATION, { timeout: 15000 })); },
  async ping() { const s = await this.solarwind(); const last = s[s.length - 1]; return `${s.length} 5-min values, latest Bz ${last ? last.bz : '–'} nT, ${last ? last.speed : '–'} km/s`; },
};

export default [kpConnector, solarwind];
