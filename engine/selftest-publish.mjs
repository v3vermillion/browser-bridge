#!/usr/bin/env node
// Self-test for publishing results when several runs finish at the same moment (engine/publish.mjs).
// Each "run" is a separate checkout of a throwaway repository on this machine with its own output folder;
// they all publish at once, exactly as the capture and ios workflows do. No GitHub, no network.
//
//   node selftest-publish.mjs

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLISH = path.join(here, 'publish.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-publish-test-'));
// No personal git settings: the publish step must not depend on a configured name or email.
const home = path.join(tmp, 'home');
fs.mkdirSync(home);
const clean = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(home, 'none') };
for (const k of ['GITHUB_ACTIONS', 'RUN_LABEL', 'KEEP_DAYS', 'PUBLISH_KIND', 'PUBLISH_REMOTE', 'PUBLISH_BRANCH', 'PUBLISH_TRIES']) delete clean[k];
const who = { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };

let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${detail})` : ''}`); if (!cond) failures++; };

function git(args, cwd, { ok = false, raw = false } = {}) {
  const r = spawnSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, env: { ...clean, ...who }, maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 && !ok) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return raw ? r.stdout : String(r.stdout).trim();
}

// A repository standing in for GitHub, with a main branch.
function newOrigin(name) {
  const bare = path.join(tmp, `${name}.git`);
  git(['init', '-q', '--bare', '-b', 'main', bare], tmp);
  const seed = path.join(tmp, `${name}-seed`);
  git(['clone', '-q', bare, seed], tmp);
  fs.writeFileSync(path.join(seed, 'README.md'), 'the code\n');
  fs.mkdirSync(path.join(seed, 'engine'));
  fs.writeFileSync(path.join(seed, 'engine', 'capture.mjs'), '// stand-in\n');
  // The real repository ignores log files; a run's run.log must be published all the same.
  fs.writeFileSync(path.join(seed, '.gitignore'), '*.log\nout/\n');
  git(['add', '-A'], seed);
  git(['commit', '-q', '-m', 'init'], seed);
  git(['push', '-q', 'origin', 'HEAD:refs/heads/main'], seed);
  return bare;
}

let made = 0;
// One run's machine: a shallow checkout of main (as actions/checkout makes it) and the engine's output folder.
function newRun(bare, label, files) {
  const dir = path.join(tmp, `run-${++made}`);
  git(['clone', '-q', '--depth', '1', pathToFileURL(bare).href, dir], tmp);
  for (const [name, data] of Object.entries(files)) {
    const p = path.join(dir, 'out', name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, data);
  }
  return { dir, label, files };
}

function publish(run, env = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [PUBLISH, 'out'], { cwd: run.dir, env: { ...clean, RUN_LABEL: run.label, ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out, run }));
  });
}

const manifest = (label, daysAgo = 0, extra = {}) => JSON.stringify({ label, status: 'ok', createdAt: new Date(Date.now() - daysAgo * 86400000).toISOString(), ...extra }) + '\n';
const output = (label, daysAgo = 0) => ({
  'manifest.json': manifest(label, daysAgo),
  'summary.md': `# Run ${label}\r\n\r\nLines that end the Windows way must arrive unchanged.\r\n`,
  'run.log': `log of ${label}\n`,
  'page-1/chromium-desktop/full.jpg': crypto.randomBytes(40000),
  'page-1/chromium-desktop/text.txt': `text seen by ${label}\n`,
});

const onBranch = (bare, branch = 'results') => git(['--git-dir', bare, 'ls-tree', '-r', '--name-only', branch], tmp, { ok: true }).split('\n').filter(Boolean);
const blob = (bare, file, branch = 'results') => git(['--git-dir', bare, 'cat-file', 'blob', `${branch}:${file}`], tmp, { raw: true, ok: true });
function arrived(bare, run) {
  const missing = [];
  for (const [name, data] of Object.entries(run.files)) {
    if (!Buffer.from(data).equals(blob(bare, `results/${run.label}/${name}`))) missing.push(name);
  }
  return missing;
}

