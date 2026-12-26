// A real Android phone for sessions and batch runs: `--os android` (docs/android.md).
//
// Google's own system image with real Chrome runs in Google's emulator on a Linux machine (android/setup.sh puts it
// there). The page is read through Chrome's remote debugging, the way a developer reads a phone on a cable. What a
// person does goes through the phone itself (adb): a finger on the glass, the back button, the keyboard, the
// phone's questions, its settings. Pictures are of the phone's whole screen.
//
//   prepare()     waits until the phone is on (it is started early in the workflow, beside the engine's install)
//   start()       screen size, Chrome, and a connection to it
//   step()        the steps that a phone does itself; everything else runs in the shared engine (session.mjs)
//   look()        after a step: does something of the phone or of Chrome stand in front of the page?
//   conditions()  the conditions stamp
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { registerMode, setting, setCondition, stamp, REAL, EMULATED } from './conditions.mjs';
import { openThingsInPage, sameThings } from './gestures.mjs';
import { Reader } from './scan.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const line1 = (e) => String((e && e.message) || e).split('\n')[0];
const CHROME = 'com.android.chrome', PORT = 9222, VERSION = '17';   // the Android that android/setup.sh fetches

// Screens in the phone's own pixels, with Android's density (160 = one pixel for each CSS pixel).
export const PHONES = {
  phone: { width: 1080, height: 2400, density: 420, words: 'as a Pixel 7' },
  small: { width: 720, height: 1280, density: 320, words: 'a small phone' },
  large: { width: 1344, height: 2992, density: 480, words: 'as a Pixel 9 Pro XL' },
  tablet: { width: 1600, height: 2560, density: 320, words: 'a 10-inch tablet' },
};
const ALSO = { mobile: 'phone', android: 'phone', desktop: 'phone', 'pixel 7': 'phone', pixel: 'phone' };
export function resolvePhone(name = 'phone') {
  const n = String(name || 'phone').trim().toLowerCase(), key = ALSO[n] || n;
  if (PHONES[key]) return { name: key, ...PHONES[key] };
  const m = /^(\d{3,4})x(\d{3,4})@(\d{2,3})$/.exec(n);
  if (m && +m[1] <= +m[2] && +m[1] >= 480 && +m[2] <= 3200 && +m[3] >= 120 && +m[3] <= 640) return { name: n, width: +m[1], height: +m[2], density: +m[3], words: 'a screen of your own' };
  throw new Error(`An Android session's device is ${Object.keys(PHONES).join(' | ')}, or a screen as WIDTHxHEIGHT@DENSITY in the phone's own pixels, upright (e.g. 1080x2340@420). Got "${name}".`);
}
registerMode('android', { label: "Real Android and Chrome on Google's emulator", devices: PHONES, resolve: resolvePhone });

// Steps that are not offered here, and why, in words.
export const CANNOT = {
  signin: 'signing in with stored secrets is not offered on Android yet: the phone shows the last character typed into a password field for a moment, and it would be in the picture. Use a session in another mode for that',
  'save-signin': 'saved sign-ins are not offered on Android yet. Use a session in another mode for that',
  human: 'it moves a mouse, and this phone has none. tap, swipe, drag, longpress and pinch are a finger here',
  hover: 'a finger cannot hover: this phone has no mouse',
  notifications: 'the phone asks by itself when a page wants to send notifications; then: answer "Allow" (or the other answer)',
  share: 'the real share sheet opens when the page shares something: answer with one of its entries, or "back" to close it',
  app: 'installing to the home screen is not offered in Android sessions yet; session start --installed without --os android runs a page as an installed app',
  matrix: 'it opens other emulated devices beside this one. Start it in a session without --os android; here "device small" changes this phone\'s own screen',
  print: 'printing is not offered on Android',
};

// ---------------------------------------------------------------------------- the cable
export class Adb {
  constructor(bin) { this.bin = bin; }
  run(args, { timeout = 30000 } = {}) {
    return new Promise((ok, fail) => execFile(this.bin, args, { timeout, maxBuffer: 64e6, encoding: 'buffer' }, (e, out, err) => {
      if (e) fail(new Error(e.killed ? `the phone did not answer within ${timeout / 1000} s (${args.slice(0, 3).join(' ')})` : (String(err).trim() || String(out).trim() || e.message).split('\n')[0]));
      else ok(out);
    }));
  }
  async shell(cmd, opts) { return (await this.run(['shell', cmd], opts)).toString().replace(/\r/g, '').trim(); }
  png() { return this.run(['exec-out', 'screencap', '-p']); }
}

// ---------------------------------------------------------------------------- what is on the screen, in words
// The phone's own list of what is on its screen (uiautomator), as a tree.
export function readScreen(xml) {
  const un = (s) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const root = { kids: [] }, stack = [root];
  for (const m of xml.matchAll(/<node\b([^>]*?)(\/?)>|<\/node>/g)) {
    if (m[0] === '</node>') { if (stack.length > 1) stack.pop(); continue; }
    const a = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], un(x[2])]));
    const b = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(a.bounds || '');
    const n = { text: a.text || '', label: a['content-desc'] || '', cls: a.class || '', id: (a['resource-id'] || '').replace(/^.*:id\//, ''), app: a.package || '', press: a.clickable === 'true' || a.checkable === 'true', field: /EditText/.test(a.class || ''), box: b ? b.slice(1).map(Number) : null, kids: [] };
    stack[stack.length - 1].kids.push(n);
    if (!m[2]) stack.push(n);
  }
  return root;
}
// Chrome's own furniture around a page, which is no question to anyone.
const FURNITURE = /^(control_container|toolbar|toolbar_container|bottom_container|bottom_controls|keyboard_accessory.*|compositor_view_holder|status_bar.*|navigation_bar.*|tab_switcher.*|snackbar.*|message_(banner.*|title|description.*|primary.*|secondary.*|container|icon|divider)|overview_.*)$/;
// What stands in front of the page: { from, text, buttons: [{ label, x, y }] }, or null when nothing does.
export function inFront(tree) {
  const words = [], buttons = [], seen = new Set();
  let app = null;
  const holds = (n) => n.kids.some((k) => (k.press && !k.field) || holds(k));   // a card around the real buttons may count as pressable too
  const inner = (n) => [n.text || n.label, ...n.kids.flatMap(inner)].map((t) => t.trim()).filter(Boolean);
  const walk = (n) => {
    if (/WebView/.test(n.cls) || FURNITURE.test(n.id) || n.app === 'com.android.systemui' || /inputmethod/.test(n.app)) return;
    app ??= n.app || null;
    if (n.press && n.box && !n.field && !holds(n)) {
      const label = [...new Set(inner(n))].join(' ').replace(/\s+/g, ' ').trim();
      if (label) {
        const k = `${label}|${n.box.join()}`;
        if (!seen.has(k)) { seen.add(k); buttons.push({ label: label.slice(0, 80), x: Math.round((n.box[0] + n.box[2]) / 2), y: Math.round((n.box[1] + n.box[3]) / 2) }); }
        return;
      }
    }
    const t = (n.text || (n.kids.length ? '' : n.label)).trim();
    if (t && !words.includes(t)) words.push(t);
    n.kids.forEach(walk);
  };
  tree.kids.forEach(walk);
  if (!buttons.length) return null;
  return { from: app === CHROME ? 'Chrome' : app && /permission|settings|systemui|^android$|intentresolver/.test(app) ? 'the phone' : app || 'the phone', text: words.join(' ').replace(/\s+/g, ' ').slice(0, 400), buttons: buttons.slice(0, 40) };
}
const plain = (t) => String(t).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim().toLowerCase();
export function buttonFor(q, want) {
  const w = plain(want);
  return q.buttons.find((b) => plain(b.label) === w) || q.buttons.find((b) => plain(b.label).startsWith(w)) || q.buttons.find((b) => plain(b.label).includes(w)) || null;
}

