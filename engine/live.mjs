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
// They stay until changed back, across page loads and a change of device, and plug into the shared stamp
// (conditions.mjs setCondition), so every mode says them the same way.
import { setCondition, setting, EMULATED } from './conditions.mjs';

// Down and up in bytes a second, delay in ms. 3g and 4g are Lighthouse's mobile figures; slow is Chrome's "Slow 3G".
export const NETWORKS = {
  slow: { latency: 2000, downloadThroughput: 400e3 / 8, uploadThroughput: 400e3 / 8, words: 'a poor connection: 0.4 Mbit/s down and up, 2 s delay' },
  '3g': { latency: 300, downloadThroughput: 0.7e6 / 8, uploadThroughput: 0.35e6 / 8, words: '3G: 0.7 Mbit/s down, 0.35 up, 0.3 s delay' },
  '4g': { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 0.75e6 / 8, words: '4G: 1.6 Mbit/s down, 0.75 up, 0.15 s delay' },
};
export const KINDS = ['network', 'orientation', 'colors', 'motion', 'cpu'];
const one = (kind, value, list) => { const v = String(value ?? '').toLowerCase().trim(); if (!list.includes(v)) throw new Error(`${kind} takes one of: ${list.join(', ')}${v ? ` (not "${v.slice(0, 30)}")` : ''}.`); return v; };

export class Live {
  // env(): { page, context, cdp, touch, device, windows, landscapeOf(name) } as they are now.
  constructor(env) { this.env = env; this.state = {}; this.upright = null; }

  // What is in force now, for a result.
  now() { return { ...this.state }; }

  stamp() {
    const s = this.state;
    setCondition('network', s.network ? setting(s.network, EMULATED) : null);
    setCondition('orientation', s.orientation ? setting(s.orientation, EMULATED) : null);
    setCondition('motion', s.motion ? setting(s.motion, EMULATED) : null);
    setCondition('cpu', s.cpu ? setting(`${s.cpu}x slower`, EMULATED) : null);
    // Colours are already in every stamp, as measured in the page.
  }

  forget() { this.state = {}; this.upright = null; this.stamp(); }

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
      this.state.motion = v === 'reduced' ? 'reduced' : undefined;
      await this.media();
      said = v === 'reduced' ? 'the system asks for less motion: pages that honour it calm their animations' : 'the system no longer asks for less motion';
    } else if (kind === 'cpu') {
      const v = String(value ?? '').toLowerCase().trim();
      const rate = v === 'normal' || v === '1' ? 1 : Number(v.replace(/x$/, ''));
      if (!(rate >= 1 && rate <= 20)) throw new Error('cpu takes how many times slower the processor is, from 2 to 20 (4 is a mid-range phone, 6 an old one), or "normal".');
      if (!e.cdp) throw new Error('Only Chromium and Edge can slow the processor down.');
      this.state.cpu = rate === 1 ? undefined : rate;
      await e.cdp.send('Emulation.setCPUThrottlingRate', { rate });
      said = rate === 1 ? 'the processor is at full speed' : `the processor is ${rate} times slower: scripts, layout and drawing take that much longer`;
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
    for (const p of e.context.pages()) await p.emulateMedia({ ...(s.colors ? { colorScheme: s.colors } : {}), reducedMotion: s.motion === 'reduced' ? 'reduce' : null }).catch(() => {});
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
  async apply() {
    const e = this.env(), s = this.state;
    if (s.network) await this.network(s.network).catch(() => {});
    if (s.colors || s.motion) await this.media();
    if (s.cpu && e.cdp) await e.cdp.send('Emulation.setCPUThrottlingRate', { rate: s.cpu }).catch(() => {});
    if (s.orientation) {
      this.upright = null;
      if (e.touch && !e.windows && s.orientation === 'landscape') await this.turn('landscape').catch(() => {});
      else if (!e.touch) s.orientation = undefined;
    }
    this.stamp();
  }
}
