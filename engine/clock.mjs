// The page's clock (docs/clock.md): jump ahead, cross midnight, sleep and wake, another time zone.
//
//   clock                          what time the page thinks it is
//   clock set 2026-12-31T23:59     the clock is changed (as when a person or the network sets it): no timer fires
//   clock forward 2h               jump ahead: timers that came due fire once, as in a tab nobody looked at
//   clock sleep 8h                 the computer sleeps and wakes: hidden, offline, the jump, online, visible again
//   clock midnight                 through midnight awake: set to five seconds before, then let it run
//   clock zone Asia/Tokyo          another time zone (Chromium; elsewhere at session start with --timezone)
//   clock real                     back to the real time
//
// It is Playwright's page clock: Date, timers, animation frames and performance.now() in every tab of the session.
// Only the page's own script clock moves. The server, cookies' expiry dates in the browser, workers, CSS
// animations and the HTTP cache keep the real time; cookies that ran out by the page's clock are removed here so
// that a jump ahead finds what a person would find. Nothing is installed until a session uses it.
import { setCondition, setting, EMULATED } from './conditions.mjs';
import { tellHidden } from './live.mjs';

const UNITS = { s: 1000, sec: 1000, m: 60000, min: 60000, h: 3600000, d: 86400000, w: 7 * 86400000 };
// "90s", "15m", "2h", "3d", "1h30m", "1.5h" → milliseconds, or null.
export function readSpan(text) {
  const s = String(text ?? '').toLowerCase().replace(/\s+/g, '').replace(/^\+/, '');
  if (!s || !/^(?:\d+(?:\.\d+)?(?:s|sec|m|min|h|d|w))+$/.test(s)) return null;
  let ms = 0;
  for (const [, n, u] of s.matchAll(/(\d+(?:\.\d+)?)(sec|min|s|m|h|d|w)/g)) ms += Number(n) * UNITS[u];
  return Math.round(ms);
}
export function spanWords(ms) {
  const a = Math.abs(ms);
  const parts = [[86400000, 'day'], [3600000, 'h'], [60000, 'min'], [1000, 's']];
  const out = [];
  let rest = a;
  for (const [size, name] of parts) {
    const n = Math.floor(rest / size);
    if (n) { out.push(name === 'day' ? `${n} day${n === 1 ? '' : 's'}` : `${n} ${name}`); rest -= n * size; }
    if (out.length === 2) break;
  }
  return out.join(' ') || '0 s';
}

// A time zone by its name, as given or refused in words.
export function readZone(name, what = 'clock zone') {
  const zone = String(name || '').trim();
  if (!/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(zone)) throw new Error(`${what} takes a time zone by its name, e.g. Europe/Berlin, America/New_York, Asia/Tokyo, UTC.`);
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); } catch { throw new Error(`"${zone}" is not a time zone a browser knows. Write it like Europe/Berlin, America/New_York or Asia/Tokyo.`); }
  return zone;
}

// Runs in the page: a time as the person means it, in the page's own time zone → milliseconds, or null.
//   23:59 | 23:59:50 (today) | 2026-12-31 | 2026-12-31T23:59[:50] | the same with Z or +01:00 (an exact moment)
const readTimeInPage = (text) => {
  const s = String(text).trim().replace(' ', 'T');
  let m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) { const d = new Date(); d.setHours(Number(m[1]), Number(m[2]), Number(m[3] || 0), 0); return Number(m[1]) < 24 && Number(m[2]) < 60 ? d.getTime() : null; }
  m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) { const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)).getTime(); return Number.isFinite(t) ? t : null; }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(s)) { const t = Date.parse(s); return Number.isFinite(t) ? t : null; }
  return null;
};
// Runs in the page: its time now, in words a person reads off a clock, with its time zone.
const nowInPage = () => {
  const d = new Date();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const text = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  return { ms: d.getTime(), zone, text: text.replace(/,/g, ''), nextMidnight: next };
};

export class Clock {
  // env(): { context, page, pages, browser ('chromium' | 'firefox' | 'webkit' | 'edge'…), cdpFor(page), reload(page), network: a condition in force or null }
  constructor(env) { this.env = env; this.on = false; this.offset = 0; this.zone = null; this.startZone = null; this.fresh = new WeakSet(); this.contexts = new WeakSet(); }

