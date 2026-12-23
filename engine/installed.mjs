// A page opened as an installed web app (docs/installed.md).
//
// "Add to Home Screen" turns a web page into something that looks like an app: its own window with no browser bars,
// the whole screen, display-mode standalone, started from the manifest's start_url. Pages behave differently there
// (the install banner goes, the layout reaches under the notch), and that is also where an "Update now" lives.
//
// This is not an imitation: Chromium itself installs the page (its own web-app installer, through the browser's
// PWA commands) into a profile made for the session and opens it in its own app window. What is emulated is the
// phone around it: the screen's size, touch, and the areas the notch and home bar take.
//
//   open()      install and open; says what the manifest and Chromium's install rules say
//   facts()     the app as it runs now: display mode, service worker, the version waiting
//   update()    ask for a new service worker now, as a phone does when the app is opened again
//   relaunch()  the person closes the app and opens it from the home screen
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// The areas of the screen that a phone keeps for itself, in CSS px, upright. Typical figures for the family.
export function screenOf(dev, name) {
  const s = dev.screen || dev.viewport;
  const ua = dev.userAgent || '';
  if (/iPhone/.test(ua)) {
    const island = s.height >= 852 && s.width >= 393, notch = s.height >= 812;
    return { family: 'iphone', width: s.width, height: s.height, top: island ? 59 : notch ? 47 : 20, bottom: notch ? 34 : 0, topName: island ? 'the status bar and Dynamic Island' : notch ? 'the status bar and notch' : 'the status bar', bottomName: 'the home indicator', source: `typical for ${name === 'mobile' || name === 'iphone' ? 'an iPhone 15' : name}` };
  }
  if (/iPad/.test(ua)) return { family: 'ipad', width: s.width, height: s.height, top: 24, bottom: 20, topName: 'the status bar', bottomName: 'the home indicator', source: 'typical for an iPad without a home button' };
  if (/Android/.test(ua)) return { family: 'android', width: s.width, height: s.height, top: 24, bottom: 24, topName: 'the status bar', bottomName: 'the gesture bar', system: true, source: 'typical for an Android phone with gesture navigation' };
  return { family: 'desktop', width: s.width, height: s.height, top: 0, bottom: 0, source: 'a desktop window' };
}

// Runs in the page: what it says about itself as an app.
const pageFacts = async () => {
  const modes = ['fullscreen', 'standalone', 'minimal-ui', 'browser', 'window-controls-overlay'].filter((m) => matchMedia(`(display-mode: ${m})`).matches);
  const meta = (n) => (document.querySelector(`meta[name="${n}"]`) || {}).content || null;
  const out = {
    displayMode: modes[0] || 'browser', window: [innerWidth, innerHeight],
    viewportFit: /viewport-fit\s*=\s*cover/i.test(meta('viewport') || '') ? 'cover' : null,
    ios: { capable: meta('apple-mobile-web-app-capable') || meta('mobile-web-app-capable'), statusBar: meta('apple-mobile-web-app-status-bar-style'), title: meta('apple-mobile-web-app-title'), touchIcon: !!document.querySelector('link[rel~="apple-touch-icon"], link[rel~="apple-touch-icon-precomposed"]'), startupImage: !!document.querySelector('link[rel~="apple-touch-startup-image"]') },
    themeColor: meta('theme-color'), manifestLink: (document.querySelector('link[rel~="manifest"]') || {}).href || null,
    worker: null,
  };
  if ('serviceWorker' in navigator) {
    const reg = await Promise.race([navigator.serviceWorker.getRegistration(), new Promise((ok) => setTimeout(() => ok(undefined), 2000))]).catch(() => undefined);
    out.worker = reg ? { scope: reg.scope, active: reg.active ? reg.active.state : null, script: (reg.active || reg.waiting || reg.installing || {}).scriptURL || null, waiting: !!reg.waiting, installing: !!reg.installing, controlsThisPage: !!navigator.serviceWorker.controller } : { none: true };
  }
  return out;
};

const ERRORS = {
  'no-manifest': 'the page links no web app manifest',
  'manifest-empty': 'the manifest could not be read or is empty',
  'start-url-not-valid': 'the manifest\'s start_url is not valid',
  'manifest-missing-name-or-short-name': 'the manifest has no name or short_name',
  'manifest-display-not-supported': 'the manifest\'s display is not standalone, fullscreen or minimal-ui',
  'manifest-missing-suitable-icon': 'the manifest has no icon of at least 144 px (PNG, SVG or WebP)',
  'no-acceptable-icon': 'none of the manifest\'s icons could be used (too small, or it could not be loaded)',
  'cannot-download-icon': 'an icon in the manifest could not be downloaded',
  'no-icon-available': 'the downloaded icon was empty or broken',
  'not-from-secure-origin': 'the page is not served over https',
  'in-incognito': 'the browser is in a private window',
  'prefer-related-applications': 'the manifest prefers a store app (prefer_related_applications)',
  'platform-not-supported-on-android': 'the manifest names a platform this phone does not support',
};

