'use strict';
/* Records: timeline and email composer. */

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
