#!/usr/bin/env node
// Self-test for Mac sessions (docs/mac.md): real Safari on a Mac (node selftest-mac.mjs, on GitHub's Macs), and
// anywhere else the same steps against a stand-in: Chromium behind the few WebDriver commands the session uses.
//   SHOW_IMAGES=1 ...   also print a few pictures into the log as base64 (for looking at CI runs)
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { startLocal } from './session.mjs';
import { missing } from './conditions.mjs';
import { MacSafari, chord, resolveWindow } from '../mac/mac.mjs';
import { Driver } from '../mac/driver.mjs';
import { Phone } from '../ios/phone.mjs';

const real = process.platform === 'darwin', tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-selftest-mac-'));
let failed = 0;
const check = (name, ok, detail) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  (${typeof detail === 'string' ? detail : JSON.stringify(detail)})`}`.slice(0, 900)); };
const onlyReal = (name, ok, detail) => (real ? check(name, ok, detail) : console.log(`SKIP  ${name}  (needs a real Mac)`));
const show = async (label, file) => { if (process.env.SHOW_IMAGES) { const b = (await fs.readFile(file).catch(() => Buffer.alloc(0))).toString('base64'); for (let i = 0; i < b.length; i += 60000) console.log(`IMG ${label} ${b.slice(i, i + 60000)}`); console.log(`IMGEND ${label}`); } };

