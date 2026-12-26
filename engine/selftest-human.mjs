#!/usr/bin/env node
// Self-test of the actions carried out at a person's pace (human.mjs), against a page that records what it
// receives: every pointer position, key press, wheel event and press of the button (test-pages/human.html).
// First the plans themselves (pure, seeded), then the real thing in a browser.
//
//   node selftest-human.mjs            # chromium; on Windows, real Edge in a real window
//   BROWSER=firefox|webkit node selftest-human.mjs

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { startLocal } from './session.mjs';
import { movePlan, typePlan, scrollPlan, seeded } from './human.mjs';
import { onWindows } from './windows.mjs';
import { ownDrag } from './gestures.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
let failures = 0, seq = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${detail})` : ''}`); if (!cond) failures++; };
const mean = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const sd = (a) => Math.sqrt(mean(a.map((x) => (x - mean(a)) ** 2)));
// Greatest distance of a path from the straight line between its ends.
const bow = (pts) => { const [a, b] = [pts[0], pts[pts.length - 1]]; const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return Math.max(...pts.map((p) => Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len)); };

// ------------------------------------------------------------------ the plans
{
  const near = movePlan({ x: 100, y: 100 }, { x: 160, y: 120 }, { rand: seeded(1) }), far = movePlan({ x: 100, y: 100 }, { x: 1100, y: 700 }, { rand: seeded(1) });
  check('a longer move takes longer, and none is instant or endless', near.ms >= 140 && far.ms > near.ms * 1.5 && far.ms < 2000, `${near.ms} ms, ${far.ms} ms`);
  const pts = far.points.map((p) => [p.x, p.y]);
  check('the path bows away from the straight line', bow([[100, 100], ...pts]) > 15, `bow ${bow([[100, 100], ...pts]).toFixed(1)} px`);
  const speeds = far.points.slice(1).map((p, i) => Math.hypot(p.x - far.points[i].x, p.y - far.points[i].y) / Math.max(1, p.t - far.points[i].t));
  const third = Math.floor(speeds.length / 3);
  check('it speeds up, then slows down', mean(speeds.slice(third, 2 * third)) > mean(speeds.slice(0, third)) * 1.5 && mean(speeds.slice(third, 2 * third)) > mean(speeds.slice(-third)) * 1.5);
  const last = far.points[far.points.length - 1];
  check('it ends exactly on the target (after a small overshoot on a long move)', last.x === 1100 && last.y === 700 && far.points.some((p) => p.x > 1100.5));
  check('the same seed gives the same plan; another seed, another path', JSON.stringify(movePlan({ x: 0, y: 0 }, { x: 500, y: 300 }, { rand: seeded(7) })) === JSON.stringify(movePlan({ x: 0, y: 0 }, { x: 500, y: 300 }, { rand: seeded(7) })) && JSON.stringify(movePlan({ x: 0, y: 0 }, { x: 500, y: 300 }, { rand: seeded(8) })) !== JSON.stringify(movePlan({ x: 0, y: 0 }, { x: 500, y: 300 }, { rand: seeded(7) })));
  const text = 'Hello there, this is a sentence. And another one!';
  const typed = typePlan(text, { rand: seeded(3) });
  const gaps = typed.keys.slice(1).map((k) => k.wait);
  const afterStop = typed.keys.filter((k, i) => i && /[.,!]/.test(text[i - 1])).map((k) => k.wait), midWord = typed.keys.filter((k, i) => i && /[a-z]/.test(text[i - 1]) && /[a-z]/.test(text[i])).map((k) => k.wait);
  check('typing has a rhythm: gaps differ, about 50 words a minute, longer after punctuation', sd(gaps) > 40 && mean(midWord) > 120 && mean(midWord) < 400 && mean(afterStop) > mean(midWord) * 1.4, `mid-word ${Math.round(mean(midWord))} ms, after punctuation ${Math.round(mean(afterStop))} ms`);
  const long = typePlan('x'.repeat(2000), { rand: seeded(3) });
  check('a very long text is typed faster rather than for minutes, and says so', long.ms <= 22000 && long.hurried === true, `${long.ms} ms`);
  const sc = scrollPlan(2400, { rand: seeded(5), viewportHeight: 800 });
  check('scrolling comes in strokes that add up exactly, each tailing off', sc.ticks.reduce((s, t) => s + t.dy, 0) === 2400 && sc.strokes >= 3 && sc.strokes <= 8 && sc.ticks[0].dy > sc.ticks[5].dy, `${sc.strokes} strokes`);
  check('scrolling up is the same in reverse', scrollPlan(-900, { rand: seeded(5) }).ticks.reduce((s, t) => s + t.dy, 0) === -900);
  check('a page that stands at half a pixel is scrolled all the way: 3244.5 px take 3245, a whole number takes itself', scrollPlan(-3244.5, { rand: seeded(5) }).ticks.reduce((s, t) => s + t.dy, 0) === -3245 && scrollPlan(1800, { rand: seeded(5) }).ticks.reduce((s, t) => s + t.dy, 0) === 1800);
  // Found on GitHub's machine: about one plan in 800 ended with a movement of one pixel the other way, to make the sum
  // come out. At the top of a page the browser had already cut the excess off, so the page ended one pixel down.
  let wrongWay = 0, inexact = 0;
  for (let seed = 1; seed <= 4000; seed++) {
    const d = (seed % 2 ? -1 : 1) * (1 + (seed * 37) % 4500), plan = scrollPlan(d, { rand: seeded(seed), viewportHeight: 900 });
    if (plan.ticks.some((t) => t.dy * d <= 0)) wrongWay++;
    if (plan.ticks.reduce((s, t) => s + t.dy, 0) !== d) inexact++;
  }
  check('no planned scroll has a movement the other way or of nothing, whatever the distance (4000 plans)', wrongWay === 0 && inexact === 0, `${wrongWay} with a movement the wrong way, ${inexact} not adding up`);
}

