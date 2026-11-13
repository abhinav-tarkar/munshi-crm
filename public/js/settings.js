'use strict';
/* Settings: profile, security, booking page, company & branding, team, custom fields, website forms, pipeline,
   email, automations, alerts, privacy & data. */
const SETTINGS_TABS = [
  ['profile', 'My profile', 'sales'], ['security', 'Security', 'sales'], ['booking', 'Booking page', 'sales'],
  ['general', 'Company & branding', 'admin'], ['users', 'Team', 'admin'], ['fields', 'Custom fields', 'admin'], ['forms', 'Website forms', 'manager'],
  ['pipeline', 'Pipeline stages', 'admin'], ['email', 'Email', 'manager'], ['automations', 'Automations', 'manager'],
  ['notifications', 'Alerts & webhooks', 'admin'], ['privacy', 'Privacy & data', 'admin'],
];
const RANK = { sales: 1, manager: 2, admin: 3 };

async function renderSettings(tab, el) {
  const tabs = SETTINGS_TABS.filter(t => RANK[App.me.role] >= RANK[t[2]]);
  if (!tabs.some(t => t[0] === tab)) tab = tabs[0][0];
  el.innerHTML = `<div class="page-head"><h1>Settings</h1></div><div class="settings"><nav class="snav">${tabs.map(([k, l]) => `<a href="#/settings/${k}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav><div id="sbody" class="sbody"></div></div>`;
  const body = $('#sbody', el);
  await ({ profile: sProfile, security: sSecurity, booking: sBooking, general: sGeneral, users: sUsers, fields: sFields, forms: sForms, pipeline: sPipeline,
    email: sEmail, automations: sAutomations, notifications: sNotify, privacy: sPrivacy }[tab])(body);
}

async function settingsForm(box, title, fields, values, intro = '') {
  box.innerHTML = `<section class="panel"><h2>${esc(title)}</h2>${intro}<form id="sform">${await formHtml(fields, values)}<div class="form-actions"><button class="btn primary">Save changes</button></div></form></section>`;
  return $('#sform', box);
}

async function sProfile(box) {
  box = fresh(box);
  const fields = [{ k: 'name', label: 'Name', required: true }, { k: 'phone', label: 'Phone', help: 'Shown on quotes and available in email templates as {{user_phone}}.' },
    { k: 'theme', label: 'Appearance', options: [{ value: 'auto', label: 'Match my device' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }] }];
  const f = await settingsForm(box, 'My profile', fields, { name: App.me.name, phone: App.me.phone || '', theme: App.me.theme || 'auto' });
  f.theme.onchange = () => applyTheme(f.theme.value);
  f.onsubmit = async e => { e.preventDefault(); try { const v = readForm(f, fields); await PUT('/api/auth/profile', v); Object.assign(App.me, v); applyTheme(v.theme); toast('Profile saved'); } catch (err) { fail(err); } };
  box.insertAdjacentHTML('beforeend', `<section class="panel"><h2>Change password</h2><form id="pw">${await formHtml([{ k: 'current_password', label: 'Current password', type: 'password', required: true }, { k: 'new_password', label: 'New password (10+ characters)', type: 'password', required: true }])}<div class="form-actions"><button class="btn primary">Change password</button></div></form></section>
    <section class="panel"><h2>Signed in as</h2><p>${esc(App.me.email)} · ${cap(App.me.role)} · ${esc(App.org.name)}</p></section>`);
  $('#pw', box).onsubmit = async e => { e.preventDefault(); try { await POST('/api/auth/password', { current_password: e.target.current_password.value, new_password: e.target.new_password.value }); e.target.reset(); toast('Password changed. Other devices were signed out.'); } catch (err) { fail(err); } };
}