// Chromium answers these within a second or two. One start in about twenty on GitHub's machines never answered at
// all (which call was not found); with a limit, such a start fails with words instead of leaving the session silent.
const within = (ms, promise, what) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => no(new Error(`Chromium did not ${what} within ${ms / 1000} seconds. Start the session again; if it keeps happening, the page cannot be opened as an installed app here.`)), ms); })]).finally(() => clearTimeout(t)); };

export class Installed {
  // env: { engine (Playwright's chromium), contextOptions, device, deviceName, prepare(context) }
  constructor(env) { this.env = env; this.context = null; this.page = null; this.dir = null; this.manifestId = null; this.screen = null; this.said = null; }

  async open(url) {
    const { engine, contextOptions, device, deviceName, prepare } = this.env;
    const scr = (this.screen = screenOf(device, deviceName));
    // On Android the system draws its bars outside the app; on an iPhone the app has the whole screen and is told
    // where the bars are (safe areas) when it asks for the whole screen (viewport-fit=cover).
    const win = { width: scr.width, height: scr.system ? scr.height - scr.top - scr.bottom : scr.height };
    this.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-app-'));
    // The full Chromium (not the headless shell): only it has the web-app installer.
    this.context = await engine.launchPersistentContext(this.dir, { channel: 'chromium', ...contextOptions, viewport: win, screen: { width: scr.width, height: scr.height } });
    if (prepare) await prepare(this.context);
    const tab = this.context.pages()[0] || await this.context.newPage();
    await tab.goto(url, { waitUntil: 'load', timeout: 45000 });
    await tab.waitForTimeout(700);   // a service worker registers after load
    const cdp = await this.context.newCDPSession(tab);
    const m = await within(20000, cdp.send('Page.getAppManifest'), 'read the manifest').catch(() => ({}));
    const problems = (await within(20000, cdp.send('Page.getInstallabilityErrors'), 'check its install rules').catch(() => ({ installabilityErrors: [] }))).installabilityErrors || [];
    let manifest = null;
    try { manifest = m.data ? JSON.parse(m.data) : null; } catch { manifest = null; }
    const inTab = await within(15000, tab.evaluate(pageFacts), 'answer in the tab').catch(() => null);
    const said = { address: url, manifest: manifest ? { address: m.url, name: manifest.name || null, shortName: manifest.short_name || null, startUrl: manifest.start_url || null, scope: manifest.scope || null, display: manifest.display || null, themeColor: manifest.theme_color || null, backgroundColor: manifest.background_color || null, icons: (manifest.icons || []).map((i) => `${i.sizes || '?'}${i.purpose ? ` ${i.purpose}` : ''}`).slice(0, 12), orientation: manifest.orientation || null } : null,
      manifestErrors: (m.errors || []).map((e) => e.message).slice(0, 6), chromeSays: problems.map((p) => ERRORS[p.errorId] || p.errorId), inBrowser: inTab ? { displayMode: inTab.displayMode } : null };
    if (!manifest) {
      await this.close();
      throw new Error(`This page links no web app manifest (or it cannot be read${m.errors && m.errors[0] ? `: ${m.errors[0].message}` : ''}), so there is nothing to install. On Android, "Add to Home screen" then makes a shortcut that opens the page in the browser, with its bars; on an iPhone it opens as a web app only if the page says apple-mobile-web-app-capable${inTab && inTab.ios.capable ? ' (this page does)' : ' (this page does not)'} or, from iOS 26, if the person leaves "Open as Web App" on. Open it as an ordinary session to see the page.`);
    }
    this.manifestId = (m.manifest && m.manifest.id) || new URL(manifest.id || manifest.start_url || '/', m.url || url).href;
    const bs = await this.context.browser().newBrowserCDPSession();
    try {
      await within(60000, bs.send('PWA.install', { manifestId: this.manifestId, installUrlOrBundleUrl: url }), 'finish installing the app');
      await bs.send('PWA.changeAppUserSettings', { manifestId: this.manifestId, displayMode: 'standalone' }).catch(() => {});
    } catch (e) {
      await this.close();
      throw new Error(`Chromium could not install this page as an app: ${String(e.message || e).split('\n')[0].replace(/^.*?PWA\.install\)?:?\s*/, '').slice(0, 200)}${said.chromeSays.length ? `. Its install rules say: ${said.chromeSays.join('; ')}` : ''}.`);
    }
    this.bs = bs;
    await this.launch();
    await within(10000, tab.close(), 'close the tab').catch(() => {});
    said.startedAt = this.page.url();
    this.said = said;
    return said;
  }

