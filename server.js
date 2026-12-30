'use strict';
// Munshi CRM — self-hosted, zero-dependency CRM. Run with: node server.js   (Node.js 22.5+)
//   CRM_MODE=single (default)  one company per installation
//   CRM_MODE=saas              many companies on one installation (self sign-up, platform console)
process.removeAllListeners('warning'); // hide the "SQLite is experimental" notice
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

loadEnv(path.join(__dirname, '.env'));
require('./src/secret').ensureKey(); // stop now, not on the first saved password, if the key is weak
const { q, db, getSetting, getPlatform, MODE, DATA_DIR, DB_PATH } = require('./src/db');
const { runAsOrg } = require('./src/context');
const { Router, HttpError, parseBody, send, parseUrl, clientIp } = require('./src/http');
const auth = require('./src/auth');
const { emit } = require('./src/services/events');
const { sendSystem } = require('./src/services/email');
const { notify } = require('./src/services/notify');
const sequences = require('./src/services/sequences');
const { localStamp } = require('./src/time');

const router = new Router();
for (const m of ['auth', 'crud', 'sales', 'admin', 'platform', 'public', 'docs']) require(`./src/routes/${m}`)(router);

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
const APP_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; manifest-src 'self'; worker-src 'self'";

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

function serveStatic(req, res, pathname, secure) {
  if (pathname === '/') pathname = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, pathname));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return false;
  let stat; try { stat = fs.statSync(file); } catch { return false; }
  if (!stat.isFile()) return false;
  const ext = path.extname(file);
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size, 'X-Content-Type-Options': 'nosniff' };
  if (pathname.startsWith('/embed/')) Object.assign(headers, { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=3600', 'Cross-Origin-Resource-Policy': 'cross-origin' });
  else if (ext === '.html') Object.assign(headers, { 'Content-Security-Policy': APP_CSP, 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-cache', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' });
  else headers['Cache-Control'] = 'no-cache';
  if (pathname === '/sw.js') headers['Service-Worker-Allowed'] = '/';
  if (secure) headers['Strict-Transport-Security'] = 'max-age=31536000';
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end(), true;
  fs.createReadStream(file).pipe(res);
  return true;
}

const TWO_FA_OK = /^\/api\/auth\//;

const server = http.createServer(async (req, res) => {
  const url = parseUrl(req);
  const pathname = url.pathname;
  const secure = req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted || process.env.COOKIE_SECURE === '1';
  try {
    if (pathname === '/healthz') return send(res, 200, { ok: true, mode: MODE });
    if (pathname === '/favicon.ico') return send(res, 301, '', { Location: '/favicon.svg' });
    const route = router.match(req.method, pathname);
    if (!route) {
      if (!pathname.startsWith('/api/') && (req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, pathname, secure)) return;
      throw new HttpError(404, pathname.startsWith('/api/') ? 'Unknown API endpoint' : 'Not found');
    }
    const user = auth.authenticate(req);
    if (!route.opts.public) {
      if (!user) throw new HttpError(401, 'Please sign in');
      // CSRF guard for cookie-authenticated writes: browsers can't add custom headers cross-site without CORS.
      if (user.viaCookie && req.method !== 'GET' && req.headers['x-crm'] !== '1') throw new HttpError(403, 'Missing X-CRM header');
      if (user.org_status === 'suspended' && !user.is_platform_admin) throw new HttpError(403, 'This account is suspended. Contact your provider.');
    }
    const body = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) ? await parseBody(req) : {};
    const query = Object.fromEntries(url.searchParams);
    const run = async () => {
      if (user && !route.opts.public) {
        if (!TWO_FA_OK.test(pathname) && !user.totp_enabled && getSetting('require_2fa', false) && pathname !== '/api/meta') throw new HttpError(403, 'Your company requires two-step sign-in. Turn it on under Settings → Security.');
      }
      return route.handler({ req, res, body, query, params: route.params, user, secure });
    };
    const result = user && !route.opts.public ? await runAsOrg(user.org_id, run, { ip: clientIp(req), userId: user.id }) : await run();
    if (res.headersSent || res.writableEnded) return;
    if (result === undefined) return send(res, 204, '');
    send(res, 200, result, { 'Cache-Control': 'no-store', ...(secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}) });
  } catch (e) {
    const status = e.status || (e.message && /UNIQUE constraint/.test(e.message) ? 409 : 500);
    if (status === 500) console.error(`[${req.method} ${pathname}]`, e);
    if (res.headersSent) return res.end();
    send(res, status, { error: status === 500 ? 'Something went wrong on the server' : e.message, ...(e.extra || {}) });
  }
});

