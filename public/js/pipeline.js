'use strict';
/* Deals pipeline (drag-and-drop board + list) and quotes. */
App.dealView = { mode: 'board', owner_id: '', q: '' };

async function renderDeals(el) {
  el = fresh(el);
  const st = App.dealView;
  el.innerHTML = `<div class="page-head"><h1>Pipeline</h1><div class="actions">
      <div class="seg" role="group" aria-label="View"><button class="${st.mode === 'board' ? 'on' : ''}" data-mode="board">Board</button><button class="${st.mode === 'list' ? 'on' : ''}" data-mode="list">List</button></div>
      ${isManager() ? '<button class="btn" id="imp">Import CSV</button><button class="btn" id="exp">Export</button>' : ''}<button class="btn primary" id="new">New deal</button></div></div>
    <div class="toolbar"><input type="search" id="q" placeholder="Search deals…" value="${esc(st.q)}">
      <select id="owner" aria-label="Owner"><option value="">Everyone's deals</option><option value="${App.me.id}" ${String(st.owner_id) === String(App.me.id) ? 'selected' : ''}>My deals</option>
      ${App.meta.users.map(u => `<option value="${u.id}" ${String(st.owner_id) === String(u.id) && u.id !== App.me.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
      ${st.mode === 'list' ? `<select id="status"><option value="open">Open</option><option value="won">Won</option><option value="lost">Lost</option><option value="">All</option></select>` : ''}
      <span class="spacer"></span><span id="sum" class="muted"></span></div><div id="board"></div>`;

  async function load() {
    const p = new URLSearchParams({ limit: 500, sort: 'value' });
    if (st.owner_id) p.set('owner_id', st.owner_id);
    if (st.q) p.set('q', st.q);
    if (st.mode === 'board') p.set('status', 'open'); else if ($('#status', el).value) p.set('status', $('#status', el).value);
    const { rows, total } = await GET(`/api/deals?${p}`);
    const sumV = rows.reduce((a, d) => a + d.value, 0), sumW = rows.reduce((a, d) => a + d.value * (d.probability || 0) / 100, 0);
    $('#sum', el).textContent = `${total} deals · ${moneyShort(sumV)} total · ${moneyShort(sumW)} weighted`;
    const box = $('#board', el);
    if (st.mode === 'list') {
      box.innerHTML = rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table"><thead><tr><th>Deal</th><th>Stage</th><th>Value</th><th>Close date</th><th>Owner</th><th>Updated</th></tr></thead><tbody>
        ${rows.map(d => `<tr data-href="#/deals/${d.id}"><td><a class="strong" href="#/deals/${d.id}">${esc(d.title)}</a><div class="sub">${esc([d.company_name, d.contact_name].filter(Boolean).join(' · '))}</div></td>
        <td>${esc(d.stage_name || '')} ${d.status !== 'open' ? pill(d.status) : ''}</td><td class="num">${money(d.value, d.currency)}</td><td>${esc(d.expected_close || '')}</td><td>${esc(d.owner_name || '')}</td><td>${ago(d.updated_at)}</td></tr>`).join('')}</tbody></table></div>`
        : emptyState('No deals match', 'Convert a qualified lead or create a deal to start your pipeline.');
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const cols = App.meta.stages.filter(s => s.kind === 'open');
    box.innerHTML = `<div class="kanban">${cols.map(s => {
      const ds = rows.filter(d => d.stage_id === s.id);
      const v = ds.reduce((a, d) => a + d.value, 0);
      return `<section class="kcol" data-stage="${s.id}" aria-label="${esc(s.name)}"><header><div class="kname">${esc(s.name)} <span class="kcount">${ds.length}</span></div>
        <div class="kval">${moneyShort(v)} <span class="muted">· ${s.probability}%</span></div><div class="kfill" style="--pf:${s.probability / 100}"></div></header>
        <div class="kcards">${ds.map(d => {
          const days = Math.floor((Date.now() - utc(d.stage_changed_at || d.created_at)) / 864e5);
          const late = d.expected_close && d.expected_close < today;
          return `<article class="kcard" draggable="true" data-id="${d.id}" tabindex="0"><a href="#/deals/${d.id}" class="ktitle">${esc(d.title)}</a>
            <div class="sub">${esc(d.company_name || d.contact_name || '')}</div>
            <div class="kmeta"><b class="num">${moneyShort(d.value)}</b><span class="${late ? 'overdue' : 'muted'}" title="Expected close">${esc(d.expected_close ? new Date(d.expected_close).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '')}</span>
            <span class="owner-dot" title="${esc(d.owner_name || '')}">${esc(initials(d.owner_name))}</span></div>
            ${days >= 14 ? `<div class="stale">${days} days in this stage</div>` : ''}</article>`; }).join('') || '<p class="kempty">Drop deals here</p>'}</div></section>`;
    }).join('')}</div>
    <div class="dropzones"><div class="dz dz-won" data-kind="won">Drop here to mark won</div><div class="dz dz-lost" data-kind="lost">Drop here to mark lost</div></div>`;
  }

  // Cards glide from where they were to where they now belong, so a move is easy to follow.
  async function reloadWithGlide(movedId) {
    const before = new Map($$('.kcard', el).map(c => [c.dataset.id, c.getBoundingClientRect()]));
    await load();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    $$('.kcard', el).forEach(c => {
      const a = before.get(c.dataset.id), b = c.getBoundingClientRect();
      if (c.dataset.id === String(movedId)) { c.classList.add('landed'); setTimeout(() => c.classList.remove('landed'), 1200); }
      if (still || !a || (a.left === b.left && a.top === b.top)) return;
      c.animate([{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    });
  }

  // Drag & drop between stages
  let dragId = null;
  on(el, 'dragstart', '.kcard', (e, t) => { dragId = t.dataset.id; t.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); $('.dropzones', el).classList.add('show'); });
  on(el, 'dragend', '.kcard', (e, t) => { t.classList.remove('dragging'); $$('.over', el).forEach(x => x.classList.remove('over')); const dz = $('.dropzones', el); if (dz) dz.classList.remove('show'); });
  on(el, 'dragover', '.kcol, .dz', (e, t) => { e.preventDefault(); t.classList.add('over'); });
  on(el, 'dragleave', '.kcol, .dz', (e, t) => { if (!t.contains(e.relatedTarget)) t.classList.remove('over'); });
  on(el, 'drop', '.kcol, .dz', async (e, t) => {
    e.preventDefault(); t.classList.remove('over');
    const id = dragId || e.dataTransfer.getData('text/plain'); if (!id) return;
    try {
      if (t.dataset.kind === 'lost') {
        const r = await formModal('Mark deal as lost', [{ k: 'lost_reason', label: 'Why was it lost?', type: 'select-or-text', options: () => App.meta.lost_reasons, required: true }], {}, async v => v);
        if (!r) return load();
        await PUT(`/api/deals/${id}`, { stage_id: App.meta.stages.find(s => s.kind === 'lost').id, lost_reason: r.lost_reason }); toast('Deal marked lost');
      } else if (t.dataset.kind === 'won') {
        await PUT(`/api/deals/${id}`, { stage_id: App.meta.stages.find(s => s.kind === 'won').id }); toast('Deal won. Nice work');
      } else await PUT(`/api/deals/${id}`, { stage_id: Number(t.dataset.stage) });
      await reloadWithGlide(id);
    } catch (err) { fail(err); }
  });
  // Keyboard: Enter opens a deal, Alt with an arrow key moves it one stage.
  on(el, 'keydown', '.kcard', async (e, t) => {
    if (e.key === 'Enter') return void (location.hash = `#/deals/${t.dataset.id}`);
    if (!e.altKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const col = t.closest('.kcol'), next = e.key === 'ArrowRight' ? col.nextElementSibling : col.previousElementSibling, id = t.dataset.id;
    if (!next) return;
    try { await PUT(`/api/deals/${id}`, { stage_id: Number(next.dataset.stage) }); await reloadWithGlide(id); const c = $(`.kcard[data-id="${id}"]`, el); if (c) c.focus(); toast(`Moved to ${next.getAttribute('aria-label')}`); } catch (err) { fail(err); }
  });
  on(el, 'click', 'tr[data-href] td', (e, td) => { if (!e.target.closest('a')) location.hash = td.parentElement.dataset.href; });
  on(el, 'click', '[data-mode]', (e, t) => { st.mode = t.dataset.mode; renderDeals(el).catch(fail); });
  $('#q', el).oninput = debounce(e => { st.q = e.target.value; load().catch(fail); });
  $('#owner', el).onchange = e => { st.owner_id = e.target.value; load().catch(fail); };
  if ($('#status', el)) $('#status', el).onchange = () => load().catch(fail);
  $('#new', el).onclick = async () => { const s = await formModal('New deal', FIELDS.deals, { owner_id: App.me.id }, v => POST('/api/deals', v), { wide: true }); if (s) { toast('Deal created'); load(); } };
  if ($('#exp', el)) $('#exp', el).onclick = () => download('/api/deals/export.csv');
  if ($('#imp', el)) $('#imp', el).onclick = () => importCsv('deals', load);
  await load();
}

// ---------------- Quotes ----------------
async function renderQuotes(el) {
  const { rows } = await GET('/api/quotes');
  el.innerHTML = `<div class="page-head"><h1>Quotes</h1><div class="actions"><a class="btn" href="#/products">Products</a><a class="btn primary" href="#/quotes/new">New quote</a></div></div>
    ${rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table"><thead><tr><th>Number</th><th>For</th><th>Deal</th><th>Total</th><th>Status</th><th>Created</th></tr></thead><tbody>
    ${rows.map(qu => `<tr data-href="#/quotes/${qu.id}"><td><a class="strong" href="#/quotes/${qu.id}">${esc(qu.number)}</a><div class="sub">${esc(qu.title || '')}</div></td><td>${esc(qu.company_name || qu.contact_name || '')}</td>
      <td>${qu.deal_id ? `<a href="#/deals/${qu.deal_id}">${esc(qu.deal_title)}</a>` : ''}</td><td class="num">${money(qu.total, qu.currency)}</td><td>${pill(qu.status)}</td><td>${ago(qu.created_at)}</td></tr>`).join('')}</tbody></table></div>`
    : emptyState('No quotes yet', 'Build a quote from your product list and send it as a PDF.', '<a class="btn primary" href="#/quotes/new">New quote</a>')}`;
  on(el, 'click', 'tr[data-href] td', (e, td) => { if (!e.target.closest('a')) location.hash = td.parentElement.dataset.href; });
}

async function renderQuoteEditor(id, el, query) {
  el = fresh(el);
  let qu = { items: [{ description: '', qty: 1, unit_price: 0, tax_rate: 18 }], discount_pct: 0, status: 'draft' };
  if (id !== 'new') qu = await GET(`/api/quotes/${id}`);
  else if (query.get('deal')) {
    const d = await GET(`/api/deals/${query.get('deal')}`);
    Object.assign(qu, { deal_id: d.id, contact_id: d.contact_id, company_id: d.company_id, title: d.title });
  }
  const products = await lookup('product');
  const cur = qu.currency || App.settings.currency;
  el.innerHTML = `<a class="back" href="#/quotes">Quotes</a>
    <div class="page-head"><h1>${id === 'new' ? 'New quote' : esc(qu.number)}</h1><div class="actions">
      ${id !== 'new' ? `<button class="btn" id="qshare">Customer link</button><button class="btn" id="qemail">Email to customer</button><a class="btn" href="/api/quotes/${qu.id}/print" target="_blank" rel="noopener">Print or save PDF</a>` : ''}
      ${id !== 'new' && isManager() ? '<button class="btn" id="qdel">Delete</button>' : ''}<button class="btn primary" id="qsave">Save quote</button></div></div>
    ${id !== 'new' && (qu.view_count || qu.status === 'accepted' || qu.status === 'rejected') ? `<div class="notice qstatus">${qu.status === 'accepted' && qu.accepted_name ? `<b>Accepted online</b> by ${esc(qu.accepted_name)} on ${esc(dateTime(qu.accepted_at))}.`
      : qu.status === 'rejected' && qu.responded_at ? `<b>Declined online</b> on ${esc(dateTime(qu.responded_at))}${qu.decline_reason ? ` — “${esc(qu.decline_reason)}”` : ''}.` : ''}
      ${qu.view_count ? ` Customer opened it ${qu.view_count} time${qu.view_count > 1 ? 's' : ''} (first ${esc(dateTime(qu.viewed_at))}).` : ''}</div>` : ''}
    <form id="qform" class="panel">
      <div class="grid-form">
        <div class="field span"><label for="q_title">Title</label><input id="q_title" name="title" value="${esc(qu.title || '')}" placeholder="e.g. Annual subscription – 50 seats"></div>
        <div class="field"><label for="q_deal">Deal</label><select id="q_deal" name="deal_id"><option value="">—</option>${(await lookup('deal')).map(o => `<option value="${o.value}" ${o.value === qu.deal_id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
        <div class="field"><label for="q_company">Company</label><select id="q_company" name="company_id"><option value="">—</option>${(await lookup('company')).map(o => `<option value="${o.value}" ${o.value === qu.company_id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
        <div class="field"><label for="q_contact">Contact</label><select id="q_contact" name="contact_id"><option value="">—</option>${(await lookup('contact')).map(o => `<option value="${o.value}" ${o.value === qu.contact_id ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>
        <div class="field"><label for="q_status">Status</label><select id="q_status" name="status">${['draft', 'sent', 'accepted', 'rejected'].map(s => `<option value="${s}" ${qu.status === s ? 'selected' : ''}>${cap(s)}</option>`).join('')}</select></div>
        <div class="field"><label for="q_valid">Valid until</label><input id="q_valid" type="date" name="valid_until" value="${esc(qu.valid_until || '')}"></div>
      </div>
      <h3 class="mt">Line items</h3>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Table, scrolls sideways"><table class="table items"><thead><tr><th>Item</th><th class="w-num">Qty</th><th class="w-num">Unit price</th><th class="w-num">Tax %</th><th class="w-num">Amount</th><th></th></tr></thead><tbody id="items"></tbody></table></div>
      <div class="row"><button type="button" class="btn small" id="additem">Add line</button>
        <select id="addprod" class="small"><option value="">Add from products…</option>${products.map(p => `<option value="${p.value}">${esc(p.label)} — ${money(p.row.price)}</option>`).join('')}</select></div>
      <div class="quote-bottom"><div class="grid-form one">
        <div class="field"><label for="q_notes">Notes for the customer</label><textarea id="q_notes" name="notes" rows="3">${esc(qu.notes || '')}</textarea></div>
        <div class="field"><label for="q_terms">Terms</label><textarea id="q_terms" name="terms" rows="2" placeholder="Uses the default terms from Settings if left empty">${esc(qu.terms || '')}</textarea></div></div>
        <dl class="totals"><dt>Subtotal</dt><dd id="t_sub"></dd><dt><label for="q_disc">Discount %</label></dt><dd><input id="q_disc" name="discount_pct" type="number" min="0" max="100" step="any" value="${qu.discount_pct || 0}"></dd>
          <dt>Tax</dt><dd id="t_tax"></dd><dt class="grand">Total</dt><dd class="grand" id="t_tot"></dd></dl></div>
    </form>`;
  let items = qu.items.map(i => ({ ...i }));
  const tbody = $('#items', el);
  function drawItems() {
    tbody.innerHTML = items.map((it, i) => `<tr data-i="${i}"><td><input data-k="description" value="${esc(it.description)}" placeholder="Description" aria-label="Description"></td>
      <td><input data-k="qty" type="number" step="any" value="${it.qty}" aria-label="Quantity"></td><td><input data-k="unit_price" type="number" step="any" value="${it.unit_price}" aria-label="Unit price"></td>
      <td><input data-k="tax_rate" type="number" step="any" value="${it.tax_rate}" aria-label="Tax"></td><td class="num line"></td><td><button type="button" class="icon-btn rm" aria-label="Remove line">✕</button></td></tr>`).join('');
    totals();
  }
  function totals() {
    const disc = Number($('#q_disc', el).value) || 0; let sub = 0, tax = 0;
    items.forEach((it, i) => { const line = (Number(it.qty) || 0) * (Number(it.unit_price) || 0); sub += line; tax += line * (1 - disc / 100) * (Number(it.tax_rate) || 0) / 100; const c = tbody.children[i]; if (c) c.querySelector('.line').textContent = money(line, cur); });
    $('#t_sub', el).textContent = money(sub, cur); $('#t_tax', el).textContent = money(tax, cur); $('#t_tot', el).textContent = money(sub * (1 - disc / 100) + tax, cur);
  }
  on(tbody, 'input', 'input', (e, t) => { items[t.closest('tr').dataset.i][t.dataset.k] = t.value; totals(); });
  on(tbody, 'click', '.rm', (e, t) => { items.splice(Number(t.closest('tr').dataset.i), 1); drawItems(); });
  $('#q_disc', el).oninput = totals;
  $('#additem', el).onclick = () => { items.push({ description: '', qty: 1, unit_price: 0, tax_rate: 18 }); drawItems(); };
  $('#addprod', el).onchange = e => { const p = products.find(x => String(x.value) === e.target.value); if (p) { items = items.filter(i => i.description || Number(i.unit_price)); items.push({ product_id: p.value, description: p.row.name + (p.row.unit ? ` (per ${p.row.unit})` : ''), qty: 1, unit_price: p.row.price, tax_rate: p.row.tax_rate }); drawItems(); } e.target.value = ''; };
  $('#q_deal', el).onchange = async e => { if (!e.target.value) return; const d = await GET(`/api/deals/${e.target.value}`); if (d.company_id) $('#q_company', el).value = d.company_id; if (d.contact_id) $('#q_contact', el).value = d.contact_id; if (!$('#q_title', el).value) $('#q_title', el).value = d.title; };
  $('#qsave', el).onclick = async () => {
    const f = $('#qform', el);
    const body = { title: f.title.value, deal_id: Number(f.deal_id.value) || null, company_id: Number(f.company_id.value) || null, contact_id: Number(f.contact_id.value) || null,
      status: f.status.value, valid_until: f.valid_until.value || null, notes: f.notes.value, terms: f.terms.value, discount_pct: Number(f.discount_pct.value) || 0, items };
    try {
      if (id === 'new') { const r = await POST('/api/quotes', body); toast('Quote saved'); location.hash = `#/quotes/${r.id}`; }
      else { await PUT(`/api/quotes/${id}`, body); toast('Quote saved'); renderQuoteEditor(id, el, query); }
    } catch (err) { fail(err); }
  };
  async function shareUrl() { const r = await POST(`/api/quotes/${id}/share`); return r.url; }
  if ($('#qshare', el)) $('#qshare', el).onclick = async () => {
    try {
      const url = await shareUrl();
      modal('Customer link', `<p>Anyone with this link can view the quote and accept or decline it online. You’ll be notified when they open it and when they respond.</p>
        <div class="code"><button class="btn small" id="cpq">Copy</button><pre>${esc(url)}</pre></div>
        <div class="form-actions"><a class="btn" href="https://wa.me/?text=${encodeURIComponent('Here is your quote: ' + url)}" target="_blank" rel="noopener">Share on WhatsApp</a><a class="btn primary" href="${esc(url)}" target="_blank" rel="noopener">Open as customer</a></div>`,
        { onOpen: m => { $('#cpq', m).onclick = () => copyText(url); } });
    } catch (e) { fail(e); }
  };
  if ($('#qemail', el)) $('#qemail', el).onclick = async () => {
    try {
      const url = await shareUrl();
      const target = qu.deal_id ? ['deal', qu.deal_id] : qu.contact_id ? ['contact', qu.contact_id] : qu.company_id ? ['company', qu.company_id] : null;
      if (!target) return toast('Link the quote to a deal or contact first', 'err');
      await composeEmail(target[0], target[1], qu.contact_email, () => renderQuoteEditor(id, el, query),
        { subject: `Your quote ${qu.number}${qu.title ? ' – ' + qu.title : ''}`, body: `Hi ${(qu.contact_name || '').split(' ')[0] || 'there'},\n\nPlease find your quote here. You can review it and accept it online:\n${url}\n\nTotal: ${money(qu.total, qu.currency)}${qu.valid_until ? `\nValid until ${qu.valid_until}` : ''}\n\nLet me know if you have any questions.\n\nBest,\n${App.me.name}` });
    } catch (e) { fail(e); }
  };
  if ($('#qdel', el)) $('#qdel', el).onclick = async () => { if (await confirmBox('Delete this quote?')) { await DEL(`/api/quotes/${id}`); location.hash = '#/quotes'; } };
  drawItems();
}