  // The app opened from the home screen: its own window, at the manifest's start_url.
  async launch() {
    const t = [Date.now()], lap = (name) => { t.push(Date.now()); (this.laps ||= []).push(`${name} ${t[t.length - 1] - t[t.length - 2]} ms`); };
    this.laps = [];
    const opened = this.context.waitForEvent('page', { timeout: 15000 });
    opened.catch(() => {});
    await within(30000, this.bs.send('PWA.launch', { manifestId: this.manifestId }), 'open the app');
    this.page = await opened;
    lap('window');
    await this.page.waitForLoadState('load', { timeout: 45000 }).catch(() => {});
    lap('load');
    const scr = this.screen;
    this.cdp = await this.context.newCDPSession(this.page);
    const cover = await within(15000, this.page.evaluate(() => /viewport-fit\s*=\s*cover/i.test((document.querySelector('meta[name="viewport"]') || {}).content || '')), 'answer in the app window').catch(() => false);
    this.insets = !scr.system && (scr.top || scr.bottom) ? { top: scr.top, bottom: scr.bottom } : null;
    // The page is told where the bars are (env(safe-area-inset-*)), as on the phone.
    if (this.insets) await this.cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: this.insets }).catch(() => { this.insets = null; });
    // A phone has them from the first moment; a script that reads them once while the page loads must find them.
    lap('insets');
    if (this.insets) await this.page.reload({ waitUntil: 'load', timeout: 45000 }).catch(() => {});
    lap('reload');
    this.cover = cover;
    return this.page;
  }

  // What lies under the phone's own bars, for the layout check: only where the app draws there at all.
  covered(scrollY = 0) {
    const scr = this.screen;
    if (!this.insets || !scr) return [];
    const out = [];
    if (scr.top) out.push({ name: scr.topName, box: [0, 0, scr.width, scr.top], stuckOnly: scrollY > 0 });
    if (scr.bottom) out.push({ name: scr.bottomName, box: [0, scr.height - scr.bottom, scr.width, scr.bottom], stuckOnly: true });
    return out;
  }

  async facts() {
    const f = await this.page.evaluate(pageFacts).catch(() => null);
    if (!f) return null;
    const scr = this.screen, notes = [];
    // The window itself, as the browser was told to be: for a page wider than the screen innerWidth counts the page.
    const vp = this.page.viewportSize();
    const out = { displayMode: f.displayMode, window: vp ? [vp.width, vp.height] : f.window, startedAt: this.said ? this.said.startedAt : null, worker: f.worker };
    if (this.insets) {
      out.safeAreas = { ...this.insets, source: scr.source };
      if (!(f.viewportFit && f.ios.statusBar === 'black-translucent')) notes.push(`here the page is given the whole screen and told where ${scr.topName} and ${scr.bottomName} are, as an iPhone does for a page with viewport-fit=cover and a black-translucent status bar; this page ${f.viewportFit ? 'asks for viewport-fit=cover' : 'does not ask for viewport-fit=cover'} and ${f.ios.statusBar ? `sets the status bar to "${f.ios.statusBar}"` : 'sets no status-bar style'}, so a real iPhone keeps it clear of those areas in its own way: judge the top ${scr.top} px and bottom ${scr.bottom} px on the iPhone mode, not here`);
    } else if (scr.system) notes.push(`the window is the screen without ${scr.topName} and ${scr.bottomName} (${scr.top} and ${scr.bottom} px, ${scr.source}), which Android draws itself, in the manifest's theme colour`);
    const w = f.worker;
    out.workerInWords = !w ? 'this browser has no service workers' : w.none ? 'no service worker is registered: the app needs the network every time it is opened' : `a service worker is ${w.active || 'being installed'}${w.controlsThisPage ? ' and serves this page' : ''}${w.waiting ? '; a new version is waiting to take over' : ''}${w.installing ? '; a new version is being installed' : ''}`;
    if (scr.family === 'iphone' || scr.family === 'ipad') {
      const i = f.ios;
      notes.push(`for an iPhone's home screen: ${i.touchIcon ? 'an apple-touch-icon is given' : 'no apple-touch-icon (the manifest\'s icons are used, or a picture of the page)'}; ${i.startupImage ? 'a launch picture is given' : 'no launch picture (a blank screen in the background colour shows while it starts)'}`);
      notes.push('navigator.standalone, which pages use to tell an installed app on an iPhone, is not set by this browser; display-mode is');
    }
    out.notes = notes;
    return out;
  }

  // A phone looks for a new service worker when the app is opened or a page in it is loaded (at most a day apart
  // when nothing else asks). Here: now.
  async update() {
    const before = await this.page.evaluate(pageFacts).catch(() => null);
    if (!before || !before.worker || before.worker.none) return { asked: false, found: false, words: 'no service worker is registered, so there is nothing to update: a new version arrives whenever the pages are loaded again' };
    const r = await this.page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const had = !!reg.waiting;
      let found = false;
      reg.addEventListener('updatefound', () => { found = true; });
      try { await reg.update(); } catch (e) { return { error: String(e.message || e) }; }
      // An install takes a moment: wait for it to settle.
      for (let i = 0; i < 50 && (reg.installing || (found && !reg.waiting && reg.active && reg.active.state !== 'activated')); i++) await new Promise((ok) => setTimeout(ok, 100));
      return { had, found, waiting: !!reg.waiting, installing: !!reg.installing, active: reg.active ? reg.active.state : null };
    }).catch((e) => ({ error: String(e.message || e).split('\n')[0] }));
    if (r.error) return { asked: true, found: false, error: r.error, words: `the check for a new version failed: ${r.error}` };
    await this.page.waitForTimeout(400);
    if (r.waiting) return { asked: true, found: true, waiting: true, words: `${r.had && !r.found ? 'a new version was already waiting' : 'a new version was found and installed'}; it waits until the app is closed, or until the page tells it to take over (an "Update now")` };
    if (r.found) return { asked: true, found: true, waiting: false, words: 'a new version was found and took over at once (its service worker does not wait)' };
    return { asked: true, found: false, words: 'the service worker on the server is the same as the one installed: no new version' };
  }

  // The person closes the app (swipes it away) and opens it again from the home screen. A version that was
  // waiting takes over then.
  async relaunch() {
    const waiting = await this.page.evaluate(pageFacts).then((f) => !!(f.worker && f.worker.waiting)).catch(() => false);
    const old = this.page;
    for (const p of this.context.pages()) if (p !== old) await p.close().catch(() => {});
    // Keep the browser alive while its only window closes.
    const t0 = Date.now();
    const keep = await this.context.newPage();
    const t1 = Date.now();
    await old.close().catch(() => {});
    const t2 = Date.now();
    await keep.waitForTimeout(600);
    await this.launch();
    const t3 = Date.now();
    await keep.close().catch(() => {});
    await this.page.waitForTimeout(500);
    return { waitingBefore: waiting, startedAt: this.page.url(), laps: [`spare window ${t1 - t0} ms`, `closing the app ${t2 - t1} ms`, ...this.laps, `closing the spare window ${Date.now() - t3 - 500} ms`] };
  }

  async close() {
    if (this.context) await this.context.close().catch(() => {});
    this.context = null; this.page = null;
    if (this.dir) await fs.rm(this.dir, { recursive: true, force: true }).catch(() => {});
    this.dir = null;
  }
}

// What "Add to Home Screen" would do with this page, in words, from what open() found.
export function installInWords(said) {
  const m = said.manifest, lines = [];
  lines.push(`installed by Chromium's own installer as "${m.name || m.shortName || '(no name)'}"${m.shortName && m.name && m.shortName !== m.name ? ` (under the icon: "${m.shortName}")` : ''}; opened at ${said.startedAt}`);
  lines.push(`the manifest asks for display "${m.display || 'browser (nothing said)'}"${m.display === 'minimal-ui' ? ' (an iPhone has no minimal-ui: it opens such an app in Safari)' : m.display === 'browser' || !m.display ? ' (that is a browser tab, not an app window; it was opened as an app here all the same)' : ''}${m.orientation ? `, orientation "${m.orientation}"` : ''}, icons: ${m.icons.length ? m.icons.join(', ') : 'none'}`);
  lines.push(said.chromeSays.length ? `Chrome on Android would not offer to install it: ${said.chromeSays.join('; ')}` : 'Chrome\'s install rules are met (it would offer "Install app")');
  if (said.manifestErrors.length) lines.push(`the manifest has errors: ${said.manifestErrors.join('; ')}`);
  return lines;
}
