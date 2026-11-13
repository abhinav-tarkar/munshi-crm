'use strict';
// Admin-defined custom fields for leads, contacts, companies and deals. Values live in each record's "cf" JSON column.
const { q } = require('../db');
const { orgId } = require('../context');
const { HttpError } = require('../http');

const ENTITIES = ['leads', 'contacts', 'companies', 'deals'];
const TYPES = ['text', 'textarea', 'number', 'money', 'date', 'select', 'multiselect', 'checkbox', 'email', 'phone', 'url'];

function defs(entity) {
  return q.all('SELECT * FROM custom_fields WHERE org_id=? AND entity=? ORDER BY position, id', orgId(), entity)
    .map(d => ({ ...d, options: d.options ? JSON.parse(d.options) : [] }));
}
function allDefs() {
  return q.all('SELECT * FROM custom_fields WHERE org_id=? ORDER BY entity, position, id', orgId())
    .map(d => ({ ...d, options: d.options ? JSON.parse(d.options) : [] }));
}
const slug = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s-]+/g, '_').slice(0, 40);

function coerce(d, v) {
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return null;
  switch (d.type) {
    case 'number': case 'money': { const n = Number(String(v).replace(/[,\s₹$]/g, '')); if (Number.isNaN(n)) throw new HttpError(400, `${d.label} must be a number`); return n; }
    case 'checkbox': return ['1', 'true', 'yes', 'on', 'y'].includes(String(v).toLowerCase()) || v === true || v === 1 ? 1 : 0;
    case 'date': { const s = String(v).slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, `${d.label} must be a date (YYYY-MM-DD)`); return s; }
    case 'select': { const s = String(v).trim(); if (d.options.length && !d.options.includes(s)) { const m = d.options.find(o => o.toLowerCase() === s.toLowerCase()); if (!m) throw new HttpError(400, `${d.label}: “${s}” is not one of the choices`); return m; } return s; }
    case 'multiselect': {
      const arr = (Array.isArray(v) ? v : String(v).split(/[,;|]/)).map(x => String(x).trim()).filter(Boolean);
      return d.options.length ? arr.map(x => d.options.find(o => o.toLowerCase() === x.toLowerCase()) || x).filter(x => d.options.includes(x)) : arr;
    }
    case 'email': { const s = String(v).trim(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new HttpError(400, `${d.label} must be an email address`); return s.toLowerCase(); }
    default: return String(v).trim().slice(0, d.type === 'textarea' ? 5000 : 1000);
  }
}

// Validate an incoming cf object against definitions; merges with the record's existing values.
function buildCf(entity, input, existingJson, isCreate) {
  const list = defs(entity);
  if (!list.length) return undefined;
  let cur = {}; try { cur = JSON.parse(existingJson || '{}') || {}; } catch {}
  const src = input && typeof input === 'object' ? input : {};
  for (const d of list) {
    if (Object.prototype.hasOwnProperty.call(src, d.key)) cur[d.key] = coerce(d, src[d.key]);
    const val = cur[d.key];
    if (d.required && (isCreate || Object.prototype.hasOwnProperty.call(src, d.key)) && (val === null || val === undefined || val === '' || (Array.isArray(val) && !val.length)))
      throw new HttpError(400, `${d.label} is required`);
  }
  for (const k of Object.keys(cur)) if (cur[k] === null) delete cur[k];
  return JSON.stringify(cur);
}

// Website/API submissions: move extra fields whose name or label matches a custom field into "cf".
function absorbExtras(entity, lead) {
  const list = defs(entity);
  if (!list.length || !lead.custom) return lead;
  let extras = {}; try { extras = JSON.parse(lead.custom); } catch { return lead; }
  const cf = {};
  const norm = s => slug(s).replace(/_/g, '');
  for (const [k, v] of Object.entries(extras)) {
    const d = list.find(x => norm(x.key) === norm(k) || norm(x.label) === norm(k));
    if (!d) continue;
    try { const c = coerce(d, v); if (c !== null) { cf[d.key] = c; delete extras[k]; } } catch { /* keep raw value under "other fields" */ }
  }
  if (Object.keys(cf).length) lead.cf = JSON.stringify(cf);
  lead.custom = Object.keys(extras).length ? JSON.stringify(extras) : null;
  return lead;
}

// Copy values between entities where the same key exists (lead → contact / deal on conversion).
function carry(fromJson, toEntity) {
  let src = {}; try { src = JSON.parse(fromJson || '{}') || {}; } catch {}
  const keys = new Set(defs(toEntity).map(d => d.key));
  const out = {}; for (const [k, v] of Object.entries(src)) if (keys.has(k)) out[k] = v;
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

module.exports = { ENTITIES, TYPES, defs, allDefs, buildCf, absorbExtras, carry, coerce, slug };
