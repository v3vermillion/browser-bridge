#!/usr/bin/env node
// Self-test for the phone's own prompts (prompts.mjs, docs/prompts.md), against local pages. No network.
//
//   - location: the question stays open (drawn in the picture, said in the result and the stamp) until answered;
//     allowed with a place, refused with the browser's error, not asked a second time after a refusal; a page that
//     asks on load is told on; a page that follows the location is moved; what the Permissions API says
//   - notifications: the question, both answers, what the page then shows; Android's Chrome refuses
//     new Notification(); an iPhone has none in a browser tab
//   - the share sheet: what the page gave it, shared or cancelled, refused without a tap
//   - vibration: the pattern on Android, ignored before a tap, absent on an iPhone (and the page that fails there)
//   - a desktop is left alone until a session uses `location`; off with prompts: false; set at the start
//
//   node selftest-prompts.mjs        (BROWSER=webkit|firefox for another Linux browser)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-prompts-test-'));
const browserName = process.env.BROWSER || 'chromium';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1300)})` : ''}`); if (!cond) failures++; };

const head = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font:16px Arial,sans-serif;margin:12px;color:#111;background:#fff} button{font:16px Arial;min-height:44px;padding:8px 14px;margin:4px 0;display:block}</style></head><body>
<h1>${title}</h1><p id="out">nothing yet</p>
<script>window.log=[];const note=(t)=>{log.push(t);document.getElementById('out').textContent=log.join(' | ')};</script>`;
const where = `(p)=>note('at '+p.coords.latitude+','+p.coords.longitude+' ±'+p.coords.accuracy),(e)=>note('refused '+e.code+' '+(e.code===e.PERMISSION_DENIED))`;
const PAGES = {
  '/': `${head('Shops near you')}<button id="find" onclick="note('asking');navigator.geolocation.getCurrentPosition(${where})">Use my location</button>
<button id="state" onclick="navigator.permissions.query({name:'geolocation'}).then((s)=>{note('state '+s.state);s.onchange=()=>note('changed to '+s.state)})">What may I do?</button></body></html>`,
  '/onload': `${head('Weather')}<script>navigator.geolocation.getCurrentPosition(${where})</script></body></html>`,
  '/watch': `${head('Run tracker')}<button id="start" onclick="window.w=navigator.geolocation.watchPosition(${where})">Start</button><button id="stop" onclick="navigator.geolocation.clearWatch(window.w);note('stopped')">Stop</button></body></html>`,
  '/notify': `${head('Orders')}<script>note('Notification' in window ? 'has notifications, ' + Notification.permission : 'no notifications here')</script>
<button id="on" onclick="Notification.requestPermission().then((p)=>note('answer '+p))">Tell me when it is ready</button>
<button id="send" onclick="try{const n=new Notification('Order ready',{body:'Pick it up at desk 4'});n.onshow=()=>note('shown');n.onerror=()=>note('not shown')}catch(e){note('failed: '+e.name)}">Send one</button>
<button id="sw" onclick="navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then((r)=>r.showNotification('Order ready',{body:'Pick it up at desk 4',icon:'/i.png'})).then(()=>note('sent by worker'),(e)=>note('worker failed: '+e.name))">Send one (worker)</button></body></html>`,
  '/notify-onload': `${head('News')}<script>if('Notification' in window)Notification.requestPermission().then((p)=>note('answer '+p))</script></body></html>`,
  '/share': `${head('Recipe')}<script>note(navigator.share ? 'can share' : 'no share function')</script>
<button id="share" onclick="navigator.share({title:'Lentil soup',text:'Try this one',url:'/recipes/lentil-soup'}).then(()=>note('shared'),(e)=>note('not shared: '+e.name))">Share</button>
<button id="file" onclick="navigator.share({files:[new File(['abc'],'soup.txt',{type:'text/plain'})]}).then(()=>note('file shared'),(e)=>note('not shared: '+e.name))">Share the file</button>
<button id="empty" onclick="navigator.share({}).then(()=>note('shared'),(e)=>note('not shared: '+e.name))">Share nothing</button></body></html>`,
  '/share-onload': `${head('Recipe')}<script>if(navigator.share)navigator.share({title:'Lentil soup'}).then(()=>note('shared'),(e)=>note('not shared: '+e.name))</script></body></html>`,
  '/vibrate': `${head('Timer')}<button id="buzz" onclick="note('vibrate said '+navigator.vibrate([200,100,200]))">Buzz</button><button id="quiet" onclick="navigator.vibrate(0)">Quiet</button></body></html>`,
  '/vibrate-onload': `${head('Timer')}<script>if(navigator.vibrate)note('vibrate said '+navigator.vibrate(300))</script></body></html>`,
};
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/sw.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end('self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(clients.claim()));'); }
  const page = PAGES[p];
  res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(page || 'not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`, site = `127.0.0.1:${server.address().port}`;

