#!/usr/bin/env node
// Self-test for conditions changed mid-session (live.mjs, docs/conditions-live.md), against a local page that
// reports what it is told and how long things take. No network.
//
//   network      offline: the page is told and requests fail (and the step says what it does not break off);
//                online: it is told again and requests work; slow, 3g, 4g: a download takes as long as the figures say (Chromium, Edge)
//   orientation  a phone turned on its side gets its maker's landscape window and is told; upright again; a desktop
//                is not turned
//   colors       dark and light: the page is told, and the stamp says which
//   motion       reduced and normal
//   cpu          a fixed piece of work takes several times longer (Chromium, Edge)
//   they hold    across a page load, a change of device and a recording; every stamp says them; a session that
//                uses none says none; what a browser cannot do is refused in words
//
//   node selftest-live.mjs        (BROWSER=webkit|firefox for another Linux browser; on Windows: real Edge;
//                                  LIVE_OS=windows elsewhere: the Windows path with a stand-in for Edge)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startLocal } from './session.mjs';
import { Live } from './live.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-live-test-'));
const onWindows = process.platform === 'win32' || process.env.LIVE_OS === 'windows';
const browserName = process.env.BROWSER || (onWindows ? 'edge' : 'chromium');
// The installed Firefox on Windows is told by Windows' own setting.
const ownMotion = process.platform === 'win32' && browserName === 'firefox';
const canSlow = browserName === 'chromium' || browserName === 'edge';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1100)})` : ''}`); if (!cond) failures++; };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Conditions</title>
<style>body{font:16px Arial,sans-serif;margin:12px;background:#fff;color:#111} @media (prefers-color-scheme:dark){body{background:#111;color:#eee}} button{min-height:48px;min-width:110px}</style></head><body>
<h1>Conditions</h1><button id="get">Fetch</button> <button id="big">Download</button><p id="got">nothing fetched</p><p id="log"></p>
<script>
const events = []; window.events = events;
addEventListener('online', () => events.push('online')); addEventListener('offline', () => events.push('offline')); addEventListener('resize', () => events.push('resize'));
if (screen.orientation) screen.orientation.addEventListener('change', () => events.push('turned'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => events.push('colors'));
window.told = () => ({ online: navigator.onLine, w: innerWidth, h: innerHeight, landscape: matchMedia('(orientation: landscape)').matches, type: screen.orientation ? screen.orientation.type : null,
  dark: matchMedia('(prefers-color-scheme: dark)').matches, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, events: events.slice(), bg: getComputedStyle(document.body).backgroundColor });
const fetchIt = async (url) => { const t = performance.now(), got = document.getElementById('got'); got.textContent = 'fetching'; try { const r = await fetch(url + '?' + Math.random()); const b = await r.arrayBuffer(); got.textContent = 'got ' + b.byteLength + ' bytes in ' + Math.round(performance.now() - t) + ' ms'; } catch (e) { got.textContent = 'failed after ' + Math.round(performance.now() - t) + ' ms'; } };
document.getElementById('get').onclick = () => fetchIt('/data');
document.getElementById('big').onclick = () => fetchIt('/slow');
document.addEventListener('visibilitychange', () => events.push('visibility:' + document.visibilityState)); addEventListener('blur', () => events.push('blur')); addEventListener('focus', () => events.push('focus'));
window.store = async () => { localStorage.setItem('basket', '3 items'); document.cookie = 'theme=dark; path=/'; const d = indexedDB.open('shop'); await new Promise((ok) => { d.onsuccess = ok; }); d.result.close(); if (self.caches) { const c = await caches.open('pages'); await c.put('/kept', new Response('x')); } return 'stored'; };
window.stored = async () => ({ basket: localStorage.getItem('basket'), cookie: document.cookie, dbs: indexedDB.databases ? (await indexedDB.databases()).map((d) => d.name) : null, caches: self.caches ? await caches.keys() : null });
window.bigWrite = async () => { try { const c = await caches.open('big'); await c.put('/big?' + Math.random(), new Response(new Uint8Array(2e6))); return 'stored'; } catch (e) { return e.name; } };
window.work = () => { const t = performance.now(); let x = 0; for (let i = 0; i < 6e6; i++) x += Math.sqrt(i) % 7; return performance.now() - t; };
</script></body></html>`;
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/data') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }); return res.end(Buffer.alloc(100000, 120)); }
  if (p === '/slow') {
    // A download that takes about four seconds: twenty pieces, one every 200 ms.
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
    let n = 0; const t = setInterval(() => { if (res.destroyed || ++n > 20) { clearInterval(t); res.end(); return; } res.write(Buffer.alloc(20000, 100)); }, 200);
    return undefined;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': 'session=abc; HttpOnly; Path=/' });
  return res.end(PAGE);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const mode = onWindows ? { os: 'windows', browser: browserName, device: 'desktop' } : { browser: browserName, device: 'mobile' };
let seq = 0, s = null;
const openAt = async (name, extra = {}) => { seq = 0; s = await startLocal({ url: `${base}/`, outDir: path.join(tmp, name), ...mode, ...extra }); };
const run = async (c) => s.execute({ ...c, seq: ++seq });
const told = () => s.page().evaluate(() => window.told());
const got = () => s.page().evaluate(() => document.getElementById('got').textContent);
const ms = async () => Number((/in (\d+) ms/.exec(await got()) || [])[1] || -1);

console.log(`conditions changed mid-session, in ${process.platform === 'win32' ? 'real Edge on Windows' : onWindows ? 'the Windows path with a stand-in for Edge' : browserName}; results in ${tmp}`);

await openAt('main');
try {
  let r = await run({ action: 'observe' });
  check('a session that changes none of them says none of them in its stamp', r.ok && !/network|orientation|motion|cpu/.test(r.conditions.line), r.conditions?.line);
  await run({ action: 'tap', selector: '#get', until: 'got 100000', within: 10 });
  const fast = await ms();

  // The connection.
  r = await run({ action: 'network', value: 'offline' });
  let t = await told();
  check('network offline: the page is told that it is offline, and the stamp says so', r.ok && t.online === false && t.events.includes('offline') && /network offline \(emulated\)/.test(r.conditions.line) && /the connection is cut/.test(r.live.said[0]), JSON.stringify({ t, line: r.conditions?.line, e: r.error }));
  r = await run({ action: 'tap', selector: '#get', until: 'failed', within: 8 });
  check('...and a request fails, as it does without a connection', r.ok && /^failed/.test(await got()), await got());
  r = await run({ action: 'network', value: 'online' });
  t = await told();
  check('network online: the page is told that it is online again, and the stamp no longer mentions the network', r.ok && t.online === true && t.events.includes('online') && !/network/.test(r.conditions.line), JSON.stringify({ t, line: r.conditions?.line }));
  r = await run({ action: 'tap', selector: '#get', until: 'got 100000', within: 10 });
  check('...and requests work again', r.ok && /^got 100000/.test(await got()), await got());

  // What the browsers' offline setting does not do (said in the step's own words): break a transfer under way.
  r = await run({ action: 'tap', selector: '#big' });
  await sleep(700);
  r = await run({ action: 'network', value: 'offline' });
  check('the step says that a transfer already under way is not broken off, unlike on a real dropped connection', r.ok && /a transfer already under way still runs to its end, unlike on a real dropped connection/.test(r.live.said[0]), r.live?.said?.[0]);
  await run({ action: 'network', value: 'online' });

  if (canSlow) {
    r = await run({ action: 'network', value: '3g' });
    await run({ action: 'tap', selector: '#get', until: 'got 100000', within: 20 });
    const g3 = await ms();
    check(`network 3g: 100 KB take about as long as 0.7 Mbit/s and a 0.3 s delay say (${g3} ms; ${fast} ms before)`, r.ok && g3 > 900 && g3 < 6000 && g3 > fast * 3 && /network 3g \(emulated\)/.test(r.conditions.line) && /3G: 0\.7 Mbit\/s down/.test(r.live.said[0]), JSON.stringify({ g3, fast, line: r.conditions?.line }));
    r = await run({ action: 'network', value: 'slow' });
    await run({ action: 'tap', selector: '#get', until: 'got 100000', within: 30 });
    const slow = await ms();
    check(`network slow: slower still (${slow} ms)`, r.ok && slow > g3 * 1.5 && slow > 2500 && /network slow/.test(r.conditions.line), JSON.stringify({ slow, g3 }));
    r = await run({ action: 'network', value: '4g' });
    await run({ action: 'tap', selector: '#get', until: 'got 100000', within: 20 });
    const g4 = await ms();
    check(`network 4g: faster than 3g, slower than the machine's own connection (${g4} ms)`, r.ok && g4 < g3 && g4 > 350, JSON.stringify({ g4, g3, fast }));
    // A recording sets its own conditions and puts them back: the session's must be in force again afterwards.
    await run({ action: 'network', value: '3g' });
    await run({ action: 'watch', ms: 400 });
    r = await run({ action: 'tap', selector: '#get', until: 'got 100000', within: 20 });
    check('the connection is as slow after a recording as before it', r.ok && (await ms()) > 900 && /network 3g/.test(r.conditions.line), JSON.stringify({ ms: await ms(), line: r.conditions?.line, e: r.error }));
    await run({ action: 'network', value: 'online' });
  } else {
    r = await run({ action: 'network', value: '3g' });
    check('where the browser cannot slow the connection, the step says so and names what it can do', r.ok === false && /Only Chromium and Edge can slow the connection down.*network offline, network online/.test(r.error), r.error);
  }
  r = await run({ action: 'network', value: '5g' });
  check('a word that is none of them is refused with the ones that are', r.ok === false && /network takes one of: offline, slow, 3g, 4g, online \(not "5g"\)/.test(r.error), r.error);

  // The way the device is held.
  if (!onWindows) {
    const before = await told();
    r = await run({ action: 'orientation', value: 'landscape' });
    t = await told();
    check('orientation landscape: a phone on its side gets its maker\'s landscape window (734x343 for this one), and the page is told', r.ok && t.w === 734 && t.h === 343 && t.landscape === true && t.events.includes('resize') && (browserName !== 'chromium' || (t.type === 'landscape-primary' && t.events.includes('turned'))) && /orientation landscape \(emulated\)/.test(r.conditions.line) && /window 734x343/.test(r.conditions.line) && /held on its side: the window is 734x343$/.test(r.live.said[0]), JSON.stringify({ before, t, said: r.live?.said, line: r.conditions?.line, e: r.error }));
    r = await run({ action: 'orientation', value: 'portrait' });
    t = await told();
    check('orientation portrait: upright again, the window it had', r.ok && t.w === before.w && t.h === before.h && t.landscape === false, JSON.stringify({ before, t }));
    r = await run({ action: 'orientation', value: 'landscape' });
    r = await run({ action: 'device', name: 'android' });
    t = await told();
    check('another phone is held the same way: on its side, with its own landscape window (863x360)', r.ok && t.w === 863 && t.h === 360 && /orientation landscape/.test(r.conditions.line), JSON.stringify({ t, line: r.conditions?.line }));
    await run({ action: 'orientation', value: 'portrait' });
  } else {
    r = await run({ action: 'orientation', value: 'landscape' });
    check('a PC screen is not turned on its side, and the step says what to use instead', r.ok === false && /A PC screen is not turned on its side/.test(r.error), r.error);
  }

  // The system's colours and motion setting.
  if (!onWindows) {
    r = await run({ action: 'colors', value: 'dark' });
    t = await told();
    check('colors dark: the page is told, changes if it follows the system, and the stamp says dark', r.ok && t.dark === true && t.events.includes('colors') && t.bg === 'rgb(17, 17, 17)' && /dark colours \(emulated\)/.test(r.conditions.line), JSON.stringify({ t, line: r.conditions?.line, e: r.error }));
    r = await run({ action: 'goto', url: `${base}/` });
    t = await told();
    check('...and stays dark on the next page', r.ok && t.dark === true, JSON.stringify(t));
    r = await run({ action: 'colors', value: 'light' });
    t = await told();
    check('colors light: back again', r.ok && t.dark === false && /light colours/.test(r.conditions.line), JSON.stringify(t));
  } else {
    r = await run({ action: 'colors', value: 'dark' });
    check('on Windows the colours are the real system setting, and the step points to it', r.ok === false && /use "theme dark" or "theme light"/.test(r.error), r.error);
  }
  r = await run({ action: 'motion', value: 'reduced' });
  t = await told();
  check('motion reduced: the page is told that less motion is wanted, and the stamp says so', r.ok && t.reduced === true && (ownMotion ? /motion reduced(?! \(emulated)/ : /motion reduced \(emulated\)/).test(r.conditions.line), JSON.stringify({ t, line: r.conditions?.line, e: r.error }));
  r = await run({ action: 'motion', value: 'normal' });
  t = await told();
  check('motion normal: back again, and gone from the stamp', r.ok && t.reduced === false && !/motion/.test(r.conditions.line), JSON.stringify({ t, line: r.conditions?.line }));

  if (ownMotion) {
    r = await run({ action: 'watch', ms: 400, reduced: 1 });
    const during = r.ok, after = (await told()).reduced;
    check('watch reduced=1 works with that setting too, and puts it back', during && after === false, JSON.stringify({ after, e: r.error }));
  } else {
    // The same path with a switch that works, and with one the browser does not pass on.
    const page = s.page(), env = (lessMotion) => () => ({ page, context: page.context(), lessMotion });
    const good = new Live(env((less) => page.emulateMedia({ reducedMotion: less ? 'reduce' : 'no-preference' })));
    await good.set('motion', 'reduced');
    const yes = (await told()).reduced, kept = good.now().motion;
    await good.set('motion', 'normal');
    const deaf = new Live(env(async () => {}));
    const no = await deaf.set('motion', 'reduced').then(() => 'accepted', (e) => e.message);
    check('where it is the system\'s own setting: the page is asked whether it was told, and a setting that did not arrive is refused and not on the stamp', yes === true && kept === 'reduced' && /did not tell the page/.test(no) && !deaf.now().motion, JSON.stringify({ yes, kept, no, now: deaf.now() }));
  }

  // A slow processor.
  if (canSlow) {
    const w0 = Math.min(await s.page().evaluate(() => window.work()), await s.page().evaluate(() => window.work()));
    r = await run({ action: 'cpu', value: '4' });
    const w4 = Math.min(await s.page().evaluate(() => window.work()), await s.page().evaluate(() => window.work()));
    check(`cpu 4: the same piece of work takes several times longer (${Math.round(w0)} ms, then ${Math.round(w4)} ms)`, r.ok && w4 > w0 * 2.2 && /cpu 4x slower \(emulated\)/.test(r.conditions.line), JSON.stringify({ w0, w4, line: r.conditions?.line, e: r.error }));
    r = await run({ action: 'goto', url: `${base}/` });
    const again = await s.page().evaluate(() => window.work());
    check('...on the next page too', r.ok && again > w0 * 2.2, JSON.stringify({ w0, again }));
    r = await run({ action: 'cpu', value: 'normal' });
    const w1 = Math.min(await s.page().evaluate(() => window.work()), await s.page().evaluate(() => window.work()));
    check('cpu normal: full speed again, and gone from the stamp', r.ok && w1 < w4 * 0.6 && !/cpu/.test(r.conditions.line), JSON.stringify({ w1, w4 }));
    r = await run({ action: 'cpu', value: '99' });
    check('a slowdown outside 2 to 20 is refused in words', r.ok === false && /from 2 to 20/.test(r.error), r.error);
  } else {
    r = await run({ action: 'cpu', value: '4' });
    check('where the browser cannot slow the processor, the step says so', r.ok === false && /Only Chromium and Edge can slow the processor down/.test(r.error), r.error);
  }

  // The text size of a phone's browser: text only.
  const sizes = () => s.page().evaluate(() => { const h = document.querySelector('h1'), b = document.querySelector('button'); return { h1: parseFloat(getComputedStyle(h).fontSize), button: parseFloat(getComputedStyle(b).fontSize), buttonHeight: Math.round(b.getBoundingClientRect().height), width: innerWidth }; });
  if (canSlow && !onWindows) {
    // Enough text below the heading for the browser to count what moves when the text grows.
    await s.page().evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p>Some more words that fill the lines of this page. </p>'.repeat(12)));
    await run({ action: 'observe' });
    const z0 = await sizes();
    r = await run({ action: 'textsize', value: '150' });
    const z1 = await sizes();
    check('the layout moving because the text grew is not reported as a jump "without being touched"', !(r.between?.events || []).some((e) => e.kind === 'jump'), JSON.stringify(r.between?.events?.map((e) => e.words)));
    check(`textsize 150: the text is half as large again and the window keeps its width (heading ${z0.h1} px, then ${z1.h1} px)`, r.ok && Math.abs(z1.h1 - z0.h1 * 1.5) < 0.6 && Math.abs(z1.button - z0.button * 1.5) < 0.6 && z1.width === z0.width && z1.buttonHeight === z0.buttonHeight && /text size 150% \(approximate\)/.test(r.conditions.line) && /only the text/.test(r.live.said[0]), JSON.stringify({ z0, z1, line: r.conditions?.line, said: r.live?.said, e: r.error }));
    r = await run({ action: 'goto', url: `${base}/` });
    check('...on the next page too', r.ok && Math.abs((await sizes()).h1 - z0.h1 * 1.5) < 0.6, JSON.stringify(await sizes()));
    await s.page().evaluate(() => { document.querySelector('h1').style.textSizeAdjust = '100%'; });
    r = await run({ action: 'textsize', value: 'largest' });
    check('text that fixes its own size stays as it is, and the result counts it', r.ok && (await sizes()).h1 === z0.h1 && Math.abs((await sizes()).button - z0.button * 2) < 0.6 && /1 piece of text on this page keeps its size/.test(r.live.said[0]), JSON.stringify({ z: await sizes(), said: r.live?.said, e: r.error }));
    r = await run({ action: 'textsize', value: 'normal' });
    await s.page().evaluate(() => { document.querySelector('h1').style.textSizeAdjust = ''; });
    const z2 = await sizes();
    check('textsize normal: back again, and gone from the stamp', r.ok && z2.h1 === z0.h1 && z2.button === z0.button && !/text size/.test(r.conditions.line), JSON.stringify({ z2, line: r.conditions?.line }));
    r = await run({ action: 'textsize', value: '900' });
    check('a text size outside 50 to 300 is refused in words', r.ok === false && /from 50 to 300/.test(r.error), r.error);
  } else {
    r = await run({ action: 'textsize', value: '150' });
    check('where only the whole page can be enlarged, textsize says so', r.ok === false && /enlarges only the text.*phone or tablet device in Chromium/.test(r.error), r.error);
  }

  // Life interrupting: the app in the background, the site's data removed, storage full.
  await run({ action: 'goto', url: `${base}/` });
  r = await run({ action: 'background' });
  t = await told();
  check('background: the page is told that it is hidden, and the stamp says that the app is in the background', r.ok && t.events.includes('visibility:hidden') && t.events.includes('blur') && (await s.page().evaluate(() => document.hidden)) === true && /the app is in the background \(emulated\)/.test(r.conditions.line) && /a real phone stops them after a few seconds/.test(r.live.said[0]), JSON.stringify({ ev: t.events, line: r.conditions?.line, e: r.error }));
  r = await run({ action: 'foreground' });
  t = await told();
  check('foreground: the page is told that it is visible again, after how long, and the stamp no longer says so', r.ok && t.events.includes('visibility:visible') && t.events.includes('focus') && (await s.page().evaluate(() => document.hidden)) === false && /after [\d.]+ s the page is told that it is visible again/.test(r.live.said[0]) && !/background/.test(r.conditions.line), JSON.stringify({ ev: t.events, said: r.live?.said, line: r.conditions?.line }));
  let t1 = Date.now();
  r = await run({ action: 'background', value: 1.5 });
  t = await told();
  check('background 1.5: away for that long and back in one step', r.ok && Date.now() - t1 >= 1500 && t.events.filter((x) => x === 'visibility:hidden').length === 2 && t.events.filter((x) => x === 'visibility:visible').length === 2 && !/background/.test(r.conditions.line), JSON.stringify({ ev: t.events, ms: Date.now() - t1, e: r.error }));
  r = await run({ action: 'foreground' });
  check('foreground when the app is not in the background says so', r.ok === false && /The app is not in the background/.test(r.error), r.error);

  await s.page().evaluate(() => window.store());
  const had = await s.page().evaluate(() => window.stored());
  r = await run({ action: 'storage', value: 'clear' });
  const left = await s.page().evaluate(() => window.stored());
  const kept = (await s.page().context().cookies()).map((c) => c.name);
  check('storage clear: what scripts stored for the site is gone (localStorage, IndexedDB, caches, readable cookies), the server-only cookie is kept, and the page was opened again', r.ok && had.basket === '3 items' && /theme=dark/.test(had.cookie) && left.basket === null && !/theme=dark/.test(left.cookie) && (!left.dbs || !left.dbs.includes('shop')) && (!left.caches || !left.caches.includes('pages')) && kept.includes('session') && !kept.includes('theme') && (await told()).events.length <= 2, JSON.stringify({ had, left, kept, e: r.error }));
  check('...and the result counts what was removed and says whose behaviour this is', r.live?.cleared?.localStorage === 1 && r.live.cleared.cookiesRemoved === 1 && r.live.cleared.cookiesKept === 1 && /as Safari does for a site not opened for seven days unless it is installed on the home screen; then the page was opened again/.test(r.live.said[0]), JSON.stringify(r.live));
  if (canSlow) {
    r = await run({ action: 'storage', value: 'full' });
    const w = await s.page().evaluate(() => window.bigWrite());
    check('storage full: a larger write fails with QuotaExceededError, as on a phone with no room, and the stamp says so', r.ok && w === 'QuotaExceededError' && /storage nearly full \(emulated\)/.test(r.conditions.line) && /localStorage has its own limit and is not affected/.test(r.live.said[0]), JSON.stringify({ w, line: r.conditions?.line, e: r.error }));
    r = await run({ action: 'storage', value: 'normal' });
    const w2 = await s.page().evaluate(() => window.bigWrite());
    check('storage normal: writes work again', r.ok && w2 === 'stored' && !/storage/.test(r.conditions.line), JSON.stringify({ w2, line: r.conditions?.line }));
  } else {
    r = await run({ action: 'storage', value: 'full' });
    check('where the browser cannot fill the storage, the step says so', r.ok === false && /Only Chromium and Edge can make a site's storage full/.test(r.error), r.error);
  }
} finally { await s.close(); }

if (!onWindows) {
  await openAt('desk', { device: 'desktop' });
  try {
    const r = await run({ action: 'orientation', value: 'landscape' });
    check('a desktop is not a device that is held in the hand: turning it is refused in words', r.ok === false && /is not a device that is held in the hand/.test(r.error), r.error);
    const r2 = await run({ action: 'observe' });
    check('a new session starts with none of the last one\'s conditions', r2.ok && !/network|orientation|motion|cpu|dark/.test(r2.conditions.line), r2.conditions?.line);
  } finally { await s.close(); }
}

server.close();
if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.exit(0);
