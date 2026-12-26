#!/usr/bin/env node
// Self-test for "nothing missed between steps" (between.mjs, docs/between.md), against local pages that do known
// things at known times. No network.
//
//   reported    a spinner that came and went within a step (with a picture of it); a toast that appeared after a
//               step and was gone before the next (with a picture); a toast kept ready in the page and shown by a
//               class; a toast that was in a step's picture and went later (how long it stayed); a text shown only
//               in between ("Saving..."); a number that was wrong when the page loaded; a layout jump and its cause
//   not reported  a page where nothing happens; the tool's own marks; scrolling; what appeared and stayed (it is in
//               the picture); a sheet that one step opens and the next closes; a clock (one line, not one per
//               tick); offers taking turns in one place (one line)
//   never       a picture between steps once a secret is in use (words only)
//   off         a session started with between: false
//
//   node selftest-between.mjs     (BROWSER=webkit|firefox for another Linux browser; on Windows: real Edge;
//                                  BETWEEN_OS=windows elsewhere: the Windows path with a stand-in for Edge)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { inWords } from './between.mjs';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-between-test-'));
const onWindows = process.platform === 'win32' || process.env.BETWEEN_OS === 'windows';
const browserName = process.env.BROWSER || (onWindows ? 'edge' : 'chromium');
const measuresJumps = browserName === 'chromium' || browserName === 'edge';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1100)})` : ''}`); if (!cond) failures++; };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const read = (p) => fs.readFile(p).catch(() => null);
const PASSWORD = 'Wq7-between-Zk2-not-a-real-password';

