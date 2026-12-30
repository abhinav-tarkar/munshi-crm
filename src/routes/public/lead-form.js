'use strict';
// Hosted lead form.
const { q, getSetting } = require('../../db');
const { runAsOrg } = require('../../context');
const { send } = require('../../http');
const { esc } = require('../../services/quotes');
const { page } = require('./page');
const cf = require('../../services/customfields');

const FIELD_DEFS = {
  name: ['Full name', 'text', 'name', true], first_name: ['First name', 'text', 'given-name', true], last_name: ['Last name', 'text', 'family-name', false],
  email: ['Work email', 'email', 'email', true], phone: ['Phone', 'tel', 'tel', false], company: ['Company', 'text', 'organization', false],
  title: ['Job title', 'text', 'organization-title', false], website: ['Website', 'url', 'url', false], city: ['City', 'text', 'address-level2', false],
  message: ['How can we help?', 'textarea', 'off', false],
};

module.exports = function (r) {
  r.get('/f/:key', ({ params, query, res }) => {
    const form = q.get('SELECT * FROM forms WHERE public_key=? AND active=1', params.key);
    if (!form) return send(res, 404, 'Form not found');
    runAsOrg(form.org_id, () => {
      const fields = String(form.hosted_fields || 'name,email,phone,company,message').split(',').map(s => s.trim()).filter(f => FIELD_DEFS[f]);
      const customs = cf.defs('leads').filter(d => d.show_in_list || d.required);
      const hidden = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'].filter(k => query[k]).map(k => `<input type="hidden" name="${k}" value="${esc(query[k])}">`).join('');
      const optional = ' <span style="font-weight:400;color:#8a92a3">(optional)</span>';
      const inner = `<form method="post" action="/api/public/submit/${esc(form.public_key)}"><h1>${esc(form.name)}</h1>
${fields.map(f => { const [label, type, ac, req] = FIELD_DEFS[f]; return `<label for="f_${f}">${label}${req ? '' : optional}</label>` +
  (type === 'textarea' ? `<textarea id="f_${f}" name="${f}"></textarea>` : `<input id="f_${f}" name="${f}" type="${type}" autocomplete="${ac}"${req ? ' required' : ''}>`); }).join('')}
${customs.map(d => `<label for="cf_${d.key}">${esc(d.label)}${d.required ? '' : optional}</label>` + (['select', 'multiselect'].includes(d.type)
  ? `<select id="cf_${d.key}" name="${esc(d.label)}"${d.required ? ' required' : ''}><option value=""></option>${d.options.map(o => `<option>${esc(o)}</option>`).join('')}</select>`
  : `<input id="cf_${d.key}" name="${esc(d.label)}" type="${{ number: 'number', money: 'number', date: 'date', email: 'email', phone: 'tel', url: 'url' }[d.type] || 'text'}"${d.required ? ' required' : ''}>`)).join('')}
${form.consent_mode !== 'none' ? `<label class="ck"><input type="checkbox" name="consent" value="yes"${form.consent_mode === 'required' ? ' required' : ''}> ${esc(form.consent_text || 'I agree to be contacted about products and services.')}</label>` : ''}
<div class="hp" aria-hidden="true"><input name="_gotcha" tabindex="-1" autocomplete="off"></div>${hidden}
<button type="submit">Submit</button><small>We'll only use your details to respond to you.${getSetting('privacy_url') ? ` <a href="${esc(getSetting('privacy_url'))}" target="_blank" rel="noopener">Privacy policy</a>` : ''}</small></form>`;
      send(res, 200, page(form.name, inner), { 'Content-Type': 'text/html; charset=utf-8' });
    });
  }, { public: true, raw: true });
};
