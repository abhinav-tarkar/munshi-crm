'use strict';
// In-app notifications.
const { q } = require('../../db');
const { orgId } = require('../../context');

module.exports = function (r) {
  r.get('/api/notifications', ({ user }) => ({
    unread: q.get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND org_id=? AND read_at IS NULL', user.id, orgId()).n,
    rows: q.all('SELECT * FROM notifications WHERE user_id=? AND org_id=? ORDER BY id DESC LIMIT 40', user.id, orgId()),
  }));
  r.post('/api/notifications/read', ({ user, body }) => {
    if (body.id) q.run("UPDATE notifications SET read_at=datetime('now') WHERE id=? AND user_id=?", Number(body.id), user.id);
    else q.run("UPDATE notifications SET read_at=datetime('now') WHERE user_id=? AND read_at IS NULL", user.id);
    return { ok: true };
  });
};
