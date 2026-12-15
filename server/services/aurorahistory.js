// "Were the northern lights likely visible on past nights?" per aurora tour location.
// Combines three things for every dark hour of every night: darkness (sun below civil twilight, computed),
// observed Kp (GFZ Potsdam, NOAA fallback) and cloud cover at the site (Open-Meteo forecast archive).
// It is an ESTIMATE of viewing conditions, not a sighting record: ground truth comes from guides answering
// "Sáust norðurljós?" when they log an aurora tour (outcome records with `aurora: yes|faint|no`).
import { memo } from '../lib/cache.js';
import { utcMidnight } from '../lib/time.js';
import { sunTimes } from '../lib/sun.js';
import { loadConnectors, withKind } from '../registry.js';
import { read } from './ingest.js';
import { hash01 } from './testdata.js';

export const CLEAR = 40, PART = 65, KP_GOOD = 2, KP_SOME = 1.33;   // cloud %, Kp
const ymd = d => new Date(d).toISOString().slice(0, 10);
const hk = ms => new Date(ms).toISOString().slice(0, 13);

// Dark hours of the night that starts on the evening of `day` (UTC midnight ms), 12:00 → 12:00 next day.
export function darkHours(lat, lon, day) {
  const out = [];
  for (let ms = day + 12 * 3600e3; ms < day + 36 * 3600e3; ms += 3600e3) {
    const s = sunTimes(lat, lon, ms + 1800e3);
    const mid = ms + 1800e3, dark = s.dusk != null && s.dawn != null ? (mid > s.dusk || mid < s.dawn) : s.polar === 'night';
    if (dark) out.push(ms);
  }
  return out;
}

const kpAt = (rows, ms) => { let best = null, bd = 1e15; for (const r of rows) { const t = Date.parse(r.t), d = ms >= t ? ms - t : 1e15; if (d < bd && d < 3 * 3600e3) { bd = d; best = r; } } return best ? best.kp : null; };

// Classify one night from its dark hours [{ms, c, kp}].
export function classifyNight(hours) {
  if (!hours.length) return { status: 'light', darkHours: 0 };
  const known = hours.filter(h => h.c != null && h.kp != null);
  if (!known.length) return { status: 'unknown', darkHours: hours.length };
  const good = known.filter(h => h.c <= CLEAR && h.kp >= KP_GOOD).length;
  const maybe = known.filter(h => (h.c <= PART && h.kp >= KP_GOOD) || (h.c <= CLEAR && h.kp >= KP_SOME)).length;
  const clear = known.filter(h => h.c <= CLEAR).length;
  const best = known.slice().sort((a, b) => (b.kp - b.c / 25) - (a.kp - a.c / 25))[0];
  const status = good >= 2 ? 'good' : good === 1 || maybe >= 2 ? 'maybe' : clear >= 2 ? 'weak' : 'cloudy';
  return { status, darkHours: hours.length, goodHours: good, clearHours: clear,
    minCloud: Math.min(...known.map(h => h.c)), maxKp: Math.max(...known.map(h => h.kp)),
    best: best ? { at: new Date(best.ms).toISOString(), c: best.c, kp: best.kp } : null };
}

// Last recorded decision per departure (append-only log: later records win), aurora tours only.
function decisionsByNight(tourIds) {
  const last = new Map();
  for (const r of read('outcomes', 1e6)) {
    const id = String(r.tourId ?? r.tour);
    if (!tourIds.has(id) || Number.isNaN(Date.parse(r.departure))) continue;
    last.set(`${id}|${new Date(r.departure).toISOString()}`, r);
  }
  const out = {};
  for (const r of last.values()) {
    const dep = Date.parse(r.departure), night = ymd(dep - 12 * 3600e3);   // a 01:00 departure belongs to the night before
    const k = `${r.tourId ?? r.tour}|${night}`;
    (out[k] ||= []).push({ departure: new Date(dep).toISOString(), outcome: r.outcome, aurora: r.aurora || null, mode: r.mode || null });
  }
  return out;
}

function demoNights(tours, days, end) {
  return tours.map(t => ({ tourId: t.id, name: t.name, lat: t.lat, lon: t.lon, nights: Array.from({ length: days }, (_, i) => {
    const day = end - (days - 1 - i) * 86400e3, hrs = darkHours(t.lat, t.lon, day);
    const c0 = hash01(`c${ymd(day)}${t.region}`) * 100, kp0 = hash01(`k${ymd(day)}`) * 4.5;
    return { night: ymd(day), ...classifyNight(hrs.map((ms, j) => ({ ms, c: Math.round(Math.min(100, Math.max(0, c0 + 25 * Math.sin(j / 2)))), kp: Math.round((kp0 + 0.6 * Math.sin(j / 3)) * 3) / 3 }))) };
  }) }));
}

