'use strict';
/* Records: field definitions, list pages, detail pages, timeline, email & task composers. */

const LIFECYCLE = ['prospect', 'opportunity', 'customer', 'partner', 'churned'];
const FIELDS = {
  leads: [
    { k: 'first_name', label: 'First name' }, { k: 'last_name', label: 'Last name' },
    { k: 'email', label: 'Email', type: 'email' }, { k: 'phone', label: 'Phone', type: 'tel' },
    { k: 'company_name', label: 'Company' }, { k: 'title', label: 'Job title' },
    { k: 'website', label: 'Website' }, { k: 'city', label: 'City' }, { k: 'country', label: 'Country' },
    { k: 'source', label: 'Source', type: 'select-or-text', options: () => App.meta.lead_sources },
    { k: 'status', label: 'Status', options: () => Object.keys(STATUS_LABEL).filter(s => s !== 'converted').map(s => ({ value: s, label: STATUS_LABEL[s] })), default: 'new' },
    { k: 'rating', label: 'Rating', options: ['hot', 'warm', 'cold'], empty: 'Automatic from score' },
    { k: 'owner_id', label: 'Owner', type: 'user' }, { k: 'tags', label: 'Tags', placeholder: 'comma, separated' },
    { k: 'consent_marketing', label: 'Consent', type: 'checkbox', checkLabel: 'Agreed to receive marketing emails' },
    { k: 'message', label: 'Message / requirements', type: 'textarea', span: true },
  ],
  contacts: [
    { k: 'first_name', label: 'First name' }, { k: 'last_name', label: 'Last name' },
    { k: 'email', label: 'Email', type: 'email' }, { k: 'phone', label: 'Phone', type: 'tel' },
    { k: 'title', label: 'Job title' }, { k: 'company_id', label: 'Company', type: 'company' },
    { k: 'lifecycle', label: 'Lifecycle stage', options: LIFECYCLE, default: 'prospect' }, { k: 'owner_id', label: 'Owner', type: 'user' },
    { k: 'source', label: 'Source', type: 'select-or-text', options: () => App.meta.lead_sources },
    { k: 'linkedin', label: 'LinkedIn URL' }, { k: 'city', label: 'City' }, { k: 'country', label: 'Country' },
    { k: 'tags', label: 'Tags' }, { k: 'do_not_email', label: 'Email', type: 'checkbox', checkLabel: 'Do not email this contact' },
    { k: 'consent_marketing', label: 'Consent', type: 'checkbox', checkLabel: 'Agreed to receive marketing emails' },
    { k: 'notes', label: 'Notes', type: 'textarea', span: true },
  ],
  companies: [
    { k: 'name', label: 'Company name', required: true }, { k: 'website', label: 'Website' },
    { k: 'industry', label: 'Industry' }, { k: 'size', label: 'Employees', options: ['1-10', '11-50', '51-200', '201-1000', '1000+'] },
    { k: 'phone', label: 'Phone' }, { k: 'annual_revenue', label: 'Annual revenue', type: 'number' },
    { k: 'city', label: 'City' }, { k: 'country', label: 'Country' }, { k: 'owner_id', label: 'Owner', type: 'user' },
    { k: 'tags', label: 'Tags' }, { k: 'address', label: 'Address', type: 'textarea', rows: 2, span: true },
    { k: 'notes', label: 'Notes', type: 'textarea', span: true },
  ],
  deals: [
    { k: 'title', label: 'Deal name', required: true, span: true }, { k: 'value', label: 'Value', type: 'number' },
    { k: 'stage_id', label: 'Stage', type: 'stage' }, { k: 'expected_close', label: 'Expected close', type: 'date' },
    { k: 'owner_id', label: 'Owner', type: 'user' }, { k: 'contact_id', label: 'Contact', type: 'contact' },
    { k: 'company_id', label: 'Company', type: 'company' },
    { k: 'source', label: 'Source', type: 'select-or-text', options: () => App.meta.lead_sources }, { k: 'tags', label: 'Tags' },
    { k: 'notes', label: 'Notes', type: 'textarea', span: true },
  ],
  tasks: [
    { k: 'title', label: 'Task', required: true, span: true },
    { k: 'type', label: 'Type', options: ['call', 'email', 'meeting', 'follow_up', 'todo'], default: 'call' },
    { k: 'priority', label: 'Priority', options: ['low', 'normal', 'high'], default: 'normal' },
    { k: 'due_at', label: 'Due', type: 'datetime' }, { k: 'assigned_to', label: 'Assigned to', type: 'user' },
    { k: 'description', label: 'Details', type: 'textarea', rows: 3, span: true },
  ],
  products: [
    { k: 'name', label: 'Product or service', required: true }, { k: 'sku', label: 'SKU / code' },
    { k: 'price', label: 'Unit price', type: 'number' }, { k: 'tax_rate', label: 'Tax %', type: 'number', default: 18 },
    { k: 'unit', label: 'Unit', placeholder: 'seat, month, hour…' }, { k: 'active', label: 'Status', type: 'checkbox', checkLabel: 'Available for quotes', default: 1 },
    { k: 'description', label: 'Description', type: 'textarea', rows: 2, span: true },
  ],
};

const CF_ENTITIES = { leads: 1, contacts: 1, companies: 1, deals: 1 };
const fieldsFor = entity => CF_ENTITIES[entity] ? [...FIELDS[entity], ...cfFields(entity)] : FIELDS[entity];

