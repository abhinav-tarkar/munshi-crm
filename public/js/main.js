'use strict';
/* App shell: sign-in, sign-up, two-step codes, invitations & password reset, navigation, search, notifications, router. */
const NAV = [
  ['dashboard', 'Home', '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>'],
  ['leads', 'Leads', '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6"/><path d="M19 8v6M16 11h6"/>'],
  ['deals', 'Pipeline', '<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="11" rx="1"/><rect x="17" y="4" width="4" height="7" rx="1"/>'],
  ['contacts', 'Contacts', '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>'],
  ['companies', 'Companies', '<path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M8 8h3M8 12h3M8 16h3"/>'],
  ['tasks', 'Tasks', '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11"/>'],
  ['sequences', 'Sequences', '<path d="M4 6h10M4 12h7M4 18h4"/><path d="M15 15l3 3 4-6"/>'],
  ['quotes', 'Quotes', '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/>'],
  ['reports', 'Reports', '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'],
  ['settings', 'Settings', '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'],
];
const CONSOLE_ICON = '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>';
const BELL_ICON = '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>';
const icon = (p, s = 18) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;

async function refreshMeta() { App.meta = await GET('/api/meta'); }

async function boot(silent) {
  try {
    const me = await api('GET', '/api/auth/me', undefined, { allow401: true });
    App.me = me.user; App.org = me.org; App.settings = me.settings; App.mode = me.mode; App.usage = me.usage; App.mustSetup2fa = me.must_setup_2fa;
    if (!App.mustSetup2fa) await refreshMeta(); else App.meta = { ...App.meta, users: [], stages: [], templates: [], sequences: [], custom_fields: [] };
    applyBranding();
    if (!silent || !$('#main')) renderShell(); else updateShellBits();
    route();
  } catch (e) {
    if (e.status === 401) showAuth(); else { document.body.innerHTML = `<p style="padding:24px">Could not reach the CRM server: ${esc(e.message)}</p>`; }
  }
}

