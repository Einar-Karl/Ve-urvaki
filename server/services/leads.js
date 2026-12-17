// "Book a demo" requests from the public landing page (/kynning). Personal data: name, email, phone, company.
// Stored only in the app's own store, shown to admins, erasable one by one.
import { col } from '../lib/store.js';
import { newId } from '../lib/tokens.js';

const leads = () => col('leads');
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n);

export function validateLead(b) {
  if (!b || typeof b !== 'object') return 'invalid request';
  if (b.website) return 'spam';                                   // honeypot field, hidden from people
  const name = clip(b.name, 120), email = clip(b.email, 200);
  if (!name) return 'name is required';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return 'a valid email is required';
  return null;
}
export function addLead(b, { now = new Date() } = {}) {
  const err = validateLead(b); if (err) throw Object.assign(new Error(err), { code: 400 });
  const rec = { id: newId('ld_'), at: now.toISOString(), name: clip(b.name, 120), email: clip(b.email, 200), phone: clip(b.phone, 40),
    company: clip(b.company, 160), role: clip(b.role, 40), message: clip(b.message, 2000), lang: b.lang === 'en' ? 'en' : 'is' };
  leads().put(rec); return { ok: true };
}
export const listLeads = () => leads().all().sort((a, b) => b.at.localeCompare(a.at));
export const removeLead = id => leads().remove(id);