async function sSecurity(box) {
  box = fresh(box);
  const [{ rows: sessions }, { rows: tokens }] = await Promise.all([GET('/api/auth/sessions'), GET('/api/auth/tokens')]);
  const ua = s => { const u = String(s || ''); const b = /Edg\//.test(u) ? 'Edge' : /Chrome\//.test(u) ? 'Chrome' : /Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : 'Browser'; const o = /Android/.test(u) ? 'Android' : /iPhone|iPad/.test(u) ? 'iPhone/iPad' : /Windows/.test(u) ? 'Windows' : /Mac OS/.test(u) ? 'Mac' : /Linux/.test(u) ? 'Linux' : ''; return `${b}${o ? ' on ' + o : ''}`; };
  box.innerHTML = `${App.mustSetup2fa ? '<div class="notice warn">Your company requires two-step sign-in. Turn it on below to continue using the CRM.</div>' : ''}
    <section class="panel"><h2>Two-step sign-in</h2>
      ${App.me.totp_enabled ? `<p><span class="pill pill-won">On</span> You’ll be asked for a 6-digit code from your authenticator app when you sign in.</p><button class="btn" id="tfa-off">Turn off</button>`
      : `<p class="muted">Protect your account with a code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy, 2FAS — all free) as well as your password.</p><button class="btn primary" id="tfa-on">Turn on two-step sign-in</button>`}
      <div id="tfa-setup"></div></section>
    ${isAdmin() ? `<section class="panel"><h2>Company security</h2><label class="check"><input type="checkbox" id="req2fa" ${App.settings.require_2fa ? 'checked' : ''}> Require two-step sign-in for everyone in ${esc(App.org.name)}</label>
      <p class="muted small">Teammates without it will be asked to set it up the next time they use the CRM. Admins can reset a teammate’s two-step sign-in under Team if they lose their phone.</p></section>` : ''}
    <section class="panel"><div class="panel-head"><h2>Where you’re signed in</h2>${sessions.length > 1 ? '<button class="btn small" id="signout-others">Sign out everywhere else</button>' : ''}</div>
      <ul class="mini">${sessions.map(x => `<li><span>${esc(ua(x.user_agent))}${x.current ? ' <span class="pill pill-won">This device</span>' : ''}<span class="sub"> · ${esc(x.ip || '')} · active ${ago(x.last_seen_at || x.created_at)}</span></span>${x.current ? '' : `<button class="link-btn" data-revoke="${x.id}">Sign out</button>`}</li>`).join('')}</ul></section>
    <section class="panel"><div class="panel-head"><h2>API tokens</h2><button class="btn small" id="newtoken">Create token</button></div>
      <p class="muted">Let other software (your website backend, Zapier, Make, n8n, scripts) use the CRM as you. Tokens can do anything you can, so keep them secret. <a href="/api/docs" target="_blank" rel="noopener">API documentation</a></p>
      ${tokens.length ? `<ul class="mini">${tokens.map(t => `<li><span><b>${esc(t.name)}</b><span class="sub"> · ${esc(t.prefix)}… · ${t.last_used_at ? 'used ' + ago(t.last_used_at) : 'never used'}</span></span><button class="link-btn danger" data-deltoken="${t.id}">Delete</button></li>`).join('')}</ul>` : '<p class="muted">No tokens yet.</p>'}</section>`;
  const reload = () => sSecurity(box);
  if ($('#tfa-on', box)) $('#tfa-on', box).onclick = async () => {
    try {
      const s = await POST('/api/auth/2fa/setup');
      $('#tfa-setup', box).innerHTML = `<ol class="setup-steps"><li>Open your authenticator app and scan this code${matchMedia('(max-width: 640px)').matches ? ' — or <a href="' + esc(s.uri) + '">tap here to add it</a>' : ''}:<div class="qr">${QR.svg(s.uri, 4)}</div>
        <details><summary class="small">Can’t scan? Enter this key instead</summary><code class="key">${esc(s.secret.replace(/(.{4})/g, '$1 ').trim())}</code></details></li>
        <li><form id="tfa-form" class="row"><label for="tfa-code">Enter the 6-digit code it shows</label><input id="tfa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required class="code-input"><button class="btn primary">Confirm</button></form></li></ol>`;
      $('#tfa-code', box).focus();
      $('#tfa-form', box).onsubmit = async e => {
        e.preventDefault();
        try {
          const r = await POST('/api/auth/2fa/enable', { code: $('#tfa-code', box).value });
          App.me.totp_enabled = true; App.mustSetup2fa = false;
          modal('Save your recovery codes', `<p>If you lose your phone, each of these codes lets you sign in once. Store them somewhere safe — they won’t be shown again.</p>
            <div class="code"><button class="btn small" id="cprc">Copy</button><pre>${r.recovery_codes.join('\n')}</pre></div><div class="form-actions"><button class="btn primary" data-close>I’ve saved them</button></div>`,
          { onOpen: m => { $('#cprc', m).onclick = () => copyText(r.recovery_codes.join('\n')); } });
          reload();
        } catch (err) { fail(err); }
      };
    } catch (err) { fail(err); }
  };
  if ($('#tfa-off', box)) $('#tfa-off', box).onclick = async () => {
    const r = await formModal('Turn off two-step sign-in', [{ k: 'password', label: 'Your password', type: 'password', required: true }], {}, v => POST('/api/auth/2fa/disable', v), { submitLabel: 'Turn off' });
    if (r) { App.me.totp_enabled = false; toast('Two-step sign-in turned off'); reload(); }
  };
  if ($('#req2fa', box)) $('#req2fa', box).onchange = async e => { try { await PUT('/api/settings', { require_2fa: e.target.checked }); App.settings.require_2fa = e.target.checked; toast(e.target.checked ? 'Two-step sign-in is now required' : 'No longer required'); } catch (err) { fail(err); } };
  on(box, 'click', '[data-revoke]', async (e, t) => { await DEL(`/api/auth/sessions/${t.dataset.revoke}`).catch(fail); reload(); });
  if ($('#signout-others', box)) $('#signout-others', box).onclick = async () => { await DEL('/api/auth/sessions/others').catch(fail); toast('Signed out on other devices'); reload(); };
  $('#newtoken', box).onclick = async () => {
    const r = await formModal('Create API token', [{ k: 'name', label: 'What is it for?', required: true, placeholder: 'e.g. Website backend' }], {}, v => POST('/api/auth/tokens', v), { submitLabel: 'Create token' });
    if (r) {
      modal('Your new API token', `<p>Copy it now — for your security it won’t be shown again.</p><div class="code"><button class="btn small" id="cptok">Copy</button><pre>${esc(r.token)}</pre></div>
        <p class="muted small">Use it as <code>Authorization: Bearer ${esc(r.token.slice(0, 10))}…</code></p><div class="form-actions"><button class="btn primary" data-close>Done</button></div>`,
      { onOpen: m => { $('#cptok', m).onclick = () => copyText(r.token); } });
      reload();
    }
  };
  on(box, 'click', '[data-deltoken]', async (e, t) => { if (await confirmBox('Delete this token? Anything using it will stop working.')) { await DEL(`/api/auth/tokens/${t.dataset.deltoken}`).catch(fail); reload(); } });
}

