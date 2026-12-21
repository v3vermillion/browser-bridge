// Publishes one run's results folder to the results branch, as results/<label>/.
//
// Many runs can finish at the same moment, and each one adds its own folder. They do not wait on each other
// as whole runs: only this step takes turns, by trying again. Each try reads the branch as it is right now,
// puts this run's folder on top of it, and pushes. If another run pushed first, GitHub refuses the push and
// the next try starts from the new state. Nothing is merged or rebased, so two runs can never conflict.
//
// It exits 1 and says so plainly if the results could not be published. It never reports success without a
// push that GitHub accepted (or a branch that already holds exactly these files).
//
// The checkout it runs in is left as it was: the commit is built in a separate index file, not in the
// working folder.
//
// Usage (from inside the checkout):  node engine/publish.mjs <folder with the run's output>
//   RUN_LABEL        the run's label: the folder name under results/ (letters, numbers, . _ -)
//   KEEP_DAYS        result folders older than this are removed in the same commit (default 30; 0 keeps all)
//   PUBLISH_KIND     written into the stand-in manifest when the engine left none (for example "ios")
//   PUBLISH_REMOTE   git remote or address to publish to (default "origin")
//   PUBLISH_BRANCH   branch to publish to (default "results")
//   PUBLISH_TRIES    how many times to try before giving up (default 20)
//   PUBLISH_HOLD_MS  for the self-test only: pause this long before the first push, so that runs started
//                    together are certain to overlap
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LABEL_RE = /^[A-Za-z0-9._-]{1,80}$/;
const label = process.env.RUN_LABEL || '';
const remote = process.env.PUBLISH_REMOTE || 'origin';
const branch = process.env.PUBLISH_BRANCH || 'results';
const tries = Math.max(1, Number(process.env.PUBLISH_TRIES) || 20);
const keepDays = process.env.KEEP_DAYS === undefined || process.env.KEEP_DAYS === '' ? 30 : Number(process.env.KEEP_DAYS);
const kind = process.env.PUBLISH_KIND || '';
const outDir = path.resolve(process.argv[2] || 'out');
const repo = process.cwd();

function fail(message) {
  // "::error::" makes GitHub show the line on the run's summary page as well as in the log.
  console.log(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}${message}`);
  process.exit(1);
}

if (!LABEL_RE.test(label) || /^\.+$/.test(label)) fail('Invalid label; refusing to publish.');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-publish-'));
const index = path.join(work, 'index');
const baseRef = `refs/bridge/publish-${process.pid}`;
const identity = {
  GIT_AUTHOR_NAME: 'browser-bridge', GIT_AUTHOR_EMAIL: 'browser-bridge@users.noreply.github.com',
  GIT_COMMITTER_NAME: 'browser-bridge', GIT_COMMITTER_EMAIL: 'browser-bridge@users.noreply.github.com',
};
// Result files are stored byte for byte (no line-ending conversion on Windows), and long paths are allowed.
const SETTINGS = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.longpaths=true', '-c', 'gc.auto=0'];

function git(args, { cwd = repo, input, ok = false, raw = false } = {}) {
  const r = spawnSync('git', [...SETTINGS, ...args], {
    cwd, input, maxBuffer: 1024 * 1024 * 1024,
    env: { ...process.env, ...identity, GIT_INDEX_FILE: index, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
  });
  const out = raw ? r.stdout : String(r.stdout || '').trim();
  const err = String(r.stderr || '').trim();
  if (r.error) throw new Error(`git ${args[0]}: ${r.error.message}`);
  if (r.status !== 0 && !ok) throw new Error(`git ${args[0]} failed: ${lastLines(err)}`);
  return { status: r.status, out, err };
}

// The lines of git's message that say what went wrong, without any address (it may hold a token).
function lastLines(text) {
  return String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join(' | ')
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<address>').slice(0, 400);
}

// The run's files, arranged as they will sit on the branch. A run that left no manifest (the engine crashed,
// or the run was stopped part-way) still publishes a folder that says so.
function stage() {
  const dest = path.join(work, 'tree', 'results', label);
  fs.mkdirSync(dest, { recursive: true });
  if (fs.existsSync(outDir)) fs.cpSync(outDir, dest, { recursive: true });
  if (!fs.existsSync(path.join(dest, 'manifest.json'))) {
    const manifest = { label, ...(kind ? { kind } : {}), status: 'crashed', createdAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
      note: 'Engine exited before writing a manifest; see run.log' };
    fs.writeFileSync(path.join(dest, 'manifest.json'), JSON.stringify(manifest) + '\n');
    fs.writeFileSync(path.join(dest, 'summary.md'),
      `# ${kind === 'ios' ? 'iOS run' : 'Run'} ${label}\n\nThe engine crashed before writing results. See run.log in this folder.\n`);
  }
  return path.join(work, 'tree');
}

