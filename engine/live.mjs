// Conditions that change while a session runs (docs/conditions-live.md).
//
// A phone's surroundings do not hold still: the connection drops in a lift and comes back, the phone is turned on
// its side, evening comes and the colours go dark, an older phone is slow. Each is a step that can be given at any
// point of a session, and each is noted in the conditions stamp of every result from then on:
//
//   network offline | slow | 3g | 4g | online     the connection
//   orientation portrait | landscape              the way the device is held (phones and tablets)
//   colors dark | light                           the system's colour scheme
//   motion reduced | normal                       the system's "reduce motion" setting
//   cpu 4 | normal                                a processor that many times slower
//
// And life interrupting:
//
//   background [SECONDS] | foreground             the app is sent to the background or the phone is locked, then
//                                                 comes back (the page is told; a stand-in)
//   storage clear                                 the browser removes the site's data, as Safari does for a site
//                                                 not opened for seven days; then the page is opened again
//   storage full | normal                         the site's storage is nearly full: writes fail (Chromium, Edge)
//
// They stay until changed back, across page loads and a change of device, and plug into the shared stamp
// (conditions.mjs setCondition), so every mode says them the same way.
import { setCondition, setting, REAL, EMULATED, APPROXIMATE } from './conditions.mjs';

// Down and up in bytes a second, delay in ms. 3g and 4g are Lighthouse's mobile figures; slow is Chrome's "Slow 3G".
export const NETWORKS = {
  slow: { latency: 2000, downloadThroughput: 400e3 / 8, uploadThroughput: 400e3 / 8, words: 'a poor connection: 0.4 Mbit/s down and up, 2 s delay' },
  '3g': { latency: 300, downloadThroughput: 0.7e6 / 8, uploadThroughput: 0.35e6 / 8, words: '3G: 0.7 Mbit/s down, 0.35 up, 0.3 s delay' },
  '4g': { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8, words: '4G: 1.6 Mbit/s down, 0.75 up, 0.15 s delay' },
};
export const KINDS = ['network', 'orientation', 'colors', 'motion', 'cpu', 'textsize'];

// Runs in every document: the text, and only the text, is enlarged, as by the text-size setting of a phone's
// browser. The newest setting wins (each change adds this script again with a higher number).
const textSizeInPage = ({ v, pct }) => {
  if (window.__bridgeTextSize && window.__bridgeTextSize.v >= v) return;
  window.__bridgeTextSize = { v, pct };
  const put = () => {
    let st = document.getElementById('__bridge_textsize');
    if (window.__bridgeTextSize.pct === 100) { if (st) st.remove(); return; }
    if (!st) { st = document.createElement('style'); st.id = '__bridge_textsize'; (document.head || document.documentElement).appendChild(st); }
    st.textContent = `html{-webkit-text-size-adjust:${window.__bridgeTextSize.pct}% !important;text-size-adjust:${window.__bridgeTextSize.pct}% !important}`;
  };
  if (document.documentElement) put();
  else new MutationObserver((_, o) => { if (document.documentElement) { o.disconnect(); put(); } }).observe(document, { childList: true });
};
// Runs in the page: how many pieces of text keep their size (they set text-size-adjust themselves).
const fixedTextInPage = () => {
  let n = 0;
  const w = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    const el = t.parentElement;
    if (!el || seen.has(el) || !t.textContent.trim()) continue;
    seen.add(el);
    const a = getComputedStyle(el).textSizeAdjust || getComputedStyle(el).webkitTextSizeAdjust;
    if (a && a !== 'auto' && a !== `${window.__bridgeTextSize ? window.__bridgeTextSize.pct : 100}%`) n++;
  }
  return n;
};

// Runs in a document: the page is told that it is hidden (or visible again), as when the app goes to the
// background. Only what the page is told changes: its timers and requests run on.
export const tellHidden = (hidden) => {
  try {
    if (hidden) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    } else { delete document.visibilityState; delete document.hidden; }
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
    window.dispatchEvent(new Event(hidden ? 'blur' : 'focus'));
    return document.visibilityState;
  } catch (e) { return `failed: ${e.message}`; }
};

