'use strict';
// Outbound email via free options: any SMTP server (Gmail/Zoho/Outlook app password), Brevo API or Resend API.
// Each company uses its own email settings; system emails (invites, password resets, reminders) fall back to the
// platform's settings in multi-company mode. No third-party packages: the SMTP client speaks the protocol directly.
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const os = require('node:os');
const { q, getSetting, getPlatform } = require('../db');
const { maybeOrgId } = require('../context');
const { sign, randomToken } = require('../secret');

const KEYS = ['email_provider', 'email_from', 'email_from_name', 'brevo_api_key', 'resend_api_key', 'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass'];
const orgCfg = () => Object.fromEntries(KEYS.map(k => [k, getSetting(k, '')]));
const platformCfg = () => Object.fromEntries(KEYS.map(k => [k, getPlatform(k, '')]));
function configured(c) {
  if (c.email_provider === 'brevo') return !!(c.brevo_api_key && c.email_from);
  if (c.email_provider === 'resend') return !!(c.resend_api_key && c.email_from);
  if (c.email_provider === 'smtp') return !!(c.smtp_host && c.smtp_user && c.smtp_pass);
  return false;
}
const isConfigured = () => maybeOrgId() ? configured(orgCfg()) : false;
const platformConfigured = () => configured(platformCfg());

function publicBase() { return (process.env.PUBLIC_URL || getPlatform('public_url', '') || '').replace(/\/$/, ''); }

const escHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function textToHtml(text, { rewrite, footerHtml = '', pixel = '' } = {}) {
  let html = escHtml(text);
  html = html.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, url => {
    const raw = url.replace(/&amp;/g, '&');
    return `<a href="${escHtml(rewrite ? rewrite(raw) : raw)}">${url}</a>`;
  });
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;color:#222">${html.replace(/\n/g, '<br>')}</div>${footerHtml}${pixel}`;
}

// Low-level send with a given configuration.
async function sendWith(c, { to, toName, subject, text, html, replyTo, headers = {} }) {
  if (!to) throw new Error('Recipient email missing');
  const fromEmail = c.email_from || c.smtp_user;
  const fromName = c.email_from_name || getSetting('company_brand', '') || getPlatform('platform_name', 'CRM');
  html = html || textToHtml(text);
  if (c.email_provider === 'brevo') {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', headers: { 'api-key': c.brevo_api_key, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { email: fromEmail, name: fromName }, to: [{ email: to, name: toName || to }], subject, textContent: text, htmlContent: html,
        ...(replyTo ? { replyTo: { email: replyTo } } : {}), ...(Object.keys(headers).length ? { headers } : {}) }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`Brevo error ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return { provider: 'brevo' };
  }
  if (c.email_provider === 'resend') {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${c.resend_api_key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `${fromName} <${fromEmail}>`, to: [to], subject, text, html, ...(replyTo ? { reply_to: replyTo } : {}), ...(Object.keys(headers).length ? { headers } : {}) }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`Resend error ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return { provider: 'resend' };
  }
  if (c.email_provider === 'smtp') {
    await smtpSend({ host: c.smtp_host, port: Number(c.smtp_port) || 465, user: c.smtp_user, pass: c.smtp_pass,
      from: fromEmail, fromName, to, toName, subject, text, html, replyTo, headers });
    return { provider: 'smtp' };
  }
  console.log(`[email:not-sent] provider not configured → to=${to} subject="${subject}"`);
  return { provider: 'none', skipped: true };
}

// Emails to people inside the company (or system emails): company settings first, platform settings as fallback.
async function sendSystem(msg) {
  const c = isConfigured() ? orgCfg() : platformCfg();
  return sendWith(c, msg);
}
// Backwards-compatible plain send using the company's settings.
const sendEmail = msg => sendWith(maybeOrgId() ? orgCfg() : platformCfg(), msg);

/**
 * Send an email to a customer from the CRM: honours unsubscribes, adds open/click tracking and an unsubscribe link,
 * and logs it on the record's timeline. Returns { outcome, skipped, suppressed, activity_id }.
 */
async function deliverCrmEmail({ to, toName, subject, body, related_type, related_id, user = null, source = '', marketing = true }) {
  const { isSuppressed } = require('./leads');
  const prefix = source ? `${source}: ` : '';
  if (isSuppressed(to)) {
    const id = q.insert('activities', { type: 'email', subject: prefix + subject, body: `To: ${to}\n\n${body}`, outcome: 'not sent — this person unsubscribed', related_type, related_id, user_id: user && user.id });
    return { outcome: 'not sent — unsubscribed', suppressed: true, activity_id: id };
  }
  const base = publicBase();
  const tracking = base && getSetting('email_tracking', true) !== false;
  const token = randomToken(16);
  const footerText = String(getSetting('email_footer', '') || '');
  const unsubUrl = base ? `${base}/u/${token}?s=${sign('u:' + token)}` : '';
  const footerHtml = `<div style="margin-top:24px;font-family:Arial,sans-serif;font-size:11px;color:#888">${footerText ? escHtml(footerText).replace(/\n/g, '<br>') + '<br>' : ''}${marketing && unsubUrl ? `<a href="${unsubUrl}" style="color:#888">Unsubscribe</a>` : ''}</div>`;
  const html = textToHtml(body, {
    rewrite: tracking ? url => `${base}/t/c/${token}?u=${encodeURIComponent(url)}&s=${sign('c:' + token + url)}` : null,
    footerHtml, pixel: tracking ? `<img src="${base}/t/o/${token}.gif" width="1" height="1" alt="" style="display:block;border:0">` : '',
  });
  const text = body + (footerText ? `\n\n--\n${footerText}` : '') + (marketing && unsubUrl ? `\n\nUnsubscribe: ${unsubUrl}` : '');
  const headers = marketing && unsubUrl ? { 'List-Unsubscribe': `<${unsubUrl}>` } : {};
  let outcome, res = {};
  try {
    res = await sendWith(orgCfg(), { to, toName, subject, text, html, replyTo: user && user.email, headers });
    outcome = res.skipped ? 'logged only (email sending not set up)' : `sent via ${res.provider}`;
  } catch (e) { outcome = 'failed: ' + e.message.slice(0, 180); }
  const activity_id = q.insert('activities', { type: 'email', subject: prefix + subject, body: `To: ${to}\n\n${body}`, outcome, related_type, related_id, user_id: user && user.id });
  if (!res.skipped && !outcome.startsWith('failed')) q.insert('email_messages', { token, activity_id, to_email: to, subject, related_type, related_id });
  return { outcome, skipped: !!res.skipped, failed: outcome.startsWith('failed'), activity_id, provider: res.provider };
}

