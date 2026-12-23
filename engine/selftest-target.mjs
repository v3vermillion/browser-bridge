#!/usr/bin/env node
// Self-test for which thing a step means and what a finger touches there (target.mjs), against local pages.
// No network.
//
//   - words that fit two things, the first behind something: the one a finger can reach is tapped
//   - words that are only behind something painted (a round "+" button over a closed menu's words, a sheet, a
//     dimmed page behind a dialog), or fully transparent: nothing is tapped, and the result says what is in front
//   - a target whose middle is covered is tapped where it is free
//   - words under a link stretched over its card: the tap is made, and the result says what it landed on
//   - of two on the screen, the one that reads just the words is meant ("Share", not "Shared with you")
//   - an icon button that carries the words only as its name is found when no words on the screen fit
//   - an icon button that keeps its words for screen readers under its icon (one pixel in size, or transparent) is
//     that button, not words behind something; the same words folded away or out of reach are not tapped
//   - the result names what was tapped: by words, by number, by place, at a person's pace, by a long press
//   - a number from observe that something covers: tapped as before, and the result says what it landed on
//
//   node selftest-target.mjs        (BROWSER=webkit|firefox for another Linux browser)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-target-test-'));
const browserName = process.env.BROWSER || 'chromium';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 900)})` : ''}`); if (!cond) failures++; };

