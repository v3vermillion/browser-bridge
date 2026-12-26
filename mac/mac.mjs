// A live session in real Safari on a Mac (docs/mac.md): the same steps as every other session, done with the mouse,
// the wheel and the keys in a real Safari window on GitHub's Mac.
//
// It is the iPhone session (ios/iphone.mjs) with other hands: which thing a step means, the numbered elements, the
// layout check, pictures, files, "until" and the results are that one's. Here is only what differs: Safari's own driver
// (driver.mjs) for touch.mjs and the inspector, a window for a phone, the Mac's settings (mac-host.py), and what keeps
// a page from sending (guard.mjs).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { registerMode, stamp, setting, setCondition, REAL, APPROXIMATE } from '../engine/conditions.mjs';
import * as gestures from '../engine/gestures.mjs';
import { IPhone } from '../ios/iphone.mjs';
import { Phone } from '../ios/phone.mjs';
import { sleep } from '../ios/wait.mjs';
import { Driver } from './driver.mjs';
import { guardPage } from './guard.mjs';

const run = promisify(execFile), HERE = path.dirname(fileURLToPath(import.meta.url));
const line1 = (e) => String((e && e.message) || e).split('\n')[0];
const add = (res, text) => { res.note = [res.note, text].filter(Boolean).join('; '); };

// The window of Safari, in points (outer size, with Safari's own bar). The screen is 1920x1080 for all of them.
export const WINDOWS = {
  desktop: { name: 'desktop', words: 'the whole of a 1920x1080 screen' },
  macbook: { name: 'macbook', width: 1470, height: 860, words: '1470x860, about what a 13-inch MacBook leaves for a window between its menu bar and its Dock' },
  small: { name: 'small', width: 1024, height: 700, words: '1024x700, a small window beside others' },
};
export function resolveWindow(asked) {
  const n = String(asked || 'desktop').toLowerCase().replace(/^(maximized|max|laptop)$/, (x) => (x === 'laptop' ? 'macbook' : 'desktop'));
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(n);
  if (WINDOWS[n]) return WINDOWS[n];
  if (m && m[1] >= 575 && m[1] <= 1920 && m[2] >= 300 && m[2] <= 1055) return { name: n, width: +m[1], height: +m[2], words: `${n}` };
  throw new Error(`A Mac's Safari window is ${Object.keys(WINDOWS).join(' | ')}, or a size from 575x300 to 1920x1055 such as 1280x800. Got "${asked}".`);
}
registerMode('mac', { label: 'Real Safari on a Mac', devices: WINDOWS, resolve: resolveWindow });

const NO_FINGER = 'a Mac has no touch screen: use click, scroll, drag, or an iPhone session (--os ios)';
export const CANNOT = {
  longpress: NO_FINGER, pinch: NO_FINGER, pull: NO_FINGER, edgeswipe: `${NO_FINGER}; back goes back`,
  keyboard: 'a Mac has no on-screen keyboard; that is checked in an iPhone or Android session',
  orientation: 'a Mac is not turned; use device with a window size (device 1024x700)',
  textsize: 'Safari on a Mac has no text size of the system that pages follow',
  network: 'Safari\'s driver cannot change the connection; use Chromium, or an iPhone session (--os ios)',
  background: 'not offered in Mac sessions; use Chromium or an iPhone session', foreground: 'not offered in Mac sessions; use Chromium or an iPhone session',
  location: 'Safari\'s driver has no answer for its question about the place; use Chromium or an Android session', prompt: 'Safari\'s own permission questions cannot be answered here; use Chromium or an Android session',
  signin: 'signing in with stored secrets is not offered in Mac sessions yet. Use a session in another mode for that',
  'save-signin': 'saved sign-ins are not offered in Mac sessions yet. Use a session in another mode for that',
  print: 'Safari\'s driver does not print; printing is checked in the Windows mode (--os windows) or in Chromium',
  fullpage: 'Safari\'s driver takes only what the window shows: use tour, which goes down the page screen by screen',
  livescroll: 'recordings are not offered in Mac sessions', watch: 'recordings are not offered in Mac sessions', frames: 'recordings are not offered in Mac sessions',
  cpu: 'not offered in Mac sessions; use Chromium for that', clock: 'not offered in Mac sessions; use Chromium for that',
  human: 'every step here is already done with the real mouse and keys: use click, type, scroll, drag',
  save: 'use download with the link that leads to the file',
  matrix: 'one session is one Mac: change the window with device',
  browserzoom: 'Safari\'s driver does not pass on Cmd +, so the zoom cannot be changed; device 1024x700 shows a narrower page',
};
export const KNOWN = ['observe', 'click', 'hover', 'type', 'press', 'scroll', 'swipe', 'back', 'drag', 'answer', 'tab', 'zoom', 'inspect', 'tour', 'screen', 'goto', 'reset', 'device', 'window', 'colors', 'scrollbars', 'motion', 'upload', 'download', 'evaluate', 'wait', 'end'];

