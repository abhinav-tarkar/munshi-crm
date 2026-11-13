'use strict';
// Event bus: every important CRM event runs the company's automations, fires its webhooks (Slack/Discord/Google Sheets/
// Zapier-style JSON), Telegram alerts and in-app notifications. Everything runs inside the event's organisation.
const crypto = require('node:crypto');
const { q, getSetting } = require('../db');
const { orgId, runAsOrg } = require('../context');
const { roundRobinUser } = require('./leads');
const { notify } = require('./notify');

const EVENTS = ['lead.created', 'lead.updated', 'lead.converted', 'contact.created', 'deal.created', 'deal.stage_changed',
  'deal.won', 'deal.lost', 'task.created', 'task.due', 'quote.viewed', 'quote.accepted', 'quote.declined', 'booking.created', 'email.opened'];

const TABLE_FOR = { lead: 'leads', contact: 'contacts', deal: 'deals', task: 'tasks', company: 'companies', quote: 'quotes', booking: 'bookings' };
const SETTABLE = {
  lead: ['status', 'rating', 'source', 'tags', 'owner_id'],
  contact: ['lifecycle', 'tags', 'owner_id'],
  deal: ['stage_id', 'tags', 'owner_id', 'probability'],
};

function renderTemplate(str, ctx) {
  return String(str || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => (ctx[k] !== undefined && ctx[k] !== null ? String(ctx[k]) : ''));
}
function mergeContext(record = {}, user = null) {
  const first = record.first_name || (record.contact_name || record.name || '').split(' ')[0] || 'there';
  let cf = {}; try { cf = JSON.parse(record.cf || '{}') || {}; } catch {}
  return {
    ...cf, ...record, first_name: first, full_name: [record.first_name, record.last_name].filter(Boolean).join(' ') || record.contact_name || record.name || '',
    company: record.company_name || record.company || '', company_brand: getSetting('company_brand', ''), user_name: user ? user.name : getSetting('company_brand', ''),
    user_email: user ? user.email : '', user_phone: user ? user.phone || '' : '', deal_title: record.title || '', deal_value: record.value || '',
  };
}

function evalCondition(rec, c) {
  let v = rec[c.field];
  if (v === undefined && String(c.field).startsWith('cf.')) { try { v = JSON.parse(rec.cf || '{}')[c.field.slice(3)]; } catch {} }
  const s = v === null || v === undefined ? '' : String(Array.isArray(v) ? v.join(',') : v).toLowerCase();
  const t = String(c.value ?? '').toLowerCase();
  switch (c.op) {
    case 'equals': return s === t;
    case 'not_equals': return s !== t;
    case 'contains': return s.includes(t);
    case 'not_contains': return !s.includes(t);
    case 'gte': return Number(v) >= Number(c.value);
    case 'lte': return Number(v) <= Number(c.value);
    case 'is_empty': return s === '';
    case 'not_empty': return s !== '';
    default: return false;
  }
}

const { localInDays } = require('../time');

