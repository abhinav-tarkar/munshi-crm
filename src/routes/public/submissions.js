'use strict';
// Browser form submissions and the server-to-server lead API.
const { q } = require('../../db');
const { runAsOrg } = require('../../context');
const { HttpError, send, clientIp } = require('../../http');
const { esc } = require('../../services/quotes');
const { page } = require('./page');
const { corsHeaders, originAllowed, captureLead } = require('./capture');
const auth = require('../../auth');

module.exports = function (r) {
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
};
