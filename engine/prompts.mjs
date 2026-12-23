// The phone's own prompts, as a page meets them (docs/prompts.md): "Allow this site to use your location?",
// "...to send you notifications?", the share sheet; and vibration.
//
// These browsers on a Linux machine show no such prompt: a page that asks for the location is refused at once, a
// share sheet does not exist, and nobody would know that the page had asked. So on a phone or tablet device (and on
// any device once a session uses `location` or `notifications`) the page's requests are held as a phone holds them:
//
//   - the question stays open until it is answered (`location allow|deny`, `notifications allow|deny`,
//     `share done|cancel`), and while it is open a stand-in drawing of the prompt is in every picture
//   - each result says what the page asked for, when (on load, or after a tap), and what it got
//   - once refused, the page is not asked again, as on a phone; `location LAT,LON` says where the phone is, and
//     moves it while the page watches
//   - vibration is reported (a pattern in milliseconds), since nothing here can shake
//   - what an iPhone does not have at all is taken away on an iPhone device: notifications in a browser tab (only
//     a web app on the home screen has them) and vibration. Android's Chrome refuses `new Notification()`.
//
// What it is not: the system's own prompt. The answers are given by the session, the position is the one given, and
// nothing is delivered to a notification tray.

export const ANSWERS = ['allow', 'deny', 'ask'];
// Where the phone is when a session allows the location and names no place.
export const DEFAULT_PLACE = { lat: 51.4779, lon: -0.0015, accuracy: 20, name: 'a made-up place (Greenwich, London)' };

