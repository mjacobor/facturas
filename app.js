import { VAPID_PUBLICA } from './config.js';
import { api, cortarSubidas, sesion, local, guardadas, aBase64, id } from './datos.js';
import { preparar, reducir, leerQR, conQR } from './fotos.js';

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
function dibujo(d) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d); svg.append(p);
  return svg;
}
let reloj;
function decir(t) { $aviso.textContent = t; $aviso.className = 'ver'; clearTimeout(reloj); reloj = setTimeout(() => { $aviso.className = ''; }, 4200); }
const monto = n => (n == null || n === '' ? '' : 'RD$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fecha = iso => { if (!iso) return ''; const [a, m, d] = iso.slice(0, 10).split('-').map(Number); return (iso.length > 10 ? new Date(iso) : new Date(a, m - 1, d)).toLocaleDateString('es-DO', { day: 'numeric', month: 'short', year: 'numeric' }); }; // con hora: el día local, no el UTC
const breve = iso => fecha(iso).replace(new RegExp(`( de)? ${new Date().getFullYear()}$`), ''); // sin el año en curso
const cuando = iso => { const d = new Date(iso); return (d.toDateString() === new Date().toDateString() ? 'hoy' : 'el ' + d.toLocaleDateString('es-DO', { day: 'numeric', month: 'short' })) + ' a las ' + d.toLocaleTimeString('es-DO', { hour: 'numeric', minute: '2-digit' }); };
const url = buf => { const u = URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' })); setTimeout(() => URL.revokeObjectURL(u), 6e5); return u; };
/** Evita toques dobles mientras algo está en curso y muestra el error si falla. */
const accion = f => async ev => {
  const b = ev.currentTarget; if (b.disabled) return; b.disabled = true;
  try { await f(ev); } catch (e) { if (e.name !== 'Error') informar(e); decir(e.message || 'Algo falló. Intenta de nuevo.'); } finally { b.disabled = false; }
};
const alturas = {};
function ir(v, extra) {
  const antes = ruta, orden = ['nueva', 'mias', 'todas', 'revision'], hondo = x => (orden.includes(x) ? 0 : 1);
  alturas[ruta.v] = scrollY; ruta = { v, ...extra }; quieta = false; pintar(); scrollTo(0, 0);
  // La pantalla nueva entra desde el lado hacia donde se avanza.
  const lado = hondo(v) - hondo(antes.v) || Math.sign(orden.indexOf(v) - orden.indexOf(antes.v));
  if (lado && !matchMedia('(prefers-reduced-motion: reduce)').matches) $vista.animate([{ opacity: 0, transform: `translateX(${lado * 22}px)` }, { opacity: 1, transform: 'none' }], { duration: 280, easing: 'cubic-bezier(.22, .8, .3, 1)' });
}
/** Pantalla anterior de cada vista interior; la usan el botón y el gesto desde el borde. */
const atras = () => (({ detalle: ruta.de || 'mias', revisar: ruta.de || 'revision', equipo: 'revision', fallas: 'revision' })[ruta.v] || (ruta.v === 'nueva' && borrador.modo !== 'nueva' ? 'mias' : null));
const TITULOS = { mias: 'Mis facturas', todas: 'Todo el equipo', revision: 'Revisión' };
const botonVolver = () => h('button', { class: 'volver', onclick: volver }, dibujo('M15 5l-7 7 7 7'), TITULOS[atras()]);
function volver() { const v = atras(); if (!v) return; if (ruta.v === 'equipo') codigoNuevo = equipo = null; const y = alturas[v] || 0; ir(v); scrollTo(0, y); }

// Los errores de la app llegan al registro de fallas del administrador. Cada uno, una vez por sesión.
const informados = new Set();
function informar(e) {
  const t = String(e?.message || e || '').slice(0, 200), donde = String(e?.stack || '').match(/([\w-]+\.js):(\d+)/);
  if (!t || e?.codigo || informados.has(t) || informados.size > 5 || !sesion.get()) return;
  informados.add(t); api('reportar', { texto: t + (donde ? ` (${donde[1]}:${donde[2]})` : '') }).catch(() => {});
}
addEventListener('error', e => informar(e.error || e.message));
addEventListener('unhandledrejection', e => informar(e.reason));

// ---------- Subidas ----------
// iOS detiene la app al salir de ella o bloquear el teléfono: se sube rápido, se dice que hay que esperar y se retoma al volver.
let subiendo = false, otraVez = false, retomar = false, parada = false, pantalla = null;
const $cola = h('div', { id: 'cola', role: 'status', hidden: true }); $aviso.before($cola);
const porSubir = () => enCola.filter(x => !x.error).length;
function pintarCola() {
  const n = sesion.get() ? porSubir() : 0; $cola.hidden = !n; if (!n) return;
  $cola.className = parada ? 'espera' : '';
  $cola.replaceChildren(h('b', null, parada ? `${n === 1 ? 'Falta 1 factura' : `Faltan ${n} facturas`} por subir` : `Subiendo ${n === 1 ? '1 factura' : n + ' facturas'}…`), h('span', null, parada ? 'Falló la conexión. Se reintenta con la app abierta.' : 'No cierres la app ni bloquees el teléfono.'));
}
/** Que la pantalla no se apague sola mientras sube. */
async function despierta(si) {
  try { if (!si) { const p = pantalla; pantalla = null; await p?.release(); } else if (!pantalla || pantalla.released) pantalla = await navigator.wakeLock?.request('screen'); } catch (_) { /* no disponible */ }
}
async function subirCola() {
  if (!sesion.get()) return; if (subiendo) { otraVez = true; return; }
  subiendo = true; let subidas = 0, corte;
  try {
    do {
      otraVez = retomar = corte = false;
      const cola = (await local.todos()).filter(y => y.id !== 'borrador' && !y.error);
      if (!cola.length) break;
      enCola = [...cola, ...enCola.filter(x => x.error)]; pintarCola(); despierta(true);
      const una = async () => {
        for (let x; !corte && (x = cola.shift());) {
          try { await subirUno(x); sinRed = parada = false; subidas++; enCola = enCola.filter(y => y.id !== x.id); pintarCola(); }
          catch (e) {
            if (['red', 'ocupado', 'sistema'].includes(e.codigo)) { sinRed = e.codigo === 'red' && !retomar; parada = !retomar; corte = true; }
            else if (e.codigo === 'sesion') corte = true;
            else { x.error = e.message; await local.guardar(x); }
          }
        }
      };
      await Promise.all([una(), una(), una()]);
    } while (retomar || (otraVez && !corte));
  } finally { subiendo = false; despierta(false); }
  await refrescar();
  if (subidas && !enCola.length) decir('Todo subido. Ya puedes cerrar la app.');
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
  try {
    datos = await api('lista'); sinRed = false;
    archivos.forEach((xs, mes) => { if (datos.archivo?.find(x => x.mes === mes)?.n !== xs.length) archivos.delete(mes); }); // cambió: se vuelve a pedir
    const s = sesion.get(); if (s && s.admin !== datos.admin) sesion.set({ ...s, admin: datos.admin }); // los permisos pueden cambiar después de entrar
    localStorage.setItem('lista', JSON.stringify(datos)); } catch (e) { if (e.codigo === 'red') sinRed = true; }
  if (quieta || ruta.v === 'nueva') pintarBarra(); else pintar(true);
  if (ruta.v === 'mias' && mesAbierto && !delMes(mesAbierto)) traerMes(mesAbierto).catch(() => {});
  if (ruta.v === 'todas' && mesEquipo && cuantasReg(mesEquipo) !== registradas.get(mesEquipo)?.length) traerRegistradas(mesEquipo).catch(() => {});
  adelantar();
}
async function actualizar() {
  await subirCola(); await refrescar();
  if (!sinRed) { for (const k of [...archivos.keys()]) if (k !== mesAbierto) archivos.delete(k); if (mesAbierto && enServidor(mesAbierto)) await traerMes(mesAbierto).catch(() => {}); }
  decir(sinRed ? 'No hay conexión. Intenta de nuevo.' : 'Actualizado.'); }
const titulo = t => h('div', { class: 'titulo' }, h('h1', null, t), h('button', { class: 'icono', 'aria-label': 'Actualizar', onclick: accion(async e => { const b = e.currentTarget; b.classList.add('gira'); try { await actualizar(); } finally { b.classList.remove('gira'); } }) }, dibujo('M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7')));
/** La subida más reciente primero. */
const ordenar = xs => [...xs].sort((a, b) => b.creado.localeCompare(a.creado));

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
/** Lee el QR con la cámara en vivo y agrega el cuadro leído como una foto más de esa factura. */
async function escanear(f) {
  if (f.fotos.length >= MAX_FOTOS) return decir(`El máximo es ${MAX_FOTOS} fotos por factura.`);
  let cam;
  try { cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } }); }
  catch (e) { return decir(e.name === 'NotAllowedError' ? 'La app no tiene permiso para usar la cámara. Actívalo en Ajustes o toma una foto del QR de cerca.' : 'No se pudo abrir la cámara. Toma una foto del QR de cerca.'); }
  const v = h('video', { playsinline: true, muted: true, autoplay: true }), guia = h('p', null, 'Acerca el QR hasta que llene el cuadro.');
  let sigue = true, asi = false;
  const usar = h('button', { class: 'borde', hidden: true, onclick: () => { asi = true; } }, 'Usar esta imagen');
  const d = h('dialog', { class: 'escaner', onclose: () => { sigue = false; cam.getTracks().forEach(t => t.stop()); d.remove(); } }, h('div', { class: 'mira' }, v), guia, usar, h('button', { class: 'fuerte', onclick: () => d.close() }, 'Cancelar'));
  v.muted = true; v.srcObject = cam; document.body.append(d); d.showModal();
  await v.play().catch(() => {});
  const c = document.createElement('canvas'), inicio = Date.now();
  for (let n = 0; sigue; n++) {
    await new Promise(ok => setTimeout(ok, 60));
    if (!v.videoWidth || document.hidden) continue;
    const lado = Math.min(v.videoWidth, v.videoHeight); // lo mismo que se ve en el cuadro
    c.width = c.height = lado;
    c.getContext('2d').drawImage(v, (v.videoWidth - lado) / 2, (v.videoHeight - lado) / 2, lado, lado, 0, 0, lado, lado);
    const claves = await leerQR(c, n, 1);
    if (!sigue) return;
    if (claves.length !== 1 && !asi) {
      if (Date.now() - inicio > 7000 && usar.hidden) { usar.hidden = false; guia.textContent = 'Aplana el papel y evita reflejos. Si se ve nítido y no lo lee, toca «Usar esta imagen» y lo intentará la Mac.'; }
      continue;
    }
    const otra = borrador.facturas.findIndex(y => claves.length && y !== f && clavesDe(y).includes(claves[0]));
    if (otra >= 0) { d.close(); return decir(`Ese QR es de la factura ${otra + 1}, que ya está en la lista.`); }
    const datos = await (await new Promise(ok => c.toBlob(ok, 'image/jpeg', .95))).arrayBuffer();
    f.fotos.push({ id: id(), datos: conQR(datos, claves), mini: await reducir(c), borrosa: false, claves });
    d.close(); cambio(); return decir(claves.length ? 'QR leído. Ya puedes enviar la factura.' : 'Imagen agregada. La Mac intentará leer el QR.');
  }
}
async function enviar() {
  const b = borrador, mal = b.facturas.findIndex(f => clavesDe(f).length > 1);
  if (mal >= 0) throw new Error(b.facturas[mal].fotos.length > 1 ? `En la factura ${mal + 1} hay fotos de facturas distintas. Sepáralas para enviar.` : `En la foto de la factura ${mal + 1} hay varias facturas. Toma una foto de cada una.`);
  const n = b.facturas.length, creado = new Date().toISOString();
  for (const f of b.facturas) for (const x of f.fotos) if (x.mini) await guardadas.poner(x.id, x.mini); // se ven al instante, sin esperar al servidor
  for (const f of b.facturas) await local.guardar({ id: f.envio || f.id, nota: f.nota.trim(), creado, fotos: f.fotos.map(({ mini, ...x }) => x) }); // mismo id si se repite: no se duplica
  borrador = vacio(); await guardarBorrador();
  ir('mias'); subirCola();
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
      !clavesDe(f).length && !f.fotos.some(x => x.qr) && h('button', { class: 'borde escanear', onclick: () => escanear(f) }, 'Escanear el QR'),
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
const color = e => (e === 'Registrada' ? 'ok' : [FOTO, 'En revisión'].includes(e) ? 'ojo' : ['Rechazada', 'Duplicada', 'Descartada', 'Sin subir', 'Subida incompleta'].includes(e) ? 'mal' : '');
const sello = e => h('span', { class: 'sello ' + color(e) }, e);
function tarjeta(x, clic, desde) {
  return h('button', { class: 'tarjeta', onclick: clic }, h('div', { class: 'arriba' }, h('b', null, x.empresa || 'Subida el ' + fecha(x.creado)), h('span', { class: 'monto' }, monto(x.total))),
    h('div', { class: 'chico' }, [x.fecha ? 'Factura del ' + breve(x.fecha) : PENDIENTES.includes(x.estado) && 'La fecha de la factura aparece al validarla', x.empresa && 'Subida ' + cuando(x.creado), x.tuya ? 'La subiste tú' : x.por && 'La subió ' + x.por].filter(Boolean).join(' · ')), h('div', { class: 'linea' }, sello(x.estado), desde && h('span', { class: 'chico' }, desde)), x.razon && h('p', { class: 'razon' }, x.razon), x.nota && h('p', { class: 'razon' }, 'Nota: ' + x.nota));
}
// ---------- Archivo por mes ----------
// Desde el día 16, lo ya resuelto del mes anterior (según la fecha de la factura) sale de la lista principal.
const ABIERTAS = [FOTO, 'En revisión', ...PENDIENTES];
const mesDe = x => (x.fecha || fecha8601(x.creado)).slice(0, 7);
const fecha8601 = iso => { const d = new Date(iso); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
/** Primer mes que sigue en la lista principal. */
const mesVigente = () => { const h = new Date(); return fecha8601(new Date(h.getFullYear(), h.getMonth() - (h.getDate() > 15 ? 0 : 1), 1)).slice(0, 7); };
const archivada = x => !ABIERTAS.includes(x.estado) && mesDe(x) < mesVigente();
const nombreMes = m => { const t = new Date(m + '-15T12:00:00').toLocaleDateString('es-DO', { month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1); };
const cuantas = n => n + (n === 1 ? ' factura' : ' facturas');
const archivos = new Map(); // mes -> facturas ya traídas del servidor
let mesAbierto = '';
const enServidor = mes => (datos?.archivo || []).some(x => x.mes === mes);
/** Meses del archivo: los que informa el servidor más lo ya archivable que venga en la lista propia. */
function mesesArchivo() {
  const n = Object.fromEntries((datos?.archivo || []).map(x => [x.mes, x.n])); (datos?.mias || []).filter(archivada).forEach(x => { n[mesDe(x)] = (n[mesDe(x)] || 0) + 1; });
  return Object.keys(n).sort().reverse().map(mes => ({ mes, n: n[mes] }));
}
/** Facturas de un mes; undefined mientras falte traerlas del servidor. */
function delMes(mes) {
  if (enServidor(mes) && !archivos.has(mes)) return undefined;
  const xs = [...(datos?.mias || []).filter(x => archivada(x) && mesDe(x) === mes), ...(archivos.get(mes) || [])];
  return [...new Map(xs.map(x => [x.id, x])).values()];
}
async function traerMes(mes) {
  const r = (await api('archivo', { mes })).facturas;
  archivos.set(mes, r); if (ruta.v === 'mias' && mesAbierto === mes) pintar(true);
}
/** Una notificación puede ser de una factura que ya está en el Archivo: se busca mes por mes. */
async function buscarEnArchivo(aqui) {
  const visto = JSON.stringify(datos?.archivo || []);
  if (aqui.visto === visto) return; aqui.visto = visto;
  for (const { mes } of datos?.archivo || []) {
    if (!archivos.has(mes)) archivos.set(mes, (await api('archivo', { mes })).facturas);
    if (archivos.get(mes).some(x => x.id === aqui.id)) { aqui.mes = mes; break; }
  }
  aqui.fin = visto; if (ruta === aqui) pintar();
}
/** Abre un mes y cierra el que estuviera abierto, sin que se mueva de lugar el que se tocó. */
function alternarMes(mes) {
  const lugar = () => document.getElementById('mes-' + mes)?.getBoundingClientRect().top ?? 0, antes = lugar();
  mesAbierto = mesAbierto === mes ? '' : mes; pintar(); scrollBy(0, lugar() - antes);
  if (mesAbierto && !delMes(mes)) traerMes(mes).catch(e => { if (mesAbierto === mes) { mesAbierto = ''; pintar(); } decir(e.message); });
}
function vistaArchivo() {
  const meses = mesesArchivo();
  return meses.length > 0 && [h('h2', null, 'Archivo'), meses.map(({ mes, n }) => {
    const abierto = mes === mesAbierto, xs = abierto && delMes(mes);
    return h('section', { class: 'mes' }, h('button', { class: 'tarjeta', id: 'mes-' + mes, 'aria-expanded': String(abierto), onclick: () => alternarMes(mes) },
      h('div', { class: 'arriba' }, h('b', null, nombreMes(mes)), h('span', { class: 'chico' }, cuantas(n), dibujo('M6 9l6 6 6-6')))),
      abierto && h('div', { class: 'delmes' }, xs ? ordenar(xs).map(x => tarjeta(x, () => ir('detalle', { id: x.id, mes }))) : h('p', { class: 'sub', role: 'status' }, 'Cargando…')));
  })];
}
function vistaMias() {
  const m = datos?.mias || [], atender = m.filter(x => x.estado === FOTO), resto = m.filter(x => x.estado !== FOTO && !archivada(x)), espera = m.some(x => PENDIENTES.includes(x.estado));
  const dormida = espera && (!datos.mac || Date.now() - new Date(datos.mac) > 15 * 6e4), locales = enCola.filter(x => !m.some(y => y.id === x.id && y.estado !== FOTO));
  return [titulo('Mis facturas'), h('p', { class: 'sub' }, sinRed ? 'Sin conexión. Lo pendiente se sube al volver la señal.' : 'Las que tienen problemas aparecen primero.'),
    puedeAvisar() && datos && !datos.avisos && h('div', { class: 'nota' }, h('p', null, 'Los avisos están apagados en este teléfono.'), h('button', { class: 'borde', onclick: accion(async () => { await activarAvisos(); pintar(); }) }, 'Activar avisos')),
    dormida && h('div', { class: 'nota' }, h('p', null, 'La Mac que valida no está conectada' + (datos.mac ? '. Última vez: ' + cuando(datos.mac) : '') + '. Tus facturas están guardadas y se procesan cuando despierte.')),
    atender.length > 0 && [h('h2', null, 'Necesitan otra foto'), atender.filter(x => !enCola.some(y => y.id === x.id)).map(x => tarjeta(x, () => ir('detalle', { id: x.id })))],
    locales.map(x => h('div', { class: 'tarjeta' }, h('b', null, 'Guardada el ' + fecha(x.creado)), x.nota && h('div', { class: 'chico' }, x.nota), h('div', null, sello(x.error ? 'Sin subir' : 'Subiendo')),
      x.error && [h('p', { class: 'razon' }, x.error), h('div', { class: 'fila sep' }, h('button', { class: 'borde', onclick: accion(async () => { delete x.error; await local.guardar(x); subirCola(); }) }, 'Reintentar'),
        h('button', { class: 'borde peligro', onclick: accion(async () => { if (confirm('¿Borrar estas fotos del teléfono?')) { await local.borrar(x.id); await refrescar(); } }) }, 'Borrar'))])),
    resto.length > 0 && h('h2', null, atender.length ? 'Las demás' : 'Enviadas'), ordenar(resto).map(x => tarjeta(x, () => ir('detalle', { id: x.id }))),
    vistaArchivo(),
    !m.length && !locales.length && !mesesArchivo().length && h('div', { class: 'nota' }, h('p', null, datos ? 'Todavía no has enviado facturas.' : 'Cargando…')),
    h('button', { class: 'texto', onclick: () => { if (confirm('¿Salir de la app en este teléfono? Necesitarás tu código para volver a entrar.')) { sesion.set(null); olvidar(); pintar(); } } }, 'Salir (' + sesion.get().nombre + ')')];
}
// Fotos: primero la copia del teléfono; si no está, el servidor, y se guarda para la próxima vez.
const vistas = new Map(), listas = new Map();
function vistaDe(envio, foto) {
  if (!vistas.has(foto)) vistas.set(foto, (async () => {
    let datos = await guardadas.leer(foto);
    if (!datos) {
      const img = await createImageBitmap(new Blob([await traer(envio, foto)], { type: 'image/jpeg' }));
      datos = await reducir(img); img.close(); await guardadas.poner(foto, datos);
    }
    const src = URL.createObjectURL(new Blob([datos], { type: 'image/jpeg' }));
    listas.set(foto, src); return src;
  })().catch(e => { vistas.delete(foto); throw e; }));
  return vistas.get(foto);
}
function imagen(envio, foto, alt) {
  if (listas.has(foto)) return h('img', { src: listas.get(foto), alt });
  const caja = h('div', { class: 'sinimagen', role: 'status' }, 'Cargando foto…');
  vistaDe(envio, foto).then(async src => { const i = h('img', { src, alt }); await i.decode().catch(() => {}); caja.replaceWith(i); }, () => { caja.textContent = 'No cargó. Toca para reintentar.'; });
  return caja;
}
/** Descarga por adelantado, de una en una, las fotos que probablemente se abran. */
let adelantando = false;
async function adelantar() {
  if (adelantando || sinRed || !datos) return; adelantando = true;
  const quien = sesion.get()?.sesion;
  try { for (const x of [...(datos.revision || []).slice(0, 10), ...datos.mias.slice(0, 6)]) for (const f of x.fotos) { if (document.hidden || sesion.get()?.sesion !== quien) return; await vistaDe(x.id, f).catch(() => {}); } }
  finally { adelantando = false; }
}
function olvidar() { datos = null; localStorage.removeItem('lista'); listas.forEach(u => URL.revokeObjectURL(u)); listas.clear(); vistas.clear(); archivos.clear(); registradas.clear(); mesAbierto = mesEquipo = ''; guardadas.vaciar(); }
/** La foto se abre encima de la app. Se arrastra a cualquier lado para salir; dos toques o pellizcar la acercan. */
function ampliar(img) {
  if (!img) return;
  const foto = h('img', { src: img.src, alt: img.alt, draggable: 'false' }), halo = h('div', { class: 'halo', 'aria-hidden': 'true' }, h('img', { src: img.src, alt: '' })), lamina = h('div', { class: 'lamina', tabindex: '-1', autofocus: true }, foto);
  const d = h('dialog', { class: 'ampliada', 'aria-label': img.alt, onclose: () => d.remove() }, halo, lamina, h('button', { class: 'cerrar', 'aria-label': 'Cerrar', onclick: () => salir() }, dibujo('M6 6l12 12M18 6L6 18')));
  const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches, dedos = new Map();
  let e = 1, x = 0, y = 0, gesto = null, toque = null, yendo = false;
  const poner = (suave, escala = e) => { foto.style.transition = suave && !quieto ? 'transform .32s cubic-bezier(.22, .8, .3, 1)' : 'none'; foto.style.transform = `translate(${x}px, ${y}px) scale(${escala})`; };
  const aclarar = n => { halo.style.opacity = String(1 - n); };
  function salir(dx = 0, dy = 0) {
    if (yendo) return; yendo = true;
    if (quieto) return d.close();
    const largo = Math.hypot(dx, dy) || 1, lejos = dx || dy ? innerHeight * .7 : 0; x += dx / largo * lejos; y += dy / largo * lejos;
    poner(true, lejos ? .7 : .86); foto.style.opacity = '0'; aclarar(1); setTimeout(() => d.close(), 240);
  }
  /** Que al mover una foto acercada no se pierda de vista. */
  const limitar = () => { const mx = Math.max(0, (foto.offsetWidth * e - innerWidth) / 2), my = Math.max(0, (foto.offsetHeight * e - innerHeight) / 2); x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y)); };
  const acercar = (n, cx, cy) => { const k = n / e, px = cx - innerWidth / 2, py = cy - innerHeight / 2; x = px - (px - x) * k; y = py - (py - y) * k; e = n; };
  const centro = () => { const [a, b] = [...dedos.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, l: Math.hypot(a.x - b.x, a.y - b.y) }; };
  lamina.addEventListener('pointerdown', ev => {
    if (yendo) return; lamina.setPointerCapture(ev.pointerId); dedos.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    gesto = dedos.size === 2 ? { modo: 'pellizco', ...centro() } : { modo: 'uno', x0: ev.clientX, y0: ev.clientY, t: ev.timeStamp, sobre: ev.target === foto, vx: 0, vy: 0 };
  });
  lamina.addEventListener('pointermove', ev => {
    const p = dedos.get(ev.pointerId); if (!p || !gesto || yendo) return;
    const dx = ev.clientX - p.x, dy = ev.clientY - p.y; dedos.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (gesto.modo === 'pellizco') {
      if (dedos.size !== 2) return; const c = centro();
      acercar(Math.max(.8, Math.min(6, e * c.l / (gesto.l || 1))), c.x, c.y); x += c.x - gesto.x; y += c.y - gesto.y; gesto = { modo: 'pellizco', ...c }; return poner();
    }
    if (!gesto.mueve && Math.hypot(ev.clientX - gesto.x0, ev.clientY - gesto.y0) < 8) return;
    gesto.mueve = true; gesto.vx = gesto.vx * .6 + dx * .4; gesto.vy = gesto.vy * .6 + dy * .4; x += dx; y += dy;
    if (e > 1) { limitar(); return poner(); }
    const n = Math.min(1, Math.hypot(x, y) / 320); aclarar(n * .85); poner(false, 1 - n * .22);
  });
  const soltarDedo = ev => {
    if (!dedos.delete(ev.pointerId) || yendo) return; const g = gesto;
    if (g?.modo === 'pellizco') { gesto = null; if (e <= 1.05) { e = 1; x = y = 0; } else limitar(); return poner(true); } // el dedo que queda no arrastra
    gesto = null; if (!g) return;
    if (g.mueve) {
      if (e > 1) return;
      if (ev.type === 'pointerup' && (Math.hypot(x, y) > 110 || Math.hypot(g.vx, g.vy) > 11)) return Math.hypot(g.vx, g.vy) > 3 ? salir(g.vx, g.vy) : salir(x, y);
      x = y = 0; aclarar(0); return poner(true);
    }
    if (ev.type !== 'pointerup') return;
    if (!g.sobre && e === 1) return salir(); // tocar fuera de la foto
    if (toque && ev.timeStamp - toque.t < 320 && Math.hypot(ev.clientX - toque.x, ev.clientY - toque.y) < 40) {
      toque = null; if (e > 1) { e = 1; x = y = 0; } else { acercar(Math.max(2.4, innerHeight / foto.offsetHeight), ev.clientX, ev.clientY); limitar(); } return poner(true);
    }
    toque = { t: ev.timeStamp, x: ev.clientX, y: ev.clientY };
  };
  lamina.addEventListener('pointerup', soltarDedo); lamina.addEventListener('pointercancel', soltarDedo);
  d.addEventListener('cancel', ev => { ev.preventDefault(); salir(); }); // tecla Esc
  document.body.append(d); d.showModal();
  if (!quieto) { foto.animate([{ opacity: 0, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.22, .8, .3, 1)' }); halo.animate([{ opacity: 0 }, { opacity: 1 }], 220); }
}
const visor = x => h('div', { class: 'visor' }, x.fotos.map((f, i) => h('button', { 'aria-label': `Ampliar foto ${i + 1} de ${x.fotos.length}`, onclick: e => (e.currentTarget.querySelector('img') ? ampliar(e.currentTarget.querySelector('img')) : e.currentTarget.replaceChildren(imagen(x.id, f, `Foto ${i + 1} de ${x.fotos.length}`))) }, imagen(x.id, f, `Foto ${i + 1} de ${x.fotos.length}`))));
/** Para lo que sobra: repetidas, pruebas. Lo registrado no se elimina, porque la foto es el respaldo de su fila. */
function botonEliminar(x) {
  if (!datos?.eliminar || ['Registrada', 'Procesando'].includes(x.estado)) return false;
  const hacer = (que, mas, dicho) => accion(async () => {
    await api(que, { envio: x.id, ...mas() });
    for (const k of ['mias', 'todos', 'revision']) if (datos[k]) datos[k] = datos[k].filter(y => y.id !== x.id);
    if (ruta.mes) archivos.delete(ruta.mes);
    decir(dicho); ir(atras()); refrescar();
  });
  if (x.estado === 'Eliminada') return [h('p', { class: 'chico' }, 'Se conserva 60 días desde que se eliminó. Si la recuperas, vuelve al estado que tenía.'), h('button', { class: 'borde', onclick: hacer('recuperar', () => ({}), 'Recuperada.') }, 'Recuperar factura')];
  const razon = h('input', { placeholder: 'Ej.: ya estaba registrada', maxlength: 300, oninput: () => { if (ruta.v === 'detalle') quieta = !!razon.value; } }); // no repintar mientras se escribe
  return [h('h2', null, 'Eliminar'), h('p', { class: 'chico' }, 'Si está repetida o ya no hace falta. No cambia la hoja ni envía avisos. Se conserva 60 días en Equipo.'),
    h('label', { class: 'campo' }, 'Razón, la ven los administradores', razon), h('button', { class: 'borde peligro', onclick: hacer('eliminar', () => ({ razon: razon.value }), 'Eliminada.') }, 'Eliminar factura')];
}
/** Pasar una factura con problemas a otra persona. `nota` da lo escrito en Revisión, para no perderlo. */
function asignar(x, nota) {
  const otras = (datos?.personas || []).filter(p => p.nombre !== (x.por || datos.nombre));
  if (!otras.length || ![FOTO, 'En revisión', 'Rechazada', 'Duplicada', 'Descartada'].includes(x.estado)) return false;
  const s = h('select', { onchange: () => { if (ruta.v === 'detalle') quieta = !!s.value; } }, h('option', { value: '' }, 'Elige una persona'), otras.map(p => h('option', { value: p.id }, p.nombre)));
  return [h('h2', null, 'Asignar'), h('p', { class: 'chico' }, 'Pasa a «Mis facturas» de esa persona, con la razón y la nota, y le llega un aviso.'), h('label', { class: 'campo' }, 'Persona', s),
    h('button', { class: 'borde', onclick: accion(async () => {
      const a = otras.find(p => p.id === s.value); if (!a) throw Error('Elige a quién asignarla.');
      await api('asignar', { envio: x.id, persona: a.id, ...(nota && { nota_factura: nota() }) });
      datos.mias = datos.mias.filter(y => y.id !== x.id); decir('Asignada a ' + a.nombre + '.'); ir(atras()); refrescar();
    }) }, 'Asignar factura')];
}
function vistaDetalle() {
  const x = datos?.mias.find(y => y.id === ruta.id) || datos?.todos?.find(y => y.id === ruta.id) || (ruta.mes && archivos.get(ruta.mes)?.find(y => y.id === ruta.id)) || (ruta.de === 'todas' && [...registradas.values()].flat().find(y => y.id === ruta.id));
  if (!x) buscarEnArchivo(ruta).catch(() => {});
  if (!x) return [h('h1', null, 'Factura'), h('p', { class: 'sub' }, datos && ruta.fin === JSON.stringify(datos.archivo || []) ? 'No se encuentra esa factura.' : 'Cargando…'), h('button', { class: 'texto', onclick: () => ir('mias') }, 'Ver mis facturas')];
  const mezcla = /comprobantes distintos/.test(x.razon);
  const ajena = x.mia === false;
  return [botonVolver(), h('h1', null, x.empresa || 'Factura'), h('p', null, sello(rotulo(x.estado))), x.razon && h('div', { class: 'nota' }, h('p', null, x.razon)), x.problema && h('div', { class: 'nota' }, h('p', null, tuvo(x))),
    ajena && [FOTO, 'Borrador'].includes(x.estado) && h('p', { class: 'sub' }, x.estado === FOTO ? `La nueva foto la envía ${x.por} desde su teléfono.` : `La subida se cortó. Se completa cuando ${x.por} abra la app con conexión.`),
    x.estado === FOTO && !ajena && !(mezcla && x.fotos.length > 1) && h('button', { class: 'fuerte aparte', onclick: accion(async () => {
      if (borrador.facturas.length && borrador.facturas[0].envio !== x.id && !confirm('Tienes facturas sin enviar. ¿Descartarlas y corregir esta?')) return;
      borrador = { ...vacio(), modo: 'corregir', razon: x.razon, facturas: [factura(x.fotos.map(f => ({ id: f, subida: true })), { nota: x.nota || '', envio: x.id })] }; await guardarBorrador(); ir('nueva');
    }) }, 'Tomar otra foto'),
    x.estado === FOTO && !ajena && !mezcla && h('button', { class: 'borde aparte', onclick: accion(async () => { await api('enviar', { envio: x.id, fotos: x.fotos, nota: x.nota || '' }); decir('Volvió a la cola con las mismas fotos.'); ir('mias'); refrescar(); }) }, 'Reintentar con las mismas fotos'),
    x.fotos.length > 1 && !ajena && [...PENDIENTES, 'En revisión', 'Eliminada'].every(e => e !== x.estado) && h('button', { class: (mezcla ? 'fuerte' : 'borde') + ' aparte', onclick: accion(() => separarEnviada(x)) }, 'Separar en facturas distintas'),
    visor(x), h('div', { class: 'nota' }, h('dl', null, [['Fecha', fecha(x.fecha)], ['NCF', x.ncf], ['Total', monto(x.total)], ['Enviada', cuando(x.creado)], ['La subió', x.asignada ? '' : x.por], ['La tiene', x.asignada && x.por], ['La asignó', x.asignada], ['Nota', x.nota]].filter(p => p[1]).map(p => [h('dt', null, p[0]), h('dd', null, p[1])]))), asignar(x), botonEliminar(x)];
}

// ---------- Todo el equipo (administrador) ----------
const rotulo = e => (e === 'Borrador' ? 'Subida incompleta' : e);
const GRUPOS = [['Necesitan otra foto', [FOTO]], ['En revisión', ['En revisión']], ['En proceso', PENDIENTES], ['Subidas incompletas', ['Borrador']]];
const CERRADAS = [['Corregidas y registradas', ['Registrada']], ['Rechazadas, duplicadas y descartadas', ['Rechazada', 'Duplicada', 'Descartada']], ['Eliminadas', ['Eliminada']]];
const tuvo = x => 'Problema que tuvo: ' + x.problema;
let grupoAbierto = '';
/** Desde cuándo está en ese estado: sirve para ver qué lleva días sin moverse. */
function demora(iso) {
  const dias = Math.round((new Date(fecha8601(new Date()) + 'T12:00') - new Date(fecha8601(iso) + 'T12:00')) / 864e5);
  return dias < 1 ? 'desde hoy' : dias === 1 ? 'desde ayer' : `desde hace ${dias} días`;
}
// Las registradas de todo el equipo, por mes. Cada mes se pide al abrirlo y otra vez si cambió la cantidad.
const registradas = new Map(), cuantasReg = mes => datos?.registradas?.find(x => x.mes === mes)?.n;
let mesEquipo = '';
async function traerRegistradas(mes) {
  registradas.set(mes, (await api('registradas', { mes })).facturas); if (ruta.v === 'todas' && mesEquipo === mes) pintar(true);
}
function alternarRegistradas(mes) {
  const lugar = () => document.getElementById('reg-' + mes)?.getBoundingClientRect().top ?? 0, antes = lugar();
  mesEquipo = mesEquipo === mes ? '' : mes; pintar(); scrollBy(0, lugar() - antes);
  if (mesEquipo && registradas.get(mes)?.length !== cuantasReg(mes)) traerRegistradas(mes).catch(e => { if (mesEquipo === mes && !registradas.has(mes)) { mesEquipo = ''; pintar(); } decir(e.message); });
}
function vistaTodas() {
  const t = (datos?.todos || []).filter(x => x.estado !== 'Registrada' || x.problema), de = es => t.filter(x => es.includes(x.estado)), abrirla = x => ir(x.estado === 'En revisión' ? 'revisar' : 'detalle', { id: x.id, de: 'todas' });
  const carta = x => tarjeta({ ...x, estado: rotulo(x.estado), razon: x.razon || (x.problema && tuvo(x)), por: x.mia ? '' : x.por, tuya: x.mia }, () => abrirla(x), !CERRADAS.some(([, es]) => es.includes(x.estado)) && demora(x.actualizado));
  const pendientes = GRUPOS.map(([n, es]) => [n, de(es).sort((a, b) => a.actualizado.localeCompare(b.actualizado))]).filter(g => g[1].length);
  return [titulo('Todo el equipo'), h('p', { class: 'sub' }, sinRed ? 'Sin conexión. Esto es lo último que se cargó.' : pendientes.length ? 'Primero, lo que lleva más tiempo esperando.' : 'No hay nada pendiente.'),
    pendientes.map(([n, xs]) => [h('h2', null, `${n} (${xs.length})`), xs.map(carta)]),
    datos?.registradas?.length > 0 && [h('h2', null, 'Registradas'), datos.registradas.map(({ mes, n }) => {
      const abierto = mesEquipo === mes, xs = abierto && registradas.get(mes);
      return h('section', { class: 'mes' }, h('button', { class: 'tarjeta', id: 'reg-' + mes, 'aria-expanded': String(abierto), onclick: () => alternarRegistradas(mes) },
        h('div', { class: 'arriba' }, h('b', null, nombreMes(mes)), h('span', { class: 'chico' }, cuantas(n), dibujo('M6 9l6 6 6-6')))),
        abierto && h('div', { class: 'delmes' }, xs ? ordenar(xs).map(carta) : h('p', { class: 'sub', role: 'status' }, 'Cargando…')));
    })],
    h('h2', null, datos?.registradas ? 'Con problemas, ya resueltas' : 'Resueltas'), CERRADAS.map(([n, es]) => {
      const xs = de(es).sort((a, b) => b.actualizado.localeCompare(a.actualizado)), abierto = grupoAbierto === n;
      return xs.length > 0 && h('section', { class: 'mes' }, h('button', { class: 'tarjeta', 'aria-expanded': String(abierto), onclick: () => { grupoAbierto = abierto ? '' : n; pintar(); } },
        h('div', { class: 'arriba' }, h('b', null, n), h('span', { class: 'chico' }, cuantas(xs.length), dibujo('M6 9l6 6 6-6')))), abierto && h('div', { class: 'delmes' }, xs.map(carta)));
    }), h('p', { class: 'chico' }, 'Las que tuvieron un problema, durante 60 días desde que se cerraron.' + (datos?.registradas ? '' : ' Las registradas sin problemas están en la hoja.'))];
}

// ---------- Revisión y equipo (administrador) ----------
function vistaRevision() {
  const r = datos?.revision || [];
  return [titulo('Revisión'), h('p', { class: 'sub' }, r.length ? 'No entran a la hoja hasta que decidas.' : 'No hay facturas por revisar.'), r.map(x => tarjeta(x, () => ir('revisar', { id: x.id }))),
    h('div', { class: 'pila sep' }, h('button', { class: 'borde', onclick: () => ir('equipo') }, 'Personas y códigos'), datos?.todos && h('button', { class: 'borde', onclick: () => ir('fallas') }, 'Registro de fallas'))];
}
function vistaRevisar() {
  const x = datos?.revision?.find(y => y.id === ruta.id);
  if (!x) return [h('h1', null, 'Revisión'), h('p', { class: 'sub' }, datos ? 'Esa factura ya no está en revisión.' : 'Cargando…'), h('button', { class: 'texto', onclick: () => ir('revision') }, 'Ver las pendientes')];
  quieta = true; // no repintar mientras se corrige
  const o = x.datos, c = {}, campo = (k, t, a = {}) => h('label', { class: 'campo' }, t, c[k] = h('input', { value: o[k] ?? '', autocomplete: 'off', ...a })), num = { inputmode: 'decimal' };
  const lista = (t, ops, val) => { const s = h('select', null, ops.map(v => h('option', { value: v }, v || 'Elige una'))); s.value = val; return [s, h('label', { class: 'campo' }, t, s)]; };
  const cats = datos.categorias || [], [cat, $cat] = lista('Categoría', ['', ...new Set([...cats, o.categoria].filter(Boolean))], o.categoria || ''), [val, $val] = lista('Validación', VALIDACIONES, /no encontrado/i.test(x.razon) ? 'No encontrado' : /DGII la confirma|Falta confirmar la categoría|Los montos no cuadran/.test(x.razon) ? 'Validado' : 'No Validado');
  const razon = h('input', { placeholder: 'Ej.: pide una nueva al proveedor', maxlength: 300 }), nota = h('input', { value: x.nota || '', maxlength: 300, placeholder: 'Se agrega a la columna Notas' });
  const escrito = () => ({ datos: { ...Object.fromEntries(Object.entries(c).map(([k, i]) => [k, i.value.trim()])), categoria: cat.value }, nota: nota.value.trim(), nota_factura: nota.value.trim() });
  const decidir = (decision, mas, dicho) => accion(async () => { await api('decidir', { envio: x.id, decision, ...mas() }); decir(dicho); datos.revision = datos.revision.filter(y => y !== x); if (datos.todos) datos.todos = datos.todos.filter(y => y.id !== x.id); ir(atras()); refrescar(); });
  const copiar = t => h('button', { class: 'borde', onclick: accion(async () => { await navigator.clipboard.writeText(t); decir('Copiado: ' + t); }) }, t);
  return [botonVolver(), h('h1', null, o.empresa || 'Factura'), h('p', { class: 'chico' }, x.asignada ? `La tiene ${x.por}. La asignó ${x.asignada}` : `La subió ${x.por} ${cuando(x.creado)}`),
    h('div', { class: 'nota' }, h('p', null, x.razon)), visor(x),
    x.confirmar && [h('h2', null, 'Confirmar en la DGII'), h('p', { class: 'chico' }, 'Toca un dato para copiarlo y pégalo en la página oficial. Si aparece como válida, elige "Validado" abajo.'),
      h('div', { class: 'pila' }, [o.rnc_emisor, o.ncf, o.codigo_seguridad].filter(Boolean).map(copiar), h('a', { class: 'boton', href: PAGINA_DGII, target: '_blank', rel: 'noopener' }, 'Abrir página de la DGII'))],
    h('h2', null, 'Datos'), campo('empresa', 'Proveedor'), h('div', { class: 'fila' }, campo('fecha', 'Fecha', { type: 'date' }), campo('rnc_emisor', 'RNC', { inputmode: 'numeric' })), campo('ncf', 'NCF o e-NCF', { autocapitalize: 'characters' }), x.confirmar && /^E/.test(o.ncf || '') && campo('codigo_seguridad', 'Código de seguridad', { autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' }),
    h('div', { class: 'fila' }, campo('monto_total', 'Total', num), campo('monto_bruto', 'Bruto', num)), h('div', { class: 'fila' }, campo('itbis', 'ITBIS', num), campo('propina_legal', '% de Ley', num)),
    campo('descripcion', 'Descripción'), $cat, $val, h('label', { class: 'campo' }, 'Nota (opcional)', nota),
    h('div', { class: 'pila' }, h('button', { class: 'fuerte', onclick: decidir('aprobar', () => ({ ...escrito(), validacion: val.value }), 'Registrada en la hoja.') }, 'Aprobar y registrar'),
      h('button', { class: 'borde', onclick: decidir('reconsultar', escrito, datos.personas ? 'Volvió a la cola con tus cambios.' : 'Volvió a la cola.') }, 'Consultar de nuevo')),
    h('h2', null, 'Descartar'), h('label', { class: 'campo' }, 'Razón, se le envía a quien la subió', razon), h('button', { class: 'borde peligro', onclick: decidir('descartar', () => ({ razon: razon.value, nota_factura: nota.value.trim() }), 'Descartada.') }, 'Descartar factura'), asignar(x, () => nota.value.trim()), botonEliminar(x)];
}
function vistaFallas() {
  const caja = h('div', { role: 'status' }, h('p', { class: 'sub' }, 'Cargando…'));
  api('fallas').then(({ fallas }) => caja.replaceChildren(...(fallas.length ? fallas.map(f => h('div', { class: 'tarjeta' }, h('div', { class: 'arriba' }, h('b', null, f.quien === 'worker' ? 'Mac, al procesar una factura' : f.quien[0].toUpperCase() + f.quien.slice(1)), h('span', { class: 'chico' }, cuando(f.fecha))),
    h('p', { class: 'razon' }, f.detalle))) : [h('div', { class: 'nota' }, h('p', null, 'No hay fallas registradas.'))])), e => { caja.replaceChildren(h('p', { class: 'sub' }, e.message)); });
  quieta = true;
  return [botonVolver(), h('h1', null, 'Registro de fallas'), h('p', { class: 'sub' }, 'Las últimas 50 del servidor, la Mac y los teléfonos. Una factura que falla se reintenta sola.'), caja];
}
let equipo = null, codigoNuevo = null;
function vistaEquipo() {
  if (!equipo) api('equipo').then(r => { equipo = r.equipo; if (ruta.v === 'equipo') pintar(); }, e => decir(e.message));
  quieta = true;
  const n = h('input', { autocomplete: 'off', maxlength: 60 }), dir = location.origin + location.pathname;
  return [botonVolver(), h('h1', null, 'Personas y códigos'), h('p', { class: 'sub' }, 'Cada persona entra con su propio código.'),
    codigoNuevo && h('div', { class: 'nota' }, h('p', null, 'Código de ' + codigoNuevo.nombre + ':'), h('p', { class: 'codigo' }, codigoNuevo.codigo), h('p', { class: 'chico' }, 'No se vuelve a mostrar. Si se pierde, crea otro.'),
      navigator.share && h('button', { class: 'borde', onclick: accion(() => navigator.share({ text: `Para registrar facturas, abre ${dir} en Safari, agrégala a tu pantalla de inicio y entra con este código: ${codigoNuevo.codigo}` }).catch(() => {})) }, 'Compartir instrucciones')),
    (equipo || []).map(u => h('div', { class: 'tarjeta' }, h('div', { class: 'arriba' }, h('b', null, u.nombre), h('div', { class: 'dosbotones' }, u.yo === false && u.activo && h('button', { class: 'texto', 'aria-label': 'Nuevo código para ' + u.nombre, onclick: accion(async () => {
      if (!confirm(`¿Crear un código nuevo para ${u.nombre}? El anterior deja de servir y se cierra la app en sus teléfonos.`)) return;
      codigoNuevo = { nombre: u.nombre, codigo: (await api('persona', { id: u.id, renovar: true })).codigo }; equipo = null; pintar(); scrollTo(0, 0);
    }) }, 'Nuevo código'), !u.admin && h('button', { class: 'texto' + (u.activo ? ' peligro' : ''), onclick: accion(async () => {
      if (u.activo && !confirm('¿Desactivar el acceso de ' + u.nombre + '?')) return; await api('persona', { id: u.id, activo: !u.activo }); equipo = null; pintar();
    }) }, u.activo ? 'Desactivar' : 'Activar'))), h('div', { class: 'chico' }, !u.activo ? 'Sin acceso' : !u.entro ? 'Aún no ha entrado' : u.avisos ? 'Avisos activos' : 'Sin avisos: no se entera si hay problemas'))),
    h('h2', null, 'Agregar persona'), h('label', { class: 'campo' }, 'Nombre', n), h('button', { class: 'fuerte', onclick: accion(async () => { const nombre = n.value.trim(); codigoNuevo = { nombre, codigo: (await api('persona', { nueva: nombre })).codigo }; equipo = null; pintar(); scrollTo(0, 0); }) }, 'Crear código')];
}

// ---------- Pantalla ----------
const ICONO = { nueva: 'M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7', mias: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', revision: 'M4 12l5 5L20 6', todas: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c0-4 3-6 6.5-6s6.5 2 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.4M18 14.4c2.2.8 3.5 2.7 3.5 5.6' };
const $pestanas = h('div', { class: 'pestanas' });
$barra.replaceChildren(h('span', { class: 'gota' }), $pestanas); // la gota no se vuelve a crear: por eso puede deslizarse
function pintarBarra() {
  pintarCola(); const s = sesion.get(); $barra.hidden = !s || ruta.v === 'avisos'; if ($barra.hidden) return;
  const act = { detalle: ruta.de || 'mias', revisar: ruta.de || 'revision', equipo: 'revision', fallas: 'revision' }[ruta.v] || ruta.v;
  const cuenta = { mias: (datos?.mias || []).filter(x => x.estado === FOTO).length + enCola.filter(x => x.error).length, revision: datos?.revision?.length, todas: datos?.todos?.filter(x => !x.mia && [FOTO, 'Borrador'].includes(x.estado)).length };
  const ps = [['nueva', 'Nueva'], ['mias', 'Mis facturas'], s.admin && datos?.todos && ['todas', 'Equipo'], s.admin && ['revision', 'Revisión']].filter(Boolean);
  $barra.style.setProperty('--n', ps.length); $barra.style.setProperty('--i', Math.max(0, ps.findIndex(([v]) => v === act)));
  $pestanas.replaceChildren(...ps.map(([v, t]) => h('button', { 'aria-current': v === act && 'page', onclick: () => ir(v) }, dibujo(ICONO[v]), t, cuenta[v] > 0 && h('i', null, String(cuenta[v])))));
}
/** auto: refresco periódico, que no debe borrar lo que se está escribiendo. */
function pintar(auto) {
  const VISTAS = { nueva: vistaNueva, mias: vistaMias, detalle: vistaDetalle, revision: vistaRevision, revisar: vistaRevisar, equipo: vistaEquipo, avisos: vistaAvisos, todas: vistaTodas, fallas: vistaFallas };
  const v = !sesion.get() ? (iOS && !instalada && !sessionStorage.getItem('navegador') ? vistaInstalar : vistaEntrar) : VISTAS[ruta.v];
  if (auto && $vista.contains(document.activeElement) && document.activeElement.matches('input:not([type=file]), select')) return;
  $vista.replaceChildren(...v().flat(9).filter(Boolean)); pintarBarra();
}
function abrir(envio) { if (!envio) return; ir(datos?.revision?.some(x => x.id === envio) ? 'revisar' : 'detalle', { id: envio }); refrescar().then(() => { if (ruta.v === 'detalle' && datos?.revision?.some(x => x.id === envio)) ir('revisar', { id: envio }); }); }

// ---------- Gestos ----------
// Bajar para actualizar y deslizar desde el borde izquierdo para volver. iOS no los ofrece en apps instaladas desde Safari.
const $tirar = document.getElementById('tirar');
let g = null;
const soltar = () => { $vista.style.transform = ''; $tirar.style.transform = ''; $tirar.className = ''; g = null; };
addEventListener('touchstart', e => {
  if (e.touches.length !== 1 || document.querySelector('dialog')) { if (g) soltar(); return; }
  const t = e.touches[0];
  if (t.clientX <= 28 && atras()) g = { modo: 'atras', x: t.clientX, y: t.clientY };
  else if (scrollY <= 0 && ['mias', 'todas', 'revision', 'detalle'].includes(ruta.v)) g = { modo: 'tirar', x: t.clientX, y: t.clientY };
}, { passive: true });
addEventListener('touchmove', e => {
  if (!g) return;
  const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y;
  if (!g.firme) {
    if (Math.hypot(dx, dy) < 10) return;
    if (g.modo === 'atras' ? dx < Math.abs(dy) * 1.5 : dy < Math.abs(dx) * 1.5 || scrollY > 0) { g = null; return; }
    g.firme = true;
  }
  if (e.cancelable) e.preventDefault();
  g.d = Math.max(0, g.modo === 'atras' ? dx : dy);
  if (g.modo === 'atras') $vista.style.transform = `translateX(${g.d}px)`;
  else { const b = Math.min(90, g.d / 2); $tirar.style.transform = `translateY(${b}px)`; $tirar.className = 'ver'; $tirar.textContent = b >= 45 ? 'Suelta para actualizar' : 'Baja para actualizar'; }
}, { passive: false });
addEventListener('touchend', () => {
  if (!g) return;
  const { modo, d = 0 } = g; soltar();
  if (modo === 'atras' && d > 70) volver();
  if (modo === 'tirar' && d >= 90) { decir('Actualizando…'); actualizar(); }
});
addEventListener('touchcancel', soltar);

borrador = leerBorrador(await local.leer('borrador').catch(() => null));
datos = JSON.parse(localStorage.getItem('lista') || 'null');
if (!sesion.get()) datos = null;
localStorage.removeItem('orden'); // preferencia de una versión anterior
addEventListener('sin-sesion', () => { olvidar(); quieta = false; pintar(); });
addEventListener('online', subirCola);
let salio = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { salio = Date.now(); return; }
  if (subiendo && Date.now() - salio > 5000) { retomar = true; cortarSubidas(); }
  if (subiendo) despierta(true); else subirCola();
});
setInterval(() => { if (!document.hidden && sesion.get() && (enCola.length || (datos?.todos || datos?.mias)?.some(x => PENDIENTES.includes(x.estado)))) subirCola(); }, 20000);
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js');
  navigator.serviceWorker.addEventListener('message', e => abrir(e.data?.abrir));
}
const pedido = new URLSearchParams(location.search).get('envio');
if (pedido) history.replaceState(null, '', './');
pintar(); if (pedido && sesion.get()) abrir(pedido); else subirCola();
