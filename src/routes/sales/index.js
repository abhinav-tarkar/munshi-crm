'use strict';
// Sales workflows. Each file registers its own routes; keep this order, because the router uses the first match.
const MODULES = ['leads', 'timeline', 'email', 'pipeline', 'quotes', 'sequences', 'notifications', 'search', 'reports'];

module.exports = function (r) {
  for (const m of MODULES) require(`./${m}`)(r);
};
