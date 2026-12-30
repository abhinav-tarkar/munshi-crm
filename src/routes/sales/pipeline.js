'use strict';
// Pipeline stages.
const { q } = require('../../db');
const { orgId } = require('../../context');
const { HttpError } = require('../../http');
const { audit } = require('../common');
const auth = require('../../auth');

module.exports = function (r) {
  r.get('/api/pipeline', () => ({ rows: q.all('SELECT s.*, (SELECT COUNT(*) FROM deals WHERE stage_id=s.id AND org_id=s.org_id) AS deal_count FROM pipeline_stages s WHERE s.org_id=? ORDER BY position', orgId()) }));
  r.put('/api/pipeline', ({ user, body }) => {
    auth.requireRole(user, 'admin');
    const stages = body.stages || [], org = orgId();
    if (stages.length > 30) throw new HttpError(400, 'Up to 30 stages');
    if (!stages.some(s => s.kind === 'open') || !stages.some(s => s.kind === 'won') || !stages.some(s => s.kind === 'lost'))
      throw new HttpError(400, 'The pipeline needs at least one open stage, one Won stage and one Lost stage');
    q.tx(() => {
      const keep = [];
      stages.forEach((s, i) => {
        if (!s.name) throw new HttpError(400, 'Every stage needs a name');
        const row = { name: String(s.name).slice(0, 60), probability: Math.max(0, Math.min(100, Number(s.probability) || 0)), kind: ['open', 'won', 'lost'].includes(s.kind) ? s.kind : 'open', position: i };
        if (s.id && q.get('SELECT 1 FROM pipeline_stages WHERE id=? AND org_id=?', Number(s.id), org)) { q.update('pipeline_stages', Number(s.id), row); keep.push(Number(s.id)); }
        else keep.push(q.insert('pipeline_stages', row));
      });
      const removed = q.all(`SELECT id FROM pipeline_stages WHERE org_id=? AND id NOT IN (${keep.map(() => '?').join(',')})`, org, ...keep);
      const fallback = q.get("SELECT id FROM pipeline_stages WHERE org_id=? AND kind='open' ORDER BY position LIMIT 1", org).id;
      for (const s of removed) { q.run('UPDATE deals SET stage_id=? WHERE stage_id=? AND org_id=?', fallback, s.id, org); q.run('DELETE FROM pipeline_stages WHERE id=? AND org_id=?', s.id, org); }
    });
    audit(user, 'update', 'pipeline', null);
    return { ok: true };
  });
};
