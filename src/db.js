'use strict';
// SQLite storage using Node's built-in driver (node:sqlite). Every business table carries org_id so one installation
// can serve one company (private install) or many companies (SaaS) with fully separated data.
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { orgId, maybeOrgId } = require('./context');
const { encrypt, decrypt } = require('./secret');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'crm.sqlite');
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orgs (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, slug TEXT NOT NULL UNIQUE, plan TEXT NOT NULL DEFAULT 'free',
  status TEXT NOT NULL DEFAULT 'active', trial_ends_at TEXT, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'sales', active INTEGER NOT NULL DEFAULT 1,
  phone TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  expires_at TEXT NOT NULL, used_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS api_tokens (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, prefix TEXT NOT NULL, last_used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, domain TEXT, website TEXT, industry TEXT, size TEXT,
  phone TEXT, address TEXT, city TEXT, country TEXT, annual_revenue REAL, owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  tags TEXT, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, first_name TEXT, last_name TEXT, email TEXT COLLATE NOCASE, phone TEXT, title TEXT,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL, owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  lifecycle TEXT NOT NULL DEFAULT 'prospect', source TEXT, city TEXT, country TEXT, linkedin TEXT,
  tags TEXT, notes TEXT, do_not_email INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), last_activity_at TEXT
);
CREATE TABLE IF NOT EXISTS forms (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, public_key TEXT NOT NULL UNIQUE, secret_key TEXT NOT NULL UNIQUE,
  allowed_origins TEXT NOT NULL DEFAULT '*', default_source TEXT NOT NULL DEFAULT 'Website',
  assign_mode TEXT NOT NULL DEFAULT 'round_robin', default_owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  redirect_url TEXT, success_message TEXT, autoresponder_template_id INTEGER,
  hosted_fields TEXT, active INTEGER NOT NULL DEFAULT 1, submissions INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pipeline_stages (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, probability INTEGER NOT NULL DEFAULT 10,
  position INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'open'
);
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, first_name TEXT, last_name TEXT, email TEXT COLLATE NOCASE, phone TEXT, company_name TEXT,
  title TEXT, website TEXT, city TEXT, country TEXT, source TEXT, status TEXT NOT NULL DEFAULT 'new', rating TEXT,
  score INTEGER NOT NULL DEFAULT 0, owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, message TEXT,
  utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_term TEXT, utm_content TEXT,
  landing_page TEXT, referrer TEXT, ip TEXT, user_agent TEXT, form_id INTEGER REFERENCES forms(id) ON DELETE SET NULL,
  custom TEXT, tags TEXT, lost_reason TEXT, submissions INTEGER NOT NULL DEFAULT 1,
  converted_contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL, converted_deal_id INTEGER, converted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')), last_activity_at TEXT
);
CREATE TABLE IF NOT EXISTS deals (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, title TEXT NOT NULL, value REAL NOT NULL DEFAULT 0, currency TEXT,
  stage_id INTEGER REFERENCES pipeline_stages(id) ON DELETE SET NULL, probability INTEGER, expected_close TEXT,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL, company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open', lost_reason TEXT, source TEXT, notes TEXT, tags TEXT, closed_at TEXT,
  stage_changed_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, type TEXT NOT NULL DEFAULT 'note', subject TEXT, body TEXT, outcome TEXT, duration_min INTEGER,
  related_type TEXT, related_id INTEGER, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  occurred_at TEXT NOT NULL DEFAULT (datetime('now')), created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, title TEXT NOT NULL, description TEXT, type TEXT NOT NULL DEFAULT 'todo', due_at TEXT,
  priority TEXT NOT NULL DEFAULT 'normal', status TEXT NOT NULL DEFAULT 'open',
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL, created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  related_type TEXT, related_id INTEGER, reminder_sent INTEGER NOT NULL DEFAULT 0, completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, sku TEXT, price REAL NOT NULL DEFAULT 0, tax_rate REAL NOT NULL DEFAULT 0,
  unit TEXT, description TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, number TEXT NOT NULL, title TEXT, deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL, company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft', currency TEXT, discount_pct REAL NOT NULL DEFAULT 0, notes TEXT, terms TEXT,
  valid_until TEXT, subtotal REAL NOT NULL DEFAULT 0, tax_total REAL NOT NULL DEFAULT 0, total REAL NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS quote_items (
  id INTEGER PRIMARY KEY, quote_id INTEGER NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL, description TEXT NOT NULL,
  qty REAL NOT NULL DEFAULT 1, unit_price REAL NOT NULL DEFAULT 0, tax_rate REAL NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS email_templates (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS automations (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, trigger TEXT NOT NULL, conditions TEXT NOT NULL DEFAULT '[]',
  actions TEXT NOT NULL DEFAULT '[]', active INTEGER NOT NULL DEFAULT 1, runs INTEGER NOT NULL DEFAULT 0, last_run_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS webhooks (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, url TEXT NOT NULL, events TEXT NOT NULL DEFAULT 'lead.created',
  format TEXT NOT NULL DEFAULT 'json', secret TEXT, active INTEGER NOT NULL DEFAULT 1, last_status TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS org_settings ( org_id INTEGER NOT NULL, key TEXT NOT NULL, value TEXT, PRIMARY KEY (org_id, key) );
CREATE TABLE IF NOT EXISTS platform_settings ( key TEXT PRIMARY KEY, value TEXT );
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, org_id INTEGER, user_id INTEGER, action TEXT NOT NULL, entity TEXT, entity_id INTEGER, details TEXT, ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS custom_fields (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, entity TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'text', options TEXT, required INTEGER NOT NULL DEFAULT 0, show_in_list INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE (org_id, entity, key)
);
CREATE TABLE IF NOT EXISTS sequences (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, name TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  stop_on_activity INTEGER NOT NULL DEFAULT 1, created_by INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sequence_steps (
  id INTEGER PRIMARY KEY, sequence_id INTEGER NOT NULL REFERENCES sequences(id) ON DELETE CASCADE, position INTEGER NOT NULL DEFAULT 0,
  delay_days REAL NOT NULL DEFAULT 1, kind TEXT NOT NULL DEFAULT 'email', template_id INTEGER, task_title TEXT
);
CREATE TABLE IF NOT EXISTS enrollments (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, sequence_id INTEGER NOT NULL REFERENCES sequences(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'active', step_index INTEGER NOT NULL DEFAULT 0,
  next_run_at TEXT, enrolled_by INTEGER, stop_reason TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS email_messages (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, activity_id INTEGER, to_email TEXT, subject TEXT,
  related_type TEXT, related_id INTEGER, opened_at TEXT, open_count INTEGER NOT NULL DEFAULT 0, clicked_at TEXT,
  click_count INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS suppressions (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, email_hash TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, email_hash)
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT,
  title TEXT NOT NULL, body TEXT, link TEXT, read_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, lead_id INTEGER, task_id INTEGER,
  name TEXT, email TEXT, phone TEXT, company TEXT, notes TEXT, starts_at TEXT NOT NULL, duration_min INTEGER NOT NULL DEFAULT 30,
  token TEXT NOT NULL UNIQUE, status TEXT NOT NULL DEFAULT 'confirmed', created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;
db.exec(SCHEMA);

// ---------- Migrations (idempotent): upgrade a v1 single-company database in place ----------
const colsOf = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
function ensureColumn(table, col, def) { if (!colsOf(table).includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); }
const SCOPED = ['users', 'companies', 'contacts', 'forms', 'pipeline_stages', 'leads', 'deals', 'activities', 'tasks', 'products',
  'quotes', 'email_templates', 'automations', 'webhooks', 'audit_log', 'api_tokens', 'custom_fields', 'sequences', 'enrollments',
  'email_messages', 'suppressions', 'notifications', 'bookings'];
const SCOPED_SET = new Set(SCOPED);
(function migrate() {
  const hadV1Settings = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='settings'").get();
  for (const t of SCOPED) ensureColumn(t, 'org_id', 'INTEGER NOT NULL DEFAULT 1');
  const extra = {
    users: ['is_platform_admin INTEGER NOT NULL DEFAULT 0', 'totp_secret TEXT', 'totp_enabled INTEGER NOT NULL DEFAULT 0', 'recovery_codes TEXT',
      'failed_logins INTEGER NOT NULL DEFAULT 0', 'locked_until TEXT', 'theme TEXT', 'booking TEXT', 'password_changed_at TEXT', 'invited_at TEXT'],
    sessions: ['user_agent TEXT', 'ip TEXT', 'last_seen_at TEXT'],
    companies: ['cf TEXT'], deals: ['cf TEXT'],
    contacts: ['cf TEXT', 'consent_marketing INTEGER', 'consent_at TEXT', 'consent_text TEXT', 'consent_source TEXT', 'unsubscribed_at TEXT'],
    leads: ['cf TEXT', 'consent_marketing INTEGER', 'consent_at TEXT', 'consent_text TEXT', 'consent_source TEXT', 'unsubscribed_at TEXT'],
    tasks: ['duration_min INTEGER'],
    quotes: ['public_token TEXT', 'viewed_at TEXT', 'view_count INTEGER NOT NULL DEFAULT 0', 'accepted_name TEXT', 'accepted_at TEXT',
      'accepted_ip TEXT', 'decline_reason TEXT', 'responded_at TEXT'],
    forms: ['consent_mode TEXT NOT NULL DEFAULT \'none\'', 'consent_text TEXT'],
  };
  for (const [t, defs] of Object.entries(extra)) for (const d of defs) ensureColumn(t, d.split(' ')[0], d.slice(d.indexOf(' ') + 1));
  // Generic safety net: add any column the current schema has that an older database is missing.
  const ref = new DatabaseSync(':memory:');
  ref.exec(SCHEMA);
  for (const { name: t } of ref.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
    const have = colsOf(t);
    for (const c of ref.prepare(`PRAGMA table_info(${t})`).all()) {
      if (have.includes(c.name) || c.pk) continue;
      const dflt = c.dflt_value !== null ? c.dflt_value : (c.notnull ? (/INT|REAL/i.test(c.type) ? '0' : "''") : null);
      db.exec(`ALTER TABLE ${t} ADD COLUMN ${c.name} ${c.type}${c.notnull ? ' NOT NULL' : ''}${dflt !== null ? ` DEFAULT ${/^\(/.test(dflt) ? "''" : dflt}` : ''}`);
    }
  }
  ref.close();
  if (hadV1Settings) {
    // v1 kept one company's settings in "settings": move them into organisation #1.
    if (!db.prepare('SELECT 1 FROM orgs WHERE id=1').get()) {
      let brand = 'My Company';
      try { brand = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='company_brand'").get().value) || brand; } catch {}
      db.prepare("INSERT INTO orgs (id,name,slug,plan,status) VALUES (1,?,?, 'free','active')").run(brand, 'default');
    }
    db.exec("INSERT OR IGNORE INTO org_settings (org_id,key,value) SELECT 1,key,value FROM settings; DROP TABLE settings;");
    db.exec("UPDATE users SET is_platform_admin=1 WHERE id=(SELECT MIN(id) FROM users WHERE role='admin')");
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_users_org ON users(org_id);
    CREATE INDEX IF NOT EXISTS idx_leads_org ON leads(org_id, status);
    CREATE INDEX IF NOT EXISTS idx_leads_email ON leads(org_id, email);
    CREATE INDEX IF NOT EXISTS idx_leads_owner ON leads(owner_id);
    CREATE INDEX IF NOT EXISTS idx_contacts_org ON contacts(org_id, email);
    CREATE INDEX IF NOT EXISTS idx_companies_org ON companies(org_id);
    CREATE INDEX IF NOT EXISTS idx_deals_org ON deals(org_id, stage_id);
    CREATE INDEX IF NOT EXISTS idx_activities_rel ON activities(org_id, related_type, related_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_org ON tasks(org_id, assigned_to, status);
    CREATE INDEX IF NOT EXISTS idx_tasks_rel ON tasks(org_id, related_type, related_id);
    CREATE INDEX IF NOT EXISTS idx_quotes_org ON quotes(org_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_quotes_token ON quotes(public_token);
    CREATE INDEX IF NOT EXISTS idx_enroll_due ON enrollments(status, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, read_at);
    CREATE INDEX IF NOT EXISTS idx_audit_org ON audit_log(org_id, id);
  `);
  db.exec('PRAGMA user_version = 2');
})();

// ---------- Query helpers ----------
function norm(params) {
  return params.map(v => v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0)
    : (v !== null && typeof v === 'object') ? JSON.stringify(v) : v);
}
const cache = new Map();
function stmt(sql) { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; }
const q = {
  all: (sql, ...p) => stmt(sql).all(...norm(p)),
  get: (sql, ...p) => stmt(sql).get(...norm(p)),
  run: (sql, ...p) => stmt(sql).run(...norm(p)),
  // Inserts into company-scoped tables always get the current organisation, so data can never land in the wrong company.
  insert(table, obj) {
    if (SCOPED_SET.has(table) && obj.org_id === undefined) obj = { ...obj, org_id: orgId() };
    const keys = Object.keys(obj).filter(k => obj[k] !== undefined);
    const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
    return Number(stmt(sql).run(...norm(keys.map(k => obj[k]))).lastInsertRowid);
  },
  // Updates on scoped tables are always restricted to the current organisation.
  update(table, id, obj) {
    const keys = Object.keys(obj).filter(k => obj[k] !== undefined && k !== 'org_id' && k !== 'id');
    if (!keys.length) return 0;
    const scoped = SCOPED_SET.has(table);
    const sql = `UPDATE ${table} SET ${keys.map(k => `${k}=?`).join(',')} WHERE id=?${scoped ? ' AND org_id=?' : ''}`;
    return stmt(sql).run(...norm([...keys.map(k => obj[k]), id, ...(scoped ? [orgId()] : [])])).changes;
  },
  tx(fn) {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};

// ---------- Settings ----------
// Credentials are encrypted at rest.
const SECRET_KEYS = new Set(['brevo_api_key', 'resend_api_key', 'smtp_pass', 'telegram_bot_token']);
function getSetting(key, fallback = null, org = maybeOrgId()) {
  if (!org) return fallback;
  const r = q.get('SELECT value FROM org_settings WHERE org_id=? AND key=?', org, key);
  if (!r) return fallback;
  let v; try { v = JSON.parse(r.value); } catch { v = r.value; }
  return SECRET_KEYS.has(key) ? decrypt(v) : v;
}
function setSetting(key, value, org = orgId()) {
  if (SECRET_KEYS.has(key) && value) value = encrypt(value);
  q.run('INSERT INTO org_settings (org_id,key,value) VALUES (?,?,?) ON CONFLICT(org_id,key) DO UPDATE SET value=excluded.value', org, key, JSON.stringify(value));
}
const PLATFORM_SECRET = new Set(['smtp_pass', 'brevo_api_key', 'resend_api_key']);
function getPlatform(key, fallback = null) {
  const r = q.get('SELECT value FROM platform_settings WHERE key=?', key);
  if (!r) return fallback;
  let v; try { v = JSON.parse(r.value); } catch { v = r.value; }
  return PLATFORM_SECRET.has(key) ? decrypt(v) : v;
}
function setPlatform(key, value) {
  if (PLATFORM_SECRET.has(key) && value) value = encrypt(value);
  q.run('INSERT INTO platform_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value));
}

const ORG_DEFAULTS = {
  company_brand: 'My Company', currency: 'INR', visibility: 'all', timezone: 'Asia/Kolkata', brand_color: '', brand_logo: '',
  email_provider: 'none', email_from: '', email_from_name: '', brevo_api_key: '', resend_api_key: '',
  smtp_host: '', smtp_port: 465, smtp_user: '', smtp_pass: '', telegram_bot_token: '', telegram_chat_id: '',
  quote_prefix: 'Q-', quote_terms: 'Payment due within 15 days of acceptance.', quote_accept_wins_deal: true,
  lead_score_hot: 60, lead_score_warm: 30, require_2fa: false, retention_months: 0, email_tracking: true,
  email_footer: '', privacy_url: '',
};
const PLATFORM_DEFAULTS = {
  platform_name: 'Munshi CRM', signup_open: true, backup_keep_days: 14,
  email_provider: 'none', email_from: '', email_from_name: '', smtp_host: '', smtp_port: 465, smtp_user: '', smtp_pass: '',
  brevo_api_key: '', resend_api_key: '',
};
for (const [k, v] of Object.entries(PLATFORM_DEFAULTS)) if (getPlatform(k) === null) setPlatform(k, v);

// Everything a brand-new company needs: pipeline, templates and settings.
function seedOrgDefaults(org, brand) {
  for (const [k, v] of Object.entries(ORG_DEFAULTS)) if (getSetting(k, null, org) === null) setSetting(k, v, org);
  if (brand) setSetting('company_brand', brand, org);
  if (!q.get('SELECT 1 FROM pipeline_stages WHERE org_id=?', org)) {
    [['New', 10, 'open'], ['Qualified', 25, 'open'], ['Demo / Meeting', 40, 'open'], ['Proposal Sent', 60, 'open'],
     ['Negotiation', 80, 'open'], ['Won', 100, 'won'], ['Lost', 0, 'lost']]
      .forEach(([name, probability, kind], i) => q.insert('pipeline_stages', { org_id: org, name, probability, kind, position: i }));
  }
  if (!q.get('SELECT 1 FROM email_templates WHERE org_id=?', org)) {
    const t = (name, subject, body) => q.insert('email_templates', { org_id: org, name, subject, body });
    t('Welcome / thanks for signing up', 'Thanks for signing up, {{first_name}}!', 'Hi {{first_name}},\n\nThanks for signing up with {{company_brand}}. I\'m {{user_name}} and I\'ll be your point of contact.\n\nIs there a good time this week for a quick 15-minute call to understand what you\'re looking for?\n\nBest,\n{{user_name}}');
    t('Follow-up after no reply', 'Quick follow-up', 'Hi {{first_name}},\n\nJust following up on my last note — happy to answer any questions about {{company_brand}}.\n\nBest,\n{{user_name}}');
    t('Proposal sent', 'Your proposal from {{company_brand}}', 'Hi {{first_name}},\n\nAs discussed, please find the proposal details below. Let me know if anything needs adjusting.\n\nBest,\n{{user_name}}');
    t('Last check-in', 'Should I close your file?', 'Hi {{first_name}},\n\nI haven\'t heard back, so I\'ll assume now isn\'t the right time. If that changes, just reply to this email.\n\nBest,\n{{user_name}}');
  }
}
for (const o of q.all('SELECT id FROM orgs')) seedOrgDefaults(o.id); // fills any settings added in newer versions

const MODE = (process.env.CRM_MODE || 'single').toLowerCase() === 'saas' ? 'saas' : 'single';

module.exports = { db, q, getSetting, setSetting, getPlatform, setPlatform, seedOrgDefaults, DB_PATH, DATA_DIR, MODE, SCOPED, SECRET_KEYS };
