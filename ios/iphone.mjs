// A live session on real iPhone Safari (docs/iphone.md): the same steps as every other session, carried out on
// Apple's simulated iPhone by a finger (touch.mjs), read through the Web Inspector (inspector.mjs), and shown as
// pictures of the phone's whole screen.
//
// Shared with the other modes, not built again: which thing a step means (engine/target.mjs), the numbered
// elements (engine/inpage.mjs), the layout check (engine/layout.mjs), what "back" did (engine/gestures.mjs), files
// (engine/files.mjs), the conditions stamp (engine/conditions.mjs), and both channels (engine/session.mjs).
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { mapElements, drawMarks, clearMarks, inspectElement, pageState } from '../engine/inpage.mjs';
import { refusal, notShown, sayAt, touchedLine } from '../engine/target.mjs';
import { checkLayout, checkLayoutWholePage, sameFindings } from '../engine/layout.mjs';
import { isPrivateField } from '../engine/secrets.mjs';
import { readUploads, Downloads, LIMITS } from '../engine/files.mjs';
import * as gestures from '../engine/gestures.mjs';
import { registerMode, stamp, setting, setCondition, REAL, EMULATED, APPROXIMATE } from '../engine/conditions.mjs';
import { Inspector } from './inspector.mjs';
import { Phone, MODELS } from './phone.mjs';
import { Touch, RUNNER } from './touch.mjs';
import { findScript, wordsScript } from './find.mjs';
import { feelScript, feltScript, twoFingersScript, twoFeltScript } from './felt.mjs';
import { HELD, NETWORKS, guardScript } from './network.mjs';
import { sleep } from './wait.mjs';

const line1 = (e) => String((e && e.message) || e).split('\n')[0];
const inPt = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
export const CANNOT = {
  hover: 'a finger cannot hover: there is no pointer over the page on an iPhone',
  signin: 'signing in with stored secrets is not offered on the iPhone yet: iOS shows the last character typed into a password field for a moment, and it would be in the picture. Use a session in another mode for that',
  'save-signin': 'saved sign-ins are not offered on the iPhone yet. Use a session in another mode for that',
  print: 'printing is checked in the Windows mode (--os windows) or in Chromium',
  livescroll: 'recordings are not offered in iPhone sessions yet; "bridge.py ios" records the keyboard opening',
  watch: 'recordings are not offered in iPhone sessions yet; "bridge.py ios" records the keyboard opening',
  frames: 'recordings are not offered in iPhone sessions yet; "bridge.py ios" records the keyboard opening',
  cpu: 'the simulator runs at the Mac\'s speed and cannot be slowed down; use a phone device in Chromium for that',
  human: 'every step on the iPhone is already a finger on the screen: use tap, type, swipe, drag',
  save: 'the phone returns a file when Safari saves it: use download with the link that leads to it',
  matrix: 'one session is one phone here: start another with --device small, large or tablet, or with --ios',
};

registerMode('iphone', { label: "Real iPhone Safari on Apple's simulator", devices: MODELS, resolve: (device) => IPhone.model(device) });

export class IPhone {
  constructor({ phone, touch, inspector, page, cfg = {}, secrets = null, readSent = null, machine = '', settle = 1 }) {
    Object.assign(this, { phone, touch, inspector, link: page || null, cfg, secrets, readSent, machine, k: settle });
    // What a session of the same kind on another machine (mac/mac.mjs) has otherwise: its words, what it offers, and
    // whether a finger does the steps.
    this.owner = 'the phone'; this.kind = 'an iPhone session'; this.cannot = CANNOT; this.known = KNOWN; this.finger = true;
    this.corner = null; this.state = {}; this.blocked = 0; this.lastLayout = null; this.hiddenSince = null; this.landscape = false; this.address = '';
    this.downloads = new Downloads(); this.onPhone = null; this.held = new Set(); this.awaited = [];
    // The page as the shared parts expect it (Playwright's names).
    this.page = {
      evaluate: (fn, arg, ms) => this.link.evaluate(fn, arg, ms), url: () => this.address, frames: () => [],
      goBack: async () => { await this.goBack(this.backBy); await this.arrived(8000); }, goForward: async () => {},
    };
  }

  // The phone switched on with the touch service on it, before anything is known of the page: started the moment the
  // machine is, while the client is still sending what to open.
  static async prepare({ device, ios, app }) {
    const t0 = Date.now(), laps = [], lap = (what) => laps.push(`${what} after ${Math.round((Date.now() - t0) / 1000)} s`);
    const phone = await Phone.pick({ device: IPhone.model(device), ios });
    await phone.boot();
    lap('the phone was on');
    const touch = new Touch();
    await phone.run(['install', phone.udid, app], { timeout: 300000 });
    await phone.statusBar();
    // On a busy Mac this command can hang for minutes although the service it starts has long been up: what counts is
    // that the service answers. If it does not, what the command said is the reason given.
    let said = '';
    phone.run(['launch', phone.udid, RUNNER], { env: { SIMCTL_CHILD_USE_PORT: '8100' }, timeout: 240000 }).catch((e) => { said = e.message; });
    await touch.ready(240000).catch((e) => { throw new Error(said ? `${e.message} (${said})` : e.message); });
    lap('touches worked');
    return { phone, touch, laps, t0, asked: `${IPhone.model(device)}|${ios || ''}` };
  }
  static model(device) { return !device || /^(mobile|iphone|desktop)$/i.test(device) ? 'iphone' : device; }
  // ready: a phone prepared above. Another one is prepared if the session asks for another model.
  static async start(cfg, { ready, secrets, readSent, write, app }) {
    let got = ready ? await ready : null;
    if (!got || got.asked !== `${IPhone.model(cfg.device)}|${cfg.ios || ''}`) {
      if (got) await got.phone.run(['shutdown', got.phone.udid]).catch(() => {});
      got = await IPhone.prepare({ device: cfg.device, ios: cfg.ios, app });
    }
    const { phone, touch, laps, t0 } = got;
    const me = new IPhone({ phone, touch, cfg, secrets, readSent });
    me.write = write;
    // Safari first with nothing in it, so that what guards the page is in place before the page loads.
    await touch.safari();
    // The command that opens the empty page can hang long after the page is there, so either sign will do. Going on
    // with neither would let the empty page arrive late, over the real one.
    const opened = phone.open('about:blank').catch(() => {});
    me.inspector = await IPhone.meet(phone, touch);
    // A tab the page opens is guarded as soon as Safari names it, not only when a step looks at it.
    me.inspector.onTab = (t) => { if (me.link) me.inspector.open(t, 5000).then((l) => me.attach(l)).catch(() => {}); };
    await Promise.race([opened, me.inspector.waitForTab(95000, (p) => p.url === 'about:blank').catch(() => {})]);
    // A phone that was only just switched on can leave the first call to its page unanswered: it is called again.
    for (let n = 1; ; n++) {
      try { await me.use((await me.inspector.waitForTab(90000))[0], 15000); break; } catch (e) {
        if (n === 4) throw e;
        console.log(`Safari's page did not answer (${line1(e)}); called again`);
        await sleep(1500);
      }
    }
    await me.sure(6);
    laps.push(`Safari was open after ${Math.round((Date.now() - t0) / 1000)} s`);
    // What is on the phone before the page is not something the page gave it.
    await me.saved().then((s) => { me.onPhone = s.files; }).catch((e) => { console.log(`files the phone saves cannot be read: ${line1(e)}`); });
    me.startNote = await me.goto(cfg.url);
    await me.closeTips();
    laps.push(`the page was open after ${Math.round((Date.now() - t0) / 1000)} s`);
    me.startedIn = laps.join(', ');
    return me;
  }

