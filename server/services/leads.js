// "Book a demo" requests from the public landing page (/kynning). Personal data: name, email, phone, company.
// Stored only in the app's own store, shown to admins, erasable one by one.
import { col } from '../lib/store.js';
import { newId } from '../lib/tokens.js';
import { loadConnectors, withKind } from '../registry.js';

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
export async function addLead(b, { now = new Date() } = {}) {
  const err = validateLead(b); if (err) throw Object.assign(new Error(err), { code: 400 });
  const rec = { id: newId('ld_'), at: now.toISOString(), name: clip(b.name, 120), email: clip(b.email, 200), phone: clip(b.phone, 40),
    company: clip(b.company, 160), role: clip(b.role, 40), message: clip(b.message, 2000), lang: b.lang === 'en' ? 'en' : 'is' };
  leads().put(rec);
  rec.notify = await notifyLead(rec); leads().put(rec);
  return { ok: true };
}

// Who hears about a new request: LEAD_NOTIFY_EMAIL, else ADMIN_USER when that is an email address.
// Sent through the email connector (Resend) whenever one is configured. This goes to the team itself,
// never to a guest, so it does not wait for MESSAGING_MODE=live. A failed send never loses the lead.
const isEmail = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v || '');
export function leadNotifyTo() {
  const v = (process.env.LEAD_NOTIFY_EMAIL || '').trim(); if (v) return isEmail(v) ? v : null;
  const a = (process.env.ADMIN_USER || '').trim(); return isEmail(a) ? a : null;
}
const ROLES = { operator: 'Ferðaþjónustufyrirtæki', ops: 'Rekstur / vaktstjórn', guide: 'Leiðsögumaður', investor: 'Fjárfestir', other: 'Annað' };
export function leadEmail(l) {
  const rows = [['Nafn', l.name], ['Fyrirtæki', l.company], ['Hlutverk', ROLES[l.role] || l.role], ['Netfang', l.email], ['Sími', l.phone], ['Tungumál', l.lang], ['Skilaboð', l.message]].filter(r => r[1]);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return {
    subject: `Ný beiðni um kynningu: ${l.name}${l.company ? ` (${l.company})` : ''}`,
    text: `Ný beiðni um kynningu á Veðurvaka.\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nSvaraðu þessum pósti til að svara beint.`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#10202a"><p>Ný beiðni um kynningu á Veðurvaka.</p><table cellpadding="6" style="border-collapse:collapse">${rows.map(([k, v]) => `<tr><td style="color:#5a6b74;vertical-align:top">${esc(k)}</td><td style="white-space:pre-wrap">${esc(v)}</td></tr>`).join('')}</table><p style="color:#5a6b74">Svaraðu þessum pósti til að svara beint.</p></div>`,
  };
}
async function notifyLead(l) {
  const to = leadNotifyTo(); if (!to) return { status: 'off', note: 'no LEAD_NOTIFY_EMAIL' };
  const provider = withKind(await loadConnectors(), 'email').find(p => p.configured());
  if (!provider) return { status: 'off', note: 'no email provider configured' };
  try { await provider.email({ to, ...leadEmail(l), replyTo: l.email }); return { status: 'sent', at: new Date().toISOString() }; }
  catch (e) { return { status: 'failed', error: String(e.message).slice(0, 200) }; }
}
export const listLeads = () => leads().all().sort((a, b) => b.at.localeCompare(a.at));
export const removeLead = id => leads().remove(id);
