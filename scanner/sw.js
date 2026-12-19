/* Escáner de cartas: funciona sin esperar a la red.
 * - La app (html, js, iconos): primero la red; si no hay, la copia guardada.
 * - La base de cartas (data/): la copia guardada al momento y se actualiza por detrás.
 * - El lector de texto y las fuentes: se guardan la primera vez que se usan. */
const SHELL = 'escaner-app-v2', DATA = 'escaner-datos-v1', EXT = 'escaner-ext-v1';
const SHELL_FILES = ['./', 'index.html', 'app.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(SHELL).then(c => c.addAll(SHELL_FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => ![SHELL, DATA, EXT].includes(k)).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const c = await caches.open(SHELL);
  try { const r = await fetch(req); if (r.ok) c.put(req, r.clone()); return r; }
  catch (e) { return (await c.match(req, {ignoreSearch: true})) || Response.error(); }
}
async function staleWhileRevalidate(req, name) {
  const c = await caches.open(name), hit = await c.match(req, {ignoreSearch: true});
  const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => null);
  return hit || (await net) || Response.error();
}
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.origin === location.origin) {
    if (u.pathname.includes('/data/')) e.respondWith(staleWhileRevalidate(new Request(u.origin + u.pathname), DATA));
    else e.respondWith(networkFirst(req));
    return;
  }
  if (/tesseract|tessdata|fonts\.(googleapis|gstatic)\.com/.test(req.url)) e.respondWith(staleWhileRevalidate(req, EXT));
});
