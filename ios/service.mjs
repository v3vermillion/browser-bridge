// The iPhone for the batch mode (ios/simulator.py): the same phone, touches and page reading as iPhone sessions
// (iphone.mjs), behind a few plain requests on this machine. One request at a time.
//   node ios/service.mjs PORT        TOUCH_APP: the touch app (build-touch.sh)
//   POST /start {device, ios, url}   POST /js {script, args}   POST /goto {url}   POST /tap {selector|text, hold}
//   POST /swipe {direction}          POST /type {selector|text, value}
import http from 'node:http';
import { IPhone } from './iphone.mjs';
import { sleep } from './wait.mjs';

const app = process.env.TOUCH_APP;
let me = null;
const DO = {
  async start({ device, ios, url }) {
    me = await IPhone.start({ device: device || null, ios: ios || undefined, url }, { app });
    return { udid: me.phone.udid, name: me.phone.name, ios: me.phone.ios, startedIn: me.startedIn, note: me.startNote || null };
  },
  // A function body, as in the "evaluate" step; what it returns comes back as plain values.
  js: ({ script, args = [] }) => me.page.evaluate(`(async function () { ${script} }).apply(null, ${JSON.stringify(args)})`),
  goto: async ({ url }) => ({ note: await me.goto(url) }),
  async tap(c) {
    const res = {}, p = await me.point(c, res, 'tap');
    const at = Date.now();
    await me.touch.tap(p.x, p.y, c.hold);
    return { tapped: res.tapped || null, at, x: Math.round(p.page.x), y: Math.round(p.page.y) };
  },
  async type(c) {
    const p = await me.point(c, {}, 'type');
    const f = await me.page.evaluate(() => { const e = document.querySelector('[data-bridge-target]'); return { has: document.activeElement === e, text: e.isContentEditable || /^(INPUT|TEXTAREA)$/.test(e.tagName), date: /^(date|time|month|week|datetime-local)$/.test(e.type || '') }; });
    if (!f.text || f.date) throw new Error(f.date ? 'this field opens the phone\'s date or time wheels; nothing is typed into it' : 'that is not a text field');
    if (!f.has) { await me.touch.tap(p.x, p.y); await sleep(900); }
    await me.touch.keys(String(c.value ?? ''));
    await sleep(300);
    return me.page.evaluate(() => { const e = document.querySelector('[data-bridge-target]'); return e ? (e.isContentEditable ? e.innerText : e.value) : null; });
  },
  async swipe({ direction = 'up' }) { const res = {}; await me.act({ action: 'swipe', direction }, '.', res, (ms) => sleep(ms)); return { method: 'touch' }; },
  async blocked() { return me.blocked ? { count: me.blocked, last: me.lastBlocked } : null; },
};
let last = Promise.resolve();
http.createServer((q, r) => {
  let body = '';
  q.on('data', (d) => { body += d; });
  q.on('end', () => { last = last.then(async () => {
    const say = (code, o) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
    try {
      const what = q.url.slice(1);
      if (!Object.hasOwn(DO, what)) return say(404, { error: `no "${what}" here` });
      if (what !== 'start' && !me) throw new Error('the phone is not started');
      say(200, { value: (await DO[what](body ? JSON.parse(body) : {})) ?? null });
    } catch (e) { say(500, { error: String(e.message || e).split('\n')[0] }); }
  }); });
}).listen(Number(process.argv[2]) || 4444, '127.0.0.1');