// ---------------- Background jobs ----------------
async function reminders() {
  for (const org of q.all("SELECT id FROM orgs WHERE status='active'")) {
    await runAsOrg(org.id, async () => {
      const due = q.all("SELECT t.*, u.email AS assignee_email, u.name AS assignee_name FROM tasks t LEFT JOIN users u ON u.id=t.assigned_to WHERE t.org_id=? AND t.status='open' AND t.reminder_sent=0 AND t.due_at IS NOT NULL AND t.due_at <= ?", org.id, localStamp());
      for (const t of due) {
        q.run('UPDATE tasks SET reminder_sent=1 WHERE id=?', t.id);
        emit('task.due', 'task', t, null);
        if (t.assigned_to) notify(t.assigned_to, { kind: 'task', title: `Due now: ${t.title}`, body: t.due_at, link: '#/tasks' });
        if (t.assignee_email) {
          const base = process.env.PUBLIC_URL || getPlatform('public_url', '');
          sendSystem({ to: t.assignee_email, subject: `Reminder: ${t.title}`, text: `Hi ${t.assignee_name},\n\nThis task is due now (${t.due_at}):\n\n${t.title}\n${t.description || ''}${base ? `\n\nOpen the CRM: ${base}/#/tasks` : ''}` }).catch(e => console.error('[reminder]', e.message));
        }
      }
    });
  }
}
function retention() {
  for (const org of q.all('SELECT id FROM orgs')) runAsOrg(org.id, () => {
    const months = Number(getSetting('retention_months', 0)) || 0;
    if (!months) return;
    const cutoff = `datetime('now','-${months} months')`;
    const old = q.all(`SELECT id FROM leads WHERE org_id=? AND status!='converted' AND created_at < ${cutoff} AND COALESCE(last_activity_at, created_at) < ${cutoff}`, org.id);
    if (!old.length) return;
    q.tx(() => old.forEach(l => {
      q.run("DELETE FROM activities WHERE org_id=? AND related_type='lead' AND related_id=?", org.id, l.id);
      q.run("DELETE FROM tasks WHERE org_id=? AND related_type='lead' AND related_id=?", org.id, l.id);
      q.run("DELETE FROM enrollments WHERE org_id=? AND entity_type='lead' AND entity_id=?", org.id, l.id);
      q.run('DELETE FROM leads WHERE id=? AND org_id=?', l.id, org.id);
    }));
    q.insert('audit_log', { org_id: org.id, action: 'retention_cleanup', entity: 'leads', details: JSON.stringify({ deleted: old.length, months }) });
  });
}
function backup() {
  const dir = path.join(DATA_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `crm-${new Date().toISOString().slice(0, 10)}.sqlite`);
  if (!fs.existsSync(file)) { try { db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); } catch (e) { console.error('[backup]', e.message); } }
  const keep = Number(getPlatform('backup_keep_days', 14)) || 14;
  for (const f of fs.readdirSync(dir)) if (/^crm-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > keep * 864e5) fs.unlinkSync(path.join(dir, f));
}
function housekeeping() {
  q.run("DELETE FROM notifications WHERE created_at < datetime('now','-90 days')");
  retention();
  if (process.env.BACKUPS !== 'off') backup();
}
if (require.main === module || process.env.CRM_WORKERS === '1') {
  setInterval(() => reminders().catch(e => console.error('[worker]', e.message)), 60e3).unref();
  setInterval(() => sequences.tick().catch(e => console.error('[sequences]', e.message)), 60e3).unref();
  setInterval(housekeeping, 6 * 3600e3).unref();
  setTimeout(housekeeping, 30e3).unref();
}

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    const needsSetup = !q.get('SELECT 1 FROM users LIMIT 1');
    console.log(`Munshi CRM (${MODE === 'saas' ? 'multi-company' : 'single company'} mode) running at http://localhost:${PORT}${needsSetup ? '  → open it to create the owner account' : ''}`);
    if (!process.env.PUBLIC_URL) console.log('Tip: set PUBLIC_URL in .env to your CRM’s https address so email links, quote links and booking pages work.');
  });
}
module.exports = server;
module.exports.jobs = { reminders, retention, backup, sequences: sequences.tick };
