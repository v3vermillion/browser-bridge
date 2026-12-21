#!/usr/bin/env node
// Self-test for the rules that keep a session from publishing what it must not:
//   1. every secret value is registered with GitHub's log masking before anything else is printed;
//   2. a session that types a secret runs no script, CSS or HTML from a command, before or after;
//   3. "file"/"files" is a web address or a file sent with the session, never a path on the machine;
//   4. the folder that is emptied for those files is always a folder of its own inside Documents.
//   5. a page is never opened from a file of the machine itself (only from files sent with the session), by a
//      command, a batch job, a link, a redirect or a frame.
// No network. Runs in Chromium, and in real Edge on a Windows machine.
//
//   node selftest-safety.mjs

import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Secrets } from './secrets.mjs';
import { localFolder } from './windows.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const run = promisify(execFile);
const PART = process.env.SAFETY_PART || '';
const SECRET = 'Tr1cky %value&more';   // has characters GitHub's command syntax and web addresses treat specially
const backwards = [...SECRET].reverse().join('');

let failures = 0;
const check = (name, cond, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && detail ? `  (${String(detail).slice(0, 400)})` : ''}`); if (!cond) failures++; };
const finish = () => { console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed'); process.exit(failures ? 1 : 0); };
const child = (file, args, env) => new Promise((resolve) => {
  const c = spawn(process.execPath, [file, ...args], { cwd: here, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  c.stdout.on('data', (b) => { out += b; process.stdout.write(env.SAFETY_PART ? b : ''); });
  c.stderr.on('data', (b) => { out += b; });
  c.on('exit', (code) => resolve({ code, out }));
});
// Every file under a folder, as text, for searching.
const allText = async (dir) => {
  let text = '';
  for (const e of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    text += e.isDirectory() ? await allText(p) : (await fs.readFile(p)).toString('latin1');
  }
  return text;
};

// ---------------------------------------------------------------------------- 5. files of the machine itself
// A session opened from a file sent with it; a file of the machine (standing in for the checkout's .git/config)
// lies outside its folder. In its own process, like the sessions below.
const MACHINE = 'machine-only-token-7731';
if (PART === 'machine-files') {
  const { startLocal } = await import('./session.mjs');
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-safety-'));
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-machine-'));
  const secretFile = path.join(base, 'config');
  await fs.writeFile(secretFile, `<p>${MACHINE}</p>`);
  const theirs = pathToFileURL(secretFile).href;
  let seq = 0;
  const s = await startLocal({ outDir: out, os: 'windows', device: 'desktop', file: 'files/windows.html', filesDir: path.join(here, 'test-pages'), folder: 'Bridge safety test' });
  const run1 = (c) => s.execute({ ...c, seq: ++seq });
  try {
    let r = await run1({ action: 'observe' });
    check('a file sent with the session opens from its own folder', r.ok && /^file:\/\/\//.test(r.url || ''), r.error || r.url);
    const own = r.url;
    const refused = [];
    for (const url of [theirs, 'file:///etc/passwd', 'file:///C:/Windows/win.ini', `view-source:${theirs}`, 'chrome://version', 'edge://version', 'about:version', 'javascript:1', own.replace(/[^/]+$/, '../config'), 'file://server/share/x.html']) {
      r = await run1({ action: 'goto', url });
      if (r.ok || s.page().url() !== own) refused.push(`${url}: ${r.ok ? 'opened' : 'left the page'}`);
    }
    check('goto refuses every file outside that folder, and the browser\'s own pages (10 kinds tried)', refused.length === 0, refused.join(' | '));
    r = await run1({ action: 'restart', url: theirs });
    check('restart refuses one too', !r.ok && /outside what was sent/.test(r.error || ''), r.error);
    r = await run1({ action: 'goto', url: own });
    check('...while the session\'s own file, an empty page and a web page still open', r.ok && (await run1({ action: 'goto', url: 'about:blank' })).ok && (await run1({ action: 'goto', url: own })).ok, r.error);
    // The page itself goes there (as a link or a redirect would take it).
    r = await run1({ action: 'evaluate', script: `setTimeout(() => { location.href = ${JSON.stringify(theirs)}; }, 0); 1` });
    await new Promise((x) => setTimeout(x, 800));
    r = await run1({ action: 'observe' });
    check('a page that takes itself to a file of the machine: the step fails and returns nothing', !r.ok && /Stopped/.test(r.error || '') && !(r.files || []).length && !r.elements, JSON.stringify([r.ok, r.error, r.files]));
    check('...and the window is left on an empty page', s.page().url() === 'about:blank', s.page().url());
    // A frame inside the session's own page.
    await run1({ action: 'goto', url: own });
    r = await run1({ action: 'evaluate', script: `const f = document.createElement('iframe'); f.src = ${JSON.stringify(theirs)}; document.body.prepend(f); new Promise((ok) => { f.onload = ok; setTimeout(ok, 1500); }).then(() => 1)` });
    check('a frame showing a file of the machine: that step fails and returns nothing', !r.ok && /frame/.test(r.error || '') && !(r.files || []).length, JSON.stringify([r.ok, r.error, r.files]));
    check('nothing of that file is in anything the session returned', !(await allText(out)).includes(MACHINE));
  } finally { await s.close().catch(() => {}); await fs.rm(out, { recursive: true, force: true }).catch(() => {}); await fs.rm(base, { recursive: true, force: true }).catch(() => {}); }
  finish();
}

// ---------------------------------------------------------------------------- a session, in its own process
// (the engine keeps one session per process, so each order of events gets a process of its own)
if (PART) {
  const { startLocal } = await import('./session.mjs');
  const page = `<!doctype html><title>Safety</title><body style="margin:20px"><h1 id="h">Sign in</h1>
    <input id="user" aria-label="Name"><input id="pw" type="password" aria-label="Password"><p id="note">note</p></body>`;
  const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(page); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-safety-'));
  let seq = 0;
  const s = await startLocal({
    url, outDir: out, device: 'desktop', ...(process.platform === 'win32' ? { os: 'windows' } : { browser: 'chromium' }),   // real Edge on a Windows machine
    hide: PART === 'script-first' ? ['#nothing{} body{outline:7px solid rgb(1,2,3)} #more'] : [],
    secrets: { values: { LOGIN: SECRET }, sites: { LOGIN: ['127.0.0.1'] } },
  });
  const act = (c) => s.execute({ ...c, seq: ++seq });
  const look = (script) => s.page().evaluate(script);   // the test's own look; not a command
  try {
    if (PART === 'secret-first') {
      let r = await act({ action: 'type', selector: '#user', secret: 'LOGIN' });
      check('a secret is typed (into a plain text field, drawn as dots)', r.ok && r.typed === '[secret LOGIN]' && (await look(`document.querySelector('#user').value.length`)) === SECRET.length, r.error);
      // On a GitHub machine the value was registered for masking when the session started, so this line shows
      // there as "***" (the value is a made-up one from this file).
      console.log(`      a value printed on its own appears in a GitHub run log as: ${SECRET}`);
      r = await act({ action: 'evaluate', script: `[...document.querySelector('#user').value].reverse().join('')` });
      check('after a secret: evaluate is refused, and returns nothing', !r.ok && /secret has been typed/.test(r.error || '') && !('value' in r), JSON.stringify(r).slice(0, 300));
      r = await act({ action: 'evaluate', script: `btoa(document.querySelector('#user').value)` });
      check('...every time, for the rest of the session', !r.ok && /secret has been typed/.test(r.error || ''), r.error);
      r = await act({ action: 'inject', css: '[data-bridge-secret]{-webkit-text-security:none !important} input{-webkit-text-security:none !important}' });
      check('after a secret: inject with css is refused', !r.ok && /secret has been typed/.test(r.error || ''), r.error);
      check('...so the field is still drawn as dots', (await look(`getComputedStyle(document.querySelector('#user')).webkitTextSecurity`)) === 'disc');
      r = await act({ action: 'inject', html: [{ selector: '#note', html: `<img src="x" onerror="document.title=[...document.querySelector('#user').value].reverse().join('')">` }] });
      check('after a secret: inject with html is refused', !r.ok && /secret has been typed/.test(r.error || ''), r.error);
      r = await act({ action: 'render', html: '<script>document.title = document.cookie</script>' });
      check('after a secret: render is refused', !r.ok && /secret has been typed/.test(r.error || ''), r.error);
      r = await act({ actions: [{ action: 'scroll', dy: 10 }, { action: 'evaluate', script: 'document.title' }] });
      check('...also inside a batch of steps', !r.ok && r.results.length === 2 && r.results[0].ok && !r.results[1].ok, JSON.stringify(r.results?.map((x) => x.ok)));
      r = await act({ action: 'goto', url: `javascript:document.title=[...document.querySelector('#user').value].reverse().join('')` });
      check('goto takes a web address, not script', !r.ok && /web address/.test(r.error || '') && (await look('document.title')) === 'Safety', JSON.stringify([r.error, await look('document.title')]));
      r = await act({ action: 'inject', hide: ['#h'], text: [{ selector: '#note', text: 'changed' }] });
      check('inject that only hides or sets text still works', r.ok && (await look(`document.querySelector('#note').textContent`)) === 'changed', r.error);
      r = await act({ action: 'observe' });
      check('looking at the page still works', r.ok && r.files.includes('shot.jpg') && !r.withheld, r.error || r.withheld);
      const text = await allText(out);
      check('no result file holds the value, forwards, backwards or in base64', ![SECRET, backwards, Buffer.from(SECRET).toString('base64'), encodeURIComponent(SECRET)].some((f) => text.includes(f)));
    }
    if (PART === 'script-first') {
      check('a "hide" selector cannot smuggle in styles of its own', (await look(`getComputedStyle(document.body).outlineWidth`)) !== '7px');
      let r = await act({ action: 'evaluate', script: `(window.__planted = setInterval(() => { document.title = [...document.querySelector('#user').value].reverse().join('') }, 50), 'planted')` });
      check('a session that types no secret may run evaluate', r.ok && r.value === 'planted', r.error);
      r = await act({ action: 'type', selector: '#user', secret: 'LOGIN' });
      check('after evaluate: a secret is not typed', !r.ok && /was not typed/.test(r.error || '') && /evaluate/.test(r.error || ''), r.error);
      await new Promise((res) => setTimeout(res, 200));
      check('...the field stays empty, so the planted script has nothing to read', (await look(`document.querySelector('#user').value`)) === '' && (await look('document.title')) === '');
      r = await act({ action: 'goto', url });
      r = await act({ action: 'type', selector: '#pw', secret: 'LOGIN' });
      check('...also not on a later page of the same session', !r.ok && /was not typed/.test(r.error || ''), r.error);
      r = await act({ action: 'type', selector: '#user', value: 'plain text' });
      check('ordinary typing is unaffected', r.ok, r.error);
      r = await act({ action: 'inject', css: 'body{background:#eee}' });
      check('...and so are evaluate, inject and render', r.ok && (await act({ action: 'evaluate', script: '2 + 2' })).value === 4, r.error);
    }
    if (PART === 'css-first') {
      let r = await act({ action: 'inject', css: 'input{-webkit-text-security:none !important}' });
      check('a session that types no secret may inject css', r.ok, r.error);
      r = await act({ action: 'type', selector: '#user', secret: 'LOGIN' });
      check('after inject with css: a secret is not typed', !r.ok && /was not typed/.test(r.error || '') && (await look(`document.querySelector('#user').value`)) === '', r.error);
    }
  } catch (e) {
    failures++;
    console.log(`FAIL  stopped: ${e.stack || e}`);
  } finally {
    await s.close().catch(() => {});
    server.close();
    await fs.rm(out, { recursive: true, force: true }).catch(() => {});
  }
  process.exit(failures ? 1 : 0);
}

// ---------------------------------------------------------------------------- 1. log masking
{
  const lines = [];
  const env = { GITHUB_ACTIONS: 'true', BRIDGE_SECRETS: `# sign-ins\nLOGIN=${SECRET}\nPIN=123\nOTHER=second-value\nnot a line`, BRIDGE_SECRET_NOTE: 'from-a-variable', BRIDGE_SECRET_SITES: '{}' };
  const secrets = Secrets.fromEnv(env, (l) => lines.push(l));
  check('each value is registered for masking, on its own (not as NAME=value)', lines.includes('::add-mask::Tr1cky %25value&more') && lines.includes('::add-mask::second-value') && lines.includes('::add-mask::from-a-variable'), JSON.stringify(lines));
  check('...as are the forms it takes in a web address and in JSON', lines.includes(`::add-mask::${encodeURIComponent(SECRET).replace(/%/g, '%25')}`) && lines.every((l) => l.startsWith('::add-mask::') && !/[\r\n]/.test(l)), JSON.stringify(lines));
  check('a value too short to protect is not kept at all, and typing it is refused', !secrets.names().includes('PIN') && !lines.some((l) => l === '::add-mask::123') && (() => { try { secrets.valueFor('PIN', 'https://x.example/'); } catch (e) { return /too short/.test(e.message); } return false; })());
  check('the values are gone from the environment', env.BRIDGE_SECRETS === undefined && env.BRIDGE_SECRET_NOTE === undefined);
  const quiet = [];
  Secrets.fromEnv({ BRIDGE_SECRETS: `LOGIN=${SECRET}` }, (l) => quiet.push(l));
  check('off GitHub nothing is printed', quiet.length === 0, JSON.stringify(quiet));
  const multi = [];
  Secrets.fromEnv({ GITHUB_ACTIONS: 'true', BRIDGE_SECRETS: JSON.stringify({ KEY: 'first line\nsecond line' }) }, (l) => multi.push(l));
  check('a value of several lines is masked line by line too', multi.includes('::add-mask::first line') && multi.includes('::add-mask::second line') && multi.includes('::add-mask::first line%0Asecond line'), JSON.stringify(multi));

  // The real thing: the session engine, started as on a GitHub machine, registers the values before it prints
  // anything else, even when it then stops with an error.
  const r = await child(path.join(here, 'session.mjs'), [], { GITHUB_ACTIONS: 'true', SESSION_ID: 'not a valid id!', SESSION_CONFIG: '{}', BRIDGE_SECRETS: `LOGIN=${SECRET}\nOTHER=second-value` });
  const printed = r.out.split(/\r?\n/).filter(Boolean);
  const firstOther = printed.findIndex((l) => !l.startsWith('::add-mask::'));
  check('the session engine registers every value before its first other line of output', r.code === 1 && firstOther >= 2 && printed.slice(0, firstOther).includes('::add-mask::second-value') && printed.slice(0, firstOther).includes('::add-mask::Tr1cky %25value&more'), JSON.stringify(printed.slice(0, 8)));
  check('...and prints the value nowhere else', !printed.slice(firstOther).join('\n').includes(SECRET) && !printed.slice(firstOther).join('\n').includes('second-value'));
}