// Keys by name, as WebDriver writes them.
const KEYS = { enter: '\uE007', return: '\uE007', backspace: '\uE003', delete: '\uE017', tab: '\uE004', space: ' ', escape: '\uE00C', esc: '\uE00C', arrowup: '\uE013', arrowdown: '\uE015', arrowleft: '\uE012', arrowright: '\uE014', up: '\uE013', down: '\uE015', left: '\uE012', right: '\uE014', home: '\uE011', end: '\uE010', pageup: '\uE00E', pagedown: '\uE00F' };
const HELD = { shift: '\uE008', control: '\uE009', ctrl: '\uE009', alt: '\uE00A', option: '\uE00A', meta: '\uE03D', cmd: '\uE03D', command: '\uE03D' };
export function chord(text) {
  const parts = String(text || 'Enter') === '+' ? ['+'] : String(text || 'Enter').split('+'), last = parts.pop() || '+', held = parts.map((p) => HELD[p.toLowerCase()]);
  const key = KEYS[last.toLowerCase()] || ([...last].length === 1 ? last : null);
  if (!key || held.some((h) => !h)) throw new Error(`No key is called "${String(text).slice(0, 30)}" (press Enter, Tab, Escape, ArrowDown, a character, or with Shift+, Alt+, Cmd+ before it).`);
  return { key, held };
}

// The Mac's own settings and its whole screen.
export class MacHost {
  async call(...args) { const r = JSON.parse((await run('python3', [path.join(HERE, 'mac-host.py'), ...args.map(String)], { timeout: 30000 })).stdout); if (r.result && r.result !== 'ok') throw new Error(r.result); return r; }
  screen(w, h) { return this.call('screen', w, h); }
  dark(on) { return this.call('dark', on ? 'on' : 'off'); }
  bars(always) { return this.call('bars', always ? 'always' : 'automatic'); }
  // GitHub's Macs have "Reduce motion" switched on; a Mac out of the box has not.
  async motion(reduced) { await run('defaults', ['write', 'com.apple.universalaccess', 'reduceMotion', '-bool', String(reduced)], { timeout: 10000 }); }
  picture(file, type = 'jpg') { return run('screencapture', ['-x', '-t', type, file], { timeout: 20000 }); }
  // The Mac's whole screen with Safari's picture of the page laid in at x, y. (On GitHub's
  // Macs a picture of the screen shows Safari's window with its page left empty.)
  async pictureWith(page, x, y, file) {
    const a = `${file}.screen.png`, b = `${file}.page.png`;
    try {
      await Promise.all([this.picture(a, 'png'), fs.writeFile(b, page)]);
      await run('osascript', ['-l', 'JavaScript', path.join(HERE, 'onto.js'), a, b, String(x), String(y), file], { timeout: 20000 });
    } finally { await Promise.all([a, b].map((f) => fs.rm(f, { force: true }))); }
  }
  downloads() { return path.join(os.homedir(), 'Downloads'); }
}