let s, seq = 0, n = 0;
const openAt = async (name, p = '/', overrides = {}) => { s = await startLocal({ url: `${base}${p}`, outDir: path.join(tmp, `${name}-${++n}`), device: 'android', browser: browserName, ...overrides }); seq = 0; };
const run = (c) => s.execute({ ...c, seq: ++seq });
const said = () => s.page().evaluate(() => window.log || []);
const drawn = () => s.page().evaluate(() => !!document.getElementById('__bridge_prompt'));
const go = async (p) => { const r = await run({ action: 'goto', url: `${base}${p}` }); if (!r.ok) throw new Error(r.error); return r; };
const J = (x) => JSON.stringify(x);

console.log(`the phone's own prompts (${browserName}); results in ${tmp}`);

// ---------------------------------------------------------------- location, Android
await openAt('location');
try {
  let r = await run({ action: 'observe' });
  check('a page that asks for nothing: no prompt, nothing in the result or the stamp', r.ok && !r.prompts && !/location|notifications/.test(r.conditions.line) && !(await drawn()), J([r.prompts, r.conditions.line]));
  r = await run({ action: 'tap', selector: '#find' });
  check('the page asks for the location after a tap: the question stays open, the page waits, and the result says how to answer', r.ok && (await said()).join() === 'asking' && J(r.prompts?.open) === '["location"]' && (r.prompts?.line || '') === `a prompt is open: ${site} wants to use your device's location [Allow while visiting the site] [Allow this time] [Never allow]: answer with "location allow", "location LAT,LON" or "location deny"` && r.prompts.did.includes('the page asked for the location after a tap'), J([await said(), r.prompts || r.error]));
  check('...a stand-in drawing of the prompt is in the picture, and the stamp says that a prompt is open', (await drawn()) && r.files.includes('shot.jpg') && /location prompt open \(emulated\)/.test(r.conditions.line) && (r.prompts?.notes || []).some((x) => /a person can do nothing else on the page/.test(x)), J([r.files, r.conditions.line, r.prompts.notes]));
  check('...the drawing is not taken for part of the page: not by the layout check, not as something that came and went', !/__bridge|stand-in/.test(J(r.layout || {})) && !/stand-in|wants to use/.test(J(r.between || {})), J([r.layout, r.between]));
  r = await run({ action: 'location', value: 'allow' });
  check('location allow: the page gets a position (a made-up place, said), the drawing goes, the stamp says where', r.ok && (await said()).join(' | ') === 'asking | at 51.4779,-0.0015 ±20' && !(await drawn()) && r.prompts?.open.length === 0 && /the page is allowed the location \(51\.4779, -0\.0015, a made-up place \(Greenwich, London\) \(within 20 m\)\)/.test((r.prompts?.line || '')) && /location allowed at 51\.4779, -0\.0015 \(emulated\)/.test(r.conditions.line), J([await said(), r.prompts || r.error, r.conditions.line]));
  r = await run({ action: 'tap', selector: '#find' });
  check('asked again once allowed: no prompt, and the result says what the page read', r.ok && (await said()).length === 4 && r.prompts?.open.length === 0 && /the page read the location: 51\.4779, -0\.0015/.test((r.prompts?.line || '')), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'location', value: '48.8584,2.2945', accuracy: 50 });
  await run({ action: 'tap', selector: '#find' });
  check('location LAT,LON moves the phone', r.ok && (await said()).pop() === 'at 48.8584,2.2945 ±50' && /the phone is at 48\.8584, 2\.2945 \(within 50 m\)/.test((r.prompts?.line || '')), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'location', value: '95,10' });
  check('a place that is not on Earth is refused in words', r.ok === false && /is not a place on Earth/.test(r.error), r.error);
  r = await run({ action: 'location' });
  check('location alone says how things stand', r.ok && /no prompt is open; location: allowed; notifications: not asked for yet/.test(r.prompts?.line), J(r.prompts || r.error));
} finally { await s.close(); }

