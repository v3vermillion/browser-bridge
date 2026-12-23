#!/usr/bin/env node
// Self-test for what a finger does beyond tap and swipe (gestures.mjs, docs/gestures.md), against local pages.
// No network.
//
//   - long press: Android sends the page a "contextmenu" event and an iPhone sends none (a menu that waits for it
//     never opens there, and the result says so); a long hold is not a click; a word is selected where it may be;
//     the page's own long-press timer runs
//   - pinch: the page sees two fingers; the browser zooms and the picture shows the enlarged part; a viewport
//     that forbids zoom is obeyed on Android and ignored on an iPhone; touch-action and a page that takes the
//     fingers for itself (a map) stop the browser's zoom
//   - pull: the browser reloads; "overscroll-behavior" and a page that cancels the touches switch that off; a
//     page with its own refresh that leaves the browser's on gets two refreshes, and that is said; not at the top
//   - drag: a finger moved from one place to another, seen by the page as touches
//   - back: Android closes the keyboard first, then a modal dialog or popover; an iPhone does neither; a sheet
//     tied to history is closed by back; one that is not loses the page, or leaves the site; said in words
//   - without a touch screen the finger gestures are refused in words, and back still works
//
//   node selftest-gestures.mjs
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-gestures-test-'));
const browserName = process.env.BROWSER || 'chromium';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1200)})` : ''}`); if (!cond) failures++; };

