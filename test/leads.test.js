// Demo requests from the landing page: stored, and an email goes to the team when a provider is set up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tmp = mkdtempSync(join(tmpdir(), 'vvlead-'));
mkdirSync(`${tmp}/conn`);
writeFileSync(`${tmp}/conn/fakemail.js`, `export default { id: 'fakemail', label: 'fake', kinds: ['email'],
  configured: () => !!process.env.FAKEMAIL_ON,
  async email(m) { if (process.env.FAKEMAIL_FAIL) throw new Error('boom'); (globalThis.SENT ||= []).push(m); return { providerId: 'x' }; } };`);
Object.assign(process.env, { STORE_DIR: `${tmp}/store/`, SETTINGS_FILE: `${tmp}/settings.json`, CONNECTORS_DIR: `${tmp}/conn` });
delete process.env.RESEND_API_KEY; delete process.env.LEAD_NOTIFY_EMAIL; delete process.env.ADMIN_USER; delete process.env.MESSAGING_MODE;

const { addLead, listLeads, leadNotifyTo, leadEmail } = await import('../server/services/leads.js');
const lead = { name: 'Anna <b>', email: 'anna@example.com', company: 'Test ehf.', role: 'operator', message: 'Halló\nþarna' };

test('leads: no recipient or no provider → stored, no email', async () => {
  globalThis.SENT = [];
  await addLead(lead);
  assert.equal(listLeads()[0].notify.status, 'off');
  process.env.LEAD_NOTIFY_EMAIL = 'team@example.com';
  await addLead(lead);
  assert.equal(listLeads()[0].notify.note, 'no email provider configured');
  assert.equal(globalThis.SENT.length, 0);
});

test('leads: email to the team, reply-to the requester, sent even in dry-run', async () => {
  process.env.FAKEMAIL_ON = '1'; process.env.LEAD_NOTIFY_EMAIL = 'team@example.com'; globalThis.SENT = [];
  await addLead(lead);
  const m = globalThis.SENT[0];
  assert.equal(m.to, 'team@example.com'); assert.equal(m.replyTo, 'anna@example.com');
  assert.match(m.subject, /Anna <b> \(Test ehf\.\)/); assert.match(m.text, /Ferðaþjónustufyrirtæki/);
  assert.doesNotMatch(m.html, /<b>/); assert.match(m.html, /Anna &lt;b&gt;/);
  assert.equal(listLeads()[0].notify.status, 'sent');
});

test('leads: a failed send keeps the lead; ADMIN_USER is the fallback recipient', async () => {
  process.env.FAKEMAIL_FAIL = '1';
  await addLead({ ...lead, name: 'Bjarni' });
  const l = listLeads().find(x => x.name === 'Bjarni');
  assert.equal(l.notify.status, 'failed'); assert.equal(l.notify.error, 'boom');
  delete process.env.FAKEMAIL_FAIL;
  delete process.env.LEAD_NOTIFY_EMAIL; process.env.ADMIN_USER = 'admin'; assert.equal(leadNotifyTo(), null);
  process.env.ADMIN_USER = 'boss@example.com'; assert.equal(leadNotifyTo(), 'boss@example.com');
  process.env.LEAD_NOTIFY_EMAIL = 'nope'; assert.equal(leadNotifyTo(), null);
  assert.ok(leadEmail({ name: 'X', email: 'x@y.is' }).subject.includes('X'));
});
