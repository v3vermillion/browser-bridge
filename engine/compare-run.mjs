// Before/after jobs: `bridge.py compare ...` (a job with "compare"). See docs/compare.md.
//
// The same pages, on the same devices and browsers, under the same conditions, on two versions; then what
// changed (compare.mjs). Works in every mode of the shared device-and-conditions base: Linux browsers with an
// emulated device, and real Microsoft Edge on Windows ("os": "windows").
//
// Job:
//   { "compare": { "before": <version>, "after": <version> }, "pages": ["", "pricing.html"],
//     "devices": [...], "browsers": [...], "os": "windows", "capture": { "hide": [...], "waitMs": 800 },
//     "steps": [...], "twice": true, "theme": "...", "zoom": 100, "brief": "...", "notes": "..." }
//   <version>: a web address, or { "sent": "before" | "after", "name": "what to call it" }: files the client put
//   on the job's own branch (bj-<label>) under before/ or after/. They are served to the browser from this
//   machine at http://127.0.0.1, the same address for both versions. Never a path on this machine.
//   "pages": for a web address, each is resolved against it ("" is the address itself); for sent files, each is
//   a file among them (default: the only file, or index.html).
//   "twice": the before version is loaded twice, and what differs between those two loads is not counted.
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { snapshotInPage, compareVersions, report } from './compare.mjs';
import { emulatedDeviceStamp, resolveDevice, MEASURE } from './conditions.mjs';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const slug = (s) => String(s).toLowerCase().replace(/^https?:\/\//, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';
const nowIso = () => new Date().toISOString();
const oneLine = (e) => String(e?.message || e).split('\n')[0];
const MAX_PICTURE = 16000;   // device pixels: a browser cannot draw a taller picture in one piece

// Where each of two versions of a page lives: their addresses without the part they share at the end
// (https://example.org/v1/docs/a.html and .../v2/docs/a.html live at .../v1/ and .../v2/).
export function homes(before, after) {
  try {
    const a = new URL(before), b = new URL(after);
    if (!/^https?:$/.test(a.protocol) || !/^https?:$/.test(b.protocol)) return null;
    const pa = a.pathname.split('/'), pb = b.pathname.split('/');
    while (pa.length > 1 && pb.length > 1 && pa.at(-1) === pb.at(-1)) { pa.pop(); pb.pop(); }
    const [ha, hb] = [`${a.origin}${pa.join('/')}/`, `${b.origin}${pb.join('/')}/`];
    return ha === hb ? null : [ha, hb];
  } catch { return null; }
}

// ---------------------------------------------------------------------------- files sent with the job
const PART = /^(?![. ]+$)[A-Za-z0-9 ._()@+,=~-]{1,120}$/;
// Copies before/ and after/ from the job's branch into `dest`. Only ordinary files with plain names; a branch
// cannot name a place outside `dest`, and a link in it is not followed (blobs are read, nothing is checked out).
export async function fetchSent(label, dest, { repo = process.env.REPO_DIR || process.env.GITHUB_WORKSPACE || path.resolve(here, '..'), remote = 'origin' } = {}) {
  const git = (args) => run('git', ['-C', repo, ...args], { maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' });
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(String(label))) throw new Error('The files for this comparison were not found: the run label is not a plain name.');
  try { await git(['fetch', '-q', '--depth', '1', remote, `+refs/heads/bj-${label}:refs/bridge/job`]); }
  catch (e) { throw new Error(`The files for this comparison were not found (branch bj-${label}): ${oneLine(e.stderr?.toString() || e)}`); }
  const list = (await git(['ls-tree', '-r', '-z', 'refs/bridge/job', '--', 'before', 'after'])).stdout.toString('utf8').split('\0').filter(Boolean);
  let total = 0, count = 0;
  for (const line of list) {
    const [meta, file] = [line.slice(0, line.indexOf('\t')), line.slice(line.indexOf('\t') + 1)];
    const [mode, type, sha] = meta.split(' ');
    const parts = file.split('/');
    if (type !== 'blob' || !/^100(644|755)$/.test(mode) || !parts.every((p) => PART.test(p)) || parts.some((p) => /^\.git$/i.test(p))) throw new Error(`"${file.slice(0, 120)}" among the sent files is not an ordinary file with a plain name; nothing was opened.`);
    const data = (await git(['cat-file', 'blob', sha])).stdout;
    total += data.length; count++;
    if (count > 400 || total > 25 * 1024 * 1024) throw new Error('Too much was sent for one comparison (at most 400 files, 25 MB).');
    const to = path.join(dest, ...parts);
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.writeFile(to, data);
  }
  return count;
}

const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  otf: 'font/otf', txt: 'text/plain; charset=utf-8', xml: 'application/xml', pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', wasm: 'application/wasm', webmanifest: 'application/manifest+json' };
// Serves one of the two sent folders at a time, at one address, so the two versions differ in nothing but content.
export async function serveSent(root) {
  let side = 'before';
  const missing = [];
  const server = http.createServer(async (req, res) => {
    try {
      const base = path.join(root, side);
      let file = path.join(base, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (file !== base && !file.startsWith(base + path.sep)) { res.writeHead(403); return res.end(); }
      let st = await fs.stat(file).catch(() => null);
      if (st?.isDirectory()) { file = path.join(file, 'index.html'); st = await fs.stat(file).catch(() => null); }
      const real = st ? await fs.realpath(file) : null;
      if (!st?.isFile() || !(real === await fs.realpath(base) || real.startsWith(await fs.realpath(base) + path.sep))) { missing.push(`${side}: ${req.url.slice(0, 120)}`); res.writeHead(404, { 'content-type': 'text/plain' }); return res.end('not among the sent files'); }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(await fs.readFile(file));
    } catch { res.writeHead(400); res.end(); }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { origin: `http://127.0.0.1:${server.address().port}`, use: (s) => { side = s; }, missing, close: () => new Promise((ok) => server.close(ok)) };
}

// ---------------------------------------------------------------------------- reading the job
function readJob(raw) {
  const c = raw.compare;
  if (!c || typeof c !== 'object' || c.before === undefined || c.after === undefined) throw new Error('"compare" needs "before" and "after".');
  const version = (v, side) => {
    if (typeof v === 'string') v = { url: v };
    if (v && v.sent !== undefined) {
      if (v.sent !== side) throw new Error(`The ${side} version's "sent" must be "${side}".`);
      return { sent: side, name: String(v.name || `the ${side} files`).replace(/\s+/g, ' ').slice(0, 120) };
    }
    if (!v || !/^https?:\/\//i.test(String(v.url || ''))) throw new Error(`The ${side} version must be a web address (http:// or https://) or files sent with the job, not a path on the machine that runs the browser.`);
    return { url: String(v.url), name: String(v.name || v.url).replace(/\s+/g, ' ').slice(0, 200) };
  };
  const before = version(c.before, 'before'), after = version(c.after, 'after');
  const pages = (Array.isArray(raw.pages) && raw.pages.length ? raw.pages : [null]).map((p) => (p === null ? null : String(p)));
  if (pages.length > 12) throw new Error('At most 12 pages per comparison.');
  for (const p of pages) if (p && (/^[a-z][a-z0-9+.-]*:/i.test(p) || p.startsWith('//'))) throw new Error(`A page is a path within each version ("pricing.html", "/about"), not a full address: ${p.slice(0, 80)}`);
  return { before, after, pages, twice: raw.twice !== false, steps: Array.isArray(raw.steps) ? raw.steps : [] };
}
// Where a page of a version is: its address, given the place sent files are served from.
function addressOf(version, page, origin, sentFiles) {
  if (version.url) return page ? new URL(page, version.url).href : version.url;
  const files = sentFiles[version.sent];
  const file = (page || (files.length === 1 ? files[0] : 'index.html')).replace(/^\/+/, '');
  return `${origin}/${file.split('/').map(encodeURIComponent).join('/')}`;
}

// ---------------------------------------------------------------------------- taking one version of one page
// Linux: a browser engine with the device emulated; a fresh context for every take.
async function linuxTaker(raw) {
  const { ENGINES, normalizeJob, openVariant, preparePage, runSteps } = await import('./capture.mjs');
  const job = normalizeJob({ url: 'http://127.0.0.1/', preset: 'glance', devices: raw.devices || ['desktop'], browsers: raw.browsers, capture: raw.capture });
  const open = new Map();
  return {
    browsers: job.browsers, devices: job.devices.map((d) => d.name),
    async take({ browserName, deviceName, url, steps, scratch }) {
      if (!open.has(browserName)) {
        const opts = browserName === 'chromium' && process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : {};
        open.set(browserName, await ENGINES[browserName].launch(opts));
      }
      const browser = open.get(browserName), device = job.devices.find((d) => d.name === deviceName), cap = job.capture;
      const network = { failedRequests: [], httpErrors: [], blockedWrites: [], consoleErrors: [], pageErrors: [] };
      const { context, page } = await openVariant(browser, browserName, device, cap, network);
      try {
        const resp = await page.goto(url, { waitUntil: 'load', timeout: cap.timeoutMs });
        await preparePage(page, cap);
        const stepLog = steps.length ? await runSteps(page, steps, cap, scratch, []) : [];
        const conditions = emulatedDeviceStamp('linux', { system: `${os.type()} ${os.release()}`, browser: browserName, version: browser.version(), device: device.name, touch: !!device.hasTouch, measured: await page.evaluate(MEASURE) });
        const snap = await page.evaluate(snapshotInPage);
        const tall = Math.floor(MAX_PICTURE / (snap.pixelRatio || 1));
        const png = await page.screenshot({ fullPage: true, type: 'png', animations: cap.animations, ...(snap.page[1] > tall ? { clip: { x: 0, y: 0, width: snap.page[0], height: tall } } : {}) });
        return { snap, png, conditions, status: resp?.status() ?? null, finalUrl: page.url(), problems: [...network.httpErrors.map((e) => `HTTP ${e.status} for ${e.url}`), ...network.failedRequests.map((e) => `could not load ${e.url}`)], failedSteps: stepLog.filter((x) => !x.ok && !/Optional/.test(x.note || '')).map((x) => `step ${x.index + 1} (${x.action}): ${x.error}`) };
      } finally { await context.close(); }
    },
    caveats: [],
    close: async () => { for (const b of open.values()) await b.close().catch(() => {}); },
  };
}

// Windows: real Edge in a real window (the session engine). Every take starts Edge again with an empty profile,
// so each version is seen as on a first visit and nothing one version stored reaches the other.
async function windowsTaker(raw) {
  const { startLocal } = await import('./session.mjs');
  const { resolveTheme } = await import('./windows.mjs');
  if (raw.browsers && raw.browsers.some((b) => b !== 'edge')) throw new Error('A Windows comparison runs Microsoft Edge only ("browsers": ["edge"], or leave it out).');
  const devices = (raw.devices && raw.devices.length ? raw.devices : ['desktop']).map((d) => resolveDevice('windows', String(d)).name);
  resolveTheme(raw.theme);
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-compare-win-'));
  let s = null, seq = 0, now = null;
  const act = async (c) => { const r = await s.execute({ ...c, seq: ++seq, shot: false }); if (!r.ok) throw new Error(r.error); return r; };
  return {
    browsers: ['edge'], devices,
    async take({ deviceName, url, steps }) {
      let r;
      if (!s) { s = await startLocal({ outDir: work, os: 'windows', device: deviceName, url, theme: raw.theme, zoom: raw.zoom, hide: raw.capture?.hide || [], blockWrites: raw.capture?.blockWrites !== false }); now = deviceName; this.caveats = s.environment()?.caveats || []; }
      else {
        if (now !== deviceName) { await act({ action: 'device', name: deviceName }); now = deviceName; }
        await act({ action: 'restart', new: 1, url });
        if (raw.zoom && Number(raw.zoom) !== 100) await act({ action: 'browserzoom', percent: raw.zoom });
      }
      const failedSteps = [];
      for (const [i, st] of steps.entries()) { r = await s.execute({ ...st, seq: ++seq, shot: false }); if (!r.ok) failedSteps.push(`step ${i + 1} (${st.action}): ${r.error}`); }
      r = await act({ action: 'wait', ms: Number(raw.capture?.waitMs) || 300 });
      const file = path.join(work, `take-${seq}.png`);
      const { snap, note } = await s.describedPicture(snapshotInPage, file);
      const png = await fs.readFile(file);
      await fs.rm(file, { force: true });
      return { snap, png, conditions: r.conditions, status: null, finalUrl: r.url, problems: [], failedSteps, note, approximations: [...(r.approximations || []), 'compared at the window\'s width with its scrollbar out of the way, as Edge draws a whole-page picture'] };
    },
    caveats: [],
    close: async () => { if (s) await s.close().catch(() => {}); await fs.rm(work, { recursive: true, force: true }).catch(() => {}); },
  };
}

// ---------------------------------------------------------------------------- the job
export async function runCompareJob(raw, { outDir, label, sentDir = process.env.COMPARE_SENT_DIR || null }) {
  const manifest = { label, createdAt: nowIso(), kind: 'compare', ...(raw.os === 'windows' ? { os: 'windows' } : {}), status: 'running', variants: [] };
  const write = (file, data) => fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, data));
  const finish = async (lines) => {
    manifest.finishedAt = nowIso();
    await write(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    await write(path.join(outDir, 'summary.md'), lines.join('\n') + '\n');
  };
  let job, taker, server = null, tmp = null;
  const sentFiles = { before: [], after: [] };
  try {
    job = readJob(raw);
    if (job.before.sent || job.after.sent) {
      if (!sentDir) { tmp = sentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-sent-')); await fetchSent(label, sentDir); }
      const walk = async (dir, rel = '') => (await Promise.all((await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).map((e) => (e.isDirectory() ? walk(path.join(dir, e.name), `${rel}${e.name}/`) : [`${rel}${e.name}`])))).flat();
      for (const side of ['before', 'after']) {
        if (!job[side].sent) continue;
        sentFiles[side] = (await walk(path.join(sentDir, side))).sort();
        if (!sentFiles[side].length) throw new Error(`No files were sent for the ${side} version.`);
      }
      server = await serveSent(sentDir);
    }
    taker = raw.os === 'windows' ? await windowsTaker(raw) : await linuxTaker(raw);
    if (taker.browsers.length * taker.devices.length * job.pages.length > 12) throw new Error('At most 12 page x device x browser combinations per comparison.');
  } catch (e) {
    manifest.status = 'invalid-job'; manifest.error = oneLine(e);
    await finish([`# ${label}`, '', `Job rejected: ${manifest.error}`]);
    console.error(manifest.error);
    if (server) await server.close();
    if (tmp) await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
    return 1;
  }
  manifest.job = { ...raw, brief: raw.brief ? '(saved as brief.md)' : null };
  manifest.compare = { before: job.before.name, after: job.after.name };
  if (raw.brief) await write(path.join(outDir, 'brief.md'), raw.brief);
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-compare-'));
  const sections = [];
  let total = 0;
  for (const browserName of taker.browsers) {
    for (const page of job.pages) {
      for (const deviceName of taker.devices) {
        const pageName = slug(page || (job.before.sent ? addressOf(job.before, page, '', sentFiles).slice(1) : 'page'));
        const dirRel = `${pageName}/${browserName}-${slug(deviceName)}`, dir = path.join(outDir, dirRel);
        const v = { target: pageName, page: page || '', browser: browserName, device: deviceName, dir: dirRel, status: 'ok', startedAt: nowIso(), files: [] };
        console.log(`comparing ${page || '(the address itself)'} [${browserName} / ${deviceName}]`);
        try {
          const take = async (side) => {
            if (job[side].sent) server.use(side);
            const url = addressOf(job[side], page, server?.origin, sentFiles);
            return { url, ...(await taker.take({ browserName, deviceName, url, steps: job.steps, scratch })) };
          };
          const b = await take('before'), again = job.twice ? await take('before') : null, a = await take('after');
          for (const t of [b, again, a]) {
            if (!t) continue;
            const scale = t.png.readUInt32BE(16) / t.snap.page[0];   // a PNG states its width at byte 16
            t.snap.pixelRatio = Math.abs(scale - (t.snap.pixelRatio || 1)) < 0.03 ? t.snap.pixelRatio || 1 : Math.round(scale * 1000) / 1000;   // the scale of the picture, not of the screen
          }
          const result = compareVersions(b, a, { again, bases: homes(b.finalUrl || b.url, a.finalUrl || a.url) });
          const notes = result.notes;
          if (b.conditions.line !== a.conditions.line) notes.push(`the two versions were NOT taken under the same conditions: before "${b.conditions.line}", after "${a.conditions.line}"`);
          for (const [side, t] of [['before', b], ['after', a]]) {
            if (t.status >= 400) notes.push(`${side}: the page answered HTTP ${t.status}`);
            for (const p of t.problems.slice(0, 6)) notes.push(`${side}: ${p.replace(server?.origin || '\u0000', '')}`);
            for (const f of t.failedSteps) notes.push(`${side}: ${f}`);
            if (t.note) notes.push(`${side}: ${t.note}`);
          }
          for (const x of a.approximations || []) notes.push(x);
          if (!job.twice) notes.push('the before version was loaded once only ("twice": false), so a part of the page that changes by itself is counted as a change');
          const shown = (side, t) => (job[side].sent ? `${job[side].name}${page ? ` — ${page}` : ''}` : t.url);
          const shownPage = page || (job.before.sent ? decodeURIComponent(new URL(b.url).pathname.slice(1)) : 'the address itself');
          const md = report(result, { title: `${shownPage} — ${browserName} / ${deviceName}`, before: shown('before', b), after: shown('after', a), conditions: b.conditions.line });
          const keep = async (name, data) => { await write(path.join(dir, name), data); v.files.push({ path: `${dirRel}/${name}`, bytes: Buffer.byteLength(data) }); };
          await keep('changes.md', md);
          await keep('changes.json', JSON.stringify({ before: shown('before', b), after: shown('after', a), conditions: b.conditions, same: result.same, counts: result.counts, pageNote: result.pageNote, changes: result.changes, notCounted: result.unsteady, limits: notes }, null, 2));
          await keep('before.jpg', result.pictures.before); await keep('after.jpg', result.pictures.after);
          if (result.changes.length) { await keep('before-marked.jpg', result.pictures.beforeMarked); await keep('after-marked.jpg', result.pictures.afterMarked); }
          for (const c of result.closeUps) await keep(`changes/${String(c.n).padStart(2, '0')}.jpg`, c.jpeg);
          v.same = result.same; v.changes = result.changes.length; v.counts = result.counts; v.conditions = b.conditions; v.notCounted = result.unsteady.length;
          total += result.changes.length;
          sections.push(md.replace(/^# /, '## '));
        } catch (e) {
          v.status = 'error'; v.error = oneLine(e);
          sections.push(`## ${page || pageName} — ${browserName} / ${deviceName}\n\n- Status: error (${v.error})\n`);
        }
        v.finishedAt = nowIso();
        manifest.variants.push(v);
      }
    }
  }
  const caveats = taker.caveats || [];
  await taker.close();
  if (server) await server.close();
  if (tmp) await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
  const ok = manifest.variants.filter((x) => x.status === 'ok').length;
  manifest.status = ok === manifest.variants.length ? 'ok' : ok ? 'partial' : 'failed';
  manifest.compare.changes = total;
  const differing = manifest.variants.filter((x) => x.status === 'ok' && !x.same).length;
  const head = [`# Before / after ${label}`, '', `Status: ${manifest.status} (${ok}/${manifest.variants.length} compared). ${total} change${total === 1 ? '' : 's'} in ${differing} of ${ok} page view${ok === 1 ? '' : 's'}.${raw.os === 'windows' ? ' Windows + Microsoft Edge (docs/windows.md).' : ''} Created ${manifest.createdAt}.`, ''];
  if (raw.notes) head.push(`Notes: ${raw.notes}`, '');
  if (caveats.length) head.push('How this differs from a person\'s own Windows PC:', ...caveats.map((c) => `- ${c}`), '');
  await finish([...head, ...sections]);
  console.log(`done: ${manifest.status}, ${total} change(s)`);
  return manifest.status === 'failed' ? 1 : 0;
}
