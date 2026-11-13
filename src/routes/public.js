'use strict';
// Public endpoints and pages: website lead capture, hosted lead form, online quote acceptance, meeting booking,
// unsubscribe, and email open/click tracking. None of these require signing in.
const { q, getSetting, getPlatform } = require('../db');
const { runAsOrg } = require('../context');
const { HttpError, send, clientIp } = require('../http');
const auth = require('../auth');
const { normaliseSubmission, upsertLead, EMAIL_RE, suppress } = require('../services/leads');
const { emit, renderTemplate, mergeContext } = require('../services/events');
const { deliverCrmEmail, sendSystem, publicBase } = require('../services/email');
const { notify } = require('../services/notify');
const sequences = require('../services/sequences');
const cf = require('../services/customfields');
const { verifySig, randomToken } = require('../secret');
const { localStamp, localToday, localToDate } = require('../time');
const { renderQuoteHtml, QUOTE_SELECT, esc } = require('./sales');
const { ENTITIES, dealStageEvents } = require('../entities');

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

function page(title, inner, { narrow = true, script = '' } = {}) {
  const color = getSetting('brand_color', '') || '#3346b0', logo = getSetting('brand_logo', ''), brand = getSetting('company_brand', '') || getPlatform('platform_name', '');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg">
<title>${esc(title)}${brand ? ' · ' + esc(brand) : ''}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f4f5f7;color:#1b2230;min-height:100vh;padding:24px 16px}
.wrap{max-width:${narrow ? 460 : 760}px;margin:0 auto}.card{background:#fff;padding:28px;border-radius:14px;box-shadow:0 4px 24px rgba(20,30,50,.08)}
.brand{display:flex;align-items:center;gap:10px;margin-bottom:18px;font-weight:650}.brand img{max-height:36px;max-width:180px}
h1{font-size:22px;margin:0 0 6px}p{margin:0 0 14px;color:#5b6475;line-height:1.5}label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px}
input,textarea,select{width:100%;padding:11px 12px;border:1px solid #d6dae2;border-radius:8px;font:inherit;background:#fff}textarea{min-height:90px;resize:vertical}
input:focus,textarea:focus{outline:2px solid ${esc(color)};border-color:transparent}button,.btn{display:inline-block;margin-top:18px;width:100%;padding:12px;border:0;border-radius:8px;background:${esc(color)};color:#fff;font:600 15px system-ui,sans-serif;cursor:pointer;text-align:center;text-decoration:none}
.btn.ghost{background:#fff;color:#1b2230;border:1px solid #d6dae2}.hp{position:absolute;left:-9999px}small{display:block;margin-top:14px;color:#8a92a3;text-align:center}
.ck{display:flex;gap:10px;align-items:flex-start;font-weight:400;color:#3d4659}.ck input{width:auto;margin-top:3px}.ok{color:#1d7f53}.err{color:#b9382a}
.days{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px}.day{flex:none;width:68px;margin:0;padding:10px 4px;border-radius:10px;background:#fff;color:#1b2230;border:1px solid #d6dae2;font-weight:600}
.day small{margin:2px 0 0;color:#8a92a3;font-weight:400}.day[aria-pressed=true]{background:${esc(color)};color:#fff;border-color:transparent}.day[aria-pressed=true] small{color:#fff}
.slots{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;margin-top:14px}.slot{margin:0;padding:10px;background:#fff;color:${esc(color)};border:1px solid ${esc(color)}}.slot[aria-pressed=true]{background:${esc(color)};color:#fff}
.muted{color:#8a92a3}</style></head><body><div class="wrap"><div class="brand">${logo ? `<img src="${esc(logo)}" alt="${esc(brand)}">` : esc(brand)}</div><div class="card">${inner}</div></div>${script}</body></html>`;
}

function corsHeaders(req) { const o = req.headers.origin; return o ? { 'Access-Control-Allow-Origin': o, Vary: 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' } : {}; }
function originAllowed(form, origin) {
  const list = String(form.allowed_origins || '*').split(',').map(s => s.trim().replace(/\/$/, '').toLowerCase()).filter(Boolean);
  if (list.includes('*')) return true;
  if (!origin) return false;
  const o = origin.toLowerCase().replace(/\/$/, '');
  return list.some(a => a === o || (a.startsWith('*.') && o.endsWith(a.slice(1))));
}

async function captureLead(form, body, req, extra = {}) {
  const data = normaliseSubmission(body);
  if (!data.email && !data.phone) throw new HttpError(400, 'Please provide an email address or phone number');
  if (data.email && !EMAIL_RE.test(data.email)) throw new HttpError(400, 'Please provide a valid email address');
  if (form && form.consent_mode === 'required' && !data.consent_marketing) throw new HttpError(400, 'Please tick the consent box to continue');
  if (form && form.consent_text && data.consent_marketing) data.consent_text = form.consent_text;
  data.ip = clientIp(req); data.user_agent = String(req.headers['user-agent'] || '').slice(0, 300);
  if (!data.referrer && req.headers.referer) data.referrer = String(req.headers.referer).slice(0, 500);
  Object.assign(data, extra);
  cf.absorbExtras('leads', data);
  const result = upsertLead(data, { form, source: extra.source });
  if (form) q.run('UPDATE forms SET submissions=submissions+1 WHERE id=?', form.id);
  if (result.created) emit('lead.created', 'lead', result.lead, null);
  if (result.created && form && form.autoresponder_template_id && result.lead.email) {
    const tpl = q.get('SELECT * FROM email_templates WHERE id=? AND org_id=?', form.autoresponder_template_id, form.org_id);
    const owner = result.lead.owner_id ? q.get('SELECT id,name,email,phone FROM users WHERE id=?', result.lead.owner_id) : null;
    if (tpl) {
      const ctx = mergeContext(result.lead, owner);
      const org = form.org_id;
      setImmediate(() => runAsOrg(org, () => deliverCrmEmail({ to: result.lead.email, subject: renderTemplate(tpl.subject, ctx), body: renderTemplate(tpl.body, ctx),
        related_type: 'lead', related_id: result.lead.id, user: owner, source: 'Auto-reply', marketing: false })).catch(e => console.error('[autoreply]', e.message)));
    }
  }
  return result;
}

const FIELD_DEFS = {
  name: ['Full name', 'text', 'name', true], first_name: ['First name', 'text', 'given-name', true], last_name: ['Last name', 'text', 'family-name', false],
  email: ['Work email', 'email', 'email', true], phone: ['Phone', 'tel', 'tel', false], company: ['Company', 'text', 'organization', false],
  title: ['Job title', 'text', 'organization-title', false], website: ['Website', 'url', 'url', false], city: ['City', 'text', 'address-level2', false],
  message: ['How can we help?', 'textarea', 'off', false],
};

module.exports = function (r) {
  // ---------- Hosted lead form ----------
  r.get('/f/:key', ({ params, query, res }) => {
    const form = q.get('SELECT * FROM forms WHERE public_key=? AND active=1', params.key);
    if (!form) return send(res, 404, 'Form not found');
    runAsOrg(form.org_id, () => {
      const fields = String(form.hosted_fields || 'name,email,phone,company,message').split(',').map(s => s.trim()).filter(f => FIELD_DEFS[f]);
      const customs = cf.defs('leads').filter(d => d.show_in_list || d.required);
      const hidden = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].filter(k => query[k]).map(k => `<input type="hidden" name="${k}" value="${esc(query[k])}">`).join('');
      const optional = ' <span style="font-weight:400;color:#8a92a3">(optional)</span>';
      const inner = `<form method="post" action="/api/public/submit/${esc(form.public_key)}"><h1>${esc(form.name)}</h1>
${fields.map(f => { const [label, type, ac, req] = FIELD_DEFS[f]; return `<label for="f_${f}">${label}${req ? '' : optional}</label>` +
  (type === 'textarea' ? `<textarea id="f_${f}" name="${f}"></textarea>` : `<input id="f_${f}" name="${f}" type="${type}" autocomplete="${ac}"${req ? ' required' : ''}>`); }).join('')}
${customs.map(d => `<label for="cf_${d.key}">${esc(d.label)}${d.required ? '' : optional}</label>` + (['select', 'multiselect'].includes(d.type)
  ? `<select id="cf_${d.key}" name="${esc(d.label)}"${d.required ? ' required' : ''}><option value=""></option>${d.options.map(o => `<option>${esc(o)}</option>`).join('')}</select>`
  : `<input id="cf_${d.key}" name="${esc(d.label)}" type="${{ number: 'number', money: 'number', date: 'date', email: 'email', phone: 'tel', url: 'url' }[d.type] || 'text'}"${d.required ? ' required' : ''}>`)).join('')}
${form.consent_mode !== 'none' ? `<label class="ck"><input type="checkbox" name="consent" value="yes"${form.consent_mode === 'required' ? ' required' : ''}> ${esc(form.consent_text || 'I agree to be contacted about products and services.')}</label>` : ''}
<div class="hp" aria-hidden="true"><input name="_gotcha" tabindex="-1" autocomplete="off"></div>${hidden}
<button type="submit">Submit</button><small>We'll only use your details to respond to you.${getSetting('privacy_url') ? ` <a href="${esc(getSetting('privacy_url'))}" target="_blank" rel="noopener">Privacy policy</a>` : ''}</small></form>`;
      send(res, 200, page(form.name, inner), { 'Content-Type': 'text/html; charset=utf-8' });
    });
  }, { public: true, raw: true });

  // ---------- Browser submissions (embed script, HTML forms, hosted form) ----------
  r.add('OPTIONS', '/api/public/submit/:key', ({ req, res }) => { send(res, 204, '', corsHeaders(req)); }, { public: true, raw: true });
  r.post('/api/public/submit/:key', async ({ req, res, params, body }) => {
    const form = q.get('SELECT * FROM forms WHERE public_key=? AND active=1', params.key);
    const isHtmlPost = String(req.headers['content-type'] || '').includes('application/x-www-form-urlencoded') && !req.headers['x-crm-embed'];
    return runAsOrg(form ? form.org_id : 0, async () => {
      let origin = req.headers.origin || '', sameHost = false;
      try {
        if (!origin && req.headers.referer) origin = new URL(req.headers.referer).origin;
        sameHost = !!(origin && origin !== 'null' && req.headers.host && new URL(origin).host === req.headers.host);
      } catch { origin = ''; }
      const reply = (status, payload) => {
        if (isHtmlPost) {
          if (status < 400) {
            // Redirect to the form's thank-you page, or to a _redirect URL on the same website that submitted the form.
            let target = form && form.redirect_url;
            if (!target && body._redirect && origin) { try { if (new URL(body._redirect).origin === origin) target = body._redirect; } catch {} }
            if (target && /^https?:\/\//.test(target)) return send(res, 303, '', { Location: target });
            return send(res, 200, page('Thank you', `<h1>Thank you!</h1><p>${esc(payload.message)}</p>`), { 'Content-Type': 'text/html; charset=utf-8' });
          }
          return send(res, status, page('Something went wrong', `<h1>Hmm…</h1><p>${esc(payload.error)}</p><p><a href="javascript:history.back()">Go back</a></p>`), { 'Content-Type': 'text/html; charset=utf-8' });
        }
        return send(res, status, payload, corsHeaders(req));
      };
      if (!form) return reply(404, { error: 'Unknown or inactive form key' });
      if (!sameHost && !originAllowed(form, origin)) return reply(403, { error: 'This website is not allowed to submit to this form' });
      if (!auth.rateLimit('submit:' + clientIp(req), 20, 60e3)) return reply(429, { error: 'Too many submissions, please wait a minute' });
      if (body._gotcha || body._hp) return reply(200, { ok: true, message: form.success_message || 'Thanks!' });
      try {
        const result = await captureLead(form, body, req);
        return reply(200, { ok: true, lead_id: result.lead.id, created: result.created, message: form.success_message || 'Thanks! We will be in touch shortly.' });
      } catch (e) { return reply(e.status || 500, { error: e.status ? e.message : 'Something went wrong' }); }
    });
  }, { public: true, raw: true });

  // ---------- Server-to-server lead API (form secret key, or a personal API token) ----------
  r.post('/api/v1/leads', async ({ req, body, user }) => {
    const key = req.headers['x-crm-key'] || '';
    const form = key ? q.get('SELECT * FROM forms WHERE secret_key=? AND active=1', key) : null;
    if (!form && !(user && user.viaApi)) throw new HttpError(401, 'Invalid API key');
    const org = form ? form.org_id : user.org_id;
    if (!auth.rateLimit('v1:' + (form ? 'f' + form.id : 'u' + user.id), 600, 60e3)) throw new HttpError(429, 'Rate limit exceeded');
    return runAsOrg(org, async () => {
      const extra = {}; if (body.ip) extra.ip = String(body.ip).slice(0, 64);
      if (!form) extra.source = body.source || 'API';
      const result = await captureLead(form, body, req, extra);
      return { ok: true, lead_id: result.lead.id, created: result.created, merged: result.merged, score: result.lead.score, rating: result.lead.rating };
    });
  }, { public: true });

  // ---------- Online quotes: view, accept, decline ----------
  const quoteByToken = t => (t && t.length >= 16) ? q.get(`${QUOTE_SELECT} WHERE qu.public_token=?`, t) : null;
  r.get('/q/:token', ({ params, req, res }) => {
    const qu = quoteByToken(params.token);
    if (!qu) return send(res, 404, 'This quote link is not valid. Ask the sender for a new one.');
    runAsOrg(qu.org_id, () => {
      const isBot = /bot|crawler|preview|slack|whatsapp|facebookexternalhit|google|outlook/i.test(String(req.headers['user-agent'] || ''));
      if (!isBot) {
        q.run("UPDATE quotes SET view_count=view_count+1, viewed_at=COALESCE(viewed_at, datetime('now')) WHERE id=?", qu.id);
        if (!qu.viewed_at) {
          if (qu.deal_id) q.insert('activities', { type: 'system', subject: `Customer opened quote ${qu.number}`, related_type: 'deal', related_id: qu.deal_id });
          if (qu.created_by) notify(qu.created_by, { kind: 'quote', title: `Quote ${qu.number} was opened`, body: qu.company_name || qu.contact_name, link: `#/quotes/${qu.id}` });
          emit('quote.viewed', 'quote', qu, null);
        }
      }
      const items = q.all('SELECT * FROM quote_items WHERE quote_id=? ORDER BY position', qu.id);
      send(res, 200, renderQuoteHtml(qu, items, { publicView: true, token: params.token }), { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' });
    });
  }, { public: true, raw: true });
  r.post('/q/:token/respond', ({ params, body, req, res }) => {
    const qu = quoteByToken(params.token);
    if (!qu) return send(res, 404, 'This quote link is not valid.');
    if (!auth.rateLimit('quote:' + clientIp(req), 10, 600e3)) return send(res, 429, 'Too many attempts. Try again in a few minutes.');
    runAsOrg(qu.org_id, () => {
      if (['accepted', 'rejected'].includes(qu.status)) return send(res, 303, '', { Location: `/q/${params.token}` });
      if (qu.valid_until && qu.valid_until < localToday()) return send(res, 303, '', { Location: `/q/${params.token}` });
      const accept = body.decision !== 'decline';
      const name = String(body.name || '').trim().slice(0, 120);
      if (accept && (!name || name.length < 2 || !body.agree)) return send(res, 400, page('Quote', `<h1>Almost there</h1><p>Type your full name and tick the box to accept.</p><a class="btn" href="/q/${esc(params.token)}">Back to the quote</a>`), { 'Content-Type': 'text/html; charset=utf-8' });
      const nowS = new Date().toISOString().slice(0, 19).replace('T', ' ');
      if (accept) q.run("UPDATE quotes SET status='accepted', accepted_name=?, accepted_at=?, accepted_ip=?, responded_at=? WHERE id=?", name, nowS, clientIp(req), nowS, qu.id);
      else q.run("UPDATE quotes SET status='rejected', decline_reason=?, responded_at=? WHERE id=?", String(body.reason || '').slice(0, 300) || null, nowS, qu.id);
      const subject = accept ? `Quote ${qu.number} accepted online by ${name}` : `Quote ${qu.number} declined online${body.reason ? ': ' + String(body.reason).slice(0, 200) : ''}`;
      if (qu.deal_id) q.insert('activities', { type: 'system', subject, related_type: 'deal', related_id: qu.deal_id });
      const fresh = q.get(`${QUOTE_SELECT} WHERE qu.id=?`, qu.id);
      const deal = qu.deal_id ? q.get('SELECT * FROM deals WHERE id=? AND org_id=?', qu.deal_id, qu.org_id) : null;
      for (const uid of new Set([qu.created_by, deal && deal.owner_id].filter(Boolean))) notify(uid, { kind: 'quote', title: subject, link: deal ? `#/deals/${deal.id}` : `#/quotes/${qu.id}` });
      emit(accept ? 'quote.accepted' : 'quote.declined', 'quote', fresh, null);
      // Optionally close the deal as won when the customer accepts.
      if (accept && deal && deal.status === 'open' && getSetting('quote_accept_wins_deal', true)) {
        const won = q.get("SELECT * FROM pipeline_stages WHERE org_id=? AND kind='won' ORDER BY position LIMIT 1", qu.org_id);
        if (won) {
          const old = q.get(`${ENTITIES.deals.select} WHERE d.id=?`, deal.id);
          q.update('deals', deal.id, { stage_id: won.id, probability: 100, status: 'won', closed_at: nowS, stage_changed_at: nowS, value: deal.value || fresh.total });
          dealStageEvents(q.get(`${ENTITIES.deals.select} WHERE d.id=?`, deal.id), old, null);
        }
      }
      send(res, 303, '', { Location: `/q/${params.token}` });
    });
  }, { public: true, raw: true });

  // ---------- Meeting booking page ----------
  function bookingOwner(slug) {
    const rows = q.all("SELECT u.*, o.status AS org_status FROM users u JOIN orgs o ON o.id=u.org_id WHERE u.active=1 AND u.booking LIKE ?", `%"slug":"${String(slug).replace(/[^a-z0-9-]/g, '')}"%`);
    for (const u of rows) { try { const b = JSON.parse(u.booking); if (b.enabled && b.slug === slug && u.org_status !== 'suspended') return { user: u, b }; } catch {} }
    return null;
  }
  function freeSlots(owner, b, date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return [];
    const dow = new Date(date + 'T12:00:00Z').getUTCDay();
    if (!b.days.includes(dow)) return [];
    const today = localToday();
    const maxDate = new Date(Date.now() + b.max_days * 864e5).toISOString().slice(0, 10);
    if (date < today || date > maxDate) return [];
    const toMin = t => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
    const busy = [
      ...q.all("SELECT due_at, COALESCE(duration_min,30) d FROM tasks WHERE org_id=? AND assigned_to=? AND status='open' AND type='meeting' AND substr(due_at,1,10)=?", owner.org_id, owner.id, date)
        .map(t => [toMin(t.due_at.slice(11, 16)), toMin(t.due_at.slice(11, 16)) + t.d]),
      ...q.all("SELECT starts_at, duration_min d FROM bookings WHERE org_id=? AND user_id=? AND status='confirmed' AND substr(starts_at,1,10)=?", owner.org_id, owner.id, date)
        .map(x => [toMin(x.starts_at.slice(11, 16)), toMin(x.starts_at.slice(11, 16)) + x.d]),
    ];
    const earliest = Date.now() + b.notice_hours * 3600e3;
    const out = [];
    for (let m = toMin(b.start); m + b.duration <= toMin(b.end); m += b.duration <= 30 ? b.duration : 30) {
      const s = m - b.buffer, e = m + b.duration + b.buffer;
      if (busy.some(([bs, be]) => s < be && e > bs)) continue;
      const stamp = `${date} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      if (localToDate(stamp).getTime() < earliest) continue;
      out.push(stamp.slice(11));
    }
    return out;
  }
  r.get('/book/:slug', ({ params, res }) => {
    const found = bookingOwner(params.slug);
    if (!found) return send(res, 404, page('Not found', '<h1>This booking page isn’t available</h1><p>The link may have changed. Please contact us directly.</p>'), { 'Content-Type': 'text/html; charset=utf-8' });
    runAsOrg(found.user.org_id, () => {
      const { user: u, b } = found;
      const tz = getSetting('timezone', 'UTC');
      const inner = `<h1>${esc(b.title)}</h1><p>${esc(b.duration)} minutes with ${esc(u.name)} · times shown in ${esc(tz)}${b.description ? '<br>' + esc(b.description) : ''}</p>
<div id="app" data-slug="${esc(b.slug)}" data-days='${esc(JSON.stringify(b.days))}' data-max="${b.max_days}" data-today="${localToday()}"><p class="muted">Loading available times…</p></div>
<noscript><p>Please enable JavaScript to pick a time.</p></noscript>`;
      send(res, 200, page(b.title, inner, { script: '<script src="/booking.js" defer></script>' }), { 'Content-Type': 'text/html; charset=utf-8' });
    });
  }, { public: true, raw: true });
  r.get('/api/public/book/:slug/slots', ({ params, query }) => {
    const found = bookingOwner(params.slug);
    if (!found) throw new HttpError(404, 'Not found');
    return runAsOrg(found.user.org_id, () => ({ date: query.date, slots: freeSlots(found.user, found.b, String(query.date || '')) }));
  }, { public: true });
  r.post('/api/public/book/:slug', async ({ params, body, req }) => {
    const found = bookingOwner(params.slug);
    if (!found) throw new HttpError(404, 'Not found');
    if (!auth.rateLimit('book:' + clientIp(req), 6, 3600e3)) throw new HttpError(429, 'Too many bookings from this network. Please contact us directly.');
    if (body._gotcha) return { ok: true };
    const { user: owner, b } = found;
    return runAsOrg(owner.org_id, async () => {
      const name = String(body.name || '').trim().slice(0, 120), email = String(body.email || '').trim().toLowerCase();
      if (!name || !EMAIL_RE.test(email)) throw new HttpError(400, 'Please enter your name and a valid email');
      const date = String(body.date || ''), time = String(body.time || '');
      if (!freeSlots(owner, b, date).includes(time)) throw new HttpError(409, 'Sorry, that time was just taken. Please choose another.');
      const starts = `${date} ${time}`;
      const { lead } = upsertLead({ ...normaliseSubmission({ name, email, phone: body.phone, company: body.company, message: body.notes }), ip: clientIp(req) }, { ownerId: owner.id, source: 'Booking page' });
      const token = randomToken(18);
      const taskId = q.insert('tasks', { title: `${b.title}: ${name}${body.company ? ' (' + String(body.company).slice(0, 80) + ')' : ''}`, type: 'meeting', due_at: starts, duration_min: b.duration,
        description: `Booked online.${body.notes ? '\n\n' + String(body.notes).slice(0, 2000) : ''}\nLocation: ${b.location}`, priority: 'high', assigned_to: owner.id, related_type: 'lead', related_id: lead.id });
      const bid = q.insert('bookings', { user_id: owner.id, lead_id: lead.id, task_id: taskId, name, email, phone: body.phone || null, company: body.company || null, notes: body.notes || null, starts_at: starts, duration_min: b.duration, token });
      q.insert('activities', { type: 'meeting', subject: `Booked a ${b.duration}-minute meeting for ${starts}`, body: body.notes || null, related_type: 'lead', related_id: lead.id });
      notify(owner.id, { kind: 'booking', title: `New meeting booked: ${name}`, body: starts, link: `#/leads/${lead.id}` });
      emit('booking.created', 'booking', q.get('SELECT * FROM bookings WHERE id=?', bid), null);
      const base = publicBase() || `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
      const conf = `${base}/book/c/${token}`;
      const brand = getSetting('company_brand', '');
      const msg = `Hi ${name},\n\nYour ${b.duration}-minute meeting with ${owner.name}${brand ? ' from ' + brand : ''} is confirmed for ${starts} (${getSetting('timezone', 'UTC')}).\n\nWhere: ${b.location}\n\nAdd it to your calendar or cancel: ${conf}\n\nSee you then!`;
      sendSystem({ to: email, toName: name, subject: `Confirmed: ${b.title} on ${starts}`, text: msg }).catch(e => console.error('[booking email]', e.message));
      sendSystem({ to: owner.email, toName: owner.name, subject: `New booking: ${name} on ${starts}`, text: `${name} (${email}${body.phone ? ', ' + body.phone : ''}${body.company ? ', ' + body.company : ''}) booked ${starts}.\n\n${body.notes || ''}` }).catch(() => {});
      return { ok: true, confirmation_url: `/book/c/${token}` };
    });
  }, { public: true });
  function bookingByToken(t) { return t && t.length >= 16 ? q.get('SELECT b.*, u.name AS owner_name, u.email AS owner_email, u.booking FROM bookings b LEFT JOIN users u ON u.id=b.user_id WHERE b.token=?', t) : null; }
  function icsTimes(bk) {
    const start = localToDate(bk.starts_at), end = new Date(start.getTime() + bk.duration_min * 60000);
    const f = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    return { start, end, s: f(start), e: f(end) };
  }
  r.get('/book/c/:token', ({ params, res }) => {
    const bk = bookingByToken(params.token);
    if (!bk) return send(res, 404, 'Booking not found');
    runAsOrg(bk.org_id, () => {
      let b = {}; try { b = JSON.parse(bk.booking || '{}'); } catch {}
      const t = icsTimes(bk);
      const title = `${b.title || 'Meeting'} with ${bk.owner_name || ''}`;
      const gcal = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${t.s}/${t.e}&details=${encodeURIComponent(b.location || '')}`;
      const cancelled = bk.status === 'cancelled';
      const when = t.start.toLocaleString('en-IN', { timeZone: getSetting('timezone', 'UTC'), weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
      const inner = cancelled ? `<h1>Meeting cancelled</h1><p>Your meeting on ${esc(when)} was cancelled.</p>`
        : `<h1 class="ok">You’re booked</h1><p><b>${esc(title)}</b><br>${esc(when)} (${esc(getSetting('timezone', 'UTC'))})<br>${esc(bk.duration_min)} minutes · ${esc(b.location || '')}</p>
<a class="btn" href="${esc(gcal)}" target="_blank" rel="noopener">Add to Google Calendar</a><a class="btn ghost" href="/book/c/${esc(params.token)}/ics">Download calendar file (.ics)</a>
<form method="post" action="/book/c/${esc(params.token)}/cancel"><button class="btn ghost" style="color:#b9382a">Cancel this meeting</button></form>`;
      send(res, 200, page('Booking', inner), { 'Content-Type': 'text/html; charset=utf-8' });
    });
  }, { public: true, raw: true });
  r.get('/book/c/:token/ics', ({ params, res }) => {
    const bk = bookingByToken(params.token);
    if (!bk) return send(res, 404, 'Booking not found');
    runAsOrg(bk.org_id, () => {
      let b = {}; try { b = JSON.parse(bk.booking || '{}'); } catch {}
      const t = icsTimes(bk), escI = s => String(s || '').replace(/[\\;,]/g, m => '\\' + m).replace(/\n/g, '\\n');
      const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Munshi CRM//Booking//EN', 'METHOD:PUBLISH', 'BEGIN:VEVENT', `UID:${bk.token}@munshi-crm`,
        `DTSTAMP:${t.s}`, `DTSTART:${t.s}`, `DTEND:${t.e}`, `SUMMARY:${escI((b.title || 'Meeting') + ' with ' + (bk.owner_name || ''))}`,
        `DESCRIPTION:${escI(b.location || '')}`, `ORGANIZER;CN=${escI(bk.owner_name)}:mailto:${bk.owner_email}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
      send(res, 200, ics, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="meeting.ics"' });
    });
  }, { public: true, raw: true });
  r.post('/book/c/:token/cancel', ({ params, res }) => {
    const bk = bookingByToken(params.token);
    if (!bk) return send(res, 404, 'Booking not found');
    runAsOrg(bk.org_id, () => {
      if (bk.status !== 'cancelled') {
        q.run("UPDATE bookings SET status='cancelled' WHERE id=?", bk.id);
        if (bk.task_id) q.run("UPDATE tasks SET status='done', completed_at=datetime('now'), title='Cancelled: '||title WHERE id=? AND org_id=?", bk.task_id, bk.org_id);
        if (bk.lead_id) q.insert('activities', { type: 'system', subject: `Customer cancelled the meeting on ${bk.starts_at}`, related_type: 'lead', related_id: bk.lead_id });
        if (bk.user_id) notify(bk.user_id, { kind: 'booking', title: `Meeting cancelled: ${bk.name}`, body: bk.starts_at, link: bk.lead_id ? `#/leads/${bk.lead_id}` : null });
      }
      send(res, 303, '', { Location: `/book/c/${params.token}` });
    });
  }, { public: true, raw: true });

  // ---------- Unsubscribe ----------
  const msgByToken = t => t && t.length >= 16 ? q.get('SELECT * FROM email_messages WHERE token=?', t) : null;
  r.get('/u/:token', ({ params, query, res }) => {
    const m = msgByToken(params.token);
    if (!m || !verifySig('u:' + params.token, query.s)) return send(res, 404, 'This unsubscribe link is not valid.');
    runAsOrg(m.org_id, () => send(res, 200, page('Unsubscribe', `<h1>Unsubscribe</h1><p>Stop receiving emails from ${esc(getSetting('company_brand', 'us'))}${m.to_email ? ` at <b>${esc(m.to_email)}</b>` : ''}?</p>
      <form method="post" action="/u/${esc(params.token)}?s=${esc(query.s)}"><button>Unsubscribe me</button></form>`), { 'Content-Type': 'text/html; charset=utf-8' }));
  }, { public: true, raw: true });
  r.post('/u/:token', ({ params, query, res }) => {
    const m = msgByToken(params.token);
    if (!m || !verifySig('u:' + params.token, query.s)) return send(res, 404, 'This unsubscribe link is not valid.');
    runAsOrg(m.org_id, () => {
      if (m.to_email) {
        suppress(m.to_email, 'unsubscribed');
        const nowS = new Date().toISOString().slice(0, 19).replace('T', ' ');
        for (const l of q.all('SELECT id FROM leads WHERE org_id=? AND email=?', m.org_id, m.to_email)) {
          q.run('UPDATE leads SET unsubscribed_at=?, consent_marketing=0 WHERE id=?', nowS, l.id);
          q.insert('activities', { type: 'system', subject: 'Unsubscribed from emails', related_type: 'lead', related_id: l.id });
          sequences.stopFor('lead', l.id, 'Unsubscribed');
        }
        for (const c of q.all('SELECT id FROM contacts WHERE org_id=? AND email=?', m.org_id, m.to_email)) {
          q.run('UPDATE contacts SET unsubscribed_at=?, do_not_email=1, consent_marketing=0 WHERE id=?', nowS, c.id);
          q.insert('activities', { type: 'system', subject: 'Unsubscribed from emails', related_type: 'contact', related_id: c.id });
          sequences.stopFor('contact', c.id, 'Unsubscribed');
        }
      }
      send(res, 200, page('Unsubscribed', `<h1>You’re unsubscribed</h1><p>You won’t receive further emails from ${esc(getSetting('company_brand', 'us'))}.</p>`), { 'Content-Type': 'text/html; charset=utf-8' });
    });
  }, { public: true, raw: true });

  // ---------- Email tracking ----------
  r.get('/t/o/:file', ({ params, req, res }) => {
    const m = msgByToken(String(params.file).replace(/\.gif$/, ''));
    if (m && !/bot|crawler|spider/i.test(String(req.headers['user-agent'] || ''))) {
      q.run("UPDATE email_messages SET open_count=open_count+1, opened_at=COALESCE(opened_at, datetime('now')) WHERE id=?", m.id);
      if (!m.opened_at) runAsOrg(m.org_id, () => {
        const a = m.activity_id && q.get('SELECT user_id FROM activities WHERE id=?', m.activity_id);
        if (a && a.user_id) notify(a.user_id, { kind: 'email', title: `Email opened: ${m.subject}`, body: m.to_email, link: m.related_type ? `#/${{ lead: 'leads', contact: 'contacts', deal: 'deals', company: 'companies' }[m.related_type]}/${m.related_id}` : null });
      });
    }
    send(res, 200, GIF, { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, private' });
  }, { public: true, raw: true });
  r.get('/t/c/:token', ({ params, query, res }) => {
    const url = String(query.u || '');
    if (!/^https?:\/\//i.test(url) || !verifySig('c:' + params.token + url, query.s)) return send(res, 400, 'Invalid link');
    const m = msgByToken(params.token);
    if (m) q.run("UPDATE email_messages SET click_count=click_count+1, clicked_at=COALESCE(clicked_at, datetime('now')), open_count=MAX(open_count,1), opened_at=COALESCE(opened_at, datetime('now')) WHERE id=?", m.id);
    send(res, 302, '', { Location: url, 'Cache-Control': 'no-store' });
  }, { public: true, raw: true });
};
module.exports.captureLead = captureLead;
