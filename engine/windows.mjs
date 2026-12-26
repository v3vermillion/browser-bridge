// Windows mode (Microsoft Edge, or Mozilla Firefox): the parts of "a person at a Windows PC" that live outside the page.
//
// On a Windows machine (GitHub's free Windows runners) this drives the real thing: the installed browser in a real,
// maximized window, with Windows' own screen resolution, display scale and contrast theme changed the way the
// Settings app changes them. A long-running PowerShell helper (windows-host.ps1) does the Windows side: settings,
// whole-screen screenshots, real key presses.
//
// Anything that could not be set for real is listed in `approximations`, in plain words, and travels with every
// result. Nothing is silently faked.
//
// Off Windows (tests, local development) the same class runs as a stand-in on Playwright's own Chromium, with every
// setting emulated and reported as such, so the engine's Windows code path can be exercised anywhere.
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { registerMode, stamp, setting, REAL, EMULATED, APPROXIMATE } from './conditions.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const onWindows = process.platform === 'win32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------- the PowerShell helper
export class Desktop {
  static async start() {
    if (!onWindows) throw new Error('The Windows desktop helper only runs on Windows.');
    const d = new Desktop();
    d.pending = new Map();
    d.nextId = 1;
    d.stderr = '';
    d.proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'windows-host.ps1')], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    d.proc.stderr.on('data', (b) => { d.stderr = (d.stderr + b).slice(-4000); });
    const ready = new Promise((ok, fail) => {
      d.pending.set(0, { ok, fail });
      d.proc.on('exit', (code) => {
        d.dead = true;
        for (const p of d.pending.values()) p.fail(new Error(`Windows helper exited (${code}): ${d.stderr.trim().split('\n').slice(0, 6).join(' | ')}`));
        d.pending.clear();
      });
      d.proc.on('error', fail);
    });
    readline.createInterface({ input: d.proc.stdout }).on('line', (line) => {
      const i = line.indexOf('@@BRIDGE@@');
      if (i < 0) return;
      let msg; try { msg = JSON.parse(line.slice(i + 10)); } catch { return; }
      const p = d.pending.get(msg.id);
      if (!p) return;
      d.pending.delete(msg.id);
      if (msg.ok) p.ok(msg.value); else p.fail(new Error(msg.error || 'Windows helper error'));
    });
    await Promise.race([ready, new Promise((_, fail) => setTimeout(() => fail(new Error(`Windows helper did not start in 90s: ${d.stderr.trim().slice(0, 600)}`)), 90000))]);
    return d;
  }

  call(fn, args = {}, timeoutMs = 60000) {
    if (this.dead) return Promise.reject(new Error('Windows helper is not running'));
    const id = this.nextId++;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => { this.pending.delete(id); fail(new Error(`Windows helper: ${fn} timed out`)); }, timeoutMs);
      this.pending.set(id, { ok: (v) => { clearTimeout(timer); ok(v); }, fail: (e) => { clearTimeout(timer); fail(e); } });
      this.proc.stdin.write(JSON.stringify({ id, fn, args }) + '\n');
    });
  }

  async stop() { try { this.proc.stdin.end(); } catch {} try { this.proc.kill(); } catch {} }
}

// ---------------------------------------------------------------------------- what can be asked for
// The usual Windows setups. A "PC" is a screen resolution plus Windows' display scale; Edge is maximized on it,
// so the page gets whatever is left after the taskbar and Edge's own tabs and address bar, as on a real PC.
export const PC_PRESETS = {
  desktop: { width: 1920, height: 1080, scale: 100, what: 'a 1920x1080 monitor at 100%' },
  laptop: { width: 1920, height: 1080, scale: 125, what: 'a 1920x1080 laptop at 125% (what Windows recommends on most 15-inch laptops)' },
  'laptop-150': { width: 1920, height: 1080, scale: 150, what: 'a 1920x1080 laptop at 150% (what Windows recommends on most 13-14-inch laptops)' },
  'laptop-hd': { width: 1366, height: 768, scale: 100, what: 'a 1366x768 laptop at 100% (older and budget laptops)' },
};
export const SCALES = [100, 125, 150, 175, 200, 225, 250, 300, 350];

