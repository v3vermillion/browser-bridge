#!/usr/bin/env node
// Self-test for the camera stand-in (camera.mjs, barcode.mjs, docs/camera.md), against a local page that films
// and reads what it sees with a small barcode reader of its own. No network.
//
//   barcodes    EAN-13, UPC-A and EAN-8 are made right (known codes, check digits; a wrong check digit is refused
//               with the right one named)
//   the stream  a page that asks for the back camera gets a playing video of the right size, whose frames hold a
//               barcode that reads back; what the camera shows changes while the page is filming
//   holding it  dim is darker, blurred has softer edges, far is smaller, moving moves, the others change the frame;
//               two things in view are both there
//   answers     allow, deny, none, busy, and the question left open until it is answered; what the page can find
//               out about cameras before and after
//   files       a picture and a video sent with the session; a file that is neither is refused in words
//   not there   a session without a camera leaves the page's camera functions alone
//
//   node selftest-camera.mjs      (BROWSER=webkit|firefox for another Linux browser; on Windows: real Edge;
//                                  CAMERA_OS=windows elsewhere: the Windows path with a stand-in for Edge)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { barcodeSvg, checkDigit, modules, readCode } from './barcode.mjs';
import { kindOf } from './camera.mjs';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-camera-test-'));
const onWindows = process.platform === 'win32' || process.env.CAMERA_OS === 'windows';
const browserName = process.env.BROWSER || (onWindows ? 'edge' : 'chromium');
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1100)})` : ''}`); if (!cond) failures++; };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// A PNG made here: left half red, right half blue.
function png(w, h, colourAt) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = colourAt(x, y); const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const filesDir = path.join(tmp, 'files');
await fs.mkdir(filesDir, { recursive: true });
await fs.writeFile(path.join(filesDir, 'halves.png'), png(64, 48, (x) => (x < 32 ? [220, 30, 30] : [30, 30, 220])));
await fs.writeFile(path.join(filesDir, 'notes.txt'), 'just some text, not a picture');

