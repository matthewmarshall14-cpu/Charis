// Offline support: keeps the app and the built-in translations on the phone.
const CACHE = 'charis-v27';
// The Atlas's map files are large and rarely change: they keep their own cache across releases.
const MAP = 'charis-map-v1', MAPFILES = /\/data\/(atlas|terrain)/;
const SHELL = ['./', 'index.html', 'styles.css', 'app.js', 'books.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'data/bsb.json', 'data/para.json',
  'fonts/title/allura.woff2', 'fonts/title/josefin-sans.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== MAP).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Online translation services are never cached (publisher terms).
  if (/api\.esv\.org|api\.nlt\.to|api\.bible/.test(url.hostname)) return;
  const sameOrigin = url.origin === location.origin;
  const fonts = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !fonts) return;
  // App code: network first so updates arrive; Bible data and fonts: cache first.
  const codeFile = sameOrigin && !url.pathname.includes('/data/') && !url.pathname.includes('/icons/');
  e.respondWith((async () => {
    const cache = await caches.open(sameOrigin && MAPFILES.test(url.pathname) ? MAP : CACHE);
    if (codeFile) {
      try { const r = await fetch(e.request); if (r.ok && !url.search) cache.put(e.request, r.clone()); return r; }
      catch { return (await cache.match(e.request)) || (await cache.match('index.html')); }
    }
    const hit = await cache.match(e.request);
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok || r.type === 'opaque') cache.put(e.request, r.clone());
    return r;
  })());
});
