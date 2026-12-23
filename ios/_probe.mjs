// TEMPORARY experiment (removed before review): real touches through Apple's UI-test framework, and the page through the inspector.
import http from 'node:http';
import fs from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { Inspector } from './inspector.mjs';
const T0 = Date.now(), OUT = process.env.OUT || 'out'; fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s]`, ...a.map((x) => typeof x === 'string' ? x : JSON.stringify(x)));
const sh = (c, a, o = {}) => { try { return execFileSync(c, a, { encoding: 'utf8', timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'], ...o }).trim(); } catch (e) { return `!! ${c} ${a.slice(0, 4).join(' ')}: ${(e.stderr || e.message || '').toString().slice(0, 300)}`; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const timed = async (name, f) => { const t = Date.now(); try { const r = await f(); log(name, `${Date.now() - t}ms`, r === undefined ? '' : r); return r; } catch (e) { log(name, `FAILED ${Date.now() - t}ms`, String(e.message).slice(0, 300)); } };
const PAGE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><title>probe</title>
<style>body{font:18px -apple-system;margin:0;padding:20px}button,input,select{font-size:18px;padding:12px;margin:8px 0;display:block}#bar{position:fixed;left:0;right:0;bottom:0;background:#fc6;height:50px}#menu{display:none}</style>
<h1>Probe page</h1><button id=b onclick="say('click button')">Press me</button><a id=a href="/two">Second page</a>
<input id=email type=email placeholder="email"><input id=txt placeholder="text"><input id=num inputmode=numeric placeholder=number><select id=s><option>One<option>Two<option>Three</select><input type=file id=f>
<button id=cam onclick="navigator.mediaDevices?navigator.mediaDevices.getUserMedia({video:true}).then(()=>say('camera ok'),e=>say('camera '+e.name)):say('no mediaDevices')">Camera</button>
<button id=al onclick="alert('hello');say('alert closed')">Alert</button>
<p id=out></p><div style="height:2500px;background:linear-gradient(#eef,#88a)"></div><div id=bar>bar</div>
<script>window.L=[];const say=t=>{L.push([Math.round(performance.now()),t]);out.textContent=t};
for(const t of ['touchstart','touchend','touchcancel','contextmenu','click','focusin','input'])addEventListener(t,e=>{const p=e.changedTouches?e.changedTouches[0]:e;L.push([Math.round(performance.now()),t,e.target.id||e.target.nodeName,p.clientX&&Math.round(p.clientX*10)/10,p.clientY&&Math.round(p.clientY*10)/10,p.screenX,p.screenY])},true)</script>`;
http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end(q.url.startsWith('/two') ? '<meta name=viewport content="width=device-width"><title>two</title><h1>Second</h1>' : PAGE); }).listen(8765);

