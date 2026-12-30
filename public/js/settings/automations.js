'use strict';
/* Settings: automations builder. */

// ---------- Automations builder ----------
const TRIGGERS = { 'lead.created': 'A new lead arrives', 'lead.converted': 'A lead is converted', 'contact.created': 'A contact is created', 'deal.created': 'A deal is created',
  'deal.stage_changed': 'A deal changes stage', 'deal.won': 'A deal is won', 'deal.lost': 'A deal is lost', 'task.due': 'A task becomes due',
  'quote.accepted': 'A customer accepts a quote', 'quote.declined': 'A customer declines a quote', 'booking.created': 'Someone books a meeting' };
const ENTITY_OF = t => t.split('.')[0];
const COND_BASE = {
  lead: ['source', 'rating', 'score', 'status', 'country', 'city', 'company_name', 'email', 'utm_campaign', 'utm_source', 'message', 'title', 'consent_marketing'],
  deal: ['value', 'stage_name', 'source', 'owner_id', 'lost_reason'], contact: ['lifecycle', 'source', 'country'], task: ['type', 'priority'], quote: ['total', 'status'], booking: ['company'],
};
const condFields = ent => { const out = Object.fromEntries((COND_BASE[ent] || []).map(f => [f, cap(f)])); for (const d of cfDefs({ lead: 'leads', deal: 'deals', contact: 'contacts' }[ent] || '')) out['cf.' + d.key] = d.label; return out; };
const OPS = { equals: 'is', not_equals: 'is not', contains: 'contains', not_contains: 'doesn’t contain', gte: 'is at least', lte: 'is at most', is_empty: 'is empty', not_empty: 'is not empty' };
const ACTIONS = { create_task: 'Create a task for the owner', send_email: 'Send an email from a template', enroll_sequence: 'Add to a sequence', assign: 'Assign an owner', add_tag: 'Add a tag', set_field: 'Change a field', notify: 'Alert the owner (app + Telegram)' };

async function sAutomations(box) {
  box = fresh(box);
  const { rows } = await GET('/api/automations?limit=200');
  box.innerHTML = `<section class="panel"><div class="panel-head"><h2>Automations</h2><button class="btn primary" id="addauto">New automation</button></div>
    <p class="muted">Run actions automatically when something happens — for example, give every hot website lead a same-day call task and an instant welcome email.</p>
    ${rows.length ? `<ul class="autos">${rows.map(a => `<li><div><b>${esc(a.name)}</b><div class="sub">When ${esc((TRIGGERS[a.trigger] || a.trigger).toLowerCase())} · ${JSON.parse(a.actions).length} action(s) · ran ${a.runs} times${a.last_run_at ? `, last ${ago(a.last_run_at)}` : ''}</div></div>
      <label class="switch"><input type="checkbox" data-toggle="${a.id}" ${a.active ? 'checked' : ''}> ${a.active ? 'On' : 'Off'}</label><button class="link-btn" data-edit="${a.id}">Edit</button></li>`).join('')}</ul>`
    : emptyState('No automations yet', 'Start with one: when a new lead arrives with a hot rating, create a call task due today.')}</section>`;
  $('#addauto', box).onclick = () => autoEditor(null, () => sAutomations(box));
  on(box, 'click', '[data-edit]', (e, t) => autoEditor(rows.find(a => a.id === Number(t.dataset.edit)), () => sAutomations(box)));
  on(box, 'change', '[data-toggle]', async (e, t) => { await PUT(`/api/automations/${t.dataset.toggle}`, { active: t.checked ? 1 : 0 }).catch(fail); sAutomations(box); });
}