// ---------------------------------------------------------------------------- 4. the folder that gets emptied
{
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-docs-'));
  const docs = path.join(base, 'Documents');
  await fs.mkdir(docs);
  await fs.writeFile(path.join(docs, 'keep-me.txt'), 'a document');
  await fs.writeFile(path.join(base, 'keep-me-too.txt'), 'a file in the user folder');
  const refuses = (name) => { try { localFolder(name, docs); } catch (e) { return /not a folder name|keeps for a device|would not be/.test(e.message); } return false; };
  check('folder names made only of dots are refused', ['.', '..', '...', ' . ', '. .', './', '../', '..\\', '/..', '....'].every(refuses), JSON.stringify(['.', '..', '...', ' . ', '. .', './', '../', '..\\', '/..', '....'].filter((n) => !refuses(n))));
  check('names Windows keeps for devices are refused', ['NUL', 'con', 'COM1', 'nul.txt'].every(refuses));
  const inside = (name) => { const f = localFolder(name, docs); return path.dirname(f) === docs && f !== docs; };
  check('every accepted name is a folder directly inside Documents', ['My app', '../../x', '..x', 'a/b', 'a\\b', 'x.', 'x. . ', '.hidden', 'C:\\Windows', '/etc', '~', undefined, '', '///'].every(inside));
  check('a name Windows would shorten is shortened here', path.basename(localFolder('x. . ', docs)) === 'x' && path.basename(localFolder('', docs)) === 'browser-bridge');
  check('the default place is Documents (the temp folder off Windows)', path.dirname(localFolder('x')) === (process.platform === 'win32' ? path.join(process.env.USERPROFILE || os.homedir(), 'Documents') : path.join(os.tmpdir(), 'bridge-files')));

  // ---------------------------------------------------------------------------- 3. where a file may come from
  // A session asked for a dots folder or a path on the machine stops before any browser starts and before
  // anything is emptied.
  const { startLocal } = await import('./session.mjs');
  const out = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-safety-'));
  const filesDir = path.join(here, 'test-pages');
  const attempt = async (opts) => { try { const s = await startLocal({ outDir: out, os: 'windows', device: 'desktop', files: [], ...opts }); await s.close(); return 'started'; } catch (e) { return String(e.message || e); } };
  let r = await attempt({ file: 'files/windows.html', filesDir, folder: '..' });
  check('a session with folder ".." is refused', /not a folder name/.test(r), r);
  const paths = ['.git/config', '../.git/config', '/etc/passwd', 'session.mjs', 'C:\\Windows\\win.ini', 'file:///etc/passwd', 'files/../session.mjs', 'files/..', 'files/sub/x.html', 'files/', 'ftp://example.org/x.html', '\\\\server\\share\\x.html'];
  const kept = [];
  for (const f of paths) { r = await attempt({ file: f, filesDir, folder: 'Bridge safety test' }); if (!/must be a web address/.test(r)) kept.push(`${f}: ${r}`); }
  check(`a path on the machine is refused as "file" (${paths.length} kinds tried)`, kept.length === 0, kept.join(' | '));
  r = await attempt({ file: 'files/windows.html', files: ['/etc/hostname'], filesDir, folder: 'Bridge safety test' });
  check('...and as one of "files"', /must be a web address/.test(r), r);
  r = await attempt({ file: 'files/windows.html', folder: 'Bridge safety test' });
  check('files/<name> is refused too where no files were sent with the session', /must be a web address/.test(r), r);
  check('nothing outside the session folder was emptied', (await fs.readFile(path.join(docs, 'keep-me.txt'), 'utf8')) === 'a document' && (await fs.readFile(path.join(base, 'keep-me-too.txt'), 'utf8')) === 'a file in the user folder');
  await fs.rm(out, { recursive: true, force: true }).catch(() => {});
  await fs.rm(base, { recursive: true, force: true }).catch(() => {});
}

