'use strict';
// Turns a website submission into a lead, with origin checks.
const { q } = require('../../db');
const { runAsOrg } = require('../../context');
const { HttpError, clientIp } = require('../../http');
const { EMAIL_RE, normaliseSubmission, upsertLead } = require('../../services/leads');
const { emit, renderTemplate, mergeContext } = require('../../services/events');
const { deliverCrmEmail } = require('../../services/email');
const cf = require('../../services/customfields');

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

module.exports = { corsHeaders, originAllowed, captureLead };
