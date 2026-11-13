'use strict';
// Features in single-company mode, with a local test mail server.
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-features-'));
process.env.DATA_DIR = tmp;
process.env.PUBLIC_URL = 'http://crm.test';
process.removeAllListeners('warning');
const test = require('node:test');
const assert = require('node:assert');
const server = require('../server');
const { q } = require('../src/db');
const { hotp } = require('../src/auth');

// Minimal SMTP server that records messages.
const mails = [];
const smtp = net.createServer(s => {
  s.write('220 test ESMTP\r\n'); let data = false, buf = '', cur = '';
  s.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\r\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 2);
    if (data) { if (line === '.') { data = false; mails.push(cur); cur = ''; s.write('250 ok\r\n'); } else cur += line + '\n'; continue; }
    if (/^EHLO/.test(line)) s.write('250-test\r\n250 AUTH LOGIN\r\n'); else if (line === 'AUTH LOGIN') s.write('334 x\r\n');
    else if (/^(MAIL|RCPT)/.test(line)) s.write('250 ok\r\n'); else if (line === 'DATA') { data = true; s.write('354 go\r\n'); }
    else if (line === 'QUIT') { s.write('221 bye\r\n'); s.end(); } else s.write(cur === '' && !data && /^[A-Za-z0-9+/=]+$/.test(line) ? (line.length > 8 ? '235 ok\r\n' : '334 x\r\n') : '250 ok\r\n'); } });
});
const decode = m => { const parts = m.split(/\n--b_[a-f0-9]+/); return parts.map(p => { const [h, ...b] = p.split('\n\n'); return /base64/.test(h) ? Buffer.from(b.join('').replace(/\s/g, ''), 'base64').toString() : p; }).join('\n'); };

let base, A, anon;
const mk = token => async (method, p, body, headers = {}) => {
  const isForm = typeof body === 'string';
  const r = await fetch(base + p, { method, redirect: 'manual', headers: { ...(isForm ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? (isForm ? body : JSON.stringify(body)) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json, text, location: r.headers.get('location') };
};
const s = {};
test.before(() => new Promise(res => smtp.listen(0, '127.0.0.1', () => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; anon = mk(null); res(); }))));
test.after(() => { server.close(); smtp.close(); setTimeout(() => process.exit(0), 50).unref(); });

test('TOTP matches the RFC 6238 test vector', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'; // "12345678901234567890"
  assert.equal(hotp(secret, 1), '287082'); assert.equal(hotp(secret, 37037036), '081804');
});

test('setup, email settings (encrypted at rest) and unlimited users', async () => {
  const r = await anon('POST', '/api/auth/setup', { name: 'Admin', email: 'admin@acme.test', password: 'Acme-secret-2026', company_brand: 'Acme' });
  A = mk(r.body.token);
  await A('PUT', '/api/settings', { email_provider: 'smtp', smtp_host: '127.0.0.1', smtp_port: smtp.address().port, smtp_user: 'u', smtp_pass: 'super-secret-pass', email_from: 'sales@acme.test' });
  const raw = q.get("SELECT value FROM org_settings WHERE key='smtp_pass'").value;
  assert.ok(!raw.includes('super-secret-pass') && raw.includes('enc:v1:'), 'SMTP password must be encrypted');
  assert.equal((await A('GET', '/api/settings')).body.smtp_pass, '••••••••');
  // Free and unlimited: no licence, no user cap.
  const me = (await A('GET', '/api/auth/me')).body; assert.equal(me.license, undefined); assert.equal(me.limits, undefined);
  for (const n of ['Two', 'Three', 'Four', 'Five']) assert.equal((await A('POST', '/api/users', { name: n, email: `${n.toLowerCase()}@acme.test`, role: 'sales' })).status, 200);
});

