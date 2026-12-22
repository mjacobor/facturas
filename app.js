import { VAPID_PUBLICA } from './config.js';
import { api, sesion, local, aBase64, id } from './datos.js';
import { preparar } from './fotos.js';

const $vista = document.getElementById('vista'), $barra = document.getElementById('barra'), $aviso = document.getElementById('aviso');
const iOS = /iPhone|iPad|iPod/.test(navigator.userAgent), instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const FOTO = 'Necesita otra foto', PENDIENTES = ['En espera', 'Procesando'], VALIDACIONES = ['No Validado', 'No encontrado', 'Error RNC', 'Error NCF', 'Validado'];
const PAGINA_DGII = 'https://dgii.gov.do/app/WebApps/ConsultasWeb2/ConsultasWeb/consultas/ncf.aspx';
let ruta = { v: 'nueva' }, datos = null, enCola = [], sinRed = false, borrador = null, quieta = false;

// ---------- Utilidades ----------
/** Crea elementos. El texto entra siempre como texto, nunca como HTML. */
function h(tag, atr, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(atr || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'value') e.value = v; else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...hijos.flat(9).filter(x => x != null && x !== false && x !== ''));
  return e;
}
let reloj;
function decir(t) { $aviso.textContent = t; $aviso.className = 'ver'; clearTimeout(reloj); reloj = setTimeout(() => { $aviso.className = ''; }, 4200); }
const monto = n => (n == null || n === '' ? '' : 'RD$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fecha = iso => { if (!iso) return ''; const [a, m, d] = iso.slice(0, 10).split('-').map(Number); return (iso.length > 10 ? new Date(iso) : new Date(a, m - 1, d)).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }); }; // con hora: el día local, no el UTC
const cuando = iso => { const d = new Date(iso); return (d.toDateString() === new Date().toDateString() ? 'hoy' : 'el ' + d.toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })) + ' a las ' + d.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' }); };
const url = buf => { const u = URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' })); setTimeout(() => URL.revokeObjectURL(u), 6e5); return u; };
/** Evita toques dobles mientras algo está en curso y muestra el error si falla. */
const accion = f => async ev => {
  const b = ev.currentTarget; if (b.disabled) return; b.disabled = true;
  try { await f(ev); } catch (e) { decir(e.message || 'Algo falló. Intenta de nuevo.'); } finally { b.disabled = false; }
};
function ir(v, extra) { ruta = { v, ...extra }; quieta = false; pintar(); scrollTo(0, 0); }

// ---------- Subidas ----------
let subiendo = false;
async function subirCola() {
  if (subiendo || !sesion.get()) return; subiendo = true;
  try {
    for (const x of (await local.todos()).filter(y => y.id !== 'borrador' && !y.error)) {
      try { await subirUno(x); sinRed = false; }
      catch (e) {
        if (['red', 'ocupado', 'sistema'].includes(e.codigo)) { sinRed = true; break; }
        if (e.codigo === 'sesion') break;
        x.error = e.message; await local.guardar(x);
      }
    }
  } finally { subiendo = false; }
  await refrescar();
}
async function subirUno(x) {
  for (const f of x.fotos) {
    if (f.subida) continue;
    await api('foto', { envio: x.id, foto: f.id, base64: await aBase64(f.datos) });
    f.subida = true; await local.guardar(x);
  }
  try { await api('enviar', { envio: x.id, fotos: x.fotos.map(f => f.id), nota: x.nota }); }
  catch (e) { if (e.codigo === 'faltan' && x.fotos.every(f => f.datos)) { x.fotos.forEach(f => { f.subida = false; }); await local.guardar(x); e.codigo = 'red'; } throw e; }
  await local.borrar(x.id);
}
async function refrescar() {
  if (!sesion.get()) return;
  enCola = (await local.todos()).filter(x => x.id !== 'borrador');
  try { datos = await api('lista'); sinRed = false; localStorage.setItem('lista', JSON.stringify(datos)); } catch (e) { if (e.codigo === 'red') sinRed = true; }
  if (quieta || ruta.v === 'nueva') pintarBarra(); else pintar(true);
}

// ---------- Entrada ----------
function vistaInstalar() {
  return [h('h1', null, 'Instala la app'), h('p', { class: 'sub' }, 'Así se abre como cualquier otra app y puede enviarte avisos.'),
    h('div', { class: 'nota' }, h('ol', null, h('li', null, 'Abre esta página en Safari.'), h('li', null, 'Toca el botón Compartir (el cuadro con la flecha hacia arriba).'),
      h('li', null, 'Elige "Agregar a inicio" y confirma.'), h('li', null, 'Abre Facturas desde la pantalla de inicio y escribe tu código.'))),
    h('button', { class: 'texto', onclick: () => { sessionStorage.setItem('navegador', '1'); pintar(); } }, 'Seguir en el navegador, sin avisos')];
}
function vistaEntrar() {
  const c = h('input', { autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go' });
  const entrar = async () => {
    if (!c.value.trim()) return decir('Escribe tu código.');
    const r = await api('entrar', { codigo: c.value });
    sesion.set({ sesion: r.sesion, nombre: r.nombre, admin: r.admin });
    navigator.storage?.persist?.(); quieta = false; $aviso.className = '';
    ir(puedeAvisar() && Notification.permission === 'default' ? 'avisos' : 'nueva'); refrescar();
  };
  const b = h('button', { class: 'fuerte', onclick: accion(entrar) }, 'Entrar');
  c.addEventListener('keydown', e => { if (e.key === 'Enter') b.click(); });
  quieta = true;
  return [h('h1', null, 'Facturas'), h('p', { class: 'sub' }, 'Escribe el código que te dieron. Solo hace falta una vez.'), h('label', { class: 'campo' }, 'Tu código', c), b];
}
const puedeAvisar = () => 'PushManager' in window && 'Notification' in window && !!VAPID_PUBLICA;
async function activarAvisos() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('Los avisos quedaron apagados. Puedes encenderlos en Ajustes > Notificaciones > Facturas.');
  const r = await navigator.serviceWorker.ready, k = Uint8Array.from(atob(VAPID_PUBLICA.replace(/-/g, '+').replace(/_/g, '/')), x => x.charCodeAt(0));
  const s = await r.pushManager.getSubscription() || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
  await api('suscribir', { suscripcion: s.toJSON() });
  if (datos) datos.avisos = true;
  decir('Avisos activados.');
}
function vistaAvisos() {
  return [h('h1', null, 'Activa los avisos'), h('p', { class: 'sub' }, 'Te avisamos solo cuando una factura tenga un problema: si hace falta otra foto, si está duplicada o si fue rechazada.'),
    h('div', { class: 'pila' }, h('button', { class: 'fuerte', onclick: accion(async () => { await activarAvisos(); ir('nueva'); }) }, 'Activar avisos'),
      h('button', { class: 'texto', onclick: () => ir('nueva') }, 'Ahora no'))];
}

// ---------- Nueva factura ----------
// El borrador es una lista de facturas. Cada foto entra como factura aparte: unirlas es siempre una decisión explícita.
const MAX_FOTOS = 12, MAX_FACTURAS = 20;
const vacio = () => ({ modo: 'nueva', comun: '', facturas: [] });
const factura = (fotos, mas) => ({ id: id(), nota: '', fotos, ...mas });
const clavesDe = f => [...new Set(f.fotos.flatMap(x => x.claves || []))];
let relojNota;
async function guardarBorrador() { clearTimeout(relojNota); if (borrador.facturas.length) await local.guardar({ ...borrador, id: 'borrador' }); else await local.borrar('borrador'); }
const cambio = () => { guardarBorrador(); pintar(); };
/** Convierte los borradores de la versión anterior, que eran una sola factura. */
function leerBorrador(b) {
  if (!b) return vacio();
  if (b.facturas) return b;
  return b.fotos?.length ? { ...vacio(), modo: b.envio ? 'corregir' : 'nueva', razon: b.razon, facturas: [factura(b.fotos, { nota: b.nota || '', envio: b.envio })] } : vacio();
}
/** Dónde va una foto nueva: con la que tenga el mismo QR, con la factura indicada, o en una propia. */
function colocar(foto, destino) {
  const b = borrador, igual = foto.claves?.length === 1 && b.facturas.find(f => clavesDe(f).includes(foto.claves[0]));
  if (igual && igual !== destino) { igual.fotos.push(foto); return 'Esa foto es de una factura que ya estaba en la lista. Las uní.'; }
  if (destino && (!foto.claves?.length || !clavesDe(destino).length || clavesDe(destino).includes(foto.claves[0]))) { destino.fotos.push(foto); return ''; }
  b.facturas.push(factura([foto], { nota: b.comun }));
  return destino ? 'Esa foto tiene el QR de otra factura. La puse aparte.' : '';
}
async function agregar(archivos, destino) {
  let dicho = '';
  for (const [i, a] of archivos.entries()) {
    if (destino ? destino.fotos.length >= MAX_FOTOS : borrador.facturas.length >= MAX_FACTURAS) { dicho = destino ? `El máximo es ${MAX_FOTOS} fotos por factura.` : `Envía estas ${MAX_FACTURAS} y sigue con las demás.`; break; }
    decir(archivos.length > 1 ? `Revisando la foto ${i + 1} de ${archivos.length}…` : 'Revisando la foto…');
    try { dicho = colocar({ id: id(), ...await preparar(a) }, destino) || dicho; await guardarBorrador(); }
    catch (_) { dicho = 'No se pudo abrir una de las fotos. Tómala otra vez.'; continue; }
    pintar();
  }
  if (dicho) decir(dicho); else $aviso.className = '';
}
function botonFoto(texto, clase, extra, destino) {
  const i = h('input', { type: 'file', accept: 'image/*', 'aria-label': texto, ...extra, onchange: async () => { const f = [...i.files]; i.value = ''; await agregar(f, destino); } });
  return h('div', { class: 'boton archivo ' + clase }, texto, i);
}
const traer = async (envio, foto) => Uint8Array.from(atob((await api('ver', { envio, foto })).base64), c => c.charCodeAt(0)).buffer;
/** Trae al teléfono las fotos de una factura ya enviada y pone cada una aparte. */
async function separarEnviada(x) {
  if (borrador.facturas.length && !confirm('Tienes facturas sin enviar. ¿Descartarlas y separar esta?')) return;
  const b = vacio(); b.modo = 'separar';
  for (const [i, f] of x.fotos.entries()) {
    decir(`Trayendo la foto ${i + 1} de ${x.fotos.length}…`);
    const datos = await traer(x.id, f);
    const foto = { ...await preparar(new Blob([datos], { type: 'image/jpeg' })), datos };
    const igual = foto.claves.length === 1 && b.facturas.find(y => clavesDe(y).includes(foto.claves[0]));
    if (igual) igual.fotos.push({ id: id(), ...foto }); else b.facturas.push(factura([{ id: id(), ...foto }], { nota: x.nota || '' }));
    // La primera sigue siendo el mismo envío si aún espera corrección; las demás son nuevas.
    if (x.estado === FOTO && (!i || igual?.envio)) { const g = igual || b.facturas[0]; g.envio = x.id; Object.assign(g.fotos.at(-1), { id: f, subida: true }); }
  }
  borrador = b; await guardarBorrador(); $aviso.className = ''; ir('nueva');
}
async function enviar() {
  const b = borrador, mal = b.facturas.findIndex(f => clavesDe(f).length > 1);
  if (mal >= 0) throw new Error(b.facturas[mal].fotos.length > 1 ? `En la factura ${mal + 1} hay fotos de facturas distintas. Sepáralas para enviar.` : `En la foto de la factura ${mal + 1} hay varias facturas. Toma una foto de cada una.`);
  const n = b.facturas.length, creado = new Date().toISOString();
  for (const f of b.facturas) await local.guardar({ id: f.envio || f.id, nota: f.nota.trim(), creado, fotos: f.fotos }); // mismo id si se repite: no se duplica
  borrador = vacio(); await guardarBorrador();
  ir('mias'); decir(n > 1 ? `Guardadas las ${n}. Puedes seguir con otras.` : 'Guardada. Puedes seguir con la próxima.'); subirCola();
}
function vistaNueva() {
  const b = borrador, fs = b.facturas, n = fs.length, corregir = b.modo === 'corregir' && n === 1, notas = [];
  const estado = f => !f.datos ? h('span', { class: 'chico' }, 'Enviada antes') : f.borrosa ? h('span', { class: 'alerta' }, 'Se ve borrosa. Mejor tómala otra vez.')
    : f.claves?.length > 1 ? h('span', { class: 'alerta' }, `Hay ${f.claves.length} facturas en esta foto. Toma una foto de cada una.`) : f.claves?.length || f.qr ? h('span', { class: 'bien' }, 'QR leído') : h('span', { class: 'chico' }, 'Nítida');
  const tarjetaFactura = (f, i) => {
    const m = f.fotos.length, mover = (k, d) => { [f.fotos[k], f.fotos[k + d]] = [f.fotos[k + d], f.fotos[k]]; cambio(); };
    const foto = (x, k) => h('div', { class: 'foto' }, x.datos ? h('img', { src: url(x.datos), alt: `Factura ${i + 1}, foto ${k + 1}` }) : imagen(f.envio, x.id, 'Foto ' + (k + 1)),
      h('div', null, h('b', null, m > 1 ? `Foto ${k + 1} de ${m}` : n > 1 ? `Factura ${i + 1}` : 'Factura'), estado(x),
        h('div', { class: 'botones' }, k > 0 && h('button', { 'aria-label': 'Subir', onclick: () => mover(k, -1) }, '↑'), k < m - 1 && h('button', { 'aria-label': 'Bajar', onclick: () => mover(k, 1) }, '↓'),
          h('button', { class: 'quitar', onclick: () => { f.fotos.splice(k, 1); if (!f.fotos.length) fs.splice(i, 1); cambio(); } }, 'Quitar'))));
    const nota = h('input', { value: f.nota, maxlength: 300, placeholder: 'Ej.: decoración para un evento', 'data-nota': '', oninput: e => { f.nota = e.target.value; f.propia = !!f.nota; clearTimeout(relojNota); relojNota = setTimeout(guardarBorrador, 400); } });
    notas.push([f, nota]);
    return h('div', { class: 'recibo' }, m > 1 && n > 1 && h('b', { class: 'cab' }, `Factura ${i + 1}`), f.fotos.map(foto),
      clavesDe(f).length > 1 && m > 1 && h('p', { class: 'alerta' }, 'Estas fotos tienen QR de facturas distintas. Sepáralas para enviar.'),
      h('label', { class: 'campo' }, 'Concepto: ¿para qué fue? (opcional)', nota),
      h('div', { class: 'acciones' }, !corregir && botonFoto('Agregar otra parte', 'enlace', { capture: 'environment' }, f),
        !corregir && i > 0 && m === 1 && h('button', { class: 'texto', onclick: () => {
          if (new Set([...clavesDe(fs[i - 1]), ...clavesDe(f)]).size > 1) return decir('No se pueden unir: tienen QR de facturas distintas.');
          fs[i - 1].fotos.push(...f.fotos); fs[i - 1].nota ||= f.nota; fs.splice(i, 1); cambio();
        } }, 'Unir con la anterior'),
        m > 1 && h('button', { class: 'texto', onclick: accion(async () => {
          const resto = []; // las ya enviadas pertenecen a otro envío: se copian con identidad nueva
          for (const x of f.fotos.slice(1)) resto.push(factura([x.subida ? { ...x, datos: x.datos || await traer(f.envio, x.id), id: id(), subida: false } : x], { nota: f.nota, propia: f.propia }));
          f.fotos.splice(1); fs.splice(i + 1, 0, ...resto); b.modo = 'separar'; cambio();
        }) }, 'Separar en facturas distintas')));
  };
  const comun = n > 1 && h('label', { class: 'campo' }, 'Mismo concepto para todas (opcional)', h('input', { value: b.comun, maxlength: 300, placeholder: 'Se copia en las que no hayas escrito', 'data-comun': '', oninput: e => {
    b.comun = e.target.value; notas.forEach(([f, c]) => { if (!f.propia) { f.nota = b.comun; c.value = b.comun; } }); clearTimeout(relojNota); relojNota = setTimeout(guardarBorrador, 400); } }));
  return [h('h1', null, corregir ? 'Corregir factura' : b.modo === 'separar' ? 'Separar facturas' : n > 1 ? `${n} facturas` : 'Nueva factura'),
    h('p', { class: 'sub' }, corregir && b.razon || (b.modo === 'separar' ? 'Cada foto quedó como una factura. Une las que sean de la misma y quita las que sobren.' : 'Cada foto es una factura. Si una es larga, agrégale sus otras partes.')),
    comun, n ? fs.map(tarjetaFactura) : h('div', { class: 'recibo' }, h('p', { class: 'vacio' }, 'Que se vean completos el RNC, el NCF, el total y el código QR.')),
    !corregir && h('div', { class: 'fila' }, botonFoto(n ? 'Otra factura' : 'Tomar foto', n ? '' : 'fuerte', { capture: 'environment' }), botonFoto('Elegir fotos', '', { multiple: true })),
    corregir && h('div', { class: 'fila' }, botonFoto('Tomar otra foto', '', { capture: 'environment' }, fs[0]), botonFoto('Elegir fotos', '', { multiple: true }, fs[0])),
    n > 0 && h('button', { class: 'fuerte sep', onclick: accion(enviar) }, n > 1 ? `Enviar ${n} facturas` : 'Enviar factura'),
    n > 0 && h('button', { class: 'texto', onclick: async () => { if (n > 1 && !confirm(`¿Quitar las ${n} facturas sin enviar?`)) return; const v = b.modo === 'nueva' ? 'nueva' : 'mias'; borrador = vacio(); await guardarBorrador(); ir(v); } }, b.modo === 'nueva' ? 'Empezar de nuevo' : 'Cancelar')];
}

// ---------- Mis facturas ----------
const color = e => (e === 'Registrada' ? 'ok' : [FOTO, 'En revisión'].includes(e) ? 'ojo' : ['Rechazada', 'Duplicada', 'Descartada', 'Sin subir'].includes(e) ? 'mal' : '');
const sello = e => h('span', { class: 'sello ' + color(e) }, e);
function tarjeta(x, clic) {
  return h('button', { class: 'tarjeta', onclick: clic }, h('div', { class: 'arriba' }, h('b', null, x.empresa || 'Subida el ' + fecha(x.creado)), h('span', { class: 'monto' }, monto(x.total))),
    h('div', { class: 'chico' }, [x.fecha ? fecha(x.fecha) : PENDIENTES.includes(x.estado) && 'La fecha de la factura aparece al validarla', !x.empresa && x.nota, x.por && 'La subió ' + x.por].filter(Boolean).join(' · ')), sello(x.estado), x.razon && h('p', { class: 'razon' }, x.razon));
}
function vistaMias() {
  const m = datos?.mias || [], atender = m.filter(x => x.estado === FOTO), resto = m.filter(x => x.estado !== FOTO), espera = m.some(x => PENDIENTES.includes(x.estado));
  const dormida = espera && (!datos.mac || Date.now() - new Date(datos.mac) > 15 * 6e4), locales = enCola.filter(x => !m.some(y => y.id === x.id && y.estado !== FOTO));
  return [h('h1', null, 'Mis facturas'), h('p', { class: 'sub' }, sinRed ? 'Sin conexión. Lo pendiente se sube al volver la señal.' : 'Las que tienen problemas aparecen primero.'),
    puedeAvisar() && datos && !datos.avisos && h('div', { class: 'nota' }, h('p', null, 'Los avisos están apagados en este teléfono.'), h('button', { class: 'borde', onclick: accion(async () => { await activarAvisos(); pintar(); }) }, 'Activar avisos')),
    dormida && h('div', { class: 'nota' }, h('p', null, 'La Mac que valida no está conectada' + (datos.mac ? '. Última vez: ' + cuando(datos.mac) : '') + '. Tus facturas están guardadas y se procesan cuando despierte.')),
    atender.length > 0 && [h('h2', null, 'Necesitan otra foto'), atender.filter(x => !enCola.some(y => y.id === x.id)).map(x => tarjeta(x, () => ir('detalle', { id: x.id })))],
    locales.map(x => h('div', { class: 'tarjeta' }, h('b', null, 'Guardada el ' + fecha(x.creado)), x.nota && h('div', { class: 'chico' }, x.nota), h('div', null, sello(x.error ? 'Sin subir' : 'Subiendo')),
      x.error && [h('p', { class: 'razon' }, x.error), h('div', { class: 'fila sep' }, h('button', { class: 'borde', onclick: accion(async () => { delete x.error; await local.guardar(x); subirCola(); }) }, 'Reintentar'),
        h('button', { class: 'borde peligro', onclick: accion(async () => { if (confirm('¿Borrar estas fotos del teléfono?')) { await local.borrar(x.id); await refrescar(); } }) }, 'Borrar'))])),
    resto.length > 0 && atender.length > 0 && h('h2', null, 'Las demás'), resto.map(x => tarjeta(x, () => ir('detalle', { id: x.id }))),
    !m.length && !locales.length && h('div', { class: 'nota' }, h('p', null, datos ? 'Todavía no has enviado facturas.' : 'Cargando…')),
    h('button', { class: 'texto', onclick: () => { if (confirm('¿Salir de la app en este teléfono? Necesitarás tu código para volver a entrar.')) { sesion.set(null); localStorage.removeItem('lista'); datos = null; pintar(); } } }, 'Salir (' + sesion.get().nombre + ')')];
}
const vistas = new Map();
/** Carga una foto guardada en el servidor; se conserva mientras la app esté abierta. */
function imagen(envio, foto, alt) {
  const caja = h('div', { class: 'sinimagen' });
  if (!vistas.has(foto)) vistas.set(foto, api('ver', { envio, foto }).then(r => 'data:image/jpeg;base64,' + r.base64).catch(e => { vistas.delete(foto); throw e; }));
  vistas.get(foto).then(src => caja.replaceWith(h('img', { src, alt })), () => { caja.textContent = 'Sin foto'; });
  return caja;
}
function ampliar(img) {
  if (!img) return;
  const grande = h('img', { src: img.src, alt: img.alt }), d = h('dialog', { class: 'ampliada', onclose: () => d.remove() }, h('div', { class: 'lamina' }, grande), h('button', { class: 'fuerte', onclick: () => d.close() }, 'Cerrar'));
  grande.addEventListener('click', () => grande.classList.toggle('doble'));
  document.body.append(d); d.showModal();
}
const visor = x => h('div', { class: 'visor' }, x.fotos.map((f, i) => h('button', { 'aria-label': `Ampliar foto ${i + 1} de ${x.fotos.length}`, onclick: e => ampliar(e.currentTarget.querySelector('img')) }, imagen(x.id, f, `Foto ${i + 1} de ${x.fotos.length}`))));
function vistaDetalle() {
  const x = datos?.mias.find(y => y.id === ruta.id);
  if (!x) return [h('h1', null, 'Factura'), h('p', { class: 'sub' }, datos ? 'No se encuentra esa factura.' : 'Cargando…'), h('button', { class: 'texto', onclick: () => ir('mias') }, 'Ver mis facturas')];
  const mezcla = /comprobantes distintos/.test(x.razon);
  return [h('button', { class: 'texto', onclick: () => ir('mias') }, '‹ Mis facturas'), h('h1', null, x.empresa || 'Factura'), h('p', null, sello(x.estado)), x.razon && h('div', { class: 'nota' }, h('p', null, x.razon)),
    x.estado === FOTO && !(mezcla && x.fotos.length > 1) && h('button', { class: 'fuerte aparte', onclick: accion(async () => {
      if (borrador.facturas.length && borrador.facturas[0].envio !== x.id && !confirm('Tienes facturas sin enviar. ¿Descartarlas y corregir esta?')) return;
      borrador = { ...vacio(), modo: 'corregir', razon: x.razon, facturas: [factura(x.fotos.map(f => ({ id: f, subida: true })), { nota: x.nota || '', envio: x.id })] }; await guardarBorrador(); ir('nueva');
    }) }, 'Tomar otra foto'),
    x.fotos.length > 1 && [...PENDIENTES, 'En revisión'].every(e => e !== x.estado) && h('button', { class: (mezcla ? 'fuerte' : 'borde') + ' aparte', onclick: accion(() => separarEnviada(x)) }, 'Separar en facturas distintas'),
    visor(x), h('div', { class: 'nota' }, h('dl', null, [['Fecha', fecha(x.fecha)], ['NCF', x.ncf], ['Total', monto(x.total)], ['Enviada', cuando(x.creado)], ['Nota', x.nota]].filter(p => p[1]).map(p => [h('dt', null, p[0]), h('dd', null, p[1])])))];
}

// ---------- Revisión y equipo (administrador) ----------
function vistaRevision() {
  const r = datos?.revision || [];
  return [h('h1', null, 'Revisión'), h('p', { class: 'sub' }, r.length ? 'No entran a la hoja hasta que decidas.' : 'No hay facturas por revisar.'), r.map(x => tarjeta(x, () => ir('revisar', { id: x.id }))),
    h('button', { class: 'borde sep', onclick: () => ir('equipo') }, 'Equipo y códigos')];
}
function vistaRevisar() {
  const x = datos?.revision?.find(y => y.id === ruta.id);
  if (!x) return [h('h1', null, 'Revisión'), h('p', { class: 'sub' }, datos ? 'Esa factura ya no está en revisión.' : 'Cargando…'), h('button', { class: 'texto', onclick: () => ir('revision') }, 'Ver las pendientes')];
  quieta = true; // no repintar mientras se corrige
  const o = x.datos, c = {}, campo = (k, t, a = {}) => h('label', { class: 'campo' }, t, c[k] = h('input', { value: o[k] ?? '', autocomplete: 'off', ...a })), num = { inputmode: 'decimal' };
  const lista = (t, ops, val) => { const s = h('select', null, ops.map(v => h('option', { value: v }, v || 'Elige una'))); s.value = val; return [s, h('label', { class: 'campo' }, t, s)]; };
  const cats = datos.categorias || [], [cat, $cat] = lista('Categoría', ['', ...new Set([...cats, o.categoria].filter(Boolean))], o.categoria || ''), [val, $val] = lista('Validación', VALIDACIONES, /no encontrado/i.test(x.razon) ? 'No encontrado' : /DGII la confirma/.test(x.razon) ? 'Validado' : 'No Validado');
  const razon = h('input', { placeholder: 'Ej.: pide una nueva al proveedor', maxlength: 300 }), nota = h('input', { maxlength: 300, placeholder: 'Se agrega a la columna Notas' });
  const decidir = (decision, mas, dicho) => accion(async () => { await api('decidir', { envio: x.id, decision, ...mas() }); decir(dicho); datos.revision = datos.revision.filter(y => y !== x); ir('revision'); refrescar(); });
  const copiar = t => h('button', { class: 'borde', onclick: accion(async () => { await navigator.clipboard.writeText(t); decir('Copiado: ' + t); }) }, t);
  return [h('button', { class: 'texto', onclick: () => ir('revision') }, '‹ Revisión'), h('h1', null, o.empresa || 'Factura'), h('p', { class: 'chico' }, `La subió ${x.por} ${cuando(x.creado)}` + (x.nota ? `. Nota: ${x.nota}` : '')),
    h('div', { class: 'nota' }, h('p', null, x.razon)), visor(x),
    x.confirmar && [h('h2', null, 'Confirmar en la DGII'), h('p', { class: 'chico' }, 'Toca un dato para copiarlo y pégalo en la página oficial. Si aparece como válida, elige "Validado" abajo.'),
      h('div', { class: 'pila' }, [o.rnc_emisor, o.ncf, o.codigo_seguridad].filter(Boolean).map(copiar), h('a', { class: 'boton', href: PAGINA_DGII, target: '_blank', rel: 'noopener' }, 'Abrir página de la DGII'))],
    h('h2', null, 'Datos'), campo('empresa', 'Proveedor'), h('div', { class: 'fila' }, campo('fecha', 'Fecha', { type: 'date' }), campo('rnc_emisor', 'RNC', { inputmode: 'numeric' })), campo('ncf', 'NCF o e-NCF', { autocapitalize: 'characters' }),
    h('div', { class: 'fila' }, campo('monto_total', 'Total', num), campo('monto_bruto', 'Bruto', num)), h('div', { class: 'fila' }, campo('itbis', 'ITBIS', num), campo('propina_legal', '% de Ley', num)),
    campo('descripcion', 'Descripción'), $cat, $val, h('label', { class: 'campo' }, 'Nota (opcional)', nota),
    h('div', { class: 'pila' }, h('button', { class: 'fuerte', onclick: decidir('aprobar', () => ({ datos: { ...Object.fromEntries(Object.entries(c).map(([k, i]) => [k, i.value.trim()])), categoria: cat.value }, validacion: val.value, nota: nota.value }), 'Registrada en la hoja.') }, 'Aprobar y registrar'),
      h('button', { class: 'borde', onclick: decidir('reconsultar', () => ({}), 'Volvió a la cola.') }, 'Consultar de nuevo')),
    h('h2', null, 'Descartar'), h('label', { class: 'campo' }, 'Razón, se le envía a quien la subió', razon), h('button', { class: 'borde peligro', onclick: decidir('descartar', () => ({ razon: razon.value }), 'Descartada.') }, 'Descartar factura')];
}
let equipo = null, codigoNuevo = null;
function vistaEquipo() {
  if (!equipo) api('equipo').then(r => { equipo = r.equipo; if (ruta.v === 'equipo') pintar(); }, e => decir(e.message));
  quieta = true;
  const n = h('input', { autocomplete: 'off', maxlength: 60 }), dir = location.origin + location.pathname;
  return [h('button', { class: 'texto', onclick: () => { codigoNuevo = equipo = null; ir('revision'); } }, '‹ Revisión'), h('h1', null, 'Equipo'), h('p', { class: 'sub' }, 'Cada persona entra con su propio código.'),
    codigoNuevo && h('div', { class: 'nota' }, h('p', null, 'Código de ' + codigoNuevo.nombre + ':'), h('p', { class: 'codigo' }, codigoNuevo.codigo), h('p', { class: 'chico' }, 'No se vuelve a mostrar. Si se pierde, crea otro.'),
      navigator.share && h('button', { class: 'borde', onclick: accion(() => navigator.share({ text: `Para registrar facturas, abre ${dir} en Safari, agrégala a tu pantalla de inicio y entra con este código: ${codigoNuevo.codigo}` }).catch(() => {})) }, 'Compartir instrucciones')),
    (equipo || []).map(u => h('div', { class: 'tarjeta' }, h('div', { class: 'arriba' }, h('b', null, u.nombre), !u.admin && h('button', { class: 'texto' + (u.activo ? ' peligro' : ''), onclick: accion(async () => {
      if (u.activo && !confirm('¿Desactivar el acceso de ' + u.nombre + '?')) return; await api('persona', { id: u.id, activo: !u.activo }); equipo = null; pintar();
    }) }, u.activo ? 'Desactivar' : 'Activar')), h('div', { class: 'chico' }, !u.activo ? 'Sin acceso' : !u.entro ? 'Aún no ha entrado' : u.avisos ? 'Avisos activos' : 'Sin avisos: no se entera si hay problemas'))),
    h('h2', null, 'Agregar persona'), h('label', { class: 'campo' }, 'Nombre', n), h('button', { class: 'fuerte', onclick: accion(async () => { const nombre = n.value.trim(); codigoNuevo = { nombre, codigo: (await api('persona', { nueva: nombre })).codigo }; equipo = null; pintar(); scrollTo(0, 0); }) }, 'Crear código')];
}

// ---------- Pantalla ----------
const ICONO = { nueva: 'M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7', mias: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', revision: 'M4 12l5 5L20 6' };
function pintarBarra() {
  const s = sesion.get(); $barra.hidden = !s || ruta.v === 'avisos'; if ($barra.hidden) return;
  const act = { detalle: 'mias', revisar: 'revision', equipo: 'revision' }[ruta.v] || ruta.v;
  const cuenta = { mias: (datos?.mias || []).filter(x => x.estado === FOTO).length + enCola.filter(x => x.error).length, revision: datos?.revision?.length };
  $barra.replaceChildren(...[['nueva', 'Nueva'], ['mias', 'Mis facturas'], s.admin && ['revision', 'Revisión']].filter(Boolean).map(([v, t]) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONO[v]); svg.append(p);
    return h('button', { 'aria-current': v === act && 'page', onclick: () => ir(v) }, svg, t, cuenta[v] > 0 && h('i', null, String(cuenta[v])));
  }));
}
/** auto: refresco periódico, que no debe borrar lo que se está escribiendo. */
function pintar(auto) {
  const VISTAS = { nueva: vistaNueva, mias: vistaMias, detalle: vistaDetalle, revision: vistaRevision, revisar: vistaRevisar, equipo: vistaEquipo, avisos: vistaAvisos };
  const v = !sesion.get() ? (iOS && !instalada && !sessionStorage.getItem('navegador') ? vistaInstalar : vistaEntrar) : VISTAS[ruta.v];
  if (auto && $vista.contains(document.activeElement) && document.activeElement.matches('input:not([type=file]), select')) return;
  $vista.replaceChildren(...v().flat(9).filter(Boolean)); pintarBarra();
}
function abrir(envio) { if (!envio) return; ir(datos?.revision?.some(x => x.id === envio) ? 'revisar' : 'detalle', { id: envio }); refrescar().then(() => { if (ruta.v === 'detalle' && datos?.revision?.some(x => x.id === envio)) ir('revisar', { id: envio }); }); }

borrador = leerBorrador(await local.leer('borrador').catch(() => null));
datos = JSON.parse(localStorage.getItem('lista') || 'null');
if (!sesion.get()) datos = null;
addEventListener('sin-sesion', () => { datos = null; quieta = false; pintar(); });
addEventListener('online', subirCola);
document.addEventListener('visibilitychange', () => { if (!document.hidden) subirCola(); });
setInterval(() => { if (!document.hidden && sesion.get() && (enCola.length || datos?.mias.some(x => PENDIENTES.includes(x.estado)))) subirCola(); }, 20000);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js');
  navigator.serviceWorker.addEventListener('message', e => abrir(e.data?.abrir));
}
const pedido = new URLSearchParams(location.search).get('envio');
if (pedido) history.replaceState(null, '', './');
pintar(); if (pedido && sesion.get()) abrir(pedido); else subirCola();
