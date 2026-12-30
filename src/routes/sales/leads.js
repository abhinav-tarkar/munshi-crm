'use strict';
// Lead conversion and bulk actions.
const { q, getSetting } = require('../../db');
const { orgId } = require('../../context');
const { HttpError } = require('../../http');
const { ENTITIES, findOrCreateCompany, now } = require('../../entities');
const { emit } = require('../../services/events');
const { notify } = require('../../services/notify');
const { audit, canSee, getRow } = require('../common');
const auth = require('../../auth');
const sequences = require('../../services/sequences');
const cf = require('../../services/customfields');

module.exports = function (r) {
  r.post('/api/leads/:id/convert', ({ user, body, params }) => {
    const lead = getRow(ENTITIES.leads, Number(params.id));
    if (!lead || !canSee('lead', lead.id, user)) throw new HttpError(404, 'Lead not found');
    if (lead.status === 'converted') throw new HttpError(400, 'Lead is already converted');
    const org = orgId();
    const result = q.tx(() => {
      const domain = lead.website ? String(lead.website).replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] : null;
      const companyId = (lead.company_name || domain) ? findOrCreateCompany(lead.company_name, domain, lead.owner_id || user.id) : null;
      const contact = lead.email ? q.get('SELECT id FROM contacts WHERE org_id=? AND email=?', org, lead.email) : null;
      const contactId = contact ? contact.id : q.insert('contacts', {
        first_name: lead.first_name, last_name: lead.last_name, email: lead.email, phone: lead.phone, title: lead.title,
        company_id: companyId, owner_id: lead.owner_id || user.id, lifecycle: 'opportunity', source: lead.source,
        city: lead.city, country: lead.country, tags: lead.tags, notes: lead.message, cf: cf.carry(lead.cf, 'contacts'),
        consent_marketing: lead.consent_marketing, consent_at: lead.consent_at, consent_text: lead.consent_text, consent_source: lead.consent_source, unsubscribed_at: lead.unsubscribed_at });
      if (contact) q.run("UPDATE contacts SET lifecycle=CASE WHEN lifecycle='customer' THEN lifecycle ELSE 'opportunity' END WHERE id=? AND org_id=?", contactId, org);
      let dealId = null;
      if (body.create_deal !== false) {
        const st = (body.stage_id && q.get('SELECT * FROM pipeline_stages WHERE id=? AND org_id=?', body.stage_id, org)) || q.get("SELECT * FROM pipeline_stages WHERE org_id=? AND kind='open' ORDER BY position LIMIT 1", org);
        dealId = q.insert('deals', { title: body.deal_title || `${lead.company_name || [lead.first_name, lead.last_name].filter(Boolean).join(' ') || lead.email} – new deal`,
          value: Number(body.deal_value) || 0, currency: getSetting('currency', 'INR'), stage_id: st.id, probability: st.probability,
          expected_close: body.expected_close || null, contact_id: contactId, company_id: companyId, owner_id: lead.owner_id || user.id,
          lead_id: lead.id, source: lead.source, stage_changed_at: now(), cf: cf.carry(lead.cf, 'deals') });
        q.insert('activities', { type: 'system', subject: 'Deal created from lead conversion', related_type: 'deal', related_id: dealId, user_id: user.id });
      }
      q.update('leads', lead.id, { status: 'converted', converted_contact_id: contactId, converted_deal_id: dealId, converted_at: now(), updated_at: now() });
      q.run("UPDATE activities SET related_type='contact', related_id=? WHERE org_id=? AND related_type='lead' AND related_id=?", contactId, org, lead.id);
      q.run("UPDATE tasks SET related_type='contact', related_id=? WHERE org_id=? AND related_type='lead' AND related_id=? AND status='open'", contactId, org, lead.id);
      q.run("UPDATE enrollments SET status='stopped', stop_reason='Lead converted', updated_at=datetime('now') WHERE org_id=? AND entity_type='lead' AND entity_id=? AND status='active'", org, lead.id);
      q.insert('activities', { type: 'system', subject: `Converted from lead #${lead.id}`, related_type: 'contact', related_id: contactId, user_id: user.id });
      return { contact_id: contactId, deal_id: dealId, company_id: companyId };
    });
    audit(user, 'convert', 'leads', lead.id, result);
    emit('lead.converted', 'lead', { ...lead, status: 'converted' }, user);
    if (result.deal_id) emit('deal.created', 'deal', getRow(ENTITIES.deals, result.deal_id), user);
    return result;
  });

  r.post('/api/leads/bulk', ({ user, body }) => {
    const ids = (body.ids || []).map(Number).filter(Boolean).slice(0, 5000).filter(id => canSee('lead', id, user));
    if (!ids.length) throw new HttpError(400, 'No leads selected');
    const org = orgId(), ph = ids.map(() => '?').join(',');
    if (body.action === 'delete') {
      auth.requireRole(user, 'manager');
      q.run(`DELETE FROM leads WHERE org_id=? AND id IN (${ph})`, org, ...ids);
      q.run(`DELETE FROM activities WHERE org_id=? AND related_type='lead' AND related_id IN (${ph})`, org, ...ids);
      q.run(`DELETE FROM tasks WHERE org_id=? AND related_type='lead' AND related_id IN (${ph})`, org, ...ids);
    } else if (body.action === 'assign') {
      const uid = Number(body.value) || null;
      if (uid && !q.get('SELECT 1 FROM users WHERE id=? AND org_id=?', uid, org)) throw new HttpError(400, 'Unknown user');
      q.run(`UPDATE leads SET owner_id=?, updated_at=datetime('now') WHERE org_id=? AND id IN (${ph})`, uid, org, ...ids);
      if (uid && uid !== user.id) notify(uid, { kind: 'assigned', title: `${ids.length} lead${ids.length > 1 ? 's' : ''} assigned to you by ${user.name}`, link: '#/leads' });
    } else if (body.action === 'status') {
      if (!['new', 'contacted', 'qualified', 'nurturing', 'unqualified'].includes(body.value)) throw new HttpError(400, 'Invalid status');
      q.run(`UPDATE leads SET status=?, updated_at=datetime('now') WHERE org_id=? AND status!='converted' AND id IN (${ph})`, body.value, org, ...ids);
    } else if (body.action === 'tag') {
      for (const id of ids) {
        const l = q.get('SELECT tags FROM leads WHERE id=? AND org_id=?', id, org);
        const tags = new Set(String(l.tags || '').split(',').map(t => t.trim()).filter(Boolean)); tags.add(String(body.value).trim());
        q.run('UPDATE leads SET tags=? WHERE id=? AND org_id=?', [...tags].join(', '), id, org);
      }
    } else if (body.action === 'sequence') {
      let n = 0; const errs = [];
      for (const id of ids) { try { const res = sequences.enroll(Number(body.value), 'lead', id, user.id); if (!res.already) n++; } catch (e) { errs.push(e.message); } }
      audit(user, 'bulk_sequence', 'leads', null, { ids: ids.length, enrolled: n });
      return { ok: true, count: n, skipped: ids.length - n, reason: errs[0] };
    } else throw new HttpError(400, 'Unknown bulk action');
    audit(user, 'bulk_' + body.action, 'leads', null, { ids, value: body.value });
    return { ok: true, count: ids.length };
  });
};
