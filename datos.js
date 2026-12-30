// Conexión con el servidor y almacenamiento en el teléfono.
import { API } from './config.js';

export const sesion = {
  get: () => JSON.parse(localStorage.getItem('sesion') || 'null'),
  set: v => (v ? localStorage.setItem('sesion', JSON.stringify(v)) : localStorage.removeItem('sesion')),
};
const subidas = new Set();
/** Corta las subidas a medias: tras una pausa larga del iPhone suelen quedar colgadas. El servidor no repite lo que ya recibió. */
export const cortarSubidas = () => subidas.forEach(c => c.abort());
/** Lanza Error con .codigo; 'red' significa que no hubo respuesta y conviene reintentar. */
export async function api(accion, datos = {}) {
  let r; const c = new AbortController(), reloj = setTimeout(() => c.abort(), 90000), sube = accion === 'foto' || accion === 'enviar';
  if (sube) subidas.add(c);
  try {
    // Sin cabeceras propias: Apps Script no responde a la verificación previa (CORS) que provocarían.
    const h = await fetch(API, { method: 'POST', body: JSON.stringify({ accion, sesion: sesion.get()?.sesion, ...datos }), signal: c.signal });
    r = await h.json();
  } catch (_) { throw Object.assign(new Error('No hay conexión con el servidor.'), { codigo: 'red' }); }
  finally { clearTimeout(reloj); subidas.delete(c); }
  if (r.ok) return r;
  if (r.codigo === 'sesion') { sesion.set(null); dispatchEvent(new Event('sin-sesion')); }
  throw Object.assign(new Error(r.error), { codigo: r.codigo });
}

// IndexedDB: 'envios' guarda el borrador y lo que falta subir; 'vistas', copias livianas de las fotos ya enviadas.
const abierta = new Promise((ok, mal) => {
  const p = indexedDB.open('facturas', 2);
  p.onupgradeneeded = () => ['envios', 'vistas'].forEach(n => { if (!p.result.objectStoreNames.contains(n)) p.result.createObjectStore(n, { keyPath: 'id' }); });
  p.onsuccess = () => { p.result.onversionchange = () => p.result.close(); ok(p.result); }; p.onerror = () => mal(p.error);
});
const op = async (modo, f, donde = 'envios') => {
  const t = (await abierta).transaction(donde, modo), r = f(t.objectStore(donde));
  return new Promise((ok, mal) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => mal(t.error); });
};
export const local = {
  todos: () => op('readonly', s => s.getAll()), leer: id => op('readonly', s => s.get(id)),
  guardar: x => op('readwrite', s => s.put(x)), borrar: id => op('readwrite', s => s.delete(id)),
};
const MAX_VISTAS = 150;
export const guardadas = {
  leer: id => op('readonly', s => s.get(id), 'vistas').then(r => r?.datos).catch(() => null),
  /** Guarda la copia y borra las más viejas cuando pasan del máximo. */
  async poner(id, datos) {
    try {
      await op('readwrite', s => s.put({ id, datos, t: Date.now() }), 'vistas');
      if (await op('readonly', s => s.count(), 'vistas') <= MAX_VISTAS) return;
      const todas = (await op('readonly', s => s.getAll(), 'vistas')).sort((a, b) => b.t - a.t);
      await op('readwrite', s => todas.slice(MAX_VISTAS - 20).forEach(x => s.delete(x.id)), 'vistas');
    } catch (_) { /* sin espacio: se pedirá al servidor */ }
  },
  vaciar: () => op('readwrite', s => s.clear(), 'vistas').catch(() => {}),
};
export const aBase64 = buf => new Promise(ok => { const l = new FileReader(); l.onload = () => ok(l.result.split(',')[1]); l.readAsDataURL(new Blob([buf])); });
export const id = () => crypto.randomUUID();
