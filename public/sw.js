// يحفظ التطبيق كاملًا على الجهاز، فيفتح فورًا ودون إنترنت. البيانات نفسها يديرها own.js
// FILES تكتبها scripts/stamp.mjs: كل ملف وبصمته. إن وصل ملف واحد من إصدار آخر أثناء النشر رُفض الإصدار كله، وتُعاد المحاولة لاحقًا
const FILES = {"/app.css":"2cd490002d30b8a2","/app.js":"c81002f51005c86d","/fonts/alexandria-arabic-500.woff2":"e13faa787bdbbf46","/fonts/alexandria-arabic-700.woff2":"68763e94048e6098","/fonts/alexandria-latin-500.woff2":"81ee3f3dee6f2824","/fonts/alexandria-latin-700.woff2":"58a795f35ea65d2d","/fonts/plex-arabic-400.woff2":"1b4244b65b40e531","/fonts/plex-arabic-500.woff2":"66dfef7fda7e5d9c","/fonts/plex-arabic-700.woff2":"2a44540776d2bd5c","/fonts/plex-latin-400.woff2":"637eacdd0dcd5583","/fonts/plex-latin-500.woff2":"9cd282e7e02316d0","/fonts/plex-latin-700.woff2":"5d0e7d15ab9cf994","/icon-180.png":"c2fde6a0ab686e27","/icon-192.png":"966dff96baed72e6","/icon-512.png":"ee149034aaad5e78","/icon-mask.png":"2bafc4b0567ce436","/":"9234333b4ac5e0ae","/manifest.webmanifest":"2c1a01dd3a5e24ca","/own.js":"472822098a1f0610","/parse.js":"08a6cb4d43991e05"};
const VERSION = '981f1c1a5d', CACHE = 'visa-' + VERSION;
const IMG = 'visa-img';
const hash = async r => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await r.arrayBuffer()))].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
addEventListener('install', e => e.waitUntil((async () => {
  const got = await Promise.all(Object.entries(FILES).map(async ([f, h]) => { const r = await fetch(new Request(f, { cache: 'no-cache' })); if (!r.ok || await hash(r.clone()) !== h) throw new Error('ملف من إصدار آخر: ' + f); return [f, r]; }));
  const c = await caches.open(CACHE); await Promise.all(got.map(([f, r]) => c.put(f, r))); await skipWaiting();
})()));
addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== IMG).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.startsWith('/api/blob/')) return e.respondWith(image(e.request));
  if (u.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? '/' : u.pathname; if (!FILES[key]) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(key)).then(r => r || fetch(e.request)));
});
// صور المحادثات تبقى على الجهاز بعد أول عرض، بحد أقصى 400 صورة
async function image(req) {
  const c = await caches.open(IMG), had = await c.match(req); if (had) return had;
  const r = await fetch(req);
  if (r.ok) { await c.put(req, r.clone()); const ks = await c.keys(); if (ks.length > 400) await Promise.all(ks.slice(0, ks.length - 400).map(k => c.delete(k))); }
  return r;
}
addEventListener('push', e => e.waitUntil((async () => {
  let d = { title: 'راجع المبالغ غير المسددة', body: 'افتح التطبيق لمعرفة التفاصيل' };
  try { const r = await fetch('/api/due', { cache: 'no-store' }); if (r.ok) d = await r.json(); else if (r.status === 401) d.body = 'سجّل الدخول من جديد لتظهر التفاصيل'; } catch {}
  try { d.count ? await navigator.setAppBadge?.(d.count) : d.count === 0 && await navigator.clearAppBadge?.(); } catch {}
  await registration.showNotification(d.title, { body: d.body, icon: '/icon-192.png', tag: 'due', renotify: true, lang: 'ar', dir: 'rtl' });
})()));
addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.matchAll({ type: 'window' }).then(l => l[0] ? l[0].focus() : clients.openWindow('/'))); });
