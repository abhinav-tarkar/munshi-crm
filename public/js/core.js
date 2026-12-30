'use strict';
/* Core: API client, formatting, DOM helpers, modal/toast, generic form builder. Loaded first. */
const App = { me: null, settings: {}, meta: { stages: [], users: [], templates: [], lead_sources: [], lost_reasons: [], events: [] } };

async function api(method, path, body, opts = {}) {
  const init = { method, headers: { 'X-CRM': '1' }, credentials: 'same-origin' };
  if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await fetch(path, init);
  if (res.status === 401 && !opts.allow401) { App.me = null; showLogin(); throw new Error('Please sign in'); }
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  if (!res.ok) { const e = new Error((data && data.error) || `Request failed (${res.status})`); e.status = res.status; e.data = data; throw e; }
  return data;
}
const GET = p => api('GET', p), POST = (p, b) => api('POST', p, b || {}), PUT = (p, b) => api('PUT', p, b), DEL = p => api('DELETE', p);

// ---------- formatting ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function money(n, cur) {
  const c = cur || App.settings.currency || 'INR';
  try { return new Intl.NumberFormat(c === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency: c, maximumFractionDigits: 0 }).format(n || 0); }
  catch { return `${c} ${Math.round(n || 0).toLocaleString()}`; }
}
function moneyShort(n) {
  const c = App.settings.currency || 'INR', v = Number(n) || 0;
  if (c === 'INR') {
    if (v >= 1e7) return '₹' + (v / 1e7).toFixed(v >= 1e8 ? 0 : 1) + ' Cr';
    if (v >= 1e5) return '₹' + (v / 1e5).toFixed(v >= 1e6 ? 0 : 1) + ' L';
    return money(v);
  }
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: c, notation: 'compact', maximumFractionDigits: 1 }).format(v);
}
// Server timestamps are UTC "YYYY-MM-DD HH:MM:SS"; task due dates are local wall-clock "YYYY-MM-DD HH:MM".
const utc = s => (s ? new Date(String(s).replace(' ', 'T') + (String(s).length <= 10 ? 'T00:00:00' : '') + 'Z') : null);
function ago(s) {
  const d = utc(s); if (!d) return '';
  const sec = (Date.now() - d) / 1000;
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  if (sec < 86400 * 7) return `${Math.floor(sec / 86400)}d ago`;
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
const dateTime = s => { const d = utc(s); return d ? d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };
function dueLabel(due) {
  if (!due) return '<span class="muted">No due date</span>';
  const d = new Date(due.replace(' ', 'T')), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const tmr = new Date(now.getTime() + 864e5).toDateString() === d.toDateString();
  const time = due.length > 10 ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
  const label = sameDay ? `Today ${time}` : tmr ? `Tomorrow ${time}` : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + (time ? ' ' + time : '');
  return `<span class="${d < now ? 'overdue' : ''}">${esc(label.trim())}</span>`;
}
const fullName = r => [r.first_name, r.last_name].filter(Boolean).join(' ') || r.email || r.phone || `#${r.id}`;
const initials = n => String(n || '?').split(/\s+/).filter(w => /^[\p{L}\p{N}]/u.test(w)).map(w => w[0]).slice(0, 2).join('').toUpperCase();
const userName = id => (App.meta.users.find(u => u.id === Number(id)) || {}).name || '';
const isManager = () => App.me && ['manager', 'admin'].includes(App.me.role);
const isAdmin = () => App.me && App.me.role === 'admin';
const cap = s => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1).replace(/_/g, ' ');

function heat(score, rating) {
  const r = rating || (score >= 60 ? 'hot' : score >= 30 ? 'warm' : 'cold');
  return `<span class="heat heat-${r}" title="Lead score ${score} of 100"><span class="heat-bar"><i style="width:${Math.max(4, score)}%"></i></span>${score}</span>`;
}
const STATUS_LABEL = { new: 'New', contacted: 'Contacted', qualified: 'Qualified', nurturing: 'Nurturing', unqualified: 'Unqualified', converted: 'Converted' };
const pill = (v, map) => v ? `<span class="pill pill-${esc(String(v).toLowerCase())}">${esc((map && map[v]) || cap(v))}</span>` : '';

