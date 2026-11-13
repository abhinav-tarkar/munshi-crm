'use strict';
// Encryption at rest for stored credentials (SMTP passwords, API keys, 2FA secrets): AES-256-GCM.
// The key comes from APP_SECRET, or is generated once into DATA_DIR/.app-secret (back this file up with the database).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

let KEY = null;
function key() {
  if (KEY) return KEY;
  let raw = process.env.APP_SECRET;
  if (!raw) {
    const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, '.app-secret');
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
    raw = fs.readFileSync(file, 'utf8').trim();
  }
  KEY = crypto.createHash('sha256').update(raw).digest();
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

module.exports = { encrypt, decrypt, sign, verifySig, sha256, randomToken };
