// Minimal service worker: caches the app shell only. Patient data (/api) is NEVER cached.
const CACHE = 'clinic-shell-v2';
const SHELL = ['/', '/styles.css', '/js/core.js', '/js/dashboard.js', '/js/patients.js', '/js/followups.js', '/js/analytics.js', '/js/admin.js', '/js/boot.js', '/vendor/chart.umd.js', '/vendor/qrcode.js', '/icon.svg'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  // network-first so updates arrive immediately; fall back to cache when offline
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then(m => m || caches.match('/'))));
});
