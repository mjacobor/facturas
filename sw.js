// Guarda la app para abrirla sin conexión y recibe los avisos.
const CACHE = 'facturas-1';
const BASE = ['./', 'app.js', 'fotos.js', 'datos.js', 'config.js', 'estilo.css', 'manifest.webmanifest', 'lib/zxing.js', 'lib/zxing_reader.wasm', 'iconos/180.png', 'iconos/192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== CACHE).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const clave = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith((async () => {
    const c = await caches.open(CACHE), guardada = await c.match(clave, { ignoreSearch: true });
    if (guardada && u.pathname.includes('/lib/')) return guardada;
    try {
      const r = await fetch(e.request, { signal: guardada ? AbortSignal.timeout(4000) : undefined });
      if (r.ok) c.put(clave, r.clone());
      return r;
    } catch (err) { if (guardada) return guardada; throw err; }
  })());
});
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch (_) { /* aviso sin contenido */ }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Facturas', { body: d.texto || 'Hay novedades en tus facturas.', tag: d.envio, icon: 'iconos/192.png', data: { envio: d.envio || '' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const envio = e.notification.data.envio;
  e.waitUntil((async () => {
    const [v] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (v) { await v.focus(); v.postMessage({ abrir: envio }); } else await self.clients.openWindow('./?envio=' + encodeURIComponent(envio));
  })());
});