// ---------- DOM ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
function on(root, event, selector, fn) {
  root.addEventListener(event, e => { const t = e.target.closest(selector); if (t && root.contains(t)) fn(e, t); });
}
function debounce(fn, ms = 250) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`; el.textContent = msg; el.setAttribute('role', 'status');
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, kind === 'err' ? 5000 : 2600);
}
const fail = e => toast(e.message || String(e), 'err');

function modal(title, bodyHtml, { wide = false, drawer = false, onOpen } = {}) {
  closeModal();
  const wrap = document.createElement('div');
  wrap.className = drawer ? 'modal-wrap drawer' : 'modal-wrap'; wrap.id = 'modal';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <header><h2 id="modal-title">${esc(title)}</h2><button class="icon-btn" data-close aria-label="Close">✕</button></header>
    <div class="modal-body">${bodyHtml}</div></div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) closeModal(); });
  on(wrap, 'click', '[data-close]', () => closeModal());
  const first = wrap.querySelector('input:not([type=hidden]),select,textarea');
  if (first) setTimeout(() => first.focus(), 30); else $('[data-close]', wrap).focus();
  if (onOpen) onOpen(wrap);
  return wrap;
}
function closeModal() {
  const m = $('#modal'); if (!m) return;
  if (m.classList.contains('drawer') && !matchMedia('(prefers-reduced-motion: reduce)').matches) { m.id = ''; m.classList.add('out'); setTimeout(() => m.remove(), 190); } else m.remove();
  if (m._onClose) m._onClose();
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

function confirmBox(message, okLabel = 'Delete') {
  return new Promise(resolve => {
    const m = modal('Are you sure?', `<p>${esc(message)}</p><div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn danger" id="cf-ok">${esc(okLabel)}</button></div>`);
    $('#cf-ok', m).onclick = () => { resolve(true); closeModal(); };
    m._onClose = () => resolve(false);
  });
}

