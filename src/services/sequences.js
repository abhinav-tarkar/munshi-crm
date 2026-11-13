'use strict';
// Email sequences: automatic multi-step follow-up (email → wait → email → task …) for leads and contacts.
// Enrolments stop automatically when the person replies through a logged activity, converts, unsubscribes or is disqualified.
const { q } = require('../db');
const { orgId, runAsOrg } = require('../context');
const { HttpError } = require('../http');
const { utcNowSql, utcInDaysSql, localInDays } = require('../time');

function steps(seqId) { return q.all('SELECT * FROM sequence_steps WHERE sequence_id=? ORDER BY position, id', seqId); }

function enroll(sequenceId, entityType, entityId, userId) {
  const org = orgId();
  const seq = q.get('SELECT * FROM sequences WHERE id=? AND org_id=?', sequenceId, org);
  if (!seq) throw new HttpError(404, 'Sequence not found');
  if (!seq.active) throw new HttpError(400, 'This sequence is paused');
  if (!['lead', 'contact'].includes(entityType)) throw new HttpError(400, 'Only leads and contacts can be enrolled');
  const table = entityType === 'lead' ? 'leads' : 'contacts';
  const rec = q.get(`SELECT * FROM ${table} WHERE id=? AND org_id=?`, entityId, org);
  if (!rec) throw new HttpError(404, 'Record not found');
  if (!rec.email) throw new HttpError(400, 'This person has no email address');
  if (q.get("SELECT 1 FROM enrollments WHERE org_id=? AND sequence_id=? AND entity_type=? AND entity_id=? AND status='active'", org, sequenceId, entityType, entityId))
    return { already: true };
  const first = steps(sequenceId)[0];
  if (!first) throw new HttpError(400, 'This sequence has no steps yet');
  const id = q.insert('enrollments', { sequence_id: sequenceId, entity_type: entityType, entity_id: entityId, status: 'active', step_index: 0,
    next_run_at: utcInDaysSql(first.delay_days || 0), enrolled_by: userId || null });
  q.insert('activities', { type: 'system', subject: `Enrolled in sequence “${seq.name}”`, related_type: entityType, related_id: entityId, user_id: userId || null });
  return { id };
}

function stop(enrollmentId, reason) {
  q.run("UPDATE enrollments SET status='stopped', stop_reason=?, updated_at=datetime('now') WHERE id=? AND org_id=? AND status='active'", reason, enrollmentId, orgId());
}
// Called when a person is converted, erased, unsubscribed or disqualified.
function stopFor(entityType, entityId, reason) {
  q.run("UPDATE enrollments SET status='stopped', stop_reason=?, updated_at=datetime('now') WHERE org_id=? AND entity_type=? AND entity_id=? AND status='active'", reason, orgId(), entityType, entityId);
}

async function runStep(en) {
  const { deliverCrmEmail } = require('./email');
  const { mergeContext, renderTemplate } = require('./events');
  const seq = q.get('SELECT * FROM sequences WHERE id=?', en.sequence_id);
  const list = steps(en.sequence_id);
  const table = en.entity_type === 'lead' ? 'leads' : 'contacts';
  const rec = q.get(`SELECT * FROM ${table} WHERE id=? AND org_id=?`, en.entity_id, en.org_id);
  const finish = (status, reason) => q.run("UPDATE enrollments SET status=?, stop_reason=?, updated_at=datetime('now') WHERE id=?", status, reason, en.id);
  if (!seq || !seq.active) return finish('stopped', 'Sequence paused or deleted');
  if (!rec) return finish('stopped', 'Record deleted');
  if (en.entity_type === 'lead' && ['converted', 'unqualified'].includes(rec.status)) return finish('stopped', `Lead ${rec.status}`);
  if (rec.unsubscribed_at || rec.do_not_email) return finish('stopped', 'Unsubscribed');
  if (seq.stop_on_activity && q.get("SELECT 1 FROM activities WHERE org_id=? AND related_type=? AND related_id=? AND user_id IS NOT NULL AND type IN ('call','meeting','whatsapp','sms') AND created_at > ?",
    en.org_id, en.entity_type, en.entity_id, en.created_at)) return finish('stopped', 'Your team got in touch personally');
  const step = list[en.step_index];
  if (!step) return finish('completed', null);
  const owner = rec.owner_id ? q.get('SELECT id,name,email FROM users WHERE id=?', rec.owner_id) : null;
  if (step.kind === 'email') {
    const tpl = q.get('SELECT * FROM email_templates WHERE id=? AND org_id=?', step.template_id, en.org_id);
    if (tpl) {
      const ctx = mergeContext(rec, owner);
      const r = await deliverCrmEmail({ to: rec.email, toName: [rec.first_name, rec.last_name].filter(Boolean).join(' '), subject: renderTemplate(tpl.subject, ctx),
        body: renderTemplate(tpl.body, ctx), related_type: en.entity_type, related_id: en.entity_id, user: owner, source: `Sequence “${seq.name}”` });
      if (r.suppressed) return finish('stopped', 'Unsubscribed');
    }
  } else if (step.kind === 'task') {
    q.insert('tasks', { title: renderTemplate(step.task_title || 'Follow up', mergeContext(rec, owner)), type: 'call', due_at: localInDays(0), priority: 'normal',
      assigned_to: rec.owner_id, related_type: en.entity_type, related_id: en.entity_id, description: `From sequence “${seq.name}”` });
  }
  const next = list[en.step_index + 1];
  if (!next) return finish('completed', null);
  q.run("UPDATE enrollments SET step_index=?, next_run_at=?, updated_at=datetime('now') WHERE id=?", en.step_index + 1, utcInDaysSql(next.delay_days || 0), en.id);
}

let running = false;
async function tick() {
  if (running) return; running = true;
  try {
    const due = q.all("SELECT * FROM enrollments WHERE status='active' AND next_run_at <= ? ORDER BY next_run_at LIMIT 200", utcNowSql());
    for (const en of due) {
      // Claim the step first so a crash can't send it twice.
      const claimed = q.run("UPDATE enrollments SET next_run_at=? WHERE id=? AND next_run_at=?", utcInDaysSql(1 / 24), en.id, en.next_run_at).changes;
      if (!claimed) continue;
      await runAsOrg(en.org_id, () => runStep(en)).catch(e => console.error('[sequence]', e.message));
    }
  } finally { running = false; }
}

module.exports = { enroll, stop, stopFor, tick, steps };