// "laptop", "1366x768", "1920x1080@150"; screen ("1600x900") and scale (125) override the name.
export function resolvePc(name = 'desktop', { screen, scale } = {}) {
  let pc;
  const m = /^(\d{3,4})x(\d{3,4})(?:@(\d{2,3})%?)?$/.exec(String(name).trim());
  if (m) pc = { width: +m[1], height: +m[2], scale: m[3] ? +m[3] : 100, what: 'a custom screen' };
  else if (PC_PRESETS[name]) pc = { ...PC_PRESETS[name] };
  else throw new Error(`Unknown PC "${name}". Use ${Object.keys(PC_PRESETS).join(' | ')}, or a screen such as 1600x900 or 1920x1080@150.`);
  if (screen) {
    const s = /^(\d{3,4})x(\d{3,4})$/.exec(String(screen).trim());
    if (!s) throw new Error(`Screen must look like 1920x1080, not "${screen}".`);
    pc.width = +s[1]; pc.height = +s[2]; pc.what = 'a custom screen';
  }
  if (scale !== undefined && scale !== null && scale !== '') {
    const pct = Number(String(scale).replace('%', ''));
    if (!SCALES.includes(pct)) throw new Error(`Scale must be one of ${SCALES.join(', ')} (percent), not "${scale}".`);
    pc.scale = pct;
  }
  pc.name = m || screen || scale ? `${pc.width}x${pc.height}@${pc.scale}` : name;
  return pc;
}

// Windows themes a page can notice: light and dark mode (prefers-color-scheme), and the four contrast themes
// (forced-colors). File names are Windows' own; the contrast themes have had these names since Windows 11.
export const THEMES = {
  light: { file: 'Themes\\aero.theme', label: 'Windows (light)' },
  dark: { file: 'Themes\\dark.theme', label: 'Windows (dark)', dark: true },
  aquatic: { file: 'Ease of Access Themes\\hcblack.theme', label: 'Aquatic contrast theme', contrast: true, dark: true },
  desert: { file: 'Ease of Access Themes\\hcwhite.theme', label: 'Desert contrast theme', contrast: true },
  dusk: { file: 'Ease of Access Themes\\hc1.theme', label: 'Dusk contrast theme', contrast: true, dark: true },
  'night-sky': { file: 'Ease of Access Themes\\hc2.theme', label: 'Night sky contrast theme', contrast: true, dark: true },
};
const THEME_ALIASES = { off: 'light', normal: 'light', none: 'light', default: 'light', on: 'aquatic', contrast: 'aquatic', 'high-contrast': 'aquatic', black: 'aquatic', white: 'desert', nightsky: 'night-sky' };
export function resolveTheme(name) {
  const key = String(name ?? 'light').toLowerCase().trim().replace(/\s+/g, '-');
  const t = THEME_ALIASES[key] || key;
  if (!THEMES[t]) throw new Error(`Unknown theme "${name}". Use light | dark, or a contrast theme: aquatic | desert | dusk | night-sky.`);
  return t;
}

// The browsers a Windows session can run: each is the one installed on the machine, not a build made for testing.
//   engine    what drives it (Playwright's name); Firefox answers over WebDriver BiDi, so nothing here may count on
//             the Chromium protocol
//   process, zoomSteps   its program's name on Windows, and the steps of its own zoom (Ctrl +/-), in percent
export const BROWSERS = {
  edge: { name: 'Edge', full: 'Microsoft Edge', engine: 'chromium', process: 'msedge', zoomSteps: [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500] },
  firefox: { name: 'Firefox', full: 'Mozilla Firefox', engine: 'firefox', process: 'firefox', zoomSteps: [30, 50, 67, 80, 90, 100, 110, 120, 133, 150, 170, 200, 240, 300, 400, 500] },
};