test('custom fields: validation, storage, filtering, CSV', async () => {
  await A('POST', '/api/custom-fields', { entity: 'deals', label: 'Contract type', type: 'select', options: 'Annual\nMonthly', required: true });
  await A('POST', '/api/custom-fields', { entity: 'leads', label: 'Store count', type: 'number', show_in_list: true });
  assert.equal((await A('POST', '/api/deals', { title: 'No type' })).status, 400);
  assert.equal((await A('POST', '/api/deals', { title: 'Bad', cf: { contract_type: 'Weekly' } })).status, 400);
  const d = await A('POST', '/api/deals', { title: 'Good', cf: { contract_type: 'annual' } });
  assert.equal(JSON.parse(d.body.cf).contract_type, 'Annual');
  assert.equal((await A('GET', '/api/deals?cf_contract_type=Annual')).body.total, 1);
  // Website form field with the same label is mapped into the custom field.
  const form = (await A('POST', '/api/forms', { name: 'Site', consent_mode: 'checkbox' })).body; s.form = form;
  await anon('POST', `/api/public/submit/${form.public_key}`, { name: 'Ravi Shop', email: 'ravi@shop.test', 'Store count': '7', 'I agree to receive offers': 'yes' }, { Origin: 'https://shop.test' });
  const lead = (await A('GET', '/api/leads?q=ravi')).body.rows[0]; s.lead = lead;
  assert.equal(JSON.parse(lead.cf).store_count, 7); assert.equal(lead.consent_marketing, 1); assert.match(lead.consent_text, /agree/);
  const csv = (await A('GET', '/api/leads/export.csv')).text; assert.ok(csv.includes('Store count') && csv.includes('7'));
});

