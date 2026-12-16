// What each step of the guest phone flow is connected to right now, for the simulation's flow diagram.
// Only states and names, never keys or contact details.
import { loadConnectors } from '../registry.js';
import { mode } from './messaging.js';
import { getPolicy } from './policy.js';
import { listSubscriptions } from './webhooks.js';
import { testModeOn } from './testdata.js';
import { dbEnabled } from '../lib/store.js';

export async function flowStatus() {
  const list = await loadConnectors();
  const on = id => { const c = list.find(x => x.id === id); try { return !!(c && (!c.configured || c.configured())); } catch { return false; } };
  const bokun = on('bokun'), bokunTest = /bokuntest/.test(process.env.BOKUN_BASE || '');
  const subs = listSubscriptions().filter(s => s.active !== false);
  const auto = getPolicy().autoApprove || {};
  return {
    messaging: mode(),                                   // 'live' | 'dry-run'
    sms: on('twilio') ? 'connected' : 'missing',
    email: on('resend') ? 'connected' : 'missing',
    bookings: bokun ? (bokunTest ? 'bokun-test' : 'bokun') : testModeOn() ? 'mock' : 'none',
    bokunWriteBack: false,                               // moving bookings / vouchers / refunds is done by a person
    webhooks: subs.length,
    autoApprove: Object.keys(auto).filter(k => auto[k]),
    storage: dbEnabled() ? 'database' : 'files',
  };
}
