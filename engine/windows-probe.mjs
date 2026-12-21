// Temporary probe: what can a GitHub Windows runner really do? (Removed once the mode is built.)
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { Desktop, chordToVks, edgeLaunchOptions } from './windows.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(process.env.OUT_DIR || 'probe-out');
await fs.mkdir(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (k, v) => console.log(`PROBE ${k} ${JSON.stringify(v)}`);
const step = async (name, fn) => {
  const t = Date.now();
  try { const v = await fn(); log(name, { ms: Date.now() - t, ...(v && typeof v === 'object' && !Array.isArray(v) ? v : { value: v }) }); return v; }
  catch (e) { log(name, { ms: Date.now() - t, ERROR: String(e.message || e).split('\n').slice(0, 3).join(' | ') }); return null; }
};
const fixture = pathToFileURL(path.join(here, 'test-pages', 'windows.html')).href;
const metrics = () => ({
  inner: [innerWidth, innerHeight], outer: [outerWidth, outerHeight], client: document.documentElement.clientWidth, dpr: devicePixelRatio,
  scrollbar: innerWidth - document.documentElement.clientWidth, screen: [screen.width, screen.height, screen.availWidth, screen.availHeight],
  forced: matchMedia('(forced-colors: active)').matches, dark: matchMedia('(prefers-color-scheme: dark)').matches,
  contrastMore: matchMedia('(prefers-contrast: more)').matches,
  canvas: getComputedStyle(document.querySelector('.swatch')).backgroundColor, canvasText: getComputedStyle(document.querySelector('.swatch')).color,
  vv: [visualViewport.width, visualViewport.height, visualViewport.scale], ua: navigator.userAgent,
  endRight: Math.round(document.getElementById('end').getBoundingClientRect().right),
  fonts: ['Segoe UI', 'Calibri', 'Arial', 'Times New Roman', 'Consolas', 'Segoe UI Emoji', 'Segoe UI Variable', 'Cambria', 'Verdana', 'Tahoma', 'Georgia', 'Courier New', 'Aptos', 'Bahnschrift'].filter((f) => {
    const c = document.createElement('canvas').getContext('2d'); c.font = '72px monospace'; const a = c.measureText('mmmmmmmmmmlli').width; c.font = `72px "${f}", monospace`; return c.measureText('mmmmmmmmmmlli').width !== a;
  }),
});

const d = await step('helper-start', async () => Desktop.start());
if (!d) process.exit(1);
await step('info', () => d.call('info'));
await step('fonts', async () => { const f = await d.call('fonts'); await fs.writeFile(path.join(out, 'fonts.json'), JSON.stringify(f, null, 1)); return { count: f.length, sample: f.slice(0, 400) }; });
await step('themes', () => d.call('themes'));
await step('windows-at-start', () => d.call('windows'));
await step('capture-desktop-start', () => d.call('capture', { file: path.join(out, '00-desktop-start.jpg') }));
for (const [w, h] of [[1366, 768], [1536, 864], [2560, 1440], [1280, 720], [1920, 1080]]) await step(`resolution-${w}x${h}`, () => d.call('setResolution', { width: w, height: h }));
await step('cleartype', () => d.call('setClearType'));

let n = 0;
async function withEdge(name, launch, body) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-edge-'));
  let ctx;
  await step(`${name}:launch`, async () => { ctx = await chromium.launchPersistentContext(dir, edgeLaunchOptions(launch)); return { browserNull: ctx.browser() === null, pages: ctx.pages().length }; });
  if (!ctx) return;
  try {
    const page = ctx.pages()[0] || await ctx.newPage();
    await step(`${name}:goto`, async () => { await page.goto(fixture, { waitUntil: 'load' }); await sleep(800); return { viewportSize: page.viewportSize() }; });
    await step(`${name}:metrics`, () => page.evaluate(metrics));
    const tag = `${String(++n).padStart(2, '0')}-${name}`;
    await step(`${name}:page-shot`, async () => { await page.screenshot({ path: path.join(out, `${tag}-page.png`), scale: 'device' }); return {}; });
    await step(`${name}:focus`, () => d.call('focus', { maximize: true }));
    await sleep(500);
    await step(`${name}:screen`, () => d.call('capture', { file: path.join(out, `${tag}-screen.png`) }));
    if (body) await body(page, ctx, tag);
  } finally { await step(`${name}:close`, async () => { await ctx.close(); return {}; }); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}

await withEdge('plain', {}, async (page, ctx, tag) => {
  await step('windows-with-edge', () => d.call('windows'));
  const cdp = await step('cdp', async () => ctx.newCDPSession(page));
  await step('print-cdp', async () => {
    const r = await cdp.send('Page.printToPDF', { displayHeaderFooter: true, printBackground: false, preferCSSPageSize: true });
    await fs.writeFile(path.join(out, 'print.pdf'), Buffer.from(r.data, 'base64'));
    return { bytes: Buffer.from(r.data, 'base64').length };
  });
  await step('screencast', async () => {
    let frames = 0;
    cdp.on('Page.screencastFrame', ({ sessionId }) => { frames++; cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {}); });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1 });
    await page.mouse.wheel(0, 600); await sleep(1000);
    await cdp.send('Page.stopScreencast');
    return { frames };
  });
  await step('fullpage-shot', async () => { await page.screenshot({ path: path.join(out, `${tag}-full.jpg`), fullPage: true, type: 'jpeg', quality: 70 }); return {}; });
  await step('element-shot', async () => { await page.locator('#colour').screenshot({ path: path.join(out, `${tag}-select.png`) }); return {}; });
  await page.evaluate(() => scrollTo(0, 0));
  // Real browser zoom through the keyboard
  await step('zoom-in-keys', async () => { await d.call('focus', {}); await d.call('keys', { vks: chordToVks('ctrl+plus') }); await d.call('keys', { vks: chordToVks('ctrl+plus') }); await sleep(700); return page.evaluate(metrics); });
  await step('zoom-screen', () => d.call('capture', { file: path.join(out, `${tag}-zoom125-screen.png`) }));
  await step('zoom-page-shot', async () => { await page.screenshot({ path: path.join(out, `${tag}-zoom125-page.png`), scale: 'device' }); return {}; });
  await step('zoom-reset-keys', async () => { await d.call('keys', { vks: chordToVks('ctrl+0') }); await sleep(500); return page.evaluate(metrics); });
  // A native dropdown, as Edge draws it
  await step('select-open', async () => { await page.locator('#colour').click(); await sleep(600); await d.call('capture', { file: path.join(out, `${tag}-select-open-screen.png`) }); await page.screenshot({ path: path.join(out, `${tag}-select-open-page.png`) }); await page.keyboard.press('Escape'); return {}; });
  // The real print preview
  await step('print-preview-keys', async () => { await d.call('focus', {}); await d.call('keys', { vks: chordToVks('ctrl+p') }); await sleep(4000); const r = await d.call('capture', { file: path.join(out, `${tag}-print-preview-screen.png`) }); const w = await d.call('windows'); await d.call('keys', { vks: chordToVks('escape') }); await sleep(800); return { ...r, windows: w.map((x) => x.title) }; });
  await step('after-preview', async () => { await d.call('capture', { file: path.join(out, `${tag}-after-preview-screen.png`) }); return page.evaluate(() => document.title); });
  // Emulated forced colours (the fallback if the real theme can't be applied)
  await step('forced-emulated', async () => { await page.emulateMedia({ forcedColors: 'active' }); await sleep(300); const m = await page.evaluate(metrics); await page.screenshot({ path: path.join(out, `${tag}-forced-emulated-page.png`) }); await page.emulateMedia({ forcedColors: null }); return m; });
  // A second, headless Edge alongside (for the engine's own rendering jobs)
  await step('tool-browser', async () => { const b = await chromium.launch({ channel: 'msedge', headless: true }); const p = await b.newPage(); await p.setContent('<h1>tool</h1>'); const t = await p.title(); const v = b.version(); await b.close(); return { version: v, t }; });
  // window.print() from the page: does it block?
  await step('window-print-hook', async () => {
    await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
    await page.locator('#print').click(); return { printed: await page.evaluate(() => window.__printed) };
  });
  // Typing and the password field
  await step('typing', async () => { await page.locator('#name').fill('Ada'); await page.locator('#pw').fill('not-a-real-secret'); await page.locator('#pw').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(out, `${tag}-typed-page.png`) }); return { echo: await page.locator('#echo').textContent() }; });
});

