// Real touches on the simulated iPhone: Apple's own UI-test framework (XCTest) puts a finger on the screen, through
// WebDriverAgent (Appium, open source), which runs on the phone as an app. Safari cannot tell it from a person:
// the page gets touchstart, touchend and click, a long press is a long press, a swipe scrolls with momentum and
// folds the address bar. Places are points on the phone's screen. No packages.
import { sleep } from './wait.mjs';

export const RUNNER = 'com.facebook.WebDriverAgentRunner.xctrunner';

export class Touch {
  constructor({ port = 8100 } = {}) { this.at = `http://127.0.0.1:${port}`; }
  async ask(method, where, body, ms = 30000) {
    const r = await fetch(this.at + where, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) });
    const j = await r.json();
    if (j.value && j.value.error) throw Object.assign(new Error(String(j.value.message || j.value.error).split('\n')[0].slice(0, 240)), { kind: j.value.error });
    return j;
  }
  // Started by the phone (simctl launch); this waits until it answers and opens its session.
  async ready(ms = 180000) {
    for (const until = Date.now() + ms; ; await sleep(400)) {
      try { if ((await this.ask('GET', '/status', null, 5000)).value?.ready) break; } catch { /* not up yet */ }
      if (Date.now() > until) throw new Error(`the touch service did not start within ${ms / 1000} s`);
    }
    this.id = (await this.ask('POST', '/session', { capabilities: { alwaysMatch: { shouldWaitForQuiescence: false } } })).sessionId;
    // Without these it waits before every touch until nothing on the screen moves: a page with an animation never stops.
    await this.ask('POST', this.s('/appium/settings'), { settings: { waitForIdleTimeout: 0, animationCoolOffTimeout: 0, snapshotMaxDepth: 60, defaultActiveApplication: 'com.apple.mobilesafari' } });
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
  // The swipe that goes back starts at the very edge of the glass; Apple's own drag gesture is taken for one there.
  edge(width, y) { return this.ask('POST', this.s('/wda/dragfromtoforduration'), { fromX: 0, fromY: y, toX: width * 0.9, toY: y, duration: 0.05 }); }
  // The entries of a menu iOS has opened over the page (a long press, a select, a file field), as a person reads them.
  async menu() {
    const r = await this.ask('POST', this.s('/elements'), { using: 'class chain', value: '**/XCUIElementTypeCollectionView/**/XCUIElementTypeButton[`visible == 1`]' }).catch(() => ({ value: [] }));
    const all = await Promise.all((r.value || []).slice(0, 14).map((e) => this.ask('GET', this.s(`/element/${Object.values(e)[0]}/attribute/label`)).then((x) => x.value, () => '')));
    return [...new Set(all.map((x) => String(x || '').trim()).filter(Boolean))];
  }
  pinch(x, y, factor, ms = 400) {
    const near = 30, far = Math.min(150, near * Math.max(factor, 1 / factor)), [a, b] = factor >= 1 ? [near, far] : [far, near];
    const one = (k) => [{ type: 'pointerMove', duration: 0, x, y: y + k * a }, { type: 'pointerDown', button: 0 }, { type: 'pointerMove', duration: ms, x, y: y + k * b }, { type: 'pause', duration: 80 }, { type: 'pointerUp', button: 0 }];
    return this.fingers(one(-1), one(1));
  }
  keys(text) { return this.ask('POST', this.s('/wda/keys'), { value: [...text] }, 30000 + text.length * 200); }
  turn(landscape) { return this.ask('POST', this.s('/orientation'), { orientation: landscape ? 'LANDSCAPE' : 'PORTRAIT' }); }
  home() { return this.ask('POST', '/wda/homescreen', {}); }
  safari() { return this.ask('POST', this.s('/wda/apps/activate'), { bundleId: 'com.apple.mobilesafari' }); }
  async front() { return (await this.ask('GET', '/wda/activeAppInfo')).value?.bundleId; }
  // What VoiceOver would find on the screen, by Apple's own query language; [{ id, label, rect, type }].
  async find(predicate, limit = 12) {
    const r = await this.ask('POST', this.s('/elements'), { using: 'predicate string', value: predicate });
    const out = [];
    for (const e of (r.value || []).slice(0, limit)) {
      const id = Object.values(e)[0];
      try {
        const [rect, label] = await Promise.all([this.ask('GET', this.s(`/element/${id}/rect`)), this.ask('GET', this.s(`/element/${id}/attribute/label`))]);
        out.push({ id, rect: rect.value, label: label.value || '' });
      } catch { /* gone meanwhile */ }
    }
    return out;
  }
  // A question the phone itself asks (camera, location, "open in..."): { text, buttons } or null.
  async question() {
    try {
      const text = (await this.ask('GET', this.s('/alert/text'))).value;
      const buttons = (await this.ask('GET', this.s('/wda/alert/buttons'))).value || [];
      return { text, buttons };
    } catch (e) { if (/no such alert/.test(e.kind || '')) return null; throw e; }
  }
  press(button) { return this.ask('POST', this.s('/alert/accept'), { name: button }); }
  async picture() { return Buffer.from((await this.ask('GET', '/screenshot', null, 60000)).value, 'base64'); }
}