  // The phone's inspection service, with Safari known to it. On a Mac that has only just switched the phone on, the
  // service was once silent for three minutes on the connection made first: a new connection is made, and if Safari is
  // still not known to it, Safari is started again. The last try is handed on, and says what is missing.
  static async meet(phone, touch, waits = [30000, 30000, 45000, 45000]) {
    for (let i = 0; ; i++) {
      const it = new Inspector(await phone.inspectorSocket());
      await it.connect();
      if (await it.waitForSafari(waits[i]) || i === waits.length - 1) return it;
      console.log(`the phone's inspection service does not know Safari yet (try ${i + 1}, ${it.heard} messages from it); ${i ? 'Safari is started again' : 'connecting again'}`);
      it.close();
      if (i) { await phone.run(['terminate', phone.udid, 'com.apple.mobilesafari'], { timeout: 30000 }).catch(() => {}); await touch.safari(); phone.open('about:blank').catch(() => {}); }
    }
  }
  async use(tab, ms) {
    this.link = await this.inspector.open(tab, ms);
    await this.attach(this.link);
  }
  attach(l) {
    l.on = (method, params, target) => this.heard(method, params, target, l);
    return this.guard(null, l);
  }
  // Requests that would send something (forms, POST) are stopped before they leave the phone, unless the session
  // was started to allow them; the connection's condition acts at the same place.
  // target: a page on another site is a new one, and is guarded while it is still arriving, before its scripts run.
  // The answer is whether all of it is in place. Only a yes is kept: on a busy Mac a command can go unanswered, and is
  // given again the next time it is asked.
  guard(target = null, l = this.link, own = null) {
    const it = target || l.targets?.[l.targets.length - 1] || null, key = it || 'the page', sets = (l.guards ||= new Map());
    if (!sets.has(key)) {
      const put = this.putGuard(it, l, own).catch(() => false).then((ok) => { if (!ok && sets.get(key) === put) sets.delete(key); return ok; });
      sets.set(key, put);
    }
    return sets.get(key);
  }
  async putGuard(target, l, own = null) {
    // Safari answers "already" for what is in place, and "'X' was not found" for what an older one does not have.
    const has = async (m, p) => { try { await l.send(m, p, 15000, target); return true; } catch (e) { if (/already/i.test(e.message)) return true; if (/^'.*' (domain )?was not found/i.test(e.message)) return false; throw e; } };
    await has('Page.enable'); await has('Network.enable');
    const up = await has('Network.setInterceptionEnabled', { enabled: true }) && await has('Network.addInterception', own ? { url: `^(?!${own.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(#.*)?$)`, stage: 'request', caseSensitive: true, isRegex: true } : { url: '', stage: 'request', caseSensitive: false, isRegex: false });
    if (up && own) (l.partly ||= new Set()).add(target);
    this.guarded = up ? 'inspector' : 'script';
    const script = (o) => guardScript(this.cfg.blockWrites !== false, this.state.network === 'offline', o);
    await has('Page.setBootstrapScript', { source: script(own) });
    if (target === l.targets?.[l.targets.length - 1]) await l.evaluate?.(script(null), null, 5000).catch(() => {});   // a page that was there before
    const slow = NETWORKS[this.state.network];
    if (slow) await l.send('Network.setEmulatedConditions', { bytesPerSecondLimit: slow.down }, 15000, target).catch(() => {});
    return up;
  }
  needsGuard() { return this.cfg.blockWrites !== false || this.state.network === 'offline'; }
  // Some pages say that they want a group of windows of their own (Cross-Origin-Opener-Policy). When their answer
  // comes, Safari puts a second new page in the place of the first, to take that answer over. Were its request held up as
  // any other, it would be made anew, answered the same way, and so on without end. So the second page may have that one
  // address, until it is shown. Not when the page in front has just sent a form there: then it may be the form's.
  async handedOver(after, l) {
    const url = after && l.went?.get(after);
    if (!url || this.state.network === 'offline') return null;
    if (this.cfg.blockWrites === false) return url;
    const form = await l.evaluate((u) => !window.__bridge_posts || window.__bridge_posts.some((p) => Date.now() - p.at < 60000 && (p.there === u || p.f.action === u)), url, 5000).catch(() => true);
    return form ? null : url;
  }
  // A new page stays held until its guard is in place, or it is gone.
  async hold(target, l, after = null) {
    this.held.add(target);
    try {
      const again = after && l.went?.get(after), own = await this.handedOver(after, l);
      l.rounds = again && again === l.roundAt ? l.rounds + 1 : 0; l.roundAt = again;
      if (l.rounds >= 4) { this.stuck = again; return false; }   // not asked for without end
      for (;;) {
        if (await this.guard(target, l, own) || !this.needsGuard()) return true;
        if (l.gone || l.dead?.has(target)) return false;
        await sleep(300);
      }
    } finally { this.held.delete(target); }
  }
  // Before a step that does something: the page in front is known to be guarded, or the step is not done.
  async sure(tries = 2) {
    if (!this.needsGuard()) return;
    const l = this.link;
    if (l.holds === false) l.holds = await l.command('Target.setPauseOnStart', { pauseOnStart: true }).then(() => true, () => false);
    for (let i = 0; i < tries && l.holds !== false; i++) {
      if (await this.guard(null, l)) return;
      if (this.guarded === 'script') throw new Error('This iOS\'s Safari does not let its requests be held up from outside, so nothing could stop the page from sending something. Nothing was done. Use a newer iOS, or a session that may send (--allow-writes).');
      await sleep(300);
    }
    throw new Error('Nothing was done: what stops the page from sending something could not be put in place yet (the phone does not answer in time; it is slow in the first minutes). Do the step again in a moment.');
  }
  heard(method, p, target = null, l = this.link) {
    if (method === 'arriving') return this.hold(target, l, p.after);
    if (method === 'target') { l.rounds = 0; l.went?.clear(); if (l.partly?.delete(target)) l.guards.delete(target); return this.guard(target, l); }
    // Where a page that is still arriving was sent on to.
    if (method === 'Network.requestWillBeSent' && target && target === l.next && p.redirectResponse && l.went?.has(target)) l.went.set(target, String(p.request?.url || '').split('#')[0]);
    if (method !== 'Network.requestIntercepted') return undefined;
    const r = p.request || {}, id = p.requestId, verb = String(r.method || 'GET').toUpperCase(), net = this.state.network;
    const say = (m, more) => l.send(m, { requestId: id, ...more }, 15000, target).catch(() => {});
    if (!['GET', 'HEAD', 'OPTIONS'].includes(verb) && this.cfg.blockWrites !== false) {
      this.blocked++; this.lastBlocked = { method: verb, url: String(r.url || '').replace(new RegExp(`[?&]${HELD}$`), '').slice(0, 300) };
      const h = r.headers || {};
      if (!/^text\/html/.test(h.Accept || h.accept || '')) return say('Network.interceptRequestWithError', { errorType: 'AccessControl' });
      // The form itself, which would lead to a new page: "nothing to show" (204) leaves the window where it is. An
      // older iOS shows an empty page for it, and is taken back (stay).
      this.stoppedForm = { url: r.url, at: Date.now() };
      return say('Network.interceptRequestWithResponse', { content: '', base64Encoded: false, mimeType: 'text/html', status: 204, statusText: 'No Content', headers: {} });
    }
    if (net === 'offline') return say('Network.interceptRequestWithError', { errorType: 'General' });
    if (target && target === l.next) (l.went ||= new Map()).set(target, String(r.url || '').split('#')[0]);
    const go = () => say('Network.interceptContinue', { stage: 'request' });
    if (NETWORKS[net]) setTimeout(go, NETWORKS[net].latency); else go();
    return undefined;
  }
  // After a form that was stopped: back to it where Safari has gone to an empty page instead, and what the page's own
  // guard has stopped (network.mjs) is counted.
  async stay() {
    const look = async () => {
      const st = await this.page.evaluate(() => { const n = window.__bridge_stopped || null; window.__bridge_stopped = null; return { n, url: location.href, empty: !document.body || !document.body.childNodes.length }; }, null, 3000).catch(() => null);
      if (st && st.n) { this.blocked += st.n.count; this.lastBlocked = { method: 'POST', url: st.n.url.slice(0, 300) }; }
      return st;
    };
    let st = await look();
    const form = this.stoppedForm;
    if (!form) return;
    // The empty page can come a while after the form was stopped, and on a busy phone only during a later step.
    const soon = form.at + (parseInt(this.phone.ios, 10) < 26 ? 3000 : 300);
    for (;;) {
      if (st && st.empty && st.url === form.url) {
        this.stoppedForm = null;
        await this.page.evaluate(() => { setTimeout(() => history.back(), 20); }).catch(() => {}); await sleep(400 * this.k); await this.arrived(8000);
        return;
      }
      if (Date.now() > soon) break;
      await sleep(150); st = await look();
    }
    if (Date.now() - form.at > 60000) this.stoppedForm = null;
  }

  // ---- where the page is on the phone's screen
  // Safari's bars and the notch move the page about; an unseen marker in its corner is found the way VoiceOver
  // finds things, and kept until the window's shape changes.
  async where() {
    const v = await this.page.evaluate(() => { const q = visualViewport, e = document.documentElement, o = e.getBoundingClientRect(), m = getComputedStyle(e); return { x: q.pageLeft + o.left - (parseFloat(m.marginLeft) || 0), y: q.pageTop + o.top - (parseFloat(m.marginTop) || 0), w: q.width, h: q.height, s: q.scale, ih: innerHeight, iw: innerWidth, land: innerWidth > innerHeight }; });
    const shape = `${v.land}|${Math.round(v.w * v.s)}`;
    if (!this.corner || this.corner.shape !== shape) {
      // Put where the window begins now; says whether it had moved since the last time.
      const put = () => this.page.evaluate(() => {
        const q = visualViewport, is = [q.pageLeft, q.pageTop, q.width, q.scale].map(Math.round).join(), old = document.getElementById('__bridge_corner');
        if (old && old.dataset.at === is) return true;
        old?.remove();
        const d = document.createElement('div'); d.dataset.at = is;
        d.id = '__bridge_corner'; d.setAttribute('role', 'img'); d.setAttribute('aria-label', 'bridge corner');
        d.style.cssText = `position:absolute;left:${q.pageLeft}px;top:${q.pageTop}px;width:${40 / q.scale}px;height:${40 / q.scale}px;z-index:2147483647;background:rgba(1,2,3,.004);pointer-events:none`;
        document.documentElement.appendChild(d); return false;
      });
      await put();
      // A page still moving or turning gives a marker of the wrong size, or one that is somewhere else a moment later:
      // it counts when it is found twice in the same place and the page has not moved meanwhile.
      let m = null, last = null;
      for (let i = 0; i < 10 && !m; i++) {
        await sleep(120 * this.k);
        const n = (await this.quiet(() => this.touch.kind('Image'))).find((e) => e.label === 'bridge corner');
        const good = await put() && n && Math.abs(n.rect.width - 40) < 4 && Math.abs(n.rect.height - 40) < 4;
        if (good && last && Math.abs(n.rect.x - last.x) < 1 && Math.abs(n.rect.y - last.y) < 1) m = n;
        last = good ? n.rect : null;
      }
      await this.page.evaluate(() => { document.getElementById('__bridge_corner')?.remove(); });
      if (!m) throw new Error('the page could not be found on the phone\'s screen (something of the phone\'s own may be in front of it)');
      this.corner = { shape, left: m.rect.x, top: m.rect.y };
    }
    return { ...v, left: this.corner.left, top: this.corner.top };
  }
  // A place in the page's own pixels, as a point on the phone's screen.
  onScreen(p, v) { return { x: v.left + (p.x - v.x) * v.s, y: v.top + (p.y - v.y) * v.s }; }

