// Offline cache: app shell and course content are cached on install; audio is cached as played.
const VERSION = 'kouventa-0.4.0';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/audio.js', 'js/course.js', 'js/srs.js',
  'js/store.js', 'js/text.js', 'js/personalise.js', 'js/clips.js', 'js/diag.js', 'js/backup.js', 'content/el.json', 'content/es-AR.json', 'manifest.webmanifest', 'icon-180-v2.png', 'icon-192-v2.png', 'icon-512-v2.png', 'favicon-32-v2.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Network first for code and content so updates arrive; cache first for audio.
  const audio = url.pathname.includes('/audio/') && !url.pathname.endsWith('index.json');
  e.respondWith(audio
    ? caches.match(e.request).then(r => r || fetch(e.request).then(res => { const c = res.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); return res; }))
    : fetch(e.request).then(res => { if (res.ok) { const c = res.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); } return res; })
        .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
