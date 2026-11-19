// Official weather warnings in CAP 1.2 (Common Alerting Protocol), the international format the Icelandic Met
// Office (Veðurstofa Íslands) and MeteoAlarm publish yellow/orange/red warnings in.
//
//   WARNINGS_CAP_URL   a CAP feed: an Atom/RSS feed whose entries link to CAP documents (MeteoAlarm style),
//                      a single CAP <alert>, or a JSON list of CAP document URLs. Off until set.
//                      Candidates to confirm with the publisher (terms and exact URL), not yet verified here:
//                        Veðurstofa Íslands CAP service (see vedur.is → "Viðvaranir" → CAP / API)
//                        MeteoAlarm Iceland feed: https://feeds.meteoalarm.org/feeds/meteoalarm-legacy-atom-iceland
//
// Colour comes from the MeteoAlarm "awareness_level" parameter when present ("2; yellow; Moderate"),
// otherwise from CAP <severity>: Minor/Moderate → yellow, Severe → orange, Extreme → red.
import { getText } from '../lib/http.js';

const URL_ = () => process.env.WARNINGS_CAP_URL || '';
const MAX_DOCS = 40;

const tag = (xml, name) => { const m = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'i').exec(xml); return m ? decode(m[1].trim()) : ''; };
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'gi'))].map(m => m[1]);
const decode = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

const COLOURS = ['yellow', 'orange', 'red'];
function colourOf(info) {
  for (const p of tags(info, 'parameter')) {
    if (/awareness_level/i.test(tag(p, 'valueName'))) { const c = /(yellow|orange|red|green)/i.exec(tag(p, 'value')); if (c) return c[1].toLowerCase(); }
  }
  const sev = tag(info, 'severity').toLowerCase();
  return sev === 'extreme' ? 'red' : sev === 'severe' ? 'orange' : sev === 'moderate' || sev === 'minor' ? 'yellow' : null;
}
// CAP polygon: "lat,lon lat,lon …" (first point repeated at the end)
const parsePolygon = s => s.trim().split(/\s+/).map(p => p.split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite));

// One CAP <alert> document → one warning per <info> block, preferring English, then Icelandic, then the first.
export function parseCap(xml) {
  if (!/<(?:\w+:)?alert\b/i.test(xml)) return [];
  const status = tag(xml, 'status'), msgType = tag(xml, 'msgType');
  if (status && !/^actual$/i.test(status)) return [];            // skip Exercise / Test / Draft
  if (/^cancel$/i.test(msgType)) return [];
  const infos = tags(xml, 'info');
  const pick = infos.find(i => /^en/i.test(tag(i, 'language'))) || infos.find(i => /^is/i.test(tag(i, 'language'))) || infos[0];
  if (!pick) return [];
  const areas = tags(pick, 'area').map(a => ({ desc: tag(a, 'areaDesc'), polygons: tags(a, 'polygon').map(parsePolygon).filter(p => p.length >= 3) }));
  const colour = colourOf(pick);
  if (!colour || colour === 'green') return [];
  return [{
    id: tag(xml, 'identifier'), sent: tag(xml, 'sent') || null, msgType: msgType || 'Alert',
    colour, event: tag(pick, 'event'), headline: tag(pick, 'headline'), description: tag(pick, 'description').slice(0, 600),
    onset: tag(pick, 'onset') || tag(pick, 'effective') || null, expires: tag(pick, 'expires') || null,
    areaDesc: areas.map(a => a.desc).filter(Boolean).join(', '), polygons: areas.flatMap(a => a.polygons),
    web: tag(pick, 'web') || null,
  }];
}

// Feed → CAP document URLs (Atom <link href>, RSS <link>, or a JSON array of URLs / {url} objects)
export function capLinks(body) {
  const t = body.trim();
  if (t.startsWith('[') || t.startsWith('{')) {
    const j = JSON.parse(t); const list = Array.isArray(j) ? j : (j.alerts || j.items || j.data || []);
    return list.map(x => (typeof x === 'string' ? x : x.url || x.link || x.href)).filter(Boolean);
  }
  const atom = [...t.matchAll(/<link\b[^>]*href="([^"]+)"[^>]*>/gi)].map(m => decode(m[1])).filter(u => /cap|alert|xml/i.test(u) && !/rel="self"/.test(u));
  const rss = tags(t, 'item').map(i => tag(i, 'link')).filter(Boolean);
  return [...new Set([...atom, ...rss])];
}

export async function fetchWarnings(url = URL_()) {
  const body = await getText(url);
  if (/<(?:\w+:)?alert\b/i.test(body)) return parseCap(body);
  const links = capLinks(body).slice(0, MAX_DOCS);
  const docs = await Promise.allSettled(links.map(u => getText(new URL(u, url).toString())));
  const out = docs.flatMap(d => (d.status === 'fulfilled' ? parseCap(d.value) : []));
  // Updates supersede earlier versions of the same warning: keep the latest per identifier
  const byId = new Map(); for (const w of out) { const k = w.id || `${w.event}|${w.onset}|${w.areaDesc}`; const o = byId.get(k); if (!o || (w.sent || '') > (o.sent || '')) byId.set(k, w); }
  return [...byId.values()];
}

export default {
  id: 'warnings', label: 'Official weather warnings (CAP)', kinds: ['warnings'],
  license: 'Publisher terms (Veðurstofa Íslands / MeteoAlarm): confirm before commercial use',
  attribution: 'Warnings: Veðurstofa Íslands',
  configured: () => !!URL_(),
  warnings: () => fetchWarnings(),
  async ping() { const w = await fetchWarnings(); return `${w.length} active warning(s)`; },
};
export { COLOURS };
