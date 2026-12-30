'use strict';
/* Settings: email, alerts and webhooks. */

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
