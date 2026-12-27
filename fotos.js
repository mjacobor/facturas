// Prepara cada foto en el teléfono: la endereza, le quita la ubicación y revisa nitidez y QR.
const AREA = 16e6; // el lienzo de Safari admite hasta 16.7 millones de píxeles; con menos se pierden los QR de recibos largos
ZXingWASM.prepareZXingModule({ overrides: { locateFile: () => new URL('lib/zxing_reader.wasm', import.meta.url).href } });

function lienzo(img, e) {
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * e); c.height = Math.round(img.height * e);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
  return { c, x };
}
/** Varianza del laplaciano: baja cuando la imagen está movida o desenfocada. */
export function nitidez(img) {
  const { c, x } = lienzo(img, Math.min(1, 1000 / Math.max(img.width, img.height))), { data: d } = x.getImageData(0, 0, c.width, c.height), w = c.width, g = new Float32Array(w * c.height);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11;
  let n = 0, s = 0, s2 = 0;
  for (let y = 1; y < c.height - 1; y++) for (let k = 1; k < w - 1; k++) {
    const i = y * w + k, v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
    n++; s += v; s2 += v * v;
  }
  return s2 / n - (s / n) ** 2;
}
/** Emisor y e-NCF del QR de la DGII; vacío si es otro QR. Sirve para saber si dos fotos son de la misma factura. */
export function claveQR(texto) {
  if (!/^https:\/\/(ecf|fc)\.dgii\.gov\.do\//i.test(texto)) return '';
  const q = {}; new URL(texto).searchParams.forEach((v, k) => { q[k.toLowerCase()] = v.trim().toUpperCase(); });
  const k = q.rncemisor && q.encf ? q.rncemisor + '|' + q.encf : '';
  if (k) textos.set(k, texto);
  return k;
}
const textos = new Map(); // el texto completo de cada QR leído, para enviarlo con la foto
/** Guarda el QR leído dentro del JPEG, como comentario: así la Mac no depende de volver a leerlo. */
export function conQR(jpg, claves) {
  const t = claves.length === 1 && textos.get(claves[0]), b = new Uint8Array(jpg); if (!t || t.length > 2000) return jpg;
  const c = new TextEncoder().encode('QR:' + t), r = new Uint8Array(b.length + c.length + 4), n = c.length + 2;
  r.set(b.subarray(0, 2)); r.set([0xFF, 0xFE, n >> 8, n & 255], 2); r.set(c, 6); r.set(b.subarray(2), 6 + c.length);
  return r.buffer;
}
export const BORROSA = 120; // las fotos nítidas de octubre dan más de 1,400; las desenfocadas, menos de 25
/** Copia en grises a otro ancho, con un suavizado opcional que cierra los puntos blancos del papel térmico. */
function variante(img, ancho, suave) {
  const { c, x } = lienzo(img, ancho / img.width), i = x.getImageData(0, 0, c.width, c.height), d = i.data, w = c.width, h = c.height, n = w * h;
  let g = new Float32Array(n);
  for (let k = 0; k < n; k++) g[k] = d[k * 4] * .3 + d[k * 4 + 1] * .59 + d[k * 4 + 2] * .11;
  for (let v = 0; v < suave * 2; v++) { // cada pasada es un promedio 3×3
    const t = g.slice();
    for (let y = 1; y < h - 1; y++) for (let k = y * w + 1; k < y * w + w - 1; k++) t[k] = (g[k] * 4 + (g[k - 1] + g[k + 1] + g[k - w] + g[k + w]) * 2 + g[k - w - 1] + g[k - w + 1] + g[k + w - 1] + g[k + w + 1]) / 16;
    g = t;
  }
  for (let k = 0; k < n; k++) d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = g[k];
  c.width = 0;
  return i;
}
const VARIANTES = [[1000, 1], [700, 1], [1400, 0], [1000, 2], [700, 0], [500, 1], [1400, 2], [1000, 0]];
const deteccion = 'BarcodeDetector' in window ? new BarcodeDetector({ formats: ['qr_code'] }) : null; // si el sistema trae lector, suele ser mejor
async function claves(imagen) {
  try { return (await ZXingWASM.readBarcodes(imagen, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 8 })).map(q => claveQR(q.text)).filter(Boolean); } catch (_) { return []; }
}
async function clavesSistema(img) { try { return deteccion ? (await deteccion.detect(img)).map(q => claveQR(q.rawValue)).filter(Boolean) : []; } catch (_) { return []; } }
/** QR de la DGII que hay en una imagen. Con vueltas = 1 prueba una sola variante: es lo que usa el escáner en cada cuadro. */
export async function leerQR(img, desde = 0, vueltas = VARIANTES.length) {
  const r = new Set(await clavesSistema(img));
  for (let i = 0; i < vueltas && !r.size; i++) { const [w, s] = VARIANTES[(desde + i) % VARIANTES.length]; if (w <= img.width * 1.6) (await claves(variante(img, w, s))).forEach(k => r.add(k)); }
  return [...r];
}
const jpeg = (c, q) => new Promise(ok => c.toBlob(ok, 'image/jpeg', q)).then(b => b.arrayBuffer());
/** Copia liviana para mostrar en pantalla sin volver a pedirla al servidor. */
export async function reducir(img) {
  const { c } = lienzo(img, Math.min(1, Math.sqrt(3e6 / (img.width * img.height)))), r = await jpeg(c, .8);
  c.width = 0;
  return r;
}
export async function preparar(archivo) {
  const img = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  const { c, x } = lienzo(img, Math.min(1, Math.sqrt(AREA / (img.width * img.height)))), borrosa = nitidez(img) < BORROSA;
  const datos = await jpeg(c, .9);
  let r = await claves(x.getImageData(0, 0, c.width, c.height));
  if (!r.length) r = await leerQR(img);
  const mini = await reducir(img);
  img.close(); c.width = 0; // Safari tarda en liberar la memoria de los lienzos
  const leidas = [...new Set(r)];
  return { datos: conQR(datos, leidas), mini, borrosa, claves: leidas };
}
