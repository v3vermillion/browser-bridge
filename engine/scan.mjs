// The barcode reader of real Android phones, for the emulator that lacks it (docs/android.md, "Reading barcodes").
//
// Chrome on Android offers pages a reader of its own (BarcodeDetector), which hands the work to a part of Google's
// services on the phone. In the emulator Chrome says that it has the reader, and it never finds a code, not even in
// a perfect one that the page draws itself. A page that trusts it would look broken when it is not. So Chrome's
// reader is asked first, and what it doesn't find is looked for by a free reader (ZXing) here on the machine. The
// result and the conditions stamp say so. Out of reach: a page that uses the reader in a worker.
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';

// Chrome's names for the kinds of code, and ZXing's.
const KINDS = { aztec: 'Aztec', code_128: 'Code128', code_39: 'Code39', code_93: 'Code93', codabar: 'Codabar', data_matrix: 'DataMatrix', ean_13: 'EAN13', ean_8: 'EAN8', itf: 'ITF', pdf417: 'PDF417', qr_code: 'QRCode', upc_a: 'UPCA', upc_e: 'UPCE' };
const NAMES = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v, k]));

// Runs in the page before its own scripts.
export function readerInPage() {
  const Native = window.BarcodeDetector;
  if (!Native || window.__bridgeReader) return;
  Object.defineProperty(window, '__bridgeReader', { value: true });
  const kinds = new WeakMap(), own = Native.prototype.detect;
  let useless = false;   // Chrome's reader missed a code that the other one read: it is not asked again
  const Reader = new Proxy(Native, { construct(t, args, to) { const d = Reflect.construct(t, args, to === Reader ? t : to); kinds.set(d, args[0] && args[0].formats ? [...args[0].formats].map(String) : []); return d; } });
  Native.prototype.constructor = Reader;
  // The picture's brightness only, at most 1280 pixels long: what a reader needs.
  const grey = async (from) => {
    let data, w, h, k = 1;
    if (from instanceof ImageData) ({ data, width: w, height: h } = from);
    else {
      const src = from instanceof Blob ? await createImageBitmap(from) : from;
      const W = src.videoWidth || src.naturalWidth || src.displayWidth || (typeof src.width === 'number' ? src.width : 0), H = src.videoHeight || src.naturalHeight || src.displayHeight || (typeof src.height === 'number' ? src.height : 0);
      if (!W || !H) return null;
      k = Math.min(1, 1280 / Math.max(W, H)); w = Math.max(1, Math.round(W * k)); h = Math.max(1, Math.round(H * k));
      const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(src, 0, 0, w, h);
      data = g.getImageData(0, 0, w, h).data;
    }
    const o = new Uint8Array(w * h);
    for (let i = 0, j = 0; j < o.length; i += 4, j++) o[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    let s = ''; for (let i = 0; i < o.length; i += 32768) s += String.fromCharCode.apply(null, o.subarray(i, i + 32768));
    return { w, h, k, pixels: btoa(s) };
  };
  Object.defineProperty(Native.prototype, 'detect', { configurable: true, writable: true, value: async function detect(source) {
    const first = useless ? [] : await own.call(this, source);   // its errors (no picture yet, a picture of another site) are the page's
    if (first.length) return first;
    const p = await grey(source).catch(() => null);
    const found = p ? await window.__bridgeReadCodes({ ...p, kinds: kinds.get(this) || [] }).catch(() => []) : [];
    if (found.length) useless = true;
    return found.map((f) => {
      const cornerPoints = f.corners.map(([x, y]) => ({ x: x / p.k, y: y / p.k })), xs = cornerPoints.map((c) => c.x), ys = cornerPoints.map((c) => c.y);
      const left = Math.min(...xs), top = Math.min(...ys);
      return { rawValue: f.text, format: f.kind, cornerPoints, boundingBox: new DOMRectReadOnly(left, top, Math.max(...xs) - left, Math.max(...ys) - top) };
    });
  } });
  window.BarcodeDetector = Reader;
}

let zxing = null;
async function ready() {
  const need = createRequire(import.meta.url), m = await import('zxing-wasm/reader');
  m.prepareZXingModule({ overrides: { wasmBinary: await fs.readFile(need.resolve('zxing-wasm/reader/zxing_reader.wasm')) } });   // the file that was installed, never one from the web
  return m;
}
export async function readCodes({ w, h, pixels, kinds = [] }) {
  if (!(w > 0 && h > 0 && w * h <= 16e6)) return [];
  const g = Buffer.from(String(pixels), 'base64');
  if (g.length !== w * h) return [];
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) { data[j] = data[j + 1] = data[j + 2] = g[i]; data[j + 3] = 255; }
  const formats = kinds.map((k) => KINDS[k]).filter(Boolean);
  if (kinds.length && !formats.length) return [];
  const m = await (zxing ??= ready());
  const found = await m.readBarcodes({ data, width: w, height: h }, { formats: formats.length ? formats : Object.values(KINDS), maxNumberOfSymbols: 10 });
  return found.filter((f) => f.isValid && NAMES[f.format]).map((f) => ({ text: f.text, kind: NAMES[f.format], corners: ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'].map((c) => [f.position[c].x, f.position[c].y]) }));
}

export class Reader {
  constructor() { this.contexts = new WeakSet(); this.used = false; this.news = []; }
  async install(context) {
    if (this.contexts.has(context)) return;
    this.contexts.add(context);
    await context.exposeBinding('__bridgeReadCodes', async (_source, d) => {
      this.used = true;
      const found = await readCodes(d || {});
      for (const f of found) { const line = `${f.kind} ${f.text}`; if (this.last !== line) { this.last = line; if (this.news.length < 20) this.news.push(line); } }
      return found;
    });
    await context.addInitScript(readerInPage);
    for (const p of context.pages()) for (const f of p.frames()) await f.evaluate(readerInPage).catch(() => {});
  }
  // What to say with this step, if the page read something in it.
  line() {
    if (!this.news.length) return null;
    const got = this.news.splice(0);
    return `the page's barcode reader read: ${got.join(', ')} (Chrome's own reader finds nothing in this emulator; a stand-in read it from the same picture)`;
  }
}
