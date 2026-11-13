'use strict';
// Sales workflows: lead conversion, bulk actions, timeline, email, pipeline, quotes, sequences, search, notifications, reports.
const { q, getSetting } = require('../db');
const { orgId } = require('../context');
const { HttpError, send } = require('../http');
const auth = require('../auth');
const { ENTITIES, findOrCreateCompany, now, dealStageEvents } = require('../entities');
const { EMAIL_RE } = require('../services/leads');
const { emit, renderTemplate, mergeContext } = require('../services/events');
const { deliverCrmEmail, publicBase } = require('../services/email');
const sequences = require('../services/sequences');
const cf = require('../services/customfields');
const { notify } = require('../services/notify');
const { randomToken } = require('../secret');
const { localStamp, localToday } = require('../time');
const { audit, pick, scopeFor, canSee, getRow } = require('./common');

const TYPE_TABLE = { lead: 'leads', contact: 'contacts', deal: 'deals', company: 'companies', quote: 'quotes', task: 'tasks' };
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------- Quotes (shared with public pages) ----------
const QUOTE_SELECT = `SELECT qu.*, d.title AS deal_title, co.name AS company_name, co.address AS company_address, co.city AS company_city, co.country AS company_country,
  TRIM(COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'')) AS contact_name, c.email AS contact_email, u.name AS created_by_name, u.email AS created_by_email, u.phone AS created_by_phone
  FROM quotes qu LEFT JOIN deals d ON d.id=qu.deal_id LEFT JOIN companies co ON co.id=qu.company_id LEFT JOIN contacts c ON c.id=qu.contact_id LEFT JOIN users u ON u.id=qu.created_by`;
