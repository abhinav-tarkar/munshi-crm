'use strict';
// Declarative entity definitions powering the generic CRUD API. Every query is restricted to the current organisation,
// and every link to another record (owner, company, contact, stage, related record) is checked to belong to it.
const { q, getSetting } = require('./db');
const { orgId } = require('./context');
const { HttpError } = require('./http');
const { scoreLead, rateFromScore, EMAIL_RE } = require('./services/leads');
const { emit } = require('./services/events');
const { notify } = require('./services/notify');

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
function checkEmail(v) { if (v && !EMAIL_RE.test(v)) throw new HttpError(400, `Invalid email address: ${v}`); }

const REF_TABLE = { owner_id: 'users', assigned_to: 'users', company_id: 'companies', contact_id: 'contacts', stage_id: 'pipeline_stages',
  deal_id: 'deals', default_owner_id: 'users', autoresponder_template_id: 'email_templates', template_id: 'email_templates', product_id: 'products' };
const REL_TABLE = { lead: 'leads', contact: 'contacts', deal: 'deals', company: 'companies' };
// Refuse links to records in another organisation (or that don't exist).
function assertRefs(data) {
  const org = orgId();
  for (const [k, table] of Object.entries(REF_TABLE)) {
    if (data[k] === undefined || data[k] === null || data[k] === '') continue;
    const id = Number(data[k]);
    if (!id || !q.get(`SELECT 1 FROM ${table} WHERE id=? AND org_id=?`, id, org)) throw new HttpError(400, `Unknown ${k.replace(/_id$|_to$/, '').replace(/_/g, ' ')}`);
    data[k] = id;
  }
  if (data.related_type !== undefined || data.related_id !== undefined) {
    if (data.related_type === null || data.related_type === '') { data.related_type = null; data.related_id = null; return; }
    const t = REL_TABLE[data.related_type];
    if (!t) throw new HttpError(400, 'Unknown related record type');
    if (!q.get(`SELECT 1 FROM ${t} WHERE id=? AND org_id=?`, Number(data.related_id), org)) throw new HttpError(400, 'Related record not found');
  }
}

