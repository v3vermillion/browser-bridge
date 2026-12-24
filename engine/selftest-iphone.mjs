#!/usr/bin/env node
// Self-test of the iPhone session's own part (ios/), without a Mac: Chromium at a phone's size stands in for
// Safari, its touch input for the finger, and a test server speaks the Web Inspector's protocol. What only a real
// simulator can show (that a tap is a tap, the keyboard, the bars) is checked on GitHub's Macs: ios/check.mjs.
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, devices } from 'playwright';
import { encode, decode } from '../ios/bplist.mjs';
import { Inspector } from '../ios/inspector.mjs';
import { chooseDevice, Phone } from '../ios/phone.mjs';
import { IPhone } from '../ios/iphone.mjs';
import { Touch } from '../ios/touch.mjs';
import { guardScript } from '../ios/network.mjs';
import { sayAt } from './target.mjs';
import { LIMITS } from './files.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-iphone-test-'));
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 700)})` : ''}`); if (!cond) failures++; };

// ---- the inspector's message format
const sample = { __selector: '_rpc_x:', a: { n: 5, big: 70000, huge: 2 ** 40, neg: -3, f: 1.5, t: true, no: false, s: 'Grüße 📱', long: 'x'.repeat(300), d: Buffer.from('{"id":1}'), l: Array.from({ length: 400 }, (_, i) => `k${i}`) } };
check('a binary property list comes back as it went in (texts, numbers, data, long lists)', JSON.stringify(decode(encode(sample))) === JSON.stringify(sample));
let refused = ''; try { decode(Buffer.from('not a list at all, and long enough to look at twice')); } catch (e) { refused = e.message; }
check('something else is refused, not misread', /not a binary property list/.test(refused), refused);

// ---- choosing the phone
const list = { devices: {
  'com.apple.CoreSimulator.SimRuntime.iOS-18-6': [{ udid: 'a', name: 'iPhone 16 Pro' }, { udid: 'b', name: 'iPhone 16' }, { udid: 'c', name: 'iPhone SE (3rd generation)' }],
  'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [{ udid: 'd', name: 'iPhone 17 Pro' }, { udid: 'e', name: 'iPhone 17' }, { udid: 'f', name: 'iPhone 17 Pro Max' }, { udid: 'g', name: 'iPhone 17e' }, { udid: 'h', name: 'iPad (A16)' }],
  'com.apple.CoreSimulator.SimRuntime.iOS-26-2': [{ udid: 'i', name: 'iPhone 17' }], 'com.apple.CoreSimulator.SimRuntime.watchOS-26-2': [{ udid: 'w', name: 'Apple Watch' }] } };
const pick = (o) => { try { return chooseDevice(list, o).udid; } catch (e) { return e.message; } };
check('the phone: newest iOS by default, the one Xcode was made for first, an older one when asked', pick({}) === 'e' && pick({ sdk: '26.2' }) === 'i' && pick({ ios: '18' }) === 'b', [pick({}), pick({ sdk: '26.2' }), pick({ ios: '18' })]);
check('small, large, tablet, and a model by its name', pick({ device: 'small' }) === 'g' && pick({ device: 'small', ios: 18 }) === 'c' && pick({ device: 'large' }) === 'f' && pick({ device: 'tablet' }) === 'h' && pick({ device: 'iPhone 16 Pro' }) === 'a', [pick({ device: 'small' }), pick({ device: 'large' })]);
check('an iOS or a model that is not there: said, with what there is', /no iOS 15 \(it has 26\.5, 26\.2, 18\.6\)/.test(pick({ ios: 15 })) && /There are: .*iPhone 17/.test(pick({ device: 'iPhone 4' })), pick({ device: 'iPhone 4' }));

// ---- the inspector connection, against a stand-in for the phone's side
const sockPath = path.join(tmp, 's.sock');
const told = [];   // what the phone's side was told, in order
let silent = 0;   // connections the service does not answer on
const phoneSide = net.createServer((s) => {
  if (silent > 0) { silent--; s.on('error', () => {}); s.resume(); return; }
  let left = Buffer.alloc(0), turn = Promise.resolve();
  // Each message leaves in two pieces, one message after the other, as a socket may deliver them.
  const say = (sel, arg) => { const b = encode({ __selector: sel, __argument: arg }), n = Buffer.alloc(4); n.writeUInt32BE(b.length); const all = Buffer.concat([n, b]); turn = turn.then(async () => { s.write(all.subarray(0, 9)); await new Promise((ok) => setTimeout(ok, 2)); s.write(all.subarray(9)); }); };
  let target = 'page-1';
  s.on('error', () => {});
  s.on('data', (d) => { left = Buffer.concat([left, d]); while (left.length >= 4 && left.length >= 4 + left.readUInt32BE(0)) { const n = left.readUInt32BE(0), m = decode(left.subarray(4, 4 + n)); left = left.subarray(4 + n); const a = m.__argument;
    if (m.__selector === '_rpc_reportIdentifier:') say('_rpc_reportConnectedApplicationList:', { WIRApplicationDictionaryKey: { x: { WIRApplicationIdentifierKey: 'PID:1', WIRApplicationBundleIdentifierKey: 'com.apple.mobilesafari', WIRApplicationNameKey: 'Safari' } } });
    else if (m.__selector === '_rpc_forwardGetListing:') setTimeout(() => say('_rpc_applicationSentListing:', { WIRApplicationIdentifierKey: 'PID:1', WIRListingKey: { 1: { WIRPageIdentifierKey: 1, WIRTypeKey: 'WIRTypeWebPage', WIRURLKey: 'https://example.org/', WIRTitleKey: 'Example' }, 2: { WIRPageIdentifierKey: 2, WIRTypeKey: 'WIRTypeServiceWorker', WIRURLKey: 'https://example.org/sw.js' } } }), 20);
    else if (m.__selector === '_rpc_forwardSocketSetup:') { const out = (o) => setTimeout(() => say('_rpc_applicationSentData:', { WIRDestinationKey: a.WIRSenderKey, WIRMessageDataKey: Buffer.from(JSON.stringify(o)) }), 4); s.out = out; out({ method: 'Target.targetCreated', params: { targetInfo: { targetId: target, type: 'page' } } }); }
    else if (m.__selector === '_rpc_forwardSocketData:') {
      const o = JSON.parse(a.WIRSocketDataKey);
      if (/PauseOnStart|resume/.test(o.method)) { told.push(o.method); s.out({ id: o.id, result: {} }); if (o.method === 'Target.resume') { const was = target; target = o.params.targetId; s.out({ method: 'Target.didCommitProvisionalTarget', params: { oldTargetId: was, newTargetId: target } }); s.out({ method: 'Target.targetDestroyed', params: { targetId: was } }); } continue; }
      const inner = JSON.parse(o.params.message), ans = (r) => s.out({ method: 'Target.dispatchMessageFromTarget', params: { targetId: target, message: JSON.stringify({ id: inner.id, ...r }) } });
      if (o.params.targetId !== target && s.waits === o.params.targetId) { told.push(`${inner.method} to the page that waits`); s.out({ method: 'Target.dispatchMessageFromTarget', params: { targetId: s.waits, message: JSON.stringify({ id: inner.id, result: {} }) } }); continue; }
      if (o.params.targetId !== target) { s.out({ id: o.id, error: { message: 'no such target' } }); continue; }
      if (inner.method === 'Runtime.evaluate' && /leave|return to/.test(inner.params.expression)) s.out({ method: 'Target.targetCreated', params: { targetInfo: { targetId: (s.waits = target === 'page-1' ? 'page-2' : 'page-1'), type: 'page', isProvisional: true, isPaused: true } } });
      else if (inner.method === 'Runtime.evaluate' && /silent/.test(inner.params.expression)) { /* an alert is open: no answer */ }
      else if (inner.method === 'Runtime.evaluate') ans({ result: { result: { type: 'object', objectId: 'p1' } } });
      else if (inner.method === 'Runtime.awaitPromise') ans({ result: { result: { type: 'string', value: JSON.stringify({ target, words: 'Grüße' }) } } });
    } } });
});
await new Promise((r) => phoneSide.listen(sockPath, r));
{ const did = [], phone = { udid: 'u', inspectorSocket: async () => sockPath, run: async (a) => { did.push(a[0]); }, open: async () => {} }, touch = { safari: async () => { did.push('safari'); } };
  silent = 1; const one = await IPhone.meet(phone, touch, [150, 2000, 2000]); const first = did.splice(0).join();
  silent = 2; const two = await IPhone.meet(phone, touch, [150, 150, 2000]);
  check('an inspection service that is silent at first is asked again on a new connection, then Safari is started again', await one.waitForSafari(1) && first === '' && await two.waitForSafari(1) && did.join() === 'terminate,safari', [first, did]);
  one.close(); two.close(); }
