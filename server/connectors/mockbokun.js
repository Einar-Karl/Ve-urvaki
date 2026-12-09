// Gervi-Bókun (test bookings). Same shape as the real Bókun connector, but the numbers are made up
// (deterministic per departure, 45–95 % full). Active only when test mode is on (admin → Prófun, or
// BOOKINGS_MOCK=1) and real Bókun keys are NOT set. The dashboard labels it as test data.
import { readTours } from '../lib/sites.js';
import { testModeOn, departuresOf, fakePax } from '../services/testdata.js';

export default {
  id: 'mockbokun',
  label: 'Gervi-Bókun (prófunargögn)',
  kinds: ['bookings'],
  license: 'Synthetic test data',
  attribution: 'Bookings: test data (not real)',
  test: true,
  configured() {
    if (process.env.BOKUN_ACCESS_KEY && process.env.BOKUN_SECRET_KEY) return false;
    return testModeOn();
  },
  async bookings({ tours, start, end }) {
    const from = Date.parse(start + 'T00:00:00Z'), to = Date.parse(end + 'T00:00:00Z') + 86400e3;
    const days = Math.round((to - from) / 86400e3);
    const departures = [];
    for (const tour of tours || readTours().tours) for (const iso of departuresOf(tour, { days, now: new Date(from) })) {
      departures.push({ tourId: tour.id, departure: iso, pax: fakePax(tour, iso), capacity: tour.capacity || null, soldOut: false });
    }
    return { departures, errors: [] };
  },
  async ping() {
    if (!this.configured()) throw Object.assign(new Error('test mode is off (admin → Prófun)'), { unconfigured: true });
    return 'test bookings generated locally';
  },
};