// ---------------------------------------------------------------------------- in the page
const factsInPage = () => {
  const v = window.visualViewport;
  return { w: innerWidth, h: innerHeight, dpr: devicePixelRatio, scale: v ? v.scale : 1, left: v ? v.offsetLeft : 0, top: v ? v.offsetTop : 0, seen: v ? Math.round(v.height) : innerHeight, seenW: v ? Math.round(v.width) : innerWidth, y: Math.round(scrollY), born: performance.timeOrigin, full: !!document.fullscreenElement };
};
const listenInPage = () => {
  const w = (window.__bridgeFinger = { got: [], stop: null });
  const kinds = ['touchstart', 'touchmove', 'touchend', 'touchcancel', 'contextmenu'];
  const f = (e) => { if (w.got.length < 400) { const t = (e.changedTouches && e.changedTouches[0]) || e; w.got.push([e.type, Math.round(t.clientX), Math.round(t.clientY), e.touches ? e.touches.length : 0, e]); } };
  for (const k of kinds) addEventListener(k, f, { capture: true, passive: true });
  w.stop = () => { for (const k of kinds) removeEventListener(k, f, { capture: true }); };
};
const heardInPage = () => {
  const w = window.__bridgeFinger;
  if (!w) return null;
  w.stop(); delete window.__bridgeFinger;
  return w.got.map(([type, x, y, fingers, e]) => ({ type, x, y, fingers, taken: e.defaultPrevented }));
};
const fieldInPage = () => {
  let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  const typed = el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|file|color|image|hidden)$/i.test(el.type)));
  if (!typed) return null;
  return { name: (el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText.trim()) || el.placeholder || el.name || el.tagName.toLowerCase()).slice(0, 50), type: el.type || '', mode: (el.inputMode || '').toLowerCase() };
};
const readField = (el) => (el.isContentEditable ? el.innerText : el.value);
const textHeightInPage = () => { const r = [...document.querySelectorAll('p, li, h1, h2, button, a, label, td, span')].filter((e) => e.childElementCount === 0 && e.textContent.trim()).slice(0, 12).map((e) => { const g = document.createRange(); g.selectNodeContents(e); const b = g.getClientRects()[0]; return b ? b.height : 0; }).filter(Boolean); return r.length ? r.reduce((a, b) => a + b, 0) / r.length : 0; };