// What the shared session asks of a phone's touch service, answered by the mouse and the keys.
class Hands {
  constructor(me) { this.me = me; this.d = me.driver; this.s = (x) => x; }
  tap(x, y, hold) { return this.d.click(x, y, hold); }
  swipe(x1, y1, x2, y2, o) { return this.d.drag(x1, y1, x2, y2, o); }
  keys(text) { return this.d.keys([...String(text)].map((k) => ({ '\n': KEYS.enter, '\b': KEYS.backspace, '\t': KEYS.tab }[k] || k))); }
  // Safari's driver never answers again once it is asked for a picture while a message of the page is open. So that is
  // looked at first; the Mac then takes the picture (phone.shot).
  async picture() { return await this.me.question() ? null : Buffer.from(await this.d.ask('GET', '/screenshot'), 'base64'); }
  async find() { return []; } async kind() { return []; } async systemQuestion() { return null; } async safariQuestion() { return null; }
}

const EMPTY = 'the picture shows the message on the Mac\'s screen; the page behind it is left empty (these Macs leave it out of a picture of the screen)';
export class MacSafari extends IPhone {
  constructor({ driver, host, cfg = {}, settle = 1, readSent = null, secrets = null, screen = null }) {
    super({ phone: screen || Object.assign(new Phone({ name: 'Safari' }), { density: 1 }), touch: null, page: null, cfg, secrets, readSent, settle });
    this.driver = driver; this.host = host; this.touch = new Hands(this); this.owner = 'the Mac'; this.kind = 'a Mac session'; this.cannot = CANNOT; this.known = KNOWN; this.finger = false;
    this.link = { evaluate: (fn, arg, ms) => driver.evaluate(fn, arg, ms), send: async (m) => { if (m !== 'Page.reload') throw new Error(`${m} is not known here`); await driver.ask('POST', '/refresh'); } };
    this.size_ = WINDOWS.desktop; this.far = 0;
    // With a message of the page in front the Mac takes the picture, of its whole screen.
    this.phone.shot = (file) => { this.whole = true; return host.picture(file, 'png'); };
    this.phone.shelves = async () => ({ through: null, kept: host.downloads(), own: false });
  }

  // The Mac made ready and Safari open under its driver, before anything is known of the page: started the moment the
  // machine is, while the client is still sending what to open.
  static async prepare() {
    const t0 = Date.now(), host = new MacHost(), laps = [], lap = (what) => laps.push(`${what} after ${Math.round((Date.now() - t0) / 1000)} s`);
    const notes = [], own = (what, p) => p.catch((e) => notes.push(`${what} could not be set (${line1(e)})`));
    // Before Safari starts: it reads some of them then.
    await Promise.all([own('the screen', host.screen(1920, 1080)), own('the scroll bars', host.bars(false)), own('motion', host.motion(false))]);
    const macos = (await run('sw_vers', ['-productVersion'])).stdout.trim();
    const driver = await Driver.start();
    lap(`Safari was open${driver.late ? ` (asked for ${driver.late + 1} times: it opened slowly)` : ''}`);
    return { host, driver, macos, laps, notes, t0 };
  }
  static async start(cfg, { ready, secrets, readSent, write }) {
    const { host, driver, macos, laps, notes, t0 } = await (ready || MacSafari.prepare());
    const me = new MacSafari({ driver, host, cfg, secrets, readSent });
    Object.assign(me, { write, macos, notes });
    // Only where the session is not to send anything: with --allow-writes Safari is left as it is.
    if (me.needsGuard()) await driver.extension(path.join(HERE, 'guard'));
    if (/^dark$/i.test(cfg.theme || '')) { await host.dark(true).then(() => { me.state.colors = 'dark'; }, (e) => notes.push(`dark mode could not be set (${line1(e)})`)); }
    me.front = await driver.current(); me.tabs = [me.front];
    await me.resize(cfg.device);
    await me.saved().then((s) => { me.onPhone = s.files; }).catch((e) => { console.log(`files the Mac saves cannot be read: ${line1(e)}`); });
    me.startNote = [await me.goto(cfg.url), ...notes].filter(Boolean).join('; ') || null;
    laps.push(`the page was open after ${Math.round((Date.now() - t0) / 1000)} s`);
    me.startedIn = laps.join(', ');
    return me;
  }

