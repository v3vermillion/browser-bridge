// The Android mode's own logic (android.mjs and its place in session.mjs), without a phone: a stand-in answers the
// same commands the real one gets over its cable, with a local Chromium as "Chrome on the phone". What only the real
// phone can show (its keyboard, its questions, its camera) is checked every week on the emulator (weekly-check.mjs).
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { startLocal } from './session.mjs';
import { Reader, readCodes } from './scan.mjs';
import { Camera } from './camera.mjs';
import { barcodeSvg, readCode } from './barcode.mjs';
import { Android, Stage, readScreen, inFront, buttonFor, resolvePhone } from './android.mjs';

let failed = 0;
const check = (name, ok, more) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || more === undefined ? '' : `: ${typeof more === 'string' ? more : JSON.stringify(more)}`}`.slice(0, 900)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- a page
const PAGE = `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Shop</title><body style="margin:0;font:18px sans-serif">
<h1>Shop</h1><input id=t aria-label="Name" style="font-size:18px"><button id=b onclick="d.showModal()">Open sheet</button><button id=n onclick="fetch('/buy',{method:'POST'}).catch(()=>{});o.textContent='Bought'">Buy</button>
<button id=al onclick="alert('Hello')">Say hello</button><a id=dl href="/list.csv" download>Get list</a><a href="/two">Two</a><p id=o></p><p>Some words to read here.</p><dialog id=d aria-label="Sheet">A sheet<button>ok</button></dialog><div style="height:2500px"></div><p>The end</p>`;
let sent = 0;
const srv = http.createServer((q, r) => {
  if (q.method === 'POST') sent++;
  if (q.url === '/list.csv') { r.setHeader('content-type', 'text/csv'); r.setHeader('content-disposition', 'attachment; filename="list.csv"'); r.end('a,b\n1,2\n'); return; }
  r.setHeader('content-type', 'text/html'); r.end(q.url === '/two' ? '<!doctype html><title>Two</title><h1>Second page</h1>' : PAGE);
}).listen(0);
await new Promise((r) => srv.on('listening', r));
const url = `http://127.0.0.1:${srv.address().port}/`;