  // ---- what a step means
  ofTarget(c) { return c.ref !== undefined ? `element ${c.ref}` : c.text ? `the words "${String(c.text).slice(0, 40)}"` : 'the target'; }
  async find(c, { act = true } = {}) {
    if (c.x !== undefined && c.y !== undefined) return { x: Number(c.x), y: Number(c.y) };
    if (c.ref === undefined && !c.selector && !c.text) return null;
    let f = await this.page.evaluate(findScript(c));
    // Something fixed to the window that the keyboard has pushed out of view does not come back by script: a finger
    // moves the page to it, as a person would.
    for (let i = 0; act && !f.missing && !f.inside && f.j.state !== 'behind' && i < 5; i++) {
      // On a page that is zoomed in, sideways too; one direction at a time, as Safari takes a slanted swipe for one.
      const v = await this.where(), w = v.w * v.s, h = v.h * v.s, dx = (f.x - (v.x + v.w / 2)) * v.s, dy = (f.y - (v.y + v.h / 2)) * v.s;
      const flat = Math.abs(dy) < h * 0.45 && Math.abs(dx) > w * 0.4, by = flat ? dx : dy, most = (flat ? w : h) * 0.6, go = Math.max(-most, Math.min(most, by));
      if (Math.abs(by) < 1) break;
      const mx = v.left + (flat ? w / 2 : w - 30), my = v.top + h / 2;
      await this.pan(...(flat ? [mx + go / 2, my, mx - go / 2, my] : [mx, my + go / 2, mx, my - go / 2]), { ms: 400, rest: 200 });
      await sleep(500 * this.k);
      f = { ...await this.page.evaluate(findScript({ ...c, stay: true })), scrolled: true };
    }
    if (f.missing === 'ref') throw new Error(`Element ${c.ref} is not in the current map (page changed or never mapped). Run observe and use the new numbers.`);
    if (f.missing) throw new Error(c.text ? `Nothing to be seen on the page reads "${c.text}". Run observe to see what is there (use an element's number, or its exact words). For something of ${this.owner}'s own (a menu, a question), use: answer "${c.text}"` : 'Target not visible (map may be stale: run observe again).');
    delete c.over; delete c.named;
    if (f.named) c.named = 0;
    if (act && !c.text && (!f.box || f.box[2] <= 0 || f.box[3] <= 0)) throw new Error(`${this.ofTarget(c).replace(/^./, (s) => s.toUpperCase())} is on the page but not shown now (it takes no space), so there is nothing to touch. Run observe and use the new numbers.`);
    if (act && c.text && c.ref === undefined && !c.selector && notShown(f.j)) throw new Error(refusal(c.text, f.j));
    if (f.j.state === 'behind' || f.j.state === 'through') c.over = { state: f.j.state, of: this.ofTarget(c) };
    if (act && !f.inside) throw new Error(`${this.ofTarget(c).replace(/^./, (s) => s.toUpperCase())} could not be brought into view (it stays outside the part of the page that is seen after scrolling), so nothing was done. observe shows what is on the screen.`);
    return f;
  }
  // A page may still be moving (a swipe running out, the keyboard, its own animation), and a place measured before that
  // is somewhere else when the finger comes down. Where the target is and what is seen of the page are read together,
  // until two readings agree.
  async atRest(c, p, v) {
    const read = async () => { const f = await this.page.evaluate(findScript({ selector: '[data-bridge-target]', text: c.text, stay: true })); return f.missing ? null : f; };
    let last = null, again = 0;
    for (let i = 0; i < 20; i++) {
      const f = await read();
      if (!f) { if (again++) break; last = null; p = await this.find(c); continue; }   // the page has drawn it anew
      if (last && Math.abs(f.x - last.x) < 1 && Math.abs(f.y - last.y) < 1 && f.seen.every((n, k) => Math.abs(n - last.seen[k]) < 1)) {
        if (f.inside || again++) { p = f; break; }
        last = null; p = await this.find(c); continue;   // it came to rest out of sight
      }
      last = p = f;
      await sleep(80);
    }
    const [x, y, w, h, s] = p.seen;
    return [p, { ...v, x, y, w, h, s }];
  }
  // Moves the page by hand.
  pan(...by) { return this.touch.swipe(...by); }
  async point(c, res, what) {
    let p = await this.find(c);
    if (!p) throw new Error(`${what} needs ref, selector, text, or x/y`);
    let v = await this.where();
    // Something can still push the page down after it came to rest (a banner that arrives late): looked at once more
    // together with what lies under the finger, and measured anew when it has moved.
    let said = null;
    for (let i = 0; ; i++) {
      if (p.box) [p, v] = await this.atRest(c, p, v);
      said = touchedLine(await this.page.evaluate(sayAt, { x: p.x, y: p.y }).catch(() => null), c);
      if (!p.box) break;
      const now = await this.page.evaluate(findScript({ selector: '[data-bridge-target]', text: c.text, stay: true })).catch(() => null);
      if (now && !now.missing && Math.abs(now.x - p.x) < 1 && Math.abs(now.y - p.y) < 1 && now.seen.every((n, k) => Math.abs(n - p.seen[k]) < 1)) break;
      if (i === 5) throw new Error(`${this.ofTarget(c).replace(/^./, (s) => s.toUpperCase())} keeps moving on the page, so nothing was touched. Do the step again when the page has come to rest.`);
      p = await this.find(c); v = await this.where();
    }
    if (p.x < v.x || p.y < v.y || p.x >= v.x + v.w || p.y >= v.y + v.h) throw new Error(`That place is outside the part of the page that is seen (${Math.round(v.w)}x${Math.round(v.h)} from ${Math.round(v.x)},${Math.round(v.y)}).`);
    if (res && said) res.tapped = said;
    return { ...this.onScreen(p, v), page: { x: p.x, y: p.y } };
  }

  // Whether the page felt the finger, and until it lifted. The touch service says only that it moved one: something of
  // the phone's own can have been in front, the page not where it was measured, or iOS have taken the touch for a gesture
  // of its own; and a busy phone hands a touch on late. Not asked where the page could not tell (a frame of another
  // site), nor when the page went on to another or stands still with a question.
  feel(p) { return this.page.evaluate(feelScript(p.page.x, p.page.y), null, 3000).catch(() => {}); }
  // -> 'taken' when iOS took the touch away and more says that it is worth another go.
  async felt(p, res, more) {
    let f = null;
    const t0 = Date.now();
    for (let end = t0 + 5000 * this.k; ; await sleep(150)) {
      f = await this.page.evaluate(feltScript, null, 3000).catch(() => undefined);
      if (f === undefined) {   // no answer: a question stands in front of the page, or the page is too busy to answer yet
        if (await this.question(false).catch(() => null)) return;
        end = t0 + 20000 * this.k;
        if (Date.now() < end) continue;
      }
      // Safari can wait a third of a second for a second tap before it makes the click, and a busy phone longer.
      if (!f || !f.tells || f.click || (f.end && (!f.clicks || f.kept || f.end !== 'touchend' || f.ago > 2500 * this.k)) || Date.now() > end) break;
    }
    this.lastFelt = { asked: p, felt: f, corner: this.corner };
    if (!f || !f.tells) return;
    const off = f.at && f.scale <= 1.01 ? Math.hypot(f.at[0] - p.page.x, f.at[1] - p.page.y) : 0;   // on an enlarged page iOS counts from elsewhere
    if (f.at && off < 12 && (f.click || f.end === 'touchend')) {
      if (f.clicks && !f.click && !f.kept) res.note = [res.note, 'the page felt the finger, but Safari made no click of it'].filter(Boolean).join('; ');
      return;
    }
    if (!f.at && !f.clicks) { res.note = [res.note, 'the page gave no sign of the touch (nothing at that place takes one)'].filter(Boolean).join('; '); return; }
    if (f.end !== 'touchend' && await this.question().catch(() => null)) return;   // said with the step
    this.corner = null;   // the next step measures anew where the page is
    if (more && f.end === 'touchcancel') return 'taken';
    throw new Error(!f.at ? 'The page did not feel the finger: something of the phone\'s own was in front of it, or the page had moved on the screen. Do the step again.'
      : off >= 12 ? `The finger came down ${Math.round(off)} pixels away from its target, because the page had moved on the screen. Look at the picture, and do the step again if it is still wanted.`
        : f.end ? 'The page felt the finger come down, but iOS then took the touch away from it (for a gesture of its own), so it was no tap; so it went three times. Do the step again when the phone is less busy.'
          : 'The page felt the finger come down but not lift again. Look at the picture, and do the step again if it is still wanted.');
  }

