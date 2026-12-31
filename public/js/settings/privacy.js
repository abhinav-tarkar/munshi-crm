'use strict';
/* Settings: data and privacy. */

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
    <section class="panel"><h2>Activity log</h2><div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table compact"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Record</th><th>IP</th></tr></thead><tbody>
      ${rows.map(a => `<tr><td>${dateTime(a.created_at)}</td><td>${esc(a.user_name || 'System')}</td><td>${esc(a.action.replace(/_/g, ' '))}</td><td>${esc(a.entity || '')}${a.entity_id ? ' #' + a.entity_id : ''}</td><td class="muted">${esc(a.ip || '')}</td></tr>`).join('')}</tbody></table></div></section>`);
  on(box, 'click', '[data-imp]', (e, t) => importCsv(t.dataset.imp, () => {}));
  on(box, 'click', '[data-exp]', (e, t) => download(`/api/${t.dataset.exp}/export.csv`));
  $('#exportall', box).onclick = () => download('/api/export/all');
  if ($('#backup', box)) $('#backup', box).onclick = () => download('/api/backup');
}