const insp = new Inspector(sockPath);
await insp.connect();
const tabs = await insp.waitForTab(3000);
check('the inspector lists Safari\'s pages, and no service worker', tabs.length === 1 && tabs[0].url === 'https://example.org/', tabs);
const link = await insp.open(tabs[0]);
let v = await link.evaluate(() => 1);
check('a script runs in the page and its result comes back, whole', v.target === 'page-1' && v.words === 'Grüße', v);
link.on = async (m, p, t) => { if (m === 'arriving') { await new Promise((ok) => setTimeout(ok, 4500)); await link.send('Network.enable', {}, 2000, t); } };   // a busy Mac
const gone = await link.evaluate(() => 'leave', null, 9000).then(() => 'answered', (e) => e.message);
v = await link.evaluate(() => 1);
check('a page that changes under a script: said, and the next script reaches the new page', /page changed/.test(gone) && v.target === 'page-2', [gone, v]);
check('a page on another site waits until the guard is in place, however long that takes, and only then goes on', told.join() === 'Target.setPauseOnStart,Network.enable to the page that waits,Target.resume', told);
// Going back brings the page before up again under the name it had.
{ told.length = 0; const asked = []; const on = link.on;
  const it = new IPhone({ phone: { ios: '18.6' }, touch: {}, page: link, cfg: {} });
  link.on = (m, p, t) => { asked.push(`${m} ${t}`); return it.heard(m, p, t, link); };
  await it.guard(null, link);
  const left = await link.evaluate(() => 'return to the page before', null, 4000).then(() => 'answered', (e) => e.message), back = await link.evaluate(() => 1, null, 3000).catch((e) => ({ target: e.message }));
  await link.evaluate(() => 'leave', null, 4000).catch(() => {}); const again = await link.evaluate(() => 1, null, 3000).catch((e) => ({ target: e.message }));
  const waited = told.filter((x) => /setInterceptionEnabled to the page that waits/.test(x)).length;
  check('a page that comes back under its old name is guarded anew and let go', /page changed/.test(left) && back.target === 'page-1' && again.target === 'page-2' && waited === 2, [left, back, again, told]);
  link.on = on; }
const t1 = Date.now(), quiet = await link.evaluate(() => 'silent', null, 500).then(() => 'answered', (e) => e.message);
check('a page that does not answer is given up on in time', /did not answer/.test(quiet) && Date.now() - t1 < 1500, quiet);
insp.close(); phoneSide.close();

// ---- a session, with Chromium for the phone
const PAGES = {
  '/': `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Shop</title><style>body{font:17px Arial;margin:0;padding:16px}button,input,select{font-size:17px;min-height:44px;display:block;margin:10px 0}#fab{position:fixed;right:12px;bottom:12px;width:60px;height:60px;z-index:3}.dial{position:fixed;right:18px;bottom:30px;z-index:1}</style></head><body>
<h1>Shop</h1><p id="said">Nothing yet</p><button id="add" onclick="setTimeout(()=>said.textContent='Added',300)">Add to list</button><a href="/two">Second page</a>
<label>Name <input id="name"></label><label>Password <input id="pw" type="password"></label><input id="up" aria-label="Up" oninput="this.value=this.value.toUpperCase()"><input type="file" id="file" onchange="said.textContent='got '+this.files[0].name+' '+this.files[0].size">
<p class="dial">Archive</p><button id="fab" aria-label="New" onclick="said.textContent='plus'">+</button><button aria-label="Search" onclick="said.textContent='searching'"><svg width="20" height="20"><rect width="20" height="20"/></svg></button>
<div style="height:1800px"></div><button id="low" onclick="said.textContent='low'">Far down</button><div style="height:300px"></div></body></html>`,
  '/two': '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>Two</title></head><body><h1>Second</h1></body></html>',
};
const server = http.createServer((q, r) => { if (q.url === '/nothing') { r.statusCode = 204; r.end(); return; } if (q.url === '/late') { setTimeout(() => { r.setHeader('content-type', 'text/html'); r.end(PAGES['/two']); }, 1500); return; } r.setHeader('content-type', 'text/html'); r.end(PAGES[q.url] || PAGES['/']); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {});
const ctx = await browser.newContext({ ...devices['iPhone 15'], defaultBrowserType: undefined });
const pw = await ctx.newPage(), cdp = await ctx.newCDPSession(pw);
// The page sits below a status bar and beside nothing, as in Safari: 59 points down.
const TOP = 59, calls = [];
let asks = null, keyboardUp = false, loud = false;
const page = {
  page: { page: 1, app: 'x' }, send: async (m, p) => { calls.push([m, p]); if (m === 'Page.reload') await pw.reload(); return {}; },
  evaluate: (fn, arg, ms = 8000) => { if (asks?.blocks) return new Promise((_, no) => setTimeout(() => no(new Error('the page did not answer')), Math.min(ms, 200))); return typeof fn === 'function' ? pw.evaluate(fn, arg) : pw.evaluate(`(async () => await (${fn}))()`); },
};
const touch = {
  s: (x) => x, ask: async () => ({ value: { width: 393, height: 852 } }),
  tap: async (x, y, hold = 60) => { calls.push(['tap', x, y, hold]); if (asks) return; await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y - TOP }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); },
  swipe: async (x1, y1, x2, y2) => { calls.push(['swipe', x1, y1, x2, y2]); await pw.evaluate((dy) => scrollBy(0, dy), y1 - y2); },
  edge: async () => { calls.push(['edge']); await pw.goBack(); }, menu: async () => [], pinch: async () => {}, turn: async (l) => pw.setViewportSize(l ? { width: 734, height: 343 } : { width: 393, height: 659 }), home: async () => {}, safari: async () => {},
  keys: async (t) => { for (const k of t) { if (k === '\b') await pw.keyboard.press('Backspace'); else if (k === '\n') await pw.keyboard.press('Enter'); else await pw.keyboard.type(k); } },
  kind: async (k) => {
    loud = loud || (!asks?.blocks && await pw.evaluate(() => [...document.body.children].some((e) => !/^(SCRIPT|STYLE)$/.test(e.tagName) && e.getAttribute('aria-hidden') !== 'true')));
    if (k === 'Image') { const r = await pw.evaluate(() => { const b = document.getElementById('__bridge_corner').getBoundingClientRect(); return { x: b.x, y: b.y }; }); return [{ label: '', rect: { x: 9, y: 9, width: 40, height: 40 } }, { label: 'bridge corner', rect: { x: r.x, y: r.y + TOP, width: 40, height: 40 } }]; }
    if (k === 'Keyboard') return keyboardUp ? [{ rect: { x: 0, y: 517, width: 393, height: 335 }, label: '' }] : [];
    if (k === 'Alert') return asks && !asks.system ? [{ label: '', rect: { x: 60, y: 300, width: 270, height: 150 } }] : [];
    return [];
  },
  find: async () => [],
  picture: async () => pw.screenshot({ type: 'png' }), systemQuestion: async () => (asks?.system ? { ...asks, app: 'com.apple.springboard' } : null), safariQuestion: async () => asks && !asks.system && { ...asks, app: 'com.apple.mobilesafari' }, press: async (b) => { calls.push(['press', b]); asks?.pressed?.(b); asks = null; },
};
const phone = { name: 'iPhone 17', ios: '26.5', picture: async (f, o) => { calls.push(['picture', o]); await pw.screenshot({ path: f, type: 'jpeg' }); }, colours: async (d) => pw.emulateMedia({ colorScheme: d ? 'dark' : 'light' }), textSize: async () => {}, shelves: async () => ({ through: null, kept: shelf, own: true }) };
const shelf = path.join(tmp, 'phone-files'), put = async (n, s) => { const d = path.join(shelf, `${n}-1`); await fs.mkdir(d, { recursive: true }); await fs.writeFile(path.join(d, n), s); };
await pw.goto(site);
const me = new IPhone({ phone, touch, page, cfg: {}, settle: 0.1, readSent: async () => Buffer.from('a,b\n1,2\n') });
let seq = 0;
const run = (c) => me.execute({ seq: ++seq, ...c }, path.join(tmp, 'out', String(seq)));
const said = () => pw.evaluate(() => document.getElementById('said').textContent);

