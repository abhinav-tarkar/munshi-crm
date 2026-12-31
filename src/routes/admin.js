'use strict';
// Company administration: website forms, settings & branding, privacy requests, data export, booking setup.
const fs = require('node:fs');
const path = require('node:path');
const { q, db, getSetting, setSetting, DB_PATH, MODE, SCOPED } = require('../db');
const { orgId } = require('../context');
const { HttpError, send } = require('../http');
const auth = require('../auth');
const { EVENTS, postWebhook, notifyText } = require('../services/events');
const { sendEmail, isConfigured } = require('../services/email');
const { suppress, emailHash } = require('../services/leads');
const sequences = require('../services/sequences');
const cf = require('../services/customfields');
const { localToday } = require('../time');
const { audit, pick, canSee, orgRow, guardRequired } = require('./common');
const { ENTITIES } = require('../entities');

const FORM_FIELDS = ['name', 'allowed_origins', 'default_source', 'assign_mode', 'default_owner_id', 'redirect_url', 'success_message',
  'autoresponder_template_id', 'hosted_fields', 'active', 'consent_mode', 'consent_text'];
const SECRET_SETTINGS = ['brevo_api_key', 'resend_api_key', 'smtp_pass', 'telegram_bot_token'];
const EDITABLE = ['company_brand', 'currency', 'visibility', 'timezone', 'email_provider', 'email_from', 'email_from_name',
  'brevo_api_key', 'resend_api_key', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass', 'telegram_bot_token', 'telegram_chat_id',
  'telegram_events', 'quote_prefix', 'quote_terms', 'quote_accept_wins_deal', 'lead_score_hot', 'lead_score_warm', 'lead_sources', 'lost_reasons',
  'brand_color', 'brand_logo', 'require_2fa', 'retention_months', 'email_tracking', 'email_footer', 'privacy_url'];
const MASK = '••••••••';