function computeQuote(items, discountPct) {
  let subtotal = 0, tax = 0;
  for (const it of items) { const line = (Number(it.qty) || 0) * (Number(it.unit_price) || 0); subtotal += line; tax += line * (1 - (discountPct || 0) / 100) * ((Number(it.tax_rate) || 0) / 100); }
  const discounted = subtotal * (1 - (discountPct || 0) / 100);
  const round = n => Math.round(n * 100) / 100;
  return { subtotal: round(subtotal), tax_total: round(tax), total: round(discounted + tax) };
}
function brandBlock() {
  const logo = getSetting('brand_logo', ''), brand = getSetting('company_brand', '');
  return logo ? `<img src="${esc(logo)}" alt="${esc(brand)}" style="max-height:48px;max-width:220px">` : `<h1>${esc(brand)}</h1>`;
}
function renderQuoteHtml(qu, items, { publicView = false, token = '' } = {}) {
  const fmt = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: qu.currency || 'INR' }).format(n || 0);
  const color = getSetting('brand_color', '') || '#3346b0';
  const brand = getSetting('company_brand', '');
  const responded = ['accepted', 'rejected'].includes(qu.status);
  const expired = qu.valid_until && qu.valid_until < localToday() && !responded;
  const actions = !publicView ? '<button class="btn" onclick="print()">Print / Save as PDF</button>'
    : responded ? `<div class="banner ${qu.status}">${qu.status === 'accepted' ? `Accepted by ${esc(qu.accepted_name)} on ${esc(String(qu.accepted_at || '').slice(0, 10))}. Thank you!` : 'This quote was declined.'}</div>`
    : expired ? `<div class="banner rejected">This quote expired on ${esc(qu.valid_until)}. Please contact us for an updated quote.</div>`
    : `<form class="accept" method="post" action="/q/${esc(token)}/respond"><h3>Accept this quote</h3>
        <label>Your full name <input name="name" required maxlength="120" autocomplete="name"></label>
        <label class="ck"><input type="checkbox" name="agree" value="1" required> I accept this quote and its terms on behalf of ${esc(qu.company_name || 'my organisation')}.</label>
        <div class="row"><button class="btn" name="decision" value="accept">Accept quote</button><button class="btn ghost" name="decision" value="decline" formnovalidate>Decline</button></div>
        <label class="reason">Reason for declining (optional) <input name="reason" maxlength="300"></label></form>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg"><title>${esc(qu.number)} – ${esc(brand)}</title>
<style>body{font-family:Inter,Arial,sans-serif;color:#1d2433;max-width:820px;margin:32px auto;padding:0 20px;font-size:14px}
h1{font-size:26px;margin:0}table{width:100%;border-collapse:collapse;margin:24px 0}th,td{padding:10px 8px;border-bottom:1px solid #e3e6ec;text-align:left}
th{font-size:12px;color:#667}td.n,th.n{text-align:right}.top{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap}
.muted{color:#667}.tot td{border:none;padding:4px 8px}.grand td{font-size:18px;font-weight:700;border-top:2px solid #1d2433}
.btn{padding:10px 16px;background:${esc(color)};color:#fff;border:0;border-radius:6px;cursor:pointer;font:600 14px inherit}.btn.ghost{background:#fff;color:#1d2433;border:1px solid #cdd2dd}
.no-print{position:fixed;top:16px;right:16px}.banner{padding:14px 16px;border-radius:8px;margin:24px 0;font-weight:600}.banner.accepted{background:#e3f4ec;color:#1d7f53}.banner.rejected{background:#fbe9e6;color:#b9382a}
.accept{border:1px solid #e3e6ec;border-radius:10px;padding:20px;margin:28px 0;display:grid;gap:12px}.accept h3{margin:0}.accept label{display:grid;gap:6px;font-size:13px;font-weight:600}
.accept input:not([type=checkbox]){padding:10px;border:1px solid #cdd2dd;border-radius:6px;font:inherit}.ck{display:flex!important;gap:8px;align-items:flex-start;font-weight:400!important}.row{display:flex;gap:10px}.reason{font-weight:400!important;color:#667}
.tw{overflow-x:auto}@media print{.no-print,.accept{display:none}body{margin:0}}</style></head><body>
${publicView ? '' : `<div class="no-print">${actions}</div>`}
<div class="top"><div>${brandBlock()}<p class="muted">Quotation</p></div>
<div style="text-align:right"><strong>${esc(qu.number)}</strong><br><span class="muted">Date:</span> ${esc(String(qu.created_at).slice(0, 10))}<br>
${qu.valid_until ? `<span class="muted">Valid until:</span> ${esc(qu.valid_until)}<br>` : ''}</div></div>
<div style="margin-top:24px"><span class="muted">Prepared for</span><br><strong>${esc(qu.company_name || qu.contact_name || '')}</strong><br>
${qu.contact_name && qu.company_name ? esc(qu.contact_name) + '<br>' : ''}${esc(qu.contact_email || '')}<br>${esc([qu.company_address, qu.company_city, qu.company_country].filter(Boolean).join(', '))}</div>
${qu.title ? `<h2 style="font-size:18px;margin-top:24px">${esc(qu.title)}</h2>` : ''}
<div class="tw"><table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Tax</th><th class="n">Amount</th></tr></thead><tbody>
${items.map(i => `<tr><td>${esc(i.description)}</td><td class="n">${i.qty}</td><td class="n">${fmt(i.unit_price)}</td><td class="n">${i.tax_rate}%</td><td class="n">${fmt(i.qty * i.unit_price)}</td></tr>`).join('')}
</tbody></table></div>
<table style="width:320px;margin-left:auto"><tr class="tot"><td>Subtotal</td><td class="n">${fmt(qu.subtotal)}</td></tr>
${qu.discount_pct ? `<tr class="tot"><td>Discount (${qu.discount_pct}%)</td><td class="n">−${fmt(qu.subtotal * qu.discount_pct / 100)}</td></tr>` : ''}
<tr class="tot"><td>Tax</td><td class="n">${fmt(qu.tax_total)}</td></tr><tr class="grand"><td>Total</td><td class="n">${fmt(qu.total)}</td></tr></table>
${qu.notes ? `<h3>Notes</h3><p>${esc(qu.notes).replace(/\n/g, '<br>')}</p>` : ''}${qu.terms ? `<h3>Terms</h3><p class="muted">${esc(qu.terms).replace(/\n/g, '<br>')}</p>` : ''}
${publicView ? actions : ''}
<p class="muted" style="margin-top:40px">Prepared by ${esc(qu.created_by_name || '')} · ${esc(qu.created_by_email || '')}${qu.created_by_phone ? ' · ' + esc(qu.created_by_phone) : ''}</p></body></html>`;
}