// Virtual-key codes for key combinations sent through Windows itself. They reach the browser's own shortcuts, which keys
// sent through the page can't: zoom, print preview, find, the address bar.
const VK = {
  ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, enter: 0x0D, return: 0x0D, escape: 0x1B, esc: 0x1B, tab: 0x09, space: 0x20,
  backspace: 0x08, delete: 0x2E, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  plus: 0xBB, minus: 0xBD, f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f6: 0x75, f7: 0x76, f10: 0x79, f11: 0x7A, f12: 0x7B,
};
export function chordToVks(chord) {
  const keys = String(chord).toLowerCase().replace(/\+\+/g, '+plus').split('+').map((k) => k.trim()).filter(Boolean);
  if (!keys.length || keys.length > 4) throw new Error(`"${chord}" is not a key combination. Use e.g. ctrl+p, ctrl+plus, ctrl+0, f11, escape.`);
  if (keys.includes('win') || keys.includes('windows') || keys.includes('meta')) throw new Error('The Windows key is not available: it would leave the browser.');
  return keys.map((k) => {
    if (VK[k] !== undefined) return VK[k];
    if (/^[a-z0-9]$/.test(k)) return k.toUpperCase().charCodeAt(0);
    throw new Error(`Unknown key "${k}" in "${chord}". Use e.g. ctrl+p, ctrl+plus, ctrl+minus, ctrl+0, ctrl+f, f11, tab, escape.`);
  });
}

// What every Windows result should say once, so nobody mistakes the runner for the user's own PC.
const BASELINE = (b) => [
  `This is Windows Server (a GitHub-hosted machine), not Windows 11 Home/Pro: same ${b.full} and Windows fonts, but no fonts added by Microsoft 365 or other installed apps.`,
  'No graphics card: the browser draws with software rendering. Layout, fonts and colours are unaffected; animation smoothness and timing are not those of a real PC.',
  `A fresh ${b.name} profile for every session: not signed in, no extensions, no saved zoom or site data, default settings.`,
  'The screen is at most 1920x1080, with a mouse and keyboard only (no touch screen, one monitor).',
  ...(b.engine === 'firefox' ? ['Firefox marks a window that a tool steers with stripes in its address bar, and tells pages so (navigator.webdriver), which some sites answer with a robot check.'] : []),
];

// ---------------------------------------------------------------------------- the PC
export class WindowsPC {
  // standIn: run the same code path on Playwright's Chromium with everything emulated (tests, non-Windows machines).
  static async start({ standIn = !onWindows, browser = 'edge' } = {}) {
    const pc = new WindowsPC();
    pc.browser = BROWSERS[browser];
    pc.standIn = !!standIn;
    pc.asked = { width: 1920, height: 1080, scale: 100, theme: 'light', name: 'desktop' };
    pc.applied = { width: null, height: null, scale: 100, scaleBy: 'windows', theme: 'light', themeBy: 'windows' };
    pc.approximations = [];
    pc.window = 'maximized';
    if (pc.standIn) {
      pc.info = { os: `${os.type()} ${os.release()} (not Windows)`, build: null, edge: null, firefox: null, modes: '', fontSmoothing: null };
      return pc;
    }
    pc.desktop = await Desktop.start();
    pc.info = await pc.desktop.call('info');
    // GitHub's machines switch Windows' animations off, which Edge reports to pages as "prefers reduced motion".
    // A PC out of the box has them on.
    try { pc.prepared = await pc.desktop.call('prepare'); } catch (e) { pc.prepared = { error: String(e.message || e) }; }
    return pc;
  }

  get real() { return !this.standIn; }

