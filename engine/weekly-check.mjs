#!/usr/bin/env node
// The weekly self-check: runs each mode against a public page and says which item broke, if any.
// Run by .github/workflows/weekly-check.yml. Writes a report (markdown) and exits 1 if anything failed.
//
// Each capability of browser-bridge that depends on machines or software outside this repo adds one ITEM here:
//   { id, name, where: 'windows' | 'linux', run(check, note) }
// "check(name, passed, detail)" records one result; "note(text)" adds a line to the report.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocal } from './session.mjs';
import { missing } from './conditions.mjs';
import { onWindows } from './windows.mjs';

const PAGE = process.env.CHECK_URL || 'https://en.wikipedia.org/wiki/Web_browser';
const OUT = process.env.CHECK_OUT || path.join(os.tmpdir(), 'bridge-weekly-check');
const LAST = process.env.CHECK_LAST || '';   // file with the versions seen by the previous check, if any

const ITEMS = [
  {
    id: 'windows-edge', name: 'Windows + Microsoft Edge on a public page', where: 'windows',
    async run(check, note, versions) {
      let s;
      try { s = await startLocal({ url: PAGE, outDir: path.join(OUT, 'windows-edge'), os: 'windows', device: 'desktop' }); }
      catch (e) { check('real Edge opens the public page', false, String(e.message || e).split('\n')[0]); return; }
      let seq = 0;
      const run = (c) => s.execute({ ...c, seq: ++seq });
      try {
        let r = await run({ action: 'observe', screen: true });
        const c = r.conditions || {};
        note(`Conditions: ${c.line}`);
        versions.windows = c.os?.value; versions.edge = c.browser?.value;
        check('real Edge opens the public page', r.ok && /^https:/.test(r.url || '') && (r.elements || []).length > 5, r.error || r.url);
        check('the result carries a complete conditions stamp', missing(c).length === 0, `missing: ${missing(c).join(', ')}`);
        check('every condition is real (Windows, Edge, window, scale, scrollbar, contrast)', c.allReal === true, c.line);
        check('the Windows scrollbar takes up space (12-20px)', r.scrollbarWidth >= 12 && r.scrollbarWidth <= 20, `scrollbar ${r.scrollbarWidth}px`);
        check('a picture of the whole screen is returned', (r.files || []).includes('screen.jpg') && (await fs.stat(path.join(OUT, 'windows-edge', '0001', 'screen.jpg'))).size > 20000);
        r = await run({ action: 'scroll', to: 1200 });
        check('scrolling moves the page', r.ok && r.scrollY > 300, r.error || `scrollY ${r.scrollY}`);
        r = await run({ action: 'device', name: 'laptop' });
        check('125% display scale is set in Windows itself', r.ok && r.conditions?.scale?.value === 125 && r.conditions.scale.how === 'real' && r.conditions.pixelRatio?.value === 1.25, r.error || r.conditions?.line);
        r = await run({ action: 'browserzoom', percent: 125 });
        check('Edge\'s own zoom changes the page', r.ok && r.conditions?.zoom?.value === 125, r.error || r.conditions?.line);
        r = await run({ action: 'browserzoom', percent: 100 });
        r = await run({ action: 'contrast', name: 'aquatic' });
        check('a Windows contrast theme reaches the page as forced colours', r.ok && /Aquatic/.test(r.conditions?.contrast?.value || '') && r.conditions.contrast.how === 'real', r.error || r.conditions?.line);
        r = await run({ action: 'theme', name: 'light' });
        r = await run({ action: 'print' });
        check('Edge prints the page to PDF and the pages come back', r.ok && r.print?.pages >= 2 && (r.files || []).includes('print.pdf'), r.error || JSON.stringify(r.print?.pages));
      } catch (e) {
        check('the check ran to the end', false, String(e.message || e).split('\n')[0]);
      } finally { await s.close().catch(() => {}); }
    },
  },
];

