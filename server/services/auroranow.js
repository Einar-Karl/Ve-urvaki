// Live aurora conditions for guides: real-time solar wind at L1 (Bz, speed, density), Kp (observed + forecast),
// and the OVATION aurora probability over Iceland. The dashboard combines it with darkness and the cloud forecast
// at each aurora tour location ("tonight" table) and draws the OVATION grid as a map layer.
import { memo } from '../lib/cache.js';
import { loadConnectors, withKind } from '../registry.js';

const L1_KM = 1.5e6;   // DSCOVR/ACE sit ~1.5 million km upstream; solar wind takes L1_KM / speed to reach Earth

// Guide thresholds (commonly used rules of thumb): sustained southward Bz is what matters most.
export const SW_LIMITS = { bzGood: -5, bzStrong: -10, speedHigh: 500, speedVeryHigh: 650, densityHigh: 10 };

export function assess(series, now = Date.now()) {
  const recent = series.filter(r => Date.parse(r.t) > now - 30 * 60e3);
  const avg = k => { const v = recent.map(r => r[k]).filter(x => x != null); return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length * 10) / 10 : null; };
  const bz = avg('bz'), speed = avg('speed'), density = avg('density'), bt = avg('bt');
  let southMin = 0;   // how long Bz has been continuously southward (negative), counting back from the latest value
  for (let i = series.length - 1; i >= 0 && series[i].bz != null && series[i].bz < 0; i--) southMin = Math.round((now - Date.parse(series[i].t)) / 60e3);
  const delayMin = speed ? Math.round(L1_KM / speed / 60) : null;
  let score = 0;
  if (bz != null) score += bz <= SW_LIMITS.bzStrong ? 3 : bz <= SW_LIMITS.bzGood ? 2 : bz < 0 ? 1 : 0;
  if (speed != null) score += speed >= SW_LIMITS.speedVeryHigh ? 2 : speed >= SW_LIMITS.speedHigh ? 1 : 0;
  if (density != null && density >= SW_LIMITS.densityHigh && bz != null && bz < 0) score += 1;
  if (southMin >= 30 && bz != null && bz < 0) score += 1;
  const level = score >= 5 ? 'strong' : score >= 3 ? 'good' : score >= 1 ? 'some' : 'quiet';
  const last = series[series.length - 1] || null;
  return { level, score, bz, bt, speed, density, southMin, delayMin, latest: last, dataAgeMin: last ? Math.round((now - Date.parse(last.t)) / 60e3) : null };
}

const OV_BOX = { latMin: 62, latMax: 68, lonMin: -26, lonMax: -12 };

export async function getAuroraNow({ now = new Date(), tours = [], withImo = false } = {}) {
  const list = await loadConnectors();
  const imo = withKind(list, 'auroraimo')[0], swc = withKind(list, 'solarwind')[0], ovc = withKind(list, 'ovation')[0], kpc = withKind(list, 'aurora')[0];
  const out = { generatedAt: now.toISOString(), limits: SW_LIMITS, errors: {} };
  await Promise.all([
    (async () => {
      if (!swc) throw new Error('no solarwind connector');
      const s = await memo('solarwind', 2 * 60e3, () => swc.solarwind());
      const since = now.getTime() - 24 * 3600e3;
      out.solarWind = s.filter(r => Date.parse(r.t) >= since);
      out.assessment = assess(out.solarWind, now.getTime());
    })().catch(e => { out.errors.solarWind = e.message; }),
    (async () => {
      if (!ovc) throw new Error('no ovation connector');
      const ov = await memo('ovation', 10 * 60e3, () => ovc.ovation());
      const grid = [];
      for (let lat = OV_BOX.latMin; lat <= OV_BOX.latMax; lat++) for (let lon = OV_BOX.lonMin; lon <= OV_BOX.lonMax; lon++) grid.push([lat, lon, ov.at(lat, lon)]);
      out.ovation = { observed: ov.observed, forecast: ov.forecast, grid,
        tours: Object.fromEntries(tours.filter(t => t.type === 'aurora' && typeof t.lat === 'number').map(t => [t.id, ov.at(t.lat, t.lon)])) };
    })().catch(e => { out.errors.ovation = e.message; }),
    (async () => {
      if (!withImo || !imo) return;
      out.imo = await memo('imo-aurora', 30 * 60e3, () => imo.auroraimo());
      out.imo.attribution = imo.attribution;
    })().catch(e => { out.errors.imo = e.message; }),
    (async () => {
      if (!kpc) throw new Error('no aurora (Kp) connector');
      out.kp = await memo('aurora', 30 * 60e3, () => kpc.aurora());
    })().catch(e => { out.errors.kp = e.message; }),
  ]);
  return out;
}