  // ---- what keeps the page from sending (guard.mjs)
  needsGuard() { return this.cfg.blockWrites !== false; }
  // Into the page in front and its frames. all: those of other sites too, which takes the driver a moment for each.
  async guard(all = true) {
    if (!this.needsGuard()) return null;
    const g = await this.driver.evaluate(guardPage, null, 5000);
    const count = (s) => { if (s) { this.blocked += s.count; this.lastBlocked = { method: s.how, url: s.url.slice(0, 300) }; } };
    count(g.stopped);
    if (all && g.far) { const n = await this.driver.inFrames(guardPage); this.far = Math.max(0, g.far - n); } else if (all) this.far = 0;
    return g;
  }
  async sure(_, c) {
    if (c && c.action === 'answer') return;   // a message holds the page's scripts, so nothing can be sent before it is answered
    if (!this.needsGuard()) return;
    try { await this.guard(); } catch (e) {
      const q = await this.question();
      if (q) { this.asked = q; throw new Error(`The page shows a message: "${q.text.slice(0, 200)}". Answer it first: answer "OK" | answer "Cancel"`); }
      throw new Error(`Nothing was done: what stops the page from sending something could not be put in place (${line1(e)}). Do the step again in a moment.`);
    }
  }
  // While time passes a click may bring another page: it is guarded as soon as it is there.
  async idle(ms) { for (const end = Date.now() + ms; ;) { await this.guard(false).catch(() => {}); const left = end - Date.now(); if (left <= 0) return; await sleep(Math.min(left, 60)); } }
  async arrived(ms = 30000) {
    for (const until = Date.now() + ms; Date.now() < until;) {
      await this.guard(false).catch(() => {});
      const st = await this.page.evaluate(() => [document.readyState, location.href], null, 4000).catch(() => null);
      if (st) { this.address = st[1]; if (st[0] === 'complete') return true; }
      await sleep(40);
    }
    return false;
  }
  // What Safari's own error page says.
  async said() { return (await this.page.evaluate(() => document.body.innerText, null, 3000).catch(() => '')).replace(/\s+/g, ' ').trim(); }
  // Safari shows an error page for a form that its own rule has refused: back to the page the form is on.
  async stay() {
    const g = await this.guard().catch(() => null);
    if (!g || !/^safari-resource:/.test(g.url) || !/content blocker/i.test(await this.said())) return;
    this.blocked++; this.lastBlocked = { method: 'POST', url: this.address };
    await this.driver.ask('POST', '/back').catch(() => {}); await this.arrived(8000);
  }

  // No notch to draw. With a message in front it is the whole screen.
  async shot(dir, name) { this.whole = false; await super.shot(dir, name); return name; }
  async settle(c, dir, res, auto) { this.whole = false; await super.settle(c, dir, res, auto); if (this.whole) add(res, EMPTY); }
  // ---- places: the page's own pixels are the window's
  async where() { const v = await this.page.evaluate(() => ({ w: innerWidth, h: innerHeight })); return { x: 0, y: 0, s: 1, left: 0, top: 0, iw: v.w, ih: v.h, ...v }; }
  onScreen(p, v) { return { x: p.x - v.x, y: p.y - v.y }; }
  pan(x1, y1, x2, y2) { return this.driver.wheel(x1, y1, x1 - x2, y1 - y2); }
  async feel() {} async felt() {}
  async quiet(fn) { return fn(); }
  async keyboard() { return null; }

