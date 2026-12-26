#!/usr/bin/env node
// Self-test for the Windows mode (docs/windows.md), against a local fixture page whose behaviour is known.
//
// On a Windows machine it drives the real thing: Windows' own display settings, the installed Edge (BROWSER=firefox: the
// installed Firefox) in a real window, real key presses. Anywhere else it runs the same engine code as a stand-in (Chromium, everything
// emulated), which checks the plumbing but none of the Windows-specific facts.
//
//   node selftest-windows.mjs
//   SHOW_IMAGES=1 ...   also print a few result images into the log as base64 (for looking at CI runs)

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const E = (r) => { const c = (r && r.conditions) || {}; return { pc: c.device?.value, screen: c.screen?.value, scale: c.scale?.value, theme: c.colours?.theme, browserZoom: c.zoom?.value, pixelRatio: c.pixelRatio?.value, real: c.allReal, line: c.line }; };
import { startLocal } from './session.mjs';
import { Desktop } from './windows.mjs';
import { missing } from './conditions.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const real = process.platform === 'win32';
const browser = process.env.BROWSER === 'firefox' ? 'firefox' : 'edge', firefox = browser === 'firefox', Name = firefox ? 'Firefox' : 'Edge';
// Firefox draws the narrow scrollbar of Windows 11 over the page, and on the Windows 10 generation the wide one beside it.
const bar = !firefox || Number(os.release().split('.')[2]) < 22000, ZOOM = firefox ? 120 : 125;
const SECRET = 'Tr0ub4dor&3 horse';   // a made-up value; the test checks it never reaches a result
const server = http.createServer(async (req, res) => {
  try { res.setHeader('content-type', 'text/html'); res.end(await fs.readFile(path.join(here, 'test-pages', path.basename(req.url.split('?')[0]) || 'windows.html'))); }
  catch { res.statusCode = 404; res.end('not found'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const out = process.env.OUT_DIR ? path.resolve(process.env.OUT_DIR) : await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-selftest-win-'));
await fs.mkdir(out, { recursive: true });

let failures = 0, seq = 0;
const check = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${detail})` : ''}`);
  if (!cond) failures++;
};
const onlyReal = (name, cond, detail) => (real ? check(name, cond, detail) : console.log(`SKIP  ${name}  (needs a real Windows machine)`));
const exists = (p) => fs.stat(p).then(() => true, () => false);
const dirOf = (n) => path.join(out, String(n).padStart(4, '0'));
const show = async (label, file) => {
  if (!process.env.SHOW_IMAGES || !(await exists(file))) return;
  const b64 = (await fs.readFile(file)).toString('base64');
  for (let i = 0; i < b64.length; i += 60000) console.log(`IMG ${label} ${b64.slice(i, i + 60000)}`);
  console.log(`IMGEND ${label}`);
};

// The page is opened from a file, the way a desktop shortcut to a single-file app opens it.
const s = await startLocal({
  outDir: out, os: 'windows', browser, device: 'desktop', file: 'files/windows.html', filesDir: path.join(here, 'test-pages'), folder: 'Bridge self-test',
  secrets: { values: { LOGIN: SECRET, ELSEWHERE: 'only-for-another-site' }, sites: { LOGIN: ['file', '127.0.0.1'], ELSEWHERE: ['example.org'] } },
});
const unstamped = [];
const run = async (c) => {
  const r = await s.execute({ ...c, seq: ++seq });
  if (!r.ok) console.log(`      ${c.action} error: ${r.error}`);
  const gaps = missing(r.conditions);
  if (r.ok && gaps.length) unstamped.push(`${c.action}: ${gaps.join(',')}`);
  return r;
};
// The test's own look into the page. Not a command: a session that types secrets refuses "evaluate" (below).
const value = async (script) => s.page().evaluate(script);
const ref = (obs, test) => (obs.elements || []).find(test)?.ref;

try {
  const env = s.environment();
  console.log(`browser-bridge Windows selftest: ${env.os} / ${env.browser}${real ? '' : ' (stand-in)'}, results in ${out}`);
  console.log(`ENV ${JSON.stringify(env)}`);

  // 1. A page opened from a file, in a real maximized Edge window.
  let obs = await run({ action: 'observe', screen: true });
  check('observe works', obs.ok && (obs.elements || []).length > 4, JSON.stringify(obs.error));
  check('page opened from a file in the Documents folder', /^file:\/\/\/.*Bridge%20self-test\/windows\.html$/.test(obs.url), obs.url);
  check('result says what PC this is', E(obs) && E(obs).pc === 'desktop' && E(obs).scale === 100 && E(obs).browserZoom === 100, JSON.stringify(E(obs)));
  onlyReal('real machine: 1920x1080 screen, pixel ratio 1', E(obs).screen === '1920x1080' && E(obs).pixelRatio === 1, JSON.stringify(E(obs)));
  onlyReal(`real ${Name}, set by Windows, nothing approximated`, env.real && (firefox ? /Mozilla Firefox \d+/ : /Microsoft Edge \d+/).test(env.browser) && !obs.approximations, JSON.stringify([env.browser, obs.approximations]));
  console.log('    STAMP ' + obs.conditions?.line);
  const cnd = obs.conditions || {};
  check('the stamp names Windows, the browser, window, scale, scrollbar and contrast', missing(cnd).length === 0 && /\d+x\d+/.test(cnd.window.value) && cnd.scale.value === 100 && cnd.contrast.value === 'off', JSON.stringify(cnd));
  onlyReal('the stamp says every condition was real', cnd.allReal === true && cnd.scrollbar.how === 'real' && (bar ? cnd.scrollbar.value >= 12 : cnd.scrollbar.value === 0) && /(Edge|Firefox) \d+/.test(cnd.browser.value) && /build \d+/.test(cnd.os.value), cnd.line);
  if (!real) check('a stand-in says its conditions are emulated', cnd.allReal === false && cnd.scale.how === 'emulated' && cnd.browser.how === 'emulated', cnd.line);
  onlyReal(bar ? 'Windows scrollbar takes up space (about 15px)' : 'Firefox draws its scrollbar over the page, as on Windows 11', bar ? obs.scrollbarWidth >= 12 && obs.scrollbarWidth <= 20 : !obs.scrollbarWidth, String(obs.scrollbarWidth));
  if (bar) onlyReal('the 100vw bar is reported as reaching under the scrollbar', (obs.underScrollbar?.elements || []).some((e) => /bar/.test(e.element)), JSON.stringify(obs.underScrollbar));
  onlyReal('whole-screen picture taken', await exists(path.join(dirOf(seq), 'screen.jpg')));
  await show('desktop-screen', path.join(dirOf(seq), 'screen.jpg'));
  await show('desktop-page', path.join(dirOf(seq), 'shot.jpg'));
  { const r = await run({ action: 'matrix' }); check('matrix (several emulated devices side by side) is refused in words on a real PC', !r.ok && /the Windows mode has one real screen/.test(r.error || ''), r.error); }
  {
    // Tabs and the clock work in the Windows mode as in the others.
    let r = await run({ action: 'tab', value: 'new' });
    check('tab new: a second tab in the same window, in front', r.ok && r.tabs?.open === 2 && r.tabs.list[1].front, JSON.stringify(r.tabs || r.error));
    r = await run({ action: 'tab', value: 'close' });
    check('tab close: back on the first tab', r.ok && r.tabs?.open === 1, JSON.stringify(r.tabs || r.error));
    r = await run({ action: 'clock', value: 'set', to: '2031-05-05T12:00' });
    const at = await value('new Date().getFullYear()');
    check('clock set: the page is at that time, and the stamp says so', r.ok && at === 2031 && /the page's clock .* ahead \(emulated\)/.test(r.conditions?.line || ''), JSON.stringify([r.clock || r.error, at]));
    r = await run({ action: 'clock', value: 'real' });
    check('clock real: back on the real time', r.ok && !r.conditions?.clock, JSON.stringify(r.clock || r.error));
  }
  onlyReal('Windows fonts: Segoe UI is installed and used', await value(`document.fonts.check('16px "Segoe UI"') && document.fonts.check('16px Calibri')`));

  // 2. Typing, and what may not be typed.
  let r = await run({ action: 'type', selector: '#name', value: 'Ada' });
  check('typing into a field works', r.ok && (await value(`document.querySelector('#echo').textContent`)).includes('Ada'));
  r = await run({ action: 'type', selector: '#pw', value: 'hunter2-plain' });
  check('plain text is refused in a password field', !r.ok && /secret/.test(r.error || ''), r.error);
  check('...and nothing was typed', (await value(`document.querySelector('#pw').value`)) === '');
  r = await run({ action: 'type', selector: '#pw', secret: 'ELSEWHERE' });
  check('a secret is refused on a site it is not listed for', !r.ok && /may only be typed on/.test(r.error || ''), r.error);
  r = await run({ action: 'type', selector: '#pw', secret: 'NOPE' });
  check('an unknown secret says how to add it', !r.ok && /NOPE=.*BRIDGE_SECRETS/.test(r.error || ''), r.error);

  r = await run({ action: 'type', selector: '#pw', secret: 'LOGIN' });
  const pwDir = dirOf(seq);
  check('a secret is typed into the password field', r.ok && r.typed === '[secret LOGIN]' && (await value(`document.querySelector('#pw').value.length`)) === SECRET.length, JSON.stringify([r.error, r.typed]));
  check('pictures are still published (the field shows dots)', r.files.includes('shot.jpg') && !r.withheld);
  await show('secret-dots', path.join(pwDir, 'shot.jpg'));
  // Once a secret has been typed, nothing a command supplies runs in the page: a script could return the value
  // in a form that can't be recognised (here: backwards).
  r = await run({ action: 'evaluate', script: `[...document.querySelector('#pw').value].reverse().join('')` });
  check('after a secret, evaluate is refused', !r.ok && /secret has been typed/.test(r.error || '') && r.value === undefined && !JSON.stringify(r).includes([...SECRET].reverse().join('')), JSON.stringify([r.error, r.value]));
  r = await run({ action: 'inject', css: '[data-bridge-secret]{-webkit-text-security:none !important}' });
  check('...and so is inject with css (it could undo the dots)', !r.ok && /secret has been typed/.test(r.error || ''), r.error);
  r = await run({ action: 'inject', html: [{ selector: '#echo', html: '<img src=x onerror="document.title=document.querySelector(\'#pw\').value">' }] });
  check('...and inject with html, and render', !r.ok && !(await run({ action: 'render', html: '<p>x</p>' })).ok, r.error);
  check('...the field is still drawn as dots and the title untouched', (await value(`getComputedStyle(document.querySelector('#pw')).webkitTextSecurity === 'disc' || document.querySelector('#pw').type === 'password'`)) && !(await value('document.title')).includes(SECRET));
  r = await run({ action: 'inject', hide: ['#nothing-here'], text: [{ selector: '#nothing-here', text: 'x' }] });
  check('inject that only hides or sets text still works', r.ok, r.error);
  obs = await run({ action: 'observe' });
  check('observe after a secret: published, value absent', obs.ok && obs.files.includes('shot.jpg') && !(await fs.readFile(path.join(dirOf(seq), 'result.json'), 'utf8')).includes(SECRET));

  // The fixture echoes the name field into the page as readable text: a secret typed there is on show.
  r = await run({ action: 'type', selector: '#name', secret: 'LOGIN' });
  const shown = dirOf(seq);
  check('a secret the page shows as text is drawn as dots there, and the picture is published', r.ok && !r.withheld && (await exists(path.join(shown, 'shot.jpg'))) && (await value(`[...document.querySelectorAll('span[data-bridge-secret]')].filter((e) => getComputedStyle(e).webkitTextSecurity === 'disc').length`)) > 0, JSON.stringify([r.withheld, r.files]));
  check('...and the value is replaced in the text results', !(await fs.readFile(path.join(shown, 'result.json'), 'utf8')).includes(SECRET) && JSON.stringify((await run({ action: 'observe' })).elements || []).includes('[secret LOGIN]') && !(await fs.readFile(path.join(dirOf(seq), 'result.json'), 'utf8')).includes(SECRET));
  r = await run({ action: 'print' });
  check('...and the printed pages do not contain it', r.ok && !JSON.stringify(r.print).includes(SECRET) && !(await fs.readFile(path.join(dirOf(seq), 'print.txt'), 'utf8')).includes(SECRET), JSON.stringify(r.files));
  // Where it can't be drawn as dots (the page title, the address), pictures are withheld instead.
  await value(`document.title = document.querySelector('#name').value`);   // as a page's own script might
  r = await run({ action: 'observe' });
  check('a secret in the page title: pictures withheld', r.ok && !!r.withheld && !r.files.some((f) => /\.(jpg|png|pdf)$/.test(f)) && !(await exists(path.join(dirOf(seq), 'shot.jpg'))), JSON.stringify([r.withheld, r.files]));
  await value(`document.title = 'Windows fixture'`);
  r = await run({ action: 'type', selector: '#name', value: 'Ada' });
  check('once it is gone from the page, pictures come back', r.ok && !r.withheld && r.files.includes('shot.jpg'), JSON.stringify(r.withheld));
  let leaked = [];
  const scan = async (d) => { for (const e of await fs.readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) await scan(p); else if (/\.(json|txt|md)$/.test(e.name) && (await fs.readFile(p, 'utf8')).includes(SECRET)) leaked.push(p); } };
  await scan(out);
  check('no text result anywhere contains the secret', leaked.length === 0, leaked.join(', '));

  // 3. Printing through the browser's own print engine.
  r = await run({ action: 'print' });
  const pd = dirOf(seq);
  check('print: PDF and page images come back', r.ok && r.print?.pages >= 2 && (await exists(path.join(pd, 'print.pdf'))) && (await exists(path.join(pd, 'print', 'page-01.jpg'))), JSON.stringify(r.print || r.error));
  check('print: the print stylesheet applied (paper-only line is there, screen-only bar is not)', /only on paper/.test(await fs.readFile(path.join(pd, 'print.txt'), 'utf8').catch(() => '')));
  check('print: US Letter by default, as in the print dialog', /Letter/.test(r.print?.sheet || ''), r.print?.sheet);
  await show('print-page-1', path.join(pd, 'print', 'page-01.jpg'));
  r = await run({ action: 'print', paper: 'a4', landscape: 1 });
  check('print: paper=a4 landscape', r.ok && /A4, landscape/.test(r.print?.sheet || ''), r.print?.sheet);
  r = await run({ action: 'click', selector: '#print' });
  check('a page that prints itself: pages are made instead of a dialog', r.ok && !!r.printRequested && r.files.includes('print.pdf'), JSON.stringify([r.printRequested, r.printError, r.files]));

  // 4. Edge's own zoom, and clicking while zoomed.
  r = await run({ action: 'browserzoom', percent: ZOOM });
  check(`browser zoom ${ZOOM}%`, r.ok && E(r).browserZoom === (real ? ZOOM : 100) || (!real && r.ok), JSON.stringify([r.error, E(r)]));
  onlyReal(`zoom ${ZOOM}%: the page sees a pixel ratio of ${ZOOM / 100} and a narrower window`, Math.abs(E(r).pixelRatio - ZOOM / 100) < 0.01 && r.layoutViewport[0] <= 1600, JSON.stringify([E(r), r.layoutViewport]));
  await show('zoom125', path.join(dirOf(seq), 'shot.jpg'));
  obs = await run({ action: 'observe' });
  const agree = ref(obs, (e) => e.type === 'checkbox');
  r = await run({ action: 'click', ref: agree });
  check('clicking lands on the right element while zoomed', r.ok && (await value(`document.querySelector('#agree').checked`)) === true, JSON.stringify([agree, r.error, E(r)]));
  obs = await run({ action: 'observe' });
  const box = (obs.elements || []).find((e) => e.type === 'checkbox')?.box;
  if (box) {
    await value(`(addEventListener('click', (e) => { window.__hit = [e.clientX, e.clientY, e.target.id || e.target.tagName]; }, { once: true, capture: true }), 1)`);
    r = await run({ action: 'click', x: box[0] + box[2] / 2, y: box[1] + box[3] / 2 });
    check('clicking a position (page pixels) lands there while zoomed', r.ok && (await value(`document.querySelector('#agree').checked`)) === false, JSON.stringify([box, await value('window.__hit'), await value(`(() => { const b = document.querySelector('#agree').getBoundingClientRect(); return [b.x, b.y, b.width, scrollY]; })()`), r.error, E(r).browserZoom]));
  }
  r = await run({ action: 'hover', selector: '#name' });
  check('hovering while zoomed', r.ok, r.error);
  r = await run({ action: 'zoom', selector: '#name' });
  check('element close-up while zoomed', r.ok && (await exists(path.join(dirOf(seq), 'zoom.jpg'))), r.error);
  await show('zoom125-element', path.join(dirOf(seq), 'zoom.jpg'));
  r = await run({ action: 'scroll', dy: 400 });
  check('wheel scrolling while zoomed', r.ok && r.scrollY > 100, String(r.scrollY));
  r = await run({ action: 'browserzoom', percent: 100 });
  check('browser zoom back to 100%', r.ok && E(r).browserZoom === 100, JSON.stringify(E(r)));

  // 5. A laptop: Windows' own display scale at 125%.
  r = await run({ action: 'device', name: 'laptop' });
  check('device laptop: 125% scale', r.ok && E(r).scale === 125 && E(r).pixelRatio === 1.25, JSON.stringify([r.error, E(r), r.approximations]));
  onlyReal('125% set in Windows itself, page is 1528px wide', !r.approximations && r.layoutViewport[0] >= 1500 && r.layoutViewport[0] <= 1540, JSON.stringify([r.approximations, r.layoutViewport]));
  onlyReal('the page is told the scaled screen size (1536x864)', (await value('screen.width + "x" + screen.height')) === '1536x864');
  r = await run({ action: 'screen' });
  onlyReal('whole-screen picture at 125%', r.ok && r.files.includes('screen.jpg'), r.error);
  await show('laptop-screen', path.join(dirOf(seq), 'screen.jpg'));
  r = await run({ action: 'watch', ms: 800 });
  check('watch (frame recording) works in the real window', r.ok && r.files.includes('filmstrip.jpg'), r.error);
  r = await run({ action: 'fullpage' });
  check('full-page picture', r.ok && r.files.includes('full.jpg'), r.error);
  await show('laptop-fullpage', path.join(dirOf(seq), 'full.jpg'));
  console.log('    (scrollbar after the full-page picture restored by: ' + (r.scrollbarRestoredBy || 'not needed') + ')');
  r = await run({ action: 'observe' });
  onlyReal('straight after a full-page picture the window still has its scrollbar', !bar || r.scrollbarWidth >= 12, String(r.scrollbarWidth));
  r = await run({ action: 'zoom', selector: 'h1' });
  r = await run({ action: 'inspect', selector: 'h1' });
  r = await run({ action: 'livescroll', distance: 600 });
  check('livescroll (recorded scrolling) works in the real window', r.ok && r.files.includes('sheet.jpg'), r.error);
  r = await run({ action: 'observe' });
  onlyReal('after recordings and full-page pictures the window still has its scrollbar', !bar || r.scrollbarWidth >= 12, String(r.scrollbarWidth));

  // 6. A screen Windows can't scale that far: said, not hidden.
  r = await run({ action: 'device', name: '1366x768@150' });
  check('1366x768 at 150%: the page gets the pixel ratio', r.ok && E(r).pixelRatio === 1.5, JSON.stringify([r.error, E(r)]));
  console.log('    STAMP ' + r.conditions?.line);
  onlyReal('1366x768 at 150%: the stamp labels the scale as approximate, not real', r.conditions.scale.how === 'approximate' && r.conditions.allReal === false, r.conditions.line);
  onlyReal('...and the result says Windows itself refused, and what was done instead', (r.approximations || []).some((a) => /would not go to 150%/.test(a)), JSON.stringify(r.approximations));
  if (!real) check('stand-in says it is a stand-in', (r.approximations || []).some((a) => /standing in/.test(a)), JSON.stringify(r.approximations));
  await show('hd150', path.join(dirOf(seq), 'shot.jpg'));

  // 7. A contrast theme, then back to a normal desktop.
  r = await run({ action: 'device', name: 'desktop' });
  r = await run({ action: 'theme', name: 'aquatic' });
  check('contrast theme: the page sees forced colours', r.ok && (await value(`matchMedia('(forced-colors: active)').matches`)) === true, r.error);
  onlyReal('contrast theme set in Windows itself', !r.approximations && /Aquatic/.test(E(r).theme), JSON.stringify([r.approximations, E(r)]));
  console.log('    STAMP ' + r.conditions?.line);
  onlyReal('the stamp says contrast is on and real', /Aquatic/.test(r.conditions.contrast.value) && r.conditions.contrast.how === 'real', r.conditions.line);
  r = await run({ action: 'screen' });
  await show('aquatic-screen', path.join(dirOf(seq), 'screen.jpg'));
  r = await run({ action: 'theme', name: 'dark' });
  check('dark mode: the page sees prefers-color-scheme: dark', r.ok && (await value(`matchMedia('(prefers-color-scheme: dark)').matches`)) === true, r.error);
  r = await run({ action: 'theme', name: 'light' });
  check('back to the light theme', r.ok && (await value(`matchMedia('(forced-colors: active)').matches`)) === false && (await value(`matchMedia('(prefers-color-scheme: dark)').matches`)) === false, r.error);
  onlyReal('animations are on, as on a PC out of the box', (await value(`matchMedia('(prefers-reduced-motion: reduce)').matches`)) === false);

  // 8. Window sizes, real keys, the browser's own print preview.
  if (real || !firefox) {
  r = await run({ action: 'window', size: 'half' });
  check('window half: about half the screen wide', r.ok && r.layoutViewport[0] > 900 && r.layoutViewport[0] < 980, JSON.stringify([r.error, r.layoutViewport]));
  r = await run({ action: 'window', size: 'maximized' });
  check('window maximized again', r.ok && r.layoutViewport[0] > 1800, JSON.stringify([r.error, r.layoutViewport]));
  }
  if (real) {
    r = await run({ action: 'keys', keys: 'ctrl+p', waitMs: 3500 });
    check('real key presses: Ctrl+P opens the print preview (see screen.jpg)', r.ok && r.files.includes('screen.jpg'), r.error);
    await show('print-preview', path.join(dirOf(seq), 'screen.jpg'));
    r = await run({ action: 'keys', keys: 'escape' });
    r = await run({ action: 'keys', keys: 'alt+f4' });
    check('keys that would close the window are not sent', !r.ok && /not sent/.test(r.error || ''), r.error);
  } else {
    r = await run({ action: 'keys', keys: 'ctrl+p' });
    check('stand-in: real keys say they need a real Windows machine', !r.ok && /real Windows machine/.test(r.error || ''), r.error);
  }

  // 9. A web address works as before; restart gives a fresh browser back at the file.
  r = await run({ action: 'goto', url: `${base}/windows.html` });
  check('goto a web address', r.ok && r.url.startsWith(base), r.error);
  r = await run({ action: 'restart' });
  check('restart: the browser reopened at the starting page', r.ok && r.url.startsWith('file:///') && (await value(`document.querySelector('#name').value`)) === '', JSON.stringify([r.error, r.url]));
  await value(`localStorage.setItem('bridge-kept', 'yes')`);
  r = await run({ action: 'restart' });
  check('restart keeps what the page saved (same profile)', r.ok && (await value(`localStorage.getItem('bridge-kept')`)) === 'yes', r.error);
  r = await run({ action: 'restart', new: 1 });
  check('restart new=1: an empty profile, like another computer', r.ok && (await value(`localStorage.getItem('bridge-kept')`)) === null, r.error);
  r = await run({ action: 'screen' });
  await show('after-restart-screen', path.join(dirOf(seq), 'screen.jpg'));
  if (real) {
    // Windows' notices are windows of its own; one from the browser (pin me to the taskbar) would lie over the page.
    const d = await Desktop.start(), up = (await d.call('windows')).filter((w) => /ShellExperienceHost/i.test(w.process) && w.state !== 'minimized');
    d.stop();
    if (up.length) console.log('      windows of the shell:', JSON.stringify(up));
    check('no notice of Windows lies over the page', !up.some((w) => /notification/i.test(w.title)), JSON.stringify(up));
  }
  r = await run({ action: 'swipe', direction: 'up' });
  check('swipe on a PC scrolls with the wheel', r.ok && /wheel/.test(r.method || '') && r.scrollY > 50, JSON.stringify([r.method, r.scrollY]));
} catch (e) {
  failures++;
  console.log(`FAIL  self-test stopped: ${e.stack || e}`);
} finally {
  await s.close().catch(() => {});
  server.close();
}
check('every result carries a complete conditions stamp', unstamped.length === 0, unstamped.join('; '));
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