module.exports = function (r) {
  // ---------- Leads: convert & bulk ----------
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

  // ---------- Timeline & activities ----------
  r.get('/api/timeline/:type/:id', ({ user, params }) => {
    if (!TYPE_TABLE[params.type] || ['quote', 'task'].includes(params.type)) throw new HttpError(400, 'Unknown type');
    const id = Number(params.id), org = orgId();
    if (!canSee(params.type, id, user)) throw new HttpError(404, 'Not found');
    const pairs = [[params.type, id]];
    if (params.type === 'company') {
      q.all('SELECT id FROM contacts WHERE org_id=? AND company_id=?', org, id).forEach(c => pairs.push(['contact', c.id]));
      q.all('SELECT id FROM deals WHERE org_id=? AND company_id=?', org, id).forEach(d => pairs.push(['deal', d.id]));
    }
    if (params.type === 'contact') q.all('SELECT id FROM deals WHERE org_id=? AND contact_id=?', org, id).forEach(d => pairs.push(['deal', d.id]));
    const where = pairs.map(() => '(a.related_type=? AND a.related_id=?)').join(' OR ');
    const activities = q.all(`SELECT a.*, u.name AS user_name, m.open_count, m.opened_at, m.click_count, m.clicked_at FROM activities a LEFT JOIN users u ON u.id=a.user_id
      LEFT JOIN email_messages m ON m.activity_id=a.id AND m.org_id=a.org_id WHERE a.org_id=? AND (${where}) ORDER BY a.occurred_at DESC, a.id DESC LIMIT 300`, org, ...pairs.flat());
    const tasks = q.all(`${ENTITIES.tasks.select} WHERE t.org_id=? AND (${pairs.map(() => '(t.related_type=? AND t.related_id=?)').join(' OR ')}) ORDER BY t.status='done', t.due_at IS NULL, t.due_at`, org, ...pairs.flat());
    const enrollments = ['lead', 'contact'].includes(params.type) ? q.all(`SELECT e.*, s.name AS sequence_name, (SELECT COUNT(*) FROM sequence_steps WHERE sequence_id=s.id) AS step_count
      FROM enrollments e JOIN sequences s ON s.id=e.sequence_id WHERE e.org_id=? AND e.entity_type=? AND e.entity_id=? ORDER BY e.id DESC`, org, params.type, id) : [];
    return { activities, tasks, enrollments };
  });

  r.post('/api/activities', ({ user, body }) => {
    if (!['lead', 'contact', 'deal', 'company'].includes(body.related_type)) throw new HttpError(400, 'Activity must be linked to a record');
    if (!canSee(body.related_type, Number(body.related_id), user)) throw new HttpError(404, 'Record not found');
    const data = pick(body, ['type', 'subject', 'body', 'outcome', 'duration_min', 'related_type', 'related_id', 'occurred_at']);
    if (!['note', 'call', 'email', 'meeting', 'whatsapp', 'sms'].includes(data.type)) throw new HttpError(400, 'Invalid activity type');
    if (!data.subject && !data.body) throw new HttpError(400, 'Write something first');
    if (data.occurred_at) data.occurred_at = String(data.occurred_at).replace('T', ' ').slice(0, 19); else delete data.occurred_at;
    data.related_id = Number(data.related_id);
    data.user_id = user.id;
    const id = q.insert('activities', data);
    const org = orgId();
    if (['lead', 'contact'].includes(body.related_type)) q.run(`UPDATE ${TYPE_TABLE[body.related_type]} SET last_activity_at=datetime('now') WHERE id=? AND org_id=?`, data.related_id, org);
    if (body.related_type === 'lead' && ['call', 'email', 'meeting', 'whatsapp', 'sms'].includes(data.type))
      q.run("UPDATE leads SET status='contacted' WHERE id=? AND org_id=? AND status='new'", data.related_id, org);
    return q.get('SELECT a.*, u.name AS user_name FROM activities a LEFT JOIN users u ON u.id=a.user_id WHERE a.id=?', id);
  });
  r.delete('/api/activities/:id', ({ user, params }) => {
    const a = q.get('SELECT * FROM activities WHERE id=? AND org_id=?', Number(params.id), orgId());
    if (!a) throw new HttpError(404, 'Not found');
    if (a.user_id !== user.id) auth.requireRole(user, 'manager');
    q.run('DELETE FROM activities WHERE id=? AND org_id=?', a.id, orgId());
    return { ok: true };
  });

  // ---------- Email ----------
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

  // ---------- Pipeline stages ----------
  r.get('/api/pipeline', () => ({ rows: q.all('SELECT s.*, (SELECT COUNT(*) FROM deals WHERE stage_id=s.id AND org_id=s.org_id) AS deal_count FROM pipeline_stages s WHERE s.org_id=? ORDER BY position', orgId()) }));
  r.put('/api/pipeline', ({ user, body }) => {
    auth.requireRole(user, 'admin');
    const stages = body.stages || [], org = orgId();
    if (stages.length > 30) throw new HttpError(400, 'Up to 30 stages');
    if (!stages.some(s => s.kind === 'open') || !stages.some(s => s.kind === 'won') || !stages.some(s => s.kind === 'lost'))
      throw new HttpError(400, 'The pipeline needs at least one open stage, one Won stage and one Lost stage');
    q.tx(() => {
      const keep = [];
      stages.forEach((s, i) => {
        if (!s.name) throw new HttpError(400, 'Every stage needs a name');
        const row = { name: String(s.name).slice(0, 60), probability: Math.max(0, Math.min(100, Number(s.probability) || 0)), kind: ['open', 'won', 'lost'].includes(s.kind) ? s.kind : 'open', position: i };
        if (s.id && q.get('SELECT 1 FROM pipeline_stages WHERE id=? AND org_id=?', Number(s.id), org)) { q.update('pipeline_stages', Number(s.id), row); keep.push(Number(s.id)); }
        else keep.push(q.insert('pipeline_stages', row));
      });
      const removed = q.all(`SELECT id FROM pipeline_stages WHERE org_id=? AND id NOT IN (${keep.map(() => '?').join(',')})`, org, ...keep);
      const fallback = q.get("SELECT id FROM pipeline_stages WHERE org_id=? AND kind='open' ORDER BY position LIMIT 1", org).id;
      for (const s of removed) { q.run('UPDATE deals SET stage_id=? WHERE stage_id=? AND org_id=?', fallback, s.id, org); q.run('DELETE FROM pipeline_stages WHERE id=? AND org_id=?', s.id, org); }
    });
    audit(user, 'update', 'pipeline', null);
    return { ok: true };
  });

  // ---------- Quotes ----------
  function saveQuote(id, body, user) {
    const org = orgId();
    const data = pick(body, ['title', 'deal_id', 'contact_id', 'company_id', 'status', 'currency', 'discount_pct', 'notes', 'terms', 'valid_until']);
    data.discount_pct = Math.max(0, Math.min(100, Number(data.discount_pct) || 0));
    if (data.status && !['draft', 'sent', 'accepted', 'rejected'].includes(data.status)) throw new HttpError(400, 'Invalid quote status');
    require('../entities').assertRefs(data);
    if (data.deal_id && (!data.contact_id || !data.company_id)) {
      const d = q.get('SELECT contact_id, company_id FROM deals WHERE id=? AND org_id=?', data.deal_id, org);
      if (d) { data.contact_id = data.contact_id || d.contact_id; data.company_id = data.company_id || d.company_id; }
    }
    const items = (body.items || []).slice(0, 200).filter(i => i.description || i.product_id).map((i, n) => ({
      product_id: i.product_id && q.get('SELECT 1 FROM products WHERE id=? AND org_id=?', i.product_id, org) ? Number(i.product_id) : null,
      description: String(i.description || '').slice(0, 1000), qty: Number(i.qty) || 0, unit_price: Number(i.unit_price) || 0, tax_rate: Number(i.tax_rate) || 0, position: n }));
    Object.assign(data, computeQuote(items, data.discount_pct), { updated_at: now() });
    return q.tx(() => {
      if (!id) {
        const n = (q.get('SELECT COUNT(*) AS n FROM quotes WHERE org_id=?', org).n || 0) + 1;
        data.number = `${getSetting('quote_prefix', 'Q-')}${new Date().getFullYear()}-${String(n).padStart(4, '0')}`;
        data.currency = data.currency || getSetting('currency', 'INR');
        data.terms = data.terms || getSetting('quote_terms', '');
        data.status = data.status || 'draft';
        data.created_by = user.id;
        data.public_token = randomToken(18);
        id = q.insert('quotes', data);
      } else q.update('quotes', id, data);
      q.run('DELETE FROM quote_items WHERE quote_id=?', id);
      items.forEach(it => q.insert('quote_items', { ...it, quote_id: id }));
      return id;
    });
  }
  const getQuote = id => q.get(`${QUOTE_SELECT} WHERE qu.id=? AND qu.org_id=?`, id, orgId());
  r.get('/api/quotes', ({ query }) => {
    const where = ['qu.org_id=?'], args = [orgId()];
    if (query.deal_id) { where.push('qu.deal_id=?'); args.push(query.deal_id); }
    if (query.status) { where.push('qu.status=?'); args.push(query.status); }
    if (query.q) { where.push('(qu.number LIKE ? OR qu.title LIKE ? OR co.name LIKE ?)'); args.push(`%${query.q}%`, `%${query.q}%`, `%${query.q}%`); }
    return { rows: q.all(`${QUOTE_SELECT} WHERE ${where.join(' AND ')} ORDER BY qu.id DESC LIMIT 500`, ...args) };
  });
  r.get('/api/quotes/:id', ({ params }) => {
    const quote = getQuote(Number(params.id));
    if (!quote) throw new HttpError(404, 'Quote not found');
    quote.items = q.all('SELECT * FROM quote_items WHERE quote_id=? ORDER BY position', quote.id);
    const base = publicBase();
    quote.public_url = quote.public_token && base ? `${base}/q/${quote.public_token}` : null;
    return quote;
  });
  r.post('/api/quotes', ({ user, body }) => {
    const id = saveQuote(null, body, user);
    if (body.deal_id) q.insert('activities', { type: 'system', subject: 'Quote created', related_type: 'deal', related_id: Number(body.deal_id), user_id: user.id });
    audit(user, 'create', 'quotes', id);
    return { id };
  });
  r.put('/api/quotes/:id', ({ user, body, params }) => {
    const old = getQuote(Number(params.id));
    if (!old) throw new HttpError(404, 'Quote not found');
    saveQuote(old.id, body, user);
    if (body.status && body.status !== old.status && old.deal_id) {
      q.insert('activities', { type: 'system', subject: `Quote ${old.number} marked ${body.status}`, related_type: 'deal', related_id: old.deal_id, user_id: user.id });
      if (body.status === 'accepted') emit('quote.accepted', 'quote', { ...old, status: 'accepted' }, user);
    }
    audit(user, 'update', 'quotes', old.id);
    return { ok: true };
  });
  r.post('/api/quotes/:id/share', ({ user, params, body }) => {
    const qu = getQuote(Number(params.id));
    if (!qu) throw new HttpError(404, 'Quote not found');
    if (body.regenerate || !qu.public_token) q.update('quotes', qu.id, { public_token: randomToken(18) });
    if (qu.status === 'draft') q.update('quotes', qu.id, { status: 'sent' });
    const fresh = getQuote(qu.id);
    const base = publicBase();
    if (!base) throw new HttpError(400, 'Set PUBLIC_URL (your CRM’s web address) so customers can open quote links');
    audit(user, 'share', 'quotes', qu.id);
    return { url: `${base}/q/${fresh.public_token}` };
  });
  r.delete('/api/quotes/:id', ({ user, params }) => {
    auth.requireRole(user, 'manager');
    q.run('DELETE FROM quotes WHERE id=? AND org_id=?', Number(params.id), orgId());
    audit(user, 'delete', 'quotes', Number(params.id));
    return { ok: true };
  });
  r.get('/api/quotes/:id/print', ({ params, res }) => {
    const quote = getQuote(Number(params.id));
    if (!quote) throw new HttpError(404, 'Quote not found');
    const items = q.all('SELECT * FROM quote_items WHERE quote_id=? ORDER BY position', quote.id);
    send(res, 200, renderQuoteHtml(quote, items), { 'Content-Type': 'text/html; charset=utf-8' });
  });

  // ---------- Sequences ----------
  r.get('/api/sequences', () => ({ rows: q.all(`SELECT s.*, (SELECT COUNT(*) FROM sequence_steps WHERE sequence_id=s.id) AS step_count,
      (SELECT COUNT(*) FROM enrollments WHERE sequence_id=s.id AND status='active') AS active_count,
      (SELECT COUNT(*) FROM enrollments WHERE sequence_id=s.id AND status='completed') AS completed_count,
      (SELECT COUNT(*) FROM enrollments WHERE sequence_id=s.id AND status='stopped') AS stopped_count
      FROM sequences s WHERE s.org_id=? ORDER BY s.name`, orgId()) }));
  r.get('/api/sequences/:id', ({ params }) => {
    const s = q.get('SELECT * FROM sequences WHERE id=? AND org_id=?', Number(params.id), orgId());
    if (!s) throw new HttpError(404, 'Not found');
    s.steps = sequences.steps(s.id);
    s.enrollments = q.all(`SELECT e.*, CASE e.entity_type WHEN 'lead' THEN (SELECT TRIM(COALESCE(first_name,'')||' '||COALESCE(last_name,''))||' · '||COALESCE(email,'') FROM leads WHERE id=e.entity_id AND org_id=e.org_id)
      ELSE (SELECT TRIM(COALESCE(first_name,'')||' '||COALESCE(last_name,''))||' · '||COALESCE(email,'') FROM contacts WHERE id=e.entity_id AND org_id=e.org_id) END AS person
      FROM enrollments e WHERE e.sequence_id=? AND e.org_id=? ORDER BY e.id DESC LIMIT 300`, s.id, orgId());
    s.stats = q.get(`SELECT COUNT(*) sent, SUM(open_count>0) opened, SUM(click_count>0) clicked FROM email_messages m JOIN activities a ON a.id=m.activity_id
      WHERE m.org_id=? AND a.subject LIKE ?`, orgId(), `Sequence “${s.name}”%`);
    return s;
  });
  function saveSequence(id, body, user) {
    auth.requireRole(user, 'manager');
    const org = orgId();
    if (!body.name) throw new HttpError(400, 'Name the sequence');
    const steps = (body.steps || []).slice(0, 20);
    if (!steps.length) throw new HttpError(400, 'Add at least one step');
    for (const s of steps) {
      if (!['email', 'task'].includes(s.kind)) throw new HttpError(400, 'Each step is an email or a task');
      if (s.kind === 'email' && !q.get('SELECT 1 FROM email_templates WHERE id=? AND org_id=?', s.template_id, org)) throw new HttpError(400, 'Choose an email template for every email step');
      if (Number(s.delay_days) < 0 || Number(s.delay_days) > 365) throw new HttpError(400, 'Wait between 0 and 365 days');
    }
    return q.tx(() => {
      const data = { name: String(body.name).slice(0, 100), active: body.active === false || body.active === 0 ? 0 : 1, stop_on_activity: body.stop_on_activity === false || body.stop_on_activity === 0 ? 0 : 1 };
      if (id) q.update('sequences', id, data); else id = q.insert('sequences', { ...data, created_by: user.id });
      q.run('DELETE FROM sequence_steps WHERE sequence_id=?', id);
      steps.forEach((s, i) => q.insert('sequence_steps', { sequence_id: id, position: i, delay_days: Number(s.delay_days) || 0, kind: s.kind, template_id: s.kind === 'email' ? Number(s.template_id) : null, task_title: s.kind === 'task' ? String(s.task_title || 'Follow up').slice(0, 200) : null }));
      return id;
    });
  }
  r.post('/api/sequences', ({ user, body }) => { const id = saveSequence(null, body, user); audit(user, 'create', 'sequences', id); return { id }; });
  r.put('/api/sequences/:id', ({ user, body, params }) => {
    if (!q.get('SELECT 1 FROM sequences WHERE id=? AND org_id=?', Number(params.id), orgId())) throw new HttpError(404, 'Not found');
    saveSequence(Number(params.id), body, user); audit(user, 'update', 'sequences', Number(params.id)); return { ok: true };
  });
  r.delete('/api/sequences/:id', ({ user, params }) => {
    auth.requireRole(user, 'manager');
    q.run('DELETE FROM sequences WHERE id=? AND org_id=?', Number(params.id), orgId());
    audit(user, 'delete', 'sequences', Number(params.id)); return { ok: true };
  });
  r.post('/api/sequences/:id/enroll', ({ user, body, params }) => {
    if (!canSee(body.entity_type, Number(body.entity_id), user)) throw new HttpError(404, 'Record not found');
    const res = sequences.enroll(Number(params.id), body.entity_type, Number(body.entity_id), user.id);
    return { ok: true, already: !!res.already };
  });
  r.post('/api/enrollments/:id/stop', ({ user, params }) => {
    const e = q.get('SELECT * FROM enrollments WHERE id=? AND org_id=?', Number(params.id), orgId());
    if (!e || !canSee(e.entity_type, e.entity_id, user)) throw new HttpError(404, 'Not found');
    sequences.stop(e.id, `Stopped by ${user.name}`);
    return { ok: true };
  });

  // ---------- Notifications ----------
  r.get('/api/notifications', ({ user }) => ({
    unread: q.get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND org_id=? AND read_at IS NULL', user.id, orgId()).n,
    rows: q.all('SELECT * FROM notifications WHERE user_id=? AND org_id=? ORDER BY id DESC LIMIT 40', user.id, orgId()),
  }));
  r.post('/api/notifications/read', ({ user, body }) => {
    if (body.id) q.run("UPDATE notifications SET read_at=datetime('now') WHERE id=? AND user_id=?", Number(body.id), user.id);
    else q.run("UPDATE notifications SET read_at=datetime('now') WHERE user_id=? AND read_at IS NULL", user.id);
    return { ok: true };
  });

  // ---------- Global search ----------
  r.get('/api/search', ({ user, query }) => {
    const term = String(query.q || '').trim();
    if (term.length < 2) return { results: [] };
    const like = `%${term}%`, out = [], org = orgId();
    const add = (type, def, sql, args, label) => {
      const scope = scopeFor(def, user);
      const rows = q.all(`${def.select} WHERE ${def.alias}.org_id=? AND (${sql})${scope ? ' AND ' + scope.sql : ''} LIMIT 6`, org, ...args, ...(scope ? [scope.arg] : []));
      rows.forEach(row => out.push({ type, id: row.id, label: label(row) }));
    };
    const person = r0 => [r0.first_name, r0.last_name].filter(Boolean).join(' ') || r0.email;
    add('lead', ENTITIES.leads, 'l.first_name LIKE ? OR l.last_name LIKE ? OR l.email LIKE ? OR l.company_name LIKE ? OR l.phone LIKE ?', [like, like, like, like, like], x => `${person(x)}${x.company_name ? ' · ' + x.company_name : ''}`);
    add('contact', ENTITIES.contacts, 'c.first_name LIKE ? OR c.last_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?', [like, like, like, like], x => `${person(x)}${x.company_name ? ' · ' + x.company_name : ''}`);
    add('company', ENTITIES.companies, 'co.name LIKE ? OR co.domain LIKE ?', [like, like], x => x.name);
    add('deal', ENTITIES.deals, 'd.title LIKE ?', [like], x => `${x.title} · ${x.stage_name || ''}`);
    return { results: out };
  });

  // ---------- Reports ----------
  r.get('/api/reports/dashboard', ({ user, query }) => {
    const days = Math.min(Math.max(Number(query.days) || 30, 1), 3650);
    const org = Number(orgId());
    const mine = query.scope === 'me' || (user.role === 'sales' && getSetting('visibility') === 'own');
    const uid = Number(user.id);
    const o = (alias, col = 'owner_id') => ` AND ${alias}.org_id=${org}` + (mine ? ` AND ${alias}.${col}=${uid}` : '');
    const since = `datetime('now','-${days} days')`, prevSince = `datetime('now','-${days * 2} days')`;
    const n = sql => q.get(sql).n, v = sql => q.get(sql).v;
    const kpi = {
      new_leads: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since}${o('l')}`),
      new_leads_prev: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${prevSince} AND l.created_at<${since}${o('l')}`),
      open_leads: n(`SELECT COUNT(*) n FROM leads l WHERE l.status IN ('new','contacted','qualified','nurturing')${o('l')}`),
      uncontacted: n(`SELECT COUNT(*) n FROM leads l WHERE l.status='new'${o('l')}`),
      open_pipeline: v(`SELECT COALESCE(SUM(value),0) v FROM deals d WHERE d.status='open'${o('d')}`),
      weighted_pipeline: v(`SELECT COALESCE(SUM(value*COALESCE(probability,0)/100.0),0) v FROM deals d WHERE d.status='open'${o('d')}`),
      won_value: v(`SELECT COALESCE(SUM(value),0) v FROM deals d WHERE d.status='won' AND d.closed_at>=${since}${o('d')}`),
      won_count: n(`SELECT COUNT(*) n FROM deals d WHERE d.status='won' AND d.closed_at>=${since}${o('d')}`),
      lost_count: n(`SELECT COUNT(*) n FROM deals d WHERE d.status='lost' AND d.closed_at>=${since}${o('d')}`),
      converted: n(`SELECT COUNT(*) n FROM leads l WHERE l.status='converted' AND l.converted_at>=${since}${o('l')}`),
      tasks_overdue: q.get(`SELECT COUNT(*) n FROM tasks t WHERE t.status='open' AND t.due_at < ?${o('t', 'assigned_to')}`, localStamp()).n,
      tasks_today: q.get(`SELECT COUNT(*) n FROM tasks t WHERE t.status='open' AND substr(t.due_at,1,10)=?${o('t', 'assigned_to')}`, localToday()).n,
      emails_sent: n(`SELECT COUNT(*) n FROM email_messages m WHERE m.created_at>=${since} AND m.org_id=${org}`),
      emails_opened: n(`SELECT COUNT(*) n FROM email_messages m WHERE m.created_at>=${since} AND m.org_id=${org} AND m.open_count>0`),
    };
    kpi.win_rate = kpi.won_count + kpi.lost_count ? Math.round(100 * kpi.won_count / (kpi.won_count + kpi.lost_count)) : null;
    kpi.avg_deal = kpi.won_count ? kpi.won_value / kpi.won_count : 0;
    const leadsByDay = q.all(`SELECT date(l.created_at) d, COUNT(*) n FROM leads l WHERE l.created_at>=${since}${o('l')} GROUP BY 1 ORDER BY 1`);
    const leadsBySource = q.all(`SELECT COALESCE(l.source,'Unknown') k, COUNT(*) n, SUM(l.status='converted') converted FROM leads l WHERE l.created_at>=${since}${o('l')} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`);
    const leadsByStatus = q.all(`SELECT l.status k, COUNT(*) n FROM leads l WHERE 1=1${o('l')} GROUP BY 1`);
    const pipeline = q.all(`SELECT s.id, s.name, s.kind, COUNT(d.id) n, COALESCE(SUM(d.value),0) v FROM pipeline_stages s LEFT JOIN deals d ON d.stage_id=s.id AND d.org_id=${org}${mine ? ` AND d.owner_id=${uid}` : ''} WHERE s.org_id=${org} AND s.kind='open' GROUP BY s.id ORDER BY s.position`);
    const campaigns = q.all(`SELECT l.utm_campaign k, COUNT(*) n, SUM(l.status='converted') converted FROM leads l WHERE l.utm_campaign IS NOT NULL AND l.created_at>=${since}${o('l')} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`);
    const leaderboard = q.all(`SELECT u.id, u.name,
        (SELECT COUNT(*) FROM deals d WHERE d.org_id=${org} AND d.owner_id=u.id AND d.status='won' AND d.closed_at>=${since}) won_count,
        (SELECT COALESCE(SUM(value),0) FROM deals d WHERE d.org_id=${org} AND d.owner_id=u.id AND d.status='won' AND d.closed_at>=${since}) won_value,
        (SELECT COUNT(*) FROM activities a WHERE a.org_id=${org} AND a.user_id=u.id AND a.type!='system' AND a.created_at>=${since}) activities,
        (SELECT COUNT(*) FROM leads l WHERE l.org_id=${org} AND l.owner_id=u.id AND l.status IN ('new','contacted','qualified','nurturing')) open_leads
        FROM users u WHERE u.org_id=${org} AND u.active=1 ORDER BY won_value DESC, activities DESC`);
    const forecast = q.all(`SELECT substr(d.expected_close,1,7) m, COALESCE(SUM(d.value),0) v, COALESCE(SUM(d.value*COALESCE(d.probability,0)/100.0),0) w, COUNT(*) n
        FROM deals d WHERE d.status='open' AND d.expected_close IS NOT NULL${o('d')} GROUP BY 1 ORDER BY 1 LIMIT 12`);
    const lostReasons = q.all(`SELECT COALESCE(d.lost_reason,'Not specified') k, COUNT(*) n FROM deals d WHERE d.status='lost' AND d.closed_at>=${since}${o('d')} GROUP BY 1 ORDER BY 2 DESC`);
    const funnel = {
      leads: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since}${o('l')}`),
      contacted: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since} AND l.status IN ('contacted','qualified','converted','nurturing')${o('l')}`),
      qualified: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since} AND l.status IN ('qualified','converted')${o('l')}`),
      converted: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since} AND l.status='converted'${o('l')}`),
      won: n(`SELECT COUNT(*) n FROM deals d JOIN leads l ON l.id=d.lead_id WHERE l.created_at>=${since} AND d.status='won'${o('d')}`),
    };
    const recentLeads = q.all(`${ENTITIES.leads.select} WHERE 1=1${o('l')} ORDER BY l.created_at DESC LIMIT 8`);
    const myTasks = q.all(`${ENTITIES.tasks.select} WHERE t.org_id=? AND t.status='open' AND t.assigned_to=? ORDER BY t.due_at IS NULL, t.due_at LIMIT 8`, org, uid);
    const stale = q.all(`${ENTITIES.deals.select} WHERE d.status='open' AND COALESCE(d.stage_changed_at,d.created_at) < datetime('now','-14 days')${o('d')} ORDER BY d.value DESC LIMIT 6`);
    return { days, kpi, leadsByDay, leadsBySource, leadsByStatus, pipeline, campaigns, leaderboard, forecast, lostReasons, funnel, recentLeads, myTasks, stale, now: localStamp() };
  });
};
module.exports.renderQuoteHtml = renderQuoteHtml;
module.exports.QUOTE_SELECT = QUOTE_SELECT;
module.exports.dealStageEvents = dealStageEvents;
module.exports.esc = esc;
