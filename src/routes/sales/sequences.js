'use strict';
// Follow-up sequences and enrollments.
const { q } = require('../../db');
const { orgId } = require('../../context');
const { HttpError } = require('../../http');
const { audit, canSee } = require('../common');
const auth = require('../../auth');
const sequences = require('../../services/sequences');

module.exports = function (r) {
  r.get('/api/sequences', () => ({ rows: q.all(`SELECT s.*, (SELECT COUNT(*) FROM sequence_steps WHERE sequence_id=s.id) AS step_count,
      (SELECT COUNT(*) FROM enrollments WHERE sequence_id=s.id AND status='active') AS active_count,
      (SELECT COUNT(*) FROM enrollments WHERE sequence_id=s.id AND status='completed') AS completed_count,
      (SELECT COUNT(*) FROM enrollments WHERE sequence_id=s.id AND status='stopped') AS stopped_count
      FROM sequences s WHERE s.org_id=? ORDER BY s.name`, orgId()) }));
  r.get('/api/sequences/:id', ({ params }) => {
    const s = q.get('SELECT * FROM sequences WHERE id=? AND org_id=?', Number(params.id), orgId());
    if (!s) throw new HttpError(404, 'Not found');
    s.steps = sequences.steps(s.id);
    s.enrollments = q.all(`SELECT e.*, CASE e.entity_type WHEN 'lead' THEN (SELECT TRIM(COALESCE(first_name,'')||' '||COALESCE(last_name,''))||' · '||COALESCE(email,'') FROM leads WHERE id=e.entity_id AND org_id=e.org_id)
      ELSE (SELECT TRIM(COALESCE(first_name,'')||' '||COALESCE(last_name,''))||' · '||COALESCE(email,'') FROM contacts WHERE id=e.entity_id AND org_id=e.org_id) END AS person
      FROM enrollments e WHERE e.sequence_id=? AND e.org_id=? ORDER BY e.id DESC LIMIT 300`, s.id, orgId());
    s.stats = q.get(`SELECT COUNT(*) sent, SUM(open_count>0) opened, SUM(click_count>0) clicked FROM email_messages m JOIN activities a ON a.id=m.activity_id
      WHERE m.org_id=? AND a.subject LIKE ?`, orgId(), `Sequence “${s.name}”%`);
    return s;
  });
  function saveSequence(id, body, user) {
    auth.requireRole(user, 'manager');
    const org = orgId();
    if (!body.name) throw new HttpError(400, 'Name the sequence');
    const steps = (body.steps || []).slice(0, 20);
    if (!steps.length) throw new HttpError(400, 'Add at least one step');
    for (const s of steps) {
      if (!['email', 'task'].includes(s.kind)) throw new HttpError(400, 'Each step is an email or a task');
      if (s.kind === 'email' && !q.get('SELECT 1 FROM email_templates WHERE id=? AND org_id=?', s.template_id, org)) throw new HttpError(400, 'Choose an email template for every email step');
      if (Number(s.delay_days) < 0 || Number(s.delay_days) > 365) throw new HttpError(400, 'Wait between 0 and 365 days');
    }
    return q.tx(() => {
      const data = { name: String(body.name).slice(0, 100), active: body.active === false || body.active === 0 ? 0 : 1, stop_on_activity: body.stop_on_activity === false || body.stop_on_activity === 0 ? 0 : 1 };
      if (id) q.update('sequences', id, data); else id = q.insert('sequences', { ...data, created_by: user.id });
      q.run('DELETE FROM sequence_steps WHERE sequence_id=?', id);
      steps.forEach((s, i) => q.insert('sequence_steps', { sequence_id: id, position: i, delay_days: Number(s.delay_days) || 0, kind: s.kind, template_id: s.kind === 'email' ? Number(s.template_id) : null, task_title: s.kind === 'task' ? String(s.task_title || 'Follow up').slice(0, 200) : null }));
      return id;
    });
  }
  r.post('/api/sequences', ({ user, body }) => { const id = saveSequence(null, body, user); audit(user, 'create', 'sequences', id); return { id }; });
  r.put('/api/sequences/:id', ({ user, body, params }) => {
    if (!q.get('SELECT 1 FROM sequences WHERE id=? AND org_id=?', Number(params.id), orgId())) throw new HttpError(404, 'Not found');
    saveSequence(Number(params.id), body, user); audit(user, 'update', 'sequences', Number(params.id)); return { ok: true };
  });
  r.delete('/api/sequences/:id', ({ user, params }) => {
    auth.requireRole(user, 'manager');
    q.run('DELETE FROM sequences WHERE id=? AND org_id=?', Number(params.id), orgId());
    audit(user, 'delete', 'sequences', Number(params.id)); return { ok: true };
  });
  r.post('/api/sequences/:id/enroll', ({ user, body, params }) => {
    if (!canSee(body.entity_type, Number(body.entity_id), user)) throw new HttpError(404, 'Record not found');
    const res = sequences.enroll(Number(params.id), body.entity_type, Number(body.entity_id), user.id);
    return { ok: true, already: !!res.already };
  });
  r.post('/api/enrollments/:id/stop', ({ user, params }) => {
    const e = q.get('SELECT * FROM enrollments WHERE id=? AND org_id=?', Number(params.id), orgId());
    if (!e || !canSee(e.entity_type, e.entity_id, user)) throw new HttpError(404, 'Not found');
    sequences.stop(e.id, `Stopped by ${user.name}`);
    return { ok: true };
  });
};
