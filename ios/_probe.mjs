// TEMPORARY experiment 2 (removed before review)
import http from 'node:http'; import fs from 'node:fs'; import { Inspector } from './inspector.mjs'; import { Phone, sh } from './phone.mjs'; import { Touch, RUNNER } from './touch.mjs'; import { sleep } from './wait.mjs';
const T0 = Date.now(), OUT = 'out';
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)));
const timed = async (name, f) => { const t = Date.now(); try { const r = await f(); log(name, `${Date.now() - t}ms`, r === undefined ? '' : r); return r; } catch (e) { log(name, `FAILED ${Date.now() - t}ms`, String(e.message).slice(0, 300)); } };
const PAGE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><title>probe</title>
<style>body{font:18px -apple-system;margin:0;padding:20px;overflow-x:hidden}button,input,select{font-size:18px;padding:12px;margin:6px 0;display:block;max-width:300px}#bar{position:fixed;left:0;right:0;bottom:0;background:#fc6;height:50px}</style>
<h1>Probe page</h1><button id=b onclick="say('click button')">Press me</button><a id=a href="/two">Second page</a>
<input id=email type=email placeholder="email"><input id=num inputmode=numeric placeholder=number><select id=s><option>One<option>Two<option>Three</select><input type=file id=f onchange="say('file '+this.files[0].name+' '+this.files[0].size)">
<button id=cam onclick="navigator.mediaDevices?navigator.mediaDevices.getUserMedia({video:true}).then(()=>say('camera ok'),e=>say('camera '+e.name)):say('no mediaDevices')">Camera</button><button id=loc onclick="navigator.geolocation.getCurrentPosition(p=>say('loc '+p.coords.latitude),e=>say('loc '+e.message))">Where</button>
<button id=al onclick="alert('hello');say('alert closed')">Alert</button><button id=cf onclick="say('confirm '+confirm('sure?'))">Confirm</button><a id=dl href="/file.csv" download="file.csv">Get file</a><button id=sh onclick="navigator.share({title:'x',url:location.href}).then(()=>say('shared'),e=>say('share '+e.name))">Share it</button>
<p id=out></p><div style="height:2500px;background:linear-gradient(#eef,#88a)"></div><div id=bar>bar</div>
<script>window.L=[];const say=t=>{L.push(t);out.textContent=t};for(const t of ['touchstart','click'])addEventListener(t,e=>{const p=e.changedTouches?e.changedTouches[0]:e;L.push([t,e.target.id||e.target.nodeName,Math.round(p.clientX),Math.round(p.clientY)])},true)</script>`;
http.createServer((q, r) => { if (q.url.startsWith('/file')) { r.setHeader('content-type', 'text/csv'); r.setHeader('content-disposition', 'attachment; filename="file.csv"'); return r.end('a,b\n1,2\n'); } r.setHeader('content-type', 'text/html'); r.end(q.url.startsWith('/two') ? '<meta name=viewport content="width=device-width"><title>two</title><h1>Second</h1>' : PAGE); }).listen(8765);
const ph = await timed('pick', () => Phone.pick({ device: process.env.DEVICE || 'iphone' })); log(ph);
await timed('boot', () => ph.boot());
await timed('status bar', () => ph.statusBar());
await timed('install', () => ph.run(['install', ph.udid, process.env.APP], { timeout: 240000 }));
const t = new Touch();
const open = timed('open page', () => ph.open('http://localhost:8765/'));
await timed('launch', () => ph.run(['launch', ph.udid, RUNNER], { env: { SIMCTL_CHILD_USE_PORT: '8100' } }));
await timed('touch ready', () => t.ready()); await open;
await timed('safari front', () => t.safari().then(() => undefined));
let insp, page;
await timed('inspector', async () => { insp = new Inspector(await ph.inspectorSocket(), { log }); await insp.connect(); const tb = await insp.waitForTab(60000, (p) => /8765/.test(p.url)); page = await insp.open(tb[0]); });
let n = 0; const shot = async (name) => { const f = `${OUT}/${String(++n).padStart(2, '0')}-${name}.jpg`; const a = Date.now(); await ph.shot(f).catch((e) => log(e.message)); log('shot', f, `${Date.now() - a}ms`); };
await shot('open');
await timed('touch-service picture', async () => { const b = await t.picture(); fs.writeFileSync(`${OUT}/00-wda.png`, b); return b.length; });
await timed('tips', async () => { for (const b of await t.find("type == 'XCUIElementTypeButton' AND (label == 'Close' OR label == 'close' OR label CONTAINS[c] 'dismiss')")) { log('tip button', b); await t.tap(b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2); } });
const calibrate = async (why) => timed('calibrate ' + why, async () => {
  const v = await page.evaluate(() => { const d = document.createElement('div'); d.id = '__m'; d.setAttribute('role', 'img'); d.setAttribute('aria-label', 'bridge corner'); const q = visualViewport; d.style.cssText = `position:absolute;left:${q.pageLeft}px;top:${q.pageTop}px;width:40px;height:40px;z-index:2147483647;background:rgba(1,2,3,.01)`; document.documentElement.appendChild(d); return [q.width, q.height, q.offsetTop, q.scale, innerWidth, innerHeight, scrollY]; });
  await sleep(150); const m = await t.find("label == 'bridge corner'"); await page.evaluate(() => { document.getElementById('__m').remove(); }); return { v, m };
});
let c = await calibrate('first'); let top = c?.m?.[0]?.rect.y ?? 60, left = c?.m?.[0]?.rect.x ?? 0;
const at = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(), v = visualViewport; return { x: (r.left + r.width / 2 - v.offsetLeft) * v.scale, y: (r.top + r.height / 2 - v.offsetTop) * v.scale, s: v.scale, want: [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)] }; }, sel);
const last = () => page.evaluate(() => L.splice(0));
const tap = async (sel) => { const p = await at(sel); await t.tap(p.x + left, p.y + top); await sleep(600); };
const seen = async (name) => timed('  page says ' + name, last);
await tap('#b'); await seen('#b');
await tap('#al'); await shot('alert'); await timed('page while alert is up', () => page.evaluate(() => 1, null, 1500));
await timed('question', () => t.question()); await timed('buttons', async () => (await t.find("type == 'XCUIElementTypeButton'", 30)).map((b) => [b.label, b.rect]));
fs.writeFileSync(`${OUT}/tree-alert.xml`, String((await t.ask('GET', t.s('/source'), null, 60000).catch((e) => ({ value: e.message }))).value));
await timed('close alert', async () => { const b = (await t.find("type == 'XCUIElementTypeButton' AND (label == 'Close' OR label == 'OK')")).pop(); await t.tap(b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2); }); await sleep(600); await seen('alert');
await tap('#cf'); await shot('confirm'); await timed('buttons', async () => (await t.find("type == 'XCUIElementTypeButton'", 30)).map((b) => b.label)); await timed('ok', async () => { const b = (await t.find("type == 'XCUIElementTypeButton' AND label == 'OK'")).pop(); await t.tap(b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2); }); await sleep(600); await seen('confirm');
for (const who of ['#cam', '#loc']) { await tap(who); await sleep(1500); await shot('ask' + who.slice(1)); for (let i = 0; i < 3; i++) { const q = await timed('question', () => t.question()); if (!q) break; const b = q.buttons.find((x) => /^Allow/.test(x)) || q.buttons.at(-1); await timed(`press ${b}`, () => t.press(b).then(() => undefined)); await sleep(1500); } await seen(who); await shot('after' + who.slice(1)); }
await tap('#email'); await sleep(700); await shot('kb-email'); await timed('keys', () => t.keys('a.b@c.org').then(() => undefined)); await timed('value', () => page.evaluate(() => [email.value, visualViewport.height, visualViewport.offsetTop, visualViewport.scale, innerHeight, scrollY]));
await calibrate('keyboard'); await timed('keyboard rect', async () => (await t.find("type == 'XCUIElementTypeKeyboard'")).map((k) => k.rect)); await timed('done button', async () => (await t.find("type == 'XCUIElementTypeButton' AND label IN {'Done','selected','Hide keyboard'}")));
await timed('return', () => t.keys('\n').then(() => undefined)); await sleep(500); await timed('blur', () => page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); })); await sleep(600);
await tap('#num'); await sleep(700); await shot('kb-num'); await timed('blur', () => page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); })); await sleep(600);
await tap('#s'); await sleep(700); await shot('select'); await timed('menu', async () => (await t.find("type IN {'XCUIElementTypeButton','XCUIElementTypeMenuItem','XCUIElementTypePickerWheel'}", 30)).map((b) => b.label)); await timed('choose Two', async () => { const b = (await t.find("label == 'Two'"))[0]; await t.tap(b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2); }); await sleep(600); await timed('select value', () => page.evaluate(() => s.value));
await timed('files folder', async () => { const d = await ph.filesFolder(); fs.writeFileSync(d + '/note.txt', 'hello file'); return d.replace(/[0-9A-F-]{36}/g, '…'); });
await tap('#f'); await sleep(900); await shot('file-menu'); await timed('choose file', async () => { const b = (await t.find("label IN {'Choose File','Choose Files','Browse'}"))[0]; await t.tap(b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2); }); await sleep(4000); await shot('files-app');
await timed('picker', async () => (await t.find("type IN {'XCUIElementTypeButton','XCUIElementTypeCell','XCUIElementTypeStaticText'}", 40)).map((b) => b.label)); await timed('pick note', async () => { const b = (await t.find("label CONTAINS 'note'"))[0]; await t.tap(b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2); }); await sleep(1500); await shot('file-chosen'); await timed('page', () => page.evaluate(() => [out.textContent, f.files.length], null, 4000));
await timed('to top', () => page.evaluate(() => scrollTo(0, 0), null, 4000));
await tap('#dl').catch((e) => log(e.message)); await sleep(1500); await shot('download'); await timed('download button', async () => { const b = (await t.find("label == 'Download'"))[0]; log(b || 'none'); if (b) await t.tap(b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2); }); await sleep(2500); await timed('downloads', async () => sh('find', [await ph.filesFolder(), '-type', 'f'])); await shot('downloaded');
await tap('#sh').catch((e) => log(e.message)); await sleep(1800); await shot('share'); await timed('close share', async () => { const b = (await t.find("label == 'Close'"))[0]; if (b) await t.tap(b.rect.x + b.rect.width / 2, b.rect.y + b.rect.height / 2); }); await sleep(900); await seen('share');
await timed('swipe', () => t.swipe(200, 600, 200, 250).then(() => undefined)); await sleep(1300); await shot('scrolled'); c = await calibrate('scrolled');
await timed('swipe back down', () => t.swipe(200, 300, 200, 700).then(() => undefined)); await sleep(1200); await timed('top', () => page.evaluate(() => scrollTo(0, 0))); await sleep(400);
await timed('pinch', () => t.pinch(200, 300, 2.5).then(() => undefined)); await sleep(700); await timed('scale', () => page.evaluate(() => [visualViewport.scale, visualViewport.offsetTop])); await calibrate('pinched'); await tap('#b'); await seen('#b pinched'); await timed('pinch in', () => t.pinch(200, 300, 0.2).then(() => undefined)); await sleep(700);
await timed('landscape', () => t.turn(true).then(() => undefined)); await sleep(1500); c = await calibrate('landscape'); if (c?.m?.[0]) { const T = top, F = left; top = c.m[0].rect.y; left = c.m[0].rect.x; await tap('#b'); await seen('#b landscape'); top = T; left = F; } await shot('landscape'); await timed('portrait', () => t.turn(false).then(() => undefined)); await sleep(1200);
await timed('dark', () => ph.colours(true)); await timed('text', () => ph.textSize('accessibility-large')); await sleep(800); await shot('dark-large'); await timed('state', () => page.evaluate(() => [matchMedia('(prefers-color-scheme: dark)').matches, scrollTo(0, 0)]));
await tap('#a'); await sleep(1500); await timed('url', () => page.evaluate(() => location.href)); await timed('edge swipe', () => t.swipe(1, 400, 330, 400).then(() => undefined)); await sleep(1500); await timed('url', () => page.evaluate(() => location.href));
await timed('home', () => t.home().then(() => undefined)); await sleep(1500); await shot('home'); await timed('safari', () => t.safari().then(() => undefined)); await sleep(1000); await timed('visible', () => page.evaluate(() => document.visibilityState)); await timed('listing', async () => insp.tabs());
log('done'); process.exit(0);