// ---------------- List pages ----------------
App.listState = {};
const LISTS = {
  leads: {
    title: 'Leads', singular: 'lead', bulk: true, link: r => `#/leads/${r.id}`,
    defaults: { exclude_status: 'converted', sort: 'created_at' },
    filters: [
      { k: 'status', label: 'Status', options: () => [{ value: '', label: 'Open leads' }, ...Object.entries(STATUS_LABEL).map(([value, label]) => ({ value, label }))] },
      { k: 'rating', label: 'Rating', options: () => [{ value: '', label: 'Any rating' }, ...['hot', 'warm', 'cold'].map(v => ({ value: v, label: cap(v) }))] },
      { k: 'source', label: 'Source', options: () => [{ value: '', label: 'Any source' }, ...App.meta.lead_sources.map(v => ({ value: v, label: v }))] },
      { k: 'owner_id', label: 'Owner', options: () => [{ value: '', label: 'Anyone' }, { value: App.me.id, label: 'Mine' }, { value: 'null', label: 'Unassigned' }, ...App.meta.users.map(u => ({ value: u.id, label: u.name }))] },
    ],
    columns: [
      { label: 'Name', sort: 'first_name', html: r => `<a class="strong" href="#/leads/${r.id}">${esc(fullName(r))}</a><div class="sub">${esc(r.email || r.phone || '')}</div>` },
      { label: 'Company', sort: 'company_name', html: r => `${esc(r.company_name || '')}<div class="sub">${esc(r.title || '')}</div>` },
      { label: 'Score', sort: 'score', html: r => heat(r.score, r.rating) },
      { label: 'Status', sort: 'status', html: r => pill(r.status, STATUS_LABEL) },
      { label: 'Source', html: r => `${esc(r.source || '')}${r.utm_campaign ? `<div class="sub">${esc(r.utm_campaign)}</div>` : ''}` },
      { label: 'Owner', html: r => esc(r.owner_name || '—') },
      { label: 'Created', sort: 'created_at', html: r => `<span title="${esc(dateTime(r.created_at))}">${ago(r.created_at)}</span>${r.submissions > 1 ? `<div class="sub">${r.submissions} submissions</div>` : ''}` },
    ],
  },
  contacts: {
    title: 'Contacts', singular: 'contact', link: r => `#/contacts/${r.id}`, defaults: { sort: 'created_at' },
    filters: [
      { k: 'lifecycle', label: 'Lifecycle', options: () => [{ value: '', label: 'Any stage' }, ...LIFECYCLE.map(v => ({ value: v, label: cap(v) }))] },
      { k: 'owner_id', label: 'Owner', options: () => [{ value: '', label: 'Anyone' }, { value: App.me.id, label: 'Mine' }, ...App.meta.users.map(u => ({ value: u.id, label: u.name }))] },
    ],
    columns: [
      { label: 'Name', sort: 'first_name', html: r => `<a class="strong" href="#/contacts/${r.id}">${esc(fullName(r))}</a><div class="sub">${esc(r.title || '')}</div>` },
      { label: 'Company', html: r => r.company_id ? `<a href="#/companies/${r.company_id}">${esc(r.company_name)}</a>` : '' },
      { label: 'Email', html: r => esc(r.email || '') }, { label: 'Phone', html: r => esc(r.phone || '') },
      { label: 'Stage', html: r => pill(r.lifecycle) }, { label: 'Owner', html: r => esc(r.owner_name || '—') },
      { label: 'Last activity', sort: 'last_activity_at', html: r => ago(r.last_activity_at || r.created_at) },
    ],
  },
  companies: {
    title: 'Companies', singular: 'company', link: r => `#/companies/${r.id}`, defaults: { sort: 'name', dir: 'asc' },
    filters: [{ k: 'owner_id', label: 'Owner', options: () => [{ value: '', label: 'Anyone' }, { value: App.me.id, label: 'Mine' }, ...App.meta.users.map(u => ({ value: u.id, label: u.name }))] }],
    columns: [
      { label: 'Company', sort: 'name', html: r => `<a class="strong" href="#/companies/${r.id}">${esc(r.name)}</a><div class="sub">${esc(r.domain || '')}</div>` },
      { label: 'Industry', html: r => esc(r.industry || '') }, { label: 'City', html: r => esc([r.city, r.country].filter(Boolean).join(', ')) },
      { label: 'Contacts', html: r => r.contact_count }, { label: 'Open pipeline', html: r => `<span class="num">${r.open_pipeline ? money(r.open_pipeline) : '—'}</span>` },
      { label: 'Owner', html: r => esc(r.owner_name || '—') },
    ],
  },
  tasks: {
    title: 'Tasks', singular: 'task', defaults: { status: 'open', mine: '1', sort: 'due_at', dir: 'asc' },
    filters: [
      { k: 'due', label: 'When', options: () => [{ value: '', label: 'Any time' }, { value: 'overdue', label: 'Overdue' }, { value: 'today', label: 'Due today' }, { value: 'upcoming', label: 'Upcoming' }] },
      { k: 'status', label: 'Status', options: () => [{ value: 'open', label: 'Open' }, { value: 'done', label: 'Done' }, { value: '', label: 'All' }] },
      { k: 'mine', label: 'Whose', options: () => [{ value: '1', label: 'My tasks' }, { value: '', label: 'Everyone' }] },
    ],
    columns: [
      { label: '', html: r => `<input type="checkbox" class="task-done" data-id="${r.id}" ${r.status === 'done' ? 'checked' : ''} aria-label="Mark done">` },
      { label: 'Task', sort: 'title', html: r => `<span class="${r.status === 'done' ? 'done-text' : 'strong'}">${esc(r.title)}</span><div class="sub">${esc(cap(r.type))}${r.priority === 'high' ? ' · <b class="hi">High priority</b>' : ''}</div>` },
      { label: 'Related to', html: r => r.related_type ? `<a href="#/${r.related_type === 'company' ? 'companies' : r.related_type + 's'}/${r.related_id}">${esc(r.related_name || cap(r.related_type))}</a>` : '' },
      { label: 'Due', sort: 'due_at', html: r => r.status === 'done' ? `<span class="muted">Done ${ago(r.completed_at)}</span>` : dueLabel(r.due_at) },
      { label: 'Assigned', html: r => esc(r.assignee_name || '') },
      { label: '', html: r => `<button class="link-btn task-edit" data-id="${r.id}">Edit</button>` },
    ],
  },
  products: {
    title: 'Products', singular: 'product', defaults: { sort: 'name', dir: 'asc' }, editInline: true,
    filters: [{ k: 'active', label: 'Status', options: () => [{ value: '', label: 'All' }, { value: '1', label: 'Active' }, { value: '0', label: 'Archived' }] }],
    columns: [
      { label: 'Product', sort: 'name', html: r => `<span class="strong">${esc(r.name)}</span><div class="sub">${esc(r.description || '')}</div>` },
      { label: 'SKU', html: r => esc(r.sku || '') }, { label: 'Price', sort: 'price', html: r => `<span class="num">${money(r.price)}</span>${r.unit ? ` <span class="muted">/ ${esc(r.unit)}</span>` : ''}` },
      { label: 'Tax', html: r => `${r.tax_rate}%` }, { label: 'Status', html: r => r.active ? 'Active' : '<span class="muted">Archived</span>' },
      { label: '', html: r => `<button class="link-btn row-edit" data-id="${r.id}">Edit</button>` },
    ],
  },
};

