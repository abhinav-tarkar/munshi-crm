'use strict';
/* Records: list pages, filters and bulk actions. */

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