  // ---- a message of the page (alert, confirm, prompt). Safari's own questions are not told by its driver.
  async question() {
    const text = await this.driver.ask('GET', '/alert/text', null, 5000).catch(() => null);
    return text === null ? null : { from: 'the page', text: String(text), buttons: ['OK', 'Cancel'] };
  }
  async answer(words, res) {
    const want = String(words || '').trim(), q = await this.question();
    if (!q) throw new Error('No message of the page is open. (Safari\'s own questions and menus cannot be answered here; "screen" shows them.)');
    if (!/^(ok|cancel|close|yes|no)$/i.test(want)) throw new Error(`The page shows a message: "${q.text.slice(0, 200)}". Answer it with: answer "OK" | answer "Cancel" (a message that only tells something has just OK)`);
    const no = /^(cancel|no)$/i.test(want);
    await this.driver.ask('POST', no ? '/alert/dismiss' : '/alert/accept');
    res.answered = `"${no ? 'Cancel' : 'OK'}" to the page's message "${q.text.split('\n')[0].slice(0, 120)}"`;
  }

  // ---- moving about
  async goto(url) {
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('goto needs a web address (http:// or https://).');
    const mark = await this.page.evaluate(() => { window.__bridge_left = 1; return location.href; }, null, 5000).catch(() => null);
    const inPlace = mark && String(url).includes('#') && mark.split('#')[0] === String(url).split('#')[0];
    await this.driver.ask('POST', '/url', { url: String(url) }, 60000);
    let gone = false;
    for (const end = Date.now() + (inPlace ? 600 : this.patience || 30000); !gone && Date.now() < end; await sleep(20)) {
      await this.guard(false).catch(() => {});
      gone = await this.page.evaluate(() => location.href !== 'about:blank' && !window.__bridge_left, null, 4000).catch(() => false);
    }
    if (!gone && !inPlace) {
      if (await this.question()) return null;
      const s = await this.saved().catch(() => null);
      if (s && (s.loading.length || (this.onPhone && [...s.files].some(([f, is]) => this.onPhone.get(f) !== is)))) return 'that address leads to a file, not to a page: Safari stays on the page before';
      throw new Error('Safari did not go there and is still on the page before. The picture shows what is in the window; check the address.');
    }
    if (!await this.arrived(40000)) return 'the page had not finished loading after 40 s';
    await this.idle(500 * this.k);
    if (/^safari-resource:/.test(this.address)) {
      const why = await this.said();
      return /content blocker/i.test(why) ? 'that page sent a form as soon as it opened. Safari refused to send it, so the page before is shown again (--allow-writes at the start of a session lets such a page go on)' : `Safari could not open that address. It says: "${why.slice(0, 240)}"`;
    }
    return null;
  }
  async goBack() {
    const here = () => this.page.evaluate(() => { const was = window.__bridge_going; window.__bridge_going = 1; return `${location.href}|${history.state ? JSON.stringify(history.state).slice(0, 200) : ''}|${was ? 'same' : 'new'}`; }, null, 4000).catch(() => null);
    await here(); const from = await here();
    await this.driver.ask('POST', '/back', {}, 40000).catch(() => {});
    for (let i = 0; i < 20; i++) { await this.guard(false).catch(() => {}); const at = await here(); if (at !== null && at !== from) return; await sleep(60); }
  }