// Deterministic demo for the offline dashboard / demo mode.
export function demoAuroraNow({ now = new Date(), tours = [] } = {}) {
  const t0 = now.getTime(), solarWind = [];
  for (let ms = t0 - 24 * 3600e3; ms <= t0; ms += 5 * 60e3) {
    const x = (ms - t0) / 3600e3;
    solarWind.push({ t: new Date(ms).toISOString(), bz: Math.round((2.5 * Math.sin(x / 1.7) - (x > -4 ? 6 + 2 * Math.sin(x * 3) : 0)) * 10) / 10, bt: Math.round((6 + 2 * Math.cos(x / 3) + (x > -4 ? 4 : 0)) * 10) / 10, speed: Math.round(420 + 25 * Math.sin(x / 5) + (x > -6 ? 140 : 0)), density: Math.round((5 + 2 * Math.sin(x / 2) + (x > -5 ? 6 : 0)) * 10) / 10 });
  }
  const grid = [];
  for (let lat = OV_BOX.latMin; lat <= OV_BOX.latMax; lat++) for (let lon = OV_BOX.lonMin; lon <= OV_BOX.lonMax; lon++) grid.push([lat, lon, Math.max(0, Math.round(60 - Math.abs(lat - 66.5) * 18 + (lon + 18) * 0.8))]);
  const kp = Array.from({ length: 24 }, (_, i) => ({ t: new Date(Math.floor(t0 / 10800e3) * 10800e3 + (i - 8) * 10800e3).toISOString(), kp: Math.round((2.3 + 1.6 * Math.sin(i / 3)) * 3) / 3, observed: i < 8 ? 'observed' : 'predicted' }));
  const at = (lat, lon) => (grid.find(g => g[0] === Math.round(lat) && g[1] === Math.round(lon)) || [0, 0, null])[2];
  // Veðurstofan-style nights for the demo: activity index, sun and moon; no cloud images.
  const LBL = ['Lágmark', 'Róleg', 'Lítil', 'Miðlungs', 'Virk', 'Mikil', 'Mjög mikil', 'Öflug', 'Mjög öflug', 'Einstök'];
  const days = {};
  for (let i = 0; i < 7; i++) { const d = new Date(t0 + i * 864e5).toISOString().slice(0, 10), act = [3, 4, 2, 2, 5, 3, 1][i];
    days[d] = { act, actLabel: LBL[act], sun: { sunset: '15:30', sunrise: '11:18', darkFrom: '16:48', darkTo: '10:00' }, moon: { kind: 't3', a: '23:30' } }; }
  const imo = { days, layers: [], demo: true };
  return { generatedAt: now.toISOString(), demo: true, imo, limits: SW_LIMITS, errors: {}, solarWind, assessment: assess(solarWind, t0), kp,
    ovation: { observed: now.toISOString(), forecast: new Date(t0 + 45 * 60e3).toISOString(), grid, tours: Object.fromEntries(tours.filter(t => t.type === 'aurora' && typeof t.lat === 'number').map(t => [t.id, at(t.lat, t.lon)])) } };
}
