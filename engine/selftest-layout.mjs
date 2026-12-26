#!/usr/bin/env node
// Self-test for the layout check (layout.mjs, docs/layout.md), against local pages whose faults are known in
// advance. No network.
//
//   found      a page with no phone layout, shown shrunk (sizes judged as shown); something wider than the screen; text cut off by its own box, by the box around it, in a field;
//              text shortened on purpose; text on top of text; tap targets under 44 px; text under 12 px; low
//              contrast; a button under the on-screen keyboard (where a mode says where the keyboard is)
//   not found  text kept for screen readers, a link inside a sentence, a small checkbox with a tall label, text
//              behind a dialog, a strip that scrolls sideways, a disabled button, a page with no faults
//   in a session  with every picture, repeated only when it changed; off with layout: false
//   in a batch    every screen of the page, each thing once
//   tour          every screenful of a page as its own picture, in one step, with the layout check of all of it
//   zoom x y w h  a part of the window at the device's full pixel density
//   until         a step that waits for the words it should lead to, and says so when they do not come
//
//   node selftest-layout.mjs     (BROWSER=webkit|firefox for another Linux browser; on Windows: real Edge;
//                                 LAYOUT_OS=windows elsewhere: the Windows path with a stand-in for Edge)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { checkLayout, inWords, sameFindings } from './layout.mjs';
import { startLocal } from './session.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const run0 = promisify(execFile);
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-layout-test-'));
const onWindows = process.platform === 'win32' || process.env.LAYOUT_OS === 'windows';
const browserName = process.env.BROWSER || (onWindows ? 'edge' : 'chromium');
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 900)})` : ''}`); if (!cond) failures++; };
const read = (p) => fs.readFile(p).catch(() => null);

