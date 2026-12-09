// Test lab: fake Bókun bookings, fake guests and a one-click run of the guest flow, so the whole
// rebooking process can be tried before Arctic Adventures hands over real Bókun keys.
//
// SAFETY
// - Fake guests carry source "test-fake" and use example.com addresses and +354 69x numbers.
//   messaging.deliver() never sends to them, even when MESSAGING_MODE=live.
// - The person testing ("you") is source "test-you". In dry-run nothing is sent to them either: the
//   message appears in the admin "Sýndarsími" (virtual phone). In live mode it goes to their own phone/email.
// - Everything here is removed with clearTestData().
import { col } from '../lib/store.js';
import { readTours } from '../lib/sites.js';
import { upsertGuests, listGuests, eraseBooking } from './guests.js';
import { upcomingDepartures } from './departures.js';
import * as cases from './cases.js';

const flag = () => col('testmode');
export const testModeOn = () => process.env.BOOKINGS_MOCK === '1' || !!(flag().get('on') || {}).enabled;
export function setTestMode(enabled) { flag().put({ id: 'on', enabled: !!enabled, at: new Date().toISOString() }); }

// Deterministic 0..1 from a string (same departure → same fake numbers on every server instance).
export function hash01(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 10000) / 10000;
}

// Booked pax per departure, 45–95 % of capacity.
export function fakePax(tour, iso) {
  const cap = tour.capacity || 20;
  return Math.min(cap, Math.round(cap * (0.45 + 0.5 * hash01(`${tour.id}|${iso}`))));
}

export function departuresOf(tour, { days = 4, now = new Date() } = {}) {
  const day0 = new Date(now); day0.setUTCHours(0, 0, 0, 0);
  const out = [];
  for (let d = 0; d < days; d++) for (const hhmm of tour.departures || []) {
    const [hh, mm] = String(hhmm).split(':').map(x => parseInt(x, 10) || 0);
    out.push(new Date(day0.getTime() + d * 86400e3 + (hh * 60 + mm) * 60e3).toISOString());
  }
  return out;
}

const FIRST = ['Anna', 'Lukas', 'Emma', 'Noah', 'Sofia', 'James', 'Mia', 'Oliver', 'Lea', 'Jón', 'Sigrún', 'Chen', 'Yuki', 'Marta', 'Pierre', 'Olivia'];
const LAST = ['Schmidt', 'Müller', 'Smith', 'Jónsdóttir', 'Garcia', 'Rossi', 'Dubois', 'Tanaka', 'Wang', 'Brown', 'Nielsen', 'Kowalski'];
const LANGS = ['en', 'en', 'en', 'de', 'is'];

// Fake guests for one departure (2–5 bookings). Contact details are deliberately not real.
export function fakeGuests(tour, iso) {
  const n = 2 + Math.floor(hash01(`n|${tour.id}|${iso}`) * 4);
  const day = iso.slice(5, 10).replace('-', ''), hh = iso.slice(11, 13);
  const out = [];
  for (let i = 0; i < n; i++) {
    const r = k => hash01(`${k}|${tour.id}|${iso}|${i}`);
    const first = FIRST[Math.floor(r('f') * FIRST.length)], last = LAST[Math.floor(r('l') * LAST.length)];
    const pax = 1 + Math.floor(r('p') * 4);
    out.push({
      ref: `TEST-${tour.id}-${day}${hh}-${i + 1}`, tourId: tour.id, departure: iso, pax, name: `${first} ${last}`,
      email: `${first}.${last}`.toLowerCase().normalize('NFD').replace(/[^\w.]/g, '') + '@example.com',
      phone: `+35469${String(Math.floor(r('t') * 1e5)).padStart(5, '0')}`, lang: LANGS[Math.floor(r('g') * LANGS.length)],
      paidISK: pax * (tour.priceISK || 15000), source: 'test-fake',
    });
  }
  return out;
}

export function seedTestData({ days = 3, now = new Date() } = {}) {
  setTestMode(true);
  const list = [];
  for (const t of readTours().tours) for (const iso of departuresOf(t, { days, now })) {
    if (Date.parse(iso) < now.getTime() - 3600e3) continue;
    list.push(...fakeGuests(t, iso));
  }
  const r = list.length ? upsertGuests(list) : { ok: true, accepted: 0 };
  if (!r.ok) throw new Error('could not create test guests: ' + JSON.stringify(r.errors.slice(0, 3)));
  return { guests: r.accepted, departures: new Set(list.map(g => `${g.tourId}|${g.departure}`)).size };
}

export function testGuests() { return listGuests().filter(g => g.source === 'test-fake' || g.source === 'test-you'); }

export function clearTestData() {
  const refs = [...new Set(testGuests().map(g => g.ref))];
  let n = 0; for (const ref of refs) n += eraseBooking(ref).guests;
  setTestMode(false);
  return { guests: n, bookings: refs.length };
}

export function testStatus() {
  const g = testGuests();
  return { enabled: testModeOn(), envForced: process.env.BOOKINGS_MOCK === '1', fakeGuests: g.filter(x => x.source === 'test-fake').length, you: g.filter(x => x.source === 'test-you').length };
}

// Run the whole flow for the person testing: put them on the riskiest upcoming departure (or the one they
// pick), prepare a warning or cancellation and "send" it. Returns the guest link to open.
export async function runTestFlow({ name, phone, email, lang = 'is', kind = 'warning', tourId, departure, who = 'admin', now = new Date() } = {}) {
  if (!phone && !email) throw new Error('give a phone number or email for the test guest (only used for this test)');
  if (!['warning', 'cancelled'].includes(kind)) throw new Error('kind must be warning or cancelled');
  if (!testStatus().fakeGuests) seedTestData({ now });
  let dep;
  if (tourId != null && departure) dep = { tourId: /^\d+$/.test(String(tourId)) ? +tourId : tourId, departure: new Date(departure).toISOString() };
  else {
    const { departures } = await upcomingDepartures({ days: 3 });
    const soon = departures.filter(d => Date.parse(d.departure) > now.getTime() + 2 * 3600e3);
    dep = soon[0] || departures[0];
    if (!dep) throw new Error('no upcoming departures: add tours with departure times first');
  }
  const ref = `TEST-YOU-${Date.now().toString(36).toUpperCase()}`;
  const r = upsertGuests([{ ref, tourId: dep.tourId, departure: dep.departure, pax: 2, name: name || 'Prófun Prófsdóttir', phone, email, lang, source: 'test-you' }]);
  if (!r.ok) throw new Error(r.errors.map(e => e.error).join('; '));
  const { getRiskContext } = await import('./riskctx.js');
  let ctx = null; try { ctx = await getRiskContext(); } catch { /* risk is optional for the test */ }
  const prep = cases.prepareCases({ tourId: dep.tourId, departure: dep.departure, kind, who, ctx });
  const mine = [...prep.created, ...prep.existing].find(c => c.ref === ref);
  if (!mine) throw new Error('could not create the test case');
  const messages = await cases.sendCase(mine.id, who);
  const tour = readTours().tours.find(t => String(t.id) === String(dep.tourId));
  const { guestLink } = await import('./messaging.js');
  return { ref, caseId: mine.id, link: guestLink(mine.token), path: `/g/${mine.token}`, tourName: tour ? tour.name : String(dep.tourId), departure: dep.departure, kind,
    otherGuestsPrepared: prep.created.length - 1, messages: messages.map(m => ({ id: m.id, channel: m.channel, to: m.to, status: m.status, text: m.text, subject: m.subject, error: m.error || null })) };
}
