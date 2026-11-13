/*!
 * CRM website capture — turns signups on your site into CRM leads.
 * <script src="https://YOUR-CRM/embed/crm-capture.js" data-crm="https://YOUR-CRM" data-key="pk_..." data-forms="auto" async></script>
 *  data-forms="auto"       → every form that has an email field (default)
 *  data-forms="#signup, .newsletter" → only forms matching these CSS selectors
 *  <form data-crm-ignore>  → never capture this form;  <form data-crm-capture> → always capture it
 *  Login forms are skipped automatically. Fields are recognised by name, autocomplete, type, label or placeholder.
 *  window.CRM.capture({ email, name, phone, company, ... }) → send a lead from your own code (SPAs, popups, custom signups)
 * It never blocks or changes your form; passwords, card numbers and file inputs are never sent.
 */
(function () {
  'use strict';
  var script = document.currentScript || document.querySelector('script[data-key][src*="crm-capture"]');
  if (!script) return;
  var KEY = script.getAttribute('data-key');
  var BASE = (script.getAttribute('data-crm') || script.src.replace(/\/embed\/crm-capture\.js.*$/, '')).replace(/\/$/, '');
  var SELECTOR = script.getAttribute('data-forms') || 'auto';
  var DEBUG = script.hasAttribute('data-debug');
  var ENDPOINT = BASE + '/api/public/submit/' + encodeURIComponent(KEY);
  var SENSITIVE = /pass(word|wd|code)?|pwd|secret|token|card|cvv|cvc|ssn|aadhaar|captcha|csrf|nonce|(^|_)otp($|_)|(^|_)pin($|_)/i;
  var STORE = 'crm_attribution';
  function log() { if (DEBUG && window.console) console.log.apply(console, ['[CRM]'].concat([].slice.call(arguments))); }

  // First-touch attribution, remembered for 30 days.
  function attribution() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) {}
    if (saved && saved.t > Date.now() - 30 * 864e5) return saved;
    var p = new URLSearchParams(location.search), a = { t: Date.now(), landing_page: location.href.slice(0, 500), referrer: document.referrer.slice(0, 500) };
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].forEach(function (k) { if (p.get(k)) a[k] = p.get(k); });
    if (!a.utm_source && p.get('gclid')) { a.utm_source = 'google'; a.utm_medium = 'cpc'; }
    if (!a.utm_source && p.get('fbclid')) { a.utm_source = 'facebook'; a.utm_medium = 'paid_social'; }
    try { localStorage.setItem(STORE, JSON.stringify(a)); } catch (e) {}
    return a;
  }
  var ATTR = attribution();
  // A fresh campaign click overrides older attribution.
  if (new URLSearchParams(location.search).get('utm_campaign') && ATTR.utm_campaign !== new URLSearchParams(location.search).get('utm_campaign')) {
    try { localStorage.removeItem(STORE); } catch (e) {} ATTR = attribution();
  }

  function send(data) {
    var payload = {};
    for (var k in ATTR) if (k !== 't') payload[k] = ATTR[k];
    payload._page = location.href.slice(0, 500);
    for (var j in data) payload[j] = data[j];
    if (!payload.landing_page) payload.landing_page = location.href;
    var body = JSON.stringify(payload);
    log('sending', payload);
    // text/plain avoids a CORS preflight, so the request survives page navigation after submit.
    // In debug mode use fetch so the CRM's answer (accepted / blocked website / bad key) is shown in the console.
    if (!DEBUG && navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'text/plain' }))) return Promise.resolve({ ok: true, beacon: true });
    return fetch(ENDPOINT, { method: 'POST', body: body, headers: { 'Content-Type': 'text/plain' }, keepalive: true, mode: 'cors', credentials: 'omit' })
      .then(function (r) { return r.json(); })
      .then(function (res) { log(res && res.ok ? 'CRM accepted the lead' : 'CRM rejected the lead:', res); return res; })
      .catch(function (e) { log('could not reach the CRM (check data-crm, HTTPS and your site\'s Content-Security-Policy):', e); return { ok: false }; });
  }

  // Work out what a field means even when the site builder gives it a meaningless name
  // (Gravity "input_3", Elementor "form_fields[field_ab12]", Wix ids, Webflow "Email-2"...).
  var AC_MAP = { email: 'email', tel: 'phone', 'tel-national': 'phone', name: 'name', 'given-name': 'first_name', 'family-name': 'last_name',
    organization: 'company', 'organization-title': 'title', url: 'website', 'address-level2': 'city', country: 'country', 'country-name': 'country' };
  var HINTS = [
    ['email', /e-?mail/], ['phone', /phone|mobile|\btel\b|telephone|whats ?app|contact (no|number)|cell/],
    ['first_name', /first ?name|given ?name|\bfname\b|forename/], ['last_name', /last ?name|surname|family ?name|\blname\b/],
    ['company', /company|organi[sz]ation|business name|\bfirm\b|\bbrand\b/], ['title', /job ?title|designation|\bposition\b|\brole\b/],
    ['website', /website|\burl\b|domain/], ['message', /message|comment|enquiry|inquiry|requirement|question|how can we help|tell us|details/],
    ['city', /\bcity\b|\btown\b/], ['country', /\bcountry\b/], ['name', /^(your |full |contact )?name$|\bfull ?name\b|\byour ?name\b/]
  ];
  function clean(s) {
    s = String(s || '');
    var m = s.match(/\[([^\]]+)\]$/); if (m) s = m[1];              // form_fields[email] → email
    return s.replace(/[-_ ]?\d+$/, '').replace(/[_\-.]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  }
  function labelOf(el) {
    var t = '';
    try { if (el.id) { var l = document.querySelector('label[for="' + (window.CSS && CSS.escape ? CSS.escape(el.id) : el.id) + '"]'); if (l) t = l.textContent; } } catch (e) {}
    if (!t && el.closest) { var p = el.closest('label'); if (p) t = p.textContent; }
    t = t || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('data-name') || '';
    return t.replace(/[*:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  }
  function meaning(el, name, label) {
    var ac = (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).pop();
    if (AC_MAP[ac]) return AC_MAP[ac];
    var type = (el.type || '').toLowerCase();
    if (type === 'email') return 'email';
    if (type === 'tel') return 'phone';
    var cands = [clean(name), label.toLowerCase()];
    for (var c = 0; c < cands.length; c++) {
      if (!cands[c] || /user ?name|login/.test(cands[c])) continue;
      for (var h = 0; h < HINTS.length; h++) if (HINTS[h][1].test(cands[c])) return HINTS[h][0];
    }
    return null;
  }
  // Login forms must never become leads.
  function isLogin(form) {
    var pw = form.querySelectorAll('input[type=password]');
    if (!pw.length) return false;
    if (form.querySelector('input[autocomplete~="current-password"]')) return true;
    if (form.querySelector('input[autocomplete~="new-password"]') || pw.length > 1) return false;
    var text = [form.id, form.className, form.getAttribute('action'), form.getAttribute('name')].join(' ');
    var btns = form.querySelectorAll('button, input[type=submit]');
    for (var i = 0; i < btns.length; i++) text += ' ' + (btns[i].textContent || btns[i].value || '');
    return /log ?in|sign ?in/i.test(text) && !/sign ?up|register|create|join|trial|get started|subscribe/i.test(text);
  }

  function collect(form) {
    var data = {}, hasContact = false;
    var els = form.elements;
    for (var i = 0; i < els.length; i++) {
      var el = els[i], name = el.name || el.id;
      if (!name || el.disabled) continue;
      var type = (el.type || '').toLowerCase(), ac = (el.getAttribute('autocomplete') || '').toLowerCase();
      if (type === 'password' || type === 'file' || type === 'submit' || type === 'button' || type === 'reset' || type === 'image') continue;
      if (/^cc-|one-time-code|new-password|current-password/.test(ac) || SENSITIVE.test(name)) continue;
      if ((type === 'checkbox' || type === 'radio') && !el.checked) continue;
      var v = el.value;
      if (v === undefined || v === null || String(v).trim() === '') continue;
      v = String(v).trim().slice(0, 5000);
      if (name === '_gotcha' || name === '_hp') { data._gotcha = v; continue; }
      if (type === 'hidden') { if (v.length <= 100 && /^utm_|source|campaign|plan|product|gclid/i.test(name)) data[name] = v; continue; } // skip builder tokens
      var label = labelOf(el), key = (type === 'checkbox' || type === 'radio') ? null : meaning(el, name, label);
      if (key && data[key] !== undefined) key = null;            // two "phone" fields? keep the second under its label
      if (!key) key = SENSITIVE.test(label) ? null : (label || name);
      if (!key) continue;
      if (data[key] !== undefined) data[key] += ', ' + v; else data[key] = v;
      if (key === 'email' || key === 'phone') hasContact = true;
    }
    if (!hasContact) for (var k in data) if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data[k])) { data.email = data[k]; if (k !== 'email') delete data[k]; hasContact = true; break; }
    return hasContact ? data : null;
  }

  function matches(form) {
    if (!form || form.hasAttribute('data-crm-ignore')) return false;
    if (form.action && form.action.indexOf(ENDPOINT) === 0) return false; // already posts to the CRM directly
    if (form.hasAttribute('data-crm-capture')) return true;
    if (isLogin(form)) return false;
    if (SELECTOR === 'auto') return !!form.querySelector('input[type=email], input[type=tel], input[name*=mail i], input[placeholder*=mail i], input[autocomplete~=email], input[name*=phone i], input[name*=mobile i]');
    try { return form.matches(SELECTOR); } catch (e) { return false; }
  }

  var recent = typeof WeakMap === 'function' ? new WeakMap() : null;
  document.addEventListener('submit', function (e) {
    var form = e.target;
    if (!matches(form)) return;
    if (recent) { var last = recent.get(form); if (last && Date.now() - last < 3000) return; recent.set(form, Date.now()); }
    var data = collect(form);
    if (!data) { log('skipped: no email or phone in form'); return; }
    data._form = (form.getAttribute('name') || form.id || form.getAttribute('aria-label') || '').slice(0, 80);
    if (!data._form) delete data._form;
    send(data); // fire-and-forget; never call preventDefault
  }, true);

  window.CRM = window.CRM || {};
  window.CRM.capture = function (data) { return send(data || {}); };
  window.CRM.identify = window.CRM.capture;
  log('ready', { endpoint: ENDPOINT, forms: SELECTOR, attribution: ATTR });
})();