// ---- the pages
const sent = [], head = (t) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${t}</title><style>body{font:16px Arial;margin:0;padding:16px}button,input{font-size:16px;min-height:32px}@media (prefers-color-scheme: dark){body{background:#111;color:#eee}}</style></head><body>`;
const PAGES = {
  '/': `${head('Shop')}<h1>Shop</h1><p id="said">Nothing yet</p>
<button id="add" onclick="setTimeout(()=>said.textContent='Added',300)">Add to list</button> <a href="/two">Second page</a> <a href="/two" target="_blank">In a new tab</a>
<label>Name <input id="name"></label> <label>Password <input id="pw" type="password"></label> <input type="file" id="file" onchange="said.textContent='got '+this.files[0].name+' '+this.files[0].size">
<div id="menu" onmouseenter="this.lastElementChild.hidden=false" onmouseleave="this.lastElementChild.hidden=true"><b>Hover here</b><span hidden> Menu is open</span></div>
<button onclick="said.textContent=confirm('Really remove it?')?'removed':'kept'">Remove</button>
<button id="fetch" onclick="fetch('/post/fetch',{method:'POST',body:'x'}).then(()=>said.textContent='sent',()=>said.textContent='not sent')">Send by fetch</button>
<button id="xhr" onclick="const x=new XMLHttpRequest();x.open('POST','/post/xhr');x.onload=()=>said.textContent='sent';x.onerror=()=>said.textContent='xhr not sent';x.send('x')">Send by request</button>
<form method="post" action="/post/form"><button id="form">Send the form</button></form>
<button id="script" onclick="const f=document.createElement('form');f.method='post';f.action='/post/script';document.body.append(f);f.submit()">Send by script</button>
<a href="/list.csv" download>Get the list</a>
<iframe src="/inner" width="300" height="60" title="same site"></iframe><iframe id="other" width="300" height="60" title="another site"></iframe><script>other.src = location.href.replace('localhost', '127.0.0.1') + 'inner'; window.events=[]; for (const t of ['pointerdown','mouseup','click','wheel','keydown']) addEventListener(t,(e)=>events.push([t,e.isTrusted,e.key||'']),true)</script>
<div style="height:1800px"></div><button id="low" onclick="said.textContent='low'">Far down</button><div style="height:300px"></div></body></html>`,
  '/two': `${head('Two')}<h1>Second</h1><p>Words of the second page</p></body></html>`,
  '/inner': `${head('Inner')}<button onclick="fetch('/post/inner',{method:'POST'}).then(()=>this.textContent='sent',()=>this.textContent='held')">Inner send</button></body></html>`,
  // Sends a form the moment it loads, before anything can be put into the page: only Safari's own rule stops this one.
  '/early': `${head('Early')}<form id="f" method="post" action="/post/early"></form><script>f.submit()</script></body></html>`,
};
const server = http.createServer((q, r) => {
  if (q.method === 'POST') { sent.push(q.url); r.end('ok'); return; }
  if (q.url === '/list.csv') { r.writeHead(200, { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="list.csv"' }).end('a,b\n1,2\n'); return; }
  r.setHeader('content-type', 'text/html'); r.end(PAGES[q.url.split('?')[0]] || PAGES['/two']);
});
await new Promise((ok) => server.listen(0, ok));
const site = `http://localhost:${server.address().port}/`;

// ---- the stand-in: Chromium behind the WebDriver commands that driver.mjs sends
async function standIn() {
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] } : {});
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 950 }, acceptDownloads: true }), pages = new Map(), kept = path.join(tmp, 'Downloads'), EL = 'element-6066-11e4-a52e-4f735466cecf', els = new Map();
  await fs.mkdir(kept, { recursive: true }); await fs.writeFile(path.join(kept, 'old.txt'), 'was there before');
  let n = 0, front = null, frame = null, asks = null, told = () => {};
  const take = (p) => { const h = `w${++n}`; pages.set(h, p); p.on('dialog', (d) => { asks = d; told(); }); p.on('close', () => pages.delete(h)); p.on('download', async (d) => d.saveAs(path.join(kept, d.suggestedFilename()))); return h; };
  ctx.on('page', (p) => { if (![...pages.values()].includes(p)) take(p); });
  const first = await ctx.newPage(); front = [...pages.keys()][0]; void first;
  const page = () => { const p = pages.get(front); if (!p) throw new Error('no such window'); return p; }, at = () => frame || page().mainFrame();
  const NAMES = { '\uE007': 'Enter', '\uE003': 'Backspace', '\uE004': 'Tab', '\uE00C': 'Escape', '\uE015': 'ArrowDown', '\uE008': 'Shift', '\uE03D': 'Meta' };
  const does = async (list) => {
    for (const s of list) for (const a of s.actions) {
      const m = page().mouse, k = page().keyboard;
      if (a.type === 'pointerMove') await m.move(a.x, a.y); else if (a.type === 'pointerDown') await m.down(); else if (a.type === 'pointerUp') await m.up();
      else if (a.type === 'scroll') { await m.move(a.x, a.y); await m.wheel(a.deltaX, a.deltaY); } else if (a.type === 'keyDown') { if (NAMES[a.value]) await k.down(NAMES[a.value]); else await k.type(a.value); } else if (a.type === 'keyUp' && NAMES[a.value]) await k.up(NAMES[a.value]);
    }
  };
  // A message of the page stops what the driver is doing until it is answered; the command itself comes back.
  const unlessAsked = (p) => Promise.race([p, new Promise((ok) => { told = ok; })]);
  const api = http.createServer(async (q, r) => {
    let body = ''; for await (const x of q) body += x;
    const b = body ? JSON.parse(body) : {}, what = `${q.method} ${q.url.replace(/^\/session\/s1/, '')}`;
    const say = (value, status = 200) => { r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ value: value === undefined ? null : value })); };
    try {
      if (asks && /execute/.test(what)) return say({ error: 'unexpected alert open', message: 'unexpected alert open: ' }, 500);
      switch (what) {
        case 'GET /status': return say({ ready: true });
        case 'POST /session': return say({ sessionId: 's1', capabilities: { browserVersion: 'stand-in' } });
        case 'POST /timeouts': case 'POST /webextension': return say(null);
        case 'POST /execute/async': return say(await unlessAsked(at().evaluate((s) => new Promise((done) => new Function(s)(done)), b.script)));
        case 'POST /execute/sync': { const h = await at().evaluateHandle((s) => new Function(s)(), b.script), out = []; for (const p of (await h.getProperties()).values()) { const id = `e${els.size}`; els.set(id, p.asElement()); out.push({ [EL]: id }); } return say(out); }
        case 'POST /frame': frame = b.id ? await els.get(b.id[EL]).contentFrame() : null; return say(null);
        case 'POST /frame/parent': frame = frame?.parentFrame() || null; if (frame && !frame.parentFrame()) frame = null; return say(null);
        case 'POST /actions': await unlessAsked(does(b.actions)); return say(null);
        case 'POST /url': page().goto(b.url).catch(() => {}); return say(null);
        case 'POST /refresh': await page().reload(); return say(null);
        case 'POST /back': await page().goBack(); return say(null);
        case 'GET /window': return say(front);
        case 'GET /window/handles': return say([...pages.keys()]);
        case 'POST /window': front = b.handle; frame = null; return say(null);
        case 'POST /window/new': { const p = await ctx.newPage(); return say({ handle: [...pages].find(([, x]) => x === p)[0] }); }
        case 'DELETE /window': await page().close(); return say([...pages.keys()]);
        case 'POST /window/rect': await page().setViewportSize({ width: b.width, height: b.height - 60 }); return say(b);
        case 'POST /window/maximize': await page().setViewportSize({ width: 1920, height: 950 }); return say(null);
        case 'GET /screenshot': if (asks) throw new Error('asked for a picture with a message open: the real driver never answers again after that'); return say((await page().screenshot()).toString('base64'));
        case 'GET /alert/text': return asks ? say(asks.message()) : say({ error: 'no such alert', message: '' }, 404);
        case 'POST /alert/accept': { const a = asks; asks = null; await a.accept(); return say(null); }
        case 'POST /alert/dismiss': { const a = asks; asks = null; await a.dismiss(); return say(null); }
        default: return say({ error: 'unknown command', message: `not in the stand-in: ${what}` }, 404);
      }
    } catch (e) { return say({ error: 'unknown error', message: String(e.message || e).split('\n')[0] }, 500); }
  });
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  const driver = new Driver(`http://127.0.0.1:${api.address().port}`), got = await driver.ask('POST', '/session', {}); driver.at = `/session/${got.sessionId}`; driver.is = got.capabilities;
  const all = (o) => Promise.all([...pages.values()].map((p) => p.emulateMedia(o)));
  const host = { screen: async () => {}, dark: (on) => all({ colorScheme: on ? 'dark' : 'light' }), bars: async () => {}, motion: (on) => all({ reducedMotion: on ? 'reduce' : 'no-preference' }), pictureWith: (page, x, y, f) => fs.writeFile(f, page), picture: async (f) => { if (asks) await fs.writeFile(f, 'the whole screen, with the message'); else await page().screenshot({ path: f, type: 'jpeg' }); }, downloads: () => kept };
  return { ready: { driver, host, macos: 'stand-in', laps: [], notes: [], t0: Date.now() }, stop: async () => { api.close(); await browser.close(); } };
}

