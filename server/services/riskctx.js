// Builds (and briefly caches) the risk engine from live forecast + tours + learned model + road status.
import { getForecast } from './forecast.js';
import { getRoads } from './roads.js';
import { getWarnings } from './warnings.js';
import { loadModel } from './model.js';
import { readTours, buildSites, sitesSignature } from '../lib/sites.js';
import { makeRisk } from './risk.js';
import { getObservations } from './observations.js';
import { memo } from '../lib/cache.js';
import { loadConnectors, withKind } from '../registry.js';

let cache = null;
export async function getRiskContext({ mode = process.env.DATA_MODE || 'auto', now = new Date() } = {}) {
  const { tours, warnings } = readTours(), sites = buildSites(tours);
  const key = `${mode}:${Math.floor(now.getTime() / 300e3)}:${sitesSignature(sites)}`;
  if (cache && cache.key === key) return cache.ctx;
  const forecast = await getForecast({ mode, sites, now });
  let roads = null;
  try { const r = await getRoads({ tours }); roads = r.configured ? { configured: true, blocked: r.blocked, byTour: r.byTour } : null; } catch { /* roads are optional */ }
  let alerts = null;
  try { const w = await getWarnings({ tours }); alerts = w.configured ? { byTour: w.byTour } : null; } catch { /* warnings are optional */ }
  // live station readings (nowcast correction) and NOAA Kp (aurora tours); both optional, demo mode uses neither
  let obs = null, kp = null;
  if (forecast.mode !== 'demo') {
    try { obs = (await getObservations({ sites })).regions; } catch { /* optional */ }
    try { const c = withKind(await loadConnectors(), 'aurora')[0]; if (c) kp = await memo('aurora', 30 * 60e3, () => c.aurora()); } catch { /* optional */ }
  }
  const ctx = { ...makeRisk({ forecast, tours, warnings, model: loadModel(), roads, alerts, obs, kp }), forecastMode: forecast.mode, tours };
  cache = { key, ctx };
  return ctx;
}
export const resetRiskContext = () => { cache = null; };
