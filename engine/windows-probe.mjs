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
const img = async (name, file) => { try { const b = (await fs.readFile(file)).toString('base64'); for (let i = 0; i < b.length; i += 6000) console.log(`IMG ${name} ${b.slice(i, i + 6000)}`); console.log(`IMGEND ${name}`); } catch (e) { log(`img-${name}`, { ERROR: String(e.message) }); } };
const fixture = pathToFileURL(path.join(here, 'test-pages', 'windows.html')).href;
const metrics = () => ({
  inner: [innerWidth, innerHeight], outer: [outerWidth, outerHeight], client: document.documentElement.clientWidth, dpr: devicePixelRatio,
  scrollbar: innerWidth - document.documentElement.clientWidth, screen: [screen.width, screen.height, screen.availWidth, screen.availHeight],
  forced: matchMedia('(forced-colors: active)').matches, dark: matchMedia('(prefers-color-scheme: dark)').matches,
  contrastMore: matchMedia('(prefers-contrast: more)').matches, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  canvas: getComputedStyle(document.querySelector('.swatch')).backgroundColor, canvasText: getComputedStyle(document.querySelector('.swatch')).color,
  bar: getComputedStyle(document.getElementById('bar')).backgroundColor, link: getComputedStyle(document.querySelector('a')).color,
  endRight: Math.round(document.getElementById('end').getBoundingClientRect().right),
});
const quick = process.env.PROBE_QUICK === '1';

const d = await step('helper-start', async () => { const x = await Desktop.start(); return x; });
if (!d) process.exit(1);
const info = await d.call('info');
log('info', { os: info.os, build: info.build, edge: info.edge, resolution: info.resolution, modes: info.modes, scale: info.scale, smoothing: info.fontSmoothing });
await d.call('capture', { file: path.join(out, 'desktop-start.jpg'), quality: 55 }); await img('desktop-start', path.join(out, 'desktop-start.jpg'));
await step('resolution-1920x1080', () => d.call('setResolution', { width: 1920, height: 1080 }));

let n = 0;
async function withEdge(name, launch, body, shots = true) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-edge-'));
  let ctx;
  await step(`${name}:launch`, async () => { ctx = await chromium.launchPersistentContext(dir, edgeLaunchOptions(launch)); return {}; });
  if (!ctx) return;
  try {
    const page = ctx.pages()[0] || await ctx.newPage();
    await page.goto(fixture, { waitUntil: 'load' }); await sleep(800);
    await step(`${name}:metrics`, () => page.evaluate(metrics));
    await d.call('focus', { maximize: true }); await sleep(500);
    if (shots) {
      const f = path.join(out, `${name}-screen.jpg`), g = path.join(out, `${name}-page.jpg`);
      await d.call('capture', { file: f, quality: 60 }); await img(`${name}-screen`, f);
      await page.screenshot({ path: g, type: 'jpeg', quality: 60, scale: 'device' }); await img(`${name}-page`, g);
    }
    if (body) await body(page, ctx);
  } finally { await ctx.close().catch(() => {}); await fs.rm(dir, { recursive: true, force: true }).catch(() => {}); }
}
const screenTo = async (name, q = 60) => { const f = path.join(out, `${name}.jpg`); await d.call('capture', { file: f, quality: q }); await img(name, f); };

await withEdge('plain', {}, async (page) => {
  if (quick) return;
  await step('zoom-in-keys', async () => { await d.call('keys', { vks: chordToVks('ctrl+plus') }); await d.call('keys', { vks: chordToVks('ctrl+plus') }); await sleep(700); return page.evaluate(metrics); });
  await screenTo('zoom125-screen');
  await d.call('keys', { vks: chordToVks('ctrl+0') }); await sleep(500);
  await step('select-open', async () => { await page.locator('#colour').click(); await sleep(700); await screenTo('select-open-screen'); const g = path.join(out, 'select-open-page.jpg'); await page.screenshot({ path: g, type: 'jpeg', quality: 60 }); await img('select-open-page', g); await page.keyboard.press('Escape'); return {}; });
  await step('print-preview-keys', async () => { await page.evaluate(() => scrollTo(0, 0)); await d.call('focus', {}); await d.call('keys', { vks: chordToVks('ctrl+p') }); await sleep(5000); await screenTo('print-preview-screen'); await d.call('keys', { vks: chordToVks('escape') }); await sleep(800); return {}; });
  await step('typing', async () => { await page.locator('#name').fill('Ada'); await page.locator('#pw').fill('not-a-real-secret'); await page.locator('#pw').scrollIntoViewIfNeeded(); await sleep(300); await screenTo('typed-screen'); return {}; });
  await step('text-security', async () => { await page.addStyleTag({ content: '#name{-webkit-text-security:disc !important}' }); await sleep(200); const g = path.join(out, 'masked.jpg'); await page.locator('#name').screenshot({ path: g, type: 'jpeg', quality: 80 }); await img('masked', g); return {}; });
  await step('date-picker', async () => { await page.locator('#date').focus(); await page.keyboard.press('F4'); await sleep(800); await screenTo('date-open-screen'); await page.keyboard.press('Escape'); return {}; });
});

if (!quick) {
  for (const pct of [125, 150, 175, 200]) {
    const r = await step(`scale-${pct}-os`, () => d.call('setScale', { percent: pct }, 60000));
    if (r && r.result === 'ok') await withEdge(`os${pct}`, {}, null, pct === 125 || pct === 150);
  }
  await step('scale-100-os', () => d.call('setScale', { percent: 100 }, 60000));
  await step('resolution-1366x768', () => d.call('setResolution', { width: 1366, height: 768 }));
  await withEdge('hd', {}, null, true);
  for (const pct of [125, 150]) { const r = await step(`hd-scale-${pct}`, () => d.call('setScale', { percent: pct }, 60000)); if (r && r.result === 'ok') await withEdge(`hd${pct}`, {}, null, false); }
  await step('scale-100-os', () => d.call('setScale', { percent: 100 }, 60000));
  await step('resolution-1920x1080', () => d.call('setResolution', { width: 1920, height: 1080 }));
}

const themes = (await d.call('themes').catch(() => [])) || [];
for (const t of themes.filter((x) => /Ease of Access/i.test(x.file)).slice(0, quick ? 1 : 4)) {
  const nm = path.basename(t.file, '.theme');
  await step(`theme-${nm}`, () => d.call('applyTheme', { file: t.file, highContrast: true }, 60000));
  await withEdge(`theme-${nm}`, {}, null, nm === 'hcblack' || nm === 'hcwhite');
}
const find = (re) => themes.find((t) => re.test(t.file));
if (!quick && find(/\\Themes\\dark\.theme$/i)) { await step('theme-dark', () => d.call('applyTheme', { file: find(/\\Themes\\dark\.theme$/i).file, highContrast: false }, 60000)); await withEdge('theme-dark', {}, null, true); }
if (find(/\\Themes\\aero\.theme$/i)) await step('theme-normal', () => d.call('applyTheme', { file: find(/\\Themes\\aero\.theme$/i).file, highContrast: false }, 60000));
await step('hc-spi-on', () => d.call('setHighContrast', { on: true, scheme: '' }));
await withEdge('hc-spi', {}, null, false);
await step('hc-spi-off', () => d.call('setHighContrast', { on: false, scheme: '' }));
await withEdge('after-hc', {}, null, false);
await d.stop();
console.log('PROBE done');
process.exit(0);