  // ---- windows
  async resize(asked) {
    const w = resolveWindow(asked);
    if (w.width) await this.driver.ask('POST', '/window/rect', { x: 0, y: 25, width: w.width, height: w.height }); else await this.driver.ask('POST', '/window/maximize');
    this.size_ = w; await sleep(400 * this.k);
    return w;
  }
  // A link that opens another tab or window: Safari shows the new one, and so does the session.
  async follow(res) {
    const open = await this.driver.windows().catch(() => null);
    if (!open) return false;
    const fresh = open.filter((h) => !this.tabs.includes(h)), lost = !open.includes(this.front);
    this.tabs = [...this.tabs.filter((h) => open.includes(h)), ...fresh];
    if (!fresh.length && !lost) return false;
    await this.toTab(fresh.length ? fresh[fresh.length - 1] : this.tabs[this.tabs.length - 1]);
    await this.arrived(15000); await this.guard().catch(() => {});
    add(res, fresh.length ? `the page opened tab ${this.tabs.indexOf(this.front) + 1}, which is in front now (tab 1 goes back to the first)` : `that tab was closed; tab ${this.tabs.indexOf(this.front) + 1} is in front`);
    return true;
  }
  async toTab(handle) { await this.driver.use(handle); this.front = handle; this.driver.limit = null; this.corner = null; this.lastLayout = null; }
  async tab(c, res) {
    const what = String(c.value ?? '').toLowerCase(), at = (n) => { const h = this.tabs[Number(n) - 1]; if (!h) throw new Error(`There is no tab ${n}. Open: ${this.tabs.map((_, i) => i + 1).join(', ')}.`); return h; };
    if (what === 'new') {
      const url = c.url || this.address, made = await this.driver.ask('POST', '/window/new', { type: 'tab' });
      this.tabs.push(made.handle); await this.toTab(made.handle);
      const said = await this.goto(url); if (said) add(res, said);
    } else if (what === 'close') {
      const h = c.tab !== undefined ? at(c.tab) : this.front, n = this.tabs.indexOf(h) + 1;
      if (this.tabs.length === 1) throw new Error('The last tab stays open: a session always looks at one. "goto ADDRESS" takes it somewhere else.');
      if (h !== this.front) await this.driver.use(h);
      const left = await this.driver.ask('DELETE', '/window');
      this.tabs = this.tabs.filter((x) => left.includes(x));
      await this.toTab(h === this.front ? this.tabs[this.tabs.length - 1] : this.front);
      add(res, `tab ${n} was closed; tab ${this.tabs.indexOf(this.front) + 1} is in front`);
    } else if (what) await this.toTab(at(what));
    const list = [];
    for (const h of this.tabs) { if (this.tabs.length > 1) await this.driver.use(h); list.push({ n: list.length + 1, front: h === this.front, title: await this.page.evaluate(() => document.title, null, 3000).catch(() => ''), url: await this.page.evaluate(() => location.href, null, 3000).catch(() => '') }); }
    if (this.tabs.length > 1) await this.driver.use(this.front);
    res.tabs = { open: list.length, list, line: list.map((t) => `${t.n}${t.front ? ' (in front)' : ''}: ${t.title || t.url}`).join(' | ') };
  }

  conditions(m) {
    if (m) { m.scrollbarWidth = Math.max(0, m.layoutViewport[0] - m.clientWidth); this.measured = m; }
    const x = this.measured || { layoutViewport: ['?', '?'], pixelRatio: 1 };
    setCondition('motion', this.state.motion ? setting(this.state.motion, REAL) : null);
    return stamp('mac', {
      os: setting(`macOS ${this.macos || '?'}`, REAL), browser: setting(`Safari ${this.driver.is?.browserVersion || ''}`.trim(), REAL),
      device: setting(`${this.size_.name} window`, this.size_.name === 'macbook' ? APPROXIMATE : REAL),
      window: setting(x.layoutViewport.join('x'), REAL), scale: setting(Math.round((x.pixelRatio || 1) * 100), REAL),
      pixelRatio: setting(x.pixelRatio || 1, REAL), scrollbar: setting(Math.max(0, x.scrollbarWidth || 0), REAL),
      contrast: setting(x.forcedColors ? 'forced colours' : 'off', REAL), colours: setting(x.dark ? 'dark' : 'light', REAL),
      input: { ...setting('mouse and keys, by Safari\'s own driver', REAL) },
    });
  }

