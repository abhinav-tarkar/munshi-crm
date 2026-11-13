'use strict';
const crypto = require('node:crypto');
const { q } = require('./db');
const { HttpError, parseCookies } = require('./http');
const { encrypt, decrypt, sha256, randomToken } = require('./secret');

const SESSION_DAYS = 14;
const COOKIE = 'crm_session';
const MAX_FAILED = 8, LOCK_MINUTES = 15;

// ---------- Passwords ----------
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, saltHex, hashHex] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !saltHex) return false;
  const hash = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 });
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && crypto.timingSafeEqual(hash, expected);
}
const COMMON = new Set(['password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwerty123', 'iloveyou', 'admin123',
  'welcome1', 'letmein123', 'abc12345', 'passw0rd', 'india123', 'qwertyuiop', '11111111', '00000000', 'changeme', 'changeme123']);
function validatePassword(pw, { email, name } = {}) {
  if (typeof pw !== 'string' || pw.length < 10) throw new HttpError(400, 'Use a password of at least 10 characters');
  if (pw.length > 200) throw new HttpError(400, 'Password is too long');
  if (COMMON.has(pw.toLowerCase())) throw new HttpError(400, 'That password is too common — choose another');
  if (email && pw.toLowerCase().includes(String(email).split('@')[0].toLowerCase()) && String(email).split('@')[0].length > 3) throw new HttpError(400, 'Don’t use your email name in your password');
  if (/^(.)\1+$/.test(pw)) throw new HttpError(400, 'Choose a less predictable password');
}

// ---------- Sessions ----------
function createSession(userId, req) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  q.run('INSERT INTO sessions (token,user_id,expires_at,user_agent,ip,last_seen_at) VALUES (?,?,?,?,?,datetime(\'now\'))',
    sha256(token), userId, expires, req ? String(req.headers['user-agent'] || '').slice(0, 200) : null, req ? clientIpOf(req) : null);
  q.run("UPDATE users SET last_login_at=datetime('now'), failed_logins=0, locked_until=NULL WHERE id=?", userId);
  return { token, expires };
}
function clientIpOf(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd && process.env.TRUST_PROXY === '1') return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || '';
}
function sessionCookie(token, expires, secure) {
  const parts = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Expires=${new Date(expires).toUTCString()}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}