  // Firefox keeps what it was started with: the scale and colours of an earlier start are taken out of its profile,
  // so that only what launchOptions gives this time counts.
  async cleanProfile(dir) {
    if (this.browser.engine !== 'firefox' || this.standIn) return;
    for (const f of ['prefs.js', 'user.js']) {
      const text = await fs.readFile(path.join(dir, f), 'utf8').catch(() => null);
      if (text) await fs.writeFile(path.join(dir, f), text.split('\n').filter((l) => !/layout\.css\.devPixelsPerPx|ui\.systemUsesDarkTheme|browser\.display\.document_color_use/.test(l)).join('\n'));
    }
  }

  // Sets the screen, scale and theme (only what changed). The browser must be closed: it reads these when it starts.
  async apply({ width, height, scale, theme, name }) {
    const want = { ...this.asked, ...(width ? { width, height } : {}), ...(scale ? { scale } : {}), ...(theme ? { theme } : {}), ...(name ? { name } : {}) };
    const notes = [];
    const a = this.applied, who = this.browser.name;
    if (this.standIn) {
      Object.assign(a, { width: want.width, height: want.height, scale: want.scale, scaleBy: 'browser', theme: want.theme, themeBy: 'emulation' });
      notes.push('Not a Windows machine: this is Chromium standing in for ' + who + ', with the window size, scale and theme emulated. Nothing here shows Windows fonts, scrollbars or ' + who + ' itself.');
    } else {
      const d = this.desktop;
      // Windows keeps the scale within what the resolution allows, so go back to 100% before changing resolution.
      if ((a.width !== want.width || a.height !== want.height) && a.scale !== 100 && a.scaleBy === 'windows') { await d.call('setScale', { percent: 100 }); a.scale = 100; }
      if (a.width !== want.width || a.height !== want.height) {
        // A size this machine's screen doesn't have: the nearest one it does have (by shape, then by size).
        const modes = String(this.info.modes || '').split(',').map((m) => m.split('x').map(Number)).filter((m) => m[0] && m[1]);
        let use = [want.width, want.height];
        if (modes.length && !modes.some((m) => m[0] === want.width && m[1] === want.height)) {
          const score = (m) => Math.abs(Math.log((m[0] / m[1]) / (want.width / want.height))) * 4 + Math.abs(Math.log((m[0] * m[1]) / (want.width * want.height)));
          use = modes.reduce((best, m) => (score(m) < score(best) ? m : best));
        }
        const r = await d.call('setResolution', { width: use[0], height: use[1] });
        const [w, h] = String(r.resolution).split('x').map(Number);
        a.width = w; a.height = h;
      }
      if (a.width !== want.width || a.height !== want.height) {
        notes.push(`This machine's screen can't be set to ${want.width}x${want.height} (it offers ${String(this.info.modes).split(',').join(', ')}; 1920x1080 is its largest). Shown on a ${a.width}x${a.height} screen instead, the nearest it has.`);
      }
      const r = await d.call('setScale', { percent: want.scale }, 90000);
      if (r.scale === want.scale) { a.scale = want.scale; a.scaleBy = 'windows'; }
      else {
        // Windows said no (it only offers scales that leave a usable desktop). The browser can still be started at this
        // scale by itself, which gives the page the same pixel ratio and width but leaves the taskbar unscaled.
        if (r.scale !== 100) await d.call('setScale', { percent: 100 });
        a.scale = want.scale; a.scaleBy = 'browser alone';
        notes.push(`Windows itself would not go to ${want.scale}% on a ${a.width}x${a.height} screen: ${r.result}. (Windows only offers scales that leave a usable desktop for the screen's size.) ${who} alone was started at ${want.scale}% instead: the page has the right pixel ratio and width, but ${who}'s own bars and the taskbar are not sized as Windows would size them (so the page's height is approximate) and the page is told the wrong screen size (screen.width/height).`);
      }
      if (a.theme !== want.theme || a.themeBy !== 'windows') {
        const t = THEMES[want.theme];
        let ok = false, why = '';
        try {
          const res = await d.call('applyTheme', { file: `${process.env.WINDIR || 'C:\\Windows'}\\Resources\\${t.file}`, highContrast: !!t.contrast }, 90000);
          ok = String(res.highContrast).startsWith(t.contrast ? 'on' : 'off');
          this.sysColors = res.sysColors;
          if (!ok) why = 'Windows did not switch';
        } catch (e) { why = String(e.message || e).split('\n')[0]; }
        if (ok) { a.theme = want.theme; a.themeBy = 'windows'; }
        else {
          a.theme = want.theme; a.themeBy = 'emulation';
          notes.push(`The ${t.label} could not be applied in Windows (${why}). ${who} was told to pretend instead: pages see ${t.contrast ? 'forced colours' : 'dark mode'}, but with stand-in colours rather than the theme's, and ${who}'s own window keeps its normal look.`);
        }
      }
    }
    this.asked = want;
    this.approximations = notes;
    return notes;
  }