// Folders on the branch whose manifest says they are older than KEEP_DAYS. A folder without a readable
// manifest is left alone.
function oldFolders(base) {
  if (!(keepDays > 0)) return [];
  const names = git(['ls-tree', '-z', '--name-only', `${base}:results`], { ok: true }).out.split('\0')
    .filter((n) => LABEL_RE.test(n) && n !== label);
  if (!names.length) return [];
  const asked = names.map((n) => `${base}:results/${n}/manifest.json`).join('\n') + '\n';
  const buf = git(['cat-file', '--batch'], { input: asked, raw: true }).out;
  const cutoff = Date.now() - keepDays * 86400000;
  const old = [];
  let at = 0;
  for (const name of names) {
    const eol = buf.indexOf(10, at);
    if (eol < 0) break;
    const head = buf.subarray(at, eol).toString();
    at = eol + 1;
    const m = / blob (\d+)$/.exec(head);
    if (!m) {                                    // "<name> missing", or not a file
      const other = / (tree|commit|tag) (\d+)$/.exec(head);
      if (other) at += Number(other[2]) + 1;
      continue;
    }
    const text = buf.subarray(at, at + Number(m[1])).toString();
    at += Number(m[1]) + 1;
    try {
      const created = Date.parse(JSON.parse(text).createdAt);
      if (created && created < cutoff) old.push(name);
    } catch { /* unreadable manifest: leave the folder alone */ }
  }
  return old;
}

const holdMs = Number(process.env.PUBLISH_HOLD_MS) || 0;

function attempt(tree, gitDir, n) {
  const listed = git(['ls-remote', '--heads', remote, `refs/heads/${branch}`]);
  let base = null;
  fs.rmSync(index, { force: true });
  if (listed.out) {
    git(['fetch', '--quiet', '--no-tags', '--depth', '1', remote, `+refs/heads/${branch}:${baseRef}`]);
    base = git(['rev-parse', `${baseRef}^{commit}`]).out;
    git(['read-tree', base]);
    const old = oldFolders(base);
    for (const name of old) {
      git(['rm', '-r', '-f', '-q', '--cached', '--ignore-unmatch', '--', `results/${name}`]);
      console.log(`pruned ${name}`);
    }
  } else {
    const blob = git(['hash-object', '-w', '--stdin'],
      { input: '# results\n\nCapture output written by the capture and ios workflows. One folder per run label.\n' }).out;
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},README.md`]);
  }
  // Replace this label's folder (a label used again starts clean), leaving every other folder as it is.
  git(['rm', '-r', '-f', '-q', '--cached', '--ignore-unmatch', '--', `results/${label}`]);
  git([`--git-dir=${gitDir}`, `--work-tree=${tree}`, 'add', '-f', '-A', '--', `results/${label}`], { cwd: tree });
  const written = git(['write-tree']).out;
  if (base && git(['rev-parse', `${base}^{tree}`]).out === written) return { done: true, same: true };
  const commit = git(['commit-tree', written, ...(base ? ['-p', base] : []), '-m', `results: ${label}`]).out;
  if (holdMs && n === 1) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, holdMs);
  const pushed = git(['push', '--quiet', remote, `${commit}:refs/heads/${branch}`], { ok: true });
  if (pushed.status === 0) return { done: true };
  const refused = /\[rejected\]|\(fetch first\)|non-fast-forward|\(already exists\)|failed to update ref|cannot lock ref|reference already exists/i.test(pushed.err);
  return { done: false, refused, why: lastLines(pushed.err) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const gitDir = git(['rev-parse', '--absolute-git-dir']).out;
  const tree = stage();
  let why = '';
  for (let n = 1; n <= tries; n++) {
    let r;
    try { r = attempt(tree, gitDir, n); } catch (e) { r = { done: false, why: lastLines(e.message) }; }
    if (r.done) {
      console.log(r.same ? `results/${label} is already on the ${branch} branch, unchanged` : `published results/${label}${n > 1 ? ` (on try ${n})` : ''}`);
      return true;
    }
    why = r.why;
    if (n === tries) break;
    console.log(r.refused
      ? `another run published first; taking a turn again (try ${n + 1} of ${tries})`
      : `could not publish (${why}); trying again (try ${n + 1} of ${tries})`);
    // Runs that finished together would otherwise retry together: wait a different time each.
    await sleep(400 + Math.random() * 1200 * Math.min(n, 5));
  }
  console.log(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}Results for ${label} were NOT published after ${tries} tries: ${why}`);
  return false;
}

let ok = false;
try { ok = await main(); } catch (e) { console.log(`${process.env.GITHUB_ACTIONS ? '::error::' : ''}Results for ${label} were NOT published: ${lastLines(e.message)}`); }
git(['update-ref', '-d', baseRef], { ok: true });
fs.rmSync(work, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
