'use strict';
// Lead intake logic shared by the website capture endpoint, the server-to-server API, CSV import and manual entry.
const { q, getSetting, setSetting } = require('../db');
const { orgId } = require('../context');
const { sha256 } = require('../secret');

const FREE_EMAIL = new Set(('gmail.com googlemail.com yahoo.com yahoo.co.in yahoo.co.uk ymail.com hotmail.com outlook.com live.com msn.com ' +
  'icloud.com me.com mac.com aol.com proton.me protonmail.com gmx.com gmx.net mail.com zoho.com yandex.com yandex.ru rediffmail.com ' +
  'qq.com 163.com 126.com hey.com tutanota.com fastmail.com').split(' '));
const DISPOSABLE = new Set(('mailinator.com guerrillamail.com 10minutemail.com tempmail.com temp-mail.org yopmail.com trashmail.com ' +
  'sharklasers.com getnada.com dispostable.com throwawaymail.com maildrop.cc fakeinbox.com mintemail.com').split(' '));

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// Map arbitrary form field names onto lead columns.
const FIELD_ALIASES = {
  email: ['email', 'e-mail', 'mail', 'email_address', 'emailaddress', 'your-email', 'your_email', 'user_email', 'work_email', 'business_email', 'contact_email', 'email_id'],
  first_name: ['first_name', 'firstname', 'fname', 'given_name', 'first'],
  last_name: ['last_name', 'lastname', 'lname', 'surname', 'family_name', 'last'],
  full_name: ['name', 'full_name', 'fullname', 'your-name', 'your_name', 'contact_name', 'display_name', 'customer_name'],
  phone: ['phone', 'telephone', 'tel', 'mobile', 'phone_number', 'phonenumber', 'whatsapp', 'contact_number', 'your-phone', 'your_phone',
    'your-tel', 'your_tel', 'cell', 'mobilephone', 'mobile_phone', 'mobile_number', 'mobileno', 'phone_no', 'contact_no', 'whatsapp_number'],
  company_name: ['company', 'company_name', 'organization', 'organisation', 'org', 'business', 'business_name', 'companyname', 'your-company', 'organization_name'],
  title: ['title', 'job_title', 'jobtitle', 'designation', 'role', 'position', 'job_role'],
  website: ['website', 'url', 'site', 'company_website', 'web'],
  message: ['message', 'comments', 'comment', 'notes', 'enquiry', 'inquiry', 'requirements', 'details', 'your-message', 'your_message', 'description', 'how_can_we_help', 'question'],
  city: ['city', 'town'],
  country: ['country', 'country_name'],
  utm_source: ['utm_source'], utm_medium: ['utm_medium'], utm_campaign: ['utm_campaign'], utm_term: ['utm_term'], utm_content: ['utm_content'],
  landing_page: ['landing_page', '_page', 'page_url'], referrer: ['referrer', '_referrer'],
};
const ALIAS_LOOKUP = {};
for (const [col, names] of Object.entries(FIELD_ALIASES)) names.forEach(n => { ALIAS_LOOKUP[n] = col; });
// Never store these, even if a site's form sends them.
const SENSITIVE = /pass(word|wd|code)?|pwd|secret|token|card_?(no|num|number)|credit_?card|cc_?num|cvv|cvc|ssn|aadhaar|pan_?number|captcha|_gotcha|csrf|nonce|(^|_)otp($|_)|(^|_)pin($|_)/i;

