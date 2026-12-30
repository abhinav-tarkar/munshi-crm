'use strict';
// Run with: npm test   (uses a throwaway database in your temp folder)
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-test-'));
process.removeAllListeners('warning');
const test = require('node:test');
const assert = require('node:assert');
const { normaliseSubmission, scoreLead } = require('../src/services/leads');
const server = require('../server');

let base, token, form;
const call = async (method, p, body, headers = {}) => {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test.before(() => new Promise(res => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; res(); })));
test.after(() => { server.close(); setTimeout(() => process.exit(0), 50).unref(); });

test('form fields are mapped and secrets dropped', () => {
  const l = normaliseSubmission({ 'Your Name': 'Asha Rao', 'E-mail': 'ASHA@Firm.co', password: 'x', card_number: '4111', job_title: 'CEO', plan: 'pro' });
  assert.equal(l.first_name, 'Asha'); assert.equal(l.last_name, 'Rao'); assert.equal(l.email, 'asha@firm.co');
  assert.equal(l.title, 'CEO'); assert.equal(l.website, 'firm.co');
  assert.deepEqual(JSON.parse(l.custom), { plan: 'pro' });
});

test('website-builder field names are understood', () => {
  const el = normaliseSubmission({ 'form_fields[name]': 'Elem Entor', 'form_fields[email]': 'e@wp.in', 'your-tel': '+91 90000 00001', 'Phone-2': '123', mobilephone: '+91 1' });
  assert.equal(el.first_name, 'Elem'); assert.equal(el.email, 'e@wp.in'); assert.equal(el.phone, '+91 90000 00001');
  const wf = normaliseSubmission({ 'Name-2': 'Web Flow', 'Email-2': 'w@f.io', 'company_name': 'WF' });
  assert.equal(wf.last_name, 'Flow'); assert.equal(wf.email, 'w@f.io'); assert.equal(wf.company_name, 'WF');
  const login = normaliseSubmission({ username: 'u@corp.io' });
  assert.equal(login.email, 'u@corp.io'); assert.equal(login.first_name, undefined);
  const consent = normaliseSubmission({ email: 'c@x.io', whatsapp: 'yes' });
  assert.equal(consent.phone, undefined); assert.deepEqual(JSON.parse(consent.custom), { whatsapp: 'yes' });
});

test('scoring favours business buyers over disposable emails', () => {
  assert.ok(scoreLead({ email: 'cto@acme.io', phone: '1', title: 'CTO', company_name: 'Acme', message: 'Please send pricing for a demo next week' }) >= 70);
  assert.equal(scoreLead({ email: 'x@mailinator.com' }), 0);
});

test('setup, capture, dedupe, convert', async () => {
  let r = await call('POST', '/api/auth/setup', { name: 'Admin', email: 'admin@t.io', password: 'Strong-pass-2026' });
  assert.equal(r.status, 200); token = r.body.token;
  r = await call('POST', '/api/forms', { name: 'Signup', allowed_origins: 'https://site.test' });
  form = r.body;
  r = await call('POST', `/api/public/submit/${form.public_key}`, { email: 'lead@biz.in', name: 'Lea D' }, { Origin: 'https://evil.test' });
  assert.equal(r.status, 403);
  r = await call('POST', `/api/public/submit/${form.public_key}`, { email: 'lead@biz.in', name: 'Lea D' }, { Origin: 'https://site.test' });
  assert.equal(r.body.created, true);
  r = await call('POST', '/api/v1/leads', { email: 'LEAD@biz.in', phone: '+91 98765 43210' }, { 'X-CRM-Key': form.secret_key });
  assert.equal(r.body.merged, true);
  const leads = (await call('GET', '/api/leads')).body;
  assert.equal(leads.total, 1); assert.equal(leads.rows[0].phone, '+91 98765 43210'); assert.equal(leads.rows[0].submissions, 2);
  r = await call('POST', `/api/leads/${leads.rows[0].id}/convert`, { deal_value: 5000 });
  assert.ok(r.body.contact_id && r.body.deal_id);
  const deal = (await call('GET', `/api/deals/${r.body.deal_id}`)).body;
  assert.equal(deal.value, 5000); assert.equal(deal.company_name, 'biz.in');
});

test('the audit log of one record names only what changed', async () => {
  const lead = (await call('POST', '/api/leads', { first_name: 'Asha', email: 'asha@audit.test', phone: '1' })).body;
  const other = (await call('POST', '/api/leads', { first_name: 'Ravi', email: 'ravi@audit.test' })).body;
  await call('PUT', `/api/leads/${lead.id}`, { first_name: 'Asha', email: 'asha@audit.test', phone: '+91 90000 00000' });
  await call('PUT', `/api/leads/${other.id}`, { first_name: 'Ravindra' });
  const { rows } = (await call('GET', `/api/audit?entity=lead&entity_id=${lead.id}`)).body;
  assert.deepEqual(rows.map(r => r.action), ['update', 'create']);
  assert.ok(JSON.parse(rows[0].details).includes('phone'));
  assert.ok(!JSON.parse(rows[0].details).includes('email'));
});

test('blank optional values never cause server errors', async () => {
  let r = await call('POST', '/api/products', { name: 'P', price: null, tax_rate: null, active: null });
  assert.equal(r.status, 200); assert.equal(r.body.price, 0); assert.equal(r.body.active, 1);
  r = await call('POST', '/api/tasks', { title: 'T', priority: null, type: '', status: null });
  assert.equal(r.status, 200); assert.equal(r.body.priority, 'normal');
  r = await call('POST', '/api/products', { name: '', price: 5 });
  assert.equal(r.status, 400);
});

test('API rejects unauthenticated and bad keys', async () => {
  const saved = token; token = null;
  assert.equal((await call('GET', '/api/leads')).status, 401);
  assert.equal((await call('POST', '/api/v1/leads', { email: 'a@b.co' }, { 'X-CRM-Key': 'sk_wrong' })).status, 401);
  token = saved;
});
