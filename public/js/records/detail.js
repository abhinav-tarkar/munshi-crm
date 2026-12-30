'use strict';
/* Records: detail pages and lead conversion. */

// ---------------- Detail pages ----------------
const TYPE_PATH = { lead: 'leads', contact: 'contacts', company: 'companies', deal: 'deals' };

function infoRows(rows) {
  return `<dl class="info">${rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v, raw]) => `<dt>${esc(k)}</dt><dd>${raw ? v : esc(v)}</dd>`).join('')}</dl>`;
}
const mailto = e => e ? `<a href="mailto:${esc(e)}">${esc(e)}</a>` : '';
const tel = p => p ? `<a href="tel:${esc(p.replace(/[^\d+]/g, ''))}">${esc(p)}</a> <a class="sub-link" href="https://wa.me/${esc(p.replace(/\D/g, ''))}" target="_blank" rel="noopener">WhatsApp</a>` : '';
const extLink = u => u ? `<a href="${esc(/^https?:/.test(u) ? u : 'https://' + u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\//, ''))}</a>` : '';

async function renderDetail(type, id, el) {
  el = fresh(el);
  const path = TYPE_PATH[type];
  const rec = await GET(`/api/${path}/${id}`);
  const reload = () => renderDetail(type, id, el).catch(fail);
  let title, subtitle = '', headExtra = '', actions = '', left = '', after = '';

  if (type === 'lead') {
    title = fullName(rec);
    subtitle = [rec.title, rec.company_name].filter(Boolean).join(' at ');
    headExtra = `${heat(rec.score, rec.rating)} ${pill(rec.status, STATUS_LABEL)}`;
    const converted = rec.status === 'converted';
    actions = converted
      ? `<a class="btn" href="#/contacts/${rec.converted_contact_id}">Open contact</a>${rec.converted_deal_id ? `<a class="btn primary" href="#/deals/${rec.converted_deal_id}">Open deal</a>` : ''}`
      : `<button class="btn" data-act="email">Send email</button><button class="btn" data-act="edit">Edit</button><button class="btn primary" data-act="convert">Convert to deal</button>`;
    let custom = {}; try { custom = JSON.parse(rec.custom || '{}'); } catch {}
    left = `<section class="panel"><h3>Details</h3>${infoRows([['Email', mailto(rec.email), 1], ['Phone', tel(rec.phone), 1], ['Company', rec.company_name], ['Job title', rec.title],
      ['Website', extLink(rec.website), 1], ['Location', [rec.city, rec.country].filter(Boolean).join(', ')], ['Owner', rec.owner_name || 'Unassigned'], ['Tags', rec.tags]])}</section>
      ${!converted ? `<section class="panel"><h3>Status</h3><div class="chips">${['new', 'contacted', 'qualified', 'nurturing', 'unqualified'].map(s => `<button class="chip ${rec.status === s ? 'on' : ''}" data-status="${s}">${STATUS_LABEL[s]}</button>`).join('')}</div></section>` : ''}
      ${rec.message ? `<section class="panel"><h3>Their message</h3><p class="prewrap">${esc(rec.message)}</p></section>` : ''}
      <section class="panel"><h3>Where they came from</h3>${infoRows([['Source', rec.source], ['Form', rec.form_name], ['Campaign', rec.utm_campaign], ['UTM source / medium', [rec.utm_source, rec.utm_medium].filter(Boolean).join(' / ')],
        ['Landing page', rec.landing_page], ['Referrer', rec.referrer], ['Submissions', rec.submissions > 1 ? rec.submissions : null], ['Captured', dateTime(rec.created_at)], ['IP address', rec.ip]])}</section>
      ${Object.keys(custom).length ? `<section class="panel"><h3>Other form fields</h3>${infoRows(Object.entries(custom))}</section>` : ''}
      <section class="panel"><h3>Score breakdown</h3><p class="muted small">Score ${rec.score}/100 — business email +20, phone +15, senior job title +15, company +10, detailed message +10, buying words (price, demo, quote…) +10, campaign +5, repeat submissions +5 each. Disposable emails −30.</p></section>`;
  }
  if (type === 'contact') {
    title = fullName(rec); subtitle = [rec.title, rec.company_name].filter(Boolean).join(' at '); headExtra = pill(rec.lifecycle);
    actions = `<button class="btn" data-act="email">Send email</button><button class="btn" data-act="edit">Edit</button><button class="btn primary" data-act="newdeal">New deal</button>`;
    const deals = (await GET(`/api/deals?contact_id=${rec.id}&limit=50`)).rows;
    left = `<section class="panel"><h3>Details</h3>${infoRows([['Email', mailto(rec.email) + (rec.do_not_email ? ' <span class="pill pill-lost">Do not email</span>' : ''), 1], ['Phone', tel(rec.phone), 1],
      ['Company', rec.company_id ? `<a href="#/companies/${rec.company_id}">${esc(rec.company_name)}</a>` : '', 1], ['LinkedIn', extLink(rec.linkedin), 1], ['Location', [rec.city, rec.country].filter(Boolean).join(', ')],
      ['Source', rec.source], ['Owner', rec.owner_name], ['Tags', rec.tags], ['Added', dateTime(rec.created_at)]])}</section>
      ${rec.notes ? `<section class="panel"><h3>Notes</h3><p class="prewrap">${esc(rec.notes)}</p></section>` : ''}
      <section class="panel"><h3>Deals</h3>${dealMiniList(deals)}</section>`;
  }
  if (type === 'company') {
    title = rec.name; subtitle = [rec.industry, [rec.city, rec.country].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
    actions = `<button class="btn" data-act="edit">Edit</button><button class="btn" data-act="newcontact">Add contact</button><button class="btn primary" data-act="newdeal">New deal</button>`;
    const [contacts, deals] = await Promise.all([GET(`/api/contacts?company_id=${rec.id}&limit=100`), GET(`/api/deals?company_id=${rec.id}&limit=100`)]);
    left = `<section class="panel"><h3>Details</h3>${infoRows([['Website', extLink(rec.website || rec.domain), 1], ['Phone', tel(rec.phone), 1], ['Employees', rec.size],
      ['Annual revenue', rec.annual_revenue ? money(rec.annual_revenue) : ''], ['Address', rec.address], ['Owner', rec.owner_name], ['Tags', rec.tags]])}</section>
      <section class="panel"><h3>People (${contacts.total})</h3>${contacts.rows.length ? `<ul class="mini">${contacts.rows.map(c => `<li><a href="#/contacts/${c.id}">${esc(fullName(c))}</a><span class="muted">${esc(c.title || c.email || '')}</span></li>`).join('')}</ul>` : '<p class="muted">No contacts yet.</p>'}</section>
      <section class="panel"><h3>Deals</h3>${dealMiniList(deals.rows)}</section>
      ${rec.notes ? `<section class="panel"><h3>Notes</h3><p class="prewrap">${esc(rec.notes)}</p></section>` : ''}`;
  }
  if (type === 'deal') {
    title = rec.title;
    subtitle = [rec.company_name, rec.contact_name].filter(Boolean).join(' · ');
    headExtra = `<span class="deal-value">${money(rec.value, rec.currency)}</span> ${pill(rec.status)}`;
    actions = `<button class="btn" data-act="email">Send email</button><button class="btn" data-act="quote">Create quote</button><button class="btn" data-act="edit">Edit</button>
      ${rec.status === 'open' ? `<button class="btn won" data-act="won">Mark won</button><button class="btn" data-act="lost">Mark lost</button>` : `<button class="btn" data-act="reopen">Reopen</button>`}`;
    const quotes = (await GET(`/api/quotes?deal_id=${rec.id}`)).rows;
    const openStages = App.meta.stages.filter(s => s.kind === 'open');
    const curPos = (App.meta.stages.find(s => s.id === rec.stage_id) || {}).position ?? -1;
    after = `<div class="stagebar" role="list">${openStages.map(s => `<button role="listitem" class="stg ${s.id === rec.stage_id ? 'cur' : s.position < curPos || rec.status === 'won' ? 'past' : ''}" data-stage="${s.id}" ${rec.status !== 'open' ? 'disabled' : ''}>${esc(s.name)}</button>`).join('')}</div>`;
    left = `<section class="panel"><h3>Details</h3>${infoRows([['Stage', rec.stage_name], ['Probability', rec.probability != null ? rec.probability + '%' : ''], ['Expected close', rec.expected_close],
      ['Contact', rec.contact_id ? `<a href="#/contacts/${rec.contact_id}">${esc(rec.contact_name)}</a>` : '', 1], ['Company', rec.company_id ? `<a href="#/companies/${rec.company_id}">${esc(rec.company_name)}</a>` : '', 1],
      ['Owner', rec.owner_name], ['Source', rec.source], ['Lost reason', rec.lost_reason], ['Closed', rec.closed_at ? dateTime(rec.closed_at) : ''], ['From lead', rec.lead_id ? `<a href="#/leads/${rec.lead_id}">Lead #${rec.lead_id}</a>` : '', 1], ['Tags', rec.tags]])}</section>
      <section class="panel"><h3>Quotes</h3>${quotes.length ? `<ul class="mini">${quotes.map(qu => `<li><a href="#/quotes/${qu.id}">${esc(qu.number)}</a><span>${money(qu.total, qu.currency)} ${pill(qu.status)}</span></li>`).join('')}</ul>` : '<p class="muted">No quotes yet.</p>'}</section>
      ${rec.notes ? `<section class="panel"><h3>Notes</h3><p class="prewrap">${esc(rec.notes)}</p></section>` : ''}`;
  }

  // Custom fields ("More details") and consent
  const defs = cfDefs(path), vals = cfOf(rec);
  if (defs.length) left = left.replace('</section>', `</section><section class="panel"><div class="panel-head"><h3>More details</h3><button class="link-btn" data-act="edit">Edit</button></div>${infoRows(defs.map(d => [d.label, cfDisplay(d, vals[d.key]) || '<span class="muted">—</span>', 1]))}</section>`);
  if (['lead', 'contact'].includes(type)) {
    const consent = rec.unsubscribed_at ? `<span class="pill pill-lost">Unsubscribed</span> <span class="muted small">${esc(dateTime(rec.unsubscribed_at))}</span>`
      : rec.consent_marketing ? `<span class="pill pill-won">Agreed</span> <span class="muted small">${esc(rec.consent_source || '')} · ${esc(dateTime(rec.consent_at))}</span>${rec.consent_text ? `<div class="small muted">“${esc(rec.consent_text)}”</div>` : ''}`
      : '<span class="muted">Not recorded</span>';
    left += `<section class="panel"><div class="panel-head"><h3>Marketing consent</h3><button class="link-btn" data-act="consent">${isAdmin() ? 'Consent and audit' : 'See the record'}</button></div><div>${consent}</div></section>`;
  }
  el.innerHTML = `<a class="back" href="#/${type === 'deal' ? 'deals' : path}">${cap(path)}</a>
    <div class="record-head"><div class="avatar">${esc(initials(title))}</div><div class="rh-text"><h1>${esc(title)}</h1><div class="sub">${esc(subtitle)} ${headExtra}</div></div>
    <div class="actions">${actions}${['lead', 'contact'].includes(type) && rec.email && (App.meta.sequences || []).some(x => x.active) && rec.status !== 'converted' ? '<button class="btn" data-act="sequence">Add to sequence</button>' : ''}
      ${['lead', 'contact'].includes(type) && isManager() ? `<details class="more"><summary class="icon-btn" aria-label="More actions" title="More actions">⋯</summary><div class="menu">
        <button data-act="privacy-export">Export personal data</button>${isAdmin() ? '<button data-act="privacy-erase" class="danger">Erase personal data…</button>' : ''}<button data-act="delete" class="danger">Delete</button></div></details>`
      : isManager() ? `<button class="icon-btn" data-act="delete" title="Delete" aria-label="Delete">🗑</button>` : ''}</div></div>
    ${after}<div class="detail-grid"><div class="col-left">${left}</div><div class="col-right" id="tl"></div></div>`;

  await timeline(type, id, $('#tl', el), rec);

  on(el, 'click', '[data-status]', async (e, t) => { try { await PUT(`/api/leads/${id}`, { status: t.dataset.status }); toast(`Marked ${STATUS_LABEL[t.dataset.status].toLowerCase()}`); reload(); } catch (err) { fail(err); } });
  on(el, 'click', '[data-stage]', async (e, t) => { try { await PUT(`/api/deals/${id}`, { stage_id: Number(t.dataset.stage) }); toast('Stage updated'); refreshMeta(); reload(); } catch (err) { fail(err); } });
  on(el, 'click', '[data-act]', async (e, t) => {
    const act = t.dataset.act;
    try {
      if (act === 'edit') { const s = await formModal(`Edit ${type}`, fieldsFor(path), withCf(rec), v => PUT(`/api/${path}/${id}`, v), { wide: true }); if (s) { toast('Saved'); reload(); } }
      if (act === 'privacy-export') download(`/api/privacy/${type}/${id}/export`);
      if (act === 'privacy-erase') {
        const r = await formModal('Erase personal data', [{ k: 'confirm', label: 'Type ERASE to confirm', required: true }], {}, v => POST(`/api/privacy/${type}/${id}/erase`, v),
          { submitLabel: 'Erase permanently', extraHtml: `<p>This permanently removes ${esc(fullName(rec))}’s name, email, phone, messages and notes from every lead and contact with this email, and adds them to the do-not-contact list. Deals and totals are kept for your reports. This cannot be undone.</p>` });
        if (r) { toast('Personal data erased'); reload(); }
      }
      if (act === 'consent') await consentDrawer(type, rec);
      if (act === 'sequence') {
        const r = await formModal('Add to a sequence', [{ k: 'seq', label: 'Sequence', required: true, options: () => (App.meta.sequences || []).filter(x => x.active).map(x => ({ value: x.id, label: x.name })) }], {},
          v => POST(`/api/sequences/${v.seq}/enroll`, { entity_type: type, entity_id: id }), { submitLabel: 'Start sequence', extraHtml: '<p class="muted small">Emails go out automatically on schedule from your email settings. The sequence stops by itself if they unsubscribe, are converted, or you log a call, meeting or WhatsApp with them.</p>' });
        if (r) { toast(r.already ? 'Already in this sequence' : 'Sequence started'); reload(); }
      }
      if (act === 'delete' && await confirmBox(`Delete this ${type}? Its activity history and tasks will be deleted too.`)) { await DEL(`/api/${path}/${id}`); toast('Deleted'); location.hash = `#/${path}`; }
      if (act === 'email') composeEmail(type, id, rec.email || rec.contact_email, () => timeline(type, id, $('#tl', el), rec));
      if (act === 'convert') convertLead(rec);
      if (act === 'newdeal') { const s = await formModal('New deal', fieldsFor('deals'), { owner_id: App.me.id, contact_id: type === 'contact' ? rec.id : null, company_id: type === 'company' ? rec.id : rec.company_id, title: `${rec.company_name || rec.name || fullName(rec)} – ` }, v => POST('/api/deals', v), { wide: true }); if (s) location.hash = `#/deals/${s.id}`; }
      if (act === 'newcontact') { const s = await formModal('New contact', fieldsFor('contacts'), { company_id: rec.id, owner_id: App.me.id }, v => POST('/api/contacts', v), { wide: true }); if (s) reload(); }
      if (act === 'won') { await PUT(`/api/deals/${id}`, { stage_id: App.meta.stages.find(s => s.kind === 'won').id }); toast('Deal won. Nice work'); reload(); }
      if (act === 'lost') {
        const r = await formModal('Mark deal as lost', [{ k: 'lost_reason', label: 'Why was it lost?', type: 'select-or-text', options: () => App.meta.lost_reasons, required: true }], {}, async v => v);
        if (r) { await PUT(`/api/deals/${id}`, { stage_id: App.meta.stages.find(s => s.kind === 'lost').id, lost_reason: r.lost_reason }); toast('Deal marked lost'); reload(); }
      }
      if (act === 'reopen') { await PUT(`/api/deals/${id}`, { stage_id: App.meta.stages.find(s => s.kind === 'open').id, lost_reason: '' }); reload(); }
      if (act === 'quote') location.hash = `#/quotes/new?deal=${id}`;
    } catch (err) { fail(err); }
  });
}
/** What was agreed, when and how, then who has touched this person's record. The log itself is for admins only. */
async function consentDrawer(type, rec) {
  const state = rec.unsubscribed_at ? ['Unsubscribed', 'pill-lost'] : rec.consent_marketing ? ['Agreed', 'pill-won'] : ['Not recorded', ''];
  const rows = isAdmin() ? (await GET(`/api/audit?entity=${type}&entity_id=${rec.id}`)).rows : null;
  const changed = a => { try { const d = JSON.parse(a.details || 'null'); return Array.isArray(d) && d.length ? `Changed ${d.map(k => k === 'cf' ? 'more details' : k.replace(/_id$/, '').replace(/_/g, ' ')).join(', ')}` : ''; } catch { return ''; } };
  modal('Consent and audit', `<p><span class="pill ${state[1]}">${state[0]}</span></p>
    ${infoRows([['Marketing', rec.consent_marketing ? 'Agreed to receive emails' : 'No agreement on record'], ['When', rec.consent_at ? dateTime(rec.consent_at) : ''], ['How', rec.consent_source], ['Words agreed to', rec.consent_text],
      ['Unsubscribed', rec.unsubscribed_at ? dateTime(rec.unsubscribed_at) : ''], ['Do not email', rec.do_not_email ? 'Yes' : '']])}
    ${rows ? `<h3 class="mt">Who touched this record</h3>${rows.length ? `<ol class="trail">${rows.map(a => `<li><b>${esc(cap(a.action.replace(/_/g, ' ')))}</b><span class="sub">${esc(a.user_name || 'System')}, ${esc(dateTime(a.created_at))}</span>${changed(a) ? `<div class="small">${esc(changed(a))}</div>` : ''}</li>`).join('')}</ol>` : '<p class="muted">No changes by your team yet. The form or import that created it is shown above.</p>'}` : ''}`, { drawer: true });
}
function dealMiniList(deals) {
  if (!deals.length) return '<p class="muted">No deals yet.</p>';
  return `<ul class="mini">${deals.map(d => `<li><a href="#/deals/${d.id}">${esc(d.title)}</a><span>${money(d.value, d.currency)} · ${esc(d.stage_name || '')}</span></li>`).join('')}</ul>`;
}

async function convertLead(lead) {
  const name = lead.company_name || fullName(lead);
  const r = await formModal('Convert lead', [
    { k: 'create_deal', label: 'Deal', type: 'checkbox', checkLabel: 'Also create a deal', default: 1 },
    { k: 'deal_title', label: 'Deal name', span: true }, { k: 'deal_value', label: 'Estimated value', type: 'number' },
    { k: 'stage_id', label: 'Stage', type: 'stage' }, { k: 'expected_close', label: 'Expected close', type: 'date' },
  ], { deal_title: `${name} – new deal`, stage_id: (App.meta.stages.find(s => s.kind === 'open') || {}).id },
  v => POST(`/api/leads/${lead.id}/convert`, { ...v, create_deal: !!v.create_deal }),
  { submitLabel: 'Convert', extraHtml: `<p class="muted small">Creates a contact${lead.company_name ? ` and the company “${esc(lead.company_name)}”` : ''}, moves this lead's history onto the contact, and marks the lead as converted.</p>` });
  if (r) { toast('Lead converted'); refreshMeta(); location.hash = r.deal_id ? `#/deals/${r.deal_id}` : `#/contacts/${r.contact_id}`; }
}