log(sh('sw_vers', ['-productVersion']), sh('xcodebuild', ['-version']).replace('\n', ' '), sh('sysctl', ['-n', 'hw.ncpu', 'hw.memsize']).replace('\n', ' '));
const list = JSON.parse(sh('xcrun', ['simctl', 'list', '-j', 'devices', 'available']));
for (const [k, v] of Object.entries(list.devices)) if (/iOS/.test(k)) log(k.split('.').pop(), v.map((d) => d.name).join(', '));
const sdk = sh('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version']); log('sdk', sdk);
const rts = Object.keys(list.devices).filter((k) => /iOS-/.test(k) && list.devices[k].some((d) => /iPhone/.test(d.name)));
const rt = rts.find((k) => k.endsWith('iOS-' + sdk.split('.').join('-'))) || rts.find((k) => k.includes('iOS-' + sdk.split('.')[0] + '-')) || rts.at(-1);
const dev = list.devices[rt].find((d) => /^iPhone \d+$/.test(d.name)) || list.devices[rt].find((d) => /iPhone/.test(d.name)), U = dev.udid;
log('device', dev.name, rt);
const boot = timed('boot', async () => { sh('xcrun', ['simctl', 'boot', U]); await new Promise((ok) => spawn('xcrun', ['simctl', 'bootstatus', U, '-b'], { stdio: 'ignore' }).on('close', ok)); });
const build = timed('build WebDriverAgent', () => new Promise((ok, no) => {
  const p = spawn('xcodebuild', ['-project', `${process.env.WDA}/WebDriverAgent.xcodeproj`, '-scheme', 'WebDriverAgentRunner', '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', process.env.DD, 'CODE_SIGNING_ALLOWED=NO', 'COMPILER_INDEX_STORE_ENABLE=NO', 'GCC_TREAT_WARNINGS_AS_ERRORS=0', `ARCHS=${process.arch === 'arm64' ? 'arm64' : 'x86_64'}`, 'build-for-testing']);
  let o = ''; p.stdout.on('data', (d) => (o += d)); p.stderr.on('data', (d) => (o += d)); p.on('close', (c) => (c ? no(new Error(o.slice(-1500))) : ok('built')));
}));
await Promise.all([boot, build]);
const app = `${process.env.DD}/Build/Products/Debug-iphonesimulator/WebDriverAgentRunner-Runner.app`;
log('size', sh('du', ['-sh', app]));
await timed('install', async () => sh('xcrun', ['simctl', 'install', U, app]));
await timed('launch', async () => sh('xcrun', ['simctl', 'launch', U, 'com.facebook.WebDriverAgentRunner.xctrunner'], { env: { ...process.env, SIMCTL_CHILD_USE_PORT: '8100' } }));
const wda = async (m, p, b) => { const r = await fetch('http://127.0.0.1:8100' + p, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b), signal: AbortSignal.timeout(60000) }); const j = await r.json(); if (j.value?.error) throw new Error(`${j.value.error}: ${String(j.value.message).slice(0, 200)}`); return j; };
await timed('touch service up', async () => { for (let i = 0; i < 240; i++) { try { return (await wda('GET', '/status')).value?.ready; } catch { await sleep(500); } } throw new Error('never answered'); });
await timed('open page', async () => sh('xcrun', ['simctl', 'openurl', U, 'http://localhost:8765/']));
const sock = sh('xcrun', ['simctl', 'getenv', U, 'RWI_LISTEN_SOCKET']); log('socket', sock);
const insp = new Inspector(sock, { log });
let page;
await timed('inspector', async () => { await insp.connect(); const t = await insp.waitForTab(40000, (p) => /8765/.test(p.url)); log(t); page = await insp.open(t[0]); });
await timed('evaluate', () => page.evaluate(() => ({ iw: innerWidth, ih: innerHeight, sw: screen.width, sh: screen.height, vv: [visualViewport.width, visualViewport.height, visualViewport.offsetTop], sx: screenX, sy: screenY, ot: outerHeight, dpr: devicePixelRatio, wd: navigator.webdriver, ua: navigator.userAgent })));
let n = 0; const shot = async (name) => { const f = `${OUT}/${String(++n).padStart(2, '0')}-${name}.jpg`; const t = Date.now(); sh('xcrun', ['simctl', 'io', U, 'screenshot', '--type=jpeg', f]); log('shot', f, `${Date.now() - t}ms`); };
await shot('open');
let sid;
await timed('session', async () => { sid = (await wda('POST', '/session', { capabilities: { alwaysMatch: { shouldWaitForQuiescence: false, waitForIdleTimeout: 0 } } })).sessionId; });
const S = () => `/session/${sid}`;
await timed('settings', () => wda('POST', S() + '/appium/settings', { settings: { waitForIdleTimeout: 0, animationCoolOffTimeout: 0, snapshotMaxDepth: 12 } }).then(() => undefined));
await timed('window', async () => (await wda('GET', S() + '/window/rect')).value);
await timed('active app', async () => (await wda('GET', '/wda/activeAppInfo')).value?.bundleId);
const webview = await timed('web view', async () => { const e = (await wda('POST', S() + '/element', { using: 'class name', value: 'XCUIElementTypeWebView' })).value; const id = Object.values(e)[0]; return (await wda('GET', `${S()}/element/${id}/rect`)).value; });
const events = async (since) => page.evaluate((s) => L.slice(s), since);
const count = () => page.evaluate(() => L.length);
const at = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
let top = webview?.y ?? 100;
const fing = (steps) => ({ actions: [{ type: 'pointer', id: 'f', parameters: { pointerType: 'touch' }, actions: steps }] });
const touch = (x, y, hold = 60) => wda('POST', S() + '/actions', fing([{ type: 'pointerMove', duration: 0, x, y }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: hold }, { type: 'pointerUp', button: 0 }])).then(() => undefined);
const swipe = (x1, y1, x2, y2, ms) => wda('POST', S() + '/actions', fing([{ type: 'pointerMove', duration: 0, x: x1, y: y1 }, { type: 'pointerDown', button: 0 }, { type: 'pointerMove', duration: ms, x: x2, y: y2 }, { type: 'pointerUp', button: 0 }])).then(() => undefined);
const tapSel = async (sel, how = touch) => { const p = await at(sel), c = await count(); await timed(`tap ${sel} at ${Math.round(p.x)},${Math.round(p.y + top)}`, () => how(p.x, p.y + top)); await sleep(700); const ev = await timed('  events', () => events(c)).catch(() => null); return ev; };
await tapSel('h1'); const ev = await tapSel('#b');
const ts = ev?.find((e) => e[1] === 'touchstart'); const want = await at('#b').catch(() => null);
if (ts && want) { const d = Math.round(ts[4] - want.y); log('offset of the page on screen was off by', d); top -= d; } else log('NO TOUCH ARRIVED');
await tapSel('#b'); await tapSel('#b', (x, y) => wda('POST', S() + '/wda/tap', { x, y }).then(() => undefined));
await tapSel('#b', (x, y) => touch(x, y, 900)); await shot('after-long-press'); await touch(200, top + 5); await sleep(500);
await tapSel('#txt'); await sleep(800); await shot('keyboard-text');
await timed('viewport with keyboard', () => page.evaluate(() => ({ ih: innerHeight, vv: [visualViewport.height, visualViewport.offsetTop], y: scrollY })));
await timed('type keys', () => wda('POST', S() + '/wda/keys', { value: [...'hello teh World '] }).then(() => undefined)); await sleep(400);
await timed('value', () => page.evaluate(() => txt.value)); await shot('typed');
await timed('keyboard in tree', async () => { const e = (await wda('POST', S() + '/element', { using: 'class name', value: 'XCUIElementTypeKeyboard' })).value; return (await wda('GET', `${S()}/element/${Object.values(e)[0]}/rect`)).value; });
await timed('dismiss keyboard', () => wda('POST', S() + '/wda/keyboard/dismiss', {}).then(() => undefined)); await sleep(600); await shot('dismissed');
await timed('blur', () => page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); })); await sleep(600);
await tapSel('#email'); await sleep(700); await shot('keyboard-email'); await timed('blur', () => page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); })); await sleep(600);
await tapSel('#num'); await sleep(700); await shot('keyboard-number'); await timed('blur', () => page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); })); await sleep(600);
await tapSel('#s'); await sleep(700); await shot('select'); await touch(350, top + 40); await sleep(700);
await tapSel('#f'); await sleep(1000); await shot('file'); await touch(350, top + 40); await sleep(700);
await tapSel('#cam'); await sleep(1500); await shot('camera'); await timed('alert text', async () => (await wda('GET', S() + '/alert/text')).value); await timed('alert buttons', async () => (await wda('GET', S() + '/wda/alert/buttons')).value); await timed('dismiss', () => wda('POST', S() + '/alert/dismiss', {}).then(() => undefined)); await sleep(500);
await tapSel('#al', async (x, y) => { await touch(x, y); }).catch((e) => log('alert blocks the page', e.message)); await shot('alert'); await timed('alert text', async () => (await wda('GET', S() + '/alert/text')).value); await timed('accept', () => wda('POST', S() + '/alert/accept', {}).then(() => undefined)); await sleep(500);
await timed('swipe up', () => swipe(200, 600, 200, 250, 250)); await sleep(1200); await timed('scrolled', () => page.evaluate(() => ({ y: scrollY, ih: innerHeight, vv: visualViewport.height }))); await shot('scrolled');
await timed('web view now', async () => { const e = (await wda('POST', S() + '/element', { using: 'class name', value: 'XCUIElementTypeWebView' })).value; return (await wda('GET', `${S()}/element/${Object.values(e)[0]}/rect`)).value; });
await timed('swipe down', () => swipe(200, 250, 200, 700, 200)); await sleep(1500);
await timed('to top', () => page.evaluate(() => scrollTo(0, 0))); await sleep(500);
await tapSel('#a').catch((e) => log(e.message)); await sleep(1500); await timed('url', () => page.evaluate(() => location.href)); await shot('second');
await timed('edge swipe back', () => swipe(1, 400, 330, 400, 250)); await sleep(1800); await timed('url', () => page.evaluate(() => location.href)); await shot('back');
await timed('dark', async () => sh('xcrun', ['simctl', 'ui', U, 'appearance', 'dark'])); await sleep(500);
await timed('landscape', () => wda('POST', S() + '/orientation', { orientation: 'LANDSCAPE' }).then(() => undefined)); await sleep(1500); await shot('landscape-dark'); await timed('size', () => page.evaluate(() => [innerWidth, innerHeight, matchMedia('(prefers-color-scheme: dark)').matches]));
log('done'); process.exit(0);
