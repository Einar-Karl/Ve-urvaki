// Server side of src/sun.js: runs the same file in a sandbox so dashboard and API agree to the minute.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
const ctx = vm.createContext({ Math });
vm.runInContext(readFileSync(new URL('../../src/sun.js', import.meta.url), 'utf8'), ctx);
export const sunTimes = (lat, lon, ms) => ({ ...ctx.sunTimes(lat, lon, ms) });
export const lightDuring = (lat, lon, from, to) => ({ ...ctx.lightDuring(lat, lon, from, to) });
const iso = x => (x == null ? null : new Date(x).toISOString());
export function daylight(lat, lon, ms) {
  const s = sunTimes(lat, lon, ms);
  return { sunrise: iso(s.rise), sunset: iso(s.set), civilDawn: iso(s.dawn), civilDusk: iso(s.dusk), polar: s.polar,
    daylightHours: s.rise != null ? Math.round((s.set - s.rise) / 36e5 * 10) / 10 : s.polar === 'day' ? 24 : 0 };
}