function clearCookie() { return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Expires=Thu, 01 Jan 1970 00:00:00 GMT`; }

const USER_COLS = 'u.id,u.name,u.email,u.role,u.active,u.org_id,u.is_platform_admin,u.totp_enabled,o.status AS org_status,o.plan AS org_plan,o.trial_ends_at,o.name AS org_name';
// Resolve the signed-in user from a session cookie, a session bearer token, or a personal API token ("crm_...").
function authenticate(req) {
  let token = null, viaCookie = false;
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) token = h.slice(7).trim();
  else { token = parseCookies(req)[COOKIE]; viaCookie = !!token; }
  if (!token) return null;
  if (token.startsWith('crm_')) {
    const row = q.get(`SELECT ${USER_COLS}, t.id AS api_token_id FROM api_tokens t JOIN users u ON u.id=t.user_id JOIN orgs o ON o.id=u.org_id WHERE t.token_hash=?`, sha256(token));
    if (!row || !row.active) return null;
    q.run("UPDATE api_tokens SET last_used_at=datetime('now') WHERE id=? AND (last_used_at IS NULL OR last_used_at < datetime('now','-5 minutes'))", row.api_token_id);
    return { ...row, viaCookie: false, viaApi: true, tokenHash: null };
  }
  const th = sha256(token);
  const row = q.get(`SELECT ${USER_COLS}, s.expires_at, s.last_seen_at FROM sessions s JOIN users u ON u.id=s.user_id JOIN orgs o ON o.id=u.org_id WHERE s.token=?`, th);
  if (!row || !row.active || new Date(row.expires_at) < new Date()) return null;
  if (!row.last_seen_at || Date.now() - new Date(row.last_seen_at.replace(' ', 'T') + 'Z') > 300e3) q.run("UPDATE sessions SET last_seen_at=datetime('now') WHERE token=?", th);
  return { ...row, viaCookie, tokenHash: th };
}
function destroySession(tokenHash) { if (tokenHash) q.run('DELETE FROM sessions WHERE token=?', tokenHash); }

// ---------- Lockout ----------
function checkLocked(u) {
  if (u.locked_until && new Date(u.locked_until) > new Date()) throw new HttpError(429, `Too many failed sign-in attempts. Try again after ${new Date(u.locked_until).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.`);
}
function recordFailure(u) {
  const n = (u.failed_logins || 0) + 1;
  const lock = n >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60e3).toISOString() : null;
  q.run('UPDATE users SET failed_logins=?, locked_until=? WHERE id=?', lock ? 0 : n, lock, u.id);
}

// ---------- Two-factor authentication (TOTP, RFC 6238) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const s = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const ch of s) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function hotp(secret, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
const usedCodes = new Map(); // prevents reusing the same code within its window
function verifyTotp(secret, code, userId) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return false;
  const step = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) {
    if (hotp(secret, step + d) === code) {
      const key = `${userId}:${step + d}`;
      if (usedCodes.has(key)) return false;
      usedCodes.set(key, Date.now());
      return true;
    }
  }
  return false;
}
function newTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
function newRecoveryCodes() { return Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').replace(/(.{5})/, '$1-')); }
function useRecoveryCode(user, code) {
  let list = []; try { list = JSON.parse(user.recovery_codes || '[]'); } catch {}
  const h = sha256(String(code).trim().toLowerCase());
  if (!list.includes(h)) return false;
  q.run('UPDATE users SET recovery_codes=? WHERE id=?', JSON.stringify(list.filter(x => x !== h)), user.id);
  return true;
}
// Short-lived signed ticket between "password OK" and "2FA code OK".
function twoFactorTicket(userId) {
  const exp = Date.now() + 5 * 60e3;
  const payload = `${userId}.${exp}`;
  return payload + '.' + require('./secret').sign('2fa:' + payload);
}
function readTicket(t) {
  const [uid, exp, sig] = String(t || '').split('.');
  if (!uid || !exp || Date.now() > Number(exp) || !require('./secret').verifySig('2fa:' + uid + '.' + exp, sig)) return null;
  return Number(uid);
}

// ---------- One-time tokens: invitations and password resets ----------
function issueToken(userId, kind, hours) {
  const token = randomToken(24);
  q.run('DELETE FROM auth_tokens WHERE user_id=? AND kind=?', userId, kind);
  q.run('INSERT INTO auth_tokens (token_hash,user_id,kind,expires_at) VALUES (?,?,?,?)', sha256(token), userId, kind, new Date(Date.now() + hours * 3600e3).toISOString());
  return token;
}
function consumeToken(token, kind) {
  const row = q.get('SELECT * FROM auth_tokens WHERE token_hash=? AND kind=?', sha256(token || ''), kind);
  if (!row || row.used_at || new Date(row.expires_at) < new Date()) return null;
  return row;
}
function markTokenUsed(token) { q.run("UPDATE auth_tokens SET used_at=datetime('now') WHERE token_hash=?", sha256(token)); }

// ---------- Roles & rate limits ----------
const ROLE_RANK = { sales: 1, manager: 2, admin: 3 };
function requireRole(user, role) {
  if (!user) throw new HttpError(401, 'Not signed in');
  if ((ROLE_RANK[user.role] || 0) < ROLE_RANK[role]) throw new HttpError(403, 'You do not have permission for this action');
}
function requirePlatformAdmin(user) {
  if (!user || !user.is_platform_admin) throw new HttpError(403, 'Only the platform owner can do this');
}
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return false; }
  arr.push(now); buckets.set(key, arr); return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of buckets) if (!arr.some(t => now - t < 3600e3)) buckets.delete(k);
  for (const [k, t] of usedCodes) if (now - t > 120e3) usedCodes.delete(k);
  q.run('DELETE FROM sessions WHERE expires_at < ?', new Date().toISOString());
  q.run("DELETE FROM auth_tokens WHERE expires_at < datetime('now','-7 days')");
}, 600e3).unref();

module.exports = {
  hashPassword, verifyPassword, validatePassword, createSession, sessionCookie, clearCookie, authenticate, destroySession,
  checkLocked, recordFailure, verifyTotp, newTotpSecret, newRecoveryCodes, useRecoveryCode, twoFactorTicket, readTicket, hotp,
  issueToken, consumeToken, markTokenUsed, requireRole, requirePlatformAdmin, rateLimit, clientIpOf, encrypt, decrypt,
  randomKey: (n = 24) => crypto.randomBytes(n).toString('base64url'),
};
