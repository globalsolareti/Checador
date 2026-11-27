// Service worker: guarda la app en el celular para que abra sin señal.
// Al cambiar cualquier archivo de la app, sube VERSION para que los celulares descarguen la nueva.
const VERSION = 'checador-v3';
const ARCHIVOS = ['./', './index.html', './app.js', './config.js', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Solo archivos propios (GET, mismo origen): responde desde la caché y actualiza en segundo plano.
// Las llamadas al servidor (script.google.com) no pasan por aquí.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.open(VERSION).then(async c => {
    const enCache = await c.match(e.request, { ignoreSearch: true });
    const red = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => null);
    return enCache || (await red) || c.match('./index.html');
  }));
});