function autoEditor(auto, done) {
  const st = auto ? { name: auto.name, trigger: auto.trigger, conditions: JSON.parse(auto.conditions), actions: JSON.parse(auto.actions) }
    : { name: '', trigger: 'lead.created', conditions: [], actions: [{ type: 'create_task', title: 'Call {{first_name}}', due_in_days: 0, priority: 'high' }] };
  const m = modal(auto ? 'Edit automation' : 'New automation', '<div id="ae"></div>', { wide: true });
  const box = $('#ae', m);
  const sel = (k, opts, v, attrs = '') => `<select data-k="${k}" ${attrs}>${Object.entries(opts).map(([val, l]) => `<option value="${esc(val)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const userOpts = () => ({ round_robin: 'Round-robin', ...Object.fromEntries(App.meta.users.filter(u => u.active).map(u => [u.id, u.name])) });
  function actionParams(a) {
    switch (a.type) {
      case 'create_task': return `<input data-k="title" value="${esc(a.title || '')}" placeholder="Task title, e.g. Call {{first_name}}"> due in <input data-k="due_in_days" type="number" min="0" class="tiny" value="${a.due_in_days ?? 1}"> days ${sel('priority', { normal: 'Normal', high: 'High', low: 'Low' }, a.priority || 'normal')}`;
      case 'send_email': return sel('template_id', Object.fromEntries(App.meta.templates.map(t => [t.id, t.name])), a.template_id);
      case 'enroll_sequence': return (App.meta.sequences || []).length ? sel('sequence_id', Object.fromEntries(App.meta.sequences.map(x => [x.id, x.name])), a.sequence_id) : '<span class="muted small">Create a sequence first (Sequences in the menu)</span>';
      case 'assign': return sel('user_id', userOpts(), a.user_id);
      case 'add_tag': return `<input data-k="tag" value="${esc(a.tag || '')}" placeholder="Tag">`;
      case 'set_field': return `${sel('field', { status: 'Status', rating: 'Rating', source: 'Source', lifecycle: 'Lifecycle (contacts)' }, a.field)} to <input data-k="value" value="${esc(a.value || '')}" placeholder="Value">`;
      case 'notify': return `<input data-k="message" value="${esc(a.message || '')}" placeholder="Message, e.g. Big lead from {{company}}">`;
      default: return '';
    }
  }
  function draw() {
    const fields = condFields(ENTITY_OF(st.trigger));
    box.innerHTML = `<div class="grid-form"><div class="field span"><label for="a_name">Name</label><input id="a_name" value="${esc(st.name)}" placeholder="e.g. Hot website lead → same-day call"></div>
      <div class="field span"><label>When</label>${sel('trigger', TRIGGERS, st.trigger, 'id="a_trig"')}</div></div>
      <h3 class="mt">Only if <span class="muted small">(all conditions must match; leave empty to always run)</span></h3>
      <div class="rows">${st.conditions.map((c, i) => `<div class="rowline" data-c="${i}">${sel('field', fields, c.field)}${sel('op', OPS, c.op)}<input data-k="value" value="${esc(c.value ?? '')}" ${['is_empty', 'not_empty'].includes(c.op) ? 'hidden' : ''}><button class="icon-btn" data-rmc="${i}" aria-label="Remove">✕</button></div>`).join('')}</div>
      <button class="btn small" id="addc">Add condition</button>
      <h3 class="mt">Then</h3>
      <div class="rows">${st.actions.map((a, i) => `<div class="rowline" data-a="${i}">${sel('type', ACTIONS, a.type)}${actionParams(a)}<button class="icon-btn" data-rma="${i}" aria-label="Remove">✕</button></div>`).join('')}</div>
      <button class="btn small" id="adda">Add action</button>
      <p class="form-error" hidden></p>
      <div class="form-actions">${auto ? '<button class="btn danger" id="adel">Delete</button><span class="spacer"></span>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="asave">Save automation</button></div>`;
  }
  draw();
  box.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'a_name') { st.name = t.value; return; }
    const c = t.closest('[data-c]'), a = t.closest('[data-a]');
    if (c) st.conditions[c.dataset.c][t.dataset.k] = t.value;
    if (a) st.actions[a.dataset.a][t.dataset.k] = t.type === 'number' ? Number(t.value) : t.value;
  });
  box.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'a_trig') { st.trigger = t.value; st.conditions = []; draw(); return; }
    const c = t.closest('[data-c]'), a = t.closest('[data-a]');
    if (c) { st.conditions[c.dataset.c][t.dataset.k] = t.value; if (t.dataset.k === 'op') draw(); }
    if (a) { if (t.dataset.k === 'type') { st.actions[a.dataset.a] = { type: t.value }; draw(); } else st.actions[a.dataset.a][t.dataset.k] = t.value; }
  });
  on(box, 'click', '#addc', () => { st.conditions.push({ field: Object.keys(condFields(ENTITY_OF(st.trigger)))[0] || 'source', op: 'equals', value: '' }); draw(); });
  on(box, 'click', '#adda', () => { st.actions.push({ type: 'create_task', title: 'Follow up', due_in_days: 1 }); draw(); });
  on(box, 'click', '[data-rmc]', (e, t) => { st.conditions.splice(+t.dataset.rmc, 1); draw(); });
  on(box, 'click', '[data-rma]', (e, t) => { st.actions.splice(+t.dataset.rma, 1); draw(); });
  on(box, 'click', '#adel', async () => { closeModal(); if (await confirmBox('Delete this automation?')) { await DEL(`/api/automations/${auto.id}`).catch(fail); done(); } });
  on(box, 'click', '#asave', async () => {
    // Fill defaults for selects the user didn't touch.
    $$('[data-a]', box).forEach(row => $$('select[data-k]', row).forEach(s => { const a = st.actions[row.dataset.a]; if (a[s.dataset.k] === undefined) a[s.dataset.k] = s.value; }));
    $$('[data-c]', box).forEach(row => $$('select[data-k]', row).forEach(s => { const c = st.conditions[row.dataset.c]; if (c[s.dataset.k] === undefined) c[s.dataset.k] = s.value; }));
    if (!st.name) { const p = $('.form-error', box); p.hidden = false; p.textContent = 'Give the automation a name.'; return; }
    try { auto ? await PUT(`/api/automations/${auto.id}`, st) : await POST('/api/automations', st); closeModal(); toast('Automation saved'); done(); }
    catch (err) { const p = $('.form-error', box); p.hidden = false; p.textContent = err.message; }
  });
}