// ------------------------------------------------------------------ in a browser
const server = http.createServer(async (req, res) => { res.setHeader('content-type', 'text/html'); res.end(await fs.readFile(path.join(here, 'test-pages', 'human.html'))); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const out = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-human-'));
const browser = process.env.BROWSER || 'chromium';
const s = await startLocal({
  url: `http://127.0.0.1:${server.address().port}/`, outDir: out, device: 'desktop', ...(onWindows ? { os: 'windows', browser: process.env.BROWSER || 'edge' } : { browser }),
  secrets: { values: { LOGIN: 'correct horse battery' }, sites: { LOGIN: ['127.0.0.1'] } },
});
const run = (c) => s.execute({ seq: ++seq, ...c });
const log = () => s.page().evaluate(() => JSON.parse(JSON.stringify(window.__log)));
const clear = () => s.page().evaluate(() => { const l = window.__log; l.moves = []; l.keys = []; l.wheels = []; l.clicks = []; });
const said = () => s.page().evaluate(() => document.getElementById('said').textContent);
const recording = browser === 'chromium' || onWindows;

try {
  // An ordinary hover lands on the button in one jump; a hand travels there.
  await clear();
  let r = await run({ action: 'human', do: 'move', selector: '#plain' });
  let l = await log();
  const path1 = l.moves.map((m) => [m[0], m[1]]);
  check('move: the page sees the pointer travel (many positions over time, along a bowed path)', r.ok && l.moves.length > 12 && l.moves[l.moves.length - 1][2] - l.moves[0][2] > 120 && bow(path1) > 2, `${l.moves.length} positions, bow ${path1.length ? bow(path1).toFixed(1) : 0} px, ${r.error || ''}`);
  check('the result says what was done and how long it took', r.human?.did === 'move' && r.human.ms > 100 && r.human.distance > 50 && r.files.includes('shot.jpg'), JSON.stringify(r.human));

  await clear();
  r = await run({ action: 'human', do: 'click', selector: '#plain' });
  l = await log();
  const [down, up] = [l.clicks.find((c) => c[0] === 'down'), l.clicks.find((c) => c[0] === 'up')];
  check('click: pressed, held a moment, released; the page reacted', r.ok && await said() === 'plain clicked' && down && up && up[1] - down[1] >= 40 && up[1] - down[1] < 400, `held ${down && up ? up[1] - down[1] : '?'} ms`);

  // The menu opens only after the pointer has rested on the button for 300 ms.
  r = await run({ action: 'human', do: 'hover', selector: '#products' });
  l = await log();
  check('hover: stays until something appears, and says how long that took', r.ok && l.menuOpened === 1 && r.human.appeared === 'something appeared' && r.human.ms + r.human.waitedMs >= 300 && r.human.waitedMs < 1500, JSON.stringify(r.human));
  r = await run({ action: 'human', do: 'click', selector: '#item2' });
  l = await log();
  check('the pointer goes on from the button into the menu without the menu closing', r.ok && await said() === 'chose Chairs' && l.menuClosed === 0, `said "${await said()}", closed ${l.menuClosed}`);
  r = await run({ action: 'human', do: 'move', selector: '#said' });
  await new Promise((res) => setTimeout(res, 400));
  r = await run({ action: 'human', do: 'hover', selector: '#products', until: '#item1' });
  check('hover until a named element shows', r.ok && r.human.appeared === '"#item1" appeared', JSON.stringify(r.human));
  r = await run({ action: 'human', do: 'hover', selector: '#plain', timeoutMs: 700 });
  check('hovering something with no menu says nothing appeared (and is not an error)', r.ok && r.human.appeared === false && /nothing appeared within/.test(r.note || ''), JSON.stringify([r.human, r.note, r.error]));

  await clear();
  const sentence = 'Dear team, see you at 10. Thanks!';
  r = await run({ action: 'human', do: 'type', selector: '#note', value: sentence });
  l = await log();
  const times = l.keys.filter((k) => k[0] === 'note').map((k) => k[1]);
  const keyGaps = times.slice(1).map((t, i) => t - times[i]);
  check('type: the field received the text, key by key over seconds', r.ok && await s.page().evaluate(() => document.getElementById('note').value) === sentence && times.length === sentence.length && times[times.length - 1] - times[0] > 3000, `${times.length} keys in ${times.length ? times[times.length - 1] - times[0] : 0} ms; ${r.error || ''}`);
  check('the gaps between keys vary like a person\'s', sd(keyGaps) > 30 && Math.min(...keyGaps) > 15 && Math.max(...keyGaps) > 1.4 * [...keyGaps].sort((a, b) => a - b)[keyGaps.length >> 1], `mean ${Math.round(mean(keyGaps))} ms, spread ${Math.round(sd(keyGaps))} ms`);
  r = await run({ action: 'human', do: 'type', selector: '#note', value: 'Replaced' });
  check('typing again replaces what was there, as "type" does', r.ok && await s.page().evaluate(() => document.getElementById('note').value) === 'Replaced');
  r = await run({ action: 'human', do: 'type', selector: '#pw', value: 'plain text' });
  check('plain text is still refused in a password field', !r.ok && /password/.test(r.error || ''), r.error);
  r = await run({ action: 'human', do: 'type', selector: '#pw', secret: 'LOGIN' });
  l = await log();
  check('a secret can be typed at a person\'s pace; the result shows only its name', r.ok && r.typed === '[secret LOGIN]' && l.keys.filter((k) => k[0] === 'pw').length === 21 && !JSON.stringify(r).includes('correct horse') && await s.page().evaluate(() => document.getElementById('pw').value) === 'correct horse battery', `${r.error || ''} ${JSON.stringify(r.human)}`);
  r = await run({ action: 'human', do: 'type', selector: '#pw', secret: 'LOGIN', clip: 1 });
  check('a secret is not recorded while it is typed', !r.ok && /not recorded/.test(r.error || ''), r.error);

  r = await run({ action: 'human', do: 'drag', from: { selector: '#box' }, to: { selector: '#zone' } });
  l = await log();
  check('drag: pressed, carried along a path, dropped on the target', r.ok && l.drag && l.drag.inside === true && l.drag.moves > 15 && l.drag.ms > 400 && await said() === 'box dropped in the zone', JSON.stringify([l.drag, r.error]));
  if (browser === 'firefox' && onWindows) {
    const answers = [];
    for (const step of [{ action: 'human', do: 'drag' }, { action: 'drag' }]) answers.push(await run({ ...step, from: { selector: '#card' }, to: { selector: '#bin' } }));
    l = await log();
    check('drag: the installed Firefox takes up what it carries itself and does not drop it, and both steps say so', l.dragstart === 1 && !l.dropped && answers.every((x) => !x.ok && /^Picked up and carried, but not dropped.*--browser edge/.test(x.error || '')), JSON.stringify([l.dragstart, l.dropped, ...answers.map((x) => x.error)]));
  } else if (browser === 'chromium' || onWindows) {
    r = await run({ action: 'human', do: 'drag', from: { selector: '#card' }, to: { selector: '#bin' } });
    l = await log();
    check('drag: the browser\'s own drag and drop works too', r.ok && l.dragstart === 1 && l.dropped === 'card', JSON.stringify([l.dragstart, l.dropped, r.error]));
    // How it is told whether the browser took it up: a real drag, and a press that never becomes one.
    const page = s.page(), at = async (q) => { const b = await page.locator(q).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const card = await at('#card'), bin = await at('#bin'), carry = (letGo) => async () => { await page.mouse.move(card.x, card.y); await page.mouse.down(); await page.mouse.move(bin.x, bin.y, { steps: 12 }); if (letGo) await page.mouse.up(); return 'done'; };
    const real = await ownDrag(page, carry(true)), stuck = await ownDrag(page, carry(false)); await page.mouse.up();
    const left = await page.evaluate(() => typeof window.__bridgeDrag);
    check('a drag the browser finished is told from one it only took up, and nothing of the watching stays in the page', real.started && real.ended && real.did === 'done' && stuck.started && !stuck.ended && left === 'undefined', JSON.stringify({ real, stuck, left }));
  }

  // Bringing the target into the window moves the thing itself: it is pressed where it is then. (The press went where it
  // had been, onto the bare page, and the step said it was done.)
  const lay = (gap) => s.page().evaluate((g) => {
    document.getElementById('far')?.remove();
    const d = document.createElement('div'); d.id = 'far'; d.innerHTML = '<div id="thing">thing</div><div id="place">place</div>';
    document.body.appendChild(d); window.__far = {};
    const css = (el, top) => { el.style.cssText = `position:absolute;left:300px;top:${top}px;width:120px;height:60px;background:#cde`; };
    const thing = document.getElementById('thing'), place = document.getElementById('place');
    css(thing, innerHeight - 200); css(place, innerHeight - 200 + g);
    thing.addEventListener('mousedown', (e) => { e.preventDefault(); window.__far.pressed = true; });
    addEventListener('mouseup', (e) => { const b = place.getBoundingClientRect(); window.__far.on = e.clientX > b.left && e.clientX < b.right && e.clientY > b.top && e.clientY < b.bottom; }, { once: true });
    scrollTo(0, 0);
  }, gap);
  for (const step of [{ action: 'human', do: 'drag' }, { action: 'drag' }]) {
    await lay(450);
    r = await run({ ...step, from: { selector: '#thing' }, to: { selector: '#place' } });
    const near = await s.page().evaluate(() => ({ ...window.__far, y: scrollY }));
    check(`${step.do ? 'drag at a person\'s pace' : 'drag'}: a target below the window is scrolled to, and the thing is still pressed and dropped on it`, r.ok && near.pressed === true && near.on === true && near.y > 0, JSON.stringify([near, r.error]));
    await lay(3000);
    r = await run({ ...step, from: { selector: '#thing' }, to: { selector: '#place' } });
    const apart = await s.page().evaluate(() => window.__far);
    check('...and one too far away to be in the window with it is refused, with nothing pressed', !r.ok && /^Nothing was dragged: the two ends are too far apart/.test(r.error || '') && !apart.pressed, JSON.stringify([apart, r.error]));
  }
  await s.page().evaluate(() => { document.getElementById('far').remove(); scrollTo(0, 0); });

  await clear();
  const from = await s.page().evaluate(() => scrollY);   // a drag can have moved the page
  r = await run({ action: 'human', do: 'scroll', dy: 1800 });
  l = await log();
  const pauses = l.wheels.slice(1).map((w, i) => w[1] - l.wheels[i][1]).filter((g) => g > 200).length;
  check('scroll: many small wheel movements in strokes with pauses, ending where asked', r.ok && l.wheels.length > 12 && pauses >= 1 && Math.abs(r.human.reached - from - 1800) < 120, `${l.wheels.length} wheel events, ${pauses} pauses, from ${from}, reached ${r.human?.reached}; ${r.error || ''}`);
  r = await run({ action: 'human', do: 'scroll', selector: '#late' });
  l = await log();
  check('scroll to an element: it comes into view, and what loads on the way has loaded', r.ok && l.lazy >= 1 && await s.page().evaluate(() => { const b = document.getElementById('late').getBoundingClientRect(); return b.top > 0 && b.bottom < innerHeight; }), `lazy ${l.lazy}, ${r.error || ''}`);
  r = await run({ action: 'human', do: 'scroll', to: 'top' });
  check('scroll back to the top', r.ok && r.human.reached === 0, JSON.stringify(r.human));

  if (recording) {
    r = await run({ action: 'human', do: 'move', selector: '#said' });
    await new Promise((res) => setTimeout(res, 400));
    r = await run({ action: 'human', do: 'hover', selector: '#products', clip: 1 });
    check('clip=1: the same action comes back with a filmstrip of what moved, and the end state', r.ok && r.files.includes('filmstrip.jpg') && r.files.includes('shot.jpg') && r.human?.appeared === 'something appeared' && r.watch?.realMs >= r.human.ms, JSON.stringify([r.files, r.human, r.watch?.realMs, r.error]));
    r = await run({ action: 'watch', after: { action: 'human', do: 'drag', from: { selector: '#box' }, to: { x: 300, y: 300 } }, max: 8 });
    check('watch can record a human action as its trigger', r.ok && r.files.includes('filmstrip.jpg') && /drag at a person's pace/.test(r.watch?.what || ''), JSON.stringify([r.watch?.what, r.error]));
  }
  r = await run({ action: 'human', do: 'juggle' });
  check('an unknown intent is refused with the list of known ones', !r.ok && /move \| click \| hover \| type \| drag \| scroll/.test(r.error || ''), r.error);
  r = await run({ action: 'human', do: 'drag', from: { selector: '#box' } });
  check('a drag without a destination says what is missing', !r.ok && /where to drop it/.test(r.error || ''), r.error);
} finally {
  await s.close();
  server.close();
  await fs.rm(out, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