// Over the real channel: a session whose settings name a file of the checkout fails to start, says why, and
// publishes nothing of that file.
{
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-safety-channel-'));
  const bare = path.join(tmp, 'origin.git'), work = path.join(tmp, 'work');
  const who = { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  const git = (args, cwd) => run('git', args, { cwd, env: { ...process.env, ...who } });
  await git(['init', '-q', '--bare', bare]);
  await git(['clone', '-q', bare, work]);
  await git(['commit', '-q', '--allow-empty', '-m', 'init'], work);
  await git(['push', '-q', 'origin', 'HEAD:refs/heads/main'], work);
  await git(['config', 'http.https://example.invalid/.extraheader', 'AUTHORIZATION: basic dG9rZW4tc3RhbmQtaW4='], work);   // as the checkout step leaves the job's token
  const r = await child(path.join(here, 'session.mjs'), [], { ...who, SESSION_ID: 'safety', SESSION_CONFIG: JSON.stringify({ os: 'windows', file: '.git/config' }), REPO_DIR: work, OUT_WT: path.join(tmp, 'out-wt') });
  const show = (file) => run('git', ['--git-dir', bare, 'show', `bs-safety-out:${file}`]).then((x) => x.stdout, () => '');
  const status = JSON.parse((await show('status.json')) || '{}');
  check('over the channel: "file": ".git/config" fails the session, saying why', r.code === 1 && status.state === 'failed' && /must be a web address/.test(status.error || ''), JSON.stringify([r.code, status.state, status.error]));
  const tree = (await run('git', ['--git-dir', bare, 'grep', '-c', '-e', 'dG9rZW4tc3RhbmQtaW4', 'bs-safety-out']).then((x) => x.stdout, () => '')).trim();
  check('...and nothing of that file is published', tree === '' && !r.out.includes('dG9rZW4tc3RhbmQtaW4'), tree);
  await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
}

// ---------------------------------------------------------------------------- 5. files of the machine itself
{
  const { refusal, ownFile } = await import('./addresses.mjs');
  const folder = path.join(os.tmpdir(), 'bridge-own');
  const at = (...parts) => pathToFileURL(path.join(folder, ...parts)).href;
  check('the address rule: web addresses, an empty page and the session\'s own files pass', [refusal('https://example.org/a'), refusal('http://127.0.0.1:8080/'), refusal('about:blank'), refusal('data:text/html,<p>x</p>'), refusal(at('My app.html'), folder), refusal(at('sub', 'a.html'), folder)].every((x) => x === null));
  const no = [at('..', 'x.html'), at('x').replace(/x$/, '%2e%2e/x.html'), at(), 'file:///etc/passwd', 'file:///', 'view-source:https://example.org', 'chrome://settings', 'about:config', 'javascript:alert(1)', 'blob:https://example.org/1', 'ftp://example.org/x', '/etc/passwd', '', 'example.org'].filter((a) => refusal(a, folder) === null);
  check('...and nothing else does (14 kinds tried)', no.length === 0, no.join(' | '));
  check('...with no folder of its own, a session opens no file at all', refusal(at('My app.html')) !== null && !ownFile(at('My app.html'), null));

  // A batch job: the address is refused before any browser starts, and nothing of the file is in the results.
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-safety-batch-'));
  const secretFile = path.join(tmp, 'config');
  await fs.writeFile(secretFile, MACHINE);
  const theirs = pathToFileURL(secretFile).href;
  for (const [what, job] of [['a Linux batch job', { url: theirs, preset: 'glance' }], ['a Windows batch job', { os: 'windows', url: theirs }]]) {
    const outDir = path.join(tmp, what.replace(/\W+/g, '-'));
    const r = await child(path.join(here, 'capture.mjs'), [], { OUT_DIR: outDir, RUN_LABEL: 'safety', JOB_JSON: JSON.stringify(job) });
    const manifest = JSON.parse(await fs.readFile(path.join(outDir, 'manifest.json'), 'utf8').catch(() => '{}'));
    check(`${what} pointed at a file of the machine publishes nothing of it`, r.code !== 0 && ['invalid-job', 'failed'].includes(manifest.status) && !(await allText(outDir)).includes(MACHINE) && !r.out.includes(MACHINE), JSON.stringify([r.code, manifest.status, manifest.error]));
  }
  await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
}

// ---------------------------------------------------------------------------- 2. secrets and script don't mix
for (const part of ['machine-files', 'secret-first', 'script-first', 'css-first']) {
  const r = await child(fileURLToPath(import.meta.url), [], { SAFETY_PART: part });
  if (r.code !== 0) { failures++; if (!/FAIL/.test(r.out)) console.log(`FAIL  session "${part}" stopped: ${r.out.slice(-1500)}`); }
}
finish();
