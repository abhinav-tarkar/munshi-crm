'use strict';
// Multi-company (SaaS) mode: company B must never be able to read, change or link to company A's data.
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-tenancy-'));
process.env.CRM_MODE = 'saas';
process.env.PUBLIC_URL = 'http://crm.test';
process.removeAllListeners('warning');
const test = require('node:test');
const assert = require('node:assert');
const server = require('../server');
const { hotp } = require('../src/auth');

let base;
const mk = token => async (method, p, body, headers = {}) => {
  const r = await fetch(base + p, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, body: json, text };
};
let A, B, anon; const a = {}, b = {};

test.before(() => new Promise(res => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; anon = mk(null); res(); })));
test.after(() => { server.close(); setTimeout(() => process.exit(0), 50).unref(); });

test('owner sets up the platform and a second company signs up', async () => {
  let r = await anon('POST', '/api/auth/setup', { name: 'Owner A', email: 'owner@a.test', password: 'Alpha-secret-2026', company_brand: 'Alpha Co' });
  assert.equal(r.status, 200); A = mk(r.body.token);
  r = await anon('POST', '/api/auth/signup', { name: 'Boss B', email: 'boss@b.test', password: 'Bravo-pass-2026', company: 'Bravo Ltd' });
  assert.equal(r.status, 200); B = mk(r.body.token);
  r = await anon('POST', '/api/auth/signup', { name: 'Dup', email: 'owner@a.test', password: 'Another-pass-1', company: 'X' });
  assert.equal(r.status, 409);
  const meB = (await B('GET', '/api/auth/me')).body;
  assert.equal(meB.user.is_platform_admin, false); assert.equal(meB.org.status, 'active');
});

test('each company builds its own data', async () => {
  for (const [api, s, tag] of [[A, a, 'a'], [B, b, 'b']]) {
    s.lead = (await api('POST', '/api/leads', { first_name: 'Lead', last_name: tag, email: `lead@${tag}.test` })).body.id;
    s.company = (await api('POST', '/api/companies', { name: `Company ${tag}` })).body.id;
    s.contact = (await api('POST', '/api/contacts', { first_name: 'Contact', last_name: tag, email: `contact@${tag}.test`, company_id: s.company })).body.id;
    s.deal = (await api('POST', '/api/deals', { title: `Deal ${tag}`, value: 1000, contact_id: s.contact, company_id: s.company })).body.id;
    s.task = (await api('POST', '/api/tasks', { title: `Task ${tag}`, related_type: 'lead', related_id: s.lead })).body.id;
    s.product = (await api('POST', '/api/products', { name: `Product ${tag}`, price: 10 })).body.id;
    s.quote = (await api('POST', '/api/quotes', { deal_id: s.deal, items: [{ description: 'x', qty: 1, unit_price: 5 }] })).body.id;
    s.form = (await api('POST', '/api/forms', { name: `Form ${tag}` })).body;
    s.meta = (await api('GET', '/api/meta')).body;
    s.user = (await api('GET', '/api/auth/me')).body.user.id;
    s.cf = (await api('POST', '/api/custom-fields', { entity: 'leads', label: 'Budget', type: 'text' })).body.id;
    s.tpl = s.meta.templates[0].id;
    s.seq = (await api('POST', '/api/sequences', { name: `Seq ${tag}`, steps: [{ kind: 'email', template_id: s.tpl, delay_days: 1 }] })).body.id;
    for (const k of ['lead', 'company', 'contact', 'deal', 'task', 'product', 'quote', 'seq', 'cf']) assert.ok(s[k], `${tag} ${k} created`);
  }
});

test('B cannot read A’s records', async () => {
  for (const [p, id] of [['leads', a.lead], ['contacts', a.contact], ['companies', a.company], ['deals', a.deal], ['tasks', a.task], ['products', a.product], ['quotes', a.quote], ['sequences', a.seq]])
    assert.equal((await B('GET', `/api/${p}/${id}`)).status, 404, `GET ${p}`);
  assert.equal((await B('GET', `/api/timeline/lead/${a.lead}`)).status, 404);
  assert.equal((await B('GET', `/api/quotes/${a.quote}/print`)).status, 404);
  const lists = await Promise.all(['leads', 'contacts', 'companies', 'deals', 'tasks?mine=', 'products', 'quotes', 'sequences', 'forms', 'custom-fields', 'automations', 'users', 'audit', 'notifications', 'email_templates'].map(p => B('GET', `/api/${p}`)));
  for (const l of lists) assert.ok(!JSON.stringify(l.body).match(/@a\.test|Company a|Deal a|Product a|Seq a|Form a|Owner A/), 'list leaked: ' + JSON.stringify(l.body).slice(0, 200));
  const s = await B('GET', '/api/search?q=test'); assert.ok(!JSON.stringify(s.body).includes('a.test'));
  const rep = (await B('GET', '/api/reports/dashboard')).body; assert.equal(rep.kpi.open_pipeline, 1000);
  const exp = await B('GET', '/api/export/all'); assert.ok(!exp.text.includes('@a.test'));
  assert.equal((await B('GET', `/api/privacy/lead/${a.lead}/export`)).status, 404);
  assert.equal((await B('GET', '/api/leads/export.csv')).text.includes('a.test'), false);
});