test('emails carry tracking and unsubscribe; unsubscribing stops future emails', async () => {
  const before = mails.length;
  const r = await A('POST', '/api/email/send', { to: 'ravi@shop.test', subject: 'Hello Ravi', body: 'See https://acme.test/pricing for details.', related_type: 'lead', related_id: s.lead.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(mails.length, before + 1);
  const m = decode(mails[mails.length - 1]);
  assert.match(m, /multipart\/alternative/); assert.match(m, /\/t\/o\/[\w-]+\.gif/); assert.match(m, /\/t\/c\/[\w-]+\?u=https%3A%2F%2Facme\.test%2Fpricing&amp;s=/);
  const msg = q.get('SELECT * FROM email_messages ORDER BY id DESC LIMIT 1');
  assert.equal((await anon('GET', `/t/o/${msg.token}.gif`)).status, 200);
  const click = m.match(/\/t\/c\/[^"]+/)[0].replace(/&amp;/g, '&');
  const cl = await anon('GET', click); assert.equal(cl.status, 302); assert.equal(cl.location, 'https://acme.test/pricing');
  assert.equal((await anon('GET', click.replace(/s=[^&]+/, 's=forged'))).status, 400);
  const tl = (await A('GET', `/api/timeline/lead/${s.lead.id}`)).body.activities.find(a => a.type === 'email');
  assert.equal(tl.open_count >= 1 && tl.click_count, 1);
  // Unsubscribe (marketing emails carry the link; this one-to-one email didn't, so build it from a sequence email below)
  const seq = (await A('POST', '/api/sequences', { name: 'Nurture', steps: [{ kind: 'email', template_id: (await A('GET', '/api/meta')).body.templates[0].id, delay_days: 0 }, { kind: 'task', task_title: 'Call {{first_name}}', delay_days: 1 }] })).body.id;
  s.seq = seq;
  assert.equal((await A('POST', `/api/sequences/${seq}/enroll`, { entity_type: 'lead', entity_id: s.lead.id })).status, 200);
  await server.jobs.sequences();
  const seqMail = decode(mails[mails.length - 1]);
  assert.match(seqMail, /Unsubscribe/); assert.match(seqMail, /List-Unsubscribe/);
  const unsub = seqMail.match(/\/u\/[\w-]+\?s=[\w-]+/)[0];
  assert.equal((await anon('GET', unsub)).status, 200);
  assert.equal((await anon('POST', unsub, '')).status, 200);
  const after = (await A('GET', `/api/leads/${s.lead.id}`)).body; assert.ok(after.unsubscribed_at);
  const blocked = await A('POST', '/api/email/send', { to: 'ravi@shop.test', subject: 'Again', body: 'x', related_type: 'lead', related_id: s.lead.id });
  assert.equal(blocked.status, 400);
  const en = (await A('GET', `/api/timeline/lead/${s.lead.id}`)).body.enrollments[0];
  assert.equal(en.status, 'stopped');
});

test('sequences run steps on schedule and stop when the team calls', async () => {
  const lead = (await A('POST', '/api/leads', { first_name: 'Meera', email: 'meera@co.test' })).body;
  await A('POST', `/api/sequences/${s.seq}/enroll`, { entity_type: 'lead', entity_id: lead.id });
  await server.jobs.sequences();
  let en = q.get('SELECT * FROM enrollments WHERE entity_id=? AND entity_type=?', lead.id, 'lead');
  assert.equal(en.step_index, 1);
  q.run("UPDATE enrollments SET next_run_at='2000-01-01 00:00:00' WHERE id=?", en.id);
  await server.jobs.sequences();
  en = q.get('SELECT * FROM enrollments WHERE id=?', en.id);
  assert.equal(en.status, 'completed');
  assert.ok(q.get("SELECT 1 FROM tasks WHERE related_type='lead' AND related_id=? AND title='Call Meera'", lead.id));
  // Personal contact stops a sequence
  const l2 = (await A('POST', '/api/leads', { first_name: 'Kabir', email: 'kabir@co.test' })).body;
  await A('POST', `/api/sequences/${s.seq}/enroll`, { entity_type: 'lead', entity_id: l2.id });
  q.run("UPDATE enrollments SET next_run_at='2000-01-01 00:00:00', created_at='2000-01-01 00:00:00' WHERE entity_id=?", l2.id);
  await A('POST', '/api/activities', { type: 'call', subject: 'Spoke', related_type: 'lead', related_id: l2.id });
  await server.jobs.sequences();
  assert.equal(q.get('SELECT status FROM enrollments WHERE entity_id=?', l2.id).status, 'stopped');
});

test('customers view and accept quotes online; the deal is won', async () => {
  const deal = (await A('POST', '/api/deals', { title: 'Big deal', value: 50000, cf: { contract_type: 'Monthly' } })).body;
  const qid = (await A('POST', '/api/quotes', { deal_id: deal.id, items: [{ description: 'Plan', qty: 2, unit_price: 1000, tax_rate: 18 }] })).body.id;
  const url = (await A('POST', `/api/quotes/${qid}/share`, {})).body.url;
  const p = new URL(url).pathname;
  const view = await anon('GET', p);
  assert.equal(view.status, 200); assert.match(view.text, /Accept this quote/); assert.match(view.text, /2,360/);
  assert.equal((await A('GET', `/api/quotes/${qid}`)).body.view_count, 1);
  assert.equal((await anon('POST', p + '/respond', 'decision=accept&name=')).status, 400);
  const acc = await anon('POST', p + '/respond', 'decision=accept&name=Ravi+Kumar&agree=1');
  assert.equal(acc.status, 303);
  const qu = (await A('GET', `/api/quotes/${qid}`)).body;
  assert.equal(qu.status, 'accepted'); assert.equal(qu.accepted_name, 'Ravi Kumar');
  assert.match((await anon('GET', p)).text, /Accepted by Ravi Kumar/);
  await new Promise(r => setTimeout(r, 50));
  assert.equal((await A('GET', `/api/deals/${deal.id}`)).body.status, 'won');
  assert.ok((await A('GET', '/api/notifications')).body.rows.some(n => /accepted/.test(n.title)));
  assert.equal((await anon('GET', '/q/not-a-real-token-at-all')).status, 404);
});

test('meeting booking page: slots, booking, calendar file, cancel', async () => {
  const b = await A('PUT', '/api/booking', { enabled: true, slug: 'acme-sales', days: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '17:00', duration: 30, buffer: 0, notice_hours: 0, max_days: 30 });
  assert.equal(b.status, 200);
  const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const slots = (await anon('GET', `/api/public/book/acme-sales/slots?date=${tomorrow}`)).body.slots;
  assert.equal(slots[0], '09:00'); assert.equal(slots.length, 16);
  assert.equal((await anon('GET', '/book/acme-sales')).status, 200);
  const r = await anon('POST', '/api/public/book/acme-sales', { name: 'Neha Visitor', email: 'neha@visit.test', company: 'Visit Co', date: tomorrow, time: '10:00', notes: 'Pricing question' });
  assert.equal(r.status, 200);
  const after = (await anon('GET', `/api/public/book/acme-sales/slots?date=${tomorrow}`)).body.slots;
  assert.ok(!after.includes('10:00') && after.includes('10:30'));
  assert.equal((await anon('POST', '/api/public/book/acme-sales', { name: 'X', email: 'x@x.test', date: tomorrow, time: '10:00' })).status, 409);
  const lead = (await A('GET', '/api/leads?q=neha@visit')).body.rows[0];
  assert.equal(lead.source, 'Booking page');
  assert.ok(q.get("SELECT 1 FROM tasks WHERE type='meeting' AND due_at=? AND duration_min=30", `${tomorrow} 10:00`));
  const conf = await anon('GET', r.body.confirmation_url); assert.match(conf.text, /You’re booked/);
  const ics = await anon('GET', r.body.confirmation_url + '/ics'); assert.match(ics.text, /BEGIN:VEVENT[\s\S]*DTSTART:\d{8}T\d{6}Z/);
  await anon('POST', r.body.confirmation_url + '/cancel', '');
  assert.ok((await anon('GET', `/api/public/book/acme-sales/slots?date=${tomorrow}`)).body.slots.includes('10:00'));
});

test('privacy: export and erase a person’s data', async () => {
  const lead = (await A('POST', '/api/leads', { first_name: 'Erase', last_name: 'Me', email: 'erase@me.test', phone: '+91 90000 12345', message: 'my secret' })).body;
  const ex = await A('GET', `/api/privacy/lead/${lead.id}/export`);
  assert.match(ex.text, /erase@me\.test/); assert.match(ex.text, /my secret/);
  assert.equal((await A('POST', `/api/privacy/lead/${lead.id}/erase`, { confirm: 'nope' })).status, 400);
  const er = await A('POST', `/api/privacy/lead/${lead.id}/erase`, { confirm: 'ERASE' });
  assert.equal(er.status, 200);
  const after = (await A('GET', `/api/leads/${lead.id}`)).body;
  assert.equal(after.email, null); assert.equal(after.phone, null); assert.equal(after.message, null); assert.equal(after.first_name, 'Erased');
  assert.ok(!JSON.stringify(q.all('SELECT * FROM activities WHERE related_id=?', lead.id)).includes('my secret'));
});

test('two-step sign-in can be required for the whole company', async () => {
  await A('PUT', '/api/settings', { require_2fa: true });
  assert.equal((await A('GET', '/api/leads')).status, 403);
  assert.equal((await A('GET', '/api/auth/me')).body.must_setup_2fa, true);
  const setup = (await A('POST', '/api/auth/2fa/setup')).body;
  await A('POST', '/api/auth/2fa/enable', { code: hotp(setup.secret, Math.floor(Date.now() / 30000)) });
  const l = await anon('POST', '/api/auth/login', { email: 'admin@acme.test', password: 'Acme-secret-2026' });
  const v = await anon('POST', '/api/auth/2fa/verify', { ticket: l.body.ticket, code: hotp(setup.secret, Math.floor(Date.now() / 30000) + 1) });
  assert.equal(v.status, 200);
  A = mk(v.body.token);
  assert.equal((await A('GET', '/api/leads')).status, 200);
});

test('API docs and OpenAPI spec are served', async () => {
  const spec = (await anon('GET', '/api/openapi.json')).body;
  assert.equal(spec.openapi, '3.0.3'); assert.ok(spec.paths['/api/v1/leads']);
  assert.match((await anon('GET', '/api/docs')).text, /Capture a lead/);
});
