#!/usr/bin/env node
// Self-test for a page opened as an installed web app (installed.mjs, docs/installed.md), against a local web
// app whose service worker can be "deployed" anew. No network. Chromium only: it is Chromium's own installer.
//
//   - the page is really installed and opened in its own app window: display-mode standalone (the page's CSS and
//     scripts both see it), started at the manifest's start_url, on the phone's whole screen, told the safe areas
//   - what the manifest says and what Chromium's install rules say; what cannot be shown
//   - a new version deployed: "app update" finds it, the page's own "Update now" appears and works; a version
//     left waiting takes over when the app is closed and opened again
//   - what lies under the status bar and the home indicator is found by the layout check
//   - Android: the window without the system's bars; a page with no manifest; a worker that does not wait;
//     other browsers and ordinary sessions say what they cannot do
//
//   node selftest-installed.mjs
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-installed-test-'));
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1200)})` : ''}`); if (!cond) failures++; };

// A real 192x192 PNG (one colour), so that the installer has an icon it accepts.
function png(size) {
  const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0x33)]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const ICON = { 192: png(192), 512: png(512) };

let version = 1;
const app = (opts = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1${opts.cover === false ? '' : ', viewport-fit=cover'}"><link rel="manifest" href="${opts.manifest || '/manifest.webmanifest'}"><meta name="theme-color" content="#0a5"><title>Scanner</title>
<style>body{font:16px Arial,sans-serif;margin:0;color:#111;background:#fff;${opts.under ? '' : 'padding:env(safe-area-inset-top) 12px env(safe-area-inset-bottom)'}} h1{margin:0;padding:12px 0} #inapp{display:none} @media (display-mode: standalone){#inapp{display:block} #install{display:none}}
#update{display:none;background:#fe9;padding:12px} button{min-height:48px;min-width:120px;font-size:16px}
#tabs{position:fixed;left:0;right:0;bottom:0;background:#eee;display:flex}#tabs button{flex:1} #top{position:fixed;top:0;left:0;right:0;background:#0a5;color:#fff;padding:4px 12px}</style></head><body>
${opts.under ? '<div id="top"><button id="menu">Menu</button></div><div style="height:70px"></div>' : ''}
<h1>Scanner</h1><p id="install">Add this app to your home screen.</p><p id="inapp">Running as an installed app.</p><p id="v">version ?</p><p id="pad"></p>
<div id="update">A new version is ready. <button id="now">Update now</button></div>
${opts.under ? '<div id="tabs"><button>Scan</button><button>List</button></div>' : ''}
<script>
let reg;
document.getElementById('pad').textContent = 'js says ' + (matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser') + '; top ' + getComputedStyle(document.body).paddingTop;
const show = () => { if (reg && reg.waiting && navigator.serviceWorker.controller) document.getElementById('update').style.display = 'block'; };
navigator.serviceWorker.register('${opts.sw || '/sw.js'}').then((r) => { reg = r; show(); r.addEventListener('updatefound', () => { const w = r.installing; w && w.addEventListener('statechange', show); }); });
navigator.serviceWorker.addEventListener('message', (e) => { document.getElementById('v').textContent = 'version ' + e.data; });
navigator.serviceWorker.ready.then((r) => r.active.postMessage('version'));
navigator.serviceWorker.addEventListener('controllerchange', () => { if (window.updating) location.reload(); else navigator.serviceWorker.controller.postMessage('version'); });
document.getElementById('now').onclick = () => { window.updating = true; reg.waiting.postMessage('skip'); };
</script></body></html>`;
const sw = (eager) => `const VERSION = ${version};\nself.addEventListener('install', () => { ${eager ? 'self.skipWaiting();' : ''} });\nself.addEventListener('message', (e) => { if (e.data === 'skip') self.skipWaiting(); if (e.data === 'version') e.source.postMessage(VERSION); });\nself.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));\nself.addEventListener('fetch', () => {});`;
const manifest = (extra = {}) => JSON.stringify({ id: '/', name: 'Scanner for shops', short_name: 'Scanner', start_url: '/?from=home', scope: '/', display: 'standalone', theme_color: '#00aa55', background_color: '#ffffff', icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' }], ...extra });
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  const send = (type, body) => { res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  if (p === '/manifest.webmanifest') return send('application/manifest+json', manifest());
  if (p === '/eager/manifest.webmanifest') return send('application/manifest+json', manifest({ id: '/eager/', start_url: '/eager/', scope: '/eager/' }));
  if (p === '/noicon/manifest.webmanifest') return send('application/manifest+json', manifest({ id: '/noicon/', start_url: '/noicon/', scope: '/noicon/', icons: [{ src: '/small.png', sizes: '48x48', type: 'image/png' }] }));
  if (p === '/noicon/') return send('text/html; charset=utf-8', app({ manifest: '/noicon/manifest.webmanifest', sw: '/sw.js' }));
  if (p === '/under/manifest.webmanifest') return send('application/manifest+json', manifest({ id: '/under/', start_url: '/under/', scope: '/under/' }));
  if (/^\/icon-(192|512)\.png$/.test(p)) return send('image/png', ICON[p.includes('192') ? 192 : 512]);
  if (p === '/sw.js') return send('text/javascript', sw(false));
  if (p === '/eager/sw.js') return send('text/javascript', sw(true));
  if (p === '/under/sw.js') return send('text/javascript', sw(false));
  if (p === '/eager/') return send('text/html; charset=utf-8', app({ manifest: '/eager/manifest.webmanifest', sw: '/eager/sw.js' }));
  if (p === '/under/') return send('text/html; charset=utf-8', app({ manifest: '/under/manifest.webmanifest', sw: '/under/sw.js', under: true }));
  if (p === '/plain') return send('text/html; charset=utf-8', '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Plain</title></head><body><h1>No manifest here</h1></body></html>');
  if (p === '/' ) return send('text/html; charset=utf-8', app());
  res.writeHead(404); return res.end('no');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let seq = 0, s = null;
const openAt = async (name, url, extra = {}) => { seq = 0; s = await startLocal({ url: `${base}${url}`, outDir: path.join(tmp, name), device: 'mobile', installed: true, ...extra }); };
let slowest = { ms: 0, step: '' };
const run = async (c) => { const r = await s.execute({ ...c, seq: ++seq }); if (r.ms > slowest.ms) slowest = { ms: r.ms, step: `${c.action} ${c.value || ''}`.trim(), where: r.timeWent }; return r; };
const text = () => s.page().evaluate(() => document.body.innerText.replace(/\s+/g, ' '));

console.log(`a page opened as an installed web app (Chromium's own installer); results in ${tmp}`);

const t0 = Date.now();
await openAt('main', '/');
const startMs = Date.now() - t0;
try {
  let r = await run({ action: 'observe' });
  let t = await text();
  check(`the page runs as an installed app: its CSS and its scripts both see display-mode standalone (started in ${(startMs / 1000).toFixed(1)} s)`, r.ok && /Running as an installed app\./.test(t) && !/Add this app to your home screen/.test(t) && /js says standalone/.test(t) && r.app?.displayMode === 'standalone', JSON.stringify({ t, app: r.app, e: r.error }));
  check('...opened at the manifest\'s start_url, not at the address it was installed from', /\/\?from=home$/.test(r.url || s.page().url()) && /opened at .*\?from=home/.test(r.app.install[0]), JSON.stringify({ url: s.page().url(), i: r.app?.install }));
  check('...on the phone\'s whole screen (393x852, no browser bars), and told where the status bar and home indicator are', JSON.stringify(r.app.window) === '[393,852]' && r.app.safeAreas?.top === 59 && r.app.safeAreas.bottom === 34 && /top 59px/.test(t) && r.viewport[1] === 852, JSON.stringify({ w: r.app?.window, sa: r.app?.safeAreas, t }));
  check('the first result says what the manifest says and that Chrome\'s install rules are met', /installed by Chromium's own installer as "Scanner for shops" \(under the icon: "Scanner"\)/.test(r.app.install[0]) && /display "standalone", icons: 192x192, 512x512/.test(r.app.install[1]) && /Chrome's install rules are met/.test(r.app.install[2]) && r.app.manifest?.startUrl === '/?from=home', JSON.stringify(r.app?.install));
  check('...and what cannot be shown here: the install menu and sheet, the home screen, beforeinstallprompt, what iOS does differently', r.app.cannotShow?.length === 3 && /there is no home screen here/.test(r.app.cannotShow[0]) && /beforeinstallprompt/.test(r.app.cannotShow[1]), JSON.stringify(r.app?.cannotShow));
  check('the stamp says that it is an installed web app', /installed web app, display-mode standalone/.test(r.conditions.line) && /window 393x852/.test(r.conditions.line), r.conditions.line);
  check('the service worker is said in words', /a service worker is activated and serves this page/.test(r.app.line), r.app.line);
  r = await run({ action: 'scroll', dy: 10 });
  check('later results do not repeat all that', r.ok && !r.app, JSON.stringify(r.app));

  r = await run({ action: 'app', value: 'update' });
  check('app update with nothing new on the server says so', r.ok && r.app?.update?.found === false && /the same as the one installed: no new version/.test(r.app.line), JSON.stringify(r.app?.update || r.error));

  // A new version is deployed while the app is open.
  version = 2;
  r = await run({ action: 'app', value: 'update' });
  t = await text();
  check('after a deploy, app update finds the new version, and says that it waits', r.ok && r.app?.update?.found === true && r.app.update.waiting === true && /a new version was found and installed; it waits until the app is closed, or until the page tells it to take over/.test(r.app.line) && r.app.worker?.waiting === true, JSON.stringify(r.app?.update || r.error));
  check('...the page shows its own "Update now", still on the old version, and it is in the picture', /version 1/.test(t) && /A new version is ready\. Update now/.test(t) && r.files.some((f) => /\.jpg$/.test(f)), t);
  r = await run({ action: 'tap', text: 'Update now', until: 'version 2', within: 10 });
  t = await text();
  check('tapping "Update now" brings the new version, and the offer goes', r.ok && r.until?.met === true && /version 2/.test(t) && !/A new version is ready/.test(t), JSON.stringify({ t, e: r.error }));

  // A version left waiting takes over when the app is closed and opened again.
  version = 3;
  r = await run({ action: 'app', value: 'update' });
  check('a second deploy waits again', r.ok && r.app?.update?.waiting === true && /version 2/.test(await text()), JSON.stringify(r.app?.update));
  r = await run({ action: 'app', value: 'relaunch' });
  t = await text();
  check('app relaunch: the person closes the app and opens it again; the waiting version has taken over', r.ok && r.app?.relaunched?.waitingBefore === true && /version 3/.test(t) && !/A new version is ready/.test(t) && /the app was closed and opened again at .*\?from=home; a version that was waiting could take over/.test(r.app.line), JSON.stringify({ t, app: r.app, e: r.error }));
  check('...and it is still an installed app in its own window, with the phone\'s screen', /js says standalone; top 59px/.test(t) && r.app.displayMode === 'standalone' && r.viewport[1] === 852, t);
  r = await run({ action: 'tap', selector: 'h1' });
  check('steps go on working in the reopened app', r.ok && r.files.some((f) => /\.jpg$/.test(f)), r.error);
  r = await run({ action: 'app', value: 'install' });
  check('a word that app does not know is refused with the ones it does', r.ok === false && /app takes "update".*"relaunch"/.test(r.error), r.error);
} finally { await s.close(); }

await openAt('under', '/under/');
try {
  const r = await run({ action: 'observe' });
  const under = (r.layout?.issues || []).filter((i) => i.kind === 'covered').map((i) => i.words);
  check('a bar fixed to the top is found under the status bar and Dynamic Island, and tabs fixed to the bottom under the home indicator', under.some((w) => /under the status bar and Dynamic Island: control "Menu"/.test(w)) && under.some((w) => /under the home indicator: control "(Scan|List)"/.test(w)), JSON.stringify({ under, l: r.layout?.line }));
} finally { await s.close(); }

await openAt('eager', '/eager/');
try {
  let r = await run({ action: 'observe' });
  version = 4;
  r = await run({ action: 'app', value: 'update' });
  check('a service worker that does not wait: the new version takes over at once, and the result says so', r.ok && r.app?.update?.found === true && r.app.update.waiting === false && /took over at once/.test(r.app.line), JSON.stringify(r.app?.update || r.error));
} finally { await s.close(); }

// Gestures in an installed app (gestures.mjs): an iPhone's has no pull-to-refresh, and back on its first page closes it.
await openAt('gestures', '/');
try {
  let r = await run({ action: 'pull' });
  check('a pull in an installed app on an iPhone: there is no pull-to-refresh, nothing reloads, and the result says what a person can do', r.ok && r.gesture?.reloaded === false && /an installed web app on an iPhone has no pull-to-refresh/.test(r.gesture.line) && r.gesture.notes.some((x) => /close the app and open it again/.test(x)), JSON.stringify(r.gesture || r.error));
  check('an installed web app on an iPhone has notifications (a page in a Safari tab has none), and still no vibration', await s.page().evaluate(() => 'Notification' in window && Notification.permission === 'default' && !('vibrate' in navigator)));
  r = await run({ action: 'back' });
  check('back on the first page of an installed app: it says that the app closes', r.ok && r.gesture?.did === 'left the site' && /an installed app closes/.test(r.gesture.line), JSON.stringify(r.gesture || r.error));
} finally { await s.close(); }

await openAt('android', '/', { device: 'android' });
try {
  const r = await run({ action: 'observe' });
  check('on an Android phone the window is the screen without the system\'s own bars (412x867), with no safe areas to keep clear', r.ok && r.app?.displayMode === 'standalone' && JSON.stringify(r.app.window) === '[412,867]' && !r.app.safeAreas && r.app.notes.some((n) => /which Android draws itself, in the manifest's theme colour/.test(n)) && /top 0px/.test(await text()), JSON.stringify({ app: r.app, t: await text(), e: r.error }));
} finally { await s.close(); }

// What cannot be done says so.
let err = null;
try { await openAt('plain', '/plain'); await s.close(); } catch (e) { err = String(e.message || e); }
check('a page with no manifest is not installed, and the refusal says what a phone would do with it', !!err && /links no web app manifest/.test(err) && /"Add to Home screen" then makes a shortcut that opens the page in the browser/.test(err) && /apple-mobile-web-app-capable \(this page does not\)/.test(err), err);
err = null;
try { await openAt('noicon', '/noicon/'); await s.close(); } catch (e) { err = String(e.message || e); }
check('a page whose manifest has no usable icon cannot be installed, and the refusal says what the install rules say', !!err && /Chromium could not install this page as an app/.test(err) && /Its install rules say: .*icon/.test(err), err);
err = null;
try { await openAt('firefox', '/', { browser: 'firefox' }); await s.close(); } catch (e) { err = String(e.message || e); }
check('another browser says that it has no installed web apps', !!err && /Firefox has no installed web apps/.test(err), err);
seq = 0; s = await startLocal({ url: `${base}/`, outDir: path.join(tmp, 'tab'), device: 'mobile', browser: 'chromium' });
try {
  let r = await run({ action: 'observe' });
  check('an ordinary session of the same page is a browser tab: the page offers to be added, nothing about an app in the result or the stamp', r.ok && !r.app && /Add this app to your home screen/.test(await text()) && /js says browser/.test(await text()) && !/installed web app/.test(r.conditions.line), JSON.stringify({ t: await text(), line: r.conditions?.line }));
  r = await run({ action: 'app', value: 'update' });
  check('...and the app step says how to start one', r.ok === false && /session start URL --installed/.test(r.error), r.error);
} finally { await s.close(); }

// The tool takes pictures of its own between steps. One taken just as the app's window loads again got stuck, and
// the step's picture then waited half a minute behind it (seen on a public app: every second start).
for (let i = 0; i < 5; i++) {
  await openAt(`again${i}`, '/');
  await run({ action: 'observe' });
  await run({ action: 'app', value: 'relaunch' });
  await s.close();
}
check('no step waits behind a picture the tool took while the app was opening', slowest.ms < 10000, JSON.stringify(slowest));
server.close();
if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.exit(0);
