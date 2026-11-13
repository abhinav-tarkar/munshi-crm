'use strict';
// Developer documentation: OpenAPI 3 description at /api/openapi.json and a readable reference at /api/docs.
const { send } = require('../http');
const { getPlatform } = require('../db');
const { publicBase } = require('../services/email');

const ref = name => ({ $ref: `#/components/schemas/${name}` });
const list = name => ({ type: 'object', properties: { rows: { type: 'array', items: ref(name) }, total: { type: 'integer' }, page: { type: 'integer' }, limit: { type: 'integer' } } });
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'integer' } };
const listParams = [
  { name: 'q', in: 'query', description: 'Search text', schema: { type: 'string' } },
  { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
  { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 500 } },
  { name: 'sort', in: 'query', schema: { type: 'string' } }, { name: 'dir', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
  { name: 'cf_<key>', in: 'query', description: 'Filter by a custom field value, e.g. cf_budget=High', schema: { type: 'string' } },
];
function crud(tag, schema, desc) {
  return {
    [`/api/${tag}`]: {
      get: { tags: [tag], summary: `List ${tag}`, description: desc, parameters: listParams, responses: { 200: { description: 'OK', content: { 'application/json': { schema: list(schema) } } } } },
      post: { tags: [tag], summary: `Create a ${schema.toLowerCase()}`, requestBody: { content: { 'application/json': { schema: ref(schema) } } }, responses: { 200: { description: 'Created record' }, 400: { description: 'Validation error' }, 409: { description: 'Duplicate (send "force": true to create anyway)' } } },
    },
    [`/api/${tag}/{id}`]: {
      get: { tags: [tag], summary: `Get a ${schema.toLowerCase()}`, parameters: [idParam], responses: { 200: { description: 'OK' }, 404: { description: 'Not found' } } },
      put: { tags: [tag], summary: `Update a ${schema.toLowerCase()}`, parameters: [idParam], requestBody: { content: { 'application/json': { schema: ref(schema) } } }, responses: { 200: { description: 'Updated record' } } },
      delete: { tags: [tag], summary: `Delete a ${schema.toLowerCase()}`, parameters: [idParam], responses: { 200: { description: 'Deleted' } } },
    },
    [`/api/${tag}/export.csv`]: { get: { tags: [tag], summary: `Export ${tag} as CSV`, responses: { 200: { description: 'CSV file' } } } },
    [`/api/${tag}/import`]: { post: { tags: [tag], summary: `Import ${tag} from CSV`, requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { csv: { type: 'string' } } } } } }, responses: { 200: { description: 'Import summary' } } } },
  };
}
const S = (props, required = []) => ({ type: 'object', required, properties: Object.fromEntries(Object.entries(props).map(([k, v]) => [k, typeof v === 'string' ? { type: v } : v])) });
const cfProp = { type: 'object', description: 'Custom field values keyed by field key (see GET /api/custom-fields)', additionalProperties: true };