  // A new browser window: the clock goes with the session. Called before the window's first page loads.
  async follow(context, { time } = {}) {
    if (!this.on && time === undefined) return;
    await context.clock.install({ time: time ?? Date.now() + this.offset });
    this.on = true;
    this.watch(context);
  }
  watch(context) {
    if (this.contexts.has(context)) return;
    this.contexts.add(context);
    const onPage = (p) => p.on('domcontentloaded', () => this.fresh.add(p));
    for (const p of context.pages()) onPage(p);
    context.on('page', onPage);
  }
  // The first step that moves time: from here on the session's clock is the page's clock.
  async begin() {
    if (this.on) return;
    const e = this.env();
    await e.context.clock.install();
    this.on = true;
    this.watch(e.context);
  }
  now(page = this.env().page) { return page.evaluate(nowInPage); }
  async time(text, page = this.env().page) {
    const t = await page.evaluate(readTimeInPage, String(text ?? ''));
    if (t === null) throw new Error('A time is written 23:59 (today), 2026-12-31, or 2026-12-31T23:59:50, in the page\'s time zone; with Z or +01:00 at the end it is that exact moment.');
    return t;
  }
  span(text, what) {
    const ms = readSpan(text);
    if (ms === null || ms <= 0) throw new Error(`clock ${what} takes how long: 90s, 15m, 2h, 3d, 1h30m.`);
    if (ms > 400 * 86400000) throw new Error(`clock ${what} goes up to 400 days.`);
    return ms;
  }

  // Timers that were started before the session's clock was put in run on the real clock and would not come due:
  // such pages are loaded again first.
  async onSessionClock() {
    const e = this.env(), again = [];
    for (const p of e.pages) if (!this.fresh.has(p)) { await e.reload(p); again.push(p); }
    return again.length ? `the page was loaded again first, so that its timers follow the session's clock (what was typed into it is gone; a session started with --clock needs no reload)` : null;
  }

  // The browser's own clock did not move, and cookies run by it. So when the page's clock moves, every cookie's
  // remaining life is moved by as much: those that ran out are removed, the others run out that much sooner.
  async shiftCookies(deltaMs) {
    if (Math.abs(deltaMs) < 1000) return null;
    const e = this.env(), now = Date.now() / 1000, d = deltaMs / 1000;
    const gone = [], kept = [];
    for (const k of await e.context.cookies().catch(() => [])) {
      if (!(k.expires > 0)) continue;
      if (k.expires - d <= now) gone.push(k); else kept.push({ ...k, expires: k.expires - d });
    }
    for (const k of gone) await e.context.clearCookies({ name: k.name, domain: k.domain, path: k.path }).catch(() => {});
    if (kept.length) await e.context.addCookies(kept).catch(() => {});
    if (!gone.length) return null;
    const names = [...new Set(gone.map((k) => `${k.name} (${k.domain.replace(/^\./, '')})`))];
    return `${gone.length} cookie${gone.length === 1 ? '' : 's'} ran out in that time and ${gone.length === 1 ? 'was' : 'were'} removed, as the browser does: ${names.slice(0, 5).join(', ')}${names.length > 5 ? '…' : ''}`;
  }

  async set(text) {
    await this.begin();
    const e = this.env();
    const before = await this.now();
    const t = await this.time(text);
    await e.context.clock.setSystemTime(t);
    const was = this.offset;
    this.offset = t - Date.now();
    const after = await this.now();
    return this.said(`the clock was changed from ${before.text} to ${after.text} (${after.zone})`, [
      'no timer fired: this is what a page sees when a person or the network sets the computer\'s clock, or when summer time begins',
      await this.shiftCookies(this.offset - was),
    ], after);
  }

  // Playwright's clock takes a jump as a 32-bit number of milliseconds (under 25 days); a longer one is made in parts.
  // Each part fires what came due in it, so a repeating timer fires once per part: the result says how many.
  async jump(ms) {
    const e = this.env(), PART = 2000000000;
    let parts = 0;
    for (let left = ms; left > 0; left -= PART) { await e.context.clock.fastForward(Math.min(left, PART)); parts++; }
    return parts;
  }

  async forward(text) {
    const ms = this.span(text, 'forward');
    await this.begin();
    const e = this.env();
    const again = await this.onSessionClock();
    const before = await this.now();
    const parts = await this.jump(ms);
    this.offset += ms;
    const after = await this.now();
    return this.said(`${spanWords(ms)} later: ${before.text} → ${after.text} (${after.zone})`, [
      again,
      parts > 1 ? `timers that came due in that time fired; a jump this long is made in ${parts} parts of at most 23 days, so a timer that repeats (a counter that ticks every second) fired ${parts} times, not once`
        : 'timers that came due in that time fired once each (a counter that ticks every second ticked once), as in a tab that nobody looked at for that long',
      await this.shiftCookies(ms),
    ], after);
  }