async function renderList(entity, el) {
  const cfg = LISTS[entity];
  const st = App.listState[entity] = App.listState[entity] || { ...cfg.defaults, page: 1, q: '' };
  const selected = new Set();
  el.innerHTML = `
    <div class="page-head"><h1>${cfg.title}</h1><div class="actions">
      ${isManager() && entity !== 'tasks' ? `<button class="btn" id="imp">Import CSV</button><button class="btn" id="exp">Export</button>` : ''}
      <button class="btn primary" id="new">New ${cfg.singular}</button></div></div>
    <div class="toolbar"><input type="search" id="q" placeholder="Search ${cfg.title.toLowerCase()}…" value="${esc(st.q || '')}">
      ${cfg.filters.map(f => `<select data-filter="${f.k}" aria-label="${esc(f.label)}">${f.options().map(o => `<option value="${esc(o.value)}" ${String(st[f.k] ?? '') === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`).join('')}
      <span class="spacer"></span><span id="count" class="muted"></span></div>
    ${cfg.bulk ? `<div class="bulkbar" id="bulk" hidden><span id="bulkn"></span>
      <select id="bulk-assign"><option value="">Assign to…</option>${App.meta.users.filter(u => u.active).map(u => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select>
      <select id="bulk-status"><option value="">Set status…</option>${['new', 'contacted', 'qualified', 'nurturing', 'unqualified'].map(s => `<option value="${s}">${STATUS_LABEL[s]}</option>`).join('')}</select>
      <button class="btn small" id="bulk-tag">Add tag</button>${(App.meta.sequences || []).length ? '<button class="btn small" id="bulk-seq">Add to sequence</button>' : ''}${isManager() ? '<button class="btn small danger" id="bulk-del">Delete</button>' : ''}</div>` : ''}
    <div class="table-wrap" id="tw"></div><div class="pager" id="pager"></div>`;

  async function load() {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(st)) if (v !== '' && v !== undefined && v !== null) params.set(k, v);
    if (entity === 'leads' && st.status) params.delete('exclude_status');
    const data = await GET(`/api/${entity}?${params}`);
    $('#count', el).textContent = `${data.total} ${data.total === 1 ? cfg.singular : cfg.title.toLowerCase()}`;
    if (!data.rows.length) {
      $('#tw', el).innerHTML = emptyState(st.q || Object.keys(st).some(k => cfg.filters.some(f => f.k === k) && st[k] && st[k] !== cfg.defaults[k]) ? 'Nothing matches these filters' : `No ${cfg.title.toLowerCase()} yet`,
        entity === 'leads' ? 'Leads arrive here automatically when people sign up on your website. Connect a form under Settings → Website forms, or add one by hand.' : `Create your first ${cfg.singular} to get started.`);
      $('#pager', el).innerHTML = ''; return;
    }
    const sortTh = c => c.sort ? `<th><button class="th-sort ${st.sort === c.sort ? 'on' : ''}" data-sort="${c.sort}">${esc(c.label)}${st.sort === c.sort ? (st.dir === 'asc' ? ' ↑' : ' ↓') : ''}</button></th>` : `<th>${esc(c.label)}</th>`;
    const extra = CF_ENTITIES[entity] ? cfDefs(entity).filter(d => d.show_in_list).map(d => ({ label: d.label, html: r => cfDisplay(d, cfOf(r)[d.key]) })) : [];
    const cols = [...cfg.columns.slice(0, -1), ...extra, cfg.columns[cfg.columns.length - 1]];
    $('#tw', el).innerHTML = `<table class="table"><thead><tr>${cfg.bulk ? '<th class="cb"><input type="checkbox" id="all" aria-label="Select all"></th>' : ''}${cols.map(sortTh).join('')}</tr></thead>
      <tbody>${data.rows.map(r => `<tr ${cfg.link ? `data-href="${cfg.link(r)}"` : ''}>${cfg.bulk ? `<td class="cb"><input type="checkbox" class="sel" value="${r.id}" aria-label="Select"></td>` : ''}${cols.map(c => `<td>${c.html(r)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    const pages = Math.ceil(data.total / data.limit);
    $('#pager', el).innerHTML = pages > 1 ? `<button class="btn small" data-page="${st.page - 1}" ${st.page <= 1 ? 'disabled' : ''}>Previous</button><span>Page ${st.page} of ${pages}</span><button class="btn small" data-page="${st.page + 1}" ${st.page >= pages ? 'disabled' : ''}>Next</button>` : '';
    el._rows = data.rows;
    selected.clear(); updateBulk();
  }
  function updateBulk() {
    const b = $('#bulk', el); if (!b) return;
    b.hidden = !selected.size; $('#bulkn', el).textContent = `${selected.size} selected`;
  }
  async function bulk(action, value) {
    try { const r = await POST('/api/leads/bulk', { ids: [...selected], action, value }); toast(`Updated ${r.count} leads`); load(); } catch (e) { fail(e); }
  }

  $('#q', el).addEventListener('input', debounce(e => { st.q = e.target.value; st.page = 1; load().catch(fail); }));
  on(el, 'change', '[data-filter]', (e, t) => { st[t.dataset.filter] = t.value; st.page = 1; load().catch(fail); });
  on(el, 'click', '[data-sort]', (e, t) => { const k = t.dataset.sort; st.dir = st.sort === k && st.dir !== 'asc' ? 'asc' : 'desc'; st.sort = k; load().catch(fail); });
  on(el, 'click', '[data-page]', (e, t) => { st.page = Number(t.dataset.page); load().catch(fail); window.scrollTo(0, 0); });
  on(el, 'click', 'tr[data-href] td', (e, td) => { if (e.target.closest('a,button,input,select')) return; location.hash = td.parentElement.dataset.href; });
  on(el, 'change', '.sel', (e, t) => { t.checked ? selected.add(Number(t.value)) : selected.delete(Number(t.value)); updateBulk(); });
  on(el, 'change', '#all', (e, t) => { $$('.sel', el).forEach(c => { c.checked = t.checked; t.checked ? selected.add(Number(c.value)) : selected.delete(Number(c.value)); }); updateBulk(); });
  on(el, 'change', '#bulk-assign', (e, t) => { if (t.value) bulk('assign', t.value); });
  on(el, 'change', '#bulk-status', (e, t) => { if (t.value) bulk('status', t.value); });
  on(el, 'click', '#bulk-tag', async () => { const r = await formModal('Add tag to selected leads', [{ k: 'tag', label: 'Tag', required: true }], {}, async v => v); if (r) bulk('tag', r.tag); });
  on(el, 'click', '#bulk-seq', async () => {
    const r = await formModal('Add selected leads to a sequence', [{ k: 'seq', label: 'Sequence', required: true, options: () => App.meta.sequences.filter(x => x.active).map(x => ({ value: x.id, label: x.name })) }], {}, async v => v,
      { extraHtml: '<p class="muted small">Leads without an email address, or already in this sequence, are skipped.</p>', submitLabel: 'Add to sequence' });
    if (r) { try { const res = await POST('/api/leads/bulk', { ids: [...selected], action: 'sequence', value: r.seq }); toast(`${res.count} added to the sequence${res.skipped ? `, ${res.skipped} skipped` : ''}`); load(); } catch (e) { fail(e); } }
  });
  on(el, 'click', '#bulk-del', async () => { if (await confirmBox(`Delete ${selected.size} leads? This cannot be undone.`)) bulk('delete'); });
  on(el, 'change', '.task-done', async (e, t) => { try { await PUT(`/api/tasks/${t.dataset.id}`, { status: t.checked ? 'done' : 'open' }); toast(t.checked ? 'Task completed' : 'Task reopened'); load(); } catch (err) { fail(err); } });
  on(el, 'click', '.task-edit', (e, t) => editTask((el._rows || []).find(r => r.id === Number(t.dataset.id)), load));
  on(el, 'click', '.row-edit', async (e, t) => {
    const row = (el._rows || []).find(r => r.id === Number(t.dataset.id));
    const saved = await formModal(`Edit ${cfg.singular}`, fieldsFor(entity), withCf(row), v => PUT(`/api/${entity}/${row.id}`, v));
    if (saved) { toast('Saved'); load(); }
  });
  $('#new', el).onclick = async () => {
    if (entity === 'tasks') return editTask(null, load);
    const saved = await formModal(`New ${cfg.singular}`, fieldsFor(entity), { owner_id: App.me.id }, v => POST(`/api/${entity}`, v), { wide: true });
    if (saved) { toast(`${cap(cfg.singular)} created`); cfg.link ? (location.hash = cfg.link(saved)) : load(); }
  };
  const exp = $('#exp', el); if (exp) exp.onclick = () => { const p = new URLSearchParams(st); p.delete('page'); download(`/api/${entity}/export.csv?${p}`); };
  const imp = $('#imp', el); if (imp) imp.onclick = () => importCsv(entity, load);
  await load();
}

async function importCsv(entity, done) {
  const hint = {
    leads: 'Columns are matched by name: name or first_name/last_name, email, phone, company, title, source, status, city, country, message, tags. Duplicate emails are merged into the existing lead.',
    contacts: 'Columns: first_name, last_name, email, phone, title, company_name, lifecycle, source, city, country, tags. Existing emails are skipped.',
    companies: 'Columns: name, website, industry, size, phone, city, country, annual_revenue, tags.',
    deals: 'Columns: title, value, stage_name, expected_close (YYYY-MM-DD), source.',
    products: 'Columns: name, sku, price, tax_rate, unit, description.',
  }[entity];
  modal(`Import ${entity} from CSV`, `<p>${esc(hint)}</p><p class="muted">The first row must be the column headers. Export from Excel or Google Sheets as CSV.</p>
    <div class="form-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="choose">Choose CSV file</button></div><div id="impres"></div>`);
  $('#choose').onclick = async () => {
    const text = await pickFile('.csv,text/csv'); if (!text) return;
    try {
      const r = await POST(`/api/${entity}/import`, { csv: text });
      $('#impres').innerHTML = `<div class="notice"><b>${r.created} created</b>, ${r.merged} merged or skipped as duplicates, ${r.skipped} with errors.${r.errors.length ? `<ul>${r.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}</div>`;
      done();
    } catch (e) { fail(e); }
  };
}

async function editTask(task, done, preset = {}) {
  const values = task || { assigned_to: App.me.id, ...preset };
  if (task) App.modalAction = async () => { try { await DEL(`/api/tasks/${task.id}`); closeModal(); toast('Task deleted'); done && done(); } catch (err) { fail(err); } };
  const saved = await formModal(task ? 'Edit task' : 'New task', FIELDS.tasks, values, v => {
    if (!task && preset.related_type) Object.assign(v, { related_type: preset.related_type, related_id: preset.related_id });
    return task ? PUT(`/api/tasks/${task.id}`, v) : POST('/api/tasks', v);
  }, { extraHtml: task ? '<p><button type="button" class="link-btn danger" data-modal-action>Delete this task</button></p>' : '' });
  if (saved) { toast(task ? 'Task saved' : 'Task added'); done && done(); }
}

// ---------------- Detail pages ----------------
const TYPE_PATH = { lead: 'leads', contact: 'contacts', company: 'companies', deal: 'deals' };

function infoRows(rows) {
  return `<dl class="info">${rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v, raw]) => `<dt>${esc(k)}</dt><dd>${raw ? v : esc(v)}</dd>`).join('')}</dl>`;
}
const mailto = e => e ? `<a href="mailto:${esc(e)}">${esc(e)}</a>` : '';
const tel = p => p ? `<a href="tel:${esc(p.replace(/[^\d+]/g, ''))}">${esc(p)}</a> <a class="sub-link" href="https://wa.me/${esc(p.replace(/\D/g, ''))}" target="_blank" rel="noopener">WhatsApp</a>` : '';
const extLink = u => u ? `<a href="${esc(/^https?:/.test(u) ? u : 'https://' + u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\//, ''))}</a>` : '';

async function renderDetail(type, id, el) {
  el = fresh(el);
  const path = TYPE_PATH[type];
  const rec = await GET(`/api/${path}/${id}`);
  const reload = () => renderDetail(type, id, el).catch(fail);
  let title, subtitle = '', headExtra = '', actions = '', left = '', after = '';

  if (type === 'lead') {
    title = fullName(rec);
    subtitle = [rec.title, rec.company_name].filter(Boolean).join(' at ');
    headExtra = `${heat(rec.score, rec.rating)} ${pill(rec.status, STATUS_LABEL)}`;
    const converted = rec.status === 'converted';
    actions = converted
      ? `<a class="btn" href="#/contacts/${rec.converted_contact_id}">Open contact</a>${rec.converted_deal_id ? `<a class="btn primary" href="#/deals/${rec.converted_deal_id}">Open deal</a>` : ''}`
      : `<button class="btn" data-act="email">Send email</button><button class="btn" data-act="edit">Edit</button><button class="btn primary" data-act="convert">Convert to deal</button>`;
    let custom = {}; try { custom = JSON.parse(rec.custom || '{}'); } catch {}
    left = `<section class="panel"><h3>Details</h3>${infoRows([['Email', mailto(rec.email), 1], ['Phone', tel(rec.phone), 1], ['Company', rec.company_name], ['Job title', rec.title],
      ['Website', extLink(rec.website), 1], ['Location', [rec.city, rec.country].filter(Boolean).join(', ')], ['Owner', rec.owner_name || 'Unassigned'], ['Tags', rec.tags]])}</section>
      ${!converted ? `<section class="panel"><h3>Status</h3><div class="chips">${['new', 'contacted', 'qualified', 'nurturing', 'unqualified'].map(s => `<button class="chip ${rec.status === s ? 'on' : ''}" data-status="${s}">${STATUS_LABEL[s]}</button>`).join('')}</div></section>` : ''}
      ${rec.message ? `<section class="panel"><h3>Their message</h3><p class="prewrap">${esc(rec.message)}</p></section>` : ''}
      <section class="panel"><h3>Where they came from</h3>${infoRows([['Source', rec.source], ['Form', rec.form_name], ['Campaign', rec.utm_campaign], ['UTM source / medium', [rec.utm_source, rec.utm_medium].filter(Boolean).join(' / ')],
        ['Landing page', rec.landing_page], ['Referrer', rec.referrer], ['Submissions', rec.submissions > 1 ? rec.submissions : null], ['Captured', dateTime(rec.created_at)], ['IP address', rec.ip]])}</section>
      ${Object.keys(custom).length ? `<section class="panel"><h3>Other form fields</h3>${infoRows(Object.entries(custom))}</section>` : ''}
      <section class="panel"><h3>Score breakdown</h3><p class="muted small">Score ${rec.score}/100 — business email +20, phone +15, senior job title +15, company +10, detailed message +10, buying words (price, demo, quote…) +10, campaign +5, repeat submissions +5 each. Disposable emails −30.</p></section>`;
  }
  if (type === 'contact') {
    title = fullName(rec); subtitle = [rec.title, rec.company_name].filter(Boolean).join(' at '); headExtra = pill(rec.lifecycle);
    actions = `<button class="btn" data-act="email">Send email</button><button class="btn" data-act="edit">Edit</button><button class="btn primary" data-act="newdeal">New deal</button>`;
    const deals = (await GET(`/api/deals?contact_id=${rec.id}&limit=50`)).rows;
    left = `<section class="panel"><h3>Details</h3>${infoRows([['Email', mailto(rec.email) + (rec.do_not_email ? ' <span class="pill pill-lost">Do not email</span>' : ''), 1], ['Phone', tel(rec.phone), 1],
      ['Company', rec.company_id ? `<a href="#/companies/${rec.company_id}">${esc(rec.company_name)}</a>` : '', 1], ['LinkedIn', extLink(rec.linkedin), 1], ['Location', [rec.city, rec.country].filter(Boolean).join(', ')],
      ['Source', rec.source], ['Owner', rec.owner_name], ['Tags', rec.tags], ['Added', dateTime(rec.created_at)]])}</section>
      ${rec.notes ? `<section class="panel"><h3>Notes</h3><p class="prewrap">${esc(rec.notes)}</p></section>` : ''}
      <section class="panel"><h3>Deals</h3>${dealMiniList(deals)}</section>`;
  }
  if (type === 'company') {
    title = rec.name; subtitle = [rec.industry, [rec.city, rec.country].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
    actions = `<button class="btn" data-act="edit">Edit</button><button class="btn" data-act="newcontact">Add contact</button><button class="btn primary" data-act="newdeal">New deal</button>`;
    const [contacts, deals] = await Promise.all([GET(`/api/contacts?company_id=${rec.id}&limit=100`), GET(`/api/deals?company_id=${rec.id}&limit=100`)]);
    left = `<section class="panel"><h3>Details</h3>${infoRows([['Website', extLink(rec.website || rec.domain), 1], ['Phone', tel(rec.phone), 1], ['Employees', rec.size],
      ['Annual revenue', rec.annual_revenue ? money(rec.annual_revenue) : ''], ['Address', rec.address], ['Owner', rec.owner_name], ['Tags', rec.tags]])}</section>
      <section class="panel"><h3>People (${contacts.total})</h3>${contacts.rows.length ? `<ul class="mini">${contacts.rows.map(c => `<li><a href="#/contacts/${c.id}">${esc(fullName(c))}</a><span class="muted">${esc(c.title || c.email || '')}</span></li>`).join('')}</ul>` : '<p class="muted">No contacts yet.</p>'}</section>
      <section class="panel"><h3>Deals</h3>${dealMiniList(deals.rows)}</section>
      ${rec.notes ? `<section class="panel"><h3>Notes</h3><p class="prewrap">${esc(rec.notes)}</p></section>` : ''}`;
  }
  if (type === 'deal') {
    title = rec.title;
    subtitle = [rec.company_name, rec.contact_name].filter(Boolean).join(' · ');
    headExtra = `<span class="deal-value">${money(rec.value, rec.currency)}</span> ${pill(rec.status)}`;
    actions = `<button class="btn" data-act="email">Send email</button><button class="btn" data-act="quote">Create quote</button><button class="btn" data-act="edit">Edit</button>
      ${rec.status === 'open' ? `<button class="btn won" data-act="won">Mark won</button><button class="btn" data-act="lost">Mark lost</button>` : `<button class="btn" data-act="reopen">Reopen</button>`}`;
    const quotes = (await GET(`/api/quotes?deal_id=${rec.id}`)).rows;
    const openStages = App.meta.stages.filter(s => s.kind === 'open');
    const curPos = (App.meta.stages.find(s => s.id === rec.stage_id) || {}).position ?? -1;
    after = `<div class="stagebar" role="list">${openStages.map(s => `<button role="listitem" class="stg ${s.id === rec.stage_id ? 'cur' : s.position < curPos || rec.status === 'won' ? 'past' : ''}" data-stage="${s.id}" ${rec.status !== 'open' ? 'disabled' : ''}>${esc(s.name)}</button>`).join('')}</div>`;
    left = `<section class="panel"><h3>Details</h3>${infoRows([['Stage', rec.stage_name], ['Probability', rec.probability != null ? rec.probability + '%' : ''], ['Expected close', rec.expected_close],
      ['Contact', rec.contact_id ? `<a href="#/contacts/${rec.contact_id}">${esc(rec.contact_name)}</a>` : '', 1], ['Company', rec.company_id ? `<a href="#/companies/${rec.company_id}">${esc(rec.company_name)}</a>` : '', 1],
      ['Owner', rec.owner_name], ['Source', rec.source], ['Lost reason', rec.lost_reason], ['Closed', rec.closed_at ? dateTime(rec.closed_at) : ''], ['From lead', rec.lead_id ? `<a href="#/leads/${rec.lead_id}">Lead #${rec.lead_id}</a>` : '', 1], ['Tags', rec.tags]])}</section>
      <section class="panel"><h3>Quotes</h3>${quotes.length ? `<ul class="mini">${quotes.map(qu => `<li><a href="#/quotes/${qu.id}">${esc(qu.number)}</a><span>${money(qu.total, qu.currency)} ${pill(qu.status)}</span></li>`).join('')}</ul>` : '<p class="muted">No quotes yet.</p>'}</section>
      ${rec.notes ? `<section class="panel"><h3>Notes</h3><p class="prewrap">${esc(rec.notes)}</p></section>` : ''}`;
  }

  // Custom fields ("More details") and consent
  const defs = cfDefs(path), vals = cfOf(rec);
  if (defs.length) left = left.replace('</section>', `</section><section class="panel"><div class="panel-head"><h3>More details</h3><button class="link-btn" data-act="edit">Edit</button></div>${infoRows(defs.map(d => [d.label, cfDisplay(d, vals[d.key]) || '<span class="muted">—</span>', 1]))}</section>`);
  if (['lead', 'contact'].includes(type)) {
    const consent = rec.unsubscribed_at ? `<span class="pill pill-lost">Unsubscribed</span> <span class="muted small">${esc(dateTime(rec.unsubscribed_at))}</span>`
      : rec.consent_marketing ? `<span class="pill pill-won">Agreed</span> <span class="muted small">${esc(rec.consent_source || '')} · ${esc(dateTime(rec.consent_at))}</span>${rec.consent_text ? `<div class="small muted">“${esc(rec.consent_text)}”</div>` : ''}`
      : '<span class="muted">Not recorded</span>';
    left += `<section class="panel"><h3>Marketing consent</h3><div>${consent}</div></section>`;
  }
  el.innerHTML = `<a class="back" href="#/${type === 'deal' ? 'deals' : path}">${cap(path)}</a>
    <div class="record-head"><div class="avatar">${esc(initials(title))}</div><div class="rh-text"><h1>${esc(title)}</h1><div class="sub">${esc(subtitle)} ${headExtra}</div></div>
    <div class="actions">${actions}${['lead', 'contact'].includes(type) && rec.email && (App.meta.sequences || []).some(x => x.active) && rec.status !== 'converted' ? '<button class="btn" data-act="sequence">Add to sequence</button>' : ''}
      ${['lead', 'contact'].includes(type) && isManager() ? `<details class="more"><summary class="icon-btn" aria-label="More actions" title="More actions">⋯</summary><div class="menu">
        <button data-act="privacy-export">Export personal data</button>${isAdmin() ? '<button data-act="privacy-erase" class="danger">Erase personal data…</button>' : ''}<button data-act="delete" class="danger">Delete</button></div></details>`
      : isManager() ? `<button class="icon-btn" data-act="delete" title="Delete" aria-label="Delete">🗑</button>` : ''}</div></div>
    ${after}<div class="detail-grid"><div class="col-left">${left}</div><div class="col-right" id="tl"></div></div>`;

  await timeline(type, id, $('#tl', el), rec);

  on(el, 'click', '[data-status]', async (e, t) => { try { await PUT(`/api/leads/${id}`, { status: t.dataset.status }); toast(`Marked ${STATUS_LABEL[t.dataset.status].toLowerCase()}`); reload(); } catch (err) { fail(err); } });
  on(el, 'click', '[data-stage]', async (e, t) => { try { await PUT(`/api/deals/${id}`, { stage_id: Number(t.dataset.stage) }); toast('Stage updated'); refreshMeta(); reload(); } catch (err) { fail(err); } });
  on(el, 'click', '[data-act]', async (e, t) => {
    const act = t.dataset.act;
    try {
      if (act === 'edit') { const s = await formModal(`Edit ${type}`, fieldsFor(path), withCf(rec), v => PUT(`/api/${path}/${id}`, v), { wide: true }); if (s) { toast('Saved'); reload(); } }
      if (act === 'privacy-export') download(`/api/privacy/${type}/${id}/export`);
      if (act === 'privacy-erase') {
        const r = await formModal('Erase personal data', [{ k: 'confirm', label: 'Type ERASE to confirm', required: true }], {}, v => POST(`/api/privacy/${type}/${id}/erase`, v),
          { submitLabel: 'Erase permanently', extraHtml: `<p>This permanently removes ${esc(fullName(rec))}’s name, email, phone, messages and notes from every lead and contact with this email, and adds them to the do-not-contact list. Deals and totals are kept for your reports. This cannot be undone.</p>` });
        if (r) { toast('Personal data erased'); reload(); }
      }
      if (act === 'sequence') {
        const r = await formModal('Add to a sequence', [{ k: 'seq', label: 'Sequence', required: true, options: () => (App.meta.sequences || []).filter(x => x.active).map(x => ({ value: x.id, label: x.name })) }], {},
          v => POST(`/api/sequences/${v.seq}/enroll`, { entity_type: type, entity_id: id }), { submitLabel: 'Start sequence', extraHtml: '<p class="muted small">Emails go out automatically on schedule from your email settings. The sequence stops by itself if they unsubscribe, are converted, or you log a call, meeting or WhatsApp with them.</p>' });
        if (r) { toast(r.already ? 'Already in this sequence' : 'Sequence started'); reload(); }
      }
      if (act === 'delete' && await confirmBox(`Delete this ${type}? Its activity history and tasks will be deleted too.`)) { await DEL(`/api/${path}/${id}`); toast('Deleted'); location.hash = `#/${path}`; }
      if (act === 'email') composeEmail(type, id, rec.email || rec.contact_email, () => timeline(type, id, $('#tl', el), rec));
      if (act === 'convert') convertLead(rec);
      if (act === 'newdeal') { const s = await formModal('New deal', fieldsFor('deals'), { owner_id: App.me.id, contact_id: type === 'contact' ? rec.id : null, company_id: type === 'company' ? rec.id : rec.company_id, title: `${rec.company_name || rec.name || fullName(rec)} – ` }, v => POST('/api/deals', v), { wide: true }); if (s) location.hash = `#/deals/${s.id}`; }
      if (act === 'newcontact') { const s = await formModal('New contact', fieldsFor('contacts'), { company_id: rec.id, owner_id: App.me.id }, v => POST('/api/contacts', v), { wide: true }); if (s) reload(); }
      if (act === 'won') { await PUT(`/api/deals/${id}`, { stage_id: App.meta.stages.find(s => s.kind === 'won').id }); toast('Deal won — nice work'); reload(); }
      if (act === 'lost') {
        const r = await formModal('Mark deal as lost', [{ k: 'lost_reason', label: 'Why was it lost?', type: 'select-or-text', options: () => App.meta.lost_reasons, required: true }], {}, async v => v);
        if (r) { await PUT(`/api/deals/${id}`, { stage_id: App.meta.stages.find(s => s.kind === 'lost').id, lost_reason: r.lost_reason }); toast('Deal marked lost'); reload(); }
      }
      if (act === 'reopen') { await PUT(`/api/deals/${id}`, { stage_id: App.meta.stages.find(s => s.kind === 'open').id, lost_reason: '' }); reload(); }
      if (act === 'quote') location.hash = `#/quotes/new?deal=${id}`;
    } catch (err) { fail(err); }
  });
}
function dealMiniList(deals) {
  if (!deals.length) return '<p class="muted">No deals yet.</p>';
  return `<ul class="mini">${deals.map(d => `<li><a href="#/deals/${d.id}">${esc(d.title)}</a><span>${money(d.value, d.currency)} · ${esc(d.stage_name || '')}</span></li>`).join('')}</ul>`;
}

async function convertLead(lead) {
  const name = lead.company_name || fullName(lead);
  const r = await formModal('Convert lead', [
    { k: 'create_deal', label: 'Deal', type: 'checkbox', checkLabel: 'Also create a deal', default: 1 },
    { k: 'deal_title', label: 'Deal name', span: true }, { k: 'deal_value', label: 'Estimated value', type: 'number' },
    { k: 'stage_id', label: 'Stage', type: 'stage' }, { k: 'expected_close', label: 'Expected close', type: 'date' },
  ], { deal_title: `${name} – new deal`, stage_id: (App.meta.stages.find(s => s.kind === 'open') || {}).id },
  v => POST(`/api/leads/${lead.id}/convert`, { ...v, create_deal: !!v.create_deal }),
  { submitLabel: 'Convert', extraHtml: `<p class="muted small">Creates a contact${lead.company_name ? ` and the company “${esc(lead.company_name)}”` : ''}, moves this lead's history onto the contact, and marks the lead as converted.</p>` });
  if (r) { toast('Lead converted'); refreshMeta(); location.hash = r.deal_id ? `#/deals/${r.deal_id}` : `#/contacts/${r.contact_id}`; }
}

// ---------------- Timeline & composer ----------------
const ACT_ICON = { note: '✎', call: '☎', email: '✉', meeting: '◷', whatsapp: '◎', sms: '✆', system: '•' };
async function timeline(type, id, box, rec) {
  box = fresh(box);
  const data = await GET(`/api/timeline/${type}/${id}`);
  const openTasks = data.tasks.filter(t => t.status === 'open');
  box.innerHTML = `
    <section class="panel composer">
      <div class="tabs" role="tablist">${['note', 'call', 'meeting', 'whatsapp'].map((t, i) => `<button role="tab" class="tab ${i === 0 ? 'on' : ''}" data-tab="${t}">${t === 'whatsapp' ? 'WhatsApp' : cap(t)}</button>`).join('')}
        <button class="tab" data-tab="email">Email</button></div>
      <form id="actform">
        <div class="call-only" hidden><select name="outcome"><option value="Connected">Connected</option><option value="Left voicemail">Left voicemail</option><option value="No answer">No answer</option><option value="Busy">Busy</option><option value="Wrong number">Wrong number</option></select>
          <input name="duration_min" type="number" min="0" placeholder="Minutes"></div>
        <div class="meeting-only" hidden><input name="occurred_at" type="datetime-local" aria-label="Meeting time"></div>
        <input name="subject" placeholder="Summary (optional)">
        <textarea name="body" rows="3" placeholder="What happened? Add notes for the team…"></textarea>
        <div class="row"><label class="check small"><input type="checkbox" name="followup"> Add a follow-up task</label><span class="spacer"></span><button class="btn primary">Save</button></div>
      </form>
    </section>
    <section class="panel"><div class="panel-head"><h3>Tasks${openTasks.length ? ` (${openTasks.length} open)` : ''}</h3><button class="link-btn" id="addtask">Add task</button></div>
      ${data.tasks.length ? `<ul class="tasks">${data.tasks.map(t => `<li class="${t.status}"><input type="checkbox" class="tl-done" data-id="${t.id}" ${t.status === 'done' ? 'checked' : ''} aria-label="Done">
        <div><span class="t">${esc(t.title)}</span><div class="sub">${t.status === 'done' ? 'Done ' + ago(t.completed_at) : dueLabel(t.due_at)} · ${esc(t.assignee_name || '')}${t.priority === 'high' ? ' · <b class="hi">High</b>' : ''}</div></div></li>`).join('')}</ul>` : '<p class="muted">No tasks. Add one so this doesn’t slip.</p>'}
    </section>
    ${data.enrollments && data.enrollments.length ? `<section class="panel"><h3>Sequences</h3><ul class="tasks">${data.enrollments.map(e => `<li><div style="flex:1"><span class="t">${esc(e.sequence_name)}</span>
      <div class="sub">${e.status === 'active' ? `Step ${e.step_index + 1} of ${e.step_count} · next ${esc(dateTime(e.next_run_at))}` : e.status === 'completed' ? 'Completed' : `Stopped — ${esc(e.stop_reason || '')}`}</div></div>
      ${e.status === 'active' ? `<button class="link-btn" data-stop-enroll="${e.id}">Stop</button>` : pill(e.status === 'completed' ? 'won' : 'lost', { won: 'Done', lost: 'Stopped' })}</li>`).join('')}</ul></section>` : ''}
    <section class="panel"><h3>Activity</h3>${data.activities.length ? `<ol class="timeline">${data.activities.map(a => `
      <li class="act act-${a.type}"><span class="ico" aria-hidden="true">${ACT_ICON[a.type] || '•'}</span><div class="act-body">
        <div class="act-top"><b>${esc(a.subject || cap(a.type))}</b>${a.outcome ? ` <span class="muted">— ${esc(a.outcome)}</span>` : ''}${a.duration_min ? ` <span class="muted">(${a.duration_min} min)</span>` : ''}
          ${a.type === 'email' && a.open_count !== null && a.open_count !== undefined ? (a.open_count ? `<span class="pill pill-won" title="First opened ${esc(dateTime(a.opened_at))}">Opened${a.open_count > 1 ? ' ' + a.open_count + '×' : ''}</span>` : '<span class="pill">Not opened yet</span>') + (a.click_count ? ` <span class="pill pill-won">Clicked${a.click_count > 1 ? ' ' + a.click_count + '×' : ''}</span>` : '') : ''}</div>
        ${a.body ? `<p class="prewrap">${esc(a.body)}</p>` : ''}
        <div class="sub">${esc(a.user_name || (a.type === 'system' ? 'System' : ''))} · ${ago(a.occurred_at)}${a.related_type !== type ? ` · on ${esc(a.related_type)}` : ''}
          ${a.type !== 'system' && (a.user_id === App.me.id || isManager()) ? ` · <button class="link-btn del-act" data-id="${a.id}">Delete</button>` : ''}</div></div></li>`).join('')}</ol>` : '<p class="muted">Nothing logged yet.</p>'}</section>`;

  const form = $('#actform', box);
  let kind = 'note';
  on(box, 'click', '[data-tab]', (e, t) => {
    if (t.dataset.tab === 'email') return composeEmail(type, id, rec.email || rec.contact_email, () => timeline(type, id, box, rec));
    kind = t.dataset.tab; $$('.tab', box).forEach(b => b.classList.toggle('on', b === t));
    $('.call-only', box).hidden = kind !== 'call'; $('.meeting-only', box).hidden = kind !== 'meeting';
    form.body.placeholder = { note: 'Add notes for the team…', call: 'What did you talk about?', meeting: 'Agenda, attendees, outcome…', whatsapp: 'What was discussed on WhatsApp?' }[kind];
  });
  form.onsubmit = async e => {
    e.preventDefault();
    const v = { type: kind, subject: form.subject.value || (kind === 'call' ? `Call — ${form.outcome.value}` : ''), body: form.body.value, related_type: type, related_id: id };
    if (kind === 'call') { v.outcome = form.outcome.value; v.duration_min = Number(form.duration_min.value) || null; }
    if (kind === 'meeting' && form.occurred_at.value) v.occurred_at = new Date(form.occurred_at.value).toISOString().slice(0, 19);
    try {
      await POST('/api/activities', v); toast('Logged');
      if (form.followup.checked) await editTask(null, null, { related_type: type, related_id: id, title: `Follow up with ${rec.first_name || rec.name || rec.contact_name || ''}`.trim() });
      timeline(type, id, box, rec);
    } catch (err) { fail(err); }
  };
  $('#addtask', box).onclick = () => editTask(null, () => timeline(type, id, box, rec), { related_type: type, related_id: id, assigned_to: rec.owner_id || App.me.id });
  on(box, 'change', '.tl-done', async (e, t) => { try { await PUT(`/api/tasks/${t.dataset.id}`, { status: t.checked ? 'done' : 'open' }); timeline(type, id, box, rec); } catch (err) { fail(err); } });
  on(box, 'click', '[data-stop-enroll]', async (e, t) => { try { await POST(`/api/enrollments/${t.dataset.stopEnroll}/stop`); toast('Sequence stopped'); timeline(type, id, box, rec); } catch (err) { fail(err); } });
  on(box, 'click', '.del-act', async (e, t) => { if (await confirmBox('Delete this activity?')) { await DEL(`/api/activities/${t.dataset.id}`).catch(fail); timeline(type, id, box, rec); } });
}

async function composeEmail(type, id, to, done, preset = {}) {
  const m = modal('Send email', `<form id="emform">
    <div class="grid-form">
      <div class="field span"><label for="em_t">Template</label><select id="em_t"><option value="">Write from scratch</option>${App.meta.templates.map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div>
      <div class="field span"><label for="em_to">To</label><input id="em_to" type="email" required value="${esc(to || '')}"></div>
      <div class="field span"><label for="em_s">Subject</label><input id="em_s" required value="${esc(preset.subject || '')}"></div>
      <div class="field span"><label for="em_b">Message</label><textarea id="em_b" rows="10" required>${esc(preset.body || '')}</textarea>
        <small>Placeholders like {{first_name}} are filled in from the template. ${App.settings.email_configured ? '' : 'Email sending isn’t set up yet, so this will be logged on the timeline but not delivered — an admin can connect a free provider under Settings → Email.'}</small></div>
    </div><p class="form-error" hidden></p>
    <div class="form-actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Send email</button></div></form>`, { wide: true });
  $('#em_t', m).onchange = async e => {
    if (!e.target.value) return;
    const p = await POST('/api/email/preview', { template_id: Number(e.target.value), related_type: type, related_id: id });
    $('#em_s', m).value = p.subject; $('#em_b', m).value = p.body; if (!$('#em_to', m).value) $('#em_to', m).value = p.to;
  };
  $('#emform', m).onsubmit = async e => {
    e.preventDefault();
    const btn = e.target.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const r = await POST('/api/email/send', { to: $('#em_to', m).value, subject: $('#em_s', m).value, body: $('#em_b', m).value, related_type: type, related_id: id });
      toast(r.skipped ? 'Logged on timeline (email sending isn’t set up yet)' : 'Email sent'); closeModal(); done && done();
    } catch (err) { const p = $('.form-error', m); p.hidden = false; p.textContent = err.message; btn.disabled = false; }
  };
}