  // ---- the phone's own things in front of the page
  // A question of the system (camera, location), or a message of the page (alert, confirm): the page's script
  // stands still until it is answered.
  // Looking for something of the phone's own costs iOS seconds on a long page, because it describes every part of the
  // page first. While fn runs, the page's parts are marked as not for VoiceOver: nothing on the screen changes, the
  // search takes a tenth of the time, and a button of the page is never taken for one of the phone's.
  async quiet(fn) {
    const on = await this.page.evaluate(() => {
      const mine = window.__bridge_quiet ||= [];
      for (const e of document.body ? document.body.children : []) if (!/^(SCRIPT|STYLE|TEMPLATE|LINK)$/.test(e.tagName) && !e.hasAttribute('aria-hidden')) { e.setAttribute('aria-hidden', 'true'); mine.push(e); }
      return true;
    }, null, 1500).catch(() => false);
    try { return await fn(); } finally { if (on) await this.page.evaluate(() => { for (const e of window.__bridge_quiet || []) e.removeAttribute('aria-hidden'); delete window.__bridge_quiet; }, null, 3000).catch(() => {}); }
  }
  async question(answers = true) {
    let q = await this.touch.systemQuestion().catch(() => null);
    // A page with a question of Safari's in front of it says that it has not the focus.
    if (!q && !answers) q = await this.touch.safariQuestion().catch(() => null);
    else if (!q) {
      const focus = await this.page.evaluate(() => document.hasFocus(), null, 2000).catch(() => false);
      q = await this.quiet(async () => (!focus || (await this.touch.kind('Alert', 1)).length ? this.touch.safariQuestion() : null)).catch(() => null);
    }
    if (!q || !q.buttons.length) return null;
    // The touch service takes a small form in the middle of a page for a dialog. One whose words and buttons are
    // the page's own is not a question.
    if (answers) {
      const own = await this.page.evaluate(({ text, buttons }) => {
        const flat = (s) => String(s || '').replace(/\s+/g, '').toLowerCase(), all = flat(document.body && document.body.innerText) + flat([...document.querySelectorAll('input,button,[aria-label]')].map((e) => `${e.value || ''}${e.getAttribute('aria-label') || ''}${e.textContent}`).join(''));
        return buttons.every((b) => all.includes(flat(b))) && all.includes(flat(text).slice(0, 12));
      }, q, 3000).catch(() => false);
      if (own) return null;
    }
    return { from: answers || q.app === 'com.apple.springboard' ? 'the phone' : 'the page', text: q.text, buttons: q.buttons, app: q.app };   // app: which program shows it, for the finger that answers
  }
  async answers(ms = 1500) { try { await this.page.evaluate(() => 1, null, ms); return true; } catch { return false; } }
  async answer(words, res) {
    const want = String(words || '').trim();
    if (!want) throw new Error('answer needs the words on the button or menu entry to press, e.g. answer "Allow"');
    const q = await this.question(await this.answers());
    if (q) {
      const b = q.buttons.find((x) => x.toLowerCase() === want.toLowerCase()) || q.buttons.find((x) => x.toLowerCase().includes(want.toLowerCase()));
      if (!b) throw new Error(`The phone asks: "${q.text}". Its buttons are: ${q.buttons.map((x) => `"${x}"`).join(', ')}.`);
      if (q.from === 'the page') await this.touch.press(b, q); else await this.quiet(() => this.touch.press(b, q));
      res.answered = `"${b}" to the phone's question "${String(q.text).split('\n')[0]}"`;
      // A busy phone can miss the finger. It is not pressed twice unasked: the page may show the same words again.
      for (const end = Date.now() + 8000 * this.k; ; await sleep(300 * this.k)) {
        const now = await this.question(await this.answers());
        if (!now || now.text !== q.text) return;
        if (Date.now() > end) throw new Error(`"${b}" was pressed, but the same question is there (the phone missed it, or it was asked again). Answer it once more: answer "${b}"`);
      }
    }
    const lit = JSON.stringify(want);
    const found = (await this.quiet(() => this.touch.find('predicate string', `(label ==[c] ${lit} OR label CONTAINS[c] ${lit}) AND visible == 1`, 20))).filter((e) => e.rect.width > 1 && e.rect.height > 1);
    const e = found.find((x) => x.label.toLowerCase() === want.toLowerCase()) || found[0];
    if (!e) throw new Error(`Nothing of the phone's own on the screen reads "${want}". The picture shows what is there.`);
    const p = inPt(e.rect);
    await this.touch.tap(p.x, p.y);
    res.answered = `"${e.label.slice(0, 60)}" on the phone's screen`;
  }
  async closeTips() {
    // A new phone's Safari shows a first-use tip over the page; a person closes it once.
    for (const b of (await this.quiet(() => this.touch.kind('Button')).catch(() => [])).filter((x) => /^(close|not now|continue)$/i.test(x.label))) { const p = inPt(b.rect); await this.touch.tap(p.x, p.y).catch(() => {}); await sleep(500 * this.k); }
  }

  // ---- moving about
  // One page back: by the swipe from the left edge, or by Safari's back arrow. Whichever did not act, the other is
  // tried, and that is said. Safari's arrow is grey when there is nowhere to go.
  async goBack(how) {
    const here = () => this.page.evaluate(() => { const was = window.__bridge_going; window.__bridge_going = 1; return `${location.href}|${history.state ? JSON.stringify(history.state).slice(0, 200) : ''}|${was ? 'same' : 'new'}`; }, null, 4000).catch(() => null);
    // A page that does not answer in time (a busy Mac) has not said that it is another one: asked again.
    const known = async () => { for (const end = Date.now() + (this.patience || 20000); ;) { const h = await here(); if (h !== null || Date.now() > end) return h; await sleep(200); } };
    this.wentBackBy = undefined;   // not known
    await known(); const from = await known();
    if (from === null) return;
    const swipe = async () => { const w = await this.size(); await this.touch.edge(w.width, w.height * 0.45); };
    const arrow = async () => {
      const b = (await this.quiet(() => this.touch.find('class chain', '**/XCUIElementTypeButton[`label == "Back" AND enabled == 1`]', 1)))[0];
      if (!b) return false;
      const p = inPt(b.rect); await this.touch.tap(p.x, p.y); return true;
    };
    for (const [way, run] of how === 'edge' ? [['edge', swipe], ['edge', swipe], ['arrow', arrow]] : [['arrow', arrow], ['edge', swipe]]) {
      if (await run() === false) continue;
      // iOS sometimes misses a swipe while the page before is still settling; a person swipes again. A swipe that was
      // taken shows within a quarter of a second, so this is long enough not to go back twice.
      for (let i = 0; i < 16; i++) {
        await sleep(150 * this.k);
        const at = await known();
        if (at === null) return;
        if (at !== from) { this.wentBackBy = way; return; }
      }
    }
    this.wentBackBy = null;
  }
  async size() { return (this.screen = (await this.touch.ask('GET', this.touch.s('/window/rect'))).value); }
  async arrived(ms = 30000) {
    for (const until = Date.now() + ms; Date.now() < until;) {
      const st = await this.page.evaluate(() => [document.readyState, location.href], null, 4000).catch(() => null);
      if (st) { this.address = st[1]; if (st[0] === 'complete') return true; }
      await sleep(150);
    }
    return false;
  }
  async goto(url) {
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('goto needs a web address (http:// or https://).');
    // From inside the page: iOS 26's inspector no longer has a command for it, and the phone's own way (openurl) opens
    // another tab. A page that does not answer leaves only that: an empty tab, guarded before it is sent on.
    const leave = (u) => this.page.evaluate((to) => { window.__bridge_left = 1; const was = location.href; setTimeout(() => { location.href = to; }, 30); return was; }, u, 15000).catch(() => null);
    // A phone that has just been switched on can leave a page without an answer for many seconds. Asked first whether it
    // answers: sent on twice, it would load twice.
    let from = null;
    for (const end = Date.now() + (this.patience || 25000); ;) {
      if (await this.page.evaluate(() => true, null, 5000).catch(() => false)) { from = await leave(String(url)); break; }
      if (Date.now() > end) break;
      await sleep(200);
    }
    if (from === null) {
      this.phone.open('about:blank').catch(() => {});
      await this.use((await this.inspector.waitForTab(60000, (t) => t.url === 'about:blank'))[0]);
      this.corner = null; await this.sure(4);
      from = await leave(String(url));
      if (from === null) throw new Error('Safari does not answer, so the page could not be opened. Do the step again in a moment.');
    }
    const inPlace = from && String(url).includes('#') && from.split('#')[0] === String(url).split('#')[0];   // only another place in the same page
    let gone = false;
    // A new page that is on its way is waited for longer: a phone just switched on can take a minute over it.
    const t0 = Date.now(), most = this.patience || 30000, coming = () => !!(this.link?.next || this.held.size);
    for (let again = 0; !gone && Date.now() - t0 < (inPlace ? 600 : coming() ? most * 4 : most * (1 + again)); await sleep(120)) {
      // The empty page a session starts with, and nothing on its way: Safari missed it. (Nothing is loaded twice.)
      if (from === 'about:blank' && again < 2 && !coming() && Date.now() - t0 > most * (again + 0.5)) { again++; await leave(String(url)); }
      gone = await this.page.evaluate(() => (location.href !== 'about:blank' && !window.__bridge_left), null, 4000).catch(() => false);
    }
    if (!gone && !inPlace) {
      if (await this.question().catch(() => null)) return null;   // said with the step
      const s = await this.saved().catch(() => null);
      if (s && (s.loading.length || (this.onPhone && [...s.files].some(([f, is]) => this.onPhone.get(f) !== is)))) return 'that address leads to a file, not to a page: Safari stays on the page before';
      throw new Error(`Safari did not go there within ${Math.round((Date.now() - t0) / 1000)} s (${coming() ? 'the new page was on its way' : 'it had not begun to load a new page'}) and is still on the page before${from ? ` (${from.slice(0, 120)})` : ''}. The picture shows what is on the screen; do the step again, or check the address.`);
    }
    if (!await this.arrived(40000)) return 'the page had not finished loading after 40 s';
    await sleep(500 * this.k);
    return null;
  }

  // ---- pictures: the phone's whole screen, one picture pixel for each point (zoom gives every pixel). notch: with
  // the notch or Dynamic Island drawn, which takes a second or more longer (each observe has one such picture).
  async shot(dir, name, { notch = false } = {}) {
    await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    const from = notch ? null : await this.touch.picture().catch(() => null);
    await this.phone.picture(path.join(dir, name), { points: true, from, landscape: this.landscape });
    return name;
  }
  async lookAtLayout(c, res) {
    if (this.cfg.layout === false || res.layout || !res.files.some((f) => /\.jpg$/.test(f)) || res.question) return;
    const covered = [];
    if (res.keyboard?.shown) covered.push({ name: 'the on-screen keyboard', box: [0, res.keyboard.top, res.layoutViewport[0], 2000], stuckOnly: true });
    const found = await checkLayout(this.page, { touch: this.finger, covered, ...(covered.length || !this.finger ? {} : { knows: 'no on-screen keyboard is up, so nothing is checked against one; the notch and the home bar are in the picture' }) });
    if (this.lastLayout && sameFindings(this.lastLayout.found, found) && found.found) res.layout = { line: `${found.line} (the same as in step ${this.lastLayout.seq})`, found: found.found, counts: found.counts, sameAs: this.lastLayout.seq, ms: found.ms };
    else { res.layout = found; this.lastLayout = { seq: c.seq, found }; }
  }

