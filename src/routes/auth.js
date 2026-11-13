'use strict';
// Sign-in, sign-up, two-factor authentication, password reset, invitations, sessions and personal API tokens.
const { q, getSetting, getPlatform, seedOrgDefaults, MODE } = require('../db');
const { runAsOrg } = require('../context');
const { HttpError, clientIp } = require('../http');
const auth = require('../auth');
const { EMAIL_RE } = require('../services/leads');
const { sendSystem, isConfigured, platformConfigured, publicBase } = require('../services/email');
const { sha256, randomToken, encrypt, decrypt } = require('../secret');
const { audit, pick, usage, orgRow } = require('./common');

function slugify(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'company'; }
function uniqueSlug(name) { let s = slugify(name), i = 1; while (q.get('SELECT 1 FROM orgs WHERE slug=?', s)) s = `${slugify(name)}-${++i}`; return s; }
function createOrg(name) {
  const id = Number(q.run('INSERT INTO orgs (name,slug,plan,status) VALUES (?,?,?,?)', name, uniqueSlug(name), 'free', 'active').lastInsertRowid);
  seedOrgDefaults(id, name);
  return id;
}
function startSession(res, req, secure, userId) {
  const s = auth.createSession(userId, req);
  res.setHeader('Set-Cookie', auth.sessionCookie(s.token, s.expires, secure));
  return s;
}
function baseUrl(req) { return publicBase() || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`; }

module.exports = function (r) {
  r.get('/api/auth/status', ({ query }) => {
    const anyUser = !!q.get('SELECT 1 FROM users LIMIT 1');
    let brand = getPlatform('platform_name', 'Munshi CRM'), logo = '', color = '';
    if (MODE === 'single' && anyUser) {
      const org = q.get('SELECT id FROM orgs ORDER BY id LIMIT 1');
      if (org) runAsOrg(org.id, () => { brand = getSetting('company_brand', brand); logo = getSetting('brand_logo', ''); color = getSetting('brand_color', ''); });
    }
    return { needsSetup: !anyUser, mode: MODE, signupOpen: MODE === 'saas' && anyUser && getPlatform('signup_open', true) !== false, brand, logo, color,
      canReset: platformConfigured() || (MODE === 'single' && anyUser && runAsOrg(q.get('SELECT id FROM orgs ORDER BY id LIMIT 1').id, () => isConfigured())) };
  }, { public: true });

  // First run: creates the owner account (and, in SaaS mode, the platform owner's own company).
  r.post('/api/auth/setup', ({ body, req, res, secure }) => {
    if (q.get('SELECT 1 FROM users LIMIT 1')) throw new HttpError(400, 'Setup already completed');
    const { name, email, password, company_brand } = body;
    if (!name || !EMAIL_RE.test(email || '')) throw new HttpError(400, 'Name and a valid email are required');
    auth.validatePassword(password, { email, name });
    const brand = company_brand || 'My Company';
    let org = q.get('SELECT id FROM orgs ORDER BY id LIMIT 1');
    const orgIdNew = org ? org.id : createOrg(brand);
    if (org) runAsOrg(orgIdNew, () => require('../db').setSetting('company_brand', brand));
    q.run("UPDATE orgs SET name=? WHERE id=?", brand, orgIdNew);
    const id = q.insert('users', { org_id: orgIdNew, name, email: email.toLowerCase(), password_hash: auth.hashPassword(password), role: 'admin', is_platform_admin: 1, password_changed_at: new Date().toISOString() });
    if (!getPlatform('public_url')) require('../db').setPlatform('public_url', baseUrl(req));
    runAsOrg(orgIdNew, () => audit({ id }, 'setup', 'user', id));
    const s = startSession(res, req, secure, id);
    return { ok: true, token: s.token };
  }, { public: true });

  // Multi-company mode: a new company signs up (free, no limits).
  r.post('/api/auth/signup', ({ body, req, res, secure }) => {
    if (MODE !== 'saas' || getPlatform('signup_open', true) === false) throw new HttpError(403, 'Sign-ups are closed. Contact us for an account.');
    if (!auth.rateLimit('signup:' + clientIp(req), 5, 3600e3)) throw new HttpError(429, 'Too many sign-ups from this network. Try again later.');
    const { name, email, password, company } = body;
    if (!name || !company || !EMAIL_RE.test(email || '')) throw new HttpError(400, 'Your name, company and a valid email are required');
    auth.validatePassword(password, { email, name });
    if (q.get('SELECT 1 FROM users WHERE email=?', email.toLowerCase())) throw new HttpError(409, 'An account with this email already exists. Sign in instead.');
    const orgNew = createOrg(String(company).slice(0, 100));
    const id = q.insert('users', { org_id: orgNew, name, email: email.toLowerCase(), password_hash: auth.hashPassword(password), role: 'admin', password_changed_at: new Date().toISOString() });
    runAsOrg(orgNew, () => audit({ id }, 'signup', 'org', orgNew, { company }));
    const s = startSession(res, req, secure, id);
    return { ok: true, token: s.token };
  }, { public: true });

  r.post('/api/auth/login', ({ body, req, res, secure }) => {
    const ip = clientIp(req);
    if (!auth.rateLimit('login:' + ip, 20, 15 * 60e3)) throw new HttpError(429, 'Too many sign-in attempts from this network. Try again in 15 minutes.');
    const u = q.get('SELECT u.*, o.status AS org_status FROM users u JOIN orgs o ON o.id=u.org_id WHERE u.email=?', String(body.email || '').toLowerCase().trim());
    if (u) auth.checkLocked(u);
    if (!u || !u.active || !u.password_hash || !auth.verifyPassword(String(body.password || ''), u.password_hash)) {
      if (u) { auth.recordFailure(u); runAsOrg(u.org_id, () => audit({ id: u.id }, 'login_failed', 'user', u.id, { ip })); }
      throw new HttpError(401, 'Wrong email or password');
    }
    if (u.org_status === 'suspended' && !u.is_platform_admin) throw new HttpError(403, 'This account is suspended. Contact your provider.');
    if (u.totp_enabled) return { need_2fa: true, ticket: auth.twoFactorTicket(u.id) };
    const s = startSession(res, req, secure, u.id);
    runAsOrg(u.org_id, () => audit(u, 'login', 'user', u.id, { ip }));
    return { ok: true, token: s.token };
  }, { public: true });

  r.post('/api/auth/2fa/verify', ({ body, req, res, secure }) => {
    const uid = auth.readTicket(body.ticket);
    if (!uid) throw new HttpError(401, 'Your sign-in expired. Start again.');
    if (!auth.rateLimit('2fa:' + uid, 10, 15 * 60e3)) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    const u = q.get('SELECT * FROM users WHERE id=?', uid);
    const code = String(body.code || '').trim();
    const ok = u && u.totp_enabled && (auth.verifyTotp(decrypt(u.totp_secret), code, u.id) || (code.length > 6 && auth.useRecoveryCode(u, code)));
    if (!ok) { if (u) auth.recordFailure(u); throw new HttpError(401, 'That code is not right. Check your authenticator app and try again.'); }
    const s = startSession(res, req, secure, u.id);
    runAsOrg(u.org_id, () => audit(u, 'login', 'user', u.id, { ip: clientIp(req), twoFactor: true }));
    return { ok: true, token: s.token };
  }, { public: true });

  r.post('/api/auth/logout', ({ user, res }) => {
    auth.destroySession(user.tokenHash);
    res.setHeader('Set-Cookie', auth.clearCookie());
    return { ok: true };
  });

  r.get('/api/auth/me', ({ user, req }) => {
    if (!getPlatform('public_url') && !process.env.PUBLIC_URL) require('../db').setPlatform('public_url', baseUrl(req));
    const org = orgRow();
    const u = q.get('SELECT phone, theme, totp_enabled FROM users WHERE id=?', user.id);
    return {
      user: { id: user.id, name: user.name, email: user.email, role: user.role, phone: u.phone, theme: u.theme, totp_enabled: !!u.totp_enabled, is_platform_admin: !!user.is_platform_admin },
      org: { id: org.id, name: org.name, status: org.status },
      mode: MODE, usage: usage(),
      must_setup_2fa: !!getSetting('require_2fa', false) && !u.totp_enabled,
      settings: { currency: getSetting('currency'), company_brand: getSetting('company_brand'), timezone: getSetting('timezone'), brand_color: getSetting('brand_color', ''),
        brand_logo: getSetting('brand_logo', ''), email_configured: isConfigured(), lead_score_hot: getSetting('lead_score_hot'), lead_score_warm: getSetting('lead_score_warm') },
    };
  });

  r.post('/api/auth/password', ({ user, body }) => {
    const u = q.get('SELECT * FROM users WHERE id=?', user.id);
    if (!auth.verifyPassword(String(body.current_password || ''), u.password_hash)) throw new HttpError(400, 'Current password is wrong');
    auth.validatePassword(body.new_password, u);
    q.run("UPDATE users SET password_hash=?, password_changed_at=datetime('now') WHERE id=?", auth.hashPassword(body.new_password), user.id);
    q.run('DELETE FROM sessions WHERE user_id=? AND token!=?', user.id, user.tokenHash || '');
    audit(user, 'password_changed', 'user', user.id);
    return { ok: true };
  });
  r.put('/api/auth/profile', ({ user, body }) => {
    const data = pick(body, ['name', 'phone', 'theme']);
    if (data.name === null) throw new HttpError(400, 'Name is required');
    if (data.theme && !['light', 'dark', 'auto'].includes(data.theme)) throw new HttpError(400, 'Invalid theme');
    q.update('users', user.id, data);
    return { ok: true };
  });

  // ----- Forgot / reset password, invitations -----
  r.post('/api/auth/forgot', async ({ body, req }) => {
    if (!auth.rateLimit('forgot:' + clientIp(req), 5, 3600e3)) throw new HttpError(429, 'Too many requests. Try again later.');
    const u = q.get('SELECT * FROM users WHERE email=? AND active=1', String(body.email || '').toLowerCase().trim());
    if (u && u.password_hash) {
      const token = auth.issueToken(u.id, 'reset', 2);
      const link = `${baseUrl(req)}/#/reset/${token}`;
      await runAsOrg(u.org_id, () => sendSystem({ to: u.email, toName: u.name, subject: 'Reset your password',
        text: `Hi ${u.name},\n\nSomeone (hopefully you) asked to reset your CRM password. Use this link within 2 hours:\n\n${link}\n\nIf you didn't ask for this, ignore this email — your password stays the same.` })).catch(e => console.error('[reset email]', e.message));
      runAsOrg(u.org_id, () => audit(u, 'password_reset_requested', 'user', u.id, { ip: clientIp(req) }));
    }
    return { ok: true }; // same answer whether or not the account exists
  }, { public: true });

  r.get('/api/auth/token/:token', ({ params }) => {
    const row = auth.consumeToken(params.token, 'reset') || auth.consumeToken(params.token, 'invite');
    if (!row) throw new HttpError(400, 'This link has expired or was already used');
    const u = q.get('SELECT u.name, u.email, o.name AS org_name FROM users u JOIN orgs o ON o.id=u.org_id WHERE u.id=?', row.user_id);
    return { kind: row.kind, name: u.name, email: u.email, org: u.org_name };
  }, { public: true });

  r.post('/api/auth/token/:token', ({ params, body, req, res, secure }) => {
    const row = auth.consumeToken(params.token, 'reset') || auth.consumeToken(params.token, 'invite');
    if (!row) throw new HttpError(400, 'This link has expired or was already used');
    const u = q.get('SELECT * FROM users WHERE id=?', row.user_id);
    auth.validatePassword(body.password, u);
    q.run("UPDATE users SET password_hash=?, password_changed_at=datetime('now'), failed_logins=0, locked_until=NULL WHERE id=?", auth.hashPassword(body.password), u.id);
    q.run('DELETE FROM sessions WHERE user_id=?', u.id);
    auth.markTokenUsed(params.token);
    runAsOrg(u.org_id, () => audit(u, row.kind === 'invite' ? 'invite_accepted' : 'password_reset', 'user', u.id, { ip: clientIp(req) }));
    if (u.totp_enabled) return { ok: true, need_2fa: true, ticket: auth.twoFactorTicket(u.id) };
    const s = startSession(res, req, secure, u.id);
    return { ok: true, token: s.token };
  }, { public: true });

  // ----- Two-factor setup -----
  r.post('/api/auth/2fa/setup', ({ user }) => {
    const u = q.get('SELECT * FROM users WHERE id=?', user.id);
    if (u.totp_enabled) throw new HttpError(400, 'Two-step sign-in is already on');
    const secret = auth.newTotpSecret();
    q.run('UPDATE users SET totp_secret=? WHERE id=?', encrypt(secret), user.id);
    const issuer = encodeURIComponent(getSetting('company_brand', '') || getPlatform('platform_name', 'CRM'));
    return { secret, uri: `otpauth://totp/${issuer}:${encodeURIComponent(u.email)}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30` };
  });
  r.post('/api/auth/2fa/enable', ({ user, body }) => {
    const u = q.get('SELECT * FROM users WHERE id=?', user.id);
    if (!u.totp_secret) throw new HttpError(400, 'Start the setup first');
    if (!auth.verifyTotp(decrypt(u.totp_secret), body.code, u.id)) throw new HttpError(400, 'That code is not right. Make sure your phone’s time is correct and try the newest code.');
    const codes = auth.newRecoveryCodes();
    q.run('UPDATE users SET totp_enabled=1, recovery_codes=? WHERE id=?', JSON.stringify(codes.map(c => sha256(c))), user.id);
    audit(user, '2fa_enabled', 'user', user.id);
    return { ok: true, recovery_codes: codes };
  });
  r.post('/api/auth/2fa/disable', ({ user, body }) => {
    const u = q.get('SELECT * FROM users WHERE id=?', user.id);
    if (!auth.verifyPassword(String(body.password || ''), u.password_hash)) throw new HttpError(400, 'Password is wrong');
    if (getSetting('require_2fa', false)) throw new HttpError(400, 'Your company requires two-step sign-in');
    q.run('UPDATE users SET totp_enabled=0, totp_secret=NULL, recovery_codes=NULL WHERE id=?', user.id);
    audit(user, '2fa_disabled', 'user', user.id);
    return { ok: true };
  });

  // ----- Sessions -----
  r.get('/api/auth/sessions', ({ user }) => ({
    rows: q.all('SELECT token, user_agent, ip, created_at, last_seen_at FROM sessions WHERE user_id=? AND expires_at > ? ORDER BY last_seen_at DESC', user.id, new Date().toISOString())
      .map(s => ({ id: s.token.slice(0, 16), current: s.token === user.tokenHash, user_agent: s.user_agent, ip: s.ip, created_at: s.created_at, last_seen_at: s.last_seen_at })),
  }));
  r.delete('/api/auth/sessions/:id', ({ user, params }) => {
    const all = params.id === 'others';
    if (all) q.run('DELETE FROM sessions WHERE user_id=? AND token!=?', user.id, user.tokenHash || '');
    else q.run("DELETE FROM sessions WHERE user_id=? AND substr(token,1,16)=?", user.id, params.id);
    audit(user, all ? 'signed_out_everywhere' : 'session_revoked', 'user', user.id);
    return { ok: true };
  });

  // ----- Personal API tokens -----
  r.get('/api/auth/tokens', ({ user }) => ({ rows: q.all('SELECT id, name, prefix, last_used_at, created_at FROM api_tokens WHERE user_id=? AND org_id=? ORDER BY id DESC', user.id, user.org_id) }));
  r.post('/api/auth/tokens', ({ user, body }) => {
    if (user.viaApi) throw new HttpError(403, 'API tokens can only be created from the app');
    if (!body.name) throw new HttpError(400, 'Give the token a name, e.g. “Website backend”');
    if (q.get('SELECT COUNT(*) n FROM api_tokens WHERE user_id=?', user.id).n >= 20) throw new HttpError(400, 'You already have 20 tokens. Delete one first.');
    const token = 'crm_' + randomToken(30);
    q.insert('api_tokens', { user_id: user.id, name: String(body.name).slice(0, 60), token_hash: sha256(token), prefix: token.slice(0, 10) });
    audit(user, 'api_token_created', 'user', user.id, { name: body.name });
    return { token };
  });
  r.delete('/api/auth/tokens/:id', ({ user, params }) => {
    q.run('DELETE FROM api_tokens WHERE id=? AND user_id=?', Number(params.id), user.id);
    audit(user, 'api_token_deleted', 'user', user.id);
    return { ok: true };
  });

  // ----- Team (admin): invite users -----
  r.get('/api/users', ({ user }) => ({ rows: q.all("SELECT id,name,email,role,active,phone,created_at,last_login_at,totp_enabled, (password_hash='') AS pending FROM users WHERE org_id=? ORDER BY name", user.org_id) }));
  r.post('/api/users', async ({ user, body, req }) => {
    auth.requireRole(user, 'admin');
    if (!body.name || !EMAIL_RE.test(body.email || '')) throw new HttpError(400, 'Name and a valid email are required');
    if (!['admin', 'manager', 'sales'].includes(body.role)) throw new HttpError(400, 'Invalid role');
    if (q.get('SELECT 1 FROM users WHERE email=?', body.email.toLowerCase())) throw new HttpError(409, 'A user with this email already exists');
    const id = q.insert('users', { name: body.name, email: body.email.toLowerCase(), role: body.role, phone: body.phone || null, password_hash: '', invited_at: new Date().toISOString() });
    const token = auth.issueToken(id, 'invite', 24 * 7);
    const link = `${baseUrl(req)}/#/invite/${token}`;
    let emailed = false;
    try {
      const res = await sendSystem({ to: body.email, toName: body.name, subject: `${user.name} invited you to ${getSetting('company_brand', 'the CRM')}`,
        text: `Hi ${body.name},\n\n${user.name} has invited you to the ${getSetting('company_brand', '')} CRM as a ${body.role}.\n\nSet your password and sign in here (link valid for 7 days):\n${link}` });
      emailed = !res.skipped;
    } catch (e) { console.error('[invite email]', e.message); }
    audit(user, 'invite', 'user', id, { email: body.email, role: body.role });
    return { id, invite_link: link, emailed };
  });
  r.post('/api/users/:id/reinvite', async ({ user, params, req }) => {
    auth.requireRole(user, 'admin');
    const u = q.get('SELECT * FROM users WHERE id=? AND org_id=?', Number(params.id), user.org_id);
    if (!u) throw new HttpError(404, 'Not found');
    const kind = u.password_hash ? 'reset' : 'invite';
    const token = auth.issueToken(u.id, kind, kind === 'invite' ? 24 * 7 : 24);
    const link = `${baseUrl(req)}/#/${kind}/${token}`;
    let emailed = false;
    try { const res = await sendSystem({ to: u.email, toName: u.name, subject: kind === 'invite' ? 'Your CRM invitation' : 'Set a new CRM password', text: `Hi ${u.name},\n\nUse this link to ${kind === 'invite' ? 'join' : 'set a new password'}:\n${link}` }); emailed = !res.skipped; } catch {}
    audit(user, kind === 'invite' ? 'reinvite' : 'admin_password_reset', 'user', u.id);
    return { link, emailed };
  });
  r.put('/api/users/:id', ({ user, body, params }) => {
    auth.requireRole(user, 'admin');
    const id = Number(params.id);
    const target = q.get('SELECT * FROM users WHERE id=? AND org_id=?', id, user.org_id);
    if (!target) throw new HttpError(404, 'Not found');
    const data = pick(body, ['name', 'role', 'active', 'phone']);
    if (data.role && !['admin', 'manager', 'sales'].includes(data.role)) throw new HttpError(400, 'Invalid role');
    if (id === user.id && ((data.role && data.role !== 'admin') || data.active === 0 || data.active === false)) throw new HttpError(400, 'You cannot demote or deactivate yourself');
    if (data.active === 0 || data.active === false) { q.run('DELETE FROM sessions WHERE user_id=?', id); q.run('DELETE FROM api_tokens WHERE user_id=?', id); }
    if (body.reset_2fa) { q.run('UPDATE users SET totp_enabled=0, totp_secret=NULL, recovery_codes=NULL WHERE id=?', id); audit(user, '2fa_reset_by_admin', 'user', id); }
    require('./common').guardRequired('users', data, false);
    q.update('users', id, data);
    audit(user, 'update', 'user', id, data);
    return { ok: true };
  });
};
module.exports.createOrg = createOrg;
