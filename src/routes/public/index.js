'use strict';
// Public endpoints and pages. None of these require signing in, so each one checks its own token, key or origin.
// Keep this order, because the router uses the first match.
const MODULES = ['lead-form', 'submissions', 'quotes', 'booking', 'unsubscribe', 'tracking'];

module.exports = function (r) {
  for (const m of MODULES) require(`./${m}`)(r);
};
module.exports.captureLead = require('./capture').captureLead;