async function sBooking(box) {
  box = fresh(box);
  const b = await GET('/api/booking');
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const url = `${location.origin}/book/${b.slug}`;
  box.innerHTML = `<section class="panel"><h2>Your booking page</h2><p class="muted">Let prospects pick a time for a call or demo. Each booking becomes a lead (or updates the existing one), adds a meeting to your tasks, and sends them a confirmation with a calendar invite. Times use your company’s time zone (${esc(b.timezone)}).</p>
    <form id="bform"><div class="grid-form">
      <label class="check span"><input type="checkbox" name="enabled" ${b.enabled ? 'checked' : ''}> Booking page is on</label>
      <div class="field"><label for="b_slug">Link name</label><input id="b_slug" name="slug" value="${esc(b.slug)}" required minlength="3" maxlength="40" pattern="[a-z0-9]+(-[a-z0-9]+)*" title="Lowercase letters, numbers and dashes"><small>${esc(location.origin)}/book/<b>${esc(b.slug)}</b></small></div>
      <div class="field"><label for="b_title">Meeting name</label><input id="b_title" name="title" value="${esc(b.title)}"></div>
      <div class="field"><label for="b_dur">Length (minutes)</label><input id="b_dur" name="duration" type="number" min="10" max="240" value="${b.duration}"></div>
      <div class="field"><label for="b_loc">Where</label><input id="b_loc" name="location" value="${esc(b.location)}"></div>
      <div class="field span"><label>Days</label><div class="checks">${DAYS.map((d, i) => `<label class="check"><input type="checkbox" name="days" value="${i}" ${b.days.includes(i) ? 'checked' : ''}> ${d}</label>`).join('')}</div></div>
      <div class="field"><label for="b_start">From</label><input id="b_start" name="start" type="time" value="${esc(b.start)}"></div>
      <div class="field"><label for="b_end">Until</label><input id="b_end" name="end" type="time" value="${esc(b.end)}"></div>
      <div class="field"><label for="b_buf">Break between meetings (minutes)</label><input id="b_buf" name="buffer" type="number" min="0" max="120" value="${b.buffer}"></div>
      <div class="field"><label for="b_notice">Minimum notice (hours)</label><input id="b_notice" name="notice_hours" type="number" min="0" value="${b.notice_hours}"></div>
      <div class="field"><label for="b_max">Bookable up to (days ahead)</label><input id="b_max" name="max_days" type="number" min="1" max="180" value="${b.max_days}"></div>
      <div class="field span"><label for="b_desc">Note shown on the page</label><textarea id="b_desc" name="description" rows="2">${esc(b.description)}</textarea></div>
    </div><div class="form-actions">${b.enabled ? `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener">Open my page</a>` : ''}<button class="btn primary">Save</button></div></form></section>
    ${b.enabled ? `<section class="panel"><h2>Share it</h2><p class="muted">Add the link to your email signature, WhatsApp and website, or embed the page:</p>
      <div class="code"><button class="btn small" data-cp="bk1">Copy</button><pre id="bk1">${esc(url)}</pre></div>
      <div class="code"><button class="btn small" data-cp="bk2">Copy</button><pre id="bk2">${esc(`<iframe src="${url}" style="width:100%;height:760px;border:0" title="Book a meeting"></iframe>`)}</pre></div></section>` : ''}`;
  on(box, 'click', '[data-cp]', (e, t) => copyText($('#' + t.dataset.cp, box).textContent));
  $('#bform', box).onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const body = { enabled: f.enabled.checked, slug: f.slug.value.trim().toLowerCase(), title: f.title.value, duration: +f.duration.value, location: f.location.value,
      days: $$('input[name=days]:checked', f).map(i => +i.value), start: f.start.value, end: f.end.value, buffer: +f.buffer.value, notice_hours: +f.notice_hours.value, max_days: +f.max_days.value, description: f.description.value };
    try { await PUT('/api/booking', body); toast('Booking page saved'); sBooking(box); } catch (err) { fail(err); }
  };
}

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
    <div class="field mt"><label for="bcolor">Brand colour</label><div class="row"><input type="color" id="bcolor" value="${esc(s.brand_color || '#3346b0')}"><input id="bcolorhex" value="${esc(s.brand_color || '')}" placeholder="#3346b0" maxlength="7" style="width:110px"><button class="btn" id="savecolor">Apply colour</button><button class="link-btn" id="resetcolor">Use default</button></div></div></section>`);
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
    <div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Two-step</th><th>Last sign-in</th><th></th></tr></thead><tbody>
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

