'use strict';
// Encryption at rest for stored credentials (SMTP passwords, API keys, 2FA secrets): AES-256-GCM.
// The key comes from APP_SECRET, or is generated once into DATA_DIR/.app-secret (back this file up with the database).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MIN_SECRET_LENGTH = 32;
const PLACEHOLDER = /change.?me|your.?secret|replace.?me|example|placeholder|^(.)\1+$/i;

// Never fall back to a built-in key: a short, empty or placeholder secret stops the CRM with a clear message.
function checkSecret(raw, source) {
  if (raw && raw.length >= MIN_SECRET_LENGTH && !PLACEHOLDER.test(raw)) return raw;
  // Escape hatch for installations already running with a short APP_SECRET, whose saved credentials depend on it.
  if (raw && source === 'APP_SECRET' && process.env.ALLOW_WEAK_APP_SECRET === '1') {
    console.warn('[security] APP_SECRET is weak. Plan a move to a random one: openssl rand -base64 32');
    return raw;
  }
  throw new Error(`${source} is empty, a placeholder or shorter than ${MIN_SECRET_LENGTH} characters. ` + (source === 'APP_SECRET'
    ? 'Create one with "openssl rand -base64 32", or remove the setting to have one generated.'
    : 'Restore this file from your backup. If nothing is saved yet, delete it to have a new one generated.'));
}

let KEY = null;
function key() {
  if (KEY) return KEY;
  let raw = process.env.APP_SECRET, source = 'APP_SECRET';
  if (!raw) {
    const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
    fs.mkdirSync(dir, { recursive: true });
    source = path.join(dir, '.app-secret');
    // 'wx' fails if the file exists, so two processes starting together can't overwrite each other's key.
    try { fs.writeFileSync(source, crypto.randomBytes(32).toString('base64'), { mode: 0o600, flag: 'wx' }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    raw = fs.readFileSync(source, 'utf8').trim();
  }
  KEY = crypto.createHash('sha256').update(checkSecret(raw, source)).digest();
  return KEY;
}
function encrypt(plain) {
  if (plain === null || plain === undefined || plain === '') return plain;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return 'enc:v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function decrypt(val) {
  if (typeof val !== 'string' || !val.startsWith('enc:v1:')) return val;
  try {
    const buf = Buffer.from(val.slice(7), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  } catch { return ''; }
}
// Short signatures for public links (unsubscribe, click tracking) so they can't be forged.
function sign(data) { return crypto.createHmac('sha256', key()).update(String(data)).digest('base64url').slice(0, 22); }
function verifySig(data, sig) {
  const a = Buffer.from(sign(data)), b = Buffer.from(String(sig || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const randomToken = (n = 24) => crypto.randomBytes(n).toString('base64url');

module.exports = { checkSecret, ensureKey: () => { key(); }, encrypt, decrypt, sign, verifySig, sha256, randomToken };