// ---------------- Sign-in, sign-up, 2FA, invitations, password reset ----------------
let authStatus = null;
async function showAuth(view) {
  authStatus = authStatus || await fetch('/api/auth/status').then(r => r.json()).catch(() => ({}));
  const st = authStatus;
  const hash = location.hash;
  const tok = hash.match(/^#\/(invite|reset)\/([\w-]+)/);
  if (tok) return showTokenPage(tok[1], tok[2]);
  view = view || (st.needsSetup ? 'setup' : hash.startsWith('#/signup') && st.signupOpen ? 'signup' : 'login');
  if (st.color) document.documentElement.style.setProperty('--primary', st.color);
  const brandMark = st.logo ? `<img class="auth-logo" src="${esc(st.logo)}" alt="${esc(st.brand)}">` : '<div class="brandmark" aria-hidden="true"><i></i><i></i><i></i></div>';
  const titles = { setup: 'Set up your CRM', login: `Sign in to ${esc(st.brand || 'your CRM')}`, signup: 'Create your free account', forgot: 'Reset your password' };
  const intro = { setup: 'Create the owner account. You can invite your team afterwards.', login: 'Welcome back.', signup: `Create your company’s ${esc(st.brand || 'CRM')} account — no card needed.`, forgot: 'Enter your email and we’ll send you a link to choose a new password.' };
  const fields = {
    setup: '<label for="a_c">Company name</label><input id="a_c" name="company_brand" required autocomplete="organization"><label for="a_n">Your name</label><input id="a_n" name="name" required autocomplete="name">',
    signup: '<label for="a_c">Company name</label><input id="a_c" name="company" required autocomplete="organization"><label for="a_n">Your name</label><input id="a_n" name="name" required autocomplete="name">',
    login: '', forgot: '',
  }[view];
  const pw = view === 'forgot' ? '' : `<label for="a_p">Password${view !== 'login' ? ' (10+ characters)' : ''}</label><input id="a_p" name="password" type="password" required minlength="${view === 'login' ? 1 : 10}" autocomplete="${view === 'login' ? 'current-password' : 'new-password'}">`;
  const links = view === 'login' ? `<div class="auth-links">${st.canReset ? '<a href="#" data-view="forgot">Forgot password?</a>' : ''}${st.signupOpen ? '<a href="#/signup" data-view="signup">Create an account</a>' : ''}</div>`
    : view === 'setup' ? '' : '<div class="auth-links"><a href="#" data-view="login">Back to sign in</a></div>';
  authFrame(`${brandMark}<h1>${titles[view]}</h1><p class="muted">${intro[view]}</p>
    <form id="auth">${fields}<label for="a_e">${view === 'signup' ? 'Work email' : 'Email'}</label><input id="a_e" name="email" type="email" required autocomplete="email">${pw}
    <p class="form-error" hidden></p><button class="btn primary big">${{ setup: 'Create account', login: 'Sign in', signup: 'Create account', forgot: 'Send reset link' }[view]}</button></form>${links}`);
  on($('.auth-card'), 'click', '[data-view]', (e, t) => { e.preventDefault(); if (t.dataset.view === 'signup') history.replaceState(null, '', '#/signup'); else if (location.hash.startsWith('#/signup')) history.replaceState(null, '', '#/'); showAuth(t.dataset.view); });
  $('#auth').onsubmit = async e => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('button'); btn.disabled = true;
    const body = Object.fromEntries(new FormData(f));
    try {
      if (view === 'forgot') {
        await api('POST', '/api/auth/forgot', body, { allow401: true });
        authFrame(`${brandMark}<h1>Check your email</h1><p class="muted">If an account exists for ${esc(body.email)}, a reset link is on its way. It works for 2 hours.</p><div class="auth-links"><a href="#" id="back">Back to sign in</a></div>`);
        $('#back').onclick = e2 => { e2.preventDefault(); showAuth('login'); };
        return;
      }
      const r = await api('POST', { setup: '/api/auth/setup', login: '/api/auth/login', signup: '/api/auth/signup' }[view], body, { allow401: true });
      if (r.need_2fa) return showTwoFactor(r.ticket, brandMark);
      authStatus = null; if (view === 'signup') history.replaceState(null, '', '#/dashboard');
      document.body.className = ''; boot();
    } catch (err) { const p = $('.form-error', f); p.hidden = false; p.textContent = err.message; btn.disabled = false; }
  };
}
function authFrame(inner) {
  document.body.className = 'auth-page';
  document.body.innerHTML = `<main class="auth"><div class="auth-card">${inner}</div></main><div id="toasts"></div>`;
  const first = $('.auth-card input'); if (first) first.focus();
}
function showTwoFactor(ticket, brandMark) {
  authFrame(`${brandMark}<h1>Enter your code</h1><p class="muted">Open your authenticator app and enter the 6-digit code. Lost your phone? Enter one of your recovery codes.</p>
    <form id="tfa"><label for="a_code">Code</label><input id="a_code" name="code" required autocomplete="one-time-code" inputmode="numeric" class="code-input" maxlength="12"><p class="form-error" hidden></p><button class="btn primary big">Verify</button></form>`);
  $('#tfa').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/auth/2fa/verify', { ticket, code: e.target.code.value }, { allow401: true }); document.body.className = ''; authStatus = null; boot(); }
    catch (err) { const p = $('.form-error'); p.hidden = false; p.textContent = err.message; if (/expired/.test(err.message)) setTimeout(() => showAuth('login'), 1500); }
  };
}
async function showTokenPage(kind, token) {
  const brandMark = '<div class="brandmark" aria-hidden="true"><i></i><i></i><i></i></div>';
  let info;
  try { info = await api('GET', `/api/auth/token/${token}`, undefined, { allow401: true }); }
  catch (e) { authFrame(`${brandMark}<h1>This link has expired</h1><p class="muted">${esc(e.message)}. Ask your admin for a new invitation, or use “Forgot password” on the sign-in page.</p><div class="auth-links"><a href="#/">Go to sign in</a></div>`); return; }
  authFrame(`${brandMark}<h1>${info.kind === 'invite' ? `Join ${esc(info.org)}` : 'Choose a new password'}</h1><p class="muted">${info.kind === 'invite' ? `Hi ${esc(info.name)} — set a password to finish creating your account (${esc(info.email)}).` : `For ${esc(info.email)}.`}</p>
    <form id="tok"><label for="a_p">New password (10+ characters)</label><input id="a_p" name="password" type="password" minlength="10" required autocomplete="new-password">
    <label for="a_p2">Type it again</label><input id="a_p2" type="password" minlength="10" required autocomplete="new-password"><p class="form-error" hidden></p><button class="btn primary big">${info.kind === 'invite' ? 'Create my account' : 'Save new password'}</button></form>`);
  $('#tok').onsubmit = async e => {
    e.preventDefault();
    const p = $('.form-error');
    if (e.target.password.value !== $('#a_p2').value) { p.hidden = false; p.textContent = 'The two passwords don’t match.'; return; }
    try {
      const r = await api('POST', `/api/auth/token/${token}`, { password: e.target.password.value }, { allow401: true });
      history.replaceState(null, '', '#/dashboard');
      if (r.need_2fa) return showTwoFactor(r.ticket, brandMark);
      document.body.className = ''; authStatus = null; boot();
    } catch (err) { p.hidden = false; p.textContent = err.message; }
  };
}
function showLogin() { showAuth(); }

