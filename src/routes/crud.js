'use strict';
// Generic list / get / create / update / delete / CSV import & export for every record type, plus custom-field admin.
const { q } = require('../db');
const { orgId } = require('../context');
const { HttpError, send } = require('../http');
const auth = require('../auth');
const { ENTITIES, findOrCreateCompany, now, assertRefs } = require('../entities');
const { normaliseSubmission, upsertLead } = require('../services/leads');
const cf = require('../services/customfields');
const { parseCSV, toCSV } = require('../csv');
const { localToday } = require('../time');
const { audit, pick, canSee, getRow, listRows, guardRequired } = require('./common');


module.exports = function (r) {
  for (const [name, def] of Object.entries(ENTITIES)) {
    const base = `/api/${name}`;
    const canWrite = user => def.adminWrite ? auth.requireRole(user, def.adminWrite) : null;
    const canRead = user => def.readRole ? auth.requireRole(user, def.readRole) : null;

    r.get(base, ({ user, query }) => { canRead(user); return listRows(def, user, query); });

    r.get(`${base}/export.csv`, ({ user, query, res }) => {
      auth.requireRole(user, 'manager');
      const { rows } = listRows(def, user, query, { all: true });
      const defsList = def.cf ? cf.defs(name) : [];
      const cols = [...(def.csv || Object.keys(rows[0] || {})), ...defsList.map(d => d.label)];
      const out = rows.map(row => {
        let vals = {}; try { vals = JSON.parse(row.cf || '{}') || {}; } catch {}
        const o = { ...row };
        for (const d of defsList) { const v = vals[d.key]; o[d.label] = Array.isArray(v) ? v.join(', ') : v; }
        return o;
      });
      audit(user, 'export', name, null, { count: rows.length });
      send(res, 200, toCSV(out, cols), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}-${localToday()}.csv"` });
    });

    r.get(`${base}/:id`, ({ user, params }) => {
      canRead(user);
      const row = getRow(def, Number(params.id));
      if (!row || !canSee(def.type, row.id, user)) throw new HttpError(404, 'Not found');
      return row;
    });

    r.post(base, ({ user, body }) => {
      canWrite(user);
      const data = pick(body, def.fields);
      if (def.beforeCreate) def.beforeCreate(data, user, body);
      if (def.beforeSave) def.beforeSave(data, null, user);
      if (def.cf) { const v = cf.buildCf(name, body.cf || {}, null, true); if (v !== undefined) data.cf = v; }
      assertRefs(data);
      guardRequired(def.table, data, true);
      const id = q.insert(def.table, data);
      const row = getRow(def, id);
      audit(user, 'create', name, id);
      if (def.afterCreate) def.afterCreate(row, user);
      return row;
    });

    r.put(`${base}/:id`, ({ user, body, params }) => {
      canWrite(user);
      const id = Number(params.id);
      const old = getRow(def, id);
      if (!old || !canSee(def.type, id, user)) throw new HttpError(404, 'Not found');
      const data = pick(body, def.fields);
      if (def.beforeSave) def.beforeSave(data, old, user);
      if (def.cf && body.cf !== undefined) { const v = cf.buildCf(name, body.cf || {}, old.cf, false); if (v !== undefined) data.cf = v; }
      assertRefs(data);
      guardRequired(def.table, data, false);
      if (['leads', 'contacts', 'companies', 'deals', 'tasks'].includes(def.table)) data.updated_at = now();
      q.update(def.table, id, data);
      const row = getRow(def, id);
      // The log names only the fields whose value really changed, not every field the form sent.
      audit(user, 'update', name, id, Object.keys(data).filter(k => k !== 'updated_at' && String(old[k] ?? '') !== String(row[k] ?? '')));
      if (def.afterUpdate) def.afterUpdate(row, old, user);
      return row;
    });

    r.delete(`${base}/:id`, ({ user, params }) => {
      auth.requireRole(user, def.deleteRole || 'manager');
      const id = Number(params.id);
      const old = getRow(def, id);
      if (!old || !canSee(def.type, id, user)) throw new HttpError(404, 'Not found');
      if (def.type === 'task' && user.role === 'sales' && old.assigned_to !== user.id && old.created_by !== user.id) throw new HttpError(403, 'You can only delete your own tasks');
      const org = orgId();
      q.run(`DELETE FROM ${def.table} WHERE id=? AND org_id=?`, id, org);
      if (['lead', 'contact', 'deal', 'company'].includes(def.type)) {
        q.run('DELETE FROM activities WHERE org_id=? AND related_type=? AND related_id=?', org, def.type, id);
        q.run('DELETE FROM tasks WHERE org_id=? AND related_type=? AND related_id=?', org, def.type, id);
        q.run('DELETE FROM enrollments WHERE org_id=? AND entity_type=? AND entity_id=?', org, def.type, id);
      }
      audit(user, 'delete', name, id, { label: old.title || old.name || old.email || [old.first_name, old.last_name].join(' ') });
      return { ok: true };
    });

    r.post(`${base}/import`, ({ user, body }) => {
      auth.requireRole(user, 'manager');
      const rows = parseCSV(body.csv || body._raw || '');
      if (!rows.length) throw new HttpError(400, 'The CSV file is empty or has no data rows');
      if (rows.length > 20000) throw new HttpError(400, 'Import up to 20,000 rows at a time');
      const defsList = def.cf ? cf.defs(name) : [];
      const norm = s => cf.slug(s).replace(/_/g, '');
      let created = 0, merged = 0; const errors = [];
      q.tx(() => rows.forEach((raw, i) => {
        try {
          // Custom-field columns are matched by label or key.
          const cfIn = {};
          for (const d of defsList) for (const [k, v] of Object.entries(raw)) if (v !== '' && (norm(k) === norm(d.key) || norm(k) === norm(d.label))) cfIn[d.key] = v;
          if (name === 'leads') {
            const data = normaliseSubmission(raw);
            for (const k of ['source', 'status', 'tags', 'city', 'country', 'title', 'website']) if (raw[k] && !data[k]) data[k] = raw[k];
            if (data.status && !['new', 'contacted', 'qualified', 'nurturing', 'unqualified'].includes(data.status)) delete data.status;
            if (!data.email && !data.phone && !data.first_name) throw new Error('needs a name, email or phone');
            if (Object.keys(cfIn).length) data.cf = cf.buildCf('leads', cfIn, null, false);
            if (data.custom) { try { const c = JSON.parse(data.custom); for (const d of defsList) { for (const k of Object.keys(c)) if (norm(k) === norm(d.key) || norm(k) === norm(d.label)) delete c[k]; } data.custom = Object.keys(c).length ? JSON.stringify(c) : null; } catch {} }
            const res = upsertLead(data, { userId: user.id, source: data.source || 'CSV import', ownerId: user.id });
            res.created ? created++ : merged++;
          } else {
            const data = pick(raw, def.fields);
            if (name === 'contacts' && raw.company_name && !data.company_id) data.company_id = findOrCreateCompany(raw.company_name, null, user.id);
            if (name === 'deals' && raw.stage_name && !data.stage_id) { const st = q.get('SELECT id FROM pipeline_stages WHERE org_id=? AND name=? COLLATE NOCASE', orgId(), raw.stage_name); if (st) data.stage_id = st.id; }
            if (name === 'contacts' && data.email && q.get('SELECT 1 FROM contacts WHERE org_id=? AND email=?', orgId(), data.email)) { merged++; return; }
            for (const k of Object.keys(data)) if (/_id$|^assigned_to$/.test(k) && k !== 'company_id' && k !== 'stage_id') delete data[k];
            if (def.beforeCreate) def.beforeCreate(data, user, { force: true, company_name: raw.company_name });
            if (def.beforeSave) def.beforeSave(data, null, user);
            if (def.cf && Object.keys(cfIn).length) data.cf = cf.buildCf(name, cfIn, null, false);
            assertRefs(data);
            guardRequired(def.table, data, true);
            q.insert(def.table, data); created++;
          }
        } catch (e) { errors.push(`Row ${i + 2}: ${e.message}`); }
      }));
      audit(user, 'import', name, null, { created, merged, errors: errors.length });
      return { created, merged, skipped: errors.length, errors: errors.slice(0, 50) };
    });
  }

  // ---------- Custom fields (admin) ----------
  r.get('/api/custom-fields', () => ({ rows: cf.allDefs(), types: cf.TYPES }));
  const CF_FIELDS = ['entity', 'label', 'type', 'options', 'required', 'show_in_list', 'position'];
  function cleanCf(data, isCreate) {
    if (isCreate && !cf.ENTITIES.includes(data.entity)) throw new HttpError(400, 'Choose leads, contacts, companies or deals');
    if (data.type !== undefined && !cf.TYPES.includes(data.type)) throw new HttpError(400, 'Unknown field type');
    if (isCreate && !data.label) throw new HttpError(400, 'Give the field a label');
    if (data.options !== undefined) {
      const list = (Array.isArray(data.options) ? data.options : String(data.options || '').split('\n')).map(s => String(s).trim()).filter(Boolean).slice(0, 200);
      data.options = JSON.stringify([...new Set(list)]);
    }
    for (const k of ['required', 'show_in_list']) if (data[k] !== undefined) data[k] = data[k] ? 1 : 0;
  }
  r.post('/api/custom-fields', ({ user, body }) => {
    auth.requireRole(user, 'admin');
    const data = pick(body, CF_FIELDS);
    cleanCf(data, true);
    if (['select', 'multiselect'].includes(data.type) && JSON.parse(data.options || '[]').length === 0) throw new HttpError(400, 'Add at least one choice (one per line)');
    let key = cf.slug(body.key || data.label) || 'field';
    const reserved = new Set(Object.values(ENTITIES).flatMap(d => d.fields).concat(['id', 'cf', 'org_id']));
    if (reserved.has(key)) key = 'x_' + key;
    let k2 = key, i = 1; while (q.get('SELECT 1 FROM custom_fields WHERE org_id=? AND entity=? AND key=?', orgId(), data.entity, k2)) k2 = `${key}_${++i}`;
    if (q.get('SELECT COUNT(*) n FROM custom_fields WHERE org_id=? AND entity=?', orgId(), data.entity).n >= 60) throw new HttpError(400, 'Up to 60 custom fields per record type');
    data.key = k2;
    if (data.position === undefined || data.position === null) data.position = q.get('SELECT COALESCE(MAX(position),0)+1 p FROM custom_fields WHERE org_id=? AND entity=?', orgId(), data.entity).p;
    const id = q.insert('custom_fields', data);
    audit(user, 'create', 'custom_fields', id, { entity: data.entity, label: data.label });
    return q.get('SELECT * FROM custom_fields WHERE id=?', id);
  });
  r.put('/api/custom-fields/:id', ({ user, body, params }) => {
    auth.requireRole(user, 'admin');
    const data = pick(body, ['label', 'options', 'required', 'show_in_list', 'position', 'type']);
    cleanCf(data, false);
    guardRequired('custom_fields', data, false);
    if (!q.update('custom_fields', Number(params.id), data)) throw new HttpError(404, 'Not found');
    audit(user, 'update', 'custom_fields', Number(params.id));
    return { ok: true };
  });
  r.delete('/api/custom-fields/:id', ({ user, params }) => {
    auth.requireRole(user, 'admin');
    const d = q.get('SELECT * FROM custom_fields WHERE id=? AND org_id=?', Number(params.id), orgId());
    if (!d) throw new HttpError(404, 'Not found');
    q.run('DELETE FROM custom_fields WHERE id=? AND org_id=?', d.id, orgId());
    // Removing a field also removes its stored values.
    q.run(`UPDATE ${d.entity} SET cf=json_remove(cf, '$.${d.key}') WHERE org_id=? AND cf IS NOT NULL`, orgId());
    audit(user, 'delete', 'custom_fields', d.id, { label: d.label });
    return { ok: true };
  });
};