// ---- the stand-in phone
const port = 9300 + Math.floor(Math.random() * 500), DPR = 2.625, TOP = 283;
const machine = await chromium.launch({ args: [`--remote-debugging-port=${port}`, '--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const files = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-fake-'));
class FakeAdb {
  constructor() { this.keys = false; this.front = 'chrome'; this.xml = null; this.said = []; this.night = false; this.turned = false; this.kill = null; }
  // Commands come side by side (a picture while another command runs): each waits until the one before has the page.
  side() { return (this.turn = (this.turn || Promise.resolve()).catch(() => {}).then(() => this.reach())); }
  async reach() {
    this.browser ??= await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true });
    const pages = this.browser.contexts()[0].pages(), page = pages[pages.length - 1];
    if (this.of !== page) { this.of = page; this.cdp = await page.context().newCDPSession(page); page.on('dialog', (d) => { this.message = d; }); await this.dress(); }
    return this;
  }
  async dress() {
    await this.cdp.send('Emulation.setDeviceMetricsOverride', { width: this.turned ? 862 : 412, height: this.turned ? 303 : 783, deviceScaleFactor: DPR, mobile: true });
    await this.cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await this.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: this.night ? 'dark' : 'light' }] });
  }
  css(x, y) { return { x: (x - (this.turned ? 136 : 0)) / DPR, y: (y - (this.turned ? 222 : TOP)) / DPR }; }
  async run(args) { if (args[0] === 'pull') await fs.copyFile(path.join(files, 'list.csv'), args[2]); this.said.push(args.join(' ')); return Buffer.from(''); }
  async png() { await this.side(); if (!this.message) this.seen = Buffer.from((await this.cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'); return this.seen; }   // (a page that waits behind a message is not drawn anew here)
  async shell(cmd) {
    this.said.push(cmd);
    const touch = (type, p) => this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
    if (/^dumpsys window InputMethod/.test(cmd)) return this.keys ? 'isOnScreen=true\nisVisible=true\ntouchable region=SkRegion((0,1517,1080,2400))' : 'isVisible=false\ntouchable region=SkRegion()';
    if (/type=navigationBars/.test(cmd)) return this.turned ? 'init=1080x2400 cur=2400x1080 app\nmDisplayCutout=DisplayCutout{insets=Rect(136, 0 - 0, 0) x}\nInsetsSource id=1 type=navigationBars frame=[0,1017][2400,1080] visible=true' : 'init=1080x2400 cur=1080x2400 app\nmDisplayCutout=DisplayCutout{insets=Rect(0, 136 - 0, 0) x}\nInsetsSource id=1 type=navigationBars frame=[0,2337][1080,2400] visible=true';
    if (/^dumpsys window \| grep -m1/.test(cmd)) return `  mCurrentFocus=Window{${this.xml?.window || '31'} u0 ${this.xml && this.xml.app ? this.xml.app : this.front === 'chrome' ? 'com.android.chrome/com.google.android.apps.chrome.Main ChromeTabbedActivity' : 'com.google.android.apps.nexuslauncher/x.NexusLauncherActivity'}}\nV.E...... ........ 0,0-1080,2201 #2 app:id/compositor_view_holder\n${this.xml && !this.xml.app && !this.xml.window ? 'V.E...... ........ 0,0 #1 app:id/modal_dialog_view' : ''}`;
    if (/bridge\.xml$/.test(cmd) && /^cat/.test(cmd)) return this.xml ? this.xml.xml : '<hierarchy><node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.android.chrome" content-desc="" clickable="false" bounds="[0,0][1080,2400]" /></hierarchy>';
    let m;
    if ((m = /^input tap (\d+) (\d+)/.exec(cmd))) {
      await this.side();
      if (this.xml) { await this.xml.press(+m[1], +m[2]); return ''; }
      const p = this.css(+m[1], +m[2]); await touch('touchStart', p); touch('touchEnd').catch(() => {}); await sleep(120);
      this.cdp.send('Runtime.evaluate', { expression: 'document.activeElement && /INPUT/.test(document.activeElement.tagName)', returnByValue: true }).then((r) => { this.keys = r.result.value; }).catch(() => {});
    } else if ((m = /^input swipe (\d+) (\d+) (\d+) (\d+) (\d+)/.exec(cmd))) {
      await this.side(); const a = this.css(+m[1], +m[2]), b = this.css(+m[3], +m[4]); await touch('touchStart', a);
      for (let i = 1; i <= 8; i++) { await touch('touchMove', { x: a.x + (b.x - a.x) * i / 8, y: a.y + (b.y - a.y) * i / 8 }); await sleep(20); } await touch('touchEnd');
    } else if ((m = /^input text '(.*)'$/.exec(cmd))) { await this.side(); await this.cdp.send('Input.insertText', { text: (this.double ? m[1][0] : '') + m[1].replace(/%s/g, ' ') }); this.double = false; } else if (/^input keyevent 67/.test(cmd)) { for (const type of ['keyDown', 'keyUp']) await this.cdp.send('Input.dispatchKeyEvent', { type, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); } else if (/^input keyevent 4$/.test(cmd)) {
      await this.side();
      if (this.keys) this.keys = false; else if (this.xml) await this.xml.press(-1, -1); else { const r = await this.cdp.send('Runtime.evaluate', { expression: '(()=>{const x=document.querySelector("dialog[open]");if(x){x.close();return "closed"}return history.length>2?(history.back(),"back"):"home"})()', returnByValue: true }); if (r.result.value === 'home') this.front = 'home'; }
    } else if (/^input keyevent 3$/.test(cmd)) this.front = 'home'; else if (/^am start|; am start/.test(cmd)) this.front = 'chrome'; else if ((m = /night (yes|no)/.exec(cmd))) { this.night = m[1] === 'yes'; await this.side(); await this.dress(); } else if ((m = /user-rotation lock (\d)/.exec(cmd))) { this.turned = m[1] === '1'; await this.side(); await this.dress(); }
    return '';
  }
}
const adb = new FakeAdb();
await adb.side();
const phone = new Android({ adb, version: '17', settle: 0.2, connect: async () => { const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { noDefaults: true }); return b; } });

let mended = 0; phone.mend = async () => { mended++; await adb.cdp.send('Emulation.clearDeviceMetricsOverride'); await adb.dress(); };   // (here the phone's own screen is itself an emulated one)
// ---- what the phone says of its screen
const node = (o, kids = '') => `<node index="0" text="${o.text || ''}" resource-id="${o.id || ''}" class="${o.cls || 'android.widget.TextView'}" package="${o.app || 'com.android.chrome'}" content-desc="${o.desc || ''}" checkable="false" clickable="${!!o.press}" bounds="${o.box || '[0,0][10,10]'}"${kids ? `>${kids}</node>` : ' />'}`;
const PERMISSION = `<hierarchy rotation="0">${node({ app: 'com.google.android.permissioncontroller', cls: 'android.widget.FrameLayout' }, node({ app: 'com.google.android.permissioncontroller', text: 'Allow &lt;b&gt;Chrome to take pictures?' }) + node({ app: 'com.google.android.permissioncontroller', text: 'While using the app', press: true, cls: 'android.widget.Button', box: '[100,1200][900,1300]' }) + node({ app: 'com.google.android.permissioncontroller', text: 'Don’t allow', press: true, cls: 'android.widget.Button', box: '[100,1500][900,1600]' }))}</hierarchy>`;
let q = inFront(readScreen(PERMISSION));
check('a question of the phone is read with its answers and where they are', q.from === 'the phone' && q.text === 'Allow <b>Chrome to take pictures?' && q.buttons.length === 2 && q.buttons[0].x === 500 && q.buttons[0].y === 1250, q);
check('an answer is found by its first words, whatever apostrophe it has', buttonFor(q, "don't")?.y === 1550 && buttonFor(q, 'while')?.y === 1250 && !buttonFor(q, 'Maybe'));
const bars = node({ id: 'com.android.chrome:id/control_container', cls: 'android.widget.FrameLayout' }, node({ desc: 'Home', press: true })) + node({ cls: 'android.webkit.WebView' }, node({ text: 'Buy', press: true }));
check('the page and Chrome\'s own bars are no question', inFront(readScreen(`<hierarchy>${bars}</hierarchy>`)) === null);
const menu = inFront(readScreen(`<hierarchy>${bars}${node({ cls: 'android.widget.LinearLayout', press: true, box: '[0,100][1080,200]' }, node({ text: 'Open in new tab' }))}</hierarchy>`));
check('an entry of a menu is named by the words inside it', menu?.buttons[0].label === 'Open in new tab' && menu.buttons.length === 1, menu);
check('screens have names or numbers', resolvePhone('mobile').name === 'phone' && resolvePhone('1080x2340@440').density === 440 && (() => { try { resolvePhone('iPhone 15'); return false; } catch (e) { return /small \| large/.test(e.message); } })());

// ---- a session
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-android-'));
let r, seq = 0;
const s = await startLocal({ url, outDir: out, os: 'android', device: 'phone', phone, blockWrites: true });
const run = (c) => s.execute({ seq: ++seq, ...c });
r = await run({ action: 'observe' });
check('a look: elements, the phone\'s picture, the layout check', r.ok && r.elements.length >= 4 && r.files.includes('shot.jpg') && r.layout && !r.stateError, r);
check('the stamp says what is real: Android and Chrome, on an emulated device', /Android 17/.test(r.conditions?.line) && r.conditions.browser.how === 'real' && r.conditions.device.how === 'emulated' && r.conditions.mode === 'android', r.conditions);
const sizeOf = async (f) => { const b = await fs.readFile(path.join(out, String(seq).padStart(4, '0'), f)); for (let i = 2; i < b.length;) { if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } return null; };
const spot = await s.page().evaluate(() => { const q = document.querySelector('#b').getBoundingClientRect(); return [q.width, q.height]; });
r = await run({ action: 'zoom', selector: '#b' });
let z = r.ok && await sizeOf('zoom.jpg');
check('zoom: the place cut out of the phone\'s own picture, at the glass\'s full sharpness', z && Math.abs(z[0] - spot[0] * DPR) < 4 && Math.abs(z[1] - spot[1] * DPR) < 4, r.error || [z, spot]);
const slid = await phone.place({ evaluate: async () => ({ w: 412, h: 862, dpr: DPR, scale: 1, left: 0, top: 0, seen: 862, seenW: 412, y: 0, full: false }) });
check('with Chrome\'s own bar slid away the page begins under the status bar, not above its end', slid.pageTop === 136, slid.pageTop);
r = await run({ action: 'fullpage' });
z = r.ok && await sizeOf('full.jpg');
check('the whole page in one picture, and Chrome is put back on its own screen after it', z && z[1] > 2400 && mended === 1 && await s.page().evaluate(() => innerWidth) === 412, r.error || [z, mended]);
r = await run({ action: 'tap', text: 'Open sheet' });
check('a tap goes through the phone and the page feels it', r.ok && adb.said.some((x) => /^input tap/.test(x)) && await s.page().evaluate(() => d.open), r);
r = await run({ action: 'back' });
check('back closes the open sheet, and says so', r.gesture?.did === 'closed it' && /"Sheet"/.test(r.gesture.line), r.gesture || r);
r = await run({ action: 'type', selector: '#t', value: 'the quick fox' });
check('words are typed key by key into the tapped field, with the keyboard up', r.ok && await s.page().evaluate(() => t.value) === 'the quick fox' && adb.said.includes("input text 'the%squick%sfox'") && r.keyboard?.shown && /letters/.test(r.keyboard.line), r);
adb.double = true; r = await run({ action: 'type', selector: '#t', value: 'Hallo' });
check('a key counted twice is noticed and put right', await s.page().evaluate(() => t.value) === 'Hallo' && /twice/.test(r.typedHow), r);
r = await run({ action: 'type', selector: '#t', value: 'Grüße €5' });
check('characters without a key go in as one piece, and it is said', await s.page().evaluate(() => t.value) === 'Grüße €5' && /one piece/.test(r.typedHow), r);
r = await run({ action: 'back' });
check('back closes the keyboard first', r.gesture?.did === 'closed the keyboard' && r.keyboard?.shown === false, r.gesture || r);
r = await run({ action: 'tap', text: 'Buy' });
check('what the page sends is stopped before it leaves the phone', r.ok && r.blockedWrites === 1 && sent === 0, r);
// A drag whose end has to be brought onto the screen first: the finger goes down where the thing is by then.
await s.page().evaluate(() => { const d = document.createElement('div'); d.id = 'pair'; d.innerHTML = `<p id=thing style="position:absolute;left:40px;top:${scrollY + innerHeight - 120}px;margin:0;width:80px;height:40px;background:#cde">thing</p><p id=place style="position:absolute;left:40px;top:${scrollY + innerHeight + 150}px;margin:0;width:80px;height:40px;background:#edc">place</p>`; document.body.append(d); });
{
  const n = adb.said.length, before = await s.page().evaluate(() => scrollY);
  r = await run({ action: 'drag', from: { selector: '#thing' }, to: { selector: '#place' } });
  const all = adb.said.slice(n).join('; '), down = /motionevent DOWN (\S+) ([\d.]+)/.exec(all), up = /motionevent UP (\S+) ([\d.]+)/.exec(all);
  const is = await s.page().evaluate(() => { const y = (q) => document.querySelector(q).getBoundingClientRect().top; const o = { gap: (y('#place') - y('#thing')) * devicePixelRatio, y: scrollY }; document.getElementById('pair').remove(); return o; });
  check('a drag whose end is below the screen: the finger goes down on the thing where it is once the end is in sight', r.ok && is.y > before && down && up && Math.abs((up[2] - down[2]) - is.gap) < 4, [down?.[0], up?.[0], is, r.error]);
  await s.page().evaluate((y) => scrollTo(0, y), before);
}
const y0 = await s.page().evaluate(() => scrollY); r = await run({ action: 'swipe', direction: 'up' });
check('a swipe scrolls', r.ok && await s.page().evaluate(() => scrollY) > y0 + 100, r);
r = await run({ action: 'scroll', to: 'top' });

// a message of the page stops its script until the phone's button is pressed
const boxed = '[700,1400][900,1500]';
adb.xml = null; s.page().once('dialog', () => { adb.xml = { xml: `<hierarchy>${bars}${node({ press: true, cls: 'android.widget.FrameLayout', box: '[30,1000][1050,1560]' }, node({ text: '127.0.0.1 says' }) + node({ text: 'Hello' }) + node({ text: 'OK', press: true, box: boxed }))}</hierarchy>`, press: async () => { adb.xml = null; await adb.message.accept(); adb.message = null; } }; });   // as a finger does: not through the engine's own connection
r = await run({ action: 'tap', text: 'Say hello' });
check('a message of the page is said with its button and its picture', r.ok && /Hello/.test(r.question?.text) && r.question.buttons[0] === 'OK' && r.files.includes('shot.jpg'), r);
r = await run({ action: 'tap', text: 'Buy' });
check('while it stands, other steps wait and say what to answer', !r.ok && /answer "OK"/.test(r.error) && !!r.question, r);
r = await run({ action: 'answer', text: 'ok' });
check('answering it lets the page go on', r.ok && /"OK"/.test(r.answered) && !r.question && r.url === url, r);
adb.said.length = 0; await run({ action: 'observe' });
check('with nothing in front of the page its whole screen is not read again (two seconds on a phone)', !adb.said.some((x) => /uiautomator/.test(x)), adb.said);
adb.xml = { window: '77', xml: `<hierarchy>${bars}${node({ text: 'Open in new tab', press: true, box: '[120,700][960,830]' })}${node({ text: 'Copy link address', press: true, box: '[120,830][960,960]' })}</hierarchy>`, press: async () => { adb.xml = null; } };
r = await run({ action: 'observe' });
check('a menu in a window of its own is seen, though Chrome\'s own screen looks the same', r.question?.buttons?.join() === 'Open in new tab,Copy link address', r.question || r);
r = await run({ action: 'answer', text: 'Copy link address' });
check('one of its entries is pressed', r.ok && !r.question, r);
adb.xml = { app: 'com.google.android.permissioncontroller/x.GrantPermissionsActivity', xml: PERMISSION, press: async (x, y) => { adb.pressed = [x, y]; adb.xml = null; } };
await s.page().evaluate(() => scrollTo(0, 0));   // how far the swipe rolled differs, and only what is in the window is listed
r = await run({ action: 'observe' });
check('the phone\'s own question is said, and the page can still be read', r.question?.from === 'the phone' && r.elements.length > 3, r.question || r);
r = await run({ action: 'answer', text: 'Perhaps' });
check('an answer that is not there is refused with those that are', !r.ok && /While using the app/.test(r.error), r);
r = await run({ action: 'answer', text: "Don't allow" });
check('the button itself is pressed', r.ok && adb.pressed?.join() === '500,1550', adb.pressed);

r = await run({ action: 'colors', value: 'dark' });
check('dark is the phone\'s own setting', r.ok && r.conditions.colours.value === 'dark' && r.conditions.colours.how === 'real', r);
r = await run({ action: 'orientation', value: 'landscape' });
check('turned on its side', r.ok && r.viewport[0] > r.viewport[1] && /landscape/.test(r.conditions.line), r);
r = await run({ action: 'tap', selector: '#b' });
check('a tap lands where it is meant on a turned phone too', r.ok && !r.note && await s.page().evaluate(() => d.open), r);
await run({ action: 'back' }); await run({ action: 'orientation', value: 'portrait' });
r = await run({ action: 'background' });
check('the home button puts Chrome in the background', r.ok && /background/.test(r.conditions.line), r);
r = await run({ action: 'tap', text: 'Buy' });
check('nothing is tapped while Chrome is in the background', !r.ok && /foreground/.test(r.error), r);
r = await run({ action: 'foreground' });
check('and it comes back', r.ok && !/background/.test(r.conditions.line), r);
r = await run({ action: 'goto', url: `${url}two` });
r = await run({ action: 'back' });
check('back loads the page before', r.gesture?.did === 'went to the page before' && r.url === url, r.gesture || r);
for (const [c, words] of [[{ action: 'hover', text: 'Buy' }, /no mouse/], [{ action: 'signin', name: 'X' }, /not offered on Android/], [{ action: 'type', selector: '#t', secret: 'PW' }, /not offered on Android/], [{ action: 'share' }, /share sheet/], [{ action: 'location', value: 'allow' }, /takes a place/]]) { r = await run(c); check(`${c.action}${c.secret ? ' secret' : ''}: refused in words`, !r.ok && words.test(r.error), r); }
r = await run({ action: 'location', value: '48.8584,2.2945' });
check('a place goes to the phone\'s GPS', r.ok && adb.said.includes('emu geo fix 2.2945 48.8584') && /48\.8584/.test(r.conditions.line), r);
await s.close();
try { await startLocal({ url, outDir: out, os: 'android', device: 'phone', phone, signin: 'X' }); check('a saved sign-in is refused at the start', false); } catch (e) { check('a saved sign-in is refused at the start', /Not offered in Android/.test(e.message), e.message); }

// ---- the barcode reader that stands in for Chrome's (scan.mjs)
{
  const ctx = await machine.newContext();
  await ctx.addInitScript(() => { window.asked = 0; window.finds = []; window.BarcodeDetector = class BarcodeDetector { constructor(o) { if (o && o.formats && !o.formats.length) throw new TypeError('no formats'); } static async getSupportedFormats() { return ['ean_13', 'qr_code']; } async detect(x) { if (!x) throw new TypeError('no picture'); window.asked++; return window.finds; } }; });
  const reader = new Reader(); await reader.install(ctx);
  const p = await ctx.newPage(); await p.goto(url);
  const svg = barcodeSvg(readCode('4006381333931')), src = `data:image/svg+xml;base64,${Buffer.from(typeof svg === 'string' ? svg : svg.svg).toString('base64')}`;
  const got = await p.evaluate(async (from) => {
    const img = new Image(); img.src = from; await img.decode();
    const c = Object.assign(document.createElement('canvas'), { width: 900, height: 700 }), g = c.getContext('2d'); g.fillStyle = '#ccc'; g.fillRect(0, 0, 900, 700); g.drawImage(img, 200, 150);
    const plain = (l) => l.map((x) => [x.format, x.rawValue, x.cornerPoints.length, x.boundingBox instanceof DOMRectReadOnly, Math.round(x.boundingBox.x), Math.round(x.boundingBox.y)]);
    const d = new BarcodeDetector({ formats: ['ean_13'] }), o = {};
    o.class = d instanceof BarcodeDetector; o.formats = await BarcodeDetector.getSupportedFormats();
    o.canvas = plain(await d.detect(c)); o.asked = window.asked;
    o.again = plain(await new BarcodeDetector().detect(await createImageBitmap(c))); o.askedAgain = window.asked;
    o.data = plain(await d.detect(g.getImageData(0, 0, 900, 700))); o.blob = plain(await d.detect(await new Promise((r) => c.toBlob(r))));
    o.other = plain(await new BarcodeDetector({ formats: ['qr_code'] }).detect(c));
    g.fillRect(0, 0, 900, 700); o.empty = plain(await d.detect(c));
    o.wrong = await Promise.resolve().then(() => new BarcodeDetector({ formats: [] })).then(() => 'none', (e) => e.name);
    return o;
  }, src);
  const one = (l) => l.length === 1 && l[0][0] === 'ean_13' && l[0][1] === '4006381333931' && l[0][2] === 4 && l[0][3] && l[0][4] > 200 && l[0][4] < 330 && l[0][5] >= 140;
  check('a code that Chrome\'s own reader misses is read: from a canvas, a bitmap, bare pixels, a file', [got.canvas, got.again, got.data, got.blob].every(one), got);
  check('a kind of code that was not asked for, and an empty picture, give nothing', !got.other.length && !got.empty.length, got);
  check('the page still has Chrome\'s own class, its list of kinds and its errors', got.class && got.formats.join() === 'ean_13,qr_code' && got.wrong === 'TypeError', got);
  check('Chrome\'s own reader is asked first, and no more once it has missed a code', got.asked === 1 && got.askedAgain === 1, got);
  check('the result says what was read and by what, once', /read: ean_13 4006381333931 \(.*stand-in/.test(reader.line() || '') && reader.line() === null && reader.used, reader);
  await p.goto(url);
  check('what Chrome\'s own reader finds is left as it is', await p.evaluate(async () => { window.finds = [{ rawValue: 'its own' }]; return (await new BarcodeDetector().detect(document.createElement('canvas')))[0].rawValue; }) === 'its own');
  await ctx.close();
}

// ---- what the phone's camera is given to see, as the bytes that reach the machine's camera device
{
  const door = path.join(files, 'camera.sock'), SIZE = 1280 * 960 * 2;
  let got = Buffer.alloc(0), frame = null;
  const feed = net.createServer((c) => c.on('data', (d) => { got = Buffer.concat([got, d]); while (got.length >= SIZE) { frame = got.subarray(0, SIZE); got = got.subarray(SIZE); } }));
  await new Promise((ok) => feed.listen(door, ok));
  const cam = new Camera({ phone: true }), stage = new Stage({ to: door }), read = [];
  for (const [barcode, look] of [['4006381333931', {}], ['5901234123457', { tilted: true, far: 0.4 }], ['96385074', { moving: true }]]) {
    await cam.set({ barcode, look });
    if (!stage.page) await stage.open(cam, machine);
    await stage.show(); await sleep(700);
    read.push((await readCodes({ w: 1280, h: 960, pixels: Buffer.from(Array.from({ length: SIZE / 2 }, (_, i) => frame[i * 2])).toString('base64') })).map((f) => f.text).join());
  }
  check('the phone\'s camera sees each barcode it is given, the second and third too', read.join(' ') === '4006381333931 5901234123457 96385074', read);
  await stage.close(); feed.close();
}
await machine.close(); srv.close();
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
