// Conexión con el servidor y almacenamiento en el teléfono.
import { API } from './config.js';

export const sesion = {
  get: () => JSON.parse(localStorage.getItem('sesion') || 'null'),
  set: v => (v ? localStorage.setItem('sesion', JSON.stringify(v)) : localStorage.removeItem('sesion')),
};
/** Lanza Error con .codigo; 'red' significa que no hubo respuesta y conviene reintentar. */
export async function api(accion, datos = {}) {
  let r;
  try {
    // Sin cabeceras propias: Apps Script no responde a la verificación previa (CORS) que provocarían.
    const h = await fetch(API, { method: 'POST', body: JSON.stringify({ accion, sesion: sesion.get()?.sesion, ...datos }), signal: AbortSignal.timeout(90000) });
    r = await h.json();
  } catch (_) { throw Object.assign(new Error('No hay conexión con el servidor.'), { codigo: 'red' }); }
  if (r.ok) return r;
  if (r.codigo === 'sesion') { sesion.set(null); dispatchEvent(new Event('sin-sesion')); }
  throw Object.assign(new Error(r.error), { codigo: r.codigo });
}

// IndexedDB: 'envios' guarda el borrador y lo que falta subir, con las fotos como ArrayBuffer.
const abierta = new Promise((ok, mal) => {
  const p = indexedDB.open('facturas', 1);
  p.onupgradeneeded = () => p.result.createObjectStore('envios', { keyPath: 'id' });
  p.onsuccess = () => ok(p.result); p.onerror = () => mal(p.error);
});
const op = async (modo, f) => {
  const t = (await abierta).transaction('envios', modo), r = f(t.objectStore('envios'));
  return new Promise((ok, mal) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => mal(t.error); });
};
export const local = {
  todos: () => op('readonly', s => s.getAll()), leer: id => op('readonly', s => s.get(id)),
  guardar: x => op('readwrite', s => s.put(x)), borrar: id => op('readwrite', s => s.delete(id)),
};
export const aBase64 = buf => new Promise(ok => { const l = new FileReader(); l.onload = () => ok(l.result.split(',')[1]); l.readAsDataURL(new Blob([buf])); });
export const id = () => crypto.randomUUID();