let r = await run({ action: 'observe' });
check('observe: the numbered elements, the whole screen and one with the numbers on it', r.ok && r.elements.some((e) => e.name === 'Add to list') && r.files.join() === 'shot.jpg,marks.jpg', r);
check('the stamp says what is real and what is not: iOS, Safari and touches real, the phone simulated', /iOS 26\.5 \| Safari \| iPhone 17, Apple's simulator \(emulated\)/.test(r.conditions.line) && /sent through/.test(r.conditions.line), r.conditions.line);
check('the layout check comes with the look, in words', !!r.layout && /tap|text|cover/.test(r.layout.line || ''), r.layout);
const add = r.elements.find((e) => e.name === 'Add to list').ref;
r = await run({ action: 'tap', ref: add, until: 'Added' });
check('tap by number: a touch of 60 ms at the right place, below the status bar; "until" waits for what it leads to', r.ok && r.until.met && /button "Add to list"/.test(r.tapped) && calls.find((c) => c[0] === 'tap')[3] === 60, [r, await said()]);
r = await run({ action: 'tap', text: 'Far down' });
check('tap by words further down the page: scrolled to, then tapped', r.ok && await said() === 'low' && r.scrollY > 500, [r.error, await said()]);
r = await run({ action: 'scroll', to: 'top' });
r = await run({ action: 'tap', text: 'Archive' });
check('words behind something painted: not tapped, and what is in front is named', !r.ok && /button "New".* is in front of it/.test(r.error) && await said() === 'low', r.error);
r = await run({ action: 'tap', text: 'Search' });
check('an icon button is found by its name', r.ok && await said() === 'searching' && /carries them as its name/.test(r.tapped), [r.error, r.tapped]);
r = await run({ action: 'tap', text: 'No such words' });
check('words that are not there: said, with a way on', !r.ok && /Nothing to be seen on the page reads "No such words"/.test(r.error) && /answer "No such words"/.test(r.error), r.error);
r = await run({ action: 'tap', ref: 999 });
check('a number that is not in the map: said', !r.ok && /Element 999 is not in the current map/.test(r.error), r.error);
r = await run({ action: 'tap', text: 'Add to list', until: 'Never there', within: 1 });
check('"until" that does not come: said, and the step counts as failed', !r.ok && /did not appear within 1 s/.test(r.error), r.error);
r = await run({ action: 'type', selector: '#name', value: 'Ada' });
r = await run({ action: 'type', selector: '#name', value: 'Grace' });
check('type: tapped, typed by the keyboard, and what was there is replaced', r.ok && await pw.inputValue('#name') === 'Grace', [r.error, await pw.inputValue('#name')]);
r = await run({ action: 'type', selector: '#up', value: 'abc' });
check('a field that changes what is typed: said', r.ok && r.typedAs?.became === 'ABC', r.typedAs);
r = await run({ action: 'type', selector: '#pw', value: 'hunter2' });
check('a password field takes no plain text', !r.ok && /password/.test(r.error) && await pw.inputValue('#pw') === '', r.error);
r = await run({ action: 'type', selector: '#pw', secret: 'LOGIN' });
check('a stored secret is refused, and why', !r.ok && /shows the last character typed/.test(r.error), r.error);
r = await run({ action: 'type', text: 'Add to list', value: 'x' });
check('something that is no field: said', !r.ok && /not a text field/.test(r.error), r.error);
keyboardUp = true; await pw.focus('#name'); r = await run({ action: 'keyboard' });
check('the keyboard: the phone\'s own, its kind, its height, what it leaves', r.keyboard?.shown && r.keyboard.real && /covers 335 of the screen's 852 points/.test(r.keyboard.line) && /on-screen keyboard: letters, the iPhone's own/.test(r.conditions.line), [r.keyboard, r.conditions?.line]);
check('the layout check goes on with the keyboard up', !!r.layout?.line, r.layoutError);
keyboardUp = false; await pw.evaluate(() => document.activeElement.blur());
r = await run({ action: 'upload', files: ['files/list.csv'] });
check('upload: the page\'s file field gets the file, and how is said', r.ok && r.upload.received[0].name === 'list.csv' && await said() === 'got list.csv 8' && /by script/.test(r.upload.how), [r.error, await said()]);
asks = { text: 'Hello from the page', buttons: ['Close'], blocks: true };
r = await run({ action: 'observe' });
check('a message of the page, whose script stands still: said as the page\'s, with its button', r.question?.from === 'the page' && /answer "Close"/.test(r.question.line), r.question);
r = await run({ action: 'answer', text: 'Close' });
check('its button closes it, and the page answers again', r.ok && !r.question && !!r.layout, r);
// A busy phone misses the finger that answers.
{ const real = touch.press; let presses = 0; asks = { text: 'Hello again', buttons: ['Close'], blocks: true }; const same = asks;
  touch.press = async (b) => { presses++; if (presses === 1) return; await real(b); };
  await run({ action: 'observe' }); r = await run({ action: 'answer', text: 'Close' });
  check('a button that was pressed and did not close the question: said, and not pressed twice unasked', !r.ok && presses === 1 && /was pressed, but the same question is there/.test(r.error) && r.question?.text === same.text, [r.error, presses, r.question]);
  r = await run({ action: 'answer', text: 'Close' }); touch.press = real;
  check('answered once more, it closes', r.ok && !r.question, [r.error, r.question]); }
await fs.mkdir(shelf, { recursive: true }); await fs.writeFile(path.join(shelf, 'Downloads.plist'), 'list'); await put('old.txt', 'was there before');
me.onPhone = (await me.saved()).files;
const arrives = (name, s) => async (b) => { if (b !== 'Download') return; await fs.writeFile(path.join(shelf, 'Downloads.plist'), 'longer list'); await fs.mkdir(path.join(shelf, 'x', `${name}.download`), { recursive: true }); setTimeout(async () => { await put(name, s); await fs.rm(path.join(shelf, 'x'), { recursive: true }); }, 700); };
asks = null; setTimeout(() => { asks = { text: 'Do you want to download “list.csv” on “127.0.0.1”?', buttons: ['View', 'Download'], pressed: arrives('list.csv', 'a,b\n1,2\n') }; }, 1200);
r = await run({ action: 'download', text: 'Add to list' });
check('download: Safari\'s question answered, the file waited for and returned, a picture too; what was there before is not', r.ok && r.downloads?.length === 1 && r.downloads[0].name === 'list.csv' && r.downloads[0].bytes === 8 && /"Download" to the phone/.test(r.answered) && r.files.join() === 'shot.jpg,downloads/list.csv' && await fs.readFile(path.join(tmp, 'out', String(seq), 'downloads/list.csv'), 'utf8') === 'a,b\n1,2\n', [r.error, r.downloads, r.files, r.answered]);
await put('later.json', '{"a":1}');
r = await run({ action: 'observe' });
check('a file that arrives by any other step comes back with it', r.downloads?.[0]?.name === 'later.json' && r.files.includes('downloads/later.json') && r.files.includes('marks.jpg'), [r.downloads, r.files]);
// Safari puts the name there first and fills the file after.
asks = null; setTimeout(() => { asks = { text: 'Do you want to download “slow.csv” on “127.0.0.1”?', buttons: ['View', 'Download'], pressed: async () => { await put('slow.csv', ''); setTimeout(() => put('slow.csv', 'a,b\n'), 900); setTimeout(() => put('slow.csv', 'a,b\n1,2\n'), 1100); } }; }, 300);
r = await run({ action: 'download', text: 'Add to list' });
check('a file that is still being filled is waited for, not returned empty or cut off', r.downloads?.[0]?.name === 'slow.csv' && r.downloads[0].bytes === 8, [r.error, r.downloads]);
// One that is there and gone again before it can be copied.
{ const saved = me.saved.bind(me); let looks = 0;
  asks = null; setTimeout(() => { asks = { text: 'Do you want to download “swap.csv” on “127.0.0.1”?', buttons: ['View', 'Download'], pressed: async () => { await put('swap.csv', 'half'); } }; }, 300);
  me.saved = async () => { const s = await saved(); if ([...s.files.keys()].some((f) => f.endsWith('swap.csv')) && ++looks === 2) { await fs.rm(path.join(shelf, 'swap.csv-1'), { recursive: true }); setTimeout(() => put('swap.csv', 'a,b\n1,2\n'), 500); } return s; };
  r = await run({ action: 'download', text: 'Add to list' }); me.saved = saved;
  check('a file that is taken away before it is copied is waited for until the finished one is there', r.ok && r.downloads?.length === 1 && r.downloads[0].name === 'swap.csv' && r.downloads[0].bytes === 8, [r.error, r.downloads, looks]); }
// From iOS 26 on a file only passes through Safari's own folder, too briefly to be seen there for certain (here: not at
// all), and is kept in Downloads of "On My iPhone", a folder that is made with the first file.
{ const data = path.join(tmp, 'ios26/data/Containers'), own = path.join(data, 'Data/Application/A/Library/Safari/Downloads'), kept = path.join(data, 'Shared/AppGroup/B/File Provider Storage/Downloads');
  await fs.mkdir(own, { recursive: true }); await fs.mkdir(path.join(data, 'Shared/AppGroup/C'), { recursive: true });
  const real = phone.shelves, new26 = Object.assign(Object.create(Phone.prototype), { ios: '26.5', safariHas: own }); phone.shelves = () => new26.shelves();
  me.onPhone = (await me.saved()).files;
  asks = null; setTimeout(() => { asks = { text: 'Do you want to download “moved.csv” on “127.0.0.1”?', buttons: ['View', 'Download'], pressed: async () => { await fs.mkdir(kept, { recursive: true }); await fs.writeFile(path.join(kept, 'moved.csv.download'), ''); setTimeout(async () => { await fs.writeFile(path.join(kept, 'moved.csv.download'), 'a,b\n1,2\n'); await fs.rename(path.join(kept, 'moved.csv.download'), path.join(kept, 'moved.csv')); }, 700); } }; }, 300);
  r = await run({ action: 'download', text: 'Add to list', wait: 4 });
  check('iOS 26: a file that Safari moves on to "On My iPhone" is found there and returned whole', r.ok && r.downloads?.length === 1 && r.downloads[0].name === 'moved.csv' && r.downloads[0].bytes === 8, [r.error, r.downloads]);
  r = await run({ action: 'observe' });
  check('and it is returned once', r.ok && !r.downloads, r.downloads);
  await fs.mkdir(path.join(own, 'x')); await fs.writeFile(path.join(own, 'x/half.csv'), 'a,b\n');
  r = await run({ action: 'observe' });
  const first = r.downloads; await fs.rename(path.join(own, 'x/half.csv'), path.join(kept, 'half.csv')); r = await run({ action: 'observe' });
  check('one that still lies in Safari\'s own folder there is on its way, and comes when it has been moved', first?.length === 1 && first[0].state === 'still downloading' && r.downloads?.length === 1 && r.downloads[0].bytes === 4, [first, r.downloads]);
  phone.shelves = real; me.onPhone = (await me.saved()).files; }
// The page felt no finger, or felt it somewhere else: a tap that did not happen is not called one.
{ const tap = touch.tap, before = await said(); await run({ action: 'scroll', to: 'top' });
  touch.tap = async () => {}; r = await run({ action: 'tap', text: 'Add to list' });
  check('a finger that the page does not feel: said, not called a tap', !r.ok && /did not feel the finger/.test(r.error), r.error);
  touch.tap = (x, y) => tap(x, y + 200); r = await run({ action: 'tap', text: 'Shop' });
  check('a finger that comes down elsewhere: said, with how far away', !r.ok && /came down 200 pixels away/.test(r.error), r.error);
  const ev = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchStart' ? [{ x, y: y - TOP }] : [] });
  touch.tap = async (x, y) => { await ev('touchStart', x, y); await ev('touchCancel'); }; r = await run({ action: 'tap', text: 'Add to list' });
  { let taken = 0; const clicks = () => pw.evaluate(() => window.clicked || 0); await pw.evaluate(() => { add.addEventListener('click', () => { window.clicked = (window.clicked || 0) + 1; }); }); const n0 = await clicks(), was = r;
    touch.tap = async (x, y) => { if (taken++) return tap(x, y); await ev('touchStart', x, y); await ev('touchCancel'); }; r = await run({ action: 'tap', text: 'Add to list' });
    check('taken away once: tapped again, clicked once, and said', r.ok && taken === 2 && await clicks() === n0 + 1 && /tapped again \(2 times/.test(r.note || ''), [r.error, r.note, taken]);
    const real = me.page.evaluate; let mute = 0; touch.tap = async (x, y) => { mute = 2; await ev('touchStart', x, y); await ev('touchCancel'); touch.tap = tap; };
    me.page.evaluate = async (...a) => { if (mute > 0) { mute--; throw new Error('no answer'); } return real(...a); };
    r = await run({ action: 'tap', text: 'Add to list' }); me.page.evaluate = real;
    check('also when the page is too busy to say so at first', r.ok && await clicks() === n0 + 2 && /tapped again/.test(r.note || ''), [r.error, r.note]);
    r = was; }
  check('a touch that iOS takes away again for a gesture of its own: said, not called a tap', !r.ok && /iOS then took the touch away/.test(r.error), r.error);
  await pw.evaluate(() => { said.textContent = 'none'; }); touch.tap = async (x, y) => { setTimeout(() => tap(x, y), 400); }; r = await run({ action: 'tap', text: 'Add to list' });
  check('a touch that a busy phone hands on late is waited for until it is a click', r.ok && await pw.evaluate(() => window.__bridge_touch.click), [r.error, r.note]);
  await pw.evaluate(() => { add.addEventListener('touchend', (e) => e.preventDefault(), { once: true }); }); touch.tap = tap; r = await run({ action: 'tap', text: 'Add to list' });
  check('a page that keeps the touch for itself is no fault of the tap', r.ok && !/no click/.test(r.note || ''), [r.error, r.note]);
  // An ordinary page, which does not listen for touches: iOS may tell it of the click alone, or of nothing.
  touch.tap = async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y: y - TOP, button: 'left', clickCount: 1 }); };
  r = await run({ action: 'tap', text: 'Add to list' });
  check('a page that hears of the click but not of the touch: a tap like any other', r.ok && !r.note && await pw.evaluate(() => window.__bridge_touch.click), [r.error, r.note]);
  touch.tap = async () => {}; r = await run({ action: 'tap', text: 'Shop' });
  check('words that take no tap, on a page that says nothing: no fault, and said', r.ok && /gave no sign of the touch/.test(r.note || ''), [r.error, r.note]);
  touch.tap = tap; r = await run({ action: 'tap', text: 'Add to list', until: 'Added' });
  check('the same step again works', r.ok, [r.error, before]); }