  // Playwright launch options for the browser on this PC. Null media settings let Windows' own values through
  // (Playwright otherwise pretends "light theme, no forced colours").
  launchOptions() {
    const a = this.applied, t = THEMES[a.theme] || THEMES.light;
    const emulateTheme = a.themeBy === 'emulation';
    const base = {
      headless: false, viewport: null, ignoreHTTPSErrors: true,
      colorScheme: emulateTheme ? (t.dark ? 'dark' : 'light') : null,
      forcedColors: emulateTheme ? (t.contrast ? 'active' : 'none') : null,
      reducedMotion: this.prepared && this.prepared.animations === false ? 'no-preference' : null,
      contrast: null,
    };
    const args = [], firefox = this.browser.engine === 'firefox';
    if (firefox && !this.standIn) {
      // The installed Firefox as it opens for a person, without the "save password?" offer (see newProfile). Its own
      // settings stand in where Windows would not switch.
      return { ...base, colorScheme: null, forcedColors: null, reducedMotion: null, channel: 'moz-firefox', firefoxUserPrefs: {
        'signon.rememberSignons': false, 'browser.formfill.enable': false,
        // On a new profile Firefox has Windows ask whether it may be pinned to the taskbar. That notice stands over the
        // page and keeps the keyboard. This is Firefox's own switch for what it starts by itself.
        'browser.bypassAutoTriggerActions': true,
        ...(a.scaleBy !== 'windows' && a.scale !== 100 ? { 'layout.css.devPixelsPerPx': String(a.scale / 100) } : {}),
        ...(emulateTheme ? { 'ui.systemUsesDarkTheme': t.dark ? 1 : 0, ...(t.contrast ? { 'browser.display.document_color_use': 2 } : {}) } : {}),
      } };
    }
    if (a.scaleBy !== 'windows' && a.scale !== 100) args.push(`--force-device-scale-factor=${a.scale / 100}`);
    if (this.standIn) {
      const w = Math.round(a.width / (a.scale / 100)), h = Math.round((a.height - 132) / (a.scale / 100));   // roughly what Edge leaves for the page
      return { ...base, headless: true, colorScheme: t.dark ? 'dark' : 'light', forcedColors: t.contrast ? 'active' : 'none', reducedMotion: 'no-preference', args: [...args, `--window-size=${w},${h}`, '--no-sandbox'], ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) };
    }
    // The installed Edge, as it opens for a person: maximized, tabs and address bar, and without the "controlled by
    // automated test software" bar, which would take 40px off the page.
    return { ...base, channel: 'msedge', chromiumSandbox: true, ignoreDefaultArgs: ['--enable-automation'], args: [...args, '--start-maximized'] };
  }

  // A profile folder with the "save password?" offer switched off: its bubble would show a typed user name in
  // whole-screen screenshots.
  async newProfile() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-browser-'));
    if (this.browser.engine === 'firefox' && !this.standIn) return dir;   // Firefox takes its settings when it starts
    await fs.mkdir(path.join(dir, 'Default'), { recursive: true });
    await fs.writeFile(path.join(dir, 'Default', 'Preferences'), JSON.stringify({ credentials_enable_service: false, profile: { password_manager_enabled: false }, autofill: { profile_enabled: false, credit_card_enabled: false } }));
    return dir;
  }

  async focus(maximize = false) {
    if (this.standIn) return { result: 'stand-in' };
    return this.desktop.call('focus', { maximize, process: this.browser.process });
  }

  // Less motion. Pages in Edge are told by Playwright; it cannot tell those in the installed Firefox, so there it is
  // Windows' own setting (Accessibility, "Animation effects"), which Firefox passes on to its pages.
  get installedFirefox() { return !this.standIn && this.browser.engine === 'firefox'; }
  async lessMotion(less) {
    const r = await this.desktop.call('animations', { on: !less });
    if (r.animations === !!less) throw new Error('Windows did not change its "Animation effects" setting.');
    this.still = !!less;
  }

  // Another size of window, or maximized (w and h left out).
  async place(w, h) {
    const r = await this.desktop.call('place', { process: this.browser.process, width: w || 0, height: h || 0 });
    if (r.result !== 'ok') throw new Error(`${this.browser.name}'s window could not be resized (${r.result}).`);
  }

  // After Edge starts, the keyboard is in the address bar (its text selected). Ctrl+F6 is Edge's own shortcut for
  // "back to the page", which is where a person's attention is.
  async focusPage() {
    if (this.standIn) return;
    try { const f = await this.focus(true); if (f.result === 'ok' && this.browser.name === 'Edge') await this.desktop.call('keys', { vks: [0x11, 0x75] }); } catch {}
  }

  // Whole-screen screenshot: the browser's window as Windows shows it, with tabs, address bar, dialogs, menus, taskbar.
  async screenshot(file, quality = 88) {
    if (this.standIn) throw new Error('Whole-screen screenshots need a real Windows machine (this run is a stand-in).');
    await this.focus();
    await sleep(150);
    return this.desktop.call('capture', { file, quality });
  }

  async keys(chord) {
    const vks = chordToVks(chord);
    if (this.standIn) throw new Error('Real key presses need a real Windows machine (this run is a stand-in).');
    const f = await this.focus();
    if (f.result !== 'ok') throw new Error(`${this.browser.name}'s window could not be brought to the front (${f.result}${f.foreground ? `; in front is a window of ${String(f.foreground).split('|')[0]}` : ''}), so the keys were not sent.`);
    return this.desktop.call('keys', { vks });
  }

  // The facts every result carries.
  environment() {
    const a = this.applied, i = this.info;
    const gen = i.build ? (Number(i.build) >= 22000 ? 'the Windows 11 generation' : 'the Windows 10 generation') : null;
    return {
      os: i.os + (i.build ? ` (build ${i.build}, ${gen})` : ''),
      browser: this.standIn ? `Chromium (stand-in for ${this.browser.name})` : `${this.browser.full} ${(this.browser.name === 'Edge' ? i.edge : i.firefox)?.version || '(version unknown)'}`,
      real: this.real,
      pc: this.asked.name,
      screen: `${a.width}x${a.height}`,
      scale: a.scale,
      scaleSetBy: a.scaleBy === 'windows' ? 'Windows display settings' : a.scaleBy === 'browser alone' ? `${this.browser.name} only (approximate)` : 'emulation',
      theme: (THEMES[a.theme] || THEMES.light).label,
      themeSetBy: a.themeBy === 'windows' ? 'Windows' : 'emulation (approximate)',
      window: this.window,
      textSmoothing: i.fontSmoothing,
      approximations: [...this.approximations],
    };
  }
  baseline() { return this.standIn ? [] : BASELINE(this.browser); }
  // The conditions stamp every result carries (conditions.mjs). "measured" is what the page itself reports now:
  // { window: [w, h], scrollbar, zoom, pixelRatio, forcedColors, dark }.
  conditions(measured = {}) {
    const a = this.applied, e = this.environment(), t = THEMES[a.theme] || THEMES.light;
    const base = this.standIn ? EMULATED : REAL;
    const scaleHow = a.scaleBy === 'windows' ? REAL : a.scaleBy === 'browser alone' ? APPROXIMATE : EMULATED;
    const themeHow = a.themeBy === 'windows' ? REAL : EMULATED;
    const forced = measured.forcedColors ?? !!t.contrast;
    return stamp('windows', {
      os: setting(e.os, REAL),
      browser: setting(e.browser, this.standIn ? EMULATED : REAL),
      device: setting(this.asked.name, scaleHow === REAL && base === REAL ? REAL : scaleHow === APPROXIMATE ? APPROXIMATE : base),
      screen: setting(e.screen, base, a.width !== this.asked.width || a.height !== this.asked.height ? { asked: `${this.asked.width}x${this.asked.height}` } : {}),
      window: setting(measured.window ? measured.window.join('x') : null, a.scaleBy === 'browser alone' ? APPROXIMATE : base, { state: this.window, unit: 'CSS px the page is drawn in' }),
      scale: setting(a.scale, scaleHow, { by: e.scaleSetBy }),
      zoom: setting(measured.zoom ?? 100, base, { by: this.standIn ? 'not applied in the stand-in' : `${this.browser.name} (Ctrl +/-)` }),
      pixelRatio: setting(measured.pixelRatio ?? null, scaleHow),
      scrollbar: setting(measured.scrollbar ?? 0, base, { unit: 'CSS px taken from the window' }),
      contrast: setting(forced ? (t.contrast ? t.label : 'forced colours') : 'off', themeHow, { by: e.themeSetBy }),
      colours: setting((measured.dark ?? !!t.dark) ? 'dark' : 'light', themeHow, { theme: t.label }),
      textSmoothing: setting(e.textSmoothing || null, REAL),
    });
  }

  async stop() {
    if (!this.desktop) return;
    // Leave the machine as it was found (it is thrown away after the run, but local Windows machines are not).
    try { if (this.applied.theme !== 'light' && this.applied.themeBy === 'windows') await this.desktop.call('applyTheme', { file: `${process.env.WINDIR || 'C:\\Windows'}\\Resources\\${THEMES.light.file}`, highContrast: false }, 60000); } catch {}
    try { if (this.applied.scale !== 100 && this.applied.scaleBy === 'windows') await this.desktop.call('setScale', { percent: 100 }); } catch {}
    try { if (this.still) await this.lessMotion(false); } catch {}
    await this.desktop.stop();
  }
}

