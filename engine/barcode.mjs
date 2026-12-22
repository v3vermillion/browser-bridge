// Product barcodes as pictures, for the camera stand-in (camera.mjs, docs/camera.md): `camera barcode 4006381333931`.
//
// EAN-13, UPC-A (the same symbol with a leading 0) and EAN-8: the codes printed on things sold in shops. Other kinds
// (QR, Code 128, Data Matrix) are not made here: give the camera a picture of one instead.

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map((p) => [...p].map((b) => (b === '1' ? '0' : '1')).join(''));
const G = R.map((p) => [...p].reverse().join(''));
// Which of the six left digits of an EAN-13 are drawn with the G patterns says what its first digit is.
const FIRST = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

// The check digit of a code given without it: digits are weighted 3 and 1 alternately, from the right.
export function checkDigit(digits) {
  let sum = 0;
  [...digits].reverse().forEach((d, i) => { sum += Number(d) * (i % 2 ? 1 : 3); });
  return String((10 - (sum % 10)) % 10);
}

// What was asked for, as a full code: { kind, digits }. 13 digits: EAN-13; 12: UPC-A; 8: EAN-8. With 11 or 7 digits
// the check digit is worked out (UPC-A, EAN-8). A wrong check digit is an error that names the right one: a scanner
// would refuse the code, and nobody would know why.
export function readCode(text) {
  const digits = String(text ?? '').replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits)) throw new Error(`A barcode here is made of digits only (EAN-13, UPC-A or EAN-8), not "${String(text).slice(0, 40)}". For any other code, give the camera a picture of it.`);
  if (digits.length === 11) return { kind: 'UPC-A', digits: digits + checkDigit(digits) };
  if (digits.length === 7) return { kind: 'EAN-8', digits: digits + checkDigit(digits) };
  return full({ 13: 'EAN-13', 12: 'UPC-A', 8: 'EAN-8' }[digits.length], digits);
}
function full(kind, digits) {
  if (!kind) throw new Error(`A barcode of ${digits.length} digits is none of EAN-13 (13 digits), UPC-A (12) or EAN-8 (8).`);
  const want = checkDigit(digits.slice(0, -1));
  if (digits.slice(-1) !== want) throw new Error(`${digits} is not a valid ${kind}: its last digit (the check digit) would be ${want}, so ${digits.slice(0, -1)}${want}. A scanner refuses a code with a wrong check digit.`);
  return { kind, digits };
}

// The bars, as a string of 1 (dark) and 0 (light) modules, without the quiet zones.
export function modules({ kind, digits }) {
  if (kind === 'EAN-8') return `101${[...digits.slice(0, 4)].map((d) => L[d]).join('')}01010${[...digits.slice(4)].map((d) => R[d]).join('')}101`;
  const d = kind === 'UPC-A' ? `0${digits}` : digits;
  const parity = FIRST[d[0]];
  return `101${[...d.slice(1, 7)].map((x, i) => (parity[i] === 'L' ? L : G)[x]).join('')}01010${[...d.slice(7)].map((x) => R[x]).join('')}101`;
}

// The barcode as an SVG picture: dark bars on white with the quiet zones a scanner needs, the guard bars longer,
// and the digits printed underneath, as on a product.
export function barcodeSvg(code, { module = 4, height = 220 } = {}) {
  const bars = modules(code);
  const quiet = 11, w = (bars.length + 2 * quiet) * module, text = Math.round(module * 7), h = height + text + module * 4;
  const guards = code.kind === 'EAN-8' ? [[0, 3], [31, 36], [64, 67]] : [[0, 3], [45, 50], [92, 95]];
  let rects = '';
  for (let i = 0; i < bars.length;) {
    if (bars[i] === '0') { i++; continue; }
    let j = i;
    while (bars[j] === '1') j++;
    const guard = guards.some(([a, b]) => i >= a && i < b);
    rects += `<rect x="${(quiet + i) * module}" y="${module * 2}" width="${(j - i) * module}" height="${height + (guard ? text * 0.55 : 0)}"/>`;
    i = j;
  }
  const y = module * 2 + height + text * 0.95, t = (x, s) => `<text x="${x * module}" y="${y}" text-anchor="middle">${s}</text>`;
  let digits = '';
  if (code.kind === 'EAN-8') digits = t(quiet + 3 + 14, code.digits.slice(0, 4).split('').join(' ')) + t(quiet + 36 + 14, code.digits.slice(4).split('').join(' '));
  else {
    const d = code.kind === 'UPC-A' ? `0${code.digits}` : code.digits;
    digits = (code.kind === 'UPC-A' ? '' : t(quiet - 5, d[0])) + t(quiet + 3 + 21, d.slice(1, 7).split('').join(' ')) + t(quiet + 50 + 21, d.slice(7).split('').join(' '));
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fff"/><g fill="#111">${rects}</g><g fill="#111" font-family="Arial, Helvetica, sans-serif" font-size="${text}">${digits}</g></svg>`;
}
