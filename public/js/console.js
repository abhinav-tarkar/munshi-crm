'use strict';
/* Platform owner console: companies on this server, sign-ups, platform email and backups. */
async function renderConsole(tab, el) {
  el = fresh(el);
  const tabs = [['companies', 'Companies'], ['platform', 'Platform settings']];
  if (!tabs.some(t => t[0] === tab)) tab = 'companies';
  el.innerHTML = `<div class="page-head"><h1>Platform console</h1></div><div class="tabs page-tabs">${tabs.map(([k, l]) => `<a class="tab ${k === tab ? 'on' : ''}" href="#/console/${k}">${l}</a>`).join('')}</div><div id="cbody"></div>`;
  const box = $('#cbody', el);
  if (tab === 'companies') return consoleCompanies(box);
  return consolePlatform(box);
}

async function consoleCompanies(box) {
  const { rows, mode } = await GET('/api/platform/orgs');
  box.innerHTML = `${mode !== 'saas' ? '<div class="notice">This installation runs in <b>single-company mode</b>. To host many companies on one installation, start it with <code>CRM_MODE=saas</code>.</div>' : ''}
    <div class="kpis kpis-4"><div class="kpi"><span class="kpi-l">Companies</span><b>${rows.length}</b></div><div class="kpi"><span class="kpi-l">Active companies</span><b>${rows.filter(o => o.status === 'active').length}</b></div>
      <div class="kpi"><span class="kpi-l">Leads</span><b>${rows.reduce((a, o) => a + o.leads, 0).toLocaleString('en-IN')}</b></div><div class="kpi"><span class="kpi-l">Active users</span><b>${rows.reduce((a, o) => a + o.users, 0)}</b></div></div>
    <section class="panel"><div class="panel-head"><h2>Companies</h2>${mode === 'saas' ? '<button class="btn primary" id="addorg">Add company</button>' : ''}</div>
    <div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table"><thead><tr><th>Company</th><th>Users</th><th>Leads</th><th>Contacts</th><th>Deals</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead><tbody>
    ${rows.map(o => `<tr><td class="strong">${esc(o.name)}<div class="sub">${esc(o.admin_email || '')} · since ${esc(String(o.created_at).slice(0, 10))}</div></td>
      <td>${o.users}</td><td>${o.leads}</td><td>${o.contacts}</td><td>${o.deals}</td><td>${o.last_login ? ago(o.last_login) : '<span class="muted">Never</span>'}</td>
      <td>${o.status === 'active' ? 'Active' : pill('lost', { lost: 'Suspended' })}</td><td><button class="link-btn" data-org="${o.id}">Manage</button></td></tr>`).join('')}</tbody></table></div></section>`;
  if ($('#addorg', box)) $('#addorg', box).onclick = async () => {
    const r = await formModal('Add a company', [{ k: 'company', label: 'Company name', required: true }, { k: 'name', label: 'Admin’s name', required: true },
      { k: 'email', label: 'Admin’s email', type: 'email', required: true }], {}, v => POST('/api/platform/orgs', v), { submitLabel: 'Create and invite' });
    if (r) { showInviteLink(r.invite_link, r.emailed, 'The company is ready.'); consoleCompanies(box); }
  };
  on(box, 'click', '[data-org]', async (e, t) => {
    const o = rows.find(x => x.id === Number(t.dataset.org));
    App.modalAction = async () => {
      closeModal();
      const r = await formModal(`Delete ${o.name}`, [{ k: 'confirm', label: `Type ${o.slug} to confirm`, required: true }], {}, v => api('DELETE', `/api/platform/orgs/${o.id}`, v),
        { submitLabel: 'Delete company and all its data', extraHtml: '<p>This permanently deletes the company, its users and all of its leads, contacts, deals and history. Download a backup first if you might need it.</p>' });
      if (r) { toast('Company deleted'); consoleCompanies(box); }
    };
    const r = await formModal(`Manage ${o.name}`, [
      { k: 'name', label: 'Company name', required: true },
      { k: 'status', label: 'Access', options: [{ value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended (nobody can sign in)' }] },
      { k: 'notes', label: 'Private notes', type: 'textarea', rows: 3, span: true },
    ], { ...o }, v => PUT(`/api/platform/orgs/${o.id}`, v), { wide: true, extraHtml: o.id !== App.org.id ? '<p><button type="button" class="link-btn danger" data-modal-action>Delete this company…</button></p>' : '' });
    if (r) { toast('Saved'); consoleCompanies(box); }
  });
}

async function consolePlatform(box) {
  const s = await GET('/api/platform/settings');
  const fields = [
    { k: 'platform_name', label: 'Product name', help: 'Shown on the sign-in page, emails and the API docs.' },
    { k: 'signup_open', label: 'Sign-ups', type: 'checkbox', checkLabel: 'Let new companies sign up', help: 'Multi-company mode only.' },
    { k: 'backup_keep_days', label: 'Keep nightly backups for (days)', type: 'number' },
    { k: 'email_provider', label: 'Platform email (invites, password resets)', options: [{ value: 'none', label: 'Not set up' }, { value: 'smtp', label: 'SMTP (Gmail, Zoho, any mail server)' }, { value: 'brevo', label: 'Brevo API' }, { value: 'resend', label: 'Resend API' }] },
    { k: 'email_from', label: 'From address', type: 'email' }, { k: 'email_from_name', label: 'From name' },
    { k: 'smtp_host', label: 'SMTP server' }, { k: 'smtp_port', label: 'SMTP port', type: 'number' }, { k: 'smtp_user', label: 'SMTP username' }, { k: 'smtp_pass', label: 'SMTP password', type: 'password' },
    { k: 'brevo_api_key', label: 'Brevo API key', type: 'password' }, { k: 'resend_api_key', label: 'Resend API key', type: 'password' },
  ];
  box.innerHTML = `<section class="panel"><h2>Platform settings</h2><p class="muted">Platform email is used for system messages (invitations, password resets, reminders) for any company that hasn’t set up its own email.</p>
    <form id="pform">${await formHtml(fields, s)}<div class="form-actions"><button type="button" class="btn" id="ptest">Send test email to me</button><button class="btn primary">Save</button></div></form></section>
    <section class="panel"><h2>Backups</h2><p class="muted">A full copy of the database is saved every night to <code>${esc(s.backup_dir)}</code>. Copy that folder somewhere safe (another disk, Google Drive) — together with the <code>.app-secret</code> file in your data folder.</p>
      ${s.backups.length ? `<ul class="mini">${s.backups.map(b => `<li><span>${esc(b)}</span></li>`).join('')}</ul>` : '<p class="muted">The first nightly backup runs shortly after the server starts.</p>'}
      <button class="btn" id="dlbackup">Download a backup now</button></section>`;
  const f = $('#pform', box);
  const toggle = () => { const p = f.email_provider.value; $$('.field', f).forEach(d => { const k = (d.querySelector('[name]') || {}).name || ''; d.hidden = (k.startsWith('smtp_') && p !== 'smtp') || (k === 'brevo_api_key' && p !== 'brevo') || (k === 'resend_api_key' && p !== 'resend') || (/^email_from/.test(k) && p === 'none'); }); };
  f.email_provider.onchange = toggle; toggle();
  f.onsubmit = async e => { e.preventDefault(); try { await PUT('/api/platform/settings', readForm(f, fields)); toast('Platform settings saved'); } catch (err) { fail(err); } };
  $('#ptest', box).onclick = async () => { try { await PUT('/api/platform/settings', readForm(f, fields)); const r = await POST('/api/platform/email/test'); toast(`Test email sent to ${r.to}`); } catch (err) { fail(err); } };
  $('#dlbackup', box).onclick = () => download('/api/backup');
}

function showInviteLink(link, emailed, lead = '') {
  modal('Invitation', `<p>${esc(lead)} ${emailed ? 'We emailed them an invitation.' : 'Email isn’t set up, so send them this link yourself (WhatsApp, email…).'} The link works once and expires in 7 days.</p>
    <div class="code"><button class="btn small" id="cpinv">Copy</button><pre>${esc(link)}</pre></div><div class="form-actions"><button class="btn primary" data-close>Done</button></div>`,
  { onOpen: m => { $('#cpinv', m).onclick = () => copyText(link); } });
}
