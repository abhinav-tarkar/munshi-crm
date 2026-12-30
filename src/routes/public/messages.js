'use strict';
// Finds a sent email by the token in its links. Shared by unsubscribe and tracking.
const { q } = require('../../db');

const msgByToken = t => t && t.length >= 16 ? q.get('SELECT * FROM email_messages WHERE token=?', t) : null;

module.exports = { msgByToken };
