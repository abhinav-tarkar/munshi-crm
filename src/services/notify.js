'use strict';
// In-app notifications (the bell in the top bar).
const { q } = require('../db');
const { orgId } = require('../context');

function notify(userId, { kind = 'info', title, body = null, link = null }) {
  if (!userId || !title) return;
  const u = q.get('SELECT id FROM users WHERE id=? AND org_id=? AND active=1', userId, orgId());
  if (!u) return;
  q.insert('notifications', { user_id: userId, kind, title: String(title).slice(0, 200), body: body ? String(body).slice(0, 500) : null, link });
}
function notifyManagers(payload, exceptId) {
  for (const u of q.all("SELECT id FROM users WHERE org_id=? AND active=1 AND role IN ('manager','admin')", orgId())) if (u.id !== exceptId) notify(u.id, payload);
}
module.exports = { notify, notifyManagers };