// ---- small parts
check('keys by name, with others held', chord('Shift+Tab').held.length === 1 && chord('Cmd+a').key === 'a' && chord('+').key === '+' && (() => { try { chord('Hyper+x'); } catch { return true; } return false; })());
check('window sizes: names and WxH; one that does not fit is refused', resolveWindow('macbook').width === 1470 && resolveWindow('1280x800').width === 1280 && (() => { try { resolveWindow('4000x3000'); } catch { return true; } return false; })());

// ---- a session
const files = path.join(tmp, 'sent'), out = path.join(tmp, 'out'); await fs.mkdir(files); await fs.writeFile(path.join(files, 'list.csv'), 'a,b\n1,2\n');
const t0 = Date.now(), stand = real ? null : await standIn();
if (stand) Phone.prototype.picture = async function (file, { from }) { if (from) await fs.writeFile(file, from); else await this.shot(file); };   // sips is the Mac's
const s = await startLocal({ url: site, outDir: out, filesDir: files, os: 'mac', device: 'desktop', phone: stand?.ready });
let seq = 0;
const run = (c) => s.execute({ ...c, seq: ++seq }), said = () => s.page().evaluate(() => document.getElementById('said').textContent), dirOf = (k) => path.join(out, String(k).padStart(4, '0'));
try {
  let r = await run({ action: 'observe' });
  console.log(`      started in ${Math.round((Date.now() - t0) / 1000)} s (${r.startedIn}); ${r.note || 'no notes'}\n      ${r.conditions?.line}`);
  await show('observe', path.join(dirOf(seq), 'marks.jpg'));
  check('observe: the numbered elements, the page and one with the numbers on it', r.ok && r.elements.some((e) => e.name === 'Add to list') && r.files.join() === 'shot.jpg,marks.jpg', [r.error, r.files]);
  check('the stamp is complete, and says what it is', !missing(r.conditions).length && r.conditions.mode === 'mac' && /macOS .* \| Safari .*desktop window.*pixel ratio 1.*mouse and keys|macOS/.test(r.conditions.line), r.conditions);
  onlyReal('everything on the stamp is real: macOS, Safari, the window', /macOS \d+\.\d+ ?.*Safari \d+/.test(r.conditions.line) && r.conditions.os.how === 'real' && r.layoutViewport[0] === 1920, [r.conditions.line, r.layoutViewport]);
  onlyReal('at the start scroll bars take no space, as on a MacBook', !r.scrollbarWidth, r.scrollbarWidth);
  check('the layout check comes with the look, for a mouse', !!r.layout && /a mouse/.test(r.layout.checked), r.layout || r.layoutError);
  const add = r.elements.find((e) => e.name === 'Add to list').ref;
  r = await run({ action: 'click', ref: add, until: 'Added' });
  check('click by number, and "until" waits for what it leads to', r.ok && r.until.met && /button "Add to list"/.test(r.tapped), r);
  check('the page takes it for a person\'s: every event is trusted', await s.page().evaluate(() => ['pointerdown', 'mouseup', 'click'].every((t) => events.some((e) => e[0] === t && e[1]))), await s.page().evaluate(() => events));
  r = await run({ action: 'click', text: 'Far down' });
  check('click by words further down: brought into view, then clicked', r.ok && await said() === 'low' && r.scrollY > 300, [r.error, await said()]);
  r = await run({ action: 'scroll', to: 'top' }); r = await run({ action: 'scroll', dy: 400 });
  check('scroll: the wheel moves the page', r.ok && r.scrollY > 200 && await s.page().evaluate(() => events.some((e) => e[0] === 'wheel' && e[1])), [r.scrollY, r.error]);
  await run({ action: 'scroll', to: 'top' });
  r = await run({ action: 'hover', text: 'Hover here', until: 'Menu is open' });
  check('hover: what opens under the mouse is there', r.ok && r.until.met, r.error);
  r = await run({ action: 'type', selector: '#name', value: 'Ada' }); r = await run({ action: 'type', selector: '#name', value: 'Grace é' });
  check('type: what was there is replaced', r.ok && await s.page().evaluate(() => document.getElementById('name').value) === 'Grace é', [r.error, r.typedAs]);
  r = await run({ action: 'press', key: 'Shift+Tab' });
  check('press: a key with another held', r.ok && await s.page().evaluate(() => events.some((e) => e[0] === 'keydown' && e[2] === 'Tab')), [r.error, await s.page().evaluate(() => [events.slice(-6), document.activeElement.id])]);
  r = await run({ action: 'type', selector: '#pw', value: 'hunter2' });
  check('a password field takes no plain text', !r.ok && /password/.test(r.error), r.error);
  r = await run({ action: 'click', text: 'Remove' });
  check('a message of the page is seen, with its text; the picture is the whole screen, and that is said', /Really remove it/.test(r.question?.text || '') && /behind it is left empty/.test(r.note || ''), [r.question, r.note, r.error]);
  await show('message', path.join(dirOf(seq), 'shot.jpg'));
  r = await run({ action: 'click', text: 'Add to list' });
  check('nothing else is done before it is answered', !r.ok && /Answer it first/.test(r.error), r.error);
  r = await run({ action: 'answer', text: 'Cancel' });
  if (r.error || r.question) console.log('      ', r.error, r.question);
  check('its answer closes it and the page goes on', r.ok && !r.question && await said() === 'kept', [r.error, await said()]);

  // ---- nothing is sent
  r = await run({ action: 'click', text: 'Send by fetch' });
  check('a request by fetch is stopped, and said', await said() === 'not sent' && r.blockedWrites === 1 && /before it left the Mac/.test(r.notSent?.note), [await said(), r.blockedWrites, r.notSent]);
  r = await run({ action: 'click', text: 'Send by request' });
  check('...by XMLHttpRequest too', await said() === 'xhr not sent' && r.blockedWrites === 2, [await said(), r.blockedWrites]);
  r = await run({ action: 'click', text: 'Send the form' });
  check('...a form too, and the page stays', r.url === site && r.blockedWrites === 3, [r.url, r.blockedWrites]);
  r = await run({ action: 'click', text: 'Send by script' });
  check('...a form sent by script too', r.url === site && r.blockedWrites === 4, [r.url, r.blockedWrites]);
  const boxes = await s.page().evaluate(() => [...document.querySelectorAll('iframe')].map((f) => { f.scrollIntoView({ block: 'center' }); const b = f.getBoundingClientRect(); return [b.x + 60, b.y + 32]; }));
  for (const [x, y] of boxes) r = await run({ action: 'click', x, y });
  check('...and those made in frames, of the same site and of another', !r.note, r.note);
  check('nothing at all reached the server', !sent.length, sent);
  if (real) {
    r = await run({ action: 'goto', url: `${site}early` });
    check('a form sent the moment a page loads is refused by Safari itself', !sent.length, [sent, r.url, r.note, r.error]);
    check('...and said', /as soon as it opened/.test(r.note || '') && r.url === site, [r.url, r.note]);
    console.log(`      then: ${r.url} | ${r.note || r.error || ''} | stopped so far ${r.blockedWrites}`);
  }

  // ---- moving about
  await run({ action: 'goto', url: site });
  r = await run({ action: 'click', text: 'Second page' });
  check('a link leads to the next page', r.ok && /\/two$/.test(r.url), r.url || r.error);
  r = await run({ action: 'back' });
  check('back goes to the page before', r.url === site && r.gesture?.did === 'went to the page before', r.gesture || r.error);
  r = await run({ action: 'click', text: 'In a new tab' });
  check('a new tab is followed, and said', /\/two$/.test(r.url || '') && /tab 2/.test(r.note || ''), [r.url, r.note, r.error]);
  r = await run({ action: 'tab' });
  check('tabs lists them', r.tabs?.open === 2 && r.tabs.list[1].front && r.tabs.list[0].title === 'Shop', r.tabs || r.error);
  r = await run({ action: 'tab', value: 'close' });
  check('a tab is closed, and the first is in front again', r.ok && r.url === site, [r.url, r.note, r.error]);
  r = await run({ action: 'upload', files: ['files/list.csv'] });
  check('upload: the page gets the file', r.ok && await said() === 'got list.csv 8', [r.error, await said()]);
  r = await run({ action: 'download', text: 'Get the list' });
  check('download: the file comes back, and only that one', r.ok && r.downloads?.length === 1 && r.downloads[0].bytes === 8, r.downloads || r.error);
  r = await run({ action: 'zoom', selector: '#add' });
  check('zoom: a close picture', r.ok && r.files.includes('zoom.jpg'), r.error);
  r = await run({ action: 'tour', max: 3 });
  check('tour: screen by screen', r.ok && r.tour.screens > 1, r.error || r.tour);

  // ---- the Mac's own settings
  r = await run({ action: 'colors', value: 'dark' });
  check('dark: the Mac\'s own appearance reaches the page', r.ok && /dark now/.test(r.live.said[0]) && /dark colours/.test(r.conditions.line), r.live || r.error);
  await run({ action: 'scroll', to: 'top' });
  r = await run({ action: 'screen' }); await show('screen', path.join(dirOf(seq), 'screen.jpg'));
  check('the whole screen, with Safari\'s own bar', r.ok && (await fs.stat(path.join(dirOf(seq), 'screen.jpg'))).size > 5000, r.error);
  await run({ action: 'colors', value: 'light' });
  r = await run({ action: 'motion', value: 'reduced' });
  check('less motion reaches the page, and is on the stamp', r.ok && /reduced/.test(JSON.stringify(r.conditions.motion)), r.error || r.conditions);
  await run({ action: 'motion', value: 'normal' });
  r = await run({ action: 'scrollbars', value: 'always' });
  onlyReal('scroll bars always shown take space beside the page', r.ok && r.scrollbarWidth >= 12, [r.error, r.scrollbarWidth]);
  r = await run({ action: 'scrollbars', value: 'automatic' });
  onlyReal('...and none when they show only while scrolling', r.ok && !r.scrollbarWidth, [r.error, r.scrollbarWidth]);
  r = await run({ action: 'device', name: 'macbook' });
  check('a smaller window: the page is as wide as it, and the stamp says so', r.ok && r.layoutViewport[0] === 1470 && /macbook window \(approximate\)/.test(r.conditions.line), [r.error, r.layoutViewport]);
  await show('macbook', path.join(dirOf(seq), 'shot.jpg'));
  r = await run({ action: 'pinch', direction: 'out' });
  check('what a Mac has not is said, with a way on', !r.ok && /no touch screen/.test(r.error), r.error);
  const before = r.blockedWrites;
  r = await run({ action: 'goto', url: 'http://localhost:9/' });
  onlyReal('an address that does not answer: said, in Safari\'s words, and not taken for a stopped form', /could not open.*says: "Safari/.test(r.note || '') && r.blockedWrites === before, [r.note, r.error, before, r.blockedWrites]);
} catch (e) { failed++; console.log(`FAIL  the test itself stopped: ${e.stack}`); }
await s.close(); await stand?.stop(); server.close();
console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
setTimeout(() => process.exit(failed ? 1 : 0), 200);