  // The keyboard as it is on the screen: which one, how much of the page it leaves.
  async keyboard() {
    const f = await this.page.evaluate(() => {
      let el = document.activeElement; while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
      const typed = el && (el.isContentEditable || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|file|color|image|hidden)$/i.test(el.type)));
      const v = visualViewport;
      return { field: typed ? (el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].innerText.trim()) || el.placeholder || el.name || el.tagName.toLowerCase()).slice(0, 50) : null, type: el && el.type, mode: el && el.inputMode, seen: Math.round(v.height * v.scale), window: Math.round(v.height + v.offsetTop) };
    });
    if (!f.field) return null;
    const k = (await this.quiet(() => this.touch.kind('Keyboard', 1)).catch(() => []))[0];
    if (!k || k.rect.height < 60) return { shown: false, field: f.field, line: `"${f.field}" has the cursor and no on-screen keyboard is up` };
    const tall = Math.round((this.screen || await this.size()).height);
    const kind = { email: 'letters with @', url: 'letters for addresses', tel: 'telephone keys', number: 'numbers', search: 'letters with a search key' }[f.type] || { numeric: 'numbers', decimal: 'numbers with a point', tel: 'telephone keys', email: 'letters with @', url: 'letters for addresses', search: 'letters with a search key' }[f.mode] || 'letters';
    return { shown: true, real: true, kind, field: f.field, height: Math.round(k.rect.height), top: f.window, line: `the iPhone's own keyboard is up for "${f.field}" (${kind}): with the bars around it it covers ${tall - Math.round(k.rect.y)} of the screen's ${tall} points, and ${f.seen} points of the page are left` };
  }
  async hideKeyboard() {
    const b = (await this.quiet(() => this.touch.kind('Button'))).filter((x) => /^(done|selected|hide keyboard|dismiss)$/i.test(x.label)).pop();
    if (b) { const p = inPt(b.rect); await this.touch.tap(p.x, p.y); return 'the keyboard was closed with its own button'; }
    await this.page.evaluate(() => document.activeElement && document.activeElement.blur());
    return 'the keyboard has no button to close it here, so the field was left by script';
  }

  // ---- one step
  async execute(c, dir) {
    await fs.mkdir(dir, { recursive: true });
    const res = { seq: c.seq, action: c.action, ok: true, files: [] }, t0 = Date.now(), blockedBefore = this.blocked;
    let auto = c.shot !== false;
    const wait = (ms) => sleep((Number(c.waitMs) || ms) * (c.waitMs ? 1 : this.k));
    const until = c.until ? { gone: typeof c.until === 'object' ? c.until.gone : undefined, text: typeof c.until === 'object' ? c.until.text : c.until } : null;
    try {
      if (this.cannot[c.action]) throw new Error(`${c.action}: ${this.cannot[c.action]}.`);
      if (c.secret) throw new Error(`type secret:${c.secret}: ${this.cannot.signin}.`);
      // A question in front of the page: only its answer goes on.
      const standing = this.asked && !['answer', 'observe', 'wait', 'end'].includes(c.action) ? await this.question(this.asked.from === 'the phone') : null;
      if (standing) { this.asked = standing; throw new Error(`${standing.from === 'the phone' ? 'The phone asks' : 'The page shows a message'}: "${String(standing.text).slice(0, 200)}". Answer it first: ${standing.buttons.map((b) => `answer "${b}"`).join(' | ')}`); }
      const untilWords = until ? String(until.gone ?? until.text) : null;
      const was = until ? await this.page.evaluate(wordsScript(untilWords), null, 3000).catch(() => 0) : 0;
      if (!['observe', 'wait', 'end'].includes(c.action)) await this.sure(undefined, c);
      auto = (await this.act(c, dir, res, wait)) !== false && auto;
      if (until && res.ok) await this.waitUntil(untilWords, until.gone !== undefined, was, Math.min(Number(c.within) || 10, 60), res);
    } catch (e) { res.ok = false; res.error = line1(e); delete res.tapped; }
    try { await this.settle(c, dir, res, auto); } catch (e) { res.stateError = line1(e); }
    if (this.held.size) res.note = [res.note, 'a new page is held back until what stops it from sending something is in place; the next step shows it'].filter(Boolean).join('; ');
    if (this.stuck) { res.note = [res.note, `Safari kept starting ${this.stuck} over instead of opening it, so it was stopped`].filter(Boolean).join('; '); this.stuck = null; }
    if (c.action !== 'download') await this.returnFiles(dir, res).catch((e) => { res.downloadError = line1(e); });
    if (this.blocked) res.blockedWrites = this.blocked;
    if (this.blocked > blockedBefore) res.notSent = { requests: this.blocked - blockedBefore, note: `the page tried to send something (${this.lastBlocked.method}) and it was stopped before it left ${this.owner}, as in every session unless it is started otherwise` };
    res.device = this.phone.name; res.ms = Date.now() - t0;
    if (this.startedIn) { res.startedIn = this.startedIn; this.startedIn = null; if (this.startNote) res.note = [res.note, this.startNote].filter(Boolean).join('; '); }
    return this.write ? this.write(path.join(dir, 'result.json'), res) : (await fs.writeFile(path.join(dir, 'result.json'), JSON.stringify(res, null, 2)), res);
  }
  async waitUntil(words, gone, before, seconds, res) {
    const t0 = Date.now(), out = { text: words, waitedFor: gone ? 'the words to go' : 'the words to appear' };
    const n = () => this.page.evaluate(wordsScript(words), null, 3000).catch(() => (gone ? 1 : 0));
    if (!gone && before > 0 && await n() > 0) { res.until = { ...out, met: true, alreadyThere: true, afterMs: Date.now() - t0, note: `"${words}" was already on the screen before this step, so it does not show that the step worked` }; return; }
    let met = false;
    while (Date.now() - t0 < seconds * 1000) { const k = await n(); if (gone ? k === 0 : k > 0) { met = true; break; } await sleep(80); }
    res.until = { ...out, met, afterMs: Date.now() - t0 };
    if (!met) { res.ok = false; res.error = gone ? `The step was done, but "${words}" was still on the screen after ${seconds} s. The result shows the page as it was then.` : `The step was done, but "${words}" did not appear within ${seconds} s. The result shows the page as it was then.`; }
  }

  // After a step: is something of the phone's own in front, which tab is seen, the picture, the facts.
  async settle(c, dir, res, auto) {
    if (c.action === 'end') return;
    const asked = this.asked;
    this.asked = null;
    if (!await this.answers() && !await this.follow(res)) {
      this.asked = await this.question(false);
      if (!this.asked && !await this.answers(6000)) res.note = [res.note, `the page does not answer (its script may be busy, or something of ${this.owner}'s own is in front of it; the picture shows the screen)`].filter(Boolean).join('; ');
    } else if (['tap', 'click', 'goto', 'reset', 'answer', 'type', 'wait'].includes(c.action) || (c.action === 'observe' && asked)) this.asked = await this.question();
    if (this.asked) res.question = { ...this.asked, line: `${this.asked.from === 'the phone' ? 'the phone asks' : 'the page shows a message'}: "${String(this.asked.text).replace(/\s+/g, ' ').slice(0, 300)}" (${this.asked.buttons.map((b) => `answer "${b}"`).join(' | ')})` };
    const blockedPage = this.asked && this.asked.from === 'the page';
    if (!blockedPage && this.cfg.blockWrites !== false) await this.stay();
    if (!blockedPage) await this.follow(res);
    if (auto && !res.files.some((f) => !f.startsWith('downloads/'))) res.files.unshift(await this.shot(dir, 'shot.jpg'));
    if (blockedPage) { res.conditions = this.conditions(null); return; }
    const kb = this.asked ? null : await this.keyboard().catch(() => null);
    if (kb) res.keyboard = kb;
    this.keyboardWasUp = !!(kb && kb.shown);
    setCondition('keyboard', kb && kb.shown ? setting(`${kb.kind}, the iPhone's own`, REAL) : null);
    const st = await this.page.evaluate(pageState);
    this.address = st.url;
    const seen = st.seen; delete st.seen;
    Object.assign(res, st);
    res.viewport = st.layoutViewport;
    if (seen && seen[2] && Math.abs(seen[2] - 1) > 0.02) res.shownAt = Math.round(seen[2] * 100);
    // Safari zooms in by itself when a field with small letters gets the cursor, and does not zoom out again.
    if (res.shownAt > 100 && kb && kb.shown && (c.action === 'tap' || c.action === 'type' || c.action === 'fill')) res.zoomed = `Safari zoomed in to the field (${res.shownAt}%), as it does when a field's letters are smaller than 16 px; it stays zoomed in when the keyboard is gone`;
    if (res.pageWidth > res.clientWidth + 2) res.horizontalOverflow = res.pageWidth - res.clientWidth;
    res.conditions = this.conditions(res);
    for (const k of ['pixelRatio', 'forcedColors', 'dark', 'contentType']) delete res[k];
    if (!(res.scrollbarWidth > 0)) delete res.scrollbarWidth;   // zoomed in, the window counts as narrower than the page
    await this.lookAtLayout(c, res).catch((e) => { res.layoutError = line1(e); });
  }
  // A link that opens a new tab: Safari shows the new one, and so does the session.
  async follow(res) {
    if (!this.inspector || this.hiddenSince) return false;
    const mine = this.link.page, tabs = this.inspector.tabs();
    if (tabs.length < 2) return false;
    if (await this.page.evaluate(() => document.visibilityState, null, 1500).catch(() => 'hidden') === 'visible') return false;
    const seen = await Promise.all(tabs.filter((t) => t.page !== mine.page || t.app !== mine.app).map(async (t) => {
      const l = await this.inspector.open(t, 3000).catch(() => null);
      return l && await l.evaluate(() => document.visibilityState, null, 1500).catch(() => 'hidden') === 'visible' ? t : null;
    }));
    const now = seen.filter(Boolean).sort((a, b) => b.page - a.page)[0];
    if (!now) return false;
    await this.use(now); this.corner = null; await this.arrived(15000);
    res.note = [res.note, `Safari shows another tab now (${tabs.length} are open)`].filter(Boolean).join('; ');
    return true;
  }

  conditions(m) {
    if (m) this.measured = m;
    const x = this.measured || { layoutViewport: ['?', '?'], pixelRatio: 3 }, s = this.state;
    setCondition('network', s.network ? setting(s.network, APPROXIMATE) : null);
    setCondition('orientation', s.orientation ? setting(s.orientation, REAL) : null);
    setCondition('textsize', s.textsize ? setting(`${s.textsize} (the phone's setting)`, REAL) : null);
    return stamp('iphone', {
      os: setting(`iOS ${this.phone.ios}`, REAL), browser: setting('Safari', REAL),
      device: setting(`${this.phone.name}, Apple's simulator`, EMULATED),
      window: setting(x.layoutViewport.join('x'), REAL), scale: setting(Math.round((x.pixelRatio || 3) * 100), REAL),
      pixelRatio: setting(x.pixelRatio || 3, REAL), scrollbar: setting(Math.max(0, x.scrollbarWidth || 0), REAL),
      contrast: setting(x.forcedColors ? 'forced colours' : 'off', REAL), colours: setting(x.dark ? 'dark' : 'light', REAL),
      input: { ...setting('real touches', REAL) },
    });
  }

  async act(c, dir, res, wait) {
    const t = this.touch;
    switch (c.action) {
      case 'observe': {
        const free = await this.answers();
        this.asked = await this.question(free);
        if (this.asked) return true;
        // A page that is still arriving can be too busy to say what is on it. It is waited for.
        let there = free;
        for (const end = Date.now() + (this.patience || 15000); !there && Date.now() < end; await sleep(100)) there = await this.answers(3000);
        if (!there) { res.note = 'the page was too busy to say what is on it, so its elements are not listed; observe again in a moment'; return true; }
        const els = await this.page.evaluate(mapElements, Number(c.maxElements) || 60);
        res.elements = els;
        res.files.push(await this.shot(dir, 'shot.jpg', { notch: true }));
        if (c.marks !== false && els.length) {
          await this.page.evaluate(drawMarks, els); await sleep(120 * this.k);
          res.files.push(await this.shot(dir, 'marks.jpg'));
          await this.page.evaluate(clearMarks);
        }
        return false;
      }
      case 'goto': { const said = await this.goto(c.url); if (said) res.note = said; return true; }
      case 'reset': await this.page.evaluate(() => { window.__bridge_left = 1; }); await this.link.send('Page.reload', {}); await sleep(400 * this.k); await this.arrived(); await wait(500); return true;
      case 'back': case 'edgeswipe':
        this.backBy = c.action === 'back' ? 'arrow' : 'edge';
        res.gesture = await gestures.back({ page: this.page, cdp: null, family: 'iphone', touch: true, keyboard: null }, { how: c.action === 'back' ? 'back' : 'edge' });
        if (this.wentBackBy === undefined || (!this.wentBackBy && res.gesture.did === 'went to the page before')) { delete res.gesture; throw new Error('the page did not answer for 20 s, so what going back did cannot be said. The picture and the next observe show where Safari is'); }
        if (this.wentBackBy && this.wentBackBy !== this.backBy) res.note = this.wentBackBy === 'arrow' ? 'the swipe from the edge did nothing here, so Safari\'s back arrow was pressed' : 'Safari\'s back arrow was not on the screen, so the page was swiped back from the left edge';
        await wait(300); return true;
      case 'tap': case 'click': {
        // On a busy phone iOS can take a touch away again before it is a tap. The page then makes no click of it, so that
        // tapping once more, as a person would, does nothing twice.
        for (let n = 1; ; n++) {
          const p = await this.point(c, res, 'tap'); await this.feel(p); await t.tap(p.x, p.y); await wait(700);
          if (await this.felt(p, res, n < 3) !== 'taken') { if (n > 1) res.note = [res.note, `iOS took the touch away before it was a tap (the phone is busy), so it was tapped again (${n} times in all)`].filter(Boolean).join('; '); break; }
        }
        return true;
      }
      case 'longpress': {
        const p = await this.point(c, res, 'longpress'), hold = Math.min(Number(c.hold ?? c.holdMs ?? c.ms) || 800, 5000);
        await t.tap(p.x, p.y, hold); await wait(700);
        const menu = await this.quiet(() => t.menu());
        res.gesture = { did: 'long press', heldMs: hold, line: `a finger rested ${hold} ms on ${res.tapped || 'that place'}; ${menu.length ? `iOS opened its menu: ${menu.map((m) => `"${m}"`).join(', ')} (answer "${menu[0]}" presses one)` : 'iOS opened no menu; the picture shows whether text was selected'}`, menu };
        return true;
      }
      case 'type': case 'fill': {
        const value = String(c.value ?? c.textValue ?? '');
        const p = await this.point(c, res, 'type');
        const f = await this.page.evaluate(`(${(priv) => { const e = document.querySelector('[data-bridge-target]'); return { priv: priv(e), text: e.isContentEditable || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|file|color|image)$/i.test(e.type)), had: e.isContentEditable ? e.innerText : e.value, tag: e.tagName.toLowerCase(), date: /^(date|time|month|week|datetime-local)$/.test(e.type) }; }})(${isPrivateField})`);
        if (f.priv) throw new Error('This is a password (or one-time-code / card) field, and what is typed would be in the command and the pictures, so plain text is not typed into it.');
        if (!f.text) throw new Error(`${c.ref !== undefined ? `Element ${c.ref}` : 'That'} is not a text field (it is a <${f.tag}>), so nothing can be typed into it. Run observe and use the number of a field; if the field only appears after a tap, tap that first.`);
        if (f.date) throw new Error('This field opens the phone\'s own date or time wheels: tap it, and use answer "..." for what they show.');
        await t.tap(p.x, p.y); await sleep(700 * this.k);
        // What was in the field is replaced, as in the other modes.
        if (f.had) { await this.page.evaluate(() => { const e = document.querySelector('[data-bridge-target]'); e.focus(); if (e.select) e.select(); else getSelection().selectAllChildren(e); }); await t.keys('\b'); }
        await t.keys(value + (c.submit ? '\n' : ''));
        await wait(400);
        const now = await this.page.evaluate(() => { const e = document.querySelector('[data-bridge-target]'); return e ? (e.isContentEditable ? e.innerText : e.value) : null; }, null, 4000).catch(() => null);
        if (now !== null && now !== value && !c.submit) res.typedAs = { asked: value, became: now, line: `the field holds "${String(now).slice(0, 80)}", not what was typed: the page or ${this.owner}'s correction changed it` };
        return true;
      }
      case 'press': {
        const key = String(c.key || 'Enter'), is = { enter: '\n', return: '\n', backspace: '\b', delete: '\b', tab: '\t', space: ' ' }[key.toLowerCase()];
        if (!is && key.length !== 1) throw new Error(`An iPhone's keyboard has no "${key.slice(0, 20)}" key (press Enter, Backspace, Tab, Space, or one character).`);
        await t.keys(is || key); await wait(400); return true;
      }
      case 'keyboard': if (/^(hide|close|away)$/.test(String(c.value || ''))) { res.note = await this.hideKeyboard(); await wait(700); } return true;
      case 'answer': await this.answer(c.text ?? c.value, res); await wait(1000); return true;
      case 'swipe': {
        const v = await this.where(), d = String(c.direction || 'up'), p = (c.ref !== undefined || c.text || c.selector) ? await this.point(c, null, 'swipe') : { x: v.left + v.w * v.s / 2, y: v.top + v.h * v.s / 2 };
        const w = v.w * v.s, h = v.h * v.s, far = { up: [0, -h * 0.5], down: [0, h * 0.5], left: [-w * 0.6, 0], right: [w * 0.6, 0] }[d];
        if (!far) throw new Error('swipe takes up, down, left or right.');
        const clamp = (x, a, b) => Math.min(Math.max(x, a), b), y = (n) => clamp(n, v.top + 8, v.top + h - 8), x = (n) => clamp(n, v.left + 24, v.left + w - 24);
        const before = await this.page.evaluate(() => innerHeight);
        await t.swipe(x(p.x - far[0] / 2), y(p.y - far[1] / 2), x(p.x + far[0] / 2), y(p.y + far[1] / 2), { ms: Number(c.ms) || 220 });
        await wait(1100);
        const after = await this.page.evaluate(() => innerHeight, null, 4000).catch(() => before);
        if (Math.abs(after - before) > 20 && !this.keyboardWasUp) res.bars = `Safari's address bar ${after > before ? 'folded away' : 'came back'}: the window is ${after} px high now (it was ${before})`;
        res.method = 'touch'; return true;
      }
      case 'scroll': {
        if (c.to !== undefined && c.to !== null) await this.page.evaluate((to) => scrollTo({ top: to === 'top' ? 0 : to === 'bottom' ? document.documentElement.scrollHeight : Number(to), behavior: 'instant' }), c.to);
        else if (c.ref !== undefined || c.selector || c.text) await this.find(c, { act: false });
        else await this.page.evaluate((dy) => scrollBy({ top: dy || innerHeight * 0.8, behavior: 'instant' }), Number(c.dy) || 0);
        res.method = 'moved by script (a swipe moves it like a finger, with momentum, and folds the address bar)';
        await wait(500); return true;
      }
      case 'drag': {
        if (!c.from || !c.to) throw new Error('drag needs where to put the finger down and where to lift it: drag 5 to 9, drag 100,200 to 100,500');
        const a = await this.point(c.from, res, 'drag (from)'), b = await this.point({ ...c.to, stay: true }, null, 'drag (to)');
        await t.swipe(a.x, a.y, b.x, b.y, { ms: Number(c.ms ?? c.durationMs) || 600, hold: Number(c.hold ?? c.holdMs) || 0, rest: 150 });
        await wait(600); return true;
      }
      case 'pinch': {
        const d = String(c.direction || c.value || 'out').toLowerCase(), v = await this.where();
        const p = (c.ref !== undefined || c.text || c.selector) ? await this.point(c, null, 'pinch') : { x: v.left + v.w * v.s / 2, y: v.top + v.h * v.s / 2 };
        const f = Math.min(Math.max(Number(c.factor ?? c.by) || 2, 1.1), 5);
        const at = p.page || { x: v.x + v.w / 2, y: v.y + v.h / 2 }, end = d === 'out' ? v.s > 4.9 : v.s < 1.02;   // as large, or as small, as Safari goes
        let z = v.s;
        // A busy phone can lose two fingers as it does a tap. They come once more, slower, unless the page took them itself.
        for (let n = 1; ; n++) {
          await this.page.evaluate(twoFingersScript(at.x, at.y), null, 3000).catch(() => {});
          await t.pinch(p.x, p.y, d === 'out' ? f : d === 'in' ? 1 / f : 0.2, 400 * n); await wait(700);
          for (const until = Date.now() + 1500 * this.k; ; await sleep(150)) { z = await this.page.evaluate(() => visualViewport.scale); if (Math.abs(z - v.s) >= 0.02 || end || Date.now() > until) break; }
          const took = await this.page.evaluate(twoFeltScript, null, 3000).catch(() => null), same = Math.abs(z - v.s) < 0.02;
          if (!same && n > 1) res.note = [res.note, `Safari made nothing of the two fingers at first (the phone is busy), so they came again (${n} times in all)`].filter(Boolean).join('; ');
          if (same && took?.own) res.note = [res.note, 'the page takes two fingers there itself, or does not let Safari enlarge it; the picture shows what it did with them'].filter(Boolean).join('; ');
          else if (same && !end && took && n === 3) res.note = [res.note, 'the two fingers came three times and Safari made nothing of them; do the step again when the phone is less busy'].filter(Boolean).join('; ');
          if (!same || end || !took || took.own || n === 3) break;
        }
        res.gesture = { did: 'pinch', line: Math.abs(z - v.s) < 0.02 ? `two fingers moved ${d === 'out' ? 'apart' : 'together'} and the page stayed at ${Math.round(z * 100)}%` : `two fingers moved ${d === 'out' ? 'apart' : 'together'}: the page is shown at ${Math.round(z * 100)}% (it was ${Math.round(v.s * 100)}%)` };
        return true;
      }
      case 'pull': {
        await this.page.evaluate(() => { scrollTo({ top: 0, behavior: 'instant' }); window.__bridge_left = 1; }); await sleep(300 * this.k);
        const v = await this.where(), h = v.h * v.s;
        await t.swipe(v.left + v.w * v.s / 2, v.top + h * 0.15, v.left + v.w * v.s / 2, v.top + h * 0.9, { ms: 500, rest: 250 });
        await sleep(1500 * this.k); await this.arrived(20000);
        const again = !await this.page.evaluate(() => window.__bridge_left === 1).catch(() => false);
        res.gesture = { did: 'pull', reloaded: again, line: again ? 'pulling the page down from its top loaded it again, as Safari does' : 'pulling the page down from its top did not load it again (the page may handle or prevent the pull)' };
        return true;
      }
      case 'zoom': {
        let box = c.clip ? [Number(c.clip.x), Number(c.clip.y), Number(c.clip.width), Number(c.clip.height)] : null;
        if (!box) { const f = await this.find(c, { act: false }); if (!f || !f.box) throw new Error('zoom needs ref, selector, text, or X Y W H'); box = f.box; }
        const v = await this.where(), a = this.onScreen({ x: Math.max(box[0], v.x), y: Math.max(box[1], v.y) }, v), b = this.onScreen({ x: Math.min(box[0] + box[2], v.x + v.w), y: Math.min(box[1] + box[3], v.y + v.h) }, v);
        if (b.x - a.x < 1 || b.y - a.y < 1) throw new Error('zoom: that place is outside the part of the page that is seen (scroll first if it is further down the page)');
        await this.phone.picture(path.join(dir, 'zoom.jpg'), { crop: [a.x, a.y, b.x - a.x, b.y - a.y], from: await this.touch.picture() });
        res.files.push('zoom.jpg'); return false;
      }
      case 'inspect': {
        if (!await this.find(c, { act: false })) throw new Error('inspect needs ref, selector, or text');
        res.inspect = await this.page.evaluate(`(${inspectElement})(document.querySelector('[data-bridge-target]'))`); return true;
      }
      case 'tour': {
        const max = Math.min(Math.max(Number(c.max) || 15, 1), 30), shots = [];
        const lay = await checkLayoutWholePage(this.page, { touch: this.finger }, { screens: max, settleMs: Number(c.waitMs) || 300 * this.k, each: async (i) => { shots.push(await this.shot(dir, `tour/${String(i + 1).padStart(2, '0')}.jpg`)); } });
        res.files.push(...shots);
        res.tour = { screens: shots.length, pageHeight: lay.pageHeight, screenHeight: lay.screenHeight, wholePage: lay.allOfIt, note: `${shots.length} screen${shots.length === 1 ? '' : 's'}, top to bottom${lay.allOfIt ? '' : ' (the page goes on: max=30 takes more)'}, each ${this.finger ? 'the phone\'s whole screen' : 'the page as the window shows it'}` };
        if (this.cfg.layout !== false) { const { pageHeight: _p, screenHeight: _s, allOfIt: _a, ...found } = lay; res.layout = found; }
        return false;
      }
      case 'orientation': {
        const v = String(c.value ?? c.name ?? '').toLowerCase();
        if (!['portrait', 'landscape'].includes(v)) throw new Error('orientation takes one of: portrait, landscape.');
        await t.turn(v === 'landscape'); this.landscape = v === 'landscape'; this.corner = null; this.screen = null; this.state.orientation = v; await wait(1500);
        const w = await this.page.evaluate(() => [innerWidth, innerHeight]);
        res.live = { said: [`the phone is held ${v === 'landscape' ? 'on its side' : 'upright'}: Safari's window is ${w.join('x')}, with its bars and the notch where iOS puts them`], now: { ...this.state } }; return true;
      }
      case 'colors': case 'colours': {
        const v = String(c.value ?? c.name ?? '').toLowerCase();
        if (!['dark', 'light'].includes(v)) throw new Error('colors takes one of: dark, light.');
        await this.phone.colours(v === 'dark');
        // On a busy phone it takes seconds to come through to the page.
        // An overloaded phone can lose the setting altogether, so half way it is given once more.
        let through = false, again = Date.now() + 7000 * this.k;
        for (const end = Date.now() + 15000 * this.k; !through && Date.now() < end;) { if (Date.now() > again) { again = Infinity; await this.phone.colours(v === 'dark').catch(() => {}); } await sleep(200 * this.k); through = await this.page.evaluate((d) => matchMedia('(prefers-color-scheme: dark)').matches === d, v === 'dark', 3000).catch(() => false); }
        await wait(700);
        res.live = { said: [through ? `the phone's own setting is ${v} now: iOS, Safari's bars, the keyboard and pages that follow it change` : `the phone's own setting was changed to ${v}, but it has not come through to the page after 15 s; look again (observe) before judging its colours`], now: { ...this.state } }; return true;
      }
      case 'textsize': {
        const v = String(c.value ?? '').toLowerCase().replace(/%$/, ''), pct = v === 'normal' ? 100 : v === 'larger' ? 130 : v === 'largest' ? 200 : Number(v);
        const steps = [[82, 'extra-small'], [88, 'small'], [94, 'medium'], [100, 'large'], [112, 'extra-large'], [123, 'extra-extra-large'], [135, 'extra-extra-extra-large'], [160, 'accessibility-medium'], [190, 'accessibility-large'], [235, 'accessibility-extra-large'], [275, 'accessibility-extra-extra-large'], [310, 'accessibility-extra-extra-extra-large']];
        if (!(pct >= 50 && pct <= 320)) throw new Error('textsize takes a percentage from 82 to 310, or larger (130), largest (200), normal.');
        const [near, name] = steps.reduce((a, b) => (Math.abs(b[0] - pct) < Math.abs(a[0] - pct) ? b : a));
        await this.phone.textSize(name); await wait(900);
        this.state.textsize = near === 100 ? undefined : `${near}%`;
        res.live = { said: [near === 100 ? 'the phone\'s text size is the normal one again' : `the phone's own text size is set to "${name.replace(/-/g, ' ')}" (about ${near}%). In Safari only pages that ask for the system's text styles (font: -apple-system-body) follow it; others stay as they are, on a real iPhone too`], now: { ...this.state } }; return true;
      }
      case 'network': {
        const v = String(c.value ?? '').toLowerCase();
        if (!['offline', 'slow', '3g', '4g', 'online'].includes(v)) throw new Error('network takes one of: offline, slow, 3g, 4g, online.');
        if (this.guarded !== 'inspector') throw new Error('This iOS\'s Safari does not let its requests be held up from outside, so the connection cannot be changed here.');
        res.live = { said: [await this.network(v)], now: { ...this.state } }; await wait(300); return true;
      }
      case 'background': case 'foreground': {
        const away = c.action === 'background', n = Number(c.value ?? c.seconds) || 0;
        if (away) { if (this.hiddenSince) throw new Error('Safari is already in the background. Bring it back with: foreground'); await t.home(); this.hiddenSince = Date.now(); await sleep(1200 * this.k); }
        if (!away && !this.hiddenSince) throw new Error('Safari is not in the background.');
        if (away && !n) { res.live = { said: ['the home screen is in front and Safari is in the background; it stays so until "foreground". iOS stops the page\'s script after a few seconds, as on a phone'], now: { ...this.state } }; res.files.push(await this.shot(dir, 'shot.jpg')); return true; }
        if (away) await sleep(Math.min(n, 60) * 1000);
        await t.safari(); const s = Math.round((Date.now() - this.hiddenSince) / 100) / 10; this.hiddenSince = null; await wait(1000);
        res.live = { said: [`Safari came back to the front after ${s} s in the background; what the page shows now is what a person returning to it sees`], now: { ...this.state } }; return true;
      }
      case 'download': await this.download(c, dir, res); await wait(400); return true;
      case 'upload': await this.upload(c, res); await wait(800); return true;
      case 'evaluate': res.value = await this.page.evaluate(`(${c.script})`).catch(() => this.page.evaluate(`(async () => { ${c.script} })()`)); return true;
      case 'wait': await sleep(Number(c.ms) || 1000); return true;
      case 'invalid': throw new Error(`The command could not be read: ${c.parseError || 'not valid JSON'}`);
      case 'end': return false;
      default: throw new Error(`"${c.action}" is not something ${this.kind} does (yet). It does: ${this.known.join(', ')}.`);
    }
  }
  async network(v) {
    this.state.network = v === 'online' ? undefined : v;
    await this.link.send('Page.setBootstrapScript', { source: guardScript(this.cfg.blockWrites !== false, v === 'offline') }).catch(() => {});
    await this.page.evaluate((off) => { if (off) Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }); else Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => true }); window.dispatchEvent(new Event(off ? 'offline' : 'online')); }, v === 'offline');
    const p = NETWORKS[v];
    await this.link.send('Network.setEmulatedConditions', p ? { bytesPerSecondLimit: p.down } : {}).catch(() => {});
    return v === 'offline' ? 'the connection is cut for this page: it is told that it is offline, and each request it makes from now on fails (the phone itself stays connected)' : v === 'online' ? 'the connection is back, and the page is told that it is online' : `the connection of this page is ${p.words}, for requests made from now on`;
  }
  // ---- files out: what Safari has downloaded, from where the phone keeps it (phone.mjs, shelves)
  // -> { files: Map(path -> size), loading: [names of files still arriving] }
  async saved() {
    const files = new Map(), loading = new Set(), { through, kept, own } = await this.phone.shelves();
    // own: each file lies in a folder of its own, and beside those folders lies Safari's own list.
    const look = async (dir, passing, deep = 0) => {
      for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (/\.download$/i.test(e.name)) loading.add(e.name.replace(/\.download$/i, ''));   // Safari's own name for a file on its way
        else if (e.name.startsWith('.') || /\.sb-[0-9a-f]+-\w+$/i.test(e.name)) continue;
        else if (e.isDirectory()) { if (deep < 3) await look(path.join(dir, e.name), passing, deep + 1); }
        else if (passing) { if (deep) loading.add(e.name); }
        else if (deep || !own) { const s = await fs.stat(path.join(dir, e.name)).catch(() => null); if (s) files.set(path.join(dir, e.name), `${s.size}|${s.mtimeMs}`); }
      }
    };
    // In the order a file takes, so that one moved in between is not missed.
    if (through) await look(through, true);
    if (kept) await look(kept, false);
    return { files, loading: [...loading] };
  }
  // Whatever arrived there since the last step is returned with this one. start: how long to wait for one to begin.
  async returnFiles(dir, res, { start = 0, seconds = LIMITS.finishSeconds } = {}) {
    if (!this.onPhone) return;
    const t0 = Date.now();
    let now, was = '', since = 0;
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'phone-'));
    try {
      for (;;) {
        now = await this.saved();
        const at = Date.now() - t0, fresh = [...now.files].filter(([f, is]) => this.onPhone.get(f) !== is), is = JSON.stringify(fresh), late = at > Math.max(seconds, start) * 1000;
        if (is !== was) { was = is; since = at; }
        // Safari can put the file's name there first and fill it after: it has arrived when it no longer changes, and
        // one with nothing in it only when that stays so.
        const rest = fresh.some(([, x]) => x.startsWith('0|')) ? 15000 : 300;
        if (late || (!now.loading.length && (fresh.length ? at - since >= rest : at >= start * 1000))) {
          // The phone keeps its own. One that is gone before it is copied had not arrived yet.
          const copies = [];
          for (const [f] of fresh) {
            const copy = path.join(tmp, `${this.downloads.count + copies.length}`);
            if (await fs.copyFile(f, copy).then(() => true, (e) => { if (e.code !== 'ENOENT') throw e; return false; })) copies.push([f, copy]);
          }
          if (copies.length === fresh.length || late) {
            for (const [f] of fresh) if (!copies.some(([x]) => x === f)) now.files.delete(f);
            for (const [f, copy] of copies) this.downloads.add({ name: path.basename(f), from: this.address, file: copy, how: `downloaded by ${this.owner}'s Safari` });
            break;
          }
          was = '';
        }
        await sleep(300);
      }
      this.onPhone = now.files;
      const got = await this.downloads.collect(dir, { tell: (s) => (this.secrets ? this.secrets.scrub(s) : s) });
      const came = new Set([...now.loading, ...(got ? got.list.map((x) => x.name) : [])]), lost = this.awaited.filter((name) => !came.has(name));
      this.awaited = now.loading;
      const list = [...(got ? got.list : []), ...lost.map((name) => ({ name, state: 'did not arrive', note: 'Safari was still loading it before and has given it up, and there is no file; ask for it again' })), ...now.loading.map((name) => ({ name, state: 'still downloading', note: 'it is returned with the step during which it finishes (for example: wait 5000)' }))];
      if (list.length) { res.downloads = list; res.files.push(...(got ? got.files : [])); }
      return list.length - lost.length;
    } finally { await fs.rm(tmp, { recursive: true, force: true }); }
  }
  // "download <target>": tap it, say yes when Safari asks whether to download it, and wait for the file.
  async download(c, dir, res) {
    if (c.url) {
      if (!/^https?:\/\//i.test(c.url)) throw new Error('download takes a web address (http:// or https://) or something on the page to tap.');
      await this.page.evaluate((u) => { setTimeout(() => { location.href = u; }, 50); }, String(c.url));
    } else { const p = await this.point(c, res, 'tap'); await this.touch.tap(p.x, p.y); }
    const seconds = Math.min(Math.max(Number(c.wait) || LIMITS.startSeconds, 1), 300);
    // Safari's question can come late on a busy phone, so it is looked for as long as the file is waited for.
    const end = Date.now() + seconds * 1000, coming = async () => { const s = await this.saved(); return s.loading.length || (this.onPhone && [...s.files].some(([f, is]) => this.onPhone.get(f) !== is)); };
    let q = null;
    while (!q && Date.now() < end && !await coming()) { await sleep(300 * this.k); q = await this.question(); }
    const yes = q && q.buttons.find((b) => /^download$/i.test(b));
    if (q && !yes) return;   // another question: said with the step
    if (yes) { await this.quiet(() => this.touch.press(yes, q)); res.answered = `"${yes}" to the phone's question "${String(q.text).split('\n')[0]}"`; }
    if (!await this.returnFiles(dir, res, { start: yes ? seconds : Math.max(1, (end - Date.now()) / 1000), seconds: Math.max(seconds, LIMITS.finishSeconds) })) throw new Error(`no file arrived on ${this.owner} within ${seconds} s. The picture shows what Safari did instead (it opens many files in the window; what a page only shows is not on ${this.owner})`);
  }
  // The file is handed to the page's file field; the phone's own chooser is not opened.
  async upload(c, res) {
    const files = await readUploads(c.files ?? c.file, this.readSent);
    const target = c.ref !== undefined || c.text || c.selector ? await this.find(c, { act: false }) : null;
    const put = await this.page.evaluate(async ({ files: list, has }) => {
      let el = has ? document.querySelector('[data-bridge-target]') : null;
      if (el && el.tagName === 'LABEL' && el.control) el = el.control;
      if (el && !(el.tagName === 'INPUT' && el.type === 'file')) el = el.querySelector('input[type=file]') || (el.closest('label') && el.closest('label').querySelector('input[type=file]'));
      const all = [...document.querySelectorAll('input[type=file]')];
      if (!el) { if (all.length !== 1) return { error: all.length ? `the page has ${all.length} file fields: say which (its number from observe, its words, or selector=...)` : 'the page has no file field' }; el = all[0]; }
      if (el.disabled) return { error: 'the file field is switched off' };
      if (list.length > 1 && !el.multiple) return { error: 'the file field takes one file at a time' };
      const d = new DataTransfer();
      for (const f of list) d.items.add(new File([Uint8Array.from(atob(f.data), (ch) => ch.charCodeAt(0))], f.name, { type: f.type }));
      el.files = d.files;
      el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
      return { got: [...el.files].map((f) => ({ name: f.name, bytes: f.size })), accept: el.accept };
    }, { files: files.map((f) => ({ name: f.name, type: f.mimeType, data: f.buffer.toString('base64') })), has: !!target }, 60000);
    if (put.error) throw new Error(`upload: ${put.error}.`);
    res.upload = { received: put.got, how: `handed to the page's file field by script; ${this.owner}'s own chooser was not opened${this.finger ? ' (tap the field to see it)' : ''}` };
  }
  async close() { this.inspector?.close?.(); }
}
export const KNOWN = ['observe', 'tap', 'type', 'press', 'swipe', 'scroll', 'back', 'edgeswipe', 'longpress', 'drag', 'pinch', 'pull', 'answer', 'keyboard', 'zoom', 'inspect', 'tour', 'goto', 'reset', 'orientation', 'colors', 'textsize', 'network', 'background', 'foreground', 'upload', 'download', 'evaluate', 'wait', 'end'];