// ---- Minimal SMTP client (implicit TLS on 465, STARTTLS on 587/25), multipart text + HTML ----
function encodeHeader(s) { return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`; }
const b64lines = s => Buffer.from(s, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
function buildMessage({ from, fromName, to, toName, subject, text, html, replyTo, headers = {} }) {
  const domain = String(from).split('@')[1] || 'localhost';
  const boundary = 'b_' + crypto.randomBytes(12).toString('hex');
  const h = [
    `From: ${encodeHeader(fromName || from)} <${from}>`, `To: ${toName ? encodeHeader(toName) + ' ' : ''}<${to}>`,
    `Subject: ${encodeHeader(subject)}`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomBytes(12).toString('hex')}@${domain}>`,
    'MIME-Version: 1.0',
  ];
  if (replyTo) h.push(`Reply-To: <${replyTo}>`);
  for (const [k, v] of Object.entries(headers)) if (/^[A-Za-z-]+$/.test(k)) h.push(`${k}: ${String(v).replace(/[\r\n]/g, '')}`);
  if (!html) return [...h, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64'].join('\r\n') + '\r\n\r\n' + b64lines(text);
  return [...h, `Content-Type: multipart/alternative; boundary="${boundary}"`].join('\r\n') + '\r\n\r\n' +
    `--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64lines(text)}` +
    `--${boundary}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64lines(html)}--${boundary}--\r\n`;
}
function smtpSend(opts) {
  const { host, port, user, pass, from, to } = opts;
  return new Promise((resolve, reject) => {
    let socket, buf = '', waiter = null, done = false;
    const fail = e => { if (done) return; done = true; try { socket && socket.destroy(); } catch {} reject(e); };
    const onData = d => { buf += d.toString('utf8'); pump(); };
    function pump() {
      if (!waiter) return;
      const lines = buf.split('\r\n');
      for (let i = 0; i < lines.length - 1; i++) {
        if (/^\d{3}(?: |$)/.test(lines[i])) {
          buf = lines.slice(i + 1).join('\r\n');
          const w = waiter; waiter = null;
          w({ code: Number(lines[i].slice(0, 3)), text: lines.slice(0, i + 1).join('\n') });
          return;
        }
      }
    }
    const read = () => new Promise(r => { waiter = r; pump(); });
    async function cmd(line, ok) {
      socket.write(line + '\r\n');
      const r = await read();
      if (!ok.includes(r.code)) throw new Error(`SMTP "${line.startsWith('AUTH') ? 'AUTH' : line.split(' ')[0].slice(0, 12)}" rejected: ${r.text.slice(0, 200)}`);
      return r;
    }
    function attach(s) { socket = s; s.setTimeout(20000, () => fail(new Error('SMTP timeout'))); s.on('data', onData); s.on('error', fail); }
    async function run() {
      let r = await read();
      if (r.code !== 220) throw new Error('SMTP greeting failed: ' + r.text);
      const me = os.hostname() || 'localhost';
      r = await cmd(`EHLO ${me}`, [250]);
      if (port !== 465 && /STARTTLS/i.test(r.text)) {
        await cmd('STARTTLS', [220]);
        socket.removeListener('data', onData);
        const plain = socket;
        await new Promise((res, rej) => { const t = tls.connect({ socket: plain, servername: host }, res); t.on('error', rej); attach(t); });
        await cmd(`EHLO ${me}`, [250]);
      }
      await cmd('AUTH LOGIN', [334]);
      await cmd(Buffer.from(user).toString('base64'), [334]);
      await cmd(Buffer.from(pass).toString('base64'), [235]);
      await cmd(`MAIL FROM:<${from}>`, [250]);
      await cmd(`RCPT TO:<${to}>`, [250, 251]);
      await cmd('DATA', [354]);
      await cmd(buildMessage(opts) + '\r\n.', [250]);
      socket.write('QUIT\r\n');
      done = true; socket.end(); resolve();
    }
    const start = () => run().catch(fail);
    if (port === 465) attach(tls.connect({ host, port, servername: host, rejectUnauthorized: process.env.SMTP_INSECURE !== '1' }, start));
    else attach(net.connect({ host, port }, start));
  });
}

module.exports = { sendEmail, sendSystem, sendWith, deliverCrmEmail, isConfigured, platformConfigured, smtpSend, buildMessage, publicBase, textToHtml };