// ---------- Generic form builder ----------
// field: { k, label, type, options, required, span, help, placeholder }
const lookupCache = {};
async function lookup(kind) {
  if (lookupCache[kind]) return lookupCache[kind];
  const map = { company: ['/api/companies?limit=500&sort=name&dir=asc', r => r.name],
    contact: ['/api/contacts?limit=500&sort=first_name&dir=asc', r => fullName(r) + (r.company_name ? ` (${r.company_name})` : '')],
    deal: ['/api/deals?limit=500&status=open', r => r.title],
    product: ['/api/products?limit=500&active=1&sort=name&dir=asc', r => r.name] };
  const [url, label] = map[kind];
  const { rows } = await GET(url);
  lookupCache[kind] = rows.map(r => ({ value: r.id, label: label(r), row: r }));
  setTimeout(() => { delete lookupCache[kind]; }, 30000);
  return lookupCache[kind];
}
async function fieldOptions(f) {
  if (f.type === 'user') return App.meta.users.filter(u => u.active).map(u => ({ value: u.id, label: u.name }));
  if (f.type === 'stage') return App.meta.stages.map(s => ({ value: s.id, label: s.name }));
  if (f.type === 'template') return App.meta.templates.map(t => ({ value: t.id, label: t.name }));
  if (['company', 'contact', 'deal', 'product'].includes(f.type)) return lookup(f.type);
  return (typeof f.options === 'function' ? f.options() : f.options || []).map(o => (typeof o === 'object' ? o : { value: o, label: cap(o) }));
}
async function formHtml(fields, values = {}) {
  const parts = [];
  for (const f of fields) {
    const v = values[f.k] ?? f.default ?? '';
    const id = 'f_' + f.k, req = f.required ? 'required' : '';
    const label = `<label for="${id}">${esc(f.label)}${f.required ? '' : ''}</label>`;
    let input;
    if (f.type === 'textarea') input = `<textarea id="${id}" name="${f.k}" rows="${f.rows || 4}" ${req} placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
    else if (f.type === 'multiselect') {
      const cur = Array.isArray(v) ? v : String(v || '').split(',').map(x => x.trim()).filter(Boolean);
      input = `<div class="checks" id="${id}">${(f.options || []).map(o => `<label class="check"><input type="checkbox" name="${f.k}" value="${esc(o)}" ${cur.includes(o) ? 'checked' : ''}> ${esc(o)}</label>`).join('')}</div>`;
    }
    else if (f.type === 'checkbox') input = `<label class="check"><input type="checkbox" id="${id}" name="${f.k}" ${Number(v) ? 'checked' : ''}> ${esc(f.checkLabel || 'Yes')}</label>`;
    else if (f.options || ['user', 'stage', 'company', 'contact', 'deal', 'template', 'product'].includes(f.type)) {
      const opts = await fieldOptions(f);
      const datalist = f.type === 'select-or-text';
      input = datalist
        ? `<input id="${id}" name="${f.k}" list="${id}_l" value="${esc(v)}" ${req}><datalist id="${id}_l">${opts.map(o => `<option value="${esc(o.value)}">`).join('')}</datalist>`
        : `<select id="${id}" name="${f.k}" ${req}><option value="">${esc(f.empty || '—')}</option>${opts.map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
    } else {
      const type = { datetime: 'datetime-local', money: 'number' }[f.type] || f.type || 'text';
      const val = f.type === 'datetime' && v ? String(v).replace(' ', 'T').slice(0, 16) : v;
      input = `<input id="${id}" name="${f.k}" type="${type}" value="${esc(val)}" ${req} ${type === 'number' ? 'step="any"' : ''} placeholder="${esc(f.placeholder || '')}" autocomplete="off">`;
    }
    parts.push(`<div class="field ${f.span ? 'span' : ''}">${f.type === 'checkbox' ? '' : label}${input}${f.help ? `<small>${esc(f.help)}</small>` : ''}</div>`);
  }
  return `<div class="grid-form">${parts.join('')}</div>`;
}
function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    const el = form.elements[f.k];
    if (!el) continue;
    if (f.type === 'multiselect') { out[f.k] = $$(`input[name="${f.k}"]:checked`, form).map(i => i.value); continue; }
    if (f.type === 'checkbox') out[f.k] = el.checked ? 1 : 0;
    else if (f.type === 'datetime') out[f.k] = el.value ? el.value.replace('T', ' ') : null;
    else if (['number', 'money'].includes(f.type)) out[f.k] = el.value === '' ? null : Number(el.value);
    else if (['user', 'stage', 'company', 'contact', 'deal', 'template', 'product'].includes(f.type)) out[f.k] = el.value ? Number(el.value) : null;
    else out[f.k] = el.value.trim();
  }
  // Custom fields come back as { cf: { key: value } }
  for (const k of Object.keys(out)) if (k.startsWith('cf.')) { (out.cf = out.cf || {})[k.slice(3)] = out[k]; delete out[k]; }
  return out;
}
// Opens a modal form; resolves with the saved record (onSubmit returns it) or null.
async function formModal(title, fields, values, onSubmit, { submitLabel = 'Save', wide = false, extraHtml = '' } = {}) {
  const html = `<form id="mform" novalidate>${await formHtml(fields, values)}${extraHtml}<p class="form-error" hidden></p>
    <div class="form-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">${esc(submitLabel)}</button></div></form>`;
  return new Promise(resolve => {
    const m = modal(title, html, { wide });
    const form = $('#mform', m);
    m._onClose = () => resolve(null);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (!form.reportValidity()) return;
      const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
      try { const r = await onSubmit(readForm(form, fields), form); resolve(r); closeModal(); }
      catch (err) {
        const p = $('.form-error', form); p.hidden = false; p.textContent = err.message;
        if (err.data && err.data.duplicate_id) p.insertAdjacentHTML('beforeend', ` <a href="#/${title.toLowerCase().includes('contact') ? 'contacts' : 'leads'}/${err.data.duplicate_id}" data-close>Open the existing record</a>`);
      } finally { btn.disabled = false; }
    });
  });
}

