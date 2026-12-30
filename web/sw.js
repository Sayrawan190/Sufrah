// الشبكة أول، والنسخة المحفوظة لو انقطع الاتصال. بيانات المستخدم (/api) ما تنحفظ هنا.
const CACHE = 'sufrah-1';
const SHELL = ['/', '/css/app.css', '/js/app.js', '/js/util.js', '/js/store.js', '/js/plate.js', '/js/screens.js',
  '/img/logo.svg', '/img/icon-192.png', '/fonts/baloo-arabic.woff2', '/fonts/baloo-latin.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || Response.error())));
});
self.addEventListener('push', (e) => {
  const d = e.data ? e.data.json() : { title: 'سفرة', body: '', url: '/' };
  e.waitUntil(self.registration.showNotification(d.title, {
    body: d.body, icon: '/img/icon-192.png', lang: 'ar', dir: 'rtl', tag: d.url, data: { url: d.url },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async (ws) => {
    if (!ws.length) return self.clients.openWindow(url);
    const w = await ws[0].focus();
    w.postMessage({ go: new URL(url).hash.slice(1) });
  }));
});