test('B cannot change or delete A’s records', async () => {
  for (const [p, id] of [['leads', a.lead], ['contacts', a.contact], ['companies', a.company], ['deals', a.deal], ['tasks', a.task], ['products', a.product]]) {
    assert.equal((await B('PUT', `/api/${p}/${id}`, { title: 'hacked', name: 'hacked', first_name: 'hacked' })).status, 404, `PUT ${p}`);
    assert.equal((await B('DELETE', `/api/${p}/${id}`)).status, 404, `DELETE ${p}`);
  }
  assert.equal((await B('PUT', `/api/quotes/${a.quote}`, { title: 'x', items: [] })).status, 404);
  assert.equal((await B('POST', `/api/leads/${a.lead}/convert`, {})).status, 404);
  assert.equal((await B('POST', `/api/privacy/lead/${a.lead}/erase`, { confirm: 'ERASE' })).status, 404);
  const bulk = await B('POST', '/api/leads/bulk', { ids: [a.lead], action: 'delete' }); assert.equal(bulk.status, 400);
  assert.equal((await B('PUT', `/api/sequences/${a.seq}`, { name: 'x', steps: [{ kind: 'task', delay_days: 1 }] })).status, 404);
  assert.equal((await B('PUT', `/api/custom-fields/${a.cf}`, { label: 'hacked' })).status, 404);
  assert.equal((await B('PUT', `/api/users/${a.user}`, { name: 'hacked' })).status, 404);
  assert.equal((await B('PUT', `/api/forms/${a.form.id}`, { name: 'hacked' })).status, 404);
  assert.equal((await B('POST', `/api/sequences/${a.seq}/enroll`, { entity_type: 'lead', entity_id: b.lead })).status, 404);
  const still = (await A('GET', `/api/leads/${a.lead}`)).body; assert.equal(still.first_name, 'Lead');
  assert.equal((await A('GET', `/api/custom-fields`)).body.rows[0].label, 'Budget');
});

test('B cannot link its records to A’s people, owners, stages or templates', async () => {
  const stageA = a.meta.stages[1].id;
  for (const body of [{ title: 'x', contact_id: a.contact }, { title: 'x', company_id: a.company }, { title: 'x', owner_id: a.user }, { title: 'x', stage_id: stageA }])
    assert.equal((await B('POST', '/api/deals', body)).status, 400, JSON.stringify(body));
  assert.equal((await B('POST', '/api/tasks', { title: 't', related_type: 'lead', related_id: a.lead })).status, 400);
  assert.equal((await B('POST', '/api/tasks', { title: 't', assigned_to: a.user })).status, 400);
  assert.equal((await B('POST', '/api/activities', { type: 'note', body: 'x', related_type: 'lead', related_id: a.lead })).status, 404);
  assert.equal((await B('POST', '/api/quotes', { deal_id: a.deal, items: [] })).status, 400);
  assert.equal((await B('POST', '/api/automations', { name: 'x', trigger: 'lead.created', actions: [{ type: 'send_email', template_id: a.tpl }] })).status, 400);
  assert.equal((await B('POST', '/api/sequences', { name: 'x', steps: [{ kind: 'email', template_id: a.tpl, delay_days: 1 }] })).status, 400);
  assert.equal((await B('POST', '/api/leads/bulk', { ids: [b.lead], action: 'assign', value: a.user })).status, 400);
  assert.equal((await B('POST', '/api/forms', { name: 'f', default_owner_id: a.user })).status, 400);
  assert.equal((await B('PUT', '/api/pipeline', { stages: [{ id: stageA, name: 'stolen', kind: 'open' }, { name: 'W', kind: 'won' }, { name: 'L', kind: 'lost' }] })).status, 200);
  assert.notEqual((await A('GET', '/api/pipeline')).body.rows.find(s => s.id === stageA).name, 'stolen');
});

test('public website capture lands in the right company', async () => {
  const r = await anon('POST', `/api/public/submit/${a.form.public_key}`, { email: 'visitor@x.test', name: 'Web Visitor' }, { Origin: 'https://site.test' });
  assert.equal(r.status, 200);
  assert.ok((await A('GET', '/api/leads?q=visitor')).body.total === 1);
  assert.ok((await B('GET', '/api/leads?q=visitor')).body.total === 0);
  const r2 = await anon('POST', '/api/v1/leads', { email: 'api@x.test' }, { 'X-CRM-Key': b.form.secret_key });
  assert.equal(r2.status, 200);
  assert.ok((await B('GET', '/api/leads?q=api@x')).body.total === 1 && (await A('GET', '/api/leads?q=api@x')).body.total === 0);
  // Same email in both companies stays two separate leads.
  await anon('POST', '/api/v1/leads', { email: 'visitor@x.test', phone: '+91 99999 11111' }, { 'X-CRM-Key': b.form.secret_key });
  assert.equal((await A('GET', '/api/leads?q=visitor')).body.rows[0].phone, null);
});