// Runs in the page: remove what a script can store for this site, and say what was there.
const clearInPage = async () => {
  const out = { localStorage: 0, sessionStorage: 0, databases: [], caches: [], workers: 0, failed: [] };
  try { out.localStorage = localStorage.length; localStorage.clear(); } catch (e) { out.failed.push('localStorage'); }
  try { out.sessionStorage = sessionStorage.length; } catch {}
  try {
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    for (const d of dbs) { out.databases.push(d.name); await new Promise((ok) => { const r = indexedDB.deleteDatabase(d.name); r.onsuccess = r.onerror = r.onblocked = ok; setTimeout(ok, 1500); }); }
  } catch (e) { out.failed.push('IndexedDB'); }
  try { if (self.caches) for (const k of await caches.keys()) { out.caches.push(k); await caches.delete(k); } } catch (e) { out.failed.push('caches'); }
  try { if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) { out.workers++; await r.unregister(); } } catch (e) { out.failed.push('service workers'); }
  return out;
};
const one = (kind, value, list) => { const v = String(value ?? '').toLowerCase().trim(); if (!list.includes(v)) throw new Error(`${kind} takes one of: ${list.join(', ')}${v ? ` (not "${v.slice(0, 30)}")` : ''}.`); return v; };

// Where the system's own setting is changed (Windows with Firefox): change it, and see that the page was told.
export async function lessMotion(e, less) {
  await e.lessMotion(less);
  const told = () => e.page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches).catch(() => null);
  for (let i = 0; i < 25; i++) { if ((await told()) === less) return; await new Promise((ok) => setTimeout(ok, 200)); }
  if (less) await e.lessMotion(false).catch(() => {});
  throw new Error(`Windows' setting was changed, but the browser did not tell the page within 5 s that ${less ? 'less motion is wanted' : 'motion is wanted again'}.`);
}

export class Live {
  // env(): { page, context, cdp, touch, device, windows, landscapeOf(name) } as they are now.
  constructor(env) { this.env = env; this.state = {}; this.upright = null; }

  // What is in force now, for a result.
  now() { return { ...this.state }; }

  stamp() {
    const s = this.state;
    setCondition('network', s.network ? setting(s.network, EMULATED) : null);
    setCondition('orientation', s.orientation ? setting(s.orientation, EMULATED) : null);
    setCondition('motion', s.motion ? setting(s.motion, this.env().lessMotion ? REAL : EMULATED) : null);
    setCondition('cpu', s.cpu ? setting(`${s.cpu}x slower`, EMULATED) : null);
    setCondition('textsize', s.textsize ? setting(s.textsize, APPROXIMATE) : null);
    // Colours are already in every stamp, as measured in the page.
  }

  forget() { this.state = {}; this.upright = null; this.hiddenSince = null; setCondition('background', null); setCondition('storage', null); this.stamp(); }

  // The app goes to the background (or the phone is locked). seconds: come back by itself after that long.
  async background(seconds) {
    const e = this.env();
    if (this.hiddenSince) throw new Error('The app is already in the background. Bring it back with: foreground');
    const n = seconds === undefined || seconds === '' ? null : Number(seconds);
    if (n !== null && !(n > 0 && n <= 60)) throw new Error('background takes how many seconds the app stays away, up to 60, or nothing (it stays away until "foreground").');
    for (const f of e.page.frames()) await f.evaluate(tellHidden, true).catch(() => {});
    this.hiddenSince = Date.now();
    setCondition('background', setting('the app is in the background', EMULATED));
    const told = 'the page is told that it is hidden (visibilitychange, blur), as when a person switches to another app or locks the phone';
    if (n === null) return `${told}; it stays so until "foreground". Its timers and requests run on here; a real phone stops them after a few seconds`;
    await new Promise((ok) => setTimeout(ok, n * 1000));
    return `${told}; ${await this.foreground()}`;
  }

