// Observed (definitive / nowcast) planetary Kp from GFZ Potsdam, the official Kp producer. Open data, CC BY 4.0.
// Used for the aurora history ("were the northern lights likely visible on past nights?").
// Falls back to NOAA SWPC's observed Kp (last ~7 days) when GFZ is unreachable.
import { getJson } from '../lib/http.js';
import { num } from '../lib/time.js';
import { parseKp } from './noaa.js';

const GFZ = process.env.GFZ_KP_URL || 'https://kp.gfz-potsdam.de/app/json/';
const NOAA_OBS = process.env.NOAA_KP_OBS_URL || 'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';
const z = d => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');

// GFZ answers { datetime: [...], Kp: [...], status: [...] }; tolerate an array of objects too.
export function parseGfz(j) {
  if (j && Array.isArray(j.datetime)) {
    const kp = j.Kp || j.kp || [];
    return j.datetime.map((t, i) => ({ t: new Date(t).toISOString(), kp: num(kp[i]), status: (j.status || [])[i] || null })).filter(r => r.kp != null && !Number.isNaN(Date.parse(r.t)));
  }
  if (Array.isArray(j)) return j.map(r => ({ t: new Date(r.datetime || r.time || r.t).toISOString(), kp: num(r.Kp ?? r.kp), status: r.status || null })).filter(r => r.kp != null);
  return [];
}

export default {
  id: 'gfz',
  label: 'GFZ Potsdam · observed Kp',
  kinds: ['kphistory'],
  license: 'CC BY 4.0',
  attribution: 'Kp index: GFZ German Research Centre for Geosciences',
  configured: () => true,
  async kphistory({ start, end }) {
    try {
      const q = new URLSearchParams({ start: z(start), end: z(end), index: 'Kp' });
      const rows = parseGfz(await getJson(`${GFZ}?${q}`, { timeout: 15000 }));
      if (rows.length) return { source: 'gfz', rows };
      throw new Error('GFZ returned no Kp values');
    } catch (e) {
      const rows = parseKp(await getJson(NOAA_OBS)).filter(r => Date.parse(r.t) >= Date.parse(start) && Date.parse(r.t) <= Date.parse(end));
      if (!rows.length) throw e;
      return { source: 'noaa-observed', rows, note: `GFZ unavailable (${e.message}); NOAA covers only the last ~7 days` };
    }
  },
  async ping() {
    const end = new Date(), start = new Date(end.getTime() - 3 * 86400e3);
    const r = await this.kphistory({ start, end });
    return `${r.rows.length} Kp values (${r.source})`;
  },
};
