'use strict';
// Online quotes: view, accept, decline.
const { q, getSetting } = require('../../db');
const { runAsOrg } = require('../../context');
const { send, clientIp } = require('../../http');
const { ENTITIES, dealStageEvents } = require('../../entities');
const { emit } = require('../../services/events');
const { notify } = require('../../services/notify');
const { localToday } = require('../../time');
const { esc, renderQuoteHtml, QUOTE_SELECT } = require('../../services/quotes');
const { page } = require('./page');
const auth = require('../../auth');

module.exports = function (r) {
  const quoteByToken = t => (t && t.length >= 16) ? q.get(`${QUOTE_SELECT} WHERE qu.public_token=?`, t) : null;
  r.get('/q/:token', ({ params, req, res }) => {
    const qu = quoteByToken(params.token);
    if (!qu) return send(res, 404, 'This quote link is not valid. Ask the sender for a new one.');
    runAsOrg(qu.org_id, () => {
      const isBot = /bot|crawler|preview|slack|whatsapp|facebookexternalhit|google|outlook/i.test(String(req.headers['user-agent'] || ''));
      if (!isBot) {
        q.run("UPDATE quotes SET view_count=view_count+1, viewed_at=COALESCE(viewed_at, datetime('now')) WHERE id=?", qu.id);
        if (!qu.viewed_at) {
          if (qu.deal_id) q.insert('activities', { type: 'system', subject: `Customer opened quote ${qu.number}`, related_type: 'deal', related_id: qu.deal_id });
          if (qu.created_by) notify(qu.created_by, { kind: 'quote', title: `Quote ${qu.number} was opened`, body: qu.company_name || qu.contact_name, link: `#/quotes/${qu.id}` });
          emit('quote.viewed', 'quote', qu, null);
        }
      }
      const items = q.all('SELECT * FROM quote_items WHERE quote_id=? ORDER BY position', qu.id);
      send(res, 200, renderQuoteHtml(qu, items, { publicView: true, token: params.token }), { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex' });
    });
  }, { public: true, raw: true });
  r.post('/q/:token/respond', ({ params, body, req, res }) => {
    const qu = quoteByToken(params.token);
    if (!qu) return send(res, 404, 'This quote link is not valid.');
    if (!auth.rateLimit('quote:' + clientIp(req), 10, 600e3)) return send(res, 429, 'Too many attempts. Try again in a few minutes.');
    runAsOrg(qu.org_id, () => {
      if (['accepted', 'rejected'].includes(qu.status)) return send(res, 303, '', { Location: `/q/${params.token}` });
      if (qu.valid_until && qu.valid_until < localToday()) return send(res, 303, '', { Location: `/q/${params.token}` });
      const accept = body.decision !== 'decline';
      const name = String(body.name || '').trim().slice(0, 120);
      if (accept && (!name || name.length < 2 || !body.agree)) return send(res, 400, page('Quote', `<h1>Almost there</h1><p>Type your full name and tick the box to accept.</p><a class="btn" href="/q/${esc(params.token)}">Back to the quote</a>`), { 'Content-Type': 'text/html; charset=utf-8' });
      const nowS = new Date().toISOString().slice(0, 19).replace('T', ' ');
      if (accept) q.run("UPDATE quotes SET status='accepted', accepted_name=?, accepted_at=?, accepted_ip=?, responded_at=? WHERE id=?", name, nowS, clientIp(req), nowS, qu.id);
      else q.run("UPDATE quotes SET status='rejected', decline_reason=?, responded_at=? WHERE id=?", String(body.reason || '').slice(0, 300) || null, nowS, qu.id);
      const subject = accept ? `Quote ${qu.number} accepted online by ${name}` : `Quote ${qu.number} declined online${body.reason ? ': ' + String(body.reason).slice(0, 200) : ''}`;
      if (qu.deal_id) q.insert('activities', { type: 'system', subject, related_type: 'deal', related_id: qu.deal_id });
      const fresh = q.get(`${QUOTE_SELECT} WHERE qu.id=?`, qu.id);
      const deal = qu.deal_id ? q.get('SELECT * FROM deals WHERE id=? AND org_id=?', qu.deal_id, qu.org_id) : null;
      for (const uid of new Set([qu.created_by, deal && deal.owner_id].filter(Boolean))) notify(uid, { kind: 'quote', title: subject, link: deal ? `#/deals/${deal.id}` : `#/quotes/${qu.id}` });
      emit(accept ? 'quote.accepted' : 'quote.declined', 'quote', fresh, null);
      // Optionally close the deal as won when the customer accepts.
      if (accept && deal && deal.status === 'open' && getSetting('quote_accept_wins_deal', true)) {
        const won = q.get("SELECT * FROM pipeline_stages WHERE org_id=? AND kind='won' ORDER BY position LIMIT 1", qu.org_id);
        if (won) {
          const old = q.get(`${ENTITIES.deals.select} WHERE d.id=?`, deal.id);
          q.update('deals', deal.id, { stage_id: won.id, probability: 100, status: 'won', closed_at: nowS, stage_changed_at: nowS, value: deal.value || fresh.total });
          dealStageEvents(q.get(`${ENTITIES.deals.select} WHERE d.id=?`, deal.id), old, null);
        }
      }
      send(res, 303, '', { Location: `/q/${params.token}` });
    });
  }, { public: true, raw: true });
};
