'use strict';
// Minimal HTTP helpers: router, body parsing, responses, cookies.
const { URL } = require('node:url');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

class Router {
  constructor() { this.routes = []; }
  add(method, pattern, handler, opts = {}) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/\/:(\w+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
    this.routes.push({ method, re, keys, handler, opts });
  }
  get(p, h, o) { this.add('GET', p, h, o); }
  post(p, h, o) { this.add('POST', p, h, o); }
  put(p, h, o) { this.add('PUT', p, h, o); }
  patch(p, h, o) { this.add('PATCH', p, h, o); }
  delete(p, h, o) { this.add('DELETE', p, h, o); }
  match(method, pathname) {
    for (const r of this.routes) {
      if (r.method !== method) continue;
      const m = r.re.exec(pathname);
      if (m) {
        const params = {};
        r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
        return { ...r, params };
      }
    }
    return null;
  }
}

const MAX_BODY = 5 * 1024 * 1024;
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new HttpError(413, 'Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function parseBody(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  const type = (req.headers['content-type'] || '').toLowerCase();
  if (type.includes('application/json') || type.includes('text/plain')) {
    try { return JSON.parse(raw); } catch {
      if (type.includes('text/plain')) return { _raw: raw };
      throw new HttpError(400, 'Invalid JSON');
    }
  }
  if (type.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  if (type.includes('text/csv')) return { _raw: raw };
  try { return JSON.parse(raw); } catch { return { _raw: raw }; }
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  let payload = body, type = headers['Content-Type'];
  if (body !== null && typeof body === 'object' && !Buffer.isBuffer(body)) {
    payload = JSON.stringify(body); type = type || 'application/json; charset=utf-8';
  }
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type || 'text/plain; charset=utf-8', ...headers });
  res.end(payload);
}

function clientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (fwd && process.env.TRUST_PROXY === '1') return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || '';
}

function parseUrl(req) { return new URL(req.url, 'http://localhost'); }

module.exports = { Router, HttpError, parseBody, parseCookies, send, clientIp, parseUrl };
