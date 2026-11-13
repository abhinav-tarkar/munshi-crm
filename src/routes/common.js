'use strict';
// Helpers shared by all API modules.
const { q, getSetting, getPlatform, MODE } = require('../db');
const { orgId, ctx } = require('../context');
const { HttpError } = require('../http');
const { ENTITIES } = require('../entities');
const { localStamp, localToday } = require('../time');

function audit(user, action, entity, id, details) {
  q.insert('audit_log', { org_id: orgId(), user_id: user ? user.id : null, action, entity, entity_id: id, ip: ctx().ip || null,
    details: details ? JSON.stringify(details).slice(0, 2000) : null });
}
function pick(obj, keys) {
  const out = {};
  for (const k of keys) if (Object.prototype.hasOwnProperty.call(obj, k)) {
    let v = obj[k];
    if (typeof v === 'string') v = v.trim();
    if (v === '') v = null;
    out[k] = v;
  }
  return out;
}

// Optional "sales reps see only their own records".
function scopeFor(def, user) {
  if (!def.ownerField || user.role !== 'sales' || getSetting('visibility', 'all') !== 'own') return null;
  return { sql: `${def.alias}.${def.ownerField}=?`, arg: user.id };
}
function defOf(type) { return Object.values(ENTITIES).find(d => d.type === type); }
function canSee(type, id, user) {
  const def = defOf(type);
  if (!def) return false;
  const scope = scopeFor(def, user);
  return !!q.get(`SELECT 1 FROM ${def.table} ${def.alias} WHERE ${def.alias}.id=? AND ${def.alias}.org_id=?${scope ? ' AND ' + scope.sql : ''}`, id, orgId(), ...(scope ? [scope.arg] : []));
}
function getRow(def, id) { return q.get(`${def.select} WHERE ${def.alias}.id=? AND ${def.alias}.org_id=?`, id, orgId()); }

function listRows(def, user, p, { all = false } = {}) {
  const A = def.alias, where = [`${A}.org_id=?`], args = [orgId()];
  const col = c => (c.includes('.') ? c : `${A}.${c}`);
  if (p.q && def.search.length) {
    where.push('(' + def.search.map(f => `${col(f)} LIKE ?`).join(' OR ') + ')');
    def.search.forEach(() => args.push(`%${p.q}%`));
  }
  for (const f of def.filters) {
    const v = p[f];
    if (v === undefined || v === '') continue;
    if (v === 'null') where.push(`${col(f)} IS NULL`);
    else if (String(v).includes(',')) { const vs = String(v).split(','); where.push(`${col(f)} IN (${vs.map(() => '?').join(',')})`); args.push(...vs); }
    else { where.push(`${col(f)}=?`); args.push(v); }
  }
  // Custom-field filters: ?cf_budget=High
  if (def.cf) for (const [k, v] of Object.entries(p)) {
    if (!k.startsWith('cf_') || v === '' || !/^cf_\w{1,40}$/.test(k)) continue;
    where.push(`(json_extract(${A}.cf, '$.${k.slice(3)}') = ? OR json_extract(${A}.cf, '$.${k.slice(3)}') LIKE ?)`); args.push(v, `%"${v}"%`);
  }
  if (p.exclude_status) { where.push(`${A}.status NOT IN (${p.exclude_status.split(',').map(() => '?').join(',')})`); args.push(...p.exclude_status.split(',')); }
  if (p.created_from) { where.push(`date(${A}.created_at) >= ?`); args.push(p.created_from); }
  if (p.created_to) { where.push(`date(${A}.created_at) <= ?`); args.push(p.created_to); }
  if (p.tag) { where.push(`(',' || REPLACE(${A}.tags,' ','') || ',') LIKE ?`); args.push(`%,${p.tag.replace(/\s/g, '')},%`); }
  if (p.ids) { const ids = String(p.ids).split(',').map(Number).filter(Boolean).slice(0, 1000); if (ids.length) { where.push(`${A}.id IN (${ids.map(() => '?').join(',')})`); args.push(...ids); } }
  if (def.type === 'task') {
    if (p.mine === '1') { where.push('t.assigned_to=?'); args.push(user.id); }
    const nowL = localStamp(), today = localToday();
    if (p.due === 'overdue') { where.push("t.status='open' AND t.due_at IS NOT NULL AND t.due_at < ?"); args.push(nowL); }
    if (p.due === 'today') { where.push("t.status='open' AND substr(t.due_at,1,10)=?"); args.push(today); }
    if (p.due === 'upcoming') { where.push("t.status='open' AND (t.due_at IS NULL OR substr(t.due_at,1,10) > ?)"); args.push(today); }
  }
  const scope = scopeFor(def, user);
  if (scope) { where.push(scope.sql); args.push(scope.arg); }
  const W = ' WHERE ' + where.join(' AND ');
  const sortKey = def.sortable.includes(p.sort) ? p.sort : def.sortable[0];
  const dir = p.dir === 'asc' ? 'ASC' : 'DESC';
  const nulls = sortKey === 'due_at' ? `${A}.due_at IS NULL, ` : '';
  const limit = all ? 100000 : Math.min(Math.max(Number(p.limit) || 50, 1), 500);
  const offset = all ? 0 : Math.max(Number(p.page || 1) - 1, 0) * limit;
  const total = q.get(`SELECT COUNT(*) AS n FROM (${def.select}${W})`, ...args).n;
  const rows = q.all(`${def.select}${W} ORDER BY ${nulls}${A}.${sortKey} ${dir}, ${A}.id DESC LIMIT ${limit} OFFSET ${offset}`, ...args);
  return { rows, total, page: Number(p.page) || 1, limit };
}

// Required columns: blank keeps the default (create) or current value (update); required-without-default → 400.
const colInfo = {};
const capWord = s => (s.charAt(0).toUpperCase() + s.slice(1)).replace(/_/g, ' ');
function requiredCols(table) {
  if (!colInfo[table]) colInfo[table] = q.all(`PRAGMA table_info(${table})`).filter(c => c.notnull && !c.pk && c.name !== 'org_id');
  return colInfo[table];
}
function guardRequired(table, data, isCreate) {
  for (const c of requiredCols(table)) {
    if (!(c.name in data) || (data[c.name] !== null && data[c.name] !== '')) continue;
    if (c.dflt_value !== null || !isCreate) delete data[c.name];
    else throw new HttpError(400, `${capWord(c.name)} is required`);
  }
  if (isCreate) for (const c of requiredCols(table)) if (c.dflt_value === null && !(c.name in data)) throw new HttpError(400, `${capWord(c.name)} is required`);
}

// ---------- Usage (shown to admins; Munshi CRM has no user or record limits) ----------
function orgRow() { return q.get('SELECT * FROM orgs WHERE id=?', orgId()); }
function usage() {
  const o = orgId();
  return {
    users: q.get("SELECT COUNT(*) n FROM users WHERE org_id=? AND active=1", o).n,
    records: q.get(`SELECT (SELECT COUNT(*) FROM leads WHERE org_id=?)+(SELECT COUNT(*) FROM contacts WHERE org_id=?)+(SELECT COUNT(*) FROM companies WHERE org_id=?)+(SELECT COUNT(*) FROM deals WHERE org_id=?) n`, o, o, o, o).n,
  };
}

module.exports = { audit, pick, scopeFor, canSee, getRow, listRows, guardRequired, usage, orgRow, defOf };
