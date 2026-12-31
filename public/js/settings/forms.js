'use strict';
/* Settings: website forms and pipeline stages. */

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
    ${rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table"><thead><tr><th>Form</th><th>Leads</th><th>Last lead received</th><th>Assignment</th><th>Status</th><th></th></tr></thead><tbody>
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
      <div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table stages"><thead><tr><th>Order</th><th>Stage name</th><th>Win probability %</th><th>Type</th><th>Deals</th><th></th></tr></thead><tbody>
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