const FORM_FIELDS = [
  { k: 'name', label: 'Form name', required: true, placeholder: 'e.g. Website signup' },
  { k: 'allowed_origins', label: 'Allowed websites', help: 'Comma-separated, e.g. https://www.example.com, https://example.com. Use * to allow any site (fine for testing).', default: '*' },
  { k: 'default_source', label: 'Lead source label', default: 'Website' },
  { k: 'assign_mode', label: 'Assign new leads', options: [{ value: 'round_robin', label: 'Round-robin between reps' }, { value: 'owner', label: 'Always to one person' }], default: 'round_robin' },
  { k: 'default_owner_id', label: 'That person', type: 'user', empty: '—' },
  { k: 'autoresponder_template_id', label: 'Instant auto-reply email', type: 'template', empty: 'Don’t send one' },
  { k: 'success_message', label: 'Thank-you message', placeholder: 'Thanks! We will be in touch shortly.' },
  { k: 'redirect_url', label: 'Redirect after submit (plain HTML forms)', placeholder: 'https://example.com/thank-you' },
  { k: 'consent_mode', label: 'Marketing consent', options: [{ value: 'none', label: 'Don’t ask' }, { value: 'checkbox', label: 'Show an optional consent checkbox' }, { value: 'required', label: 'Consent required to submit' }], default: 'none', help: 'Applies to the hosted form page. On your own forms, any checkbox named consent, agree or opt-in is recorded automatically.' },
  { k: 'consent_text', label: 'Consent wording', placeholder: 'Send me product updates and offers. I can unsubscribe any time.' },
  { k: 'hosted_fields', label: 'Fields on the shareable form page', default: 'name,email,phone,company,message', help: 'Choose from: name, first_name, last_name, email, phone, company, title, website, city, message' },
  { k: 'active', label: 'Status', type: 'checkbox', checkLabel: 'Accepting submissions', default: 1 },
];
async function sForms(box) {
  box = fresh(box);
  const { rows } = await GET('/api/forms');
  box.innerHTML = `<section class="panel"><div class="panel-head"><h2>Website forms</h2>${isAdmin() ? '<button class="btn primary" id="addform">Add form</button>' : ''}</div>
    <p class="muted">Every signup, contact or demo-request form on your website becomes a lead here automatically. Create one entry per form (or one for the whole site), then choose how to connect it.</p>
    ${rows.length ? `<div class="table-wrap"><table class="table"><thead><tr><th>Form</th><th>Leads</th><th>Last lead received</th><th>Assignment</th><th>Status</th><th></th></tr></thead><tbody>
      ${rows.map(f => `<tr><td class="strong">${esc(f.name)}<div class="sub">${esc(f.allowed_origins)}</div></td><td>${f.lead_count}</td><td>${f.last_lead_at ? ago(f.last_lead_at) : '<span class="muted">None yet — submit a test signup on your site</span>'}</td><td>${f.assign_mode === 'owner' ? esc(f.default_owner_name || '—') : 'Round-robin'}</td>
      <td>${f.active ? 'Live' : '<span class="muted">Paused</span>'}</td><td class="nowrap"><button class="btn small primary" data-connect="${f.id}">Connect to website</button> ${isAdmin() ? `<button class="link-btn" data-edit="${f.id}">Edit</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
    : emptyState('No website forms yet', 'Add a form to get a snippet for your website.', isAdmin() ? '' : '<p class="muted">Ask an admin to add one.</p>')}</section>`;
  if ($('#addform', box)) $('#addform', box).onclick = async () => {
    const r = await formModal('Add website form', FORM_FIELDS, {}, v => POST('/api/forms', v), { wide: true });
    if (r) { toast('Form added'); await sForms(box); connectForm(r); }
  };
  on(box, 'click', '[data-edit]', async (e, t) => {
    const f = rows.find(x => x.id === Number(t.dataset.edit));
    App.modalAction = async () => { closeModal(); if (await confirmBox(`Delete "${f.name}"? Websites using its key will stop sending leads. Existing leads are kept.`)) { await DEL(`/api/forms/${f.id}`).catch(fail); toast('Form deleted'); sForms(box); } };
    const r = await formModal(`Edit ${f.name}`, FORM_FIELDS, f, v => PUT(`/api/forms/${f.id}`, v), { wide: true, extraHtml: '<p><button type="button" class="link-btn danger" data-modal-action>Delete this form</button></p>' });
    if (r) { toast('Saved'); sForms(box); }
  });
  on(box, 'click', '[data-connect]', (e, t) => connectForm(rows.find(x => x.id === Number(t.dataset.connect))));
}

function connectForm(f) {
  const base = location.origin;
  const snippet = `<script src="${base}/embed/crm-capture.js"\n        data-crm="${base}"\n        data-key="${f.public_key}"\n        data-forms="auto" async></script>`;
  const htmlForm = `<form action="${base}/api/public/submit/${f.public_key}" method="POST">\n  <input name="name" placeholder="Your name" required>\n  <input name="email" type="email" placeholder="Work email" required>\n  <input name="phone" placeholder="Phone">\n  <input name="company" placeholder="Company">\n  <textarea name="message" placeholder="How can we help?"></textarea>\n  <input name="_gotcha" style="display:none" tabindex="-1" autocomplete="off">\n  <button type="submit">Sign up</button>\n</form>`;
  const curl = `curl -X POST ${base}/api/v1/leads \\\n  -H "X-CRM-Key: ${f.secret_key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"name":"Jane Doe","email":"jane@acme.com","phone":"+91 98xxxxxx","company":"Acme","utm_campaign":"launch"}'`;
  const node = `// In your signup handler, after creating the user account:\nawait fetch("${base}/api/v1/leads", {\n  method: "POST",\n  headers: { "Content-Type": "application/json", "X-CRM-Key": process.env.CRM_KEY },\n  body: JSON.stringify({ name: user.name, email: user.email, phone: user.phone, source: "Website signup" })\n}).catch(() => {}); // never block the signup if the CRM is unreachable`;
  const block = (id, code) => `<div class="code"><button class="btn small" data-copy="${id}">Copy</button><pre id="${id}">${esc(code)}</pre></div>`;
  modal(`Connect “${f.name}” to your website`, `
    <div class="tabs" role="tablist"><button class="tab on" data-ct="a">Existing forms (recommended)</button><button class="tab" data-ct="b">Plain HTML form</button><button class="tab" data-ct="c">From your server</button><button class="tab" data-ct="d">Shareable link</button></div>
    <div data-cp="a"><p>Paste this once into your website’s HTML, just before <code>&lt;/body&gt;</code> (or in your site builder’s “custom code” box). It listens to every form on the page that has an email field and sends a copy to the CRM — your existing signup keeps working exactly as before. Passwords and card fields are never sent.</p>
      ${block('c1', snippet)}<p class="muted small">To capture only specific forms, replace <code>auto</code> with a CSS selector such as <code>#signup-form, .newsletter</code>. For single-page apps or custom signups, call <code>CRM.capture({ email, name, phone })</code> from your own code. UTM tags, landing page and referrer are attached automatically. Login forms are skipped.</p><p class="muted small">To check it’s working: submit a test signup on your site — it appears under Leads within seconds, and “Last lead received” updates here. Add <code>data-debug</code> to the script tag to see the CRM’s answer in the browser console. Your site must use the CRM’s <b>https</b> address, and every version of your domain (with and without www) must be listed under Allowed websites.</p></div>
    <div data-cp="b" hidden><p>No JavaScript needed: point any form’s <code>action</code> here. Visitors see a thank-you page or get redirected to the URL set on this form.</p>${block('c2', htmlForm)}</div>
    <div data-cp="c" hidden><p>Most reliable for account signups: call the CRM from your backend after a user registers. Keep this secret key on the server only.</p>${block('c3', curl)}${block('c4', node)}
      <p class="muted small">Also works with Zapier, Make, n8n or Google Apps Script webhooks. Duplicate emails are merged into the existing lead.</p></div>
    <div data-cp="d" hidden><p>A ready-made form page hosted by your CRM. Share it in ads, social posts, WhatsApp or email signatures. Add <code>?utm_campaign=…</code> to track campaigns.</p>${block('c5', `${base}/f/${f.public_key}`)}<p><a class="btn" href="${base}/f/${f.public_key}" target="_blank" rel="noopener">Open the form</a></p></div>`, {
    wide: true,
    onOpen: m => {
      on(m, 'click', '[data-ct]', (e, t) => { $$('[data-ct]', m).forEach(b => b.classList.toggle('on', b === t)); $$('[data-cp]', m).forEach(p => { p.hidden = p.dataset.cp !== t.dataset.ct; }); });
      on(m, 'click', '[data-copy]', (e, t) => copyText($('#' + t.dataset.copy, m).textContent));
    },
  });
}

async function sPipeline(box) {
  box = fresh(box);
  const { rows } = await GET('/api/pipeline');
  let stages = rows.map(s => ({ ...s }));
  const draw = () => {
    box.innerHTML = `<section class="panel"><h2>Pipeline stages</h2><p class="muted">Stages appear as columns on the Pipeline board, in this order. Probability is used for the weighted forecast. You need one Won and one Lost stage. Deals in a removed stage move to the first stage.</p>
      <div class="table-wrap"><table class="table stages"><thead><tr><th>Order</th><th>Stage name</th><th>Win probability %</th><th>Type</th><th>Deals</th><th></th></tr></thead><tbody>
      ${stages.map((s, i) => `<tr data-i="${i}"><td class="nowrap"><button class="icon-btn" data-up="${i}" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button><button class="icon-btn" data-down="${i}" aria-label="Move down" ${i < stages.length - 1 ? '' : 'disabled'}>↓</button></td>
        <td><input data-k="name" value="${esc(s.name)}" aria-label="Stage name"></td><td><input data-k="probability" type="number" min="0" max="100" value="${s.probability}" aria-label="Probability"></td>
        <td><select data-k="kind" aria-label="Type">${['open', 'won', 'lost'].map(k => `<option value="${k}" ${s.kind === k ? 'selected' : ''}>${k === 'open' ? 'In progress' : cap(k)}</option>`).join('')}</select></td>
        <td>${s.deal_count || 0}</td><td><button class="icon-btn" data-rm="${i}" aria-label="Remove stage">✕</button></td></tr>`).join('')}</tbody></table></div>
      <div class="form-actions"><button class="btn" id="addstage">Add stage</button><button class="btn primary" id="savestages">Save pipeline</button></div></section>`;
  };
  draw();
  on(box, 'input', '[data-k]', (e, t) => { stages[t.closest('tr').dataset.i][t.dataset.k] = t.value; });
  on(box, 'change', 'select[data-k]', (e, t) => { stages[t.closest('tr').dataset.i].kind = t.value; });
  on(box, 'click', '[data-up]', (e, t) => { const i = +t.dataset.up; [stages[i - 1], stages[i]] = [stages[i], stages[i - 1]]; draw(); });
  on(box, 'click', '[data-down]', (e, t) => { const i = +t.dataset.down; [stages[i + 1], stages[i]] = [stages[i], stages[i + 1]]; draw(); });
  on(box, 'click', '[data-rm]', (e, t) => { stages.splice(+t.dataset.rm, 1); draw(); });
  on(box, 'click', '#addstage', () => { const at = stages.findIndex(s => s.kind !== 'open'); stages.splice(at < 0 ? stages.length : at, 0, { name: 'New stage', probability: 50, kind: 'open' }); draw(); });
  on(box, 'click', '#savestages', async () => { try { await PUT('/api/pipeline', { stages }); toast('Pipeline saved'); await refreshMeta(); sPipeline(box); } catch (err) { fail(err); } });
}

async function sEmail(box) {
  box = fresh(box);
  box.innerHTML = '';
  if (isAdmin()) {
    const s = await GET('/api/settings');
    const fields = [
      { k: 'email_provider', label: 'Send email through', options: [{ value: 'none', label: 'Don’t send (log on timeline only)' }, { value: 'smtp', label: 'SMTP — Gmail, Zoho, Outlook or any mail server' }, { value: 'brevo', label: 'Brevo API (free daily allowance)' }, { value: 'resend', label: 'Resend API (free monthly allowance)' }] },
      { k: 'email_from', label: 'From address', type: 'email', help: 'Must be an address your provider lets you send from.' }, { k: 'email_from_name', label: 'From name' },
      { k: 'smtp_host', label: 'SMTP server', placeholder: 'smtp.gmail.com' }, { k: 'smtp_port', label: 'SMTP port', type: 'number', help: '465 (SSL) or 587 (STARTTLS)' },
      { k: 'smtp_user', label: 'SMTP username' }, { k: 'smtp_pass', label: 'SMTP password / app password', type: 'password', help: 'For Gmail, create an App Password in your Google account security settings.' },
      { k: 'brevo_api_key', label: 'Brevo API key', type: 'password' }, { k: 'resend_api_key', label: 'Resend API key', type: 'password' },
    ];
    const wrap = document.createElement('div'); box.appendChild(wrap);
    const f = await settingsForm(wrap, 'Sending email', fields, s, '<p class="muted">Used for emails you send from a record, auto-replies to new website leads, automations and task reminders. Every email is also logged on the record’s timeline.</p>');
    const toggle = () => { const p = f.email_provider.value; $$('.field', f).forEach(d => { const k = d.querySelector('[name]')?.name || ''; d.hidden = (k.startsWith('smtp_') && p !== 'smtp') || (k === 'brevo_api_key' && p !== 'brevo') || (k === 'resend_api_key' && p !== 'resend') || ((k === 'email_from' || k === 'email_from_name') && p === 'none'); }); };
    f.email_provider.onchange = toggle; toggle();
    f.querySelector('.form-actions').insertAdjacentHTML('afterbegin', '<button type="button" class="btn" id="testmail">Send test email to me</button>');
    f.onsubmit = async e => { e.preventDefault(); try { await PUT('/api/settings', readForm(f, fields)); toast('Email settings saved'); App.settings.email_configured = (await GET('/api/auth/me')).settings.email_configured; } catch (err) { fail(err); } };
    $('#testmail', f).onclick = async () => { try { await PUT('/api/settings', readForm(f, fields)); const r = await POST('/api/email/test', {}); toast(`Test email sent to ${r.to}`); } catch (err) { fail(err); } };
  }
  const { rows } = await GET('/api/email_templates?limit=200&sort=name&dir=asc');
  box.insertAdjacentHTML('beforeend', `<section class="panel"><div class="panel-head"><h2>Email templates</h2><button class="btn primary" id="addtpl">New template</button></div>
    <p class="muted">Placeholders: {{first_name}}, {{full_name}}, {{company}}, {{email}}, {{user_name}}, {{user_phone}}, {{company_brand}}, {{deal_title}}, {{deal_value}}${cfDefs('leads').length ? ', and custom fields such as ' + cfDefs('leads').slice(0, 3).map(d => `{{${esc(d.key)}}}`).join(', ') : ''}.</p>
    <ul class="mini">${rows.map(t => `<li><span><b>${esc(t.name)}</b><span class="sub"> · ${esc(t.subject)}</span></span><button class="link-btn" data-tpl="${t.id}">Edit</button></li>`).join('')}</ul></section>`);
  const tf = [{ k: 'name', label: 'Template name', required: true, span: true }, { k: 'subject', label: 'Subject', required: true, span: true }, { k: 'body', label: 'Message', type: 'textarea', rows: 10, required: true, span: true }];
  $('#addtpl', box).onclick = async () => { if (await formModal('New template', tf, {}, v => POST('/api/email_templates', v), { wide: true })) { await refreshMeta(); sEmail(box); } };
  on(box, 'click', '[data-tpl]', async (e, t) => {
    const tpl = rows.find(x => x.id === Number(t.dataset.tpl));
    App.modalAction = async () => { closeModal(); if (await confirmBox('Delete this template?')) { await DEL(`/api/email_templates/${tpl.id}`).catch(fail); await refreshMeta(); sEmail(box); } };
    const r = await formModal('Edit template', tf, tpl, v => PUT(`/api/email_templates/${tpl.id}`, v), { wide: true, extraHtml: '<p><button type="button" class="link-btn danger" data-modal-action>Delete template</button></p>' });
    if (r) { await refreshMeta(); sEmail(box); }
  });
}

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

async function sNotify(box) {
  box = fresh(box);
  const s = await GET('/api/settings');
  const fields = [{ k: 'telegram_bot_token', label: 'Telegram bot token', type: 'password', help: 'Create a bot with @BotFather in Telegram — it’s free.' },
    { k: 'telegram_chat_id', label: 'Telegram chat ID', help: 'Your user ID or a group ID (add the bot to the group first).' }];
  const f = await settingsForm(box, 'Instant alerts on your phone', fields, s, '<p class="muted">Get a Telegram message the moment a new lead arrives or a deal is won. Automations can also send custom alerts.</p>');
  f.querySelector('.form-actions').insertAdjacentHTML('afterbegin', '<button type="button" class="btn" id="tgtest">Send test alert</button>');
  f.onsubmit = async e => { e.preventDefault(); try { await PUT('/api/settings', readForm(f, fields)); toast('Saved'); } catch (err) { fail(err); } };
  $('#tgtest', f).onclick = async () => { try { await PUT('/api/settings', readForm(f, fields)); await POST('/api/notify/test'); toast('Test alert sent'); } catch (err) { fail(err); } };

  const { rows } = await GET('/api/webhooks');
  box.insertAdjacentHTML('beforeend', `<section class="panel"><div class="panel-head"><h2>Webhooks</h2><button class="btn primary" id="addhook">Add webhook</button></div>
    <p class="muted">Send CRM events to Slack, Discord, Google Sheets (via Apps Script), Zapier, Make, n8n or your own systems. JSON webhooks are signed with an <code>X-CRM-Signature</code> HMAC header when you set a secret.</p>
    ${rows.length ? `<ul class="autos">${rows.map(h => `<li><div><b>${esc(h.name)}</b><div class="sub">${esc(h.format)} · ${esc(h.events)} · ${esc(h.last_status || 'not called yet')}</div></div><button class="link-btn" data-test="${h.id}">Test</button><button class="link-btn" data-edit="${h.id}">Edit</button></li>`).join('')}</ul>` : '<p class="muted">No webhooks yet.</p>'}</section>`);
  const hf = [{ k: 'name', label: 'Name', required: true }, { k: 'url', label: 'URL (https)', required: true, span: true },
    { k: 'format', label: 'Format', options: [{ value: 'json', label: 'JSON (full record)' }, { value: 'slack', label: 'Slack incoming webhook' }, { value: 'discord', label: 'Discord webhook' }], default: 'json' },
    { k: 'events', label: 'Events (comma-separated, or *)', default: 'lead.created', help: App.meta.events.join(', ') }, { k: 'secret', label: 'Signing secret (optional)' },
    { k: 'active', label: 'Status', type: 'checkbox', checkLabel: 'Active', default: 1 }];
  $('#addhook', box).onclick = async () => { if (await formModal('Add webhook', hf, {}, v => POST('/api/webhooks', v), { wide: true })) sNotify(box); };
  on(box, 'click', '[data-edit]', async (e, t) => {
    const h = rows.find(x => x.id === Number(t.dataset.edit));
    App.modalAction = async () => { closeModal(); if (await confirmBox('Delete this webhook?')) { await DEL(`/api/webhooks/${h.id}`).catch(fail); sNotify(box); } };
    if (await formModal('Edit webhook', hf, h, v => PUT(`/api/webhooks/${h.id}`, v), { wide: true, extraHtml: '<p><button type="button" class="link-btn danger" data-modal-action>Delete webhook</button></p>' })) sNotify(box);
  });
  on(box, 'click', '[data-test]', async (e, t) => { try { const r = await POST(`/api/webhooks/${t.dataset.test}/test`); toast(`Response: ${r.status}`); sNotify(box); } catch (err) { fail(err); } });
}

async function sPrivacy(box) {
  box = fresh(box);
  const [s, sup, { rows }] = await Promise.all([GET('/api/settings'), GET('/api/privacy/suppressions'), GET('/api/audit?limit=100')]);
  const fields = [
    { k: 'privacy_url', label: 'Your privacy policy link', placeholder: 'https://yourcompany.com/privacy', help: 'Shown on hosted forms.' },
    { k: 'retention_months', label: 'Delete unconverted leads after (months)', type: 'number', help: '0 keeps them forever. Leads with no activity for this long are deleted automatically, with their history.' },
    { k: 'email_tracking', label: 'Email tracking', type: 'checkbox', checkLabel: 'Track opens and clicks of emails sent from the CRM' },
    { k: 'email_footer', label: 'Email footer (company address, registration details)', type: 'textarea', rows: 3, span: true },
  ];
  const f = await settingsForm(box, 'Privacy', fields, s, `<p class="muted">Tools for India’s Digital Personal Data Protection Act 2023 (and GDPR): consent is recorded on each lead and contact; every marketing email carries an unsubscribe link; from any lead or contact page (⋯ menu) you can export a person’s data or erase it. ${sup.count} email address${sup.count === 1 ? ' is' : 'es are'} on your do-not-contact list.</p>`);
  f.onsubmit = async e => { e.preventDefault(); try { await PUT('/api/settings', readForm(f, fields)); toast('Saved'); } catch (err) { fail(err); } };
  box.insertAdjacentHTML('beforeend', `<section class="panel"><h2>Import and export</h2><p class="muted">Bring in data from spreadsheets or another CRM, or take everything out.</p>
      <div class="btn-grid">${['leads', 'contacts', 'companies', 'deals', 'products'].map(e => `<div><b>${cap(e)}</b><div><button class="btn small" data-imp="${e}">Import</button> <button class="btn small" data-exp="${e}">Export</button></div></div>`).join('')}</div>
      <div class="row mt"><button class="btn" id="exportall">Export everything (JSON)</button>${App.me.is_platform_admin ? '<button class="btn" id="backup">Download full database backup</button>' : ''}</div>
      ${App.me.is_platform_admin && s.db_path ? `<p class="muted small mt">The database file is <code>${esc(s.db_path)}</code>. Nightly backups are kept in the <code>backups</code> folder next to it.</p>` : ''}</section>
    <section class="panel"><h2>Activity log</h2><div class="table-wrap"><table class="table compact"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>IP</th></tr></thead><tbody>
      ${rows.map(a => `<tr><td>${dateTime(a.created_at)}</td><td>${esc(a.user_name || 'System')}</td><td>${esc(a.action.replace(/_/g, ' '))}</td><td>${esc(a.entity || '')}${a.entity_id ? ' #' + a.entity_id : ''}</td><td class="muted">${esc(a.ip || '')}</td></tr>`).join('')}</tbody></table></div></section>`);
  on(box, 'click', '[data-imp]', (e, t) => importCsv(t.dataset.imp, () => {}));
  on(box, 'click', '[data-exp]', (e, t) => download(`/api/${t.dataset.exp}/export.csv`));
  $('#exportall', box).onclick = () => download('/api/export/all');
  if ($('#backup', box)) $('#backup', box).onclick = () => download('/api/backup');
}
