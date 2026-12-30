'use strict';
/* Records: CSV import and task editor. */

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