test('platform owner console is owner-only, and there are no user or record limits', async () => {
  assert.equal((await B('GET', '/api/platform/orgs')).status, 403);
  assert.equal((await B('GET', '/api/backup')).status, 403);
  const orgs = (await A('GET', '/api/platform/orgs')).body.rows;
  const bravo = orgs.find(o => o.name === 'Bravo Ltd');
  assert.ok(bravo && bravo.leads >= 1);
  // Free for everyone: a company can add many users and records with no plan or trial in the way.
  for (let i = 0; i < 12; i++) assert.equal((await B('POST', '/api/users', { name: 'Rep ' + i, email: `bulk${i}@b.test`, role: 'sales' })).status, 200);
  const inv = await B('POST', '/api/users', { name: 'Rep B', email: 'rep@b.test', role: 'sales' });
  assert.equal(inv.status, 200); assert.ok(inv.body.invite_link.includes('/#/invite/'));
  for (let i = 0; i < 25; i++) assert.equal((await B('POST', '/api/leads', { first_name: 'Lead ' + i, email: `l${i}@b.test` })).status, 200);
  assert.equal((await A('GET', '/api/billing')).status, 404);
  assert.equal((await A('PUT', '/api/license', { license_key: 'x' })).status, 404);
  // Suspended → no access
  await A('PUT', `/api/platform/orgs/${bravo.id}`, { status: 'suspended' });
  assert.equal((await B('GET', '/api/leads')).status, 401);
  assert.equal((await anon('POST', '/api/auth/login', { email: 'boss@b.test', password: 'Bravo-pass-2026' })).status, 403);
  await A('PUT', `/api/platform/orgs/${bravo.id}`, { status: 'active' });
});

test('invitation, two-step sign-in and recovery codes', async () => {
  const login = await anon('POST', '/api/auth/login', { email: 'boss@b.test', password: 'Bravo-pass-2026' });
  B = mk(login.body.token);
  const inv = await B('POST', '/api/users', { name: 'Rep Two', email: 'rep2@b.test', role: 'sales' });
  const token = inv.body.invite_link.split('/#/invite/')[1];
  assert.equal((await anon('GET', `/api/auth/token/${token}`)).body.kind, 'invite');
  assert.equal((await anon('POST', `/api/auth/token/${token}`, { password: 'short' })).status, 400);
  const acc = await anon('POST', `/api/auth/token/${token}`, { password: 'Rep-two-pass-2026' });
  assert.equal(acc.status, 200);
  assert.equal((await anon('POST', `/api/auth/token/${token}`, { password: 'Rep-two-pass-2026' })).status, 400); // single use
  const R = mk(acc.body.token);
  const setup = (await R('POST', '/api/auth/2fa/setup')).body;
  assert.ok(setup.uri.startsWith('otpauth://totp/'));
  const code = hotp(setup.secret, Math.floor(Date.now() / 30000));
  const en = await R('POST', '/api/auth/2fa/enable', { code });
  assert.equal(en.status, 200); assert.equal(en.body.recovery_codes.length, 8);
  const l1 = await anon('POST', '/api/auth/login', { email: 'rep2@b.test', password: 'Rep-two-pass-2026' });
  assert.equal(l1.body.need_2fa, true); assert.equal(l1.body.token, undefined);
  assert.equal((await anon('POST', '/api/auth/2fa/verify', { ticket: l1.body.ticket, code: '000000' })).status, 401);
  const ok = await anon('POST', '/api/auth/2fa/verify', { ticket: l1.body.ticket, code: en.body.recovery_codes[0] });
  assert.equal(ok.status, 200); assert.ok(ok.body.token);
  const l2 = await anon('POST', '/api/auth/login', { email: 'rep2@b.test', password: 'Rep-two-pass-2026' });
  assert.equal((await anon('POST', '/api/auth/2fa/verify', { ticket: l2.body.ticket, code: en.body.recovery_codes[0] })).status, 401); // recovery code used up
});

test('API tokens act as the user, inside their company only', async () => {
  const t = (await B('POST', '/api/auth/tokens', { name: 'Backend' })).body.token;
  assert.ok(t.startsWith('crm_'));
  const T = mk(t);
  assert.equal((await T('GET', `/api/leads/${b.lead}`)).status, 200);
  assert.equal((await T('GET', `/api/leads/${a.lead}`)).status, 404);
  const cap = await T('POST', '/api/v1/leads', { email: 'token-capture@x.test', source: 'Partner API' });
  assert.equal(cap.status, 200);
  assert.equal((await B('GET', '/api/leads?q=token-capture')).body.rows[0].source, 'Partner API');
});

test('account locks after repeated wrong passwords', async () => {
  for (let i = 0; i < 8; i++) await anon('POST', '/api/auth/login', { email: 'owner@a.test', password: 'wrong-password-x' });
  const r = await anon('POST', '/api/auth/login', { email: 'owner@a.test', password: 'Alpha-secret-2026' });
  assert.equal(r.status, 429);
});
