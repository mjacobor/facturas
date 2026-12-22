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
  return q.rncemisor && q.encf ? q.rncemisor + '|' + q.encf : '';
}
export const BORROSA = 120; // las fotos nítidas de octubre dan más de 1,400; las desenfocadas, menos de 25
export async function preparar(archivo) {
  const img = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
  const { c, x } = lienzo(img, Math.min(1, Math.sqrt(AREA / (img.width * img.height)))), borrosa = nitidez(img) < BORROSA;
  const blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', .9));
  let claves = [];
  try {
    const r = await ZXingWASM.readBarcodes(x.getImageData(0, 0, c.width, c.height), { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 8 });
    claves = [...new Set(r.map(q => claveQR(q.text)).filter(Boolean))];
  } catch (_) { /* sin lector, la Mac lo intenta después */ }
  img.close(); c.width = 0; // Safari tarda en liberar la memoria de los lienzos
  return { datos: await blob.arrayBuffer(), borrosa, claves };
}
