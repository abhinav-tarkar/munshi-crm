'use strict';
// Unsubscribe links.
const { q, getSetting } = require('../../db');
const { runAsOrg } = require('../../context');
const { send } = require('../../http');
const { suppress } = require('../../services/leads');
const { verifySig } = require('../../secret');
const { esc } = require('../../services/quotes');
const { page } = require('./page');
const { msgByToken } = require('./messages');
const sequences = require('../../services/sequences');

module.exports = function (r) {
  r.get('/u/:token', ({ params, query, res }) => {
    const m = msgByToken(params.token);
    if (!m || !verifySig('u:' + params.token, query.s)) return send(res, 404, 'This unsubscribe link is not valid.');
    runAsOrg(m.org_id, () => send(res, 200, page('Unsubscribe', `<h1>Unsubscribe</h1><p>Stop receiving emails from ${esc(getSetting('company_brand', 'us'))}${m.to_email ? ` at <b>${esc(m.to_email)}</b>` : ''}?</p>
      <form method="post" action="/u/${esc(params.token)}?s=${esc(query.s)}"><button>Unsubscribe me</button></form>`), { 'Content-Type': 'text/html; charset=utf-8' }));
  }, { public: true, raw: true });
  r.post('/u/:token', ({ params, query, res }) => {
    const m = msgByToken(params.token);
    if (!m || !verifySig('u:' + params.token, query.s)) return send(res, 404, 'This unsubscribe link is not valid.');
    runAsOrg(m.org_id, () => {
      if (m.to_email) {
        suppress(m.to_email, 'unsubscribed');
        const nowS = new Date().toISOString().slice(0, 19).replace('T', ' ');
        for (const l of q.all('SELECT id FROM leads WHERE org_id=? AND email=?', m.org_id, m.to_email)) {
          q.run('UPDATE leads SET unsubscribed_at=?, consent_marketing=0 WHERE id=?', nowS, l.id);
          q.insert('activities', { type: 'system', subject: 'Unsubscribed from emails', related_type: 'lead', related_id: l.id });
          sequences.stopFor('lead', l.id, 'Unsubscribed');
        }
        for (const c of q.all('SELECT id FROM contacts WHERE org_id=? AND email=?', m.org_id, m.to_email)) {
          q.run('UPDATE contacts SET unsubscribed_at=?, do_not_email=1, consent_marketing=0 WHERE id=?', nowS, c.id);
          q.insert('activities', { type: 'system', subject: 'Unsubscribed from emails', related_type: 'contact', related_id: c.id });
          sequences.stopFor('contact', c.id, 'Unsubscribed');
        }
      }
      send(res, 200, page('Unsubscribed', `<h1>You’re unsubscribed</h1><p>You won’t receive further emails from ${esc(getSetting('company_brand', 'us'))}.</p>`), { 'Content-Type': 'text/html; charset=utf-8' });
    });
  }, { public: true, raw: true });
};