  // The computer sleeps and wakes. The page is told what a browser tells it; the jump is the same as `forward`.
  async sleep(text) {
    const ms = this.span(text, 'sleep');
    await this.begin();
    const e = this.env();
    const again = await this.onSessionClock();
    const before = await this.now();
    const told = !e.realTabs;
    if (told) for (const f of e.page.frames()) await f.evaluate(tellHidden, true).catch(() => {});
    const net = !e.network;
    if (net) await e.context.setOffline(true).catch(() => {});
    await new Promise((ok) => setTimeout(ok, 150));
    const parts = await this.jump(ms);
    this.offset += ms;
    if (net) await e.context.setOffline(false).catch(() => {});
    await new Promise((ok) => setTimeout(ok, 150));
    if (told) for (const f of e.page.frames()) await f.evaluate(tellHidden, false).catch(() => {});
    const after = await this.now();
    return this.said(`asleep for ${spanWords(ms)}, then awake: ${before.text} → ${after.text} (${after.zone})`, [
      again,
      `before the sleep the page was told that it is hidden${net ? ' and that the connection is gone' : ''}; after it${net ? ' that the connection is back and' : ''} that it is visible again. Timers that came due fired ${parts > 1 ? `(a sleep this long is made in ${parts} parts of at most 23 days, so a timer that repeats fired ${parts} times, not once)` : 'once each'}`,
      net ? null : `the connection was left as the session has it (${e.network})`,
      'on a real computer every open connection is dead after a sleep (a live feed, a chat socket, a request that was under way) and the page has to connect again; here they stayed open',
      await this.shiftCookies(ms),
    ], after);
  }

  // Through midnight with the page awake: five seconds before, then seven seconds of real time.
  async midnight() {
    await this.begin();
    const e = this.env();
    const start = await this.now();
    const t = start.nextMidnight - 5000;
    await e.context.clock.setSystemTime(t);
    const was = this.offset;
    this.offset = t - Date.now();
    const before = await this.now();
    await new Promise((ok) => setTimeout(ok, 7000));
    const after = await this.now();
    return this.said(`through midnight: ${before.text} → ${after.text} (${after.zone})`, [
      'the clock was set to five seconds before midnight and then ran for seven seconds with the page open and awake: every timer fired as it does on a real evening',
      'for a page that was asleep or in a tab behind at midnight: "clock set 23:50", then "clock sleep 20m"',
      await this.shiftCookies(this.offset - was),
    ], after);
  }

  async real() {
    if (!this.on) return this.said('the page\'s clock is the real one', [], await this.now());
    const e = this.env();
    await e.context.clock.setSystemTime(Date.now());
    await this.shiftCookies(-this.offset);
    this.offset = 0;
    const after = await this.now();
    return this.said(`the clock is back on the real time: ${after.text} (${after.zone})`, ['no timer fired; cookies that were removed after a jump ahead stay removed'], after);
  }

  async setZone(name) {
    const e = this.env();
    const zone = readZone(name);
    const before = await this.now();
    let done = 0;
    for (const p of e.pages) {
      const cdp = await e.cdpFor(p);
      if (!cdp) continue;
      await cdp.send('Emulation.setTimezoneOverride', { timezoneId: zone }); done++;
    }
    if (!done) throw new Error('The time zone can be changed mid-session in Chromium only. In this browser, start the session with --timezone ZONE.');
    this.zone = zone;
    const after = await this.now();
    return this.said(`the time zone was changed from ${before.zone} to ${after.zone}: it is ${after.text} there`, ['the moment is the same, the clock on the wall is not: what the page shows as "today" may be another day now'], after);
  }
  // A tab that comes to the front is in the session's time zone.
  async zoneFor(cdp) { if (this.zone && cdp) await cdp.send('Emulation.setTimezoneOverride', { timezoneId: this.zone }).catch(() => {}); }

  async report() {
    const now = await this.now();
    const off = Math.abs(this.offset) >= 2000;
    return this.said(`the page's clock says ${now.text} (${now.zone})${off ? `, ${spanWords(this.offset)} ${this.offset > 0 ? 'ahead of' : 'behind'} the real time` : this.on ? ', the real time' : ', the real time; the session has not touched it'}`, [], now);
  }

  said(line, notes, now) {
    this.stamp();
    return { line, time: now.text, zone: now.zone, iso: new Date(now.ms).toISOString(), ...(Math.abs(this.offset) >= 2000 ? { offsetMs: Math.round(this.offset / 1000) * 1000 } : {}), notes: notes.filter(Boolean) };
  }
  stamp() {
    const off = Math.abs(this.offset) >= 2000;
    const far = Math.abs(this.offset) >= 2 * 86400000 ? `${Math.round(Math.abs(this.offset) / 86400000)} days` : spanWords(Math.round(this.offset / 60000) * 60000 || this.offset);
    setCondition('clock', off ? setting(`${far} ${this.offset > 0 ? 'ahead' : 'behind'}`, EMULATED, { by: 'the page\'s own clock only (Date, timers); the server and the browser\'s cookies keep the real time' }) : null);
    const zone = this.zone || this.startZone;
    setCondition('timezone', zone ? setting(zone, EMULATED) : null);
  }
}