// The page: films on request, and reads an EAN-13 from one line of the frame (run lengths against the code tables).
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>A scanner</title>
<style>body{font:16px Arial,sans-serif;margin:12px} video{width:100%;max-width:640px;background:#000} button{min-height:48px;min-width:110px}</style></head><body>
<h1>A scanner</h1><button id="scan">Scan</button> <button id="stop">Stop</button><p id="state">idle</p><video id="v" playsinline muted autoplay></video>
<script>
const L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const R = L.map((p) => [...p].map((b) => b === '1' ? '0' : '1').join('')), G = R.map((p) => [...p].reverse().join(''));
const FIRST = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
const v = document.getElementById('v'), state = document.getElementById('state');
let stream = null;
const frame = () => { const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(v, 0, 0); return x; };
window.start = async (constraints) => {
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints || { video: { facingMode: 'environment' } });
    v.srcObject = stream; await v.play().catch(() => {});
    for (let i = 0; i < 60 && !v.videoWidth; i++) await new Promise((ok) => setTimeout(ok, 50));
    const t = stream.getVideoTracks()[0];
    state.textContent = 'filming';
    return { ok: true, label: t.label, settings: t.getSettings(), facing: t.getCapabilities().facingMode, vw: v.videoWidth, vh: v.videoHeight, tracks: stream.getTracks().map((k) => k.kind), live: t.readyState };
  } catch (e) { state.textContent = 'no camera: ' + e.name; return { ok: false, name: e.name, constraint: e.constraint || null }; }
};
window.stop = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; state.textContent = 'stopped'; };
document.getElementById('scan').onclick = () => { state.textContent = 'asking'; window.start(); };
document.getElementById('stop').onclick = window.stop;
// The page listens for its video ending, as pages do. (Registered by the page's own script: a listener added
// straight from a test's evaluate call is treated by Firefox as the browser's own and gets no events sent by a page.)
window.watchEnd = () => { window.__ended = 0; window.__on = 0; for (const t of v.srcObject.getVideoTracks()) { t.addEventListener('ended', () => { window.__ended++; }); t.onended = () => { window.__on++; }; } };
window.pixel = (fx, fy) => [...frame().getImageData(Math.round(fx * v.videoWidth), Math.round(fy * v.videoHeight), 1, 1).data].slice(0, 3);
// Where the dark of the picture is, left to right (0 to 1): the middle of everything darker than the background.
window.where = () => { const x = frame(), w = v.videoWidth, d = x.getImageData(0, 0, w, v.videoHeight).data; let n = 0, sx = 0; for (let i = 0; i < d.length; i += 4) { if ((d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10 < 70) { n++; sx += (i / 4) % w; } } return n ? sx / n / w : null; };
window.stats = () => { const x = frame(), d = x.getImageData(0, 0, v.videoWidth, v.videoHeight).data; let sum = 0, dark = 0, edges = 0, prev = 0; for (let i = 0; i < d.length; i += 4) { const l = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10; sum += l; if (l < 70) dark++; if (i % (v.videoWidth * 4)) edges += Math.abs(l - prev); prev = l; } const n = d.length / 4; return { mean: sum / n, dark: dark / n, edges: edges / n }; };
window.read = (fx0, fx1, fy) => {
  const x0 = Math.round(fx0 * v.videoWidth), w = Math.round((fx1 - fx0) * v.videoWidth), d = frame().getImageData(x0, Math.round(fy * v.videoHeight), w, 1).data;
  const lum = []; for (let i = 0; i < d.length; i += 4) lum.push((d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10);
  const th = (Math.min(...lum) + Math.max(...lum)) / 2, runs = [];
  for (const l of lum) { const b = l < th ? 1 : 0; if (runs.length && runs[runs.length - 1][0] === b) runs[runs.length - 1][1]++; else runs.push([b, 1]); }
  for (let s = 0; s + 59 <= runs.length; s++) {
    if (!runs[s][0]) continue;
    const part = runs.slice(s, s + 59).map((r) => r[1]), digit = (at) => { const four = part.slice(at, at + 4), sum = four.reduce((a, b) => a + b, 0); let bits = '', dark = at < 27 ? 0 : 1; for (const r of four) { bits += String(dark).repeat(Math.max(1, Math.round(r * 7 / sum))); dark = 1 - dark; } return bits; };
    let left = '', parity = '', right = '', ok = true;
    for (let i = 0; i < 6 && ok; i++) { const b = digit(3 + i * 4); const l = L.indexOf(b), g = G.indexOf(b); if (l >= 0) { left += l; parity += 'L'; } else if (g >= 0) { left += g; parity += 'G'; } else ok = false; }
    for (let i = 0; i < 6 && ok; i++) { const r = R.indexOf(digit(32 + i * 4)); if (r >= 0) right += r; else ok = false; }
    const first = FIRST.indexOf(parity);
    if (!ok || first < 0) continue;
    const code = first + left + right; let sum = 0; [...code.slice(0, 12)].reverse().forEach((c, i) => { sum += Number(c) * (i % 2 ? 1 : 3); });
    if (String((10 - sum % 10) % 10) === code[12]) return code;
  }
  return null;
};
window.devices = async () => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').map((d) => ({ label: d.label, id: d.deviceId }));
window.permission = async () => { try { return (await navigator.permissions.query({ name: 'camera' })).state; } catch (e) { return 'no answer: ' + e.name; } };
</script></body></html>`;
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(p === '/outer' ? '<!doctype html><title>Outer</title><h1>Outer</h1><iframe src="/" allow="camera" width="380" height="500"></iframe>' : PAGE);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------------------- barcodes
{
  const ean = readCode('4006381333931');
  check('an EAN-13 is made right: 95 modules, the known pattern for a known code', ean.kind === 'EAN-13' && modules(ean) === '10100011010100111010111101111010001001011001101010100001010000101000010111010010000101100110101', modules(ean));
  check('a UPC-A and an EAN-8 are told by their length, and the check digit is worked out when it is left off', readCode('036000291452').kind === 'UPC-A' && readCode('03600029145').digits === '036000291452' && readCode('9638507').digits === '96385074' && modules(readCode('96385074')).length === 67 && checkDigit('400638133393') === '1');
  let said = '';
  try { readCode('4006381333930'); } catch (e) { said = e.message; }
  check('a wrong check digit is refused, and the right code is named', /not a valid EAN-13/.test(said) && said.includes('4006381333931'), said);
  said = '';
  try { readCode('ABC-123'); } catch (e) { said = e.message; }
  check('letters are refused in words: other kinds of code come as a picture', /digits only/.test(said) && /give the camera a picture/.test(said), said);
  const svg = barcodeSvg(ean);
  check('the picture is an SVG with a white ground, quiet zones and the digits printed', svg.startsWith('<svg') && svg.includes('fill="#fff"') && svg.includes('>4</text>') && kindOf(Buffer.from(svg)) === 'image/svg+xml');
  said = '';
  try { kindOf(Buffer.from('just text')); } catch (e) { said = e.message; }
  check('a file is judged by its first bytes, whatever its name', kindOf(png(2, 2, () => [0, 0, 0])) === 'image/png' && /picture \(PNG, JPEG, WebP, GIF, SVG\) or a short video/.test(said), said);
}

// ---------------------------------------------------------------------------- sessions
const phone = onWindows ? { os: 'windows', browser: browserName, device: 'desktop' } : { browser: browserName, device: 'mobile' };
const desk = onWindows ? { os: 'windows', browser: browserName, device: 'desktop' } : { browser: browserName, device: 'desktop' };
let seq = 0, s = null;
const openAt = async (name, url, extra = {}) => { seq = 0; s = await startLocal({ url, outDir: path.join(tmp, name), filesDir, ...extra }); };
const run = async (c) => s.execute({ ...c, seq: ++seq });
const inPage = (fn, arg) => s.page().evaluate(fn, arg);
// Reads a code from the middle of the frame, trying a few lines (a tilted or bent label is not on one line).
const readAny = (x0 = 0, x1 = 1) => inPage(([a, b]) => { for (const y of [0.5, 0.46, 0.54, 0.42, 0.58, 0.38, 0.62]) { const c = window.read(a, b, y); if (c) return c; } return null; }, [x0, x1]);

console.log(`the camera stand-in, in ${process.platform === 'win32' ? 'real Edge on Windows' : onWindows ? 'the Windows path with a stand-in for Edge' : browserName}; results in ${tmp}`);

await openAt('phone', `${base}/`, { ...phone, camera: { barcode: '4006381333931' } });
try {
  let r = await run({ action: 'observe' });
  check('a session started with a camera says so in the conditions stamp, as a stand-in', r.ok && /camera shows a made EAN-13 barcode 4006381333931 \(emulated\)/.test(r.conditions.line) && r.conditions.allReal === false, r.conditions?.line);
  const before = await inPage(() => window.devices());
  check('before the page is allowed the camera it can learn that there is one, and no more', before.length === 1 && before[0].label === '' && before[0].id === '', JSON.stringify(before));
  check('...and the browser says the camera may be used', (await inPage(() => window.permission())) === 'granted' || browserName === 'firefox', await inPage(() => window.permission()));

  const got = await inPage(() => window.start({ video: { facingMode: { exact: 'environment' }, width: { exact: 1280 }, height: { exact: 720 } } }));
  if (!onWindows) check('a page that asks for exactly the back camera of a phone gets it: a live track with that name, facing and size', got.ok && got.label === 'Back Camera' && got.settings.facingMode === 'environment' && got.settings.width === 1280 && got.settings.height === 720 && got.vw === 1280 && got.vh === 720 && got.live === 'live' && got.facing[0] === 'environment', JSON.stringify(got));
  else {
    check('a computer has one camera that faces nowhere in particular: asking for exactly the back camera fails as it does on a laptop', got.ok === false && got.name === 'OverconstrainedError' && got.constraint === 'facingMode', JSON.stringify(got));
    const plain = await inPage(() => window.start({ video: { width: { exact: 1280 }, height: { exact: 720 } } }));
    check('...and asking for a camera gets it', plain.ok && plain.vw === 1280 && /stand-in/.test(plain.label), JSON.stringify(plain));
  }
  await sleep(400);
  check('the frames hold the barcode: the page\'s own reader reads it back', (await readAny()) === '4006381333931', await readAny());
  const after = await inPage(() => window.devices());
  check('once allowed, the page can list the cameras by name', onWindows ? after.length === 1 && /stand-in/.test(after[0].label) : after.length === 2 && after[0].label === 'Back Camera' && after[1].label === 'Front Camera' && !!after[0].id, JSON.stringify(after));

  r = await run({ action: 'camera', barcode: '5901234123457' });
  check('what the camera shows changes while the page is filming, without the page starting again', r.ok && (await readAny()) === '5901234123457' && r.camera.filming.length === 1 && /the camera shows a made EAN-13 barcode 5901234123457/.test(r.cameraSaid[0]) && /the page is filming \(1280x720\)/.test(r.camera.line), JSON.stringify({ read: await readAny(), cam: r.camera, e: r.error }));
  check('...and the result of a step says what the page did with the camera', r.camera.answer === 'allow' && r.camera.shows[0] === 'EAN-13 5901234123457', JSON.stringify(r.camera));

  const plain = await inPage(() => window.stats());
  r = await run({ action: 'camera', look: { dim: true } });
  const dim = await inPage(() => window.stats());
  check('dim: the frame is much darker', r.ok && dim.mean < plain.mean * 0.5 && /, dim/.test(r.camera.line), JSON.stringify({ plain, dim }));
  r = await run({ action: 'camera', look: { blurred: true } });
  const blurred = await inPage(() => window.stats());
  check('blurred: the edges are softer, and a simple reader no longer reads the code', r.ok && blurred.edges < plain.edges * 0.75 && (await readAny()) === null, JSON.stringify({ plain, blurred, read: await readAny() }));
  r = await run({ action: 'camera', look: { far: true } });
  const far = await inPage(() => window.stats());
  check('far: the label takes much less of the frame', r.ok && far.dark < plain.dark * 0.45, JSON.stringify({ plain, far }));
  r = await run({ action: 'camera', look: { moving: true } });
  // The hand sways to and fro (once in about 3.3 s), so two looks can catch it at the same place on its way out and
  // back. Four looks at uneven moments within half a sway cannot all do so.
  const places = [];
  for (const wait of [0, 300, 450, 650]) { await sleep(wait); places.push(await inPage(() => window.where())); }
  const swing = Math.max(...places) - Math.min(...places);
  check('moving: the code is in a different place from one moment to the next', r.ok && places.every((x) => x !== null) && swing > 0.04, JSON.stringify({ places, swing }));
  for (const look of ['glare', 'tilted', 'curved', 'damaged']) {
    r = await run({ action: 'camera', look: { [look]: true } });
    const st = await inPage(() => window.stats());
    check(`${look}: the frame differs from the plain one${look === 'tilted' ? ', and a reader that tries several lines still reads it' : ''}`, r.ok && (Math.abs(st.mean - plain.mean) > 0.4 || Math.abs(st.edges - plain.edges) > 0.15 || Math.abs(st.dark - plain.dark) > 0.004) && new RegExp(`, ${look}`).test(r.camera.line), JSON.stringify({ plain, st }));
  }
  r = await run({ action: 'camera', look: { sideways: true } });
  check('a way of holding it that does not exist is refused, with the ones that do', r.ok === false && /not a way to hold something in front of a camera\. Known: blurred, dim, glare/.test(r.error), r.error);

  r = await run({ action: 'camera', barcode: ['4006381333931', '5901234123457'] });
  const left = await readAny(0, 0.5), right = await readAny(0.5, 1);
  check('two things in view at once: both are in the frame, side by side, held plainly again', r.ok && left === '4006381333931' && right === '5901234123457' && !/dim|damaged/.test(r.camera.line), JSON.stringify({ left, right, line: r.camera?.line }));

  r = await run({ action: 'camera', files: ['files/halves.png'] });
  await sleep(300);
  const l = await inPage(() => window.pixel(0.25, 0.5)), rr = await inPage(() => window.pixel(0.75, 0.5));
  check('a picture sent with the session fills the frame: red on the left, blue on the right', r.ok && l[0] > 170 && l[2] < 90 && rr[2] > 170 && rr[0] < 90 && /the picture halves\.png/.test(r.camera.line), JSON.stringify({ l, rr, e: r.error }));
  r = await run({ action: 'camera', files: ['files/notes.txt'] });
  check('a file that is no picture and no video is refused in words, and the camera goes on showing what it showed', r.ok === false && /takes a picture \(PNG, JPEG, WebP, GIF, SVG\) or a short video/.test(r.error) && (await inPage(() => window.pixel(0.25, 0.5)))[0] > 170, r.error);
  await fs.writeFile(path.join(filesDir, 'broken.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200, 7)]));
  r = await run({ action: 'camera', files: ['files/broken.mp4'] });
  check('a video that this browser cannot play is refused in words, and the camera goes on showing what it showed', r.ok === false && /cannot play broken\.mp4\. WebM plays in Chromium, Edge and Firefox/.test(r.error) && (await inPage(() => window.pixel(0.25, 0.5)))[0] > 170 && /halves\.png/.test(r.conditions?.line || ''), JSON.stringify({ e: r.error, line: r.conditions?.line }));
  r = await run({ action: 'camera', files: ['/etc/passwd'] });
  check('a path on the machine that runs the browser is never read', r.ok === false && !/root:/.test(JSON.stringify(r)), r.error);

  // A short video, made here by filming a canvas that changes colour (where the browser can record one).
  const clip = await inPage(async () => {
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported('video/webm')) return null;
    const c = document.createElement('canvas'); c.width = 160; c.height = 120; const x = c.getContext('2d');
    let n = 0; const paint = () => { x.fillStyle = n++ % 2 ? '#00c800' : '#c80000'; x.fillRect(0, 0, 160, 120); };
    paint(); const timer = setInterval(paint, 250);
    const rec = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm' }), parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise((ok) => { rec.onstop = ok; });
    rec.start(); await new Promise((ok) => setTimeout(ok, 1600)); rec.stop(); await done; clearInterval(timer);
    const buf = new Uint8Array(await new Blob(parts).arrayBuffer()); let bin = ''; for (const b of buf) bin += String.fromCharCode(b);
    return btoa(bin);
  });
  if (clip && browserName !== 'webkit') {
    await fs.writeFile(path.join(filesDir, 'clip.webm'), Buffer.from(clip, 'base64'));
    r = await run({ action: 'camera', files: ['files/clip.webm'] });
    const seen = new Set();
    for (let i = 0; i < 14; i++) { const p = await inPage(() => window.pixel(0.5, 0.5)); seen.add(p[0] > 120 ? 'red' : p[1] > 120 ? 'green' : 'other'); await sleep(120); }
    check('a short video sent with the session plays in the camera, round and round', r.ok && seen.has('red') && seen.has('green') && /the video clip\.webm/.test(r.camera.line), JSON.stringify({ seen: [...seen], e: r.error, cam: r.camera }));
  } else console.log('SKIP  a short video as the camera (this browser cannot record one to test with)');

  await inPage(() => window.stop());
  r = await run({ action: 'camera' });
  check('when the page stops filming, the result says so', r.ok && r.camera.filming.length === 0 && (r.camera.did || []).includes('the page stopped the camera') && /the page is not filming/.test(r.camera.line), JSON.stringify(r.camera));

  // The answers to the browser's question.
  r = await run({ action: 'camera', answer: 'deny' });
  let res = await inPage(() => window.start());
  check('deny: the page is refused as when a person says no, and the browser reports "denied"', r.ok && res.ok === false && res.name === 'NotAllowedError' && ((await inPage(() => window.permission())) === 'denied' || browserName === 'firefox') && /camera denied \(emulated\)/.test(r.conditions.line), JSON.stringify({ res, line: r.conditions?.line }));
  r = await run({ action: 'observe' });
  check('...and the step after says what the page asked for and that it was refused', (r.camera?.did || []).some((d) => /asked for the back camera/.test(d)) && (r.camera?.did || []).some((d) => /refused: denied/.test(d)), JSON.stringify(r.camera));
  await run({ action: 'camera', answer: 'none' });
  res = await inPage(() => window.start());
  check('none: a device with no camera, and none in the list', res.ok === false && res.name === 'NotFoundError' && (await inPage(() => window.devices())).length === 0, JSON.stringify(res));
  await run({ action: 'camera', answer: 'busy' });
  res = await inPage(() => window.start());
  check('busy: a camera that something else is using', res.ok === false && res.name === 'NotReadableError', JSON.stringify(res));

  await run({ action: 'camera', answer: 'ask', barcode: '4006381333931' });
  r = await run({ action: 'tap', selector: '#scan' });
  check('ask: the page waits, as it does while a person reads the prompt, and the result says how to answer', r.ok && (await inPage(() => document.getElementById('state').textContent)) === 'asking' && r.camera.waiting === 1 && (r.camera.notes || []).some((n) => /waiting for an answer to the camera question: answer with "camera allow" or "camera deny"/.test(n)), JSON.stringify({ cam: r.camera, st: await inPage(() => document.getElementById('state').textContent) }));
  r = await run({ action: 'camera', answer: 'allow', until: 'filming', within: 5 });
  await sleep(300);
  check('...and goes on when the answer is yes', r.ok && r.until?.met === true && (await readAny()) === '4006381333931' && (r.camera.did || []).some((d) => /it got /.test(d)), JSON.stringify({ u: r.until, cam: r.camera, e: r.error }));
  await inPage(() => window.stop());
  await run({ action: 'camera', answer: 'ask' });
  await run({ action: 'tap', selector: '#scan' });
  r = await run({ action: 'camera', answer: 'deny', until: 'no camera', within: 5 });
  check('...or is refused when the answer is no', r.ok && r.until?.met === true && /no camera: NotAllowedError/.test(await inPage(() => document.getElementById('state').textContent)), JSON.stringify({ u: r.until, e: r.error }));

  // A page that changes its wishes while filming (scanner pages ask for a larger picture once they have one):
  // a phone held upright still gives an upright frame, whole, not a strip cut out of the middle.
  await run({ action: 'camera', answer: 'allow', barcode: '4006381333931' });
  await inPage(() => window.start());
  const resized = await inPage(async () => {
    const v = document.getElementById('v'), t = v.srcObject.getVideoTracks()[0];
    await t.applyConstraints({ width: { ideal: 1280 }, height: { ideal: 720 } });
    for (let i = 0; i < 40 && v.videoWidth !== t.getSettings().width; i++) await new Promise((ok) => setTimeout(ok, 50));
    return { settings: [t.getSettings().width, t.getSettings().height], video: [v.videoWidth, v.videoHeight], wishes: t.getConstraints(), upright: innerHeight > innerWidth };
  });
  r = await run({ action: 'camera' });
  const want = resized.upright ? [720, 1280] : [1280, 720];
  check('a page that asks for a larger picture while filming gets it whole and the right way up, and the code still reads', String(resized.settings) === String(want) && String(resized.video) === String(want) && resized.wishes.width?.ideal === 1280 && (await readAny()) === '4006381333931' && (r.camera.did || []).some((d) => d.includes(`it now gets ${want[0]}x${want[1]}`)), JSON.stringify({ resized, did: r.camera.did }));
  // What a public scanner page was seen to do: ask for the wide shape. A phone then films 360 points across,
  // and the code must still read at the usual distance and a little farther away.
  const wide = await inPage(async () => {
    const v = document.getElementById('v'), t = v.srcObject.getVideoTracks()[0];
    await t.applyConstraints({ aspectRatio: 16 / 9 });
    for (let i = 0; i < 40 && v.videoWidth !== t.getSettings().width; i++) await new Promise((ok) => setTimeout(ok, 50));
    return { video: [v.videoWidth, v.videoHeight], upright: innerHeight > innerWidth };
  });
  const near = await readAny();
  await run({ action: 'camera', barcode: '4006381333931', look: { far: 0.62 } });
  await sleep(300);
  const farther = await readAny();
  check('asked for the wide shape, a phone films 360 points across (a desktop 640), and the made code reads at the usual distance and a little farther', String(wide.video) === String(wide.upright ? [360, 640] : [640, 360]) && near === '4006381333931' && farther === '4006381333931', JSON.stringify({ wide, near, farther }));
  await inPage(() => window.stop());

  // The permission withdrawn while the page is filming: the video ends and the page is told, as in a browser.
  await run({ action: 'camera', answer: 'allow' });
  await inPage(async () => { await window.start(); await new Promise((ok) => setTimeout(() => { window.watchEnd(); ok(); }, 0)); });
  r = await run({ action: 'camera', answer: 'deny' });
  const taken = await inPage(() => ({ on: window.__on, told: window.__bridgeCamera && window.__bridgeCamera.lastEnd, ended: window.__ended, states: document.getElementById('v').srcObject.getVideoTracks().map((t) => t.readyState) }));
  check('deny while the page is filming: its video ends, the page is told, and the result says so', r.ok && taken.ended === 1 && taken.on === 1 && taken.states.every((x) => x === 'ended') && r.camera.filming.length === 0 && (r.camera.did || []).some((d) => /taken from the page while it was filming \(the permission was withdrawn\)/.test(d)) && /the page is not filming/.test(r.camera.line), JSON.stringify({ taken, cam: r.camera, e: r.error }));
  await inPage(() => window.stop());

  // The same after the page is loaded again, and in a frame inside another page.
  await run({ action: 'camera', answer: 'allow' });
  await run({ action: 'goto', url: `${base}/outer` });
  const frame = s.page().frames().find((f) => f !== s.page().mainFrame());
  const inner = frame ? await frame.evaluate(() => window.start()) : null;
  check('a page in a frame that is allowed the camera gets it too', !!inner && inner.ok === true && inner.vw > 0, JSON.stringify(inner));
} finally { await s.close(); }

await openAt('desk', `${base}/`, { ...desk });
try {
  let r = await run({ action: 'observe' });
  const untouched = await inPage(async () => ({ mine: typeof window.__bridgeCamera, list: (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length }));
  check('a session without a camera leaves the page alone: nothing is put into it, and the stamp says nothing of a camera', r.ok && untouched.mine === 'undefined' && !/camera/.test(r.conditions.line) && r.camera === undefined, JSON.stringify({ untouched, line: r.conditions?.line }));
  r = await run({ action: 'camera', barcode: '4006381333931' });
  const got = await inPage(() => window.start({ video: true }));
  await sleep(350);
  check('the first `camera` step gives a running session a camera, for the page that is already open', r.ok && got.ok && got.vw === 640 && got.vh === 480 && (await readAny()) === '4006381333931' && /camera shows a made EAN-13 barcode/.test(r.conditions.line), JSON.stringify({ got, read: await readAny(), e: r.error }));
  const exact = await inPage(() => window.start({ video: { facingMode: { exact: 'environment' } } }));
  check('a computer\'s camera faces nowhere in particular: a page that insists on the back camera fails as it does on a laptop', exact.ok === false && exact.name === 'OverconstrainedError' && exact.constraint === 'facingMode', JSON.stringify(exact));
  const sound = await inPage(() => window.start({ video: true, audio: true }));
  r = await run({ action: 'observe' });
  check('a page that asks for the microphone too gets the picture, and the result says there is no microphone', sound.ok && sound.tracks.join() === 'video' && (r.camera?.did || []).some((d) => /microphone too, and got the picture only/.test(d)), JSON.stringify({ sound, cam: r.camera }));
} finally { await s.close(); }

server.close();
if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.exit(0);