async function runAction(a, entity, rec, actor) {
  const table = TABLE_FOR[entity];
  const ownerId = rec.owner_id || rec.assigned_to || null;
  switch (a.type) {
    case 'assign': {
      const uid = a.user_id === 'round_robin' ? roundRobinUser() : Number(a.user_id);
      const valid = uid && q.get('SELECT 1 FROM users WHERE id=? AND org_id=?', uid, orgId());
      if (valid && SETTABLE[entity]) { q.update(table, rec.id, { owner_id: uid }); rec.owner_id = uid; notify(uid, { kind: 'assigned', title: `Assigned to you: ${rec.first_name || rec.title || 'a record'}`, link: `#/${table}/${rec.id}` }); }
      break;
    }
    case 'create_task':
      q.insert('tasks', { title: renderTemplate(a.title || 'Follow up', mergeContext(rec)), type: a.task_type || 'call',
        description: a.description || null, due_at: localInDays(a.due_in_days ?? 1), priority: a.priority || 'normal',
        assigned_to: rec.owner_id || ownerId, related_type: entity, related_id: rec.id, created_by: actor ? actor.id : null });
      break;
    case 'send_email': {
      const tpl = q.get('SELECT * FROM email_templates WHERE id=? AND org_id=?', a.template_id, orgId());
      const to = rec.email || (rec.contact_id && (q.get('SELECT email FROM contacts WHERE id=? AND org_id=?', rec.contact_id, orgId()) || {}).email);
      if (!tpl || !to) break;
      const owner = rec.owner_id ? q.get('SELECT id,name,email,phone FROM users WHERE id=?', rec.owner_id) : null;
      const ctx = mergeContext(rec, owner);
      const { deliverCrmEmail } = require('./email');
      await deliverCrmEmail({ to, subject: renderTemplate(tpl.subject, ctx), body: renderTemplate(tpl.body, ctx), related_type: entity, related_id: rec.id, user: owner, source: 'Auto email' });
      break;
    }
    case 'enroll_sequence':
      if (['lead', 'contact'].includes(entity) && a.sequence_id) {
        try { require('./sequences').enroll(Number(a.sequence_id), entity, rec.id, actor && actor.id); } catch (e) { console.error('[automation enroll]', e.message); }
      }
      break;
    case 'add_tag': {
      if (!SETTABLE[entity]) break;
      const tags = new Set(String(rec.tags || '').split(',').map(t => t.trim()).filter(Boolean));
      tags.add(a.tag); rec.tags = [...tags].join(', ');
      q.update(table, rec.id, { tags: rec.tags });
      break;
    }
    case 'set_field':
      if (SETTABLE[entity] && SETTABLE[entity].includes(a.field)) { q.update(table, rec.id, { [a.field]: a.value }); rec[a.field] = a.value; }
      break;
    case 'notify':
      await notifyText(renderTemplate(a.message || 'CRM alert', mergeContext(rec)));
      if (ownerId) notify(ownerId, { kind: 'automation', title: renderTemplate(a.message || 'CRM alert', mergeContext(rec)), link: TABLE_FOR[entity] ? `#/${TABLE_FOR[entity]}/${rec.id}` : null });
      break;
  }
}

async function runAutomations(event, entity, rec, actor) {
  const list = q.all('SELECT * FROM automations WHERE org_id=? AND active=1 AND trigger=?', orgId(), event);
  for (const auto of list) {
    try {
      const conds = JSON.parse(auto.conditions || '[]');
      if (!conds.every(c => evalCondition(rec, c))) continue;
      for (const a of JSON.parse(auto.actions || '[]')) await runAction(a, entity, rec, actor);
      q.run("UPDATE automations SET runs=runs+1, last_run_at=datetime('now') WHERE id=?", auto.id);
    } catch (e) { console.error(`[automation ${auto.id}]`, e.message); }
  }
}

function summary(event, rec) {
  const name = [rec.first_name, rec.last_name].filter(Boolean).join(' ') || rec.title || rec.name || rec.number || rec.email || `#${rec.id}`;
  const base = require('./email').publicBase();
  switch (event) {
    case 'lead.created': return `🆕 New lead: ${name}${rec.company_name ? ` (${rec.company_name})` : ''} — ${rec.email || rec.phone || ''} · source: ${rec.source || '-'} · score ${rec.score}${base ? `\n${base}/#/leads/${rec.id}` : ''}`;
    case 'deal.won': return `🏆 Deal won: ${name} — ${rec.value} ${rec.currency || getSetting('currency', '')}`;
    case 'deal.lost': return `❌ Deal lost: ${name}${rec.lost_reason ? ` (${rec.lost_reason})` : ''}`;
    case 'deal.stage_changed': return `➡️ Deal "${name}" moved to ${rec.stage_name || 'a new stage'}`;
    case 'lead.converted': return `✅ Lead converted: ${name}`;
    case 'task.due': return `⏰ Task due: ${rec.title}`;
    case 'quote.accepted': return `✍️ Quote ${rec.number} accepted by ${rec.accepted_name || 'the customer'} — ${rec.total} ${rec.currency || ''}`;
    case 'booking.created': return `📅 New meeting booked: ${rec.name || ''} ${rec.email ? '(' + rec.email + ')' : ''} at ${rec.starts_at}`;
    default: return `${event}: ${name}`;
  }
}

