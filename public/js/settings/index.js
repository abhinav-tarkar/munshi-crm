'use strict';
/* Settings: tabs and shared form helper. */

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