function normaliseSubmission(input) {
  const lead = {}, custom = {};
  for (let [k, v] of Object.entries(input || {})) {
    if (v === null || v === undefined || typeof v === 'object') continue;
    v = String(v).trim().slice(0, 5000);
    if (!v) continue;
    const key = k.toLowerCase().replace(/[\s\[\]]+/g, '_').replace(/_+$/, '');
    if (SENSITIVE.test(key)) continue;
    // Consent checkboxes ("I agree to receive updates", consent, opt-in, marketing...) are recorded as consent, not as data.
    if (/consent|agree|opt.?in|gdpr|dpdp|permission|marketing|newsletter|subscribe|accept/i.test(key) && !/email|mail/.test(key) ) {
      if (/^(1|on|yes|true|y|checked|agree|accepted|accept|i agree)$/i.test(v) || v.length > 3 && !/^(0|no|false|off)$/i.test(v)) {
        lead.consent_marketing = 1; lead.consent_text = (k.length > 6 ? k : 'Consent checkbox ticked').slice(0, 300);
      }
      continue;
    }
    // Builder-style names: form_fields[email] → email, Email-2 → email, "Phone Number" → phone_number
    const inner = (k.match(/\[([^\]]+)\]$/) || [])[1];
    const tries = [key, inner && inner.toLowerCase(), key.replace(/[-_]?\d+$/, ''), key.replace(/-/g, '_')].filter(Boolean);
    let col = null;
    for (const t of tries) if (ALIAS_LOOKUP[t]) { col = ALIAS_LOOKUP[t]; break; }
    // A "username" or "login" field that holds an email is the email; otherwise it's not a person's name.
    if (!col && /^(user_?name|login|user)$/.test(key)) { if (EMAIL_RE.test(v) && !lead.email) lead.email = v; continue; }
    // Sanity checks: a "whatsapp: yes" checkbox is not a phone number; a non-email in an email field is kept as a note.
    if (col === 'phone' && (v.replace(/\D/g, '').length < 6 || v.length > 40)) col = null;
    if (col === 'email' && !EMAIL_RE.test(v)) col = null;
    if (col) { if (!lead[col]) lead[col] = v; }
    else if (!key.startsWith('_')) custom[k.slice(0, 80)] = v;
  }
  if (lead.full_name) {
    const parts = lead.full_name.split(/\s+/);
    if (!lead.first_name) lead.first_name = parts[0];
    if (!lead.last_name && parts.length > 1) lead.last_name = parts.slice(1).join(' ');
  }
  delete lead.full_name;
  if (lead.email) lead.email = lead.email.toLowerCase();
  // Some sites put the email in an unrecognised field — find it.
  if (!lead.email) {
    for (const [k, v] of Object.entries(custom)) if (EMAIL_RE.test(v)) { lead.email = v.toLowerCase(); delete custom[k]; break; }
  }
  if (lead.email && !lead.company_name && !lead.website) {
    const domain = lead.email.split('@')[1];
    if (domain && !FREE_EMAIL.has(domain)) lead.website = domain;
  }
  if (Object.keys(custom).length) lead.custom = JSON.stringify(custom);
  return lead;
}

// Transparent, rule-based lead scoring (0–100).
function scoreLead(l) {
  let s = 0;
  const domain = (l.email || '').split('@')[1] || '';
  if (l.email && EMAIL_RE.test(l.email)) s += 10;
  if (domain && !FREE_EMAIL.has(domain) && !DISPOSABLE.has(domain)) s += 20;
  if (DISPOSABLE.has(domain)) s -= 30;
  if (l.phone) s += 15;
  if (l.company_name) s += 10;
  if (l.title && /(ceo|cto|cfo|coo|founder|owner|director|head|vp|vice president|president|partner|manager|chief)/i.test(l.title)) s += 15;
  if (l.message && l.message.length > 30) s += 10;
  if (l.message && /(price|pricing|quote|demo|buy|purchase|budget|urgent|asap|contract|proposal)/i.test(l.message)) s += 10;
  if (l.utm_campaign || l.utm_source) s += 5;
  if ((l.submissions || 1) > 1) s += 5 * Math.min(3, l.submissions - 1);
  return Math.max(0, Math.min(100, s));
}
function rateFromScore(score) {
  if (score >= Number(getSetting('lead_score_hot', 60))) return 'hot';
  if (score >= Number(getSetting('lead_score_warm', 30))) return 'warm';
  return 'cold';
}

function roundRobinUser() {
  const org = orgId();
  let users = q.all("SELECT id FROM users WHERE org_id=? AND active=1 AND password_hash!='' AND role IN ('sales','manager') ORDER BY id", org);
  if (!users.length) users = q.all("SELECT id FROM users WHERE org_id=? AND active=1 ORDER BY id", org);
  if (!users.length) return null;
  const last = Number(getSetting('rr_last_user', 0));
  const next = users.find(u => u.id > last) || users[0];
  setSetting('rr_last_user', next.id);
  return next.id;
}

/**
 * Create or merge a lead. Returns { lead, created, merged, contact_id }.
 * Duplicate rules: an open lead with the same email is updated (blank fields filled, submission count bumped);
 * if the email already belongs to a contact, the submission is logged on that contact's timeline too.
 */
