'use strict';
// One-to-one email: preview and send.
const { q } = require('../../db');
const { orgId } = require('../../context');
const { HttpError } = require('../../http');
const { ENTITIES } = require('../../entities');
const { EMAIL_RE } = require('../../services/leads');
const { renderTemplate, mergeContext } = require('../../services/events');
const { deliverCrmEmail } = require('../../services/email');
const { canSee, getRow } = require('../common');
const auth = require('../../auth');

module.exports = function (r) {
  function recordForMerge(type, id) {
    const def = { deal: ENTITIES.deals, contact: ENTITIES.contacts, lead: ENTITIES.leads, company: ENTITIES.companies }[type];
    return def ? getRow(def, id) || {} : {};
  }
  r.post('/api/email/preview', ({ user, body }) => {
    const rec = body.related_type && ['lead', 'contact', 'deal', 'company'].includes(body.related_type) && canSee(body.related_type, Number(body.related_id), user) ? recordForMerge(body.related_type, Number(body.related_id)) : {};
    const tpl = body.template_id ? q.get('SELECT * FROM email_templates WHERE id=? AND org_id=?', body.template_id, orgId()) : null;
    const me = q.get('SELECT id,name,email,phone FROM users WHERE id=?', user.id);
    const ctx = mergeContext(rec, me);
    return { to: rec.email || rec.contact_email || '', subject: renderTemplate(tpl ? tpl.subject : body.subject, ctx), body: renderTemplate(tpl ? tpl.body : body.body, ctx) };
  });
  r.post('/api/email/send', async ({ user, body }) => {
    if (!EMAIL_RE.test(body.to || '')) throw new HttpError(400, 'A valid recipient email is required');
    if (!body.subject || !body.body) throw new HttpError(400, 'Subject and message are required');
    if (!['lead', 'contact', 'deal', 'company'].includes(body.related_type) || !canSee(body.related_type, Number(body.related_id), user)) throw new HttpError(400, 'Send emails from a lead, contact, company or deal');
    if (!auth.rateLimit('email:' + user.id, 100, 3600e3)) throw new HttpError(429, 'Hourly email limit reached');
    if (body.related_type === 'contact') {
      const c = q.get('SELECT do_not_email FROM contacts WHERE id=? AND org_id=?', body.related_id, orgId());
      if (c && c.do_not_email) throw new HttpError(400, 'This contact has asked not to be emailed');
    }
    const me = q.get('SELECT id,name,email FROM users WHERE id=?', user.id);
    const res = await deliverCrmEmail({ to: body.to, subject: body.subject, body: body.body, related_type: body.related_type, related_id: Number(body.related_id), user: me, marketing: false });
    if (res.suppressed) throw new HttpError(400, 'This person unsubscribed from your emails, so it was not sent.');
    if (res.failed) throw new HttpError(502, 'Email could not be sent: ' + res.outcome.replace(/^failed: /, ''));
    if (body.related_type === 'lead') q.run("UPDATE leads SET status='contacted', last_activity_at=datetime('now') WHERE id=? AND org_id=? AND status='new'", body.related_id, orgId());
    return { ok: true, skipped: res.skipped, outcome: res.outcome };
  });
};
