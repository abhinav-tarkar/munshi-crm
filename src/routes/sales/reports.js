'use strict';
// Dashboard reports.
const { q, getSetting } = require('../../db');
const { orgId } = require('../../context');
const { ENTITIES } = require('../../entities');
const { localStamp, localToday } = require('../../time');

module.exports = function (r) {
  r.get('/api/reports/dashboard', ({ user, query }) => {
    const days = Math.min(Math.max(Number(query.days) || 30, 1), 3650);
    const org = Number(orgId());
    const mine = query.scope === 'me' || (user.role === 'sales' && getSetting('visibility') === 'own');
    const uid = Number(user.id);
    const o = (alias, col = 'owner_id') => ` AND ${alias}.org_id=${org}` + (mine ? ` AND ${alias}.${col}=${uid}` : '');
    const since = `datetime('now','-${days} days')`, prevSince = `datetime('now','-${days * 2} days')`;
    const n = sql => q.get(sql).n, v = sql => q.get(sql).v;
    const kpi = {
      new_leads: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since}${o('l')}`),
      new_leads_prev: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${prevSince} AND l.created_at<${since}${o('l')}`),
      open_leads: n(`SELECT COUNT(*) n FROM leads l WHERE l.status IN ('new','contacted','qualified','nurturing')${o('l')}`),
      uncontacted: n(`SELECT COUNT(*) n FROM leads l WHERE l.status='new'${o('l')}`),
      open_pipeline: v(`SELECT COALESCE(SUM(value),0) v FROM deals d WHERE d.status='open'${o('d')}`),
      weighted_pipeline: v(`SELECT COALESCE(SUM(value*COALESCE(probability,0)/100.0),0) v FROM deals d WHERE d.status='open'${o('d')}`),
      won_value: v(`SELECT COALESCE(SUM(value),0) v FROM deals d WHERE d.status='won' AND d.closed_at>=${since}${o('d')}`),
      won_count: n(`SELECT COUNT(*) n FROM deals d WHERE d.status='won' AND d.closed_at>=${since}${o('d')}`),
      lost_count: n(`SELECT COUNT(*) n FROM deals d WHERE d.status='lost' AND d.closed_at>=${since}${o('d')}`),
      converted: n(`SELECT COUNT(*) n FROM leads l WHERE l.status='converted' AND l.converted_at>=${since}${o('l')}`),
      tasks_overdue: q.get(`SELECT COUNT(*) n FROM tasks t WHERE t.status='open' AND t.due_at < ?${o('t', 'assigned_to')}`, localStamp()).n,
      tasks_today: q.get(`SELECT COUNT(*) n FROM tasks t WHERE t.status='open' AND substr(t.due_at,1,10)=?${o('t', 'assigned_to')}`, localToday()).n,
      emails_sent: n(`SELECT COUNT(*) n FROM email_messages m WHERE m.created_at>=${since} AND m.org_id=${org}`),
      emails_opened: n(`SELECT COUNT(*) n FROM email_messages m WHERE m.created_at>=${since} AND m.org_id=${org} AND m.open_count>0`),
    };
    kpi.win_rate = kpi.won_count + kpi.lost_count ? Math.round(100 * kpi.won_count / (kpi.won_count + kpi.lost_count)) : null;
    kpi.avg_deal = kpi.won_count ? kpi.won_value / kpi.won_count : 0;
    const leadsByDay = q.all(`SELECT date(l.created_at) d, COUNT(*) n FROM leads l WHERE l.created_at>=${since}${o('l')} GROUP BY 1 ORDER BY 1`);
    const leadsBySource = q.all(`SELECT COALESCE(l.source,'Unknown') k, COUNT(*) n, SUM(l.status='converted') converted FROM leads l WHERE l.created_at>=${since}${o('l')} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`);
    const leadsByStatus = q.all(`SELECT l.status k, COUNT(*) n FROM leads l WHERE 1=1${o('l')} GROUP BY 1`);
    const pipeline = q.all(`SELECT s.id, s.name, s.kind, COUNT(d.id) n, COALESCE(SUM(d.value),0) v FROM pipeline_stages s LEFT JOIN deals d ON d.stage_id=s.id AND d.org_id=${org}${mine ? ` AND d.owner_id=${uid}` : ''} WHERE s.org_id=${org} AND s.kind='open' GROUP BY s.id ORDER BY s.position`);
    const campaigns = q.all(`SELECT l.utm_campaign k, COUNT(*) n, SUM(l.status='converted') converted FROM leads l WHERE l.utm_campaign IS NOT NULL AND l.created_at>=${since}${o('l')} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`);
    const leaderboard = q.all(`SELECT u.id, u.name,
        (SELECT COUNT(*) FROM deals d WHERE d.org_id=${org} AND d.owner_id=u.id AND d.status='won' AND d.closed_at>=${since}) won_count,
        (SELECT COALESCE(SUM(value),0) FROM deals d WHERE d.org_id=${org} AND d.owner_id=u.id AND d.status='won' AND d.closed_at>=${since}) won_value,
        (SELECT COUNT(*) FROM activities a WHERE a.org_id=${org} AND a.user_id=u.id AND a.type!='system' AND a.created_at>=${since}) activities,
        (SELECT COUNT(*) FROM leads l WHERE l.org_id=${org} AND l.owner_id=u.id AND l.status IN ('new','contacted','qualified','nurturing')) open_leads
        FROM users u WHERE u.org_id=${org} AND u.active=1 ORDER BY won_value DESC, activities DESC`);
    const forecast = q.all(`SELECT substr(d.expected_close,1,7) m, COALESCE(SUM(d.value),0) v, COALESCE(SUM(d.value*COALESCE(d.probability,0)/100.0),0) w, COUNT(*) n
        FROM deals d WHERE d.status='open' AND d.expected_close IS NOT NULL${o('d')} GROUP BY 1 ORDER BY 1 LIMIT 12`);
    const lostReasons = q.all(`SELECT COALESCE(d.lost_reason,'Not specified') k, COUNT(*) n FROM deals d WHERE d.status='lost' AND d.closed_at>=${since}${o('d')} GROUP BY 1 ORDER BY 2 DESC`);
    const funnel = {
      leads: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since}${o('l')}`),
      contacted: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since} AND l.status IN ('contacted','qualified','converted','nurturing')${o('l')}`),
      qualified: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since} AND l.status IN ('qualified','converted')${o('l')}`),
      converted: n(`SELECT COUNT(*) n FROM leads l WHERE l.created_at>=${since} AND l.status='converted'${o('l')}`),
      won: n(`SELECT COUNT(*) n FROM deals d JOIN leads l ON l.id=d.lead_id WHERE l.created_at>=${since} AND d.status='won'${o('d')}`),
    };
    const recentLeads = q.all(`${ENTITIES.leads.select} WHERE 1=1${o('l')} ORDER BY l.created_at DESC LIMIT 8`);
    const myTasks = q.all(`${ENTITIES.tasks.select} WHERE t.org_id=? AND t.status='open' AND t.assigned_to=? ORDER BY t.due_at IS NULL, t.due_at LIMIT 8`, org, uid);
    const stale = q.all(`${ENTITIES.deals.select} WHERE d.status='open' AND COALESCE(d.stage_changed_at,d.created_at) < datetime('now','-14 days')${o('d')} ORDER BY d.value DESC LIMIT 6`);
    return { days, kpi, leadsByDay, leadsBySource, leadsByStatus, pipeline, campaigns, leaderboard, forecast, lostReasons, funnel, recentLeads, myTasks, stale, now: localStamp() };
  });
};
