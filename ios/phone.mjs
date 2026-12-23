// The simulated iPhone as a machine: which model and iOS, starting it, its screen, its settings, its Files app.
// Apple's own command line tool (xcrun simctl) does all of it. No packages.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export const sh = (cmd, args, { timeout = 120000, env, input } = {}) => new Promise((ok, no) => {
  const p = execFile(cmd, args, { timeout, env: env ? { ...process.env, ...env } : process.env, maxBuffer: 64 * 1024 * 1024 }, (e, out, err) => {
    if (e) no(new Error(`${cmd} ${args.slice(0, 3).join(' ')}: ${e.killed ? `no answer within ${timeout / 1000} s` : String(err || e.message).trim().split('\n').slice(-2).join(' ').slice(0, 300)}`));
    else ok(out.trim());
  });
  if (input !== undefined) p.stdin.end(input);
});
const simctl = (args, o) => (globalThis.simctlNow = `${args.join(' ').slice(0, 120)} since ${new Date().toISOString()}`) && sh('xcrun', ['simctl', ...args], o);
const newest = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return (x[0] - y[0]) || ((x[1] || 0) - (y[1] || 0)); };

// The names a session gives (--device), and the models they mean, best first.
export const MODELS = {
  iphone: [/^iPhone \d+$/, /^iPhone \d+/],
  small: [/^iPhone SE/, /^iPhone \d+e$/, /^iPhone/],
  large: [/^iPhone \d+ Pro Max$/, /^iPhone \d+ Plus$/, /^iPhone/],
  tablet: [/^iPad \(/, /^iPad/],
};
// list: what `simctl list -j devices available` says. Returns the phone to start: { udid, name, ios }.
export function chooseDevice(list, { device = 'iphone', ios, sdk } = {}) {
  const all = [];
  for (const [runtime, devs] of Object.entries(list.devices || {})) {
    const m = /iOS-(\d+)-(\d+)/.exec(runtime);
    if (m) for (const d of devs) if (/^(iPhone|iPad)/.test(d.name)) all.push({ udid: d.udid, name: d.name, ios: `${m[1]}.${m[2]}`, state: d.state });
  }
  if (!all.length) throw new Error('This machine has no iPhone simulators.');
  const versions = [...new Set(all.map((d) => d.ios))].sort(newest).reverse();
  let use = versions;
  if (ios) {
    use = versions.filter((v) => v === String(ios) || v.split('.')[0] === String(ios));
    if (!use.length) throw new Error(`This machine has no iOS ${ios} (it has ${versions.join(', ')}).`);
  } else if (sdk && versions.includes(sdk)) use = [sdk, ...versions.filter((v) => v !== sdk)];
  const want = MODELS[String(device).toLowerCase()] || (/^(mobile|phone)$/i.test(device) ? MODELS.iphone : null);
  for (const v of use) {
    const here = all.filter((d) => d.ios === v).sort((a, b) => (parseInt(b.name.replace(/\D+/, ''), 10) || 0) - (parseInt(a.name.replace(/\D+/, ''), 10) || 0));
    if (!want) { const d = here.find((x) => x.name.toLowerCase() === String(device).toLowerCase()); if (d) return d; continue; }
    for (const re of want) { const d = here.find((x) => re.test(x.name)); if (d) return d; }
  }
  throw new Error(`No "${device}" on iOS ${ios || use[0]} here. There are: ${[...new Set(all.filter((d) => use.includes(d.ios)).map((d) => d.name))].join(', ')} (or: ${Object.keys(MODELS).join(', ')}).`);
}

export class Phone {
  constructor(d) { Object.assign(this, d); }
  static async pick(opts = {}) {
    const [list, sdk] = await Promise.all([simctl(['list', '-j', 'devices', 'available'], { timeout: 240000 }), sh('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-version'], { timeout: 120000 }).catch(() => null)]);
    return new Phone(chooseDevice(JSON.parse(list), { ...opts, sdk }));
  }
  run(args, o) { return simctl(args, o); }
  async boot() {
    // The on-screen keyboard, not a Mac keyboard "connected" to the phone.
    await sh('defaults', ['write', 'com.apple.iphonesimulator', 'ConnectHardwareKeyboard', '-bool', 'false']).catch(() => {});
    await simctl(['boot', this.udid], { timeout: 240000 }).catch((e) => { if (!/current state: Booted/.test(e.message)) throw e; });
    await simctl(['bootstatus', this.udid, '-b'], { timeout: 420000 });
    // No first-use tips of the keyboard over the page.
    for (const key of ['DidShowContinuousPathIntroduction', 'KeyboardDidShowProductivityTutorial', 'DidShowGestureKeyboardIntroduction', 'UIKeyboardDidShowInternationalInfoIntroduction']) await simctl(['spawn', this.udid, 'defaults', 'write', 'com.apple.keyboard.preferences', key, '-bool', 'true']).catch(() => {});
  }
  // The same status bar in every picture, so that two pictures differ only where the page does.
  statusBar() { return simctl(['status_bar', this.udid, 'override', '--time', '9:41', '--batteryState', 'charged', '--batteryLevel', '100', '--wifiBars', '3', '--cellularBars', '4']).catch(() => {}); }
  open(url) { return simctl(['openurl', this.udid, url], { timeout: 90000 }); }
  inspectorSocket() { return simctl(['getenv', this.udid, 'RWI_LISTEN_SOCKET']); }
  shot(file, type = 'jpeg') { return simctl(['io', this.udid, 'screenshot', `--type=${type}`, file], { timeout: 60000 }); }
  // The screen as a JPEG: one picture pixel for each point of the screen (points), or a part of it at every pixel
  // the screen has (crop: [x, y, width, height] in points). from: a picture already taken (touch.mjs takes one in
  // a fifth of a second); without it simctl takes it, which is slower and also draws the notch or Dynamic Island.
  // sips is macOS's own picture tool.
  async picture(file, { points = false, crop = null, from = null, landscape = false } = {}) {
    const raw = `${file}.png`;
    if (from) await fs.writeFile(raw, from); else await this.shot(raw, 'png');
    try {
      const args = ['-s', 'format', 'jpeg', '-s', 'formatOptions', '82'];
      if (landscape && !from) args.push('--rotate', '270');   // simctl's picture is always upright
      const k = this.density || (/iPad|SE/.test(this.name) ? 2 : 3);
      if (crop) { const [x, y, w, h] = crop.map((n) => Math.max(1, Math.round(n * k))); args.push('-c', String(h), String(w), '--cropOffset', String(y), String(x)); }
      else if (points) args.push('--resampleHeightWidthMax', String(Math.round(Math.max(...(await this.pixels(raw))) / k)));
      await sh('sips', [...args, raw, '--out', file]);
    } finally { await fs.rm(raw, { force: true }); }
  }
  // Width and height of a PNG, from its header.
  async pixels(file) { const f = await fs.open(file), b = Buffer.alloc(24); try { await f.read(b, 0, 24, 0); } finally { await f.close(); } return [b.readUInt32BE(16), b.readUInt32BE(20)]; }
  colours(dark) { return simctl(['ui', this.udid, 'appearance', dark ? 'dark' : 'light']); }
  textSize(category) { return simctl(['ui', this.udid, 'content_size', category]); }
  // Where the files are that Safari downloads. Safari has a folder of its own for them, each file in a folder of its
  // own there. From iOS 26 on a file only passes through it, for less than a second, and is kept in Downloads of "On
  // My iPhone", as the Files app shows it. -> { through: folder or null, kept: folder or null (made with the first file) }
  async shelves() {
    this.safariHas ||= path.join(await simctl(['get_app_container', this.udid, 'com.apple.mobilesafari', 'data']), 'Library/Safari/Downloads');
    if (parseInt(this.ios, 10) < 26) return { through: null, kept: this.safariHas, own: true };
    const groups = path.join(this.safariHas.split('/Containers/')[0], 'Containers/Shared/AppGroup');
    for (const g of this.filesApp ? [] : await fs.readdir(groups).catch(() => [])) {
      const at = path.join(groups, g, 'File Provider Storage/Downloads');
      if (await fs.stat(at).then((s) => s.isDirectory(), () => false)) this.filesApp = at;
    }
    return { through: this.safariHas, kept: this.filesApp || null, own: false };
  }
}