// The private channel (docs/relay.md): the whole path on this machine, then the deployed relay if this repository has one.
ITEMS.push({
  id: 'private-channel', name: 'Private channel: sessions through the relay, nothing public', where: 'any',
  run: async (check, note) => {
    const { execFile } = await import('node:child_process');
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-relay.mjs'], { cwd: path.dirname(fileURLToPath(import.meta.url)), maxBuffer: 16 * 1024 * 1024, timeout: 600000 }, (err, stdout, stderr) => resolve(String(stdout) + String(stderr))));
    const results = [...out.matchAll(/^  (PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`client, relay and machine on this runner (${results.length} checks)`, results.length > 30 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));
    if (!process.env.BRIDGE_RELAY) { note('This repository has no BRIDGE_RELAY secret, so no deployed relay was checked.'); return; }
    const { RelayLink, parseRelay } = await import('./channel.mjs');
    try {
      const relay = parseRelay(process.env.BRIDGE_RELAY), id = `weekly-${Date.now()}`;
      const a = new RelayLink({ ...relay, id, me: 'client' }), b = new RelayLink({ ...relay, id, me: 'machine' });
      const t0 = Date.now();
      await a.health();
      const waiting = b.receive(20);
      const t1 = Date.now();
      await a.send({ t: 'check' }, [{ name: 'blob', data: Buffer.alloc(200000, 7) }]);
      const got = await waiting;
      note(`Deployed relay: answered in ${t1 - t0} ms; a sealed 200 KB message crossed it in ${Date.now() - t1} ms.`);
      check('the deployed relay passes a sealed message from one end to the other', got.length === 1 && got[0].files[0].data.length === 200000);
      await a.forget();
    } catch (e) { check('the deployed relay can be reached with this repository\'s key', false, String(e.message || e).split('\n')[0]); }
  },
});

// Actions at a person's pace (human.mjs), against a page that records the pointer, keys and wheel it receives.
ITEMS.push({
  id: 'human-pace', name: "Actions at a person's pace: pointer paths, typing rhythm, hover menus, drag and drop, scrolling", where: 'any',
  run: async (check) => {
    const { execFile } = await import('node:child_process');
    const out = await new Promise((resolve) => execFile(process.execPath, ['selftest-human.mjs'], { cwd: path.dirname(fileURLToPath(import.meta.url)), maxBuffer: 16 * 1024 * 1024, timeout: 600000 }, (err, stdout, stderr) => resolve(String(stdout) + String(stderr))));
    const results = [...out.matchAll(/^(PASS|FAIL)  (.+)$/gm)];
    const failed = results.filter((m) => m[1] === 'FAIL');
    check(`a real browser on this machine, driven like a hand (${results.length} checks)`, results.length > 25 && !failed.length, failed.map((m) => m[2]).join('; ') || out.trim().split('\n').slice(-3).join(' | '));
  },
});

// CHECK_STANDIN=1 runs the Windows item on another system for development (its "real" checks then fail, as they should).
const here = onWindows || process.env.CHECK_STANDIN ? 'windows' : 'linux';
let ran = 0;
const only = (process.env.CHECK_ITEMS || '').split(',').map((x) => x.trim()).filter(Boolean);
const lines = [`# browser-bridge weekly self-check`, '', `Machine: ${os.type()} ${os.release()} (${process.env.ImageOS || 'local'} ${process.env.ImageVersion || ''}). Page: ${PAGE}`, ''];
const versions = {};
const broken = [];
for (const item of ITEMS) {
  if ((item.where !== here && item.where !== 'any') || (only.length && !only.includes(item.id))) continue;
  ran++;
  const results = [], notes = [];
  const check = (name, passed, detail = '') => { results.push({ name, passed: !!passed, detail }); console.log(`${passed ? 'PASS' : 'FAIL'}  [${item.id}] ${name}${passed ? '' : ' - ' + detail}`); };
  const started = Date.now();
  try { await item.run(check, (t) => notes.push(t), versions); }
  catch (e) { check('the check ran', false, String(e.message || e).split('\n')[0]); }
  const failed = results.filter((r) => !r.passed);
  if (failed.length || !results.length) broken.push(item.id);
  lines.push(`## ${failed.length || !results.length ? 'BROKEN' : 'OK'}: ${item.name} (\`${item.id}\`, ${Math.round((Date.now() - started) / 1000)}s)`, '');
  for (const n of notes) lines.push(n, '');
  for (const r of results) lines.push(`- ${r.passed ? 'ok' : '**FAILED**'}: ${r.name}${r.passed || !r.detail ? '' : ` - ${r.detail}`}`);
  lines.push('');
}

// Versions that can't be pinned (GitHub updates Windows and Edge on its machines): say when they changed.
let last = {};
try { if (LAST) last = JSON.parse(await fs.readFile(LAST, 'utf8')); } catch {}
const changed = Object.keys(versions).filter((k) => versions[k] && last[k] && last[k] !== versions[k]);
if (changed.length) lines.push('## Changed since the last check', '', ...changed.map((k) => `- ${k}: ${last[k]} -> ${versions[k]}`), '');
if (!ran) { broken.push('nothing'); lines.push('No item could run on this machine.', ''); }
// CHECK_REHEARSE=1 reports a failure on purpose, to see that the owner is told: the issue opens, and the next
// normal run closes it.
if (process.env.CHECK_REHEARSE) { broken.push('rehearsal'); lines.push('## BROKEN: rehearsal (`rehearsal`)', '', '- **FAILED**: nothing is wrong. This failure was asked for, to rehearse how a broken check is reported; the next normal run closes this issue.', ''); }
lines.push(broken.length ? `Result: BROKEN - ${broken.join(', ')}` : 'Result: everything checked works.');
await fs.mkdir(OUT, { recursive: true });
await fs.writeFile(path.join(OUT, 'report.md'), lines.join('\n') + '\n');
await fs.writeFile(path.join(OUT, 'versions.json'), JSON.stringify({ ...last, ...versions }, null, 2));
console.log('\n' + lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
process.exit(broken.length ? 1 : 0);
