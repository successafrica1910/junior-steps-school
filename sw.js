/* Offline cache. Bump VERSION whenever you change any file so devices pick up the update. */
const VERSION = 'jss-v5';
const FILES = ['./', 'index.html', 'app.css', 'core.js', 'start.js', 'manifest.webmanifest', 'icons/icon.svg',
  'modules/dashboard.js', 'modules/students.js', 'modules/finance.js', 'modules/reports.js', 'modules/audit.js', 'modules/academics.js', 'modules/attendance.js', 'modules/school.js', 'modules/settings.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== VERSION).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (u.pathname.includes('/api/') || e.request.headers.has('Authorization')) return; // sync calls always go to the network
  if (u.origin !== location.origin && !u.host.includes('fonts.')) return;
  e.respondWith(caches.match(e.request).then(hit => {
    const net = fetch(e.request).then(r => { if (r.ok || r.type === 'opaque') { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); } return r; }).catch(() => hit);
    return hit || net;
  }));
});
