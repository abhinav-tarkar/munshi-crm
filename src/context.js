'use strict';
// Request-scoped context. Every request, background job and event runs "inside" one organisation, so settings,
// inserts and outbound email always belong to the right company even in multi-company (SaaS) mode.
const { AsyncLocalStorage } = require('node:async_hooks');
const als = new AsyncLocalStorage();

function runAsOrg(orgId, fn, extra = {}) { return als.run({ orgId: Number(orgId), ...extra }, fn); }
function orgId() {
  const s = als.getStore();
  if (!s || !s.orgId) throw new Error('No organisation in context');
  return s.orgId;
}
function maybeOrgId() { const s = als.getStore(); return (s && s.orgId) || null; }
function ctx() { return als.getStore() || {}; }

module.exports = { runAsOrg, orgId, maybeOrgId, ctx };