async function postWebhook(h, event, rec) {
  let body;
  if (h.format === 'slack') body = { text: summary(event, rec) };
  else if (h.format === 'discord') body = { content: summary(event, rec) };
  else body = { event, timestamp: new Date().toISOString(), data: rec };
  const payload = JSON.stringify(body);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'MunshiCRM-Webhook' };
  if (h.secret) headers['X-CRM-Signature'] = 'sha256=' + crypto.createHmac('sha256', h.secret).update(payload).digest('hex');
  try {
    const r = await fetch(h.url, { method: 'POST', headers, body: payload, signal: AbortSignal.timeout(10000), redirect: 'manual' }); // don't follow redirects (Google Apps Script answers 302 after running)
    q.run('UPDATE webhooks SET last_status=? WHERE id=?', `${r.status} @ ${new Date().toISOString()}`, h.id);
  } catch (e) {
    q.run('UPDATE webhooks SET last_status=? WHERE id=?', `error: ${e.message}`, h.id);
  }
}

async function notifyText(text) {
  const token = getSetting('telegram_bot_token', ''), chat = getSetting('telegram_chat_id', '');
  if (!token || !chat) return;
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(10000),
    });
  } catch (e) { console.error('[telegram]', e.message); }
}

// Strip fields that should never leave the CRM in a webhook.
const PRIVATE_FIELDS = ['public_token', 'ip', 'user_agent', 'token'];
function clean(rec) { const o = { ...rec }; for (const k of PRIVATE_FIELDS) delete o[k]; return o; }

// Fire-and-forget so API responses stay fast. Captures the current organisation explicitly.
function emit(event, entity, rec, actor = null) {
  const org = orgId();
  setImmediate(() => runAsOrg(org, async () => {
    try {
      await runAutomations(event, entity, { ...rec }, actor);
      const table = TABLE_FOR[entity];
      const fresh = table ? (q.get(`SELECT * FROM ${table} WHERE id=? AND org_id=?`, rec.id, org) || rec) : rec;
      const data = clean({ ...fresh, stage_name: rec.stage_name });
      for (const h of q.all('SELECT * FROM webhooks WHERE org_id=? AND active=1', org)) {
        const evs = h.events.split(',').map(s => s.trim());
        if (evs.includes(event) || evs.includes('*')) postWebhook(h, event, data);
      }
      if (getSetting('telegram_events', ['lead.created', 'deal.won', 'quote.accepted', 'booking.created']).includes(event)) await notifyText(summary(event, data));
      // In-app notifications
      if (event === 'lead.created' && fresh.owner_id && (!actor || actor.id !== fresh.owner_id))
        notify(fresh.owner_id, { kind: 'lead', title: `New lead: ${[fresh.first_name, fresh.last_name].filter(Boolean).join(' ') || fresh.email || fresh.phone}`, body: fresh.company_name || fresh.source, link: `#/leads/${fresh.id}` });
      if (event === 'deal.won' && fresh.owner_id && (!actor || actor.id !== fresh.owner_id)) notify(fresh.owner_id, { kind: 'deal', title: `Deal won: ${fresh.title}`, link: `#/deals/${fresh.id}` });
    } catch (e) { console.error('[events]', e); }
  }));
}

module.exports = { emit, EVENTS, renderTemplate, mergeContext, postWebhook, notifyText, evalCondition, summary };