const ENTITIES = {
  leads: {
    table: 'leads', type: 'lead', alias: 'l', ownerField: 'owner_id', cf: true,
    fields: ['first_name', 'last_name', 'email', 'phone', 'company_name', 'title', 'website', 'city', 'country', 'source', 'status',
      'rating', 'owner_id', 'message', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'landing_page',
      'referrer', 'tags', 'lost_reason', 'custom', 'consent_marketing'],
    search: ['first_name', 'last_name', 'email', 'company_name', 'phone', 'tags'],
    filters: ['status', 'source', 'owner_id', 'rating', 'form_id', 'utm_campaign'],
    sortable: ['created_at', 'updated_at', 'score', 'first_name', 'company_name', 'status', 'last_activity_at'],
    select: `SELECT l.*, u.name AS owner_name, f.name AS form_name FROM leads l LEFT JOIN users u ON u.id=l.owner_id LEFT JOIN forms f ON f.id=l.form_id`,
    csv: ['id', 'first_name', 'last_name', 'email', 'phone', 'company_name', 'title', 'website', 'city', 'country', 'source', 'status',
      'rating', 'score', 'owner_name', 'message', 'utm_source', 'utm_medium', 'utm_campaign', 'landing_page', 'tags', 'consent_marketing', 'created_at'],
    deleteRole: 'manager',
    beforeSave(data, old) {
      checkEmail(data.email);
      if (old && old.status === 'converted' && data.status && data.status !== 'converted') throw new HttpError(400, 'Converted leads cannot change status');
      if (data.status === 'converted' && (!old || old.status !== 'converted')) throw new HttpError(400, 'Use “Convert to deal” to convert a lead');
      const merged = { ...(old || {}), ...data };
      data.score = scoreLead(merged);
      if (!data.rating && (!old || !old.rating || data.score !== old.score)) data.rating = rateFromScore(data.score);
      if (!old && !data.status) data.status = 'new';
      if (!data.first_name && !data.last_name && !data.email && !data.phone && !old) throw new HttpError(400, 'A lead needs at least a name, email or phone');
      consentStamp(data, old);
    },
    beforeCreate(data, user, body) {
      if (data.email && !body.force) {
        const dup = q.get("SELECT id FROM leads WHERE org_id=? AND email=? AND status!='converted'", orgId(), data.email);
        if (dup) throw Object.assign(new HttpError(409, 'A lead with this email already exists'), { extra: { duplicate_id: dup.id } });
      }
      if (!data.owner_id) data.owner_id = user.id;
      if (!data.source) data.source = 'Manual';
    },
    afterCreate(row, user) {
      q.insert('activities', { type: 'system', subject: `Lead created manually by ${user.name}`, related_type: 'lead', related_id: row.id, user_id: user.id });
      emit('lead.created', 'lead', row, user);
    },
    afterUpdate(row, old, user) {
      if (old.status !== row.status) {
        q.insert('activities', { type: 'system', subject: `Status changed: ${old.status} → ${row.status}`, related_type: 'lead', related_id: row.id, user_id: user.id });
        if (row.status === 'unqualified') require('./services/sequences').stopFor('lead', row.id, 'Lead disqualified');
      }
      if (old.owner_id !== row.owner_id) {
        q.insert('activities', { type: 'system', subject: `Reassigned to ${row.owner_name || 'nobody'}`, related_type: 'lead', related_id: row.id, user_id: user.id });
        if (row.owner_id && row.owner_id !== user.id) notify(row.owner_id, { kind: 'assigned', title: `Lead assigned to you: ${[row.first_name, row.last_name].filter(Boolean).join(' ') || row.email}`, link: `#/leads/${row.id}` });
      }
      emit('lead.updated', 'lead', row, user);
    },
  },
  contacts: {
    table: 'contacts', type: 'contact', alias: 'c', ownerField: 'owner_id', cf: true,
    fields: ['first_name', 'last_name', 'email', 'phone', 'title', 'company_id', 'owner_id', 'lifecycle', 'source', 'city', 'country',
      'linkedin', 'tags', 'notes', 'do_not_email', 'consent_marketing'],
    search: ['first_name', 'last_name', 'email', 'phone', 'tags'],
    filters: ['lifecycle', 'owner_id', 'company_id', 'source'],
    sortable: ['created_at', 'updated_at', 'first_name', 'last_name', 'last_activity_at'],
    select: `SELECT c.*, co.name AS company_name, u.name AS owner_name FROM contacts c LEFT JOIN companies co ON co.id=c.company_id LEFT JOIN users u ON u.id=c.owner_id`,
    csv: ['id', 'first_name', 'last_name', 'email', 'phone', 'title', 'company_name', 'lifecycle', 'source', 'city', 'country', 'linkedin', 'tags', 'owner_name', 'consent_marketing', 'created_at'],
    deleteRole: 'manager',
    beforeSave(data, old) {
      checkEmail(data.email);
      if (!old && !data.first_name && !data.last_name && !data.email) throw new HttpError(400, 'A contact needs a name or email');
      consentStamp(data, old);
    },
    beforeCreate(data, user, body) {
      if (data.email && !body.force) {
        const dup = q.get('SELECT id FROM contacts WHERE org_id=? AND email=?', orgId(), data.email);
        if (dup) throw Object.assign(new HttpError(409, 'A contact with this email already exists'), { extra: { duplicate_id: dup.id } });
      }
      if (!data.owner_id) data.owner_id = user.id;
      if (!data.company_id && body.company_name) data.company_id = findOrCreateCompany(body.company_name, null, data.owner_id);
    },
    afterCreate(row, user) { emit('contact.created', 'contact', row, user); },
    afterUpdate(row, old) { if (row.do_not_email && !old.do_not_email) require('./services/sequences').stopFor('contact', row.id, 'Marked do-not-email'); },
  },
  companies: {
    table: 'companies', type: 'company', alias: 'co', ownerField: 'owner_id', cf: true,
    fields: ['name', 'domain', 'website', 'industry', 'size', 'phone', 'address', 'city', 'country', 'annual_revenue', 'owner_id', 'tags', 'notes'],
    search: ['name', 'domain', 'industry', 'city', 'tags'],
    filters: ['industry', 'owner_id', 'country', 'size'],
    sortable: ['created_at', 'updated_at', 'name', 'annual_revenue'],
    select: `SELECT co.*, u.name AS owner_name,
      (SELECT COUNT(*) FROM contacts c WHERE c.company_id=co.id AND c.org_id=co.org_id) AS contact_count,
      (SELECT COALESCE(SUM(value),0) FROM deals d WHERE d.company_id=co.id AND d.org_id=co.org_id AND d.status='open') AS open_pipeline
      FROM companies co LEFT JOIN users u ON u.id=co.owner_id`,
    csv: ['id', 'name', 'domain', 'website', 'industry', 'size', 'phone', 'city', 'country', 'annual_revenue', 'owner_name', 'tags', 'created_at'],
    deleteRole: 'manager',
    beforeSave(data, old) {
      if (!old && !data.name) throw new HttpError(400, 'Company name is required');
      if (data.website && !data.domain) data.domain = String(data.website).replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
    },
    beforeCreate(data, user) { if (!data.owner_id) data.owner_id = user.id; },
  },
  deals: {
    table: 'deals', type: 'deal', alias: 'd', ownerField: 'owner_id', cf: true,
    fields: ['title', 'value', 'currency', 'stage_id', 'probability', 'expected_close', 'contact_id', 'company_id', 'owner_id',
      'lost_reason', 'source', 'notes', 'tags'],
    search: ['d.title', 'co.name', 'c.first_name', 'c.last_name', 'd.tags'],
    filters: ['stage_id', 'owner_id', 'status', 'company_id', 'contact_id'],
    sortable: ['created_at', 'updated_at', 'value', 'expected_close', 'title'],
    select: `SELECT d.*, s.name AS stage_name, s.kind AS stage_kind, s.position AS stage_position, co.name AS company_name,
      TRIM(COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'')) AS contact_name, c.email AS contact_email, u.name AS owner_name
      FROM deals d LEFT JOIN pipeline_stages s ON s.id=d.stage_id LEFT JOIN companies co ON co.id=d.company_id
      LEFT JOIN contacts c ON c.id=d.contact_id LEFT JOIN users u ON u.id=d.owner_id`,
    csv: ['id', 'title', 'value', 'currency', 'stage_name', 'status', 'probability', 'expected_close', 'company_name', 'contact_name', 'owner_name', 'source', 'lost_reason', 'created_at', 'closed_at'],
    deleteRole: 'manager',
    beforeSave(data, old) {
      if (!old && !data.title) throw new HttpError(400, 'Deal title is required');
      if (data.value !== undefined) data.value = Number(data.value) || 0;
      if (data.stage_id !== undefined && data.stage_id !== null && (!old || Number(data.stage_id) !== old.stage_id)) {
        const st = q.get('SELECT * FROM pipeline_stages WHERE id=? AND org_id=?', data.stage_id, orgId());
        if (!st) throw new HttpError(400, 'Unknown pipeline stage');
        data.stage_id = st.id;
        data.probability = st.probability;
        data.status = st.kind === 'won' ? 'won' : st.kind === 'lost' ? 'lost' : 'open';
        data.closed_at = st.kind === 'open' ? null : now();
        data.stage_changed_at = now();
      }
    },
    beforeCreate(data, user) {
      if (!data.owner_id) data.owner_id = user.id;
      if (!data.currency) data.currency = getSetting('currency', 'INR');
      if (!data.stage_id) {
        const first = q.get("SELECT * FROM pipeline_stages WHERE org_id=? AND kind='open' ORDER BY position LIMIT 1", orgId());
        data.stage_id = first.id; data.probability = first.probability; data.stage_changed_at = now();
      }
    },
    afterCreate(row, user) {
      q.insert('activities', { type: 'system', subject: `Deal created in stage "${row.stage_name}"`, related_type: 'deal', related_id: row.id, user_id: user.id });
      if (row.owner_id && row.owner_id !== user.id) notify(row.owner_id, { kind: 'deal', title: `New deal for you: ${row.title}`, link: `#/deals/${row.id}` });
      emit('deal.created', 'deal', row, user);
    },
    afterUpdate(row, old, user) { dealStageEvents(row, old, user); },
  },
  tasks: {
    table: 'tasks', type: 'task', alias: 't', ownerField: 'assigned_to',
    fields: ['title', 'description', 'type', 'due_at', 'duration_min', 'priority', 'status', 'assigned_to', 'related_type', 'related_id'],
    search: ['t.title', 't.description'],
    filters: ['status', 'assigned_to', 'priority', 'type', 'related_type', 'related_id'],
    sortable: ['due_at', 'created_at', 'priority', 'title'],
    select: `SELECT t.*, u.name AS assignee_name,
      CASE t.related_type
        WHEN 'lead' THEN (SELECT TRIM(COALESCE(first_name,'')||' '||COALESCE(last_name,'')) FROM leads WHERE id=t.related_id AND org_id=t.org_id)
        WHEN 'contact' THEN (SELECT TRIM(COALESCE(first_name,'')||' '||COALESCE(last_name,'')) FROM contacts WHERE id=t.related_id AND org_id=t.org_id)
        WHEN 'deal' THEN (SELECT title FROM deals WHERE id=t.related_id AND org_id=t.org_id)
        WHEN 'company' THEN (SELECT name FROM companies WHERE id=t.related_id AND org_id=t.org_id) END AS related_name
      FROM tasks t LEFT JOIN users u ON u.id=t.assigned_to`,
    csv: ['id', 'title', 'type', 'due_at', 'priority', 'status', 'assignee_name', 'related_type', 'related_name', 'created_at', 'completed_at'],
    deleteRole: 'sales',
    beforeSave(data, old) {
      if (!old && !data.title) throw new HttpError(400, 'Task title is required');
      if (data.due_at) data.due_at = String(data.due_at).replace('T', ' ').slice(0, 16);
      if (data.status === 'done' && (!old || old.status !== 'done')) data.completed_at = now();
      if (data.status === 'open') data.completed_at = null;
      if (data.due_at !== undefined && (!old || data.due_at !== old.due_at)) data.reminder_sent = 0;
    },
    beforeCreate(data, user) { if (!data.assigned_to) data.assigned_to = user.id; data.created_by = user.id; },
    afterCreate(row, user) {
      if (row.assigned_to && row.assigned_to !== user.id) notify(row.assigned_to, { kind: 'task', title: `New task from ${user.name}: ${row.title}`, link: '#/tasks' });
      emit('task.created', 'task', row, user);
    },
    afterUpdate(row, old, user) {
      if (row.status === 'done' && old.status !== 'done' && row.related_type)
        q.insert('activities', { type: 'system', subject: `Task completed: ${row.title}`, related_type: row.related_type, related_id: row.related_id, user_id: user.id });
      if (row.assigned_to !== old.assigned_to && row.assigned_to && row.assigned_to !== user.id) notify(row.assigned_to, { kind: 'task', title: `Task assigned to you: ${row.title}`, link: '#/tasks' });
    },
  },
  products: {
    table: 'products', type: 'product', alias: 'p', adminWrite: 'manager',
    fields: ['name', 'sku', 'price', 'tax_rate', 'unit', 'description', 'active'],
    search: ['name', 'sku', 'description'], filters: ['active'], sortable: ['name', 'price', 'created_at'],
    select: 'SELECT p.* FROM products p', csv: ['id', 'name', 'sku', 'price', 'tax_rate', 'unit', 'description', 'active'],
    deleteRole: 'manager',
    beforeSave(data, old) { if (!old && !data.name) throw new HttpError(400, 'Product name is required'); },
  },
  email_templates: {
    table: 'email_templates', type: 'template', alias: 'e', adminWrite: 'manager',
    fields: ['name', 'subject', 'body'], search: ['name', 'subject'], filters: [], sortable: ['name', 'created_at'],
    select: 'SELECT e.* FROM email_templates e', deleteRole: 'manager',
    beforeSave(data, old) { if (!old && (!data.name || !data.subject || !data.body)) throw new HttpError(400, 'Name, subject and body are required'); },
  },
  automations: {
    table: 'automations', type: 'automation', alias: 'a', adminWrite: 'manager', readRole: 'manager',
    fields: ['name', 'trigger', 'conditions', 'actions', 'active'], search: ['name'], filters: ['trigger', 'active'], sortable: ['name', 'created_at'],
    select: 'SELECT a.* FROM automations a', deleteRole: 'manager',
    beforeSave(data, old) {
      for (const k of ['conditions', 'actions']) if (data[k] !== undefined) {
        const v = data[k] == null ? [] : typeof data[k] === 'string' ? JSON.parse(data[k] || '[]') : data[k];
        if (!Array.isArray(v)) throw new HttpError(400, `${k} must be a list`);
        // Actions may only point at this company's templates, users and sequences.
        if (k === 'actions') for (const a of v) {
          if (a.template_id && !q.get('SELECT 1 FROM email_templates WHERE id=? AND org_id=?', a.template_id, orgId())) throw new HttpError(400, 'Unknown email template in action');
          if (a.sequence_id && !q.get('SELECT 1 FROM sequences WHERE id=? AND org_id=?', a.sequence_id, orgId())) throw new HttpError(400, 'Unknown sequence in action');
          if (a.user_id && a.user_id !== 'round_robin' && !q.get('SELECT 1 FROM users WHERE id=? AND org_id=?', a.user_id, orgId())) throw new HttpError(400, 'Unknown user in action');
        }
        data[k] = JSON.stringify(v);
      }
      if (!old && (!data.name || !data.trigger)) throw new HttpError(400, 'Name and trigger are required');
    },
  },
  webhooks: {
    table: 'webhooks', type: 'webhook', alias: 'w', adminWrite: 'admin', readRole: 'admin',
    fields: ['name', 'url', 'events', 'format', 'secret', 'active'], search: ['name', 'url'], filters: [], sortable: ['name', 'created_at'],
    select: 'SELECT w.* FROM webhooks w', deleteRole: 'admin',
    beforeSave(data, old) {
      if (data.url !== undefined && !/^https:\/\//i.test(data.url) && !/^http:\/\/(localhost|127\.)/.test(data.url)) throw new HttpError(400, 'Webhook URL must use https://');
      if (data.url && /^https?:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[?::1|0\.0\.0\.0)/i.test(data.url)) throw new HttpError(400, 'Webhooks cannot point at private network addresses');
      if (!old && (!data.name || !data.url)) throw new HttpError(400, 'Name and URL are required');
    },
  },
};

function consentStamp(data, old) {
  if (data.consent_marketing === undefined) return;
  data.consent_marketing = data.consent_marketing ? 1 : 0;
  if (data.consent_marketing && (!old || !old.consent_marketing)) { data.consent_at = now(); data.consent_source = 'Recorded by team'; data.consent_text = 'Consent confirmed by the customer and recorded manually'; }
  if (!data.consent_marketing && old && old.consent_marketing) { data.consent_at = now(); data.consent_source = 'Withdrawn'; }
}

function dealStageEvents(row, old, user) {
  if (old.stage_id === row.stage_id) return;
  q.insert('activities', { type: 'system', subject: `Stage: ${old.stage_name || '—'} → ${row.stage_name}`, related_type: 'deal', related_id: row.id, user_id: user ? user.id : null });
  emit('deal.stage_changed', 'deal', row, user);
  if (row.status === 'won' && old.status !== 'won') {
    emit('deal.won', 'deal', row, user);
    if (row.contact_id) q.run("UPDATE contacts SET lifecycle='customer', updated_at=datetime('now') WHERE id=? AND org_id=?", row.contact_id, orgId());
  }
  if (row.status === 'lost' && old.status !== 'lost') emit('deal.lost', 'deal', row, user);
}

function findOrCreateCompany(name, domain, ownerId) {
  if (!name && !domain) return null;
  const org = orgId();
  let co = domain ? q.get('SELECT id FROM companies WHERE org_id=? AND domain=? COLLATE NOCASE', org, domain) : null;
  if (!co && name) co = q.get('SELECT id FROM companies WHERE org_id=? AND name=? COLLATE NOCASE', org, name);
  if (co) return co.id;
  return q.insert('companies', { name: name || domain, domain: domain || null, website: domain ? `https://${domain}` : null, owner_id: ownerId });
}

module.exports = { ENTITIES, findOrCreateCompany, now, assertRefs, dealStageEvents, REL_TABLE };
