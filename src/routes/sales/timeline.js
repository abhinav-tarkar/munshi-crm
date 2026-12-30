'use strict';
// Timeline and logged activities.
const { q } = require('../../db');
const { orgId } = require('../../context');
const { HttpError } = require('../../http');
const { ENTITIES } = require('../../entities');
const { pick, canSee } = require('../common');
const { TYPE_TABLE } = require('./types');
const auth = require('../../auth');

module.exports = function (r) {
  r.get('/api/timeline/:type/:id', ({ user, params }) => {
    if (!TYPE_TABLE[params.type] || ['quote', 'task'].includes(params.type)) throw new HttpError(400, 'Unknown type');
    const id = Number(params.id), org = orgId();
    if (!canSee(params.type, id, user)) throw new HttpError(404, 'Not found');
    const pairs = [[params.type, id]];
    if (params.type === 'company') {
      q.all('SELECT id FROM contacts WHERE org_id=? AND company_id=?', org, id).forEach(c => pairs.push(['contact', c.id]));
      q.all('SELECT id FROM deals WHERE org_id=? AND company_id=?', org, id).forEach(d => pairs.push(['deal', d.id]));
    }
    if (params.type === 'contact') q.all('SELECT id FROM deals WHERE org_id=? AND contact_id=?', org, id).forEach(d => pairs.push(['deal', d.id]));
    const where = pairs.map(() => '(a.related_type=? AND a.related_id=?)').join(' OR ');
    const activities = q.all(`SELECT a.*, u.name AS user_name, m.open_count, m.opened_at, m.click_count, m.clicked_at FROM activities a LEFT JOIN users u ON u.id=a.user_id
      LEFT JOIN email_messages m ON m.activity_id=a.id AND m.org_id=a.org_id WHERE a.org_id=? AND (${where}) ORDER BY a.occurred_at DESC, a.id DESC LIMIT 300`, org, ...pairs.flat());
    const tasks = q.all(`${ENTITIES.tasks.select} WHERE t.org_id=? AND (${pairs.map(() => '(t.related_type=? AND t.related_id=?)').join(' OR ')}) ORDER BY t.status='done', t.due_at IS NULL, t.due_at`, org, ...pairs.flat());
    const enrollments = ['lead', 'contact'].includes(params.type) ? q.all(`SELECT e.*, s.name AS sequence_name, (SELECT COUNT(*) FROM sequence_steps WHERE sequence_id=s.id) AS step_count
      FROM enrollments e JOIN sequences s ON s.id=e.sequence_id WHERE e.org_id=? AND e.entity_type=? AND e.entity_id=? ORDER BY e.id DESC`, org, params.type, id) : [];
    return { activities, tasks, enrollments };
  });

  r.post('/api/activities', ({ user, body }) => {
    if (!['lead', 'contact', 'deal', 'company'].includes(body.related_type)) throw new HttpError(400, 'Activity must be linked to a record');
    if (!canSee(body.related_type, Number(body.related_id), user)) throw new HttpError(404, 'Record not found');
    const data = pick(body, ['type', 'subject', 'body', 'outcome', 'duration_min', 'related_type', 'related_id', 'occurred_at']);
    if (!['note', 'call', 'email', 'meeting', 'whatsapp', 'sms'].includes(data.type)) throw new HttpError(400, 'Invalid activity type');
    if (!data.subject && !data.body) throw new HttpError(400, 'Write something first');
    if (data.occurred_at) data.occurred_at = String(data.occurred_at).replace('T', ' ').slice(0, 19); else delete data.occurred_at;
    data.related_id = Number(data.related_id);
    data.user_id = user.id;
    const id = q.insert('activities', data);
    const org = orgId();
    if (['lead', 'contact'].includes(body.related_type)) q.run(`UPDATE ${TYPE_TABLE[body.related_type]} SET last_activity_at=datetime('now') WHERE id=? AND org_id=?`, data.related_id, org);
    if (body.related_type === 'lead' && ['call', 'email', 'meeting', 'whatsapp', 'sms'].includes(data.type))
      q.run("UPDATE leads SET status='contacted' WHERE id=? AND org_id=? AND status='new'", data.related_id, org);
    return q.get('SELECT a.*, u.name AS user_name FROM activities a LEFT JOIN users u ON u.id=a.user_id WHERE a.id=?', id);
  });
  r.delete('/api/activities/:id', ({ user, params }) => {
    const a = q.get('SELECT * FROM activities WHERE id=? AND org_id=?', Number(params.id), orgId());
    if (!a) throw new HttpError(404, 'Not found');
    if (a.user_id !== user.id) auth.requireRole(user, 'manager');
    q.run('DELETE FROM activities WHERE id=? AND org_id=?', a.id, orgId());
    return { ok: true };
  });
};