// ---------------------------------------------------------------------------- in the page
export function promptsInPage(cfg) {
  if (window.__bridgePrompts) return;
  const tell = (data) => { try { return Promise.resolve(window.__bridgePromptsTell ? window.__bridgePromptsTell({ frame: window.top !== window, ...data }) : null).catch(() => null); } catch { return Promise.resolve(null); } };
  const P = (window.__bridgePrompts = { state: cfg.state, waiting: { location: [], notifications: [], share: [] }, open: {}, watchers: new Map(), nextWatch: 1, statuses: { location: [], notifications: [] } });
  const ready = tell({ event: 'state' }).then((st) => { if (st && st.v > P.state.v) P.set(st); });
  const gesture = () => { try { return navigator.userActivation ? navigator.userActivation.isActive : null; } catch { return null; } };
  const allowed = (feature) => { try { return window.isSecureContext && (!document.featurePolicy || document.featurePolicy.allowsFeature(feature)); } catch { return window.isSecureContext; } };
  const apple = cfg.family === 'iphone' || cfg.family === 'ipad', android = /android/.test(cfg.family || '');
  const sinceLoad = () => Math.round(performance.now());

  // The question for one kind: answered at once when it has an answer, else held until one comes.
  const ask = (kind, detail) => {
    const g = gesture(), at = sinceLoad();
    return ready.then(() => new Promise((ok) => {
      const a = P.state[kind].answer;
      if (a !== 'ask') { tell({ event: 'asked', kind, answer: a, gesture: g, sinceLoad: at, ...detail }); return ok(a); }
      if (!P.open[kind]) { P.open[kind] = true; tell({ event: 'prompt', kind, gesture: g, sinceLoad: at, ...detail }); }
      P.waiting[kind].push(() => ok(P.state[kind].answer));
    }));
  };

  P.set = (st) => {
    const before = P.state;
    P.state = st;
    for (const kind of ['location', 'notifications']) {
      if (st[kind].answer !== 'ask') { P.open[kind] = false; const w = P.waiting[kind]; P.waiting[kind] = []; for (const f of w) f(); }
      if (before[kind].answer !== st[kind].answer) for (const s of P.statuses[kind]) { const e = new Event('change'); s.dispatchEvent(e); if (typeof s.onchange === 'function') s.onchange(e); }
    }
    const moved = before.location.lat !== st.location.lat || before.location.lon !== st.location.lon || before.location.answer !== st.location.answer;
    if (moved) for (const w of P.watchers.values()) { if (st.location.answer === 'allow') w.success(position()); else if (st.location.answer === 'deny' && w.error) w.error(refused()); }
  };
  P.answerShare = (answer) => { const w = P.waiting.share; P.waiting.share = []; P.open.share = false; for (const f of w) f(answer); return w.length; };
  P.report = () => ({ open: Object.keys(P.open).filter((k) => P.open[k]), watching: P.watchers.size });

  // ---- location
  const position = () => {
    const l = P.state.location;
    const coords = { latitude: l.lat, longitude: l.lon, accuracy: l.accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: null };
    coords.toJSON = () => ({ ...coords, toJSON: undefined });
    const p = { coords, timestamp: Date.now() };
    p.toJSON = () => ({ coords: coords.toJSON(), timestamp: p.timestamp });
    return p;
  };
  const refused = () => ({ code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
  const geo = navigator.geolocation;
  if (geo && allowed('geolocation')) {
    const proto = Object.getPrototypeOf(geo);
    const define = (name, value) => { try { Object.defineProperty(proto, name, { value, writable: true, configurable: true }); } catch {} };
    define('getCurrentPosition', function getCurrentPosition(success, error) {
      if (typeof success !== 'function') throw new TypeError("Failed to execute 'getCurrentPosition' on 'Geolocation': 1 argument required, but only 0 present.");
      ask('location', { how: 'once' }).then((a) => { if (a === 'allow') success(position()); else if (typeof error === 'function') error(refused()); });
    });
    define('watchPosition', function watchPosition(success, error) {
      if (typeof success !== 'function') throw new TypeError("Failed to execute 'watchPosition' on 'Geolocation': 1 argument required, but only 0 present.");
      const id = P.nextWatch++;
      ask('location', { how: 'watch' }).then((a) => {
        P.watchers.set(id, { success, error: typeof error === 'function' ? error : null });
        if (a === 'allow') success(position()); else if (typeof error === 'function') error(refused());
      });
      return id;
    });
    define('clearWatch', function clearWatch(id) { P.watchers.delete(id); });
  }

  // ---- notifications
  const permission = () => ({ allow: 'granted', deny: 'denied', ask: 'default' })[P.state.notifications.answer];
  if (apple && !cfg.installed) {
    // Safari on an iPhone has no notifications for a page in a tab: only a web app on the home screen has them.
    try { delete window.Notification; } catch {}
    try { delete window.PushManager; } catch {}
  } else if (window.isSecureContext && (cfg.phone || 'Notification' in window)) {
    // (On a phone device also where the engine itself has none, as WebKit on Linux: the phone's browser has them.)
    const fire = (n, type) => setTimeout(() => { const e = new Event(type); n.dispatchEvent(e); if (typeof n[`on${type}`] === 'function') n[`on${type}`](e); }, 0);
    const facts = (title, o) => ({ title: String(title).slice(0, 120), body: String((o && o.body) || '').slice(0, 200), tag: String((o && o.tag) || '').slice(0, 60), icon: !!(o && o.icon), actions: ((o && o.actions) || []).length });
    class BridgeNotification extends EventTarget {
      constructor(title, options) {
        if (!arguments.length) throw new TypeError("Failed to construct 'Notification': 1 argument required, but only 0 present.");
        if (android) {
          tell({ event: 'notification', how: 'new Notification()', refused: 'android', ...facts(title, options) });
          throw new TypeError("Failed to construct 'Notification': Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.");
        }
        super();
        const o = options || {};
        Object.assign(this, { title: String(title), body: String(o.body || ''), tag: String(o.tag || ''), icon: String(o.icon || ''), data: o.data === undefined ? null : o.data, lang: o.lang || '', dir: o.dir || 'auto', silent: !!o.silent, requireInteraction: !!o.requireInteraction, onclick: null, onshow: null, onerror: null, onclose: null });
        const shown = permission() === 'granted';
        tell({ event: 'notification', how: 'new Notification()', shown, ...facts(title, o) });
        fire(this, shown ? 'show' : 'error');
      }
      close() { fire(this, 'close'); }
      static get permission() { return permission(); }
      static get maxActions() { return 2; }
      static requestPermission(callback) {
        return ask('notifications', {}).then(() => { const r = permission(); if (typeof callback === 'function') callback(r); return r; });
      }
    }
    try { Object.defineProperty(window, 'Notification', { value: BridgeNotification, writable: true, configurable: true }); } catch {}
    if (window.ServiceWorkerRegistration) {
      try {
        Object.defineProperty(ServiceWorkerRegistration.prototype, 'showNotification', { writable: true, configurable: true, value: function showNotification(title, options) {
          const shown = permission() === 'granted';
          tell({ event: 'notification', how: 'showNotification()', shown, ...facts(title, options) });
          return shown ? Promise.resolve() : Promise.reject(new TypeError("Failed to execute 'showNotification' on 'ServiceWorkerRegistration': No notification permission has been granted for this origin."));
        } });
      } catch {}
    }
  }

  // ---- what a page can find out without asking
  if (navigator.permissions && navigator.permissions.query) {
    const proto = Object.getPrototypeOf(navigator.permissions), earlier = proto.query;
    const kinds = { geolocation: 'location', notifications: 'notifications' };
    try {
      Object.defineProperty(proto, 'query', { writable: true, configurable: true, value: function query(d) {
        const kind = d && kinds[d.name];
        if (!kind || (kind === 'location' && !allowed('geolocation')) || (kind === 'notifications' && !('Notification' in window))) return earlier.call(this, d);
        const s = new EventTarget();
        Object.defineProperty(s, 'state', { get: () => ({ allow: 'granted', deny: 'denied', ask: 'prompt' })[P.state[kind].answer], enumerable: true });
        s.name = d.name; s.onchange = null;
        P.statuses[kind].push(s);
        return ready.then(() => s);
      } });
    } catch {}
  }

  // ---- the share sheet (phones and tablets have one; these browsers on Linux have none)
  if (cfg.phone && window.isSecureContext) {
    const check = (data) => {
      if (!data || typeof data !== 'object') return 'nothing to share was given';
      const files = data.files ? [...data.files] : [];
      if (data.title === undefined && data.text === undefined && data.url === undefined && !files.length) return 'nothing to share was given (no title, text, url or files)';
      if (data.url !== undefined) { try { const u = new URL(data.url, document.baseURI); if (!/^https?:$/.test(u.protocol)) return `a ${u.protocol} address cannot be shared`; } catch { return 'the url is not an address'; } }
      return null;
    };
    const define = (name, value) => { try { Object.defineProperty(Navigator.prototype, name, { value, writable: true, configurable: true }); } catch {} };
    define('canShare', function canShare(data) { return !check(data); });
    define('share', function share(data) {
      const bad = check(data), g = gesture();
      if (bad) { tell({ event: 'share-refused', why: bad }); return Promise.reject(new TypeError(`Failed to execute 'share' on 'Navigator': ${bad}.`)); }
      if (P.open.share) { tell({ event: 'share-refused', why: 'the share sheet is already open' }); return Promise.reject(new DOMException('An earlier share has not yet completed.', 'InvalidStateError')); }
      if (g === false) { tell({ event: 'share-refused', why: 'the page called it without a tap' }); return Promise.reject(new DOMException('Must be handling a user gesture to perform a share request.', 'NotAllowedError')); }
      const files = data.files ? [...data.files].slice(0, 10).map((f) => ({ name: String(f.name).slice(0, 80), type: f.type, size: f.size })) : [];
      let url;
      try { url = data.url === undefined ? undefined : new URL(data.url, document.baseURI).href.slice(0, 300); } catch {}
      P.open.share = true;
      tell({ event: 'prompt', kind: 'share', gesture: g, sinceLoad: sinceLoad(), title: data.title === undefined ? undefined : String(data.title).slice(0, 120), text: data.text === undefined ? undefined : String(data.text).slice(0, 300), url, files });
      return new Promise((ok, no) => { P.waiting.share.push((a) => (a === 'done' ? ok() : no(new DOMException('Share canceled', 'AbortError')))); });
    });
  }

  // ---- vibration
  if (apple) { try { delete Navigator.prototype.vibrate; } catch {} }   // Safari has none
  else if (cfg.phone) {   // also where the engine itself has none (Firefox and WebKit on a PC): an Android phone has it
    try {
      Object.defineProperty(Navigator.prototype, 'vibrate', { writable: true, configurable: true, value: function vibrate(pattern) {
        const list = (Array.isArray(pattern) ? pattern : [pattern]).map((n) => Math.max(0, Math.round(Number(n) || 0))).slice(0, 40);
        const tapped = navigator.userActivation ? navigator.userActivation.hasBeenActive : true;
        tell({ event: 'vibrate', pattern: list, ignored: !tapped });
        return tapped;
      } });
    } catch {}
  }
}

// The stand-in drawing of an open prompt. info: null (none), or { kind, family, host, lines, buttons, label, dark }.
export const drawPromptInPage = (info) => {
  const old = document.getElementById('__bridge_prompt');
  if (old) { try { old.hidePopover?.(); } catch {} old.remove(); }
  if (!info) return;
  const host = document.createElement('div');
  host.id = '__bridge_prompt';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:rgba(0,0,0,.38);overflow:hidden;pointer-events:none;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const dark = info.dark, apple = /iphone|ipad/.test(info.family), card = dark ? '#2c2c2e' : '#fff', ink = dark ? '#fff' : '#111', soft = dark ? '#b8b8bf' : '#555', blue = apple ? '#0a7aff' : dark ? '#a8c7fa' : '#0b57d0', line = dark ? '#48484a' : '#d0d0d4';
  const font = 'font-family:system-ui,-apple-system,Roboto,Arial,sans-serif';
  const note = `<div style="${font};font-size:11px;color:#fff;text-align:center;margin-top:8px;text-shadow:0 1px 2px #000">${esc(info.label)}</div>`;
  let html;
  if (info.kind === 'share') {
    const apps = ['Messages', 'Mail', 'Copy', 'More'].map((a) => `<div style="text-align:center;width:64px"><div style="width:48px;height:48px;border-radius:${apple ? 12 : 24}px;background:${line};margin:0 auto 4px"></div><div style="font-size:11px;color:${soft}">${a}</div></div>`).join('');
    html = `<div style="position:absolute;left:0;right:0;bottom:0">${note}<div style="${font};background:${card};color:${ink};border-radius:14px 14px 0 0;padding:14px 16px 26px;margin-top:6px">
<div style="width:36px;height:4px;border-radius:2px;background:${line};margin:0 auto 12px"></div>
${info.lines.map((l, i) => `<div style="font-size:${i ? 13 : 15}px;${i ? `color:${soft}` : 'font-weight:600'};margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(l)}</div>`).join('')}
<div style="display:flex;gap:10px;justify-content:space-around;margin-top:14px">${apps}</div></div></div>`;
  } else if (apple) {
    html = `<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:270px">
<div style="${font};background:${card};color:${ink};border-radius:14px;overflow:hidden;text-align:center">
<div style="padding:18px 16px 14px"><div style="font-size:16px;font-weight:600;line-height:1.25">${esc(info.lines[0])}</div>${info.lines.slice(1).map((l) => `<div style="font-size:13px;margin-top:6px;color:${soft}">${esc(l)}</div>`).join('')}</div>
<div style="display:flex;border-top:1px solid ${line}">${info.buttons.map((b, i) => `<div style="flex:1;padding:11px 4px;font-size:16px;color:${blue};${i ? `border-left:1px solid ${line};font-weight:600` : ''}">${esc(b)}</div>`).join('')}</div></div>${note}</div>`;
  } else {
    html = `<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(320px,calc(100vw - 48px))">
<div style="${font};background:${card};color:${ink};border-radius:24px;padding:22px 22px 12px">
<div style="font-size:17px;line-height:1.3">${esc(info.lines[0])}</div>${info.lines.slice(1).map((l) => `<div style="font-size:13px;margin-top:8px;color:${soft}">${esc(l)}</div>`).join('')}
<div style="margin-top:16px">${info.buttons.map((b) => `<div style="padding:11px 0;font-size:14px;font-weight:500;color:${blue};text-align:center;border-top:1px solid ${line}">${esc(b)}</div>`).join('')}</div></div>${note}</div>`;
  }
  root.innerHTML = html;
  (document.body || document.documentElement).appendChild(host);
};

// ---------------------------------------------------------------------------- on the machine
const round = (n, d = 4) => Math.round(n * 10 ** d) / 10 ** d;
const placeWords = (l) => `${round(l.lat)}, ${round(l.lon)}${l.name ? `, ${l.name}` : ''} (within ${l.accuracy} m)`;
const when = (e) => (e.gesture === false ? `${e.sinceLoad < 3000 ? 'on load' : `${(e.sinceLoad / 1000).toFixed(1)} s after it loaded`}, before the person did anything` : e.gesture ? 'after a tap' : '');
const quote = (s, n = 60) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return `"${t.length > n ? `${t.slice(0, n - 1)}…` : t}"`; };

export function readPlace(text) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(text));
  if (!m) return null;
  const lat = Number(m[1]), lon = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error(`location: ${lat},${lon} is not a place on Earth (latitude -90 to 90, then longitude -180 to 180).`);
  return { lat, lon };
}

export class Prompts {
  // env(): { family, phone, installed } for the device the session has now.
  constructor(env) {
    this.env = env;
    this.state = { v: 1, location: { answer: 'ask', ...DEFAULT_PLACE }, notifications: { answer: 'ask' } };
    this.contexts = new WeakSet();
    this.events = [];
    this.open = {};          // kind -> the event that opened it
    this.refusedOnce = {};   // kind -> the page has been told no before
    this.drawn = null;
    this.touched = new Set();
    this.notes = [];
  }

  async install(context) {
    if (this.contexts.has(context)) return;
    this.contexts.add(context);
    const e = this.env();
    await context.exposeBinding('__bridgePromptsTell', (source, data) => this.told(source, data)).catch(() => {});
    const cfg = { family: e.phone ? e.family : null, phone: !!e.phone, installed: !!e.installed, state: this.state };
    await context.addInitScript(promptsInPage, cfg);
    for (const p of context.pages()) for (const f of p.frames()) await f.evaluate(promptsInPage, cfg).catch(() => {});
  }

  told(source, data) {
    if (!data || typeof data !== 'object') return null;
    if (data.event === 'state') return this.state;
    let host = '';
    try { host = new URL(source.frame.url()).host; } catch {}
    const e = { ...data, host, at: Date.now() };
    if (e.event === 'prompt') { this.open[e.kind] = e; this.touched.add(e.kind); }
    if (this.events.length < 200) this.events.push(e);
    return null;
  }

  // A new page: its questions are gone with it (the answers stay, as a phone remembers them).
  newPage() { this.open = {}; }

  // location allow|deny|ask | location LAT,LON [accuracy]
  setLocation({ answer, place, accuracy }) {
    const l = { ...this.state.location };
    const said = [];
    if (accuracy !== undefined) { const a = Number(accuracy); if (!(a > 0)) throw new Error('location: accuracy is a distance in metres, e.g. accuracy=50.'); l.accuracy = Math.round(a); }
    if (place) { Object.assign(l, place, { name: undefined }); l.answer = answer || 'allow'; said.push(`the phone is at ${placeWords(l)}`); }
    if (answer) { if (!ANSWERS.includes(answer)) throw new Error(`location takes: allow, deny, ask, or a place as LAT,LON (not "${String(answer).slice(0, 30)}").`); l.answer = answer; }
    if (l.answer === 'allow') said.push(`the page is allowed the location${place ? '' : ` (${placeWords(l)})`}`);
    else if (l.answer === 'deny') said.push('the page is refused the location');
    else said.push('the question whether to allow the location is left open');
    this.state = { ...this.state, v: this.state.v + 1, location: l };
    if (l.answer !== 'ask') delete this.open.location;
    if (l.answer === 'deny') this.refusedOnce.location = true;
    this.touched.add('location');
    return said;
  }

  setNotifications(answer) {
    if (!ANSWERS.includes(answer)) throw new Error(`notifications takes: allow, deny or ask (not "${String(answer).slice(0, 30)}").`);
    this.state = { ...this.state, v: this.state.v + 1, notifications: { answer } };
    if (answer !== 'ask') delete this.open.notifications;
    if (answer === 'deny') this.refusedOnce.notifications = true;
    this.touched.add('notifications');
    const e = this.env();
    if (/iphone|ipad/.test(e.family || '') && !e.installed) this.notes.push('Safari on an iPhone has no notifications for a page in a browser tab: "Notification" does not exist there, so the page cannot ask and this answer changes nothing. Only a web app added to the home screen can (start the session with --installed to see that).');
    return [{ allow: 'the page may send notifications', deny: 'the page may not send notifications', ask: 'the question whether to allow notifications is left open' }[answer]];
  }

  async push(pages) {
    await Promise.all(pages.flatMap((p) => p.frames()).map((f) => f.evaluate((st) => (window.__bridgePrompts ? window.__bridgePrompts.set(st) : null), this.state).catch(() => null)));
  }

  // share done | share cancel: the person picks something in the sheet, or closes it.
  async answerShare(pages, answer) {
    if (!['done', 'cancel'].includes(answer)) throw new Error(`share takes: done (the person shares it with something) or cancel (they close the sheet), not "${String(answer).slice(0, 30)}".`);
    const n = (await Promise.all(pages.flatMap((p) => p.frames()).map((f) => f.evaluate((a) => (window.__bridgePrompts ? window.__bridgePrompts.answerShare(a) : 0), answer).catch(() => 0)))).reduce((a, b) => a + b, 0);
    const was = this.open.share;
    delete this.open.share;
    if (!n) return 'no share sheet is open: the page has not called the share function (or it was refused; see the lines above)';
    return answer === 'done' ? `the person shared it (${this.shareWords(was)}); the page is told that the share went through` : 'the person closed the share sheet; the page is told that the share was cancelled (AbortError)';
  }

  shareWords(e) {
    if (!e) return 'what the page gave';
    const bits = [e.title !== undefined ? `title ${quote(e.title)}` : '', e.text !== undefined ? `text ${quote(e.text, 80)}` : '', e.url ? `address ${e.url}` : '', e.files && e.files.length ? `${e.files.length} file${e.files.length === 1 ? '' : 's'} (${e.files.map((f) => `${f.name}, ${f.type || 'no type'}, ${Math.max(1, Math.round(f.size / 1024))} KB`).join('; ')})` : ''].filter(Boolean);
    return bits.join(', ') || 'nothing';
  }

  // The prompt a phone would have on the screen now, for the drawing and the words.
  promptNow() {
    const e = this.env(), apple = /iphone|ipad/.test(e.family || ''), kinds = ['location', 'notifications', 'share'].filter((k) => this.open[k]);
    if (!kinds.length) return null;
    const kind = kinds[0], ev = this.open[kind], site = ev.host || 'this site';
    const label = 'a stand-in drawing of the phone\'s own prompt; its wording differs by version';
    if (kind === 'share') return { kind, family: e.family || 'android', lines: [ev.title || ev.url || ev.text || (ev.files && ev.files[0] && ev.files[0].name) || 'Share', ...[ev.url && ev.title ? ev.url : '', ev.files && ev.files.length ? `${ev.files.length} file${ev.files.length === 1 ? '' : 's'}` : ''].filter(Boolean)], buttons: [], label: 'a stand-in drawing of the share sheet; the apps in it are the phone\'s own', answer: '"share done" or "share cancel"' };
    if (kind === 'location') return apple
      ? { kind, family: e.family, lines: [`“${site}” would like to use your current location.`], buttons: ['Don’t Allow', 'Allow'], label, answer: '"location allow", "location LAT,LON" or "location deny"' }
      : { kind, family: e.family || 'android', lines: [`${site} wants to use your device's location`], buttons: ['Allow while visiting the site', 'Allow this time', 'Never allow'], label, answer: '"location allow", "location LAT,LON" or "location deny"' };
    return apple
      ? { kind, family: e.family, lines: [`“${site}” Would Like to Send You Notifications`, 'Notifications may include alerts, sounds and icon badges.'], buttons: ['Don’t Allow', 'Allow'], label, answer: '"notifications allow" or "notifications deny"' }
      : { kind, family: e.family || 'android', lines: [`${site} wants to send you notifications`], buttons: ['Allow', 'Block'], label, answer: '"notifications allow" or "notifications deny"' };
  }

  // After a step: draw the open prompt (or take the drawing away). Returns true when the picture changed.
  async draw(page, { dark = false } = {}) {
    const p = this.promptNow();
    const key = p ? JSON.stringify([p.kind, p.lines, dark]) : null;
    const there = await page.evaluate(() => !!document.getElementById('__bridge_prompt')).catch(() => false);
    if (key === this.drawn && there === !!p) return false;
    await page.evaluate(drawPromptInPage, p ? { ...p, dark } : null).catch(() => {});
    this.drawn = key;
    return true;
  }

  // For a step's result: what the page asked for since the last report and what is open now. null when nothing.
  report({ said = [] } = {}) {
    const events = this.events; this.events = [];
    const e = this.env(), apple = /iphone|ipad/.test(e.family || ''), android = /android/.test(e.family || '');
    const did = [], notes = this.notes;
    this.notes = [];
    const count = {};
    for (const ev of events) {
      const from = ev.frame ? ' (from an embedded frame)' : '';
      if (ev.event === 'prompt' && ev.kind === 'share') did.push(`the page opened the share sheet${from} with ${this.shareWords(ev)}`);
      else if (ev.event === 'prompt') {
        did.push(`the page asked ${ev.kind === 'location' ? `for the location${ev.how === 'watch' ? ' (and to follow it)' : ''}` : 'to send notifications'}${from}${when(ev) ? ` ${when(ev)}` : ''}`);
        if (ev.gesture === false) notes.push(ev.kind === 'location' ? 'The page asked for the location before the person did anything. They cannot know yet what it is for, and most people refuse; ask when they tap something that needs it.' : 'The page asked to send notifications before the person did anything. Safari and Firefox ignore such a request, Chrome may hide it, and most people refuse; ask after a tap that shows what the notifications are for.');
      } else if (ev.event === 'asked') {
        const key = `${ev.kind}:${ev.answer}`;
        count[key] = (count[key] || 0) + 1;
        if (count[key] > 1) continue;
        if (ev.answer === 'allow') did.push(ev.kind === 'location' ? `the page read the location${from}: ${placeWords(this.state.location)}` : 'the page asked to send notifications and has the permission already: no prompt');
        else {
          did.push(`the page asked ${ev.kind === 'location' ? 'for the location' : 'to send notifications'}${from} and was refused at once: it had been told no, and a phone does not ask a second time`);
          notes.push(ev.kind === 'location' ? `After a refusal the page gets no second prompt. Only the person can change it, in ${apple ? 'Settings (Safari, Location) or by loading the page again when Safari is set to ask' : 'the site\'s settings in the browser'}; a page that keeps a "use my location" button should say so.` : 'After a refusal the page gets no second prompt. Only the person can change it, in the site\'s settings; a page that still offers to switch notifications on should say so.');
        }
      } else if (ev.event === 'notification') {
        if (ev.refused === 'android') { did.push(`the page tried to show a notification with new Notification(${quote(ev.title)}) and failed`); notes.push('Chrome on Android refuses new Notification(...) with an error ("Illegal constructor"): a notification there has to be shown through the service worker, registration.showNotification(...). The page\'s script stopped at that point unless it catches the error.'); }
        else if (ev.shown) did.push(`the page showed a notification: ${quote(ev.title)}${ev.body ? `, ${quote(ev.body, 100)}` : ''}${ev.icon ? ', with an icon' : ''}${ev.actions ? `, ${ev.actions} button${ev.actions === 1 ? '' : 's'}` : ''} (through ${ev.how})`);
        else did.push(`the page tried to show a notification ${quote(ev.title)} without permission: nothing is shown`);
      } else if (ev.event === 'share-refused') did.push(`the page called the share function and was refused: ${ev.why}`);
      else if (ev.event === 'vibrate') {
        const total = ev.pattern.reduce((a, b) => a + b, 0);
        if (!total) did.push('the page stopped the vibration');
        else if (ev.ignored) { did.push(`the page asked the phone to vibrate (${ev.pattern.join(', ')} ms) before the person had tapped anything: ignored`); }
        else did.push(`the phone vibrates: ${ev.pattern.length === 1 ? `${ev.pattern[0]} ms` : `${ev.pattern.join(', ')} ms (on, off, on…), ${total} ms in all`}`);
      }
    }
    for (const [key, n] of Object.entries(count)) if (n > 1) did.push(`(${key.startsWith('location') ? 'the location' : 'the notification permission'} was asked for ${n} times in this step)`);
    if (events.some((ev) => ev.event === 'vibrate' && !ev.ignored && ev.pattern.some(Boolean)) && android) notes.push('An iPhone does not vibrate for web pages (Safari has no vibration function); this feedback reaches Android only.');
    const p = this.promptNow();
    const openKinds = ['location', 'notifications', 'share'].filter((k) => this.open[k]);
    if (!did.length && !said.length && !p) return null;
    const lineBits = [...said];
    if (p) lineBits.push(p.kind === 'share' ? `the share sheet is open (${this.shareWords(this.open.share)}): answer with ${p.answer}` : `a prompt is open: ${p.lines[0]} [${p.buttons.join('] [')}]: answer with ${p.answer}`);
    if (p) notes.push(`While it is open a person can do nothing else on the page; the page waits. The drawing in the picture is a stand-in${openKinds.length > 1 ? `, and ${openKinds.length - 1} more question${openKinds.length > 2 ? 's wait' : ' waits'} behind it` : ''}.`);
    const res = { line: lineBits.join('; ') || did[0], open: openKinds, location: this.state.location.answer, notifications: this.state.notifications.answer };
    if (this.state.location.answer === 'allow') res.place = [this.state.location.lat, this.state.location.lon, this.state.location.accuracy];
    const rest = lineBits.length ? did : did.slice(1);
    if (rest.length) res.did = rest;
    if (notes.length) res.notes = [...new Set(notes)];
    return res;
  }

  // What a page's script error says about a phone that lacks the function it called.
  static missing(message, family) {
    if (!/iphone|ipad/.test(family || '')) return null;
    if (/vibrate is not a function/.test(message)) return 'The page called navigator.vibrate(...) and its script failed there: Safari on an iPhone has no vibration function. Check for it first ("vibrate" in navigator).';
    if (/Notification is not defined|Can't find variable: Notification/.test(message)) return 'The page used Notification and its script failed there: Safari on an iPhone has no notifications for a page in a browser tab, only for a web app added to the home screen. Check for it first ("Notification" in window).';
    return null;
  }

  // For the conditions stamp: only what the session set or the page asked for.
  stamp() {
    const out = {};
    const l = this.state.location;
    if (this.touched.has('location')) out.location = l.answer === 'allow' ? `allowed at ${round(l.lat)}, ${round(l.lon)}` : l.answer === 'deny' ? 'refused' : this.open.location ? 'prompt open' : null;
    if (this.touched.has('notifications')) out.notifications = { allow: 'allowed', deny: 'refused', ask: this.open.notifications ? 'prompt open' : null }[this.state.notifications.answer];
    return out;
  }
}