function upsertLead(data, { form = null, ownerId = null, userId = null, source = null } = {}) {
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const org = orgId();
  if (data.consent_marketing) { data.consent_at = now; data.consent_source = form ? `Form: ${form.name}` : (source || 'API'); }
  const existing = data.email
    ? q.get("SELECT * FROM leads WHERE org_id=? AND email=? AND status NOT IN ('converted') ORDER BY id DESC LIMIT 1", org, data.email) : null;
  const contact = data.email ? q.get('SELECT id, owner_id FROM contacts WHERE org_id=? AND email=? LIMIT 1', org, data.email) : null;

  if (existing) {
    const patch = { updated_at: now, last_activity_at: now, submissions: (existing.submissions || 1) + 1 };
    for (const [k, v] of Object.entries(data)) {
      if (k === 'custom' || k === 'cf') {
        let merged = {};
        try { merged = { ...JSON.parse(existing[k] || '{}'), ...JSON.parse(v) }; } catch {}
        patch[k] = JSON.stringify(merged);
      } else if (k.startsWith('consent_')) { if (data.consent_marketing) patch[k] = v; } else if (k === 'message' && existing.message && v !== existing.message) {
        patch.message = `${existing.message}\n---\n${v}`.slice(0, 10000);
      } else if (v && !existing[k]) patch[k] = v;
    }
    if (existing.status === 'unqualified') patch.status = 'new';
    const merged = { ...existing, ...patch };
    patch.score = scoreLead(merged);
    patch.rating = rateFromScore(patch.score);
    if (existing.unsubscribed_at && data.consent_marketing) { patch.unsubscribed_at = null; unsuppress(existing.email); }
    q.update('leads', existing.id, patch);
    q.insert('activities', { type: 'system', subject: 'Submitted a form again' + (form ? ` (${form.name})` : ''),
      body: data.message || null, related_type: 'lead', related_id: existing.id, user_id: userId });
    if (contact) q.insert('activities', { type: 'system', subject: 'Submitted a website form', body: data.message || null,
      related_type: 'contact', related_id: contact.id });
    return { lead: q.get('SELECT * FROM leads WHERE id=? AND org_id=?', existing.id, org), created: false, merged: true, contact_id: contact && contact.id };
  }

  let owner = ownerId;
  if (!owner && contact && contact.owner_id) owner = contact.owner_id; // keep existing relationship owner
  if (!owner && form) owner = form.assign_mode === 'owner' && form.default_owner_id ? form.default_owner_id : roundRobinUser();
  if (!owner && !form && !userId) owner = roundRobinUser();
  if (!owner && userId) owner = userId;

  const row = { status: 'new', ...data, source: data.source || source || (form ? form.default_source : 'Manual'),
    owner_id: owner, form_id: form ? form.id : null, created_at: now, updated_at: now, last_activity_at: now };
  row.score = scoreLead(row);
  row.rating = rateFromScore(row.score);
  const id = q.insert('leads', row);
  q.insert('activities', { type: 'system', subject: form ? `Lead captured from "${form.name}"` : `Lead created (${row.source})`,
    body: data.message || null, related_type: 'lead', related_id: id, user_id: userId });
  if (contact) q.insert('activities', { type: 'system', subject: 'Submitted a website form (existing contact)',
    body: data.message || null, related_type: 'contact', related_id: contact.id });
  return { lead: q.get('SELECT * FROM leads WHERE id=? AND org_id=?', id, org), created: true, merged: false, contact_id: contact && contact.id };
}

// Suppression list (unsubscribes / erasures) — stored as hashes so erased people leave no readable email behind.
const emailHash = e => sha256(String(e || '').trim().toLowerCase());
function isSuppressed(email) { return !!(email && q.get('SELECT 1 FROM suppressions WHERE org_id=? AND email_hash=?', orgId(), emailHash(email))); }
function suppress(email, reason) { if (email) q.run('INSERT OR IGNORE INTO suppressions (org_id,email_hash,reason) VALUES (?,?,?)', orgId(), emailHash(email), reason); }
function unsuppress(email) { if (email) q.run("DELETE FROM suppressions WHERE org_id=? AND email_hash=? AND reason='unsubscribed'", orgId(), emailHash(email)); }

module.exports = { isSuppressed, suppress, unsuppress, emailHash, normaliseSubmission, scoreLead, rateFromScore, upsertLead, roundRobinUser, EMAIL_RE, FREE_EMAIL, DISPOSABLE };
