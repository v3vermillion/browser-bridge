// Real touches on the simulated iPhone: Apple's own UI-test framework (XCTest) puts a finger on the screen, through
// WebDriverAgent (Appium, open source), which runs on the phone as an app. Safari cannot tell it from a person:
// the page gets touchstart, touchend and click, a long press is a long press, a swipe scrolls with momentum and
// folds the address bar. Places are points on the phone's screen. No packages.
import { sleep } from './wait.mjs';

export const RUNNER = 'com.facebook.WebDriverAgentRunner.xctrunner';

const SAFARI = 'com.apple.mobilesafari', HOME = 'com.apple.springboard';

// While a phone that was just switched on is still busy with itself, one answer has taken more than 30 s.
const START = 120000;

export class Touch {
  constructor({ port = 8100 } = {}) { this.at = `http://127.0.0.1:${port}`; this.base = HOME; }
  async ask(method, where, body, ms = 60000) {
    // One step asks many small things. Once the service has let one go unanswered, it is asked for a sign of life
    // before the next, so that a step says after a minute that it is stuck instead of waiting out each of them.
    if (this.silent) {
      if (!await fetch(`${this.at}/status`, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false)) throw Object.assign(new Error('the phone\'s touch service has stopped answering, so nothing on the phone can be touched or looked for. Try the step again; if it stays so, end the session and start another'), { kind: 'timeout' });
      this.silent = false;
    }
    this.now = `${method} ${where.replace(/^\/session\/[^/]*/, '')} since ${new Date().toISOString()}`;
    const j = await fetch(this.at + where, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) }).then((r) => r.json())
      .catch((e) => { if (e.name === 'TimeoutError' && where !== '/status') this.silent = true; throw e.name === 'TimeoutError' ? Object.assign(new Error(`the phone did not answer the touch service's request "${where.replace(/^\/session\/[^/]*/, '')}" within ${Math.round(ms / 1000)} s (it is very busy, or stuck)`), { kind: 'timeout' }) : e; });
    if (j.value && j.value.error) throw Object.assign(new Error(String(j.value.message || j.value.error).split('\n')[0].slice(0, 240)), { kind: j.value.error });
    return j;
  }
  // Started by the phone (simctl launch); this waits until it answers and opens its session.
  async ready(ms = 180000) {
    for (const until = Date.now() + ms; ; await sleep(400)) {
      try { if ((await this.ask('GET', '/status', null, 5000)).value?.ready) break; } catch { /* not up yet */ }
      if (Date.now() > until) throw new Error(`the touch service did not start within ${ms / 1000} s`);
    }
    this.id = (await this.ask('POST', '/session', { capabilities: { alwaysMatch: { shouldWaitForQuiescence: false } } }, START)).sessionId;
    // Without these it waits before every touch until nothing on the screen moves: a page with an animation never stops.
    await this.ask('POST', this.s('/appium/settings'), { settings: { waitForIdleTimeout: 0, animationCoolOffTimeout: 0, snapshotMaxDepth: 60, defaultActiveApplication: this.base, shouldUseCompactResponses: false, elementResponseAttributes: 'type,label,rect' } }, START);
  }
  s(where) { return `/session/${this.id}${where}`; }
  fingers(...tracks) {
    return this.ask('POST', this.s('/actions'), { actions: tracks.map((actions, i) => ({ type: 'pointer', id: `finger${i + 1}`, parameters: { pointerType: 'touch' }, actions })) }, 60000);
  }
  tap(x, y, holdMs = 60) { return this.fingers([{ type: 'pointerMove', duration: 0, x, y }, { type: 'pointerDown', button: 0 }, { type: 'pause', duration: holdMs }, { type: 'pointerUp', button: 0 }]); }
  // From one place to another. hold: how long the finger rests first (picks a thing up); rest: before it lifts
  // (a finger that stops before lifting leaves no momentum).
  swipe(x1, y1, x2, y2, { ms = 250, hold = 0, rest = 0 } = {}) {
    return this.fingers([{ type: 'pointerMove', duration: 0, x: x1, y: y1 }, { type: 'pointerDown', button: 0 }, ...(hold ? [{ type: 'pause', duration: hold }] : []),
      { type: 'pointerMove', duration: ms, x: x2, y: y2 }, ...(rest ? [{ type: 'pause', duration: rest }] : []), { type: 'pointerUp', button: 0 }]);
  }
  // The swipe that goes back starts at the very edge of the glass (0; from 1 it is an ordinary swipe), and iOS wants to
  // see it under way: places in between, at a brisk pace. A slow one, or one with few places, is often not taken for it.
  edge(width, y) {
    return this.fingers([{ type: 'pointerMove', duration: 0, x: 0, y }, { type: 'pointerDown', button: 0 }, ...[0.1, 0.35, 0.65, 0.9].map((part) => ({ type: 'pointerMove', duration: 80, x: width * part, y })), { type: 'pointerUp', button: 0 }]);
  }
  // The entries of a menu iOS has opened over the page (a long press, a select, a file field), as a person reads them.
  async menu() {
    const all = await this.find('class chain', '**/XCUIElementTypeCollectionView/**/XCUIElementTypeButton[`visible == 1`]', 14).catch(() => []);
    return [...new Set(all.map((x) => x.label.trim()).filter(Boolean))];
  }
  pinch(x, y, factor, ms = 400) {
    const near = 30, far = Math.min(150, near * Math.max(factor, 1 / factor)), [a, b] = factor >= 1 ? [near, far] : [far, near];
    const one = (k) => [{ type: 'pointerMove', duration: 0, x, y: y + k * a }, { type: 'pointerDown', button: 0 }, { type: 'pointerMove', duration: ms, x, y: y + k * b }, { type: 'pause', duration: 80 }, { type: 'pointerUp', button: 0 }];
    return this.fingers(one(-1), one(1));
  }
  keys(text) { return this.ask('POST', this.s('/wda/keys'), { value: [...text] }, 30000 + text.length * 200); }
  // The home screen of an iPhone does not turn, and a place on it would be another one than in Safari: held on its
  // side, the slower way.
  async turn(landscape) {
    await this.inSafari(() => this.ask('POST', this.s('/orientation'), { orientation: landscape ? 'LANDSCAPE' : 'PORTRAIT' }));
    this.base = landscape ? SAFARI : HOME;
    await this.look(this.base);
  }
  home() { return this.ask('POST', '/wda/homescreen', {}); }
  safari() { return this.ask('POST', this.s('/wda/apps/activate'), { bundleId: SAFARI }, START); }
  async front() { return (await this.ask('GET', '/wda/activeAppInfo')).value?.bundleId; }
  // Before anything it is asked, the service has iOS describe every part of the app it looks at, and a long page has
  // hundreds: a tap took 2.5 s there and a drag 17 s. A finger needs none of that, so the app looked at is the home
  // screen (it lies behind everything and has little on it), and Safari only while something of its own is looked for.
  look(app) { return this.ask('POST', this.s('/appium/settings'), { settings: { defaultActiveApplication: app } }); }
  async inSafari(fn) {
    if (this.base === SAFARI) return fn();
    await this.look(SAFARI);
    try { return await fn(); } finally { await this.look(this.base).catch(() => {}); }
  }
  // What VoiceOver would find in Safari, page included: [{ id, label, rect }]. by: 'class name' (a kind of thing,
  // several times faster), 'predicate string' (Apple's own query language) or 'class chain'.
  async find(by, value, limit = 400) {
    const r = await this.inSafari(() => this.ask('POST', this.s('/elements'), { using: by, value }, 60000));
    return (r.value || []).slice(0, limit).filter((e) => e.rect).map((e) => ({ id: Object.values(e).find((v) => typeof v === 'string' && /^[0-9A-F]{8}-/.test(v)), label: e.label || '', rect: e.rect }));
  }
  kind(name, limit) { return this.find('class name', `XCUIElementType${name}`, limit); }
  // The question in front, in the app looked at now: { text, buttons } or null.
  async alert() {
    try {
      const text = (await this.ask('GET', this.s('/alert/text'), null, 60000)).value;
      return { text, buttons: (await this.ask('GET', this.s('/wda/alert/buttons'), null, 60000)).value || [] };
    } catch (e) { if (/no such alert/.test(e.kind || '')) return null; throw e; }
  }
  // One of the phone itself (camera, location): the home screen's program shows it. And one of Safari or of the page
  // (download this file?, alert, confirm).
  async systemQuestion() {
    const swap = this.base !== HOME;
    if (swap) await this.look(HOME);
    try {
      const some = (await this.ask('POST', this.s('/elements'), { using: 'class name', value: 'XCUIElementTypeAlert' })).value || [];
      const q = some.length ? await this.alert() : null;
      return q && { ...q, app: HOME };
    } finally { if (swap) await this.look(this.base).catch(() => {}); }
  }
  async safariQuestion() { const q = await this.inSafari(() => this.alert()); return q && { ...q, app: SAFARI }; }
  async press(button, q) {
    if (q.app !== this.base) await this.look(q.app);
    try { return await this.ask('POST', this.s('/alert/accept'), { name: button }, 60000); } finally { if (q.app !== this.base) await this.look(this.base).catch(() => {}); }
  }
  async picture() { return Buffer.from((await this.ask('GET', '/screenshot', null, 60000)).value, 'base64'); }
}
