'use strict';
// Quotes: list, edit, share and print.
const { q, getSetting } = require('../../db');
const { orgId } = require('../../context');
const { HttpError, send } = require('../../http');
const { now } = require('../../entities');
const { emit } = require('../../services/events');
const { publicBase } = require('../../services/email');
const { randomToken } = require('../../secret');
const { audit, pick } = require('../common');
const { renderQuoteHtml, QUOTE_SELECT, computeQuote } = require('../../services/quotes');
const auth = require('../../auth');

module.exports = function (r) {
  function saveQuote(id, body, user) {
    const org = orgId();
    const data = pick(body, ['title', 'deal_id', 'contact_id', 'company_id', 'status', 'currency', 'discount_pct', 'notes', 'terms', 'valid_until']);
    data.discount_pct = Math.max(0, Math.min(100, Number(data.discount_pct) || 0));
    if (data.status && !['draft', 'sent', 'accepted', 'rejected'].includes(data.status)) throw new HttpError(400, 'Invalid quote status');
    require('../../entities').assertRefs(data);
    if (data.deal_id && (!data.contact_id || !data.company_id)) {
      const d = q.get('SELECT contact_id, company_id FROM deals WHERE id=? AND org_id=?', data.deal_id, org);
      if (d) { data.contact_id = data.contact_id || d.contact_id; data.company_id = data.company_id || d.company_id; }
    }
    const items = (body.items || []).slice(0, 200).filter(i => i.description || i.product_id).map((i, n) => ({
      product_id: i.product_id && q.get('SELECT 1 FROM products WHERE id=? AND org_id=?', i.product_id, org) ? Number(i.product_id) : null,
      description: String(i.description || '').slice(0, 1000), qty: Number(i.qty) || 0, unit_price: Number(i.unit_price) || 0, tax_rate: Number(i.tax_rate) || 0, position: n }));
    Object.assign(data, computeQuote(items, data.discount_pct), { updated_at: now() });
    return q.tx(() => {
      if (!id) {
        const n = (q.get('SELECT COUNT(*) AS n FROM quotes WHERE org_id=?', org).n || 0) + 1;
        data.number = `${getSetting('quote_prefix', 'Q-')}${new Date().getFullYear()}-${String(n).padStart(4, '0')}`;
        data.currency = data.currency || getSetting('currency', 'INR');
        data.terms = data.terms || getSetting('quote_terms', '');
        data.status = data.status || 'draft';
        data.created_by = user.id;
        data.public_token = randomToken(18);
        id = q.insert('quotes', data);
      } else q.update('quotes', id, data);
      q.run('DELETE FROM quote_items WHERE quote_id=?', id);
      items.forEach(it => q.insert('quote_items', { ...it, quote_id: id }));
      return id;
    });
  }
  const getQuote = id => q.get(`${QUOTE_SELECT} WHERE qu.id=? AND qu.org_id=?`, id, orgId());
  r.get('/api/quotes', ({ query }) => {
    const where = ['qu.org_id=?'], args = [orgId()];
    if (query.deal_id) { where.push('qu.deal_id=?'); args.push(query.deal_id); }
    if (query.status) { where.push('qu.status=?'); args.push(query.status); }
    if (query.q) { where.push('(qu.number LIKE ? OR qu.title LIKE ? OR co.name LIKE ?)'); args.push(`%${query.q}%`, `%${query.q}%`, `%${query.q}%`); }
    return { rows: q.all(`${QUOTE_SELECT} WHERE ${where.join(' AND ')} ORDER BY qu.id DESC LIMIT 500`, ...args) };
  });
  r.get('/api/quotes/:id', ({ params }) => {
    const quote = getQuote(Number(params.id));
    if (!quote) throw new HttpError(404, 'Quote not found');
    quote.items = q.all('SELECT * FROM quote_items WHERE quote_id=? ORDER BY position', quote.id);
    const base = publicBase();
    quote.public_url = quote.public_token && base ? `${base}/q/${quote.public_token}` : null;
    return quote;
  });
  r.post('/api/quotes', ({ user, body }) => {
    const id = saveQuote(null, body, user);
    if (body.deal_id) q.insert('activities', { type: 'system', subject: 'Quote created', related_type: 'deal', related_id: Number(body.deal_id), user_id: user.id });
    audit(user, 'create', 'quotes', id);
    return { id };
  });
  r.put('/api/quotes/:id', ({ user, body, params }) => {
    const old = getQuote(Number(params.id));
    if (!old) throw new HttpError(404, 'Quote not found');
    saveQuote(old.id, body, user);
    if (body.status && body.status !== old.status && old.deal_id) {
      q.insert('activities', { type: 'system', subject: `Quote ${old.number} marked ${body.status}`, related_type: 'deal', related_id: old.deal_id, user_id: user.id });
      if (body.status === 'accepted') emit('quote.accepted', 'quote', { ...old, status: 'accepted' }, user);
    }
    audit(user, 'update', 'quotes', old.id);
    return { ok: true };
  });
  r.post('/api/quotes/:id/share', ({ user, params, body }) => {
    const qu = getQuote(Number(params.id));
    if (!qu) throw new HttpError(404, 'Quote not found');
    if (body.regenerate || !qu.public_token) q.update('quotes', qu.id, { public_token: randomToken(18) });
    if (qu.status === 'draft') q.update('quotes', qu.id, { status: 'sent' });
    const fresh = getQuote(qu.id);
    const base = publicBase();
    if (!base) throw new HttpError(400, 'Set PUBLIC_URL (your CRM’s web address) so customers can open quote links');
    audit(user, 'share', 'quotes', qu.id);
    return { url: `${base}/q/${fresh.public_token}` };
  });
  r.delete('/api/quotes/:id', ({ user, params }) => {
    auth.requireRole(user, 'manager');
    q.run('DELETE FROM quotes WHERE id=? AND org_id=?', Number(params.id), orgId());
    audit(user, 'delete', 'quotes', Number(params.id));
    return { ok: true };
  });
  r.get('/api/quotes/:id/print', ({ params, res }) => {
    const quote = getQuote(Number(params.id));
    if (!quote) throw new HttpError(404, 'Quote not found');
    const items = q.all('SELECT * FROM quote_items WHERE quote_id=? ORDER BY position', quote.id);
    send(res, 200, renderQuoteHtml(quote, items), { 'Content-Type': 'text/html; charset=utf-8' });
  });
};
