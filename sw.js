// Offline cache: app shell and course content are cached on install; audio is cached as played.
const VERSION = 'kouventa-0.7.2';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/audio.js', 'js/course.js', 'js/srs.js',
  'js/store.js', 'js/text.js', 'js/personalise.js', 'js/clips.js', 'js/diag.js', 'js/news.js', 'js/backup.js', 'audio/index.json', 'content/el.json', 'content/es-AR.json', 'manifest.webmanifest', 'icon-180-v2.png', 'icon-192-v2.png', 'icon-512-v2.png', 'favicon-32-v2.png'];

// Fetch every file fresh, as one set, so an update is all or nothing.
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Always answer from the saved copy: opens instantly, works with no signal, and never mixes
  // old and new files. Updates arrive when this file's VERSION changes (checked on every open).
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(e.request);
      if (res.ok) c.put(e.request, res.clone());
      return res;
    } catch (err) {
      if (e.request.mode === 'navigate') return c.match('index.html');
      throw err;
    }
  }));
});
