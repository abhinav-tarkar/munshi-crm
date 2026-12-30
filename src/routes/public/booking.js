'use strict';
// Meeting booking page.
const { q, getSetting } = require('../../db');
const { runAsOrg } = require('../../context');
const { HttpError, send, clientIp } = require('../../http');
const { EMAIL_RE, normaliseSubmission, upsertLead } = require('../../services/leads');
const { emit } = require('../../services/events');
const { sendSystem, publicBase } = require('../../services/email');
const { notify } = require('../../services/notify');
const { randomToken } = require('../../secret');
const { localToday, localToDate } = require('../../time');
const { esc } = require('../../services/quotes');
const { page } = require('./page');
const auth = require('../../auth');

module.exports = function (r) {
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
};
