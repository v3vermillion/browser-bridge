// Safari on a Mac, steered by Apple's own safaridriver (the W3C's WebDriver over HTTP): real mouse, wheel and key
// events that a page takes for a person's. No packages.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sleep } from '../ios/wait.mjs';

const run = promisify(execFile);
const EL = 'element-6066-11e4-a52e-4f735466cecf';
export class Driver {
  constructor(base) { this.base = base; this.at = ''; this.limit = null; }

  // The driver switched on, and one Safari window under it.
  static async start({ port = 4455 } = {}) {
    await run('sudo', ['-n', 'safaridriver', '--enable'], { timeout: 30000 });
    const d = new Driver(`http://127.0.0.1:${port}`);
    d.process = spawn('safaridriver', ['-p', String(port)], { stdio: 'ignore' });
    for (const end = Date.now() + 15000; ; await sleep(100)) {
      if (await d.ask('GET', '/status', null, 2000).then(() => true, () => false)) break;
      if (Date.now() > end) throw new Error('Safari\'s driver did not start.');
    }
    // A message of the page (alert, confirm) stays until the session answers it. A page is not waited for here: what
    // guards it goes in while it loads (guard.mjs).
    const want = { browserName: 'safari', unhandledPromptBehavior: 'ignore', pageLoadStrategy: 'none' };
    // On a Mac that was switched on a moment ago Safari can take longer to open than its driver waits (30 s). It goes on
    // opening, so it is asked for again.
    let got;
    for (let i = 1; !got; i++) {
      try { got = await d.ask('POST', '/session', { capabilities: { alwaysMatch: want } }, 90000); }
      catch (e) { if (i === 3 || !/timed out/i.test(e.message)) throw e; d.late = i; await sleep(1000); }
    }
    d.at = `/session/${got.sessionId}`; d.is = got.capabilities;
    return d;
  }
  async ask(method, path, body, ms = 30000) {
    let r;
    try {
      r = await fetch(this.base + this.at + path, { method, headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(ms), ...(method === 'POST' ? { body: JSON.stringify(body || {}) } : {}) });
    } catch (e) { throw new Error(e.name === 'TimeoutError' ? `Safari did not answer within ${Math.round(ms / 1000)} s` : 'Safari\'s driver does not answer (it may have stopped)'); }
    const v = (await r.json().catch(() => ({}))).value;
    if (!r.ok || (v && v.error)) { const e = new Error(String((v && (v.message || v.error)) || `Safari's driver answered ${r.status}`).split('\n')[0]); e.code = v && v.error; throw e; }
    return v;
  }
  extension(path) { return this.ask('POST', '/webextension', { type: 'path', path }, 30000); }

  // Runs a function in the page and returns what it returns. A promise is waited for, up to ms.
  async evaluate(fn, arg, ms = 15000) {
    if (this.limit !== ms) { await this.ask('POST', '/timeouts', { script: ms }); this.limit = ms; }
    const src = typeof fn === 'function' ? `(${fn})(${JSON.stringify(arg) ?? 'undefined'})` : String(fn);
    const script = `const done = arguments[arguments.length - 1]; (async () => JSON.stringify(await (${src})))().then((v) => done({ v }), (e) => done({ e: String(e && e.message || e) }));`;
    const r = await this.ask('POST', '/execute/async', { script, args: [] }, ms + 5000);
    if (r && r.e !== undefined) throw new Error(r.e);
    return !r || r.v === undefined || r.v === null ? undefined : JSON.parse(r.v);
  }

  // ---- hands
  act(actions) { return this.ask('POST', '/actions', { actions }); }
  mouse(...actions) { return this.act([{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }]); }
  static to(x, y, ms = 0) { return { type: 'pointerMove', duration: Math.round(ms), x: Math.round(x), y: Math.round(y), origin: 'viewport' }; }
  move(x, y, ms = 80) { return this.mouse(Driver.to(x, y, ms)); }
  click(x, y, held = 60) { return this.mouse(Driver.to(x, y, 40), { type: 'pointerDown', button: 0 }, { type: 'pause', duration: held }, { type: 'pointerUp', button: 0 }); }
  drag(x1, y1, x2, y2, { ms = 600, hold = 0, rest = 100 } = {}) {
    const n = Math.max(4, Math.round(ms / 40)), at = (i) => Driver.to(x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n, ms / n);
    return this.mouse(Driver.to(x1, y1), { type: 'pointerDown', button: 0 }, { type: 'pause', duration: hold }, ...Array.from({ length: n }, (_, i) => at(i + 1)), { type: 'pause', duration: rest }, { type: 'pointerUp', button: 0 });
  }
  wheel(x, y, dx, dy, ms = 200) { return this.act([{ type: 'wheel', id: 'wheel', actions: [{ type: 'scroll', x: Math.round(x), y: Math.round(y), deltaX: Math.round(dx), deltaY: Math.round(dy), duration: ms, origin: 'viewport' }] }]); }
  // Keys one after the other; with: those held down meanwhile.
  keys(list, held = []) {
    const down = (value) => ({ type: 'keyDown', value }), up = (value) => ({ type: 'keyUp', value });
    return this.act([{ type: 'key', id: 'keys', actions: [...held.map(down), ...list.flatMap((k) => [down(k), up(k)]), ...held.reverse().map(up)] }]);
  }

  // ---- windows and frames
  windows() { return this.ask('GET', '/window/handles'); }
  current() { return this.ask('GET', '/window'); }
  use(handle) { return this.ask('POST', '/window', { handle }); }
  // Runs fn in every frame that a script of the page cannot reach (another site's) and that has loaded something since
  // the last time, and in those within them. Says how many. The keyboard goes back to the page afterwards.
  async inFrames(fn, most = 12) {
    let done = 0;
    const back = () => this.ask('POST', '/frame', { id: null });
    const walk = async (deep) => {
      const far = await this.ask('POST', '/execute/sync', { script: 'return [...document.querySelectorAll("iframe,frame")].filter((f) => { try { if (f.contentDocument) return false; } catch {} return !f.__bridge_in && f.getClientRects().length; })', args: [] });
      for (const f of far.slice(0, most)) {
        if (!f || !f[EL]) continue;
        try {
          await this.ask('POST', '/frame', { id: f }, 5000);
          const got = await this.evaluate(fn, null, 3000);
          done++;
          if (deep > 1) await walk(deep - 1);
          await this.ask('POST', '/frame/parent', {});
          if (got && got.ready) await this.ask('POST', '/execute/sync', { script: 'arguments[0].__bridge_in = 1', args: [f] });
        } catch { if (deep < 2) throw new Error('a frame went away'); await back(); }
      }
    };
    try { await walk(2); } finally { await back(); }
    if (done) await this.ask('POST', '/execute/sync', { script: 'window.focus()', args: [] });
    return done;
  }
  async close() { await this.ask('DELETE', '', null, 8000).catch(() => {}); this.process?.kill(); }
}