const head = (title, css = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>
body{font:16px Arial,sans-serif;margin:16px;color:#111;background:#fff}${css}</style></head><body>`;
const PAGES = {
  '/': `${head('Layout faults', `
.clip{width:120px;white-space:nowrap;overflow:hidden;border:1px solid #999}
.ell{width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.box{height:20px;overflow:hidden;border:1px solid #999;width:200px}
.tiny{font-size:9px}.faint{color:#bbb}
.small{padding:0;font-size:12px;height:20px;border:1px solid #333;background:#eee}
.over{position:relative;height:30px}.over span{position:absolute;left:0;top:0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.ir{display:inline-block;width:16px;height:16px;overflow:hidden;text-indent:-99999px;background:#369}
.dialog{position:absolute;left:10px;top:520px;width:280px;background:#fff;border:1px solid #000;padding:10px;z-index:5}
.strip{display:flex;overflow-x:auto;width:250px}.strip span{flex:0 0 150px}`)}
<h1>Layout faults</h1>
<div class="clip" id="clipped">A long label that does not fit in its box</div>
<div class="ell" id="dots">Another long label that ends in dots</div>
<div class="box"><p id="inbox" style="margin:0">Line one of a text<br>line two that is cut<br>line three</p></div>
<p class="tiny" id="tiny">Tiny legal words nobody can read</p>
<p class="faint" id="faint">Faint grey words on white</p>
<button class="small" id="smallbtn">OK</button> <a href="#x" id="iconlink" style="display:inline-block;width:20px;height:20px">x</a> <button id="off" disabled style="color:#ccc;background:#eee;min-height:48px;min-width:60px">Not now</button>
<p>Read the <a href="#terms" id="inline">terms</a> in this sentence before going on.</p>
<div class="over"><span id="first">First words here</span><span id="second">Second words here</span></div>
<span class="sr" id="reader">Only for screen readers and far too long for one pixel</span>
<span class="ir" id="icon">Previous</span>
<label id="tall" style="display:block;padding:14px 0"><input type="checkbox" id="tick"> A checkbox with a tall label</label>
<input id="field" value="a value that is much too long for this narrow field to show" style="width:90px">
<div class="strip" id="strip"><span>One item</span><span>Two items</span><span>Three items</span></div>
<p id="covered" style="position:absolute;left:20px;top:530px;margin:0">Page text behind the dialog</p>
<p id="covered2" style="position:absolute;left:24px;top:534px;margin:0">More page text behind it</p>
<div class="dialog"><p id="dlg" style="margin:0">Dialog text over the page</p></div>
<p id="grad" style="background:linear-gradient(#000,#fff);color:#888;margin-top:90px">Text on a gradient</p>
</body></html>`,
  '/wide': `${head('Too wide')}<h1>Too wide</h1><div id="wide" style="width:900px;background:#eee;padding:8px 0">A block that is wider than a phone screen, so the page scrolls sideways <table style="width:880px"><tr><td>one</td><td>two</td><td id="cell">three</td></tr></table></div><p>Words that fit.</p></body></html>`,
  '/good': `${head('Nothing wrong')}<main><h1>Nothing wrong</h1><p>Plain words that fit on any screen.</p><button id="go" style="min-height:48px;min-width:48px;font-size:16px">Go on</button><p>See the <a href="#a">notes</a> in this sentence, as usual.</p><p><a id="more" href="/tall" style="display:inline-block;padding:14px 0;min-width:48px">More</a></p></main></body></html>`,
  '/tall': `${head('A long page')}<div id="bar" style="position:sticky;top:0;background:#fff"><button id="menu" style="height:20px;padding:0;font-size:12px">Menu</button></div><h1>A long page</h1><p>The top is fine.</p><p><a href="#one" id="pic1" style="display:inline-block"><img alt="First picture" width="30" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="></a></p><div style="height:300px"></div><p><a href="#two" id="pic2" style="display:inline-block"><img alt="First picture" width="30" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="></a></p><div style="height:1500px"></div><p id="deep" style="font-size:8px">Small print far down the page</p><div style="height:900px"></div><button id="last" style="height:18px;padding:0;font-size:12px">End</button></body></html>`,
  '/form': `${head('A form')}<h1>A form</h1><div style="height:420px"></div><label for="name" style="display:block">Name</label><input id="name" style="height:44px;width:200px;font-size:16px"><button id="send" style="display:block;margin-top:60px;min-height:48px;min-width:120px;font-size:16px">Send</button></body></html>`,
  '/desktop-only': `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Made for a desktop</title></head><body style="font:14px Arial,sans-serif;margin:16px;color:#111;background:#fff"><h1>Made for a desktop</h1><p id="body14">Words at 14 px, which is fine on a desk.</p><button id="wide" style="width:100px;height:40px;font-size:14px">Order</button><div style="position:absolute;left:700px;top:300px;width:200px;height:100px;background:#c00000"></div></body></html>`,
  '/component': `${head('A web component')}<h1>A web component</h1><basket-card></basket-card><iframe title="inner" srcdoc="<p style='font-size:8px'>inside a frame</p>" style="width:200px;height:80px;border:0"></iframe>
<script>customElements.define('basket-card', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<style>.fine{font-size:9px}.btn{height:20px;padding:0;font-size:12px}</style><p class="fine" id="fine">Small print inside a component</p><button class="btn" id="inner">Remove</button>'; } });</script></body></html>`,
  '/shop': `${head('A shop')}<h1>A shop</h1><p id="status">Nothing in the basket</p>
<button id="add" style="min-height:48px;min-width:120px;font-size:16px" onclick="document.getElementById('status').textContent='Saving';setTimeout(()=>{document.getElementById('status').textContent='Added to the basket'},2500)">Add</button>
<button id="never" style="min-height:48px;min-width:120px;font-size:16px" onclick="document.getElementById('status').textContent='Working on it'">Try</button></body></html>`,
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
  const w = inWords({ kind: 'tap-target', element: 'button#ok', text: 'OK', box: [10, 20, 30, 18], size: [30, 18], needs: 44, ref: 7 });
  check('an issue is one sentence: what, which element (with its number when it has one), how big, where', w === 'tap target 30x18 px, under 44: "OK" (button#ok, number 7) (at 10,20, 30x18 px)', w);
  const a = { issues: [{ kind: 'x', element: 'p', text: 't', box: [1, 2, 3, 4] }], counts: { x: 1 } };
  check('two looks that found the same are recognised as the same', sameFindings(a, JSON.parse(JSON.stringify(a))) && !sameFindings(a, { issues: [{ kind: 'x', element: 'p', text: 't', box: [1, 9, 3, 4] }], counts: { x: 1 } }) && !sameFindings(null, a));
}

// The colour of a few points of a picture (each given as a share of its width and height), read in a browser.
async function pixels(jpg, points) {
  const pw = await import('playwright');
  const b = await pw[browserName === 'edge' ? 'chromium' : browserName].launch();
  try {
    const p = await b.newPage();
    return await p.evaluate(async ({ data, points }) => {
      const img = new Image();
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = `data:image/jpeg;base64,${data}`; });
      const c = Object.assign(document.createElement('canvas'), { width: img.naturalWidth, height: img.naturalHeight });
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0);
      return points.map(([x, y]) => [...g.getImageData(Math.floor(x * (c.width - 1)), Math.floor(y * (c.height - 1)), 1, 1).data].slice(0, 3));
    }, { data: jpg.toString('base64'), points });
  } finally { await b.close(); }
}

// ---------------------------------------------------------------------------- sessions
const phone = onWindows ? null : { browser: browserName, device: 'mobile' };
const desk = onWindows ? { os: 'windows', browser: browserName, device: 'desktop' } : { browser: browserName, device: 'desktop' };
let seq = 0, s = null, out = null;
const openAt = async (name, url, extra = {}) => {
  out = path.join(tmp, name); seq = 0;
  s = await startLocal({ url, outDir: out, detail: 1, ...extra });
};
const run = async (c) => s.execute({ ...c, seq: ++seq });
const of = (r, kind) => (r.layout?.issues || []).filter((e) => e.kind === kind);
const has = (r, kind, id) => of(r, kind).some((e) => e.element.includes(`#${id}`));
const anywhere = (r, id) => (r.layout?.issues || []).some((e) => e.element.includes(`#${id}`));

console.log(`the layout check, in ${process.platform === 'win32' ? 'real Edge on Windows' : onWindows ? 'the Windows path with a stand-in for Edge' : browserName}; results in ${tmp}`);

if (phone) {
  await openAt('phone', `${base}/`, phone);
  try {
    let r = await run({ action: 'observe' });
    const lay = r.layout || {};
    check('a look at a phone-sized page comes with the layout check, in one line and one sentence per thing', r.ok && lay.found > 5 && /texts? cut off/.test(lay.line) && /tap targets? under 44 px/.test(lay.line) && lay.issues.every((e) => e.words && e.box.length === 4), JSON.stringify(lay).slice(0, 600));
    check('text cut off by its own box, by the box around it, and in a field', has(r, 'cut-off', 'clipped') && has(r, 'cut-off', 'inbox') && has(r, 'cut-off', 'field') && /144 px on the right|px on the right/.test(of(r, 'cut-off').find((e) => e.element.includes('#clipped')).words) && /at the bottom/.test(of(r, 'cut-off').find((e) => e.element.includes('#inbox')).words), JSON.stringify(of(r, 'cut-off')).slice(0, 700));
    check('text shortened on purpose ("…") is told apart from text that is cut off, with the full text', has(r, 'shortened', 'dots') && !has(r, 'cut-off', 'dots') && /in full: "Another long label that ends in dots"|ends in "…"/.test(of(r, 'shortened')[0].words), JSON.stringify(of(r, 'shortened')));
    check('text drawn on top of other text', of(r, 'overlap').some((e) => /#(first|second)/.test(e.element) && /#(first|second)/.test(e.with.element)), JSON.stringify(of(r, 'overlap')).slice(0, 500));
    check('...but not text behind a dialog that covers it, nor two texts that overlap behind it', !of(r, 'overlap').some((e) => /#(covered2?|dlg)/.test(e.element) || /#(covered2?|dlg)/.test(e.with.element)), JSON.stringify(of(r, 'overlap')).slice(0, 500));
    check('tap targets under 44 px, smallest first, with their size', has(r, 'tap-target', 'smallbtn') && has(r, 'tap-target', 'iconlink') && has(r, 'tap-target', 'field') && of(r, 'tap-target')[0].size.every((v) => v <= 21) && of(r, 'tap-target')[0].needs === 44, JSON.stringify(of(r, 'tap-target')).slice(0, 600));
    check('...but not a link inside a sentence (counted in a note), a checkbox whose label is tall, or a disabled button', !anywhere(r, 'inline') && !has(r, 'tap-target', 'tick') && !has(r, 'tap-target', 'tall') && !anywhere(r, 'off') && (lay.notes || []).some((n) => /1 link inside sentences is as small as the text/.test(n)), JSON.stringify({ t: of(r, 'tap-target').map((e) => e.element), n: lay.notes }));
    check('text under 12 px, with its size', has(r, 'small-text', 'tiny') && of(r, 'small-text')[0].size === 9 && /small text, 9 px/.test(of(r, 'small-text')[0].words), JSON.stringify(of(r, 'small-text')));
    check('text with low contrast, with the ratio, what is needed and both colours', has(r, 'low-contrast', 'faint') && of(r, 'low-contrast').find((e) => e.element.includes('#faint')).ratio < 2.2 && /needs 4\.5:1.*rgb\(187, 187, 187\) on rgb\(255, 255, 255\)/.test(of(r, 'low-contrast').find((e) => e.element.includes('#faint')).words), JSON.stringify(of(r, 'low-contrast')).slice(0, 500));
    check('...and text over a gradient is said to be unmeasured, not passed', !anywhere(r, 'grad') && (lay.notes || []).some((n) => /over a picture or gradient is not measured/.test(n)), JSON.stringify(lay.notes));
    check('an icon whose words are pushed out of sight on purpose (text-indent: -99999px) is not called cut off', !(lay.issues || []).some((e) => /span#icon\b/.test(e.element)), JSON.stringify((lay.issues || []).filter((e) => /span#icon\b/.test(e.element)).map((e) => e.words)));
    check('text kept only for screen readers and a strip that scrolls sideways are left alone', !anywhere(r, 'reader') && !anywhere(r, 'strip') && !(lay.issues || []).some((e) => /items?$/.test(e.text)), JSON.stringify((lay.issues || []).map((e) => e.element)));
    check('an element that has a number from "observe" is named by it', (lay.issues || []).some((e) => e.ref > 0 && /number \d+\)/.test(e.words)), JSON.stringify((lay.issues || []).map((e) => e.ref)));
    check('the result says what was looked at, what a notch or keyboard check would need, and how long it took', /on the screen now \(\d+x\d+ px\)/.test(lay.checked) && /44 px \(a touch screen\)/.test(lay.checked) && (lay.notes || []).some((n) => /no on-screen keyboard is up, so nothing is checked against one; these browsers draw no notch or home bar/.test(n)) && lay.ms >= 0 && lay.ms < 1500, JSON.stringify({ c: lay.checked, n: lay.notes, ms: lay.ms }));

    r = await run({ action: 'wait', ms: 50 });
    check('a step that finds what the look before it found says so in one line instead of repeating it', r.ok && r.layout?.sameAs === 1 && !r.layout.issues && /the same as in step 1/.test(r.layout.line) && r.layout.found === lay.found, JSON.stringify(r.layout).slice(0, 300));
    r = await run({ action: 'wait', ms: 50, shot: false });
    check('a step without a picture has no layout check', r.ok && r.layout === undefined, JSON.stringify(r.layout));
    const before = await s.page().evaluate(() => document.documentElement.outerHTML.length);
    await checkLayout(s.page(), { touch: true });
    check('the check does not change the page', before === await s.page().evaluate(() => document.documentElement.outerHTML.length));

    r = await run({ action: 'goto', url: `${base}/wide` });
    check('a page wider than the screen: how wide, and the outermost element that sticks out (not also the table and cells inside it)', r.ok && has(r, 'wider-than-screen', 'wide') && of(r, 'wider-than-screen')[0].beyond > 400 && r.layout.pageWidth > 900 && /reaches \d+ px past the right edge/.test(of(r, 'wider-than-screen')[0].words) && of(r, 'wider-than-screen').length === 1, JSON.stringify(r.layout).slice(0, 600));
    // Firefox has no phone mode in this tool: at a phone's size it lays such a page out at the screen's width
    // instead of shrinking it, so there is nothing to find there (the conditions stamp says the device is emulated).
    if (browserName !== 'firefox') {
      r = await run({ action: 'goto', url: `${base}/desktop-only` });
      const shrunk = of(r, 'shrunk')[0];
      check('a page with no phone layout: said first, with how wide it is laid out and how much it is shrunk', r.ok && !!shrunk && shrunk.layoutWidth >= 900 && shrunk.percent > 30 && shrunk.percent < 50 && r.layout.issues[0].kind === 'shrunk' && /^no phone layout \(the page is shown at \d+% of its size\)/.test(r.layout.line) && /laid out 98\d px wide and shown at \d+% to fit a \d+ px screen/.test(shrunk.words), JSON.stringify(r.layout).slice(0, 600));
      check('...and sizes are judged as they are shown: 14 px text is under 12 px there, and a 100x40 button is under 44', has(r, 'small-text', 'body14') && of(r, 'small-text').find((e) => e.element.includes('#body14')).shown < 7 && /px as shown \(14 px in the page\)/.test(of(r, 'small-text').find((e) => e.element.includes('#body14')).words) && has(r, 'tap-target', 'wide') && /as shown \(100x40 in the page\)/.test(of(r, 'tap-target').find((e) => e.element.includes('#wide')).words), JSON.stringify(r.layout.issues).slice(0, 900));
    }
    if (browserName !== 'firefox') {
      // ...and a place given in the page's own pixels is found on the shrunk page: the far right of a 980 px layout.
      r = await run({ action: 'zoom', clip: { x: 700, y: 300, width: 200, height: 100 } });
      const zoomed = await read(path.join(out, String(seq).padStart(4, '0'), 'zoom.jpg'));
      const colours = zoomed ? await pixels(zoomed, [[0.5, 0.5], [0.05, 0.1], [0.95, 0.9]]) : [];
      check('zoom by place on a shrunk page takes the place as the layout check gives it (a red box at 700,300 fills the picture), and says how big it is on the screen', r.ok && colours.length === 3 && colours.every(([red, green, blue]) => red > 150 && green < 60 && blue < 60) && /shown at \d+% of its size, so this spot is \d+x\d+ px on the screen/.test(r.zoomNote || ''), JSON.stringify({ e: r.error, n: r.zoomNote, colours }));
    }
    r = await run({ action: 'zoom', clip: { x: 5000, y: 0, width: 200, height: 100 } });
    check('a place outside the window is refused in words, with the window\'s size', r.ok === false && /that place is outside the window, which is \d+x\d+ px/.test(r.error || ''), r.error);
    r = await run({ action: 'goto', url: `${base}/component` });
    check('inside a web component (its own tree): small text and a small button are found and named with the component', r.ok && of(r, 'small-text').some((e) => e.element === 'basket-card >> p#fine.fine') && of(r, 'tap-target').some((e) => e.element === 'basket-card >> button#inner.btn'), JSON.stringify(r.layout).slice(0, 600));
    check('...and an embedded frame is said to be not looked into', (r.layout.notes || []).some((n) => /1 embedded frame \(a page inside the page\) was not looked into/.test(n)) && !(r.layout.issues || []).some((e) => /inside a frame/.test(e.text)), JSON.stringify(r.layout.notes));
    r = await run({ action: 'goto', url: `${base}/good` });
    check('a page with no faults: the check says it found nothing, and what it looked for', r.ok && r.layout?.found === 0 && /^nothing found on this screen \(cut-off or overlapping text, wider than the screen, tap targets, small text, contrast\)$/.test(r.layout.line) && !r.layout.issues.length, JSON.stringify(r.layout).slice(0, 400));
    r = await run({ action: 'goto', url: `${base}/tall` });
    check('only what is on the screen is looked at: small print further down is not reported until it is scrolled to', r.ok && !anywhere(r, 'deep') && /not the rest of the page/.test(r.layout.checked), JSON.stringify(r.layout).slice(0, 300));
    r = await run({ action: 'scroll', to: 1500 });
    check('...and is reported once it is on the screen', r.ok && has(r, 'small-text', 'deep'), JSON.stringify(r.layout).slice(0, 300));

    // Where a mode knows what covers the page (an on-screen keyboard), what lies under it is reported.
    await run({ action: 'goto', url: `${base}/form`, shot: false });
    await s.page().evaluate(() => scrollTo(0, 0));
    const vp = s.page().viewportSize();
    const kb = await checkLayout(s.page(), { touch: true, covered: [{ name: 'the on-screen keyboard', box: [0, vp.height - 300, vp.width, 300] }] });
    const under = kb.issues.filter((e) => e.kind === 'covered');
    check('with the place of an on-screen keyboard given, a button and a field under it are reported and the heading above it is not', under.some((e) => e.element.includes('#send') && e.under === 'the on-screen keyboard' && /^under the on-screen keyboard: control/.test(e.words)) && !under.some((e) => e.element.startsWith('h1')) && !(kb.notes || []).some((n) => /draws none/.test(n)), JSON.stringify(under).slice(0, 500));
  } finally { await s.close(); }

  // ---- tour, zoom by place, until
  await openAt('tour', `${base}/tall`, { ...phone, detail: 'device' });
  try {
    let r = await run({ action: 'tour' });
    const shots = r.files.filter((f) => /^tour\/\d\d\.jpg$/.test(f));
    check('tour: every screenful of the page as its own picture, in one step', r.ok && shots.length >= 3 && shots.length === r.tour.screens && r.tour.wholePage === true && (await Promise.all(shots.map((f) => read(path.join(out, '0001', f))))).every((b) => b && b.length > 2000), JSON.stringify({ f: r.files, t: r.tour, e: r.error }));
    check('...with the layout check of the whole page (the small print and small button far down), placed from the top of the page', has(r, 'small-text', 'deep') && has(r, 'tap-target', 'last') && /from the top of the page/.test(of(r, 'small-text')[0].words) && r.layout.screens === shots.length, JSON.stringify(r.layout).slice(0, 500));
    check('...a bar that stays in place is counted once, not once per screen; two alike things in different places are two; a link that is a picture is named by it', of(r, 'tap-target').filter((e) => e.element.includes('#menu')).length === 1 && /stays in place while scrolling/.test(of(r, 'tap-target').find((e) => e.element.includes('#menu')).words) && r.layout.counts['tap-target'] === 4 && of(r, 'tap-target').some((e) => e.element.includes('#pic2') && e.text === 'picture: First picture'), JSON.stringify({ c: r.layout.counts, t: of(r, 'tap-target').map((e) => [e.element, e.text, e.pinned]) }));
    check('...and the page is back where it was', await s.page().evaluate(() => scrollY) === 0 && /back where it was/.test(r.tour.note));
    r = await run({ action: 'tour', max: 2, tall: 1 });
    check('a tour that stops early says the page goes on; tall=1 adds the page as one tall picture', r.ok && r.tour.screens === 2 && r.tour.wholePage === false && /the page goes on/.test(r.tour.note) && r.files.includes('full.jpg') && (r.layout.notes || []).some((n) => /first 2 screens/.test(n)), JSON.stringify({ t: r.tour, f: r.files, n: r.layout?.notes }));
    r = await run({ action: 'zoom', clip: { x: 16, y: 16, width: 200, height: 60 } });
    const jpg = await read(path.join(out, '0003', 'zoom.jpg'));
    const size = (d) => { for (let i = 2; d && i < d.length;) { const m = d[i + 1], l = d.readUInt16BE(i + 2); if (m === 0xC0 || m === 0xC2) return [d.readUInt16BE(i + 7), d.readUInt16BE(i + 5)]; i += 2 + l; } return null; };
    const ratio = await s.page().evaluate(() => devicePixelRatio);
    check(`zoom by place: a 200x60 part of the window comes back at the device's own pixel density (${ratio} here)`, r.ok && r.files.includes('zoom.jpg') && ratio >= 2 && JSON.stringify(size(jpg)) === JSON.stringify([200 * ratio, 60 * ratio]), JSON.stringify({ size: size(jpg), ratio, e: r.error }));
  } finally { await s.close(); }

  await openAt('until', `${base}/shop`, phone);
  try {
    let t0 = Date.now();
    let r = await run({ action: 'tap', selector: '#add', until: 'Added' });
    check('until: a tap goes on the moment the awaited words are on the screen, and says how long that took', r.ok && r.until?.met === true && r.until.afterMs >= 300 && r.until.afterMs < 6000 && Date.now() - t0 < 9500 && !r.until.alreadyThere, JSON.stringify({ u: r.until, e: r.error, ms: Date.now() - t0 }));
    check('...and the picture is of the page with those words', /Added to the basket/.test(await s.page().locator('#status').innerText()) && r.files.some((f) => /\.jpg$/.test(f)));
    r = await run({ action: 'tap', selector: '#add', until: 'Added' });
    check('words that were on the screen, that the step took away and that came back are waited for: their return is the news', r.ok && r.until?.met === true && !r.until.alreadyThere && r.until.afterMs >= 1500 && /went away with it and came back/.test(r.until.note), JSON.stringify(r.until));
    r = await run({ action: 'wait', ms: 50, until: 'A shop' });
    check('words that were on the screen before the step and still are after it are said to prove nothing', r.ok && r.until?.alreadyThere === true && /already on the screen before this step/.test(r.until.note), JSON.stringify(r.until));
    r = await run({ action: 'tap', selector: '#add', until: { gone: 'Saving' }, within: 5 });
    check('until gone: waits for words to leave', r.ok && r.until?.met === true && /to go/.test(r.until.waitedFor), JSON.stringify({ u: r.until, e: r.error }));
    t0 = Date.now();
    r = await run({ action: 'tap', selector: '#never', until: 'Thank you', within: 1.5 });
    check('words that do not come: the step says so plainly, after the time it was given, and still returns the picture', r.ok === false && r.until?.met === false && /The step was done, but "Thank you" did not appear within 1\.5 s/.test(r.error) && Date.now() - t0 < 8000 && r.files.some((f) => /\.jpg$/.test(f)), JSON.stringify({ u: r.until, e: r.error, f: r.files }));
    const b = await s.execute({ seq: ++seq, actions: [{ action: 'tap', selector: '#never', until: 'Thank you', within: 1 }, { action: 'scroll', to: 'bottom' }] });
    check('...and the steps after it in the same round trip are not run', b.ok === false && b.steps === 1 && b.of === 2, JSON.stringify({ ok: b.ok, steps: b.steps, of: b.of }));
  } finally { await s.close(); }

  await openAt('off', `${base}/`, { ...phone, layout: false });
  try {
    const r = await run({ action: 'observe' });
    check('a session started without the layout check has none', r.ok && r.layout === undefined && r.files.some((f) => /\.jpg$/.test(f)), JSON.stringify(r.layout));
  } finally { await s.close(); }
}

await openAt('desktop', `${base}/`, desk);
try {
  let r = await run({ action: 'observe' });
  check('on a screen used with a mouse, targets are measured against 24 px and the browser\'s own fields are left alone', r.ok && has(r, 'tap-target', 'smallbtn') && of(r, 'tap-target').every((e) => e.needs === 24) && !has(r, 'tap-target', 'field') && /24 px \(a mouse/.test(r.layout.checked), JSON.stringify(r.layout).slice(0, 500));
  check('...and the same texts are found cut off, small and faint as on a phone', has(r, 'cut-off', 'clipped') && has(r, 'small-text', 'tiny') && has(r, 'low-contrast', 'faint') && has(r, 'shortened', 'dots'), JSON.stringify(r.layout?.counts));
  r = await run({ action: 'goto', url: `${base}/good` });
  check('a page with no faults on a desktop screen', r.ok && r.layout?.found === 0, JSON.stringify(r.layout).slice(0, 300));
} finally { await s.close(); }

// ---------------------------------------------------------------------------- batch
if (!onWindows) {
  const batch = path.join(tmp, 'batch');
  const job = { url: `${base}/tall`, preset: 'glance', browsers: [browserName], devices: ['mobile'] };
  await run0(process.execPath, [path.join(here, 'capture.mjs')], { env: { ...process.env, JOB_JSON: JSON.stringify(job), RUN_LABEL: 'layout-test', OUT_DIR: batch }, cwd: here }).catch((e) => console.log(String(e.stderr || e).slice(0, 400)));
  const manifest = JSON.parse((await read(path.join(batch, 'manifest.json')) || '{}').toString());
  const dir = path.join(batch, (manifest.variants || [])[0]?.dir || 'x');
  const lay = JSON.parse(((await read(path.join(dir, 'layout.json'))) || '{}').toString());
  const summary = ((await read(path.join(dir, 'summary.md'))) || '').toString();
  const deep = (lay.issues || []).find((e) => e.element.includes('#deep')), last = (lay.issues || []).find((e) => e.element.includes('#last'));
  check('a batch run looks at every screen of the page: the small print and the small button far down are found, each once', lay.screens >= 3 && !!deep && !!last && lay.issues.filter((e) => e.element.includes('#deep')).length === 1 && deep.screen >= 2 && deep.box[1] > 1400, JSON.stringify(lay).slice(0, 700));
  check('...placed from the top of the page, and listed in the summary', /from the top of the page/.test(deep?.words || '') && summary.includes(`- Layout: ${lay.line}`) && summary.includes(`  - ${deep?.words}`), summary.slice(0, 900));
  const off = path.join(tmp, 'batch-off');
  await run0(process.execPath, [path.join(here, 'capture.mjs')], { env: { ...process.env, JOB_JSON: JSON.stringify({ ...job, capture: { layout: false } }), RUN_LABEL: 'layout-off', OUT_DIR: off }, cwd: here }).catch((e) => console.log(String(e.stderr || e).slice(0, 400)));
  const offDir = path.join(off, (JSON.parse((await read(path.join(off, 'manifest.json')) || '{}').toString()).variants || [])[0]?.dir || 'x');
  check('a job with "layout": false gets none', !(await read(path.join(offDir, 'layout.json'))) && !((await read(path.join(offDir, 'summary.md'))) || '').toString().includes('- Layout:'));
} else {
  const { runMachineJob } = await import('./capture-machine.mjs');
  const batch = path.join(tmp, 'batch');
  await runMachineJob({ os: 'windows', url: `${base}/`, devices: ['desktop'], fullpage: false }, { outDir: batch, label: 'layout-test' }).catch((e) => console.log(String(e.message || e)));
  const manifest = JSON.parse((await read(path.join(batch, 'manifest.json')) || '{}').toString());
  const summary = ((await read(path.join(batch, (manifest.variants || [])[0]?.dir || 'x', 'summary.md'))) || '').toString();
  check('a Windows batch run lists the first screen\'s layout check in its summary', /- Layout \(the first screen\): .*texts? cut off/.test(summary) && /  - cut off: "A long label/.test(summary), summary.slice(0, 900));
}

server.close();
if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.exit(0);