// ---------------- Shell ----------------
function renderShell() {
  document.body.className = '';
  const nav = [...NAV]; if (App.me.is_platform_admin) nav.splice(nav.length - 1, 0, ['console', 'Platform', CONSOLE_ICON]);
  document.body.innerHTML = `
  <a class="skip" href="#main">Skip to content</a>
  <aside class="side" id="side"><div class="brand" id="brand"></div>
    <nav>${nav.map(([k, l, p]) => `<a href="#/${k}" data-nav="${k}">${icon(p)}<span>${l}</span></a>`).join('')}</nav>
    <div class="me"><div class="avatar sm">${esc(initials(App.me.name))}</div><div><b>${esc(App.me.name)}</b><span>${esc(App.org.name)}</span></div><button class="icon-btn" id="logout" title="Sign out" aria-label="Sign out">${icon('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4"/>')}</button></div></aside>
  <div class="mainwrap"><div id="banner"></div><header class="top"><button class="icon-btn menu" id="menu" aria-label="Menu">☰</button>
    <div class="search"><input type="search" id="gsearch" placeholder="Search people, companies, deals…" autocomplete="off" aria-label="Search"><div class="sresults" id="sres" hidden></div></div>
    <div class="bell"><button class="icon-btn" id="bell" aria-label="Notifications">${icon(BELL_ICON, 20)}<span class="badge" id="badge" hidden></span></button><div class="bellmenu" id="bellmenu" hidden></div></div>
    <div class="quick"><button class="btn primary" id="quick">New</button><div class="qmenu" id="qmenu" hidden>
      <button data-q="leads">Lead</button><button data-q="deals">Deal</button><button data-q="contacts">Contact</button><button data-q="companies">Company</button><button data-q="tasks">Task</button></div></div></header>
    <main id="main" tabindex="-1"></main></div><div id="toasts"></div>`;
  updateShellBits();
  $('#logout').onclick = async () => { await POST('/api/auth/logout').catch(() => {}); App.me = null; clearInterval(App._poll); authStatus = null; history.replaceState(null, '', '#/'); showAuth('login'); };
  $('#menu').onclick = () => $('#side').classList.toggle('open');
  $('#quick').onclick = e => { e.stopPropagation(); $('#qmenu').hidden = !$('#qmenu').hidden; $('#bellmenu').hidden = true; };
  on($('#qmenu'), 'click', '[data-q]', async (e, t) => {
    const ent = t.dataset.q;
    if (ent === 'tasks') return editTask(null, () => route());
    const s = await formModal(`New ${LISTS[ent] ? LISTS[ent].singular : 'deal'}`, fieldsFor(ent), { owner_id: App.me.id }, v => POST(`/api/${ent}`, v), { wide: true });
    if (s) { toast('Created'); location.hash = `#/${ent}/${s.id}`; }
  });
  const gs = $('#gsearch'), res = $('#sres');
  gs.addEventListener('input', debounce(async () => {
    const term = gs.value.trim();
    if (term.length < 2) { res.hidden = true; return; }
    const { results } = await GET(`/api/search?q=${encodeURIComponent(term)}`);
    res.innerHTML = results.length ? results.map(r => `<a href="#/${TYPE_PATH[r.type]}/${r.id}"><span class="stype">${cap(r.type)}</span>${esc(r.label)}</a>`).join('') : '<p class="muted">No matches</p>';
    res.hidden = false;
  }, 200));
  gs.addEventListener('click', e => e.stopPropagation());
  gs.addEventListener('keydown', e => { if (e.key === 'Enter') { const a = $('a', res); if (a) { location.hash = a.getAttribute('href'); res.hidden = true; gs.value = ''; } } });
  on(res, 'click', 'a', () => { res.hidden = true; gs.value = ''; });
  // Notifications
  $('#bell').onclick = async e => { e.stopPropagation(); const m = $('#bellmenu'); m.hidden = !m.hidden; $('#qmenu').hidden = true; if (!m.hidden) await loadNotifications(true); };
  $('#bellmenu').addEventListener('click', e => e.stopPropagation());
  on($('#bellmenu'), 'click', '[data-readall]', async () => { await POST('/api/notifications/read'); loadNotifications(true); });
  on($('#bellmenu'), 'click', 'a[data-n]', (e, t) => { POST('/api/notifications/read', { id: Number(t.dataset.n) }).then(() => loadNotifications(false)).catch(() => {}); $('#bellmenu').hidden = true; });
  clearInterval(App._poll); App._poll = setInterval(() => { if (App.me && !document.hidden) loadNotifications(false); }, 60000);
  loadNotifications(false);
  if (App._shellBound) return; // document-level listeners only once per page load
  App._shellBound = true;
  document.addEventListener('click', () => { for (const id of ['qmenu', 'sres', 'bellmenu']) { const m = $('#' + id); if (m) m.hidden = true; } });
  document.addEventListener('keydown', e => { const g = $('#gsearch'); if (g && e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); g.focus(); } });
}
function updateShellBits() {
  const brand = $('#brand');
  if (brand) brand.innerHTML = App.settings.brand_logo ? `<img src="${esc(App.settings.brand_logo)}" alt="${esc(App.settings.company_brand)}">` : `<div class="brandmark" aria-hidden="true"><i></i><i></i><i></i></div><span>${esc(App.settings.company_brand || 'CRM')}</span>`;
  const b = $('#banner'); if (!b) return;
  let msg = '';
  if (App.mustSetup2fa) msg = '<b>Your company requires two-step sign-in.</b> <a href="#/settings/security">Turn it on now</a> to keep using the CRM.';
  b.innerHTML = msg ? `<div class="banner">${msg}</div>` : '';
}
async function loadNotifications(render) {
  try {
    const d = await GET('/api/notifications');
    const badge = $('#badge'); if (!badge) return;
    badge.hidden = !d.unread; badge.textContent = d.unread > 9 ? '9+' : d.unread;
    if (render) $('#bellmenu').innerHTML = `<div class="bm-head"><b>Notifications</b>${d.unread ? '<button class="link-btn" data-readall>Mark all read</button>' : ''}</div>
      ${d.rows.length ? d.rows.map(n => `<a ${n.link ? `href="${esc(n.link)}"` : ''} data-n="${n.id}" class="${n.read_at ? '' : 'unread'}"><b>${esc(n.title)}</b>${n.body ? `<span>${esc(n.body)}</span>` : ''}<small>${ago(n.created_at)}</small></a>`).join('') : '<p class="muted">Nothing yet. New leads assigned to you, bookings, quote responses and reminders show up here.</p>'}`;
  } catch {}
}

