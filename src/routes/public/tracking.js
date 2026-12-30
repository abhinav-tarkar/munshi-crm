'use strict';
// Email open and click tracking.
const { q } = require('../../db');
const { runAsOrg } = require('../../context');
const { send } = require('../../http');
const { verifySig } = require('../../secret');
const { msgByToken } = require('./messages');
const { notify } = require('../../services/notify');

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

module.exports = function (r) {
  r.get('/t/o/:file', ({ params, req, res }) => {
    const m = msgByToken(String(params.file).replace(/\.gif$/, ''));
    if (m && !/bot|crawler|spider/i.test(String(req.headers['user-agent'] || ''))) {
      q.run("UPDATE email_messages SET open_count=open_count+1, opened_at=COALESCE(opened_at, datetime('now')) WHERE id=?", m.id);
      if (!m.opened_at) runAsOrg(m.org_id, () => {
        const a = m.activity_id && q.get('SELECT user_id FROM activities WHERE id=?', m.activity_id);
        if (a && a.user_id) notify(a.user_id, { kind: 'email', title: `Email opened: ${m.subject}`, body: m.to_email, link: m.related_type ? `#/${{ lead: 'leads', contact: 'contacts', deal: 'deals', company: 'companies' }[m.related_type]}/${m.related_id}` : null });
      });
    }
    send(res, 200, GIF, { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, private' });
  }, { public: true, raw: true });
  r.get('/t/c/:token', ({ params, query, res }) => {
    const url = String(query.u || '');
    if (!/^https?:\/\//i.test(url) || !verifySig('c:' + params.token + url, query.s)) return send(res, 400, 'Invalid link');
    const m = msgByToken(params.token);
    if (m) q.run("UPDATE email_messages SET click_count=click_count+1, clicked_at=COALESCE(clicked_at, datetime('now')), open_count=MAX(open_count,1), opened_at=COALESCE(opened_at, datetime('now')) WHERE id=?", m.id);
    send(res, 302, '', { Location: url, 'Cache-Control': 'no-store' });
  }, { public: true, raw: true });
};