// Windows' own scale setting
await step('scale-125-os', () => d.call('setScale', { percent: 125 }));
await step('info-after-scale', async () => { const i = await d.call('info'); return { scale: i.scale, systemScale: i.systemScale, override: i.scaleOverride, resolution: i.resolution }; });
await withEdge('os125', {});
await step('scale-150-os', () => d.call('setScale', { percent: 150 }));
await withEdge('os150', {});
await step('scale-100-os', () => d.call('setScale', { percent: 100 }));
// Edge's own scale switch (the fallback)
await withEdge('flag125', { scaleFlag: 1.25 });
await withEdge('flag150', { scaleFlag: 1.5 });

// Contrast themes
const themes = (await d.call('themes').catch(() => [])) || [];
const hc = themes.find((t) => /hcblack/i.test(t.file)) || themes.find((t) => /Ease of Access/i.test(t.file));
await step('hc-spi-on', () => d.call('setHighContrast', { on: true, scheme: '' }));
await withEdge('hc-spi', {});
await step('hc-spi-off', () => d.call('setHighContrast', { on: false, scheme: '' }));
if (hc) {
  await step('hc-theme-on', () => d.call('applyTheme', { file: hc.file, highContrast: true }, 60000));
  await withEdge('hc-theme', {});
  const normal = themes.find((t) => /\\Themes\\aero\.theme$/i.test(t.file)) || themes.find((t) => /\\Themes\\/i.test(t.file));
  if (normal) await step('hc-theme-off', () => d.call('applyTheme', { file: normal.file, highContrast: false }, 60000));
  await step('info-after-hc', async () => { const i = await d.call('info'); return { highContrast: i.highContrast, sysColors: i.sysColors }; });
}
await step('capture-desktop-end', () => d.call('capture', { file: path.join(out, '99-desktop-end.jpg') }));
await d.stop();
console.log('PROBE done');
process.exit(0);
