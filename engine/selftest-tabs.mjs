#!/usr/bin/env node
// Self-test for several tabs in one session (tabs.mjs, docs/tabs.md), against local pages. No network.
//
//   - a link with target="_blank" and a window.open() in a click: the new tab comes to the front as it does for a
//     person, the result says so, and the tab behind is told that it is hidden
//   - tabs, tab N, tab new, tab close; the tabs share the session's storage (sign out in one, the other hears it)
//   - a tab that closes itself; one that opens and closes again; a pop-up opened without a tap is what a browser
//     blocks: closed and reported; one opened seconds after the tap is said to be at risk in Safari
//   - what came and went in a tab behind is not reported as seen; conditions (dark colours) hold in a new tab
//   - a new device closes the other tabs, and says so
//
//   node selftest-tabs.mjs        (BROWSER=webkit|firefox for another Linux browser)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startLocal } from './session.mjs';
import { Tabs, ownPage } from './tabs.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-tabs-test-'));
const browserName = process.env.BROWSER || 'chromium';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1500)})` : ''}`); if (!cond) failures++; };

const head = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font:16px Arial,sans-serif;margin:16px;color:#111;background:#fff}button,a.b{display:inline-block;font:inherit;padding:14px 18px;margin:6px 6px 6px 0;min-height:48px;box-sizing:border-box}
@media (prefers-color-scheme: dark){body{background:#111;color:#eee}}
#toast{position:fixed;left:16px;bottom:16px;background:#222;color:#fff;padding:12px 16px;border-radius:6px}</style></head><body>`;
const SHOP = `${head('Shop')}<h1>Shop</h1><p id="who">Signed in as Ada</p><p id="vis"></p>
<p><a class="b" id="help" target="_blank" href="/help">Help</a>
<button id="receipt" onclick="window.open('/receipt')">Open receipt</button>
<a class="b" id="slow" target="_blank" href="/slow">Terms</a> <a class="b" id="kept" target="_blank" href="/slow" onclick="event.preventDefault()">Terms, here</a>
<button id="late" onclick="setTimeout(() => window.open('/receipt'), 2500)">Receipt, later</button>
<button id="flash" onclick="const w = window.open('/receipt'); setTimeout(() => w.close(), 250)">Flash</button>
<button id="out" onclick="localStorage.removeItem('user'); who.textContent = 'Signed out'">Sign out</button></p>
<script>
if (!localStorage.getItem('user') && !sessionStorage.getItem('seen')) localStorage.setItem('user', 'Ada');
sessionStorage.setItem('seen', '1');
if (!localStorage.getItem('user')) who.textContent = 'Signed out';
addEventListener('storage', (e) => { if (e.key === 'user' && !e.newValue) who.textContent = 'Signed out in another tab'; });
window.seen = [];
document.addEventListener('visibilitychange', () => { seen.push(document.visibilityState); vis.textContent = seen.join(','); });
new BroadcastChannel('shop').onmessage = () => { const t = document.createElement('div'); t.id = 'toast'; t.textContent = 'Added to basket'; document.body.append(t); setTimeout(() => t.remove(), 500); };
</script></body></html>`;
const HELP = `${head('Help')}<h1>Help</h1><p id="mode"></p><button id="closeme" onclick="window.close()">Close this window</button>
<button id="poke" onclick="new BroadcastChannel('shop').postMessage(1)">Poke the shop</button>
<script>mode.textContent = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';</script></body></html>`;
const RECEIPT = `${head('Receipt')}<h1>Receipt 1042</h1><button id="closeme" onclick="window.close()">Close this window</button></body></html>`;
const AUTO = `${head('Offers')}<h1>Offers</h1><script>window.open('/receipt');</script></body></html>`;
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  // /slow: a site that takes its time to answer. The browser shows the new tab at once, empty.
  if (p === '/slow') { setTimeout(() => res.end(`${head('Terms')}<h1>Terms</h1></body></html>`), 1800); return; }
  res.end(p === '/help' ? HELP : p === '/receipt' ? RECEIPT : p === '/auto' ? AUTO : SHOP);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const J = (x) => JSON.stringify(x);

console.log(`several tabs in one session (${browserName}); results in ${tmp}`);
{
  const s = await startLocal({ url: `${base}/`, outDir: path.join(tmp, 'main'), device: 'desktop', browser: browserName });
  let seq = 0;
  const run = (c) => s.execute({ ...c, seq: ++seq });
  const T = (r) => r.tabs || {};
  const fronts = (r) => (T(r).list || []).map((d) => `${d.tab}${d.front ? '*' : ''}:${new URL(d.address).pathname}`).join(' ');
  try {
    let r = await run({ action: 'observe' });
    check('with one tab open a result says nothing of tabs', r.ok && !r.tabs, J(r.tabs || r.error));

    r = await run({ action: 'click', selector: '#help' });
    check('a link with target="_blank": the new tab is in front, as a person sees it, and the result says so', r.ok && fronts(r) === '1:/ 2*:/help' && r.title === 'Help' && r.url === `${base}/help` && /^2 tabs open; in front: tab 2 "Help" \(.*\/help\); behind: tab 1 "Shop"/.test(T(r).line) && (T(r).did || []).some((d) => /a new tab opened \(tab 2\) and is in front now, as a person sees it; tab 1 is behind it and was told that it is hidden\. "tab 1" goes back to it, "tab close" closes this one/.test(d)), J(r.tabs || r.error));
    check('...the picture and the layout check are of the tab in front', r.ok && r.files.includes('shot.jpg') && !/Sign out/.test(J(r.layout || {})), J(r.files));

    await run({ action: 'colors', value: 'dark' });
    r = await run({ action: 'tabs' });
    check('tabs: the list, and no picture', r.ok && fronts(r) === '1:/ 2*:/help' && !r.files.length && T(r).list[1].openedBy === 'the page', J(r.tabs || r.error));

    r = await run({ action: 'tab', value: '1' });
    const seen1 = await s.page().evaluate(() => window.seen);
    check('tab 1: back in front; the page there was told hidden when it went behind, and visible now', r.ok && fronts(r) === '1*:/ 2:/help' && r.title === 'Shop' && J(seen1) === J(['hidden', 'visible']) && (T(r).did || []).some((d) => /tab 1 is in front now; tab 2 is behind it and was told that it is hidden/.test(d)), J([r.tabs || r.error, seen1]));
    check('...a condition set in one tab holds in the other (dark colours)', r.ok && await s.page().evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches), r.conditions?.line);
    await run({ action: 'colors', value: 'light' });

    r = await run({ action: 'tab', value: 'new' });
    const user3 = await s.page().evaluate(() => localStorage.getItem('user'));
    check('tab new: the person opens another tab on the same address, with the same stored data', r.ok && fronts(r) === '1:/ 2:/help 3*:/' && user3 === 'Ada' && T(r).list[2].openedBy === 'the session' && (T(r).did || []).some((d) => /the person opened another tab \(tab 3\) and went to the same address/.test(d)), J([r.tabs || r.error, user3]));
    r = await run({ action: 'click', selector: '#out' });
    r = await run({ action: 'tab', value: '1' });
    const who1 = await s.page().evaluate(() => document.getElementById('who').textContent);
    check('signed out in tab 3: tab 1 heard it (the tabs are one browser)', r.ok && who1 === 'Signed out in another tab', who1);

    r = await run({ action: 'tab', value: 'close', tab: 3 });
    check('tab close 3: a tab behind is closed, the one in front stays', r.ok && fronts(r) === '1*:/ 2:/help' && (T(r).did || []).includes('tab 3 was closed'), J(r.tabs || r.error));

    r = await run({ action: 'click', selector: '#receipt' });
    check('window.open() in a click: followed in the same way', r.ok && fronts(r) === '1:/ 2:/help 4*:/receipt' && r.title === 'Receipt', J(r.tabs || r.error));
    r = await run({ action: 'click', selector: '#closeme' });
    check('a tab that closes itself: said, and the tab that opened it is in front again', r.ok && fronts(r) === '1*:/ 2:/help' && r.title === 'Shop' && (T(r).did || []).some((d) => /tab 4 was closed by the page; tab 1 is in front again/.test(d)), J([r.ok, r.error, r.title, r.tabs]));

    r = await run({ action: 'click', selector: '#flash', waitMs: 900 });
    check('a tab that opens and closes again by itself is said, and nothing else changes', r.ok && fronts(r) === '1*:/ 2:/help' && (T(r).did || []).some((d) => /a new tab opened from tab 1 and closed again by itself/.test(d)), J(r.tabs || r.error));

    // What came and went in the tab behind is not what the person saw.
    r = await run({ action: 'tab', value: '2' });
    r = await run({ action: 'click', selector: '#poke', waitMs: 1200 });
    check('a toast in the tab behind is not reported as seen, only counted', r.ok && !/Added to basket/.test(J(r.between || {})) && /1 thing came and went in a tab that is behind/.test(T(r).behind || ''), J([r.between, r.tabs]));

    r = await run({ action: 'tab', value: 'close' });
    check('tab close: the tab in front is closed and the one that opened it comes forward', r.ok && fronts(r) === '1*:/' && /^1 tab open: tab 1 "Shop"/.test(T(r).line) && (T(r).did || []).some((d) => /tab 2 was closed; tab 1 is in front/.test(d)), J(r.tabs || r.error));
    r = await run({ action: 'tab', value: 'close' });
    check('the last tab is not closed, in words', r.ok === false && /The last tab stays open/.test(r.error), r.error);
    r = await run({ action: 'tab', value: 'new', url: 'file:///etc/hostname' });
    check('tab new with a file of the machine is refused, and no tab is opened', r.ok === false && /a file outside what was sent with the session/.test(r.error) && T(r).open === 1, J([r.error, r.tabs]));
    r = await run({ action: 'tab', value: '7' });
    check('a tab that is not there is refused with the ones that are', r.ok === false && /There is no tab 7\. Open: 1\./.test(r.error), r.error);

    // Found by the weekly check on a public page that answered slowly: the session hears of a new tab only when its
    // page begins to arrive, so the click's result showed the old page and said nothing of the tab.
    r = await run({ action: 'goto', url: `${base}/` });
    r = await run({ action: 'click', selector: '#slow' });
    check('a new tab whose page is slow to answer is waited for: the click that opened it shows it, not the old page', r.ok && r.title === 'Terms' && T(r).open === 2 && (T(r).did || []).some((d) => /a new tab opened \(tab \d+\) and is in front now/.test(d)) && !(T(r).did || []).some((d) => /Safari only lets/.test(d)), J([r.ok, r.error, r.title, r.tabs]));
    r = await run({ action: 'tab', value: 'close' });
    const k0 = Date.now();
    r = await run({ action: 'click', selector: '#kept' });
    check('...and a link whose tap the page keeps for itself is not waited for', r.ok && r.title === 'Shop' && Date.now() - k0 < 4000 && !(T(r).did || []).length, J([r.ok, r.error, r.title, Date.now() - k0, r.tabs]));

    r = await run({ action: 'goto', url: `${base}/auto` });
    check('a pop-up opened without a tap or click is what a browser blocks: closed, and reported', r.ok && r.title === 'Offers' && T(r).open === 1 && (T(r).did || []).some((d) => /the page tried to open a new tab \(.*\/receipt\) from tab 1 without a tap or click: browsers block such a pop-up/.test(d)), J(r.tabs || r.error));

    await run({ action: 'goto', url: `${base}/` });
    await run({ action: 'click', selector: '#help' });
    r = await run({ action: 'device', name: 'laptop' });
    check('a new device is a new browser window: the other tab is gone, and the result says so', r.ok && T(r).open === 1 && (T(r).did || []).some((d) => /the other tab was closed with the old browser window; this is tab 1 again/.test(d)), J(r.tabs || r.error));
    for (let i = 0; i < 7; i++) r = await run({ action: 'tab', value: 'new', shot: false });
    const eight = T(r).open;
    r = await run({ action: 'tab', value: 'new' });
    check('a session keeps at most 8 tabs open', eight === 8 && r.ok === false && /at most 8 tabs/.test(r.error), J([eight, r.error]));
  } finally { await s.close(); }
}
{
  // On an iPhone, a window opened seconds after the tap is at risk.
  const s = await startLocal({ url: `${base}/`, outDir: path.join(tmp, 'phone'), device: 'mobile', browser: browserName });
  let seq = 0;
  const run = (c) => s.execute({ ...c, seq: ++seq });
  try {
    let r = await run({ action: 'tap', selector: '#late' });
    check('a window that opens later than the tap is not there yet', r.ok && !r.tabs, J(r.tabs || r.error));
    r = await run({ action: 'wait', ms: 3000 });
    check('...it comes during the wait (within the five seconds a browser allows) and is followed; on an iPhone the result warns that Safari may block it', r.ok && r.title === 'Receipt' && (r.tabs?.did || []).some((d) => /a new tab opened \(tab 2\) and is in front now/.test(d)) && (r.tabs?.did || []).some((d) => /the tab opened about \d\.\d s after the tap: Safari only lets a page open a window while the tap is being handled/.test(d)), J(r.tabs || r.error));
  } finally { await s.close(); }
}

{
  // Found on Windows: Edge opens its Downloads panel as a page of its own (edge://downloads-hub) when a file arrives;
  // the session took it for a new tab, went to it, and the next steps clicked into nothing. (The Windows checks with
  // real Edge show the whole of it; this is the rule by itself.)
  const tabs = new Tabs();
  const context = { pages: () => [], on() {} };
  const fake = (url) => ({ url: () => url, on() {}, isClosed: () => false });
  tabs.watch(context);
  const panel = tabs.add(fake('edge://downloads-hub/'), context);
  const real = tabs.add(fake('https://example.org/'), context);
  const late = fake('about:blank');
  const t = tabs.add(late, context);
  late.url = () => 'edge://downloads-hub/';
  if (ownPage(late.url())) tabs.drop(t);
  const news = tabs.take();
  check("a page of the browser itself (Edge's Downloads panel, edge://downloads-hub) is no tab: not counted and no news of it, also when its address is known only later", panel === null && real && tabs.list.length === 1 && tabs.list[0] === real && news.length === 1 && news[0].t === real && ownPage('chrome://version') && ownPage('devtools://devtools/x') && !ownPage('about:blank') && !ownPage('https://edge.example/') && !ownPage('chrome-error://chromewebdata/'), J([panel, tabs.list.length, news.length]));
}

server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
