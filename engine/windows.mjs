// Windows desktop control for the engine: the parts of "a person at a Windows PC" that live outside the page.
// Talks to a long-running PowerShell helper (windows-host.ps1) that changes the screen resolution, Windows'
// display scale and contrast theme, takes whole-screen screenshots, and presses real keys.
import { spawn } from 'node:child_process';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const onWindows = process.platform === 'win32';

export class Desktop {
  static async start() {
    if (!onWindows) throw new Error('The Windows desktop helper only runs on Windows.');
    const d = new Desktop();
    d.pending = new Map();
    d.nextId = 1;
    d.proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, 'windows-host.ps1')], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    d.stderr = '';
    d.proc.stderr.on('data', (b) => { d.stderr = (d.stderr + b).slice(-4000); });
    const ready = new Promise((ok, fail) => {
      d.pending.set(0, { ok, fail });
      d.proc.on('exit', (code) => { for (const p of d.pending.values()) p.fail(new Error(`Windows helper exited (${code}): ${d.stderr.trim().split('\n').slice(0, 6).join(' | ')}`)); d.pending.clear(); d.dead = true; });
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

  call(fn, args = {}, timeoutMs = 45000) {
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

// Virtual-key codes for key combinations sent through Windows itself (they reach Edge's own shortcuts, which
// keys sent through the page can't: zoom, print, find, the address bar).
const VK = {
  ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, win: 0x5B, enter: 0x0D, escape: 0x1B, esc: 0x1B, tab: 0x09, space: 0x20,
  backspace: 0x08, delete: 0x2E, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  plus: 0xBB, '=': 0xBB, minus: 0xBD, '-': 0xBD, f1: 0x70, f3: 0x72, f5: 0x74, f6: 0x75, f11: 0x7A, f12: 0x7B,
};
export function chordToVks(chord) {
  return String(chord).toLowerCase().split('+').map((k) => k.trim()).filter(Boolean).map((k) => {
    if (VK[k] !== undefined) return VK[k];
    if (/^[a-z0-9]$/.test(k)) return k.toUpperCase().charCodeAt(0);
    throw new Error(`Unknown key "${k}" in "${chord}". Use e.g. ctrl+p, ctrl+plus, ctrl+minus, ctrl+0, alt+f4, f11, escape.`);
  });
}

// Real Edge in a real window, the way it opens for a person: the installed Edge, its own profile folder, a
// maximized window with tabs and address bar, no size or pixel-ratio emulation, and without the "controlled by
// automated test software" bar (it would take 40px off the page).
export function edgeLaunchOptions({ scaleFlag = null, args = [] } = {}) {
  return {
    channel: 'msedge', headless: false, viewport: null, chromiumSandbox: true, ignoreHTTPSErrors: true,
    // Playwright otherwise pretends "light theme, no forced colours, motion allowed"; null lets Windows' own settings through.
    colorScheme: null, forcedColors: null, reducedMotion: null, contrast: null,
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--start-maximized', ...(scaleFlag ? [`--force-device-scale-factor=${scaleFlag}`] : []), ...args],
  };
}
