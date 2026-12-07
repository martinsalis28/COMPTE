// Mode hors connexion : l'appli est gardée sur le téléphone.
// Après une mise à jour des fichiers, change ce numéro pour que le téléphone la récupère.
const V = 'carnet-2.1.0';
const FILES = ['./', 'index.html', 'app.js', 'calc.js', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V)
    .then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('carnet-') && k !== V).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(
    caches.match(r, { ignoreSearch: true }).then(m => m || fetch(r).catch(() =>
      r.mode === 'navigate' ? caches.match('index.html') : Response.error()))
  );
});