// ---------- Custom fields ----------
const CF_INPUT = { text: 'text', textarea: 'textarea', number: 'number', money: 'number', date: 'date', select: 'select', multiselect: 'multiselect', checkbox: 'checkbox', email: 'email', phone: 'tel', url: 'url' };
function cfDefs(entity) { return (App.meta.custom_fields || []).filter(d => d.entity === entity); }
function cfFields(entity) {
  return cfDefs(entity).map(d => ({ k: 'cf.' + d.key, label: d.label, required: !!d.required, span: d.type === 'textarea',
    type: CF_INPUT[d.type] === 'select' ? undefined : CF_INPUT[d.type], options: ['select', 'multiselect'].includes(d.type) ? d.options : undefined,
    checkLabel: d.label, rows: 3 }));
}
const cfOf = rec => { try { return JSON.parse((rec && rec.cf) || '{}') || {}; } catch { return {}; } };
function withCf(rec) { const out = { ...(rec || {}) }; for (const [k, v] of Object.entries(cfOf(rec))) out['cf.' + k] = v; return out; }
function cfDisplay(d, v) {
  if (v === null || v === undefined || v === '') return '';
  if (d.type === 'checkbox') return v ? 'Yes' : 'No';
  if (d.type === 'money') return money(v);
  if (Array.isArray(v)) return v.join(', ');
  if (d.type === 'url') return `<a href="${esc(/^https?:/.test(v) ? v : 'https://' + v)}" target="_blank" rel="noopener">${esc(v)}</a>`;
  if (d.type === 'email') return `<a href="mailto:${esc(v)}">${esc(v)}</a>`;
  return esc(v);
}

// ---------- Branding & theme ----------
function applyBranding() {
  const c = App.settings.brand_color;
  const root = document.documentElement;
  root.classList.toggle('branded', !!(c && /^#[0-9a-f]{6}$/i.test(c)));
  if (c && /^#[0-9a-f]{6}$/i.test(c)) { root.style.setProperty('--primary', c); root.style.setProperty('--primary-2', shade(c, -14)); root.style.setProperty('--tint', mix(c, 0.9)); }
  else ['--primary', '--primary-2', '--tint'].forEach(v => root.style.removeProperty(v));
  applyTheme(App.me && App.me.theme);
}
function applyTheme(t) {
  const root = document.documentElement;
  if (t === 'dark' || t === 'light') root.setAttribute('data-theme', t); else root.removeAttribute('data-theme');
  if (App.settings.brand_color && (t === 'dark' || (!t || t === 'auto') && matchMedia('(prefers-color-scheme: dark)').matches)) root.style.setProperty('--tint', mix(App.settings.brand_color, 0.82, '#261b1c'));
}
function shade(hex, pct) { const n = parseInt(hex.slice(1), 16); const f = x => Math.max(0, Math.min(255, Math.round(x + x * pct / 100))); return '#' + [n >> 16, (n >> 8) & 255, n & 255].map(f).map(x => x.toString(16).padStart(2, '0')).join(''); }
function mix(hex, w, base = '#ffffff') { const a = parseInt(hex.slice(1), 16), b = parseInt(base.slice(1), 16); const m = (x, y) => Math.round(x * (1 - w) + y * w); return '#' + [m(a >> 16, b >> 16), m((a >> 8) & 255, (b >> 8) & 255), m(a & 255, b & 255)].map(x => x.toString(16).padStart(2, '0')).join(''); }
function pickDataUrl(accept, maxBytes) {
  return new Promise((resolve, reject) => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
    i.onchange = () => { const f = i.files[0]; if (!f) return resolve(null); if (f.size > maxBytes) return reject(new Error(`Choose an image under ${Math.round(maxBytes / 1024)} KB`)); const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(f); };
    i.click();
  });
}

function emptyState(title, text, actionHtml = '') {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p>${actionHtml}</div>`;
}
function download(path) { const a = document.createElement('a'); a.href = path; a.download = ''; document.body.appendChild(a); a.click(); a.remove(); }
function pickFile(accept) {
  return new Promise(resolve => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
    i.onchange = () => { const f = i.files[0]; if (!f) return resolve(null); const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(f); };
    i.click();
  });
}
async function copyText(text) { try { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); } catch { toast('Select the text and copy it manually', 'err'); } }

// One delegated handler for buttons inside form dialogs (e.g. "Delete this…"); set App.modalAction before opening.
App.modalAction = null;
document.addEventListener('click', e => { const t = e.target.closest('[data-modal-action]'); if (t && App.modalAction) { e.preventDefault(); App.modalAction(t); } });
// Swap an element for an empty clone so re-rendering never stacks duplicate event listeners.
function fresh(el) { const n = el.cloneNode(false); el.replaceWith(n); return n; }