const head = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font:16px Arial,sans-serif;margin:12px;color:#111;background:#fff} button{font:16px Arial;min-height:44px}
#fab{position:fixed;right:12px;bottom:12px;width:56px;height:56px;border-radius:28px;border:0;background:#06c;color:#fff;font-size:28px;z-index:2}
.dial{position:fixed;right:16px;bottom:30px;z-index:1;margin:0}
.card{position:relative;border:1px solid #888;padding:12px;margin:12px 0} .stretched::after{content:"";position:absolute;inset:0}</style>
<script>function said(t){document.getElementById('said').textContent=t}</script></head><body><p id="said">Nothing yet</p>`;
const plus = '<button id="fab" aria-label="Add" onclick="said(\'plus\')">+</button>';
const PAGES = {
  // A round "+" button with a closed menu's words behind it (they are there, and nobody sees them).
  '/fab': `${head('Fab')}<h1>List</h1><p class="dial">Share</p>${plus}</body></html>`,
  // The same, and a Share button a person does see, later in the page.
  '/two': `${head('Two')}<h1>List</h1><p class="dial">Share</p>${plus}<button id="share" onclick="said('sent')">Share</button></body></html>`,
  // A wide button with a badge over its middle.
  '/part': `${head('Part')}<h1>Photo</h1><div style="position:relative"><button id="wide" style="width:100%;height:60px" onclick="said('sent')">Share with friends</button>
<span id="badge" onclick="said('badge')" style="position:absolute;left:50%;top:10px;margin-left:-50px;width:100px;height:40px;background:#c00;color:#fff">New</span></div></body></html>`,
  // A card whose link is stretched over all of it.
  '/card': `${head('Card')}<h1>Shop</h1><div class="card"><h3><a class="stretched" href="#opened" id="lnk">Blue kettle</a></h3><p>Only two left</p></div></body></html>`,
  // An icon button: the words are its name, not text. And the same words behind the "+".
  '/icon': `${head('Icon')}<h1>Photo</h1><p class="dial">Share</p>${plus}<button id="ic" aria-label="Share" onclick="said('sent')"><svg width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg></button></body></html>`,
  // Icon buttons with their words for screen readers under the icon: one pixel in size, and fully transparent. Before
  // them in no way, and after them, words that only hold "search": those are not what is meant.
  '/reader': `${head('Reader')}<h1>Wiki</h1><button onclick="said('searching')" style="width:44px;position:relative"><span style="display:block;width:20px;height:20px;margin:auto;background:#333"></span><span style="position:absolute;left:21px;top:21px;width:1px;height:1px;overflow:hidden;clip:rect(1px,1px,1px,1px)">Search</span></button>
<button onclick="said('saved')" style="width:44px;position:relative"><span style="position:absolute;inset:0;opacity:0">Save</span><span style="position:absolute;inset:8px;background:#333"></span></button>
<div style="height:1500px"></div><p>Research and researchers</p></body></html>`,
  // A long article that says the word many times, and after it in the page's source a sheet that says it once.
  '/many': `${head('Many')}<h1>Kettle</h1>${Array.from({ length: 150 }, (_, i) => `<p>Kettle number ${i + 1}</p>`).join('')}
<div role="dialog" aria-label="Search" style="position:fixed;inset:0;background:#fff;padding:16px;z-index:6"><p onclick="said('found')">Kettle descaler</p></div></body></html>`,
  // Words in a folded section, and words kept far outside the page.
  '/folded': `${head('Folded')}<h1>Wiki</h1><div style="content-visibility:hidden;height:80px"><p onclick="said('folded')">Early history</p></div><p style="position:fixed;left:-4000px;top:0" onclick="said('away')">Skip to content</p></body></html>`,
  // Words of a closed menu, fully transparent.
  '/clear': `${head('Clear')}<h1>Mail</h1><ul style="opacity:0"><li onclick="said('archived')">Archive</li></ul><button onclick="said('menu')">Menu</button></body></html>`,
  // A dialog over the page, the page dimmed behind it.
  '/dim': `${head('Dim')}<h1>Basket</h1><button id="pay" onclick="said('paid')">Pay now</button>
<div id="scrim" onclick="said('closed')" style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:5"></div>
<div role="dialog" aria-label="Cookies" style="position:fixed;left:20px;right:20px;top:200px;background:#fff;padding:16px;z-index:6"><p>We use cookies.</p><button onclick="said('agreed')">Agree</button></div></body></html>`,
  // A banner over a button that observe numbers.
  '/banner': `${head('Banner')}<h1>News</h1><button id="more" style="position:fixed;left:12px;bottom:12px;width:200px" onclick="said('more')">Read more</button>
<div id="ban" onclick="said('banner')" style="position:fixed;left:0;right:0;bottom:0;height:90px;background:#222;color:#fff;z-index:9">Subscribe to our letter</div></body></html>`,
  // Words far down the page, free there.
  // "Shared with you" comes first and only holds the words; the button reads just them.
  '/exact': `${head('Exact')}<h1>Files</h1><p onclick="said('heading')">Shared with you</p><button onclick="said('sent')">Share</button></body></html>`,
  '/far': `${head('Far')}<h1>Long</h1><div style="height:1800px"></div><button onclick="said('reached')">Far below</button><div style="height:300px"></div></body></html>`,
};
const server = http.createServer((req, res) => {
  const body = PAGES[new URL(req.url, 'http://x').pathname];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body || 'not found');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

async function withSession(device, fn) {
  const s = await startLocal({ url: `${base}/fab`, outDir: path.join(tmp, `${device}-${Math.random().toString(36).slice(2, 7)}`), device, browser: browserName, between: false });
  let seq = 0;
  const run = (c) => s.execute({ shot: false, ...c, seq: ++seq });
  const said = () => s.page().evaluate(() => document.getElementById('said').textContent).catch(() => '?');
  try { await fn(run, said, s); } finally { await s.close().catch(() => {}); }
}

for (const device of ['mobile', 'desktop']) {
  const tap = device === 'mobile' ? 'tap' : 'click';
  await withSession(device, async (run, said, s) => {
    const D = `[${device}] `;
    let r = await run({ action: tap, text: 'Share' });
    check(`${D}words that are only behind a button: nothing is tapped, and the result says what is in front`,
      !r.ok && /"Share" is on the page, but button "Add" is in front of it/.test(r.error || '') && /nothing was done/.test(r.error || '') && await said() === 'Nothing yet', JSON.stringify([r.ok, r.error, await said()]));
    r = await run({ action: 'observe' });
    r = await run({ action: tap, text: 'Share' });
    check(`${D}...and after observe it names the number to tap instead`, !r.ok && /button "Add" \(element \d+\) is in front of it/.test(r.error || '') && /\(tap \d+\)/.test(r.error || ''), r.error);

    await run({ action: 'goto', url: `${base}/two` });
    r = await run({ action: tap, text: 'Share' });
    check(`${D}words that fit two things, the first behind a button: the one a finger can reach is tapped`, r.ok && await said() === 'sent', JSON.stringify([r.ok, r.error, await said()]));
    check(`${D}...and the result names what was tapped`, /^button "Share"/.test(r.tapped || ''), r.tapped);

    await run({ action: 'goto', url: `${base}/part` });
    r = await run({ action: tap, text: 'Share with friends' });
    check(`${D}a button whose middle is covered is tapped where it is free`, r.ok && await said() === 'sent' && /^button "Share with friends"/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));
    r = await run({ action: tap, selector: '#wide' });
    check(`${D}...by a selector too`, r.ok && await said() === 'sent', JSON.stringify([r.ok, r.error, r.tapped, await said()]));

    await run({ action: 'goto', url: `${base}/card` });
    r = await run({ action: tap, text: 'Only two left' });
    check(`${D}words under a link stretched over its card: the tap is made, and the result says what it landed on`,
      r.ok && /#opened$/.test(s.page().url()) && /^link "Blue kettle", which lies over the words "Only two left" \(they show through it\)/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, s.page().url()]));

    await run({ action: 'goto', url: `${base}/icon` });
    r = await run({ action: tap, text: 'Share' });
    check(`${D}an icon button that carries the words as its name is found when no words on the screen can be reached`,
      r.ok && await said() === 'sent' && /^button "Share" \(no words on the screen read "Share"; this carries them as its name\)/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));

    await run({ action: 'goto', url: `${base}/reader` });
    r = await run({ action: tap, text: 'Search' });
    check(`${D}an icon button that keeps its words for screen readers in one pixel under its icon is tapped`,
      r.ok && await said() === 'searching' && /^button "Search"/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));
    r = await run({ action: tap, text: 'Save' });
    check(`${D}...and one whose words are transparent under it`, r.ok && await said() === 'saved' && /^button "Save"/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));

    await run({ action: 'goto', url: `${base}/many` });
    r = await run({ action: tap, text: 'Kettle' });
    check(`${D}words that a long page behind says many times: the one in the sheet in front is tapped`, r.ok && await said() === 'found' && /Kettle descaler"$/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));

    await run({ action: 'goto', url: `${base}/folded` });
    r = await run({ action: tap, text: 'Early history' });
    // (Browsers differ in whether the driver finds such words at all: folded away, or nothing to be seen.)
    check(`${D}words in a part that is folded away: nothing is tapped, and the result says so`, !r.ok && /folded away|^Nothing to be seen/.test(r.error || '') && await said() === 'Nothing yet', JSON.stringify([r.ok, r.error, r.tapped, await said()]));
    r = await run({ action: tap, text: 'Skip to content' });
    check(`${D}words that stay outside the window: not called done`, !r.ok && await said() === 'Nothing yet', JSON.stringify([r.ok, r.error, r.tapped, await said()]));
    if (device === 'mobile') {
      r = await run({ action: 'tap', x: 100, y: 5000 });
      check(`${D}a tap at a place outside the window says that it touched nothing`, /^nothing: that place is outside the window/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped]));
    }

    await run({ action: 'goto', url: `${base}/clear` });
    r = await run({ action: tap, text: 'Archive' });
    check(`${D}fully transparent words: nothing is tapped, and the result says that they cannot be seen`, !r.ok && /"Archive" is on the page but cannot be seen/.test(r.error || '') && await said() === 'Nothing yet', JSON.stringify([r.ok, r.error, await said()]));

    await run({ action: 'goto', url: `${base}/dim` });
    r = await run({ action: tap, text: 'Pay now' });
    check(`${D}words on a page dimmed behind a dialog: nothing is tapped (the tap would have closed the dialog)`, !r.ok && /"Pay now" is on the page, but .+ is in front of it/.test(r.error || '') && await said() === 'Nothing yet', JSON.stringify([r.ok, r.error, await said()]));
    r = await run({ action: tap, text: 'Agree' });
    check(`${D}...and what is in the dialog is tapped`, r.ok && await said() === 'agreed' && /^button "Agree"/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));

    await run({ action: 'goto', url: `${base}/exact` });
    r = await run({ action: tap, text: 'Share' });
    check(`${D}of two on the screen, the one that reads just the words is meant, not the one that only holds them`, r.ok && await said() === 'sent' && /^button "Share"/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));

    await run({ action: 'goto', url: `${base}/far` });
    r = await run({ action: tap, text: 'Far below' });
    check(`${D}words further down the page are scrolled to and tapped`, r.ok && await said() === 'reached' && /^button "Far below"/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));
    r = await run({ action: tap, text: 'No such words' });
    check(`${D}words that are nowhere: refused as before`, !r.ok && /^Nothing to be seen on the page reads "No such words"/.test(r.error || ''), r.error);

    await run({ action: 'goto', url: `${base}/banner` });
    r = await run({ action: 'observe' });
    const more = (r.elements || []).find((e) => e.name === 'Read more');
    check(`${D}observe marks the button under the banner as covered`, !!more && more.covered === true, JSON.stringify(r.elements));
    if (more && device === 'mobile') {
      r = await run({ action: 'tap', ref: more.ref });
      check(`${D}a number that something covers: tapped as before, and the result says what it landed on`,
        r.ok && await said() === 'banner' && new RegExp(`which is in front of element ${more.ref} there$`).test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));
      r = await run({ action: 'tap', x: 100, y: 40 });
      check(`${D}a tap at a place names what is there`, r.ok && typeof r.tapped === 'string' && r.tapped.length > 0, JSON.stringify([r.ok, r.tapped]));
      await run({ action: 'goto', url: `${base}/two` });
      r = await run({ action: 'human', do: 'tap', text: 'Share' });
      check(`${D}at a person's pace: the same choice, and named`, r.ok && await said() === 'sent' && /^button "Share"/.test(r.tapped || ''), JSON.stringify([r.ok, r.error, r.tapped, await said()]));
      r = await run({ action: 'longpress', text: 'Share' });
      // Only Chromium sends real touches: elsewhere the long press is refused in words, and then nothing was touched.
      check(`${D}a long press names what it pressed (where the browser has none: refused, and nothing named as touched)`,
        browserName === 'chromium' ? r.ok && /^button "Share"/.test(r.tapped || '') : !r.ok && /long press/i.test(r.error || '') && r.tapped === undefined, JSON.stringify([r.ok, r.error, r.tapped]));
      await run({ action: 'goto', url: `${base}/fab` });
      r = await run({ action: 'longpress', text: 'Share' });
      check(`${D}a long press on words behind a button is not made either`, !r.ok && /is in front of it/.test(r.error || '') && await said() === 'Nothing yet', JSON.stringify([r.ok, r.error, await said()]));
    }
  });
}

server.close();
await fs.rm(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