function spec() {
  return {
    openapi: '3.0.3',
    info: { title: `${getPlatform('platform_name', 'Munshi CRM')} API`, version: '3.0.0',
      description: 'REST API for leads, contacts, companies, deals, tasks, quotes and more. Authenticate with a personal API token (Settings → Security → API tokens) as `Authorization: Bearer crm_…`. All data is scoped to your company.' },
    servers: [{ url: publicBase() || '/' }],
    components: {
      securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'Personal API token (crm_…)' }, formKey: { type: 'apiKey', in: 'header', name: 'X-CRM-Key', description: 'Website form secret key (sk_…), for /api/v1/leads only' } },
      schemas: {
        Lead: S({ first_name: 'string', last_name: 'string', email: 'string', phone: 'string', company_name: 'string', title: 'string', website: 'string', city: 'string', country: 'string', source: 'string',
          status: { type: 'string', enum: ['new', 'contacted', 'qualified', 'nurturing', 'unqualified'] }, rating: { type: 'string', enum: ['hot', 'warm', 'cold'] }, owner_id: 'integer', message: 'string', tags: 'string',
          utm_source: 'string', utm_medium: 'string', utm_campaign: 'string', consent_marketing: 'integer', cf: cfProp }),
        Contact: S({ first_name: 'string', last_name: 'string', email: 'string', phone: 'string', title: 'string', company_id: 'integer', owner_id: 'integer', lifecycle: { type: 'string', enum: ['prospect', 'opportunity', 'customer', 'partner', 'churned'] }, source: 'string', city: 'string', country: 'string', linkedin: 'string', tags: 'string', do_not_email: 'integer', consent_marketing: 'integer', cf: cfProp }),
        Company: S({ name: 'string', website: 'string', industry: 'string', size: 'string', phone: 'string', address: 'string', city: 'string', country: 'string', annual_revenue: 'number', owner_id: 'integer', tags: 'string', notes: 'string', cf: cfProp }, ['name']),
        Deal: S({ title: 'string', value: 'number', currency: 'string', stage_id: 'integer', expected_close: { type: 'string', format: 'date' }, contact_id: 'integer', company_id: 'integer', owner_id: 'integer', source: 'string', notes: 'string', tags: 'string', lost_reason: 'string', cf: cfProp }, ['title']),
        Task: S({ title: 'string', description: 'string', type: { type: 'string', enum: ['call', 'email', 'meeting', 'follow_up', 'todo'] }, due_at: { type: 'string', example: '2026-12-01 15:30' }, duration_min: 'integer', priority: { type: 'string', enum: ['low', 'normal', 'high'] }, status: { type: 'string', enum: ['open', 'done'] }, assigned_to: 'integer', related_type: { type: 'string', enum: ['lead', 'contact', 'deal', 'company'] }, related_id: 'integer' }, ['title']),
        Product: S({ name: 'string', sku: 'string', price: 'number', tax_rate: 'number', unit: 'string', description: 'string', active: 'integer' }, ['name']),
        LeadCapture: S({ name: 'string', first_name: 'string', last_name: 'string', email: 'string', phone: 'string', company: 'string', title: 'string', message: 'string', source: 'string', utm_campaign: 'string', consent: { type: 'string', description: 'Any truthy value records marketing consent' } }),
      },
    },
    security: [{ bearer: [] }],
    paths: {
      '/api/v1/leads': { post: { tags: ['capture'], summary: 'Capture a lead from your website backend or another app', description: 'Field names are matched flexibly (name, full_name, your-email, mobile, organisation…). Duplicate emails merge into the existing open lead. Unknown fields are kept on the lead.', security: [{ formKey: [] }, { bearer: [] }],
        requestBody: { content: { 'application/json': { schema: ref('LeadCapture') } } }, responses: { 200: { description: '{ ok, lead_id, created, merged, score, rating }' }, 401: { description: 'Invalid key' } } } },
      ...crud('leads', 'Lead', 'Filters: status, source, owner_id, rating, form_id, utm_campaign, tag, created_from, created_to'),
      '/api/leads/{id}/convert': { post: { tags: ['leads'], summary: 'Convert a lead into a contact, company and deal', parameters: [idParam], requestBody: { content: { 'application/json': { schema: S({ create_deal: 'boolean', deal_title: 'string', deal_value: 'number', stage_id: 'integer', expected_close: 'string' }) } } }, responses: { 200: { description: '{ contact_id, deal_id, company_id }' } } } },
      '/api/leads/bulk': { post: { tags: ['leads'], summary: 'Bulk assign / set status / tag / enrol in a sequence / delete', requestBody: { content: { 'application/json': { schema: S({ ids: { type: 'array', items: { type: 'integer' } }, action: { type: 'string', enum: ['assign', 'status', 'tag', 'sequence', 'delete'] }, value: 'string' }) } } }, responses: { 200: { description: 'OK' } } } },
      ...crud('contacts', 'Contact', 'Filters: lifecycle, owner_id, company_id, source'),
      ...crud('companies', 'Company', 'Filters: industry, owner_id, country, size'),
      ...crud('deals', 'Deal', 'Filters: stage_id, owner_id, status (open|won|lost), company_id, contact_id'),
      ...crud('tasks', 'Task', 'Filters: status, assigned_to, priority, type, related_type, related_id, mine=1, due=overdue|today|upcoming'),
      ...crud('products', 'Product', 'Filters: active'),
      '/api/activities': { post: { tags: ['timeline'], summary: 'Log a note, call, meeting, WhatsApp or SMS on a record', requestBody: { content: { 'application/json': { schema: S({ type: { type: 'string', enum: ['note', 'call', 'meeting', 'whatsapp', 'sms', 'email'] }, subject: 'string', body: 'string', outcome: 'string', duration_min: 'integer', related_type: 'string', related_id: 'integer' }) } } }, responses: { 200: { description: 'Activity' } } } },
      '/api/timeline/{type}/{id}': { get: { tags: ['timeline'], summary: 'Activities, tasks and sequence enrolments for a record', parameters: [{ name: 'type', in: 'path', required: true, schema: { type: 'string' } }, idParam], responses: { 200: { description: 'OK' } } } },
      '/api/email/send': { post: { tags: ['email'], summary: 'Send an email from a record (logged and tracked)', requestBody: { content: { 'application/json': { schema: S({ to: 'string', subject: 'string', body: 'string', related_type: 'string', related_id: 'integer' }) } } }, responses: { 200: { description: 'OK' } } } },
      '/api/quotes': { get: { tags: ['quotes'], summary: 'List quotes', responses: { 200: { description: 'OK' } } }, post: { tags: ['quotes'], summary: 'Create a quote with line items', responses: { 200: { description: '{ id }' } } } },
      '/api/quotes/{id}/share': { post: { tags: ['quotes'], summary: 'Get the customer link where the quote can be viewed and accepted online', parameters: [idParam], responses: { 200: { description: '{ url }' } } } },
      '/api/sequences/{id}/enroll': { post: { tags: ['sequences'], summary: 'Enrol a lead or contact in an email sequence', parameters: [idParam], requestBody: { content: { 'application/json': { schema: S({ entity_type: { type: 'string', enum: ['lead', 'contact'] }, entity_id: 'integer' }) } } }, responses: { 200: { description: 'OK' } } } },
      '/api/custom-fields': { get: { tags: ['settings'], summary: 'List custom field definitions', responses: { 200: { description: 'OK' } } } },
      '/api/search': { get: { tags: ['search'], summary: 'Search people, companies and deals', parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'OK' } } } },
      '/api/reports/dashboard': { get: { tags: ['reports'], summary: 'KPIs, funnel, forecast, leaderboard', parameters: [{ name: 'days', in: 'query', schema: { type: 'integer', default: 30 } }], responses: { 200: { description: 'OK' } } } },
    },
    'x-webhooks': 'Configure under Settings → Alerts & webhooks. JSON payload: { event, timestamp, data }. Signed with X-CRM-Signature: sha256=HMAC(secret, body). Events: lead.created, lead.updated, lead.converted, contact.created, deal.created, deal.stage_changed, deal.won, deal.lost, task.created, task.due, quote.viewed, quote.accepted, quote.declined, booking.created.',
  };
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function docsHtml() {
  const s = spec();
  const rows = Object.entries(s.paths).flatMap(([p, ops]) => Object.entries(ops).map(([m, op]) => ({ p, m, op })));
  const groups = {};
  for (const r of rows) (groups[r.op.tags[0]] = groups[r.op.tags[0]] || []).push(r);
  const schemaHtml = name => { const sc = s.components.schemas[name]; return sc ? `<table>${Object.entries(sc.properties).map(([k, v]) => `<tr><td><code>${k}</code>${(sc.required || []).includes(k) ? ' *' : ''}</td><td>${esc(v.type || 'object')}${v.enum ? ' — ' + v.enum.join(', ') : ''}${v.description ? ' — ' + esc(v.description) : ''}</td></tr>`).join('')}</table>` : ''; };
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/favicon.svg"><title>${esc(s.info.title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:980px;margin:0 auto;padding:28px 18px;color:#1a2233;line-height:1.5}h1{margin:0}h2{margin-top:36px;border-bottom:1px solid #e1e4eb;padding-bottom:6px;text-transform:capitalize}
.op{border:1px solid #e1e4eb;border-radius:8px;margin:10px 0;padding:10px 14px}.m{display:inline-block;min-width:58px;font:700 12px monospace;color:#fff;border-radius:4px;padding:2px 6px;text-align:center;margin-right:8px}
.get{background:#1e6fd9}.post{background:#1d7f53}.put{background:#b26b00}.delete{background:#b9382a}code,pre{background:#f3f4f7;border-radius:4px;padding:1px 5px;font-size:13px}pre{padding:12px;overflow:auto}
table{border-collapse:collapse;margin-top:8px;font-size:13px}td{border-bottom:1px solid #eef0f4;padding:4px 10px 4px 0;vertical-align:top}.muted{color:#687187}</style></head><body>
<h1>${esc(s.info.title)}</h1><p>${esc(s.info.description)}</p><p>Machine-readable spec: <a href="/api/openapi.json">/api/openapi.json</a> (import into Postman, Insomnia or any OpenAPI tool).</p>
<pre>curl ${esc(s.servers[0].url.replace(/\/$/, ''))}/api/leads?status=new \\\n  -H "Authorization: Bearer crm_YOUR_TOKEN"</pre>
<p class="muted">Errors return <code>{ "error": "message" }</code> with HTTP 400 (invalid), 401 (sign-in), 403 (permission), 404, 409 (duplicate), 429 (rate limit).</p>
${Object.entries(groups).map(([g, ops]) => `<h2>${esc(g)}</h2>${ops.map(({ p, m, op }) => `<div class="op"><span class="m ${m}">${m.toUpperCase()}</span><code>${esc(p)}</code> — ${esc(op.summary)}${op.description ? `<div class="muted">${esc(op.description)}</div>` : ''}${op.parameters && m === 'get' && op.parameters !== listParams ? '' : ''}</div>`).join('')}`).join('')}
<h2>Record fields</h2>${['Lead', 'Contact', 'Company', 'Deal', 'Task', 'Product', 'LeadCapture'].map(n => `<h3>${n}</h3>${schemaHtml(n)}`).join('')}
<h2>Webhooks</h2><p>${esc(s['x-webhooks'])}</p></body></html>`;
}

module.exports = function (r) {
  r.get('/api/openapi.json', () => spec(), { public: true });
  r.get('/api/docs', ({ res }) => send(res, 200, docsHtml(), { 'Content-Type': 'text/html; charset=utf-8' }), { public: true, raw: true });
};
