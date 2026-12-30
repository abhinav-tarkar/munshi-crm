'use strict';
// Quote totals and the printable quote page. Shared by the staff API and the public quote link.
const { getSetting } = require('../db');
const { localToday } = require('../time');

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------- Quotes (shared with public pages) ----------
const QUOTE_SELECT = `SELECT qu.*, d.title AS deal_title, co.name AS company_name, co.address AS company_address, co.city AS company_city, co.country AS company_country,
  TRIM(COALESCE(c.first_name,'')||' '||COALESCE(c.last_name,'')) AS contact_name, c.email AS contact_email, u.name AS created_by_name, u.email AS created_by_email, u.phone AS created_by_phone
  FROM quotes qu LEFT JOIN deals d ON d.id=qu.deal_id LEFT JOIN companies co ON co.id=qu.company_id LEFT JOIN contacts c ON c.id=qu.contact_id LEFT JOIN users u ON u.id=qu.created_by`;
function computeQuote(items, discountPct) {
  let subtotal = 0, tax = 0;
  for (const it of items) { const line = (Number(it.qty) || 0) * (Number(it.unit_price) || 0); subtotal += line; tax += line * (1 - (discountPct || 0) / 100) * ((Number(it.tax_rate) || 0) / 100); }
  const discounted = subtotal * (1 - (discountPct || 0) / 100);
  const round = n => Math.round(n * 100) / 100;
  return { subtotal: round(subtotal), tax_total: round(tax), total: round(discounted + tax) };
}
function brandBlock() {
  const logo = getSetting('brand_logo', ''), brand = getSetting('company_brand', '');
  return logo ? `<img src="${esc(logo)}" alt="${esc(brand)}" style="max-height:48px;max-width:220px">` : `<h1>${esc(brand)}</h1>`;
}
function renderQuoteHtml(qu, items, { publicView = false, token = '' } = {}) {
  const fmt = n => new Intl.NumberFormat('en-IN', { style: 'currency', currency: qu.currency || 'INR' }).format(n || 0);
  const color = getSetting('brand_color', '') || '#8c1c33';
  const brand = getSetting('company_brand', '');
  const responded = ['accepted', 'rejected'].includes(qu.status);
  const expired = qu.valid_until && qu.valid_until < localToday() && !responded;
  const actions = !publicView ? '<button class="btn" onclick="print()">Print / Save as PDF</button>'
    : responded ? `<div class="banner ${qu.status}">${qu.status === 'accepted' ? `Accepted by ${esc(qu.accepted_name)} on ${esc(String(qu.accepted_at || '').slice(0, 10))}. Thank you!` : 'This quote was declined.'}</div>`
    : expired ? `<div class="banner rejected">This quote expired on ${esc(qu.valid_until)}. Please contact us for an updated quote.</div>`
    : `<form class="accept" method="post" action="/q/${esc(token)}/respond"><h3>Accept this quote</h3>
        <label>Your full name <input name="name" required maxlength="120" autocomplete="name"></label>
        <label class="ck"><input type="checkbox" name="agree" value="1" required> I accept this quote and its terms on behalf of ${esc(qu.company_name || 'my organisation')}.</label>
        <div class="row"><button class="btn" name="decision" value="accept">Accept quote</button><button class="btn ghost" name="decision" value="decline" formnovalidate>Decline</button></div>
        <label class="reason">Reason for declining (optional) <input name="reason" maxlength="300"></label></form>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><link rel="icon" href="/favicon.svg"><title>${esc(qu.number)} – ${esc(brand)}</title>
<style>body{font-family:Inter,Arial,sans-serif;color:#1d2433;max-width:820px;margin:32px auto;padding:0 20px;font-size:14px}
h1{font-size:26px;margin:0}table{width:100%;border-collapse:collapse;margin:24px 0}th,td{padding:10px 8px;border-bottom:1px solid #e3e6ec;text-align:left}
th{font-size:12px;color:#667}td.n,th.n{text-align:right}.top{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap}
.muted{color:#667}.tot td{border:none;padding:4px 8px}.grand td{font-size:18px;font-weight:700;border-top:2px solid #1d2433}
.btn{padding:10px 16px;background:${esc(color)};color:#fff;border:0;border-radius:6px;cursor:pointer;font:600 14px inherit}.btn.ghost{background:#fff;color:#1d2433;border:1px solid #cdd2dd}
.no-print{position:fixed;top:16px;right:16px}.banner{padding:14px 16px;border-radius:8px;margin:24px 0;font-weight:600}.banner.accepted{background:#e3f4ec;color:#1d7f53}.banner.rejected{background:#fbe9e6;color:#b9382a}
.accept{border:1px solid #e3e6ec;border-radius:10px;padding:20px;margin:28px 0;display:grid;gap:12px}.accept h3{margin:0}.accept label{display:grid;gap:6px;font-size:13px;font-weight:600}
.accept input:not([type=checkbox]){padding:10px;border:1px solid #cdd2dd;border-radius:6px;font:inherit}.ck{display:flex!important;gap:8px;align-items:flex-start;font-weight:400!important}.row{display:flex;gap:10px}.reason{font-weight:400!important;color:#667}
.tw{overflow-x:auto}@media print{.no-print,.accept{display:none}body{margin:0}}</style></head><body>
${publicView ? '' : `<div class="no-print">${actions}</div>`}
<div class="top"><div>${brandBlock()}<p class="muted">Quotation</p></div>
<div style="text-align:right"><strong>${esc(qu.number)}</strong><br><span class="muted">Date:</span> ${esc(String(qu.created_at).slice(0, 10))}<br>
${qu.valid_until ? `<span class="muted">Valid until:</span> ${esc(qu.valid_until)}<br>` : ''}</div></div>
<div style="margin-top:24px"><span class="muted">Prepared for</span><br><strong>${esc(qu.company_name || qu.contact_name || '')}</strong><br>
${qu.contact_name && qu.company_name ? esc(qu.contact_name) + '<br>' : ''}${esc(qu.contact_email || '')}<br>${esc([qu.company_address, qu.company_city, qu.company_country].filter(Boolean).join(', '))}</div>
${qu.title ? `<h2 style="font-size:18px;margin-top:24px">${esc(qu.title)}</h2>` : ''}
<div class="tw"><table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Tax</th><th class="n">Amount</th></tr></thead><tbody>
${items.map(i => `<tr><td>${esc(i.description)}</td><td class="n">${i.qty}</td><td class="n">${fmt(i.unit_price)}</td><td class="n">${i.tax_rate}%</td><td class="n">${fmt(i.qty * i.unit_price)}</td></tr>`).join('')}
</tbody></table></div>
<table style="width:320px;margin-left:auto"><tr class="tot"><td>Subtotal</td><td class="n">${fmt(qu.subtotal)}</td></tr>
${qu.discount_pct ? `<tr class="tot"><td>Discount (${qu.discount_pct}%)</td><td class="n">−${fmt(qu.subtotal * qu.discount_pct / 100)}</td></tr>` : ''}
<tr class="tot"><td>Tax</td><td class="n">${fmt(qu.tax_total)}</td></tr><tr class="grand"><td>Total</td><td class="n">${fmt(qu.total)}</td></tr></table>
${qu.notes ? `<h3>Notes</h3><p>${esc(qu.notes).replace(/\n/g, '<br>')}</p>` : ''}${qu.terms ? `<h3>Terms</h3><p class="muted">${esc(qu.terms).replace(/\n/g, '<br>')}</p>` : ''}
${publicView ? actions : ''}
<p class="muted" style="margin-top:40px">Prepared by ${esc(qu.created_by_name || '')} · ${esc(qu.created_by_email || '')}${qu.created_by_phone ? ' · ' + esc(qu.created_by_phone) : ''}</p></body></html>`;
}

module.exports = { esc, QUOTE_SELECT, computeQuote, renderQuoteHtml };