// Android's numbers for keys a step may press.
const KEYS = { enter: 66, tab: 61, escape: 111, backspace: 67, delete: 112, arrowup: 19, arrowdown: 20, arrowleft: 21, arrowright: 22, ' ': 62, space: 62, pageup: 92, pagedown: 93, home: 122, end: 123 };
const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export class Android {
  // env(): what the shared engine has at this moment ({ page, context, pointFor, bothEnds, touched, toJpeg, typeInto, tell }).
  constructor({ adb, home = null, version = VERSION, url = `http://127.0.0.1:${PORT}`, connect, settle = 1 }) {
    Object.assign(this, { adb, home, version, url, connectTo: connect, k: settle });
    this.state = {}; this.screen = null; this.device = null; this.asked = null; this.dialog = null; this.laps = []; this.location = null; this.away = false; this.chromeVersion = ''; this.stage = null; this.harmless = new Set();
  }

  // ---- on
  static async prepare({ home = process.env.BRIDGE_ANDROID_HOME } = {}) {
    if (!home) throw new Error('An Android session runs on GitHub\'s Linux machine, which switches the phone on first (android/setup.sh). There is no phone here.');
    const t0 = Date.now(), laps = [], lap = (what) => laps.push(`${what} after ${Math.round((Date.now() - t0) / 1000)} s`);
    const here = (f) => fs.readFile(path.join(home, f), 'utf8').catch(() => null);
    for (const end = Date.now() + 300000; ;) {
      const failed = await here('failed');
      if (failed) throw new Error(`The phone could not be set up: ${failed.trim()}.`);
      if (/emulator started/.test(await here('state') || '')) break;
      if (Date.now() > end) throw new Error('The phone was not set up within 5 minutes (a slow download).');
      await sleep(500);
    }
    lap('phone downloaded');
    const adb = new Adb(path.join(home, 'sdk', 'platform-tools', 'adb'));
    const p = new Android({ adb, home });
    await adb.run(['wait-for-device'], { timeout: 90000 });
    const ready = async () => /package:/.test(await adb.shell(`[ "$(getprop sys.boot_completed)" = 1 ] && pm path ${CHROME}`, { timeout: 8000 }).catch(() => ''));
    for (const end = Date.now() + 180000; !await ready();) {
      if (Date.now() > end) throw new Error('Android did not finish starting within 3 minutes.');
      await sleep(700);
    }
    lap('Android started');
    // The keyboard comes up although a machine has a keyboard of its own; the screen stays on and does not turn by
    // itself; Chrome opens without its welcome pages, as on a phone that is in use.
    await adb.shell(['settings put secure show_ime_with_hard_keyboard 1', 'settings put system accelerometer_rotation 0', 'settings put system user_rotation 0', 'settings put system screen_off_timeout 1800000', 'svc power stayon true',
      `pm grant ${CHROME} android.permission.POST_NOTIFICATIONS`, 'input keyevent 82'].join('; '));
    // Chrome's own note that its welcome pages have been seen (the one it writes when a person goes through them).
    const seen = `<?xml version="1.0" encoding="utf-8" standalone="yes" ?><map>${['first_run_flow', 'first_run_tos_accepted', 'lightweight_first_run_flow'].map((k) => `<boolean name="${k}" value="true" />`).join('')}</map>`;
    await adb.shell(`su 0 sh -c ${quote(`d=/data/data/${CHROME}; o=$(stat -c %u:%g $d); mkdir -p $d/shared_prefs; echo '${seen}' > $d/shared_prefs/${CHROME}_preferences.xml; chown -R $o $d/shared_prefs; chmod 771 $d/shared_prefs; chmod 660 $d/shared_prefs/*; restorecon -R $d/shared_prefs`)}`);
    p.laps = laps;
    return p;
  }

  // The screen, then Chrome, then a connection to it. Chrome starts afresh on a new screen or text size, as on a phone.
  async open(device) {
    const want = resolvePhone(device ?? this.device?.name ?? 'phone');
    // Chrome comes back with the tabs it had: they are emptied first, so that no page loads before the session is ready for it.
    if (!this.gone) for (const p of this.context.pages()) await Promise.race([p.goto('about:blank'), sleep(4000)]).catch(() => {});
    await this.close();
    if (!this.device || want.name !== this.device.name) {
      const own = !this.device && want.name === 'phone';   // the screen the phone was made with
      if (!own) await this.adb.shell(`am force-stop ${CHROME}; wm size ${want.width}x${want.height}; wm density ${want.density}`);
      this.device = want;
      if (!own) await sleep(600 * this.k);
    }
    this.asked = null; this.dialog = null; this.away = false; this.harmless.clear();
    await this.front(this.started ? undefined : 'about:blank'); this.started = true;
    await this.adb.run(['forward', `tcp:${PORT}`, 'localabstract:chrome_devtools_remote']).catch(() => {});
    let last = 'no answer';
    for (const end = Date.now() + 90000; ;) {
      try { this.browser = await this.connectTo(this.url); break; } catch (e) { last = line1(e); }
      if (Date.now() > end) throw new Error(`Chrome on the phone could not be reached within 90 s (${last}).`);
      await sleep(700);
      if (Date.now() > end - 60000 && !this.again) { this.again = true; await this.front('about:blank'); }
    }
    this.again = false;
    this.context = this.browser.contexts()[0];
    this.chromeVersion = this.browser.version();
    if (this.location) await this.placeInChrome();
    await (this.reader ??= new Reader()).install(this.context);
    await this.measure();
    return this.browser;
  }
  front(url) { return this.adb.shell(`am start -n ${CHROME}/com.google.android.apps.chrome.Main${url ? ` -a android.intent.action.VIEW -d ${quote(url)}` : ''}`).catch(() => {}); }
  async close() { const b = this.browser; this.browser = null; if (b) await b.close().catch(() => {}); }
  async stop() { if (this.stage) await this.stage.close().catch(() => {}); this.stage = null; await this.close(); await this.adb.run(['emu', 'kill'], { timeout: 5000 }).catch(() => {}); }
  get gone() { return !this.browser || !this.browser.isConnected(); }

  // ---- where the page is on the screen
  // The bars as the phone's window manager has them: the page ends where the bar at the bottom begins.
  async measure() {
    const t = await this.adb.shell('dumpsys window displays | grep -E "mCurrentRotation|cur=|mCurrentFocus"; dumpsys window > /sdcard/bars; grep -m1 "type=navigationBars frame" /sdcard/bars; grep -m1 "type=statusBars frame" /sdcard/bars; grep -m1 "DisplayCutout{insets" /sdcard/bars').catch(() => '');
    const size = /cur=(\d+)x(\d+)/.exec(t), bar = /type=statusBars frame=\[(-?\d+),(-?\d+)\]\[(\d+),(\d+)\] visible=true/.exec(t), nav = /type=navigationBars frame=\[(-?\d+),(-?\d+)\]\[(\d+),(\d+)\] visible=(\w+)/.exec(t), cut = /insets=Rect\((\d+), (\d+) - (\d+), (\d+)\)/.exec(t);
    const turned = this.state.orientation === 'landscape', d = this.device;
    const w = size ? +size[1] : turned ? d.height : d.width, h = size ? +size[2] : turned ? d.width : d.height;
    this.screen = { width: w, height: h, top: Math.max(bar && +bar[4] < h / 4 ? +bar[4] : 0, cut ? +cut[2] : 0), left: cut ? +cut[1] : 0, right: cut ? +cut[3] : 0, bottom: nav && nav[5] === 'true' && +nav[2] > h / 2 ? +nav[2] : h };
    return this.screen;
  }
  // A place in the page (CSS pixels of the window) as a place on the glass.
  async place(page) {
    const f = await page.evaluate(factsInPage);
    if (f.full) await this.measure();
    const s = this.screen, wide = s.width - s.left - s.right, k = wide / f.w, one = Math.abs(k / f.dpr - 1) < 0.02 ? f.dpr : k;
    // With Chrome's own bar slid away the page begins under the status bar and runs on behind the bar at the bottom.
    let top = Math.max(f.full ? 0 : s.top, Math.round((f.full ? s.height : s.bottom) - f.h * one));
    // A page may ask that the keyboard makes it shorter: it still begins where it did.
    if (!this.keyboardUp) this.topWas = top; else if (top - (this.topWas ?? top) > 200) top = this.topWas;
    const px = f.scale * f.dpr;
    return { ...f, pageTop: top, px, at: (p) => ({ x: Math.round(s.left + (p.x - f.left) * px), y: Math.round(top + (p.y - f.top) * px) }) };
  }

  // The driver's own pictures (a whole page, taller than the screen) leave Chrome believing in another screen.
  async mend(cdp) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 0, mobile: true }).catch(() => {});
    await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
  }
  // A place of the page as it is on the glass, in the phone's own pixels: the picture and where to cut it.
  async cut(page, r) {
    const g = await this.place(page), s = this.screen, a = g.at({ x: r.x, y: r.y }), b = g.at({ x: r.x + r.width, y: r.y + r.height });
    const x = Math.max(s.left, a.x), y = Math.max(g.pageTop, a.y);
    return { png: await this.adb.png(), x, y, width: Math.min(s.width - s.right, b.x) - x, height: Math.min(s.height, b.y) - y };
  }

  // Where the page begins in the pictures, which show the whole screen; said when it changes.
  async corner(page) {
    const g = await this.place(page), k = this.device.density / 160, at = [Math.round(this.screen.left / k), Math.round(g.pageTop / k)];
    if (String(at) === String(this.cornerSaid)) return undefined;
    this.cornerSaid = at;
    return { at, line: `pictures show the phone's whole screen; the page begins ${at[1]} px from its top${at[0] ? ` and ${at[0]} px from its left` : ''} (x and y in steps are counted from the page's own corner)` };
  }

  // ---- a finger
  async finger(page, cmd, { events = true } = {}) {
    if (events) await page.evaluate(listenInPage).catch(() => {});
    await this.adb.shell(cmd);
    if (!events) return null;
    let got = null;
    for (const end = Date.now() + 1500 * this.k; Date.now() < end;) {   // a busy machine hands touches on a little later
      await sleep(60);
      got = await Promise.race([page.evaluate(() => (window.__bridgeFinger ? window.__bridgeFinger.got.map((g) => g[0]) : null)).catch(() => null), sleep(700).then(() => null)]);
      if (!got || got.some((t) => t === 'touchend' || t === 'touchcancel')) break;
    }
    return got ? Promise.race([page.evaluate(heardInPage).catch(() => null), sleep(700).then(() => null)]) : null;
  }
  // Did the page feel the finger where it was meant? Said in words when not.
  felt(heard, p) {
    if (!heard) return null;   // the page went on, or a message stands in front of it
    const first = heard.find((h) => h.type === 'touchstart');
    if (!first) return 'The finger came down on the screen, and the page did not feel it: something of Chrome or of the phone lies over that place. The picture shows it.';
    const off = Math.hypot(first.x - p.x, first.y - p.y);
    return off > 14 ? `The finger came down ${Math.round(off)} pixels away from its target, because the page had moved on the screen. Look at the picture, and do the step again if it is still wanted.` : null;
  }
  async tap(page, p, res) {
    const at = (await this.place(page)).at(p);
    const why = this.felt(await this.finger(page, `input tap ${at.x} ${at.y}`), p);
    if (why) { if (/did not feel/.test(why)) throw new Error(why); res.note = why; }
  }
  // Under the open keyboard: a person scrolls the thing out from under it, or closes the keyboard first.
  async reach(page, p, again, res) {
    const g = await this.place(page);
    if (p.y - g.top < g.seen && p.y >= g.top) return p;
    if (!this.keyboardUp) { return p; }
    if (!again) throw new Error('That place is under the on-screen keyboard: a finger there presses a key of the keyboard. "keyboard hide" closes it, or name the element (its number or words).');
    await page.evaluate((dy) => scrollBy({ top: dy, behavior: 'instant' }), Math.round(p.y - g.top - g.seen / 2)).catch(() => {});
    await sleep(200);
    const q = await again().catch(() => null), h = await this.place(page);
    if (q && q.y - h.top < h.seen && q.y >= h.top) return q;
    await this.hideKeyboard(page);
    res.keyboardClosed = 'it lay behind the on-screen keyboard, so the keyboard was closed first with the back button, as a person does';
    return await again().catch(() => null) || p;
  }
  // Two fingers, written to the phone's own touch screen as its driver writes them.
  async pinch(page, p, factor) {
    const s = this.screen, g = await this.place(page), c = g.at(p), turned = s.width > s.height;
    const max = Math.min(c.x - s.left, s.width - c.x, c.y - g.pageTop, s.bottom - c.y, 420) - 12;
    if (max < 60) throw new Error('A pinch needs room for two fingers around its middle; this place is too near the edge of the page.');
    const [from, to] = factor > 1 ? [max / factor, max] : [max, max * factor];
    this.touchPad ??= (await this.adb.shell('su 0 getevent -lp 2>/dev/null').catch(() => '')).split(/add device \d+: /).filter((d) => /virtio_input_multi_touch_1"|multi_touch/.test(d)).sort((a, b) => /multi_touch_1"/.test(b) - /multi_touch_1"/.test(a)).map((d) => d.split(/\s/)[0])[0];
    if (!this.touchPad) throw new Error('This phone\'s touch screen could not be reached for two fingers.');
    const nat = ({ x, y }) => { const [nx, ny, w, h] = turned ? [s.height - y, x, s.height, s.width] : [x, y, s.width, s.height]; return [Math.round(nx / w * 32767), Math.round(ny / h * 32767)]; };
    const ev = (type, code, value) => { const b = Buffer.alloc(24); b.writeUInt16LE(type, 16); b.writeUInt16LE(code, 18); b.writeInt32LE(value, 20); return b; };
    const send = (...e) => `printf '${[...Buffer.concat(e)].map((x) => `\\${x.toString(8).padStart(3, '0')}`).join('')}' >&3`;
    const at = (r) => [{ x: c.x - r * 0.7, y: c.y + r * 0.7 }, { x: c.x + r * 0.7, y: c.y - r * 0.7 }].map(nat);
    const frame = (r, first) => send(...at(r).flatMap(([x, y], i) => [ev(3, 0x2f, i), ...(first ? [ev(3, 0x39, 500 + i)] : []), ev(3, 0x35, x), ev(3, 0x36, y), ...(first ? [ev(3, 0x3a, 512)] : [])]), ev(0, 0, 0));
    const n = 16, lines = [frame(from, true), 'sleep 0.05'];
    for (let i = 1; i <= n; i++) lines.push(frame(from + (to - from) * i / n), 'sleep 0.016');
    lines.push('sleep 0.08', send(...[0, 1].flatMap((i) => [ev(3, 0x2f, i), ev(3, 0x39, -1)]), ev(0, 0, 0)));
    await this.adb.shell(`su 0 sh -c ${quote(`exec 3>${this.touchPad}\n${lines.join('\n')}`)}`);
  }

  // ---- the keyboard
  async keyboard(page) {
    const t = await this.adb.shell('dumpsys window InputMethod | grep -E "touchable region|isVisible|isOnScreen"').catch(() => '');
    const r = /isVisible=true/.test(t) && /touchable region=SkRegion\(\((-?\d+),(-?\d+),(-?\d+),(-?\d+)\)/.exec(t);
    this.keyboardUp = !!(r && +r[4] - +r[2] > 200);
    const f = await page.evaluate(fieldInPage).catch(() => null);
    if (!this.keyboardUp) return f ? { shown: false, real: true, field: f.name, line: `"${f.name}" has the cursor and no on-screen keyboard is up` } : null;
    const g = await this.place(page), kind = { email: 'letters with @', url: 'letters for addresses', tel: 'telephone keys', number: 'numbers', search: 'letters with a search key' }[f?.type] || { numeric: 'numbers', decimal: 'numbers with a point', tel: 'telephone keys', email: 'letters with @', url: 'letters for addresses', search: 'letters with a search key', none: 'none: the page asks for none' }[f?.mode] || 'letters';
    this.covers = [0, g.seen, g.w, g.h - g.seen];
    return { shown: true, real: true, kind, field: f?.name || null, box: this.covers, left: `${g.seenW}x${g.seen} px of the page stay visible`, line: `Android's own keyboard is up${f ? ` for "${f.name}" (${kind})` : ''}: it leaves ${g.seenW}x${g.seen} px of the page visible (visualViewport says so to the page)` };
  }
  covered() { return this.keyboardUp && this.covers ? [{ name: 'the on-screen keyboard', box: this.covers, stuckOnly: true }] : []; }
  async untilKeyboard(page, up, ms = 4000) {
    for (const end = Date.now() + ms * this.k; Date.now() < end;) { await this.keyboard(page); if (this.keyboardUp === up) { await this.settled(page, up); return true; } await sleep(120); }
    return false;
  }
  // Chrome tells the page a moment later how much of it is left.
  async settled(page, up) {
    const whole = () => { const v = window.visualViewport; return innerHeight - (v ? v.height * v.scale : innerHeight) < 60; };
    for (const end = Date.now() + 1500 * this.k; Date.now() < end;) { if (await page.evaluate(whole).catch(() => !up) === !up) break; await sleep(80); }
    await sleep(150 * this.k);
    if (up) await this.keyboard(page);
  }
  async hideKeyboard(page) { await this.adb.shell('input keyevent 4'); return this.untilKeyboard(page, false); }
  // A field is tapped, the keyboard comes up, and the words go in key by key; what then stands in the field is read.
  async typeInto(page, loc, value, res) {
    await loc.scrollIntoViewIfNeeded({ timeout: 8000 });
    const wanted = String(value), fits = await loc.evaluate((el) => ({ text: el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|file|color|image|hidden|date|time|month|week|datetime-local)$/i.test(el.type)), kind: el.type || el.tagName.toLowerCase(), locked: !!(el.readOnly || el.disabled) }));
    if (fits.locked) throw new Error('This field cannot be typed into: the page has locked it.');
    if (!fits.text) {
      if (!/^(date|time|month|week|datetime-local|color|range)$/.test(fits.kind)) return loc.fill(wanted, { timeout: 8000 });   // the driver's words say what it is
      await loc.fill(wanted, { timeout: 8000 });
      res.typedHow = `a ${fits.kind} field has no keyboard on Android: a tap opens the phone's own picker ("tap", then "answer"). Here the value was put in directly`;
      return undefined;
    }
    const spot = async () => { const b = await loc.boundingBox(); return { x: b.x + Math.min(b.width / 2, 120), y: b.y + Math.min(b.height / 2, 24) }; };
    if (!await loc.evaluate((el) => (el.getRootNode().activeElement || document.activeElement) === el) || !this.keyboardUp) {
      await this.tap(page, await this.reach(page, await spot(), spot, res), res);
      if (!await this.untilKeyboard(page, true)) res.note = [res.note, 'the keyboard did not come up when the field was tapped'].filter(Boolean).join('; ');
    }
    if (await loc.evaluate(readField)) {
      await loc.evaluate((el) => { if (el.select) el.select(); else { const r = document.createRange(); r.selectNodeContents(el); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } });
      await this.adb.shell('input keyevent 67');
    }
    const keys = wanted.length <= 160 && /^[\x20-\x7e\n]*$/.test(wanted);
    if (keys) {
      const parts = wanted.split('\n');
      for (const [i, part] of parts.entries()) {
        if (i) await this.adb.shell('input keyevent 66');
        for (let k = 0; k < part.length; k += 40) await this.adb.shell(`input text ${quote(part.slice(k, k + 40).replace(/%s/g, '%%s').replace(/ /g, '%s'))}`, { timeout: 60000 });
      }
    } else { const cdp = await page.context().newCDPSession(page); await cdp.send('Input.insertText', { text: wanted }); await cdp.detach().catch(() => {}); }
    let holds = '';
    for (const end = Date.now() + 2000 * this.k; Date.now() < end;) { holds = await loc.evaluate(readField).catch(() => null); if (holds === null || holds.length >= wanted.length) break; await sleep(100); }
    res.typedHow = keys ? 'key by key, as from a keyboard; Android\'s own corrections and capitals, which a thumb on its keyboard would get, are not applied' : 'put in as one piece (long text, or characters without a key), as from the clipboard';
    if (holds !== null && holds.replace(/\r/g, '') !== wanted) {
      // Seen once on a busy machine: a key counted twice. A page may also change what is typed (a mask, capitals).
      const twice = keys && holds.length > wanted.length && [...new Set(wanted)].every((ch) => holds.includes(ch)) && holds.replace(/(.)\1+/g, '$1') === wanted.replace(/(.)\1+/g, '$1');
      if (twice) { await loc.evaluate((el) => el.select && el.select()); const cdp = await page.context().newCDPSession(page); await cdp.send('Input.insertText', { text: wanted }); await cdp.detach().catch(() => {}); res.typedHow += '. The busy machine counted a key twice, so the text was put in again in one piece'; } else res.fieldHolds = `after typing, the field holds "${holds.slice(0, 200)}", not exactly what was typed: the page changed it`;
    }
    return undefined;
  }

  // ---- what stands in front of the page
  // A quick look (about half a second), then the phone's own list of its screen where something seems to stand there.
  async look() {
    const t = await this.adb.shell(`dumpsys window | grep -m1 mCurrentFocus; dumpsys activity top | grep -oE "V[F.][A-Z.]{7} [^}]*app:id/(compositor_view_holder|modal_dialog[a-z_]*|sheet_container|bottom_sheet[a-z_]*|autofill_[a-z_]*|contextmenu[a-z_]*|dropdown[a-z_]*)" | head -8`).catch(() => '');
    const [, win = '', focus = ''] = /mCurrentFocus=Window\{(\S+) \S+ ([^}]+)\}/.exec(t) || [];
    this.away = !this.dialog && /launcher|nexuslauncher/i.test(focus);
    const known = /chrome/i.test(focus) && /compositor_view_holder/.test(t);   // Chrome's own screen was really read
    // A menu, a list or a picker comes in a window of its own, with the same name as Chrome's. (Views without a size
    // are only kept ready.)
    const quiet = known && win === this.mainWindow && !/modal_dialog|sheet_container|bottom_sheet/.test(t.replace(/^.*mCurrentFocus.*$/m, '').replace(/^.* 0,0-0,0 .*$/gm, '')) && !this.dialog;
    this.fresh = true;
    // Reading the whole screen takes two seconds. What was read once and held nothing is not read again while it looks the same.
    const same = t.replace(/#[0-9a-f]+/g, '');
    if (quiet || this.away || (!this.dialog && this.harmless.has(same))) { this.asked = null; return null; }
    const before = this.asked?.text;
    if (!before) await sleep(300 * this.k);   // a question that is only just coming in is not whole yet
    let xml = '';
    for (let i = 0; i < 2; i++) {
      await this.adb.shell('uiautomator dump /sdcard/bridge.xml', { timeout: 20000 }).catch(() => {});
      xml = await this.adb.shell('cat /sdcard/bridge.xml').catch(() => '');
      this.asked = inFront(readScreen(xml));
      if (!this.asked || !/ says$/.test(this.asked.text)) break;   // a page's message whose words had not been drawn yet
    }
    if (!this.asked && known && !/modal_dialog_view/.test(t) && /<node/.test(xml)) { this.harmless.add(same); this.mainWindow = win; }
    return this.asked;
  }
  question() {
    const q = this.asked;
    return q && { from: q.from, text: q.text, buttons: q.buttons.map((b) => b.label), line: `${q.from === 'Chrome' ? 'Chrome shows' : q.from === 'the phone' ? 'the phone asks' : `${q.from} is in front`}: "${q.text.slice(0, 300)}" (${q.buttons.slice(0, 8).map((b) => `"${b.label}"`).join(', ')}${q.buttons.length > 8 ? ', ...' : ''}). Answer with: answer "${q.buttons[0].label}"` };
  }
  async answer(want, res) {
    if (!want) throw new Error('answer needs the words of a button: answer "Allow" (or "back" to close what is in front with the back button)');
    const q = await this.look();
    if (/^back$/i.test(want)) { if (!q) throw new Error('Nothing stands in front of the page now.'); await this.adb.shell('input keyevent 4'); res.answered = `closed with the back button: "${q.text.slice(0, 120)}"`; } else {
      if (!q) throw new Error('Nothing of the phone\'s own stands in front of the page now, so there is nothing to answer.');
      const b = buttonFor(q, want);
      if (!b) throw new Error(`There is no "${want}" to press. In front of the page: "${q.text.slice(0, 200)}" (${q.buttons.slice(0, 12).map((x) => `"${x.label}"`).join(', ')}).`);
      await this.adb.shell(`input tap ${b.x} ${b.y}`);
      res.answered = `"${b.label}" to "${q.text.slice(0, 160)}"`;
    }
    await sleep(900 * this.k);
    this.fresh = false;
  }

  // A message of the page was heard before it could be seen.
  heard(d) { this.dialog = d; for (const f of this.waitingFor || []) f(); this.waitingFor = null; }
  // Something that cannot end while a message of the page stands in front of it (a page that loads).
  async unless(work) {
    let stop; const shown = new Promise((ok) => { stop = ok; });
    (this.waitingFor ??= []).push(stop); if (this.dialog) stop();
    work.catch(() => {});
    return Promise.race([work, shown]);
  }
  // A script that waits behind a message of the page: the step ends, and says so.
  async whileFree(work, what) {
    const got = await this.unless(work);
    if (this.dialog) throw new Error(`${what} waits: the page put a message on the screen meanwhile. Answer it (answer "OK").`);
    return got;
  }
  // Before a step: a question in front of the page wants its answer first.
  async standing(c) {
    if ((!this.asked && !this.dialog) || ['answer', 'observe', 'wait', 'end', 'back', 'evaluate'].includes(c.action)) {
      if (this.dialog && c.action === 'evaluate') throw new Error('A message of the page stands on the screen, and its script waits for the answer: answer "OK"');
      if (this.dialog && c.action === 'back') Object.assign(c, { action: 'answer', text: 'back' });
      return;
    }
    const q = await this.look();
    if (!q) { this.dialog = null; return; }
    throw new Error(`${q.from === 'Chrome' ? 'Chrome shows' : 'The phone asks'}: "${q.text.slice(0, 200)}". Answer it first: ${q.buttons.slice(0, 8).map((b) => `answer "${b.label}"`).join(' | ')}`);
  }

  // ---- pictures: the whole screen, one picture pixel for each CSS pixel
  async picture(tool) {
    let png = await this.adb.png();
    if (png.length < 1000) { await sleep(300); png = await this.adb.png(); }
    const b64 = await tool.evaluate(async ({ b, k }) => {
      const i = new Image(); await new Promise((ok, no) => { i.onload = ok; i.onerror = () => no(new Error('the phone gave no picture')); i.src = `data:image/png;base64,${b}`; });
      const c = Object.assign(document.createElement('canvas'), { width: Math.round(i.naturalWidth / k), height: Math.round(i.naturalHeight / k) }), g = c.getContext('2d');
      g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.86).split(',')[1];
    }, { b: png.toString('base64'), k: this.device.density / 160 });
    return Buffer.from(b64, 'base64');
  }
  // A file from the phone's Download folder, brought to this machine.
  async fetchFile(there, name) {
    let from = there && /^\//.test(there) ? there : null;
    for (let i = 0; !from && i < 20; i++) { const l = (await this.adb.shell('ls -t /sdcard/Download 2>/dev/null').catch(() => '')).split('\n').filter((f) => f && !/\.(crdownload|pending)/.test(f)); if (l[0]) from = `/sdcard/Download/${l[0]}`; else await sleep(300); }
    if (!from) throw new Error(`Chrome saved "${name}" on the phone, and it is not in the phone's Download folder`);
    const to = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-phone-')), 'file');
    await this.adb.run(['pull', from, to], { timeout: 60000 });
    return to;
  }

  // ---- settings of the phone
  async setting(kind, value, page) {
    const v = String(value ?? '').toLowerCase().trim(), one = (list) => { if (!list.includes(v)) throw new Error(`${kind} takes ${list.join(' | ')}${v ? ` (not "${v}")` : ''}.`); };
    const until = async (fn, arg, ms = 8000) => { for (const end = Date.now() + ms * this.k; Date.now() < end;) { if (await page.evaluate(fn, arg).catch(() => false)) return true; await sleep(150); } return false; };
    if (kind === 'orientation') {
      one(['portrait', 'landscape']);
      this.state.orientation = v;
      await this.adb.shell(`cmd window user-rotation lock ${v === 'landscape' ? 1 : 0}`);
      if (!await until((on) => (innerWidth > innerHeight) === on, v === 'landscape')) { this.state.orientation = undefined; throw new Error('The phone was turned, and the page did not turn with it within 8 s.'); }
      await sleep(700 * this.k); await this.measure(); if (this.stage) await this.stage.turn(v === 'landscape');
      const g = await page.evaluate(() => [innerWidth, innerHeight]);
      return `the phone is held ${v === 'landscape' ? 'on its side' : 'upright'}: Chrome leaves the page ${g.join('x')} px`;
    }
    if (kind === 'colors') {
      one(['dark', 'light']);
      await this.adb.shell(`cmd uimode night ${v === 'dark' ? 'yes' : 'no'}`);
      const told = await until((d) => matchMedia('(prefers-color-scheme: dark)').matches === d, v === 'dark');
      return `Android's own setting is ${v}: the phone, Chrome and its bars change, and ${told ? 'the page is told' : 'the page was not told within 8 s'}`;
    }
    if (kind === 'motion') {
      one(['reduced', 'normal']);
      this.state.motion = v === 'reduced' ? v : undefined;
      const n = v === 'reduced' ? 0 : 1;
      await this.adb.shell(['animator_duration_scale', 'transition_animation_scale', 'window_animation_scale'].map((s) => `settings put global ${s} ${n}`).join('; '));
      const told = await until((d) => matchMedia('(prefers-reduced-motion: reduce)').matches === d, v === 'reduced');
      return v === 'reduced' ? `"Remove animations" is on in Android's settings${told ? '' : ', and the page was not told within 8 s'}` : 'Android shows its animations again';
    }
    if (kind === 'offline') {
      await this.adb.shell(`cmd connectivity airplane-mode ${value ? 'enable' : 'disable'}`);
      this.state.offline = !!value;
      const told = await until((on) => navigator.onLine === on, !value, 20000);
      return value ? `aeroplane mode is on: the phone has no connection at all${told ? ', and the page is told that it is offline' : ''}. A transfer that was under way breaks off, as in real life` : `aeroplane mode is off: the phone is connected again${told ? '' : ' (the page was not told within 20 s)'}`;
    }
    throw new Error(`"${kind}" is not a setting of this phone.`);
  }
  // Android's font size. Chrome starts afresh with it, so the caller opens the page again.
  textsize(value) {
    const v = String(value ?? '').toLowerCase().trim(), pct = v === 'normal' ? 100 : v === 'larger' ? 130 : v === 'largest' ? 200 : Number(v.replace(/%$/, ''));
    if (!(pct >= 85 && pct <= 200)) throw new Error('textsize takes what Android offers: 85 to 200 (percent), or larger (130), largest (200), normal.');
    return pct;
  }

  // ---- the camera: a loopback device of the machine that the phone's back camera looks at
  async film(camera, tool) {
    if (!this.home || !await fs.stat(path.join(this.home, 'cameras')).catch(() => null)) throw new Error('The machine under this phone could not provide a camera this time, so the phone\'s camera shows Android\'s own test scene. The other modes have a stand-in camera (docs/camera.md).');
    this.stage ??= await new Stage({ to: path.join(this.home, 'camera.sock') }).open(camera, tool);
    await this.stage.turn(this.state.orientation === 'landscape');
    await this.stage.show();
  }

  // ---- the stamp
  conditions(m) {
    const s = this.state, d = this.device;
    setCondition('orientation', s.orientation ? setting(s.orientation, REAL) : null);
    if (s.offline) setCondition('network', setting('offline (aeroplane mode)', REAL));
    setCondition('textsize', s.textsize ? setting(`${s.textsize}`, REAL) : null);
    setCondition('location', this.location ? setting(this.location, EMULATED) : null);
    setCondition('background', this.away ? setting("Chrome is in the background (the phone's home screen is in front)", REAL) : null);
    setCondition('reader', this.reader?.used ? setting("a stand-in's", EMULATED) : null);
    const x = m || { window: ['?', '?'], pixelRatio: d.density / 160 };
    return stamp('android', {
      os: setting(`Android ${this.version}`, REAL), browser: setting(`Chrome ${this.chromeVersion}`, REAL),
      device: setting(`${d.name} (${d.words}), Google's emulator`, EMULATED), screen: setting(`${d.width}x${d.height}`, EMULATED),
      window: setting(x.window.join('x'), REAL), scale: setting(Math.round(x.pixelRatio * 100), EMULATED, { by: "the phone's screen density" }), pixelRatio: setting(x.pixelRatio, REAL), scrollbar: setting(x.scrollbar || 0, REAL),
      contrast: setting(x.forcedColors ? 'on' : 'off', REAL), colours: setting(x.dark ? 'dark' : 'light', REAL), input: setting("a finger on the phone's screen", REAL),
    });
  }

  // ---- one step. True: done here. False: the shared engine does it.
  async step(c, res, e) {
    this.fresh = false;
    const page = e.page(), k = (ms) => sleep(Number(c.waitMs) || ms * this.k), vp = async () => page.evaluate(factsInPage);
    const point = async (t, what) => { const p = await e.pointFor(t); if (!p) throw new Error(`${what} needs a target: an element number from observe, text, a selector, or x and y`); return p; };
    if (CANNOT[c.action]) throw new Error(`${c.action}: ${CANNOT[c.action]}.`);
    if (c.secret) throw new Error(`type secret:${c.secret}: ${CANNOT.signin}.`);
    if (this.away && !['foreground', 'background', 'observe', 'wait', 'end', 'evaluate'].includes(c.action)) throw new Error('Chrome is in the background: the phone\'s home screen is in front. "foreground" opens Chrome again.');
    switch (c.action) {
      case 'tap': case 'click': {
        const again = c.x === undefined ? () => e.pointFor(c) : null;
        const p = await this.reach(page, await point(c, c.action), again, res);
        await e.touched(p, c, res);
        await this.tap(page, p, res);
        await k(700); return true;
      }
      case 'type': case 'fill': {
        const loc = await e.typeInto(c, res, (l, value) => this.typeInto(page, l, value, res));
        if (c.submit) await this.adb.shell('input keyevent 66'); void loc;
        await k(400); return true;
      }
      case 'press': {
        const key = String(c.key || 'Enter'), code = KEYS[key.toLowerCase()];
        if (code) await this.adb.shell(`input keyevent ${code}`);
        else if (/^[\x21-\x7e]$/.test(key)) await this.adb.shell(`input text ${quote(key)}`);
        else return false;
        await k(400); return true;
      }
      case 'swipe': {
        const g = await vp(), dir = String(c.direction || 'up').toLowerCase(), a = (await e.pointFor(c)) || { x: g.left + g.seenW / 2, y: g.top + g.seen * (dir === 'up' ? 0.75 : dir === 'down' ? 0.25 : 0.5) };
        const far = Number(c.distance) || Math.round((dir === 'up' || dir === 'down' ? g.seen : g.seenW) * 0.5), d = { up: [0, -far], down: [0, far], left: [-far, 0], right: [far, 0] }[dir];
        if (!d) throw new Error('direction must be up | down | left | right');
        await this.drag(page, a, { x: Math.min(Math.max(a.x + d[0], g.left + 24), g.left + g.seenW - 24), y: Math.min(Math.max(a.y + d[1], g.top + 4), g.top + g.seen - 4) }, Number(c.durationMs) || 250);
        res.method = 'a finger on the screen (the page goes on scrolling with its momentum)';
        await k(900); return true;
      }
      case 'scroll': {
        if ((c.to !== undefined && c.to !== null) || c.ref !== undefined || c.selector || c.text) return false;
        const g = await vp(); let left = Number(c.dy) || Math.round(g.seen * 0.8);
        const x = g.left + g.seenW / 2, max = g.seen * 0.7;
        for (let i = 0; Math.abs(left) > 4 && i < 8; i++) { const d = Math.max(-max, Math.min(max, left)); const y = g.top + (d > 0 ? g.seen * 0.85 : g.seen * 0.15); await this.drag(page, { x, y }, { x, y: y - d }, 700); left -= d; }
        res.method = 'a slow finger on the screen, so nearly no momentum';
        await k(600); return true;
      }
      case 'drag': {
        if (!c.from || !c.to) throw new Error('drag needs where to put the finger down and where to lift it: drag 5 to 9, drag "Item A" to "Item C", drag 100,200 to 100,500');
        const [a, b] = await e.bothEnds((t) => point(t, t === c.from ? 'drag (from)' : 'drag (to)'), c.from, c.to), g = await this.place(page), hold = Number(c.hold ?? c.holdMs) || 0, ms = Number(c.ms ?? c.durationMs) || 600, A = g.at(a), B = g.at(b), n = 14;
        const move = Array.from({ length: n }, (_, i) => `input motionevent MOVE ${Math.round(A.x + (B.x - A.x) * (i + 1) / n)} ${Math.round(A.y + (B.y - A.y) * (i + 1) / n)}`);
        const heard = await this.finger(page, [`input motionevent DOWN ${A.x} ${A.y}`, ...(hold ? [`sleep ${hold / 1000}`] : []), ...(ms > 1500 ? move.flatMap((m) => [m, `sleep ${(ms / n / 1000).toFixed(3)}`]) : move), 'sleep 0.1', `input motionevent UP ${B.x} ${B.y}`].join('; '));
        const why = this.felt(heard, a); if (why) res.note = why;
        const r = (p) => [Math.round(p.x), Math.round(p.y)], stolen = heard && heard.some((h) => h.type === 'touchcancel');
        res.gesture = { did: 'drag', with: 'a finger on the phone\'s screen', from: r(a), to: r(b), heldMs: hold, line: `dragged with a finger from ${r(a).join(',')} to ${r(b).join(',')}${hold ? `, after holding it ${hold} ms` : ''}${stolen ? '; Chrome took the finger for scrolling (the page got touchcancel)' : ''}` };
        await k(500); return true;
      }
      case 'longpress': {
        const p = await point(c, 'longpress'), at = (await this.place(page)).at(p), hold = Math.min(Math.max(Number(c.hold ?? c.holdMs ?? c.ms) || 800, 500), 5000);
        await e.touched(p, c, res);
        const heard = await this.finger(page, `input swipe ${at.x} ${at.y} ${at.x} ${at.y} ${hold}`), menu = heard && heard.find((h) => h.type === 'contextmenu'), off = this.felt(heard, p);
        if (off) res.note = off;
        await k(700);
        const picked = await page.evaluate(() => String(getSelection()).trim().slice(0, 80)).catch(() => ''), q = await this.look();
        res.gesture = { did: 'long press', heldMs: hold, contextmenu: menu ? (menu.taken ? 'sent, and the page kept it for itself' : 'sent') : 'not sent', ...(picked ? { selected: picked } : {}),
          line: `a finger rested ${hold} ms on ${res.tapped || 'that place'}; ${q ? `Chrome opened its own menu: ${q.buttons.slice(0, 8).map((b) => `"${b.label}"`).join(', ')} (answer with one of them, or "back")` : picked ? `"${picked}" is selected, with Android's own handles and its bar (Copy, Share, ...) in the picture` : menu && menu.taken ? 'the page kept the press for itself, so Chrome opened no menu' : 'no menu opened'}` };
        return true;
      }
      case 'pinch': {
        const g = await vp(), dir = String(c.direction || c.value || 'out').toLowerCase();
        if (!['in', 'out', 'reset'].includes(dir)) throw new Error('pinch takes out (enlarge), in (reduce) or reset.');
        const p = (dir !== 'reset' && await e.pointFor(c)) || { x: g.left + g.seenW / 2, y: g.top + g.seen / 2 }, f = Math.min(Math.max(Number(c.factor ?? c.by) || 2, 1.1), 5);
        const factor = dir === 'out' ? f : dir === 'in' ? 1 / f : 0.2;
        await page.evaluate(listenInPage).catch(() => {});
        for (let i = 0; i < (dir === 'reset' ? 3 : 1); i++) { await this.pinch(page, p, factor); await sleep(350 * this.k); if ((await vp()).scale <= 1.01) break; }
        const heard = await page.evaluate(heardInPage).catch(() => null) || [], h = await vp(), taken = heard.some((x) => x.taken), two = Math.max(0, ...heard.map((x) => x.fingers));
        res.gesture = { did: `pinch ${dir}`, fingersSeenByPage: two, pageTookIt: taken, scale: [+g.scale.toFixed(2), +h.scale.toFixed(2)], zoomed: Math.abs(h.scale - g.scale) > 0.02,
          line: `two fingers on the screen: the page went from ${Math.round(g.scale * 100)}% to ${Math.round(h.scale * 100)}%${taken ? '; the page handled the fingers itself' : Math.abs(h.scale - g.scale) > 0.02 ? '' : '; Chrome did not enlarge it (the page forbids it, or it was at its limit)'}` };
        await k(300); return true;
      }
      case 'pull': {
        const g = await this.place(page), before = g.y;
        await page.evaluate(listenInPage).catch(() => {});
        await this.drag(page, { x: g.left + g.seenW / 2, y: g.top + 30 }, { x: g.left + g.seenW / 2, y: g.top + Math.min(g.seen - 20, 480) }, 700);
        await sleep(1800 * this.k);
        const h = await vp().catch(() => ({ born: 0, y: 0 })), reloaded = h.born !== g.born;
        res.gesture = { did: 'pull', atTop: before <= 0, reloaded, line: before > 0 ? `the page was ${before} px down, so the pull scrolled it (to ${h.y} px); Chrome refreshes only at the very top` : reloaded ? 'Chrome\'s own pull-to-refresh loaded the page again' : 'Chrome did not refresh the page: it forbids it (overscroll-behavior), or handles the pull itself' };
        if (reloaded) await e.loaded();
        await k(400); return true;
      }
      case 'back': case 'edgeswipe': {
        const was = await page.evaluate(openThingsInPage).catch(() => []), url = page.url(), g = await this.place(page), up = this.keyboardUp || (await this.keyboard(page), this.keyboardUp);
        if (c.action === 'edgeswipe') { const y = Math.round(g.pageTop + g.h * g.dpr / 2); await this.adb.shell(`input swipe 1 ${y} ${Math.round(this.screen.width * 0.55)} ${y} 150`); } else await this.adb.shell('input keyevent 4');
        await k(900);
        const how = c.action === 'edgeswipe' ? "Android's back gesture (a swipe from the edge)" : "Android's back button";
        if (up) { await this.keyboard(page); if (!this.keyboardUp) { res.gesture = { did: 'closed the keyboard', line: `${how} closed the keyboard; the page stays as it is` }; return true; } }
        await this.look();
        if (this.away) { res.gesture = { did: 'left the site', line: `${how} left Chrome: there was no page before this one, so the phone's home screen is in front ("foreground" opens Chrome again)` }; return true; }
        const now = page.isClosed() ? [] : await page.evaluate(openThingsInPage).catch(() => []), h = page.isClosed() ? null : await vp().catch(() => null);
        if (h && h.born !== g.born) { res.gesture = { did: 'went to the page before', from: url, to: page.url(), openBefore: was, line: `${how} loaded the page before (${page.url()})${was.length ? `, although ${was[was.length - 1].kind} "${was[was.length - 1].label}" was open` : ''}` }; await e.loaded(); return true; }
        if (page.isClosed()) { res.gesture = { did: 'closed the tab', line: `${how} closed this tab` }; return true; }
        const shut = was.filter((w) => !now.some((n) => sameThings(n, w)));
        res.gesture = shut.length ? { did: 'closed it', closed: shut, address: page.url() !== url ? 'changed' : 'the same', line: `${how} closed ${shut[shut.length - 1].kind} "${shut[shut.length - 1].label}"; the page stays` }
          : page.url() !== url ? { did: 'went to the view before', from: url, to: page.url(), line: `${how} changed the page's own view (the address went from ${url} to ${page.url()}, without a new page)` }
            : { did: 'nothing to be seen', line: `${how} was pressed and nothing changed on the page` };
        return true;
      }
      case 'answer': await this.answer(c.text ?? c.value, res); return true;
      case 'keyboard': {
        const what = String(c.value ?? c.name ?? '').toLowerCase();
        if (what && what !== 'hide') throw new Error('keyboard takes "hide" (the person closes the keyboard), or nothing (say which keyboard is up). A keyboard opens when a text field is tapped.');
        await this.keyboard(page);
        if (what === 'hide') res.keyboardHidden = this.keyboardUp ? (await this.hideKeyboard(page), 'the keyboard was closed with the back button; the cursor stays in the field') : 'no keyboard was up';
        return true;
      }
      case 'orientation': case 'colors': case 'colours': case 'motion': {
        res.live = { said: [await this.setting(c.action === 'colours' ? 'colors' : c.action, c.value ?? c.name ?? c.to, page)] };
        await k(400); return true;
      }
      case 'network': {
        const v = String(c.value ?? c.name ?? c.to ?? '').toLowerCase();
        if (v === 'offline') { res.live = { said: [await this.setting('offline', true, page)] }; await k(400); return true; }
        if (this.state.offline) { const said = await this.setting('offline', false, page); setCondition('network', null); if (v === 'online') { res.live = { said: [said] }; await k(400); return true; } }
        return false;   // slower connections: Chrome's own brake, as in the other modes (live.mjs)
      }
      case 'textsize': {
        const pct = this.textsize(c.value ?? c.name ?? c.to), before = await page.evaluate(textHeightInPage).catch(() => 0);
        this.state.textsize = pct === 100 ? undefined : pct;
        await this.adb.shell(`settings put system font_scale ${pct / 100}`);
        await sleep(1500 * this.k);
        await e.reopen();
        const after = await e.page().evaluate(textHeightInPage).catch(() => 0), grew = before && after ? Math.round(after / before * 100) : null;
        res.live = { said: [`Android's font size is ${pct}%: the phone and Chrome's own bars and questions follow it. Chrome started afresh with it and the page was loaded again${grew === null ? '' : Math.abs(grew - 100) < 4 ? '; the page\'s own text stayed the size it was, because Chrome leaves pages alone' : `; the page's text is ${grew}% of what it was`}`] };
        return true;
      }
      case 'background': {
        const n = Number(c.value ?? c.seconds) || 0;
        await this.adb.shell('input keyevent 3'); await sleep(900 * this.k); this.away = true;
        res.live = { said: ["the home button was pressed: the phone's home screen is in front and Chrome is in the background (the page is told that it is hidden)"] };
        if (n > 0) { await sleep(Math.min(n, 300) * 1000); await this.front(); await sleep(1200 * this.k); this.away = false; res.live.said.push(`Chrome was opened again after ${Math.min(n, 300)} s`); }
        return true;
      }
      case 'foreground': { const was = this.away; await this.front(); await sleep(1200 * this.k); this.away = false; res.live = { said: [was ? 'Chrome was opened again: the page is told that it is visible' : 'Chrome was already in front'] }; return true; }
      case 'location': await this.locate(c.value, res); return true;
      default: return false;
    }
  }
  async placeInChrome() { const [latitude, longitude] = this.location.split(',').map(Number); if (this.context) await this.context.setGeolocation({ latitude, longitude, accuracy: 20 }); }
  async drag(page, a, b, ms) { const g = await this.place(page), A = g.at(a), B = g.at(b); await this.adb.shell(`input swipe ${A.x} ${A.y} ${B.x} ${B.y} ${Math.round(ms)}`, { timeout: 30000 }); }
  async locate(value, res) {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(value ?? ''));
    if (!m) throw new Error('On Android, location takes a place: location 48.8584,2.2945. Whether a page may know it is the phone\'s own question, which comes up when the page asks; then: answer "While using the app" (or the other answer).');
    if (Math.abs(+m[1]) > 90 || Math.abs(+m[2]) > 180) throw new Error('location takes a place as LAT,LON: -90 to 90, -180 to 180.');
    // For the phone's GPS, and for Chrome itself: Google's own location service, which Chrome asks, does not know the emulator's place.
    await this.adb.run(['emu', 'geo', 'fix', m[2], m[1]]).catch(() => {});
    this.location = `${m[1]},${m[2]}`;
    await this.placeInChrome();
    if (res) res.live = { said: [`the phone is at ${this.location} now`] };
  }
}

// ---------------------------------------------------------------------------- what the phone's camera sees
// The pictures of the shared camera (camera.mjs) are drawn on a page of the machine's own browser and written to a
// camera device of the machine (android/feed.py, started with the phone); the emulator hands that device to Android
// as the phone's back camera.
export class Stage {
  constructor({ to }) { this.to = to; this.wide = false; }
  async open(camera, tool) {
    this.camera = camera; this.context = await tool.newContext({ viewport: { width: 700, height: 700 } });
    await camera.install(this.context);
    this.page = await this.context.newPage();
    await this.page.route('**/*', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><video muted playsinline></video>' }));
    await this.page.goto('https://camera.invalid/');
    this.feed = net.createConnection(this.to);
    this.feed.on('error', (e) => { this.trouble = e.message; }); this.feed.on('close', () => { this.trouble ??= 'closed'; });
    return this;
  }
  async turn(wide) { if (wide === this.wide) return; this.wide = wide; if (this.running) await this.show(); }
  // The drawn camera's picture, as the bytes the device takes (YUYV, 1280x960).
  async show() {
    await this.camera.push([this.page]);   // the page keeps what it was last told to show
    await this.page.evaluate(async (wide) => {
      const v = document.querySelector('video');
      if (v.srcObject) v.srcObject.getTracks().forEach((t) => t.stop());
      v.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: wide ? 1280 : 720 }, height: { ideal: 960 } } });
      await v.play();
      const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 960 }), g = c.getContext('2d', { willReadFrequently: true });
      window.frame = () => {
        // Held upright, the phone takes the upright part at the left of the wide picture (seen in this emulator).
        const w = wide ? 1280 : 720, k = Math.max(w / v.videoWidth, 960 / v.videoHeight), sw = w / k, sh = 960 / k;
        g.fillStyle = '#777'; g.fillRect(0, 0, 1280, 960);
        g.drawImage(v, (v.videoWidth - sw) / 2, (v.videoHeight - sh) / 2, sw, sh, 0, 0, w, 960);
        const d = g.getImageData(0, 0, 1280, 960).data, o = new Uint8Array(1280 * 960 * 2);
        for (let i = 0, j = 0; i < d.length; i += 8, j += 4) {
          const r = (d[i] + d[i + 4]) / 2, gr = (d[i + 1] + d[i + 5]) / 2, b = (d[i + 2] + d[i + 6]) / 2;
          o[j] = 16 + 0.257 * d[i] + 0.504 * d[i + 1] + 0.098 * d[i + 2]; o[j + 2] = 16 + 0.257 * d[i + 4] + 0.504 * d[i + 5] + 0.098 * d[i + 6];
          o[j + 1] = 128 - 0.148 * r - 0.291 * gr + 0.439 * b; o[j + 3] = 128 + 0.439 * r - 0.368 * gr - 0.071 * b;
        }
        let s = ''; for (let i = 0; i < o.length; i += 32768) s += String.fromCharCode.apply(null, o.subarray(i, i + 32768));
        return btoa(s);
      };
    }, this.wide);
    await sleep(300);
    const moving = () => (this.camera.state.look || {}).moving || (this.camera.state.sources || []).some((s) => /video/.test(s.kind || s.type || ''));
    const send = async () => { const b = Buffer.from(await this.page.evaluate(() => window.frame()), 'base64'); if (this.trouble) throw new Error(`the machine's camera device stopped (${this.trouble})`); this.feed.write(b); };
    await send();
    if (!this.running) {
      this.running = true;
      (async () => { while (this.running) { await sleep(moving() ? 150 : 1500); if (this.running) await send().catch(() => {}); } })();
    }
  }
  async close() { this.running = false; this.feed?.destroy(); await this.context?.close().catch(() => {}); }
}

// Chrome on the phone as Playwright sees it, with none of the settings Playwright puts on browsers it starts itself.
export const connectWith = (chromium) => (url) => chromium.connectOverCDP(url, { timeout: 10000, noDefaults: true });
