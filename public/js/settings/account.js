'use strict';
/* Settings: profile, security and booking page. */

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
