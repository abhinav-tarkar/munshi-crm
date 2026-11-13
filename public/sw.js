// Service worker: lets the CRM be installed as an app on phones and desktops, and loads the app shell instantly.
// API calls always go to the network — customer data is never cached on the device.
const CACHE = 'crm-shell-v2';
const SHELL = ['/', '/index.html', '/css/app.css', '/js/core.js', '/js/qr.js', '/js/records.js', '/js/pipeline.js', '/js/dashboard.js', '/js/sequences.js', '/js/settings.js', '/js/console.js', '/js/main.js', '/favicon.svg', '/manifest.webmanifest'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !SHELL.includes(url.pathname)) return;
  // Network first (always fresh after an update), cache as offline fallback.
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request)));
});
