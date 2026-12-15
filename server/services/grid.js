// A coarse forecast grid over Iceland for the map's wind layer: one Open-Meteo multi-location request
// (best-match model), cached 30 minutes. ~100 points × 72 h × 6 values (wind, gust, direction, temperature, precipitation, cloud) keeps the payload small.
import { memo } from '../lib/cache.js';
import { getJson } from '../lib/http.js';
import { round, utcMidnight, hourKeys } from '../lib/time.js';
import { PLACES } from './places.js';
const placeList = () => PLACES.map(([name, lat, lon, tier]) => ({ name, lat, lon, tier }));

export const GRID = { latMin: 63.4, latMax: 66.6, lonMin: -24.5, lonMax: -13.5, dLat: 0.4, dLon: 1.0 };
export function gridPoints(g = GRID) {
  const pts = [];
  for (let lat = g.latMin; lat <= g.latMax + 1e-9; lat += g.dLat) for (let lon = g.lonMin; lon <= g.lonMax + 1e-9; lon += g.dLon) pts.push([round(lat, 2), round(lon, 2)]);
  return pts;
}

export async function getGrid({ now = new Date(), hours = 72, mode = process.env.DATA_MODE || 'auto' } = {}) {
  if (mode === 'demo') return { mode: 'demo', points: [], places: placeList(), hours: 0 };
  const start = utcMidnight(now), keys = hourKeys(start, hours), grid = gridPoints(), pts = [...grid, ...PLACES.map(p => [p[1], p[2]])];
  try {
    return await memo(`grid:${keys[0]}:${hours}`, (process.env.OPENMETEO_API_KEY ? 30 : 120) * 60e3, async () => {
      const key = process.env.OPENMETEO_API_KEY;
      const q = new URLSearchParams({ latitude: pts.map(p => p[0]).join(','), longitude: pts.map(p => p[1]).join(','), hourly: 'wind_gusts_10m,wind_speed_10m,wind_direction_10m,temperature_2m,precipitation,cloud_cover,weather_code,cloud_cover_low,cloud_cover_mid,cloud_cover_high', wind_speed_unit: 'ms', timezone: 'GMT', forecast_days: String(Math.ceil(hours / 24) + 1), ...(key ? { apikey: key } : {}) });
      const j = await getJson(`https://${key ? 'customer-' : ''}api.open-meteo.com/v1/forecast?${q}`, { timeout: 20000 });
      const list = Array.isArray(j) ? j : [j];
      const points = list.map((loc, i) => {
        const h = loc.hourly || {}, idx = new Map((h.time || []).map((t, k) => [t.slice(0, 13), k]));
        const pick = (arr, k) => (idx.has(k) && arr ? round(arr[idx.get(k)]) : null);
        return { lat: pts[i][0], lon: pts[i][1], g: keys.map(k => pick(h.wind_gusts_10m, k)), w: keys.map(k => pick(h.wind_speed_10m, k)), dir: keys.map(k => pick(h.wind_direction_10m, k)), t: keys.map(k => pick(h.temperature_2m, k)), p: keys.map(k => pick(h.precipitation, k)), c: keys.map(k => pick(h.cloud_cover, k)), wc: keys.map(k => pick(h.weather_code, k)), cl: keys.map(k => pick(h.cloud_cover_low, k)), cm: keys.map(k => pick(h.cloud_cover_mid, k)), ch: keys.map(k => pick(h.cloud_cover_high, k)) };
      });
      const places = points.slice(grid.length).map((p, i) => ({ ...p, name: PLACES[i][0], tier: PLACES[i][3] }));
      return { mode: 'live', start: start.toISOString(), hours, source: 'openmeteo', attribution: 'Weather data by Open-Meteo.com', points: points.slice(0, grid.length).map(({ cl, cm, ch, wc, ...p }) => p), places };
    });
  } catch (e) {
    return { mode: 'unavailable', error: e.message, points: [], places: placeList(), hours: 0 };
  }
}