  async foreground() {
    const e = this.env();
    if (!this.hiddenSince) throw new Error('The app is not in the background.');
    const away = Math.round((Date.now() - this.hiddenSince) / 100) / 10;
    for (const f of e.page.frames()) await f.evaluate(tellHidden, false).catch(() => {});
    this.hiddenSince = null;
    setCondition('background', null);
    return `after ${away} s the page is told that it is visible again (visibilitychange, focus). Its timers and requests ran on meanwhile; a real phone stops them, and after a long time away may load the page anew`;
  }

  // storage clear | full | normal
  async storage(value) {
    const e = this.env(), v = one('storage', value, ['clear', 'full', 'normal']);
    const origin = (() => { try { return new URL(e.page.url()).origin; } catch { return null; } })();
    if (!origin || origin === 'null') throw new Error('This page has no site whose storage could be changed (it was not opened from a web address).');
    if (v === 'clear') {
      const was = await e.page.evaluate(clearInPage);
      // Cookies a script can read go too; cookies only the server can read (HttpOnly) stay, as with Safari.
      const cookies = await e.context.cookies(e.page.url()).catch(() => []);
      const gone = cookies.filter((c) => !c.httpOnly);
      for (const c of gone) await e.context.clearCookies({ name: c.name, domain: c.domain, path: c.path }).catch(() => {});
      await e.page.reload({ waitUntil: 'load', timeout: 45000 }).catch(() => {});
      const bits = [`${was.localStorage} localStorage entr${was.localStorage === 1 ? 'y' : 'ies'}`, `${was.databases.length} IndexedDB database${was.databases.length === 1 ? '' : 's'}`, `${was.caches.length} cache${was.caches.length === 1 ? '' : 's'}`, `${was.workers} service worker${was.workers === 1 ? '' : 's'}`, `${gone.length} cookie${gone.length === 1 ? '' : 's'} that scripts can read`];
      return { said: `the site's stored data was removed (${bits.join(', ')}; ${cookies.length - gone.length} cookie${cookies.length - gone.length === 1 ? '' : 's'} that only the server can read ${cookies.length - gone.length === 1 ? 'was' : 'were'} kept), as Safari does for a site not opened for seven days unless it is installed on the home screen; then the page was opened again${was.failed.length ? `; could not be cleared: ${was.failed.join(', ')}` : ''}`, cleared: { ...was, cookiesRemoved: gone.length, cookiesKept: cookies.length - gone.length } };
    }
    if (!e.cdp) throw new Error('Only Chromium and Edge can make a site\'s storage full. In this browser: storage clear.');
    if (v === 'normal') {
      await e.cdp.send('Storage.overrideQuotaForOrigin', { origin });
      setCondition('storage', null);
      return { said: 'the site\'s storage has its normal room again' };
    }
    const usage = await e.page.evaluate(() => (navigator.storage && navigator.storage.estimate ? navigator.storage.estimate().then((x) => x.usage || 0) : 0)).catch(() => 0);
    const quota = usage + 16 * 1024;
    await e.cdp.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: quota });
    setCondition('storage', setting('nearly full', EMULATED));
    return { said: `the site's storage is nearly full: ${Math.round(usage / 1024)} KB are in use and 16 KB are left, so larger writes to IndexedDB and the Cache API fail (QuotaExceededError), as on a phone with no room; localStorage has its own limit and is not affected, and navigator.storage.estimate() may still report the old room`, usage, quota };
  }

  // One step. Returns what was done, in words.
  async set(kind, value) {
    const e = this.env();
    let said;
    if (kind === 'network') {
      const v = one(kind, value, ['offline', 'slow', '3g', '4g', 'online']);
      if (NETWORKS[v] && !e.cdp) throw new Error(`Only Chromium and Edge can slow the connection down. In this browser the connection can be cut and restored: network offline, network online.`);
      await this.network(v);
      this.state.network = v === 'online' ? undefined : v;
      // Measured: the browsers' own offline and slow-down settings act on requests made from then on. A transfer
      // that is already under way runs on as it was, which a real dropped connection would not allow.
      said = v === 'offline' ? 'the connection is cut: the page is told that it is offline and every request made from now on fails (a transfer already under way still runs to its end, unlike on a real dropped connection)'
        : v === 'online' ? 'the connection is back at full speed, and the page is told that it is online'
          : `the connection is ${NETWORKS[v].words}, for requests made from now on`;
    } else if (kind === 'orientation') {
      const v = one(kind, value, ['portrait', 'landscape']);
      if (e.windows) throw new Error('A PC screen is not turned on its side. For another shape of window, use the window or device step.');
      if (!e.touch) throw new Error(`"${e.device}" is not a device that is held in the hand. Turn a phone or a tablet: device mobile, device tablet.`);
      const size = await this.turn(v);
      this.state.orientation = v;
      said = `the device is held ${v === 'landscape' ? 'on its side' : 'upright'}: the window is ${size.width}x${size.height}${size.exact ? '' : ' (the upright window turned; on a real phone the browser\'s bars take a different share of the screen on its side)'}`;
    } else if (kind === 'colors') {
      const v = one(kind, value, ['dark', 'light']);
      this.state.colors = v;
      await this.media();
      said = `the system's colours are ${v}: pages that follow the system's choice change, others stay as they are`;
    } else if (kind === 'motion') {
      const v = one(kind, value, ['reduced', 'normal']);
      const was = this.state.motion;
      this.state.motion = v === 'reduced' ? 'reduced' : undefined;
      try { await this.media(); } catch (err) { this.state.motion = v === 'reduced' ? undefined : was; throw err; }
      said = v === 'reduced' ? 'the system asks for less motion: pages that honour it calm their animations' : 'the system no longer asks for less motion';
    } else if (kind === 'cpu') {
      const v = String(value ?? '').toLowerCase().trim();
      const rate = v === 'normal' || v === '1' ? 1 : Number(v.replace(/x$/, ''));
      if (!(rate >= 1 && rate <= 20)) throw new Error('cpu takes how many times slower the processor is, from 2 to 20 (4 is a mid-range phone, 6 an old one), or "normal".');
      if (!e.cdp) throw new Error('Only Chromium and Edge can slow the processor down.');
      this.state.cpu = rate === 1 ? undefined : rate;
      await e.cdp.send('Emulation.setCPUThrottlingRate', { rate });
      said = rate === 1 ? 'the processor is at full speed' : `the processor is ${rate} times slower: scripts, layout and drawing take that much longer`;
    } else if (kind === 'textsize') {
      const v = String(value ?? '').toLowerCase().trim();
      const pct = v === 'normal' ? 100 : v === 'larger' ? 130 : v === 'largest' ? 200 : Number(v.replace(/%$/, ''));
      if (!(pct >= 50 && pct <= 300)) throw new Error('textsize takes a percentage from 50 to 300 (an iPhone\'s Safari offers 50 to 300), or larger (130), largest (200), normal.');
      if (!e.touch || !e.cdp || e.windows) throw new Error('textsize enlarges only the text, as the text-size setting of a phone\'s browser does. That works here on a phone or tablet device in Chromium. On other devices the whole page is enlarged instead: zoom (Windows: browserzoom).');
      this.state.textsize = pct === 100 ? undefined : pct;
      await this.textSize();
      await new Promise((ok) => setTimeout(ok, 150));
      const fixed = pct === 100 ? 0 : await e.page.evaluate(fixedTextInPage).catch(() => 0);
      said = pct === 100 ? 'text is at its normal size again'
        : `text is ${pct < 100 ? 'reduced' : 'enlarged'} to ${pct}%, and only the text: boxes, pictures and the window keep their size, as with the text-size setting ("aA") of Safari on an iPhone${fixed ? `. ${fixed} piece${fixed === 1 ? '' : 's'} of text on this page keep${fixed === 1 ? 's' : ''} its size (the page sets text-size-adjust there)` : ''}. Chrome on Android enlarges the whole page instead, which is kinder to layouts`;
    } else throw new Error(`"${kind}" is not a condition that can be changed here. Known: ${KINDS.join(', ')}.`);
    this.stamp();
    return said;
  }

  async network(v) {
    const e = this.env();
    await e.context.setOffline(v === 'offline');
    if (e.cdp && v !== 'offline') {
      const p = NETWORKS[v];
      await e.cdp.send('Network.emulateNetworkConditions', p ? { offline: false, latency: p.latency, downloadThroughput: p.downloadThroughput, uploadThroughput: p.uploadThroughput } : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
    }
  }

  async media() {
    const e = this.env(), s = this.state;
    if (e.lessMotion) return lessMotion(e, s.motion === 'reduced');   // (colours are Windows' own there, too)
    for (const p of e.context.pages()) await p.emulateMedia({ ...(s.colors ? { colorScheme: s.colors } : {}), reducedMotion: s.motion === 'reduced' ? 'reduce' : 'no-preference' }   /* not null: that hands the choice to the machine's own setting, which is "reduce" for WebKit on Linux */).catch(() => {});
  }

  // The text size reaches every document of this browser context, now and after each page load.
  async textSize() {
    const e = this.env(), arg = { v: (this.textVersion = (this.textVersion || 0) + 1), pct: this.state.textsize || 100 };
    await e.context.addInitScript(textSizeInPage, arg);
    for (const p of e.context.pages()) for (const f of p.frames()) await f.evaluate(textSizeInPage, arg).catch(() => {});
  }

  async turn(v) {
    const e = this.env(), now = e.page.viewportSize();
    if (!now) throw new Error('This window has no size that can be turned.');
    if (!this.upright || this.uprightFor !== e.device) { this.upright = now.width <= now.height ? { ...now } : { width: now.height, height: now.width }; this.uprightFor = e.device; }
    const twin = v === 'landscape' ? e.landscapeOf(e.device) : null;
    const size = v === 'portrait' ? this.upright : twin || { width: this.upright.height, height: this.upright.width };
    await e.page.setViewportSize(size);
    return { ...size, exact: v === 'portrait' || !!twin };
  }

  // After the page or the whole browser context was replaced (another device, a restart): put back what holds.
  // Returns, in words, what cannot hold on the device the session has now. Those are dropped from the session unless
  // keep is set (a matrix passes through devices and comes back to its own).
  async apply({ keep = false } = {}) {
    const e = this.env(), s = this.state, dropped = [];
    if (s.network) await this.network(s.network).catch(() => {});
    if (s.colors || s.motion) await this.media().catch((err) => { dropped.push(`motion ${s.motion} does not hold: ${err.message}`); s.motion = undefined; });
    if (s.cpu && e.cdp) await e.cdp.send('Emulation.setCPUThrottlingRate', { rate: s.cpu }).catch(() => {});
    if (s.textsize) {
      if (e.touch && e.cdp && !e.windows) await this.textSize().catch(() => {});
      else { dropped.push(`text size ${s.textsize}% does not hold on this device: only the text of a phone or tablet in Chromium can be enlarged (here: zoom)`); if (!keep) s.textsize = undefined; }
    }
    // A new page is not in the background, and a new browser has its normal storage.
    this.hiddenSince = null; setCondition('background', null);
    if (s.orientation) {
      this.upright = null;
      if (e.touch && !e.windows && s.orientation === 'landscape') await this.turn('landscape').catch(() => {});
      else if (!e.touch) { dropped.push(`orientation ${s.orientation} does not hold on this device: it is not one that is turned in the hand`); if (!keep) s.orientation = undefined; }
    }
    this.stamp();
    return dropped;
  }

  // Before the first page of a new browser context loads (another device): what must be in force from the first
  // moment. A page that loads at the normal text size and then has its text enlarged jumps; a phone set to larger
  // text shows the page large from the start.
  async before(context, { touch, chromium, windows }) {
    if (this.state.textsize && touch && chromium && !windows) await context.addInitScript(textSizeInPage, { v: (this.textVersion = (this.textVersion || 0) + 1), pct: this.state.textsize }).catch(() => {});
  }
}