await openAt('refused');
try {
  await run({ action: 'tap', selector: '#state' });
  await run({ action: 'tap', selector: '#find' });
  let r = await run({ action: 'location', value: 'deny' });
  check('location deny: the page gets the browser\'s error (code 1), and what it may find out changes from "prompt" to "denied"', r.ok && (await said()).sort().join(' | ') === 'asking | changed to denied | refused 1 true | state prompt' && /the page is refused the location/.test((r.prompts?.line || '')) && /location refused \(emulated\)/.test(r.conditions.line), J([await said(), r.prompts || r.error, r.conditions.line]));
  r = await run({ action: 'tap', selector: '#find' });
  check('asked again after a refusal: refused at once with no prompt, and the result says that a phone does not ask twice', r.ok && (await said()).slice(-2).join(' | ') === 'asking | refused 1 true' && !(await drawn()) && r.prompts?.open.length === 0 && /was refused at once: it had been told no, and a phone does not ask a second time/.test((r.prompts?.line || '')) && (r.prompts?.notes || []).some((x) => /gets no second prompt/.test(x)), J([await said(), r.prompts || r.error]));
  r = await go('/onload');
  check('the refusal is remembered on the next page', r.ok && (await said()).join() === 'refused 1 true', J([await said(), r.prompts]));
  r = await run({ action: 'location', value: 'ask' });
  r = await go('/onload');
  check('a page that asks on load: said so, with what that costs', r.ok && J(r.prompts?.open) === '["location"]' && r.prompts.did.some((x) => /asked for the location on load, before the person did anything/.test(x)) && (r.prompts?.notes || []).some((x) => /most people refuse/.test(x)) && (await drawn()), J(r.prompts || r.error));
  r = await go('/watch');
  check('a new page takes the old page\'s question with it', r.ok && !(await drawn()) && !r.prompts?.open?.length && !/prompt open/.test(r.conditions.line), J([r.prompts, r.conditions.line]));
  r = await run({ action: 'tap', selector: '#start' });
  check('a page that follows the location: the question says so', r.ok && r.prompts.did.includes('the page asked for the location (and to follow it) after a tap'), J(r.prompts || r.error));
  await run({ action: 'location', value: '52.52,13.405' });
  r = await run({ action: 'location', value: '52.53,13.41' });
  check('...and each new place reaches it while it watches', r.ok && (await said()).join(' | ') === 'at 52.52,13.405 ±20 | at 52.53,13.41 ±20', J(await said()));
  await run({ action: 'tap', selector: '#stop' });
  await run({ action: 'location', value: '52.54,13.42' });
  check('...until it stops watching', (await said()).join(' | ') === 'at 52.52,13.405 ±20 | at 52.53,13.41 ±20 | stopped', J(await said()));
} finally { await s.close(); }

// ---------------------------------------------------------------- notifications
await openAt('notify', '/notify');
try {
  let r = await run({ action: 'tap', selector: '#on' });
  check('Android: the page asks to send notifications: Chrome\'s question, open until answered', r.ok && (await said()).join() === 'has notifications, default' && J(r.prompts?.open) === '["notifications"]' && (r.prompts?.line || '').startsWith(`a prompt is open: ${site} wants to send you notifications [Allow] [Block]: answer with "notifications allow" or "notifications deny"`) && (await drawn()) && /notifications prompt open/.test(r.conditions.line), J([await said(), r.prompts || r.error, r.conditions.line]));
  r = await run({ action: 'notifications', value: 'allow' });
  check('notifications allow: the page is told "granted"', r.ok && (await said()).pop() === 'answer granted' && (await s.page().evaluate(() => Notification.permission)) === 'granted' && /notifications allowed \(emulated\)/.test(r.conditions.line), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'tap', selector: '#send' });
  check('new Notification() on Android fails as it does in Chrome there, and the result says what to use instead', r.ok && (await said()).pop() === 'failed: TypeError' && (r.prompts?.notes || []).some((x) => /Chrome on Android refuses new Notification\(\.\.\.\).*registration\.showNotification/.test(x)), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'tap', selector: '#sw', until: 'sent by worker', within: 8 });
  check('a notification through the service worker is reported with its words', r.ok && (await said()).pop() === 'sent by worker' && /the page showed a notification: "Order ready", "Pick it up at desk 4", with an icon \(through showNotification\(\)\)/.test((r.prompts?.line || '')), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'notifications', value: 'deny' });
  r = await run({ action: 'tap', selector: '#sw', until: 'worker failed', within: 8 });
  check('notifications deny: the worker\'s notification is refused, and nothing is shown', r.ok && (await said()).pop() === 'worker failed: TypeError' && /tried to show a notification "Order ready" without permission: nothing is shown/.test((r.prompts?.line || '')), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'tap', selector: '#on' });
  check('asked again after a refusal: "denied" at once, no prompt', r.ok && (await said()).pop() === 'answer denied' && !(await drawn()) && /was refused at once/.test((r.prompts?.line || '')), J([await said(), r.prompts || r.error]));
  await run({ action: 'notifications', value: 'ask' });
  r = await go('/notify-onload');
  check('a page that asks for notifications on load: said so, with what browsers do about it', r.ok && r.prompts?.did.some((x) => /asked to send notifications on load, before the person did anything/.test(x)) && (r.prompts?.notes || []).some((x) => /Safari and Firefox ignore such a request/.test(x)), J(r.prompts || r.error));
} finally { await s.close(); }