module.exports = function (r) {
  // ---------- Website forms ----------
  r.get('/api/forms', ({ user }) => { auth.requireRole(user, 'manager'); return { rows: q.all(`SELECT f.*, u.name AS default_owner_name, (SELECT COUNT(*) FROM leads WHERE form_id=f.id AND org_id=f.org_id) AS lead_count,
    (SELECT MAX(COALESCE(updated_at, created_at)) FROM leads WHERE form_id=f.id AND org_id=f.org_id) AS last_lead_at FROM forms f LEFT JOIN users u ON u.id=f.default_owner_id WHERE f.org_id=? ORDER BY f.id`, orgId()) }; });
  function cleanForm(data) {
    if (data.assign_mode !== undefined && data.assign_mode !== null && !['round_robin', 'owner'].includes(data.assign_mode)) throw new HttpError(400, 'Invalid assignment');
    if (data.consent_mode !== undefined && data.consent_mode !== null && !['none', 'checkbox', 'required'].includes(data.consent_mode)) throw new HttpError(400, 'Invalid consent option');
    if (data.redirect_url && !/^https?:\/\//.test(data.redirect_url)) throw new HttpError(400, 'Redirect must start with https://');
    require('../entities').assertRefs(data);
  }
  r.post('/api/forms', ({ user, body }) => {
    auth.requireRole(user, 'admin');
    const data = pick(body, FORM_FIELDS);
    if (!data.name) throw new HttpError(400, 'Name is required');
    cleanForm(data);
    data.public_key = 'pk_' + auth.randomKey(18); data.secret_key = 'sk_' + auth.randomKey(24);
    data.allowed_origins = data.allowed_origins || '*';
    guardRequired('forms', data, true);
    const id = q.insert('forms', data);
    audit(user, 'create', 'forms', id);
    return q.get('SELECT * FROM forms WHERE id=? AND org_id=?', id, orgId());
  });
  r.put('/api/forms/:id', ({ user, body, params }) => {
    auth.requireRole(user, 'admin');
    const data = pick(body, FORM_FIELDS);
    cleanForm(data);
    if (body.rotate_secret) data.secret_key = 'sk_' + auth.randomKey(24);
    guardRequired('forms', data, false);
    if (!q.update('forms', Number(params.id), data)) throw new HttpError(404, 'Not found');
    audit(user, 'update', 'forms', Number(params.id));
    return q.get('SELECT * FROM forms WHERE id=? AND org_id=?', Number(params.id), orgId());
  });
  r.delete('/api/forms/:id', ({ user, params }) => { auth.requireRole(user, 'admin'); q.run('DELETE FROM forms WHERE id=? AND org_id=?', Number(params.id), orgId()); audit(user, 'delete', 'forms', Number(params.id)); return { ok: true }; });

  // ---------- Settings & branding ----------
  r.get('/api/settings', ({ user }) => {
    auth.requireRole(user, 'admin');
    const out = {};
    for (const k of EDITABLE) { const v = getSetting(k, ''); out[k] = SECRET_SETTINGS.includes(k) && v ? MASK : v; }
    out.mode = MODE;
    if (MODE === 'single' && user.is_platform_admin) out.db_path = DB_PATH;
    return out;
  });
  r.put('/api/settings', ({ user, body }) => {
    auth.requireRole(user, 'admin');
    for (const k of EDITABLE) {
      if (!(k in body)) continue;
      let v = body[k];
      if (SECRET_SETTINGS.includes(k) && v === MASK) continue;
      if (k === 'email_provider' && !['none', 'brevo', 'resend', 'smtp'].includes(v)) throw new HttpError(400, 'Unknown email provider');
      if (k === 'visibility' && !['all', 'own'].includes(v)) throw new HttpError(400, 'Invalid visibility');
      if (k === 'brand_color' && v && !/^#[0-9a-f]{6}$/i.test(v)) throw new HttpError(400, 'Brand colour must look like #7a3a44');
      if (k === 'brand_logo' && v) {
        if (!/^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v)) throw new HttpError(400, 'Logo must be a PNG, JPG, WebP or SVG image');
        if (v.length > 300000) throw new HttpError(400, 'Logo must be under about 200 KB');
        if (v.startsWith('data:image/svg') && /<script|on\w+=|javascript:/i.test(Buffer.from(v.split(',')[1], 'base64').toString('utf8'))) throw new HttpError(400, 'That SVG contains scripts');
      }
      if (k === 'timezone') { try { new Intl.DateTimeFormat('en', { timeZone: v }); } catch { throw new HttpError(400, 'Unknown time zone'); } }
      if (k === 'retention_months') { v = Math.max(0, Math.min(120, Number(v) || 0)); }
      if (k === 'company_brand') { if (!v) throw new HttpError(400, 'Company name is required'); q.run('UPDATE orgs SET name=? WHERE id=?', String(v).slice(0, 100), orgId()); }
      setSetting(k, v);
    }
    audit(user, 'update', 'settings', null, Object.keys(body).filter(k => !SECRET_SETTINGS.includes(k) && k !== 'brand_logo'));
    return { ok: true };
  });
  r.get('/api/meta', () => {
    const org = orgId();
    return {
      events: EVENTS,
      lead_sources: getSetting('lead_sources', ['Website', 'Referral', 'Cold call', 'Email campaign', 'Social media', 'Event', 'Partner', 'Advertisement', 'Booking page', 'Manual', 'CSV import']),
      lost_reasons: getSetting('lost_reasons', ['Price too high', 'Chose competitor', 'No budget', 'No decision / went silent', 'Not a fit', 'Timing']),
      stages: q.all('SELECT * FROM pipeline_stages WHERE org_id=? ORDER BY position', org),
      users: q.all("SELECT id,name,role,active FROM users WHERE org_id=? ORDER BY name", org),
      templates: q.all('SELECT id,name FROM email_templates WHERE org_id=? ORDER BY name', org),
      sequences: q.all('SELECT id,name,active FROM sequences WHERE org_id=? ORDER BY name', org),
      custom_fields: cf.allDefs(),
    };
  });
  r.post('/api/webhooks/:id/test', async ({ user, params }) => {
    auth.requireRole(user, 'admin');
    const h = q.get('SELECT * FROM webhooks WHERE id=? AND org_id=?', Number(params.id), orgId());
    if (!h) throw new HttpError(404, 'Not found');
    await postWebhook(h, 'lead.created', { id: 0, first_name: 'Test', last_name: 'Lead', email: 'test@example.com', company_name: 'Example Ltd', source: 'Test', score: 50 });
    return { ok: true, status: q.get('SELECT last_status FROM webhooks WHERE id=?', h.id).last_status };
  });
  r.post('/api/notify/test', async ({ user }) => {
    auth.requireRole(user, 'admin');
    if (!getSetting('telegram_bot_token') || !getSetting('telegram_chat_id')) throw new HttpError(400, 'Telegram bot token and chat ID are not set');
    await notifyText('✅ Test alert from your CRM');
    return { ok: true };
  });
  r.post('/api/email/test', async ({ user }) => {
    auth.requireRole(user, 'admin');
    if (!isConfigured()) throw new HttpError(400, 'Email sending is not set up yet');
    const res = await sendEmail({ to: user.email, subject: 'CRM test email', text: 'This is a test email from your CRM.\n\nIf you can read this, email sending works.' });
    return { ok: true, to: user.email, ...res };
  });
  r.get('/api/audit', ({ user, query }) => {
    auth.requireRole(user, 'admin');
    // One record's own log, for the consent drawer. Privacy actions name the record in the singular, so both spellings count.
    if (query.entity && query.entity_id) {
      const plural = { lead: 'leads', contact: 'contacts' }[query.entity] || query.entity;
      return { rows: q.all('SELECT a.id, a.action, a.details, a.created_at, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.org_id=? AND a.entity IN (?,?) AND a.entity_id=? ORDER BY a.id DESC LIMIT 100', orgId(), query.entity, plural, Number(query.entity_id)) };
    }
    return { rows: q.all('SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id=a.user_id WHERE a.org_id=? ORDER BY a.id DESC LIMIT ? OFFSET ?', orgId(), Math.min(Number(query.limit) || 200, 1000), Number(query.offset) || 0) };
  });

  // ---------- Company data export (portability) and full backup ----------
  r.get('/api/export/all', ({ user, res }) => {
    auth.requireRole(user, 'admin');
    const org = orgId(), out = { exported_at: new Date().toISOString(), organisation: orgRow() };
    for (const t of SCOPED) {
      if (['audit_log', 'api_tokens', 'notifications'].includes(t)) continue;
      out[t] = q.all(`SELECT * FROM ${t} WHERE org_id=?`, org).map(r0 => { delete r0.password_hash; delete r0.totp_secret; delete r0.recovery_codes; delete r0.secret_key; return r0; });
    }
    out.quote_items = q.all('SELECT qi.* FROM quote_items qi JOIN quotes qu ON qu.id=qi.quote_id WHERE qu.org_id=?', org);
    out.sequence_steps = q.all('SELECT st.* FROM sequence_steps st JOIN sequences s ON s.id=st.sequence_id WHERE s.org_id=?', org);
    audit(user, 'export_all', 'organisation', org);
    send(res, 200, JSON.stringify(out, null, 1), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="crm-export-${localToday()}.json"` });
  });
  r.get('/api/backup', ({ user, res }) => {
    auth.requirePlatformAdmin(user); // a full database file contains every company's data
    const file = path.join(path.dirname(DB_PATH), `backup-${Date.now()}.sqlite`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const buf = fs.readFileSync(file); fs.unlinkSync(file);
    audit(user, 'backup', 'database', null);
    send(res, 200, buf, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="crm-backup-${localToday()}.sqlite"` });
  });

  // ---------- Privacy: access & erasure requests (DPDP Act 2023 / GDPR) ----------
  const PERSON = { lead: 'leads', contact: 'contacts' };
  function personRecords(type, id) {
    const org = orgId();
    const rec = q.get(`SELECT * FROM ${PERSON[type]} WHERE id=? AND org_id=?`, id, org);
    if (!rec) throw new HttpError(404, 'Not found');
    const email = rec.email;
    const leads = email ? q.all('SELECT * FROM leads WHERE org_id=? AND email=?', org, email) : (type === 'lead' ? [rec] : []);
    const contacts = email ? q.all('SELECT * FROM contacts WHERE org_id=? AND email=?', org, email) : (type === 'contact' ? [rec] : []);
    return { rec, email, leads, contacts };
  }
  r.get('/api/privacy/:type/:id/export', ({ user, params, res }) => {
    auth.requireRole(user, 'manager');
    if (!PERSON[params.type] || !canSee(params.type, Number(params.id), user)) throw new HttpError(404, 'Not found');
    const { email, leads, contacts } = personRecords(params.type, Number(params.id));
    const org = orgId();
    const rel = (t, ids) => ids.length ? q.all(`SELECT type, subject, body, outcome, occurred_at FROM activities WHERE org_id=? AND related_type=? AND related_id IN (${ids.map(() => '?').join(',')})`, org, t, ...ids) : [];
    const cIds = contacts.map(c => c.id), lIds = leads.map(l => l.id);
    const deals = cIds.length ? q.all(`SELECT title, value, currency, status, created_at, closed_at FROM deals WHERE org_id=? AND contact_id IN (${cIds.map(() => '?').join(',')})`, org, ...cIds) : [];
    const strip = r0 => { const o = { ...r0 }; for (const k of ['org_id', 'owner_id', 'form_id', 'company_id', 'converted_contact_id', 'converted_deal_id', 'score', 'rating']) delete o[k]; return o; };
    const report = { generated_at: new Date().toISOString(), controller: getSetting('company_brand', ''), subject_email: email,
      leads: leads.map(strip), contacts: contacts.map(strip), deals, activities: [...rel('lead', lIds), ...rel('contact', cIds)],
      emails_tracked: email ? q.all('SELECT subject, created_at, opened_at, open_count, clicked_at FROM email_messages WHERE org_id=? AND to_email=?', org, email) : [],
      bookings: email ? q.all('SELECT starts_at, duration_min, status, notes FROM bookings WHERE org_id=? AND email=?', org, email) : [],
      unsubscribed: email ? !!q.get('SELECT 1 FROM suppressions WHERE org_id=? AND email_hash=?', org, emailHash(email)) : false };
    audit(user, 'privacy_export', params.type, Number(params.id));
    send(res, 200, JSON.stringify(report, null, 2), { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="personal-data-${params.type}-${params.id}.json"` });
  });
  r.post('/api/privacy/:type/:id/erase', ({ user, params, body }) => {
    auth.requireRole(user, 'admin');
    if (!PERSON[params.type] || !canSee(params.type, Number(params.id), user)) throw new HttpError(404, 'Not found');
    if (body.confirm !== 'ERASE') throw new HttpError(400, 'Type ERASE to confirm');
    const org = orgId();
    const { email, leads, contacts } = personRecords(params.type, Number(params.id));
    q.tx(() => {
      const wipe = { first_name: 'Erased', last_name: 'person', email: null, phone: null, city: null, country: null, tags: null, cf: null,
        consent_marketing: 0, consent_text: null, consent_at: null, consent_source: 'Erased on request', unsubscribed_at: new Date().toISOString() };
      for (const l of leads) {
        q.update('leads', l.id, { ...wipe, company_name: null, title: null, website: null, message: null, custom: null, ip: null, user_agent: null, landing_page: null, referrer: null, utm_term: null, utm_content: null, status: l.status === 'converted' ? 'converted' : 'unqualified' });
        q.run("UPDATE activities SET body='[erased]', subject=CASE WHEN type='system' THEN subject ELSE '[erased]' END WHERE org_id=? AND related_type='lead' AND related_id=?", org, l.id);
        sequences.stopFor('lead', l.id, 'Personal data erased');
      }
      for (const c of contacts) {
        q.update('contacts', c.id, { ...wipe, title: null, linkedin: null, notes: null, do_not_email: 1 });
        q.run("UPDATE activities SET body='[erased]', subject=CASE WHEN type='system' THEN subject ELSE '[erased]' END WHERE org_id=? AND related_type='contact' AND related_id=?", org, c.id);
        sequences.stopFor('contact', c.id, 'Personal data erased');
      }
      if (email) {
        q.run("UPDATE email_messages SET to_email=NULL, subject='[erased]' WHERE org_id=? AND to_email=?", org, email);
        q.run("UPDATE bookings SET name='Erased person', email=NULL, phone=NULL, company=NULL, notes=NULL WHERE org_id=? AND email=?", org, email);
        suppress(email, 'erased'); // remember (as a one-way hash) never to contact them again
      }
    });
    audit(user, 'privacy_erase', params.type, Number(params.id), { leads: leads.length, contacts: contacts.length });
    return { ok: true, leads: leads.length, contacts: contacts.length };
  });
  r.get('/api/privacy/suppressions', ({ user }) => {
    auth.requireRole(user, 'manager');
    return { count: q.get('SELECT COUNT(*) n FROM suppressions WHERE org_id=?', orgId()).n,
      recent: q.all('SELECT reason, created_at FROM suppressions WHERE org_id=? ORDER BY id DESC LIMIT 20', orgId()) };
  });

  // ---------- Booking page settings (per user) ----------
  const BOOKING_DEFAULT = { enabled: false, slug: '', title: 'Book a call', description: '', duration: 30, days: [1, 2, 3, 4, 5], start: '10:00', end: '18:00', buffer: 10, notice_hours: 4, max_days: 30, location: 'Google Meet / phone — details in the confirmation' };
  r.get('/api/booking', ({ user }) => {
    const u = q.get('SELECT booking, name FROM users WHERE id=?', user.id);
    let b = {}; try { b = JSON.parse(u.booking || '{}'); } catch {}
    return { ...BOOKING_DEFAULT, slug: (u.name || 'me').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + user.id, ...b, timezone: getSetting('timezone', 'UTC') };
  });
  r.put('/api/booking', ({ user, body }) => {
    const b = { ...BOOKING_DEFAULT, ...pick(body, Object.keys(BOOKING_DEFAULT)) };
    b.enabled = !!b.enabled;
    b.slug = String(b.slug || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    if (b.enabled && b.slug.length < 3) throw new HttpError(400, 'Choose a link name of at least 3 letters');
    b.duration = Math.max(10, Math.min(240, Number(b.duration) || 30));
    b.buffer = Math.max(0, Math.min(120, Number(b.buffer) || 0));
    b.notice_hours = Math.max(0, Math.min(720, Number(b.notice_hours) || 0));
    b.max_days = Math.max(1, Math.min(180, Number(b.max_days) || 30));
    b.days = (Array.isArray(b.days) ? b.days : []).map(Number).filter(d => d >= 0 && d <= 6);
    if (!/^\d{2}:\d{2}$/.test(b.start) || !/^\d{2}:\d{2}$/.test(b.end) || b.start >= b.end) throw new HttpError(400, 'Set a start time before the end time');
    for (const k of ['title', 'description', 'location']) b[k] = String(b[k] || '').slice(0, 300);
    // Booking links are global (they appear in public URLs), so they must be unique across the installation.
    const clash = b.enabled && q.all("SELECT id, booking FROM users WHERE id!=? AND booking LIKE ?", user.id, `%"slug":"${b.slug}"%`).some(x => { try { return JSON.parse(x.booking).slug === b.slug; } catch { return false; } });
    if (clash) throw new HttpError(409, 'That link name is taken — try another');
    q.run('UPDATE users SET booking=? WHERE id=?', JSON.stringify(b), user.id);
    return { ok: true, ...b };
  });
};
module.exports.FORM_FIELDS = FORM_FIELDS;