const head = (title, css = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>
body{font:16px Arial,sans-serif;margin:16px;color:#111;background:#fff} button{min-height:48px;min-width:110px;font-size:16px}
.toast{position:fixed;left:16px;right:16px;bottom:16px;background:#222;color:#fff;padding:14px;border-radius:8px}
.spinner{width:24px;height:24px;border:3px solid #ccc;border-top-color:#333;border-radius:50%;display:inline-block}
#ready{display:none}#ready.show{display:block}${css}</style></head><body>`;
const PAGES = {
  '/': `${head('A shop')}<h1>A shop</h1><p id="count">0 items</p>
<button id="add">Add</button> <button id="save">Save</button> <button id="later">Later</button> <button id="keep">Keep</button> <button id="quiet">Quiet</button>
<p id="status">Nothing yet</p><div id="ready" class="toast" role="status">Kept ready in the page</div>
<script>
setTimeout(() => { document.getElementById('count').textContent = '3 items'; }, 300);
document.getElementById('add').onclick = () => {
  const sp = document.createElement('span'); sp.className = 'spinner'; sp.setAttribute('role', 'progressbar'); document.body.appendChild(sp);
  setTimeout(() => { sp.remove(); const t = document.createElement('div'); t.id = 'added'; t.className = 'toast'; t.setAttribute('role', 'status'); t.innerHTML = 'Added to basket <a href="#undo">Undo</a>'; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }, 700);
};
document.getElementById('save').onclick = (e) => { e.target.textContent = 'Saving…'; setTimeout(() => { e.target.textContent = 'Saved'; }, 500); };
document.getElementById('later').onclick = () => {
  setTimeout(() => { const b = document.createElement('div'); b.id = 'promo'; b.textContent = 'A late offer'; b.style.cssText = 'height:80px;background:#fe8'; document.body.insertBefore(b, document.body.firstChild); }, 1500);
  setTimeout(() => { const r = document.getElementById('ready'); r.classList.add('show'); setTimeout(() => r.classList.remove('show'), 1200); }, 2200);
};
document.getElementById('keep').onclick = () => { const p = document.createElement('p'); p.id = 'kept'; p.textContent = 'This stays on the page'; document.body.appendChild(p); };
</script></body></html>`,
  // The same with a wrong text that stands long enough for any machine to take its picture.
  '/slow': `${head('A slow shop')}<h1>A slow shop</h1><p id="count">0 items</p><script>setTimeout(() => { document.getElementById('count').textContent = '5 items'; }, 2000);</script></body></html>`,
  '/sheet': `${head('A sheet')}<h1>A sheet</h1><button id="open">Open</button>
<script>document.getElementById('open').onclick = () => { const d = document.createElement('div'); d.id = 'sheet'; d.setAttribute('role', 'dialog'); d.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:300px;background:#eee;padding:16px'; d.innerHTML = '<p>Choose a size</p><button id="close">Close</button>'; document.body.appendChild(d); document.getElementById('close').onclick = () => d.remove(); };</script></body></html>`,
  // A page busy with its own work: the watcher's timer runs three seconds late, so only a look at the step's end
  // can tell that the loading sign went at the moment the awaited words came.
  '/late': `${head('Busy')}<h1>Busy</h1><button id="start">Start</button><div id="out"></div>
<script>const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, f && f.name === 'tick' ? ms + 3000 : ms, ...a);
document.getElementById('start').onclick = () => { const d = document.createElement('div'); d.id = 'loading'; d.textContent = 'Working on it'; document.getElementById('out').appendChild(d);
  real(() => { d.style.display = 'none'; const p = document.createElement('p'); p.id = 'done'; p.textContent = 'All done'; document.getElementById('out').appendChild(p); }, 700); };</script></body></html>`,
  '/turns': `${head('Offers')}<h1>Offers</h1><div id="stage" style="position:relative;height:120px"></div>
<script>const offers = ['Free delivery this week', 'Two for one on tea', 'New: oat biscuits', 'Members save more']; let i = 0;
setTimeout(function next() { const st = document.getElementById('stage'); st.innerHTML = ''; const d = document.createElement('div'); d.className = 'slide'; d.style.cssText = 'position:absolute;inset:0;background:#def;padding:16px'; d.textContent = offers[i++ % offers.length]; st.appendChild(d); setTimeout(next, 450); }, 450);</script></body></html>`,
  '/still': `${head('Nothing happens')}<h1>Nothing happens</h1><p>Words that stay as they are.</p><button id="b">A button</button><div style="height:1800px"></div><p id="far">Far down the page</p></body></html>`,
  '/clock': `${head('A clock')}<h1>A clock</h1><p id="clock">0</p><script>let n = 0; setInterval(() => { document.getElementById('clock').textContent = String(++n); }, 150);</script></body></html>`,
  '/login': `${head('Sign in')}<h1>Sign in</h1><label for="pw">Password</label> <input id="pw" type="password"><button id="go">Go</button>
<script>document.getElementById('go').onclick = () => { const t = document.createElement('div'); t.className = 'toast'; t.textContent = 'Checking'; document.body.appendChild(t); setTimeout(() => t.remove(), 600); };</script></body></html>`,
};
const server = http.createServer((req, res) => {
  const body = PAGES[new URL(req.url, 'http://x').pathname];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body || 'not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------------------- words
{
  const w = inWords({ kind: 'came-and-went', element: 'div.toast[role=status]', what: 'message', text: 'Added. Undo', box: [16, 597, 361, 46], shownMs: 2200, when: '1.2 s after step 4' });
  check('an event is one sentence: what, which element, where, for how long, when', w === 'came and went: "Added. Undo" (message, div.toast[role=status]) at 16,597, 361x46 px, on the screen for 2.2 s, 1.2 s after step 4', w);
  const j = inWords({ kind: 'jump', value: 0.07, times: 1, when: 'during this step', cause: { element: 'div#promo', text: 'A late offer', what: '' }, moved: [{ element: 'h1', text: 'A shop', from: [16, 16], to: [16, 96] }] });
  check('a layout jump names what appeared and what moved, by how much', j === 'the layout jumped without being touched (shift score 0.07), during this step, when "A late offer" (div#promo) appeared: "A shop" (h1) moved 80 px down', j);
}

// ---------------------------------------------------------------------------- sessions
const mode = onWindows ? { os: 'windows', browser: browserName, device: 'desktop' } : { browser: browserName, device: 'mobile' };
let seq = 0, s = null, out = null;
const openAt = async (name, url, extra = {}) => { out = path.join(tmp, name); seq = 0; s = await startLocal({ url, outDir: out, ...mode, ...extra }); };
const run = async (c) => s.execute({ ...c, seq: ++seq });
const ev = (r, kind) => (r.between?.events || []).filter((e) => e.kind === kind);
const stepDir = () => path.join(out, String(seq).padStart(4, '0'));

console.log(`nothing missed between steps, in ${process.platform === 'win32' ? 'real Edge on Windows' : onWindows ? 'the Windows path with a stand-in for Edge' : browserName}; results in ${tmp}`);

await openAt('shop', `${base}/`);
try {
  let r = await run({ action: 'observe' });
  const first = ev(r, 'text')[0];
  check('a number that was wrong when the page loaded ("0 items" for a third of a second) is reported with what it became', r.ok && !!first && first.text === '0 items' && first.became === '3 items' && first.first === true && first.shownMs >= 150 && first.shownMs < 2500 && /from when the page loaded, then "3 items"/.test(first.words), JSON.stringify(r.between || r.betweenError));

  const firstPic = first?.picture ? await read(path.join(stepDir(), first.picture)) : null;
  // A third of a second can be too short for the first picture of a browser that has just started (Firefox on a slow
  // Windows machine). A picture finished too late shows something else, so it is left out, and the result says that.
  check('...with a picture of the page as it first showed itself, or the word that it was gone before one could be taken', firstPic ? firstPic.length > 2000 && r.files.includes(first.picture) : /gone before a picture could be taken/.test(first?.noPicture || ''), JSON.stringify({ e: first, f: r.files }));

  r = await run({ action: 'tap', selector: '#add' });
  const spin = ev(r, 'came-and-went')[0];
  check('a spinner that came and went within a step is reported: what it is, where, how long', r.ok && !!spin && spin.what === 'loading indicator' && /spinner/.test(spin.element) && spin.shownMs >= 400 && spin.shownMs < 1800 && /during this step/.test(spin.words) && spin.box.length === 4, JSON.stringify(r.between || r.betweenError));
  const spinPic = spin?.picture ? await read(path.join(stepDir(), spin.picture)) : null;
  check('...with a picture taken while it was there', !!spinPic && spinPic.length > 2000 && r.files.includes(spin.picture) && /picture: between\/01\.jpg/.test(spin.words), JSON.stringify({ p: spin?.picture, n: spin?.noPicture, f: r.files }));
  check('...and the toast that is still there is not reported: it is in the step\'s picture', !ev(r, 'came-and-went').some((e) => /Added/.test(e.text)) && !ev(r, 'went').length, JSON.stringify(r.between));

  await sleep(2600);
  r = await run({ action: 'tap', selector: '#save' });
  const went = ev(r, 'went')[0];
  check('a toast that was in the last picture and has gone since is reported with how long it stayed (2.2 s: too short to tap "Undo"?)', r.ok && !!went && /Added to basket/.test(went.text) && went.what === 'message' && went.shownMs >= 1800 && went.shownMs < 3500 && went.inPictureOf === 2 && /^went by itself: .* was in the picture of step 2 and has gone, 2\.\d s after it appeared/.test(went.words), JSON.stringify(r.between || r.betweenError));
  const saving = ev(r, 'text')[0];
  check('a text shown only in between ("Saving…" between "Save" and "Saved") is reported with what it became', !!saving && saving.text === 'Saving…' && saving.became === 'Saved' && saving.shownMs >= 300 && saving.shownMs < 1500 && /button#save/.test(saving.element) && /during this step/.test(saving.words), JSON.stringify(r.between));

  r = await run({ action: 'tap', selector: '#later' });
  check('a step during which nothing came and went has no "between" in its result', r.ok && r.between === undefined && r.betweenError === undefined, JSON.stringify(r.between));
  await sleep(4200);
  r = await run({ action: 'tap', selector: '#quiet' });
  const ready = ev(r, 'came-and-went').find((e) => /Kept ready/.test(e.text));
  check('a toast kept ready in the page and shown by a class, after the step had ended, is reported with when', r.ok && !!ready && ready.shownMs >= 900 && ready.shownMs < 2200 && /\d\.\d s after step 4/.test(ready.words), JSON.stringify(r.between || r.betweenError));
  const readyPic = ready?.picture ? await read(path.join(stepDir(), ready.picture)) : null;
  check('...with a picture taken while the session was waiting for its next command', !!readyPic && readyPic.length > 2000, JSON.stringify({ p: ready?.picture, n: ready?.noPicture }));
  if (measuresJumps) {
    const jump = ev(r, 'jump')[0];
    check('the layout jumping without being touched is reported, with what appeared', !!jump && jump.value > 0.01 && /A late offer/.test(jump.cause?.text || '') && /the layout jumped without being touched \(shift score [\d.]+\), \d\.\d s after step 4, when "A late offer"/.test(jump.words), JSON.stringify(r.between));
  } else {
    check('where the browser does not report layout jumps, the result says so', (r.between?.notes || []).some((n) => /layout jumps are not measured in this browser/.test(n)), JSON.stringify(r.between?.notes));
  }
  check('...and the offer that appeared and stayed is not listed as gone', !ev(r, 'came-and-went').some((e) => /late offer/.test(e.text)) && !ev(r, 'went').some((e) => /late offer/.test(e.text)), JSON.stringify(r.between));

  r = await run({ action: 'tap', selector: '#keep' });
  r = await run({ action: 'observe' });
  check('what appeared and stayed is not reported at all', r.ok && r.between === undefined, JSON.stringify(r.between));
} finally { await s.close(); }

await openAt('sheet', `${base}/sheet`);
try {
  await run({ action: 'observe' });
  let r = await run({ action: 'tap', selector: '#open' });
  const opened = r.between;
  r = await run({ action: 'tap', selector: '#close' });
  check('a sheet that a step opened and the next step closed is no news: both pictures show it', r.ok && opened === undefined && r.between === undefined, JSON.stringify({ opened, closed: r.between }));
} finally { await s.close(); }

await openAt('turns', `${base}/turns`);
try {
  await run({ action: 'observe' });
  await sleep(3200);
  const r = await run({ action: 'observe' });
  const turns = ev(r, 'takes-turns');
  check('offers taking turns in one place are one line (a carousel), not one per offer', r.ok && turns.length === 1 && turns[0].times >= 3 && ev(r, 'came-and-went').length === 0 && /takes turns: \d+ things were shown one after another at \d+,\d+, \d+x120 px \(a carousel or rotating banner\), among them "/.test(turns[0].words) && r.files.filter((f) => /^between\//.test(f)).length <= 1, JSON.stringify(r.between || r.betweenError));
} finally { await s.close(); }

await openAt('still', `${base}/still`);
try {
  let r = await run({ action: 'observe' });
  const a = r.between;
  r = await run({ action: 'observe' });
  const b = r.between;
  r = await run({ action: 'scroll', to: 1500 });
  const c = r.between;
  r = await run({ action: 'tap', selector: '#far' });
  check('a page where nothing happens: nothing is reported, not the tool\'s own marks, not scrolling, not a tap', a === undefined && b === undefined && c === undefined && r.between === undefined && r.ok, JSON.stringify({ a, b, c, d: r.between }));
  const t0 = Date.now();
  for (let i = 0; i < 5; i++) await run({ action: 'wait', ms: 10 });
  check('a step is not held up by the watching', Date.now() - t0 < 5 * 1500, `${Date.now() - t0} ms for 5 short steps`);
} finally { await s.close(); }

await openAt('clock', `${base}/clock`);
try {
  await run({ action: 'observe' });
  await sleep(2500);
  const r = await run({ action: 'observe' });
  const rep = ev(r, 'repeats');
  check('a clock that keeps changing is one line, not one per tick', r.ok && rep.length === 1 && rep[0].times >= 6 && ev(r, 'text').length === 0 && /keeps changing: p#clock .* changed \d+ times/.test(rep[0].words) && /1 thing keeps changing/.test(r.between.line), JSON.stringify(r.between || r.betweenError));
} finally { await s.close(); }

await openAt('slow', `${base}/slow`);
try {
  const r = await run({ action: 'wait', ms: 2600 });
  const e = ev(r, 'text')[0], pic = e?.picture ? await read(path.join(stepDir(), e.picture)) : null;
  check('a wrong text that stands for two seconds after the page loaded is reported with a picture of it, always', r.ok && e?.text === '0 items' && e.became === '5 items' && !!pic && pic.length > 2000 && r.files.includes(e.picture), JSON.stringify(r.between || r.betweenError));
} finally { await s.close(); }

await openAt('secret', `${base}/login`, { secrets: { values: { SHOP_PASS: PASSWORD }, sites: { SHOP_PASS: ['127.0.0.1'] } } });
try {
  await run({ action: 'type', selector: '#pw', secret: 'SHOP_PASS' });
  const r = await run({ action: 'tap', selector: '#go' });
  await sleep(900);
  const r2 = await run({ action: 'wait', ms: 50 });
  const all = [...(r.between?.events || []), ...(r2.between?.events || [])];
  const checking = all.find((e) => /Checking/.test(e.text || ''));
  const files = [...r.files, ...r2.files].filter((f) => /^between\//.test(f));
  check('once a secret is in use, what comes and goes is still told in words but no picture is taken between steps', !!checking && !checking.picture && !files.length && [...(r.between?.notes || []), ...(r2.between?.notes || [])].some((n) => /no pictures between steps: a secret has been used/.test(n)), JSON.stringify({ a: r.between, b: r2.between, files }));
  check('...and the secret is in no result', !JSON.stringify([r, r2]).includes(PASSWORD));
} finally { await s.close(); }

await openAt('late', `${base}/late`);
try {
  await run({ action: 'observe' });
  const r = await run({ action: 'tap', selector: '#start', until: 'All done', within: 10 });
  const work = ev(r, 'came-and-went').find((e) => /Working on it/.test(e.text));
  check('a loading sign that goes at the moment the awaited words come is reported as come and gone, also on a page whose timers run late', r.ok && !!work && work.what === 'loading indicator' && work.shownMs >= 500 && work.shownMs < 2500, r.error || JSON.stringify(r.between));
  const r2 = await run({ action: 'observe' });
  check('...once, not again in the next step', r2.ok && r2.between === undefined, JSON.stringify(r2.between));
} finally { await s.close(); }

await openAt('off', `${base}/`, { between: false });
try {
  await run({ action: 'observe' });
  const r = await run({ action: 'tap', selector: '#add' });
  await sleep(600);
  const r2 = await run({ action: 'observe' });
  check('a session started with between: false is not watched', r.ok && r.between === undefined && r2.between === undefined && !(await s.page().evaluate(() => !!window.__bridgeBetween)), JSON.stringify({ a: r.between, b: r2.between }));
} finally { await s.close(); }

server.close();
if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.exit(0);
