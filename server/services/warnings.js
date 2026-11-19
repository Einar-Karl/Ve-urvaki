// Active official warnings, matched to tours by point-in-polygon on each tour's meeting point.
// A warning without polygons is listed but not attached to any tour (its area name is shown instead).
import { memo } from '../lib/cache.js';
import { loadConnectors, withKind } from '../registry.js';

export function inPolygon([lat, lon], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [yi, xi] = poly[i], [yj, xj] = poly[j];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function matchTours(alerts, tours) {
  const byTour = {};
  for (const t of tours) {
    if (!Number.isFinite(t.lat) || !Number.isFinite(t.lon)) continue;
    const hit = alerts.filter(a => a.polygons.some(p => inPolygon([t.lat, t.lon], p)));
    if (hit.length) byTour[t.id] = hit.map(a => ({ id: a.id, colour: a.colour, event: a.event, headline: a.headline, onset: a.onset, expires: a.expires, areaDesc: a.areaDesc }));
  }
  return byTour;
}

export async function getWarnings({ tours = [], now = Date.now() } = {}) {
  const c = withKind(await loadConnectors(), 'warnings').find(x => !x.configured || x.configured());
  if (!c) return { configured: false, alerts: [], byTour: {} };
  const all = await memo(`warnings:${c.id}`, 10 * 60e3, () => c.warnings());
  const alerts = all.filter(a => !a.expires || Date.parse(a.expires) > now);
  return { configured: true, source: c.id, attribution: c.attribution, updated: new Date(now).toISOString(),
    alerts: alerts.map(({ polygons, ...a }) => ({ ...a, hasArea: polygons.length > 0, polygons })), byTour: matchTours(alerts, tours) };
}
