#!/usr/bin/env node
// Self-test for the device matrix and the older-iOS list (matrix.mjs, docs/matrix.md), against a local page.
// No network.
//
//   - matrix: the page on a small iPhone, a large one, an Android phone and a tablet; one picture with all four at
//     their true sizes and one per device; what the layout check finds on each; what differs between them
//     (wider than the screen only on the small one, a small tap target only on the phones); the session is back
//     where it was afterwards
//   - devices of one's own choice; an unknown device stops the step before anything changes
//   - an older iOS: which features of the page's style sheets and markup Safari on that iOS lacks, with the
//     version each came in; a prefixed twin makes a feature count as covered; comments are not styles; a style
//     sheet that cannot be read is said
//
//   node selftest-matrix.mjs        (BROWSER=webkit|firefox for another Linux browser)
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startLocal } from './session.mjs';

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-matrix-test-'));
const browserName = process.env.BROWSER || 'chromium';
let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 1500)})` : ''}`); if (!cond) failures++; };

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Shop</title>
<link rel="stylesheet" href="/site.css"><link rel="stylesheet" href="/gone.css">
<style>
body{font:16px Arial,sans-serif;margin:12px;color:#111;background:#fff}
.banner{width:400px;background:#dde;padding:8px 0}
.more{display:inline-block;font-size:14px;line-height:20px}
@media (min-width:700px){.more{padding:14px 20px}.cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}}
.card:has(img){border:1px solid #999}
.price{user-select:none}
.bar{backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px)}
.wrap{container-type:inline-size}
@container (min-width:300px){.inner{color:#111}}
/* .old{color:light-dark(#000,#fff)} */
</style></head><body>
<h1>Shop</h1><div class="banner">A banner that is 400 px wide</div>
<p><a class="more" href="/more">More</a></p>
<div class="cols"><div class="card wrap"><p class="inner">Blue kettle</p><p class="price">19.00</p></div><div class="card"><p>Red kettle</p></div></div>
<div popover id="tip">A tip</div><div class="bar">Bar</div>
</body></html>`;
const CSS = `h1{text-wrap:balance}
.tip{anchor-name:--tip}
@media (width >= 600px){h1{font-size:40px}}
.text{hyphens:auto;-webkit-hyphens:auto}`;
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname;
  if (p === '/site.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(CSS); }
  if (p === '/gone.css') { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  return res.end(PAGE);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
// The size of a JPEG, from its header.
const sizeOf = async (file) => { const b = await fs.readFile(file); for (let i = 2; i < b.length - 9;) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)]; i += 2 + b.readUInt16BE(i + 2); } return null; };

const out = path.join(tmp, 'main');
const s = await startLocal({ url: `${base}/`, outDir: out, device: 'mobile', browser: browserName });
let seq = 0;
const run = (c) => s.execute({ ...c, seq: ++seq });
const J = (x) => JSON.stringify(x);
console.log(`the device matrix (${browserName}); results in ${tmp}`);
try {
  await run({ action: 'scroll', dy: 40 });
  const before = await s.page().evaluate(() => [innerWidth, innerHeight]);
  let r = await run({ action: 'matrix' });
  const m = r.matrix || {}, dir = path.join(out, String(seq).padStart(4, '0'));
  check('matrix: a small iPhone, a large one, an Android phone and a tablet, each at its own window size', r.ok && J((m.devices || []).map((d) => [d.device, d.role, d.window])) === J([['iPhone SE (3rd gen)', 'a small iPhone', [375, 667]], ['iPhone 15 Pro Max', 'a large iPhone', [430, 739]], ['Pixel 7', 'an Android phone', [412, 839]], ['iPad (gen 7)', 'a tablet', [810, 1080]]]), J(m.devices || r.error));
  const sheet = r.ok ? await sizeOf(path.join(dir, 'matrix.jpg')).catch(() => null) : null;
  const each = r.ok ? await Promise.all(m.devices.map((d) => sizeOf(path.join(dir, d.picture)).catch(() => null))) : [];
  check(`one picture shows all four next to each other at their true relative sizes (${sheet ? sheet.join('x') : 'none'}), and each device has its own picture`, r.ok && r.files[0] === 'matrix.jpg' && r.files.length === 5 && sheet && sheet[0] > 375 + 430 + 412 + 810 && sheet[0] < 2300 && sheet[1] > 1080 && sheet[1] < 1220 && J(each) === J([[375, 667], [430, 739], [412, 839], [810, 1080]]), J([r.files, sheet, each]));
  check('each device has what the layout check found on it', r.ok && m.devices.every((d) => typeof d.layout === 'string' && typeof d.found === 'number'), J(m.devices));
  check('what differs is said: the page is wider than the screen only on the small iPhone', r.ok && m.devices[0].overflow > 20 && m.devices.slice(1).every((d) => d.overflow === 0) && m.differences.some((x) => /the page is wider than the screen only on iPhone SE \(3rd gen\) \(by \d+ px\): it scrolls sideways there/.test(x)), J([m.devices?.map((d) => d.overflow), m.differences]));
  check('...and a tap target that is too small only on the phones', r.ok && m.differences.some((x) => /^only on iPhone SE \(3rd gen\) and iPhone 15 Pro Max and Pixel 7: 1 tap target under 44 px$/.test(x)), J(m.differences));
  const after = await s.page().evaluate(() => [innerWidth, innerHeight]);
  check('afterwards the session is back on its own device at the same address, and says that the page was loaded again', r.ok && r.device === 'mobile' && J(after) === J(before) && s.page().url() === `${base}/` && /back on mobile, at the same address \(the page was loaded again/.test(m.back) && /mobile \(emulated\)/.test(r.conditions.line), J([r.device, before, after, m.back]));

  const old = m.olderIos || {};
  const names = (old.uses || []).map((u) => `${u.feature}@${u.since}`);
  check('an older iOS, in words: the features this page uses that Safari on iOS 15 lacks, newest first, with the version each came in', r.ok && J(names) === J(['user-select without -webkit-user-select@27.3', 'anchor positioning@26', 'text-wrap: balance or pretty@17.5', 'the popover attribute@17', 'media queries written with < and >@16.4', 'container queries (@container)@16']) && /on an iPhone that stops at iOS 15, 6 things this page uses are missing: user-select without -webkit-user-select \(iOS 27\.3\), anchor positioning \(iOS 26\)/.test(old.line), J([names, old.line]));
  check('...a prefixed twin counts as covered, a rule inside a comment is no rule, and what iOS 15 has is not listed', !names.some((n) => /backdrop-filter|hyphens|light-dark|:has/.test(n)), J(names));
  check('...it says what the list is and is not, which iPhones stop where, and which style sheet could not be read', (old.notes || []).some((n) => /An older iOS cannot be run here/.test(n)) && old.notes.some((n) => /iPhone 6s, 7 and the first SE stop at iOS 15; iPhone 8 and X stop at iOS 16/.test(n)) && old.notes.some((n) => /1 style sheet could not be read.*gone\.css/.test(n)) && old.scanned.sheets === 1, J([old.notes, old.scanned]));

  r = await run({ action: 'compat', ios: 17 });
  check('compat ios=17: only what came after iOS 17', r.ok && J(r.compat.uses.map((u) => u.feature)) === J(['user-select without -webkit-user-select', 'anchor positioning']) && r.compat.uses[0].effect && !r.files.length, J(r.compat || r.error));
  r = await run({ action: 'compat', ios: 14 });
  check('compat ios=14 reaches further back (:has(), a plain backdrop-filter stays covered)', r.ok && r.compat.uses.some((u) => u.feature === ':has()' && u.since === 15.4) && !r.compat.uses.some((u) => /backdrop/.test(u.feature)), J(r.compat || r.error));
  r = await run({ action: 'compat', ios: 3 });
  check('an iOS version that makes no sense is refused in words', r.ok === false && /compat takes the iOS version/.test(r.error), r.error);

  r = await run({ action: 'matrix', devices: ['iPhone 8', 'laptop'], ios: 0 });
  check('devices of one\'s own choice, and without the older-iOS list', r.ok && J(r.matrix.devices.map((d) => [d.device, d.role, d.window[0]])) === J([['iPhone 8', null, 375], ['laptop', null, r.matrix.devices[1].window[0]]]) && r.matrix.devices[1].window[0] > 1000 && !r.matrix.olderIos && r.files.length === 3, J(r.matrix || r.error));
  // Conditions in force go through the matrix and are still in force afterwards (found on a public page: a text size
  // was gone, without a word, after a matrix with a laptop in it, and each page jumped as its text grew after loading).
  if (browserName === 'chromium') {
    const px = () => s.page().evaluate(() => parseFloat(getComputedStyle(document.querySelector('h1, p, a, button') || document.body).fontSize));
    const px0 = await px();
    await run({ action: 'colors', value: 'dark' });
    await run({ action: 'textsize', value: '150' });
    r = await run({ action: 'matrix', devices: ['iPhone 8', 'laptop'], ios: 0 });
    check('with larger text in force: the laptop column says that it does not hold there, the phone column says nothing', r.ok && !r.matrix.devices[0].notThere && /text size 150% does not hold on this device/.test(J(r.matrix.devices[1].notThere)), J(r.matrix?.devices?.map((d) => d.notThere) || r.error));
    check('...and afterwards the session still has its larger text and dark colours, in the page and in the stamp', r.ok && Math.abs((await px()) - px0 * 1.5) < 0.6 && /text size 150% \(approximate\)/.test(r.conditions.line) && /dark colours/.test(r.conditions.line), J([px0, await px(), r.conditions?.line]));
    check('...and no page of the matrix is reported as jumping because its text grew after it had loaded', !(r.between?.events || []).some((e) => e.kind === 'jump'), J((r.between?.events || []).map((e) => e.words)));
    r = await run({ action: 'device', name: 'laptop' });
    check('device laptop with larger text in force: the result says that the text size does not hold there and is dropped', r.ok && /text size 150% does not hold on this device.*no longer in force/.test(J(r.live?.said)) && !/text size/.test(r.conditions.line), J([r.live, r.conditions?.line]));
    await run({ action: 'device', name: 'mobile' });
    await run({ action: 'colors', value: 'light' });
  }
  r = await run({ action: 'matrix', devices: ['iPhone 8', 'Nokia 3310'] });
  check('an unknown device stops the step before anything changes', r.ok === false && /Unknown device "Nokia 3310"/.test(r.error) && J(await s.page().evaluate(() => [innerWidth, innerHeight])) === J(before), r.error);
} finally { await s.close(); }

server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