const head = (title, viewport = 'width=device-width, initial-scale=1', style = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="${viewport}"><title>${title}</title>
<style>body{font:16px Arial,sans-serif;margin:12px;color:#111;background:#fff} button,a.b{font:16px Arial;min-height:44px;padding:8px 14px;display:inline-block} .tall{height:1600px}
.sheet{position:fixed;left:0;right:0;bottom:0;height:60%;background:#eef;border-top:2px solid #336;padding:16px} ${style}</style></head><body>
<script>window.log=[];const note=(t)=>{log.push(t);const o=document.getElementById('out');if(o)o.textContent=log.join(' | ')};</script>`;
let loads = 0, feeds = 0;
const PAGES = {
  '/': () => `${head('Shop')}<h1>Shop</h1>
<p><a id="link" class="b" href="/second">Blue kettle</a></p>
<p id="words">Delivered tomorrow before noon.</p>
<p><span id="fixed" style="user-select:none;-webkit-user-select:none">Cannot be selected.</span></p>
<p><img id="pic" alt="A kettle" width="120" height="80" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='80'%3E%3Crect width='120' height='80' fill='%2336c'/%3E%3C/svg%3E"></p>
<div id="item" style="padding:16px;background:#ffd">Hold me for the menu</div>
<div id="own" style="padding:16px;background:#dfd;margin-top:8px;user-select:none;-webkit-user-select:none">Hold me (own timer)</div>
<p id="out" aria-live="polite"></p><div class="tall"></div>
<script>
document.getElementById('item').addEventListener('contextmenu', (e) => { e.preventDefault(); note('menu opened'); });
let t; const own = document.getElementById('own');
own.addEventListener('touchstart', () => { t = setTimeout(() => note('own long press'), 500); });
own.addEventListener('touchend', () => { clearTimeout(t); note('finger lifted'); }); own.addEventListener('touchcancel', () => { clearTimeout(t); note('touch cancelled'); });
addEventListener('click', (e) => note('click on ' + (e.target.id || e.target.tagName)));
document.addEventListener('selectionchange', () => { if (String(getSelection())) window.picked = String(getSelection()); });
</script></body></html>`,
  '/second': () => `${head('Kettle')}<h1>Blue kettle</h1><p><a id="home" class="b" href="/">Back to the shop</a></p></body></html>`,
  '/nozoom': () => `${head('No zoom', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')}<h1>Prices</h1><p style="font-size:11px">Small print that people may want to enlarge.</p><div class="tall"></div></body></html>`,
  '/map': () => `${head('Map')}<div id="map" style="height:640px;background:#cde;touch-action:none">a map</div><p id="out"></p>
<script>document.getElementById('map').addEventListener('touchmove', (e) => { if (e.touches.length === 2) note('map saw two fingers'); });</script></body></html>`,
  '/pan': () => `${head('List')}<div id="pan" style="height:640px;background:#edc;touch-action:pan-y">a list that only scrolls</div></body></html>`,
  '/taken': () => `${head('Own zoom')}<div id="taken" style="height:640px;background:#dce">takes two fingers</div><p id="out"></p>
<script>document.getElementById('taken').addEventListener('touchmove', (e) => { if (e.touches.length === 2) { e.preventDefault(); note('page zoomed its own way'); } }, { passive: false });</script></body></html>`,
  '/feed': () => { loads++; return `${head('Feed')}<h1>Feed</h1><p id="n">loaded ${loads} time${loads === 1 ? '' : 's'}</p><div class="tall"></div></body></html>`; },
  '/feed-contain': () => { loads++; return `${head('Feed', undefined, 'html{overscroll-behavior-y:contain}')}<h1>Feed (contained)</h1><p id="n">loaded ${loads} times</p><div class="tall"></div></body></html>`; },
  '/feed-own': () => { loads++; return `${head('Feed', undefined, 'html{overscroll-behavior-y:contain}')}<h1>Feed with its own refresh</h1><p id="n">loaded ${loads} times</p><p id="out"></p><div class="tall"></div>
<script>let y0=null;addEventListener('touchstart',(e)=>{y0=scrollY===0?e.touches[0].clientY:null});addEventListener('touchend',async(e)=>{if(y0!==null&&e.changedTouches[0].clientY-y0>120){const r=await fetch('/api/feed');note('refreshed: '+await r.text())}});</script></body></html>`; },
  '/feed-polls': () => { loads++; return `${head('Ticker')}<h1>A page that asks its server all the time</h1><p id="n">loaded ${loads} times</p><p id="out"></p><div class="tall"></div>
<script>setInterval(() => fetch('/api/tick').catch(() => {}), 150);</script></body></html>`; },
  '/feed-both': () => { loads++; return `${head('Feed')}<h1>Feed with its own refresh, and the browser's left on</h1><p id="n">loaded ${loads} times</p><p id="out"></p><div class="tall"></div>
<script>let y0=null;addEventListener('touchstart',(e)=>{y0=scrollY===0?e.touches[0].clientY:null});addEventListener('touchend',async(e)=>{if(y0!==null&&e.changedTouches[0].clientY-y0>120){const r=await fetch('/api/feed');note('refreshed: '+await r.text())}});</script></body></html>`; },
  '/feed-takes': () => { loads++; return `${head('Feed')}<h1>Feed that takes the pull</h1><p id="n">loaded ${loads} times</p><p id="out"></p><div class="tall"></div>
<script>addEventListener('touchmove',(e)=>{if(scrollY===0){e.preventDefault();note('pulling')}},{passive:false});</script></body></html>`; },
  '/sort': () => `${head('Sort')}<h1>Order</h1><div id="knob" style="position:absolute;left:20px;top:120px;width:60px;height:60px;background:#36c;touch-action:none"></div><p id="out" style="margin-top:300px"></p>
<script>const k=document.getElementById('knob');let on=null;k.addEventListener('touchstart',(e)=>{on=[e.touches[0].clientX-k.offsetLeft,e.touches[0].clientY-k.offsetTop];note('down')});
addEventListener('touchmove',(e)=>{if(on){k.style.left=(e.touches[0].clientX-on[0])+'px';k.style.top=(e.touches[0].clientY-on[1])+'px'}});addEventListener('touchend',()=>{if(on){on=null;note('dropped at '+k.offsetLeft+','+k.offsetTop)}});
k.addEventListener('mousedown',(e)=>{on=[e.clientX-k.offsetLeft,e.clientY-k.offsetTop]});addEventListener('mousemove',(e)=>{if(on){k.style.left=(e.clientX-on[0])+'px';k.style.top=(e.clientY-on[1])+'px'}});addEventListener('mouseup',()=>{if(on){on=null;note('mouse dropped at '+k.offsetLeft+','+k.offsetTop)}});</script></body></html>`,
  '/sheets': () => `${head('Basket')}<h1>Basket</h1><label for="note">Note</label><input id="note" style="font:16px Arial;min-height:44px;width:90%">
<p><button id="open-dialog" onclick="document.getElementById('dlg').showModal()">Remove item</button>
<button id="open-pop" popovertarget="pop">Options</button>
<button id="open-tied" onclick="openTied()">Filters (tied to back)</button>
<button id="open-loose" onclick="document.getElementById('loose').hidden=false">Add item (not tied)</button>
<button id="open-stubborn" onclick="document.getElementById('stubborn').showModal()">Terms</button></p>
<dialog id="dlg" aria-label="Remove this item?"><p>Remove this item?</p><button onclick="this.closest('dialog').close()">Cancel</button></dialog>
<dialog id="stubborn" aria-label="Accept the terms"><p>You must accept.</p></dialog>
<div id="pop" popover><p>Sort by price</p></div>
<div id="tied" class="sheet" role="dialog" aria-label="Filters" hidden><h2>Filters</h2></div>
<div id="loose" class="sheet add-sheet" hidden><h2>Add item</h2><input aria-label="Item name" value="half typed"></div>
<script>function openTied(){document.getElementById('tied').hidden=false;history.pushState({sheet:1},'','#filters')}
addEventListener('popstate',()=>{document.getElementById('tied').hidden=true});
document.getElementById('stubborn').addEventListener('cancel',(e)=>e.preventDefault());</script></body></html>`,
};
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/api/tick') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('tick'); }
  if (p === '/api/feed') { feeds++; res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(`fresh ${feeds}`); }
  const page = PAGES[p];
  res.writeHead(page ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(page ? page() : 'not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let s, seq = 0, n = 0;
const openAt = async (name, overrides = {}) => { s = await startLocal({ url: `${base}/`, outDir: path.join(tmp, `${name}-${++n}`), device: 'android', browser: browserName, ...overrides }); seq = 0; };
const run = (c) => s.execute({ ...c, seq: ++seq });
const said = () => s.page().evaluate(() => window.log || []);
const go = async (p) => { const r = await run({ action: 'goto', url: `${base}${p}` }); if (!r.ok) throw new Error(r.error); return r; };

console.log(`gestures (${browserName}); results in ${tmp}`);

// ---------------------------------------------------------------- Android
await openAt('android');
try {
  let r = await run({ action: 'longpress', selector: '#item' });
  check('Android, long press: the page gets a "contextmenu" event and opens its own menu; no click follows', r.ok && (await said()).join() === 'menu opened' && r.gesture.contextmenu === 'taken by the page' && /the page took the long press for itself/.test(r.gesture.line), JSON.stringify([await said(), r.gesture || r.error]));
  await s.page().evaluate(() => { window.log.length = 0; });
  r = await run({ action: 'longpress', selector: '#link' });
  check('...on a link: the link is not followed, the touch is cancelled as the browser\'s menu takes over, and the result says what Chrome would show', r.ok && new URL(s.page().url()).pathname === '/' && !(await said()).some((x) => /click/.test(x)) && r.gesture.on === 'link' && /Chrome's menu for the link/.test(r.gesture.phoneShows) && /cancelled/.test(r.gesture.touchEnded) && r.gesture.notes.some((x) => /Not drawn in the picture/.test(x)), JSON.stringify([s.page().url(), await said(), r.gesture || r.error]));
  r = await run({ action: 'longpress', selector: '#words' });
  check('...on words: the word under the finger is selected, as on a phone', r.ok && r.gesture.on === 'words' && !!r.gesture.selected && (await s.page().evaluate(() => window.picked)) === r.gesture.selected && /selected/.test(r.gesture.phoneShows), JSON.stringify(r.gesture || r.error));
  r = await run({ action: 'longpress', selector: '#fixed' });
  check('...on words that cannot be selected: nothing, and why', r.ok && !r.gesture.selected && /cannot be selected \(user-select: none\)/.test(r.gesture.phoneShows), JSON.stringify(r.gesture || r.error));
  await s.page().evaluate(() => { window.log.length = 0; });
  r = await run({ action: 'longpress', selector: '#own', hold: 800 });
  check('...the page\'s own long-press timer runs while the finger is held, and lifting is not a click', r.ok && (await said()).join(' | ') === 'own long press | finger lifted' && r.gesture.heldMs === 800, JSON.stringify([await said(), r.gesture || r.error]));

  // pinch
  r = await run({ action: 'pinch', direction: 'out', selector: '#pic' });
  const vv = await s.page().evaluate(() => ({ s: visualViewport.scale, left: visualViewport.offsetLeft, top: visualViewport.offsetTop }));
  check('pinch out: the browser zooms the page to 200%, around the fingers, and says what part the picture shows', r.ok && r.gesture.zoomed && Math.abs(vv.s - 2) < 0.05 && r.gesture.scale[1] === 2 && /zoomed the page from 100% to 200%/.test(r.gesture.line) && r.files.includes('shot.jpg'), JSON.stringify([vv, r.gesture || r.error, r.files]));
  r = await run({ action: 'pinch', direction: 'in' });
  check('pinch in brings it back; at its smallest a further pinch says so', r.ok && r.gesture.scale[1] === 1 && /already at its smallest/.test((await run({ action: 'pinch', direction: 'in' })).gesture.line), JSON.stringify(r.gesture || r.error));
  await go('/nozoom');
  r = await run({ action: 'pinch', direction: 'out' });
  check('a viewport that forbids zoom: Chrome on Android obeys it, the page stays at 100%, and the result says what that costs people', r.ok && !r.gesture.zoomed && r.gesture.scale[1] === 1 && /viewport says user-scalable=no, and Chrome on Android obeys that/.test(r.gesture.line) && r.gesture.notes.some((x) => /WCAG 1\.4\.4/.test(x)), JSON.stringify(r.gesture || r.error));
  await go('/map');
  r = await run({ action: 'pinch', direction: 'out', selector: '#map' });
  check('touch-action: none (a map): the page sees the two fingers and the browser does not zoom', r.ok && !r.gesture.zoomed && r.gesture.fingersSeenByPage === 2 && (await said()).includes('map saw two fingers') && /touch-action: none, which switches pinch-zoom off/.test(r.gesture.line), JSON.stringify([await said(), r.gesture || r.error]));
  await go('/pan');
  r = await run({ action: 'pinch', direction: 'out', selector: '#pan' });
  check('touch-action: pan-y switches pinch-zoom off too, and the result names the element', r.ok && !r.gesture.zoomed && /<div id="pan"> has touch-action: pan-y/.test(r.gesture.line), JSON.stringify(r.gesture || r.error));
  await go('/taken');
  r = await run({ action: 'pinch', direction: 'out', selector: '#taken' });
  check('a page that takes the two fingers for itself: no browser zoom, said so', r.ok && !r.gesture.zoomed && r.gesture.pageTookIt && /took the two fingers for itself/.test(r.gesture.line) && (await said()).includes('page zoomed its own way'), JSON.stringify([await said(), r.gesture || r.error]));

  // pull
  loads = 0;
  await go('/feed');
  r = await run({ action: 'pull' });
  check('pull down at the top: the browser reloads the page, named as a stand-in', r.ok && r.gesture.reloaded && loads === 2 && /Chrome reloads the page \(shown by reloading it/.test(r.gesture.line) && !/the page (asked|loaded)/.test(r.gesture.line) && !r.gesture.notes.some((x) => /two refreshes/.test(x)) && (await s.page().textContent('#n')) === 'loaded 2 times', JSON.stringify([loads, r.gesture || r.error]));
  await run({ action: 'scroll', dy: 600 });
  r = await run({ action: 'pull' });
  check('not at the top: the pull scrolls, and nothing reloads', r.ok && r.gesture.atTop === false && loads === 2 && /so the pull scrolled it/.test(r.gesture.line), JSON.stringify([loads, r.gesture || r.error]));
  loads = 0; await go('/feed-contain');
  r = await run({ action: 'pull' });
  check('overscroll-behavior-y: contain switches Chrome\'s refresh off: nothing happens, and the result says that nothing refreshes this page', r.ok && !r.gesture.reloaded && loads === 1 && /overscroll-behavior-y: contain on <html> switches Chrome's pull-to-refresh off/.test(r.gesture.line) && r.gesture.notes.some((x) => /Nothing happens on a pull/.test(x)), JSON.stringify([loads, r.gesture || r.error]));
  loads = 0; feeds = 0; await go('/feed-own');
  r = await run({ action: 'pull' });
  check('a page with its own refresh (and the browser\'s switched off): it fetches once, nothing reloads', r.ok && !r.gesture.reloaded && feeds === 1 && loads === 1 && /the page asked its server for something \(1 request\)/.test(r.gesture.line) && (await said()).join() === 'refreshed: fresh 1', JSON.stringify([feeds, loads, await said().catch(() => 0), r.gesture || r.error]));
  loads = 0; feeds = 0; await go('/feed-both');
  r = await run({ action: 'pull' });
  check('its own refresh with the browser\'s left on: two refreshes for one pull, and that is said', r.ok && r.gesture.reloaded && feeds === 1 && loads === 2 && r.gesture.notes.some((x) => /two refreshes for one pull/.test(x)), JSON.stringify([feeds, loads, r.gesture || r.error]));
  loads = 0; await go('/feed-polls');
  r = await run({ action: 'pull' });
  check('a page that asks its server all the time anyway is not taken for one that refreshes on the pull', r.ok && r.gesture.reloaded && /it also does so with no finger on it/.test(r.gesture.line) && !r.gesture.notes.some((x) => /two refreshes/.test(x)), JSON.stringify([loads, r.gesture || r.error]));
  loads = 0; await go('/feed-takes');
  r = await run({ action: 'pull' });
  check('a page that cancels the touch moves keeps the browser\'s refresh from starting', r.ok && !r.gesture.reloaded && loads === 1 && /the page cancels the touch moves/.test(r.gesture.line), JSON.stringify([loads, r.gesture || r.error]));

  // drag
  await go('/sort');
  r = await run({ action: 'drag', from: { selector: '#knob' }, to: { x: 250, y: 400 } });
  const drop = (await said()).pop() || '';
  const [dx, dy] = (/dropped at (\d+),(\d+)/.exec(drop) || [0, 0, 0]).slice(1).map(Number);
  check('drag: a finger put down on the square, moved and lifted; the page followed it with its touch handlers', r.ok && r.gesture.with === 'a finger (touch events)' && /^dropped at/.test(drop) && Math.abs(dx - 220) < 12 && Math.abs(dy - 370) < 12, JSON.stringify([await said(), r.gesture || r.error]));
  r = await run({ action: 'drag', from: { selector: '#knob' } });
  check('drag without an end says what it needs', r.ok === false && /drag needs where to put the finger down and where to lift it/.test(r.error), r.error);

  // back
  await go('/sheets');
  await run({ action: 'tap', selector: '#note' });
  r = await run({ action: 'back' });
  check('Android back with the keyboard up: it closes the keyboard and nothing else', r.ok && r.gesture.did === 'closed the keyboard' && new URL(s.page().url()).pathname === '/sheets' && !r.keyboard?.shown && /back closed the on-screen keyboard/.test(r.gesture.line), JSON.stringify([r.gesture || r.error, r.keyboard]));
  await run({ action: 'tap', selector: '#open-dialog' });
  r = await run({ action: 'back' });
  check('...with a modal dialog open: it closes the dialog, and the page stays', r.ok && r.gesture.did === 'closed it' && !(await s.page().evaluate(() => document.getElementById('dlg').open)) && new URL(s.page().url()).pathname === '/sheets' && /closed the modal dialog "Remove this item\?"/.test(r.gesture.line) && r.gesture.wasOpen.length === 1 && r.gesture.open.length === 0, JSON.stringify(r.gesture || r.error));
  await run({ action: 'tap', selector: '#open-pop' });
  r = await run({ action: 'back' });
  check('...with a popover open: it closes the popover', r.ok && r.gesture.did === 'closed it' && /closed the popover/.test(r.gesture.line) && !(await s.page().evaluate(() => document.getElementById('pop').matches(':popover-open'))), JSON.stringify(r.gesture || r.error));
  await run({ action: 'tap', selector: '#open-stubborn' });
  r = await run({ action: 'back' });
  check('...a dialog that refuses to close says so, and stays', r.ok && r.gesture.did === 'refused' && /the page refused/.test(r.gesture.line) && (await s.page().evaluate(() => document.getElementById('stubborn').open)), JSON.stringify(r.gesture || r.error));
  await s.page().evaluate(() => document.getElementById('stubborn').close());
  await run({ action: 'tap', selector: '#open-tied' });
  r = await run({ action: 'back' });
  check('a sheet the page ties to history: back closes it and the page stays', r.ok && r.gesture.did === 'closed it' && (await s.page().evaluate(() => document.getElementById('tied').hidden)) && /back closed the dialog "Filters" and the page stayed .*the page ties it to the back button/.test(r.gesture.line), JSON.stringify(r.gesture || r.error));
  await run({ action: 'tap', selector: '#open-loose' });
  r = await run({ action: 'back' });
  check('a sheet that is not tied to back: back leaves the page while it is open, and the result says what the person loses', r.ok && r.gesture.did === 'went to the page before' && new URL(s.page().url()).pathname === '/sort' && /back left the page \(\/sheets\) for the one before \(\/sort\) while what looks like an open sheet or overlay "Add item" was open: it is not tied to the back button/.test(r.gesture.line) && r.gesture.notes.some((x) => /may be gone/.test(x)), JSON.stringify(r.gesture || r.error));
  r = await run({ action: 'back' });
  check('back with nothing open goes to the page before, in words', r.ok && r.gesture.did === 'went to the page before' && /back went to the page before: \/feed-takes/.test(r.gesture.line), JSON.stringify(r.gesture || r.error));
  r = await run({ action: 'edgeswipe' });
  check('edgeswipe on Android is the back gesture', r.ok && /^Android's back button \(or back gesture\)/.test(r.gesture.line), JSON.stringify(r.gesture || r.error));
} finally { await s.close(); }

// A sheet open on the first page of a tab: back leaves the site.
await openAt('first-page', { url: `${base}/sheets` });
try {
  await run({ action: 'tap', selector: '#open-loose' });
  const r = await run({ action: 'back' });
  check('a sheet open on the first page of the tab: back leaves the site, and the result says so and what would tie it to back', r.ok && r.gesture.did === 'left the site' && new URL(s.page().url()).pathname === '/sheets' && /nothing to go back to in this tab, so on a phone back now leaves the site .*while what looks like an open sheet or overlay "Add item" is open/.test(r.gesture.line) && r.gesture.notes.some((x) => /history\.pushState/.test(x)), JSON.stringify(r.gesture || r.error));
} finally { await s.close(); }

// ---------------------------------------------------------------- iPhone
await openAt('iphone', { device: 'mobile' });
try {
  let r = await run({ action: 'longpress', selector: '#item' });
  check('iPhone, long press: no "contextmenu" event is sent, the page\'s menu does not open, and the result says why', r.ok && (await said()).length === 0 && /lifted, with no click/.test(r.gesture.touchEnded) && r.gesture.contextmenu === 'not sent (an iPhone sends none)' && r.gesture.notes.some((x) => /listens for the "contextmenu" event here \(1 listener\)\. An iPhone sends none/.test(x)), JSON.stringify([await said(), r.gesture || r.error]));
  r = await run({ action: 'longpress', selector: '#link' });
  check('...on a link: Safari\'s preview is named, the link is not followed', r.ok && new URL(s.page().url()).pathname === '/' && /Safari's preview of the link/.test(r.gesture.phoneShows), JSON.stringify(r.gesture || r.error));
  await go('/nozoom');
  r = await run({ action: 'pinch', direction: 'out' });
  const scale = await s.page().evaluate(() => visualViewport.scale);
  check('a viewport that forbids zoom: Safari on an iPhone ignores it, so the zoom is shown, and the result says that Android would refuse', r.ok && r.gesture.zoomed && Math.abs(scale - 2) < 0.05 && r.gesture.notes.some((x) => /Safari on an iPhone ignores that and lets people zoom.*Chrome on Android would refuse/.test(x)), JSON.stringify([scale, r.gesture || r.error]));
  r = await run({ action: 'pinch', direction: 'reset' });
  check('pinch reset puts the page back', r.ok && r.gesture.scale[1] === 1, JSON.stringify(r.gesture || r.error));
  await go('/sheets');
  await run({ action: 'tap', selector: '#open-dialog' });
  r = await run({ action: 'edgeswipe' });
  check('iPhone: the swipe from the left edge goes back in history and does not close a dialog; said so', r.ok && r.gesture.did === 'went to the page before' && /^the swipe from the left edge: back left the page \(\/sheets\) for the one before \(\/nozoom\) while the modal dialog "Remove this item\?" was open/.test(r.gesture.line) && r.gesture.notes.some((x) => /An iPhone has no back button/.test(x)), JSON.stringify(r.gesture || r.error));
  loads = 0; await go('/feed-contain');
  r = await run({ action: 'pull' });
  check('iPhone, overscroll-behavior: the reload is shown and the result says that Safari could not be checked for it', r.ok && r.gesture.reloaded && r.gesture.notes.some((x) => /Whether Safari honours it could not be checked here/.test(x)), JSON.stringify(r.gesture || r.error));
} finally { await s.close(); }

// (What a pull and back say in an installed web app is checked in selftest-installed.mjs.)

// ---------------------------------------------------------------- no touch screen
await openAt('desktop', { device: 'desktop' });
try {
  let r = await run({ action: 'longpress', selector: '#item' });
  check('without a touch screen a long press is refused in words', r.ok === false && /this session's device has no touch screen/.test(r.error), r.error);
  r = await run({ action: 'pinch', direction: 'out' });
  check('...and a pinch, and a pull', r.ok === false && /no touch screen/.test(r.error) && /no touch screen/.test((await run({ action: 'pull' })).error), r.error);
  await go('/sort');
  r = await run({ action: 'drag', from: { selector: '#knob' }, to: { x: 400, y: 300 } });
  check('drag uses the mouse there, and says so', r.ok && r.gesture.with === 'the mouse' && /^mouse dropped at/.test((await said()).pop() || ''), JSON.stringify([await said(), r.gesture || r.error]));
  r = await run({ action: 'back' });
  check('back is the browser\'s back button there', r.ok && r.gesture.did === 'went to the page before' && /^the browser's back button: back went to the page before: \/$/.test(r.gesture.line), JSON.stringify(r.gesture || r.error));
} finally { await s.close(); }

server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