// Where a file lands when it is opened "from the desktop": the user's Documents folder on Windows.
// The folder is emptied before the session's files are put in it, so it must be a folder of its own directly
// inside Documents: never Documents itself (".") or what holds it (".."), which is what a name made of dots means.
export function localFolder(name = 'browser-bridge', base = onWindows ? path.join(process.env.USERPROFILE || os.homedir(), 'Documents') : path.join(os.tmpdir(), 'bridge-files')) {
  const cleaned = String(name ?? '').replace(/[^A-Za-z0-9 ._()-]/g, '').trim();
  if (cleaned && /^[. ]+$/.test(cleaned)) throw new Error(`"${cleaned}" is not a folder name (a name made only of dots means the folder above). Give "folder" a plain name.`);
  // Windows ignores dots and spaces at the end of a name, and keeps a few names for devices.
  const safe = cleaned.replace(/[. ]+$/, '') || 'browser-bridge';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(safe)) throw new Error(`"${safe}" is a name Windows keeps for a device. Give "folder" another name.`);
  const root = path.resolve(base), full = path.resolve(root, safe);
  if (path.dirname(full) !== root || full === root) throw new Error(`The folder "${safe}" would not be directly inside ${root}; not used.`);
  return full;
}

// Windows is one mode of the shared device-and-conditions base.
registerMode('windows', { label: 'Windows with Microsoft Edge or Mozilla Firefox', devices: PC_PRESETS, resolve: resolvePc });
