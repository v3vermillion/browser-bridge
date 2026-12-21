#!/usr/bin/env node
// Self-test for a whole live session over its real channel: commands and results travelling through git branches,
// exactly as in the session workflow, but against a throwaway repository on this machine (no GitHub, no network).
// Runs a Windows + Edge session (real on a Windows machine, a stand-in elsewhere) that opens a file sent on the
// command branch, types a secret, prints, and ends.
//
//   node selftest-channel.mjs

import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
const E = (r) => { const c = (r && r.conditions) || {}; return { pc: c.device?.value, screen: c.screen?.value, scale: c.scale?.value, theme: c.colours?.theme, browserZoom: c.zoom?.value, pixelRatio: c.pixelRatio?.value, real: c.allReal, line: c.line }; };
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const run = promisify(execFile);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ID = 'channel-test';
const SECRET = 'c0rrect horse-battery';
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-channel-'));
const bare = path.join(tmp, 'origin.git'), work = path.join(tmp, 'work'), sender = path.join(tmp, 'sender');
const who = { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
const git = (args, cwd) => run('git', args, { cwd, env: { ...process.env, ...who }, maxBuffer: 64 * 1024 * 1024 });
const inOrigin = (args, opts = {}) => run('git', ['--git-dir', bare, ...args], { maxBuffer: 64 * 1024 * 1024, ...opts });

let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${detail})` : ''}`); if (!cond) failures++; };

// A repository with a main branch, and the session's command branch as the client makes it: brief + the file to open.
await git(['init', '-q', '--bare', bare]);
await git(['clone', '-q', bare, work]);
await git(['commit', '-q', '--allow-empty', '-m', 'init'], work);
await git(['push', '-q', 'origin', 'HEAD:refs/heads/main'], work);
await git(['clone', '-q', bare, sender]);
await git(['checkout', '-q', '--orphan', `bs-${ID}-cmd`], sender);
await fs.mkdir(path.join(sender, 'files'), { recursive: true });
await fs.copyFile(path.join(here, 'test-pages', 'windows.html'), path.join(sender, 'files', 'My app.html'));
await fs.writeFile(path.join(sender, 'brief.md'), '# brief\nchannel self-test\n');
const send = async (message) => { await git(['add', '-A', '.'], sender); await git(['commit', '-q', '-m', message], sender); await git(['push', '-q', 'origin', `HEAD:refs/heads/bs-${ID}-cmd`], sender); };
await send('brief and file');
const command = async (seq, cmd) => { await fs.mkdir(path.join(sender, 'cmd'), { recursive: true }); await fs.writeFile(path.join(sender, 'cmd', `${String(seq).padStart(4, '0')}.json`), JSON.stringify(cmd)); await send(`cmd ${seq}`); };

const config = { os: 'windows', device: 'laptop', file: 'files/My app.html', idleMinutes: 3, maxMinutes: 8 };
const child = spawn(process.execPath, [path.join(here, 'session.mjs')], {
  cwd: here, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, ...who, SESSION_ID: ID, SESSION_CONFIG: JSON.stringify(config), REPO_DIR: work, OUT_WT: path.join(tmp, 'out-wt'), POLL_MS: '400',
    BRIDGE_SECRETS: `# sign-ins\nLOGIN=${SECRET}\nbad name=x`, BRIDGE_SECRET_SITES: JSON.stringify({ LOGIN: ['file'] }) },
});
let log = '';
child.stdout.on('data', (b) => { log += b; });
child.stderr.on('data', (b) => { log += b; });
const exited = new Promise((r) => child.on('exit', r));

const show = (file) => inOrigin(['show', `bs-${ID}-out:${file}`]).then((r) => r.stdout, () => null);
const status = async () => { try { return JSON.parse(await show('status.json')); } catch { return null; } };
const waitFor = async (what, test, seconds) => {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) { const v = await test(); if (v) return v; await sleep(700); }
  console.log(`      timed out waiting for ${what}; session log:\n${log.slice(-3000)}`);
  return null;
};

try {
  const ready = await waitFor('ready', async () => { const s = await status(); return s && (s.state === 'ready' || s.state === 'failed') ? s : null; }, 240);
  check('session becomes ready over the git channel', ready?.state === 'ready', JSON.stringify(ready));
  check('status carries the PC it runs on and how it differs from a home PC', !!ready?.conditions?.browser?.value && !!ready?.conditions?.line && Array.isArray(ready?.caveats), JSON.stringify(ready?.conditions));
  const first = JSON.parse((await show('out/0000/result.json')) || '{}');
  check('the file sent with the session is opened from disk', first.ok && /^file:\/\/\/.*My%20app\.html$/.test(first.url || ''), first.url || first.error);
  check('first look says 125% laptop', E(first).scale === 125 && E(first).pixelRatio === 1.25, JSON.stringify(E(first)));
  check('the brief travels to the results', ((await show('brief.md')) || '').includes('channel self-test'));

  await command(1, { action: 'type', selector: '#pw', secret: 'LOGIN' });
  await command(2, { action: 'print' });
  await command(3, { actions: [{ action: 'type', selector: '#name', value: 'Ada' }, { action: 'observe' }] });
  await command(4, { action: 'end' });
  const ended = await waitFor('the end', async () => { const s = await status(); return s && (s.state === 'ended' || s.state === 'failed') ? s : null; }, 180);
  check('session ends when told to', ended?.state === 'ended' && ended?.reason === 'ended by client', JSON.stringify(ended));
  const typed = JSON.parse((await show('out/0001/result.json')) || '{}');
  check('a secret named in a command is typed', typed.ok && typed.typed === '[secret LOGIN]', JSON.stringify([typed.error, typed.typed]));
  const printed = JSON.parse((await show('out/0002/result.json')) || '{}');
  check('print result and files are published', printed.ok && printed.print?.pages >= 2 && printed.files.includes('print/page-01.jpg'), JSON.stringify(printed.error || printed.print));
  const pdf = await inOrigin(['cat-file', '-s', `bs-${ID}-out:out/0002/print.pdf`]).then((r) => Number(r.stdout), () => 0);
  check('the PDF is on the results branch', pdf > 1000, String(pdf));
  const batch = JSON.parse((await show('out/0003/result.json')) || '{}');
  check('a batch of two steps runs', batch.ok && batch.steps === 2, JSON.stringify(batch.error || batch.steps));
  // Nothing on the results branch, in any commit, may contain the secret.
  const revs = (await inOrigin(['rev-list', `bs-${ID}-out`])).stdout.trim().split('\n');
  let hits = 0;
  for (const rev of revs) hits += await inOrigin(['grep', '-c', '-F', '-e', SECRET, rev]).then((r) => r.stdout.trim().split('\n').filter(Boolean).length, () => 0);
  check(`the secret is in none of the ${revs.length} published commits`, hits === 0, String(hits));
  // On a GitHub machine the engine registers the value with the run log's masking; those lines name it on purpose.
  const shownLog = log.split(/\r?\n/).filter((l) => !l.startsWith('::add-mask::')).join('\n');
  check('...nor in the session log', !shownLog.includes(SECRET));
  check('on a GitHub machine the value is registered for log masking first', process.env.GITHUB_ACTIONS !== 'true' || log.trimStart().startsWith('::add-mask::'), log.slice(0, 80));
  await Promise.race([exited, sleep(20000)]);
} catch (e) {
  failures++;
  console.log(`FAIL  self-test stopped: ${e.stack || e}\n${log.slice(-3000)}`);
} finally {
  try { child.kill(); } catch {}
  await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
