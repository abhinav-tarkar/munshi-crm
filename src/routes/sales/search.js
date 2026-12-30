'use strict';
// Global search.
const { q } = require('../../db');
const { orgId } = require('../../context');
const { ENTITIES } = require('../../entities');
const { scopeFor } = require('../common');

module.exports = function (r) {
  r.get('/api/search', ({ user, query }) => {
    const term = String(query.q || '').trim();
    if (term.length < 2) return { results: [] };
    const like = `%${term}%`, out = [], org = orgId();
    const add = (type, def, sql, args, label) => {
      const scope = scopeFor(def, user);
      const rows = q.all(`${def.select} WHERE ${def.alias}.org_id=? AND (${sql})${scope ? ' AND ' + scope.sql : ''} LIMIT 6`, org, ...args, ...(scope ? [scope.arg] : []));
      rows.forEach(row => out.push({ type, id: row.id, label: label(row) }));
    };
    const person = r0 => [r0.first_name, r0.last_name].filter(Boolean).join(' ') || r0.email;
    add('lead', ENTITIES.leads, 'l.first_name LIKE ? OR l.last_name LIKE ? OR l.email LIKE ? OR l.company_name LIKE ? OR l.phone LIKE ?', [like, like, like, like, like], x => `${person(x)}${x.company_name ? ' · ' + x.company_name : ''}`);
    add('contact', ENTITIES.contacts, 'c.first_name LIKE ? OR c.last_name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?', [like, like, like, like], x => `${person(x)}${x.company_name ? ' · ' + x.company_name : ''}`);
    add('company', ENTITIES.companies, 'co.name LIKE ? OR co.domain LIKE ?', [like, like], x => x.name);
    add('deal', ENTITIES.deals, 'd.title LIKE ?', [like], x => `${x.title} · ${x.stage_name || ''}`);
    return { results: out };
  });
};
