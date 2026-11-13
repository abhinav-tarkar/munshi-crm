'use strict';
// Platform owner console (whoever runs the server): manage companies, sign-ups, platform email and backups.
const fs = require('node:fs');
const path = require('node:path');
const { q, getPlatform, setPlatform, MODE, SCOPED, DATA_DIR } = require('../db');
const { runAsOrg } = require('../context');
const { HttpError } = require('../http');
const auth = require('../auth');
const { EMAIL_RE } = require('../services/leads');
const { sendWith, sendSystem, platformConfigured, publicBase } = require('../services/email');
const { audit } = require('./common');
const { createOrg } = require('./auth');

const P_EDITABLE = ['platform_name', 'signup_open', 'backup_keep_days',
  'email_provider', 'email_from', 'email_from_name', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass', 'brevo_api_key', 'resend_api_key'];
const SECRET = ['smtp_pass', 'brevo_api_key', 'resend_api_key'];
const MASK = '••••••••';

module.exports = function (r) {
  r.get('/api/platform/orgs', ({ user }) => {
    auth.requirePlatformAdmin(user);
    return { mode: MODE, rows: q.all(`SELECT o.*,
      (SELECT COUNT(*) FROM users WHERE org_id=o.id AND active=1) AS users,
      (SELECT COUNT(*) FROM leads WHERE org_id=o.id) AS leads,
      (SELECT COUNT(*) FROM contacts WHERE org_id=o.id) AS contacts,
      (SELECT COUNT(*) FROM deals WHERE org_id=o.id) AS deals,
      (SELECT MAX(last_login_at) FROM users WHERE org_id=o.id) AS last_login,
      (SELECT email FROM users WHERE org_id=o.id AND role='admin' ORDER BY id LIMIT 1) AS admin_email
      FROM orgs o ORDER BY o.id DESC`) };
  });
  r.post('/api/platform/orgs', async ({ user, body, req }) => {
    auth.requirePlatformAdmin(user);
    if (MODE !== 'saas') throw new HttpError(400, 'Adding companies needs multi-company mode (CRM_MODE=saas)');
    const { company, name, email } = body;
    if (!company || !name || !EMAIL_RE.test(email || '')) throw new HttpError(400, 'Company, admin name and a valid email are required');
    if (q.get('SELECT 1 FROM users WHERE email=?', email.toLowerCase())) throw new HttpError(409, 'That email already has an account');
    const orgId = createOrg(String(company).slice(0, 100));
    const uid = q.insert('users', { org_id: orgId, name, email: email.toLowerCase(), role: 'admin', password_hash: '', invited_at: new Date().toISOString() });
    const token = auth.issueToken(uid, 'invite', 24 * 7);
    const link = `${publicBase() || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`}/#/invite/${token}`;
    let emailed = false;
    try { const res = await runAsOrg(orgId, () => sendSystem({ to: email, toName: name, subject: `Your ${getPlatform('platform_name', 'CRM')} account is ready`, text: `Hi ${name},\n\nAn account for ${company} has been created. Set your password and sign in here (valid for 7 days):\n${link}` })); emailed = !res.skipped; } catch {}
    runAsOrg(orgId, () => audit(user, 'org_created', 'org', orgId, { company, email }));
    return { id: orgId, invite_link: link, emailed };
  });
  r.put('/api/platform/orgs/:id', ({ user, body, params }) => {
    auth.requirePlatformAdmin(user);
    const id = Number(params.id);
    const org = q.get('SELECT * FROM orgs WHERE id=?', id);
    if (!org) throw new HttpError(404, 'Not found');
    const patch = {};
    if (body.status !== undefined) { if (!['active', 'suspended'].includes(body.status)) throw new HttpError(400, 'Invalid status'); if (id === user.org_id && body.status === 'suspended') throw new HttpError(400, 'You cannot suspend your own company'); patch.status = body.status; }
    if (body.notes !== undefined) patch.notes = String(body.notes || '').slice(0, 2000);
    if (body.name) patch.name = String(body.name).slice(0, 100);
    const keys = Object.keys(patch);
    if (keys.length) q.run(`UPDATE orgs SET ${keys.map(k => k + '=?').join(',')} WHERE id=?`, ...keys.map(k => patch[k]), id);
    if (patch.status === 'suspended') q.run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id=? AND is_platform_admin=0)', id);
    runAsOrg(id, () => audit(user, 'org_updated', 'org', id, patch));
    return { ok: true };
  });
  r.delete('/api/platform/orgs/:id', ({ user, body, params }) => {
    auth.requirePlatformAdmin(user);
    const id = Number(params.id);
    const org = q.get('SELECT * FROM orgs WHERE id=?', id);
    if (!org) throw new HttpError(404, 'Not found');
    if (id === user.org_id) throw new HttpError(400, 'You cannot delete your own company');
    if (body.confirm !== org.slug) throw new HttpError(400, `Type ${org.slug} to confirm`);
    q.tx(() => {
      q.run('DELETE FROM quote_items WHERE quote_id IN (SELECT id FROM quotes WHERE org_id=?)', id);
      q.run('DELETE FROM sequence_steps WHERE sequence_id IN (SELECT id FROM sequences WHERE org_id=?)', id);
      q.run('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE org_id=?)', id);
      q.run('DELETE FROM auth_tokens WHERE user_id IN (SELECT id FROM users WHERE org_id=?)', id);
      // Child tables first, users last (others reference users).
      for (const t of [...SCOPED.filter(t => t !== 'users' && t !== 'audit_log'), 'users']) q.run(`DELETE FROM ${t} WHERE org_id=?`, id);
      q.run('DELETE FROM org_settings WHERE org_id=?', id);
      q.run('DELETE FROM orgs WHERE id=?', id);
    });
    q.insert('audit_log', { org_id: user.org_id, user_id: user.id, action: 'org_deleted', entity: 'org', entity_id: id, details: JSON.stringify({ name: org.name }) });
    return { ok: true };
  });

  r.get('/api/platform/settings', ({ user }) => {
    auth.requirePlatformAdmin(user);
    const out = { mode: MODE };
    for (const k of P_EDITABLE) { const v = getPlatform(k, ''); out[k] = SECRET.includes(k) && v ? MASK : v; }
    out.email_ready = platformConfigured();
    const dir = path.join(DATA_DIR, 'backups');
    out.backups = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.sqlite')).sort().reverse().slice(0, 30) : [];
    out.backup_dir = dir;
    return out;
  });
  r.put('/api/platform/settings', ({ user, body }) => {
    auth.requirePlatformAdmin(user);
    for (const k of P_EDITABLE) {
      if (!(k in body)) continue;
      let v = body[k];
      if (SECRET.includes(k) && v === MASK) continue;
      if (k === 'email_provider' && !['none', 'smtp', 'brevo', 'resend'].includes(v)) throw new HttpError(400, 'Unknown email provider');
      if (k === 'backup_keep_days') v = Math.max(1, Math.min(365, Number(v) || 14));
      setPlatform(k, v);
    }
    q.insert('audit_log', { org_id: user.org_id, user_id: user.id, action: 'platform_settings', entity: 'platform', details: JSON.stringify(Object.keys(body).filter(k => !SECRET.includes(k))) });
    return { ok: true };
  });
  r.post('/api/platform/email/test', async ({ user }) => {
    auth.requirePlatformAdmin(user);
    if (!platformConfigured()) throw new HttpError(400, 'Platform email is not set up yet');
    const keys = ['email_provider', 'email_from', 'email_from_name', 'brevo_api_key', 'resend_api_key', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass'];
    await sendWith(Object.fromEntries(keys.map(k => [k, getPlatform(k, '')])), { to: user.email, subject: 'Platform email test', text: 'Platform email works. Invitations and password resets will be delivered.' });
    return { ok: true, to: user.email };
  });
};
