// Batch captures in a real browser on a real system: `bridge.py run --os windows ...` (Edge or Firefox on a Windows
// machine, a job with "os": "windows") and `--os android` (Chrome on Google's Android emulator, "os": "android").
//
// One real browser window, driven by the same engine as live sessions (session.mjs), so a batch
// and a session show the same thing. For each target and each device (Windows: a PC's screen and display scale;
// Android: a phone's screen): the page as the browser draws it, the full page, the visible text, and any steps; on
// Windows also the whole screen and, if asked for, the printed pages. On Android every picture is the whole screen.
//
// Job (see docs/windows.md; docs/android.md, where theme, zoom, print and file do not apply):
//   { "os": "windows", "url": "...", | "targets": [{ "name", "url" | "file" }],
//     "devices": ["desktop", "laptop", "1366x768@100"], "theme": "light", "zoom": 100,
//     "print": true | { "paper": "a4", ... }, "health": true, "steps": [ <session actions> ], "hide": [], "brief": "...", "notes": "..." }
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { startLocal } from './session.mjs';
import { resolveTheme } from './windows.mjs';
import { resolveDevice } from './conditions.mjs';
import { CANNOT } from './android.mjs';
import { mergeReports } from './health.mjs';

const slug = (s) => String(s).toLowerCase().replace(/^(https?|file):\/+/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'page';
const nowIso = () => new Date().toISOString();

const MODES = {
  windows: { browsers: ['edge', 'firefox'], words: 'Real browsers on Windows (docs/windows.md)', only: 'A Windows job runs Microsoft Edge or Firefox ("browsers": ["edge", "firefox"]; Edge when left out).', first: 'desktop', own: "a person's own Windows PC" },
  android: { browsers: ['chrome'], words: 'Real Android and Chrome on Google\'s emulator (docs/android.md)', only: 'An Android job runs Chrome only ("browsers": ["chrome"], or leave it out).', first: 'phone', own: 'a phone in the hand' },
};

export async function runMachineJob(job, { outDir, label, phone }) {
  const mode = MODES[job.os], windows = job.os === 'windows';
  const manifest = { label, createdAt: nowIso(), os: job.os, status: 'running', variants: [] };
  const write = (file, text) => fs.mkdir(path.dirname(file), { recursive: true }).then(() => fs.writeFile(file, text));
  const finish = async (lines) => {
    manifest.finishedAt = nowIso();
    await write(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    await write(path.join(outDir, 'summary.md'), lines.join('\n') + '\n');
  };
  let targets, pcs, browsers;
  try {
    targets = (job.targets || (job.url || job.file ? [{ url: job.url, file: job.file }] : [])).map((t) => (typeof t === 'string' ? { url: t } : t)).map((t) => ({ ...t, name: t.name || slug(t.url || t.file) }));
    if (!targets.length) throw new Error('The job needs "url", "file" or "targets".');
    for (const t of targets) if (!t.url && !t.file) throw new Error(`Target "${t.name}" needs "url" or "file".`);
    browsers = job.browsers?.length ? [...new Set(job.browsers)] : [mode.browsers[0]];
    if (browsers.some((b) => !mode.browsers.includes(b))) throw new Error(mode.only);
    if (!windows) {
      const not = ['theme', 'zoom', 'print', 'file'].filter((k) => job[k]).concat(targets.some((t) => t.file) ? ['file'] : []);
      if (not.length) throw new Error(`Not offered on Android: ${[...new Set(not)].join(', ')}.`);
      for (const st of [...(job.steps || []), ...targets.flatMap((t) => t.steps || [])]) if (CANNOT[st.action]) throw new Error(`${st.action}: ${CANNOT[st.action]}.`);
    }
    pcs = (job.devices && job.devices.length ? job.devices : [mode.first]).map((d) => resolveDevice(job.os, String(d)).name);
    if (windows) resolveTheme(job.theme);
    if (targets.length * pcs.length * browsers.length > 12) throw new Error('At most 12 target x device x browser combinations per job of this kind.');
  } catch (e) {
    manifest.status = 'invalid-job'; manifest.error = String(e.message || e);
    await finish([`# ${label}`, '', `Job rejected: ${manifest.error}`]);
    console.error(manifest.error);
    return 1;
  }
  manifest.job = { ...job, brief: job.brief ? '(saved as brief.md)' : null };
  if (job.brief) await write(path.join(outDir, 'brief.md'), job.brief);

  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-job-'));
  let s = null, seq = 0, caveats = [];
  const run = async (c) => s.execute({ ...c, seq: ++seq });
  const sections = [];
  for (const browser of browsers) {   // one after the other: each is the only one open on the machine
    for (const t of targets) {
      for (const pcName of pcs) {
        const dirRel = `${slug(t.name)}/${browser}-${slug(pcName)}`;
        const dir = path.join(outDir, dirRel);
        const v = { target: t.name, url: t.url || t.file, browser, device: pcName, dir: dirRel, status: 'ok', startedAt: nowIso(), files: [] };
        const L = [`## ${t.name} - ${browser} / ${pcName}`];
        console.log(`capturing ${v.url} [${browser} / ${pcName}]`);
        try {
          await fs.mkdir(dir, { recursive: true });
          const opened = [];   // page health of the steps that opened this page (health.mjs), when the job asks for it
          const keep = async (r, map = {}) => {
            const from = path.join(work, String(r.seq).padStart(4, '0'));
            for (const f of r.files || []) {
              if (f === 'health.json' && !map[f]) continue;   // the page has one health.json, written below; a step's own is kept with the step
              const to = map[f] || f;
              await fs.mkdir(path.dirname(path.join(dir, to)), { recursive: true });
              await fs.copyFile(path.join(from, f), path.join(dir, to));
              v.files.push({ path: `${dirRel}/${to}`, bytes: (await fs.stat(path.join(dir, to))).size });
            }
          };
          if (!s) {
            s = await startLocal({ outDir: work, os: job.os, browser, phone, camera: windows ? undefined : job.camera, device: pcName, url: t.file ? undefined : t.url, file: t.file, theme: job.theme, zoom: job.zoom, hide: job.hide || [], blockWrites: job.blockWrites !== false, health: !!job.health });
            caveats = s.environment()?.caveats || [];
          } else {
            let r = await run({ action: 'device', name: pcName, shot: false });
            if (!r.ok) throw new Error(r.error);
            if (t.url) { r = await run({ action: 'goto', url: t.url, shot: false }); if (!r.ok) throw new Error(r.error); opened.push(r.health); }
            else opened.push(r.health);
            if (job.zoom && Number(job.zoom) !== 100) await run({ action: 'browserzoom', percent: job.zoom, shot: false });
          }
          const obs = await run({ action: 'observe', ...(windows ? { screen: true } : {}) });
          if (obs.question) L.push(`- In front of the page: ${obs.question.line}`);
          if (!obs.ok) throw new Error(obs.error);
          if (job.health) {
            // One health.json for the page as it opened: its errors, its load, its accessibility scan.
            const h = { url: obs.url, conditions: obs.conditions?.line, ...mergeReports([...opened, obs.health]) };
            v.health = h.line;
            await write(path.join(dir, 'health.json'), JSON.stringify(h, null, 2));
            v.files.push({ path: `${dirRel}/health.json`, bytes: 0 });
          }
          await keep(obs);
          v.finalUrl = obs.url; v.title = obs.title; v.conditions = obs.conditions; v.viewport = { width: obs.layoutViewport[0], height: obs.layoutViewport[1] };
          L.push(`- URL: ${v.url}${obs.url !== v.url ? ` -> ${obs.url}` : ''}`, `- Title: ${obs.title || '(none)'}`);
          L.push(`- Conditions: ${obs.conditions.line}${obs.conditions.allReal ? ' - all real' : ' - NOT all real (see the marks in brackets)'}`);
          L.push(`- Page area: ${obs.layoutViewport[0]}x${obs.layoutViewport[1]} CSS px; usable width ${obs.clientWidth}px${obs.scrollbarWidth ? ` (a ${obs.scrollbarWidth}px scrollbar takes the rest)` : ''}; page height ${obs.pageHeight}px`);
          if (obs.layout) {
            L.push(`- Layout (the first screen): ${obs.layout.line}`);
            for (const e of obs.layout.issues || []) L.push(`  - ${e.words}`);
          }
          if (v.health) L.push(`- Page health: ${v.health}`);
          if (obs.horizontalOverflow) L.push(`- Layout issue: content is ${obs.horizontalOverflow}px wider than the usable width (sideways scrolling)`);
          for (const u of obs.underScrollbar?.elements || []) L.push(`- Reaches under the scrollbar: ${u.element} (${u.position}; ${u.hiddenPx}px of its right end hidden)`);
          for (const a of obs.approximations || []) L.push(`- Approximated: ${a}`);
          if (obs.withheld) L.push(`- ${obs.withheld}`);
          v.approximations = obs.approximations || [];
          await write(path.join(dir, 'elements.json'), JSON.stringify(obs.elements || [], null, 2));
          v.files.push({ path: `${dirRel}/elements.json`, bytes: 0 });
          const text = await s.pageText().catch(() => null);
          if (text !== null) { await write(path.join(dir, 'text.md'), `<!-- visible text of ${obs.url} (${browser}, ${pcName}) -->\n\n${text}\n`); v.files.push({ path: `${dirRel}/text.md`, bytes: String(text).length }); }
          if (job.fullpage !== false) { const r = await run({ action: 'fullpage' }); if (r.ok) await keep(r); else L.push(`- Full-page picture failed: ${r.error}`); }
          if (job.print) {
            const r = await run({ action: 'print', ...(typeof job.print === 'object' ? job.print : {}) });
            if (r.ok) { await keep(r); const p = r.print; L.push(`- Printed: ${p.pages} page(s) on ${p.sheet}; ${p.settings.margins} margins, headers/footers ${p.settings.headersAndFooters ? 'on' : 'off'}, background graphics ${p.settings.backgroundGraphics ? 'on' : 'off'} (print.pdf, print/page-NN.jpg, print.txt)`); }
            else L.push(`- Print failed: ${r.error}`);
          }
          const steps = t.steps || job.steps || [];
          const log = [];
          for (const [i, st] of steps.entries()) {
            const r = await run(st);
            const n = String(i + 1).padStart(2, '0');
            await keep(r, Object.fromEntries((r.files || []).map((f) => [f, `steps/${n}-${f.replace(/\//g, '-')}`])));
            const { elements: _e, files: _f, ...lean } = r;
            log.push(lean);
            if (!r.ok && !job.continueOnError) break;
          }
          if (steps.length) {
            await write(path.join(dir, 'steps.json'), JSON.stringify(log, null, 2));
            v.files.push({ path: `${dirRel}/steps.json`, bytes: 0 });
            L.push(`- Steps: ${log.length} of ${steps.length} run, ${log.filter((x) => !x.ok).length} failed${log.some((x) => !x.ok) ? ` (${log.find((x) => !x.ok).error})` : ''}`);
          }
          L.push(`- Files: ${v.files.map((f) => f.path.split('/').slice(2).join('/')).join(', ')}`);
        } catch (e) {
          v.status = 'error'; v.error = String(e.message || e).split('\n')[0];
          L.push(`- Status: error (${v.error})`);
        }
        await write(path.join(dir, 'summary.md'), L.join('\n') + '\n');
        v.files.push({ path: `${dirRel}/summary.md`, bytes: 0 });
        manifest.variants.push(v);
        sections.push(L.join('\n'), '');
      }
    }
    if (s) await s.close().catch(() => {});
    s = null;
  }
  await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  const ok = manifest.variants.filter((x) => x.status === 'ok').length;
  manifest.status = ok === manifest.variants.length ? 'ok' : ok ? 'partial' : 'failed';
  manifest.caveats = caveats;
  const head = [`# Run ${label}`, '', `Status: ${manifest.status} (${ok}/${manifest.variants.length} variants ok). ${mode.words}. Created ${manifest.createdAt}.`, ''];
  if (job.notes) head.push(`Notes: ${job.notes}`, '');
  if (caveats.length) head.push(`How this differs from ${mode.own}:`, ...caveats.map((c) => `- ${c}`), '');
  await finish([...head, ...sections]);
  console.log(`done: ${manifest.status}`);
  return manifest.status === 'failed' ? 1 : 0;
}