let routeSeq = 0;
async function route() {
  if (!App.me || !$('#main')) return;
  const seq = ++routeSeq;
  let raw = location.hash.replace(/^#\/?/, '') || 'dashboard';
  if (/^(invite|reset|signup)/.test(raw)) { history.replaceState(null, '', '#/dashboard'); raw = 'dashboard'; }
  if (App.mustSetup2fa && !raw.startsWith('settings/security')) { history.replaceState(null, '', '#/settings/security'); raw = 'settings/security'; }
  const [pathPart, qs] = raw.split('?');
  const [section, id] = pathPart.split('/');
  const query = new URLSearchParams(qs || '');
  $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === section));
  $('#side').classList.remove('open');
  closeModal();
  const el = fresh($('#main'));
  el.innerHTML = '<div class="loading" aria-live="polite">Loading…</div>';
  try {
    const typeOf = { leads: 'lead', contacts: 'contact', companies: 'company', deals: 'deal' };
    if (section === 'dashboard') await renderDashboard(el);
    else if (section === 'deals' && !id) await renderDeals(el);
    else if (typeOf[section] && id) await renderDetail(typeOf[section], Number(id), el);
    else if (LISTS[section]) await renderList(section, el);
    else if (section === 'quotes' && id) await renderQuoteEditor(id, el, query);
    else if (section === 'quotes') await renderQuotes(el);
    else if (section === 'sequences' && id) await renderSequence(id, el);
    else if (section === 'sequences') await renderSequences(el);
    else if (section === 'reports') await renderReports(el);
    else if (section === 'console' && App.me.is_platform_admin) await renderConsole(id || 'companies', el);
    else if (section === 'settings') await renderSettings(id || 'profile', el);
    else el.innerHTML = emptyState('Page not found', 'That link doesn’t lead anywhere.', '<a class="btn" href="#/dashboard">Go home</a>');
  } catch (e) {
    if (seq !== routeSeq) return;
    const m = $('#main');
    if (m) m.innerHTML = emptyState(e.status === 404 ? 'Not found' : 'Something went wrong', e.status === 404 ? 'This record may have been deleted, or you don’t have access to it.' : e.message, '<a class="btn" href="#/dashboard">Go home</a>');
  }
  const m = $('#main'); if (m && seq === routeSeq) m.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => { if (App.me) route(); else showAuth(); });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
