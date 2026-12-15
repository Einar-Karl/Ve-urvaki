// Veðurstofa Íslands aurora forecast page (en.vedur.is/weather/forecasts/aurora/): the forecaster's auroral
// activity index (0–9) for each night, sunset / darkness / sunrise and moon for Reykjavík, and the HARMONIE
// cloud-cover map images (low+mid, low, mid, high, composite) for every forecast hour.
// The page embeds this as JavaScript (VI.data.aurora.idx and VI.imgConf); we read it, never the images' pixels.
import { getText } from '../lib/http.js';

const BASE = process.env.IMO_AURORA_URL || 'https://en.vedur.is/weather/forecasts/aurora/';
const ORIGIN = new URL(BASE).origin;
export const ACT_LABELS = ['Lágmark', 'Róleg', 'Lítil', 'Miðlungs', 'Virk', 'Mikil', 'Mjög mikil', 'Öflug', 'Mjög öflug', 'Einstök'];
const pad = n => String(n).padStart(2, '0');

// new Date(2026,12-1,15,13,0) in the page is Icelandic local time = UTC.
const jsDate = s => { const m = s.match(/new Date\(\s*(\d+)\s*,\s*(\d+)\s*(-\s*1)?\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/); return m ? new Date(Date.UTC(+m[1], +m[2] - (m[3] ? 1 : 0), +m[4], +m[5], +m[6])).toISOString() : null; };

export function parseImoAurora(html) {
  const days = {};
  const idx = html.match(/VI\.data\.aurora\.idx\s*=\s*\{([\s\S]*?)\}\s*\}\s*\n/);
  const block = idx ? idx[1] + '}' : '';
  for (const m of block.matchAll(/(\d{6}):\s*\{\s*act:\s*(-?\d+),\s*sun:\s*\[([^\]]*)\],\s*moon:\s*\[([^\]]*)\]/g)) {
    const [yy, mm, dd] = [m[1].slice(0, 2), m[1].slice(2, 4), m[1].slice(4, 6)];
    const sun = m[3].split(',').map(x => x.trim().replace(/^'|'$/g, '')), moon = m[4].split(',').map(x => x.trim().replace(/^'|'$/g, ''));
    const act = +m[2];
    days[`20${yy}-${mm}-${dd}`] = {
      act: act >= 0 && act <= 9 ? act : null, actLabel: act >= 0 && act <= 9 ? ACT_LABELS[act] : null,
      sun: sun[0] === 's0' ? { sunset: sun[1] || null, sunrise: sun[2] || null, darkFrom: sun[3] || null, darkTo: sun[4] || null } : sun[0] === 's1' ? { sunset: sun[1] || null, sunrise: sun[2] || null, noDark: true } : null,
      moon: { phase: moon[0] != null && moon[0] !== '' ? +moon[0] : null, kind: moon[1] || null, a: moon[2] || null, b: moon[3] || null },
    };
  }
  const layers = [];
  for (const m of html.matchAll(/VI\.imgConf\[(\d+)\]\s*=\s*\{([\s\S]*?)\};/g)) {
    const body = m[2], title = (body.match(/'title'\s*:\s*'([^']*)'/) || [])[1], key = (body.match(/'url'\s*:\s*'([^']*)'/) || [])[1];
    const frames = [];
    for (const f of body.matchAll(/'(\d+)'\s*:\s*'([^']+\.(?:png|jpg|gif))'\s*,\s*'tag\1'\s*:\s*(new Date\([^)]*\))/g)) frames.push({ url: ORIGIN + f[2], t: jsDate(f[3]) });
    if (frames.length) layers.push({ key, title, frames });
  }
  return { days, layers };
}

// Moon text in Icelandic (from the page's own codes t0..t5).
export function moonText(m) {
  if (!m || !m.kind) return null;
  return { t0: 'Tungl sést ekki', t1: 'Tungl á lofti alla nóttina', t2: `Tungl kemur upp ${m.a}`, t3: `Tungl sest ${m.a}`, t4: `Tungl kemur upp ${m.a} og sest ${m.b}`, t5: `Tungl sest ${m.a} og kemur aftur upp ${m.b}` }[m.kind] || null;
}

export default {
  id: 'imo-aurora',
  label: 'Veðurstofa Íslands · norðurljósaspá og skýjakort',
  kinds: ['auroraimo'],
  license: 'Veðurstofa Íslands, birt með tilvísun (sjá skilmála á vedur.is)',
  attribution: 'Norðurljósaspá og skýjakort: Veðurstofa Íslands',
  configured: () => true,
  async auroraimo() { const r = parseImoAurora(await getText(BASE, { timeout: 15000 })); if (!Object.keys(r.days).length && !r.layers.length) throw new Error('aurora page format not recognised'); return r; },
  async ping() { const r = await this.auroraimo(); return `${Object.keys(r.days).length} days of activity, ${r.layers.length} cloud layers × ${r.layers[0] ? r.layers[0].frames.length : 0} hours`; },
};