// Two fingers that a busy phone loses come again; a page that takes them itself gets them once.
{ const old = touch.pinch, size = (n) => pw.evaluate((k) => { Object.defineProperty(visualViewport, 'scale', { configurable: true, get: () => k }); }, n); let times = 0;
  touch.pinch = async () => { if (++times === 2) await size(2); }; r = await run({ action: 'pinch', direction: 'out' }); await size(1);
  check('two fingers that got lost come again, and it is said', r.ok && times === 2 && /shown at 200%/.test(r.gesture?.line) && /came again \(2 times/.test(r.note || ''), [r.error, r.gesture, r.note, times]);
  times = 0; touch.pinch = async () => { times++; }; r = await run({ action: 'pinch', direction: 'out' });
  check('lost three times: said, with what to do', r.ok && times === 3 && /stayed at 100%/.test(r.gesture?.line) && /came three times/.test(r.note || ''), [r.error, r.gesture, r.note, times]);
  times = 0; await pw.evaluate(() => { document.body.style.touchAction = 'pan-y'; }); r = await run({ action: 'pinch', direction: 'out' }); await pw.evaluate(() => { document.body.style.touchAction = ''; });
  check('a page whose style takes two fingers itself gets them once', r.ok && times === 1 && /takes two fingers there itself/.test(r.note || ''), [r.error, r.note, times]);
  times = 0; await pw.evaluate(() => { window.mine = (e) => e.preventDefault(); addEventListener('touchmove', window.mine, { passive: false }); });
  touch.pinch = async (x, y) => { times++; const two = (d) => [{ x, y: y - TOP - d, id: 0 }, { x, y: y - TOP + d, id: 1 }]; for (const [type, touchPoints] of [['touchStart', two(30)], ['touchMove', two(80)], ['touchEnd', []]]) await cdp.send('Input.dispatchTouchEvent', { type, touchPoints }); };
  r = await run({ action: 'pinch', direction: 'out' }); await pw.evaluate(() => { removeEventListener('touchmove', window.mine); });
  check('and so does one whose script takes them', r.ok && times === 1 && /takes two fingers there itself/.test(r.note || ''), [r.error, r.note, times]);
  touch.pinch = old; }
// The touch service stops answering: said once, not waited for by each of the things a step asks.
{ let dead = true; const asked = [], slow = http.createServer((q, w) => { asked.push(q.url); if (!dead) w.end('{"value":{"ready":true}}'); });
  await new Promise((ok) => slow.listen(0, '127.0.0.1', ok));
  const t = new Touch({ port: slow.address().port }), why = [], t0 = Date.now();
  await t.ask('POST', '/one', {}, 300).catch((e) => why.push(e.message));
  dead = false; await t.ask('POST', '/two', {}, 300).catch((e) => why.push(e.message));
  check('a touch service that answers again is used again', why.length === 1 && /did not answer .*"\/one"/.test(why[0]) && asked.join() === '/one,/status,/two', [why, asked]);
  dead = true; await t.ask('POST', '/three', {}, 300).catch(() => {}); await t.ask('POST', '/four', {}).catch((e) => why.push(e.message));
  check('one that stays silent is not asked again and again: said', /has stopped answering/.test(why[1]) && !asked.includes('/four') && Date.now() - t0 < 8000, [why, asked]);
  slow.closeAllConnections(); slow.close(); }
// The page still comes to rest while its place on the screen is measured: the first place found is not the one it has.
{ const kind = touch.kind; let n = 0; me.corner = null;
  touch.kind = async (k, l) => { const all = await kind(k, l); if (k === 'Image' && ++n === 1) for (const e of all) e.rect.y += 300; return all; };
  r = await run({ action: 'tap', text: 'Add to list', until: 'Added' }); touch.kind = kind;
  check('a page that still moves while its place on the screen is measured: measured until it rests, then tapped', r.ok && n >= 3 && me.corner.top === TOP, [r.error, n, me.corner]); }
// Under the home bar, at the very bottom of the glass, Safari makes no click of a touch.
await pw.evaluate(() => { const b = document.createElement('button'); b.id = 'edge'; b.textContent = 'At the edge'; b.style.cssText = `position:absolute;left:16px;margin:0;top:${innerHeight - 20}px;height:44px`; document.body.append(b); scrollTo(0, 0); });
calls.length = 0; r = await run({ action: 'tap', text: 'At the edge' });
check('a button that only peeks over the bottom edge is brought up first, not tapped on the home bar', r.ok && calls.find((c) => c[0] === 'tap')[2] - TOP < 600, [r.error, calls.find((c) => c[0] === 'tap')]);
await pw.evaluate(() => { edge.remove(); scrollTo(0, 0); });
asks = null; setTimeout(() => { asks = { text: 'Do you want to download “slow.csv” on “127.0.0.1”?', buttons: ['Close', 'Download'], pressed: () => put('slow.csv', 'a,b\n1,2\n') }; }, 6500);
r = await run({ action: 'download', text: 'Add to list' });
check('Safari\'s question that comes late on a busy phone is still answered, and the file returned', r.ok && r.downloads?.[0].name === 'slow.csv' && /"Download"/.test(r.answered), [r.error, r.downloads, r.answered]);
r = await run({ action: 'download', text: 'Add to list', wait: 1 });
check('a tap after which no file comes: said', !r.ok && /no file arrived on the phone within 1 s/.test(r.error), r.error);
asks = { text: 'Name Password Add to list', buttons: ['Add to list'] };
r = await run({ action: 'observe' });
check('a small form that the touch service takes for a dialog is not a question', r.ok && !r.question && r.elements.length > 3, r.question);
asks = { text: '"127.0.0.1" Would Like to Access the Camera', buttons: ['Don’t Allow', 'Allow'], system: true };
r = await run({ action: 'observe' });
check('a question of the phone in front of the page: said with its answers, and shown', r.ok && r.question?.from === 'the phone' && /answer "Allow"/.test(r.question.line) && r.files.length === 1, r);
r = await run({ action: 'tap', text: 'Add to list' });
check('while it stands nothing else is done', !r.ok && /The phone asks: .*Answer it first: answer "Don’t Allow" \| answer "Allow"/.test(r.error), r.error);
r = await run({ action: 'answer', text: 'Maybe' });
check('an answer it does not offer: said, with those it does', !r.ok && /Its buttons are: "Don’t Allow", "Allow"/.test(r.error), r.error);
r = await run({ action: 'answer', text: 'Allow' });
check('its answer presses the right button ("Allow", not "Don’t Allow") and the page goes on', r.ok && calls.some((c) => c[0] === 'press' && c[1] === 'Allow') && !r.question, [r, calls.filter((c) => c[0] === 'press')]);
r = await run({ action: 'scroll', to: 'top' });
r = await run({ action: 'zoom', text: 'Add to list' });
const z = calls.filter((c) => c[0] === 'picture').at(-1)[1];
check('zoom: that part of the screen at every pixel, below the status bar', r.ok && r.files.join() === 'zoom.jpg' && z.crop[1] > TOP && z.crop[2] > 80, [r.error, z]);
r = await run({ action: 'inspect', selector: 'h1' });
check('inspect: size, font and contrast as in the other modes', r.ok && r.inspect.tag === 'h1' && r.inspect.contrast.ratio > 20, r.error);
r = await run({ action: 'tour' });
check('tour: a picture for every screenful, and the layout of the whole page', r.ok && r.tour.screens >= 3 && r.files.length === r.tour.screens, r.tour);
r = await run({ action: 'orientation', value: 'landscape' });
check('orientation: the phone is turned, and the stamp says so', r.ok && /734x343/.test(r.live.said[0]) && /orientation landscape/.test(r.conditions.line), [r.error, r.live]);
r = await run({ action: 'orientation', value: 'portrait' });
{ const real = phone.colours; phone.colours = async (d) => { setTimeout(() => real(d), 700); };   // a busy phone
  r = await run({ action: 'colors', value: 'dark' }); const late = r;
  phone.colours = async () => {}; r = await run({ action: 'colors', value: 'light' });
  check('colors that come through late are waited for; ones that do not: said', /dark colours/.test(late.conditions.line) && r.ok && /has not come through to the page/.test(r.live.said.join()), [late.conditions?.line, r.live]);
  phone.colours = real; }
r = await run({ action: 'colors', value: 'dark' });
check('colors: the phone\'s own setting', r.ok && /dark colours/.test(r.conditions.line), r.conditions?.line);
check('while something of the phone\'s own was looked for, the page kept out of the way, and nothing of that stays on it', !loud && await pw.evaluate(() => !document.querySelector('[aria-hidden]')), loud);
await run({ action: 'goto', url: `${site}/two` });
r = await run({ action: 'edgeswipe' });
const swiped = r;
// Opening a page: what is said is where Safari is, not where it was sent.
{ me.patience = 800; r = await run({ action: 'goto', url: `${site}/nothing` }); me.patience = 0;
  check('goto: an address that Safari does not go to: said, with where it still is', !r.ok && /still on the page before \(http/.test(r.error), [r.ok, r.error]);
  check('and that Safari had not begun with it', /had not begun to load a new page/.test(r.error), r.error);
  // A slow phone: the new page is on its way, longer than a page is waited for otherwise.
  me.patience = 700; me.link.next = 'on its way'; const t0 = Date.now(); r = await run({ action: 'goto', url: `${site}/late` }); me.link.next = null;
  check('goto: a page that is on its way is waited for longer', r.ok && Date.now() - t0 > 1000 && /\/late$/.test(pw.url()), [r.ok, r.error, Date.now() - t0]);
  await pw.goto('about:blank'); { const ev = me.page.evaluate; let left = 0; me.page.evaluate = async (fn, ...a) => { if (/__bridge_left = 1/.test(String(fn)) && !left++) return 'about:blank'; return ev(fn, ...a); };
    r = await run({ action: 'goto', url: `${site}/two` }); me.page.evaluate = ev;
    check('goto from the empty page of the start: missed by Safari, it is asked again', r.ok && left === 2 && /\/two$/.test(pw.url()), [r.ok, r.error, left]); }
  me.patience = 0; await pw.goto(site);
  const real = me.page.evaluate; let mute = 0;
  me.page.evaluate = async (fn, ...a) => { if (mute > 0) { mute--; throw new Error('no answer'); } return real(fn, ...a); };
  mute = 1; await me.goto(`${site}/late`); const there = pw.url(); me.page.evaluate = real;
  check('goto: with a page before that was slow to answer, the new page is still waited for', /\/late$/.test(there) && /\/late$/.test(me.address), [there, me.address]);
  await pw.goto(site); r = swiped; }
check('back: the swipe from the left edge, and what it did in words', r.ok && /back went to the page before/.test(r.gesture.line), r.gesture || r.error);
// A page still busy arriving when it is looked at: waited for, or said; never a look without its elements and no word of it.
{ const real = me.page.evaluate, before = r; let mute = 0;
  me.page.evaluate = async (...a) => { if (mute > 0) { mute--; throw new Error('no answer'); } return real(...a); };
  mute = 1; r = await run({ action: 'observe' });
  check('observe on a page that is busy for a moment: its elements are there all the same', r.ok && (r.elements || []).length > 0 && r.files.includes('shot.jpg'), [r.error, r.note, (r.elements || []).length]);
  me.patience = 300; mute = 1e9; setTimeout(() => { mute = 0; }, 900); r = await run({ action: 'observe' });
  check('observe on a page that stays busy: said that its elements are missing', r.ok && ((r.elements || []).length > 0 || /elements/.test(r.note || '')), [r.error, r.note, (r.elements || []).length]);
  me.patience = 0; me.page.evaluate = real; r = before; }
// A page that is silent for a while (a busy Mac) has not said that it is another one.
{ await pw.goto(`${site}?one`); await pw.goto(`${site}?two`);
  const real = me.page.evaluate, edge = me.touch.edge; let swipes = 0, mute = 0;
  me.page.evaluate = async (...a) => { if (mute > 0) { mute--; throw new Error('no answer'); } return real(...a); };
  me.touch.edge = async () => { mute = 3; if (++swipes === 2) await pw.goBack(); };   // the first swipe is missed
  r = await run({ action: 'edgeswipe' });
  check('a page silent after a swipe that was missed is not taken for the page before: swiped again', r.ok && swipes === 2 && /\?one$/.test(pw.url()) && /went to the page before/.test(r.gesture?.line) && !r.note, [r.error, swipes, pw.url(), r.gesture?.line, r.note]);
  me.patience = 400; me.touch.edge = async () => { mute = 9; };
  await pw.goto(`${site}?two`);
  r = await run({ action: 'edgeswipe' });
  check('a page that stays silent: what back did is not claimed', !r.ok && /cannot be said/.test(r.error) && !r.gesture, [r.error, r.gesture]);
  me.page.evaluate = real; me.touch.edge = edge; me.patience = 0; }
r = await run({ action: 'hover', ref: 1 });
const r2 = await run({ action: 'clock' });
check('what an iPhone session cannot do is refused in words', !r.ok && /cannot hover/.test(r.error) && !r2.ok && /not something an iPhone session does/.test(r2.error), [r.error, r2.error]);
r = await run({ action: 'evaluate', script: 'document.title' });
const r3 = await run({ action: 'evaluate', script: 'const a = 2; return a + 3' });
check('evaluate: an expression, and lines with a return', r.value === 'Shop' && r3.value === 5, [r.value, r3]);
// Requests held up at the inspector.
me.blocked = 0; me.cfg.blockWrites = true;
const ask = (method) => { calls.length = 0; me.heard('Network.requestIntercepted', { requestId: '7', request: { method, url: 'https://example.org/x' } }); return calls.map((c) => c[0]).join(); };
check('a request that would send something is stopped, one that fetches goes on', ask('POST') === 'Network.interceptRequestWithError' && me.blocked === 1 && ask('GET') === 'Network.interceptContinue', calls);
calls.length = 0; me.heard('Network.requestIntercepted', { requestId: '8', request: { method: 'POST', url: 'https://example.org/order', headers: { Accept: 'text/html,application/xhtml+xml' } } });
check('a form that leads to a new page is answered with "nothing to show", so that the window stays on it', calls[0][0] === 'Network.interceptRequestWithResponse' && calls[0][1].status === 204, calls);
me.stoppedForm = null;
await pw.goto(site);
await pw.evaluate(() => {
  document.body.innerHTML = '<button id="mover" style="position:absolute;top:80px;left:20px;height:44px">Move and press</button>';
  window.hits = [];
  addEventListener('click', (e) => window.hits.push(e.target.id || e.target.tagName));
});
{ const where = me.where.bind(me);   // the page moves just after it was measured
  me.where = async () => { const v = await where(); me.where = where; await pw.evaluate(() => { document.getElementById('mover').style.top = '320px'; }); return v; }; }
r = await run({ action: 'tap', text: 'Move and press' });
check('a target that is still moving is tapped where it comes to rest', r.ok && await pw.evaluate(() => window.hits.join()) === 'mover', [r.error, await pw.evaluate(() => window.hits)]);
await pw.goto(site);
await pw.evaluate(() => {
  document.documentElement.style.marginTop = '32px';
  document.body.innerHTML = '<div style="height:900px"></div><button id="upper" style="display:block;height:44px">Upper</button><div style="height:200px"></div><button id="lower" style="display:block;height:44px">Lower</button><div style="height:900px"></div>';
  window.hits = [];
  addEventListener('click', (e) => window.hits.push(e.target.id || e.target.tagName));
  // iOS 18, once Safari has zoomed in to a field: what is said to be hidden above counts the scrolling again.
  Object.defineProperty(VisualViewport.prototype, 'offsetTop', { configurable: true, get() { return this.pageTop; } });
  scrollTo(0, 700);
});
r = await run({ action: 'tap', text: 'Lower' });
check('a tap lands on its target though iOS counts the scrolling twice, and on a page moved down by a bar', r.ok && await pw.evaluate(() => window.hits.join()) === 'lower', [r.error, await pw.evaluate(() => window.hits)]);
// The page is pushed down by a banner between the last look and the finger.
await pw.goto(site); await pw.evaluate(() => { const b = document.createElement('button'); b.textContent = 'Give now'; b.style.cssText = 'height:60px'; b.onclick = () => { said.textContent = 'gave'; }; window.push = () => { document.body.prepend(b); }; });
{ const real = page.evaluate; let pushed = false;
  page.evaluate = async (fn, arg, ms) => { if (!pushed && fn === sayAt) { pushed = true; await pw.evaluate(() => window.push()); } return real(fn, arg, ms); };
  r = await run({ action: 'tap', text: 'Add to list', until: 'Added' }); page.evaluate = real;
  check('a banner that pushes the page down at the last moment: measured again, and the finger lands on its target', pushed && r.ok && /button "Add to list"/.test(r.tapped), [r.error, r.tapped, await said()]); }
// A guard whose command goes unanswered is not in place: the page stays held, and no step is done on it.
{ let deaf = true; const sent = [];
  const l = { targets: ['slow-1'], dead: new Set(), send: async (m) => { sent.push(m); if (deaf && m === 'Network.setInterceptionEnabled') throw new Error('the page did not answer within 15 s'); if (m === 'Network.addInterception') throw new Error('Intercept for given url already exists'); return {}; }, evaluate: page.evaluate };
  let let_go = null; const going = Promise.resolve(me.heard('arriving', {}, 'slow-1', l)).then((ok) => { let_go = ok; });
  await new Promise((ok) => setTimeout(ok, 500));
  const early = let_go; me.link = l;
  await pw.goto(site); r = await run({ action: 'tap', text: 'Add to list' }); const touched = await said();
  check('a page whose guard is not in place: held, and a step on it is refused before anything is touched', early === null && !r.ok && /Nothing was done: what stops the page from sending/.test(r.error) && touched === 'Nothing yet', [early, r.error, touched]);
  deaf = false; await going;
  r = await run({ action: 'tap', text: 'Add to list', until: 'Added' });
  check('the guard is tried again until it is in place; then the page goes on, and the step is done', let_go === true && r.ok, [let_go, r.error]);
  const old = { targets: ['old-1'], send: async (m) => { if (/ntercept/.test(m)) throw new Error("'" + m + "' was not found"); return {}; }, evaluate: page.evaluate };
  me.link = old; r = await run({ action: 'tap', text: 'Add to list' });
  check('a Safari that cannot hold requests up: no step that could send something, and why', !r.ok && /--allow-writes/.test(r.error), r.error);
  me.link = page; }
me.guarded = 'inspector';
{ const l = { send: async (m) => { if (m === 'Network.setInterceptionEnabled') throw new Error('gone'); return {}; } };
  await me.guard('page-gone', l);
  check('a page that went away while it was arriving does not take the connection setting away', me.guarded === 'inspector', me.guarded); }
// A page that wants a group of windows of its own: when its answer comes, Safari puts a second new page in the place of
// the first. That one takes the answer over, unless its request is held up: then it asks anew, and so on without end.
{ const at = 'https://shop.example/own?a=1', safari = async ({ from = at, to = at, method = 'GET', posted = null, writes = false, bare = false } = {}) => {
    await pw.goto(site); if (!bare) await pw.evaluate(guardScript(true, false)); if (posted) await pw.evaluate((u) => { window.__bridge_posts = [{ f: {}, there: u, at: Date.now() }]; }, posted);
    const was = me.link, cfg = me.cfg; me.cfg = { ...cfg, ...(writes ? { blockWrites: false } : {}) };
    const rules = new Map(), l = { targets: ['front'], dead: new Set(), evaluate: page.evaluate, send: async (m, p, ms, t) => { if (m === 'Network.addInterception') rules.set(t, [...(rules.get(t) || []), p]); if (m === 'Network.interceptContinue') went.push(t); return {}; } }, went = [];
    const held = (t, u) => (rules.get(t) || []).some((x) => (x.isRegex ? new RegExp(x.url).test(u) : u.includes(x.url)));
    me.link = l; let n = 0, asked = 0, after = null, url = from, shown = null;
    for (; n < 12; n++) {
      const t = `new-${n}`; l.next = t;
      if (await me.heard('arriving', { after }, t, l) === false) break;
      const taken = n > 0 && !held(t, url);
      if (!taken) { asked++; me.heard('Network.requestIntercepted', { requestId: '0.7', request: { method, url, headers: { Accept: 'text/html' } } }, t, l); if (!went.includes(t)) break; }
      if (taken) { shown = t; break; }
      if (url !== to) { url = to; me.heard('Network.requestWillBeSent', { requestId: '0.7', redirectResponse: {}, request: { url: to } }, t, l); }
      after = t;
    }
    const open = shown && !held(shown, to), others = shown && held(shown, 'https://shop.example/save') && held(shown, `${to}&bridge-held`) && held(shown, 'https://shop.example/own');
    if (shown) { l.targets = [shown]; l.next = null; await me.heard('target', {}, shown, l); }
    const out = { asked, shown: !!shown, open, others, shut: shown && held(shown, to), stuck: me.stuck };
    me.stuck = null; me.link = was; me.cfg = cfg; return out;
  };
  let o = await safari();
  check('a page with windows of its own (Cross-Origin-Opener-Policy) opens, and its site is asked once', o.asked === 1 && o.shown && !o.stuck, o);
  check('only its own address is let through until it is shown; then nothing is', o.open && o.others && o.shut, o);
  o = await safari({ from: 'https://example.org/old' });
  check('the same after being sent on from another address', o.asked === 1 && o.shown && o.others && o.shut, o);
  o = await safari({ posted: at });
  check('not where the page in front has just sent a form there: every request stays held up, not without end, and it is said', !o.shown && o.asked <= 5 && o.stuck === at, o);
  o = await safari({ bare: true });
  check('nor where the page in front cannot say whether it did', !o.shown && o.asked <= 5 && o.stuck === at, o);
  o = await safari({ method: 'POST' });
  check('a form is stopped at the first request, as ever', !o.shown && o.asked === 1, o);
  o = await safari({ method: 'POST', writes: true });
  check('in a session that may send, a form is sent once and not again', o.shown && o.asked === 1, o);
  me.blocked = 0; me.stoppedForm = null; me.lastBlocked = null; }
{ const seen = []; await pw.route('**/own*', (q) => { seen.push(`${q.request().method()} ${new URL(q.request().url()).search}`); q.fulfill({ body: 'ok' }); });
  await pw.goto(site); await pw.evaluate(guardScript(true, false, `${site}/own`));
  await pw.evaluate(async () => { await fetch('/own'); await fetch('/own', { method: 'POST' }); await fetch(new Request('/own', { method: 'PUT', body: 'x' })); await new Promise((ok) => { const x = new XMLHttpRequest(); x.onloadend = ok; x.open('POST', '/own#a'); x.send('x'); });
    const f = document.createElement('form'); f.method = 'post'; f.action = '/own'; document.body.append(f); f.submit(); });
  await new Promise((ok) => setTimeout(ok, 200));
  check('until then the page itself cannot send anything to that address: it goes where requests are held up, and a form stays', seen.join() === 'GET ,POST ?bridge-held,PUT ?bridge-held,POST ?bridge-held' && pw.url().replace(/\/$/, '') === site && await pw.evaluate(() => window.__bridge_stopped?.count === 1), [seen, pw.url()]);
  await pw.unroute('**/own*'); }
await pw.goto(site); await pw.evaluate(guardScript(true, false));
await pw.evaluate(() => { const f = document.createElement('form'); f.method = 'post'; f.target = '_blank'; f.action = '/away'; f.id = 'away'; f.innerHTML = '<button>Send it away</button>'; f.addEventListener('submit', () => { window.heardIt = true; }); document.body.append(f); });
{ const before = me.blocked; r = await run({ action: 'tap', text: 'Send it away' });
  check('a form that opens a new window is stopped in the page, whose own handling still runs', me.blocked === before + 1 && ctx.pages().length === 1 && r.notSent?.requests === 1 && await pw.evaluate(() => window.heardIt === true), [r.notSent, me.blocked - before, ctx.pages().length]); }
me.state.network = 'offline';
check('with the connection cut, none goes out', ask('GET') === 'Network.interceptRequestWithError', calls);

me.state.network = 'online';
// iOS 18 shows an empty page for a stopped form, and not at once.
{ await pw.goto(site); const ios = phone.ios; phone.ios = '18.6'; const to = `${site}/elsewhere`;
  await pw.route('**/elsewhere', (q) => q.fulfill({ contentType: 'text/html', body: '' }));
  let came = false;
  me.heard('Network.requestIntercepted', { requestId: 'late', request: { method: 'POST', url: to, headers: { Accept: 'text/html' } } });
  const arriving = new Promise((ok) => setTimeout(() => pw.goto(to).then(() => { came = true; }, () => {}).then(ok), 900));
  r = await run({ action: 'wait', ms: 1 });
  await arriving; await new Promise((ok) => setTimeout(ok, 500));
  check('the empty page that comes late after a stopped form is left again, back to the form', came && r.ok && pw.url().replace(/\/$/, '') === site && r.url?.replace(/\/$/, '') === site, [came, pw.url(), r.url]);
  phone.ios = ios; me.stoppedForm = null; }
{ const real = LIMITS.finishSeconds; LIMITS.finishSeconds = 1;
  const way = path.join(shelf, 'late.csv.download'); await fs.mkdir(way, { recursive: true });
  const one = await run({ action: 'wait', ms: 1 }); await fs.rm(way, { recursive: true }); const two = await run({ action: 'wait', ms: 1 }), three = await run({ action: 'wait', ms: 1 });
  LIMITS.finishSeconds = real;
  check('a file Safari gives up on after it was said to be on its way: said, once', one.downloads?.[0].state === 'still downloading' && two.downloads?.[0].state === 'did not arrive' && two.downloads[0].name === 'late.csv' && !three.downloads, [one.downloads, two.downloads, three.downloads]); }

await browser.close(); server.close(); await fs.rm(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
