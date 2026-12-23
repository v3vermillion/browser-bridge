#!/usr/bin/env node
// Self-test for the on-screen keyboard at phone sizes (keyboard.mjs, docs/keyboard.md), against local pages.
// No network.
//
//   - no keyboard until a person's finger puts the cursor into a text field; then its space is drawn at the bottom
//     of the window, in the picture, and said in the result and the stamp
//   - which keyboard each kind of field brings up (letters, email, address, phone pad, number pad, an iPhone's
//     numbers page for type="number"), the return key, capitals and autocorrect, and the fields that bring up none
//   - a field low on the page is scrolled into the part that stays visible, as a phone does
//   - a bar fixed to the bottom is reported as under the keyboard; a tap on it is made with a note, until the keyboard is
//     closed; a button that scrolls with the page can
//   - a field the page focuses by itself brings up no keyboard; a field in a frame does; a dialog does not hide it
//   - Android figures and kinds; a phone on its side; a desktop has none; off with keyboard: false
//
//   node selftest-keyboard.mjs        (BROWSER=webkit|firefox for another Linux browser)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-keyboard-test-'));
const browserName = process.env.BROWSER || 'chromium';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1100)})` : ''}`); if (!cond) failures++; };

const head = (title, extra = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1${extra}"><title>${title}</title>
<style>body{font:16px Arial,sans-serif;margin:12px;color:#111;background:#fff} label{display:block;margin:14px 0 4px} input,textarea,select{font:16px Arial;width:100%;box-sizing:border-box;min-height:44px;padding:8px} button{min-height:48px;min-width:120px;font-size:16px} .sp{height:420px}
#bar{position:fixed;left:0;right:0;bottom:0;background:#0a5;padding:10px} #bar button{width:100%}</style></head><body>`;
const PAGES = {
  '/': `${head('Checkout')}<h1>Checkout</h1>
<label for="name">Full name</label><input id="name" autocomplete="name">
<label for="mail">Email</label><input id="mail" name="email">
<label for="mail2">Email again</label><input id="mail2" type="email">
<label for="qty">Quantity</label><input id="qty" type="number">
<label for="zip">Postal code</label><input id="zip" inputmode="numeric">
<label for="price">Price</label><input id="price" inputmode="decimal">
<label for="tel">Phone</label><input id="tel" type="tel">
<label for="site">Website</label><input id="site" type="url">
<label for="q">Search</label><input id="q" type="search">
<label for="pin">PIN</label><input id="pin" pattern="[0-9]*">
<label for="code">Coupon code</label><input id="code" name="coupon" enterkeyhint="done" autocapitalize="characters">
<label for="user">Username</label><input id="user" name="username" autocapitalize="none" autocorrect="off">
<label for="note">Note for the driver</label><textarea id="note" rows="3"></textarea>
<div id="rich" contenteditable="true" aria-label="Message" style="min-height:44px;border:1px solid #888;margin-top:14px;padding:8px"></div>
<label for="scan">Scanner</label><input id="scan" inputmode="none">
<label for="ro">Order number</label><input id="ro" readonly value="A-1001">
<label for="day">Day</label><input id="day" type="date">
<label for="size">Size</label><select id="size"><option>Small</option><option>Large</option></select>
<p><button id="apply" onclick="document.getElementById('said').textContent='Applied'">Apply</button></p><p id="said">Nothing yet</p>
<div class="sp"></div>
<div id="bar"><button id="pay" onclick="document.getElementById('said').textContent='Paid'">Pay now</button></div></body></html>`,
  '/short': `${head('Short')}<h1>Sign up</h1><p style="height:420px">A page too short to scroll.</p><label for="low">Nickname</label><input id="low"></body></html>`,
  '/auto': `${head('Search')}<h1>Search</h1><label for="s">Search the shop</label><input id="s" type="search" autofocus><script>document.getElementById('s').focus()</script></body></html>`,
  '/frame': `${head('Framed')}<h1>Pay</h1><iframe src="/inner" title="Card" style="width:100%;height:120px;border:1px solid #888"></iframe></body></html>`,
  '/over': `${head('Article')}<div id="wrap" style="position:fixed;inset:0;overflow:hidden;padding:12px"><h1>Article</h1>${'<p>Text of the article behind the search.</p>'.repeat(14)}<a href="/short" id="more" style="display:block;min-height:48px">More about it</a></div>
<div id="sheet" style="position:fixed;inset:0;background:#fff;padding:12px;z-index:5"><label for="find">Search the articles</label><input id="find" type="search"><a href="#picked" id="hit" style="display:block;min-height:48px;margin-top:8px">More about it</a></div></body></html>`,
  '/inner': `${head('Inner')}<label for="card">Name on card</label><input id="card"></body></html>`,
  '/dialog': `${head('Dialog')}<h1>Rename</h1><button id="open" onclick="document.getElementById('d').showModal()">Rename</button>
<dialog id="d" style="width:90%;height:560px"><label for="newname">New name</label><input id="newname"><div style="height:380px"></div><button id="ok">OK</button></dialog></body></html>`,
  '/resizes': `${head('Chat', ', interactive-widget=resizes-content')}<h1>Chat</h1><div class="sp"></div><div id="bar"><input id="msg" aria-label="Message" enterkeyhint="send"></div></body></html>`,
};
PAGES['/overinert'] = PAGES['/over'].replace('<div id="wrap" ', '<div id="wrap" inert ');
const server = http.createServer((req, res) => {
  const body = PAGES[new URL(req.url, 'http://x').pathname];
  if (!body) { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  return res.end(body);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let seq = 0, s = null;
const openAt = async (name, url, extra = {}) => { seq = 0; s = await startLocal({ url: `${base}${url}`, outDir: path.join(tmp, name), browser: browserName, device: 'mobile', ...extra }); };
const run = async (c) => s.execute({ ...c, seq: ++seq });
const drawn = () => s.page().evaluate(() => { const k = document.getElementById('__bridge_keyboard'); if (!k) return null; const r = k.getBoundingClientRect(); return { box: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)], window: [innerWidth, innerHeight], top: (() => { try { return k.matches(':popover-open'); } catch { return null; } })() }; });
const boxOf = (sel) => s.page().evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }, sel);
const said = () => s.page().evaluate(() => document.getElementById('said').textContent);

console.log(`the on-screen keyboard at phone sizes, in ${browserName}; results in ${tmp}`);

await openAt('main', '/');
try {
  let r = await run({ action: 'observe' });
  check('no keyboard before a field is tapped: nothing drawn, nothing in the result or the stamp', r.ok && !r.keyboard && !(await drawn()) && !/keyboard/.test(r.conditions.line), JSON.stringify({ k: r.keyboard, line: r.conditions?.line }));

  r = await run({ action: 'tap', selector: '#name' });
  let d = await drawn();
  check('a tap into a text field brings the keyboard up: its space is drawn across the bottom of the window (336 px of an upright iPhone\'s 659)', r.ok && r.keyboard?.shown === true && JSON.stringify(r.keyboard.box) === '[0,323,393,336]' && d && JSON.stringify(d.box) === '[0,323,393,336]', JSON.stringify({ k: r.keyboard, d, e: r.error }));
  check('...the result names it, says how much of the window stays visible and that the figures are typical, not measured', /on-screen keyboard for "Full name": letters \(type="text"\), "return" key; it covers the window from 323 px down \(393x323 px of the window stay visible\)/.test(r.keyboard.line) && /typical for an iPhone.*not measured on the device; drawn as a stand-in/.test(r.keyboard.figures), JSON.stringify(r.keyboard));
  check('...the stamp says that a stand-in keyboard is in the picture', /on-screen keyboard: letters, a stand-in drawing/.test(r.conditions.line), r.conditions.line);
  check('...a picture comes with it', r.files.some((f) => /\.jpg$/.test(f)), r.files.join());
  check('...and it says what a real phone does to typed text here, and that the page is not told of the keyboard', r.keyboard.capitals === 'the first letter of each sentence' && r.keyboard.autocorrect === 'on' && r.keyboard.notes.some((n) => /a real phone may change what is typed here/.test(n)) && r.keyboard.notes.some((n) => /visualViewport does not shrink here/.test(n)), JSON.stringify(r.keyboard));
  check('a bar fixed to the bottom of the window is reported as under the keyboard, and as fixed there', r.layout?.counts?.covered === 1 && r.layout.issues.some((i) => i.kind === 'covered' && /Pay now/.test(i.words) && /under the on-screen keyboard/.test(i.words) && /fixed to the window, so scrolling the page does not bring it out: on a phone it stays hidden until the person closes the keyboard or drags the view to its lower edge/.test(i.words)), JSON.stringify(r.layout));
  check('...what merely scrolls under it is counted in a note, not listed', (r.layout.notes || []).some((n) => /more controls? (is|are) under the on-screen keyboard now and comes? out when the page is scrolled/.test(n)), JSON.stringify(r.layout.notes));
  check('nothing missed between steps does not take the keyboard drawing for something of the page\'s', !r.between || !(r.between.events || []).some((e) => /__bridge|keyboard/.test(JSON.stringify(e))), JSON.stringify(r.between));

  // Which keyboard each field brings up.
  const kinds = [
    ['#mail', 'letters', /type="text"/, (k) => k.notes.some((n) => /looks like an email address but brings up the plain letters keyboard/.test(n))],
    ['#mail2', 'email keyboard', /type="email"/, (k) => k.capitals === 'off' && k.autocorrect === 'off' && !k.notes.some((n) => /may change what is typed/.test(n))],
    ['#qty', 'numbers and punctuation', /on an iPhone that is the letters keyboard switched to its numbers page, not the number pad/, (k) => !k.capitals && !k.autocorrect && !k.notes.some((n) => /may change what is typed/.test(n))],
    ['#zip', 'number pad', /inputmode="numeric"/, (k) => !k.returnKey],
    ['#price', 'number pad with a decimal point', /inputmode="decimal"/, () => true],
    ['#tel', 'phone pad', /type="tel"/, () => true],
    ['#site', 'address keyboard', /type="url"/, (k) => k.capitals === 'off'],
    ['#q', 'letters', /type="search"/, (k) => k.returnKey === 'search'],
    ['#pin', 'number pad', /pattern="\[0-9\]\*"/, () => true],
    ['#code', 'letters', /type="text"/, (k) => k.returnKey === 'done' && k.capitals === 'every letter' && k.notes.some((n) => /must be typed exactly, and the phone would capitalise and autocorrect it/.test(n))],
    ['#user', 'letters', /type="text"/, (k) => k.capitals === 'off' && k.autocorrect === 'off' && !k.notes.some((n) => /must be typed exactly|may change what is typed/.test(n))],
    ['#note', 'letters', /a textarea/, (k) => k.returnKey === 'return'],
    ['#rich', 'letters', /editable text/, () => true],
  ];
  const wrong = [];
  for (const [sel, kind, why, more] of kinds) {
    r = await run({ action: 'tap', selector: sel });
    const k = r.keyboard;
    if (!(r.ok && k?.shown && k.kind === kind && why.test(k.why) && more(k))) wrong.push(`${sel}: ${JSON.stringify(k || r.error)}`);
    else {
      const b = await boxOf(sel);
      if (b[1] + b[3] > k.box[1]) wrong.push(`${sel} is under the keyboard: ${JSON.stringify(b)}`);
    }
  }
  check(`each kind of field brings up its keyboard, with its return key, capitals and autocorrect, and is itself brought above it (${kinds.length} fields)`, !wrong.length, wrong.join(' | '));
  check('a field low on the page was scrolled into the part that stays visible, and the result says by how much', r.keyboard?.scrolled > 0 || (await s.page().evaluate(() => scrollY)) > 100, JSON.stringify(r.keyboard));

  const none = [['#scan', /inputmode="none": the page asks for no keyboard/], ['#ro', /cannot be changed \(read-only\), so no keyboard opens/], ['#day', /a date field: a phone shows its own picker, not a keyboard/]];
  const wrongNone = [];
  for (const [sel, why] of none) {
    r = await run({ action: 'tap', selector: sel });
    if (!(r.ok && r.keyboard && r.keyboard.shown === false && why.test(r.keyboard.why) && !(await drawn()) && !/keyboard/.test(r.conditions.line))) wrongNone.push(`${sel}: ${JSON.stringify(r.keyboard || r.error)}`);
  }
  check('fields that bring up no keyboard say why: inputmode="none", read-only, a date', !wrongNone.length, wrongNone.join(' | '));

  // What is behind the keyboard and cannot be scrolled out: a person drags the view or closes the keyboard, then
  // taps. The step taps and says so; it does not claim that the thing cannot be reached.
  r = await run({ action: 'tap', selector: '#code' });
  r = await run({ action: 'tap', selector: '#pay' });
  check('a tap on the bar behind the keyboard is made, and the step says what a person had to do first and that this stand-in cannot show it', r.ok && (await said()) === 'Paid' && /"#pay" was behind the on-screen keyboard and the page cannot scroll it out from under it\. On a phone a person first drags the view up .* or closes the keyboard; this stand-in cannot move the view, so it tapped the element where it lies/.test(r.keyboard?.dragged || ''), JSON.stringify({ e: r.error, k: r.keyboard, said: await said() }));
  r = await run({ action: 'observe' });
  check('...once: the next result does not repeat it', r.ok && !r.keyboard?.dragged, JSON.stringify(r.keyboard));
  r = await run({ action: 'tap', selector: '#code' });
  r = await run({ action: 'tap', x: 200, y: 500 });
  check('a tap by place inside the keyboard is refused: a finger there presses a key, not the page', r.ok === false && /That point is under the on-screen keyboard .*a finger there presses a key of the keyboard, not the page/.test(r.error) && !!(await drawn()), r.error);
  r = await run({ action: 'tap', selector: '#apply' });
  check('a button that scrolls with the page is brought out from under the keyboard and tapped; the cursor leaves the field and the keyboard closes', r.ok && (await said()) === 'Applied' && r.keyboard?.shown === false && /the cursor left the field, so the keyboard closed/.test(r.keyboard.why) && !(await drawn()), JSON.stringify({ k: r.keyboard, said: await said(), e: r.error }));
  r = await run({ action: 'tap', selector: '#code' });
  r = await run({ action: 'keyboard', value: 'hide' });
  check('keyboard hide: the person closes the keyboard; the drawing goes, the stamp no longer mentions it', r.ok && r.keyboard?.shown === false && /the keyboard for "Coupon code" was closed/.test(r.keyboard.line) && !(await drawn()) && !/keyboard/.test(r.conditions.line), JSON.stringify({ k: r.keyboard, line: r.conditions?.line }));
  r = await run({ action: 'tap', selector: '#pay' });
  check('...and then the bar can be tapped', r.ok && (await said()) === 'Paid', JSON.stringify({ e: r.error, said: await said() }));
  r = await run({ action: 'keyboard' });
  check('keyboard, with no field in use, says that none is up', r.ok && r.keyboard?.shown === false && /no text field has the cursor/.test(r.keyboard.line), JSON.stringify(r.keyboard));
  r = await run({ action: 'keyboard', value: 'show' });
  check('a keyboard cannot be ordered up without a field: the step says how one opens', r.ok === false && /A keyboard opens when a text field is tapped/.test(r.error), r.error);

  // Typing counts as the person's own doing; the system's colours reach the drawing.
  r = await run({ action: 'type', selector: '#name', value: 'Ada' });
  check('typing into a field brings its keyboard up too', r.ok && r.keyboard?.shown === true && r.keyboard.field === 'Full name', JSON.stringify(r.keyboard || r.error));

  // A phone on its side: less room still.
  r = await run({ action: 'orientation', value: 'landscape' });
  r = await run({ action: 'tap', selector: '#mail2' });
  d = await drawn();
  check('on its side the keyboard takes 209 of the 343 px, and the field is still brought above it', r.ok && r.keyboard?.shown && JSON.stringify(r.keyboard.box) === '[0,134,734,209]' && d && d.box[3] === 209 && (await boxOf('#mail2'))[1] + (await boxOf('#mail2'))[3] <= 134, JSON.stringify({ k: r.keyboard, d, b: await boxOf('#mail2') }));
  r = await run({ action: 'orientation', value: 'portrait' });

  // Another device: the keyboard of that family.
  r = await run({ action: 'device', name: 'android' });
  check('a change of device starts without a keyboard', r.ok && !r.keyboard?.shown && !(await drawn()), JSON.stringify(r.keyboard));
  r = await run({ action: 'tap', selector: '#qty' });
  check('on an Android phone type="number" brings up the number pad, and the figures are that family\'s', r.ok && r.keyboard?.shown && r.keyboard.kind === 'number pad with a decimal point' && r.keyboard.box[3] === 306 && /typical for an Android phone with Gboard/.test(r.keyboard.figures), JSON.stringify(r.keyboard || r.error));
  r = await run({ action: 'device', name: 'desktop' });
  r = await run({ action: 'tap', selector: '#name' });
  check('a desktop has no on-screen keyboard: nothing is drawn or said', r.ok && !r.keyboard && !(await drawn()) && !/keyboard/.test(r.conditions.line), JSON.stringify(r.keyboard));
  r = await run({ action: 'keyboard', value: 'hide' });
  check('...and the keyboard step says so there', r.ok === false && /is not a phone or a tablet: no on-screen keyboard opens/.test(r.error), r.error);
} finally { await s.close(); }

await openAt('short', '/short');
try {
  const r = await run({ action: 'tap', selector: '#low' });
  const b = await boxOf('#low');
  check('a field at the bottom of a page too short to scroll stays under the keyboard, and the result says what a phone would do that this stand-in does not', r.ok && r.keyboard?.shown && r.keyboard.fieldCovered === true && b[1] + b[3] > r.keyboard.box[1] && r.keyboard.notes.some((n) => /cannot scroll far enough to bring the field above the keyboard.*a phone moves the view to show the field being typed into, which this stand-in does not do/.test(n)), JSON.stringify({ k: r.keyboard, b }));
} finally { await s.close(); }

await openAt('auto', '/auto');
try {
  let r = await run({ action: 'observe' });
  check('a field that the page puts the cursor into by itself brings up no keyboard, as on a phone, and the result says why', r.ok && r.keyboard?.shown === false && /the page put the cursor into this field by itself: on a phone no keyboard opens until a person taps the field/.test(r.keyboard.why) && !(await drawn()), JSON.stringify(r.keyboard));
  r = await run({ action: 'tap', selector: '#s' });
  check('...until it is tapped', r.ok && r.keyboard?.shown === true && r.keyboard.returnKey === 'search', JSON.stringify(r.keyboard));
  r = await run({ action: 'scroll', dy: 10 });
  check('the keyboard stays up through steps that leave the cursor where it is', r.ok && r.keyboard?.shown === true && !!(await drawn()), JSON.stringify(r.keyboard));
  r = await run({ action: 'type', selector: 'h1', value: 'hello' });
  check('typing into something that is no field is refused in plain words, with what it is and what to do', r.ok === false && /^That is not a text field \(it is <h1> "[^"]+"\), so nothing can be typed into it\. Run observe and use the number of a field/.test(r.error), r.error);
  // Found on a public page (Wikipedia's search on a phone): a search sheet covers the whole article, and the article
  // behind it, which the page fixes in place meanwhile, was listed as "under the on-screen keyboard".
  r = await run({ action: 'goto', url: `${base}/over` });
  r = await run({ action: 'tap', selector: '#find' });
  check('what a sheet over the page already hides is not listed as under the keyboard', r.ok && r.keyboard?.shown === true && !(r.layout?.issues || []).some((i) => i.kind === 'covered') && !(r.layout?.counts?.covered), JSON.stringify([r.error, r.layout?.counts, (r.layout?.issues || []).filter((i) => i.kind === 'covered').map((i) => i.words.slice(0, 90))]));
  // ...also when the page behind is switched off as a whole while the sheet is open (inert), as that public page does:
  // such a page is not found by place at all.
  r = await run({ action: 'goto', url: `${base}/overinert` });
  r = await run({ action: 'tap', selector: '#find' });
  check('...nor when the page behind the sheet is inert meanwhile', r.ok && r.keyboard?.shown === true && !(r.layout?.issues || []).some((i) => i.kind === 'covered') && !(r.layout?.counts?.covered), JSON.stringify([r.error, r.layout?.counts, (r.layout?.issues || []).filter((i) => i.kind === 'covered').map((i) => i.words.slice(0, 90))]));
  r = await run({ action: 'tap', text: 'More about it' });
  check('words that fit two things mean the one in front of the person, not the copy that the sheet hides', r.ok && /#picked$/.test(r.url || '') , JSON.stringify([r.error, r.url]));
  r = await run({ action: 'goto', url: `${base}/short` });
  check('a new page starts without a keyboard', r.ok && !r.keyboard?.shown && !(await drawn()) && !/keyboard/.test(r.conditions.line), JSON.stringify(r.keyboard));
} finally { await s.close(); }

await openAt('frame', '/frame');
try {
  const r = await run({ action: 'tap', selector: 'iframe >> internal:control=enter-frame >> #card' });
  check('a field inside an embedded frame brings the keyboard up over the whole window', r.ok && r.keyboard?.shown === true && r.keyboard.field === 'Name on card' && JSON.stringify((await drawn())?.box) === '[0,323,393,336]', JSON.stringify(r.keyboard || r.error));
} finally { await s.close(); }

await openAt('dialog', '/dialog');
try {
  await run({ action: 'tap', selector: '#open' });
  const r = await run({ action: 'tap', selector: '#newname' });
  const d = await drawn();
  check('over a dialog the keyboard is drawn on top, as a keyboard is', r.ok && r.keyboard?.shown === true && d && d.top !== false, JSON.stringify({ k: r.keyboard, d, e: r.error }));
  const ok = await run({ action: 'tap', selector: '#ok' });
  check('...and the dialog\'s own button behind it is tapped with the same note (the dialog does not scroll; a person drags the view)', ok.ok && /"#ok" was behind the on-screen keyboard/.test(ok.keyboard?.dragged || ''), JSON.stringify({ e: ok.error, k: ok.keyboard }));
} finally { await s.close(); }

await openAt('resizes', '/resizes', { device: 'android' });
try {
  const r = await run({ action: 'tap', selector: '#msg' });
  check('a field fixed to the bottom is under the keyboard here, and the result says a phone would move the view to show it; on Android a page that asks for resizes-content is told what would differ', r.ok && r.keyboard?.shown && r.keyboard.fieldCovered === true && r.keyboard.returnKey === 'send' && r.keyboard.notes.some((n) => /fixed to the window and \d+ px of it are under the keyboard here; a phone moves the view to show the field being typed into/.test(n)) && r.keyboard.notes.some((n) => /interactive-widget=resizes-content: on Android the window itself would shrink to 412x\d+/.test(n)), JSON.stringify(r.keyboard || r.error));
} finally { await s.close(); }

await openAt('off', '/', { keyboard: false });
try {
  const r = await run({ action: 'tap', selector: '#name' });
  check('keyboard: false in the session\'s settings turns the stand-in off', r.ok && !r.keyboard && !(await drawn()), JSON.stringify(r.keyboard));
} finally { await s.close(); }

server.close();
if (failures) { console.log(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nall checks passed');
await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
process.exit(0);