  async act(c, dir, res) {
    const d = this.driver, wait = (ms) => this.idle((Number(c.waitMs) || ms) * (c.waitMs ? 1 : this.k)), live = (said) => { res.live = { said: [said], now: { ...this.state } }; };
    if (this.far) add(res, `${this.far} frame${this.far === 1 ? '' : 's'} of other sites in this page could not be reached, so a request that a script in ${this.far === 1 ? 'it' : 'them'} makes is not stopped (forms are)`);
    switch (c.action) {
      case 'click': case 'tap': { const p = await this.point(c, res, 'click'); await d.click(p.x, p.y); await wait(500); return true; }
      case 'hover': { const p = await this.point(c, res, 'hover'); await d.move(p.x, p.y); await wait(500); return true; }
      case 'press': { const k = chord(c.key); await d.keys([k.key], k.held); await wait(300); return true; }
      case 'back': res.gesture = await gestures.back({ page: this.page, cdp: null, family: 'mac', touch: false, keyboard: null }); await wait(200); return true;
      case 'scroll': case 'swipe': {
        if (c.action === 'scroll' && ((c.to !== undefined && c.to !== null) || c.ref !== undefined || c.selector || c.text)) return super.act(c, dir, res, wait);
        const v = await this.where(), on = c.action === 'swipe' && (c.ref !== undefined || c.text || c.selector) ? await this.point(c, null, 'swipe') : { x: v.w / 2, y: v.h / 2 };
        const by = c.action === 'scroll' ? [0, Number(c.dy) || v.h * 0.8] : { up: [0, v.h * 0.5], down: [0, -v.h * 0.5], left: [v.w * 0.6, 0], right: [-v.w * 0.6, 0] }[String(c.direction || 'up')];
        if (!by) throw new Error('swipe takes up, down, left or right.');
        await d.wheel(on.x, on.y, by[0], by[1]); await wait(500);
        res.method = 'the mouse wheel'; return true;
      }
      case 'device': case 'window': { const w = await this.resize(c.name ?? c.size); await wait(400); live(`Safari's window is ${w.words}`); return true; }
      case 'colors': case 'colours': case 'theme': {
        const v = String(c.value ?? c.name ?? '').toLowerCase();
        if (!['dark', 'light'].includes(v)) throw new Error('colors takes one of: dark, light.');
        await this.host.dark(v === 'dark');
        let through = false;
        for (const end = Date.now() + 6000; !through && Date.now() < end; await sleep(100)) through = await this.page.evaluate((on) => matchMedia('(prefers-color-scheme: dark)').matches === on, v === 'dark', 3000).catch(() => false);
        await wait(400);
        live(through ? `the Mac's own appearance is ${v} now: Safari's bars and pages that follow it change` : `the Mac's appearance was set to ${v}, but it has not come through to the page; look again (observe) before judging its colours`); return true;
      }
      case 'scrollbars': {
        const v = String(c.value ?? '').toLowerCase();
        if (!['always', 'automatic'].includes(v)) throw new Error('scrollbars takes always (as with a mouse plugged in: they take space beside the page) or automatic (as with a trackpad: they lie over it while scrolling).');
        await this.host.bars(v === 'always'); await wait(700);
        live(v === 'always' ? 'scroll bars are always shown now, as on a Mac with a mouse: they take space beside the page' : 'scroll bars show only while scrolling now, as on a Mac with a trackpad'); return true;
      }
      case 'motion': {
        const v = String(c.value ?? '').toLowerCase();
        if (!['reduced', 'normal'].includes(v)) throw new Error('motion takes one of: reduced, normal.');
        await this.host.motion(v === 'reduced'); await wait(500);
        const seen = await this.page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
        if (seen !== (v === 'reduced')) throw new Error('the Mac\'s setting was changed, but the page does not see it.');
        this.state.motion = v === 'reduced' ? 'reduced' : undefined;
        live(v === 'reduced' ? 'the Mac asks for less motion now (System Settings, Accessibility)' : 'the Mac no longer asks for less motion'); return true;
      }
      case 'screen': {
        await fs.mkdir(dir, { recursive: true });
        const file = path.join(dir, 'screen.jpg'), page = await this.touch.picture();
        if (page) {
          const at = await this.page.evaluate(() => [screenX, screenY + outerHeight - innerHeight]);
          await this.host.pictureWith(page, at[0], at[1], file);
          add(res, 'the page in this picture is Safari\'s own picture of it, laid in at its place: these Macs leave it out of a picture of the screen');
        } else { await this.host.picture(file); add(res, EMPTY); }
        res.files.push('screen.jpg'); return false;
      }
      case 'tab': case 'tabs': await this.tab(c, res); await wait(200); return c.value !== undefined && c.value !== '';
      default: return super.act(c, dir, res, wait);
    }
  }
  async close() { await this.driver.close(); }
}
