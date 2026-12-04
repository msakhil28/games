// Service worker: network-first so updates show up immediately when online, cache fallback for offline play.
// VERSION is stamped with the commit SHA on every deploy (see .github/workflows/pages.yml).
const VERSION = 'cardroom-v8';
const FILES = ['./', 'index.html', 'styles.css', 'newgames.css', 'glass.css', 'store.js', 'poker.js', 'blackjack.js', 'app.js', 'sfx.js', 'ui.js', 'fonts/cinzel-700.woff2', 'fonts/inter-var.woff2',
  'vendor/peerjs.min.js', 'vendor/qrcode.js', 'vendor/jsqr.js', 'net.js', 'voice.js', 'mp-host.js', 'mp-poker.js', 'mp-blackjack.js', 'mp-games.js', 'mp.js', 'ludo.js', 'business.js', 'catan.js', 'tambola.js', 'rummy.js', 'carrom.js', 'sequence.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png', 'icons/icon.svg', 'icons/favicon-32.png',
  'cards/S-A.svg', 'cards/S-2.svg', 'cards/S-3.svg', 'cards/S-4.svg', 'cards/S-5.svg', 'cards/S-6.svg', 'cards/S-7.svg', 'cards/S-8.svg', 'cards/S-9.svg', 'cards/S-10.svg', 'cards/S-J.svg', 'cards/S-Q.svg', 'cards/S-K.svg', 'cards/H-A.svg', 'cards/H-2.svg', 'cards/H-3.svg', 'cards/H-4.svg', 'cards/H-5.svg', 'cards/H-6.svg', 'cards/H-7.svg', 'cards/H-8.svg', 'cards/H-9.svg', 'cards/H-10.svg', 'cards/H-J.svg', 'cards/H-Q.svg', 'cards/H-K.svg', 'cards/C-A.svg', 'cards/C-2.svg', 'cards/C-3.svg', 'cards/C-4.svg', 'cards/C-5.svg', 'cards/C-6.svg', 'cards/C-7.svg', 'cards/C-8.svg', 'cards/C-9.svg', 'cards/C-10.svg', 'cards/C-J.svg', 'cards/C-Q.svg', 'cards/C-K.svg', 'cards/D-A.svg', 'cards/D-2.svg', 'cards/D-3.svg', 'cards/D-4.svg', 'cards/D-5.svg', 'cards/D-6.svg', 'cards/D-7.svg', 'cards/D-8.svg', 'cards/D-9.svg', 'cards/D-10.svg', 'cards/D-J.svg', 'cards/D-Q.svg', 'cards/D-K.svg', 'cards/B-1.svg', 'cards/J-1.svg', 'cards/J-2.svg'];

// cache: 'reload' bypasses the browser's HTTP cache, so a new version never precaches stale files.
// Files are cached one by one: a single missing file must never block an update from installing.
self.addEventListener('install', e => e.waitUntil((async () => {
  const c = await caches.open(VERSION);
  await Promise.allSettled(FILES.map(async f => {
    const res = await fetch(new Request(f, { cache: 'reload' }));
    if (res.ok) await c.put(f, res);
  }));
  await self.skipWaiting();
})()));

self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith((async () => {
    try {
      // 'no-cache' revalidates with the server (cheap 304 when unchanged) instead of trusting the HTTP cache.
      const res = await fetch(req, { cache: 'no-cache' });
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    } catch {
      return (await caches.match(req, { ignoreSearch: true }))
        || (req.mode === 'navigate' ? caches.match('index.html') : Response.error());
    }
  })());
});