// A season is a northern-lights winter: 1 September of `season` to 15 April the year after.
export function seasonRange(season, now = new Date()) {
  const start = Date.UTC(season, 8, 1), lastFull = utcMidnight(now).getTime() - 6 * 86400e3;   // ERA5 lags ~5 days
  const end = Math.min(Date.UTC(season + 1, 3, 15), lastFull);
  if (end < start) throw new Error(`winter ${season}–${season + 1} has no archived nights yet`);
  return { start, end, days: Math.round((end - start) / 86400e3) + 1 };
}
export const latestSeasons = (now = new Date(), n = 3) => {
  const y = now.getUTCFullYear(), cur = now.getUTCMonth() >= 8 ? y : y - 1;   // the winter that started most recently
  return Array.from({ length: n }, (_, i) => cur - i);                        // this winter (so far) and past winters, newest first
};

export async function getAuroraHistory({ days = 60, season = null, now = new Date(), tours = [], mode = process.env.DATA_MODE || 'auto' } = {}) {
  let start, end;
  if (season != null) { season = Math.round(+season); ({ start, end, days } = seasonRange(season, now)); }
  else { days = Math.min(92, Math.max(7, Math.round(days) || 60)); end = utcMidnight(now).getTime() - 86400e3; start = end - (days - 1) * 86400e3; }
  const aur = tours.filter(t => t.type === 'aurora' && typeof t.lat === 'number' && typeof t.lon === 'number');
  const decisions = decisionsByNight(new Set(aur.map(t => String(t.id))));
  const attach = list => list.map(s => ({ ...s, nights: s.nights.map(n => ({ ...n, decisions: decisions[`${s.tourId}|${n.night}`] || [] })) }));
  const summary = list => {
    const all = list.flatMap(s => s.nights);
    const cnt = k => all.filter(n => n.status === k).length;
    const dec = all.flatMap(n => n.decisions.map(d => ({ ...d, status: n.status })));
    return { nights: all.length, good: cnt('good'), maybe: cnt('maybe'), weak: cnt('weak'), cloudy: cnt('cloudy'),
      cancelledOnGood: dec.filter(d => d.outcome === 'cancelled' && d.status === 'good').length,
      ranOnCloudy: dec.filter(d => d.outcome === 'ran' && d.status === 'cloudy').length,
      reported: dec.filter(d => d.aurora).length, seen: dec.filter(d => d.aurora === 'yes' || d.aurora === 'faint').length };
  };
  const base = { days, season, start: ymd(start), end: ymd(end), seasons: latestSeasons(now), thresholds: { clearCloud: CLEAR, partCloud: PART, kpGood: KP_GOOD, kpSome: KP_SOME } };
  if (!aur.length) return { ...base, mode, sites: [], summary: summary([]), note: 'No aurora tours with a location' };
  if (mode === 'demo') { const sites = attach(demoNights(aur, days, end)); return { ...base, mode: 'demo', sites, summary: summary(sites) }; }

  const raw = await memo(`aurorahist:${ymd(start)}:${ymd(end)}:${aur.map(t => `${t.id}@${t.lat},${t.lon}`).join('|')}`, (season != null ? 24 : 3) * 3600e3, async () => {
    const list = await loadConnectors();
    const kc = withKind(list, 'kphistory')[0], cc = withKind(list, season != null ? 'archivecloud' : 'pastcloud')[0];
    if (!kc || !cc) throw new Error(`aurora history needs a "kphistory" and a "${season != null ? 'archivecloud' : 'pastcloud'}" connector`);
    const sites = Object.fromEntries(aur.map(t => [`tour:${t.id}`, { lat: t.lat, lon: t.lon }]));
    const cloudReq = season != null ? cc.archivecloud({ sites, start: ymd(start), end: ymd(end + 86400e3) }) : cc.pastcloud({ sites, days: days + 1 });
    const [kp, cloud] = await Promise.all([kc.kphistory({ start: new Date(start - 3 * 3600e3), end: new Date(end + 36 * 3600e3) }), cloudReq]);
    const out = aur.map(t => {
      const cl = cloud[`tour:${t.id}`] || {};
      return { tourId: t.id, name: t.name, lat: t.lat, lon: t.lon, nights: Array.from({ length: days }, (_, i) => {
        const day = start + i * 86400e3;
        const hrs = darkHours(t.lat, t.lon, day).filter(ms => ms < now.getTime()).map(ms => ({ ms, c: cl[hk(ms)] ? cl[hk(ms)].c : null, kp: kpAt(kp.rows, ms) }));
        return { night: ymd(day), ...classifyNight(hrs) };
      }) };
    });
    return { out, kpSource: kp.source, kpNote: kp.note || null };
  });
  const sitesOut = attach(raw.out);   // decisions are attached fresh on every call, only the weather is cached
  return { ...base, mode: 'live', kpSource: raw.kpSource, kpNote: raw.kpNote, cloudSource: season != null ? 'era5' : 'openmeteo-past', attribution: `Kp: GFZ Potsdam (CC BY 4.0) / NOAA SWPC · Cloud: ${season != null ? 'ERA5 (Copernicus) via Open-Meteo' : 'Open-Meteo'}`, sites: sitesOut, summary: summary(sitesOut) };
}
