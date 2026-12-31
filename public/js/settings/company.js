'use strict';
/* Settings: company and branding, team, custom fields. */

async function sGeneral(box) {
  box = fresh(box);
  const s = await GET('/api/settings');
  const fields = [
    { k: 'company_brand', label: 'Company name', required: true, help: 'Used in emails, quotes, booking pages and lead forms.' },
    { k: 'currency', label: 'Currency', options: ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD', 'SAR', 'NPR', 'BDT', 'LKR'].map(c => ({ value: c, label: c })) },
    { k: 'timezone', label: 'Time zone', help: 'Task due times, reminders and booking slots use this zone.', options: () => (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : ['Asia/Kolkata', 'UTC']).map(z => ({ value: z, label: z })) },
    { k: 'visibility', label: 'What sales reps can see', options: [{ value: 'all', label: 'All leads, contacts and deals' }, { value: 'own', label: 'Only records they own' }] },
    { k: 'lead_score_hot', label: 'Hot lead from score', type: 'number' }, { k: 'lead_score_warm', label: 'Warm lead from score', type: 'number' },
    { k: 'lead_sources', label: 'Lead sources (one per line)', type: 'textarea', rows: 5 }, { k: 'lost_reasons', label: 'Reasons a deal is lost (one per line)', type: 'textarea', rows: 5 },
    { k: 'quote_prefix', label: 'Quote number prefix' }, { k: 'quote_accept_wins_deal', label: 'Online acceptance', type: 'checkbox', checkLabel: 'Mark the deal won when a customer accepts a quote online' },
    { k: 'quote_terms', label: 'Default quote terms', type: 'textarea', rows: 2, span: true },
  ];
  const f = await settingsForm(box, 'Company', fields, { ...s, lead_sources: App.meta.lead_sources.join('\n'), lost_reasons: App.meta.lost_reasons.join('\n') });
  f.onsubmit = async e => {
    e.preventDefault();
    const v = readForm(f, fields);
    v.lead_sources = v.lead_sources.split('\n').map(x => x.trim()).filter(Boolean);
    v.lost_reasons = v.lost_reasons.split('\n').map(x => x.trim()).filter(Boolean);
    try { await PUT('/api/settings', v); toast('Settings saved'); await boot(true); } catch (err) { fail(err); }
  };
  box.insertAdjacentHTML('beforeend', `<section class="panel"><h2>Branding</h2><p class="muted">Your logo and colour appear in the app, on quotes, booking pages, lead forms and the sign-in page.</p>
    <div class="brand-edit"><div class="logo-box">${s.brand_logo ? `<img src="${esc(s.brand_logo)}" alt="Logo">` : '<span class="muted">No logo</span>'}</div>
      <div><button class="btn" id="uplogo">Upload logo</button> ${s.brand_logo ? '<button class="link-btn danger" id="rmlogo">Remove</button>' : ''}<p class="muted small">PNG, JPG, WebP or SVG, under 200 KB. A wide logo on a transparent background works best.</p></div></div>
    <div class="field mt"><label for="bcolor">Brand colour</label><div class="row"><input type="color" id="bcolor" value="${esc(s.brand_color || '#7a3a44')}"><input id="bcolorhex" value="${esc(s.brand_color || '')}" placeholder="#7a3a44" maxlength="7" style="width:110px"><button class="btn" id="savecolor">Apply colour</button><button class="link-btn" id="resetcolor">Use default</button></div></div></section>`);
  const saveBrand = async patch => { try { await PUT('/api/settings', patch); toast('Branding updated'); await boot(true); sGeneral(box); } catch (err) { fail(err); } };
  $('#uplogo', box).onclick = async () => { try { const d = await pickDataUrl('image/png,image/jpeg,image/webp,image/svg+xml', 200 * 1024); if (d) saveBrand({ brand_logo: d }); } catch (err) { fail(err); } };
  if ($('#rmlogo', box)) $('#rmlogo', box).onclick = () => saveBrand({ brand_logo: '' });
  $('#bcolor', box).oninput = e => { $('#bcolorhex', box).value = e.target.value; document.documentElement.style.setProperty('--primary', e.target.value); };
  $('#savecolor', box).onclick = () => saveBrand({ brand_color: $('#bcolorhex', box).value || $('#bcolor', box).value });
  $('#resetcolor', box).onclick = () => saveBrand({ brand_color: '' });
}

async function sUsers(box) {
  box = fresh(box);
  const { rows } = await GET('/api/users');
  box.innerHTML = `<section class="panel"><div class="panel-head"><h2>Team</h2><button class="btn primary" id="adduser">Invite teammate</button></div>
    <p class="muted">Sales reps work leads and deals. Managers can also import, export, delete and set up forms, templates, sequences and automations. Admins manage the team, security and company settings. New website leads are shared round-robin between active reps and managers. Add as many teammates as you like.</p>
    <div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Two-step</th><th>Last sign-in</th><th></th></tr></thead><tbody>
    ${rows.map(u => `<tr><td class="strong">${esc(u.name)}</td><td>${esc(u.email)}</td><td>${cap(u.role)}</td>
      <td>${!u.active ? '<span class="muted">Deactivated</span>' : u.pending ? '<span class="pill pill-sent">Invited</span>' : 'Active'}</td><td>${u.totp_enabled ? '<span class="pill pill-won">On</span>' : '<span class="muted">Off</span>'}</td>
      <td>${u.last_login_at ? ago(u.last_login_at) : '<span class="muted">Never</span>'}</td><td class="nowrap">${u.pending ? `<button class="link-btn" data-resend="${u.id}">Resend invite</button> ` : ''}<button class="link-btn" data-edit="${u.id}">Edit</button></td></tr>`).join('')}</tbody></table></div></section>`;
  const roles = [{ value: 'sales', label: 'Sales rep' }, { value: 'manager', label: 'Manager' }, { value: 'admin', label: 'Admin' }];
  $('#adduser', box).onclick = async () => {
    const r = await formModal('Invite a teammate', [{ k: 'name', label: 'Name', required: true }, { k: 'email', label: 'Email', type: 'email', required: true }, { k: 'phone', label: 'Phone' },
      { k: 'role', label: 'Role', options: roles, default: 'sales', required: true }], {}, v => POST('/api/users', v), { submitLabel: 'Send invitation', extraHtml: '<p class="muted small">They’ll get a link to set their own password.</p>' });
    if (r) { await refreshMeta(); await boot(true); showInviteLink(r.invite_link, r.emailed, 'Invitation created.'); sUsers(box); }
  };
  on(box, 'click', '[data-resend]', async (e, t) => { try { const r = await POST(`/api/users/${t.dataset.resend}/reinvite`); showInviteLink(r.link, r.emailed, 'New invitation link created.'); } catch (err) { fail(err); } });
  on(box, 'click', '[data-edit]', async (e, t) => {
    const u = rows.find(x => x.id === Number(t.dataset.edit));
    App.modalAction = async () => { closeModal(); try { const r = await POST(`/api/users/${u.id}/reinvite`); showInviteLink(r.link, r.emailed, `Password reset link for ${u.name}.`); } catch (err) { fail(err); } };
    const r = await formModal(`Edit ${u.name}`, [{ k: 'name', label: 'Name', required: true }, { k: 'phone', label: 'Phone' }, { k: 'role', label: 'Role', options: roles },
      { k: 'active', label: 'Status', type: 'checkbox', checkLabel: 'Can sign in' }, ...(u.totp_enabled ? [{ k: 'reset_2fa', label: 'Two-step sign-in', type: 'checkbox', checkLabel: 'Reset (they lost their phone)' }] : [])], u,
    v => PUT(`/api/users/${u.id}`, v), { extraHtml: u.pending ? '' : '<p><button type="button" class="link-btn" data-modal-action>Send a password reset link</button></p>' });
    if (r) { toast('Saved'); await refreshMeta(); sUsers(box); }
  });
}

async function sFields(box) {
  box = fresh(box);
  const { rows, types } = await GET('/api/custom-fields');
  const ENT = { leads: 'Leads', contacts: 'Contacts', companies: 'Companies', deals: 'Deals' };
  const TYPE_LABEL = { text: 'Short text', textarea: 'Long text', number: 'Number', money: 'Amount', date: 'Date', select: 'Dropdown', multiselect: 'Multiple choice', checkbox: 'Yes / no', email: 'Email', phone: 'Phone', url: 'Web link' };
  box.innerHTML = `<section class="panel"><div class="panel-head"><h2>Custom fields</h2><button class="btn primary" id="addcf">Add field</button></div>
    <p class="muted">Capture what matters to your business — budget, property type, course, number of stores, GST number… Fields appear on forms, record pages, CSV import/export, list filters and the API. On website forms, a field whose name or label matches is filled in automatically.</p>
    ${Object.entries(ENT).map(([e, label]) => { const list = rows.filter(r => r.entity === e); return `<h3 class="mt">${label}</h3>${list.length ? `<ul class="autos">${list.map(d => `<li><div><b>${esc(d.label)}</b><div class="sub">${TYPE_LABEL[d.type] || d.type}${d.options.length ? ': ' + esc(d.options.join(', ')) : ''}${d.required ? ' · required' : ''}${d.show_in_list ? ' · shown in list' : ''} · key <code>${esc(d.key)}</code></div></div><button class="link-btn" data-edit="${d.id}">Edit</button></li>`).join('')}</ul>` : '<p class="muted small">None yet.</p>'}`; }).join('')}</section>`;
  const fieldDefs = isNew => [
    ...(isNew ? [{ k: 'entity', label: 'Add to', options: Object.entries(ENT).map(([value, label]) => ({ value, label })), required: true, default: 'leads' }] : []),
    { k: 'label', label: 'Label', required: true, placeholder: 'e.g. Budget' },
    { k: 'type', label: 'Type', options: types.map(t => ({ value: t, label: TYPE_LABEL[t] || t })), default: 'text', required: true },
    { k: 'options', label: 'Choices (one per line — for dropdown and multiple choice)', type: 'textarea', rows: 4, span: true },
    { k: 'required', label: 'Required', type: 'checkbox', checkLabel: 'Must be filled in when creating a record' },
    { k: 'show_in_list', label: 'List', type: 'checkbox', checkLabel: 'Show as a column in the list' },
  ];
  $('#addcf', box).onclick = async () => { const r = await formModal('Add custom field', fieldDefs(true), {}, v => POST('/api/custom-fields', v), { wide: true }); if (r) { await refreshMeta(); toast('Field added'); sFields(box); } };
  on(box, 'click', '[data-edit]', async (e, t) => {
    const d = rows.find(x => x.id === Number(t.dataset.edit));
    App.modalAction = async () => { closeModal(); if (await confirmBox(`Delete “${d.label}”? Values stored in this field are removed from every record.`)) { await DEL(`/api/custom-fields/${d.id}`).catch(fail); await refreshMeta(); sFields(box); } };
    const r = await formModal(`Edit “${d.label}”`, fieldDefs(false), { ...d, options: d.options.join('\n') }, v => PUT(`/api/custom-fields/${d.id}`, v), { wide: true, extraHtml: '<p><button type="button" class="link-btn danger" data-modal-action>Delete this field…</button></p>' });
    if (r) { await refreshMeta(); toast('Saved'); sFields(box); }
  });
}
