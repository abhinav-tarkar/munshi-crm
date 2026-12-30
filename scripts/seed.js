'use strict';
// Fills the CRM with realistic demo data so you can explore it. Usage: npm run seed
// Safe to run on an empty database only (it refuses if leads already exist).
// Demo accounts get a random password, printed once. Set SEED_PASSWORD to choose your own.
process.removeAllListeners('warning');
const { q, setSetting, getSetting, seedOrgDefaults } = require('../src/db');
const { runAsOrg } = require('../src/context');
const { hashPassword, randomKey } = require('../src/auth');
const { randomToken } = require('../src/secret');

const SEED_PASSWORD = process.env.SEED_PASSWORD || randomToken(12);
if (SEED_PASSWORD.length < 10) { console.error('SEED_PASSWORD must be at least 10 characters.'); process.exit(1); }
const { scoreLead, rateFromScore } = require('../src/services/leads');

// Seeds the first company (or a new demo company in multi-company mode with --new-company "Name").
let orgRow = q.get('SELECT id FROM orgs ORDER BY id LIMIT 1');
const newCo = process.argv.includes('--new-company') ? process.argv[process.argv.indexOf('--new-company') + 1] : null;
if (!orgRow || newCo) {
  const name = newCo || 'Acme Cloud';
  const id = Number(q.run('INSERT INTO orgs (name,slug,plan,status) VALUES (?,?,?,?)', name, name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + Date.now().toString(36), 'free', 'active').lastInsertRowid);
  seedOrgDefaults(id, name);
  orgRow = { id };
}
if (q.get('SELECT 1 FROM leads WHERE org_id=? LIMIT 1', orgRow.id)) { console.log('This company already has leads — not seeding.'); process.exit(0); }
runAsOrg(orgRow.id, seed);
function seed() {
const ORG = orgRow.id;

const rnd = a => a[Math.floor(Math.random() * a.length)];
const daysAgo = (d, h = 10) => { const t = new Date(Date.now() - d * 864e5); t.setUTCHours(h, Math.floor(Math.random() * 60)); return t.toISOString().slice(0, 19).replace('T', ' '); };
const dateIn = d => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
const localIn = (d, hh = 11) => { const t = new Date(Date.now() + d * 864e5); return `${t.toISOString().slice(0, 10)} ${String(hh).padStart(2, '0')}:00`; };

const sfx = newCo ? '+' + ORG : '';
const mail = (u) => u.replace('@', sfx + '@');
let admin = q.get("SELECT id FROM users WHERE org_id=? AND role='admin' ORDER BY id LIMIT 1", ORG);
const created = [];
if (!admin) {
  const id = q.insert('users', { name: 'Admin', email: mail('admin@example.com'), role: 'admin', password_hash: hashPassword(SEED_PASSWORD), is_platform_admin: q.get('SELECT 1 FROM users LIMIT 1') ? 0 : 1 });
  admin = { id }; created.push(`${mail('admin@example.com')} / ${SEED_PASSWORD}`);
}
const team = [['Priya Sharma', 'priya@example.com', 'manager'], ['Rahul Verma', 'rahul@example.com', 'sales'], ['Ananya Iyer', 'ananya@example.com', 'sales']];
const users = [admin.id];
for (const [name, email0, role] of team) {
  const email = mail(email0);
  const ex = q.get('SELECT id FROM users WHERE email=?', email);
  users.push(ex ? ex.id : q.insert('users', { name, email, role, password_hash: hashPassword(SEED_PASSWORD) }));
  if (!ex) created.push(`${email} / ${SEED_PASSWORD} (${role})`);
}
if (['My Company', 'Our Company'].includes(getSetting('company_brand'))) { setSetting('company_brand', 'Acme Cloud'); q.run("UPDATE orgs SET name='Acme Cloud' WHERE id=?", ORG); }

const form = q.insert('forms', { name: 'Website free-trial signup', public_key: 'pk_' + randomKey(18), secret_key: 'sk_' + randomKey(24), allowed_origins: '*', default_source: 'Website', consent_mode: 'checkbox', consent_text: 'Send me product updates and offers. I can unsubscribe any time.' });
q.insert('forms', { name: 'Pricing page – talk to sales', public_key: 'pk_' + randomKey(18), secret_key: 'sk_' + randomKey(24), allowed_origins: '*', default_source: 'Website', hosted_fields: 'name,email,phone,company,title,message' });

[['Starter plan (per user / month)', 'STR-M', 799, 18, 'user'], ['Growth plan (per user / month)', 'GRW-M', 1499, 18, 'user'], ['Enterprise plan (per user / year)', 'ENT-Y', 24000, 18, 'user'],
 ['Onboarding & data migration', 'SVC-ONB', 45000, 18, 'project'], ['Custom integration (per hour)', 'SVC-INT', 3500, 18, 'hour']]
  .forEach(([name, sku, price, tax_rate, unit]) => q.insert('products', { name, sku, price, tax_rate, unit }));

const companiesData = [['Kaveri Retail', 'kaveriretail.in', 'Retail', 'Bengaluru', '51-200'], ['Northwind Foods', 'northwindfoods.com', 'FMCG', 'Mumbai', '201-1000'],
  ['BluePeak Logistics', 'bluepeak.co.in', 'Logistics', 'Pune', '51-200'], ['Sundaram Textiles', 'sundaramtex.com', 'Manufacturing', 'Coimbatore', '201-1000'],
  ['Lotus Health', 'lotushealth.in', 'Healthcare', 'Hyderabad', '11-50'], ['Orbit Electronics', 'orbitelec.com', 'Electronics', 'Noida', '51-200'],
  ['GreenLeaf Organics', 'greenleaf.in', 'Retail', 'Jaipur', '11-50'], ['Metro Motors', 'metromotors.in', 'Automotive', 'Chennai', '1000+']];
const companies = companiesData.map(([name, domain, industry, city, size], i) =>
  q.insert('companies', { name, domain, website: `https://${domain}`, industry, city, country: 'India', size, owner_id: users[i % users.length], created_at: daysAgo(60 - i * 3) }));

const people = [['Arjun', 'Mehta', 'Head of Operations'], ['Sneha', 'Reddy', 'Founder'], ['Vikram', 'Nair', 'IT Manager'], ['Divya', 'Kapoor', 'CFO'], ['Karan', 'Singh', 'Procurement Lead'],
  ['Meera', 'Joshi', 'Store Manager'], ['Rohan', 'Gupta', 'Director'], ['Isha', 'Banerjee', 'COO']];
const contacts = people.map(([f, l, title], i) => q.insert('contacts', { first_name: f, last_name: l, email: `${f.toLowerCase()}@${companiesData[i][1]}`, phone: `+91 98${String(10000000 + i * 1234567).slice(0, 8)}`,
  title, company_id: companies[i], owner_id: users[i % users.length], lifecycle: i < 2 ? 'customer' : 'opportunity', source: rnd(['Website', 'Referral', 'Event']), created_at: daysAgo(55 - i * 3) }));

const stages = q.all('SELECT * FROM pipeline_stages WHERE org_id=? ORDER BY position', ORG);
const open = stages.filter(s => s.kind === 'open'), won = stages.find(s => s.kind === 'won'), lost = stages.find(s => s.kind === 'lost');
const dealDefs = [['Kaveri Retail – 40 Growth seats', 0, 720000, won, -20], ['Northwind – Enterprise rollout', 1, 2400000, open[4], 12], ['BluePeak – pilot for 2 warehouses', 2, 180000, open[2], 20],
  ['Sundaram – inventory + migration', 3, 960000, open[3], 30], ['Lotus Health – Starter', 4, 95000, open[1], 25], ['Orbit – Growth plan', 5, 410000, lost, -10],
  ['GreenLeaf – 12 Starter seats', 6, 115000, open[0], 40], ['Metro Motors – dealer network', 7, 3600000, open[1], 60], ['Northwind – add-on integration', 1, 210000, won, -5]];
const deals = dealDefs.map(([title, ci, value, st, closeIn], i) => q.insert('deals', { title, value, currency: 'INR', stage_id: st.id, probability: st.probability,
  status: st.kind === 'open' ? 'open' : st.kind, closed_at: st.kind === 'open' ? null : daysAgo(Math.abs(closeIn)), lost_reason: st.kind === 'lost' ? 'Chose competitor' : null,
  expected_close: dateIn(closeIn), contact_id: contacts[ci], company_id: companies[ci], owner_id: users[(ci % 3) + 1], source: rnd(['Website', 'Referral']),
  created_at: daysAgo(40 - i * 3), stage_changed_at: daysAgo(i === 3 ? 19 : 4 + i) }));

const leadNames = [['Aditya', 'Rao', 'aditya@quickmart.in', 'QuickMart', 'Owner', 'Need pricing for 3 stores, want a demo this week'], ['Neha', 'Malhotra', 'neha.m@gmail.com', '', '', 'Just exploring'],
  ['Farhan', 'Qureshi', 'farhan@spicetrail.co', 'Spice Trail', 'Operations Manager', 'We run 8 outlets and stock is a mess. Looking for a quote.'], ['Pooja', 'Desai', 'pooja@fabindia-dealer.in', 'Desai Fabrics', 'Director', ''],
  ['Siddharth', 'Bose', 'sid@urbanbrew.in', 'Urban Brew Cafés', 'Founder', 'Can you integrate with our POS? Budget approved for Q1.'], ['Lakshmi', 'Pillai', 'lakshmi.pillai@yahoo.com', '', 'Student', ''],
  ['Harsh', 'Agarwal', 'harsh@agarwalsweets.com', 'Agarwal Sweets', 'Partner', 'Price for 15 users?'], ['Tanvi', 'Shetty', 'tanvi@zenwellness.in', 'Zen Wellness', 'Head of Admin', 'Need it urgently for new branch'],
  ['Manoj', 'Kumar', 'manoj.k@outlook.com', '', '', ''], ['Ritu', 'Chauhan', 'ritu@chauhanhardware.in', 'Chauhan Hardware', 'Owner', 'Interested in the Starter plan'],
  ['Nikhil', 'Saxena', 'nikhil@cloudnine-retail.com', 'CloudNine Retail', 'VP Operations', 'Evaluating 3 vendors, want proposal'], ['Ayesha', 'Khan', 'ayesha@bakeryhouse.in', 'Bakery House', 'Manager', 'Demo please'],
  ['Gaurav', 'Jain', 'gaurav@jainpharma.co.in', 'Jain Pharma', 'IT Head', 'Compliance features?'], ['Kavya', 'Menon', 'kavya.menon@gmail.com', '', '', 'Saw your ad']];
const sources = ['Website', 'Website', 'Website', 'Social media', 'Referral', 'Advertisement', 'Event'];
const campaigns = [null, 'diwali-sale', 'google-search', 'linkedin-q4', null];
leadNames.forEach(([f, l, email, company, title, message], i) => {
  const src = rnd(sources), camp = src === 'Website' || src === 'Advertisement' ? rnd(campaigns) : null;
  const lead = { first_name: f, last_name: l, email, company_name: company || null, title: title || null, message: message || null, phone: i % 3 ? `+91 9${String(800000000 + i * 7654321).slice(0, 9)}` : null,
    source: src, utm_source: camp ? (camp.includes('linkedin') ? 'linkedin' : 'google') : null, utm_medium: camp ? 'cpc' : null, utm_campaign: camp, landing_page: 'https://acmecloud.in/' + (camp ? 'pricing' : ''),
    status: i < 5 ? 'new' : rnd(['contacted', 'qualified', 'nurturing', 'contacted', 'unqualified']), owner_id: users[(i % 3) + 1], form_id: src === 'Website' ? form : null,
    created_at: daysAgo(Math.floor(i * 2.1), 5 + (i % 10)), city: rnd(['Mumbai', 'Delhi', 'Bengaluru', 'Pune', 'Kochi', 'Ahmedabad']), country: 'India' };
  lead.score = scoreLead(lead); lead.rating = rateFromScore(lead.score); lead.updated_at = lead.created_at; lead.last_activity_at = lead.created_at;
  const id = q.insert('leads', lead);
  q.insert('activities', { type: 'system', subject: lead.form_id ? 'Lead captured from "Website free-trial signup"' : `Lead created (${src})`, related_type: 'lead', related_id: id, occurred_at: lead.created_at, created_at: lead.created_at });
  if (lead.status !== 'new') q.insert('activities', { type: 'call', subject: 'Intro call', outcome: rnd(['Connected', 'No answer', 'Left voicemail']), duration_min: 8, body: 'Discussed current setup and number of locations.', related_type: 'lead', related_id: id, user_id: lead.owner_id, occurred_at: daysAgo(Math.max(0, Math.floor(i * 2.1) - 1)) });
  if (i < 6) q.insert('tasks', { title: `Call ${f} ${l}`, type: 'call', priority: lead.rating === 'hot' ? 'high' : 'normal', due_at: localIn(i - 2, 11 + i), assigned_to: lead.owner_id, related_type: 'lead', related_id: id, created_by: admin.id });
});
deals.forEach((d, i) => {
  q.insert('activities', { type: rnd(['meeting', 'call', 'email']), subject: rnd(['Product demo', 'Pricing discussion', 'Follow-up on proposal', 'Requirements call']), body: 'Good engagement. Next step agreed.', related_type: 'deal', related_id: d, user_id: users[(i % 3) + 1], occurred_at: daysAgo(i + 2) });
  if (i % 2) q.insert('tasks', { title: rnd(['Send revised proposal', 'Schedule demo with team', 'Follow up on contract', 'Share case study']), type: 'follow_up', due_at: localIn(i - 3, 15), assigned_to: users[(i % 3) + 1], related_type: 'deal', related_id: d, created_by: admin.id });
});
const tpl1 = q.get('SELECT id FROM email_templates WHERE org_id=? ORDER BY id LIMIT 1', ORG).id;
q.run('UPDATE forms SET autoresponder_template_id=? WHERE id=?', tpl1, form);
const quoteId = q.insert('quotes', { public_token: randomKey(18), number: 'Q-2026-0001', title: 'Enterprise rollout – 100 users', deal_id: deals[1], contact_id: contacts[1], company_id: companies[1], status: 'sent', currency: 'INR', subtotal: 2445000, tax_total: 440100, total: 2885100, created_by: users[1], valid_until: dateIn(20), terms: 'Payment due within 15 days of acceptance.' });
q.insert('quote_items', { quote_id: quoteId, description: 'Enterprise plan (per user / year)', qty: 100, unit_price: 24000, tax_rate: 18, position: 0 });
q.insert('quote_items', { quote_id: quoteId, description: 'Onboarding & data migration', qty: 1, unit_price: 45000, tax_rate: 18, position: 1 });
q.insert('automations', { name: 'Hot website lead → same-day call', trigger: 'lead.created', conditions: JSON.stringify([{ field: 'rating', op: 'equals', value: 'hot' }]),
  actions: JSON.stringify([{ type: 'create_task', title: 'Call {{first_name}} from {{company}} — hot lead', due_in_days: 0, priority: 'high' }, { type: 'add_tag', tag: 'hot-inbound' }]) });
q.insert('automations', { name: 'Every new lead → follow-up in 2 days', trigger: 'lead.created', conditions: '[]', actions: JSON.stringify([{ type: 'create_task', title: 'Follow up with {{first_name}}', due_in_days: 2 }]) });

// Sequence + custom fields demo
const tpls = q.all('SELECT id FROM email_templates WHERE org_id=? ORDER BY id', ORG).map(t => t.id);
const seqId = q.insert('sequences', { name: 'New website lead follow-up', created_by: admin.id });
[[0, 'email', tpls[0]], [2, 'email', tpls[1]], [3, 'task', null, 'Call {{first_name}} — no reply to emails yet'], [5, 'email', tpls[3]]]
  .forEach(([d, kind, t, title], i) => q.insert('sequence_steps', { sequence_id: seqId, position: i, delay_days: d, kind, template_id: t, task_title: title || null }));
q.insert('custom_fields', { entity: 'leads', key: 'store_count', label: 'Number of stores', type: 'number', show_in_list: 1, position: 1 });
q.insert('custom_fields', { entity: 'leads', key: 'budget', label: 'Budget', type: 'select', options: JSON.stringify(['Under ₹1 lakh', '₹1–5 lakh', '₹5–20 lakh', 'Over ₹20 lakh']), show_in_list: 1, position: 2 });
q.insert('custom_fields', { entity: 'deals', key: 'decision_date', label: 'Decision date', type: 'date', position: 1 });
q.insert('custom_fields', { entity: 'contacts', key: 'preferred_language', label: 'Preferred language', type: 'select', options: JSON.stringify(['English', 'Hindi', 'Tamil', 'Telugu', 'Marathi', 'Bengali']), position: 1 });
q.run(`UPDATE leads SET cf=json_object('store_count', 3 + (id % 9), 'budget', CASE id % 4 WHEN 0 THEN 'Under ₹1 lakh' WHEN 1 THEN '₹1–5 lakh' WHEN 2 THEN '₹5–20 lakh' ELSE 'Over ₹20 lakh' END) WHERE org_id=? AND company_name IS NOT NULL`, ORG);
console.log(`Demo data added to company #${ORG}.`);
if (created.length) console.log('Sign in with:\n  ' + created.join('\n  '));
}
