'use strict';
/* Email sequences: automatic multi-step follow-up. */
async function renderSequences(el) {
  const { rows } = await GET('/api/sequences');
  el.innerHTML = `<div class="page-head"><h1>Sequences</h1><div class="actions">${isManager() ? '<a class="btn primary" href="#/sequences/new">New sequence</a>' : ''}</div></div>
    <p class="muted lede">A sequence sends a series of emails and reminders on a schedule, so no lead is forgotten. It stops on its own when the person unsubscribes, is converted or disqualified, or when someone on your team calls, meets or messages them.</p>
    ${rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table"><thead><tr><th>Sequence</th><th>Steps</th><th>In progress</th><th>Finished</th><th>Stopped early</th><th>Status</th></tr></thead><tbody>
      ${rows.map(r => `<tr data-href="#/sequences/${r.id}"><td><a class="strong" href="#/sequences/${r.id}">${esc(r.name)}</a></td><td>${r.step_count}</td><td>${r.active_count}</td><td>${r.completed_count}</td><td>${r.stopped_count}</td>
      <td>${r.active ? pill('won', { won: 'Running' }) : pill('lost', { lost: 'Paused' })}</td></tr>`).join('')}</tbody></table></div>`
    : emptyState('No sequences yet', 'Create one — for example: welcome email today, a follow-up after 2 days, a call reminder on day 4, and a final check-in on day 7.', isManager() ? '<a class="btn primary" href="#/sequences/new">New sequence</a>' : '')}`;
  on(el, 'click', 'tr[data-href] td', (e, td) => { if (!e.target.closest('a')) location.hash = td.parentElement.dataset.href; });
}

async function renderSequence(id, el) {
  el = fresh(el);
  const isNew = id === 'new';
  const seq = isNew ? { name: '', active: 1, stop_on_activity: 1, steps: [{ kind: 'email', template_id: (App.meta.templates[0] || {}).id, delay_days: 0 }, { kind: 'email', template_id: (App.meta.templates[1] || App.meta.templates[0] || {}).id, delay_days: 2 }], enrollments: [], stats: {} } : await GET(`/api/sequences/${id}`);
  const steps = seq.steps.map(s => ({ kind: s.kind, template_id: s.template_id, task_title: s.task_title, delay_days: s.delay_days }));
  const canEdit = isManager();
  const st = seq.stats || {};
  function stepsHtml() {
    let day = 0;
    return steps.map((s, i) => { day += Number(s.delay_days) || 0; return `<li class="step" data-i="${i}">
      <div class="step-day">Day ${Math.round(day * 10) / 10}</div>
      <div class="step-body"><div class="row">Wait <input type="number" min="0" max="365" step="0.5" class="tiny" data-k="delay_days" value="${s.delay_days}" aria-label="Days to wait" ${canEdit ? '' : 'disabled'}> day${Number(s.delay_days) === 1 ? '' : 's'}${i === 0 ? ' after joining' : ''}, then
        <select data-k="kind" ${canEdit ? '' : 'disabled'}><option value="email" ${s.kind === 'email' ? 'selected' : ''}>send email</option><option value="task" ${s.kind === 'task' ? 'selected' : ''}>remind the owner</option></select></div>
        ${s.kind === 'email' ? `<select data-k="template_id" ${canEdit ? '' : 'disabled'} aria-label="Email template">${App.meta.templates.map(t => `<option value="${t.id}" ${t.id === Number(s.template_id) ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>`
        : `<input data-k="task_title" value="${esc(s.task_title || 'Call {{first_name}}')}" placeholder="Task, e.g. Call {{first_name}}" ${canEdit ? '' : 'disabled'} aria-label="Task">`}</div>
      ${canEdit ? `<div class="step-tools"><button class="icon-btn" data-up="${i}" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button class="icon-btn" data-down="${i}" ${i < steps.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button><button class="icon-btn" data-rm="${i}" aria-label="Remove step">✕</button></div>` : ''}</li>`; }).join('');
  }
  el.innerHTML = `<a class="back" href="#/sequences">Sequences</a>
    <div class="page-head"><h1>${isNew ? 'New sequence' : esc(seq.name)}</h1><div class="actions">${!isNew && canEdit ? '<button class="btn danger" id="sdel">Delete</button>' : ''}${canEdit ? '<button class="btn primary" id="ssave">Save sequence</button>' : ''}</div></div>
    ${!isNew ? `<div class="kpis kpis-3"><div class="kpi"><span class="kpi-l">Emails sent</span><b>${st.sent || 0}</b></div><div class="kpi"><span class="kpi-l">Opened</span><b>${st.sent ? Math.round(100 * (st.opened || 0) / st.sent) : 0}%</b></div><div class="kpi"><span class="kpi-l">Clicked</span><b>${st.sent ? Math.round(100 * (st.clicked || 0) / st.sent) : 0}%</b></div></div>` : ''}
    <div class="detail-grid seq-grid"><div>
      <section class="panel"><div class="grid-form"><div class="field span"><label for="s_name">Name</label><input id="s_name" value="${esc(seq.name)}" placeholder="e.g. New website lead follow-up" ${canEdit ? '' : 'disabled'}></div>
        <label class="check"><input type="checkbox" id="s_active" ${seq.active ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> Running</label>
        <label class="check"><input type="checkbox" id="s_stop" ${seq.stop_on_activity ? 'checked' : ''} ${canEdit ? '' : 'disabled'}> Stop when the team calls, meets or messages them</label></div></section>
      <section class="panel"><h3>Steps</h3><ol class="steps" id="steps">${stepsHtml()}</ol>${canEdit ? '<button class="btn small" id="addstep">Add step</button>' : ''}
        <p class="muted small mt">Emails use your templates (Settings → Email), are sent from the lead’s owner, include an unsubscribe link and are tracked for opens and clicks.</p></section></div>
      <section class="panel"><h3>People in this sequence</h3>${seq.enrollments.length ? `<ul class="mini">${seq.enrollments.map(e => `<li><a href="#/${e.entity_type}s/${e.entity_id}">${esc(e.person || '—')}</a>
        <span>${e.status === 'active' ? `Step ${e.step_index + 1} · ${esc(dateTime(e.next_run_at))}` : e.status === 'completed' ? 'Finished' : `<span class="muted" title="${esc(e.stop_reason || '')}">Stopped</span>`}</span></li>`).join('')}</ul>`
        : '<p class="muted">Nobody yet. Add people from a lead or contact page, from the Leads list (select → Add to sequence), or with an automation.</p>'}</section></div>`;
  const box = $('#steps', el);
  const redraw = () => { box.innerHTML = stepsHtml(); };
  box.addEventListener('input', e => { const li = e.target.closest('[data-i]'); if (li) steps[li.dataset.i][e.target.dataset.k] = e.target.value; });
  box.addEventListener('change', e => { const li = e.target.closest('[data-i]'); if (!li) return; steps[li.dataset.i][e.target.dataset.k] = e.target.value; if (['kind', 'delay_days'].includes(e.target.dataset.k)) redraw(); });
  on(box, 'click', '[data-rm]', (e, t) => { steps.splice(+t.dataset.rm, 1); redraw(); });
  on(box, 'click', '[data-up]', (e, t) => { const i = +t.dataset.up; [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; redraw(); });
  on(box, 'click', '[data-down]', (e, t) => { const i = +t.dataset.down; [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]]; redraw(); });
  if ($('#addstep', el)) $('#addstep', el).onclick = () => { steps.push({ kind: 'email', template_id: (App.meta.templates[0] || {}).id, delay_days: 2 }); redraw(); };
  if ($('#ssave', el)) $('#ssave', el).onclick = async () => {
    const body = { name: $('#s_name', el).value.trim(), active: $('#s_active', el).checked, stop_on_activity: $('#s_stop', el).checked, steps };
    try {
      if (isNew) { const r = await POST('/api/sequences', body); await refreshMeta(); toast('Sequence saved'); location.hash = `#/sequences/${r.id}`; }
      else { await PUT(`/api/sequences/${id}`, body); await refreshMeta(); toast('Sequence saved'); renderSequence(id, el); }
    } catch (err) { fail(err); }
  };
  if ($('#sdel', el)) $('#sdel', el).onclick = async () => { if (await confirmBox('Delete this sequence? People in it will stop receiving its emails.')) { await DEL(`/api/sequences/${id}`).catch(fail); await refreshMeta(); location.hash = '#/sequences'; } };
}