try {
  // ---- Eight runs finish together, and the results branch does not exist yet --------------------------------
  const origin = newOrigin('origin');
  const first = Array.from({ length: 8 }, (_, i) => newRun(origin, `at-once-${i + 1}`, output(`at-once-${i + 1}`)));
  // Each pauses just before its first push, so all eight have read the same (missing) branch: seven must find
  // that another run got there first.
  let done = await Promise.all(first.map((r) => publish(r, { PUBLISH_HOLD_MS: '2500' })));
  check('eight runs publishing at the same moment all report success', done.every((d) => d.code === 0), done.filter((d) => d.code).map((d) => d.out).join('\n'));
  let lost = first.filter((r) => arrived(origin, r).length);
  check('every one of the eight has its whole folder on the results branch, byte for byte', lost.length === 0, lost.map((r) => `${r.label}: ${arrived(origin, r)}`).join('; '));
  const retried = done.filter((d) => /taking a turn again|trying again/.test(d.out)).length;
  check('seven of them found another run had published first, tried again, and got through', retried === 7 && done.every((d) => /published results\//.test(d.out)), `${retried} retried`);
  check('the branch has one commit per run, in a straight line', git(['--git-dir', origin, 'rev-list', '--count', 'results'], tmp) === '8'
    && git(['--git-dir', origin, 'rev-list', '--merges', '--count', 'results'], tmp) === '0');
  check('the branch was created once, with its note', onBranch(origin).includes('README.md') && !onBranch(origin).includes('engine/capture.mjs'));
  check('a log file is published even though the code branch ignores *.log', onBranch(origin).includes('results/at-once-3/run.log'));
  const one = first[0];
  check('the checkout the run worked in is left as it was', git(['status', '--porcelain', '--ignored'], one.dir) === '!! out/'
    && git(['rev-parse', '--abbrev-ref', 'HEAD'], one.dir) === 'main' && fs.existsSync(path.join(one.dir, 'engine', 'capture.mjs'))
    && git(['for-each-ref', 'refs/bridge'], one.dir) === '');
  check('the commits are made as browser-bridge, with no git name or email configured', git(['--git-dir', origin, 'log', '-1', '--format=%an <%ae>', 'results'], tmp) === 'browser-bridge <browser-bridge@users.noreply.github.com>');

  // ---- A second wave onto the existing branch: a label used again, old folders, a run with no manifest ------
  const old = newRun(origin, 'old-run', output('old-run', 45));
  let r = await publish(old, { KEEP_DAYS: '0' });
  check('KEEP_DAYS=0 keeps everything', r.code === 0 && arrived(origin, old).length === 0 && onBranch(origin).some((f) => f.startsWith('results/at-once-1/')));
  // A folder without a manifest, as an older tool version might have left: put there directly.
  const direct = path.join(tmp, 'direct');
  git(['clone', '-q', '--branch', 'results', origin, direct], tmp);
  fs.mkdirSync(path.join(direct, 'results', 'no-manifest'), { recursive: true });
  fs.writeFileSync(path.join(direct, 'results', 'no-manifest', 'notes.txt'), 'kept\n');
  git(['add', '-A'], direct); git(['commit', '-q', '-m', 'odd folder'], direct); git(['push', '-q', 'origin', 'results'], direct);

  const again = newRun(origin, 'at-once-1', { 'manifest.json': manifest('at-once-1', 0, { second: true }), 'summary.md': '# second time\n' });
  const crashed = newRun(origin, 'crashed-run', { 'run.log': 'it fell over\n' });
  delete crashed.files;                                   // checked separately below
  const ios = newRun(origin, 'ios-crashed', {});
  const second = [again, ...Array.from({ length: 5 }, (_, i) => newRun(origin, `wave2-${i + 1}`, output(`wave2-${i + 1}`)))];
  done = await Promise.all([...second.map((x) => publish(x)), publish(crashed), publish(ios, { PUBLISH_KIND: 'ios' })]);
  check('eight more at once, onto the existing branch: all report success', done.every((d) => d.code === 0), done.filter((d) => d.code).map((d) => d.out).join('\n'));
  lost = second.filter((x) => arrived(origin, x).length);
  check('...and all are on the branch', lost.length === 0, lost.map((x) => x.label).join(', '));
  check('the first wave is still there', first.slice(1).every((x) => arrived(origin, x).length === 0));
  const files = onBranch(origin);
  check('a label used again replaces its folder (no files left over from the first time)', files.filter((f) => f.startsWith('results/at-once-1/')).sort().join() === 'results/at-once-1/manifest.json,results/at-once-1/summary.md');
  check('a folder older than 30 days is removed', !files.some((f) => f.startsWith('results/old-run/')));
  check('a folder without a manifest is left alone', files.includes('results/no-manifest/notes.txt'));
  const stand = JSON.parse(blob(origin, 'results/crashed-run/manifest.json').toString() || '{}');
  check('a run that left no manifest still publishes, marked as crashed, with its log', stand.status === 'crashed' && stand.label === 'crashed-run'
    && blob(origin, 'results/crashed-run/run.log').toString() === 'it fell over\n' && /crashed/.test(blob(origin, 'results/crashed-run/summary.md').toString()));
  const standIos = JSON.parse(blob(origin, 'results/ios-crashed/manifest.json').toString() || '{}');
  check('...and the iOS workflow\'s stand-in says it is an iOS run', standIos.kind === 'ios' && /^# iOS run ios-crashed/.test(blob(origin, 'results/ios-crashed/summary.md').toString()));

  // ---- The results branch is reset (maintenance) while runs are about to publish ----------------------------
  git(['--git-dir', origin, 'update-ref', '-d', 'refs/heads/results'], tmp);
  const after = Array.from({ length: 3 }, (_, i) => newRun(origin, `after-reset-${i + 1}`, output(`after-reset-${i + 1}`)));
  done = await Promise.all(after.map((x) => publish(x)));
  check('after the branch is reset, three at once create it again and all land', done.every((d) => d.code === 0) && after.every((x) => arrived(origin, x).length === 0));

  // ---- It must say so, and fail, when the results could not be published -------------------------------------
  const closed = newOrigin('closed');
  fs.writeFileSync(path.join(closed, 'hooks', 'pre-receive'), '#!/bin/sh\necho "not today" >&2\nexit 1\n', { mode: 0o755 });
  const refusedRun = newRun(closed, 'refused', output('refused'));
  r = await publish(refusedRun, { PUBLISH_TRIES: '3', GITHUB_ACTIONS: 'true' });
  check('when every push is refused the step fails', r.code === 1, `exit ${r.code}`);
  check('...and says plainly that the results were not published, as an error GitHub shows on the run', /^::error::Results for refused were NOT published after 3 tries/m.test(r.out), r.out);
  check('...and nothing was put on the branch', onBranch(closed).length === 0);

  const nowhere = newRun(origin, 'nowhere', output('nowhere'));
  r = await publish(nowhere, { PUBLISH_TRIES: '2', PUBLISH_REMOTE: pathToFileURL(path.join(tmp, 'gone.git')).href });
  check('when the repository cannot be reached the step fails and says so', r.code === 1 && /NOT published after 2 tries/.test(r.out), r.out);
  check('...without printing the address it tried (it may hold a token)', !r.out.includes('gone.git'), r.out);

  for (const bad of ['..', '.', 'a/b', 'has space', '']) {
    const x = newRun(origin, bad, output('x'));
    r = await publish(x);
    if (r.code !== 1 || !/Invalid label/.test(r.out)) check(`an invalid label is refused: ${JSON.stringify(bad)}`, false, r.out);
  }
  check('invalid labels (dots only, a path, a space, empty) are refused before anything is touched', !onBranch(origin).some((f) => /^results\/(x|a)\//.test(f)));

  // ---- The workflows use it, and no longer queue whole runs behind each other --------------------------------
  const wf = (name) => fs.readFileSync(path.join(here, '..', '.github', 'workflows', name), 'utf8');
  const capture = wf('capture.yml'), iosWf = wf('ios.yml');
  check('capture.yml has no shared queue for whole runs', !/^concurrency:/m.test(capture) && !capture.includes('browser-bridge-results'));
  check('capture.yml and ios.yml publish with engine/publish.mjs', /node engine\/publish\.mjs out/.test(capture) && /node engine\/publish\.mjs out/.test(iosWf));
  check('neither keeps the old push loop that could end quietly without publishing', !/git push origin HEAD:results && break/.test(capture + iosWf));
} catch (e) {
  failures++;
  console.log(`FAIL  self-test stopped: ${e.stack || e}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed');
process.exit(failures ? 1 : 0);