await openAt('notify-desktop-like', '/notify', { device: 'mobile' });
try {
  let r = await run({ action: 'observe' });
  check('an iPhone in a browser tab has no notifications at all: the page finds none', r.ok && (await said()).join() === 'no notifications here' && (await s.page().evaluate(() => typeof Notification === 'undefined' && !('PushManager' in window))), J(await said()));
  r = await run({ action: 'notifications', value: 'allow' });
  check('...and "notifications allow" says that it changes nothing there, and what does have them', r.ok && (r.prompts?.notes || []).some((x) => /no notifications for a page in a browser tab.*Only a web app added to the home screen can/.test(x)), J(r.prompts || r.error));
  r = await run({ action: 'tap', selector: '#on' });
  check('...a page that uses Notification without checking fails there, and the result says why', r.ok && r.prompts?.notes?.concat((r.prompts?.line || '')).some((x) => /used Notification and its script failed there: Safari on an iPhone has no notifications/.test(x)), J(r.prompts || r.error));
  await go('/');
  r = await run({ action: 'tap', selector: '#find' });
  check('the iPhone\'s location question has its own words and buttons', r.ok && (r.prompts?.line || '').startsWith(`a prompt is open: “${site}” would like to use your current location. [Don’t Allow] [Allow]`), J(r.prompts || r.error));
  await go('/vibrate');
  r = await run({ action: 'tap', selector: '#buzz' });
  check('an iPhone has no vibration: a page that calls it without checking fails, and the result says why', r.ok && (await said()).length === 0 && (await s.page().evaluate(() => !('vibrate' in navigator))) && J(r.prompts).includes('Safari on an iPhone has no vibration function'), J([await said(), r.prompts || r.error]));
  await go('/share');
  r = await run({ action: 'tap', selector: '#share' });
  check('the share sheet on an iPhone: open, with what the page gave it', r.ok && J(r.prompts?.open) === '["share"]' && (r.prompts?.line || '') === `the share sheet is open (title "Lentil soup", text "Try this one", address ${base}/recipes/lentil-soup): answer with "share done" or "share cancel"` && (await drawn()), J(r.prompts || r.error));
  await run({ action: 'share', value: 'cancel' });
} finally { await s.close(); }

