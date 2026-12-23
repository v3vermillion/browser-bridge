#!/usr/bin/env node
// Self-test for the page's clock (clock.mjs, docs/clock.md), against a local page. No network.
//
//   - clock: what time the page thinks it is; nothing is touched until a step moves time
//   - clock set: the clock changes and no timer fires; clock midnight: through midnight awake
//   - clock forward: timers that came due fire once (an idle sign-out), cookies that ran out are gone
//   - clock sleep: hidden and offline before, online and visible after
//   - clock zone (Chromium), clock real; a second tab and a new device keep the session's clock
//   - a session started with a clock and a time zone has them from the first page on, with no reload
//   - the stamp says how far the page's clock is from the real one
//
//   node selftest-clock.mjs        (BROWSER=webkit|firefox for another Linux browser)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-clock-test-'));
const browserName = process.env.BROWSER || 'chromium';
const chromium = browserName === 'chromium';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1500)})` : ''}`); if (!cond) failures++; };

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Desk</title>
<style>body{font:16px Arial,sans-serif;margin:16px;color:#111;background:#fff}</style></head><body>
<h1>Desk</h1><p id="day"></p><p id="state">Signed in</p><p id="typed"><input id="note" aria-label="Note"></p>
<script>
window.ticks = 0; window.seen = []; window.net = [];
const pad = (n) => String(n).padStart(2, '0');
const show = () => { const d = new Date(); day.textContent = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
show();
setInterval(() => { ticks++; show(); }, 1000);
setTimeout(() => { state.textContent = 'Signed out after 15 minutes without a click'; }, 15 * 60 * 1000);
document.addEventListener('visibilitychange', () => seen.push(document.visibilityState));
addEventListener('offline', () => net.push('offline')); addEventListener('online', () => net.push('online'));
</script></body></html>`;
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/whoami') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(/sess=/.test(req.headers.cookie || '') ? 'cookie sent' : 'no cookie'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': ['sess=abc123; Max-Age=3600; Path=/', 'theme=light; Max-Age=31536000; Path=/'] });
  return res.end(PAGE);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const J = (x) => JSON.stringify(x);
const facts = (s) => s.page().evaluate(async () => ({ now: Date.now(), ticks: window.ticks, day: document.getElementById('day').textContent, state: document.getElementById('state').textContent, seen: window.seen, net: window.net, zone: Intl.DateTimeFormat().resolvedOptions().timeZone, who: await fetch('/whoami').then((r) => r.text()), note: document.getElementById('note').value }));

console.log(`the page's clock (${browserName}); results in ${tmp}`);
{
  const s = await startLocal({ url: `${base}/`, outDir: path.join(tmp, 'main'), device: 'desktop', browser: browserName });
  let seq = 0;
  const run = (c) => s.execute({ ...c, seq: ++seq });
  try {
    let r = await run({ action: 'clock' });
    check('clock: what time the page thinks it is; the session has not touched it, and the stamp says nothing', r.ok && /^the page's clock says \w{3} \d{1,2} \w{3} \d{4} \d\d:\d\d:\d\d \(UTC\), the real time; the session has not touched it$/.test(r.clock.line) && !r.conditions.clock && !r.files.length, J(r.clock || r.error));

    await s.page().fill('#note', 'half a sentence');
    r = await run({ action: 'clock', value: 'set', to: '2026-12-31T23:30:00' });
    let f = await facts(s);
    check('clock set: the page is at that time, no timer fired, and nothing was loaded again', r.ok && /the clock was changed from .* to Thu 31 Dec 2026 23:30:0\d \(UTC\)/.test(r.clock.line) && Math.abs(f.now - Date.UTC(2026, 11, 31, 23, 30, 0)) < 5000 && f.state === 'Signed in' && f.note === 'half a sentence' && r.clock.notes.some((n) => /no timer fired/.test(n)), J([r.clock || r.error, f]));
    check('...the stamp says how far the page\'s clock is from the real one, as emulated', r.ok && /\| the page's clock \d+ (days?|h|min)( \d+ (h|min))? (ahead|behind) \(emulated\) \|/.test(r.conditions.line) && r.conditions.clock.how === 'emulated', r.conditions?.line);

    r = await run({ action: 'clock', value: 'midnight' });
    f = await facts(s);
    check('clock midnight: through midnight with the page awake; the page turned its date', r.ok && /^through midnight: Thu 31 Dec 2026 23:59:5\d → Fri 1 Jan 2027 00:00:0\d \(UTC\)$/.test(r.clock.line) && f.day === '2027-01-01' && f.note === 'half a sentence', J([r.clock || r.error, f.day]));

    r = await run({ action: 'clock', value: 'forward', to: '20m' });
    {
      // Found on a public page: what came and went during a jump was said to have been on the screen "for 7201.4 s".
      const ev = r.between?.events || [];
      check('what changed while the clock jumped is timed in real seconds, with the span on the page\'s clock beside it', ev.length > 0 && ev.every((e) => !(e.shownMs > 60000)) && ev.some((e) => e.clockMs > 600000 && /of real time \(20 min on the page's clock, which the session moved\)/.test(e.words)), J(ev.map((e) => [e.shownMs, e.clockMs, e.words])));
    }
    f = await facts(s);
    check('clock forward 20m: the page is loaded again once (its timers were on the real clock), then the idle sign-out that was due fired', r.ok && /^20 min later: .* → Fri 1 Jan 2027 00:2\d:\d\d \(UTC\)$/.test(r.clock.line) && f.state === 'Signed out after 15 minutes without a click' && r.clock.notes.some((n) => /the page was loaded again first/.test(n)) && r.clock.notes.some((n) => /timers that came due in that time fired once each/.test(n)) && f.ticks <= 3, J([r.clock || r.error, f]));
    check('...the cookie is still sent: it lasts an hour', f.who === 'cookie sent', f.who);

    r = await run({ action: 'clock', value: 'forward', to: '2h' });
    f = await facts(s);
    check('clock forward 2h: no second reload; the cookie that ran out is removed and named, the long one stays', r.ok && !r.clock.notes.some((n) => /loaded again/.test(n)) && r.clock.notes.some((n) => /^1 cookie ran out in that time and was removed, as the browser does: sess \(127\.0\.0\.1\)$/.test(n)) && f.who === 'no cookie' && !J(r).includes('abc123'), J([r.clock || r.error, f.who]));

    r = await run({ action: 'clock', value: 'sleep', to: '8h' });
    f = await facts(s);
    check('clock sleep 8h: hidden and offline before, online and visible after, eight hours later', r.ok && /^asleep for 8 h, then awake: .* → Fri 1 Jan 2027 10:2\d:\d\d \(UTC\)$/.test(r.clock.line) && J(f.seen) === J(['hidden', 'visible']) && J(f.net) === J(['offline', 'online']) && r.clock.notes.some((n) => /every open connection is dead after a sleep/.test(n)), J([r.clock || r.error, f.seen, f.net]));

    r = await run({ action: 'tab', value: 'new' });
    const second = await s.page().evaluate(() => Date.now());
    check('a second tab is on the session\'s clock', r.ok && Math.abs(second - Date.UTC(2027, 0, 1, 10, 22)) < 10 * 60000, new Date(second).toISOString());
    await run({ action: 'tab', value: 'close' });

    r = await run({ action: 'clock', value: 'zone', to: 'Asia/Tokyo' });
    if (chromium) {
      f = await facts(s);
      check('clock zone Asia/Tokyo: the same moment, another wall clock; in the stamp', r.ok && /the time zone was changed from UTC to Asia\/Tokyo: it is Fri 1 Jan 2027 19:2\d/.test(r.clock.line) && f.zone === 'Asia/Tokyo' && /time zone Asia\/Tokyo \(emulated\)/.test(r.conditions.line), J([r.clock || r.error, r.conditions?.line]));
      r = await run({ action: 'clock', value: 'zone', to: 'Mars/Olympus' });
      check('a time zone the browser does not know is refused in words', r.ok === false && /is not a time zone a browser knows/.test(r.error), r.error);
    } else check('clock zone mid-session is Chromium only: refused in words, with what to do', r.ok === false && /start the session with --timezone ZONE/.test(r.error), r.error);

    r = await run({ action: 'device', name: 'laptop' });
    const after = await s.page().evaluate(() => Date.now());
    check('a new device keeps the session\'s clock', r.ok && Math.abs(after - Date.UTC(2027, 0, 1, 10, 23)) < 10 * 60000 && /the page's clock .* ahead|behind/.test(r.conditions.line), new Date(after).toISOString());

    r = await run({ action: 'clock', value: 'real' });
    const real = await s.page().evaluate(() => Date.now());
    check('clock real: back on the real time, and out of the stamp', r.ok && Math.abs(real - Date.now()) < 5000 && !r.conditions.clock && /back on the real time/.test(r.clock.line), J([r.clock || r.error, r.conditions?.line]));

    r = await run({ action: 'clock', value: 'set', to: 'next tuesday' });
    check('a time that cannot be read is refused with how to write one', r.ok === false && /A time is written 23:59 \(today\), 2026-12-31, or 2026-12-31T23:59:50/.test(r.error), r.error);
    r = await run({ action: 'clock', value: 'forward', to: 'a while' });
    check('...and so is a span', r.ok === false && /clock forward takes how long: 90s, 15m, 2h, 3d, 1h30m/.test(r.error), r.error);
  } finally { await s.close(); }
}
{
  // Started with a clock and a time zone: there from the first page on.
  const s = await startLocal({ url: `${base}/`, outDir: path.join(tmp, 'start'), device: 'mobile', browser: browserName, clock: '2030-03-01 08:00', timezone: 'Europe/Berlin' });
  let seq = 0;
  const run = (c) => s.execute({ ...c, seq: ++seq });
  try {
    let r = await run({ action: 'clock' });
    let f = await facts(s);
    check('a session started with --clock and --timezone: the first page is at that time in that zone, and the stamp says both', r.ok && /^the page's clock says Fri 1 Mar 2030 08:00:\d\d \(Europe\/Berlin\), \d+ days? .*ahead of the real time$/.test(r.clock.line) && f.zone === 'Europe/Berlin' && f.day === '2030-03-01' && /the page's clock .* ahead \(emulated\)/.test(r.conditions.line) && /time zone Europe\/Berlin \(emulated\)/.test(r.conditions.line), J([r.clock || r.error, r.conditions?.line]));
    await s.page().fill('#note', 'kept');
    r = await run({ action: 'clock', value: 'forward', to: '16m' });
    f = await facts(s);
    check('...a jump ahead needs no reload there: what was typed is still in the page, and the idle sign-out fired', r.ok && f.note === 'kept' && f.state === 'Signed out after 15 minutes without a click' && !r.clock.notes.some((n) => /loaded again/.test(n)), J([r.clock || r.error, f]));
    r = await run({ action: 'clock', value: 'set', to: '23:59:30' });
    check('a time alone means today, in the session\'s time zone', r.ok && /to Fri 1 Mar 2030 23:59:3\d \(Europe\/Berlin\)/.test(r.clock.line), J(r.clock || r.error));
  } finally { await s.close(); }
}

{
  // Found on a public page: "clock forward 40d" failed with "Cannot fast-forward to the past" (more than 2^31 ms).
  const s = await startLocal({ url: `${base}/`, outDir: path.join(tmp, 'far'), device: 'desktop', browser: browserName, clock: '2026-12-31T23:30:00' });
  try {
    const t0 = await s.page().evaluate(() => ({ now: Date.now(), ticks: window.ticks }));
    const far = await s.execute({ action: 'clock', value: 'forward', to: '40d', seq: 1 });
    const t1 = await s.page().evaluate(() => ({ now: Date.now(), ticks: window.ticks }));
    check('clock forward 40d: a jump of more than 24 days works, and the result says that it is made in parts and what that does to repeating timers', far.ok && /^40 days later: /.test(far.clock.line) && Math.abs(t1.now - t0.now - 40 * 86400000) < 20000 && t1.ticks - t0.ticks >= 2 && t1.ticks - t0.ticks <= 4 && far.clock.notes.some((n) => /made in 2 parts of at most 23 days.*fired 2 times, not once/.test(n)), J([far.clock || far.error, t0, t1]));
  } finally { await s.close(); }
}

server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