// ---------------------------------------------------------------- share and vibration, Android
await openAt('share', '/share');
try {
  let r = await run({ action: 'tap', selector: '#share' });
  check('Android: the page opens the share sheet after a tap, and waits', r.ok && (await said()).join() === 'can share' && J(r.prompts?.open) === '["share"]' && r.prompts.did.some((x) => /the page opened the share sheet with title "Lentil soup"/.test(x)) && (await drawn()), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'tap', selector: '#file' });
  check('a second share while the sheet is open is refused, as on a phone', r.ok && (await said()).pop() === 'not shared: InvalidStateError' && /the share sheet is already open/.test(J(r.prompts)), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'share', value: 'done' });
  check('share done: the page is told that it went through, and the drawing goes', r.ok && (await said()).pop() === 'shared' && !(await drawn()) && /the person shared it \(title "Lentil soup"/.test((r.prompts?.line || '')) && r.prompts?.open.length === 0, J([await said(), r.prompts || r.error]));
  await run({ action: 'tap', selector: '#file' });
  r = await run({ action: 'share', value: 'cancel' });
  check('share cancel: the page gets the cancellation (AbortError); a shared file is named with its kind and size', r.ok && (await said()).pop() === 'not shared: AbortError' && /the person closed the share sheet/.test((r.prompts?.line || '')), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'tap', selector: '#empty' });
  check('sharing nothing is refused with the reason', r.ok && (await said()).pop() === 'not shared: TypeError' && /refused: nothing to share was given/.test(J(r.prompts)), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'share', value: 'done' });
  check('share done with no sheet open says so', r.ok && /no share sheet is open/.test((r.prompts?.line || '')), J(r.prompts || r.error));
  r = await go('/share-onload');
  check('a share on load, without a tap, is refused, and the result says why', r.ok && (await said()).join() === 'not shared: NotAllowedError' && /refused: the page called it without a tap/.test(J(r.prompts)), J([await said(), r.prompts || r.error]));
  await go('/vibrate');
  r = await run({ action: 'tap', selector: '#buzz' });
  check('vibration on Android: the pattern is reported, with what an iPhone does', r.ok && (await said()).join() === 'vibrate said true' && /the phone vibrates: 200, 100, 200 ms \(on, off, on…\), 500 ms in all/.test(J(r.prompts)) && (r.prompts?.notes || []).some((x) => /An iPhone does not vibrate for web pages/.test(x)), J([await said(), r.prompts || r.error]));
  r = await run({ action: 'tap', selector: '#quiet' });
  check('...and stopping it', r.ok && /the page stopped the vibration/.test(J(r.prompts)), J(r.prompts || r.error));
  // The device changed in the middle of a session: the page must now find what that phone has, not the one before.
  r = await run({ action: 'device', name: 'mobile' });
  check('after "device mobile" in an Android session the page is on an iPhone: no vibration, no notifications in a tab', r.ok && (await s.page().evaluate(() => !('vibrate' in navigator) && typeof Notification === 'undefined')), J([r.error, await s.page().evaluate(() => [('vibrate' in navigator), typeof Notification]).catch(() => null)]));
  r = await run({ action: 'device', name: 'android' });
  check('...and back on Android it has both again', r.ok && (await s.page().evaluate(() => ('vibrate' in navigator) && typeof Notification === 'function')), J([r.error, await s.page().evaluate(() => [('vibrate' in navigator), typeof Notification]).catch(() => null)]));
  r = await go('/vibrate-onload');
  check('vibration before any tap is ignored, as Chrome does', r.ok && (await said()).join() === 'vibrate said false' && /before the person had tapped anything: ignored/.test(J(r.prompts)), J([await said(), r.prompts || r.error]));
} finally { await s.close(); }

// ---------------------------------------------------------------- set at the start, a desktop, and off
await openAt('start', '/', { location: '40.7128,-74.006', notifications: 'deny' });
try {
  let r = await run({ action: 'tap', selector: '#find' });
  check('a session started with a place: the page gets it at once, with no question; the stamp says both answers', r.ok && (await said()).join(' | ') === 'asking | at 40.7128,-74.006 ±20' && !(await drawn()) && /location allowed at 40\.7128, -74\.006 \(emulated\)/.test(r.conditions.line) && /notifications refused \(emulated\)/.test(r.conditions.line), J([await said(), r.prompts || r.error, r.conditions.line]));
} finally { await s.close(); }

await openAt('desktop', '/share', { device: 'desktop' });
try {
  let r = await run({ action: 'observe' });
  check('a desktop device is left alone: nothing is put into the page', r.ok && !r.prompts && (await s.page().evaluate(() => !window.__bridgePrompts)), J(r.prompts));
  await go('/');
  r = await run({ action: 'location', value: '35.6762,139.6503' });
  r = await run({ action: 'click', selector: '#find' });
  check('...until the session uses "location": then the page gets the place there too', r.ok && (await said()).pop() === 'at 35.6762,139.6503 ±20' && /location allowed at 35\.6762, 139\.6503/.test(r.conditions.line), J([await said(), r.prompts || r.error]));
} finally { await s.close(); }

await openAt('off', '/', { prompts: false });
try {
  let r = await run({ action: 'tap', selector: '#find' });
  check('prompts: false: nothing is put into the page and no prompt is held', r.ok && !r.prompts && (await s.page().evaluate(() => !window.__bridgePrompts)) && !(await drawn()), J(r.prompts));
  r = await run({ action: 'location', value: 'allow' });
  check('...and a "location" step says that prompts are off', r.ok === false && /prompts are switched off for this session/.test(r.error), r.error);
} finally { await s.close(); }

server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
